import { describe, expect, it } from 'vitest';
import {
  buildVaultIndex,
  createNoteObject,
  findUnlinkedMentions,
  resolveNoteId,
  updateNoteBody,
  updateNoteFrontmatter
} from '../vaultIndexer';
import { addAlias, headingLinks, isKnownName, knownLink, linkCandidates, linksForText } from '../aliases';
import { searchNotes } from '../noteList';
import { bracketSelectionEdit, linkableRange, linkDisplayText, unlinkEdit, wrapSelectionEdit } from '../../editor/wikiLinkClose';

const named = (title: string, aliases: Array<[string, ...string[]]>) =>
  createNoteObject(title, 'Nhân vật.', { flow: 'context', aliases: aliases.map(([name, ...by]) => ({ name, by })) });

describe('other names in the file', () => {
  it('round-trips names and who uses them', () => {
    const note = named('Lan Chi', [['chị Hai', 'Minh', 'Đức'], ['cô Lan'], ['Hai, "Út"', 'Minh'], ['123'], ['a: b']]);
    expect(note.content).toContain('aliases: [chị Hai, cô Lan, "Hai, \\"Út\\"", "123", "a: b"]');
    expect(note.content).toContain('aliasBy: [chị Hai=Minh, chị Hai=Đức, ');
    const again = createNoteObject('Lan Chi', note.content);
    expect(again.frontmatter.aliases).toEqual(note.frontmatter.aliases);
    expect(again.content).toBe(note.content);
  });

  it('reads every way Obsidian writes aliases, without losing one', () => {
    const read = (yaml: string) => createNoteObject('Lan', `---\n${yaml}\n---\nX`).frontmatter.aliases?.map((a) => a.name);
    expect(read('aliases:\n  - chị Hai\n  - "Lan, út"\n  - \'d\'\'Arc\'')).toEqual(['chị Hai', 'Lan, út', "d'Arc"]);
    expect(read('aliases:\n- chị Hai\n- a: b')).toEqual(['chị Hai', 'a: b']);
    expect(read('aliases: [chị Hai,\n  cô Lan]')).toEqual(['chị Hai', 'cô Lan']);
    expect(read('aliases: chị Hai')).toEqual(['chị Hai']);
    expect(read('aliases: []')).toBeUndefined();
    expect(read('aliases:')).toBeUndefined();
  });

  it('keeps names through edits, and a comment inside the list', () => {
    let note = createNoteObject('Lan', '---\naliases:\n  - chị Hai\n  # nhớ hỏi lại\n---\nX');
    note = updateNoteFrontmatter(updateNoteBody(note, 'Y'), { pinned: true });
    expect(note.content).toContain('aliases: [chị Hai]');
    expect(note.content).toContain('# nhớ hỏi lại');
  });
});

describe('links by another name', () => {
  const lan = named('Lan Chi', [['chị Hai', 'Minh'], ['cô Lan']]);
  const thu = named('Bà Thu', [['chị Hai', 'Đức'], ['Lan Chi']]);
  const index = buildVaultIndex([lan, thu]);

  it('leads to the one note that has the name; titles win, shared names lead nowhere', () => {
    expect(resolveNoteId(index, 'Cô Lan')).toBe(lan.id);
    expect(resolveNoteId(index, 'Lan Chi')).toBe(lan.id);
    expect(resolveNoteId(index, 'chị Hai')).toBeUndefined();
  });

  it('counts a plain [[other name]] as a link, not a missing note', () => {
    const source = createNoteObject('Chương 1', 'Gặp [[cô Lan]].');
    const withSource = buildVaultIndex([lan, thu, source]);
    expect(withSource.backlinks.get(lan.id)).toHaveLength(1);
    expect(withSource.ghostTargets.size).toBe(0);
  });

  it('puts the name the speaker uses first', () => {
    const top = (speaker?: string, linked?: string) => linkCandidates(index, 'chị hai', speaker, linked)[0];
    expect(top('Minh').linkText).toBe('Lan Chi|chị Hai');
    expect(top('Đức').linkText).toBe('Bà Thu|chị Hai');
    const minh = createNoteObject('Minh', '');
    expect(linkCandidates(buildVaultIndex([thu, lan, minh]), 'chị hai', 'M.', 'Minh')[0].note.id).toBe(lan.id);
    expect(linkCandidates(index, 'chị hai')).toHaveLength(2);
  });

  it('finds names typed without tone marks', () => {
    expect(linkCandidates(index, 'co lan')[0].linkText).toBe('Lan Chi|cô Lan');
    expect(isKnownName(index, 'CÔ LAN')).toBe(true);
    expect(isKnownName(index, 'Út Mén')).toBe(false);
  });

  it('finds unlinked mentions by an unambiguous other name only', () => {
    const source = createNoteObject('Chương 2', 'Thấy cô Lan và chị Hai.');
    const all = buildVaultIndex([lan, thu, source]);
    expect(findUnlinkedMentions(lan, all).map((m) => m.matchedText)).toEqual(['cô Lan']);
  });
});

describe('adding a name', () => {
  it('ignores the title, empty text and repeats, and widens who uses it', () => {
    const lan = named('Lan Chi', [['chị Hai', 'Minh']]);
    const current = lan.frontmatter.aliases;
    expect(addAlias(lan, ' lan chi ')).toBe(current);
    expect(addAlias(lan, '[[]]')).toBe(current);
    expect(addAlias(lan, 'Chị hai', 'minh')).toBe(current);
    expect(addAlias(lan, 'chị Hai', 'Đức')).toEqual([{ name: 'chị Hai', by: ['Minh', 'Đức'] }]);
    expect(addAlias(lan, 'chị Hai')).toEqual([{ name: 'chị Hai', by: [] }]);
    expect(addAlias(lan, 'Út|Mén')).toContainEqual({ name: 'Út Mén', by: [] });
  });
});

