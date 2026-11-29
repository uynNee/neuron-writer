import { useEffect, useRef, useState } from 'react';
import { Check, ExternalLink, FolderOpen, Plus, Trash2, X } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageProvider';
import type { MessageKey } from '../i18n/messages';
import { AboutSection } from './AboutSection';
import { LanguagePicker } from './LanguagePicker';
import { SelectMenu } from './ui/SelectMenu';
import type { SelectOption } from './ui/SelectMenu';
import type { EditorSettings, FontChoice, LinkGroup, PillFill, PillShape, PillStyle, ThemeId } from '../types/vault';
import { FONT_SIZE_RANGE, UI_ZOOM_RANGE } from '../types/vault';
import type { FontFamilyOption } from '../fonts/fontManager';
import { fontStack } from '../fonts/fontManager';
import type { FolderSelectionResult } from '../storage/vaultStorage';
import { PILL_COLORS, pillAppearance, styleObject } from '../styles/themeColors';

interface ThemeSettingsModalProps {
  settings: EditorSettings;
  onChange: (next: EditorSettings) => void;
  onClose: () => void;
  isDesktop: boolean;
  vaultPath: string;
  onPickVaultFolder: () => Promise<FolderSelectionResult | null>;
  onOpenVaultFolder: () => void;
  fontFamilies: FontFamilyOption[];
  fontScan: 'idle' | 'scanning' | 'done' | 'error';
  onPickFontFolder: () => void;
  onClearFontFolder: () => void;
  /** Section to bring into view when the dialog opens. */
  initialSection?: 'folder';
  /** Saves pending edits before an update closes the app; false if some could not be saved. */
  onBeforeUpdate: () => Promise<boolean>;
}

const THEMES: Array<{ id: ThemeId; label: MessageKey }> = [
  { id: 'blush-minimal', label: 'settings.light' },
  { id: 'velvet-rose', label: 'settings.dark' }
];

/** Accent presets: null is the hand-tuned default pink theme. */
const ACCENTS: Array<{ value: string | null; label: MessageKey; swatch: string }> = [
  { value: null, label: 'color.default', swatch: '#de5488' },
  { value: '#7c3aed', label: 'color.violet', swatch: '#7c3aed' },
  { value: '#2563eb', label: 'color.blue', swatch: '#2563eb' },
  { value: '#0d9488', label: 'color.teal', swatch: '#0d9488' },
  { value: '#d97706', label: 'color.amber', swatch: '#d97706' },
  { value: '#475569', label: 'color.slate', swatch: '#475569' }
];

const SHAPES: PillShape[] = ['pill', 'rounded', 'underline'];
const FILLS: PillFill[] = ['soft', 'solid', 'outline'];

