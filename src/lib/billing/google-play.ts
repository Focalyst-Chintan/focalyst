import 'server-only';
import crypto from 'node:crypto';
import { getAzurePool, syncUserBillingToAzure } from '@/lib/server/azure-db';
import { createAdminClient } from '@/lib/supabase-admin';

const ANDROID_PUBLISHER_SCOPE = 'https://www.googleapis.com/auth/androidpublisher';
const GOOGLE_OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const ANDROID_PUBLISHER_BASE = 'https://androidpublisher.googleapis.com/androidpublisher/v3/applications';
const TOKEN_CACHE_TTL_MS = 50 * 60 * 1000; // 50 minutes

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type FocalystPaidPlan = 'pro_monthly' | 'pro_yearly' | 'lifetime';

interface ServiceAccountCredentials {
  client_email: string;
  private_key: string;
}

let cachedAccessToken: { token: string; expiresAtMs: number } | null = null;

export class GooglePlayApiError extends Error {
  readonly status: number;
  readonly isTransient: boolean;
  readonly body: string;

  constructor(message: string, status: number, body = '', isTransient?: boolean) {
    super(message);
    this.name = 'GooglePlayApiError';
    this.status = status;
    this.body = body;
    this.isTransient = isTransient ?? (status === 429 || status >= 500 || status === 0);
  }
}

export function getGooglePlayPackageName(): string {
  return (process.env.GOOGLE_PLAY_PACKAGE_NAME || 'online.focalyst').trim();
}

function loadServiceAccountCredentials(): ServiceAccountCredentials | null {
  const b64 = process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON_B64?.trim();
  const rawJson = process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON?.trim();

  let jsonStr = '';
  if (b64) {
    try {
      jsonStr = Buffer.from(b64, 'base64').toString('utf8');
    } catch (err) {
      console.error('[google-play] Failed to base64-decode GOOGLE_PLAY_SERVICE_ACCOUNT_JSON_B64:', err);
      return null;
    }
  } else if (rawJson) {
    jsonStr = rawJson;
  } else {
    return null;
  }

  try {
    const parsed = JSON.parse(jsonStr);
    const clientEmail = typeof parsed?.client_email === 'string' ? parsed.client_email.trim() : '';
    const privateKeyRaw = typeof parsed?.private_key === 'string' ? parsed.private_key : '';
    const privateKey = privateKeyRaw.replace(/\\n/g, '\n').trim();
    if (!clientEmail || !privateKey) {
      console.error('[google-play] Service account JSON missing client_email or private_key');
      return null;
    }
    return { client_email: clientEmail, private_key: privateKey };
  } catch (err) {
    console.error('[google-play] Failed to parse service account JSON:', err);
    return null;
  }
}

export function isGooglePlayConfigured(): boolean {
  return loadServiceAccountCredentials() !== null;
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input).toString('base64url');
}

