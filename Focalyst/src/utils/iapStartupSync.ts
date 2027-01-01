import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  initConnection,
  endConnection,
  getAvailablePurchases,
  type Purchase,
} from 'expo-iap';
import { apiFetch } from '../services/apiClient';

export const LAST_IAP_SYNC_KEY = '@focalyst_last_iap_sync_at';

const MONTHLY_SKU = 'online.focalyst.monthly';
const YEARLY_SKU = 'online.focalyst.yearly';
const LIFETIME_SKU = 'online.focalyst.lifetime';

const EXPIRY_SOON_WINDOW_MS = 24 * 60 * 60 * 1000; // 24 hours
const PROVIDER_RESYNC_INTERVAL_MS = 12 * 60 * 60 * 1000; // 12 hours
const IN_MEMORY_RETRY_COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes

let isPaywallActive = false;
let isStartupSyncRunning = false;
let lastAttemptAtMs = 0;
let lastAttemptUserId: string | null = null;

/**
 * Guard so background/startup IAP checks never collide with or close the
 * store connection while PaywallScreen is mounted.
 */
export function setPaywallIapActive(active: boolean): void {
  isPaywallActive = active;
}

function mapSkuToPlan(productId?: string | null): 'pro_monthly' | 'pro_yearly' | 'lifetime' | null {
  const id = (productId || '').trim().toLowerCase();
  if (id === LIFETIME_SKU || id === 'pro-lifetime-base') return 'lifetime';
  if (id === YEARLY_SKU || id === 'pro-yearly-base') return 'pro_yearly';
  if (id === MONTHLY_SKU || id === 'pro-monthly-base') return 'pro_monthly';
  return null;
}

const PLAN_PRIORITY: Record<'pro_monthly' | 'pro_yearly' | 'lifetime', number> = {
  pro_monthly: 1,
  pro_yearly: 2,
  lifetime: 3,
};

export function pickBestFocalystPurchase(
  purchases: Purchase[]
): { purchase: Purchase; plan: 'pro_monthly' | 'pro_yearly' | 'lifetime'; purchaseToken: string | null } | null {
  let best: {
    purchase: Purchase;
    plan: 'pro_monthly' | 'pro_yearly' | 'lifetime';
    rank: number;
    txDate: number;
  } | null = null;

  for (const p of purchases) {
    const plan = mapSkuToPlan(p?.productId);
    if (!plan) continue;
    const rank = PLAN_PRIORITY[plan];
    const txDate = typeof p.transactionDate === 'number' ? p.transactionDate : 0;

    if (!best || rank > best.rank || (rank === best.rank && txDate > best.txDate)) {
      best = { purchase: p, plan, rank, txDate };
    }
  }

  if (!best) return null;
  const rawToken =
    best.purchase.purchaseToken ??
    (best.purchase as Purchase & { transactionId?: string | null }).transactionId ??
    null;
  const purchaseToken = typeof rawToken === 'string' && rawToken.trim() ? rawToken.trim() : null;

  return {
    purchase: best.purchase,
    plan: best.plan,
    purchaseToken,
  };
}

export interface StartupIapProfileSnapshot {
  id: string;
  plan: string | null | undefined;
  plan_expires_at: string | null | undefined;
  billing_provider?: string | null;
}

export interface StartupIapSyncResult {
  plan: string;
  plan_expires_at: string | null;
}

/**
 * Silently checks active Google Play / App Store purchases on launch or foreground
 * when a paid subscription is expired/near-expiry or hasn't synced in >12h,
 * self-healing missed renewal webhooks without blocking startup or showing alerts.
 */
