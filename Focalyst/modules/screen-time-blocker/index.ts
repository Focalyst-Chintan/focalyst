import { createElement, type ComponentType } from 'react';
import { Platform, View } from 'react-native';
import { requireNativeViewManager, requireOptionalNativeModule } from 'expo-modules-core';

import type {
  AndroidInstalledApps,
  AndroidPermissionsStatus,
  AppTokenLabelViewProps,
  AuthStatus,
  NativeBlockingState,
  PendingUnlockRequest,
  PickerMode,
  PickerResult,
  ScreenTimeRange,
  ScreenTimeReportViewProps,
  ScreenTimeUsageDetails,
  SessionBlockingLog,
  StartSessionConfig,
  StrictnessLevel,
} from './src/ScreenTimeBlocker.types';

export * from './src/ScreenTimeBlocker.types';

type NativeScreenTimeBlocker = {
  requestAuthorization(): Promise<'approved' | 'denied'>;
  getAuthorizationStatus(): Promise<AuthStatus>;
  openAppPicker(mode: PickerMode): Promise<PickerResult>;
  getSelectionSummary(mode: PickerMode): Promise<PickerResult>;
  startSessionBlocking(config: StartSessionConfig): Promise<boolean>;
  pauseSessionBlocking(): Promise<boolean>;
  resumeSessionBlocking(): Promise<boolean>;
  stopSessionBlocking(): Promise<boolean>;
  grantTemporaryUnlock(durationMinutes: number, reason?: string): Promise<boolean>;
  lockTemporaryUnlockNow(): Promise<boolean>;
  triggerEmergencyUnlock(): Promise<boolean>;
  canUseEmergencyUnlockToday(): Promise<boolean>;
  startQuickBlock(endTimestamp: number, level: StrictnessLevel): Promise<boolean>;
  stopQuickBlock(): Promise<boolean>;
  getSessionTelemetry(): Promise<SessionBlockingLog>;
  clearSessionTelemetry(): Promise<void>;
  getPendingUnlockRequest(): Promise<PendingUnlockRequest | null>;
  clearPendingUnlockRequest(): Promise<void>;
  scheduleRecurringBlock(
    id: string,
    startHour: number,
    startMinute: number,
    endHour: number,
    endMinute: number,
    repeatDays: number[],
    level: StrictnessLevel
  ): Promise<boolean>;
  cancelRecurringBlock(id: string): Promise<void>;
  // Android only.
  getAndroidPermissionsStatus(): Promise<AndroidPermissionsStatus>;
  openUsageAccessSettings(): Promise<void>;
  openOverlaySettings(): Promise<void>;
  openAccessibilitySettings(): Promise<void>;
  getNativeBlockingState(): Promise<NativeBlockingState>;
  getInstalledAppsWithUsage(): Promise<AndroidInstalledApps>;
  getScreenTimeUsageDetails(range: ScreenTimeRange): Promise<ScreenTimeUsageDetails>;
  playSystemAlertSound?(): void;
  setAndroidBlocklist(packageNames: string[]): Promise<PickerResult>;
  setAndroidAllowlist(packageNames: string[]): Promise<PickerResult>;
  getAndroidBlocklist(): Promise<string[]>;
  getAndroidAllowlist(): Promise<string[]>;
};

// Null on Web, Expo Go, or any build compiled before this module existed.
const Native =
  Platform.OS === 'ios' || Platform.OS === 'android'
    ? requireOptionalNativeModule<NativeScreenTimeBlocker>('ScreenTimeBlocker')
    : null;

/** The Android build of the module, null everywhere else. */
const AndroidNative = Platform.OS === 'android' ? Native : null;

export const isAvailable = Native != null;

const EMPTY_PICKER: PickerResult = { appCount: 0, categoryCount: 0, webCount: 0 };

const emptyLog = (): SessionBlockingLog => ({
  sessionId: null,
  attemptsCount: 0,
  unlocksUsed: 0,
  emergencyUsed: false,
  interrupted: false,
  events: [],
  attemptsByApp: {},
});

const NATIVE_CALL_TIMEOUT_MS = 5000;

function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  fallback: T,
  label: string
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<T>((resolve) => {
    timer = setTimeout(() => {
      console.warn(`[ScreenTimeBlocker] ${label} timed out after ${ms}ms; returning fallback`);
      resolve(fallback);
    }, ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  });
}

