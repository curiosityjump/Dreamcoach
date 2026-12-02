import { Link } from 'react-router';
import { Avatar, Card, Chip, LoadingPage, PageHeader } from '@/components/ui';
import { IconArrowLeft, IconInfo } from '@/components/icons';
import { errorMessage } from '@/api/client';
import { usePriorities } from '@/api/teamHooks';
import { useUser } from '@/auth/AuthContext';
import type { MyTask, TopFor } from '@shared/types';
import { colorStyle, taskPath } from './teamShared';
import { TopActions, TopBadges, TopSlots, useMyTop } from './topThree';

/** /projects/priorities — everyone's top 3, side by side. */
export function PrioritiesPage() {
  const { user } = useUser();
  const priorities = usePriorities();
  const top = useMyTop();
  if (priorities.isLoading) return <LoadingPage />;
  if (priorities.isError || !priorities.data) return <div className="page"><div className="callout callout-muted" role="alert"><IconInfo /> {errorMessage(priorities.error)}</div></div>;
  const members = priorities.data.members;
  // Tasks that two or more people have in their three.
  const seen = new Map<number, { task: MyTask; topFor: TopFor[] }>();
  for (const m of members) for (const t of m.tasks) {
    const e = seen.get(t.id) ?? { task: t, topFor: [] };
    e.topFor.push({ member: m.member, rank: t.rank });
    seen.set(t.id, e);
  }
  const shared = [...seen.values()].filter((e) => e.topFor.length > 1);
  return (
    <div className="page" data-testid="priorities-page">
      <Link to="/projects" className="row small" style={{ marginBottom: 12 }}><IconArrowLeft style={{ width: 14, height: 14 }} /> All projects</Link>
      <PageHeader eyebrow="Team" title="Team top 3" lead="Up to three things each person is focused on. It is here so everyone can see what matters to whom; it does not change dates or order." />
      <div className="grid grid-3 tm-toplist">
        {members.map((m) => {
          const me = m.member.id === user.id;
          return (
            <Card key={m.member.id} className="tm-member" data-testid="top-member">
              <div className="tm-member-head">
                <Avatar initials={m.member.initials} />
                <h2 className="grow">{m.member.name}</h2>
                {me && <Chip className="chip-session">you</Chip>}
              </div>
              <TopSlots tasks={m.tasks} top={me ? top : undefined} />
              {me ? <TopActions top={top} /> : !m.tasks.length && <p className="muted small">Nothing chosen yet.</p>}
            </Card>
          );
        })}
      </div>
      {shared.length > 0 && (
        <section className="tm-section" data-testid="top-shared">
          <h2 className="tm-section-title">On more than one list</h2>
          <Card>
            <div className="list">
              {shared.map(({ task: t, topFor }) => (
                <div key={t.id} className="list-item split">
                  <div className="split-text">
                    <Link to={taskPath(t)} className="tm-slot3-title">{t.title}</Link>
                    <div className="tm-myrow-meta"><span className="tm-myrow-project" style={colorStyle(t.projectColor)}><span className="tm-dot" aria-hidden /> {t.projectName}</span></div>
                  </div>
                  <div className="split-actions"><TopBadges topFor={[...topFor].sort((a, b) => a.rank - b.rank)} /></div>
                </div>
              ))}
            </div>
          </Card>
        </section>
      )}
    </div>
  );
}
