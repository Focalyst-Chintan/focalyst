import * as WebBrowser from 'expo-web-browser';
import React, { useState, useEffect, useCallback } from 'react';
import {
  StyleSheet,
  Text,
  View,
  ScrollView,
  TouchableOpacity,
  Switch,
  Alert,
  ActivityIndicator,
  Modal,
  FlatList,
  Linking,
  LayoutAnimation,
  Platform,
  Appearance,
  DeviceEventEmitter,
  LayoutChangeEvent,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, {
  Defs,
  RadialGradient,
  LinearGradient as SvgLinearGradient,
  Stop,
  Rect,
} from 'react-native-svg';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { supabase, getCoalescedSession } from '../src/utils/supabase';
import { clearWidgetsOnSignOut } from '../src/services/widgetSync';
import { isProPlan } from '../src/utils/plan';
import { useUser } from '../src/utils/UserContext';
import { getDisplayName } from '../src/utils/displayName';
import { formatMcpApps, useMcpSummary } from '../src/hooks/useMcpStatus';
import { openMcpConnections as openMcpConnectionsPage } from '../src/utils/openMcpConnections';
import { useTranslation } from 'react-i18next';
import { changeLanguage } from '../src/lib/i18n';
import { queryCache } from '../src/utils/queryCache';
import { FAQ_DATA, PRIVACY_DATA, TERMS_DATA } from '../constants/supportCopy';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { WIDGETS_ENABLED_KEY } from './widgets';
import { useColumnStyle, useSheetFrame } from '../src/layout/adaptive';

// ─── Constants ─────────────────────────────────────────────────────────────────
const BRAND_GRADIENT = ['#3781fc', '#1951fc', '#0b2cb1'] as const;

const SUPPORT_URLS = {
  contact: 'https://www.chintan.store/emaillist',
};

const LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'es', label: 'Español' },
  { code: 'fr', label: 'Français' },
  { code: 'de', label: 'Deutsch' },
  { code: 'ja', label: '日本語' },
  { code: 'ko', label: '한국어' },
  { code: 'zh-CN', label: '简体中文' },
  { code: 'hi', label: 'हिन्दी' },
];

// ─── Types ─────────────────────────────────────────────────────────────────────
interface UserProfile {
  id: string;
  full_name: string | null;
  email: string | null;
  avatar_url: string | null;
  plan: string | null;
  plan_expires_at?: string | null;
  task_reminders_enabled?: boolean;
  habit_reminders_enabled?: boolean;
  pomodoro_alerts_enabled?: boolean;
}

