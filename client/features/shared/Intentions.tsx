/**
 * Intentions and their updates (owner decision #177): the journey toward a dream or a rating category. In a coaching
 * session they sit under each row of the grid; on a dream's page and in a session record they are read (and, for the
 * dreamer on their dream's page, added to). Active intentions (we check in on them next time) carry a "+", inactive
 * ones a "−" and are dimmed, below the active ones; updates sit under each as small arrow bullets.
 *
 * Anyone who can see an intention can mark it active or inactive and add an update; only whoever wrote an intention
 * or an update can change or remove it (the server holds the same rules).
 */
import { useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { Intention, IntentionUpdate } from '@/api/intentionHooks';
import type { RatingCategory } from '@shared/care';
import { useAuth } from '@/auth/AuthContext';
import { errorMessage } from '@/api/client';
import type { DreamerRef } from '@/api/hooks';
import { useAddIntentionUpdate, useCreateIntention, useDeleteIntention, useDeleteIntentionUpdate, useEditIntentionUpdate, useUpdateIntention, type IntentionSubject } from '@/api/intentionHooks';
import { useToast } from '@/components/toast';
import { CategoryChip, ConfirmDialog, PrivateChip } from '@/components/ui';
import { IconEdit, IconTrash } from '@/components/icons';
import { fmtDate, firstName } from '@/lib/format';
import { DreamButton } from '@/features/dreams/DreamEditor';

/** Active ones first, each group in the order they were named. */
export function orderIntentions(list: Intention[]): Intention[] {
  return [...list].sort((a, b) => Number(b.isActive) - Number(a.isActive));
}

export const subjectKey = (s: IntentionSubject) => (s.dreamId != null ? `dream-${s.dreamId}` : `cat-${s.category}`);
export const intentionsFor = (all: Intention[], s: IntentionSubject) => all.filter((i) => (s.dreamId != null ? i.dreamId === s.dreamId : i.dreamId == null && i.category === s.category));

/** "Session 4", "This session", or "Between sessions" — where a piece of the journey was written, and when. */
function whereLabel(x: { sessionId: number | null; sessionNumber: number | null; createdAt: string }, currentSessionId: number | null | undefined) {
  if (x.sessionId != null && x.sessionId === currentSessionId) return 'This session';
  if (x.sessionNumber != null) return `Session ${x.sessionNumber}`;
  return fmtDate(x.createdAt);
}

const INTENTION_TITLE_MAX = 300;
const INTENTION_UPDATE_MAX = 2000;

/** A one-line text box that adds on Enter and lets go on Escape. */
function QuickAdd({ placeholder, label, onAdd, testId, autoFocus, onCancel, initial = '', maxLength }: {
  placeholder: string; label: string; onAdd: (text: string) => Promise<boolean>; testId: string; autoFocus?: boolean; onCancel?: () => void; initial?: string;
  /** What the server takes: an intention is a few words (300), an update a little more (2,000). */
  maxLength: number;
}) {
  const [text, setText] = useState(initial);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  const submit = async () => {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    const ok = await onAdd(t);
    setBusy(false);
    if (ok) { setText(''); ref.current?.focus(); }
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') { e.preventDefault(); void submit(); }
    else if (e.key === 'Escape' && onCancel) { e.preventDefault(); onCancel(); }
  };
  return (
    <input
      ref={ref}
      type="text"
      className="int-input"
      value={text}
      placeholder={placeholder}
      aria-label={label}
      maxLength={maxLength}
      autoFocus={autoFocus}
      disabled={busy}
      data-testid={testId}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={onKeyDown}
      onBlur={() => { if (!text.trim() && onCancel) onCancel(); }}
    />
  );
}

export interface IntentionListProps {
  dreamerRef: DreamerRef;
  intentions: Intention[];
  subject: IntentionSubject;
  /** What the intentions are about, for labels ("Swim twice a week", "Energy"). */
  subjectLabel: string;
  /** New intentions and updates are recorded in this session (the live workspace). */
  sessionId?: number | null;
  /** Whether the viewer may add, mark and update here. */
  canWrite: boolean;
  /** Shown when there is nothing yet and nothing can be added. */
  emptyText?: string;
}

/** The intentions under one dream or one area, with their updates and the ways to add to them. */
export function IntentionList({ dreamerRef, intentions, subject, subjectLabel, sessionId, canWrite, emptyText }: IntentionListProps) {
  const { toast } = useToast();
  const create = useCreateIntention(dreamerRef);
  const ordered = useMemo(() => orderIntentions(intentions), [intentions]);
  const key = subjectKey(subject);
  const add = async (title: string) => {
    try {
      const made = await create.mutateAsync({ title, ...(subject.dreamId != null ? { dreamId: subject.dreamId } : { category: subject.category }), sessionId: sessionId ?? null });
      if (made === null) toast('Added. It’s under a dream only you can see, so it’s hidden while private entries are.', 'info');
      return true;
    } catch (e) { toast(errorMessage(e), 'error'); return false; }
  };
  if (!ordered.length && !canWrite) return emptyText ? <p className="int-empty muted small" data-testid={`intentions-${key}`}>{emptyText}</p> : null;
  return (
    <div className="int-list" data-testid={`intentions-${key}`}>
      {ordered.length > 0 && (
        <ul className="int-items">
          {ordered.map((it) => <IntentionItem key={it.id} dreamerRef={dreamerRef} intention={it} sessionId={sessionId} canWrite={canWrite} />)}
        </ul>
      )}
      {canWrite && (
        <div className="int-new">
          <span className="int-mark int-mark-new" aria-hidden>+</span>
          <QuickAdd placeholder="New intention… Enter to add" label={`New intention for ${subjectLabel}`} onAdd={add} testId={`intention-new-${key}`} maxLength={INTENTION_TITLE_MAX} />
        </div>
      )}
    </div>
  );
}

function IntentionItem({ dreamerRef, intention: it, sessionId, canWrite }: { dreamerRef: DreamerRef; intention: Intention; sessionId?: number | null; canWrite: boolean }) {
  const { toast } = useToast();
  const { auth } = useAuth();
  const me = auth?.user.id;
  const update = useUpdateIntention(dreamerRef);
  const remove = useDeleteIntention(dreamerRef);
  const addUpdate = useAddIntentionUpdate(dreamerRef);
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const mine = canWrite && it.createdBy.id === me;
  const by = it.createdBy.id === me ? 'you' : firstName(it.createdBy.name);

  const toggle = () => update.mutate({ intentionId: it.id, isActive: !it.isActive }, { onError: (e) => toast(errorMessage(e), 'error') });
  const rename = async (title: string) => {
    try { await update.mutateAsync({ intentionId: it.id, title }); setEditing(false); return true; } catch (e) { toast(errorMessage(e), 'error'); return false; }
  };
  const add = async (body: string) => {
    try { await addUpdate.mutateAsync({ intentionId: it.id, body, sessionId: sessionId ?? null }); return true; } catch (e) { toast(errorMessage(e), 'error'); return false; }
  };
  const doRemove = () => remove.mutate(it.id, {
    onSuccess: () => { setConfirm(false); toast('Intention removed.', 'info'); },
    onError: (e) => { setConfirm(false); toast(errorMessage(e), 'error'); },
  });

  const markLabel = it.isActive ? 'Active: we check in on it next time' : 'Inactive: kept as part of the journey';
  return (
    <li className={`int-item${it.isActive ? ' is-active' : ' is-inactive'}`} data-testid="intention" data-intention-id={it.id} data-active={it.isActive}>
      <div className="int-row">
        {canWrite ? (
          <button
            type="button"
            className="int-mark"
            aria-pressed={it.isActive}
            aria-label={`${it.title}: ${it.isActive ? 'active' : 'inactive'}. ${it.isActive ? 'Mark inactive' : 'Mark active'}`}
            title={`${markLabel}. Click to mark it ${it.isActive ? 'inactive' : 'active'}.`}
            onClick={toggle}
            disabled={update.isPending}
            data-testid="intention-toggle"
          >{it.isActive ? '+' : '−'}</button>
        ) : (
          <span className="int-mark" title={markLabel} data-testid="intention-mark"><span aria-hidden>{it.isActive ? '+' : '−'}</span><span className="sr-only">{it.isActive ? 'Active' : 'Inactive'}</span></span>
        )}
        <div className="int-body">
          {editing ? (
            <QuickAdd placeholder="Intention" label="Change the intention" initial={it.title} autoFocus onAdd={rename} onCancel={() => setEditing(false)} testId="intention-edit-input" maxLength={INTENTION_TITLE_MAX} />
          ) : (
            <span className="int-title" data-testid="intention-title">{it.title}</span>
          )}
          <span className="int-meta muted tiny">
            {whereLabel(it, sessionId)} · {by}
            {it.isPrivate && <> · <PrivateChip compact /></>}
          </span>
        </div>
        {mine && !editing && (
          <span className="int-tools">
            <button type="button" className="int-tool" onClick={() => setEditing(true)} aria-label={`Change “${it.title}”`} title="Change the words" data-testid="intention-edit"><IconEdit /></button>
            <button type="button" className="int-tool" onClick={() => setConfirm(true)} aria-label={`Remove “${it.title}”`} title="Remove it (for a mistake; marking it inactive keeps it in the journey)" data-testid="intention-delete"><IconTrash /></button>
          </span>
        )}
      </div>
      {(it.updates.length > 0 || canWrite) && (
        <ul className="int-updates" aria-label={`Updates on ${it.title}`}>
          {it.updates.map((u) => <UpdateItem key={u.id} dreamerRef={dreamerRef} update={u} sessionId={sessionId} canWrite={canWrite} />)}
          {canWrite && (
            <li className="int-update int-update-new">
              <span className="int-arrow" aria-hidden>→</span>
              {adding ? (
                <QuickAdd placeholder="What happened… Enter to add" label={`Update on ${it.title}`} autoFocus onAdd={add} onCancel={() => setAdding(false)} testId="intention-update-input" maxLength={INTENTION_UPDATE_MAX} />
              ) : (
                <button type="button" className="int-add-update" onClick={() => setAdding(true)} data-testid="intention-add-update">Add an update</button>
              )}
            </li>
          )}
        </ul>
      )}
      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        onConfirm={doRemove}
        title="Remove this intention?"
        body={`“${it.title}” and its updates are removed. If it simply isn’t active any more, mark it with − instead and it stays in the journey.`}
        confirmLabel="Remove"
        danger
        loading={remove.isPending}
      />
    </li>
  );
}

function UpdateItem({ dreamerRef, update: u, sessionId, canWrite }: { dreamerRef: DreamerRef; update: IntentionUpdate; sessionId?: number | null; canWrite: boolean }) {
  const { toast } = useToast();
  const { auth } = useAuth();
  const me = auth?.user.id;
  const edit = useEditIntentionUpdate(dreamerRef);
  const remove = useDeleteIntentionUpdate(dreamerRef);
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const mine = canWrite && u.createdBy.id === me;
  const save = async (body: string) => {
    try { await edit.mutateAsync({ updateId: u.id, body }); setEditing(false); return true; } catch (e) { toast(errorMessage(e), 'error'); return false; }
  };
  return (
    <li className="int-update" data-testid="intention-update">
      <span className="int-arrow" aria-hidden>→</span>
      <div className="int-body">
        {editing
          ? <QuickAdd placeholder="Update" label="Change the update" initial={u.body} autoFocus onAdd={save} onCancel={() => setEditing(false)} testId="intention-update-edit-input" maxLength={INTENTION_UPDATE_MAX} />
          : <span className="int-update-text" data-testid="intention-update-text">{u.body}</span>}
        <span className="int-meta muted tiny">{whereLabel(u, sessionId)}{u.sessionId != null ? ` · ${fmtDate(u.occurredAt)}` : ''} · {u.createdBy.id === me ? 'you' : firstName(u.createdBy.name)}</span>
      </div>
      {mine && !editing && (
        <span className="int-tools">
          <button type="button" className="int-tool" onClick={() => setEditing(true)} aria-label="Change this update" title="Change the words" data-testid="intention-update-edit"><IconEdit /></button>
          <button type="button" className="int-tool" onClick={() => setConfirm(true)} aria-label="Remove this update" title="Remove it" data-testid="intention-update-delete"><IconTrash /></button>
        </span>
      )}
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
    </li>
  );
}

/**
 * What a session added to the journey, for its record: the intentions named in it and the updates written in it,
 * under their dream or area. Read-only.
 */
export function SessionJourney({ dreamerRef, intentions, sessionId, dreams, empty }: {
  dreamerRef: DreamerRef; intentions: Intention[]; sessionId: number; dreams: { id: number; title: string }[]; empty: ReactNode;
}) {
  const groups = useMemo(() => {
    const out = new Map<string, { dreamId: number | null; category: RatingCategory | null; items: { it: Intention; isNew: boolean; updates: IntentionUpdate[] }[] }>();
    for (const it of intentions) {
      const isNew = it.sessionId === sessionId;
      const updates = it.updates.filter((u) => u.sessionId === sessionId);
      if (!isNew && !updates.length) continue;
      const k = it.dreamId != null ? `d${it.dreamId}` : `c${it.category}`;
      const g = out.get(k) ?? { dreamId: it.dreamId, category: it.category, items: [] };
      g.items.push({ it, isNew, updates });
      out.set(k, g);
    }
    return [...out.values()];
  }, [intentions, sessionId]);
  if (!groups.length) return <>{empty}</>;
  return (
    <div className="int-journey" data-testid="session-journey">
      {groups.map((g) => (
        <section key={g.dreamId ?? g.category} className="int-journey-group">
          <div className="int-journey-head">
            {g.category
              ? <CategoryChip category={g.category} />
              : <DreamButton dreamerRef={dreamerRef} dreamId={g.dreamId!} className="int-journey-dream">{dreams.find((d) => d.id === g.dreamId)?.title ?? 'Dream'}</DreamButton>}
          </div>
          <ul className="int-items">
            {g.items.map(({ it, isNew, updates }) => (
              <li key={it.id} className={`int-item${it.isActive ? ' is-active' : ' is-inactive'}`} data-testid="journey-intention">
                <div className="int-row">
                  <span className="int-mark" title={it.isActive ? 'Active' : 'Inactive'}><span aria-hidden>{it.isActive ? '+' : '−'}</span><span className="sr-only">{it.isActive ? 'Active' : 'Inactive'}</span></span>
                  <div className="int-body">
                    <span className="int-title">{it.title}</span>
                    {isNew && <span className="int-meta muted tiny">Named in this session</span>}
                  </div>
                </div>
                {updates.length > 0 && (
                  <ul className="int-updates">
                    {updates.map((u) => (
                      <li key={u.id} className="int-update" data-testid="journey-update">
                        <span className="int-arrow" aria-hidden>→</span>
                        <div className="int-body"><span className="int-update-text">{u.body}</span><span className="int-meta muted tiny">{firstName(u.createdBy.name)}</span></div>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** Notes a coach wrote in a session before intentions took their place: kept, read-only, folded away. */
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
