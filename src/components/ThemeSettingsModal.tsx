import { useEffect, useRef, useState } from 'react';
import { Check, ExternalLink, FolderOpen, Plus, X } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageProvider';
import type { MessageKey } from '../i18n/messages';
import { AboutSection } from './AboutSection';
import { LanguagePicker } from './LanguagePicker';
import { SelectMenu } from './ui/SelectMenu';
import type { EditorSettings, MotionSetting, ThemeId } from '../types/vault';
import { FONT_SIZE_RANGE, UI_ZOOM_RANGE } from '../types/vault';
import type { FontFamilyOption } from '../fonts/fontManager';
import { fontStack } from '../fonts/fontManager';
import { editorFontOptions, withUserFonts } from '../fonts/fontOptions';
import { LineHeightRow } from './EditBar';
import type { FolderSelectionResult } from '../storage/vaultStorage';
import { LinkStyleRow, NewStyleForm, newStyleFor } from './LinkStyleControls';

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

const MOTIONS: Array<{ id: MotionSetting; label: MessageKey }> = [
  { id: 'system', label: 'settings.motionSystem' },
  { id: 'on', label: 'settings.motionOn' },
  { id: 'off', label: 'settings.motionOff' }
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

  const editorFonts = editorFontOptions(fontFamilies, settings.editorFont, t);
  const uiFontOptions = withUserFonts(
    [
      { value: 'inter', label: t('settings.fontInter'), style: { fontFamily: fontStack('inter') } },
      { value: 'system', label: t('settings.fontSystem'), style: { fontFamily: fontStack('system') } }
    ],
    fontFamilies,
    settings.uiFont,
    t
  );

  const isPreset = ACCENTS.some((a) => a.value === settings.accentColor);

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

            <div className="nw-setting-row">
              <span className="nw-setting-label" id="settings-motion">{t('settings.motion')}</span>
              <div className="nw-segmented" role="radiogroup" aria-labelledby="settings-motion">
                {MOTIONS.map(({ id, label }) => (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={settings.motion === id}
                    className={`nw-seg-btn ${settings.motion === id ? 'is-active' : ''}`}
                    onClick={() => update('motion', id)}
                  >
                    {t(label)}
                  </button>
                ))}
              </div>
            </div>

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
            {isDesktop && (
              <div className="nw-setting-row nw-font-folder-row">
                <span className="nw-setting-label">{t('settings.customFonts')}</span>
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
              </div>
            )}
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
                options={editorFonts}
                label={t('settings.editorFont')}
                onChange={(v) => update('editorFont', v)}
              />
            </div>
            <div className="nw-setting-row is-range">
              <label htmlFor="settings-font-size">
                <span>
                  {t('settings.fontSize')}
                  <span className="nw-setting-hint">(Ctrl + / −)</span>
                </span>
                <strong>{settings.fontSize}px</strong>
              </label>
              <input
                type="range"
                id="settings-font-size"
                min={FONT_SIZE_RANGE.min}
                max={FONT_SIZE_RANGE.max}
                value={settings.fontSize}
                onChange={(e) => update('fontSize', Number(e.target.value))}
              />
            </div>
            <LineHeightRow id="settings-line-height" value={settings.lineHeight} onChange={(v) => update('lineHeight', v)} />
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
            <LinkStyleRow
              name={t('linkStyle.defaultSetting')}
              style={settings.defaultLinkStyle}
              mode={mode}
              onChange={(patch) => update('defaultLinkStyle', { ...settings.defaultLinkStyle, ...patch })}
            />
            {settings.linkStyles.map((style, i) => (
              <LinkStyleRow
                key={style.name}
                name={style.name}
                style={style}
                mode={mode}
                onChange={(patch) =>
                  update('linkStyles', settings.linkStyles.map((s, j) => (j === i ? { ...s, ...patch } : s)))
                }
                onRemove={() => update('linkStyles', settings.linkStyles.filter((_, j) => j !== i))}
              />
            ))}
            <NewStyleForm
              styles={settings.linkStyles}
              onCreate={(name) => update('linkStyles', [...settings.linkStyles, newStyleFor(name, settings.linkStyles)])}
            />
          </section>

          {isDesktop && (
            <section className="nw-setting-section" ref={folderRef}>
              <h3>{t('onboarding.folder')}</h3>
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
