import React, { useState, useEffect, useRef } from 'react';
import {
  StyleSheet,
  Text,
  View,
  Modal,
  TouchableOpacity,
  Pressable,
  TextInput,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  Alert,
  DeviceEventEmitter,
  BackHandler,
  Keyboard,
  Animated,
  Easing,
  useWindowDimensions,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { useRouter } from 'expo-router';
import Markdown from 'react-native-markdown-display';
import { supabase } from '../src/utils/supabase';
import AsyncStorage from '@react-native-async-storage/async-storage';
import ChatMicButton from './ChatMicButton';
import ChatBottomGlow from './ChatBottomGlow';
import {
  streamChatMessageFromBackend,
  prewarmPresetCache,
} from '../src/services/openRouterService';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useUser } from '../src/utils/UserContext';
import { isProPlan } from '../src/utils/plan';
import { queryCache } from '../src/utils/queryCache';
import { useNotifications } from '../src/hooks/useNotifications';

// ─── Theme Colors ────────────────────────────────────────────────────────────
const BRAND = '#1951fc'; // Electric Cobalt
const ACCENT = '#3781fc'; // Bright Azure
const BG = '#ffffff';
const CARD_BG = '#f8fafc';
const TEXT_PRIMARY = '#0f172a';
const TEXT_SECONDARY = '#64748b';
const MIN_INPUT_HEIGHT = 44;
const DEFAULT_MAX_INPUT_HEIGHT = 220;

interface AskFocalystModalProps {
  isVisible: boolean;
  onClose: () => void;
  isDarkMode?: boolean;
}

interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  isPaywall?: boolean;
  liveStatus?: string | null;
  completedSteps?: string[];
  stepsExpanded?: boolean;
  isStreaming?: boolean;
}

function getFallbackCycleSteps(promptText: string): string[] {
  const lower = promptText.toLowerCase();
  if (lower.includes('habit') || lower.includes('streak') || lower.includes('gym') || lower.includes('workout')) {
    return [
      'Listing Focalyst habits',
      'Working out streaks from habit logs',
      'Analyzing 30-day weekday patterns',
      'Synthesizing your habit breakdown',
    ];
  }
  if (lower.includes('remind') || lower.includes('calendar') || lower.includes('schedule')) {
    return [
      'Checking your Calendar',
      'Setting calendar reminder',
      'Saving to your Plan',
    ];
  }
  if (lower.includes('add') || lower.includes('task') || lower.includes('todo') || lower.includes('to-do')) {
    return [
      'Checking your Plan',
      'Adding tasks to your Plan',
      'Syncing with your workspace',
    ];
  }
  return [
    'Checking your Focalyst workspace',
    "Inspecting today's tasks & habits",
    'Working out streaks from habit logs',
    'Synthesizing your answer',
  ];
}

// ─── Claude-Style Live Step Indicator Component ──────────────────────────────
function ClaudeLiveStepView({
  statusText,
  completedSteps,
  isDarkMode,
}: {
  statusText: string;
  completedSteps: string[];
  isDarkMode: boolean;
}) {
  const pulseAnim = useRef(new Animated.Value(0.35)).current;
  const textFadeAnim = useRef(new Animated.Value(1)).current;
  const textSlideAnim = useRef(new Animated.Value(0)).current;
  const [displayedText, setDisplayedText] = useState(statusText);

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 1,
          duration: 850,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(pulseAnim, {
          toValue: 0.35,
          duration: 850,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [pulseAnim]);

  useEffect(() => {
    if (statusText === displayedText) return;
    Animated.parallel([
      Animated.timing(textFadeAnim, {
        toValue: 0,
        duration: 120,
        useNativeDriver: true,
      }),
      Animated.timing(textSlideAnim, {
        toValue: -4,
        duration: 120,
        useNativeDriver: true,
      }),
    ]).start(() => {
      setDisplayedText(statusText);
      textSlideAnim.setValue(4);
      Animated.parallel([
        Animated.timing(textFadeAnim, {
          toValue: 1,
          duration: 180,
          useNativeDriver: true,
        }),
        Animated.timing(textSlideAnim, {
          toValue: 0,
          duration: 180,
          useNativeDriver: true,
        }),
      ]).start();
    });
  }, [statusText, displayedText, textFadeAnim, textSlideAnim]);

  return (
    <View style={styles.liveStepWrapper}>
      {completedSteps.map((step, idx) => (
        <View key={`${step}-${idx}`} style={styles.completedStepInlineRow}>
          <Text
            numberOfLines={1}
            style={[
              styles.completedStepInlineText,
              { color: isDarkMode ? '#64748B' : '#94A3B8' },
            ]}
          >
            {step}
          </Text>
        </View>
      ))}
      <View style={styles.liveStepActiveRow}>
        <Animated.View
          style={[
            styles.breathingDot,
            {
              backgroundColor: isDarkMode ? '#60A5FA' : BRAND,
              opacity: pulseAnim,
              transform: [
                {
                  scale: pulseAnim.interpolate({
                    inputRange: [0.35, 1],
                    outputRange: [0.85, 1.18],
                  }),
                },
              ],
            },
          ]}
        />
        <Animated.View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            opacity: textFadeAnim,
            transform: [{ translateY: textSlideAnim }],
          }}
        >
          <Text
            numberOfLines={1}
            style={[
              styles.liveStepActiveText,
              { color: isDarkMode ? '#94A3B8' : '#64748B' },
            ]}
          >
            {displayedText}
          </Text>
          <Ionicons
            name="chevron-forward"
            size={12}
            color={isDarkMode ? '#64748B' : '#94A3B8'}
            style={{ marginLeft: 3, marginTop: 1 }}
          />
        </Animated.View>
      </View>
    </View>
  );
}

