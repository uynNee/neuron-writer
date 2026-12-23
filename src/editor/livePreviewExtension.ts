import { EditorSelection, EditorState, Extension, Range, StateEffect, StateField } from '@codemirror/state';
import {
  Decoration,
  DecorationSet,
  EditorView,
  ViewPlugin,
  ViewUpdate,
  WidgetType
} from '@codemirror/view';
import type { VaultIndex } from '../types/vault';
import { normalizeNoteId, resolveNoteId } from '../core/vaultIndexer';
import { markerLength } from './lineFormat';
import { IMAGE_SIZES, imageMarkdown, openImageLightbox, parseImageAlt } from './imageTools';

/** Words on the picture toolbar and lightbox, in the interface language. */
export interface ImageLabels {
  zoom: string;
  small: string;
  medium: string;
  full: string;
  caption: string;
  captionPlaceholder: string;
  remove: string;
  close: string;
  zoomIn: string;
  zoomOut: string;
  missing: string;
}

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
  /**
   * Show the Markdown as written (Ctrl+/). Off by default: the symbols stay hidden while
   * writing and only the formatting shows.
   */
  showSource: boolean;
  imageLabels: ImageLabels;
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

/** The pill for the text between [[ and ]]. */
function linkWidget(source: string, ctx: LivePreviewContextData | null | undefined): WikiLinkWidget {
  const inner = source.trim();
  const pipeIdx = inner.indexOf('|');
  const targetPart = pipeIdx !== -1 ? inner.slice(0, pipeIdx).trim() : inner;
  const alias = pipeIdx !== -1 ? inner.slice(pipeIdx + 1).trim() : '';
  const hashIdx = targetPart.indexOf('#');
  const target = hashIdx !== -1 ? targetPart.slice(0, hashIdx).trim() : targetPart;
  const linkHeading = hashIdx !== -1 ? targetPart.slice(hashIdx + 1).trim() : undefined;
  const displayText = alias || (linkHeading ? `${target} › ${linkHeading}` : target);
  const targetId = (ctx && resolveNoteId(ctx.vaultIndex, target)) ?? normalizeNoteId(target);
  const exists = ctx ? ctx.vaultIndex.notesById.has(targetId) : true;
  const suggestion = !exists ? ctx?.suggestions.get(targetId) : undefined;
  const base = ctx?.linkAppearance(targetId) ?? { className: 'cm-wikilink-pill', style: '' };
  const appearance = {
    className: `${base.className}${exists ? '' : ' is-ghost'}${suggestion ? ' is-suspect' : ''}`,
    style: base.style
  };
  return new WikiLinkWidget(target, displayText, linkHeading, appearance, suggestion && ctx ? ctx.typoHint(suggestion) : '');
}

/** Redraws the pills after the notes or link styles changed. */
export const refreshLinkPills = StateEffect.define<null>();

/** Only the link pills, without other formatting: for Dialogue lines. */
export function linkPills(context: () => LivePreviewContextData): Extension {
  const build = (view: EditorView): DecorationSet => {
    const ctx = context();
    if (ctx.showSource) return Decoration.none;
    const sel = view.state.selection.main;
    const text = view.state.doc.toString();
    const ranges: Range<Decoration>[] = [];
    for (const m of text.matchAll(/\[\[([^[\]\n]+)\]\]/g)) {
      const to = m.index + m[0].length;
      // While the cursor is inside, the link shows as text so the name can be finished.
      if (view.hasFocus && sel.from > m.index && sel.to < to) continue;
      ranges.push(Decoration.replace({ widget: linkWidget(m[1], ctx) }).range(m.index, to));
    }
    return Decoration.set(ranges);
  };
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;

      constructor(view: EditorView) {
        this.decorations = build(view);
      }

      update(update: ViewUpdate) {
        const refreshed = update.transactions.some((tr) => tr.effects.some((e) => e.is(refreshLinkPills)));
        if (refreshed || update.docChanged || update.selectionSet || update.focusChanged) this.decorations = build(update.view);
      }
    },
    {
      decorations: (v) => v.decorations,
      provide: (plugin) => EditorView.atomicRanges.of((view) => view.plugin(plugin)?.decorations ?? Decoration.none)
    }
  );
}

