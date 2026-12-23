import type { NoteFile, WritingFlow } from '../types/vault';
import { cleanFolderPath, createNoteObject, notePath } from '../core/vaultIndexer';
import { createTranslator, DEFAULT_LOCALE } from '../i18n/messages';
import type { Locale } from '../i18n/messages';
import type { LatestRelease } from '../../electron/updateCheck.cjs';

type FolderSelectionError = 'notReady' | 'empty' | 'absolute' | 'unavailable' | 'unsaved';
export type FolderSelectionResult =
  | { ok: true; vaultPath: string }
  | { ok: false; error: FolderSelectionError };

interface DesktopBridge {
  isDesktop: boolean;
  getInfo: () => Promise<{ vaultPath: string; hasCompletedOnboarding: boolean }>;
  completeOnboarding: () => Promise<{ vaultPath: string; hasCompletedOnboarding: boolean }>;
  pickFolder: (title: string) => Promise<{ vaultPath: string; hasCompletedOnboarding: boolean } | null>;
  setFolderPath: (
    customPath: string
  ) => Promise<FolderSelectionResult>;
  loadNotes: () => Promise<
    Array<{ filename: string; title: string; folder?: string; content: string; updatedAt: number }>
  >;
  /** `exclusive` fails with Error('exists') instead of replacing a file that is already there. */
  saveNote: (
    filename: string,
    content: string,
    vaultPath?: string,
    exclusive?: boolean,
    folder?: string
  ) => Promise<boolean>;
  /** Paths are relative to the notes folder: "Công việc/Tuxi.md". */
  deleteNote: (relPath: string) => Promise<boolean>;
  trashNote: (relPath: string) => Promise<boolean>;
  listFolders: () => Promise<string[]>;
  createFolder: (relPath: string) => Promise<'created' | 'exists'>;
  moveNote: (fromRel: string, toRel: string) => Promise<'moved' | 'exists'>;
  openFolder: () => Promise<boolean>;
  pickFontFolder: (title: string) => Promise<string | null>;
  scanFonts: (folder: string) => Promise<{ ok: boolean; fonts: FontFileInfo[] }>;
  readFont: (file: string) => Promise<ArrayBuffer>;
  saveAttachment: (name: string, data: ArrayBuffer) => Promise<string>;
  readAttachment: (relPath: string) => Promise<ArrayBuffer>;
  setTitleBarColors: (color: string, symbolColor: string) => Promise<void>;
  setZoom: (factor: number) => Promise<void>;
  confirmDelete: (message: string, buttons: [string, string]) => Promise<boolean>;
  getAppInfo: () => Promise<AppInfo>;
  checkForUpdate: () => Promise<UpdateCheckResult>;
  downloadUpdate: () => Promise<UpdateActionResult>;
  cancelUpdateDownload: () => Promise<void>;
  installUpdate: (locale: Locale) => Promise<UpdateActionResult>;
  openReleasePage: (which: 'page' | 'zip') => Promise<void>;
  onUpdateProgress: (listener: (progress: { received: number; total: number }) => void) => () => void;
}

/** See `app:getInfo` and `update:*` in electron/main.cjs. */
export interface AppInfo {
  version: string;
  installKind: 'installed' | 'portable' | 'dev';
}

export type UpdateCheckResult =
  | Exclude<LatestRelease, { status: 'error' }>
  | { status: 'error'; error: 'invalid' | 'notFound' | 'server' | 'network' };

export type UpdateActionResult =
  | { ok: true }
  | { ok: false; error: 'notAvailable' | 'busy' | 'checksum' | 'cancelled' | 'network' | 'notInstalled' | 'launch' };

/** A font file found in the user's fonts folder (see `fonts:scan` in electron/main.cjs). */
export interface FontFileInfo {
  file: string;
  family: string;
  weight: number;
  italic: boolean;
  variable: boolean;
}

declare global {
  interface Window {
    neuronDesktop?: DesktopBridge;
  }
}

