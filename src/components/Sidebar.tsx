import { useLanguage } from '../i18n/LanguageProvider';
import { useEffect, useMemo, useState, useRef } from 'react';
import { useListSlide } from '../styles/motion';
import {
  ArrowDownUp,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderPlus,
  ExternalLink,
  FileText,
  FolderOpen,
  FolderSync,
  MessageCircle,
  MoreHorizontal,
  Network,
  PanelLeft,
  Pin,
  Plus,
  Search,
  Settings,
  X
} from 'lucide-react';
import type { NoteFile, NoteSort, WritingFlow } from '../types/vault';
import { getTitleProblem } from '../core/vaultIndexer';
import type { TitleProblem } from '../core/vaultIndexer';
import { buildFolderTree, countNotes, searchNotes, sortNotes } from '../core/noteList';
import type { FolderNode } from '../core/noteList';
import { MenuButton, MenuPanel } from './ui/Menu';
import type { MenuEntry } from './ui/Menu';

const SORTS: NoteSort[] = ['recent', 'nameAsc', 'nameDesc'];
/** Drag data for a note being moved to another folder. */
const NOTE_DRAG_TYPE = 'application/x-neuron-note';
const collapsedKey = (vaultPath: string) => `neuron_writer_collapsed:${vaultPath.toLowerCase()}`;

function readCollapsed(vaultPath: string): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(collapsedKey(vaultPath)) || '[]') as string[]);
  } catch {
    return new Set();
  }
}

/** How to open a note: in the current tab, a new tab, or beside the current note. */
export type OpenMode = 'current' | 'tab' | 'split';

