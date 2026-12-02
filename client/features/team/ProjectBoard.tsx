import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { Avatar, Button, Card, Chip, Check, ConfirmDialog, Dropdown, EmptyState, Field, LoadingPage, Modal, ModalCancel, Segmented, TextInput } from '@/components/ui';
import { IconArchive, IconArrowLeft, IconCheck, IconChevronDown, IconEdit, IconFlag, IconList, IconMessage, IconMore, IconPlus, IconSearch, IconTrash, IconX } from '@/components/icons';
import { useToast } from '@/components/toast';
import { ApiRequestError, errorMessage } from '@/api/client';
import { useAddColumn, useCreateTask, useDeleteColumn, useDeleteProject, useOrderColumn, useProject, useTeamMembers, useUpdateColumn, useUpdateProject } from '@/api/teamHooks';
import { useUser } from '@/auth/AuthContext';
import { plural } from '@/lib/format';
import { IMPORTANCE_WORDS } from '@shared/teamDates';
import type { ProjectColumn, ProjectDetail, Task } from '@shared/types';
import { DateSheetHost, DueChip, TimeSensitive } from './dueUi';
import { Prioritizer } from './Prioritizer';
import { useTaskSaver, type Clash } from './taskSave';
import { InlineText, PRIORITY_RANK, ProjectDialog, colorStyle } from './teamShared';
import { TaskDialog } from './TaskDialog';
import { TopBadges } from './topThree';

type View = 'board' | 'list';
interface Filters { assignee: string; labels: string[]; hideDone: boolean; search: string }
const NO_FILTERS: Filters = { assignee: 'all', labels: [], hideDone: false, search: '' };
const byPosition = (a: Task, b: Task) => a.position - b.position || a.id - b.id;

/* The view somebody last chose is remembered on this device. Until they choose, a phone starts with the list
   (one column, grouped by status) and a wider screen with the board. */
