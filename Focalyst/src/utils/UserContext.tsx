import React, { createContext, useContext, useState, useEffect } from 'react';
import { AppState, AppStateStatus, DeviceEventEmitter, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase, getCoalescedSession } from './supabase';
import { queryCache } from './queryCache';
import { isProPlan } from './plan';
import {
  LAST_IAP_SYNC_KEY,
  maybeSyncIapEntitlementOnStartup,
} from './iapStartupSync';
import { BLOCKING_HISTORY_UPDATED } from '../services/blockingTelemetrySync';
import {
  clearWidgetsOnSignOut,
  refreshCountdownWidgetFromServer,
} from '../services/widgetSync';

export interface UserProfile {
  id: string;
  email: string | null;
  full_name: string | null;
  plan: string;
  plan_expires_at: string | null;
  billing_provider?: string | null;
  isPro: boolean;
  ai_message_count: number;
  last_message_date: string | null;
  onboarding_done: boolean;
  total_xp: number;
  current_level: number;
  current_title: string;
}

interface UserContextType {
  user: any | null;
  profile: UserProfile | null;
  loading: boolean;
  refreshProfile: () => Promise<UserProfile | null>;
  syncPlanFromRow: (plan: string | null | undefined, planExpiresAt?: string | null) => void;
  signOut: () => Promise<void>;
}

const PROFILE_FETCH_TIMEOUT_MS = 14000;
const PROFILE_RETRY_DELAY_MS = 1500;
const FOREGROUND_PRO_THROTTLE_MS = 60 * 1000;

const BOOT_USER_KEY = '@focalyst_boot_user_v1';

/**
 * AsyncStorage keys (or prefixes) holding one account's data, cleared on sign-out and account switch
 * so nothing of the previous user shows, or syncs, under the next one. Device preferences (theme,
 * language, blocking rules) and keys already scoped by user id are deliberately not listed.
 */
const USER_SCOPED_KEY_PREFIXES = [
  BOOT_USER_KEY,
  '@focalyst_snap:',
  '@focalyst_blocking_sessions_history_v1',
  // Unsynced blocking sessions would otherwise upload under the next account.
  '@focalyst_blocking_pending_sync_v1',
  // Queued offline writes belong to the account that made them.
  '@focalyst_offline_queue_v1',
  '@focalyst_pomodoro_session_v1',
  '@focalyst_widget_completed_task_ids',
  '@focalyst_calendar_events_widget_v1',
  LAST_IAP_SYNC_KEY,
];

const UserContext = createContext<UserContextType | undefined>(undefined);

