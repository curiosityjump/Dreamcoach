/**
 * One coach (/director/coaches/:coachId): who they are, how their dreamers are
 * doing, month trends for their dreamers, and the dreamers themselves with a row
 * per dreamer that opens the dreamer's staff page. Figures are context for a
 * conversation with the coach, never a ranking.
 */
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import type { DreamerEntry, CoachSummary } from '@shared/types';
import { useCoachDetail } from '@/api/hooks';
import { ApiRequestError, errorMessage } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import { staffDreamerPath } from '@/app/routes';
import { Avatar, Button, Card, CareKey, Chip, ConfirmDialog, EmptyState, LoadingPage } from '@/components/ui';
import { IconArrowLeft, IconArrowRight, IconCalendar, IconCompass, IconGrid, IconInfo, IconPlay, IconTarget, IconUsers } from '@/components/icons';
import { num, pct, plural, relativeTime } from '@/lib/format';
import { useKpiReviews } from '@/api/kpiHooks';
import { useStartReviewAndOpen } from '@/features/kpis/KpiPages';
import { kpiPersonPath, kpiReviewPath, kpisPath } from '@/features/kpis/kpiShared';
import { CareCell, ComparisonCaveat, DreamsCell, HowCalculated, KeyFigures, LastSelfCell, LastSessionCell, MoreFacts, PersonCell, StatGroup, TableScroll, achievedCount, summaryStatGroups } from './DirectorMetrics';
import { DirectorTrendGrid } from './DirectorCharts';
import { DummyTag } from '@/features/shared/DummyTag';
import { useDummyNotice } from '@/features/shared/DummyData';

/* ---------- Header ---------- */

function CoachHeader({ summary, isSelf }: { summary: CoachSummary; isSelf: boolean }) {
  const { coach } = summary;
  const isDirector = coach.role === 'director';
  const hasCoachedDreamers = summary.dreamers > 0;
  // Starts a Dream Team KPI review with this person, or opens the one already under way.
  const review = useStartReviewAndOpen();
  const live = useKpiReviews(coach.id, !isSelf).data?.find((r) => r.status === 'live');
  // Starting a review creates a record the coach can see, so one question comes first.
  const [askReview, setAskReview] = useState(false);
  const first = coach.name.split(' ')[0] ?? coach.name;
  useDummyNotice(summary.isDummy);
  return (
    <div className="dir-coach-head" data-testid="director-coach-header">
      <div className="dir-coach-head-main">
        <Avatar initials={coach.initials} size="lg" tone={isDirector ? 'plum' : 'gold'} />
        <div className="dir-coach-head-text">
          <div className="eyebrow">{isDirector ? (hasCoachedDreamers ? 'Director · coaching directly' : 'Director') : 'Dream Coach'}</div>
          <h1 className="dir-coach-name">
            {coach.name}
            {isSelf && <Chip className="chip-muted">You</Chip>}
            {summary.isDummy && <DummyTag />}
          </h1>
          <div className="dir-coach-meta">
            <span><IconUsers /> {plural(summary.dreamers, 'dreamer')}{summary.dreamers !== summary.activeDreamers ? ` · ${summary.activeDreamers} active` : ''}</span>
            <span><IconCalendar /> {plural(summary.sessionsTotal, 'session')} run in the program</span>
          </div>
        </div>
      </div>
      <div className="dir-coach-head-actions">
        {/* With nobody assigned there are no dreamers to filter by; the empty card links to All dreamers instead. */}
        {hasCoachedDreamers && <Link to={`/director/dreamers?coach=${coach.id}`} className="btn btn-secondary" data-testid="director-coach-dreamers-link"><IconUsers /> Their dreamers in All dreamers</Link>}
        <Link to={isSelf ? kpisPath : kpiPersonPath(coach.id)} className="btn btn-secondary" data-testid="director-coach-kpis-link"><IconTarget /> {isSelf ? 'My KPIs' : 'KPIs'}</Link>
        {!isSelf && (live
          ? <Link to={kpiReviewPath(live.id)} className="btn btn-secondary" data-testid="director-coach-open-review"><IconPlay /> Open the review <span className="kp-live"><span className="kp-live-dot" /> Under way</span></Link>
          : <Button variant="secondary" loading={review.pending} onClick={() => setAskReview(true)} data-testid="director-coach-start-review"><IconPlay /> Start KPI review</Button>)}
        {isSelf && hasCoachedDreamers && <Link to="/coach" className="btn btn-primary" data-testid="director-coach-my-coaching"><IconGrid /> My coaching</Link>}
      </div>
      <ConfirmDialog
        open={askReview}
        onClose={() => setAskReview(false)}
        onConfirm={() => { setAskReview(false); review.begin(coach.id); }}
        title={`Start a KPI review with ${first} now?`}
        body={`This opens a new review that ${first} can see straight away. If you started it by mistake you can discard it from the review page.`}
        confirmLabel="Start review"
        cancelLabel="Not now"
        loading={review.pending}
      />
    </div>
  );
}

