import { describe, expect, it, vi } from 'vitest';
import { hasFormat, toggleFormat } from '../../editor/inlineFormat';
import type { InlineFormat } from '../../editor/inlineFormat';
import { EditBarStore, fitItems, nearestSide } from '../../editor/editBar';
import type { BarState } from '../../editor/editBar';
import { resolveMotion } from '../../styles/motion';
import { migrateSettings } from '../../types/vault';

/** "a [b] c" marks a selection, "a | c" a cursor. */
function parse(marked: string) {
  const from = marked.includes('‹') ? marked.indexOf('‹') : marked.indexOf('|');
  const bare = marked.slice(0, from) + marked.slice(from + 1);
  const end = bare.indexOf('›');
  const doc = bare.replace('›', '');
  return { doc, from, to: end < 0 ? from : end };
}
function linesOf(doc: string, from: number, to: number) {
  let at = 0;
  return doc.split('\n').flatMap((text) => {
    const line = { from: at, text };
    at += text.length + 1;
    return line.from <= to && line.from + text.length >= from ? [line] : [];
  });
}
function toggled(marked: string, format: InlineFormat): string {
  const { doc, from, to } = parse(marked);
  const edit = toggleFormat(linesOf(doc, from, to), from, to, format);
  if (!edit) return marked;
  let out = doc;
  for (const c of [...edit.changes].reverse()) out = out.slice(0, c.from) + c.insert + out.slice(c.to);
  return edit.anchor === edit.head
    ? `${out.slice(0, edit.head)}|${out.slice(edit.head)}`
    : `${out.slice(0, edit.anchor)}‹${out.slice(edit.anchor, edit.head)}›${out.slice(edit.head)}`;
}
const has = (marked: string, format: InlineFormat) => {
  const { doc, from, to } = parse(marked);
  return hasFormat(linesOf(doc, from, to), from, to, format);
};

describe('bold, italic, highlight and strikethrough', () => {
  it('turns on and off again, whichever side of the hidden symbols is selected', () => {
    expect(toggled('Trời ‹mưa› to', 'bold')).toBe('Trời **‹mưa›** to');
    expect(toggled('Trời **‹mưa›** to', 'bold')).toBe('Trời ‹mưa› to');
    expect(toggled('Trời ‹**mưa**› to', 'bold')).toBe('Trời ‹mưa› to');
    expect(toggled('‹Trời **mưa** to›', 'strike')).toBe('~~‹Trời **mưa** to›~~');
  });

  it('leaves spaces outside, merges and splits', () => {
    expect(toggled('a‹ b ›c', 'highlight')).toBe('a ==‹b›== c');
    expect(toggled('**a** ‹b›', 'bold')).toBe('**a** **‹b›**');
    expect(toggled('**a ‹b› c**', 'bold')).toBe('**a** ‹b› **c**');
    expect(toggled('‹a **b** c›', 'bold')).toBe('**‹a b c›**');
  });

  it('combines bold and italic so both show', () => {
    expect(toggled('**‹mưa›**', 'italic')).toBe('**_‹mưa›_**');
    expect(toggled('*‹mưa›*', 'bold')).toBe('_**‹mưa›**_');
    expect(toggled('‹trời *mưa* to›', 'bold')).toBe('**‹trời _mưa_ to›**');
    expect(has('**_‹mưa›_**', 'bold')).toBe(true);
    expect(has('**_‹mưa›_**', 'italic')).toBe(true);
  });

  it('formats each selected line, not its list or heading marker, and whole links', () => {
    expect(toggled('‹- một\n\n- hai›', 'bold')).toBe('- **‹một**\n\n- **hai›**');
    expect(toggled('Gặp ‹[[Lan Chi|chị› Hai]] rồi', 'bold')).toBe('Gặp **‹[[Lan Chi|chị Hai]]›** rồi');
  });

  it('works without a selection: the word, the next words, or the end of the format', () => {
    expect(toggled('Trời m|ưa to', 'bold')).toBe('Trời **m|ưa** to');
    expect(toggled('Trời |', 'bold')).toBe('Trời **|**');
    expect(toggled('Trời **|**', 'bold')).toBe('Trời |');
    expect(toggled('Trời **mưa|**', 'bold')).toBe('Trời **mưa**|');
    expect(toggled('Trời **m|ưa** to', 'bold')).toBe('Trời m|ưa to');
    expect(has('Trời **m|ưa**', 'bold')).toBe(true);
    expect(has('Tr|ời **mưa**', 'bold')).toBe(false);
  });
});

describe('editing toolbar', () => {
  it('finds the nearest edge and drops the least important buttons first', () => {
    expect(nearestSide(500, 20, 1000, 600)).toBe('top');
    expect(nearestSide(500, 590, 1000, 600)).toBe('bottom');
    expect(nearestSide(30, 300, 1000, 600)).toBe('left');
    expect(nearestSide(980, 300, 1000, 600)).toBe('right');
    const items = [
      { id: 'a', size: 30, priority: 1 },
      { id: 'b', size: 30, priority: 3 },
      { id: 'c', size: 30, priority: 2 }
    ];
    expect([...fitItems(items, 90)].sort()).toEqual(['a', 'b', 'c']);
    expect([...fitItems(items, 70)].sort()).toEqual(['b', 'c']);
    expect(fitItems(items, 0).size).toBe(0);
  });

  it('acts on the pane used last and falls back to the main one', () => {
    const store = new EditBarStore();
    const state: BarState = {
      kind: 'note', canUndo: false, canRedo: false, line: 'paragraph',
      bold: false, italic: false, highlight: false, strike: false, link: 'link'
    };
    const main = vi.fn();
    const split = vi.fn();
    const redraw = vi.fn();
    store.ports.main.handle(main);
    store.ports.split.handle(split);
    store.ports.main.publish(state);
    store.ports.split.publish({ ...state, kind: 'dialogue' });
    store.activate('split');
    store.subscribe(redraw);
    store.ports.split.publish({ ...state, kind: 'dialogue' });
    expect(redraw).not.toHaveBeenCalled();
    store.run({ type: 'undo' });
    expect(split).toHaveBeenCalledTimes(1);
    store.ports.split.publish(null);
    expect(store.get()?.kind).toBe('note');
    store.run({ type: 'undo' });
    expect(main).toHaveBeenCalledTimes(1);
  });
});

describe('animations setting', () => {
  it('follows Windows unless the writer chose', () => {
    expect(migrateSettings({}).motion).toBe('system');
    expect(resolveMotion('system', true)).toBe('off');
    expect(resolveMotion('system', false)).toBe('on');
    expect(resolveMotion(undefined, true)).toBe('off');
    expect(resolveMotion('on', true)).toBe('on');
    expect(resolveMotion('off', false)).toBe('off');
  });
});
