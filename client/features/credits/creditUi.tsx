/**
 * Small shared pieces for the Director's Dream Credits pages (/director/credits, /director/credits/:userId,
 * /director/programs): chips, Eastern date wording, and the request decision controls.
 * Everything here is Director wording. The dreamer's pages use the dreamer labels from shared/credits.ts.
 */
import { useState } from 'react';
import { DummyTag } from '@/features/shared/DummyTag';
import { Link } from 'react-router';
import { Button, Chip, Field, Modal, ModalCancel, TextArea } from '@/components/ui';
import { IconCheck } from '@/components/icons';
import { useToast } from '@/components/toast';
import { errorMessage } from '@/api/client';
import { useApproveRequest, useReturnRequest } from '@/api/creditHooks';
import { BOARD_ANSWER_LABEL, CREDIT_REQUEST_STATUS_LABEL, MONTH_STATE_LABEL, type CreditRequestStatus, type MonthState } from '@shared/credits';
import type { CreditRequestView } from '@shared/creditTypes';
import { dayOfInstant, fmtEasternTime, fmtLongDay, fmtMonth, monthOfInstant, unwall } from '@shared/zone';

/** "1,200" */
export const n = (v: number) => v.toLocaleString('en-US');

/** "March 3, 2026" (the Eastern date of an instant). */
export const etDay = (iso: string) => fmtLongDay(dayOfInstant(iso));
/** "March 3, 2026 · 12:00 PM ET" */
export const etDayTime = (iso: string) => `${etDay(iso)} · ${fmtEasternTime(iso)} ET`;
/** "Mar 2026" */
export const shortMonth = (m: string) => fmtMonth(m, true);
/** Today in Eastern time, as 'YYYY-MM-DD'. */
export const todayEt = () => dayOfInstant(Date.now());
export const thisMonthEt = () => monthOfInstant(Date.now());

/** An Eastern wall-clock date and time ('YYYY-MM-DD', 'HH:MM') as a UTC instant. */
export function etInstant(day: string, time: string): string {
  const [y, mo, d] = day.split('-').map(Number) as [number, number, number];
  const [h, mi] = time.split(':').map(Number) as [number, number];
  return new Date(unwall(Date.UTC(y, mo - 1, d, h, mi))).toISOString();
}
/** The Eastern wall-clock 'HH:MM' of an instant (for the time input). */
export function etTime(iso: string): string {
  const t = fmtEasternTime(iso); // "3:05 PM"
  const m = /^(\d+):(\d+) (AM|PM)$/.exec(t);
  if (!m) return '12:00';
  let h = Number(m[1]) % 12;
  if (m[3] === 'PM') h += 12;
  return `${String(h).padStart(2, '0')}:${m[2]}`;
}

const STATE_CLASS: Record<MonthState, string> = {
  earned: 'chip-success',
  earned_late: 'chip-gold',
  counted: 'chip-session',
  missed: 'chip-warning',
  in_progress: 'cr-chip-live',
  upcoming: 'chip-muted',
  not_counted: 'chip-muted',
  capped: 'chip-muted',
};
export function MonthStateChip({ state }: { state: MonthState }) {
  return <Chip className={`cr-state ${STATE_CLASS[state]}`} data-state={state}>{state === 'earned' || state === 'earned_late' || state === 'counted' ? <IconCheck /> : null}{MONTH_STATE_LABEL[state].director}</Chip>;
}

const REQUEST_CLASS: Record<CreditRequestStatus, string> = { requested: 'chip-gold', approved: 'chip-success', returned: 'chip-warning', cancelled: 'chip-muted' };
export function RequestStatusChip({ status }: { status: CreditRequestStatus }) {
  return <Chip className={REQUEST_CLASS[status]} data-testid="cr-request-status" data-status={status}>{status === 'approved' && <IconCheck />}{CREDIT_REQUEST_STATUS_LABEL[status]}</Chip>;
}

/** Dropped / credits on / off as a small chip pair. */
export function CreditsOnChip({ on, everOn }: { on: boolean; everOn?: boolean }) {
  return on ? <Chip className="chip-success" data-testid="cr-on-chip">Credits on</Chip> : <Chip className="chip-muted" data-testid="cr-on-chip">{everOn === false ? 'Not in credits' : 'Credits off'}</Chip>;
}

