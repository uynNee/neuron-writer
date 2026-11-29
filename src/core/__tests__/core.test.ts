import { describe, expect, it, vi } from 'vitest';
import {
  buildVaultIndex,
  createNoteObject,
  extractWikiLinks,
  findUnlinkedMentions,
  getTitleProblem,
  parseFrontmatterAndBody,
  renameWikiLinkTargets
} from '../vaultIndexer';
import {
  cycleTurnSpeaker,
  getNextAlternatingSpeaker,
  parseDialogueBody,
  renameSpeakerInBody,
  serializeDialogueTurns
} from '../dialogueParser';
import { NoteSaveQueue, SaveStateSnapshot } from '../autosaveManager';
import { groupFontFiles } from '../../fonts/fontManager';
import { migrateSettings } from '../../types/vault';
import { layoutGraph } from '../../components/GraphModal';

describe('Vault Indexer & Hidden Frontmatter', () => {
  it('separates YAML frontmatter from clean editor body so users never see raw frontmatter', () => {
    const raw = `---
flow: dialogue
speakers: [Minh, Lan]
tags: [hoi-thoai]
---

**Minh:** Chào cậu.`;

    const parsed = parseFrontmatterAndBody(raw);
    expect(parsed.frontmatter.flow).toBe('dialogue');
    expect(parsed.frontmatter.speakers).toEqual(['Minh', 'Lan']);
    expect(parsed.body).toBe('**Minh:** Chào cậu.');
  });

  it('extracts [[WikiLinks]], connects dialogue speakers to neurons, and finds unlinked mentions', () => {
    const minh = createNoteObject('Minh', 'Nhân vật chính trầm tính.', {
      flow: 'context'
    });
    const chat = createNoteObject(
      'Đoạn hội thoại 1',
      '**Minh:** Cậu đã gặp [[Ý tưởng Mở đầu]] chưa?\n**Lan:** Minh hỏi lạ thật.',
      {
        flow: 'dialogue',
        speakers: ['Minh', 'Lan']
      }
    );

    const index = buildVaultIndex([minh, chat]);
    expect(extractWikiLinks(chat.body)).toHaveLength(1);
    expect(index.backlinks.get('minh')).toHaveLength(1);
    expect(index.ghostTargets.get('ý tưởng mở đầu')).toBe('Ý tưởng Mở đầu');

    const unlinked = findUnlinkedMentions(minh, index);
    expect(unlinked).toHaveLength(1);
    expect(unlinked[0].matchedText).toBe('Minh');
  });
});

describe('Conversational Dialogue Flow (Viết Hội thoại)', () => {
  it('parses conversational turns, subtle emotion cues, and explicit quote context lines', () => {
    const body = `> Quán cà phê chiều mưa.

**Minh:** Cậu nghĩ sao?

**Lan:** (cười nhẹ) Mình thấy ổn đấy.`;

    const { turns, speakers } = parseDialogueBody(body, ['Minh', 'Lan']);
    expect(speakers).toEqual(['Minh', 'Lan']);
    expect(turns).toHaveLength(3);
    expect(turns[0]).toMatchObject({
      isContextLine: true,
      contextStyle: 'quote',
      text: 'Quán cà phê chiều mưa.'
    });
    expect(turns[1]).toMatchObject({ speaker: 'Minh', text: 'Cậu nghĩ sao?' });
    expect(turns[2]).toMatchObject({
      speaker: 'Lan',
      cue: 'cười nhẹ',
      text: 'Mình thấy ổn đấy.'
    });

    const roundTrip = serializeDialogueTurns(turns);
    expect(roundTrip).toContain('> Quán cà phê chiều mưa.');
    expect(roundTrip).toContain('**Minh:** Cậu nghĩ sao?');
    expect(roundTrip).toContain('**Lan:** (cười nhẹ) Mình thấy ổn đấy.');
  });

  it('preserves Markdown headings, bullet lists, and plain paragraphs when editing in Dialogue flow', () => {
    const markdownNote = `## Cảnh 1: Sân thượng

- Gió thổi mạnh
- Đèn đường bật sáng

Đoạn mô tả bình thường không phải trích dẫn.

**Minh:** Cậu đến rồi à?`;

    const { turns } = parseDialogueBody(markdownNote, ['Minh', 'Lan']);
    // Simulate editing the dialogue line inside DialogueComposer
    const edited = turns.map((t) =>
      t.speaker === 'Minh' ? { ...t, text: 'Cậu đến sớm thế?' } : t
    );
    const serialized = serializeDialogueTurns(edited);

    expect(serialized).toContain('## Cảnh 1: Sân thượng');
    expect(serialized).not.toContain('> ## Cảnh 1');
    expect(serialized).toContain('- Gió thổi mạnh\n- Đèn đường bật sáng');
    expect(serialized).not.toContain('> - Gió thổi mạnh');
    expect(serialized).toContain('Đoạn mô tả bình thường không phải trích dẫn.');
    expect(serialized).not.toContain('> Đoạn mô tả');
    expect(serialized).toContain('**Minh:** Cậu đến sớm thế?');
  });

  it('automatically alternates speakers on Enter and cycles speakers/context on Tab', () => {
    const { turns, speakers } = parseDialogueBody(
      '**Minh:** Câu 1.\n\n**Lan:** Câu 2.',
      ['Minh', 'Lan']
    );
    expect(getNextAlternatingSpeaker(turns, 0, speakers)).toBe('Lan');
    expect(getNextAlternatingSpeaker(turns, 1, speakers)).toBe('Minh');

    const step1 = cycleTurnSpeaker(turns[0], speakers);
    expect(step1.speaker).toBe('Lan');
    const step2 = cycleTurnSpeaker(step1, speakers);
    expect(step2.isContextLine).toBe(true);
    expect(step2.contextStyle).toBe('quote');
    const step3 = cycleTurnSpeaker(step2, speakers);
    expect(step3.speaker).toBe('Minh');
  });
});

