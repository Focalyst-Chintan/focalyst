import 'server-only';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import { addDays, daysBetween, localDate, todayIn, utcRange, weekdayIndex } from '../time';
import {
  READ,
  countIn,
  defineTool,
  loadActiveHabits,
  loadBlockingStats,
  loadHabitLogs,
  loadSessions,
} from './shared';
import { getTasksByUser, getNotesByUser, getReportsByUser } from '@/lib/server/azure-db';

export function registerReviewTools(server: McpServer) {
  defineTool(
    server,
    'get_weekly_review',
    {
      title: 'Weekly review',
      description:
        "Get a review of the user's week, Sunday to Saturday: tasks completed, focus time by day, habit consistency, notes created and distraction blocking (when used), plus the saved Focalyst weekly report if there is one. Defaults to last week.",
      inputSchema: z.object({ week: z.enum(['this', 'last']).default('last') }),
      annotations: READ,
    },
    async (args, { sb, userId, tz }) => {
      const today = todayIn(tz);
      const thisWeekStart = addDays(today, -weekdayIndex(today));
      const weekStart = args.week === 'this' ? thisWeekStart : addDays(thisWeekStart, -7);
      const weekEnd = addDays(weekStart, 6);
      const lastCounted = weekEnd < today ? weekEnd : today;
      const range = utcRange(weekStart, weekEnd, tz);

      const [azTasks, azNotes, sessions, habits, logs, reports, blocking] = await Promise.all([
        getTasksByUser(userId, { isCompleted: true }),
        getNotesByUser(userId),
        loadSessions(sb, userId, range),
        loadActiveHabits(sb, userId),
        loadHabitLogs(sb, userId, weekStart),
        getReportsByUser(userId, 10),
        loadBlockingStats(sb, userId, range),
      ]);

      const completedThisWeek = azTasks.filter(
        (t) => t.completed_at && t.completed_at >= range.gte && t.completed_at < range.lt
      );
      const doneCount = completedThisWeek.length;
      const doneTitles = completedThisWeek.slice(0, 15).map((t) => ({ title: t.title }));

      const createdNotes = azNotes.filter(
        (n) => n.created_at >= range.gte && n.created_at < range.lt
      );
      const notesCount = createdNotes.length;
      const voiceCount = createdNotes.filter((n) => (n.note_type || n.type) === 'voice').length;

      const minStart = `${addDays(weekStart, -1)}T00:00:00Z`;
      const maxStart = `${addDays(weekStart, 1)}T23:59:59Z`;
      const savedRow = reports.find((r) => r.start_date >= minStart && r.start_date <= maxStart) ?? null;

      const byDay = new Map<string, number>();
      for (let i = 0; i < 7; i++) byDay.set(addDays(weekStart, i), 0);
      let total = 0;
      for (const s of sessions) {
        total += s.focus_minutes || 0;
        const day = localDate(s.started_at, tz)!;
        if (byDay.has(day)) byDay.set(day, byDay.get(day)! + (s.focus_minutes || 0));
      }

      const saved = savedRow ? { score: savedRow.score, week_summary_text: savedRow.week_summary_text } : null;

      return {
        week_start: weekStart,
        week_end: weekEnd,
        tasks_completed: doneCount,
        completed_titles: doneTitles.map((t) => t.title),
        focus: {
          total_minutes: Math.round(total),
          by_day: [...byDay.entries()].map(([date, minutes]) => ({ date, minutes: Math.round(minutes) })),
        },
        habits: habits.map((h) => {
          // Only days that have happened and that the habit existed for
          const created = localDate(h.created_at, tz) ?? weekStart;
          const first = created > weekStart ? created : weekStart;
          const possible = first > lastCounted ? 0 : daysBetween(first, lastCounted) + 1;
          const done = countIn(logs.get(h.id), weekStart, weekEnd);
          return {
            name: h.name,
            done_days: done,
            possible_days: possible,
            rate_percent: possible ? Math.min(100, Math.round((done / possible) * 100)) : 0,
          };
        }),
        notes_created: notesCount,
        voice_notes_created: voiceCount,
        ...(saved ? { saved_report: { score: saved.score, summary: saved.week_summary_text } } : {}),
        ...(blocking ? { distraction_blocking: blocking } : {}),
      };
    }
  );
}
