import { useRef, useState } from 'react';
import { Check, ChevronDown, Plus, Trash2 } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageProvider';
import type { EditorSettings, NamedLinkStyle, PillFill, PillShape, PillStyle } from '../types/vault';
import { PILL_COLORS, pillAppearance, styleObject } from '../styles/themeColors';
import type { ThemeMode } from '../styles/themeColors';
import { SelectMenu } from './ui/SelectMenu';
import { Popover } from './ui/Popover';

const SHAPES: PillShape[] = ['pill', 'rounded', 'underline'];
const FILLS: PillFill[] = ['soft', 'solid', 'outline'];

/** A preview pill in a given style. */
export function StylePreview({ name, style, mode }: { name: string; style: PillStyle; mode: ThemeMode }) {
  const look = pillAppearance(style, mode);
  return (
    <span className={look.className} style={styleObject(look.style)}>
      {name}
    </span>
  );
}

interface LinkStyleRowProps {
  name: string;
  style: PillStyle;
  mode: ThemeMode;
  onChange: (patch: Partial<PillStyle>) => void;
  onRemove?: () => void;
  /** Hide the preview (when it is shown elsewhere). */
  compact?: boolean;
}

/** Shape, fill and colour of one link style, with a live preview. */
export function LinkStyleRow({ name, style, mode, onChange, onRemove, compact }: LinkStyleRowProps) {
  const { t } = useLanguage();
  return (
    <div className="nw-link-style-row">
      {!compact && <StylePreview name={name} style={style} mode={mode} />}
      <div className="nw-link-style-controls">
        <SelectMenu<PillShape>
          value={style.shape as PillShape}
          label={t('linkStyle.shapeFor', { group: name })}
          options={SHAPES.map((s) => ({ value: s, label: t(`linkStyle.shape.${s}`) }))}
          onChange={(shape) => onChange({ shape })}
        />
        <SelectMenu<PillFill>
          value={style.fill as PillFill}
          label={t('linkStyle.fillFor', { group: name })}
          options={FILLS.map((f) => ({ value: f, label: t(`linkStyle.fill.${f}`) }))}
          onChange={(fill) => onChange({ fill })}
        />
        <div className="nw-swatches" role="radiogroup" aria-label={t('linkStyle.colorFor', { group: name })}>
          {PILL_COLORS.map((c) => {
            const swatch = pillAppearance({ shape: 'pill', fill: 'solid', color: c }, mode);
            return (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={style.color === c}
                aria-label={t(`color.${c}`)}
                title={t(`color.${c}`)}
                className="nw-swatch"
                style={{ background: styleObject(swatch.style)['--pill-solid'] }}
                onClick={() => onChange({ color: c })}
              >
                {style.color === c && <Check size={11} />}
              </button>
            );
          })}
        </div>
        {onRemove && (
          <button
            type="button"
            className="nw-icon-btn"
            aria-label={t('linkStyle.remove', { group: name })}
            title={t('linkStyle.remove', { group: name })}
            onClick={onRemove}
          >
            <Trash2 size={14} />
          </button>
        )}
      </div>
    </div>
  );
}

/** "New style" name field; returns the name, or shows why it cannot be used. */
export function NewStyleForm({
  styles,
  onCreate,
  autoFocus
}: {
  styles: NamedLinkStyle[];
  onCreate: (name: string) => void;
  autoFocus?: boolean;
}) {
  const { t } = useLanguage();
  const [name, setName] = useState('');
  const [error, setError] = useState(false);
  return (
    <form
      className="nw-path-row"
      onSubmit={(e) => {
        e.preventDefault();
        e.stopPropagation();
        const clean = name.trim();
        if (!clean) return;
        if (styles.some((s) => s.name.toLowerCase() === clean.toLowerCase())) {
          setError(true);
          return;
        }
        onCreate(clean);
        setName('');
      }}
    >
      <input
        type="text"
        className="nw-minimal-input"
        value={name}
        autoFocus={autoFocus}
        placeholder={t('linkStyle.newGroup')}
        aria-label={t('linkStyle.newGroup')}
        aria-invalid={error || undefined}
        onChange={(e) => {
          setName(e.target.value);
          setError(false);
        }}
      />
      <button type="submit" className="nw-btn-ghost">
        <Plus size={13} aria-hidden="true" /> {t('linkStyle.add')}
      </button>
      {error && (
        <p className="nw-field-error" role="alert">
          {t('linkStyle.exists', { group: name.trim() })}
        </p>
      )}
    </form>
  );
}

