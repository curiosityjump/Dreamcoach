import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Avatar, Button, Card, CardHead, Check, Chip, ConfirmDialog, EmptyState, LoadingPage, TextArea } from '@/components/ui';
import { IconArrowLeft, IconCheck, IconInfo, IconLock, IconPlus, IconTarget, IconTrash } from '@/components/icons';
import { useToast } from '@/components/toast';
import { errorMessage } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import { isGone, useDeleteKpiReview, useKpiReview, useRecordReviewValue, useUpdateKpiReview } from '@/api/kpiHooks';
import { fmtDate, fmtDateLong, fmtTime, firstName, plural } from '@/lib/format';
import { CADENCE_LABEL, KpiChange, KpiDueBadge, KpiStatusBadge, KpiTrend, REVIEW_NAME, fmtValue, kpiPersonPath, kpiTeamPath, kpisPath, parseNumber, targetText } from './kpiShared';
import { ReviewStatusChip } from './KpiPages';
import type { KpiCommitment, KpiReview, KpiReviewItem, KpiReviewPatch } from '@shared/types';

type SaveState = 'idle' | 'saving' | 'saved' | 'error';
type Save = (patch: KpiReviewPatch) => Promise<KpiReview>;

/** What a field says about itself after an edit. Announced politely, so a screen reader hears "Saved" too. */
function SaveMark({ state }: { state: SaveState }) {
  return (
    <span className={`kp-save kp-save-${state}`} role="status" aria-live="polite" data-testid="save-state">
      {state === 'saving' ? 'Saving…' : state === 'saved' ? <><IconCheck /> Saved</> : state === 'error' ? 'Not saved. Check your connection and edit again.' : ''}
    </span>
  );
}

/**
 * A text field that saves itself: shortly after typing stops, and when the field is left.
 * The server's value only replaces what is on screen while the field is neither focused nor holding unsaved
 * typing, so the regular refresh of a live review never takes words away.
 */
function useDraft(server: string, save: (value: string) => Promise<unknown>) {
  const [value, setValue] = useState(server);
  const [state, setState] = useState<SaveState>('idle');
  const ref = useRef({ value: server, server, dirty: false, focused: false, timer: 0, save });
  ref.current.save = save;
  ref.current.server = server;
  useEffect(() => {
    const r = ref.current;
    if (!r.dirty && !r.focused && r.value !== server) { r.value = server; setValue(server); }
  }, [server]);
  const flush = () => {
    const r = ref.current;
    window.clearTimeout(r.timer);
    if (!r.dirty) return;
    const sent = r.value;
    setState('saving');
    r.save(sent).then(
      () => { if (ref.current.value === sent) { ref.current.dirty = false; setState('saved'); } },
      () => setState('error'),
    );
  };
  // Leaving the page with typing still waiting: send it on the way out.
  useEffect(() => () => { const r = ref.current; window.clearTimeout(r.timer); if (r.dirty) void r.save(r.value).catch(() => undefined); }, []);
  return {
    value, state,
    bind: {
      value,
      onChange: (e: React.ChangeEvent<HTMLTextAreaElement | HTMLInputElement>) => {
        const r = ref.current;
        r.value = e.target.value; r.dirty = true;
        setValue(e.target.value); setState('idle');
        window.clearTimeout(r.timer);
        r.timer = window.setTimeout(flush, 900);
      },
      onFocus: () => { ref.current.focused = true; },
      onBlur: () => {
        const r = ref.current;
        r.focused = false;
        if (r.dirty) flush();
        else if (r.value !== r.server) { r.value = r.server; setValue(r.server); }
      },
    },
  };
}

/** /kpis/reviews/:reviewId — the Director's workspace, and a read-only view for the person reviewed. */
export function KpiReviewPage() {
  const { reviewId } = useParams();
  const id = reviewId && /^\d+$/.test(reviewId) ? Number(reviewId) : 0;
  const review = useKpiReview(id);
  if (review.isLoading) return <LoadingPage />;
  // A review discarded on someone else's screen is gone, even though this screen still remembers it.
  const r = isGone(review.error) ? undefined : review.data;
  if (!r) return <div className="page page-narrow"><Card><EmptyState icon={<IconTarget />} title="Review not found" action={<Link to={kpisPath} className="btn btn-secondary">My KPIs</Link>}>Only Directors and the person being reviewed can open a {REVIEW_NAME}.</EmptyState></Card></div>;
  return r.canManage ? <DirectorReview r={r} /> : <SubjectReview r={r} />;
}

