/**
 * Dream Credits for the dreamer: the signals that appear on every dreamer page (a banner and a once-per-open dialog),
 * the Home card, and the pieces the /credits and /program pages share (month tiles with their tooltip, the
 * three-requirement checklist).
 *
 * Everything here renders nothing unless `auth.credits` is set: the server sets it only in the dreamer view and only
 * while Dream Credits are on for them. People never enrolled, people whose credits are off, and every coach see none
 * of it. Wording is the dreamer's: calm, specific, never "need", never a hint of late credit before it happens.
 */
import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { useAuth } from '@/auth/AuthContext';
import { Button, Card, CardHead, Chip, Modal, Skeleton } from '@/components/ui';
import { IconCalendar, IconCheck, IconClipboard, IconCoin, IconInfo } from '@/components/icons';
import { Tooltip } from '@/components/Tooltip';
import { useMyCredits } from '@/api/creditHooks';
import {
  MONTH_STATE_LABEL, MONTHLY_WITHDRAWAL_LIMIT, blockingSurveyText, expirySignalText, fmtCredits, joinTitles, monthReasonForDreamer,
  type CreditBucket, type CreditLedger, type LedgerMonth, type MonthChecks, type MonthState,
} from '@shared/credits';
import { fmtLongDay, fmtMonth } from '@shared/zone';

/** "1,200" */
export const n = (v: number) => v.toLocaleString('en-US');

/** The page the request form lives on, scrolled to the form. */
export const REQUEST_FORM_PATH = '/credits#request';

/* ---------- the signals: banner on every page, dialog once per open ---------- */

const SEEN_KEY = (userId: number) => `dc.credits.onOpen.${userId}`;
const memorySeen = new Set<string>();
function readSeen(userId: number): Set<string> {
  try {
    const raw = window.sessionStorage.getItem(SEEN_KEY(userId));
    return new Set([...memorySeen, ...(raw ? (JSON.parse(raw) as string[]) : [])]);
  } catch {
    return new Set(memorySeen);
  }
}
function writeSeen(userId: number, seen: Set<string>) {
  for (const s of seen) memorySeen.add(s);
  try { window.sessionStorage.setItem(SEEN_KEY(userId), JSON.stringify([...seen])); } catch { /* private mode: memory only */ }
}

/** The survey the current page answers, if it is /surveys/:id. */
function surveyOnPage(pathname: string): number | null {
  const m = /^\/surveys\/(\d+)\/?$/.exec(pathname);
  return m ? Number(m[1]) : null;
}

/**
 * Rendered by DreamerShell above every page. Two signals, both "impossible to miss" without being alarming:
 * - a counted survey is outstanding (months don't earn credits while it is open): button straight to the survey;
 * - an urgent expiry (just enough months left to request everything at 400 a month): button to the request form, or,
 *   once this month's 400 is requested, the day they can request the rest (no button: the form is closed till then).
 * On the page of the survey it points to, the survey line is left out: that page carries the same note itself.
 */
