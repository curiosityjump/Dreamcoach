import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../auth.ts';
import { HttpError } from '../commands.ts';
import { notForAdminView } from '../access.ts';
import * as t from '../team.ts';

export const teamRouter = Router();
teamRouter.use(requireRole('coach', 'director'));
teamRouter.use(notForAdminView);

const id = (v: unknown) => { const n = Number(v); if (!Number.isInteger(n)) throw new HttpError(404, 'Not found.', 'not_found'); return n; };
const parse = <S extends z.ZodTypeAny>(schema: S, body: unknown): z.output<S> => {
  const r = schema.safeParse(body);
  if (!r.success) throw new HttpError(400, r.error.issues[0]?.message ?? 'Invalid input.', 'invalid');
  return r.data;
};
const project = z.object({ name: z.string().max(120), description: z.string().max(2000), color: z.string().max(20), orgId: z.number().int().nullable(), archived: z.boolean() }).partial();
const task = z.object({
  title: z.string().max(300), description: z.string().max(8000), columnId: z.number().int(), assigneeId: z.number().int().nullable(),
  dueOn: z.string().max(10).nullable(), priority: z.enum(['low', 'normal', 'high', 'urgent']), labels: z.array(z.string().max(60)).max(20),
  checklist: z.array(z.object({ text: z.string().max(300), done: z.boolean() })).max(60), beforeTaskId: z.number().int().nullable(),
}).partial();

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

teamRouter.post('/projects/:id/tasks', (req, res) => res.status(201).json(t.createTask(req.db, req.viewer!, id(req.params.id), parse(task, req.body))));
teamRouter.patch('/tasks/:tid', (req, res) => res.json(t.updateTask(req.db, req.viewer!, id(req.params.tid), parse(task, req.body))));
teamRouter.delete('/tasks/:tid', (req, res) => { t.deleteTask(req.db, req.viewer!, id(req.params.tid)); res.json({ ok: true }); });
teamRouter.get('/tasks/:tid/comments', (req, res) => res.json(t.listComments(req.db, req.viewer!, id(req.params.tid))));
teamRouter.post('/tasks/:tid/comments', (req, res) => res.status(201).json(t.addComment(req.db, req.viewer!, id(req.params.tid), parse(z.object({ body: z.string().max(4000) }), req.body).body)));
teamRouter.delete('/tasks/:tid/comments/:cid', (req, res) => res.json(t.deleteComment(req.db, req.viewer!, id(req.params.tid), id(req.params.cid))));
