import 'server-only';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import { normalizeReminderRows, type ReminderRow } from '@/lib/utils/reminders';
import { getRemindersByUser, upsertReminder } from '@/lib/server/azure-db';
import { McpUserError, PHONE_NOTE } from '../run';
import { addDays, daysBetween, todayIn } from '../time';
import { clip } from '../text';
import { READ, dateSchema, defineTool, writeHints } from './shared';

const MAX_RANGE_DAYS = 90;

const TIME_24H_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

const time24Schema = z
  .string()
  .regex(TIME_24H_RE, 'Use HH:MM, 24 hour');

const REPEAT_VALUES = ['Never', 'Daily', 'Weekly', 'Every 2 Weeks', 'Monthly', 'Yearly', 'Custom'] as const;
const CUSTOM_UNIT_VALUES = ['Daily', 'Weekly', 'Monthly', 'Yearly'] as const;
const TAG_VALUES = ['Work', 'Health', 'Urgent', 'Study', 'Personal'] as const;

const TAG_COLORS: Record<(typeof TAG_VALUES)[number], string> = {
  Work: '#2B6BFF',
  Health: '#10B981',
  Urgent: '#EF4444',
  Study: '#8B5CF6',
  Personal: '#F97316',
};

/** Parse "HH:MM", "HH:MM:SS", or "hh:mm AM/PM" into minutes since midnight, or null. */
function parseTimeToMinutes(raw: unknown): number | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s) return null;

  const ampmMatch = s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)$/i);
  if (ampmMatch) {
    let h = Number(ampmMatch[1]);
    const m = Number(ampmMatch[2]);
    const mod = ampmMatch[3].toUpperCase();
    if (h < 1 || h > 12 || m < 0 || m > 59) return null;
    if (mod === 'PM' && h < 12) h += 12;
    if (mod === 'AM' && h === 12) h = 0;
    return h * 60 + m;
  }

  const h24Match = s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (h24Match) {
    const h = Number(h24Match[1]);
    const m = Number(h24Match[2]);
    if (h < 0 || h > 23 || m < 0 || m > 59) return null;
    return h * 60 + m;
  }

  return null;
}

function formatMinutes24h(mins: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, mins));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function normalizeTime24h(raw: unknown): string | null {
  const mins = parseTimeToMinutes(raw);
  return mins === null ? null : formatMinutes24h(mins);
}

/** Default end time is +1 hour from start_time, capped at 23:59. */
function defaultEndTime(startTime: string): string {
  const mins = parseTimeToMinutes(startTime);
  if (mins === null) return '10:00';
  return formatMinutes24h(Math.min(23 * 60 + 59, mins + 60));
}

/** Parity with CalendarDesktopView.tsx occursOnDate (UTC calendar arithmetic on YYYY-MM-DD). */
function occursOnDate(rem: ReminderRow, targetYMD: string): boolean {
  const originYMD = rem.day;
  if (!originYMD) return false;
  if (originYMD === targetYMD) return true;
  if (targetYMD < originYMD) return false;

  const [origY, origM, origD] = originYMD.split('-').map(Number);
  const [targY, targM, targD] = targetYMD.split('-').map(Number);
  const diffDays = daysBetween(originYMD, targetYMD);

  const rep = String(rem.repeat || 'Never').trim().toLowerCase();
  if (rep === 'never') return false;
  if (rep === 'every day' || rep === 'daily') return true;
  if (rep === 'every week' || rep === 'weekly') return diffDays % 7 === 0;
  if (rep === 'every 2 weeks') return diffDays % 14 === 0;
  if (rep === 'every month' || rep === 'monthly') return origD === targD;
  if (rep === 'every year' || rep === 'yearly') return origD === targD && origM === targM;

  if (rep === 'custom') {
    const every = Math.max(1, Number(rem.custom_every ?? 1));
    const unit = String(rem.custom_unit ?? 'day').toLowerCase();
    if (unit === 'daily' || unit === 'day') return diffDays % every === 0;
    if (unit === 'weekly' || unit === 'week') return diffDays % (every * 7) === 0;
    if (unit === 'monthly' || unit === 'month') {
      const monthsDiff = (targY - origY) * 12 + (targM - origM);
      return monthsDiff >= 0 && monthsDiff % every === 0 && origD === targD;
    }
    if (unit === 'yearly' || unit === 'year') {
      const yearsDiff = targY - origY;
      return yearsDiff >= 0 && yearsDiff % every === 0 && origM === targM && origD === targD;
    }
  }

  return false;
}