async function call<T>(
  fn: (m: NativeScreenTimeBlocker) => Promise<T>,
  fallback: T,
  native: NativeScreenTimeBlocker | null = Native,
  label: string = 'nativeCall',
  timeoutMs: number = NATIVE_CALL_TIMEOUT_MS
): Promise<T> {
  if (!native) return fallback;
  try {
    const promise = fn(native);
    return timeoutMs > 0 ? await withTimeout(promise, timeoutMs, fallback, label) : await promise;
  } catch (err) {
    console.error('[ScreenTimeBlocker]', label, err);
    return fallback;
  }
}

export const requestAuthorization = () =>
  call<'approved' | 'denied'>((m) => m.requestAuthorization(), 'denied', Native, 'requestAuthorization', 0);

export const getAuthorizationStatus = () =>
  call<AuthStatus>((m) => m.getAuthorizationStatus(), 'notDetermined', Native, 'getAuthorizationStatus');

export const openAppPicker = (mode: PickerMode) =>
  call((m) => m.openAppPicker(mode), EMPTY_PICKER, Native, 'openAppPicker', 0);

export const getSelectionSummary = (mode: PickerMode) =>
  call((m) => m.getSelectionSummary(mode), EMPTY_PICKER, Native, 'getSelectionSummary');

export const startSessionBlocking = (config: StartSessionConfig) =>
  call((m) => m.startSessionBlocking(config), false, Native, 'startSessionBlocking');

export const pauseSessionBlocking = () =>
  call((m) => m.pauseSessionBlocking(), false, Native, 'pauseSessionBlocking');

export const resumeSessionBlocking = () =>
  call((m) => m.resumeSessionBlocking(), false, Native, 'resumeSessionBlocking');

export const stopSessionBlocking = () =>
  call((m) => m.stopSessionBlocking(), false, Native, 'stopSessionBlocking');

export const grantTemporaryUnlock = (durationMinutes: number, reason?: string) =>
  call((m) => m.grantTemporaryUnlock(durationMinutes, reason), false, Native, 'grantTemporaryUnlock');

export const lockTemporaryUnlockNow = () =>
  call((m) => m.lockTemporaryUnlockNow(), false, Native, 'lockTemporaryUnlockNow');

export const triggerEmergencyUnlock = () =>
  call((m) => m.triggerEmergencyUnlock(), false, Native, 'triggerEmergencyUnlock');

export const canUseEmergencyUnlockToday = () =>
  call((m) => m.canUseEmergencyUnlockToday(), false, Native, 'canUseEmergencyUnlockToday');

export const startQuickBlock = (endTimestamp: number, level: StrictnessLevel) =>
  call((m) => m.startQuickBlock(endTimestamp, level), false, Native, 'startQuickBlock');

export const stopQuickBlock = () =>
  call((m) => m.stopQuickBlock(), false, Native, 'stopQuickBlock');

export const getSessionTelemetry = () =>
  call((m) => m.getSessionTelemetry(), emptyLog(), Native, 'getSessionTelemetry');

export const clearSessionTelemetry = () =>
  call((m) => m.clearSessionTelemetry(), undefined, Native, 'clearSessionTelemetry');

/** Set by the shield's "Unblock in Focalyst" button. Missing on builds without the extensions. */
export const getPendingUnlockRequest = () =>
  call<PendingUnlockRequest | null>((m) => m.getPendingUnlockRequest(), null, Native, 'getPendingUnlockRequest');

export const clearPendingUnlockRequest = () =>
  call((m) => m.clearPendingUnlockRequest(), undefined, Native, 'clearPendingUnlockRequest');

/**
 * Registers a recurring block the DeviceActivityMonitor extension enforces while the app is closed.
 * `repeatDays` are Calendar weekdays (1 = Sunday ... 7 = Saturday); empty means one-off.
 */
export const scheduleRecurringBlock = (
  id: string,
  startHour: number,
  startMinute: number,
  endHour: number,
  endMinute: number,
  repeatDays: number[],
  level: StrictnessLevel
) =>
  call(
    (m) => m.scheduleRecurringBlock(id, startHour, startMinute, endHour, endMinute, repeatDays, level),
    false,
    Native,
    'scheduleRecurringBlock'
  );

export const cancelRecurringBlock = (id: string) =>
  call((m) => m.cancelRecurringBlock(id), undefined, Native, 'cancelRecurringBlock');

// ─── Android only (safe no-ops elsewhere) ─────────────────────────────────────

