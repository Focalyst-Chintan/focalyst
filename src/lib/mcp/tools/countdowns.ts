import 'server-only';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import { McpUserError, PHONE_NOTE } from '../run';
import { daysBetween, todayIn } from '../time';
import { getCountdownsByUser, upsertCountdown } from '@/lib/server/azure-db';
import { READ, dateSchema, defineTool, writeHints } from './shared';

export function registerCountdownTools(server: McpServer, { writes }: { writes: boolean }) {
  defineTool(
    server,
    'list_countdowns',
    {
      title: 'List countdowns',
      description:
        "List the user's active countdowns to upcoming dates such as exams or trips, with days left. Past countdowns are included only if asked.",
      inputSchema: z.object({ include_past: z.boolean().default(false) }),
      annotations: READ,
    },
    async (args, { userId, tz }) => {
      const today = todayIn(tz);
      const azCountdowns = await getCountdownsByUser(userId, true);
      const rows = azCountdowns
        .filter((c) => args.include_past || c.target_date >= today)
        .map((c) => ({
          id: c.id,
          event_name: c.event_name,
          icon: c.icon,
          target_date: c.target_date,
        }));
      return {
        countdowns: rows.map((c) => ({
          id: c.id,
          name: c.event_name,
          icon: c.icon,
          date: c.target_date,
          days_left: daysBetween(today, c.target_date),
        })),
      };
    }
  );

  if (!writes) return;

  defineTool(
    server,
    'create_countdown',
    {
      title: 'Add a countdown',
      description:
        'Add a countdown to a date that is today or later, such as an exam or a trip, with an optional emoji icon. Confirm the details with the user before calling.',
      inputSchema: z.object({
        name: z.string().trim().min(1).max(80),
        date: dateSchema.describe('YYYY-MM-DD, today or later'),
        icon: z.string().trim().max(16).optional().describe('One emoji'),
      }),
      annotations: writeHints(false),
    },
    async (args, { userId, tz }) => {
      const today = todayIn(tz);
      if (args.date < today) {
        throw new McpUserError('Countdown date must be today or later.');
      }
      const active = await getCountdownsByUser(userId, true);
      if (active.length >= 50) {
        throw new McpUserError('You have reached the maximum of 50 active countdowns.');
      }
      const row = await upsertCountdown(userId, {
        event_name: args.name,
        target_date: args.date,
        icon: args.icon || null,
        is_active: true,
      });
      return {
        created: { id: row.id, name: row.event_name, date: row.target_date, icon: row.icon },
        note: PHONE_NOTE,
      };
    }
  );
}
