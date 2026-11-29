import vi from './vi.json';
import en from './en.json';

export type Locale = 'vi' | 'en';
export type MessageKey = keyof typeof vi | keyof typeof en;
type Catalog = Record<MessageKey, string>;
type MessageValues = Record<string, string | number>;

const catalogs = { vi, en } satisfies Record<Locale, Catalog>;

export const DEFAULT_LOCALE: Locale = 'vi';

export function isLocale(value: unknown): value is Locale {
  return value === 'vi' || value === 'en';
}

export type Translator = ReturnType<typeof createTranslator>;

/** Message keys that come in `.one` / `.other` pairs. */
export type PluralKey = {
  [K in MessageKey]: K extends `${infer Base}.one` ? Base : never;
}[MessageKey];

// Placeholder speaker names ("Người nói A", "Speaker B"…) in every locale. They are not
// characters, so they must never become links or Neuron cards.
const DEFAULT_SPEAKER_NAMES = new Set(
  Object.values(catalogs).flatMap((catalog) =>
    [catalog['dialogue.speakerA'], catalog['dialogue.speakerB']].map((name) => name.toLowerCase())
  )
);

export function isDefaultSpeakerName(name: string): boolean {
  return DEFAULT_SPEAKER_NAMES.has(name.trim().toLowerCase());
}

export function createTranslator(locale: Locale) {
  const messages = catalogs[locale];
  const numbers = new Intl.NumberFormat(locale);
  const plurals = new Intl.PluralRules(locale);
  const t = (key: MessageKey, values: MessageValues = {}) =>
    messages[key].replace(/\{(\w+)\}/g, (placeholder, name: string) => {
      const value = values[name];
      if (typeof value === 'number') return numbers.format(value);
      return value ?? placeholder;
    });

  return {
    t,
    /** Picks `<key>.one` or `<key>.other` for `count` and fills `{count}` and other values. */
    count: (key: PluralKey, count: number, values: MessageValues = {}) =>
      t(`${key}.${plurals.select(count) === 'one' ? 'one' : 'other'}` as MessageKey, {
        ...values,
        count
      })
  };
}
