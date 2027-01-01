import 'server-only';
import { NextRequest, NextResponse } from 'next/server';
import { requireUser, originAllowed, corsHeaders } from '@/lib/server/auth';
import { syncUserBillingToAzure } from '@/lib/server/azure-db';
import { createAdminClient } from '@/lib/supabase-admin';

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
    const plan = typeof body?.plan === 'string' ? body.plan.trim() : '';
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

    const rawProvider = typeof body?.billing_provider === 'string' ? body.billing_provider.trim() : '';
    const provider = rawProvider || 'iap';

    await syncUserBillingToAzure(auth.user.id, {
      plan,
      plan_expires_at: planExpiresAt,
      billing_provider: provider,
    });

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

    return NextResponse.json({ ok: true, plan, plan_expires_at: planExpiresAt }, { headers: cors });
  } catch (err: any) {
    console.error('[billing:iap-sync]', err?.message || err);
    return NextResponse.json({ error: 'Failed to sync subscription' }, { status: 500, headers: cors });
  }
}
