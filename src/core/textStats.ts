/** Counts shown in the word-count popover (footer). */
export interface TextStats {
  /** Words, split on whitespace after removing Markdown markers (Vietnamese: "chữ"). */
  words: number;
  /** Characters including spaces, after removing Markdown markers. */
  characters: number;
  /** Characters without any whitespace. */
  charactersNoSpaces: number;
  /** Blocks of text separated by blank lines. */
  paragraphs: number;
  /** Non-empty lines. */
  lines: number;
}

/** Turns Markdown into the text a reader sees, for counting. */
export function plainText(markdown: string): string {
  return markdown
    .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[\[([^[\]|]+)\|([^[\]]+)\]\]/g, '$2')
    .replace(/\[\[([^[\]]+)\]\]/g, '$1')
    .replace(/^\s{0,3}(#{1,6}\s+|>\s?|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+\.\s+)/gm, '')
    .replace(/^\s*(---|\*\*\*)\s*$/gm, '')
    .replace(/(\*\*|__|==|~~|`)/g, '')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1$2');
}

export function textStats(markdown: string): TextStats {
  const text = plainText(markdown);
  const trimmed = text.trim();
  const words = trimmed ? trimmed.split(/\s+/).filter(Boolean).length : 0;
  const lines = text.split(/\r?\n/).filter((l) => l.trim()).length;
  const paragraphs = trimmed ? trimmed.split(/\r?\n\s*\r?\n/).filter((p) => p.trim()).length : 0;
  return {
    words,
    // Line breaks and trailing spaces are not characters a writer typed on purpose.
    characters: text
      .split(/\r?\n/)
      .map((line) => line.trimEnd())
      .join('').length,
    charactersNoSpaces: text.replace(/\s/g, '').length,
    paragraphs,
    lines
  };
}
