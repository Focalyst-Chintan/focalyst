import 'server-only';
import { NextRequest, NextResponse } from 'next/server';
import { requireUser, originAllowed, corsHeaders } from '@/lib/server/auth';
import { awardUserXp } from '@/lib/server/azure-db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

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
    const amount = Number(body?.amount);
    const source = typeof body?.source === 'string' && body.source.trim() ? body.source.trim() : 'action';
    const idempotencyKey =
      typeof body?.idempotency_key === 'string' && body.idempotency_key.trim()
        ? body.idempotency_key.trim()
        : undefined;

    if (!Number.isFinite(amount) || amount <= 0 || amount > 500) {
      return NextResponse.json({ error: 'Valid XP amount (1..500) is required' }, { status: 400, headers: cors });
    }

    const result = await awardUserXp(auth.user.id, Math.round(amount), source, idempotencyKey);
    return NextResponse.json(result, { status: 200, headers: cors });
  } catch (err: any) {
    console.error('[xp:post]', err?.message || err);
    return NextResponse.json({ error: 'Failed to award XP' }, { status: 500, headers: cors });
  }
}
