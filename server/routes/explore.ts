/**
 * Explore (Director view only), mounted beside Ask the data under /api/insights:
 *   GET    /catalog        the pickers' lists (measures, orgs, groups, coaches, people, surveys, KPIs, projects)
 *   POST   /run            { tool, input }: one allow-listed analysis, through the same runTool as the AI's look-ups
 *   GET    /views          the Director's own saved views (this realm)
 *   POST   /views          { name, tool, input }
 *   GET    /views/:id
 *   PATCH  /views/:id      { name?, tool?, input? }
 *   DELETE /views/:id
 * The same guards as /ask: the Director view only (every other view 403, signed out 401), the browser's time-zone
 * offset for "today", and the realm from the session. No AI service is called, so no AI cap applies; runs have a
 * per-person limit a minute (in memory, like the AI caps; per sign-in in the sample data).
 */
import { Router, type Request } from 'express';
import { requireRole } from '../auth.ts';
import { HttpError } from '../commands.ts';
import { tzOffset } from '../tzOffset.ts';
import { EXPLORE_RUNS_PER_MINUTE } from '../../shared/explore.ts';
import type { Ctx } from '../insights/analytics.ts';
import { createView, deleteView, exploreCatalog, getView, listViews, runExplore, updateView } from '../insights/explore.ts';

const MINUTE = 60_000;

export interface ExploreOptions { runsPerMinute?: number }

export function createExploreRouter(opts: ExploreOptions = {}): Router {
  const router = Router();
  // Only these paths: everything else under /api/insights belongs to Ask the data's own router.
  router.use(['/catalog', '/run', '/views'], requireRole('director'), tzOffset);

  const perMinute = opts.runsPerMinute ?? EXPLORE_RUNS_PER_MINUTE;
  /**
   * Recent runs per person. In the sample data everyone signs in as the same Director (the password is public), so
   * there the count is per sign-in: one visitor cannot use up the minute for the others.
   */
  const runs = new Map<string, number[]>();
  const runKey = (req: Request) => (req.viewer!.isDemo ? `demo:${req.viewer!.token}` : `user:${req.viewer!.user.id}`);
  const ctxOf = (req: Request): Ctx => ({ db: req.db, viewer: req.viewer! });
  const idOf = (req: Request) => Number(req.params.id);

  router.get('/catalog', (req, res) => { res.json(exploreCatalog(ctxOf(req))); });

  router.post('/run', (req, res) => {
    const me = runKey(req);
    if (runs.size > 5000) for (const [k, times] of runs) if (!times.some((t) => t > Date.now() - MINUTE)) runs.delete(k);
    const recent = (runs.get(me) ?? []).filter((t) => t > Date.now() - MINUTE);
    if (recent.length >= perMinute) {
      runs.set(me, recent);
      throw new HttpError(429, `That is ${perMinute} analyses in a minute, which is the limit. Please wait a moment and try again.`, 'rate_limited');
    }
    recent.push(Date.now());
    runs.set(me, recent);
    const body = (req.body ?? {}) as { tool?: unknown; input?: unknown };
    res.json(runExplore(ctxOf(req), body.tool, body.input));
  });

  router.get('/views', (req, res) => { res.json(listViews(ctxOf(req))); });
  router.post('/views', (req, res) => { res.status(201).json(createView(ctxOf(req), req.body ?? {})); });
  router.get('/views/:id', (req, res) => { res.json(getView(ctxOf(req), idOf(req))); });
  router.patch('/views/:id', (req, res) => { res.json(updateView(ctxOf(req), idOf(req), req.body ?? {})); });
  router.delete('/views/:id', (req, res) => { deleteView(ctxOf(req), idOf(req)); res.json({ ok: true }); });

  return router;
}
