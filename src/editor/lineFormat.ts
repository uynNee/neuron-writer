/** Block-level formats a line can have (slash menu, line button, Ctrl+Alt+0–3). */
export type LineType = 'paragraph' | 'h1' | 'h2' | 'h3' | 'bullet' | 'numbered' | 'task' | 'quote';

export const LINE_TYPES: LineType[] = ['paragraph', 'h1', 'h2', 'h3', 'bullet', 'numbered', 'task', 'quote'];

const PREFIX: Record<LineType, string> = {
  paragraph: '',
  h1: '# ',
  h2: '## ',
  h3: '### ',
  bullet: '- ',
  numbered: '1. ',
  task: '- [ ] ',
  quote: '> '
};

/** Leading indentation, then any block marker. */
const MARKER_RE = /^(\s*)(#{1,6}\s+|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+|>\s?)?/;

/** Length of the block marker at the start of a line ("## " → 3), indentation included. */
export function markerLength(text: string): number {
  const m = text.match(MARKER_RE);
  return m && m[2] ? m[0].length : 0;
}

export function lineTypeOf(text: string): LineType {
  const marker = text.match(MARKER_RE)?.[2] ?? '';
  if (/^#\s/.test(marker)) return 'h1';
  if (/^##\s/.test(marker)) return 'h2';
  if (/^#{3,6}\s/.test(marker)) return 'h3';
  if (/^[-*+]\s+\[[ xX]\]/.test(marker)) return 'task';
  if (/^[-*+]\s/.test(marker)) return 'bullet';
  if (/^\d+[.)]\s/.test(marker)) return 'numbered';
  if (/^>/.test(marker)) return 'quote';
  return 'paragraph';
}

/** The line with its block marker replaced by the one for `type` (indentation kept). */
export function withLineType(text: string, type: LineType): string {
  const m = text.match(MARKER_RE);
  const indent = m?.[1] ?? '';
  const rest = text.slice(m ? m[0].length : 0);
  return `${indent}${PREFIX[type]}${rest}`;
}
