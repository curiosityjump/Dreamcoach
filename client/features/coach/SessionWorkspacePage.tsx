/**
 * The live one-on-one workspace. Modelled on the coach's paper worksheet: numbered columns side by side in the grid,
 * Session 1 next to the row names, then empty columns for the sessions to come (DECISIONS #183), and every cell can be
 * changed where it is, past sessions too (#187). A column left blank is a missed meeting: typing into a later blank
 * column moves an empty open session there, and typing into any other blank column records a session for it. It takes the page's whole width (owner decision #179): no sidebar, no separate
 * review or "new actions" cards. Every intention item sits under its dream or area row of the grid (or a last "Other"
 * row), where it is reviewed, marked (+ active, − inactive, ✓ done), given a timeline and updated, and where new ones
 * are named. The coach can enter anything in any order during a 15-minute conversation.
 *
 * There is no notes section (owner decision #177): what deserves a note goes into an intention item and its updates.
 * "Just the numbers" (beside the status in the header) folds them away. Notes and a focus line written in earlier sessions stay readable.
 *
 * Staff page: numeric dreamer id from the route; the server returns only what the
 * coach may see, so nothing here filters or mentions privacy.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { useDummyNotice } from '@/features/shared/DummyData';
import { DummyTag } from '@/features/shared/DummyTag';
import { Link, useBlocker, useNavigate, useParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { CARE_CATEGORIES, CATEGORY_META, PROGRESS_MAX, PROGRESS_MIN, RATING_MAX, RATING_MIN, type RatingCategory } from '@shared/care';
import { DreamDialogs, useDreamActions } from '@/features/dreams/DreamMenu';
import type { CoachingSession, Dream, SessionGrid } from '@shared/types';
import { useDeleteSession, useDreams, useGrid, useJournal, useOverview, useSession, useSetSessionProgress, useSetSessionRating, useStartSession, useUpdateSession } from '@/api/hooks';
import { errorMessage } from '@/api/client';
import { presentPath, sessionPath, staffDreamerPath } from '@/app/routes';
import { useToast } from '@/components/toast';
import { Avatar, Button, Card, Chip, ConfirmDialog, LoadingPage, Modal } from '@/components/ui';
import { IconArrowLeft, IconCalendar, IconCheck, IconInfo, IconPresent, IconRotate, IconStar, IconTrash } from '@/components/icons';
import { isTouch } from '@/lib/page';
import { fmtDate, fmtDateTime, fmtTime, fromLocalInputValue, toLocalInputValue } from '@/lib/format';
import { SessionGridView, type GridTarget } from './SessionGridView';
import { dateOrderNote, slotWrite, worksheetStorageKey } from './worksheetColumns';
import { useIntentions } from '@/api/intentionHooks';
import { IntentionDrafts, IntentionList, NotesFromBefore, intentionsFor, type IntentionDraft } from '@/features/shared/Intentions';

type SaveStatus = 'idle' | 'pending' | 'saving' | 'saved' | 'error';

function SaveIndicator({ status, testId }: { status: SaveStatus; testId?: string }) {
  if (status === 'idle') return null;
  const label = status === 'saving' ? 'Saving…' : status === 'pending' ? 'Unsaved changes' : status === 'error' ? 'Couldn’t save — check your connection' : 'Saved';
  return (
    <span className={`cs-save cs-save-${status}`} role="status" aria-live="polite" data-testid={testId}>
      {status === 'saved' && <IconCheck />}
      {label}
    </span>
  );
}

/** "A value in the grid and the focus" — what didn't save, as the start of a sentence. */
function unsavedList(items: string[]) {
  const text = new Intl.ListFormat('en', { type: 'conjunction' }).format(items);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The question before completing or leaving with typed words: an intention item or update not added yet, a change not saved. */
function typedQuestion(labels: string[], when: 'completing' | 'leaving') {
  if (labels.length === 1) return `Save “${labels[0]}” before ${when}?`;
  return `Save what’s typed in ${labels.length} boxes before ${when}?`;
}

/* ---------- Session date (datetime-local, inline) ---------- */

// Like the server, allow a few minutes' clock drift but no future dates (usually a mistyped year).
const FUTURE_SLACK_MS = 5 * 60_000;

function SessionDateEditor({ value, onChange, busy }: { value: string; onChange: (iso: string) => void; busy: boolean }) {
  const { toast } = useToast();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(toLocalInputValue(value));
  useEffect(() => { if (!editing) setDraft(toLocalInputValue(value)); }, [value, editing]);

  const commit = () => {
    if (draft && !Number.isNaN(new Date(draft).getTime())) {
      const iso = fromLocalInputValue(draft);
      if (Date.parse(iso) > Date.now() + FUTURE_SLACK_MS) toast('A session can’t be dated in the future. Pick today or an earlier date.', 'error');
      else if (iso !== value) onChange(iso);
    }
    setEditing(false);
  };

  if (!editing) {
    return (
      <button type="button" className="cs-date-btn" onClick={() => setEditing(true)} title="Change the session date and time. The session keeps its number." aria-label={`Session date ${fmtDateTime(value)}. Change`} data-testid="session-date" disabled={busy}>
        <IconCalendar />
        <span>{fmtDate(value, { weekday: 'short', month: 'short', day: 'numeric' })} · {fmtTime(value)}</span>
      </button>
    );
  }
  return (
    <input
      type="datetime-local"
      className="cs-date-input"
      value={draft}
      max={toLocalInputValue(new Date().toISOString())}
      autoFocus
      aria-label="Session date and time"
      data-testid="session-date-input"
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); commit(); }
        if (e.key === 'Escape') { setDraft(toLocalInputValue(value)); setEditing(false); }
      }}
    />
  );
}

