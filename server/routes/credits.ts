/**
 * Dream Credits routes (/api/credits) and the dreamer's program schedule (/api/program).
 * - Dreamer endpoints answer 404 unless the view in use is dreamer and credits are on for them, so nothing leaks.
 * - /api/credits/director/* is the Director view only (403 otherwise) and realm-checked (404 for another realm's ids).
 * - Coaches get nothing here, and no coach payload elsewhere carries credit data.
 */
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../auth.ts';
import { HttpError } from '../commands.ts';
import * as cr from '../credits.ts';
import { ADJUSTMENT_KINDS, BOARD_ANSWERS, CREDIT_REQUEST_STATUSES, DROP_REASONS, PROGRAM_EVENT_KINDS } from '../../shared/credits.ts';

const id = (v: unknown) => { const n = Number(v); if (!Number.isInteger(n) || n <= 0) throw new HttpError(404, 'Not found.', 'not_found'); return n; };
/** zod's own wording ("Expected integer, received float", "Invalid datetime") never reaches people. */
const ZOD_DEFAULT = /^(Expected|Invalid|Required|String must|Number must|Array must|Unrecognized)/;
const parse = <S extends z.ZodTypeAny>(schema: S, body: unknown): z.output<S> => {
  const r = schema.safeParse(body ?? {});
  if (!r.success) {
    const m = r.error.issues[0]?.message;
    throw new HttpError(400, m && !ZOD_DEFAULT.test(m) ? m : "Something in that form isn't quite right. Check it and try again.", 'invalid');
  }
  return r.data;
};
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Choose a month.');
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date.').refine(cr.isDay, 'Choose a real date.');
const userIds = z.array(z.number().int().positive()).max(1000);

/** The dreamer's own credit endpoints: invisible (404) unless the dreamer view is in use and credits are on for them. */
function dreamerCredits(req: Request, res: Response, next: NextFunction): void {
  if (!cr.creditsVisibleTo(req.db, req.viewer!)) {
    res.status(404).json({ error: 'Not found.', code: 'not_found' });
    return;
  }
  next();
}

export const creditsRouter = Router();
creditsRouter.use(requireAuth);

creditsRouter.get('/me', dreamerCredits, (req, res) => res.json(cr.myCredits(req.db, req.viewer!)));
creditsRouter.post('/requests', dreamerCredits, (req, res) => {
  const b = parse(z.object({
    dreamText: z.string().max(2000, 'Keep the description under 2,000 characters.'),
    dreamId: z.number().int().nullable().optional(),
    amount: z.number({ invalid_type_error: 'Enter a whole number of credits.' }),
    board: z.enum(BOARD_ANSWERS, { errorMap: () => ({ message: 'Choose an answer about the Dream Board.' }) }),
  }), req.body);
  res.status(201).json(cr.createRequest(req.db, req.viewer!, b));
});
creditsRouter.post('/requests/:id/cancel', dreamerCredits, (req, res) => res.json(cr.cancelRequest(req.db, req.viewer!, id(req.params.id))));

/* ---------- Director ---------- */
const director = Router();
director.use(requireRole('director'));
creditsRouter.use('/director', director);

director.get('/overview', (req, res) => res.json(cr.creditOverview(req.db, req.viewer!)));
director.get('/candidates', (req, res) => res.json(cr.creditCandidates(req.db, req.viewer!)));
director.get('/people/:userId', (req, res) => res.json(cr.creditPersonDetail(req.db, req.viewer!, id(req.params.userId))));
director.post('/people/:userId/credits', (req, res) => {
  const b = parse(z.object({ programId: z.number().int().optional(), on: z.boolean(), note: z.string().max(1000).optional(), fromMonth: month.nullable().optional() }), req.body);
  res.json(cr.setCredits(req.db, req.viewer!, id(req.params.userId), b));
});
director.post('/people/:userId/adjustments', (req, res) => {
  const b = parse(z.object({
    programId: z.number({ invalid_type_error: 'Choose the program.' }).int('Choose the program.'), kind: z.enum(ADJUSTMENT_KINDS, { errorMap: () => ({ message: 'Choose what kind of change this is.' }) }),
    amount: z.number({ invalid_type_error: 'Enter a whole number of credits.' }).optional(), month: month.nullable().optional(),
    reason: z.string().max(1000), reasonVisible: z.boolean(),
  }), req.body);
  res.status(201).json(cr.addAdjustment(req.db, req.viewer!, id(req.params.userId), b));
});
director.post('/adjustments/:id/undo', (req, res) => res.json(cr.undoAdjustment(req.db, req.viewer!, id(req.params.id))));
director.post('/turn-on', (req, res) => {
  const b = parse(z.object({ programId: z.number().int(), userIds: userIds.min(1, 'Choose at least one person.'), fromMonth: month.nullable().optional() }), req.body);
  res.json(cr.turnCreditsOn(req.db, req.viewer!, b.programId, b.userIds, b.fromMonth));
});