describe('linking selected text', () => {
  const text = 'Nếu ngày hôm đó không xảy ra';
  const from = 4;
  const to = 15;
  const press = (value: string, a: number, b: number, resolve?: (label: string) => string | undefined) => {
    const edit = bracketSelectionEdit(value, a, b, resolve)!;
    return { edit, value: value.slice(0, edit.from) + edit.insert + value.slice(edit.to) };
  };

  it('[ twice closes the link and moves past the space', () => {
    const first = press(text, from, to);
    expect(first.value).toBe('Nếu [ngày hôm đó] không xảy ra');
    const second = press(first.value, first.edit.select!.from, first.edit.select!.to);
    expect(second.value).toBe('Nếu [[ngày hôm đó]] không xảy ra');
    expect(second.value.slice(second.edit.cursor)).toBe('không xảy ra');
    const known = press(first.value, 5, 16, () => 'Tai nạn|ngày hôm đó');
    expect(known.value).toBe('Nếu [[Tai nạn|ngày hôm đó]] không xảy ra');
    expect(known.value.slice(known.edit.cursor)).toBe('không xảy ra');
  });

  it('leaves out the spaces around, and refuses several lines or links', () => {
    expect(linkableRange(text, 3, 16)).toEqual({ from, to, label: 'ngày hôm đó' });
    expect(linkableRange('a\nb', 0, 3)).toBeNull();
    expect(linkableRange('[[a]] b', 0, 7)).toBeNull();
    expect(wrapSelectionEdit('Hôm đó', 0, 6)).toEqual({ from: 0, to: 6, insert: '[[Hôm đó]]', cursor: 10 });
  });

  const lan = named('Lan Chi', [['mẹ', 'Minh'], ['cô Lan']]);
  const thu = named('Bà Thu', [['mẹ', 'Đức']]);
  const index = buildVaultIndex([lan, thu]);

  it('keeps the selected words on screen, whichever note they link to', () => {
    expect(linksForText(index, 'Lan').map((l) => l.linkText)).toEqual(['Lan Chi|Lan']);
    expect(linksForText(index, 'bé Lan Chi').map((l) => l.linkText)).toEqual(['Lan Chi|bé Lan Chi']);
    expect(linksForText(index, 'Lan Chi')[0].linkText).toBe('Lan Chi');
    expect(linksForText(index, 'ngày hôm đó')).toEqual([]);
  });

  it('picks the note by itself only when the name can mean one note', () => {
    expect(knownLink(index, 'cô Lan')).toBe('Lan Chi|cô Lan');
    expect(knownLink(index, 'mẹ')).toBeUndefined();
    expect(knownLink(index, 'mẹ', 'Đức')).toBe('Bà Thu|mẹ');
    expect(knownLink(index, 'Lan Chi')).toBeUndefined();
  });
});

describe('removing links, finding names and headings', () => {
  it('keeps the words a link shows', () => {
    expect(linkDisplayText('[[Lan Chi|chị Hai]]')).toBe('chị Hai');
    expect(linkDisplayText('[[Lan Chi]]')).toBe('Lan Chi');
    expect(linkDisplayText('[[Lan Chi#Tuổi thơ]]')).toBe('Lan Chi › Tuổi thơ');
    const text = 'Gặp [[Lan Chi|chị Hai]] và [[Minh]] ở chợ';
    const all = unlinkEdit(text, 6, 30)!;
    expect(text.slice(0, all.from) + all.insert + text.slice(all.to)).toBe('Gặp chị Hai và Minh ở chợ');
    const one = unlinkEdit(text, 0, 8)!;
    expect(text.slice(0, one.from) + one.insert + text.slice(one.to)).toBe('Gặp chị Hai và [[Minh]] ở chợ');
    expect(unlinkEdit(text, 0, 4)).toBeNull();
  });

  it('finds a note by another name, after title matches and before text matches', () => {
    const lan = named('Lan Chi', [['chị Hai']]);
    const title = createNoteObject('Chị Hai Lúa', '');
    const body = createNoteObject('Chương 1', 'Thấy chị Hai.');
    const hits = searchNotes([body, lan, title], 'chi hai');
    expect(hits.map((h) => h.note.title)).toEqual(['Chị Hai Lúa', 'Lan Chi', 'Chương 1']);
    expect(hits[1].alias).toBe('chị Hai');
  });

  it('lists headings of one note or all, without tone marks', () => {
    const a = createNoteObject('Vụ tai nạn', '# Đêm hôm đó\n\n## Sáng [x]\n\n## Sáng hôm sau');
    const b = createNoteObject('Lan Chi', '# Tuổi thơ');
    const index = buildVaultIndex([a, b]);
    expect(headingLinks(index, 'hom sau').map((h) => h.target)).toEqual(['Vụ tai nạn#Sáng hôm sau']);
    expect(headingLinks(index, '', a.id).map((h) => h.heading.text)).toEqual(['Đêm hôm đó', 'Sáng hôm sau']);
    expect(headingLinks(index)).toHaveLength(3);
  });
});
