import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  TextInput,
  ScrollView,
  ActivityIndicator,
  Alert,
  DeviceEventEmitter,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter, Stack } from 'expo-router';
import { supabase } from '../../src/utils/supabase';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import * as Crypto from 'expo-crypto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Markdown from 'react-native-markdown-display';
import { RichEditor, RichToolbar, actions } from 'react-native-pell-rich-editor';
import { debounce } from 'lodash';
import NetInfo from '@react-native-community/netinfo';
import { processTranscriptWithAI } from '../../services/voiceNoteAI';
import { ContentColumn } from '../../src/layout/adaptive';
import { escapeHtml, markdownToHtml } from '../../src/utils/markdownToHtml';
import { queryCache } from '../../src/utils/queryCache';
import { getLocalYYYYMMDD } from '../../components/plan/TaskForm';
import {
  parseVoiceNoteSummary,
  normalizeActionItemKey,
  type VoiceNoteActionItem,
} from '../../src/utils/voiceNoteActionItems';

function cleanContent(text: string): string {
  if (!text) return '';
  return text
    .replace(/<\/li>\s*<li>/g, '\n')
    .replace(/<li>/g, '- ')
    .replace(/<\/li>/g, '\n')
    .replace(/<\/?ul>/g, '')
    .replace(/<\/?ol>/g, '')
    .replace(/<p>/g, '')
    .replace(/<\/p>/g, '\n\n')
    .replace(/<br\s*\/?>/g, '\n')
    .replace(/^[ \t]+([*-]\s)/gm, '$1')
    .trim();
}

const getMarkdownStyles = (isDarkMode: boolean) => ({
  body: {
    color: isDarkMode ? '#f8fafc' : '#0f172a',
    fontSize: 15,
    lineHeight: 23,
  },
  paragraph: {
    color: isDarkMode ? '#f8fafc' : '#0f172a',
    fontSize: 15,
    lineHeight: 23,
    marginBottom: 12,
  },
  bullet_list: {
    marginVertical: 6,
  },
  list_item: {
    marginVertical: 4,
  },
  bullet_list_icon: {
    color: '#ed6c4c',
    fontSize: 15,
    lineHeight: 23,
  },
  bullet_list_content: {
    color: isDarkMode ? '#f8fafc' : '#0f172a',
    fontSize: 15,
    lineHeight: 23,
  },
  ordered_list: {
    marginVertical: 6,
  },
  ordered_list_icon: {
    color: '#ed6c4c',
    fontSize: 15,
    lineHeight: 23,
  },
  ordered_list_content: {
    color: isDarkMode ? '#f8fafc' : '#0f172a',
    fontSize: 15,
    lineHeight: 23,
  },
  strong: {
    color: isDarkMode ? '#ffffff' : '#000000',
    fontWeight: '700' as const,
  },
  em: {
    color: isDarkMode ? 'rgba(255, 255, 255, 0.85)' : '#334155',
    fontStyle: 'italic' as const,
  },
  code_block: {
    backgroundColor: isDarkMode ? '#1c2633' : '#f1f5f9',
    borderColor: isDarkMode ? 'rgba(255, 255, 255, 0.12)' : '#cbd5e1',
    borderWidth: 1,
    borderRadius: 8,
    padding: 12,
    color: isDarkMode ? '#f8fafc' : '#0f172a',
    fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
    fontSize: 13,
    marginVertical: 6,
  },
  fence: {
    backgroundColor: isDarkMode ? '#1c2633' : '#f1f5f9',
    borderColor: isDarkMode ? 'rgba(255, 255, 255, 0.12)' : '#cbd5e1',
    borderWidth: 1,
    borderRadius: 8,
    padding: 12,
    color: isDarkMode ? '#f8fafc' : '#0f172a',
    fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
    fontSize: 13,
    marginVertical: 6,
  },
  code_inline: {
    backgroundColor: isDarkMode ? '#1c2633' : '#f1f5f9',
    borderColor: isDarkMode ? 'rgba(255, 255, 255, 0.12)' : '#cbd5e1',
    borderWidth: 1,
    borderRadius: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
    color: isDarkMode ? '#f8fafc' : '#0f172a',
    fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
    fontSize: 13,
  },
  blockquote: {
    backgroundColor: isDarkMode ? '#1c2633' : '#f1f5f9',
    borderColor: isDarkMode ? '#4a6c8c' : '#315472',
    borderLeftWidth: 4,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginVertical: 6,
    borderRadius: 4,
    color: isDarkMode ? '#f8fafc' : '#0f172a',
  },
  heading1: {
    color: isDarkMode ? '#ffffff' : '#0f172a',
    fontWeight: '700' as const,
    fontSize: 22,
    marginBottom: 8,
    marginTop: 12,
  },
  heading2: {
    color: isDarkMode ? '#ffffff' : '#0f172a',
    fontWeight: '700' as const,
    fontSize: 18,
    marginBottom: 6,
    marginTop: 10,
  },
  heading3: {
    color: isDarkMode ? '#ffffff' : '#0f172a',
    fontWeight: '600' as const,
    fontSize: 16,
    marginBottom: 4,
    marginTop: 8,
  },
  hr: {
    backgroundColor: isDarkMode ? 'rgba(255, 255, 255, 0.15)' : '#e2e8f0',
    height: 1,
    marginVertical: 12,
  },
});


// ─── Brand colors ─────────────────────────────────────────────────────────
const BRAND      = '#4a6c8c';
const ACCENT     = '#ff6b2b';
const BG         = '#f8fafc';
const CARD       = '#ffffff';
const BORDER     = '#e2e8f0';
const TEXT_PRI   = '#0f172a';
const TEXT_SEC   = '#64748b';
const TEXT_MUTED = '#94a3b8';

// ─── Color Picker Palette ─────────────────────────────────────────────────
const COLOR_SWATCHES = [
  { label: 'Black',   hex: '#000000' },
  { label: 'White',   hex: '#FFFFFF' },
  { label: 'Red',     hex: '#EF4444' },
  { label: 'Orange',  hex: '#F97316' },
  { label: 'Yellow',  hex: '#EAB308' },
  { label: 'Green',   hex: '#22C55E' },
  { label: 'Blue',    hex: '#3B82F6' },
  { label: 'Purple',  hex: '#A855F7' },
  { label: 'Pink',    hex: '#EC4899' },
  { label: 'Teal',    hex: '#14B8A6' },
];

const HIGHLIGHT_SWATCHES = [
  { label: 'None',          hex: 'transparent' },
  { label: 'Yellow',        hex: '#FEF08A' },
  { label: 'Green',         hex: '#BBF7D0' },
  { label: 'Blue',          hex: '#BFDBFE' },
  { label: 'Pink',          hex: '#FBCFE8' },
  { label: 'Orange',        hex: '#FED7AA' },
];

