/**
 * "Confirm it's you" and the Admin assistant. Admin view only (403 for every other view; 401 signed out).
 *
 *   GET  /api/admin/step-up            this session: confirmed for how long, locked for how long
 *   POST /api/admin/step-up            { password } confirms for 15 minutes (this session only)
 *   POST /api/admin/step-up/lock       ends it now
 *
 *   GET  /api/admin/assistant/status   is the AI service set up, limits, confirmation
 *   POST /api/admin/assistant/command  { command, history } → a reply, and maybe a plan to review (needs confirmation)
 *   POST /api/admin/assistant/plans/:id/run     { confirm: [step numbers] } runs exactly the stored plan (needs confirmation)
 *   POST /api/admin/assistant/plans/:id/cancel  discards it
 *   GET  /api/admin/assistant/audit    recent assistant actions in this realm
 *
 * Tests set `app.locals.adminAssistant` (AssistantOptions) to swap the model and the limits.
 */
import { Router, type Request } from 'express';
import { z } from 'zod';
import type { Viewer } from '../auth.ts';
import { requireAdmin } from '../access.ts';
import { HttpError } from '../commands.ts';
import { claudeModel } from '../insights/claude.ts';
import type { ModelClient } from '../adminAssistant/model.ts';
import { ASSISTANT_MAX_COMMAND, ASSISTANT_MAX_HISTORY, type AssistantReply, type AssistantStatus } from '../../shared/adminAssistant.ts';
import { lockStepUp, requireElevated, stepUp, stepUpStatus } from '../adminAssistant/stepUp.ts';
import { runCommand } from '../adminAssistant/assistant.ts';
import { demoAssistantModel } from '../adminAssistant/fakeModel.ts';
import { cancelPlan, conversationCommand, dropSessionPlan, recentAudit, runPlan, storePlan } from '../adminAssistant/plans.ts';

const HOUR = 3600_000;

export interface AssistantOptions {
  /** A model to use instead of the real one (tests). null = behave as if no key is set. */
  model?: ModelClient | null;
  /** Requests per person per hour (DC_AI_ADMIN_HOURLY_CAP, default 20). */
  perHour?: number;
  /** Requests per day across the whole sample (demo) realm, whose password is public (DC_AI_ADMIN_DEMO_DAILY_CAP, default 200). */
  demoDaily?: number;
  deadlineMs?: number;
}

/** The stand-in model is honoured only outside production, and only when asked for (same rule as Ask the data). */
export const assistantFakeAllowed = (env: NodeJS.ProcessEnv = process.env) => env.NODE_ENV !== 'production' && env.DC_AI_FAKE === '1';

interface State { model: ModelClient | null | undefined; asked: Map<number, number[]>; demo: { day: string; count: number } }
const states = new WeakMap<object, State>();
function stateOf(req: Request): { st: State; opts: AssistantOptions } {
  const opts = (req.app.locals.adminAssistant ?? {}) as AssistantOptions;
  let st = states.get(req.app);
  if (!st) { st = { model: undefined, asked: new Map(), demo: { day: '', count: 0 } }; states.set(req.app, st); }
  return { st, opts };
}
function modelFor(req: Request): ModelClient | null {
  const { st, opts } = stateOf(req);
  if (opts.model !== undefined) return opts.model;
  if (st.model === undefined) st.model = assistantFakeAllowed() ? demoAssistantModel() : claudeModel();
  return st.model;
}
const envInt = (name: string, fallback: number) => (Number(process.env[name]) > 0 ? Math.floor(Number(process.env[name])) : fallback);
const perHourOf = (req: Request) => stateOf(req).opts.perHour ?? envInt('DC_AI_ADMIN_HOURLY_CAP', 20);
const demoDailyOf = (req: Request) => stateOf(req).opts.demoDaily ?? envInt('DC_AI_ADMIN_DEMO_DAILY_CAP', 200);
function recent(req: Request, userId: number): number[] {
  const { st } = stateOf(req);
  const list = (st.asked.get(userId) ?? []).filter((t) => t > Date.now() - HOUR);
  st.asked.set(userId, list);
  return list;
}

/** This app's address as the Admin's browser reached it, for the sign-in link in a welcome message. */
export function originOf(req: Request): string {
  const host = req.get('host') ?? 'localhost';
  const origin = req.get('origin');
  if (origin) { try { const u = new URL(origin); if (u.host === host && /^https?:$/.test(u.protocol)) return u.origin; } catch { /* fall through */ } }
  const proto = (req.get('x-forwarded-proto') ?? req.protocol ?? 'http').split(',')[0]!.trim();
  return `${proto === 'https' ? 'https' : 'http'}://${host}`;
}

