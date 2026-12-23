import { useMemo, useRef, useState } from 'react';
import { useLanguage } from '../i18n/LanguageProvider';
import type { MessageKey } from '../i18n/messages';
import { textStats } from '../core/textStats';
import type { TextStats } from '../core/textStats';
import { Popover } from './ui/Popover';

interface WordCountButtonProps {
  body: string;
  /** Text currently selected in the editor, if any. */
  selection: string | null;
  /** Extra rows for this kind of note, e.g. dialogue turns. */
  extraRows?: Array<{ label: string; value: number }>;
}

const ROWS: Array<[keyof TextStats, MessageKey]> = [
  ['words', 'stats.words'],
  ['characters', 'stats.characters'],
  ['charactersNoSpaces', 'stats.charactersNoSpaces'],
  ['paragraphs', 'stats.paragraphs'],
  ['lines', 'stats.lines']
];

/** The word count in the footer; selecting it shows every count in a small panel. */
export function WordCountButton({ body, selection, extraRows = [] }: WordCountButtonProps) {
  const { t, count, locale } = useLanguage();
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const all = useMemo(() => textStats(body), [body]);
  const selected = useMemo(() => (selection ? textStats(selection) : null), [selection]);
  const number = new Intl.NumberFormat(locale);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="nw-word-count"
        aria-expanded={open}
        aria-haspopup="dialog"
        title={t('stats.title')}
        onClick={() => setOpen((o) => !o)}
      >
        {selected
          ? t('stats.selectedWords', { selected: number.format(selected.words), total: number.format(all.words) })
          : count('editor.words', all.words)}
      </button>
      {open && (
        <Popover anchor={buttonRef.current} label={t('stats.title')} align="end" className="nw-stats" onClose={() => setOpen(false)}>
          <table>
            <thead>
              {selected ? (
                <tr>
                  <th scope="col">
                    <span className="nw-visually-hidden">{t('stats.title')}</span>
                  </th>
                  <th scope="col">{t('stats.selection')}</th>
                  <th scope="col">{t('stats.note')}</th>
                </tr>
              ) : (
                // With nothing selected there is one column of numbers: the heading names the
                // whole table, so it sits on the left above the labels.
                <tr>
                  <th scope="col" className="is-title">
                    {t('stats.note')}
                  </th>
                  <th scope="col">
                    <span className="nw-visually-hidden">{t('stats.title')}</span>
                  </th>
                </tr>
              )}
            </thead>
            <tbody>
              {ROWS.map(([key, label]) => (
                <tr key={key}>
                  <th scope="row">{t(label)}</th>
                  {selected && <td>{number.format(selected[key])}</td>}
                  <td>{number.format(all[key])}</td>
                </tr>
              ))}
              {extraRows.map((row) => (
                <tr key={row.label}>
                  <th scope="row">{row.label}</th>
                  {selected && <td>—</td>}
                  <td>{number.format(row.value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Popover>
      )}
    </>
  );
}
