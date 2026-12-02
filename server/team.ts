/**
 * Team project management for coaches and directors. Scoped to the viewer's realm (sample data or real).
 * Nothing here touches dreamer entries.
 */
import type { DB } from './db.ts';
import { ensureChecklistIds, newStepId, nowIso, withStepIds } from './db.ts';
import { HAS_VIEW, initials, type Viewer } from './auth.ts';
import { HttpError } from './commands.ts';
import type { ChecklistItem, ChecklistOp, DueKind, LabelOp, MemberPriorities, MyTask, ProjectColumn, ProjectDetail, ProjectSummary, Task, TaskComment, TaskPriority, TeamIdea, TeamMember, TeamPriorities, TopFor } from '../shared/types.ts';
import { MAX_PRIORITIES } from '../shared/priorities.ts';

export { ensureChecklistIds };

const demo = (v: Viewer) => (v.isDemo ? 1 : 0);
export const PRIORITIES: TaskPriority[] = ['low', 'normal', 'high', 'urgent'];
export const DUE_KINDS: DueKind[] = ['target', 'deadline'];
export const COLORS = ['teal', 'gold', 'violet', 'rose', 'blue', 'green'];
const member = (id: number, name: string): TeamMember => ({ id, name, initials: initials(name) });
/** The viewer's own calendar day (their browser's offset when it said, else UTC). */
export const localDay = (v: Viewer) => new Date(Date.now() + (v.tzOffsetMin ?? 0) * 60000).toISOString().slice(0, 10);

/**
 * An error that carries the current state back with it, so the browser can merge instead of guessing:
 * `conflict` (the task or idea changed since the edit began) and `gone` (the checklist step was removed).
 */
export class TeamConflict extends HttpError {
  constructor(message: string, code: 'conflict' | 'gone', public extra: Record<string, unknown>) { super(409, message, code); }
}
const STALE_CLIENT = () => new HttpError(400, 'This page is out of date. Reload it to keep editing.', 'stale_client');

export function listMembers(db: DB, viewer: Viewer): TeamMember[] {
  return (db.prepare(`SELECT u.id, u.name FROM users u WHERE u.is_demo = ? AND (${HAS_VIEW('u', 'coach')} OR ${HAS_VIEW('u', 'director')}) ORDER BY u.name COLLATE NOCASE`).all(demo(viewer)) as { id: number; name: string }[]).map((r) => member(r.id, r.name));
}
function checkMember(db: DB, viewer: Viewer, id: number | null | undefined) {
  if (id == null) return;
  if (!listMembers(db, viewer).some((m) => m.id === id)) throw new HttpError(400, 'That person is not on the team.', 'invalid');
}

interface ProjectRow { id: number; name: string; description: string; color: string; org_id: number | null; org_name: string | null; archived_at: string | null; created_at: string }
const PROJECT_SELECT = `SELECT p.id, p.name, p.description, p.color, p.org_id, o.name AS org_name, p.archived_at, p.created_at FROM projects p LEFT JOIN orgs o ON o.id = p.org_id`;

function summary(db: DB, viewer: Viewer, p: ProjectRow): ProjectSummary {
  const day = localDay(viewer);
  const c = db
    .prepare(
      `SELECT COUNT(*) AS n, SUM(CASE WHEN c.is_done = 0 THEN 1 ELSE 0 END) AS open,
              SUM(CASE WHEN c.is_done = 0 AND t.due_on IS NOT NULL AND t.due_on < ? AND t.due_kind = 'deadline' THEN 1 ELSE 0 END) AS missed,
              SUM(CASE WHEN c.is_done = 0 AND t.due_on IS NOT NULL AND t.due_on < ? AND t.due_kind <> 'deadline' THEN 1 ELSE 0 END) AS past,
              SUM(CASE WHEN c.is_done = 0 AND t.assignee_id = ? THEN 1 ELSE 0 END) AS mine
       FROM tasks t JOIN project_columns c ON c.id = t.column_id WHERE t.project_id = ?`,
    )
    .get(day, day, viewer.user.id, p.id) as { n: number; open: number | null; missed: number | null; past: number | null; mine: number | null };
  const missedDeadlines = c.missed ?? 0, pastTargets = c.past ?? 0;
  return { id: p.id, name: p.name, description: p.description, color: p.color, org: p.org_id ? { id: p.org_id, name: p.org_name ?? '' } : null, archivedAt: p.archived_at, createdAt: p.created_at, taskCount: c.n, openTasks: c.open ?? 0, overdue: missedDeadlines + pastTargets, missedDeadlines, pastTargets, myOpenTasks: c.mine ?? 0 };
}

function projectRow(db: DB, viewer: Viewer, id: number): ProjectRow {
  const p = db.prepare(`${PROJECT_SELECT} WHERE p.id = ? AND p.is_demo = ?`).get(id, demo(viewer)) as ProjectRow | undefined;
  if (!p) throw new HttpError(404, 'Project not found.', 'not_found');
  return p;
}

export function listProjects(db: DB, viewer: Viewer): ProjectSummary[] {
  return (db.prepare(`${PROJECT_SELECT} WHERE p.is_demo = ? ORDER BY p.archived_at IS NOT NULL, p.name COLLATE NOCASE`).all(demo(viewer)) as ProjectRow[]).map((p) => summary(db, viewer, p));
}

