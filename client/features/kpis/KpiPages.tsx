import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Avatar, Bar, Button, Card, CardHead, Chip, ConfirmDialog, EmptyState, Field, LoadingPage, Modal, ModalCancel, PageHeader, Segmented, TextArea, TextInput } from '@/components/ui';
import { IconArrowLeft, IconArrowRight, IconChevronRight, IconEdit, IconPlay, IconPlus, IconTarget, IconTrash, IconUsers } from '@/components/icons';
import { useToast } from '@/components/toast';
import { errorMessage } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import { useAddKpiEntry, useCreateKpi, useDeleteKpiEntry, useKpiBoard, useKpiReviews, useStartKpiReview, useUpdateKpi, useUpdateKpiEntry } from '@/api/kpiHooks';
import { fmtDate, fmtDateLong, firstName, plural } from '@/lib/format';
import { CADENCE_LABEL, KPI_TEMPLATES, KpiChange, KpiDueBadge, KpiStatusBadge, KpiTrend, PERIOD_WORD, REVIEW_NAME, ROLE_LABEL, fmtValue, kpiReviewPath, kpiTeamPath, kpisPath, localDay, parseNumber, targetText, todayInput, type KpiTemplate } from './kpiShared';
import { DummyTag } from '@/features/shared/DummyTag';
import { useDummyNotice } from '@/features/shared/DummyData';
import type { Kpi, KpiBoard, KpiCadence, KpiDirection, KpiEntry, KpiInput, KpiReviewSummary, KpiRole } from '@shared/types';

/** Start a review with someone (or open the one already under way) and go to it. */
export function useStartReviewAndOpen() {
  const start = useStartKpiReview();
  const nav = useNavigate();
  const { toast } = useToast();
  const begin = (userId: number) => start.mutate(userId, { onSuccess: (r) => nav(kpiReviewPath(r.id)), onError: (err) => toast(errorMessage(err), 'error') });
  // A review is visible to the other person as soon as it starts, so starting one asks first: `ask`, with `confirm` rendered on the page.
  const [asking, setAsking] = useState<{ userId: number; first: string } | null>(null);
  const confirm = (
    <ConfirmDialog
      open={!!asking}
      onClose={() => setAsking(null)}
      onConfirm={() => { if (asking) begin(asking.userId); setAsking(null); }}
      title={asking ? `Start a KPI review with ${asking.first} now?` : ''}
      body={asking ? `This opens a new review that ${asking.first} can see straight away. If you started it by mistake you can discard it from the review page.` : ''}
      confirmLabel="Start review"
      cancelLabel="Not now"
    />
  );
  return { pending: start.isPending, pendingFor: start.isPending ? start.variables : null, begin, ask: (userId: number, first: string) => setAsking({ userId, first }), confirm };
}

/** The role a new KPI starts with: my active view for my own, otherwise coach if they coach. */
function roleFor(board: KpiBoard, view: string | undefined): KpiRole {
  if (board.isMe && (view === 'coach' || view === 'director') && board.roles.includes(view)) return view;
  return board.roles.includes('coach') ? 'coach' : board.roles[0] ?? 'coach';
}

/* ---------- Pages ---------- */

/** /kpis — my own KPIs, for coaches and Directors. */
export function MyKpisPage() {
  const { auth } = useAuth();
  const board = useKpiBoard();
  const [adding, setAdding] = useState(false);
  if (board.isLoading) return <LoadingPage />;
  if (!board.data) return <div className="page page-narrow"><Card><EmptyState icon={<IconTarget />} title="We couldn’t open your KPIs">{board.error ? errorMessage(board.error) : 'Try again in a moment.'}</EmptyState></Card></div>;
  const isDirector = auth?.user.role === 'director';
  return (
    <div className="page" data-testid="kpis-page">
      {isDirector && <Link to={kpiTeamPath} className="kp-back" data-testid="kpis-team-link"><IconArrowLeft /> Dream Team KPIs</Link>}
      <PageHeader
        title="My KPIs"
        lead="The few numbers that tell you your work is on track. You choose them, you log them, and you look at them with your Director in a Dream Team KPI review."
        actions={board.data.kpis.length > 0 ? <Button variant="primary" onClick={() => setAdding(true)} data-testid="add-kpi"><IconPlus /> Add a KPI</Button> : undefined}
      />
      <BoardView board={board.data} onAdd={() => setAdding(true)} />
      <KpiFormDialog open={adding} onClose={() => setAdding(false)} board={board.data} />
    </div>
  );
}

