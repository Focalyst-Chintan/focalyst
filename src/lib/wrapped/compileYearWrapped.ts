import { getAzurePool } from '@/lib/server/azure-db';
import { DEFAULT_TZ, safeTz } from '@/lib/time/tz';
import { calculateHabitStreak, type HabitSchedule } from '@/lib/habits/streak';
import { completeJSON } from '@/lib/ai/providers';

/**
 * Hour of December 4 (in the user's local timezone) when Yearly Wrapped unlocks.
 * 0 = 12:00 AM (midnight) local time on December 4.
 */
export const WRAPPED_UNLOCK_HOUR = 0;

export const RECLAIMED_MINUTES_PER_ATTEMPT = 5;

export type WrappedArchetypeKey =
  | 'iron_willed_sentinel'
  | 'verbal_architect'
  | 'deep_work_monolith'
  | 'relentless_streaksmith'
  | 'avalanche_finisher'
  | 'rhythm_weaver';

export interface WrappedPayload {
  year: number;
  timezone: string;
  window: {
    unlockAt: string;
    expiresAt: string;
  };
  tasks: {
    completedCount: number;
    topTag: string | null;
    peakDay: { date: string; count: number } | null;
  };
  habits: {
    totalLogs: number;
    activeDays: number;
    longestStreak: number;
    topHabit: { id: string; name: string; logsCount: number } | null;
  };
  focus: {
    totalMinutes: number;
    sessionsCount: number;
    peakDay: { date: string; minutes: number } | null;
  };
  blocker: {
    shieldedMinutes: number;
    deflectedAttempts: number;
    estimatedReclaimedMinutes: number;
    topBlockedApp: { appLabel: string; attempts: number } | null;
  };
  voice: {
    totalWords: number;
    totalDurationSeconds: number;
    notesCount: number;
  };
  ai: {
    totalPrompts: number;
    topTabContext: string | null;
    peakDay: { date: string; count: number } | null;
  };
  ranking: {
    overallPercentile: number;
    percentileLabel: string;
    eligibleUsersCount: number;
    categoryPercentiles: {
      tasks: number;
      habits: number;
      focus: number;
      blocker: number;
      voice: number;
      ai: number;
    };
  };
  archetypeKey: WrappedArchetypeKey;
  aiVerdict: string;
  aiMotto: string;
}

export interface CompileYearWrappedOptions {
  year: number;
  userId?: string;
  dryRun?: boolean;
  skipAi?: boolean;
}

export interface CompiledUserWrappedResult {
  userId: string;
  year: number;
  timezone: string;
  archetypeKey: WrappedArchetypeKey;
  overallPercentile: number;
  percentileLabel: string;
  persisted: boolean;
  payload: WrappedPayload;
}

export interface CompileYearWrappedSummary {
  year: number;
  dryRun: boolean;
  eligibleCohortSize: number;
  processedCount: number;
  persistedCount: number;
  errorCount: number;
  results: CompiledUserWrappedResult[];
  errors: Array<{ userId: string; error: string }>;
}

const ymdFormatterCache = new Map<string, Intl.DateTimeFormat>();
const partsFormatterCache = new Map<string, Intl.DateTimeFormat>();

function getYmdFormatter(tz: string): Intl.DateTimeFormat {
  let fmt = ymdFormatterCache.get(tz);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    ymdFormatterCache.set(tz, fmt);
  }
  return fmt;
}

function getPartsFormatter(tz: string): Intl.DateTimeFormat {
  let fmt = partsFormatterCache.get(tz);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
    partsFormatterCache.set(tz, fmt);
  }
  return fmt;
}

/**
 * Converts a wall-clock date/time in `timezone` to an exact UTC Date.
 */
export function zonedLocalTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  timezone: string
): Date {
  const tz = safeTz(timezone);
  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, second, 0);
  const fmt = getPartsFormatter(tz);

  const getObservedUtcMs = (ms: number): number => {
    const parts = fmt.formatToParts(new Date(ms));
    const map: Record<string, number> = {};
    for (const p of parts) {
      if (p.type !== 'literal') {
        map[p.type] = parseInt(p.value, 10);
      }
    }
    const h = map.hour === 24 ? 0 : map.hour;
    return Date.UTC(map.year, map.month - 1, map.day, h, map.minute, map.second, 0);
  };

  const firstObserved = getObservedUtcMs(utcGuess);
  const firstPass = utcGuess - (firstObserved - utcGuess);
  const secondObserved = getObservedUtcMs(firstPass);
  const finalMs = firstPass - (secondObserved - utcGuess);
  return new Date(finalMs);
}

