import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useFloatingPosition } from './Menu';

interface PopoverProps {
  /** Element the popover opens from; focus returns to it on close. */
  anchor: HTMLElement | null;
  label: string;
  align?: 'start' | 'end';
  /** Opens to one side of the anchor instead of below it. */
  beside?: 'left' | 'right';
  className?: string;
  onClose: () => void;
  children: ReactNode;
}

/**
 * A small non-modal panel next to a button (keyboard shortcuts, word counts).
 * Escape or a click outside closes it; focus goes back to the button.
 */
export function Popover({ anchor, label, align = 'start', beside, className = '', onClose, children }: PopoverProps) {
  const { panelRef, style, ready } = useFloatingPosition(anchor, true, align, beside);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (ready) panelRef.current?.focus();
  }, [ready, panelRef]);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (anchor?.contains(target) || panelRef.current?.contains(target)) return;
      // A menu opened from inside the popover (e.g. a select) lives in its own portal.
      if (target instanceof Element && target.closest('.nw-menu')) return;
      closeRef.current();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [anchor, panelRef]);

  return createPortal(
    <div
      ref={panelRef}
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      className={`nw-popover ${className}`}
      style={style}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          closeRef.current();
          anchor?.focus();
        }
      }}
    >
      {children}
    </div>,
    document.body
  );
}