interface TaskRow {
  id: number; project_id: number; column_id: number; title: string; description: string; assignee_id: number | null; assignee_name: string | null;
  due_on: string | null; due_kind: DueKind; priority: TaskPriority; labels: string; checklist: string; position: number; created_by: number; creator_name: string;
  created_at: string; updated_at: string; completed_at: string | null; comments: number; rev: number; updated_by: number | null; updater_name: string | null;
}
const TASK_SELECT = `
  SELECT t.*, a.name AS assignee_name, cb.name AS creator_name, ub.name AS updater_name, (SELECT COUNT(*) FROM task_comments tc WHERE tc.task_id = t.id) AS comments
  FROM tasks t LEFT JOIN users a ON a.id = t.assignee_id JOIN users cb ON cb.id = t.created_by LEFT JOIN users ub ON ub.id = t.updated_by`;
const parse = <T,>(json: string, fallback: T): T => { try { return JSON.parse(json) as T; } catch { return fallback; } };

/** A task's checklist with an id on every step. A row written without ids (the CSV import, an older writer) gets them now. */
function checklistOf(db: DB, r: Pick<TaskRow, 'id' | 'checklist'>): ChecklistItem[] {
  const raw = parse<unknown>(r.checklist, []);
  if (!Array.isArray(raw) || !raw.length) return [];
  const { items, changed } = withStepIds(raw as Partial<ChecklistItem>[]);
  if (changed) db.prepare('UPDATE tasks SET checklist = ? WHERE id = ?').run(JSON.stringify(items), r.id);
  return items.map((i) => ({ id: i.id, text: String(i.text ?? ''), done: !!i.done }));
}

/** A stored checklist (JSON) with an id on every step, for readers outside this module. */
export const parseChecklist = (db: DB, id: number, json: string): ChecklistItem[] => checklistOf(db, { id, checklist: json });

type Tops = Map<number, TopFor[]>;
function toTask(db: DB, r: TaskRow, tops: Tops): Task {
  return {
    id: r.id, projectId: r.project_id, columnId: r.column_id, title: r.title, description: r.description,
    assignee: r.assignee_id ? member(r.assignee_id, r.assignee_name ?? '') : null, dueOn: r.due_on, dueKind: r.due_kind === 'deadline' ? 'deadline' : 'target', priority: r.priority,
    labels: parse<string[]>(r.labels, []), checklist: checklistOf(db, r), position: r.position, comments: r.comments,
    createdBy: member(r.created_by, r.creator_name), createdAt: r.created_at, updatedAt: r.updated_at, completedAt: r.completed_at,
    rev: r.rev, updatedBy: r.updated_by ? member(r.updated_by, r.updater_name ?? '') : null, topFor: tops.get(r.id) ?? [],
  };
}

/* ---------- Top 3 (read side) ---------- */

/**
 * Every top-3 entry that counts right now: the person is still on the team and the task is open (not in a done column,
 * not in an archived project). Ranks are renumbered 1..n per person, so a gap left by a deleted task closes by itself.
 */
export function priorityRows(db: DB, viewer: Viewer, members = listMembers(db, viewer)): { userId: number; taskId: number; rank: 1 | 2 | 3 }[] {
  const ids = new Set(members.map((m) => m.id));
  const rows = db.prepare(
    `SELECT tp.user_id, tp.task_id FROM team_priorities tp JOIN tasks t ON t.id = tp.task_id JOIN projects p ON p.id = t.project_id JOIN project_columns c ON c.id = t.column_id
     WHERE p.is_demo = ? AND p.archived_at IS NULL AND c.is_done = 0 ORDER BY tp.user_id, tp.rank`,
  ).all(demo(viewer)) as { user_id: number; task_id: number }[];
  const count = new Map<number, number>();
  const out: { userId: number; taskId: number; rank: 1 | 2 | 3 }[] = [];
  for (const r of rows) {
    if (!ids.has(r.user_id)) continue;
    const n = (count.get(r.user_id) ?? 0) + 1;
    if (n > MAX_PRIORITIES) continue;
    count.set(r.user_id, n);
    out.push({ userId: r.user_id, taskId: r.task_id, rank: n as 1 | 2 | 3 });
  }
  return out;
}
/** Whose top 3 each task is in, best rank first (one query for a whole list of tasks). */
function topsOf(db: DB, viewer: Viewer): Tops {
  const members = listMembers(db, viewer);
  const byId = new Map(members.map((m) => [m.id, m]));
  const tops: Tops = new Map();
  for (const r of priorityRows(db, viewer, members)) {
    const list = tops.get(r.taskId) ?? [];
    list.push({ member: byId.get(r.userId)!, rank: r.rank });
    tops.set(r.taskId, list);
  }
  for (const list of tops.values()) list.sort((a, b) => a.rank - b.rank || a.member.name.localeCompare(b.member.name));
  return tops;
}
/** The viewer's own top 3 as task ids, in rank order. */
export function myPriorityIds(db: DB, viewer: Viewer): number[] {
  return priorityRows(db, viewer).filter((r) => r.userId === viewer.user.id).map((r) => r.taskId);
}

const columnsOf = (db: DB, projectId: number): ProjectColumn[] =>
  (db.prepare('SELECT id, name, position, is_done FROM project_columns WHERE project_id = ? ORDER BY position, id').all(projectId) as { id: number; name: string; position: number; is_done: number }[])
    .map((c) => ({ id: c.id, name: c.name, position: c.position, isDone: !!c.is_done }));