describe('Per-Note Debounced Autosave Queue', () => {
  it('saves BOTH notes when two different notes are edited within the 220ms debounce window', async () => {
    vi.useFakeTimers();
    const savedIds: string[] = [];
    const states: SaveStateSnapshot[] = [];

    const queue = new NoteSaveQueue(
      async (note) => {
        savedIds.push(`${note.id}:${note.body}`);
      },
      (snapshot) => states.push(snapshot),
      220
    );

    const noteA = createNoteObject('Note A', 'Draft A v1', { flow: 'context' });
    const noteB = createNoteObject('Note B', 'Draft B v1', { flow: 'context' });

    queue.schedule(noteA);
    vi.advanceTimersByTime(100);
    queue.schedule(noteB);

    // Neither has fired yet; status should honestly report saving
    expect(states[states.length - 1].status).toBe('saving');

    await vi.advanceTimersByTimeAsync(250);

    expect(savedIds).toContain('note a:Draft A v1');
    expect(savedIds).toContain('note b:Draft B v1');
    expect(states[states.length - 1].status).toBe('saved');

    queue.dispose();
    vi.useRealTimers();
  });

  it('reports error state when disk save fails and recovers via retryFailed()', async () => {
    vi.useFakeTimers();
    let shouldFail = true;
    const states: SaveStateSnapshot[] = [];

    const queue = new NoteSaveQueue(
      async () => {
        if (shouldFail) throw new Error('Disk read-only');
      },
      (snapshot) => states.push(snapshot),
      50
    );

    const note = createNoteObject('Note Error Test', 'Hello', { flow: 'context' });
    queue.schedule(note);
    await vi.advanceTimersByTimeAsync(60);

    expect(states[states.length - 1].status).toBe('error');
    expect(states[states.length - 1].lastError).toContain('Disk read-only');

    shouldFail = false;
    await queue.retryFailed();
    expect(states[states.length - 1].status).toBe('saved');

    queue.dispose();
    vi.useRealTimers();
  });
});

describe('Note titles and renaming', () => {
  it('rejects titles Windows cannot store as a file name', () => {
    expect(getTitleProblem('Chương 1: Mở đầu')).toBe('invalidChars');
    expect(getTitleProblem('Ai? Ở đâu')).toBe('invalidChars');
    expect(getTitleProblem('a/b')).toBe('invalidChars');
    expect(getTitleProblem('CON')).toBe('reserved');
    expect(getTitleProblem('Chương 1 - Mở đầu')).toBeNull();
    expect(getTitleProblem('Lan.md')).toBeNull();
  });

  it('repoints links to a renamed note and keeps headings and aliases', () => {
    const body = 'Gặp [[Lan]], rồi [[lan#Tuổi thơ|cô ấy]] và [[Lan Anh]].';
    expect(renameWikiLinkTargets(body, 'lan', 'Lan Chi')).toBe(
      'Gặp [[Lan Chi]], rồi [[Lan Chi#Tuổi thơ|cô ấy]] và [[Lan Anh]].'
    );
    expect(renameWikiLinkTargets(body, 'minh', 'Minh Khang')).toBe(body);
  });

  it('does not turn placeholder speaker names into links', () => {
    const chat = createNoteObject('Cảnh thử', '**Người nói A:** Chào.', {
      flow: 'dialogue',
      speakers: ['Người nói A', 'Speaker B', 'Minh']
    });
    const index = buildVaultIndex([chat]);
    expect([...index.ghostTargets.keys()]).toEqual(['minh']);
  });
});

