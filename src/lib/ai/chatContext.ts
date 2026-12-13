import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { computeUserHabitAnalytics, getTodayYMDInTz, type HabitAnalyticsItem } from '@/lib/ai/habitAnalytics';
import {
  getTasksByUser,
  getPomodoroSessionsByUser,
  getRemindersByUser,
  getNotesByUser,
  getCountdownsByUser,
  getUserProfile,
} from '@/lib/server/azure-db';
import { addDaysYMD } from '@/lib/habits/streak';
import { calculateProductivityScore } from '@/lib/utils/insights';
import { isProPlan } from '@/lib/ai/chatTools';

export const CANONICAL_LEVELS = [
  { level: 1, title: 'Ignition', xp: 0 },
  { level: 2, title: 'Momentum', xp: 100 },
  { level: 3, title: 'Builder', xp: 300 },
  { level: 4, title: 'Practitioner', xp: 700 },
  { level: 5, title: 'Disciplined', xp: 1400 },
  { level: 6, title: 'Focused', xp: 2500 },
  { level: 7, title: 'Flow', xp: 4000 },
  { level: 8, title: 'Operator', xp: 6500 },
  { level: 9, title: 'Achiever', xp: 9500 },
  { level: 10, title: 'Strategist', xp: 13500 },
  { level: 11, title: 'Mastery', xp: 19000 },
  { level: 12, title: 'Elite', xp: 26000 },
  { level: 13, title: 'Apex', xp: 36000 },
  { level: 14, title: 'Legend', xp: 50000 },
  { level: 15, title: 'Limitless', xp: 70000 },
] as const;

export function getCanonicalLevelProgress(totalXp: number, dbLevel?: number | null, dbTitle?: string | null) {
  let current: (typeof CANONICAL_LEVELS)[number] = CANONICAL_LEVELS[0];
  let currentIdx = 0;
  for (let i = CANONICAL_LEVELS.length - 1; i >= 0; i--) {
    if (totalXp >= CANONICAL_LEVELS[i].xp) {
      current = CANONICAL_LEVELS[i];
      currentIdx = i;
      break;
    }
  }
  const next = currentIdx < CANONICAL_LEVELS.length - 1 ? CANONICAL_LEVELS[currentIdx + 1] : null;
  const resolvedLevel = typeof dbLevel === 'number' && dbLevel > 0 ? dbLevel : current.level;
  const resolvedTitle = dbTitle && dbTitle.trim() ? dbTitle.trim() : current.title;
  const xpRemaining = next ? Math.max(0, next.xp - totalXp) : 0;

  return {
    currentLevel: resolvedLevel,
    currentTitle: resolvedTitle,
    currentThresholdXp: current.xp,
    nextLevel: next ? next.level : null,
    nextLevelTitle: next ? next.title : null,
    nextLevelXp: next ? next.xp : null,
    xpRemaining,
  };
}

export interface UserLiveSnapshot {
  userId: string;
  tz: string;
  todayStr: string;
  dayOfWeek: string;
  userProfile: {
    total_xp: number;
    current_level: number;
    current_title: string;
    next_level: number | null;
    next_level_title: string | null;
    next_level_xp: number | null;
    xp_remaining: number;
    plan: string;
    is_pro: boolean;
    productivity_score: number | null;
    productivity_score_access: 'enabled' | 'restricted_free_plan';
  };
  tasks: {
    pending: Array<{ id: string; title: string; due_date: string | null; priority: string | null }>;
    overdue: Array<{ id: string; title: string; due_date: string | null; priority: string | null }>;
    completedLast7d: Array<{ id: string; title: string; due_date: string | null; completed_at: string | null }>;
    dueTodayCount: number;
    overdueCount: number;
  };
  habits: HabitAnalyticsItem[];
  focus: {
    totalMinutes7d: number;
    prev7dMinutes: number;
    sessionsCount7d: number;
    formatted7d: string;
  };
  reminders: Array<{
    id: string;
    title: string;
    day: string;
    start_time: string | null;
    end_time: string | null;
    all_day: boolean;
  }>;
  countdowns: Array<{
    id: string;
    event_name: string;
    target_date: string;
  }>;
  notes: Array<{
    title: string;
    content: string;
  }>;
  contextText: string;
  warmedAt: number;
}

