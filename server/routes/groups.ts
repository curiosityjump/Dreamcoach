import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../auth.ts';
import { HttpError } from '../commands.ts';
import { notForAdminView } from '../access.ts';
import * as g from '../groups.ts';

export const groupsRouter = Router();
groupsRouter.use(requireAuth);
groupsRouter.use(notForAdminView);

const id = (v: unknown) => { const n = Number(v); if (!Number.isInteger(n)) throw new HttpError(404, 'Not found.', 'not_found'); return n; };
const parse = <S extends z.ZodTypeAny>(schema: S, body: unknown): z.output<S> => {
  const r = schema.safeParse(body ?? {});
  if (!r.success) throw new HttpError(400, r.error.issues[0]?.message ?? 'Invalid input.', 'invalid');
  return r.data;
};
const step = z.object({ id: z.string().max(40), type: z.enum(['checkin', 'content', 'wrapup']), title: z.string().max(200), body: z.string().max(4000) });
const group = z.object({
  name: z.string().max(120), kind: z.enum(['accelerator', 'circle']), description: z.string().max(2000), orgId: z.number().int().nullable(),
  facilitatorUserId: z.number().int(), accepting: z.boolean(), archived: z.boolean(), flow: z.array(step).max(20),
}).partial();

groupsRouter.get('/', (req, res) => res.json(g.listGroups(req.db, req.viewer!)));
groupsRouter.post('/', (req, res) => res.status(201).json(g.createGroup(req.db, req.viewer!, parse(group, req.body))));
// Sessions (declared before /:id so "sessions" is never read as a group id).
groupsRouter.get('/sessions/:sid', (req, res) => res.json(g.getSession(req.db, req.viewer!, id(req.params.sid))));
groupsRouter.patch('/sessions/:sid', (req, res) => res.json(g.updateSession(req.db, req.viewer!, id(req.params.sid), parse(z.object({ title: z.string().max(120), currentStep: z.number().int(), flow: z.array(step).max(20), status: z.enum(['ended', 'live']) }).partial(), req.body))));
groupsRouter.post('/sessions/:sid/join', (req, res) => res.json(g.requestJoin(req.db, req.viewer!, id(req.params.sid))));
groupsRouter.patch('/sessions/:sid/attendees/:uid', (req, res) => res.json(g.decideAttendee(req.db, req.viewer!, id(req.params.sid), id(req.params.uid), parse(z.object({ status: z.enum(['approved', 'declined']) }), req.body).status)));
groupsRouter.post('/sessions/:sid/checked-in', (req, res) => res.json(g.markCheckedIn(req.db, req.viewer!, id(req.params.sid))));
groupsRouter.post('/sessions/:sid/rating', (req, res) => { const b = parse(z.object({ value: z.number(), comment: z.string().max(1000).optional() }), req.body); res.json(g.rateSession(req.db, req.viewer!, id(req.params.sid), b.value, b.comment ?? '')); });

groupsRouter.get('/:id', (req, res) => res.json(g.getGroup(req.db, req.viewer!, id(req.params.id))));
groupsRouter.patch('/:id', (req, res) => res.json(g.updateGroup(req.db, req.viewer!, id(req.params.id), parse(group, req.body))));
groupsRouter.post('/:id/apply', (req, res) => res.json(g.applyToGroup(req.db, req.viewer!, id(req.params.id), parse(z.object({ note: z.string().max(1000).optional() }), req.body).note ?? '')));
groupsRouter.post('/:id/leave', (req, res) => res.json(g.leaveGroup(req.db, req.viewer!, id(req.params.id))));
groupsRouter.get('/:id/candidates', (req, res) => res.json(g.candidates(req.db, req.viewer!, id(req.params.id))));
groupsRouter.post('/:id/members', (req, res) => res.json(g.addMember(req.db, req.viewer!, id(req.params.id), parse(z.object({ userId: z.number().int() }), req.body).userId)));
groupsRouter.patch('/:id/members/:uid', (req, res) => res.json(g.decideMember(req.db, req.viewer!, id(req.params.id), id(req.params.uid), parse(z.object({ status: z.enum(['member', 'declined', 'removed']) }), req.body).status)));
groupsRouter.post('/:id/sessions', (req, res) => res.status(201).json(g.startSession(req.db, req.viewer!, id(req.params.id), parse(z.object({ title: z.string().max(120).optional() }), req.body).title)));
