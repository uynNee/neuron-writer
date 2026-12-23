import { describe, expect, it } from 'vitest';
import {
  buildVaultIndex,
  createNoteObject,
  findUnlinkedMentions,
  nonProseRanges,
  normalizeNoteId,
  plainSnippet,
  uniqueNoteTitle,
  noteKey,
  notePath,
  renameWikiLinkTargets,
  resolveNoteId
} from '../vaultIndexer';
import { buildTheme, contrast } from '../../styles/themeColors';
import { closeWikiLinkEdit, completeWikiLinkEdit } from '../../editor/wikiLinkClose';
import { buildFolderTree, countNotes, searchNotes, sortNotes } from '../noteList';
import { imageMarkdown, parseImageAlt } from '../../editor/imageTools';

describe('pins, sorting and one search box (#7, #12)', () => {
  const note = (title: string, body: string, updatedAt: number, pinned?: boolean) =>
    createNoteObject(title, body, pinned ? { pinned } : undefined, updatedAt);
  const notes = [
    note('Chương 10', 'Lan Chí về làng.', 3),
    note('Chương 2', 'Mưa.', 2, true),
    note('Ảnh bìa', 'Màu hồng.', 5)
  ];

  it('keeps pins in the file and on top of every order', () => {
    expect(notes[1].content).toContain('pinned: true');
    expect(createNoteObject('X', notes[1].content).frontmatter.pinned).toBe(true);
    expect(sortNotes(notes, 'recent').map((n) => n.title)).toEqual(['Chương 2', 'Ảnh bìa', 'Chương 10']);
    expect(sortNotes(notes, 'nameAsc').map((n) => n.title)).toEqual(['Chương 2', 'Ảnh bìa', 'Chương 10']);
    expect(sortNotes(notes, 'nameDesc').map((n) => n.title)).toEqual(['Chương 2', 'Chương 10', 'Ảnh bìa']);
  });

  it('finds notes by title or text, without tone marks', () => {
    const hits = searchNotes(notes, 'lan chi');
    expect(hits.map((h) => [h.note.title, h.excerpt])).toEqual([['Chương 10', 'Lan Chí về làng.']]);
    expect(searchNotes(notes, 'chuong').map((h) => h.note.title)).toEqual(['Chương 10', 'Chương 2']);
    expect(searchNotes(notes, '  ')).toHaveLength(3);
  });
});

describe('closing [[links]] with Tab or Enter (#3)', () => {
  const apply = (text: string, pos: number) => {
    const edit = closeWikiLinkEdit(text, pos);
    if (!edit) return null;
    const next = text.slice(0, edit.from) + edit.insert + text.slice(edit.to);
    return `${next.slice(0, edit.cursor)}|${next.slice(edit.cursor)}`;
  };

  it('closes a new name, adds one space and keeps typing on the same line', () => {
    expect(apply('Gặp [[Lan', 9)).toBe('Gặp [[Lan]] |');
    expect(apply('Gặp [[Lan]] rồi', 9)).toBe('Gặp [[Lan]] |rồi');
    expect(apply('Gặp [[Lan  ', 11)).toBe('Gặp [[Lan]] |');
    expect(apply('[[Lan]]. Xong', 5)).toBe('[[Lan]]|. Xong');
    expect(apply('[[Lan]] đi', 5)).toBe('[[Lan]] |đi');
    expect(apply('[[Lan\nDòng sau', 5)).toBe('[[Lan]] |\nDòng sau');
  });

  it('does nothing outside an open link', () => {
    expect(apply('[[Lan]] xong', 12)).toBeNull();
    expect(apply('Chỉ là chữ', 3)).toBeNull();
    expect(apply('[[', 2)).toBeNull();
  });

  it('puts a chosen suggestion in and closes it', () => {
    const text = 'Gặp [[la';
    const edit = completeWikiLinkEdit(text, 6, 8, 'Lan Chi');
    expect(text.slice(0, edit.from) + edit.insert + text.slice(edit.to)).toBe('Gặp [[Lan Chi]] ');
    expect(edit.cursor).toBe('Gặp [[Lan Chi]] '.length);
    const paired = 'Gặp [[la]] nhé';
    const e2 = completeWikiLinkEdit(paired, 6, 8, 'Lan');
    expect(paired.slice(0, e2.from) + e2.insert + paired.slice(e2.to)).toBe('Gặp [[Lan]] nhé');
  });
});

