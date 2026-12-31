import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import { Appearance, AppState, DeviceEventEmitter, NativeModules, Platform } from 'react-native';

const updateAndroidWidgetSnapshot = (widgetName: string, payload: Record<string, any>) => {
  try {
    NativeModules.FocalystWidgets?.updateSnapshot(widgetName, JSON.stringify(payload));
  } catch {}
};
import { calculateHabitStreak } from '../utils/streak';
import { HABIT_GROUP_UPDATED_EVENT } from './habitGroupService';

function getExpoWidgetsModule(): typeof import('expo-widgets') | null {
  if (Constants.executionEnvironment === ExecutionEnvironment.StoreClient) {
    return null;
  }
  try {
    return require('expo-widgets');
  } catch {
    return null;
  }
}
import { queryCache } from '../utils/queryCache';
import { getCoalescedSession } from '../utils/supabase';
import { apiFetch } from './apiClient';
import StreakWidget from '../widgets/StreakWidget';
import HeatmapWidget from '../widgets/HeatmapWidget';
import TodoWidget from '../widgets/TodoWidget';
import CountdownWidget from '../widgets/CountdownWidget';
import PomodoroWidget from '../widgets/PomodoroWidget';
import CalendarWidget from '../widgets/CalendarWidget';
import VoiceNoteWidget from '../widgets/VoiceNoteWidget';
import type {
  CalendarEventItem,
  HabitHeatmapItem,
  HabitWidgetToggleEntry,
  HabitWidgetToggleValue,
  SystemColorScheme,
  TodoItem,
  WidgetColorPreset,
} from '../widgets/types';

const WIDGET_PRESET_STORAGE_KEY = '@focalyst_widget_color_preset';
export const POMODORO_SESSION_STORAGE_KEY = '@focalyst_pomodoro_session_v1';
const COMPLETED_FROM_WIDGET_KEY = '@focalyst_widget_completed_task_ids';
export const HABIT_TOGGLES_FROM_WIDGET_KEY = '@focalyst_widget_toggled_habits_v1';
export const CALENDAR_EVENTS_STORAGE_KEY = '@focalyst_calendar_events_widget_v1';
export const TODO_TASKS_STORAGE_KEY = '@focalyst_todo_tasks_widget_v1';
export const HABITS_WIDGET_STORAGE_KEY = '@focalyst_habits_widget_v1';
export const COUNTDOWNS_WIDGET_STORAGE_KEY = '@focalyst_countdowns_widget_v1';
export const SELECTED_WIDGET_HABIT_KEY = '@focalyst/selected_widget_habit_id';
export const SELECTED_WIDGET_COUNTDOWN_KEY = '@focalyst/selected_widget_countdown_id';

export type WidgetDomain = 'tasks' | 'habits' | 'countdowns' | 'calendar' | 'pomodoro';
const hydratedDomains = new Set<WidgetDomain>();

export interface CountdownWidgetItem {
  id: string;
  title: string;
  dateLabel: string;
  targetDateIso: string;
}

export type FocalystWidgetPayload = {
  preset: WidgetColorPreset;
  snapshotDate?: string;
  habitName: string;
  streakDays: number;
  totalDays: number;
  gridLevels: number[];
  habits: HabitHeatmapItem[];
  tasks: TodoItem[];
  calendarEvents: CalendarEventItem[];
  upcomingCalendarEvents: CalendarEventItem[];
  countdown: { title: string; dateLabel: string; targetDateIso: string };
  countdowns?: CountdownWidgetItem[];
  pomodoro: {
    taskLabel: string;
    durationSeconds: number;
    isRunning: boolean;
    endTimeMs?: number;
    updatedAtMs?: number;
  };
};

let currentPayload: FocalystWidgetPayload = {
  preset: 'white',
  snapshotDate: undefined,
  habitName: '',
  streakDays: 0,
  totalDays: 0,
  gridLevels: Array(35).fill(0),
  habits: [],
  tasks: [],
  calendarEvents: [],
  upcomingCalendarEvents: [],
  countdown: {
    title: '',
    dateLabel: '',
    targetDateIso: '',
  },
  countdowns: [],
  pomodoro: {
    taskLabel: 'Focus',
    durationSeconds: 1500,
    isRunning: false,
    updatedAtMs: 0,
  },
};

let isHydrated = false;
let isReconciling = false;
let hydrationPromise: Promise<void> | null = null;

type TaskCompleteHandler = (completedTaskIds: string[]) => Promise<void> | void;
type HabitToggleHandler = (toggledHabits: Record<string, HabitWidgetToggleValue>) => Promise<void> | void;
type PomodoroSyncHandler = (pomodoro: FocalystWidgetPayload['pomodoro']) => void;

const taskCompleteHandlers = new Set<TaskCompleteHandler>();
const habitToggleHandlers = new Set<HabitToggleHandler>();
const pomodoroSyncHandlers = new Set<PomodoroSyncHandler>();
const payloadListeners = new Set<() => void>();

export const registerWidgetTaskCompleteHandler = (handler: TaskCompleteHandler) => {
  taskCompleteHandlers.add(handler);
  return () => taskCompleteHandlers.delete(handler);
};

export const registerWidgetHabitToggleHandler = (handler: HabitToggleHandler) => {
  habitToggleHandlers.add(handler);
  return () => habitToggleHandlers.delete(handler);
};

export const registerWidgetPomodoroSyncHandler = (handler: PomodoroSyncHandler) => {
  pomodoroSyncHandlers.add(handler);
  return () => pomodoroSyncHandlers.delete(handler);
};

export const subscribeToWidgetPayload = (cb: () => void) => {
  payloadListeners.add(cb);
  return () => payloadListeners.delete(cb);
};

export const getWidgetPayload = () => currentPayload;
export const getActiveWidgetPreset = (): WidgetColorPreset => currentPayload.preset;

export const getSystemScheme = (): SystemColorScheme =>
  Appearance.getColorScheme() === 'light' ? 'light' : 'dark';

export const formatLocalYYYYMMDD = (d: Date): string => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

export const getTodayYYYYMMDD = (): string => formatLocalYYYYMMDD(new Date());

export const getTodayIndexInMonthlyGrid = (referenceDate: Date = new Date()): number => {
  const firstDayOfMonth = new Date(referenceDate.getFullYear(), referenceDate.getMonth(), 1);
  const startOffset = (firstDayOfMonth.getDay() + 6) % 7;
  return startOffset + referenceDate.getDate() - 1;
};

export const formatDateDMY = (dateInput: string | Date): string => {
  const d = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  if (isNaN(d.getTime())) return '17/12/2026';
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  return `${day}/${month}/${year}`;
};

