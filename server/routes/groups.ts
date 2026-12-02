import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../auth.ts';
import { HttpError } from '../commands.ts';
import { notForAdminView } from '../access.ts';
import * as g from '../groups.ts';
import * as plans from '../groupPlans.ts';

export const groupsRouter = Router();
groupsRouter.use(requireAuth);
groupsRouter.use(notForAdminView);

const id = (v: unknown) => { const n = Number(v); if (!Number.isInteger(n)) throw new HttpError(404, 'Not found.', 'not_found'); return n; };
const parse = <S extends z.ZodTypeAny>(schema: S, body: unknown): z.output<S> => {
  const r = schema.safeParse(body ?? {});
  if (!r.success) throw new HttpError(400, r.error.issues[0]?.message ?? 'Invalid input.', 'invalid');
  return r.data;
};
// Shape and outer limits only; cleanBlocks (server/groupPlans.ts) applies the rules and words the messages.
const pollIn = z.object({
  kind: z.enum(['single', 'multi', 'scale', 'text']), options: z.array(z.object({ id: z.string().max(40).optional(), label: z.string().max(200) })).max(20).optional(),
  lowLabel: z.string().max(100).optional(), highLabel: z.string().max(100).optional(), showResults: z.enum(['live', 'after', 'never']).optional(), anonymous: z.boolean().optional(),
});
const block = z.object({
  id: z.string().max(40).optional(), type: z.enum(['checkin', 'content', 'poll', 'wrapup']), title: z.string().max(300), body: z.string().max(4000).optional(), startsLocked: z.boolean().optional(),
  prompts: z.array(z.string().max(400)).max(20).optional(), link: z.object({ url: z.string().max(1000), label: z.string().max(200).optional() }).nullable().optional(), poll: pollIn.nullable().optional(),
});
const blocks = z.array(block).max(40);
const planBody = z.object({ name: z.string().max(200), description: z.string().max(1000), blocks, copyOf: z.number().int(), starter: z.string().max(60) }).partial();
const answer = z.object({ value: z.union([z.string().max(2000), z.number(), z.array(z.string().max(40)).max(20)]) });
const group = z.object({
  name: z.string().max(120), kind: z.enum(['accelerator', 'circle']), description: z.string().max(2000), orgId: z.number().int().nullable(),
  facilitatorUserId: z.number().int(), accepting: z.boolean(), archived: z.boolean(), flow: blocks,
}).partial();

groupsRouter.get('/', (req, res) => res.json(g.listGroups(req.db, req.viewer!)));
groupsRouter.post('/', (req, res) => res.status(201).json(g.createGroup(req.db, req.viewer!, parse(group, req.body))));
// Session plans and sessions (declared before /:id so "plans" and "sessions" are never read as a group id).
groupsRouter.get('/plans', (req, res) => res.json(plans.listPlans(req.db, req.viewer!)));
groupsRouter.post('/plans', (req, res) => res.status(201).json(plans.createPlan(req.db, req.viewer!, parse(planBody, req.body))));
groupsRouter.get('/plans/:pid', (req, res) => res.json(plans.getPlan(req.db, req.viewer!, id(req.params.pid))));
groupsRouter.patch('/plans/:pid', (req, res) => res.json(plans.updatePlan(req.db, req.viewer!, id(req.params.pid), parse(planBody.pick({ name: true, description: true, blocks: true }), req.body))));
groupsRouter.delete('/plans/:pid', (req, res) => res.json(plans.deletePlan(req.db, req.viewer!, id(req.params.pid))));

