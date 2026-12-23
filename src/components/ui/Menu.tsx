import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check } from 'lucide-react';

export interface MenuItem {
  id: string;
  label: string;
  icon?: ReactNode;
  /** Short helper text under the label. */
  hint?: string;
  danger?: boolean;
  disabled?: boolean;
  /** When set, the item is a checkbox item (e.g. a view toggle). */
  checked?: boolean;
  onSelect: () => void;
}

export type MenuEntry = MenuItem | 'separator';

type Anchor = HTMLElement | { x: number; y: number };

/** Places a floating panel next to an anchor, flipping up or left to stay on screen. */
export function useFloatingPosition(
  anchor: Anchor | null,
  open: boolean,
  align: 'start' | 'end' = 'start',
  beside?: 'left' | 'right'
) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  // Out of the page's flow from the start, so it is measured at its real width.
  const [style, setStyle] = useState<CSSProperties>({ position: 'fixed', top: 0, left: 0, visibility: 'hidden' });

  useLayoutEffect(() => {
    if (!open || !anchor || !panelRef.current) return;
    // Not getBoundingClientRect: the panel may still be growing into place.
    const panel = { width: panelRef.current.offsetWidth, height: panelRef.current.offsetHeight };
    const rect =
      anchor instanceof HTMLElement
        ? anchor.getBoundingClientRect()
        : { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y };
    const margin = 8;
    let left = align === 'end' ? rect.right - panel.width : rect.left;
    let top = rect.bottom + 4;
    if (beside) {
      left = beside === 'right' ? rect.right + 10 : rect.left - panel.width - 10;
      top = Math.min(rect.top, window.innerHeight - panel.height - margin);
    }
    if (top + panel.height > window.innerHeight - margin) top = rect.top - panel.height - 4;
    left = Math.min(Math.max(margin, left), window.innerWidth - panel.width - margin);
    top = Math.max(margin, top);
    // It opens out of the place that was pressed.
    const originX = Math.min(Math.max((rect.left + rect.right) / 2 - left, 0), panel.width);
    const originY = Math.min(Math.max((rect.top + rect.bottom) / 2 - top, 0), panel.height);
    setStyle({ position: 'fixed', top, left, transformOrigin: `${originX}px ${originY}px` });
  }, [anchor, open, align, beside]);

  // The panel is measured while hidden; it can only take focus once it is visible.
  return { panelRef, style, ready: style.visibility !== 'hidden' };
}

interface MenuPanelProps {
  entries: MenuEntry[];
  anchor: Anchor | null;
  align?: 'start' | 'end';
  /** Opens to one side of the anchor instead of below it (for a vertical toolbar). */
  beside?: 'left' | 'right';
  label: string;
  onClose: (returnFocus: boolean) => void;
}

/** A menu panel (role="menu") with arrow-key navigation. Rendered in a portal. */
export function MenuPanel({ entries, anchor, align = 'start', beside, label, onClose }: MenuPanelProps) {
  const { panelRef, style, ready } = useFloatingPosition(anchor, true, align, beside);
  const items = entries.filter((e): e is MenuItem => e !== 'separator');
  const [activeIndex, setActiveIndex] = useState(() => items.findIndex((i) => !i.disabled));
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (ready) itemRefs.current[activeIndex]?.focus();
  }, [activeIndex, ready]);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      // A press on the trigger is handled by the trigger itself (it toggles the menu).
      if (anchor instanceof HTMLElement && anchor.contains(target)) return;
      if (!panelRef.current?.contains(target)) onClose(false);
    };
    const onBlurWindow = () => onClose(false);
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('blur', onBlurWindow);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('blur', onBlurWindow);
    };
  }, [onClose, panelRef, anchor]);

  const move = (delta: number) => {
    if (items.length === 0) return;
    let next = activeIndex;
    for (let step = 0; step < items.length; step++) {
      next = (next + delta + items.length) % items.length;
      if (!items[next].disabled) break;
    }
    setActiveIndex(next);
  };

  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (event.key === 'ArrowDown') move(1);
    else if (event.key === 'ArrowUp') move(-1);
    else if (event.key === 'Home') setActiveIndex(items.findIndex((i) => !i.disabled));
    else if (event.key === 'End') {
      for (let i = items.length - 1; i >= 0; i--) {
        if (!items[i].disabled) {
          setActiveIndex(i);
          break;
        }
      }
    } else if (event.key === 'Escape') onClose(true);
    else if (event.key === 'Tab') onClose(false);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  let itemIndex = -1;
  return createPortal(
    <div
      ref={panelRef}
      className="nw-menu"
      role="menu"
      aria-label={label}
      style={style}
      onKeyDown={onKeyDown}
      onContextMenu={(e) => e.preventDefault()}
    >
      {entries.map((entry, idx) => {
        if (entry === 'separator') {
          return <div key={`sep-${idx}`} className="nw-menu-separator" role="separator" />;
        }
        itemIndex += 1;
        const index = itemIndex;
        const isCheckbox = entry.checked !== undefined;
        return (
          <button
            key={entry.id}
            ref={(el) => {
              itemRefs.current[index] = el;
            }}
            type="button"
            role={isCheckbox ? 'menuitemcheckbox' : 'menuitem'}
            aria-checked={isCheckbox ? entry.checked : undefined}
            className={`nw-menu-item ${entry.danger ? 'is-danger' : ''}`}
            disabled={entry.disabled}
            tabIndex={index === activeIndex ? 0 : -1}
            onMouseEnter={() => !entry.disabled && setActiveIndex(index)}
            onClick={() => {
              onClose(!isCheckbox);
              entry.onSelect();
            }}
          >
            <span className="nw-menu-icon" aria-hidden="true">
              {isCheckbox ? entry.checked ? <Check size={14} /> : null : entry.icon}
            </span>
            <span className="nw-menu-text">
              <span>{entry.label}</span>
              {entry.hint && <span className="nw-menu-hint">{entry.hint}</span>}
            </span>
          </button>
        );
      })}
    </div>,
    document.body
  );
}

interface MenuButtonProps {
  entries: MenuEntry[];
  /** Accessible name of the menu (and of the trigger when it has no text). */
  label: string;
  align?: 'start' | 'end';
  className?: string;
  title?: string;
  children: ReactNode;
}

/** A button that opens a menu. */
export function MenuButton({ entries, label, align = 'end', className, title, children }: MenuButtonProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const close = useCallback((returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  }, []);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={className}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title={title ?? label}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        {children}
      </button>
      {open && (
        <MenuPanel entries={entries} anchor={triggerRef.current} align={align} label={label} onClose={close} />
      )}
    </>
  );
}