interface SidebarProps {
  notes: NoteFile[];
  activeNoteId: string | null;
  vaultPath: string;
  /** Whether any note links to another; the map is only offered when there is something to show. */
  hasLinks: boolean;
  onOpenNote: (noteId: string, mode: OpenMode) => void;
  onCreateNote: (title: string, flow: WritingFlow, folder?: string) => void;
  /** Folders inside the notes folder ("a/b"), including empty ones. */
  folders: string[];
  /** A new note at once in a folder (from its + button). */
  onCreateInFolder: (folder: string) => void;
  onCreateFolder: (name: string, parent: string) => Promise<string | null>;
  /** Moves a note (by id) into a folder ('' = top level), e.g. after drag and drop. */
  onMoveNote: (noteId: string, folder: string) => void;
  /** Actions for one note (open, pin, rename, delete…), shared with Home. */
  noteMenu: (note: NoteFile) => MenuEntry[];
  sort: NoteSort;
  onChangeSort: (sort: NoteSort) => void;
  onOpenGraph: () => void;
  onOpenSettings: (section?: 'folder') => void;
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
  folders,
  onCreateInFolder,
  onCreateFolder,
  onMoveNote,
  noteMenu,
  sort,
  onChangeSort,
  onOpenGraph,
  onOpenSettings,
  onCollapse,
  isDesktop,
  onChangeFolder,
  onOpenFolder,
  width
}: SidebarProps) {
  const { t, locale } = useLanguage();
  const [filter, setFilter] = useState('');
  const [creatingFlow, setCreatingFlow] = useState<WritingFlow | null>(null);
  const [newTitle, setNewTitle] = useState('');
  const [createError, setCreateError] = useState<{ problem: TitleProblem; title: string } | null>(null);
  const [contextMenu, setContextMenu] = useState<{ note: NoteFile; x: number; y: number } | null>(null);
  // Folder being created: its parent ('' = top level), or null when the form is closed.
  const [newFolderParent, setNewFolderParent] = useState<string | null>(null);
  const [newFolderName, setNewFolderName] = useState('');
  const [collapsed, setCollapsed] = useState<Set<string>>(() => readCollapsed(vaultPath));
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  useEffect(() => setCollapsed(readCollapsed(vaultPath)), [vaultPath]);
  const toggleFolder = (path: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(path.toLowerCase())) next.delete(path.toLowerCase());
      else next.add(path.toLowerCase());
      try {
        localStorage.setItem(collapsedKey(vaultPath), JSON.stringify([...next]));
      } catch {
        // Remembering folds is a convenience.
      }
      return next;
    });

  const query = filter.trim();
  const sortedNotes = useMemo(() => sortNotes(notes, sort, locale), [notes, sort, locale]);
  // One search box: it filters this list by title and by text (with the matching line).
  const hits = useMemo(() => searchNotes(sortedNotes, query), [sortedNotes, query]);
  const tree = useMemo(() => buildFolderTree(notes, folders, sort, locale), [notes, folders, sort, locale]);

  const listRef = useRef<HTMLElement | null>(null);
  const order = useMemo(() => {
    const keys: string[] = [];
    const walk = (node: FolderNode) => {
      keys.push(`${node.path}/`);
      if (collapsed.has(node.path.toLowerCase())) return;
      node.folders.forEach(walk);
      node.notes.forEach((n) => keys.push(n.id));
    };
    tree.folders.forEach(walk);
    tree.notes.forEach((n) => keys.push(n.id));
    return keys.join('\n');
  }, [tree, collapsed]);
  useListSlide(listRef, order, !query);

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

  const submitNewFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newFolderParent === null) return;
    const name = newFolderName.trim();
    if (!name) return;
    const created = await onCreateFolder(name, newFolderParent);
    if (created) {
      setNewFolderParent(null);
      setNewFolderName('');
      if (newFolderParent && collapsed.has(newFolderParent.toLowerCase())) toggleFolder(newFolderParent);
    }
  };

  /** Drop target props: a folder (or '' for the top level) accepts dragged notes. */
  const dropProps = (folder: string) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes(NOTE_DRAG_TYPE)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'move';
      setDropTarget(folder);
    },
    onDragLeave: (e: React.DragEvent) => {
      if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setDropTarget(null);
    },
    onDrop: (e: React.DragEvent) => {
      const id = e.dataTransfer.getData(NOTE_DRAG_TYPE);
      setDropTarget(null);
      if (!id) return;
      e.preventDefault();
      e.stopPropagation();
      onMoveNote(id, folder);
    }
  });

  const renderNote = (note: NoteFile, depth: number, excerpt?: string) => {
    const isActive = note.id === activeNoteId;
    return (
      <div
        key={note.id}
        data-row={note.id}
        className={`nw-note-row ${isActive ? 'is-active' : ''}`}
        style={depth ? { paddingLeft: depth * 14 } : undefined}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData(NOTE_DRAG_TYPE, note.id);
          e.dataTransfer.effectAllowed = 'move';
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          setContextMenu({ note, x: e.clientX, y: e.clientY });
        }}
      >
        <button
          type="button"
          className="nw-note-row-main"
          onClick={(e) => onOpenNote(note.id, e.shiftKey ? 'split' : e.ctrlKey || e.metaKey ? 'tab' : 'current')}
          onAuxClick={(e) => {
            if (e.button === 1) {
              e.preventDefault();
              onOpenNote(note.id, 'tab');
            }
          }}
          aria-current={isActive ? 'page' : undefined}
          title={note.folder ? `${note.folder}/${note.title}` : note.title}
        >
          <span className={`nw-note-row-icon is-${note.frontmatter.flow}`} aria-hidden="true">
            {note.frontmatter.flow === 'dialogue' ? <MessageCircle size={14} /> : <FileText size={14} />}
          </span>
          <span className="nw-note-row-text">
            <span className="nw-note-row-title">{note.title}</span>
            {excerpt && <span className="nw-note-row-excerpt">{excerpt}</span>}
          </span>
          {note.frontmatter.pinned && <Pin size={12} className="nw-note-row-pin" aria-label={t('note.pinned')} />}
        </button>
        <MenuButton className="nw-note-row-more" label={t('note.menu', { title: note.title })} entries={noteMenu(note)}>
          <MoreHorizontal size={15} />
        </MenuButton>
      </div>
    );
  };

  const renderNewFolderForm = (parent: string, depth: number) =>
    newFolderParent === parent && (
      <form className="nw-new-folder" style={{ paddingLeft: depth * 14 }} onSubmit={submitNewFolder}>
        <Folder size={14} aria-hidden="true" />
        <input
          autoFocus
          type="text"
          className="nw-minimal-input"
          value={newFolderName}
          placeholder={t('folder.newName')}
          aria-label={t('folder.newName')}
          onChange={(e) => setNewFolderName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setNewFolderParent(null);
          }}
          onBlur={() => !newFolderName.trim() && setNewFolderParent(null)}
        />
      </form>
    );

  const renderFolder = (node: FolderNode, depth: number): React.ReactNode => {
    const open = !collapsed.has(node.path.toLowerCase());
    const total = countNotes(node);
    return (
      <div key={node.path} className="nw-folder" role="group" aria-label={node.name}>
        <div
          data-row={`${node.path}/`}
          className={`nw-folder-row ${dropTarget === node.path ? 'is-drop' : ''}`}
          style={{ paddingLeft: depth * 14 }}
          {...dropProps(node.path)}
        >
          <button
            type="button"
            className="nw-folder-toggle"
            aria-expanded={open}
            onClick={() => toggleFolder(node.path)}
            title={node.path}
          >
            {open ? <ChevronDown size={13} aria-hidden="true" /> : <ChevronRight size={13} aria-hidden="true" />}
            <Folder size={14} aria-hidden="true" />
            <span className="nw-folder-name">{node.name}</span>
            <span className="nw-folder-count">{total}</span>
          </button>
          <button
            type="button"
            className="nw-note-row-more nw-folder-add"
            aria-label={t('folder.newNoteIn', { folder: node.name })}
            title={t('folder.newNoteIn', { folder: node.name })}
            onClick={() => onCreateInFolder(node.path)}
          >
            <Plus size={14} />
          </button>
          <MenuButton
            className="nw-note-row-more"
            label={t('folder.menu', { folder: node.name })}
            entries={[
              {
                id: 'note',
                label: t('folder.newNoteIn', { folder: node.name }),
                icon: <Plus size={14} />,
                onSelect: () => onCreateInFolder(node.path)
              },
              {
                id: 'folder',
                label: t('folder.newSubfolder'),
                icon: <FolderPlus size={14} />,
                onSelect: () => {
                  setNewFolderName('');
                  setNewFolderParent(node.path);
                  if (!open) toggleFolder(node.path);
                }
              }
            ]}
          >
            <MoreHorizontal size={15} />
          </MenuButton>
        </div>
        {open && (
          <>
            {renderNewFolderForm(node.path, depth + 1)}
            {node.folders.map((child) => renderFolder(child, depth + 1))}
            {node.notes.map((note) => renderNote(note, depth + 1))}
          </>
        )}
      </div>
    );
  };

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
        <div className="nw-filter-field nw-sidebar-search">
          <Search size={13} aria-hidden="true" />
          <input
            id="nw-sidebar-search"
            type="search"
            value={filter}
            placeholder={t('search.title')}
            aria-label={t('sidebar.searchLabel')}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setFilter('');
              if (e.key === 'Enter' && hits[0]) onOpenNote(hits[0].note.id, e.ctrlKey ? 'tab' : 'current');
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
        <MenuButton
          className="nw-icon-btn"
          label={t('sort.label')}
          title={t('sort.label')}
          align="end"
          entries={SORTS.map((value) => ({
            id: value,
            label: t(`sort.${value}`),
            checked: sort === value,
            onSelect: () => onChangeSort(value)
          }))}
        >
          <ArrowDownUp size={14} />
        </MenuButton>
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
        <button
          type="button"
          className="nw-icon-btn nw-create-folder"
          aria-label={t('folder.create')}
          title={t('folder.create')}
          onClick={() => {
            setNewFolderName('');
            setNewFolderParent((p) => (p === '' ? null : ''));
          }}
        >
          <FolderPlus size={15} />
        </button>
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

      <nav
        ref={listRef}
        className={`nw-note-list ${dropTarget === '' ? 'is-drop' : ''}`}
        aria-label={t('sidebar.notes')}
        {...dropProps('')}
      >
        {query ? (
          hits.length === 0 ? (
            <p className="nw-empty-list">{t('sidebar.noMatch')}</p>
          ) : (
            hits.map(({ note, excerpt, alias }) => renderNote(note, 0, (alias ? t('search.alias', { name: alias }) : excerpt) ?? (note.folder || undefined)))
          )
        ) : (
          <>
            {renderNewFolderForm('', 0)}
            {tree.folders.map((node) => renderFolder(node, 0))}
            {tree.notes.map((note) => renderNote(note, 0))}
            {notes.length === 0 && tree.folders.length === 0 && <p className="nw-empty-list">{t('sidebar.empty')}</p>}
          </>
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
        <button type="button" className="nw-footer-link" onClick={() => onOpenSettings()}>
          <Settings size={14} aria-hidden="true" />
          <span>{t('settings.title')}</span>
        </button>
      </div>
    </aside>
  );
}
