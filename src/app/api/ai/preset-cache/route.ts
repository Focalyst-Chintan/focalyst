import 'server-only';
import { NextRequest, NextResponse } from 'next/server';
import { requireUser, originAllowed, corsHeaders } from '@/lib/server/auth';
import { buildUserSnapshot } from '@/lib/ai/chatContext';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function OPTIONS(req: NextRequest) {
  return new NextResponse(null, {
    status: 204,
    headers: corsHeaders(req),
  });
}

async function handleWarmup(req: NextRequest) {
  const cors = corsHeaders(req);
  if (!originAllowed(req)) {
    return NextResponse.json({ error: 'Origin not allowed' }, { status: 403, headers: cors });
  }

  const auth = await requireUser(req);
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: cors });
  }

  const { user, supabase } = auth;
  try {
    const { data: profile } = await supabase
      .from('users')
      .select('timezone')
      .eq('id', user.id)
      .maybeSingle();

    const tz = profile?.timezone || 'Asia/Kolkata';
    const snapshot = await buildUserSnapshot(supabase, user.id, tz, true);

    return NextResponse.json(
      {
        ok: true,
        warmedAt: snapshot.warmedAt,
        tz: snapshot.tz,
      },
      { status: 200, headers: cors }
    );
  } catch (err: any) {
    return NextResponse.json(
      { ok: false, error: err?.message || 'Warmup failed' },
      { status: 500, headers: cors }
    );
  }
}

export async function GET(req: NextRequest) {
  return handleWarmup(req);
}

export async function POST(req: NextRequest) {
  return handleWarmup(req);
}