export function getProject(db: DB, viewer: Viewer, id: number): ProjectDetail {
  const p = projectRow(db, viewer, id);
  const tops = topsOf(db, viewer);
  const tasks = (db.prepare(`${TASK_SELECT} WHERE t.project_id = ? ORDER BY t.position, t.id`).all(id) as TaskRow[]).map((r) => toTask(db, r, tops));
  return { ...summary(db, viewer, p), columns: columnsOf(db, id), tasks, labels: [...new Set(tasks.flatMap((t) => t.labels))].sort((a, b) => a.localeCompare(b)) };
}

export interface ProjectInput { name?: string; description?: string; color?: string; orgId?: number | null; archived?: boolean }

function checkOrg(db: DB, viewer: Viewer, orgId: number | null | undefined) {
  if (orgId == null) return;
  if (!db.prepare('SELECT 1 FROM orgs WHERE id = ? AND is_demo = ?').get(orgId, demo(viewer))) throw new HttpError(400, 'Unknown org.', 'invalid');
}

export function createProject(db: DB, viewer: Viewer, input: ProjectInput & { columns?: string[] }): ProjectDetail {
  const name = input.name?.trim();
  if (!name) throw new HttpError(400, 'Give the project a name.', 'invalid');
  checkOrg(db, viewer, input.orgId);
  const names = (input.columns ?? ['To do', 'In progress', 'Done']).map((c) => c.trim()).filter(Boolean);
  if (names.length < 2) throw new HttpError(400, 'A project needs at least two columns.', 'invalid');
  const id = db.transaction(() => {
    const pid = Number(
      db.prepare('INSERT INTO projects (name, description, color, org_id, is_demo, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(name, input.description?.trim() ?? '', COLORS.includes(input.color ?? '') ? input.color : 'teal', input.orgId ?? null, demo(viewer), viewer.user.id, nowIso()).lastInsertRowid,
    );
    const ins = db.prepare('INSERT INTO project_columns (project_id, name, position, is_done) VALUES (?, ?, ?, ?)');
    names.forEach((n, i) => ins.run(pid, n, i, i === names.length - 1 ? 1 : 0)); // the last column means "done"
    return pid;
  })();
  return getProject(db, viewer, id);
}

export function updateProject(db: DB, viewer: Viewer, id: number, input: ProjectInput): ProjectDetail {
  const p = projectRow(db, viewer, id);
  const name = input.name?.trim();
  if (input.name !== undefined && !name) throw new HttpError(400, 'Give the project a name.', 'invalid');
  if (input.orgId !== undefined) checkOrg(db, viewer, input.orgId);
  db.prepare('UPDATE projects SET name = COALESCE(?, name), description = COALESCE(?, description), color = COALESCE(?, color), org_id = CASE WHEN ? = 1 THEN ? ELSE org_id END, archived_at = ? WHERE id = ?').run(
    name ?? null, input.description?.trim() ?? null, input.color && COLORS.includes(input.color) ? input.color : null,
    input.orgId !== undefined ? 1 : 0, input.orgId ?? null,
    input.archived === undefined ? p.archived_at : input.archived ? (p.archived_at ?? nowIso()) : null, id,
  );
  return getProject(db, viewer, id);
}

export function deleteProject(db: DB, viewer: Viewer, id: number): void {
  projectRow(db, viewer, id);
  db.prepare('DELETE FROM projects WHERE id = ?').run(id);
}

/* ---------- Columns ---------- */

export function addColumn(db: DB, viewer: Viewer, projectId: number, name: string): ProjectDetail {
  projectRow(db, viewer, projectId);
  const clean = name.trim();
  if (!clean) throw new HttpError(400, 'Name the column.', 'invalid');
  // New columns go just before the first "done" column, so done stays at the end.
  const cols = columnsOf(db, projectId);
  const at = cols.findIndex((c) => c.isDone);
  // Use the done column's stored position (positions can have gaps after a delete), not its index.
  const pos = at === -1 ? (cols.length ? cols[cols.length - 1]!.position + 1 : 0) : cols[at]!.position;
  db.transaction(() => {
    db.prepare('UPDATE project_columns SET position = position + 1 WHERE project_id = ? AND position >= ?').run(projectId, pos);
    db.prepare('INSERT INTO project_columns (project_id, name, position, is_done) VALUES (?, ?, ?, 0)').run(projectId, clean, pos);
  })();
  return getProject(db, viewer, projectId);
}

export function updateColumn(db: DB, viewer: Viewer, projectId: number, columnId: number, patch: { name?: string; isDone?: boolean; position?: number }): ProjectDetail {
  projectRow(db, viewer, projectId);
  const cols = columnsOf(db, projectId);
  const col = cols.find((c) => c.id === columnId);
  if (!col) throw new HttpError(404, 'Column not found.', 'not_found');
  const name = patch.name?.trim();
  if (patch.name !== undefined && !name) throw new HttpError(400, 'Name the column.', 'invalid');
  db.transaction(() => {
    db.prepare('UPDATE project_columns SET name = COALESCE(?, name), is_done = COALESCE(?, is_done) WHERE id = ?').run(name ?? null, patch.isDone === undefined ? null : patch.isDone ? 1 : 0, columnId);
    if (patch.isDone !== undefined && patch.isDone !== col.isDone) {
      const now = nowIso();
      db.prepare('UPDATE tasks SET completed_at = ? WHERE column_id = ?').run(patch.isDone ? now : null, columnId);
    }
    if (patch.position !== undefined) {
      const order = cols.filter((c) => c.id !== columnId);
      order.splice(Math.max(0, Math.min(order.length, patch.position)), 0, col);
      order.forEach((c, i) => db.prepare('UPDATE project_columns SET position = ? WHERE id = ?').run(i, c.id));
    }
  })();
  return getProject(db, viewer, projectId);
}

export function deleteColumn(db: DB, viewer: Viewer, projectId: number, columnId: number): ProjectDetail {
  projectRow(db, viewer, projectId);
  const cols = columnsOf(db, projectId);
  if (!cols.some((c) => c.id === columnId)) throw new HttpError(404, 'Column not found.', 'not_found');
  if (cols.length <= 2) throw new HttpError(400, 'A project needs at least two columns.', 'invalid');
  const n = (db.prepare('SELECT COUNT(*) AS n FROM tasks WHERE column_id = ?').get(columnId) as { n: number }).n;
  if (n) throw new HttpError(400, 'Move or delete the tasks in this column first.', 'invalid');
  db.prepare('DELETE FROM project_columns WHERE id = ?').run(columnId);
  return getProject(db, viewer, projectId);
}

/* ---------- Tasks ---------- */

/** A new task. Checklist steps arrive as text and tick; the server makes their ids. */
export interface TaskInput {
  title?: string; description?: string; columnId?: number; assigneeId?: number | null; dueOn?: string | null; dueKind?: DueKind; priority?: TaskPriority;
  labels?: string[]; checklist?: { text: string; done?: boolean }[];
  /** Place the task before this task in its column (null = at the end). */
  beforeTaskId?: number | null;
}
/** A change to a task. The content fields need `rev`; a move (columnId / beforeTaskId alone) does not. */
export interface TaskPatch {
  rev?: number; title?: string; description?: string; assigneeId?: number | null; dueOn?: string | null; dueKind?: DueKind; priority?: TaskPriority;
  columnId?: number; beforeTaskId?: number | null;
}
const CONTENT_FIELDS = ['title', 'description', 'assigneeId', 'dueOn', 'dueKind', 'priority'] as const;

function taskRow(db: DB, viewer: Viewer, id: number): TaskRow {
  const t = db.prepare(`${TASK_SELECT} JOIN projects p ON p.id = t.project_id WHERE t.id = ? AND p.is_demo = ?`).get(id, demo(viewer)) as TaskRow | undefined;
  if (!t) throw new HttpError(404, 'Task not found.', 'not_found');
  return t;
}
export function getTask(db: DB, viewer: Viewer, id: number): Task {
  return toTask(db, taskRow(db, viewer, id), topsOf(db, viewer));
}
/** Where a task stands: open means not in a done column and not in an archived project. */
export function taskPlace(db: DB, viewer: Viewer, id: number): { open: boolean; projectId: number; projectName: string } {
  taskRow(db, viewer, id);
  const r = db.prepare('SELECT p.id, p.name, p.archived_at, c.is_done FROM tasks t JOIN projects p ON p.id = t.project_id JOIN project_columns c ON c.id = t.column_id WHERE t.id = ?').get(id) as { id: number; name: string; archived_at: string | null; is_done: number };
  return { open: !r.archived_at && !r.is_done, projectId: r.id, projectName: r.name };
}
const cleanLabels = (labels: string[] | undefined) => [...new Set((labels ?? []).map((l) => l.trim().slice(0, 30)).filter(Boolean))].slice(0, 10);
const cleanStep = (text: unknown) => String(text ?? '').trim().slice(0, 200);
const cleanChecklist = (items: { text: string; done?: boolean }[] | undefined): ChecklistItem[] =>
  withStepIds((items ?? []).map((i) => ({ text: cleanStep(i.text), done: !!i.done })).filter((i) => i.text).slice(0, 50)).items;
const cleanDue = (d: string | null | undefined) => { if (d == null || d === '') return null; if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(d))) throw new HttpError(400, 'That date is not valid.', 'invalid'); return d; };
const checkKind = (k: DueKind | undefined) => { if (k !== undefined && !DUE_KINDS.includes(k)) throw new HttpError(400, 'A date is a target or a deadline.', 'invalid'); };

