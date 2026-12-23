import type { NoteFile, NoteSort } from '../types/vault';
import { foldName } from './linkGuard';
import { plainSnippet } from './vaultIndexer';

/** Pinned notes first, then the chosen order. Names compare the way people read them (2 < 10). */
export function sortNotes(notes: NoteFile[], sort: NoteSort, locale = 'vi'): NoteFile[] {
  const collator = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' });
  const order = (a: NoteFile, b: NoteFile) =>
    sort === 'nameAsc'
      ? collator.compare(a.title, b.title)
      : sort === 'nameDesc'
        ? collator.compare(b.title, a.title)
        : b.updatedAt - a.updatedAt;
  return [...notes].sort(
    (a, b) => Number(Boolean(b.frontmatter.pinned)) - Number(Boolean(a.frontmatter.pinned)) || order(a, b)
  );
}

export interface FolderNode {
  name: string;
  /** "a/b"; "" for the top level. */
  path: string;
  folders: FolderNode[];
  notes: NoteFile[];
}

/**
 * The note list as folders: subfolders (A → Z) then notes (in the chosen order) at every
 * level. `folders` adds folders that have no notes yet.
 */
export function buildFolderTree(notes: NoteFile[], folders: string[], sort: NoteSort, locale = 'vi'): FolderNode {
  const collator = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' });
  const root: FolderNode = { name: '', path: '', folders: [], notes: [] };
  const byPath = new Map<string, FolderNode>([['', root]]);
  const ensure = (path: string): FolderNode => {
    const key = path.toLowerCase();
    const found = byPath.get(key);
    if (found) return found;
    const cut = path.lastIndexOf('/');
    const parent = ensure(cut < 0 ? '' : path.slice(0, cut));
    const node: FolderNode = { name: path.slice(cut + 1), path, folders: [], notes: [] };
    parent.folders.push(node);
    byPath.set(key, node);
    return node;
  };
  for (const folder of folders) if (folder) ensure(folder);
  for (const note of sortNotes(notes, sort, locale)) ensure(note.folder).notes.push(note);
  const sortFolders = (node: FolderNode) => {
    node.folders.sort((a, b) => collator.compare(a.name, b.name));
    node.folders.forEach(sortFolders);
  };
  sortFolders(root);
  return root;
}

/** Number of notes in a folder and all its subfolders. */
export function countNotes(node: FolderNode): number {
  return node.notes.length + node.folders.reduce((sum, f) => sum + countNotes(f), 0);
}

export interface NoteSearchHit {
  /** The other name that matched, when the title did not. */
  alias?: string;
  note: NoteFile;
  /** For a match in the text (not the title): the line it is on, as plain text. */
  excerpt?: string;
}

/**
 * Notes whose title or text contains every word of the query, ignoring case and Vietnamese
 * tone marks ("lan chi" finds "Lan Chí"). Title matches come first.
 */
export function searchNotes(notes: NoteFile[], query: string): NoteSearchHit[] {
  const words = foldName(query).split(' ').filter(Boolean);
  if (words.length === 0) return notes.map((note) => ({ note }));
  const titleHits: NoteSearchHit[] = [];
  const aliasHits: NoteSearchHit[] = [];
  const textHits: NoteSearchHit[] = [];
  for (const note of notes) {
    const title = foldName(note.title);
    if (words.every((w) => title.includes(w))) {
      titleHits.push({ note });
      continue;
    }
    const alias = note.frontmatter.aliases?.find((a) => words.every((w) => foldName(a.name).includes(w)));
    if (alias) {
      aliasHits.push({ note, alias: alias.name });
      continue;
    }
    const body = foldName(note.body);
    if (!words.every((w) => title.includes(w) || body.includes(w))) continue;
    const word = words.find((w) => !title.includes(w)) ?? words[0];
    const line = note.body.split(/\r?\n/).find((l) => foldName(l).includes(word)) ?? '';
    textHits.push({ note, excerpt: plainSnippet(line, 90) });
  }
  return [...titleHits, ...aliasHits, ...textHits];
}
