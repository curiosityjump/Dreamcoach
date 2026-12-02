import { Router } from 'express';
import { z } from 'zod';
import type { NextFunction, Request, Response } from 'express';
import { requireRole } from '../auth.ts';
import { HttpError } from '../commands.ts';
import { notForAdminView } from '../access.ts';
import * as t from '../team.ts';
import * as think from '../teamThink.ts';
import type { Planner } from '../teamAi.ts';
import { tzOffset } from '../tzOffset.ts';

export const teamRouter = Router();
teamRouter.use(requireRole('coach', 'director'));
teamRouter.use(notForAdminView);
// "Today" (missed deadlines, passed targets, Fresh start) is the person's own day.
teamRouter.use(tzOffset);
/** Think out loud requests are small; 512 KB is plenty (the app's 8 MB limit is for imports). */
const THINK_BODY_MAX = 512 * 1024;
teamRouter.use('/think', (req, _res, next) => {
  const length = Number(req.get('content-length') ?? NaN);
  const size = Number.isFinite(length) ? length : Buffer.byteLength(JSON.stringify(req.body ?? null));
  if (size > THINK_BODY_MAX) throw new HttpError(413, 'That is a lot at once. Try it in two parts.', 'too_large');
  next();
});

const id = (v: unknown) => { const n = Number(v); if (!Number.isInteger(n)) throw new HttpError(404, 'Not found.', 'not_found'); return n; };
const parse = <S extends z.ZodTypeAny>(schema: S, body: unknown): z.output<S> => {
  const r = schema.safeParse(body);
  if (!r.success) throw new HttpError(400, r.error.issues[0]?.message ?? 'Invalid input.', 'invalid');
  return r.data;
};
const project = z.object({ name: z.string().max(120), description: z.string().max(2000), color: z.string().max(20), orgId: z.number().int().nullable(), archived: z.boolean() }).partial();
const day = z.string().max(10).nullable();
const content = {
  title: z.string().max(300), description: z.string().max(8000), assigneeId: z.number().int().nullable(),
  dueOn: day, dueKind: z.enum(['target', 'deadline']), priority: z.enum(['low', 'normal', 'high', 'urgent']),
  columnId: z.number().int(), beforeTaskId: z.number().int().nullable(),
};
/** A new task: checklist steps come as text and tick (the server makes their ids). */
const newTask = z.object({ ...content, labels: z.array(z.string().max(60)).max(20), checklist: z.array(z.object({ text: z.string().max(300), done: z.boolean().optional() })).max(60) }).partial();
/** A change to a task. `labels` and `checklist` are no longer whole-array fields: a page that still sends them is out of date. */
const taskPatch = z.object({ ...content, rev: z.number().int() }).partial();
const STALE = () => new HttpError(400, 'This page is out of date. Reload it to keep editing.', 'stale_client');
const checklistOp = z.discriminatedUnion('op', [
  z.object({ op: z.literal('add'), text: z.string().max(300) }),
  z.object({ op: z.literal('toggle'), itemId: z.string().max(40), done: z.boolean() }),
  z.object({ op: z.literal('rename'), itemId: z.string().max(40), text: z.string().max(300) }),
  z.object({ op: z.literal('remove'), itemId: z.string().max(40) }),
]);
const idea = z.object({ title: z.string().max(300), notes: z.string().max(8000), projectId: z.number().int().nullable() }).partial();
const thinkPlan = z.object({
  text: z.string().trim().min(1, 'Write something first.').max(think.TEXT_MAX, 'That is a lot at once. Try it in two parts.'),
  today: z.string().max(10).optional(),
  history: z.array(z.object({ plan: z.unknown(), feedback: z.string().max(4000) })).max(50).optional(),
});
/** A planner passed in by a test (app.locals.teamPlanner), so API tests never touch the network. */
const injected = (req: Request) => req.app.locals.teamPlanner as Planner | undefined;

teamRouter.get('/members', (req, res) => res.json(t.listMembers(req.db, req.viewer!)));
teamRouter.get('/my-tasks', (req, res) => res.json(t.myTasks(req.db, req.viewer!)));
teamRouter.get('/projects', (req, res) => res.json(t.listProjects(req.db, req.viewer!)));
teamRouter.post('/projects', (req, res) => res.status(201).json(t.createProject(req.db, req.viewer!, parse(project.extend({ columns: z.array(z.string().max(60)).max(12).optional() }), req.body))));
teamRouter.get('/projects/:id', (req, res) => res.json(t.getProject(req.db, req.viewer!, id(req.params.id))));
teamRouter.patch('/projects/:id', (req, res) => res.json(t.updateProject(req.db, req.viewer!, id(req.params.id), parse(project, req.body))));
teamRouter.delete('/projects/:id', (req, res) => { t.deleteProject(req.db, req.viewer!, id(req.params.id)); res.json({ ok: true }); });

teamRouter.post('/projects/:id/columns', (req, res) => res.status(201).json(t.addColumn(req.db, req.viewer!, id(req.params.id), parse(z.object({ name: z.string().max(60) }), req.body).name)));
teamRouter.patch('/projects/:id/columns/:cid', (req, res) => res.json(t.updateColumn(req.db, req.viewer!, id(req.params.id), id(req.params.cid), parse(z.object({ name: z.string().max(60), isDone: z.boolean(), position: z.number().int() }).partial(), req.body))));
teamRouter.delete('/projects/:id/columns/:cid', (req, res) => res.json(t.deleteColumn(req.db, req.viewer!, id(req.params.id), id(req.params.cid))));

