import type { InlineFormat } from './inlineFormat';
import type { LineType } from './lineFormat';

/** The edge of the writing area the toolbar sits on. */
export type BarSide = 'top' | 'right' | 'bottom' | 'left';
export const BAR_SIDES: BarSide[] = ['top', 'bottom', 'left', 'right'];

export type BarPane = 'main' | 'split';

/** What the toolbar shows about the place being edited. */
export interface BarState {
  /** Dialogue lines hold plain text and links only, so they have fewer buttons. */
  kind: 'note' | 'dialogue';
  canUndo: boolean;
  canRedo: boolean;
  line: LineType;
  bold: boolean;
  italic: boolean;
  highlight: boolean;
  strike: boolean;
  /** What the link button does; null when the selection cannot be a link. */
  link: 'link' | 'unlink' | null;
}

export type BarCommand =
  | { type: 'undo' | 'redo' | 'focus' | 'divider' | 'date' | 'time' | 'dateTime' }
  | { type: 'format'; format: InlineFormat }
  | { type: 'line'; line: LineType }
  /** `x`, `y`: where to open the list of notes to link to. */
  | { type: 'link'; x: number; y: number }
  | { type: 'images'; files: File[] };

/** How one editor talks to the toolbar. */
export interface BarPort {
  publish: (state: BarState | null) => void;
  handle: (run: (command: BarCommand) => void) => void;
}

/**
 * Connects the one toolbar to whichever editor was used last. Kept outside React state so
 * moving the cursor redraws the toolbar, not the whole app.
 */
export class EditBarStore {
  private states: Record<BarPane, BarState | null> = { main: null, split: null };
  private runs: Partial<Record<BarPane, (command: BarCommand) => void>> = {};
  private active: BarPane = 'main';
  private listeners = new Set<() => void>();

  readonly ports: Record<BarPane, BarPort> = { main: this.port('main'), split: this.port('split') };

  private port(pane: BarPane): BarPort {
    return {
      publish: (state) => {
        const before = this.states[pane];
        if (before === state) return;
        const same =
          before && state && (Object.keys(state) as Array<keyof BarState>).every((key) => before[key] === state[key]);
        if (same) return;
        this.states[pane] = state;
        this.emit();
      },
      handle: (run) => {
        this.runs[pane] = run;
      }
    };
  }

  private pane(): BarPane {
    return this.states[this.active] ? this.active : 'main';
  }

  private emit() {
    this.listeners.forEach((listener) => listener());
  }

  activate(pane: BarPane) {
    if (this.active === pane) return;
    this.active = pane;
    this.emit();
  }

  run(command: BarCommand) {
    this.runs[this.pane()]?.(command);
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  get = (): BarState | null => this.states[this.pane()];
}

/** The edge nearest to a point in a box of the given size. */
export function nearestSide(x: number, y: number, width: number, height: number): BarSide {
  const distance: Record<BarSide, number> = {
    top: y / height,
    bottom: 1 - y / height,
    left: x / width,
    right: 1 - x / width
  };
  return BAR_SIDES.reduce((best, side) => (distance[side] < distance[best] ? side : best));
}

/** Ids of the items that fit, dropping the least important first. */
export function fitItems(items: Array<{ id: string; size: number; priority: number }>, available: number): Set<string> {
  const kept = [...items].sort((a, b) => b.priority - a.priority);
  let total = kept.reduce((sum, item) => sum + item.size, 0);
  while (kept.length > 0 && total > available) total -= kept.pop()!.size;
  return new Set(kept.map((item) => item.id));
}