function createServiceAccountJwt(creds: ServiceAccountCredentials): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64UrlEncode(
    JSON.stringify({
      iss: creds.client_email,
      scope: ANDROID_PUBLISHER_SCOPE,
      aud: GOOGLE_OAUTH_TOKEN_URL,
      iat: nowSec,
      exp: nowSec + 3600,
    })
  );
  const unsigned = `${header}.${payload}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsigned);
  signer.end();
  const signature = signer.sign(creds.private_key, 'base64url');
  return `${unsigned}.${signature}`;
}

export async function getGooglePlayAccessToken(): Promise<string> {
  if (cachedAccessToken && Date.now() < cachedAccessToken.expiresAtMs) {
    return cachedAccessToken.token;
  }

  const creds = loadServiceAccountCredentials();
  if (!creds) {
    throw new GooglePlayApiError(
      'Google Play service account credentials are not configured',
      500,
      '',
      false
    );
  }

  const assertion = createServiceAccountJwt(creds);
  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion,
  });

  let res: Response;
  try {
    res = await fetch(GOOGLE_OAUTH_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      cache: 'no-store',
    });
  } catch (err: any) {
    throw new GooglePlayApiError(
      `OAuth token network error: ${err?.message || String(err)}`,
      0,
      '',
      true
    );
  }

  const text = await res.text();
  if (!res.ok) {
    throw new GooglePlayApiError(
      `Google OAuth token exchange failed (${res.status})`,
      res.status,
      text.slice(0, 500)
    );
  }

  let data: any;
  try {
    data = JSON.parse(text);
  } catch {
    throw new GooglePlayApiError('Invalid JSON from Google OAuth token endpoint', 502, text.slice(0, 500), true);
  }

  const accessToken = typeof data?.access_token === 'string' ? data.access_token : '';
  if (!accessToken) {
    throw new GooglePlayApiError('Missing access_token in Google OAuth response', 502, text.slice(0, 500), true);
  }

  cachedAccessToken = {
    token: accessToken,
    expiresAtMs: Date.now() + TOKEN_CACHE_TTL_MS,
  };
  return accessToken;
}

export function mapPlayProductToPlan(productId?: string | null): FocalystPaidPlan | null {
  const normalized = (productId || '').trim().toLowerCase();
  if (!normalized) return null;
  if (normalized === 'online.focalyst.lifetime' || normalized === 'pro-lifetime-base') {
    return 'lifetime';
  }
  if (normalized === 'online.focalyst.yearly' || normalized === 'pro-yearly-base') {
    return 'pro_yearly';
  }
  if (normalized === 'online.focalyst.monthly' || normalized === 'pro-monthly-base') {
    return 'pro_monthly';
  }
  return null;
}

export function isLifetimePlayProduct(productId?: string | null): boolean {
  return mapPlayProductToPlan(productId) === 'lifetime';
}

export interface VerifiedPlayEntitlement {
  kind: 'subscription' | 'product';
  productId: string;
  plan: FocalystPaidPlan | null;
  grantsPro: boolean;
  subscriptionState: string;
  expiryTime: string | null;
  autoRenewing: boolean | null;
  latestOrderId: string | null;
  obfuscatedExternalAccountId: string | null;
  acknowledgementState: string | null;
  rawPayload: Record<string, any>;
}

async function googlePlayGetJson(url: string): Promise<Record<string, any>> {
  let token = await getGooglePlayAccessToken();

  const doFetch = async (bearer: string) => {
    try {
      return await fetch(url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${bearer}`,
          Accept: 'application/json',
        },
        cache: 'no-store',
      });
    } catch (err: any) {
      throw new GooglePlayApiError(
        `Google Play API network error: ${err?.message || String(err)}`,
        0,
        '',
        true
      );
    }
  };

  let res = await doFetch(token);
  // If cached token expired early or was revoked, refresh once
  if (res.status === 401) {
    cachedAccessToken = null;
    token = await getGooglePlayAccessToken();
    res = await doFetch(token);
  }

  const text = await res.text();
  if (!res.ok) {
    throw new GooglePlayApiError(
      `Google Play API request failed (${res.status})`,
      res.status,
      text.slice(0, 800)
    );
  }

  try {
    return JSON.parse(text);
  } catch {
    throw new GooglePlayApiError('Invalid JSON from Google Play API', 502, text.slice(0, 500), true);
  }
}

