import 'server-only';
import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getAzurePool } from '@/lib/server/azure-db';
import {
  applyVerifiedPlayEntitlement,
  getGooglePlayPackageName,
  GooglePlayApiError,
  resolvePlayUserId,
  revokeVoidedPlayPurchase,
  verifyGooglePlayProduct,
  verifyGooglePlaySubscription,
} from '@/lib/billing/google-play';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const SUBSCRIPTION_NOTIFICATION_TYPES: Record<number, string> = {
  1: 'SUBSCRIPTION_RECOVERED',
  2: 'SUBSCRIPTION_RENEWED',
  3: 'SUBSCRIPTION_CANCELED',
  4: 'SUBSCRIPTION_PURCHASED',
  5: 'SUBSCRIPTION_ON_HOLD',
  6: 'SUBSCRIPTION_IN_GRACE_PERIOD',
  7: 'SUBSCRIPTION_RESTARTED',
  8: 'SUBSCRIPTION_PRICE_CHANGE_CONFIRMED',
  9: 'SUBSCRIPTION_DEFERRED',
  10: 'SUBSCRIPTION_PAUSED',
  11: 'SUBSCRIPTION_PAUSE_SCHEDULE_CHANGED',
  12: 'SUBSCRIPTION_REVOKED',
  13: 'SUBSCRIPTION_EXPIRED',
  19: 'SUBSCRIPTION_PRICE_CHANGE_UPDATED',
  20: 'SUBSCRIPTION_PENDING_PURCHASE_CANCELED',
};

const ONE_TIME_NOTIFICATION_TYPES: Record<number, string> = {
  1: 'ONE_TIME_PRODUCT_PURCHASED',
  2: 'ONE_TIME_PRODUCT_CANCELED',
};

function isValidRtdnToken(providedToken: string | null): boolean {
  const secret = process.env.GOOGLE_PLAY_RTDN_SECRET?.trim() || '';
  const candidate = (providedToken || '').trim();
  if (!secret || !candidate) return false;

  const secretBuf = Buffer.from(secret, 'utf8');
  const candidateBuf = Buffer.from(candidate, 'utf8');
  if (secretBuf.length !== candidateBuf.length) return false;

  return crypto.timingSafeEqual(secretBuf, candidateBuf);
}

async function recordWebhookEvent(params: {
  messageId: string | null;
  notificationType: string;
  purchaseToken?: string | null;
  userId?: string | null;
  status: 'processed' | 'ignored' | 'unmatched_user' | 'error';
  errorMessage?: string | null;
  payload: Record<string, any>;
}): Promise<void> {
  const pool = getAzurePool();
  if (!pool) {
    throw new Error('AZURE_POSTGRES_URL is not configured');
  }

  if (params.messageId) {
    await pool.query(
      `INSERT INTO public.iap_webhook_events (
         provider, message_id, notification_type, purchase_token, user_id, status, error_message, payload, received_at
       ) VALUES ('google_play', $1, $2, $3, $4, $5, $6, $7::jsonb, now())
       ON CONFLICT (message_id) DO UPDATE SET
         notification_type = EXCLUDED.notification_type,
         purchase_token = COALESCE(EXCLUDED.purchase_token, public.iap_webhook_events.purchase_token),
         user_id = COALESCE(EXCLUDED.user_id, public.iap_webhook_events.user_id),
         status = EXCLUDED.status,
         error_message = EXCLUDED.error_message,
         payload = EXCLUDED.payload`,
      [
        params.messageId,
        params.notificationType,
        params.purchaseToken ?? null,
        params.userId ?? null,
        params.status,
        params.errorMessage ?? null,
        JSON.stringify(params.payload),
      ]
    );
  } else {
    await pool.query(
      `INSERT INTO public.iap_webhook_events (
         provider, message_id, notification_type, purchase_token, user_id, status, error_message, payload, received_at
       ) VALUES ('google_play', NULL, $1, $2, $3, $4, $5, $6::jsonb, now())`,
      [
        params.notificationType,
        params.purchaseToken ?? null,
        params.userId ?? null,
        params.status,
        params.errorMessage ?? null,
        JSON.stringify(params.payload),
      ]
    );
  }
}