/** The new style a name gets: a colour not used yet, so it stands apart from the others. */
export function newStyleFor(name: string, styles: NamedLinkStyle[]): NamedLinkStyle {
  const used = new Set(styles.map((s) => s.color));
  const color = PILL_COLORS.find((c) => c !== 'accent' && !used.has(c)) ?? 'slate';
  return { name, shape: 'pill', fill: 'soft', color };
}

interface LinkStylePickerProps {
  noteTitle: string;
  value: string | undefined;
  settings: EditorSettings;
  mode: ThemeMode;
  onPick: (style: string) => void;
  onSettingsChange: (next: EditorSettings) => void;
}

/**
 * Link style of a note, at the top of the note: pick one, create one, or change how the
 * current one looks — without opening Settings.
 */
export function LinkStylePicker({ noteTitle, value, settings, mode, onPick, onSettingsChange }: LinkStylePickerProps) {
  const { t } = useLanguage();
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const current = value ? settings.linkStyles.find((s) => s.name === value) : undefined;
  const currentStyle: PillStyle = current ?? settings.defaultLinkStyle;
  const currentName = value ?? t('linkStyle.default');

  const patchCurrent = (patch: Partial<PillStyle>) => {
    if (value && current) {
      onSettingsChange({
        ...settings,
        linkStyles: settings.linkStyles.map((s) => (s.name === value ? { ...s, ...patch } : s))
      });
    } else if (!value) {
      onSettingsChange({ ...settings, defaultLinkStyle: { ...settings.defaultLinkStyle, ...patch } });
    }
  };

  const options: Array<{ name: string | undefined; label: string; style: PillStyle }> = [
    { name: undefined, label: t('linkStyle.default'), style: settings.defaultLinkStyle },
    ...settings.linkStyles.map((s) => ({ name: s.name, label: s.name, style: s as PillStyle })),
    // A style written in the file but not set up yet still shows (with the default look).
    ...(value && !current ? [{ name: value, label: value, style: settings.defaultLinkStyle }] : [])
  ];

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="nw-select-trigger nw-group-picker"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t('linkStyle.groupFor', { title: noteTitle })}
        onClick={() => setOpen((o) => !o)}
      >
        <span
          className="nw-style-dot"
          aria-hidden="true"
          style={{ background: styleObject(pillAppearance({ ...currentStyle, fill: 'solid' }, mode).style)['--pill-solid'] }}
        />
        <span>{value ? value : t('linkStyle.defaultLabel')}</span>
        <ChevronDown size={13} aria-hidden="true" />
      </button>
      {open && (
        <Popover
          anchor={buttonRef.current}
          label={t('linkStyle.groupFor', { title: noteTitle })}
          align="end"
          className="nw-style-popover"
          onClose={() => setOpen(false)}
        >
          <div className="nw-style-options" role="radiogroup" aria-label={t('linkStyle.section')}>
            {options.map((o) => (
              <button
                key={o.name ?? ''}
                type="button"
                role="radio"
                aria-checked={o.name === value}
                className={`nw-style-option ${o.name === value ? 'is-active' : ''}`}
                onClick={() => onPick(o.name ?? '')}
              >
                <StylePreview name={o.label} style={o.style} mode={mode} />
                {o.name === value && <Check size={14} aria-hidden="true" />}
              </button>
            ))}
          </div>
          <div className="nw-style-edit">
            <p className="nw-style-edit-title">{t('linkStyle.editLook', { group: currentName })}</p>
            <LinkStyleRow name={currentName} style={currentStyle} mode={mode} onChange={patchCurrent} compact />
          </div>
          <NewStyleForm
            styles={settings.linkStyles}
            onCreate={(name) => {
              onSettingsChange({ ...settings, linkStyles: [...settings.linkStyles, newStyleFor(name, settings.linkStyles)] });
              onPick(name);
            }}
          />
        </Popover>
      )}
    </>
  );
}
