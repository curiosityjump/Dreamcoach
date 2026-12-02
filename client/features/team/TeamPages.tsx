import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Card, CardHead, Check, Chip, EmptyState, LoadingPage, PageHeader } from '@/components/ui';
import { IconChevronDown, IconChevronRight, IconInfo, IconList, IconPlus } from '@/components/icons';
import { useToast } from '@/components/toast';
import { errorMessage, get } from '@/api/client';
import { useMyTasks, useProjects, useUpdateTask } from '@/api/teamHooks';
import { plural } from '@/lib/format';
import type { MyTask, ProjectDetail, ProjectSummary } from '@shared/types';
import { ProjectDialog, colorStyle, dueGroup, fmtDue, type DueGroup } from './teamShared';

export { ProjectBoardPage } from './ProjectBoard';

const GROUPS: { key: DueGroup; label: string }[] = [
  { key: 'overdue', label: 'Past due' },
  { key: 'week', label: 'Due this week' },
  { key: 'later', label: 'Later' },
  { key: 'none', label: 'No date' },
];

/** /projects — my open tasks across projects, and every team project. */
export function ProjectsPage() {
  const projects = useProjects();
  const nav = useNavigate();
  const [adding, setAdding] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  if (projects.isLoading) return <LoadingPage />;
  if (projects.isError) return <div className="page"><div className="callout callout-muted" role="alert"><IconInfo /> {errorMessage(projects.error)}</div></div>;
  const all = projects.data ?? [];
  const active = all.filter((p) => !p.archivedAt);
  const archived = all.filter((p) => p.archivedAt);
  return (
    <div className="page" data-testid="projects-page">
      <PageHeader eyebrow="Team" title="Projects" lead="Plan the work behind the coaching together: who is doing what, and by when."
        actions={<Button variant="primary" onClick={() => setAdding(true)} data-testid="project-add"><IconPlus /> New project</Button>} />

      {!all.length ? (
        <Card><EmptyState icon={<IconList />} title="No projects yet" action={<Button variant="primary" onClick={() => setAdding(true)}>Start the first project</Button>}>A project is a shared board of tasks for the team — an event, an onboarding, anything you are working on together.</EmptyState></Card>
      ) : (
        <>
          <MyTasks />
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
          {p.overdue > 0 && <span className="tm-pastdue"><b className="tnum">{p.overdue}</b> past due</span>}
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
  const qc = useQueryClient();
  const nav = useNavigate();
  const { toast } = useToast();
  const [finishing, setFinishing] = useState<number | null>(null);
  const open = (tasks.data ?? []).filter((t) => !t.done);
  const taskPath = (t: MyTask) => `/projects/${t.projectId}?task=${t.id}`;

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
      toast(`Done: ${t.title}`, 'success', {
        action: { label: 'Undo', onClick: () => update.mutate({ id: t.id, columnId: t.columnId }, { onError: (err) => toast(errorMessage(err), 'error') }) },
      });
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setFinishing(null);
    }
  };

  return (
    <Card className="tm-mytasks" data-testid="my-tasks">
      <CardHead title="My tasks" sub={open.length ? `${plural(open.length, 'open task')} assigned to you` : undefined} />
      {tasks.isLoading ? <div className="muted small">Loading your tasks…</div>
        : tasks.isError ? <div className="callout callout-muted" role="alert"><IconInfo /> {errorMessage(tasks.error)}</div>
        : !open.length ? <EmptyState title="Nothing on your plate">Tasks assigned to you, in any project, will gather here.</EmptyState>
        : GROUPS.map((g) => {
          const rows = open.filter((t) => dueGroup(t.dueOn) === g.key);
          if (!rows.length) return null;
          return (
            <div key={g.key} className="tm-mygroup" data-testid={`my-tasks-${g.key}`}>
              <div className={`tm-mygroup-title${g.key === 'overdue' ? ' tm-pastdue' : ''}`}>{g.label} <span className="tnum">{rows.length}</span></div>
              <div className="list">
                {rows.map((t) => (
                  <div key={t.id} className="list-item tm-myrow" data-testid="my-task">
                    <Check checked={false} disabled={finishing === t.id} label={`Mark “${t.title}” as done`} onChange={() => void finish(t)} />
                    <Link to={taskPath(t)} className="grow tm-myrow-link">
                      <span className="tm-myrow-title">{t.title}</span>
                      <span className="tm-myrow-meta">
                        <span className="tm-myrow-project" style={colorStyle(t.projectColor)}><span className="tm-dot" aria-hidden /> {t.projectName}</span>
                        <span>{t.columnName}</span>
                        {t.dueOn && <span className={g.key === 'overdue' ? 'tm-pastdue' : undefined}>{g.key === 'overdue' ? `Was due ${fmtDue(t.dueOn)}` : `Due ${fmtDue(t.dueOn)}`}</span>}
                        {(t.priority === 'high' || t.priority === 'urgent') && <span>{t.priority === 'urgent' ? 'Urgent' : 'High priority'}</span>}
                      </span>
                    </Link>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
    </Card>
  );
}
