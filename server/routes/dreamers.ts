import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../auth.ts';
import { tzOffset } from '../tzOffset.ts';
import { resolveScope } from '../privacy.ts';
import * as q from '../queries.ts';
import * as cmd from '../commands.ts';
import { isRatingCategory, isCareCategory, RATING_CATEGORIES, CARE_CATEGORIES } from '../../shared/care.ts';
import { DREAM_AREAS, DREAM_HORIZONS, isTargetMonth } from '../../shared/dreams.ts';
import type { DreamerOverview } from '../../shared/types.ts';
import { scoreError, type ScoreKind } from '../../shared/score.ts';

export const dreamersRouter = Router();
dreamersRouter.use(requireAuth, tzOffset);

const ratingCategory = z.enum(RATING_CATEGORIES);
const idParam = z.coerce.number().int().positive();
/** Ratings 0 to 10 and progress 0 to 100%, with at most one decimal (owner decision #174). */
const score = (kind: ScoreKind) => z.number().refine((n) => scoreError(n, kind) == null, (n) => ({ message: scoreError(n, kind) ?? '' }));
const ratingValue = score('rating');
const progressValue = score('progress');

function bad(res: import('express').Response, err: z.ZodError) {
  return res.status(400).json({ error: err.issues[0]?.message ?? 'Invalid input.', code: 'invalid', details: err.flatten() });
}

/* ---------- Overview & snapshot ---------- */

dreamersRouter.get('/:id/overview', (req, res) => {
  const scope = resolveScope(req, res, req.params.id as string);
  if (!scope) return;
  const dreamer = q.getDreamerProfile(req.db, scope.dreamerId)!;
  const out: DreamerOverview = {
    dreamer,
    snapshot: q.getSnapshot(req.db, scope),
    recentActivity: q.getTimeline(req.db, scope, { limit: 12 }),
  };
  res.json(out);
});

dreamersRouter.get('/:id/timeline', (req, res) => {
  const scope = resolveScope(req, res, req.params.id as string);
  if (!scope) return;
  const from = typeof req.query.from === 'string' ? req.query.from : undefined;
  const to = typeof req.query.to === 'string' ? req.query.to : undefined;
  const limit = req.query.limit ? Number(req.query.limit) : undefined;
  res.json(q.getTimeline(req.db, scope, { from, to, limit }));
});

/* ---------- Dreams ---------- */

const say = (message: string) => ({ errorMap: () => ({ message }) });
const dreamFields = {
  title: z.string({ required_error: 'A dream needs a title.', invalid_type_error: 'A dream needs a title.' }).max(200, 'Keep the title under 200 characters.'),
  description: z.string().max(4000, 'Keep this under 4,000 characters.'),
  targetMonth: z.string().refine(isTargetMonth, 'Choose a month like 2027-06.').nullable(),
  horizon: z.enum(DREAM_HORIZONS, say('Choose one of the timeframes.')).nullable(),
  lifeArea: z.enum(DREAM_AREAS, say('Choose one of the life areas.')).nullable(),
  isFocus: z.boolean(),
  isPrivate: z.boolean(),
};
const dreamInputSchema = z.object(dreamFields).partial().required({ title: true });
const dreamPatchSchema = z.object({ ...dreamFields, status: z.enum(['active', 'on_hold', 'let_go'], say('Choose active, on hold or let go.')), restoreShared: z.boolean() }).partial();

dreamersRouter.get('/:id/dreams', (req, res) => {
  const scope = resolveScope(req, res, req.params.id as string);
  if (!scope) return;
  res.json(q.listDreams(req.db, scope));
});

dreamersRouter.get('/:id/dreams/:dreamId/history', (req, res) => {
  const scope = resolveScope(req, res, req.params.id as string);
  if (!scope) return;
  const dreamId = idParam.safeParse(req.params.dreamId);
  if (!dreamId.success) return res.status(404).json({ error: 'Dream not found.', code: 'not_found' });
  const h = q.getDreamHistory(req.db, scope, dreamId.data);
  if (!h) return res.status(404).json({ error: 'Dream not found.', code: 'not_found' });
  res.json(h);
});

