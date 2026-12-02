import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Card, CardHead, Check, Chip, EmptyState, LoadingPage, PageHeader } from '@/components/ui';
import { IconChevronDown, IconChevronRight, IconInfo, IconList, IconPlus, IconSparkle } from '@/components/icons';
import { useToast } from '@/components/toast';
import { errorMessage, get } from '@/api/client';
import { useIdeas, useMyTasks, useProjects, useThinkAlerts, useThinkResume, useThinkStatus, useUpdateTask } from '@/api/teamHooks';
import { useUser } from '@/auth/AuthContext';
import { firstName, plural } from '@/lib/format';
import { IMPORTANCE_WORDS, addDays, dueState } from '@shared/teamDates';
import type { MyTask, ProjectDetail, ProjectSummary } from '@shared/types';
import { DateSheetHost, DueChip, FreshStart, RetargetPrompt, TimeSensitive } from './dueUi';
import { useTaskSaver } from './taskSave';
import { ProjectDialog, colorStyle, taskPath, todayKey } from './teamShared';
import { hasSavedPlan } from './ThinkOutLoudPage';
import { MyTopThree, TopBadges, useMyTop } from './topThree';

export { ProjectBoardPage } from './ProjectBoard';
export { ThinkOutLoudPage } from './ThinkOutLoudPage';
export { IdeasPage } from './IdeasPage';
export { PrioritiesPage } from './PrioritiesPage';

type Group = 'missed' | 'ready' | 'week' | 'later' | 'none';
const GROUPS: { key: Group; label: string }[] = [
  { key: 'missed', label: 'Missed deadlines' },
  { key: 'ready', label: 'Ready when you are' },
  { key: 'week', label: 'Next 7 days' },
  { key: 'later', label: 'Later' },
  { key: 'none', label: 'No date' },
];
function groupOf(t: MyTask, today: string): Group {
  const state = dueState(t, today);
  if (state === 'missedDeadline') return 'missed';
  if (state === 'pastTarget') return 'ready';
  if (!t.dueOn) return 'none';
  return t.dueOn <= addDays(today, 6) ? 'week' : 'later';
}

/** /projects — my top 3, my open tasks across projects, and every team project. */
export function ProjectsPage() {
  const { user } = useUser();
  const projects = useProjects();
  const think = useThinkStatus();
  const ideas = useIdeas();
  const nav = useNavigate();
  const [adding, setAdding] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  if (projects.isLoading) return <LoadingPage />;
  if (projects.isError) return <div className="page"><div className="callout callout-muted" role="alert"><IconInfo /> {errorMessage(projects.error)}</div></div>;
  const all = projects.data ?? [];
  const active = all.filter((p) => !p.archivedAt);
  const archived = all.filter((p) => p.archivedAt);
  const thinkOn = think.data?.mode === 'ai' || think.data?.mode === 'sample';
  return (
    <div className="page" data-testid="projects-page">
      {user.role === 'director' && <ThinkAlerts />}
      <PageHeader eyebrow="Team" title="Projects" lead="Plan the work behind the coaching together: who is doing what, and by when."
        actions={<>
          {thinkOn && <Link to="/projects/think" className="btn btn-secondary" data-testid="think-open"><IconSparkle /> {hasSavedPlan(user.id) ? 'Back to your plan' : 'Think out loud'}</Link>}
          <Button variant="primary" onClick={() => setAdding(true)} data-testid="project-add"><IconPlus /> New project</Button>
        </>} />

      {!all.length ? (
        <>
          <Card><EmptyState icon={<IconList />} title="No projects yet" action={<Button variant="primary" onClick={() => setAdding(true)}>Start the first project</Button>}>A project is a shared board of tasks for the team — an event, an onboarding, anything you are working on together.</EmptyState></Card>
          <TeamLinks ideas={ideas.data?.length} />
        </>
      ) : (
        <>
          <div className="tm-home">
            <MyTopThree />
            <MyTasks />
          </div>
          <TeamLinks ideas={ideas.data?.length} />
          <section className="tm-section">
            <h2 className="tm-section-title">All projects</h2>
            {!active.length ? (
              <Card><EmptyState title="No active projects" action={<Button variant="primary" onClick={() => setAdding(true)}>New project</Button>}>Every project is archived. Start a new one, or restore one from below.</EmptyState></Card>
            ) : (
              <div className="grid grid-3">{active.map((p) => <ProjectCard key={p.id} project={p} />)}</div>
            )}
          </section>
          {archived.length > 0 && (
            <section className="tm-section">
              <button type="button" className="tm-disclosure" aria-expanded={showArchived} onClick={() => setShowArchived((s) => !s)} data-testid="archived-toggle">
                {showArchived ? <IconChevronDown /> : <IconChevronRight />} Archived <span className="muted tnum">{archived.length}</span>
              </button>
              {showArchived && <div className="grid grid-3" style={{ marginTop: 12 }}>{archived.map((p) => <ProjectCard key={p.id} project={p} />)}</div>}
            </section>
          )}
        </>
      )}
      {adding && <ProjectDialog onClose={() => setAdding(false)} onSaved={(p) => nav(`/projects/${p.id}`)} />}
    </div>
  );
}

