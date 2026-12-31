import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  Alert,
  ScrollView,
  useWindowDimensions,
  Modal,
  Pressable,
  Platform,
  DeviceEventEmitter,
  AppState,
} from 'react-native';
import { useFocusEffect } from 'expo-router';
import { apiFetch } from '../../src/services/apiClient';
import {
  enqueueApiMutationForRetry,
  isRetryableMutationError,
} from '../../src/services/outageResilienceService';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { awardXP } from '../../src/utils/xpService';
import { queryCache } from '../../src/utils/queryCache';
import { ScreenSkeleton } from '../ui/ScreenSkeleton';
import { FormGroupModal, EnterGroupModal } from './HabitGroupModals';
import { HABIT_GROUP_UPDATED_EVENT } from '../../src/services/habitGroupService';
import { getHabitColorShades, HabitColorShades } from '../../src/utils/habitColorHelper';
import HabitMilestoneModal, { STREAK_MILESTONES } from './HabitMilestoneModal';
import { recordMilestoneForReview } from '../../src/services/reviewPromptService';
import { TactilePressable } from '../ui/TactilePressable';
import {
  clearWidgetToggledHabits,
  consumeWidgetToggledHabits,
  registerWidgetHabitToggleHandler,
  SELECTED_WIDGET_HABIT_KEY,
  syncAllWidgetsFromApp,
} from '../../src/services/widgetSync';
import { calculateHabitStreak } from '../../src/utils/streak';
import { buildMonthlyHeatmapCells } from '../../src/utils/heatmapCells';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useAdaptiveLayout } from '../../src/layout/adaptive';

interface DayEntry {
  date: string;       // 'YYYY-MM-DD'
  isCompleted: boolean;
  isFuture: boolean;
}

function parseYMDToLocalNoon(ymd: string): Date {
  const clean = String(ymd || '').slice(0, 10);
  const [y, m, d] = clean.split('-').map(Number);
  if (!y || !m || !d) return new Date();
  return new Date(y, m - 1, d, 12, 0, 0);
}

