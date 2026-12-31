import 'server-only';
import { transcribeWithAzureSpeech } from '@/lib/server/azure-speech';
import { PURE_MUTATION_TOOLS, getMutatedDomainForTool } from '@/lib/ai/chatTools';

// Common Whisper hallucinations when audio is silent
export const WHISPER_SILENCE_PHRASES = new Set([
  'thank you.',
  'thank you',
  'thanks for watching.',
  'thanks for watching!',
  'subtitles by the amara.org community',
  'you',
  '.',
  '...',
  'bye.',
]);

export function cleanWhisperTranscript(rawText: string): string {
  if (!rawText || !rawText.trim()) return '';
  const trimmed = rawText.trim();
  if (WHISPER_SILENCE_PHRASES.has(trimmed.toLowerCase())) {
    return '';
  }
  return trimmed;
}

export const ALLOWED_OPENROUTER_MODELS = {
  CHAT: process.env.OPENROUTER_MODEL || 'meta-llama/llama-3.3-70b-instruct',
  TRANSCRIPTION: 'openai/whisper-large-v3-turbo',
} as const;

export const OPENROUTER_FAST_PROVIDER = {
  order: ['Groq', 'Cerebras', 'Fireworks', 'Together'],
  allow_fallbacks: true,
  sort: 'latency',
} as const;

const OPENROUTER_CHAT_MODEL_LIGHT = ALLOWED_OPENROUTER_MODELS.CHAT;
const OPENROUTER_CHAT_MODEL_HEAVY = ALLOWED_OPENROUTER_MODELS.CHAT;
const OPENROUTER_TRANSCRIBE_MODEL = ALLOWED_OPENROUTER_MODELS.TRANSCRIPTION;
const GEMINI_CHAT_MODEL = 'gemini-2.5-flash';

export type ChatSSEEvent =
  | { type: 'status'; text: string }
  | { type: 'step_done'; label: string }
  | { type: 'delta'; text: string }
  | { type: 'done'; mutated: string[] }
  | { type: 'error'; message: string };

const sseEncoder = new TextEncoder();

export function encodeSSEEvent(event: ChatSSEEvent): Uint8Array {
  return sseEncoder.encode(`data: ${JSON.stringify(event)}\n\n`);
}

export interface ChatMessageParam {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  name?: string;
  tool_call_id?: string;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }>;
}

export interface StreamChatWithToolsOptions {
  tools?: Array<{
    type: 'function';
    function: {
      name: string;
      description: string;
      parameters: Record<string, any>;
    };
  }>;
  executeTool?: (name: string, args: Record<string, any>) => Promise<Record<string, any>>;
  maxToolRounds?: number;
  initialEvents?: ChatSSEEvent[];
  maxTokens?: number;
}

export interface StreamChatResult {
  stream: ReadableStream<Uint8Array>;
  provider: 'openrouter' | 'gemini';
}

function getStatusTextForTool(fnName: string, rawArgs?: string): string {
  switch (fnName) {
    case 'create_tasks': {
      let count = 0;
      if (rawArgs) {
        try {
          const parsed = JSON.parse(rawArgs);
          if (Array.isArray(parsed?.tasks)) count = parsed.tasks.length;
        } catch {}
      }
      return count > 1 ? `Adding ${count} tasks to your Plan` : 'Adding tasks to your Plan';
    }
    case 'create_task':
      return 'Adding task to your Plan';
    case 'complete_task':
      return 'Marking task completed';
    case 'update_task':
      return 'Updating task in your Plan';
    case 'create_habit':
      return 'Adding habit to your tracker';
    case 'create_calendar_event':
      return 'Setting calendar reminder';
    case 'update_calendar_event':
      return 'Updating calendar reminder';
    case 'create_countdown':
      return 'Setting event countdown';
    case 'get_habit_analytics':
      return 'Working out streaks from habit logs';
    default:
      return 'Updating your workspace';
  }
}