/** A quiet row of ways into the two team-wide lists. */
function TeamLinks({ ideas }: { ideas: number | undefined }) {
  return (
    <nav className="tm-links" aria-label="More team lists">
      <Link to="/projects/ideas" className="tm-linkrow" data-testid="ideas-link">Ideas for later{ideas != null && <span className="tm-count tnum">{ideas}</span>} <IconChevronRight /></Link>
      <Link to="/projects/priorities" className="tm-linkrow" data-testid="priorities-link">Team top 3 <IconChevronRight /></Link>
    </nav>
  );
}

/** Director only: someone's Think out loud was paused by the hourly guard. One tap puts it back. */
function ThinkAlerts() {
  const alerts = useThinkAlerts(true);
  const resume = useThinkResume();
  const { toast } = useToast();
  if (!alerts.data?.length) return null;
  return (
    <div className="stack tm-alerts" data-testid="think-alerts">
      {alerts.data.map((a) => (
        <div key={a.member.id} className="callout callout-gold split" role="status" data-testid="think-alert">
          <IconInfo />
          <span className="split-text">Think out loud is paused for {a.member.name}. It was used {a.calls} times within an hour, which is more than usual.</span>
          <span className="split-actions">
            <Button variant="secondary" size="sm" loading={resume.isPending && resume.variables === a.member.id} aria-label={`Resume Think out loud for ${a.member.name}`} data-testid="think-resume"
              onClick={() => resume.mutate(a.member.id, { onSuccess: () => toast(`Think out loud is back on for ${firstName(a.member.name)}.`), onError: (err) => toast(errorMessage(err), 'error') })}>Resume</Button>
          </span>
        </div>
      ))}
    </div>
  );
}

function ProjectCard({ project: p }: { project: ProjectSummary }) {
  const done = p.taskCount - p.openTasks;
  const pctDone = p.taskCount ? Math.round((done / p.taskCount) * 100) : 0;
  return (
    <Link to={`/projects/${p.id}`} className={`card card-pad card-link tm-project${p.archivedAt ? ' is-archived' : ''}`} style={colorStyle(p.color)} data-testid="project-card">
      <div className="tm-project-head">
        <span className="tm-dot" aria-hidden />
        <h3 className="grow">{p.name}</h3>
      </div>
      {p.description && <p className="tm-project-desc">{p.description}</p>}
      {(p.org || p.archivedAt) && (
        <div className="row-wrap">
          {p.org && <Chip>{p.org.name}</Chip>}
          {p.archivedAt && <Chip className="chip-muted">Archived</Chip>}
        </div>
      )}
      <div className="tm-project-foot">
        <div className="tm-project-stats">
          <span><b className="tnum">{p.openTasks}</b> open</span>
          {p.myOpenTasks > 0 && <span><b className="tnum">{p.myOpenTasks}</b> yours</span>}
          {p.missedDeadlines > 0 && <span className="tm-missed" data-testid="project-missed"><b className="tnum">{p.missedDeadlines}</b> missed {p.missedDeadlines === 1 ? 'deadline' : 'deadlines'}</span>}
        </div>
        <div className="tm-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pctDone} aria-label={`${done} of ${plural(p.taskCount, 'task')} done`}>
          <span style={{ width: `${pctDone}%` }} />
        </div>
        <div className="muted tiny">{p.taskCount ? `${done} of ${plural(p.taskCount, 'task')} done` : 'No tasks yet'}</div>
      </div>
    </Link>
  );
}

