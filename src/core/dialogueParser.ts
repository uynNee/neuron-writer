import type { DialogueTurn } from '../types/vault';
import { createTranslator, DEFAULT_LOCALE } from '../i18n/messages';

const { t } = createTranslator(DEFAULT_LOCALE);
const defaultSpeakers: [string, string] = [t('dialogue.speakerA'), t('dialogue.speakerB')];

// Matches either:
// **Speaker:** (optional cue) Dialogue text
// or Speaker: Dialogue text
const BOLD_DIALOGUE_RE = /^\*\*([^*:\n]{1,36}):\*\*\s*(?:\(([^)\n]{1,48})\)\s*)?(.*)$/;
const PLAIN_DIALOGUE_RE = /^([A-ZÀ-Ỹ][A-Za-zÀ-ỹ0-9 _'.-]{0,28}):\s+(?:\(([^)\n]{1,48})\)\s*)?(.*)$/;
const MARKDOWN_STRUCTURAL_RE = /^(#{1,6}\s|[-*+]\s|\d+\.\s|```|---$)/;
const MARKDOWN_LIST_ITEM_RE = /^\s*(?:[-*+]|\d+\.)\s+/;

let turnCounter = 1;
export function createTurnId(): string {
  turnCounter += 1;
  return `turn-${Date.now()}-${turnCounter}`;
}

export function isDialogueLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return false;
  if (MARKDOWN_STRUCTURAL_RE.test(trimmed)) return false;
  return BOLD_DIALOGUE_RE.test(trimmed) || PLAIN_DIALOGUE_RE.test(trimmed);
}

const CODE_FENCE_RE = /^(```|~~~)/;
const DEFAULT_TURN_SEPARATOR = '\n\n';

/** Identifies what a turn looked like when it was parsed, to tell edited turns apart. */
function turnSignature(turn: DialogueTurn): string {
  return JSON.stringify([
    turn.speaker,
    turn.cue ?? '',
    turn.text,
    Boolean(turn.isContextLine),
    turn.contextStyle ?? ''
  ]);
}

function withSource(turn: DialogueTurn, raw: string, separator: string): DialogueTurn {
  return { ...turn, source: { raw, separator, signature: turnSignature(turn) } };
}

/**
 * Splits a note body into dialogue turns.
 *
 * Parsing is lossless: every turn remembers its original text and the blank lines before
 * it, and `serializeDialogueTurns` writes untouched turns back byte for byte. Only the turns
 * the writer actually edits are re-rendered.
 *
 * A line is a dialogue turn when it uses the explicit `**Speaker:**` form, or the plain
 * `Speaker: text` form with a speaker already in the note's speaker list. Plain lines such
 * as "Chú ý: …" or "Note: …" stay as written. Fenced code blocks stay one untouched block.
 */
export function parseDialogueBody(
  body: string,
  configuredSpeakers: string[] = [],
  fallbackSpeakers: readonly [string, string] = defaultSpeakers
): {
  turns: DialogueTurn[];
  speakers: string[];
  /** Text after the last turn (usually a final newline), kept so a save does not drop it. */
  trailing: string;
} {
  const lines = body.split('\n');
  const lineStarts: number[] = [];
  let offset = 0;
  for (const line of lines) {
    lineStarts.push(offset);
    offset += line.length + 1;
  }

  const turns: DialogueTurn[] = [];
  const speakerSet = new Set<string>(configuredSpeakers.filter(Boolean));
  const knownSpeakers = new Set(configuredSpeakers.map((s) => s.trim().toLowerCase()));
  let previousEnd = 0;

  const pushTurn = (turn: DialogueTurn, start: number, end: number) => {
    const separator = turns.length === 0 ? '' : body.slice(previousEnd, start);
    turns.push(withSource(turn, body.slice(start, end), separator));
    previousEnd = end;
  };

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i].replace(/\r$/, '');
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    const start = lineStarts[i];

    // A fenced code block is kept as one block, exactly as written.
    const fence = trimmed.match(CODE_FENCE_RE);
    if (fence) {
      let j = i + 1;
      while (j < lines.length && !lines[j].trim().startsWith(fence[1])) j++;
      const lastLine = Math.min(j, lines.length - 1);
      const end = lineStarts[lastLine] + lines[lastLine].replace(/\r$/, '').length;
      pushTurn(
        {
          id: `line-${i}`,
          speaker: '',
          text: body.slice(start, end),
          isContextLine: true,
          contextStyle: 'plain'
        },
        start,
        end
      );
      i = lastLine;
      continue;
    }

    const end = start + rawLine.length;

    // Never misinterpret Markdown headings, lists, fences, or horizontal rules as dialogue
    if (!MARKDOWN_STRUCTURAL_RE.test(trimmed)) {
      const boldMatch = trimmed.match(BOLD_DIALOGUE_RE);
      if (boldMatch) {
        const speaker = boldMatch[1].trim();
        speakerSet.add(speaker);
        pushTurn(
          {
            id: `line-${i}`,
            speaker,
            cue: boldMatch[2]?.trim() || undefined,
            text: boldMatch[3] ?? '',
            isContextLine: false
          },
          start,
          end
        );
        continue;
      }

      const plainMatch = trimmed.match(PLAIN_DIALOGUE_RE);
      if (plainMatch && knownSpeakers.has(plainMatch[1].trim().toLowerCase())) {
        pushTurn(
          {
            id: `line-${i}`,
            speaker: plainMatch[1].trim(),
            cue: plainMatch[2]?.trim() || undefined,
            text: plainMatch[3] ?? '',
            isContextLine: false
          },
          start,
          end
        );
        continue;
      }
    }

    // Preserve explicit blockquote context lines (`> ...`) separately from plain Markdown lines
    // (headings, lists, paragraphs) so switching to Dialogue flow never corrupts Markdown structure.
    if (/^>\s?/.test(trimmed)) {
      pushTurn(
        {
          id: `line-${i}`,
          speaker: '',
          text: trimmed.replace(/^>\s*/, ''),
          isContextLine: true,
          contextStyle: 'quote'
        },
        start,
        end
      );
    } else {
      pushTurn(
        {
          id: `line-${i}`,
          speaker: '',
          text: rawLine,
          isContextLine: true,
          contextStyle: 'plain'
        },
        start,
        end
      );
    }
  }

  if (speakerSet.size === 0) {
    fallbackSpeakers.forEach((speaker) => speakerSet.add(speaker));
  } else if (speakerSet.size === 1) {
    const alternate = fallbackSpeakers.find((speaker) => !speakerSet.has(speaker));
    if (alternate) speakerSet.add(alternate);
  }

  const speakers = Array.from(speakerSet);
  const trailing = turns.length > 0 ? body.slice(previousEnd) : '';

  if (turns.length === 0) {
    turns.push({
      id: createTurnId(),
      speaker: speakers[0],
      text: '',
      isContextLine: false
    });
  }

  return { turns, speakers, trailing };
}

function renderTurn(t: DialogueTurn): { line: string; isList: boolean } | null {
  if (t.isContextLine || !t.speaker) {
    const trimmed = t.text.trim();
    if (!trimmed) return null;
    if (t.contextStyle === 'quote' && !MARKDOWN_STRUCTURAL_RE.test(trimmed)) {
      return { line: `> ${trimmed}`, isList: false };
    }
    return { line: t.text.trimEnd(), isList: MARKDOWN_LIST_ITEM_RE.test(t.text) };
  }
  const cuePart = t.cue?.trim() ? `(${t.cue.trim()}) ` : '';
  return { line: `**${t.speaker}:** ${cuePart}${t.text}`, isList: false };
}

/**
 * Writes turns back to Markdown. Turns that are unchanged since parsing are written exactly
 * as they were, with their original spacing; edited or new turns use the standard format.
 */
export function serializeDialogueTurns(turns: DialogueTurn[], trailing = ''): string {
  let output = '';
  let previous: { isList: boolean } | null = null;

  for (const turn of turns) {
    const unchanged = turn.source && turn.source.signature === turnSignature(turn);
    const rendered = unchanged
      ? { line: turn.source!.raw, isList: MARKDOWN_LIST_ITEM_RE.test(turn.source!.raw) }
      : renderTurn(turn);
    if (!rendered) continue;

    if (previous) {
      if (turn.source) {
        output += turn.source.separator || DEFAULT_TURN_SEPARATOR;
      } else {
        // Keep consecutive Markdown list items compact with single newline
        output += previous.isList && rendered.isList ? '\n' : DEFAULT_TURN_SEPARATOR;
      }
    }
    output += rendered.line;
    previous = rendered;
  }

  return output + (output ? trailing : '');
}

/**
 * Renames a speaker throughout a dialogue body: `**Old:**` lines and plain `Old:` lines
 * (outside code blocks). Everything else stays exactly as written.
 */
export function renameSpeakerInBody(
  body: string,
  oldName: string,
  newName: string
): { body: string; count: number } {
  const target = oldName.trim().toLowerCase();
  let count = 0;
  let fence: string | null = null;
  const lines = body.split('\n').map((line) => {
    const trimmed = line.trim();
    const fenceMatch = trimmed.match(CODE_FENCE_RE);
    if (fence) {
      if (trimmed.startsWith(fence)) fence = null;
      return line;
    }
    if (fenceMatch) {
      fence = fenceMatch[1];
      return line;
    }
    if (MARKDOWN_STRUCTURAL_RE.test(trimmed)) return line;

    const bold = trimmed.match(BOLD_DIALOGUE_RE);
    if (bold && bold[1].trim().toLowerCase() === target) {
      count += 1;
      return line.replace(`**${bold[1]}:**`, () => `**${newName}:**`);
    }
    const plain = trimmed.match(PLAIN_DIALOGUE_RE);
    if (!bold && plain && plain[1].trim().toLowerCase() === target) {
      count += 1;
      return line.replace(`${plain[1]}:`, () => `${newName}:`);
    }
    return line;
  });
  return { body: lines.join('\n'), count };
}

export function getNextAlternatingSpeaker(
  turns: DialogueTurn[],
  currentIndex: number,
  speakers: string[]
): string {
  if (speakers.length === 0) return defaultSpeakers[0];
  if (speakers.length === 1) return speakers[0];

  const currentTurn = turns[currentIndex];
  const currentSpeaker = currentTurn?.speaker || '';

  for (let i = currentIndex - 1; i >= 0; i--) {
    const prev = turns[i];
    if (!prev.isContextLine && prev.speaker && prev.speaker !== currentSpeaker) {
      return prev.speaker;
    }
  }

  const idx = speakers.indexOf(currentSpeaker);
  if (idx === -1) return speakers[0];
  return speakers[(idx + 1) % speakers.length];
}

export function setTurnSpeaker(turn: DialogueTurn, speaker: string): DialogueTurn {
  if (speaker) {
    return {
      ...turn,
      speaker,
      isContextLine: false,
      contextStyle: undefined
    };
  }

  return {
    ...turn,
    speaker: '',
    cue: undefined,
    isContextLine: true,
    contextStyle: 'quote'
  };
}

export function cycleTurnSpeaker(turn: DialogueTurn, speakers: string[]): DialogueTurn {
  if (!speakers.length) return setTurnSpeaker(turn, defaultSpeakers[0]);
  if (turn.isContextLine) return setTurnSpeaker(turn, speakers[0]);

  const idx = speakers.indexOf(turn.speaker);
  return setTurnSpeaker(turn, speakers[idx + 1] ?? '');
}
