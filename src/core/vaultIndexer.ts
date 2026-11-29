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
 * Points every [[link]] to `oldId` at `newTitle`, keeping each link's heading and alias.
 * Returns the body unchanged (same string) when nothing links to `oldId`.
 */
export function renameWikiLinkTargets(body: string, oldId: string, newTitle: string): string {
  const links = extractWikiLinks(body).filter((link) => link.targetId === oldId);
  let next = body;
  for (const link of links.reverse()) {
    const heading = link.heading ? `#${link.heading}` : '';
    const alias = link.alias ? `|${link.alias}` : '';
    next = `${next.slice(0, link.from)}[[${newTitle}${heading}${alias}]]${next.slice(link.to)}`;
  }
  return next;
}

export function parseFrontmatterAndBody(rawContent: string): {
  frontmatter: NoteFrontmatter;
  body: string;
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
      body: rawContent.replace(/^\r?\n+/, '')
    };
  }

  const rawYaml = match[1];
  const body = rawContent.slice(match[0].length).replace(/^\r?\n/, '');

  for (const line of rawYaml.split(/\r?\n/)) {
    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;
    const key = line.slice(0, colonIdx).trim().toLowerCase();
    const val = line.slice(colonIdx + 1).trim();

    if (key === 'flow' || key === 'mode') {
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
    } else if (key === 'group') {
      defaults.group = val.replace(/^["']|["']$/g, '') || undefined;
    }
  }

  return { frontmatter: defaults, body };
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
  if (frontmatter.group) {
    lines.push(`group: ${frontmatter.group.replace(/[\r\n]/g, ' ')}`);
  }
  lines.push('---', '');
  return `${lines.join('\n')}\n${body.replace(/^\r?\n+/, '')}`;
}

export function createNoteObject(
  title: string,
  rawOrBody: string,
  explicitFrontmatter?: Partial<NoteFrontmatter>,
  updatedAt = Date.now()
): NoteFile {
  const cleanTitle = title.trim().replace(/\.md$/i, '') || 'Untitled';
  const parsed = parseFrontmatterAndBody(rawOrBody);
  const frontmatter: NoteFrontmatter = {
    flow: explicitFrontmatter?.flow ?? parsed.frontmatter.flow,
    speakers: explicitFrontmatter?.speakers ?? parsed.frontmatter.speakers,
    tags: explicitFrontmatter?.tags ?? parsed.frontmatter.tags,
    summary: explicitFrontmatter?.summary ?? parsed.frontmatter.summary,
    group: explicitFrontmatter?.group ?? parsed.frontmatter.group
  };
  const body = parsed.body;
  const content = serializeNoteDocument(frontmatter, body);

  return {
    id: normalizeNoteId(cleanTitle),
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

  for (const note of notes) {
    const links = extractWikiLinks(note.body);

    // Also link dialogue speakers to their corresponding concept neurons automatically!
    const speakerLinks: WikiLink[] = [...links];
    for (const speaker of note.frontmatter.speakers) {
      const sId = normalizeNoteId(speaker);
      if (isDefaultSpeakerName(speaker)) continue;
      if (sId && sId !== note.id && !speakerLinks.some((l) => l.targetId === sId)) {
        speakerLinks.push({
          raw: `[[${speaker}]]`,
          target: speaker,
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
      const cleanedSnippet = lineText.replace(/^\*\*([^*]+):\*\*\s*/, '$1: ');
      const snippet =
        cleanedSnippet.length > 130
          ? `${cleanedSnippet.slice(0, 127)}...`
          : cleanedSnippet;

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
    ghostTargets
  };
}

export function findUnlinkedMentions(
  targetNote: NoteFile,
  index: VaultIndex
): UnlinkedMention[] {
  const title = targetNote.title.trim();
  if (title.length < 2) return [];

  const escaped = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const wordRegex = new RegExp(`(?<![\\w\\u00C0-\\u1EFF])${escaped}(?![\\w\\u00C0-\\u1EFF])`, 'gi');
  const results: UnlinkedMention[] = [];

  for (const other of index.notesById.values()) {
    if (other.id === targetNote.id) continue;

    const links = extractWikiLinks(other.body);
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

      const insideLink = links.some((l) => from >= l.from && to <= l.to);
      if (insideLink) continue;

      // Skip if it's a speaker prefix "**Speaker:**"
      const before2 = other.body.slice(Math.max(0, from - 2), from);
      const after3 = other.body.slice(to, Math.min(other.body.length, to + 3));
      if (before2 === '**' && after3 === ':**') continue;

      let lineIdx = 0;
      for (let i = 0; i < lineStarts.length; i++) {
        if (lineStarts[i] <= from) lineIdx = i;
        else break;
      }

      const rawLine = (lines[lineIdx] || '').trim();
      results.push({
        sourceId: other.id,
        sourceTitle: other.title,
        sourceFlow: other.frontmatter.flow,
        line: lineIdx + 1,
        from,
        to,
        snippet: rawLine.length > 130 ? `${rawLine.slice(0, 127)}...` : rawLine,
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
