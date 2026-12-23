import { extractWikiLinks } from '../core/vaultIndexer';

/**
 * Closing a [[link]] from the keyboard (Tab or Enter), in the editor and in Dialogue turns.
 * The link is finished as `[[Name]]` followed by one space, and the cursor goes after the
 * space so the link shows as a pill right away and typing continues.
 */

/** Characters that may follow a link directly, without a space in between. */
const NO_SPACE_BEFORE = /^[ \t.,;:!?)\]}"'”’…]/;

export interface LinkCloseEdit {
  /** Replace text[from, to) with `insert`, then put the cursor at `cursor`. */
  from: number;
  to: number;
  insert: string;
  cursor: number;
}

/**
 * When `pos` is inside an unfinished `[[name` on its line, returns the edit that closes it.
 * Returns null when there is nothing to close (no `[[`, an empty name, or a closed link).
 */
export function closeWikiLinkEdit(text: string, pos: number): LinkCloseEdit | null {
  const lineStart = text.lastIndexOf('\n', pos - 1) + 1;
  const before = text.slice(lineStart, pos);
  const open = before.match(/\[\[([^[\]\n]*)$/);
  if (!open || !open[1].trim()) return null;
  const trailing = open[1].length - open[1].trimEnd().length;
  const from = pos - trailing;
  let to = pos;
  if (text.startsWith(']]', pos)) to += 2;
  const rest = text.slice(to);
  // At the end of a line a space is still added: with the cursor touching `]]`, the link
  // would show as raw text until the cursor moves away.
  const needsSpace = !NO_SPACE_BEFORE.test(rest);
  const insert = `]]${needsSpace ? ' ' : ''}`;
  // An existing space after the link is stepped over, not doubled.
  const cursor = from + insert.length + (!needsSpace && /^[ \t]/.test(rest) ? 1 : 0);
  return { from, to, insert, cursor };
}

/** Inserts a chosen note name at an open `[[` (replacing `text[from, to)`) and closes the link. */
export function completeWikiLinkEdit(text: string, from: number, to: number, title: string): LinkCloseEdit {
  const withTitle = text.slice(0, from) + title + text.slice(to);
  const close = closeWikiLinkEdit(withTitle, from + title.length)!;
  return {
    from,
    to: to + (close.to - (from + title.length)),
    insert: title + close.insert,
    cursor: close.cursor
  };
}

/**
 * The part of a selection that can become a link: spaces at both ends are left out (Windows
 * selects the space after a double-clicked word). Null for several lines or link characters.
 */
export function linkableRange(text: string, from: number, to: number): { from: number; to: number; label: string } | null {
  const selected = text.slice(from, to);
  const label = selected.trim();
  if (!label || /[[\]|#\n]/.test(label)) return null;
  const start = from + selected.indexOf(label);
  return { from: start, to: start + label.length, label };
}

/**
 * Turns selected text into a finished link. `linkText` is what goes between the brackets
 * (default: the text itself). The cursor lands after the link, past a space that is there.
 */
export function wrapSelectionEdit(text: string, from: number, to: number, linkText?: string): LinkCloseEdit | null {
  const range = linkableRange(text, from, to);
  if (!range) return null;
  const insert = `[[${linkText ?? range.label}]]`;
  const cursor = range.from + insert.length + (/^[ \t]/.test(text.slice(range.to)) ? 1 : 0);
  return { from: range.from, to: range.to, insert, cursor };
}

/**
 * Typing "[" with text selected. The first press gives `[text]` and keeps the text selected,
 * the second gives the finished link `[[text]]`. `resolve` can name the note the text means.
 */
export function bracketSelectionEdit(
  text: string,
  from: number,
  to: number,
  resolve?: (label: string) => string | undefined
): (LinkCloseEdit & { select?: { from: number; to: number } }) | null {
  const range = linkableRange(text, from, to);
  if (!range) return null;
  if (text[range.from - 1] === '[' && text[range.to] === ']') {
    const plain = text.slice(0, range.from - 1) + range.label + text.slice(range.to + 1);
    const edit = wrapSelectionEdit(plain, range.from - 1, range.to - 1, resolve?.(range.label));
    return edit && { ...edit, to: range.to + 1 };
  }
  return {
    from: range.from,
    to: range.to,
    insert: `[${range.label}]`,
    cursor: range.to + 1,
    select: { from: range.from + 1, to: range.to + 1 }
  };
}

/** The words a link shows: its own text, else "Note › Heading", else the note's name. */
export function linkDisplayText(raw: string): string {
  const link = extractWikiLinks(raw)[0];
  if (!link) return raw;
  return link.alias ?? (link.heading ? `${link.target} › ${link.heading}` : link.target);
}

/** Turns every link the selection touches back into the words it shows. Null when there is none. */
export function unlinkEdit(text: string, from: number, to: number): LinkCloseEdit | null {
  const links = extractWikiLinks(text).filter((l) => l.from < to && l.to > from);
  if (links.length === 0) return null;
  const start = links[0].from;
  const end = links[links.length - 1].to;
  let insert = '';
  let at = start;
  for (const link of links) {
    insert += text.slice(at, link.from) + linkDisplayText(link.raw);
    at = link.to;
  }
  return { from: start, to: end, insert, cursor: start + insert.length };
}
