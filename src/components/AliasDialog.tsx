import { useEffect, useMemo, useState } from 'react';
import { FileText, X } from 'lucide-react';
import { linkCandidates } from '../core/aliases';
import { useLanguage } from '../i18n/LanguageProvider';
import type { NoteFile, VaultIndex } from '../types/vault';

interface AliasDialogProps {
  /** The name that was typed, e.g. "chị Hai". */
  name: string;
  /** Who is speaking, when the name was typed in a conversation. */
  speaker?: string;
  vaultIndex: VaultIndex;
  /** `by` is the only speaker who uses the name; undefined when everyone does. */
  onChoose: (note: NoteFile, by?: string) => void;
  onClose: () => void;
}

/** "Another name for…": pick the note a name stands for. */
export function AliasDialog({ name, speaker, vaultIndex, onChoose, onClose }: AliasDialogProps) {
  const { t } = useLanguage();
  const [query, setQuery] = useState('');
  const [onlySpeaker, setOnlySpeaker] = useState(true);

  const matches = useMemo(() => {
    const seen = new Set<string>();
    const notes: NoteFile[] = [];
    for (const { note } of linkCandidates(vaultIndex, query.trim())) {
      if (note.frontmatter.flow === 'dialogue' || seen.has(note.id)) continue;
      seen.add(note.id);
      notes.push(note);
    }
    return query.trim() ? notes : notes.sort((a, b) => a.title.localeCompare(b.title));
  }, [vaultIndex, query]);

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

  const choose = (note: NoteFile) => onChoose(note, speaker && onlySpeaker ? speaker : undefined);

  return (
    <div className="nw-modal-backdrop is-centered" onClick={onClose}>
      <div
        className="nw-modal nw-move-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="alias-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="nw-modal-header">
          <h2 id="alias-modal-title">{t('alias.title', { name })}</h2>
          <button type="button" className="nw-icon-btn" onClick={onClose} aria-label={t('common.close')} title={t('common.close')}>
            <X size={16} />
          </button>
        </div>
        <div className="nw-alias-search">
          <input
            autoFocus
            type="text"
            className="nw-minimal-input"
            value={query}
            placeholder={t('search.title')}
            aria-label={t('search.title')}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && query.trim() && matches[0]) {
                e.preventDefault();
                choose(matches[0]);
              }
            }}
          />
        </div>
        <div className="nw-move-list" role="group" aria-label={t('alias.title', { name })}>
          {matches.slice(0, 50).map((note) => (
            <button key={note.id} type="button" className="nw-move-option" onClick={() => choose(note)}>
              <FileText size={14} aria-hidden="true" />
              <span>{note.title}</span>
              {note.folder && <small className="nw-suggest-detail">{note.folder}</small>}
            </button>
          ))}
          {matches.length === 0 && <p className="nw-setting-help">{t('search.empty')}</p>}
        </div>
        {speaker && (
          <label className="nw-alias-only">
            <input type="checkbox" checked={onlySpeaker} onChange={(e) => setOnlySpeaker(e.target.checked)} />
            {t('alias.onlySpeaker', { speaker })}
          </label>
        )}
      </div>
    </div>
  );
}
