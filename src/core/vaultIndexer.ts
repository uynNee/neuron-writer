import type {
  BacklinkMatch,
  HeadingItem,
  NoteFile,
  NoteFrontmatter,
  UnlinkedMention,
  VaultGraphEdge,
  VaultGraphNode,
  VaultIndex,
  WikiLink
} from '../types/vault';

import { isDefaultSpeakerName } from '../i18n/messages';

export function normalizeNoteId(title: string): string {
  return title.trim().replace(/\.md$/i, '').toLowerCase();
}

// Characters Windows does not allow in file names. A colon is the dangerous one:
// "Chương 1: Mở đầu.md" silently writes to an NTFS stream and the note disappears.
const INVALID_FILENAME_CHARS = /[\\/:*?"<>|\u0000-\u001f]/;
const RESERVED_WINDOWS_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export type TitleProblem = 'invalidChars' | 'reserved';

/** Returns why a title cannot be used as a file name, or null when it is safe. */
export function getTitleProblem(title: string): TitleProblem | null {
  const clean = title.trim().replace(/\.md$/i, '');
  if (INVALID_FILENAME_CHARS.test(clean)) return 'invalidChars';
  if (RESERVED_WINDOWS_NAMES.test(clean)) return 'reserved';
  return null;
}

/**
 * `base`, or "base 2", "base 3"… — the first title for which `isTaken` is false.
 * Used for new notes and for restoring a deleted note whose name is in use again.
 */
export function uniqueNoteTitle(base: string, isTaken: (title: string) => boolean): string {
  let title = base;
  for (let n = 2; isTaken(title); n++) title = `${base} ${n}`;
  return title;
}

/**
 * Points [[links]] at a new name, keeping each link's heading and alias. `matches` picks
 * the links: a normalized target text, or a test on the link's target text. `newTarget`
 * is the new text, or a function of the old link (e.g. to keep a "folder/" prefix).
 * Returns the body unchanged (same string) when no link matches.
 */
export function renameWikiLinkTargets(
  body: string,
  matches: string | ((target: string) => boolean),
  newTarget: string | ((link: WikiLink) => string)
): string {
  const test = typeof matches === 'string' ? (target: string) => normalizeNoteId(target) === matches : matches;
  const links = extractWikiLinks(body).filter((link) => test(link.target));
  let next = body;
  for (const link of links.reverse()) {
    const heading = link.heading ? `#${link.heading}` : '';
    const alias = link.alias ? `|${link.alias}` : '';
    const text = typeof newTarget === 'string' ? newTarget : newTarget(link);
    next = `${next.slice(0, link.from)}[[${text}${heading}${alias}]]${next.slice(link.to)}`;
  }
  return next;
}

/**
 * Splits frontmatter into top-level entries: a "key: value" line plus the indented, list,
 * comment or blank lines that belong to it. Lines before the first key form an entry
 * without a key.
 */
function frontmatterEntries(yaml: string): Array<{ key: string; value: string; rest: string[]; raw: string }> {
  const entries: Array<{ key: string; value: string; rest: string[]; raw: string }> = [];
  for (const line of yaml.split(/\r?\n/)) {
    const top = line.match(/^([^\s#-][^:]*):(?:\s+(.*))?$/) ?? line.match(/^(\w+):(.*)$/);
    const last = entries[entries.length - 1];
    if (top) {
      entries.push({ key: top[1].trim().toLowerCase(), value: (top[2] ?? '').trim(), rest: [], raw: line });
    } else if (last) {
      last.rest.push(line);
      last.raw += `\n${line}`;
    } else {
      entries.push({ key: '', value: '', rest: [], raw: line });
    }
  }
  return entries;
}

/** Items of a YAML list written on one line; commas inside quotes belong to the item. */
function splitYamlList(value: string): string[] {
  const inner = value.trim().replace(/^\[|\]$/g, '');
  const items: string[] = [];
  let item = '';
  let quote = '';
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (quote) {
      if (ch === '\\' && quote === '"') item += ch + (inner[++i] ?? '');
      else {
        item += ch;
        if (ch === quote) quote = '';
      }
    } else if ((ch === '"' || ch === "'") && !item.trim()) {
      quote = ch;
      item += ch;
    } else if (ch === ',') {
      items.push(item);
      item = '';
    } else item += ch;
  }
  return [...items, item];
}

function unquoteYaml(raw: string): string {
  const text = raw.trim();
  if (/^".*"$/s.test(text) && text.length > 1) return text.slice(1, -1).replace(/\\(["\\])/g, '$1');
  if (/^'.*'$/s.test(text) && text.length > 1) return text.slice(1, -1).replace(/''/g, "'");
  return text === '~' || text === 'null' ? '' : text;
}

/** Quotes a list item only when YAML would otherwise read it as something else. */
function quoteYaml(text: string): string {
  const plain = /^[\p{L}][^,[\]{}:#"'\\\r\n]*$/u.test(text) && !/^(true|false|yes|no|on|off|null)$/i.test(text);
  return plain ? text : `"${text.replace(/[\r\n]+/g, ' ').replace(/(["\\])/g, '\\$1')}"`;
}

/** A YAML list in any of its forms: [a, b], one "- item" per line, or a single value. */
function readYamlList(value: string, rest: string[]): string[] {
  let items: string[];
  if (value) items = value.startsWith('[') ? splitYamlList([value, ...rest].join(' ')) : [[value, ...rest].join(' ')];
  else {
    items = [];
    for (const line of rest) {
      const start = line.match(/^\s*-(?:\s+(.*))?$/);
      if (start) items.push(start[1] ?? '');
      else if (items.length > 0) items[items.length - 1] += ` ${line.trim()}`;
    }
  }
  return items.map(unquoteYaml).filter(Boolean);
}

/** Values of `mode:` written by older versions; any other `mode:` belongs to another app. */
const LEGACY_MODES = new Set(['dialogue', 'comic', 'context', 'neuron', 'concept']);
const LIST_KEYS = new Set(['speakers', 'tags']);

export function parseFrontmatterAndBody(rawContent: string): {
  frontmatter: NoteFrontmatter;
  body: string;
  /** The frontmatter uses a key from an older version (rewrite the file in the new format). */
  legacy: boolean;
} {
  const defaults: NoteFrontmatter = {
    flow: 'context',
    speakers: [],
    tags: []
  };

  const match = rawContent.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) {
    return {
      frontmatter: defaults,
      body: rawContent.replace(/^\r?\n+/, ''),
      legacy: false
    };
  }
  let legacy = false;

  const rawYaml = match[1];
  const body = rawContent.slice(match[0].length).replace(/^\r?\n/, '');

  const extra: string[] = [];
  let aliasNames: string[] = [];
  let aliasPairs: string[] = [];
  for (const { key, value, rest, raw } of frontmatterEntries(rawYaml)) {
    let val = value;
    const more = rest.filter((line) => line.trim());
    if (key === 'aliases' || key === 'aliasby') {
      const isComment = (line: string) => /^\s*#/.test(line);
      const items = readYamlList(val, more.filter((line) => !isComment(line)));
      if (key === 'aliases') aliasNames = items;
      else aliasPairs = items;
      extra.push(...more.filter(isComment));
      continue;
    }
    if (more.length > 0) {
      const items = more.map((line) => line.match(/^\s*-\s+(.+)$/)?.[1].trim());
      if (LIST_KEYS.has(key) && !val && items.every((item) => item && !item.includes(','))) {
        // The same list written one "- item" per line.
        val = items.join(',');
      } else if (key !== 'flow') {
        // A form the app does not read: keep it as it is rather than lose part of it.
        extra.push(raw);
        continue;
      }
    }

    if (key === 'flow' || (key === 'mode' && LEGACY_MODES.has(val))) {
      if (val === 'dialogue' || val === 'comic') {
        defaults.flow = 'dialogue';
      } else {
        // `neuron` / `concept` cards from older versions are ordinary notes now.
        defaults.flow = 'context';
      }
    } else if (key === 'speakers') {
      const cleaned = val.replace(/^\[|\]$/g, '');
      defaults.speakers = cleaned
        .split(',')
        .map((s) => s.trim().replace(/^["']|["']$/g, ''))
        .filter(Boolean);
    } else if (key === 'tags') {
      const cleaned = val.replace(/^\[|\]$/g, '');
      defaults.tags = cleaned
        .split(',')
        .map((t) => t.trim().replace(/^#/, '').toLowerCase())
        .filter(Boolean);
    } else if (key === 'summary') {
      defaults.summary = val.replace(/^["']|["']$/g, '');
    } else if (key === 'linkstyle' || key === 'group') {
      // `group:` is the pre-1.1 name of `linkStyle:`.
      if (key === 'group') legacy = true;
      if (key === 'linkstyle' || !defaults.linkStyle) defaults.linkStyle = val.replace(/^["']|["']$/g, '') || undefined;
    } else if (key === 'pinned') {
      defaults.pinned = val === 'true' || undefined;
    } else if (key === 'speakernotes') {
      const map: Record<string, string> = {};
      for (const pair of val.replace(/^\[|\]$/g, '').split(',')) {
        const eq = pair.indexOf('=');
        const speaker = pair.slice(0, eq).trim();
        const target = pair.slice(eq + 1).trim();
        if (eq > 0 && speaker && target) map[speaker] = target;
      }
      if (Object.keys(map).length > 0) defaults.speakerNotes = map;
    } else if (raw.trim()) {
      extra.push(raw);
    }
  }
  const aliases = aliasNames
    .filter((name, i) => aliasNames.findIndex((n) => n.toLowerCase() === name.toLowerCase()) === i)
    .map((name) => ({
      name,
      by: aliasPairs
        .filter((pair) => pair.slice(0, pair.lastIndexOf('=')).trim().toLowerCase() === name.toLowerCase())
        .map((pair) => pair.slice(pair.lastIndexOf('=') + 1).trim())
        .filter(Boolean)
    }));
  if (aliases.length > 0) defaults.aliases = aliases;
  if (extra.length > 0) defaults.extra = extra.join('\n');

  return { frontmatter: defaults, body, legacy };
}

export function serializeNoteDocument(
  frontmatter: NoteFrontmatter,
  body: string
): string {
  const lines: string[] = ['---', `flow: ${frontmatter.flow}`];
  if (frontmatter.speakers.length > 0) {
    lines.push(`speakers: [${frontmatter.speakers.join(', ')}]`);
  }
  if (frontmatter.tags.length > 0) {
    lines.push(`tags: [${frontmatter.tags.join(', ')}]`);
  }
  if (frontmatter.summary) {
    lines.push(`summary: "${frontmatter.summary.replace(/"/g, "'")}"`);
  }
  if (frontmatter.linkStyle) {
    lines.push(`linkStyle: ${frontmatter.linkStyle.replace(/[\r\n]/g, ' ')}`);
  }
  if (frontmatter.pinned) {
    lines.push('pinned: true');
  }
  const speakerNotes = Object.entries(frontmatter.speakerNotes ?? {}).filter(([s, n]) => s && n);
  if (speakerNotes.length > 0) {
    const clean = (v: string) => v.replace(/[\r\n,=[\]]/g, ' ').trim();
    lines.push(`speakerNotes: [${speakerNotes.map(([s, n]) => `${clean(s)}=${clean(n)}`).join(', ')}]`);
  }
  const aliases = frontmatter.aliases ?? [];
  if (aliases.length > 0) {
    lines.push(`aliases: [${aliases.map((a) => quoteYaml(a.name)).join(', ')}]`);
    const pairs = aliases.flatMap((a) => a.by.map((by) => quoteYaml(`${a.name}=${by.replace(/=/g, ' ')}`)));
    if (pairs.length > 0) lines.push(`aliasBy: [${pairs.join(', ')}]`);
  }
  if (frontmatter.extra) lines.push(frontmatter.extra);
  lines.push('---', '');
  return `${lines.join('\n')}\n${body.replace(/^\r?\n+/, '')}`;
}

/** Folder path in the form the app uses: "/" between levels, no slashes at either end. */
export function cleanFolderPath(folder: string | undefined): string {
  return (folder ?? '')
    .split(/[\\/]+/)
    .map((part) => part.trim())
    .filter(Boolean)
    .join('/');
}

/** Id of the note `title` in `folder`: the title alone at the top level, else "folder/title". */
export function noteKey(folder: string, title: string): string {
  const clean = cleanFolderPath(folder);
  return normalizeNoteId(clean ? `${clean}/${title}` : title);
}

/** Where a note's file is, relative to the notes folder: "Công việc/Tuxi.md". */
export function notePath(note: Pick<NoteFile, 'folder' | 'filename'>): string {
  return note.folder ? `${note.folder}/${note.filename}` : note.filename;
}

/** The note a [[link]] text points to, or undefined. Accepts "Title" and "Folder/Title". */
export function resolveNoteId(
  index: Pick<VaultIndex, 'linkTargets' | 'aliasTargets'>,
  target: string
): string | undefined {
  const key = normalizeNoteId(cleanFolderPath(target));
  return index.linkTargets.get(key) ?? index.aliasTargets.get(key);
}

export function createNoteObject(
  title: string,
  rawOrBody: string,
  explicitFrontmatter?: Partial<NoteFrontmatter>,
  updatedAt = Date.now(),
  folder = ''
): NoteFile {
  const cleanTitle = title.trim().replace(/\.md$/i, '') || 'Untitled';
  const parsed = parseFrontmatterAndBody(rawOrBody);
  const frontmatter: NoteFrontmatter = {
    flow: explicitFrontmatter?.flow ?? parsed.frontmatter.flow,
    speakers: explicitFrontmatter?.speakers ?? parsed.frontmatter.speakers,
    tags: explicitFrontmatter?.tags ?? parsed.frontmatter.tags,
    summary: explicitFrontmatter?.summary ?? parsed.frontmatter.summary,
    linkStyle: explicitFrontmatter?.linkStyle ?? parsed.frontmatter.linkStyle,
    pinned: explicitFrontmatter?.pinned ?? parsed.frontmatter.pinned,
    speakerNotes: explicitFrontmatter?.speakerNotes ?? parsed.frontmatter.speakerNotes,
    aliases: explicitFrontmatter?.aliases ?? parsed.frontmatter.aliases,
    extra: explicitFrontmatter?.extra ?? parsed.frontmatter.extra
  };
  const body = parsed.body;
  const content = serializeNoteDocument(frontmatter, body);

  return {
    ...(parsed.legacy ? { legacyFormat: true } : {}),
    folder: cleanFolderPath(folder),
    id: noteKey(folder, cleanTitle),
    title: cleanTitle,
    filename: `${cleanTitle}.md`,
    body,
    content,
    updatedAt,
    frontmatter
  };
}

export function updateNoteBody(note: NoteFile, nextBody: string): NoteFile {
  const content = serializeNoteDocument(note.frontmatter, nextBody);
  return {
    ...note,
    body: nextBody,
    content,
    updatedAt: Date.now()
  };
}

export function updateNoteFrontmatter(
  note: NoteFile,
  patch: Partial<NoteFrontmatter>
): NoteFile {
  const nextFm: NoteFrontmatter = {
    ...note.frontmatter,
    ...patch
  };
  const content = serializeNoteDocument(nextFm, note.body);
  return {
    ...note,
    frontmatter: nextFm,
    content,
    updatedAt: Date.now()
  };
}

export function extractInlineTags(body: string): string[] {
  const found = new Set<string>();
  const regex = /(?:^|\s)#([a-zA-Z0-9_\u00C0-\u024F\u1E00-\u1EFF-]{2,32})/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(body)) !== null) {
    found.add(m[1].toLowerCase());
  }
  return Array.from(found);
}

export function extractWikiLinks(body: string): WikiLink[] {
  const links: WikiLink[] = [];
  const regex = /\[\[([^[\]\n]+)\]\]/g;
  const lineStarts: number[] = [0];
  for (let i = 0; i < body.length; i++) {
    if (body[i] === '\n') lineStarts.push(i + 1);
  }

  const getLineNumber = (offset: number): number => {
    let low = 0;
    let high = lineStarts.length - 1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      if (lineStarts[mid] <= offset) low = mid + 1;
      else high = mid - 1;
    }
    return Math.max(1, high + 1);
  };

  let m: RegExpExecArray | null;
  while ((m = regex.exec(body)) !== null) {
    const inner = m[1].trim();
    if (!inner) continue;

    let targetPart = inner;
    let alias: string | undefined;
    const pipeIdx = inner.indexOf('|');
    if (pipeIdx !== -1) {
      targetPart = inner.slice(0, pipeIdx).trim();
      alias = inner.slice(pipeIdx + 1).trim() || undefined;
    }

    let target = targetPart;
    let heading: string | undefined;
    const hashIdx = targetPart.indexOf('#');
    if (hashIdx !== -1) {
      target = targetPart.slice(0, hashIdx).trim();
      heading = targetPart.slice(hashIdx + 1).trim() || undefined;
    }

    if (!target) continue;

    links.push({
      raw: m[0],
      target,
      targetId: normalizeNoteId(target),
      heading,
      alias,
      from: m.index,
      to: m.index + m[0].length,
      line: getLineNumber(m.index)
    });
  }

  return links;
}

export function extractHeadings(body: string): HeadingItem[] {
  const lines = body.split(/\r?\n/);
  const items: HeadingItem[] = [];

  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(/^(#{1,4})\s+(.+)$/);
    if (match) {
      items.push({
        level: match[1].length,
        text: match[2].trim(),
        line: i + 1
      });
    }
  }

  return items;
}

export function buildVaultIndex(notes: NoteFile[]): VaultIndex {
  const notesById = new Map<string, NoteFile>();
  const forwardLinks = new Map<string, WikiLink[]>();
  const backlinks = new Map<string, BacklinkMatch[]>();
  const tags = new Map<string, Set<string>>();
  const headingsByNote = new Map<string, HeadingItem[]>();
  const ghostTargets = new Map<string, string>();

  for (const note of notes) {
    notesById.set(note.id, note);
  }

  // Link texts: "folder/title" always; a plain title goes to the top-level note with that
  // name, else to the one with the shortest folder path (then alphabetical).
  const linkTargets = new Map<string, string>();
  const byTitle = new Map<string, NoteFile[]>();
  for (const note of notes) {
    linkTargets.set(note.id, note.id);
    const key = normalizeNoteId(note.title);
    byTitle.set(key, [...(byTitle.get(key) ?? []), note]);
  }
  for (const [key, candidates] of byTitle) {
    if (linkTargets.has(key)) continue;
    const best = [...candidates].sort(
      (a, b) => a.folder.split('/').length - b.folder.split('/').length || a.folder.localeCompare(b.folder)
    )[0];
    linkTargets.set(key, best.id);
  }
  // Other names: a note's title always wins, and a name shared by several notes leads nowhere.
  const aliasTargets = new Map<string, string>();
  const shared = new Set<string>();
  for (const note of notes) {
    for (const alias of note.frontmatter.aliases ?? []) {
      const key = normalizeNoteId(alias.name);
      if (linkTargets.has(key)) continue;
      if (aliasTargets.has(key) && aliasTargets.get(key) !== note.id) shared.add(key);
      else aliasTargets.set(key, note.id);
    }
  }
  for (const key of shared) aliasTargets.delete(key);
  const resolve = (text: string) => resolveNoteId({ linkTargets, aliasTargets }, text);

  for (const note of notes) {
    // Links point at note ids; a link to a note that does not exist keeps its own text.
    const links = extractWikiLinks(note.body).map((link) => ({ ...link, targetId: resolve(link.target) ?? link.targetId }));

    // Also link dialogue speakers to their corresponding concept neurons automatically!
    const speakerLinks: WikiLink[] = [...links];
    for (const speaker of note.frontmatter.speakers) {
      if (isDefaultSpeakerName(speaker)) continue;
      // A speaker stands for the note it is linked to, or else the note with its name.
      const target = note.frontmatter.speakerNotes?.[speaker] ?? speaker;
      const sId = resolve(target) ?? normalizeNoteId(target);
      if (sId && sId !== note.id && !speakerLinks.some((l) => l.targetId === sId)) {
        speakerLinks.push({
          raw: `[[${target}]]`,
          target,
          targetId: sId,
          from: 0,
          to: 0,
          line: 1
        });
      }
    }

    forwardLinks.set(note.id, speakerLinks);
    headingsByNote.set(note.id, extractHeadings(note.body));

    const allNoteTags = new Set<string>([
      ...note.frontmatter.tags,
      ...extractInlineTags(note.body)
    ]);
    for (const tag of allNoteTags) {
      if (!tags.has(tag)) tags.set(tag, new Set());
      tags.get(tag)!.add(note.id);
    }

    const lines = note.body.split(/\r?\n/);
    const seenPerLine = new Set<string>();

    for (const link of speakerLinks) {
      if (!notesById.has(link.targetId) && !ghostTargets.has(link.targetId)) {
        ghostTargets.set(link.targetId, link.target);
      }

      const dedupeKey = `${link.targetId}:${link.line}`;
      if (seenPerLine.has(dedupeKey)) continue;
      seenPerLine.add(dedupeKey);

      const lineText = (lines[link.line - 1] || note.body.split(/\r?\n/)[0] || '').trim();
      const snippet = plainSnippet(lineText.replace(/^\*\*([^*]+):\*\*\s*/, '$1: '));

      if (!backlinks.has(link.targetId)) {
        backlinks.set(link.targetId, []);
      }
      backlinks.get(link.targetId)!.push({
        sourceId: note.id,
        sourceTitle: note.title,
        sourceFlow: note.frontmatter.flow,
        line: link.line,
        snippet
      });
    }
  }

  return {
    notesById,
    forwardLinks,
    backlinks,
    tags,
    headingsByNote,
    ghostTargets,
    linkTargets,
    aliasTargets
  };
}

/**
 * Parts of a note where a plain name is not prose: code blocks, inline code, images,
 * Markdown links, [[links]] and web addresses. Name matches inside them are not mentions.
 */
export function nonProseRanges(body: string): Array<{ from: number; to: number }> {
  const ranges: Array<{ from: number; to: number }> = [];
  const add = (regex: RegExp) => {
    regex.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(body)) !== null) {
      ranges.push({ from: m.index, to: m.index + m[0].length });
      if (m[0].length === 0) regex.lastIndex++;
    }
  };
  add(/^(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^\1[^\n]*$|(?![\s\S]))/gm); // fenced code (to the end if unclosed)
  add(/`[^`\n]+`/g); // inline code
  add(/!\[[^\]\n]*\]\([^)\n]*\)/g); // images, alt text included
  add(/\[[^\]\n]*\]\([^)\n]*\)/g); // Markdown links
  add(/\[\[[^[\]\n]+\]\]/g); // wiki links
  add(/\b(?:https?:\/\/|www\.)[^\s)>\]]+/g); // web addresses
  add(/(?:^|[\s(])(?:attachments|\.{0,2})\/[^\s)]+/g); // file paths
  return ranges;
}

/** A line of Markdown as plain text for a short excerpt: "[[Tuxi|the project]]" → "the project". */
export function plainSnippet(line: string, max = 130): string {
  const text = line
    .replace(/!\[([^\]|]*)(?:\|[^\]]*)?\]\([^)]*\)/g, '$1')
    .replace(/\[\[([^[\]|#]+)(?:#[^[\]|]*)?\|([^[\]]+)\]\]/g, '$2')
    .replace(/\[\[([^[\]|#]+)(?:#([^[\]|]*))?\]\]/g, (_m, target: string) => target.trim())
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(?:#{1,6}\s+|>\s?|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)/, '')
    .replace(/(\*\*|__|~~|==)(.+?)\1/g, '$2')
    .replace(/(^|[^\w*])[*_]([^*_\n]+)[*_](?![\w*])/g, '$1$2')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

export function findUnlinkedMentions(
  targetNote: NoteFile,
  index: VaultIndex
): UnlinkedMention[] {
  const title = targetNote.title.trim();
  if (title.length < 2) return [];

  // The title, and other names that can only mean this note; longest first.
  const names = [
    title,
    ...(targetNote.frontmatter.aliases ?? [])
      .map((a) => a.name)
      .filter((name) => name.length > 2 && index.aliasTargets.get(normalizeNoteId(name)) === targetNote.id)
  ].sort((a, b) => b.length - a.length);
  const escaped = `(?:${names.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`;
  const wordRegex = new RegExp(`(?<![\\w\\u00C0-\\u1EFF])${escaped}(?![\\w\\u00C0-\\u1EFF])`, 'gi');
  const results: UnlinkedMention[] = [];

  for (const other of index.notesById.values()) {
    // A note with the same name (in another folder) is not a mention of this one.
    if (other.id === targetNote.id || other.title.toLowerCase() === title.toLowerCase()) continue;

    const skip = nonProseRanges(other.body);
    const lines = other.body.split(/\r?\n/);
    const lineStarts: number[] = [0];
    for (let i = 0; i < other.body.length; i++) {
      if (other.body[i] === '\n') lineStarts.push(i + 1);
    }

    let match: RegExpExecArray | null;
    wordRegex.lastIndex = 0;
    while ((match = wordRegex.exec(other.body)) !== null) {
      const from = match.index;
      const to = from + match[0].length;

      if (skip.some((r) => from < r.to && to > r.from)) continue;

      // Skip if it's a speaker prefix "**Speaker:**"
      const before2 = other.body.slice(Math.max(0, from - 2), from);
      const after3 = other.body.slice(to, Math.min(other.body.length, to + 3));
      if (before2 === '**' && after3 === ':**') continue;

      let lineIdx = 0;
      for (let i = 0; i < lineStarts.length; i++) {
        if (lineStarts[i] <= from) lineIdx = i;
        else break;
      }

      results.push({
        sourceId: other.id,
        sourceTitle: other.title,
        sourceFlow: other.frontmatter.flow,
        line: lineIdx + 1,
        from,
        to,
        snippet: plainSnippet(lines[lineIdx] || ''),
        matchedText: match[0]
      });
    }
  }

  return results;
}

export function fuzzyScore(query: string, candidate: string): number {
  const q = query.trim().toLowerCase();
  const c = candidate.toLowerCase();
  if (!q) return 1;
  if (c === q) return 200;
  if (c.startsWith(q)) return 140;
  const wordBoundaryIdx = c.indexOf(` ${q}`);
  if (wordBoundaryIdx !== -1) return 100 - wordBoundaryIdx * 0.1;
  const substrIdx = c.indexOf(q);
  if (substrIdx !== -1) return 75 - substrIdx * 0.2;

  let qi = 0;
  let score = 0;
  let consecutive = 0;
  for (let ci = 0; ci < c.length && qi < q.length; ci++) {
    if (c[ci] === q[qi]) {
      qi++;
      consecutive++;
      score += 8 + consecutive * 3;
    } else {
      consecutive = 0;
    }
  }
  return qi === q.length ? score : 0;
}

export function buildVaultGraph(index: VaultIndex): {
  nodes: VaultGraphNode[];
  edges: VaultGraphEdge[];
} {
  const degreeMap = new Map<string, number>();
  const edgeSet = new Set<string>();
  const edges: VaultGraphEdge[] = [];

  for (const [sourceId, links] of index.forwardLinks.entries()) {
    for (const link of links) {
      if (link.targetId === sourceId) continue;
      const key = `${sourceId}->${link.targetId}`;
      if (edgeSet.has(key)) continue;
      edgeSet.add(key);
      edges.push({ source: sourceId, target: link.targetId });
      degreeMap.set(sourceId, (degreeMap.get(sourceId) || 0) + 1);
      degreeMap.set(link.targetId, (degreeMap.get(link.targetId) || 0) + 1);
    }
  }

  const nodes: VaultGraphNode[] = [];
  for (const note of index.notesById.values()) {
    nodes.push({
      id: note.id,
      title: note.title,
      flow: note.frontmatter.flow,
      degree: degreeMap.get(note.id) || 0
    });
  }

  for (const [ghostId, ghostTitle] of index.ghostTargets.entries()) {
    nodes.push({
      id: ghostId,
      title: ghostTitle,
      flow: 'ghost',
      degree: degreeMap.get(ghostId) || 0
    });
  }

  return { nodes, edges };
}

export function countWords(text: string): number {
  const cleaned = text
    .replace(/\[\[([^[\]|]+)\|([^[\]]+)\]\]/g, '$2')
    .replace(/\[\[([^[\]]+)\]\]/g, '$1')
    .replace(/[*_~`=#>]/g, ' ')
    .trim();
  if (!cleaned) return 0;
  return cleaned.split(/\s+/).filter(Boolean).length;
}
