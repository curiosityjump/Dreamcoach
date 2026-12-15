/**
 * Intention items and their updates (owner decisions #177, #179): the journey toward a dream or a rating area. In a
 * coaching session they sit under each row of the grid (and under a last "Other" row when they belong to neither); on
 * a dream's page and in a session record they are read (and, for the dreamer on their dream's page, added to).
 *
 * Each item is one line: its mark ("+" active, "−" inactive, "✓" done), its words, an optional timeline chip, and its
 * updates to the right, each after a small "→". Updates wrap whole onto the next line (an update is never split across
 * two lines unless it alone is wider than the line), and the most recent one is bold. Active items come first, then
 * done ones, then inactive ones (dimmed).
 *
 * Keys, in a row's new-intention box: Enter adds the item and stays in the (now empty) box for the next one; Shift +
 * Enter adds it and opens an update beside it (on an empty box, an update on the row's last active item). In an
 * update: Enter saves and goes back to the row's box, Shift + Enter saves and starts another, Escape lets go.
 *
 * Anyone who can see an item can mark it, set its timeline and add an update; only whoever wrote an item or an update
 * can change or remove it (the server holds the same rules).
 */
import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import type { Intention, IntentionUpdate } from '@/api/intentionHooks';
import type { RatingCategory } from '@shared/care';
import { useAuth } from '@/auth/AuthContext';
import { errorMessage } from '@/api/client';
import type { DreamerRef } from '@/api/hooks';
import { useAddIntentionUpdate, useCreateIntention, useDeleteIntention, useDeleteIntentionUpdate, useEditIntentionUpdate, useUpdateIntention, type IntentionSubject } from '@/api/intentionHooks';
import { useToast } from '@/components/toast';
import { CategoryChip, ConfirmDialog, PrivateChip } from '@/components/ui';
import { IconCalendar, IconCheck, IconEdit, IconTrash } from '@/components/icons';
import { fmtDate, firstName } from '@/lib/format';
import { DreamButton } from '@/features/dreams/DreamEditor';
import { ActionTimelineLine, ActionTimelinePicker } from './ActionTimeline';

const STATUS_RANK: Record<Intention['status'], number> = { active: 0, completed: 1, archived: 2 };

/** Active ones first, then done, then inactive; each group in the order they were named. */
export function orderIntentions(list: Intention[]): Intention[] {
  return [...list].sort((a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] || a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt) || a.id - b.id);
}

export const subjectKey = (s: IntentionSubject) => (s.dreamId != null ? `dream-${s.dreamId}` : s.category != null ? `cat-${s.category}` : 'other');

/**
 * The items under one subject. A dream takes the items on it. An area takes the items on it that have no dream with a
 * row of their own (`rowDreams`, the session grid's dream rows; without it, those with no dream at all). "Other" takes
 * whatever is left: no area, and no dream with a row.
 */
export const intentionsFor = (all: Intention[], s: IntentionSubject, rowDreams?: ReadonlySet<number>) => {
  const homeless = (i: Intention) => i.dreamId == null || (rowDreams != null && !rowDreams.has(i.dreamId));
  if (s.dreamId != null) return all.filter((i) => i.dreamId === s.dreamId);
  if (s.category != null) return all.filter((i) => i.category === s.category && homeless(i));
  return all.filter((i) => i.category == null && homeless(i));
};

/** "Session 4", "This session", or the day — where a piece of the journey was written. */
function whereLabel(x: { sessionId: number | null; sessionNumber: number | null; createdAt: string }, currentSessionId: number | null | undefined) {
  if (x.sessionId != null && x.sessionId === currentSessionId) return 'This session';
  if (x.sessionNumber != null) return `Session ${x.sessionNumber}`;
  return fmtDate(x.createdAt);
}

