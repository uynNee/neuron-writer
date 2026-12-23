import { useLanguage } from '../i18n/LanguageProvider';
import { useEffect, useMemo, useRef, useState } from 'react';
import { FilePlus2, FileText, MessageCircle, MessageSquarePlus, Search } from 'lucide-react';
import type { NoteFile, WritingFlow } from '../types/vault';
import { getTitleProblem } from '../core/vaultIndexer';
import { nameScore } from '../core/aliases';
import type { OpenMode } from './Sidebar';

interface QuickSwitcherProps {
  notes: NoteFile[];
  /** `split`: the chosen note opens beside the current one. */
  purpose?: 'open' | 'split';
  onOpen: (noteId: string, mode: OpenMode) => void;
  onCreateNote: (title: string, flow: WritingFlow, mode: OpenMode) => void;
  onClose: () => void;
}

interface Match {
  note: NoteFile;
  score: number;
  /** The other name that matched, when the title did not. */
  alias?: string;
  /** Text around the first match in the body, when the title itself does not match. */
  snippet?: { before: string; hit: string; after: string };
}

/** Finds `query` in the note text and returns a short excerpt around it. */
function bodySnippet(body: string, query: string): Match['snippet'] | undefined {
  const at = body.toLocaleLowerCase().indexOf(query);
  if (at < 0) return undefined;
  const clean = (s: string) => s.replace(/\s+/g, ' ');
  const start = Math.max(0, at - 36);
  const end = Math.min(body.length, at + query.length + 60);
  return {
    before: (start > 0 ? '…' : '') + clean(body.slice(start, at)),
    hit: body.slice(at, at + query.length),
    after: clean(body.slice(at + query.length, end)) + (end < body.length ? '…' : '')
  };
}

