import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRightLeft,
  Check,
  Columns2,
  FileText,
  House,
  Link2,
  LoaderCircle,
  MessageCircle,
  MoreHorizontal,
  PanelLeft,
  PanelRight,
  Tag,
  Trash2,
  X
} from 'lucide-react';
import type { EditorSettings, LinkGroup, NoteFile, UnlinkedMention, WritingFlow } from './types/vault';
import { DEFAULT_SETTINGS, FONT_SIZE_RANGE, migrateSettings } from './types/vault';
import {
  buildVaultIndex,
  createNoteObject,
  getTitleProblem,
  normalizeNoteId,
  renameWikiLinkTargets,
  updateNoteBody,
  updateNoteFrontmatter
} from './core/vaultIndexer';
import type { TitleProblem } from './core/vaultIndexer';
import { parseDialogueBody, renameSpeakerInBody } from './core/dialogueParser';
import { suggestionsForMissing, summarizeNoteLinks } from './core/linkGuard';
import type { NoteLinkSummary } from './core/linkGuard';
import { NoteSaveQueue, SaveStateSnapshot } from './core/autosaveManager';
import { createStarterNote, createVaultBackend, getQuickStartNote, VaultBackend } from './storage/vaultStorage';
import type { FolderSelectionResult } from './storage/vaultStorage';
import { CodeMirrorEditor, CodeMirrorEditorHandle, HoverLinkInfo } from './editor/CodeMirrorEditor';
import type { LinkOpenMode, PreviewOptions, ScrollTarget } from './editor/CodeMirrorEditor';
import { DialogueComposer } from './components/DialogueComposer';
import { WelcomeOnboarding } from './components/WelcomeOnboarding';
import { Sidebar } from './components/Sidebar';
import type { OpenMode } from './components/Sidebar';
import { TabBar } from './components/TabBar';
import { ContextPanel } from './components/ContextPanel';
import { HoverPreviewCard } from './components/HoverPreviewCard';
import { QuickSwitcher } from './components/QuickSwitcher';
import { ThemeSettingsModal } from './components/ThemeSettingsModal';
import { GraphModal } from './components/GraphModal';
import { HomeView } from './components/HomeView';
import { WordCountButton } from './components/WordCountButton';
import { SelectMenu } from './components/ui/SelectMenu';
import { MenuButton } from './components/ui/Menu';
import type { MenuEntry } from './components/ui/Menu';
import { useConfirm, useToasts } from './components/ui/Feedback';
import { customFamilyOf, fontStack, groupFontFiles, loadFontFamily } from './fonts/fontManager';
import type { FontFamilyOption } from './fonts/fontManager';
import { useLanguage } from './i18n/LanguageProvider';
import type { Translator } from './i18n/messages';
import { buildTheme, pillAppearance } from './styles/themeColors';

const SETTINGS_STORAGE_KEY = 'neuron_writer_v2_settings';
const LINKS_PANEL_KEY = 'neuron_writer_links_open';
const SIDEBAR_WIDTH_KEY = 'neuron_writer_sidebar_width';
const SIDEBAR_WIDTH = { min: 200, max: 420, default: 248 } as const;
/** Colour tokens a custom accent overrides (see buildTheme). */
const THEME_TOKENS = [
  'bg-canvas', 'bg-sidebar', 'bg-elevated', 'bg-pill', 'bg-pill-hover', 'bg-active', 'border-hairline',
  'border-focus', 'text-primary', 'text-secondary', 'text-muted', 'accent', 'accent-hover', 'accent-soft',
  'on-accent', 'highlight-bg', 'shadow-float'
];
const tabsStorageKey = (vaultPath: string) => `neuron_writer_tabs:${vaultPath.toLowerCase()}`;

interface TitleError {
  noteId: string;
  problem: TitleProblem | 'duplicate' | 'saveFailed';
  title: string;
}