export const ensureWidgetStateHydrated = async (): Promise<void> => {
  if (isHydrated) return;
  if (hydrationPromise) return hydrationPromise;

  hydrationPromise = (async () => {
    try {
      const [savedPreset, savedPomo, savedCalendar, savedTasks, savedHabits, savedCountdowns] = await Promise.all([
        AsyncStorage.getItem(WIDGET_PRESET_STORAGE_KEY),
        AsyncStorage.getItem(POMODORO_SESSION_STORAGE_KEY),
        AsyncStorage.getItem(CALENDAR_EVENTS_STORAGE_KEY),
        AsyncStorage.getItem(TODO_TASKS_STORAGE_KEY),
        AsyncStorage.getItem(HABITS_WIDGET_STORAGE_KEY),
        AsyncStorage.getItem(COUNTDOWNS_WIDGET_STORAGE_KEY),
      ]);
      if (savedPreset) {
        currentPayload.preset = savedPreset as WidgetColorPreset;
      }
      if (savedCalendar) {
        try {
          const parsedCal = JSON.parse(savedCalendar);
          if (Array.isArray(parsedCal)) {
            currentPayload.calendarEvents = parsedCal;
            hydratedDomains.add('calendar');
          } else if (parsedCal && typeof parsedCal === 'object') {
            if (Array.isArray(parsedCal.events)) {
              currentPayload.calendarEvents = parsedCal.events;
            } else if (Array.isArray(parsedCal.today)) {
              currentPayload.calendarEvents = parsedCal.today;
            }
            if (Array.isArray(parsedCal.upcoming)) {
              currentPayload.upcomingCalendarEvents = parsedCal.upcoming;
            }
            hydratedDomains.add('calendar');
          }
        } catch {}
      }
      if (savedTasks) {
        try {
          const parsedTasks = JSON.parse(savedTasks);
          if (Array.isArray(parsedTasks)) {
            currentPayload.tasks = parsedTasks;
            hydratedDomains.add('tasks');
          }
        } catch {}
      }
      if (savedHabits) {
        try {
          const parsedHabits = JSON.parse(savedHabits);
          if (parsedHabits && typeof parsedHabits === 'object') {
            if (typeof parsedHabits.habitName === 'string') currentPayload.habitName = parsedHabits.habitName;
            if (typeof parsedHabits.streakDays === 'number') currentPayload.streakDays = parsedHabits.streakDays;
            if (typeof parsedHabits.totalDays === 'number') currentPayload.totalDays = parsedHabits.totalDays;
            if (Array.isArray(parsedHabits.gridLevels)) currentPayload.gridLevels = parsedHabits.gridLevels;
            if (Array.isArray(parsedHabits.habits)) currentPayload.habits = parsedHabits.habits;
            hydratedDomains.add('habits');
          }
        } catch {}
      }
      if (savedCountdowns) {
        try {
          const parsedCd = JSON.parse(savedCountdowns);
          if (parsedCd && typeof parsedCd === 'object') {
            if (parsedCd.countdown && typeof parsedCd.countdown === 'object') {
              currentPayload.countdown = parsedCd.countdown;
            }
            if (Array.isArray(parsedCd.countdowns)) {
              currentPayload.countdowns = parsedCd.countdowns;
            }
            hydratedDomains.add('countdowns');
          }
        } catch {}
      }
      if (savedPomo) {
        const parsed = JSON.parse(savedPomo);
        if (parsed && typeof parsed === 'object') {
          if (parsed.isRunning && parsed.endTimeMs) {
            const rem = Math.max(0, Math.ceil((parsed.endTimeMs - Date.now()) / 1000));
            currentPayload.pomodoro = {
              ...currentPayload.pomodoro,
              ...parsed,
              isRunning: rem > 0,
              durationSeconds: rem > 0 ? rem : 1500,
            };
          } else {
            currentPayload.pomodoro = { ...currentPayload.pomodoro, ...parsed };
          }
          hydratedDomains.add('pomodoro');
        }
      }
    } catch {}
    isHydrated = true;
  })();

  return hydrationPromise;
};

export const setWidgetColorPreset = async (preset: WidgetColorPreset) => {
  await ensureWidgetStateHydrated();
  currentPayload = { ...currentPayload, preset };
  try {
    await AsyncStorage.setItem(WIDGET_PRESET_STORAGE_KEY, preset);
  } catch {}
  await pushSnapshotsToNativeWidgets(undefined, 'all');
  payloadListeners.forEach((cb) => cb());
};

