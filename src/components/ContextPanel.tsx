import { useLanguage } from '../i18n/LanguageProvider';
import { useMemo } from 'react';
import { ArrowUpRight, AtSign, Link2, Network, TriangleAlert, X } from 'lucide-react';
import type { BacklinkMatch } from '../types/vault';
import type { NoteAlias, NoteFile, UnlinkedMention, VaultIndex } from '../types/vault';
import { findUnlinkedMentions } from '../core/vaultIndexer';
import { isDefaultSpeakerName } from '../i18n/messages';
import type { NoteLinkSummary } from '../core/linkGuard';
import type { LinkAppearance } from '../editor/livePreviewExtension';
import { styleObject } from '../styles/themeColors';
import type { OpenMode } from './Sidebar';
import { AliasSection } from './AliasSection';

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
  /** Says which note a missing link's name stands for. */
  onNameLink: (link: NoteLinkSummary) => void;
  onAliasesChange: (aliases: NoteAlias[]) => void;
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
  onNameLink,
  onAliasesChange,
  linkAppearance
}: ContextPanelProps) {
  const { t, count } = useLanguage();
  const backlinks = vaultIndex.backlinks.get(note.id) || [];
  const forwardLinks = vaultIndex.forwardLinks.get(note.id) || [];

  const unlinkedMentions = useMemo(
    () => findUnlinkedMentions(note, vaultIndex).slice(0, 6),
    [note, vaultIndex]
  );

  const speakers = useMemo(() => {
    const names = new Set<string>();
    for (const n of vaultIndex.notesById.values()) {
      if (n.frontmatter.flow === 'dialogue') n.frontmatter.speakers.forEach((s) => !isDefaultSpeakerName(s) && names.add(s));
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [vaultIndex.notesById]);

  // Mentions from the same note are shown together, under one title.
  const backlinkGroups = useMemo(() => {
    const groups = new Map<string, { sourceId: string; sourceTitle: string; items: BacklinkMatch[] }>();
    for (const bl of backlinks) {
      if (bl.sourceId === note.id) continue;
      const group = groups.get(bl.sourceId) ?? { sourceId: bl.sourceId, sourceTitle: bl.sourceTitle, items: [] };
      if (!group.items.some((item) => item.line === bl.line)) group.items.push(bl);
      groups.set(bl.sourceId, group);
    }
    return Array.from(groups.values());
  }, [backlinks, note.id]);

  const isUnconnected =
    noteLinks.length === 0 && backlinkGroups.length === 0 && !forwardLinks.some((fl) => fl.targetId !== note.id);

  return (
    <aside className="nw-context-drawer" aria-label={t('links.title', { title: note.title })}>
      <div className="nw-drawer-header">
        <h2 className="nw-drawer-title">{t('links.title', { title: note.title })}</h2>
        <button
          type="button"
          className="nw-icon-btn"
          onClick={onOpenFullGraph}
          title={t('links.fullGraph')}
          aria-label={t('links.fullGraph')}
        >
          <Network size={15} />
        </button>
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
                    {link.ranges.length > 1 && (
                      <span className="nw-badge" aria-label={count('links.times', link.ranges.length)}>
                        {link.ranges.length}
                      </span>
                    )}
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
                      <button type="button" className="nw-text-btn" onClick={() => onNameLink(link)}>
                        {t('alias.ofShort')}
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {(note.frontmatter.flow !== 'dialogue' || note.frontmatter.aliases) && (
        <AliasSection key={note.id} note={note} speakers={speakers} onChange={onAliasesChange} />
      )}

      {isUnconnected && (
        <section className="nw-context-section">
          <p className="nw-context-empty">{t('links.emptyIntro')}</p>
          <p className="nw-context-empty">{t('links.emptyHow')}</p>
        </section>
      )}

      {backlinkGroups.length > 0 && (
        <section className="nw-context-section">
          <div className="nw-context-heading">
            <span>
              <Link2 size={13} aria-hidden="true" /> {count('links.incoming', backlinkGroups.length)}
            </span>
          </div>
          <div className="nw-mention-list">
            {backlinkGroups.map((group) => (
              <div key={group.sourceId} className="nw-mention-card">
                <button
                  type="button"
                  className="nw-mention-title is-button"
                  title={t('links.openAtLine')}
                  onClick={(e) => onOpenNote(group.sourceId, e.shiftKey ? 'split' : 'tab', group.items[0]?.line)}
                >
                  <span>{group.sourceTitle}</span>
                  <ArrowUpRight size={12} aria-hidden="true" />
                </button>
                {group.items.map((bl) =>
                  bl.snippet ? (
                    <button
                      type="button"
                      key={bl.line}
                      className="nw-mention-snippet is-button"
                      title={t('links.openAtLine')}
                      onClick={(e) => onOpenNote(bl.sourceId, e.shiftKey ? 'split' : 'tab', bl.line)}
                    >
                      {bl.snippet}
                    </button>
                  ) : null
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {unlinkedMentions.length > 0 && (
        <section className="nw-context-section">
          <div className="nw-context-heading">
            <span>{t('links.mentions')}</span>
          </div>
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
