/**
 * Converts pasted HTML (Google Docs, Word, web pages) into the Markdown this app stores,
 * keeping what a writer cares about: headings, bold, italic, strikethrough, lists, task
 * lists, quotes, rules and line breaks. Links become their text; images are skipped (pasted
 * image files are handled separately and saved as attachments).
 */
export function htmlToMarkdown(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const out = blocks(doc.body, 0).replace(/\n{3,}/g, '\n\n').trim();
  return out;
}

const BLOCK_TAGS = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'HR', 'PRE', 'TABLE', 'TR']);

function isBold(el: HTMLElement): boolean {
  if (el.tagName === 'B' || el.tagName === 'STRONG') {
    // Google Docs wraps whole pastes in <b style="font-weight:normal">.
    const w = el.style.fontWeight;
    return !(w === 'normal' || (Number(w) > 0 && Number(w) < 600));
  }
  const w = el.style.fontWeight;
  return w === 'bold' || Number(w) >= 600;
}

const isItalic = (el: HTMLElement) =>
  el.tagName === 'I' || el.tagName === 'EM' || el.style.fontStyle === 'italic';
const isStrike = (el: HTMLElement) =>
  el.tagName === 'S' || el.tagName === 'DEL' || el.tagName === 'STRIKE' || /line-through/.test(el.style.textDecoration);

/** Inline content of a node, with emphasis markers. */
function inline(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return (node.textContent ?? '').replace(/\s+/g, ' ');
  if (!(node instanceof HTMLElement)) return '';
  if (node.tagName === 'BR') return '\n';
  if (node.tagName === 'IMG' || node.tagName === 'STYLE' || node.tagName === 'SCRIPT') return '';
  let text = Array.from(node.childNodes).map(inline).join('');
  if (node.tagName === 'CODE') return text ? `\`${text}\`` : '';
  const wrap = (marker: string) => {
    const m = text.match(/^(\s*)([\s\S]*?)(\s*)$/);
    return m && m[2] ? `${m[1]}${marker}${m[2]}${marker}${m[3]}` : text;
  };
  if (isStrike(node)) text = wrap('~~');
  if (isItalic(node)) text = wrap('*');
  if (isBold(node)) text = wrap('**');
  return text;
}

/** Block-level content, one Markdown block per paragraph-like element. */
function blocks(root: Node, depth: number): string {
  const parts: string[] = [];
  let buffer = '';
  const flush = () => {
    if (buffer.trim()) parts.push(buffer.trim());
    buffer = '';
  };

  for (const node of Array.from(root.childNodes)) {
    // An inline wrapper around whole blocks (Google Docs wraps pastes in <b id="docs-internal-guid">)
    // is a container, not formatting.
    if (node instanceof HTMLElement && !BLOCK_TAGS.has(node.tagName) && hasBlockChild(node)) {
      flush();
      const inner = blocks(node, depth);
      if (inner) parts.push(inner);
      continue;
    }
    if (!(node instanceof HTMLElement) || !BLOCK_TAGS.has(node.tagName)) {
      buffer += inline(node);
      continue;
    }
    flush();
    const tag = node.tagName;
    if (/^H[1-6]$/.test(tag)) {
      const level = Math.min(3, Number(tag[1]));
      parts.push(`${'#'.repeat(level)} ${inline(node).trim().replace(/\*\*/g, '')}`);
    } else if (tag === 'UL' || tag === 'OL') {
      parts.push(list(node, tag === 'OL', depth));
    } else if (tag === 'BLOCKQUOTE') {
      parts.push(
        blocks(node, depth)
          .split('\n')
          .map((l) => (l ? `> ${l}` : '>'))
          .join('\n')
      );
    } else if (tag === 'HR') {
      parts.push('---');
    } else if (tag === 'PRE') {
      parts.push(`\`\`\`\n${node.textContent ?? ''}\n\`\`\``);
    } else if (tag === 'TABLE' || tag === 'TR') {
      parts.push(
        Array.from(node.querySelectorAll('tr'))
          .map((tr) => Array.from(tr.children).map((c) => inline(c).trim()).join(' | '))
          .join('\n')
      );
    } else {
      const inner = node.querySelector(':scope > ' + Array.from(BLOCK_TAGS).map((t) => t.toLowerCase()).join(', :scope > '))
        ? blocks(node, depth)
        : inline(node).trim();
      if (inner) parts.push(inner);
    }
  }
  flush();
  return parts.join('\n\n');
}

function hasBlockChild(el: HTMLElement): boolean {
  return Array.from(el.querySelectorAll('*')).some((child) => BLOCK_TAGS.has(child.tagName));
}

function list(el: HTMLElement, ordered: boolean, depth: number): string {
  const indent = '  '.repeat(depth);
  return Array.from(el.children)
    .filter((c): c is HTMLElement => c instanceof HTMLElement && c.tagName === 'LI')
    .map((li, i) => {
      const checkbox = li.querySelector(':scope > input[type="checkbox"]') as HTMLInputElement | null;
      const nested = Array.from(li.children).filter((c) => c.tagName === 'UL' || c.tagName === 'OL');
      const own = Array.from(li.childNodes)
        .filter((c) => !nested.includes(c as Element))
        .map(inline)
        .join('')
        .trim();
      const marker = checkbox ? `- [${checkbox.checked ? 'x' : ' '}] ` : ordered ? `${i + 1}. ` : '- ';
      const children = nested.map((n) => list(n as HTMLElement, n.tagName === 'OL', depth + 1)).join('\n');
      return `${indent}${marker}${own}${children ? `\n${children}` : ''}`;
    })
    .join('\n');
}