function ReviewHead({ r, actions }: { r: KpiReview; actions?: React.ReactNode }) {
  const { auth } = useAuth();
  // The face beside "With ..." is the other person's. The starter is named only when it was another Director.
  const other = r.canManage ? r.subject : r.director;
  const startedBy = r.canManage && r.director && r.director.id !== auth?.user.id ? ` by ${firstName(r.director.name)}` : '';
  return (
    <header className="kp-review-head">
      <div className="row kp-review-who">
        <Avatar initials={(other ?? r.subject).initials} size="lg" tone={r.canManage ? 'gold' : 'plum'} />
        <div>
          <h1>{REVIEW_NAME}</h1>
          <div className="muted small" data-testid="review-meta">
            {other ? `With ${other.name}` : 'Your review'} · started {fmtDate(r.startedAt)} at {fmtTime(r.startedAt)}{startedBy}
            {r.completedAt ? ` · completed ${fmtDate(r.completedAt)}` : ''}
          </div>
        </div>
      </div>
      <div className="kp-review-actions"><span data-testid="review-status"><ReviewStatusChip review={r} /></span>{actions}</div>
    </header>
  );
}

/* ---------- Director ---------- */

function DirectorReview({ r }: { r: KpiReview }) {
  const { toast } = useToast();
  const nav = useNavigate();
  const update = useUpdateKpiReview(r.id);
  const discard = useDeleteKpiReview();
  const [completing, setCompleting] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const save: Save = (patch) => update.mutateAsync(patch);
  const live = r.status === 'live';
  const first = firstName(r.subject.name);
  const fail = (err: Error) => toast(errorMessage(err), 'error');
  const notes = useDraft(r.notes, (v) => save({ notes: v }));
  const priv = useDraft(r.privateNotes ?? '', (v) => save({ privateNotes: v }));
  const recorded = r.items.filter((i) => i.entry).length;
  return (
    <div className="page" data-testid="kpi-review">
      <Link to={kpiPersonPath(r.subject.id)} className="kp-back"><IconArrowLeft /> {first}’s KPIs</Link>
      <ReviewHead r={r} actions={live
        ? <Button variant="primary" onClick={() => setCompleting(true)} data-testid="complete-review"><IconCheck /> Complete review</Button>
        : <Button variant="secondary" loading={update.isPending && update.variables?.status === 'live'} onClick={() => update.mutate({ status: 'live' }, { onSuccess: () => toast('Review reopened.'), onError: fail })} data-testid="reopen-review">Reopen</Button>} />
      {!live && <div className="callout callout-muted kp-callout"><IconInfo /><span>This review is completed. Each KPI is shown as it stood then. You can still tidy the notes and commitments. Reopen it to record more values.</span></div>}
      <div className="kp-review">
        <section className="stack" aria-label="KPIs">
          <div className="spread"><h2 className="kp-h2">{first}’s KPIs</h2><span className="muted small">{r.items.length ? `${recorded} of ${r.items.length} recorded` : ''}</span></div>
          {!r.items.length && <Card><EmptyState icon={<IconTarget />} title={`${first} has no KPIs yet`} action={<Link to={kpiPersonPath(r.subject.id)} className="btn btn-secondary">Open {first}’s KPIs</Link>}>Agree on one or two together and add them. They’ll appear here straight away.</EmptyState></Card>}
          {r.items.map((i) => <ItemEditor key={i.kpi.id} review={r} item={i} save={save} />)}
        </section>
        <aside className="stack">
          <Card data-testid="review-notes-card">
            <div className="kp-field-head"><label htmlFor="kp-notes" className="kp-field-label">Shared notes</label><SaveMark state={notes.state} /></div>
            <p className="muted small kp-field-hint">{first} can read these.</p>
            <TextArea id="kp-notes" rows={4} maxLength={8000} placeholder="What went well, what got in the way, what you talked about." {...notes.bind} data-testid="review-notes" />
          </Card>
          <CommitmentsEditor review={r} save={save} />
          <Card className="kp-private" data-testid="review-private-card">
            <div className="kp-field-head"><label htmlFor="kp-private" className="kp-field-label"><IconLock /> Private notes</label><SaveMark state={priv.state} /></div>
            <p className="kp-private-flag" data-testid="private-flag">Only Directors see this</p>
            <TextArea id="kp-private" rows={3} maxLength={8000} placeholder={`Notes for you and other Directors. ${first} never sees them.`} {...priv.bind} data-testid="review-private-notes" />
          </Card>
          {live && <div><Button variant="ghost" size="sm" onClick={() => setDiscarding(true)} data-testid="discard-review">Started by mistake? Discard this review</Button></div>}
        </aside>
      </div>
      <ConfirmDialog open={completing} onClose={() => setCompleting(false)} title="Complete this review?" confirmLabel="Complete review" loading={update.isPending}
        body={`${recorded < r.items.length ? `${recorded} of ${plural(r.items.length, 'KPI')} have a value recorded. ` : ''}${first} keeps the shared notes and commitments. You can reopen the review later.`}
        onConfirm={() => update.mutate({ status: 'completed' }, { onSuccess: () => { setCompleting(false); toast('Review completed.'); }, onError: fail })} />
      <ConfirmDialog open={discarding} onClose={() => setDiscarding(false)} title="Discard this review?" confirmLabel="Discard" danger loading={discard.isPending}
        body="The notes, commitments and any values recorded in it will be removed. This can’t be undone."
        onConfirm={() => discard.mutate(r.id, { onSuccess: () => { toast('Review discarded.'); nav(kpiTeamPath); }, onError: fail })} />
    </div>
  );
}

