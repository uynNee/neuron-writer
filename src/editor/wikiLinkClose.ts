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
