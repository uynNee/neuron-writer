/**
 * Pictures in notes: `![caption|width](path)`. The optional `|width` (in pixels) is the
 * Obsidian convention, so notes stay compatible with other Markdown apps.
 */

export interface ImageSyntax {
  caption: string;
  width: number | null;
  src: string;
}

/** Sizes offered on a picture: small, medium, or the full width of the text column. */
export const IMAGE_SIZES = [
  { key: 'small', width: 240 },
  { key: 'medium', width: 480 },
  { key: 'full', width: null }
] as const;

export function parseImageAlt(alt: string): { caption: string; width: number | null } {
  const m = alt.match(/^(.*?)\s*\|\s*(\d{2,4})\s*$/);
  return m ? { caption: m[1].trim(), width: Number(m[2]) } : { caption: alt.trim(), width: null };
}

export function imageMarkdown({ caption, width, src }: ImageSyntax): string {
  const clean = caption.replace(/[[\]\n|]/g, ' ').replace(/\s+/g, ' ').trim();
  const alt = width ? `${clean}|${width}` : clean;
  return `![${alt}](${src})`;
}

/** Full-screen view of a picture: wheel or +/− to zoom, drag to move, Esc or click to close. */
export function openImageLightbox(src: string, caption: string, labels: { close: string; zoomIn: string; zoomOut: string }) {
  const backdrop = document.createElement('div');
  backdrop.className = 'nw-lightbox';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-label', caption || labels.close);
  backdrop.tabIndex = -1;

  const img = document.createElement('img');
  img.src = src;
  img.alt = caption;
  img.draggable = false;

  const bar = document.createElement('div');
  bar.className = 'nw-lightbox-bar';
  const button = (text: string, label: string, onClick: () => void) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.title = label;
    b.setAttribute('aria-label', label);
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      onClick();
    });
    bar.appendChild(b);
    return b;
  };

  let scale = 1;
  let x = 0;
  let y = 0;
  const apply = () => {
    img.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
  };
  const zoom = (factor: number) => {
    scale = Math.min(8, Math.max(0.5, scale * factor));
    if (scale <= 1) {
      x = 0;
      y = 0;
    }
    apply();
  };
  button('−', labels.zoomOut, () => zoom(1 / 1.25));
  button('+', labels.zoomIn, () => zoom(1.25));
  const closeBtn = button('×', labels.close, () => close());

  if (caption) {
    const cap = document.createElement('p');
    cap.className = 'nw-lightbox-caption';
    cap.textContent = caption;
    backdrop.appendChild(cap);
  }

  const previous = document.activeElement as HTMLElement | null;
  const close = () => {
    document.removeEventListener('keydown', onKey, true);
    backdrop.remove();
    previous?.focus();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === '+' || e.key === '=') zoom(1.25);
    else if (e.key === '-') zoom(1 / 1.25);
  };
  document.addEventListener('keydown', onKey, true);

  backdrop.addEventListener('wheel', (e) => {
    e.preventDefault();
    zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15);
  }, { passive: false });

  let drag: { sx: number; sy: number; ox: number; oy: number; moved: boolean } | null = null;
  img.addEventListener('pointerdown', (e) => {
    drag = { sx: e.clientX, sy: e.clientY, ox: x, oy: y, moved: false };
    img.setPointerCapture(e.pointerId);
  });
  img.addEventListener('pointermove', (e) => {
    if (!drag) return;
    x = drag.ox + e.clientX - drag.sx;
    y = drag.oy + e.clientY - drag.sy;
    drag.moved = drag.moved || Math.abs(e.clientX - drag.sx) + Math.abs(e.clientY - drag.sy) > 3;
    apply();
  });
  img.addEventListener('pointerup', () => {
    drag = null;
  });
  img.addEventListener('click', (e) => e.stopPropagation());
  backdrop.addEventListener('click', () => close());

  backdrop.append(img, bar);
  document.body.appendChild(backdrop);
  closeBtn.focus();
}
