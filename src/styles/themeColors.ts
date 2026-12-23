/**
 * Colour system.
 *
 * Every theme is described by two choices: light or dark, and one accent colour. All other
 * colours (backgrounds, text, borders, pills) are derived from the accent's hue in OKLCH,
 * a colour space where lightness behaves predictably, and then nudged until they meet
 * WCAG contrast targets. The default pink theme keeps its hand-tuned values in themes.css;
 * a custom accent replaces them with the tokens built here.
 */

export type ThemeMode = 'light' | 'dark';

type Rgb = [number, number, number];

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const fromLinear = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

function oklchToLinearRgb(L: number, C: number, hDeg: number): Rgb {
  const h = (hDeg * Math.PI) / 180;
  const a = C * Math.cos(h);
  const b = C * Math.sin(h);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s
  ];
}

const inGamut = (rgb: Rgb) => rgb.every((c) => c >= -0.0001 && c <= 1.0001);

/** OKLCH → #rrggbb. Chroma is reduced until the colour fits in sRGB. */
export function oklch(L: number, C: number, h: number): string {
  let lo = 0;
  let hi = C;
  let rgb = oklchToLinearRgb(L, C, h);
  if (!inGamut(rgb)) {
    for (let i = 0; i < 20; i++) {
      const mid = (lo + hi) / 2;
      if (inGamut(oklchToLinearRgb(L, mid, h))) lo = mid;
      else hi = mid;
    }
    rgb = oklchToLinearRgb(L, lo, h);
  }
  return `#${rgb
    .map((c) => Math.round(clamp01(fromLinear(clamp01(c))) * 255).toString(16).padStart(2, '0'))
    .join('')}`;
}

function hexToRgb(hex: string): Rgb {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.replace(/./g, (c) => c + c) : clean;
  const n = parseInt(full.slice(0, 6), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255) as Rgb;
}