const markOf = (status: Intention['status']) =>
  status === 'active' ? { sym: '+', word: 'active', tip: 'Active: we check in on it next time' }
  : status === 'completed' ? { sym: '✓', word: 'done', tip: 'Done' }
  : { sym: '−', word: 'inactive', tip: 'Inactive: kept as part of the journey' };

const INTENTION_TITLE_MAX = 300;
const INTENTION_UPDATE_MAX = 2000;

/* ---------- Typed words that aren't saved yet ---------- */

/** Something typed in a box and not added or saved yet: the session page asks before completing or leaving. */
export interface IntentionDraft { label: string; save: () => Promise<boolean>; discard: () => void }
/** Where boxes report what they hold (the session workspace listens; elsewhere nobody does). */
export const IntentionDrafts = createContext<((key: string, draft: IntentionDraft | null) => void) | null>(null);

/**
 * A one-line text box. Enter submits (Shift + Enter too, saying so), Escape lets go. While it saves it stays focused
 * (read-only rather than disabled), so the cursor is still there for the next one.
 */
function QuickAdd({ placeholder, label, onSubmit, onEmptyShift, testId, autoFocus, onCancel, initial = '', maxLength, inputRef, className = '' }: {
  placeholder: string; label: string;
  /** Resolves whether it saved; the box is emptied when it did. */
  onSubmit: (text: string, shift: boolean) => Promise<boolean>;
  /** Shift + Enter on an empty box. */
  onEmptyShift?: () => void;
  testId: string; autoFocus?: boolean; initial?: string;
  /** Escape, or leaving the box empty. */
  onCancel?: (how: 'escape' | 'blur') => void;
  /** What the server takes: an item is a few words (300), an update a little more (2,000). */
  maxLength: number;
  inputRef?: RefObject<HTMLInputElement | null>;
  className?: string;
}) {
  const [text, setText] = useState(initial);
  const [busy, setBusy] = useState(false);
  const ownRef = useRef<HTMLInputElement>(null);
  const ref = inputRef ?? ownRef;
  const report = useContext(IntentionDrafts);
  const key = useId();
  const submitRef = useRef<(shift: boolean) => Promise<boolean>>(async () => true);
  const submit = async (shift: boolean) => {
    const t = text.trim();
    if (!t) return true;
    if (busy) return false;
    setBusy(true);
    const ok = await onSubmit(t, shift);
    setBusy(false);
    if (ok) setText('');
    return ok;
  };
  submitRef.current = submit;
  // Words typed and not yet added (or changed and not yet saved) are reported, so nothing is dropped quietly.
  const dirty = text.trim() !== '' && text.trim() !== initial.trim();
  useEffect(() => {
    if (!report) return;
    report(key, dirty ? { label: text.trim(), save: () => submitRef.current(false), discard: () => { setText(initial); onCancel?.('blur'); } } : null);
  }, [report, key, dirty, text]);
  useEffect(() => () => report?.(key, null), [report, key]);
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!text.trim()) { if (e.shiftKey) onEmptyShift?.(); return; }
      void submit(e.shiftKey);
    } else if (e.key === 'Escape' && onCancel) { e.preventDefault(); e.stopPropagation(); setText(initial); onCancel('escape'); }
  };
  return (
    <input
      ref={ref}
      type="text"
      className={`int-input ${className}`}
      value={text}
      placeholder={placeholder}
      aria-label={label}
      maxLength={maxLength}
      autoFocus={autoFocus}
      readOnly={busy}
      aria-busy={busy || undefined}
      data-testid={testId}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={onKeyDown}
      onBlur={() => { if (!text.trim() && onCancel) onCancel('blur'); }}
    />
  );
}

/* ---------- A list under one dream, area or "Other" ---------- */

