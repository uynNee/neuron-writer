import { useLanguage } from '../i18n/LanguageProvider';
import { useMemo } from 'react';
import { ArrowUpRight, AtSign, Link2, Network, TriangleAlert, X } from 'lucide-react';
import type { NoteFile, UnlinkedMention, VaultIndex } from '../types/vault';
import { findUnlinkedMentions } from '../core/vaultIndexer';
import type { NoteLinkSummary } from '../core/linkGuard';
import type { LinkAppearance } from '../editor/livePreviewExtension';
import { styleObject } from '../styles/themeColors';
import type { OpenMode } from './Sidebar';

interface ContextPanelProps {
  note: NoteFile;
  vaultIndex: VaultIndex;
  /** Opens a note; `line` scrolls to the place that mentions this note. */
  onOpenNote: (noteId: string, mode: OpenMode, line?: number) => void;
  /** Opens (or creates) the note a link points to. */
  onOpenTarget: (title: string) => void;
  onLinkMention: (mention: UnlinkedMention) => void;
  onOpenFullGraph: () => void;
  onClose: () => void;
  /** Links written in this note, with counts and typo suggestions. */
  noteLinks: NoteLinkSummary[];
  /** Selects the next place this link appears in the note; undefined when not possible. */
  onJumpToLink?: (link: NoteLinkSummary) => void;
  /** Rewrites every [[link]] to `link` in this note so it points at `title`. */
  onFixLink: (link: NoteLinkSummary, title: string) => void;
  linkAppearance: (targetId: string) => LinkAppearance;
}

