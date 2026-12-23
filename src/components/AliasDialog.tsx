import { useEffect, useMemo, useState } from 'react';
import { FileText, Plus, X } from 'lucide-react';
import { linkCandidates } from '../core/aliases';
import { normalizeNoteId } from '../core/vaultIndexer';
import { useLanguage } from '../i18n/LanguageProvider';
import type { NoteFile, VaultIndex } from '../types/vault';

interface AliasDialogProps {
  /** The name that was typed, e.g. "chị Hai". */
  name: string;
  /** Who is speaking, when the name was typed in a conversation. */
  speaker?: string;
  vaultIndex: VaultIndex;
  /** `remember` saves the name on the note; `by` limits it to one speaker. */
  onChoose: (note: NoteFile, remember: boolean, by?: string) => void;
  /** Creates a note without leaving the text; null when it could not be made. */
  onCreate: (title: string) => Promise<NoteFile | null>;
  onClose: () => void;
}

/** "Another name for…": pick the note a name stands for. */
export function AliasDialog({ name, speaker, vaultIndex, onChoose, onCreate, onClose }: AliasDialogProps) {
  const { t } = useLanguage();
  const [query, setQuery] = useState('');
  const [remember, setRemember] = useState(true);
  const [creating, setCreating] = useState(false);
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

  const choose = (note: NoteFile) => onChoose(note, remember, speaker && onlySpeaker ? speaker : undefined);

  const newTitle = query.trim();
  const canCreate = newTitle !== '' && !vaultIndex.linkTargets.has(normalizeNoteId(newTitle));
  const create = async () => {
    if (creating) return;
    setCreating(true);
    const note = await onCreate(newTitle);
    setCreating(false);
    if (note) choose(note);
  };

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
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && query.trim()) {
                e.preventDefault();
                if (matches[0]) choose(matches[0]);
                else if (canCreate) void create();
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
          {canCreate && (
            <button type="button" className="nw-move-option" disabled={creating} onClick={() => void create()}>
              <Plus size={14} aria-hidden="true" />
              <span>{t('links.createCard', { title: newTitle })}</span>
            </button>
          )}
          {matches.length === 0 && !canCreate && <p className="nw-setting-help">{t('search.empty')}</p>}
        </div>
        <div className="nw-alias-only">
          <label>
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
            {t('alias.remember')}
          </label>
          {speaker && (
            <label>
              <input
                type="checkbox"
                checked={remember && onlySpeaker}
                disabled={!remember}
                onChange={(e) => setOnlySpeaker(e.target.checked)}
              />
              {t('alias.onlySpeaker', { speaker })}
            </label>
          )}
        </div>
      </div>
    </div>
  );
}
