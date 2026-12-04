/**
 * Explore (Director view): the analyses Ask the data runs, run by hand from a form.
 *
 * Nothing here works anything out. A run goes through `runTool` (tools.ts), the very function the AI's look-ups go
 * through, with the same schema check, the same readers and the same realm from the session; only the allow-list in
 * shared/explore.ts narrows which analyses may be run. So the figures on Explore are the figures in an AI answer,
 * and the privacy rules are the ones the Director's own screens follow (DECISIONS #73, #113).
 *
 * Saved views keep an analysis name and its settings for one person in one realm; never any figures. In the sample
 * data, where everyone signs in as the same Director, they are one sign-in's own (DECISIONS #116).
 */
import { createHash } from 'node:crypto';
import { HttpError } from '../commands.ts';
import { nowIso } from '../db.ts';
import {
  isExploreTool, SAMPLE_VIEW_DAYS, SAMPLE_VIEWS_TOTAL, SAVED_VIEW_MAX_INPUT, SAVED_VIEW_MAX_NAME, SAVED_VIEWS_MAX,
  type ExploreCatalog, type ExploreInput, type ExploreRunResult, type ExploreTool, type SavedView,
} from '../../shared/explore.ts';
import { catalog, type Ctx } from './analytics.ts';
import { checkToolInput, runTool } from './tools.ts';
import { displayForPerson, errorForPerson } from './forPerson.ts';

/** The pickers' lists: the AI's own catalog (realm from the session), without survey questions and descriptions. */
export function exploreCatalog(ctx: Ctx): ExploreCatalog {
  const cat = catalog(ctx);
  return {
    data: cat.data,
    today: cat.today,
    measures: cat.measures.map((m) => ({ key: m.key, label: m.label, scale: m.scale })),
    orgs: cat.orgs,
    groups: cat.groups.map((g) => ({ id: g.id, name: g.name, kind: g.kind, sessions: g.sessions })),
    coaches: cat.coaches,
    people: cat.people,
    surveys: cat.surveys.map((s) => ({ id: s.id, title: s.title, status: s.status, anonymous: s.anonymous, sentOn: s.sentOn })),
    kpis: cat.kpis.map((k) => ({ id: k.id, name: k.name, owner: k.owner, ownerId: k.ownerId })),
    team: cat.team.map((m) => ({ id: m.id, name: m.name })),
    kpiReviews: cat.kpiReviews.map((r) => ({ id: r.id, person: r.person, on: r.on })),
    projects: cat.projects,
    activityKinds: cat.activityKinds,
  };
}

const plainObject = (v: unknown): v is ExploreInput => !!v && typeof v === 'object' && !Array.isArray(v);

function checkRequest(tool: unknown, input: unknown): { tool: ExploreTool; input: ExploreInput } {
  if (!isExploreTool(tool)) throw new HttpError(400, 'That analysis is not one Explore offers. Ask the data can still look it up.', 'not_allowed');
  const settings = input ?? {};
  if (!plainObject(settings)) throw new HttpError(400, 'The settings for this analysis are not valid.', 'invalid');
  // The schema's own message names settings by their internal names; a person reads a plain one.
  if (checkToolInput(tool, settings)) throw new HttpError(400, 'These settings are not ones this analysis can use. Choose them again on the form.', 'invalid');
  return { tool, input: settings };
}

/** Run one allow-listed analysis exactly as an AI look-up would. Only what the page shows is returned. */
export function runExplore(ctx: Ctx, tool: unknown, input: unknown): ExploreRunResult {
  const req = checkRequest(tool, input);
  const run = runTool(ctx, req.tool, req.input);
  if (!run.ok) {
    // An id that does not exist in this realm, a period that makes no sense: the analysis says why, in words for a person.
    throw new HttpError(400, errorForPerson((run.forModel as { error?: string } | null)?.error), 'not_possible');
  }
  return {
    // The same figures as an AI answer; caveats and notes put for a person, as Ask the data's result cards show them.
    display: run.display ? displayForPerson(run.display) : null,
    caveats: run.display ? [] : ['There is nothing to show for these settings.'],
  };
}

/* ---------- Saved views ---------- */

interface ViewRow { id: number; user_id: number; is_demo: number; visitor: string; name: string; tool: string; input: string; created_at: string; updated_at: string }

const toView = (r: ViewRow): SavedView => {
  let input: ExploreInput = {};
  try { const v = JSON.parse(r.input) as unknown; if (plainObject(v)) input = v; } catch { /* a damaged row opens with no settings */ }
  return { id: r.id, name: r.name, tool: r.tool as ExploreTool, input, createdAt: r.created_at, updatedAt: r.updated_at };
};

