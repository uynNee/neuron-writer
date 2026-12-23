import { useLanguage } from '../i18n/LanguageProvider';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, AtSign, CircleHelp, FileText, Link2, Link2Off, MessageCircle, Pencil, Plus, UserMinus } from 'lucide-react';
import type { DialogueTurn, VaultIndex } from '../types/vault';
import {
  createTurnId,
  cycleTurnSpeaker,
  getNextAlternatingSpeaker,
  parseDialogueBody,
  serializeDialogueTurns,
  setTurnSpeaker
} from '../core/dialogueParser';
import { fuzzyScore, normalizeNoteId, resolveNoteId } from '../core/vaultIndexer';
import { foldName } from '../core/linkGuard';
import { isDefaultSpeakerName } from '../i18n/messages';
import type { LinkOpenMode } from '../editor/CodeMirrorEditor';
import type { BarCommand, BarPort } from '../editor/editBar';
import { MenuButton, MenuPanel } from './ui/Menu';
import { Popover } from './ui/Popover';
import { headingLinks, knownLink, linkCandidates, newNameFor } from '../core/aliases';
import { TurnInput } from './TurnInput';
import type { TurnInputHandle } from './TurnInput';
import type { HoverLinkInfo, LinkRewrite, PreviewOptions } from '../editor/CodeMirrorEditor';
import { selectionLinkEntries } from './selectionLinkEntries';
import { bracketSelectionEdit, closeWikiLinkEdit, completeWikiLinkEdit, linkableRange, unlinkEdit, wrapSelectionEdit } from '../editor/wikiLinkClose';
import type { MessageKey } from '../i18n/messages';

/** Rows of the shortcuts popover: keys, then what they do. */
const SHORTCUTS: Array<[string[], MessageKey]> = [
  [['Enter'], 'dialogue.enter'],
  [['Shift', 'Enter'], 'dialogue.shiftEnter'],
  [['Tab'], 'dialogue.tab'],
  [['Esc', 'Tab'], 'dialogue.leave'],
  [['Backspace'], 'dialogue.join'],
  [['Ctrl', 'Z'], 'dialogue.undo'],
  [['Ctrl', 'Y'], 'dialogue.redo'],
  [['[['], 'dialogue.linkHint'],
  [['(…)'], 'dialogue.cueHelp']
];
import { SelectMenu } from './ui/SelectMenu';

interface DialogueComposerProps {
  noteId: string;
  body: string;
  configuredSpeakers: string[];
  vaultIndex: VaultIndex;
  /** Put the cursor in the first line when the conversation is empty (main pane only). */
  autoFocusIfEmpty?: boolean;
  /** Keeps element ids unique when two composers are on screen (main and side pane). */
  idPrefix?: string;
  onChange: (nextBody: string, nextSpeakers: string[]) => void;
  onOpenNote: (target: string, mode: LinkOpenMode, heading?: string) => void;
  /** How link pills look, the same as in notes. */
  preview: PreviewOptions;
  onHoverWikiLink?: (info: HoverLinkInfo | null) => void;
  /** Right-click on a link; `speaker` is who says the line. */
  onLinkContextMenu?: (target: string, x: number, y: number, rewrite: LinkRewrite, speaker?: string) => void;
  /** Asks for a heading to link to; `done` gets "Note#Heading" or null. */
  onChooseHeading?: (done: (target: string | null) => void) => void;
  /** Which note each speaker stands for, when not the note with the same name. */
  speakerNotes?: Record<string, string>;
  onSpeakerNotesChange?: (next: Record<string, string>) => void;
  /** Asks which note a newly typed name stands for; `done` gets the link text or null. */
  onNameNote?: (name: string, done: (linkText: string | null) => void, speaker?: string) => void;
  /** Connects this conversation to the editing toolbar. */
  bar?: BarPort;
}

/** One row of the [[ list: a link to insert, or (without `linkText`) "another name for…". */
interface WikiOption {
  key: string;
  label: string;
  detail?: string;
  linkText?: string;
  isDialogue?: boolean;
}

/** Text selected in a turn that can become a link, and where to show the toolbar. */
interface SelectedText {
  turnId: string;
  from: number;
  to: number;
  /** Null when it cannot be a link itself because it holds links (they can be removed). */
  label: string | null;
  left: number;
  top: number;
}

interface Snapshot {
  turns: DialogueTurn[];
  speakers: string[];
  focusId: string | null;
}

/** Value used in the speaker picker for a scene-direction line. */
const CONTEXT_VALUE = '';