export function getActiveWrappedYear(now: Date = new Date()): number {
  const month = now.getMonth();
  const day = now.getDate();
  if (month === 0 && day <= 5) {
    return now.getFullYear() - 1;
  }
  return now.getFullYear();
}

export function getWrappedWindow(year: number, timezone?: string | null): {
  timezone: string;
  unlockAt: Date;
  expiresAt: Date;
} {
  const tz = safeTz(timezone);
  const unlockAt = zonedLocalTimeToUtc(year, 12, 4, 0, 0, 0, tz);
  const expiresSecond = zonedLocalTimeToUtc(year + 1, 1, 5, 23, 59, 59, tz);
  const expiresAt = new Date(expiresSecond.getTime() + 999);
  return { timezone: tz, unlockAt, expiresAt };
}

function getYearBoundsUtc(year: number, timezone: string): { startUtc: Date; endUtc: Date } {
  const startUtc = zonedLocalTimeToUtc(year - 1, 12, 1, 0, 0, 0, timezone);
  const endUtc = zonedLocalTimeToUtc(year, 12, 1, 0, 0, 0, timezone);
  return { startUtc, endUtc };
}

function formatDateInTz(input: string | Date, tz: string): string {
  const d = input instanceof Date ? input : new Date(input);
  return getYmdFormatter(tz).format(d);
}

