import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { createTranslator, DEFAULT_LOCALE, isLocale } from './messages';
import type { Locale } from './messages';

const LANGUAGE_SETTING = 'neuron_writer_language';

const LanguageContext = createContext({
  locale: DEFAULT_LOCALE,
  setLocale: (_locale: Locale) => {},
  ...createTranslator(DEFAULT_LOCALE)
});

function loadLocale(): Locale {
  try {
    const saved = localStorage.getItem(LANGUAGE_SETTING);
    if (isLocale(saved)) return saved;
  } catch {
    // The app can still use its default when storage is unavailable.
  }
  return DEFAULT_LOCALE;
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [locale, setLocale] = useState(loadLocale);
  const value = useMemo(() => ({ locale, setLocale, ...createTranslator(locale) }), [locale]);

  useEffect(() => {
    document.documentElement.lang = locale;
    try {
      localStorage.setItem(LANGUAGE_SETTING, locale);
    } catch {
      // The selected language remains active for this session.
    }
  }, [locale]);

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage() {
  return useContext(LanguageContext);
}