function getStepDoneLabelForTool(fnName: string, result: Record<string, any>): string {
  if (!result?.ok) {
    return `Checked ${fnName.replace(/_/g, ' ')}`;
  }
  switch (fnName) {
    case 'create_tasks': {
      const count = Array.isArray(result.tasks) ? result.tasks.length : result.count || 1;
      return `Added ${count} ${count === 1 ? 'task' : 'tasks'} to Plan`;
    }
    case 'create_task':
      return result.task?.title ? `Added "${result.task.title}" to Plan` : 'Added task to Plan';
    case 'complete_task':
      return result.task?.title ? `Completed "${result.task.title}"` : 'Marked task completed';
    case 'update_task':
      return result.task?.title ? `Updated "${result.task.title}"` : 'Updated task';
    case 'create_habit':
      return result.habit?.name ? `Created "${result.habit.name}" habit` : 'Created habit';
    case 'create_calendar_event':
      return result.event?.title ? `Saved "${result.event.title}" to Calendar` : 'Saved reminder to Calendar';
    case 'update_calendar_event':
      return result.event?.title ? `Updated "${result.event.title}" on Calendar` : 'Updated calendar reminder';
    case 'create_countdown':
      return result.countdown?.event_name
        ? `Created countdown for "${result.countdown.event_name}"`
        : 'Created countdown';
    case 'get_habit_analytics':
      return result.matched_habit?.name
        ? `Analyzed "${result.matched_habit.name}" habit logs`
        : 'Checked habits & 30d logs';
    default:
      return 'Completed action';
  }
}

