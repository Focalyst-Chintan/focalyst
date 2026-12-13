import 'server-only';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import { McpNotFound } from '../run';
import { localDateTime } from '../time';
import { clip, htmlToText, truncate } from '../text';
import { READ, defineTool, round1 } from './shared';
import { getNotesByUser, getNoteById } from '@/lib/server/azure-db';

type NoteRow = {
  id: string;
  title: string;
  note_type: string;
  folder: string | null;
  tags?: string[] | null;
  created_at: string;
  updated_at: string;
  content: string | null;
  content_text: string | null;
  transcript: string | null;
  duration_seconds: number | null;
};

const isVoice = (n: NoteRow) => n.note_type === 'voice';
const plainText = (n: NoteRow) => (n.content_text?.trim() ? n.content_text.trim() : htmlToText(n.content));
const durationMinutes = (n: NoteRow) => (n.duration_seconds ? round1(n.duration_seconds / 60) : 0);

export function registerNoteTools(server: McpServer) {
  defineTool(
    server,
    'search_notes',
    {
      title: 'Search notes',
      description:
        "Search the user's notes and voice notes by words in the title, text or transcript, or list the most recent ones. Use get_note to read one in full.",
      inputSchema: z.object({
        query: z.string().max(80).optional(),
        type: z.enum(['all', 'text', 'voice']).default('all'),
        folder: z.string().max(60).optional(),
        limit: z.number().int().min(1).max(20).default(10),
      }),
      annotations: READ,
    },
    async (args, { userId, tz }) => {
      const azRows = await getNotesByUser(userId, {
        noteType: args.type !== 'all' ? args.type : undefined,
        folder: args.folder?.trim() || undefined,
        search: args.query?.trim() || undefined,
        limit: args.limit,
      });
      const rows: NoteRow[] = azRows.map((n) => ({
        id: n.id,
        title: n.title,
        note_type: n.note_type || n.type || 'text',
        folder: n.folder ?? null,
        created_at: n.created_at,
        updated_at: n.updated_at,
        content: n.content,
        content_text: n.content_text ?? n.content,
        transcript: n.transcript ?? null,
        duration_seconds: n.duration_seconds ?? null,
      }));
      return {
        notes: rows.map((n) => ({
          id: n.id,
          title: n.title,
          type: isVoice(n) ? 'voice' : 'text',
          folder: n.folder,
          created: localDateTime(n.created_at, tz),
          updated: localDateTime(n.updated_at, tz),
          snippet: clip(isVoice(n) ? htmlToText(n.content) || n.transcript : plainText(n), 200) ?? '',
          ...(isVoice(n) ? { duration_minutes: durationMinutes(n) } : {}),
        })),
        count: rows.length,
      };
    }
  );

  defineTool(
    server,
    'get_note',
    {
      title: 'Read a note',
      description:
        'Read one note in full by its id from search_notes. For voice notes this returns the summary and the transcript.',
      inputSchema: z.object({
        note_id: z.uuid(),
        max_chars: z.number().int().min(1000).max(20000).default(8000),
      }),
      annotations: READ,
    },
    async (args, { userId, tz }) => {
      const azNote = await getNoteById(userId, args.note_id);
      if (!azNote) throw new McpNotFound();
      const n: NoteRow = {
        id: azNote.id,
        title: azNote.title,
        note_type: azNote.note_type || azNote.type || 'text',
        folder: azNote.folder ?? null,
        tags: azNote.tags ?? [],
        created_at: azNote.created_at,
        updated_at: azNote.updated_at,
        content: azNote.content,
        content_text: azNote.content_text ?? azNote.content,
        transcript: azNote.transcript ?? null,
        duration_seconds: azNote.duration_seconds ?? null,
      };

      const base = {
        id: n.id,
        title: n.title,
        type: isVoice(n) ? 'voice' : 'text',
        folder: n.folder,
        tags: n.tags ?? [],
        created: localDateTime(n.created_at, tz),
        updated: localDateTime(n.updated_at, tz),
      };

      if (!isVoice(n)) {
        const body = truncate(plainText(n), args.max_chars);
        return { ...base, text: body.text, truncated: body.truncated };
      }

      // Summary first, then the transcript gets whatever is left of max_chars
      const summary = truncate(htmlToText(n.content), args.max_chars);
      const left = Math.max(0, args.max_chars - summary.text.length);
      const transcript = truncate((n.transcript ?? '').trim(), left);
      return {
        ...base,
        summary: summary.text,
        transcript: transcript.text,
        duration_minutes: durationMinutes(n),
        truncated: summary.truncated || transcript.truncated,
      };
    }
  );
}
