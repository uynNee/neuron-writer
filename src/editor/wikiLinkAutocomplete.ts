import {
  autocompletion,
  Completion,
  CompletionContext,
  CompletionResult,
  startCompletion
} from '@codemirror/autocomplete';
import { Extension } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { Locale, MessageKey, Translator } from '../i18n/messages';
import type { VaultIndex } from '../types/vault';
import { fuzzyScore, normalizeNoteId, resolveNoteId } from '../core/vaultIndexer';
import { foldName } from '../core/linkGuard';
import { linkCandidates, newNameFor } from '../core/aliases';
import { withLineType } from './lineFormat';
import { completeWikiLinkEdit } from './wikiLinkClose';
import type { LineType } from './lineFormat';

export interface AutocompleteSourceRefs {
  getVaultIndex: () => VaultIndex;
  /** Asks which note `name` stands for; `done` gets the link text, or null when cancelled. */
  onNameNote?: (name: string, done: (linkText: string | null) => void) => void;
}

interface SlashCommand {
  label: string;
  /** Extra search words, lowercase without tone marks (Vietnamese and English). */
  keywords: string;
  section: string;
  run: (view: EditorView, from: number, to: number) => void;
}

/** Puts a chosen name in the open [[ and closes the link with a space after it. */
function applyLinkName(view: EditorView, from: number, to: number, name: string) {
  const edit = completeWikiLinkEdit(view.state.doc.toString(), from, to, name);
  view.dispatch({
    changes: { from: edit.from, to: edit.to, insert: edit.insert },
    selection: { anchor: edit.cursor }
  });
}

/** Today and now, written the way the interface language writes them. */
export function dateTexts(locale: string) {
  const tag = locale === 'vi' ? 'vi-VN' : 'en-GB';
  return {
    dateText: () => new Intl.DateTimeFormat(tag, { day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date()),
    timeText: () => new Intl.DateTimeFormat(tag, { hour: '2-digit', minute: '2-digit' }).format(new Date())
  };
}

export function insertDivider(view: EditorView, from: number, to: number) {
  const line = view.state.doc.lineAt(from);
  const before = line.text.slice(0, from - line.from).trim();
  // A rule needs a blank line above it, or Markdown reads "---" as a heading underline.
  const insert = `${before ? '\n' : ''}\n---\n`;
  view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length } });
}

