import type { NoteFile, VaultIndex } from '../types/vault';
import { extractWikiLinks, resolveNoteId } from './vaultIndexer';

/** Lowercase, without Vietnamese tone marks or đ, with single spaces: "Lan  Chí" → "lan chi". */
export function foldName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Edit distance where swapping two neighbouring letters counts as one edit. */
export function editDistance(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0))
  );
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[a.length][b.length];
}

/**
 * The existing note title a missing link most likely meant, or null.
 * "Lan chí", "Lna Chi" → "Lan Chi". Short names allow one edit, longer names two.
 */
export function suggestTitle(target: string, titles: string[]): string | null {
  const folded = foldName(target);
  if (!folded) return null;
  const allowed = folded.length <= 4 ? 1 : 2;
  let best: { title: string; distance: number } | null = null;
  for (const title of titles) {
    const candidate = foldName(title);
    if (Math.abs(candidate.length - folded.length) > allowed) continue;
    const distance = editDistance(folded, candidate);
    if (distance <= allowed && (!best || distance < best.distance)) {
      best = { title, distance };
    }
  }
  return best?.title ?? null;
}

/** One distinct [[link]] target in a note, with every place it appears. */
export interface NoteLinkSummary {
  targetId: string;
  title: string;
  exists: boolean;
  /** Character ranges in the note body, in order. */
  ranges: Array<{ from: number; to: number }>;
  /** For a missing note: the existing title it was probably meant to be. */
  suggestion: string | null;
}

/** Lists the links in a note: name, how often, whether the note exists, and typo suggestions. */
export function summarizeNoteLinks(note: NoteFile, index: VaultIndex): NoteLinkSummary[] {
  const titles = Array.from(index.notesById.values()).map((n) => n.title);
  const byTarget = new Map<string, NoteLinkSummary>();
  for (const link of extractWikiLinks(note.body)) {
    const targetId = resolveNoteId(index, link.target) ?? link.targetId;
    let entry = byTarget.get(targetId);
    if (!entry) {
      const existing = index.notesById.get(targetId);
      entry = {
        targetId,
        title: existing?.title ?? link.target,
        exists: Boolean(existing),
        ranges: [],
        suggestion: existing ? null : suggestTitle(link.target, titles)
      };
      byTarget.set(targetId, entry);
    }
    entry.ranges.push({ from: link.from, to: link.to });
  }
  return Array.from(byTarget.values()).sort(
    (a, b) => Number(a.exists) - Number(b.exists) || b.ranges.length - a.ranges.length || a.title.localeCompare(b.title)
  );
}

/** Typo suggestions for every missing link target in the vault: targetId → existing title. */
export function suggestionsForMissing(index: VaultIndex): Map<string, string> {
  const titles = Array.from(index.notesById.values()).map((n) => n.title);
  const result = new Map<string, string>();
  for (const [id, title] of index.ghostTargets) {
    const suggestion = suggestTitle(title, titles);
    if (suggestion) result.set(id, suggestion);
  }
  return result;
}
