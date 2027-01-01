import React, { useState, useEffect } from 'react';
import {
  StyleSheet,
  Text,
  View,
  ScrollView,
  TouchableOpacity,
  Platform,
  Alert,
  ActivityIndicator,
  Linking,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { supabase } from '../src/utils/supabase';
import { apiFetch } from '../src/services/apiClient';
import { useUser } from '../src/utils/UserContext';
import { isProPlan } from '../src/utils/plan';
import {
  LAST_IAP_SYNC_KEY,
  pickBestFocalystPurchase,
  setPaywallIapActive,
} from '../src/utils/iapStartupSync';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useColumnStyle } from '../src/layout/adaptive';
import {
  initConnection,
  endConnection,
  requestPurchase,
  getAvailablePurchases,
  purchaseUpdatedListener,
  purchaseErrorListener,
  finishTransaction,
  fetchProducts,
  type ProductOrSubscription,
  type Purchase,
} from 'expo-iap';

// ─── Constants ─────────────────────────────────────────────────────────────────
const BRAND_BLUE = '#2563eb';
const DARK_SLATE = '#0b0f19';
const LIGHT_BG = '#ffffff';
const GREY_PILL_BG = '#f1f5f9';
const CARD_GREY_BG = '#f8fafc';
const TEXT_MUTED = '#64748b';
const TEXT_DARK = '#0b0f19';

const PRO_FEATURES = [
  'Unlimited habit tracking',
  'Custom pomodoro timer',
  'Unlimited day countdown',
  'Unlimited AI chat',
  'AI productivity score',
  'Weekly + monthly insights',
  'Unlimited notes',
  'Priority support',
];

const LIFETIME_FEATURES = [
  'All Future Feature Updates',
  'Priority Support Channel',
];

const MONTHLY_SKU = 'online.focalyst.monthly';
const YEARLY_SKU = 'online.focalyst.yearly';
const LIFETIME_SKU = 'online.focalyst.lifetime';

interface StorePriceInfo {
  formattedPrice: string;
  numericPrice: number;
  currencyCode: string;
}

type RawPricingPhase = {
  formattedPrice?: string | null;
  priceAmountMicros?: string | number | null;
  priceCurrencyCode?: string | null;
  recurrenceMode?: number | null;
};

type RawSubscriptionOffer = {
  pricingPhases?: { pricingPhaseList?: RawPricingPhase[] | null } | null;
  pricingPhasesAndroid?: { pricingPhaseList?: RawPricingPhase[] | null } | null;
};

type RawOneTimeOffer = {
  formattedPrice?: string | null;
  priceAmountMicros?: string | number | null;
  priceCurrencyCode?: string | null;
};

function pickPaidPricingPhase(phases: RawPricingPhase[] | null | undefined): RawPricingPhase | undefined {
  if (!Array.isArray(phases) || phases.length === 0) return undefined;
  const paidPhases = phases.filter((phase) => Number(phase.priceAmountMicros) > 0);
  if (paidPhases.length === 0) return undefined;
  // Prefer the infinite recurring base phase (recurrenceMode === 1) over introductory phases
  return paidPhases.find((phase) => phase.recurrenceMode === 1) ?? paidPhases[paidPhases.length - 1];
}

