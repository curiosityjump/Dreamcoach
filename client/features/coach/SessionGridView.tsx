/**
 * The spreadsheet-like coaching grid: one column per coaching session, Session 1
 * next to the row names and the rest in order (a paper worksheet, DECISIONS #183),
 * rows for the four CARE categories, the focus dreams, Commitment, Follow
 * Through and Satisfaction. Used by the live SessionWorkspacePage (every cell is
 * editable, past sessions and blank columns too, DECISIONS #187; with `worksheet` the
 * columns are numbered slots: a blank one before the last used reads "Missed", empty
 * ones for the sessions still to come follow, a + adds one, and a column can be hidden
 * or an empty one deleted) and read-only by StaffDreamerPage and MySessionsPage.
 *
 * Only coaching-session values live here — self check-ins are shown elsewhere so
 * the two sources never blur together. The server already returns only what the
 * viewer may see, so an empty cell is simply an empty cell.
 */
import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { CARE_CATEGORIES, CATEGORY_META, PROGRAM_CATEGORIES, PROGRESS_MAX, PROGRESS_MIN, RATING_MAX, RATING_MIN, type RatingCategory } from '@shared/care';
import { timelineLabel } from '@shared/dreams';
import { cleanScoreTyping, fmtScore, parseScore, scoreDelta, type ScoreKind } from '@shared/score';
import type { CoachingSession, SessionGrid } from '@shared/types';
import { CategoryChip, PrivateChip } from '@/components/ui';
import { IconEyeOff, IconPlus, IconX } from '@/components/icons';
import { fmtDate, fmtMonth } from '@/lib/format';
import type { DreamerRef } from '@/api/hooks';
import type { IntentionSubject } from '@/api/intentionHooks';
import { DreamButton } from '@/features/dreams/DreamEditor';
import { DEFAULT_WORKSHEET_PREFS, changeFuture, futureFloor, hiddenNow, loadWorksheetPrefs, saveWorksheetPrefs, setHidden, worksheetColumns, type WorksheetPrefs } from './worksheetColumns';

export interface SessionGridViewProps {
  grid: SessionGrid;
  /** Whose grid this is: a dream's title then opens its editor over the page. */
  dreamerRef?: DreamerRef;
  /** The session open on the page (its column is highlighted). */
  currentSessionId?: number | null;
  /** Every cell can be changed where it is: each session's column and, in the worksheet, each blank one (#187). */
  editable?: boolean;
  /**
   * Called when the coach edits a value in a column (`sessionId` null for a blank column). `null` clears a cell.
   * Return the save's promise so a value that didn't save stays marked on its cell and goes again on the next
   * Enter, Tab or blur.
   */
  onRating?: (col: GridTarget, category: RatingCategory, value: number | null) => Promise<unknown> | void;
  onProgress?: (col: GridTarget, dreamId: number, value: number | null) => Promise<unknown> | void;
  /** Clicking a column header selects that session (e.g. to open/edit it). */
  onSelectSession?: (sessionId: number) => void;
  /** Show at most the last N sessions (default: all; the grid scrolls horizontally). */
  maxColumns?: number;
  /** Show the change vs. previous column as small deltas. */
  showDeltas?: boolean;
  /** Denser cells. */
  compact?: boolean;
  /**
   * Shown in a full-width row under each rating and dream row (the session's intention items, DECISIONS #177, #179),
   * and asked once more for a last "Other" row (`{ other: true }`: items with neither a dream row nor an area). Return
   * null for nothing. The content stays in view on the left while the months scroll sideways.
   */
  rowExtra?: (subject: IntentionSubject, label: string) => ReactNode;
  /**
   * The live session's worksheet (DECISIONS #183): empty columns for later sessions (six in all by default), a +
   * to add one, × to delete an empty one, and a way to hide any session but the current one. The choices are
   * remembered on this device under `storageKey` (one per dreamer).
   */
  worksheet?: { storageKey: string };
}

/** The column a value is typed into: its number, and the session in it (null while the column is blank). */
export interface GridTarget { slot: number; sessionId: number | null }

type RowDef =
  | { kind: 'rating'; key: string; category: RatingCategory }
  | { kind: 'progress'; key: string; dreamId: number; slotLabel: string; title: string; isFocus: boolean };

/** One column of the sheet: a session held in it, or a blank one (missed, or still to come). */
type GridCol = { slot: number; kind: 'held'; session: CoachingSession } | { slot: number; kind: 'missed' | 'later'; session: null };

const ratingOf = (s: CoachingSession, c: RatingCategory): number | null => s.ratings[c] ?? null;
const progressOf = (s: CoachingSession, dreamId: number): number | null => s.progress[dreamId] ?? null;