// Reconciles ticks from TodoWidget and Start/End actions from PomodoroWidget BEFORE app overwrites widgets
export const reconcileWidgetsToApp = async (knownUserId?: string) => {
  if (!getExpoWidgetsModule()) return;
  if (isReconciling) return;
  isReconciling = true;
  try {
    let activeUserId = knownUserId;
    if (!activeUserId) {
      try {
        const { data } = await getCoalescedSession();
        activeUserId = data?.session?.user?.id;
      } catch {}
    }

    await ensureWidgetStateHydrated();

    // 1. Check TodoWidget timeline for tasks ticked off on the Home Screen
    const todoTimeline = await TodoWidget.getTimeline();
    const completedIds = new Set<string>();

    for (const entry of todoTimeline) {
      const p = entry?.props;
      if (p?.lastCompletedTaskId) completedIds.add(p.lastCompletedTaskId);
      if (Array.isArray(p?.completedTaskIds)) {
        p.completedTaskIds.forEach((id: string) => completedIds.add(id));
      }
      if (Array.isArray(p?.tasks)) {
        p.tasks.forEach((t: TodoItem) => {
          if (t.completed) completedIds.add(t.id);
        });
      }
    }

    if (completedIds.size > 0) {
      const idsArray = Array.from(completedIds);
      // Persist completed IDs so even if Plan screen mounts later, it filters them out
      const existingRaw = await AsyncStorage.getItem(COMPLETED_FROM_WIDGET_KEY);
      const existingIds: string[] = existingRaw ? JSON.parse(existingRaw) : [];
      const mergedIds = Array.from(new Set([...existingIds, ...idsArray]));
      await AsyncStorage.setItem(COMPLETED_FROM_WIDGET_KEY, JSON.stringify(mergedIds));

      currentPayload.tasks = currentPayload.tasks.filter((t) => !completedIds.has(t.id));
      if (taskCompleteHandlers.size > 0) {
        for (const handler of taskCompleteHandlers) {
          await handler(mergedIds);
        }
      } else {
        try {
          await Promise.all(
            mergedIds.map((id) =>
              apiFetch('/api/tasks', {
                method: 'PATCH',
                body: JSON.stringify({ id, is_completed: true }),
              })
            )
          );
        } catch {}
      }
    }

    // 1b. Check StreakWidget & HeatmapWidget timelines for habits toggled on the Home Screen
    const [streakTimeline, heatmapTimeline] = await Promise.all([
      StreakWidget.getTimeline(),
      HeatmapWidget.getTimeline(),
    ]);
    const toggleEvents: {
      updatedAtMs: number;
      snapshotDate: string;
      map: Record<string, HabitWidgetToggleValue>;
    }[] = [];
    const todayYYYYMMDD = getTodayYYYYMMDD();

    for (const timeline of [streakTimeline, heatmapTimeline]) {
      if (Array.isArray(timeline) && timeline.length > 0) {
        for (const entry of timeline) {
          const p: any = entry?.props ?? entry;
          if (p?.toggledHabitMap && typeof p.toggledHabitMap === 'object' && Object.keys(p.toggledHabitMap).length > 0) {
            const snapDate =
              typeof p.snapshotDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.snapshotDate)
                ? p.snapshotDate
                : todayYYYYMMDD;
            toggleEvents.push({
              updatedAtMs: typeof p.updatedAtMs === 'number' ? p.updatedAtMs : 0,
              snapshotDate: snapDate,
              map: p.toggledHabitMap,
            });
          }
        }
      }
    }

    toggleEvents.sort((a, b) => a.updatedAtMs - b.updatedAtMs);
    const latestStreakToggles: Record<string, HabitWidgetToggleEntry> = {};
    for (const evt of toggleEvents) {
      for (const [hId, rawVal] of Object.entries(evt.map)) {
        if (typeof rawVal === 'boolean') {
          latestStreakToggles[hId] = {
            completed: rawVal,
            date: evt.snapshotDate,
            updatedAtMs: evt.updatedAtMs,
          };
        } else if (rawVal && typeof rawVal === 'object') {
          const entryDate =
            typeof rawVal.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawVal.date)
              ? rawVal.date
              : evt.snapshotDate;
          latestStreakToggles[hId] = {
            completed: Boolean(rawVal.completed),
            date: entryDate,
            updatedAtMs: typeof rawVal.updatedAtMs === 'number' ? rawVal.updatedAtMs : evt.updatedAtMs,
          };
        }
      }
    }

    const toggledHabitIds = Object.keys(latestStreakToggles);
    if (toggledHabitIds.length > 0) {
      const existingRaw = await AsyncStorage.getItem(HABIT_TOGGLES_FROM_WIDGET_KEY);
      const existingMap: Record<string, HabitWidgetToggleValue> = existingRaw ? JSON.parse(existingRaw) : {};
      const mergedToggles: Record<string, HabitWidgetToggleValue> = { ...existingMap, ...latestStreakToggles };
      await AsyncStorage.setItem(HABIT_TOGGLES_FROM_WIDGET_KEY, JSON.stringify(mergedToggles));

      const todayIdx = getTodayIndexInMonthlyGrid();
      let selectedHabitId: string | null = null;
      try {
        selectedHabitId = await AsyncStorage.getItem(SELECTED_WIDGET_HABIT_KEY);
      } catch {}

      currentPayload.habits = currentPayload.habits.map((h) => {
        if (!(h.id in latestStreakToggles)) return h;
        const toggleEntry = latestStreakToggles[h.id];
        if (toggleEntry.date !== todayYYYYMMDD) return h;
        const nextDone = Boolean(toggleEntry.completed);
        const wasDone = Boolean(h.completedToday);
        if (wasDone === nextDone) return h;

        const curStreak = Math.max(0, Math.floor(Number(h.streakDays ?? h.totalDays) || 0));
        const nextStreak = nextDone ? curStreak + 1 : Math.max(0, curStreak - 1);
        const curTotal = Math.max(0, Math.floor(Number(h.totalDays) || 0));
        const nextTotal = nextDone ? curTotal + 1 : Math.max(0, curTotal - 1);
        const nextGrid = Array.isArray(h.gridLevels) ? [...h.gridLevels] : new Array(35).fill(0);
        if (todayIdx >= 0 && todayIdx < 35) {
          nextGrid[todayIdx] = nextDone ? 4 : 1;
        }
        return {
          ...h,
          completedToday: nextDone,
          streakDays: nextStreak,
          totalDays: nextTotal,
          gridLevels: nextGrid,
        };
      });

      const activeHeatmapHabit =
        (selectedHabitId && currentPayload.habits.find((h) => h.id === selectedHabitId)) ||
        currentPayload.habits.find((h) => h.habitName === currentPayload.habitName) ||
        currentPayload.habits[0];

      if (activeHeatmapHabit) {
        currentPayload.habitName = activeHeatmapHabit.habitName;
        currentPayload.streakDays = activeHeatmapHabit.streakDays ?? activeHeatmapHabit.totalDays;
        currentPayload.totalDays = activeHeatmapHabit.totalDays;
        currentPayload.gridLevels = activeHeatmapHabit.gridLevels;
      }

      if (habitToggleHandlers.size > 0) {
        for (const handler of habitToggleHandlers) {
          await handler(mergedToggles);
        }
      } else {
        try {
          const uid = activeUserId;
          if (uid) {
            for (const [hId, toggleEntry] of Object.entries(latestStreakToggles)) {
              const targetDate = toggleEntry.date || todayYYYYMMDD;
              let serverHabit: any = null;
              if (toggleEntry.completed) {
                const res = await apiFetch<{ log: any; habit?: any }>('/api/habits/log', {
                  method: 'POST',
                  body: JSON.stringify({ habit_id: hId, completed_date: targetDate }),
                });
                serverHabit = res?.habit;
              } else {
                const res = await apiFetch<{ success: boolean; habit?: any }>(
                  `/api/habits/log?habit_id=${encodeURIComponent(hId)}&completed_date=${encodeURIComponent(targetDate)}`,
                  { method: 'DELETE' }
                );
                serverHabit = res?.habit;
              }

              if (serverHabit) {
                currentPayload.habits = currentPayload.habits.map((item) =>
                  item.id === hId
                    ? {
                        ...item,
                        streakDays: serverHabit.current_streak ?? item.streakDays,
                      }
                    : item
                );
              }
            }
            await AsyncStorage.setItem(
              HABITS_WIDGET_STORAGE_KEY,
              JSON.stringify({
                habitName: currentPayload.habitName,
                streakDays: currentPayload.streakDays,
                totalDays: currentPayload.totalDays,
                gridLevels: currentPayload.gridLevels,
                habits: currentPayload.habits,
              })
            ).catch(() => {});
            DeviceEventEmitter.emit(HABIT_GROUP_UPDATED_EVENT);
          }
        } catch {}
      }
    }

    // 2. Inspect the latest entry in PomodoroWidget timeline for widget-initiated Start/End
    const pomoTimeline = await PomodoroWidget.getTimeline();
    let latestEntry: any = null;

    if (Array.isArray(pomoTimeline) && pomoTimeline.length > 0) {
      for (const item of pomoTimeline) {
        const p: any = item?.props ?? item;
        if (!p) continue;
        const entryTime =
          p.updatedAtMs ?? (item?.date instanceof Date ? item.date.getTime() : 0);
        if (!latestEntry) {
          latestEntry = { ...p, _time: entryTime };
        } else if (entryTime >= (latestEntry._time ?? 0)) {
          latestEntry = { ...p, _time: entryTime };
        }
      }
      if (!latestEntry) {
        const lastItem = pomoTimeline[pomoTimeline.length - 1];
        latestEntry = lastItem?.props ?? lastItem;
      }
    }

    if (latestEntry) {
      if (
        latestEntry.lastAction === 'end' ||
        (latestEntry.source === 'widget' && latestEntry.isRunning === false)
      ) {
        // User tapped "End" on the widget -> immediately terminate the session, clear endTimeMs, and notify handlers
        currentPayload.pomodoro = {
          taskLabel: 'Focus',
          isRunning: false,
          durationSeconds: 1500,
          endTimeMs: 0,
          updatedAtMs: Date.now(),
        };
        await AsyncStorage.setItem(
          POMODORO_SESSION_STORAGE_KEY,
          JSON.stringify(currentPayload.pomodoro)
        );
        // Overwrite the widget timeline on iOS with a single idle snapshot so all future entries are cleared
        if (Platform.OS === 'ios' && typeof PomodoroWidget.updateTimeline === 'function') {
          PomodoroWidget.updateTimeline([
            {
              date: new Date(),
              props: {
                preset: currentPayload.preset,
                systemScheme: getSystemScheme(),
                taskLabel: 'Focus',
                durationSeconds: 1500,
                isRunning: false,
                endTimeMs: 0,
                lastAction: 'none',
                source: 'app',
                updatedAtMs: Date.now(),
              },
            },
          ]);
        }
        const resetPomodoroProps = {
          preset: currentPayload.preset,
          systemScheme: getSystemScheme(),
          taskLabel: 'Focus',
          durationSeconds: 1500,
          isRunning: false,
          endTimeMs: 0,
          lastAction: 'none' as const,
          source: 'app' as const,
          updatedAtMs: Date.now(),
        };
        if (Platform.OS === 'android') {
          updateAndroidWidgetSnapshot('PomodoroWidget', resetPomodoroProps);
        } else {
          PomodoroWidget.updateSnapshot(resetPomodoroProps);
        }
        pomodoroSyncHandlers.forEach((h) => h(currentPayload.pomodoro));
        payloadListeners.forEach((cb) => cb());
      } else if (
        latestEntry.lastAction === 'start' ||
        (latestEntry.isRunning === true && (latestEntry.endTimeMs ?? 0) > Date.now())
      ) {
        const targetEndMs =
          latestEntry.endTimeMs && latestEntry.endTimeMs > Date.now()
            ? latestEntry.endTimeMs
            : Date.now() + (latestEntry.durationSeconds || 1500) * 1000;
        const rem = Math.max(1, Math.ceil((targetEndMs - Date.now()) / 1000));
        currentPayload.pomodoro = {
          taskLabel: latestEntry.taskLabel || 'Focus',
          isRunning: true,
          durationSeconds: rem,
          endTimeMs: targetEndMs,
          updatedAtMs: Date.now(),
        };
        await AsyncStorage.setItem(
          POMODORO_SESSION_STORAGE_KEY,
          JSON.stringify(currentPayload.pomodoro)
        );
        pomodoroSyncHandlers.forEach((h) => h(currentPayload.pomodoro));
        payloadListeners.forEach((cb) => cb());
      }
    }
  } catch {} finally {
    isReconciling = false;
  }
};