const parse = <S extends z.ZodTypeAny>(schema: S, body: unknown): z.output<S> => {
  const r = schema.safeParse(body);
  if (!r.success) throw new HttpError(400, r.error.issues[0]?.message ?? 'Invalid input.', 'invalid');
  return r.data;
};

/* ---------- Confirm it's you ---------- */
export const stepUpRouter = Router();
const adminOnly = requireAdmin('use the Admin assistant');
stepUpRouter.get('/step-up', adminOnly, (req, res) => res.json(stepUpStatus(req.db, req.viewer!)));
stepUpRouter.post('/step-up', adminOnly, (req, res) => res.json(stepUp(req.db, req.viewer!, parse(z.object({ password: z.string().min(1, 'Enter your password.').max(200) }), req.body).password)));
stepUpRouter.post('/step-up/lock', adminOnly, (req, res) => res.json(lockStepUp(req.db, req.viewer!)));

/* ---------- The assistant ---------- */
export const adminAssistantRouter = Router();
adminAssistantRouter.use(adminOnly);

adminAssistantRouter.get('/status', (req, res) => {
  const perHour = perHourOf(req);
  const out: AssistantStatus = { available: !!modelFor(req), maxCommandChars: ASSISTANT_MAX_COMMAND, perHour, remainingThisHour: Math.max(0, perHour - recent(req, req.viewer!.user.id).length), ...stepUpStatus(req.db, req.viewer!) };
  res.json(out);
});

const commandBody = z.object({
  command: z.string().trim().min(1, 'Type what you would like done first.').max(ASSISTANT_MAX_COMMAND, `Please keep it under ${ASSISTANT_MAX_COMMAND} characters.`),
  history: z.array(z.object({ command: z.string().max(ASSISTANT_MAX_COMMAND), modelText: z.string().max(4000) })).max(ASSISTANT_MAX_HISTORY * 2).optional(),
});

function countRequest(req: Request, v: Viewer): void {
  const perHour = perHourOf(req);
  const mine = recent(req, v.user.id);
  if (mine.length >= perHour) {
    const minutes = Math.max(1, Math.ceil((mine[0]! + HOUR - Date.now()) / 60_000));
    throw new HttpError(429, `You have sent ${perHour} requests in the last hour, which is the limit. You can send another in about ${minutes} minute${minutes === 1 ? '' : 's'}.`, 'rate_limited');
  }
  if (v.isDemo) {
    const { st } = stateOf(req);
    const day = new Date().toISOString().slice(0, 10);
    if (st.demo.day !== day) st.demo = { day, count: 0 };
    if (st.demo.count >= demoDailyOf(req)) throw new HttpError(429, 'The sample data has reached today’s limit for the assistant (its password is public). Please try again tomorrow.', 'demo_daily_limit');
    st.demo.count++;
  }
  mine.push(Date.now());
}

adminAssistantRouter.post('/command', async (req, res) => {
  const v = req.viewer!;
  const model = modelFor(req);
  if (!model) throw new HttpError(503, 'The Admin assistant is not set up on this server.', 'ai_unavailable');
  requireElevated(req.db, v);
  const body = parse(commandBody, req.body);
  countRequest(req, v);
  // A new command replaces whatever plan this session had waiting, even if this one proposes nothing.
  dropSessionPlan(req.db, v);
  const result = await runCommand(req.db, v, model, body, { origin: originOf(req), deadlineMs: stateOf(req).opts.deadlineMs });
  const out: AssistantReply = {
    reply: result.reply, modelText: result.modelText, lookups: result.lookups,
    plan: result.steps.length ? storePlan(req.db, v, conversationCommand([...(body.history ?? []).slice(-ASSISTANT_MAX_HISTORY).map((h) => h.command), body.command]), result.steps, result.message) : null,
    remainingThisHour: Math.max(0, perHourOf(req) - recent(req, v.user.id).length),
  };
  res.json(out);
});

const planId = (req: Request) => {
  const id = String(req.params.id);
  if (!/^[A-Za-z0-9_-]{10,64}$/.test(id)) throw new HttpError(404, 'That plan is not available any more. Ask again to get a new one.', 'plan_not_found');
  return id;
};
adminAssistantRouter.post('/plans/:id/run', (req, res) => {
  requireElevated(req.db, req.viewer!);
  const body = parse(z.object({ confirm: z.array(z.number().int().min(1).max(100)).max(100).optional() }), req.body ?? {});
  const origin = originOf(req);
  res.json(runPlan(req.db, req.viewer!, planId(req), body.confirm ?? [], { origin, loginUrl: `${origin}/login` }));
});
adminAssistantRouter.post('/plans/:id/cancel', (req, res) => { cancelPlan(req.db, req.viewer!, planId(req)); res.json({ ok: true }); });
adminAssistantRouter.get('/audit', (req, res) => res.json(recentAudit(req.db, req.viewer!)));
