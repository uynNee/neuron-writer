import type { NoteFile } from '../types/vault';

export type SaveStatus = 'saved' | 'saving' | 'error';

export interface SaveStateSnapshot {
  status: SaveStatus;
  pendingCount: number;
  lastError: string | null;
}

/**
 * Debounced, per-note autosave.
 *
 * Writes for the same note never overlap: while one write is in flight, newer edits wait
 * and are written after it, so an older copy can never land on disk after a newer one.
 */
export class NoteSaveQueue {
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private pendingNotes = new Map<string, NoteFile>();
  private flights = new Map<string, Promise<void>>();
  private failedNotes = new Map<string, NoteFile>();
  private lastError: string | null = null;

  constructor(
    private readonly saveFn: (note: NoteFile) => Promise<void>,
    private readonly onStateChange: (snapshot: SaveStateSnapshot) => void,
    private readonly delayMs = 220
  ) {}

  private emitState() {
    const pendingCount = new Set([...this.pendingNotes.keys(), ...this.flights.keys()]).size;
    let status: SaveStatus = 'saved';
    if (pendingCount > 0) {
      status = 'saving';
    } else if (this.failedNotes.size > 0) {
      status = 'error';
    }
    this.onStateChange({
      status,
      pendingCount,
      lastError: this.lastError
    });
  }

  /** Notes whose last write failed and are not waiting for another attempt. */
  get hasFailures(): boolean {
    return this.failedNotes.size > 0;
  }

  schedule(note: NoteFile) {
    const existingTimer = this.timers.get(note.id);
    if (existingTimer) {
      clearTimeout(existingTimer);
    }

    this.pendingNotes.set(note.id, note);
    this.failedNotes.delete(note.id);
    this.lastError = null;
    this.emitState();

    const timer = setTimeout(() => {
      this.timers.delete(note.id);
      void this.executeSave(note.id);
    }, this.delayMs);

    this.timers.set(note.id, timer);
  }

  private executeSave(noteId: string): Promise<void> {
    const inFlight = this.flights.get(noteId);
    if (inFlight) {
      // Let the current write finish, then write the newest pending copy.
      return inFlight.then(() => this.executeSave(noteId));
    }

    const note = this.pendingNotes.get(noteId);
    if (!note) return Promise.resolve();
    this.pendingNotes.delete(noteId);

    const flight = (async () => {
      try {
        await this.saveFn(note);
        this.failedNotes.delete(noteId);
        if (this.failedNotes.size === 0) {
          this.lastError = null;
        }
      } catch (err) {
        // A newer copy may already be waiting; it supersedes this failure.
        if (!this.pendingNotes.has(noteId)) {
          this.failedNotes.set(noteId, note);
        }
        this.lastError = err instanceof Error ? err.message : 'Không thể ghi file vào ổ đĩa.';
      } finally {
        this.flights.delete(noteId);
        this.emitState();
      }
    })();

    this.flights.set(noteId, flight);
    this.emitState();
    return flight;
  }

  async flushNote(noteId: string): Promise<void> {
    const timer = this.timers.get(noteId);
    if (timer) {
      clearTimeout(timer);
      this.timers.delete(noteId);
    }
    await this.executeSave(noteId);
  }

  /** Resolves once every pending edit has been written (or has failed) and no write is in flight. */
  async flushAll(): Promise<void> {
    for (;;) {
      const ids = new Set([...this.timers.keys(), ...this.pendingNotes.keys()]);
      if (ids.size === 0 && this.flights.size === 0) return;
      await Promise.all([
        ...Array.from(ids, (id) => this.flushNote(id)),
        ...this.flights.values()
      ]);
    }
  }

  async retryFailed(): Promise<void> {
    const toRetry = Array.from(this.failedNotes.values());
    this.failedNotes.clear();
    this.lastError = null;
    for (const note of toRetry) {
      this.pendingNotes.set(note.id, note);
    }
    await this.flushAll();
  }

  cancel(noteId: string) {
    const timer = this.timers.get(noteId);
    if (timer) {
      clearTimeout(timer);
      this.timers.delete(noteId);
    }
    this.pendingNotes.delete(noteId);
    this.failedNotes.delete(noteId);
    if (this.failedNotes.size === 0) {
      this.lastError = null;
    }
    this.emitState();
  }

  /**
   * Drops pending edits for a note and waits for any write already in flight.
   * Call before deleting or renaming the note's file, so a late write cannot recreate it.
   */
  async cancelAndSettle(noteId: string): Promise<void> {
    this.cancel(noteId);
    const inFlight = this.flights.get(noteId);
    if (inFlight) await inFlight;
  }

  dispose() {
    for (const timer of this.timers.values()) {
      clearTimeout(timer);
    }
    this.timers.clear();
    this.pendingNotes.clear();
  }
}
