import { describe, expect, it } from 'vitest';
import { buildVaultIndex, createNoteObject, parseFrontmatterAndBody } from '../vaultIndexer';
import { textStats } from '../textStats';
import { migrateSettings } from '../../types/vault';
import { editDistance, foldName, suggestTitle, summarizeNoteLinks } from '../linkGuard';
import { lineTypeOf, markerLength, withLineType } from '../../editor/lineFormat';
import { buildTheme, contrast, pillAppearance, PILL_COLORS, pillColors } from '../../styles/themeColors';

describe('Footer word count (text statistics)', () => {
  it('counts what a reader sees, not Markdown markers', () => {
    const body = '# Chương 1\n\nTrời **mưa** to.\n- [x] Gặp [[Lan Chi|Lan]]\n\nHết.';
    expect(textStats(body)).toEqual({
      words: 8, // Chương 1 · Trời mưa to. · Gặp Lan · Hết.
      characters: 'Chương 1'.length + 'Trời mưa to.'.length + 'Gặp Lan'.length + 'Hết.'.length,
      charactersNoSpaces: 'Chương1Trờimưato.GặpLanHết.'.length,
      paragraphs: 3,
      lines: 4
    });
  });

  it('is all zeros for an empty note', () => {
    expect(textStats('')).toEqual({ words: 0, characters: 0, charactersNoSpaces: 0, paragraphs: 0, lines: 0 });
  });
});

describe('Typo guard for links', () => {
  it('folds Vietnamese tone marks, đ and spacing', () => {
    expect(foldName('  Lan  Chí ')).toBe('lan chi');
    expect(foldName('Đà Lạt')).toBe('da lat');
  });

  it('counts a swap of two neighbouring letters as one edit', () => {
    expect(editDistance('lna', 'lan')).toBe(1);
    expect(editDistance('lan chi', 'lan chi')).toBe(0);
  });

  it('suggests the existing note a missing link most likely meant', () => {
    const titles = ['Lan Chi', 'Minh', 'Đà Lạt'];
    expect(suggestTitle('Lan chí', titles)).toBe('Lan Chi');
    expect(suggestTitle('Lna Chi', titles)).toBe('Lan Chi');
    expect(suggestTitle('Da Lat', titles)).toBe('Đà Lạt');
    expect(suggestTitle('Mihn', titles)).toBe('Minh');
    expect(suggestTitle('Huế', titles)).toBeNull();
  });

  it('lists each link in a note once, with every place it appears and missing ones first', () => {
    const lan = createNoteObject('Lan Chi', 'Nhân vật.', { flow: 'context' });
    const scene = createNoteObject(
      'Cảnh 1',
      '[[Lan Chi]] gặp [[Lna Chi]]. Rồi [[Lan Chi|cô ấy]] đi.',
      { flow: 'context' }
    );
    const summary = summarizeNoteLinks(scene, buildVaultIndex([lan, scene]));
    expect(summary.map((s) => [s.title, s.exists, s.ranges.length, s.suggestion])).toEqual([
      ['Lna Chi', false, 1, 'Lan Chi'],
      ['Lan Chi', true, 2, null]
    ]);
    expect(scene.body.slice(summary[1].ranges[1].from, summary[1].ranges[1].to)).toBe('[[Lan Chi|cô ấy]]');
  });
});

describe('Line formats (slash menu, line button, shortcuts)', () => {
  it('reads and replaces the block marker, keeping indentation', () => {
    expect(lineTypeOf('## Cảnh')).toBe('h2');
    expect(lineTypeOf('- [ ] Việc')).toBe('task');
    expect(lineTypeOf('  1. Một')).toBe('numbered');
    expect(lineTypeOf('Đoạn văn')).toBe('paragraph');
    expect(withLineType('## Cảnh', 'bullet')).toBe('- Cảnh');
    expect(withLineType('  - [x] Xong', 'quote')).toBe('  > Xong');
    expect(withLineType('> Trích', 'paragraph')).toBe('Trích');
    expect(markerLength('- [ ] Việc')).toBe(6);
    expect(markerLength('Không')).toBe(0);
  });
});

describe('Link styles in frontmatter (#4)', () => {
  it('reads and writes the link style of a note', () => {
    const note = createNoteObject('Lan', 'Nhân vật.', { flow: 'context', linkStyle: 'Nhân vật' });
    expect(note.content).toContain('linkStyle: Nhân vật');
    expect(note.content).not.toContain('group:');
    expect(parseFrontmatterAndBody(note.content).frontmatter.linkStyle).toBe('Nhân vật');
    expect(note.legacyFormat).toBeUndefined();
  });

  it('reads the old group key and marks the file for rewriting', () => {
    const old = ['---', 'flow: context', 'group: Địa điểm', '---', '', 'Bến cảng.'].join('\n');
    const note = createNoteObject('Cảng', old);
    expect(note.legacyFormat).toBe(true);
    expect(note.frontmatter.linkStyle).toBe('Địa điểm');
    expect(note.content).toBe(old.replace('group:', 'linkStyle:'));
  });

  it('moves saved link groups in settings to link styles', () => {
    const styles = [{ name: 'Nhân vật', shape: 'pill', fill: 'soft', color: 'violet' }];
    const migrated = migrateSettings({ linkGroups: styles });
    expect(migrated.linkStyles).toEqual(styles);
    expect('linkGroups' in migrated).toBe(false);
  });
});

describe('Colour system', () => {
  const accents = ['#de5488', '#7c3aed', '#2563eb', '#0d9488', '#d97706', '#475569', '#ffd400', '#00ff66', '#111111'];

  it.each(accents)('keeps text readable for accent %s in light and dark mode', (accent) => {
    for (const mode of ['light', 'dark'] as const) {
      const theme = buildTheme(mode, accent);
      for (const text of ['text-primary', 'text-secondary', 'text-muted', 'accent']) {
        for (const bg of ['bg-canvas', 'bg-sidebar']) {
          expect(contrast(theme[text], theme[bg]), `${mode} ${text} on ${bg}`).toBeGreaterThanOrEqual(4.5);
        }
      }
      expect(contrast(theme['on-accent'], theme.accent), `${mode} on-accent`).toBeGreaterThanOrEqual(4.5);
      // Text steps stay distinct: primary is clearly stronger than muted.
      expect(contrast(theme['text-primary'], theme['bg-canvas'])).toBeGreaterThan(
        contrast(theme['text-muted'], theme['bg-canvas']) + 4
      );
    }
  });

  it('gives every link pill colour readable text on soft and solid fills', () => {
    for (const mode of ['light', 'dark'] as const) {
      const bg = mode === 'light' ? '#fffbfd' : '#191316';
      for (const color of PILL_COLORS.filter((c) => c !== 'accent')) {
        const c = pillColors(color, mode);
        expect(contrast(c.fg, bg), `${mode} ${color}`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(c.onSolid, c.solid), `${mode} ${color} solid`).toBeGreaterThanOrEqual(4.5);
      }
    }
    expect(pillAppearance({ shape: 'rounded', fill: 'outline', color: 'blue' }, 'light').className).toBe(
      'cm-wikilink-pill shape-rounded fill-outline'
    );
  });
});
