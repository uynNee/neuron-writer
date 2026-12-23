import type { SelectOption } from '../components/ui/SelectMenu';
import type { Translator } from '../i18n/messages';
import type { FontChoice } from '../types/vault';
import { fontStack } from './fontManager';
import type { FontFamilyOption } from './fontManager';

/** The user's own fonts, plus the chosen one when its file is missing. */
export function withUserFonts(
  builtIn: Array<SelectOption<FontChoice>>,
  families: FontFamilyOption[],
  value: FontChoice,
  t: Translator['t']
): Array<SelectOption<FontChoice>> {
  const options = [
    ...builtIn,
    ...families.map((f) => {
      const choice = `custom:${f.family}` as FontChoice;
      return { value: choice, label: f.family, style: { fontFamily: fontStack(choice) } };
    })
  ];
  return options.some((o) => o.value === value)
    ? options
    : [...options, { value, label: t('settings.fontMissing', { font: value.replace(/^custom:/, '') }) }];
}

/** Fonts for the writing area. */
export function editorFontOptions(families: FontFamilyOption[], value: FontChoice, t: Translator['t']) {
  return withUserFonts(
    [
      { value: 'inter', label: t('settings.fontInter'), style: { fontFamily: fontStack('inter') } },
      { value: 'serif', label: t('settings.serif'), style: { fontFamily: fontStack('serif') } },
      { value: 'mono', label: t('settings.mono'), style: { fontFamily: fontStack('mono') } }
    ],
    families,
    value,
    t
  );
}
