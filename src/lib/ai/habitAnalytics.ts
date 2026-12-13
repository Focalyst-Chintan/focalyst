import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  calculateHabitStreak,
  addDaysYMD,
  getDayOfWeekFromYMD,
  isHabitScheduledOn,
} from '@/lib/habits/streak';
import { getHabitsByUser, getHabitLogsByUser } from '@/lib/server/azure-db';

export interface WeekDayBreakdown {
  day: string; // 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat' | 'Sun'
  date: string; // 'YYYY-MM-DD'
  status: 'completed' | 'missed' | 'today_pending' | 'upcoming';
}

export interface WeekdayPatternStat {
  weekday: string; // 'Monday' .. 'Sunday'
  shortDay: string; // 'Mon' .. 'Sun'
  completed: number;
  missed: number;
  scheduledElapsed: number;
}

export interface HabitAnalyticsItem {
  id: string;
  name: string;
  frequency: string;
  custom_days: number[] | null;
  target_days: number | null;
  icon: string;
  color: string;
  created_at: string;
  completed_today: boolean;
  current_streak: number;
  longest_streak: number;
  completed_this_week: string; // e.g. "5/7"
  completed_this_week_count: number;
  scheduled_this_week_count: number;
  this_week_breakdown: WeekDayBreakdown[];
  completed_last_30d: string; // e.g. "20/30"
  completed_last_30d_count: number;
  scheduled_last_30d_count: number;
  completion_rate_30d: number; // 0..100
  total_completed_days: number;
  day_of_week_pattern: WeekdayPatternStat[];
  most_missed_days: string; // e.g. "Wednesdays (missed 3 of last 4)"
  recent_completed_dates: string[];
}

const WEEKDAY_NAMES_SUN0 = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const WEEKDAY_SHORT_SUN0 = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const ISO_MON_TO_SUN_DOW = [1, 2, 3, 4, 5, 6, 0];

const HABIT_ALIAS_GROUPS: Array<{ keywords: string[]; canonicalTokens: string[] }> = [
  {
    keywords: ['gym', 'workout', 'workouts', 'exercise', 'lifting', 'weights', 'fitness', 'training', 'pushups', 'strength'],
    canonicalTokens: ['workout', 'workouts', 'gym', 'exercise', 'fitness', 'lifting', 'training', 'strength'],
  },
  {
    keywords: ['run', 'running', 'jog', 'jogging', 'cardio', 'walk', 'walking', 'steps'],
    canonicalTokens: ['run', 'running', 'jog', 'cardio', 'walk', 'steps'],
  },
  {
    keywords: ['meditate', 'meditation', 'mindfulness', 'breathe', 'breathing', 'breathwork', 'yoga'],
    canonicalTokens: ['meditate', 'meditation', 'mindfulness', 'breath', 'yoga'],
  },
  {
    keywords: ['read', 'reading', 'book', 'books', 'pages'],
    canonicalTokens: ['read', 'reading', 'book', 'books'],
  },
  {
    keywords: ['code', 'coding', 'programming', 'leetcode', 'dsa', 'dev'],
    canonicalTokens: ['code', 'coding', 'program', 'leetcode', 'dsa', 'study'],
  },
  {
    keywords: ['study', 'studying', 'revision', 'revise', 'exam', 'flashcards', 'anki', 'notes'],
    canonicalTokens: ['study', 'studying', 'revise', 'revision', 'exam', 'anki', 'notes'],
  },
  {
    keywords: ['water', 'hydrate', 'hydration', 'drink'],
    canonicalTokens: ['water', 'hydrate', 'hydration', 'drink'],
  },
  {
    keywords: ['sleep', 'bed', 'wake', 'morning'],
    canonicalTokens: ['sleep', 'wake', 'bed', 'morning'],
  },
  {
    keywords: ['journal', 'journaling', 'diary', 'write', 'writing'],
    canonicalTokens: ['journal', 'journaling', 'diary', 'write', 'writing'],
  },
];