const PRESET_COLORS = ['#000000', '#FF3B30', '#007AFF', '#34C759', '#FFCC00', '#FF9500', '#AF52DE'];
const ADDED_ACTIONS_STORAGE_KEY = '@focalyst_voice_note_added_actions_v1';

interface Note {
  id: string;
  user_id: string;
  title: string;
  content: string | null;      // Gemini summary for voice, body text for standard notes
  transcript?: string | null;   // Raw audio transcription for voice notes
  note_type: 'text' | 'voice';
  is_favourite: boolean;
  created_at: string;
  updated_at: string;
}

export default function NoteDetailScreen() {
  const { id } = useLocalSearchParams();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const richText = useRef<RichEditor>(null);

  const [note, setNote] = useState<Note | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Edit fields
  const [noteTitle, setNoteTitle] = useState('');
  const [noteContent, setNoteContent] = useState('');
  const [isFavourite, setIsFavourite] = useState(false);

  // Voice viewer fields
  const [activeTab, setActiveTab] = useState<'summary' | 'transcript'>('summary');
  const [isRegenerating, setIsRegenerating] = useState(false);

  // Voice action-item -> To-Do state
  const [addedActionKeys, setAddedActionKeys] = useState<string[]>([]);
  const [todayTaskKeys, setTodayTaskKeys] = useState<string[]>([]);
  const [addingActionKeys, setAddingActionKeys] = useState<Record<string, boolean>>({});
  const [isAddingAll, setIsAddingAll] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const addingKeysRef = useRef<Set<string>>(new Set());
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [isDarkMode, setIsDarkMode] = useState(true);

  // ─── Save status indicator ──────────────────────────────────────────────
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'offline'>('idle');

  // ─── Color picker state ─────────────────────────────────────────────────
  const [activePicker, setActivePicker] = useState<'text' | 'highlight' | null>(null);

  // ─── Draft key for AsyncStorage ─────────────────────────────────────────
  const draftKey = `@note_draft_${id}`;

  const showToast = useCallback((message: string) => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    setToastMessage(message);
    toastTimerRef.current = setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 2400);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  // Load persisted added action keys & today's active tasks for duplicate prevention
  const loadAddedAndTodayTasks = useCallback(async () => {
    const noteIdStr = id ? String(id) : '';
    if (!noteIdStr || noteIdStr === 'new') return;

    try {
      const raw = await AsyncStorage.getItem(ADDED_ACTIONS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, string[]>;
        if (Array.isArray(parsed?.[noteIdStr])) {
          setAddedActionKeys(parsed[noteIdStr]);
        }
      }
    } catch {
      // Ignore storage read errors
    }

    try {
      const todayYMD = getLocalYYYYMMDD();
      const { data: { session } } = await supabase.auth.getSession();
      const activeUserId = session?.user?.id;
      if (!activeUserId) {
        const cached = queryCache.getSync<any[]>('user:guest:tasks') || [];
        const keys = cached
          .filter((t) => !t.is_completed && (!t.due_date || t.due_date <= todayYMD) && t.title)
          .map((t) => normalizeActionItemKey(String(t.title)))
          .filter(Boolean);
        setTodayTaskKeys(keys);
        return;
      }

      const { data: tasksData } = await supabase
        .from('tasks')
        .select('title, due_date, is_completed')
        .eq('user_id', activeUserId)
        .eq('is_completed', false);

      if (Array.isArray(tasksData)) {
        const keys = tasksData
          .filter((t) => (!t.due_date || t.due_date <= todayYMD) && t.title)
          .map((t) => normalizeActionItemKey(String(t.title)))
          .filter(Boolean);
        setTodayTaskKeys(keys);
      }
    } catch {
      // Ignore task lookup failures
    }
  }, [id]);

  useEffect(() => {
    loadAddedAndTodayTasks();
    const sub = DeviceEventEmitter.addListener('refreshPlanData', loadAddedAndTodayTasks);
    return () => sub.remove();
  }, [loadAddedAndTodayTasks]);

  useEffect(() => {
    const checkTheme = async () => {
      try {
        const val = await AsyncStorage.getItem('darkMode');
        if (val !== null) {
          setIsDarkMode(val === 'true');
        }
      } catch (e) {
        console.warn('Error loading theme:', e);
      }
    };
    checkTheme();

    const sub = DeviceEventEmitter.addListener('themeChanged', (newVal: boolean) => {
      setIsDarkMode(newVal);
    });
    return () => sub.remove();
  }, []);

  // ─── STEP 5: Background Sync Recovery ───────────────────────────────────
  useEffect(() => {
    const unsubscribe = NetInfo.addEventListener(async (state) => {
      if (state.isConnected) {
        try {
          const localDraft = await AsyncStorage.getItem(draftKey);
          if (localDraft) {
            const { error } = await supabase
              .from('notes')
              .update({ content: localDraft, updated_at: new Date().toISOString() })
              .eq('id', id);
            if (!error) {
              await AsyncStorage.removeItem(draftKey);
              setSaveStatus('saved');

            }
          }
        } catch (e) {
          console.warn('Background sync failed:', e);
        }
      }
    });
    return () => unsubscribe();
  }, [id, draftKey]);

  // ─── STEP 5: Initial Load — local-first ─────────────────────────────────
  useEffect(() => {
    if (id) {
      loadNoteLocalFirst();
    }
  }, [id]);

  async function loadNoteLocalFirst() {
    try {
      setLoading(true);

      // Phase A: Check local draft first
      const localDraft = await AsyncStorage.getItem(draftKey);

      // Phase B: Fetch from Supabase
      const { data, error } = await supabase
        .from('notes')
        .select('*')
        .eq('id', id)
        .single();

      if (error) throw error;
      if (data) {
        const fetched = data as Note;
        setNote(fetched);
        setNoteTitle(fetched.title || '');
        setIsFavourite(fetched.is_favourite || false);

        // Use local draft if it exists, otherwise use cloud content
        if (localDraft) {
          setNoteContent(localDraft);
          setSaveStatus('offline');
        } else {
          setNoteContent(fetched.content || '');
        }
      }
    } catch (e: any) {
      Alert.alert('Error', e.message || 'Could not load note');
      router.back();
    } finally {
      setLoading(false);
    }
  }

  // ─── STEP 4: Offline-First Storage Engine ───────────────────────────────
  const syncNoteToStorageAndCloud = useCallback(async (htmlContent: string) => {
    try {
      // Phase A: Local First — immediately persist to AsyncStorage
      await AsyncStorage.setItem(draftKey, htmlContent);
      setSaveStatus('saving');

      // Phase B: Network Check
      const netState = await NetInfo.fetch();

      // Phase C: Cloud Sync
      if (netState.isConnected) {
        const { error } = await supabase
          .from('notes')
          .update({ content: htmlContent, updated_at: new Date().toISOString() })
          .eq('id', id);

        if (!error) {
          // Success — remove local draft, it's synced
          await AsyncStorage.removeItem(draftKey);
          setSaveStatus('saved');
        } else {
          // Cloud save failed, but local draft is safe
          setSaveStatus('offline');
          console.warn('Cloud sync failed, draft saved locally:', error.message);
        }
      } else {
        // No connection — data is safe in AsyncStorage
        setSaveStatus('offline');
      }
    } catch (e) {
      console.warn('syncNoteToStorageAndCloud error:', e);
      setSaveStatus('offline');
    }
  }, [id, draftKey]);

  // ─── STEP 3: Debounced Auto-Save ────────────────────────────────────────
  const debouncedSave = useMemo(
    () =>
      debounce(async (htmlContent: string) => {
        await syncNoteToStorageAndCloud(htmlContent);
      }, 1500),
    [syncNoteToStorageAndCloud]
  );

  // Cleanup debounce on unmount
  useEffect(() => {
    return () => {
      debouncedSave.cancel();
    };
  }, [debouncedSave]);

  // ─── Title debounced save ───────────────────────────────────────────────
  const debouncedTitleSave = useMemo(
    () =>
      debounce(async (title: string) => {
        try {
          setSaveStatus('saving');
          const netState = await NetInfo.fetch();
          if (netState.isConnected) {
            await supabase
              .from('notes')
              .update({ title: title.trim(), updated_at: new Date().toISOString() })
              .eq('id', id);
            setSaveStatus('saved');
          } else {
            setSaveStatus('offline');
          }
        } catch (e) {
          console.warn('Title auto-save failed:', e);
          setSaveStatus('offline');
        }
      }, 1500),
    [id]
  );

  useEffect(() => {
    return () => {
      debouncedTitleSave.cancel();
    };
  }, [debouncedTitleSave]);

  // ─── Editor change handler ──────────────────────────────────────────────
  const handleEditorChange = useCallback((html: string) => {
    setNoteContent(html);
    debouncedSave(html);
  }, [debouncedSave]);

  async function handleSave() {
    if (!noteTitle.trim()) {
      Alert.alert('Missing Title', 'Please enter a title.');
      return;
    }
    setSaving(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');

      // Get the latest HTML content from the editor
      let currentContent = noteContent;
      if (richText.current) {
        try {
          const html = await richText.current.getContentHtml();
          if (html !== undefined && html !== null) {
            currentContent = html;
          }
        } catch (e) {
          // Fall back to state content
        }
      }

      const now = new Date().toISOString();
      const payload = {
        user_id: user.id,
        title: noteTitle.trim(),
        content: currentContent,
        is_favourite: isFavourite,
        note_type: note?.note_type || 'text',
        updated_at: now,
      };

      let query;
      if (id === 'new') {
        query = supabase.from('notes').insert([{ ...payload, created_at: now }]);
      } else {
        query = supabase.from('notes').update(payload).eq('id', id);
      }

      const { error } = await query;
      if (error) throw error;

      // Clear any local draft on successful manual save
      await AsyncStorage.removeItem(draftKey);
      setSaveStatus('saved');
      router.back();
    } catch (e: any) {
      Alert.alert('Error', e.message || 'Failed to save note');
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleFavorite() {
    const nextVal = !isFavourite;
    setIsFavourite(nextVal);
    try {
      await supabase
        .from('notes')
        .update({ is_favourite: nextVal })
        .eq('id', id);
    } catch (e) {
      console.warn('Could not sync favorite toggle with Supabase');
    }
  }

  async function handleDelete() {
    Alert.alert('Delete Note', 'This action cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            const { error } = await supabase.from('notes').delete().eq('id', id);
            if (error) throw error;
            // Also clear any local draft
            await AsyncStorage.removeItem(draftKey);
            router.back();
          } catch (e: any) {
            Alert.alert('Error', e.message || 'Could not delete note');
          }
        },
      },
    ]);
  }

  async function copyText(text: string) {
    try {
      await Clipboard.setStringAsync(text);
      Alert.alert('Copied ✓', 'Text copied to clipboard');
    } catch {
      Alert.alert('Error', 'Could not copy to clipboard');
    }
  }

  async function handleRegenerateSummary() {
    if (!note || isRegenerating) return;
    const sourceTranscript = (note.transcript || noteContent || '').trim();
    if (!sourceTranscript) {
      Alert.alert('No Transcript', 'There is no transcript available to summarize.');
      return;
    }

    setIsRegenerating(true);
    try {
      const result = await processTranscriptWithAI(sourceTranscript, {
        previousSummary: noteContent,
        isRegenerate: true,
      });
      if (result.summarizationError) {
        Alert.alert('Regeneration Failed', result.summarizationError);
        return;
      }

      const nextTitle = result.title || noteTitle || 'Voice Note';
      const nextSummary = result.summary || noteContent;
      const updatedAt = new Date().toISOString();

      const { error } = await supabase
        .from('notes')
        .update({
          title: nextTitle,
          content: nextSummary,
          updated_at: updatedAt,
        })
        .eq('id', note.id);

      if (error) throw error;

      setNoteTitle(nextTitle);
      setNoteContent(nextSummary);
      setNote((prev) =>
        prev
          ? { ...prev, title: nextTitle, content: nextSummary, updated_at: updatedAt }
          : null
      );

      // Prune persisted added action keys to only those still present in the regenerated summary
      const nextSegments = parseVoiceNoteSummary(cleanContent(nextSummary));
      const validKeys = new Set(
        nextSegments
          .filter((seg): seg is Extract<typeof seg, { type: 'action_items' }> => seg.type === 'action_items')
          .flatMap((seg) => seg.items.map((item) => item.key))
      );
      setAddedActionKeys((prev) => {
        const filtered = prev.filter((k) => validKeys.has(k));
        AsyncStorage.getItem(ADDED_ACTIONS_STORAGE_KEY)
          .then((raw) => {
            const map = raw ? (JSON.parse(raw) as Record<string, string[]>) : {};
            map[String(note.id)] = filtered;
            return AsyncStorage.setItem(ADDED_ACTIONS_STORAGE_KEY, JSON.stringify(map));
          })
          .catch(() => {});
        return filtered;
      });

      DeviceEventEmitter.emit('notes:changed');
    } catch (err: any) {
      Alert.alert('Regeneration Failed', err?.message || 'Could not regenerate summary.');
    } finally {
      setIsRegenerating(false);
    }
  }

  async function handleExportPdf() {
    if (!note) return;
    try {
      const isVoiceNote = note.note_type === 'voice';
      const summaryHtml = isVoiceNote
        ? `<div class="label">✨ Summary</div>${markdownToHtml(noteContent)}`
        : '';
      const bodyHtml = isVoiceNote
        ? (note.transcript
            ? `<div class="label">📝 Transcript</div><p class="transcript">${escapeHtml(note.transcript).replace(/\n/g, '<br/>')}</p>`
            : '')
        : `<div>${noteContent}</div>`;

      const html = `<!DOCTYPE html><html><head><meta charset="UTF-8"/>
        <style>
          body{font-family:-apple-system,Helvetica,sans-serif;padding:40px;color:#0f172a}
          h1{color:#4a6c8c;font-size:26px;margin-bottom:4px}
          h2,h3{color:#1e293b;font-size:16px;font-weight:700;margin:18px 0 6px}
          .meta{color:#94a3b8;font-size:12px;margin-bottom:24px}
          .badge{display:inline-block;background:#4a6c8c18;color:#4a6c8c;font-size:11px;padding:2px 8px;border-radius:99px;margin-bottom:16px}
          .label{font-size:11px;font-weight:700;text-transform:uppercase;color:#94a3b8;letter-spacing:1px;margin-top:24px;margin-bottom:8px}
          p{font-size:15px;line-height:1.7;margin:0 0 10px}
          ul{margin:8px 0 12px;padding-left:20px}
          li{font-size:15px;line-height:1.6;margin-bottom:4px}
          strong{font-weight:700;color:#0f172a}
          code{background:#f1f5f9;padding:2px 5px;border-radius:4px;font-size:13px}
        </style></head><body>
        <div class="badge">${isVoiceNote ? '🎙 Voice Note' : '📄 Note'}</div>
        <h1>${escapeHtml(noteTitle || 'Untitled')}</h1>
        <div class="meta">Exported ${new Date().toLocaleDateString()} · Focalyst</div>
        ${summaryHtml}
        ${bodyHtml}
        </body></html>`;
      const { uri } = await Print.printToFileAsync({ html });
      const canShare = await Sharing.isAvailableAsync();
      if (canShare) {
        await Sharing.shareAsync(uri, { mimeType: 'application/pdf', dialogTitle: `${noteTitle}.pdf` });
      } else {
        Alert.alert('PDF Saved', uri);
      }
    } catch (e: any) {
      Alert.alert('Export Failed', e.message || 'Could not export PDF');
    }
  }

  // ─── Color picker action handlers ───────────────────────────────────────
  const handleTextColor = (hex: string) => {
    const currentEditor = richText.current as any;
    if (currentEditor?.setContentColor) {
      currentEditor.setContentColor(hex);
    } else {
      currentEditor?.setForeColor(hex);
    }
    setActivePicker(null);
  };

  const handleHighlightColor = (hex: string) => {
    if (hex === 'transparent') {
      richText.current?.setHiliteColor('transparent');
    } else {
      richText.current?.setHiliteColor(hex);
    }
    setActivePicker(null);
  };

  // ─── Save status label ─────────────────────────────────────────────────
  const renderSaveStatus = () => {
    let text = '';
    let color = isDarkMode ? '#555E75' : TEXT_MUTED;
    switch (saveStatus) {
      case 'saving':
        text = 'Saving…';
        color = isDarkMode ? '#8E95A9' : TEXT_SEC;
        break;
      case 'saved':
        text = '✓ Saved';
        color = '#22C55E';
        break;
      case 'offline':
        text = '↻ Saved offline';
        color = '#F97316';
        break;
      default:
        return null;
    }
    return <Text style={[styles.saveStatusText, { color }]}>{text}</Text>;
  };

  const isVoice = note?.note_type === 'voice';

  const summarySegments = useMemo(
    () => (isVoice ? parseVoiceNoteSummary(cleanContent(noteContent)) : []),
    [isVoice, noteContent]
  );

  const addedKeySet = useMemo(
    () => new Set([...addedActionKeys, ...todayTaskKeys]),
    [addedActionKeys, todayTaskKeys]
  );

  const persistAddedKeys = useCallback(
    async (newKeys: string[]) => {
      if (!note?.id || newKeys.length === 0) return;
      const noteIdStr = String(note.id);
      setAddedActionKeys((prev) => {
        const merged = Array.from(new Set([...prev, ...newKeys]));
        AsyncStorage.getItem(ADDED_ACTIONS_STORAGE_KEY)
          .then((raw) => {
            const map = raw ? (JSON.parse(raw) as Record<string, string[]>) : {};
            map[noteIdStr] = merged;
            return AsyncStorage.setItem(ADDED_ACTIONS_STORAGE_KEY, JSON.stringify(map));
          })
          .catch(() => {});
        return merged;
      });
      setTodayTaskKeys((prev) => Array.from(new Set([...prev, ...newKeys])));
    },
    [note?.id]
  );

  const createTodoFromActionItem = useCallback(async (item: VoiceNoteActionItem): Promise<boolean> => {
    const todayYMD = getLocalYYYYMMDD();
    const { data: { session } } = await supabase.auth.getSession();
    const activeUserId = session?.user?.id;

    if (!activeUserId) {
      const cacheKey = 'user:guest:tasks';
      const localTask = {
        id: Crypto.randomUUID(),
        user_id: 'guest',
        title: item.taskTitle,
        priority: 'medium',
        tags: [],
        due_date: todayYMD,
        is_completed: false,
        position: 0,
        created_at: new Date().toISOString(),
      };
      const existing = queryCache.getSync<any[]>(cacheKey) || [];
      queryCache.setSync(cacheKey, [localTask, ...existing]);
      return true;
    }

    const payload = {
      id: Crypto.randomUUID(),
      user_id: activeUserId,
      title: item.taskTitle,
      priority: 'medium',
      tags: [],
      due_date: todayYMD,
      is_completed: false,
      position: 0,
    };

    const { error } = await supabase
      .from('tasks')
      .insert([payload])
      .select()
      .single();

    if (error) {
      if (error.code === '42501' || error.message?.toLowerCase().includes('row-level security')) {
        const cacheKey = `user:${activeUserId}:tasks`;
        const existing = queryCache.getSync<any[]>(cacheKey) || [];
        queryCache.setSync(cacheKey, [{ ...payload, created_at: new Date().toISOString() }, ...existing]);
      } else {
        throw error;
      }
    }

    queryCache.invalidatePrefix(`user:${activeUserId}:tasks`);
    queryCache.invalidatePrefix(`user:${activeUserId}:insights`);
    queryCache.invalidatePrefix('user:');
    return true;
  }, []);

  const handleAddActionItem = useCallback(
    async (item: VoiceNoteActionItem) => {
      if (addedKeySet.has(item.key) || addingKeysRef.current.has(item.key) || isAddingAll) {
        return;
      }

      addingKeysRef.current.add(item.key);
      setAddingActionKeys((prev) => ({ ...prev, [item.key]: true }));

      try {
        await createTodoFromActionItem(item);
        await persistAddedKeys([item.key]);
        DeviceEventEmitter.emit('refreshPlanData');
        DeviceEventEmitter.emit('refreshTasks');
        try {
          Haptics.impactAsync?.(Haptics.ImpactFeedbackStyle.Light);
        } catch {
          // Ignore if haptics unavailable
        }
        showToast(`Added "${item.taskTitle}" to To-Do`);
      } catch (err: any) {
        Alert.alert('Could Not Add Task', err?.message || 'Failed to add action item to To-Do.');
      } finally {
        addingKeysRef.current.delete(item.key);
        setAddingActionKeys((prev) => {
          const next = { ...prev };
          delete next[item.key];
          return next;
        });
      }
    },
    [addedKeySet, isAddingAll, createTodoFromActionItem, persistAddedKeys, showToast]
  );

  const handleAddAllActionItems = useCallback(
    async (items: VoiceNoteActionItem[]) => {
      if (isAddingAll) return;
      const pending = items.filter(
        (item) => !addedKeySet.has(item.key) && !addingKeysRef.current.has(item.key)
      );
      if (pending.length === 0) return;

      setIsAddingAll(true);
      pending.forEach((item) => addingKeysRef.current.add(item.key));

      const succeededKeys: string[] = [];
      try {
        for (const item of pending) {
          await createTodoFromActionItem(item);
          succeededKeys.push(item.key);
        }
        if (succeededKeys.length > 0) {
          await persistAddedKeys(succeededKeys);
          DeviceEventEmitter.emit('refreshPlanData');
          DeviceEventEmitter.emit('refreshTasks');
          try {
            Haptics.impactAsync?.(Haptics.ImpactFeedbackStyle.Light);
          } catch {
            // Ignore if haptics unavailable
          }
          showToast(`Added ${succeededKeys.length} task${succeededKeys.length === 1 ? '' : 's'} to Today`);
        }
      } catch (err: any) {
        if (succeededKeys.length > 0) {
          await persistAddedKeys(succeededKeys);
          DeviceEventEmitter.emit('refreshPlanData');
          DeviceEventEmitter.emit('refreshTasks');
        }
        Alert.alert('Could Not Add All Tasks', err?.message || 'Some action items could not be added.');
      } finally {
        pending.forEach((item) => addingKeysRef.current.delete(item.key));
        setIsAddingAll(false);
      }
    },
    [isAddingAll, addedKeySet, createTodoFromActionItem, persistAddedKeys, showToast]
  );

  if (loading) {
    return (
      <View style={[styles.loadingContainer, isDarkMode && { backgroundColor: '#0B1021' }]}>
        <ActivityIndicator size="large" color={BRAND} />
        <Text style={[styles.loadingText, isDarkMode && { color: '#8E95A9' }]}>Loading note…</Text>
      </View>
    );
  }

  if (!note) return null;

  // Rich editor custom CSS for dark mode / light mode
  const editorCSS = isDarkMode
    ? `body { background-color: #0B1021; color: #FFFFFF; font-family: -apple-system, BlinkMacSystemFont, sans-serif; font-size: 15px; line-height: 1.6; padding: 4px 0; min-height: 100vh; padding-bottom: 120px; } h1, h2, h3 { color: #FFFFFF; } a { color: #4a6c8c; } code { background-color: #222A41; color: #e2e8f0; padding: 2px 6px; border-radius: 4px; font-size: 13px; } ul, ol { padding-left: 20px; } blockquote { border-left: 3px solid #4a6c8c; padding-left: 12px; color: #8E95A9; }`
    : `body { background-color: #f8fafc; color: #0f172a; font-family: -apple-system, BlinkMacSystemFont, sans-serif; font-size: 15px; line-height: 1.6; padding: 4px 0; min-height: 100vh; padding-bottom: 120px; } h1, h2, h3 { color: #0f172a; } a { color: #4a6c8c; } code { background-color: #f1f5f9; color: #334155; padding: 2px 6px; border-radius: 4px; font-size: 13px; } ul, ol { padding-left: 20px; } blockquote { border-left: 3px solid #4a6c8c; padding-left: 12px; color: #64748b; }`;

  return (
    <SafeAreaView style={[styles.container, isDarkMode && { backgroundColor: '#0B1021' }]}>
      <ContentColumn style={{ flex: 1 }}>
      <Stack.Screen options={{ headerShown: false }} />
      {/* Header */}
      <View style={[styles.header, isDarkMode && { backgroundColor: '#0B1021', borderBottomColor: '#222A41' }]}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn} activeOpacity={0.7}>
          <Ionicons name="chevron-back" size={22} color={isDarkMode ? '#FFFFFF' : BRAND} />
          <Text style={[styles.backLabel, isDarkMode && { color: '#FFFFFF' }]}>Notes</Text>
        </TouchableOpacity>
        
        <View style={styles.headerCenter}>
          {isVoice ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Ionicons name="mic" size={15} color={ACCENT} />
              <Text style={[styles.headerTitle, isDarkMode && { color: '#FFFFFF' }]}>Voice Note</Text>
            </View>
          ) : (
            <>
              <Text style={[styles.headerTitle, isDarkMode && { color: '#FFFFFF' }]} numberOfLines={1}>{noteTitle || 'Untitled'}</Text>
              {renderSaveStatus()}
            </>
          )}
        </View>

        <View style={styles.headerRight}>
          {!isVoice && (
            <TouchableOpacity onPress={handleSave} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }} style={{ marginRight: 14 }}>
              <Ionicons name="checkmark" size={24} color={isDarkMode ? '#FFFFFF' : BRAND} />
            </TouchableOpacity>
          )}
          <TouchableOpacity onPress={handleToggleFavorite} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
            <Ionicons
              name={isFavourite ? 'heart' : 'heart-outline'}
              size={24}
              color={isFavourite ? '#ff6b2b' : (isDarkMode ? '#8E95A9' : '#4a6c8c')}
            />
          </TouchableOpacity>
          <TouchableOpacity onPress={handleDelete} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }} style={{ marginLeft: 14 }}>
            <Ionicons name="trash-outline" size={20} color="#ef4444" />
          </TouchableOpacity>
        </View>
      </View>

      {isVoice ? (
        /* Voice Note Viewer */
        <View style={{ flex: 1 }}>
          <View style={[styles.voiceTitleEditContainer, isDarkMode && { backgroundColor: '#0B1021' }]}>
            <TextInput
              style={[styles.voiceTitleEditInput, isDarkMode && { color: '#FFFFFF' }]}
              value={noteTitle}
              onChangeText={(txt) => {
                setNoteTitle(txt);
                supabase.from('notes').update({ title: txt }).eq('id', id).then(
                  ({ error }) => { if (error) console.warn('Auto-save failed:', error.message); }
                );
              }}
              placeholder="Voice Note Title"
              placeholderTextColor={isDarkMode ? '#8E95A9' : TEXT_MUTED}
              selectionColor={isDarkMode ? '#FFFFFF' : BRAND}
            />
            <View style={[styles.titleDivider, isDarkMode && { backgroundColor: '#222A41' }]} />
          </View>

          {/* Tab & Copy Action Row - Perfect Alignment */}
          <View style={styles.tabActionRow}>
            <View style={[styles.tabContainer, { backgroundColor: isDarkMode ? '#16202c' : '#e2e8f0' }]}>
              {(['summary', 'transcript'] as const).map(tab => {
                const isActive = activeTab === tab;
                const tabStyle = [
                  styles.tab,
                  isActive && {
                    backgroundColor: isDarkMode ? '#222f3e' : '#ffffff',
                  }
                ];
                const tabTextStyle = [
                  styles.tabText,
                  {
                    color: isActive ? (isDarkMode ? '#ffffff' : '#0f172a') : '#94a3b8',
                    fontWeight: isActive ? ('600' as const) : ('500' as const),
                  }
                ];
                return (
                  <TouchableOpacity
                    key={tab}
                    style={tabStyle}
                    onPress={() => setActiveTab(tab)}
                    activeOpacity={0.8}
                  >
                    <Text style={tabTextStyle} numberOfLines={1}>
                      {tab === 'summary' ? 'Summary' : 'Transcript'}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              {activeTab === 'summary' && (
                <TouchableOpacity
                  style={[
                    styles.regenerateIconBtn,
                    isDarkMode
                      ? { backgroundColor: '#18213D', borderColor: '#222A41' }
                      : { backgroundColor: '#F1F5F9', borderColor: '#E2E8F0' },
                    isRegenerating && { opacity: 0.6 },
                  ]}
                  onPress={handleRegenerateSummary}
                  disabled={isRegenerating}
                  activeOpacity={0.8}
                  accessibilityLabel="Regenerate summary"
                >
                  {isRegenerating ? (
                    <ActivityIndicator size="small" color={isDarkMode ? '#F2F5FF' : '#0F172A'} />
                  ) : (
                    <Ionicons name="sync" size={18} color={isDarkMode ? '#F2F5FF' : '#0F172A'} />
                  )}
                </TouchableOpacity>
              )}

              <TouchableOpacity
                style={styles.inlineCopyBtn}
                onPress={() => copyText(activeTab === 'summary' ? noteContent : note?.transcript || '')}
                activeOpacity={0.8}
              >
                <Ionicons name="copy-outline" size={14} color="#fff" />
                <Text style={styles.inlineCopyBtnText}>Copy</Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* Content */}
          <ScrollView contentContainerStyle={styles.contentScroll} showsVerticalScrollIndicator={false}>
            {activeTab === 'summary' ? (
              summarySegments.length === 0 ? (
                <Markdown style={getMarkdownStyles(isDarkMode)}>
                  {'*No AI summary available.*'}
                </Markdown>
              ) : (
                <View>
                  {summarySegments.map((segment, segIdx) => {
                    if (segment.type === 'markdown') {
                      return (
                        <Markdown key={`md-${segIdx}`} style={getMarkdownStyles(isDarkMode)}>
                          {segment.content}
                        </Markdown>
                      );
                    }

                    const unaddedCount = segment.items.filter((it) => !addedKeySet.has(it.key)).length;

                    return (
                      <View key={`actions-${segIdx}`} style={styles.actionItemsSection}>
                        <View style={styles.actionItemsHeaderRow}>
                          <Text
                            style={[
                              styles.actionItemsHeading,
                              { color: isDarkMode ? '#ffffff' : '#0f172a' },
                            ]}
                          >
                            {segment.heading}
                          </Text>

                          {unaddedCount >= 2 && (
                            <TouchableOpacity
                              style={[
                                styles.addAllPill,
                                {
                                  backgroundColor: isDarkMode ? 'rgba(25, 81, 252, 0.16)' : 'rgba(25, 81, 252, 0.1)',
                                  borderColor: 'rgba(25, 81, 252, 0.35)',
                                },
                                isAddingAll && { opacity: 0.6 },
                              ]}
                              onPress={() => handleAddAllActionItems(segment.items)}
                              disabled={isAddingAll}
                              activeOpacity={0.75}
                              hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                            >
                              {isAddingAll ? (
                                <ActivityIndicator size="small" color="#1951fc" />
                              ) : (
                                <>
                                  <Ionicons name="add" size={14} color="#1951fc" />
                                  <Text style={styles.addAllPillText}>Add all</Text>
                                </>
                              )}
                            </TouchableOpacity>
                          )}
                        </View>

                        {segment.items.map((item) => {
                          const isAdded = addedKeySet.has(item.key);
                          const isAdding = !!addingActionKeys[item.key];
                          const leadTitle = item.displayTitle || item.taskTitle;
                          const hasSeparateDetails =
                            item.details.length > 0 &&
                            normalizeActionItemKey(item.details) !== normalizeActionItemKey(leadTitle);

                          return (
                            <View key={item.id} style={styles.actionItemRow}>
                              <View style={styles.actionItemTextWrap}>
                                <Text style={styles.actionItemBullet}>•</Text>
                                <Text
                                  style={[
                                    styles.actionItemBodyText,
                                    { color: isDarkMode ? '#f8fafc' : '#0f172a' },
                                  ]}
                                >
                                  {hasSeparateDetails ? (
                                    <>
                                      <Text
                                        style={[
                                          styles.actionItemTitleBold,
                                          { color: isDarkMode ? '#ffffff' : '#000000' },
                                        ]}
                                      >
                                        {leadTitle}:{' '}
                                      </Text>
                                      {item.details}
                                    </>
                                  ) : (
                                    item.details || leadTitle
                                  )}
                                </Text>
                              </View>

                              <TouchableOpacity
                                style={[
                                  styles.actionItemAddBtn,
                                  isAdded
                                    ? styles.actionItemAddBtnAdded
                                    : {
                                        backgroundColor: '#1951fc20',
                                        borderColor: '#1951fc',
                                      },
                                ]}
                                onPress={() => handleAddActionItem(item)}
                                disabled={isAdded || isAdding || isAddingAll}
                                activeOpacity={0.75}
                                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                                accessibilityLabel={
                                  isAdded
                                    ? `${item.taskTitle} added to To-Do`
                                    : `Add ${item.taskTitle} to To-Do`
                                }
                              >
                                {isAdding ? (
                                  <ActivityIndicator size="small" color="#1951fc" />
                                ) : isAdded ? (
                                  <Ionicons name="checkmark" size={16} color="#10b981" />
                                ) : (
                                  <Ionicons name="add" size={18} color="#1951fc" />
                                )}
                              </TouchableOpacity>
                            </View>
                          );
                        })}
                      </View>
                    );
                  })}
                </View>
              )
            ) : (
              <TextInput
                style={[
                  styles.contentText,
                  { minHeight: 200, textAlignVertical: 'top' },
                  isDarkMode && { color: 'rgba(255, 255, 255, 0.9)' }
                ]}
                multiline
                value={note?.transcript || ''}
                onChangeText={(txt) => {
                  setNote(prev => prev ? { ...prev, transcript: txt } : null);
                  supabase.from('notes').update({ transcript: txt, updated_at: new Date().toISOString() }).eq('id', id).then();
                }}
                placeholder="No transcript available. Tap to type or paste transcript..."
                placeholderTextColor={isDarkMode ? '#8E95A9' : TEXT_MUTED}
              />
            )}
            <View style={{ height: 40 }} />
          </ScrollView>

          {toastMessage ? (
            <View
              pointerEvents="none"
              style={[
                styles.toastBanner,
                {
                  backgroundColor: isDarkMode ? '#151B2E' : '#0f172a',
                  borderColor: isDarkMode ? '#222A41' : '#1e293b',
                },
              ]}
            >
              <Ionicons name="checkmark-circle" size={16} color="#10b981" />
              <Text style={styles.toastText} numberOfLines={1}>
                {toastMessage}
              </Text>
            </View>
          ) : null}

          {/* Footer - Export PDF stretched */}
          <View style={[styles.footer, isDarkMode && { backgroundColor: '#0B1021', borderTopColor: '#222A41' }]}>
            <TouchableOpacity
              style={[styles.exportBtn, isDarkMode && { borderColor: '#222A41', backgroundColor: '#151B2E' }]}
              onPress={handleExportPdf}
              activeOpacity={0.8}
            >
              <Ionicons name="document-outline" size={16} color={isDarkMode ? '#FFFFFF' : BRAND} />
              <Text style={[styles.exportBtnText, isDarkMode && { color: '#FFFFFF' }]}>Export PDF</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : (
        /* Standard Text Note Editor — Rich Text with KeyboardAvoidingView */
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={{ flex: 1 }}
          keyboardVerticalOffset={Platform.OS === 'ios' ? 0 : 0}
        >
          {/* Title Input */}
          <View style={[styles.editorTitleContainer, isDarkMode && { backgroundColor: '#0B1021' }]}>
            <TextInput
              style={[styles.editorTitleInput, isDarkMode && { color: '#FFFFFF' }]}
              placeholder="Note title…"
              placeholderTextColor={isDarkMode ? '#8E95A9' : TEXT_MUTED}
              value={noteTitle}
              onChangeText={(txt) => {
                setNoteTitle(txt);
                debouncedTitleSave(txt);
              }}
              maxLength={100}
              selectionColor={isDarkMode ? '#FFFFFF' : BRAND}
            />
            <View style={[styles.editorDivider, isDarkMode && { backgroundColor: '#222A41' }]} />
          </View>

          {/* ScrollView wrapping RichEditor */}
          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={{ flexGrow: 1, paddingBottom: 150, paddingHorizontal: 16 }}
            keyboardShouldPersistTaps="handled"
            nestedScrollEnabled
          >
            <RichEditor
              ref={richText}
              style={styles.richEditor}
              editorStyle={{
                backgroundColor: isDarkMode ? '#0B1021' : BG,
                color: isDarkMode ? '#FFFFFF' : TEXT_PRI,
                placeholderColor: isDarkMode ? '#555E75' : TEXT_MUTED,
                contentCSSText: editorCSS,
                initialCSSText: "body { min-height: 100vh; padding-bottom: 120px; }",
              }}
              placeholder="Start writing your thoughts…"
              initialContentHTML={noteContent}
              onChange={handleEditorChange}
              useContainer={true}
              initialHeight={400}
              {...{ androidHardwareAccelerationDisabled: true } as any}
            />
          </ScrollView>

          {/* ─── Color Picker Tray (shown above toolbar) ──────────────── */}
          {activePicker !== null && (
            <View style={[
              styles.colorPickerContainer,
              isDarkMode && { backgroundColor: '#1A2035', borderTopColor: '#2A3350' }
            ]}>
              {/* Title indicator for current mode */}
              <View style={styles.colorModeToggle}>
                <View
                  style={[
                    styles.colorModeBtn,
                    { backgroundColor: isDarkMode ? '#2A3350' : '#E0E4EB' },
                  ]}
                >
                  <Ionicons
                    name={activePicker === 'text' ? "text" : "brush"}
                    size={14}
                    color={isDarkMode ? '#FFFFFF' : BRAND}
                  />
                  <Text style={[styles.colorModeLabel, { color: isDarkMode ? '#FFFFFF' : BRAND }]}>
                    {activePicker === 'text' ? "Text Color" : "Highlight Color"}
                  </Text>
                </View>
              </View>

              {/* Preset Swatches ScrollView */}
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={{ paddingVertical: 10 }}
                keyboardShouldPersistTaps="always"
              >
                {PRESET_COLORS.map((color) => (
                  <TouchableOpacity
                    key={color}
                    style={{
                      width: 36,
                      height: 36,
                      borderRadius: 18,
                      backgroundColor: color,
                      marginHorizontal: 12,
                      borderWidth: 1,
                      borderColor: isDarkMode ? '#2A3350' : '#ddd',
                    }}
                    onPress={() => {
                      richText.current?.focusContentEditor();
                      setTimeout(() => {
                        if (activePicker === 'text') {
                          richText.current?.injectJavascript(`document.execCommand('foreColor', false, '${color}');`);
                        }
                        if (activePicker === 'highlight') {
                          richText.current?.injectJavascript(`document.execCommand('hiliteColor', false, '${color}');`);
                          richText.current?.injectJavascript(`document.execCommand('backColor', false, '${color}');`);
                        }
                        setActivePicker(null);
                      }, 50);
                    }}
                  />
                ))}
              </ScrollView>
            </View>
          )}

          {/* ─── STEP 2: Apple-Style RichToolbar ─────────────────────── */}
          <RichToolbar
            editor={richText}
            getEditor={() => richText.current}
            style={[
              styles.richToolbar,
              isDarkMode && { backgroundColor: '#1A2035', borderTopColor: '#2A3350' },
            ]}
            flatContainerStyle={styles.toolbarFlatContainer}
            iconTint={isDarkMode ? '#8E95A9' : TEXT_SEC}
            selectedIconTint={isDarkMode ? '#FFFFFF' : BRAND}
            selectedButtonStyle={{
              backgroundColor: isDarkMode ? '#2A3350' : '#E8F0FE',
              borderRadius: 6,
            }}
            actions={[
              actions.undo,
              actions.redo,
              actions.setBold,
              actions.setItalic,
              actions.setUnderline,
              actions.setStrikethrough,
              actions.heading1,
              actions.checkboxList,
              actions.insertBulletsList,
              actions.insertOrderedList,
              actions.indent,
              actions.outdent,
              actions.alignLeft,
              actions.alignCenter,
              actions.alignRight,
              actions.alignFull,
              'textColor',
              'highlightColor',
            ]}
            iconMap={{
              textColor: ({ tintColor }: { tintColor: string }) => (
                <View style={{ alignItems: 'center', justifyContent: 'center' }}>
                  <Text style={{ fontSize: 16, fontWeight: 'bold', color: activePicker === 'text' ? (isDarkMode ? '#FFFFFF' : BRAND) : tintColor, lineHeight: 16 }}>A</Text>
                  <View style={{ width: 14, height: 2, backgroundColor: activePicker === 'text' ? (isDarkMode ? '#FFFFFF' : BRAND) : tintColor, marginTop: 1 }} />
                </View>
              ),
              highlightColor: ({ tintColor }: { tintColor: string }) => (
                <Ionicons name="brush" size={19} color={activePicker === 'highlight' ? (isDarkMode ? '#FFFFFF' : BRAND) : tintColor} />
              ),
            }}
            textColor={() => setActivePicker(activePicker === 'text' ? null : 'text')}
            highlightColor={() => setActivePicker(activePicker === 'highlight' ? null : 'highlight')}
            {...{
              customAction: (action: string) => {
                if (action === 'textColor') setActivePicker('text');
                if (action === 'highlightColor') setActivePicker('highlight');
              }
            } as any}
          />
        </KeyboardAvoidingView>
      )}
      </ContentColumn>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: BG,
  },
  loadingContainer: {
    flex: 1,
    backgroundColor: BG,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 12,
  },
  loadingText: {
    color: TEXT_SEC,
    fontSize: 14,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: BORDER,
    backgroundColor: CARD,
  },
  backBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    flex: 1,
  },
  backLabel: {
    color: BRAND,
    fontSize: 15,
    fontWeight: '500',
  },
  headerCenter: {
    flex: 2,
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  headerTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: TEXT_PRI,
    maxWidth: 140,
  },
  saveStatusText: {
    fontSize: 11,
    fontWeight: '500',
  },
  headerRight: {
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  // Voice note styling
  aiBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 20,
    paddingVertical: 10,
  },
  aiBadgeText: {
    fontSize: 12,
    color: ACCENT,
    fontWeight: '600',
  },
  voiceTitleEditContainer: {
    paddingHorizontal: 20,
    marginTop: 14,
    marginBottom: 6,
  },
  voiceTitleEditInput: {
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '700',
    color: TEXT_PRI,
    paddingBottom: 4,
  },
  titleDivider: {
    height: 1,
    backgroundColor: BORDER,
    marginVertical: 12,
  },
  tabActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 20,
    marginTop: 6,
    marginBottom: 16,
  },
  tabContainer: {
    flex: 1,
    flexDirection: 'row',
    height: 42,
    borderRadius: 999,
    backgroundColor: '#16202c',
    padding: 4,
    alignItems: 'center',
  },
  tab: {
    flex: 1,
    height: 34,
    paddingHorizontal: 16,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabActive: {
    backgroundColor: '#222f3e',
  },
  tabText: {
    fontSize: 14,
    fontWeight: '500',
    color: '#94a3b8',
  },
  tabTextActive: {
    color: '#ffffff',
    fontWeight: '600',
  },
  regenerateIconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inlineCopyBtn: {
    height: 42,
    paddingHorizontal: 18,
    borderRadius: 999,
    backgroundColor: '#1951FC',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  inlineCopyBtnText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '600',
  },
  contentScroll: {
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 120,
  },
  contentText: {
    fontSize: 15,
    color: TEXT_PRI,
    lineHeight: 25,
  },
  actionItemsSection: {
    marginTop: 8,
    marginBottom: 8,
  },
  actionItemsHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
    gap: 12,
  },
  actionItemsHeading: {
    fontSize: 16,
    fontWeight: '600',
  },
  addAllPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    minHeight: 28,
    justifyContent: 'center',
  },
  addAllPillText: {
    color: '#1951fc',
    fontSize: 12.5,
    fontWeight: '700',
  },
  actionItemRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 5,
  },
  actionItemTextWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  actionItemBullet: {
    color: '#ed6c4c',
    fontSize: 15,
    lineHeight: 23,
    fontWeight: '700',
  },
  actionItemBodyText: {
    flex: 1,
    fontSize: 15,
    lineHeight: 23,
  },
  actionItemTitleBold: {
    fontWeight: '700',
  },
  actionItemAddBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  actionItemAddBtnAdded: {
    backgroundColor: 'rgba(16, 185, 129, 0.14)',
    borderColor: '#10b981',
  },
  toastBanner: {
    position: 'absolute',
    bottom: 92,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 999,
    borderWidth: 1,
    maxWidth: '88%',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 6,
  },
  toastText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
  },
  footer: {
    flexDirection: 'row',
    padding: 16,
    borderTopWidth: 1,
    borderTopColor: BORDER,
    backgroundColor: CARD,
    gap: 12,
  },
  exportBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1.5,
    borderColor: BRAND,
    borderRadius: 25,
    height: 50,
    paddingHorizontal: 16,
  },
  exportBtnText: {
    color: BRAND,
    fontSize: 14,
    fontWeight: '600',
  },
  // Text Editor styling
  editorTitleContainer: {
    paddingHorizontal: 20,
    marginTop: 14,
    marginBottom: 6,
    backgroundColor: BG,
  },
  editorTitleInput: {
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '700',
    color: TEXT_PRI,
    paddingBottom: 4,
  },
  editorDivider: {
    height: 1,
    backgroundColor: BORDER,
    marginVertical: 12,
  },
  // Rich Editor
  richEditor: {
    flex: 1,
    minHeight: 300,
  },
  // ─── Apple-Style Rich Toolbar ───────────────────────────────────────────
  richToolbar: {
    backgroundColor: '#D1D3D9',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#B8BBC2',
    height: 44,
    elevation: 0,
    shadowOpacity: 0,
  },
  toolbarFlatContainer: {
    paddingHorizontal: 4,
    gap: 2,
  },
  // ─── Color Picker ──────────────────────────────────────────────────────
  colorPickerContainer: {
    backgroundColor: '#EFF1F5',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#B8BBC2',
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  colorModeToggle: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 8,
  },
  colorModeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: 'transparent',
  },
  colorModeBtnActive: {
    backgroundColor: '#E0E4EB',
  },
  colorModeLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: TEXT_SEC,
  },
  swatchRow: {
    flexDirection: 'row',
    gap: 10,
    paddingVertical: 4,
    alignItems: 'center',
  },
  swatch: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
    elevation: 2,
  },
  swatchTransparent: {
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    borderStyle: 'dashed',
  },
  colorIconBtn: {
    padding: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
