import { useCallback, useEffect, useImperativeHandle, useRef, useState, forwardRef } from 'react';
import { Compartment, EditorSelection, EditorState, Prec } from '@codemirror/state';
import { acceptCompletion, closeCompletion, completionStatus, startCompletion } from '@codemirror/autocomplete';
import { EditorView, keymap, placeholder } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentLess, indentMore, redo, redoDepth, undo, undoDepth } from '@codemirror/commands';
import { markdown } from '@codemirror/lang-markdown';
import {
  Bold,
  CheckSquare,
  GripVertical,
  Heading1,
  Heading2,
  Heading3,
  Highlighter,
  Italic,
  Link2,
  Link2Off,
  List,
  ListOrdered,
  Pilcrow,
  Quote
} from 'lucide-react';
import type { ReactNode } from 'react';
import { useLanguage } from '../i18n/LanguageProvider';
import type { VaultIndex } from '../types/vault';
import { createAutoPairExtension } from './autoPairExtension';
import { createWikiAndSlashAutocomplete, dateTexts, insertDivider } from './wikiLinkAutocomplete';
import {
  livePreviewContextField,
  livePreviewPlugin,
  skipHiddenLineMarkers,
  updateLivePreviewContext
} from './livePreviewExtension';
import { markerLength } from './lineFormat';
import type { LivePreviewContextData } from './livePreviewExtension';
import { LINE_TYPES, lineTypeOf, withLineType } from './lineFormat';
import type { LineType } from './lineFormat';
import { hasFormat, toggleFormat } from './inlineFormat';
import type { InlineFormat } from './inlineFormat';
import type { BarCommand, BarPort } from './editBar';
import { htmlToMarkdown } from './htmlToMarkdown';
import { closeWikiLinkEdit, linkableRange, unlinkEdit, wrapSelectionEdit } from './wikiLinkClose';
import { knownLink } from '../core/aliases';
import { linkMouseEvents } from './linkEvents';
import { selectionLinkEntries } from '../components/selectionLinkEntries';
import { MenuPanel } from '../components/ui/Menu';

/** Replaces the source of one link in the text, e.g. `[[chị Hai]]`, with what `next` returns. */
export type LinkRewrite = (next: (raw: string) => string) => void;

export interface HoverLinkInfo {
  target: string;
  x: number;
  y: number;
}

/** Where to open a linked note: a new tab, or the side-by-side pane. */
export type LinkOpenMode = 'tab' | 'split';

/** Asks the editor to scroll to a line or heading. Bump `seq` to repeat the same target. */
export interface ScrollTarget {
  line?: number;
  heading?: string;
  seq: number;
}

export interface CodeMirrorEditorHandle {
  scrollToLine: (lineNumber: number) => void;
  /** Selects a range (e.g. one occurrence of a link) and scrolls it into view. */
  revealRange: (from: number, to: number) => void;
  insertAtCursor: (text: string) => void;
  focus: () => void;
}

/** Live-preview inputs the app provides (everything except the vault index). */
export type PreviewOptions = Omit<LivePreviewContextData, 'vaultIndex'>;

interface CodeMirrorEditorProps {
  noteId: string;
  body: string;
  vaultIndex: VaultIndex;
  preview: PreviewOptions;
  placeholderText?: string;
  /** Put the cursor in the editor when it opens an empty note, so typing lands right away. */
  autoFocusIfEmpty?: boolean;
  scrollTarget?: ScrollTarget | null;
  /** Saves a pasted or dropped image and returns its Markdown path, or null on failure. */
  saveImage?: (file: File) => Promise<string | null>;
  onChange: (nextBody: string) => void;
  onOpenWikiLink: (target: string, mode: LinkOpenMode, heading?: string) => void;
  onHoverWikiLink?: (info: HoverLinkInfo | null) => void;
  /** Asks which note a newly typed name stands for; `done` gets the link text or null. */
  onNameNote?: (name: string, done: (linkText: string | null) => void) => void;
  /** Asks for a heading to link to; `done` gets "Note#Heading" or null. */
  onChooseHeading?: (done: (target: string | null) => void) => void;
  /** Right-click on a [[link]]: actions for the note it points to. */
  onLinkContextMenu?: (target: string, x: number, y: number, rewrite: LinkRewrite) => void;
  /** The selected text (for selection counts), or null when nothing is selected. */
  onSelectionText?: (text: string | null) => void;
  /** Connects this editor to the editing toolbar. */
  bar?: BarPort;
}

