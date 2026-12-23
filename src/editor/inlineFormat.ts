import { extractWikiLinks } from '../core/vaultIndexer';
import { markerLength } from './lineFormat';

export type InlineFormat = 'bold' | 'italic' | 'highlight' | 'strike';

export const INLINE_FORMAT_NAMES: InlineFormat[] = ['bold', 'italic', 'highlight', 'strike'];

/** The same spans the live preview draws: [pattern, marker length on each side]. */
const PATTERNS: Record<InlineFormat, Array<[RegExp, number]>> = {
  bold: [
    [/\*\*([^*\n]+)\*\*/g, 2],
    [/__([^_\n]+)__/g, 2]
  ],
  italic: [
    [/(?<![*\w])\*(?!\s)([^*\n]+?)\*(?![*\w])/g, 1],
    [/(?<![_\w])_(?!\s)([^_\n]+?)_(?![_\w])/g, 1]
  ],
  highlight: [[/==([^=\n]+)==/g, 2]],
  strike: [[/~~([^~\n]+)~~/g, 2]]
};

const MARK: Record<InlineFormat, string> = { bold: '**', italic: '*', highlight: '==', strike: '~~' };

/** A line of the note and where it starts. */
export interface LineSlice {
  from: number;
  text: string;
}

export interface InlineEdit {
  changes: Array<{ from: number; to: number; insert: string }>;
  anchor: number;
  head: number;
}

interface Span {
  from: number;
  to: number;
  len: number;
}

function spansOf(text: string, format: InlineFormat): Span[] {
  return PATTERNS[format]
    .flatMap(([re, len]) => Array.from(text.matchAll(re), (m) => ({ from: m.index, to: m.index + m[0].length, len })))
    .sort((a, b) => a.from - b.from);
}

const inside = (s: Span, i: number) => i >= s.from + s.len && i < s.to - s.len;
const isSpace = (ch: string) => /\s/.test(ch);

/** The part of a selection that can be formatted: whole links, no spaces at the ends. */
function cleanRange(text: string, from: number, to: number): { from: number; to: number } | null {
  for (const link of extractWikiLinks(text)) {
    if (from > link.from && from < link.to) from = link.from;
    if (to > link.from && to < link.to) to = link.to;
  }
  while (from < to && isSpace(text[from])) from++;
  while (to > from && isSpace(text[to - 1])) to--;
  return from < to ? { from, to } : null;
}

function isFormatted(text: string, from: number, to: number, format: InlineFormat): boolean {
  const spans = spansOf(text, format);
  let seen = false;
  for (let i = from; i < to; i++) {
    if (/[\s*_=~]/.test(text[i])) continue;
    if (!spans.some((s) => inside(s, i))) return false;
    seen = true;
  }
  return seen;
}

/** Turns a format on or off for part of one line; formatting next to it is merged or split. */
function editLine(source: string, from: number, to: number, format: InlineFormat, on: boolean) {
  let text = source;
  let lo = from;
  let hi = to;
  if (format === 'bold' && on) {
    // "**" cannot hold "*italic*" here, so italics in the way are written "_italic_".
    for (const s of spansOf(text, 'italic')) {
      if (text[s.from] !== '*' || s.to < from || s.from > to) continue;
      text = `${text.slice(0, s.from)}_${text.slice(s.from + 1, s.to - 1)}_${text.slice(s.to)}`;
      lo = Math.min(lo, s.from);
      hi = Math.max(hi, s.to);
    }
  }
  const spans = spansOf(text, format).filter((s) => s.from <= to && s.to >= from);
  for (const s of spans) {
    lo = Math.min(lo, s.from);
    hi = Math.max(hi, s.to);
  }

  const chars: Array<{ ch: string; on: boolean; selected: boolean }> = [];
  for (let i = lo; i < hi; i++) {
    const span = spans.find((s) => i >= s.from && i < s.to);
    if (span && !inside(span, i)) continue;
    const selected = i >= from && i < to;
    chars.push({ ch: text[i], on: selected ? on : Boolean(span), selected });
  }

  let out = '';
  let selFrom = -1;
  let selTo = lo;
  for (let i = 0; i < chars.length; ) {
    let end = i;
    while (end < chars.length && chars[end].on === chars[i].on) end++;
    let a = i;
    let b = end;
    // Markers must touch a letter, not a space.
    if (chars[i].on) {
      while (a < b && isSpace(chars[a].ch)) a++;
      while (b > a && isSpace(chars[b - 1].ch)) b--;
    }
    const run = chars.slice(a, b).map((c) => c.ch).join('');
    let mark = '';
    if (chars[i].on && run) {
      mark = MARK[format];
      const before = a > i ? chars[a - 1].ch : out.slice(-1) || text[lo - 1] || '';
      const after = chars[b]?.ch ?? text[hi] ?? '';
      if (format === 'italic' && (run.includes('*') || before === '*' || after === '*') && !/\w/.test(before + after)) mark = '_';
      if (format === 'bold' && run.includes('*') && !run.includes('_')) mark = '__';
    }
    for (let k = i; k < end; k++) {
      if (k === a) out += mark;
      if (chars[k].selected && selFrom < 0) selFrom = lo + out.length;
      out += chars[k].ch;
      if (chars[k].selected) selTo = lo + out.length;
      if (k === b - 1) out += mark;
    }
    i = end;
  }
  return { from: lo, to: hi, insert: out, selFrom: selFrom < 0 ? lo : selFrom, selTo };
}