function TinyDelta({ now, prev, points }: { now: number | null; prev: number | null; points?: boolean }) {
  if (now == null || prev == null) return null;
  // Values take one decimal (decision #174), so the change is rounded once: 7.3 − 7.1 is 0.2, not 0.1999….
  const d = scoreDelta(now, prev);
  if (d === 0) return null;
  const cls = d > 0 ? 'cs-delta-up' : 'cs-delta-down';
  const n = fmtScore(Math.abs(d));
  const one = n === '1';
  // Dream progress changes are percentage points, so they read "pts" ("1 pt"), never "%".
  return (
    <span className={`cs-delta ${cls} tnum`} aria-label={`${d > 0 ? 'up' : 'down'} ${n}${points ? (one ? ' point' : ' points') : ''} from the previous session`}>
      {d > 0 ? '+' : '−'}{n}{points && <span className="cs-delta-unit"> {one ? 'pt' : 'pts'}</span>}
    </span>
  );
}

/**
 * The dreamer's own private session value. The server sends `privateRatings` / `privateProgress`
 * only to the owner while private entries are shown, so staff grids never render this.
 */
function PrivateMark() {
  return <span className="cs-private" data-testid="grid-private"><PrivateChip compact /><span className="sr-only">Private</span></span>;
}

/**
 * Compact number cell for the editable column. Keeps its own text while typing,
 * commits on change (after a short pause), on blur and on Enter; an empty field
 * clears the value on blur or Enter. As in a spreadsheet, Enter and the up/down
 * arrows move between rows, a click or a new number replaces the whole value,
 * and Escape cancels the edit. It takes digits and one decimal (decision #174:
 * "7.5", "63.5"; a decimal comma "7,5" becomes a point, a second decimal digit is
 * not taken). It is a text field with a decimal keyboard, so neither the arrow keys
 * nor the scroll wheel can step the value. "7." waits for its digit rather than
 * saving 7 first. A number outside the range is never clamped or sent: the cell keeps what
 * was typed, marked, with "Enter 0 to 10" beside it until it is retyped or
 * cleared (Escape puts the last value back). A value that
 * didn't save keeps its number, is marked on the cell, and is sent again on the
 * next Enter, Tab or blur — even when the number typed is the same.
 */
