/**
 * Team project management for coaches and directors. Scoped to the viewer's realm (sample data or real).
 * Nothing here touches dreamer entries.
 */
import type { DB } from './db.ts';
import { nowIso } from './db.ts';
import { HAS_VIEW, initials, type Viewer } from './auth.ts';
import { HttpError } from './commands.ts';
import type { ChecklistItem, MyTask, ProjectColumn, ProjectDetail, ProjectSummary, Task, TaskComment, TaskPriority, TeamMember } from '../shared/types.ts';

const demo = (v: Viewer) => (v.isDemo ? 1 : 0);
export const PRIORITIES: TaskPriority[] = ['low', 'normal', 'high', 'urgent'];
export const COLORS = ['teal', 'gold', 'violet', 'rose', 'blue', 'green'];
const member = (id: number, name: string): TeamMember => ({ id, name, initials: initials(name) });
const today = () => new Date().toISOString().slice(0, 10);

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
  const c = db
    .prepare(
      `SELECT COUNT(*) AS n, SUM(CASE WHEN c.is_done = 0 THEN 1 ELSE 0 END) AS open,
              SUM(CASE WHEN c.is_done = 0 AND t.due_on IS NOT NULL AND t.due_on < ? THEN 1 ELSE 0 END) AS overdue,
              SUM(CASE WHEN c.is_done = 0 AND t.assignee_id = ? THEN 1 ELSE 0 END) AS mine
       FROM tasks t JOIN project_columns c ON c.id = t.column_id WHERE t.project_id = ?`,
    )
    .get(today(), viewer.user.id, p.id) as { n: number; open: number | null; overdue: number | null; mine: number | null };
  return { id: p.id, name: p.name, description: p.description, color: p.color, org: p.org_id ? { id: p.org_id, name: p.org_name ?? '' } : null, archivedAt: p.archived_at, createdAt: p.created_at, taskCount: c.n, openTasks: c.open ?? 0, overdue: c.overdue ?? 0, myOpenTasks: c.mine ?? 0 };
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
  due_on: string | null; priority: TaskPriority; labels: string; checklist: string; position: number; created_by: number; creator_name: string;
  created_at: string; updated_at: string; completed_at: string | null; comments: number;
}
const TASK_SELECT = `
  SELECT t.*, a.name AS assignee_name, cb.name AS creator_name, (SELECT COUNT(*) FROM task_comments tc WHERE tc.task_id = t.id) AS comments
  FROM tasks t LEFT JOIN users a ON a.id = t.assignee_id JOIN users cb ON cb.id = t.created_by`;
const parse = <T,>(json: string, fallback: T): T => { try { return JSON.parse(json) as T; } catch { return fallback; } };
function toTask(r: TaskRow): Task {
  return {
    id: r.id, projectId: r.project_id, columnId: r.column_id, title: r.title, description: r.description,
    assignee: r.assignee_id ? member(r.assignee_id, r.assignee_name ?? '') : null, dueOn: r.due_on, priority: r.priority,
    labels: parse<string[]>(r.labels, []), checklist: parse<ChecklistItem[]>(r.checklist, []), position: r.position, comments: r.comments,
    createdBy: member(r.created_by, r.creator_name), createdAt: r.created_at, updatedAt: r.updated_at, completedAt: r.completed_at,
  };
}
const columnsOf = (db: DB, projectId: number): ProjectColumn[] =>
  (db.prepare('SELECT id, name, position, is_done FROM project_columns WHERE project_id = ? ORDER BY position, id').all(projectId) as { id: number; name: string; position: number; is_done: number }[])
    .map((c) => ({ id: c.id, name: c.name, position: c.position, isDone: !!c.is_done }));

export function getProject(db: DB, viewer: Viewer, id: number): ProjectDetail {
  const p = projectRow(db, viewer, id);
  const tasks = (db.prepare(`${TASK_SELECT} WHERE t.project_id = ? ORDER BY t.position, t.id`).all(id) as TaskRow[]).map(toTask);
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

export interface TaskInput {
  title?: string; description?: string; columnId?: number; assigneeId?: number | null; dueOn?: string | null; priority?: TaskPriority;
  labels?: string[]; checklist?: ChecklistItem[];
  /** Place the task before this task in its column (null = at the end). */
  beforeTaskId?: number | null;
}

function taskRow(db: DB, viewer: Viewer, id: number): TaskRow {
  const t = db.prepare(`${TASK_SELECT} JOIN projects p ON p.id = t.project_id WHERE t.id = ? AND p.is_demo = ?`).get(id, demo(viewer)) as TaskRow | undefined;
  if (!t) throw new HttpError(404, 'Task not found.', 'not_found');
  return t;
}
const cleanLabels = (labels: string[] | undefined) => [...new Set((labels ?? []).map((l) => l.trim().slice(0, 30)).filter(Boolean))].slice(0, 10);
const cleanChecklist = (items: ChecklistItem[] | undefined) => (items ?? []).map((i) => ({ text: String(i.text ?? '').trim().slice(0, 200), done: !!i.done })).filter((i) => i.text).slice(0, 50);
const cleanDue = (d: string | null | undefined) => { if (d == null || d === '') return null; if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(d))) throw new HttpError(400, 'That due date is not valid.', 'invalid'); return d; };