export interface IntentionListProps {
  dreamerRef: DreamerRef;
  intentions: Intention[];
  subject: IntentionSubject;
  /** What the items are about, for labels ("Swim twice a week", "Energy", "Other"). */
  subjectLabel: string;
  /** New items and updates are recorded in this session (the live workspace). */
  sessionId?: number | null;
  /** Whether the viewer may add, mark and update here. */
  canWrite: boolean;
  /** Shown when there is nothing yet and nothing can be added. */
  emptyText?: string;
  /** Called after an item or an update was added here. */
  onWrote?: () => void;
}

/** The intention items under one dream or area, with their updates to the right and the ways to add to them. */
export function IntentionList({ dreamerRef, intentions, subject, subjectLabel, sessionId, canWrite, emptyText, onWrote }: IntentionListProps) {
  const { toast } = useToast();
  const create = useCreateIntention(dreamerRef);
  const ordered = useMemo(() => orderIntentions(intentions), [intentions]);
  const key = subjectKey(subject);
  const newRef = useRef<HTMLInputElement>(null);
  // The one item with an update box open beside it, if any.
  const [updating, setUpdating] = useState<number | null>(null);
  const backToNew = () => window.requestAnimationFrame(() => newRef.current?.focus({ preventScroll: true }));

  const add = async (title: string, shift: boolean) => {
    try {
      const made = await create.mutateAsync({ title, ...(subject.dreamId != null ? { dreamId: subject.dreamId } : subject.category != null ? { category: subject.category } : {}), sessionId: sessionId ?? null });
      onWrote?.();
      if (made === null) toast('Added. It’s under a dream only you can see, so it’s hidden while private entries are.', 'info');
      else if (shift) setUpdating(made.id);
      return true;
    } catch (e) { toast(errorMessage(e), 'error'); return false; }
  };
  // Shift + Enter on an empty box: an update on the row's last active item (or its last item).
  const updateLast = () => {
    const target = [...ordered].reverse().find((it) => it.status === 'active') ?? ordered[ordered.length - 1];
    if (target) setUpdating(target.id);
  };
  // Saved or Escape: back to the row's new-intention box. Left empty by moving elsewhere: the cursor stays where it went.
  const onUpdateDone = (next: 'row' | 'escape' | 'blur') => {
    setUpdating(null);
    if (canWrite && next !== 'blur') backToNew();
  };

  if (!ordered.length && !canWrite) return emptyText ? <p className="int-empty muted small" data-testid={`intentions-${key}`}>{emptyText}</p> : null;
  return (
    <div className="int-list" data-testid={`intentions-${key}`}>
      {ordered.length > 0 && (
        <ul className="int-items" aria-label={`Intention items: ${subjectLabel}`}>
          {ordered.map((it) => (
            <IntentionItem key={it.id} dreamerRef={dreamerRef} intention={it} sessionId={sessionId} canWrite={canWrite}
              updating={updating === it.id} onStartUpdate={() => setUpdating(it.id)} onUpdateDone={onUpdateDone} onWrote={onWrote} />
          ))}
        </ul>
      )}
      {canWrite && (
        <div className="int-new">
          <span className="int-mark int-mark-new" aria-hidden>+</span>
          <QuickAdd inputRef={newRef} placeholder="New intention… Enter to add" label={`New intention item for ${subjectLabel}`} onSubmit={add} onEmptyShift={updateLast}
            testId={`intention-new-${key}`} maxLength={INTENTION_TITLE_MAX} />
        </div>
      )}
    </div>
  );
}

/** What a page around an item can add to its one line (the dreamer's list and the staff tab; the session needs none). */
export interface IntentionItemExtras {
  /** Small things after the title: the dream or area it is about, a "details" toggle. */
  context?: ReactNode;
  /** A full-width part under the line: its details, or a fuller edit form. */
  below?: ReactNode;
  /** Replaces the line while a fuller edit form is open (shown in `below`). */
  hideLine?: boolean;
  /** An options menu in place of the small change/remove tools. */
  menu?: ReactNode;
  /** Takes over marking (+, −, done), e.g. to say so in a toast with an Undo. `control` is what was pressed. */
  onSetStatus?: (status: Intention['status'], control: 'mark' | 'done') => void;
  /** A change made from outside the line is on its way. */
  busy?: boolean;
  /** Extra words for the hover title (when it was done or made inactive). */
  metaExtra?: string;
}

