const COPIED = [
  'boxSizing', 'width', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'fontFamily', 'fontSize',
  'fontStyle', 'fontWeight', 'letterSpacing', 'lineHeight', 'textIndent', 'tabSize'
] as const;

/** Where text[from, to) starts in a textarea, in pixels from its top-left corner, and its width on that line. */
export function textareaRangeRect(el: HTMLTextAreaElement, from: number, to: number): { left: number; top: number; width: number } {
  const mirror = document.createElement('div');
  const style = getComputedStyle(el);
  for (const key of COPIED) mirror.style[key] = style[key];
  Object.assign(mirror.style, { position: 'absolute', top: '0', left: '0', visibility: 'hidden', whiteSpace: 'pre-wrap', overflowWrap: 'break-word' });
  const span = document.createElement('span');
  span.textContent = el.value.slice(from, to);
  mirror.append(el.value.slice(0, from), span, `${el.value.slice(to)}​`);
  document.body.append(mirror);
  const first = span.getClientRects()[0] ?? span.getBoundingClientRect();
  const box = mirror.getBoundingClientRect();
  mirror.remove();
  return { left: first.left - box.left, top: first.top - box.top - el.scrollTop, width: first.width };
}