/* ---------- Their dreamers ---------- */

function CoachedDreamersTable({ rows }: { rows: DreamerEntry[] }) {
  const nav = useNavigate();
  return (
    <TableScroll>
      <table className="table dir-table dir-coach-dreamers-table" data-testid="director-coach-dreamers-table">
        <thead>
          <tr>
            <th scope="col">Dreamer</th>
            <th scope="col">Last session</th>
            <th scope="col">Last self activity</th>
            <th scope="col">CARE</th>
            <th scope="col">Dreams</th>
            <th scope="col" className="num">Active intention items</th>
            <th scope="col"><span className="sr-only">Open</span></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((e) => (
            <tr
              key={e.dreamer.id}
              className="clickable dir-row"
              tabIndex={0}
              onClick={() => nav(staffDreamerPath(e.dreamer.id))}
              onKeyDown={(ev) => { if (ev.key === 'Enter') nav(staffDreamerPath(e.dreamer.id)); }}
              data-testid="director-coach-dreamers-row"
              data-dreamer-id={e.dreamer.id}
            >
              <td><PersonCell initials={e.dreamer.initials} name={e.dreamer.name} about={e.dreamer.about} status={e.dreamer.status} dummy={e.dreamer.isDummy} /></td>
              <td><LastSessionCell snapshot={e.snapshot} /></td>
              <td><LastSelfCell snapshot={e.snapshot} /></td>
              <td><CareCell careAverage={e.careAverage} latest={e.snapshot.latest} /></td>
              <td className="dir-dreams-cell"><DreamsCell dreamAverage={e.dreamAverage} achieved={achievedCount(e.snapshot)} /></td>
              <td className="num tnum dir-num-lg">{e.snapshot.activeActions}</td>
              <td className="dir-row-open"><IconArrowRight /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

function CoachedDreamersCards({ rows }: { rows: DreamerEntry[] }) {
  const nav = useNavigate();
  return (
    <div className="dir-cards" data-testid="director-coach-dreamers-cards">
      {rows.map((e) => (
        <Card
          key={e.dreamer.id}
          className="dir-card dir-card-compact"
          pad="sm"
          onClick={() => nav(staffDreamerPath(e.dreamer.id))}
          data-testid="director-coach-dreamers-card"
          data-dreamer-id={e.dreamer.id}
        >
          <div className="row" style={{ alignItems: 'flex-start' }}>
            <div className="grow">
              <PersonCell
                initials={e.dreamer.initials}
                name={<Link to={staffDreamerPath(e.dreamer.id)} className="dir-person-link" onClick={(ev) => ev.stopPropagation()}>{e.dreamer.name}</Link>}
                about={e.dreamer.about}
                status={e.dreamer.status}
                dummy={e.dreamer.isDummy}
              />
            </div>
            <IconArrowRight className="dir-card-arrow" />
          </div>
          <KeyFigures items={[
            { label: 'Last session', value: e.snapshot.openSession ? 'In progress' : e.snapshot.lastSession ? relativeTime(e.snapshot.lastSession.occurredAt) : 'None yet' },
            { label: 'CARE', value: <span className="tnum">{e.careAverage == null ? '—' : num(e.careAverage)}</span> },
            { label: 'Dreams', value: <span className="tnum">{pct(e.dreamAverage)}</span> },
          ]} />
          <MoreFacts who={e.dreamer.name}>
            <dl className="dir-card-facts">
              <div><dt>Last session</dt><dd><LastSessionCell snapshot={e.snapshot} /></dd></div>
              <div><dt>Last self activity</dt><dd><LastSelfCell snapshot={e.snapshot} /></dd></div>
              <div><dt>CARE</dt><dd><CareCell careAverage={e.careAverage} latest={e.snapshot.latest} /></dd></div>
              <div><dt>Dreams</dt><dd><DreamsCell dreamAverage={e.dreamAverage} achieved={achievedCount(e.snapshot)} /></dd></div>
              <div><dt>Active intention items</dt><dd className="tnum">{e.snapshot.activeActions}</dd></div>
            </dl>
          </MoreFacts>
        </Card>
      ))}
    </div>
  );
}

/* ---------- Page ---------- */

function BackLink() {
  return <Link to="/director" className="dir-back" data-testid="director-coach-back"><IconArrowLeft /> Team overview</Link>;
}

function NotFound() {
  return (
    <div className="page page-narrow dir-page">
      <BackLink />
      <Card className="dir-notfound">
        <EmptyState icon={<IconCompass />} title="We couldn’t find that coach" action={<Link to="/director" className="btn btn-primary">Back to the team</Link>}>
          The link may be out of date, or the coach may no longer be part of the Dream Team.
        </EmptyState>
      </Card>
    </div>
  );
}

export function DirectorCoachPage() {
  const { coachId: raw } = useParams();
  const { auth } = useAuth();
  const coachId = raw && /^\d+$/.test(raw) ? Number(raw) : null;
  const detail = useCoachDetail(coachId);

  if (coachId == null) return <NotFound />;
  if (detail.isPending) return <div className="page page-wide"><LoadingPage label="Opening their dreamers…" /></div>;
  if (detail.isError) {
    if (detail.error instanceof ApiRequestError && detail.error.status === 404) return <NotFound />;
    return (
      <div className="page page-wide dir-page">
        <BackLink />
        <div className="callout callout-muted" role="alert">
          <IconInfo />
          <span className="grow">{errorMessage(detail.error)}</span>
          <Button variant="secondary" size="sm" onClick={() => void detail.refetch()} loading={detail.isFetching}>Try again</Button>
        </div>
      </div>
    );
  }

  const { summary, dreamers, months } = detail.data;
  const isSelf = auth?.user.id === summary.coach.id;
  const first = summary.coach.name.split(' ')[0] ?? summary.coach.name;

  return (
    <div className="page page-wide dir-page" data-testid="director-coach">
      <BackLink />
      <CoachHeader summary={summary} isSelf={isSelf} />

      <div className="dir-stat-groups">
        {summaryStatGroups(summary).map((g) => <StatGroup key={g.label} label={g.label} items={g.items} testPrefix="director-coach-stat" />)}
      </div>

      <section className="dir-section" aria-labelledby="dir-coach-trends-heading">
        <div className="dir-section-head">
          {summary.dreamers > 0 ? (
            <>
              <h2 id="dir-coach-trends-heading">Trends for {first}’s dreamers</h2>
              <span className="dir-section-sub">Month by month across these dreamers. Coaching sessions and self check-ins stay side by side so both kinds of activity are visible.</span>
            </>
          ) : (
            <>
              <h2 id="dir-coach-trends-heading">Trends</h2>
              <span className="dir-section-sub">The sessions {first} ran, month by month. The other charts follow the dreamers assigned to {first}.</span>
            </>
          )}
        </div>
        <DirectorTrendGrid months={months} scope="coach" sessionsBy={first} coachedCount={summary.dreamers} testPrefix="director-coach" />
      </section>

      <section className="dir-section" aria-labelledby="dir-coach-dreamers-heading">
        <div className="dir-section-head">
          <h2 id="dir-coach-dreamers-heading">{first}’s dreamers</h2>
          <span className="dir-section-sub">{dreamers.length ? `${plural(dreamers.length, 'dreamer')} · open a dreamer to see their dreams, sessions and history.` : ''}</span>
        </div>
        <Card pad={false} className="dir-table-card">
          {dreamers.length === 0 ? (
            <EmptyState
              icon={<IconUsers />}
              title={isSelf ? 'You have no dreamers assigned' : summary.sessionsTotal > 0 ? `${first} has no dreamers assigned` : `${first} has no dreamers yet`}
              action={<Link to="/director/dreamers" className="btn btn-secondary">Open All dreamers</Link>}
            >
              {isSelf ? 'Assign yourself a dreamer' : 'Assign a dreamer'} from the All dreamers page using “Reassign coach”.
            </EmptyState>
          ) : (
            <>
              <CoachedDreamersTable rows={dreamers} />
              <CoachedDreamersCards rows={dreamers} />
            </>
          )}
          <div className="dir-table-foot">
            {dreamers.length > 0 && <CareKey />}
            <ComparisonCaveat />
            <HowCalculated />
          </div>
        </Card>
      </section>
    </div>
  );
}