/* ---------- Page ---------- */

const NO_DREAMS: Dream[] = [];
/** Where the choice between intention items and just the numbers is remembered (this device only). */
const INTENTIONS_KEY = 'dc.session.intentions';

/** Opening another session from a column header starts afresh: nothing typed or decided here carries over. */
export function SessionWorkspacePage() {
  const { dreamerId, sessionId } = useParams();
  return <SessionWorkspace key={`${dreamerId}/${sessionId}`} />;
}

function SessionWorkspace() {
  const params = useParams();
  const id = Number(params.dreamerId);
  const sid = Number(params.sessionId);
  const valid = Number.isInteger(id) && id > 0 && Number.isInteger(sid) && sid > 0;
  const nav = useNavigate();
  const { toast } = useToast();
  const qc = useQueryClient();

  // While the session is being deleted the page stops watching it (the click renders before the delete
  // lands), so the refetch that follows every write never asks for a session that's gone; it keeps
  // showing what it had until it leaves, and the session is then dropped from the cache.
  const [deleting, setDeleting] = useState(false);
  const overview = useOverview(id, { enabled: valid });
  useDummyNotice(overview.data?.dreamer.isDummy);
  const grid = useGrid(id);
  const session = useSession(id, valid && !deleting ? sid : null);
  const dreams = useDreams(id);
  const journal = useJournal(id);
  const intentions = useIntentions(id);
  // Intention items under each row, or just the numbers: one click, remembered on this device.
  const [showIntentions, setShowIntentionsState] = useState<boolean>(() => {
    try { return window.localStorage.getItem(INTENTIONS_KEY) !== 'numbers'; } catch { return true; }
  });
  const setShowIntentions = (v: boolean) => {
    setShowIntentionsState(v);
    try { window.localStorage.setItem(INTENTIONS_KEY, v ? 'intentions' : 'numbers'); } catch { /* the choice just isn't remembered */ }
  };

  const setRating = useSetSessionRating(id);
  const setProgress = useSetSessionProgress(id);
  const updateSession = useUpdateSession(id);
  const deleteSession = useDeleteSession(id);
  const recordSession = useStartSession(id);

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmEmpty, setConfirmEmpty] = useState(false);
  const [confirmComplete, setConfirmComplete] = useState(false);
  const [gridStatus, setGridStatus] = useState<SaveStatus>('idle');
  const [dateBusy, setDateBusy] = useState(false);

  const gridRef = useRef<HTMLDivElement>(null);

  const lastSession = useRef<CoachingSession | undefined>(undefined);
  if (session.data) lastSession.current = session.data;
  const s = deleting ? lastSession.current : session.data;

  // Put the server's answer straight into the cache so the summary and grid update at once. Any column's session
  // can be written to (#187); a session recorded into a blank column joins the grid, and the grid stays in column order.
  const applySession = useCallback((data: CoachingSession) => {
    qc.setQueryData(['dreamer', id, 'session', data.id], data);
    qc.setQueryData<SessionGrid>(['dreamer', id, 'grid'], (g) => {
      if (!g) return g;
      const rest = g.sessions.filter((x) => x.id !== data.id);
      return { ...g, sessions: [...rest, data].sort((a, b) => a.number - b.number) };
    });
  }, [qc, id]);

  // Each grid write reports on its own, so in fast entry a failure is never hidden behind the next save.
  // A value that didn't save stays marked on its cell until it goes through, and Complete sends it again.
  const gridWrites = useRef({ inflight: new Set<Promise<unknown>>(), seq: new Map<string, number>(), failed: new Map<string, () => Promise<unknown>>(), toastedAt: 0 });
  const [gridUnsaved, setGridUnsaved] = useState(0);
  const writeGrid = (key: string, write: () => Promise<CoachingSession>): Promise<CoachingSession> => {
    const w = gridWrites.current;
    const n = (w.seq.get(key) ?? 0) + 1;
    w.seq.set(key, n);
    setGridStatus('saving');
    const settle = () => {
      w.inflight.delete(p);
      setGridUnsaved(w.failed.size);
      if (w.inflight.size === 0) setGridStatus(w.failed.size > 0 ? 'error' : 'saved');
    };
    const p = write().then(
      (data) => {
        applySession(data);
        if (w.seq.get(key) === n) w.failed.delete(key);
        settle();
        return data;
      },
      (e: unknown) => {
        // Only the newest write for a cell counts: an older one failing after it changes nothing.
        if (w.seq.get(key) === n) {
          w.failed.set(key, () => writeGrid(key, write));
          // Once per burst, not once per keystroke: the cells and the status say the rest.
          if (Date.now() - w.toastedAt > 5000) {
            w.toastedAt = Date.now();
            toast(`${errorMessage(e).replace(/\.$/, '')}. That value isn’t saved — it’s marked in the grid so you can try again.`, 'error');
          }
        }
        settle();
        throw e;
      },
    );
    w.inflight.add(p);
    return p;
  };
  // A value typed into a blank column needs a session there first (#187). One at a time, so two quick entries never make
  // two sessions, and each decision sees the one before it: the first moves an empty open session, the next writes into
  // it. A column whose session is on its way is waited for, not asked for again (the server refuses a second anyway).
  const slotQueue = useRef<{ chain: Promise<unknown>; bySlot: Map<number, Promise<number>> }>({ chain: Promise.resolve(), bySlot: new Map() });
  // A value written into the open session here: it is no longer empty, even before the server says so.
  const touchedOpen = useRef(false);
  const sessionInSlot = (slot: number): Promise<number> => {
    const q = slotQueue.current;
    const pending = q.bySlot.get(slot);
    if (pending) return pending;
    const p = q.chain.catch(() => undefined).then(async () => {
      const g = qc.getQueryData<SessionGrid>(['dreamer', id, 'grid']);
      const held = g?.sessions ?? [];
      const there = held.find((x) => x.number === slot);
      if (there) return there.id;
      const open = qc.getQueryData<CoachingSession>(['dreamer', id, 'session', sid]) ?? held.find((x) => x.id === sid) ?? null;
      const what = slotWrite(slot, held, open ? { number: open.number, status: open.status, empty: !touchedOpen.current && !addedHere.current && recordedNothing(open) } : null);
      if (what === 'move') {
        const before = open!.number;
        const data = await updateSession.mutateAsync({ sessionId: sid, slot });
        touchedOpen.current = true;
        applySession(data);
        const blank = data.number - 1 === before ? `Session ${before} stays blank` : `Sessions ${before} to ${data.number - 1} stay blank`;
        toast(`This is now Session ${data.number}. ${blank}, marked missed.`, 'info');
        return data.id;
      }
      const data = await recordSession.mutateAsync({ slot, status: 'completed' });
      applySession(data);
      // Before a session already there, it is dated just before that one, so the latest values stay the latest
      // session's (the server picks the date; #187).
      const after = held.filter((x) => x.number > data.number).sort((a, b) => a.number - b.number)[0];
      toast(`Session ${data.number} recorded, ${after ? `dated just before Session ${after.number}` : 'dated today'}. Open it from its column header to change the date.`, 'info');
      return data.id;
    });
    q.chain = p;
    q.bySlot.set(slot, p);
    // Refused (someone else filled the column a moment ago, or the connection): the grid is fetched again, so the
    // retry finds the session that is there now.
    p.catch(() => qc.invalidateQueries({ queryKey: ['dreamer', id, 'grid'] }));
    // A failure is not kept: the next try asks again. A success is dropped once the grid holds the session.
    p.then(() => { window.setTimeout(() => q.bySlot.delete(slot), 0); }, () => q.bySlot.delete(slot));
    return p;
  };
  const sessionFor = (col: GridTarget) => (col.sessionId != null ? Promise.resolve(col.sessionId) : sessionInSlot(col.slot));
  const markOpen = (col: GridTarget) => { if (col.sessionId === sid) touchedOpen.current = true; };
  // Clearing a blank cell has nothing to clear: no session is made for it.
  const nothingToDo = (col: GridTarget, value: number | null) => col.sessionId == null && value === null;
  const onRating = (col: GridTarget, category: RatingCategory, value: number | null) => {
    if (nothingToDo(col, value)) return Promise.resolve();
    markOpen(col);
    return writeGrid(`${col.slot}:rating-${category}`, () => sessionFor(col).then((sessionId) => setRating.mutateAsync({ sessionId, category, value })));
  };
  const onProgress = (col: GridTarget, dreamId: number, value: number | null) => {
    if (nothingToDo(col, value)) return Promise.resolve();
    markOpen(col);
    return writeGrid(`${col.slot}:progress-${dreamId}`, () => sessionFor(col).then((sessionId) => setProgress.mutateAsync({ sessionId, dreamId, value })));
  };
  /** Waits for every grid value on its way, then sends again any that failed; resolves whether all of them saved. */
  const settleGrid = async () => {
    const w = gridWrites.current;
    if (w.inflight.size === 0 && w.failed.size === 0) return true;
    // Whoever is waiting says what didn't save, so the per-cell toast stays quiet.
    w.toastedAt = Date.now();
    await Promise.allSettled([...w.inflight]);
    if (w.failed.size === 0) return true;
    return Promise.all([...w.failed.values()].map((retry) => retry())).then(() => true, () => false);
  };

  // Typed words the coach hasn't saved are never dropped silently: an intention item or update typed but not added
  // yet, or a change to one not saved. Every box under the grid reports what it holds; completing the session or
  // leaving the page asks first.
  const drafts = useRef(new Map<string, IntentionDraft>());
  const [draftCount, setDraftCount] = useState(0);
  const reportDraft = useCallback((key: string, draft: IntentionDraft | null) => {
    if (draft) drafts.current.set(key, draft);
    else if (!drafts.current.delete(key)) return;
    setDraftCount(drafts.current.size);
  }, []);
  const draftLabels = () => [...drafts.current.values()].map((d) => d.label);
  const hasTyped = () => drafts.current.size > 0;
  const [typedAsk, setTypedAsk] = useState(false);
  const [typedBusy, setTypedBusy] = useState(false);
  /** Adds what's typed and saves the open changes; resolves whether all of it saved (what didn't says why). */
  const saveTyped = async () => (await Promise.all([...drafts.current.values()].map((d) => d.save()))).every(Boolean);
  const discardTyped = () => { for (const d of [...drafts.current.values()]) d.discard(); };
  // Something added on this page makes the session non-empty before the session itself is fetched again.
  const addedHere = useRef(false);
  const onWrote = useCallback(() => { addedHere.current = true; }, []);

  /** A grid value is still on its way, or didn't save. */
  const hasUnsaved = () => {
    const w = gridWrites.current;
    return w.inflight.size > 0 || w.failed.size > 0;
  };
  /** Waits for every grid value on its way and sends again whatever failed. Resolves with what still isn't saved. */
  const settleAll = async (): Promise<string[]> => ((await settleGrid()) ? [] : ['a value in the grid']);

  // Set just before this page navigates away itself (completed, deleted), once nothing is left to ask about.
  const leaving = useRef(false);
  const blocker = useBlocker(({ currentLocation, nextLocation }) => !leaving.current && currentLocation.pathname !== nextLocation.pathname && (hasTyped() || hasUnsaved()));
  const leave = (to: string) => { leaving.current = true; nav(to); };
  // What still hadn't saved when the coach tried to leave: the page asks whether to leave anyway.
  const [leaveUnsaved, setLeaveUnsaved] = useState<string[] | null>(null);
  /** Leaves once everything on its way has saved; otherwise says what hasn't. */
  const finishLeaving = async (b: typeof blocker) => {
    const missing = await settleAll();
    if (b.state !== 'blocked') return;
    if (missing.length === 0) b.proceed();
    else setLeaveUnsaved(missing);
  };
  useEffect(() => {
    if (blocker.state !== 'blocked') { setLeaveUnsaved(null); return; }
    // Typed words get their question first; saves still on their way just get a moment to land.
    if (!hasTyped()) void finishLeaving(blocker);
  }, [blocker.state]);

  // Closing or reloading the tab: let the browser ask while any of that is unsaved.
  const unsavedNow = useRef<() => boolean>(() => false);
  unsavedNow.current = () => hasTyped() || hasUnsaved();
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => { if (qc.isMutating() > 0 || unsavedNow.current()) e.preventDefault(); };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [qc]);

  // A session keeps its column, and so its number, whatever its date (#187).
  const onDate = (iso: string) => {
    setDateBusy(true);
    updateSession.mutate({ sessionId: sid, occurredAt: iso }, {
      onSuccess: (data) => {
        applySession(data);
        // Numbers are the columns, so a date out of their order is allowed, and said (#187).
        const note = dateOrderNote(data.number, data.occurredAt, (grid.data?.sessions ?? []).filter((x) => x.id !== data.id));
        toast(note ? `Session date updated. ${note}` : 'Session date updated.', note ? 'info' : undefined);
      },
      onError: (e) => toast(errorMessage(e), 'error'),
      onSettled: () => setDateBusy(false),
    });
  };

  // Judged like the server does, on what the coach can see: values, notes and focus from before, intention items
  // named and updates written in this session, and reflections staff wrote in it (the dreamer's own words are theirs,
  // not the session's).
  const journalHere = (journal.data ?? []).some((j) => j.sessionId === sid && j.author.role !== 'dreamer');
  const journeyHere = (intentions.data ?? []).some((it) => it.sessionId === sid || it.updates.some((u) => u.sessionId === sid));
  const recordedNothing = (x: CoachingSession) => Object.keys(x.ratings).length === 0 && Object.keys(x.progress).length === 0 && !x.notes.trim() && !x.focus.trim()
    && x.actionsCreated === 0 && x.updatesAdded === 0 && !journeyHere && !journalHere;
  const nothingRecorded = !!s && recordedNothing(s) && gridUnsaved === 0 && gridStatus !== 'saving';
  const isEmpty = nothingRecorded && draftCount === 0;

  // A number out of range is never sent, so completing would quietly leave it out. Pressing Complete isn't
  // moving on from its cell (which would put the last value back): the cell keeps the number and its hint,
  // and completing waits while a toast says which cell to fix.
  const outOfRangeCell = () => gridRef.current?.querySelector<HTMLInputElement>('input[data-out-of-range]') ?? null;
  const keepOutOfRange = (e: MouseEvent) => { const cell = outOfRangeCell(); if (cell && cell === document.activeElement) e.preventDefault(); };
  const refuseOutOfRange = () => {
    const cell = outOfRangeCell();
    if (!cell) return false;
    const key = cell.dataset.csCell ?? '';
    const rating = key.startsWith('rating-') ? (key.slice('rating-'.length) as RatingCategory) : null;
    const name = rating ? CATEGORY_META[rating]?.label : dreamList.find((d) => key === `progress-${d.id}`)?.title;
    const range = rating ? `${RATING_MIN} to ${RATING_MAX}` : `${PROGRESS_MIN} to ${PROGRESS_MAX}`;
    toast(`${name ?? 'A value in the grid'}: enter ${range}, or clear it.`, 'error');
    cell.focus({ preventScroll: true });
    cell.select();
    cell.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
    return true;
  };

  const [finishing, setFinishing] = useState(false);
  const finishingRef = useRef(false);
  const complete = async ({ anyway = false, confirmed = false, typed }: { anyway?: boolean; confirmed?: boolean; typed?: 'save' | 'discard' } = {}) => {
    if (!s || finishingRef.current) return;
    if (refuseOutOfRange()) return;
    if (hasTyped()) {
      if (!typed) { setTypedAsk(true); return; }
      if (typed === 'save') {
        setTypedBusy(true);
        const ok = await saveTyped();
        setTypedBusy(false);
        setTypedAsk(false);
        // What didn't save keeps its words and says why; the session stays open.
        if (!ok) { toast('Not everything typed could be saved, so the session is still open.', 'error'); return; }
      } else {
        discardTyped();
        setTypedAsk(false);
      }
    }
    finishingRef.current = true;
    setFinishing(true);
    try {
      // Everything on its way lands first and anything that failed goes again: the record is never completed
      // without it. Only then is it clear whether anything was recorded.
      const missing = await settleAll();
      if (missing.length > 0) { toast(`${unsavedList(missing)} didn’t save, so the session is still open. Check your connection and try again.`, 'error'); return; }
      const latest = qc.getQueryData<CoachingSession>(['dreamer', id, 'session', sid]) ?? s;
      // An empty session would still count as a session run (and the dreamer as seen), so ask first.
      if (!anyway && !addedHere.current && recordedNothing(latest)) { setConfirmEmpty(true); return; }
      setConfirmEmpty(false);
      // Completing ends the session for the dreamer too, so one look at what is filled in comes first.
      if (!anyway && !confirmed) { setConfirmComplete(true); return; }
      setConfirmComplete(false);
      updateSession.mutate(
        { sessionId: sid, status: 'completed' },
        {
          onSuccess: (data) => { applySession(data); toast(`Session ${data.number} completed.`); leave(staffDreamerPath(id, 'sessions')); },
          onError: (e) => toast(errorMessage(e), 'error'),
        },
      );
    } finally {
      finishingRef.current = false;
      setFinishing(false);
    }
  };

  // Leaving with typed words: the same question, then carry on once everything has saved (or stay).
  const leaveWithTyped = async (choice: 'save' | 'discard' | 'stay') => {
    if (blocker.state !== 'blocked') return;
    if (choice === 'stay') { blocker.reset(); return; }
    if (choice === 'discard') discardTyped();
    else {
      setTypedBusy(true);
      const ok = await saveTyped();
      setTypedBusy(false);
      if (!ok) { blocker.reset(); toast('Not everything typed could be saved, so you’re still on this page.', 'error'); return; }
    }
    await finishLeaving(blocker);
  };
  const reopen = () => {
    updateSession.mutate({ sessionId: sid, status: 'in_progress' }, {
      onSuccess: (data) => { applySession(data); toast('Session reopened.'); },
      onError: (e) => toast(errorMessage(e), 'error'),
    });
  };
  const remove = () => {
    setDeleting(true);
    deleteSession.mutate(sid, {
      onSuccess: () => {
        setConfirmDelete(false); setConfirmEmpty(false); toast('Session deleted.', 'info'); leave(staffDreamerPath(id));
        qc.removeQueries({ queryKey: ['dreamer', id, 'session', sid], exact: true });
      },
      onError: (e) => { setDeleting(false); setConfirmDelete(false); setConfirmEmpty(false); toast(errorMessage(e), 'error'); },
    });
  };

  /* ---- derived ---- */
  // The grid is a worksheet: sessions in order, empty columns for the ones to come, remembered per dreamer.
  const worksheet = useMemo(() => ({ storageKey: worksheetStorageKey(id) }), [id]);
  // The grid's dream rows, in the server's order: focus dreams, then dreams out of focus that hold a session value
  // or an intention item.
  const dreamList = useMemo(() => grid.data?.dreams ?? [], [grid.data?.dreams]);
  const focusRows = useMemo(() => dreamList.filter((d) => d.isFocus), [dreamList]);
  const rowDreams = useMemo(() => new Set(dreamList.map((d) => d.id)), [dreamList]);
  const dreamActions = useDreamActions(id, 'staff');

  // Sessions arrive oldest → newest. The previous session is the last completed one before this column.
  const previousSession = useMemo(() => {
    if (!grid.data || !s) return null;
    const all = grid.data.sessions;
    const idx = all.findIndex((x) => x.id === s.id);
    const before = (idx >= 0 ? all.slice(0, idx) : all.filter((x) => x.id !== s.id)).filter((x) => x.status === 'completed');
    return before[before.length - 1] ?? null;
  }, [grid.data, s]);

  // A new conversation starts with the CARE ratings, so the cursor waits in the first empty one —
  // on a laptop only: on a phone or tablet it would pop up the keyboard before anyone asked.
  const autoFocused = useRef(false);
  useEffect(() => {
    if (autoFocused.current || !s || !grid.data || !overview.data) return;
    autoFocused.current = true;
    if (s.status !== 'in_progress' || !window.matchMedia('(pointer: fine)').matches) return;
    const first = CARE_CATEGORIES.find((c) => s.ratings[c] == null);
    if (first) gridRef.current?.querySelector<HTMLInputElement>(`input[data-cs-slot="${s.number}"][data-cs-cell="rating-${first}"]`)?.focus({ preventScroll: true });
  }, [s, grid.data, overview.data]);

  // What this session holds, for the short summary before completing.
  const careCount = s ? CARE_CATEGORIES.filter((c) => s.ratings[c] != null).length : 0;
  const progressCount = s ? focusRows.filter((d) => s.progress[d.id] != null).length : 0;
  const sessionJourney = useMemo(() => {
    const list = intentions.data ?? [];
    return {
      named: list.filter((it) => it.sessionId === sid).length,
      updates: list.reduce((n, it) => n + it.updates.filter((u) => u.sessionId === sid).length, 0),
    };
  }, [intentions.data, sid]);
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const summary: { label: string; done: boolean; state: string; testId: string }[] = [
    { label: 'CARE ratings', done: careCount === CARE_CATEGORIES.length, state: careCount === CARE_CATEGORIES.length ? 'All filled in' : careCount > 0 ? `${careCount} of ${CARE_CATEGORIES.length} filled in` : 'Not filled in', testId: 'summary-care' },
    { label: 'Dream progress', done: focusRows.length > 0 && progressCount === focusRows.length, state: focusRows.length === 0 ? 'No focus dreams' : progressCount === focusRows.length ? 'All filled in' : progressCount > 0 ? `${progressCount} of ${focusRows.length} filled in` : 'Not filled in', testId: 'summary-dreams' },
    { label: 'Commitment', done: s?.ratings.commitment != null, state: s?.ratings.commitment != null ? 'Filled in' : 'Not filled in', testId: 'summary-commitment' },
    { label: 'Follow Through', done: s?.ratings.follow_through != null, state: s?.ratings.follow_through != null ? 'Filled in' : 'Not filled in', testId: 'summary-follow_through' },
    { label: 'Satisfaction', done: s?.ratings.satisfaction != null, state: s?.ratings.satisfaction != null ? 'Filled in' : 'Not filled in', testId: 'summary-satisfaction' },
    {
      label: 'Intention items',
      done: sessionJourney.named + sessionJourney.updates > 0,
      state: [sessionJourney.named > 0 && `${plural(sessionJourney.named, 'item', 'items')} named`, sessionJourney.updates > 0 && plural(sessionJourney.updates, 'update', 'updates')].filter(Boolean).join(' · ') || 'None named or updated',
      testId: 'summary-intentions',
    },
  ];
  const allFilled = summary.every((x) => x.done);
  const isCompleted = s?.status === 'completed';
  // Every cell can be changed where it is, completed sessions included: there is no separate edit step (#187).
  const editable = !!s;

  /* ---- states ---- */
  if (!valid) {
    return (
      <div className="page">
        <div className="callout callout-muted"><IconInfo /><span>That session link doesn’t look right. <Link to="/coach">Back to my dreamers</Link></span></div>
      </div>
    );
  }
  if (overview.isLoading || session.isLoading || grid.isLoading) return <LoadingPage label="Opening the session…" />;
  const err = session.error ?? overview.error ?? grid.error;
  if (err || !s || !overview.data || !grid.data) {
    return (
      <div className="page">
        <Link to={staffDreamerPath(id)} className="cs-back"><IconArrowLeft /> Back</Link>
        <div className="callout callout-muted" role="alert" style={{ marginTop: 12 }}>
          <IconInfo />
          <span>{err ? errorMessage(err) : 'Session not found.'} <Link to={staffDreamerPath(id, 'sessions')}>See all sessions</Link></span>
        </div>
      </div>
    );
  }

  const dreamer = overview.data.dreamer;
  const busy = updateSession.isPending || deleteSession.isPending;
  const typedLabels = draftCount > 0 ? draftLabels() : [];

  return (
    <div className="page page-wide cs-page" data-testid="session-workspace" data-session-status={s.status}>
      {/* ---------- header ---------- */}
      <header className="cs-head">
        <Link to={staffDreamerPath(id)} className="cs-back" data-testid="session-back"><IconArrowLeft /> {dreamer.name}</Link>
        <div className="cs-head-row">
          <div className="cs-head-who">
            <Avatar initials={dreamer.initials} size="lg" />
            <div className="cs-head-text">
              <h1 className="cs-title">{dreamer.name}{dreamer.isDummy && <> <DummyTag /></>}</h1>
              {dreamer.about && <div className="cs-about muted small">{dreamer.about}</div>}
              <div className="cs-head-meta">
                <span className="cs-session-label">Session {s.number}</span>
                <span className="cs-sep" aria-hidden>·</span>
                <SessionDateEditor value={s.occurredAt} onChange={onDate} busy={dateBusy} />
                <Chip className={isCompleted ? 'chip-success' : 'chip-warning'} data-testid="session-status">{isCompleted ? 'Completed' : 'In progress'}</Chip>
                {/* Beside the status rather than over the grid (DECISIONS #183), with the save state after it. */}
                <Button variant="ghost" size="sm" className="cs-grid-toggle" onClick={() => setShowIntentions(!showIntentions)} aria-pressed={showIntentions} data-testid="grid-intentions-toggle"
                  title={showIntentions ? 'Fold the intention items away and see only the ratings and percentages' : 'Show the intention items under each dream and area'}>
                  {showIntentions ? 'Just the numbers' : 'Show intentions'}
                </Button>
                <SaveIndicator status={gridStatus} testId="grid-save-status" />
              </div>
            </div>
          </div>
          <div className="cs-head-actions">
            {/* A phone or tablet has no second window to share: Present opens in place and its Back link returns here. */}
            {isTouch() ? (
              <Link className="btn btn-secondary" to={presentPath(id, sid)} data-testid="session-present"><IconPresent /> Present</Link>
            ) : (
              <a className="btn btn-secondary" href={presentPath(id, sid)} target="_blank" rel="noopener noreferrer" data-testid="session-present" title="Open the presentation view in a new tab for screen sharing">
                <IconPresent /> Present<span className="sr-only"> (opens in a new tab)</span>
              </a>
            )}
            {isCompleted ? (
              <Button variant="secondary" onClick={reopen} loading={updateSession.isPending} data-testid="session-reopen"><IconRotate /> Reopen</Button>
            ) : (
              <Button variant="primary" onMouseDown={keepOutOfRange} onClick={() => void complete()} loading={finishing || updateSession.isPending} data-testid="session-complete"><IconCheck /> Complete session</Button>
            )}
          </div>
        </div>
        {!isCompleted && isEmpty && (
          <div className="cs-new-note split" data-testid="session-new-note">
            <span className="split-text">Session {s.number} has started. Nothing is recorded yet.</span>
            <span className="split-actions">
              <button type="button" className="cs-text-btn cs-discard" onClick={() => setConfirmDelete(true)} data-testid="session-delete"><IconTrash /> Started by mistake? Discard it</button>
            </span>
          </div>
        )}
      </header>

      {/* The focus and notes of the session before, when it still has them from before intention items. */}
      {previousSession && <PreviousSessionRecap session={previousSession} />}

      <div className="cs-main">
        <div ref={gridRef} className="cs-anchor" data-testid="section-grid">
        <Card className="cs-card cs-grid-card">
          {/* No heading and no bar: the grid speaks for itself, and any number in it is changed where it is (#187). */}
          <IntentionDrafts.Provider value={reportDraft}>
            <SessionGridView
              grid={grid.data}
              dreamerRef={id}
              currentSessionId={sid}
              editable={editable}
              showDeltas
              onRating={onRating}
              onProgress={onProgress}
              // Another session's header opens it here, with its own date and status (#187).
              onSelectSession={(other) => { if (other !== sid) nav(sessionPath(id, other)); }}
              worksheet={worksheet}
              rowExtra={showIntentions && intentions.data ? (subject, label) => {
                const list = intentionsFor(intentions.data!, subject, rowDreams);
                return list.length || editable
                  // Words can be changed whatever the session's status (#185); adding and marking follow the grid.
                  ? <IntentionList dreamerRef={id} intentions={list} subject={subject} subjectLabel={label} sessionId={sid} canWrite={editable} canEdit onWrote={onWrote} />
                  : null;
              } : undefined}
            />
          </IntentionDrafts.Provider>
          <div className="cs-focus-row">
            <Button variant="ghost" size="sm" onClick={() => dreamActions.open({ kind: 'focus' })} data-testid="session-focus-dreams"><IconStar /> Choose focus dreams</Button>
            <span className="muted small">The dream rows are {focusRows.length === 0 ? 'the focus dreams' : `the ${focusRows.length === 1 ? 'focus dream' : `${focusRows.length} focus dreams`}`}{dreamList.length > focusRows.length ? ', plus earlier dreams that still hold a value or an intention item' : ''}.</span>
          </div>
          <DreamDialogs actions={dreamActions} dreams={dreams.data ?? NO_DREAMS} onAdded={() => toast('Dream added.', 'success')} />
          <p className="cs-hint muted small" data-testid="grid-hint">
            <span className="cs-hint-keys">Type a number, then <span className="kbd">Enter</span> or <span className="kbd">↓</span> moves down, <span className="kbd">←</span> <span className="kbd">→</span> to the next session. </span>
            <span className="cs-hint-touch">Tap a cell to enter a number. </span>
            Changes save instantly, in any session. A missed meeting leaves its column blank: type into the next one. The small figure beside a number is the change since the session before (pts = percentage points).
            {showIntentions && ' Under each row: + is an intention item you’ll check in on next time, − one kept for the record, ✓ one that’s done. Click the mark to switch between + and −.'}
          </p>
          {editable && showIntentions && (
            <p className="cs-hint cs-hint-keys muted small" data-testid="intention-keys-hint">
              In a new intention: <span className="kbd">Enter</span> adds it and the cursor waits for the next one; <span className="kbd">Shift</span> + <span className="kbd">Enter</span> adds it and starts an update beside it.
              {' '}In an update: <span className="kbd">Enter</span> saves, <span className="kbd">Shift</span> + <span className="kbd">Enter</span> saves and starts another, <span className="kbd">Esc</span> lets go.
            </p>
          )}
          {/* What this session held before intention items took the place of notes and a focus line: kept, read-only. */}
          {(s.focus.trim() || s.notes.trim()) && (
            <div className="cs-before" data-testid="session-before">
              {s.focus.trim() && <div className="cs-recap-focus" data-testid="session-old-focus"><span className="cs-recap-label">Focus from before</span><span>{s.focus}</span></div>}
              <NotesFromBefore notes={s.notes} />
            </div>
          )}
          {/* The conversation ends here, far below the header's button. */}
          {!isCompleted && (
            <div className="cs-notes-foot">
              <Button variant="primary" onMouseDown={keepOutOfRange} onClick={() => void complete()} loading={finishing || updateSession.isPending} data-testid="session-complete-end"><IconCheck /> Complete session</Button>
            </div>
          )}
        </Card>
        </div>
      </div>

      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={remove}
        title="Delete this session?"
        body="Nothing has been recorded yet, so this only removes the empty session. You can start a new one any time."
        confirmLabel="Delete session"
        danger
        loading={deleteSession.isPending}
      />

      <Modal
        open={confirmComplete}
        onClose={() => setConfirmComplete(false)}
        title={`Complete session ${s.number} with ${dreamer.name.split(' ')[0]}?`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmComplete(false)} data-testid="complete-cancel">Keep working</Button>
            <Button variant="primary" onClick={() => void complete({ confirmed: true })} loading={finishing || updateSession.isPending} data-testid="complete-confirm"><IconCheck /> Complete session</Button>
          </>
        }
      >
        <div className="stack" data-testid="complete-summary">
          <ul className="cs-finish">
            {summary.map((x) => (
              <li key={x.label} className={x.done ? 'is-done' : 'is-open'} data-testid={x.testId}>
                <span className="cs-finish-mark" aria-hidden>{x.done ? <IconCheck /> : '–'}</span>
                <span className="cs-finish-label">{x.label}</span>
                <span className="cs-finish-state">{x.state}</span>
              </li>
            ))}
          </ul>
          <p className="muted small">
            {allFilled ? 'Everything is filled in.' : 'It’s fine to complete with gaps.'} The session then shows as completed for {dreamer.name.split(' ')[0]}. You can reopen it later to change anything.
          </p>
        </div>
      </Modal>

      <Modal
        open={confirmEmpty}
        onClose={() => setConfirmEmpty(false)}
        title="Complete an empty session?"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmEmpty(false)} data-testid="complete-empty-cancel">Keep working</Button>
            <Button variant="danger" onClick={remove} loading={deleteSession.isPending} disabled={busy} data-testid="complete-empty-delete"><IconTrash /> Delete instead</Button>
            <Button variant="primary" onClick={() => void complete({ anyway: true })} loading={finishing || updateSession.isPending} disabled={busy} data-testid="complete-empty-confirm">Complete anyway</Button>
          </>
        }
      >
        <p style={{ color: 'var(--ink-2)' }}>Nothing has been recorded in this session yet. Complete it anyway? It will count as a session held. If it didn’t happen, delete it instead.</p>
      </Modal>

      <Modal
        open={(typedAsk || blocker.state === 'blocked') && typedLabels.length > 0}
        onClose={() => (blocker.state === 'blocked' ? void leaveWithTyped('stay') : setTypedAsk(false))}
        title={typedQuestion(typedLabels, blocker.state === 'blocked' ? 'leaving' : 'completing')}
        footer={blocker.state === 'blocked' ? (
          <>
            <Button variant="secondary" onClick={() => void leaveWithTyped('stay')} disabled={typedBusy} data-testid="draft-action-cancel">Stay</Button>
            <Button variant="ghost" onClick={() => void leaveWithTyped('discard')} disabled={typedBusy} data-testid="draft-action-discard">Discard</Button>
            <Button variant="primary" onClick={() => void leaveWithTyped('save')} loading={typedBusy} data-testid="draft-action-add">Save and leave</Button>
          </>
        ) : (
          <>
            <Button variant="secondary" onClick={() => setTypedAsk(false)} disabled={typedBusy || busy} data-testid="draft-action-cancel">Cancel</Button>
            <Button variant="ghost" onClick={() => void complete({ typed: 'discard' })} disabled={typedBusy || busy} data-testid="draft-action-discard">Discard</Button>
            <Button variant="primary" onClick={() => void complete({ typed: 'save' })} loading={typedBusy || finishing || updateSession.isPending} data-testid="draft-action-add">Save and complete</Button>
          </>
        )}
      >
        <p style={{ color: 'var(--ink-2)' }}>
          {typedLabels.length === 1 ? 'It’s typed in a box under the grid but isn’t saved yet' : 'They’re typed in boxes under the grid but aren’t saved yet'}, so {dreamer.name.split(' ')[0]} won’t see {typedLabels.length === 1 ? 'it' : 'them'}.
        </p>
      </Modal>

      <Modal
        open={blocker.state === 'blocked' && leaveUnsaved != null}
        onClose={() => blocker.reset?.()}
        title="Leave without saving everything?"
        footer={
          <>
            <Button variant="secondary" onClick={() => blocker.reset?.()} data-testid="leave-unsaved-stay">Stay</Button>
            <Button variant="danger" onClick={() => blocker.proceed?.()} data-testid="leave-unsaved-leave">Leave anyway</Button>
          </>
        }
      >
        <p style={{ color: 'var(--ink-2)' }}>{unsavedList(leaveUnsaved ?? [])} didn’t save. Stay to try again once the connection is back, or leave without it.</p>
      </Modal>
    </div>
  );
}

/* ---------- The previous session's focus and notes, from before intention items: one small line, opened on demand ---------- */

function PreviousSessionRecap({ session: p }: { session: CoachingSession }) {
  const [open, setOpen] = useState(false);
  const focus = p.focus.trim();
  const notes = p.notes.trim();
  if (!focus && !notes) return null;
  const what = focus && notes ? 'focus and notes' : focus ? 'focus' : 'notes';
  return (
    <div className="cs-recap" data-testid="previous-session-recap">
      <button type="button" className="cs-text-btn cs-recap-toggle" onClick={() => setOpen((v) => !v)} aria-expanded={open} data-testid="previous-session-toggle">
        {open ? `Hide Session ${p.number}’s ${what}` : `Session ${p.number}’s ${what} · ${fmtDate(p.occurredAt)}`}
      </button>
      {open && (
        <>
          {focus && (
            <div className="cs-recap-focus" data-testid="previous-session-focus">
              <span className="cs-recap-label">Focus</span>
              <span>{p.focus}</span>
            </div>
          )}
          {notes && <div className="cs-recap-notes" data-testid="previous-session-notes">{notes}</div>}
        </>
      )}
    </div>
  );
}