/** Text with its links as pills, for a line that is not being edited. */
export function renderLinkPills(text: string, ctx: LivePreviewContextData): DocumentFragment {
  const out = document.createDocumentFragment();
  let at = 0;
  if (!ctx.showSource) {
    for (const m of text.matchAll(/\[\[([^[\]\n]+)\]\]/g)) {
      out.append(text.slice(at, m.index), linkWidget(m[1], ctx).toDOM());
      at = m.index + m[0].length;
    }
  }
  out.append(text.slice(at));
  return out;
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

/** True while a checkbox is being ticked, so only the box that was pressed plays its tick. */
let ticking = false;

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
    box.className = ticking && this.checked ? 'cm-md-task is-ticked' : 'cm-md-task';
    box.checked = this.checked;
    box.tabIndex = -1;
    box.addEventListener('mousedown', (event) => {
      event.preventDefault();
      const pos = view.posAtDOM(box) + this.boxOffset;
      ticking = true;
      try {
        view.dispatch({ changes: { from: pos, to: pos + 1, insert: this.checked ? ' ' : 'x' } });
      } finally {
        ticking = false;
      }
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

/**
 * A picture in the note. It always shows as a picture (never as ![…](…) text). Hover or
 * select it for a small toolbar: zoom, size, caption and remove.
 */
class ImageWidget extends WidgetType {
  constructor(
    readonly src: string,
    readonly alt: string,
    readonly load: (path: string) => Promise<string | null>,
    readonly labels: ImageLabels
  ) {
    super();
  }

  eq(other: ImageWidget) {
    return this.src === other.src && this.alt === other.alt && this.labels === other.labels;
  }

  /** The `![…](…)` this widget stands for, found again from its place in the document. */
  private locate(view: EditorView, dom: HTMLElement): { from: number; to: number } | null {
    const pos = view.posAtDOM(dom);
    const line = view.state.doc.lineAt(pos);
    const re = /!\[([^\]\n]*)\]\(([^)\n]+)\)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(line.text)) !== null) {
      const from = line.from + m.index;
      if (from >= pos - 1 && from <= pos + 1) return { from, to: from + m[0].length };
    }
    return null;
  }

  private replaceWith(view: EditorView, dom: HTMLElement, text: string) {
    const range = this.locate(view, dom);
    if (!range) return;
    let { from, to } = range;
    if (!text) {
      // Removing a picture that is alone on its line removes the line too.
      const line = view.state.doc.lineAt(from);
      if (line.text.trim() === view.state.sliceDoc(from, to)) {
        from = line.from;
        to = Math.min(view.state.doc.length, line.to + 1);
      }
    }
    view.dispatch({ changes: { from, to, insert: text } });
    view.focus();
  }

  toDOM(view: EditorView) {
    const { caption, width } = parseImageAlt(this.alt);
    const labels = this.labels;
    const figure = document.createElement('span');
    figure.className = 'cm-md-image';
    figure.tabIndex = -1;

    const img = document.createElement('img');
    img.alt = caption;
    img.draggable = false;
    if (width) img.style.width = `${width}px`;
    figure.appendChild(img);

    const isRemote = /^(https?:|data:)/i.test(this.src);
    const resolve = isRemote ? Promise.resolve(this.src) : this.load(decodeURI(this.src));
    void resolve.then((url) => {
      if (url) img.src = url;
      else {
        figure.classList.add('is-missing');
        figure.dataset.missing = labels.missing;
      }
    });

    const toolbar = document.createElement('span');
    toolbar.className = 'cm-md-image-toolbar';
    toolbar.setAttribute('role', 'toolbar');
    const tool = (text: string, label: string, onClick: () => void, pressed?: boolean) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = text;
      b.title = label;
      b.setAttribute('aria-label', label);
      if (pressed !== undefined) b.setAttribute('aria-pressed', String(pressed));
      b.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      b.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        onClick();
      });
      toolbar.appendChild(b);
    };
    tool('⤢', labels.zoom, () => {
      if (img.src) openImageLightbox(img.src, caption, labels);
    });
    for (const size of IMAGE_SIZES) {
      tool(labels[size.key], labels[size.key], () =>
        this.replaceWith(view, figure, imageMarkdown({ caption, width: size.width, src: this.src })),
        size.width === width
      );
    }
    tool('✎', labels.caption, () => editCaption());
    tool('🗑', labels.remove, () => this.replaceWith(view, figure, ''));
    figure.appendChild(toolbar);

    const cap = document.createElement('span');
    cap.className = 'cm-md-image-caption';
    cap.textContent = caption;
    figure.appendChild(cap);

    const editCaption = () => {
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'cm-md-image-caption-input';
      input.value = caption;
      input.placeholder = labels.captionPlaceholder;
      input.setAttribute('aria-label', labels.caption);
      let done = false;
      const finish = (save: boolean) => {
        if (done) return;
        done = true;
        if (save && input.value.trim() !== caption) {
          this.replaceWith(view, figure, imageMarkdown({ caption: input.value, width, src: this.src }));
        } else {
          input.replaceWith(cap);
          view.focus();
        }
      };
      input.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          finish(true);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          finish(false);
        }
      });
      input.addEventListener('blur', () => finish(true));
      input.addEventListener('mousedown', (e) => e.stopPropagation());
      cap.replaceWith(input);
      input.focus();
      input.select();
    };

    img.addEventListener('dblclick', (e) => {
      e.preventDefault();
      if (img.src) openImageLightbox(img.src, caption, labels);
    });
    return figure;
  }

  ignoreEvent(event: Event) {
    // Clicks on the toolbar and caption field are the widget's own; the rest select it.
    const target = event.target as HTMLElement | null;
    return Boolean(target?.closest('.cm-md-image-toolbar, .cm-md-image-caption-input'));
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
  // "Show Markdown" (Ctrl+/): the text exactly as written, no formatting.
  if (ctx?.showSource) return Decoration.none;
  const doc = view.state.doc;
  const sel = view.state.selection.main;
  // Markdown symbols stay hidden while writing. The one exception is a [[link]] being
  // typed: while the cursor is inside it, it shows as text so the name can be finished.
  const focused = view.hasFocus;
  const touches = (_from: number, _to: number) => false;
  const typingInside = (from: number, to: number) => focused && sel.from > from && sel.to < to;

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
        if (ctx) {
          add(a, b, Decoration.replace({ widget: new ImageWidget(im[2].trim(), im[1], ctx.loadImage, ctx.imageLabels) }));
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
        if (typingInside(a, b)) continue;
        add(a, b, Decoration.replace({ widget: linkWidget(wm[1], ctx) }));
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

/** Hidden symbols and pills are skipped as one unit by the cursor and by Backspace. */
function replacedRanges(set: DecorationSet): DecorationSet {
  const ranges: Range<Decoration>[] = [];
  const iter = set.iter();
  while (iter.value) {
    const spec = iter.value.spec as { class?: string; attributes?: unknown };
    if (!spec.class && !spec.attributes && iter.from < iter.to) ranges.push(iter.value.range(iter.from, iter.to));
    iter.next();
  }
  return Decoration.set(ranges);
}

/**
 * With symbols hidden, a cursor placed before a hidden "# " or "- " (e.g. with Home) jumps
 * to the start of the text, so typing never lands in front of the symbol.
 */
export const skipHiddenLineMarkers = EditorState.transactionFilter.of((tr) => {
  if (!tr.selection) return tr;
  const ctx = tr.state.field(livePreviewContextField, false);
  if (!ctx || ctx.showSource) return tr;
  const main = tr.newSelection.main;
  if (!main.empty) return tr;
  const line = tr.newDoc.lineAt(main.head);
  const len = markerLength(line.text);
  if (len === 0 || main.head >= line.from + len) return tr;
  return [tr, { selection: EditorSelection.cursor(line.from + len), sequential: true }];
});

export const livePreviewPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    atomic: DecorationSet;

    constructor(view: EditorView) {
      this.decorations = buildDecorations(view);
      this.atomic = replacedRanges(this.decorations);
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
        this.atomic = replacedRanges(this.decorations);
      }
    }
  },
  {
    decorations: (v) => v.decorations,
    provide: (plugin) => EditorView.atomicRanges.of((view) => view.plugin(plugin)?.atomic ?? Decoration.none)
  }
);