/**
 * One intention item on one line: its mark, its words, its timeline chip and its updates to the right. The session
 * grid, a dream's page, the dreamer's list and the staff tab all use this row.
 */
export function IntentionItem({ dreamerRef, intention: it, sessionId, canWrite, updating, onStartUpdate, onUpdateDone, onWrote, extras }: {
  dreamerRef: DreamerRef; intention: Intention; sessionId?: number | null; canWrite: boolean;
  updating: boolean; onStartUpdate: () => void; onUpdateDone: (next: 'row' | 'escape' | 'blur') => void; onWrote?: () => void;
  extras?: IntentionItemExtras;
}) {
  const { toast } = useToast();
  const { auth } = useAuth();
  const me = auth?.user.id;
  const update = useUpdateIntention(dreamerRef);
  const remove = useDeleteIntention(dreamerRef);
  const addUpdate = useAddIntentionUpdate(dreamerRef);
  const [editing, setEditing] = useState(false);
  const [picking, setPicking] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const mine = canWrite && it.createdBy.id === me;
  const by = it.createdBy.id === me ? 'you' : firstName(it.createdBy.name);
  const mark = markOf(it.status);
  const where = whereLabel(it, sessionId);
  const named = it.sessionId != null ? (where === 'This session' ? 'in this session' : `in ${where}`) : `on ${fmtDate(it.createdAt)}`;
  const meta = `${it.status === 'completed' ? 'Done' : it.status === 'archived' ? 'Inactive' : 'Active'}${extras?.metaExtra ? ` ${extras.metaExtra}` : ''} · named ${named} by ${by}`;
  const pending = update.isPending || !!extras?.busy;

  const setStatus = (status: Intention['status'], control: 'mark' | 'done') => {
    if (extras?.onSetStatus) extras.onSetStatus(status, control);
    else update.mutate({ intentionId: it.id, status }, { onError: (e) => toast(errorMessage(e), 'error') });
  };
  // One click between + and −; a done item goes back to +.
  const toggle = () => setStatus(it.status === 'active' ? 'archived' : 'active', 'mark');
  const rename = async (title: string) => {
    try { await update.mutateAsync({ intentionId: it.id, title }); setEditing(false); return true; } catch (e) { toast(errorMessage(e), 'error'); return false; }
  };
  const add = async (body: string, shift: boolean) => {
    try {
      await addUpdate.mutateAsync({ intentionId: it.id, body, sessionId: sessionId ?? null });
      onWrote?.();
      // Shift + Enter keeps the box open (and emptied) for another; Enter goes back to the row's new-intention box.
      if (!shift) onUpdateDone('row');
      return true;
    } catch (e) { toast(errorMessage(e), 'error'); return false; }
  };
  const doRemove = () => remove.mutate(it.id, {
    onSuccess: () => { setConfirm(false); toast('Intention item removed.', 'info'); },
    onError: (e) => { setConfirm(false); toast(errorMessage(e), 'error'); },
  });
  const latest = it.updates.length - 1;
  // How many small tools sit at the end of the line (on a phone they float there, and the words flow beneath them).
  const toolCount = canWrite && !editing && !extras?.hideLine ? 1 + (extras?.menu ? 1 : mine ? 2 : 0) : 0;

  return (
    <li className={`int-item is-${mark.word}${pending ? ' is-busy' : ''}${toolCount ? ' has-tools' : ''}`} data-testid="intention" data-intention-id={it.id} data-active={it.isActive} data-status={it.status} aria-busy={pending || undefined}
      style={toolCount ? ({ '--int-tools-n': toolCount } as CSSProperties) : undefined}>
      {extras?.hideLine ? null : canWrite ? (
        <button
          type="button"
          className="int-mark"
          aria-pressed={it.isActive}
          aria-label={`${it.title}: ${mark.word}. ${it.status === 'active' ? 'Mark inactive' : 'Mark active'}`}
          title={`${mark.tip}. Click to mark it ${it.status === 'active' ? 'inactive' : 'active'}.`}
          onClick={toggle}
          disabled={pending}
          data-testid="intention-toggle"
        >{mark.sym}</button>
      ) : (
        <span className="int-mark" title={mark.tip} data-testid="intention-mark"><span aria-hidden>{mark.sym}</span><span className="sr-only">{mark.word}</span></span>
      )}
      {!extras?.hideLine && <div className="int-flow">
        {editing ? (
          <QuickAdd placeholder="Intention item" label="Change the intention item" initial={it.title} autoFocus onSubmit={rename} onCancel={() => setEditing(false)} testId="intention-edit-input" maxLength={INTENTION_TITLE_MAX} className="int-input-inline" />
        ) : (
          <><span className="int-title" data-testid="intention-title" title={meta}>{it.title}</span><span className="sr-only"> ({meta})</span></>
        )}
        {extras?.context}
        {it.isPrivate && <span className="int-chip"><PrivateChip compact /></span>}
        {canWrite ? (
          <button type="button" className={`int-when${it.timeline ? '' : ' is-empty'}`} onClick={() => setPicking((v) => !v)} aria-expanded={picking}
            aria-label={it.timeline ? `When: change the timeline of “${it.title}”` : `Add a timeline to “${it.title}”`} title={it.timeline ? 'Change when' : 'When? (optional)'} data-testid="intention-timeline">
            {it.timeline ? <ActionTimelineLine timeline={it.timeline} /> : <IconCalendar />}
          </button>
        ) : it.timeline ? <span className="int-when"><ActionTimelineLine timeline={it.timeline} /></span> : null}
        {it.updates.map((u, i) => <UpdateSegment key={u.id} dreamerRef={dreamerRef} update={u} sessionId={sessionId} canWrite={canWrite} latest={i === latest} />)}
        {updating ? (
          <span className="int-upd int-upd-new">
            <span className="int-arrow" aria-hidden>→</span>
            <QuickAdd placeholder="What happened… Enter to add" label={`Update on ${it.title}`} autoFocus onSubmit={add} onCancel={(how) => onUpdateDone(how)} testId="intention-update-input" maxLength={INTENTION_UPDATE_MAX} className="int-input-inline" />
          </span>
        ) : canWrite && (
          <button type="button" className="int-add-update" onClick={onStartUpdate} aria-label={`Add an update on “${it.title}”`} data-testid="intention-add-update">
            <span aria-hidden>→ </span>update
          </button>
        )}
      </div>}
      {canWrite && !editing && !extras?.hideLine && (
        <span className="int-tools">
          <button type="button" className={`int-tool${it.status === 'completed' ? ' is-on' : ''}`} onClick={() => setStatus(it.status === 'completed' ? 'active' : 'completed', 'done')} disabled={pending}
            aria-pressed={it.status === 'completed'} aria-label={it.status === 'completed' ? `“${it.title}” is done. Mark it active again` : `Mark “${it.title}” done`}
            title={it.status === 'completed' ? 'Done. Click to make it active again' : 'Mark done'} data-testid="intention-done"><IconCheck /></button>
          {extras?.menu ?? (
            <>
              {mine && <button type="button" className="int-tool" onClick={() => setEditing(true)} aria-label={`Change “${it.title}”`} title="Change the words" data-testid="intention-edit"><IconEdit /></button>}
              {mine && <button type="button" className="int-tool" onClick={() => setConfirm(true)} aria-label={`Remove “${it.title}”`} title="Remove it (for a mistake; marking it inactive keeps it in the journey)" data-testid="intention-delete"><IconTrash /></button>}
            </>
          )}
        </span>
      )}
      {extras?.below && <div className="int-below">{extras.below}</div>}
      {picking && canWrite && !extras?.hideLine && (
        <div className="int-when-pick" data-testid="intention-timeline-picker">
          <ActionTimelinePicker value={it.timeline} onChange={(timeline) => update.mutate({ intentionId: it.id, timeline }, { onError: (e) => toast(errorMessage(e), 'error') })} disabled={update.isPending} idPrefix={`int-${it.id}`} />
          <button type="button" className="cs-text-btn" onClick={() => setPicking(false)} data-testid="intention-timeline-done">Done</button>
        </div>
      )}
      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        onConfirm={doRemove}
        title="Remove this intention item?"
        body={`“${it.title}” and its updates are removed. If it simply isn’t active any more, mark it with − instead and it stays in the journey.`}
        confirmLabel="Remove"
        danger
        loading={remove.isPending}
      />
    </li>
  );
}