const VIEW_KEY = 'dc.projects.view';
function defaultView(): View {
  try { const v = localStorage.getItem(VIEW_KEY); if (v === 'board' || v === 'list') return v; } catch { /* nothing remembered */ }
  return typeof window !== 'undefined' && window.matchMedia('(max-width: 640px)').matches ? 'list' : 'board';
}
const smooth = (): ScrollBehavior => (window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');

/** The position the server will give a task placed before `beforeId` (null = at the end) among `others`. */
function positionBefore(others: Task[], beforeId: number | null): number {
  const i = beforeId == null ? -1 : others.findIndex((t) => t.id === beforeId);
  if (i === -1) return (others[others.length - 1]?.position ?? 0) + 1;
  const prev = others[i - 1]?.position ?? others[i]!.position - 1;
  return (prev + others[i]!.position) / 2;
}

/** /projects/:projectId — one project as a board or a list. */
export function ProjectBoardPage() {
  const { projectId } = useParams();
  const id = Number(projectId);
  const project = useProject(id);
  if (project.data) return <ProjectView key={project.data.id} project={project.data} />;
  if (project.isLoading) return <LoadingPage />;
  const missing = project.error instanceof ApiRequestError && project.error.status === 404;
  return (
    <div className="page page-narrow" data-testid="project-missing">
      <Card>
        <EmptyState icon={<IconList />} title={missing ? 'We couldn’t find that project' : 'This project didn’t load'} action={<Link to="/projects" className="btn btn-primary">All projects</Link>}>
          {missing ? 'It may have been deleted, or the link may be out of date.' : errorMessage(project.error)}
        </EmptyState>
      </Card>
    </div>
  );
}

function ProjectView({ project }: { project: ProjectDetail }) {
  const { user } = useUser();
  const { toast } = useToast();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const members = useTeamMembers();
  const updateProject = useUpdateProject();
  const deleteProject = useDeleteProject();
  const addColumn = useAddColumn(project.id);
  const moveColumn = useUpdateColumn(project.id);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [dialog, setDialog] = useState<'edit' | 'column' | 'delete' | null>(null);
  const [columnName, setColumnName] = useState('');
  const fail = (err: unknown) => toast(errorMessage(err), 'error');

  const [fallbackView] = useState(defaultView);
  const viewParam = params.get('view');
  const view: View = viewParam === 'list' || viewParam === 'board' ? viewParam : fallbackView;
  const setView = (v: View) => { try { localStorage.setItem(VIEW_KEY, v); } catch { /* not remembered */ } setParam('view', v); };
  const setParam = (key: string, value: string | null) => setParams((cur) => { const next = new URLSearchParams(cur); if (value == null) next.delete(key); else next.set(key, value); return next; }, { replace: true });

  const columns = useMemo(() => [...project.columns].sort((a, b) => a.position - b.position || a.id - b.id), [project.columns]);
  const doneIds = useMemo(() => new Set(columns.filter((c) => c.isDone).map((c) => c.id)), [columns]);
  const tasks = useMemo(() => [...project.tasks].sort(byPosition), [project.tasks]);

  /* ---------- Saving tasks: shown at once, confirmed by the server, never over someone else's change (taskSave.ts) ---------- */
  const openId = useRef<number | null>(null);
  /** Both of us changed the same thing on the open task: the dialog shows the choice. */
  const [clash, setClash] = useState<Clash | null>(null);
  const { save, op, state: saveState, setState: setSaveState } = useTaskSaver({
    onClash: (c) => {
      if (openId.current !== c.theirs.id) return false;
      // A description clash shows itself in the dialog, beside the text that is still in the box.
      const fields = c.fields.filter((f) => f !== 'description');
      if (fields.length) setClash({ ...c, fields });
      return true;
    },
  });
  /** Put a task in a column, before another task (null = at the end). */
  const move = (task: Task, columnId: number, beforeId: number | null) => {
    const others = tasks.filter((t) => t.columnId === columnId && t.id !== task.id);
    if (task.columnId === columnId) {
      const same = tasks.filter((t) => t.columnId === columnId);
      const next = same[same.findIndex((t) => t.id === task.id) + 1]?.id ?? null;
      if (next === beforeId) return; // already there
    }
    void save(task, { columnId, beforeTaskId: beforeId }, { columnId, position: positionBefore(others, beforeId) });
  };

  /** The tick on a card or row: move the task to the done column (or back to the first open one), with an Undo. */
  const doneColumn = columns.find((c) => c.isDone);
  const openColumn = columns.find((c) => !c.isDone);
  const setDone = (task: Task, done: boolean) => {
    const target = done ? doneColumn : openColumn;
    if (!target || target.id === task.columnId) return;
    const from = task.columnId;
    const end = (columnId: number) => positionBefore(tasks.filter((t) => t.columnId === columnId && t.id !== task.id), null);
    void save(task, { columnId: target.id, beforeTaskId: null }, { columnId: target.id, position: end(target.id) }).then((outcome) => {
      if (outcome !== 'saved') return;
      toast(done ? `Done: ${task.title}${task.topFor.length ? '. It leaves top 3 lists while it is done' : ''}` : `Back in ${target.name}: ${task.title}`, 'success', {
        action: { label: 'Undo', onClick: () => void save({ ...task, columnId: target.id }, { columnId: from, beforeTaskId: null }, { columnId: from, position: task.position }) },
      });
    });
  };
  const onDone = doneColumn && openColumn ? setDone : undefined;

  /* ---------- Filters ---------- */
  const matches = (t: Task) => {
    if (filters.hideDone && doneIds.has(t.columnId)) return false;
    if (filters.assignee === 'me' && t.assignee?.id !== user.id) return false;
    if (filters.assignee === 'none' && t.assignee) return false;
    if (!['all', 'me', 'none'].includes(filters.assignee) && String(t.assignee?.id) !== filters.assignee) return false;
    if (filters.labels.length && !filters.labels.some((l) => t.labels.includes(l))) return false;
    const q = filters.search.trim().toLowerCase();
    if (q && ![t.title, t.description, ...t.labels].some((s) => s.toLowerCase().includes(q))) return false;
    return true;
  };
  const visible = tasks.filter(matches);
  const filtering = filters.assignee !== 'all' || filters.labels.length > 0 || filters.hideDone || !!filters.search.trim();
  // A label that no task carries any more can't stay switched on with no chip left to switch it off.
  useEffect(() => {
    setFilters((f) => (f.labels.every((l) => project.labels.includes(l)) ? f : { ...f, labels: f.labels.filter((l) => project.labels.includes(l)) }));
  }, [project.labels]);

  /* ---------- The open task (?task=<id>) ---------- */
  const taskParam = params.get('task');
  const openTask = taskParam ? tasks.find((t) => t.id === Number(taskParam)) : undefined;
  openId.current = openTask?.id ?? null;
  const openTaskId = (taskId: number | null) => { setSaveState('idle'); setClash(null); setParam('task', taskId == null ? null : String(taskId)); };
  useEffect(() => {
    if (taskParam && !openTask) { toast('That task is no longer in this project.', 'info'); setParam('task', null); }
  }, [taskParam, !openTask]); // eslint-disable-line react-hooks/exhaustive-deps
  const siblings = openTask ? tasks.filter((t) => t.columnId === openTask.columnId) : [];
  const at = openTask ? siblings.findIndex((t) => t.id === openTask.id) : -1;
  const moveOpen = (dir: -1 | 1) => {
    if (!openTask) return;
    if (dir === -1 && at > 0) move(openTask, openTask.columnId, siblings[at - 1]!.id);
    if (dir === 1 && at < siblings.length - 1) move(openTask, openTask.columnId, siblings[at + 2]?.id ?? null);
  };

  const submitColumn = (e: FormEvent) => {
    e.preventDefault();
    addColumn.mutate({ name: columnName }, {
      onSuccess: (p) => {
        toast('Column added.'); setColumnName(''); setDialog(null);
        // The new column belongs just before the first done column; put it there if it landed somewhere else.
        const cols = [...p.columns].sort((x, y) => x.position - y.position || x.id - y.id);
        const added = cols.reduce((x, y) => (y.id > x.id ? y : x));
        const rest = cols.filter((c) => c.id !== added.id);
        const want = rest.findIndex((c) => c.isDone) === -1 ? rest.length : rest.findIndex((c) => c.isDone);
        if (cols.indexOf(added) !== want) moveColumn.mutate({ columnId: added.id, position: want });
      },
      onError: fail,
    });
  };
  const toggleArchive = () => updateProject.mutate({ id: project.id, archived: !project.archivedAt }, {
    onSuccess: () => toast(project.archivedAt ? 'Project restored.' : 'Project archived. You can restore it at any time.'), onError: fail,
  });

  return (
    <div className="page tm-board-page" style={colorStyle(project.color)} data-testid="project-page">
      <Link to="/projects" className="row small" style={{ marginBottom: 12 }}><IconArrowLeft style={{ width: 14, height: 14 }} /> All projects</Link>
      <div className="page-header tm-header">
        <div className="grow">
          <div className="eyebrow row-wrap"><span className="tm-dot" aria-hidden /> Project {project.org && <Chip>{project.org.name}</Chip>} {project.archivedAt && <Chip className="chip-muted">Archived</Chip>}</div>
          <h1>
            <InlineText value={project.name} label="Rename project" maxLength={120} className="tm-h1" testId="project-title"
              onSave={(name) => updateProject.mutateAsync({ id: project.id, name }).then(() => { toast('Project renamed.'); return true; }, (err) => { fail(err); return false; })} />
          </h1>
          {project.description && <p className="lead tm-desc">{project.description}</p>}
        </div>
        <div className="page-actions">
          <Segmented<View> ariaLabel="View" value={view} onChange={setView} options={[{ value: 'board', label: <span data-testid="view-board">Board</span> }, { value: 'list', label: <span data-testid="view-list">List</span> }]} />
          <Dropdown trigger={() => <Button variant="secondary" icon aria-label="Project menu" data-testid="project-menu"><IconMore /></Button>}>
            <button type="button" className="menu-item" onClick={() => setDialog('edit')} data-testid="project-edit"><IconEdit /> Edit details</button>
            <button type="button" className="menu-item" onClick={() => setDialog('column')} data-testid="project-add-column"><IconPlus /> Add column</button>
            <button type="button" className="menu-item" onClick={toggleArchive} data-testid="project-archive"><IconArchive /> {project.archivedAt ? 'Restore project' : 'Archive project'}</button>
            <button type="button" className="menu-item menu-item-danger" onClick={() => setDialog('delete')} data-testid="project-delete"><IconTrash /> Delete project</button>
          </Dropdown>
        </div>
      </div>

      <div className="tm-toolbar" data-testid="task-filters">
        <label className="tm-search">
          <IconSearch style={{ width: 16, height: 16 }} />
          <input type="search" value={filters.search} onChange={(e) => setFilters({ ...filters, search: e.target.value })} placeholder="Search tasks" aria-label="Search tasks" data-testid="filter-search" />
        </label>
        <select value={filters.assignee} onChange={(e) => setFilters({ ...filters, assignee: e.target.value })} aria-label="Filter by assignee" data-testid="filter-assignee">
          <option value="all">Everyone</option>
          <option value="me">Me</option>
          <option value="none">Unassigned</option>
          {(members.data ?? []).filter((m) => m.id !== user.id).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
        <label className="tm-choice tm-toggle" data-testid="filter-hide-done">
          <input type="checkbox" checked={filters.hideDone} onChange={(e) => setFilters({ ...filters, hideDone: e.target.checked })} /> Hide done
        </label>
        {filtering && (
          <span className="tm-filter-note small">
            <span className="muted">Showing {visible.length} of {plural(tasks.length, 'task')}</span>
            <button type="button" className="tm-linkbtn" onClick={() => setFilters(NO_FILTERS)} data-testid="filter-clear">Clear filters</button>
          </span>
        )}
      </div>
      {project.labels.length > 0 && (
        <div className="row-wrap tm-labelbar" role="group" aria-label="Filter by label">
          <span className="muted small">Labels</span>
          {project.labels.map((l) => {
            const on = filters.labels.includes(l);
            return <button key={l} type="button" className="chip chip-button" aria-pressed={on} data-testid="filter-label"
              onClick={() => setFilters({ ...filters, labels: on ? filters.labels.filter((x) => x !== l) : [...filters.labels, l] })}>{l}</button>;
          })}
        </div>
      )}

      <DateSheetHost save={save} find={(taskId) => tasks.find((t) => t.id === taskId)}>
        {view === 'board'
          ? <Board project={project} columns={columns} tasks={tasks} matches={matches} filters={filters} onOpen={openTaskId} onMove={move} onDone={onDone} />
          : <TaskList project={project} columns={columns} tasks={visible} total={tasks.length} matches={matches} onOpen={openTaskId} onDone={onDone} onClear={() => setFilters(NO_FILTERS)} />}

        {openTask && (
          <TaskDialog key={openTask.id} project={project} task={openTask} members={members.data ?? []} saveState={saveState} save={save} op={op}
            clash={clash?.theirs.id === openTask.id ? clash : null} onClashDone={() => setClash(null)}
            onMove={moveOpen} canMoveUp={at > 0} canMoveDown={at >= 0 && at < siblings.length - 1} onClose={() => openTaskId(null)} />
        )}
      </DateSheetHost>
      {dialog === 'edit' && <ProjectDialog project={project} onClose={() => setDialog(null)} />}
      <Modal open={dialog === 'column'} onClose={() => { setDialog(null); setColumnName(''); }} title="Add a column" dirty={!!columnName.trim() && !addColumn.isPending}>
        <form className="stack" onSubmit={submitColumn}>
          <Field label="Name" htmlFor="tm-column-name" hint="It is placed just before the done column. You can move it afterwards.">
            <TextInput id="tm-column-name" value={columnName} onChange={(e) => setColumnName(e.target.value)} required maxLength={60} placeholder="For example: Waiting on someone" data-testid="column-name-input" />
          </Field>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <ModalCancel />
            <Button variant="primary" type="submit" loading={addColumn.isPending} disabled={!columnName.trim()} data-testid="column-create">Add column</Button>
          </div>
        </form>
      </Modal>
      <ConfirmDialog open={dialog === 'delete'} onClose={() => setDialog(null)} danger title={`Delete ${project.name}?`} confirmLabel="Delete project" loading={deleteProject.isPending}
        body={`The project, its ${plural(project.taskCount, 'task')} and all their comments will be removed for everyone. This cannot be undone — archiving keeps everything and just tucks the project away.`}
        onConfirm={() => deleteProject.mutate(project.id, { onSuccess: () => { toast('Project deleted.'); nav('/projects'); }, onError: fail })} />
    </div>
  );
}

/* ---------- Board ---------- */

interface DropAt { columnId: number; beforeId: number | null }

type SetDone = (task: Task, done: boolean) => void;

function Board({ project, columns, tasks, matches, filters, onOpen, onMove, onDone }: {
  project: ProjectDetail; columns: ProjectColumn[]; tasks: Task[]; matches: (t: Task) => boolean; filters: Filters;
  onOpen: (id: number) => void; onMove: (task: Task, columnId: number, beforeId: number | null) => void; onDone?: SetDone;
}) {
  const [dragId, setDragId] = useState<number | null>(null);
  const [drop, setDrop] = useState<DropAt | null>(null);
  const endDrag = () => { setDragId(null); setDrop(null); };
  return (
    <div className={`tm-board${dragId != null ? ' is-dragging' : ''}`} data-testid="board" onDragEnd={endDrag}
      // Between columns, or off the board altogether, a drop would do nothing, so no place is marked. (Judged by the
      // pointer's position: browsers disagree about what a dragleave reports as the element being entered.)
      onDragOver={(e) => { if (drop && e.target === e.currentTarget) setDrop(null); }}
      onDragLeave={(e) => { const r = e.currentTarget.getBoundingClientRect(); if (drop && (e.clientX <= r.left || e.clientX >= r.right || e.clientY <= r.top || e.clientY >= r.bottom)) setDrop(null); }}>
      {columns.map((c, i) => (
        <BoardColumn key={c.id} project={project} column={c} index={i} count={columns.length}
          tasks={tasks.filter((t) => t.columnId === c.id)} matches={matches} filters={filters}
          dragId={dragId} drop={drop?.columnId === c.id ? drop : null}
          onDragStart={setDragId} onDropAt={setDrop}
          onDrop={(at) => { const t = tasks.find((x) => x.id === dragId); endDrag(); if (t) onMove(t, at.columnId, at.beforeId); }}
          onOpen={onOpen} onDone={onDone} />
      ))}
    </div>
  );
}

function BoardColumn({ project, column, index, count, tasks, matches, filters, dragId, drop, onDragStart, onDropAt, onDrop, onOpen, onDone }: {
  project: ProjectDetail; column: ProjectColumn; index: number; count: number; tasks: Task[]; matches: (t: Task) => boolean; filters: Filters;
  dragId: number | null; drop: DropAt | null; onDragStart: (id: number) => void; onDropAt: (at: DropAt | null) => void; onDrop: (at: DropAt) => void; onOpen: (id: number) => void; onDone?: SetDone;
}) {
  const { toast } = useToast();
  const update = useUpdateColumn(project.id);
  const remove = useDeleteColumn(project.id);
  const create = useCreateTask(project.id);
  const order = useOrderColumn(project.id);
  const [ordering, setOrdering] = useState(false);
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');
  const list = useRef<HTMLDivElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const fail = (err: unknown) => toast(errorMessage(err), 'error');
  // Each added card pushes the open box down; keep it on screen, clear of the bottom bar (html has scroll-padding).
  useEffect(() => { if (adding) form.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [adding, tasks.length]);
  const hiddenDone = filters.hideDone && column.isDone;
  const shown = tasks.filter(matches);

  /** Where a card dropped at this height would land: before the first card whose middle is below the pointer. */
  const dropAt = (clientY: number): DropAt => {
    const cards = [...(list.current?.querySelectorAll<HTMLElement>('[data-task-id]') ?? [])].filter((el) => Number(el.dataset.taskId) !== dragId);
    const below = cards.find((el) => { const r = el.getBoundingClientRect(); return clientY < r.top + r.height / 2; });
    return { columnId: column.id, beforeId: below ? Number(below.dataset.taskId) : null };
  };
  const onDragOver = (e: React.DragEvent) => {
    if (dragId == null) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const at = dropAt(e.clientY);
    if (!drop || drop.beforeId !== at.beforeId) onDropAt(at);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const text = title.trim();
    if (!text || create.isPending) return;
    create.mutate({ title: text, columnId: column.id }, {
      // The new card is its own confirmation; a toast per task would pile up while several are typed in a row.
      onSuccess: (t) => { setTitle(''); input.current?.focus({ preventScroll: true }); if (!matches(t)) toast('Task added. Your filters are hiding it for now.', 'info'); },
      onError: fail, // the title stays in the box
    });
  };

  return (
    <section className={`tm-column${drop ? ' is-over' : ''}${column.isDone ? ' is-done' : ''}`} data-testid="board-column" data-column={column.name}
      onDragOver={onDragOver} onDrop={(e) => { if (dragId == null) return; e.preventDefault(); onDrop(dropAt(e.clientY)); }}>
      <header className="tm-column-head">
        <h2 className="grow">
          <InlineText value={column.name} label="Rename column" maxLength={60} className="tm-column-name" testId="column-name"
            onSave={(name) => update.mutateAsync({ columnId: column.id, name }).then(() => true, (err) => { fail(err); return false; })} />
        </h2>
        {column.isDone && <span className="tm-done-mark" title="Tasks here count as done"><IconCheck /></span>}
        <span className="tm-count tnum" data-testid="column-count">{shown.length !== tasks.length && !hiddenDone ? `${shown.length}/${tasks.length}` : tasks.length}</span>
        <Dropdown trigger={() => <Button variant="ghost" size="sm" icon aria-label={`${column.name} column menu`} data-testid="column-menu"><IconMore /></Button>}>
          <button type="button" className="menu-item" data-testid="column-done"
            onClick={() => update.mutate({ columnId: column.id, isDone: !column.isDone }, { onSuccess: () => toast(column.isDone ? `Tasks in ${column.name} are open again.` : `Tasks in ${column.name} now count as done.`), onError: fail })}>
            <IconCheck /> {column.isDone ? 'Stop counting as done' : 'Mark as the done column'}
          </button>
          <button type="button" className="menu-item" disabled={tasks.length < 2} data-testid="column-order" onClick={() => setOrdering(true)}><IconList /> Put in order…</button>
          <button type="button" className="menu-item" disabled={index === 0} data-testid="column-left" onClick={() => update.mutate({ columnId: column.id, position: index - 1 }, { onError: fail })}><IconArrowLeft /> Move left</button>
          <button type="button" className="menu-item" disabled={index === count - 1} data-testid="column-right" onClick={() => update.mutate({ columnId: column.id, position: index + 1 }, { onError: fail })}><IconArrowLeft style={{ transform: 'scaleX(-1)' }} /> Move right</button>
          <button type="button" className="menu-item menu-item-danger" data-testid="column-delete" onClick={() => remove.mutate(column.id, { onSuccess: () => toast('Column deleted.'), onError: fail })}><IconTrash /> Delete column</button>
        </Dropdown>
      </header>

      <div className="tm-cards" ref={list}>
        {hiddenDone ? (
          <div className="tm-column-note">{tasks.length ? `${plural(tasks.length, 'done task')} hidden` : 'Nothing done yet'}</div>
        ) : (
          <>
            {shown.map((t) => (
              <div key={t.id} className="tm-slot">
                {drop && drop.beforeId === t.id && <div className="tm-drop" data-testid="drop-indicator" />}
                <TaskCard task={t} done={column.isDone} dragging={dragId === t.id} onOpen={() => onOpen(t.id)} onDone={onDone} onDragStart={() => onDragStart(t.id)} />
              </div>
            ))}
            {drop && drop.beforeId == null && shown.length > 0 && <div className="tm-drop" data-testid="drop-indicator" />}
            {/* An empty column keeps its note while a card hovers over it (the note lights up), so it never changes height under the pointer. */}
            {!shown.length && <div className={`tm-column-note${drop ? ' is-target' : ''}`} data-testid={drop ? 'drop-indicator' : undefined}>{drop ? 'Drop here' : tasks.length ? 'No tasks match your filters' : column.isDone ? 'Finished tasks land here' : 'No tasks yet'}</div>}
          </>
        )}
      </div>

      {adding ? (
        <form className="tm-add-form" onSubmit={submit} ref={form}>
          <TextInput autoFocus ref={input} enterKeyHint="done" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} placeholder="What’s the task?" aria-label={`New task in ${column.name}`} data-testid="add-task-input"
            onKeyDown={(e) => { if (e.key === 'Escape') { setAdding(false); setTitle(''); } }}
            onBlur={() => { if (!title.trim()) setAdding(false); }} />
          <div className="row">
            <Button type="submit" variant="primary" size="sm" loading={create.isPending} disabled={!title.trim()} data-testid="add-task-save">Add task</Button>
            <Button variant="ghost" size="sm" icon aria-label="Close the new task box" onMouseDown={(e) => e.preventDefault()} onClick={() => { setAdding(false); setTitle(''); }}><IconX /></Button>
          </div>
        </form>
      ) : (
        <button type="button" className="tm-add" onClick={() => setAdding(true)} data-testid="add-task"><IconPlus /> Add a task</button>
      )}
      {ordering && (
        <Prioritizer title={`Put ${column.name} in order`} doneLabel="Use this order" items={tasks.map((t) => ({ id: t.id, title: t.title, sub: t.assignee?.name }))}
          onClose={() => setOrdering(false)}
          onDone={(taskIds) => order.mutateAsync({ columnId: column.id, taskIds }).then(() => { setOrdering(false); toast(`${column.name} is in the new order, for everyone.`); }, fail)} />
      )}
    </section>
  );
}

function TaskCard({ task: t, done, dragging, onOpen, onDone, onDragStart }: { task: Task; done: boolean; dragging: boolean; onOpen: () => void; onDone?: SetDone; onDragStart: () => void }) {
  const ticked = t.checklist.filter((c) => c.done).length;
  const flagged = t.priority === 'high' || t.priority === 'urgent';
  return (
    // The whole card opens the task for a mouse or finger; the title is the real button for keyboards and screen readers.
    <div className={`tm-card${dragging ? ' is-dragging' : ''}${done ? ' is-done' : ''}`} draggable data-task-id={t.id} data-testid="task-card"
      onClick={onOpen}
      onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(t.id)); onDragStart(); }}>
      {t.labels.length > 0 && <div className="tm-card-labels">{t.labels.map((l) => <Chip key={l} className="tm-label">{l}</Chip>)}</div>}
      <div className="tm-card-top">
        {onDone && <span className="tm-tick" onClick={(e) => e.stopPropagation()} data-testid="task-tick"><Check checked={done} label={`Mark “${t.title}” as done`} onChange={(v) => onDone(t, v)} /></span>}
        <button type="button" className="tm-card-title" onClick={(e) => { e.stopPropagation(); onOpen(); }}>{t.title}</button>
      </div>
      <div className="tm-card-meta">
        <TimeSensitive task={t} done={done} />
        {flagged && <span className="tm-meta tm-priority" title={`Importance: ${IMPORTANCE_WORDS[t.priority]}`}><IconFlag /> <span className="sr-only">Importance: </span>{IMPORTANCE_WORDS[t.priority]}</span>}
        <span data-testid="task-card-due" className="tm-card-due"><DueChip task={t} done={done} short /></span>
        {t.checklist.length > 0 && <span className="tm-meta tnum" title="Checklist"><IconCheck /> {ticked}/{t.checklist.length}<span className="sr-only"> checklist steps done</span></span>}
        {t.comments > 0 && <span className="tm-meta tnum" title={plural(t.comments, 'comment')}><IconMessage /> {t.comments}<span className="sr-only"> {t.comments === 1 ? 'comment' : 'comments'}</span></span>}
        <span className="grow" />
        {!done && <TopBadges topFor={t.topFor} />}
        {t.assignee && <span title={t.assignee.name}><Avatar initials={t.assignee.initials} size="sm" /><span className="sr-only">Assigned to {t.assignee.name}</span></span>}
      </div>
    </div>
  );
}

