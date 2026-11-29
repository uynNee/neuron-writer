/**
 * `context` is the default note type ("Ghi chú" / "Note"); `dialogue` is the turn-by-turn
 * composer. Older files may say `flow: neuron`; they are read as `context`.
 */
export type WritingFlow = 'context' | 'dialogue';

export type ThemeId = 'blush-minimal' | 'velvet-rose';

/**
 * A font setting: a built-in choice, or `custom:<family>` for a font loaded from the
 * user's fonts folder.
 */
export type FontChoice = 'inter' | 'serif' | 'mono' | 'system' | `custom:${string}`;

export interface NoteFrontmatter {
  flow: WritingFlow;
  speakers: string[];
  tags: string[];
  summary?: string;
  /** Link group (e.g. "Nhân vật", "Địa điểm"); decides how links to this note look. */
  group?: string;
}

export interface NoteFile {
  id: string; // normalized lowercase key without .md
  title: string; // display title without .md
  filename: string; // e.g., "Cuộc gặp trên sân thượng.md"
  body: string; // clean writing body ONLY (no raw YAML frontmatter shown to user)
  content: string; // full serialized .md file for disk storage
  updatedAt: number;
  frontmatter: NoteFrontmatter;
}

export interface DialogueTurn {
  id: string;
  speaker: string; // empty string if isContextLine === true
  cue?: string; // optional subtle emotion/tone note like "cười nhạt"
  text: string;
  isContextLine?: boolean;
  contextStyle?: 'quote' | 'plain'; // preserves plain Markdown headings/lists vs explicit > quote context
  /**
   * Set by the parser: the turn's original Markdown and the text before it. An unchanged
   * turn is written back exactly from this, so editing one line never rewrites the rest.
   */
  source?: { raw: string; separator: string; signature: string };
}

export interface WikiLink {
  raw: string;
  target: string;
  targetId: string;
  heading?: string;
  alias?: string;
  from: number;
  to: number;
  line: number;
}

export interface BacklinkMatch {
  sourceId: string;
  sourceTitle: string;
  sourceFlow: WritingFlow;
  line: number;
  snippet: string;
}

export interface UnlinkedMention {
  sourceId: string;
  sourceTitle: string;
  sourceFlow: WritingFlow;
  line: number;
  from: number;
  to: number;
  snippet: string;
  matchedText: string;
}

export interface HeadingItem {
  level: number;
  text: string;
  line: number;
}

export interface VaultGraphNode {
  id: string;
  title: string;
  flow: WritingFlow | 'ghost';
  degree: number;
}

export interface VaultGraphEdge {
  source: string;
  target: string;
}

export interface VaultIndex {
  notesById: Map<string, NoteFile>;
  forwardLinks: Map<string, WikiLink[]>;
  backlinks: Map<string, BacklinkMatch[]>;
  tags: Map<string, Set<string>>;
  headingsByNote: Map<string, HeadingItem[]>;
  ghostTargets: Map<string, string>;
}

export interface EditorSettings {
  theme: ThemeId;
  /** Font of the writing area. */
  editorFont: FontChoice;
  /** Font of menus, lists and buttons. */
  uiFont: FontChoice;
  /** Folder whose .ttf/.otf/.woff/.woff2 files are offered as fonts ('' = none). */
  fontFolder: string;
  /** Base size of the writing area, in px. Headings and emphasis scale from it (em). */
  fontSize: number;
  lineHeight: number;
  lineWidthCh: number;
  /** Custom accent colour (#rrggbb), or null for the default pink theme. */
  accentColor: string | null;
  /** Zoom of the whole window, 0.8–1.5. */
  uiZoom: number;
  /** Look of links to notes without a group. */
  defaultLinkStyle: PillStyle;
  /** Link groups and their look; empty until first use (filled with localized presets). */
  linkGroups: LinkGroup[];
}

export type PillShape = 'pill' | 'rounded' | 'underline';
export type PillFill = 'soft' | 'solid' | 'outline';

export interface PillStyle {
  shape: PillShape;
  fill: PillFill;
  /** A name from PILL_COLORS in src/styles/themeColors.ts. */
  color: string;
}

export interface LinkGroup extends PillStyle {
  name: string;
}

export const FONT_SIZE_RANGE = { min: 12, max: 28, default: 16 } as const;
export const UI_ZOOM_RANGE = { min: 0.8, max: 1.5, default: 1 } as const;

export const DEFAULT_SETTINGS: EditorSettings = {
  theme: 'blush-minimal',
  editorFont: 'inter',
  uiFont: 'inter',
  fontFolder: '',
  fontSize: FONT_SIZE_RANGE.default,
  lineHeight: 1.75,
  lineWidthCh: 66,
  accentColor: null,
  uiZoom: UI_ZOOM_RANGE.default,
  defaultLinkStyle: { shape: 'pill', fill: 'soft', color: 'accent' },
  linkGroups: []
};

/** Reads saved settings, including the pre-0.3 `fontFamily: 'sans' | 'serif' | 'mono'` field. */
export function migrateSettings(raw: Record<string, unknown>): EditorSettings {
  const next = { ...DEFAULT_SETTINGS, ...raw } as EditorSettings & { fontFamily?: string };
  if (!raw.editorFont && typeof raw.fontFamily === 'string') {
    next.editorFont = raw.fontFamily === 'serif' || raw.fontFamily === 'mono' ? raw.fontFamily : 'inter';
  }
  delete next.fontFamily;
  return next;
}
