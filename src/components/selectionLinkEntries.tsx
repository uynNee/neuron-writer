import { AtSign, FileText, Heading, Link2 } from 'lucide-react';
import { isKnownName, headingLinks, linksForText } from '../core/aliases';
import type { Translator } from '../i18n/messages';
import type { VaultIndex } from '../types/vault';
import type { MenuEntry } from './ui/Menu';

interface SelectionLinkOptions {
  vaultIndex: VaultIndex;
  /** The selected text, as linkableRange() returns it. */
  label: string;
  speaker?: string;
  speakerNote?: string;
  t: Translator['t'];
  onLink: (linkText: string) => void;
  /** "Another name for…": pick (or create) the note. */
  onChooseNote: () => void;
  /** "A heading…": pick a heading in some note. */
  onChooseHeading?: () => void;
}

/** What selected text can link to: likely notes, a note to choose, or a note not made yet. */
export function selectionLinkEntries(options: SelectionLinkOptions): MenuEntry[] {
  const { vaultIndex, label, speaker, speakerNote, t, onLink, onChooseNote, onChooseHeading } = options;
  const links = linksForText(vaultIndex, label, speaker, speakerNote);
  return [
    ...links.map(({ note, linkText }) => ({
      id: note.id,
      label: t('alias.linkTo', { title: note.title }),
      hint: note.folder || undefined,
      icon: <FileText size={14} />,
      onSelect: () => onLink(linkText)
    })),
    ...(links.length > 0 ? (['separator'] as MenuEntry[]) : []),
    { id: 'alias', label: t('alias.ofShort'), icon: <AtSign size={14} />, onSelect: onChooseNote },
    ...(onChooseHeading && headingLinks(vaultIndex).length > 0
      ? [{ id: 'heading', label: t('heading.choose'), icon: <Heading size={14} />, onSelect: onChooseHeading }]
      : []),
    ...(isKnownName(vaultIndex, label)
      ? []
      : [
          {
            id: 'plain',
            label: t('alias.asTyped', { name: label }),
            hint: t('links.missing'),
            icon: <Link2 size={14} />,
            onSelect: () => onLink(label)
          }
        ])
  ];
}