const cleanName = (name: unknown): string => {
  const n = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim() : '';
  if (!n) throw new HttpError(400, 'Give the view a name.', 'invalid');
  if (n.length > SAVED_VIEW_MAX_NAME) throw new HttpError(400, `Please keep the name under ${SAVED_VIEW_MAX_NAME} characters.`, 'invalid');
  return n;
};

const inputJson = (input: ExploreInput): string => {
  const json = JSON.stringify(input);
  if (json.length > SAVED_VIEW_MAX_INPUT) throw new HttpError(400, 'These settings are too long to save.', 'invalid');
  return json;
};

/**
 * Whose views these are: one person in one realm. The sample data's Director account is shared by every demo visitor,
 * so there a view also belongs to the sign-in that saved it (a hash of the session token; the token itself is never
 * stored here). One visitor never sees another's view names, and cannot fill the list for the others.
 */
export const visitorKey = (ctx: Ctx): string => (ctx.viewer.isDemo ? createHash('sha256').update(`saved-view:${ctx.viewer.token}`).digest('hex').slice(0, 32) : '');
const OWNER = 'user_id = ? AND is_demo = ? AND visitor = ?';
const owner = (ctx: Ctx) => [ctx.viewer.user.id, ctx.viewer.isDemo ? 1 : 0, visitorKey(ctx)] as const;

/** The viewer's own views in their own realm, newest change first. */
export function listViews(ctx: Ctx): SavedView[] {
  return (ctx.db.prepare(`SELECT * FROM saved_views WHERE ${OWNER} ORDER BY updated_at DESC, id DESC`).all(...owner(ctx)) as ViewRow[]).map(toView);
}

/** Someone else's view, or one from the other realm, is "not found", exactly like one that does not exist. */
function ownRow(ctx: Ctx, id: number): ViewRow {
  const row = Number.isInteger(id) && id > 0
    ? ctx.db.prepare(`SELECT * FROM saved_views WHERE id = ? AND ${OWNER}`).get(id, ...owner(ctx)) as ViewRow | undefined
    : undefined;
  if (!row) throw new HttpError(404, 'Not found.', 'not_found');
  return row;
}

export const getView = (ctx: Ctx, id: number): SavedView => toView(ownRow(ctx, id));

export function createView(ctx: Ctx, body: { name?: unknown; tool?: unknown; input?: unknown }): SavedView {
  const name = cleanName(body.name);
  const req = checkRequest(body.tool, body.input);
  const json = inputJson(req.input);
  if (ctx.viewer.isDemo) {
    // The sample realm tidies itself: views nobody has touched for a while go, and the realm as a whole has a ceiling.
    ctx.db.prepare('DELETE FROM saved_views WHERE is_demo = 1 AND updated_at < ?').run(new Date(Date.now() - SAMPLE_VIEW_DAYS * 86_400_000).toISOString());
    const total = (ctx.db.prepare('SELECT COUNT(*) AS n FROM saved_views WHERE is_demo = 1').get() as { n: number }).n;
    if (total >= SAMPLE_VIEWS_TOTAL) throw new HttpError(409, 'The sample data holds as many saved views as it can for now, shared by everyone trying the demo. Please try again in a few days.', 'too_many');
  }
  const count = (ctx.db.prepare(`SELECT COUNT(*) AS n FROM saved_views WHERE ${OWNER}`).get(...owner(ctx)) as { n: number }).n;
  if (count >= SAVED_VIEWS_MAX) throw new HttpError(409, `You have ${SAVED_VIEWS_MAX} saved views, which is the most there can be. Remove one you no longer use first.`, 'too_many');
  const now = nowIso();
  const id = Number(ctx.db.prepare('INSERT INTO saved_views (user_id, is_demo, visitor, name, tool, input, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(...owner(ctx), name, req.tool, json, now, now).lastInsertRowid);
  return getView(ctx, id);
}

/** Rename a view, or keep its name and save new settings into it. */
export function updateView(ctx: Ctx, id: number, body: { name?: unknown; tool?: unknown; input?: unknown }): SavedView {
  const row = ownRow(ctx, id);
  const name = body.name === undefined ? row.name : cleanName(body.name);
  let tool = row.tool; let json = row.input;
  if (body.tool !== undefined || body.input !== undefined) {
    const req = checkRequest(body.tool ?? row.tool, body.input ?? toView(row).input);
    tool = req.tool; json = inputJson(req.input);
  }
  ctx.db.prepare('UPDATE saved_views SET name = ?, tool = ?, input = ?, updated_at = ? WHERE id = ?').run(name, tool, json, nowIso(), row.id);
  return getView(ctx, row.id);
}

export function deleteView(ctx: Ctx, id: number): void {
  const row = ownRow(ctx, id);
  ctx.db.prepare('DELETE FROM saved_views WHERE id = ?').run(row.id);
}