/** One update, to the right of its item: "→ words", kept whole on one line when it fits; the most recent is bold. */
function UpdateSegment({ dreamerRef, update: u, sessionId, canWrite, latest, showMeta = true }: {
  dreamerRef: DreamerRef; update: IntentionUpdate; sessionId?: number | null; canWrite: boolean; latest: boolean; showMeta?: boolean;
}) {
  const { toast } = useToast();
  const { auth } = useAuth();
  const me = auth?.user.id;
  const edit = useEditIntentionUpdate(dreamerRef);
  const remove = useDeleteIntentionUpdate(dreamerRef);
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const mine = canWrite && u.createdBy.id === me;
  const where = whereLabel({ ...u, createdAt: u.occurredAt }, sessionId);
  const meta = `${where}${u.sessionId != null ? ` · ${fmtDate(u.occurredAt)}` : ''} · ${u.createdBy.id === me ? 'you' : firstName(u.createdBy.name)}`;
  const save = async (body: string) => {
    try { await edit.mutateAsync({ updateId: u.id, body }); setEditing(false); return true; } catch (e) { toast(errorMessage(e), 'error'); return false; }
  };
  if (editing) {
    return (
      <span className="int-upd int-upd-new">
        <span className="int-arrow" aria-hidden>→</span>
        <QuickAdd placeholder="Update" label="Change the update" initial={u.body} autoFocus onSubmit={save} onCancel={() => setEditing(false)} testId="intention-update-edit-input" maxLength={INTENTION_UPDATE_MAX} className="int-input-inline" />
      </span>
    );
  }
  return (
    <span className={`int-upd${latest ? ' is-latest' : ''}${mine ? ' has-tools' : ''}`} data-testid="intention-update" data-latest={latest || undefined} title={meta} tabIndex={mine ? 0 : undefined}>
      <span className="int-arrow" aria-hidden>→</span>
      <span className="int-update-text" data-testid="intention-update-text">{u.body}</span>
      {showMeta && <span className="sr-only"> ({meta}{latest ? ', the most recent' : ''})</span>}
      {mine && (
        <span className="int-upd-tools">
          <button type="button" className="int-tool" onClick={() => setEditing(true)} aria-label="Change this update" title="Change the words" data-testid="intention-update-edit"><IconEdit /></button>
          <button type="button" className="int-tool" onClick={() => setConfirm(true)} aria-label="Remove this update" title="Remove it" data-testid="intention-update-delete"><IconTrash /></button>
        </span>
      )}
      {mine && (
        <ConfirmDialog
          open={confirm}
          onClose={() => setConfirm(false)}
          onConfirm={() => remove.mutate(u.id, { onSuccess: () => setConfirm(false), onError: (e) => { setConfirm(false); toast(errorMessage(e), 'error'); } })}
          title="Remove this update?"
          body={`“${u.body.length > 120 ? `${u.body.slice(0, 119)}…` : u.body}” is removed from the journey.`}
          confirmLabel="Remove"
          danger
          loading={remove.isPending}
        />
      )}
    </span>
  );
}

