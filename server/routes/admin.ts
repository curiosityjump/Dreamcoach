import { Router, type Request } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../auth.ts';
import * as a from '../admin.ts';
import { includingDummies } from '../dummySql.ts';
import * as dummy from '../dummy.ts';
import { HttpError } from '../commands.ts';
import { guardExistingLink, guardLinkViews, guardPersonPatch, requireAdmin } from '../access.ts';
import { adminAssistantRouter, stepUpRouter } from './adminAssistant.ts';

const role = z.enum(['dreamer', 'coach', 'director']);
/** Every view, including Admin: for a person's views and (so the refusal can say why) an invite link's. */
const anyView = z.enum(['dreamer', 'coach', 'director', 'admin']);
const id = (v: unknown) => { const n = Number(v); if (!Number.isInteger(n)) throw new HttpError(404, 'Not found.', 'not_found'); return n; };
const orgParam = (req: Request) => (req.query.orgId ? Number(req.query.orgId) : null);
const parse = <S extends z.ZodTypeAny>(schema: S, body: unknown): z.output<S> => {
  const r = schema.safeParse(body);
  if (!r.success) throw new HttpError(400, r.error.issues[0]?.message ?? 'Invalid input.', 'invalid');
  return r.data;
};

/* ---------- Admin and Director: orgs, people, invite links. Director: surveys ---------- */
export const adminRouter = Router();
adminRouter.use(requireRole('director', 'admin'));
const orgAdmin = requireAdmin('create, rename or archive orgs');

adminRouter.get('/orgs', (req, res) => res.json(a.listOrgs(req.db, req.viewer!)));
adminRouter.post('/orgs', orgAdmin, (req, res) => res.status(201).json(a.createOrg(req.db, req.viewer!, parse(z.object({ name: z.string().max(120) }), req.body).name)));
adminRouter.patch('/orgs/:id', orgAdmin, (req, res) => res.json(a.updateOrg(req.db, req.viewer!, id(req.params.id), parse(z.object({ name: z.string().max(120).optional(), archived: z.boolean().optional() }), req.body))));

adminRouter.get('/people', (req, res) => res.json(a.listPeople(req.db, req.viewer!, orgParam(req))));
// Add account (Admin view only). The generated password is returned once and never stored or logged.
const accountAdmin = requireAdmin('add accounts');
adminRouter.post('/people/generate-password', accountAdmin, (_req, res) => res.json({ password: a.generatePassword() }));
adminRouter.post('/people', accountAdmin, (req, res) => {
  const body = parse(z.object({
    name: z.string().trim().min(1, 'A name is required.').max(120), email: z.string().trim().email('Enter a valid email address.').max(200),
    password: z.string().min(8, 'Use at least 8 characters for the password.').max(200),
    views: z.array(anyView).min(1, 'Choose at least one view.'), orgIds: z.array(z.number().int()).max(50).optional(), coachUserId: z.number().int().nullable().optional(),
  }), req.body);
  res.status(201).json(a.createAccount(req.db, req.viewer!, body));
});
// Dummy accounts (owner decision #188): Admin and Director. No email or password is typed; both are made here and the
// password is returned once, never stored or logged. Only a dummy account can be deleted, with everything that is theirs.
adminRouter.get('/people/dummy-defaults', (req, res) => res.json(dummy.dummyDefaults(req.db, req.viewer!)));
adminRouter.post('/people/dummies', (req, res) => {
  const body = parse(z.object({
    count: z.number().int().min(1, 'Add at least one.').max(dummy.MAX_DUMMIES_AT_ONCE, `Add up to ${dummy.MAX_DUMMIES_AT_ONCE} at a time.`).optional(),
    name: z.string().max(120).optional(), views: z.array(anyView).min(1, 'Choose at least one view.').optional(),
    orgIds: z.array(z.number().int()).max(50).optional(), coachUserId: z.number().int().nullable().optional(),
  }), req.body ?? {});
  res.status(201).json({ accounts: dummy.createDummies(req.db, req.viewer!, { ...body, views: body.views ?? ['dreamer'] }) });
});
adminRouter.delete('/people/dummies', (req, res) => res.json(dummy.deleteAllDummies(req.db, req.viewer!)));
adminRouter.delete('/people/:id/dummy', (req, res) => { dummy.deleteDummy(req.db, req.viewer!, id(req.params.id)); res.json({ ok: true }); });
adminRouter.patch('/people/:id', (req, res) => {
  const body = parse(z.object({
    name: z.string().max(120).optional(), views: z.array(anyView).optional(), landingView: anyView.optional(),
    orgIds: z.array(z.number().int()).optional(), password: z.string().max(200).optional(),
    coachUserId: z.number().int().nullable().optional(),
  }), req.body);
  guardPersonPatch(req.db, req.viewer!, id(req.params.id), body);
  res.json(a.updatePerson(req.db, req.viewer!, id(req.params.id), body));
});

const linkBody = z.object({
  orgId: z.number().int().optional(), label: z.string().max(120).optional(), views: z.array(anyView).optional(),
  coachUserId: z.number().int().nullable().optional(), active: z.boolean().optional(),
  maxUses: z.number().int().min(1).max(100000).nullable().optional(), expiresAt: z.string().datetime().nullable().optional(), regenerate: z.boolean().optional(),
});
adminRouter.get('/invites', (req, res) => res.json(a.listLinks(req.db, req.viewer!, orgParam(req))));
adminRouter.post('/invites', (req, res) => {
  const body = parse(linkBody, req.body);
  guardLinkViews(req.viewer!, body.views);
  res.status(201).json(a.createLink(req.db, req.viewer!, body));
});
adminRouter.patch('/invites/:id', (req, res) => {
  const body = parse(linkBody, req.body);
  guardExistingLink(req.db, req.viewer!, id(req.params.id));
  guardLinkViews(req.viewer!, body.views);
  res.json(a.updateLink(req.db, req.viewer!, id(req.params.id), body));
});
adminRouter.delete('/invites/:id', (req, res) => { guardExistingLink(req.db, req.viewer!, id(req.params.id)); a.deleteLink(req.db, req.viewer!, id(req.params.id)); res.json({ ok: true }); });

