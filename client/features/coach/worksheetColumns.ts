/**
 * The coaching session's columns, laid out like a paper worksheet (owner decision #183): numbered columns, Session 1
 * next to the row names, then empty columns for the sessions still to come, so the sheet shows at least six. The
 * coach can add a column (+), delete an empty one, and hide any session but the one open now. Those choices are
 * remembered per dreamer on this device.
 *
 * Since #187 every column is a fixed number, like a line on paper: a session keeps the column it fills
 * (`CoachingSession.number`), and a column left blank before the last one used is a missed meeting. Typing into a
 * blank column moves the empty open session there, or records a session for that column (`slotWrite`).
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

/**
 * Empty columns shown after the last column used (`lastSlot`, the highest session number): enough for six by
 * default, plus or minus the coach's changes.
 */
export function futureColumns(lastSlot: number, prefs: WorksheetPrefs): number {
  return Math.max(0, Math.max(0, WORKSHEET_MIN_COLUMNS - lastSlot) + prefs.extra);
}

/**
 * Change the number of empty columns by one. The change is stored relative to today's default, so the sheet grows
 * by itself once there are more sessions, and a click always shows (a column deleted earlier never swallows a
 * later +).
 */
export function changeFuture(lastSlot: number, prefs: WorksheetPrefs, by: 1 | -1): WorksheetPrefs {
  const next = Math.max(0, futureColumns(lastSlot, prefs) + by);
  return { ...prefs, extra: next - Math.max(0, WORKSHEET_MIN_COLUMNS - lastSlot) };
}

/** One numbered column of the sheet: a session held in it, a blank one before the last used (missed), or one to come. */
export type WorksheetColumn =
  | { slot: number; kind: 'held'; sessionId: number }
  | { slot: number; kind: 'missed' }
  | { slot: number; kind: 'later' };

/**
 * The sheet's columns in order: 1 up to the last one used, then the empty ones to come. Hidden sessions leave the
 * sheet (a blank column is never hidden: it has nothing to fold away).
 */
export function worksheetColumns(held: { id: number; number: number }[], prefs: WorksheetPrefs, hidden: Set<number> = new Set()): WorksheetColumn[] {
  const bySlot = new Map(held.map((s) => [s.number, s.id]));
  const last = held.reduce((m, s) => Math.max(m, s.number), 0);
  const out: WorksheetColumn[] = [];
  for (let slot = 1; slot <= last; slot++) {
    const id = bySlot.get(slot);
    if (id == null) out.push({ slot, kind: 'missed' });
    else if (!hidden.has(id)) out.push({ slot, kind: 'held', sessionId: id });
  }
  for (let i = 1; i <= futureColumns(last, prefs); i++) out.push({ slot: last + i, kind: 'later' });
  return out;
}

/**
 * What typing a value into a column does (#187):
 * - `write`: the column holds a session; the value goes into it.
 * - `move`: the column is blank and comes after the session open on the page, which is still in progress with
 *   nothing recorded: that session moves to this column (the one before stays blank, a missed meeting).
 * - `record`: any other blank column: a session is recorded for it (completed, dated today; the date can be changed).
 */
export type SlotWrite = 'write' | 'move' | 'record';

export function slotWrite(
  slot: number,
  held: { number: number }[],
  open: { number: number; status: 'in_progress' | 'completed'; empty: boolean } | null,
): SlotWrite {
  if (held.some((s) => s.number === slot)) return 'write';
  if (open && open.status === 'in_progress' && open.empty && slot > open.number) return 'move';
  return 'record';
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