/**
 * What a session added to the journey, for its record: the intention items named in it and the updates written in
 * it, under their dream or area. Read-only, laid out like the session: updates to the right, the most recent bold.
 */
export function SessionJourney({ dreamerRef, intentions, sessionId, dreams, empty }: {
  dreamerRef: DreamerRef; intentions: Intention[]; sessionId: number; dreams: { id: number; title: string }[]; empty: ReactNode;
}) {
  const groups = useMemo(() => {
    const out = new Map<string, { dreamId: number | null; category: RatingCategory | null; items: { it: Intention; isNew: boolean; updates: IntentionUpdate[] }[] }>();
    for (const it of orderIntentions(intentions)) {
      const isNew = it.sessionId === sessionId;
      const updates = it.updates.filter((u) => u.sessionId === sessionId);
      if (!isNew && !updates.length) continue;
      const k = it.dreamId != null ? `d${it.dreamId}` : it.category != null ? `c${it.category}` : 'other';
      const g = out.get(k) ?? { dreamId: it.dreamId, category: it.dreamId != null ? null : it.category, items: [] };
      g.items.push({ it, isNew, updates });
      out.set(k, g);
    }
    return [...out.values()];
  }, [intentions, sessionId]);
  if (!groups.length) return <>{empty}</>;
  return (
    <div className="int-journey" data-testid="session-journey">
      {groups.map((g) => (
        <section key={g.dreamId ?? g.category ?? 'other'} className="int-journey-group">
          <div className="int-journey-head">
            {g.dreamId != null
              ? <DreamButton dreamerRef={dreamerRef} dreamId={g.dreamId} className="int-journey-dream">{dreams.find((d) => d.id === g.dreamId)?.title ?? 'Dream'}</DreamButton>
              : g.category ? <CategoryChip category={g.category} /> : <span>Other</span>}
          </div>
          <ul className="int-items">
            {g.items.map(({ it, isNew, updates }) => {
              const mark = markOf(it.status);
              return (
                <li key={it.id} className={`int-item is-${mark.word}`} data-testid="journey-intention" data-status={it.status}>
                  <span className="int-mark" title={mark.tip}><span aria-hidden>{mark.sym}</span><span className="sr-only">{mark.word}</span></span>
                  <div className="int-flow">
                    <span className="int-title">{it.title}</span>
                    {isNew && <span className="int-new-tag muted tiny">named in this session</span>}
                    {it.timeline && <span className="int-when"><ActionTimelineLine timeline={it.timeline} /></span>}
                    {updates.map((u, i) => (
                      <span key={u.id} className={`int-upd${i === updates.length - 1 ? ' is-latest' : ''}`} data-testid="journey-update" title={firstName(u.createdBy.name)}>
                        <span className="int-arrow" aria-hidden>→</span>
                        <span className="int-update-text">{u.body}</span>
                        <span className="sr-only"> ({firstName(u.createdBy.name)})</span>
                      </span>
                    ))}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** Notes a coach wrote in a session before intention items took their place: kept, read-only, folded away. */
export function NotesFromBefore({ notes, testId = 'session-old-notes' }: { notes: string; testId?: string }) {
  const [open, setOpen] = useState(false);
  if (!notes.trim()) return null;
  return (
    <div className="int-old-notes" data-testid={testId}>
      <button type="button" className="cs-text-btn" onClick={() => setOpen((v) => !v)} aria-expanded={open} data-testid={`${testId}-toggle`}>
        {open ? 'Hide notes from before' : 'Notes from before'}
      </button>
      {open && <div className="int-old-notes-text" data-testid={`${testId}-text`}>{notes}</div>}
    </div>
  );
}
