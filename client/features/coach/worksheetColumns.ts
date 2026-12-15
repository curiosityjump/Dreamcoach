/**
 * The coaching session's columns, laid out like a paper worksheet (owner decision #183): the dreamer's sessions in
 * order, Session 1 next to the row names, then empty columns for the sessions still to come, so the sheet shows at
 * least six sessions. The coach can add a column (+), delete an empty one, and hide any session but the one open
 * now. Those choices are remembered per dreamer on this device.
 *
 * Pure helpers, so the arithmetic is tested on its own (tests/unit/worksheetColumns.test.ts).
 */

/** Sessions the sheet shows by default, held and still to come together. */
export const WORKSHEET_MIN_COLUMNS = 6;

/** What is remembered for one dreamer. */
export interface WorksheetPrefs {
  /** Empty columns added (+) or deleted (×) relative to the default; may be negative. */
  extra: number;
  /** Ids of held sessions folded away. */
  hidden: number[];
}

export const DEFAULT_WORKSHEET_PREFS: WorksheetPrefs = { extra: 0, hidden: [] };

/** Empty columns shown after the last held session: enough for six by default, plus or minus the coach's changes. */
export function futureColumns(heldCount: number, prefs: WorksheetPrefs): number {
  return Math.max(0, Math.max(0, WORKSHEET_MIN_COLUMNS - heldCount) + prefs.extra);
}

/**
 * Change the number of empty columns by one. The change is stored relative to today's default, so the sheet grows
 * by itself once there are more sessions, and a click always shows (a column deleted earlier never swallows a
 * later +).
 */
export function changeFuture(heldCount: number, prefs: WorksheetPrefs, by: 1 | -1): WorksheetPrefs {
  const next = Math.max(0, futureColumns(heldCount, prefs) + by);
  return { ...prefs, extra: next - Math.max(0, WORKSHEET_MIN_COLUMNS - heldCount) };
}

/** Hide a held session (never the one open now) or show it again. */
export function setHidden(prefs: WorksheetPrefs, sessionId: number, hidden: boolean): WorksheetPrefs {
  const rest = prefs.hidden.filter((id) => id !== sessionId);
  return { ...prefs, hidden: hidden ? [...rest, sessionId] : rest };
}

/** The sessions hidden right now: only ones still held, never the open one. */
export function hiddenNow(prefs: WorksheetPrefs, heldIds: number[], currentId: number | null | undefined): Set<number> {
  const held = new Set(heldIds);
  return new Set(prefs.hidden.filter((id) => held.has(id) && id !== currentId));
}

/** Reads what was stored, keeping only what makes sense; anything else gives the default. */
export function parseWorksheetPrefs(raw: string | null): WorksheetPrefs {
  if (!raw) return DEFAULT_WORKSHEET_PREFS;
  try {
    const v = JSON.parse(raw) as Partial<WorksheetPrefs> | null;
    const extra = typeof v?.extra === 'number' && Number.isInteger(v.extra) ? Math.max(-50, Math.min(50, v.extra)) : 0;
    const hidden = Array.isArray(v?.hidden) ? v.hidden.filter((x): x is number => Number.isInteger(x)).slice(0, 500) : [];
    return { extra, hidden };
  } catch {
    return DEFAULT_WORKSHEET_PREFS;
  }
}

export const worksheetStorageKey = (dreamerId: number | string) => `dc.session.columns.${dreamerId}`;

export function loadWorksheetPrefs(key: string): WorksheetPrefs {
  try { return parseWorksheetPrefs(window.localStorage.getItem(key)); } catch { return DEFAULT_WORKSHEET_PREFS; }
}

export function saveWorksheetPrefs(key: string, prefs: WorksheetPrefs): void {
  try {
    if (prefs.extra === 0 && prefs.hidden.length === 0) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(prefs));
  } catch { /* the choice just isn't remembered */ }
}
