import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { CSSProperties, KeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import {
  ALargeSmall,
  Bold,
  ChevronDown,
  Ellipsis,
  EyeOff,
  GripHorizontal,
  GripVertical,
  Highlighter,
  Italic,
  Link2,
  Link2Off,
  List,
  ListOrdered,
  ListTodo,
  Plus,
  Redo2,
  Strikethrough,
  Undo2
} from 'lucide-react';
import { useLanguage } from '../i18n/LanguageProvider';
import { BAR_SIDES, fitItems, nearestSide } from '../editor/editBar';
import type { BarSide, EditBarStore } from '../editor/editBar';
import type { InlineFormat } from '../editor/inlineFormat';
import type { LineType } from '../editor/lineFormat';
import { LINE_ICONS, LINE_SHORTCUTS } from '../editor/CodeMirrorEditor';
import { motionOn, slideFrom } from '../styles/motion';
import { FONT_SIZE_RANGE, LINE_HEIGHT_RANGE } from '../types/vault';
import type { EditorSettings, FontChoice } from '../types/vault';
import { MenuPanel } from './ui/Menu';
import type { MenuEntry } from './ui/Menu';
import { Popover } from './ui/Popover';
import { SelectMenu } from './ui/SelectMenu';
import type { SelectOption } from './ui/SelectMenu';

interface EditBarProps {
  store: EditBarStore;
  side: BarSide;
  onSideChange: (side: BarSide) => void;
  onHide: () => void;
  settings: EditorSettings;
  onSettingsChange: (patch: Partial<EditorSettings>) => void;
  fontOptions: Array<SelectOption<FontChoice>>;
  /** The font list is about to show, so fonts can be loaded for their previews. */
  onDisplayOpen: () => void;
}

interface BarItem {
  id: string;
  label: string;
  icon: ReactNode;
  /** Higher stays longer when space runs out. */
  priority: number;
  /** Starts a new group: a thin line before it. */
  group?: boolean;
  /** Extra text beside the icon, on a horizontal bar only. */
  text?: string;
  pressed?: boolean;
  disabled?: boolean;
  /** Opens a menu, or "display" for the text panel. */
  menu?: MenuEntry[] | 'display';
  /** The rows this becomes in the "more" menu; the item itself by default. */
  onSelect?: (button: HTMLElement) => void;
}

const BUTTON = 32;
const TEXT_BUTTON = 124;
const GROUP_LINE = 11;
const TEXT_LINES: LineType[] = ['paragraph', 'h1', 'h2', 'h3', 'quote'];
const LIST_LINES: LineType[] = ['bullet', 'numbered', 'task'];
const LIST_ICONS: Partial<Record<LineType, ReactNode>> = {
  bullet: <List size={16} />,
  numbered: <ListOrdered size={16} />,
  task: <ListTodo size={16} />
};

/** The editing toolbar. It sits on one edge of the writing area and can be dragged to another. */
export function EditBar({
  store,
  side,
  onSideChange,
  onHide,
  settings,
  onSettingsChange,
  fontOptions,
  onDisplayOpen
}: EditBarProps) {
  const { t } = useLanguage();
  const state = useSyncExternalStore(store.subscribe, store.get);
  const barRef = useRef<HTMLDivElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const [space, setSpace] = useState(Infinity);
  const [open, setOpen] = useState<{ id: string; anchor: HTMLElement } | null>(null);
  const [focused, setFocused] = useState('grip');
  const [drag, setDrag] = useState<{ dx: number; dy: number; to: BarSide } | null>(null);
  const draggedRef = useRef(false);
  const vertical = side === 'left' || side === 'right';
  const visible = state !== null;

  // How long the bar can be on its edge.
  useLayoutEffect(() => {
    const canvas = barRef.current?.parentElement;
    if (!canvas) return;
    const measure = () => setSpace((vertical ? canvas.clientHeight : canvas.clientWidth) - 40);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [vertical, visible]);

  // The bar glides from where its handle was to the new edge.
  const gripRect = () => barRef.current?.querySelector('[data-item="grip"]')?.getBoundingClientRect();
  const leftFrom = useRef<DOMRect | undefined>(undefined);
  const moveTo = (next: BarSide) => {
    leftFrom.current = gripRect();
    onSideChange(next);
  };
  useLayoutEffect(() => {
    const old = leftFrom.current;
    leftFrom.current = undefined;
    const bar = barRef.current;
    const grip = gripRect();
    if (!old || !bar || !grip || !motionOn()) return;
    const box = bar.getBoundingClientRect();
    slideFrom(bar, { left: box.left + old.left - grip.left, top: box.top + old.top - grip.top }, 240);
  }, [side]);

  // The open menu belongs to a button that may be gone after a move or a switch of note type.
  useEffect(() => setOpen(null), [side, state?.kind]);

  if (!state) return null;

  const lineEntry = (line: LineType): MenuEntry => ({
    id: line,
    label: t(`line.${line}`),
    hint: LINE_SHORTCUTS[line],
    checked: state.line === line,
    onSelect: () => store.run({ type: 'line', line })
  });
  const format = (id: InlineFormat, label: string, icon: ReactNode, priority: number, group = false): BarItem => ({
    id,
    label,
    icon,
    priority,
    group,
    pressed: state[id],
    onSelect: () => store.run({ type: 'format', format: id })
  });

  const undo: BarItem[] = [
    { id: 'undo', label: t('editBar.undo'), icon: <Undo2 size={16} />, priority: 9, disabled: !state.canUndo, onSelect: () => store.run({ type: 'undo' }) },
    { id: 'redo', label: t('editBar.redo'), icon: <Redo2 size={16} />, priority: 6, disabled: !state.canRedo, onSelect: () => store.run({ type: 'redo' }) }
  ];
  const link: BarItem = {
    id: 'link',
    label: t(state.link === 'unlink' ? 'links.unlink' : 'editBar.link'),
    icon: state.link === 'unlink' ? <Link2Off size={16} /> : <Link2 size={16} />,
    priority: 8,
    disabled: state.link === null,
    onSelect: (button) => {
      const box = button.getBoundingClientRect();
      store.run({ type: 'link', x: box.left, y: box.bottom });
    }
  };
  const display: BarItem = {
    id: 'display',
    label: t('editBar.display'),
    icon: <ALargeSmall size={18} />,
    priority: 7,
    group: true,
    menu: 'display'
  };
  const items: BarItem[] =
    state.kind === 'dialogue'
      ? [...undo, { ...link, group: true }, display]
      : [
          ...undo,
          {
            id: 'line',
            label: t('line.menu', { type: t(`line.${state.line}`) }),
            icon: LINE_ICONS[state.line],
            text: t(`line.${state.line}`),
            priority: 10,
            group: true,
            menu: TEXT_LINES.map(lineEntry)
          },
          format('bold', t('format.bold'), <Bold size={16} />, 9, true),
          format('italic', t('format.italic'), <Italic size={16} />, 9),
          format('strike', t('editBar.strike'), <Strikethrough size={16} />, 4),
          format('highlight', t('format.highlight'), <Highlighter size={16} />, 6),
          {
            id: 'lists',
            label: t('editBar.lists'),
            icon: LIST_ICONS[state.line] ?? <List size={16} />,
            priority: 5,
            group: true,
            pressed: LIST_LINES.includes(state.line),
            menu: LIST_LINES.map(lineEntry)
          },
          link,
          {
            id: 'insert',
            label: t('slash.sectionInsert'),
            icon: <Plus size={16} />,
            priority: 5,
            menu: [
              { id: 'image', label: t('editBar.image'), onSelect: () => imageInputRef.current?.click() },
              { id: 'date', label: t('slash.date'), onSelect: () => store.run({ type: 'date' }) },
              { id: 'time', label: t('slash.time'), onSelect: () => store.run({ type: 'time' }) },
              { id: 'dateTime', label: t('slash.dateTime'), onSelect: () => store.run({ type: 'dateTime' }) },
              { id: 'divider', label: t('slash.divider'), onSelect: () => store.run({ type: 'divider' }) }
            ]
          },
          display
        ];

  // The handle and the "more" button are always there.
  const kept = fitItems(
    items.map((item) => ({
      id: item.id,
      priority: item.priority,
      size: (item.text && !vertical ? TEXT_BUTTON : BUTTON) + (item.group ? GROUP_LINE : 0)
    })),
    space - 2 * BUTTON - GROUP_LINE - 14
  );

  const sideEntries: MenuEntry[] = BAR_SIDES.map((s) => ({
    id: s,
    label: t(`editBar.${s}`),
    checked: s === side,
    onSelect: () => moveTo(s)
  }));
  const overflow = items
    .filter((item) => !kept.has(item.id))
    .flatMap((item): MenuEntry[] => {
      if (Array.isArray(item.menu)) return [...item.menu, 'separator'];
      return [
        {
          id: item.id,
          label: item.label,
          icon: item.icon,
          disabled: item.disabled,
          checked: item.pressed,
          onSelect: () => {
            const more = barRef.current?.querySelector<HTMLElement>('[data-item="more"]');
            if (!more) return;
            if (item.menu === 'display') openPanel('display', more);
            else item.onSelect?.(more);
          }
        }
      ];
    });
  const moreEntries: MenuEntry[] = [
    ...overflow,
    ...(overflow.length && overflow[overflow.length - 1] !== 'separator' ? (['separator'] as MenuEntry[]) : []),
    ...sideEntries,
    'separator',
    { id: 'hide', label: t('editBar.hide'), icon: <EyeOff size={14} />, onSelect: onHide }
  ];

  function openPanel(id: string, anchor: HTMLElement) {
    if (id === 'display') onDisplayOpen();
    setOpen({ id, anchor });
  }
  const toggle = (id: string, anchor: HTMLElement) => (open?.id === id ? setOpen(null) : openPanel(id, anchor));

  const button = (item: BarItem) => (
    <button
      key={item.id}
      type="button"
      data-item={item.id}
      className={item.text && !vertical ? 'has-text' : undefined}
      title={item.label}
      aria-label={item.label}
      aria-pressed={item.menu ? undefined : item.pressed}
      aria-disabled={item.disabled || undefined}
      aria-haspopup={item.menu ? (item.menu === 'display' ? 'dialog' : 'menu') : undefined}
      aria-expanded={item.menu ? open?.id === item.id : undefined}
      data-active={item.pressed || undefined}
      tabIndex={focused === item.id ? 0 : -1}
      onFocus={() => setFocused(item.id)}
      onClick={(e) => {
        if (item.disabled) return;
        if (item.menu) toggle(item.id, e.currentTarget);
        else item.onSelect?.(e.currentTarget);
      }}
    >
      {item.icon}
      {item.text && !vertical && (
        <>
          <span>{item.text}</span>
          <ChevronDown size={12} aria-hidden="true" />
        </>
      )}
    </button>
  );

  const onKeyDown = (e: KeyboardEvent) => {
    const buttons = Array.from(barRef.current?.querySelectorAll('button') ?? []);
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (step) buttons[(at + step + buttons.length) % buttons.length]?.focus();
    else if (e.key === 'Home') buttons[0]?.focus();
    else if (e.key === 'End') buttons[buttons.length - 1]?.focus();
    else if (e.key === 'Escape') store.run({ type: 'focus' });
    else return;
    e.preventDefault();
  };

  const startDrag = (e: ReactPointerEvent<HTMLButtonElement>) => {
    draggedRef.current = false;
    const canvas = barRef.current?.parentElement?.getBoundingClientRect();
    if (e.button !== 0 || !canvas) return;
    const handle = e.currentTarget;
    const { pointerId, clientX, clientY } = e;
    let to = side;
    handle.setPointerCapture(pointerId);
    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - clientX;
      const dy = ev.clientY - clientY;
      // A small wobble is still a click, which opens the list of positions.
      if (!draggedRef.current && Math.hypot(dx, dy) < 5) return;
      draggedRef.current = true;
      to = nearestSide(ev.clientX - canvas.left, ev.clientY - canvas.top, canvas.width, canvas.height);
      setOpen(null);
      setDrag({ dx, dy, to });
    };
    const finish = (drop: boolean) => {
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
      handle.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('keydown', onEscape, true);
      if (drop && draggedRef.current && to !== side) moveTo(to);
      else if (draggedRef.current && motionOn() && barRef.current) {
        // Not moved: glide back.
        const bar = barRef.current;
        const from = bar.getBoundingClientRect();
        requestAnimationFrame(() => slideFrom(bar, from));
      }
      setDrag(null);
    };
    const onUp = () => finish(true);
    const onCancel = () => finish(false);
    const onEscape = (ev: globalThis.KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      ev.preventDefault();
      ev.stopPropagation();
      finish(false);
    };
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
    handle.addEventListener('pointercancel', onCancel);
    window.addEventListener('keydown', onEscape, true);
  };

  const GripIcon = vertical ? GripHorizontal : GripVertical;
  const menuSide = side === 'left' ? 'right' : side === 'right' ? 'left' : undefined;
  const openMenu =
    open?.id === 'grip' ? sideEntries : open?.id === 'more' ? moreEntries : items.find((i) => i.id === open?.id)?.menu;
  const dragStyle: CSSProperties | undefined = drag ? { transform: `translate(${drag.dx}px, ${drag.dy}px)` } : undefined;

  return (
    <>
      <div
        ref={barRef}
        className={`nw-edit-bar is-${side} ${drag ? 'is-dragging' : ''}`}
        role="toolbar"
        aria-label={t('editBar.label')}
        aria-orientation={vertical ? 'vertical' : 'horizontal'}
        style={dragStyle}
        // The cursor and selection stay in the text.
        onMouseDown={(e) => e.preventDefault()}
        onKeyDown={onKeyDown}
      >
        <button
          type="button"
          data-item="grip"
          className="nw-edit-bar-grip"
          title={t('editBar.move')}
          aria-label={t('editBar.move')}
          aria-haspopup="menu"
          aria-expanded={open?.id === 'grip'}
          tabIndex={focused === 'grip' ? 0 : -1}
          onFocus={() => setFocused('grip')}
          onPointerDown={startDrag}
          onClick={(e) => {
            if (!draggedRef.current) toggle('grip', e.currentTarget);
            draggedRef.current = false;
          }}
        >
          <GripIcon size={16} />
        </button>
        {items
          .filter((item) => kept.has(item.id))
          .flatMap((item) => [
            ...(item.group ? [<span key={`${item.id}-line`} className="nw-edit-bar-line" aria-hidden="true" />] : []),
            button(item)
          ])}
        <span className="nw-edit-bar-line" aria-hidden="true" />
        {button({ id: 'more', label: t('editBar.more'), icon: <Ellipsis size={16} />, priority: 0, menu: moreEntries })}
      </div>

      {drag &&
        BAR_SIDES.map((s) => (
          <div key={s} className={`nw-edit-bar-zone is-${s} ${drag.to === s ? 'is-target' : ''}`} aria-hidden="true" />
        ))}

      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (files.length) store.run({ type: 'images', files });
        }}
      />

      {open && Array.isArray(openMenu) && (
        <MenuPanel
          key={open.id}
          label={open.id === 'grip' ? t('editBar.move') : (items.find((i) => i.id === open.id)?.label ?? t('editBar.more'))}
          entries={openMenu}
          anchor={open.anchor}
          beside={menuSide}
          onClose={(returnFocus) => {
            setOpen(null);
            if (returnFocus) store.run({ type: 'focus' });
          }}
        />
      )}
      {open?.id === 'display' && (
        <Popover
          anchor={open.anchor}
          label={t('editBar.display')}
          className="nw-edit-bar-display"
          beside={menuSide}
          onClose={() => setOpen(null)}
        >
          <div className="nw-setting-row">
            <span className="nw-setting-label">{t('settings.editorFont')}</span>
            <SelectMenu
              value={settings.editorFont}
              options={fontOptions}
              label={t('settings.editorFont')}
              onChange={(editorFont) => onSettingsChange({ editorFont })}
            />
          </div>
          <div className="nw-setting-row is-range">
            <label htmlFor="edit-bar-font-size">
              {t('settings.fontSize')} <strong>{settings.fontSize}px</strong>
            </label>
            <input
              type="range"
              id="edit-bar-font-size"
              min={FONT_SIZE_RANGE.min}
              max={FONT_SIZE_RANGE.max}
              value={settings.fontSize}
              onChange={(e) => onSettingsChange({ fontSize: Number(e.target.value) })}
            />
          </div>
          <LineHeightRow id="edit-bar-line-height" value={settings.lineHeight} onChange={(lineHeight) => onSettingsChange({ lineHeight })} />
        </Popover>
      )}
    </>
  );
}

/** Line spacing slider, shared by the toolbar and Settings. */
export function LineHeightRow({ id, value, onChange }: { id: string; value: number; onChange: (value: number) => void }) {
  const { t, locale } = useLanguage();
  return (
    <div className="nw-setting-row is-range">
      <label htmlFor={id}>
        {t('settings.lineHeight')} <strong>{value.toLocaleString(locale === 'vi' ? 'vi-VN' : 'en-GB')}</strong>
      </label>
      <input
        type="range"
        id={id}
        min={LINE_HEIGHT_RANGE.min}
        max={LINE_HEIGHT_RANGE.max}
        step={LINE_HEIGHT_RANGE.step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </div>
  );
}