function GridNumberInput({ kind, value, min, max, onCommit, label, suffix, testId, cellId, slot, look, trailing }: {
  kind: ScoreKind;
  value: number | null;
  min: number;
  max: number;
  onCommit: (v: number | null) => Promise<unknown> | void;
  label: string;
  suffix?: string;
  testId: string;
  cellId: string;
  /** The column's number: ↑ ↓ Enter stay in it, ← → go to the same row of the next one. */
  slot: number;
  /** `quiet`: a past session's value, which reads as a number until it is pointed at; `blank`: a column with no session. */
  look?: 'open' | 'quiet' | 'blank';
  /** Rendered after the input (e.g. the delta vs. the previous session). */
  trailing?: ReactNode;
}) {
  const show = (v: number | null) => fmtScore(v, '');
  const [text, setText] = useState(show(value));
  const focused = useRef(false);
  const timer = useRef<number | null>(null);
  const lastSent = useRef<number | null>(value);
  // The value when editing began, so Escape can put it back.
  const atFocus = useRef<number | null>(value);
  // The last value sent didn't reach the server: the cell says so, and the same number counts as a change.
  const [failed, setFailed] = useState(false);
  const failedRef = useRef(false);
  const markFailed = (v: boolean) => { failedRef.current = v; setFailed(v); };
  // Only the newest send decides whether the cell is marked (an older one may settle after it).
  const sends = useRef(0);
  const errorId = useId();

  // Reflect server changes when the coach isn't mid-edit.
  useEffect(() => {
    if (!focused.current) {
      setText(show(value));
      lastSent.current = value;
      markFailed(false);
    }
  }, [value]);

  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current); }, []);

  /** The text holds digits and at most one decimal: a value, a cleared cell (null), or a number outside the range (undefined). */
  const parse = (t: string): number | null | undefined => {
    const p = parseScore(t, kind);
    return p.ok ? p.value : undefined;
  };
  const outOfRange = parse(text) === undefined;
  // In range but with more than one decimal ("7.25"): the cell says so instead of the range.
  const tooPrecise = outOfRange && /\.\d{2,}$/.test(text);

  /** Sends the value if it changed; says whether it did. */
  const commit = (t: string) => {
    if (timer.current) { window.clearTimeout(timer.current); timer.current = null; }
    const parsed = parse(t);
    if (parsed === undefined) return false;
    if (parsed === lastSent.current && !failedRef.current) return false;
    lastSent.current = parsed;
    // Sent again: the cell stays marked until the answer comes, but a blur right after Enter doesn't resend.
    failedRef.current = false;
    const n = ++sends.current;
    onCommit(parsed)?.then(
      () => { if (sends.current === n) markFailed(false); },
      () => { if (sends.current === n) markFailed(true); },
    );
    return true;
  };

  // Closing or reloading the tab doesn't blur the cell: send what's typed straight away (as a blur
  // would) and, if that had to happen, let the browser ask before leaving while it saves.
  const latest = useRef({ text, commit });
  latest.current = { text, commit };
  useEffect(() => {
    const save = () => latest.current.commit(latest.current.text);
    const onHide = () => { if (document.visibilityState === 'hidden') save(); };
    const onBeforeUnload = (e: BeforeUnloadEvent) => { if (save()) e.preventDefault(); };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, []);

  const scheduleCommit = (t: string) => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => commit(t), 450);
  };

  const onChange = (raw: string) => {
    // Anything but a digit or one decimal point ("-", "+", "e", a space) is ignored as it's typed; a decimal
    // comma becomes a point. A lone other character that replaced the selected value (if beforeinput didn't
    // stop it) leaves the value alone rather than clearing it.
    // A second decimal digit stays, so the cell can say it isn't taken rather than quietly saving 7.2 for 7.25.
    const typed = cleanScoreTyping(raw, { keepExtraDigits: true });
    if (raw !== '' && typed === '') return;
    setText(typed);
    // An emptied cell is usually about to get a new number, so a pause never deletes the value (clearing
    // commits on blur or Enter); "7." is waiting for its decimal, so a pause doesn't save 7 first; and a
    // number out of range is never sent.
    if (parse(typed) == null || typed.endsWith('.')) { if (timer.current) { window.clearTimeout(timer.current); timer.current = null; } }
    else scheduleCommit(typed);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // Enter and the arrow keys move to the next or previous row, as in the spreadsheet.
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter') {
      e.preventDefault();
      // A number out of range stays in its cell, selected, until it's retyped (or Escape, Tab or a click elsewhere).
      if (outOfRange) { e.currentTarget.select(); return; }
      commit(text);
      setText(show(parse(text) ?? null));
      moveBy(e.currentTarget, e.key === 'ArrowUp' || (e.key === 'Enter' && e.shiftKey) ? -1 : 1);
    } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) {
      // ← → go to the next column, as in a spreadsheet, when the whole value is selected (as it is on arriving) or
      // the caret is already at that edge; otherwise they move the caret inside the number.
      const el = e.currentTarget;
      const start = el.selectionStart ?? 0;
      const end = el.selectionEnd ?? 0;
      const all = start === 0 && end === el.value.length;
      const atEdge = start === end && (e.key === 'ArrowLeft' ? start === 0 : end === el.value.length);
      if (!all && !atEdge) return;
      e.preventDefault();
      if (outOfRange) { el.select(); return; }
      commit(text);
      setText(show(parse(text) ?? null));
      moveAcross(el, e.key === 'ArrowLeft' ? -1 : 1);
    } else if (e.key === 'Escape') {
      // Cancel the edit, as in a spreadsheet: the cell gets back the value it had when editing began
      // and stays selected. Nothing is sent unless a pause already saved the typed value, in which
      // case the original goes back.
      e.preventDefault();
      const original = show(atFocus.current);
      setText(original);
      commit(original);
      const el = e.currentTarget;
      window.requestAnimationFrame(() => el.select());
    }
  };

  const onBlur = () => {
    focused.current = false;
    // Out of range: the number stays in its cell, marked, with the range beside it — never quietly dropped.
    // Otherwise send what's typed (an empty cell clears here).
    if (outOfRange) return;
    commit(text);
    setText(show(parse(text) ?? null));
  };

  const describedBy = outOfRange || failed ? errorId : undefined;
  return (
    <span className={`cs-cell-edit${look && look !== 'open' ? ` is-${look}` : ''}${failed ? ' is-failed' : ''}${outOfRange ? ' is-out-of-range' : ''}`}>
      <input
        type="text"
        inputMode="decimal"
        autoComplete="off"
        className="cs-input tnum"
        value={text}
        placeholder="–"
        aria-label={label}
        aria-invalid={failed || outOfRange || undefined}
        aria-describedby={describedBy}
        data-testid={testId}
        data-cs-cell={cellId}
        data-cs-slot={slot}
        data-save-failed={failed || undefined}
        data-out-of-range={outOfRange || undefined}
        onFocus={(e) => { focused.current = true; atFocus.current = lastSent.current; e.currentTarget.select(); }}
        // Every click selects the whole value, so the next digits replace it rather than being added to it.
        onMouseUp={(e) => { e.preventDefault(); e.currentTarget.select(); }}
        onBlur={onBlur}
        // Stop anything but digits and a decimal point or comma before the browser applies it, so it can't replace the selected value.
        onBeforeInput={(e) => { const typed = (e.nativeEvent as InputEvent).data; if (typed && /[^\d.,]/.test(typed)) e.preventDefault(); }}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
      />
      {/* The unit and the change each have a slot of fixed width, so every input in the column lines up
          whether or not its row has a "%" or a change to show. */}
      <span className="cs-input-suffix" aria-hidden>{suffix}</span>
      <span className="cs-cell-slot">
        {failed && !outOfRange
          ? <span className="cs-cell-error" id={errorId} title="This value didn’t save. Press Enter, or move to another cell, to try again." data-testid="grid-cell-error">Not saved</span>
          : !outOfRange && trailing}
      </span>
      {outOfRange && <span className="cs-cell-range" id={errorId} role="alert" data-testid="grid-cell-range">{tooPrecise ? `One decimal, like ${kind === 'rating' ? '7.5' : '63.5'}` : <>Enter {min} to {max}</>}</span>}
    </span>
  );
}

