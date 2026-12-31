'use client';

import React, { useState, useRef, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useChat as useGlobalChat } from '@/context/ChatContext';
import { usePlan } from '@/context/PlanContext';
import {
  AlertCircle,
  ArrowUp,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Loader2,
  Mic,
  RotateCw,
  Square,
  X,
} from 'lucide-react';
import { useSwipeToClose } from '@/components/mobile/hooks';
import ReactMarkdown from 'react-markdown';
import { createClient } from '@/lib/supabase';
import { FREE_TIER_LIMITS } from '@/lib/featureGates';
import { useAuth } from '@/context/AuthContext';
import { useRecorder } from '@/lib/audio/useRecorder';
import { usePushToTalkDictation } from '@/lib/audio/usePushToTalkDictation';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  isError?: boolean;
  streaming?: boolean;
  liveStatus?: string | null;
  completedSteps?: string[];
  stepsExpanded?: boolean;
}

let inFlightChatRefresh: Promise<any> | null = null;
async function coalescedChatRefresh(supabase: any) {
  if (inFlightChatRefresh) return inFlightChatRefresh;
  inFlightChatRefresh = (async () => {
    try {
      return await supabase.auth.refreshSession();
    } finally {
      inFlightChatRefresh = null;
    }
  })();
  return inFlightChatRefresh;
}

function getFallbackCycleSteps(promptText: string): string[] {
  const lower = promptText.toLowerCase();
  if (
    lower.includes('habit') ||
    lower.includes('streak') ||
    lower.includes('gym') ||
    lower.includes('workout')
  ) {
    return [
      'Listing Focalyst habits',
      'Working out streaks from habit logs',
      'Analyzing 30-day weekday patterns',
      'Synthesizing your habit breakdown',
    ];
  }
  if (lower.includes('remind') || lower.includes('calendar') || lower.includes('schedule')) {
    return ['Checking your Calendar', 'Setting calendar reminder', 'Saving to your Plan'];
  }
  if (
    lower.includes('add') ||
    lower.includes('task') ||
    lower.includes('todo') ||
    lower.includes('to-do')
  ) {
    return ['Checking your Plan', 'Adding tasks to your Plan', 'Syncing with your workspace'];
  }
  return [
    'Checking your Focalyst workspace',
    "Inspecting today's tasks & habits",
    'Working out streaks from habit logs',
    'Synthesizing your answer',
  ];
}

