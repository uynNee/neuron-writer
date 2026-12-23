import type { HeadingItem, NoteAlias, NoteFile, VaultIndex } from '../types/vault';
import { foldName } from './linkGuard';
import { fuzzyScore, normalizeNoteId, resolveNoteId } from './vaultIndexer';

/** An alias as it can be stored and typed in a link: one line, without link characters. */
export function cleanAlias(name: string): string {
  return name.replace(/[[\]|#\r\n]/g, ' ').replace(/\s+/g, ' ').trim();
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Adds a name for a note. `by` limits it to one speaker; without it everyone uses the name.
 * Adding a name that is already there only widens who uses it. Returns the same array when
 * there is nothing to add.
 */
export function addAlias(note: NoteFile, rawName: string, by?: string): NoteAlias[] {
  const current = note.frontmatter.aliases ?? [];
  const name = cleanAlias(rawName);
  if (!name || same(name, note.title)) return current;
  const existing = current.find((a) => same(a.name, name));
  if (!existing) return [...current, { name, by: by ? [by] : [] }];
  // No callers means everyone already uses it.
  if (existing.by.length === 0 || (by && existing.by.some((b) => same(b, by)))) return current;
  return current.map((a) => (a === existing ? { ...a, by: by ? [...a.by, by] : [] } : a));
}

export interface LinkCandidate {
  note: NoteFile;
  /** What goes between the brackets: "Lan Chi", or "Lan Chi|chị Hai" for another name. */
  linkText: string;
  alias?: NoteAlias;
  /** The person speaking uses this name. */
  usedBySpeaker?: boolean;
  score: number;
}

/** Matches with or without Vietnamese tone marks; an exact spelling ranks first. */
export function nameScore(query: string, name: string): number {
  const exact = fuzzyScore(query, name);
  const q = foldName(query);
  const folded = foldName(name);
  // Without tone marks only whole runs of letters count, so short words don't match everything.
  return q && folded.includes(q) ? Math.max(exact, fuzzyScore(q, folded) - 5) : exact;
}

/** A link to `note`, with its folder when the plain title leads to another note. */
export function linkNameOf(index: VaultIndex, note: NoteFile): string {
  const owner = index.linkTargets.get(normalizeNoteId(note.title));
  // No owner yet: the note was created a moment ago.
  return owner === undefined || owner === note.id || !note.folder ? note.title : `${note.folder}/${note.title}`;
}

/**
 * Notes to offer for what was typed after `[[`, by title and by other names. In Dialogue,
 * `speaker` is who is talking: names that person uses come first, names only others use last.
 */
export function linkCandidates(index: VaultIndex, query: string, speaker?: string, speakerNote?: string): LinkCandidate[] {
  const callers = new Set<string>();
  if (speaker) {
    callers.add(speaker.toLowerCase());
    const id = resolveNoteId(index, speakerNote ?? speaker);
    const title = id ? index.notesById.get(id)?.title : undefined;
    if (title) callers.add(title.toLowerCase());
  }
  const found: LinkCandidate[] = [];
  for (const note of index.notesById.values()) {
    const linkName = linkNameOf(index, note);
    const score = query ? nameScore(query, note.title) : 1;
    if (score > 0) found.push({ note, linkText: linkName, score });
    for (const alias of note.frontmatter.aliases ?? []) {
      const base = query ? nameScore(query, alias.name) : 0.5;
      if (base <= 0) continue;
      const mine = alias.by.some((b) => callers.has(b.toLowerCase()));
      const othersOnly = callers.size > 0 && alias.by.length > 0 && !mine;
      found.push({ note, linkText: `${linkName}|${alias.name}`, alias, usedBySpeaker: mine, score: base + (mine ? 60 : othersOnly ? -30 : 0) });
    }
  }
  return found.sort((a, b) => b.score - a.score);
}

/** The typed name to offer as "another name for…", or null when it is known or too short. */
export function newNameFor(index: VaultIndex, query: string): string | null {
  const name = cleanAlias(query);
  return name.length >= 2 && !isKnownName(index, name) ? name : null;
}

/** True when what was typed is already a note's title or other name (tone marks count). */
export function isKnownName(index: VaultIndex, name: string): boolean {
  if (index.linkTargets.has(normalizeNoteId(name))) return true;
  for (const note of index.notesById.values()) {
    if (note.frontmatter.aliases?.some((a) => same(a.name, name))) return true;
  }
  return false;
}

/** Link text for `name` that shows exactly what the writer selected: "Lan Chi|bé Lan". */
function showing(linkName: string, label: string): string {
  return linkName === label ? label : `${linkName}|${label}`;
}

/** Notes to offer for selected text: names that contain it, or titles it contains. */
export function linksForText(
  index: VaultIndex,
  label: string,
  speaker?: string,
  speakerNote?: string
): Array<{ note: NoteFile; linkText: string }> {
  const wanted = foldName(label);
  const found = new Map<string, NoteFile>();
  for (const { note, alias } of linkCandidates(index, label, speaker, speakerNote)) {
    if (foldName(alias?.name ?? note.title).includes(wanted)) found.set(note.id, note);
  }
  for (const note of index.notesById.values()) {
    const title = foldName(note.title);
    if (title.length > 2 && ` ${wanted} `.includes(` ${title} `)) found.set(note.id, note);
  }
  return Array.from(found.values(), (note) => ({ note, linkText: showing(linkNameOf(index, note), label) })).slice(0, 4);
}

/** The one note a name surely means (its only owner, or the one this speaker calls that way). */
export function knownLink(index: VaultIndex, label: string, speaker?: string, speakerNote?: string): string | undefined {
  if (index.linkTargets.has(normalizeNoteId(label))) return undefined;
  const owners = linkCandidates(index, label, speaker, speakerNote).filter((c) => c.alias && same(c.alias.name, label));
  const mine = owners.filter((c) => c.usedBySpeaker);
  const sure = owners.length === 1 ? owners : mine;
  return sure.length === 1 ? showing(linkNameOf(index, sure[0].note), label) : undefined;
}

export interface HeadingLink {
  note: NoteFile;
  heading: HeadingItem;
  /** "Note#Heading". */
  target: string;
}

/** Headings that can be linked to, found by heading or note name; one note's in page order. */
export function headingLinks(index: VaultIndex, query = '', noteId?: string): HeadingLink[] {
  const words = foldName(query).split(' ').filter(Boolean);
  const notes = Array.from(index.notesById.values()).filter((n) => !noteId || n.id === noteId);
  notes.sort((a, b) => a.title.localeCompare(b.title));
  return notes.flatMap((note) =>
    (index.headingsByNote.get(note.id) ?? [])
      .filter((h) => !/[[\]|]/.test(h.text))
      .filter((h) => {
        const text = foldName(`${h.text} ${note.title}`);
        return words.every((w) => text.includes(w));
      })
      .map((heading) => ({ note, heading, target: `${linkNameOf(index, note)}#${heading.text}` }))
  );
}
