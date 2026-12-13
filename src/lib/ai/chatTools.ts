import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { FREE_TIER_LIMITS } from '@/lib/featureGates';
import { localDateStr } from '@/lib/utils/date';
import {
  computeUserHabitAnalytics,
  resolveHabitByAlias,
} from '@/lib/ai/habitAnalytics';
import { invalidateUserContextCache } from '@/lib/ai/chatContext';
import {
  getHabitsByUser,
  upsertHabit,
  getTasksByUser,
  upsertTask,
  patchTask,
  updateTaskCompletion,
  getRemindersByUser,
  upsertReminder,
  patchReminder,
  getCountdownsByUser,
  upsertCountdown,
} from '@/lib/server/azure-db';

export interface OpenAIToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, any>;
  };
}

/**
 * Trims whitespace and capitalizes the first alphabetic character while preserving
 * uppercase acronyms (USMLE, AI, MRI, SQL) and intentional mixed case.
 */
export function formatItemTitle(raw: unknown): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  return trimmed.replace(/[A-Za-z]/, (ch) => ch.toUpperCase());
}

export const CHAT_TOOLS: OpenAIToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'create_habit',
      description:
        'Creates a new habit in the user habit tracker. Always call this when the user asks to add, create, or start a habit. If the user specifies a time or time range (e.g., "6 p.m. to 7 p.m."), pass reminder_time in 24-hour HH:MM:00 format, reminder_enabled: true, and duration_minutes.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Concise name of the habit (e.g., "Running").' },
          frequency: {
            type: 'string',
            enum: ['daily', 'custom'],
            description: 'Habit frequency. Use "daily" for every day / every morning.',
          },
          custom_days: {
            type: 'array',
            items: { type: 'integer' },
            description: 'Array of day numbers 0=Sun..6=Sat when frequency is "custom".',
          },
          icon: { type: 'string', description: 'Single emoji icon for the habit.' },
          color: { type: 'string', description: 'Hex color string (e.g., "#3B82F6").' },
          reminder_time: {
            type: 'string',
            description: 'Start/reminder time in 24-hour HH:MM:00 format (e.g., "18:00:00").',
          },
          reminder_enabled: {
            type: 'boolean',
            description: 'Set true whenever the user specified a reminder or time for this habit.',
          },
          duration_minutes: {
            type: 'integer',
            description: 'Optional duration in minutes if the user specifies a time range (e.g. 60 for 6pm to 7pm).',
          },
        },
        required: ['name'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_task',
      description:
        'Creates a single new task in the user planner. Default due_date to today unless specified. If creating 2 or more tasks, always use create_tasks instead.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Concise task title.' },
          description: { type: 'string', description: 'Optional task notes.' },
          due_date: { type: 'string', description: 'Due date in YYYY-MM-DD format (or "today"/"tomorrow").' },
          due_time: { type: 'string', description: 'Due time (e.g., "14:00:00" or "2:00 PM").' },
          start_time: { type: 'string', description: 'Start time in 24h HH:MM:00 or 12h format if scheduled.' },
          end_time: { type: 'string', description: 'End time in 24h HH:MM:00 or 12h format if scheduled.' },
          reminder_enabled: {
            type: 'boolean',
            description: 'Set true if the user asked to be reminded for this task.',
          },
          priority: { type: 'string', enum: ['high', 'medium', 'low'] },
          tags: { type: 'array', items: { type: 'string' } },
        },
        required: ['title'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_tasks',
      description:
        'Batch creates 1 to 20 tasks in the user planner in a single database write. Always use this tool whenever the user asks to add 2 or more tasks, a to-do list, or confirms a multi-task schedule.',
      parameters: {
        type: 'object',
        properties: {
          tasks: {
            type: 'array',
            description: 'Array of 1 to 20 tasks to insert.',
            items: {
              type: 'object',
              properties: {
                title: { type: 'string', description: 'Concise task title.' },
                description: { type: 'string', description: 'Optional task notes.' },
                due_date: { type: 'string', description: 'Due date in YYYY-MM-DD format (or "today"/"tomorrow").' },
                due_time: { type: 'string', description: 'Due time (e.g., "14:00:00" or "2:00 PM").' },
                start_time: { type: 'string', description: 'Start time if scheduled.' },
                end_time: { type: 'string', description: 'End time if scheduled.' },
                reminder_enabled: { type: 'boolean' },
                priority: { type: 'string', enum: ['high', 'medium', 'low'] },
                tags: { type: 'array', items: { type: 'string' } },
              },
              required: ['title'],
            },
          },
        },
        required: ['tasks'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'complete_task',
      description: 'Marks an existing active task as completed in the user planner.',
      parameters: {
        type: 'object',
        properties: {
          task_id: { type: 'string', description: 'UUID of the task if known.' },
          title: { type: 'string', description: 'Title of the task to complete if UUID is not known.' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_task',
      description:
        'Updates an existing task in the user planner (title, due_date, priority, start_time, end_time, tags, or reminder_enabled). Use this when the user follows up with time, priority, or reminder details for an existing task—never create a duplicate.',
      parameters: {
        type: 'object',
        properties: {
          task_id: { type: 'string', description: 'UUID of the task if known.' },
          match_title: {
            type: 'string',
            description: 'Title of the existing task to update if task_id is not known.',
          },
          title: { type: 'string', description: 'New title.' },
          due_date: { type: 'string', description: 'New due date in YYYY-MM-DD format.' },
          start_time: { type: 'string', description: 'Start time (e.g. "17:00:00" or "5:00 PM").' },
          end_time: { type: 'string', description: 'End time (e.g. "18:00:00" or "6:00 PM").' },
          reminder_enabled: { type: 'boolean', description: 'Set true to enable task reminder notifications.' },
          priority: { type: 'string', enum: ['high', 'medium', 'low'] },
          tags: { type: 'array', items: { type: 'string' } },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_calendar_event',
      description:
        'Creates a calendar event or reminder in the Plan tab Calendar. Requires a starting time (do not guess a random start time if the user omitted it—ask for the start time first). If start_time is provided without end_time, defaults end_time to 1 hour later.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Event or reminder title.' },
          day: { type: 'string', description: 'Event date in YYYY-MM-DD format (or "today"/"tomorrow").' },
          start_time: { type: 'string', description: 'Event start time, e.g., "11:00 AM" or "08:00 PM".' },
          end_time: { type: 'string', description: 'Event end time, e.g., "12:00 PM" or "09:00 PM".' },
          all_day: { type: 'boolean', description: 'Whether the event is all-day.' },
          repeat: {
            type: 'string',
            enum: ['Never', 'Daily', 'Weekly', 'Monthly'],
            description: 'Repeat frequency, defaults to Never.',
          },
          has_explicit_end_time: {
            type: 'boolean',
            description: 'True if the user explicitly specified an end time or duration, false if defaulted.',
          },
        },
        required: ['title', 'day', 'start_time'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_calendar_event',
      description:
        'Updates an existing calendar event or reminder in the Plan tab Calendar (start_time, end_time, day, title, all_day, or repeat). Use when the user replies to adjust duration or timing.',
      parameters: {
        type: 'object',
        properties: {
          event_id: { type: 'string', description: 'UUID of the reminder if known.' },
          match_title: {
            type: 'string',
            description: 'Title of the existing reminder to update if event_id is not known.',
          },
          title: { type: 'string', description: 'Updated reminder title.' },
          day: { type: 'string', description: 'Updated date in YYYY-MM-DD format.' },
          start_time: { type: 'string', description: 'Updated start time, e.g., "11:00 AM".' },
          end_time: { type: 'string', description: 'Updated end time, e.g., "01:00 PM".' },
          all_day: { type: 'boolean' },
          repeat: { type: 'string', enum: ['Never', 'Daily', 'Weekly', 'Monthly'] },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_countdown',
      description: 'Creates an event countdown for a verified target date.',
      parameters: {
        type: 'object',
        properties: {
          event_name: { type: 'string', description: 'Name of the countdown event.' },
          target_date: { type: 'string', description: 'Exact target date in YYYY-MM-DD format.' },
          color: { type: 'string', description: 'Hex color string for the countdown card.' },
          icon: { type: 'string', description: 'Emoji icon for the event.' },
        },
        required: ['event_name', 'target_date'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_habit_analytics',
      description:
        'Computes real-time habit analytics from habit_logs for a specific habit (supports natural-language aliases like "gym" -> "Workouts") or all active habits: live current streak, longest streak, Mon-Sun weekly breakdown, 30d completion rate, all-time total days, and recurring missed weekdays.',
      parameters: {
        type: 'object',
        properties: {
          habit_name: {
            type: 'string',
            description: 'Optional habit name or casual alias (e.g., "gym", "Workouts", "reading"). Omit to analyze all active habits.',
          },
          days: {
            type: 'integer',
            description: 'Lookback window in days (default 30, max 90).',
          },
        },
      },
    },
  },
];

export const PURE_MUTATION_TOOLS = new Set([
  'create_habit',
  'create_task',
  'create_tasks',
  'complete_task',
  'update_task',
  'create_calendar_event',
  'update_calendar_event',
  'create_countdown',
]);

export function getMutatedDomainForTool(toolName: string): 'tasks' | 'reminders' | 'habits' | 'countdowns' | null {
  switch (toolName) {
    case 'create_task':
    case 'create_tasks':
    case 'complete_task':
    case 'update_task':
      return 'tasks';
    case 'create_habit':
      return 'habits';
    case 'create_calendar_event':
    case 'update_calendar_event':
      return 'reminders';
    case 'create_countdown':
      return 'countdowns';
    default:
      return null;
  }
}

const FREE_PLANS = new Set(['', 'free', 'none', 'expired', 'cancelled', 'canceled', 'inactive']);
const PERMANENT_PLANS = new Set(['lifetime']);

export function isProPlan(plan?: string | null, expiresAt?: string | null, now = Date.now()): boolean {
  const p = (plan ?? '').trim().toLowerCase();
  if (FREE_PLANS.has(p)) return false;
  if (PERMANENT_PLANS.has(p)) return true;
  if (!expiresAt) return true;
  const end = new Date(expiresAt).getTime();
  return Number.isNaN(end) || end >= now;
}

export function getLocalDateInTz(tz: string, offsetDays = 0): string {
  const d = new Date(Date.now() + offsetDays * 86400000);
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(d);
  } catch {
    return localDateStr(d);
  }
}

export function sanitizeDate(rawDate: unknown, tz: string): string | null {
  if (!rawDate || typeof rawDate !== 'string') return null;
  const trimmed = rawDate.trim().toLowerCase();
  if (!trimmed || trimmed === 'null' || trimmed === 'undefined' || trimmed === 'none') return null;
  if (trimmed === 'today') return getLocalDateInTz(tz, 0);
  if (trimmed === 'tomorrow') return getLocalDateInTz(tz, 1);
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const parsed = Date.parse(rawDate);
  if (!Number.isNaN(parsed)) return new Date(parsed).toISOString().split('T')[0];
  return null;
}

export function sanitizeTime(rawTime: unknown): string | null {
  if (!rawTime || typeof rawTime !== 'string') return null;
  let trimmed = rawTime.trim();
  if (!trimmed || ['null', 'undefined', 'none'].includes(trimmed.toLowerCase())) return null;

  const rangeSplit = trimmed.split(/\s*(?:to|-|–|—)\s*/i);
  if (rangeSplit.length > 1 && rangeSplit[0]) {
    trimmed = rangeSplit[0].trim();
  }

  const normalizedAmPm = trimmed.replace(/\./g, '');
  const ampmMatch = normalizedAmPm.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/i);
  if (ampmMatch) {
    let hours = parseInt(ampmMatch[1], 10);
    const mins = ampmMatch[2] ? parseInt(ampmMatch[2], 10) : 0;
    const isPm = ampmMatch[3].toLowerCase() === 'pm';
    if (isPm && hours < 12) hours += 12;
    if (!isPm && hours === 12) hours = 0;
    return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:00`;
  }

  if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(trimmed)) {
    const parts = trimmed.split(':');
    const h = String(parseInt(parts[0], 10)).padStart(2, '0');
    const m = parts[1].padStart(2, '0');
    const s = (parts[2] || '00').padStart(2, '0');
    return `${h}:${m}:${s}`;
  }

  return null;
}

/**
 * Extracts duration in minutes when a time range like "6 p.m. to 7 p.m." is passed.
 */
function inferDurationFromTimeRange(rawTime: unknown): number | null {
  if (!rawTime || typeof rawTime !== 'string') return null;
  const parts = rawTime.trim().split(/\s*(?:to|-|–|—)\s*/i);
  if (parts.length < 2 || !parts[0] || !parts[1]) return null;
  const start24 = sanitizeTime(parts[0]);
  const end24 = sanitizeTime(parts[1]);
  if (!start24 || !end24) return null;
  const [sh, sm] = start24.split(':').map(Number);
  const [eh, em] = end24.split(':').map(Number);
  let diff = eh * 60 + em - (sh * 60 + sm);
  if (diff <= 0) diff += 24 * 60;
  return diff > 0 && diff <= 720 ? diff : null;
}

/**
 * Computes an ISO timestamp for `tasks.reminder_time` (what `TaskForm.tsx` checks for `Get reminders`).
 */
function buildTaskReminderIso(dueDateYmd: string, startTime24: string | null): string {
  const timeStr = startTime24 || '09:00:00';
  const candidate = new Date(`${dueDateYmd}T${timeStr}`);
  if (!Number.isNaN(candidate.getTime())) {
    return candidate.toISOString();
  }
  return new Date().toISOString();
}

export function formatReminderTime12h(rawTime: unknown, fallback = '08:00 AM'): {
  start12h: string;
  end12h: string;
  hour24: number;
  minute: number;
} {
  const time24 = sanitizeTime(rawTime);
  let h = 8;
  let m = 0;
  if (time24) {
    const [hh, mm] = time24.split(':').map(Number);
    if (!Number.isNaN(hh)) h = hh;
    if (!Number.isNaN(mm)) m = mm;
  } else if (fallback) {
    const fb24 = sanitizeTime(fallback);
    if (fb24) {
      const [hh, mm] = fb24.split(':').map(Number);
      if (!Number.isNaN(hh)) h = hh;
      if (!Number.isNaN(mm)) m = mm;
    }
  }

  const to12 = (hour24Val: number, minVal: number) => {
    const normH = ((hour24Val % 24) + 24) % 24;
    const displayH = normH === 0 ? 12 : normH > 12 ? normH - 12 : normH;
    const ampm = normH >= 12 ? 'PM' : 'AM';
    return `${String(displayH).padStart(2, '0')}:${String(minVal).padStart(2, '0')} ${ampm}`;
  };

  return {
    start12h: to12(h, m),
    end12h: to12((h + 1) % 24, m),
    hour24: h,
    minute: m,
  };
}

function isMissingColumnError(err: any): boolean {
  const msg = String(err?.message || '').toLowerCase();
  const code = String(err?.code || '');
  return code === 'PGRST204' || msg.includes('column') || msg.includes('schema cache');
}

export interface ChatToolExecutionContext {
  userId: string;
  supabase: SupabaseClient;
  tz: string;
  isPro: boolean;
}

export async function executeChatTool(
  toolName: string,
  rawArgs: Record<string, any>,
  ctx: ChatToolExecutionContext
): Promise<{ ok: boolean; [key: string]: any }> {
  const { userId, supabase, tz, isPro } = ctx;
  const { user_id: _ignored1, userId: _ignored2, ...args } =
    rawArgs && typeof rawArgs === 'object' ? rawArgs : {};

  try {
    switch (toolName) {
      case 'create_habit': {
        const habitName = formatItemTitle(args?.name);
        if (!habitName) {
          return { ok: false, error: 'Habit name is required.' };
        }

        const existingHabits = await getHabitsByUser(userId, true);
        if (!isPro && existingHabits.length >= FREE_TIER_LIMITS.habits) {
          return {
            ok: false,
            error: `Free plan limit reached: Free accounts support up to ${FREE_TIER_LIMITS.habits} active habits. Upgrade to Pro for unlimited habits.`,
          };
        }

        const isDaily = args?.frequency !== 'custom';
        const customDays = isDaily
          ? null
          : Array.isArray(args?.custom_days)
            ? args.custom_days
                .map((d: any) => Number(d))
                .filter((d: number) => Number.isInteger(d) && d >= 0 && d <= 6)
            : [];

        const parsedReminderTime = sanitizeTime(args?.reminder_time);
        const reminderEnabled =
          Boolean(args?.reminder_enabled) || Boolean(parsedReminderTime);
        const finalReminderTime = reminderEnabled ? (parsedReminderTime || '08:00:00') : null;
        const inferredDuration =
          typeof args?.duration_minutes === 'number' && args.duration_minutes > 0
            ? Math.round(args.duration_minutes)
            : inferDurationFromTimeRange(args?.reminder_time);

        const nextPosition = existingHabits.reduce(
          (max, h) => Math.max(max, typeof h.position === 'number' ? h.position + 1 : 0),
          0
        );

        const created = await upsertHabit(userId, {
          name: habitName,
          frequency: isDaily ? 'daily' : 'custom',
          custom_days: customDays,
          icon: typeof args?.icon === 'string' && args.icon.trim() ? args.icon.trim() : '🎯',
          color: typeof args?.color === 'string' && args.color.trim() ? args.color.trim() : '#3B82F6',
          reminder_time: finalReminderTime,
          current_streak: 0,
          longest_streak: 0,
          is_active: true,
          position: nextPosition,
          ...(inferredDuration && inferredDuration > 0 ? { duration_minutes: inferredDuration } : {}),
        });
        invalidateUserContextCache(userId);
        return { ok: true, habit: created };
      }

      case 'create_task': {
        const title = formatItemTitle(args?.title || args?.name);
        if (!title) {
          return { ok: false, error: 'Task title is required.' };
        }

        const rawPriority = typeof args?.priority === 'string' ? args.priority.toLowerCase().trim() : '';
        const hasExplicitPriority = ['high', 'medium', 'low'].includes(rawPriority);
        const priority = hasExplicitPriority ? rawPriority : 'medium';

        const dueDate = sanitizeDate(args?.due_date, tz) ?? getLocalDateInTz(tz, 0);
        const startTime = sanitizeTime(args?.start_time);
        const endTime = sanitizeTime(args?.end_time);
        const reminderEnabled = Boolean(args?.reminder_enabled);
        const reminderTimeIso = reminderEnabled ? buildTaskReminderIso(dueDate, startTime) : null;

        const data = await upsertTask(userId, {
          id: crypto.randomUUID(),
          title,
          description: typeof args?.description === 'string' && args.description.trim() ? args.description.trim() : null,
          due_date: dueDate,
          due_time: sanitizeTime(args?.due_time),
          start_time: startTime,
          end_time: endTime,
          reminder_time: reminderTimeIso,
          priority,
          tags: Array.isArray(args?.tags) ? args.tags : [],
          is_completed: false,
          position: 0,
        });
        invalidateUserContextCache(userId);
        return {
          ok: true,
          task: data,
          missingOptionalFields: {
            time: !startTime && !endTime,
            priority: !hasExplicitPriority,
            reminder: !reminderEnabled,
          },
        };
      }

      case 'create_tasks': {
        const rawList = Array.isArray(args?.tasks) ? args.tasks : [];
        const validItems = rawList
          .slice(0, 20)
          .map((item: any, idx: number) => {
            const title = formatItemTitle(item?.title || item?.name);
            if (!title) return null;
            const rawPriority = typeof item?.priority === 'string' ? item.priority.toLowerCase().trim() : '';
            const priority = ['high', 'medium', 'low'].includes(rawPriority) ? rawPriority : 'medium';
            const dueDate = sanitizeDate(item?.due_date, tz) ?? getLocalDateInTz(tz, 0);
            const startTime = sanitizeTime(item?.start_time);
            const endTime = sanitizeTime(item?.end_time);
            const reminderTimeIso = item?.reminder_enabled
              ? buildTaskReminderIso(dueDate, startTime)
              : null;

            return {
              id: crypto.randomUUID(),
              user_id: userId,
              title,
              description:
                typeof item?.description === 'string' && item.description.trim()
                  ? item.description.trim()
                  : null,
              due_date: dueDate,
              due_time: sanitizeTime(item?.due_time),
              start_time: startTime,
              end_time: endTime,
              reminder_time: reminderTimeIso,
              priority,
              tags: Array.isArray(item?.tags) ? item.tags : [],
              is_completed: false,
              position: idx,
            };
          })
          .filter(Boolean) as Record<string, any>[];

        if (validItems.length === 0) {
          return { ok: false, error: 'At least one valid task title is required.' };
        }

        const createdTasks = await Promise.all(
          validItems.map((item) => upsertTask(userId, item as any))
        );
        invalidateUserContextCache(userId);
        return { ok: true, tasks: createdTasks, count: createdTasks.length };
      }

      case 'complete_task': {
        let taskId = typeof args?.task_id === 'string' ? args.task_id.trim() : '';
        if (!taskId && typeof args?.title === 'string' && args.title.trim()) {
          const openTasks = await getTasksByUser(userId, { isCompleted: false });
          const needle = args.title.trim().toLowerCase();
          const match = openTasks.find((t) => t.title.toLowerCase().includes(needle));
          if (match) taskId = match.id;
        }

        if (!taskId) {
          return { ok: false, error: 'Could not find a matching active task to complete.' };
        }

        const data = await updateTaskCompletion(userId, taskId, true);
        if (!data) {
          return { ok: false, error: 'Failed to complete task.' };
        }
        invalidateUserContextCache(userId);
        return { ok: true, task: data };
      }

      case 'update_task': {
        let taskId = typeof args?.task_id === 'string' ? args.task_id.trim() : '';
        let existingTask: any = null;
        const allUserTasks = await getTasksByUser(userId);

        if (taskId) {
          existingTask = allUserTasks.find((t) => t.id === taskId) || null;
        } else if (typeof args?.match_title === 'string' && args.match_title.trim()) {
          const needle = args.match_title.trim().toLowerCase();
          const match = allUserTasks.find((t) => !t.is_completed && t.title.toLowerCase().includes(needle));
          if (match) {
            existingTask = match;
            taskId = match.id;
          }
        } else {
          const latest = allUserTasks.find((t) => !t.is_completed);
          if (latest) {
            existingTask = latest;
            taskId = latest.id;
          }
        }

        if (!taskId) {
          return { ok: false, error: 'Could not find the task to update.' };
        }

        const updatePayload: Record<string, any> = {};
        if (typeof args?.title === 'string' && args.title.trim()) {
          updatePayload.title = formatItemTitle(args.title);
        }
        const dueDate = sanitizeDate(args?.due_date, tz);
        if (dueDate) updatePayload.due_date = dueDate;
        const startTime = sanitizeTime(args?.start_time);
        if (startTime) updatePayload.start_time = startTime;
        const endTime = sanitizeTime(args?.end_time);
        if (endTime) updatePayload.end_time = endTime;
        if (typeof args?.priority === 'string' && ['high', 'medium', 'low'].includes(args.priority.toLowerCase())) {
          updatePayload.priority = args.priority.toLowerCase();
        }
        if (Array.isArray(args?.tags)) {
          updatePayload.tags = args.tags;
        }
        if (typeof args?.reminder_enabled === 'boolean') {
          if (args.reminder_enabled) {
            const effectiveDue = dueDate || existingTask?.due_date || getLocalDateInTz(tz, 0);
            const effectiveStart = startTime || existingTask?.start_time || '09:00:00';
            updatePayload.reminder_time = buildTaskReminderIso(effectiveDue, effectiveStart);
          } else {
            updatePayload.reminder_time = null;
          }
        }

        const data = await patchTask(userId, taskId, updatePayload);
        if (!data) {
          return { ok: false, error: 'Failed to update task.' };
        }
        invalidateUserContextCache(userId);
        return { ok: true, task: data };
      }

      case 'create_calendar_event': {
        const title = formatItemTitle(args?.title);
        const day = sanitizeDate(args?.day, tz) ?? getLocalDateInTz(tz, 0);
        if (!title || !day) {
          return { ok: false, error: 'Event title and valid day (YYYY-MM-DD) are required.' };
        }

        const { start12h, end12h } = formatReminderTime12h(args?.start_time, '08:00 AM');
        const hasExplicitEnd =
          Boolean(args?.has_explicit_end_time) ||
          (typeof args?.end_time === 'string' && args.end_time.trim().length > 0);
        const resolvedEnd12h =
          typeof args?.end_time === 'string' && args.end_time.trim()
            ? formatReminderTime12h(args.end_time, end12h).start12h
            : end12h;
        const repeatVal =
          typeof args?.repeat === 'string' && ['Never', 'Daily', 'Weekly', 'Monthly'].includes(args.repeat)
            ? args.repeat
            : 'Never';

        const createdEvent = await upsertReminder(userId, {
          title,
          description: typeof args?.description === 'string' && args.description.trim() ? args.description.trim() : null,
          day,
          reminder_date: day,
          start_time: start12h,
          end_time: resolvedEnd12h,
          all_day: Boolean(args?.all_day),
          repeat: repeatVal,
          repeat_mode: repeatVal,
          timezone: tz,
          is_active: true,
          color: '#2B6BFF',
          tag: 'Work',
          is_completed: false,
          is_starred: false,
        });
        invalidateUserContextCache(userId);
        return {
          ok: true,
          event: createdEvent,
          needsDurationFollowUp: !hasExplicitEnd && !Boolean(args?.all_day),
        };
      }

      case 'update_calendar_event': {
        let eventId = typeof args?.event_id === 'string' ? args.event_id.trim() : '';
        let existingEvent: any = null;
        const userReminders = await getRemindersByUser(userId);

        if (eventId) {
          existingEvent = userReminders.find((r) => r.id === eventId) || null;
        } else if (typeof args?.match_title === 'string' && args.match_title.trim()) {
          const needle = args.match_title.trim().toLowerCase();
          const match = userReminders.find((r) => r.title.toLowerCase().includes(needle));
          if (match) {
            existingEvent = match;
            eventId = match.id;
          }
        } else if (userReminders.length > 0) {
          existingEvent = userReminders[userReminders.length - 1];
          eventId = existingEvent.id;
        }

        if (!eventId) {
          return { ok: false, error: 'Could not find the calendar reminder to update.' };
        }

        const updatePayload: Record<string, any> = {};
        if (typeof args?.title === 'string' && args.title.trim()) {
          updatePayload.title = formatItemTitle(args.title);
        }
        const day = sanitizeDate(args?.day, tz);
        if (day) {
          updatePayload.day = day;
          updatePayload.reminder_date = day;
        }
        if (typeof args?.start_time === 'string' && args.start_time.trim()) {
          const { start12h, end12h } = formatReminderTime12h(args.start_time, '08:00 AM');
          updatePayload.start_time = start12h;
          if (!args?.end_time) {
            updatePayload.end_time = end12h;
          }
        }
        if (typeof args?.end_time === 'string' && args.end_time.trim()) {
          updatePayload.end_time = formatReminderTime12h(
            args.end_time,
            existingEvent?.end_time || '09:00 AM'
          ).start12h;
        }
        if (typeof args?.all_day === 'boolean') {
          updatePayload.all_day = args.all_day;
        }
        if (typeof args?.repeat === 'string' && ['Never', 'Daily', 'Weekly', 'Monthly'].includes(args.repeat)) {
          updatePayload.repeat = args.repeat;
          updatePayload.repeat_mode = args.repeat;
        }

        const data = await patchReminder(userId, eventId, updatePayload);
        if (!data) {
          return { ok: false, error: 'Failed to update calendar event.' };
        }
        invalidateUserContextCache(userId);
        return { ok: true, event: data };
      }

      case 'create_countdown': {
        const eventName = formatItemTitle(args?.event_name);
        const targetDate = sanitizeDate(args?.target_date, tz);
        if (!eventName || !targetDate) {
          return { ok: false, error: 'event_name and valid target_date (YYYY-MM-DD) are required.' };
        }

        if (!isPro) {
          const activeCountdowns = await getCountdownsByUser(userId, true);
          if (activeCountdowns.length >= FREE_TIER_LIMITS.countdowns) {
            return {
              ok: false,
              error: `Free plan limit reached: Free accounts support ${FREE_TIER_LIMITS.countdowns} active countdown. Upgrade to Pro for unlimited countdowns.`,
            };
          }
        }

        const data = await upsertCountdown(userId, {
          event_name: eventName,
          target_date: targetDate,
          icon: typeof args?.icon === 'string' && args.icon.trim() ? args.icon.trim() : '📅',
          color: typeof args?.color === 'string' && args.color.trim() ? args.color.trim() : '#2563EB',
          is_active: true,
        });
        invalidateUserContextCache(userId);
        return { ok: true, countdown: data };
      }

      case 'get_habit_analytics': {
        const days = typeof args?.days === 'number' ? Math.max(7, Math.min(90, args.days)) : 30;
        const allHabits = await computeUserHabitAnalytics(supabase, userId, tz, days);
        if (allHabits.length === 0) {
          return {
            ok: true,
            total_active_habits: 0,
            habits: [],
            message: 'The user currently has 0 active habits tracked in Focalyst.',
          };
        }

        const rawQuery = typeof args?.habit_name === 'string' ? args.habit_name.trim() : '';
        if (rawQuery) {
          const { matched, candidates } = resolveHabitByAlias(allHabits, rawQuery);
          return {
            ok: true,
            queried_name: rawQuery,
            matched_habit: matched,
            candidate_habits: candidates,
            all_active_habit_names: allHabits.map((h) => h.name),
            all_habits: matched ? undefined : allHabits,
          };
        }

        return {
          ok: true,
          total_active_habits: allHabits.length,
          habits: allHabits,
        };
      }

      default:
        return { ok: false, error: `Unknown tool: ${toolName}` };
    }
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Tool execution failed.' };
  }
}