export async function POST(req: NextRequest) {
  // 1. Token authentication via ?token=
  const token = req.nextUrl.searchParams.get('token');
  if (!isValidRtdnToken(token)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // 2. Parse Pub/Sub push envelope tolerantly
  let envelope: Record<string, any>;
  try {
    envelope = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const message = envelope?.message;
  const messageId: string | null =
    typeof message?.messageId === 'string' && message.messageId.trim()
      ? message.messageId.trim()
      : typeof message?.message_id === 'string' && message.message_id.trim()
        ? message.message_id.trim()
        : null;

  const rawDataB64 = typeof message?.data === 'string' ? message.data : '';
  if (!rawDataB64) {
    return NextResponse.json({ ok: true, status: 'ignored', reason: 'empty_data' });
  }

  let notification: Record<string, any>;
  try {
    const decoded = Buffer.from(rawDataB64, 'base64').toString('utf8');
    notification = JSON.parse(decoded);
  } catch (decodeErr: any) {
    console.warn('[google-play-rtdn] Could not decode message.data:', decodeErr?.message || decodeErr);
    return NextResponse.json({ ok: true, status: 'ignored', reason: 'invalid_base64_json' });
  }

  try {
    const pool = getAzurePool();
    if (!pool) {
      console.error('[google-play-rtdn] AZURE_POSTGRES_URL is not configured');
      return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
    }

    // 3. Idempotency check on Pub/Sub messageId
    if (messageId) {
      const existing = await pool.query<{ status: string }>(
        'SELECT status FROM public.iap_webhook_events WHERE message_id = $1 LIMIT 1',
        [messageId]
      );
      if (existing.rows[0] && existing.rows[0].status !== 'error') {
        return NextResponse.json({ ok: true, duplicate: true, status: existing.rows[0].status });
      }
    }

    // 4. Verify packageName
    const expectedPackage = getGooglePlayPackageName();
    if (
      typeof notification?.packageName === 'string' &&
      notification.packageName.trim() !== expectedPackage
    ) {
      await recordWebhookEvent({
        messageId,
        notificationType: 'PACKAGE_MISMATCH',
        status: 'ignored',
        payload: { messageId, notification },
      });
      return NextResponse.json({ ok: true, status: 'ignored', reason: 'package_mismatch' });
    }

    // 5a. Test notification from Google Play Console
    if (notification?.testNotification) {
      await recordWebhookEvent({
        messageId,
        notificationType: 'TEST',
        status: 'processed',
        payload: { messageId, notification },
      });
      return NextResponse.json({ ok: true, test: true });
    }

    // 5b. Subscription notification
    if (notification?.subscriptionNotification) {
      const subNotif = notification.subscriptionNotification;
      const code = Number(subNotif?.notificationType);
      const notificationType =
        SUBSCRIPTION_NOTIFICATION_TYPES[code] || `SUBSCRIPTION_TYPE_${String(subNotif?.notificationType ?? 'UNKNOWN')}`;
      const purchaseToken =
        typeof subNotif?.purchaseToken === 'string' ? subNotif.purchaseToken.trim() : '';

      if (!purchaseToken) {
        await recordWebhookEvent({
          messageId,
          notificationType,
          status: 'ignored',
          errorMessage: 'Missing purchaseToken in subscriptionNotification',
          payload: { messageId, notification },
        });
        return NextResponse.json({ ok: true, status: 'ignored' });
      }

      let verification;
      try {
        verification = await verifyGooglePlaySubscription(purchaseToken);
      } catch (err: any) {
        if (
          err instanceof GooglePlayApiError &&
          (err.status === 400 || err.status === 404 || err.status === 410)
        ) {
          await recordWebhookEvent({
            messageId,
            notificationType,
            purchaseToken,
            status: 'ignored',
            errorMessage: `${err.message}: ${err.body}`.slice(0, 500),
            payload: { messageId, notification },
          });
          return NextResponse.json({ ok: true, status: 'ignored', reason: 'token_not_found' });
        }
        throw err;
      }

      const userId = await resolvePlayUserId({
        obfuscatedExternalAccountId: verification.obfuscatedExternalAccountId,
        purchaseToken,
      });

      const verificationSummary = {
        productId: verification.productId,
        plan: verification.plan,
        grantsPro: verification.grantsPro,
        subscriptionState: verification.subscriptionState,
        expiryTime: verification.expiryTime,
        autoRenewing: verification.autoRenewing,
        latestOrderId: verification.latestOrderId,
        obfuscatedExternalAccountId: verification.obfuscatedExternalAccountId,
        acknowledgementState: verification.acknowledgementState,
      };

      if (!userId) {
        await recordWebhookEvent({
          messageId,
          notificationType,
          purchaseToken,
          userId: null,
          status: 'unmatched_user',
          payload: { messageId, notification, verification: verificationSummary },
        });
        return NextResponse.json({ ok: true, status: 'unmatched_user' });
      }

      const applied = await applyVerifiedPlayEntitlement({
        userId,
        purchaseToken,
        verification,
      });

      await recordWebhookEvent({
        messageId,
        notificationType,
        purchaseToken,
        userId,
        status: 'processed',
        payload: {
          messageId,
          notification,
          verification: verificationSummary,
          applied,
        },
      });

      return NextResponse.json({
        ok: true,
        status: 'processed',
        plan: applied.plan,
        plan_expires_at: applied.plan_expires_at,
      });
    }

    // 5c. One-time product notification (e.g. lifetime IAP)
    if (notification?.oneTimeProductNotification) {
      const otpNotif = notification.oneTimeProductNotification;
      const code = Number(otpNotif?.notificationType);
      const notificationType =
        ONE_TIME_NOTIFICATION_TYPES[code] || `ONE_TIME_TYPE_${String(otpNotif?.notificationType ?? 'UNKNOWN')}`;
      const purchaseToken =
        typeof otpNotif?.purchaseToken === 'string' ? otpNotif.purchaseToken.trim() : '';
      const sku = typeof otpNotif?.sku === 'string' ? otpNotif.sku.trim() : 'online.focalyst.lifetime';

      if (!purchaseToken) {
        await recordWebhookEvent({
          messageId,
          notificationType,
          status: 'ignored',
          errorMessage: 'Missing purchaseToken in oneTimeProductNotification',
          payload: { messageId, notification },
        });
        return NextResponse.json({ ok: true, status: 'ignored' });
      }

      let verification;
      try {
        verification = await verifyGooglePlayProduct(sku, purchaseToken);
      } catch (err: any) {
        if (
          err instanceof GooglePlayApiError &&
          (err.status === 400 || err.status === 404 || err.status === 410)
        ) {
          await recordWebhookEvent({
            messageId,
            notificationType,
            purchaseToken,
            status: 'ignored',
            errorMessage: `${err.message}: ${err.body}`.slice(0, 500),
            payload: { messageId, notification },
          });
          return NextResponse.json({ ok: true, status: 'ignored', reason: 'token_not_found' });
        }
        throw err;
      }

      const userId = await resolvePlayUserId({
        obfuscatedExternalAccountId: verification.obfuscatedExternalAccountId,
        purchaseToken,
      });

      if (!userId) {
        await recordWebhookEvent({
          messageId,
          notificationType,
          purchaseToken,
          userId: null,
          status: 'unmatched_user',
          payload: { messageId, notification, verification },
        });
        return NextResponse.json({ ok: true, status: 'unmatched_user' });
      }

      const applied = await applyVerifiedPlayEntitlement({
        userId,
        purchaseToken,
        verification,
      });

      await recordWebhookEvent({
        messageId,
        notificationType,
        purchaseToken,
        userId,
        status: 'processed',
        payload: { messageId, notification, applied },
      });

      return NextResponse.json({
        ok: true,
        status: 'processed',
        plan: applied.plan,
        plan_expires_at: applied.plan_expires_at,
      });
    }

    // 5d. Voided purchase notification
    if (notification?.voidedPurchaseNotification) {
      const voided = notification.voidedPurchaseNotification;
      const purchaseToken =
        typeof voided?.purchaseToken === 'string' ? voided.purchaseToken.trim() : '';
      const orderId = typeof voided?.orderId === 'string' ? voided.orderId.trim() : null;

      if (!purchaseToken) {
        await recordWebhookEvent({
          messageId,
          notificationType: 'VOIDED_PURCHASE',
          status: 'ignored',
          errorMessage: 'Missing purchaseToken in voidedPurchaseNotification',
          payload: { messageId, notification },
        });
        return NextResponse.json({ ok: true, status: 'ignored' });
      }

      const revoked = await revokeVoidedPlayPurchase({
        purchaseToken,
        orderId,
        rawPayload: { messageId, notification },
      });

      await recordWebhookEvent({
        messageId,
        notificationType: 'VOIDED_PURCHASE',
        purchaseToken,
        userId: revoked.userId,
        status: revoked.matched ? 'processed' : 'unmatched_user',
        payload: { messageId, notification, revoked },
      });

      return NextResponse.json({
        ok: true,
        status: revoked.matched ? 'processed' : 'unmatched_user',
      });
    }

    // 5e. Unknown notification type
    await recordWebhookEvent({
      messageId,
      notificationType: 'UNKNOWN',
      status: 'ignored',
      payload: { messageId, notification },
    });
    return NextResponse.json({ ok: true, status: 'ignored' });
  } catch (err: any) {
    console.error('[google-play-rtdn] Transient or unexpected webhook failure:', {
      messageId,
      message: err?.message || String(err),
      status: err?.status,
      body: err?.body,
    });

    try {
      await recordWebhookEvent({
        messageId,
        notificationType: 'ERROR',
        status: 'error',
        errorMessage: String(err?.message || err).slice(0, 500),
        payload: { messageId, notification },
      });
    } catch {
      // Best-effort failure logging
    }

    const httpStatus =
      err instanceof GooglePlayApiError && (err.isTransient || err.status === 401 || err.status === 403)
        ? 503
        : 500;
    return NextResponse.json({ error: 'Temporary processing failure' }, { status: httpStatus });
  }
}
