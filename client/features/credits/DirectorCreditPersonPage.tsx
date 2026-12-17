/**
 * One person's Dream Credits, for the Director (/director/credits/:userId): the full month ledger in Director
 * wording (the late-survey grant named plainly), changes by hand with a "Show the reason to them" choice, undo,
 * turning credits off or on, forfeit, program history (drop / rejoin / complete), requests and what they attended.
 * Linked from the People tab and from a dreamer's page (Director only, never for coaches).
 */
import { useMemo, useState } from 'react';
import { DummyTag } from '@/features/shared/DummyTag';
import { useDummyNotice } from '@/features/shared/DummyData';
import { Link, useParams } from 'react-router';
import { Button, Card, CardHead, Chip, ConfirmDialog, EmptyState, Field, LoadingPage, Modal, ModalCancel, PageHeader, Stat, TextArea, TextInput } from '@/components/ui';
import { IconArrowLeft, IconCalendar, IconClipboard, IconInfo, IconPlus } from '@/components/icons';
import { useToast } from '@/components/toast';
import { ApiRequestError, errorMessage } from '@/api/client';
import { useAddAdjustment, useCreditPerson, useSetCredits, useUndoAdjustment } from '@/api/creditHooks';
import { staffDreamerPath } from '@/app/routes';
import { plural } from '@/lib/format';
import {
  ADJUSTMENT_KINDS, ADJUSTMENT_KIND_LABEL, CREDITS_PER_MONTH, DROP_REASON_LABEL, expirySignalText, joinTitles, monthReasonForDirector,
  type AdjustmentKind, type CreditBucket, type EnrollmentStatus, type LedgerMonth,
} from '@shared/credits';
import type { CreditAdjustmentView, CreditPersonDetail, EnrollmentView } from '@shared/creditTypes';
import { fmtLongDay } from '@shared/zone';
import { CompleteDialog, DropDialog, RejoinDialog } from './EnrollmentDialogs';
import { MonthStateChip, RequestItem, etDay, etDayTime, n, shortMonth, thisMonthEt } from './creditUi';

const ENROLLMENT_LABEL: Record<EnrollmentStatus, string> = { enrolled: 'In the program', dropped: 'Dropped', completed: 'Completed' };

/* ---------- Adjustments ---------- */

interface AdjustDraft { programId: number; kind: AdjustmentKind; month?: string }

const KIND_HINT: Record<AdjustmentKind, string> = {
  add: 'Adds credits to this program’s balance, usable at once. Not limited by the 2,000 program cap.',
  remove: 'Takes unused credits out of this program’s balance.',
  count_month: `Counts a finished month as earned (${CREDITS_PER_MONTH} credits) even though a requirement was missed.`,
  forfeit: 'Records every unused credit in this program as forfeited, for example when someone leaves Annex.',
};

