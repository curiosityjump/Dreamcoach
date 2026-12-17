import { Link } from 'react-router';
import { Avatar, Button, Card, Chip, EmptyState, LoadingPage, PageHeader } from '@/components/ui';
import { IconArrowRight, IconCheck, IconClock, IconPlay, IconTarget, IconUsers } from '@/components/icons';
import { errorMessage } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import { useKpiBoard, useKpiTeam } from '@/api/kpiHooks';
import { fmtDate, firstName, plural, relativeTime } from '@/lib/format';
import { REVIEW_NAME, ROLE_LABEL, kpiPersonPath, kpiReviewPath, kpisPath } from './kpiShared';
import { useStartReviewAndOpen } from './KpiPages';
import type { KpiTeamMember } from '@shared/types';
import { DummyTag } from '@/features/shared/DummyTag';

/** /kpis/team — every coach and Director with their KPIs at a glance, and where a review starts. */
export function KpiTeamPage() {
  const { auth } = useAuth();
  const isDirector = auth?.user.role === 'director';
  const team = useKpiTeam(isDirector);
  const review = useStartReviewAndOpen();
  if (!isDirector) return <div className="page page-narrow"><Card><EmptyState icon={<IconUsers />} title="This page is for Directors" action={<Link to={kpisPath} className="btn btn-secondary">My KPIs</Link>}>Your own KPIs and reviews are on My KPIs.</EmptyState></Card></div>;
  if (team.isLoading) return <LoadingPage />;
  if (!team.data) return <div className="page page-narrow"><Card><EmptyState icon={<IconUsers />} title="We couldn’t open the team’s KPIs">{team.error ? errorMessage(team.error) : 'Try again in a moment.'}</EmptyState></Card></div>;
  const me = team.data.find((m) => m.isMe);
  const others = team.data.filter((m) => !m.isMe);
  return (
    <div className="page" data-testid="kpi-team-page">
      <PageHeader
        title="Dream Team KPIs"
        lead={`Each coach and Director sets their own KPIs. See where everyone stands, and sit down together in a ${REVIEW_NAME}.`}
      />
      {me && (
        <Link to={kpisPath} className="kp-mine" data-testid="kpi-team-mine">
          <Avatar initials={me.person.initials} tone="plum" />
          <span className="grow"><b>My KPIs</b><span className="muted small"> · {me.kpis ? <>{plural(me.kpis, 'KPI')} · {me.onTarget} on target{me.due ? ` · ${me.due} due for a new value` : ''}</> : 'You haven’t set any yet'}</span></span>
          <span className="row small">{me.kpis ? 'Open' : 'Set my first KPI'} <IconArrowRight /></span>
        </Link>
      )}
      {!others.length ? <Card><EmptyState icon={<IconUsers />} title="No one else on the Dream Team yet">Invite a coach from People and their KPIs will show up here.</EmptyState></Card> : (
        <ul className="kp-team" data-testid="kpi-team">
          {others.map((m) => <TeamRow key={m.person.id} m={m} onStart={() => review.ask(m.person.id, firstName(m.person.name))} starting={review.pendingFor === m.person.id} />)}
        </ul>
      )}
      {review.confirm}
    </div>
  );
}

/** The names behind the "off target" count: read from the person's own board, which is then ready when it is opened. */
function OffTargetNames({ userId, count }: { userId: number; count: number }) {
  const board = useKpiBoard(userId);
  const names = (board.data?.kpis ?? []).filter((k) => !k.archivedAt && k.status === 'off_target').map((k) => k.name);
  if (!names.length) return null;
  return <p className="kp-team-off" data-testid="kpi-team-off"><IconTarget /> <span><b>Off target:</b> {names.slice(0, 4).join(', ')}{names.length > 4 ? ` and ${count - 4} more` : ''}</span></p>;
}

function TeamRow({ m, onStart, starting }: { m: KpiTeamMember; onStart: () => void; starting: boolean }) {
  const first = firstName(m.person.name);
  return (
    <li className="kp-team-row" data-testid="kpi-team-row" data-user-id={m.person.id}>
      <Link to={kpiPersonPath(m.person.id)} className="kp-team-person" data-testid="kpi-team-person">
        <Avatar initials={m.person.initials} tone={m.roles.includes('coach') ? 'gold' : 'plum'} />
        <span>
          <span className="kp-row-name">{m.person.name}{m.person.isDummy && <> <DummyTag /></>}</span>
          <span className="muted small kp-team-role">{m.roles.map((r) => ROLE_LABEL[r]).join(' · ')}</span>
        </span>
      </Link>
      {m.kpis === 0 ? <div className="kp-team-stats muted small">No KPIs set yet</div> : (
        <div className="kp-team-body">
          <dl className="kp-team-stats">
            <div><dt>KPIs</dt><dd className="tnum">{m.kpis}</dd></div>
            <div className="kp-stat-on"><dt><IconCheck /> On target</dt><dd className="tnum">{m.onTarget}</dd></div>
            <div className={m.offTarget ? 'kp-stat-off' : ''}><dt><IconTarget /> Off target</dt><dd className="tnum">{m.offTarget}</dd></div>
            <div><dt>No target set</dt><dd className="tnum">{m.noTarget}{m.noData ? <span className="muted small kp-nodata"> +{m.noData} not started</span> : null}</dd></div>
            <div className={m.due ? 'kp-stat-due' : ''}><dt><IconClock /> Due for an update</dt><dd className="tnum">{m.due}</dd></div>
          </dl>
          {m.offTarget > 0 && <OffTargetNames userId={m.person.id} count={m.offTarget} />}
        </div>
      )}
      <div className="kp-team-review">
        <div className="muted small">
          {m.liveReviewId != null ? <Chip className="chip-success">Review under way</Chip>
            : m.lastReviewAt && m.lastReviewId != null ? <>Last review <Link to={kpiReviewPath(m.lastReviewId)} className="hit" title={fmtDate(m.lastReviewAt)}>{relativeTime(m.lastReviewAt)}</Link></>
            : 'No review yet'}
        </div>
        <div className="kp-team-btns">
          <Link to={kpiPersonPath(m.person.id)} className="btn btn-secondary btn-sm" data-testid="view-kpis">View KPIs<span className="sr-only"> of {first}</span></Link>
          {m.liveReviewId != null
            ? <Link to={kpiReviewPath(m.liveReviewId)} className="btn btn-primary btn-sm" data-testid="open-kpi-review"><IconPlay /> Open the review<span className="sr-only"> with {first}</span></Link>
            : m.canReview && <Button size="sm" variant="ghost" loading={starting} onClick={onStart} data-testid="start-kpi-review"><IconPlay /> Start KPI review<span className="sr-only"> with {first}</span></Button>}
        </div>
      </div>
    </li>
  );
}
