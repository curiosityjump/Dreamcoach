/**
 * /credits: the dreamer's Dream Credits. Only reachable while `auth.credits` is set (credits on for them, dreamer
 * view); anyone else gets the ordinary "page doesn't exist", which says nothing about credits.
 *
 * Order: the balance (with the date each program's credits can be used until, always shown), this month's checklist,
 * the month ledger (a tooltip on every month that didn't simply earn), the request form, their requests, changes the
 * Director made, the sessions that counted, and the quick reference (which never mentions late credit).
 */
import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { useAuth } from '@/auth/AuthContext';
import { Button, Card, CardHead, Chip, ConfirmDialog, EmptyState, Field, LoadingPage, PageHeader, Stat, TextArea, TextInput } from '@/components/ui';
import { IconCalendar, IconCheck, IconClipboard, IconCoin, IconInfo, IconMessage, IconStar } from '@/components/icons';
import { useToast } from '@/components/toast';
import { errorMessage } from '@/api/client';
import { useCancelCreditRequest, useCreateCreditRequest, useMyCredits } from '@/api/creditHooks';
import { NotFoundPage } from '@/features/shared/NotFoundPage';
import {
  ADJUSTMENT_KIND_LABEL, BOARD_ANSWERS, BOARD_ANSWER_LABEL, CREDIT_REQUEST_STATUS_LABEL, MONTHLY_WITHDRAWAL_LIMIT, checkRequestAmount, expirySignalText,
  fmtCredits, type BoardAnswer, type CreditLedger, type CreditRequestStatus,
} from '@shared/credits';
import type { AttendedSession, CreditRequestView, MyCreditAdjustment, MyCredits } from '@shared/creditTypes';
import { dayOfInstant, fmtEasternTime, fmtLongDay, fmtMonth, lastDayOfMonth } from '@shared/zone';
import { MonthChecklist, MonthTile, currentMonthOf, liveBuckets, n } from './dreamerCredits';

const etDay = (iso: string) => fmtLongDay(dayOfInstant(iso));

export function MyCreditsPage() {
  const { auth } = useAuth();
  const q = useMyCredits();
  const { hash } = useLocation();
  const loaded = !!q.data;
  // "#request" (from the banner, the dialog or Home): open at the form once it is on the page.
  useEffect(() => {
    if (!loaded || hash !== '#request') return;
    const t = window.setTimeout(() => document.getElementById('request')?.scrollIntoView({ block: 'start' }), 50);
    return () => window.clearTimeout(t);
  }, [loaded, hash]);

  if (!auth?.credits) return <NotFoundPage />;
  if (q.isLoading) return <LoadingPage label="Opening your Dream Credits…" />;
  if (!q.data) {
    return (
      <div className="page page-narrow">
        <PageHeader eyebrow="Dream Funding" title="Dream Credits" />
        <div className="callout callout-muted" role="alert"><IconInfo /><span>{errorMessage(q.error)}</span></div>
      </div>
    );
  }
  const data = q.data;
  const l = data.ledger;
  const now = currentMonthOf(l);
  return (
    <div className="page page-narrow cr-my" data-testid="my-credits">
      <PageHeader
        eyebrow="Dream Funding"
        title="Dream Credits"
        lead="Each program month that counts adds 200 credits ($1 each) to fund your dreams. Here is where yours stand."
        actions={<Link to="/program" className="btn btn-secondary" data-testid="cr-my-program"><IconCalendar /> Program schedule</Link>}
      />
      <Summary l={l} />
      {now && (
        <Card data-testid="cr-my-this-month">
          <CardHead title={`This month · ${fmtMonth(now.month.month)}`} sub={`Month ${now.month.index} of ${now.bucket.months.length} in ${now.bucket.programName}. All three by ${fmtLongDay(lastDayOfMonth(now.month.month))} (Eastern time) earn this month's 200.`} />
          <MonthChecklist checks={now.month.checks} />
        </Card>
      )}
      <Ledger l={l} />
      <RequestForm data={data} />
      <MyRequests requests={data.requests} />
      {data.adjustments.length > 0 && <Adjustments adjustments={data.adjustments} l={l} />}
      <Sessions sessions={data.sessions} />
      <Card data-testid="cr-my-reference">
        <CardHead title="How Dream Credits work" />
        <ul className="cr-reference">{data.reference.map((line) => <li key={line}>{line}</li>)}</ul>
      </Card>
    </div>
  );
}

