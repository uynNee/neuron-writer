import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import { motionOn } from '../../styles/motion';

// ---- Confirm dialog -------------------------------------------------------------------

export interface ConfirmRequest {
  title: string;
  body?: ReactNode;
  confirmLabel: string;
  cancelLabel: string;
  /** Optional third choice between Cancel and Confirm (e.g. "Create a new note anyway"). */
  secondaryLabel?: string;
  /** Styles the confirm button as destructive and focuses Cancel first. */
  danger?: boolean;
}

export type ConfirmChoice = 'confirm' | 'secondary' | 'cancel';

interface PendingConfirm extends ConfirmRequest {
  resolve: (choice: ConfirmChoice) => void;
}

/**
 * In-app confirmation that matches the theme (instead of the Windows message box).
 * `confirm()` resolves to true only for the confirm button; `choose()` also reports the
 * secondary choice.
 */
export function useConfirm() {
  const [pending, setPending] = useState<PendingConfirm | null>(null);

  const choose = useCallback(
    (request: ConfirmRequest) =>
      new Promise<ConfirmChoice>((resolve) => {
        setPending({ ...request, resolve });
      }),
    []
  );

  const confirm = useCallback(
    async (request: ConfirmRequest) => (await choose(request)) === 'confirm',
    [choose]
  );

  const finish = (choice: ConfirmChoice) => {
    pending?.resolve(choice);
    setPending(null);
  };

  const dialog = pending ? <ConfirmDialog request={pending} onFinish={finish} /> : null;
  return { confirm, choose, dialog };
}

function ConfirmDialog({
  request,
  onFinish
}: {
  request: ConfirmRequest;
  onFinish: (choice: ConfirmChoice) => void;
}) {
  const confirmRef = useRef<HTMLButtonElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const secondaryRef = useRef<HTMLButtonElement | null>(null);
  const returnFocusRef = useRef<Element | null>(document.activeElement);

  useEffect(() => {
    (request.danger ? cancelRef : confirmRef).current?.focus();
    const previous = returnFocusRef.current;
    return () => {
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, [request.danger]);

  return (
    <div className="nw-modal-backdrop is-centered" onClick={() => onFinish('cancel')}>
      <div
        className="nw-modal nw-confirm"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="nw-confirm-title"
        aria-describedby={request.body ? 'nw-confirm-body' : undefined}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            onFinish('cancel');
          } else if (e.key === 'Tab') {
            // Keep focus inside the dialog's buttons.
            const order = [cancelRef.current, secondaryRef.current, confirmRef.current].filter(Boolean);
            const index = order.indexOf(document.activeElement as HTMLButtonElement);
            e.preventDefault();
            order[(index + (e.shiftKey ? -1 : 1) + order.length) % order.length]?.focus();
          }
        }}
      >
        <h2 id="nw-confirm-title">{request.title}</h2>
        {request.body && (
          <div id="nw-confirm-body" className="nw-confirm-body">
            {request.body}
          </div>
        )}
        <div className="nw-confirm-actions">
          <button ref={cancelRef} type="button" className="nw-btn-ghost" onClick={() => onFinish('cancel')}>
            {request.cancelLabel}
          </button>
          {request.secondaryLabel && (
            <button ref={secondaryRef} type="button" className="nw-btn-ghost" onClick={() => onFinish('secondary')}>
              {request.secondaryLabel}
            </button>
          )}
          <button
            ref={confirmRef}
            type="button"
            className={request.danger ? 'nw-btn-danger' : 'nw-btn-primary'}
            onClick={() => onFinish('confirm')}
          >
            {request.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---- Toasts ---------------------------------------------------------------------------

export interface ToastRequest {
  message: string;
  tone?: 'info' | 'error';
  actionLabel?: string;
  onAction?: () => void;
  /** Milliseconds before it hides itself; toasts with an action stay a little longer. */
  duration?: number;
  /** A new toast with the same key replaces the old one instead of stacking. */
  key?: string;
}

interface ToastItem extends ToastRequest {
  id: number;
  /** Fading out; removed when that is done. */
  leaving?: boolean;
}

let nextToastId = 1;

/** Short, non-blocking messages at the bottom of the window, optionally with one action. */
export function useToasts(closeLabel: string) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const dismiss = useCallback((id: number) => {
    const timer = timers.current.get(id);
    if (timer) clearTimeout(timer);
    timers.current.delete(id);
    const remove = () => {
      timers.current.delete(id);
      setToasts((list) => list.filter((t) => t.id !== id));
    };
    if (!motionOn()) {
      remove();
      return;
    }
    setToasts((list) => list.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
    timers.current.set(id, setTimeout(remove, 150));
  }, []);

  const pushToast = useCallback(
    (request: ToastRequest) => {
      const id = nextToastId++;
      setToasts((list) => {
        const kept = request.key ? list.filter((t) => t.key !== request.key) : list;
        for (const old of list) {
          if (request.key && old.key === request.key) {
            const timer = timers.current.get(old.id);
            if (timer) clearTimeout(timer);
            timers.current.delete(old.id);
          }
        }
        return [...kept.slice(-2), { ...request, id }];
      });
      const duration = request.duration ?? (request.onAction ? 8000 : 5000);
      timers.current.set(
        id,
        setTimeout(() => dismiss(id), duration)
      );
      return id;
    },
    [dismiss]
  );

  useEffect(() => {
    const all = timers.current;
    return () => all.forEach((timer) => clearTimeout(timer));
  }, []);

  const host = (
    <div className="nw-toast-host" role="status" aria-live="polite">
      {toasts.map((toast) => (
        <div key={toast.id} className={`nw-toast ${toast.tone === 'error' ? 'is-error' : ''} ${toast.leaving ? 'is-leaving' : ''}`}>
          <span className="nw-toast-message">{toast.message}</span>
          {toast.actionLabel && toast.onAction && (
            <button
              type="button"
              className="nw-toast-action"
              onClick={() => {
                toast.onAction?.();
                dismiss(toast.id);
              }}
            >
              {toast.actionLabel}
            </button>
          )}
          <button
            type="button"
            className="nw-toast-close"
            aria-label={closeLabel}
            title={closeLabel}
            onClick={() => dismiss(toast.id)}
          >
            <X size={13} />
          </button>
        </div>
      ))}
    </div>
  );

  return { pushToast, toastHost: host };
}