/**
 * Cursor and scroll position per note, so switching tabs or reopening a note returns to
 * the place the writer left.
 */
const viewStateByNote = new Map<string, { anchor: number; head: number; scrollTop: number }>();

export const LINE_ICONS: Record<LineType, ReactNode> = {
  paragraph: <Pilcrow size={14} />,
  h1: <Heading1 size={14} />,
  h2: <Heading2 size={14} />,
  h3: <Heading3 size={14} />,
  bullet: <List size={14} />,
  numbered: <ListOrdered size={14} />,
  task: <CheckSquare size={14} />,
  quote: <Quote size={14} />
};

export const LINE_SHORTCUTS: Partial<Record<LineType, string>> = {
  paragraph: 'Ctrl+Alt+0',
  h1: 'Ctrl+Alt+1',
  h2: 'Ctrl+Alt+2',
  h3: 'Ctrl+Alt+3',
  numbered: 'Ctrl+Shift+7',
  bullet: 'Ctrl+Shift+8',
  task: 'Ctrl+Shift+9'
};

/** Finds the [[link]] around a document position, if any. */
function linkAt(view: EditorView, pos: number): { target: string; heading?: string } | null {
  const line = view.state.doc.lineAt(pos);
  const re = /\[\[([^[\]\n]+)\]\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line.text)) !== null) {
    const from = line.from + m.index;
    if (pos >= from && pos <= from + m[0].length) {
      const inner = m[1].split('|')[0];
      const [target, heading] = inner.split('#').map((s) => s.trim());
      return target ? { target, heading: heading || undefined } : null;
    }
  }
  return null;
}

/** Tab or Enter inside an unfinished `[[name`: close it as a link and keep typing. */
function closeOpenLink(view: EditorView): boolean {
  const sel = view.state.selection.main;
  if (!sel.empty) return false;
  const edit = closeWikiLinkEdit(view.state.doc.toString(), sel.head);
  if (!edit) return false;
  view.dispatch({ changes: { from: edit.from, to: edit.to, insert: edit.insert }, selection: { anchor: edit.cursor } });
  return true;
}

const LIST_LINE = /^\s*(?:[-*+]|\d+[.)])\s/;

/**
 * Tab never moves focus out of the editor by accident: it finishes a [[link]], indents a
 * list item, or does nothing. Escape then Tab still leaves the editor (CodeMirror's
 * built-in tab-focus escape), so keyboard users are never trapped.
 */
const linkAndTabKeymap = Prec.highest(
  keymap.of([
    {
      key: 'Tab',
      run(view) {
        if (completionStatus(view.state) === 'active') return acceptCompletion(view);
        if (closeOpenLink(view)) return true;
        if (LIST_LINE.test(view.state.doc.lineAt(view.state.selection.main.head).text)) return indentMore(view);
        return true;
      },
      shift(view) {
        if (LIST_LINE.test(view.state.doc.lineAt(view.state.selection.main.head).text)) return indentLess(view);
        return true;
      }
    },
    {
      // With symbols hidden, Backspace at the start of a heading, list item or quote
      // removes that line format instead of one hidden character of it.
      key: 'Backspace',
      run(view) {
        const ctx = view.state.field(livePreviewContextField, false);
        const sel = view.state.selection.main;
        if (!ctx || ctx.showSource || !sel.empty) return false;
        const line = view.state.doc.lineAt(sel.head);
        const len = markerLength(line.text);
        if (len === 0 || sel.head !== line.from + len) return false;
        view.dispatch({ changes: { from: line.from, to: line.from + len, insert: '' } });
        return true;
      }
    },
    {
      key: 'Enter',
      run(view) {
        // With suggestions open, Enter picks one (handled by the autocomplete keymap).
        if (completionStatus(view.state) === 'active') return false;
        return closeOpenLink(view);
      }
    }
  ])
);

