/**
 * "Include dummy data" (owner decision #189): one switch per browser. While it is on, every API request says so with
 * the `x-dc-include-dummy` header (file downloads with `?includeDummy=1`), and the server honours it only in the
 * Director or Admin view. Stored in localStorage; private browsing or full storage just means it starts off.
 */
const KEY = 'dc:include-dummy';
const listeners = new Set<() => void>();

let on = (() => { try { return window.localStorage.getItem(KEY) === '1'; } catch { return false; } })();

export const includeDummyPref = () => on;

export function setIncludeDummyPref(next: boolean): void {
  on = next;
  try { if (next) window.localStorage.setItem(KEY, '1'); else window.localStorage.removeItem(KEY); } catch { /* not remembered */ }
  for (const l of listeners) l();
}

export function subscribeIncludeDummy(l: () => void): () => void {
  listeners.add(l);
  // Another tab turned it on or off.
  const onStorage = (e: StorageEvent) => { if (e.key === KEY) { on = e.newValue === '1'; l(); } };
  window.addEventListener('storage', onStorage);
  return () => { listeners.delete(l); window.removeEventListener('storage', onStorage); };
}

/** The header every API request carries while the switch is on. */
export const includeDummyHeaders = (): Record<string, string> => (on ? { 'x-dc-include-dummy': '1' } : {});

/** Adds `includeDummy=1` to a download link while the switch is on (a link cannot carry a header). */
export function withDummyParam(url: string): string {
  if (!on) return url;
  return `${url}${url.includes('?') ? '&' : '?'}includeDummy=1`;
}
