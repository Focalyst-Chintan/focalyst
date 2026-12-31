import 'server-only';
import { NextRequest, NextResponse } from 'next/server';
import { requireUser, originAllowed, corsHeaders } from '@/lib/server/auth';
import { getInsightsSummary } from '@/lib/server/azure-db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function OPTIONS(req: NextRequest) {
  return new NextResponse(null, {
    status: 204,
    headers: corsHeaders(req),
  });
}

export async function GET(req: NextRequest) {
  const cors = corsHeaders(req);
  if (!originAllowed(req)) {
    return NextResponse.json({ error: 'Origin not allowed' }, { status: 403, headers: cors });
  }

  const auth = await requireUser(req);
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: cors });
  }

  try {
    const url = req.nextUrl;
    const today = url.searchParams.get('today') || undefined;
    const weekStart = url.searchParams.get('weekStart') || undefined;
    const monthStart = url.searchParams.get('monthStart') || undefined;
    const tzParam = url.searchParams.get('tzOffsetMinutes');
    const tzOffsetMinutes =
      tzParam !== null && tzParam !== '' && Number.isFinite(Number(tzParam))
        ? Number(tzParam)
        : undefined;

    const summary = await getInsightsSummary(auth.user.id, {
      today,
      weekStart,
      monthStart,
      tzOffsetMinutes,
    });

    return NextResponse.json(summary, { headers: cors });
  } catch (err: any) {
    console.error('[insights:get]', err?.message || err);
    return NextResponse.json(
      { error: 'Failed to fetch insights summary' },
      { status: 500, headers: cors }
    );
  }
}