/** One KPI in the review: where it stands, today's value, and a comment. */
function ItemEditor({ review, item, save }: { review: KpiReview; item: KpiReviewItem; save: Save }) {
  const k = item.kpi;
  const live = review.status === 'live';
  const record = useRecordReviewValue(review.id);
  const comment = useDraft(item.comment, (v) => save({ items: [{ kpiId: k.id, comment: v }] }));
  const serverValue = item.entry ? String(item.entry.value) : '';
  const [value, setValue] = useState(serverValue);
  const [state, setState] = useState<SaveState>('idle');
  const [error, setError] = useState('');
  const edit = useRef({ dirty: false, focused: false });
  useEffect(() => { if (!edit.current.dirty && !edit.current.focused) setValue(serverValue); }, [serverValue]);
  const commit = () => {
    if (!edit.current.dirty) return;
    if (!value.trim()) { edit.current.dirty = false; setValue(serverValue); setError(''); return; }
    const n = parseNumber(value);
    if (n == null) { setError('Enter a number.'); return; }
    if (item.entry && n === item.entry.value) { edit.current.dirty = false; return; }
    setState('saving');
    record.mutate({ kpiId: k.id, value: n }, {
      onSuccess: () => { edit.current.dirty = false; setState('saved'); setError(''); },
      onError: (err) => { setState('idle'); setError(errorMessage(err)); },
    });
  };
  return (
    <Card className="kp-item" data-testid="review-item" data-kpi-id={k.id}>
      <div className="kp-item-top">
        <div className="grow">
          <h3 className="kp-card-name">{k.name}</h3>
          <div className="muted small">{CADENCE_LABEL[k.cadence]} · {targetText(k)}</div>
        </div>
        <div className="kp-badges"><KpiStatusBadge kpi={k} asOf={live ? null : review.completedAt} />{!item.entry && <KpiDueBadge kpi={k} />}</div>
      </div>
      <div className="kp-item-body">
        <div className="kp-item-now">
          <div className="kp-item-last" data-testid="review-before"><span className="muted small">{item.entry ? 'Before this review' : live ? 'Last value' : 'Value at the time'}</span><b className="tnum">{fmtValue(item.before?.value, k.unit)}</b>{!item.entry && item.before && <span className="muted small">{fmtDate(item.before.occurredAt)}</span>}</div>
          <KpiTrend entries={k.entries} target={k.target} unit={k.unit} direction={k.direction} height={56} />
          <KpiChange kpi={k} />
        </div>
        <div className="kp-item-fields">
          {live ? (
            <form onSubmit={(e) => { e.preventDefault(); commit(); }}>
              <div className="kp-field-head"><label htmlFor={`kp-rv-${k.id}`} className="kp-field-label">Value today</label><SaveMark state={state} /></div>
              <div className="kp-log-row">
                <div className="kp-unit-input">
                  <input id={`kp-rv-${k.id}`} inputMode="decimal" autoComplete="off" value={value} aria-invalid={!!error}
                    onChange={(e) => { edit.current.dirty = true; setValue(e.target.value); setState('idle'); setError(''); }}
                    onFocus={() => { edit.current.focused = true; }} onBlur={() => { edit.current.focused = false; commit(); }} data-testid="review-value" />
                  {k.unit && <span className="kp-unit">{k.unit}</span>}
                </div>
                <Button type="submit" variant="secondary" loading={record.isPending} disabled={!value.trim()} data-testid="record-value">{item.entry ? 'Update' : 'Record'}</Button>
              </div>
              {error && <p className="error" role="alert">{error}</p>}
            </form>
          ) : <div className="kp-item-recorded">{item.entry ? <>Recorded in this review: <b className="tnum" data-testid="review-recorded">{fmtValue(item.entry.value, k.unit)}</b></> : <span className="muted">No value recorded in this review.</span>}</div>}
          <div>
            <div className="kp-field-head"><label htmlFor={`kp-rc-${k.id}`} className="kp-field-label">Comment</label><SaveMark state={comment.state} /></div>
            <TextArea id={`kp-rc-${k.id}`} rows={2} maxLength={2000} placeholder="What’s behind the number?" {...comment.bind} data-testid="review-comment" />
          </div>
        </div>
      </div>
    </Card>
  );
}

