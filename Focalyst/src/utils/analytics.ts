import { apiFetch } from '../services/apiClient';
import { isProPlan } from './plan';

export interface Level {
  level: number;
  name: string;
  minHours: number;
  icon: string;
}

export interface MobileInsightsApiResponse {
  today: string;
  weekStart: string;
  weekEnd: string;
  monthStart: string;
  monthEnd: string;
  user: {
    plan: string;
    plan_expires_at: string | null;
    total_xp: number;
    current_level: number;
    current_title: string;
  };
  focus: {
    totalMinutes: number;
    totalHours: number;
    thisWeekMinutes: number;
    prevWeekMinutes: number;
    isoThisWeekMinutes: number;
    isoPrevWeekMinutes: number;
    dailyActivity: Array<{
      date: string;
      focus_time_minutes: number;
      break_time_minutes: number;
    }>;
  };
  tasks: {
    completed: number;
    total: number;
    todayCompleted: number;
    todayTotal: number;
    pendingCount: number;
    lastWeekCompleted: number;
    lastWeekTotal: number;
  };
  habits: {
    activeCount: number;
    weeklyCompleted: number;
    weeklyTotal: number;
    lastWeekCompleted: number;
    items: Array<{
      id: string;
      name: string;
      icon: string | null;
      color: string | null;
      current_streak: number;
      longest_streak: number;
      frequency: string | null;
      custom_days: number[] | null;
      position: number | null;
      total_days: number;
      this_week_days: number;
      last_week_days: number;
    }>;
  };
}

export const FOCUS_LEVELS: Level[] = [
  { level: 1, name: 'Ignition', minHours: 0, icon: 'flash' },
  { level: 2, name: 'Momentum', minHours: 2, icon: 'speedometer' },
  { level: 3, name: 'Builder', minHours: 5, icon: 'hammer' },
  { level: 4, name: 'Practitioner', minHours: 10, icon: 'book' },
  { level: 5, name: 'Disciplined', minHours: 20, icon: 'shield-checkmark' },
  { level: 6, name: 'Focused', minHours: 35, icon: 'eye' },
  { level: 7, name: 'Flow', minHours: 50, icon: 'water' },
  { level: 8, name: 'Operator', minHours: 75, icon: 'cog' },
  { level: 9, name: 'Achiever', minHours: 100, icon: 'trophy' },
  { level: 10, name: 'Strategist', minHours: 150, icon: 'compass' },
  { level: 11, name: 'Mastery', minHours: 200, icon: 'ribbon' },
  { level: 12, name: 'Elite', minHours: 300, icon: 'medal' },
  { level: 13, name: 'Apex', minHours: 500, icon: 'triangle' },
  { level: 14, name: 'Legend', minHours: 750, icon: 'sparkles' },
  { level: 15, name: 'Limitless', minHours: 1000, icon: 'infinite' },
];

const INSIGHTS_HARD_TIMEOUT_MS = 10_000;