export const consumeWidgetCompletedTaskIds = async (): Promise<string[]> => {
  try {
    const raw = await AsyncStorage.getItem(COMPLETED_FROM_WIDGET_KEY);
    if (!raw) return [];
    return JSON.parse(raw);
  } catch {
    return [];
  }
};

export const clearWidgetCompletedTaskIds = async (idsToClear?: string[]): Promise<void> => {
  try {
    if (!idsToClear) {
      await AsyncStorage.removeItem(COMPLETED_FROM_WIDGET_KEY);
      return;
    }
    const clearSet = new Set(idsToClear.map(String));
    const existing = await consumeWidgetCompletedTaskIds();
    const remaining = existing.filter((id) => !clearSet.has(String(id)));
    if (remaining.length === 0) {
      await AsyncStorage.removeItem(COMPLETED_FROM_WIDGET_KEY);
    } else {
      await AsyncStorage.setItem(COMPLETED_FROM_WIDGET_KEY, JSON.stringify(remaining));
    }
  } catch {}
};

export const consumeWidgetToggledHabits = async (): Promise<Record<string, HabitWidgetToggleValue>> => {
  try {
    const raw = await AsyncStorage.getItem(HABIT_TOGGLES_FROM_WIDGET_KEY);
    if (!raw) return {};
    return JSON.parse(raw);
  } catch {
    return {};
  }
};

export const clearWidgetToggledHabits = async (): Promise<void> => {
  try {
    await AsyncStorage.removeItem(HABIT_TOGGLES_FROM_WIDGET_KEY);
  } catch {}
};

export const completeTaskFromWidgetPreview = async (taskId: string, knownUserId?: string) => {
  const existingRaw = await AsyncStorage.getItem(COMPLETED_FROM_WIDGET_KEY);
  const existingIds: string[] = existingRaw ? JSON.parse(existingRaw) : [];
  const mergedIds = Array.from(new Set([...existingIds, String(taskId)]));
  await AsyncStorage.setItem(COMPLETED_FROM_WIDGET_KEY, JSON.stringify(mergedIds));

  currentPayload = {
    ...currentPayload,
    tasks: currentPayload.tasks.filter((t) => String(t.id) !== String(taskId)),
  };

  if (taskCompleteHandlers.size > 0) {
    for (const handler of taskCompleteHandlers) {
      await handler(mergedIds);
    }
  } else {
    try {
      await apiFetch('/api/tasks', {
        method: 'PATCH',
        body: JSON.stringify({ id: taskId, is_completed: true }),
      });
      let uid = knownUserId;
      if (!uid) {
        try {
          const { data } = await getCoalescedSession();
          uid = data?.session?.user?.id;
        } catch {}
      }
      if (uid) {
        const cached = queryCache.getSync<any[]>(`user:${uid}:tasks`);
        if (cached) {
          queryCache.setSync(
            `user:${uid}:tasks`,
            cached.filter((t: any) => String(t.id) !== String(taskId))
          );
        }
      }
    } catch {}
  }

  await AsyncStorage.setItem(TODO_TASKS_STORAGE_KEY, JSON.stringify(currentPayload.tasks)).catch(() => {});
  await pushSnapshotsToNativeWidgets(undefined, ['tasks']);
  payloadListeners.forEach((cb) => cb());
};