// ─── Main Screen ───────────────────────────────────────────────────────────────
export default function ProfileScreen() {
  const column = useColumnStyle();
  const router = useRouter();
  const { t, i18n } = useTranslation();

  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [taskReminders, setTaskReminders] = useState(true);
  const [habitReminders, setHabitReminders] = useState(true);
  const [pomodoroAlerts, setPomodoroAlerts] = useState(false);
  const [widgetsEnabled, setWidgetsEnabled] = useState(true);
  const [darkMode, setDarkMode] = useState(true); // Default dark mode to true
  const [languageModalVisible, setLanguageModalVisible] = useState(false);
  const [expandedSection, setExpandedSection] = useState<string | null>(null);
  const [planCardSize, setPlanCardSize] = useState({ width: 350, height: 170 });
  const { profile: ctxProfile, syncPlanFromRow } = useUser();

  // Same check as everywhere else (src/utils/plan.ts): lifetime always, other paid plans until they expire.
  const isPro = isProPlan(user?.plan, user?.plan_expires_at);
  const planDisplay = (() => {
    if (!isPro) {
      return {
        title: t('settings.free').toUpperCase(),
        subtitle: t('settings.basicAccess'),
      };
    }

    const normalizedPlan = (user?.plan ?? '').trim().toLowerCase();
    const expiryDate = user?.plan_expires_at ? new Date(user.plan_expires_at) : null;
    const formattedExpiry =
      expiryDate && !Number.isNaN(expiryDate.getTime())
        ? expiryDate.toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
          })
        : null;

    if (normalizedPlan === 'lifetime') {
      return {
        title: t('settings.lifetime').toUpperCase(),
        subtitle: t('settings.focusForever'),
      };
    }

    if (normalizedPlan === 'pro_yearly' || normalizedPlan === 'yearly' || normalizedPlan === 'annual') {
      return {
        title: 'YEARLY PRO',
        subtitle: formattedExpiry ? `Active until ${formattedExpiry}` : 'Annual membership',
      };
    }

    if (normalizedPlan === 'pro_monthly' || normalizedPlan === 'monthly') {
      return {
        title: 'MONTHLY PRO',
        subtitle: formattedExpiry ? `Active until ${formattedExpiry}` : 'Monthly membership',
      };
    }

    return {
      title: 'PRO',
      subtitle: formattedExpiry ? `Active until ${formattedExpiry}` : 'Pro membership',
    };
  })();
  const mcp = useMcpSummary(isPro);
  const refreshMcp = mcp.refresh;

  const openMcpConnections = useCallback(async () => {
    // Resolves when the in-app browser is closed (iOS), so a new connection shows straight away
    await openMcpConnectionsPage();
    refreshMcp();
  }, [refreshMcp]);

  useEffect(() => {
    AsyncStorage.getItem(WIDGETS_ENABLED_KEY).then((val) => {
      if (val !== null) setWidgetsEnabled(val === 'true');
    });
  }, []);

  const handleWidgetsToggle = async (val: boolean) => {
    setWidgetsEnabled(val);
    await AsyncStorage.setItem(WIDGETS_ENABLED_KEY, String(val));
    if (val) {
      router.push('/widgets' as any);
    }
  };

  const brandBlue = darkMode ? '#3781fc' : '#1951fc';

  // Dynamic Theme Definitions
  const theme = {
    bg: darkMode ? '#060810' : '#F4F7FC',
    cardBg: darkMode ? '#151B2E' : '#FFFFFF',
    textPrimary: darkMode ? '#FFFFFF' : '#1E2229',
    textSecondary: darkMode ? '#8E95A9' : '#5C6479',
    borderColor: darkMode ? '#222A41' : '#E2E8F0',
    borderButtonColor: darkMode ? 'rgba(203, 233, 253, 0.22)' : 'rgba(25, 81, 252, 0.22)',
    avatarBg: darkMode ? 'rgba(55, 129, 252, 0.14)' : '#EBF3FF',
    avatarBorder: darkMode ? 'rgba(203, 233, 253, 0.24)' : '#cbe9fd',
    avatarIcon: darkMode ? '#cbe9fd' : '#0b2cb1',
    deleteBtnBg: darkMode ? 'rgba(255, 255, 255, 0.08)' : '#EBF1FA',
    deleteBtnText: darkMode ? '#CBD5E1' : '#03195b',
    iconCircleBg: darkMode ? 'rgba(55, 129, 252, 0.14)' : 'rgba(25, 81, 252, 0.08)',
    iconCircleColor: darkMode ? '#cbe9fd' : '#0b2cb1',
    switchOff: darkMode ? 'rgba(255, 255, 255, 0.16)' : '#E2E8F0',
    brandBlue,
  };

  const toggleSection = (section: string) => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setExpandedSection((prev) => (prev === section ? null : section));
  };

  // ── Fetch user profile and load theme ──
  useEffect(() => {
    (async () => {
      try {
        const val = await AsyncStorage.getItem('darkMode');
        if (val !== null) {
          setDarkMode(val === 'true');
        }
      } catch (e) {
        console.warn('Error loading darkMode from AsyncStorage:', e);
      }
      try {
        const { data: { session } } = await getCoalescedSession();
        if (!session?.user) {
          setLoading(false);
          return;
        }
        const { data: profile, error } = await Promise.race([
          supabase
            .from('users')
            .select('*')
            .eq('id', session.user.id)
            .single(),
          new Promise<{ data: null; error: { message: string } }>((resolve) =>
            setTimeout(() => resolve({ data: null, error: { message: 'Profile fetch timeout' } }), 5000)
          ),
        ]);

        if (error) {
          console.error('[Profile] Supabase fetch error:', error.message);
        } else if (profile) {
          setUser({
            id: profile.id,
            full_name: getDisplayName(profile, session.user),
            email: profile.email || session.user.email,
            avatar_url: profile.avatar_url,
            plan: profile.plan,
            plan_expires_at: profile.plan_expires_at ?? null,
            task_reminders_enabled: profile.task_reminders_enabled,
            habit_reminders_enabled: profile.habit_reminders_enabled,
            pomodoro_alerts_enabled: profile.pomodoro_alerts_enabled,
          });
          const fetchedIsPro = isProPlan(profile.plan, profile.plan_expires_at ?? null);
          if (!ctxProfile || ctxProfile.isPro !== fetchedIsPro) {
            syncPlanFromRow(profile.plan, profile.plan_expires_at ?? null);
          }
          // Initialize toggle states from DB if the columns exist
          if (typeof profile.task_reminders_enabled === 'boolean') setTaskReminders(profile.task_reminders_enabled);
          if (typeof profile.habit_reminders_enabled === 'boolean') setHabitReminders(profile.habit_reminders_enabled);
          if (typeof profile.pomodoro_alerts_enabled === 'boolean') setPomodoroAlerts(profile.pomodoro_alerts_enabled);
        }
      } catch (err) {
        console.error('[Profile] Unexpected error:', err);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  // ── Toggle handler ──
  const handleToggle = useCallback(async (field: string, value: boolean) => {
    if (!user) return;
    try {
      await supabase
        .from('users')
        .update({ [field]: value })
        .eq('id', user.id);
    } catch (err) {
      console.error('[Profile] Toggle update error:', err);
    }
  }, [user]);

  // ── Language selection ──
  const handleLanguageSelect = useCallback(async (langCode: string) => {
    await changeLanguage(langCode);
    // Directly update the useTranslation i18n language context reference
    await i18n.changeLanguage(langCode);
    setLanguageModalVisible(false);
  }, [i18n]);

  // ── Delete account ──
  const handleDeleteAccount = useCallback(() => {
    Alert.alert(
      t('settings.deleteAccountConfirmTitle'),
      t('settings.deleteAccountConfirmType'),
      [
        { text: t('settings.cancel'), style: 'cancel' },
        {
          text: t('settings.delete'),
          style: 'destructive',
          onPress: async () => {
            try {
              queryCache.clearAll();
              await supabase.auth.signOut();
              router.replace('/auth' as any);
            } catch (err) {
              console.error('[Profile] Delete account error:', err);
            }
          },
        },
      ]
    );
  }, [t, router]);

  // ── Logout ──
  const handleLogout = useCallback(async () => {
    await queryCache.clearAll();
    await clearWidgetsOnSignOut();
    await supabase.auth.signOut();
    router.replace('/auth' as any);
  }, [router]);

  // ── Get display language ──
  const currentLanguageLabel = LANGUAGES.find((l) => l.code === i18n.language)?.label || 'English';

  if (loading) {
    return (
      <SafeAreaView style={[styles.loadingContainer, { backgroundColor: theme.bg }]}>
        <ActivityIndicator size="large" color={darkMode ? '#3781fc' : '#1951fc'} />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: theme.bg }]}>
      <StatusBar style={darkMode ? 'light' : 'dark'} />
      <ScrollView
        contentContainerStyle={[styles.scrollContent, column]}
        showsVerticalScrollIndicator={false}
      >
        {/* ═══ Header ═══ */}
        <View style={styles.headerRow}>
          <TouchableOpacity onPress={() => router.back()} activeOpacity={0.7} hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}>
            <Ionicons name="chevron-back" size={24} color={theme.textPrimary} />
          </TouchableOpacity>
          <Text style={[styles.headerTitle, { color: theme.textPrimary }]}>{t('settings.profile')}</Text>
          <View style={{ width: 24 }} />
        </View>

        {/* ═══ Avatar + Name ═══ */}
        <View style={styles.avatarSection}>
          <View style={styles.avatarContainer}>
            <View
              style={[
                styles.avatar,
                { backgroundColor: theme.avatarBg, borderColor: theme.avatarBorder },
              ]}
            >
              <Ionicons name="person" size={36} color={theme.avatarIcon} />
            </View>
            {isPro && (
              <LinearGradient
                colors={BRAND_GRADIENT}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={[styles.proBadge, { borderColor: theme.bg }]}
              >
                <Text style={styles.proBadgeText}>PRO</Text>
              </LinearGradient>
            )}
          </View>
          {user?.full_name ? (
            <Text style={[styles.userName, { color: theme.textPrimary }]}>{user.full_name}</Text>
          ) : (
            <TouchableOpacity activeOpacity={0.7} onPress={() => router.push('/profile-edit/name?isEditing=true')}>
              <Text style={[styles.userName, { color: theme.textSecondary }]}>Add your name</Text>
            </TouchableOpacity>
          )}
          <Text style={[styles.userEmail, { color: theme.textSecondary }]}>{user?.email || ''}</Text>
          <Text style={[styles.userRole, { color: brandBlue }]}>{t('settings.student')}</Text>
          <TouchableOpacity 
            style={[styles.editProfileButton, { borderColor: theme.borderButtonColor }]} 
            activeOpacity={0.7}
            onPress={() => router.push('/profile-edit/name?isEditing=true')}
          >
            <Text style={[styles.editProfileText, { color: theme.textPrimary }]}>{t('settings.editProfile')}</Text>
          </TouchableOpacity>
        </View>

        {/* ═══ Subscription Card ═══ */}
        <View
          onLayout={(e: LayoutChangeEvent) => {
            const { width, height } = e.nativeEvent.layout;
            if (
              width > 0 &&
              height > 0 &&
              (Math.abs(width - planCardSize.width) > 1 ||
                Math.abs(height - planCardSize.height) > 1)
            ) {
              setPlanCardSize({ width, height });
            }
          }}
          style={[
            styles.subscriptionCard,
            {
              backgroundColor: darkMode ? '#03195b' : '#0b2cb1',
              borderColor: darkMode
                ? 'rgba(55, 129, 252, 0.42)'
                : 'rgba(203, 233, 253, 0.45)',
            },
          ]}
        >
          <LinearGradient
            colors={
              darkMode
                ? ['#03195b', '#060B1A']
                : ['#03195b', '#0b2cb1', '#1951fc', '#3781fc']
            }
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={StyleSheet.absoluteFill}
            pointerEvents="none"
          />

          <Svg
            width={planCardSize.width}
            height={planCardSize.height}
            viewBox={`0 0 ${planCardSize.width} ${planCardSize.height}`}
            style={StyleSheet.absoluteFill}
            pointerEvents="none"
          >
            <Defs>
              {darkMode ? (
                <RadialGradient id="planBottomGlow" cx="50%" cy="104%" rx="72%" ry="58%">
                  <Stop offset="0%" stopColor="#cbe9fd" stopOpacity="0.45" />
                  <Stop offset="25%" stopColor="#3781fc" stopOpacity="0.48" />
                  <Stop offset="55%" stopColor="#1951fc" stopOpacity="0.28" />
                  <Stop offset="80%" stopColor="#0b2cb1" stopOpacity="0.12" />
                  <Stop offset="100%" stopColor="#060B1A" stopOpacity="0" />
                </RadialGradient>
              ) : (
                <RadialGradient id="planBottomGlow" cx="50%" cy="104%" rx="72%" ry="56%">
                  <Stop offset="0%" stopColor="#cbe9fd" stopOpacity="0.46" />
                  <Stop offset="45%" stopColor="#cbe9fd" stopOpacity="0.18" />
                  <Stop offset="100%" stopColor="#3781fc" stopOpacity="0" />
                </RadialGradient>
              )}
              <SvgLinearGradient id="planBottomRim" x1="0%" y1="0%" x2="100%" y2="0%">
                <Stop offset="0%" stopColor="#3781fc" stopOpacity={0} />
                <Stop offset="25%" stopColor="#cbe9fd" stopOpacity={0.5} />
                <Stop offset="50%" stopColor="#cbe9fd" stopOpacity={0.9} />
                <Stop offset="75%" stopColor="#cbe9fd" stopOpacity={0.5} />
                <Stop offset="100%" stopColor="#3781fc" stopOpacity={0} />
              </SvgLinearGradient>
            </Defs>
            <Rect
              x={0}
              y={0}
              width={planCardSize.width}
              height={planCardSize.height}
              fill="url(#planBottomGlow)"
            />
            <Rect
              x={0}
              y={planCardSize.height - 2.5}
              width={planCardSize.width}
              height={2.5}
              fill="url(#planBottomRim)"
            />
          </Svg>

          <View style={styles.subscriptionContent}>
            <Text style={styles.subscriptionLabel}>{t('settings.plan')}</Text>
            <Text style={styles.planName}>
              {planDisplay.title}
            </Text>
            <Text style={styles.renewalText}>
              {planDisplay.subtitle}
            </Text>
            <TouchableOpacity
              style={styles.managePlanButton}
              activeOpacity={0.8}
              onPress={() => router.push('/paywall')}
            >
              <Text style={styles.managePlanText}>
                {isPro ? t('settings.manage') : t('insights.upgradeToPro')}
              </Text>
            </TouchableOpacity>
          </View>
          {/* Decorative diamond watermark */}
          <View style={styles.diamondDecor}>
            <Ionicons name="diamond" size={90} color="rgba(203, 233, 253, 0.14)" />
          </View>
        </View>

        {/* ═══ Notification Preferences ═══ */}
        <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>{t('settings.preferences')}</Text>
        <View style={[styles.card, { backgroundColor: theme.cardBg, borderColor: theme.borderColor }]}>
          {/* Task Reminders */}
          <View style={styles.prefRow}>
            <View style={[styles.prefIconBg, { backgroundColor: theme.iconCircleBg }]}>
              <Ionicons name="notifications" size={18} color={theme.iconCircleColor} />
            </View>
            <Text style={[styles.prefLabel, { color: theme.textPrimary }]}>{t('settings.taskReminders')}</Text>
            <Switch
              value={taskReminders}
              onValueChange={(val) => {
                setTaskReminders(val);
                handleToggle('task_reminders_enabled', val);
              }}
              trackColor={{ false: theme.switchOff, true: brandBlue }}
              thumbColor="#ffffff"
              ios_backgroundColor={theme.switchOff}
            />
          </View>
          <View style={[styles.divider, { backgroundColor: theme.borderColor }]} />

          {/* Habit Reminders */}
          <View style={styles.prefRow}>
            <View style={[styles.prefIconBg, { backgroundColor: theme.iconCircleBg }]}>
              <Ionicons name="sync" size={18} color={theme.iconCircleColor} />
            </View>
            <Text style={[styles.prefLabel, { color: theme.textPrimary }]}>{t('settings.habitReminders')}</Text>
            <Switch
              value={habitReminders}
              onValueChange={(val) => {
                setHabitReminders(val);
                handleToggle('habit_reminders_enabled', val);
              }}
              trackColor={{ false: theme.switchOff, true: brandBlue }}
              thumbColor="#ffffff"
              ios_backgroundColor={theme.switchOff}
            />
          </View>
          <View style={[styles.divider, { backgroundColor: theme.borderColor }]} />

          {/* Pomodoro Alerts */}
          <View style={styles.prefRow}>
            <View style={[styles.prefIconBg, { backgroundColor: theme.iconCircleBg }]}>
              <Ionicons name="timer" size={18} color={theme.iconCircleColor} />
            </View>
            <Text style={[styles.prefLabel, { color: theme.textPrimary }]}>{t('settings.pomodoroAlerts')}</Text>
            <Switch
              value={pomodoroAlerts}
              onValueChange={(val) => {
                setPomodoroAlerts(val);
                handleToggle('pomodoro_alerts_enabled', val);
              }}
              trackColor={{ false: theme.switchOff, true: brandBlue }}
              thumbColor="#ffffff"
              ios_backgroundColor={theme.switchOff}
            />
          </View>
          <View style={[styles.divider, { backgroundColor: theme.borderColor }]} />

          {/* Home Screen Widgets */}
          <TouchableOpacity
            style={styles.prefRow}
            activeOpacity={0.7}
            onPress={() => handleWidgetsToggle(true)}
          >
            <View style={[styles.prefIconBg, { backgroundColor: theme.iconCircleBg }]}>
              <Ionicons name="grid" size={18} color={theme.iconCircleColor} />
            </View>
            <Text style={[styles.prefLabel, { color: theme.textPrimary }]}>Home Screen Widgets</Text>
            <Switch
              value={widgetsEnabled}
              onValueChange={handleWidgetsToggle}
              trackColor={{ false: theme.switchOff, true: brandBlue }}
              thumbColor="#ffffff"
              ios_backgroundColor={theme.switchOff}
            />
          </TouchableOpacity>
        </View>

        {/* ═══ General Preferences ═══ */}
        <Text style={[styles.sectionTitle, { color: theme.textPrimary, marginTop: 24 }]}>General</Text>
        <View style={[styles.card, { backgroundColor: theme.cardBg, borderColor: theme.borderColor }]}>
          {/* Language Selector */}
          <TouchableOpacity
            style={styles.prefRow}
            activeOpacity={0.6}
            onPress={() => setLanguageModalVisible(true)}
          >
            <View style={[styles.prefIconBg, { backgroundColor: theme.iconCircleBg }]}>
              <Ionicons name="globe" size={18} color={theme.iconCircleColor} />
            </View>
            <Text style={[styles.prefLabel, { color: theme.textPrimary }]}>{t('settings.language')}</Text>
            <View style={styles.languageValueRow}>
              <Text style={[styles.languageValue, { color: theme.textSecondary }]}>{currentLanguageLabel}</Text>
              <Ionicons name="chevron-forward" size={16} color={theme.textSecondary} />
            </View>
          </TouchableOpacity>
          <View style={[styles.divider, { backgroundColor: theme.borderColor }]} />

          {/* Dark Mode */}
          <View style={styles.prefRow}>
            <View style={[styles.prefIconBg, { backgroundColor: theme.iconCircleBg }]}>
              <Ionicons name="moon" size={18} color={theme.iconCircleColor} />
            </View>
            <Text style={[styles.prefLabel, { color: theme.textPrimary }]}>{t('settings.dark')}</Text>
            <Switch
              value={darkMode}
              onValueChange={async (val) => {
                setDarkMode(val);
                if (Platform.OS !== 'web' && typeof Appearance.setColorScheme === 'function') {
                  Appearance.setColorScheme(val ? 'dark' : 'light');
                }
                DeviceEventEmitter.emit('themeChanged', val);
                try {
                  await AsyncStorage.setItem('darkMode', val ? 'true' : 'false');
                } catch (e) {
                  console.warn('Error saving darkMode to AsyncStorage:', e);
                }
              }}
              trackColor={{ false: theme.switchOff, true: brandBlue }}
              thumbColor="#ffffff"
              ios_backgroundColor={theme.switchOff}
            />
          </View>
        </View>

        {/* ═══ MCP ═══ */}
        <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>MCP</Text>
        <View style={[styles.card, { backgroundColor: theme.cardBg, borderColor: theme.borderColor }]}>
          {/* Connect MCP */}
          <TouchableOpacity
            style={styles.prefRow}
            activeOpacity={0.6}
            accessibilityRole="button"
            onPress={isPro ? openMcpConnections : () => router.push('/paywall')}
          >
            <View style={[styles.prefIconBg, { backgroundColor: theme.iconCircleBg }]}>
              <MaterialCommunityIcons name="power-plug" size={18} color={theme.iconCircleColor} />
            </View>
            {isPro ? (
              <>
                <Text style={[styles.prefLabel, { color: theme.textPrimary }]} numberOfLines={1}>Connect MCP</Text>
                <Ionicons name="chevron-forward" size={16} color={theme.textSecondary} />
              </>
            ) : (
              <View style={styles.mcpLabelRow}>
                <Text style={[styles.prefLabel, styles.mcpLabelFixed, { color: theme.textPrimary }]} numberOfLines={1}>
                  Connect MCP
                </Text>
                <View style={[styles.mcpProPill, { backgroundColor: brandBlue }]}>
                  <Text style={styles.mcpProPillText}>Requires Pro</Text>
                </View>
              </View>
            )}
          </TouchableOpacity>

          {isPro && (
            <>
              <View style={[styles.divider, { backgroundColor: theme.borderColor }]} />

              {/* MCP Credits */}
              <TouchableOpacity
                style={styles.prefRow}
                activeOpacity={0.6}
                accessibilityRole="button"
                onPress={() => router.push('/mcp-credits' as any)}
              >
                <View style={[styles.prefIconBg, { backgroundColor: theme.iconCircleBg }]}>
                  <Ionicons name="flash" size={18} color={theme.iconCircleColor} />
                </View>
                <Text style={[styles.prefLabel, styles.mcpLabelFixed, { color: theme.textPrimary }]} numberOfLines={1}>
                  MCP Credits
                </Text>
                <View style={styles.mcpValueRow}>
                  <McpValue
                    part={mcp}
                    text={
                      mcp.data?.balance != null
                        ? `${mcp.data.balance.toLocaleString('en-US')} left`
                        : 'Unavailable'
                    }
                    color={theme.textSecondary}
                  />
                  <Ionicons name="chevron-forward" size={16} color={theme.textSecondary} />
                </View>
              </TouchableOpacity>
              <View style={[styles.divider, { backgroundColor: theme.borderColor }]} />

              {/* Connected apps */}
              <TouchableOpacity
                style={styles.prefRow}
                activeOpacity={0.6}
                accessibilityRole="button"
                onPress={openMcpConnections}
              >
                <View style={[styles.prefIconBg, { backgroundColor: theme.iconCircleBg }]}>
                  <Ionicons name="link" size={18} color={theme.iconCircleColor} />
                </View>
                <Text style={[styles.prefLabel, styles.mcpLabelFixed, { color: theme.textPrimary }]} numberOfLines={1}>
                  Connected apps
                </Text>
                <View style={styles.mcpValueRow}>
                  <McpValue
                    part={mcp}
                    text={mcp.data ? formatMcpApps(mcp.data.apps) : ''}
                    color={theme.textSecondary}
                  />
                  <Ionicons name="chevron-forward" size={16} color={theme.textSecondary} />
                </View>
              </TouchableOpacity>
            </>
          )}
        </View>
        {!isPro && (
          <Text style={[styles.mcpCaption, { color: theme.textSecondary }]}>
            Connect Focalyst to ChatGPT and Claude. Available on Pro.
          </Text>
        )}

        {/* ═══ Support ═══ */}
        <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>{t('settings.support')}</Text>
        <View style={[styles.card, { backgroundColor: theme.cardBg, borderColor: theme.borderColor }]}>
          {/* How to use Row (in-app browser; public page, nothing appended to the URL) */}
          <TouchableOpacity
            style={styles.supportRow}
            activeOpacity={0.6}
            accessibilityRole="link"
            accessibilityLabel="How to use Focalyst, opens the guides"
            onPress={() => WebBrowser.openBrowserAsync('https://focalyst.online/guides').catch(() => {})}
          >
            <Text style={[styles.supportLabel, { color: theme.textPrimary }]}>How to use</Text>
            <Ionicons name="chevron-forward" size={18} color={theme.textSecondary} />
          </TouchableOpacity>

          <View style={[styles.divider, { backgroundColor: theme.borderColor }]} />

          {/* Help & FAQ Accordion Row */}
          <TouchableOpacity
            style={styles.supportRow}
            activeOpacity={0.6}
            onPress={() => toggleSection('faq')}
          >
            <Text style={[styles.supportLabel, { color: theme.textPrimary }]}>{t('settings.faq')}</Text>
            <Ionicons
              name={expandedSection === 'faq' ? 'chevron-down' : 'chevron-forward'}
              size={18}
              color={theme.textSecondary}
            />
          </TouchableOpacity>
          {expandedSection === 'faq' && (
            <View style={[styles.expandedContainer, { backgroundColor: darkMode ? '#0E1424' : '#F8FAFC', borderTopColor: theme.borderColor }]}>
              {FAQ_DATA.map((cat, idx) => (
                <View key={cat.title} style={[styles.accordionSection, idx > 0 && { marginTop: 16 }]}>
                  <Text style={[styles.accordionCategoryHeader, { color: brandBlue }]}>{cat.title}</Text>
                  {cat.items.map((item) => (
                    <View key={item.question} style={{ marginTop: 10 }}>
                      <Text style={[styles.accordionQuestion, { color: theme.textPrimary }]}>{item.question}</Text>
                      <Text style={[styles.accordionAnswer, { color: theme.textSecondary }]}>{item.answer}</Text>
                    </View>
                  ))}
                </View>
              ))}
            </View>
          )}

          <View style={[styles.divider, { backgroundColor: theme.borderColor }]} />

          {/* Contact Us Row (External Link) */}
          <TouchableOpacity
            style={styles.supportRow}
            activeOpacity={0.6}
            onPress={() => Linking.openURL(SUPPORT_URLS.contact)}
          >
            <Text style={[styles.supportLabel, { color: theme.textPrimary }]}>{t('settings.contact')}</Text>
            <Ionicons name="chevron-forward" size={18} color={theme.textSecondary} />
          </TouchableOpacity>

          <View style={[styles.divider, { backgroundColor: theme.borderColor }]} />

          {/* Privacy Policy Accordion Row */}
          <TouchableOpacity
            style={styles.supportRow}
            activeOpacity={0.6}
            onPress={() => toggleSection('privacy')}
          >
            <Text style={[styles.supportLabel, { color: theme.textPrimary }]}>{t('settings.privacy')}</Text>
            <Ionicons
              name={expandedSection === 'privacy' ? 'chevron-down' : 'chevron-forward'}
              size={18}
              color={theme.textSecondary}
            />
          </TouchableOpacity>
          {expandedSection === 'privacy' && (
            <View style={[styles.expandedContainer, { backgroundColor: darkMode ? '#0E1424' : '#F8FAFC', borderTopColor: theme.borderColor }]}>
              {PRIVACY_DATA.map((sec, idx) => (
                <View key={sec.title || idx} style={[styles.accordionSection, idx > 0 && { marginTop: 16 }]}>
                  {sec.title && <Text style={[styles.accordionCategoryHeader, { color: brandBlue }]}>{sec.title}</Text>}
                  {sec.content.map((p, pIdx) => (
                    <Text key={pIdx} style={[styles.accordionAnswer, { color: theme.textSecondary, marginTop: 6 }]}>
                      {p}
                    </Text>
                  ))}
                </View>
              ))}
            </View>
          )}

          <View style={[styles.divider, { backgroundColor: theme.borderColor }]} />

          {/* Terms of Service Accordion Row */}
          <TouchableOpacity
            style={styles.supportRow}
            activeOpacity={0.6}
            onPress={() => toggleSection('terms')}
          >
            <Text style={[styles.supportLabel, { color: theme.textPrimary }]}>{t('settings.terms')}</Text>
            <Ionicons
              name={expandedSection === 'terms' ? 'chevron-down' : 'chevron-forward'}
              size={18}
              color={theme.textSecondary}
            />
          </TouchableOpacity>
          {expandedSection === 'terms' && (
            <View style={[styles.expandedContainer, { backgroundColor: darkMode ? '#0E1424' : '#F8FAFC', borderTopColor: theme.borderColor }]}>
              {TERMS_DATA.map((sec, idx) => (
                <View key={sec.title || idx} style={[styles.accordionSection, idx > 0 && { marginTop: 16 }]}>
                  {sec.title && <Text style={[styles.accordionCategoryHeader, { color: brandBlue }]}>{sec.title}</Text>}
                  {sec.content.map((p, pIdx) => (
                    <Text key={pIdx} style={[styles.accordionAnswer, { color: theme.textSecondary, marginTop: 6 }]}>
                      {p}
                    </Text>
                  ))}
                </View>
              ))}
            </View>
          )}
        </View>

        {/* ═══ Delete Account ═══ */}
        <TouchableOpacity
          style={[styles.deleteButton, { backgroundColor: theme.deleteBtnBg }]}
          activeOpacity={0.85}
          onPress={handleDeleteAccount}
        >
          <Text style={[styles.deleteButtonText, { color: theme.deleteBtnText }]}>{t('settings.deleteAccount')}</Text>
        </TouchableOpacity>

        {/* ═══ Version & Credits ═══ */}
        <View style={styles.metadataContainer}>
          <Text style={[styles.metadataText, { color: theme.textSecondary }]}>{t('settings.version')}</Text>
          <Text style={[styles.metadataText, { color: theme.textSecondary }]}>{t('settings.builtBy')}</Text>
        </View>

        {/* ═══ Sign In / Logout ═══ */}
        {!user ? (
          <TouchableOpacity
            style={styles.logoutButton}
            activeOpacity={0.85}
            onPress={() => router.push('/auth')}
          >
            <LinearGradient
              colors={BRAND_GRADIENT}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={StyleSheet.absoluteFill}
              pointerEvents="none"
            />
            <Text style={styles.logoutButtonText}>Sign In / Log In</Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            style={styles.logoutButton}
            activeOpacity={0.85}
            onPress={handleLogout}
          >
            <LinearGradient
              colors={BRAND_GRADIENT}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={StyleSheet.absoluteFill}
              pointerEvents="none"
            />
            <Text style={styles.logoutButtonText}>{t('settings.logout')}</Text>
          </TouchableOpacity>
        )}

        <View style={{ height: 40 }} />
      </ScrollView>

      {/* ═══ Language Picker Modal ═══ */}
      <LanguagePickerModal
        visible={languageModalVisible}
        currentLanguage={i18n.language}
        theme={theme}
        onSelect={handleLanguageSelect}
        onClose={() => setLanguageModalVisible(false)}
      />
    </SafeAreaView>
  );
}

// ─── MCP trailing value: loader, "Unavailable" or the value ────────────────────
function McpValue({
  part,
  text,
  color,
}: {
  part: { data: unknown; loading: boolean; error: boolean };
  text: string;
  color: string;
}) {
  if (part.error) {
    return <Text style={[styles.languageValue, styles.mcpValueText, { color }]} numberOfLines={1}>Unavailable</Text>;
  }
  if (part.data === null) {
    return <ActivityIndicator size="small" color={color} />;
  }
  return <Text style={[styles.languageValue, styles.mcpValueText, { color }]} numberOfLines={1}>{text}</Text>;
}

// ─── Language Picker Modal ─────────────────────────────────────────────────────
function LanguagePickerModal({
  visible,
  currentLanguage,
  theme,
  onSelect,
  onClose,
}: {
  visible: boolean;
  currentLanguage: string;
  theme: any;
  onSelect: (code: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const sheetFrame = useSheetFrame();
  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={onClose}
    >
      <TouchableOpacity
        style={styles.modalOverlay}
        activeOpacity={1}
        onPress={onClose}
      >
        <View style={[styles.modalSheet, sheetFrame, { backgroundColor: theme.cardBg }]} onStartShouldSetResponder={() => true}>
          <View style={[styles.modalHandle, { backgroundColor: theme.borderColor }]} />
          <Text style={[styles.modalTitle, { color: theme.textPrimary }]}>{t('settings.language')}</Text>
          <FlatList
            data={LANGUAGES}
            keyExtractor={(item) => item.code}
            renderItem={({ item }) => (
              <TouchableOpacity
                style={styles.languageItem}
                activeOpacity={0.6}
                onPress={() => onSelect(item.code)}
              >
                <Text
                  style={[
                    styles.languageItemText,
                    { color: theme.textPrimary },
                    item.code === currentLanguage && [
                      styles.languageItemActive,
                      { color: theme.brandBlue },
                    ],
                  ]}
                >
                  {item.label}
                </Text>
                {item.code === currentLanguage && (
                  <Ionicons name="checkmark" size={20} color={theme.brandBlue} />
                )}
              </TouchableOpacity>
            )}
            ItemSeparatorComponent={() => <View style={[styles.modalDivider, { backgroundColor: theme.borderColor }]} />}
          />
        </View>
      </TouchableOpacity>
    </Modal>
  );
}

// ─── Styles ────────────────────────────────────────────────────────────────────
const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 20,
  },

  // Header
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
  },
  headerTitle: {
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: 2,
    textTransform: 'uppercase',
  },

  // Avatar Section
  avatarSection: {
    alignItems: 'center',
    marginTop: 12,
    marginBottom: 24,
  },
  avatarContainer: {
    position: 'relative',
    marginBottom: 12,
  },
  avatar: {
    width: 80,
    height: 80,
    borderRadius: 40,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
  },
  proBadge: {
    position: 'absolute',
    bottom: -2,
    right: -4,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
    borderWidth: 2,
    overflow: 'hidden',
  },
  proBadgeText: {
    color: '#FFFFFF',
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  userName: {
    fontSize: 19,
    fontWeight: '700',
    marginBottom: 2,
  },
  userEmail: {
    fontSize: 13,
    marginBottom: 4,
  },
  userRole: {
    fontSize: 13,
    fontWeight: '600',
    marginBottom: 12,
  },
  editProfileButton: {
    borderWidth: 1.5,
    borderRadius: 20,
    paddingHorizontal: 20,
    paddingVertical: 6,
    backgroundColor: 'transparent',
  },
  editProfileText: {
    fontSize: 13,
    fontWeight: '600',
  },

  // Subscription Card
  subscriptionCard: {
    borderRadius: 22,
    borderWidth: 1,
    padding: 24,
    marginBottom: 28,
    position: 'relative',
    overflow: 'hidden',
  },
  subscriptionContent: {
    zIndex: 2,
  },
  subscriptionLabel: {
    color: 'rgba(203, 233, 253, 0.85)',
    fontSize: 13,
    fontWeight: '500',
    marginBottom: 4,
  },
  planRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 4,
  },
  planName: {
    color: '#FFFFFF',
    fontSize: 22,
    fontWeight: '800',
    marginBottom: 4,
  },
  renewalText: {
    color: 'rgba(203, 233, 253, 0.85)',
    fontSize: 12,
    marginBottom: 16,
    marginTop: 2,
  },
  managePlanButton: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    height: 44,
    justifyContent: 'center',
    alignItems: 'center',
  },
  managePlanText: {
    color: '#03195b',
    fontSize: 15,
    fontWeight: '700',
  },
  diamondDecor: {
    position: 'absolute',
    top: 8,
    right: -10,
    zIndex: 1,
  },

  // Section Title
  sectionTitle: {
    fontSize: 15,
    fontWeight: '700',
    marginBottom: 10,
    marginTop: 16,
  },

  // Card
  card: {
    borderRadius: 18,
    overflow: 'hidden',
    borderWidth: 1,
  },

  // Preference Row
  prefRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  prefIconBg: {
    width: 34,
    height: 34,
    borderRadius: 17,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  prefLabel: {
    flex: 1,
    fontSize: 14,
    fontWeight: '500',
  },
  divider: {
    height: 1,
    marginLeft: 62,
  },

  // Language value
  languageValueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  languageValue: {
    fontSize: 13,
    fontWeight: '500',
  },

  // MCP rows: the label keeps its width, the value takes what is left and truncates
  mcpLabelFixed: {
    flex: 0,
    flexShrink: 0,
    marginRight: 12,
  },
  mcpLabelRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  mcpValueRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 4,
  },
  mcpValueText: {
    flexShrink: 1,
    textAlign: 'right',
  },
  // Same colour, radius and weight as the PRO badge, slightly smaller and without the overlap border
  mcpProPill: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 10,
  },
  mcpProPillText: {
    color: '#FFFFFF',
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  mcpCaption: {
    fontSize: 12,
    fontWeight: '400',
    marginTop: 8,
    paddingHorizontal: 4,
  },

  // Support Row
  supportRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 16,
  },
  supportLabel: {
    fontSize: 14,
    fontWeight: '500',
  },
  expandedContainer: {
    padding: 16,
    borderTopWidth: 1,
  },
  accordionSection: {
    marginBottom: 8,
  },
  accordionCategoryHeader: {
    fontWeight: '700',
    fontSize: 14,
    marginBottom: 4,
  },
  accordionQuestion: {
    fontWeight: '600',
    fontSize: 13,
    marginBottom: 2,
  },
  accordionAnswer: {
    fontWeight: '400',
    fontSize: 13,
    lineHeight: 18,
  },

  // Delete Button
  deleteButton: {
    borderRadius: 16,
    height: 52,
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 32,
  },
  deleteButtonText: {
    fontSize: 16,
    fontWeight: '700',
  },

  // Metadata
  metadataContainer: {
    alignItems: 'center',
    marginTop: 16,
    gap: 2,
  },
  metadataText: {
    fontSize: 11,
    fontWeight: '400',
  },

  // Logout Button
  logoutButton: {
    borderRadius: 16,
    height: 52,
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 16,
    overflow: 'hidden',
    shadowColor: '#1951fc',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.28,
    shadowRadius: 8,
    elevation: 4,
  },
  logoutButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
  },

  // Modal
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 40,
    maxHeight: '60%',
  },
  modalHandle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    alignSelf: 'center',
    marginBottom: 16,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '700',
    marginBottom: 12,
    textAlign: 'center',
  },
  languageItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
    paddingHorizontal: 4,
  },
  languageItemText: {
    fontSize: 15,
    fontWeight: '500',
  },
  languageItemActive: {
    fontWeight: '700',
  },
  modalDivider: {
    height: 1,
  },
});
