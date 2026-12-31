import { NextRequest, NextResponse } from 'next/server';
import { requireUser } from '@/lib/server/auth';
import { getAzurePool } from '@/lib/server/azure-db';
import {
  compileYearWrapped,
  getActiveWrappedYear,
  getWrappedWindow,
} from '@/lib/wrapped/compileYearWrapped';

export const maxDuration = 60;

const inFlightCompiles = new Map<string, Promise<void>>();

interface YearlyWrappedRow {
  id: string;
  user_id: string;
  year: number;
  timezone: string;
  unlock_at: string | Date;
  expires_at: string | Date;
  archetype_key: string;
  overall_percentile: string | number;
  percentile_label: string;
  payload: unknown;
  ai_verdict: string | null;
  ai_motto: string | null;
  compiled_at: string | Date;
}

function isConfiguredAdminUser(userId: string): boolean {
  const raw = process.env.WRAPPED_ADMIN_USER_IDS || process.env.ADMIN_USER_IDS || '';
  if (!raw.trim()) return false;
  const allowed = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return allowed.includes(userId);
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ year: string }> }
) {
  const auth = await requireUser(req);
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { year: yearParam } = await context.params;
  const year = Number(yearParam);
  if (!/^\d{4}$/.test(yearParam) || !Number.isInteger(year) || year < 2020 || year > 2100) {
    return NextResponse.json({ error: 'Invalid year' }, { status: 400 });
  }

  const pool = getAzurePool();
  if (!pool) {
    return NextResponse.json({ error: 'Database not configured' }, { status: 500 });
  }

  const res = await pool.query<YearlyWrappedRow>(
    `SELECT id, user_id, year, timezone, unlock_at, expires_at,
            archetype_key, overall_percentile, percentile_label,
            payload, ai_verdict, ai_motto, compiled_at
     FROM public.yearly_wrapped
     WHERE user_id = $1 AND year = $2
     LIMIT 1`,
    [auth.user.id, year]
  );

  const previewParam = req.nextUrl.searchParams.get('preview');
  const wantsPreview = previewParam === 'true' || previewParam === '1';
  const canPreview =
    wantsPreview &&
    (process.env.NODE_ENV !== 'production' || isConfiguredAdminUser(auth.user.id));

  let row = res.rows[0];
  if (!row) {
    if (year !== getActiveWrappedYear()) {
      return NextResponse.json(
        { error: 'Yearly Wrapped is not available yet for this year' },
        { status: 404 }
      );
    }

    const defaultWindow = getWrappedWindow(year);
    const nowMs = Date.now();
    const inActiveWindow =
      nowMs >= new Date(defaultWindow.unlockAt).getTime() &&
      nowMs <= new Date(defaultWindow.expiresAt).getTime();

    if (!canPreview && !inActiveWindow) {
      return NextResponse.json(
        { error: 'Yearly Wrapped is not available yet for this year' },
        { status: 404 }
      );
    }

    const compileKey = `${auth.user.id}:${year}`;
    let compilePromise = inFlightCompiles.get(compileKey);
    if (!compilePromise) {
      compilePromise = compileYearWrapped({
        year,
        userId: auth.user.id,
        dryRun: false,
        skipAi: false,
      })
        .then(() => undefined)
        .finally(() => {
          inFlightCompiles.delete(compileKey);
        });
      inFlightCompiles.set(compileKey, compilePromise);
    }

    try {
      await compilePromise;
      const retryRes = await pool.query<YearlyWrappedRow>(
        `SELECT id, user_id, year, timezone, unlock_at, expires_at,
                archetype_key, overall_percentile, percentile_label,
                payload, ai_verdict, ai_motto, compiled_at
         FROM public.yearly_wrapped
         WHERE user_id = $1 AND year = $2
         LIMIT 1`,
        [auth.user.id, year]
      );
      row = retryRes.rows[0];
    } catch (err: unknown) {
      console.error('[wrapped/[year]] lazy compile error:', {
        userId: auth.user.id,
        year,
        message: err instanceof Error ? err.message : String(err),
      });
      return NextResponse.json(
        { error: 'Yearly Wrapped is not available yet for this year' },
        { status: 404 }
      );
    }

    if (!row) {
      return NextResponse.json(
        { error: 'Yearly Wrapped is not available yet for this year' },
        { status: 404 }
      );
    }
  }

  const unlockAtMs = new Date(row.unlock_at).getTime();
  const expiresAtMs = new Date(row.expires_at).getTime();
  const nowMs = Date.now();

  if (!canPreview) {
    if (nowMs < unlockAtMs) {
      return NextResponse.json(
        {
          error: 'Yearly Wrapped is not unlocked yet',
          unlock_at: new Date(unlockAtMs).toISOString(),
          expires_at: new Date(expiresAtMs).toISOString(),
        },
        {
          status: 425,
          headers: { 'Cache-Control': 'private, no-store' },
        }
      );
    }

    if (nowMs > expiresAtMs) {
      return NextResponse.json(
        {
          error: 'Yearly Wrapped window has expired',
          unlock_at: new Date(unlockAtMs).toISOString(),
          expires_at: new Date(expiresAtMs).toISOString(),
        },
        {
          status: 410,
          headers: { 'Cache-Control': 'private, no-store' },
        }
      );
    }
  }

  return NextResponse.json(
    {
      id: row.id,
      user_id: row.user_id,
      year: row.year,
      timezone: row.timezone,
      unlock_at: new Date(unlockAtMs).toISOString(),
      expires_at: new Date(expiresAtMs).toISOString(),
      archetype_key: row.archetype_key,
      overall_percentile: Number(row.overall_percentile),
      percentile_label: row.percentile_label,
      ai_verdict: row.ai_verdict,
      ai_motto: row.ai_motto,
      compiled_at: new Date(row.compiled_at).toISOString(),
      preview: canPreview,
      payload: row.payload,
    },
    {
      status: 200,
      headers: {
        'Cache-Control': 'private, no-store',
      },
    }
  );
}