/** /kpis/people/:userId — one person's KPIs, as a Director sees them. */
export function PersonKpisPage() {
  const { userId: raw } = useParams();
  const { auth } = useAuth();
  const userId = raw && /^\d+$/.test(raw) ? Number(raw) : 0;
  const board = useKpiBoard(userId);
  const reviews = useKpiReviews(userId, !!board.data);
  const review = useStartReviewAndOpen();
  const [adding, setAdding] = useState(false);
  useDummyNotice(board.data?.person.isDummy);
  const isDirector = auth?.user.role === 'director';
  const back = <Link to={isDirector ? kpiTeamPath : kpisPath} className="kp-back"><IconArrowLeft /> {isDirector ? 'Dream Team KPIs' : 'My KPIs'}</Link>;
  if (board.isLoading) return <LoadingPage />;
  if (!board.data) return <div className="page page-narrow">{back}<Card><EmptyState icon={<IconUsers />} title="We couldn’t find that person">They may no longer be on the Dream Team, or their KPIs aren’t open to you.</EmptyState></Card></div>;
  const b = board.data;
  const first = firstName(b.person.name);
  const live = reviews.data?.find((r) => r.status === 'live');
  return (
    <div className="page" data-testid="kpis-person-page">
      {back}
      <div className="kp-person-head">
        <div className="row kp-person-id">
          <Avatar initials={b.person.initials} size="lg" tone={b.roles.includes('coach') ? 'gold' : 'plum'} />
          <div>
            <div className="eyebrow">{b.roles.map((r) => ROLE_LABEL[r]).join(' · ')}</div>
            <h1>{b.isMe ? 'My KPIs' : `${b.person.name}’s KPIs`}{b.person.isDummy && <> <DummyTag /></>}</h1>
          </div>
        </div>
        <div className="page-actions">
          {b.canAdd && <Button variant="secondary" onClick={() => setAdding(true)} data-testid="add-kpi"><IconPlus /> {b.isMe ? 'Add a KPI' : `Add a KPI for ${first}`}</Button>}
          {isDirector && !b.isMe && (live
            ? <Link to={kpiReviewPath(live.id)} className="btn btn-primary" data-testid="open-kpi-review"><IconPlay /> Open the review</Link>
            : <Button variant="primary" loading={review.pending} onClick={() => review.ask(b.person.id, first)} data-testid="start-kpi-review"><IconPlay /> Start KPI review</Button>)}
          {review.confirm}
        </div>
      </div>
      {!b.isMe && <p className="muted kp-person-note">{first} logs their own values. You can add or adjust a KPI here, and record values together in a {REVIEW_NAME}.</p>}
      <BoardView board={b} onAdd={() => setAdding(true)} />
      <KpiFormDialog open={adding} onClose={() => setAdding(false)} board={b} />
    </div>
  );
}

/* ---------- One person's board ---------- */