/* ---------- summary ---------- */

function Summary({ l }: { l: CreditLedger }) {
  const live = liveBuckets(l);
  const t = l.totals;
  return (
    <Card data-testid="cr-my-summary" className="cr-my-summary">
      <div className="cr-my-balance">
        <span className="cr-home-coin" aria-hidden><IconCoin /></span>
        <span>
          <span className="cr-my-amount tnum" data-testid="cr-my-available">{n(t.availableNow)}</span>
          <span className="cr-home-unit"> credits available now</span>
          <span className="cr-home-sub">{l.monthlyRoom <= 0 ? `You've requested this month's ${n(MONTHLY_WITHDRAWAL_LIMIT)}. More can be requested next month.` : t.availableNow > 0 ? `You can request up to ${fmtCredits(Math.min(l.monthlyRoom, t.availableNow))} this month (${n(MONTHLY_WITHDRAWAL_LIMIT)} a month).` : 'Credits you earn become usable the month after.'}</span>
        </span>
      </div>
      <div className="grid grid-4 cr-stats">
        <Stat label="Earned so far" value={<span className="tnum">{n(t.earned)}</span>} />
        <Stat label="In requests" value={<span className="tnum">{n(t.held)}</span>} sub="Held while the Director looks" />
        <Stat label="Approved" value={<span className="tnum">{n(t.used)}</span>} sub="HR pays approved requests through payroll" />
        {t.comingLater > 0 ? <Stat label="Coming later" value={<span className="tnum">{n(t.comingLater)}</span>} sub="Usable next month" />
          : t.expired + t.forfeited > 0 ? <Stat label="No longer usable" value={<span className="tnum">{n(t.expired + t.forfeited)}</span>} sub="Expired or forfeited" />
          : <Stat label="This month" value={<span className="tnum">{n(l.thisMonthRequested)}</span>} sub="Requested so far" />}
      </div>
      {l.expiry && (
        <p className="callout callout-gold" data-testid="cr-my-expiry-signal"><IconCalendar /><span>{expirySignalText(l.expiry, l)}</span></p>
      )}
      <ul className="cr-expiries" data-testid="cr-my-expiries">
        {live.map((b) => (
          <li key={b.programId}>
            <IconCalendar />
            <span>
              <b>{b.programName}</b>: {b.unused > 0 ? <>{fmtCredits(b.unused)} unused, usable until <b>{fmtLongDay(b.expiresOn)}</b></> : <>credits can be used until <b>{fmtLongDay(b.expiresOn)}</b></>}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/* ---------- ledger ---------- */

function Ledger({ l }: { l: CreditLedger }) {
  const buckets = [...l.buckets].sort((a, b) => b.startMonth.localeCompare(a.startMonth));
  return (
    <section className="cr-section" aria-labelledby="cr-ledger-h" data-testid="cr-my-ledger">
      <h2 id="cr-ledger-h" className="cr-section-h">Month by month</h2>
      <p className="muted small cr-ledger-hint">Hover over a month, or tap it, to see why it counted or didn't.</p>
      {buckets.map((b) => (
        <Card key={b.programId} className="cr-my-bucket" data-testid="cr-my-bucket">
          <CardHead
            level={3}
            title={b.programName}
            sub={<>{fmtMonth(b.startMonth)} to {fmtMonth(b.endMonth)} · {b.isExpired ? <>credits expired {fmtLongDay(b.expiresOn)}</> : <>usable until <b>{fmtLongDay(b.expiresOn)}</b></>}</>}
          />
          <div className="cr-tiles">{b.months.map((m) => <MonthTile key={m.month} m={m} />)}</div>
          <p className="cr-bucket-line small muted tnum">Earned {n(b.earned)} · in requests {n(b.held)} · approved {n(b.used)}{b.expired ? ` · expired ${n(b.expired)}` : ''}{b.forfeited ? ` · forfeited ${n(b.forfeited)}` : ''}</p>
        </Card>
      ))}
    </section>
  );
}

/* ---------- request form (mirrors the Dream Credit Withdrawal Request form) ---------- */

const ONLY_ME_BOARD_HINT = "This dream is Only me, so the Dream Team won't add it to the Dream Board. Choose another answer.";

function RequestForm({ data }: { data: MyCredits }) {
  const l = data.ledger;
  const create = useCreateCreditRequest();
  const { toast } = useToast();
  const [dreamText, setDreamText] = useState('');
  const [dreamId, setDreamId] = useState<number | null>(null);
  const [amount, setAmount] = useState('');
  const [board, setBoard] = useState<BoardAnswer | null>(null);
  const [errors, setErrors] = useState<{ dream?: string; amount?: string; board?: string; form?: string }>({});
  const parsed = amount.trim() === '' ? null : Number(amount);
  const amountProblem = parsed === null ? null : checkRequestAmount(l, parsed);
  const room = Math.min(l.monthlyRoom, l.totals.availableNow);
  const open = l.totals.availableNow > 0 && l.monthlyRoom > 0;
  const picked = data.dreams.find((d) => d.id === dreamId) ?? null;
  const onlyMe = !!picked?.isPrivate;

  const submit = () => {
    const e: typeof errors = {};
    if (!dreamText.trim()) e.dream = 'Describe the dream in a few words.';
    if (parsed === null) e.amount = 'Enter how many credits.';
    else if (amountProblem) e.amount = amountProblem.message;
    if (!board) e.board = 'Choose one answer.';
    else if (onlyMe && board === 'please_add') e.board = ONLY_ME_BOARD_HINT;
    setErrors(e);
    if (Object.keys(e).length) return;
    create.mutate({ dreamText: dreamText.trim(), dreamId, amount: parsed!, board: board! }, {
      onSuccess: () => {
        toast(`Request sent: ${fmtCredits(parsed!)}. They're held for it while the Director looks.`, 'success');
        setDreamText(''); setDreamId(null); setAmount(''); setBoard(null); setErrors({});
      },
      onError: (err) => setErrors({ form: errorMessage(err) }),
    });
  };

  return (
    <Card id="request" className="cr-my-form" data-testid="cr-request-form">
      <CardHead title="Dream Credit Withdrawal Request" sub="Be generous to yourself and fund your dreams!" />
      {!open ? (
        <p className="callout callout-muted" data-testid="cr-request-closed">
          <IconInfo />
          <span>{l.totals.availableNow <= 0 ? 'No credits are available to request right now. Credits you earn become usable the month after.' : `You've requested this month's ${n(MONTHLY_WITHDRAWAL_LIMIT)}. You can request more from the 1st of next month.`}</span>
        </p>
      ) : (
        <form className="stack" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <Field label={<>What dream would you like to fund? (brief description) <span className="cr-req" aria-hidden>*</span></>} htmlFor="cr-dream" error={errors.dream}>
            {data.dreams.length > 0 && (
              <select
                className="cr-dream-pick"
                aria-label="Pick one of your dreams (optional)"
                value={dreamId ?? ''}
                data-testid="cr-request-dream-pick"
                onChange={(e) => {
                  const id = e.target.value ? Number(e.target.value) : null;
                  setDreamId(id);
                  const d = data.dreams.find((x) => x.id === id);
                  if (d) { setDreamText(d.title); setErrors((x) => ({ ...x, dream: undefined })); }
                  if (d?.isPrivate && board === 'please_add') setBoard(null);
                }}
              >
                <option value="">Pick one of your dreams (optional)…</option>
                {data.dreams.map((d) => <option key={d.id} value={d.id}>{d.isPrivate ? `${d.title} (Only me)` : d.title}</option>)}
              </select>
            )}
            {onlyMe && (
              <p className="callout callout-muted small" data-testid="cr-request-only-me">
                <IconInfo />
                <span>This dream is Only me. What you write here goes to the Director with your request. You can change the words, and the board question below has an answer for very personal dreams.</span>
              </p>
            )}
            <TextArea id="cr-dream" required aria-required value={dreamText} maxLength={1000} rows={2} data-testid="cr-request-dream"
              onChange={(e) => { setDreamText(e.target.value); setErrors((x) => ({ ...x, dream: undefined })); }} />
          </Field>
          <Field
            label={<>How many credits would you like to withdraw to fund this dream? <span className="cr-req" aria-hidden>*</span></>}
            htmlFor="cr-amount"
            error={errors.amount ?? (amountProblem && parsed !== null ? amountProblem.message : undefined)}
          >
            <TextInput id="cr-amount" type="number" inputMode="numeric" min={1} max={room} step={1} required aria-required aria-describedby="cr-limits" value={amount} className="cr-amount" data-testid="cr-request-amount"
              onChange={(e) => { setAmount(e.target.value); setErrors((x) => ({ ...x, amount: undefined })); }} />
            <div className="hint cr-limits" id="cr-limits" data-testid="cr-request-limits">Available now: {n(l.totals.availableNow)} · You can request up to {n(Math.max(0, l.monthlyRoom))} more this month ({n(MONTHLY_WITHDRAWAL_LIMIT)} a month)</div>
          </Field>
          <fieldset className="cr-fieldset" aria-describedby="cr-board-help" data-testid="cr-request-board">
            <legend>Have you added this dream to the Dream Board? <span className="cr-req" aria-hidden>*</span></legend>
            <p id="cr-board-help" className="muted small cr-board-help">This is not required for dreams of a deeply personal nature, however it is an expectation of the program that dreams sponsored by the Dream Fund Program are shared on the board to inspire others!</p>
            <div className="cr-radios">
              {BOARD_ANSWERS.map((b) => (
                <label key={b} className="cr-radio" data-testid={`cr-board-${b}`}>
                  <input type="radio" name="cr-board" value={b} checked={board === b} disabled={onlyMe && b === 'please_add'}
                    onChange={() => { setBoard(b); setErrors((x) => ({ ...x, board: undefined })); }} /> {BOARD_ANSWER_LABEL[b]}
                  {onlyMe && b === 'please_add' && <span className="muted small"> (not for an Only-me dream)</span>}
                </label>
              ))}
            </div>
            {errors.board && <div className="field"><div className="error" role="alert">{errors.board}</div></div>}
          </fieldset>
          <div className="cr-name-row">
            <span className="cr-name-label">Name</span>
            <span className="cr-name-value" data-testid="cr-request-name">{data.name}</span>
            <span className="muted small">From your account</span>
          </div>
          {errors.form && <div className="callout callout-muted" role="alert"><IconInfo /><span>{errors.form}</span></div>}
          <div className="cr-submit-row">
            <Button type="submit" variant="primary" loading={create.isPending} data-testid="cr-request-submit">Send request</Button>
            <span className="muted small">The credits are held while the Director looks at it. HR pays approved requests through payroll.</span>
          </div>
        </form>
      )}
    </Card>
  );
}

/* ---------- requests ---------- */

const STATUS_CLASS: Record<CreditRequestStatus, string> = { requested: 'chip-gold', approved: 'chip-success', returned: 'chip-warning', cancelled: 'chip-muted' };

function MyRequests({ requests }: { requests: CreditRequestView[] }) {
  const cancel = useCancelCreditRequest();
  const { toast } = useToast();
  const [asking, setAsking] = useState<CreditRequestView | null>(null);
  return (
    <Card pad={false} data-testid="cr-my-requests">
      <div className="card-pad cr-card-head"><CardHead title="Your requests" /></div>
      {!requests.length ? (
        <div className="card-pad"><EmptyState icon={<IconStar />} title="No requests yet">When you ask for credits for a dream, it shows up here with the Director's answer.</EmptyState></div>
      ) : (
        <ul className="cr-requests">
          {requests.map((r) => (
            <li key={r.id} className={`cr-request${r.status === 'requested' ? ' is-pending' : ''}`} data-testid="cr-my-request" data-status={r.status}>
              <div className="cr-request-main">
                <div className="cr-request-top">
                  <span className="cr-request-amount tnum">{fmtCredits(r.amount)}</span>
                  <Chip className={STATUS_CLASS[r.status]} data-testid="cr-my-request-status">{r.status === 'approved' && <IconCheck />}{CREDIT_REQUEST_STATUS_LABEL[r.status]}</Chip>
                </div>
                <p className="cr-request-dream">“{r.dreamText}”</p>
                <div className="cr-request-meta">
                  <span>Asked {etDay(r.createdAt)}</span>
                  <span>Dream Board: {BOARD_ANSWER_LABEL[r.board]}</span>
                  {r.decidedAt && r.status === 'approved' && <span>Approved {etDay(r.decidedAt)}</span>}
                  {r.decidedAt && r.status === 'returned' && <span>Returned {etDay(r.decidedAt)} · the credits are back in your balance</span>}
                  {r.decidedAt && r.status === 'cancelled' && <span>Cancelled {etDay(r.decidedAt)}</span>}
                  {r.status === 'requested' && <span>Waiting for the Director</span>}
                </div>
                {r.directorNote && <p className="cr-request-note" data-testid="cr-my-request-note"><b>Note from the Director:</b> {r.directorNote}</p>}
              </div>
              {r.status === 'requested' && (
                <div className="cr-request-actions">
                  <Button variant="secondary" size="sm" onClick={() => setAsking(r)} data-testid="cr-my-request-cancel">Cancel request</Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={!!asking}
        onClose={() => setAsking(null)}
        title="Cancel this request?"
        body={asking ? `The ${fmtCredits(asking.amount)} go back to your balance, and you can ask again whenever you like.` : ''}
        confirmLabel="Cancel request"
        cancelLabel="Keep it"
        loading={cancel.isPending}
        onConfirm={() => {
          if (!asking) return;
          cancel.mutate(asking.id, {
            onSuccess: () => { toast('Request cancelled. The credits are back in your balance.', 'success'); setAsking(null); },
            onError: (e) => { toast(errorMessage(e), 'error'); setAsking(null); },
          });
        }}
      />
    </Card>
  );
}

/* ---------- changes made by the Director ---------- */

function Adjustments({ adjustments, l }: { adjustments: MyCreditAdjustment[]; l: CreditLedger }) {
  const program = (id: number) => l.buckets.find((b) => b.programId === id)?.programName ?? '';
  const sign = (a: MyCreditAdjustment) => (a.kind === 'add' || a.kind === 'count_month' ? '+' : '−');
  return (
    <Card data-testid="cr-my-adjustments">
      <CardHead title="Changes by the Director" />
      <ul className="cr-adjust-list">
        {adjustments.map((a) => (
          <li key={a.id} className="cr-adjust" data-testid="cr-my-adjustment">
            <div className="cr-adjust-main">
              <div className="cr-adjust-top">
                <span className="cr-adjust-what">{ADJUSTMENT_KIND_LABEL[a.kind]}{a.kind === 'count_month' && a.month ? `: ${fmtMonth(a.month)}` : ''}</span>
                <span className="tnum">{sign(a)}{n(a.amount)}</span>
              </div>
              {a.reason && <p className="cr-adjust-reason">{a.reason}</p>}
              <span className="muted small">{etDay(a.createdAt)}{program(a.programId) ? ` · ${program(a.programId)}` : ''}</span>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/* ---------- sessions that counted ---------- */

const KIND_LABEL: Record<AttendedSession['kind'], string> = { one_on_one: 'One-on-one', group_session: 'Group session', program_event: 'Program event' };

function Sessions({ sessions }: { sessions: AttendedSession[] }) {
  const byMonth = useMemo(() => {
    const m = new Map<string, AttendedSession[]>();
    for (const s of sessions) m.set(s.month, [...(m.get(s.month) ?? []), s]);
    return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [sessions]);
  return (
    <Card data-testid="cr-my-sessions">
      <CardHead title="Sessions you attended" sub="Every one-on-one, group session and program event that counts towards your months. Times are US Eastern." />
      {!byMonth.length ? (
        <EmptyState icon={<IconMessage />} title="Nothing yet">Your one-on-ones and the sessions you join will be listed here.</EmptyState>
      ) : (
        <div className="cr-att">
          {byMonth.map(([month, list], i) => (
            <details key={month} className="cr-details cr-att-month" open={i < 3} data-testid="cr-my-session-month">
              <summary><span className="cr-att-h">{fmtMonth(month)}</span><span className="muted small">{list.length === 1 ? '1 session' : `${list.length} sessions`}</span></summary>
              <ul className="cr-sessions">
                {list.map((s) => (
                  <li key={`${s.kind}-${s.at}-${s.title}`} data-testid="cr-my-session" data-kind={s.kind}>
                    <span className="cr-session-when tnum">{etDay(s.at)} · {fmtEasternTime(s.at)} ET</span>
                    <span className="cr-session-what"><b>{s.kind === 'one_on_one' ? 'One-on-one' : s.title}</b> · {s.kind === 'one_on_one' ? `with ${s.detail}` : s.kind === 'group_session' ? `${KIND_LABEL[s.kind]}, ${s.detail}` : s.detail}</span>
                  </li>
                ))}
              </ul>
            </details>
          ))}
        </div>
      )}
      <p className="muted small cr-foot"><IconClipboard /> Something missing? Tell your coach, and the Director can record it.</p>
    </Card>
  );
}
