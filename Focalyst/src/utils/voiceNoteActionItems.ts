export interface VoiceNoteActionItem {
  id: string;
  key: string;
  rawText: string;
  taskTitle: string;
  displayTitle?: string;
  details: string;
}

export type VoiceNoteSummarySegment =
  | {
      type: 'markdown';
      content: string;
    }
  | {
      type: 'action_items';
      heading: string;
      items: VoiceNoteActionItem[];
    };

const GENERIC_ACTION_LABELS = new Set([
  'next step',
  'next steps',
  'action',
  'actions',
  'action item',
  'action items',
  'task',
  'tasks',
  'to do',
  'to-do',
  'todo',
  'follow up',
  'follow-up',
  'followup',
  'reminder',
  'reminders',
  'priority',
  'note',
  'notes',
  'update',
  'pending',
  'summary',
  'goal',
  'objective',
  'result',
  'recommendation',
  'suggestion',
  'plan',
]);

const NUMBERED_GENERIC_LABEL_RE =
  /^(?:(?:step|item|task|action|todo|to-do|priority|point|note)\s*#?\d+|#?\d+)$/i;

const DANGLING_END_WORDS = new Set([
  'to',
  'for',
  'and',
  'or',
  'the',
  'a',
  'an',
  'of',
  'in',
  'on',
  'at',
  'with',
  'about',
]);

const FILLER_PREFIXES = [
  /^i\s+need\s+to\s+/i,
  /^we\s+need\s+to\s+/i,
  /^you\s+need\s+to\s+/i,
  /^they\s+need\s+to\s+/i,
  /^i\s+have\s+to\s+/i,
  /^we\s+have\s+to\s+/i,
  /^you\s+have\s+to\s+/i,
  /^i\s+should\s+/i,
  /^we\s+should\s+/i,
  /^you\s+should\s+/i,
  /^i\s+want\s+to\s+/i,
  /^i\s+plan\s+to\s+/i,
  /^remember\s+to\s+/i,
  /^make\s+sure\s+to\s+/i,
  /^don['’]t\s+forget\s+to\s+/i,
  /^need\s+to\s+/i,
  /^have\s+to\s+/i,
  /^should\s+/i,
  /^plan\s+to\s+/i,
  /^try\s+to\s+/i,
  /^go\s+ahead\s+and\s+/i,
  /^it\s+is\s+(?:needed|necessary|important|required)\s+to\s+/i,
  /^(?:action|work|effort|steps?|time)\s+(?:is|are)\s+(?:needed|required)\s+to\s+/i,
];

function isGenericActionLabel(label: string): boolean {
  const normalized = stripMarkdownFormatting(label)
    .toLowerCase()
    .replace(/[:.,;!?]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (normalized.length < 3) return true;
  if (GENERIC_ACTION_LABELS.has(normalized)) return true;
  if (NUMBERED_GENERIC_LABEL_RE.test(normalized)) return true;
  return false;
}

export function stripMarkdownFormatting(text: string): string {
  return text
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/[*_`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeActionItemKey(title: string): string {
  return stripMarkdownFormatting(title)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function capitalizeFirst(text: string): string {
  if (!text) return '';
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function capWordsCleanly(text: string, maxWords = 7): string {
  const words = text.split(/\s+/).filter(Boolean);
  const sliced = words.length <= maxWords ? words : words.slice(0, maxWords);
  while (sliced.length > 2 && DANGLING_END_WORDS.has(sliced[sliced.length - 1].toLowerCase())) {
    sliced.pop();
  }
  return sliced.join(' ');
}

function extractConciseImperativeTitle(sourceText: string, maxWords = 7): string {
  let concise = stripMarkdownFormatting(sourceText).replace(/[.!?;:,]+$/, '').trim();

  // Convert passive "Further investigation is needed to X" -> "Investigate and X"
  if (/^further\s+investigation\s+is\s+needed\s+to\s+/i.test(concise)) {
    concise = concise.replace(/^further\s+investigation\s+is\s+needed\s+to\s+/i, 'Investigate and ');
  }

  let changed = true;
  while (changed) {
    changed = false;
    for (const pattern of FILLER_PREFIXES) {
      if (pattern.test(concise)) {
        concise = concise.replace(pattern, '').trim();
        changed = true;
      }
    }
  }

  concise = concise.replace(/[.!?;:,]+$/, '').trim();
  return capitalizeFirst(capWordsCleanly(concise || stripMarkdownFormatting(sourceText), maxWords));
}

export function extractActionItemTaskTitle(rawBulletText: string): {
  taskTitle: string;
  displayTitle?: string;
  details: string;
} {
  const trimmed = rawBulletText.trim();

  // Primary rule: **Title:** Description, **Title**: Description, or Title: Description
  const boldColonMatch = /^\*\*([^*]+?):\*\*\s*(.*)$/.exec(trimmed)
    || /^\*\*([^*]+?)\*\*:\s*(.*)$/.exec(trimmed);
  if (boldColonMatch) {
    const cleanTitle = stripMarkdownFormatting(boldColonMatch[1]).replace(/[:.,;!?]+$/, '').trim();
    const cleanDetails = stripMarkdownFormatting(boldColonMatch[2]);
    if (cleanTitle) {
      if (isGenericActionLabel(cleanTitle) && cleanDetails) {
        return {
          taskTitle: extractConciseImperativeTitle(cleanDetails, 7),
          displayTitle: cleanTitle,
          details: cleanDetails,
        };
      }
      return {
        taskTitle: capitalizeFirst(capWordsCleanly(cleanTitle, 7)),
        displayTitle: cleanTitle,
        details: cleanDetails,
      };
    }
  }

  const plainText = stripMarkdownFormatting(trimmed);
  const colonIdx = plainText.indexOf(':');
  if (colonIdx > 0 && colonIdx <= 60) {
    const beforeColon = plainText.slice(0, colonIdx).trim();
    const afterColon = plainText.slice(colonIdx + 1).trim();
    // Avoid splitting URLs like http:// or https://
    if (!/^https?$/i.test(beforeColon) && !afterColon.startsWith('//')) {
      const cleanTitle = beforeColon.replace(/[:.,;!?]+$/, '').trim();
      if (cleanTitle) {
        if (isGenericActionLabel(cleanTitle) && afterColon) {
          return {
            taskTitle: extractConciseImperativeTitle(afterColon, 7),
            displayTitle: cleanTitle,
            details: afterColon,
          };
        }
        return {
          taskTitle: capitalizeFirst(capWordsCleanly(cleanTitle, 7)),
          displayTitle: cleanTitle,
          details: afterColon,
        };
      }
    }
  }

  // Fallback rule: strip conversational/passive filler prefixes and cap cleanly
  return {
    taskTitle: extractConciseImperativeTitle(plainText, 7),
    details: plainText,
  };
}

function isActionItemsHeading(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return false;
  const withoutHashes = trimmed.replace(/^#{1,6}\s*/, '');
  const withoutBold = withoutHashes.replace(/^\*{1,2}(.+?)\*{1,2}$/, '$1').trim();
  const normalized = withoutBold.replace(/:+$/, '').trim().toLowerCase();
  return normalized === 'action items' || normalized === 'action item';
}

function isSectionHeading(line: string): boolean {
  const trimmed = line.trim();
  if (/^#{1,6}\s+\S/.test(trimmed)) return true;
  // Standalone bold heading line like **Next Steps:**
  if (/^\*\*[^*]{2,48}:?\*\*$/.test(trimmed)) return true;
  return false;
}

function parseBulletLine(line: string): string | null {
  const match = /^\s*(?:[-•*]|\d+[.)])\s+(.+)$/.exec(line);
  return match ? match[1].trim() : null;
}

export function parseVoiceNoteSummary(summaryText: string): VoiceNoteSummarySegment[] {
  if (!summaryText || !summaryText.trim()) return [];

  const lines = summaryText.split(/\r?\n/);
  const segments: VoiceNoteSummarySegment[] = [];
  let markdownBuffer: string[] = [];

  const flushMarkdown = () => {
    const joined = markdownBuffer.join('\n').trim();
    if (joined) {
      segments.push({ type: 'markdown', content: joined });
    }
    markdownBuffer = [];
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    if (isActionItemsHeading(line)) {
      const headingLine = line.trim();
      const rawBullets: string[] = [];
      let j = i + 1;

      while (j < lines.length) {
        const nextLine = lines[j];
        if (isSectionHeading(nextLine) && !isActionItemsHeading(nextLine)) {
          break;
        }
        const bulletText = parseBulletLine(nextLine);
        if (bulletText !== null) {
          rawBullets.push(bulletText);
        } else if (nextLine.trim() && rawBullets.length > 0 && /^\s{2,}\S/.test(nextLine)) {
          // Indented continuation line for the previous bullet
          rawBullets[rawBullets.length - 1] = `${rawBullets[rawBullets.length - 1]} ${nextLine.trim()}`;
        } else if (nextLine.trim() && rawBullets.length > 0) {
          // Non-bullet paragraph after bullets ends the action items list
          break;
        } else if (nextLine.trim() && rawBullets.length === 0) {
          // Non-bullet content directly under heading -> keep as standard markdown
          break;
        }
        j++;
      }

      if (rawBullets.length > 0) {
        flushMarkdown();
        const items: VoiceNoteActionItem[] = rawBullets.map((raw, idx) => {
          const { taskTitle, displayTitle, details } = extractActionItemTaskTitle(raw);
          const key = normalizeActionItemKey(taskTitle) || `item-${idx}`;
          return {
            id: `${idx}-${key}`,
            key,
            rawText: raw,
            taskTitle,
            displayTitle,
            details,
          };
        });

        segments.push({
          type: 'action_items',
          heading: stripMarkdownFormatting(headingLine.replace(/^#{1,6}\s*/, '')).replace(/:+$/, '') || 'Action Items',
          items,
        });
        i = j;
        continue;
      }
    }

    markdownBuffer.push(line);
    i++;
  }

  flushMarkdown();
  return segments;
}
