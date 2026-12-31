import 'server-only';
import { NextRequest, NextResponse } from 'next/server';
import { requireUser, originAllowed, corsHeaders } from '@/lib/server/auth';
import {
  streamChatWithTools,
  encodeSSEEvent,
  type ChatMessageParam,
  type ChatSSEEvent,
} from '@/lib/ai/providers';
import {
  CHAT_TOOLS,
  executeChatTool,
  isProPlan,
  formatReminderTime12h,
  getLocalDateInTz,
  formatItemTitle,
} from '@/lib/ai/chatTools';
import { buildUserSnapshot } from '@/lib/ai/chatContext';
import { AI_PERSONA_COMPACT } from '@/lib/ai/persona';
import { getTodayRangeInTz } from '@/lib/time/tz';
import {
  getTodayAiMessageCount,
  insertAiChatLogs,
  incrementUserAiUsage,
} from '@/lib/server/azure-db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function OPTIONS(req: NextRequest) {
  return new NextResponse(null, {
    status: 204,
    headers: corsHeaders(req),
  });
}

export async function GET(req: NextRequest) {
  const cors = corsHeaders(req);
  if (!originAllowed(req)) {
    return NextResponse.json({ error: 'Origin not allowed' }, { status: 403, headers: cors });
  }
  const auth = await requireUser(req);
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: cors });
  }
  const { user, supabase } = auth;
  const { data: profile } = await supabase
    .from('users')
    .select('timezone')
    .eq('id', user.id)
    .maybeSingle();
  const tz = profile?.timezone || 'Asia/Kolkata';
  const snapshot = await buildUserSnapshot(supabase, user.id, tz, true);
  return NextResponse.json(
    { ok: true, warmedAt: snapshot.warmedAt, tz: snapshot.tz },
    { status: 200, headers: cors }
  );
}

function isHeavyQuery(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    lower.includes('what should i focus on today') ||
    lower.includes('what to focus on') ||
    lower.includes('how productive') ||
    lower.includes('weekly report') ||
    lower.includes('productivity report') ||
    lower.includes('summarise my week') ||
    lower.includes('summarize my week') ||
    lower.includes('my productivity') ||
    lower.includes('habit pattern') ||
    lower.includes('analyse my habit') ||
    lower.includes('study plan') ||
    lower.includes('project plan') ||
    lower.includes('wasted the day') ||
    lower.includes('procrastinated')
  );
}

/**
 * Detects Preset #4 ("Remind me to review notes at 8pm") and any deterministic
 * single-action reminder request matching `remind me to <title> at <time> [today|tomorrow]`.
 */
function parseDeterministicReminderIntent(
  prompt: string,
  safeTz: string
): { title: string; dayYMD: string; dayLabel: string; start12h: string; end12h: string } | null {
  const trimmed = prompt.trim();
  const match = trimmed.match(
    /^remind\s+me\s+to\s+(.+?)\s+at\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.)?)(?:\s+(today|tomorrow))?[.!?]*$/i
  );
  if (!match) return null;

  const rawTitle = match[1].trim();
  const rawTime = match[2].trim();
  const explicitDay = match[3] ? match[3].toLowerCase() : null;
  if (!rawTitle || rawTitle.length > 140) return null;

  const formattedTitle = formatItemTitle(rawTitle);
  const { start12h, end12h, hour24, minute } = formatReminderTime12h(rawTime, '08:00 PM');

  let offsetDays = 0;
  if (explicitDay === 'tomorrow') {
    offsetDays = 1;
  } else if (!explicitDay) {
    // Compare target time with user's current local hour/minute in safeTz
    try {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: safeTz,
        hour: 'numeric',
        minute: 'numeric',
        hour12: false,
      }).formatToParts(new Date());
      const nowH = Number(parts.find((p) => p.type === 'hour')?.value ?? 0) % 24;
      const nowM = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
      if (hour24 < nowH || (hour24 === nowH && minute <= nowM)) {
        offsetDays = 1;
      }
    } catch {
      offsetDays = 0;
    }
  }

  const dayYMD = getLocalDateInTz(safeTz, offsetDays);
  const dayLabel = offsetDays === 0 ? 'Today' : 'Tomorrow';
  return {
    title: formattedTitle,
    dayYMD,
    dayLabel,
    start12h,
    end12h,
  };
}

/**
 * Detects Preset #1 ("What should I focus on today?") and Preset #3 ("How productive was I this week?").
 */
function detectPresetReadQuery(prompt: string): 'focus_today' | 'productive_week' | null {
  const clean = prompt.trim().toLowerCase().replace(/[?.!]+$/g, '');
  if (clean === 'what should i focus on today') return 'focus_today';
  if (clean === 'how productive was i this week') return 'productive_week';
  return null;
}