describe('delete and undo colours follow the theme (#13)', () => {
  it.each(['light', 'dark'] as const)('stay readable in %s mode for any accent', (mode) => {
    for (const accent of ['#de5488', '#7c3aed', '#0d9488', '#d97706', '#475569', '#22c55e']) {
      const theme = buildTheme(mode, accent);
      expect(contrast(theme['on-danger'], theme.danger), `${accent} delete button`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(theme.danger, theme['bg-canvas']), `${accent} danger text`).toBeGreaterThanOrEqual(4.5);
      expect(contrast('#ffffff', theme['danger-strong']), `${accent} error toast`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(theme['toast-action'], theme['text-primary']), `${accent} Undo`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('fixes the default dark delete button (light pink with white text before)', () => {
    expect(contrast('#ffffff', '#ff8fa8')).toBeLessThan(4.5);
    expect(contrast('#191316', '#ff8fa8')).toBeGreaterThanOrEqual(4.5);
    expect(contrast('#ffffff', '#b42346')).toBeGreaterThanOrEqual(4.5);
  });
});

describe('restoring a deleted note (#16)', () => {
  it('picks a free title when the old name is in use again', () => {
    const taken = new Set(['tuxi', 'tuxi (khôi phục)']);
    const isTaken = (title: string) => taken.has(normalizeNoteId(title));
    expect(uniqueNoteTitle('Tuxi', isTaken)).toBe('Tuxi 2');
    expect(uniqueNoteTitle('Tuxi (khôi phục)', isTaken)).toBe('Tuxi (khôi phục) 2');
    expect(uniqueNoteTitle('Mới', isTaken)).toBe('Mới');
  });
});

describe('mentions that are not prose (#14)', () => {
  const tuxi = createNoteObject('Tuxi', 'Dự án.');
  const source = createNoteObject(
    'Nhật ký',
    [
      '![Phác thảo concept Tuxi](attachments/tuxi-concept.png)',
      'Xem [trang Tuxi](https://example.com/tuxi) và `Tuxi.run()`.',
      '```',
      'Tuxi trong khối mã',
      '```',
      'Hôm nay Tuxi chạy được.'
    ].join('\n')
  );

  it('skips images, links, code and paths, keeps the real mention', () => {
    const mentions = findUnlinkedMentions(tuxi, buildVaultIndex([tuxi, source]));
    expect(mentions).toHaveLength(1);
    expect(mentions[0]).toMatchObject({ line: 6, matchedText: 'Tuxi', snippet: 'Hôm nay Tuxi chạy được.' });
  });

  it('marks the non-prose ranges', () => {
    const body = 'a ![x](attachments/y.png) b [[Tuxi]] c';
    const ranges = nonProseRanges(body);
    expect(ranges.some((r) => body.slice(r.from, r.to) === '![x](attachments/y.png)')).toBe(true);
    expect(ranges.some((r) => body.slice(r.from, r.to) === '[[Tuxi]]')).toBe(true);
  });

  it('shows excerpts without Markdown', () => {
    expect(plainSnippet('- **Gặp** [[Tuxi|Về dự án Tuxi]] · [[Lan#Tuổi]] và *ý* `x`')).toBe(
      'Gặp Về dự án Tuxi · Lan và ý x'
    );
    expect(plainSnippet('> ![Ảnh mèo](attachments/a.png) ==sáng==')).toBe('Ảnh mèo sáng');
    expect(plainSnippet('x'.repeat(200)).length).toBe(130);
  });

  it('cleans backlink excerpts and keeps one per line', () => {
    const target = createNoteObject('Lan', '');
    const from = createNoteObject('Chương 1', 'Gặp **[[Lan|cô Lan]]** ở [[Lan]].');
    const backlinks = buildVaultIndex([target, from]).backlinks.get('lan')!;
    expect(backlinks).toHaveLength(1);
    expect(backlinks[0].snippet).toBe('Gặp cô Lan ở Lan.');
  });
});

describe('dialogue speakers linked to a note', () => {
  it('saves the link and uses it for the links panel', () => {
    const dialogue = createNoteObject('Cảnh 1', '**Lan:** Chào.', {
      flow: 'dialogue',
      speakers: ['Lan', 'Minh'],
      speakerNotes: { Lan: 'Lan Chi' }
    });
    expect(dialogue.content).toContain('speakerNotes: [Lan=Lan Chi]');
    expect(createNoteObject('Cảnh 1', dialogue.content).frontmatter.speakerNotes).toEqual({ Lan: 'Lan Chi' });
    const lanChi = createNoteObject('Lan Chi', 'Nhân vật.');
    const index = buildVaultIndex([dialogue, lanChi]);
    const targets = index.forwardLinks.get('cảnh 1')!.map((l) => l.targetId);
    expect(targets).toContain('lan chi');
    expect(targets).not.toContain('lan');
    expect(index.backlinks.get('lan chi')?.[0].sourceTitle).toBe('Cảnh 1');
  });
});

describe('picture size and caption keep Obsidian syntax (#10)', () => {
  it('reads and writes ![caption|width](path)', () => {
    expect(parseImageAlt('Biển đỏ|240')).toEqual({ caption: 'Biển đỏ', width: 240 });
    expect(parseImageAlt('Biển đỏ')).toEqual({ caption: 'Biển đỏ', width: null });
    expect(parseImageAlt('|480')).toEqual({ caption: '', width: 480 });
    expect(imageMarkdown({ caption: 'Biển đỏ', width: 240, src: 'attachments/a.png' })).toBe('![Biển đỏ|240](attachments/a.png)');
    expect(imageMarkdown({ caption: 'Biển [đỏ]', width: null, src: 'a.png' })).toBe('![Biển đỏ](a.png)');
    expect(imageMarkdown({ caption: '', width: 480, src: 'a.png' })).toBe('![|480](a.png)');
  });
});

describe('folders in one notes folder (#8)', () => {
  const root = createNoteObject('Tuxi', 'Gốc.');
  const work = createNoteObject('Tuxi', 'Công việc.', undefined, 1, 'Công việc');
  const plan = createNoteObject('Kế hoạch', 'Xem [[Tuxi]] và [[Công việc/Tuxi]].', undefined, 1, 'Công việc/2026');

  it('gives notes in folders their own id and path', () => {
    expect(root.id).toBe('tuxi');
    expect(work.id).toBe('công việc/tuxi');
    expect(notePath(work)).toBe('Công việc/Tuxi.md');
    expect(noteKey(' Công việc\\2026 ', 'Kế hoạch')).toBe('công việc/2026/kế hoạch');
  });

  it('resolves a plain name to the top-level note and a path to the exact note', () => {
    const index = buildVaultIndex([root, work, plan]);
    expect(resolveNoteId(index, 'Tuxi')).toBe('tuxi');
    expect(resolveNoteId(index, 'Công việc/Tuxi')).toBe('công việc/tuxi');
    expect(resolveNoteId(index, 'kế hoạch')).toBe('công việc/2026/kế hoạch');
    expect(index.forwardLinks.get(plan.id)!.map((l) => l.targetId)).toEqual(['tuxi', 'công việc/tuxi']);
    expect(index.ghostTargets.size).toBe(0);
  });

  it('builds the folder tree, with empty folders too', () => {
    const tree = buildFolderTree([root, work, plan], ['Cá nhân'], 'nameAsc');
    expect(tree.folders.map((f) => f.name)).toEqual(['Cá nhân', 'Công việc']);
    expect(tree.notes.map((n) => n.title)).toEqual(['Tuxi']);
    const workNode = tree.folders[1];
    expect(workNode.folders[0].path).toBe('Công việc/2026');
    expect(countNotes(workNode)).toBe(2);
  });

  it('renames only the links that point at the renamed note', () => {
    const index = buildVaultIndex([root, work, plan]);
    const body = renameWikiLinkTargets(
      plan.body,
      (target) => resolveNoteId(index, target) === work.id,
      (link) => (link.target.includes('/') ? 'Công việc/Tuxi mới' : 'Tuxi mới')
    );
    expect(body).toBe('Xem [[Tuxi]] và [[Công việc/Tuxi mới]].');
  });
});
