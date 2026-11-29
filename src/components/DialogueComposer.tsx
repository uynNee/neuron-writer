import { useLanguage } from '../i18n/LanguageProvider';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, CircleHelp, FileText, MessageCircle, Pencil, Plus, UserMinus } from 'lucide-react';
import type { DialogueTurn, VaultIndex } from '../types/vault';
import {
  createTurnId,
  cycleTurnSpeaker,
  getNextAlternatingSpeaker,
  parseDialogueBody,
  serializeDialogueTurns,
  setTurnSpeaker
} from '../core/dialogueParser';
import { fuzzyScore } from '../core/vaultIndexer';
import { isDefaultSpeakerName } from '../i18n/messages';
import type { LinkOpenMode } from '../editor/CodeMirrorEditor';
import { MenuButton } from './ui/Menu';
import { Popover } from './ui/Popover';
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
  onOpenNote: (target: string, mode: LinkOpenMode) => void;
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
  onOpenNote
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

  // Inline [[ suggestions inside a turn
  const [wikiSuggest, setWikiSuggest] = useState<{
    turnIndex: number;
    query: string;
    replaceStart: number;
    replaceEnd: number;
  } | null>(null);
  const [wikiActive, setWikiActive] = useState(0);

  const listRef = useRef<HTMLDivElement | null>(null);
  const inputRefs = useRef<Map<string, HTMLTextAreaElement>>(new Map());
  const pendingFocusRef = useRef<{ id: string; caret: number | 'end' } | null>(null);
  const lastCommittedBodyRef = useRef<string>(body);
  // Text after the last turn (e.g. a final newline), written back unchanged on save.
  const trailingRef = useRef<string>(parsed.trailing);
  // Undo / redo for whole-turn operations and typing (B7).
  const undoStack = useRef<Snapshot[]>([]);
  const redoStack = useRef<Snapshot[]>([]);
  const lastTypingRef = useRef<{ turnId: string; at: number } | null>(null);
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId]);

  // Grow each line to fit its text (also when the pane gets narrower).
  const resizeAll = useCallback(() => {
    inputRefs.current.forEach((el) => {
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight}px`;
    });
  }, []);

  useLayoutEffect(() => {
    resizeAll();
    const pending = pendingFocusRef.current;
    if (!pending) return;
    const el = inputRefs.current.get(pending.id);
    // The row may not be rendered yet (e.g. right after a note switch); keep the request.
    if (el) {
      el.focus();
      const caret = pending.caret === 'end' ? el.value.length : pending.caret;
      el.setSelectionRange(caret, caret);
      pendingFocusRef.current = null;
    }
  });

  useEffect(() => {
    const list = listRef.current;
    if (!list || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => resizeAll());
    observer.observe(list);
    return () => observer.disconnect();
  }, [resizeAll]);

  const focusTurn = (id: string, caret: number | 'end' = 'end') => {
    pendingFocusRef.current = { id, caret };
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

  const wikiMatches = useMemo(() => {
    if (!wikiSuggest) return [];
    const q = wikiSuggest.query;
    return Array.from(vaultIndex.notesById.values())
      .map((n) => ({ note: n, score: fuzzyScore(q, n.title) }))
      .filter((item) => !q || item.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 6);
  }, [wikiSuggest, vaultIndex.notesById]);

  const applyWikiSuggestion = (title: string) => {
    if (!wikiSuggest) return;
    const idx = wikiSuggest.turnIndex;
    const turn = turns[idx];
    if (!turn) return;
    const after = turn.text.slice(wikiSuggest.replaceEnd);
    const cleanedAfter = after.startsWith(']]') ? after.slice(2) : after;
    const head = `${turn.text.slice(0, wikiSuggest.replaceStart)}[[${title}]]`;
    setWikiSuggest(null);
    focusTurn(turn.id, head.length);
    commitChanges(turns.map((tt, i) => (i === idx ? { ...tt, text: head + cleanedAfter } : tt)));
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>, idx: number) => {
    if (e.nativeEvent.isComposing) return;
    const turn = turns[idx];
    const el = e.currentTarget;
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
        applyWikiSuggestion(wikiMatches[Math.min(wikiActive, wikiMatches.length - 1)].note.title);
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
        const selected = turn.text.slice(selStart, selEnd);
        const wrapped = `${turn.text.slice(0, selStart)}[[${selected}]]${turn.text.slice(selEnd)}`;
        handleTurnTextChange(idx, wrapped, selStart + selected.length + 4);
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
  };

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
  };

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
              <MenuButton
                key={sp}
                className="nw-speaker-chip"
                label={t('dialogue.speakerMenu', { speaker: sp })}
                align="start"
                entries={[
                  ...(isDefaultSpeakerName(sp)
                    ? []
                    : [
                        {
                          id: 'open',
                          label: t('dialogue.openCard', { speaker: sp }),
                          icon: <ArrowUpRight size={14} />,
                          onSelect: () => onOpenNote(sp, 'tab')
                        }
                      ]),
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
                {sp}
              </MenuButton>
            )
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

      <div className="nw-turn-list" ref={listRef}>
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
              className={`nw-turn-row ${turn.isContextLine ? 'is-context' : ''} ${isFocused ? 'is-focused' : ''}`}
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

              <div className="nw-turn-content">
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

                <textarea
                  ref={(el) => {
                    if (el) inputRefs.current.set(turn.id, el);
                    else inputRefs.current.delete(turn.id);
                  }}
                  rows={1}
                  className="nw-turn-textarea"
                  value={turn.text}
                  placeholder={
                    turn.isContextLine
                      ? t('dialogue.contextPlaceholder')
                      : isEmptyConversation
                        ? t('dialogue.firstPlaceholder', { speaker: turn.speaker })
                        : t('dialogue.linePlaceholder', { speaker: turn.speaker })
                  }
                  aria-label={
                    turn.isContextLine
                      ? t('dialogue.context')
                      : t('dialogue.linePlaceholder', { speaker: turn.speaker })
                  }
                  aria-controls={showWiki ? popoverId : undefined}
                  aria-expanded={showWiki}
                  aria-autocomplete="list"
                  onFocus={() => setActiveIndex(idx)}
                  onBlur={() => setWikiSuggest((s) => (s?.turnIndex === idx ? null : s))}
                  onChange={(e) =>
                    handleTurnTextChange(idx, e.target.value, e.target.selectionStart ?? e.target.value.length)
                  }
                  onKeyDown={(e) => handleKeyDown(e, idx)}
                />

                {showWiki && (
                  <div id={popoverId} className="nw-turn-wiki-popover" role="listbox" aria-label={t('editor.completions')}>
                    {wikiMatches.map(({ note }, i) => (
                      <div
                        key={note.id}
                        role="option"
                        aria-selected={i === wikiActive}
                        className={`nw-turn-wiki-option ${i === wikiActive ? 'is-active' : ''}`}
                        onMouseEnter={() => setWikiActive(i)}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          applyWikiSuggestion(note.title);
                        }}
                      >
                        {note.frontmatter.flow === 'dialogue' ? <MessageCircle size={12} /> : <FileText size={12} />}
                        <span>{note.title}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {isEmptyConversation && (
        <div className="nw-empty-example" role="note">
          <span className="nw-empty-example-title">{t('dialogue.exampleTitle')}</span>
          <p>{t('dialogue.example')}</p>
        </div>
      )}
    </div>
  );
}