const NO_ANDROID_PERMISSIONS: AndroidPermissionsStatus = {
  usageAccess: false,
  accessibilityEnabled: false,
  hasOverlayPermission: false,
  isPaymentSafeReady: false,
  canBlockApps: false,
};

const INACTIVE_NATIVE_STATE: NativeBlockingState = {
  active: false,
  level: null,
  endTimestamp: 0,
  sessionId: null,
};

export const getAndroidPermissionsStatus = () =>
  call((m) => m.getAndroidPermissionsStatus(), NO_ANDROID_PERMISSIONS, AndroidNative, 'getAndroidPermissionsStatus');

export const openUsageAccessSettings = () =>
  call((m) => m.openUsageAccessSettings(), undefined, AndroidNative, 'openUsageAccessSettings');

export const openOverlaySettings = () =>
  call((m) => m.openOverlaySettings(), undefined, AndroidNative, 'openOverlaySettings');

export const openAccessibilitySettings = () =>
  call((m) => m.openAccessibilitySettings(), undefined, AndroidNative, 'openAccessibilitySettings');

export const getNativeBlockingState = () =>
  call((m) => m.getNativeBlockingState(), INACTIVE_NATIVE_STATE, AndroidNative, 'getNativeBlockingState');

/** Launchable apps with real icons and 7-day average usage, for the in-app picker. */
export const getInstalledAppsWithUsage = () =>
  call<AndroidInstalledApps>(
    (m) => m.getInstalledAppsWithUsage(),
    { mostUsed: [], allApps: [] },
    AndroidNative,
    'getInstalledAppsWithUsage'
  );

export async function getScreenTimeUsageDetails(
  range: ScreenTimeRange
): Promise<ScreenTimeUsageDetails> {
  const normalizedRange: ScreenTimeRange = range === '7d' ? '7d' : 'today';
  if (Platform.OS !== 'android' || !AndroidNative) {
    return {
      hasPermission: false,
      range: normalizedRange,
      totalDurationMs: 0,
      updatedAtMs: Date.now(),
      apps: [],
    };
  }
  return await AndroidNative.getScreenTimeUsageDetails(normalizedRange);
}

export const setAndroidBlocklist = (packageNames: string[]) =>
  call((m) => m.setAndroidBlocklist(packageNames), EMPTY_PICKER, AndroidNative, 'setAndroidBlocklist');

export const setAndroidAllowlist = (packageNames: string[]) =>
  call((m) => m.setAndroidAllowlist(packageNames), EMPTY_PICKER, AndroidNative, 'setAndroidAllowlist');

export const getAndroidBlocklist = () =>
  call<string[]>((m) => m.getAndroidBlocklist(), [], AndroidNative, 'getAndroidBlocklist');

export const getAndroidAllowlist = () =>
  call<string[]>((m) => m.getAndroidAllowlist(), [], AndroidNative, 'getAndroidAllowlist');

// iOS only: Android renders real icons from `getInstalledAppsWithUsage` instead.
const NativeAppTokenLabelView: ComponentType<AppTokenLabelViewProps> | null =
  Platform.OS === 'ios' && Native
    ? requireNativeViewManager<AppTokenLabelViewProps>('ScreenTimeBlocker', 'AppTokenLabelView')
    : null;

export function AppTokenLabelView({
  tokenIndex = 0,
  mode = 'blocklist',
  size = 40,
  showTitle = false,
  colorScheme,
  style,
}: AppTokenLabelViewProps) {
  const boxStyle = [{ width: size, height: showTitle ? size + 18 : size }, style];
  if (!NativeAppTokenLabelView) {
    return createElement(View, {
      style: [{ borderRadius: size * 0.22, backgroundColor: 'rgba(127,127,127,0.18)' }, ...boxStyle],
    });
  }
  return createElement(NativeAppTokenLabelView, { tokenIndex, mode, size, showTitle, colorScheme, style: boxStyle });
}

// iOS only: embeds the DeviceActivityReport SwiftUI host view. Null on Android / Web.
export const ScreenTimeReportView: ComponentType<ScreenTimeReportViewProps> | null =
  Platform.OS === 'ios' && Native
    ? requireNativeViewManager<ScreenTimeReportViewProps>('ScreenTimeBlocker', 'ScreenTimeReportView')
    : null;

export function playSystemAlertSound(): void {
  if (Platform.OS !== 'ios' || !Native?.playSystemAlertSound) return;
  try {
    Native.playSystemAlertSound();
  } catch {
    // Non-fatal fallback
  }
}