function extractStorePrice(product?: ProductOrSubscription): StorePriceInfo | null {
  if (!product) return null;

  const raw = product as ProductOrSubscription & {
    localizedPrice?: string | null;
    subscriptionOfferDetailsAndroid?: RawSubscriptionOffer[] | null;
    subscriptionOfferDetails?: RawSubscriptionOffer[] | null;
    oneTimePurchaseOfferDetailsAndroid?: RawOneTimeOffer[] | null;
    oneTimePurchaseOfferDetails?: RawOneTimeOffer | RawOneTimeOffer[] | null;
  };

  // 1. Android Subscriptions (Google Play Billing v5+)
  const androidSubOffers: RawSubscriptionOffer[] = [
    ...(raw.subscriptionOfferDetailsAndroid ?? []),
    ...(raw.subscriptionOfferDetails ?? []),
    ...(raw.subscriptionOffers ?? []),
  ];
  for (const offer of androidSubOffers) {
    const phase =
      pickPaidPricingPhase(offer.pricingPhases?.pricingPhaseList) ??
      pickPaidPricingPhase(offer.pricingPhasesAndroid?.pricingPhaseList);
    if (phase?.formattedPrice && phase.priceCurrencyCode) {
      const numericPrice = Number(phase.priceAmountMicros) / 1_000_000;
      if (Number.isFinite(numericPrice) && numericPrice > 0) {
        return {
          formattedPrice: phase.formattedPrice,
          numericPrice,
          currencyCode: phase.priceCurrencyCode,
        };
      }
    }
  }

  // 2. Android One-Time / Lifetime
  const rawOneTime = raw.oneTimePurchaseOfferDetailsAndroid ?? raw.oneTimePurchaseOfferDetails;
  const oneTimeOffers = Array.isArray(rawOneTime) ? rawOneTime : rawOneTime ? [rawOneTime] : [];
  const oneTimeOffer =
    oneTimeOffers.find((offer) => Number(offer.priceAmountMicros) > 0) ?? oneTimeOffers[0];
  if (oneTimeOffer?.formattedPrice && oneTimeOffer.priceCurrencyCode) {
    const numericPrice = Number(oneTimeOffer.priceAmountMicros) / 1_000_000;
    if (Number.isFinite(numericPrice) && numericPrice > 0) {
      return {
        formattedPrice: oneTimeOffer.formattedPrice,
        numericPrice,
        currencyCode: oneTimeOffer.priceCurrencyCode,
      };
    }
  }

  // 3. iOS / Standard expo-iap fields
  const formattedPrice = raw.displayPrice || raw.localizedPrice || '';
  const numericPrice = raw.price != null ? Number(raw.price) : NaN;
  const currencyCode = raw.currency || '';
  if (formattedPrice) {
    return {
      formattedPrice,
      numericPrice: Number.isFinite(numericPrice) ? numericPrice : 0,
      currencyCode,
    };
  }

  return null;
}

function getProductIdentifier(product: ProductOrSubscription): string {
  const raw = product as ProductOrSubscription & { productId?: string | null };
  return (raw.id || raw.productId || '').trim();
}

function mergeStoreProducts(
  prev: ProductOrSubscription[],
  incoming: ProductOrSubscription[]
): ProductOrSubscription[] {
  const map = new Map<string, ProductOrSubscription>();
  for (const item of prev) {
    const key = getProductIdentifier(item).toLowerCase();
    if (key) map.set(key, item);
  }
  for (const item of incoming) {
    const key = getProductIdentifier(item).toLowerCase();
    if (key) map.set(key, item);
  }
  return Array.from(map.values());
}

function findStoreProduct(
  products: ProductOrSubscription[],
  sku: string
): ProductOrSubscription | undefined {
  const target = sku.toLowerCase();
  return (
    products.find((p) => getProductIdentifier(p).toLowerCase() === target) ??
    products.find((p) => getProductIdentifier(p).toLowerCase().includes(target))
  );
}

function isIndiaRegion(): boolean {
  try {
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (timeZone === 'Asia/Kolkata' || timeZone === 'Asia/Calcutta') {
      return true;
    }
  } catch {
    // Ignore Intl errors
  }
  try {
    const numLocale = Intl.NumberFormat().resolvedOptions().locale ?? '';
    const dateLocale = Intl.DateTimeFormat().resolvedOptions().locale ?? '';
    const regionRegex = /[-_]IN(?:$|[-_])/i;
    if (regionRegex.test(numLocale) || regionRegex.test(dateLocale)) {
      return true;
    }
  } catch {
    // Ignore Intl errors
  }
  return false;
}

function formatMonthlyEquivalent(yearlyPrice: StorePriceInfo, indiaFallback: boolean): string {
  if (!yearlyPrice.currencyCode || !Number.isFinite(yearlyPrice.numericPrice) || yearlyPrice.numericPrice <= 0) {
    return indiaFallback ? '₹83' : '$3.33';
  }
  try {
    if (yearlyPrice.currencyCode.toUpperCase() === 'INR') {
      return new Intl.NumberFormat('en-IN', {
        style: 'currency',
        currency: 'INR',
        maximumFractionDigits: 0,
      }).format(yearlyPrice.numericPrice / 12);
    }
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: yearlyPrice.currencyCode,
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    }).format(yearlyPrice.numericPrice / 12);
  } catch {
    return indiaFallback ? '₹83' : '$3.33';
  }
}

