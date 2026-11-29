import { Range, StateEffect, StateField } from '@codemirror/state';
import {
  Decoration,
  DecorationSet,
  EditorView,
  ViewPlugin,
  ViewUpdate,
  WidgetType
} from '@codemirror/view';
import type { VaultIndex } from '../types/vault';
import { normalizeNoteId } from '../core/vaultIndexer';
import { markerLength } from './lineFormat';

/** How a link to a note looks: CSS classes plus inline custom properties (pill colours). */
export interface LinkAppearance {
  className: string;
  style: string;
}

export interface LivePreviewContextData {
  vaultIndex: VaultIndex;
  /** Look of links to a note (by its id), from the note's link group. */
  linkAppearance: (targetId: string) => LinkAppearance;
  /** Missing link targets that look like a typo of an existing note: targetId → title. */
  suggestions: Map<string, string>;
  /** Tooltip for a link that is probably mistyped, e.g. "Có phải “Lan Chi”?". */
  typoHint: (title: string) => string;
  /** Resolves an image path from the note (attachments/x.png) to a URL the page can show. */
  loadImage: (path: string) => Promise<string | null>;
}

export const updateLivePreviewContext = StateEffect.define<LivePreviewContextData>();

export const livePreviewContextField = StateField.define<LivePreviewContextData | null>({
  create: () => null,
  update(value, tr) {
    for (const eff of tr.effects) {
      if (eff.is(updateLivePreviewContext)) return eff.value;
    }
    return value;
  }
});

class WikiLinkWidget extends WidgetType {
  constructor(
    readonly target: string,
    readonly displayText: string,
    readonly heading: string | undefined,
    readonly appearance: LinkAppearance,
    readonly tooltip: string
  ) {
    super();
  }

  eq(other: WikiLinkWidget) {
    return (
      this.target === other.target &&
      this.displayText === other.displayText &&
      this.heading === other.heading &&
      this.appearance.className === other.appearance.className &&
      this.appearance.style === other.appearance.style &&
      this.tooltip === other.tooltip
    );
  }

  toDOM() {
    const span = document.createElement('span');
    span.className = this.appearance.className;
    span.style.cssText = this.appearance.style;
    span.textContent = this.displayText;
    span.dataset.linkTarget = this.target;
    if (this.heading) span.dataset.linkHeading = this.heading;
    if (this.tooltip) span.title = this.tooltip;
    return span;
  }

  ignoreEvent() {
    return false;
  }
}

class BulletWidget extends WidgetType {
  eq() {
    return true;
  }

  toDOM() {
    const span = document.createElement('span');
    span.className = 'cm-md-bullet';
    span.textContent = '•';
    return span;
  }
}

/** A clickable checkbox for "- [ ] task" lines; toggles the [ ] / [x] in the text. */
class TaskWidget extends WidgetType {
  constructor(
    readonly checked: boolean,
    /** Offset of the character inside the brackets, from the start of the replaced range. */
    readonly boxOffset: number
  ) {
    super();
  }

  eq(other: TaskWidget) {
    return this.checked === other.checked && this.boxOffset === other.boxOffset;
  }

  toDOM(view: EditorView) {
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.className = 'cm-md-task';
    box.checked = this.checked;
    box.tabIndex = -1;
    box.addEventListener('mousedown', (event) => {
      event.preventDefault();
      const pos = view.posAtDOM(box) + this.boxOffset;
      view.dispatch({ changes: { from: pos, to: pos + 1, insert: this.checked ? ' ' : 'x' } });
    });
    return box;
  }

  ignoreEvent() {
    return true;
  }
}

class RuleWidget extends WidgetType {
  eq() {
    return true;
  }

  toDOM() {
    const hr = document.createElement('span');
    hr.className = 'cm-md-rule';
    return hr;
  }
}

class ImageWidget extends WidgetType {
  constructor(
    readonly src: string,
    readonly alt: string,
    readonly load: (path: string) => Promise<string | null>
  ) {
    super();
  }

  eq(other: ImageWidget) {
    return this.src === other.src && this.alt === other.alt;
  }