/** Wraps the selection in `open`/`close`, or unwraps it when it is already wrapped. */
function toggleWrap(view: EditorView, open: string, close = open) {
  const { from, to } = view.state.selection.main;
  const before = view.state.sliceDoc(from - open.length, from);
  const after = view.state.sliceDoc(to, to + close.length);
  if (before === open && after === close) {
    view.dispatch({
      changes: [
        { from: from - open.length, to: from, insert: '' },
        { from: to, to: to + close.length, insert: '' }
      ],
      selection: EditorSelection.range(from - open.length, to - open.length)
    });
  } else {
    view.dispatch({
      changes: [
        { from, insert: open },
        { from: to, insert: close }
      ],
      selection: EditorSelection.range(from + open.length, to + open.length)
    });
  }
  view.focus();
}

/** The lines the selection touches. */
function selectedLines(view: EditorView) {
  const { from, to } = view.state.selection.main;
  const { doc } = view.state;
  const first = doc.lineAt(from).number;
  return Array.from({ length: doc.lineAt(to).number - first + 1 }, (_, i) => doc.line(first + i));
}

/** Bold, italic, highlight or strikethrough for the selection, the word, or what is typed next. */
function applyFormat(view: EditorView, format: InlineFormat): boolean {
  const { from, to } = view.state.selection.main;
  const edit = toggleFormat(selectedLines(view), from, to, format);
  if (edit) view.dispatch({ changes: edit.changes, selection: EditorSelection.range(edit.anchor, edit.head), scrollIntoView: true });
  view.focus();
  return true;
}

/** Sets the block format of every selected line; applying the same format again clears it. */
function setLineType(view: EditorView, type: LineType) {
  const lines = selectedLines(view);
  const target = type !== 'paragraph' && lines.every((l) => lineTypeOf(l.text) === type) ? 'paragraph' : type;
  const changes = lines.map((l) => ({ from: l.from, to: l.to, insert: withLineType(l.text, target) }));
  const lastLine = lines[lines.length - 1];
  const lastText = withLineType(lastLine.text, target);
  const shift = changes.slice(0, -1).reduce((sum, c, i) => sum + c.insert.length - lines[i].text.length, 0);
  view.dispatch({ changes, selection: { anchor: lastLine.from + shift + lastText.length } });
  view.focus();
}

/** Adds line breaks so `text` inserted between `from` and `to` starts and ends on its own line. */
function onOwnLines(view: EditorView, from: number, to: number, text: string): string {
  const line = view.state.doc.lineAt(from);
  const endLine = view.state.doc.lineAt(to);
  const before = view.state.sliceDoc(line.from, from).trim() ? '\n' : '';
  const after = view.state.sliceDoc(to, endLine.to).trim() ? '\n' : '';
  return `${before}${text}${after}`;
}

/** "image-20261130-140522.png" for pasted images that have no useful name. */
function imageFileName(file: File): string {
  const ext = (file.type.split('/')[1] || 'png').replace('jpeg', 'jpg').replace('svg+xml', 'svg');
  if (file.name && !/^image\.\w+$/i.test(file.name)) return file.name;
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `image-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.${ext}`;
}

/** Whether pasted HTML carries formatting worth converting (not just plain text). */
const FORMATTED_HTML = /<(b|strong|i|em|h[1-6]|ul|ol|li|blockquote|s|del|strike|hr|table)[\s>]|font-weight:\s*(bold|[6-9]00)|font-style:\s*italic/i;