function MyTasks() {
  const tasks = useMyTasks();
  const update = useUpdateTask();
  const saver = useTaskSaver();
  const top = useMyTop();
  const qc = useQueryClient();
  const nav = useNavigate();
  const { toast } = useToast();
  const [finishing, setFinishing] = useState<number | null>(null);
  const [readyOpen, setReadyOpen] = useState(false);
  const today = todayKey();
  const open = (tasks.data ?? []).filter((t) => !t.done);

  /** The round check: move the task to its project's done column (looked up only now, when it is needed). */
  const finish = async (t: MyTask) => {
    setFinishing(t.id);
    try {
      const project = await qc.fetchQuery<ProjectDetail>({ queryKey: ['team', 'project', t.projectId], queryFn: () => get(`/team/projects/${t.projectId}`), staleTime: 10_000 });
      const doneColumn = project.columns.find((c) => c.isDone);
      if (!doneColumn) {
        toast(`${t.projectName} has no done column yet — opening the task instead.`, 'info');
        nav(taskPath(t));
        return;
      }
      await update.mutateAsync({ id: t.id, columnId: doneColumn.id });
      toast(`Done: ${t.title}${t.topFor.length ? '. It leaves top 3 lists while it is done' : ''}`, 'success', {
        action: { label: 'Undo', onClick: () => update.mutate({ id: t.id, columnId: t.columnId }, { onError: (err) => toast(errorMessage(err), 'error') }) },
      });
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setFinishing(null);
    }
  };

  const row = (t: MyTask, g: Group) => (
    <div key={t.id} className="list-item tm-myrow" data-testid="my-task">
      <Check checked={false} disabled={finishing === t.id} label={`Mark “${t.title}” as done`} onChange={() => void finish(t)} />
      <div className="grow tm-myrow-main">
        <Link to={taskPath(t)} className="tm-myrow-link">
          <span className="tm-myrow-title">{t.title}</span>
          <span className="tm-myrow-meta">
            <span className="tm-myrow-project" style={colorStyle(t.projectColor)}><span className="tm-dot" aria-hidden /> {t.projectName}</span>
            <span>{t.columnName}</span>
            {(t.priority === 'high' || t.priority === 'urgent') && <span>{IMPORTANCE_WORDS[t.priority]}</span>}
          </span>
        </Link>
        <div className="tm-myrow-chips">
          <TimeSensitive task={t} done={false} />
          <TopBadges topFor={t.topFor} mineOnly />
          {g !== 'ready' && <DueChip task={t} done={false} emptyLabel="Add a date" />}
        </div>
        {g === 'ready' && <RetargetPrompt task={t} done={false} />}
      </div>
    </div>
  );

  return (
    <Card className="tm-mytasks" data-testid="my-tasks">
      <CardHead title="My tasks" sub={open.length ? `${plural(open.length, 'open task')} assigned to you` : undefined} />
      {tasks.isLoading ? <div className="muted small">Loading your tasks…</div>
        : tasks.isError ? <div className="callout callout-muted" role="alert"><IconInfo /> {errorMessage(tasks.error)}</div>
        : !open.length ? <EmptyState title="Nothing on your plate">Tasks assigned to you, in any project, will gather here.</EmptyState>
        : (
          <DateSheetHost save={saver.save} find={(id) => open.find((t) => t.id === id)}>
            {GROUPS.map((g) => {
              const rows = open.filter((t) => groupOf(t, today) === g.key);
              if (!rows.length) return null;
              if (g.key === 'ready') {
                return (
                  <div key={g.key} className="tm-mygroup tm-ready" data-testid="my-tasks-ready">
                    <div className="tm-ready-head">
                      <button type="button" className="tm-ready-toggle" aria-expanded={readyOpen} onClick={() => setReadyOpen((o) => !o)} data-testid="ready-toggle">
                        {readyOpen ? <IconChevronDown /> : <IconChevronRight />} {g.label} <span className="tnum">{rows.length}</span>
                      </button>
                      {readyOpen && <FreshStart tasks={rows} ranks={top.list} />}
                    </div>
                    {readyOpen ? <div className="list">{rows.map((t) => row(t, g.key))}</div>
                      : <p className="tm-ready-note">{rows.length === 1 ? 'One target has passed.' : `${rows.length} targets have passed.`} Open this when you are ready to give {rows.length === 1 ? 'it a new one' : 'them new ones'}.</p>}
                  </div>
                );
              }
              return (
                <div key={g.key} className="tm-mygroup" data-testid={`my-tasks-${g.key}`}>
                  <div className={`tm-mygroup-title${g.key === 'missed' ? ' tm-missed' : ''}`}>{g.label} <span className="tnum">{rows.length}</span></div>
                  <div className="list">{rows.map((t) => row(t, g.key))}</div>
                </div>
              );
            })}
          </DateSheetHost>
        )}
    </Card>
  );
}
