import 'server-only';
import { NextRequest, NextResponse } from 'next/server';
import { requireUser, originAllowed, corsHeaders } from '@/lib/server/auth';
import {
  AzureOwnershipError,
  logHabit,
  deleteHabitLog,
  getHabitLogsByUser,
} from '@/lib/server/azure-db';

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
    const url = new URL(req.url);
    const since = url.searchParams.get('since') || undefined;
    const habitIds = url.searchParams.getAll('habit_id');
    const logs = await getHabitLogsByUser(auth.user.id, since, habitIds.length > 0 ? habitIds : undefined);
    return NextResponse.json({ logs }, { headers: cors });
  } catch (err: any) {
    console.error('[habits:log:get]', err?.message || err);
    return NextResponse.json({ error: 'Failed to fetch habit logs' }, { status: 500, headers: cors });
  }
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
    const { habit_id, completed_date, current_streak, longest_streak } = body;
    if (!habit_id) {
      return NextResponse.json({ error: 'Habit ID is required' }, { status: 400, headers: cors });
    }
    if (completed_date !== undefined && (typeof completed_date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(completed_date))) {
      return NextResponse.json({ error: 'completed_date must be YYYY-MM-DD' }, { status: 400, headers: cors });
    }

    const streakUpdates =
      current_streak !== undefined || longest_streak !== undefined
        ? {
            ...(current_streak !== undefined ? { current_streak: Number(current_streak) } : {}),
            ...(longest_streak !== undefined ? { longest_streak: Number(longest_streak) } : {}),
          }
        : undefined;

    const { log, habit } = await logHabit(auth.user.id, habit_id, completed_date, streakUpdates);
    return NextResponse.json({ log, habit }, { status: 200, headers: cors });
  } catch (err: any) {
    if (err instanceof AzureOwnershipError) {
      return NextResponse.json({ error: err.message }, { status: err.status, headers: cors });
    }
    console.error('[habits:log:post]', err?.message || err);
    return NextResponse.json({ error: 'Failed to log habit' }, { status: 500, headers: cors });
  }
}

export async function DELETE(req: NextRequest) {
  const cors = corsHeaders(req);
  if (!originAllowed(req)) {
    return NextResponse.json({ error: 'Origin not allowed' }, { status: 403, headers: cors });
  }

  const auth = await requireUser(req);
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: cors });
  }

  try {
    const url = new URL(req.url);
    const habitId = url.searchParams.get('habit_id');
    const dateParam = url.searchParams.get('completed_date');
    if (dateParam !== null && !/^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
      return NextResponse.json({ error: 'completed_date must be YYYY-MM-DD' }, { status: 400, headers: cors });
    }
    const date = dateParam || new Date().toISOString().slice(0, 10);

    const currentStreakParam = url.searchParams.get('current_streak');
    const longestStreakParam = url.searchParams.get('longest_streak');
    const streakUpdates =
      currentStreakParam !== null || longestStreakParam !== null
        ? {
            ...(currentStreakParam !== null ? { current_streak: Number(currentStreakParam) } : {}),
            ...(longestStreakParam !== null ? { longest_streak: Number(longestStreakParam) } : {}),
          }
        : undefined;

    if (!habitId) {
      return NextResponse.json({ error: 'Habit ID is required' }, { status: 400, headers: cors });
    }

    const { deleted, habit } = await deleteHabitLog(auth.user.id, habitId, date, streakUpdates);
    return NextResponse.json({ success: deleted, habit }, { headers: cors });
  } catch (err: any) {
    console.error('[habits:log:delete]', err?.message || err);
    return NextResponse.json({ error: 'Failed to delete habit log' }, { status: 500, headers: cors });
  }
}
