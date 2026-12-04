/**
 * A small accessible tooltip: a button that explains itself.
 *
 * - Shows on mouse hover and on keyboard focus; hides on leave, blur and Escape.
 * - On touch, a tap toggles it (a tap elsewhere, or a scroll, closes it): hover does not exist there.
 * - The bubble is linked to the button with aria-describedby (it is always in the page, hidden while closed, so
 *   screen readers read the explanation with the button even when it is not showing).
 * - The bubble is portaled and positioned with `position: fixed`, above the button when there is room and below it
 *   otherwise, and clamped inside the viewport, so it is never cut off on a phone. Its arrow follows the button.
 *
 * Use it for short plain-language explanations of something already labelled. Never put the only copy of something
 * important in a tooltip; it is a "why", not a "what".
 */
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

const MARGIN = 8; // px kept clear of the viewport edges
const GAP = 8; // px between the button and the bubble

export interface TooltipProps {
  /** The explanation. Plain text or short inline content. */
  tip: ReactNode;
  /** What the button shows. */
  children: ReactNode;
  className?: string;
  /** An accessible name for the button when its content alone is not one (e.g. an icon). */
  label?: string;
  testId?: string;
  /** Extra attributes for the trigger, e.g. data-* used by tests. */
  data?: Record<`data-${string}`, string | number | undefined>;
}

export function Tooltip({ tip, children, className = '', label, testId, data }: TooltipProps) {
  const id = useId();
  const btn = useRef<HTMLButtonElement>(null);
  const bubble = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  /** Opened by a tap: stays until another tap, so hover/blur events that touch browsers fake don't close it. */
  const [pinned, setPinned] = useState(false);
  const lastPointer = useRef<string>('mouse');
  const [pos, setPos] = useState<{ left: number; top: number; arrow: number; below: boolean } | null>(null);

  const close = useCallback(() => { setOpen(false); setPinned(false); }, []);

  const place = useCallback(() => {
    const b = btn.current;
    const t = bubble.current;
    if (!b || !t) return;
    const r = b.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    const w = t.offsetWidth;
    const h = t.offsetHeight;
    const centre = r.left + r.width / 2;
    const left = Math.max(MARGIN, Math.min(centre - w / 2, vw - w - MARGIN));
    const roomAbove = r.top - GAP - MARGIN;
    const below = roomAbove < h && vh - r.bottom - GAP - MARGIN > roomAbove;
    const top = below ? Math.min(r.bottom + GAP, vh - h - MARGIN) : Math.max(MARGIN, r.top - GAP - h);
    setPos({ left, top, below, arrow: Math.max(12, Math.min(centre - left, w - 12)) });
  }, []);

  useLayoutEffect(() => { if (open) place(); else setPos(null); }, [open, place, tip]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    const onDown = (e: PointerEvent) => { if (!btn.current?.contains(e.target as Node) && !bubble.current?.contains(e.target as Node)) close(); };
    // A finger scroll moves the page under a pinned tip: close it rather than leave it floating.
    const onScroll = () => (pinned ? close() : place());
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', place);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', place);
    };
  }, [open, pinned, close, place]);

  return (
    <>
      <button
        type="button"
        ref={btn}
        className={`tip-trigger ${className}`.trim()}
        aria-describedby={id}
        aria-label={label}
        aria-expanded={pinned ? true : undefined}
        data-testid={testId}
        {...data}
        onPointerDown={(e) => { lastPointer.current = e.pointerType; }}
        onPointerEnter={(e) => { if (e.pointerType === 'mouse') setOpen(true); }}
        onPointerLeave={(e) => { if (e.pointerType === 'mouse' && !pinned) setOpen(false); }}
        onFocus={() => { if (lastPointer.current !== 'touch') setOpen(true); }}
        onBlur={() => { if (!pinned) setOpen(false); }}
        onClick={() => {
          if (lastPointer.current === 'touch' || lastPointer.current === 'pen') {
            if (pinned) close(); else { setPinned(true); setOpen(true); }
          } else {
            setOpen(true);
          }
          lastPointer.current = 'mouse'; // a later keyboard focus is not a tap
        }}
      >
        {children}
      </button>
      {createPortal(
        <div
          id={id}
          ref={bubble}
          role="tooltip"
          className={`tip${pos?.below ? ' tip-below' : ''}`}
          hidden={!open}
          data-testid={testId ? `${testId}-tip` : undefined}
          style={pos ? { left: pos.left, top: pos.top, ['--tip-arrow' as string]: `${pos.arrow}px` } : { left: 0, top: 0, visibility: 'hidden' }}
          onPointerEnter={(e) => { if (e.pointerType === 'mouse') setOpen(true); }}
          onPointerLeave={(e) => { if (e.pointerType === 'mouse' && !pinned && document.activeElement !== btn.current) setOpen(false); }}
        >
          {tip}
        </div>,
        document.body,
      )}
    </>
  );
}