export function DialogueComposer({
  noteId,
  body,
  configuredSpeakers,
  vaultIndex,
  autoFocusIfEmpty = false,
  idPrefix = 'main',
  onChange,
  onOpenNote,
  speakerNotes = {},
  onSpeakerNotesChange,
  onNameNote,
  preview,
  onHoverWikiLink,
  onLinkContextMenu,
  onChooseHeading,
  bar
}: DialogueComposerProps) {
  const { t } = useLanguage();
  const fallbackSpeakers = useMemo(
    () => [t('dialogue.speakerA'), t('dialogue.speakerB')] as const,
    [t]
  );
  const parsed = useMemo(
    () => parseDialogueBody(body, configuredSpeakers, fallbackSpeakers),
    // Only the first render uses this; later changes go through the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const linkContext = useMemo(() => ({ vaultIndex, ...preview }), [vaultIndex, preview]);

  const [turns, setTurns] = useState<DialogueTurn[]>(parsed.turns);
  const [speakers, setSpeakers] = useState<string[]>(parsed.speakers);
  const [lastPickedSpeaker, setLastPickedSpeaker] = useState('');
  const [frozenFirst, setFrozenFirst] = useState<{ turnId: string; first: string } | null>(null);
  const [activeIndex, setActiveIndex] = useState<number>(0);
  const [addingSpeaker, setAddingSpeaker] = useState(false);
  const [newSpeakerName, setNewSpeakerName] = useState('');
  const [renamingSpeaker, setRenamingSpeaker] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [showShortcuts, setShowShortcuts] = useState(false);
  const helpButtonRef = useRef<HTMLButtonElement | null>(null);
  // Choosing the note a speaker stands for (e.g. "Lan" → "Lan Chi").
  const chipRefs = useRef(new Map<string, HTMLElement>());
  const [linkingSpeaker, setLinkingSpeaker] = useState<string | null>(null);
  const [linkQuery, setLinkQuery] = useState('');

  // Inline [[ suggestions inside a turn
  const [wikiSuggest, setWikiSuggest] = useState<{
    turnIndex: number;
    query: string;
    replaceStart: number;
    replaceEnd: number;
  } | null>(null);
  const [wikiActive, setWikiActive] = useState(0);
  // Selected text in a turn: the small link toolbar, and its menu once opened.
  const [selected, setSelected] = useState<SelectedText | null>(null);
  const [linkChoice, setLinkChoice] = useState<(SelectedText & { x: number; y: number }) | null>(null);

  const contentRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const inputRefs = useRef<Map<string, TurnInputHandle>>(new Map());
  const pendingFocusRef = useRef<{ id: string; caret: number | 'end'; selectTo?: number } | null>(null);
  const lastCommittedBodyRef = useRef<string>(body);
  // Text after the last turn (e.g. a final newline), written back unchanged on save.
  const trailingRef = useRef<string>(parsed.trailing);
  // Undo / redo for whole-turn operations and typing (B7).
  const undoStack = useRef<Snapshot[]>([]);
  const redoStack = useRef<Snapshot[]>([]);
  const lastTypingRef = useRef<{ turnId: string; at: number } | null>(null);
  // The line just added with Enter; it fades in.
  const addedTurnRef = useRef<string | null>(null);
  // The line that last had the cursor.
  const usedTurnRef = useRef<string | null>(null);
  // After Escape, the next Tab leaves the composer instead of changing the speaker (B4).
  const escapeArmedRef = useRef(false);

  const loadBody = useCallback(
    (nextBody: string) => {
      const fresh = parseDialogueBody(nextBody, configuredSpeakers, fallbackSpeakers);
      setTurns(fresh.turns);
      setSpeakers(fresh.speakers);
      trailingRef.current = fresh.trailing;
      lastCommittedBodyRef.current = nextBody;
      undoStack.current = [];
      redoStack.current = [];
      return fresh;
    },
    [configuredSpeakers, fallbackSpeakers]
  );

  // Re-sync when the body changes from outside (the other pane, a rename, a link added).
  useEffect(() => {
    if (body === lastCommittedBodyRef.current) return;
    loadBody(body);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [body, configuredSpeakers]);

  useEffect(() => {
    const fresh = loadBody(body);
    setActiveIndex(0);
    // A new or empty conversation should be ready to type into.
    if (autoFocusIfEmpty && !body.trim() && fresh.turns[0]) {
      pendingFocusRef.current = { id: fresh.turns[0].id, caret: 'end' };
    }
    setLastPickedSpeaker('');
    setFrozenFirst(null);
    setWikiSuggest(null);
    setSelected(null);
    setLinkChoice(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId]);

  useLayoutEffect(() => {
    const pending = pendingFocusRef.current;
    if (!pending) return;
    const el = inputRefs.current.get(pending.id);
    // The row may not be rendered yet (e.g. right after a note switch); keep the request.
    if (el) {
      el.focus();
      const caret = pending.caret === 'end' ? el.value.length : pending.caret;
      el.setSelectionRange(caret, pending.selectTo ?? caret);
      pendingFocusRef.current = null;
    }
  });

  const focusTurn = (id: string, caret: number | 'end' = 'end', selectTo?: number) => {
    pendingFocusRef.current = { id, caret, selectTo };
  };

  const snapshot = (): Snapshot => ({
    turns,
    speakers,
    focusId: turns[activeIndex]?.id ?? null
  });

  /**
   * Applies a change and saves. `typingTurnId` groups quick consecutive typing in one line
   * into a single undo step.
   */
  const commitChanges = (
    nextTurns: DialogueTurn[],
    nextSpeakers = speakers,
    typingTurnId?: string
  ) => {
    const now = Date.now();
    const last = lastTypingRef.current;
    const continuesTyping = typingTurnId && last?.turnId === typingTurnId && now - last.at < 1000;
    if (!continuesTyping) {
      undoStack.current.push(snapshot());
      if (undoStack.current.length > 200) undoStack.current.shift();
    }
    redoStack.current = [];
    lastTypingRef.current = typingTurnId ? { turnId: typingTurnId, at: now } : null;
    write(nextTurns, nextSpeakers);
  };

  const write = (nextTurns: DialogueTurn[], nextSpeakers: string[]) => {
    const serialized = serializeDialogueTurns(nextTurns, trailingRef.current);
    lastCommittedBodyRef.current = serialized;
    setTurns(nextTurns);
    setSpeakers(nextSpeakers);
    onChange(serialized, nextSpeakers);
  };

  const restore = (from: Snapshot[], to: Snapshot[]) => {
    const target = from.pop();
    if (!target) return;
    to.push(snapshot());
    lastTypingRef.current = null;
    setWikiSuggest(null);
    write(target.turns, target.speakers);
    const focusId =
      target.focusId && target.turns.some((tt) => tt.id === target.focusId)
        ? target.focusId
        : target.turns[0]?.id;
    if (focusId) {
      setActiveIndex(target.turns.findIndex((tt) => tt.id === focusId));
      focusTurn(focusId);
    }
  };

  const handleTurnTextChange = (idx: number, rawValue: string, caretPos: number) => {
    const current = turns[idx];
    let nextText = rawValue;
    let nextCue = current.cue;
    let caret = caretPos;

    // Typing "(cười) " at the start of a line turns it into a cue.
    const leadingCueMatch = nextText.match(/^\(([^)\n]{1,36})\)\s+(.*)$/);
    if (leadingCueMatch && !current.isContextLine) {
      nextCue = leadingCueMatch[1].trim();
      nextText = leadingCueMatch[2];
      caret = Math.max(0, caretPos - (rawValue.length - nextText.length));
      focusTurn(current.id, caret);
    }

    const wikiOpen = nextText.slice(0, caret).match(/\[\[([^[\]]*)$/);
    if (wikiOpen) {
      setWikiSuggest({
        turnIndex: idx,
        query: wikiOpen[1],
        replaceStart: caret - wikiOpen[0].length,
        replaceEnd: caret
      });
      setWikiActive(0);
    } else {
      setWikiSuggest(null);
    }

    commitChanges(
      turns.map((tt, i) => (i === idx ? { ...tt, text: nextText, cue: nextCue } : tt)),
      speakers,
      current.id
    );
  };

  /** Who says the line being typed, when it is a real name (not "Speaker A" or a scene line). */
  const speakerOfTurn = (idx: number): string | undefined => {
    const turn = turns[idx];
    if (!turn || turn.isContextLine || !turn.speaker) return undefined;
    return isDefaultSpeakerName(turn.speaker) && !speakerNotes[turn.speaker] ? undefined : turn.speaker;
  };
  const wikiSpeaker = wikiSuggest ? speakerOfTurn(wikiSuggest.turnIndex) : undefined;

  const wikiMatches = useMemo((): WikiOption[] => {
    if (!wikiSuggest || wikiSuggest.query.includes('|')) return [];
    const q = wikiSuggest.query.trim();
    if (q.includes('#')) {
      const [name, ...rest] = q.split('#');
      const id = resolveNoteId(vaultIndex, name);
      return (id ? headingLinks(vaultIndex, '', id) : [])
        .filter((h) => foldName(h.heading.text).includes(foldName(rest.join('#'))))
        .slice(0, 6)
        .map((h) => ({ key: h.target, linkText: h.target, label: h.heading.text, detail: h.note.title }));
    }
    const found: WikiOption[] = linkCandidates(vaultIndex, q, wikiSpeaker, wikiSpeaker && speakerNotes[wikiSpeaker])
      .slice(0, 6)
      .map(({ note, alias, linkText }) => ({
        key: linkText,
        linkText,
        label: alias ? `${alias.name} → ${note.title}` : note.title,
        detail: alias ? (alias.by.length ? t('alias.by', { names: alias.by.join(', ') }) : t('alias.kind')) : undefined,
        isDialogue: note.frontmatter.flow === 'dialogue'
      }));
    // A new name: keep it as typed (first, so Enter still just closes the link), or say who it is.
    const newName = newNameFor(vaultIndex, q);
    if (newName && onNameNote) {
      if (found.length === 0) found.push({ key: newName, linkText: newName, label: newName, detail: t('links.missing') });
      found.push({ key: `${newName}|`, label: t('alias.of', { name: newName }) });
    }
    return found;
  }, [wikiSuggest, vaultIndex, wikiSpeaker, speakerNotes, onNameNote, t]);

  const insertLink = (turnId: string, from: number, to: number, linkText: string) => {
    const turn = turns.find((tt) => tt.id === turnId);
    if (!turn) return;
    // Replace the typed query after "[[" with the name, close the link and add a space.
    const edit = completeWikiLinkEdit(turn.text, from, to, linkText);
    const text = turn.text.slice(0, edit.from) + edit.insert + turn.text.slice(edit.to);
    focusTurn(turn.id, edit.cursor);
    commitChanges(turns.map((tt) => (tt.id === turnId ? { ...tt, text } : tt)));
  };
  // The "another name for…" window answers later, so it must reach the current turns.
  const insertLinkRef = useRef(insertLink);
  insertLinkRef.current = insertLink;

  const applyWikiOption = (option: WikiOption) => {
    if (!wikiSuggest) return;
    const turn = turns[wikiSuggest.turnIndex];
    if (!turn) return;
    const from = wikiSuggest.replaceStart + 2;
    const to = wikiSuggest.replaceEnd;
    setWikiSuggest(null);
    if (option.linkText) {
      insertLink(turn.id, from, to, option.linkText);
      return;
    }
    const name = newNameFor(vaultIndex, wikiSuggest.query);
    if (!name) return;
    onNameNote?.(
      name,
      (linkText) => {
        if (linkText) insertLinkRef.current(turn.id, from, to, linkText);
        else {
          const el = inputRefs.current.get(turn.id);
          el?.focus();
          el?.setSelectionRange(to, to);
        }
      },
      wikiSpeaker && (speakerNote(wikiSpeaker)?.title ?? wikiSpeaker)
    );
  };

  const linkSelection = (choice: SelectedText, linkText: string) => {
    const turn = turns.find((tt) => tt.id === choice.turnId);
    if (!turn || choice.label === null || turn.text.slice(choice.from, choice.to) !== choice.label) return;
    const edit = wrapSelectionEdit(turn.text, choice.from, choice.to, linkText);
    if (!edit) return;
    const text = turn.text.slice(0, edit.from) + edit.insert + turn.text.slice(edit.to);
    focusTurn(turn.id, edit.cursor);
    setSelected(null);
    commitChanges(turns.map((tt) => (tt.id === turn.id ? { ...tt, text } : tt)));
  };
  const linkSelectionRef = useRef(linkSelection);
  linkSelectionRef.current = linkSelection;

  const reselect = (choice: SelectedText) => {
    const el = inputRefs.current.get(choice.turnId);
    el?.focus();
    el?.setSelectionRange(choice.from, choice.to);
  };

  const followSelection = (el: TurnInputHandle, turnId: string) => {
    const { value, selectionStart, selectionEnd } = el;
    const links = selectionStart < selectionEnd && !preview.showSource && unlinkEdit(value, selectionStart, selectionEnd);
    const range =
      linkableRange(value, selectionStart, selectionEnd) ??
      (links ? { from: selectionStart, to: selectionEnd, label: null } : null);
    const row = contentRefs.current.get(turnId)?.getBoundingClientRect();
    if (!range || !row) {
      setSelected(null);
      return;
    }
    const rect = el.rangeRect(range.from, range.to);
    setSelected({ ...range, turnId, left: rect.left - row.left + rect.width / 2, top: rect.top - row.top });
  };

  const unlinkSelection = (choice: SelectedText) => {
    const turn = turns.find((tt) => tt.id === choice.turnId);
    const edit = turn && unlinkEdit(turn.text, choice.from, choice.to);
    if (!turn || !edit) return;
    const text = turn.text.slice(0, edit.from) + edit.insert + turn.text.slice(edit.to);
    focusTurn(turn.id, edit.from, edit.cursor);
    commitChanges(turns.map((tt) => (tt.id === turn.id ? { ...tt, text } : tt)));
  };

  /** Tab or Enter inside an unfinished "[[name": close the link instead of moving on. */
  const closeLinkInTurn = (idx: number, caret: number): boolean => {
    const turn = turns[idx];
    const edit = turn ? closeWikiLinkEdit(turn.text, caret) : null;
    if (!turn || !edit) return false;
    const text = turn.text.slice(0, edit.from) + edit.insert + turn.text.slice(edit.to);
    setWikiSuggest(null);
    focusTurn(turn.id, edit.cursor);
    commitChanges(turns.map((tt, i) => (i === idx ? { ...tt, text } : tt)));
    return true;
  };

  const handleKeyDown = (e: KeyboardEvent, el: TurnInputHandle, idx: number) => {
    if (e.isComposing) return;
    const turn = turns[idx];
    const selStart = el.selectionStart;
    const selEnd = el.selectionEnd;

    // Undo / redo of the whole conversation, including added, removed and re-assigned lines.
    const mod = e.ctrlKey || e.metaKey;
    if (mod && !e.altKey && (e.key === 'z' || e.key === 'Z' || e.key === 'y' || e.key === 'Y')) {
      e.preventDefault();
      const redo = e.key.toLowerCase() === 'y' || e.shiftKey;
      if (redo) restore(redoStack.current, undoStack.current);
      else restore(undoStack.current, redoStack.current);
      return;
    }

    // The [[ suggestion list takes the arrow keys, Enter, Tab and Escape while it is open.
    if (wikiSuggest && wikiSuggest.turnIndex === idx && wikiMatches.length > 0) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const delta = e.key === 'ArrowDown' ? 1 : -1;
        setWikiActive((i) => (i + delta + wikiMatches.length) % wikiMatches.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        applyWikiOption(wikiMatches[Math.min(wikiActive, wikiMatches.length - 1)]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setWikiSuggest(null);
        return;
      }
    }

    if (e.key === 'Escape') {
      escapeArmedRef.current = true;
      return;
    }
    const escapeArmed = escapeArmedRef.current;
    escapeArmedRef.current = false;

    // Auto-enclose [[ when typing the second '['
    if (e.key === '[') {
      if (selStart !== selEnd) {
        e.preventDefault();
        // Twice over selected text: [text], then the finished link [[text]].
        const speaker = speakerOfTurn(idx);
        const edit = bracketSelectionEdit(turn.text, selStart, selEnd, (label) =>
          knownLink(vaultIndex, label, speaker, speaker && speakerNotes[speaker])
        );
        if (!edit) return;
        const text = turn.text.slice(0, edit.from) + edit.insert + turn.text.slice(edit.to);
        focusTurn(turn.id, edit.select?.from ?? edit.cursor, edit.select?.to);
        setSelected(null);
        commitChanges(turns.map((tt, i) => (i === idx ? { ...tt, text } : tt)));
        return;
      }
      if (selStart > 0 && turn.text[selStart - 1] === '[') {
        e.preventDefault();
        const inserted = `${turn.text.slice(0, selStart)}[]]${turn.text.slice(selEnd)}`;
        focusTurn(turn.id, selStart + 1);
        handleTurnTextChange(idx, inserted, selStart + 1);
        return;
      }
    }

    if ((e.key === 'Enter' || (e.key === 'Tab' && !escapeArmed)) && !e.shiftKey && !mod && selStart === selEnd) {
      if (closeLinkInTurn(idx, selStart)) {
        e.preventDefault();
        return;
      }
    }

    // Enter: next speaker's line. Shift+Enter: same speaker continues.
    // Text after the cursor moves into the new line.
    if (e.key === 'Enter' && !mod) {
      e.preventDefault();
      const nextSpeaker = e.shiftKey
        ? turn.isContextLine
          ? speakers[0] || t('dialogue.speakerA')
          : turn.speaker
        : getNextAlternatingSpeaker(turns, idx, speakers);

      const newTurn: DialogueTurn = {
        id: createTurnId(),
        speaker: nextSpeaker,
        text: turn.text.slice(selEnd),
        isContextLine: false
      };
      const nextTurns = [
        ...turns.slice(0, idx),
        { ...turn, text: turn.text.slice(0, selStart) },
        newTurn,
        ...turns.slice(idx + 1)
      ];
      addedTurnRef.current = newTurn.id;
      focusTurn(newTurn.id, 0);
      setActiveIndex(idx + 1);
      setWikiSuggest(null);
      commitChanges(nextTurns);
      return;
    }

    // Tab: next speaker, then scene direction. After Escape, Tab moves focus as usual.
    if (e.key === 'Tab' && !e.shiftKey && !escapeArmed) {
      e.preventDefault();
      const cycled = cycleTurnSpeaker(turn, speakers);
      commitChanges(turns.map((tt, i) => (i === idx ? cycled : tt)));
      return;
    }

    // Backspace at the start of a line: remove an empty line, or join the line to the one above.
    if (e.key === 'Backspace' && selStart === 0 && selEnd === 0 && idx > 0) {
      e.preventDefault();
      const prev = turns[idx - 1];
      if (turn.text === '' && !turn.cue) {
        focusTurn(prev.id);
        setActiveIndex(idx - 1);
        commitChanges(turns.filter((_, i) => i !== idx));
      } else {
        const joined = { ...prev, text: prev.text + turn.text };
        focusTurn(prev.id, prev.text.length);
        setActiveIndex(idx - 1);
        commitChanges([...turns.slice(0, idx - 1), joined, ...turns.slice(idx + 1)]);
      }
      return;
    }
    // An empty first line: remove it and continue on the next one.
    if (e.key === 'Backspace' && idx === 0 && turn.text === '' && !turn.cue && turns.length > 1) {
      e.preventDefault();
      focusTurn(turns[1].id, 0);
      setActiveIndex(0);
      commitChanges(turns.slice(1));
      return;
    }

    // Up / Down at the edges of a line move to the neighbouring line.
    if (e.key === 'ArrowUp' && idx > 0 && selStart === 0) {
      e.preventDefault();
      setActiveIndex(idx - 1);
      focusTurn(turns[idx - 1].id);
    } else if (e.key === 'ArrowDown' && idx < turns.length - 1 && selStart === turn.text.length) {
      e.preventDefault();
      setActiveIndex(idx + 1);
      focusTurn(turns[idx + 1].id, 0);
    }
  };

  const handleAddSpeaker = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newSpeakerName.trim();
    if (clean && !speakers.includes(clean)) {
      commitChanges(turns, [...speakers, clean]);
    }
    setNewSpeakerName('');
    setAddingSpeaker(false);
  };

  const handleRemoveSpeaker = (name: string) => {
    if (speakers.length <= 1) return;
    commitChanges(turns, speakers.filter((s) => s !== name));
    if (speakerNotes[name]) {
      const { [name]: _removed, ...rest } = speakerNotes;
      onSpeakerNotesChange?.(rest);
    }
  };

  /** The note a speaker stands for: the one it is linked to, else one with the same name. */
  const speakerNote = (name: string) =>
    vaultIndex.notesById.get(resolveNoteId(vaultIndex, speakerNotes[name] ?? name) ?? '') ?? null;

  const linkSpeaker = (name: string, title: string | null) => {
    const next = { ...speakerNotes };
    if (title && normalizeNoteId(title) !== normalizeNoteId(name)) next[name] = title;
    else delete next[name];
    onSpeakerNotesChange?.(next);
    setLinkingSpeaker(null);
    setLinkQuery('');
  };

  const linkMatches = useMemo(() => {
    if (!linkingSpeaker) return [];
    return Array.from(vaultIndex.notesById.values())
      .filter((n) => n.id !== noteId && n.frontmatter.flow !== 'dialogue')
      .map((n) => ({ note: n, score: fuzzyScore(linkQuery || linkingSpeaker, n.title) }))
      .filter((m) => m.score > 0 || !linkQuery)
      .sort((a, b) => b.score - a.score || a.note.title.localeCompare(b.note.title))
      .slice(0, 8);
  }, [linkingSpeaker, linkQuery, vaultIndex.notesById, noteId]);

  /** Renames a speaker in this conversation: the list and every line they speak. */
  const handleRenameSpeaker = (oldName: string, rawNext: string) => {
    const next = rawNext.trim();
    setRenamingSpeaker(null);
    if (!next || next === oldName) return;
    const nextSpeakers = speakers.includes(next)
      ? speakers.filter((s) => s !== oldName)
      : speakers.map((s) => (s === oldName ? next : s));
    commitChanges(
      turns.map((tt) => (!tt.isContextLine && tt.speaker === oldName ? { ...tt, speaker: next } : tt)),
      nextSpeakers
    );
    if (lastPickedSpeaker === oldName) setLastPickedSpeaker(next);
    // The renamed speaker keeps the note it is linked to.
    if (speakerNotes[oldName]) {
      const { [oldName]: linked, ...rest } = speakerNotes;
      onSpeakerNotesChange?.({ ...rest, [next]: linked });
    }
  };

  const linkChoiceEntries = (choice: SelectedText) => {
    const { label } = choice;
    if (label === null) return [];
    const speaker = speakerOfTurn(turns.findIndex((tt) => tt.id === choice.turnId));
    return selectionLinkEntries({
      vaultIndex,
      label,
      speaker,
      speakerNote: speaker && speakerNotes[speaker],
      t,
      onLink: (linkText) => linkSelection(choice, linkText),
      onChooseHeading:
        onChooseHeading &&
        (() =>
          onChooseHeading((target) =>
            target ? linkSelectionRef.current(choice, `${target}|${label}`) : reselect(choice)
          )),
      onChooseNote: () =>
        onNameNote?.(
          label,
          (linkText) => (linkText ? linkSelectionRef.current(choice, linkText) : reselect(choice)),
          speaker && (speakerNote(speaker)?.title ?? speaker)
        )
    });
  };

  /** Buttons of the editing toolbar. They act on the line used last. */
  const runBarCommand = (command: BarCommand) => {
    if (command.type === 'undo') return restore(undoStack.current, redoStack.current);
    if (command.type === 'redo') return restore(redoStack.current, undoStack.current);
    const idx = Math.min(activeIndex, turns.length - 1);
    const turn = turns[idx];
    const el = turn && inputRefs.current.get(turn.id);
    if (!turn || !el) return;
    if (command.type === 'focus') return el.focus();
    if (command.type !== 'link') return;
    const from = usedTurnRef.current === turn.id ? el.selectionStart : turn.text.length;
    const to = usedTurnRef.current === turn.id ? el.selectionEnd : from;
    if (from === to) {
      focusTurn(turn.id, from + 2);
      handleTurnTextChange(idx, `${turn.text.slice(0, from)}[[]]${turn.text.slice(from)}`, from + 2);
      return;
    }
    const range = linkableRange(turn.text, from, to);
    const choice = { from, to, label: null, ...range, turnId: turn.id, left: 0, top: 0 };
    if (range) setLinkChoice({ ...choice, x: command.x, y: command.y });
    else unlinkSelection(choice);
  };
  const runBarRef = useRef(runBarCommand);
  runBarRef.current = runBarCommand;
  useEffect(() => {
    bar?.handle((command) => runBarRef.current(command));
    return () => bar?.publish(null);
  }, [bar]);
  useEffect(() => {
    bar?.publish({
      kind: 'dialogue',
      canUndo: undoStack.current.length > 0,
      canRedo: redoStack.current.length > 0,
      line: 'paragraph',
      bold: false,
      italic: false,
      highlight: false,
      strike: false,
      link: selected && selected.label === null ? 'unlink' : 'link'
    });
  });

  const isEmptyConversation = turns.length === 1 && !turns[0].text && !turns[0].cue;

  return (
    <div className="nw-dialogue-studio">
      {/* Speakers in this conversation */}
      <div className="nw-cast-bar">
        <span className="nw-cast-label">
          <MessageCircle size={13} /> {t('dialogue.speakers')}
        </span>

        <div className="nw-cast-list">
          {speakers.map((sp) =>
            renamingSpeaker === sp ? (
              <form
                key={sp}
                className="nw-add-speaker-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  handleRenameSpeaker(sp, renameDraft);
                }}
              >
                <input
                  autoFocus
                  type="text"
                  aria-label={t('dialogue.renameSpeaker', { speaker: sp })}
                  value={renameDraft}
                  onChange={(e) => setRenameDraft(e.target.value)}
                  onBlur={() => handleRenameSpeaker(sp, renameDraft)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setRenamingSpeaker(null);
                  }}
                />
              </form>
            ) : (
              <span
                key={sp}
                className="nw-speaker-chip-wrap"
                ref={(el) => {
                  if (el) chipRefs.current.set(sp, el);
                  else chipRefs.current.delete(sp);
                }}
              >
              <MenuButton
                className={`nw-speaker-chip ${speakerNotes[sp] ? 'is-linked' : ''}`}
                label={t('dialogue.speakerMenu', { speaker: sp })}
                title={speakerNotes[sp] ? t('dialogue.linkedTo', { speaker: sp, title: speakerNotes[sp] }) : undefined}
                align="start"
                entries={[
                  ...(isDefaultSpeakerName(sp) && !speakerNotes[sp]
                    ? []
                    : [
                        {
                          id: 'open',
                          label: speakerNote(sp)
                            ? t('dialogue.openNote', { title: speakerNote(sp)!.title })
                            : t('dialogue.openCard', { speaker: sp }),
                          icon: <ArrowUpRight size={14} />,
                          onSelect: () => onOpenNote(speakerNotes[sp] ?? sp, 'tab')
                        }
                      ]),
                  ...(onSpeakerNotesChange
                    ? [
                        {
                          id: 'link',
                          label: t('dialogue.linkSpeaker'),
                          icon: <Link2 size={14} />,
                          onSelect: () => {
                            setLinkQuery('');
                            setLinkingSpeaker(sp);
                          }
                        },
                        ...(speakerNotes[sp]
                          ? [
                              {
                                id: 'unlink',
                                label: t('dialogue.unlinkSpeaker', { title: speakerNotes[sp] }),
                                icon: <Link2Off size={14} />,
                                onSelect: () => linkSpeaker(sp, null)
                              }
                            ]
                          : [])
                      ]
                    : []),
                  {
                    id: 'rename',
                    label: t('dialogue.renameSpeakerAction'),
                    icon: <Pencil size={14} />,
                    onSelect: () => {
                      setRenameDraft(sp);
                      setRenamingSpeaker(sp);
                    }
                  },
                  {
                    id: 'remove',
                    label: t('dialogue.removeSpeakerAction'),
                    icon: <UserMinus size={14} />,
                    disabled: speakers.length <= 1,
                    onSelect: () => handleRemoveSpeaker(sp)
                  }
                ]}
              >
                {speakerNotes[sp] && <Link2 size={11} aria-hidden="true" />}
                {sp}
              </MenuButton>
              </span>
            )
          )}

          {linkingSpeaker && (
            <Popover
              anchor={chipRefs.current.get(linkingSpeaker) ?? null}
              label={t('dialogue.linkSpeakerTitle', { speaker: linkingSpeaker })}
              className="nw-speaker-link-popover"
              onClose={() => setLinkingSpeaker(null)}
            >
              <p className="nw-style-edit-title">{t('dialogue.linkSpeakerTitle', { speaker: linkingSpeaker })}</p>
              <input
                autoFocus
                type="text"
                className="nw-minimal-input"
                value={linkQuery}
                placeholder={t('search.title')}
                aria-label={t('search.title')}
                onChange={(e) => setLinkQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && linkMatches[0]) {
                    e.preventDefault();
                    linkSpeaker(linkingSpeaker, linkMatches[0].note.title);
                  }
                }}
              />
              <div className="nw-style-options">
                {linkMatches.map(({ note }) => (
                  <button
                    key={note.id}
                    type="button"
                    aria-pressed={speakerNotes[linkingSpeaker] === note.title}
                    className={`nw-style-option ${speakerNotes[linkingSpeaker] === note.title ? 'is-active' : ''}`}
                    onClick={() => linkSpeaker(linkingSpeaker, note.title)}
                  >
                    <span className="nw-speaker-link-name">
                      <FileText size={13} aria-hidden="true" /> {note.title}
                    </span>
                  </button>
                ))}
                {linkMatches.length === 0 && <p className="nw-setting-help">{t('search.empty')}</p>}
              </div>
            </Popover>
          )}

          {addingSpeaker ? (
            <form className="nw-add-speaker-form" onSubmit={handleAddSpeaker}>
              <input
                autoFocus
                type="text"
                placeholder={t('dialogue.name')}
                aria-label={t('dialogue.name')}
                value={newSpeakerName}
                onChange={(e) => setNewSpeakerName(e.target.value)}
                onBlur={() => setAddingSpeaker(false)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setAddingSpeaker(false);
                }}
              />
            </form>
          ) : (
            <button type="button" className="nw-add-speaker-btn" onClick={() => setAddingSpeaker(true)}>
              <Plus size={12} /> {t('dialogue.add')}
            </button>
          )}
        </div>

        {/* Shortcuts on demand instead of a permanent strip. */}
        <button
          ref={helpButtonRef}
          type="button"
          className="nw-icon-btn nw-dialogue-help-btn"
          aria-label={t('dialogue.shortcuts')}
          title={t('dialogue.shortcuts')}
          aria-expanded={showShortcuts}
          onClick={() => setShowShortcuts((s) => !s)}
        >
          <CircleHelp size={15} />
        </button>
        {showShortcuts && (
          <Popover
            anchor={helpButtonRef.current}
            label={t('dialogue.shortcuts')}
            align="end"
            className="nw-shortcuts"
            onClose={() => setShowShortcuts(false)}
          >
            <h3>{t('dialogue.shortcuts')}</h3>
            <dl>
              {SHORTCUTS.map(([keys, key]) => (
                <div key={key}>
                  <dt>
                    {keys.map((k) => (
                      <kbd key={k}>{k}</kbd>
                    ))}
                  </dt>
                  <dd>{t(key)}</dd>
                </div>
              ))}
            </dl>
          </Popover>
        )}
      </div>

      <div className="nw-turn-list">
        {turns.map((turn, idx) => {
          const isFocused = idx === activeIndex;
          const speakerIdx = speakers.indexOf(turn.speaker);
          const colorVariant = speakerIdx >= 0 ? speakerIdx % 4 : 0;
          const preferredSpeaker = speakers.includes(lastPickedSpeaker) ? lastPickedSpeaker : turn.speaker;
          const firstSpeaker = frozenFirst?.turnId === turn.id ? frozenFirst.first : preferredSpeaker;
          const speakerOptions = [...new Set([firstSpeaker, ...speakers, turn.speaker])].filter(Boolean);
          const popoverId = `${idPrefix}-wiki-${turn.id}`;
          const showWiki = wikiSuggest?.turnIndex === idx && wikiMatches.length > 0;

          return (
            <div
              key={turn.id}
              className={`nw-turn-row ${turn.isContextLine ? 'is-context' : ''} ${isFocused ? 'is-focused' : ''} ${addedTurnRef.current === turn.id ? 'is-added' : ''}`}
              onClick={() => setActiveIndex(idx)}
            >
              <SelectMenu
                className={`nw-turn-speaker-picker variant-${colorVariant} ${turn.isContextLine ? 'is-context-pill' : ''}`}
                value={turn.isContextLine ? CONTEXT_VALUE : turn.speaker}
                label={t('dialogue.chooseSpeaker')}
                options={[
                  ...speakerOptions.map((speaker) => ({ value: speaker, label: speaker })),
                  { value: CONTEXT_VALUE, label: t('dialogue.context') }
                ]}
                onOpen={() => {
                  setActiveIndex(idx);
                  setFrozenFirst({ turnId: turn.id, first: preferredSpeaker });
                }}
                onClose={() => setFrozenFirst(null)}
                onChange={(speaker) => {
                  if (speaker) setLastPickedSpeaker(speaker);
                  setWikiSuggest(null);
                  commitChanges(turns.map((row, i) => (i === idx ? setTurnSpeaker(row, speaker) : row)));
                  focusTurn(turn.id);
                }}
              />

              <div
                className="nw-turn-content"
                ref={(el) => {
                  if (el) contentRefs.current.set(turn.id, el);
                  else contentRefs.current.delete(turn.id);
                }}
              >
                {turn.cue && !turn.isContextLine && (
                  <button
                    type="button"
                    className="nw-turn-cue-pill"
                    title={t('dialogue.removeCue')}
                    aria-label={`${t('dialogue.removeCue')}: ${turn.cue}`}
                    onClick={() =>
                      commitChanges(turns.map((tt, i) => (i === idx ? { ...tt, cue: undefined } : tt)))
                    }
                  >
                    ({turn.cue}) ×
                  </button>
                )}

                <TurnInput
                  ref={(el) => {
                    if (el) inputRefs.current.set(turn.id, el);
                    else inputRefs.current.delete(turn.id);
                  }}
                  value={turn.text}
                  placeholder={
                    turn.isContextLine
                      ? t('dialogue.contextPlaceholder')
                      : isEmptyConversation
                        ? t('dialogue.firstPlaceholder', { speaker: turn.speaker })
                        : t('dialogue.linePlaceholder', { speaker: turn.speaker })
                  }
                  label={
                    turn.isContextLine
                      ? t('dialogue.context')
                      : t('dialogue.linePlaceholder', { speaker: turn.speaker })
                  }
                  popupId={showWiki ? popoverId : undefined}
                  preview={linkContext}
                  onOpenWikiLink={onOpenNote}
                  onHoverWikiLink={onHoverWikiLink}
                  onLinkContextMenu={
                    onLinkContextMenu &&
                    ((target, x, y, rewrite) => {
                      const speaker = speakerOfTurn(idx);
                      onLinkContextMenu(target, x, y, rewrite, speaker && (speakerNote(speaker)?.title ?? speaker));
                    })
                  }
                  onFocus={() => {
                    usedTurnRef.current = turn.id;
                    setActiveIndex(idx);
                  }}
                  onBlur={() => {
                    setWikiSuggest((s) => (s?.turnIndex === idx ? null : s));
                    setSelected((s) => (s?.turnId === turn.id ? null : s));
                  }}
                  onSelect={(el) => followSelection(el, turn.id)}
                  onChange={(text, caret) => handleTurnTextChange(idx, text, caret)}
                  onKeyDown={(e, el) => handleKeyDown(e, el, idx)}
                />

                {selected?.turnId === turn.id && (
                  <div
                    className="nw-selection-toolbar"
                    role="toolbar"
                    aria-label={t('format.toolbar')}
                    style={{ left: selected.left, top: selected.top }}
                    onMouseDown={(e) => e.preventDefault()}
                  >
                    {selected.label !== null ? (
                      <button
                        type="button"
                        title={t('format.link')}
                        aria-label={t('format.link')}
                        aria-haspopup="menu"
                        onClick={(e) => {
                          const box = e.currentTarget.getBoundingClientRect();
                          setLinkChoice({ ...selected, x: box.left, y: box.bottom });
                        }}
                      >
                        <Link2 size={14} />
                      </button>
                    ) : (
                      <button
                        type="button"
                        title={t('links.unlink')}
                        aria-label={t('links.unlink')}
                        onClick={() => unlinkSelection(selected)}
                      >
                        <Link2Off size={14} />
                      </button>
                    )}
                  </div>
                )}

                {showWiki && (
                  <div id={popoverId} className="nw-turn-wiki-popover" role="listbox" aria-label={t('editor.completions')}>
                    {wikiMatches.map((option, i) => (
                      <div
                        key={option.key}
                        role="option"
                        aria-selected={i === wikiActive}
                        className={`nw-turn-wiki-option ${i === wikiActive ? 'is-active' : ''}`}
                        onMouseEnter={() => setWikiActive(i)}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          applyWikiOption(option);
                        }}
                      >
                        {!option.linkText ? <AtSign size={12} /> : option.isDialogue ? <MessageCircle size={12} /> : <FileText size={12} />}
                        <span>{option.label}</span>
                        {option.detail && <small className="nw-suggest-detail">{option.detail}</small>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {linkChoice && (
        <MenuPanel
          label={t('format.link')}
          anchor={linkChoice}
          entries={linkChoiceEntries(linkChoice)}
          onClose={() => {
            setLinkChoice(null);
            reselect(linkChoice);
          }}
        />
      )}

      {isEmptyConversation && (
        <div className="nw-empty-example" role="note">
          <span className="nw-empty-example-title">{t('dialogue.exampleTitle')}</span>
          <p>{t('dialogue.example')}</p>
        </div>
      )}
    </div>
  );
}