function BoardView({ board, onAdd }: { board: KpiBoard; onAdd: () => void }) {
  const [editing, setEditing] = useState<Kpi | null>(null);
  const [historyOf, setHistoryOf] = useState<number | null>(null);
  const active = board.kpis.filter((k) => !k.archivedAt);
  const archived = board.kpis.filter((k) => k.archivedAt);
  const history = board.kpis.find((k) => k.id === historyOf) ?? null;
  const first = firstName(board.person.name);
  const due = active.filter((k) => k.due).length;
  return (
    <>
      {!active.length ? <FirstKpi board={board} onAdd={onAdd} /> : (
        <>
          <p className="kp-summary" data-testid="kpi-summary">
            <b>{plural(active.length, 'KPI')}</b>
            <span>{active.filter((k) => k.status === 'on_target').length} on target</span>
            <span>{active.filter((k) => k.status === 'off_target').length} off target</span>
            <span>{due ? `${due} due for a new value` : 'all up to date'}</span>
            <button type="button" className="kp-text-btn kp-jump" onClick={() => { const el = document.getElementById('kp-reviews-title'); el?.scrollIntoView({ block: 'start' }); el?.focus({ preventScroll: true }); }}>Go to reviews</button>
          </p>
          <div className="kp-grid">
            {active.map((k) => <KpiCard key={k.id} kpi={k} showRole={board.roles.length > 1 || !k.roleHeld} onEdit={() => setEditing(k)} onHistory={() => setHistoryOf(k.id)} />)}
          </div>
        </>
      )}
      <ReviewList userId={board.isMe ? undefined : board.person.id} name={board.isMe ? null : first} />
      {archived.length > 0 && (
        <details className="kp-archived" data-testid="kpi-archived">
          <summary>{plural(archived.length, 'archived KPI')}</summary>
          <ul className="kp-archived-list">
            {archived.map((k) => (
              <li key={k.id}>
                <div className="grow"><div className="kp-row-name">{k.name}</div><div className="muted small">Last value {fmtValue(k.latest?.value, k.unit)}{k.latest ? ` on ${fmtDate(k.latest.occurredAt)}` : ''} · {plural(k.entries.length, 'value')}</div></div>
                <Button size="sm" variant="ghost" onClick={() => setHistoryOf(k.id)}>History<span className="sr-only"> of {k.name}</span></Button>
                {k.canEdit && <RestoreButton kpi={k} />}
              </li>
            ))}
          </ul>
        </details>
      )}
      <KpiFormDialog open={!!editing} onClose={() => setEditing(null)} board={board} kpi={editing ?? undefined} />
      <HistoryDialog kpi={history} onClose={() => setHistoryOf(null)} />
    </>
  );
}

function RestoreButton({ kpi }: { kpi: Kpi }) {
  const update = useUpdateKpi();
  const { toast } = useToast();
  return <Button size="sm" variant="secondary" loading={update.isPending} onClick={() => update.mutate({ id: kpi.id, archived: false }, { onSuccess: () => toast('KPI restored.'), onError: (err) => toast(errorMessage(err), 'error') })} data-testid="restore-kpi">Restore</Button>;
}

/** Nothing set yet: say what a KPI is and offer somewhere to start. */
function FirstKpi({ board, onAdd }: { board: KpiBoard; onAdd: () => void }) {
  const [template, setTemplate] = useState<KpiTemplate | null>(null);
  const { auth } = useAuth();
  const role = roleFor(board, auth?.user.role);
  const first = firstName(board.person.name);
  if (!board.canAdd) return <Card><EmptyState icon={<IconTarget />} title="No KPIs yet">{first} hasn’t set any KPIs.</EmptyState></Card>;
  return (
    <Card className="kp-first" data-testid="kpi-empty">
      <div className="kp-first-icon"><IconTarget /></div>
      <h2>{board.isMe ? 'Set your first KPI' : `Set ${first}’s first KPI`}</h2>
      <p className="muted">A KPI is one number worth watching, like sessions held each week. Two or three is plenty. Pick one below to start from, or write your own.</p>
      <div className="kp-templates">
        {KPI_TEMPLATES[role].map((t) => (
          <button key={t.name} type="button" className="kp-template" onClick={() => setTemplate(t)} data-testid="kpi-template">
            <span className="kp-template-name">{t.name}</span>
            <span className="muted small">{CADENCE_LABEL[t.cadence]} · {targetText(t).replace('Target: ', '')}</span>
          </button>
        ))}
      </div>
      <Button variant="primary" onClick={onAdd} data-testid="add-kpi"><IconPlus /> Write my own</Button>
      <KpiFormDialog open={!!template} onClose={() => setTemplate(null)} board={board} template={template ?? undefined} />
    </Card>
  );
}

/* ---------- KPI card ---------- */

