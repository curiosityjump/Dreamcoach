import { createContext, useCallback, useContext, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { IconCheck, IconInfo, IconLock, IconX } from './icons';

type Kind = 'success' | 'error' | 'info' | 'private';
export interface ToastOptions {
  /** One button inside the toast: "Undo", "Show". The toast closes when it is used, and stays up longer (7s). */
  action?: { label: string; onClick: () => void };
  /** How long it stays, in ms. Default 3.2s (5s for errors, 7s with an action). */
  duration?: number;
}
interface Toast { id: number; kind: Kind; message: string; action?: ToastOptions['action']; at: number }
interface ToastApi {
  toast: (message: string, kind?: Kind, options?: ToastOptions) => number;
  dismiss: (id: number) => void;
  /** Drops toasts that have already been up a moment: the shell calls this when the page changes. */
  clearStale: (olderThanMs?: number) => void;
}

const Ctx = createContext<ToastApi>({ toast: () => 0, dismiss: () => {}, clearStale: () => {} });

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const idRef = useRef(0);
  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const toast = useCallback((message: string, kind: Kind = 'success', options?: ToastOptions) => {
    const id = ++idRef.current;
    setToasts((t) => [...t.slice(-2), { id, kind, message, action: options?.action, at: Date.now() }]);
    window.setTimeout(() => dismiss(id), options?.duration ?? (options?.action ? 7000 : kind === 'error' ? 5000 : 3200));
    return id;
  }, [dismiss]);
  // A toast raised just before a redirect ("Saved", then on to Home) is the confirmation for that step and stays;
  // anything older belongs to the page being left. Errors and toasts with an action are kept until they time out.
  const clearStale = useCallback((olderThanMs = 1200) => {
    const now = Date.now();
    setToasts((t) => (t.some((x) => now - x.at > olderThanMs && !x.action && x.kind !== 'error') ? t.filter((x) => now - x.at <= olderThanMs || x.action || x.kind === 'error') : t));
  }, []);
  const api = useMemo(() => ({ toast, dismiss, clearStale }), [toast, dismiss, clearStale]);
  return (
    <Ctx.Provider value={api}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => <ToastItem key={t.id} toast={t} onDismiss={() => dismiss(t.id)} />)}
      </div>
    </Ctx.Provider>
  );
}

function ToastItem({ toast: t, onDismiss }: { toast: Toast; onDismiss: () => void }) {
  // A sideways swipe, or the close button, clears it early.
  const startX = useRef<number | null>(null);
  const onPointerDown = (e: PointerEvent) => { startX.current = e.clientX; };
  const onPointerUp = (e: PointerEvent) => {
    if (startX.current != null && Math.abs(e.clientX - startX.current) > 40) onDismiss();
    startX.current = null;
  };
  return (
    <div className={`toast toast-${t.kind}`} onPointerDown={onPointerDown} onPointerUp={onPointerUp} onPointerCancel={() => { startX.current = null; }}>
      {t.kind === 'success' && <IconCheck />}
      {t.kind === 'error' && <IconX />}
      {t.kind === 'info' && <IconInfo />}
      {t.kind === 'private' && <IconLock />}
      <span className="toast-text">{t.message}</span>
      {t.action && <button type="button" className="toast-action" onClick={() => { onDismiss(); t.action!.onClick(); }}>{t.action.label}</button>}
      <button type="button" className="toast-close" aria-label="Dismiss message" onClick={onDismiss}><IconX /></button>
    </div>
  );
}

export const useToast = () => useContext(Ctx);
