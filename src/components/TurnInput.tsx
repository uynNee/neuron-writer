import { forwardRef, useImperativeHandle, useLayoutEffect, useRef } from 'react';
import { standardKeymap } from '@codemirror/commands';
import { Annotation, Compartment, EditorState, Prec } from '@codemirror/state';
import { EditorView, keymap, placeholder as placeholderText } from '@codemirror/view';
import { linkPills, refreshLinkPills, renderLinkPills } from '../editor/livePreviewExtension';
import type { LivePreviewContextData } from '../editor/livePreviewExtension';
import { linkMouseEvents } from '../editor/linkEvents';
import type { LinkHandlers } from '../editor/linkEvents';

/** What the conversation needs from a line, shaped like the text field it replaces. */
export interface TurnInputHandle {
  readonly value: string;
  readonly selectionStart: number;
  readonly selectionEnd: number;
  focus: () => void;
  setSelectionRange: (from: number, to: number) => void;
  /** Where text[from, to) starts, in window pixels (width on its first line). */
  rangeRect: (from: number, to: number) => { left: number; top: number; width: number };
}

interface TurnInputProps extends LinkHandlers {
  value: string;
  label: string;
  placeholder: string;
  /** Id of the open suggestion list, if any. */
  popupId?: string;
  preview: LivePreviewContextData;
  onChange: (value: string, caret: number) => void;
  /** Runs before the editor's own keys; preventDefault() keeps the key from it. */
  onKeyDown: (event: KeyboardEvent, input: TurnInputHandle) => void;
  onSelect: (input: TurnInputHandle) => void;
  onFocus: () => void;
  onBlur: () => void;
}

const fromOutside = Annotation.define<boolean>();

/**
 * One line of a conversation, with links shown as pills. It is plain text until the pointer
 * or the cursor reaches it, then a small editor, so long conversations open quickly.
 */
export const TurnInput = forwardRef<TurnInputHandle, TurnInputProps>(function TurnInput(props, ref) {
  const { value, label, placeholder, popupId, preview } = props;
  const latest = useRef(props);
  latest.current = props;
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const localized = useRef(new Compartment());
  const disposeRef = useRef<() => void>(() => undefined);

  const attributes = () => {
    const now = latest.current;
    return [
      placeholderText(now.placeholder),
      EditorView.contentAttributes.of({
        'aria-label': now.label,
        'aria-autocomplete': 'list',
        'aria-expanded': String(Boolean(now.popupId)),
        ...(now.popupId ? { 'aria-controls': now.popupId } : {})
      })
    ];
  };

  const handle = useRef<TurnInputHandle>({
    get value() {
      return viewRef.current?.state.doc.toString() ?? latest.current.value;
    },
    get selectionStart() {
      return viewRef.current?.state.selection.main.from ?? 0;
    },
    get selectionEnd() {
      return viewRef.current?.state.selection.main.to ?? 0;
    },
    focus() {
      activate().focus();
    },
    setSelectionRange(from, to) {
      const view = activate();
      const max = view.state.doc.length;
      view.dispatch({ selection: { anchor: Math.min(from, max), head: Math.min(to, max) }, scrollIntoView: true });
    },
    rangeRect(from, to) {
      const view = activate();
      const start = view.coordsAtPos(from, 1);
      const end = view.coordsAtPos(to, -1);
      if (!start) return { left: 0, top: 0, width: 0 };
      return { left: start.left, top: start.top, width: end && end.top === start.top ? end.right - start.left : 0 };
    }
  });

  /** Turns the plain text into an editor (once). */
  const activate = (): EditorView => {
    if (viewRef.current) return viewRef.current;
    const host = hostRef.current!;
    const mouse = linkMouseEvents(() => latest.current);
    disposeRef.current = mouse.dispose;
    host.replaceChildren();
    host.removeAttribute('tabindex');
    host.removeAttribute('role');
    host.removeAttribute('aria-label');
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: latest.current.value,
        extensions: [
          Prec.highest(
            EditorView.domEventHandlers({
              keydown(event) {
                latest.current.onKeyDown(event, handle.current);
                return event.defaultPrevented;
              },
              focus() {
                latest.current.onFocus();
                return false;
              },
              blur() {
                latest.current.onBlur();
                return false;
              }
            })
          ),
          keymap.of(standardKeymap),
          EditorView.lineWrapping,
          localized.current.of(attributes()),
          linkPills(() => latest.current.preview),
          mouse.extension,
          EditorView.updateListener.of((update) => {
            const outside = update.transactions.some((tr) => tr.annotation(fromOutside));
            if (update.docChanged && !outside) {
              latest.current.onChange(update.state.doc.toString(), update.state.selection.main.head);
            }
            if (update.selectionSet || update.docChanged) {
              // Positions can only be read once this update is finished.
              queueMicrotask(() => viewRef.current && latest.current.onSelect(handle.current));
            }
          })
        ]
      })
    });
    viewRef.current = view;
    return view;
  };

  useImperativeHandle(ref, () => handle.current, []);

  useLayoutEffect(
    () => () => {
      disposeRef.current();
      viewRef.current?.destroy();
      viewRef.current = null;
    },
    []
  );

  // The text changed from outside (undo, a cue taken out, a link added).
  useLayoutEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const doc = view.state.doc.toString();
    if (doc === value) return;
    let from = 0;
    while (from < doc.length && from < value.length && doc[from] === value[from]) from++;
    let end = 0;
    while (end < doc.length - from && end < value.length - from && doc[doc.length - 1 - end] === value[value.length - 1 - end]) end++;
    view.dispatch({
      changes: { from, to: doc.length - end, insert: value.slice(from, value.length - end) },
      annotations: fromOutside.of(true)
    });
  }, [value]);

  const hasLinks = value.includes('[[');
  useLayoutEffect(() => {
    if (viewRef.current) return;
    const host = hostRef.current!;
    const line = document.createElement('div');
    line.className = 'cm-line';
    if (value) line.append(renderLinkPills(value, latest.current.preview));
    else {
      const empty = document.createElement('span');
      empty.className = 'cm-placeholder';
      empty.textContent = placeholder;
      line.append(empty);
    }
    const content = document.createElement('div');
    content.className = 'cm-content';
    content.append(line);
    host.replaceChildren(content);
    // Only lines with links depend on the other notes.
  }, [value, placeholder, hasLinks ? preview : null]);

  useLayoutEffect(() => {
    if (hasLinks) viewRef.current?.dispatch({ effects: refreshLinkPills.of(null) });
  }, [hasLinks ? preview : null]);

  useLayoutEffect(() => {
    viewRef.current?.dispatch({ effects: localized.current.reconfigure(attributes()) });
  }, [label, placeholder, popupId]);

  return (
    <div
      ref={hostRef}
      className="nw-turn-input"
      // Until it is an editor, the line can be reached with Tab like one. React leaves these
      // alone afterwards because their values do not change.
      tabIndex={0}
      role="textbox"
      aria-label={label}
      onPointerEnter={() => void activate()}
      onFocus={(e) => {
        if (e.target === hostRef.current) handle.current.focus();
      }}
      onMouseDown={(e) => {
        if (viewRef.current?.dom.contains(e.target as Node)) return;
        e.preventDefault();
        const view = activate();
        view.focus();
        const at = view.posAtCoords({ x: e.clientX, y: e.clientY });
        if (at !== null) view.dispatch({ selection: { anchor: at } });
      }}
    />
  );
});