export async function maybeSyncIapEntitlementOnStartup(
  profile: StartupIapProfileSnapshot
): Promise<StartupIapSyncResult | null> {
  if (Platform.OS !== 'android' && Platform.OS !== 'ios') return null;
  if (!profile?.id) return null;
  if (isPaywallActive || isStartupSyncRunning) return null;

  const normalizedPlan = (profile.plan || 'free').trim().toLowerCase();
  if (normalizedPlan === 'lifetime') return null;

  const now = Date.now();
  if (lastAttemptUserId === profile.id && now - lastAttemptAtMs < IN_MEMORY_RETRY_COOLDOWN_MS) {
    return null;
  }

  const isPaidPlanValue =
    normalizedPlan !== '' &&
    normalizedPlan !== 'free' &&
    normalizedPlan !== 'none' &&
    normalizedPlan !== 'expired' &&
    normalizedPlan !== 'cancelled' &&
    normalizedPlan !== 'canceled' &&
    normalizedPlan !== 'inactive';

  let needsNearOrPastExpiryHeal = false;
  if (isPaidPlanValue && profile.plan_expires_at) {
    const expiryMs = new Date(profile.plan_expires_at).getTime();
    if (Number.isFinite(expiryMs) && expiryMs <= now + EXPIRY_SOON_WINDOW_MS) {
      needsNearOrPastExpiryHeal = true;
    }
  }

  let needsPeriodicGooglePlaySync = false;
  if (!needsNearOrPastExpiryHeal && profile.billing_provider === 'google_play') {
    try {
      const rawLastSync = await AsyncStorage.getItem(LAST_IAP_SYNC_KEY);
      const lastSyncMs = rawLastSync ? Number(rawLastSync) : 0;
      if (!Number.isFinite(lastSyncMs) || now - lastSyncMs > PROVIDER_RESYNC_INTERVAL_MS) {
        needsPeriodicGooglePlaySync = true;
      }
    } catch {
      needsPeriodicGooglePlaySync = true;
    }
  }

  if (!needsNearOrPastExpiryHeal && !needsPeriodicGooglePlaySync) {
    return null;
  }

  isStartupSyncRunning = true;
  lastAttemptAtMs = now;
  lastAttemptUserId = profile.id;
  let didConnectHere = false;

  try {
    if (isPaywallActive) return null;
    await initConnection();
    didConnectHere = true;

    const purchases = await getAvailablePurchases();
    const best = pickBestFocalystPurchase(Array.isArray(purchases) ? purchases : []);

    if (!best) {
      await AsyncStorage.setItem(LAST_IAP_SYNC_KEY, String(Date.now())).catch(() => undefined);
      return null;
    }

    const fallbackExpiry =
      best.plan === 'lifetime'
        ? null
        : best.plan === 'pro_yearly'
          ? new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString()
          : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

    const response = await apiFetch<{
      ok?: boolean;
      plan?: string;
      plan_expires_at?: string | null;
      verified?: boolean;
    }>('/api/billing/iap-sync', {
      method: 'POST',
      body: JSON.stringify({
        plan: best.plan,
        plan_expires_at: fallbackExpiry,
        billing_provider: Platform.OS === 'android' ? 'google_play' : 'apple_iap',
        platform: Platform.OS,
        productId: best.purchase.productId,
        purchaseToken: best.purchaseToken,
      }),
    });

    await AsyncStorage.setItem(LAST_IAP_SYNC_KEY, String(Date.now())).catch(() => undefined);

    if (!response?.ok || !response.plan) {
      return null;
    }

    const returnedPlan = response.plan;
    const returnedExpiry = response.plan_expires_at ?? null;
    const prevExpiryMs = profile.plan_expires_at ? new Date(profile.plan_expires_at).getTime() : 0;
    const nextExpiryMs = returnedExpiry ? new Date(returnedExpiry).getTime() : 0;

    const planChanged = returnedPlan.trim().toLowerCase() !== normalizedPlan;
    const expiryAdvanced =
      returnedPlan === 'lifetime' ||
      (Number.isFinite(nextExpiryMs) && (!Number.isFinite(prevExpiryMs) || nextExpiryMs > prevExpiryMs));

    if (planChanged || expiryAdvanced) {
      return {
        plan: returnedPlan,
        plan_expires_at: returnedExpiry,
      };
    }

    return null;
  } catch {
    // Silent self-healing only: never interrupt startup or show UI alerts
    return null;
  } finally {
    if (didConnectHere && !isPaywallActive) {
      await endConnection().catch(() => undefined);
    }
    isStartupSyncRunning = false;
  }
}
