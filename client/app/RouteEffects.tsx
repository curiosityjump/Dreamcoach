/**
 * What should happen every time the page changes, in one place (it sits at the root of the router):
 *  - a new page opens at its top; Back/Forward return to where you were;
 *  - the browser tab is named after the page's h1 ("Check in · Dream Coach");
 *  - focus moves to that h1, so screen readers announce the page and Tab starts from its top;
 *  - toasts from the page being left are cleared;
 *  - sideways scrollers (.tabs, .table-wrap, .scroll-cue) are marked with which side hides more.
 * It also holds the two live regions that `announce()` (lib/page) speaks through.
 */
import { useEffect, useLayoutEffect, useRef } from 'react';
import { Outlet, useLocation, useNavigationType } from 'react-router';
import { useToast } from '@/components/toast';
import { DreamEditorProvider } from '@/features/dreams/DreamEditor';
import { SCROLL_CUE_SELECTOR, currentExplicitTitle, formatTitle, markScrollCue } from '@/lib/page';

/** Tabs of one staff dreamer page: switching between them keeps the scroll position (the tab bar stays put). */
const tabset = (path: string) => /^\/dreamers\/(\d+)(?:\/(?!session(?:\/|$))[^/]+)?\/?$/.exec(path)?.[1] ?? null;

/** navigate(to, { state: { keepScroll: true } }) (or <Link state=…>) opens a page without the scroll and focus reset. */
const keeps = (state: unknown) => !!(state as { keepScroll?: boolean } | null)?.keepScroll;

const positions = new Map<string, number>();

export function RouteEffects() {
  const loc = useLocation();
  const type = useNavigationType();
  const { clearStale } = useToast();
  const prev = useRef(loc);
  const first = useRef(true);

  // Remember how far each history entry was scrolled, for Back and Forward.
  useEffect(() => {
    try { window.history.scrollRestoration = 'manual'; } catch { /* older browsers restore by themselves */ }
    const save = () => { positions.set(prev.current.key, window.scrollY); };
    window.addEventListener('scroll', save, { passive: true });
    return () => window.removeEventListener('scroll', save);
  }, []);

  useLayoutEffect(() => {
    const from = prev.current;
    prev.current = loc;
    if (from === loc || from.pathname === loc.pathname) return;
    clearStale();
    if (type === 'POP') {
      // Back or Forward: return to the remembered place, waiting briefly for the page's data to give it its height.
      const y = positions.get(loc.key) ?? 0;
      const started = Date.now();
      let frame = 0;
      const stop = () => { cancelAnimationFrame(frame); window.removeEventListener('wheel', stop); window.removeEventListener('touchstart', stop); window.removeEventListener('keydown', stop); };
      const tryRestore = () => {
        window.scrollTo(0, y);
        if (Math.abs(window.scrollY - y) > 2 && Date.now() - started < 1500) frame = requestAnimationFrame(tryRestore);
        else stop();
      };
      window.addEventListener('wheel', stop, { passive: true });
      window.addEventListener('touchstart', stop, { passive: true });
      window.addEventListener('keydown', stop);
      tryRestore();
      return stop;
    }
    const sameTabs = tabset(from.pathname) !== null && tabset(from.pathname) === tabset(loc.pathname);
    if (!keeps(loc.state) && !sameTabs) window.scrollTo(0, 0);
  }, [loc, type, clearStale]);

  // Title and focus follow the page's h1, which often arrives a moment later with the page's data.
  useEffect(() => {
    const isFirst = first.current;
    first.current = false;
    const moveFocus = !isFirst && !keeps(loc.state) && type !== 'POP';
    const since = Date.now();
    let focused = !moveFocus;
    let queued = 0;
    const apply = () => {
      queued = 0;
      const h1 = document.querySelector<HTMLElement>('main h1') ?? document.querySelector<HTMLElement>('#root h1');
      const title = formatTitle(currentExplicitTitle() ?? h1?.textContent?.trim());
      if (document.title !== title) document.title = title;
      if (!focused && h1 && Date.now() - since < 6000) {
        focused = true;
        const active = document.activeElement;
        const main = document.querySelector('main');
        // Leave focus alone if the page already put it somewhere (an autofocused field), or a dialog is open.
        const free = !active || active === document.body || !main || !main.contains(active);
        if (free && !document.querySelector('.modal-backdrop')) {
          if (!h1.hasAttribute('tabindex')) h1.tabIndex = -1;
          h1.focus({ preventScroll: true });
        }
      }
      document.querySelectorAll<HTMLElement>(SCROLL_CUE_SELECTOR).forEach(markScrollCue);
    };
    const queue = () => { if (!queued) queued = requestAnimationFrame(apply); };
    apply();
    const observer = new MutationObserver(queue);
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    // Scroll events do not bubble, but they can be caught on the way down.
    const onScroll = (e: Event) => { const t = e.target; if (t instanceof HTMLElement && t.matches(SCROLL_CUE_SELECTOR)) markScrollCue(t); };
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    window.addEventListener('resize', queue);
    return () => { observer.disconnect(); cancelAnimationFrame(queued); document.removeEventListener('scroll', onScroll, { capture: true }); window.removeEventListener('resize', queue); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loc.pathname]);

  return null;
}

/** The router's root element: every page renders inside it. */
export function RootLayout() {
  return (
    <>
      <RouteEffects />
      {/* Clicking a dream on any page opens its editor over that page (features/dreams/DreamEditor). */}
      <DreamEditorProvider>
        <Outlet />
      </DreamEditorProvider>
      <div id="dc-live-polite" className="sr-only" role="status" aria-live="polite" aria-atomic="true" />
      <div id="dc-live-assertive" className="sr-only" role="alert" aria-live="assertive" aria-atomic="true" />
    </>
  );
}

/** First thing in every shell: lets keyboard users jump past the navigation. */
export function SkipLink() {
  return (
    <a className="skip-link" href="#main" onClick={(e) => { e.preventDefault(); const main = document.getElementById('main'); main?.focus({ preventScroll: true }); main?.scrollIntoView(); }}>
      Skip to content
    </a>
  );
}