/* ---------- Commitments ---------- */

interface Row {
  key: string; id?: string; text: string; done: boolean;
  /** Ticked or unticked on this screen and not saved yet. Only then does a save say anything about `done`. */
  ticked?: boolean;
  /** The wording the server last had, so a commitment whose words were cleared can still be brought back. */
  saved?: string;
}
let rowSeq = 0;
const toRows = (list: KpiCommitment[], prev: Row[] = []): Row[] => list.map((c) => ({ key: prev.find((p) => p.id === c.id)?.key ?? `r${++rowSeq}`, id: c.id, text: c.text, done: c.done, saved: c.text }));
/** Wording for every row; `done` only for new rows and ticks made here, so a save never undoes a tick the other person just made. */
const payloadOf = (rows: Row[]) => rows.filter((r) => r.text.trim()).map((r) => ({ ...(r.id ? { id: r.id } : {}), text: r.text, ...(r.ticked || !r.id ? { done: r.done } : {}) }));
/** What would be saved, ignoring ids: used to tell whether anything changed while a save was on its way. */
const signature = (rows: Row[]) => JSON.stringify(rows.filter((r) => r.text.trim()).map((r) => [r.key, r.text, r.done]));

/** A one-line field that grows with its words, so a long commitment can be read back in full. */
function GrowingText(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const fit = () => { const el = ref.current; if (!el) return; el.style.height = 'auto'; el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`; };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [props.value]);
  return <textarea ref={ref} rows={1} {...props} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } }} />;
}

/** The Director's list: add, reword, tick and remove. Saves by itself, one request at a time, and keeps typing safe from refreshes. */
function CommitmentsEditor({ review, save }: { review: KpiReview; save: Save }) {
  const [rows, setRowsState] = useState<Row[]>(() => toRows(review.commitments));
  const [draft, setDraft] = useState('');
  const [state, setState] = useState<SaveState>('idle');
  const [removed, setRemoved] = useState<{ row: Row; index: number } | null>(null);
  const ref = useRef({ rows, dirty: false, focused: false, saving: false, again: false, timer: 0, undoTimer: 0, save });
  ref.current.save = save;
  const setRows = (next: Row[]) => { ref.current.rows = next; setRowsState(next); };
  useEffect(() => {
    const r = ref.current;
    if (r.saving) return;
    if (!r.dirty && !r.focused) { setRows(toRows(review.commitments, r.rows)); return; }
    // Mid-edit: keep the wording on screen, but take ticks made by the other person.
    const done = new Map(review.commitments.map((c) => [c.id, c.done]));
    const theirs = (row: Row) => !!row.id && !row.ticked && done.has(row.id) && done.get(row.id) !== row.done;
    if (r.rows.some(theirs)) setRows(r.rows.map((row) => (theirs(row) ? { ...row, done: done.get(row.id!)! } : row)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [review.commitments]);
  const flush = () => {
    const r = ref.current;
    window.clearTimeout(r.timer);
    if (!r.dirty) return;
    if (r.saving) { r.again = true; return; }
    const sentRows = r.rows.filter((row) => row.text.trim());
    const sent = signature(r.rows);
    r.saving = true; setState('saving');
    r.save({ commitments: payloadOf(r.rows) }).then(
      (rev) => {
        const cur = ref.current;
        cur.saving = false;
        // New rows get the ids the server gave them, matched by position; ticks that went out are no longer waiting.
        const ids = rev.commitments.length === sentRows.length ? new Map(sentRows.map((row, i) => [row.key, rev.commitments[i]!.id])) : new Map<string, string>();
        const sentDone = new Map(sentRows.map((row) => [row.key, row.done]));
        setRows(cur.rows.map((row) => ({ ...row, ...(ids.has(row.key) ? { id: ids.get(row.key) } : {}), ...(sentDone.get(row.key) === row.done ? { ticked: false } : {}) })));
        if (signature(cur.rows) === sent && !cur.again) { cur.dirty = false; setState('saved'); if (!cur.focused) setRows(toRows(rev.commitments, cur.rows)); }
        else { cur.again = false; flush(); }
      },
      () => { ref.current.saving = false; ref.current.again = false; setState('error'); },
    );
  };
  useEffect(() => () => { const r = ref.current; window.clearTimeout(r.timer); window.clearTimeout(r.undoTimer); if (r.dirty && !r.saving) void r.save({ commitments: payloadOf(r.rows) }).catch(() => undefined); }, []);
  const change = (next: Row[], now: boolean) => {
    const r = ref.current;
    setRows(next); r.dirty = true; setState('idle');
    window.clearTimeout(r.timer);
    if (now) flush(); else r.timer = window.setTimeout(flush, 900);
  };
  const add = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.trim()) return;
    change([...ref.current.rows, { key: `r${++rowSeq}`, text: draft.trim(), done: false }], true);
    setDraft('');
  };
  /** Removing saves at once, so it comes with a way back for a little while. */
  const remove = (gone: (row: Row) => boolean) => {
    const r = ref.current;
    const row = r.rows.filter(gone).at(-1);
    if (!row) return;
    const index = r.rows.indexOf(row);
    const wording = row.text.trim() ? row.text : row.saved ?? '';
    change(r.rows.filter((x) => !gone(x)), true);
    window.clearTimeout(r.undoTimer);
    setRemoved(wording ? { row: { ...row, text: wording }, index } : null);
    if (wording) r.undoTimer = window.setTimeout(() => setRemoved(null), 12_000);
  };
  const undo = () => {
    if (!removed) return;
    const r = ref.current;
    window.clearTimeout(r.undoTimer);
    const next = [...r.rows];
    // Sent with its tick, since the server no longer has this commitment to remember it by.
    next.splice(Math.min(removed.index, next.length), 0, { ...removed.row, ticked: true });
    change(next, true);
    setRemoved(null);
  };
  const first = firstName(review.subject.name);
  return (
    <Card data-testid="review-commitments">
      <div className="kp-field-head"><h3 className="kp-field-label">Commitments</h3><SaveMark state={state} /></div>
      <p className="muted small kp-field-hint">What {first} will do before you next meet. {first} can tick these off.</p>
      <ul className="kp-commitments" onFocus={() => { ref.current.focused = true; }}
        onBlur={(e) => {
          if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
          const r = ref.current;
          r.focused = false;
          // A commitment with its words deleted is a removed commitment.
          if (r.rows.some((row) => !row.text.trim())) remove((row) => !row.text.trim()); else flush();
        }}>
        {rows.map((row) => (
          <li key={row.key} className={row.done ? 'is-done' : ''} data-testid="commitment">
            <Check checked={row.done} label={`${row.text || 'Commitment'}: done`} onChange={(done) => change(ref.current.rows.map((x) => (x.key === row.key ? { ...x, done, ticked: true } : x)), true)} />
            <GrowingText value={row.text} maxLength={300} aria-label={`Commitment ${rows.indexOf(row) + 1}`} onChange={(e) => change(ref.current.rows.map((x) => (x.key === row.key ? { ...x, text: e.target.value.replace(/\n/g, ' ') } : x)), false)} data-testid="commitment-text" />
            <Button variant="ghost" icon aria-label={`Remove: ${row.text || 'commitment'}`} onClick={() => remove((x) => x.key === row.key)} data-testid="remove-commitment"><IconTrash /></Button>
          </li>
        ))}
      </ul>
      {removed && (
        <p className="kp-undo" role="status" data-testid="commitment-removed">
          <span>Removed “{removed.row.text}”.</span>
          <button type="button" className="kp-text-btn" onClick={undo} data-testid="undo-remove-commitment">Undo</button>
        </p>
      )}
      {rows.length < 30 && (
        <form className="kp-commit-add" onSubmit={add}>
          <input value={draft} maxLength={300} placeholder="Add a commitment" aria-label="New commitment" onChange={(e) => setDraft(e.target.value)} data-testid="new-commitment" />
          <Button type="submit" variant="secondary" disabled={!draft.trim()} data-testid="add-commitment"><IconPlus /> Add</Button>
        </form>
      )}
    </Card>
  );
}

/* ---------- The person reviewed ---------- */

function SubjectReview({ r }: { r: KpiReview }) {
  const { toast } = useToast();
  const update = useUpdateKpiReview(r.id);
  const live = r.status === 'live';
  const director = r.director ? firstName(r.director.name) : 'Your Director';
  const done = r.commitments.filter((c) => c.done).length;
  return (
    <div className="page page-narrow" data-testid="kpi-review">
      <Link to={kpisPath} className="kp-back"><IconArrowLeft /> My KPIs</Link>
      <ReviewHead r={r} />
      <div className="callout callout-muted kp-callout" data-testid="review-readonly-note"><IconInfo /><span>{live ? `${director} is running this review. This page updates by itself as you go.` : `This is the record of your review with ${director}.`} You can tick off your commitments here.</span></div>
      <div className="stack">
        <Card data-testid="review-commitments">
          <CardHead title="Your commitments" sub={r.commitments.length ? `${done} of ${r.commitments.length} done` : live ? 'Anything you agree to do will be listed here.' : 'None were set in this review.'} />
          {r.commitments.length > 0 && (
            <ul className="kp-commitments">
              {r.commitments.map((c) => (
                <li key={c.id} className={c.done ? 'is-done' : ''} data-testid="commitment">
                  <Check checked={c.done} label={`${c.text}: done`} disabled={update.isPending} onChange={(v) => update.mutate({ commitments: [{ id: c.id, done: v }] }, { onError: (err) => toast(errorMessage(err), 'error') })} />
                  <span className="kp-commit-text">{c.text}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card data-testid="review-notes-card">
          <CardHead title="Notes" />
          {r.notes ? <p className="kp-prose" data-testid="review-notes-text">{r.notes}</p> : <p className="muted" style={{ margin: 0 }}>{live ? 'Notes will appear here as they’re written.' : 'No notes were written.'}</p>}
        </Card>
        <section className="stack" aria-label="KPIs">
          <h2 className="kp-h2">Your KPIs in this review</h2>
          {!live && r.items.length > 0 && <p className="muted small kp-asof" data-testid="review-asof">Each KPI is shown as it stood when the review was completed{r.completedAt ? ` on ${fmtDate(r.completedAt)}` : ''}. <Link to={kpisPath}>My KPIs</Link> shows where they stand today.</p>}
          {!r.items.length && <Card soft><p className="muted" style={{ margin: 0 }}>No KPIs were part of this review. <Link to={kpisPath}>Set one on My KPIs.</Link></p></Card>}
          {r.items.map((i) => (
            <Card key={i.kpi.id} className="kp-item" data-testid="review-item">
              <div className="kp-item-top">
                <div className="grow"><h3 className="kp-card-name">{i.kpi.name}</h3><div className="muted small">{CADENCE_LABEL[i.kpi.cadence]} · {targetText(i.kpi)}</div></div>
                <div className="kp-badges"><KpiStatusBadge kpi={i.kpi} asOf={live ? null : r.completedAt} /></div>
              </div>
              <div className="kp-item-recorded">{i.entry ? <>Recorded in this review: <b className="tnum" data-testid="review-recorded">{fmtValue(i.entry.value, i.kpi.unit)}</b></> : <span className="muted">{live ? 'No value recorded yet.' : 'No value recorded in this review.'}</span>}</div>
              <KpiTrend entries={i.kpi.entries} target={i.kpi.target} unit={i.kpi.unit} direction={i.kpi.direction} height={56} />
              {i.comment && <p className="kp-prose kp-item-comment" data-testid="review-comment-text"><Chip className="chip-muted">{director}</Chip> {i.comment}</p>}
            </Card>
          ))}
        </section>
      </div>
    </div>
  );
}