dreamersRouter.patch('/:id/dreams/:dreamId', (req, res) => {
  const scope = resolveScope(req, res, req.params.id as string);
  if (!scope) return;
  const body = dreamPatchSchema.safeParse(req.body ?? {});
  if (!body.success) return bad(res, body.error);
  res.json(cmd.updateDream(req.db, scope, Number(req.params.dreamId), body.data));
});

dreamersRouter.post('/:id/dreams', (req, res) => {
  const scope = resolveScope(req, res, req.params.id as string);
  if (!scope) return;
  const body = dreamInputSchema.safeParse(req.body ?? {});
  if (!body.success) return bad(res, body.error);
  res.status(201).json(cmd.createDream(req.db, scope, body.data));
});

dreamersRouter.delete('/:id/dreams/:dreamId', (req, res) => {
  const scope = resolveScope(req, res, req.params.id as string);
  if (!scope) return;
  cmd.deleteDream(req.db, scope, Number(req.params.dreamId));
  res.json({ ok: true });
});

/* ---------- Ratings & CARE history ---------- */

dreamersRouter.get('/:id/ratings', (req, res) => {
  const scope = resolveScope(req, res, req.params.id as string);
  if (!scope) return;
  const category = isRatingCategory(req.query.category) ? req.query.category : undefined;
  const from = typeof req.query.from === 'string' ? req.query.from : undefined;
  const to = typeof req.query.to === 'string' ? req.query.to : undefined;
  res.json(q.listRatings(req.db, scope, { category, from, to }));
});

dreamersRouter.get('/:id/care/:category', (req, res) => {
  const scope = resolveScope(req, res, req.params.id as string);
  if (!scope) return;
  const cat = req.params.category;
  if (!isRatingCategory(cat)) return res.status(404).json({ error: 'Unknown category.', code: 'not_found' });
  res.json(q.getCategoryHistory(req.db, scope, cat));
});

dreamersRouter.get('/:id/progress', (req, res) => {
  const scope = resolveScope(req, res, req.params.id as string);
  if (!scope) return;
  const dreamId = req.query.dreamId ? Number(req.query.dreamId) : undefined;
  res.json(q.listProgress(req.db, scope, { dreamId }));
});

/* ---------- Self check-ins ---------- */

const checkInSchema = z.object({
  occurredAt: z.string().datetime().optional(),
  ratings: z
    .array(z.object({ category: ratingCategory, value: ratingValue, isPrivate: z.boolean().optional(), note: z.string().max(4000).optional(), notePrivate: z.boolean().optional() }))
    .max(RATING_CATEGORIES.length)
    .optional(),
  progress: z
    .array(z.object({ dreamId: z.number().int(), value: progressValue, isPrivate: z.boolean().optional(), note: z.string().max(4000).optional(), notePrivate: z.boolean().optional() }))
    .max(50)
    .optional(),
  reflection: z.object({ body: z.string().max(8000), isPrivate: z.boolean().optional() }).nullable().optional(),
});

dreamersRouter.get('/:id/check-ins', (req, res) => {
  const scope = resolveScope(req, res, req.params.id as string);
  if (!scope) return;
  res.json(q.listCheckIns(req.db, scope));
});

dreamersRouter.post('/:id/check-ins', (req, res) => {
  const scope = resolveScope(req, res, req.params.id as string);
  if (!scope) return;
  const body = checkInSchema.safeParse(req.body);
  if (!body.success) return bad(res, body.error);
  res.status(201).json(cmd.createCheckIn(req.db, scope, body.data));
});

/* ---------- Journal ---------- */