// A live room asks every two seconds. ?since=<version> answers with a few bytes when nothing this viewer can see has changed.
groupsRouter.get('/sessions/:sid', (req, res) => {
  const room = g.getSession(req.db, req.viewer!, id(req.params.sid));
  res.json(typeof req.query.since === 'string' && req.query.since === room.version ? { unchanged: true, version: room.version } : room);
});
groupsRouter.patch('/sessions/:sid', (req, res) => res.json(g.updateSession(req.db, req.viewer!, id(req.params.sid), parse(z.object({ title: z.string().max(120), currentBlockId: z.string().max(40), currentStep: z.number().int(), flow: blocks, flowRev: z.string().max(40), deleteAnswers: z.boolean(), status: z.enum(['ended', 'live']) }).partial(), req.body))));
groupsRouter.post('/sessions/:sid/join', (req, res) => res.json(g.requestJoin(req.db, req.viewer!, id(req.params.sid))));
groupsRouter.patch('/sessions/:sid/attendees/:uid', (req, res) => res.json(g.decideAttendee(req.db, req.viewer!, id(req.params.sid), id(req.params.uid), parse(z.object({ status: z.enum(['approved', 'declined']) }), req.body).status)));
groupsRouter.post('/sessions/:sid/checked-in', (req, res) => res.json(g.markCheckedIn(req.db, req.viewer!, id(req.params.sid))));
groupsRouter.post('/sessions/:sid/rating', (req, res) => { const b = parse(z.object({ value: z.number(), comment: z.string().max(1000).optional() }), req.body); res.json(g.rateSession(req.db, req.viewer!, id(req.params.sid), b.value, b.comment ?? '')); });
groupsRouter.post('/sessions/:sid/position', (req, res) => res.json(g.setPosition(req.db, req.viewer!, id(req.params.sid), parse(z.object({ blockId: z.string().max(40).nullable() }), req.body).blockId)));
groupsRouter.post('/sessions/:sid/bring', (req, res) => res.json(g.bringToGroup(req.db, req.viewer!, id(req.params.sid), parse(z.object({ userId: z.number().int().optional() }), req.body).userId)));
groupsRouter.post('/sessions/:sid/blocks/:bid/lock', (req, res) => res.json(g.lockBlock(req.db, req.viewer!, id(req.params.sid), req.params.bid, parse(z.object({ locked: z.boolean() }), req.body).locked)));
groupsRouter.post('/sessions/:sid/blocks/:bid/poll', (req, res) => res.json(g.pollAction(req.db, req.viewer!, id(req.params.sid), req.params.bid, parse(z.object({ action: z.enum(['open', 'close', 'reset', 'hide']) }), req.body).action)));
groupsRouter.put('/sessions/:sid/blocks/:bid/answer', (req, res) => res.json(g.answerPoll(req.db, req.viewer!, id(req.params.sid), req.params.bid, parse(answer, req.body).value)));
groupsRouter.delete('/sessions/:sid/blocks/:bid/answer', (req, res) => res.json(g.clearAnswer(req.db, req.viewer!, id(req.params.sid), req.params.bid)));
groupsRouter.post('/sessions/:sid/quick-poll', (req, res) => res.json(g.quickPoll(req.db, req.viewer!, id(req.params.sid), parse(z.object({ title: z.string().max(300), body: z.string().max(4000).optional(), poll: pollIn }), req.body))));
groupsRouter.post('/sessions/:sid/save-plan', (req, res) => res.json(g.savePlan(req.db, req.viewer!, id(req.params.sid), parse(z.object({ target: z.enum(['new', 'source', 'group']), name: z.string().max(200).optional() }), req.body))));

groupsRouter.get('/:id', (req, res) => res.json(g.getGroup(req.db, req.viewer!, id(req.params.id))));
groupsRouter.patch('/:id', (req, res) => res.json(g.updateGroup(req.db, req.viewer!, id(req.params.id), parse(group, req.body))));
groupsRouter.post('/:id/apply', (req, res) => res.json(g.applyToGroup(req.db, req.viewer!, id(req.params.id), parse(z.object({ note: z.string().max(1000).optional() }), req.body).note ?? '')));
groupsRouter.post('/:id/leave', (req, res) => res.json(g.leaveGroup(req.db, req.viewer!, id(req.params.id))));
groupsRouter.get('/:id/candidates', (req, res) => res.json(g.candidates(req.db, req.viewer!, id(req.params.id))));
groupsRouter.post('/:id/members', (req, res) => res.json(g.addMember(req.db, req.viewer!, id(req.params.id), parse(z.object({ userId: z.number().int() }), req.body).userId)));
groupsRouter.patch('/:id/members/:uid', (req, res) => res.json(g.decideMember(req.db, req.viewer!, id(req.params.id), id(req.params.uid), parse(z.object({ status: z.enum(['member', 'declined', 'removed']) }), req.body).status)));
groupsRouter.post('/:id/sessions', (req, res) => res.status(201).json(g.startSession(req.db, req.viewer!, id(req.params.id), parse(z.object({ title: z.string().max(120).optional(), planId: z.number().int().optional(), starter: z.string().max(60).optional() }), req.body))));