function formatLocalYMD(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addDaysYMD(startYMD: string, daysToAdd: number): string {
  const d = parseYMDToLocalNoon(startYMD);
  d.setDate(d.getDate() + daysToAdd);
  return formatLocalYMD(d);
}

function formatDate(d: Date): string {
  return formatLocalYMD(d);
}

function getTodayStr(): string {
  return formatLocalYMD(new Date());
}

function calculateStreak(completedDates: string[], todayStr: string): number {
  if (!completedDates || completedDates.length === 0) return 0;
  
  const dateSet = new Set(completedDates.map(d => String(d).slice(0, 10)));
  
  const checkDate = parseYMDToLocalNoon(todayStr);
  const today = formatLocalYMD(checkDate);
  checkDate.setDate(checkDate.getDate() - 1);
  const yesterday = formatLocalYMD(checkDate);
  
  let currentStreak = 0;
  let startDate: Date;
  
  if (dateSet.has(today)) {
    currentStreak = 1;
    startDate = parseYMDToLocalNoon(todayStr);
    startDate.setDate(startDate.getDate() - 1);
  } else if (dateSet.has(yesterday)) {
    currentStreak = 0;
    startDate = parseYMDToLocalNoon(todayStr);
    startDate.setDate(startDate.getDate() - 1);
  } else {
    return 0;
  }
  
  while (true) {
    const checkStr = formatLocalYMD(startDate);
    if (dateSet.has(checkStr)) {
      currentStreak += 1;
      startDate.setDate(startDate.getDate() - 1);
    } else {
      break;
    }
  }
  
  return currentStreak;
}

export default function HabitList({
  userId,
  isDarkMode = true,
  onAddHabitPress,
  onEditHabitPress,
  onMilestonePress,
}: {
  userId: string;
  isDarkMode?: boolean;
  onAddHabitPress?: () => void;
  onEditHabitPress?: (habit: any) => void;
  onMilestonePress?: (habit: any, streak: number) => void;
}) {
  const { t } = useTranslation();
  const { height: windowHeight, gutterRight } = useAdaptiveLayout();
  const cachedHabits = userId ? (queryCache.getSync<any[]>(`user:${userId}:habits_v2`) || []) : [];
  const [habits, setHabits] = useState<any[]>(cachedHabits);
  const habitsRef = useRef<any[]>(cachedHabits);
  const hasLoadedHabitsRef = useRef<boolean>(cachedHabits.length > 0);
  const togglingIdsRef = useRef<Set<string>>(new Set());
  const isFetchingHabitsRef = useRef<boolean>(false);
  const lastHabitsFetchAtRef = useRef<number>(0);
  const fetchVersionRef = useRef<number>(0);
  const habitMutationSeqRef = useRef<Record<string, number>>({});
  const lastLoadedDateRef = useRef<string>(getTodayStr());

  useEffect(() => {
    habitsRef.current = habits;
  }, [habits]);

  // Sync selected habit streak, heatmap & stats to Home Screen Widgets
  useEffect(() => {
    if (!hasLoadedHabitsRef.current) return;
    if (!habits || habits.length === 0) {
      void syncAllWidgetsFromApp({
        habitName: '',
        streakDays: 0,
        totalDays: 0,
        gridLevels: Array(35).fill(0),
        habits: [],
      });
      return;
    }
    (async () => {
      let savedId: string | null = null;
      try { savedId = await AsyncStorage.getItem(SELECTED_WIDGET_HABIT_KEY); } catch {}
      const selected = (savedId && habits.find((h: any) => h.id === savedId)) || habits[0];
      const cells = buildMonthlyHeatmapCells(selected.completedDates || []);
      // Map 3-state cells (0/1/2) to 5-level gridLevels for the existing heat ramp
      const gridLevels = cells.map((v: number) => (v === 2 ? 4 : v === 1 ? 1 : 0));
      const allHabits = habits.map((h: any) => ({
        id: h.id,
        habitName: h.name || 'Habit',
        streakDays: h.current_streak || 0,
        totalDays: h.total_days || 0,
        completedToday: Boolean(h.completed_today),
        gridLevels: buildMonthlyHeatmapCells(h.completedDates || []).map((v: number) => (v === 2 ? 4 : v === 1 ? 1 : 0)),
      }));
      syncAllWidgetsFromApp({
        habitName: selected.name || 'Habit',
        streakDays: selected.current_streak || 0,
        totalDays: selected.total_days || 0,
        gridLevels,
        habits: allHabits,
      });
    })();
  }, [habits]);

  // Bi-directional Habit Toggle Sync from Home Screen StreakWidget
  useEffect(() => {
    if (!userId) return;

    const processWidgetHabitToggles = async (
      toggledMap: Record<string, boolean | { completed: boolean; date?: string; updatedAtMs?: number }>
    ) => {
      if (!toggledMap || Object.keys(toggledMap).length === 0) return;
      const today = getTodayStr();
      const dbTasks: Promise<void>[] = [];

      setHabits((prev) => {
        if (!prev || prev.length === 0) return prev;
        let changed = false;
        const nextHabits = prev.map((h: any) => {
          if (!(h.id in toggledMap)) return h;
          const rawEntry = toggledMap[h.id];
          const desiredStatus =
            typeof rawEntry === 'object' && rawEntry !== null
              ? Boolean(rawEntry.completed)
              : Boolean(rawEntry);
          const targetDate =
            typeof rawEntry === 'object' &&
            rawEntry !== null &&
            typeof rawEntry.date === 'string' &&
            /^\d{4}-\d{2}-\d{2}$/.test(rawEntry.date)
              ? rawEntry.date
              : today;

          const existingDates: string[] = Array.isArray(h.completedDates)
            ? Array.from(
                new Set(
                  h.completedDates
                    .map((d: any) => String(d || '').slice(0, 10))
                    .filter((d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d))
                )
              )
            : [];
          const hadTargetDate = existingDates.includes(targetDate);
          if (hadTargetDate === desiredStatus && (targetDate !== today || Boolean(h.completed_today) === desiredStatus)) {
            return h;
          }

          changed = true;
          const nextDates = desiredStatus
            ? Array.from(new Set([...existingDates, targetDate]))
            : existingDates.filter((d: string) => d !== targetDate);

          const { currentStreak: nextStreak, bestStreak: nextBestStreak } = calculateHabitStreak(
            h || { frequency: 'daily' },
            nextDates,
            today
          );

          // Persist to Azure PostgreSQL in background (atomic log + streak update)
          dbTasks.push(
            (async () => {
              const postBody = {
                habit_id: h.id,
                completed_date: targetDate,
                current_streak: nextStreak,
                longest_streak: nextBestStreak,
              };
              const deletePath = `/api/habits/log?habit_id=${encodeURIComponent(h.id)}&completed_date=${encodeURIComponent(targetDate)}&current_streak=${nextStreak}&longest_streak=${nextBestStreak}`;
              try {
                if (desiredStatus) {
                  await apiFetch('/api/habits/log', {
                    method: 'POST',
                    body: JSON.stringify(postBody),
                  });
                } else {
                  await apiFetch(deletePath, { method: 'DELETE' });
                }
              } catch (err) {
                console.warn('Error syncing widget-toggled habit to DB:', err);
                if (isRetryableMutationError(err)) {
                  await enqueueApiMutationForRetry(
                    desiredStatus
                      ? { path: '/api/habits/log', method: 'POST', body: postBody, label: 'habits/log' }
                      : { path: deletePath, method: 'DELETE', label: 'habits/log' }
                  );
                }
              }
            })()
          );

          return {
            ...h,
            completed_today: nextDates.includes(today),
            current_streak: nextStreak,
            longest_streak: nextBestStreak,
            total_days: nextDates.length,
            completedDates: nextDates,
          };
        });

        if (changed) {
          habitsRef.current = nextHabits;
          queryCache.setSync(`user:${userId}:habits_v2`, nextHabits);
        }
        return changed ? nextHabits : prev;
      });

      if (dbTasks.length > 0) {
        await Promise.all(dbTasks);
        DeviceEventEmitter.emit(HABIT_GROUP_UPDATED_EVENT);
      }
      await clearWidgetToggledHabits();
    };

    consumeWidgetToggledHabits().then((map) => {
      if (map && Object.keys(map).length > 0) {
        processWidgetHabitToggles(map);
      }
    });

    const unsub = registerWidgetHabitToggleHandler(async (map) => {
      await processWidgetHabitToggles(map);
    });

    return () => {
      unsub();
    };
  }, [userId]);
  const [loading, setLoading] = useState(cachedHabits.length === 0);
  const [newName, setNewName] = useState('');
  const [newEmoji, setNewEmoji] = useState('🎯');
  const [submitting, setSubmitting] = useState(false);
  const [isAdding, setIsAdding] = useState(false);
  
  const [expandedHabitId, setExpandedHabitId] = useState<string | null>(null);
  const [activeMenuHabit, setActiveMenuHabit] = useState<any | null>(null);
  const [menuAnchor, setMenuAnchor] = useState<{ top: number; right: number }>({ top: 0, right: 24 });
  const [menuVisible, setMenuVisible] = useState(false);
  const [showFormGroupModal, setShowFormGroupModal] = useState(false);
  const [showEnterGroupModal, setShowEnterGroupModal] = useState(false);
  const [selectedGroupHabit, setSelectedGroupHabit] = useState<any | null>(null);
  const [internalMilestone, setInternalMilestone] = useState<{ habit: any; streak: number } | null>(null);

  const handleMilestoneTrigger = (habit: any, streak: number) => {
    if (STREAK_MILESTONES.includes(streak)) {
      if (onMilestonePress) {
        onMilestonePress(habit, streak);
      } else {
        setInternalMilestone({ habit, streak });
      }
    }
  };

  const closeMenu = () => {
    setMenuVisible(false);
    setActiveMenuHabit(null);
  };

  const openMenuForHabit = (item: any, e?: any) => {
    e?.stopPropagation?.();
    const pageY = e?.nativeEvent?.pageY || 420;
    const MENU_HEIGHT = 290;
    const topPosition =
      windowHeight - 110 - pageY < MENU_HEIGHT
        ? Math.max(70, pageY - MENU_HEIGHT - 8)
        : pageY + 12;

    setActiveMenuHabit(item);
    // Anchor to the content column's edge, not the window's (side status bar, centred column).
    setMenuAnchor({ top: topPosition, right: gutterRight + 24 });
    setMenuVisible(true);
  };

  const theme = {
    cardBg: isDarkMode ? '#111521' : '#FFFFFF',
    textPrimary: isDarkMode ? '#FFFFFF' : '#0A1530',
    textSecondary: isDarkMode ? '#8E98AD' : '#52607A',
    borderColor: isDarkMode ? 'rgba(255, 255, 255, 0.08)' : 'rgba(15, 23, 42, 0.07)',
    innerBg: isDarkMode ? '#0B1021' : '#F8FAFC',
    perfBg: isDarkMode ? '#0E1424' : '#F1F5F9',
    dropdownBg: isDarkMode ? '#151B2E' : '#FFFFFF',
    dropdownBorder: isDarkMode ? '#222A41' : '#E2E8F0',
    dotInactiveBorder: isDarkMode ? 'rgba(255, 255, 255, 0.12)' : 'rgba(15, 23, 42, 0.10)',
  };

  const fetchAllHabitLogs = async () => {
    const sinceDate = new Date();
    sinceDate.setDate(sinceDate.getDate() - 365);
    const sinceStr = `${sinceDate.getFullYear()}-${String(sinceDate.getMonth() + 1).padStart(2, '0')}-${String(sinceDate.getDate()).padStart(2, '0')}`;
    const { logs } = await apiFetch<{ logs: any[] }>(`/api/habits/log?since=${encodeURIComponent(sinceStr)}`);
    return (logs || []).map((l: any) => ({
      id: l.id,
      habit_id: l.habit_id,
      completed_date: String(l.completed_date || '').slice(0, 10),
    }));
  };

  const HABITS_REFETCH_THROTTLE_MS = 5_000;

  const fetchHabits = async (forceRefresh: boolean = false) => {
    if (!userId) return;
    isFetchingHabitsRef.current = true;
    lastHabitsFetchAtRef.current = Date.now();
    const reqVersion = ++fetchVersionRef.current;
    const snapshotSeq = { ...habitMutationSeqRef.current };
    try {
      if (habitsRef.current.length === 0) setLoading(true);

      const [{ habits: habitRows }, logData] = await Promise.all([
        apiFetch<{ habits: any[] }>('/api/habits'),
        fetchAllHabitLogs(),
      ]);
      if (reqVersion !== fetchVersionRef.current) return;
      const habitRes = { data: habitRows || [] };

      // Filter in JS so habits with is_active = true or null are safely included
      const activeHabits = (habitRes.data || []).filter(
        (h: any) => h.is_active !== false && !h.is_archived
      );

      const completionsMap: Record<string, Set<string>> = {};
      logData.forEach((log: any) => {
        if (!completionsMap[log.habit_id]) {
          completionsMap[log.habit_id] = new Set<string>();
        }
        const cleanDate = String(log.completed_date || '').trim().slice(0, 10);
        if (/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
          completionsMap[log.habit_id].add(cleanDate);
        }
      });

      const today = getTodayStr();
      lastLoadedDateRef.current = today;
      const mappedHabits = activeHabits.map((h: any) => {
        if (
          togglingIdsRef.current.has(h.id) ||
          (habitMutationSeqRef.current[h.id] ?? 0) !== (snapshotSeq[h.id] ?? 0)
        ) {
          const localMatch = habitsRef.current.find((lh) => lh.id === h.id);
          if (localMatch) return localMatch;
        }
        const completedDatesSet = completionsMap[h.id] || new Set<string>();
        const completedDates = Array.from(completedDatesSet);
        const { currentStreak, bestStreak } = calculateHabitStreak(h, completedDates, today);
        return {
          id: h.id,
          name: h.name,
          current_streak: currentStreak,
          completed_today: completedDatesSet.has(today),
          completedDates,
          total_days: completedDatesSet.size,
          created_at: h.created_at || new Date().toISOString(),
          icon: h.icon || '🎯',
          color: h.color || '#3B82F6',
          frequency: h.frequency || 'daily',
          custom_days: h.custom_days,
          longest_streak: bestStreak,
          position: h.position,
        };
      });

      hasLoadedHabitsRef.current = true;
      habitsRef.current = mappedHabits;
      setHabits(mappedHabits);
      queryCache.setSync(`user:${userId}:habits_v2`, mappedHabits);
    } catch (e) {
      console.error('Error fetching habits:', e);
    } finally {
      isFetchingHabitsRef.current = false;
      setLoading(false);
    }
  };

  const refreshHabitsThrottled = useCallback(
    async (forceImmediate = false) => {
      if (!userId) return;
      if (isFetchingHabitsRef.current) return;
      if (!forceImmediate && togglingIdsRef.current.size > 0) return;
      const now = Date.now();
      if (!forceImmediate && now - lastHabitsFetchAtRef.current < HABITS_REFETCH_THROTTLE_MS) {
        return;
      }
      await fetchHabits(true);
    },
    [userId]
  );

  useEffect(() => {
    if (userId) {
      queryCache.getOrHydrate<any[]>(`user:${userId}:habits_v2`).then((cached) => {
        if (cached && cached.length > 0) {
          const today = getTodayStr();
          const refreshedCached = cached.map((h: any) => {
            const completedDates: string[] = Array.isArray(h.completedDates)
              ? Array.from(
                  new Set<string>(
                    h.completedDates
                      .map((d: any) => String(d || '').trim().slice(0, 10))
                      .filter((d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d))
                  )
                )
              : [];
            const { currentStreak, bestStreak } = calculateHabitStreak(h, completedDates, today);
            return {
              ...h,
              completedDates,
              total_days: completedDates.length,
              current_streak: currentStreak,
              longest_streak: bestStreak,
              completed_today: completedDates.includes(today),
            };
          });
          hasLoadedHabitsRef.current = true;
          habitsRef.current = refreshedCached;
          setHabits(refreshedCached);
          setLoading(false);
        }
      });
      fetchHabits(true);
    }
  }, [userId]);

  // Refresh habits when returning to foreground (same day or across midnight) or switching back to Plan tab
  useEffect(() => {
    if (!userId) return;
    const sub = AppState.addEventListener('change', async (nextState) => {
      if (nextState !== 'active') return;
      const today = getTodayStr();
      const dateChanged = today !== lastLoadedDateRef.current;
      let hadWidgetToggles = false;
      try {
        const pendingMap = await consumeWidgetToggledHabits();
        if (pendingMap && Object.keys(pendingMap).length > 0) {
          hadWidgetToggles = true;
          await clearWidgetToggledHabits();
        }
      } catch {}

      if (dateChanged) {
        lastLoadedDateRef.current = today;
      }
      await refreshHabitsThrottled(dateChanged || hadWidgetToggles);
    });
    return () => {
      sub.remove();
    };
  }, [userId, refreshHabitsThrottled]);

  useFocusEffect(
    useCallback(() => {
      void refreshHabitsThrottled(false);
    }, [refreshHabitsThrottled])
  );

  const handleToggle = async (id: string, _currentStatus?: boolean, _currentStreak?: number) => {
    if (togglingIdsRef.current.has(id)) return;
    togglingIdsRef.current.add(id);
    habitMutationSeqRef.current[id] = (habitMutationSeqRef.current[id] ?? 0) + 1;

    try {
      const today = getTodayStr();
      const habit = habitsRef.current.find((h) => h.id === id);
      if (!habit) return;

      const currentStatus = Boolean(habit.completed_today);
      const nextStatus = !currentStatus;

      const existingDates: string[] = Array.isArray(habit.completedDates)
        ? Array.from(
            new Set<string>(
              habit.completedDates
                .map((d: any) => String(d || '').trim().slice(0, 10))
                .filter((d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d))
            )
          )
        : [];

      const nextDates = nextStatus
        ? Array.from(new Set([...existingDates, today]))
        : existingDates.filter((d: string) => d !== today);

      const { currentStreak: nextStreak, bestStreak: nextBestStreak } = calculateHabitStreak(
        habit || { frequency: 'daily' },
        nextDates,
        today
      );

      const updatedHabit = {
        ...habit,
        completed_today: nextStatus,
        current_streak: nextStreak,
        longest_streak: nextBestStreak,
        total_days: nextDates.length,
        completedDates: nextDates,
      };

      // Update ref synchronously & use functional state update so concurrent taps on other habits never overwrite
      habitsRef.current = habitsRef.current.map((h) => (h.id === id ? updatedHabit : h));
      setHabits((prev) => {
        const nextList = prev.map((h) => (h.id === id ? updatedHabit : h));
        habitsRef.current = nextList;
        if (userId) {
          queryCache.setSync(`user:${userId}:habits_v2`, nextList);
        }
        return nextList;
      });
      if (userId) {
        queryCache.setSync(`user:${userId}:habits_v2`, habitsRef.current);
      }

      // Automatically trigger Milestone Streak Card if newStreak is in STREAK_MILESTONES
      if (nextStatus && STREAK_MILESTONES.includes(nextStreak)) {
        handleMilestoneTrigger(updatedHabit, nextStreak);
      }

      let serverHabit: any = null;
      const postBody = {
        habit_id: id,
        completed_date: today,
        current_streak: nextStreak,
        longest_streak: nextBestStreak,
      };
      const deletePath = `/api/habits/log?habit_id=${encodeURIComponent(id)}&completed_date=${encodeURIComponent(today)}&current_streak=${nextStreak}&longest_streak=${nextBestStreak}`;

      try {
        if (nextStatus) {
          const res = await apiFetch<{ log: any; habit?: any }>('/api/habits/log', {
            method: 'POST',
            body: JSON.stringify(postBody),
          });
          serverHabit = res?.habit;

          // Award XP for habit completion
          awardXP(5, 'Habit Logged');
          void recordMilestoneForReview('habit');
        } else {
          const res = await apiFetch<{ success: boolean; habit?: any }>(deletePath, {
            method: 'DELETE',
          });
          serverHabit = res?.habit;
        }
      } catch (writeErr: any) {
        if (isRetryableMutationError(writeErr)) {
          console.warn('Transient error logging habit; queued for offline retry:', writeErr);
          await enqueueApiMutationForRetry(
            nextStatus
              ? { path: '/api/habits/log', method: 'POST', body: postBody, label: 'habits/log' }
              : { path: deletePath, method: 'DELETE', label: 'habits/log' }
          );
          if (nextStatus) {
            awardXP(5, 'Habit Logged');
            void recordMilestoneForReview('habit');
          }
          DeviceEventEmitter.emit(HABIT_GROUP_UPDATED_EVENT);
          return;
        }
        throw writeErr;
      }

      if (serverHabit) {
        const reconciled = {
          ...updatedHabit,
          current_streak: serverHabit.current_streak ?? updatedHabit.current_streak,
          longest_streak: serverHabit.longest_streak ?? updatedHabit.longest_streak,
        };
        habitsRef.current = habitsRef.current.map((h) => (h.id === id ? reconciled : h));
        setHabits((prev) => {
          const nextList = prev.map((h) => (h.id === id ? reconciled : h));
          if (userId) queryCache.setSync(`user:${userId}:habits_v2`, nextList);
          return nextList;
        });
      }

      DeviceEventEmitter.emit(HABIT_GROUP_UPDATED_EVENT);
    } catch (e) {
      console.error('Error toggling habit completion:', e);
      Alert.alert('Could not update habit', 'Please check your connection and try again.');
      try {
        await fetchHabits(true);
      } catch (fetchError) {
        console.warn('Network disruption during rollback fetch:', fetchError);
      }
    } finally {
      togglingIdsRef.current.delete(id);
    }
  };

  const handleAddHabit = async () => {
    if (!newName.trim()) {
      setIsAdding(false);
      return;
    }
    setSubmitting(true);
    try {
      const { habit } = await apiFetch<{ habit: any }>('/api/habits', {
        method: 'POST',
        body: JSON.stringify({
          name: newName.trim(),
          icon: newEmoji.trim(),
          color: '#3B82F6',
          current_streak: 0,
          longest_streak: 0,
          is_active: true,
          position: habits.length + 1,
        }),
      });

      if (habit) {
        await fetchHabits(true);
        setNewName('');
        setIsAdding(false);
      }
    } catch (e: any) {
      Alert.alert('Error', 'Could not add habit. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteHabit = async (id: string) => {
    try {
      setHabits((prev) => {
        const nextList = prev.filter((h) => h.id !== id);
        habitsRef.current = nextList;
        if (userId) {
          queryCache.setSync(`user:${userId}:habits_v2`, nextList);
        }
        return nextList;
      });
      await apiFetch(`/api/habits?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
    } catch (e: any) {
      Alert.alert('Error', e.message || 'Failed to delete habit');
      fetchHabits(true);
    }
  };

  if (loading && habits.length === 0) {
    return <ScreenSkeleton rows={3} isDark={isDarkMode} />;
  }

  return (
    <View style={styles.container}>
      <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>{t('plan.habits')}</Text>

      <View style={styles.list}>
        {habits.map(item => (
          <HabitCardItem
            key={item.id}
            item={item}
            isExpanded={expandedHabitId === item.id}
            onToggleExpand={() => setExpandedHabitId((prev) => (prev === item.id ? null : item.id))}
            onToggleCheck={() => handleToggle(item.id, item.completed_today, item.current_streak)}
            onOpenMenu={(e) => openMenuForHabit(item, e)}
            onMilestonePress={(habit, streak) => handleMilestoneTrigger(habit, streak)}
            theme={theme}
            isDarkMode={isDarkMode}
            t={t}
          />
        ))}

        {isAdding && (
          <View style={[styles.habitRow, styles.addingHabitRow, { backgroundColor: theme.perfBg, borderColor: theme.borderColor }]}>
            <View style={[styles.checkbox, { borderColor: theme.borderColor, backgroundColor: theme.innerBg }]} />
            
            <TextInput
              style={[styles.inlineEmojiInput, { backgroundColor: theme.innerBg, borderColor: theme.borderColor, color: theme.textPrimary }]}
              value={newEmoji}
              onChangeText={setNewEmoji}
              maxLength={2}
            />

            <TextInput
              style={[styles.inlineInput, { color: theme.textPrimary }]}
              placeholder="Skincare"
              placeholderTextColor={theme.textSecondary}
              value={newName}
              onChangeText={setNewName}
              autoFocus
              onSubmitEditing={handleAddHabit}
              onBlur={() => {
                if (!newName.trim()) setIsAdding(false);
              }}
            />
            {submitting ? (
              <ActivityIndicator size="small" color="#1951fc" style={{ padding: 4 }} />
            ) : (
              <TouchableOpacity onPress={handleAddHabit} style={styles.checkButton}>
                <Ionicons name="checkmark-circle" size={22} color="#1951fc" />
              </TouchableOpacity>
            )}
          </View>
        )}
      </View>

      {!isAdding && (
        <TactilePressable
          style={styles.orangeButton}
          onPress={() => {
            if (onAddHabitPress) {
              onAddHabitPress();
            } else {
              setIsAdding(true);
            }
          }}
        >
          <Text style={[styles.orangeButtonText, { color: isDarkMode ? '#FFFFFF' : '#1D4ED8' }]}>+ Add new habit</Text>
        </TactilePressable>
      )}

      {/* Habit 3-Dot Overflow Menu Modal */}
      <Modal
        visible={menuVisible && !!activeMenuHabit}
        transparent
        animationType="fade"
        onRequestClose={closeMenu}
      >
        <View style={StyleSheet.absoluteFill}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={closeMenu}
          />
          {activeMenuHabit && (
            <View
              style={[
                styles.modalDropdownMenu,
                {
                  top: menuAnchor.top,
                  right: menuAnchor.right,
                  backgroundColor: theme.dropdownBg,
                  borderColor: theme.dropdownBorder,
                },
              ]}
            >
            {/* 1. Form Group */}
            <TouchableOpacity
              onPress={() => {
                const targetHabit = activeMenuHabit || habits[0] || null;
                setSelectedGroupHabit(targetHabit);
                // 1. Close the 3-dot menu modal first
                setMenuVisible(false);
                setActiveMenuHabit(null);
                // 2. Wait 180ms for iOS UIKit to finish dismissing the menu modal before presenting FormGroupModal!
                setTimeout(() => {
                  setShowFormGroupModal(true);
                }, 180);
              }}
              style={styles.menuItem}
              activeOpacity={0.7}
            >
              <Text style={[styles.menuItemText, { color: theme.textPrimary }]}>Form Group</Text>
            </TouchableOpacity>

            {/* 2. Join Group */}
            <TouchableOpacity
              onPress={() => {
                const targetHabit = activeMenuHabit || habits[0] || null;
                setSelectedGroupHabit(targetHabit);
                // 1. Close the 3-dot menu modal first
                setMenuVisible(false);
                setActiveMenuHabit(null);
                // 2. Wait 180ms for iOS UIKit to finish dismissing the menu modal before presenting EnterGroupModal!
                setTimeout(() => {
                  setShowEnterGroupModal(true);
                }, 180);
              }}
              style={styles.menuItem}
              activeOpacity={0.7}
            >
              <Text style={[styles.menuItemText, { color: theme.textPrimary }]}>Join Group</Text>
            </TouchableOpacity>

            <View style={[styles.menuDivider, { backgroundColor: theme.borderColor }]} />

            {/* 3. Edit */}
            <TouchableOpacity
              onPress={() => {
                const habit = activeMenuHabit;
                closeMenu();
                setTimeout(() => {
                  if (onEditHabitPress) {
                    onEditHabitPress(habit);
                  }
                }, 300);
              }}
              style={styles.menuItem}
              activeOpacity={0.7}
            >
              <Text style={[styles.menuItemText, { color: theme.textPrimary }]}>Edit</Text>
            </TouchableOpacity>

            {/* 4. Rename */}
            <TouchableOpacity
              onPress={() => {
                const habit = activeMenuHabit;
                closeMenu();
                setTimeout(() => {
                  if (Platform.OS === 'ios') {
                    Alert.prompt(
                      'Rename Habit',
                      'Enter new name for this habit:',
                      [
                        { text: 'Cancel', style: 'cancel' },
                        {
                          text: 'Save',
                          onPress: async (newName?: string) => {
                            if (newName?.trim()) {
                              try {
                                await apiFetch('/api/habits', {
                                  method: 'PATCH',
                                  body: JSON.stringify({ id: habit.id, name: newName.trim() }),
                                });
                                fetchHabits(true);
                              } catch {
                                Alert.alert('Error', 'Could not rename habit. Please try again.');
                              }
                            }
                          },
                        },
                      ],
                      'plain-text',
                      habit.name
                    );
                  } else if (onEditHabitPress) {
                    onEditHabitPress(habit);
                  }
                }, 300);
              }}
              style={styles.menuItem}
              activeOpacity={0.7}
            >
              <Text style={[styles.menuItemText, { color: theme.textPrimary }]}>Rename</Text>
            </TouchableOpacity>

            {/* 5. Tag */}
            <TouchableOpacity
              onPress={() => {
                const habit = activeMenuHabit;
                closeMenu();
                setTimeout(() => {
                  if (onEditHabitPress) {
                    onEditHabitPress(habit);
                  }
                }, 300);
              }}
              style={styles.menuItem}
              activeOpacity={0.7}
            >
              <Text style={[styles.menuItemText, { color: theme.textPrimary }]}>Tag</Text>
            </TouchableOpacity>

            <View style={[styles.menuDivider, { backgroundColor: theme.borderColor }]} />

            {/* 6. Delete (destructive red #EF4444) */}
            <TouchableOpacity
              onPress={() => {
                const id = activeMenuHabit.id;
                closeMenu();
                setTimeout(() => {
                  handleDeleteHabit(id);
                }, 300);
              }}
              style={styles.menuItem}
              activeOpacity={0.7}
            >
              <Text style={[styles.menuItemText, styles.menuItemDelete]}>Delete</Text>
            </TouchableOpacity>
          </View>
        )}
        </View>
      </Modal>

      {/* Form Group Modal */}
      <FormGroupModal
        visible={showFormGroupModal}
        onClose={() => setShowFormGroupModal(false)}
        habit={selectedGroupHabit}
        allHabits={habits}
        isDark={isDarkMode}
        onGroupUpdated={() => fetchHabits(true)}
      />

      {/* Enter Group Modal */}
      <EnterGroupModal
        visible={showEnterGroupModal}
        onClose={() => setShowEnterGroupModal(false)}
        initialHabit={selectedGroupHabit}
        allHabits={habits}
        isDark={isDarkMode}
        onJoinSuccess={() => fetchHabits(true)}
      />

      {/* Habit Milestone Streak Card Modal (Internal Fallback) */}
      <HabitMilestoneModal
        visible={!!internalMilestone}
        habit={internalMilestone?.habit || null}
        streak={internalMilestone?.streak || 0}
        onClose={() => setInternalMilestone(null)}
      />
    </View>
  );
}

const DAY_LABELS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

function formatDateRangeLabel(startYMD: string, endYMD: string): string {
  const sDate = parseYMDToLocalNoon(startYMD);
  const eDate = parseYMDToLocalNoon(endYMD);

  const sMonth = sDate.toLocaleString('en-US', { month: 'short' });
  const eMonth = eDate.toLocaleString('en-US', { month: 'short' });

  return `${sMonth} ${sDate.getDate()}, ${sDate.getFullYear()} — ${eMonth} ${eDate.getDate()}, ${eDate.getFullYear()}`;
}

interface PerformanceHeatmapGridProps {
  item: any;
  shades: HabitColorShades;
  theme: any;
  isDarkMode: boolean;
  t: (key: string, options?: any) => string;
}

function PerformanceHeatmapGrid({
  item,
  shades,
  theme,
  isDarkMode,
  t,
}: PerformanceHeatmapGridProps) {
  const [layoutWidth, setLayoutWidth] = useState<number>(0);
  const [pageOffset, setPageOffset] = useState<number>(0);
  const { width: screenWidth } = useWindowDimensions();

  const today = new Date();
  const todayYMD = formatLocalYMD(today);

  const completedSet = useMemo(() => {
    return new Set<string>(
      (item.completedDates || [])
        .map((d: string) => String(d).slice(0, 10))
        .filter((d: string) => d <= todayYMD)
    );
  }, [item.completedDates, todayYMD]);

  // Compute consecutive streak runs for any completed date
  const getStreakRun = useCallback((targetDate: string): number => {
    if (!completedSet.has(targetDate)) return 0;
    let run = 1;
    let prev = addDaysYMD(targetDate, -1);
    while (completedSet.has(prev)) {
      run++;
      prev = addDaysYMD(prev, -1);
    }
    return run;
  }, [completedSet]);

  const totalCompletedDays = completedSet.size;
  const completionPercent = Math.min(100, Math.round((totalCompletedDays / 365) * 100));
  const averagePerDay = (totalCompletedDays / 365).toFixed(1);

  // Responsive layout geometry
  const availableWidth = Math.max(260, layoutWidth || (screenWidth - 72));
  const DAY_LABEL_WIDTH = 14;
  const DAY_LABEL_MARGIN = 8;
  const GAP = 4;
  const gridAvailableWidth = Math.max(220, availableWidth - DAY_LABEL_WIDTH - DAY_LABEL_MARGIN);

  // 19-week window for chunkier ~13-14px boxy tiles with borderRadius: 4
  // Phones stay at 16–19 weeks. A wide grid (iPhone Duo open, iPad) shows more weeks instead of
  // ever-bigger cells; cells stay square either way.
  const maxCols = gridAvailableWidth > 480 ? 26 : 19;
  const numCols = Math.min(maxCols, Math.max(16, Math.floor((gridAvailableWidth + GAP) / (13 + GAP))));
  const cellSize = Math.floor(((gridAvailableWidth - (numCols - 1) * GAP) / numCols) * 10) / 10;

  // Strict Monday-to-Sunday alignment: Monday=0, Tuesday=1, ..., Sunday=6
  const todayRow = (today.getDay() + 6) % 7;
  const currentWeekMonday = addDaysYMD(todayYMD, -todayRow);

  // When pageOffset === 0, rightmost column is current week ending on today
  // Incrementing pageOffset shifts backward by numCols weeks per page
  const endWeekMonday = addDaysYMD(currentWeekMonday, -pageOffset * numCols * 7);
  const windowStartMonday = addDaysYMD(endWeekMonday, -(numCols - 1) * 7);
  const windowEndDay = pageOffset === 0 ? todayYMD : addDaysYMD(endWeekMonday, 6);

  const dateRangeLabel = formatDateRangeLabel(windowStartMonday, windowEndDay);

  return (
    <View style={[styles.performanceContainer, { backgroundColor: isDarkMode ? shades.perfContainerTint : theme.perfBg }]}>
      <View style={[styles.performanceTopDivider, { backgroundColor: theme.borderColor }]} />
      <View style={styles.performanceHeader}>
        <Text style={[styles.performanceTitle, { color: theme.textSecondary }]}>PERFORMANCE BREAKDOWN</Text>
        <View style={[styles.totalDaysBadge, { backgroundColor: shades.badgeBg }]}>
          <Text style={[styles.totalDaysText, { color: shades.badgeText }]}>
            {t('plan.totalDays', { count: totalCompletedDays })}
          </Text>
        </View>
      </View>

      <View
        style={styles.heatmapOuterWrapper}
        onLayout={(e) => {
          const w = e.nativeEvent.layout.width;
          if (w > 0 && Math.abs(w - layoutWidth) > 1) {
            setLayoutWidth(w);
          }
        }}
      >
        <View style={styles.heatmapRowWithAxis}>
          {/* Day-of-Week Labels Column (M T W T F S S) */}
          <View style={[styles.dayLabelsColumn, { width: DAY_LABEL_WIDTH, marginRight: DAY_LABEL_MARGIN, gap: GAP }]}>
            {DAY_LABELS.map((dayLabel, idx) => (
              <View key={idx} style={{ height: cellSize, justifyContent: 'center', alignItems: 'center' }}>
                <Text
                  style={[
                    styles.dayAxisLabel,
                    {
                      height: cellSize,
                      lineHeight: cellSize,
                      color: isDarkMode ? 'rgba(255, 255, 255, 0.7)' : theme.textSecondary,
                    },
                  ]}
                >
                  {dayLabel}
                </Text>
              </View>
            ))}
          </View>

          {/* Grid columns */}
          <View style={[styles.gridContainer, { gap: GAP }]}>
            {Array.from({ length: numCols }).map((_, colIndex) => (
              <View key={colIndex} style={[styles.dotColumn, { gap: GAP }]}>
                {Array.from({ length: 7 }).map((__, rowIndex) => {
                  const cellDate = addDaysYMD(windowStartMonday, colIndex * 7 + rowIndex);
                  const isFuture = pageOffset === 0 && colIndex === numCols - 1 && rowIndex > todayRow;

                  if (isFuture) {
                    return (
                      <View
                        key={rowIndex}
                        style={{
                          width: cellSize,
                          height: cellSize,
                          borderRadius: 4,
                          borderWidth: 0,
                          backgroundColor: 'transparent',
                          opacity: 0,
                        }}
                      />
                    );
                  }

                  const isCompleted = completedSet.has(cellDate);
                  let cellColor = shades.emptyCell;

                  if (isCompleted) {
                    const run = getStreakRun(cellDate);
                    if (run === 1) cellColor = shades.level1;
                    else if (run === 2) cellColor = shades.level2;
                    else if (run <= 4) cellColor = shades.level3;
                    else cellColor = shades.level4;
                  }

                  return (
                    <View
                      key={rowIndex}
                      style={{
                        width: cellSize,
                        height: cellSize,
                        borderRadius: 4,
                        borderWidth: 0,
                        backgroundColor: cellColor,
                      }}
                    />
                  );
                })}
              </View>
            ))}
          </View>
        </View>
      </View>

      {/* Interactive Time Frame Navigation Footer */}
      <View style={styles.timeFrameFooter}>
        <TouchableOpacity
          style={[
            styles.navPillBtn,
            {
              backgroundColor: shades.emptyCell,
              borderColor: shades.base + '40',
            },
          ]}
          onPress={() => setPageOffset((prev) => prev + 1)}
          activeOpacity={0.7}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessibilityLabel="Previous time period"
        >
          <Ionicons name="chevron-back" size={15} color={isDarkMode ? '#FFFFFF' : theme.textPrimary} />
        </TouchableOpacity>

        <Text
          style={[
            styles.timeFrameText,
            { color: isDarkMode ? 'rgba(255, 255, 255, 0.9)' : theme.textPrimary },
          ]}
        >
          {dateRangeLabel}
        </Text>

        {pageOffset > 0 ? (
          <TouchableOpacity
            style={[
              styles.navPillBtn,
              {
                backgroundColor: shades.emptyCell,
                borderColor: shades.base + '40',
              },
            ]}
            onPress={() => setPageOffset((prev) => Math.max(0, prev - 1))}
            activeOpacity={0.7}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityLabel="Next time period"
          >
            <Ionicons name="chevron-forward" size={15} color={isDarkMode ? '#FFFFFF' : theme.textPrimary} />
          </TouchableOpacity>
        ) : (
          <View style={styles.navPillSpacer} />
        )}
      </View>

      <View style={[styles.statsDivider, { backgroundColor: theme.borderColor }]} />

      <View style={styles.statsRow}>
        <View style={styles.statBox}>
          <Text style={styles.statLabel}>COMPLETION</Text>
          <Text style={[styles.statValue, { color: theme.textPrimary }]}>{completionPercent}%</Text>
        </View>
        <View style={[styles.verticalDivider, { backgroundColor: theme.borderColor }]} />
        <View style={styles.statBox}>
          <Text style={styles.statLabel}>AVERAGE</Text>
          <Text style={[styles.statValue, { color: theme.textPrimary }]}>
            {averagePerDay} <Text style={{ fontSize: 13, fontWeight: '500', color: theme.textSecondary }}>/day</Text>
          </Text>
        </View>
      </View>
    </View>
  );
}

function HabitCardItem({
  item,
  isExpanded,
  onToggleExpand,
  onToggleCheck,
  onOpenMenu,
  onMilestonePress,
  theme,
  isDarkMode,
  t,
}: {
  item: any;
  isExpanded: boolean;
  onToggleExpand: () => void;
  onToggleCheck: () => void;
  onOpenMenu: (e: any) => void;
  onMilestonePress?: (habit: any, streak: number) => void;
  theme: any;
  isDarkMode: boolean;
  t: any;
}) {
  const shades = useMemo(() => getHabitColorShades(item.color, isDarkMode), [item.color, isDarkMode]);
  const isMilestone = STREAK_MILESTONES.includes(item.current_streak || 0);

  return (
    <View
      style={[
        styles.cardWrapper,
        {
          backgroundColor: theme.cardBg,
          borderWidth: 1,
          borderColor: theme.borderColor,
          ...(!isDarkMode ? {
            shadowColor: '#0A1530',
            shadowOpacity: 0.04,
            shadowRadius: 8,
            shadowOffset: { width: 0, height: 2 },
            elevation: 2,
          } : {}),
        },
      ]}
    >
      <View
        style={[
          styles.habitRow,
          isExpanded && [styles.habitRowExpanded, { borderBottomColor: theme.borderColor }],
        ]}
      >
        {/* Left Checkbox: custom tinted surface and solid check with habit color */}
        <TouchableOpacity
          style={[
            styles.checkbox,
            item.completed_today
              ? { backgroundColor: shades.base, borderColor: shades.base }
              : { backgroundColor: shades.emptyCell, borderColor: shades.checkboxBorder, borderWidth: 1.5 },
          ]}
          onPress={(e) => {
            e?.stopPropagation?.();
            onToggleCheck();
          }}
          activeOpacity={0.7}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
        >
          {item.completed_today && <Ionicons name="checkmark" size={14} color="#ffffff" />}
        </TouchableOpacity>

        {/* Middle Habit Body: touchable area to expand/collapse */}
        <TouchableOpacity
          activeOpacity={0.8}
          onPress={(e) => {
            e?.stopPropagation?.();
            onToggleExpand();
          }}
          style={styles.habitBodyTouchable}
        >
          <View
            style={[
              styles.iconBadge,
              {
                backgroundColor: shades.iconBg,
                borderColor: shades.borderColor,
                borderWidth: 1,
              },
            ]}
          >
            <Text style={styles.iconText}>{item.icon || '🎯'}</Text>
          </View>

          <Text
            numberOfLines={1}
            style={[
              styles.habitName,
              { color: theme.textPrimary },
              item.completed_today && styles.habitNameChecked,
            ]}
          >
            {item.name}
          </Text>
        </TouchableOpacity>

        {/* Streak pill badge styled with habit's distinct color identity.
            Tappable: opens Milestone Streak Card if current_streak is in STREAK_MILESTONES */}
        <TouchableOpacity
          activeOpacity={isMilestone ? 0.7 : 1}
          onPress={(e) => {
            e?.stopPropagation?.();
            if (isMilestone) {
              onMilestonePress?.(item, item.current_streak);
            } else {
              onToggleExpand();
            }
          }}
          style={[
            styles.streakBadge,
            { backgroundColor: shades.badgeBg },
            isMilestone && {
              borderWidth: 1,
              borderColor: shades.badgeText + '70',
            },
          ]}
        >
          <Text style={[styles.streakBadgeText, { color: shades.badgeText }]}>
            🔥 {item.current_streak || 0} {item.current_streak === 1 ? 'day' : 'days'}
          </Text>
        </TouchableOpacity>

        {/* Three-Dot Menu Button */}
        <TouchableOpacity
          accessibilityLabel="Open habit options"
          accessibilityRole="button"
          hitSlop={{ top: 16, bottom: 16, left: 16, right: 16 }}
          onPress={(e) => {
            e?.stopPropagation?.();
            onOpenMenu(e);
          }}
          style={styles.optionsButton}
        >
          <Ionicons name="ellipsis-vertical" size={18} color={theme.textSecondary} />
        </TouchableOpacity>
      </View>

      {isExpanded && (
        <PerformanceHeatmapGrid
          item={item}
          shades={shades}
          theme={theme}
          isDarkMode={isDarkMode}
          t={t}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '700',
    marginBottom: 14,
    letterSpacing: -0.2,
  },
  list: {
    gap: 12,
    marginBottom: 14,
  },
  cardWrapper: {
    borderRadius: 14,
    overflow: 'hidden',
    position: 'relative',
  },
  habitRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
    position: 'relative',
    zIndex: 10,
  },
  habitRowExpanded: {
    borderBottomWidth: 1,
  },
  addingHabitRow: {
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderRadius: 14,
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  checkboxChecked: {
    backgroundColor: '#1951fc',
    borderColor: '#1951fc',
  },
  iconBadge: {
    width: 32,
    height: 32,
    borderRadius: 8,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 10,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 1,
    elevation: 1,
  },
  iconText: {
    fontSize: 16,
  },
  habitName: {
    flex: 1,
    fontSize: 15,
    fontWeight: '600',
  },
  habitNameChecked: {
    color: '#8E95A9',
    textDecorationLine: 'line-through',
  },
  activeHabitsText: {
    color: '#8E95A9',
    fontSize: 12,
    marginRight: 6,
    fontWeight: '500',
  },
  streakBadge: {
    paddingHorizontal: 9,
    paddingVertical: 3.5,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 6,
  },
  streakBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.1,
  },
  habitBodyTouchable: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 2,
    marginRight: 6,
  },
  optionsButton: {
    padding: 6,
    zIndex: 20,
    justifyContent: 'center',
    alignItems: 'center',
  },
  menuBackdrop: {
    position: 'absolute',
    top: -1000,
    bottom: -1000,
    left: -1000,
    right: -1000,
    backgroundColor: 'transparent',
    zIndex: 5,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  modalDropdownMenu: {
    position: 'absolute',
    width: 205,
    borderRadius: 16,
    paddingVertical: 8,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.25,
    shadowRadius: 12,
    elevation: 10,
    borderWidth: 1,
  },
  dropdownMenu: {
    position: 'absolute',
    top: 48,
    right: 16,
    width: 205,
    borderRadius: 16,
    paddingVertical: 8,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.25,
    shadowRadius: 12,
    elevation: 5,
    borderWidth: 1,
    zIndex: 100,
  },
  menuItem: {
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  menuItemText: {
    fontSize: 14,
    fontWeight: '500',
  },
  menuDivider: {
    height: 1,
    marginVertical: 4,
  },
  menuItemDelete: {
    color: '#EF4444',
    fontWeight: '600',
  },
  performanceTopDivider: {
    height: 1,
    marginBottom: 12,
  },
  performanceContainer: {
    padding: 16,
  },
  performanceHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  performanceTitle: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  totalDaysBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  totalDaysText: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  heatmapOuterWrapper: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 4,
  },
  heatmapRowWithAxis: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    width: '100%',
  },
  dayLabelsColumn: {
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'flex-start',
  },
  dayAxisLabel: {
    fontSize: 11,
    fontWeight: '600',
    textAlign: 'center',
    includeFontPadding: false,
  },
  gridContainer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flex: 1,
  },
  dotColumn: {
    flexDirection: 'column',
  },
  timeFrameFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 14,
    marginBottom: 4,
    width: '100%',
  },
  navPillBtn: {
    width: 38,
    height: 28,
    borderRadius: 14,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  navPillSpacer: {
    width: 38,
    height: 28,
  },
  timeFrameText: {
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
  },
  statsDivider: {
    height: 1,
    marginBottom: 14,
    marginTop: 14,
  },
  statsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
  },
  statBox: {
    alignItems: 'center',
    flex: 1,
  },
  statLabel: {
    color: '#8E95A9',
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.5,
    marginBottom: 4,
  },
  statValue: {
    fontSize: 20,
    fontWeight: '700',
  },
  verticalDivider: {
    width: 1,
    height: 32,
  },
  inlineEmojiInput: {
    width: 32,
    height: 32,
    borderWidth: 1,
    borderRadius: 8,
    textAlign: 'center',
    fontSize: 16,
    marginRight: 10,
    padding: 0,
  },
  inlineInput: {
    flex: 1,
    fontSize: 15,
    fontWeight: '500',
    padding: 0,
  },
  checkButton: {
    padding: 2,
  },
  orangeButton: {
    alignSelf: 'flex-start',
    backgroundColor: 'transparent',
    paddingHorizontal: 4,
    paddingVertical: 8,
  },
  orangeButtonText: {
    fontSize: 14,
    fontWeight: '700',
  },
});
