import type { FontChoice } from '../types/vault';
import type { FontFileInfo } from '../storage/vaultStorage';

/** One font family found in the user's fonts folder, with the files that make it up. */
export interface FontFamilyOption {
  family: string;
  files: FontFileInfo[];
}

/**
 * Groups scanned font files by family. When a family ships a variable font, only the
 * variable files are kept: they already cover every weight, so static files would only
 * duplicate them.
 */
export function groupFontFiles(files: FontFileInfo[]): FontFamilyOption[] {
  const byFamily = new Map<string, FontFileInfo[]>();
  for (const file of files) {
    const list = byFamily.get(file.family) ?? [];
    list.push(file);
    byFamily.set(file.family, list);
  }
  return Array.from(byFamily, ([family, list]) => {
    const variable = list.filter((f) => f.variable);
    return { family, files: variable.length > 0 ? variable : list };
  }).sort((a, b) => a.family.localeCompare(b.family));
}

/** CSS family name for a user font; prefixed so it never shadows an installed font. */
export function userFontFamily(family: string): string {
  return `NW User ${family}`;
}

const loadedFiles = new Set<string>();

/** Registers a family's files with the document so CSS can use it. Safe to call repeatedly. */
export async function loadFontFamily(option: FontFamilyOption): Promise<void> {
  const desktop = window.neuronDesktop;
  if (!desktop) return;
  await Promise.all(
    option.files.map(async (file) => {
      if (loadedFiles.has(file.file)) return;
      const data = await desktop.readFont(file.file);
      const face = new FontFace(userFontFamily(option.family), data, {
        weight: file.variable ? '100 900' : String(file.weight),
        style: file.italic ? 'italic' : 'normal'
      });
      await face.load();
      document.fonts.add(face);
      loadedFiles.add(file.file);
    })
  );
}

const INTER = "'Inter Variable', 'Inter', 'Segoe UI', system-ui, sans-serif";

/** The CSS font stack for a font setting. */
export function fontStack(choice: FontChoice): string {
  switch (choice) {
    case 'inter':
      return INTER;
    case 'serif':
      // Cambria covers every Vietnamese letter; Georgia does not (tones render detached).
      return "Cambria, 'Times New Roman', serif";
    case 'mono':
      return "'Cascadia Mono', 'Cascadia Code', Consolas, monospace";
    case 'system':
      return "'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif";
    default:
      return `'${userFontFamily(choice.slice('custom:'.length))}', ${INTER}`;
  }
}

/** The family name inside a `custom:` choice, or null for built-in choices. */
export function customFamilyOf(choice: FontChoice): string | null {
  return choice.startsWith('custom:') ? choice.slice('custom:'.length) : null;
}
