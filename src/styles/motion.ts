import { useLayoutEffect, useRef } from 'react';
import type { RefObject } from 'react';
import type { MotionSetting } from '../types/vault';

const EASE = 'cubic-bezier(0.2, 0, 0, 1)';
const SLIDE_ID = 'nw-slide';
/** Rows further than this outside the list are not worth measuring twice. */
const LIST_MARGIN = 80;

/** Whether things should move: the writer's choice, or what Windows is set to. */
export function resolveMotion(setting: MotionSetting | undefined, windowsReduced: boolean): 'on' | 'off' {
  if (setting === 'on' || setting === 'off') return setting;
  return windowsReduced ? 'off' : 'on';
}

/** The CSS animations follow the same attribute (see "Motion" in themes.css). */
export const motionOn = () => document.documentElement.dataset.motion === 'on';

type Place = Pick<DOMRect, 'left' | 'top'>;

/** Moves an element from where it was to where it is now. Only its drawing moves, so text never reflows. */
export function slideFrom(el: Element, before: Place, ms = 200) {
  el.getAnimations().forEach((a) => a.id === SLIDE_ID && a.cancel());
  const now = el.getBoundingClientRect();
  const dx = before.left - now.left;
  const dy = before.top - now.top;
  if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
  el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: ms, easing: EASE, id: SLIDE_ID });
}

/**
 * When `layout` changes, the elements matching `selector` slide to their new places instead
 * of jumping. They are measured while rendering, before React updates the page.
 */
export function useLayoutSlide(layout: string, selector: string) {
  const last = useRef(layout);
  const before = useRef<Map<Element, DOMRect> | null>(null);
  if (last.current !== layout && !before.current && motionOn()) {
    before.current = new Map(Array.from(document.querySelectorAll(selector), (el) => [el, el.getBoundingClientRect()]));
  }
  useLayoutEffect(() => {
    last.current = layout;
    const places = before.current;
    before.current = null;
    places?.forEach((rect, el) => el.isConnected && slideFrom(el, rect));
  }, [layout]);
}

/** A side panel slides in when opened and out when closed. Nothing moves when the app starts. */
export function usePanelSlide(open: boolean, selector: string, side: 'left' | 'right') {
  const last = useRef(open);
  const leaving = useRef<{ copy: HTMLElement; rect: DOMRect; scroll: number[] } | null>(null);
  if (last.current && !open && !leaving.current && motionOn()) {
    // The panel is about to be removed: a copy of it, which cannot be used, slides away.
    const panel = document.querySelector<HTMLElement>(selector);
    if (panel) {
      const copy = panel.cloneNode(true) as HTMLElement;
      copy.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
      leaving.current = {
        copy,
        rect: panel.getBoundingClientRect(),
        scroll: Array.from(panel.querySelectorAll('*'), (el) => el.scrollTop)
      };
    }
  }
  useLayoutEffect(() => {
    const changed = last.current !== open;
    last.current = open;
    const gone = leaving.current;
    leaving.current = null;
    if (!changed || !motionOn()) return;
    const away = `translateX(${side === 'left' ? '-100%' : '100%'})`;
    if (open) {
      document
        .querySelector(selector)
        ?.animate([{ transform: away }, { transform: 'none' }], { duration: 200, easing: EASE });
      return;
    }
    if (!gone) return;
    const { copy, rect, scroll } = gone;
    copy.inert = true;
    copy.setAttribute('aria-hidden', 'true');
    Object.assign(copy.style, {
      position: 'fixed',
      left: `${rect.left}px`,
      top: `${rect.top}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
      zIndex: '50',
      pointerEvents: 'none'
    });
    document.body.append(copy);
    copy.querySelectorAll('*').forEach((el, i) => {
      if (scroll[i]) el.scrollTop = scroll[i];
    });
    const slide = copy.animate([{ transform: 'none' }, { transform: away }], { duration: 180, easing: EASE, fill: 'forwards' });
    slide.onfinish = slide.oncancel = () => copy.remove();
  }, [open, selector, side]);
}

/**
 * Rows (`data-row`) of a list slide to their new places when `order` changes, and new rows
 * fade in. With `enabled` false (while searching) results simply appear.
 */
export function useListSlide(list: RefObject<HTMLElement | null>, order: string, enabled: boolean) {
  const last = useRef({ order, enabled });
  const before = useRef<Map<string, DOMRect> | null>(null);
  const measure = () =>
    new Map(
      Array.from(list.current?.querySelectorAll<HTMLElement>('[data-row]') ?? [], (el) => [
        el.dataset.row!,
        el.getBoundingClientRect()
      ])
    );
  if (last.current.order !== order && enabled && last.current.enabled && !before.current && list.current && motionOn()) {
    before.current = measure();
  }
  useLayoutEffect(() => {
    last.current = { order, enabled };
    const places = before.current;
    before.current = null;
    if (!places || !list.current) return;
    const box = list.current.getBoundingClientRect();
    const near = (r: DOMRect) => r.bottom > box.top - LIST_MARGIN && r.top < box.bottom + LIST_MARGIN;
    const rows = Array.from(list.current.querySelectorAll<HTMLElement>('[data-row]'), (el) => ({
      el,
      now: el.getBoundingClientRect()
    }));
    for (const { el, now } of rows) {
      const old = places.get(el.dataset.row!);
      if (!near(now) && !(old && near(old))) continue;
      if (old) slideFrom(el, old);
      else el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: EASE });
    }
  }, [order, enabled, list]);
}
