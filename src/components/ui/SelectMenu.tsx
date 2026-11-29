import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import { useFloatingPosition } from './Menu';

export interface SelectOption<V extends string> {
  value: V;
  label: string;
  /** Optional style for the option text, e.g. to preview a font. */
  style?: CSSProperties;
}

interface SelectMenuProps<V extends string> {
  value: V;
  options: Array<SelectOption<V>>;
  onChange: (value: V) => void;
  /** Accessible name of the control. */
  label: string;
  className?: string;
  /** Content of the closed control; defaults to the selected option's label. */
  renderValue?: (option: SelectOption<V> | undefined) => ReactNode;
  onOpen?: () => void;
  onClose?: () => void;
  id?: string;
}

/**
 * A themed single-value picker (button + listbox) that replaces the native <select>,
 * with arrow keys, Home/End, type-to-find, Enter and Escape.
 */
export function SelectMenu<V extends string>({
  value,
  options,
  onChange,
  label,
  className = '',
  renderValue,
  onOpen,
  onClose,
  id
}: SelectMenuProps<V>) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const selected = options.find((o) => o.value === value);

  const close = useCallback(
    (returnFocus: boolean) => {
      setOpen(false);
      onClose?.();
      if (returnFocus) triggerRef.current?.focus();
    },
    [onClose]
  );

  const openList = () => {
    setOpen(true);
    onOpen?.();
  };

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        className={`nw-select ${className}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={label}
        title={label}
        onClick={() => (open ? close(false) : openList())}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            openList();
          }
        }}
      >
        <span className="nw-select-value" style={selected?.style}>
          {renderValue ? renderValue(selected) : selected?.label}
        </span>
        <ChevronDown size={13} aria-hidden="true" />
      </button>
      {open && (
        <SelectList
          anchor={triggerRef.current}
          options={options}
          value={value}
          label={label}
          onPick={(v) => {
            onChange(v);
            close(true);
          }}
          onClose={close}
        />
      )}
    </>
  );
}

interface SelectListProps<V extends string> {
  anchor: HTMLElement | null;
  options: Array<SelectOption<V>>;
  value: V;
  label: string;
  onPick: (value: V) => void;
  onClose: (returnFocus: boolean) => void;
}

function SelectList<V extends string>({ anchor, options, value, label, onPick, onClose }: SelectListProps<V>) {
  const { panelRef, style, ready } = useFloatingPosition(anchor, true, 'start');
  const [active, setActive] = useState(() => Math.max(0, options.findIndex((o) => o.value === value)));
  const listRef = useRef<HTMLDivElement | null>(null);
  const typed = useRef({ text: '', at: 0 });

  useEffect(() => {
    if (ready) listRef.current?.focus();
  }, [ready]);

  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (anchor?.contains(target)) return;
      if (!panelRef.current?.contains(target)) onClose(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [anchor, onClose, panelRef]);

  const onKeyDown = (event: ReactKeyboardEvent) => {
    const last = options.length - 1;
    if (event.key === 'ArrowDown') setActive((i) => Math.min(last, i + 1));
    else if (event.key === 'ArrowUp') setActive((i) => Math.max(0, i - 1));
    else if (event.key === 'Home') setActive(0);
    else if (event.key === 'End') setActive(last);
    else if (event.key === 'Enter' || event.key === ' ') {
      if (options[active]) onPick(options[active].value);
    } else if (event.key === 'Escape') onClose(true);
    else if (event.key === 'Tab') onClose(false);
    else if (event.key.length === 1) {
      // Type-to-find: jump to the first option starting with what was typed.
      const now = Date.now();
      typed.current.text = now - typed.current.at > 700 ? event.key : typed.current.text + event.key;
      typed.current.at = now;
      const query = typed.current.text.toLocaleLowerCase();
      const found = options.findIndex((o) => o.label.toLocaleLowerCase().startsWith(query));
      if (found >= 0) setActive(found);
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };

  const optionId = (index: number) => `nw-select-option-${index}`;

  return createPortal(
    <div ref={panelRef} className="nw-menu nw-select-list" style={style}>
      <div
        ref={listRef}
        role="listbox"
        aria-label={label}
        tabIndex={-1}
        aria-activedescendant={optionId(active)}
        onKeyDown={onKeyDown}
      >
        {options.map((option, index) => (
          <div
            key={option.value}
            id={optionId(index)}
            data-index={index}
            role="option"
            aria-selected={option.value === value}
            className={`nw-menu-item ${index === active ? 'is-active' : ''}`}
            onMouseEnter={() => setActive(index)}
            onClick={() => onPick(option.value)}
          >
            <span className="nw-menu-icon" aria-hidden="true">
              {option.value === value ? <Check size={14} /> : null}
            </span>
            <span className="nw-menu-text" style={option.style}>
              {option.label}
            </span>
          </div>
        ))}
      </div>
    </div>,
    document.body
  );
}