export function ContextPanel({
  note,
  vaultIndex,
  onOpenNote,
  onOpenTarget,
  onLinkMention,
  onOpenFullGraph,
  onClose,
  noteLinks,
  onJumpToLink,
  onFixLink,
  linkAppearance
}: ContextPanelProps) {
  const { t, count } = useLanguage();
  const backlinks = vaultIndex.backlinks.get(note.id) || [];
  const forwardLinks = vaultIndex.forwardLinks.get(note.id) || [];

  const unlinkedMentions = useMemo(
    () => findUnlinkedMentions(note, vaultIndex).slice(0, 6),
    [note, vaultIndex]
  );

  const neighbors = useMemo(() => {
    const map = new Map<string, { id: string; title: string; isGhost: boolean }>();
    for (const fl of forwardLinks) {
      if (fl.targetId === note.id) continue;
      const targetNote = vaultIndex.notesById.get(fl.targetId);
      map.set(fl.targetId, { id: fl.targetId, title: targetNote?.title || fl.target, isGhost: !targetNote });
    }
    for (const bl of backlinks) {
      if (bl.sourceId === note.id) continue;
      map.set(bl.sourceId, { id: bl.sourceId, title: bl.sourceTitle, isGhost: false });
    }
    return Array.from(map.values()).slice(0, 8);
  }, [note.id, forwardLinks, backlinks, vaultIndex.notesById]);

  const isUnconnected = neighbors.length === 0;

  return (
    <aside className="nw-context-drawer" aria-label={t('links.title', { title: note.title })}>
      <div className="nw-drawer-header">
        <h2 className="nw-drawer-title">{t('links.title', { title: note.title })}</h2>
        <button
          type="button"
          className="nw-icon-btn"
          onClick={onClose}
          title={t('links.hideHint')}
          aria-label={t('links.hide')}
        >
          <X size={15} />
        </button>
      </div>

      {noteLinks.length > 0 && (
        <section className="nw-context-section" aria-labelledby="links-in-note">
          <div className="nw-context-heading">
            <span id="links-in-note">
              <AtSign size={13} aria-hidden="true" /> {t('links.inNote')}
            </span>
          </div>
          <ul className="nw-link-inventory">
            {noteLinks.map((link) => {
              const look = linkAppearance(link.targetId);
              return (
                <li key={link.targetId}>
                  <button
                    type="button"
                    className="nw-link-inventory-row"
                    disabled={!onJumpToLink}
                    title={onJumpToLink ? t('links.jump') : undefined}
                    onClick={() => onJumpToLink?.(link)}
                  >
                    <span
                      className={`${look.className}${link.exists ? '' : ' is-ghost'}${link.suggestion ? ' is-suspect' : ''}`}
                      style={styleObject(look.style)}
                    >
                      {link.title}
                    </span>
                    <span className="nw-badge" aria-label={count('links.times', link.ranges.length)}>
                      {link.ranges.length}
                    </span>
                  </button>
                  {!link.exists && (
                    <div className="nw-link-fix">
                      {link.suggestion ? (
                        <>
                          <TriangleAlert size={13} aria-hidden="true" />
                          <span>{t('links.didYouMean', { title: link.suggestion })}</span>
                          <button
                            type="button"
                            className="nw-link-action-btn"
                            onClick={() => onFixLink(link, link.suggestion!)}
                          >
                            {t('links.fix')}
                          </button>
                        </>
                      ) : (
                        <span>{t('links.missing')}</span>
                      )}
                      <button type="button" className="nw-text-btn" onClick={() => onOpenTarget(link.title)}>
                        {t('links.createCard', { title: link.title })}
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {isUnconnected ? (
        <section className="nw-context-section">
          <p className="nw-context-empty">{t('links.emptyIntro')}</p>
          <p className="nw-context-empty">{t('links.emptyHow')}</p>
        </section>
      ) : (
        <section className="nw-context-section">
          <div className="nw-context-heading">
            <span>
              <Network size={13} aria-hidden="true" /> {t('links.nearby')}
            </span>
            <button type="button" className="nw-text-btn" onClick={onOpenFullGraph}>
              {t('links.fullGraph')}
            </button>
          </div>

          <div className="nw-mini-graph">
            <svg viewBox="0 0 240 130" className="nw-mini-graph-svg" role="group" aria-label={t('links.nearby')}>
              {neighbors.map((nb, idx) => {
                const angle = (idx / Math.max(1, neighbors.length)) * Math.PI * 2 - Math.PI / 2;
                const x = 120 + Math.cos(angle) * 82;
                const y = 65 + Math.sin(angle) * 44;
                const open = () => (nb.isGhost ? onOpenTarget(nb.title) : onOpenNote(nb.id, 'tab'));
                return (
                  <g
                    key={nb.id}
                    className="nw-graph-node-group"
                    role="button"
                    tabIndex={0}
                    aria-label={nb.isGhost ? t('links.createCard', { title: nb.title }) : nb.title}
                    onClick={open}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        open();
                      }
                    }}
                  >
                    <line x1={120} y1={65} x2={x} y2={y} className="nw-graph-edge" />
                    <circle cx={x} cy={y} r={6} className={`nw-graph-node ${nb.isGhost ? 'is-ghost' : ''}`} />
                    <text x={x} y={y + 15} textAnchor="middle" className="nw-graph-label">
                      {nb.title.length > 14 ? `${nb.title.slice(0, 12)}…` : nb.title}
                    </text>
                  </g>
                );
              })}
              <circle cx={120} cy={65} r={8.5} className="nw-graph-center-node" />
              <text x={120} y={84} textAnchor="middle" className="nw-graph-center-label">
                {note.title.length > 18 ? `${note.title.slice(0, 16)}…` : note.title}
              </text>
            </svg>
          </div>
        </section>
      )}

      {backlinks.length > 0 && (
        <section className="nw-context-section">
          <div className="nw-context-heading">
            <span>
              <Link2 size={13} aria-hidden="true" /> {count('links.incoming', backlinks.length)}
            </span>
          </div>
          <div className="nw-mention-list">
            {backlinks.map((bl, idx) => (
              <button
                type="button"
                key={`${bl.sourceId}-${bl.line}-${idx}`}
                className="nw-mention-card is-button"
                title={t('links.openAtLine')}
                onClick={(e) =>
                  onOpenNote(bl.sourceId, e.shiftKey ? 'split' : 'tab', bl.line)
                }
              >
                <span className="nw-mention-title">
                  <span>{bl.sourceTitle}</span>
                  <ArrowUpRight size={12} aria-hidden="true" />
                </span>
                <span className="nw-mention-snippet">{bl.snippet}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {unlinkedMentions.length > 0 && (
        <section className="nw-context-section">
          <div className="nw-context-heading">
            <span>{t('links.mentions')}</span>
          </div>
          <p className="nw-context-help">{t('links.mentionsHelp')}</p>
          <div className="nw-mention-list">
            {unlinkedMentions.map((um, idx) => (
              <div key={`${um.sourceId}-${um.from}-${idx}`} className="nw-mention-card">
                <div className="nw-mention-title">
                  <button
                    type="button"
                    className="nw-mention-source"
                    onClick={() => onOpenNote(um.sourceId, 'tab', um.line)}
                  >
                    {um.sourceTitle}
                  </button>
                  <button type="button" className="nw-link-action-btn" onClick={() => onLinkMention(um)}>
                    {t('links.add')}
                  </button>
                </div>
                <p className="nw-mention-snippet">{um.snippet}</p>
              </div>
            ))}
          </div>
        </section>
      )}
    </aside>
  );
}
