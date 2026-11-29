import { useLanguage } from '../i18n/LanguageProvider';
import { Columns2, ExternalLink, PlusCircle } from 'lucide-react';
import type { NoteFile } from '../types/vault';
import type { LinkOpenMode } from '../editor/CodeMirrorEditor';
import { getTitleProblem } from '../core/vaultIndexer';

interface HoverPreviewCardProps {
  target: string;
  note: NoteFile | undefined;
  x: number;
  y: number;
  onOpen: (target: string, mode: LinkOpenMode) => void;
  onClose: () => void;
}

export function HoverPreviewCard({
  target,
  note,
  x,
  y,
  onOpen,
  onClose
}: HoverPreviewCardProps) {
  const { t } = useLanguage();
  const createProblem = note ? null : getTitleProblem(target);
  const clampedX = Math.min(x, window.innerWidth - 320);
  const clampedY = Math.min(y, window.innerHeight - 210);

  const previewLines = note
    ? note.body
        .trim()
        .split(/\r?\n/)
        .filter(Boolean)
        .slice(0, 4)
        .join('\n')
    : '';

  return (
    <div
      className="nw-hover-card"
      style={{ left: Math.max(12, clampedX), top: Math.max(12, clampedY) }}
      onMouseLeave={onClose}
    >
      <div className="nw-hover-card-header">
        <span className="nw-hover-card-title">{note ? note.title : target}</span>
        <span className="nw-flow-badge">
          {t(note ? `flow.${note.frontmatter.flow}` : 'links.missing')}
        </span>
      </div>

      {note ? (
        <>
          <p className="nw-hover-body">{previewLines || t('links.previewEmpty')}</p>
          <div className="nw-hover-actions">
            <button
              className="nw-btn-ghost"
              onClick={() => {
                onOpen(target, 'tab');
                onClose();
              }}
            >
              <ExternalLink size={12} /> {t('common.open')}
            </button>
            <button
              className="nw-btn-primary"
              onClick={() => {
                onOpen(target, 'split');
                onClose();
              }}
            >
              <Columns2 size={12} /> {t('common.openBeside')}
            </button>
          </div>
        </>
      ) : (
        <div className="nw-hover-ghost">
          <p>
            {t('links.missingCard', { title: target })}
          </p>
          {createProblem ? (
            <p className="nw-field-error" role="alert">
              {t(`title.error.${createProblem}`, { title: target })}
            </p>
          ) : (
            <button
              className="nw-btn-primary"
              onClick={() => {
                onOpen(target, 'tab');
                onClose();
              }}
            >
              <PlusCircle size={12} /> {t('links.createCard', { title: target })}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