export async function POST(req: NextRequest) {
  const cors = corsHeaders(req);

  if (!originAllowed(req)) {
    return NextResponse.json({ error: 'Origin not allowed' }, { status: 403, headers: cors });
  }

  const auth = await requireUser(req);
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: cors });
  }

  const { user, supabase } = auth;

  try {
    const body = await req.json().catch(() => ({}));

    // Handle optional warmup flag on POST /api/ai/chat
    if (body?.warmup === true || req.nextUrl.searchParams.get('warmup') === '1') {
      const { data: profile } = await supabase
        .from('users')
        .select('timezone')
        .eq('id', user.id)
        .maybeSingle();
      const tz = profile?.timezone || 'Asia/Kolkata';
      const snap = await buildUserSnapshot(supabase, user.id, tz, true);
      return NextResponse.json({ ok: true, warmedAt: snap.warmedAt }, { status: 200, headers: cors });
    }

    let rawMessages: any[] = [];
    if (Array.isArray(body.messages) && body.messages.length > 0) {
      rawMessages = body.messages;
    } else if (typeof body.message === 'string' && body.message.trim()) {
      rawMessages = [{ role: 'user', content: body.message.trim() }];
    }

    if (rawMessages.length === 0) {
      return NextResponse.json({ error: 'Message is required' }, { status: 400, headers: cors });
    }

    // Bound conversation history to last 6 non-system messages (each max 1,500 chars)
    const nonSystem = rawMessages.filter((m: any) => m?.role !== 'system' && m?.role !== 'tool');
    const bounded = (nonSystem.length > 0 ? nonSystem : rawMessages).slice(-6);
    const normalizedMessages: ChatMessageParam[] = bounded.map((m: any) => {
      let content = '';
      if (typeof m.content === 'string') {
        content = m.content;
      } else if (Array.isArray(m.parts)) {
        content = m.parts.map((p: any) => p.text || '').join('');
      }
      return {
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: content.slice(0, 1500),
      };
    });

    const lastUserMsg = [...normalizedMessages].reverse().find((m) => m.role === 'user');
    const userPrompt = lastUserMsg?.content || '';

    // PHASE 2.1: Run profile query, today's AI message count, and live user snapshot concurrently in Promise.all
    const defaultRange = getTodayRangeInTz('Asia/Kolkata');
    const [profileRes, usageCount, initialSnapshot] = await Promise.all([
      supabase
        .from('users')
        .select('timezone, plan, plan_expires_at')
        .eq('id', user.id)
        .maybeSingle(),
      (async () => {
        try {
          return await getTodayAiMessageCount(user.id, defaultRange.startOfDayIso);
        } catch {
          const { count } = await supabase
            .from('ai_chat_logs')
            .select('id', { count: 'exact', head: true })
            .eq('user_id', user.id)
            .eq('role', 'user')
            .gte('created_at', defaultRange.startOfDayIso);
          return count ?? 0;
        }
      })(),
      buildUserSnapshot(supabase, user.id, 'Asia/Kolkata', true),
    ]);

    const profile = profileRes.data;
    const tz = profile?.timezone || 'Asia/Kolkata';
    const isPro = isProPlan(profile?.plan, profile?.plan_expires_at);
    const dailyLimit = isPro ? 100 : 5;
    const { tz: safeTz } = getTodayRangeInTz(tz);
    const currentUsage = usageCount;

    if (currentUsage >= dailyLimit) {
      return NextResponse.json(
        {
          code: 'quota',
          error: "You have used today's Focalyst AI messages. Upgrade to Pro for more.",
        },
        { status: 429, headers: cors }
      );
    }

    const persistChatTurn = async (assistantReplyText: string) => {
      if (!assistantReplyText.trim()) return;
      await Promise.race([
        Promise.allSettled([
          (async () => {
            try {
              await insertAiChatLogs([
                {
                  user_id: user.id,
                  role: 'user',
                  content: userPrompt,
                  tab_context: 'chat',
                },
                {
                  user_id: user.id,
                  role: 'assistant',
                  content: assistantReplyText,
                  tab_context: 'chat',
                },
              ]);
              await incrementUserAiUsage(user.id);
            } catch (dbErr: any) {
              console.warn('[ai:chat]', 'azure-db', 'Failed to save chat logs:', dbErr?.message);
            }
          })(),
          (async () => {
            try {
              await supabase.from('ai_chat_logs').insert([
                {
                  user_id: user.id,
                  role: 'user',
                  content: userPrompt,
                  tab_context: 'chat',
                },
                {
                  user_id: user.id,
                  role: 'assistant',
                  content: assistantReplyText,
                  tab_context: 'chat',
                },
              ]);
            } catch {}
            try {
              await supabase
                .from('users')
                .update({
                  ai_message_count: currentUsage + 1,
                  last_message_date: new Date().toISOString(),
                })
                .eq('id', user.id);
            } catch {}
          })(),
        ]),
        new Promise<void>((resolve) => setTimeout(resolve, 2500)),
      ]);
    };

    // PHASE 4.2: Preset #4 ("Remind me to review notes at 8pm") & deterministic reminder fast-path (<400ms, 0 LLM wait)
    const deterministicReminder = parseDeterministicReminderIntent(userPrompt, safeTz);
    if (deterministicReminder) {
      const { title, dayYMD, dayLabel, start12h, end12h } = deterministicReminder;
      const fastStream = new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(
            encodeSSEEvent({ type: 'status', text: `Setting reminder for ${start12h}...` })
          );

          const toolRes = await executeChatTool(
            'create_calendar_event',
            {
              title,
              day: dayYMD,
              start_time: start12h,
              end_time: end12h,
              all_day: false,
            },
            { userId: user.id, supabase, tz: safeTz, isPro }
          );

          if (toolRes.ok) {
            controller.enqueue(
              encodeSSEEvent({ type: 'step_done', label: 'Saved reminder to Calendar' })
            );
            const confirmation = `Done. I've set a reminder to **${title}** for **${dayLabel} (${dayYMD}) from ${start12h} to ${end12h}**. Would you like to adjust the duration or end time, or add a repeat schedule?`;
            controller.enqueue(encodeSSEEvent({ type: 'delta', text: confirmation }));
            controller.enqueue(encodeSSEEvent({ type: 'done', mutated: ['reminders'] }));
            controller.close();
            void persistChatTurn(confirmation);
          } else {
            const errReply = `Could not save that reminder: ${toolRes.error || 'Unknown database error.'}`;
            controller.enqueue(encodeSSEEvent({ type: 'delta', text: errReply }));
            controller.enqueue(encodeSSEEvent({ type: 'done', mutated: [] }));
            controller.close();
            void persistChatTurn(errReply);
          }
        },
      });

      return new Response(fastStream, {
        status: 200,
        headers: {
          ...cors,
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-store, no-transform',
          Connection: 'keep-alive',
          'X-AI-Provider': 'deterministic-fastpath',
        },
      });
    }

    // Ensure snapshot matches user's verified timezone if different from default
    const snapshot =
      safeTz === initialSnapshot.tz
        ? initialSnapshot
        : await buildUserSnapshot(supabase, user.id, safeTz, true);
    const userContext = snapshot.contextText;

    const todayFormatted = new Intl.DateTimeFormat('en-GB', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: safeTz,
    }).format(new Date());

    // PHASE 4.3: Preset #1 ("What should I focus on today?") & Preset #3 ("How productive was I this week?")
    // Pre-Warmed Zero-Tool Fast-Path (no tools array attached, full persona-aligned depth)
    const presetKind = detectPresetReadQuery(userPrompt);
    if (presetKind) {
      const initialEvents: ChatSSEEvent[] =
        presetKind === 'focus_today'
          ? [
              { type: 'status', text: "Checking today's tasks & reminders" },
              { type: 'step_done', label: "Checked today's tasks & reminders" },
              { type: 'status', text: 'Working out streaks from habit logs' },
              { type: 'step_done', label: 'Checked habits & 30d logs' },
            ]
          : [
              { type: 'status', text: 'Checking 7-day tasks & focus sessions' },
              { type: 'step_done', label: 'Checked 7d tasks, focus & XP' },
              { type: 'status', text: 'Working out streaks from habit logs' },
              { type: 'step_done', label: 'Analyzed weekly habit logs & streaks' },
            ];

      const compactPresetSystem = [
        'You are Focalyst AI, an experienced, thoughtful personal productivity coach.',
        'STRICT DATA INTEGRITY & FORMATTING RULES:',
        '- Use ONLY the exact verified numbers, task titles, overdue dates, habit names, live habit log streaks, weekly counts, 30-day counts, focus minutes/sessions, reminders, and XP/level values from the authorized snapshot below.',
        '- NEVER output raw snake_case variable names or key=value syntax (like "current_streak=1d", "completed_this_week=1/7", or "most_missed_days") in your response. Always write clean, natural prose or readable labels (e.g., "Current streak: 1 day", "This week: 1/7 days").',
        '- Format all clock times in readable 12-hour format (e.g., "5:00 PM", "8:00 AM").',
        '- NEVER invent, extrapolate, or copy any unverified numbers. If recorded focus time is 0 minutes or very low (e.g., 0h 1m), report it factually and NEVER claim or assume the user has an issue with sustained concentration, poor focus, distraction, or lack of discipline (they may simply not have run the focus timer).',
        '- Never cite external books, authors, or studies. Never attach generic productivity tips or filler endings.',
        '- Never auto-create tasks, habits, or reminders. If Productivity Score is marked restricted, do not disclose or reconstruct any score.',
        presetKind === 'focus_today'
          ? [
              'Deliver a crisp, actionable briefing with:',
              '1. **Top Priorities Today** (due today & overdue tasks with titles/dates, plus today\'s calendar reminders).',
              '2. **Habits to Protect Today** (exact current streak, this-week count, and which habits are still pending today).',
              '3. **Practical Next Step** (one concrete, prioritized focus recommendation grounded in their actual workload).',
            ].join('\n')
          : [
              'Deliver a structured, analytical Weekly Productivity Report aligned with Focalyst AI standards:',
              '1. **Tasks** — exact completed count, pending count, and overdue task titles/dates.',
              '2. **Focus Time** — exact 7-day total focus duration and session count (plus comparison to the previous 7 days if non-zero).',
              '3. **Habit Consistency** — for each active habit, report current streak, longest streak, all-time completed days, this week\'s count, last 30 days count, and any recurring missed weekday patterns.',
              isPro
                ? '4. **Productivity Score & Level / XP** — report their verified Productivity Score (/100), current level number + name, current XP, next level name, and exact XP remaining.'
                : '4. **Level & XP** — report current level number + name, current XP, next level name, and exact XP remaining (note briefly that Productivity Score requires Pro if relevant, or omit score).',
              '5. **Key Patterns & What Stands Out** — interpret what happened, what remained consistent or dropped, clearly separating **Observations** (from records) from **Interpretations** (hypotheses).',
              '6. **Practical Next Steps** — specific, prioritized adjustments grounded strictly in the observed patterns.',
            ].join('\n'),
        `Today is ${todayFormatted} (${safeTz}).\n${userContext}`,
      ].join('\n\n');

      const { stream, provider } = await streamChatWithTools(
        [{ role: 'user', content: userPrompt }],
        compactPresetSystem,
        presetKind === 'productive_week' ? 'heavy' : 'light',
        {
          tools: undefined,
          executeTool: undefined,
          maxToolRounds: 1,
          initialEvents,
          maxTokens: presetKind === 'productive_week' ? 1200 : 800,
        }
      );

      return createLoggedSSEResponse(stream, provider, cors, persistChatTurn);
    }

    // Standard chat flow with compact persona + tools + true streaming
    const system = [
      AI_PERSONA_COMPACT,
      `Today is ${todayFormatted} (${safeTz}).`,
      `The user's authorized Focalyst data:\n${userContext}`,
    ].join('\n\n');

    const modelType = isHeavyQuery(userPrompt) ? 'heavy' : 'light';
    const { stream, provider } = await streamChatWithTools(normalizedMessages, system, modelType, {
      tools: CHAT_TOOLS,
      executeTool: (name, args) =>
        executeChatTool(name, args, {
          userId: user.id,
          supabase,
          tz: safeTz,
          isPro,
        }),
      maxToolRounds: 2,
    });

    return createLoggedSSEResponse(stream, provider, cors, persistChatTurn);
  } catch (err: any) {
    console.error('[ai:chat]', 'server', 500, err?.message || 'Unexpected chat error');
    return NextResponse.json(
      { error: 'Focalyst AI is busy right now. Please try again in a moment.' },
      { status: 500, headers: cors }
    );
  }
}