describe('Autosave never lets an older copy win (A8, A9)', () => {
  it('waits for an in-flight write before writing a newer copy of the same note', async () => {
    vi.useFakeTimers();
    const started: string[] = [];
    const finishers: Array<() => void> = [];
    const disk = new Map<string, string>();

    const queue = new NoteSaveQueue(
      (note) =>
        new Promise<void>((resolve) => {
          started.push(note.body);
          finishers.push(() => {
            disk.set(note.id, note.body);
            resolve();
          });
        }),
      () => {},
      50
    );

    const v1 = createNoteObject('Cảnh', 'Bản 1', { flow: 'context' });
    queue.schedule(v1);
    await vi.advanceTimersByTimeAsync(60); // write of "Bản 1" is now in flight

    queue.schedule({ ...v1, body: 'Bản 2' });
    await vi.advanceTimersByTimeAsync(60);
    expect(started).toEqual(['Bản 1']); // "Bản 2" waits instead of racing

    finishers[0]();
    await vi.advanceTimersByTimeAsync(0);
    expect(started).toEqual(['Bản 1', 'Bản 2']);
    finishers[1]();
    await queue.flushAll();
    expect(disk.get(v1.id)).toBe('Bản 2');

    queue.dispose();
    vi.useRealTimers();
  });

  it('cancelAndSettle waits for a running write so a deleted file is not recreated', async () => {
    vi.useFakeTimers();
    let finish = () => {};
    let written = false;
    const queue = new NoteSaveQueue(
      () =>
        new Promise<void>((resolve) => {
          finish = () => {
            written = true;
            resolve();
          };
        }),
      () => {},
      50
    );

    queue.schedule(createNoteObject('Xóa thử', 'Nội dung', { flow: 'context' }));
    await vi.advanceTimersByTimeAsync(60);

    let settled = false;
    const settling = queue.cancelAndSettle('xóa thử').then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);

    finish();
    await settling;
    expect(written).toBe(true); // the caller may delete the file only after this point

    queue.dispose();
    vi.useRealTimers();
  });

  it('reports unsaved failures so a folder switch can be refused', async () => {
    vi.useFakeTimers();
    const queue = new NoteSaveQueue(
      async () => {
        throw new Error('vaultChanged');
      },
      () => {},
      50
    );
    queue.schedule(createNoteObject('Lỗi lưu', 'Nội dung', { flow: 'context' }));
    await queue.flushAll();
    expect(queue.hasFailures).toBe(true);

    queue.dispose();
    vi.useRealTimers();
  });
});

describe('Dialogue flow leaves untouched Markdown exactly as written (B10)', () => {
  const body = [
    '## Cảnh 1: Sân thượng',
    'Gió thổi mạnh.',
    'Đèn đường bật sáng.',
    '',
    'Chú ý: đây là ghi chú của tác giả.',
    '',
    '```',
    'Note: synthetic content',
    '**Minh:** inside code',
    '```',
    '',
    '**Minh:** Cậu đến rồi à?',
    '',
    'Lan: (cười) Ừ.',
    ''
  ].join('\n');

  it('round-trips byte for byte when nothing is edited', () => {
    const { turns, trailing } = parseDialogueBody(body, ['Minh', 'Lan']);
    expect(serializeDialogueTurns(turns, trailing)).toBe(body);
  });

  it('treats "Word: text" as dialogue only for known speakers, and code blocks as one block', () => {
    const { turns, speakers } = parseDialogueBody(body, ['Minh', 'Lan']);
    expect(speakers).toEqual(['Minh', 'Lan']);
    expect(turns.find((t) => t.text.startsWith('Chú ý'))?.isContextLine).toBe(true);
    const code = turns.find((t) => t.text.startsWith('```'));
    expect(code?.text).toBe('```\nNote: synthetic content\n**Minh:** inside code\n```');
    expect(turns.find((t) => t.speaker === 'Lan')).toMatchObject({ cue: 'cười', text: 'Ừ.' });
  });

  it('rewrites only the turn that was edited', () => {
    const { turns, trailing } = parseDialogueBody(body, ['Minh', 'Lan']);
    const edited = turns.map((t) =>
      t.speaker === 'Minh' ? { ...t, text: 'Cậu đến sớm thế?' } : t
    );
    expect(serializeDialogueTurns(edited, trailing)).toBe(
      body.replace('**Minh:** Cậu đến rồi à?', '**Minh:** Cậu đến sớm thế?')
    );
  });

  it('keeps Windows line endings in untouched parts', () => {
    const crlf = '**Minh:** A\r\n\r\nMột đoạn văn.\r\n';
    const { turns, trailing } = parseDialogueBody(crlf, ['Minh']);
    expect(serializeDialogueTurns(turns, trailing)).toBe(crlf);
  });
});