const SNAPSHOT_TTL_MS = 60_000;
const snapshotCache = new Map<string, { expiresAt: number; snapshot: UserLiveSnapshot }>();

export function invalidateUserContextCache(userId: string): void {
  if (!userId) return;
  for (const key of Array.from(snapshotCache.keys())) {
    if (key.startsWith(`${userId}:`)) {
      snapshotCache.delete(key);
    }
  }
}

export function getCachedUserSnapshot(userId: string, tz: string): UserLiveSnapshot | null {
  const key = `${userId}:${tz}`;
  const entry = snapshotCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    snapshotCache.delete(key);
    return null;
  }
  return entry.snapshot;
}

export async function buildUserSnapshot(
  supabase: SupabaseClient,
  userId: string,
  timezone: string = 'Asia/Kolkata',
  useCache: boolean = true
): Promise<UserLiveSnapshot> {
  let tz = timezone;
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
  } catch {
    tz = 'Asia/Kolkata';
  }

  if (useCache) {
    const cached = getCachedUserSnapshot(userId, tz);
    if (cached) return cached;
  }

  const now = new Date();
  const todayStr = getTodayYMDInTz(tz);
  const sevenDaysAgoYMD = addDaysYMD(todayStr, -7);
  const sevenDaysAheadYMD = addDaysYMD(todayStr, 7);
  const dayOfWeek = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'long' }).format(now);
  const sevenDaysAgoIso = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const fourteenDaysAgoIso = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000).toISOString();

  // Parallel user-scoped Azure PostgreSQL queries
  const [azTasks, habitsAnalytics, azSessions, azReminders, azNotes, azCountdowns, azUser] =
    await Promise.all([
      getTasksByUser(userId, { limit: 50 }),
      computeUserHabitAnalytics(supabase, userId, tz, 30),
      getPomodoroSessionsByUser(userId, { gte: fourteenDaysAgoIso, limit: 100 }),
      getRemindersByUser(userId, { fromDate: todayStr, toDate: sevenDaysAheadYMD, limit: 15 }),
      getNotesByUser(userId, { limit: 5 }),
      getCountdownsByUser(userId, true),
      getUserProfile(userId),
    ]);

  const tasksRes = { data: azTasks };
  const sessionsRes = { data: azSessions };
  const remindersRes = { data: azReminders };
  const notesRes = { data: azNotes };
  const countdownsRes = {
    data: azCountdowns.filter((c) => c.target_date >= todayStr).slice(0, 5),
  };
  const userRowRes = { data: azUser };

  const allTasks = tasksRes.data || [];
  const pendingTasks = allTasks.filter((t: any) => !t.is_completed);
  const overdueTasks = pendingTasks.filter((t: any) => t.due_date && t.due_date < todayStr);
  const completedLast7d = allTasks.filter((t: any) => {
    if (!t.is_completed) return false;
    if (t.completed_at && t.completed_at >= sevenDaysAgoIso) return true;
    if (t.due_date && t.due_date >= sevenDaysAgoYMD) return true;
    return false;
  });

  const dueTodayCount = pendingTasks.filter((t: any) => !t.due_date || t.due_date === todayStr).length;
  const overdueCount = overdueTasks.length;

  const allSessions14d = sessionsRes.data || [];
  const sessions7d = allSessions14d.filter((s: any) => s.completed_at && s.completed_at >= sevenDaysAgoIso);
  const prevSessions7d = allSessions14d.filter((s: any) => s.completed_at && s.completed_at < sevenDaysAgoIso);

  const sumFocusMins = (list: any[]) =>
    list.reduce((acc: number, s: any) => {
      const mins = Number(s.focus_minutes || 0);
      const sets = typeof s.sets_completed === 'number' && s.sets_completed > 1 ? s.sets_completed : 1;
      return acc + mins * sets;
    }, 0);

  const totalFocusMinutes = sumFocusMins(sessions7d);
  const prevFocusMinutes = sumFocusMins(prevSessions7d);
  const formattedFocus = `${Math.floor(totalFocusMinutes / 60)}h ${totalFocusMinutes % 60}m`;

  const reminders = (remindersRes.data || [])
    .filter((r: any) => !r.is_completed)
    .map((r: any) => ({
      id: String(r.id),
      title: String(r.title || ''),
      day: String(r.day || todayStr),
      start_time: r.start_time || null,
      end_time: r.end_time || null,
      all_day: Boolean(r.all_day),
    }));

  const countdowns = (countdownsRes.data || []).map((c: any) => ({
    id: String(c.id),
    event_name: String(c.event_name || ''),
    target_date: String(c.target_date || ''),
  }));

  const notes = (notesRes.data || []).map((n: any) => ({
    title: String(n.title || 'Untitled'),
    content: String(n.content || '').slice(0, 120),
  }));

  const totalXp = Number(userRowRes.data?.total_xp || 0);
  const planStr = String(userRowRes.data?.plan || 'free');
  const isPro = isProPlan(planStr, userRowRes.data?.plan_expires_at);
  const levelProgress = getCanonicalLevelProgress(
    totalXp,
    userRowRes.data?.current_level,
    userRowRes.data?.current_title
  );

  let productivityScore: number | null = null;
  if (isPro) {
    const habitStreakSum = habitsAnalytics.reduce((sum, h) => sum + (h.current_streak || 0), 0);
    const totalTasksForWeek = completedLast7d.length + pendingTasks.length;
    productivityScore = calculateProductivityScore(
      completedLast7d.length,
      totalTasksForWeek,
      habitStreakSum,
      habitsAnalytics.length,
      totalFocusMinutes,
      prevFocusMinutes
    );
  }

  const userProfile = {
    total_xp: totalXp,
    current_level: levelProgress.currentLevel,
    current_title: levelProgress.currentTitle,
    next_level: levelProgress.nextLevel,
    next_level_title: levelProgress.nextLevelTitle,
    next_level_xp: levelProgress.nextLevelXp,
    xp_remaining: levelProgress.xpRemaining,
    plan: planStr,
    is_pro: isPro,
    productivity_score: productivityScore,
    productivity_score_access: (isPro ? 'enabled' : 'restricted_free_plan') as 'enabled' | 'restricted_free_plan',
  };

  const habitsSummary =
    habitsAnalytics.length === 0
      ? '- None yet (0 active habits tracked)'
      : habitsAnalytics
          .map((h) => {
            const weekDays = h.this_week_breakdown
              .map((d) => `${d.day}: ${d.status === 'completed' ? 'Done' : d.status === 'missed' ? 'Missed' : d.status === 'today_pending' ? 'Pending today' : 'Upcoming'}`)
              .join(', ');
            return `- "${h.name}" (${h.frequency}): Current streak: ${h.current_streak} ${h.current_streak === 1 ? 'day' : 'days'} | Longest streak: ${h.longest_streak} ${h.longest_streak === 1 ? 'day' : 'days'} | Completed today: ${h.completed_today ? 'Yes' : 'No'} | This week: ${h.completed_this_week} (${weekDays}) | Last 30 days: ${h.completed_last_30d} (${h.completion_rate_30d}%) | All-time total: ${h.total_completed_days} ${h.total_completed_days === 1 ? 'day' : 'days'} | Most missed days: ${h.most_missed_days}`;
          })
          .join('\n');

  const pendingTasksSummary =
    pendingTasks.length === 0
      ? 'None'
      : pendingTasks
          .slice(0, 15)
          .map((t: any) => `"${t.title}" (id: ${t.id}, due: ${t.due_date || todayStr}, priority: ${t.priority || 'medium'})`)
          .join('; ');

  const overdueTasksSummary =
    overdueTasks.length === 0
      ? 'None'
      : overdueTasks
          .slice(0, 10)
          .map((t: any) => `"${t.title}" (due ${t.due_date})`)
          .join(', ');

  const completedTasksSummary =
    completedLast7d.length === 0
      ? '0 completed in last 7 days'
      : `${completedLast7d.length} completed (${completedLast7d
          .slice(0, 10)
          .map((t: any) => `"${t.title}"`)
          .join(', ')})`;

  const remindersSummary =
    reminders.length === 0
      ? '- None scheduled for the next 7 days'
      : reminders
          .map((r) => `- "${r.title}" on ${r.day} (${r.all_day ? 'All-day' : `${r.start_time || '08:00 AM'}${r.end_time ? ` - ${r.end_time}` : ''}`})`)
          .join('\n');

  const countdownsSummary =
    countdowns.length === 0
      ? '- None active'
      : countdowns.map((c) => `- "${c.event_name}" on ${c.target_date}`).join('\n');

  const nextLevelLine =
    userProfile.next_level && userProfile.next_level_title
      ? `Next Level: Level ${userProfile.next_level} (${userProfile.next_level_title}) at ${userProfile.next_level_xp} XP (${userProfile.xp_remaining} XP remaining)`
      : 'Max Level Reached (Level 15 Limitless)';

  const productivityScoreLine = isPro
    ? `Productivity Score: ${productivityScore}/100`
    : 'Productivity Score: Restricted (Free Plan — do NOT disclose or reconstruct any score)';

  const contextText = `
--- CURRENT USER REAL-TIME CONTEXT ---
Date: ${dayOfWeek}, ${todayStr} (Timezone: ${tz})
Level & XP: Level ${userProfile.current_level} — ${userProfile.current_title} | ${userProfile.total_xp} XP | ${nextLevelLine} | Plan: ${userProfile.plan}
${productivityScoreLine}
Focus Time (last 7 days): ${formattedFocus} (${totalFocusMinutes}m across ${sessions7d.length} sessions; previous 7 days: ${prevFocusMinutes}m)
Active Habits (verified live from habit_logs):
${habitsSummary}
Tasks:
- Pending (${pendingTasks.length} total, ${dueTodayCount} due today, ${overdueCount} overdue): ${pendingTasksSummary}
- Overdue (${overdueCount}): ${overdueTasksSummary}
- Completed (last 7 days): ${completedTasksSummary}
Calendar Reminders (Next 7 days):
${remindersSummary}
Active Countdowns:
${countdownsSummary}
Recent Notes:
${notes.length === 0 ? '- None' : notes.map((n) => `- ${n.title}: ${n.content}`).join('\n')}
--------------------------------------
`.trim();

  const snapshot: UserLiveSnapshot = {
    userId,
    tz,
    todayStr,
    dayOfWeek,
    userProfile,
    tasks: {
      pending: pendingTasks.map((t: any) => ({
        id: String(t.id),
        title: String(t.title),
        due_date: t.due_date || null,
        priority: t.priority || 'medium',
      })),
      overdue: overdueTasks.map((t: any) => ({
        id: String(t.id),
        title: String(t.title),
        due_date: t.due_date || null,
        priority: t.priority || 'medium',
      })),
      completedLast7d: completedLast7d.map((t: any) => ({
        id: String(t.id),
        title: String(t.title),
        due_date: t.due_date || null,
        completed_at: t.completed_at || null,
      })),
      dueTodayCount,
      overdueCount,
    },
    habits: habitsAnalytics,
    focus: {
      totalMinutes7d: totalFocusMinutes,
      prev7dMinutes: prevFocusMinutes,
      sessionsCount7d: sessions7d.length,
      formatted7d: formattedFocus,
    },
    reminders,
    countdowns,
    notes,
    contextText,
    warmedAt: Date.now(),
  };

  snapshotCache.set(`${userId}:${tz}`, {
    expiresAt: Date.now() + SNAPSHOT_TTL_MS,
    snapshot,
  });

  return snapshot;
}

export async function buildUserContext(
  supabase: SupabaseClient,
  userId: string,
  timezone: string = 'Asia/Kolkata'
): Promise<string> {
  const snapshot = await buildUserSnapshot(supabase, userId, timezone, true);
  return snapshot.contextText;
}