export function QuickSwitcher({ notes, purpose = 'open', onOpen, onCreateNote, onClose }: QuickSwitcherProps) {
  const { t } = useLanguage();
  const [query, setQuery] = useState('');
  const [selectedIdx, setSelectedIdx] = useState(0);
  const listRef = useRef<HTMLDivElement | null>(null);
  const defaultMode: OpenMode = purpose === 'split' ? 'split' : 'current';

  const matches = useMemo<Match[]>(() => {
    const q = query.trim().toLocaleLowerCase();
    if (!q) {
      return [...notes]
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 10)
        .map((note) => ({ note, score: 0 }));
    }
    const results: Match[] = [];
    for (const note of notes) {
      const titleScore = nameScore(q, note.title);
      if (titleScore > 0) {
        results.push({ note, score: 1000 + titleScore });
        continue;
      }
      const alias = (note.frontmatter.aliases ?? [])
        .map((a) => ({ name: a.name, score: nameScore(q, a.name) }))
        .sort((a, b) => b.score - a.score)[0];
      if (alias?.score > 0) {
        results.push({ note, score: 800 + alias.score, alias: alias.name });
        continue;
      }
      const snippet = bodySnippet(note.body, q);
      if (snippet) results.push({ note, score: 100, snippet });
    }
    return results
      .sort((a, b) => b.score - a.score || b.note.updatedAt - a.note.updatedAt)
      .slice(0, 12);
  }, [notes, query]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [query]);

  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${selectedIdx}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [selectedIdx]);

  const newTitle = query.trim();
  const createProblem = newTitle ? getTitleProblem(newTitle) : null;
  const exactExists = notes.some((n) => n.title.toLocaleLowerCase() === newTitle.toLocaleLowerCase());

  const choose = (note: NoteFile, mode: OpenMode) => {
    onOpen(note.id, mode);
    onClose();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIdx((i) => Math.min(i + 1, Math.max(0, matches.length - 1)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const mode: OpenMode = e.shiftKey ? 'split' : e.ctrlKey || e.metaKey ? 'tab' : defaultMode;
      if (matches[selectedIdx]) {
        choose(matches[selectedIdx].note, mode);
      } else if (newTitle && !createProblem) {
        onCreateNote(newTitle, 'context', mode);
        onClose();
      }
    }
  };

  const activeId = matches[selectedIdx] ? `qs-option-${selectedIdx}` : undefined;

  return (
    <div className="nw-modal-backdrop" onClick={onClose}>
      <div
        className="nw-modal nw-quick-switcher"
        role="dialog"
        aria-modal="true"
        aria-label={purpose === 'split' ? t('search.splitTitle') : t('search.title')}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="nw-qs-input-row">
          <Search size={16} aria-hidden="true" />
          <input
            autoFocus
            type="text"
            role="combobox"
            aria-expanded={matches.length > 0}
            aria-controls="qs-results"
            aria-activedescendant={activeId}
            placeholder={purpose === 'split' ? t('search.splitPlaceholder') : t('search.placeholder')}
            aria-label={t('search.placeholder')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
          />
          <kbd className="nw-kbd">Esc</kbd>
        </div>

        <div className="nw-qs-results" ref={listRef} id="qs-results" role="listbox">
          {!query.trim() && matches.length > 0 && <p className="nw-qs-section">{t('search.recent')}</p>}
          {query.trim() && matches.length === 0 && (
            <p className="nw-qs-empty" role="status">{t('search.empty')}</p>
          )}
          {matches.map(({ note, snippet, alias }, idx) => (
            <div
              key={note.id}
              id={`qs-option-${idx}`}
              data-index={idx}
              role="option"
              aria-selected={idx === selectedIdx}
              className={`nw-qs-item ${idx === selectedIdx ? 'is-selected' : ''}`}
              onMouseEnter={() => setSelectedIdx(idx)}
              onClick={(e) =>
                choose(note, e.shiftKey ? 'split' : e.ctrlKey || e.metaKey ? 'tab' : defaultMode)
              }
            >
              <span className="nw-qs-icon" aria-hidden="true">
                {note.frontmatter.flow === 'dialogue' ? <MessageCircle size={14} /> : <FileText size={14} />}
              </span>
              <span className="nw-qs-item-main">
                <span className="nw-qs-title">{note.title}</span>
                {alias && <span className="nw-qs-snippet">{t('search.alias', { name: alias })}</span>}
                {snippet && (
                  <span className="nw-qs-snippet">
                    {snippet.before}
                    <mark>{snippet.hit}</mark>
                    {snippet.after}
                  </span>
                )}
              </span>
            </div>
          ))}

          {createProblem && (
            <p className="nw-qs-empty nw-field-error" role="alert">
              {t(`title.error.${createProblem}`, { title: newTitle })}
            </p>
          )}

          {newTitle && !createProblem && !exactExists && (
            <div className="nw-qs-create-row" role="group" aria-labelledby="search-create-title">
              <p id="search-create-title" className="nw-qs-create-title">
                {t('search.create', { title: newTitle })}
              </p>
              <button
                type="button"
                className="nw-qs-create-btn"
                onClick={() => {
                  onCreateNote(newTitle, 'context', defaultMode);
                  onClose();
                }}
              >
                <FilePlus2 size={13} aria-hidden="true" /> {t('flow.context')}
              </button>
              <button
                type="button"
                className="nw-qs-create-btn"
                onClick={() => {
                  onCreateNote(newTitle, 'dialogue', defaultMode);
                  onClose();
                }}
              >
                <MessageSquarePlus size={13} aria-hidden="true" /> {t('flow.dialogue')}
              </button>
            </div>
          )}
        </div>

        <div className="nw-qs-footer" aria-hidden="true">
          <span><kbd>Enter</kbd> {purpose === 'split' ? t('search.keySplit') : t('search.keyOpen')}</span>
          <span><kbd>Ctrl+Enter</kbd> {t('search.keyTab')}</span>
          {purpose !== 'split' && <span><kbd>Shift+Enter</kbd> {t('search.keySplit')}</span>}
        </div>
      </div>
    </div>
  );
}