export const toggleHabitFromWidgetPreview = async (habitId: string, knownUserId?: string) => {
  const target = currentPayload.habits.find((h) => h.id === habitId);
  if (!target) return;

  const nextDone = !Boolean(target.completedToday);
  const curStreak = Math.max(0, Math.floor(Number(target.streakDays ?? target.totalDays) || 0));
  const nextStreak = nextDone ? curStreak + 1 : Math.max(0, curStreak - 1);
  const curTotal = Math.max(0, Math.floor(Number(target.totalDays) || 0));
  const nextTotal = nextDone ? curTotal + 1 : Math.max(0, curTotal - 1);
  const todayIdx = getTodayIndexInMonthlyGrid();
  const nextGrid = Array.isArray(target.gridLevels) ? [...target.gridLevels] : new Array(35).fill(0);
  if (todayIdx >= 0 && todayIdx < 35) {
    nextGrid[todayIdx] = nextDone ? 4 : 1;
  }

  const nextHabits = currentPayload.habits.map((h) =>
    h.id === habitId
      ? {
          ...h,
          completedToday: nextDone,
          streakDays: nextStreak,
          totalDays: nextTotal,
          gridLevels: nextGrid,
        }
      : h
  );

  let selectedHabitId: string | null = null;
  try {
    selectedHabitId = await AsyncStorage.getItem(SELECTED_WIDGET_HABIT_KEY);
  } catch {}
  const activeHeatmapHabit =
    (selectedHabitId && nextHabits.find((h) => h.id === selectedHabitId)) ||
    nextHabits.find((h) => h.habitName === currentPayload.habitName) ||
    nextHabits[0];

  currentPayload = {
    ...currentPayload,
    habits: nextHabits,
    ...(activeHeatmapHabit
      ? {
          habitName: activeHeatmapHabit.habitName,
          streakDays: activeHeatmapHabit.streakDays ?? activeHeatmapHabit.totalDays,
          totalDays: activeHeatmapHabit.totalDays,
          gridLevels: activeHeatmapHabit.gridLevels,
        }
      : {}),
  };

  const today = getTodayYYYYMMDD();
  const existingRaw = await AsyncStorage.getItem(HABIT_TOGGLES_FROM_WIDGET_KEY);
  const existingMap: Record<string, HabitWidgetToggleValue> = existingRaw ? JSON.parse(existingRaw) : {};
  const mergedToggles: Record<string, HabitWidgetToggleValue> = {
    ...existingMap,
    [habitId]: { completed: nextDone, date: today, updatedAtMs: Date.now() },
  };
  await AsyncStorage.setItem(HABIT_TOGGLES_FROM_WIDGET_KEY, JSON.stringify(mergedToggles));

  if (habitToggleHandlers.size > 0) {
    for (const handler of habitToggleHandlers) {
      await handler(mergedToggles);
    }
  } else {
    try {
      let uid = knownUserId;
      if (!uid) {
        try {
          const { data } = await getCoalescedSession();
          uid = data?.session?.user?.id;
        } catch {}
      }
      if (uid) {
        let serverHabit: any = null;
        if (nextDone) {
          const res = await apiFetch<{ log: any; habit?: any }>('/api/habits/log', {
            method: 'POST',
            body: JSON.stringify({
              habit_id: habitId,
              completed_date: today,
              current_streak: nextStreak,
            }),
          });
          serverHabit = res?.habit;
        } else {
          const res = await apiFetch<{ success: boolean; habit?: any }>(
            `/api/habits/log?habit_id=${encodeURIComponent(habitId)}&completed_date=${encodeURIComponent(today)}&current_streak=${nextStreak}`,
            { method: 'DELETE' }
          );
          serverHabit = res?.habit;
        }
        if (serverHabit) {
          currentPayload.habits = currentPayload.habits.map((h) =>
            h.id === habitId
              ? { ...h, streakDays: serverHabit.current_streak ?? h.streakDays }
              : h
          );
        }
        DeviceEventEmitter.emit(HABIT_GROUP_UPDATED_EVENT);
      }
    } catch {}
  }

  await AsyncStorage.setItem(
    HABITS_WIDGET_STORAGE_KEY,
    JSON.stringify({
      habitName: currentPayload.habitName,
      streakDays: currentPayload.streakDays,
      totalDays: currentPayload.totalDays,
      gridLevels: currentPayload.gridLevels,
      habits: currentPayload.habits,
    })
  ).catch(() => {});
  await pushSnapshotsToNativeWidgets(undefined, ['habits']);
  payloadListeners.forEach((cb) => cb());
};