export function CreditSignals() {
  const { auth } = useAuth();
  const { pathname } = useLocation();
  const nav = useNavigate();
  const credits = auth?.credits ?? null;
  const userId = auth?.user.id ?? 0;
  const here = surveyOnPage(pathname);
  const blocking = credits?.blockingSurveys ?? [];
  const surveys = blocking.filter((s) => s.id !== here);
  const urgent = credits?.expiry?.level === 'urgent' ? credits.expiry : null;
  const room = credits ? { monthlyRoom: credits.monthlyRoom, currentMonth: credits.currentMonth } : undefined;
  const canRequestNow = (credits?.monthlyRoom ?? 0) > 0;
  const onCredits = pathname === '/credits';

  // The once-per-open dialog: each signal is shown once per tab (sessionStorage), and never for the page it points to.
  const [dialog, setDialog] = useState<{ surveys: { id: number; title: string; keepsEarning: boolean }[]; urgent: typeof urgent } | null>(null);
  const signature = `${blocking.map((s) => s.id).join(',')}|${urgent?.expiresOn ?? ''}|${canRequestNow}|${here ?? ''}|${onCredits}`;
  useEffect(() => {
    if (!credits || !userId) return;
    const seen = readSeen(userId);
    const parts = [...blocking.map((s) => ({ key: `s${s.id}`, skip: s.id === here })), ...(urgent && canRequestNow ? [{ key: `u${urgent.expiresOn}`, skip: onCredits }] : [])];
    const fresh = parts.filter((p) => !seen.has(p.key));
    if (!fresh.length) return;
    for (const p of fresh) seen.add(p.key);
    writeSeen(userId, seen);
    const show = fresh.filter((p) => !p.skip).map((p) => p.key);
    if (!show.length) return;
    const shownSurveys = blocking.filter((s) => show.includes(`s${s.id}`));
    setDialog({ surveys: shownSurveys, urgent: urgent && show.includes(`u${urgent.expiresOn}`) ? urgent : null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, userId, !!credits]);

  if (!credits) return null;
  const goRequest = () => {
    if (onCredits) document.getElementById('request')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    else nav(REQUEST_FORM_PATH);
  };

  const lines = (
    <>
      {surveys.length > 0 && (
        <div className="cr-signal" data-testid="credit-signal-survey">
          <IconClipboard />
          <p className="cr-signal-text">{blockingSurveyText(surveys)}</p>
          <Link to={`/surveys/${surveys[0]!.id}`} className="btn btn-gold btn-sm cr-signal-btn" data-testid="credit-signal-survey-go" aria-label={`Take the ${surveys[0]!.title} now`}>
            Take the survey
          </Link>
        </div>
      )}
      {urgent && (
        <div className="cr-signal" data-testid="credit-signal-expiry">
          <IconCalendar />
          <p className="cr-signal-text">{expirySignalText(urgent, room)}</p>
          {canRequestNow && <Button variant="gold" size="sm" className="cr-signal-btn" onClick={goRequest} data-testid="credit-signal-expiry-go">Plan my requests</Button>}
        </div>
      )}
    </>
  );

  const d = dialog;
  return (
    <>
      {(surveys.length > 0 || urgent) && (
        <section className="cr-signals" aria-label="Dream Credits" data-testid="credit-signals">
          <div className="cr-signals-inner">{lines}</div>
        </section>
      )}
      {d && (
        <Modal
          open
          onClose={() => setDialog(null)}
          title={d.surveys.some((s) => s.keepsEarning) ? 'Keep your Dream Credits earning' : d.surveys.length ? 'A survey is waiting for you' : 'Plan your Dream Credit requests'}
          footer={
            <>
              <Button variant="secondary" onClick={() => setDialog(null)} data-testid="credit-dialog-later">Later</Button>
              {d.surveys.length ? (
                <Button variant="primary" onClick={() => { setDialog(null); nav(`/surveys/${d.surveys[0]!.id}`); }} data-testid="credit-dialog-go">Take the survey now</Button>
              ) : (
                <Button variant="primary" onClick={() => { setDialog(null); goRequest(); }} data-testid="credit-dialog-go">Plan my requests</Button>
              )}
            </>
          }
        >
          <div className="stack" data-testid="credit-dialog">
            {d.surveys.length > 0 && <p className="cr-dialog-lead">{blockingSurveyText(d.surveys)}</p>}
            {d.surveys.length > 0 && <p className="muted small">It opens straight away, and your answers are saved as you go.</p>}
            {d.urgent && <p className={d.surveys.length ? 'callout callout-gold' : 'cr-dialog-lead'}>{d.surveys.length ? <IconCalendar /> : null}<span>{expirySignalText(d.urgent, room)}</span></p>}
          </div>
        </Modal>
      )}
    </>
  );
}

/* ---------- months ---------- */

const DREAMER_STATE_CLASS: Record<MonthState, string> = {
  earned: 'chip-success',
  earned_late: 'chip-success',
  counted: 'chip-session',
  missed: 'chip-warning',
  in_progress: 'cr-chip-live',
  upcoming: 'chip-muted',
  not_counted: 'chip-muted',
  capped: 'chip-muted',
};

export function DreamerStateChip({ state }: { state: MonthState }) {
  const done = state === 'earned' || state === 'earned_late' || state === 'counted';
  return <Chip className={`cr-state ${DREAMER_STATE_CLASS[state]}`}>{done && <IconCheck />}{MONTH_STATE_LABEL[state].dreamer}</Chip>;
}

/** One month of the ledger. Every month but a plain earned one explains itself in a tooltip (hover, focus or tap). */
export function MonthTile({ m, compact }: { m: LedgerMonth; compact?: boolean }) {
  const body = (
    <>
      <span className="cr-tile-top">
        <span className="cr-tile-month">{fmtMonth(m.month, true)}</span>
        <span className="cr-tile-index">Month {m.index}</span>
      </span>
      <DreamerStateChip state={m.state} />
      {!compact && <span className="cr-tile-amount tnum">{m.amount > 0 ? `+${n(m.amount)}` : '–'}</span>}
    </>
  );
  const attrs = { 'data-state': m.state, 'data-month': m.month };
  if (m.state === 'earned' && !m.cappedPartly) {
    return <div className="cr-tile" data-testid="cr-my-month" {...attrs}>{body}</div>;
  }
  return (
    <Tooltip tip={monthReasonForDreamer(m)} className="cr-tile cr-tile-why" testId="cr-my-month" data={attrs}>
      {body}
      <span className="cr-tile-info" aria-hidden><IconInfo /></span>
    </Tooltip>
  );
}

/** The three things a month asks for, as ✓ / · with words. */
export function MonthChecklist({ checks, compact }: { checks: MonthChecks; compact?: boolean }) {
  const items: { done: boolean; label: string; todo: string; extra?: React.ReactNode; key: string }[] = [
    { key: 'one', done: checks.oneOnOnes > 0, label: 'One-on-one with your coach', todo: 'Not yet this month' },
    { key: 'event', done: checks.events > 0, label: 'A group session or program event', todo: 'Not yet this month' },
    {
      key: 'surveys',
      done: checks.outstandingSurveys.length === 0,
      label: 'Dream Credits surveys done',
      todo: `${joinTitles(checks.outstandingSurveys.map((s) => s.title))} still open`,
      extra: checks.outstandingSurveys[0] ? <Link to={`/surveys/${checks.outstandingSurveys[0].surveyId}`} className="cr-check-link hit" data-testid="cr-check-survey">Open it</Link> : null,
    },
  ];
  return (
    <ul className={`cr-checks${compact ? ' is-compact' : ''}`} data-testid="cr-checklist">
      {items.map((it) => (
        <li key={it.key} className={it.done ? 'is-done' : ''} data-done={it.done ? '1' : '0'}>
          <span className="cr-check-mark" aria-hidden>{it.done ? <IconCheck /> : '·'}</span>
          <span className="cr-check-text">
            <span className="cr-check-label">{it.label}<span className="sr-only">{it.done ? ': done' : ': not yet'}</span></span>
            {!it.done && <span className="cr-check-sub">{it.todo}{it.extra ? <> · {it.extra}</> : null}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The bucket whose month is running now (the program they are earning in), if any. */
export function currentMonthOf(l: CreditLedger): { bucket: CreditBucket; month: LedgerMonth } | null {
  for (const b of l.buckets) {
    const m = b.months.find((x) => x.state === 'in_progress');
    if (m) return { bucket: b, month: m };
  }
  return null;
}

/** Buckets that can still be used, earliest expiry first. */
export const liveBuckets = (l: CreditLedger) => l.buckets.filter((b) => !b.isExpired).sort((a, b) => a.expiresOn.localeCompare(b.expiresOn));

/* ---------- Home card ---------- */

export function HomeCreditsCard() {
  const { auth } = useAuth();
  const q = useMyCredits();
  if (!auth?.credits) return null;
  const l = q.data?.ledger;
  if (!l && q.isError) {
    return (
      <Card data-testid="home-credits" className="cr-home">
        <CardHead title="Dream Credits" sub="Your Dream Funding balance" />
        <p className="muted small" data-testid="home-credits-error">Your Dream Credits didn't load just now.</p>
        <div className="cr-home-actions">
          <Button variant="secondary" size="sm" onClick={() => void q.refetch()} loading={q.isFetching} data-testid="home-credits-retry">Try again</Button>
          <Link to="/credits" className="btn btn-ghost btn-sm">Open Dream Credits</Link>
        </div>
      </Card>
    );
  }
  if (!l) {
    return <Card data-testid="home-credits" aria-busy><div className="stack"><Skeleton h={18} w="40%" /><Skeleton h={28} w="30%" /><Skeleton h={14} w="80%" /></div></Card>;
  }
  const now = currentMonthOf(l);
  const withUnused = liveBuckets(l).filter((b) => b.unused > 0);
  const nextExpiry = withUnused[0] ?? liveBuckets(l)[0] ?? null;
  const canRequest = l.totals.availableNow > 0 && l.monthlyRoom > 0;
  const signal = l.expiry;
  return (
    <Card data-testid="home-credits" className="cr-home">
      <CardHead
        title="Dream Credits"
        sub="Your Dream Funding balance"
        actions={<Link to="/credits" className="btn btn-ghost btn-sm" data-testid="home-credits-open">Open Dream Credits</Link>}
      />
      <div className="cr-home-balance">
        <span className="cr-home-coin" aria-hidden><IconCoin /></span>
        <span>
          <span className="cr-home-amount tnum" data-testid="home-credits-available">{n(l.totals.availableNow)}</span>
          <span className="cr-home-unit"> available now</span>
          {l.totals.held > 0 && <span className="cr-home-sub">{n(l.totals.held)} held in a request</span>}
        </span>
      </div>
      {nextExpiry && !(signal && signal.programId === nextExpiry.programId) && (
        <p className="cr-home-expiry small" data-testid="home-credits-expiry">
          {withUnused.length ? `${fmtCredits(nextExpiry.unused)} usable until ${fmtLongDay(nextExpiry.expiresOn)}` : `Credits from ${nextExpiry.programName} can be used until ${fmtLongDay(nextExpiry.expiresOn)}`}
        </p>
      )}
      {signal && (
        <p className="callout callout-gold cr-home-signal" data-testid="home-credits-signal"><IconCalendar /><span>{expirySignalText(signal, l)}</span></p>
      )}
      {now && (
        <div className="cr-home-month">
          <div className="cr-home-month-h">This month · {fmtMonth(now.month.month)}</div>
          <MonthChecklist checks={now.month.checks} compact />
        </div>
      )}
      {canRequest && (
        <div className="cr-home-actions">
          <Link to={REQUEST_FORM_PATH} className="btn btn-secondary btn-sm" data-testid="home-credits-request">Request credits</Link>
          <span className="muted small">Up to {n(Math.min(l.monthlyRoom, l.totals.availableNow))} this month ({n(MONTHLY_WITHDRAWAL_LIMIT)} a month)</span>
        </div>
      )}
    </Card>
  );
}