export function registerCalendarTools(server: McpServer, { writes }: { writes: boolean }) {
  defineTool(
    server,
    'list_calendar_events',
    {
      title: 'List calendar events',
      description:
        "List the user's calendar events, scheduled time blocks, and reminders (including repeating/recurring reminders) within a date range. Defaults to today through the next 7 days.",
      inputSchema: z.object({
        from: dateSchema.optional().describe('Earliest date, YYYY-MM-DD, defaults to today'),
        to: dateSchema.optional().describe('Latest date, YYYY-MM-DD, defaults to 7 days after from (max 90 days)'),
        limit: z.number().int().min(1).max(50).default(25),
      }),
      annotations: READ,
    },
    async (args, { userId, tz }) => {
      const today = todayIn(tz);
      const from = args.from ?? today;
      const to = args.to ?? addDays(from, 7);

      if (from > to) {
        throw new McpUserError('The start date must be on or before the end date.');
      }
      const span = daysBetween(from, to) + 1;
      if (span > MAX_RANGE_DAYS) {
        throw new McpUserError(`Choose a date range of ${MAX_RANGE_DAYS} days or less.`);
      }

      const rawRows = await getRemindersByUser(userId, { toDate: to });

      const normalized = normalizeReminderRows(rawRows);

      type Occurrence = {
        id: string;
        title: string;
        date: string;
        all_day: boolean;
        start_time: string | null;
        end_time: string | null;
        start_minutes: number;
        repeat: string;
        custom_every: number | null;
        custom_unit: string | null;
        description: string | null;
        tag: string | null;
        is_starred: boolean;
        is_completed: boolean;
      };

      const occurrences: Occurrence[] = [];

      for (const rem of normalized) {
        const repLower = String(rem.repeat || 'Never').trim().toLowerCase();
        const isRepeating = repLower !== 'never';
        const allDay = Boolean(rem.all_day);
        const startNorm = allDay ? null : normalizeTime24h(rem.start_time);
        const endNorm = allDay ? null : normalizeTime24h(rem.end_time);
        const startMinutes = allDay ? -1 : (parseTimeToMinutes(rem.start_time) ?? 24 * 60);

        const pushForDate = (dateYmd: string) => {
          occurrences.push({
            id: String(rem.id ?? ''),
            title: rem.title,
            date: dateYmd,
            all_day: allDay,
            start_time: startNorm,
            end_time: endNorm,
            start_minutes: startMinutes,
            repeat: rem.repeat,
            custom_every: rem.custom_every,
            custom_unit: rem.custom_unit,
            description: clip(typeof rem.description === 'string' ? rem.description : null, 300),
            tag: typeof rem.tag === 'string' ? rem.tag : (typeof rem.category === 'string' ? rem.category : null),
            is_starred: Boolean(rem.is_starred),
            is_completed: Boolean(rem.is_completed),
          });
        };

        if (!isRepeating) {
          if (rem.day >= from && rem.day <= to) {
            pushForDate(rem.day);
          }
          continue;
        }

        const startScan = rem.day > from ? rem.day : from;
        const scanDays = daysBetween(startScan, to) + 1;
        for (let i = 0; i < scanDays; i++) {
          const candidate = addDays(startScan, i);
          if (occursOnDate(rem, candidate)) {
            pushForDate(candidate);
          }
        }
      }

      occurrences.sort((a, b) => {
        if (a.date !== b.date) return a.date < b.date ? -1 : 1;
        if (a.start_minutes !== b.start_minutes) return a.start_minutes - b.start_minutes;
        return a.title.localeCompare(b.title);
      });

      const capped = occurrences.slice(0, args.limit).map((ev) => ({
        id: ev.id,
        title: ev.title,
        date: ev.date,
        all_day: ev.all_day,
        start_time: ev.start_time,
        end_time: ev.end_time,
        repeat: ev.repeat,
        custom_every: ev.custom_every,
        custom_unit: ev.custom_unit,
        description: ev.description,
        tag: ev.tag,
        is_starred: ev.is_starred,
        is_completed: ev.is_completed,
      }));

      return {
        from,
        to,
        events: capped,
        count: capped.length,
        has_more: occurrences.length > args.limit,
      };
    }
  );

  if (!writes) return;

  defineTool(
    server,
    'create_calendar_event',
    {
      title: 'Add a calendar event or reminder',
      description:
        "Add a calendar event, time block, all-day event, or timed/repeating/recurring reminder to the user's Focalyst Calendar (e.g. 'Remind me tomorrow at 4 PM to call the designer' or 'Schedule team sync every Monday at 10 AM'). Use this instead of create_task for scheduled events, time blocks, and reminders. Confirm the details with the user before calling.",
      inputSchema: z.object({
        title: z.string().trim().min(1).max(200),
        date: dateSchema.describe('YYYY-MM-DD in the user time zone'),
        all_day: z.boolean().default(false),
        start_time: time24Schema
          .optional()
          .describe('HH:MM, 24 hour (defaults to 09:00 when all_day is false)'),
        end_time: time24Schema
          .optional()
          .describe('HH:MM, 24 hour (defaults to 1 hour after start_time, capped at 23:59)'),
        repeat: z.enum(REPEAT_VALUES).default('Never'),
        custom_every: z
          .number()
          .int()
          .min(1)
          .max(365)
          .optional()
          .describe('Interval for Custom repeat (required when repeat is Custom)'),
        custom_unit: z
          .enum(CUSTOM_UNIT_VALUES)
          .optional()
          .describe('Unit for Custom repeat (required when repeat is Custom)'),
        description: z.string().max(2000).optional(),
        tag: z.enum(TAG_VALUES).default('Work'),
        is_starred: z.boolean().default(false),
      }),
      annotations: writeHints(false),
    },
    async (args, { userId, tz }) => {
      const today = todayIn(tz);
      if (args.date < addDays(today, -365) || args.date > addDays(today, 3650)) {
        throw new McpUserError('Date must be within 1 year in the past to 10 years ahead.');
      }
      if (args.repeat === 'Custom' && (args.custom_every === undefined || args.custom_unit === undefined)) {
        throw new McpUserError('Custom repeat requires both custom_every and custom_unit.');
      }

      let resolvedStart = '09:00';
      let resolvedEnd = '10:00';

      if (!args.all_day) {
        resolvedStart = args.start_time ?? '09:00';
        resolvedEnd = args.end_time ?? defaultEndTime(resolvedStart);
        if (resolvedEnd <= resolvedStart) {
          throw new McpUserError('End time must be after start time.');
        }
      }

      const customEvery = args.repeat === 'Custom' ? (args.custom_every ?? null) : null;
      const customUnit = args.repeat === 'Custom' ? (args.custom_unit ?? null) : null;

      const row = await upsertReminder(userId, {
        title: args.title,
        day: args.date,
        reminder_date: args.date,
        all_day: args.all_day,
        start_time: resolvedStart,
        end_time: resolvedEnd,
        repeat: args.repeat,
        repeat_mode: args.repeat,
        custom_every: customEvery,
        custom_unit: customUnit,
        custom_frequency: customUnit,
        timezone: tz,
        is_active: true,
        description: args.description?.trim() || null,
        tag: args.tag,
        color: TAG_COLORS[args.tag],
        is_starred: args.is_starred,
        is_completed: false,
      });

      const created = {
        id: row.id,
        title: row.title,
        date: row.day ?? args.date,
        all_day: row.all_day,
        start_time: row.all_day ? null : row.start_time,
        end_time: row.all_day ? null : row.end_time,
        repeat: row.repeat,
        custom_every: row.custom_every,
        custom_unit: row.custom_unit,
        description: row.description,
        tag: row.tag,
        color: row.color,
        is_starred: row.is_starred,
      };

      return { created, note: PHONE_NOTE };
    }
  );
}