dreamersRouter.get('/:id/journal', (req, res) => {
  const scope = resolveScope(req, res, req.params.id as string);
  if (!scope) return;
  const category = isRatingCategory(req.query.category) ? req.query.category : undefined;
  const dreamId = req.query.dreamId ? Number(req.query.dreamId) : undefined;
  const from = typeof req.query.from === 'string' ? req.query.from : undefined;
  const to = typeof req.query.to === 'string' ? req.query.to : undefined;
  const standaloneOnly = req.query.standalone === '1';
  res.json(q.listJournal(req.db, scope, { category, dreamId, from, to, standaloneOnly }));
});

dreamersRouter.post('/:id/journal', (req, res) => {
  const scope = resolveScope(req, res, req.params.id as string);
  if (!scope) return;
  const body = z
    .object({
      body: z.string().max(8000),
      isPrivate: z.boolean().optional(),
      dreamId: z.number().int().nullable().optional(),
      category: ratingCategory.nullable().optional(),
      occurredAt: z.string().datetime().optional(),
      sessionId: z.number().int().nullable().optional(),
      kind: z.enum(['note', 'milestone']).optional(),
    })
    .safeParse(req.body);
  if (!body.success) return bad(res, body.error);
  res.status(201).json(cmd.createJournal(req.db, scope, body.data));
});

/* ---------- Intention items and their updates (DECISIONS #177, #179; the paths keep their old name) ---------- */

/** An intention item's timeline: its words are checked by `timelineProblem` (commands.ts), so a wrong value gets a plain reason. */
const actionTimeline = z
  .object({ kind: z.string().max(20), date: z.string().max(20), time: z.string().max(20).nullable().optional() })
  .nullable()
  .optional();
const itemTitle = z
  .string({ required_error: 'Give the intention item a few words.', invalid_type_error: 'Give the intention item a few words.' })
  .max(300, 'Keep an intention item under 300 characters.');
const updateBody = z
  .string({ required_error: 'Write a few words for the update.', invalid_type_error: 'Write a few words for the update.' })
  .max(2000, 'Keep an update under 2,000 characters.');
const itemStatus = z.enum(['active', 'completed', 'archived']);
/** The day an update happened, in the person's own days (owner decision #185); the range is checked in commands. */
const updateDay = z.string({ invalid_type_error: 'Choose a day for the update, like 2026-12-12.' }).regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a day for the update, like 2026-12-12.');

dreamersRouter.get('/:id/actions', (req, res) => {
  const scope = resolveScope(req, res, req.params.id as string);
  if (!scope) return;
  const status = req.query.status;
  const s = status === 'active' || status === 'completed' || status === 'archived' ? status : 'all';
  const dreamId = req.query.dreamId ? Number(req.query.dreamId) : undefined;
  const category = isRatingCategory(req.query.category) ? req.query.category : undefined;
  res.json(q.listActions(req.db, scope, s, { dreamId: Number.isInteger(dreamId) ? dreamId : undefined, category }));
});

dreamersRouter.post('/:id/actions', (req, res) => {
  const scope = resolveScope(req, res, req.params.id as string);
  if (!scope) return;
  const body = z
    .object({
      title: itemTitle,
      details: z.string().max(4000).optional(),
      dreamId: z.number().int().nullable().optional(),
      category: ratingCategory.nullable().optional(),
      isPrivate: z.boolean().optional(),
      sessionId: z.number().int().nullable().optional(),
      timeline: actionTimeline,
      status: itemStatus.optional(),
    })
    .safeParse(req.body ?? {});
  if (!body.success) return bad(res, body.error);
  res.status(201).json(cmd.createAction(req.db, scope, body.data));
});

dreamersRouter.post('/:id/actions/:aid/updates', (req, res) => {
  const scope = resolveScope(req, res, req.params.id as string);
  if (!scope) return;
  const body = z.object({ body: updateBody, sessionId: z.number().int().nullable().optional(), occurredOn: updateDay.optional() }).safeParse(req.body ?? {});
  if (!body.success) return bad(res, body.error);
  res.status(201).json(cmd.createActionUpdate(req.db, scope, Number(req.params.aid), body.data));
});

