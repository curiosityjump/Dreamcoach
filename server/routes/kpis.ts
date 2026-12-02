import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../auth.ts';
import { HttpError } from '../commands.ts';
import { notForAdminView } from '../access.ts';
import * as k from '../kpis.ts';

export const kpisRouter = Router();
kpisRouter.use(requireRole('coach', 'director'));
kpisRouter.use(notForAdminView);
// The browser says how far it is from UTC, so "this week" and a back-dated day mean the person's own days.
kpisRouter.use((req, _res, next) => {
  const raw = req.get('x-dc-tz-offset');
  const n = raw != null && /^-?\d{1,3}$/.test(raw) ? Number(raw) : NaN;
  if (req.viewer && n >= -840 && n <= 840) req.viewer.tzOffsetMin = n;
  next();
});

const id = (v: unknown) => { const n = Number(v); if (!Number.isInteger(n)) throw new HttpError(404, 'Not found.', 'not_found'); return n; };
const parse = <S extends z.ZodTypeAny>(schema: S, body: unknown): z.output<S> => {
  const r = schema.safeParse(body ?? {});
  if (!r.success) throw new HttpError(400, r.error.issues[0]?.message ?? 'Invalid input.', 'invalid');
  return r.data;
};
/** ?userId= on list routes: absent means "mine". */
const userId = (q: unknown) => (q === undefined || q === '' ? null : id(q));
const number = z.number({ message: 'Enter a number.' }).finite();
const kpi = z.object({
  userId: z.number().int(), name: z.string().max(200), description: z.string().max(4000), unit: z.string().max(80), direction: z.enum(['up', 'down']),
  target: number.nullable(), cadence: z.enum(['weekly', 'monthly', 'quarterly']), role: z.enum(['coach', 'director']), archived: z.boolean(),
}).partial();
const entry = z.object({ value: number, note: z.string().max(2000), occurredAt: z.string().max(40) }).partial();
const review = z.object({
  notes: z.string().max(16000), privateNotes: z.string().max(16000), status: z.enum(['live', 'completed']),
  commitments: z.array(z.object({ id: z.string().max(40).optional(), text: z.string().max(600).optional(), done: z.boolean().optional() })).max(60),
  items: z.array(z.object({ kpiId: z.number().int(), comment: z.string().max(4000) })).max(200),
}).partial();

kpisRouter.get('/', (req, res) => res.json(k.listKpis(req.db, req.viewer!, userId(req.query.userId))));
kpisRouter.post('/', (req, res) => res.status(201).json(k.createKpi(req.db, req.viewer!, parse(kpi.omit({ archived: true }), req.body))));
// Static paths are declared before /:id so "team", "reviews" and "entries" are never read as a KPI id.
kpisRouter.get('/team', (req, res) => res.json(k.teamOverview(req.db, req.viewer!)));
kpisRouter.patch('/entries/:eid', (req, res) => res.json(k.updateEntry(req.db, req.viewer!, id(req.params.eid), parse(entry, req.body))));
kpisRouter.delete('/entries/:eid', (req, res) => res.json(k.deleteEntry(req.db, req.viewer!, id(req.params.eid))));

kpisRouter.get('/reviews', (req, res) => res.json(k.listReviews(req.db, req.viewer!, userId(req.query.userId), req.query.all === '1')));
kpisRouter.post('/reviews', (req, res) => res.status(201).json(k.startReview(req.db, req.viewer!, parse(z.object({ subjectUserId: z.number().int() }), req.body).subjectUserId)));
kpisRouter.get('/reviews/:rid', (req, res) => res.json(k.getReview(req.db, req.viewer!, id(req.params.rid))));
kpisRouter.patch('/reviews/:rid', (req, res) => res.json(k.updateReview(req.db, req.viewer!, id(req.params.rid), parse(review, req.body))));
kpisRouter.delete('/reviews/:rid', (req, res) => res.json(k.deleteReview(req.db, req.viewer!, id(req.params.rid))));
kpisRouter.post('/reviews/:rid/entries', (req, res) => res.json(k.recordReviewEntry(req.db, req.viewer!, id(req.params.rid), parse(z.object({ kpiId: z.number().int(), value: number, note: z.string().max(2000).optional() }), req.body))));

kpisRouter.get('/:id', (req, res) => res.json(k.getKpi(req.db, req.viewer!, id(req.params.id))));
kpisRouter.patch('/:id', (req, res) => res.json(k.updateKpi(req.db, req.viewer!, id(req.params.id), parse(kpi.omit({ userId: true }), req.body))));
kpisRouter.post('/:id/entries', (req, res) => res.status(201).json(k.addEntry(req.db, req.viewer!, id(req.params.id), parse(entry, req.body))));
