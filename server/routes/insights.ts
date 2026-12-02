/**
 * "Ask the data" (Director view only): /api/insights.
 *   GET  /status  is the AI service set up, the limits, and example questions from this realm
 *   POST /ask     one question (with the browser's copy of the conversation so far)
 * Nothing is stored. Coaches, dreamers and every other view get 403 from requireRole.
 */
import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../auth.ts';
import { HttpError } from '../commands.ts';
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
}

/** The stand-in model is honoured only outside production, and only when asked for. */
export const fakeAllowed = (env: NodeJS.ProcessEnv = process.env) => env.NODE_ENV !== 'production' && env.DC_AI_FAKE === '1';

export function createInsightsRouter(opts: InsightsOptions = {}): Router {
  const router = Router();
  router.use(requireRole('director'));

  let resolved: ModelClient | null | undefined = opts.model;
  const model = () => (resolved !== undefined ? resolved : (resolved = fakeAllowed() ? demoModel() : claudeModel()));
  const perHour = opts.perHour ?? (Number(process.env.DC_AI_HOURLY_CAP) > 0 ? Math.floor(Number(process.env.DC_AI_HOURLY_CAP)) : 30);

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
    mine.push(Date.now());
    const answer = await askData(req.db, req.viewer!, m, parsed.data);
    const out: InsightsAnswer = { ...answer, remainingThisHour: Math.max(0, perHour - recent(req.viewer!.user.id).length) };
    res.json(out);
  });

  return router;
}