/* ---------- List ---------- */

type SortKey = 'status' | 'due' | 'priority';

const SORT_LABEL: Record<SortKey, string> = { status: 'Status', due: 'Date', priority: 'Importance' };

function TaskList({ project, columns, tasks, total, matches, onOpen, onDone, onClear }: {
  project: ProjectDetail; columns: ProjectColumn[]; tasks: Task[]; total: number; matches: (t: Task) => boolean;
  onOpen: (id: number) => void; onDone?: SetDone; onClear: () => void;
}) {
  const { toast } = useToast();
  const create = useCreateTask(project.id);
  const [title, setTitle] = useState('');
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'status', desc: false });
  const order = new Map(columns.map((c, i) => [c.id, i]));
  const column = new Map(columns.map((c) => [c.id, c]));
  const first = columns[0];
  const rows = [...tasks].sort((a, b) => {
    const status = (order.get(a.columnId) ?? 0) - (order.get(b.columnId) ?? 0) || byPosition(a, b);
    let d = status;
    // Tasks without a date always sit below the dated ones.
    if (sort.key === 'due') d = a.dueOn && b.dueOn ? a.dueOn.localeCompare(b.dueOn) : a.dueOn ? -1 : b.dueOn ? 1 : 0;
    if (sort.key === 'priority') d = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
    if (sort.key === 'due' && !(a.dueOn && b.dueOn)) return d || status;
    return (sort.desc ? -d : d) || status;
  });
  // Sorted by status, the rows fall into one group per column; a phone shows each group's name as a heading.
  const grouped = sort.key === 'status';
  const groups: { column: ProjectColumn | null; rows: Task[] }[] = grouped
    ? (sort.desc ? [...columns].reverse() : columns).map((c) => ({ column: c, rows: rows.filter((t) => t.columnId === c.id) })).filter((g) => g.rows.length)
    : [{ column: null, rows }];
  const head = (key: SortKey, label: string) => (
    <th aria-sort={sort.key === key ? (sort.desc ? 'descending' : 'ascending') : 'none'}>
      <button type="button" className={`tm-sort${sort.key === key ? ' is-on' : ''}`} onClick={() => setSort({ key, desc: sort.key === key ? !sort.desc : false })} data-testid={`sort-${key}`}>
        {label} <IconChevronDown style={sort.key === key && sort.desc ? { transform: 'rotate(180deg)' } : undefined} />
      </button>
    </th>
  );
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const text = title.trim();
    if (!text || !first || create.isPending) return;
    create.mutate({ title: text, columnId: first.id }, {
      onSuccess: (t) => { setTitle(''); toast(matches(t) ? `Added to ${first.name}.` : 'Task added. Your filters are hiding it for now.', matches(t) ? 'success' : 'info'); },
      onError: (err) => toast(errorMessage(err), 'error'),
    });
  };
  const add = first && (
    <form className="tm-list-add" onSubmit={submit}>
      <TextInput value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} placeholder="Add a task" aria-label={`New task in ${first.name}`} enterKeyHint="done" data-testid="list-add-input" />
      <Button type="submit" variant="primary" loading={create.isPending} disabled={!title.trim()} data-testid="list-add-save"><IconPlus /> Add</Button>
    </form>
  );
  if (!tasks.length) {
    return (
      <Card data-testid="task-list">
        {total ? <EmptyState title="No tasks match your filters" action={<Button onClick={onClear}>Clear filters</Button>} />
          : <EmptyState icon={<IconList />} title="No tasks yet">{first ? `Type the first one below. It starts in ${first.name}.` : 'Add a column from the project menu, then add the first task.'}</EmptyState>}
        {!total && add}
      </Card>
    );
  }
  return (
    <Card pad={false} data-testid="task-list">
      <div className="tm-list-top">
        {add}
        <label className="tm-list-sort">
          <span>Sort by</span>
          <select value={sort.key} onChange={(e) => setSort({ key: e.target.value as SortKey, desc: false })} data-testid="sort-select">
            {(Object.keys(SORT_LABEL) as SortKey[]).map((k) => <option key={k} value={k}>{SORT_LABEL[k]}</option>)}
          </select>
        </label>
      </div>
      <div className="table-wrap">
        <table className={`table tm-table table-stack${grouped ? ' is-grouped' : ''}`}>
          <thead><tr><th>Task</th>{head('status', 'Status')}<th>Assignee</th>{head('due', 'Date')}{head('priority', 'Importance')}<th>Labels</th></tr></thead>
          {groups.map((g) => (
            <tbody key={g.column?.id ?? 'all'}>
              {g.column && (
                <tr className="tm-group-row" data-testid="list-group">
                  <th colSpan={6} scope="rowgroup">{g.column.isDone && <span className="tm-done-mark" aria-hidden><IconCheck /></span>}{g.column.name} <span className="tm-count tnum">{g.rows.length}</span></th>
                </tr>
              )}
              {g.rows.map((t) => {
                const col = column.get(t.columnId);
                const flagged = t.priority === 'high' || t.priority === 'urgent';
                return (
                  <tr key={t.id} className="clickable" onClick={() => onOpen(t.id)} data-testid="task-row">
                    <td className="tm-table-title stack-title">
                      <span className="tm-title-cell">
                        {onDone && <span className="tm-tick" onClick={(e) => e.stopPropagation()} data-testid="task-tick"><Check checked={!!col?.isDone} label={`Mark “${t.title}” as done`} onChange={(v) => onDone(t, v)} /></span>}
                        <button type="button" className={`tm-rowbtn${col?.isDone ? ' is-done' : ''}`} onClick={(e) => { e.stopPropagation(); onOpen(t.id); }}>{t.title}</button>
                      </span>
                      {!col?.isDone && <span className="tm-row-badges"><TimeSensitive task={t} done={false} /><TopBadges topFor={t.topFor} /></span>}
                    </td>
                    <td className="tm-cell-status"><Chip className={col?.isDone ? 'chip-success' : undefined}>{col?.isDone && <IconCheck />}{col?.name ?? '—'}</Chip></td>
                    <td className={t.assignee ? undefined : 'tm-cell-quiet'}>{t.assignee ? <span className="row tm-nowrap"><Avatar initials={t.assignee.initials} size="sm" /> {t.assignee.name}</span> : <span className="muted">Unassigned</span>}</td>
                    <td className={`tm-nowrap${t.dueOn ? '' : ' tm-cell-quiet'}`} data-testid="task-row-due">{t.dueOn ? <DueChip task={t} done={!!col?.isDone} short /> : <span className="muted">—</span>}</td>
                    <td className={`tm-nowrap${flagged ? '' : ' tm-cell-quiet'}`}>{flagged ? <span className="tm-meta tm-priority"><IconFlag /> {IMPORTANCE_WORDS[t.priority]}</span> : <span className="muted">{IMPORTANCE_WORDS[t.priority]}</span>}</td>
                    <td className={t.labels.length ? undefined : 'tm-cell-quiet'}><div className="row-wrap">{t.labels.map((l) => <Chip key={l} className="tm-label">{l}</Chip>)}</div></td>
                  </tr>
                );
              })}
            </tbody>
          ))}
        </table>
      </div>
    </Card>
  );
}