export function ThemeSettingsModal({
  settings,
  onChange,
  onClose,
  isDesktop,
  vaultPath,
  onPickVaultFolder,
  onOpenVaultFolder,
  fontFamilies,
  fontScan,
  onPickFontFolder,
  onClearFontFolder,
  initialSection,
  onBeforeUpdate
}: ThemeSettingsModalProps) {
  const { t, count } = useLanguage();
  const folderRef = useRef<HTMLElement | null>(null);
  const [folderStatus, setFolderStatus] = useState<FolderSelectionResult | null>(null);
  const [newGroup, setNewGroup] = useState('');
  const mode = settings.theme === 'velvet-rose' ? 'dark' : 'light';
  const update = <K extends keyof EditorSettings>(key: K, value: EditorSettings[K]) => {
    onChange({ ...settings, [key]: value });
  };

  // Escape closes the dialog, like the quick switcher.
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

  useEffect(() => {
    if (initialSection === 'folder') {
      folderRef.current?.scrollIntoView({ block: 'start' });
      folderRef.current?.querySelector<HTMLElement>('button')?.focus();
    }
  }, [initialSection]);

  const customOptions: Array<SelectOption<FontChoice>> = fontFamilies.map((f) => ({
    value: `custom:${f.family}` as FontChoice,
    label: f.family,
    style: { fontFamily: fontStack(`custom:${f.family}`) }
  }));
  const withFallback = (options: Array<SelectOption<FontChoice>>, value: FontChoice) =>
    options.some((o) => o.value === value)
      ? options
      : [...options, { value, label: t('settings.fontMissing', { font: value.replace(/^custom:/, '') }) }];

  const editorFontOptions = withFallback(
    [
      { value: 'inter', label: t('settings.fontInter'), style: { fontFamily: fontStack('inter') } },
      { value: 'serif', label: t('settings.serif'), style: { fontFamily: fontStack('serif') } },
      { value: 'mono', label: t('settings.mono'), style: { fontFamily: fontStack('mono') } },
      ...customOptions
    ],
    settings.editorFont
  );
  const uiFontOptions = withFallback(
    [
      { value: 'inter', label: t('settings.fontInter'), style: { fontFamily: fontStack('inter') } },
      { value: 'system', label: t('settings.fontSystem'), style: { fontFamily: fontStack('system') } },
      ...customOptions
    ],
    settings.uiFont
  );

  const isPreset = ACCENTS.some((a) => a.value === settings.accentColor);

  // ---- Link styles -------------------------------------------------------------------
  const setGroup = (index: number, patch: Partial<LinkGroup>) =>
    update(
      'linkGroups',
      settings.linkGroups.map((g, i) => (i === index ? { ...g, ...patch } : g))
    );

  const styleRow = (
    key: string,
    name: string,
    style: PillStyle,
    onStyle: (patch: Partial<PillStyle>) => void,
    onRemove?: () => void
  ) => {
    const look = pillAppearance(style, mode);
    return (
      <div className="nw-link-style-row" key={key}>
        <span className={look.className} style={styleObject(look.style)}>
          {name}
        </span>
        <div className="nw-link-style-controls">
          <SelectMenu<PillShape>
            value={style.shape as PillShape}
            label={t('linkStyle.shapeFor', { group: name })}
            options={SHAPES.map((s) => ({ value: s, label: t(`linkStyle.shape.${s}`) }))}
            onChange={(shape) => onStyle({ shape })}
          />
          <SelectMenu<PillFill>
            value={style.fill as PillFill}
            label={t('linkStyle.fillFor', { group: name })}
            options={FILLS.map((f) => ({ value: f, label: t(`linkStyle.fill.${f}`) }))}
            onChange={(fill) => onStyle({ fill })}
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
                  onClick={() => onStyle({ color: c })}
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
  };

  return (
    <div className="nw-modal-backdrop" onClick={onClose}>
      <div
        className="nw-modal nw-settings-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="nw-modal-header">
          <h2 id="settings-modal-title">{t('settings.title')}</h2>
          <button
            type="button"
            className="nw-icon-btn"
            onClick={onClose}
            aria-label={t('common.close')}
            title={t('common.close')}
            autoFocus={!initialSection}
          >
            <X size={16} />
          </button>
        </div>

        <div className="nw-settings-body">
          <section className="nw-setting-section">
            <h3>{t('settings.sectionLook')}</h3>
            <div className="nw-setting-row">
              <span className="nw-setting-label" id="settings-theme">{t('settings.theme')}</span>
              <div className="nw-segmented" role="radiogroup" aria-labelledby="settings-theme">
                {THEMES.map((theme) => (
                  <button
                    key={theme.id}
                    type="button"
                    role="radio"
                    aria-checked={settings.theme === theme.id}
                    className={`nw-seg-btn ${settings.theme === theme.id ? 'is-active' : ''}`}
                    onClick={() => update('theme', theme.id)}
                  >
                    {t(theme.label)}
                  </button>
                ))}
              </div>
            </div>

            <div className="nw-setting-row">
              <span className="nw-setting-label" id="settings-accent">{t('settings.accent')}</span>
              <div className="nw-swatches" role="radiogroup" aria-labelledby="settings-accent">
                {ACCENTS.map((a) => (
                  <button
                    key={a.label}
                    type="button"
                    role="radio"
                    aria-checked={settings.accentColor === a.value}
                    aria-label={t(a.label)}
                    title={t(a.label)}
                    className="nw-swatch is-large"
                    style={{ background: a.swatch }}
                    onClick={() => update('accentColor', a.value)}
                  >
                    {settings.accentColor === a.value && <Check size={13} />}
                  </button>
                ))}
                <label
                  className={`nw-swatch is-large is-custom ${!isPreset ? 'is-checked' : ''}`}
                  title={t('color.custom')}
                  style={!isPreset && settings.accentColor ? { background: settings.accentColor } : undefined}
                >
                  <input
                    type="color"
                    aria-label={t('color.custom')}
                    value={settings.accentColor ?? '#de5488'}
                    onChange={(e) => update('accentColor', e.target.value)}
                  />
                  {!isPreset ? <Check size={13} /> : <Plus size={13} />}
                </label>
              </div>
            </div>
            <p className="nw-setting-help">{t('settings.accentHelp')}</p>

            <LanguagePicker />
            <div className="nw-setting-row">
              <span className="nw-setting-label">{t('settings.uiFont')}</span>
              <SelectMenu
                value={settings.uiFont}
                options={uiFontOptions}
                label={t('settings.uiFont')}
                onChange={(v) => update('uiFont', v)}
              />
            </div>
            <div className="nw-setting-row is-range">
              <label htmlFor="settings-ui-zoom">
                {t('settings.uiZoom')} <strong>{Math.round(settings.uiZoom * 100)}%</strong>
              </label>
              <input
                type="range"
                id="settings-ui-zoom"
                min={UI_ZOOM_RANGE.min * 100}
                max={UI_ZOOM_RANGE.max * 100}
                step={10}
                value={Math.round(settings.uiZoom * 100)}
                onChange={(e) => update('uiZoom', Number(e.target.value) / 100)}
              />
            </div>
          </section>

          <section className="nw-setting-section">
            <h3>{t('settings.sectionEditor')}</h3>
            <div className="nw-setting-row">
              <span className="nw-setting-label">{t('settings.editorFont')}</span>
              <SelectMenu
                value={settings.editorFont}
                options={editorFontOptions}
                label={t('settings.editorFont')}
                onChange={(v) => update('editorFont', v)}
              />
            </div>
            <div className="nw-setting-row is-range">
              <label htmlFor="settings-font-size">
                {t('settings.fontSize')} <strong>{settings.fontSize}px</strong>
              </label>
              <input
                type="range"
                id="settings-font-size"
                min={FONT_SIZE_RANGE.min}
                max={FONT_SIZE_RANGE.max}
                value={settings.fontSize}
                aria-describedby="settings-font-size-help"
                onChange={(e) => update('fontSize', Number(e.target.value))}
              />
              <p id="settings-font-size-help" className="nw-setting-help">{t('settings.fontSizeHelp')}</p>
            </div>
            <div className="nw-setting-row is-range">
              <label htmlFor="settings-line-width">
                {t('settings.lineWidth')}{' '}
                <strong>{t('settings.lineWidthValue', { count: settings.lineWidthCh })}</strong>
              </label>
              <input
                type="range"
                id="settings-line-width"
                min={56}
                max={82}
                value={settings.lineWidthCh}
                onChange={(e) => update('lineWidthCh', Number(e.target.value))}
              />
            </div>
          </section>

          <section className="nw-setting-section">
            <h3>{t('linkStyle.section')}</h3>
            <p className="nw-setting-help">{t('linkStyle.help')}</p>
            {styleRow('default', t('linkStyle.ungrouped'), settings.defaultLinkStyle, (patch) =>
              update('defaultLinkStyle', { ...settings.defaultLinkStyle, ...patch })
            )}
            {settings.linkGroups.map((group, i) =>
              styleRow(`group-${i}`, group.name, group, (patch) => setGroup(i, patch), () =>
                update(
                  'linkGroups',
                  settings.linkGroups.filter((_, j) => j !== i)
                )
              )
            )}
            <form
              className="nw-path-row"
              onSubmit={(e) => {
                e.preventDefault();
                const name = newGroup.trim();
                if (!name || settings.linkGroups.some((g) => g.name.toLowerCase() === name.toLowerCase())) return;
                update('linkGroups', [...settings.linkGroups, { name, shape: 'pill', fill: 'soft', color: 'slate' }]);
                setNewGroup('');
              }}
            >
              <input
                type="text"
                className="nw-minimal-input"
                value={newGroup}
                placeholder={t('linkStyle.newGroup')}
                aria-label={t('linkStyle.newGroup')}
                onChange={(e) => setNewGroup(e.target.value)}
              />
              <button type="submit" className="nw-btn-ghost">
                <Plus size={13} aria-hidden="true" /> {t('linkStyle.add')}
              </button>
            </form>
          </section>

          {isDesktop && (
            <section className="nw-setting-section">
              <h3>{t('settings.sectionFonts')}</h3>
              <p className="nw-setting-help">{t('settings.fontFolderHelp')}</p>
              <div className="nw-path-row">
                <code className="nw-path" title={settings.fontFolder || undefined}>
                  {settings.fontFolder || t('settings.fontFolderNone')}
                </code>
                <button type="button" className="nw-btn-ghost" onClick={onPickFontFolder}>
                  <FolderOpen size={13} aria-hidden="true" /> {t('onboarding.browse')}
                </button>
                {settings.fontFolder && (
                  <button type="button" className="nw-btn-ghost" onClick={onClearFontFolder}>
                    {t('settings.fontFolderClear')}
                  </button>
                )}
              </div>
              {settings.fontFolder && (
                <p className={`nw-vault-feedback ${fontScan === 'error' ? 'is-error' : ''}`} role="status">
                  {fontScan === 'scanning'
                    ? t('settings.fontScanning')
                    : fontScan === 'error'
                      ? t('settings.fontScanError')
                      : count('settings.fontFound', fontFamilies.length)}
                </p>
              )}
            </section>
          )}

          {isDesktop && (
            <section className="nw-setting-section" ref={folderRef}>
              <h3>{t('onboarding.folder')}</h3>
              <p className="nw-setting-help">{t('onboarding.folderHelp')}</p>
              <div className="nw-path-row">
                <code className="nw-path" title={vaultPath}>{vaultPath}</code>
                <button
                  type="button"
                  className="nw-btn-ghost"
                  onClick={async () => {
                    setFolderStatus(null);
                    const res = await onPickVaultFolder();
                    if (res) setFolderStatus(res);
                  }}
                >
                  <FolderOpen size={13} aria-hidden="true" /> {t('settings.changeFolder')}
                </button>
                <button type="button" className="nw-btn-ghost" onClick={onOpenVaultFolder}>
                  <ExternalLink size={13} aria-hidden="true" /> {t('settings.openFolder')}
                </button>
              </div>
              {folderStatus && (
                <p className={`nw-vault-feedback ${folderStatus.ok ? 'is-ok' : 'is-error'}`} role="status">
                  {folderStatus.ok ? t('onboarding.folderSet') : t(`folder.error.${folderStatus.error}`)}
                </p>
              )}
            </section>
          )}

          <AboutSection onBeforeUpdate={onBeforeUpdate} />
        </div>
      </div>
    </div>
  );
}
