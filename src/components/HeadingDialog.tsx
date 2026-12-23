import { useEffect, useMemo, useState } from 'react';
import { Heading, X } from 'lucide-react';
import { headingLinks } from '../core/aliases';
import { useLanguage } from '../i18n/LanguageProvider';
import type { VaultIndex } from '../types/vault';

interface HeadingDialogProps {
  vaultIndex: VaultIndex;
  /** Only this note's headings; every note when left out. */
  noteId?: string;
  /** `target` is "Note#Heading". */
  onChoose: (target: string) => void;
  onClose: () => void;
}

/** "Link to a heading…": pick a heading in any note, or in one note. */
export function HeadingDialog({ vaultIndex, noteId, onChoose, onClose }: HeadingDialogProps) {
  const { t } = useLanguage();
  const [query, setQuery] = useState('');
  const matches = useMemo(() => headingLinks(vaultIndex, query, noteId).slice(0, 80), [vaultIndex, query, noteId]);
  const title = t('heading.title');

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

  return (
    <div className="nw-modal-backdrop is-centered" onClick={onClose}>
      <div
        className="nw-modal nw-move-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="heading-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="nw-modal-header">
          <h2 id="heading-modal-title">{title}</h2>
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
            placeholder={t('heading.search')}
            aria-label={t('heading.search')}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && query.trim() && matches[0]) {
                e.preventDefault();
                onChoose(matches[0].target);
              }
            }}
          />
        </div>
        <div className="nw-move-list" role="group" aria-label={title}>
          {matches.map(({ note, heading, target }) => (
            <button key={`${note.id}:${heading.line}`} type="button" className="nw-move-option" onClick={() => onChoose(target)}>
              <Heading size={14} aria-hidden="true" />
              <span>{heading.text}</span>
              {!noteId && <small className="nw-suggest-detail">{note.title}</small>}
            </button>
          ))}
          {matches.length === 0 && <p className="nw-setting-help">{t('heading.empty')}</p>}
        </div>
      </div>
    </div>
  );
}