dreamersRouter.patch('/:id/action-updates/:uid', (req, res) => {
  const scope = resolveScope(req, res, req.params.id as string);
  if (!scope) return;
  const body = z.object({ body: updateBody.optional(), occurredOn: updateDay.optional() }).safeParse(req.body ?? {});
  if (!body.success) return bad(res, body.error);
  res.json(cmd.updateActionUpdate(req.db, scope, Number(req.params.uid), body.data));
});

dreamersRouter.delete('/:id/action-updates/:uid', (req, res) => {
  const scope = resolveScope(req, res, req.params.id as string);
  if (!scope) return;
  cmd.deleteActionUpdate(req.db, scope, Number(req.params.uid));
  res.json({ ok: true });
});

/* ---------- Coaching sessions ---------- */

dreamersRouter.get('/:id/sessions', (req, res) => {
  const scope = resolveScope(req, res, req.params.id as string);
  if (!scope) return;
  res.json(q.listSessions(req.db, scope));
});

dreamersRouter.get('/:id/grid', (req, res) => {
  const scope = resolveScope(req, res, req.params.id as string);
  if (!scope) return;
  res.json(q.getGrid(req.db, scope));
});

dreamersRouter.post('/:id/sessions', (req, res) => {
  const scope = resolveScope(req, res, req.params.id as string);
  if (!scope) return;
  // `slot` picks a blank worksheet column; with `status: 'completed'` the session is one held but not logged at the
  // time, recorded straight into that column (owner decision #187). Otherwise the open session, or a new one.
  const body = z
    .object({ occurredAt: z.string().datetime().optional(), slot: z.number().int().min(1).optional(), status: z.enum(['in_progress', 'completed']).optional() })
    .refine((b) => b.status !== 'completed' || b.slot != null, { message: 'A completed session needs its column (slot).', path: ['slot'] })
    .safeParse(req.body ?? {});
  if (!body.success) return bad(res, body.error);
  const { occurredAt, slot, status } = body.data;
  res.status(201).json(status === 'completed' ? cmd.recordSessionInSlot(req.db, scope, slot!, occurredAt) : cmd.startSession(req.db, scope, occurredAt, slot));
});

dreamersRouter.get('/:id/sessions/:sid', (req, res) => {
  const scope = resolveScope(req, res, req.params.id as string);
  if (!scope) return;
  const s = q.getSession(req.db, scope, Number(req.params.sid));
  if (!s) return res.status(404).json({ error: 'Session not found.', code: 'not_found' });
  res.json(s);
});

// `notes` is still accepted, for old clients and the sessions import: the workspace no longer writes it (#177).
dreamersRouter.patch('/:id/sessions/:sid', (req, res) => {
  const scope = resolveScope(req, res, req.params.id as string);
  if (!scope) return;
  const body = z
    .object({ notes: z.string().max(20000).optional(), focus: z.string().max(2000).optional(), occurredAt: z.string().datetime().optional(), status: z.enum(['in_progress', 'completed']).optional(), actionsReviewed: z.boolean().optional(), slot: z.number().int().min(1).optional() })
    .safeParse(req.body);
  if (!body.success) return bad(res, body.error);
  res.json(cmd.updateSession(req.db, scope, Number(req.params.sid), body.data));
});

dreamersRouter.delete('/:id/sessions/:sid', (req, res) => {
  const scope = resolveScope(req, res, req.params.id as string);
  if (!scope) return;
  cmd.deleteSession(req.db, scope, Number(req.params.sid));
  res.json({ ok: true });
});

dreamersRouter.put('/:id/sessions/:sid/ratings', (req, res) => {
  const scope = resolveScope(req, res, req.params.id as string);
  if (!scope) return;
  const body = z.object({ category: ratingCategory, value: ratingValue.nullable() }).safeParse(req.body);
  if (!body.success) return bad(res, body.error);
  res.json(cmd.setSessionRating(req.db, scope, Number(req.params.sid), body.data.category, body.data.value));
});

