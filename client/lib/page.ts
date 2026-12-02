/**
 * Small page-level helpers shared by every feature: the browser tab title, screen-reader announcements,
 * and the "there is more this way" cue on sideways-scrolling strips and tables.
 */
import { useEffect, type RefObject } from 'react';

export const APP_NAME = 'Dream Coach';

let explicitTitle: string | null = null;
export const currentExplicitTitle = () => explicitTitle;
export const formatTitle = (page: string | null | undefined) => (page ? `${page} · ${APP_NAME}` : APP_NAME);

/**
 * The tab title is normally taken from the page's <h1> by the shell (see RouteEffects). Call this only when the
 * title should say something else (a page with no h1, or a longer name than the heading shows).
 */
export function usePageTitle(title: string | null | undefined) {
  useEffect(() => {
    if (!title) return;
    explicitTitle = title;
    document.title = formatTitle(title);
    return () => { if (explicitTitle === title) explicitTitle = null; };
  }, [title]);
}

/**
 * Say something to screen-reader users without moving focus ("3 results", "Grace joined the room").
 * Polite by default; `assertive` interrupts and is for things that cannot wait.
 */
export function announce(message: string, assertive = false) {
  const el = document.getElementById(assertive ? 'dc-live-assertive' : 'dc-live-polite');
  if (!el) return;
  // Emptying first makes the same sentence read again when it repeats.
  el.textContent = '';
  window.setTimeout(() => { el.textContent = message; }, 60);
}

/** Marks which sides of a sideways scroller still hide content: data-more="left", "right", "left right" or "". */
export function markScrollCue(el: HTMLElement) {
  const max = el.scrollWidth - el.clientWidth;
  const next = max <= 1 ? '' : [el.scrollLeft > 4 ? 'left' : '', el.scrollLeft < max - 4 ? 'right' : ''].join(' ').trim();
  if (el.dataset.more !== next) el.dataset.more = next;
  // A scrolling table keeps its first column pinned only when that column leaves room for the rest (under 45%).
  if (el.classList.contains('table-wrap')) {
    const first = el.querySelector<HTMLElement>('tr > :first-child');
    const pin = max > 1 && first && first.offsetWidth <= el.clientWidth * 0.45 ? '1' : '';
    if ((el.dataset.pin ?? '') !== pin) el.dataset.pin = pin;
  }
}

/** Elements the shell keeps marked automatically. Anything else: add class "scroll-cue" (or use <ScrollX>). */
export const SCROLL_CUE_SELECTOR = '.tabs, .table-wrap, .scroll-cue';

/**
 * For a sideways strip the shell does not already watch: keeps data-more up to date, and (optionally) brings
 * the current item into view whenever `key` changes.
 */
export function useScrollCue(ref: RefObject<HTMLElement | null>, key?: string, currentSelector?: string) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const mark = () => markScrollCue(el);
    const cur = currentSelector ? el.querySelector<HTMLElement>(currentSelector) : null;
    if (cur && el.scrollWidth > el.clientWidth) {
      const a = cur.getBoundingClientRect(); const b = el.getBoundingClientRect();
      el.scrollTo({ left: el.scrollLeft + a.left - b.left - (el.clientWidth - a.width) / 2 });
    }
    mark();
    el.addEventListener('scroll', mark, { passive: true });
    window.addEventListener('resize', mark);
    return () => { el.removeEventListener('scroll', mark); window.removeEventListener('resize', mark); };
  }, [ref, key, currentSelector]);
}

/** True on phones and tablets (finger input): used to avoid raising the keyboard uninvited. */
export const isTouch = () => typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