const pushSnapshotsToNativeWidgets = async (
  overrideScheme?: SystemColorScheme,
  domains?: Iterable<WidgetDomain> | 'all'
) => {
  if (Platform.OS === 'ios' && !getExpoWidgetsModule()) return;
  if (Platform.OS === 'android' && !NativeModules.FocalystWidgets) return;
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') return;
  await ensureWidgetStateHydrated();
  const targetDomains =
    domains === 'all' || domains === undefined
      ? hydratedDomains
      : new Set<WidgetDomain>(domains);
  const pushVoiceNote = domains === 'all';

  const systemScheme = overrideScheme ?? getSystemScheme();
  const preset = currentPayload.preset;
  const nowDate = new Date();
  const todayStr = formatLocalYYYYMMDD(nowDate);
  const tomorrowMidnight = new Date(
    nowDate.getFullYear(),
    nowDate.getMonth(),
    nowDate.getDate() + 1,
    0,
    0,
    5
  );
  const tomorrowStr = formatLocalYYYYMMDD(tomorrowMidnight);
  const dayAfterMidnight = new Date(
    nowDate.getFullYear(),
    nowDate.getMonth(),
    nowDate.getDate() + 2,
    0,
    0,
    5
  );
  const dayAfterStr = formatLocalYYYYMMDD(dayAfterMidnight);
  const nowMs = Date.now();
  currentPayload.snapshotDate = todayStr;

  // 8-entry midnight timeline dates: [nowDate, today+1 @ 00:00:01, ..., today+7 @ 00:00:01] (local time)
  const timelineDates: Date[] = [
    nowDate,
    ...Array.from({ length: 7 }, (_, i) =>
      new Date(
        nowDate.getFullYear(),
        nowDate.getMonth(),
        nowDate.getDate() + i + 1,
        0,
        0,
        1,
        0
      )
    ),
  ];

  if (targetDomains.has('habits')) {
    const tomorrowHabits = currentPayload.habits.map((h) => ({
      ...h,
      completedToday: false,
      streakDays: h.completedToday ? h.streakDays : 0,
    }));
    const dayAfterHabits = currentPayload.habits.map((h) => ({
      ...h,
      completedToday: false,
      streakDays: 0,
    }));

    const activeTomorrowHabit =
      tomorrowHabits.find((h) => h.habitName === currentPayload.habitName) || tomorrowHabits[0];
    const tomorrowTopStreak = activeTomorrowHabit ? activeTomorrowHabit.streakDays : 0;

    const baseStreakProps = {
      preset,
      systemScheme,
      habitName: currentPayload.habitName,
      streakDays: currentPayload.streakDays,
      totalDays: currentPayload.totalDays,
      goalDays: 30,
      toggledHabitMap: {},
      lastToggledHabitId: undefined,
      updatedAtMs: nowMs,
    };

    if (Platform.OS === 'ios' && typeof StreakWidget.updateTimeline === 'function') {
      StreakWidget.updateTimeline([
        {
          date: nowDate,
          props: {
            ...baseStreakProps,
            snapshotDate: todayStr,
            habits: currentPayload.habits,
          },
        },
        {
          date: tomorrowMidnight,
          props: {
            ...baseStreakProps,
            streakDays: tomorrowTopStreak,
            snapshotDate: tomorrowStr,
            habits: tomorrowHabits,
          },
        },
        {
          date: dayAfterMidnight,
          props: {
            ...baseStreakProps,
            streakDays: 0,
            snapshotDate: dayAfterStr,
            habits: dayAfterHabits,
          },
        },
      ]);
    } else if (Platform.OS === 'android') {
      updateAndroidWidgetSnapshot('StreakWidget', {
        ...baseStreakProps,
        snapshotDate: todayStr,
        habits: currentPayload.habits,
      });
    } else {
      StreakWidget.updateSnapshot({
        ...baseStreakProps,
        snapshotDate: todayStr,
        habits: currentPayload.habits,
      });
    }

    let selectedHabitId: string | null = null;
    try {
      selectedHabitId = await AsyncStorage.getItem(SELECTED_WIDGET_HABIT_KEY);
    } catch {}
    const activeHeatmapHabit =
      (selectedHabitId && currentPayload.habits.find((h) => h.id === selectedHabitId)) ||
      currentPayload.habits.find((h) => h.habitName === currentPayload.habitName) ||
      currentPayload.habits[0];

    const baseHeatmapProps = {
      preset,
      systemScheme,
      habitId: activeHeatmapHabit?.id,
      habitName: currentPayload.habitName,
      totalDays: currentPayload.totalDays,
      gridLevels: currentPayload.gridLevels,
      activeHabitIndex: 0,
      toggledHabitMap: {},
      lastToggledHabitId: undefined,
      updatedAtMs: nowMs,
    };

    if (Platform.OS === 'ios' && typeof HeatmapWidget.updateTimeline === 'function') {
      HeatmapWidget.updateTimeline([
        {
          date: nowDate,
          props: {
            ...baseHeatmapProps,
            snapshotDate: todayStr,
            completedToday: Boolean(activeHeatmapHabit?.completedToday),
            todayCellIndex: getTodayIndexInMonthlyGrid(nowDate),
            habits: currentPayload.habits,
          },
        },
        {
          date: tomorrowMidnight,
          props: {
            ...baseHeatmapProps,
            snapshotDate: tomorrowStr,
            completedToday: false,
            todayCellIndex: getTodayIndexInMonthlyGrid(tomorrowMidnight),
            habits: tomorrowHabits,
          },
        },
      ]);
    } else if (Platform.OS === 'android') {
      updateAndroidWidgetSnapshot('HeatmapWidget', {
        ...baseHeatmapProps,
        snapshotDate: todayStr,
        completedToday: Boolean(activeHeatmapHabit?.completedToday),
        todayCellIndex: getTodayIndexInMonthlyGrid(nowDate),
        habits: currentPayload.habits,
      });
    } else {
      HeatmapWidget.updateSnapshot({
        ...baseHeatmapProps,
        snapshotDate: todayStr,
        completedToday: Boolean(activeHeatmapHabit?.completedToday),
        todayCellIndex: getTodayIndexInMonthlyGrid(nowDate),
        habits: currentPayload.habits,
      });
    }
  }

  if (targetDomains.has('tasks')) {
    // TodoWidget: 8-entry timeline (tasks due on or before each entry date D + undated tasks)
    const completedFromWidget = new Set(await consumeWidgetCompletedTaskIds());
    const buildTodoPropsForDate = (entryYmd: string) => ({
      preset,
      systemScheme,
      title: 'To-Do List',
      tasks: currentPayload.tasks.filter(
        (t) =>
          !t.completed &&
          !completedFromWidget.has(t.id) &&
          (!t.dueDate || t.dueDate <= entryYmd)
      ),
      completedTaskIds: [],
      lastCompletedTaskId: undefined,
    });

    const todayTodoProps = buildTodoPropsForDate(todayStr);
    if (Platform.OS === 'ios' && typeof TodoWidget.updateTimeline === 'function') {
      TodoWidget.updateTimeline(
        timelineDates.map((d) => ({
          date: d,
          props: buildTodoPropsForDate(formatLocalYYYYMMDD(d)),
        }))
      );
    } else if (Platform.OS === 'android') {
      updateAndroidWidgetSnapshot('TodoWidget', todayTodoProps);
    } else {
      TodoWidget.updateSnapshot(todayTodoProps);
    }
  }

  if (targetDomains.has('countdowns')) {
    const rawIso = currentPayload.countdown.targetDateIso;
    const parsedTargetMs = rawIso ? new Date(rawIso).getTime() : NaN;
    const hasValidTarget = Number.isFinite(parsedTargetMs);
    if (hasValidTarget || (currentPayload.countdowns && currentPayload.countdowns.length === 0)) {
      const diffMs = hasValidTarget ? Math.max(0, parsedTargetMs - Date.now()) : 0;
      const daysLeft = Math.floor(diffMs / (1000 * 60 * 60 * 24));
      const hoursLeft = Math.floor((diffMs / (1000 * 60 * 60)) % 24);
      const minutesLeft = Math.floor((diffMs / (1000 * 60)) % 60);

      const countdownProps = {
        preset,
        systemScheme,
        eventTitle: currentPayload.countdown.title,
        targetDateLabel: currentPayload.countdown.dateLabel,
        daysLeft,
        hoursLeft,
        minutesLeft,
      };
      if (Platform.OS === 'android') {
        updateAndroidWidgetSnapshot('CountdownWidget', countdownProps);
      } else {
        CountdownWidget.updateSnapshot(countdownProps);
      }
    }
  }

  if (pushVoiceNote) {
    const voiceNoteProps = { preset, systemScheme };
    if (Platform.OS === 'android') {
      updateAndroidWidgetSnapshot('VoiceNoteWidget', voiceNoteProps);
    } else {
      VoiceNoteWidget.updateSnapshot(voiceNoteProps);
    }
  }

  if (targetDomains.has('calendar')) {
    // CalendarWidget: 8-entry midnight timeline (advances weekday, dayNumber, events, and upcomingEvents at 00:00:01 local time)
    const compareCalendarEvents = (a: CalendarEventItem, b: CalendarEventItem) => {
      const dateCmp = (a.dateIso || '').localeCompare(b.dateIso || '');
      if (dateCmp !== 0) return dateCmp;
      const timeA = a.sortTime || (a.timeLabel === 'All-day' ? '00:00' : a.timeLabel || '23:59');
      const timeB = b.sortTime || (b.timeLabel === 'All-day' ? '00:00' : b.timeLabel || '23:59');
      return timeA.localeCompare(timeB);
    };

    const allCalendarPool: CalendarEventItem[] = [
      ...(currentPayload.calendarEvents ?? []),
      ...(currentPayload.upcomingCalendarEvents ?? []).filter(
        (u) => !(currentPayload.calendarEvents ?? []).some((e) => e.id === u.id && e.dateIso === u.dateIso)
      ),
    ];

    const buildCalendarPropsForDate = (entryDate: Date) => {
      const entryYmd = formatLocalYYYYMMDD(entryDate);
      const tomorrowDate = new Date(
        entryDate.getFullYear(),
        entryDate.getMonth(),
        entryDate.getDate() + 1
      );
      const tomorrowYmd = formatLocalYYYYMMDD(tomorrowDate);
      const weekdayLabel = entryDate
        .toLocaleDateString('en-US', { weekday: 'long' })
        .toUpperCase();
      const dayNumber = String(entryDate.getDate());

      const events = allCalendarPool
        .filter((event) => !event.completed && event.dateIso === entryYmd)
        .sort(compareCalendarEvents)
        .map((event) => ({ ...event, isToday: true }));

      const upcomingEvents = allCalendarPool
        .filter((event) => !event.completed && Boolean(event.dateIso) && (event.dateIso as string) > entryYmd)
        .sort(compareCalendarEvents)
        .slice(0, 8)
        .map((event) => {
          const dateObj = new Date(`${event.dateIso}T00:00:00`);
          const dateHeader =
            event.dateIso === tomorrowYmd
              ? 'TOMORROW'
              : `${dateObj.toLocaleDateString('en-US', { weekday: 'long' }).toUpperCase()}, ${dateObj.getDate()} ${dateObj
                  .toLocaleDateString('en-US', { month: 'short' })
                  .toUpperCase()}`;
          return {
            ...event,
            dateHeader,
            isToday: false,
          };
        });

      return {
        preset,
        systemScheme,
        weekdayLabel,
        dayNumber,
        events,
        upcomingEvents,
      };
    };

    const todayCalendarProps = buildCalendarPropsForDate(nowDate);
    if (Platform.OS === 'ios' && typeof CalendarWidget.updateTimeline === 'function') {
      CalendarWidget.updateTimeline(
        timelineDates.map((d) => ({
          date: d,
          props: buildCalendarPropsForDate(d),
        }))
      );
    } else if (Platform.OS === 'android') {
      updateAndroidWidgetSnapshot('CalendarWidget', todayCalendarProps);
    } else {
      CalendarWidget.updateSnapshot(todayCalendarProps);
    }
  }

  if (targetDomains.has('pomodoro')) {
    // Schedule live timeline entries for PomodoroWidget so it counts down on iOS even when app is closed!
    if (Platform.OS === 'ios' && currentPayload.pomodoro.isRunning && currentPayload.pomodoro.endTimeMs) {
      const now = Date.now();
      const endMs = currentPayload.pomodoro.endTimeMs;
      const totalRemainingSecs = Math.max(0, Math.ceil((endMs - now) / 1000));

      const entries: { date: Date; props: any }[] = [];
      // Generate 60 entries (every 1s for the first 30s, then every 5s/15s) so iOS ticks live on Home Screen
      const offsets = [
        ...Array.from({ length: 30 }, (_, i) => i),
        ...Array.from({ length: 30 }, (_, i) => 30 + i * 5),
      ];

      for (const offsetSec of offsets) {
        const rem = Math.max(0, totalRemainingSecs - offsetSec);
        entries.push({
          date: new Date(now + offsetSec * 1000),
          props: {
            preset,
            systemScheme,
            taskLabel: currentPayload.pomodoro.taskLabel || 'Focus',
            durationSeconds: rem,
            isRunning: rem > 0,
            endTimeMs: rem > 0 ? endMs : undefined,
            lastAction: 'none',
            source: 'app',
            updatedAtMs: currentPayload.pomodoro.updatedAtMs ?? now,
          },
        });
        if (rem === 0) break;
      }

      PomodoroWidget.updateTimeline(entries);
    } else {
      const pomodoroProps = {
        preset,
        systemScheme,
        taskLabel: currentPayload.pomodoro.taskLabel || 'Focus',
        durationSeconds: currentPayload.pomodoro.durationSeconds || 1500,
        isRunning: currentPayload.pomodoro.isRunning,
        endTimeMs: currentPayload.pomodoro.endTimeMs || 0,
        lastAction: 'none' as const,
        source: 'app' as const,
        updatedAtMs: currentPayload.pomodoro.updatedAtMs ?? Date.now(),
      };
      if (Platform.OS === 'android') {
        updateAndroidWidgetSnapshot('PomodoroWidget', pomodoroProps);
      } else {
        PomodoroWidget.updateSnapshot(pomodoroProps);
      }
    }
  }
};

