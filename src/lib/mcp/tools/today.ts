import 'server-only';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import { addDays, daysBetween, hhmm, todayIn, utcRange, weekdayName } from '../time';
import {
  READ,
  defineTool,
  loadActiveHabits,
  loadHabitLogs,
  loadSessions,
  streakOf,
  type TaskOut,
} from './shared';
import { getUserProfile, getTasksByUser, getCountdownsByUser } from '@/lib/server/azure-db';

export function registerTodayTools(server: McpServer) {
  defineTool(
    server,
    'get_today',
    {
      title: 'Today in Focalyst',
      description:
        "Get a snapshot of the user's day: overdue, today's and upcoming tasks, habits with today's status and streaks, today's focus minutes and the next countdowns. Use this first for any question about the user's day or plan.",
      inputSchema: z.object({}),
      annotations: READ,
    },
    async (_args, { sb, userId, tz }) => {
      const today = todayIn(tz);
      const weekAhead = addDays(today, 7);
      const todayRange = utcRange(today, today, tz);

      const [prof, allTasks, azCountdowns, habits, logs, sessions] = await Promise.all([
        getUserProfile(userId),
        getTasksByUser(userId),
        getCountdownsByUser(userId, true),
        loadActiveHabits(sb, userId),
        loadHabitLogs(sb, userId, addDays(today, -400)),
        loadSessions(sb, userId, todayRange),
      ]);

      const profile = { full_name: prof?.full_name || null };
      const openTasks: TaskOut[] = allTasks
        .filter((t) => !t.is_completed && t.due_date && t.due_date <= weekAhead)
        .sort((a, b) => (a.due_date! < b.due_date! ? -1 : a.due_date! > b.due_date! ? 1 : 0))
        .slice(0, 40)
        .map((t) => ({
          id: t.id,
          title: t.title,
          due_date: t.due_date,
          due_time: t.due_time,
          priority: t.priority,
        }));
      const noDate = allTasks.filter((t) => !t.is_completed && !t.due_date).length;
      const doneToday = allTasks.filter(
        (t) => t.is_completed && t.completed_at && t.completed_at >= todayRange.gte && t.completed_at < todayRange.lt
      ).length;
      const countdowns = azCountdowns
        .filter((c) => c.target_date >= today)
        .sort((a, b) => (a.target_date < b.target_date ? -1 : 1))
        .slice(0, 5)
        .map((c) => ({ id: c.id, event_name: c.event_name, target_date: c.target_date }));

      const tasks = openTasks;
      const toTask = (t: TaskOut): TaskOut => ({
        id: t.id,
        title: t.title,
        due_date: t.due_date,
        due_time: hhmm(t.due_time),
        priority: t.priority,
      });

      return {
        date: today,
        weekday: weekdayName(today),
        name: profile?.full_name?.trim() || null,
        tasks: {
          overdue: tasks.filter((t) => t.due_date! < today).map(toTask),
          today: tasks.filter((t) => t.due_date === today).map(toTask),
          upcoming_7_days: tasks.filter((t) => t.due_date! > today).map(toTask),
          no_date_count: noDate,
          completed_today_count: doneToday,
        },
        habits: habits.map((h) => ({
          id: h.id,
          name: h.name,
          icon: h.icon,
          done_today: logs.get(h.id)?.has(today) ?? false,
          streak: streakOf(logs.get(h.id), today, h),
        })),
        focus_today_minutes: Math.round(sessions.reduce((sum, s) => sum + (s.focus_minutes || 0), 0)),
        countdowns: (countdowns as { id: string; event_name: string; target_date: string }[]).map(
          (c) => ({ id: c.id, name: c.event_name, date: c.target_date, days_left: daysBetween(today, c.target_date) })
        ),
      };
    }
  );
}