// ─── Collapsible Long User Bubble ────────────────────────────────────────────
function CollapsibleUserBubble({
  content,
  onLongPress,
}: {
  content: string;
  onLongPress: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const heuristicLong = content.length > 260 || content.split('\n').length > 7;
  const [measuredLong, setMeasuredLong] = useState(heuristicLong);
  const isLong = measuredLong || heuristicLong;

  useEffect(() => {
    setMeasuredLong(content.length > 260 || content.split('\n').length > 7);
    setExpanded(false);
  }, [content]);

  return (
    <TouchableOpacity
      activeOpacity={0.92}
      onLongPress={onLongPress}
      style={[styles.chatBubble, styles.userBubble]}
    >
      <View style={styles.userBubbleTextWrap}>
        <Text
          style={styles.userText}
          numberOfLines={isLong && !expanded ? 7 : undefined}
          onTextLayout={(e) => {
            if (e.nativeEvent.lines.length > 7 && !measuredLong) {
              setMeasuredLong(true);
            }
          }}
        >
          {content}
        </Text>
        {isLong && !expanded && (
          <LinearGradient
            colors={['rgba(25, 81, 252, 0)', 'rgba(25, 81, 252, 0.85)', '#1951fc']}
            pointerEvents="none"
            style={styles.userBubbleFade}
          />
        )}
      </View>
      {isLong && (
        <TouchableOpacity
          activeOpacity={0.75}
          onPress={() => setExpanded((prev) => !prev)}
          style={styles.showMoreBtn}
        >
          <Text style={styles.showMoreText}>{expanded ? 'Show less' : 'Show more'}</Text>
          <Ionicons
            name={expanded ? 'chevron-up' : 'chevron-down'}
            size={14}
            color="rgba(255, 255, 255, 0.9)"
            style={{ marginLeft: 4 }}
          />
        </TouchableOpacity>
      )}
    </TouchableOpacity>
  );
}

export default function AskFocalystModal({
  isVisible,
  onClose,
  isDarkMode: isDarkModeProp,
}: AskFocalystModalProps) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const { user, profile, syncPlanFromRow } = useUser();
  const { scheduleHabitNotifications, scheduleTaskStartAndEndReminders } = useNotifications();
  const activeUserId = user?.id || '';
  const rawName =
    profile?.full_name ||
    user?.user_metadata?.full_name ||
    user?.user_metadata?.name ||
    '';
  const firstName = rawName.trim().split(/\s+/)[0] || 'there';
  const scrollViewRef = useRef<ScrollView>(null);
  const inputRef = useRef<TextInput>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const [messages, setMessages] = useState<Message[]>([]);
  const [inputText, setInputText] = useState('');
  const [inputHeight, setInputHeight] = useState(MIN_INPUT_HEIGHT);
  const [measuredContentHeight, setMeasuredContentHeight] = useState(MIN_INPUT_HEIGHT);
  const [isComposerExpanded, setIsComposerExpanded] = useState(false);
  const [isComposerFullScreen, setIsComposerFullScreen] = useState(false);
  const [isKeyboardVisible, setIsKeyboardVisible] = useState(false);
  const [loading, setLoading] = useState(false);
  const [messageCount, setMessageCount] = useState(0);
  const [plan, setPlan] = useState<'free' | 'pro'>('free');
  const [isDarkMode, setIsDarkMode] = useState(isDarkModeProp ?? true);

  const effectiveDefaultMaxHeight = Math.min(DEFAULT_MAX_INPUT_HEIGHT, Math.round(windowHeight * 0.38));
  const fullScreenMaxHeight = Math.min(Math.round(windowHeight * 0.44), 380);
  const activeMaxInputHeight = isComposerFullScreen ? fullScreenMaxHeight : effectiveDefaultMaxHeight;

  // Reset messages and messageCount whenever active user changes or logs out
  const lastActiveUserRef = useRef<string>(activeUserId);
  useEffect(() => {
    if (lastActiveUserRef.current !== activeUserId) {
      lastActiveUserRef.current = activeUserId;
      setMessages([]);
      setInputText('');
      setInputHeight(MIN_INPUT_HEIGHT);
      setMeasuredContentHeight(MIN_INPUT_HEIGHT);
      setIsComposerExpanded(false);
      setIsComposerFullScreen(false);
      setMessageCount(0);
      setPlan('free');
      if (activeUserId) {
        fetchUserUsageAndPlan();
      }
    }
  }, [activeUserId]);

  // Track keyboard visibility on iOS and Android
  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, () => setIsKeyboardVisible(true));
    const hideSub = Keyboard.addListener(hideEvent, () => setIsKeyboardVisible(false));
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  // Abort ongoing stream when modal closes
  useEffect(() => {
    if (!isVisible) {
      setIsKeyboardVisible(false);
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
    }
  }, [isVisible]);

  // Android BackHandler — dismiss keyboard then close modal
  useEffect(() => {
    if (!isVisible) return;

    const handler = BackHandler.addEventListener('hardwareBackPress', () => {
      Keyboard.dismiss();
      onClose();
      return true;
    });

    return () => handler.remove();
  }, [isVisible, onClose]);

  const [micState, setMicState] = useState<{ isRecording: boolean; isTranscribing: boolean }>({
    isRecording: false,
    isTranscribing: false,
  });

  const handleVoiceInput = (text: string) => {
    setInputText((prev) => (prev ? `${prev} ${text}` : text));
  };

  useEffect(() => {
    if (isDarkModeProp !== undefined) {
      setIsDarkMode(isDarkModeProp);
    }
  }, [isDarkModeProp]);

  // Load message usage details, subscription status, and pre-warm preset snapshot cache when opened
  useEffect(() => {
    if (isVisible) {
      fetchUserUsageAndPlan();
      void prewarmPresetCache();
      if (isDarkModeProp === undefined) {
        const checkTheme = async () => {
          try {
            const val = await AsyncStorage.getItem('darkMode');
            if (val !== null) {
              setIsDarkMode(val === 'true');
            }
          } catch (e) {
            console.warn('Error loading theme in AskFocalystModal:', e);
          }
        };
        checkTheme();
      }
    }
  }, [isVisible, isDarkModeProp]);

  async function fetchUserUsageAndPlan() {
    try {
      const {
        data: { user: authUser },
      } = await supabase.auth.getUser();
      if (authUser) {
        const { data: userData, error } = await supabase
          .from('users')
          .select('plan, plan_expires_at, ai_message_count, last_message_date')
          .eq('id', authUser.id)
          .single();

        if (!error && userData) {
          const fetchedIsPro = isProPlan(userData.plan, userData.plan_expires_at);
          setPlan(fetchedIsPro ? 'pro' : 'free');
          if (!profile || profile.isPro !== fetchedIsPro) {
            syncPlanFromRow(userData.plan, userData.plan_expires_at ?? null);
          }

          const todayStr = new Date().toISOString().split('T')[0];
          const lastMsgDateStr = userData.last_message_date
            ? new Date(userData.last_message_date).toISOString().split('T')[0]
            : null;

          if (!lastMsgDateStr || lastMsgDateStr < todayStr) {
            setMessageCount(0);
            await supabase.from('users').update({ ai_message_count: 0 }).eq('id', authUser.id);
          } else {
            setMessageCount(userData.ai_message_count || 0);
          }
        }
      }
    } catch (e) {
      console.error('Error fetching usage:', e);
    }
  }

  const scrollToBottom = (animated = true) => {
    setTimeout(() => {
      scrollViewRef.current?.scrollToEnd({ animated });
    }, 60);
  };

  const handleCopyText = async (text: string) => {
    try {
      await Clipboard.setStringAsync(text);
      Alert.alert('Copied ✓', 'Message copied to clipboard.');
    } catch {
      Alert.alert('Error', 'Failed to copy text.');
    }
  };

  const toggleStepsExpanded = (msgId: string) => {
    setMessages((prev) =>
      prev.map((m) => (m.id === msgId ? { ...m, stepsExpanded: !m.stepsExpanded } : m))
    );
  };

  const syncLocalNotificationsForMutated = async (uid: string, mutated: string[]) => {
    if (!uid || mutated.length === 0) return;
    try {
      if (mutated.includes('habits')) {
        const { data: recentHabits } = await supabase
          .from('habits')
          .select('id, name, icon, reminder_time, duration_minutes, frequency, custom_days')
          .eq('user_id', uid)
          .eq('is_active', true)
          .not('reminder_time', 'is', null)
          .order('created_at', { ascending: false })
          .limit(3);
        for (const h of recentHabits || []) {
          if (!h.reminder_time) continue;
          const parts = String(h.reminder_time).split(':').map(Number);
          const hour = Number.isNaN(parts[0]) ? 8 : parts[0];
          const minute = Number.isNaN(parts[1]) ? 0 : parts[1];
          const repeatDays =
            h.frequency === 'custom' && Array.isArray(h.custom_days) && h.custom_days.length > 0
              ? h.custom_days
              : [1, 2, 3, 4, 5, 6, 0];
          await scheduleHabitNotifications({
            habitId: h.id,
            habitName: h.name,
            icon: h.icon || '🎯',
            hour,
            minute,
            durationMinutes: Number(h.duration_minutes) || 30,
            repeatDays,
          });
        }
      }

      if (mutated.includes('tasks')) {
        const { data: recentTasks } = await supabase
          .from('tasks')
          .select('id, title, due_date, start_time, end_time, reminder_time')
          .eq('user_id', uid)
          .eq('is_completed', false)
          .not('reminder_time', 'is', null)
          .order('created_at', { ascending: false })
          .limit(3);
        for (const t of recentTasks || []) {
          if (!t.reminder_time) continue;
          const startD = new Date(t.reminder_time);
          if (Number.isNaN(startD.getTime())) continue;
          const endD = new Date(startD.getTime() + 60 * 60 * 1000);
          if (t.end_time) {
            const [eh, em] = String(t.end_time).split(':').map(Number);
            if (!Number.isNaN(eh)) {
              endD.setHours(eh, Number.isNaN(em) ? 0 : em, 0, 0);
            }
          }
          await scheduleTaskStartAndEndReminders(t.title, startD, endD);
        }
      }
    } catch (e) {
      console.warn('[AskFocalyst] Local notification resync warning:', e);
    }
  };

  const invalidateAndNotifyTabs = (uid: string, mutated: string[]) => {
    if (!uid) return;
    const allOrSet = new Set(mutated);
    const shouldRefreshAll = allOrSet.size === 0;

    if (shouldRefreshAll || allOrSet.has('tasks')) {
      queryCache.invalidatePrefix(`user:${uid}:tasks`);
    }
    if (shouldRefreshAll || allOrSet.has('reminders')) {
      queryCache.invalidatePrefix(`user:${uid}:reminders`);
    }
    if (shouldRefreshAll || allOrSet.has('habits')) {
      queryCache.invalidate(`user:${uid}:habits_v2`);
      queryCache.invalidatePrefix(`user:${uid}:habits`);
      queryCache.invalidatePrefix(`user:${uid}:habit_logs`);
    }
    if (shouldRefreshAll || allOrSet.has('countdowns')) {
      queryCache.invalidatePrefix(`user:${uid}:countdowns`);
    }

    if (mutated.length > 0) {
      void syncLocalNotificationsForMutated(uid, mutated);
      DeviceEventEmitter.emit('refreshPlanData');
      DeviceEventEmitter.emit('refreshHabits');
      DeviceEventEmitter.emit('refreshReminders');
      DeviceEventEmitter.emit('refreshCountdowns');
    }
  };

  // PHASE 4.1: Preset #2 ("Add a task for tomorrow") -> Instant Smart Input Pre-Fill
  const handlePresetPress = (chip: string) => {
    if (chip === 'Add a task for tomorrow') {
      setInputText('Add a task for tomorrow: ');
      setTimeout(() => {
        inputRef.current?.focus();
      }, 40);
      return;
    }
    void handleSendMessage(chip);
  };

  const handleSendMessage = async (textToSend: string) => {
    if (!textToSend.trim() || loading) return;

    if (plan === 'free' && messageCount >= 5) {
      setMessages((prev) => [
        ...prev,
        {
          id: Date.now().toString(),
          role: 'assistant',
          content: '',
          isPaywall: true,
        },
      ]);
      scrollToBottom();
      return;
    }

    const userMsgText = textToSend.trim();
    setInputText('');
    setInputHeight(MIN_INPUT_HEIGHT);
    setMeasuredContentHeight(MIN_INPUT_HEIGHT);
    setIsComposerExpanded(false);
    setIsComposerFullScreen(false);

    const priorHistory = messages
      .filter((m) => !m.isPaywall && m.content.trim().length > 0)
      .map((m) => ({ role: m.role, content: m.content }));

    const userMessage: Message = {
      id: Date.now().toString(),
      role: 'user',
      content: userMsgText,
    };

    const assistantId = (Date.now() + 1).toString();
    const fallbackSteps = getFallbackCycleSteps(userMsgText);
    const assistantPlaceholder: Message = {
      id: assistantId,
      role: 'assistant',
      content: '',
      liveStatus: fallbackSteps[0],
      completedSteps: [],
      stepsExpanded: false,
      isStreaming: true,
    };

    setMessages((prev) => [...prev, userMessage, assistantPlaceholder]);
    setLoading(true);
    scrollToBottom(true);

    let hasReceivedFirstDelta = false;
    let fallbackStepIndex = 0;
    let streamedCharCount = 0;

    // Progressive fallback step cycling if a backend step takes >1.5s before first token
    const fallbackInterval = setInterval(() => {
      if (hasReceivedFirstDelta) return;
      fallbackStepIndex = Math.min(fallbackStepIndex + 1, fallbackSteps.length - 1);
      const nextStepText = fallbackSteps[fallbackStepIndex];
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId && !m.content
            ? { ...m, liveStatus: nextStepText }
            : m
        )
      );
    }, 1500);

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session) {
        throw new Error('Please log in to chat with Focalyst AI.');
      }

      const result = await streamChatMessageFromBackend(
        userMsgText,
        priorHistory,
        {
          onStatus: (statusText) => {
            if (hasReceivedFirstDelta) return;
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, liveStatus: statusText } : m))
            );
          },
          onStepDone: (label) => {
            setMessages((prev) =>
              prev.map((m) => {
                if (m.id !== assistantId) return m;
                const existing = m.completedSteps || [];
                if (existing.includes(label)) return m;
                return {
                  ...m,
                  completedSteps: [...existing, label],
                };
              })
            );
          },
          onDelta: (chunk) => {
            const isFirstToken = !hasReceivedFirstDelta;
            hasReceivedFirstDelta = true;
            streamedCharCount += chunk.length;

            setMessages((prev) =>
              prev.map((m) => {
                if (m.id !== assistantId) return m;
                const steps =
                  m.completedSteps && m.completedSteps.length > 0
                    ? m.completedSteps
                    : m.liveStatus
                      ? [m.liveStatus]
                      : [];
                return {
                  ...m,
                  content: m.content + chunk,
                  liveStatus: null,
                  completedSteps: steps,
                };
              })
            );

            // Keep top of assistant message visible: only auto-scroll while reply is short (< 240 chars)
            if (isFirstToken || streamedCharCount < 240) {
              scrollToBottom(true);
            }
          },
          onDone: ({ mutated, fullText }) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      content: m.content || fullText,
                      liveStatus: null,
                      isStreaming: false,
                    }
                  : m
              )
            );
            invalidateAndNotifyTabs(session.user.id, mutated);
          },
          onError: (errMsg) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      content: m.content || errMsg,
                      liveStatus: null,
                      isStreaming: false,
                    }
                  : m
              )
            );
          },
        },
        controller.signal
      );

      // Ensure caches & tabs sync if any mutation occurred
      invalidateAndNotifyTabs(
        session.user.id,
        result.mutated.length > 0 ? result.mutated : ['tasks', 'reminders', 'habits', 'countdowns']
      );
      if (result.mutated.length === 0) {
        // Still emit plan/habit refresh events in case a write happened
        DeviceEventEmitter.emit('refreshPlanData');
        DeviceEventEmitter.emit('refreshHabits');
        DeviceEventEmitter.emit('refreshReminders');
        DeviceEventEmitter.emit('refreshCountdowns');
      }

      setMessageCount((c) => c + 1);
    } catch (error: any) {
      if (error?.name === 'AbortError' && !isVisible) {
        return;
      }
      console.error('Chat error:', error?.status || '', error?.message || error);
      const errMsg: string = typeof error?.message === 'string' ? error.message : '';
      const lowerErr = errMsg.toLowerCase();

      const isTimeout =
        error?.name === 'AbortError' ||
        lowerErr.includes('timed out') ||
        lowerErr.includes('timeout') ||
        lowerErr.includes('aborted');
      const isOverloaded =
        errMsg.includes('503') ||
        errMsg.includes('500') ||
        lowerErr.includes('service unavailable') ||
        lowerErr.includes('overloaded') ||
        lowerErr.includes('high demand');
      const isRateOrAuth =
        error?.name === 'AIRateLimitError' ||
        lowerErr.includes('sign in') ||
        lowerErr.includes('daily ai limit');

      const friendlyText = isRateOrAuth
        ? errMsg
        : isTimeout
          ? 'Request timed out or failed to reach Focalyst AI. Please try again.'
          : isOverloaded
            ? 'Focalyst AI is currently experiencing high demand. Please try again in a moment.'
            : 'Unable to reach Focalyst AI right now. Please check your connection and try again.';

      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId
            ? {
                ...m,
                content: friendlyText,
                liveStatus: null,
                isStreaming: false,
              }
            : m
        )
      );
    } finally {
      clearInterval(fallbackInterval);
      setLoading(false);
      abortControllerRef.current = null;
    }
  };

  const suggestionChips = [
    'What should I focus on today?',
    'Add a task for tomorrow',
    'How productive was I this week?',
    'Remind me to review notes at 8pm',
  ];

  const handleUpgradeToPro = () => {
    onClose();
    router.push('/plan');
  };

  // Dynamic theme colors
  const theme = {
    bg: isDarkMode ? '#0B1021' : '#ffffff',
    cardBg: isDarkMode ? '#151B2E' : '#f8fafc',
    border: isDarkMode ? '#222A41' : '#f1f5f9',
    textPrimary: isDarkMode ? '#FFFFFF' : '#0f172a',
    textSecondary: isDarkMode ? '#8E95A9' : '#64748b',
    dragHandle: isDarkMode ? '#8E95A9' : '#cbd5e1',
    inputBg: isDarkMode ? '#050814' : '#f8fafc',
    inputBorder: isDarkMode ? '#222A41' : '#f1f5f9',
    backdropBg: isDarkMode ? 'rgba(5, 8, 20, 0.7)' : 'rgba(15, 23, 42, 0.45)',
    closeBtnBg: isDarkMode ? '#151B2E' : '#f8fafc',
    stepPillBg: isDarkMode ? 'rgba(30, 41, 69, 0.75)' : '#F1F5F9',
    stepPillBorder: isDarkMode ? 'rgba(96, 165, 250, 0.22)' : '#E2E8F0',
  };

  const currentMarkdownStyles = {
    body: {
      width: '100%' as const,
      color: theme.textPrimary,
      fontSize: 14.5,
      lineHeight: 22,
    },
    heading1: {
      width: '100%' as const,
      flexDirection: 'row' as const,
      flexWrap: 'wrap' as const,
      fontSize: 18,
      fontWeight: '700' as const,
      lineHeight: 25,
      color: theme.textPrimary,
      marginTop: 8,
      marginBottom: 4,
    },
    heading2: {
      width: '100%' as const,
      flexDirection: 'row' as const,
      flexWrap: 'wrap' as const,
      fontSize: 16.5,
      fontWeight: '700' as const,
      lineHeight: 23,
      color: theme.textPrimary,
      marginTop: 8,
      marginBottom: 4,
    },
    heading3: {
      width: '100%' as const,
      flexDirection: 'row' as const,
      flexWrap: 'wrap' as const,
      fontSize: 15,
      fontWeight: '700' as const,
      lineHeight: 22,
      color: theme.textPrimary,
      marginTop: 6,
      marginBottom: 2,
    },
    paragraph: {
      width: '100%' as const,
      marginTop: 4,
      marginBottom: 6,
      flexWrap: 'wrap' as const,
      flexDirection: 'row' as const,
      alignItems: 'flex-start' as const,
      justifyContent: 'flex-start' as const,
    },
    text: {
      color: theme.textPrimary,
      flexShrink: 1,
    },
    strong: {
      fontWeight: '700' as const,
      color: theme.textPrimary,
    },
    bullet_list: {
      width: '100%' as const,
      marginVertical: 4,
    },
    ordered_list: {
      width: '100%' as const,
      marginVertical: 4,
    },
    list_item: {
      width: '100%' as const,
      flexDirection: 'row' as const,
      alignItems: 'flex-start' as const,
      justifyContent: 'flex-start' as const,
      marginBottom: 4,
    },
    bullet_list_icon: {
      color: theme.textPrimary,
      marginLeft: 2,
      marginRight: 8,
      lineHeight: 22,
      fontWeight: '700' as const,
    },
    ordered_list_icon: {
      color: theme.textPrimary,
      marginLeft: 2,
      marginRight: 8,
      lineHeight: 22,
      fontWeight: '700' as const,
    },
    bullet_list_content: {
      flex: 1,
      minWidth: 0,
    },
    ordered_list_content: {
      flex: 1,
      minWidth: 0,
    },
  };

  return (
    <Modal
      animationType="slide"
      transparent={false}
      visible={isVisible}
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={[styles.modalContainer, { backgroundColor: theme.bg }]}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <View style={[styles.contentContainer, { backgroundColor: theme.bg }]}>
          <ChatBottomGlow isDark={isDarkMode} dimmed={isKeyboardVisible || isComposerFullScreen} />
          {/* Header */}
          <View style={[styles.header, { paddingTop: Math.max(insets.top, 12) }]}>
            <View style={styles.headerTextRow}>
              <View>
                <Text style={[styles.headerTitle, { color: theme.textPrimary }]}>Ask Focalyst AI</Text>
              </View>
              <TouchableOpacity
                onPress={onClose}
                activeOpacity={0.7}
                style={[styles.closeButton, { backgroundColor: theme.closeBtnBg }]}
              >
                <Ionicons name="close" size={24} color={theme.textSecondary} />
              </TouchableOpacity>
            </View>
          </View>

          {/* Chat Stream */}
          <ScrollView
            ref={scrollViewRef}
            style={{ backgroundColor: 'transparent', flex: 1 }}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            removeClippedSubviews={false}
          >
            {messages.length === 0 ? (
              // Empty State: Greeting + Suggestion Chips
              <View
                style={[
                  styles.suggestionsContainer,
                  isKeyboardVisible && styles.suggestionsContainerKeyboardOpen,
                ]}
              >
                <View
                  style={[
                    styles.greetingContainer,
                    isKeyboardVisible && styles.greetingContainerCompact,
                  ]}
                >
                  <Text
                    style={[
                      styles.greetingText,
                      isKeyboardVisible && styles.greetingTextCompact,
                      { color: isDarkMode ? '#FFFFFF' : '#0F172A' },
                    ]}
                  >
                    {`Hello ${firstName}\nHow can I help you today?`}
                  </Text>
                </View>
                {!isKeyboardVisible && <View style={styles.suggestionSpace} />}
                {suggestionChips.map((chip, index) => (
                  <TouchableOpacity
                    key={index}
                    activeOpacity={0.8}
                    style={[
                      styles.suggestionCard,
                      {
                        backgroundColor: theme.cardBg,
                        borderColor: theme.border,
                        borderRadius: 24,
                      },
                    ]}
                    onPress={() => handlePresetPress(chip)}
                  >
                    <Text style={[styles.suggestionText, { color: theme.textPrimary }]}>{chip}</Text>
                  </TouchableOpacity>
                ))}
                <Text style={[styles.helperText, { color: theme.textSecondary }]}>
                  I can add tasks, set reminders, summarise your week, and answer productivity questions.
                </Text>
              </View>
            ) : (
              messages.map((m) => {
                const isUser = m.role === 'user';

                if (m.isPaywall) {
                  return (
                    <View
                      key={m.id}
                      style={[
                        styles.paywallBubble,
                        isDarkMode && {
                          backgroundColor: '#1E1B18',
                          borderColor: '#3D2A1C',
                        },
                      ]}
                    >
                      <View style={[styles.paywallIconBg, isDarkMode && { backgroundColor: '#3D2A1C' }]}>
                        <Ionicons name="sparkles" size={26} color={ACCENT} />
                      </View>
                      <Text style={[styles.paywallTitle, isDarkMode && { color: '#FFFFFF' }]}>
                        You&apos;ve reached your daily limit of 5 messages.
                      </Text>
                      <Text style={[styles.paywallDesc, isDarkMode && { color: '#8E95A9' }]}>
                        Unlock limitless productivity coach interaction, detailed calendar analysis, note sync, and pro metrics.
                      </Text>
                      <TouchableOpacity
                        style={styles.upgradeBtn}
                        activeOpacity={0.9}
                        onPress={handleUpgradeToPro}
                      >
                        <Text style={styles.upgradeBtnText}>Upgrade to Pro</Text>
                      </TouchableOpacity>
                    </View>
                  );
                }

                const hasCompletedSteps = Boolean(m.completedSteps && m.completedSteps.length > 0);
                const latestStepLabel = hasCompletedSteps
                  ? m.completedSteps![m.completedSteps!.length - 1]
                  : '';

                return (
                  <View
                    key={m.id}
                    style={[
                      styles.chatBubbleContainer,
                      isUser ? styles.userContainer : styles.aiContainer,
                    ]}
                  >
                    <View
                      style={
                        isUser
                          ? { maxWidth: '84%', alignItems: 'flex-end' }
                          : { width: '92%', alignSelf: 'flex-start', alignItems: 'flex-start' }
                      }
                    >
                      {/* Borderless Claude-style Completed Steps row above Assistant reply once streaming begins */}
                      {!isUser && m.content.length > 0 && hasCompletedSteps && (
                        <View style={{ marginBottom: 6, alignSelf: 'flex-start' }}>
                          <TouchableOpacity
                            activeOpacity={0.65}
                            onPress={() => toggleStepsExpanded(m.id)}
                            style={styles.completedStepsInlineRow}
                          >
                            <Text
                              numberOfLines={1}
                              style={[
                                styles.completedStepsInlineLabel,
                                { color: isDarkMode ? '#8E95A9' : '#64748B' },
                              ]}
                            >
                              {latestStepLabel}
                              {m.completedSteps!.length > 1
                                ? ` (+${m.completedSteps!.length - 1})`
                                : ''}
                            </Text>
                            <Ionicons
                              name={m.stepsExpanded ? 'chevron-down' : 'chevron-forward'}
                              size={12}
                              color={isDarkMode ? '#8E95A9' : '#64748B'}
                              style={{ marginLeft: 4 }}
                            />
                          </TouchableOpacity>

                          {m.stepsExpanded && (
                            <View style={styles.expandedStepsInlineList}>
                              {m.completedSteps!.map((stepLabel, sIdx) => (
                                <View key={`${stepLabel}-${sIdx}`} style={styles.expandedStepItem}>
                                  <Ionicons
                                    name="checkmark"
                                    size={11}
                                    color={isDarkMode ? '#64748B' : '#94A3B8'}
                                    style={{ marginRight: 6 }}
                                  />
                                  <Text
                                    style={[
                                      styles.expandedStepItemText,
                                      { color: isDarkMode ? '#8E95A9' : '#64748B' },
                                    ]}
                                  >
                                    {stepLabel}
                                  </Text>
                                </View>
                              ))}
                            </View>
                          )}
                        </View>
                      )}

                      {/* Borderless Claude-style Live Step Indicator directly on canvas */}
                      {!isUser && !m.content && m.liveStatus ? (
                        <View style={styles.liveStepCanvasContainer}>
                          <ClaudeLiveStepView
                            statusText={m.liveStatus}
                            completedSteps={m.completedSteps || []}
                            isDarkMode={isDarkMode}
                          />
                        </View>
                      ) : isUser ? (
                        <CollapsibleUserBubble
                          content={m.content}
                          onLongPress={() => m.content && handleCopyText(m.content)}
                        />
                      ) : (
                        <View
                          style={[
                            styles.chatBubble,
                            styles.aiBubble,
                            { backgroundColor: theme.cardBg, borderColor: theme.border },
                          ]}
                        >
                          <Pressable
                            onLongPress={() => m.content && handleCopyText(m.content)}
                            style={{ width: '100%' }}
                          >
                            <Markdown style={currentMarkdownStyles}>{m.content}</Markdown>
                          </Pressable>
                        </View>
                      )}

                      {/* Subdued copy action trigger button under bubble */}
                      {m.content.length > 0 && !m.isStreaming && (
                        <TouchableOpacity
                          style={[
                            styles.copyActionRow,
                            isUser ? { marginRight: 8 } : { marginLeft: 8 },
                          ]}
                          onPress={() => handleCopyText(m.content)}
                          activeOpacity={0.6}
                        >
                          <Ionicons name="copy-outline" size={13} color={theme.textSecondary} />
                          <Text style={[styles.copyActionText, { color: theme.textSecondary }]}>
                            Copy
                          </Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  </View>
                );
              })
            )}
          </ScrollView>

          {/* Footer Input */}
          <View
            style={[
              styles.footer,
              {
                backgroundColor: 'transparent',
                paddingBottom: isKeyboardVisible ? 8 : Math.max(insets.bottom, 16),
              },
            ]}
          >
            {plan === 'free' && messageCount >= 5 && (
              <TouchableOpacity
                style={styles.bannerContainer}
                activeOpacity={0.8}
                onPress={handleUpgradeToPro}
              >
                <Ionicons name="flash" size={14} color="#ffffff" style={{ marginRight: 6 }} />
                <Text style={styles.bannerText}>Daily AI limit reached. ⚡️ Upgrade to Pro</Text>
              </TouchableOpacity>
            )}
            {(() => {
              const isMicBusy = micState.isRecording || micState.isTranscribing;
              const isExpanded = !isMicBusy && (isComposerExpanded || isComposerFullScreen);
              const showFullScreenToggle =
                !isMicBusy &&
                (measuredContentHeight >= 96 ||
                  inputText.split('\n').length >= 4 ||
                  isComposerFullScreen);
              const displayedInputHeight = isComposerFullScreen
                ? fullScreenMaxHeight
                : Math.min(effectiveDefaultMaxHeight, Math.max(MIN_INPUT_HEIGHT, measuredContentHeight));

              const actionButtons = (
                <View style={isExpanded ? styles.inputActionsExpanded : styles.inputActionsInline}>
                  {showFullScreenToggle && (
                    <TouchableOpacity
                      activeOpacity={0.7}
                      accessibilityLabel={isComposerFullScreen ? 'Collapse composer' : 'Expand composer'}
                      style={[
                        styles.expandComposerBtn,
                        { backgroundColor: isDarkMode ? 'rgba(255,255,255,0.06)' : '#f1f5f9' },
                      ]}
                      onPress={() => setIsComposerFullScreen((prev) => !prev)}
                    >
                      <Ionicons
                        name={isComposerFullScreen ? 'contract-outline' : 'expand-outline'}
                        size={17}
                        color={theme.textSecondary}
                      />
                    </TouchableOpacity>
                  )}

                  <ChatMicButton
                    onSpeechResult={handleVoiceInput}
                    onRecordingStateChange={setMicState}
                    isDarkMode={isDarkMode}
                    isVisible={isVisible}
                  />

                  <TouchableOpacity
                    activeOpacity={0.7}
                    disabled={!inputText.trim() || loading}
                    style={[
                      styles.sendButton,
                      inputText.trim() && !loading
                        ? styles.sendButtonActive
                        : [styles.sendButtonDisabled, { backgroundColor: theme.cardBg }],
                      { shadowColor: BRAND },
                    ]}
                    onPress={() => handleSendMessage(inputText)}
                  >
                    <Ionicons
                      name="arrow-up"
                      size={18}
                      color={inputText.trim() && !loading ? '#ffffff' : theme.textSecondary}
                    />
                  </TouchableOpacity>
                </View>
              );

              return (
                <View
                  style={[
                    styles.inputRow,
                    isExpanded && styles.inputRowExpanded,
                    {
                      backgroundColor: theme.inputBg,
                      borderColor: theme.inputBorder,
                    },
                  ]}
                >
                  {isMicBusy ? (
                    <View style={styles.inputStatusWrapper}>
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.inputStatusText,
                          { color: micState.isRecording ? '#ef4444' : theme.textSecondary },
                        ]}
                      >
                        {micState.isRecording ? 'Listening... tap mic when done' : 'Transcribing...'}
                      </Text>
                    </View>
                  ) : (
                    <TextInput
                      ref={inputRef}
                      multiline={true}
                      submitBehavior="newline"
                      scrollEnabled={true}
                      textAlignVertical="top"
                      style={[
                        styles.input,
                        isExpanded && styles.inputExpanded,
                        { color: theme.textPrimary, height: displayedInputHeight },
                      ]}
                      placeholder="Ask anything..."
                      placeholderTextColor={theme.textSecondary}
                      value={inputText}
                      onChangeText={(text) => {
                        setInputText(text);
                        if (!text || text.trim().length === 0) {
                          setIsComposerExpanded(false);
                          if (!text) {
                            setInputHeight(MIN_INPUT_HEIGHT);
                            setMeasuredContentHeight(MIN_INPUT_HEIGHT);
                            setIsComposerFullScreen(false);
                          }
                        } else if (text.includes('\n')) {
                          setIsComposerExpanded(true);
                        }
                      }}
                      onContentSizeChange={(e) => {
                        const contentH = Math.ceil(e.nativeEvent.contentSize.height);
                        setMeasuredContentHeight(contentH);
                        const next = Math.min(activeMaxInputHeight, Math.max(MIN_INPUT_HEIGHT, contentH));
                        if (next !== inputHeight) {
                          setInputHeight(next);
                          if (messages.length > 0) scrollToBottom();
                        }
                        if (inputText.includes('\n') || contentH > 54) {
                          setIsComposerExpanded(true);
                        } else if (
                          inputText.trim().length === 0 ||
                          (!inputText.includes('\n') && contentH <= 42)
                        ) {
                          setIsComposerExpanded(false);
                        }
                      }}
                    />
                  )}

                  {actionButtons}
                </View>
              );
            })()}

            {/* Daily limit counter */}
            {plan === 'free' ? (
              <Text style={[styles.limitCounter, { color: theme.textSecondary }]}>
                {messageCount} of 5 daily messages used
              </Text>
            ) : (
              <Text
                style={[
                  styles.limitCounter,
                  { color: isDarkMode ? 'rgba(255,255,255,0.72)' : theme.textSecondary },
                ]}
              >
                Focalyst Pro Active
              </Text>
            )}
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

// ─── Layout Styles ───────────────────────────────────────────────────────────
const styles = StyleSheet.create({
  modalContainer: {
    flex: 1,
    width: '100%',
    height: '100%',
    backgroundColor: BG,
  },
  contentContainer: {
    flex: 1,
    width: '100%',
    height: '100%',
    backgroundColor: BG,
    borderRadius: 0,
    marginTop: 0,
    paddingTop: 0,
    overflow: 'hidden',
  },
  header: {
    paddingHorizontal: 24,
    paddingTop: 12,
    paddingBottom: 16,
    borderBottomWidth: 0,
  },
  greetingContainer: {
    paddingHorizontal: 4,
    paddingTop: 12,
    paddingBottom: 16,
  },
  greetingContainerCompact: {
    paddingTop: 4,
    paddingBottom: 8,
  },
  greetingText: {
    fontSize: 32,
    fontWeight: '700',
    lineHeight: 40,
    letterSpacing: -0.6,
  },
  greetingTextCompact: {
    fontSize: 26,
    lineHeight: 33,
  },
  headerTextRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerTitle: {
    fontSize: 19,
    fontWeight: '800',
    color: BRAND,
    letterSpacing: -0.3,
  },
  closeButton: {
    padding: 6,
    borderRadius: 99,
    backgroundColor: '#f8fafc',
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 24,
    flexGrow: 1,
  },
  suggestionsContainer: {
    flex: 1,
    justifyContent: 'flex-end',
    gap: 12,
    paddingBottom: 20,
    backgroundColor: 'transparent',
  },
  suggestionsContainerKeyboardOpen: {
    flex: 0,
    justifyContent: 'flex-start',
    paddingTop: 12,
    paddingBottom: 16,
  },
  suggestionSpace: {
    flex: 1,
  },
  suggestionCard: {
    backgroundColor: CARD_BG,
    borderRadius: 20,
    paddingHorizontal: 20,
    paddingVertical: 18,
    borderWidth: 1,
    borderColor: '#f1f5f9',
    shadowColor: '#000',
    shadowOpacity: 0.02,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 1,
  },
  suggestionText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#334155',
  },
  helperText: {
    fontSize: 12,
    color: TEXT_SECONDARY,
    textAlign: 'center',
    paddingHorizontal: 30,
    lineHeight: 18,
    marginTop: 16,
    marginBottom: 8,
  },
  chatBubbleContainer: {
    flexDirection: 'column',
    marginVertical: 8,
    width: '100%',
    alignSelf: 'stretch',
  },
  userContainer: {
    alignItems: 'flex-end',
  },
  aiContainer: {
    alignItems: 'flex-start',
  },
  chatBubble: {
    borderRadius: 22,
    paddingHorizontal: 18,
    paddingVertical: 14,
  },
  userBubble: {
    backgroundColor: BRAND,
    borderBottomRightRadius: 6,
    maxWidth: '100%',
    shadowColor: BRAND,
    shadowOpacity: 0.12,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 3,
  },
  aiBubble: {
    width: '100%',
    alignSelf: 'stretch',
    backgroundColor: CARD_BG,
    borderBottomLeftRadius: 6,
    borderWidth: 1,
    borderColor: '#f1f5f9',
    paddingBottom: 16,
  },
  userText: {
    color: '#ffffff',
    fontSize: 14.5,
    lineHeight: 20,
    fontWeight: '500',
  },
  userBubbleTextWrap: {
    position: 'relative',
  },
  userBubbleFade: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 28,
  },
  showMoreBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    marginTop: 6,
    paddingVertical: 2,
  },
  showMoreText: {
    color: 'rgba(255, 255, 255, 0.92)',
    fontSize: 12.5,
    fontWeight: '600',
  },

  // Borderless Claude-style live step indicator & collapsible inline row
  liveStepCanvasContainer: {
    paddingVertical: 6,
    paddingHorizontal: 2,
  },
  liveStepWrapper: {
    gap: 5,
  },
  completedStepInlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  completedStepInlineText: {
    fontSize: 12.5,
    fontWeight: '500',
  },
  liveStepActiveRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  breathingDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    marginRight: 8,
  },
  liveStepActiveText: {
    fontSize: 13,
    fontWeight: '500',
    letterSpacing: -0.1,
  },
  completedStepsInlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 2,
  },
  completedStepsInlineLabel: {
    fontSize: 12.5,
    fontWeight: '500',
    maxWidth: 260,
  },
  expandedStepsInlineList: {
    marginTop: 4,
    paddingLeft: 4,
    gap: 3,
  },
  expandedStepItem: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  expandedStepItemText: {
    fontSize: 12,
    fontWeight: '400',
  },

  // Footer Input
  footer: {
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: Platform.OS === 'ios' ? 34 : 20,
    borderTopWidth: 0,
    backgroundColor: 'transparent',
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#f8fafc',
    borderRadius: 24,
    paddingLeft: 12,
    paddingRight: 8,
    paddingVertical: 4,
    minHeight: 52,
    borderWidth: 1,
    borderColor: '#f1f5f9',
  },
  inputRowExpanded: {
    flexDirection: 'column',
    alignItems: 'stretch',
    paddingTop: 8,
    paddingBottom: 8,
    paddingHorizontal: 12,
  },
  input: {
    flex: 1,
    fontSize: 14.5,
    lineHeight: 20,
    color: TEXT_PRIMARY,
    paddingHorizontal: 8,
    paddingTop: 12,
    paddingBottom: 12,
    marginVertical: 0,
    textAlignVertical: 'top',
    includeFontPadding: false,
  },
  inputExpanded: {
    flex: 0,
    width: '100%',
    paddingHorizontal: 4,
    paddingTop: 4,
    paddingBottom: 6,
  },
  inputActionsInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  inputActionsExpanded: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 6,
    marginTop: 4,
  },
  expandComposerBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    justifyContent: 'center',
    alignItems: 'center',
  },
  inputStatusWrapper: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  inputStatusText: {
    fontSize: 14.5,
    lineHeight: 20,
    paddingVertical: 0,
    marginTop: 0,
    includeFontPadding: false,
  },
  sendButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: BRAND,
    shadowOffset: { width: 0, height: 2 },
    shadowRadius: 4,
    elevation: 2,
  },
  sendButtonActive: {
    backgroundColor: BRAND,
    shadowOpacity: 0.18,
  },
  sendButtonDisabled: {
    backgroundColor: '#cbd5e1',
    shadowOpacity: 0,
  },
  limitCounter: {
    fontSize: 11.5,
    color: TEXT_SECONDARY,
    textAlign: 'center',
    marginTop: 10,
    fontWeight: '500',
  },
  copyActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 4,
    marginBottom: 6,
    opacity: 0.8,
  },
  copyActionText: {
    fontSize: 11.5,
    color: '#64748b',
    fontWeight: '600',
  },
  paywallBubble: {
    backgroundColor: '#eff6ff',
    borderWidth: 1.5,
    borderColor: '#dbeafe',
    borderRadius: 24,
    padding: 24,
    alignItems: 'center',
    marginVertical: 12,
    shadowColor: '#000000',
    shadowOpacity: 0.05,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 3,
  },
  paywallIconBg: {
    width: 56,
    height: 56,
    backgroundColor: '#dbeafe',
    borderRadius: 18,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 16,
  },
  paywallTitle: {
    fontSize: 16.5,
    fontWeight: '800',
    color: TEXT_PRIMARY,
    textAlign: 'center',
    lineHeight: 22,
    marginBottom: 8,
  },
  paywallDesc: {
    fontSize: 12.5,
    color: TEXT_SECONDARY,
    textAlign: 'center',
    lineHeight: 18,
    marginBottom: 20,
    paddingHorizontal: 6,
  },
  upgradeBtn: {
    backgroundColor: ACCENT,
    borderRadius: 99,
    width: '100%',
    height: 48,
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.15,
    shadowRadius: 4,
    elevation: 2,
  },
  upgradeBtnText: {
    color: '#ffffff',
    fontSize: 13.5,
    fontWeight: '800',
    letterSpacing: 0.2,
  },
  bannerContainer: {
    backgroundColor: '#1951fc',
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    marginBottom: 12,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.12,
    shadowRadius: 4,
    elevation: 2,
  },
  bannerText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '700',
  },
});
