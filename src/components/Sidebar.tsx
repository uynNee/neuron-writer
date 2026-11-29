import { useLanguage } from '../i18n/LanguageProvider';
import { useCallback, useMemo, useState } from 'react';
import {
  ChevronDown,
  Columns2,
  Compass,
  ExternalLink,
  FileText,
  FolderOpen,
  FolderSync,
  MessageCircle,
  MoreHorizontal,
  Network,
  PanelLeft,
  Pencil,
  Plus,
  Search,
  Settings,
  SquarePlus,
  Trash2,
  X
} from 'lucide-react';
import type { NoteFile, WritingFlow } from '../types/vault';
import { getTitleProblem } from '../core/vaultIndexer';
import type { TitleProblem } from '../core/vaultIndexer';
import { MenuButton, MenuPanel } from './ui/Menu';
import type { MenuEntry } from './ui/Menu';

/** How to open a note: in the current tab, a new tab, or beside the current note. */
export type OpenMode = 'current' | 'tab' | 'split';

interface SidebarProps {
  notes: NoteFile[];
  activeNoteId: string | null;
  vaultPath: string;
  /** Whether any note links to another; the map is only offered when there is something to show. */
  hasLinks: boolean;
  onOpenNote: (noteId: string, mode: OpenMode) => void;
  onCreateNote: (title: string, flow: WritingFlow) => void;
  onRenameNote: (noteId: string) => void;
  onDeleteNote: (note: NoteFile) => void;
  onOpenQuickSwitcher: () => void;
  onOpenGraph: () => void;
  onOpenSettings: (section?: 'folder') => void;
  onOpenGuide: () => void;
  onCollapse: () => void;
  isDesktop: boolean;
  /** Opens the folder picker; problems are reported by the app. */
  onChangeFolder: () => void;
  onOpenFolder: () => void;
  width: number;
}

