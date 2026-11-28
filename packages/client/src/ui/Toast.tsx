import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

export interface ToastItem {
  id: number;
  text: ReactNode;
  kind: 'info' | 'error' | 'gold';
}

export type Toast = Omit<ToastItem, 'id'>;

const MAX_TOASTS = 4;
/** PO 2026-11-28: at least 5 s on screen so a toast can be read; 6 s gives some slack. */
export const TOAST_MS = 6000;
/** Toasts waiting for a free slot; past this the oldest waiting one is dropped (stale news). */
const MAX_WAITING = 2;

/**
 * Toast state. At most 4 are visible; each stays its full 6 s (a burst never pushes a toast out
 * early): extra toasts wait and appear as soon as a visible one expires.
 */
export function useToasts(): [ToastItem[], (t: Toast) => void] {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextId = useRef(1);
  const timers = useRef<number[]>([]);
  const visible = useRef(0);
  const waiting = useRef<ToastItem[]>([]);

  const show = useCallback((item: ToastItem) => {
    visible.current += 1;
    setToasts((list) => [...list, item]);
    const timer = window.setTimeout(() => {
      visible.current -= 1;
      setToasts((list) => list.filter((x) => x.id !== item.id));
      const next = waiting.current.shift();
      if (next) show(next);
    }, TOAST_MS);
    timers.current.push(timer);
  }, []);

  const push = useCallback(
    (t: Toast) => {
      const item = { ...t, id: nextId.current++ };
      if (visible.current < MAX_TOASTS) show(item);
      else {
        waiting.current.push(item);
        if (waiting.current.length > MAX_WAITING) waiting.current.shift();
      }
    },
    [show],
  );

  useEffect(
    () => () => {
      timers.current.forEach((x) => window.clearTimeout(x));
    },
    [],
  );

  return [toasts, push];
}

/** Stacked toasts; aria-live so screen readers hear new events. */
export function ToastStack({ toasts }: { toasts: ToastItem[] }) {
  return (
    <div className="toast-stack" aria-live="polite" role="status">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.kind}`}>
          {t.text}
        </div>
      ))}
    </div>
  );
}