/** Enter and ↓ (↑ and Shift+Enter back): move to the next editable cell in the same column. */
function moveBy(from: HTMLInputElement, delta: 1 | -1) {
  const all = Array.from(from.closest('table')?.querySelectorAll<HTMLInputElement>(`input[data-cs-slot="${from.dataset.csSlot}"]`) ?? []);
  const next = all[all.indexOf(from) + delta];
  if (next) next.focus();
}

/** ← and →: the same row in the column before or after (hidden columns are not on the sheet, so they are skipped). */
function moveAcross(from: HTMLInputElement, delta: 1 | -1) {
  const all = Array.from(from.closest('tr')?.querySelectorAll<HTMLInputElement>('input[data-cs-cell]') ?? []);
  const next = all[all.indexOf(from) + delta];
  if (next) next.focus();
}

export function SessionGridView({ grid, dreamerRef, currentSessionId, editable, onRating, onProgress, onSelectSession, maxColumns, showDeltas, compact, rowExtra, worksheet }: SessionGridViewProps) {
  const allSessions = grid.sessions;
  const recent = useMemo(() => (maxColumns && maxColumns > 0 && allSessions.length > maxColumns ? allSessions.slice(-maxColumns) : allSessions), [allSessions, maxColumns]);

  // The worksheet's choices for this dreamer: empty columns added or deleted, sessions hidden.
  const storageKey = worksheet?.storageKey ?? null;
  const [prefs, setPrefsState] = useState<WorksheetPrefs>(() => (storageKey ? loadWorksheetPrefs(storageKey) : DEFAULT_WORKSHEET_PREFS));
  const loadedKey = useRef(storageKey);
  if (loadedKey.current !== storageKey) {
    loadedKey.current = storageKey;
    setPrefsState(storageKey ? loadWorksheetPrefs(storageKey) : DEFAULT_WORKSHEET_PREFS);
  }
  const setPrefs = (p: WorksheetPrefs) => { setPrefsState(p); if (storageKey) saveWorksheetPrefs(storageKey, p); };
  const hidden = useMemo(
    () => (storageKey ? hiddenNow(prefs, allSessions.map((s) => s.id), currentSessionId) : new Set<number>()),
    [storageKey, prefs, allSessions, currentSessionId],
  );
  const sessions = useMemo(() => (hidden.size ? recent.filter((s) => !hidden.has(s.id)) : recent), [recent, hidden]);
  // The columns on the sheet. In the worksheet: numbered slots, 1 up to the last used (a blank one is a missed
  // meeting), then empty ones for the sessions still to come (#183, #187). Elsewhere: the sessions held.
  const lastNumber = allSessions.reduce((m, s) => Math.max(m, s.number), 0);
  // While the open session is in progress in the last column, there is always a next one to type into (a missed meeting).
  const floor = futureFloor(allSessions, currentSessionId);
  const columns: GridCol[] = useMemo(() => {
    if (!storageKey) return sessions.map((s) => ({ slot: s.number, kind: 'held' as const, session: s }));
    const byId = new Map(allSessions.map((s) => [s.id, s]));
    return worksheetColumns(allSessions, prefs, hidden, floor).map((c) => (c.kind === 'held' ? { slot: c.slot, kind: 'held' as const, session: byId.get(c.sessionId)! } : { slot: c.slot, kind: c.kind, session: null }));
  }, [storageKey, sessions, allSessions, prefs, hidden, floor]);
  // Every column after the row names: the numbered ones, the + at the end and, in the worksheet, a blank filler
  // that takes any width left over so the columns stay their own size, flush with the names.
  const cols = columns.length + (storageKey ? 2 : 0);

  // After a column goes, the keyboard lands on what took its place rather than on the page.
  const addRef = useRef<HTMLButtonElement>(null);
  // Right after + (or ×), the sheet only scrolls as far as needed to show the + and the column before it,
  // rather than snapping back to the open column and pushing the new one out of sight.
  const revealAdd = useRef(false);
  const showRef = useRef<HTMLButtonElement>(null);
  // (The grid's own scrolling decides what is in view, so focusing doesn't scroll.)
  const focusSoon = (ref: { current: HTMLElement | null }) => window.requestAnimationFrame(() => ref.current?.focus({ preventScroll: true }));
  const addColumn = () => { revealAdd.current = true; setPrefs(changeFuture(lastNumber, prefs, 1, floor)); };
  const deleteColumn = () => { revealAdd.current = true; setPrefs(changeFuture(lastNumber, prefs, -1, floor)); focusSoon(addRef); };
  const hideColumn = (id: number) => { revealAdd.current = false; setPrefs(setHidden(prefs, id, true)); focusSoon(showRef); };
  const showHidden = () => { revealAdd.current = false; setPrefs({ ...prefs, hidden: prefs.hidden.filter((id) => !hidden.has(id)) }); focusSoon(addRef); };
  // The change beside a value is measured against the session held before it (a blank column is not a session).
  const prevOf = useMemo(() => {
    const m = new Map<number, CoachingSession | null>();
    allSessions.forEach((s, i) => m.set(s.id, i > 0 ? allSessions[i - 1]! : null));
    return m;
  }, [allSessions]);

  // In the server's order: focus dreams, then dreams no longer in focus that still hold a session value.
  const dreams = grid.dreams;
  const rows: RowDef[] = useMemo(
    () => [
      ...CARE_CATEGORIES.map((c): RowDef => ({ kind: 'rating', key: `r-${c}`, category: c })),
      ...dreams.map((d): RowDef => ({ kind: 'progress', key: `p-${d.id}`, dreamId: d.id, slotLabel: timelineLabel(d), title: d.title, isFocus: d.isFocus })),
      ...PROGRAM_CATEGORIES.map((c): RowDef => ({ kind: 'rating', key: `r-${c}`, category: c })),
    ],
    [dreams],
  );

  // Keep the current (or newest) column in view when there are many months.
  const wrapRef = useRef<HTMLDivElement>(null);
  const targetId = currentSessionId ?? sessions[sessions.length - 1]?.id ?? null;
  const targetRef = useRef(targetId);
  targetRef.current = targetId;
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap || targetRef.current == null) return;
    const worksheetMode = !!wrap.querySelector('.cs-col-add-cell');
    // Scroll so `right` ends inside the view with whole columns beside the sticky labels (no half-hidden
    // session). In the worksheet a blank strip after the + (the filler column's --cs-end-pad) lengthens the
    // scroll range when the last column would otherwise stop short of a whole-column position.
    const showUpTo = (right: HTMLElement, minimal: boolean) => {
      const corner = wrap.querySelector<HTMLElement>('.cs-corner');
      if (!corner) return;
      const stickyW = corner.offsetWidth;
      const pad = worksheetMode ? parseFloat(wrap.style.getPropertyValue('--cs-end-pad')) || 0 : 0;
      const naturalMax = Math.max(0, wrap.scrollWidth - pad - wrap.clientWidth);
      const setPad = (px: number) => { if (worksheetMode && Math.abs(px - pad) > 0.5) wrap.style.setProperty('--cs-end-pad', `${Math.max(0, Math.ceil(px))}px`); };
      const needed = right.offsetLeft + right.offsetWidth - wrap.clientWidth;
      if (minimal && wrap.scrollLeft >= needed) return;
      if (needed <= 0) { setPad(0); wrap.scrollLeft = 0; return; }
      const starts = Array.from(wrap.querySelectorAll<HTMLElement>('thead th.cs-col')).map((c) => c.offsetLeft - stickyW);
      const at = starts.find((x) => x >= needed - 0.5);
      if (at == null) { setPad(0); wrap.scrollLeft = naturalMax; return; }
      if (worksheetMode) {
        setPad(at - naturalMax);
        wrap.scrollLeft = at;
      } else {
        // Read-only grids: when the table is only slightly wider than the view the browser can't scroll that
        // far, so the newest column sits flush with the edge instead of leaving a blank strip after it.
        wrap.scrollLeft = Math.min(at, naturalMax);
      }
    };
    const snap = () => {
      if (revealAdd.current) {
        const add = wrap.querySelector<HTMLElement>('.cs-col-add-cell');
        if (add) { showUpTo(add, true); return; }
      }
      const cell = wrap.querySelector<HTMLElement>(`[data-cs-col="${targetRef.current}"]`);
      const corner = wrap.querySelector<HTMLElement>('.cs-corner');
      if (!cell || !corner) return;
      // In the worksheet the + after the open column (and any empty ones between) comes into view with it,
      // when there is room for all of them; otherwise the open column alone.
      const add = wrap.querySelector<HTMLElement>('.cs-col-add-cell');
      const fits = add && add.offsetLeft + add.offsetWidth - cell.offsetLeft <= wrap.clientWidth - corner.offsetWidth;
      showUpTo(fits ? add : cell, false);
    };
    snap();
    // Re-snap when the container or table changes width (rotation, sidebar collapse,
    // web fonts arriving) — but never while the coach is typing in a cell.
    const table = wrap.querySelector('table');
    const widths = () => `${wrap.clientWidth}/${(table?.offsetWidth ?? 0) - (parseFloat(wrap.style.getPropertyValue('--cs-end-pad')) || 0)}`;
    let lastW = widths();
    const ro = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => {
          const w = widths();
          if (w === lastW) return;
          lastW = w;
          if (wrap.contains(document.activeElement) && document.activeElement?.tagName === 'INPUT') return;
          snap();
        })
      : null;
    ro?.observe(wrap);
    if (table) ro?.observe(table);
    return () => ro?.disconnect();
  }, [sessions.length, cols]);

  // Which sides have more months to scroll to, so a soft edge can say so (on a phone only the newest two or
  // three months fit, and nothing else would hint at the rest). As with the director tables.
  const [more, setMore] = useState({ start: false, end: false });
  useLayoutEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const update = () => {
      // Rows under the numbers (intentions) are as wide as what is in view, not as the whole table.
      wrap.style.setProperty('--cs-view-w', `${wrap.clientWidth}px`);
      const start = wrap.scrollLeft > 1;
      const end = wrap.scrollWidth - wrap.clientWidth - wrap.scrollLeft > 1;
      setMore((m) => (m.start === start && m.end === end ? m : { start, end }));
    };
    update();
    wrap.addEventListener('scroll', update, { passive: true });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    ro?.observe(wrap);
    const table = wrap.querySelector('table');
    if (table) ro?.observe(table);
    return () => {
      wrap.removeEventListener('scroll', update);
      ro?.disconnect();
    };
  }, [sessions.length, cols]);

  // When another session is selected (e.g. a column header was picked), scroll only as far as needed
  // to show its column — re-snapping would pull the column the coach just clicked out from under them.
  const firstTarget = useRef(true);
  useEffect(() => {
    if (firstTarget.current) { firstTarget.current = false; return; }
    const wrap = wrapRef.current;
    const cell = wrap?.querySelector<HTMLElement>(`[data-cs-col="${targetId}"]`);
    const corner = wrap?.querySelector<HTMLElement>('.cs-corner');
    if (!wrap || !cell || !corner) return;
    const left = cell.offsetLeft - corner.offsetWidth;
    const right = cell.offsetLeft + cell.offsetWidth - wrap.clientWidth;
    if (wrap.scrollLeft > left) wrap.scrollLeft = left;
    else if (wrap.scrollLeft < right) wrap.scrollLeft = right;
  }, [targetId]);

  if (allSessions.length === 0) {
    return <div className="cs-grid-empty muted small" data-testid="session-grid-empty">No coaching sessions yet. The first session starts the grid.</div>;
  }

  const canEdit = !!editable;
  const sectionHead = (label: string, cols: number): ReactNode => (
    <tr className="cs-section-row">
      <th scope="rowgroup" className="cs-sticky cs-section">{label}</th>
      <td colSpan={cols} className="cs-section" aria-hidden />
    </tr>
  );

  const renderCell = (row: RowDef, col: GridCol) => {
    const s = col.session;
    const isCur = s != null && s.id === currentSessionId;
    const prev = s ? prevOf.get(s.id) ?? null : null;
    const target: GridTarget = { slot: col.slot, sessionId: s?.id ?? null };
    // The open session's cells keep their plain test ids; every other column's carry its number.
    const at = isCur ? '' : `-s${col.slot}`;
    const look = isCur ? 'open' : s ? 'quiet' : 'blank';
    if (!s && !canEdit) return <span className="cs-placeholder" aria-hidden>·</span>;
    if (row.kind === 'rating') {
      const v = s ? ratingOf(s, row.category) : null;
      const pv = prev ? ratingOf(prev, row.category) : null;
      if (canEdit) {
        return (
          <GridNumberInput
            kind="rating"
            value={v}
            min={RATING_MIN}
            max={RATING_MAX}
            label={`${CATEGORY_META[row.category].label} rating, session ${col.slot}`}
            onCommit={(nv) => onRating?.(target, row.category, nv)}
            testId={`grid-rating-${row.category}${at}`}
            cellId={`rating-${row.category}`}
            slot={col.slot}
            look={look}
            trailing={showDeltas ? <TinyDelta now={v} prev={pv} /> : null}
          />
        );
      }
      return (
        <span className="cs-val tnum" data-testid={isCur ? `grid-rating-${row.category}` : undefined}>
          {v == null ? <span className="cs-none" aria-label="not recorded">–</span> : v}
          {showDeltas && <TinyDelta now={v} prev={pv} />}
          {s?.privateRatings?.includes(row.category) && <PrivateMark />}
        </span>
      );
    }
    const v = s ? progressOf(s, row.dreamId) : null;
    const pv = prev ? progressOf(prev, row.dreamId) : null;
    if (canEdit) {
      return (
        <GridNumberInput
          kind="progress"
          value={v}
          min={PROGRESS_MIN}
          max={PROGRESS_MAX}
          suffix="%"
          label={`Progress on ${row.title}, session ${col.slot}`}
          onCommit={(nv) => onProgress?.(target, row.dreamId, nv)}
          testId={`grid-progress-${row.dreamId}${at}`}
          cellId={`progress-${row.dreamId}`}
          slot={col.slot}
          look={look}
          trailing={showDeltas ? <TinyDelta now={v} prev={pv} points /> : null}
        />
      );
    }
    return (
      <span className="cs-val tnum" data-testid={isCur ? `grid-progress-${row.dreamId}` : undefined}>
        {v == null ? <span className="cs-none" aria-label="not recorded">–</span> : `${v}%`}
        {showDeltas && <TinyDelta now={v} prev={pv} points />}
        {s?.privateProgress?.includes(row.dreamId) && <PrivateMark />}
      </span>
    );
  };

  // The full-width row under a rating or dream row, when the page gives one.
  const extraRow = (row: RowDef): ReactNode => {
    if (!rowExtra) return null;
    const content = row.kind === 'rating' ? rowExtra({ category: row.category }, CATEGORY_META[row.category].label) : rowExtra({ dreamId: row.dreamId }, row.title);
    if (content == null) return null;
    return (
      <tr key={`${row.key}-extra`} className="cs-extra-row" data-testid={`grid-extra-${row.key}`}>
        <td colSpan={cols + 1} className="cs-extra-cell"><div className="cs-extra">{content}</div></td>
      </tr>
    );
  };

  // The last row: intention items about neither a dream with a row nor an area.
  const otherExtra = rowExtra ? rowExtra({ other: true }, 'Other') : null;

  // A row's cells, one per column (keyed by the column's number, so a cell being typed into stays put when a
  // session arrives in its column), then the + column and the filler.
  const cells = (row: RowDef) => (
    <>
      {columns.map((col) => {
        const isCur = col.session != null && col.session.id === currentSessionId;
        const blank = col.kind === 'missed' ? ' cs-missed' : col.kind === 'later' ? ' cs-future' : '';
        const testId = col.kind === 'missed' ? 'grid-missed-cell' : col.kind === 'later' ? 'grid-future-cell' : undefined;
        return <td key={`c${col.slot}`} className={`cs-cell${isCur ? ' cs-cur' : ''}${blank}`} data-testid={testId}>{renderCell(row, col)}</td>;
      })}
      {storageKey && <><td className="cs-add-cell" aria-hidden /><td className="cs-fill" aria-hidden /></>}
    </>
  );

  const colName = (n: number) => <span className="cs-col-num tnum"><span className="cs-col-num-short" aria-hidden>S{n}</span><span className="cs-col-num-full">Session {n}</span></span>;
  const cls = ['cs-grid-wrap', compact && 'cs-compact', canEdit && 'cs-editing', rowExtra && 'cs-with-extra', storageKey && 'cs-worksheet'].filter(Boolean).join(' ');
  const frameCls = ['cs-grid-frame', more.start && 'has-more-start', more.end && 'has-more-end'].filter(Boolean).join(' ');

  return (
    <div className={frameCls}>
    <div className={cls} ref={wrapRef} data-testid="session-grid">
      <table className="cs-grid">
        <thead>
          <tr>
            <th scope="col" className="cs-sticky cs-corner">
              <span className="sr-only">Measure</span>
              {hidden.size > 0 && (
                <button type="button" ref={showRef} className="cs-hidden-chip" onClick={showHidden} data-testid="grid-show-hidden" title="Show the hidden sessions again">
                  {hidden.size} hidden · Show
                </button>
              )}
            </th>
            {columns.map((col) => {
              const n = col.slot;
              if (col.kind === 'missed') {
                // A blank column before the last one used: a meeting that didn't happen. Typing into it records one.
                return (
                  <th key={`c${n}`} scope="col" className="cs-col cs-missed" data-testid="grid-missed-col" data-session-number={n} title={`Session ${n} · missed${canEdit ? '. Type a value to record a session here.' : ''}`}>
                    <span className="cs-col-label">
                      {colName(n)}
                      <span className="cs-col-meta">Missed</span>
                    </span>
                  </th>
                );
              }
              if (col.kind === 'later') {
                return (
                  <th key={`c${n}`} scope="col" className="cs-col cs-future" data-testid="grid-future-col" data-session-number={n} title={`Session ${n} · not held yet`}>
                    <span className="cs-col-label">
                      {colName(n)}
                      <span className="cs-col-meta">Later</span>
                    </span>
                    <button type="button" className="cs-col-tool" onClick={deleteColumn} aria-label={`Delete the empty Session ${n} column`} title="Delete this empty column" data-testid="grid-future-delete">
                      <IconX />
                    </button>
                  </th>
                );
              }
              const s = col.session;
              if (!s) return null;
              const isCur = s.id === currentSessionId;
              const inner = (
                <>
                  {colName(n)}
                  <span className="cs-col-meta">
                    <span className="cs-col-month">{fmtMonth(s.occurredAt)}</span>
                    {s.status === 'in_progress' && <span className="cs-col-dot" title="In progress" aria-label="in progress" />}
                  </span>
                </>
              );
              return (
                <th key={`c${n}`} scope="col" className={`cs-col${isCur ? ' cs-cur' : ''}`} data-cs-col={s.id} data-session-number={n} title={`Session ${n} · ${fmtDate(s.occurredAt, { month: 'short', day: 'numeric', year: 'numeric' })}${s.status === 'in_progress' ? ' · in progress' : ''}`}>
                  {onSelectSession ? (
                    <button type="button" className="cs-col-btn" onClick={() => onSelectSession(s.id)} aria-current={isCur ? 'true' : undefined} data-testid={`grid-col-${s.id}`}>
                      {inner}
                    </button>
                  ) : (
                    <span className="cs-col-label" aria-current={isCur ? 'true' : undefined} data-testid={`grid-col-${s.id}`}>{inner}</span>
                  )}
                  {/* Any session but the one open now can be folded away; the corner brings it back. */}
                  {storageKey && !isCur && (
                    <button type="button" className="cs-col-tool" onClick={() => hideColumn(s.id)} aria-label={`Hide session ${n}`} title="Hide this column" data-testid={`grid-hide-${s.id}`}>
                      <IconEyeOff />
                    </button>
                  )}
                </th>
              );
            })}
            {storageKey && (
              <th scope="col" className="cs-col-add-cell">
                <button type="button" ref={addRef} className="cs-col-add" onClick={addColumn} aria-label="Add a column for a later session" title="Add a column for a later session" data-testid="grid-add-column">
                  <IconPlus />
                </button>
              </th>
            )}
            {storageKey && <th className="cs-fill" aria-hidden />}
          </tr>
        </thead>
        <tbody>
          {sectionHead('CARE', cols)}
          {rows.filter((r) => r.kind === 'rating' && (CARE_CATEGORIES as readonly string[]).includes(r.category)).map((row) => (
            <Fragment key={row.key}>
            <tr className="cs-row" data-testid={`grid-row-${row.key}`}>
              <th scope="row" className="cs-sticky cs-label">{row.kind === 'rating' && <CategoryChip category={row.category} short={compact} />}</th>
              {cells(row)}
            </tr>
            {extraRow(row)}
            </Fragment>
          ))}
          {sectionHead('Dreams', cols)}
          {dreams.length === 0 && (
            <tr className="cs-row" data-testid="grid-no-dreams"><td className="cs-empty-dreams muted small" colSpan={cols + 1}>No focus dreams yet. Add the dreams you’ll work on together.</td></tr>
          )}
          {rows.filter((r) => r.kind === 'progress').map((row) => (
            <Fragment key={row.key}>
            <tr className="cs-row" data-testid={`grid-row-${row.key}`}>
              <th scope="row" className="cs-sticky cs-label">
                {row.kind === 'progress' && (
                  <span className="cs-dream-label">
                    <span className="cs-dream-slot">{row.slotLabel}{!row.isFocus && <span className="cs-not-focus" data-testid="grid-not-in-focus"> · Not in focus</span>}</span>
                    {dreamerRef != null
                      ? <DreamButton dreamerRef={dreamerRef} dreamId={row.dreamId} className="cs-dream-title" title={row.title} testId={`grid-dream-${row.dreamId}`}>{row.title}</DreamButton>
                      : <span className="cs-dream-title" title={row.title}>{row.title}</span>}
                  </span>
                )}
              </th>
              {cells(row)}
            </tr>
            {extraRow(row)}
            </Fragment>
          ))}
          {sectionHead('Program', cols)}
          {rows.filter((r) => r.kind === 'rating' && (PROGRAM_CATEGORIES as readonly string[]).includes(r.category)).map((row) => (
            <Fragment key={row.key}>
            <tr className="cs-row" data-testid={`grid-row-${row.key}`}>
              <th scope="row" className="cs-sticky cs-label">{row.kind === 'rating' && <CategoryChip category={row.category} short={compact} />}</th>
              {cells(row)}
            </tr>
            {extraRow(row)}
            </Fragment>
          ))}
          {otherExtra != null && (
            <>
              {sectionHead('Other', cols)}
              <tr className="cs-extra-row cs-extra-other" data-testid="grid-extra-other">
                <td colSpan={cols + 1} className="cs-extra-cell"><div className="cs-extra">{otherExtra}</div></td>
              </tr>
            </>
          )}
        </tbody>
      </table>
    </div>
    </div>
  );
}
