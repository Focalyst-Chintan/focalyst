import 'server-only';
import { NextRequest, NextResponse } from 'next/server';
import { requireUser, originAllowed, corsHeaders } from '@/lib/server/auth';
import { getAzurePool, syncUserBillingToAzure } from '@/lib/server/azure-db';
import { createAdminClient } from '@/lib/supabase-admin';
import {
  applyVerifiedPlayEntitlement,
  GooglePlayApiError,
  isGooglePlayConfigured,
  isLifetimePlayProduct,
  mapPlayProductToPlan,
  verifyGooglePlayProduct,
  verifyGooglePlaySubscription,
} from '@/lib/billing/google-play';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ALLOWED_PLANS = new Set(['pro_monthly', 'pro_yearly', 'lifetime']);

export async function OPTIONS(req: NextRequest) {
  return new NextResponse(null, {
    status: 204,
    headers: corsHeaders(req),
  });
}

export async function POST(req: NextRequest) {
  const cors = corsHeaders(req);
  if (!originAllowed(req)) {
    return NextResponse.json({ error: 'Origin not allowed' }, { status: 403, headers: cors });
  }

  const auth = await requireUser(req);
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: cors });
  }

  try {
    const body = await req.json();
    const productId = typeof body?.productId === 'string' ? body.productId.trim() : '';
    const purchaseToken = typeof body?.purchaseToken === 'string' ? body.purchaseToken.trim() : '';
    const platform = typeof body?.platform === 'string' ? body.platform.trim().toLowerCase() : '';
    const rawProvider = typeof body?.billing_provider === 'string' ? body.billing_provider.trim() : '';
    const provider =
      rawProvider || (platform === 'android' ? 'google_play' : platform === 'ios' ? 'apple_iap' : 'iap');

    const rawPlan = typeof body?.plan === 'string' ? body.plan.trim() : '';
    const inferredPlan = mapPlayProductToPlan(productId) || '';
    const plan = ALLOWED_PLANS.has(rawPlan) ? rawPlan : inferredPlan;

    const isAndroidPlayRequest = platform === 'android' || provider === 'google_play';

    // ── Server-verified Google Play path (when purchaseToken + credentials are available) ──
    if (isAndroidPlayRequest && purchaseToken && isGooglePlayConfigured()) {
      try {
        const checkAsLifetime = isLifetimePlayProduct(productId) || plan === 'lifetime';
        const verification = checkAsLifetime
          ? await verifyGooglePlayProduct(productId || 'online.focalyst.lifetime', purchaseToken)
          : await verifyGooglePlaySubscription(purchaseToken);

        const applied = await applyVerifiedPlayEntitlement({
          userId: auth.user.id,
          purchaseToken,
          verification,
        });

        return NextResponse.json(
          {
            ok: true,
            plan: applied.plan,
            plan_expires_at: applied.plan_expires_at,
            subscription_state: applied.subscription_state,
            verified: true,
          },
          { headers: cors }
        );
      } catch (playErr: any) {
        if (playErr instanceof GooglePlayApiError) {
          console.error('[billing:iap-sync] Google Play API verification error:', {
            userId: auth.user.id,
            productId,
            status: playErr.status,
            isTransient: playErr.isTransient,
            message: playErr.message,
            body: playErr.body,
          });

          if (playErr.status === 400 || playErr.status === 404 || playErr.status === 410) {
            return NextResponse.json(
              { error: 'Invalid or unknown Google Play purchase token', verified: false },
              { status: 400, headers: cors }
            );
          }

          return NextResponse.json(
            { error: 'Google Play verification temporarily unavailable', retryable: true },
            { status: 503, headers: cors }
          );
        }

        console.error('[billing:iap-sync] Unexpected Google Play verification failure:', playErr);
        return NextResponse.json(
          { error: 'Failed to verify Google Play subscription', retryable: true },
          { status: 503, headers: cors }
        );
      }
    }

    // ── Legacy / iOS compatibility path (builds <= 1.1.13 without purchaseToken, or iOS IAP) ──
    if (!ALLOWED_PLANS.has(plan)) {
      return NextResponse.json({ error: 'Invalid plan' }, { status: 400, headers: cors });
    }

    const planExpiresAt =
      plan === 'lifetime'
        ? null
        : typeof body?.plan_expires_at === 'string' && body.plan_expires_at
          ? body.plan_expires_at
          : plan === 'pro_yearly'
            ? new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString()
            : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

    await syncUserBillingToAzure(auth.user.id, {
      plan,
      plan_expires_at: planExpiresAt,
      billing_provider: provider,
    });

    // Record iOS (or unverified token) in iap_subscriptions if a token was sent
    if (purchaseToken) {
      try {
        const pool = getAzurePool();
        if (pool) {
          await pool.query(
            `INSERT INTO public.iap_subscriptions (
               user_id, provider, product_id, purchase_token, subscription_state, expires_at, raw_payload, updated_at
             ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, now())
             ON CONFLICT (purchase_token) DO UPDATE SET
               user_id = EXCLUDED.user_id,
               provider = EXCLUDED.provider,
               product_id = EXCLUDED.product_id,
               expires_at = COALESCE(EXCLUDED.expires_at, public.iap_subscriptions.expires_at),
               updated_at = now()`,
            [
              auth.user.id,
              provider,
              productId || plan,
              purchaseToken,
              plan === 'lifetime' ? 'ONE_TIME_PURCHASED' : 'CLIENT_REPORTED',
              planExpiresAt,
              JSON.stringify({ platform, productId, clientReported: true }),
            ]
          );
        }
      } catch (iapLogErr: any) {
        console.warn('[billing:iap-sync] Non-fatal iap_subscriptions record warning:', iapLogErr?.message || iapLogErr);
      }
    }

    try {
      const supabaseAdmin = createAdminClient();
      const { error: sbErr } = await supabaseAdmin
        .from('users')
        .update({
          plan,
          plan_expires_at: planExpiresAt,
          billing_provider: provider,
        })
        .eq('id', auth.user.id);

      if (sbErr) {
        console.error('[billing:iap-sync] Supabase admin update error:', sbErr);
      }
    } catch (sbCatchErr: any) {
      console.error('[billing:iap-sync] Supabase admin mirror error:', sbCatchErr?.message || sbCatchErr);
    }

    return NextResponse.json(
      { ok: true, plan, plan_expires_at: planExpiresAt, verified: false },
      { headers: cors }
    );
  } catch (err: any) {
    console.error('[billing:iap-sync]', err?.message || err);
    return NextResponse.json({ error: 'Failed to sync subscription' }, { status: 500, headers: cors });
  }
}