  toDOM() {
    const wrap = document.createElement('span');
    wrap.className = 'cm-md-image';
    const img = document.createElement('img');
    img.alt = this.alt;
    img.draggable = false;
    wrap.appendChild(img);
    const isRemote = /^(https?:|data:)/i.test(this.src);
    const resolve = isRemote ? Promise.resolve(this.src) : this.load(decodeURI(this.src));
    void resolve.then((url) => {
      if (url) img.src = url;
      else wrap.classList.add('is-missing');
    });
    return wrap;
  }

  ignoreEvent() {
    return false;
  }
}

interface Item {
  from: number;
  to: number;
  deco: Decoration;
}

/** Inline formats: [regex, marker length on each side, class]. Order matters (** before *). */
const INLINE_FORMATS: Array<[RegExp, number, string]> = [
  [/\*\*([^*\n]+)\*\*/g, 2, 'cm-md-bold'],
  [/__([^_\n]+)__/g, 2, 'cm-md-bold'],
  [/==([^=\n]+)==/g, 2, 'cm-md-highlight'],
  [/~~([^~\n]+)~~/g, 2, 'cm-md-strike'],
  [/(?<![*\w])\*(?!\s)([^*\n]+?)\*(?![*\w])/g, 1, 'cm-md-italic'],
  [/(?<![_\w])_(?!\s)([^_\n]+?)_(?![_\w])/g, 1, 'cm-md-italic']
];