export const syncAllWidgetsFromApp = async (
  partialData?: Partial<Omit<FocalystWidgetPayload, 'preset'>> & { preset?: WidgetColorPreset },
  overrideSystemScheme?: SystemColorScheme
) => {
  await ensureWidgetStateHydrated();
  if (isReconciling) return;

  const updatedDomains = new Set<WidgetDomain>();

  if (partialData) {
    // Never allow a caller that didn't explicitly set preset to overwrite currentPayload.preset
    const nextPreset = partialData.preset ?? currentPayload.preset;
    const filteredTasks = partialData.tasks
      ? partialData.tasks.filter((t) => !t.completed)
      : currentPayload.tasks;
    currentPayload = {
      ...currentPayload,
      ...partialData,
      calendarEvents: partialData.calendarEvents ?? currentPayload.calendarEvents,
      tasks: filteredTasks,
      preset: nextPreset,
    };
    if (partialData.pomodoro) {
      hydratedDomains.add('pomodoro');
      updatedDomains.add('pomodoro');
      await AsyncStorage.setItem(
        POMODORO_SESSION_STORAGE_KEY,
        JSON.stringify(currentPayload.pomodoro)
      );
    }
    if (partialData.tasks) {
      hydratedDomains.add('tasks');
      updatedDomains.add('tasks');
      await AsyncStorage.setItem(
        TODO_TASKS_STORAGE_KEY,
        JSON.stringify(currentPayload.tasks)
      );
    }
    if (partialData.calendarEvents || partialData.upcomingCalendarEvents) {
      hydratedDomains.add('calendar');
      updatedDomains.add('calendar');
      await AsyncStorage.setItem(
        CALENDAR_EVENTS_STORAGE_KEY,
        JSON.stringify({
          events: currentPayload.calendarEvents,
          upcoming: currentPayload.upcomingCalendarEvents,
        })
      );
    }
    if (
      partialData.habits !== undefined ||
      partialData.habitName !== undefined ||
      partialData.streakDays !== undefined ||
      partialData.totalDays !== undefined ||
      partialData.gridLevels !== undefined
    ) {
      hydratedDomains.add('habits');
      updatedDomains.add('habits');
      await AsyncStorage.setItem(
        HABITS_WIDGET_STORAGE_KEY,
        JSON.stringify({
          habitName: currentPayload.habitName,
          streakDays: currentPayload.streakDays,
          totalDays: currentPayload.totalDays,
          gridLevels: currentPayload.gridLevels,
          habits: currentPayload.habits,
        })
      );
    }
    if (partialData.countdown !== undefined || partialData.countdowns !== undefined) {
      hydratedDomains.add('countdowns');
      updatedDomains.add('countdowns');
      await AsyncStorage.setItem(
        COUNTDOWNS_WIDGET_STORAGE_KEY,
        JSON.stringify({
          countdown: currentPayload.countdown,
          countdowns: currentPayload.countdowns,
        })
      );
    }
  }

  await pushSnapshotsToNativeWidgets(
    overrideSystemScheme,
    partialData?.preset ? 'all' : updatedDomains.size > 0 ? updatedDomains : 'all'
  );
  payloadListeners.forEach((cb) => cb());
};