director.get('/requests', (req, res) => {
  const s = typeof req.query.status === 'string' ? req.query.status : 'all';
  const status = s === 'all' || (CREDIT_REQUEST_STATUSES as readonly string[]).includes(s) ? (s as 'all') : 'all';
  res.json(cr.listRequests(req.db, req.viewer!, status));
});
director.post('/requests/:id/approve', (req, res) => {
  const b = parse(z.object({ note: z.string().max(2000).optional() }), req.body);
  res.json(cr.decideRequest(req.db, req.viewer!, id(req.params.id), 'approved', b.note));
});
director.post('/requests/:id/return', (req, res) => {
  const b = parse(z.object({ note: z.string().max(2000) }), req.body);
  res.json(cr.decideRequest(req.db, req.viewer!, id(req.params.id), 'returned', b.note));
});

const programBody = z.object({
  name: z.string().max(200, 'Keep the name under 200 characters.').optional(), description: z.string().max(2000, 'Keep the description under 2,000 characters.').optional(),
  startMonth: month.optional(), months: z.number({ invalid_type_error: 'A program runs from 1 to 36 months.' }).int('A program runs from 1 to 36 months.').optional(),
});
director.get('/programs', (req, res) => res.json(cr.listPrograms(req.db, req.viewer!)));
director.post('/programs', (req, res) => res.status(201).json(cr.createProgram(req.db, req.viewer!, parse(programBody, req.body))));
director.get('/programs/:id', (req, res) => res.json(cr.programDetail(req.db, req.viewer!, id(req.params.id))));
director.patch('/programs/:id', (req, res) => res.json(cr.updateProgram(req.db, req.viewer!, id(req.params.id), parse(programBody, req.body))));

const eventBody = z.object({
  title: z.string().max(200, 'Keep the title under 200 characters.').optional(),
  kind: z.enum(PROGRAM_EVENT_KINDS, { errorMap: () => ({ message: 'Choose what kind of event it is.' }) }).optional(),
  startsAt: z.string().datetime({ offset: true, message: 'Choose when the event starts.' }).optional(),
  endsAt: z.string().datetime({ offset: true, message: 'Choose when the event ends.' }).nullable().optional(),
  location: z.string().max(300, 'Keep the place under 300 characters.').optional(), description: z.string().max(4000, 'Keep the description under 4,000 characters.').optional(),
});
director.post('/programs/:id/events', (req, res) => res.status(201).json(cr.createEvent(req.db, req.viewer!, id(req.params.id), parse(eventBody, req.body))));
director.patch('/events/:id', (req, res) => res.json(cr.updateEvent(req.db, req.viewer!, id(req.params.id), parse(eventBody, req.body))));
director.delete('/events/:id', (req, res) => { cr.deleteEvent(req.db, req.viewer!, id(req.params.id)); res.json({ ok: true }); });
director.put('/events/:id/attendance', (req, res) => res.json(cr.setAttendance(req.db, req.viewer!, id(req.params.id), parse(z.object({ userIds }), req.body).userIds)));

director.post('/programs/:id/enrollments', (req, res) => {
  const b = parse(z.object({ userIds: userIds.min(1, 'Choose at least one person.'), startedOn: day.optional(), creditsOn: z.boolean().optional(), creditsFromMonth: month.nullable().optional() }), req.body);
  res.status(201).json(cr.enroll(req.db, req.viewer!, id(req.params.id), b));
});
director.post('/enrollments/:id/drop', (req, res) => {
  const b = parse(z.object({
    reason: z.enum(DROP_REASONS, { errorMap: () => ({ message: 'Choose a reason for the drop.' }) }), note: z.string().max(2000).optional(), endedOn: day.optional(),
    unassignCoach: z.boolean().optional(), removeFromOrgs: z.boolean().optional(), creditsOff: z.boolean().optional(), forfeit: z.boolean().optional(),
  }), req.body);
  res.json(cr.dropEnrollment(req.db, req.viewer!, id(req.params.id), b));
});
director.post('/enrollments/:id/complete', (req, res) => res.json(cr.completeEnrollment(req.db, req.viewer!, id(req.params.id), parse(z.object({ endedOn: day.optional() }), req.body))));
director.post('/enrollments/:id/rejoin', (req, res) => {
  const b = parse(z.object({ programId: z.number().int().optional(), startedOn: day.optional(), creditsOn: z.boolean().optional(), creditsFromMonth: month.nullable().optional() }), req.body);
  res.status(201).json(cr.rejoin(req.db, req.viewer!, id(req.params.id), b));
});

/* ---------- The dreamer's program schedule (anyone enrolled; credit states only when credits are on) ---------- */
export const programRouter = Router();
programRouter.use(requireAuth);
programRouter.get('/me', (req, res) => res.json(cr.myProgramSchedule(req.db, req.viewer!)));