function KpiCard({ kpi: k, showRole, onEdit, onHistory }: { kpi: Kpi; showRole: boolean; onEdit: () => void; onHistory: () => void }) {
  const myId = useAuth().auth?.user.id;
  return (
    <Card className="kp-card" data-testid="kpi-card" data-kpi-id={k.id}>
      <div className="kp-card-top">
        <div className="grow">
          <h2 className="kp-card-name" tabIndex={-1}>{k.name}</h2>
          <div className="muted small">{CADENCE_LABEL[k.cadence]}{showRole ? ` · as ${ROLE_LABEL[k.role]}` : ''}{k.setBy ? ` · set by ${k.setBy.name}` : ''}</div>
        </div>
        {k.canEdit && <Button variant="ghost" icon aria-label={`Edit ${k.name}`} onClick={onEdit} data-testid="edit-kpi"><IconEdit /></Button>}
      </div>
      {k.description && <p className="kp-card-desc">{k.description}</p>}
      {!k.roleHeld && <p className="kp-card-stale" data-testid="kpi-role-left">This KPI is for the {ROLE_LABEL[k.role]} role, which {k.owner.id === myId ? 'you no longer hold' : `${firstName(k.owner.name)} no longer holds`}. Nothing is due and no values can be logged. Edit it to move it to a current role, or archive it.</p>}
      <div className="kp-figure">
        <div>
          <div className="kp-value tnum" data-testid="kpi-latest">{fmtValue(k.latest?.value, k.unit)}</div>
          <div className="muted small">{k.latest ? `Logged ${fmtDate(k.latest.occurredAt)}` : 'No values yet'}</div>
        </div>
        <div className="kp-badges"><KpiStatusBadge kpi={k} /><KpiDueBadge kpi={k} /></div>
      </div>
      <div className="kp-target">
        <span>{targetText(k)}</span>
        {k.progress != null && k.status === 'off_target' && <Bar value={k.progress} label={`${Math.round(k.progress)}% of the way to target`} />}
      </div>
      <KpiChange kpi={k} />
      <KpiTrend entries={k.entries} target={k.target} unit={k.unit} direction={k.direction} />
      {k.canLog && <LogForm kpi={k} />}
      <button type="button" className="kp-history-link" onClick={onHistory} data-testid="kpi-history"><span>{k.entries.length ? `History (${plural(k.entries.length, 'value')})` : 'History'}<span className="sr-only"> of {k.name}</span></span> <IconChevronRight /></button>
    </Card>
  );
}

/**
 * Log a value without leaving the card. The note and the date are there for when they're needed.
 * When this week (month, quarter) already has a value, the form says so and replaces it unless asked to keep both,
 * so a correction does not quietly become a second point on the trend.
 */