export function ChatUI() {
  const { isChatOpen, closeChat } = useGlobalChat();
  const router = useRouter();
  const { refreshData } = usePlan();
  const { refreshUserProfile } = useAuth();
  const [isFreeUser, setIsFreeUser] = useState(false);
  const [messagesUsed, setMessagesUsed] = useState(0);
  const [loadingInfo, setLoadingInfo] = useState(true);
  const [showCopyToast, setShowCopyToast] = useState(false);
  const chatContainerRef = useRef<HTMLDivElement>(null);
  const supabase = createClient();
  const swipe = useSwipeToClose(closeChat);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [status, setStatus] = useState<'ready' | 'loading' | 'error'>('ready');
  const [isWaitingFirstToken, setIsWaitingFirstToken] = useState(false);
  const [inputValue, setInputValue] = useState('');
  const [limitBannerVisible, setLimitBannerVisible] = useState(false);
  const [feedbackNotice, setFeedbackNotice] = useState<string | null>(null);

  const {
    isRecording,
    isTranscribing,
    recordingSeconds,
    error: recorderError,
    startRecording,
    stopRecording,
    cancelRecording,
  } = useRecorder();

  useEffect(() => {
    if (recorderError) {
      setFeedbackNotice(recorderError);
    }
  }, [recorderError]);

  const abortControllerRef = useRef<AbortController | null>(null);
  const lastUserPromptRef = useRef<string>('');
  const inputRef = useRef<HTMLInputElement>(null);

  const { isPushToTalkActive } = usePushToTalkDictation({
    enabled: isChatOpen,
    inputRef,
    inputValue,
    setInputValue,
    startRecording,
    stopRecording,
    cancelRecording,
    isRecording,
    isTranscribing,
  });

  const isLoading = status === 'loading';

  useEffect(() => {
    if (!isChatOpen) {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
      cancelRecording();
    }
  }, [isChatOpen, cancelRecording]);

  useEffect(() => {
    return () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
    };
  }, []);

  const toggleStepsExpanded = (msgId: string) => {
    setMessages((prev) =>
      prev.map((m) => (m.id === msgId ? { ...m, stepsExpanded: !m.stepsExpanded } : m))
    );
  };

  const scrollToBottom = () => {
    if (chatContainerRef.current) {
      chatContainerRef.current.scrollTop = chatContainerRef.current.scrollHeight;
    }
  };

  const append = async (textToSend: string, isRetry = false) => {
    if (!textToSend.trim() || isLoading) return;

    setStatus('loading');
    setIsWaitingFirstToken(true);
    setFeedbackNotice(null);
    lastUserPromptRef.current = textToSend.trim();

    let newMessagesHistory: { role: string; content: string }[];

    if (isRetry) {
      setMessages((prev) => prev.filter((m) => !m.isError));
      newMessagesHistory = messages
        .filter((m) => !m.isError && m.content.trim().length > 0)
        .map((m) => ({ role: m.role, content: m.content }));
    } else {
      const userMessageId = Date.now().toString();
      const userMessage: ChatMessage = {
        id: userMessageId,
        role: 'user',
        content: textToSend.trim(),
      };
      setMessages((prev) => [...prev, userMessage]);
      newMessagesHistory = [
        ...messages
          .filter((m) => !m.isError && m.content.trim().length > 0)
          .map((m) => ({ role: m.role, content: m.content })),
        { role: 'user', content: textToSend.trim() },
      ];
    }

    const assistantMessageId = (Date.now() + 1).toString();
    const fallbackSteps = getFallbackCycleSteps(textToSend);
    const assistantMessage: ChatMessage = {
      id: assistantMessageId,
      role: 'assistant',
      content: '',
      streaming: true,
      liveStatus: fallbackSteps[0],
      completedSteps: [],
      stepsExpanded: false,
    };

    setMessages((prev) => [...prev, assistantMessage]);
    setTimeout(scrollToBottom, 40);

    let hasReceivedFirstDelta = false;
    let fallbackIndex = 0;
    const fallbackTimer = setInterval(() => {
      if (hasReceivedFirstDelta) return;
      fallbackIndex = Math.min(fallbackIndex + 1, fallbackSteps.length - 1);
      const nextStep = fallbackSteps[fallbackIndex];
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantMessageId && !m.content ? { ...m, liveStatus: nextStep } : m
        )
      );
    }, 1500);

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      let {
        data: { session },
      } = await supabase.auth.getSession();
      if (session?.expires_at) {
        const expiresInSec = session.expires_at - Math.floor(Date.now() / 1000);
        if (expiresInSec <= 60) {
          const {
            data: { session: refreshedSession },
          } = await coalescedChatRefresh(supabase);
          if (refreshedSession) {
            session = refreshedSession;
          }
        }
      }

      if (!session?.access_token) {
        throw new Error('Your session has expired. Please sign in again.');
      }

      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ messages: newMessagesHistory }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        if (
          res.status === 429 &&
          (errJson.code === 'quota' ||
            String(errJson.error || '')
              .toLowerCase()
              .includes('quota') ||
            String(errJson.error || '')
              .toLowerCase()
              .includes('limit'))
        ) {
          setLimitBannerVisible(true);
        }
        throw new Error(errJson.error || `Server returned status ${res.status}`);
      }

      if (!res.body) {
        throw new Error('Empty response from AI server');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let sseBuffer = '';
      let accText = '';
      let mutatedDomains: string[] = [];

      const handleSSELine = (line: string) => {
        const trimmed = line.trim();
        if (!trimmed || trimmed === 'data: [DONE]') return;
        if (!trimmed.startsWith('data: ')) {
          return;
        }
        try {
          const event = JSON.parse(trimmed.slice(6));
          if (!event || typeof event.type !== 'string') return;

          if (event.type === 'status' && typeof event.text === 'string') {
            if (!hasReceivedFirstDelta) {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMessageId ? { ...m, liveStatus: event.text } : m
                )
              );
            }
          } else if (event.type === 'step_done' && typeof event.label === 'string') {
            setMessages((prev) =>
              prev.map((m) => {
                if (m.id !== assistantMessageId) return m;
                const steps = m.completedSteps || [];
                if (steps.includes(event.label)) return m;
                return { ...m, completedSteps: [...steps, event.label] };
              })
            );
          } else if (event.type === 'delta' && typeof event.text === 'string') {
            const wasFirst = !hasReceivedFirstDelta;
            hasReceivedFirstDelta = true;
            setIsWaitingFirstToken(false);
            accText += event.text;
            setMessages((prev) =>
              prev.map((m) => {
                if (m.id !== assistantMessageId) return m;
                const steps =
                  m.completedSteps && m.completedSteps.length > 0
                    ? m.completedSteps
                    : m.liveStatus
                      ? [m.liveStatus]
                      : [];
                return {
                  ...m,
                  content: accText,
                  liveStatus: null,
                  completedSteps: steps,
                };
              })
            );
            if (wasFirst || accText.length < 220) {
              scrollToBottom();
            }
          } else if (event.type === 'done') {
            if (Array.isArray(event.mutated)) {
              mutatedDomains = event.mutated;
            }
          } else if (event.type === 'error' && typeof event.message === 'string') {
            throw new Error(event.message);
          }
        } catch (parseErr: any) {
          if (parseErr?.message && !parseErr.message.includes('JSON')) {
            throw parseErr;
          }
        }
      };

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
          sseBuffer += decoder.decode(value, { stream: true });
          const lines = sseBuffer.split('\n');
          sseBuffer = lines.pop() || '';
          for (const line of lines) {
            handleSSELine(line);
          }
        }
      }
      if (sseBuffer.trim()) {
        handleSSELine(sseBuffer);
      }

      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantMessageId
            ? {
                ...m,
                content: accText || "I couldn't generate a response for that just now.",
                liveStatus: null,
                streaming: false,
              }
            : m
        )
      );

      setStatus('ready');
      setIsWaitingFirstToken(false);
      abortControllerRef.current = null;

      if (isFreeUser) {
        const nextCount = Math.min(messagesUsed + 1, FREE_TIER_LIMITS.aiMessagesPerDay);
        setMessagesUsed(nextCount);
        refreshUserProfile();
      }
      if (mutatedDomains.length > 0) {
        void refreshData();
      } else {
        void refreshData();
      }
    } catch (error: any) {
      if (error?.name === 'AbortError') {
        setStatus('ready');
        setIsWaitingFirstToken(false);
        return;
      }

      console.error('[ChatUI]', error);
      setStatus('error');
      setIsWaitingFirstToken(false);
      abortControllerRef.current = null;

      const isQuota =
        String(error?.message || '')
          .toLowerCase()
          .includes('quota') ||
        String(error?.message || '')
          .toLowerCase()
          .includes('used today');
      if (isQuota) {
        setLimitBannerVisible(true);
      }

      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantMessageId
            ? {
                ...m,
                content:
                  error?.message || 'Focalyst AI is busy right now. Please try again in a moment.',
                isError: true,
                liveStatus: null,
                streaming: false,
              }
            : m
        )
      );
    } finally {
      clearInterval(fallbackTimer);
    }
  };

  const retryLastMessage = () => {
    if (lastUserPromptRef.current) {
      void append(lastUserPromptRef.current, true);
    }
  };

  const handleMicClick = async () => {
    if (isTranscribing) return;

    if (isRecording) {
      const text = await stopRecording();
      if (text && text.trim()) {
        setInputValue((prev) => (prev ? `${prev} ${text.trim()}` : text.trim()));
      }
      return;
    }

    setFeedbackNotice(null);
    await startRecording();
  };

  useEffect(() => {
    if (isChatOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = 'auto';
    }
    return () => {
      document.body.style.overflow = 'auto';
    };
  }, [isChatOpen]);

  // Load user plan and usage + silently pre-warm preset snapshot cache
  useEffect(() => {
    if (!isChatOpen) return;

    async function fetchPlanAndWarmup() {
      setLoadingInfo(true);
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session?.user) return;

      // Silent background pre-warm for preset queries
      if (session.access_token) {
        fetch('/api/ai/preset-cache', {
          method: 'POST',
          headers: { Authorization: `Bearer ${session.access_token}` },
        }).catch(() => {});
      }

      const { data: profile } = await supabase
        .from('users')
        .select('plan, ai_message_count, last_message_date')
        .eq('id', session.user.id)
        .single();

      const isFree = !profile?.plan || profile.plan === 'free';
      setIsFreeUser(isFree);
      setMessagesUsed(profile?.ai_message_count || 0);
      setLoadingInfo(false);
    }

    void fetchPlanAndWarmup();
  }, [isChatOpen, supabase]);

  if (!isChatOpen) return null;

  const isLimitReached = isFreeUser && messagesUsed >= FREE_TIER_LIMITS.aiMessagesPerDay;
  const isReadyToSubmit = inputValue.trim().length > 0 && !isLoading && !isRecording;

  const handleSendAction = async (e?: React.FormEvent<HTMLFormElement>) => {
    e?.preventDefault();
    if (!inputValue.trim() || isLoading) return;

    if (isLimitReached) {
      setLimitBannerVisible(true);
      return;
    }

    const messageText = inputValue;
    setInputValue('');
    await append(messageText);
  };

  const handleCopy = (content: string) => {
    navigator.clipboard.writeText(content);
    setShowCopyToast(true);
    setTimeout(() => setShowCopyToast(false), 2000);
  };

  const suggestions = [
    'What should I focus on today?',
    'Add a task for tomorrow',
    'How productive was I this week?',
    'Remind me to review notes at 8pm',
  ];

  const handleSuggestion = async (text: string) => {
    if (isLimitReached) {
      setLimitBannerVisible(true);
      return;
    }
    // Preset #2: Instant Smart Input Pre-Fill
    if (text === 'Add a task for tomorrow') {
      setInputValue('Add a task for tomorrow: ');
      setTimeout(() => {
        inputRef.current?.focus();
      }, 30);
      return;
    }
    await append(text);
  };

  const formatTimer = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const hasMessages = messages.length > 0;

  return (
    <div
      className="fixed inset-0 z-[70] flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-labelledby="chat-title"
    >
      {/* Backdrop */}
      <div className="absolute inset-0 m-backdrop" onClick={closeChat} />

      {/* Chat Panel */}
      <div
        className="m-chat-sheet relative w-full h-[85dvh] mt-auto md:mt-0 md:h-full md:w-[400px] md:rounded-[32px_0_0_32px] flex flex-col overflow-hidden"
        style={swipe.style}
      >
        <div aria-hidden className={`m-chat-glow ${hasMessages ? 'is-soft' : ''}`} />
        <div aria-hidden className="ambient-grain" />

        <div {...swipe.handlers} className="relative touch-none shrink-0">
          <div className="pt-2 pb-2 flex justify-center md:hidden">
            <span aria-hidden className="m-grabber" />
          </div>

          {showCopyToast && (
            <div
              role="status"
              className="absolute top-16 left-1/2 -translate-x-1/2 z-[60] m-blur border border-line text-ink px-4 h-9 inline-flex items-center rounded-full m-footnote shadow-[var(--shadow-glass)] animate-[m-rise_200ms_var(--ease)_both]"
            >
              Copied
            </div>
          )}

          <div className="px-5 pb-3 flex justify-between items-center gap-3 border-b border-line">
            <div className="min-w-0">
              <h2
                id="chat-title"
                className="m-sans text-[20px] leading-[26px] font-semibold text-ink tracking-[-0.01em]"
              >
                Ask Focalyst AI
              </h2>
              <p className="m-caption text-ink-2">Personal productivity assistant</p>
            </div>
            <button
              onClick={closeChat}
              className="m-icon-btn m-press -mr-1"
              aria-label="Close chat"
            >
              <X size={20} strokeWidth={1.75} aria-hidden />
            </button>
          </div>
        </div>

        {/* Chat Area */}
        <div
          ref={chatContainerRef}
          className="relative flex-1 overflow-y-auto overscroll-contain px-5 pt-4 pb-4 flex flex-col gap-4"
        >
          {messages.length === 0 ? (
            <div className="flex flex-col justify-end flex-1 w-full">
              <div className="flex flex-col gap-3 w-full">
                {suggestions.map((text, i) => (
                  <button
                    key={i}
                    onClick={() => handleSuggestion(text)}
                    className="m-chat-card m-press w-full min-h-16 px-5 py-3 rounded-[24px] text-left m-callout text-ink"
                  >
                    {text}
                  </button>
                ))}
              </div>
              <p className="m-footnote text-ink-2 text-center max-w-[280px] mx-auto mt-4">
                I can add tasks, set reminders, summarise your week, and answer productivity
                questions.
              </p>
            </div>
          ) : (
            messages.map((msg) => {
              if (msg.role === 'user') {
                return (
                  <div key={msg.id} className="flex justify-end">
                    <div className="max-w-[80%] rounded-[20px] rounded-br-[6px] px-4 py-2.5 bg-[image:var(--m-grad-primary)] text-snow m-body break-words">
                      {msg.content}
                    </div>
                  </div>
                );
              }
              if (msg.isError) {
                return (
                  <div key={msg.id} role="alert" className="flex items-start gap-3">
                    <span className="m-tile !w-6 !h-6 !rounded-[8px] !bg-[color-mix(in_srgb,var(--m-danger)_14%,transparent)] !border-[color-mix(in_srgb,var(--m-danger)_40%,transparent)] text-[var(--m-danger-text)] mt-0.5">
                      <AlertCircle size={14} strokeWidth={2} aria-hidden />
                    </span>
                    <div className="min-w-0">
                      <p className="m-body text-ink">{msg.content}</p>
                      <button
                        type="button"
                        onClick={retryLastMessage}
                        className="m-pill m-press !h-9 !min-h-9 mt-3 !text-[13px]"
                      >
                        <RotateCw size={14} strokeWidth={1.75} aria-hidden />
                        Try again
                      </button>
                    </div>
                  </div>
                );
              }

              const hasSteps = Boolean(msg.completedSteps && msg.completedSteps.length > 0);
              const latestStep = hasSteps
                ? msg.completedSteps![msg.completedSteps!.length - 1]
                : '';

              return (
                <div key={msg.id} className="min-w-0">
                  {/* Borderless Claude-style Completed Steps row once streaming starts */}
                  {msg.content && hasSteps && (
                    <div className="mb-1.5">
                      <button
                        type="button"
                        onClick={() => toggleStepsExpanded(msg.id)}
                        className="inline-flex items-center gap-1 text-[12.5px] font-medium text-ink-2 hover:text-ink transition-colors"
                      >
                        <span className="truncate max-w-[260px]">
                          {latestStep}
                          {msg.completedSteps!.length > 1
                            ? ` (+${msg.completedSteps!.length - 1})`
                            : ''}
                        </span>
                        {msg.stepsExpanded ? (
                          <ChevronDown size={12} className="shrink-0" />
                        ) : (
                          <ChevronRight size={12} className="shrink-0" />
                        )}
                      </button>
                      {msg.stepsExpanded && (
                        <div className="mt-1 pl-1 flex flex-col gap-1">
                          {msg.completedSteps!.map((s, idx) => (
                            <div
                              key={`${s}-${idx}`}
                              className="flex items-center gap-1.5 text-[12px] text-ink-2"
                            >
                              <Check size={11} className="text-ink-2 shrink-0" />
                              <span>{s}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Borderless Claude-style Live Step Indicator directly on chat canvas */}
                  {!msg.content && msg.liveStatus ? (
                    <div className="py-1 inline-flex flex-col gap-1">
                      {(msg.completedSteps || []).map((doneStep, idx) => (
                        <div
                          key={`${doneStep}-${idx}`}
                          className="text-[12.5px] text-ink-2/75"
                        >
                          <span>{doneStep}</span>
                        </div>
                      ))}
                      <div className="flex items-center gap-2 text-[13px] font-medium text-ink-2">
                        <span className="w-1.5 h-1.5 rounded-full bg-[#3B82F6] animate-pulse shrink-0" />
                        <span className="transition-all duration-200">{msg.liveStatus}</span>
                        <ChevronRight size={12} className="text-ink-2 shrink-0" />
                      </div>
                    </div>
                  ) : (
                    <div className="m-body text-ink break-words prose prose-sm dark:prose-invert max-w-none prose-p:my-2 first:prose-p:mt-0 prose-p:text-[16px] prose-p:leading-[23px] prose-li:text-[16px] prose-headings:font-semibold prose-headings:text-ink prose-strong:text-ink prose-a:text-primary-text prose-pre:my-2 prose-p:text-ink prose-li:text-ink">
                      <ReactMarkdown>{msg.content}</ReactMarkdown>
                    </div>
                  )}

                  {msg.content && !msg.streaming && (
                    <button
                      onClick={() => handleCopy(msg.content)}
                      className="m-press -ml-2 mt-1 w-11 h-9 inline-flex items-center justify-center rounded-full text-ink-2 hover:text-ink"
                      aria-label="Copy message"
                      title="Copy message"
                    >
                      <Copy size={16} strokeWidth={1.75} aria-hidden />
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Input & Dictation Area */}
        <div className="relative shrink-0 px-4 pt-2 pb-[calc(10px+env(safe-area-inset-bottom))]">
          {(limitBannerVisible || isLimitReached) && isFreeUser && (
            <button
              type="button"
              onClick={() => {
                closeChat();
                router.push('/paywall');
              }}
              className="m-chat-card m-press mb-2 w-full rounded-[16px] px-3 min-h-11 m-footnote !font-semibold text-ink"
            >
              Daily AI limit reached. Upgrade to Pro
            </button>
          )}

          {feedbackNotice && (
            <div
              role="status"
              className="mb-2 px-3 py-2 rounded-[12px] bg-[color-mix(in_srgb,var(--m-warning)_14%,transparent)] border border-[color-mix(in_srgb,var(--m-warning)_40%,transparent)] flex items-center justify-between gap-2"
            >
              <p className="m-footnote text-ink">{feedbackNotice}</p>
              <button
                type="button"
                onClick={() => setFeedbackNotice(null)}
                className="m-press m-footnote !font-semibold text-[var(--m-warning-text)] min-h-11 px-2"
              >
                Dismiss
              </button>
            </div>
          )}

          {isLimitReached ? (
            <div className="flex flex-col items-center gap-1 pb-2 text-center">
              <p className="m-subhead text-ink">You have used today&apos;s Focalyst AI messages.</p>
              <p className="m-footnote text-ink-2 mb-3">Upgrade to Pro for more</p>
              <button
                onClick={() => {
                  closeChat();
                  router.push('/paywall');
                }}
                className="m-btn m-btn-primary m-press"
              >
                Upgrade now
              </button>
            </div>
          ) : (
            <form onSubmit={handleSendAction} className="w-full">
              {isPushToTalkActive && (
                <div className="mb-2 px-3.5 py-1.5 rounded-full bg-[#08090C] border border-[#1D4ED8]/50 shadow-[0_0_12px_rgba(59,130,246,0.35)] flex items-center justify-between text-[12px] animate-pulse">
                  <div className="flex items-center gap-2 text-[#93C5FD]">
                    <span className="w-2 h-2 rounded-full bg-[#3B82F6] animate-ping" />
                    <span className="font-medium text-snow">
                      Listening... release Space to finish
                    </span>
                  </div>
                  <span className="text-[#93C5FD] font-mono text-[11px]">
                    {formatTimer(recordingSeconds)}
                  </span>
                </div>
              )}

              {isRecording && !isPushToTalkActive ? (
                <div className="min-h-14 rounded-full flex items-center justify-between pl-4 pr-2 mb-2 bg-[color-mix(in_srgb,var(--m-danger)_14%,transparent)] border border-[color-mix(in_srgb,var(--m-danger)_40%,transparent)]">
                  <div className="flex items-center gap-2">
                    <span
                      aria-hidden
                      className="w-2.5 h-2.5 rounded-full bg-[var(--m-danger)] animate-pulse"
                    />
                    <span className="m-subhead m-num text-[var(--m-danger-text)]">
                      {formatTimer(recordingSeconds)}
                    </span>
                    <span className="m-footnote text-[var(--m-danger-text)]">Recording</span>
                  </div>
                  <button
                    type="button"
                    onClick={handleMicClick}
                    className="m-press inline-flex items-center gap-1.5 h-10 px-4 rounded-full bg-[var(--m-danger)] text-snow m-footnote !font-semibold"
                  >
                    <Square size={12} fill="currentColor" aria-hidden />
                    <span>Done</span>
                  </button>
                </div>
              ) : isTranscribing ? (
                <div className="m-chat-composer rounded-full min-h-14 mb-2 flex items-center justify-center gap-2 px-4">
                  <Loader2 size={16} className="animate-spin text-primary-text" aria-hidden />
                  <span className="m-subhead text-ink">Transcribing speech</span>
                </div>
              ) : (
                <div
                  className={`m-chat-composer rounded-full min-h-14 mb-2 flex items-center gap-2 pl-5 pr-2 transition-all duration-200 ${
                    isPushToTalkActive
                      ? 'ring-2 ring-[#3B82F6] border-[#1D4ED8] shadow-[0_0_16px_rgba(59,130,246,0.3)]'
                      : ''
                  }`}
                >
                  <input
                    ref={inputRef}
                    type="text"
                    value={inputValue}
                    onChange={(e) => setInputValue(e.target.value)}
                    placeholder="Ask anything..."
                    aria-label="Message"
                    className="flex-1 bg-transparent border-none outline-none text-[16px] leading-[23px] text-ink placeholder:text-ink-2 min-w-0"
                  />
                  <span className="hidden md:inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-[#08090C]/60 text-[#93C5FD] border border-[#1D4ED8]/30 select-none pointer-events-none whitespace-nowrap">
                    Hold Space to talk
                  </span>
                  <button
                    type="button"
                    onClick={handleMicClick}
                    className={`m-press w-10 h-10 flex-shrink-0 rounded-full flex items-center justify-center transition-all ${
                      isPushToTalkActive
                        ? 'text-[#3B82F6] bg-[#1D4ED8]/20 ring-2 ring-[#3B82F6] animate-pulse'
                        : 'bg-[var(--m-surface-strong)] border border-line text-ink'
                    }`}
                    aria-label="Voice input"
                    title="Dictate with voice (Hold Space to talk)"
                  >
                    <Mic size={18} strokeWidth={1.75} aria-hidden />
                  </button>
                  <button
                    type="submit"
                    disabled={!isReadyToSubmit}
                    aria-label="Send"
                    className={`m-press w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0 ${
                      isReadyToSubmit
                        ? 'bg-[image:var(--m-grad-primary)] text-snow shadow-[var(--m-glow)]'
                        : 'bg-[var(--m-surface-strong)] border border-line text-ink-2'
                    }`}
                  >
                    <ArrowUp size={18} strokeWidth={2} aria-hidden />
                  </button>
                </div>
              )}
              {!loadingInfo && isFreeUser && (
                <p className="text-center m-caption text-ink-2 m-num">
                  {messagesUsed} of {FREE_TIER_LIMITS.aiMessagesPerDay} daily messages used
                </p>
              )}
              {!loadingInfo && !isFreeUser && (
                <p className="text-center m-caption text-ink-2">Focalyst Pro Active</p>
              )}
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