/** Return a request with a note (required: the dreamer sees it). */
export function ReturnRequestDialog({ request, onClose }: { request: CreditRequestView; onClose: () => void }) {
  const ret = useReturnRequest();
  const { toast } = useToast();
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const send = () => {
    if (!note.trim()) { setError('Add a note so they know why it came back.'); return; }
    ret.mutate({ id: request.id, note: note.trim() }, {
      onSuccess: () => { toast(`Returned to ${request.name ?? 'them'} with your note. The ${n(request.amount)} credits are free again.`); onClose(); },
      onError: (e) => setError(errorMessage(e)),
    });
  };
  return (
    <Modal open onClose={onClose} title="Return with a note" dirty={!!note.trim()} footer={<><ModalCancel /><Button variant="primary" onClick={send} loading={ret.isPending} data-testid="cr-return-send">Return request</Button></>}>
      <div className="stack">
        <p className="muted small">{request.name} asked for <b>{n(request.amount)} credits</b> for “{request.dreamText}”. They will see your note with the request, and the credits go back to their balance.</p>
        <Field label="Note for them" htmlFor="cr-return-note" error={error} hint="For example, what to change before asking again.">
          <TextArea id="cr-return-note" value={note} onChange={(e) => { setNote(e.target.value); setError(null); }} maxLength={2000} data-testid="cr-return-note" />
        </Field>
      </div>
    </Modal>
  );
}

/** One request in the Director's queue or history: who, how much, the dream, the board answer, and the decision controls. */
export function RequestItem({ r, showPerson = true }: { r: CreditRequestView; showPerson?: boolean }) {
  const approve = useApproveRequest();
  const { toast } = useToast();
  const [returning, setReturning] = useState(false);
  const pending = r.status === 'requested';
  return (
    <li className={`cr-request${pending ? ' is-pending' : ''}`} data-testid="cr-request" data-request-id={r.id} data-status={r.status}>
      <div className="cr-request-main">
        <div className="cr-request-top">
          {showPerson && <Link to={`/director/credits/${r.userId}`} className="cr-request-name" data-testid="cr-request-person">{r.name}</Link>}{showPerson && r.isDummy && <DummyTag />}
          <span className="cr-request-amount tnum">{n(r.amount)} credits</span>
          <RequestStatusChip status={r.status} />
        </div>
        <p className="cr-request-dream">“{r.dreamText}”</p>
        <div className="cr-request-meta">
          <span>Asked {etDay(r.createdAt)}</span>
          <span>Dream Board: {BOARD_ANSWER_LABEL[r.board]}</span>
          {r.decidedAt && r.status !== 'requested' && <span>{r.status === 'cancelled' ? 'Cancelled by them' : `${r.status === 'approved' ? 'Approved' : 'Returned'}${r.decidedByName ? ` by ${r.decidedByName}` : ''}`} {etDay(r.decidedAt)}</span>}
        </div>
        {r.directorNote && <p className="cr-request-note"><b>Note:</b> {r.directorNote}</p>}
        {pending && r.balance && (
          <p className="cr-request-balance muted small">Their balance with this held: {n(r.balance.availableNow)} available, {n(r.balance.held)} held. Room left this month: {n(r.balance.monthlyRoom)}.</p>
        )}
      </div>
      {pending && (
        <div className="cr-request-actions">
          <Button variant="primary" size="sm" loading={approve.isPending} data-testid="cr-approve"
            onClick={() => approve.mutate({ id: r.id }, { onSuccess: () => toast(`Approved ${n(r.amount)} credits for ${r.name ?? 'them'}. HR handles the payment through payroll.`), onError: (e) => toast(errorMessage(e), 'error') })}>
            Approve
          </Button>
          <Button variant="secondary" size="sm" onClick={() => setReturning(true)} data-testid="cr-return">Return with note</Button>
        </div>
      )}
      {returning && <ReturnRequestDialog request={r} onClose={() => setReturning(false)} />}
    </li>
  );
}
