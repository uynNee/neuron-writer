import { describe, expect, it } from 'vitest';
import { createTranslator } from '../../i18n/messages';
import vi from '../../i18n/vi.json';
import en from '../../i18n/en.json';
import { createStarterNote, getQuickStartNote } from '../../storage/vaultStorage';
import { buildVaultIndex } from '../vaultIndexer';

const placeholders = (message: string) => [...new Set(message.match(/\{\w+\}/g))].sort();

describe('Vietnamese and English copy', () => {
  it('keeps message keys and placeholders in sync', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(vi).sort());
    for (const key of Object.keys(vi) as Array<keyof typeof vi>) {
      expect(vi[key].trim(), key).not.toBe('');
      expect(en[key].trim(), key).not.toBe('');
      expect(placeholders(en[key]), key).toEqual(placeholders(vi[key]));
    }
  });

  it('formats counts and interpolates note titles without altering them', () => {
    const english = createTranslator('en');
    const vietnamese = createTranslator('vi');
    expect(english.count('editor.words', 1)).toBe('1 word');
    expect(english.count('editor.words', 1200)).toBe('1,200 words');
    expect(vietnamese.count('editor.words', 1200)).toBe('1.200 chữ');
    expect(english.t('links.title', { title: 'Hạ {count}' })).toBe('Links for “Hạ {count}”');
  });

  it.each(['vi', 'en'] as const)('provides one editable guide with a card to try creating in %s', (locale) => {
    const { t } = createTranslator(locale);
    const guide = getQuickStartNote(locale);
    expect(guide.frontmatter.flow).toBe('context');
    expect(guide.body).toContain(t('flow.dialogue'));
    expect(buildVaultIndex([guide]).ghostTargets.size).toBe(1);
    expect(createStarterNote('Synthetic', 'dialogue', locale)).toMatchObject({
      body: '',
      frontmatter: { speakers: [t('dialogue.speakerA'), t('dialogue.speakerB')] }
    });
  });
});
