import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRightLeft,
  AtSign,
  Heading,
  Link2Off,
  Check,
  Columns2,
  FolderInput,
  FileText,
  House,
  Link2,
  LoaderCircle,
  MessageCircle,
  MoreHorizontal,
  PanelLeft,
  PanelRight,
  Pencil,
  Pin,
  PinOff,
  SquarePlus,
  Trash2,
  X
} from 'lucide-react';
import type { EditorSettings, NamedLinkStyle, NoteAlias, NoteFile, NoteSort, UnlinkedMention, WritingFlow } from './types/vault';
import { DEFAULT_SETTINGS, FONT_SIZE_RANGE, migrateSettings } from './types/vault';
import {
  buildVaultIndex,
  cleanFolderPath,
  createNoteObject,
  getTitleProblem,
  normalizeNoteId,
  noteKey,
  notePath,
  renameWikiLinkTargets,
  resolveNoteId,
  uniqueNoteTitle,
  updateNoteBody,
  updateNoteFrontmatter
} from './core/vaultIndexer';
import type { TitleProblem } from './core/vaultIndexer';
import { parseDialogueBody, renameSpeakerInBody } from './core/dialogueParser';
import { suggestionsForMissing, summarizeNoteLinks } from './core/linkGuard';
import type { NoteLinkSummary } from './core/linkGuard';
import { NoteSaveQueue, SaveStateSnapshot } from './core/autosaveManager';
import { createStarterNote, createVaultBackend, VaultBackend } from './storage/vaultStorage';
import { EXAMPLE_FIRST_TITLES, EXAMPLE_IMAGE_SVG, exampleImageName, exampleNotes } from './storage/examples';
import type { FolderSelectionResult } from './storage/vaultStorage';
import { CodeMirrorEditor, CodeMirrorEditorHandle, HoverLinkInfo } from './editor/CodeMirrorEditor';
import type { LinkOpenMode, LinkRewrite, PreviewOptions, ScrollTarget } from './editor/CodeMirrorEditor';
import { DialogueComposer } from './components/DialogueComposer';
import { WelcomeOnboarding } from './components/WelcomeOnboarding';
import { Sidebar } from './components/Sidebar';
import type { OpenMode } from './components/Sidebar';
import { TabBar } from './components/TabBar';
import { ContextPanel } from './components/ContextPanel';
import { HoverPreviewCard } from './components/HoverPreviewCard';
import { QuickSwitcher } from './components/QuickSwitcher';
import { EditBar } from './components/EditBar';
import { BAR_SIDES, EditBarStore } from './editor/editBar';
import type { BarSide } from './editor/editBar';
import { editorFontOptions } from './fonts/fontOptions';
import { ThemeSettingsModal } from './components/ThemeSettingsModal';
import { GraphModal } from './components/GraphModal';
import { HomeView } from './components/HomeView';
import { WordCountButton } from './components/WordCountButton';
import { LinkStylePicker } from './components/LinkStyleControls';
import { AliasDialog } from './components/AliasDialog';
import { HeadingDialog } from './components/HeadingDialog';
import { addAlias, cleanAlias, headingLinks, linkNameOf } from './core/aliases';
import { linkDisplayText } from './editor/wikiLinkClose';
import { MoveToFolderDialog } from './components/MoveToFolderDialog';
import { MenuButton, MenuPanel } from './components/ui/Menu';
import type { MenuEntry } from './components/ui/Menu';
import { useConfirm, useToasts } from './components/ui/Feedback';
import { customFamilyOf, fontStack, groupFontFiles, loadFontFamily } from './fonts/fontManager';
import type { FontFamilyOption } from './fonts/fontManager';
import { useLanguage } from './i18n/LanguageProvider';
import type { Translator } from './i18n/messages';
import { motionOn, resolveMotion, useLayoutSlide, usePanelSlide } from './styles/motion';
import { buildTheme, pillAppearance } from './styles/themeColors';

const SETTINGS_STORAGE_KEY = 'neuron_writer_v2_settings';
/** Points links at `noteName`; a plain [[name]] keeps showing its name, others keep their own text. */
const pointLinksAt = (body: string, matches: Parameters<typeof renameWikiLinkTargets>[1], linkText: string, noteName: string) =>
  renameWikiLinkTargets(body, matches, (l) => (l.alias || l.heading ? noteName : linkText));

const LINKS_PANEL_KEY = 'neuron_writer_links_open';
const SIDEBAR_WIDTH_KEY = 'neuron_writer_sidebar_width';
const NOTE_SORT_KEY = 'neuron_writer_note_sort';
const SHOW_MARKDOWN_KEY = 'neuron_writer_show_markdown';
const SPLIT_RATIO_KEY = 'neuron_writer_split_ratio';
const EDIT_BAR_KEY = 'neuron_writer_edit_bar';
const SPLIT_RATIO = { min: 0.25, max: 0.75, default: 0.5 } as const;
const clampSplit = (r: number) => Math.min(SPLIT_RATIO.max, Math.max(SPLIT_RATIO.min, r));
const SIDEBAR_WIDTH = { min: 200, max: 420, default: 248 } as const;
/** Colour tokens a custom accent overrides (see buildTheme). */
const THEME_TOKENS = [
  'bg-canvas', 'bg-sidebar', 'bg-elevated', 'bg-pill', 'bg-pill-hover', 'bg-active', 'border-hairline',
  'border-focus', 'text-primary', 'text-secondary', 'text-muted', 'accent', 'accent-hover', 'accent-soft',
  'on-accent', 'highlight-bg', 'shadow-float', 'danger', 'danger-strong', 'on-danger', 'toast-action',
  'accent-lilac', 'accent-lilac-soft', 'accent-peach', 'accent-peach-soft', 'backdrop-bg'
];
const tabsStorageKey = (vaultPath: string) => `neuron_writer_tabs:${vaultPath.toLowerCase()}`;
/** The first example note made in a notes folder, so reopening uses the same (edited) set. */
const examplesStorageKey = (vaultPath: string) => `neuron_writer_examples:${vaultPath.toLowerCase()}`;

interface TitleError {
  noteId: string;
  problem: TitleProblem | 'duplicate' | 'saveFailed';
  title: string;
}

/** Starting link styles, named in the interface language: characters and places. */
function presetLinkStyles(t: Translator['t']): NamedLinkStyle[] {
  return [
    // Distinct from the default (accent) links so a group is recognisable at a glance.
    { name: t('linkStyle.presetCharacter'), shape: 'pill', fill: 'soft', color: 'violet' },
    { name: t('linkStyle.presetPlace'), shape: 'rounded', fill: 'outline', color: 'teal' }
  ];
}

function loadSettings(t: Translator['t']): EditorSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const settings = migrateSettings(parsed);
      // Settings saved before link styles existed get the presets once.
      return parsed.linkStyles === undefined && parsed.linkGroups === undefined
        ? { ...settings, linkStyles: presetLinkStyles(t) }
        : settings;
    }
  } catch {
    // Fall back to defaults when storage is unavailable or unreadable.
  }
  return { ...DEFAULT_SETTINGS, linkStyles: presetLinkStyles(t) };
}

/**
 * Files written by older versions (e.g. `group:` instead of `linkStyle:`) are saved again in
 * the current format. Only the frontmatter key changes; the text stays as it is.
 */
function migrateLegacyNotes(notes: NoteFile[], backend: VaultBackend): NoteFile[] {
  return notes.map((note) => {
    if (!note.legacyFormat) return note;
    const { legacyFormat: _legacy, ...current } = note;
    void backend.saveNote(current).catch(() => undefined);
    return current;
  });
}

function readStored<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeStored(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Remembering layout is a convenience; ignore storage failures.
  }
}