export interface VaultBackend {
  isDesktop: boolean;
  vaultPath: string;
  hasCompletedOnboarding: boolean;
  completeOnboarding: () => Promise<void>;
  pickFolder: (title: string) => Promise<string | null>;
  setFolderPath: (
    customPath: string
  ) => Promise<FolderSelectionResult>;
  loadAllNotes: () => Promise<NoteFile[]>;
  /**
   * Writes a note. Pass `vaultPath` to pin the write to that notes folder:
   * the desktop backend refuses it if the current folder is different.
   */
  saveNote: (note: NoteFile, vaultPath?: string) => Promise<void>;
  /** Writes a new note only if no file has its name yet; 'exists' leaves the old file untouched. */
  createNote: (note: NoteFile) => Promise<'created' | 'exists'>;
  /** Removes a file for good (used when a rename has already written the new file). Takes notePath(). */
  deleteNote: (relPath: string) => Promise<void>;
  /** Deletes a note the way the user expects: into the Recycle Bin when on desktop. Takes notePath(). */
  trashNote: (relPath: string) => Promise<void>;
  /** Folders inside the notes folder, as "a/b" (also the empty ones). */
  listFolders: () => Promise<string[]>;
  createFolder: (relPath: string) => Promise<'created' | 'exists'>;
  /** Moves (or renames) a note file; 'exists' leaves both files untouched. */
  moveNote: (fromRel: string, toRel: string) => Promise<'moved' | 'exists'>;
  /** Opens the notes folder in File Explorer. Desktop only. */
  openFolder?: () => Promise<void>;
  /** Stores an image next to the notes; returns the Markdown path (attachments/name.png). */
  saveAttachment: (name: string, data: ArrayBuffer) => Promise<string>;
  /** A URL the page can show for an attachment path, or null when it cannot be read. */
  attachmentUrl: (relPath: string) => Promise<string | null>;
}

const LOCAL_NOTES_KEY = 'neuron_writer_v2_notes';
const LOCAL_ONBOARD_KEY = 'neuron_writer_v2_onboarded';
const LOCAL_ATTACHMENTS_KEY = 'neuron_writer_v2_attachments';
const LOCAL_FOLDERS_KEY = 'neuron_writer_v2_folders';

/** Browser preview storage: one JSON list of notes (with their folder). */
function writeLocalNotes(notes: NoteFile[]) {
  localStorage.setItem(
    LOCAL_NOTES_KEY,
    JSON.stringify(notes.map((n) => ({ title: n.title, folder: n.folder, content: n.content, updatedAt: n.updatedAt })))
  );
}

const samePath = (a: NoteFile, rel: string) => notePath(a).toLowerCase() === rel.toLowerCase();

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  bmp: 'image/bmp'
};

const attachmentUrlCache = new Map<string, string>();