teamRouter.post('/projects/:id/tasks', (req, res) => res.status(201).json(t.createTask(req.db, req.viewer!, id(req.params.id), parse(newTask, req.body))));
teamRouter.post('/tasks/dates', (req, res) => {
  const items = req.body?.items;
  if (Array.isArray(items) && items.some((i: unknown) => i && typeof i === 'object' && !('rev' in i))) throw STALE();
  res.json(t.setDates(req.db, req.viewer!, parse(z.object({ items: z.array(z.object({ id: z.number().int(), rev: z.number().int(), dueOn: day })).min(1).max(50) }), req.body).items));
});
teamRouter.patch('/tasks/:tid', (req, res) => {
  if (req.body && typeof req.body === 'object' && ('labels' in req.body || 'checklist' in req.body)) throw STALE();
  res.json(t.updateTask(req.db, req.viewer!, id(req.params.tid), parse(taskPatch, req.body)));
});
teamRouter.post('/tasks/:tid/checklist', (req, res) => res.json(t.checklistOp(req.db, req.viewer!, id(req.params.tid), parse(checklistOp, req.body))));
teamRouter.post('/tasks/:tid/labels', (req, res) => res.json(t.labelOp(req.db, req.viewer!, id(req.params.tid), parse(z.object({ op: z.enum(['add', 'remove']), label: z.string().max(60) }), req.body))));
teamRouter.put('/projects/:id/columns/:cid/order', (req, res) => res.json(t.orderColumn(req.db, req.viewer!, id(req.params.id), id(req.params.cid), parse(z.object({ taskIds: z.array(z.number().int()).min(1).max(50) }), req.body).taskIds)));
teamRouter.delete('/tasks/:tid', (req, res) => { t.deleteTask(req.db, req.viewer!, id(req.params.tid)); res.json({ ok: true }); });
teamRouter.get('/tasks/:tid/comments', (req, res) => res.json(t.listComments(req.db, req.viewer!, id(req.params.tid))));
teamRouter.post('/tasks/:tid/comments', (req, res) => res.status(201).json(t.addComment(req.db, req.viewer!, id(req.params.tid), parse(z.object({ body: z.string().max(4000) }), req.body).body)));
teamRouter.delete('/tasks/:tid/comments/:cid', (req, res) => res.json(t.deleteComment(req.db, req.viewer!, id(req.params.tid), id(req.params.cid))));

/* Ideas for later */
teamRouter.get('/ideas', (req, res) => res.json(t.listIdeas(req.db, req.viewer!)));
teamRouter.post('/ideas', (req, res) => res.status(201).json(t.createIdea(req.db, req.viewer!, parse(idea, req.body))));
teamRouter.patch('/ideas/:iid', (req, res) => res.json(t.updateIdea(req.db, req.viewer!, id(req.params.iid), parse(idea.extend({ rev: z.number().int().optional() }), req.body))));
teamRouter.delete('/ideas/:iid', (req, res) => { t.deleteIdea(req.db, req.viewer!, id(req.params.iid)); res.json({ ok: true }); });
teamRouter.post('/ideas/:iid/move', (req, res) => res.json({ task: t.moveIdea(req.db, req.viewer!, id(req.params.iid), parse(z.object({ projectId: z.number().int(), columnId: z.number().int().optional() }), req.body)) }));

/* Top 3: everyone can see everyone's; each person changes only their own. */
teamRouter.get('/priorities', (req, res) => res.json(t.getPriorities(req.db, req.viewer!)));
teamRouter.put('/priorities/mine', (req, res) => res.json(t.setMyPriorities(req.db, req.viewer!, parse(z.object({ taskIds: z.array(z.number().int()).max(3, 'A top 3 holds up to three tasks.') }), req.body).taskIds)));

/* Think out loud */
teamRouter.get('/think/status', (req, res) => res.json(think.thinkStatus(req.db, req.viewer!, !!injected(req))));
teamRouter.post('/think/plan', async (req, res) => {
  const body = parse(thinkPlan, req.body);
  res.json(await think.planFromText(req.db, req.viewer!, { text: body.text, today: body.today, history: think.cleanHistory(body.history) }, injected(req)));
});
teamRouter.post('/think/apply', (req, res) => res.json(think.applyPlan(req.db, req.viewer!, parse(z.object({ items: z.array(think.applyItem).min(1).max(think.ITEMS_MAX) }), req.body).items)));
teamRouter.get('/think/alerts', requireRole('director'), (req, res) => res.json(think.listAlerts(req.db, req.viewer!)));
teamRouter.post('/think/resume', requireRole('director'), (req, res) => { think.resume(req.db, req.viewer!, parse(z.object({ userId: z.number().int() }), req.body).userId); res.json({ ok: true }); });

// A conflict carries the current task or idea back with it, so the browser can merge instead of guessing.
teamRouter.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (err instanceof t.TeamConflict) { res.status(err.status).json({ error: err.message, code: err.code, ...err.extra }); return; }
  next(err);
});