function createLoggedSSEResponse(
  stream: ReadableStream<Uint8Array>,
  provider: string,
  cors: Record<string, string>,
  onComplete: (cleanReplyText: string) => Promise<void>
): Response {
  const decoder = new TextDecoder();
  let sseBuffer = '';
  let cleanAccumulatedReply = '';

  const transformStream = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      controller.enqueue(chunk);
      sseBuffer += decoder.decode(chunk, { stream: true });
      const lines = sseBuffer.split('\n');
      sseBuffer = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.startsWith('data: ')) {
          try {
            const parsed = JSON.parse(trimmed.slice(6));
            if (parsed?.type === 'delta' && typeof parsed.text === 'string') {
              cleanAccumulatedReply += parsed.text;
            }
          } catch {}
        }
      }
    },
    async flush() {
      if (sseBuffer.trim().startsWith('data: ')) {
        try {
          const parsed = JSON.parse(sseBuffer.trim().slice(6));
          if (parsed?.type === 'delta' && typeof parsed.text === 'string') {
            cleanAccumulatedReply += parsed.text;
          }
        } catch {}
      }
      console.info(`[ai:chat] streamed clean chars=${cleanAccumulatedReply.length}`);
      void onComplete(cleanAccumulatedReply);
    },
  });

  return new Response(stream.pipeThrough(transformStream), {
    status: 200,
    headers: {
      ...cors,
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      Connection: 'keep-alive',
      'X-AI-Provider': provider,
    },
  });
}