function LogForm({ kpi: k }: { kpi: Kpi }) {
  const add = useAddKpiEntry(k.id);
  const update = useUpdateKpiEntry();
  const { toast } = useToast();
  const [value, setValue] = useState('');
  const [more, setMore] = useState(false);
  const [note, setNote] = useState('');
  const [date, setDate] = useState(todayInput());
  const [error, setError] = useState('');
  const [keepBoth, setKeepBoth] = useState(false);
  const period = PERIOD_WORD[k.cadence];
  // The value already logged in the current period, if there is one.
  const current = !k.due && k.latest && localDay(k.latest.occurredAt) >= k.periodStart ? k.latest : null;
  const backdated = more && !!date && date < k.periodStart;
  const replacing = !!current && current.canEdit && !keepBoth && !backdated;
  const busy = add.isPending || update.isPending;
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const n = parseNumber(value);
    if (n == null) { setError('Enter a number.'); return; }
    const done = (message: string) => () => { setValue(''); setNote(''); setDate(todayInput()); setMore(false); setKeepBoth(false); setError(''); toast(message); };
    const onError = (err: Error) => setError(errorMessage(err));
    const when = more && date && date !== todayInput() ? { occurredAt: date } : {};
    if (replacing) update.mutate({ entryId: current.id, value: n, ...(note.trim() ? { note } : {}), ...when }, { onSuccess: done(`This ${period}’s value is now ${fmtValue(n, k.unit)}.`), onError });
    else add.mutate({ value: n, ...(note.trim() ? { note } : {}), ...when }, { onSuccess: done('Value logged.'), onError });
  };
  return (
    <form className="kp-log" onSubmit={submit} data-testid="kpi-log-form">
      {current && (
        <p className="kp-log-has" data-testid="kpi-log-has">
          This {period} already has a value: <b className="tnum">{fmtValue(current.value, k.unit)}</b>, {current.source === 'review' ? 'recorded in a review' : 'logged'} {fmtDate(current.occurredAt)}.
        </p>
      )}
      <label className="kp-log-label" htmlFor={`kp-log-${k.id}`}>
        {replacing ? `Replace this ${period}’s value` : current ? `Add another value` : k.due ? `Log this ${period}’s value` : 'Log a value'}<span className="sr-only"> for {k.name}</span>
      </label>
      <div className="kp-log-row">
        <div className="kp-unit-input">
          <input id={`kp-log-${k.id}`} inputMode="decimal" autoComplete="off" value={value} onChange={(e) => { setValue(e.target.value); setError(''); }} aria-invalid={!!error} aria-describedby={error ? `kp-log-err-${k.id}` : undefined} data-testid="kpi-log-value" />
          {k.unit && <span className="kp-unit">{k.unit}</span>}
        </div>
        <Button type="submit" variant="primary" loading={busy} disabled={!value.trim()} data-testid="kpi-log-save">{replacing ? 'Replace' : 'Log'}<span className="sr-only"> value for {k.name}</span></Button>
      </div>
      {more ? (
        <div className="kp-log-more">
          <Field label="Note (optional)" htmlFor={`kp-note-${k.id}`}><TextInput id={`kp-note-${k.id}`} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} data-testid="kpi-log-note" /></Field>
          <Field label="Date" htmlFor={`kp-date-${k.id}`}><TextInput id={`kp-date-${k.id}`} type="date" value={date} max={todayInput()} onChange={(e) => setDate(e.target.value)} data-testid="kpi-log-date" /></Field>
        </div>
      ) : <button type="button" className="kp-text-btn" onClick={() => setMore(true)} data-testid="kpi-log-more">Add a note or change the date<span className="sr-only"> for {k.name}</span></button>}
      {current?.canEdit && !backdated && (
        <button type="button" className="kp-text-btn kp-log-switch" onClick={() => setKeepBoth((v) => !v)} data-testid="kpi-log-keep-both">
          {keepBoth ? `Replace this ${period}’s value instead` : 'Keep both: add this as a separate value'}
        </button>
      )}
      {current && backdated && <p className="muted small kp-log-note">That date is before this {period}, so it will be added as its own value.</p>}
      {error && <p className="error" role="alert" id={`kp-log-err-${k.id}`}>{error}</p>}
    </form>
  );
}

/* ---------- Add / edit a KPI ---------- */

function KpiFormDialog({ open, onClose, board, kpi, template }: { open: boolean; onClose: () => void; board: KpiBoard; kpi?: Kpi; template?: KpiTemplate }) {
  const title = kpi ? 'Edit KPI' : board.isMe ? 'Add a KPI' : `Add a KPI for ${firstName(board.person.name)}`;
  const [dirty, setDirty] = useState(false);
  return <Modal open={open} onClose={onClose} title={title} dirty={dirty}>{open && <KpiForm onClose={onClose} board={board} kpi={kpi} template={template} onDirty={setDirty} />}</Modal>;
}

/** Bring a KPI that was just added into view and put focus on its name: it lands at the end of a long page. */
function showKpi(id: number, tries = 20) {
  const card = document.querySelector<HTMLElement>(`[data-testid="kpi-card"][data-kpi-id="${id}"]`);
  if (!card) { if (tries > 0) window.setTimeout(() => showKpi(id, tries - 1), 150); return; }
  card.scrollIntoView({ block: 'center' });
  card.querySelector<HTMLElement>('.kp-card-name')?.focus({ preventScroll: true });
}

