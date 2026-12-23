import { useEffect, useState } from 'react';
import { Check, Folder, FolderPlus, Home, X } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageProvider';
import type { NoteFile } from '../types/vault';

interface MoveToFolderDialogProps {
  note: NoteFile;
  folders: string[];
  onMove: (folder: string) => void;
  /** Makes a new top-level folder and returns its path (null when it could not be made). */
  onCreateFolder: (name: string) => Promise<string | null>;
  onClose: () => void;
}

/** "Move to folder…": pick a folder (or the top level), or name a new one. */
export function MoveToFolderDialog({ note, folders, onMove, onCreateFolder, onClose }: MoveToFolderDialogProps) {
  const { t } = useLanguage();
  const [newName, setNewName] = useState('');
  const sorted = [...folders].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const choose = (folder: string) => {
    onMove(folder);
    onClose();
  };

  return (
    <div className="nw-modal-backdrop is-centered" onClick={onClose}>
      <div
        className="nw-modal nw-move-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="move-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="nw-modal-header">
          <h2 id="move-modal-title">{t('move.title', { title: note.title })}</h2>
          <button type="button" className="nw-icon-btn" onClick={onClose} aria-label={t('common.close')} title={t('common.close')}>
            <X size={16} />
          </button>
        </div>
        <div className="nw-move-list" role="listbox" aria-label={t('move.title', { title: note.title })}>
          {['', ...sorted].map((folder) => {
            const current = folder.toLowerCase() === note.folder.toLowerCase();
            const depth = folder ? folder.split('/').length - 1 : 0;
            return (
              <button
                key={folder || '/'}
                type="button"
                role="option"
                aria-selected={current}
                autoFocus={current}
                className={`nw-move-option ${current ? 'is-current' : ''}`}
                style={{ paddingLeft: 10 + depth * 16 }}
                onClick={() => choose(folder)}
              >
                {folder ? <Folder size={14} aria-hidden="true" /> : <Home size={14} aria-hidden="true" />}
                <span>{folder ? folder.split('/').pop() : t('folder.top')}</span>
                {current && <Check size={14} aria-hidden="true" />}
              </button>
            );
          })}
        </div>
        <form
          className="nw-path-row nw-move-new"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!newName.trim()) return;
            const path = await onCreateFolder(newName);
            if (path) choose(path);
          }}
        >
          <input
            type="text"
            className="nw-minimal-input"
            value={newName}
            placeholder={t('folder.newName')}
            aria-label={t('folder.newName')}
            onChange={(e) => setNewName(e.target.value)}
          />
          <button type="submit" className="nw-btn-ghost">
            <FolderPlus size={13} aria-hidden="true" /> {t('move.toNewFolder')}
          </button>
        </form>
      </div>
    </div>
  );
}