export async function verifyGooglePlaySubscription(
  purchaseToken: string
): Promise<VerifiedPlayEntitlement> {
  const packageName = getGooglePlayPackageName();
  const url = `${ANDROID_PUBLISHER_BASE}/${encodeURIComponent(
    packageName
  )}/purchases/subscriptionsv2/tokens/${encodeURIComponent(purchaseToken)}`;

  const data = await googlePlayGetJson(url);
  const subscriptionState =
    typeof data?.subscriptionState === 'string'
      ? data.subscriptionState
      : 'SUBSCRIPTION_STATE_UNSPECIFIED';

  const lineItems: any[] = Array.isArray(data?.lineItems) ? data.lineItems : [];
  // Choose the line item with the latest expiryTime if multiple exist
  let lineItem = lineItems[0] ?? null;
  for (const item of lineItems) {
    if (!lineItem) {
      lineItem = item;
      continue;
    }
    const curMs = lineItem?.expiryTime ? new Date(lineItem.expiryTime).getTime() : -Infinity;
    const nextMs = item?.expiryTime ? new Date(item.expiryTime).getTime() : -Infinity;
    if (nextMs > curMs) {
      lineItem = item;
    }
  }

  const productId = typeof lineItem?.productId === 'string' ? lineItem.productId : '';
  const rawExpiry = typeof lineItem?.expiryTime === 'string' ? lineItem.expiryTime : null;
  const expiryDate = rawExpiry ? new Date(rawExpiry) : null;
  const expiryTime =
    expiryDate && !Number.isNaN(expiryDate.getTime()) ? expiryDate.toISOString() : null;
  const expiryMs = expiryDate && !Number.isNaN(expiryDate.getTime()) ? expiryDate.getTime() : NaN;
  const isFutureExpiry = Number.isFinite(expiryMs) && expiryMs > Date.now();

  const autoRenewing =
    typeof lineItem?.autoRenewingPlan?.autoRenewEnabled === 'boolean'
      ? lineItem.autoRenewingPlan.autoRenewEnabled
      : false;

  const latestOrderId = typeof data?.latestOrderId === 'string' ? data.latestOrderId : null;
  const obfuscatedExternalAccountId =
    typeof data?.externalAccountIdentifiers?.obfuscatedExternalAccountId === 'string'
      ? data.externalAccountIdentifiers.obfuscatedExternalAccountId
      : null;
  const acknowledgementState =
    typeof data?.acknowledgementState === 'string' ? data.acknowledgementState : null;

  const plan = mapPlayProductToPlan(productId);

  let grantsPro = false;
  if (plan) {
    if (
      subscriptionState === 'SUBSCRIPTION_STATE_ACTIVE' ||
      subscriptionState === 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD'
    ) {
      grantsPro = expiryTime ? isFutureExpiry : true;
    } else if (subscriptionState === 'SUBSCRIPTION_STATE_CANCELED') {
      // Canceled subscriptions retain Pro access until the end of the paid period
      grantsPro = isFutureExpiry;
    } else {
      // EXPIRED, ON_HOLD, PAUSED, PENDING, PENDING_PURCHASE_CANCELED
      grantsPro = false;
    }
  }

  return {
    kind: 'subscription',
    productId,
    plan,
    grantsPro,
    subscriptionState,
    expiryTime,
    autoRenewing,
    latestOrderId,
    obfuscatedExternalAccountId,
    acknowledgementState,
    rawPayload: data,
  };
}

export async function verifyGooglePlayProduct(
  productId: string,
  purchaseToken: string
): Promise<VerifiedPlayEntitlement> {
  const packageName = getGooglePlayPackageName();
  const normalizedProductId =
    productId === 'pro-lifetime-base' ? 'online.focalyst.lifetime' : productId;
  const url = `${ANDROID_PUBLISHER_BASE}/${encodeURIComponent(
    packageName
  )}/purchases/products/${encodeURIComponent(
    normalizedProductId
  )}/tokens/${encodeURIComponent(purchaseToken)}`;

  const data = await googlePlayGetJson(url);
  // purchaseState: 0 = Purchased, 1 = Canceled, 2 = Pending
  const purchaseState = typeof data?.purchaseState === 'number' ? data.purchaseState : -1;
  const grantsPro = purchaseState === 0;
  const subscriptionState =
    purchaseState === 0
      ? 'ONE_TIME_PURCHASED'
      : purchaseState === 1
        ? 'VOIDED'
        : 'ONE_TIME_PENDING';

  const latestOrderId = typeof data?.orderId === 'string' ? data.orderId : null;
  const obfuscatedExternalAccountId =
    typeof data?.obfuscatedExternalAccountId === 'string'
      ? data.obfuscatedExternalAccountId
      : null;
  const acknowledgementState =
    data?.acknowledgementState === 1
      ? 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED'
      : data?.acknowledgementState === 0
        ? 'ACKNOWLEDGEMENT_STATE_PENDING'
        : null;

  return {
    kind: 'product',
    productId: normalizedProductId,
    plan: mapPlayProductToPlan(normalizedProductId) ?? 'lifetime',
    grantsPro,
    subscriptionState,
    expiryTime: null,
    autoRenewing: null,
    latestOrderId,
    obfuscatedExternalAccountId,
    acknowledgementState,
    rawPayload: data,
  };
}