/** Cursor between an opening and closing marker with nothing typed yet, e.g. **|**. */
function inEmptyPair(text: string, pos: number, format: InlineFormat): boolean {
  const mark = MARK[format];
  if (text.slice(pos - mark.length, pos) !== mark || !text.startsWith(mark, pos) || pos < mark.length) return false;
  return format !== 'italic' || (text[pos - 2] !== '*' && text[pos + 1] !== '*');
}

function partsOf(lines: LineSlice[], from: number, to: number) {
  return lines.flatMap((line) => {
    const start = Math.max(from - line.from, markerLength(line.text));
    const range = cleanRange(line.text, start, Math.min(to - line.from, line.text.length));
    return range ? [{ line, ...range }] : [];
  });
}

/** Whether the selection (or the text at the cursor) has a format. `lines` are the ones it touches. */
export function hasFormat(lines: LineSlice[], from: number, to: number, format: InlineFormat): boolean {
  if (from === to) {
    const line = lines[0];
    const pos = from - line.from;
    return (
      inEmptyPair(line.text, pos, format) ||
      spansOf(line.text, format).some((s) => pos >= s.from + s.len && pos <= s.to - s.len)
    );
  }
  const parts = partsOf(lines, from, to);
  return parts.length > 0 && parts.every((p) => isFormatted(p.line.text, p.from, p.to, format));
}

/**
 * Turns a format on or off, like Word: for the selection, else the word at the cursor, else
 * for what is typed next. Null when there is nothing to format.
 */
export function toggleFormat(lines: LineSlice[], from: number, to: number, format: InlineFormat): InlineEdit | null {
  if (from === to) {
    const { from: base, text } = lines[0];
    const pos = from - base;
    const mark = MARK[format];
    if (inEmptyPair(text, pos, format)) {
      const at = from - mark.length;
      return { changes: [{ from: at, to: from + mark.length, insert: '' }], anchor: at, head: at };
    }
    const span = spansOf(text, format).find((s) => pos >= s.from + s.len && pos <= s.to - s.len);
    if (span && pos === span.to - span.len) {
      // At the end of bold text: go on in plain text.
      return { changes: [], anchor: base + span.to, head: base + span.to };
    }
    let a = span ? span.from + span.len : pos;
    let b = span ? span.to - span.len : pos;
    if (!span) {
      const letter = /[\p{L}\p{M}\p{N}]/u;
      while (a > 0 && letter.test(text[a - 1])) a--;
      while (b < text.length && letter.test(text[b])) b++;
      if (a === pos || b === pos) {
        return { changes: [{ from, to, insert: mark + mark }], anchor: from + mark.length, head: from + mark.length };
      }
    }
    const range = cleanRange(text, a, b);
    if (!range) return null;
    const edit = editLine(text, range.from, range.to, format, !span);
    const cursor = base + Math.min(edit.selTo, edit.selFrom + Math.max(0, pos - range.from));
    return { changes: [{ from: base + edit.from, to: base + edit.to, insert: edit.insert }], anchor: cursor, head: cursor };
  }

  const parts = partsOf(lines, from, to);
  if (parts.length === 0) return null;
  const on = !parts.every((p) => isFormatted(p.line.text, p.from, p.to, format));
  let shift = 0;
  let anchor = -1;
  let head = to;
  const changes = parts.map((p) => {
    const edit = editLine(p.line.text, p.from, p.to, format, on);
    if (anchor < 0) anchor = p.line.from + edit.selFrom;
    head = p.line.from + shift + edit.selTo;
    shift += edit.insert.length - (edit.to - edit.from);
    return { from: p.line.from + edit.from, to: p.line.from + edit.to, insert: edit.insert };
  });
  return { changes, anchor, head };
}
