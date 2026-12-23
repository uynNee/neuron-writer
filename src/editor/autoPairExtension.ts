import { EditorSelection, Extension } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { startCompletion } from '@codemirror/autocomplete';
import { bracketSelectionEdit } from './wikiLinkClose';

const SIMPLE_PAIRS: Record<string, string> = {
  '[': ']',
  '(': ')',
  '"': '"',
  '*': '*',
  '=': '='
};

/** `resolveLink` names the note that selected text surely means, for "[[" typed over a selection. */
export function createAutoPairExtension(resolveLink?: (label: string) => string | undefined): Extension {
  const inputHandler = EditorView.inputHandler.of((view, from, to, text) => {
    // Never interfere while an input method (Unikey, EVKey, Windows Vietnamese keyboard)
    // is composing a character: the text is not final yet.
    if (view.composing || view.compositionStarted) return false;

    // Handle selection wrapping for [, (, ", *, =
    if (from !== to && SIMPLE_PAIRS[text]) {
      const closing = SIMPLE_PAIRS[text];
      const selected = view.state.sliceDoc(from, to);

      // "[" twice over selected text: [text], then the finished link [[text]].
      const link = text === '[' ? bracketSelectionEdit(view.state.doc.toString(), from, to, resolveLink) : null;
      if (link) {
        view.dispatch({
          changes: { from: link.from, to: link.to, insert: link.insert },
          selection: link.select ? EditorSelection.range(link.select.from, link.select.to) : EditorSelection.cursor(link.cursor)
        });
        return true;
      }

      view.dispatch({
        changes: { from, to, insert: `${text}${selected}${closing}` },
        selection: EditorSelection.range(from + 1, to + 1)
      });
      return true;
    }

    // Handle typing '[' when already inside '[]' -> becomes '[[]]' and triggers [[ autocomplete
    if (text === '[' && from === to) {
      const prevChar = from > 0 ? view.state.sliceDoc(from - 1, from) : '';
      const nextChar = from < view.state.doc.length ? view.state.sliceDoc(from, from + 1) : '';
      if (prevChar === '[' && nextChar === ']') {
        view.dispatch({
          changes: { from, to, insert: '[]' },
          selection: EditorSelection.cursor(from + 1)
        });
        setTimeout(() => startCompletion(view), 0);
        return true;
      }
      // First '[' -> insert '[]', but only where a closing bracket makes sense:
      // before a space, the end of the line or closing punctuation. Typing '[' right
      // before a word ("[chú thích") stays a plain bracket.
      // Second '[' right after a lone '[' (no auto-closed pair): complete to '[[]]'.
      if (prevChar === '[') {
        view.dispatch({
          changes: { from, to, insert: '[]]' },
          selection: EditorSelection.cursor(from + 1)
        });
        setTimeout(() => startCompletion(view), 0);
        return true;
      }
      if (!nextChar || /[\s)\],.;:!?]/.test(nextChar)) {
        view.dispatch({
          changes: { from, to, insert: '[]' },
          selection: EditorSelection.cursor(from + 1)
        });
        return true;
      }
      return false;
    }

    // Skip over closing bracket/quote if typing the exact closing char already ahead
    if (from === to && (text === ']' || text === ')' || text === '"')) {
      const nextChar = view.state.sliceDoc(from, from + 1);
      if (nextChar === text) {
        view.dispatch({
          selection: EditorSelection.cursor(from + 1)
        });
        return true;
      }
    }

    // Auto-pair '(' and '"' when next char is whitespace, end of line, or closing bracket
    if (from === to && (text === '(' || text === '"')) {
      const nextChar = view.state.sliceDoc(from, from + 1);
      if (!nextChar || /[\s)\],.;:!?]/.test(nextChar)) {
        const closing = SIMPLE_PAIRS[text];
        view.dispatch({
          changes: { from, to, insert: `${text}${closing}` },
          selection: EditorSelection.cursor(from + 1)
        });
        return true;
      }
    }

    // Auto-pair '**' and '==' when typing second char
    if (from === to && (text === '*' || text === '=')) {
      const prevChar = from > 0 ? view.state.sliceDoc(from - 1, from) : '';
      const nextChar = view.state.sliceDoc(from, from + 1);
      if (prevChar === text && (!nextChar || /[\s)\],.;:!?]/.test(nextChar))) {
        view.dispatch({
          changes: { from, to, insert: `${text}${text}${text}` },
          selection: EditorSelection.cursor(from + 1)
        });
        return true;
      }
    }

    return false;
  });

  // Backspace deletes both sides of empty pair [], [[]], (), ""
  const backspaceHandler = keymap.of([
    {
      key: 'Backspace',
      run(view) {
        const sel = view.state.selection.main;
        if (!sel.empty || sel.from === 0 || sel.from >= view.state.doc.length) {
          return false;
        }
        const before = view.state.sliceDoc(sel.from - 1, sel.from);
        const after = view.state.sliceDoc(sel.from, sel.from + 1);
        if (
          (before === '[' && after === ']') ||
          (before === '(' && after === ')') ||
          (before === '"' && after === '"')
        ) {
          view.dispatch({
            changes: { from: sel.from - 1, to: sel.from + 1, insert: '' },
            selection: EditorSelection.cursor(sel.from - 1)
          });
          return true;
        }
        return false;
      }
    }
  ]);

  return [inputHandler, backspaceHandler];
}