/** #rrggbb → OKLCH { L, C, h }. */
export function toOklch(hex: string): { L: number; C: number; h: number } {
  const [r, g, b] = hexToRgb(hex).map(toLinear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const h = ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360;
  return { L, C: Math.hypot(A, B), h };
}

function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map(toLinear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2 contrast ratio between two colours. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Moves lightness (darker on light backgrounds, lighter on dark ones) until contrast is met. */
function readable(L: number, C: number, h: number, backgrounds: string[], min: number, mode: ThemeMode): string {
  let l = L;
  for (let i = 0; i < 60; i++) {
    const colour = oklch(l, C, h);
    if (backgrounds.every((bg) => contrast(colour, bg) >= min)) return colour;
    l += mode === 'light' ? -0.01 : 0.01;
    if (l <= 0 || l >= 1) break;
  }
  return mode === 'light' ? '#000000' : '#ffffff';
}

const alpha = (hex: string, a: number) => {
  const [r, g, b] = hexToRgb(hex).map((v) => Math.round(v * 255));
  return `rgba(${r}, ${g}, ${b}, ${a})`;
};

export type ThemeTokens = Record<string, string>;

/** Delete buttons stay red so they read as dangerous, whatever the accent. */
const DANGER_HUE = 18;

/**
 * Tokens shared by both modes: the delete colour and its text, the error toast, the action
 * on the dark/light toast, two companion hues and the dialog backdrop. Every text/background
 * pair here meets WCAG AA (4.5:1).
 */
function supportTokens(mode: ThemeMode, h: number, canvas: string, toastBg: string, textPrimary: string): ThemeTokens {
  const light = mode === 'light';
  const danger = readable(light ? 0.5 : 0.75, 0.17, DANGER_HUE, [canvas], 4.5, mode);
  const onDanger = contrast('#ffffff', danger) >= 4.5 ? '#ffffff' : canvas;
  // The error toast always carries white text.
  const dangerStrong = readable(0.5, 0.17, DANGER_HUE, ['#ffffff'], 4.5, 'light');
  // The toast is the opposite of the page (dark on light), so its action uses the other mode.
  const toastAction = readable(light ? 0.82 : 0.45, 0.12, h, [toastBg], 4.5, light ? 'dark' : 'light');
  const lilac = readable(light ? 0.55 : 0.75, 0.09, (h + 300) % 360, [canvas], 4.5, mode);
  const peach = readable(light ? 0.6 : 0.8, 0.12, (h + 40) % 360, [canvas], 3, mode);
  return {
    danger,
    'danger-strong': dangerStrong,
    'on-danger': onDanger,
    'toast-action': toastAction,
    'accent-lilac': lilac,
    'accent-lilac-soft': alpha(lilac, light ? 0.13 : 0.16),
    'accent-peach': peach,
    'accent-peach-soft': alpha(peach, light ? 0.13 : 0.16),
    'backdrop-bg': light ? alpha(textPrimary, 0.35) : 'rgba(0, 0, 0, 0.5)'
  };
}

/**
 * All colour tokens for a light or dark theme built around one accent colour.
 * Keys are CSS custom property names without the leading dashes.
 */
export function buildTheme(mode: ThemeMode, accentHex: string): ThemeTokens {
  const accent = toOklch(accentHex);
  const h = accent.h;
  const tint = Math.min(accent.C, 0.16);
  // Neutral surfaces carry a hint of the accent hue (none for a grey accent).
  const n = (L: number, c: number) => oklch(L, Math.min(c, tint), h);

  if (mode === 'light') {
    const canvas = n(0.993, 0.004);
    const sidebar = n(0.972, 0.012);
    const elevated = '#ffffff';
    const pill = n(0.945, 0.025);
    const accentColour = readable(Math.min(Math.max(accent.L, 0.45), 0.62), Math.min(accent.C, 0.19), h, [canvas, sidebar], 4.5, 'light');
    const a = toOklch(accentColour);
    const textPrimary = readable(0.24, 0.02, h, [canvas, sidebar, pill], 12, 'light');
    return {
      ...supportTokens('light', h, canvas, textPrimary, textPrimary),
      'bg-canvas': canvas,
      'bg-sidebar': sidebar,
      'bg-elevated': elevated,
      'bg-pill': pill,
      'bg-pill-hover': n(0.915, 0.04),
      'bg-active': n(0.905, 0.06),
      'border-hairline': n(0.925, 0.018),
      'border-focus': n(0.8, 0.07),
      'text-primary': textPrimary,
      'text-secondary': readable(0.42, 0.03, h, [canvas, sidebar, pill], 6, 'light'),
      'text-muted': readable(0.53, 0.03, h, [canvas, sidebar, pill], 4.5, 'light'),
      accent: accentColour,
      'accent-hover': oklch(Math.max(0, a.L - 0.06), a.C, h),
      'accent-soft': alpha(accentColour, 0.12),
      'on-accent': contrast('#ffffff', accentColour) >= 4.5 ? '#ffffff' : n(0.2, 0.02),
      'highlight-bg': alpha(accentColour, 0.2),
      'shadow-float': `0 12px 34px ${alpha(oklch(0.45, 0.08, h), 0.12)}`
    };
  }

  const canvas = n(0.19, 0.01);
  const sidebar = n(0.215, 0.012);
  const elevated = n(0.24, 0.014);
  const pill = n(0.27, 0.02);
  const accentColour = readable(Math.max(accent.L, 0.72), Math.min(accent.C, 0.16), h, [canvas, sidebar, elevated], 4.5, 'dark');
  const a = toOklch(accentColour);
  const textPrimary = readable(0.95, 0.01, h, [canvas, sidebar, pill], 12, 'dark');
  return {
    ...supportTokens('dark', h, canvas, textPrimary, textPrimary),
    'bg-canvas': canvas,
    'bg-sidebar': sidebar,
    'bg-elevated': elevated,
    'bg-pill': pill,
    'bg-pill-hover': n(0.31, 0.03),
    'bg-active': n(0.34, 0.05),
    'border-hairline': n(0.28, 0.015),
    'border-focus': n(0.48, 0.07),
    'text-primary': textPrimary,
    'text-secondary': readable(0.82, 0.025, h, [canvas, sidebar, pill], 6, 'dark'),
    'text-muted': readable(0.68, 0.025, h, [canvas, sidebar, pill], 4.5, 'dark'),
    accent: accentColour,
    'accent-hover': oklch(Math.min(1, a.L + 0.05), a.C, h),
    'accent-soft': alpha(accentColour, 0.16),
    'on-accent': contrast(canvas, accentColour) >= 4.5 ? canvas : '#000000',
    'highlight-bg': alpha(accentColour, 0.25),
    'shadow-float': '0 16px 40px rgba(0, 0, 0, 0.45)'
  };
}

// ---- Link pills -----------------------------------------------------------------------------

/**
 * Class names and inline colour variables for a link pill in a given style
 * (shape: pill / rounded / underline; fill: soft / solid / outline).
 */
export function pillAppearance(
  style: { shape: string; fill: string; color: string },
  mode: ThemeMode
): { className: string; style: string } {
  const color = (PILL_COLORS as readonly string[]).includes(style.color) ? (style.color as PillColor) : 'accent';
  const c = pillColors(color, mode);
  return {
    className: `cm-wikilink-pill shape-${style.shape} fill-${style.fill}`,
    style: `--pill-fg:${c.fg};--pill-soft:${c.soft};--pill-solid:${c.solid};--pill-on-solid:${c.onSolid}`
  };
}

/** Parses "a:b;c:d" into a React style object (for previews outside the editor). */
export function styleObject(css: string): Record<string, string> {
  return Object.fromEntries(
    css
      .split(';')
      .filter(Boolean)
      .map((pair) => {
        const i = pair.indexOf(':');
        return [pair.slice(0, i), pair.slice(i + 1)];
      })
  );
}

// ---- Link pill colours ---------------------------------------------------------------------

/** Colours offered for link pills; each works in both light and dark mode. */
export const PILL_COLORS = ['accent', 'rose', 'violet', 'blue', 'teal', 'amber', 'slate'] as const;
export type PillColor = (typeof PILL_COLORS)[number];

const PILL_HUES: Record<Exclude<PillColor, 'accent'>, { h: number; c: number }> = {
  rose: { h: 0, c: 0.16 },
  violet: { h: 305, c: 0.14 },
  blue: { h: 250, c: 0.14 },
  teal: { h: 190, c: 0.1 },
  amber: { h: 70, c: 0.14 },
  slate: { h: 260, c: 0.03 }
};

/**
 * Text, soft background, solid background and on-solid text for a pill colour.
 * `accent` follows the current theme through CSS variables.
 */
export function pillColors(color: PillColor, mode: ThemeMode): { fg: string; soft: string; solid: string; onSolid: string } {
  if (color === 'accent') {
    return { fg: 'var(--accent)', soft: 'var(--accent-soft)', solid: 'var(--accent)', onSolid: 'var(--on-accent)' };
  }
  const { h, c } = PILL_HUES[color];
  const bg = mode === 'light' ? '#fffbfd' : '#191316';
  const fg = readable(mode === 'light' ? 0.5 : 0.78, c, h, [bg], 4.5, mode);
  const solid = oklch(mode === 'light' ? 0.52 : 0.72, c, h);
  return {
    fg,
    soft: alpha(fg, mode === 'light' ? 0.13 : 0.18),
    solid,
    onSolid: contrast('#ffffff', solid) >= 4.5 ? '#ffffff' : '#1a1418'
  };
}
