import { useMemo, useState } from 'react';
import { BookOpen, FileText, MessageCircle, MessageSquarePlus, MoreHorizontal, Pin, Plus, Search } from 'lucide-react';
import type { NoteFile, WritingFlow } from '../types/vault';
import { plainText } from '../core/textStats';
import { sortNotes } from '../core/noteList';
import { useLanguage } from '../i18n/LanguageProvider';
import { MenuButton, MenuPanel } from './ui/Menu';
import type { MenuEntry } from './ui/Menu';
import type { OpenMode } from './Sidebar';

interface HomeViewProps {
  notes: NoteFile[];
  onOpenNote: (noteId: string, mode: OpenMode) => void;
  onCreate: (flow: WritingFlow) => void;
  onSearch: () => void;
  onOpenExamples: () => void;
  /** The same note actions as the note list (open, pin, rename, delete…). */
  noteMenu: (note: NoteFile) => MenuEntry[];
}

/** "5 phút trước", "hôm qua", "3 ngày trước" — relative to now. */
export function formatRelativeTime(timestamp: number, locale: string, now = Date.now()): string {
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  const seconds = Math.round((timestamp - now) / 1000);
  const abs = Math.abs(seconds);
  if (abs < 60) return rtf.format(0, 'second');
  if (abs < 3600) return rtf.format(Math.round(seconds / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(seconds / 3600), 'hour');
  if (abs < 86400 * 30) return rtf.format(Math.round(seconds / 86400), 'day');
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'numeric', year: 'numeric' }).format(timestamp);
}

/** Start page: find a note, create one, or continue where you left off. */
export function HomeView({ notes, onOpenNote, onCreate, onSearch, onOpenExamples, noteMenu }: HomeViewProps) {
  const { t, locale } = useLanguage();
  // Pinned notes first, then the most recently edited.
  const recent = useMemo(() => sortNotes(notes, 'recent', locale).slice(0, 8), [notes, locale]);
  const [contextMenu, setContextMenu] = useState<{ note: NoteFile; x: number; y: number } | null>(null);

  return (
    <div className="nw-home">
      <div className="nw-home-inner">
        <h1 className="nw-home-title">{t('home.title')}</h1>

        <button type="button" className="nw-home-search" onClick={onSearch}>
          <Search size={16} aria-hidden="true" />
          <span>{t('search.placeholder')}</span>
          <kbd className="nw-kbd">Ctrl+K</kbd>
        </button>

        <div className="nw-home-actions">
          <button type="button" className="nw-btn-primary" onClick={() => onCreate('context')}>
            <Plus size={14} aria-hidden="true" /> {t('create.context')}
          </button>
          <button type="button" className="nw-btn-ghost" onClick={() => onCreate('dialogue')}>
            <MessageSquarePlus size={14} aria-hidden="true" /> {t('create.dialogue')}
          </button>
          <button type="button" className="nw-btn-ghost" onClick={onOpenExamples} title={t('onboarding.guideHelp')}>
            <BookOpen size={14} aria-hidden="true" /> {t('home.examples')}
          </button>
        </div>

        <section className="nw-home-section" aria-labelledby="home-recent">
          <h2 id="home-recent">{t('home.recent')}</h2>
          {recent.length === 0 ? (
            <p className="nw-home-empty">{t('home.empty')}</p>
          ) : (
            <ul className="nw-home-list">
              {recent.map((note) => {
                const firstLine = plainText(note.body)
                  .split('\n')
                  .map((l) => l.trim())
                  .find(Boolean);
                return (
                  <li
                    key={note.id}
                    className="nw-home-row"
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setContextMenu({ note, x: e.clientX, y: e.clientY });
                    }}
                  >
                    <button
                      type="button"
                      className="nw-home-note"
                      onClick={(e) =>
                        onOpenNote(note.id, e.shiftKey ? 'split' : e.ctrlKey || e.metaKey ? 'tab' : 'current')
                      }
                      onAuxClick={(e) => {
                        if (e.button === 1) {
                          e.preventDefault();
                          onOpenNote(note.id, 'tab');
                        }
                      }}
                    >
                      <span className="nw-home-note-icon" aria-hidden="true">
                        {note.frontmatter.flow === 'dialogue' ? <MessageCircle size={15} /> : <FileText size={15} />}
                      </span>
                      <span className="nw-home-note-text">
                        <span className="nw-home-note-title">
                          {note.frontmatter.pinned && <Pin size={12} aria-label={t('note.pinned')} />}
                          {note.title}
                        </span>
                        {firstLine && <span className="nw-home-note-snippet">{firstLine}</span>}
                      </span>
                      <time className="nw-home-note-time" dateTime={new Date(note.updatedAt).toISOString()}>
                        {formatRelativeTime(note.updatedAt, locale)}
                      </time>
                    </button>
                    <MenuButton
                      className="nw-note-row-more nw-home-more"
                      label={t('note.menu', { title: note.title })}
                      entries={noteMenu(note)}
                    >
                      <MoreHorizontal size={15} />
                    </MenuButton>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {contextMenu && (
          <MenuPanel
            entries={noteMenu(contextMenu.note)}
            anchor={{ x: contextMenu.x, y: contextMenu.y }}
            label={t('note.menu', { title: contextMenu.note.title })}
            onClose={() => setContextMenu(null)}
          />
        )}

      </div>
    </div>
  );
}