function countWords(text: string | null | undefined): number {
  if (!text) return 0;
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function pickPeakDay(
  countsByDay: Map<string, number>,
  metric: 'count' | 'minutes'
): { date: string; value: number } | null {
  let bestDate: string | null = null;
  let bestVal = 0;
  for (const [date, val] of countsByDay.entries()) {
    if (val > bestVal || (val === bestVal && bestDate !== null && date < bestDate)) {
      bestVal = val;
      bestDate = date;
    }
  }
  if (!bestDate || bestVal <= 0) return null;
  return { date: bestDate, value: metric === 'minutes' ? Math.round(bestVal) : bestVal };
}

interface CohortUserScores {
  tasks: number;
  habits: number;
  focus: number;
  blocker: number;
  voice: number;
  ai: number;
  composite: number;
}

function computePercentile(value: number, sortedValues: number[]): number {
  if (sortedValues.length === 0) return 0;
  if (value <= 0) return 0;
  if (sortedValues.length === 1) return 99.99;

  let strictlyLess = 0;
  for (const v of sortedValues) {
    if (v < value) strictlyLess++;
    else break;
  }
  const pct = (strictlyLess / sortedValues.length) * 100;
  return Number(Math.min(99.99, Math.max(0, pct)).toFixed(2));
}

function formatPercentileLabel(
  overallPercentile: number,
  categoryPercentiles: Record<'tasks' | 'habits' | 'focus' | 'blocker' | 'voice' | 'ai', number>,
  categoryScores: Record<'tasks' | 'habits' | 'focus' | 'blocker' | 'voice' | 'ai', number>
): string {
  const topPct = Math.max(0.01, Number((100 - overallPercentile).toFixed(2)));
  if (topPct <= 0.01) return 'Top 0.01%';
  if (topPct <= 0.1) return 'Top 0.1%';
  if (topPct <= 1) return 'Top 1%';
  if (topPct <= 5) return 'Top 5%';
  if (topPct <= 15) return 'Top 15%';

  const labels: Record<keyof typeof categoryPercentiles, string> = {
    tasks: 'Tasks',
    habits: 'Habits',
    focus: 'Focus',
    blocker: 'Focus Shield',
    voice: 'Voice Notes',
    ai: 'Focalyst AI',
  };

  let bestCat: keyof typeof categoryPercentiles | null = null;
  let bestCatPct = overallPercentile;
  for (const key of Object.keys(categoryPercentiles) as Array<keyof typeof categoryPercentiles>) {
    if (categoryScores[key] > 0 && categoryPercentiles[key] > bestCatPct) {
      bestCatPct = categoryPercentiles[key];
      bestCat = key;
    }
  }

  if (bestCat) {
    const catTop = Math.max(1, Math.ceil(100 - bestCatPct));
    return `Top ${catTop}% in ${labels[bestCat]}`;
  }

  return `Top ${Math.max(1, Math.ceil(topPct))}%`;
}

function determineArchetype(
  categoryPercentiles: Record<'tasks' | 'habits' | 'focus' | 'blocker' | 'voice' | 'ai', number>,
  metrics: {
    tasksCompleted: number;
    habitsTotalLogs: number;
    focusTotalMinutes: number;
    blockerShieldedMinutes: number;
    blockerDeflectedAttempts: number;
    voiceTotalWords: number;
    aiTotalPrompts: number;
  }
): WrappedArchetypeKey {
  const pillarStrengths: Array<{ key: WrappedArchetypeKey; score: number; active: boolean }> = [
    {
      key: 'iron_willed_sentinel',
      score: categoryPercentiles.blocker,
      active: metrics.blockerShieldedMinutes > 0 || metrics.blockerDeflectedAttempts > 0,
    },
    {
      key: 'verbal_architect',
      score: Math.max(categoryPercentiles.voice, categoryPercentiles.ai),
      active: metrics.voiceTotalWords > 0 || metrics.aiTotalPrompts > 0,
    },
    {
      key: 'deep_work_monolith',
      score: categoryPercentiles.focus,
      active: metrics.focusTotalMinutes > 0,
    },
    {
      key: 'relentless_streaksmith',
      score: categoryPercentiles.habits,
      active: metrics.habitsTotalLogs > 0,
    },
    {
      key: 'avalanche_finisher',
      score: categoryPercentiles.tasks,
      active: metrics.tasksCompleted > 0,
    },
  ];

  const activePillars = pillarStrengths.filter((p) => p.active).sort((a, b) => b.score - a.score);
  if (activePillars.length === 0) {
    return 'rhythm_weaver';
  }
  if (activePillars.length >= 3 && activePillars[0].score - activePillars[1].score <= 8) {
    return 'rhythm_weaver';
  }
  return activePillars[0].key;
}

const ARCHETYPE_FALLBACKS: Record<
  WrappedArchetypeKey,
  { verdict: (p: WrappedPayload) => string; motto: string }
> = {
  iron_willed_sentinel: {
    verdict: (p) =>
      `You shielded ${p.blocker.shieldedMinutes} minutes and deflected ${p.blocker.deflectedAttempts} distraction attempts, reclaiming hours for what actually mattered.`,
    motto: 'Guard the gate, own the hour.',
  },
  verbal_architect: {
    verdict: (p) =>
      `With ${p.voice.totalWords.toLocaleString()} dictated words and ${p.ai.totalPrompts} AI prompts, you turned fleeting thoughts into structured momentum.`,
    motto: 'Think out loud, build in focus.',
  },
  deep_work_monolith: {
    verdict: (p) =>
      `You logged ${p.focus.totalMinutes.toLocaleString()} minutes of deep focus across ${p.focus.sessionsCount} sessions—unbroken attention was your superpower.`,
    motto: 'Depth beats speed every time.',
  },
  relentless_streaksmith: {
    verdict: (p) =>
      `You showed up across ${p.habits.activeDays} habit days and forged a ${p.habits.longestStreak}-day streak through sheer consistency.`,
    motto: 'Small reps, compounded daily.',
  },
  avalanche_finisher: {
    verdict: (p) =>
      `You checked off ${p.tasks.completedCount.toLocaleString()} tasks this year, turning ambitious lists into finished work.`,
    motto: 'Clear the queue, claim the day.',
  },
  rhythm_weaver: {
    verdict: (p) =>
      `Across ${p.tasks.completedCount} tasks, ${p.habits.totalLogs} habit logs, and ${p.focus.totalMinutes} focus minutes, you balanced execution with steady rhythm.`,
    motto: 'Balance is its own momentum.',
  },
};

async function generateAiVerdictAndMotto(
  archetypeKey: WrappedArchetypeKey,
  payload: Omit<WrappedPayload, 'aiVerdict' | 'aiMotto'>,
  skipAi: boolean
): Promise<{ aiVerdict: string; aiMotto: string }> {
  const fallback = ARCHETYPE_FALLBACKS[archetypeKey];
  const fallbackResult = {
    aiVerdict: fallback.verdict({ ...payload, aiVerdict: '', aiMotto: '' }),
    aiMotto: fallback.motto,
  };

  const hasActivity =
    payload.tasks.completedCount > 0 ||
    payload.habits.totalLogs > 0 ||
    payload.focus.totalMinutes > 0 ||
    payload.blocker.shieldedMinutes > 0 ||
    payload.voice.totalWords > 0 ||
    payload.ai.totalPrompts > 0;

  if (skipAi || !hasActivity || (!process.env.OPENROUTER_API_KEY && !process.env.GEMINI_API_KEY)) {
    return fallbackResult;
  }

  try {
    const systemPrompt =
      'You write crisp, energizing year-in-review summaries for Focalyst productivity users. Return valid JSON with keys "verdict" (1-2 punchy sentences citing their real numbers) and "motto" (short 4-7 word personal motto).';
    const userPrompt = JSON.stringify({
      year: payload.year,
      archetypeKey,
      percentileLabel: payload.ranking.percentileLabel,
      tasksCompleted: payload.tasks.completedCount,
      topTag: payload.tasks.topTag,
      habitsTotalLogs: payload.habits.totalLogs,
      longestStreak: payload.habits.longestStreak,
      focusTotalMinutes: payload.focus.totalMinutes,
      blockerShieldedMinutes: payload.blocker.shieldedMinutes,
      blockerDeflectedAttempts: payload.blocker.deflectedAttempts,
      voiceTotalWords: payload.voice.totalWords,
      aiTotalPrompts: payload.ai.totalPrompts,
    });

    const { data } = await completeJSON<{ verdict?: string; motto?: string }>(
      systemPrompt,
      userPrompt,
      '{ "verdict": "string", "motto": "string" }',
      15000
    );

    const verdict = typeof data?.verdict === 'string' && data.verdict.trim() ? data.verdict.trim() : fallbackResult.aiVerdict;
    const motto = typeof data?.motto === 'string' && data.motto.trim() ? data.motto.trim() : fallbackResult.aiMotto;
    return { aiVerdict: verdict, aiMotto: motto };
  } catch {
    return fallbackResult;
  }
}

export async function compileYearWrapped(
  options: CompileYearWrappedOptions
): Promise<CompileYearWrappedSummary> {
  const pool = getAzurePool();
  if (!pool) {
    throw new Error('AZURE_POSTGRES_URL is not configured');
  }

  const { year, userId, dryRun = false, skipAi = false } = options;

  // Wide UTC window (+/- 1 day) to build the global cohort baseline quickly
  const cohortStartUtc = new Date(Date.UTC(year - 1, 10, 30, 0, 0, 0)).toISOString();
  const cohortEndUtc = new Date(Date.UTC(year, 11, 2, 0, 0, 0)).toISOString();
  const yearStartYmd = `${year - 1}-12-01`;
  const yearEndYmd = `${year}-11-30`;

  // 1. Fetch target users
  const usersRes = await pool.query<{ id: string; timezone: string | null }>(
    userId
      ? `SELECT id, timezone FROM public.users WHERE id = $1 AND deleted_at IS NULL`
      : `SELECT id, timezone FROM public.users WHERE deleted_at IS NULL ORDER BY created_at ASC`,
    userId ? [userId] : []
  );

  // 2. Fetch cohort aggregate scores across all active users for percentile ranking
  const [
    cohortTasksRes,
    cohortHabitsRes,
    cohortFocusRes,
    cohortBlockerRes,
    cohortVoiceRes,
    cohortAiRes,
  ] = await Promise.all([
    pool.query<{ user_id: string; cnt: string }>(
      `SELECT user_id, count(*)::text AS cnt
       FROM public.tasks
       WHERE is_completed = true AND completed_at >= $1 AND completed_at < $2
       GROUP BY user_id`,
      [cohortStartUtc, cohortEndUtc]
    ),
    pool.query<{ user_id: string; cnt: string }>(
      `SELECT user_id, count(*)::text AS cnt
       FROM public.habit_logs
       WHERE completed_date >= $1 AND completed_date <= $2
       GROUP BY user_id`,
      [yearStartYmd, yearEndYmd]
    ),
    pool.query<{ user_id: string; mins: string }>(
      `SELECT user_id, COALESCE(SUM(COALESCE(focus_minutes, 0) * COALESCE(sets_completed, 0)), 0)::text AS mins
       FROM public.pomodoro_sessions
       WHERE COALESCE(completed_at, started_at, created_at) >= $1
         AND COALESCE(completed_at, started_at, created_at) < $2
       GROUP BY user_id`,
      [cohortStartUtc, cohortEndUtc]
    ),
    pool.query<{ user_id: string; score: string }>(
      `SELECT user_id,
              (COALESCE(SUM(
                CASE
                  WHEN ended_at IS NOT NULL THEN GREATEST(0, EXTRACT(EPOCH FROM (ended_at - started_at)) / 60.0)
                  ELSE COALESCE(completed_sets, 0) * 25.0
                END
              ), 0) + COALESCE(SUM(COALESCE(attempts_count, 0)), 0) * 5.0)::text AS score
       FROM public.blocking_sessions
       WHERE started_at >= $1 AND started_at < $2
       GROUP BY user_id`,
      [cohortStartUtc, cohortEndUtc]
    ),
    pool.query<{ user_id: string; words: string }>(
      `SELECT user_id, COALESCE(SUM(words), 0)::text AS words FROM (
         SELECT user_id,
                CASE WHEN btrim(COALESCE(transcript, raw_transcript, '')) = '' THEN 0
                     ELSE array_length(regexp_split_to_array(btrim(COALESCE(transcript, raw_transcript, '')), '\\s+'), 1)
                END AS words
         FROM public.voice_notes
         WHERE created_at >= $1 AND created_at < $2
         UNION ALL
         SELECT user_id,
                CASE WHEN btrim(COALESCE(transcript, '')) = '' THEN 0
                     ELSE array_length(regexp_split_to_array(btrim(COALESCE(transcript, '')), '\\s+'), 1)
                END AS words
         FROM public.notes
         WHERE is_deleted IS NOT TRUE
           AND (note_type = 'voice' OR transcript IS NOT NULL)
           AND created_at >= $1 AND created_at < $2
       ) v
       GROUP BY user_id`,
      [cohortStartUtc, cohortEndUtc]
    ),
    pool.query<{ user_id: string; cnt: string }>(
      `SELECT user_id, count(*)::text AS cnt
       FROM public.ai_chat_logs
       WHERE role = 'user' AND created_at >= $1 AND created_at < $2
       GROUP BY user_id`,
      [cohortStartUtc, cohortEndUtc]
    ),
  ]);

  const cohortMap = new Map<string, CohortUserScores>();
  const ensureCohortUser = (uid: string): CohortUserScores => {
    let entry = cohortMap.get(uid);
    if (!entry) {
      entry = { tasks: 0, habits: 0, focus: 0, blocker: 0, voice: 0, ai: 0, composite: 0 };
      cohortMap.set(uid, entry);
    }
    return entry;
  };

  for (const r of cohortTasksRes.rows) ensureCohortUser(r.user_id).tasks = Number(r.cnt) || 0;
  for (const r of cohortHabitsRes.rows) ensureCohortUser(r.user_id).habits = Number(r.cnt) || 0;
  for (const r of cohortFocusRes.rows) ensureCohortUser(r.user_id).focus = Number(r.mins) || 0;
  for (const r of cohortBlockerRes.rows) ensureCohortUser(r.user_id).blocker = Number(r.score) || 0;
  for (const r of cohortVoiceRes.rows) ensureCohortUser(r.user_id).voice = Number(r.words) || 0;
  for (const r of cohortAiRes.rows) ensureCohortUser(r.user_id).ai = Number(r.cnt) || 0;

  const eligibleUsers: CohortUserScores[] = [];
  for (const u of cohortMap.values()) {
    u.composite =
      Math.log1p(u.tasks) * 20 +
      Math.log1p(u.habits) * 20 +
      Math.log1p(u.focus) * 18 +
      Math.log1p(u.blocker) * 15 +
      Math.log1p(u.voice) * 12 +
      Math.log1p(u.ai) * 15;
    if (u.composite > 0) {
      eligibleUsers.push(u);
    }
  }

  const sortedDistributions = {
    tasks: eligibleUsers.map((u) => u.tasks).sort((a, b) => a - b),
    habits: eligibleUsers.map((u) => u.habits).sort((a, b) => a - b),
    focus: eligibleUsers.map((u) => u.focus).sort((a, b) => a - b),
    blocker: eligibleUsers.map((u) => u.blocker).sort((a, b) => a - b),
    voice: eligibleUsers.map((u) => u.voice).sort((a, b) => a - b),
    ai: eligibleUsers.map((u) => u.ai).sort((a, b) => a - b),
    composite: eligibleUsers.map((u) => u.composite).sort((a, b) => a - b),
  };

  const results: CompiledUserWrappedResult[] = [];
  const errors: Array<{ userId: string; error: string }> = [];
  let persistedCount = 0;

  for (const userRow of usersRes.rows) {
    const uid = userRow.id;
    const tz = safeTz(userRow.timezone || DEFAULT_TZ);

    try {
      const { unlockAt, expiresAt } = getWrappedWindow(year, tz);
      const { startUtc, endUtc } = getYearBoundsUtc(year, tz);
      const startIso = startUtc.toISOString();
      const endIso = endUtc.toISOString();

      const [
        tasksRes,
        habitsRes,
        habitLogsRes,
        focusRes,
        blockingSessionsRes,
        blockingEventsRes,
        voiceNotesRes,
        notesVoiceRes,
        aiRes,
      ] = await Promise.all([
        pool.query<{ completed_at: string; tags: string[] | null }>(
          `SELECT completed_at, tags
           FROM public.tasks
           WHERE user_id = $1 AND is_completed = true
             AND completed_at >= $2 AND completed_at < $3`,
          [uid, startIso, endIso]
        ),
        pool.query<{ id: string; name: string; frequency: string | null; custom_days: number[] | null }>(
          `SELECT id, name, frequency, custom_days
           FROM public.habits
           WHERE user_id = $1`,
          [uid]
        ),
        pool.query<{ habit_id: string; completed_date: string | Date }>(
          `SELECT habit_id, completed_date
           FROM public.habit_logs
           WHERE user_id = $1 AND completed_date >= $2 AND completed_date <= $3`,
          [uid, yearStartYmd, yearEndYmd]
        ),
        pool.query<{
          focus_minutes: number | null;
          sets_completed: number | null;
          started_at: string | null;
          completed_at: string | null;
          created_at: string;
        }>(
          `SELECT focus_minutes, sets_completed, started_at, completed_at, created_at
           FROM public.pomodoro_sessions
           WHERE user_id = $1
             AND COALESCE(completed_at, started_at, created_at) >= $2
             AND COALESCE(completed_at, started_at, created_at) < $3`,
          [uid, startIso, endIso]
        ),
        pool.query<{
          started_at: string;
          ended_at: string | null;
          completed_sets: number | null;
          attempts_count: number | null;
        }>(
          `SELECT started_at, ended_at, completed_sets, attempts_count
           FROM public.blocking_sessions
           WHERE user_id = $1 AND started_at >= $2 AND started_at < $3`,
          [uid, startIso, endIso]
        ),
        pool.query<{ type: string; app_label: string | null; app_key: string | null }>(
          `SELECT type, app_label, app_key
           FROM public.blocking_events
           WHERE user_id = $1 AND at >= $2 AND at < $3`,
          [uid, startIso, endIso]
        ),
        pool.query<{ transcript: string | null; raw_transcript: string | null; duration_seconds: number | null }>(
          `SELECT transcript, raw_transcript, duration_seconds
           FROM public.voice_notes
           WHERE user_id = $1 AND created_at >= $2 AND created_at < $3`,
          [uid, startIso, endIso]
        ),
        pool.query<{ transcript: string | null; duration_seconds: number | null }>(
          `SELECT transcript, duration_seconds
           FROM public.notes
           WHERE user_id = $1 AND is_deleted IS NOT TRUE
             AND (note_type = 'voice' OR transcript IS NOT NULL)
             AND created_at >= $2 AND created_at < $3`,
          [uid, startIso, endIso]
        ),
        pool.query<{ tab_context: string | null; created_at: string }>(
          `SELECT tab_context, created_at
           FROM public.ai_chat_logs
           WHERE user_id = $1 AND role = 'user' AND created_at >= $2 AND created_at < $3`,
          [uid, startIso, endIso]
        ),
      ]);

      // --- Tasks ---
      const tasksCompleted = tasksRes.rows.length;
      const tagCounts = new Map<string, number>();
      const tasksByDay = new Map<string, number>();
      for (const t of tasksRes.rows) {
        const ymd = formatDateInTz(t.completed_at, tz);
        tasksByDay.set(ymd, (tasksByDay.get(ymd) || 0) + 1);
        if (Array.isArray(t.tags)) {
          for (const rawTag of t.tags) {
            const tag = typeof rawTag === 'string' ? rawTag.trim() : '';
            if (tag) tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);
          }
        }
      }
      let topTag: string | null = null;
      let topTagCount = 0;
      for (const [tag, count] of tagCounts.entries()) {
        if (count > topTagCount || (count === topTagCount && topTag !== null && tag < topTag)) {
          topTagCount = count;
          topTag = tag;
        }
      }
      const peakTaskRaw = pickPeakDay(tasksByDay, 'count');
      const peakTaskDay = peakTaskRaw ? { date: peakTaskRaw.date, count: peakTaskRaw.value } : null;

      // --- Habits ---
      const habitsTotalLogs = habitLogsRes.rows.length;
      const habitById = new Map(habitsRes.rows.map((h) => [h.id, h]));
      const activeHabitDaySet = new Set<string>();
      const logsByHabit = new Map<string, string[]>();

      for (const log of habitLogsRes.rows) {
        const ymd =
          log.completed_date instanceof Date
            ? log.completed_date.toISOString().slice(0, 10)
            : String(log.completed_date).slice(0, 10);
        if (/^\d{4}-\d{2}-\d{2}$/.test(ymd)) {
          activeHabitDaySet.add(ymd);
          const list = logsByHabit.get(log.habit_id) || [];
          list.push(ymd);
          logsByHabit.set(log.habit_id, list);
        }
      }

      let longestStreak = 0;
      let topHabit: { id: string; name: string; logsCount: number } | null = null;
      for (const [habitId, dates] of logsByHabit.entries()) {
        const habitMeta = habitById.get(habitId);
        const schedule: HabitSchedule = {
          frequency: habitMeta?.frequency ?? 'daily',
          custom_days: habitMeta?.custom_days ?? null,
        };
        const { bestStreak } = calculateHabitStreak(schedule, dates, yearEndYmd);
        if (bestStreak > longestStreak) {
          longestStreak = bestStreak;
        }
        if (!topHabit || dates.length > topHabit.logsCount) {
          topHabit = {
            id: habitId,
            name: habitMeta?.name || 'Habit',
            logsCount: dates.length,
          };
        }
      }

      // --- Focus Sessions ---
      let focusTotalMinutes = 0;
      const focusByDay = new Map<string, number>();
      for (const s of focusRes.rows) {
        const mins = (s.focus_minutes || 0) * (s.sets_completed || 0);
        focusTotalMinutes += mins;
        const ts = s.completed_at || s.started_at || s.created_at;
        const ymd = formatDateInTz(ts, tz);
        focusByDay.set(ymd, (focusByDay.get(ymd) || 0) + mins);
      }
      focusTotalMinutes = Math.round(focusTotalMinutes);
      const peakFocusRaw = pickPeakDay(focusByDay, 'minutes');
      const peakFocusDay = peakFocusRaw ? { date: peakFocusRaw.date, minutes: peakFocusRaw.value } : null;

      // --- Distraction Blocker ---
      let shieldedMinutesRaw = 0;
      let sessionAttempts = 0;
      for (const bs of blockingSessionsRes.rows) {
        if (bs.ended_at) {
          const diffMin = Math.max(0, (new Date(bs.ended_at).getTime() - new Date(bs.started_at).getTime()) / 60000);
          shieldedMinutesRaw += diffMin;
        } else if (bs.completed_sets) {
          shieldedMinutesRaw += bs.completed_sets * 25;
        }
        sessionAttempts += bs.attempts_count || 0;
      }
      const attemptEvents = blockingEventsRes.rows.filter((e) => e.type === 'attempt');
      const blockerDeflectedAttempts = Math.max(sessionAttempts, attemptEvents.length);
      const blockerShieldedMinutes = Math.round(shieldedMinutesRaw);
      const blockerEstimatedReclaimedMinutes = blockerDeflectedAttempts * RECLAIMED_MINUTES_PER_ATTEMPT;

      const blockedAppCounts = new Map<string, number>();
      const appSourceEvents = attemptEvents.length > 0 ? attemptEvents : blockingEventsRes.rows;
      for (const ev of appSourceEvents) {
        const label = (ev.app_label || ev.app_key || '').trim();
        if (label) {
          blockedAppCounts.set(label, (blockedAppCounts.get(label) || 0) + 1);
        }
      }
      let topBlockedApp: { appLabel: string; attempts: number } | null = null;
      for (const [appLabel, attempts] of blockedAppCounts.entries()) {
        if (!topBlockedApp || attempts > topBlockedApp.attempts) {
          topBlockedApp = { appLabel, attempts };
        }
      }

      // --- Voice Notes ---
      let voiceTotalWords = 0;
      let voiceTotalDurationSeconds = 0;
      for (const vn of voiceNotesRes.rows) {
        voiceTotalWords += countWords(vn.transcript || vn.raw_transcript);
        voiceTotalDurationSeconds += vn.duration_seconds || 0;
      }
      for (const n of notesVoiceRes.rows) {
        voiceTotalWords += countWords(n.transcript);
        voiceTotalDurationSeconds += n.duration_seconds || 0;
      }
      const voiceNotesCount = voiceNotesRes.rows.length + notesVoiceRes.rows.length;

      // --- AI Chat ---
      const aiTotalPrompts = aiRes.rows.length;
      const tabContextCounts = new Map<string, number>();
      const aiByDay = new Map<string, number>();
      for (const msg of aiRes.rows) {
        const ymd = formatDateInTz(msg.created_at, tz);
        aiByDay.set(ymd, (aiByDay.get(ymd) || 0) + 1);
        const ctx = (msg.tab_context || '').trim();
        if (ctx) tabContextCounts.set(ctx, (tabContextCounts.get(ctx) || 0) + 1);
      }
      let topTabContext: string | null = null;
      let topTabCount = 0;
      for (const [ctx, cnt] of tabContextCounts.entries()) {
        if (cnt > topTabCount) {
          topTabCount = cnt;
          topTabContext = ctx;
        }
      }
      const peakAiRaw = pickPeakDay(aiByDay, 'count');
      const peakAiDay = peakAiRaw ? { date: peakAiRaw.date, count: peakAiRaw.value } : null;

      // --- Percentiles & Archetype ---
      const userCategoryScores = {
        tasks: tasksCompleted,
        habits: habitsTotalLogs,
        focus: focusTotalMinutes,
        blocker: blockerShieldedMinutes + blockerDeflectedAttempts * RECLAIMED_MINUTES_PER_ATTEMPT,
        voice: voiceTotalWords,
        ai: aiTotalPrompts,
      };
      const userComposite =
        Math.log1p(userCategoryScores.tasks) * 20 +
        Math.log1p(userCategoryScores.habits) * 20 +
        Math.log1p(userCategoryScores.focus) * 18 +
        Math.log1p(userCategoryScores.blocker) * 15 +
        Math.log1p(userCategoryScores.voice) * 12 +
        Math.log1p(userCategoryScores.ai) * 15;

      const categoryPercentiles = {
        tasks: computePercentile(userCategoryScores.tasks, sortedDistributions.tasks),
        habits: computePercentile(userCategoryScores.habits, sortedDistributions.habits),
        focus: computePercentile(userCategoryScores.focus, sortedDistributions.focus),
        blocker: computePercentile(userCategoryScores.blocker, sortedDistributions.blocker),
        voice: computePercentile(userCategoryScores.voice, sortedDistributions.voice),
        ai: computePercentile(userCategoryScores.ai, sortedDistributions.ai),
      };

      const overallPercentile = computePercentile(userComposite, sortedDistributions.composite);
      const percentileLabel = formatPercentileLabel(
        overallPercentile,
        categoryPercentiles,
        userCategoryScores
      );

      const archetypeKey = determineArchetype(categoryPercentiles, {
        tasksCompleted,
        habitsTotalLogs,
        focusTotalMinutes,
        blockerShieldedMinutes,
        blockerDeflectedAttempts,
        voiceTotalWords,
        aiTotalPrompts,
      });

      const basePayload: Omit<WrappedPayload, 'aiVerdict' | 'aiMotto'> = {
        year,
        timezone: tz,
        window: {
          unlockAt: unlockAt.toISOString(),
          expiresAt: expiresAt.toISOString(),
        },
        tasks: {
          completedCount: tasksCompleted,
          topTag,
          peakDay: peakTaskDay,
        },
        habits: {
          totalLogs: habitsTotalLogs,
          activeDays: activeHabitDaySet.size,
          longestStreak,
          topHabit,
        },
        focus: {
          totalMinutes: focusTotalMinutes,
          sessionsCount: focusRes.rows.length,
          peakDay: peakFocusDay,
        },
        blocker: {
          shieldedMinutes: blockerShieldedMinutes,
          deflectedAttempts: blockerDeflectedAttempts,
          estimatedReclaimedMinutes: blockerEstimatedReclaimedMinutes,
          topBlockedApp,
        },
        voice: {
          totalWords: voiceTotalWords,
          totalDurationSeconds: voiceTotalDurationSeconds,
          notesCount: voiceNotesCount,
        },
        ai: {
          totalPrompts: aiTotalPrompts,
          topTabContext,
          peakDay: peakAiDay,
        },
        ranking: {
          overallPercentile,
          percentileLabel,
          eligibleUsersCount: eligibleUsers.length,
          categoryPercentiles,
        },
        archetypeKey,
      };

      const { aiVerdict, aiMotto } = await generateAiVerdictAndMotto(archetypeKey, basePayload, skipAi);
      const payload: WrappedPayload = {
        ...basePayload,
        aiVerdict,
        aiMotto,
      };

      let persisted = false;
      if (!dryRun) {
        await pool.query(
          `INSERT INTO public.yearly_wrapped (
            user_id, year, timezone, unlock_at, expires_at,
            archetype_key, overall_percentile, percentile_label,
            payload, ai_verdict, ai_motto, compiled_at
          ) VALUES (
            $1, $2, $3, $4, $5,
            $6, $7, $8,
            $9::jsonb, $10, $11, now()
          )
          ON CONFLICT (user_id, year) DO UPDATE SET
            timezone = excluded.timezone,
            unlock_at = excluded.unlock_at,
            expires_at = excluded.expires_at,
            archetype_key = excluded.archetype_key,
            overall_percentile = excluded.overall_percentile,
            percentile_label = excluded.percentile_label,
            payload = excluded.payload,
            ai_verdict = excluded.ai_verdict,
            ai_motto = excluded.ai_motto,
            compiled_at = now()`,
          [
            uid,
            year,
            tz,
            unlockAt.toISOString(),
            expiresAt.toISOString(),
            archetypeKey,
            overallPercentile,
            percentileLabel,
            JSON.stringify(payload),
            aiVerdict,
            aiMotto,
          ]
        );
        persisted = true;
        persistedCount++;
      }

      results.push({
        userId: uid,
        year,
        timezone: tz,
        archetypeKey,
        overallPercentile,
        percentileLabel,
        persisted,
        payload,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unknown compilation error';
      errors.push({ userId: uid, error: msg });
    }
  }

  return {
    year,
    dryRun,
    eligibleCohortSize: eligibleUsers.length,
    processedCount: results.length,
    persistedCount,
    errorCount: errors.length,
    results,
    errors,
  };
}
