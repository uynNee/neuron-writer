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

/** Another name for the person, place or idea a note is about. */
export interface NoteAlias {
  name: string;
  /** Who uses this name (speaker names); empty when everyone does. */
  by: string[];
}

export interface NoteFrontmatter {
  flow: WritingFlow;
  speakers: string[];
  tags: string[];
  summary?: string;
  /**
   * Link style (e.g. "Nhân vật", "Địa điểm"): how links to this note look. Saved as
   * `linkStyle:`; files from before 1.1 say `group:` and are rewritten when opened.
   */
  linkStyle?: string;
  /** Pinned notes stay at the top of the note list and Home. */
  pinned?: boolean;
  /**
   * Dialogue only: the note each speaker stands for, when it is not the note with the same
   * name (e.g. speaker "Lan" → note "Lan Chi"). Saved as `speakerNotes: [Lan=Lan Chi]`.
   */
  speakerNotes?: Record<string, string>;
  /**
   * Other names. Saved as `aliases: [chị Hai, cô Lan]`, which Obsidian reads too, plus
   * `aliasBy: [chị Hai=Minh]` for names only some speakers use.
   */
  aliases?: NoteAlias[];
  /**
   * Frontmatter lines the app does not use (e.g. `cssclasses:`), exactly as they
   * were in the file. Written back unchanged on every save.
   */
  extra?: string;
}

/** Order of the note list. */
export type NoteSort = 'recent' | 'nameAsc' | 'nameDesc';

export interface NoteFile {
  /** Set when the file uses an older frontmatter key; the app saves it in the new format. */
  legacyFormat?: boolean;
  /**
   * Folder inside the notes folder, with "/" between levels ("" = top level). Notes at the
   * top level keep their id (the title), so folders change nothing for existing notes.
   */
  folder: string;
  id: string; // normalized lowercase "folder/title" (or just "title" at the top level)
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
  /**
   * What a [[link]] text points to: "folder/title" and plain "title" → note id. With the
   * same title in several folders, the plain title goes to the top-level note, else to the
   * one with the shortest path.
   */
  linkTargets: Map<string, string>;
  /** Other names that lead to exactly one note, and are no note's title: name → note id. */
  aliasTargets: Map<string, string>;
}

/** 'system' follows the animation setting of Windows. */
export type MotionSetting = 'system' | 'on' | 'off';

export interface EditorSettings {
  theme: ThemeId;
  motion: MotionSetting;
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
  /** Look of links to notes without a link style ("Default"). */
  defaultLinkStyle: PillStyle;
  /** Named link styles and their look; empty until first use (filled with localized presets). */
  linkStyles: NamedLinkStyle[];
}

export type PillShape = 'pill' | 'rounded' | 'underline';
export type PillFill = 'soft' | 'solid' | 'outline';

export interface PillStyle {
  shape: PillShape;
  fill: PillFill;
  /** A name from PILL_COLORS in src/styles/themeColors.ts. */
  color: string;
}

export interface NamedLinkStyle extends PillStyle {
  name: string;
}

export const FONT_SIZE_RANGE = { min: 12, max: 28, default: 16 } as const;
export const LINE_HEIGHT_RANGE = { min: 1.2, max: 2.4, step: 0.05 } as const;
export const UI_ZOOM_RANGE = { min: 0.8, max: 1.5, default: 1 } as const;

export const DEFAULT_SETTINGS: EditorSettings = {
  theme: 'blush-minimal',
  motion: 'system',
  editorFont: 'inter',
  uiFont: 'inter',
  fontFolder: '',
  fontSize: FONT_SIZE_RANGE.default,
  lineHeight: 1.75,
  lineWidthCh: 66,
  accentColor: null,
  uiZoom: UI_ZOOM_RANGE.default,
  defaultLinkStyle: { shape: 'pill', fill: 'soft', color: 'accent' },
  linkStyles: []
};

/**
 * Reads saved settings, including the pre-0.3 `fontFamily: 'sans' | 'serif' | 'mono'` field
 * and the pre-1.1 `linkGroups` (now `linkStyles`).
 */
export function migrateSettings(raw: Record<string, unknown>): EditorSettings {
  const next = { ...DEFAULT_SETTINGS, ...raw } as EditorSettings & { fontFamily?: string; linkGroups?: NamedLinkStyle[] };
  if (raw.linkStyles === undefined && Array.isArray(raw.linkGroups)) next.linkStyles = raw.linkGroups as NamedLinkStyle[];
  delete next.linkGroups;
  if (!raw.editorFont && typeof raw.fontFamily === 'string') {
    next.editorFont = raw.fontFamily === 'serif' || raw.fontFamily === 'mono' ? raw.fontFamily : 'inter';
  }
  delete next.fontFamily;
  return next;
}
