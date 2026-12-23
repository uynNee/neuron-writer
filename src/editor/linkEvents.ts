import type { Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { extractWikiLinks } from '../core/vaultIndexer';
import type { HoverLinkInfo, LinkOpenMode, LinkRewrite } from './CodeMirrorEditor';

export interface LinkHandlers {
  onOpenWikiLink: (target: string, mode: LinkOpenMode, heading?: string) => void;
  onHoverWikiLink?: (info: HoverLinkInfo | null) => void;
  onLinkContextMenu?: (target: string, x: number, y: number, rewrite: LinkRewrite) => void;
}

const linkElement = (event: Event) => {
  const el = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-link-target]');
  return el?.dataset.linkTarget ? { el, target: el.dataset.linkTarget } : null;
};

/** Mouse actions on link pills, the same in notes and in Dialogue lines: open, preview, menu. */
export function linkMouseEvents(handlers: () => LinkHandlers): { extension: Extension; dispose: () => void } {
  let hoverTimer = 0;
  const dispose = () => window.clearTimeout(hoverTimer);
  const extension = EditorView.domEventHandlers({
    mousedown(event) {
      // The right button opens the link menu; it must not open (or create) the note.
      if (event.button !== 0) return false;
      const link = linkElement(event);
      if (!link) return false;
      // A link opens its note in a new tab (Shift: beside this note). Renaming the
      // linked note happens in that tab; links everywhere follow the new title.
      event.preventDefault();
      dispose();
      handlers().onHoverWikiLink?.(null);
      handlers().onOpenWikiLink(link.target, event.shiftKey ? 'split' : 'tab', link.el.dataset.linkHeading);
      return true;
    },
    contextmenu(event, view) {
      const link = linkElement(event);
      const { onLinkContextMenu, onHoverWikiLink } = handlers();
      if (!link || !onLinkContextMenu) return false;
      event.preventDefault();
      dispose();
      onHoverWikiLink?.(null);
      const at = view.posAtDOM(link.el);
      const line = view.state.doc.lineAt(at);
      const found = extractWikiLinks(line.text).find((l) => at >= line.from + l.from && at <= line.from + l.to);
      onLinkContextMenu(link.target, event.clientX, event.clientY, (next) => {
        if (!found) return;
        const from = line.from + found.from;
        const to = from + found.raw.length;
        // Only when the link is still where it was clicked.
        if (view.state.sliceDoc(from, to) !== found.raw) return;
        view.dispatch({ changes: { from, to, insert: next(found.raw) } });
        view.focus();
      });
      return true;
    },
    mouseover(event) {
      const link = linkElement(event);
      if (!link || !handlers().onHoverWikiLink) return false;
      const rect = link.el.getBoundingClientRect();
      dispose();
      hoverTimer = window.setTimeout(() => {
        handlers().onHoverWikiLink?.({ target: link.target, x: rect.left, y: rect.bottom + 8 });
      }, 280);
      return false;
    },
    mouseout(event) {
      if (linkElement(event)) dispose();
      return false;
    }
  });
  return { extension, dispose };
}