export function UserProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<any | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);

  const userRef = React.useRef<any>(user);
  React.useEffect(() => {
    userRef.current = user;
  }, [user]);

  const profileRef = React.useRef<UserProfile | null>(profile);
  React.useEffect(() => {
    profileRef.current = profile;
  }, [profile]);

  const isFetchingProfileRef = React.useRef<string | null>(null);
  const lastFetchedProfileRef = React.useRef<{ userId: string; profile: UserProfile; lastFetchedAt: number } | null>(null);
  const lastForegroundRefreshRef = React.useRef<number>(0);

  // Helper to persist boot snapshot
  const persistBootSnapshot = React.useCallback(async (u: any, p: UserProfile | null) => {
    if (!u) return;
    try {
      await AsyncStorage.setItem(
        BOOT_USER_KEY,
        JSON.stringify({ user: u, profile: p, savedAt: Date.now() })
      );
    } catch (e) {
      console.warn('[UserContext] Failed to persist boot snapshot:', e);
    }
  }, []);

  const clearBootSnapshot = React.useCallback(async () => {
    try {
      await AsyncStorage.removeItem(BOOT_USER_KEY);
    } catch {}
  }, []);

  /** Boot snapshot, query cache and every per-user AsyncStorage key, so the next account starts clean. */
  const clearUserLocalData = React.useCallback(async () => {
    lastFetchedProfileRef.current = null;
    await clearBootSnapshot();
    await queryCache.clearAll();
    try {
      const keys = await AsyncStorage.getAllKeys();
      const userKeys = keys.filter((k) => USER_SCOPED_KEY_PREFIXES.some((p) => k.startsWith(p)));
      if (userKeys.length) await AsyncStorage.multiRemove(userKeys);
    } catch (e) {
      console.warn('[UserContext] Failed to clear user storage:', e);
    }
    // Screens holding the old account's distraction history reload it (now empty).
    DeviceEventEmitter.emit(BLOCKING_HISTORY_UPDATED);
  }, [clearBootSnapshot]);

  const fetchUserProfile = React.useCallback(async (
    userId: string,
    currentUser?: any,
    forceRefresh = false,
    retryAttempt = 0
  ): Promise<UserProfile | null> => {
    if (!userId) return null;
    const now = Date.now();
    if (
      !forceRefresh &&
      profileRef.current !== null &&
      lastFetchedProfileRef.current &&
      lastFetchedProfileRef.current.userId === userId &&
      lastFetchedProfileRef.current.profile &&
      (now - lastFetchedProfileRef.current.lastFetchedAt < 5 * 60 * 1000)
    ) {
      return lastFetchedProfileRef.current.profile;
    }
    if (isFetchingProfileRef.current === userId) return null;
    isFetchingProfileRef.current = userId;

    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    let shouldRetry = false;

    try {
      const queryPromise = supabase
        .from('users')
        .select('id, email, full_name, plan, plan_expires_at, billing_provider, ai_message_count, last_message_date, onboarding_done, total_xp, current_level, current_title')
        .eq('id', userId)
        .maybeSingle();

      const timeoutPromise = new Promise<{ data: null; error: { message: string } }>((resolve) => {
        timeoutId = setTimeout(
          () => resolve({ data: null, error: { message: `Profile fetch timed out after ${PROFILE_FETCH_TIMEOUT_MS}ms` } }),
          PROFILE_FETCH_TIMEOUT_MS
        );
      });

      const { data, error } = await Promise.race([queryPromise, timeoutPromise]);

      if (error) {
        console.error('[UserContext] Supabase profile fetch error:', error);
        shouldRetry = retryAttempt === 0;
      } else if (data) {
        // The user switched accounts while this request was in flight: drop it.
        if (userRef.current?.id && userRef.current.id !== userId) return null;
        const rawPlan = data.plan || 'free';
        const isPlanActive = isProPlan(rawPlan, data.plan_expires_at);
        const uProfile: UserProfile = {
          id: data.id,
          email: data.email || '',
          full_name: data.full_name,
          plan: rawPlan,
          plan_expires_at: data.plan_expires_at || null,
          billing_provider: data.billing_provider || null,
          isPro: isPlanActive,
          ai_message_count: data.ai_message_count || 0,
          last_message_date: data.last_message_date || null,
          onboarding_done: data.onboarding_done || false,
          total_xp: data.total_xp || 0,
          current_level: data.current_level || 1,
          current_title: data.current_title || 'Ignition',
        };
        lastFetchedProfileRef.current = { userId, profile: uProfile, lastFetchedAt: Date.now() };
        profileRef.current = uProfile;
        setProfile(uProfile);
        // Silently update boot snapshot
        const activeUser = currentUser || userRef.current;
        if (activeUser) {
          void persistBootSnapshot(activeUser, uProfile);
        }

        // Silent background IAP self-healing for expired/near-expiry or Google Play subscriptions
        void maybeSyncIapEntitlementOnStartup({
          id: uProfile.id,
          plan: uProfile.plan,
          plan_expires_at: uProfile.plan_expires_at,
          billing_provider: uProfile.billing_provider,
        }).then((healed) => {
          if (!healed || userRef.current?.id !== uProfile.id) return;
          const current = profileRef.current;
          if (!current || current.id !== uProfile.id) return;
          const healedProfile: UserProfile = {
            ...current,
            plan: healed.plan,
            plan_expires_at: healed.plan_expires_at,
            billing_provider:
              current.billing_provider ||
              (Platform.OS === 'android' ? 'google_play' : 'apple_iap'),
            isPro: isProPlan(healed.plan, healed.plan_expires_at),
          };
          profileRef.current = healedProfile;
          lastFetchedProfileRef.current = {
            userId: uProfile.id,
            profile: healedProfile,
            lastFetchedAt: Date.now(),
          };
          setProfile(healedProfile);
          const latestUser = userRef.current;
          if (latestUser) {
            void persistBootSnapshot(latestUser, healedProfile);
          }
        });

        return uProfile;
      } else {
        shouldRetry = retryAttempt === 0;
      }
    } catch (err) {
      console.error('[UserContext] Background profile fetch threw error:', err);
      shouldRetry = retryAttempt === 0;
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
      isFetchingProfileRef.current = null;
    }

    if (shouldRetry) {
      await new Promise((resolve) => setTimeout(resolve, PROFILE_RETRY_DELAY_MS));
      if (userRef.current?.id === userId) {
        return fetchUserProfile(userId, currentUser, true, retryAttempt + 1);
      }
    }
    return null;
  }, [persistBootSnapshot]);

  const syncPlanFromRow = React.useCallback((
    plan: string | null | undefined,
    planExpiresAt?: string | null
  ) => {
    const activeUser = userRef.current;
    if (!activeUser?.id) return;

    const rawPlan = plan || 'free';
    const nextExpiresAt = planExpiresAt ?? null;
    const nextIsPro = isProPlan(rawPlan, nextExpiresAt);
    const currentProfile = profileRef.current;

    if (!currentProfile || currentProfile.id !== activeUser.id) {
      void fetchUserProfile(activeUser.id, activeUser, true);
      return;
    }

    const updatedProfile: UserProfile = {
      ...currentProfile,
      plan: rawPlan,
      plan_expires_at: nextExpiresAt,
      isPro: nextIsPro,
    };
    profileRef.current = updatedProfile;
    lastFetchedProfileRef.current = {
      userId: activeUser.id,
      profile: updatedProfile,
      lastFetchedAt: Date.now(),
    };
    setProfile(updatedProfile);
    void persistBootSnapshot(activeUser, updatedProfile);
  }, [fetchUserProfile, persistBootSnapshot]);

  const refreshProfile = React.useCallback(async (): Promise<UserProfile | null> => {
    try {
      const { data } = await getCoalescedSession();
      const sessionUser = data?.session?.user;
      if (sessionUser) {
        return await fetchUserProfile(sessionUser.id, sessionUser, true);
      }
    } catch (e) {
      console.warn('[UserContext] refreshProfile error:', e);
    }
    return null;
  }, [fetchUserProfile]);

  useEffect(() => {
    let isMounted = true;

    // Hard fail-safe: Never allow the loading spinner to hang longer than 2.5 seconds
    const safetyTimer = setTimeout(() => {
      if (isMounted) setLoading(false);
    }, 2500);

    let signedInViaEventDuringInit = false;

    async function initAuth() {
      let hasCachedSession = false;

      // 1. Instant On-Device Auth Trust: Check disk snapshot first (<10ms)
      try {
        const rawBoot = await AsyncStorage.getItem(BOOT_USER_KEY);
        if (rawBoot && isMounted) {
          const parsed = JSON.parse(rawBoot);
          if (parsed?.user?.id) {
            hasCachedSession = true;
            // Synchronously assign refs so background session resolution never sees a stale null ref
            userRef.current = parsed.user;
            setUser(parsed.user);
            // Only trust a cached profile that belongs to the cached user.
            if (parsed.profile?.id === parsed.user.id) {
              const hydratedProfile: UserProfile = {
                ...parsed.profile,
                isPro: isProPlan(parsed.profile.plan, parsed.profile.plan_expires_at),
              };
              profileRef.current = hydratedProfile;
              setProfile(hydratedProfile);
            }
            setLoading(false);
            clearTimeout(safetyTimer);
            // Hydrate disk snapshots for this user immediately
            await queryCache.hydrateUserSnapshots(parsed.user.id);
          }
        }
      } catch (e) {
        console.warn('[UserContext] Boot snapshot hydration warning:', e);
      }

      // 2. Shared coalesced verification with Supabase (aligned with 12s resilientFetch refresh window)
      try {
        const sessionResult = await getCoalescedSession();

        if (!isMounted) return;
        const currentSession = sessionResult.session ?? sessionResult.data?.session ?? null;
        const sessionError = sessionResult.error;
        const isTransientOrTimedOut = sessionResult.timedOut || sessionResult.isTransientError;

        let verifiedUser = currentSession?.user ?? null;

        if (verifiedUser) {
          try {
            const { data: userData, error: userError } = await Promise.race([
              supabase.auth.getUser(),
              new Promise<{ data: { user: null }; error: any }>((resolve) =>
                setTimeout(() => resolve({ data: { user: null }, error: null }), 3000)
              ),
            ]);
            if (!userError && userData?.user) verifiedUser = userData.user;
          } catch (getUserErr) {
            console.warn('[UserContext] getUser() check warning:', getUserErr);
          }
        }

        if (!verifiedUser) {
          // Do not clobber a user that just signed in via onAuthStateChange while initAuth was in flight.
          if (signedInViaEventDuringInit) return;
          // NEVER wipe local cache or force sign-out on a slow refresh timeout or transient network outage!
          if (isTransientOrTimedOut || sessionError || currentSession) {
            if (isMounted) setLoading(false);
            return;
          }
          // Confirmed non-timed-out signed-out state (session === null and no transient/network error)
          if (hasCachedSession) {
            await clearUserLocalData();
          }
          userRef.current = null;
          profileRef.current = null;
          setUser(null);
          setProfile(null);
          setLoading(false);
          return;
        }

        userRef.current = verifiedUser;
        setUser(verifiedUser);
        setLoading(false);
        clearTimeout(safetyTimer);
        await queryCache.hydrateUserSnapshots(verifiedUser.id);
        void fetchUserProfile(verifiedUser.id, verifiedUser);
        void refreshCountdownWidgetFromServer(verifiedUser.id);
      } catch (e) {
        console.warn('[UserContext] Session init warning:', e);
      } finally {
        clearTimeout(safetyTimer);
        if (isMounted) setLoading(false);
      }
    }

    initAuth();

    // onAuthStateChange handles session updates and token refreshes automatically on resume.
    const handleAppStateChange = (nextAppState: AppStateStatus) => {
      if (nextAppState === 'active' && isMounted) {
        setLoading(false);
        const activeUser = userRef.current;
        if (activeUser?.id) {
          const now = Date.now();
          const isCurrentlyPro = Boolean(profileRef.current?.isPro);
          if (!isCurrentlyPro || now - lastForegroundRefreshRef.current >= FOREGROUND_PRO_THROTTLE_MS) {
            lastForegroundRefreshRef.current = now;
            void fetchUserProfile(activeUser.id, activeUser, true);
          }
        }
      }
    };

    const appStateSubscription = AppState.addEventListener('change', handleAppStateChange);

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(async (event, nextSession) => {
      if (!isMounted) return;
      setLoading(false);

      if (event === 'SIGNED_OUT') {
        await clearWidgetsOnSignOut();
        // Explicit sign out: wipe boot snapshot, cache, per-user storage and state
        await clearUserLocalData();
        userRef.current = null;
        profileRef.current = null;
        setUser(null);
        setProfile(null);
      } else if (nextSession?.user) {
        signedInViaEventDuringInit = true;
        // Switching accounts (or signing in after someone else): drop everything of the previous user.
        const previousUserId = userRef.current?.id ?? profileRef.current?.id;
        const switched = !!previousUserId && previousUserId !== nextSession.user.id;
        if (switched) await clearUserLocalData();

        const isFreshSignIn = event === 'SIGNED_IN';
        const shouldForceRefresh =
          isFreshSignIn || event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED';

        userRef.current = nextSession.user;
        setUser(nextSession.user);
        // Never pair the new user with another account's profile, and never preserve a stale free snapshot on fresh sign-in.
        const keptProfile =
          !isFreshSignIn && profileRef.current?.id === nextSession.user.id
            ? profileRef.current
            : null;
        if (isFreshSignIn) {
          lastFetchedProfileRef.current = null;
        }
        if (!keptProfile) {
          profileRef.current = null;
          setProfile(null);
        }
        void persistBootSnapshot(nextSession.user, keptProfile);
        await queryCache.hydrateUserSnapshots(nextSession.user.id);
        void fetchUserProfile(nextSession.user.id, nextSession.user, shouldForceRefresh);
        if (isFreshSignIn) {
          void refreshCountdownWidgetFromServer(nextSession.user.id, true);
        }
      }
    });

    return () => {
      isMounted = false;
      clearTimeout(safetyTimer);
      appStateSubscription.remove();
      subscription.unsubscribe();
    };
  }, []);

  const signOut = React.useCallback(async () => {
    try {
      await clearUserLocalData();
      await supabase.auth.signOut();
    } catch (err) {
      console.warn('[UserContext] Error during signOut:', err);
    } finally {
      await clearUserLocalData();
      userRef.current = null;
      profileRef.current = null;
      setUser(null);
      setProfile(null);
    }
  }, [clearUserLocalData]);

  return (
    <UserContext.Provider value={{ user, profile, loading, refreshProfile, syncPlanFromRow, signOut }}>
      {children}
    </UserContext.Provider>
  );
}

export function useUser() {
  const context = useContext(UserContext);
  if (context === undefined) {
    throw new Error('useUser must be used within a UserProvider');
  }
  return context;
}
