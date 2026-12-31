import { transcribeVoiceAudio } from '../src/services/openRouterService';
import { supabase } from '../src/utils/supabase';
import { apiFetch } from '../src/services/apiClient';

export interface ProcessedVoiceNote {
  title: string;
  cleanedTranscript: string;
  summary: string;
  summarizationError?: string;
}

const FOCALYST_BACKEND_URL =
  process.env.EXPO_PUBLIC_BACKEND_URL || 'https://focalyst.online';

// Common Whisper hallucinations when audio is silent
const WHISPER_SILENCE_PHRASES = new Set([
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

/**
 * Transcribes an audio file via the authenticated Focalyst backend (/api/ai/transcribe).
 */
export async function transcribeAudioUri(audioUri: string): Promise<string> {
  const rawText = await transcribeVoiceAudio(audioUri);
  if (!rawText || !rawText.trim()) return '';

  if (WHISPER_SILENCE_PHRASES.has(rawText.toLowerCase().trim())) {
    return '';
  }

  return rawText.trim();
}

/**
 * Cleans grammar/punctuation and summarizes ONLY what the user actually said
 * via the authenticated Focalyst backend (/api/ai/voice-summary).
 */
export async function processTranscriptWithAI(
  rawTranscript: string,
  options?: { previousSummary?: string; isRegenerate?: boolean }
): Promise<ProcessedVoiceNote> {
  if (!rawTranscript || !rawTranscript.trim()) {
    return {
      title: 'Voice Note',
      cleanedTranscript: '',
      summary: '',
    };
  }

  try {
    const { data: sessionData } = await supabase.auth.getSession();
    const accessToken = sessionData?.session?.access_token;
    if (!accessToken) {
      return {
        title: 'Voice Note',
        cleanedTranscript: rawTranscript,
        summary: rawTranscript,
        summarizationError: 'Not signed in. Saved raw transcript instead.',
      };
    }

    const res = await fetch(`${FOCALYST_BACKEND_URL}/api/ai/voice-summary`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        transcript: rawTranscript.trim(),
        skipSave: true,
        ...(options?.previousSummary !== undefined ? { previousSummary: options.previousSummary } : {}),
        ...(options?.isRegenerate !== undefined ? { isRegenerate: options.isRegenerate } : {}),
      }),
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      throw new Error(`Voice summary endpoint returned ${res.status}${errBody ? `: ${errBody.slice(0, 120)}` : ''}`);
    }

    const data = await res.json();

    // If an older server deployment created a note row when skipSave was not yet active,
    // remove the temporary duplicate row so VoiceNoteContext's own insert remains canonical.
    if (data?.note?.id) {
      void apiFetch(`/api/notes/${encodeURIComponent(String(data.note.id))}`, {
        method: 'DELETE',
      }).catch(() => {});
    }

    return {
      title: data?.title || data?.note?.title || 'Voice Note',
      cleanedTranscript: data?.cleanedTranscript || data?.note?.transcript || rawTranscript,
      summary: data?.summary || data?.note?.content || rawTranscript,
    };
  } catch (err: any) {
    console.warn('[Voice Note AI] Backend summarization fallback to raw transcript:', err);
    return {
      title: 'Voice Note',
      cleanedTranscript: rawTranscript,
      summary: rawTranscript,
      summarizationError: err?.message || 'Could not reach AI summarization service.',
    };
  }
}