export async function resolvePlayUserId({
  obfuscatedExternalAccountId,
  purchaseToken,
}: {
  obfuscatedExternalAccountId?: string | null;
  purchaseToken: string;
}): Promise<string | null> {
  const pool = getAzurePool();
  const candidateUuid = (obfuscatedExternalAccountId || '').trim();

  // 1. Check obfuscatedExternalAccountId if it is a valid UUID matching an existing user
  if (candidateUuid && UUID_REGEX.test(candidateUuid)) {
    if (pool) {
      const userCheck = await pool.query<{ id: string }>(
        'SELECT id FROM public.users WHERE id = $1 LIMIT 1',
        [candidateUuid]
      );
      if (userCheck.rows[0]?.id) {
        return userCheck.rows[0].id;
      }
    }
    const supabaseAdmin = createAdminClient();
    const { data: sbUser } = await supabaseAdmin
      .from('users')
      .select('id')
      .eq('id', candidateUuid)
      .maybeSingle();
    if (sbUser?.id) {
      return sbUser.id;
    }
  }

  // 2. Lookup by purchase_token in public.iap_subscriptions
  if (pool && purchaseToken) {
    const tokenRes = await pool.query<{ user_id: string }>(
      'SELECT user_id FROM public.iap_subscriptions WHERE purchase_token = $1 LIMIT 1',
      [purchaseToken]
    );
    if (tokenRes.rows[0]?.user_id) {
      return tokenRes.rows[0].user_id;
    }
  }

  return null;
}

async function writeDualDbUserPlan(
  userId: string,
  update: {
    plan: string;
    plan_expires_at: string | null;
    billing_provider: string;
  }
): Promise<void> {
  await syncUserBillingToAzure(userId, {
    plan: update.plan,
    plan_expires_at: update.plan_expires_at,
    billing_provider: update.billing_provider,
  });

  const supabaseAdmin = createAdminClient();
  const { error: sbErr } = await supabaseAdmin
    .from('users')
    .update({
      plan: update.plan,
      plan_expires_at: update.plan_expires_at,
      billing_provider: update.billing_provider,
    })
    .eq('id', userId);

  if (sbErr) {
    console.error('[google-play] Supabase admin users update error:', sbErr);
    throw new Error(`Supabase users mirror failed: ${sbErr.message}`);
  }
}

export interface AppliedPlayEntitlementResult {
  plan: string;
  plan_expires_at: string | null;
  subscription_state: string;
  updated_user: boolean;
  preserved_existing: boolean;
}