function buildDecorations(view: EditorView): DecorationSet {
  const ctx = view.state.field(livePreviewContextField, false);
  const doc = view.state.doc;
  const sel = view.state.selection.main;
  // Raw Markdown is revealed only for the element the cursor touches, and only while
  // the writer is in the editor. Everything else stays formatted.
  const focused = view.hasFocus;
  const touches = (from: number, to: number) => focused && sel.from <= to && sel.to >= from;

  const items: Item[] = [];
  const add = (from: number, to: number, deco: Decoration) => items.push({ from, to, deco });

  for (const { from, to } of view.visibleRanges) {
    const startLine = doc.lineAt(from).number;
    const endLine = doc.lineAt(to).number;

    for (let lineNum = startLine; lineNum <= endLine; lineNum++) {
      const line = doc.line(lineNum);
      const text = line.text;
      const mLen = markerLength(text);
      const markerShown = touches(line.from, line.from + mLen);
      // Ranges already replaced on this line (markers inside them are left alone).
      const taken: Array<[number, number]> = [];
      const free = (a: number, b: number) => taken.every(([x, y]) => b <= x || a >= y);

      // ---- Block markers ----------------------------------------------------------------
      const heading = text.match(/^(#{1,6})\s+/);
      if (heading) {
        add(line.from, line.from, Decoration.line({ class: `cm-md-h${Math.min(3, heading[1].length)}` }));
        if (!markerShown) add(line.from, line.from + heading[0].length, Decoration.replace({}));
      } else if (/^\s*>\s?/.test(text)) {
        add(line.from, line.from, Decoration.line({ class: 'cm-md-quote' }));
        if (!markerShown) add(line.from, line.from + mLen, Decoration.replace({}));
      } else if (/^\s*[-*+]\s+\[[ xX]\]\s+/.test(text)) {
        const checked = /\[[xX]\]/.test(text.slice(0, mLen));
        add(line.from, line.from, Decoration.line({ class: `cm-md-list${checked ? ' cm-md-task-done' : ''}` }));
        if (!markerShown) {
          add(line.from, line.from + mLen, Decoration.replace({ widget: new TaskWidget(checked, text.indexOf('[') + 1) }));
        }
      } else if (/^\s*[-*+]\s+/.test(text)) {
        add(line.from, line.from, Decoration.line({ class: 'cm-md-list' }));
        if (!markerShown) add(line.from, line.from + mLen, Decoration.replace({ widget: new BulletWidget() }));
      } else if (/^\s*\d+[.)]\s+/.test(text)) {
        add(line.from, line.from, Decoration.line({ class: 'cm-md-list' }));
        add(line.from, line.from + mLen, Decoration.mark({ class: 'cm-md-list-number' }));
      } else if (/^\s*(---|\*\*\*|___)\s*$/.test(text) && lineNum > 1 && doc.line(lineNum - 1).text.trim() === '') {
        // A rule needs a blank line above it; otherwise "---" turns the line above into a heading.
        if (!touches(line.from, line.to)) add(line.from, line.to, Decoration.replace({ widget: new RuleWidget() }));
      }
      if (mLen > 0) taken.push([line.from, line.from + mLen]);

      // ---- Images ------------------------------------------------------------------------
      const imageRe = /!\[([^\]\n]*)\]\(([^)\n]+)\)/g;
      let im: RegExpExecArray | null;
      while ((im = imageRe.exec(text)) !== null) {
        const a = line.from + im.index;
        const b = a + im[0].length;
        taken.push([a, b]);
        if (!touches(a, b) && ctx) {
          add(a, b, Decoration.replace({ widget: new ImageWidget(im[2].trim(), im[1], ctx.loadImage) }));
        }
      }

      // ---- [[Links]] ---------------------------------------------------------------------
      const wikiRe = /\[\[([^[\]\n]+)\]\]/g;
      let wm: RegExpExecArray | null;
      while ((wm = wikiRe.exec(text)) !== null) {
        const a = line.from + wm.index;
        const b = a + wm[0].length;
        if (!free(a, b)) continue;
        taken.push([a, b]);
        if (touches(a, b)) continue;
        const inner = wm[1].trim();
        const pipeIdx = inner.indexOf('|');
        const targetPart = pipeIdx !== -1 ? inner.slice(0, pipeIdx).trim() : inner;
        const alias = pipeIdx !== -1 ? inner.slice(pipeIdx + 1).trim() : '';
        const hashIdx = targetPart.indexOf('#');
        const target = hashIdx !== -1 ? targetPart.slice(0, hashIdx).trim() : targetPart;
        const linkHeading = hashIdx !== -1 ? targetPart.slice(hashIdx + 1).trim() : undefined;
        const displayText = alias || (linkHeading ? `${target} › ${linkHeading}` : target);
        const targetId = normalizeNoteId(target);
        const exists = ctx ? ctx.vaultIndex.notesById.has(targetId) : true;
        const suggestion = !exists ? ctx?.suggestions.get(targetId) : undefined;
        const base = ctx?.linkAppearance(targetId) ?? { className: 'cm-wikilink-pill', style: '' };
        const appearance = {
          className: `${base.className}${exists ? '' : ' is-ghost'}${suggestion ? ' is-suspect' : ''}`,
          style: base.style
        };
        add(a, b, Decoration.replace({
          widget: new WikiLinkWidget(target, displayText, linkHeading, appearance, suggestion && ctx ? ctx.typoHint(suggestion) : '')
        }));
      }

      // ---- Inline emphasis ---------------------------------------------------------------
      for (const [re, size, cls] of INLINE_FORMATS) {
        re.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = re.exec(text)) !== null) {
          const a = line.from + m.index;
          const b = a + m[0].length;
          // Only the markers must be free: **[[Lan]]** is a bold link.
          if (!free(a, a + size) || !free(b - size, b)) continue;
          taken.push([a, a + size], [b - size, b]);
          add(a + size, b - size, Decoration.mark({ class: cls }));
          if (!touches(a, b)) {
            add(a, a + size, Decoration.replace({}));
            add(b - size, b, Decoration.replace({}));
          }
        }
      }
    }
  }

  items.sort((x, y) => x.from - y.from || x.deco.startSide - y.deco.startSide || x.to - y.to);
  const ranges: Range<Decoration>[] = [];
  let lastReplaceTo = -1;
  for (const item of items) {
    const isReplace = !(item.deco.spec as { class?: string }).class && !(item.deco.spec as { attributes?: unknown }).attributes && item.from < item.to;
    if (isReplace) {
      if (item.from < lastReplaceTo) continue;
      lastReplaceTo = item.to;
    }
    ranges.push(item.deco.range(item.from, item.to));
  }
  return Decoration.set(ranges, true);
}

export const livePreviewPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;

    constructor(view: EditorView) {
      this.decorations = buildDecorations(view);
    }

    update(update: ViewUpdate) {
      const hasContextUpdate = update.transactions.some((tr) =>
        tr.effects.some((e) => e.is(updateLivePreviewContext))
      );
      if (
        update.docChanged ||
        update.selectionSet ||
        update.focusChanged ||
        update.viewportChanged ||
        hasContextUpdate
      ) {
        this.decorations = buildDecorations(update.view);
      }
    }
  },
  {
    decorations: (v) => v.decorations
  }
);