function mimeOf(path: string): string {
  return MIME_BY_EXT[path.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';
}

export function createStarterNote(title: string, flow: WritingFlow, locale: Locale = DEFAULT_LOCALE): NoteFile {
  const { t } = createTranslator(locale);
  return createNoteObject(title.trim().replace(/\.md$/i, '') || t('common.untitled'), '', {
    flow,
    speakers: flow === 'dialogue' ? [t('dialogue.speakerA'), t('dialogue.speakerB')] : []
  });
}


export async function createVaultBackend(): Promise<VaultBackend> {
  if (typeof window !== 'undefined' && window.neuronDesktop?.isDesktop) {
    const desktop = window.neuronDesktop;
    const info = await desktop.getInfo();

    const desktopBackend: VaultBackend = {
      isDesktop: true,
      vaultPath: info.vaultPath,
      hasCompletedOnboarding: info.hasCompletedOnboarding,
      async completeOnboarding() {
        await desktop.completeOnboarding();
        desktopBackend.hasCompletedOnboarding = true;
      },
      async pickFolder(title: string) {
        const res = await desktop.pickFolder(title);
        if (!res) return null;
        desktopBackend.vaultPath = res.vaultPath;
        return res.vaultPath;
      },
      async setFolderPath(customPath: string) {
        const res = await desktop.setFolderPath(customPath);
        if (res.ok && res.vaultPath) {
          desktopBackend.vaultPath = res.vaultPath;
        }
        return res;
      },
      async loadAllNotes() {
        const rawFiles = await desktop.loadNotes();
        return rawFiles.map((f) =>
          createNoteObject(f.title, f.content, undefined, f.updatedAt, f.folder ?? '')
        );
      },
      async saveNote(note: NoteFile, vaultPath?: string) {
        await desktop.saveNote(note.filename, note.content, vaultPath, false, note.folder);
      },
      async createNote(note: NoteFile) {
        try {
          await desktop.saveNote(note.filename, note.content, undefined, true, note.folder);
          return 'created';
        } catch (error) {
          if (error instanceof Error && error.message.includes('exists')) return 'exists';
          throw error;
        }
      },
      async deleteNote(relPath: string) {
        await desktop.deleteNote(relPath);
      },
      async trashNote(relPath: string) {
        await desktop.trashNote(relPath);
      },
      listFolders: () => desktop.listFolders(),
      createFolder: (relPath: string) => desktop.createFolder(relPath),
      moveNote: (fromRel: string, toRel: string) => desktop.moveNote(fromRel, toRel),
      async openFolder() {
        await desktop.openFolder();
      },
      async saveAttachment(name: string, data: ArrayBuffer) {
        return desktop.saveAttachment(name, data);
      },
      async attachmentUrl(relPath: string) {
        const key = `${desktopBackend.vaultPath}|${relPath}`;
        const cached = attachmentUrlCache.get(key);
        if (cached) return cached;
        try {
          const data = await desktop.readAttachment(relPath);
          const url = URL.createObjectURL(new Blob([data], { type: mimeOf(relPath) }));
          attachmentUrlCache.set(key, url);
          return url;
        } catch {
          return null;
        }
      }
    };
    return desktopBackend;
  }

  // Fallback offline storage (LocalStorage) when running in unit tests or standalone preview
  const hasOnboarded = localStorage.getItem(LOCAL_ONBOARD_KEY) === 'true';

  const localBackend: VaultBackend = {
    isDesktop: false,
    vaultPath: 'Local Offline Vault',
    hasCompletedOnboarding: hasOnboarded,
    async completeOnboarding() {
      localStorage.setItem(LOCAL_ONBOARD_KEY, 'true');
      localBackend.hasCompletedOnboarding = true;
    },
    async pickFolder() {
      return localBackend.vaultPath;
    },
    async setFolderPath(customPath: string) {
      const trimmed = customPath.trim();
      if (!trimmed) return { ok: false, error: 'empty' };
      localBackend.vaultPath = trimmed;
      return { ok: true, vaultPath: trimmed };
    },
    async loadAllNotes() {
      try {
        const raw = localStorage.getItem(LOCAL_NOTES_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as Array<{
            title: string;
            folder?: string;
            content: string;
            updatedAt: number;
          }>;
          return parsed.map((item) =>
            createNoteObject(item.title, item.content, undefined, item.updatedAt, item.folder ?? '')
          );
        }
      } catch {
        // ignore
      }
      return [];
    },
    async saveNote(note: NoteFile) {
      const current = await localBackend.loadAllNotes();
      const idx = current.findIndex((n) => samePath(n, notePath(note)));
      if (idx >= 0) current[idx] = note;
      else current.unshift(note);
      writeLocalNotes(current);
    },
    async createNote(note: NoteFile) {
      const current = await localBackend.loadAllNotes();
      if (current.some((n) => samePath(n, notePath(note)))) return 'exists';
      await localBackend.saveNote(note);
      return 'created';
    },
    async deleteNote(relPath: string) {
      const current = await localBackend.loadAllNotes();
      writeLocalNotes(current.filter((n) => !samePath(n, relPath)));
    },
    async trashNote(relPath: string) {
      await localBackend.deleteNote(relPath);
    },
    async listFolders() {
      const stored = JSON.parse(localStorage.getItem(LOCAL_FOLDERS_KEY) || '[]') as string[];
      const fromNotes = (await localBackend.loadAllNotes()).map((n) => n.folder).filter(Boolean);
      return [...new Set([...stored, ...fromNotes])];
    },
    async createFolder(relPath: string) {
      const clean = cleanFolderPath(relPath);
      const folders = await localBackend.listFolders();
      if (folders.some((f) => f.toLowerCase() === clean.toLowerCase())) return 'exists';
      localStorage.setItem(LOCAL_FOLDERS_KEY, JSON.stringify([...folders, clean]));
      return 'created';
    },
    async moveNote(fromRel: string, toRel: string) {
      const current = await localBackend.loadAllNotes();
      if (fromRel.toLowerCase() !== toRel.toLowerCase() && current.some((n) => samePath(n, toRel))) return 'exists';
      const note = current.find((n) => samePath(n, fromRel));
      if (!note) return 'moved';
      const parts = cleanFolderPath(toRel).split('/');
      const title = parts.pop()!.replace(/\.md$/i, '');
      const moved = createNoteObject(title, note.content, undefined, note.updatedAt, parts.join('/'));
      writeLocalNotes(current.map((n) => (n === note ? moved : n)));
      return 'moved';
    },
    // In the browser preview, images are kept as data URLs in local storage.
    async saveAttachment(name: string, data: ArrayBuffer) {
      const store = JSON.parse(localStorage.getItem(LOCAL_ATTACHMENTS_KEY) || '{}') as Record<string, string>;
      const ext = name.includes('.') ? name.slice(name.lastIndexOf('.')) : '.png';
      const stem = name.slice(0, name.length - ext.length).replace(/[\\/:*?"<>|]/g, '-') || 'image';
      let rel = `attachments/${stem}${ext}`;
      for (let n = 2; store[rel]; n++) rel = `attachments/${stem}-${n}${ext}`;
      const bytes = new Uint8Array(data);
      let binary = '';
      for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
      store[rel] = `data:${mimeOf(rel)};base64,${btoa(binary)}`;
      localStorage.setItem(LOCAL_ATTACHMENTS_KEY, JSON.stringify(store));
      return rel;
    },
    async attachmentUrl(relPath: string) {
      const store = JSON.parse(localStorage.getItem(LOCAL_ATTACHMENTS_KEY) || '{}') as Record<string, string>;
      return store[relPath] ?? null;
    }
  };
  return localBackend;
}