dreamersRouter.put('/:id/sessions/:sid/progress', (req, res) => {
  const scope = resolveScope(req, res, req.params.id as string);
  if (!scope) return;
  const body = z.object({ dreamId: z.number().int(), value: progressValue.nullable() }).safeParse(req.body);
  if (!body.success) return bad(res, body.error);
  res.json(cmd.setSessionProgress(req.db, scope, Number(req.params.sid), body.data.dreamId, body.data.value));
});

/* ---------- Single entries (owned by the dreamer in :id) ---------- */

const entryPatch = z.object({
  value: z.number().optional(),
  isPrivate: z.boolean().optional(),
  note: z.string().max(4000).nullable().optional(),
  notePrivate: z.boolean().optional(),
  occurredAt: z.string().datetime().optional(),
});

dreamersRouter.patch('/:id/ratings/:rid', (req, res) => {
  const scope = resolveScope(req, res, req.params.id as string);
  if (!scope) return;
  const body = entryPatch.safeParse(req.body);
  if (!body.success) return bad(res, body.error);
  res.json(cmd.updateRating(req.db, scope, Number(req.params.rid), body.data));
});

dreamersRouter.delete('/:id/ratings/:rid', (req, res) => {
  const scope = resolveScope(req, res, req.params.id as string);
  if (!scope) return;
  cmd.deleteRating(req.db, scope, Number(req.params.rid));
  res.json({ ok: true });
});

dreamersRouter.patch('/:id/progress/:pid', (req, res) => {
  const scope = resolveScope(req, res, req.params.id as string);
  if (!scope) return;
  const body = entryPatch.safeParse(req.body);
  if (!body.success) return bad(res, body.error);
  res.json(cmd.updateProgress(req.db, scope, Number(req.params.pid), body.data));
});

dreamersRouter.delete('/:id/progress/:pid', (req, res) => {
  const scope = resolveScope(req, res, req.params.id as string);
  if (!scope) return;
  cmd.deleteProgress(req.db, scope, Number(req.params.pid));
  res.json({ ok: true });
});

dreamersRouter.patch('/:id/journal/:jid', (req, res) => {
  const scope = resolveScope(req, res, req.params.id as string);
  if (!scope) return;
  const body = z
    .object({ body: z.string().max(8000).optional(), isPrivate: z.boolean().optional(), dreamId: z.number().int().nullable().optional(), category: ratingCategory.nullable().optional(), occurredAt: z.string().datetime().optional(), kind: z.enum(['note', 'milestone']).optional() })
    .safeParse(req.body);
  if (!body.success) return bad(res, body.error);
  res.json(cmd.updateJournal(req.db, scope, Number(req.params.jid), body.data));
});

dreamersRouter.delete('/:id/journal/:jid', (req, res) => {
  const scope = resolveScope(req, res, req.params.id as string);
  if (!scope) return;
  cmd.deleteJournal(req.db, scope, Number(req.params.jid));
  res.json({ ok: true });
});

dreamersRouter.patch('/:id/actions/:aid', (req, res) => {
  const scope = resolveScope(req, res, req.params.id as string);
  if (!scope) return;
  const body = z
    .object({
      title: itemTitle.optional(),
      details: z.string().max(4000).optional(),
      dreamId: z.number().int().nullable().optional(),
      category: ratingCategory.nullable().optional(),
      isPrivate: z.boolean().optional(),
      status: itemStatus.optional(),
      timeline: actionTimeline,
    })
    .safeParse(req.body ?? {});
  if (!body.success) return bad(res, body.error);
  res.json(cmd.updateAction(req.db, scope, Number(req.params.aid), body.data));
});

dreamersRouter.delete('/:id/actions/:aid', (req, res) => {
  const scope = resolveScope(req, res, req.params.id as string);
  if (!scope) return;
  cmd.deleteAction(req.db, scope, Number(req.params.aid));
  res.json({ ok: true });
});

export { isCareCategory };