export function Sidebar({
  notes,
  activeNoteId,
  vaultPath,
  hasLinks,
  onOpenNote,
  onCreateNote,
  onRenameNote,
  onDeleteNote,
  onOpenQuickSwitcher,
  onOpenGraph,
  onOpenSettings,
  onOpenGuide,
  onCollapse,
  isDesktop,
  onChangeFolder,
  onOpenFolder,
  width
}: SidebarProps) {
  const { t } = useLanguage();
  const [filter, setFilter] = useState('');
  const [creatingFlow, setCreatingFlow] = useState<WritingFlow | null>(null);
  const [newTitle, setNewTitle] = useState('');
  const [createError, setCreateError] = useState<{ problem: TitleProblem; title: string } | null>(null);
  const [contextMenu, setContextMenu] = useState<{ note: NoteFile; x: number; y: number } | null>(null);

  const query = filter.trim().toLocaleLowerCase();
  const filteredNotes = useMemo(
    () => (query ? notes.filter((n) => n.title.toLocaleLowerCase().includes(query)) : notes),
    [notes, query]
  );

  const closeCreateForm = () => {
    setCreatingFlow(null);
    setNewTitle('');
    setCreateError(null);
  };

  const handleConfirmCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!creatingFlow) return;
    const title = newTitle.trim() || t(`new.${creatingFlow}`);
    const problem = getTitleProblem(title);
    if (problem) {
      setCreateError({ problem, title });
      return;
    }
    onCreateNote(title, creatingFlow);
    closeCreateForm();
  };

  const noteMenu = useCallback(
    (note: NoteFile): MenuEntry[] => [
      {
        id: 'tab',
        label: t('note.openInTab'),
        hint: t('hint.ctrlClick'),
        icon: <SquarePlus size={14} />,
        onSelect: () => onOpenNote(note.id, 'tab')
      },
      {
        id: 'split',
        label: t('common.openBeside'),
        hint: t('hint.shiftClick'),
        icon: <Columns2 size={14} />,
        onSelect: () => onOpenNote(note.id, 'split')
      },
      {
        id: 'rename',
        label: t('note.rename'),
        icon: <Pencil size={14} />,
        onSelect: () => onRenameNote(note.id)
      },
      'separator',
      {
        id: 'delete',
        label: t('note.delete'),
        icon: <Trash2 size={14} />,
        danger: true,
        onSelect: () => onDeleteNote(note)
      }
    ],
    [t, onOpenNote, onRenameNote, onDeleteNote]
  );

  const folderDisplayName = vaultPath.split(/[\\/]/).filter(Boolean).pop() || vaultPath;

  return (
    <aside className="nw-sidebar" aria-label={t('sidebar.label')} style={{ width }}>
      <div className="nw-sidebar-top">
        <div className="nw-brand">
          <span className="nw-brand-dot" aria-hidden="true" />
          <span className="nw-brand-name">Neuron Writer</span>
        </div>
        <button
          type="button"
          className="nw-icon-btn"
          onClick={onCollapse}
          title={t('sidebar.hide')}
          aria-label={t('sidebar.hide')}
        >
          <PanelLeft size={15} />
        </button>
      </div>

      <MenuButton
        className="nw-vault-switcher"
        label={t('sidebar.folderMenu', { path: vaultPath })}
        title={vaultPath}
        align="start"
        entries={[
          ...(isDesktop
            ? [
                {
                  id: 'open',
                  label: t('settings.openFolder'),
                  icon: <ExternalLink size={14} />,
                  onSelect: onOpenFolder
                },
                {
                  id: 'change',
                  label: t('settings.changeFolder'),
                  icon: <FolderSync size={14} />,
                  onSelect: onChangeFolder
                }
              ]
            : []),
          {
            id: 'settings',
            label: t('sidebar.folderSettings'),
            icon: <Settings size={14} />,
            onSelect: () => onOpenSettings('folder')
          }
        ]}
      >
        <FolderOpen size={14} aria-hidden="true" />
        <span className="nw-vault-name">{folderDisplayName}</span>
        <ChevronDown size={13} aria-hidden="true" />
      </MenuButton>

      <div className="nw-search-row">
        <button type="button" className="nw-search-btn" onClick={onOpenQuickSwitcher}>
          <Search size={14} aria-hidden="true" />
          <span>{t('search.title')}</span>
          <kbd className="nw-kbd">Ctrl+K</kbd>
        </button>
        {hasLinks && (
          <button
            type="button"
            className="nw-icon-btn"
            onClick={onOpenGraph}
            title={t('links.graph')}
            aria-label={t('links.graph')}
          >
            <Network size={15} />
          </button>
        )}
      </div>

      <div className="nw-create-row">
        {(['context', 'dialogue'] as const).map((flow) => (
          <button
            key={flow}
            type="button"
            className={`nw-create-pill ${creatingFlow === flow ? 'is-active' : ''}`}
            aria-expanded={creatingFlow === flow}
            onClick={() => {
              setCreateError(null);
              setCreatingFlow((current) => (current === flow ? null : flow));
            }}
          >
            <Plus size={13} /> {t(`create.${flow}`)}
          </button>
        ))}
      </div>

      {creatingFlow && (
        <form className="nw-create-popover" onSubmit={handleConfirmCreate}>
          <input
            autoFocus
            type="text"
            className="nw-minimal-input"
            placeholder={t(`new.${creatingFlow}`)}
            aria-label={t('common.title')}
            aria-invalid={createError ? true : undefined}
            aria-describedby={createError ? 'create-title-error' : undefined}
            value={newTitle}
            onChange={(e) => {
              setNewTitle(e.target.value);
              if (createError) setCreateError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') closeCreateForm();
            }}
          />
          {createError && (
            <p id="create-title-error" role="alert" className="nw-field-error">
              {t(`title.error.${createError.problem}`, { title: createError.title })}
            </p>
          )}
          <div className="nw-create-popover-actions">
            <button type="submit" className="nw-btn-primary">
              {t('common.create')}
            </button>
            <button type="button" className="nw-btn-ghost" onClick={closeCreateForm}>
              {t('common.cancel')}
            </button>
          </div>
        </form>
      )}

      {notes.length > 6 && (
        <div className="nw-filter-field">
          <Search size={13} aria-hidden="true" />
          <input
            type="text"
            value={filter}
            placeholder={t('sidebar.filter')}
            aria-label={t('sidebar.filter')}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setFilter('');
            }}
          />
          {filter && (
            <button
              type="button"
              className="nw-filter-clear"
              aria-label={t('sidebar.clearFilter')}
              title={t('sidebar.clearFilter')}
              onClick={() => setFilter('')}
            >
              <X size={12} />
            </button>
          )}
        </div>
      )}

      <nav className="nw-note-list" aria-label={t('sidebar.notes')}>
        {filteredNotes.length === 0 ? (
          <p className="nw-empty-list">{query ? t('sidebar.noMatch') : t('sidebar.empty')}</p>
        ) : (
          filteredNotes.map((note) => {
            const isActive = note.id === activeNoteId;
            return (
              <div
                key={note.id}
                className={`nw-note-row ${isActive ? 'is-active' : ''}`}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setContextMenu({ note, x: e.clientX, y: e.clientY });
                }}
              >
                <button
                  type="button"
                  className="nw-note-row-main"
                  onClick={(e) =>
                    onOpenNote(note.id, e.shiftKey ? 'split' : e.ctrlKey || e.metaKey ? 'tab' : 'current')
                  }
                  onAuxClick={(e) => {
                    if (e.button === 1) {
                      e.preventDefault();
                      onOpenNote(note.id, 'tab');
                    }
                  }}
                  aria-current={isActive ? 'page' : undefined}
                  title={note.title}
                >
                  <span className={`nw-note-row-icon is-${note.frontmatter.flow}`} aria-hidden="true">
                    {note.frontmatter.flow === 'dialogue' ? <MessageCircle size={14} /> : <FileText size={14} />}
                  </span>
                  <span className="nw-note-row-title">{note.title}</span>
                </button>
                <MenuButton
                  className="nw-note-row-more"
                  label={t('note.menu', { title: note.title })}
                  entries={noteMenu(note)}
                >
                  <MoreHorizontal size={15} />
                </MenuButton>
              </div>
            );
          })
        )}
      </nav>

      {contextMenu && (
        <MenuPanel
          entries={noteMenu(contextMenu.note)}
          anchor={{ x: contextMenu.x, y: contextMenu.y }}
          label={t('note.menu', { title: contextMenu.note.title })}
          onClose={() => setContextMenu(null)}
        />
      )}

      <div className="nw-sidebar-footer">
        <button type="button" className="nw-footer-link" onClick={onOpenGuide}>
          <Compass size={14} aria-hidden="true" />
          <span>{t('sidebar.guide')}</span>
        </button>
        <button type="button" className="nw-footer-link" onClick={() => onOpenSettings()}>
          <Settings size={14} aria-hidden="true" />
          <span>{t('settings.title')}</span>
        </button>
      </div>
    </aside>
  );
}