describe('One default note type (C1)', () => {
  it('reads older "neuron" and "concept" notes as ordinary notes', () => {
    expect(parseFrontmatterAndBody('---\nflow: neuron\n---\n\nLan.').frontmatter.flow).toBe('context');
    expect(parseFrontmatterAndBody('---\nflow: concept\n---\n\nÝ.').frontmatter.flow).toBe('context');
  });

  it('migrates the old font setting', () => {
    expect(migrateSettings({ fontFamily: 'serif' })).toMatchObject({ editorFont: 'serif', uiFont: 'inter' });
    expect(migrateSettings({ fontFamily: 'sans' }).editorFont).toBe('inter');
    expect('fontFamily' in migrateSettings({ fontFamily: 'mono' })).toBe(false);
  });
});

describe('Renaming a speaker across a dialogue (A6, C5)', () => {
  it('renames bold and plain speaker lines, and nothing else', () => {
    const body = [
      '**Lan:** (cười) Chào.',
      'Lan: Ừ.',
      'Lan đứng dậy.',
      '**Minh:** Lan à?',
      '```',
      '**Lan:** trong khối code',
      '```'
    ].join('\n');
    const { body: next, count } = renameSpeakerInBody(body, 'lan', 'Lan Chi');
    expect(count).toBe(2);
    expect(next).toBe(
      body.replace('**Lan:** (cười)', '**Lan Chi:** (cười)').replace('Lan: Ừ.', 'Lan Chi: Ừ.')
    );
  });

  it('keeps "$" in the new name literally', () => {
    expect(renameSpeakerInBody('**A:** x', 'A', 'B$&').body).toBe('**B$&:** x');
  });
});

describe('Fonts folder (F3)', () => {
  it('groups files by family and prefers a variable font over static files', () => {
    const file = (family: string, name: string, variable = false, weight = 400, italic = false) => ({
      file: `D:/Fonts/${name}`,
      family,
      weight,
      italic,
      variable
    });
    const groups = groupFontFiles([
      file('Quicksand', 'Quicksand-Bold.ttf', false, 700),
      file('Quicksand', 'Quicksand-VariableFont_wght.ttf', true),
      file('Playwrite', 'Playwrite-Regular.ttf'),
      file('Google Sans', 'GoogleSans-Regular.ttf'),
      file('Google Sans', 'GoogleSans-Italic.ttf', false, 400, true)
    ]);
    expect(groups.map((g) => g.family)).toEqual(['Google Sans', 'Playwrite', 'Quicksand']);
    expect(groups[2].files.map((f) => f.variable)).toEqual([true]);
    expect(groups[0].files).toHaveLength(2);
  });
});

describe('Link map layout (D5)', () => {
  it('places every note inside the map, deterministically', () => {
    const nodes = Array.from({ length: 40 }, (_, i) => ({
      id: `n${i}`,
      title: `Ghi chú ${i}`,
      flow: 'context' as const,
      degree: i % 3
    }));
    const edges = nodes.slice(1).map((n, i) => ({ source: `n${i}`, target: n.id }));
    const a = layoutGraph(nodes, edges);
    const b = layoutGraph(nodes, edges);
    expect([...a.values()]).toEqual([...b.values()]);
    for (const p of a.values()) {
      expect(p.x).toBeGreaterThanOrEqual(50);
      expect(p.x).toBeLessThanOrEqual(710);
      expect(p.y).toBeGreaterThanOrEqual(24);
      expect(p.y).toBeLessThanOrEqual(450);
    }
  });
});
