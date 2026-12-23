import { describe, expect, it } from 'vitest';
import { createTranslator } from '../../i18n/messages';
import vi from '../../i18n/vi.json';
import en from '../../i18n/en.json';
import { createStarterNote } from '../../storage/vaultStorage';
import { exampleNotes } from '../../storage/examples';
import { parseDialogueBody } from '../dialogueParser';
import { buildVaultIndex, extractWikiLinks } from '../vaultIndexer';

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

  it.each(['vi', 'en'] as const)('provides a linked example set with a picture in %s (#9)', (locale) => {
    const { t } = createTranslator(locale);
    const [draft, earlier, talk] = exampleNotes(locale, 'attachments/sign.svg');
    const index = buildVaultIndex([draft, earlier, talk]);
    // Every [[link]] in the set leads to a note of the set (speakers may get notes of their own).
    const speakerIds = talk.frontmatter.speakers.map((sp) => sp.toLowerCase());
    expect([...index.ghostTargets.keys()].filter((id) => !speakerIds.includes(id))).toEqual([]);
    const links = index.forwardLinks.get(draft.id)!;
    expect([...new Set(links.map((l) => l.targetId))].sort()).toEqual([earlier.id, talk.id].sort());
    // One link uses the note's other name, one leads to a heading that exists.
    const raw = extractWikiLinks(draft.body);
    expect(raw.map((l) => l.alias)).toContain(earlier.frontmatter.aliases![0].name);
    const heading = raw.find((l) => l.heading)!.heading;
    expect(index.headingsByNote.get(earlier.id)!.map((h) => h.text)).toContain(heading);
    expect(earlier.body).toContain('](attachments/sign.svg)');
    expect(draft.body).toMatch(/~~.+~~/);
    expect(draft.body).toMatch(/==.+==/);
    expect(draft.body).toContain('- [ ]');
    expect(talk.frontmatter.flow).toBe('dialogue');
    const turns = parseDialogueBody(talk.body, talk.frontmatter.speakers).turns.filter((x) => !x.isContextLine);
    expect(new Set(turns.map((x) => x.speaker))).toEqual(new Set(talk.frontmatter.speakers));
    expect(exampleNotes(locale, null)[1].body).not.toContain('![');
    expect(t('home.examples')).toBeTruthy();
    expect(createStarterNote('Synthetic', 'dialogue', locale)).toMatchObject({
      body: '',
      frontmatter: { speakers: [t('dialogue.speakerA'), t('dialogue.speakerB')] }
    });
  });
});