export function getTodayYMDInTz(tz: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

/**
 * Returns the Monday YYYY-MM-DD of the ISO week containing `todayYMD`.
 */
export function getMondayOfISOWeek(todayYMD: string): string {
  const dow = getDayOfWeekFromYMD(todayYMD); // 0=Sun..6=Sat
  const offsetFromMonday = dow === 0 ? -6 : 1 - dow;
  return addDaysYMD(todayYMD, offsetFromMonday);
}

/**
 * Resolves a user's casual habit query (e.g. "gym", "workout habit") to an active habit.
 */
export function resolveHabitByAlias(
  habits: HabitAnalyticsItem[],
  rawQuery?: string | null
): { matched: HabitAnalyticsItem | null; candidates: HabitAnalyticsItem[] } {
  if (!habits || habits.length === 0) {
    return { matched: null, candidates: [] };
  }
  const cleaned = String(rawQuery || '')
    .toLowerCase()
    .replace(/\b(my|habit|routine|streak|tracker|daily|the|analyze|analyse|check|how|is|doing)\b/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) {
    return { matched: habits.length === 1 ? habits[0] : null, candidates: habits };
  }

  // 1. Exact or substring match on stored name
  const directMatches = habits.filter((h) => {
    const hLower = h.name.toLowerCase().trim();
    return hLower === cleaned || hLower.includes(cleaned) || cleaned.includes(hLower);
  });
  if (directMatches.length === 1) {
    return { matched: directMatches[0], candidates: directMatches };
  }
  if (directMatches.length > 1) {
    return { matched: directMatches[0], candidates: directMatches };
  }

  // 2. Token overlap or alias group expansion
  const queryTokens = cleaned.split(' ').filter(Boolean);
  const expandedTokens = new Set<string>(queryTokens);
  for (const group of HABIT_ALIAS_GROUPS) {
    if (queryTokens.some((qt) => group.keywords.includes(qt))) {
      for (const ct of group.canonicalTokens) {
        expandedTokens.add(ct);
      }
    }
  }

  const scored = habits
    .map((h) => {
      const hLower = h.name.toLowerCase();
      const hTokens = hLower.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
      let score = 0;
      for (const tok of expandedTokens) {
        if (hTokens.includes(tok)) score += 3;
        else if (hLower.includes(tok)) score += 2;
      }
      return { habit: h, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);

  if (scored.length > 0) {
    return {
      matched: scored[0].habit,
      candidates: scored.map((s) => s.habit),
    };
  }

  return { matched: null, candidates: [] };
}

/**
 * Queries active `habits` and `habit_logs` strictly scoped to `.eq('user_id', userId)`
 * and computes real-time streaks, weekly breakdown, 30d completion rate, all-time total days,
 * and recurring missed weekday patterns in TypeScript.
 */
export async function computeUserHabitAnalytics(
  supabase: SupabaseClient,
  userId: string,
  tz: string = 'Asia/Kolkata',
  lookbackDays: number = 30
): Promise<HabitAnalyticsItem[]> {
  const todayYMD = getTodayYMDInTz(tz);
  const mondayYMD = getMondayOfISOWeek(todayYMD);
  const windowDays = Math.max(7, Math.min(90, lookbackDays || 30));
  const lookbackStartYMD = addDaysYMD(todayYMD, -(windowDays - 1));

  // Query active habits and logs strictly scoped to userId in Azure PostgreSQL
  const rawHabits: any[] = await getHabitsByUser(userId, true);
  if (rawHabits.length === 0) {
    return [];
  }

  const habitIds = rawHabits.map((h) => h.id);
  const rawLogs = await getHabitLogsByUser(userId, undefined, habitIds);

  const logsByHabit = new Map<string, Set<string>>();
  for (const hId of habitIds) {
    logsByHabit.set(hId, new Set<string>());
  }

  for (const row of rawLogs || []) {
    const hId = row?.habit_id;
    const rawDate = String(row?.completed_date || '').slice(0, 10);
    if (hId && /^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
      logsByHabit.get(hId)?.add(rawDate);
    }
  }

  return rawHabits.map((h: any): HabitAnalyticsItem => {
    const dateSet = logsByHabit.get(h.id) || new Set<string>();
    const allCompletedDates = Array.from(dateSet).sort();
    const schedule = {
      frequency: h.frequency || 'daily',
      custom_days: Array.isArray(h.custom_days) ? h.custom_days : null,
    };

    // 1. Live current & longest streak from habit_logs
    const { currentStreak, bestStreak } = calculateHabitStreak(schedule, allCompletedDates, todayYMD);
    const liveLongestStreak = Math.max(Number(h.longest_streak || 0), bestStreak, currentStreak);
    const completedToday = dateSet.has(todayYMD);

    // 2. Current week (Mon - Sun) breakdown
    const thisWeekBreakdown: WeekDayBreakdown[] = [];
    let completedThisWeekCount = 0;
    let scheduledThisWeekCount = 0;

    for (let i = 0; i < 7; i++) {
      const dYMD = addDaysYMD(mondayYMD, i);
      const dow = getDayOfWeekFromYMD(dYMD);
      const shortDay = WEEKDAY_SHORT_SUN0[dow];
      const isSched = isHabitScheduledOn(schedule, dYMD);
      const isDone = dateSet.has(dYMD);

      if (isSched) {
        scheduledThisWeekCount += 1;
      }
      if (isDone) {
        completedThisWeekCount += 1;
      }

      let status: WeekDayBreakdown['status'];
      if (isDone) {
        status = 'completed';
      } else if (dYMD > todayYMD) {
        status = 'upcoming';
      } else if (dYMD === todayYMD) {
        status = 'today_pending';
      } else {
        status = isSched ? 'missed' : 'upcoming';
      }

      thisWeekBreakdown.push({
        day: shortDay,
        date: dYMD,
        status,
      });
    }

    const weekDenom = scheduledThisWeekCount > 0 ? scheduledThisWeekCount : 7;
    const completedThisWeek = `${completedThisWeekCount}/${weekDenom}`;

    // 3. Last 30 days (or lookback window) completion rate + weekday miss pattern
    // Determine effective start date (do not penalize days before the habit existed AND before earliest log)
    const createdYMD = h.created_at ? String(h.created_at).slice(0, 10) : lookbackStartYMD;
    const earliestLogYMD = allCompletedDates.length > 0 ? allCompletedDates[0] : createdYMD;
    const habitOriginYMD = earliestLogYMD < createdYMD ? earliestLogYMD : createdYMD;

    let completedLast30dCount = 0;
    let scheduledLast30dCount = 0;

    const weekdayCounters = new Map<number, { completed: number; missed: number; scheduledElapsed: number }>();
    for (let d = 0; d < 7; d++) {
      weekdayCounters.set(d, { completed: 0, missed: 0, scheduledElapsed: 0 });
    }

    // Walk over the last `windowDays` (default 30 days) for 30d rate
    for (let offset = -(windowDays - 1); offset <= 0; offset++) {
      const dYMD = addDaysYMD(todayYMD, offset);
      const isDone = dateSet.has(dYMD);
      const isSched = isHabitScheduledOn(schedule, dYMD);

      if (isDone) {
        completedLast30dCount += 1;
      }
      if (isSched) {
        scheduledLast30dCount += 1;
      }
    }

    // Walk over last 60 days (from habitOriginYMD up to yesterday, plus today if completed) for weekday patterns
    const patternLookbackStart = addDaysYMD(todayYMD, -59);
    const effectivePatternStart = habitOriginYMD > patternLookbackStart ? habitOriginYMD : patternLookbackStart;

    let cursor = effectivePatternStart;
    while (cursor <= todayYMD) {
      const dow = getDayOfWeekFromYMD(cursor);
      const isDone = dateSet.has(cursor);
      const isSched = isHabitScheduledOn(schedule, cursor);
      const bucket = weekdayCounters.get(dow)!;

      if (isDone) {
        bucket.completed += 1;
        bucket.scheduledElapsed += 1;
      } else if (isSched && cursor < todayYMD) {
        // Count a day as missed only if it is strictly in the past (before today)
        bucket.missed += 1;
        bucket.scheduledElapsed += 1;
      }
      cursor = addDaysYMD(cursor, 1);
    }

    const denom30 = scheduledLast30dCount > 0 ? scheduledLast30dCount : windowDays;
    const completionRate30d = Math.min(100, Math.round((completedLast30dCount / denom30) * 100));

    const dayOfWeekPattern: WeekdayPatternStat[] = ISO_MON_TO_SUN_DOW.map((dow) => {
      const b = weekdayCounters.get(dow)!;
      return {
        weekday: WEEKDAY_NAMES_SUN0[dow],
        shortDay: WEEKDAY_SHORT_SUN0[dow],
        completed: b.completed,
        missed: b.missed,
        scheduledElapsed: b.scheduledElapsed,
      };
    });

    const missedDaysSorted = [...dayOfWeekPattern]
      .filter((p) => p.missed > 0)
      .sort((a, b) => b.missed - a.missed || b.scheduledElapsed - a.scheduledElapsed);

    let mostMissedDays = 'None (0 missed days recorded)';
    if (missedDaysSorted.length > 0) {
      const top = missedDaysSorted.slice(0, 2);
      mostMissedDays = top
        .map((p) => `${p.weekday}s (missed ${p.missed} of ${p.scheduledElapsed})`)
        .join(', ');
    }

    return {
      id: h.id,
      name: h.name,
      frequency: h.frequency || 'daily',
      custom_days: Array.isArray(h.custom_days) ? h.custom_days : null,
      target_days: typeof h.target_days === 'number' ? h.target_days : null,
      icon: h.icon || '🎯',
      color: h.color || '#3B82F6',
      created_at: h.created_at || todayYMD,
      completed_today: completedToday,
      current_streak: currentStreak,
      longest_streak: liveLongestStreak,
      completed_this_week: completedThisWeek,
      completed_this_week_count: completedThisWeekCount,
      scheduled_this_week_count: weekDenom,
      this_week_breakdown: thisWeekBreakdown,
      completed_last_30d: `${completedLast30dCount}/${denom30}`,
      completed_last_30d_count: completedLast30dCount,
      scheduled_last_30d_count: denom30,
      completion_rate_30d: completionRate30d,
      total_completed_days: allCompletedDates.length,
      day_of_week_pattern: dayOfWeekPattern,
      most_missed_days: mostMissedDays,
      recent_completed_dates: allCompletedDates.slice(-14),
    };
  });
}