export function App() {
  const { locale, t, count } = useLanguage();
  const { confirm, choose, dialog: confirmDialog } = useConfirm();
  const { pushToast, toastHost } = useToasts(t('common.close'));

  const [backend, setBackend] = useState<VaultBackend | null>(null);
  const [vaultPath, setVaultPath] = useState<string>('');
  const [notes, setNotes] = useState<NoteFile[]>([]);
  /** Folders inside the notes folder ("a/b"), including empty ones. */
  const [folders, setFolders] = useState<string[]>([]);
  const [tabs, setTabs] = useState<string[]>([]);
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
  const [splitNoteId, setSplitNoteId] = useState<string | null>(null);
  const [scrollTarget, setScrollTarget] = useState<(ScrollTarget & { noteId: string }) | null>(null);

  const [settings, setSettings] = useState<EditorSettings>(() => loadSettings(t));
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => typeof window !== 'undefined' && window.innerWidth < 900
  );
  const [showLinksPanel, setShowLinksPanel] = useState(() => readStored(LINKS_PANEL_KEY, false));
  const [sidebarWidth, setSidebarWidth] = useState(() =>
    Math.min(SIDEBAR_WIDTH.max, Math.max(SIDEBAR_WIDTH.min, readStored(SIDEBAR_WIDTH_KEY, SIDEBAR_WIDTH.default)))
  );
  const [noteSort, setNoteSort] = useState<NoteSort>(() => readStored<NoteSort>(NOTE_SORT_KEY, 'recent'));
  // Markdown symbols are hidden while writing; Ctrl+/ shows the text as written.
  const [showMarkdown, setShowMarkdown] = useState(() => readStored(SHOW_MARKDOWN_KEY, false));
  // Share of the width the main note takes when another note is open beside it.
  const [splitRatio, setSplitRatio] = useState(() => clampSplit(readStored(SPLIT_RATIO_KEY, SPLIT_RATIO.default)));
  const [editBar, setEditBar] = useState<{ side: BarSide; hidden: boolean }>(() => {
    const stored = readStored<{ side?: BarSide; hidden?: boolean } | null>(EDIT_BAR_KEY, null);
    return { side: BAR_SIDES.find((s) => s === stored?.side) ?? 'top', hidden: stored?.hidden === true };
  });
  const [barStore] = useState(() => new EditBarStore());
  // The toolbar's font list has been opened, so previews need the user's fonts.
  const [fontListUsed, setFontListUsed] = useState(false);
  const mainPaneRef = useRef<HTMLDivElement | null>(null);
  const splitPaneRef = useRef<HTMLDivElement | null>(null);
  // Text selected in the editor, for the word-count panel.
  const [selectionText, setSelectionText] = useState<string | null>(null);

  const [quickSwitcher, setQuickSwitcher] = useState<null | 'open' | 'split'>(null);
  const [settingsSection, setSettingsSection] = useState<null | 'general' | 'folder'>(null);
  const [showGraph, setShowGraph] = useState(false);
  const [hoverInfo, setHoverInfo] = useState<HoverLinkInfo | null>(null);
  const [linkMenu, setLinkMenu] = useState<{ target: string; x: number; y: number; rewrite: LinkRewrite; speaker?: string } | null>(null);
  /** Waiting for a heading to link to, in one note or in any. */
  const [headingRequest, setHeadingRequest] = useState<{ noteId?: string; done: (target: string | null) => void } | null>(null);
  /** A typed name waiting to be matched with a note ("another name for…"). */
  const [aliasRequest, setAliasRequest] = useState<{
    name: string;
    speaker?: string;
    done: (linkText: string | null, noteName?: string) => void;
  } | null>(null);
  const [movingNote, setMovingNote] = useState<NoteFile | null>(null);
  const [titleError, setTitleError] = useState<TitleError | null>(null);
  const [focusTitleFor, setFocusTitleFor] = useState<string | null>(null);
  // Set when a folder switch was refused because some edits are not saved yet.
  const [folderSwitchBlocked, setFolderSwitchBlocked] = useState(false);
  const [saveState, setSaveState] = useState<SaveStateSnapshot>({
    status: 'saved',
    pendingCount: 0,
    lastError: null
  });
  const [fontFamilies, setFontFamilies] = useState<FontFamilyOption[]>([]);
  const [fontScan, setFontScan] = useState<'idle' | 'scanning' | 'done' | 'error'>('idle');

  const primaryEditorRef = useRef<CodeMirrorEditorHandle | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const saveQueueRef = useRef<NoteSaveQueue | null>(null);
  const tabsLoadedFor = useRef<string | null>(null);

  const isDesktop = Boolean(backend?.isDesktop);

  /** Opens the tabs remembered for a notes folder, or the most recent note. */
  const restoreTabs = useCallback((path: string, loaded: NoteFile[]) => {
    const ids = new Set(loaded.map((n) => n.id));
    const saved = readStored<{ tabs: string[]; active: string | null }>(tabsStorageKey(path), {
      tabs: [],
      active: null
    });
    let nextTabs = saved.tabs.filter((id) => ids.has(id));
    if (nextTabs.length === 0 && loaded[0]) nextTabs = [loaded[0].id];
    const nextActive = saved.active && nextTabs.includes(saved.active) ? saved.active : nextTabs[0] ?? null;
    tabsLoadedFor.current = path;
    setTabs(nextTabs);
    setActiveNoteId(nextActive);
    setSplitNoteId(null);
  }, []);

  // Load the notes folder.
  useEffect(() => {
    let cancelled = false;
    createVaultBackend().then(async (b) => {
      if (cancelled) return;
      setBackend(b);
      setVaultPath(b.vaultPath);
      const loaded = migrateLegacyNotes(await b.loadAllNotes(), b);
      const loadedFolders = await b.listFolders().catch(() => []);
      if (cancelled) return;
      setNotes(loaded);
      setFolders(loadedFolders);
      restoreTabs(b.vaultPath, loaded);
      // The start screen is for the first run only; afterwards the app opens on Home.
      if (!b.hasCompletedOnboarding) setShowOnboarding(true);
    });
    return () => {
      cancelled = true;
    };
  }, [restoreTabs]);

  // Remember open tabs per notes folder.
  useEffect(() => {
    if (!vaultPath || tabsLoadedFor.current !== vaultPath) return;
    writeStored(tabsStorageKey(vaultPath), { tabs, active: activeNoteId });
  }, [tabs, activeNoteId, vaultPath]);

  useEffect(() => writeStored(LINKS_PANEL_KEY, showLinksPanel), [showLinksPanel]);
  useEffect(() => writeStored(SIDEBAR_WIDTH_KEY, sidebarWidth), [sidebarWidth]);
  useEffect(() => writeStored(NOTE_SORT_KEY, noteSort), [noteSort]);
  useEffect(() => writeStored(SHOW_MARKDOWN_KEY, showMarkdown), [showMarkdown]);
  useEffect(() => writeStored(SPLIT_RATIO_KEY, splitRatio), [splitRatio]);
  useEffect(() => writeStored(EDIT_BAR_KEY, editBar), [editBar]);

  // Collapse the note list automatically on narrow windows, and bring it back when wide.
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 900px)');
    const onChange = (e: MediaQueryListEvent) => setSidebarCollapsed(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Animations: the writer's choice, or the Windows setting (which can change while the app is open).
  useLayoutEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const apply = () => {
      document.documentElement.dataset.motion = resolveMotion(settings.motion, reduced.matches);
    };
    apply();
    reduced.addEventListener('change', apply);
    return () => reduced.removeEventListener('change', apply);
  }, [settings.motion]);

  // Theme, fonts and editor measurements.
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = settings.theme;
    root.style.setProperty('--editor-font', fontStack(settings.editorFont));
    root.style.setProperty('--ui-font', fontStack(settings.uiFont));
    root.style.setProperty('--editor-font-size', `${settings.fontSize}px`);
    root.style.setProperty('--editor-line-height', String(settings.lineHeight));
    root.style.setProperty('--editor-line-width', `${settings.lineWidthCh}ch`);
    writeStored(SETTINGS_STORAGE_KEY, settings);

    // A custom accent replaces the hand-tuned pink tokens with generated ones.
    const mode = settings.theme === 'velvet-rose' ? 'dark' : 'light';
    const tokens = settings.accentColor ? buildTheme(mode, settings.accentColor) : null;
    for (const name of THEME_TOKENS) {
      if (tokens) root.style.setProperty(`--${name}`, tokens[name]);
      else root.style.removeProperty(`--${name}`);
    }
    // The Windows caption buttons sit on the tab strip; give them its colours.
    const css = getComputedStyle(root);
    window.neuronDesktop?.setTitleBarColors(
      css.getPropertyValue('--bg-sidebar').trim(),
      css.getPropertyValue('--text-secondary').trim()
    );
  }, [settings]);

  // Interface size: the whole window zooms (Electron); the preview in a browser uses CSS zoom.
  useEffect(() => {
    if (window.neuronDesktop) void window.neuronDesktop.setZoom(settings.uiZoom);
    else document.documentElement.style.setProperty('zoom', String(settings.uiZoom));
  }, [settings.uiZoom]);

  // Fonts from the user's fonts folder.
  useEffect(() => {
    const desktop = window.neuronDesktop;
    if (!settings.fontFolder || !desktop) {
      setFontFamilies([]);
      setFontScan('idle');
      return;
    }
    let cancelled = false;
    setFontScan('scanning');
    desktop
      .scanFonts(settings.fontFolder)
      .then((res) => {
        if (cancelled) return;
        setFontFamilies(res.ok ? groupFontFiles(res.fonts) : []);
        setFontScan(res.ok ? 'done' : 'error');
      })
      .catch(() => !cancelled && setFontScan('error'));
    return () => {
      cancelled = true;
    };
  }, [settings.fontFolder]);

  // Load the user fonts in use; load all of them while Settings is open, for previews.
  useEffect(() => {
    const inUse = new Set([customFamilyOf(settings.editorFont), customFamilyOf(settings.uiFont)]);
    fontFamilies
      .filter((f) => settingsSection !== null || fontListUsed || inUse.has(f.family))
      .slice(0, 40)
      .forEach((f) => void loadFontFamily(f).catch(() => undefined));
  }, [fontFamilies, settings.editorFont, settings.uiFont, settingsSection, fontListUsed]);

  // One autosave queue per notes folder: every write it makes is pinned to that folder,
  // so a retry can never land in a folder the user switched to afterwards.
  useEffect(() => {
    if (!backend) return;
    const queueVaultPath = vaultPath;
    const queue = new NoteSaveQueue(
      (noteToSave) => backend.saveNote(noteToSave, queueVaultPath),
      (snapshot) => {
        // A queue for a folder that is no longer open must not drive the status line.
        if (saveQueueRef.current !== queue) return;
        setSaveState(snapshot);
        if (snapshot.status !== 'error') setFolderSwitchBlocked(false);
      },
      220
    );
    saveQueueRef.current = queue;

    const handleBeforeUnload = () => {
      void queue.flushAll();
    };
    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      void queue.flushAll();
      queue.dispose();
      if (saveQueueRef.current === queue) {
        saveQueueRef.current = null;
      }
    };
  }, [backend, vaultPath]);

  const vaultIndex = useMemo(() => buildVaultIndex(notes), [notes]);
  // The latest notes for callbacks that run later (an Undo pressed after other edits).
  const notesRef = useRef(notes);
  notesRef.current = notes;
  const activeNote = activeNoteId ? vaultIndex.notesById.get(activeNoteId) ?? null : null;
  const splitNote = splitNoteId ? vaultIndex.notesById.get(splitNoteId) ?? null : null;
  const themeMode = settings.theme === 'velvet-rose' ? 'dark' : 'light';

  /** How links to a note look, from the note's link style (or the default look). */
  const linkAppearance = useCallback(
    (targetId: string) => {
      const name = vaultIndex.notesById.get(targetId)?.frontmatter.linkStyle;
      const style = (name && settings.linkStyles.find((g) => g.name === name)) || settings.defaultLinkStyle;
      return pillAppearance(style, themeMode);
    },
    [vaultIndex, settings.linkStyles, settings.defaultLinkStyle, themeMode]
  );

  // Missing link targets that are probably typos of existing notes.
  const linkSuggestions = useMemo(() => suggestionsForMissing(vaultIndex), [vaultIndex]);

  const previewOptions = useMemo<PreviewOptions>(
    () => ({
      linkAppearance,
      suggestions: linkSuggestions,
      typoHint: (title: string) => t('links.didYouMean', { title }),
      loadImage: (path: string) => backend?.attachmentUrl(path) ?? Promise.resolve(null),
      showSource: showMarkdown,
      imageLabels: {
        zoom: t('image.zoom'),
        small: t('image.small'),
        medium: t('image.medium'),
        full: t('image.full'),
        caption: t('image.caption'),
        captionPlaceholder: t('image.captionPlaceholder'),
        remove: t('image.remove'),
        close: t('common.close'),
        zoomIn: t('image.zoomIn'),
        zoomOut: t('image.zoomOut'),
        missing: t('image.missing')
      }
    }),
    [linkAppearance, linkSuggestions, t, backend, showMarkdown]
  );

  const saveImage = useCallback(
    async (file: File) => {
      if (!backend) return null;
      try {
        return await backend.saveAttachment(file.name, await file.arrayBuffer());
      } catch {
        pushToast({ tone: 'error', message: t('editor.imageError') });
        return null;
      }
    },
    [backend, pushToast, t]
  );

  const hasLinks = useMemo(
    () => Array.from(vaultIndex.forwardLinks.values()).some((links) => links.length > 0),
    [vaultIndex]
  );

  // A title error belongs to the note it was raised on; drop it when another note opens.
  useEffect(() => {
    setTitleError(null);
  }, [activeNoteId]);

  // "Rename" from a menu: put the cursor in the title of that note.
  useEffect(() => {
    if (focusTitleFor && focusTitleFor === activeNoteId && titleInputRef.current) {
      titleInputRef.current.focus();
      titleInputRef.current.select();
      setFocusTitleFor(null);
    }
  }, [focusTitleFor, activeNoteId]);

  const persistNote = useCallback((noteToSave: NoteFile) => {
    saveQueueRef.current?.schedule(noteToSave);
  }, []);

  const handleUpdateBody = useCallback(
    (noteId: string, nextBody: string, nextSpeakers?: string[]) => {
      setNotes((prev) =>
        prev.map((n) => {
          if (n.id !== noteId) return n;
          let updated = updateNoteBody(n, nextBody);
          if (nextSpeakers) {
            updated = updateNoteFrontmatter(updated, { speakers: nextSpeakers });
          }
          persistNote(updated);
          return updated;
        })
      );
    },
    [persistNote]
  );

  /** Which note each dialogue speaker stands for (Dialogue → speaker menu → Link to a note). */
  const handleSetSpeakerNotes = useCallback(
    (noteId: string, map: Record<string, string>) => {
      setNotes((prev) =>
        prev.map((n) => {
          if (n.id !== noteId) return n;
          const updated = updateNoteFrontmatter(n, { speakerNotes: Object.keys(map).length ? map : undefined });
          persistNote(updated);
          return updated;
        })
      );
    },
    [persistNote]
  );

  // ---- Tabs ----------------------------------------------------------------------------

  /**
   * Opens a note. `current` replaces the active tab (or switches to the note's tab if it is
   * already open), `tab` opens it in a new tab, `split` shows it beside the current note.
   */
  const openNote = useCallback(
    (noteId: string, mode: OpenMode = 'current', target?: { line?: number; heading?: string }) => {
      setHoverInfo(null);
      setShowOnboarding(false);
      if (target && (target.line || target.heading)) {
        setScrollTarget({ noteId, ...target, seq: Date.now() });
      }
      if (mode === 'split') {
        setSplitNoteId(noteId);
        return;
      }
      setTabs((prev) => {
        if (prev.includes(noteId)) return prev;
        const at = activeNoteId ? prev.indexOf(activeNoteId) : -1;
        if (mode === 'current' && at >= 0) return prev.map((id) => (id === activeNoteId ? noteId : id));
        return at < 0 ? [...prev, noteId] : [...prev.slice(0, at + 1), noteId, ...prev.slice(at + 1)];
      });
      setActiveNoteId(noteId);
    },
    [activeNoteId]
  );

  const closeTab = useCallback(
    (noteId: string) => {
      const index = tabs.indexOf(noteId);
      const next = tabs.filter((id) => id !== noteId);
      setTabs(next);
      if (activeNoteId === noteId) setActiveNoteId(next[Math.min(index, next.length - 1)] ?? null);
    },
    [tabs, activeNoteId]
  );

  const cycleTab = useCallback(
    (delta: number) => {
      if (tabs.length < 2 || !activeNoteId) return;
      const index = tabs.indexOf(activeNoteId);
      setActiveNoteId(tabs[(index + delta + tabs.length) % tabs.length]);
    },
    [tabs, activeNoteId]
  );

  /** Replaces a note id everywhere it is open (after a rename). */
  const replaceOpenNote = useCallback((oldId: string, newId: string) => {
    setTabs((prev) => prev.map((id) => (id === oldId ? newId : id)));
    setActiveNoteId((id) => (id === oldId ? newId : id));
    setSplitNoteId((id) => (id === oldId ? newId : id));
  }, []);

  /** Closes a note everywhere it is open (after it is deleted). */
  const removeOpenNote = useCallback((noteId: string) => {
    setTabs((prev) => {
      const index = prev.indexOf(noteId);
      const next = prev.filter((id) => id !== noteId);
      setActiveNoteId((active) => (active === noteId ? next[Math.min(index, next.length - 1)] ?? null : active));
      return next;
    });
    setSplitNoteId((id) => (id === noteId ? null : id));
  }, []);

  // ---- Creating, renaming, deleting -----------------------------------------------------

  const handleCreateNote = useCallback(
    async (titleRaw: string, flow: WritingFlow, mode: OpenMode = 'tab', folderRaw = '') => {
      if (!backend) return;
      // A link like [[Công việc/Tuxi]] creates "Tuxi" in the folder "Công việc".
      const parts = cleanFolderPath(titleRaw).split('/');
      const title = parts.length > 1 && !folderRaw ? parts.pop()! : titleRaw;
      const folder = parts.length > 0 && !folderRaw && title !== titleRaw ? parts.join('/') : folderRaw;
      const existing = vaultIndex.notesById.get(noteKey(folder, title));
      if (existing) {
        openNote(existing.id, mode);
        return;
      }
      const problem = getTitleProblem(title);
      if (problem) {
        pushToast({ tone: 'error', message: t(`title.error.${problem}`, { title }) });
        return;
      }
      const starter = createStarterNote(title, flow, locale);
      const created = folder ? createNoteObject(starter.title, starter.content, undefined, Date.now(), folder) : starter;
      try {
        if ((await backend.createNote(created)) === 'exists') throw new Error('exists');
        await backend.completeOnboarding();
      } catch {
        pushToast({ tone: 'error', message: t('create.error', { title }) });
        return;
      }
      setNotes((prev) => [created, ...prev]);
      if (created.folder) {
        setFolders((prev) =>
          prev.some((f) => f.toLowerCase() === created.folder.toLowerCase()) ? prev : [...prev, created.folder]
        );
      }
      openNote(created.id, mode);
    },
    [backend, vaultIndex.notesById, locale, openNote, pushToast, t]
  );

  /** A title like "Ghi chú mới", "Ghi chú mới 2", … that no note in `folder` uses yet. */
  const uniqueTitle = useCallback(
    (base: string, folder = '') => uniqueNoteTitle(base, (title) => vaultIndex.notesById.has(noteKey(folder, title))),
    [vaultIndex.notesById]
  );

  /**
   * Gives a note a new title and/or folder, and keeps everything pointing at it: [[links]]
   * in every note, linked speakers, and (if `renameSpeakers`) dialogue lines spoken under
   * the old name. Returns the note as saved, or null when the file could not be written.
   */
  const relocateNote = useCallback(
    async (note: NoteFile, nextTitle: string, nextFolderRaw: string, renameSpeakers = false): Promise<NoteFile | null> => {
      if (!backend) return null;
      const nextFolder = cleanFolderPath(nextFolderRaw);
      const current = notesRef.current;
      const before = buildVaultIndex(current);
      const oldId = note.id;
      const oldTitle = note.title;
      // Links by another name keep working after a rename, so only the title itself counts.
      const pointsAtNote = (target: string) => before.linkTargets.get(normalizeNoteId(cleanFolderPath(target))) === oldId;

      await saveQueueRef.current?.cancelAndSettle(oldId);
      const latest = current.find((n) => n.id === oldId) ?? note;
      let moved = createNoteObject(nextTitle, latest.body, latest.frontmatter, Date.now(), nextFolder);
      // After the change, a plain [[Title]] must still lead here; otherwise links get the folder.
      const after = buildVaultIndex([...current.filter((n) => n.id !== oldId), moved]);
      const plainWorks = resolveNoteId(after, nextTitle) === moved.id;
      const fullName = nextFolder ? `${nextFolder}/${nextTitle}` : nextTitle;
      const linkText = (link: { target: string }) => (link.target.includes('/') || !plainWorks ? fullName : nextTitle);
      moved = createNoteObject(nextTitle, renameWikiLinkTargets(latest.body, pointsAtNote, linkText), latest.frontmatter, Date.now(), nextFolder);

      try {
        if (notePath(latest).toLowerCase() !== notePath(moved).toLowerCase() || latest.filename !== moved.filename) {
          if ((await backend.moveNote(notePath(latest), notePath(moved))) === 'exists') return null;
        }
        await backend.saveNote(moved);
      } catch {
        return null;
      }

      const titleChanged = oldTitle !== nextTitle;
      // "chị Hai, used by Minh" follows Minh's new name.
      const renameCaller = (aliases?: NoteAlias[]) => {
        const isOld = (by: string) => by.toLowerCase() === oldTitle.toLowerCase();
        if (!titleChanged || !aliases?.some((a) => a.by.some(isOld))) return aliases;
        return aliases.map((a) => ({ ...a, by: a.by.map((by) => (isOld(by) ? nextTitle : by)) }));
      };
      const updatedNotes = new Map<string, NoteFile>();
      for (const other of current) {
        if (other.id === oldId) continue;
        let nextBody = renameWikiLinkTargets(other.body, pointsAtNote, linkText);
        let nextSpeakers = other.frontmatter.speakers;
        const linked = other.frontmatter.speakerNotes;
        const nextLinked =
          linked && Object.values(linked).some(pointsAtNote)
            ? Object.fromEntries(Object.entries(linked).map(([k, v]) => [k, pointsAtNote(v) ? linkText({ target: v }) : v]))
            : linked;
        if (
          titleChanged &&
          renameSpeakers &&
          other.frontmatter.flow === 'dialogue' &&
          nextSpeakers.some((sp) => sp.toLowerCase() === oldTitle.toLowerCase())
        ) {
          nextBody = renameSpeakerInBody(nextBody, oldTitle, nextTitle).body;
          nextSpeakers = nextSpeakers.map((sp) => (sp.toLowerCase() === oldTitle.toLowerCase() ? nextTitle : sp));
        }
        const nextAliases = renameCaller(other.frontmatter.aliases);
        const metaChanged =
          nextSpeakers !== other.frontmatter.speakers || nextLinked !== linked || nextAliases !== other.frontmatter.aliases;
        if (nextBody !== other.body || metaChanged) {
          let updated = updateNoteBody(other, nextBody);
          if (metaChanged) {
            updated = updateNoteFrontmatter(updated, { speakers: nextSpeakers, speakerNotes: nextLinked, aliases: nextAliases });
          }
          updatedNotes.set(other.id, updated);
          persistNote(updated);
        }
      }

      setNotes((prev) => prev.map((n) => (n.id === oldId ? moved : updatedNotes.get(n.id) ?? n)));
      if (nextFolder) setFolders((prev) => (prev.some((f) => f.toLowerCase() === nextFolder.toLowerCase()) ? prev : [...prev, nextFolder]));
      replaceOpenNote(oldId, moved.id);
      return moved;
    },
    [backend, persistNote, replaceOpenNote]
  );

  /** Renames the active note. Returns false and shows an error when the title cannot be used. */
  const handleRenameActiveNote = useCallback(
    async (nextTitleRaw: string): Promise<boolean> => {
      if (!activeNote || !backend) return false;
      const cleanTitle = nextTitleRaw.trim().replace(/\.md$/i, '') || t('common.untitled');
      if (cleanTitle === activeNote.title) {
        setTitleError(null);
        return true;
      }

      const showError = (problem: TitleError['problem']) =>
        setTitleError({ noteId: activeNote.id, problem, title: cleanTitle });

      // Never let a rename overwrite another note's file in the same folder.
      const nextId = noteKey(activeNote.folder, cleanTitle);
      if (nextId !== activeNote.id && vaultIndex.notesById.has(nextId)) {
        showError('duplicate');
        return false;
      }
      const problem = getTitleProblem(cleanTitle);
      if (problem) {
        showError(problem);
        return false;
      }

      // A character's note may also be a speaker in dialogues: offer to rename those lines.
      const oldTitle = activeNote.title;
      const speakingIn = Array.from(vaultIndex.notesById.values()).filter(
        (n) =>
          n.id !== activeNote.id &&
          n.frontmatter.flow === 'dialogue' &&
          n.frontmatter.speakers.some((sp) => sp.toLowerCase() === oldTitle.toLowerCase())
      );
      let renameSpeakers = false;
      if (speakingIn.length > 0) {
        const lines = speakingIn.reduce((sum, n) => sum + renameSpeakerInBody(n.body, oldTitle, cleanTitle).count, 0);
        renameSpeakers = await confirm({
          title: t('rename.speakersTitle'),
          body: count('rename.speakersBody', lines, { old: oldTitle, title: cleanTitle, notes: speakingIn.length }),
          confirmLabel: t('rename.speakersConfirm'),
          cancelLabel: t('rename.speakersSkip')
        });
      }

      const renamed = await relocateNote(activeNote, cleanTitle, activeNote.folder, renameSpeakers);
      if (!renamed) {
        showError('saveFailed');
        return false;
      }
      setTitleError(null);
      return true;
    },
    [activeNote, backend, t, count, confirm, vaultIndex.notesById, relocateNote]
  );

  /**
   * Moves a note into a folder ('' = the top level). If that folder already has a note with
   * the same name, nothing is replaced: the writer chooses which of the two gets a new name.
   */
  const handleMoveNote = useCallback(
    async (noteId: string, folderRaw: string) => {
      const note = notesRef.current.find((n) => n.id === noteId);
      const folder = cleanFolderPath(folderRaw);
      if (!note || folder.toLowerCase() === note.folder.toLowerCase()) return;
      const folderLabel = folder || t('folder.top');
      const isTaken = (title: string) => notesRef.current.some((n) => n.id === noteKey(folder, title));
      const failed = () => pushToast({ tone: 'error', message: t('move.error', { title: note.title, folder: folderLabel }) });

      const clash = notesRef.current.find((n) => n.id === noteKey(folder, note.title));
      if (!clash) {
        if (!(await relocateNote(note, note.title, folder))) failed();
        return;
      }
      const freeName = uniqueNoteTitle(note.title, isTaken);
      const choice = await choose({
        title: t('move.clashTitle', { title: note.title, folder: folderLabel }),
        body: t('move.clashBody'),
        confirmLabel: t('move.renameMoving', { title: freeName }),
        secondaryLabel: t('move.renameExisting', { title: freeName }),
        cancelLabel: t('common.cancel')
      });
      if (choice === 'confirm') {
        if (!(await relocateNote(note, freeName, folder))) failed();
      } else if (choice === 'secondary') {
        if (!(await relocateNote(clash, freeName, folder))) return failed();
        if (!(await relocateNote(note, note.title, folder))) failed();
      }
    },
    [relocateNote, choose, pushToast, t]
  );

  /** Makes a folder inside `parent` ('' = top level). Returns its path, or null. */
  const handleCreateFolder = useCallback(
    async (nameRaw: string, parent = ''): Promise<string | null> => {
      if (!backend) return null;
      const name = nameRaw.trim();
      const problem = getTitleProblem(name);
      if (!name || problem || name.startsWith('.') || (!parent && name.toLowerCase() === 'attachments')) {
        pushToast({ tone: 'error', message: t(problem ? `folder.nameError.${problem}` : 'folder.nameError.reserved', { name }) });
        return null;
      }
      const path = cleanFolderPath(parent ? `${parent}/${name}` : name);
      try {
        if ((await backend.createFolder(path)) === 'exists') {
          pushToast({ message: t('folder.exists', { name }) });
        }
      } catch {
        pushToast({ tone: 'error', message: t('folder.createError', { name }) });
        return null;
      }
      setFolders((prev) => (prev.some((f) => f.toLowerCase() === path.toLowerCase()) ? prev : [...prev, path]));
      return path;
    },
    [backend, pushToast, t]
  );

  const handleChangeFlow = useCallback(
    async (nextFlow: WritingFlow) => {
      if (!activeNote) return;
      const ok = await confirm({
        title: t(`changeType.title.${nextFlow}`, { title: activeNote.title }),
        body: t(`changeType.body.${nextFlow}`),
        confirmLabel: t(`changeType.confirm.${nextFlow}`),
        cancelLabel: t('common.cancel')
      });
      if (!ok) return;
      const updated = updateNoteFrontmatter(activeNote, { flow: nextFlow });
      setNotes((prev) => prev.map((n) => (n.id === activeNote.id ? updated : n)));
      persistNote(updated);
      },
    [activeNote, persistNote, confirm, t]
  );

  /**
   * Undo for a delete. If the old name is free, the note comes back as it was. If a note
   * with that name was created meanwhile, both are kept: the deleted one returns as
   * "Name (restored)" and is opened, so nothing is overwritten.
   */
  const restoreDeletedNote = useCallback(
    async (deleted: NoteFile) => {
      if (!backend) return;
      const taken = new Set(notesRef.current.map((n) => n.id));
      const isTaken = (title: string) => taken.has(noteKey(deleted.folder, title));
      const restoredBase = t('delete.restoredName', { title: deleted.title });
      const restoredAs = (title: string) => createNoteObject(title, deleted.body, deleted.frontmatter, Date.now(), deleted.folder);
      let restored = isTaken(deleted.title) ? restoredAs(uniqueNoteTitle(restoredBase, isTaken)) : deleted;
      try {
        // A file may exist on disk without being listed here; never write over it.
        for (let attempt = 0; (await backend.createNote(restored)) === 'exists'; attempt++) {
          if (attempt > 20) throw new Error('exists');
          taken.add(restored.id);
          restored = restoredAs(uniqueNoteTitle(restoredBase, isTaken));
        }
      } catch {
        pushToast({ tone: 'error', message: t('delete.undoError', { title: deleted.title }) });
        return;
      }
      setNotes((prev) => [restored, ...prev.filter((n) => n.id !== restored.id)]);
      openNote(restored.id, 'tab');
      if (restored.id !== deleted.id) {
        pushToast({ message: t('delete.restoredAs', { title: deleted.title, restored: restored.title }) });
      }
    },
    [backend, t, pushToast, openNote]
  );

  const handleDeleteNote = useCallback(
    async (note: NoteFile) => {
      if (!backend) return;
      const ok = await confirm({
        title: t('delete.title', { title: note.title }),
        body: t(backend.isDesktop ? 'delete.bodyDesktop' : 'delete.bodyLocal'),
        confirmLabel: t('delete.confirm'),
        cancelLabel: t('common.cancel'),
        danger: true
      });
      if (!ok) return;
      const latest = vaultIndex.notesById.get(note.id) ?? note;
      await saveQueueRef.current?.cancelAndSettle(note.id);
      try {
        await backend.trashNote(notePath(latest));
      } catch {
        pushToast({ tone: 'error', message: t('delete.error', { title: note.title }) });
        return;
      }
      setNotes((prev) => prev.filter((n) => n.id !== note.id));
      removeOpenNote(note.id);
      pushToast({
        message: t(backend.isDesktop ? 'delete.doneDesktop' : 'delete.doneLocal', { title: note.title }),
        actionLabel: t('common.undo'),
        onAction: () => void restoreDeletedNote(latest)
      });
    },
    [backend, confirm, t, vaultIndex.notesById, pushToast, removeOpenNote, restoreDeletedNote]
  );

  /**
   * Opens the example notes (Home → Open example). The set is made once per notes folder;
   * afterwards the same notes open again, with the writer's edits, in whatever language
   * they were made in.
   */
  const handleOpenExamples = useCallback(async () => {
    if (!backend) return;
    const find = (id: string | null) => (id ? notesRef.current.find((n) => n.id === id) : undefined);
    const existing =
      find(readStored<string | null>(examplesStorageKey(vaultPath), null)) ??
      EXAMPLE_FIRST_TITLES.map((title) => find(normalizeNoteId(title))).find(Boolean);
    if (existing) {
      await backend.completeOnboarding();
      openNote(existing.id, 'tab');
      return;
    }
    let imagePath: string | null = null;
    try {
      const bytes = new TextEncoder().encode(EXAMPLE_IMAGE_SVG);
      imagePath = await backend.saveAttachment(exampleImageName(locale), bytes.buffer as ArrayBuffer);
    } catch {
      // The examples still work without the picture.
    }
    const set = exampleNotes(locale, imagePath);
    const created: NoteFile[] = [];
    for (const note of set) {
      // A note of the writer's own with the same name is kept, never replaced.
      if (notesRef.current.some((n) => n.id === note.id)) continue;
      if ((await backend.createNote(note)) === 'created') created.push(note);
    }
    setNotes((prev) => [...created, ...prev]);
    writeStored(examplesStorageKey(vaultPath), set[0].id);
    await backend.completeOnboarding();
    openNote(set[0].id, 'tab');
  }, [backend, locale, vaultPath, openNote]);

  // ---- Notes folder ---------------------------------------------------------------------

  /**
   * Writes every pending edit to the current folder. Returns false when some edits
   * could not be saved: switching folders then would drop them, so the switch must wait.
   */
  const settleBeforeFolderSwitch = useCallback(async (): Promise<boolean> => {
    const queue = saveQueueRef.current;
    if (!queue) return true;
    await queue.flushAll();
    if (queue.hasFailures) {
      setFolderSwitchBlocked(true);
      return false;
    }
    return true;
  }, []);

  const loadFolder = useCallback(
    async (path: string) => {
      if (!backend) return;
      // Close everything from the old folder first: while the new one loads, no edit may
      // reach a note that belongs to the other folder.
      tabsLoadedFor.current = null;
      setVaultPath(path);
      setNotes([]);
      setFolders([]);
      setTabs([]);
      setActiveNoteId(null);
      setSplitNoteId(null);
      const loaded = migrateLegacyNotes(await backend.loadAllNotes(), backend);
      setNotes(loaded);
      setFolders(await backend.listFolders().catch(() => []));
      restoreTabs(path, loaded);
    },
    [backend, restoreTabs]
  );

  const handlePickFolder = useCallback(async (): Promise<FolderSelectionResult | null> => {
    if (!backend) return { ok: false, error: 'notReady' };
    if (!(await settleBeforeFolderSwitch())) return { ok: false, error: 'unsaved' };
    const chosen = await backend.pickFolder(t('onboarding.pickTitle'));
    if (!chosen) return null;
    await loadFolder(chosen);
    return { ok: true, vaultPath: chosen };
  }, [backend, t, settleBeforeFolderSwitch, loadFolder]);

  const handleSetFolderPath = useCallback(
    async (customPath: string): Promise<FolderSelectionResult> => {
      if (!backend) return { ok: false, error: 'notReady' };
      if (!(await settleBeforeFolderSwitch())) return { ok: false, error: 'unsaved' };
      const res = await backend.setFolderPath(customPath);
      if (res.ok && res.vaultPath) await loadFolder(res.vaultPath);
      return res;
    },
    [backend, settleBeforeFolderSwitch, loadFolder]
  );

  // ---- Links --------------------------------------------------------------------------

  /** Opens the note a [[link]] points to, creating it when it does not exist yet. */
  const handleOpenWikiLink = useCallback(
    (target: string, mode: LinkOpenMode, heading?: string) => {
      setHoverInfo(null);
      const existing = vaultIndex.notesById.get(resolveNoteId(vaultIndex, target) ?? '');
      if (existing) {
        openNote(existing.id, mode, heading ? { heading } : undefined);
        return;
      }
      const suggestion = linkSuggestions.get(normalizeNoteId(target));
      if (!suggestion) {
        void handleCreateNote(target, 'context', mode);
        return;
      }
      void choose({
        title: t('links.typoTitle', { title: target }),
        body: t('links.typoBody', { title: suggestion }),
        confirmLabel: t('links.openSuggestion', { title: suggestion }),
        secondaryLabel: t('links.createAnyway'),
        cancelLabel: t('common.cancel')
      }).then((choice) => {
        if (choice === 'confirm') {
          const match = vaultIndex.notesById.get(resolveNoteId(vaultIndex, suggestion) ?? '');
          if (match) openNote(match.id, mode);
        } else if (choice === 'secondary') {
          void handleCreateNote(target, 'context', mode);
        }
      });
    },
    [vaultIndex, openNote, handleCreateNote, linkSuggestions, choose, t]
  );

  // Links written in the open note, and jumping between the places each one appears.
  const activeNoteLinks = useMemo(
    () => (activeNoteId && vaultIndex.notesById.get(activeNoteId)
      ? summarizeNoteLinks(vaultIndex.notesById.get(activeNoteId)!, vaultIndex)
      : []),
    [activeNoteId, vaultIndex]
  );
  const jumpIndexRef = useRef(new Map<string, number>());
  const handleJumpToLink = useCallback((link: NoteLinkSummary) => {
    const next = ((jumpIndexRef.current.get(link.targetId) ?? -1) + 1) % link.ranges.length;
    jumpIndexRef.current.set(link.targetId, next);
    const range = link.ranges[next];
    primaryEditorRef.current?.revealRange(range.from, range.to);
  }, []);

  /** Points every [[link]] to a mistyped target in the open note at the intended note. */
  const handleFixLink = useCallback(
    (link: NoteLinkSummary, title: string) => {
      if (!activeNote) return;
      handleUpdateBody(activeNote.id, renameWikiLinkTargets(activeNote.body, link.targetId, title));
    },
    [activeNote, handleUpdateBody]
  );

  /**
   * Sets the link style of a note ('' = default). A link to a note that does not exist yet
   * creates that note, so its style has somewhere to be saved.
   */
  const handleSetAliases = useCallback(
    (noteId: string, aliases: NoteAlias[]) => {
      const existing = notesRef.current.find((n) => n.id === noteId);
      if (!existing || existing.frontmatter.aliases === aliases) return;
      const updated = updateNoteFrontmatter(existing, { aliases: aliases.length ? aliases : undefined });
      setNotes((prev) => prev.map((n) => (n.id === noteId ? updated : n)));
      persistNote(updated);
    },
    [persistNote]
  );

  const handleNameNote = useCallback(
    (name: string, done: (linkText: string | null, noteName?: string) => void, speaker?: string) =>
      setAliasRequest({ name, done, speaker }),
    []
  );

  /** Creates an empty note without opening it, so writing continues where it was. */
  const handleCreateQuietly = useCallback(
    async (title: string): Promise<NoteFile | null> => {
      if (!backend) return null;
      const problem = getTitleProblem(title);
      if (problem) {
        pushToast({ tone: 'error', message: t(`title.error.${problem}`, { title }) });
        return null;
      }
      const created = createStarterNote(title, 'context', locale);
      try {
        if ((await backend.createNote(created)) === 'exists') throw new Error('exists');
      } catch {
        pushToast({ tone: 'error', message: t('create.error', { title }) });
        return null;
      }
      notesRef.current = [created, ...notesRef.current];
      setNotes((prev) => [created, ...prev]);
      return created;
    },
    [backend, locale, pushToast, t]
  );

  /** A missing link in the open note is another name for an existing note: save it and link there. */
  const handleNameLink = useCallback(
    (link: NoteLinkSummary) => {
      if (!activeNote) return;
      handleNameNote(link.title, (linkText, noteName) => {
        if (!linkText || !noteName) return;
        handleUpdateBody(
          activeNote.id,
          pointLinksAt(activeNote.body, link.targetId, linkText, noteName)
        );
      });
    },
    [activeNote, handleNameNote, handleUpdateBody]
  );

  const handleSetLinkStyle = useCallback(
    async (noteIdOrTitle: string, style: string) => {
      const existing =
        notesRef.current.find((n) => n.id === noteIdOrTitle) ??
        notesRef.current.find((n) => n.id === resolveNoteId(buildVaultIndex(notesRef.current), noteIdOrTitle));
      if (existing) {
        const updated = updateNoteFrontmatter(existing, { linkStyle: style || undefined });
        setNotes((prev) => prev.map((n) => (n.id === existing.id ? updated : n)));
        persistNote(updated);
        return;
      }
      if (!backend || getTitleProblem(noteIdOrTitle)) return;
      const created = createNoteObject(noteIdOrTitle, '', { flow: 'context', linkStyle: style || undefined });
      try {
        if ((await backend.createNote(created)) === 'exists') throw new Error('exists');
      } catch {
        pushToast({ tone: 'error', message: t('create.error', { title: noteIdOrTitle }) });
        return;
      }
      setNotes((prev) => [created, ...prev]);
    },
    [persistNote, backend, pushToast, t]
  );

  /** Changes the writing size by `delta` px (0 resets) and says so in a toast. */
  const changeFontSize = useCallback(
    (delta: number) => {
      setSettings((s) => {
        const size = delta === 0
          ? FONT_SIZE_RANGE.default
          : Math.min(FONT_SIZE_RANGE.max, Math.max(FONT_SIZE_RANGE.min, s.fontSize + delta));
        pushToast({
          key: 'font-size',
          message: t('editor.fontSizeToast', { size }),
          actionLabel: t('settings.title'),
          onAction: () => setSettingsSection('general'),
          duration: 2500
        });
        return { ...s, fontSize: size };
      });
    },
    [pushToast, t]
  );

  const handleLinkMention = useCallback(
    (mention: UnlinkedMention) => {
      if (!activeNote) return;
      const sourceNote = vaultIndex.notesById.get(mention.sourceId);
      if (!sourceNote) return;
      const before = sourceNote.body.slice(0, mention.from);
      const after = sourceNote.body.slice(mention.to);
      const replacement =
        mention.matchedText.toLowerCase() === activeNote.title.toLowerCase()
          ? `[[${activeNote.title}]]`
          : `[[${activeNote.title}|${mention.matchedText}]]`;
      handleUpdateBody(sourceNote.id, `${before}${replacement}${after}`);
    },
    [activeNote, vaultIndex.notesById, handleUpdateBody]
  );

  // ---- Keyboard shortcuts ---------------------------------------------------------------
  useEffect(() => {
    // Listen in the capture phase so app shortcuts win over editor key bindings
    // (CodeMirror binds Ctrl+Shift+\ to "go to matching bracket", which prose never needs).
    const onKeyDown = (e: KeyboardEvent) => {
      // Alt+F10 goes to the editing toolbar, as in other editors.
      if (e.altKey && e.key === 'F10') {
        const button = document.querySelector<HTMLElement>('.nw-edit-bar [tabindex="0"]');
        if (button) {
          e.preventDefault();
          button.focus();
        }
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const key = e.key.toLowerCase();
      if (key === 'k') {
        e.preventDefault();
        setQuickSwitcher((s) => (s ? null : 'open'));
      } else if (e.code === 'Backslash' && e.shiftKey) {
        e.preventDefault();
        setShowLinksPanel((open) => !open);
      } else if (e.code === 'Backslash') {
        e.preventDefault();
        setSidebarCollapsed((c) => !c);
      } else if (key === 'w') {
        e.preventDefault();
        if (activeNoteId) closeTab(activeNoteId);
      } else if (key === 'tab' || key === 'pagedown' || key === 'pageup') {
        e.preventDefault();
        cycleTab(key === 'pageup' || (key === 'tab' && e.shiftKey) ? -1 : 1);
      } else if (e.code === 'Equal' || e.code === 'NumpadAdd' || key === '+' || key === '=') {
        e.preventDefault();
        changeFontSize(1);
      } else if (e.code === 'Minus' || e.code === 'NumpadSubtract' || key === '-') {
        e.preventDefault();
        changeFontSize(-1);
      } else if ((e.code === 'Digit0' || e.code === 'Numpad0') && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        changeFontSize(0);
      } else if (e.code === 'Slash' && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        setShowMarkdown((v) => !v);
      } else if (key === 'n' && !e.shiftKey) {
        e.preventDefault();
        void handleCreateNote(uniqueTitle(t('new.context')), 'context', 'tab');
      } else {
        return;
      }
      // Handled here: the editor underneath should not act on it too.
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [activeNoteId, closeTab, cycleTab, handleCreateNote, uniqueTitle, t, changeFontSize]);

  // ---- Derived values for the view -------------------------------------------------------

  const activeConnectionCount = useMemo(() => {
    if (!activeNote) return 0;
    const back = vaultIndex.backlinks.get(activeNote.id)?.length || 0;
    const forward = vaultIndex.forwardLinks.get(activeNote.id)?.length || 0;
    return back + forward;
  }, [activeNote, vaultIndex]);

  // Dialogue notes also count their turns in the word-count panel.
  const dialogueTurns = useMemo(
    () =>
      activeNote?.frontmatter.flow === 'dialogue'
        ? parseDialogueBody(activeNote.body, activeNote.frontmatter.speakers).turns.filter(
            (turn) => !turn.isContextLine && (turn.text || turn.cue)
          ).length
        : null,
    [activeNote]
  );

  const activeTitleError =
    titleError && activeNote && titleError.noteId === activeNote.id ? titleError : null;

  const tabInfos = tabs
    .map((id) => vaultIndex.notesById.get(id))
    .filter((n): n is NoteFile => Boolean(n))
    .map((n) => ({ id: n.id, title: n.title, flow: n.frontmatter.flow }));

  /** Pins a note to the top of the lists, or unpins it. Its "last edited" time stays the same. */
  const handleTogglePin = useCallback(
    (note: NoteFile) => {
      const latest = notesRef.current.find((n) => n.id === note.id) ?? note;
      const updated = {
        ...updateNoteFrontmatter(latest, { pinned: latest.frontmatter.pinned ? undefined : true }),
        updatedAt: latest.updatedAt
      };
      setNotes((prev) => prev.map((n) => (n.id === note.id ? updated : n)));
      persistNote(updated);
    },
    [persistNote]
  );

  /** Actions for a note in the note list and on Home (menu button and right-click). */
  const noteActions = (note: NoteFile): MenuEntry[] => [
    {
      id: 'tab',
      label: t('note.openInTab'),
      hint: t('hint.ctrlClick'),
      icon: <SquarePlus size={14} />,
      onSelect: () => openNote(note.id, 'tab')
    },
    {
      id: 'split',
      label: t('common.openBeside'),
      hint: t('hint.shiftClick'),
      icon: <Columns2 size={14} />,
      onSelect: () => openNote(note.id, 'split')
    },
    {
      id: 'pin',
      label: t(note.frontmatter.pinned ? 'note.unpin' : 'note.pin'),
      icon: note.frontmatter.pinned ? <PinOff size={14} /> : <Pin size={14} />,
      onSelect: () => handleTogglePin(note)
    },
    {
      id: 'move',
      label: t('move.action'),
      icon: <FolderInput size={14} />,
      onSelect: () => setMovingNote(note)
    },
    {
      id: 'rename',
      label: t('note.rename'),
      icon: <Pencil size={14} />,
      onSelect: () => {
        openNote(note.id);
        setFocusTitleFor(note.id);
      }
    },
    'separator',
    {
      id: 'delete',
      label: t('note.delete'),
      icon: <Trash2 size={14} />,
      danger: true,
      onSelect: () => void handleDeleteNote(note)
    }
  ];

  /** Right-click on a [[link]]: open the note, or change how links to it look. */
  const linkMenuEntries = (target: string, rewrite: LinkRewrite, speaker?: string): MenuEntry[] => {
    const targetNote = vaultIndex.notesById.get(resolveNoteId(vaultIndex, target) ?? '');
    const current = targetNote?.frontmatter.linkStyle ?? '';
    const styles = ['', ...settings.linkStyles.map((s) => s.name)];
    if (current && !styles.includes(current)) styles.push(current);
    return [
      {
        id: 'tab',
        label: t('note.openInTab'),
        icon: <SquarePlus size={14} />,
        onSelect: () => handleOpenWikiLink(target, 'tab')
      },
      {
        id: 'split',
        label: t('common.openBeside'),
        hint: t('hint.shiftClick'),
        icon: <Columns2 size={14} />,
        onSelect: () => handleOpenWikiLink(target, 'split')
      },
      ...(targetNote
        ? []
        : [
            {
              id: 'alias',
              label: t('alias.ofShort'),
              icon: <AtSign size={14} />,
              onSelect: () =>
                handleNameNote(target, (linkText, noteName) => {
                  if (linkText && noteName) rewrite((raw) => pointLinksAt(raw, () => true, linkText, noteName));
                }, speaker)
            }
          ]),
      ...(targetNote && headingLinks(vaultIndex, '', targetNote.id).length > 0
        ? [
            {
              id: 'heading',
              label: t('heading.inNote'),
              icon: <Heading size={14} />,
              onSelect: () =>
                setHeadingRequest({
                  noteId: targetNote.id,
                  done: (next) => {
                    // The words on the page stay the same; only where the link leads changes.
                    if (next) rewrite((raw) => `[[${next}|${linkDisplayText(raw)}]]`);
                  }
                })
            }
          ]
        : []),
      {
        id: 'unlink',
        label: t('links.unlink'),
        icon: <Link2Off size={14} />,
        onSelect: () => rewrite(linkDisplayText)
      },
      'separator',
      { id: 'style-heading', label: t('linkStyle.change'), disabled: true, onSelect: () => undefined },
      ...styles.map((name) => ({
        id: `style-${name}`,
        label: name || t('linkStyle.default'),
        checked: current === name,
        onSelect: () => void handleSetLinkStyle(targetNote?.id ?? target, name)
      }))
    ];
  };

  const noteMenu = (note: NoteFile): MenuEntry[] => {
    const otherFlow: WritingFlow = note.frontmatter.flow === 'dialogue' ? 'context' : 'dialogue';
    return [
      {
        id: 'type',
        label: t(`changeType.action.${otherFlow}`),
        icon: <ArrowRightLeft size={14} />,
        onSelect: () => void handleChangeFlow(otherFlow)
      },
      splitNote
        ? {
            id: 'split',
            label: t('editor.closeSplit'),
            icon: <Columns2 size={14} />,
            onSelect: () => setSplitNoteId(null)
          }
        : {
            id: 'split',
            label: t('editor.split'),
            hint: t('editor.splitHint'),
            icon: <Columns2 size={14} />,
            onSelect: () => setQuickSwitcher('split')
          },
      {
        id: 'links',
        label: t('links.panel'),
        hint: 'Ctrl+Shift+\\',
        checked: showLinksPanel,
        onSelect: () => setShowLinksPanel((open) => !open)
      },
      {
        id: 'markdown',
        label: t('editor.showMarkdown'),
        hint: 'Ctrl+/',
        checked: showMarkdown,
        onSelect: () => setShowMarkdown((v) => !v)
      },
      {
        id: 'edit-bar',
        label: t('editBar.label'),
        checked: !editBar.hidden,
        onSelect: () => setEditBar((b) => ({ ...b, hidden: !b.hidden }))
      },
      'separator',
      {
        id: 'delete',
        label: t('note.delete'),
        icon: <Trash2 size={14} />,
        danger: true,
        onSelect: () => void handleDeleteNote(note)
      }
    ];
  };

  const renderEditor = (note: NoteFile, pane: 'main' | 'split') => {
    const target = scrollTarget && scrollTarget.noteId === note.id ? scrollTarget : null;
    if (note.frontmatter.flow === 'dialogue') {
      return (
        <DialogueComposer
          // A same-named note in another notes folder is a different note (own undo history).
          key={vaultPath}
          noteId={note.id}
          body={note.body}
          configuredSpeakers={note.frontmatter.speakers}
          vaultIndex={vaultIndex}
          autoFocusIfEmpty={pane === 'main'}
          idPrefix={pane}
          onChange={(nextBody, nextSpeakers) => handleUpdateBody(note.id, nextBody, nextSpeakers)}
          onOpenNote={handleOpenWikiLink}
          speakerNotes={note.frontmatter.speakerNotes}
          onSpeakerNotesChange={(map) => handleSetSpeakerNotes(note.id, map)}
          onNameNote={handleNameNote}
          preview={previewOptions}
          onHoverWikiLink={pane === 'main' ? setHoverInfo : undefined}
          onLinkContextMenu={(target, x, y, rewrite, speaker) => setLinkMenu({ target, x, y, rewrite, speaker })}
          onChooseHeading={(done) => setHeadingRequest({ done })}
          bar={barStore.ports[pane]}
        />
      );
    }
    return (
      <CodeMirrorEditor
        ref={pane === 'main' ? primaryEditorRef : undefined}
        // Includes the notes folder: a same-named note in another folder is a different note,
        // and must not inherit this one's undo history or cursor.
        noteId={`${pane}|${vaultPath}|${note.id}`}
        body={note.body}
        vaultIndex={vaultIndex}
        preview={previewOptions}
        autoFocusIfEmpty={pane === 'main'}
        scrollTarget={target}
        placeholderText={t('editor.placeholder')}
        saveImage={saveImage}
        onChange={(nextBody) => handleUpdateBody(note.id, nextBody)}
        onOpenWikiLink={handleOpenWikiLink}
        onHoverWikiLink={pane === 'main' ? setHoverInfo : undefined}
        onNameNote={handleNameNote}
        onChooseHeading={(done) => setHeadingRequest({ done })}
        onLinkContextMenu={(target, x, y, rewrite) => setLinkMenu({ target, x, y, rewrite })}
        onSelectionText={pane === 'main' ? setSelectionText : undefined}
        bar={barStore.ports[pane]}
      />
    );
  };

  const showEditor = !showOnboarding && activeNote;

  const showSidebar = !sidebarCollapsed && !showOnboarding;
  const showPanel = showLinksPanel && Boolean(activeNote) && !showOnboarding;
  usePanelSlide(showSidebar, '.nw-shell .nw-sidebar', 'left');
  usePanelSlide(showPanel, '.nw-shell .nw-context-drawer', 'right');
  // The page moves over with the panels and the toolbar.
  useLayoutSlide(`${showSidebar}|${showPanel}`, '.nw-shell .nw-edit-bar, .nw-shell .nw-tabbar, .nw-shell .nw-home-inner');
  useLayoutSlide(`${showSidebar}|${showPanel}|${editBar.side}|${editBar.hidden}`, '.nw-shell .nw-sheet-column');
  // Another note fades in, quickly.
  const shownNoteRef = useRef(activeNoteId);
  useLayoutEffect(() => {
    if (shownNoteRef.current === activeNoteId) return;
    shownNoteRef.current = activeNoteId;
    if (motionOn()) mainPaneRef.current?.animate([{ opacity: 0.35 }, { opacity: 1 }], { duration: 130, easing: 'ease-out' });
  }, [activeNoteId]);

  /** Drag (or arrow keys on) the edge of the note list to change its width. */
  const startSidebarResize = (event: React.PointerEvent<HTMLDivElement>) => {
    const startX = event.clientX;
    const startWidth = sidebarWidth;
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const onMove = (e: PointerEvent) =>
      setSidebarWidth(Math.min(SIDEBAR_WIDTH.max, Math.max(SIDEBAR_WIDTH.min, startWidth + e.clientX - startX)));
    const onUp = () => {
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
    };
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
  };

  /** Drag (or arrow keys on) the line between two notes side by side to share the width. */
  const startSplitResize = (event: React.PointerEvent<HTMLDivElement>) => {
    const main = mainPaneRef.current?.getBoundingClientRect().width ?? 0;
    const total = main + (splitPaneRef.current?.getBoundingClientRect().width ?? 0);
    if (!total) return;
    const startX = event.clientX;
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const onMove = (e: PointerEvent) => setSplitRatio(clampSplit((main + e.clientX - startX) / total));
    const onUp = () => {
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
    };
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
  };

  return (
    <div className="nw-shell">
      {showSidebar && (
        <>
          <Sidebar
            notes={notes}
            activeNoteId={activeNoteId}
            vaultPath={vaultPath}
            hasLinks={hasLinks}
            width={sidebarWidth}
            isDesktop={isDesktop}
            onCollapse={() => setSidebarCollapsed(true)}
            onOpenNote={(id, mode) => openNote(id, mode)}
            onCreateNote={(title, flow, folder) => void handleCreateNote(title, flow, 'tab', folder)}
            folders={folders}
            onCreateInFolder={(folder) => {
              const title = uniqueTitle(t('new.context'), folder);
              void handleCreateNote(title, 'context', 'tab', folder).then(() => setFocusTitleFor(noteKey(folder, title)));
            }}
            onCreateFolder={handleCreateFolder}
            onMoveNote={(id, folder) => void handleMoveNote(id, folder)}
            noteMenu={noteActions}
            sort={noteSort}
            onChangeSort={setNoteSort}
            onOpenGraph={() => setShowGraph(true)}
            onOpenSettings={(section) => setSettingsSection(section ?? 'general')}
            onChangeFolder={async () => {
              const res = await handlePickFolder();
              if (res && !res.ok) pushToast({ tone: 'error', message: t(`folder.error.${res.error}`) });
            }}
            onOpenFolder={() => void backend?.openFolder?.()}
          />
          <div
            className="nw-sidebar-resizer"
            role="separator"
            aria-orientation="vertical"
            aria-label={t('sidebar.resize')}
            aria-valuemin={SIDEBAR_WIDTH.min}
            aria-valuemax={SIDEBAR_WIDTH.max}
            aria-valuenow={sidebarWidth}
            tabIndex={0}
            title={t('sidebar.resizeHint')}
            onPointerDown={startSidebarResize}
            onDoubleClick={() => setSidebarWidth(SIDEBAR_WIDTH.default)}
            onKeyDown={(e) => {
              const step = e.key === 'ArrowLeft' ? -16 : e.key === 'ArrowRight' ? 16 : 0;
              if (!step) return;
              e.preventDefault();
              setSidebarWidth((w) => Math.min(SIDEBAR_WIDTH.max, Math.max(SIDEBAR_WIDTH.min, w + step)));
            }}
          />
        </>
      )}

      <div className="nw-main-column">
        <div className={`nw-titlebar ${isDesktop ? 'is-desktop' : ''}`}>
          {!showOnboarding && sidebarCollapsed && (
            <button
              type="button"
              className="nw-icon-btn"
              onClick={() => setSidebarCollapsed(false)}
              title={t('sidebar.show')}
              aria-label={t('sidebar.show')}
            >
              <PanelLeft size={15} />
            </button>
          )}
          {!showOnboarding && (
            <button
              type="button"
              className={`nw-icon-btn nw-home-btn ${!activeNote ? 'is-active' : ''}`}
              onClick={() => setActiveNoteId(null)}
              title={t('home.button')}
              aria-label={t('home.button')}
              aria-pressed={!activeNote}
            >
              <House size={15} />
            </button>
          )}
          <TabBar
            tabs={showOnboarding ? [] : tabInfos}
            activeId={activeNoteId}
            onSelect={(id) => openNote(id)}
            onClose={closeTab}
          />
          {showEditor && (
            <button
              type="button"
              className={`nw-icon-btn ${showLinksPanel ? 'is-active' : ''}`}
              onClick={() => setShowLinksPanel((open) => !open)}
              title={t(showLinksPanel ? 'links.hideHint' : 'links.showHint')}
              aria-label={t(showLinksPanel ? 'links.hide' : 'links.show')}
              aria-pressed={showLinksPanel}
            >
              <PanelRight size={15} />
            </button>
          )}
        </div>

      <div className="nw-body-layout">
        <main className="nw-main">
          {showOnboarding ? (
            <WelcomeOnboarding
              vaultPath={vaultPath}
              isDesktop={isDesktop}
              hasExistingNotes={notes.length > 0}
              onPickFolder={handlePickFolder}
              onSetFolderPath={handleSetFolderPath}
              onOpenQuickStart={handleOpenExamples}
              onStartBlank={(flow) => void handleCreateNote(uniqueTitle(t(`new.${flow}`)), flow, 'tab')}
              onDismiss={() => setShowOnboarding(false)}
            />
          ) : !activeNote ? (
            <HomeView
              notes={notes}
              onOpenNote={(id, mode) => openNote(id, mode)}
              onCreate={(flow) => void handleCreateNote(uniqueTitle(t(`new.${flow}`)), flow, 'tab')}
              onSearch={() => setQuickSwitcher('open')}
              onOpenExamples={() => void handleOpenExamples()}
              noteMenu={noteActions}
            />
          ) : (
            <>
              <div className="nw-workspace-panes">
                <div className={`nw-canvas is-bar-${editBar.side}`}>
                {!editBar.hidden && (
                  <EditBar
                    store={barStore}
                    side={editBar.side}
                    onSideChange={(side) => setEditBar((b) => ({ ...b, side }))}
                    onHide={() => {
                      setEditBar((b) => ({ ...b, hidden: true }));
                      pushToast({
                        key: 'edit-bar',
                        message: t('editBar.hidden'),
                        actionLabel: t('editBar.show'),
                        onAction: () => setEditBar((b) => ({ ...b, hidden: false }))
                      });
                    }}
                    settings={settings}
                    onSettingsChange={(patch) => setSettings((s) => ({ ...s, ...patch }))}
                    fontOptions={editorFontOptions(fontFamilies, settings.editorFont, t)}
                    onDisplayOpen={() => setFontListUsed(true)}
                  />
                )}
                <div className="nw-canvas-panes">
                <div
                  className="nw-sheet-pane"
                  onFocusCapture={() => barStore.activate('main')}
                  ref={mainPaneRef}
                  style={splitNote ? { flex: `${splitRatio} 1 0` } : undefined}
                >
                  <div className="nw-sheet-column">
                    <header className="nw-sheet-header">
                      <div className="nw-note-meta">
                        <span className="nw-type-label">
                          {activeNote.frontmatter.flow === 'dialogue' ? (
                            <MessageCircle size={13} aria-hidden="true" />
                          ) : (
                            <FileText size={13} aria-hidden="true" />
                          )}
                          {t(`flow.${activeNote.frontmatter.flow}`)}
                        </span>
                        <div className="nw-note-actions">
                          <LinkStylePicker
                            noteTitle={activeNote.title}
                            value={activeNote.frontmatter.linkStyle}
                            settings={settings}
                            mode={themeMode}
                            onPick={(style) => void handleSetLinkStyle(activeNote.id, style)}
                            onSettingsChange={setSettings}
                          />
                          <MenuButton
                            className="nw-icon-btn"
                            label={t('note.menu', { title: activeNote.title })}
                            entries={noteMenu(activeNote)}
                          >
                            <MoreHorizontal size={16} />
                          </MenuButton>
                        </div>
                      </div>

                      <input
                        ref={titleInputRef}
                        key={activeNote.id}
                        type="text"
                        className="nw-title-input"
                        defaultValue={activeNote.title}
                        placeholder={t('common.title')}
                        aria-label={t('common.title')}
                        aria-invalid={activeTitleError ? true : undefined}
                        aria-describedby={activeTitleError ? 'note-title-error' : undefined}
                        onChange={() => {
                          if (activeTitleError) setTitleError(null);
                        }}
                        onBlur={(e) => void handleRenameActiveNote(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            const input = e.currentTarget;
                            void handleRenameActiveNote(input.value).then((ok) => {
                              if (ok) primaryEditorRef.current?.focus();
                              else input.focus();
                            });
                          } else if (e.key === 'Escape') {
                            e.preventDefault();
                            e.currentTarget.value = activeNote.title;
                            setTitleError(null);
                          }
                        }}
                      />
                      {activeTitleError && (
                        <p id="note-title-error" role="alert" className="nw-title-error">
                          {t(`title.error.${activeTitleError.problem}`, { title: activeTitleError.title })}
                        </p>
                      )}
                    </header>

                    {renderEditor(activeNote, 'main')}
                  </div>
                </div>

                {splitNote && (
                  <div
                    className="nw-split-resizer"
                    role="separator"
                    aria-orientation="vertical"
                    aria-label={t('editor.splitResize')}
                    aria-valuemin={SPLIT_RATIO.min * 100}
                    aria-valuemax={SPLIT_RATIO.max * 100}
                    aria-valuenow={Math.round(splitRatio * 100)}
                    tabIndex={0}
                    title={t('sidebar.resizeHint')}
                    onPointerDown={startSplitResize}
                    onDoubleClick={() => setSplitRatio(SPLIT_RATIO.default)}
                    onKeyDown={(e) => {
                      const step = e.key === 'ArrowLeft' ? -0.05 : e.key === 'ArrowRight' ? 0.05 : 0;
                      if (!step) return;
                      e.preventDefault();
                      setSplitRatio((r) => clampSplit(r + step));
                    }}
                  />
                )}
                {splitNote && (
                  <div
                    className="nw-sheet-pane is-secondary"
                    onFocusCapture={() => barStore.activate('split')}
                    ref={splitPaneRef}
                    style={{ flex: `${1 - splitRatio} 1 0` }}
                  >
                    <div className="nw-sheet-column">
                      <div className="nw-split-header">
                        <button
                          type="button"
                          className="nw-split-title"
                          onClick={() => setQuickSwitcher('split')}
                          title={t('editor.selectSplit')}
                        >
                          {splitNote.frontmatter.flow === 'dialogue' ? (
                            <MessageCircle size={13} aria-hidden="true" />
                          ) : (
                            <FileText size={13} aria-hidden="true" />
                          )}
                          <span>{splitNote.title}</span>
                        </button>
                        <button
                          type="button"
                          className="nw-icon-btn"
                          onClick={() => setSplitNoteId(null)}
                          aria-label={t('editor.closeSplit')}
                          title={t('editor.closeSplit')}
                        >
                          <X size={14} />
                        </button>
                      </div>
                      {renderEditor(splitNote, 'split')}
                    </div>
                  </div>
                )}

                </div>
                </div>

                {showLinksPanel && (
                  <ContextPanel
                    note={activeNote}
                    vaultIndex={vaultIndex}
                    onOpenNote={(id, mode, line) => openNote(id, mode, line ? { line } : undefined)}
                    onOpenTarget={(title) => handleOpenWikiLink(title, 'tab')}
                    onLinkMention={handleLinkMention}
                    onOpenFullGraph={() => setShowGraph(true)}
                    onClose={() => setShowLinksPanel(false)}
                    noteLinks={activeNoteLinks}
                    onJumpToLink={activeNote.frontmatter.flow === 'dialogue' ? undefined : handleJumpToLink}
                    onFixLink={handleFixLink}
                    onNameLink={handleNameLink}
                    onAliasesChange={(aliases) => handleSetAliases(activeNote.id, aliases)}
                    linkAppearance={linkAppearance}
                  />
                )}
              </div>

              <footer className="nw-quiet-footer">
                <button
                  type="button"
                  className={`nw-neuron-pill-trigger ${activeConnectionCount === 0 ? 'is-empty' : ''}`}
                  onClick={() => setShowLinksPanel((d) => !d)}
                  aria-pressed={showLinksPanel}
                >
                  <Link2 size={12} aria-hidden="true" />
                  <span>
                    {activeConnectionCount === 0
                      ? t('links.none')
                      : count('links.count', activeConnectionCount)}
                  </span>
                </button>

                <div className="nw-footer-right">
                  <WordCountButton
                    body={activeNote.body}
                    selection={selectionText}
                    extraRows={dialogueTurns !== null ? [{ label: t('stats.turns'), value: dialogueTurns }] : []}
                  />
                  <span className={`nw-save-status is-${saveState.status}`} role="status">
                    {saveState.status === 'saving' ? (
                      <>
                        <LoaderCircle size={13} className="nw-spin" aria-hidden="true" /> {t('editor.saving')}
                      </>
                    ) : saveState.status === 'error' ? (
                      <>
                        {t(folderSwitchBlocked ? 'editor.saveErrorFolder' : 'editor.saveError')}
                        <button
                          type="button"
                          className="nw-save-retry-btn"
                          onClick={() => void saveQueueRef.current?.retryFailed()}
                        >
                          {t('common.retry')}
                        </button>
                      </>
                    ) : (
                      <>
                        <Check size={13} aria-hidden="true" /> {t('editor.saved')}
                      </>
                    )}
                  </span>
                </div>
              </footer>
            </>
          )}
        </main>
      </div>
      </div>

      {hoverInfo && (
        <HoverPreviewCard
          target={hoverInfo.target}
          note={vaultIndex.notesById.get(resolveNoteId(vaultIndex, hoverInfo.target) ?? '')}
          x={hoverInfo.x}
          y={hoverInfo.y}
          onOpen={handleOpenWikiLink}
          onClose={() => setHoverInfo(null)}
        />
      )}

      {aliasRequest && (
        <AliasDialog
          name={aliasRequest.name}
          speaker={aliasRequest.speaker}
          vaultIndex={vaultIndex}
          onCreate={handleCreateQuietly}
          onChoose={(note, remember, by) => {
            const name = cleanAlias(aliasRequest.name);
            const noteName = linkNameOf(vaultIndex, note);
            if (remember) handleSetAliases(note.id, addAlias(note, name, by));
            setAliasRequest(null);
            aliasRequest.done(`${noteName}|${name}`, noteName);
          }}
          onClose={() => {
            setAliasRequest(null);
            aliasRequest.done(null);
          }}
        />
      )}

      {headingRequest && (
        <HeadingDialog
          vaultIndex={vaultIndex}
          noteId={headingRequest.noteId}
          onChoose={(target) => {
            setHeadingRequest(null);
            headingRequest.done(target);
          }}
          onClose={() => {
            setHeadingRequest(null);
            headingRequest.done(null);
          }}
        />
      )}

      {movingNote && (
        <MoveToFolderDialog
          note={movingNote}
          folders={folders}
          onMove={(folder) => void handleMoveNote(movingNote.id, folder)}
          onCreateFolder={(name) => handleCreateFolder(name, '')}
          onClose={() => setMovingNote(null)}
        />
      )}

      {linkMenu && (
        <MenuPanel
          entries={linkMenuEntries(linkMenu.target, linkMenu.rewrite, linkMenu.speaker)}
          anchor={{ x: linkMenu.x, y: linkMenu.y }}
          label={t('note.menu', { title: linkMenu.target })}
          onClose={() => setLinkMenu(null)}
        />
      )}

      {quickSwitcher && (
        <QuickSwitcher
          notes={notes}
          purpose={quickSwitcher}
          onOpen={(id, mode) => openNote(id, mode)}
          onCreateNote={(title, flow, mode) => void handleCreateNote(title, flow, mode)}
          onClose={() => setQuickSwitcher(null)}
        />
      )}

      {settingsSection && (
        <ThemeSettingsModal
          settings={settings}
          onChange={setSettings}
          onClose={() => setSettingsSection(null)}
          isDesktop={isDesktop}
          vaultPath={vaultPath}
          onPickVaultFolder={handlePickFolder}
          onOpenVaultFolder={() => void backend?.openFolder?.()}
          fontFamilies={fontFamilies}
          fontScan={fontScan}
          onPickFontFolder={async () => {
            const folder = await window.neuronDesktop?.pickFontFolder(t('settings.pickFontFolder'));
            if (folder) setSettings((s) => ({ ...s, fontFolder: folder }));
          }}
          onClearFontFolder={() =>
            setSettings((s) => ({
              ...s,
              fontFolder: '',
              editorFont: customFamilyOf(s.editorFont) ? 'inter' : s.editorFont,
              uiFont: customFamilyOf(s.uiFont) ? 'inter' : s.uiFont
            }))
          }
          initialSection={settingsSection === 'folder' ? 'folder' : undefined}
          onBeforeUpdate={async () => {
            const queue = saveQueueRef.current;
            if (!queue) return true;
            await queue.flushAll();
            return !queue.hasFailures;
          }}
        />
      )}

      {showGraph && (
        <GraphModal
          vaultIndex={vaultIndex}
          activeNoteId={activeNoteId}
          onSelectNote={(id) => {
            if (vaultIndex.notesById.has(id)) openNote(id, 'tab');
            else handleOpenWikiLink(vaultIndex.ghostTargets.get(id) || id, 'tab');
          }}
          onClose={() => setShowGraph(false)}
        />
      )}

      {confirmDialog}
      {toastHost}
    </div>
  );
}
