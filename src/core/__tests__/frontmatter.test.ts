import { describe, expect, it } from 'vitest';
import { createNoteObject, parseFrontmatterAndBody, updateNoteBody, updateNoteFrontmatter } from '../vaultIndexer';

describe('frontmatter from other apps (A10)', () => {
  const extra = [
    'author: Người Thử',
    'related:',
    '  - Lan: Chi',
    '  - "Cô Lan"',
    'cssclasses: [a, b]',
    '# ghi chú của tôi',
    'mode: presentation',
    'date: 2026-12-23T10:00:00',
    'nested:',
    '  tags: không phải thẻ',
    '  flow: dialogue'
  ].join('\n');
  const raw = `---\n${extra}\n---\nThân bài\n`;

  it('keeps every unknown line through edits, renames and reloads', () => {
    let note = createNoteObject('Lan', raw);
    expect(note.frontmatter.flow).toBe('context');
    expect(note.frontmatter.tags).toEqual([]);
    for (let i = 0; i < 3; i++) {
      note = updateNoteBody(note, `Bản ${i}`);
      note = updateNoteFrontmatter(note, { pinned: true });
      note = createNoteObject('Lan mới', note.body, note.frontmatter);
      expect(note.content).toContain(`\n${extra}\n---\n`);
      const again = createNoteObject('Lan mới', note.content);
      expect(again.content).toBe(note.content);
      note = again;
    }
  });

  it('keeps unknown lines from files with Windows line endings', () => {
    const note = updateNoteBody(createNoteObject('Lan', raw.replace(/\n/g, '\r\n')), 'Mới');
    expect(note.content).toContain(`\n${extra}\n---\n`);
  });

  it('reads tags and speakers written as one item per line', () => {
    const { frontmatter } = parseFrontmatterAndBody('---\ntags:\n  - Truyện\n- "#nháp"\nspeakers:\n  - Lan\n  - Minh\n---\nX');
    expect(frontmatter.tags).toHaveLength(2);
    expect(frontmatter.tags[0]).toBe('truyện');
    expect(frontmatter.speakers).toEqual(['Lan', 'Minh']);
    expect(frontmatter.extra).toBeUndefined();
  });

  it('keeps a known key in a form the app does not read', () => {
    const note = createNoteObject('Lan', '---\nsummary: |\n  Dòng một\n  Dòng hai\n---\nX');
    expect(updateNoteBody(note, 'Y').content).toContain('summary: |\n  Dòng một\n  Dòng hai\n');
  });

  it('does not lose prose between two rules at the top of a note', () => {
    const note = createNoteObject('Lan', '---\nMột câu mở đầu.\n---\nX');
    expect(updateNoteBody(note, 'Y').content).toContain('Một câu mở đầu.');
  });

  it('still reads the older mode key', () => {
    expect(parseFrontmatterAndBody('---\nmode: comic\n---\nX').frontmatter).toMatchObject({ flow: 'dialogue' });
  });
});
