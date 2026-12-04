/**
 * /program: the schedule of the program the dreamer is in (anyone with an open enrollment). Month 1 to 10, each
 * month's events in US Eastern time, and the program surveys sent to them. Credit states appear only when Dream
 * Credits are visible to them (`creditsVisible` from the server, and `auth.credits`); otherwise nothing here
 * mentions credits.
 */
import { Link } from 'react-router';
import { useAuth } from '@/auth/AuthContext';
import { Card, CardHead, Chip, EmptyState, LoadingPage, PageHeader } from '@/components/ui';
import { IconCalendar, IconCheck, IconCompass, IconInfo } from '@/components/icons';
import { Tooltip } from '@/components/Tooltip';
import { ApiRequestError, errorMessage } from '@/api/client';
import { useMyCredits, useMyProgram } from '@/api/creditHooks';
import { PROGRAM_EVENT_KIND_LABEL, monthReasonForDreamer, type LedgerMonth } from '@shared/credits';
import { dayOfInstant, fmtEasternTime, fmtLongDay, fmtMonth, monthOfInstant } from '@shared/zone';
import { DreamerStateChip } from './dreamerCredits';

const etDay = (iso: string) => fmtLongDay(dayOfInstant(iso));

export function MyProgramPage() {
  const { auth } = useAuth();
  const q = useMyProgram(auth?.user.role === 'dreamer');
  const credits = useMyCredits();
  if (q.isLoading) return <LoadingPage label="Opening your program…" />;
  if (!q.data) {
    const none = q.error instanceof ApiRequestError && q.error.status === 404;
    return (
      <div className="page page-narrow">
        {none ? (
          <EmptyState icon={<IconCompass />} title="No program schedule right now" action={<Link to="/home" className="btn btn-primary">Go home</Link>}>
            When you're part of a program, its sessions and events show up here.
          </EmptyState>
        ) : (
          <div className="callout callout-muted" role="alert"><IconInfo /><span>{errorMessage(q.error)}</span></div>
        )}
      </div>
    );
  }
  const p = q.data;
  const nowMonth = monthOfInstant(Date.now());
  const first = p.months[0]?.month;
  const last = p.months[p.months.length - 1]?.month;
  const showCredits = p.creditsVisible && !!auth?.credits;
  const bucket = showCredits ? credits.data?.ledger.buckets.find((b) => b.programId === p.program.id) : undefined;
  const ledgerMonth = (m: string): LedgerMonth | undefined => bucket?.months.find((x) => x.month === m);
  return (
    <div className="page page-narrow cr-my" data-testid="my-program">
      <PageHeader
        eyebrow="Your program"
        title={p.program.name}
        lead={<>{first && last ? `${fmtMonth(first)} to ${fmtMonth(last)} · ${p.months.length} months.` : ''} {p.program.description}</>}
        actions={showCredits ? <Link to="/credits" className="btn btn-secondary" data-testid="program-credits-link">Dream Credits</Link> : undefined}
      />
      <Card data-testid="program-schedule">
        <CardHead title="Schedule" sub="Times are US Eastern." />
        <ol className="cr-schedule">
          {p.months.map((m) => {
            const lm = showCredits ? ledgerMonth(m.month) : undefined;
            const isNow = m.month === nowMonth;
            return (
              <li key={m.month} className={`cr-sched-month${isNow ? ' is-now' : ''}`} data-testid="program-month" data-month={m.month}>
                <div className="cr-sched-head">
                  <span className="cr-sched-label">Month {m.index}</span>
                  <span className="cr-sched-name">{fmtMonth(m.month)}</span>
                  {isNow && <Chip className="chip-session">This month</Chip>}
                  {lm && (lm.state === 'earned' && !lm.cappedPartly
                    ? <span className="cr-sched-credit" data-testid="program-month-credit" data-state={lm.state}><DreamerStateChip state={lm.state} /></span>
                    : <Tooltip tip={monthReasonForDreamer(lm)} className="cr-sched-credit" testId="program-month-credit" data={{ 'data-state': lm.state }}><DreamerStateChip state={lm.state} /></Tooltip>)}
                </div>
                {m.events.length ? (
                  <ul className="cr-events">
                    {m.events.map((e) => (
                      <li key={e.id} className="cr-event" data-testid="program-event">
                        <div className="cr-event-main">
                          <span className="cr-event-when tnum">{etDay(e.startsAt)} · {fmtEasternTime(e.startsAt)}{e.endsAt ? `–${fmtEasternTime(e.endsAt)}` : ''} ET</span>
                          <span className="cr-event-title">{e.title}</span>
                          {(e.location || e.description) && <span className="muted small">{[e.location, e.description].filter(Boolean).join(' · ')}</span>}
                        </div>
                        <Chip className="chip-muted">{PROGRAM_EVENT_KIND_LABEL[e.kind]}</Chip>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="muted small cr-sched-empty">No program events scheduled this month. Your one-on-ones and group sessions are in Sessions and Groups.</p>
                )}
              </li>
            );
          })}
        </ol>
      </Card>
      {p.surveys.length > 0 && (
        <Card data-testid="program-surveys">
          <CardHead title="Program surveys" sub="Short surveys at the start, middle and end of the program." />
          <ul className="cr-prog-surveys">
            {p.surveys.map((s) => (
              <li key={s.id} data-testid="program-survey">
                <span className="grow">
                  <Link to={`/surveys/${s.id}`} className="cr-person-link">{s.title}</Link>
                  <span className="muted small"> · sent {etDay(s.sentAt)}</span>
                </span>
                {s.submittedAt ? <Chip className="chip-success"><IconCheck /> Done</Chip> : <Link to={`/surveys/${s.id}`} className="btn btn-primary btn-sm">Answer</Link>}
              </li>
            ))}
          </ul>
        </Card>
      )}
      <p className="muted small cr-coin-note"><IconCalendar /> Missing something? Your coach has the full picture.</p>
    </div>
  );
}