function formatTime24To12hDisplay(rawTime: unknown): string {
  const str = String(rawTime || '').trim();
  const match = str.match(/^(\d{1,2}):(\d{2})/);
  if (!match) return str;
  const h24 = parseInt(match[1], 10);
  const mins = parseInt(match[2], 10);
  if (Number.isNaN(h24) || Number.isNaN(mins)) return str;
  const ampm = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(mins).padStart(2, '0')} ${ampm}`;
}

function buildDirectWriteConfirmation(
  executed: Array<{ name: string; args: Record<string, any>; result: Record<string, any> }>
): string {
  const sections: string[] = [];

  // Combine single and batch created tasks
  const createdTasks: Array<{ title: string; due_date?: string | null; priority?: string | null }> = [];
  for (const item of executed) {
    if (item.name === 'create_task' && item.result?.ok && item.result?.task) {
      createdTasks.push(item.result.task);
    } else if (item.name === 'create_tasks' && item.result?.ok && Array.isArray(item.result?.tasks)) {
      createdTasks.push(...item.result.tasks);
    }
  }

  if (createdTasks.length === 1) {
    const t = createdTasks[0];
    const singleItem = executed.find((x) => x.name === 'create_task' && x.result?.ok);
    const missing = singleItem?.result?.missingOptionalFields;
    const missingParts: string[] = [];
    if (missing?.time) missingParts.push('time duration');
    if (missing?.priority) missingParts.push('priority level');
    if (missing?.reminder) missingParts.push('reminder');
    const followUp =
      missingParts.length > 0
        ? ` Want to set a ${missingParts.join(', ').replace(/, ([^,]+)$/, ', or $1')} for it?`
        : '';
    sections.push(
      `Added **${t.title}** to your tasks${t.due_date ? ` for **${t.due_date}**` : ''}.${followUp}`
    );
  } else if (createdTasks.length > 1) {
    const lines = createdTasks.map(
      (t) => `- **${t.title}**${t.due_date ? ` (${t.due_date})` : ''}`
    );
    sections.push(`Done. Added **${createdTasks.length} tasks** to your Plan:\n${lines.join('\n')}`);
  }

  for (const item of executed) {
    const { name, result } = item;
    if (!result?.ok) continue;

    if (name === 'complete_task' && result.task) {
      sections.push(`Done. Marked **${result.task.title}** as completed.`);
    } else if (name === 'update_task' && result.task) {
      const details: string[] = [];
      if (result.task.due_date) details.push(`due **${result.task.due_date}**`);
      if (result.task.priority) details.push(`priority **${result.task.priority}**`);
      if (result.task.start_time) {
        const st = formatTime24To12hDisplay(result.task.start_time);
        const et = result.task.end_time ? `–${formatTime24To12hDisplay(result.task.end_time)}` : '';
        details.push(`time **${st}${et}**`);
      }
      if (result.task.reminder_time) details.push('reminder **ON**');
      sections.push(
        `Updated **${result.task.title}**${details.length > 0 ? ` (${details.join(', ')})` : ''}.`
      );
    } else if (name === 'create_habit' && result.habit) {
      const timeNote = result.habit.reminder_time
        ? ` with reminders **ON** at **${formatTime24To12hDisplay(result.habit.reminder_time)}**`
        : '';
      sections.push(`Done. Added **${result.habit.name}** to your daily habits${timeNote}.`);
    } else if (name === 'create_calendar_event' && result.event) {
      const ev = result.event;
      const timeLabel = ev.all_day
        ? 'All-day'
        : `from **${ev.start_time || '08:00 AM'}** to **${ev.end_time || '09:00 AM'}**`;
      const followUp = result.needsDurationFollowUp
        ? ' Would you like to adjust the duration or end time, or add a repeat schedule?'
        : '';
      sections.push(`Done. Set a reminder for **${ev.title}** on **${ev.day}** ${timeLabel}.${followUp}`);
    } else if (name === 'update_calendar_event' && result.event) {
      const ev = result.event;
      const timeLabel = ev.all_day
        ? 'All-day'
        : `from **${ev.start_time || '08:00 AM'}** to **${ev.end_time || '09:00 AM'}**`;
      sections.push(`Updated **${ev.title}** on **${ev.day}** (${timeLabel}).`);
    } else if (name === 'create_countdown' && result.countdown) {
      const cd = result.countdown;
      sections.push(`Done. Created a countdown for **${cd.event_name}** on **${cd.target_date}**.`);
    }
  }

  return sections.join('\n\n') || 'Done. Your workspace has been updated.';
}

interface StreamRoundOutcome {
  streamedContent: string;
  toolCalls: Array<{
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }>;
  providerUsed: 'openrouter' | 'gemini';
}

async function streamOneCompletionRound(
  conversation: ChatMessageParam[],
  orModel: string,
  tools: StreamChatWithToolsOptions['tools'],
  onContentDelta: (text: string) => void,
  onToolCallDetected: (fnName: string) => void,
  maxTokens = 1600,
  temperature = 0.3
): Promise<StreamRoundOutcome> {
  const openRouterKey = process.env.OPENROUTER_API_KEY;
  const geminiKey = process.env.GEMINI_API_KEY;

  const candidates: Array<'openrouter' | 'gemini'> = [];
  if (openRouterKey) candidates.push('openrouter');
  if (geminiKey) candidates.push('gemini');

  if (candidates.length === 0) {
    throw new Error('No AI provider API keys configured');
  }

  let lastErr: Error | null = null;

  for (const provider of candidates) {
    const isOpenRouter = provider === 'openrouter';
    const apiKey = isOpenRouter ? openRouterKey! : geminiKey!;
    const url = isOpenRouter
      ? 'https://openrouter.ai/api/v1/chat/completions'
      : 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';

    const headers: Record<string, string> = {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    };
    if (isOpenRouter) {
      headers['HTTP-Referer'] = 'https://focalyst.online';
      headers['X-Title'] = 'Focalyst';
    }

    const bodyPayload: Record<string, any> = {
      model: isOpenRouter ? orModel : GEMINI_CHAT_MODEL,
      messages: conversation,
      stream: true,
      max_tokens: maxTokens,
      temperature,
    };

    if (isOpenRouter) {
      bodyPayload.provider = OPENROUTER_FAST_PROVIDER;
    }
    if (tools && tools.length > 0) {
      bodyPayload.tools = tools;
      bodyPayload.tool_choice = 'auto';
    }

    const controller = new AbortController();
    const firstByteTimeout = setTimeout(
      () => controller.abort(new Error(`${provider} first token timeout after 18s`)),
      18000
    );

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(bodyPayload),
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        clearTimeout(firstByteTimeout);
        const errText = await res.text().catch(() => '');
        throw new Error(`${provider} HTTP ${res.status}: ${errText.slice(0, 200)}`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let streamedContent = '';
      let gotFirstChunk = false;

      const toolCallMap = new Map<
        number,
        { id: string; name: string; arguments: string; announced: boolean }
      >();

      const processLine = (line: string) => {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith(':') || trimmed === 'data: [DONE]') {
          return;
        }
        if (!trimmed.startsWith('data: ')) return;
        const jsonStr = trimmed.slice(6).trim();
        try {
          const parsed = JSON.parse(jsonStr);
          const delta = parsed.choices?.[0]?.delta;
          if (!delta) return;

          if (typeof delta.content === 'string' && delta.content.length > 0) {
            streamedContent += delta.content;
            onContentDelta(delta.content);
          }

          if (Array.isArray(delta.tool_calls)) {
            for (const tc of delta.tool_calls) {
              const idx = typeof tc.index === 'number' ? tc.index : 0;
              let entry = toolCallMap.get(idx);
              if (!entry) {
                entry = {
                  id: tc.id || `call_${idx}_${Date.now()}`,
                  name: tc.function?.name || '',
                  arguments: '',
                  announced: false,
                };
                toolCallMap.set(idx, entry);
              } else {
                if (tc.id) entry.id = tc.id;
                if (tc.function?.name) entry.name += tc.function.name;
              }
              if (typeof tc.function?.arguments === 'string') {
                entry.arguments += tc.function.arguments;
              }
              if (entry.name && !entry.announced) {
                entry.announced = true;
                onToolCallDetected(entry.name);
              }
            }
          }
        } catch {
          // Ignore partial or malformed SSE JSON frame
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (!gotFirstChunk) {
          gotFirstChunk = true;
          clearTimeout(firstByteTimeout);
        }
        if (done) break;
        if (value) {
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';
          for (const line of lines) {
            processLine(line);
          }
        }
      }
      if (buffer.trim()) {
        processLine(buffer);
      }

      const toolCalls = Array.from(toolCallMap.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([, tc]) => ({
          id: tc.id,
          type: 'function' as const,
          function: {
            name: tc.name,
            arguments: tc.arguments || '{}',
          },
        }))
        .filter((tc) => Boolean(tc.function.name));

      return {
        streamedContent,
        toolCalls,
        providerUsed: provider,
      };
    } catch (err: any) {
      clearTimeout(firstByteTimeout);
      lastErr = err;
      console.warn(`[ai:stream] ${provider} failed, trying fallback if available:`, err?.message);
    }
  }

  throw lastErr || new Error('All AI providers failed');
}

/**
 * True incremental SSE streaming with parallel tool execution and 1-round write optimization.
 * Emits structured JSON SSE frames:
 *   data: {"type":"status","text":"..."}
 *   data: {"type":"step_done","label":"..."}
 *   data: {"type":"delta","text":"..."}
 *   data: {"type":"done","mutated":[...]}
 *   data: {"type":"error","message":"..."}
 */
export async function streamChatWithTools(
  messages: ChatMessageParam[],
  systemPrompt: string | undefined,
  modelType: 'light' | 'heavy',
  options: StreamChatWithToolsOptions
): Promise<StreamChatResult> {
  const orModel = modelType === 'heavy' ? OPENROUTER_CHAT_MODEL_HEAVY : OPENROUTER_CHAT_MODEL_LIGHT;
  const maxRounds = options.maxToolRounds ?? 2;

  const conversation: ChatMessageParam[] = [];
  if (systemPrompt) {
    conversation.push({ role: 'system', content: systemPrompt });
  }
  conversation.push(...messages);

  const primaryProvider: 'openrouter' | 'gemini' = process.env.OPENROUTER_API_KEY
    ? 'openrouter'
    : 'gemini';

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const mutatedSet = new Set<string>();
      let totalStreamedText = '';

      const emit = (event: ChatSSEEvent) => {
        try {
          controller.enqueue(encodeSSEEvent(event));
        } catch {}
      };

      // Emit any initial events (e.g. preset fast-path status/step_done)
      if (options.initialEvents && options.initialEvents.length > 0) {
        for (const ev of options.initialEvents) {
          emit(ev);
        }
      } else {
        emit({ type: 'status', text: 'Checking your Focalyst workspace' });
      }

      try {
        for (let round = 0; round < maxRounds; round++) {
          const allowToolsThisRound =
            round === 0 && options.tools && options.tools.length > 0 && Boolean(options.executeTool);

          const outcome = await streamOneCompletionRound(
            conversation,
            orModel,
            allowToolsThisRound ? options.tools : undefined,
            (textChunk) => {
              totalStreamedText += textChunk;
              emit({ type: 'delta', text: textChunk });
            },
            (fnName) => {
              emit({ type: 'status', text: getStatusTextForTool(fnName) });
            },
            options.maxTokens ?? 1600,
            0.25
          );

          // If no tool calls were requested, we're done streaming!
          if (outcome.toolCalls.length === 0 || !options.executeTool) {
            break;
          }

          // Append assistant tool_calls message to conversation
          conversation.push({
            role: 'assistant',
            content: outcome.streamedContent || null,
            tool_calls: outcome.toolCalls,
          });

          // Announce more detailed status with parsed count if batch creating tasks
          for (const tc of outcome.toolCalls) {
            if (tc.function.name === 'create_tasks') {
              emit({
                type: 'status',
                text: getStatusTextForTool(tc.function.name, tc.function.arguments),
              });
            }
          }

          // Execute all tool calls in parallel via Promise.all
          const executedResults = await Promise.all(
            outcome.toolCalls.map(async (tc) => {
              const fnName = tc.function.name;
              let parsedArgs: Record<string, any> = {};
              try {
                parsedArgs = tc.function.arguments ? JSON.parse(tc.function.arguments) : {};
              } catch {
                parsedArgs = {};
              }
              const result = await options.executeTool!(fnName, parsedArgs);
              return { tc, fnName, parsedArgs, result };
            })
          );

          for (const { tc, fnName, result } of executedResults) {
            if (result?.ok) {
              const domain = getMutatedDomainForTool(fnName);
              if (domain) mutatedSet.add(domain);
            }
            emit({
              type: 'step_done',
              label: getStepDoneLabelForTool(fnName, result),
            });
            conversation.push({
              role: 'tool',
              tool_call_id: tc.id || fnName,
              name: fnName,
              content: JSON.stringify(result),
            });
          }

          // Optimization: Skip the 2nd LLM round-trip if ALL tool calls were pure write mutations AND succeeded!
          const allPureMutationsSucceeded =
            executedResults.length > 0 &&
            executedResults.every(
              ({ fnName, result }) => PURE_MUTATION_TOOLS.has(fnName) && result?.ok === true
            );

          if (allPureMutationsSucceeded) {
            if (!totalStreamedText.trim()) {
              const confirmation = buildDirectWriteConfirmation(
                executedResults.map((x) => ({
                  name: x.fnName,
                  args: x.parsedArgs,
                  result: x.result,
                }))
              );
              totalStreamedText += confirmation;
              emit({ type: 'delta', text: confirmation });
            }
            break;
          }

          // Otherwise (read tool like get_habit_analytics or a tool error), continue to Round 2
          emit({ type: 'status', text: 'Synthesizing your answer' });
        }

        if (!totalStreamedText.trim()) {
          const fallback = "I couldn't generate a response for that just now. Please try again.";
          emit({ type: 'delta', text: fallback });
        }

        emit({ type: 'done', mutated: Array.from(mutatedSet) });
        controller.close();
      } catch (err: any) {
        console.error('[ai:streamChatWithTools]', err?.message || err);
        emit({
          type: 'error',
          message: 'Focalyst AI is busy right now. Please try again in a moment.',
        });
        controller.close();
      }
    },
  });

  return { stream, provider: primaryProvider };
}

/**
 * Streams chat completions (plain text) for legacy routes: OpenRouter first, then Gemini fallback.
 */
export async function streamChat(
  messages: ChatMessageParam[],
  systemPrompt?: string,
  modelType: 'light' | 'heavy' = 'light'
): Promise<StreamChatResult> {
  const openRouterKey = process.env.OPENROUTER_API_KEY;
  const geminiKey = process.env.GEMINI_API_KEY;

  const fullMessages: ChatMessageParam[] = [];
  if (systemPrompt) {
    fullMessages.push({ role: 'system', content: systemPrompt });
  }
  fullMessages.push(...messages);

  const orModel = modelType === 'heavy' ? OPENROUTER_CHAT_MODEL_HEAVY : OPENROUTER_CHAT_MODEL_LIGHT;

  if (openRouterKey) {
    try {
      const controller = new AbortController();
      const firstTokenTimeout = setTimeout(() => {
        controller.abort(new Error('First token timeout after 20s'));
      }, 20000);

      const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${openRouterKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'https://focalyst.online',
          'X-Title': 'Focalyst',
        },
        body: JSON.stringify({
          model: orModel,
          messages: fullMessages,
          provider: OPENROUTER_FAST_PROVIDER,
          stream: true,
          max_tokens: 2048,
          temperature: 0.4,
        }),
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        clearTimeout(firstTokenTimeout);
        throw new Error(`OpenRouter returned status ${res.status}`);
      }

      const reader = res.body.getReader();
      const encoder = new TextEncoder();
      const decoder = new TextDecoder();
      let buffer = '';

      const firstRead = await reader.read();
      clearTimeout(firstTokenTimeout);

      if (firstRead.done) {
        throw new Error('OpenRouter stream ended immediately without tokens');
      }

      const stream = new ReadableStream<Uint8Array>({
        async start(streamController) {
          function processChunk(chunkText: string) {
            buffer += chunkText;
            const lines = buffer.split('\n');
            buffer = lines.pop() || '';

            for (const line of lines) {
              const trimmed = line.trim();
              if (!trimmed || trimmed.startsWith(':') || trimmed === 'data: [DONE]') continue;
              if (trimmed.startsWith('data: ')) {
                try {
                  const parsed = JSON.parse(trimmed.slice(6).trim());
                  const content = parsed.choices?.[0]?.delta?.content;
                  if (typeof content === 'string' && content.length > 0) {
                    streamController.enqueue(encoder.encode(content));
                  }
                } catch {}
              }
            }
          }

          if (firstRead.value) {
            processChunk(decoder.decode(firstRead.value, { stream: true }));
          }

          try {
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              if (value) processChunk(decoder.decode(value, { stream: true }));
            }
            if (buffer.length > 0) processChunk('\n');
            streamController.close();
          } catch (streamErr) {
            streamController.error(streamErr);
          }
        },
      });

      return { stream, provider: 'openrouter' };
    } catch (orErr: any) {
      console.error('[ai:chat]', 'openrouter', 500, orErr?.message || 'OpenRouter fallback triggered');
    }
  }

  if (geminiKey) {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${geminiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: GEMINI_CHAT_MODEL,
        messages: fullMessages,
        stream: true,
        max_tokens: 2048,
        temperature: 0.4,
      }),
    });

    if (res.ok && res.body) {
      const reader = res.body.getReader();
      const encoder = new TextEncoder();
      const decoder = new TextDecoder();
      let buffer = '';
      const stream = new ReadableStream<Uint8Array>({
        async start(c) {
          try {
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              buffer += decoder.decode(value, { stream: true });
              const lines = buffer.split('\n');
              buffer = lines.pop() || '';
              for (const line of lines) {
                const t = line.trim();
                if (!t.startsWith('data: ') || t === 'data: [DONE]') continue;
                try {
                  const p = JSON.parse(t.slice(6));
                  const content = p.choices?.[0]?.delta?.content;
                  if (typeof content === 'string' && content) c.enqueue(encoder.encode(content));
                } catch {}
              }
            }
            c.close();
          } catch (e) {
            c.error(e);
          }
        },
      });
      return { stream, provider: 'gemini' };
    }
  }

  throw new Error('All AI providers failed to respond');
}

function parseJSONContent<T>(raw: string): T {
  let cleaned = raw.trim();
  const fenceMatch = cleaned.match(/^```(?:json)?\s*\n?([\s\S]*?)\n?```$/i);
  if (fenceMatch) {
    cleaned = fenceMatch[1].trim();
  } else {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  }

  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }

  return JSON.parse(cleaned) as T;
}

export async function completeJSON<T = any>(
  systemPrompt: string,
  userPrompt: string,
  schemaHint?: string,
  timeoutMs = 45000,
  temperature = 0.2
): Promise<{ data: T; provider: 'openrouter' | 'gemini' }> {
  const openRouterKey = process.env.OPENROUTER_API_KEY;
  const geminiKey = process.env.GEMINI_API_KEY;
  const errors: string[] = [];

  const messages = [
    {
      role: 'system',
      content: schemaHint ? `${systemPrompt}\n\nRespond strictly in valid JSON format:\n${schemaHint}` : systemPrompt,
    },
    { role: 'user', content: userPrompt },
  ];

  if (openRouterKey) {
    try {
      const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${openRouterKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'https://focalyst.online',
          'X-Title': 'Focalyst',
        },
        body: JSON.stringify({
          model: OPENROUTER_CHAT_MODEL_HEAVY,
          messages,
          provider: OPENROUTER_FAST_PROVIDER,
          response_format: { type: 'json_object' },
          temperature,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (res.ok) {
        const json = await res.json();
        const content = json.choices?.[0]?.message?.content;
        if (content) {
          const parsed = parseJSONContent<T>(content);
          return { data: parsed, provider: 'openrouter' };
        }
        errors.push('openrouter: empty message content');
      } else {
        const errText = await res.text().catch(() => '');
        errors.push(`openrouter HTTP ${res.status}: ${errText.slice(0, 200)}`);
      }
    } catch (orErr: any) {
      errors.push(`openrouter error: ${orErr?.message || 'OpenRouter completeJSON error'}`);
    }
  } else {
    errors.push('openrouter: OPENROUTER_API_KEY not set');
  }

  if (geminiKey) {
    try {
      const res = await fetch('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${geminiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: GEMINI_CHAT_MODEL,
          messages,
          response_format: { type: 'json_object' },
          temperature,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (res.ok) {
        const json = await res.json();
        const content = json.choices?.[0]?.message?.content;
        if (content) {
          const parsed = parseJSONContent<T>(content);
          return { data: parsed, provider: 'gemini' };
        }
        errors.push('gemini: empty message content');
      } else {
        const errText = await res.text().catch(() => '');
        errors.push(`gemini HTTP ${res.status}: ${errText.slice(0, 200)}`);
      }
    } catch (geminiErr: any) {
      errors.push(`gemini error: ${geminiErr?.message || 'Gemini completeJSON error'}`);
    }
  } else {
    errors.push('gemini: GEMINI_API_KEY not set');
  }

  throw new Error(`Failed to generate structured JSON (${errors.join(' | ')})`);
}

export async function transcribeAudio(
  buffer: Buffer,
  filename: string,
  mimeType: string
): Promise<{ text: string; provider: string }> {
  const azureSpeechKey = process.env.AZURE_SPEECH_KEY;
  const openRouterKey = process.env.OPENROUTER_API_KEY;
  const geminiKey = process.env.GEMINI_API_KEY;

  if (azureSpeechKey) {
    try {
      const azureText = await transcribeWithAzureSpeech(buffer, filename, mimeType);
      if (azureText) return { text: azureText, provider: 'azure' };
    } catch (e: any) {
      console.warn('[ai:transcribe] azure speech error:', e?.message);
    }
  }

  const base64Audio = buffer.toString('base64');
  const extMatch = filename.toLowerCase().match(/\.(m4a|mp4|wav|mp3|webm|ogg|flac|aac)$/);
  const audioFormat = extMatch ? extMatch[1] : (mimeType.includes('webm') ? 'webm' : (mimeType.includes('mp4') ? 'm4a' : 'wav'));

  if (openRouterKey) {
    const whisperModels = [OPENROUTER_TRANSCRIBE_MODEL];
    for (const modelId of whisperModels) {
      try {
        const formData = new FormData();
        const uint8 = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
        formData.append('file', new Blob([uint8 as unknown as BlobPart], { type: mimeType || 'audio/webm' }), `audio.${audioFormat}`);
        formData.append('model', modelId);

        const res = await fetch('https://openrouter.ai/api/v1/audio/transcriptions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${openRouterKey}`,
            'HTTP-Referer': 'https://focalyst.online',
            'X-Title': 'Focalyst',
          },
          body: formData,
          signal: AbortSignal.timeout(40000),
        });

        if (res.ok) {
          const data = await res.json();
          const text = cleanWhisperTranscript(data?.text || '');
          if (text) return { text, provider: 'openrouter' };
        }
      } catch (orErr: any) {
        console.error('[ai:transcribe]', 'openrouter', 500, orErr?.message || 'OpenRouter transcribe error');
      }
    }
  }

  if (geminiKey) {
    const geminiModels = ['gemini-2.5-flash', 'gemini-3.8-flash'];
    for (const geminiModel of geminiModels) {
      try {
        const payload: Record<string, any> = {
          contents: [
            {
              parts: [
                {
                  text: 'Transcribe the spoken words in this audio recording into clean text. Output ONLY what the speaker said. If silence, output an empty string.',
                },
                {
                  inline_data: {
                    mime_type: mimeType || 'audio/webm',
                    data: base64Audio,
                  },
                },
              ],
            },
          ],
        };

        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${geminiModel}:generateContent?key=${geminiKey}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(30000),
          }
        );

        if (res.ok) {
          const data = await res.json();
          const parts = data?.candidates?.[0]?.content?.parts;
          const text = Array.isArray(parts)
            ? parts.filter((p: any) => !p?.thought && typeof p?.text === 'string').map((p: any) => p.text).join('').trim()
            : data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || '';
          return { text: cleanWhisperTranscript(text), provider: 'gemini' };
        }
      } catch (geminiErr: any) {
        console.error('[ai:transcribe]', 'gemini', 500, geminiErr?.message || 'Gemini audio transcribe error');
      }
    }
  }

  throw new Error('All speech transcription providers failed');
}
