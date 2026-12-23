import { useId, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { addAlias, cleanAlias } from '../core/aliases';
import { useLanguage } from '../i18n/LanguageProvider';
import type { NoteAlias, NoteFile } from '../types/vault';

interface AliasSectionProps {
  note: NoteFile;
  /** Speaker names in the notes folder, offered while typing who uses a name. */
  speakers: string[];
  onChange: (aliases: NoteAlias[]) => void;
}

/** Other names for the open note: who uses each one, add and remove. */
export function AliasSection({ note, speakers, onChange }: AliasSectionProps) {
  const { t } = useLanguage();
  const id = useId();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [by, setBy] = useState('');
  const aliases = note.frontmatter.aliases ?? [];

  const close = () => {
    setAdding(false);
    setName('');
    setBy('');
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!cleanAlias(name)) return;
    const callers = by.split(',').map((b) => b.trim()).filter(Boolean);
    let next = aliases;
    for (const caller of callers.length > 0 ? callers : [undefined]) {
      next = addAlias({ ...note, frontmatter: { ...note.frontmatter, aliases: next } }, name, caller);
    }
    if (next !== aliases) onChange(next);
    close();
  };

  return (
    <section className="nw-context-section" aria-labelledby={`${id}-title`}>
      <div className="nw-context-heading">
        <span id={`${id}-title`}>{t('alias.section')}</span>
        {!adding && (
          <button
            type="button"
            className="nw-icon-btn"
            onClick={() => setAdding(true)}
            title={t('alias.add')}
            aria-label={t('alias.add')}
          >
            <Plus size={14} />
          </button>
        )}
      </div>
      {aliases.length > 0 && (
        <ul className="nw-link-inventory">
          {aliases.map((alias) => (
            <li key={alias.name} className="nw-alias-row">
              <span className="nw-alias-name">{alias.name}</span>
              <small className="nw-suggest-detail">
                {alias.by.length > 0 ? t('alias.by', { names: alias.by.join(', ') }) : t('alias.everyone')}
              </small>
              <button
                type="button"
                className="nw-icon-btn"
                onClick={() => onChange(aliases.filter((a) => a !== alias))}
                title={t('alias.remove', { name: alias.name })}
                aria-label={t('alias.remove', { name: alias.name })}
              >
                <X size={13} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {aliases.length === 0 && !adding && <p className="nw-context-empty">{t('alias.empty')}</p>}
      {adding && (
        <form
          className="nw-alias-form"
          onSubmit={submit}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              close();
            }
          }}
        >
          <label htmlFor={`${id}-name`}>{t('alias.name')}</label>
          <input id={`${id}-name`} autoFocus type="text" className="nw-minimal-input" value={name} onChange={(e) => setName(e.target.value)} />
          <label htmlFor={`${id}-by`}>{t('alias.who')}</label>
          <input
            id={`${id}-by`}
            type="text"
            className="nw-minimal-input"
            list={`${id}-speakers`}
            value={by}
            placeholder={t('alias.whoPlaceholder')}
            onChange={(e) => setBy(e.target.value)}
          />
          <datalist id={`${id}-speakers`}>
            {speakers.map((speaker) => (
              <option key={speaker} value={speaker} />
            ))}
          </datalist>
          <div className="nw-alias-actions">
            <button type="button" className="nw-text-btn" onClick={close}>
              {t('common.cancel')}
            </button>
            <button type="submit" className="nw-link-action-btn" disabled={!cleanAlias(name)}>
              {t('alias.save')}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