export default function PaywallScreen() {
  const router = useRouter();
  const { user: authUser, refreshProfile } = useUser();
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'yearly'>('yearly');
  const insets = useSafeAreaInsets();
  // Wide displays: one centred column, so price, button and legal stay together in one block.
  const column = useColumnStyle();

  const [isOnboarding, setIsOnboarding] = useState(false);
  const [isPurchasing, setIsPurchasing] = useState(false);
  const [isStartTrialLoading, setIsStartTrialLoading] = useState(false);
  const [isAnnualLoading, setIsAnnualLoading] = useState(false);
  const [isLifetimeLoading, setIsLifetimeLoading] = useState(false);
  const [isRestoreLoading, setIsRestoreLoading] = useState(false);
  const [storeProducts, setStoreProducts] = useState<ProductOrSubscription[]>([]);

  const indiaRegion = isIndiaRegion();
  const fallbackMonthly: StorePriceInfo = indiaRegion
    ? { formattedPrice: '₹99', numericPrice: 99, currencyCode: 'INR' }
    : { formattedPrice: '$4.99', numericPrice: 4.99, currencyCode: 'USD' };
  const fallbackYearly: StorePriceInfo = indiaRegion
    ? { formattedPrice: '₹999', numericPrice: 999, currencyCode: 'INR' }
    : { formattedPrice: '$39.99', numericPrice: 39.99, currencyCode: 'USD' };
  const fallbackLifetime: StorePriceInfo = indiaRegion
    ? { formattedPrice: '₹2,999', numericPrice: 2999, currencyCode: 'INR' }
    : { formattedPrice: '$99.99', numericPrice: 99.99, currencyCode: 'USD' };

  const monthlyPrice = extractStorePrice(findStoreProduct(storeProducts, MONTHLY_SKU)) ?? fallbackMonthly;
  const yearlyPrice = extractStorePrice(findStoreProduct(storeProducts, YEARLY_SKU)) ?? fallbackYearly;
  const lifetimePrice = extractStorePrice(findStoreProduct(storeProducts, LIFETIME_SKU)) ?? fallbackLifetime;

  const yearlyMonthlyEquivalent = formatMonthlyEquivalent(yearlyPrice, indiaRegion);

  const routeToFreeDashboard = () => {
    if (isOnboarding) {
      router.replace('/onboarding/name' as any);
    } else {
      router.back();
    }
  };

  useEffect(() => {
    async function checkProAndOnboarding() {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (user) {
          const { data: profile } = await supabase
            .from('users')
            .select('plan, plan_expires_at, onboarding_done')
            .eq('id', user.id)
            .single();

          if (profile) {
            const isPaid = isProPlan(profile.plan, profile.plan_expires_at);
            if (isPaid && !profile.onboarding_done) {
              // Onboarding gate only: a Pro account skips the paywall. Opened from Profile's
              // Manage Plan it must stay on the plans list.
              router.replace('/(tabs)/plan' as any);
              return;
            }
            if (!profile.onboarding_done) {
              setIsOnboarding(true);
            }
          }
        }
      } catch (e) {
        console.warn('Error checking pro and onboarding status in paywall:', e);
      }
    }
    checkProAndOnboarding();
  }, [router]);

  useEffect(() => {
    let purchaseUpdateSub: { remove: () => void } | undefined;
    let purchaseErrorSub: { remove: () => void } | undefined;
    setPaywallIapActive(true);

    const initializeIap = async () => {
      try {
        await initConnection();

        // Account for delayed product fetching in Sandbox mode by pre-fetching/warming the store cache
        try {

          const iapSkus = [MONTHLY_SKU, YEARLY_SKU, LIFETIME_SKU];
          const fetchedProducts = await fetchProducts({
            skus: iapSkus,
            type: 'all',
          });
          if (fetchedProducts?.length) {
            setStoreProducts((prev) => mergeStoreProducts(prev, fetchedProducts));
          }
        } catch (fetchError) {
          console.warn('Initial sandbox product fetch failed. Retrying in 1.5s...', fetchError);
          // Wait 1.5 seconds and retry fetching to handle sandbox delays gracefully
          await new Promise((resolve) => setTimeout(resolve, 1500));
          try {
            const iapSkus = [MONTHLY_SKU, YEARLY_SKU, LIFETIME_SKU];
            const fetchedProducts = await fetchProducts({
              skus: iapSkus,
              type: 'all',
            });
            if (fetchedProducts?.length) {
              setStoreProducts((prev) => mergeStoreProducts(prev, fetchedProducts));
            }

          } catch (retryError) {
            console.warn('Failed to cache products on retry:', retryError);
          }
        }

        purchaseUpdateSub = purchaseUpdatedListener(async (purchase: Purchase) => {
          try {
            await finishTransaction({ purchase, isConsumable: false });

            // Determine the plan from the purchased product SKU
            let newPlan = 'pro_monthly';
            if (purchase.productId === YEARLY_SKU || purchase.productId === 'pro-yearly-base') newPlan = 'pro_yearly';
            else if (purchase.productId === LIFETIME_SKU || purchase.productId === 'pro-lifetime-base') newPlan = 'lifetime';

            // Update the user's plan in Supabase
            const { data: { user } } = await supabase.auth.getUser();
            if (user) {
              const planExpiry = newPlan === 'lifetime' ? null
                : newPlan === 'pro_yearly'
                  ? new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString()
                  : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

              const purchaseToken =
                purchase.purchaseToken ??
                (purchase as Purchase & { transactionId?: string | null }).transactionId ??
                null;
              const billingProvider = Platform.OS === 'android' ? 'google_play' : 'apple_iap';

              await apiFetch('/api/billing/iap-sync', {
                method: 'POST',
                body: JSON.stringify({
                  plan: newPlan,
                  plan_expires_at: planExpiry,
                  billing_provider: billingProvider,
                  platform: Platform.OS,
                  productId: purchase.productId,
                  purchaseToken,
                }),
              });

              await AsyncStorage.setItem(LAST_IAP_SYNC_KEY, String(Date.now())).catch(() => undefined);

              // Refresh global context so all screens see authoritative Pro status immediately
              await refreshProfile();
            }

            Alert.alert('Purchase successful', 'Your Pro access is now active.');
          } catch (error) {
            console.warn('Failed to finish transaction:', error);
          } finally {
            setIsPurchasing(false);
            setIsStartTrialLoading(false);
            setIsAnnualLoading(false);
            setIsLifetimeLoading(false);
          }
        });
        purchaseErrorSub = purchaseErrorListener((error) => {
          console.warn('Purchase flow error:', error);
          Alert.alert(
            "Transaction Notice",
            error?.message || "Unable to complete purchase in the current environment."
          );
          setIsPurchasing(false);
          setIsStartTrialLoading(false);
          setIsAnnualLoading(false);
          setIsLifetimeLoading(false);
        });
      } catch (error) {
        console.warn('IAP initialization error:', error);
      }
    };

    initializeIap();

    return () => {
      setPaywallIapActive(false);
      purchaseUpdateSub?.remove();
      purchaseErrorSub?.remove();
      endConnection().catch(() => undefined);
    };
  }, []);

  const handlePurchase = async (sku: string, source: 'trial' | 'annual' | 'lifetime') => {
    if (isPurchasing) return;
    setIsPurchasing(true);

    if (source === 'trial') {
      setIsStartTrialLoading(true);
    } else if (source === 'annual') {
      setIsAnnualLoading(true);
    } else {
      setIsLifetimeLoading(true);
    }

    try {
      let currentUserId: string | undefined = authUser?.id;
      if (!currentUserId) {
        try {
          const { data } = await supabase.auth.getUser();
          currentUserId = data.user?.id;
        } catch {}
      }
      const isUuid =
        typeof currentUserId === 'string' &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(currentUserId);
      const obfuscatedAccountFields = currentUserId ? { obfuscatedAccountId: currentUserId } : {};

      let googleRequest: any;
      if (sku === LIFETIME_SKU) {
        googleRequest = {
          productId: 'online.focalyst.lifetime',
          purchaseOptionId: 'pro-lifetime-base',
          skus: ['online.focalyst.lifetime'],
          ...obfuscatedAccountFields,
        };
      } else if (sku === YEARLY_SKU) {
        googleRequest = {
          productId: 'online.focalyst.yearly',
          basePlanId: 'pro-yearly-base',
          skus: ['online.focalyst.yearly'],
          ...obfuscatedAccountFields,
        };
      } else {
        googleRequest = {
          productId: 'online.focalyst.monthly',
          basePlanId: 'pro-monthly-base',
          skus: ['online.focalyst.monthly'],
          ...obfuscatedAccountFields,
        };
      }

      await requestPurchase({
        request: {
          apple: {
            sku,
            ...(isUuid ? { appAccountToken: currentUserId } : {}),
          },
          google: googleRequest,
        },
        type: sku === LIFETIME_SKU ? 'in-app' : 'subs',
      });
    } catch (error: any) {
      console.warn('Purchase flow trigger error:', error);
      Alert.alert(
        "Transaction Notice",
        error?.message || "Unable to complete purchase in the current environment."
      );
      setIsPurchasing(false);
      setIsStartTrialLoading(false);
      setIsAnnualLoading(false);
      setIsLifetimeLoading(false);
    }
  };

  const handleRestore = async () => {
    setIsRestoreLoading(true);
    try {
      let storeFound = false;
      try {
        const purchases = await getAvailablePurchases();
        const bestMatch = pickBestFocalystPurchase(Array.isArray(purchases) ? purchases : []);

        if (bestMatch) {
          const { data: { user } } = await supabase.auth.getUser();
          if (user) {
            const restoredPlan = bestMatch.plan;
            const planExpiry = restoredPlan === 'lifetime' ? null
              : restoredPlan === 'pro_yearly'
                ? new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString()
                : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

            const billingProvider = Platform.OS === 'android' ? 'google_play' : 'apple_iap';
            const syncRes = await apiFetch<{
              ok?: boolean;
              plan?: string;
              plan_expires_at?: string | null;
            }>('/api/billing/iap-sync', {
              method: 'POST',
              body: JSON.stringify({
                plan: restoredPlan,
                plan_expires_at: planExpiry,
                billing_provider: billingProvider,
                platform: Platform.OS,
                productId: bestMatch.purchase.productId,
                purchaseToken: bestMatch.purchaseToken,
              }),
            });

            await AsyncStorage.setItem(LAST_IAP_SYNC_KEY, String(Date.now())).catch(() => undefined);
            storeFound = isProPlan(syncRes?.plan ?? restoredPlan, syncRes?.plan_expires_at ?? planExpiry);

            await refreshProfile();
          }
        }
      } catch (storeError) {
        console.warn('Store restore error:', storeError);
      }

      // If the store finds nothing, call our server
      if (!storeFound) {
        try {
          const { data } = await supabase.auth.getSession();
          if (data.session?.access_token) {
            await fetch('https://focalyst.online/api/billing/sync-me', {
              method: 'POST',
              headers: { Authorization: `Bearer ${data.session.access_token}` },
            });
          }
        } catch (serverErr) {
          console.warn('sync-me call error:', serverErr);
        }
      }

      // Reload the profile
      const updatedProfile = await refreshProfile();
      const isPaid = !!updatedProfile?.isPro;

      if (isPaid || storeFound) {
        Alert.alert(
          'Focalyst Pro is active',
          'Your purchase is restored.',
          [{ text: 'OK', onPress: () => router.back() }]
        );
      } else {
        const isIOS = Platform.OS === 'ios';
        Alert.alert(
          'No purchases found',
          isIOS
            ? 'We could not find a purchase for this Apple ID or Focalyst account. If you bought Pro on the website, sign in with the same account you used there.'
            : 'We could not find a purchase for this Google Play account or Focalyst account. If you bought Pro on the website, sign in with the same account you used there.'
        );
      }
    } catch (error: any) {
      Alert.alert(
        'Restore Failed',
        'There was an issue connecting to the store. Please try again.'
      );
    } finally {
      setIsRestoreLoading(false);
    }
  };

  return (
    <View style={styles.mainContainer}>
      <StatusBar style="dark" />
      
      {/* Scrollable Area */}
      <ScrollView 
        style={[styles.scrollContainer, { paddingLeft: insets.left, paddingRight: insets.right }]}
        contentContainerStyle={[styles.scrollContent, column]}
        showsVerticalScrollIndicator={false}
      >
        <View>
          {/* Header container wrapped with safe area padding */}
          <View style={{ paddingTop: insets.top + 10 }}>
            {/* Header Row */}
            <View style={styles.headerRow}>
              <Text style={styles.headerBrand}>Focalyst</Text>
              <TouchableOpacity 
                onPress={() => {
                  routeToFreeDashboard();
                }} 
                style={styles.closeButton}
                activeOpacity={0.7}
                hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
              >
                <Ionicons name="close" size={24} color={TEXT_DARK} />
              </TouchableOpacity>
            </View>
          </View>

          {/* Hero Section */}
          <View style={styles.heroSection}>
            <Text style={styles.heroTitle}>
              Unlock your full{'\n'}
              <Text style={styles.heroHighlight}>productivity.</Text>
            </Text>
            <Text style={styles.heroSubtitle}>
              Join 10,000+ high-achievers using Focalyst to reclaim 2 hours of their day.
            </Text>
          </View>

          {/* Toggle Billing Cycle */}
          <View style={styles.toggleContainer}>
            <View style={styles.togglePill}>
              {/* Monthly Segment */}
              <TouchableOpacity
                style={[
                  styles.toggleSegment,
                  billingCycle === 'monthly' && styles.toggleSegmentActive,
                ]}
                onPress={() => setBillingCycle('monthly')}
                activeOpacity={0.9}
              >
                <Text
                  style={[
                    styles.toggleText,
                    billingCycle === 'monthly' && styles.toggleTextActive,
                  ]}
                >
                  MONTHLY
                </Text>
              </TouchableOpacity>

              {/* Yearly Segment */}
              <TouchableOpacity
                style={[
                  styles.toggleSegment,
                  billingCycle === 'yearly' && styles.toggleSegmentActive,
                ]}
                onPress={() => setBillingCycle('yearly')}
                activeOpacity={0.9}
              >
                <View style={styles.yearlySegmentContent}>
                  <Text
                    style={[
                      styles.toggleText,
                      billingCycle === 'yearly' && styles.toggleTextActive,
                    ]}
                  >
                    YEARLY
                  </Text>
                  <View style={styles.discountBadge}>
                    <Text style={styles.discountBadgeText}>2 MONTHS FREE</Text>
                  </View>
                </View>
              </TouchableOpacity>
            </View>
          </View>

          {/* Pricing Cards Container */}
          <View style={styles.cardsContainer}>
            
            {/* Pro subscription Card */}
            <View style={styles.proCard}>
              {/* PRO badge overlapping border */}
              <View style={styles.proBadge}>
                <Text style={styles.proBadgeText}>PRO</Text>
              </View>

              <Text style={styles.cardTitle}>
                {billingCycle === 'yearly' ? 'Pro Annual' : 'Pro Monthly'}
              </Text>
              <Text style={styles.cardSubtitle}>
                Everything in basic, plus elite tools.
              </Text>

              {/* Price */}
              <View style={styles.priceRow}>
                <Text style={styles.priceNumber}>
                  {billingCycle === 'yearly' ? yearlyPrice.formattedPrice : monthlyPrice.formattedPrice}
                </Text>
                <Text style={styles.pricePeriod}>
                  {billingCycle === 'yearly' ? '/ year' : '/ month'}
                </Text>
              </View>

              <Text style={styles.billedText}>
                {billingCycle === 'yearly' 
                  ? `Equivalent to ${yearlyMonthlyEquivalent}/month`
                  : 'Billed monthly'
                }
              </Text>

              <View style={styles.divider} />

              {/* Features List */}
              <View style={styles.featuresList}>
                {PRO_FEATURES.map((feature, idx) => (
                  <View key={idx} style={styles.featureItem}>
                    <Ionicons name="checkmark-circle" size={20} color={BRAND_BLUE} style={styles.featureIcon} />
                    <Text style={styles.featureText}>{feature}</Text>
                  </View>
                ))}
              </View>
            </View>

            {/* Lifetime Access Card */}
            <TouchableOpacity 
              style={styles.lifetimeCard}
              activeOpacity={0.9}
              onPress={() => handlePurchase(LIFETIME_SKU, 'lifetime')}
              disabled={isPurchasing || isRestoreLoading}
            >
              <View style={styles.lifetimeHeader}>
                <View style={styles.lifetimeTextContainer}>
                  <Text style={styles.lifetimeTitle}>Lifetime Access</Text>
                  <Text style={styles.lifetimeSubtitle}>Pay once, own the focus forever.</Text>
                </View>
                
                {/* Price */}
                <View style={styles.lifetimePriceContainer}>
                  {isLifetimeLoading ? (
                    <ActivityIndicator size="small" color={BRAND_BLUE} />
                  ) : (
                    <Text style={styles.lifetimePriceNumber}>{lifetimePrice.formattedPrice}</Text>
                  )}
                </View>
              </View>

              <View style={styles.divider} />

              {/* Features List */}
              <View style={styles.featuresList}>
                {LIFETIME_FEATURES.map((feature, idx) => (
                  <View key={idx} style={styles.featureItem}>
                    <Ionicons name="checkmark-circle" size={20} color={BRAND_BLUE} style={styles.featureIcon} />
                    <Text style={styles.featureText}>{feature}</Text>
                  </View>
                ))}
              </View>
            </TouchableOpacity>

            {/* Centered Restore Purchase Button */}
            <TouchableOpacity 
              style={[styles.restoreButton, (isPurchasing || isRestoreLoading) && { opacity: 0.5 }]}
              activeOpacity={0.7}
              disabled={isPurchasing || isRestoreLoading}
              onPress={handleRestore}
              hitSlop={{ top: 15, bottom: 15, left: 15, right: 15 }}
              accessibilityLabel="Restore Purchase"
              accessibilityRole="button"
            >
              {isRestoreLoading ? (
                <ActivityIndicator size="small" color="#64748b" />
              ) : (
                <Text style={styles.restoreText}>Restore Purchase</Text>
              )}
            </TouchableOpacity>

          </View>

          {/* Bottom margin spacer under cards so it scrolls fully past sticky footer */}
          <View style={{ height: 16 }} />
        </View>
      </ScrollView>

      {/* Sticky Bottom Dark Footer */}
      <View style={[styles.footerContainer, { paddingLeft: 20 + insets.left, paddingRight: 20 + insets.right }]}>
        <View style={column}>
        {/* Dynamic Disclaimer Text */}
        <Text style={styles.disclaimerText}>
          {billingCycle === 'yearly' ? (
            <>
              7 days free trial, then <Text style={styles.boldPrice}>{yearlyPrice.formattedPrice}</Text>/year
            </>
          ) : (
            <>
              7 days free trial, then <Text style={styles.boldPrice}>{monthlyPrice.formattedPrice}</Text>/month
            </>
          )}
        </Text>
        <Text style={styles.subDisclaimerText}>
          No payments today! Cancel anytime.
        </Text>

        {/* CTA Button */}
        <TouchableOpacity 
          style={styles.ctaButton}
          activeOpacity={0.85}
          onPress={() => handlePurchase(billingCycle === 'yearly' ? YEARLY_SKU : MONTHLY_SKU, 'trial')}
          disabled={isPurchasing || isRestoreLoading}
        >
          {isPurchasing && isStartTrialLoading ? (
            <ActivityIndicator size="small" color="#ffffff" />
          ) : (
            <>
              <Ionicons name="star" size={16} color="#ffffff" style={styles.ctaIcon} />
              <Text style={styles.ctaText}>
                {isStartTrialLoading ? 'PROCESSING...' : 'START FREE TRIAL'}
              </Text>
            </>
          )}
        </TouchableOpacity>

        {/* Sub-links */}
        <View style={styles.subLinksRow}>
          <TouchableOpacity 
            activeOpacity={0.7}
            onPress={() => handlePurchase(billingCycle === 'yearly' ? MONTHLY_SKU : YEARLY_SKU, 'annual')}
            disabled={isPurchasing || isRestoreLoading}
          >
            {isPurchasing && isAnnualLoading ? (
              <ActivityIndicator size="small" color="#64748b" />
            ) : (
              <Text style={styles.subLinkText}>
                {isAnnualLoading 
                  ? (billingCycle === 'yearly' ? 'PROCESSING MONTHLY...' : 'PROCESSING ANNUAL...') 
                  : (billingCycle === 'yearly' ? 'PROCEED WITH MONTHLY' : 'PROCEED WITH ANNUAL')
                }
              </Text>
            )}
          </TouchableOpacity>
          
          <TouchableOpacity 
            activeOpacity={0.7}
            onPress={routeToFreeDashboard}
            disabled={isPurchasing || isRestoreLoading}
          >
            <Text style={styles.subLinkText}>PROCEED WITH BASIC</Text>
          </TouchableOpacity>
        </View>

        {/* Compliance Links */}
        <View style={styles.complianceLinksRow}>
          <TouchableOpacity onPress={() => Linking.openURL('https://focalyst.online/terms')}>
            <Text style={styles.complianceText}>Terms of Service</Text>
          </TouchableOpacity>
          <Text style={styles.complianceText}> • </Text>
          <TouchableOpacity onPress={() => Linking.openURL('https://focalyst.online/privacy')}>
            <Text style={styles.complianceText}>Privacy Policy</Text>
          </TouchableOpacity>
        </View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  mainContainer: {
    flex: 1,
    backgroundColor: LIGHT_BG,
  },
  scrollContainer: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingBottom: 260, // Space to scroll past the fixed footer
  },
  
  // Header
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 16,
  },
  headerBrand: {
    fontSize: 20,
    fontWeight: '800',
    color: TEXT_DARK,
    letterSpacing: -0.5,
  },
  closeButton: {
    padding: 4,
  },

  // Hero
  heroSection: {
    marginTop: 16,
    marginBottom: 24,
  },
  heroTitle: {
    fontSize: 32,
    fontWeight: '800',
    color: TEXT_DARK,
    lineHeight: 38,
    letterSpacing: -0.5,
  },
  heroHighlight: {
    color: BRAND_BLUE,
  },
  heroSubtitle: {
    fontSize: 15,
    color: TEXT_MUTED,
    lineHeight: 22,
    marginTop: 12,
  },

  // Toggle Billing Cycle
  toggleContainer: {
    alignItems: 'center',
    marginBottom: 28,
  },
  togglePill: {
    flexDirection: 'row',
    backgroundColor: GREY_PILL_BG,
    borderRadius: 99,
    padding: 4,
    width: '100%',
    maxWidth: 320,
  },
  toggleSegment: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 99,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toggleSegmentActive: {
    backgroundColor: '#ffffff',
    ...Platform.select({
      ios: {
        shadowColor: '#000000',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.08,
        shadowRadius: 4,
      },
      android: {
        elevation: 2,
      },
    }),
  },
  toggleText: {
    fontSize: 12,
    fontWeight: '700',
    color: TEXT_MUTED,
    letterSpacing: 0.5,
  },
  toggleTextActive: {
    color: TEXT_DARK,
  },
  yearlySegmentContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  discountBadge: {
    backgroundColor: BRAND_BLUE,
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 99,
  },
  discountBadgeText: {
    color: '#ffffff',
    fontSize: 8,
    fontWeight: '800',
    letterSpacing: 0.2,
  },

  // Cards
  cardsContainer: {
    gap: 16,
  },
  proCard: {
    backgroundColor: '#ffffff',
    borderWidth: 2,
    borderColor: BRAND_BLUE,
    borderRadius: 20,
    padding: 24,
    position: 'relative',
    ...Platform.select({
      ios: {
        shadowColor: BRAND_BLUE,
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.04,
        shadowRadius: 12,
      },
      android: {
        elevation: 1,
      },
    }),
  },
  proBadge: {
    position: 'absolute',
    top: -12,
    right: 24,
    backgroundColor: DARK_SLATE,
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 6,
    zIndex: 10,
  },
  proBadgeText: {
    color: '#ffffff',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1,
  },
  cardTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: TEXT_DARK,
  },
  cardSubtitle: {
    fontSize: 14,
    color: BRAND_BLUE,
    fontWeight: '600',
    marginTop: 4,
  },
  priceRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    marginTop: 20,
  },
  currencySign: {
    fontSize: 22,
    fontWeight: '800',
    color: TEXT_DARK,
  },
  priceNumber: {
    fontSize: 36,
    fontWeight: '800',
    color: TEXT_DARK,
  },
  pricePeriod: {
    fontSize: 15,
    color: TEXT_MUTED,
    fontWeight: '500',
    marginLeft: 4,
  },
  billedText: {
    fontSize: 13,
    color: TEXT_MUTED,
    marginTop: 4,
  },
  divider: {
    height: 1,
    backgroundColor: '#f1f5f9',
    marginVertical: 18,
  },
  featuresList: {
    gap: 12,
  },
  featureItem: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  featureIcon: {
    marginRight: 10,
  },
  featureText: {
    fontSize: 14,
    color: TEXT_DARK,
    fontWeight: '500',
  },

  // Lifetime card
  lifetimeCard: {
    backgroundColor: CARD_GREY_BG,
    borderRadius: 20,
    padding: 24,
  },
  lifetimeHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  lifetimeTextContainer: {
    flex: 1,
    marginRight: 8,
  },
  lifetimeTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: TEXT_DARK,
  },
  lifetimeSubtitle: {
    fontSize: 13,
    color: TEXT_MUTED,
    marginTop: 4,
    lineHeight: 18,
  },
  lifetimePriceContainer: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  lifetimePriceSign: {
    fontSize: 18,
    fontWeight: '800',
    color: TEXT_DARK,
  },
  lifetimePriceNumber: {
    fontSize: 28,
    fontWeight: '800',
    color: TEXT_DARK,
  },

  // Sticky bottom dark container
  footerContainer: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: DARK_SLATE,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingTop: 20,
    paddingHorizontal: 20,
    paddingBottom: Platform.OS === 'ios' ? 34 : 24,
    ...Platform.select({
      ios: {
        shadowColor: '#000000',
        shadowOffset: { width: 0, height: -4 },
        shadowOpacity: 0.15,
        shadowRadius: 12,
      },
      android: {
        elevation: 8,
      },
    }),
  },
  disclaimerText: {
    color: '#ffffff',
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'center',
  },
  subDisclaimerText: {
    color: '#94a3b8',
    fontSize: 12,
    textAlign: 'center',
    marginTop: 4,
  },
  ctaButton: {
    flexDirection: 'row',
    backgroundColor: BRAND_BLUE,
    borderRadius: 14,
    height: 56,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 20,
    width: '100%',
  },
  ctaIcon: {
    marginRight: 8,
  },
  ctaText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  subLinksRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 18,
    paddingHorizontal: 8,
  },
  subLinkText: {
    color: '#64748b',
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  complianceLinksRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 16,
  },
  complianceText: {
    color: '#64748b',
    fontSize: 10,
  },
  restoreButton: {
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 24,
    marginBottom: 40,
    paddingVertical: 12,
    paddingHorizontal: 24,
    minHeight: 44,
  },
  restoreText: {
    color: '#64748b',
    textDecorationLine: 'underline',
    fontWeight: '600',
    fontSize: 15,
  },
  boldPrice: {
    fontWeight: '800',
  },
});
