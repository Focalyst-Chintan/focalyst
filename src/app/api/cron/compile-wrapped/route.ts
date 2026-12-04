import { NextRequest, NextResponse } from 'next/server';
import { compileYearWrapped } from '@/lib/wrapped/compileYearWrapped';

export const maxDuration = 300;

function isAuthorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return process.env.NODE_ENV !== 'production';
  }
  const authHeader = req.headers.get('authorization');
  const cronHeader = req.headers.get('x-cron-secret');
  return authHeader === `Bearer ${secret}` || cronHeader === secret;
}

function parseYear(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') {
    return new Date().getUTCFullYear();
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 2020 || parsed > 2100) {
    return null;
  }
  return parsed;
}

export async function GET(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const sp = req.nextUrl.searchParams;
  const year = parseYear(sp.get('year'));
  if (!year) {
    return NextResponse.json({ error: 'Invalid year parameter' }, { status: 400 });
  }

  const dryRun = sp.get('dryRun') === 'true' || sp.get('dry_run') === 'true';
  const skipAi = sp.get('skipAi') === 'true' || sp.get('skip_ai') === 'true';
  const userId = sp.get('userId') || sp.get('user_id') || undefined;

  try {
    const summary = await compileYearWrapped({ year, userId, dryRun, skipAi });
    return NextResponse.json(summary);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Internal server error';
    console.error('[cron/compile-wrapped] GET error:', message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    body = {};
  }

  const sp = req.nextUrl.searchParams;
  const year = parseYear(body.year ?? sp.get('year'));
  if (!year) {
    return NextResponse.json({ error: 'Invalid year parameter' }, { status: 400 });
  }

  const dryRun =
    body.dryRun === true ||
    body.dry_run === true ||
    sp.get('dryRun') === 'true' ||
    sp.get('dry_run') === 'true';

  const skipAi =
    body.skipAi === true ||
    body.skip_ai === true ||
    sp.get('skipAi') === 'true' ||
    sp.get('skip_ai') === 'true';

  const userId =
    (typeof body.userId === 'string' ? body.userId : undefined) ||
    (typeof body.user_id === 'string' ? body.user_id : undefined) ||
    sp.get('userId') ||
    sp.get('user_id') ||
    undefined;

  try {
    const summary = await compileYearWrapped({ year, userId, dryRun, skipAi });
    return NextResponse.json(summary);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Internal server error';
    console.error('[cron/compile-wrapped] POST error:', message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