function AdjustmentDialog({ detail, initial, onClose }: { detail: CreditPersonDetail; initial: AdjustDraft; onClose: () => void }) {
  const add = useAddAdjustment();
  const { toast } = useToast();
  const programs = useMemo(() => {
    const m = new Map<number, string>();
    for (const e of detail.enrollments) m.set(e.programId, e.programName);
    return [...m];
  }, [detail.enrollments]);
  const [programId, setProgramId] = useState(initial.programId);
  const [kind, setKind] = useState<AdjustmentKind>(initial.kind);
  const [amount, setAmount] = useState('');
  const [month, setMonth] = useState(initial.month ?? '');
  const [reason, setReason] = useState('');
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bucket = detail.ledger.buckets.find((b) => b.programId === programId);
  const countable = (bucket?.months ?? []).filter((m) => m.month < detail.ledger.currentMonth && !['earned', 'earned_late', 'counted'].includes(m.state));
  const first = detail.person.name.split(' ')[0];

  const save = () => {
    setError(null);
    if (!reason.trim()) { setError('Add a reason, for the record.'); return; }
    if ((kind === 'add' || kind === 'remove') && !(Number(amount) >= 1)) { setError('Enter a whole number of credits.'); return; }
    if (kind === 'count_month' && !month) { setError('Choose the month to count.'); return; }
    add.mutate({ userId: detail.person.userId, programId, kind, amount: kind === 'add' || kind === 'remove' ? Number(amount) : undefined, month: kind === 'count_month' ? month : null, reason: reason.trim(), reasonVisible: visible }, {
      onSuccess: () => { toast(`${ADJUSTMENT_KIND_LABEL[kind]} for ${detail.person.name}.${visible ? ' They can see the reason.' : ''}`); onClose(); },
      onError: (e) => setError(errorMessage(e)),
    });
  };

  return (
    <Modal open onClose={onClose} title="Change credits by hand" dirty={!!reason.trim() || !!amount}
      footer={<><ModalCancel /><Button variant="primary" onClick={save} loading={add.isPending} data-testid="cr-adjust-save">Save change</Button></>}>
      <div className="stack" data-testid="cr-adjust-dialog">
        <div className="field-row">
          <Field label="Program" htmlFor="cr-adj-program">
            <select id="cr-adj-program" value={programId} onChange={(e) => setProgramId(Number(e.target.value))} data-testid="cr-adjust-program">
              {programs.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </Field>
          <Field label="Change" htmlFor="cr-adj-kind">
            <select id="cr-adj-kind" value={kind} onChange={(e) => setKind(e.target.value as AdjustmentKind)} data-testid="cr-adjust-kind">
              {ADJUSTMENT_KINDS.map((k) => <option key={k} value={k}>{k === 'add' ? 'Add credits' : k === 'remove' ? 'Remove credits' : k === 'count_month' ? 'Count a month' : 'Forfeit unused credits'}</option>)}
            </select>
          </Field>
        </div>
        <p className="muted small">{KIND_HINT[kind]}{kind === 'forfeit' && bucket ? ` Unused now: ${n(bucket.unused)}.` : ''}{kind === 'remove' && bucket ? ` Unused now: ${n(bucket.unused)}.` : ''}</p>
        {(kind === 'add' || kind === 'remove') && (
          <Field label="Credits" htmlFor="cr-adj-amount">
            <TextInput id="cr-adj-amount" type="number" inputMode="numeric" min={1} step={1} value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="cr-adjust-amount" />
          </Field>
        )}
        {kind === 'count_month' && (
          countable.length ? (
            <Field label="Month" htmlFor="cr-adj-month">
              <select id="cr-adj-month" value={month} onChange={(e) => setMonth(e.target.value)} data-testid="cr-adjust-month">
                <option value="">Choose…</option>
                {countable.map((m) => <option key={m.month} value={m.month}>Month {m.index}: {shortMonth(m.month)} · {monthReasonForDirector(m)}</option>)}
              </select>
            </Field>
          ) : <p className="muted small">Every finished month of this program already counts.</p>
        )}
        <Field label="Reason" htmlFor="cr-adj-reason" hint="Always kept for your records.">
          <TextArea id="cr-adj-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} data-testid="cr-adjust-reason" />
        </Field>
        <label className="cr-effect" data-testid="cr-adjust-visible">
          <input type="checkbox" checked={visible} onChange={(e) => setVisible(e.target.checked)} />
          <span><span className="cr-effect-label">Show the reason to them</span><span className="cr-effect-hint">{visible ? `${first} sees the change and your reason.` : `${first} sees the change, without the reason.`}</span></span>
        </label>
        {error && <div className="callout callout-muted" role="alert"><IconInfo /><span>{error}</span></div>}
      </div>
    </Modal>
  );
}

function AdjustmentsCard({ detail, onAdd }: { detail: CreditPersonDetail; onAdd: () => void }) {
  const undo = useUndoAdjustment();
  const { toast } = useToast();
  const [undoing, setUndoing] = useState<CreditAdjustmentView | null>(null);
  const rows = detail.adjustments;
  const describe = (a: CreditAdjustmentView) => a.kind === 'count_month' ? `${a.month ? shortMonth(a.month) : 'A month'} counted (${n(a.amount)})` : a.kind === 'remove' ? `−${n(a.amount)} credits` : a.kind === 'forfeit' ? `${n(a.amount)} forfeited` : `+${n(a.amount)} credits`;
  return (
    <Card data-testid="cr-adjustments">
      <CardHead title="Changes by hand" sub="Each change keeps its reason. You choose whether they see it." actions={detail.enrollments.length ? <Button size="sm" variant="secondary" onClick={onAdd} data-testid="cr-adjust-open"><IconPlus /> Add a change</Button> : undefined} />
      {rows.length === 0 ? <p className="muted small">No changes by hand.</p> : (
        <ul className="cr-adjust-list">
          {rows.map((a) => (
            <li key={a.id} className={`cr-adjust${a.undoneAt ? ' is-undone' : ''}`} data-testid="cr-adjustment" data-kind={a.kind}>
              <div className="cr-adjust-main">
                <div className="cr-adjust-top">
                  <span className="cr-adjust-what tnum">{describe(a)}</span>
                  <span className="muted small">{a.programName}</span>
                  {a.undoneAt ? <Chip className="chip-muted">Undone</Chip> : <Chip className={a.reasonVisible ? 'chip-session' : 'chip-muted'}>{a.reasonVisible ? 'Reason shown to them' : 'Reason hidden from them'}</Chip>}
                </div>
                <p className="cr-adjust-reason">{a.reason}</p>
                <p className="muted small">{etDay(a.createdAt)}{a.createdByName ? ` by ${a.createdByName}` : ''}{a.undoneAt ? ` · undone ${etDay(a.undoneAt)}${a.undoneByName ? ` by ${a.undoneByName}` : ''}` : ''}</p>
              </div>
              {!a.undoneAt && <Button size="sm" variant="ghost" onClick={() => setUndoing(a)} data-testid="cr-adjust-undo">Undo</Button>}
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog open={!!undoing} onClose={() => setUndoing(null)} loading={undo.isPending} title="Undo this change?" confirmLabel="Undo change"
        body={undoing ? `${describe(undoing)} in ${undoing.programName} will no longer count. The record stays, marked as undone.` : ''}
        onConfirm={() => undoing && undo.mutate(undoing.id, { onSuccess: () => { toast('Change undone.'); setUndoing(null); }, onError: (e) => { toast(errorMessage(e), 'error'); setUndoing(null); } })} />
    </Card>
  );
}

/* ---------- Ledger ---------- */

function BucketCard({ b, onCount, onForfeit }: { b: CreditBucket; onCount: (m: LedgerMonth) => void; onForfeit: () => void }) {
  const cur = thisMonthEt();
  return (
    <Card className="cr-bucket" data-testid="cr-bucket" data-program-id={b.programId}>
      <CardHead title={b.programName} actions={!b.isExpired && b.unused > 0 ? <Button size="sm" variant="ghost" onClick={onForfeit} data-testid="cr-forfeit">Forfeit unused…</Button> : undefined} sub={<>{shortMonth(b.startMonth)} – {shortMonth(b.endMonth)} · {b.isExpired ? 'expired' : 'usable until'} <b>{fmtLongDay(b.expiresOn)}</b> (end of day, Eastern)</>} />
      <dl className="cr-bucket-figures">
        <div><dt>Earned</dt><dd className="tnum">{n(b.earned)}</dd></div>
        <div><dt>Available</dt><dd className="tnum cr-strong">{n(b.available)}</dd></div>
        <div><dt>Coming</dt><dd className="tnum">{n(b.comingLater)}</dd></div>
        <div><dt>Held</dt><dd className="tnum">{n(b.held)}</dd></div>
        <div><dt>Used</dt><dd className="tnum">{n(b.used)}</dd></div>
        {b.forfeited > 0 && <div><dt>Forfeited</dt><dd className="tnum">{n(b.forfeited)}</dd></div>}
        {b.expired > 0 && <div><dt>Expired</dt><dd className="tnum">{n(b.expired)}</dd></div>}
      </dl>
      {b.expiry.level !== 'none' && !b.isExpired && (
        <p className="cr-bucket-expiry" data-testid="cr-bucket-expiry"><IconCalendar /> {n(b.unused)} unused, {plural(b.expiry.monthsLeft, 'month')} left. At 400 a month it takes {plural(b.expiry.monthsNeeded, 'month')} to use everything expiring by then.</p>
      )}
      <div className="table-wrap">
        <table className="table table-stack cr-months" data-testid="cr-months">
          <thead><tr><th scope="col">Month</th><th scope="col">State</th><th scope="col">Why</th><th scope="col" className="num">Credits</th><th scope="col">Usable from</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {b.months.map((m) => {
              const canCount = m.month < cur && !['earned', 'earned_late', 'counted'].includes(m.state);
              return (
                <tr key={m.month} data-testid="cr-month" data-month={m.month} data-state={m.state}>
                  <td className="stack-title"><span className="cr-month-name">Month {m.index} · {shortMonth(m.month)}</span></td>
                  <td data-label="State"><MonthStateChip state={m.state} /></td>
                  <td data-label="Why" className={`cr-why${m.state === 'earned' && !m.cappedPartly ? ' cr-zero' : ''}`}>{monthReasonForDirector(m)}</td>
                  <td data-label="Credits" className={`num tnum${m.amount ? '' : ' cr-zero'}`}>{m.amount ? n(m.amount) : '—'}</td>
                  <td data-label="Usable from" className={m.availableFrom ? undefined : 'cr-zero'}>{m.availableFrom ? shortMonth(m.availableFrom) : null}</td>
                  <td className="stack-actions">{canCount && <Button size="sm" variant="ghost" onClick={() => onCount(m)} data-testid="cr-count-month">Count it…</Button>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

/* ---------- Enrollments ---------- */

function TurnOffDialog({ detail, onClose }: { detail: CreditPersonDetail; onClose: () => void }) {
  const setCredits = useSetCredits();
  const { toast } = useToast();
  const [note, setNote] = useState('');
  const first = detail.person.name.split(' ')[0];
  return (
    <Modal open onClose={onClose} title="Turn Dream Credits off" footer={<><ModalCancel /><Button variant="primary" loading={setCredits.isPending} data-testid="cr-off-save"
      onClick={() => setCredits.mutate({ userId: detail.person.userId, on: false, note: note.trim() }, { onSuccess: () => { toast(`Dream Credits are off for ${detail.person.name}.`); onClose(); }, onError: (e) => toast(errorMessage(e), 'error') })}>Turn off</Button></>}>
      <div className="stack" data-testid="cr-off-dialog">
        <p className="muted small">Everything about Dream Credits disappears from {first}’s view, including their balance and requests. You still see all of it here, and months that end while credits are off don’t count. You can turn them back on later.</p>
        <Field label="Note (optional)" htmlFor="cr-off-note" hint="For your records."><TextArea id="cr-off-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} /></Field>
      </div>
    </Modal>
  );
}

function TurnOnDialog({ detail, enrollment, onClose }: { detail: CreditPersonDetail; enrollment: EnrollmentView; onClose: () => void }) {
  const setCredits = useSetCredits();
  const { toast } = useToast();
  const bucket = detail.ledger.buckets.find((b) => b.programId === enrollment.programId);
  // Credits that were on before keep their month: the count-from month can move earlier, never later (DECISIONS).
  const was = enrollment.creditsOnAt ? enrollment.creditsFromMonth : null;
  const choices = (bucket?.months ?? []).filter((m) => !was || m.month <= was);
  const months = choices.map((m) => m.month);
  const [from, setFrom] = useState<string>(enrollment.creditsFromMonth ?? (months.includes(thisMonthEt()) ? thisMonthEt() : months[0] ?? thisMonthEt()));
  return (
    <Modal open onClose={onClose} title="Turn Dream Credits on" footer={<><ModalCancel /><Button variant="primary" loading={setCredits.isPending} data-testid="cr-on-save"
      onClick={() => setCredits.mutate({ userId: detail.person.userId, programId: enrollment.programId, on: true, fromMonth: months.length ? from : null }, { onSuccess: () => { toast(`Dream Credits are on for ${detail.person.name}.`); onClose(); }, onError: (e) => toast(errorMessage(e), 'error') })}>Turn on</Button></>}>
      <div className="stack" data-testid="cr-on-dialog">
        <p className="muted small">They see their balance, this month’s progress and the request form again. Months that ended while credits were off stay uncounted (you can count one by hand).{was ? ' Months that counted before stay counted, so the month to count from can only move earlier.' : ''}</p>
        {months.length > 0 && (
          <Field label="Count from" htmlFor="cr-on-from-one">
            <select id="cr-on-from-one" value={from} onChange={(e) => setFrom(e.target.value)}>{choices.map((m) => <option key={m.month} value={m.month}>Month {m.index}: {shortMonth(m.month)}</option>)}</select>
          </Field>
        )}
      </div>
    </Modal>
  );
}

type EnrollmentAction = { kind: 'drop' | 'rejoin' | 'complete' | 'on'; e: EnrollmentView } | { kind: 'off' };

function EnrollmentsCard({ detail, onAction }: { detail: CreditPersonDetail; onAction: (a: EnrollmentAction) => void }) {
  const rows = [...detail.enrollments].sort((a, b) => b.startedOn.localeCompare(a.startedOn) || b.id - a.id);
  const anyOpen = rows.some((e) => e.status === 'enrolled');
  const latestClosed = anyOpen ? null : rows[0] ?? null;
  return (
    <Card data-testid="cr-enrollments">
      <CardHead title="Programs" sub="Every stretch they spent in a program. Dropping keeps their account and history." actions={detail.ledger.creditsOn ? <Button size="sm" variant="secondary" onClick={() => onAction({ kind: 'off' })} data-testid="cr-turn-off">Turn credits off</Button> : undefined} />
      {rows.length === 0 ? <p className="muted small">Not in any program. Enroll them from Programs.</p> : (
        <div className="table-wrap">
          <table className="table table-stack cr-enroll-table">
            <thead><tr><th scope="col">Program</th><th scope="col">Status</th><th scope="col">Dates</th><th scope="col">Credits</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.id} data-testid="cr-enrollment" data-status={e.status}>
                  <td className="stack-title">{e.programName}</td>
                  <td data-label="Status">
                    <Chip className={e.status === 'enrolled' ? 'chip-success' : 'chip-muted'}>{ENROLLMENT_LABEL[e.status]}</Chip>
                    {e.dropReason && <span className="cr-sub">{DROP_REASON_LABEL[e.dropReason]}{e.dropNote ? `: ${e.dropNote}` : ''}</span>}
                  </td>
                  <td data-label="Dates">{fmtLongDay(e.startedOn)}{e.endedOn ? ` – ${fmtLongDay(e.endedOn)}` : ' – now'}</td>
                  <td data-label="Credits">
                    {e.creditsOn ? <>On{e.creditsFromMonth ? `, from ${shortMonth(e.creditsFromMonth)}` : ''}</> : e.creditsOnAt ? <>Off{e.creditsOffAt ? ` since ${etDay(e.creditsOffAt)}` : ''}{e.creditsOffNote ? <span className="cr-sub">{e.creditsOffNote}</span> : null}</> : 'Never on'}
                  </td>
                  <td className="stack-actions">
                    <span className="cr-row-actions">
                      {e.status === 'enrolled' && !e.creditsOn && <Button size="sm" variant="secondary" onClick={() => onAction({ kind: 'on', e })} data-testid="cr-turn-on">Turn credits on</Button>}
                      {e.status === 'enrolled' && <Button size="sm" variant="ghost" onClick={() => onAction({ kind: 'complete', e })} data-testid="cr-complete">Mark completed…</Button>}
                      {e.status === 'enrolled' && <Button size="sm" variant="ghost" onClick={() => onAction({ kind: 'drop', e })} data-testid="cr-drop">Drop…</Button>}
                      {e === latestClosed && <Button size="sm" variant="secondary" onClick={() => onAction({ kind: 'rejoin', e })} data-testid="cr-rejoin">Rejoin…</Button>}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

/* ---------- Page ---------- */

export function DirectorCreditPersonPage() {
  const { userId: raw } = useParams<{ userId: string }>();
  const userId = Number(raw);
  const valid = Number.isInteger(userId) && userId > 0;
  const q = useCreditPerson(valid ? userId : null);
  const [adjust, setAdjust] = useState<AdjustDraft | null>(null);
  const [action, setAction] = useState<EnrollmentAction | null>(null);
  useDummyNotice(q.data?.person.isDummy);

  const back = <Link to="/director/credits?tab=people" className="cv-back" data-testid="cr-back"><IconArrowLeft /> Dream Credits</Link>;
  if (!valid || (q.isError && q.error instanceof ApiRequestError && q.error.status === 404)) {
    return <div className="page page-wide">{back}<Card><EmptyState title="We couldn’t find that person">They may be in another workspace, or the link is out of date.</EmptyState></Card></div>;
  }
  if (q.isPending) return <div className="page page-wide"><LoadingPage label="Loading their credits…" /></div>;
  if (q.isError) return <div className="page page-wide">{back}<div className="callout callout-muted" role="alert"><IconInfo /><span>{errorMessage(q.error)}</span></div></div>;

  const d = q.data;
  const { ledger, person } = d;
  const first = person.name.split(' ')[0];
  const open = d.enrollments.find((e) => e.status === 'enrolled');
  const dropped = !open && [...d.enrollments].sort((a, b) => (b.endedOn ?? b.startedOn).localeCompare(a.endedOn ?? a.startedOn))[0]?.status === 'dropped';
  const defaultProgram = open?.programId ?? ledger.buckets[ledger.buckets.length - 1]?.programId ?? d.enrollments[0]?.programId;
  const visibleBuckets = [...ledger.buckets].reverse();

  return (
    <div className="page page-wide cr-page" data-testid="director-credit-person">
      {back}
      <PageHeader
        eyebrow="Dream Credits"
        title={<>{person.name} {person.isDummy && <DummyTag />}{ledger.creditsOn ? <Chip className="chip-success" data-testid="cr-on-chip">Credits on</Chip> : <Chip className="chip-muted" data-testid="cr-on-chip">Credits off</Chip>}{dropped && <Chip className="chip-muted" data-testid="cr-dropped-chip">Dropped</Chip>}</>}
        lead={<>{person.email}{person.coachName ? ` · Coached by ${person.coachName}` : ''}</>}
        actions={<>
          {person.dreamerId != null && <Link to={staffDreamerPath(person.dreamerId)} className="btn btn-secondary" data-testid="cr-open-dreamer">Dreamer page</Link>}
          {d.enrollments.length > 0 && defaultProgram != null && <Button variant="secondary" onClick={() => setAdjust({ programId: defaultProgram, kind: 'add' })} data-testid="cr-adjust-header"><IconPlus /> Change credits</Button>}
        </>}
      />

      <div className={`callout ${d.creditsVisible ? '' : 'callout-muted'} cr-visibility`} data-testid="cr-visibility">
        <IconInfo />
        <span>{d.creditsVisible ? `${first} sees their balance, this month’s progress, the request form and their requests.` : `${first} sees nothing about Dream Credits. Everything below is visible to you only.`}</span>
      </div>

      {ledger.blockingSurveys.length > 0 && (
        <div className="callout callout-gold" data-testid="cr-blocking"><IconClipboard /><span>Survey outstanding: <b>{joinTitles(ledger.blockingSurveys.map((s) => s.title))}</b>. {ledger.blockingSurveys.some((s) => s.keepsEarning) ? 'Months don’t earn until it’s done.' : 'Closed months are waiting on it: finishing it counts the latest one (Counted after a late survey).'} {first} sees a reminder every time they open the app.</span></div>
      )}
      {ledger.expiry && (
        <div className="callout callout-gold" data-testid="cr-expiry"><IconCalendar /><span>{ledger.expiry.level === 'urgent' ? 'Expiring soon: ' : 'Coming up: '}{expirySignalText(ledger.expiry).replace(' Plan your requests now so none of them expire.', '')}{ledger.expiry.level === 'urgent' ? ` ${first} sees a reminder every time they open the app.` : ''}</span></div>
      )}

      <div className="grid grid-4 cr-stats" data-testid="cr-person-stats">
        <Stat label="Available now" value={n(ledger.totals.availableNow)} sub={`Room this month: ${n(ledger.monthlyRoom)} of 400`} />
        <Stat label="Held in requests" value={n(ledger.totals.held)} />
        <Stat label="Used" value={n(ledger.totals.used)} sub="Approved requests" />
        <Stat label="Earned in all" value={n(ledger.totals.earned)} sub={[ledger.totals.comingLater ? `${n(ledger.totals.comingLater)} coming` : '', ledger.totals.expired ? `${n(ledger.totals.expired)} expired` : '', ledger.totals.forfeited ? `${n(ledger.totals.forfeited)} forfeited` : ''].filter(Boolean).join(' · ') || undefined} />
      </div>

      <section className="cr-section" aria-labelledby="cr-ledger-h">
        <h2 id="cr-ledger-h" className="cr-section-h">Months</h2>
        {visibleBuckets.length === 0 ? (
          <Card><EmptyState title="No credit months yet">Months appear once Dream Credits have been on for them in a program.</EmptyState></Card>
        ) : visibleBuckets.map((b) => <BucketCard key={b.programId} b={b} onCount={(m) => setAdjust({ programId: b.programId, kind: 'count_month', month: m.month })} onForfeit={() => setAdjust({ programId: b.programId, kind: 'forfeit' })} />)}
      </section>

      <div className="cr-two">
        <EnrollmentsCard detail={d} onAction={setAction} />
        <AdjustmentsCard detail={d} onAdd={() => defaultProgram != null && setAdjust({ programId: defaultProgram, kind: 'add' })} />
      </div>

      <Card data-testid="cr-person-requests">
        <CardHead title="Requests" sub="Newest first." />
        {d.requests.length === 0 ? <p className="muted small">No requests yet.</p> : <ul className="cr-requests cr-requests-inline">{d.requests.map((r) => <RequestItem key={r.id} r={r} showPerson={false} />)}</ul>}
      </Card>

      <Card data-testid="cr-person-sessions">
        <details className="cr-details">
          <summary><span className="card-title">Sessions and events attended</span> <span className="muted small">({d.sessions.length})</span></summary>
          {d.sessions.length === 0 ? <p className="muted small">Nothing recorded yet.</p> : (
            <ul className="cr-sessions">
              {[...d.sessions].sort((a, b) => b.at.localeCompare(a.at)).map((s, i) => (
                <li key={`${s.kind}-${s.at}-${i}`}>
                  <span className="cr-session-when">{etDayTime(s.at)}</span>
                  <span className="cr-session-what"><b>{s.kind === 'one_on_one' ? 'One-on-one' : s.title}</b>{s.detail ? ` · ${s.kind === 'one_on_one' ? `with ${s.detail}` : s.detail}` : ''}</span>
                </li>
              ))}
            </ul>
          )}
        </details>
      </Card>

      {adjust && <AdjustmentDialog detail={d} initial={adjust} onClose={() => setAdjust(null)} />}
      {action?.kind === 'off' && <TurnOffDialog detail={d} onClose={() => setAction(null)} />}
      {action?.kind === 'on' && <TurnOnDialog detail={d} enrollment={action.e} onClose={() => setAction(null)} />}
      {action?.kind === 'drop' && <DropDialog enrollment={action.e} onClose={() => setAction(null)} />}
      {action?.kind === 'rejoin' && <RejoinDialog enrollment={action.e} onClose={() => setAction(null)} />}
      {action?.kind === 'complete' && <CompleteDialog enrollment={action.e} onClose={() => setAction(null)} />}
    </div>
  );
}