export async function applyVerifiedPlayEntitlement({
  userId,
  purchaseToken,
  verification,
}: {
  userId: string;
  purchaseToken: string;
  verification: VerifiedPlayEntitlement;
}): Promise<AppliedPlayEntitlementResult> {
  const pool = getAzurePool();
  if (!pool) {
    throw new Error('AZURE_POSTGRES_URL is not configured');
  }

  // 1. Upsert public.iap_subscriptions
  await pool.query(
    `INSERT INTO public.iap_subscriptions (
       user_id,
       provider,
       product_id,
       purchase_token,
       latest_order_id,
       subscription_state,
       auto_renewing,
       expires_at,
       raw_payload,
       updated_at
     ) VALUES ($1, 'google_play', $2, $3, $4, $5, $6, $7, $8::jsonb, now())
     ON CONFLICT (purchase_token) DO UPDATE SET
       user_id = EXCLUDED.user_id,
       provider = EXCLUDED.provider,
       product_id = EXCLUDED.product_id,
       latest_order_id = COALESCE(EXCLUDED.latest_order_id, public.iap_subscriptions.latest_order_id),
       subscription_state = EXCLUDED.subscription_state,
       auto_renewing = EXCLUDED.auto_renewing,
       expires_at = EXCLUDED.expires_at,
       raw_payload = EXCLUDED.raw_payload,
       updated_at = now()`,
    [
      userId,
      verification.productId || 'online.focalyst.monthly',
      purchaseToken,
      verification.latestOrderId,
      verification.subscriptionState,
      verification.autoRenewing,
      verification.expiryTime,
      JSON.stringify(verification.rawPayload ?? {}),
    ]
  );

  // 2. Read current user entitlement to prevent accidental downgrades
  let currentPlan = 'free';
  let currentExpiresAt: string | null = null;
  let currentProvider: string | null = null;

  const azUserRes = await pool.query<{
    plan: string | null;
    plan_expires_at: Date | string | null;
    billing_provider: string | null;
  }>(
    'SELECT plan, plan_expires_at, billing_provider FROM public.users WHERE id = $1 LIMIT 1',
    [userId]
  );

  if (azUserRes.rows[0]) {
    const row = azUserRes.rows[0];
    currentPlan = (row.plan || 'free').trim().toLowerCase();
    currentExpiresAt = row.plan_expires_at
      ? new Date(row.plan_expires_at).toISOString()
      : null;
    currentProvider = row.billing_provider;
  } else {
    const supabaseAdmin = createAdminClient();
    const { data: sbRow } = await supabaseAdmin
      .from('users')
      .select('plan, plan_expires_at, billing_provider')
      .eq('id', userId)
      .maybeSingle();
    if (sbRow) {
      currentPlan = (sbRow.plan || 'free').trim().toLowerCase();
      currentExpiresAt = sbRow.plan_expires_at
        ? new Date(sbRow.plan_expires_at).toISOString()
        : null;
      currentProvider = sbRow.billing_provider;
    }
  }

  const nowMs = Date.now();
  const currentExpiryMs = currentExpiresAt ? new Date(currentExpiresAt).getTime() : NaN;
  const hasActiveSeparateProvider =
    (currentProvider === 'polar' || currentProvider === 'razorpay' || currentProvider === 'apple_iap') &&
    currentPlan !== 'free' &&
    (currentPlan === 'lifetime' || !Number.isFinite(currentExpiryMs) || currentExpiryMs > nowMs);

  // 3. Grant path
  if (verification.grantsPro && verification.plan) {
    // Never overwrite an active lifetime grant with a time-limited subscription
    if (currentPlan === 'lifetime' && verification.plan !== 'lifetime') {
      return {
        plan: 'lifetime',
        plan_expires_at: null,
        subscription_state: verification.subscriptionState,
        updated_user: false,
        preserved_existing: true,
      };
    }

    let targetPlan: string = verification.plan;
    let targetExpiresAt: string | null =
      verification.plan === 'lifetime' ? null : verification.expiryTime;

    // Do not shorten an active expiry from another provider if that expiry is further in the future
    if (
      targetPlan !== 'lifetime' &&
      hasActiveSeparateProvider &&
      Number.isFinite(currentExpiryMs) &&
      targetExpiresAt
    ) {
      const targetMs = new Date(targetExpiresAt).getTime();
      if (Number.isFinite(targetMs) && currentExpiryMs > targetMs) {
        return {
          plan: currentPlan,
          plan_expires_at: currentExpiresAt,
          subscription_state: verification.subscriptionState,
          updated_user: false,
          preserved_existing: true,
        };
      }
    }

    await writeDualDbUserPlan(userId, {
      plan: targetPlan,
      plan_expires_at: targetExpiresAt,
      billing_provider: 'google_play',
    });

    return {
      plan: targetPlan,
      plan_expires_at: targetExpiresAt,
      subscription_state: verification.subscriptionState,
      updated_user: true,
      preserved_existing: false,
    };
  }

  // 4. Revoke / Expire path (EXPIRED, ON_HOLD, PAUSED, VOIDED, or CANCELED past expiryTime)
  const isVoidedLifetime =
    verification.kind === 'product' &&
    verification.subscriptionState === 'VOIDED' &&
    currentProvider === 'google_play';

  if (currentPlan === 'lifetime' && !isVoidedLifetime) {
    return {
      plan: 'lifetime',
      plan_expires_at: null,
      subscription_state: verification.subscriptionState,
      updated_user: false,
      preserved_existing: true,
    };
  }

  if (hasActiveSeparateProvider) {
    return {
      plan: currentPlan,
      plan_expires_at: currentExpiresAt,
      subscription_state: verification.subscriptionState,
      updated_user: false,
      preserved_existing: true,
    };
  }

  // Check if the user has a DIFFERENT active IAP subscription token in public.iap_subscriptions
  const otherActiveRes = await pool.query<{
    product_id: string;
    expires_at: Date | string | null;
  }>(
    `SELECT product_id, expires_at
     FROM public.iap_subscriptions
     WHERE user_id = $1
       AND purchase_token <> $2
       AND (
         subscription_state = 'ONE_TIME_PURCHASED'
         OR (
           subscription_state IN ('SUBSCRIPTION_STATE_ACTIVE', 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD', 'SUBSCRIPTION_STATE_CANCELED')
           AND expires_at > now()
         )
       )
     ORDER BY expires_at DESC NULLS FIRST
     LIMIT 1`,
    [userId, purchaseToken]
  );

  if (otherActiveRes.rows[0]) {
    const other = otherActiveRes.rows[0];
    const otherPlan = mapPlayProductToPlan(other.product_id) || 'pro_monthly';
    const otherExpiry =
      otherPlan === 'lifetime'
        ? null
        : other.expires_at
          ? new Date(other.expires_at).toISOString()
          : null;

    await writeDualDbUserPlan(userId, {
      plan: otherPlan,
      plan_expires_at: otherExpiry,
      billing_provider: 'google_play',
    });

    return {
      plan: otherPlan,
      plan_expires_at: otherExpiry,
      subscription_state: verification.subscriptionState,
      updated_user: true,
      preserved_existing: true,
    };
  }

  const expiredAtIso =
    verification.expiryTime && new Date(verification.expiryTime).getTime() <= nowMs
      ? verification.expiryTime
      : new Date(nowMs).toISOString();

  await writeDualDbUserPlan(userId, {
    plan: 'free',
    plan_expires_at: verification.kind === 'product' ? null : expiredAtIso,
    billing_provider: 'google_play',
  });

  return {
    plan: 'free',
    plan_expires_at: verification.kind === 'product' ? null : expiredAtIso,
    subscription_state: verification.subscriptionState,
    updated_user: true,
    preserved_existing: false,
  };
}