/** Starting link groups, named in the interface language: characters and places. */
function presetLinkGroups(t: Translator['t']): LinkGroup[] {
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
      // Settings saved before link groups existed get the presets once.
      return parsed.linkGroups === undefined ? { ...settings, linkGroups: presetLinkGroups(t) } : settings;
    }
  } catch {
    // Fall back to defaults when storage is unavailable or unreadable.
  }
  return { ...DEFAULT_SETTINGS, linkGroups: presetLinkGroups(t) };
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
  // Text selected in the editor, for the word-count panel.
  const [selectionText, setSelectionText] = useState<string | null>(null);

  const [quickSwitcher, setQuickSwitcher] = useState<null | 'open' | 'split'>(null);
  const [settingsSection, setSettingsSection] = useState<null | 'general' | 'folder'>(null);
  const [showGraph, setShowGraph] = useState(false);
  const [hoverInfo, setHoverInfo] = useState<HoverLinkInfo | null>(null);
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
      const loaded = await b.loadAllNotes();
      if (cancelled) return;
      setNotes(loaded);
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

  // Collapse the note list automatically on narrow windows, and bring it back when wide.
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 900px)');
    const onChange = (e: MediaQueryListEvent) => setSidebarCollapsed(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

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
      .filter((f) => settingsSection !== null || inUse.has(f.family))
      .slice(0, 40)
      .forEach((f) => void loadFontFamily(f).catch(() => undefined));
  }, [fontFamilies, settings.editorFont, settings.uiFont, settingsSection]);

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
  const activeNote = activeNoteId ? vaultIndex.notesById.get(activeNoteId) ?? null : null;
  const splitNote = splitNoteId ? vaultIndex.notesById.get(splitNoteId) ?? null : null;
  const themeMode = settings.theme === 'velvet-rose' ? 'dark' : 'light';

  /** How links to a note look, from the note's link group (or the default look). */
  const linkAppearance = useCallback(
    (targetId: string) => {
      const group = vaultIndex.notesById.get(targetId)?.frontmatter.group;
      const style = (group && settings.linkGroups.find((g) => g.name === group)) || settings.defaultLinkStyle;
      return pillAppearance(style, themeMode);
    },
    [vaultIndex, settings.linkGroups, settings.defaultLinkStyle, themeMode]
  );

  // Missing link targets that are probably typos of existing notes.
  const linkSuggestions = useMemo(() => suggestionsForMissing(vaultIndex), [vaultIndex]);

  const previewOptions = useMemo<PreviewOptions>(
    () => ({
      linkAppearance,
      suggestions: linkSuggestions,
      typoHint: (title: string) => t('links.didYouMean', { title }),
      loadImage: (path: string) => backend?.attachmentUrl(path) ?? Promise.resolve(null)
    }),
    [linkAppearance, linkSuggestions, t, backend]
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
    async (title: string, flow: WritingFlow, mode: OpenMode = 'tab') => {
      if (!backend) return;
      const existing = vaultIndex.notesById.get(normalizeNoteId(title));
      if (existing) {
        openNote(existing.id, mode);
        return;
      }
      const problem = getTitleProblem(title);
      if (problem) {
        pushToast({ tone: 'error', message: t(`title.error.${problem}`, { title }) });
        return;
      }
      const created = createStarterNote(title, flow, locale);
      try {
        await backend.saveNote(created);
        await backend.completeOnboarding();
      } catch {
        pushToast({ tone: 'error', message: t('create.error', { title }) });
        return;
      }
      setNotes((prev) => [created, ...prev]);
      openNote(created.id, mode);
    },
    [backend, vaultIndex.notesById, locale, openNote, pushToast, t]
  );

  /** A title like "Ghi chú mới", "Ghi chú mới 2", … that no note uses yet. */
  const uniqueTitle = useCallback(
    (base: string) => {
      let title = base;
      for (let n = 2; vaultIndex.notesById.has(normalizeNoteId(title)); n++) title = `${base} ${n}`;
      return title;
    },
    [vaultIndex.notesById]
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

      // Never let a rename overwrite another note's file.
      const nextId = normalizeNoteId(cleanTitle);
      if (nextId !== activeNote.id && vaultIndex.notesById.has(nextId)) {
        showError('duplicate');
        return false;
      }
      const problem = getTitleProblem(cleanTitle);
      if (problem) {
        showError(problem);
        return false;
      }

      const oldId = activeNote.id;
      const oldTitle = activeNote.title;
      const oldFilename = activeNote.filename;

      // A character's note may also be a speaker in dialogues: offer to rename those lines.
      const speakingIn = Array.from(vaultIndex.notesById.values()).filter(
        (n) =>
          n.id !== oldId &&
          n.frontmatter.flow === 'dialogue' &&
          n.frontmatter.speakers.some((s) => s.toLowerCase() === oldTitle.toLowerCase())
      );
      let renameSpeakers = false;
      if (speakingIn.length > 0) {
        const lines = speakingIn.reduce(
          (sum, n) => sum + renameSpeakerInBody(n.body, oldTitle, cleanTitle).count,
          0
        );
        renameSpeakers = await confirm({
          title: t('rename.speakersTitle'),
          body: count('rename.speakersBody', lines, {
            old: oldTitle,
            title: cleanTitle,
            notes: speakingIn.length
          }),
          confirmLabel: t('rename.speakersConfirm'),
          cancelLabel: t('rename.speakersSkip')
        });
      }

      await saveQueueRef.current?.cancelAndSettle(oldId);
      const renamed = createNoteObject(
        cleanTitle,
        renameWikiLinkTargets(activeNote.body, oldId, cleanTitle),
        activeNote.frontmatter,
        Date.now()
      );

      try {
        await backend.saveNote(renamed);
        if (oldFilename.toLowerCase() !== renamed.filename.toLowerCase()) {
          await backend.deleteNote(oldFilename);
        }
      } catch {
        showError('saveFailed');
        return false;
      }

      // Keep [[links]] (and, if agreed, speaker names) in other notes pointing at the new title.
      const updatedNotes = new Map<string, NoteFile>();
      for (const note of vaultIndex.notesById.values()) {
        if (note.id === oldId) continue;
        let nextBody = renameWikiLinkTargets(note.body, oldId, cleanTitle);
        let nextSpeakers = note.frontmatter.speakers;
        if (renameSpeakers && speakingIn.includes(note)) {
          nextBody = renameSpeakerInBody(nextBody, oldTitle, cleanTitle).body;
          nextSpeakers = nextSpeakers.map((s) => (s.toLowerCase() === oldTitle.toLowerCase() ? cleanTitle : s));
        }
        if (nextBody !== note.body || nextSpeakers !== note.frontmatter.speakers) {
          let updated = updateNoteBody(note, nextBody);
          if (nextSpeakers !== note.frontmatter.speakers) {
            updated = updateNoteFrontmatter(updated, { speakers: nextSpeakers });
          }
          updatedNotes.set(note.id, updated);
          persistNote(updated);
        }
      }

      setTitleError(null);
      setNotes((prev) => prev.map((n) => (n.id === oldId ? renamed : updatedNotes.get(n.id) ?? n)));
      replaceOpenNote(oldId, renamed.id);
      return true;
    },
    [activeNote, backend, t, count, confirm, vaultIndex.notesById, persistNote, replaceOpenNote]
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
        await backend.trashNote(latest.filename);
      } catch {
        pushToast({ tone: 'error', message: t('delete.error', { title: note.title }) });
        return;
      }
      setNotes((prev) => prev.filter((n) => n.id !== note.id));
      removeOpenNote(note.id);
      pushToast({
        message: t(backend.isDesktop ? 'delete.doneDesktop' : 'delete.doneLocal', { title: note.title }),
        actionLabel: t('common.undo'),
        onAction: async () => {
          try {
            await backend.saveNote(latest);
          } catch {
            pushToast({ tone: 'error', message: t('delete.undoError', { title: note.title }) });
            return;
          }
          setNotes((prev) => (prev.some((n) => n.id === latest.id) ? prev : [latest, ...prev]));
          openNote(latest.id, 'tab');
        }
      });
    },
    [backend, confirm, t, vaultIndex.notesById, pushToast, removeOpenNote, openNote]
  );

  const handleOpenQuickStart = useCallback(async () => {
    if (!backend) return;
    const guide = getQuickStartNote(locale);
    if (!vaultIndex.notesById.has(guide.id)) {
      await backend.saveNote(guide);
      setNotes((current) => [guide, ...current]);
    }
    await backend.completeOnboarding();
    openNote(guide.id, 'tab');
  }, [backend, locale, vaultIndex.notesById, openNote]);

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
      setVaultPath(path);
      const loaded = await backend.loadAllNotes();
      setNotes(loaded);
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
      const existing = vaultIndex.notesById.get(normalizeNoteId(target));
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
          const match = vaultIndex.notesById.get(normalizeNoteId(suggestion));
          if (match) openNote(match.id, mode);
        } else if (choice === 'secondary') {
          void handleCreateNote(target, 'context', mode);
        }
      });
    },
    [vaultIndex.notesById, openNote, handleCreateNote, linkSuggestions, choose, t]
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

  /** Sets the link group of the open note ('' = no group). */
  const handleSetGroup = useCallback(
    (group: string) => {
      if (!activeNote) return;
      const updated = updateNoteFrontmatter(activeNote, { group: group || undefined });
      setNotes((prev) => prev.map((n) => (n.id === activeNote.id ? updated : n)));
      persistNote(updated);
    },
    [activeNote, persistNote]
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

  const groupOptions = useMemo(() => {
    const names = settings.linkGroups.map((g) => g.name);
    const current = activeNote?.frontmatter.group;
    if (current && !names.includes(current)) names.push(current);
    return [{ value: '', label: t('linkStyle.noGroup') }, ...names.map((n) => ({ value: n, label: n }))];
  }, [settings.linkGroups, activeNote, t]);

  const activeTitleError =
    titleError && activeNote && titleError.noteId === activeNote.id ? titleError : null;

  const tabInfos = tabs
    .map((id) => vaultIndex.notesById.get(id))
    .filter((n): n is NoteFile => Boolean(n))
    .map((n) => ({ id: n.id, title: n.title, flow: n.frontmatter.flow }));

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
          noteId={note.id}
          body={note.body}
          configuredSpeakers={note.frontmatter.speakers}
          vaultIndex={vaultIndex}
          autoFocusIfEmpty={pane === 'main'}
          idPrefix={pane}
          onChange={(nextBody, nextSpeakers) => handleUpdateBody(note.id, nextBody, nextSpeakers)}
          onOpenNote={handleOpenWikiLink}
        />
      );
    }
    return (
      <CodeMirrorEditor
        ref={pane === 'main' ? primaryEditorRef : undefined}
        noteId={pane === 'main' ? note.id : `split-${note.id}`}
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
        onSelectionText={pane === 'main' ? setSelectionText : undefined}
      />
    );
  };

  const showEditor = !showOnboarding && activeNote;

  const showSidebar = !sidebarCollapsed && !showOnboarding;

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
            onCreateNote={(title, flow) => void handleCreateNote(title, flow, 'tab')}
            onRenameNote={(id) => {
              openNote(id);
              setFocusTitleFor(id);
            }}
            onDeleteNote={(note) => void handleDeleteNote(note)}
            onOpenQuickSwitcher={() => setQuickSwitcher('open')}
            onOpenGraph={() => setShowGraph(true)}
            onOpenSettings={(section) => setSettingsSection(section ?? 'general')}
            onOpenGuide={() => void handleOpenQuickStart()}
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
              onOpenQuickStart={handleOpenQuickStart}
              onStartBlank={(flow) => void handleCreateNote(uniqueTitle(t(`new.${flow}`)), flow, 'tab')}
              onDismiss={() => setShowOnboarding(false)}
            />
          ) : !activeNote ? (
            <HomeView
              notes={notes}
              onOpenNote={(id, mode) => openNote(id, mode)}
              onCreate={(flow) => void handleCreateNote(uniqueTitle(t(`new.${flow}`)), flow, 'tab')}
              onSearch={() => setQuickSwitcher('open')}
              onOpenGuide={() => void handleOpenQuickStart()}
            />
          ) : (
            <>
              <div className="nw-workspace-panes">
                <div className="nw-sheet-pane">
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
                          <SelectMenu
                            className="nw-group-picker"
                            value={activeNote.frontmatter.group ?? ''}
                            options={groupOptions}
                            label={t('linkStyle.groupFor', { title: activeNote.title })}
                            renderValue={(option) => (
                              <>
                                <Tag size={12} aria-hidden="true" />
                                <span>{option?.value ? option.label : t('linkStyle.noGroup')}</span>
                              </>
                            )}
                            onChange={handleSetGroup}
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
                  <div className="nw-sheet-pane is-secondary">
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
          note={vaultIndex.notesById.get(normalizeNoteId(hoverInfo.target))}
          x={hoverInfo.x}
          y={hoverInfo.y}
          onOpen={handleOpenWikiLink}
          onClose={() => setHoverInfo(null)}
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