let lastCountdownServerSyncAt = 0;
let inFlightCountdownSync: Promise<void> | null = null;

/**
 * Populates CountdownWidget exclusively from /api/countdowns?active=true (never from reminders).
 * Safe to call on app boot and foreground resume even before visiting the Focus tab.
 */
export const refreshCountdownWidgetFromServer = async (
  knownUserId?: string,
  force = false
): Promise<void> => {
  const now = Date.now();
  if (!force && now - lastCountdownServerSyncAt < 20_000) return;
  if (inFlightCountdownSync) return inFlightCountdownSync;

  inFlightCountdownSync = (async () => {
    try {
      let uid = knownUserId;
      if (!uid) {
        const { data } = await getCoalescedSession();
        uid = data?.session?.user?.id;
      }
      if (!uid) return;

      const res = await apiFetch<{ countdowns: any[] }>('/api/countdowns?active=true', {
        timeoutMs: 10_000,
      });
      const rawCountdowns = Array.isArray(res?.countdowns) ? res.countdowns : [];
      lastCountdownServerSyncAt = Date.now();

      queryCache.setSync(`user:${uid}:countdowns`, rawCountdowns);

      if (rawCountdowns.length === 0) {
        await syncAllWidgetsFromApp({
          countdown: { title: '', dateLabel: '', targetDateIso: '' },
          countdowns: [],
        });
        return;
      }

      const countdownList: CountdownWidgetItem[] = rawCountdowns.map((item: any) => {
        const targetIso = item.target_date || new Date().toISOString();
        return {
          id: String(item.id),
          title: item.event_name || item.title || item.name || item.description || 'Countdown',
          dateLabel: formatDateDMY(targetIso),
          targetDateIso: targetIso,
        };
      });

      let savedId: string | null = null;
      try {
        savedId = await AsyncStorage.getItem(SELECTED_WIDGET_COUNTDOWN_KEY);
      } catch {}

      const activeCountdown =
        (savedId && countdownList.find((c) => c.id === savedId)) || countdownList[0];

      await syncAllWidgetsFromApp({
        countdown: {
          title: activeCountdown.title,
          dateLabel: activeCountdown.dateLabel,
          targetDateIso: activeCountdown.targetDateIso,
        },
        countdowns: countdownList,
      });
    } catch {
      // Non-fatal background widget sync
    } finally {
      inFlightCountdownSync = null;
    }
  })();

  return inFlightCountdownSync;
};

export const initializeWidgetListeners = () => {
  ensureWidgetStateHydrated().then(async () => {
    await reconcileWidgetsToApp();
    await pushSnapshotsToNativeWidgets(undefined, 'all');
    void refreshCountdownWidgetFromServer();
  });

  const appearanceSub = Appearance.addChangeListener(({ colorScheme }) => {
    const nextScheme: SystemColorScheme = colorScheme === 'light' ? 'light' : 'dark';
    pushSnapshotsToNativeWidgets(nextScheme, 'all');
  });

  const appStateSub = AppState.addEventListener('change', async (nextState) => {
    if (nextState === 'active') {
      let activeUid: string | undefined;
      try {
        const { data } = await getCoalescedSession();
        activeUid = data?.session?.user?.id;
      } catch {}
      // Read widget completions, habit toggles & Pomodoro taps FIRST before pushing app state!
      await reconcileWidgetsToApp(activeUid);
      await pushSnapshotsToNativeWidgets(undefined, 'all');
      void refreshCountdownWidgetFromServer(activeUid);
      payloadListeners.forEach((cb) => cb());
    } else if (nextState === 'background' || nextState === 'inactive') {
      // When minimizing the app, schedule the live Pomodoro timeline so the widget keeps ticking!
      if (hydratedDomains.has('pomodoro')) {
        await pushSnapshotsToNativeWidgets(undefined, ['pomodoro']);
      }
    }
  });

  let interactionSub: { remove?: () => void } | null = null;
  try {
    const expoWidgets = getExpoWidgetsModule();
    if (expoWidgets?.addUserInteractionListener) {
      interactionSub = expoWidgets.addUserInteractionListener(async () => {
        await reconcileWidgetsToApp();
        await pushSnapshotsToNativeWidgets(undefined, 'all');
        payloadListeners.forEach((cb) => cb());
      });
    }
  } catch {}

  return () => {
    appearanceSub.remove();
    appStateSub.remove();
    interactionSub?.remove?.();
  };
};

export const clearWidgetsOnSignOut = async () => {
  currentPayload = {
    ...currentPayload,
    habitName: '', streakDays: 0, totalDays: 0, gridLevels: Array(35).fill(0), habits: [], tasks: [],
    calendarEvents: [], upcomingCalendarEvents: [], countdown: { title: '', dateLabel: '', targetDateIso: '' },
    countdowns: [], pomodoro: { taskLabel: '', durationSeconds: 0, isRunning: false, updatedAtMs: Date.now() },
  };
  hydratedDomains.clear();
  const keys = [
    SELECTED_WIDGET_HABIT_KEY,
    SELECTED_WIDGET_COUNTDOWN_KEY,
    CALENDAR_EVENTS_STORAGE_KEY,
    TODO_TASKS_STORAGE_KEY,
    HABITS_WIDGET_STORAGE_KEY,
    COUNTDOWNS_WIDGET_STORAGE_KEY,
    POMODORO_SESSION_STORAGE_KEY,
    COMPLETED_FROM_WIDGET_KEY,
    HABIT_TOGGLES_FROM_WIDGET_KEY,
  ];
  await Promise.all(keys.map((key) => AsyncStorage.removeItem(key).catch(() => {})));
  await pushSnapshotsToNativeWidgets(undefined, ['tasks', 'habits', 'countdowns', 'calendar', 'pomodoro']);
  payloadListeners.forEach((cb) => cb());
};