/** A position that sorts the task before `beforeId` in a column, or at its end. */
function positionIn(db: DB, columnId: number, beforeId: number | null | undefined, movingId?: number): number {
  const rows = (db.prepare('SELECT id, position FROM tasks WHERE column_id = ? ORDER BY position, id').all(columnId) as { id: number; position: number }[]).filter((r) => r.id !== movingId);
  const i = beforeId == null ? -1 : rows.findIndex((r) => r.id === beforeId);
  if (i === -1) return (rows[rows.length - 1]?.position ?? 0) + 1;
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
  const now = nowIso();
  const id = Number(
    db.prepare('INSERT INTO tasks (project_id, column_id, title, description, assignee_id, due_on, priority, labels, checklist, position, created_by, created_at, updated_at, completed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(projectId, col.id, title, input.description?.trim() ?? '', input.assigneeId ?? null, cleanDue(input.dueOn), input.priority ?? 'normal', JSON.stringify(cleanLabels(input.labels)), JSON.stringify(cleanChecklist(input.checklist)), positionIn(db, col.id, input.beforeTaskId), viewer.user.id, now, now, col.isDone ? now : null).lastInsertRowid,
  );
  return toTask(taskRow(db, viewer, id));
}

export function updateTask(db: DB, viewer: Viewer, id: number, input: TaskInput): Task {
  const t = taskRow(db, viewer, id);
  const title = input.title?.trim();
  if (input.title !== undefined && !title) throw new HttpError(400, 'Give the task a title.', 'invalid');
  if (input.assigneeId !== undefined) checkMember(db, viewer, input.assigneeId);
  if (input.priority && !PRIORITIES.includes(input.priority)) throw new HttpError(400, 'Unknown priority.', 'invalid');
  const cols = columnsOf(db, t.project_id);
  const target = input.columnId != null ? cols.find((c) => c.id === input.columnId) : cols.find((c) => c.id === t.column_id);
  if (!target) throw new HttpError(400, 'Unknown column.', 'invalid');
  const moved = target.id !== t.column_id || input.beforeTaskId !== undefined;
  const now = nowIso();
  const completed = target.id === t.column_id ? t.completed_at : target.isDone ? (t.completed_at ?? now) : null;
  db.prepare(
    `UPDATE tasks SET title = COALESCE(?, title), description = COALESCE(?, description), column_id = ?, position = ?,
       assignee_id = CASE WHEN ? = 1 THEN ? ELSE assignee_id END, due_on = CASE WHEN ? = 1 THEN ? ELSE due_on END,
       priority = COALESCE(?, priority), labels = COALESCE(?, labels), checklist = COALESCE(?, checklist), completed_at = ?, updated_at = ? WHERE id = ?`,
  ).run(
    title ?? null, input.description?.trim() ?? null, target.id, moved ? positionIn(db, target.id, input.beforeTaskId, id) : t.position,
    input.assigneeId !== undefined ? 1 : 0, input.assigneeId ?? null, input.dueOn !== undefined ? 1 : 0, input.dueOn !== undefined ? cleanDue(input.dueOn) : null,
    input.priority ?? null, input.labels ? JSON.stringify(cleanLabels(input.labels)) : null, input.checklist ? JSON.stringify(cleanChecklist(input.checklist)) : null, completed, now, id,
  );
  return toTask(taskRow(db, viewer, id));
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

/** Tasks assigned to the viewer across every active project, open ones first by due date. */
export function myTasks(db: DB, viewer: Viewer): MyTask[] {
  const rows = db
    .prepare(
      `${TASK_SELECT} JOIN projects p ON p.id = t.project_id JOIN project_columns c ON c.id = t.column_id
       WHERE t.assignee_id = ? AND p.is_demo = ? AND p.archived_at IS NULL AND (c.is_done = 0 OR t.completed_at >= ?)
       ORDER BY c.is_done, t.due_on IS NULL, t.due_on, t.created_at`.replace('SELECT t.*,', 'SELECT t.*, p.name AS project_name, p.color AS project_color, c.name AS column_name, c.is_done AS col_done,'),
    )
    .all(viewer.user.id, demo(viewer), new Date(Date.now() - 14 * 86400000).toISOString()) as (TaskRow & { project_name: string; project_color: string; column_name: string; col_done: number })[];
  return rows.map((r) => ({ ...toTask(r), projectName: r.project_name, projectColor: r.project_color, columnName: r.column_name, done: !!r.col_done }));
}
