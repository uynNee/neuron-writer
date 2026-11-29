import { useLanguage } from '../i18n/LanguageProvider';
import type { Locale } from '../i18n/messages';

const LANGUAGES: Array<{ locale: Locale; label: string }> = [
  { locale: 'vi', label: 'Tiếng Việt' },
  { locale: 'en', label: 'English' }
];

/** Two-option language switch; each name is written in its own language. */
export function LanguagePicker() {
  const { locale, setLocale, t } = useLanguage();

  return (
    <div className="nw-setting-row nw-language-picker">
      <span className="nw-setting-label" id="language-label">{t('settings.language')}</span>
      <div className="nw-segmented" role="radiogroup" aria-labelledby="language-label">
        {LANGUAGES.map((option) => (
          <button
            key={option.locale}
            type="button"
            role="radio"
            lang={option.locale}
            aria-checked={locale === option.locale}
            className={`nw-seg-btn ${locale === option.locale ? 'is-active' : ''}`}
            onClick={() => setLocale(option.locale)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}
