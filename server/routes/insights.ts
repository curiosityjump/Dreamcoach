/**
 * "Ask the data" (Director view only): /api/insights.
 *   GET  /status  is the AI service set up, the limits, and example questions from this realm
 *   POST /ask     one question (with the browser's copy of the conversation so far)
 * Nothing is stored. Coaches, dreamers and every other view get 403 from requireRole.
 *
 * The sample data uses the same model as real data: with a key set, the demo Director asks the real AI service (the
 * owner wants every feature usable in the demo). Because the demo password is public, the sample realm also has a
 * daily cap shared by everyone in it (DC_AI_DEMO_DAILY_CAP, default 200), on top of each person's hourly cap.
 */
import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../auth.ts';
import { HttpError } from '../commands.ts';
import { tzOffset } from '../tzOffset.ts';
import { INSIGHTS_MAX_HISTORY, INSIGHTS_MAX_QUESTION, type InsightsAnswer, type InsightsStatus } from '../../shared/insights.ts';
import { exampleQuestions } from '../insights/analytics.ts';
import { askData } from '../insights/ask.ts';
import { claudeModel } from '../insights/claude.ts';
import { demoModel } from '../insights/fakeModel.ts';
import type { ModelClient } from '../insights/model.ts';

const HOUR = 3600_000;

export interface InsightsOptions {
  /** A model to use instead of the real one (tests). null = behave as if no key is set. */
  model?: ModelClient | null;
  perHour?: number;
  /** Questions per UTC day across the whole sample-data realm. */
  demoPerDay?: number;
}

/** Failures where the AI service was never reached or turned the key down: the question does not count. */
const REFUNDED = new Set(['ai_unreachable', 'ai_busy', 'ai_key']);

/** A positive whole number from the environment; anything else (0 included) means the default. There is no "off". */
const positiveInt = (v: string | undefined, fallback: number) => (Number(v) > 0 ? Math.floor(Number(v)) : fallback);

/** The stand-in model is honoured only outside production, and only when asked for. */
export const fakeAllowed = (env: NodeJS.ProcessEnv = process.env) => env.NODE_ENV !== 'production' && env.DC_AI_FAKE === '1';

export function createInsightsRouter(opts: InsightsOptions = {}): Router {
  const router = Router();
  router.use(requireRole('director'));
  // The browser's offset, so "today" for team project dates is the Director's own day, as on the Projects pages.
  router.use(tzOffset);

  let resolved: ModelClient | null | undefined = opts.model;
  const model = () => (resolved !== undefined ? resolved : (resolved = fakeAllowed() ? demoModel() : claudeModel()));
  const perHour = opts.perHour ?? positiveInt(process.env.DC_AI_HOURLY_CAP, 30);
  const demoPerDay = opts.demoPerDay ?? positiveInt(process.env.DC_AI_DEMO_DAILY_CAP, 200);
  // Questions asked today in the sample-data realm, everyone together. In memory only, like the hourly counter.
  const demoDay = { day: '', count: 0 };
  const demoUsed = () => { const today = new Date().toISOString().slice(0, 10); if (demoDay.day !== today) { demoDay.day = today; demoDay.count = 0; } return demoDay.count; };

  // Questions asked in the last hour, per person. Kept in memory only: a restart clears it.
  const asked = new Map<number, number[]>();
  const recent = (userId: number) => { const list = (asked.get(userId) ?? []).filter((t) => t > Date.now() - HOUR); asked.set(userId, list); return list; };

  router.get('/status', (req, res) => {
    const available = !!model();
    const status: InsightsStatus = {
      available,
      maxQuestionChars: INSIGHTS_MAX_QUESTION,
      perHour,
      remainingThisHour: Math.max(0, perHour - recent(req.viewer!.user.id).length),
      demoRemainingToday: req.viewer!.isDemo ? Math.max(0, demoPerDay - demoUsed()) : null,
      examples: available ? exampleQuestions({ db: req.db, viewer: req.viewer! }) : [],
    };
    res.json(status);
  });

  const body = z.object({
    question: z.string().trim().min(1, 'Type a question first.').max(INSIGHTS_MAX_QUESTION, `Please keep the question under ${INSIGHTS_MAX_QUESTION} characters.`),
    history: z.array(z.object({ question: z.string().max(INSIGHTS_MAX_QUESTION), modelText: z.string().max(4000) })).max(INSIGHTS_MAX_HISTORY * 4).optional(),
  });

  router.post('/ask', async (req, res) => {
    const m = model();
    if (!m) throw new HttpError(503, 'Ask the data is not set up on this server.', 'ai_unavailable');
    const parsed = body.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid input.', 'invalid');
    const mine = recent(req.viewer!.user.id);
    if (mine.length >= perHour) {
      const minutes = Math.max(1, Math.ceil((mine[0]! + HOUR - Date.now()) / 60_000));
      throw new HttpError(429, `You have asked ${perHour} questions in the last hour, which is the limit. You can ask again in about ${minutes} minute${minutes === 1 ? '' : 's'}.`, 'rate_limited');
    }
    if (req.viewer!.isDemo && demoUsed() >= demoPerDay) {
      throw new HttpError(429, `The sample data has had its ${demoPerDay} questions for today, shared by everyone trying the demo. You can ask again tomorrow (the count starts again at midnight UTC).`, 'demo_daily_limit');
    }
    const at = Date.now();
    mine.push(at);
    if (req.viewer!.isDemo) demoDay.count++;
    let answer;
    try {
      answer = await askData(req.db, req.viewer!, m, parsed.data);
    } catch (e) {
      // When the AI service could not be reached at all, the question was not answered: give it back.
      if (e instanceof HttpError && REFUNDED.has(e.code ?? '')) {
        const i = mine.indexOf(at); if (i >= 0) mine.splice(i, 1);
        if (req.viewer!.isDemo && demoDay.count > 0) demoDay.count--;
      }
      throw e;
    }
    const out: InsightsAnswer = {
      ...answer,
      remainingThisHour: Math.max(0, perHour - recent(req.viewer!.user.id).length),
      demoRemainingToday: req.viewer!.isDemo ? Math.max(0, demoPerDay - demoUsed()) : null,
    };
    res.json(out);
  });

  return router;
}