export async function revokeVoidedPlayPurchase({
  purchaseToken,
  orderId,
  rawPayload,
}: {
  purchaseToken: string;
  orderId?: string | null;
  rawPayload: Record<string, any>;
}): Promise<{
  matched: boolean;
  userId: string | null;
  result?: AppliedPlayEntitlementResult;
}> {
  const pool = getAzurePool();
  if (!pool) {
    throw new Error('AZURE_POSTGRES_URL is not configured');
  }

  const existing = await pool.query<{
    user_id: string;
    product_id: string;
    expires_at: Date | string | null;
  }>(
    'SELECT user_id, product_id, expires_at FROM public.iap_subscriptions WHERE purchase_token = $1 LIMIT 1',
    [purchaseToken]
  );

  if (!existing.rows[0]) {
    return { matched: false, userId: null };
  }

  const row = existing.rows[0];
  const isLifetime = isLifetimePlayProduct(row.product_id);

  const syntheticVerification: VerifiedPlayEntitlement = {
    kind: isLifetime ? 'product' : 'subscription',
    productId: row.product_id,
    plan: mapPlayProductToPlan(row.product_id),
    grantsPro: false,
    subscriptionState: 'VOIDED',
    expiryTime: row.expires_at ? new Date(row.expires_at).toISOString() : new Date().toISOString(),
    autoRenewing: false,
    latestOrderId: orderId ?? null,
    obfuscatedExternalAccountId: null,
    acknowledgementState: null,
    rawPayload,
  };

  const result = await applyVerifiedPlayEntitlement({
    userId: row.user_id,
    purchaseToken,
    verification: syntheticVerification,
  });

  return { matched: true, userId: row.user_id, result };
}
