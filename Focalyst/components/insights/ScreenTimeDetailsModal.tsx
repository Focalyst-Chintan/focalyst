import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  FlatList,
  Image,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  SafeAreaProvider,
  initialWindowMetrics,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import {
  ScreenTimeReportView,
  getAuthorizationStatus,
  getScreenTimeUsageDetails,
  openUsageAccessSettings,
  requestAuthorization,
  type AuthStatus,
  type MostUsedAppItem,
  type ScreenTimeRange,
  type ScreenTimeUsageDetails,
} from '../../modules/screen-time-blocker';
import { SegmentedToggle } from '../ui/SegmentedToggle';
import { TactilePressable } from '../ui/TactilePressable';

const IS_IOS = Platform.OS === 'ios';
const COBALT_CTA = '#1951fc';
const SKELETON_ROWS = [0, 1, 2, 3, 4, 5];

export interface ScreenTimeDetailsModalProps {
  visible: boolean;
  onClose: () => void;
  isDarkMode: boolean;
}

export function formatScreenTimeDuration(durationMs: number): string {
  if (!Number.isFinite(durationMs) || durationMs < 60_000) return '0m';
  const totalMinutes = Math.floor(durationMs / 60_000);
  if (totalMinutes < 60) return `${totalMinutes}m`;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`;
}

function formatUpdatedAt(updatedAtMs: number): string {
  if (!updatedAtMs) return '';
  const updated = new Date(updatedAtMs);
  const now = new Date();
  const isSameDay =
    updated.getFullYear() === now.getFullYear() &&
    updated.getMonth() === now.getMonth() &&
    updated.getDate() === now.getDate();

  const timeStr = updated.toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });

  if (isSameDay) {
    return `Updated today at ${timeStr}`;
  }
  const dateStr = updated.toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
  });
  return `Updated ${dateStr} at ${timeStr}`;
}

function MostUsedAppIcon({
  iconUri,
  appName,
  fallbackBg,
  fallbackText,
  borderColor,
}: {
  iconUri: string | null;
  appName: string;
  fallbackBg: string;
  fallbackText: string;
  borderColor: string;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [iconUri]);

  if (iconUri && !failed) {
    return (
      <Image
        source={{ uri: iconUri }}
        style={styles.appIcon}
        onError={() => setFailed(true)}
      />
    );
  }

  const initial = (appName.trim().charAt(0) || '?').toUpperCase();
  return (
    <View
      style={[
        styles.appIconFallback,
        { backgroundColor: fallbackBg, borderColor },
      ]}
    >
      <Text style={[styles.appIconInitial, { color: fallbackText }]}>
        {initial}
      </Text>
    </View>
  );
}

export default function ScreenTimeDetailsModal({
  visible,
  onClose,
  isDarkMode,
}: ScreenTimeDetailsModalProps) {
  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle={IS_IOS ? 'pageSheet' : 'fullScreen'}
      onRequestClose={onClose}
    >
      <SafeAreaProvider initialMetrics={initialWindowMetrics}>
        <ScreenTimeDetailsContent
          visible={visible}
          onClose={onClose}
          isDarkMode={isDarkMode}
        />
      </SafeAreaProvider>
    </Modal>
  );
}

function ScreenTimeDetailsContent({
  visible,
  onClose,
  isDarkMode,
}: ScreenTimeDetailsModalProps) {
  const insets = useSafeAreaInsets();
  const [range, setRange] = useState<ScreenTimeRange>('today');

  // iOS state
  const [iosAuthStatus, setIosAuthStatus] = useState<AuthStatus | null>(null);
  const [requestingIosAuth, setRequestingIosAuth] = useState(false);
  const [refreshNonce, setRefreshNonce] = useState(0);

  // Android state
  const [cache, setCache] = useState<
    Partial<Record<ScreenTimeRange, ScreenTimeUsageDetails>>
  >({});
  const [loadingRange, setLoadingRange] = useState<ScreenTimeRange | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [errors, setErrors] = useState<
    Partial<Record<ScreenTimeRange, string | null>>
  >({});

  const cacheRef = useRef(cache);
  cacheRef.current = cache;

  const fetchedThisOpenRef = useRef<Set<ScreenTimeRange>>(new Set());
  const requestSeqRef = useRef<Record<ScreenTimeRange, number>>({
    today: 0,
    '7d': 0,
  });

  const theme = useMemo(
    () =>
      isDarkMode
        ? {
            bg: '#0B0E17',
            surface: '#151926',
            elevated: '#1E2436',
            border: 'rgba(255, 255, 255, 0.08)',
            hairline: 'rgba(255, 255, 255, 0.07)',
            textPrimary: '#FFFFFF',
            textSecondary: '#9AA0B4',
            textTertiary: '#7C8297',
            skeleton: 'rgba(255, 255, 255, 0.08)',
            closeBtnBg: 'rgba(255, 255, 255, 0.07)',
          }
        : {
            bg: '#F8FAFC',
            surface: '#FFFFFF',
            elevated: '#EEF2F8',
            border: 'rgba(15, 23, 42, 0.08)',
            hairline: 'rgba(15, 23, 42, 0.07)',
            textPrimary: '#0F172A',
            textSecondary: '#475569',
            textTertiary: '#64748B',
            skeleton: 'rgba(15, 23, 42, 0.07)',
            closeBtnBg: 'rgba(15, 23, 42, 0.05)',
          },
    [isDarkMode]
  );

  // ─── iOS Authorization Flow ───────────────────────────────────────────────

  const checkIosAuth = useCallback(async () => {
    if (!IS_IOS) return;
    const status = await getAuthorizationStatus();
    setIosAuthStatus(status);
  }, []);

  const handleRequestIosAuth = useCallback(async () => {
    if (!IS_IOS || requestingIosAuth) return;
    setRequestingIosAuth(true);
    try {
      const result = await requestAuthorization();
      if (result === 'approved') {
        setIosAuthStatus('approved');
        setRefreshNonce((n) => n + 1);
      } else {
        const latest = await getAuthorizationStatus();
        setIosAuthStatus(latest);
      }
    } finally {
      setRequestingIosAuth(false);
    }
  }, [requestingIosAuth]);

  // ─── Android Usage Query Flow ─────────────────────────────────────────────

  const fetchUsage = useCallback(
    async (
      targetRange: ScreenTimeRange,
      opts?: { pullRefresh?: boolean; silent?: boolean }
    ) => {
      if (IS_IOS) return;
      const seq = ++requestSeqRef.current[targetRange];
      const hasCached = Boolean(cacheRef.current[targetRange]);

      if (opts?.pullRefresh) {
        setRefreshing(true);
      } else if (!hasCached && !opts?.silent) {
        setLoadingRange(targetRange);
      }

      try {
        const result = await getScreenTimeUsageDetails(targetRange);
        if (requestSeqRef.current[targetRange] !== seq) return;
        fetchedThisOpenRef.current.add(targetRange);
        setCache((prev) => ({ ...prev, [targetRange]: result }));
        setErrors((prev) => ({ ...prev, [targetRange]: null }));
      } catch (err: any) {
        if (requestSeqRef.current[targetRange] !== seq) return;
        setErrors((prev) => ({
          ...prev,
          [targetRange]:
            err?.message || 'Could not read screen time usage on this device.',
        }));
      } finally {
        if (requestSeqRef.current[targetRange] === seq) {
          setLoadingRange((curr) => (curr === targetRange ? null : curr));
          if (opts?.pullRefresh) {
            setRefreshing(false);
          }
        }
      }
    },
    []
  );

  // Reset per-open tracking when opened so reopening refreshes quietly.
  useEffect(() => {
    if (!visible) {
      fetchedThisOpenRef.current.clear();
      return;
    }
    if (IS_IOS) {
      checkIosAuth();
    } else {
      fetchUsage(range, { silent: Boolean(cacheRef.current[range]) });
    }
  }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps

  // Android: fetch when toggling to a range not yet refreshed during this open session.
  useEffect(() => {
    if (!visible || IS_IOS) return;
    if (!fetchedThisOpenRef.current.has(range)) {
      fetchUsage(range, { silent: Boolean(cacheRef.current[range]) });
    }
  }, [visible, range, fetchUsage]);

  // Re-query / re-check permission automatically when returning from Settings.
  useEffect(() => {
    if (!visible) return;
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        if (IS_IOS) {
          checkIosAuth();
        } else {
          fetchedThisOpenRef.current.clear();
          fetchUsage(range, { silent: Boolean(cacheRef.current[range]) });
        }
      }
    });
    return () => sub.remove();
  }, [visible, range, checkIosAuth, fetchUsage]);

  const handleManualRefresh = useCallback(() => {
    if (IS_IOS) {
      checkIosAuth();
      setRefreshNonce((n) => n + 1);
    } else {
      fetchUsage(range, { pullRefresh: true });
    }
  }, [checkIosAuth, fetchUsage, range]);

  const currentData = cache[range];
  const currentError = errors[range];
  const isInitialLoading = !currentData && loadingRange === range && !currentError;

  const apps = currentData?.apps ?? [];
  const hasPermission = currentData?.hasPermission ?? true;

  const renderItem = useCallback(
    ({ item, index }: { item: MostUsedAppItem; index: number }) => {
      const isFirst = index === 0;
      const isLast = index === apps.length - 1;
      return (
        <View
          style={[
            styles.appRowShell,
            {
              backgroundColor: theme.surface,
              borderColor: theme.border,
            },
            isFirst && styles.appRowFirst,
            isLast && styles.appRowLast,
          ]}
        >
          {!isFirst && (
            <View
              style={[styles.rowHairline, { backgroundColor: theme.hairline }]}
            />
          )}
          <View style={styles.appRowInner}>
            <MostUsedAppIcon
              iconUri={item.iconUri}
              appName={item.appName}
              fallbackBg={theme.elevated}
              fallbackText={theme.textSecondary}
              borderColor={theme.border}
            />
            <Text
              style={[styles.appName, { color: theme.textPrimary }]}
              numberOfLines={1}
            >
              {item.appName}
            </Text>
            <Text style={[styles.appDuration, { color: theme.textSecondary }]}>
              {formatScreenTimeDuration(item.durationMs)}
            </Text>
          </View>
        </View>
      );
    },
    [apps.length, theme]
  );

  const keyExtractor = useCallback(
    (item: MostUsedAppItem) => item.packageName,
    []
  );

  const listHeader = (
    <View style={styles.listHeaderWrap}>
      {currentData && currentData.hasPermission && (
        <View
          style={[
            styles.summaryCard,
            { backgroundColor: theme.surface, borderColor: theme.border },
          ]}
        >
          <View style={styles.summaryRow}>
            <Text style={[styles.summaryLabel, { color: theme.textSecondary }]}>
              Total Screen Time
            </Text>
            <Text style={[styles.summaryTotal, { color: theme.textPrimary }]}>
              {formatScreenTimeDuration(currentData.totalDurationMs)}
            </Text>
          </View>
          {Boolean(currentData.updatedAtMs) && (
            <Text style={[styles.updatedText, { color: theme.textTertiary }]}>
              {formatUpdatedAt(currentData.updatedAtMs)}
            </Text>
          )}
        </View>
      )}

      {currentData && currentData.hasPermission && apps.length > 0 && (
        <Text style={[styles.sectionHeader, { color: theme.textTertiary }]}>
          MOST USED
        </Text>
      )}
    </View>
  );

  const listEmpty = () => {
    if (isInitialLoading || (!currentData && !currentError)) {
      return (
        <View>
          <View
            style={[
              styles.summaryCard,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}
          >
            <View style={styles.summaryRow}>
              <View
                style={[
                  styles.skeletonLine,
                  { width: 128, height: 16, backgroundColor: theme.skeleton },
                ]}
              />
              <View
                style={[
                  styles.skeletonLine,
                  { width: 72, height: 24, backgroundColor: theme.skeleton },
                ]}
              />
            </View>
            <View
              style={[
                styles.skeletonLine,
                {
                  width: 156,
                  height: 12,
                  marginTop: 10,
                  backgroundColor: theme.skeleton,
                },
              ]}
            />
          </View>

          <View
            style={[
              styles.skeletonCard,
              {
                backgroundColor: theme.surface,
                borderColor: theme.border,
                marginTop: 20,
              },
            ]}
          >
            {SKELETON_ROWS.map((idx) => (
              <View key={idx}>
                {idx > 0 && (
                  <View
                    style={[
                      styles.rowHairline,
                      { backgroundColor: theme.hairline },
                    ]}
                  />
                )}
                <View style={styles.appRowInner}>
                  <View
                    style={[
                      styles.skeletonIcon,
                      { backgroundColor: theme.skeleton },
                    ]}
                  />
                  <View
                    style={[
                      styles.skeletonLine,
                      {
                        flex: 1,
                        maxWidth: idx % 2 === 0 ? 150 : 115,
                        height: 14,
                        backgroundColor: theme.skeleton,
                      },
                    ]}
                  />
                  <View style={{ flex: 1 }} />
                  <View
                    style={[
                      styles.skeletonLine,
                      { width: 46, height: 14, backgroundColor: theme.skeleton },
                    ]}
                  />
                </View>
              </View>
            ))}
          </View>
        </View>
      );
    }

    if (currentError && !currentData) {
      return (
        <View
          style={[
            styles.stateCard,
            { backgroundColor: theme.surface, borderColor: theme.border },
          ]}
        >
          <Ionicons
            name="alert-circle-outline"
            size={24}
            color={theme.textSecondary}
          />
          <Text style={[styles.stateTitle, { color: theme.textPrimary }]}>
            Unable to load screen time
          </Text>
          <Text style={[styles.stateBody, { color: theme.textSecondary }]}>
            {currentError}
          </Text>
          <TactilePressable
            onPress={() => fetchUsage(range)}
            accessibilityRole="button"
            style={styles.ctaButton}
          >
            <Text style={styles.ctaButtonText}>Try Again</Text>
          </TactilePressable>
        </View>
      );
    }

    if (!hasPermission) {
      return (
        <View
          style={[
            styles.stateCard,
            { backgroundColor: theme.surface, borderColor: theme.border },
          ]}
        >
          <View
            style={[
              styles.permissionBadge,
              { backgroundColor: 'rgba(25, 81, 252, 0.12)' },
            ]}
          >
            <Ionicons name="shield-checkmark-outline" size={22} color={COBALT_CTA} />
          </View>
          <Text style={[styles.stateTitle, { color: theme.textPrimary }]}>
            Usage Access Needed
          </Text>
          <Text style={[styles.stateBody, { color: theme.textSecondary }]}>
            Allow Usage Access to view your most-used apps privately on this
            device. Nothing leaves your phone.
          </Text>
          <TactilePressable
            onPress={() => openUsageAccessSettings()}
            accessibilityRole="button"
            style={styles.ctaButton}
          >
            <Text style={styles.ctaButtonText}>Allow Usage Access</Text>
          </TactilePressable>
        </View>
      );
    }

    return (
      <View
        style={[
          styles.stateCard,
          { backgroundColor: theme.surface, borderColor: theme.border },
        ]}
      >
        <Text style={[styles.stateBody, { color: theme.textSecondary }]}>
          No apps with 1+ minute of usage yet in this window.
        </Text>
      </View>
    );
  };

  const renderIosBody = () => {
    if (iosAuthStatus === null) {
      return (
        <View style={styles.iosCenterWrap}>
          <ActivityIndicator size="small" color={theme.textSecondary} />
        </View>
      );
    }

    if (iosAuthStatus !== 'approved') {
      return (
        <View style={styles.iosPermissionWrap}>
          <View
            style={[
              styles.stateCard,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}
          >
            <View
              style={[
                styles.permissionBadge,
                { backgroundColor: 'rgba(25, 81, 252, 0.12)' },
              ]}
            >
              <Ionicons
                name="shield-checkmark-outline"
                size={22}
                color={COBALT_CTA}
              />
            </View>
            <Text style={[styles.stateTitle, { color: theme.textPrimary }]}>
              Screen Time Access Needed
            </Text>
            <Text style={[styles.stateBody, { color: theme.textSecondary }]}>
              Allow Screen Time access to view your most-used apps privately on
              this device. Apple never shares this data with Focalyst's servers.
            </Text>
            <TactilePressable
              onPress={handleRequestIosAuth}
              disabled={requestingIosAuth}
              accessibilityRole="button"
              style={[
                styles.ctaButton,
                requestingIosAuth && { opacity: 0.7 },
              ]}
            >
              <Text style={styles.ctaButtonText}>
                {requestingIosAuth
                  ? 'Requesting Access…'
                  : 'Allow Screen Time Access'}
              </Text>
            </TactilePressable>
          </View>
        </View>
      );
    }

    if (!ScreenTimeReportView) {
      return (
        <View style={styles.iosPermissionWrap}>
          <View
            style={[
              styles.stateCard,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}
          >
            <Text style={[styles.stateBody, { color: theme.textSecondary }]}>
              Screen Time report view is unavailable in this build.
            </Text>
          </View>
        </View>
      );
    }

    return (
      <ScreenTimeReportView
        range={range}
        isDarkMode={isDarkMode}
        refreshNonce={refreshNonce}
        style={styles.iosReportView}
      />
    );
  };

  return (
    <View
      style={[
        styles.screen,
        {
          backgroundColor: theme.bg,
          paddingTop: IS_IOS ? 12 : Math.max(insets.top, 12),
        },
      ]}
    >
      {/* Compact Header */}
      <View style={styles.header}>
        <Pressable
          onPress={onClose}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel="Close Screen Time"
          style={({ pressed }) => [
            styles.iconButton,
            {
              backgroundColor: theme.closeBtnBg,
              borderColor: theme.border,
              opacity: pressed ? 0.7 : 1,
            },
          ]}
        >
          <Ionicons
            name={IS_IOS ? 'close' : 'chevron-back'}
            size={20}
            color={theme.textPrimary}
          />
        </Pressable>

        <View style={styles.headerTitles}>
          <Text style={[styles.headerTitle, { color: theme.textPrimary }]}>
            Screen Time
          </Text>
          <Text style={[styles.headerSubtitle, { color: theme.textTertiary }]}>
            This device
          </Text>
        </View>

        <Pressable
          onPress={handleManualRefresh}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel="Refresh Screen Time"
          style={({ pressed }) => [
            styles.iconButton,
            {
              backgroundColor: theme.closeBtnBg,
              borderColor: theme.border,
              opacity: pressed ? 0.7 : 1,
            },
          ]}
        >
          <Ionicons name="refresh" size={18} color={theme.textSecondary} />
        </Pressable>
      </View>

      {/* Range Segmented Toggle */}
      <View style={styles.toggleContainer}>
        <SegmentedToggle<ScreenTimeRange>
          size="header"
          fullWidth
          isDarkMode={isDarkMode}
          activeValue={range}
          onChange={setRange}
          trackBgColor={
            isDarkMode ? 'rgba(255, 255, 255, 0.06)' : 'rgba(15, 23, 42, 0.05)'
          }
          trackBorderColor={theme.border}
          activePillColor={isDarkMode ? 'rgba(255, 255, 255, 0.14)' : '#0F172A'}
          activeTextColorOverride="#FFFFFF"
          inactiveTextColorOverride={theme.textSecondary}
          options={[
            { label: 'Today', value: 'today' },
            { label: '7 Days', value: '7d' },
          ]}
        />
      </View>

      {/* Platform Body */}
      {IS_IOS ? (
        renderIosBody()
      ) : (
        <FlatList
          data={hasPermission && !currentError ? apps : []}
          keyExtractor={keyExtractor}
          renderItem={renderItem}
          ListHeaderComponent={listHeader}
          ListEmptyComponent={listEmpty}
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: Math.max(insets.bottom, 24) + 16 },
          ]}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => fetchUsage(range, { pullRefresh: true })}
              tintColor={theme.textSecondary}
              colors={[COBALT_CTA]}
              progressBackgroundColor={theme.surface}
            />
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 10,
    gap: 12,
  },
  iconButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitles: {
    flex: 1,
  },
  headerTitle: {
    fontSize: 19,
    lineHeight: 23,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  headerSubtitle: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
    marginTop: 1,
  },
  toggleContainer: {
    paddingHorizontal: 16,
    paddingBottom: 10,
  },
  iosReportView: {
    flex: 1,
    width: '100%',
  },
  iosCenterWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iosPermissionWrap: {
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  listContent: {
    paddingHorizontal: 16,
    paddingTop: 4,
  },
  listHeaderWrap: {
    marginBottom: 8,
  },
  summaryCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
  },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 12,
  },
  summaryLabel: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '600',
  },
  summaryTotal: {
    fontSize: 24,
    lineHeight: 28,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  updatedText: {
    fontSize: 12,
    lineHeight: 16,
    marginTop: 6,
  },
  sectionHeader: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
    letterSpacing: 0.7,
    marginTop: 18,
    marginBottom: 4,
    paddingHorizontal: 2,
  },
  appRowShell: {
    borderLeftWidth: 1,
    borderRightWidth: 1,
    overflow: 'hidden',
  },
  appRowFirst: {
    borderTopWidth: 1,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
  },
  appRowLast: {
    borderBottomWidth: 1,
    borderBottomLeftRadius: 16,
    borderBottomRightRadius: 16,
  },
  rowHairline: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 60,
  },
  appRowInner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 11,
    gap: 12,
    minHeight: 56,
  },
  appIcon: {
    width: 36,
    height: 36,
    borderRadius: 9,
  },
  appIconFallback: {
    width: 36,
    height: 36,
    borderRadius: 9,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  appIconInitial: {
    fontSize: 15,
    fontWeight: '700',
  },
  appName: {
    flex: 1,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '600',
  },
  appDuration: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  skeletonCard: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
  },
  skeletonIcon: {
    width: 36,
    height: 36,
    borderRadius: 9,
  },
  skeletonLine: {
    borderRadius: 6,
  },
  stateCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 20,
    marginTop: 8,
    alignItems: 'center',
  },
  permissionBadge: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  stateTitle: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
    textAlign: 'center',
    marginBottom: 6,
  },
  stateBody: {
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
  },
  ctaButton: {
    marginTop: 16,
    backgroundColor: COBALT_CTA,
    borderRadius: 14,
    paddingVertical: 13,
    paddingHorizontal: 22,
    alignSelf: 'stretch',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctaButtonText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
});