/**
 * A position that sorts the task before `beforeId` in a column, or at its end. Positions are midpoints, so many moves
 * into the same gap make it tiny; when it gets that small the column is renumbered 1..n first (a move, no rev change).
 */
function positionIn(db: DB, columnId: number, beforeId: number | null | undefined, movingId?: number): number {
  const read = () => (db.prepare('SELECT id, position FROM tasks WHERE column_id = ? ORDER BY position, id').all(columnId) as { id: number; position: number }[]).filter((r) => r.id !== movingId);
  let rows = read();
  const i = beforeId == null ? -1 : rows.findIndex((r) => r.id === beforeId);
  if (i === -1) return (rows[rows.length - 1]?.position ?? 0) + 1;
  const tight = rows.some((r, k) => k > 0 && r.position - rows[k - 1]!.position < 1e-6);
  if (tight) {
    const upd = db.prepare('UPDATE tasks SET position = ? WHERE id = ?');
    rows.forEach((r, k) => upd.run(k + 1, r.id));
    rows = read();
  }
  const prev = rows[i - 1]?.position ?? rows[i]!.position - 1;
  return (prev + rows[i]!.position) / 2;
}

export function createTask(db: DB, viewer: Viewer, projectId: number, input: TaskInput): Task {
  projectRow(db, viewer, projectId);
  const title = input.title?.trim();
  if (!title) throw new HttpError(400, 'Give the task a title.', 'invalid');
  const cols = columnsOf(db, projectId);
  const col = input.columnId != null ? cols.find((c) => c.id === input.columnId) : cols[0];
  if (!col) throw new HttpError(400, 'Unknown column.', 'invalid');
  checkMember(db, viewer, input.assigneeId);
  if (input.priority && !PRIORITIES.includes(input.priority)) throw new HttpError(400, 'Unknown priority.', 'invalid');
  checkKind(input.dueKind);
  const now = nowIso();
  const id = Number(
    db.prepare('INSERT INTO tasks (project_id, column_id, title, description, assignee_id, due_on, due_kind, priority, labels, checklist, position, created_by, created_at, updated_at, completed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(projectId, col.id, title, input.description?.trim() ?? '', input.assigneeId ?? null, cleanDue(input.dueOn), input.dueKind ?? 'target', input.priority ?? 'normal', JSON.stringify(cleanLabels(input.labels)), JSON.stringify(cleanChecklist(input.checklist)), positionIn(db, col.id, input.beforeTaskId), viewer.user.id, now, now, col.isDone ? now : null).lastInsertRowid,
  );
  return getTask(db, viewer, id);
}

/**
 * One content write: sets the given columns and moves `rev` on by one, with who and when. Every change to what a task
 * says goes through here, so a stale editor always finds a different `rev`.
 */
function writeContent(db: DB, viewer: Viewer, id: number, sets: Record<string, string | number | null>): void {
  const keys = Object.keys(sets);
  db.prepare(`UPDATE tasks SET ${keys.map((k) => `${k} = ?`).join(', ')}${keys.length ? ', ' : ''}rev = rev + 1, updated_by = ?, updated_at = ? WHERE id = ?`).run(...keys.map((k) => sets[k]!), viewer.user.id, nowIso(), id);
}

/** The content columns a patch sets (validated), or an empty object for a pure move. */
function contentSets(db: DB, viewer: Viewer, input: TaskPatch): Record<string, string | number | null> {
  const sets: Record<string, string | number | null> = {};
  if (input.title !== undefined) {
    const title = input.title.trim();
    if (!title) throw new HttpError(400, 'Give the task a title.', 'invalid');
    sets.title = title;
  }
  if (input.description !== undefined) sets.description = input.description.trim();
  if (input.assigneeId !== undefined) { checkMember(db, viewer, input.assigneeId); sets.assignee_id = input.assigneeId; }
  if (input.dueOn !== undefined) sets.due_on = cleanDue(input.dueOn);
  if (input.dueKind !== undefined) { checkKind(input.dueKind); sets.due_kind = input.dueKind; }
  if (input.priority !== undefined) { if (!PRIORITIES.includes(input.priority)) throw new HttpError(400, 'Unknown priority.', 'invalid'); sets.priority = input.priority; }
  return sets;
}

/**
 * Change a task. A patch that touches content (title, description, assignee, date, date kind, importance) must carry
 * the `rev` the editor started from: missing → 400 stale_client, different → 409 conflict with the current task and
 * nothing written. A move alone needs no rev and does not change it (drag and drop stays last-write-wins).
 */
export function updateTask(db: DB, viewer: Viewer, id: number, input: TaskPatch): Task {
  return db.transaction(() => {
    const t = taskRow(db, viewer, id);
    const hasContent = CONTENT_FIELDS.some((f) => input[f] !== undefined);
    if (hasContent) {
      if (input.rev === undefined) throw STALE_CLIENT();
      if (input.rev !== t.rev) throw new TeamConflict('Someone else changed this task.', 'conflict', { task: getTask(db, viewer, id) });
    }
    const sets = contentSets(db, viewer, input);
    const cols = columnsOf(db, t.project_id);
    const target = input.columnId != null ? cols.find((c) => c.id === input.columnId) : cols.find((c) => c.id === t.column_id);
    if (!target) throw new HttpError(400, 'Unknown column.', 'invalid');
    const moved = target.id !== t.column_id || input.beforeTaskId !== undefined;
    if (moved) {
      const now = nowIso();
      const completed = target.id === t.column_id ? t.completed_at : target.isDone ? (t.completed_at ?? now) : null;
      db.prepare('UPDATE tasks SET column_id = ?, position = ?, completed_at = ?, updated_at = ? WHERE id = ?').run(target.id, positionIn(db, target.id, input.beforeTaskId, id), completed, now, id);
      // A finished task drops out of everyone's top 3 while it is done (priorityRows reads open tasks only); the
      // entries are kept, so moving it back, or Undo, puts it back where it was.
    }
    if (hasContent) writeContent(db, viewer, id, sets);
    return getTask(db, viewer, id);
  })();
}

/**
 * A content change made by the server itself inside one transaction (Think out loud's set-up): no rev to compare,
 * because it reads and writes in the same breath, but the rev still moves on so open editors notice.
 */
export function reviseTask(db: DB, viewer: Viewer, id: number, input: Omit<TaskPatch, 'rev' | 'columnId' | 'beforeTaskId'> & { checklist?: ChecklistItem[] }): Task {
  const row = taskRow(db, viewer, id);
  const sets = contentSets(db, viewer, input);
  if (input.checklist) {
    // A step that stays as it was keeps its words exactly (an older row may hold a step longer than today's limit).
    const was = new Map(checklistOf(db, row).map((c) => [c.id, c.text]));
    const text = (i: ChecklistItem) => (i.id && was.get(i.id) === i.text ? i.text : cleanStep(i.text));
    sets.checklist = JSON.stringify(withStepIds(input.checklist.map((i) => ({ id: i.id || undefined, text: text(i), done: !!i.done })).filter((i) => i.text).slice(0, 50)).items);
  }
  writeContent(db, viewer, id, sets);
  return getTask(db, viewer, id);
}

/**
 * One thing done to one checklist step. The read and the write happen in one synchronous call, so two people ticking
 * different steps both win and two people adding steps both get their step.
 */
export function checklistOp(db: DB, viewer: Viewer, id: number, op: ChecklistOp): Task {
  return db.transaction(() => {
    const list = checklistOf(db, taskRow(db, viewer, id));
    const gone = () => new TeamConflict('That step was removed by someone else.', 'gone', { task: getTask(db, viewer, id) });
    if (op.op === 'add') {
      const text = cleanStep(op.text);
      if (!text) throw new HttpError(400, 'Write the step first.', 'invalid');
      if (list.length >= 50) throw new HttpError(400, 'A checklist can have up to 50 steps.', 'invalid');
      list.push({ id: newStepId(list.map((i) => i.id)), text, done: false });
    } else {
      const i = list.findIndex((it) => it.id === op.itemId);
      if (i === -1) throw gone();
      if (op.op === 'toggle') {
        if (list[i]!.done === op.done) return getTask(db, viewer, id);
        list[i] = { ...list[i]!, done: op.done };
      } else if (op.op === 'rename') {
        const text = cleanStep(op.text);
        if (!text) throw new HttpError(400, 'Write the step first.', 'invalid');
        if (list[i]!.text === text) return getTask(db, viewer, id);
        list[i] = { ...list[i]!, text };
      } else list.splice(i, 1);
    }
    writeContent(db, viewer, id, { checklist: JSON.stringify(list) });
    return getTask(db, viewer, id);
  })();
}

/** Add or remove one label (matched without regard to case). Adding one that is there, or removing one that is not, changes nothing. */
export function labelOp(db: DB, viewer: Viewer, id: number, op: LabelOp): Task {
  return db.transaction(() => {
    const labels = parse<string[]>(taskRow(db, viewer, id).labels, []);
    const label = op.label.trim().slice(0, 30);
    if (!label) throw new HttpError(400, 'Name the label.', 'invalid');
    const at = labels.findIndex((l) => l.toLowerCase() === label.toLowerCase());
    if (op.op === 'add') {
      if (at !== -1) return getTask(db, viewer, id);
      if (labels.length >= 10) throw new HttpError(400, 'A task can have up to 10 labels.', 'invalid');
      labels.push(label);
    } else {
      if (at === -1) return getTask(db, viewer, id);
      labels.splice(at, 1);
    }
    writeContent(db, viewer, id, { labels: JSON.stringify(labels) });
    return getTask(db, viewer, id);
  })();
}

/**
 * New dates for several tasks at once (Fresh start and its Undo). Each item carries the rev it was planned from. Only
 * the date changes, and only on an open task with a target (or no date) that nobody changed since; any other item is
 * left as it is and listed in `skipped` with the task as it is now, so the page can say so. A deadline is never moved here.
 */
export function setDates(db: DB, viewer: Viewer, items: { id: number; rev: number; dueOn: string | null }[]): { tasks: Task[]; skipped: { id: number; reason: string; task: Task | null }[] } {
  return db.transaction(() => {
    const done: number[] = [];
    const skipped: { id: number; reason: string; task: Task | null }[] = [];
    for (const it of items) {
      let row: TaskRow;
      try { row = taskRow(db, viewer, it.id); } catch { skipped.push({ id: it.id, reason: 'That task is no longer there.', task: null }); continue; }
      const dueOn = cleanDue(it.dueOn);
      const reason = !taskPlace(db, viewer, it.id).open ? 'That task is done or archived now.'
        : row.rev !== it.rev ? 'Someone else changed this task.'
          : row.due_kind === 'deadline' && row.due_on ? 'That task has a deadline, so its date stays.' : '';
      if (reason) { skipped.push({ id: it.id, reason, task: getTask(db, viewer, it.id) }); continue; }
      writeContent(db, viewer, it.id, { due_on: dueOn });
      done.push(it.id);
    }
    const tops = topsOf(db, viewer);
    return { tasks: done.map((id) => toTask(db, taskRow(db, viewer, id), tops)), skipped };
  })();
}

/**
 * Put a column in order: the listed tasks first, in the given order, then the rest in the order they had.
 * It is a move, so no rev changes.
 */
export function orderColumn(db: DB, viewer: Viewer, projectId: number, columnId: number, taskIds: number[]): ProjectDetail {
  projectRow(db, viewer, projectId);
  if (!columnsOf(db, projectId).some((c) => c.id === columnId)) throw new HttpError(404, 'Column not found.', 'not_found');
  if (new Set(taskIds).size !== taskIds.length) throw new HttpError(400, 'A task is listed twice.', 'invalid');
  db.transaction(() => {
    const current = (db.prepare('SELECT id FROM tasks WHERE column_id = ? ORDER BY position, id').all(columnId) as { id: number }[]).map((r) => r.id);
    if (taskIds.some((id) => !current.includes(id))) throw new HttpError(400, 'Those tasks are not all in this column any more.', 'invalid');
    const upd = db.prepare('UPDATE tasks SET position = ? WHERE id = ?');
    [...taskIds, ...current.filter((id) => !taskIds.includes(id))].forEach((id, i) => upd.run(i + 1, id));
  })();
  return getProject(db, viewer, projectId);
}

export function deleteTask(db: DB, viewer: Viewer, id: number): void {
  taskRow(db, viewer, id);
  db.prepare('DELETE FROM tasks WHERE id = ?').run(id);
}

export function listComments(db: DB, viewer: Viewer, taskId: number): TaskComment[] {
  taskRow(db, viewer, taskId);
  return (db.prepare('SELECT c.id, c.body, c.created_at, c.author_id, u.name FROM task_comments c JOIN users u ON u.id = c.author_id WHERE c.task_id = ? ORDER BY c.created_at, c.id').all(taskId) as { id: number; body: string; created_at: string; author_id: number; name: string }[])
    .map((c) => ({ id: c.id, body: c.body, createdAt: c.created_at, author: member(c.author_id, c.name) }));
}

export function addComment(db: DB, viewer: Viewer, taskId: number, body: string): TaskComment[] {
  taskRow(db, viewer, taskId);
  const text = body.trim();
  if (!text) throw new HttpError(400, 'Write something first.', 'invalid');
  db.prepare('INSERT INTO task_comments (task_id, author_id, body, created_at) VALUES (?, ?, ?, ?)').run(taskId, viewer.user.id, text.slice(0, 4000), nowIso());
  return listComments(db, viewer, taskId);
}

export function deleteComment(db: DB, viewer: Viewer, taskId: number, commentId: number): TaskComment[] {
  taskRow(db, viewer, taskId);
  const c = db.prepare('SELECT author_id FROM task_comments WHERE id = ? AND task_id = ?').get(commentId, taskId) as { author_id: number } | undefined;
  if (!c) throw new HttpError(404, 'Comment not found.', 'not_found');
  if (c.author_id !== viewer.user.id && viewer.user.role !== 'director') throw new HttpError(403, 'Only the author or a Director can delete a comment.', 'forbidden');
  db.prepare('DELETE FROM task_comments WHERE id = ?').run(commentId);
  return listComments(db, viewer, taskId);
}

const MY_SELECT = TASK_SELECT.replace('SELECT t.*,', 'SELECT t.*, p.name AS project_name, p.color AS project_color, c.name AS column_name, c.is_done AS col_done,') + ' JOIN projects p ON p.id = t.project_id JOIN project_columns c ON c.id = t.column_id';
type MyRow = TaskRow & { project_name: string; project_color: string; column_name: string; col_done: number };
const toMyTask = (db: DB, r: MyRow, tops: Tops): MyTask => ({ ...toTask(db, r, tops), projectName: r.project_name, projectColor: r.project_color, columnName: r.column_name, done: !!r.col_done });

/** Tasks assigned to the viewer across every active project, open ones first by date. */
export function myTasks(db: DB, viewer: Viewer): MyTask[] {
  const rows = db
    .prepare(`${MY_SELECT} WHERE t.assignee_id = ? AND p.is_demo = ? AND p.archived_at IS NULL AND (c.is_done = 0 OR t.completed_at >= ?) ORDER BY c.is_done, t.due_on IS NULL, t.due_on, t.created_at`)
    .all(viewer.user.id, demo(viewer), new Date(Date.now() - 14 * 86400000).toISOString()) as MyRow[];
  const tops = topsOf(db, viewer);
  return rows.map((r) => toMyTask(db, r, tops));
}

/* ---------- Top 3 ---------- */

/** Everyone's top 3: every current team member (the viewer first, then by name), an empty list included. */
export function getPriorities(db: DB, viewer: Viewer): TeamPriorities {
  const members = listMembers(db, viewer);
  const rows = priorityRows(db, viewer, members);
  const tops = topsOf(db, viewer);
  const ids = [...new Set(rows.map((r) => r.taskId))];
  const byId = new Map<number, MyTask>();
  if (ids.length) {
    for (const r of db.prepare(`${MY_SELECT} WHERE t.id IN (${ids.map(() => '?').join(',')}) AND p.is_demo = ?`).all(...ids, demo(viewer)) as MyRow[]) byId.set(r.id, toMyTask(db, r, tops));
  }
  const list = (m: TeamMember): MemberPriorities => ({ member: m, tasks: rows.filter((r) => r.userId === m.id && byId.has(r.taskId)).map((r) => ({ ...byId.get(r.taskId)!, rank: r.rank })) });
  const me = members.filter((m) => m.id === viewer.user.id);
  return { mine: rows.filter((r) => r.userId === viewer.user.id).map((r) => r.taskId), members: [...me, ...members.filter((m) => m.id !== viewer.user.id)].map(list) };
}

/** Replace the viewer's own top 3 (rank order). There is no way to change anyone else's. */
export function setMyPriorities(db: DB, viewer: Viewer, taskIds: number[]): TeamPriorities {
  if (taskIds.length > MAX_PRIORITIES) throw new HttpError(400, 'A top 3 holds up to three tasks.', 'invalid');
  if (new Set(taskIds).size !== taskIds.length) throw new HttpError(400, 'A task can be in your top 3 once.', 'invalid');
  db.transaction(() => {
    for (const id of taskIds) if (!taskPlace(db, viewer, id).open) throw new HttpError(400, 'Only open tasks can be in a top 3.', 'invalid');
    db.prepare('DELETE FROM team_priorities WHERE user_id = ?').run(viewer.user.id);
    const ins = db.prepare('INSERT INTO team_priorities (user_id, task_id, rank, updated_at) VALUES (?, ?, ?, ?)');
    const now = nowIso();
    taskIds.forEach((id, i) => ins.run(viewer.user.id, id, i + 1, now));
  })();
  return getPriorities(db, viewer);
}

/* ---------- Ideas for later ---------- */

interface IdeaRow { id: number; title: string; notes: string; project_id: number | null; project_name: string | null; created_by: number; creator_name: string; created_at: string; updated_at: string; rev: number }
const IDEA_SELECT = `SELECT i.id, i.title, i.notes, i.project_id, p.name AS project_name, i.created_by, u.name AS creator_name, i.created_at, i.updated_at, i.rev
  FROM team_ideas i JOIN users u ON u.id = i.created_by LEFT JOIN projects p ON p.id = i.project_id`;
const toIdea = (r: IdeaRow): TeamIdea => ({ id: r.id, title: r.title, notes: r.notes, project: r.project_id ? { id: r.project_id, name: r.project_name ?? '' } : null, createdBy: member(r.created_by, r.creator_name), createdAt: r.created_at, updatedAt: r.updated_at, rev: r.rev });
function ideaRow(db: DB, viewer: Viewer, id: number): IdeaRow {
  const r = db.prepare(`${IDEA_SELECT} WHERE i.id = ? AND i.is_demo = ?`).get(id, demo(viewer)) as IdeaRow | undefined;
  if (!r) throw new HttpError(404, 'Idea not found.', 'not_found');
  return r;
}
function checkIdeaProject(db: DB, viewer: Viewer, projectId: number | null | undefined) {
  if (projectId == null) return;
  if (!db.prepare('SELECT 1 FROM projects WHERE id = ? AND is_demo = ?').get(projectId, demo(viewer))) throw new HttpError(400, 'That project isn’t available.', 'invalid');
}
export interface IdeaInput { title?: string; notes?: string; projectId?: number | null }

export function listIdeas(db: DB, viewer: Viewer): TeamIdea[] {
  return (db.prepare(`${IDEA_SELECT} WHERE i.is_demo = ? ORDER BY i.created_at DESC, i.id DESC`).all(demo(viewer)) as IdeaRow[]).map(toIdea);
}
export function createIdea(db: DB, viewer: Viewer, input: IdeaInput): TeamIdea {
  const title = input.title?.trim();
  if (!title) throw new HttpError(400, 'Give the idea a title.', 'invalid');
  checkIdeaProject(db, viewer, input.projectId);
  const now = nowIso();
  const id = Number(db.prepare('INSERT INTO team_ideas (title, notes, project_id, is_demo, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(title, input.notes?.trim() ?? '', input.projectId ?? null, demo(viewer), viewer.user.id, now, now).lastInsertRowid);
  return toIdea(ideaRow(db, viewer, id));
}
/** Same rule as tasks: the edit carries the rev it started from, and a different one comes back as 409 with the idea as it is now. */
export function updateIdea(db: DB, viewer: Viewer, id: number, input: IdeaInput & { rev?: number }): TeamIdea {
  return db.transaction(() => {
    const r = ideaRow(db, viewer, id);
    if (input.rev === undefined) throw STALE_CLIENT();
    if (input.rev !== r.rev) throw new TeamConflict('Someone else changed this idea.', 'conflict', { idea: toIdea(r) });
    const title = input.title?.trim();
    if (input.title !== undefined && !title) throw new HttpError(400, 'Give the idea a title.', 'invalid');
    if (input.projectId !== undefined) checkIdeaProject(db, viewer, input.projectId);
    db.prepare('UPDATE team_ideas SET title = COALESCE(?, title), notes = COALESCE(?, notes), project_id = CASE WHEN ? = 1 THEN ? ELSE project_id END, rev = rev + 1, updated_at = ? WHERE id = ?')
      .run(title ?? null, input.notes?.trim() ?? null, input.projectId !== undefined ? 1 : 0, input.projectId ?? null, nowIso(), id);
    return toIdea(ideaRow(db, viewer, id));
  })();
}
export function deleteIdea(db: DB, viewer: Viewer, id: number): void {
  ideaRow(db, viewer, id);
  db.prepare('DELETE FROM team_ideas WHERE id = ?').run(id);
}
/** The way back: the idea becomes a task (its title, its notes as the description) and leaves the ideas list. */
export function moveIdea(db: DB, viewer: Viewer, id: number, to: { projectId: number; columnId?: number }): Task {
  return db.transaction(() => {
    const r = ideaRow(db, viewer, id);
    if (projectRow(db, viewer, to.projectId).archived_at) throw new HttpError(400, 'That project is archived. Pick an open one.', 'invalid');
    if (to.columnId != null && columnsOf(db, to.projectId).find((c) => c.id === to.columnId)?.isDone) throw new HttpError(400, 'An idea starts as open work. Pick a column that isn’t Done.', 'invalid');
    const task = createTask(db, viewer, to.projectId, { title: r.title, description: r.notes, columnId: to.columnId });
    // The task keeps who had the idea.
    db.prepare('UPDATE tasks SET created_by = ? WHERE id = ?').run(r.created_by, task.id);
    db.prepare('DELETE FROM team_ideas WHERE id = ?').run(id);
    return getTask(db, viewer, task.id);
  })();
}