export const CodeMirrorEditor = forwardRef<CodeMirrorEditorHandle, CodeMirrorEditorProps>(
  function CodeMirrorEditor(
    {
      noteId,
      body,
      vaultIndex,
      preview,
      placeholderText,
      autoFocusIfEmpty = false,
      scrollTarget,
      saveImage,
      onChange,
      onOpenWikiLink,
      onHoverWikiLink,
      onLinkContextMenu,
      onNameNote,
      onChooseHeading,
      onSelectionText,
      bar
    },
    ref
  ) {
    const { locale, t } = useLanguage();
    const localized = useRef(new Compartment());
    const containerRef = useRef<HTMLDivElement | null>(null);
    const viewRef = useRef<EditorView | null>(null);
    const lineButtonRef = useRef<HTMLButtonElement | null>(null);
    const [toolbar, setToolbar] = useState<{ x: number; y: number } | null>(null);
    const linkButtonRef = useRef<HTMLButtonElement | null>(null);
    /** Selected text whose link choices are open. */
    const [linkChoice, setLinkChoice] = useState<{ from: number; to: number; label: string; x: number; y: number } | null>(null);
    const [lineHandle, setLineHandle] = useState<{ top: number; type: LineType } | null>(null);
    const [lineMenuOpen, setLineMenuOpen] = useState(false);
    // Where the line button last was, so it stays put while its menu has focus.
    const lineTopRef = useRef(0);
    if (lineHandle) lineTopRef.current = lineHandle.top;

    const latestRefs = useRef({ vaultIndex, preview, saveImage, onChange, onOpenWikiLink, onHoverWikiLink, onLinkContextMenu, onNameNote, onSelectionText, bar });
    latestRefs.current = { vaultIndex, preview, saveImage, onChange, onOpenWikiLink, onHoverWikiLink, onLinkContextMenu, onNameNote, onSelectionText, bar };
    const insertImagesRef = useRef<((view: EditorView, files: File[], pos: number) => Promise<void>) | null>(null);

    useImperativeHandle(ref, () => ({
      scrollToLine(lineNumber: number) {
        const view = viewRef.current;
        if (!view) return;
        const clamped = Math.max(1, Math.min(lineNumber, view.state.doc.lines));
        const line = view.state.doc.line(clamped);
        view.dispatch({
          selection: { anchor: line.from },
          effects: EditorView.scrollIntoView(line.from, { y: 'center' })
        });
        view.focus();
      },
      revealRange(from: number, to: number) {
        const view = viewRef.current;
        if (!view) return;
        const max = view.state.doc.length;
        view.dispatch({
          selection: EditorSelection.range(Math.min(from, max), Math.min(to, max)),
          effects: EditorView.scrollIntoView(Math.min(from, max), { y: 'center' })
        });
        view.focus();
      },
      insertAtCursor(text: string) {
        const view = viewRef.current;
        if (!view) return;
        const sel = view.state.selection.main;
        view.dispatch({
          changes: { from: sel.from, to: sel.to, insert: text },
          selection: { anchor: sel.from + text.length }
        });
        view.focus();
      },
      focus() {
        viewRef.current?.focus();
      }
    }));

    /** Tells the editing toolbar what is under the cursor. */
    const publishBar = useCallback((view: EditorView) => {
      const port = latestRefs.current.bar;
      if (!port) return;
      const { from, to, head } = view.state.selection.main;
      const lines = selectedLines(view);
      const has = (format: InlineFormat) => hasFormat(lines, from, to, format);
      const text = from === to ? '' : view.state.doc.toString();
      const link =
        from === to || linkableRange(text, from, to)
          ? 'link'
          : !latestRefs.current.preview.showSource && unlinkEdit(text, from, to)
            ? 'unlink'
            : null;
      port.publish({
        kind: 'note',
        canUndo: undoDepth(view.state) > 0,
        canRedo: redoDepth(view.state) > 0,
        line: lineTypeOf(view.state.doc.lineAt(head).text),
        bold: has('bold'),
        italic: has('italic'),
        highlight: has('highlight'),
        strike: has('strike'),
        link
      });
    }, []);

    // Selection toolbar, line-format button and selection counts follow the cursor.
    const followSelection = useCallback((view: EditorView) => {
      const sel = view.state.selection.main;
      const host = containerRef.current?.getBoundingClientRect();
      latestRefs.current.onSelectionText?.(sel.empty ? null : view.state.sliceDoc(sel.from, sel.to));
      if (!host) return;

      const line = view.state.doc.lineAt(sel.head);
      const lineCoords = view.hasFocus ? view.coordsAtPos(line.from) : null;
      setLineHandle(lineCoords ? { top: lineCoords.top - host.top, type: lineTypeOf(line.text) } : null);

      if (sel.empty || !view.hasFocus) {
        setToolbar(null);
        return;
      }
      const start = view.coordsAtPos(sel.from);
      const end = view.coordsAtPos(sel.to);
      if (!start || !end) {
        setToolbar(null);
        return;
      }
      const x = (Math.min(start.left, end.left) + Math.max(start.right, end.right)) / 2 - host.left;
      setToolbar({ x, y: Math.min(start.top, end.top) - host.top });
    }, []);

    useEffect(() => {
      if (!containerRef.current) return;

      /** Saves image files and inserts ![](path) for each at `pos`. */
      const insertImages = async (view: EditorView, files: File[], pos: number) => {
        const save = latestRefs.current.saveImage;
        if (!save) return;
        const paths: string[] = [];
        for (const file of files) {
          const named = new File([file], imageFileName(file), { type: file.type });
          const rel = await save(named);
          if (rel) paths.push(`![](${encodeURI(rel)})`);
        }
        if (paths.length === 0) return;
        const insert = onOwnLines(view, pos, pos, paths.join('\n'));
        view.dispatch({ changes: { from: pos, insert }, selection: { anchor: pos + insert.length } });
      };

      insertImagesRef.current = insertImages;

      const linkMouse = linkMouseEvents(() => latestRefs.current);
      const domEvents = EditorView.domEventHandlers({
        paste(event, view) {
          const data = event.clipboardData;
          if (!data) return false;
          const images = Array.from(data.files).filter((f) => f.type.startsWith('image/'));
          if (images.length > 0 && latestRefs.current.saveImage) {
            event.preventDefault();
            const sel = view.state.selection.main;
            view.dispatch({ changes: { from: sel.from, to: sel.to, insert: '' } });
            void insertImages(view, images, sel.from);
            return true;
          }
          // Formatted text (Docs, Word, web) keeps its headings, emphasis and lists as Markdown.
          const html = data.getData('text/html');
          if (html && FORMATTED_HTML.test(html)) {
            const md = htmlToMarkdown(html);
            if (md) {
              event.preventDefault();
              const sel = view.state.selection.main;
              // Several blocks go on lines of their own; a phrase stays inline.
              const isBlock = md.includes('\n') || /^(#{1,6}\s|[-*+]\s|\d+\.\s|>)/.test(md);
              const insert = isBlock ? onOwnLines(view, sel.from, sel.to, md) : md;
              view.dispatch({
                changes: { from: sel.from, to: sel.to, insert },
                selection: { anchor: sel.from + insert.length },
                scrollIntoView: true
              });
              return true;
            }
          }
          return false;
        },
        drop(event, view) {
          const files = Array.from(event.dataTransfer?.files ?? []).filter((f) => f.type.startsWith('image/'));
          if (files.length === 0 || !latestRefs.current.saveImage) return false;
          event.preventDefault();
          const pos = view.posAtCoords({ x: event.clientX, y: event.clientY }) ?? view.state.selection.main.head;
          void insertImages(view, files, pos);
          return true;
        }
      });

      const lineKey = (type: LineType) => (view: EditorView) => {
        setLineType(view, type);
        return true;
      };
      const appKeymap = keymap.of([
        {
          // Ctrl+Enter opens the [[link]] under the cursor in a new tab.
          key: 'Mod-Enter',
          run(view) {
            const link = linkAt(view, view.state.selection.main.head);
            if (!link) return false;
            latestRefs.current.onOpenWikiLink(link.target, 'tab', link.heading);
            return true;
          }
        },
        {
          key: 'Mod-b',
          run: (view) => applyFormat(view, 'bold')
        },
        {
          key: 'Mod-i',
          run: (view) => applyFormat(view, 'italic')
        },
        {
          key: 'Mod-Shift-x',
          run: (view) => applyFormat(view, 'strike')
        },
        { key: 'Mod-Alt-0', run: lineKey('paragraph') },
        { key: 'Mod-Alt-1', run: lineKey('h1') },
        { key: 'Mod-Alt-2', run: lineKey('h2') },
        { key: 'Mod-Alt-3', run: lineKey('h3') },
        { key: 'Mod-Shift-7', run: lineKey('numbered') },
        { key: 'Mod-Shift-8', run: lineKey('bullet') },
        { key: 'Mod-Shift-9', run: lineKey('task') }
      ]);

      const saved = viewStateByNote.get(noteId);
      const docLength = body.length;
      const state = EditorState.create({
        doc: body,
        selection: saved
          ? EditorSelection.range(Math.min(saved.anchor, docLength), Math.min(saved.head, docLength))
          : undefined,
        extensions: [
          history(),
          linkAndTabKeymap,
          appKeymap,
          keymap.of([...defaultKeymap, ...historyKeymap]),
          markdown(),
          EditorView.lineWrapping,
          localized.current.of([]),
          createAutoPairExtension((label) => knownLink(latestRefs.current.vaultIndex, label)),
          livePreviewContextField,
          livePreviewPlugin,
          skipHiddenLineMarkers,
          linkMouse.extension,
          domEvents,
          EditorView.updateListener.of((update) => {
            if (update.docChanged) latestRefs.current.onChange(update.state.doc.toString());
            if (update.docChanged || update.selectionSet) publishBar(update.view);
            if (update.selectionSet || update.focusChanged || update.docChanged || update.geometryChanged) {
              followSelection(update.view);
            }
          })
        ]
      });

      const view = new EditorView({ state, parent: containerRef.current });
      view.dispatch({
        effects: updateLivePreviewContext.of({
          vaultIndex: latestRefs.current.vaultIndex,
          ...latestRefs.current.preview
        })
      });

      viewRef.current = view;
      publishBar(view);
      // The note pane (not CodeMirror) is the scroll container.
      const scroller = () => view.dom.closest<HTMLElement>('.nw-sheet-pane');
      if (saved) {
        requestAnimationFrame(() => {
          const el = scroller();
          if (el) el.scrollTop = saved.scrollTop;
        });
      }
      if (autoFocusIfEmpty && !body.trim()) view.focus();

      return () => {
        linkMouse.dispose();
        const sel = view.state.selection.main;
        viewStateByNote.set(noteId, { anchor: sel.anchor, head: sel.head, scrollTop: scroller()?.scrollTop ?? 0 });
        view.destroy();
        viewRef.current = null;
        setToolbar(null);
        setLineHandle(null);
        latestRefs.current.onSelectionText?.(null);
        latestRefs.current.bar?.publish(null);
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [noteId]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      closeCompletion(view);
      view.dispatch({
        effects: localized.current.reconfigure([
          EditorState.phrases.of({ Completions: t('editor.completions') }),
          EditorView.contentAttributes.of({ 'aria-label': t('editor.label') }),
          placeholder(placeholderText ?? t('editor.placeholder')),
          createWikiAndSlashAutocomplete({
            getVaultIndex: () => latestRefs.current.vaultIndex,
            onNameNote: (name, done) => latestRefs.current.onNameNote?.(name, done)
          }, locale, t)
        ])
      });
    }, [noteId, locale, t, placeholderText]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      const currentDoc = view.state.doc.toString();
      if (currentDoc !== body) {
        const cursor = Math.min(view.state.selection.main.head, body.length);
        view.dispatch({
          changes: { from: 0, to: currentDoc.length, insert: body },
          selection: { anchor: cursor }
        });
      }
    }, [body]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({ effects: updateLivePreviewContext.of({ vaultIndex, ...preview }) });
    }, [vaultIndex, preview]);

    // Scroll to a requested line or heading (from a backlink or a [[Note#Heading]] link).
    useEffect(() => {
      const view = viewRef.current;
      if (!view || !scrollTarget) return;
      let lineNumber = scrollTarget.line;
      if (scrollTarget.heading) {
        const wanted = scrollTarget.heading.trim().toLowerCase();
        for (let i = 1; i <= view.state.doc.lines; i++) {
          const m = view.state.doc.line(i).text.match(/^#{1,6}\s+(.+)$/);
          if (m && m[1].trim().toLowerCase() === wanted) {
            lineNumber = i;
            break;
          }
        }
      }
      if (!lineNumber) return;
      const line = view.state.doc.line(Math.max(1, Math.min(lineNumber, view.state.doc.lines)));
      view.dispatch({
        selection: { anchor: line.to },
        effects: EditorView.scrollIntoView(line.from, { y: 'center' })
      });
      view.focus();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [scrollTarget?.seq, noteId]);

    const run = (action: (view: EditorView) => void) => (event: React.MouseEvent) => {
      event.preventDefault();
      const view = viewRef.current;
      if (view) action(view);
    };

    /** The link button: undo a link around the selection, or show what it can link to. */
    const openLinkChoice = (view: EditorView, at?: { x: number; y: number }) => {
      const { from, to } = view.state.selection.main;
      if (view.state.sliceDoc(from - 2, from) === '[[' && view.state.sliceDoc(to, to + 2) === ']]') {
        toggleWrap(view, '[[', ']]');
        return;
      }
      const range = linkableRange(view.state.doc.toString(), from, to);
      const button = linkButtonRef.current?.getBoundingClientRect();
      const place = at ?? (button && { x: button.left, y: button.bottom });
      if (range && place) setLinkChoice({ ...range, ...place });
    };

    const applyLinkChoice = (choice: { from: number; to: number; label: string }, linkText: string) => {
      const view = viewRef.current;
      if (!view || view.state.sliceDoc(choice.from, choice.to) !== choice.label) return;
      const edit = wrapSelectionEdit(view.state.doc.toString(), choice.from, choice.to, linkText);
      if (!edit) return;
      view.dispatch({ changes: { from: edit.from, to: edit.to, insert: edit.insert }, selection: { anchor: edit.cursor } });
      view.focus();
    };

    const canLink = () => {
      const view = viewRef.current;
      const sel = view?.state.selection.main;
      return Boolean(view && sel && linkableRange(view.state.doc.toString(), sel.from, sel.to));
    };

    /** Links in the selection, turned back into plain words; null when there are none. */
    const unlinkSelection = () => {
      const view = viewRef.current;
      const sel = view?.state.selection.main;
      return view && sel && !preview.showSource ? unlinkEdit(view.state.doc.toString(), sel.from, sel.to) : null;
    };

    const removeLinks = (view: EditorView) => {
      const edit = unlinkSelection();
      if (!edit) return;
      view.dispatch({
        changes: { from: edit.from, to: edit.to, insert: edit.insert },
        selection: EditorSelection.range(edit.from, edit.cursor)
      });
      view.focus();
    };

    /** Buttons of the editing toolbar. */
    const runBarCommand = (command: BarCommand) => {
      const view = viewRef.current;
      if (!view) return;
      const { from, to, head } = view.state.selection.main;
      const insert = (text: string) =>
        view.dispatch({ changes: { from: head, insert: text }, selection: { anchor: head + text.length }, scrollIntoView: true });
      const { dateText, timeText } = dateTexts(locale);
      switch (command.type) {
        case 'undo':
          undo(view);
          break;
        case 'redo':
          redo(view);
          break;
        case 'format':
          applyFormat(view, command.format);
          break;
        case 'line':
          setLineType(view, command.line);
          break;
        case 'date':
          insert(dateText());
          break;
        case 'time':
          insert(timeText());
          break;
        case 'dateTime':
          insert(`${dateText()}, ${timeText()}`);
          break;
        case 'divider':
          insertDivider(view, head, head);
          break;
        case 'images':
          void insertImagesRef.current?.(view, command.files, head);
          break;
        case 'link':
          if (from === to) {
            view.dispatch({ changes: { from, insert: '[[]]' }, selection: { anchor: from + 2 } });
            setTimeout(() => startCompletion(view), 0);
          } else if (canLink()) {
            openLinkChoice(view, command);
            return;
          } else removeLinks(view);
          break;
      }
      view.focus();
    };
    const runBarRef = useRef(runBarCommand);
    runBarRef.current = runBarCommand;
    useEffect(() => bar?.handle((command) => runBarRef.current(command)), [bar]);

    const lineLabel = (type: LineType) => t(`line.${type}`);

    return (
      <div className="cm-editor-wrap">
        <div className="cm-editor-host" ref={containerRef} />

        {(lineHandle || lineMenuOpen) && (
          <button
            ref={lineButtonRef}
            type="button"
            className={`nw-line-handle ${lineMenuOpen ? 'is-open' : ''}`}
            style={{ top: lineHandle?.top ?? lineTopRef.current }}
            aria-label={t('line.menu', { type: lineLabel(lineHandle?.type ?? 'paragraph') })}
            title={t('line.menu', { type: lineLabel(lineHandle?.type ?? 'paragraph') })}
            aria-haspopup="menu"
            aria-expanded={lineMenuOpen}
            onMouseDown={(e) => {
              // Keep the cursor (and the line it is on) in the editor.
              e.preventDefault();
              setLineMenuOpen((open) => !open);
            }}
          >
            <GripVertical size={14} />
          </button>
        )}
        {lineMenuOpen && (
          <MenuPanel
            label={t('line.menuTitle')}
            anchor={lineButtonRef.current}
            align="start"
            entries={LINE_TYPES.map((type) => ({
              id: type,
              label: lineLabel(type),
              hint: LINE_SHORTCUTS[type],
              icon: LINE_ICONS[type],
              onSelect: () => {
                const view = viewRef.current;
                if (view) setLineType(view, type);
              }
            }))}
            onClose={() => {
              setLineMenuOpen(false);
              viewRef.current?.focus();
            }}
          />
        )}

        {toolbar && (
          <div
            className="nw-selection-toolbar"
            role="toolbar"
            aria-label={t('format.toolbar')}
            style={{ left: toolbar.x, top: toolbar.y }}
            onMouseDown={(e) => e.preventDefault()}
          >
            <button type="button" title={t('format.bold')} aria-label={t('format.bold')} onMouseDown={run((v) => applyFormat(v, 'bold'))}>
              <Bold size={14} />
            </button>
            <button type="button" title={t('format.italic')} aria-label={t('format.italic')} onMouseDown={run((v) => applyFormat(v, 'italic'))}>
              <Italic size={14} />
            </button>
            <button type="button" title={t('format.highlight')} aria-label={t('format.highlight')} onMouseDown={run((v) => applyFormat(v, 'highlight'))}>
              <Highlighter size={14} />
            </button>
            {canLink() && (
              <button
                ref={linkButtonRef}
                type="button"
                title={t('format.link')}
                aria-label={t('format.link')}
                aria-haspopup="menu"
                onMouseDown={run((v) => openLinkChoice(v))}
              >
                <Link2 size={14} />
              </button>
            )}
            {unlinkSelection() && (
              <button
                type="button"
                title={t('links.unlink')}
                aria-label={t('links.unlink')}
                onMouseDown={run(removeLinks)}
              >
                <Link2Off size={14} />
              </button>
            )}
          </div>
        )}
        {linkChoice && (
          <MenuPanel
            label={t('format.link')}
            anchor={linkChoice}
            entries={selectionLinkEntries({
              vaultIndex,
              label: linkChoice.label,
              t,
              onLink: (linkText) => applyLinkChoice(linkChoice, linkText),
              onChooseHeading:
                onChooseHeading &&
                (() =>
                  onChooseHeading((target) => {
                    if (target) applyLinkChoice(linkChoice, `${target}|${linkChoice.label}`);
                    viewRef.current?.focus();
                  })),
              onChooseNote: () =>
                onNameNote?.(linkChoice.label, (linkText) => {
                  if (linkText) applyLinkChoice(linkChoice, linkText);
                  viewRef.current?.focus();
                })
            })}
            onClose={() => {
              setLinkChoice(null);
              viewRef.current?.focus();
            }}
          />
        )}
      </div>
    );
  }
);