function KpiForm({ onClose, board, kpi, template, onDirty }: { onClose: () => void; board: KpiBoard; kpi?: Kpi; template?: KpiTemplate; onDirty: (dirty: boolean) => void }) {
  const { auth } = useAuth();
  const { toast } = useToast();
  const create = useCreateKpi();
  const update = useUpdateKpi();
  const defaultRole: KpiRole = kpi?.role ?? roleFor(board, auth?.user.role);
  const src = kpi ?? template;
  const [f, setF] = useState({
    name: src?.name ?? '', description: src?.description ?? '', unit: src?.unit ?? '', direction: (src?.direction ?? 'up') as KpiDirection,
    target: src?.target != null ? String(src.target) : '', cadence: (src?.cadence ?? 'weekly') as KpiCadence, role: defaultRole,
  });
  const [error, setError] = useState('');
  const busy = create.isPending || update.isPending;
  const [initial] = useState(() => JSON.stringify(f));
  const changed = JSON.stringify(f) !== initial && !busy;
  useEffect(() => { onDirty(changed); return () => onDirty(false); }, [changed, onDirty]);
  const apply = (t: KpiTemplate) => setF({ ...f, name: t.name, description: t.description, unit: t.unit, direction: t.direction, target: t.target != null ? String(t.target) : '', cadence: t.cadence });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!f.name.trim()) { setError('Give the KPI a name.'); document.getElementById('kp-name')?.focus(); return; }
    const target = f.target.trim() ? parseNumber(f.target) : null;
    if (f.target.trim() && target == null) { setError('The target needs to be a number, or leave it empty.'); return; }
    const body: KpiInput = { name: f.name, description: f.description, unit: f.unit, direction: f.direction, target, cadence: f.cadence, role: f.role };
    const opts = { onError: (err: Error) => setError(errorMessage(err)) };
    if (kpi) update.mutate({ id: kpi.id, ...body }, { ...opts, onSuccess: () => { toast('KPI updated.'); onClose(); } });
    else create.mutate({ ...body, ...(board.isMe ? {} : { userId: board.person.id }) }, { ...opts, onSuccess: (made) => { toast(board.isMe ? 'KPI added. Log your first value when you’re ready.' : `KPI added for ${firstName(board.person.name)}.`); onClose(); showKpi(made.id); } });
  };
  const archive = () => kpi && update.mutate({ id: kpi.id, archived: true }, {
    onSuccess: () => { toast('KPI archived. Its history is kept.', 'success', { action: { label: 'Undo', onClick: () => update.mutate({ id: kpi.id, archived: false }, { onSuccess: () => toast('KPI restored.'), onError: (err) => toast(errorMessage(err), 'error') }) } }); onClose(); },
    onError: (err) => setError(errorMessage(err)),
  });
  return (
    <form onSubmit={submit} className="stack" data-testid="kpi-form">
      {!kpi && !template && (
        <div className="kp-suggest">
          <div className="kp-suggest-label">Start from a suggestion</div>
          <div className="row-wrap">
            {KPI_TEMPLATES[f.role].map((t) => <button key={t.name} type="button" className={`chip chip-button kp-suggest-chip${f.name === t.name ? ' is-on' : ''}`} onClick={() => apply(t)} data-testid="kpi-suggestion">{t.name}</button>)}
          </div>
        </div>
      )}
      <Field label="Name" htmlFor="kp-name"><TextInput id="kp-name" value={f.name} maxLength={120} required placeholder="e.g. Sessions held" onChange={(e) => setF({ ...f, name: e.target.value })} data-testid="kpi-name" /></Field>
      <Field label="What it measures (optional)" htmlFor="kp-desc"><TextArea id="kp-desc" value={f.description} rows={2} maxLength={2000} onChange={(e) => setF({ ...f, description: e.target.value })} data-testid="kpi-description" /></Field>
      <div className="field-row kp-form-row">
        <Field label="Unit" hint="e.g. sessions, %, hours" htmlFor="kp-unit"><TextInput id="kp-unit" value={f.unit} maxLength={40} onChange={(e) => setF({ ...f, unit: e.target.value })} data-testid="kpi-unit" /></Field>
        <Field label="Target (optional)" htmlFor="kp-target"><TextInput id="kp-target" inputMode="decimal" value={f.target} onChange={(e) => { setF({ ...f, target: e.target.value }); setError(''); }} data-testid="kpi-target" /></Field>
      </div>
      <Field label="Which way is good?">
        <Segmented value={f.direction} onChange={(direction) => setF({ ...f, direction })} ariaLabel="Which way is good" options={[{ value: 'up', label: 'Higher is better' }, { value: 'down', label: 'Lower is better' }]} />
      </Field>
      <Field label="How often will you log it?" hint="We’ll show when a new value is due.">
        <Segmented value={f.cadence} onChange={(cadence) => setF({ ...f, cadence })} ariaLabel="How often" options={[{ value: 'weekly', label: 'Weekly' }, { value: 'monthly', label: 'Monthly' }, { value: 'quarterly', label: 'Quarterly' }]} />
      </Field>
      {board.roles.length > 1 && (
        <Field label="For which role?">
          <Segmented value={f.role} onChange={(role) => setF({ ...f, role })} ariaLabel="Role this KPI is for" options={board.roles.map((r) => ({ value: r, label: ROLE_LABEL[r] }))} />
        </Field>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="modal-actions kp-form-foot">
        {kpi && !kpi.archivedAt && <Button type="button" variant="ghost" className="kp-form-archive" onClick={archive} disabled={busy} data-testid="archive-kpi">Archive</Button>}
        <ModalCancel type="button" variant="ghost" />
        <Button type="submit" variant="primary" loading={busy} data-testid="kpi-save">{kpi ? 'Save' : 'Add KPI'}</Button>
      </div>
    </form>
  );
}

/* ---------- Entry history ---------- */

function HistoryDialog({ kpi, onClose }: { kpi: Kpi | null; onClose: () => void }) {
  return (
    <Modal open={!!kpi} onClose={onClose} title={kpi ? kpi.name : 'History'} size="lg">
      {kpi && <History kpi={kpi} />}
    </Modal>
  );
}

function History({ kpi: k }: { kpi: Kpi }) {
  const [editing, setEditing] = useState<number | null>(null);
  const [removing, setRemoving] = useState<KpiEntry | null>(null);
  const remove = useDeleteKpiEntry();
  const { toast } = useToast();
  const entries = [...k.entries].reverse();
  return (
    <div data-testid="kpi-history-list">
      <p className="muted small kp-history-meta">{CADENCE_LABEL[k.cadence]} · {targetText(k)}</p>
      {entries.length >= 2 && <KpiTrend entries={k.entries} target={k.target} unit={k.unit} direction={k.direction} height={110} max={60} />}
      {!entries.length ? <p className="muted">No values logged yet.</p> : (
        <ul className="kp-entries">
          {entries.map((e) => editing === e.id ? <li key={e.id}><EntryEdit kpi={k} entry={e} onDone={() => setEditing(null)} /></li> : (
            <li key={e.id} data-testid="kpi-entry">
              <div className="kp-entry-value tnum">{fmtValue(e.value, k.unit)}</div>
              <div className="grow kp-entry-body">
                <div className="kp-entry-date">{fmtDateLong(e.occurredAt)}{e.source === 'review' && <Chip className="chip-session">{e.reviewId != null ? <Link to={kpiReviewPath(e.reviewId)}>Recorded in a review</Link> : 'Recorded in a review'}</Chip>}</div>
                {e.note && <div className="kp-entry-note">{e.note}</div>}
                {e.by && e.by.id !== k.owner.id && <div className="muted small">By {e.by.name}</div>}
              </div>
              {e.canEdit && (
                <span className="row kp-entry-btns">
                  <Button variant="ghost" icon aria-label={`Edit ${fmtValue(e.value, k.unit)} from ${fmtDate(e.occurredAt)}`} onClick={() => setEditing(e.id)} data-testid="edit-entry"><IconEdit /></Button>
                  <Button variant="ghost" icon className="danger-gap" aria-label={`Delete ${fmtValue(e.value, k.unit)} from ${fmtDate(e.occurredAt)}`} onClick={() => setRemoving(e)} data-testid="delete-entry"><IconTrash /></Button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog open={!!removing} onClose={() => setRemoving(null)} title="Delete this value?" body={removing ? `${fmtValue(removing.value, k.unit)} from ${fmtDateLong(removing.occurredAt)} will be removed from the history.` : ''} confirmLabel="Delete" danger loading={remove.isPending}
        onConfirm={() => removing && remove.mutate(removing.id, { onSuccess: () => { setRemoving(null); toast('Value deleted.'); }, onError: (err) => toast(errorMessage(err), 'error') })} />
    </div>
  );
}

function EntryEdit({ kpi: k, entry: e, onDone }: { kpi: Kpi; entry: KpiEntry; onDone: () => void }) {
  const update = useUpdateKpiEntry();
  const original = localDay(e.occurredAt);
  const [value, setValue] = useState(String(e.value));
  const [note, setNote] = useState(e.note);
  const [date, setDate] = useState(original);
  const [error, setError] = useState('');
  const submit = (ev: React.FormEvent) => {
    ev.preventDefault();
    const n = parseNumber(value);
    if (n == null) { setError('Enter a number.'); return; }
    update.mutate({ entryId: e.id, value: n, note, ...(date && date !== original ? { occurredAt: date } : {}) }, { onSuccess: onDone, onError: (err) => setError(errorMessage(err)) });
  };
  return (
    // Escape cancels this edit only; the history dialog around it stays open.
    <form className="kp-entry-edit" onSubmit={submit} onKeyDown={(ev) => { if (ev.key === 'Escape') { ev.stopPropagation(); onDone(); } }} data-testid="entry-edit-form">
      <div className="field-row kp-form-row">
        <Field label={k.unit ? `Value (${k.unit})` : 'Value'} htmlFor={`kp-ev-${e.id}`}><TextInput id={`kp-ev-${e.id}`} inputMode="decimal" value={value} autoFocus onChange={(ev) => { setValue(ev.target.value); setError(''); }} data-testid="entry-value" /></Field>
        <Field label="Date" htmlFor={`kp-ed-${e.id}`}><TextInput id={`kp-ed-${e.id}`} type="date" value={date} max={todayInput()} onChange={(ev) => setDate(ev.target.value)} data-testid="entry-date" /></Field>
      </div>
      <Field label="Note (optional)" htmlFor={`kp-en-${e.id}`}><TextInput id={`kp-en-${e.id}`} value={note} maxLength={1000} onChange={(ev) => setNote(ev.target.value)} data-testid="entry-note" /></Field>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row kp-entry-edit-foot"><Button type="button" variant="ghost" onClick={onDone}>Cancel</Button><Button type="submit" variant="primary" loading={update.isPending} data-testid="entry-save">Save</Button></div>
    </form>
  );
}

/* ---------- Reviews of one person ---------- */

export function ReviewStatusChip({ review }: { review: Pick<KpiReviewSummary, 'status'> }) {
  return review.status === 'live' ? <span className="kp-live"><span className="kp-live-dot" aria-hidden /> Under way</span> : <Chip className="chip-muted">Completed</Chip>;
}

function ReviewList({ userId, name }: { userId?: number; name: string | null }) {
  const reviews = useKpiReviews(userId);
  const list = reviews.data ?? [];
  return (
    <Card className="kp-reviews" data-testid="kpi-reviews">
      <CardHead title={<span id="kp-reviews-title" tabIndex={-1}>{name ? `${REVIEW_NAME}s with ${name}` : 'My reviews'}</span>} sub={list.length ? undefined : name ? `No reviews with ${name} yet.` : `When your Director runs a ${REVIEW_NAME} with you, it shows up here with the notes and what you agreed.`} />
      {list.length > 0 && (
        <ul className="kp-review-list">
          {list.map((r) => (
            <li key={r.id}>
              <Link to={kpiReviewPath(r.id)} className="kp-review-row split" data-testid="kpi-review-row">
                <span className="split-text">
                  <b>{fmtDateLong(r.completedAt ?? r.startedAt)}</b>
                  <span className="muted small">{r.director ? ` · with ${r.director.name}` : ''}{r.commitments ? ` · ${r.commitmentsDone} of ${plural(r.commitments, 'commitment')} done` : ''}</span>
                </span>
                <span className="split-actions"><ReviewStatusChip review={r} /><IconArrowRight /></span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