// "Confirm it's you" and the Admin assistant (Admin view only; see routes/adminAssistant.ts).
adminRouter.use(stepUpRouter);
adminRouter.use('/assistant', adminAssistantRouter);

// Surveys belong to the program: the Director view only.
adminRouter.use('/surveys', requireRole('director'));

const question = z.object({
  id: z.number().int().optional(), key: z.string().max(40).optional(),
  type: z.enum(a.QUESTION_TYPES as [string, ...string[]]) as z.ZodType<import('../../shared/types.ts').SurveyQuestionType>,
  prompt: z.string().max(500), help: z.string().max(1000).optional(), options: z.array(z.string().max(200)).max(30).optional(),
  allowOther: z.boolean().optional(), min: z.number().int().optional(), max: z.number().int().optional(),
  lowLabel: z.string().max(60).optional(), highLabel: z.string().max(60).optional(), required: z.boolean().optional(),
  showIf: z.object({ key: z.string().max(40), anyOf: z.array(z.string().max(200)).max(30) }).nullable().optional(),
});
const settings = z.object({ allowEdit: z.boolean(), onePerPage: z.boolean(), thankYou: z.string().max(1000), closesAt: z.string().datetime().nullable(), autoEnroll: z.boolean(), countsForCredits: z.boolean() }).partial();
const surveyBody = z.object({
  title: z.string().max(200).optional(), description: z.string().max(2000).optional(), anonymous: z.boolean().optional(),
  questions: z.array(question).max(80).optional(), status: z.enum(['open', 'closed']).optional(), settings: settings.optional(),
});
const audience = z.object({ orgIds: z.union([z.literal('all'), z.array(z.number().int()).min(1)]), views: z.array(role).min(1), includeDummy: z.boolean().optional() });

adminRouter.get('/surveys', (req, res) => res.json(a.listSurveys(req.db, req.viewer!)));
adminRouter.post('/surveys', (req, res) => res.status(201).json(a.createSurvey(req.db, req.viewer!, parse(surveyBody, req.body))));
adminRouter.get('/surveys/compare', (req, res) => {
  const ids = String(req.query.ids ?? '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0);
  res.json(a.compareSurveys(req.db, req.viewer!, ids, { orgId: orgParam(req), view: role.safeParse(req.query.view).success ? (req.query.view as 'dreamer') : null, matched: req.query.matched === '1' }));
});
adminRouter.get('/surveys/:id', (req, res) => res.json(a.getSurvey(req.db, req.viewer!, id(req.params.id))));
adminRouter.patch('/surveys/:id', (req, res) => res.json(a.updateSurvey(req.db, req.viewer!, id(req.params.id), parse(surveyBody, req.body))));
adminRouter.delete('/surveys/:id', (req, res) => { a.deleteSurvey(req.db, req.viewer!, id(req.params.id)); res.json({ ok: true }); });
adminRouter.post('/surveys/:id/duplicate', (req, res) => res.status(201).json(a.duplicateSurvey(req.db, req.viewer!, id(req.params.id))));
adminRouter.post('/surveys/:id/audience', (req, res) => { const b = parse(audience, req.body); res.json(a.previewAudience(req.db, req.viewer!, b.orgIds, b.views, !!b.includeDummy)); });
adminRouter.post('/surveys/:id/send', (req, res) => { const b = parse(audience, req.body); res.json(a.sendSurvey(req.db, req.viewer!, id(req.params.id), b.orgIds, b.views, !!b.includeDummy)); });
const filters = (req: Request): a.ResultFilters => ({
  orgId: orgParam(req),
  view: role.safeParse(req.query.view).success ? (req.query.view as 'dreamer') : null,
  from: typeof req.query.from === 'string' && req.query.from ? req.query.from : null,
  to: typeof req.query.to === 'string' && req.query.to ? req.query.to : null,
  compare: req.query.compare === '1',
});
adminRouter.get('/surveys/:id/results', (req, res) => res.json(a.surveyResults(req.db, req.viewer!, id(req.params.id), filters(req))));
adminRouter.get('/surveys/:id/responses', (req, res) => res.json(a.surveyResponses(req.db, req.viewer!, id(req.params.id), filters(req))));
adminRouter.get('/surveys/:id/export.csv', (req, res) => {
  const csv = a.surveyCsv(req.db, req.viewer!, id(req.params.id), filters(req));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="survey-${id(req.params.id)}${includingDummies() ? '-with-dummy-data' : ''}.csv"`);
  res.send('﻿' + csv);
});

/* ---------- Everyone: surveys sent to me ---------- */
export const surveysRouter = Router();
surveysRouter.use(requireAuth);
surveysRouter.get('/', (req, res) => res.json(a.mySurveys(req.db, req.viewer!)));
surveysRouter.get('/:id', (req, res) => res.json(a.mySurvey(req.db, req.viewer!, id(req.params.id))));
surveysRouter.put('/:id/draft', (req, res) => res.json(a.saveSurveyDraft(req.db, req.viewer!, id(req.params.id), parse(z.object({ answers: z.record(z.unknown()) }), req.body).answers)));
surveysRouter.post('/:id/submit', (req, res) => res.json(a.submitSurvey(req.db, req.viewer!, id(req.params.id), parse(z.object({ answers: z.record(z.unknown()) }), req.body).answers)));