export function createWikiAndSlashAutocomplete(
  refs: AutocompleteSourceRefs,
  locale: Locale,
  t: Translator['t']
): Extension {
  const wikiLinkSource = (context: CompletionContext): CompletionResult | null => {
    const line = context.state.doc.lineAt(context.pos);
    const textBefore = line.text.slice(0, context.pos - line.from);

    const wikiMatch = textBefore.match(/\[\[([^[\]|]*)$/);
    if (!wikiMatch) return null;

    const fullQuery = wikiMatch[1];
    const from = context.pos - fullQuery.length;
    const index = refs.getVaultIndex();

    const hashIdx = fullQuery.indexOf('#');
    if (hashIdx !== -1) {
      const targetTitle = fullQuery.slice(0, hashIdx).trim();
      const headingQuery = fullQuery.slice(hashIdx + 1);
      const headings = index.headingsByNote.get(resolveNoteId(index, targetTitle) ?? normalizeNoteId(targetTitle)) || [];
      const options: Completion[] = headings
        .map((h) => ({
          label: `${targetTitle}#${h.text}`,
          displayLabel: `# ${h.text}`,
          detail: t('command.heading', { level: h.level }),
          boost: fuzzyScore(headingQuery, h.text),
          apply: (view: EditorView, _c: Completion, applyFrom: number, applyTo: number) =>
            applyLinkName(view, applyFrom, applyTo, `${targetTitle}#${h.text}`)
        }))
        .filter((o) => !headingQuery || (o.boost ?? 0) > 0);

      return { from, options, validFor: /^[^[\]|]*$/ };
    }

    const options: Completion[] = linkCandidates(index, fullQuery.trim()).map(({ note, alias, linkText, score }) => {
      const kind = t(`flow.${note.frontmatter.flow}`);
      const usedBy = alias?.by.length ? t('alias.by', { names: alias.by.join(', ') }) : t('alias.kind');
      return {
        label: linkText,
        displayLabel: alias ? `${alias.name} → ${note.title}` : note.title,
        detail: alias ? usedBy : note.folder ? `${note.folder} · ${kind}` : kind,
        info: note.frontmatter.summary,
        boost: score,
        apply: (view: EditorView, _completion: Completion, applyFrom: number, applyTo: number) =>
          applyLinkName(view, applyFrom, applyTo, linkText)
      };
    });

    for (const [, ghostTitle] of index.ghostTargets.entries()) {
      const score = fuzzyScore(fullQuery, ghostTitle);
      if (fullQuery && score === 0) continue;
      options.push({
        label: ghostTitle,
        detail: t('links.missing'),
        boost: score - 10,
        apply: (view, _completion, applyFrom, applyTo) => applyLinkName(view, applyFrom, applyTo, ghostTitle)
      });
    }

    const shown = options.sort((a, b) => (b.boost ?? 0) - (a.boost ?? 0)).slice(0, 7);

    // A new name: keep it as typed (first, so Enter still just closes the link), or say who it is.
    const newName = newNameFor(index, fullQuery);
    const { onNameNote } = refs;
    if (newName && onNameNote) {
      if (shown.length === 0) {
        shown.push({
          label: newName,
          detail: t('links.missing'),
          apply: (view, _completion, applyFrom, applyTo) => applyLinkName(view, applyFrom, applyTo, newName)
        });
      }
      shown.push({
        label: `${newName}|`,
        displayLabel: t('alias.of', { name: newName }),
        apply: (view, _completion, applyFrom, applyTo) =>
          onNameNote(newName, (linkText) => {
            if (linkText) applyLinkName(view, applyFrom, applyTo, linkText);
            view.focus();
          })
      });
    }

    // Matching (tone marks, other names) is done here, so the list is asked for on every key.
    return { from, options: shown, filter: false };
  };

  // ---- "/" quick commands -------------------------------------------------------------
  // Line formats change the line the "/" is on; inserts put text at the cursor.
  // Each command matches its Vietnamese or English name, with or without tone marks.
  const lineCommand = (
    type: LineType,
    key: MessageKey,
    keywords: string
  ): SlashCommand => ({
    label: t(key),
    keywords,
    section: t('slash.sectionLine'),
    run(view, from, to) {
      view.dispatch({ changes: { from, to, insert: '' } });
      const line = view.state.doc.lineAt(from);
      const next = withLineType(line.text, type);
      view.dispatch({
        changes: { from: line.from, to: line.to, insert: next },
        selection: { anchor: line.from + next.length }
      });
    }
  });

  const insertCommand = (key: MessageKey, keywords: string, text: () => string): SlashCommand => ({
    label: t(key),
    keywords,
    section: t('slash.sectionInsert'),
    run(view, from, to) {
      const value = text();
      view.dispatch({ changes: { from, to, insert: value }, selection: { anchor: from + value.length } });
    }
  });

  const { dateText, timeText } = dateTexts(locale);

  const commands: SlashCommand[] = [
    lineCommand('h1', 'slash.h1', 'h1 heading de muc tieu de 1'),
    lineCommand('h2', 'slash.h2', 'h2 heading de muc tieu de 2'),
    lineCommand('h3', 'slash.h3', 'h3 heading de muc tieu de 3'),
    lineCommand('bullet', 'slash.bullet', 'bullet list danh sach cham gach'),
    lineCommand('numbered', 'slash.numbered', 'numbered list danh sach so thu tu'),
    lineCommand('task', 'slash.task', 'todo task checklist viec can lam danh sach viec'),
    lineCommand('quote', 'slash.quote', 'quote trich dan'),
    {
      label: t('slash.divider'),
      keywords: 'divider rule hr duong ke ngang',
      section: t('slash.sectionLine'),
      run: insertDivider
    },
    insertCommand('slash.date', 'date today ngay hom nay', dateText),
    insertCommand('slash.time', 'time now gio hien tai bay gio', timeText),
    insertCommand('slash.dateTime', 'date time ngay gio', () => `${dateText()}, ${timeText()}`),
    {
      label: t('slash.link'),
      keywords: 'link note lien ket ghi chu',
      section: t('slash.sectionInsert'),
      run(view, from, to) {
        view.dispatch({ changes: { from, to, insert: '[[]]' }, selection: { anchor: from + 2 } });
        setTimeout(() => startCompletion(view), 0);
      }
    }
  ];

  const slashCommandSource = (context: CompletionContext): CompletionResult | null => {
    const line = context.state.doc.lineAt(context.pos);
    const textBefore = line.text.slice(0, context.pos - line.from);
    const slashMatch = textBefore.match(/(?:^|\s)\/([\p{L}\p{M}\d -]{0,24})$/u);
    if (!slashMatch) return null;
    const query = foldName(slashMatch[1]);
    const from = context.pos - slashMatch[1].length - 1;
    const words = query.split(' ').filter(Boolean);
    const options: Completion[] = commands
      .filter((c) => {
        const haystack = `${foldName(c.label)} ${c.keywords}`;
        return words.every((w) => haystack.includes(w));
      })
      .map((c, i) => ({
        label: `/${i}`,
        displayLabel: c.label,
        section: c.section,
        apply: (view: EditorView, _completion: Completion, applyFrom: number, applyTo: number) =>
          c.run(view, applyFrom, applyTo)
      }));
    if (options.length === 0) return null;
    return { from, options, filter: false };
  };

  return autocompletion({
    override: [wikiLinkSource, slashCommandSource],
    activateOnTyping: true,
    maxRenderedOptions: 14,
    icons: false
  });
}