function formatLocalYMD(d: Date = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Fetches the unified Azure PostgreSQL Insights summary with a hard 10s timeout.
 */
export async function fetchInsightsSummary(params?: {
  today?: string;
  weekStart?: string;
  monthStart?: string;
  tzOffsetMinutes?: number;
  timeoutMs?: number;
}): Promise<MobileInsightsApiResponse> {
  const now = new Date();
  const today = params?.today || formatLocalYMD(now);
  const startOfWeekDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay());
  const weekStart = params?.weekStart || formatLocalYMD(startOfWeekDate);
  const monthStart = params?.monthStart || `${today.slice(0, 7)}-01`;
  const tzOffsetMinutes = params?.tzOffsetMinutes ?? now.getTimezoneOffset();
  const timeoutMs = params?.timeoutMs ?? INSIGHTS_HARD_TIMEOUT_MS;

  const qs =
    `today=${encodeURIComponent(today)}` +
    `&weekStart=${encodeURIComponent(weekStart)}` +
    `&monthStart=${encodeURIComponent(monthStart)}` +
    `&tzOffsetMinutes=${encodeURIComponent(String(tzOffsetMinutes))}`;

  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      apiFetch<MobileInsightsApiResponse>(`/api/insights?${qs}`, { timeoutMs }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Insights request timed out after 10s')), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Gets the user's level based on total hours focused.
 */
export function getCurrentLevel(totalHours: number) {
  let activeIndex = 0;
  for (let i = FOCUS_LEVELS.length - 1; i >= 0; i--) {
    if (totalHours >= FOCUS_LEVELS[i].minHours) {
      activeIndex = i;
      break;
    }
  }

  const currentLevel = FOCUS_LEVELS[activeIndex];
  const nextLevel = activeIndex < FOCUS_LEVELS.length - 1 ? FOCUS_LEVELS[activeIndex + 1] : null;

  let progress = 100;
  let hoursToNext = 0;

  if (nextLevel) {
    const range = nextLevel.minHours - currentLevel.minHours;
    const completed = totalHours - currentLevel.minHours;
    progress = Math.max(0, Math.min(100, (completed / range) * 100));
    hoursToNext = Math.max(0, nextLevel.minHours - totalHours);
  }

  return {
    currentLevel,
    nextLevel,
    progress,
    hoursToNext,
  };
}

/**
 * Calculates strict calendar-week date range for the previous week (Monday 00:00:00 to Sunday 23:59:59).
 * Returns strict ISO strings.
 */
export function getLastWeekRange() {
  const now = new Date();
  const currentDay = now.getDay(); // 0 = Sunday, 1 = Monday, ..., 6 = Saturday

  const daysToMonday = currentDay === 0 ? 6 : currentDay - 1;
  const currentMonday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysToMonday, 0, 0, 0, 0);
  const lastMonday = new Date(currentMonday.getTime() - 7 * 24 * 60 * 60 * 1000);
  const lastSunday = new Date(lastMonday.getTime() + 7 * 24 * 60 * 60 * 1000 - 1);

  return {
    start: lastMonday.toISOString(),
    end: lastSunday.toISOString(),
  };
}

/**
 * Weighted Productivity Score algorithm:
 * Focus Points (40%): Math.min((weeklyFocusHours / 20) * 40, 40)
 * Task Points (30%): (tasksCompleted / tasksTotal) * 30
 * Habit Points (30%): (habitsCompleted / habitsTotal) * 30
 * Total Score = Math.round(focusPoints + taskPoints + habitPoints).
 */
export function calculateProductivityScore(
  weeklyFocusHours: number,
  tasksCompleted: number,
  tasksTotal: number,
  habitsCompleted: number,
  habitsTotal: number
): {
  score: number;
  focusPoints: number;
  taskPoints: number;
  habitPoints: number;
} {
  const focusPoints = Math.min((weeklyFocusHours / 20) * 40, 40);
  const taskPoints = tasksTotal > 0 ? (tasksCompleted / tasksTotal) * 30 : 0;
  const habitPoints = habitsTotal > 0 ? (habitsCompleted / habitsTotal) * 30 : 0;

  const score = Math.round(focusPoints + taskPoints + habitPoints);

  return {
    score: Math.max(0, Math.min(100, score)),
    focusPoints,
    taskPoints,
    habitPoints,
  };
}

/**
 * Fetches the user's total focus hours from Azure PostgreSQL /api/insights.
 */
export async function fetchTotalFocusHours(_userId: string): Promise<number> {
  try {
    const summary = await fetchInsightsSummary();
    return Number(summary.focus?.totalHours) || 0;
  } catch (err) {
    console.error('Error fetching total focus hours:', err);
    return 0;
  }
}

/**
 * Fetches user subscription plan details from Azure PostgreSQL /api/insights.
 */
export async function fetchUserPlan(_userId: string): Promise<'free' | 'pro'> {
  try {
    const summary = await fetchInsightsSummary();
    if (isProPlan(summary.user?.plan, summary.user?.plan_expires_at)) {
      return 'pro';
    }
    return 'free';
  } catch {
    return 'free';
  }
}

/**
 * Aggregates calendar week stats from Azure PostgreSQL /api/insights.
 */
export async function fetchWeeklyData(_userId: string) {
  try {
    const summary = await fetchInsightsSummary();
    return {
      weeklyFocusMinutes: Number(summary.focus?.thisWeekMinutes) || 0,
      tasksCompleted: Number(summary.tasks?.completed) || 0,
      tasksTotal: Number(summary.tasks?.total) || 0,
      habitsCompleted: Number(summary.habits?.weeklyCompleted) || 0,
      habitsTotal: Number(summary.habits?.weeklyTotal) || 1,
    };
  } catch (err) {
    console.error('Error fetching weekly insights data:', err);
    return {
      weeklyFocusMinutes: 0,
      tasksCompleted: 0,
      tasksTotal: 0,
      habitsCompleted: 0,
      habitsTotal: 0,
    };
  }
}
