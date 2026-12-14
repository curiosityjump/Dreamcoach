/**
 * Explore over HTTP: who may use it, the allow-list, input checks, that its figures are the AI's figures (the same
 * runTool, and the same table an answer carries), realms, saved views, and a privacy sweep of every analysis it offers.
 * No AI service is called anywhere in this file.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { openDatabase, type DB } from '../../server/db.ts';
import { createApp } from '../../server/app.ts';
import { resetAndSeed } from '../../server/seed.ts';
import { Client, allStrings } from './helpers.ts';
import { buildFixture, viewerFor, FIXTURE_PASSWORD, PRIVATE_TEXT, APPLICATION_NOTE, SHARED_TEXT, DREAMER_NAMES, type Fixture } from './insights-fixture.ts';
import { callTool, scriptedModel, textTurn, toolTurn } from '../../server/insights/fakeModel.ts';
import { runTool, TOOL_NAMES } from '../../server/insights/tools.ts';
import { displayForPerson, FOR_THE_AI } from '../../server/insights/forPerson.ts';
import * as a from '../../server/insights/analytics.ts';
import { EXPLORE_TOOLS, type ExploreCatalog, type ExploreRunResult, type SavedView } from '../../shared/explore.ts';
import type { ExploreOptions } from '../../server/routes/explore.ts';
import type { InsightsOptions } from '../../server/routes/insights.ts';

let db: DB; let f: Fixture;
const servers: (() => Promise<void>)[] = [];
before(() => { db = openDatabase(':memory:'); resetAndSeed(db); f = buildFixture(db); });
after(async () => { for (const close of servers) await close(); db.close(); });

async function serve(opts: { insights?: InsightsOptions; explore?: ExploreOptions } = {}): Promise<string> {
  const app = createApp(db, { staticDir: '/nonexistent', insights: opts.insights ?? { model: null }, explore: opts.explore });
  const server = await new Promise<import('node:http').Server>((resolve) => { const s = app.listen(0, () => resolve(s)); });
  servers.push(() => new Promise((resolve) => server.close(() => resolve())));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
const as = async (base: string, email: string, password?: string) => { const c = new Client(base); await c.login(email, password); return c; };
const demoDirector = (base: string) => as(base, 'director@dreamcoach.demo');
const realDirector = (base: string) => as(base, f.directorEmail, FIXTURE_PASSWORD);
const realCtx = (): a.Ctx => ({ db, viewer: viewerFor(db, f.director) });

test('only the Director view may explore: coaches and dreamers 403, signed out 401', async () => {
  const base = await serve();
  for (const email of ['maya@dreamcoach.demo', 'alicia@dreamcoach.demo']) {
    const c = await as(base, email);
    assert.equal((await c.get('/insights/catalog')).status, 403, `${email} catalog`);
    assert.equal((await c.post('/insights/run', { tool: 'summarize_measure', input: { measure: 'satisfaction' } })).status, 403, `${email} run`);
    assert.equal((await c.get('/insights/views')).status, 403, `${email} views`);
    assert.equal((await c.post('/insights/views', { name: 'x', tool: 'summarize_measure', input: { measure: 'satisfaction' } })).status, 403, `${email} save`);
  }
  const nobody = new Client(base);
  assert.equal((await nobody.get('/insights/catalog')).status, 401);
  assert.equal((await nobody.post('/insights/run', { tool: 'summarize_measure', input: { measure: 'satisfaction' } })).status, 401);
  // Ask the data's own routes are untouched by this router.
  const d = await demoDirector(base);
  assert.equal((await d.get('/insights/status')).status, 200);
  const cat = await d.get<ExploreCatalog>('/insights/catalog');
  assert.equal(cat.status, 200);
  assert.equal(cat.body.data, 'sample data');
  assert.ok(cat.body.measures.some((m) => m.key === 'satisfaction'));
  assert.ok(cat.body.people.length > 0 && cat.body.groups.length > 0 && cat.body.surveys.length > 0 && cat.body.kpis.length > 0 && cat.body.projects.length > 0);
  assert.ok(!JSON.stringify(cat.body).includes('@dreamcoach.demo'), 'no email in the catalog');
  // Works without an AI key: no model was configured for this server.
  const run = await d.post<ExploreRunResult>('/insights/run', { tool: 'summarize_measure', input: { measure: 'satisfaction' } });
  assert.equal(run.status, 200);
  assert.ok(run.body.display?.table.rows.length);
});

test('the allow-list and the input checks: a tool it does not offer or bad settings are 400', async () => {
  const base = await serve();
  const d = await realDirector(base);
  for (const tool of ['list_catalog', 'shared_writing', 'person_shared_notes', 'survey_written_answers', 'survey_person_answers', 'team_top3', 'team_ideas', 'list_session_plans', 'drop_tables', '', 42, null]) {
    const r = await d.post('/insights/run', { tool, input: {} });
    assert.equal(r.status, 400, `tool ${String(tool)}`);
    assert.equal(r.body.code, 'not_allowed');
  }
  const bad: [string, unknown][] = [
    ['summarize_measure', {}], ['summarize_measure', { measure: 7 }], ['measure_change', { measure: 'satisfaction', period: { kind: 'sideways' } }],
    ['compare_surveys', { survey_ids: [f.surveyA] }], ['person_overview', { dreamer_id: 'me' }], ['coach_activity', { not_seen_days: 9999 }], ['summarize_measure', ['satisfaction']],
  ];
  for (const [tool, input] of bad) {
    const r = await d.post('/insights/run', { tool, input });
    assert.equal(r.status, 400, `${tool} ${JSON.stringify(input)}`);
    assert.equal(r.body.code, 'invalid');
  }
  // Well-formed settings the analysis cannot use (an unknown measure, a dreamer that does not exist) say why.
  for (const [tool, input] of [['summarize_measure', { measure: 'hope' }], ['person_overview', { dreamer_id: 999999 }]] as const) {
    const r = await d.post('/insights/run', { tool, input });
    assert.equal(r.status, 400, tool);
    assert.equal(r.body.code, 'not_possible');
    assert.ok(typeof r.body.error === 'string' && r.body.error.length > 5);
  }
  // Errors read as words for a person: no internal names, ids or instructions to the AI (a stale link or saved view
  // can reach every one of these).
  const plain: [string, Record<string, unknown>, RegExp][] = [
    ['summarize_measure', { measure: 'bogus' }, /^That measure is not one this app records/],
    ['kpi_values', { kpi_id: 99999 }, /^That KPI could not be found/],
    ['measure_over_time', { measure: 'satisfaction', by: 'group_session' }, /needs a group: choose one under Who\.$/],
    ['measure_change', { measure: 'satisfaction', period: { kind: 'group_start_to_finish' } }, /needs a group: choose one under Who\.$/],
    ['group_session_feedback', { group_id: f.group, session_id: 999999 }, /has no such session\. Choose a session from the list\.$/],
    ['person_overview', { dreamer_id: 999999 }, /^That dreamer could not be found/],
    ['count_activity', { kind: 'hugs' }, /^That is not something this app counts/],
    ['summarize_measure', { measure: 'satisfaction', as_of: '4th of July' }, /^One of the dates could not be read/],
    ['summarize_measure', { measure: 7 }, /^These settings are not ones this analysis can use/],
  ];
  for (const [tool, input, words] of plain) {
    const r = await d.post('/insights/run', { tool, input });
    assert.equal(r.status, 400, `${tool} ${JSON.stringify(input)}`);
    assert.match(r.body.error, words, `${tool}: ${r.body.error}`);
    assert.ok(!FOR_THE_AI.test(r.body.error), `${tool}: ${r.body.error}`);
  }
  // Every allow-listed name is a real tool.
  for (const t of EXPLORE_TOOLS) assert.ok(TOOL_NAMES.includes(t), t);
});

test('the figures are the AI’s figures: the same runTool, and the same table an Ask the data answer carries', async () => {
  const calls: [string, Record<string, unknown>][] = [
    ['summarize_measure', { measure: 'satisfaction', cohort: { org_id: f.org1 } }],
    ['measure_change', { measure: 'satisfaction', cohort: { group_id: f.group }, period: { kind: 'group_start_to_finish' }, include_people: true }],
    ['compare_cohorts', { measure: 'satisfaction', by: 'coach', mode: 'change_first_to_last' }],
    ['compare_surveys', { survey_ids: [f.surveyA, f.surveyB] }],
    ['kpi_values', { kpi_id: f.kpi }],
  ];
  const model = scriptedModel([toolTurn(...calls.map(([n, i]) => callTool(n, i))), textTurn('Here it is.')]);
  const base = await serve({ insights: { model } });
  const d = await realDirector(base);
  const answer = await d.post('/insights/ask', { question: 'Show me these.' });
  assert.equal(answer.status, 200);
  for (const [i, [tool, input]] of calls.entries()) {
    const run = await d.post<ExploreRunResult>('/insights/run', { tool, input });
    assert.equal(run.status, 200, tool);
    const raw = runTool(realCtx(), tool, input).display!;
    assert.deepEqual(run.body.display, displayForPerson(raw), `${tool}: same as runTool, with its notes in words for a person`);
    assert.deepEqual([run.body.display!.table, run.body.display!.chart, run.body.display!.title], [raw.table, raw.chart, raw.title], `${tool}: every figure exactly as runTool gives it`);
    const { id: _id, source, ...shown } = answer.body.results[i];
    assert.deepEqual(source, { tool, input }, `${tool}: the answer says which look-up made it`);
    assert.deepEqual(run.body.display, shown, `${tool}: same table, chart, method and caveats as the answer`);
  }
  // A hand-checked figure (insights-analytics: org1's latest satisfaction is 9, 5, 4, 8 → 6.5).
  const one = await d.post<ExploreRunResult>('/insights/run', { tool: 'summarize_measure', input: { measure: 'satisfaction', cohort: { org_id: f.org1 } } });
  assert.deepEqual(one.body.display!.table.rows[0]!.slice(0, 2), ['4 of 4', '6.5']);
});

test('results from a look-up Explore does not offer carry no "Open in Explore" source', async () => {
  const model = scriptedModel([toolTurn(callTool('shared_writing', {}), callTool('summarize_measure', { measure: 'commitment' })), textTurn('Done.')]);
  const base = await serve({ insights: { model } });
  const d = await realDirector(base);
  const answer = await d.post('/insights/ask', { question: 'What did people write?' });
  assert.equal(answer.status, 200);
  const sources = answer.body.results.map((r: { source?: { tool: string } }) => r.source?.tool ?? null);
  assert.deepEqual(sources, [null, 'summarize_measure']);
});

test('realms never mix: ids from the other realm do not exist, and each catalog lists only its own realm', async () => {
  const base = await serve();
  const real = await realDirector(base);
  const sample = await demoDirector(base);
  const realCat = (await real.get<ExploreCatalog>('/insights/catalog')).body;
  const sampleCat = (await sample.get<ExploreCatalog>('/insights/catalog')).body;
  assert.equal(realCat.data, 'real people');
  assert.deepEqual(realCat.people.map((p) => p.name).sort(), [...DREAMER_NAMES].sort());
  assert.ok(!sampleCat.people.some((p) => DREAMER_NAMES.includes(p.name)));
  // The sample Director asking for the real realm's dreamer, group, survey and KPI: not found, as if they did not exist.
  for (const [tool, input] of [
    ['person_overview', { dreamer_id: f.d[0] }], ['groups_overview', { group_id: f.group }], ['survey_results', { survey_id: f.surveyA }], ['kpi_values', { kpi_id: f.kpi }],
  ] as const) {
    const r = await sample.post('/insights/run', { tool, input });
    assert.equal(r.status, 400, `${tool} across realms`);
    assert.ok(!JSON.stringify(r.body).includes('Zed') && !JSON.stringify(r.body).includes('Fixture'), `${tool}: nothing from the other realm`);
  }
  // A real-realm cohort never pulls in sample people.
  const all = await real.post<ExploreRunResult>('/insights/run', { tool: 'measure_change', input: { measure: 'satisfaction', period: { kind: 'first_to_last' }, include_people: true } });
  for (const p of sampleCat.people) assert.ok(!JSON.stringify(all.body).includes(p.name), p.name);
});

test('saved views: create, list, open, rename, update, delete; each person’s own, in their own realm', async () => {
  const base = await serve();
  const d = await realDirector(base);
  const input = { measure: 'satisfaction', cohort: { org_id: f.org1 } };
  const made = await d.post<SavedView>('/insights/views', { name: '  Northside   satisfaction ', tool: 'summarize_measure', input });
  assert.equal(made.status, 201);
  assert.equal(made.body.name, 'Northside satisfaction');
  assert.deepEqual(made.body.input, input);
  assert.deepEqual((await d.get<SavedView[]>('/insights/views')).body.map((v) => v.id), [made.body.id]);
  assert.deepEqual((await d.get<SavedView>(`/insights/views/${made.body.id}`)).body.input, input);
  const renamed = await d.patch<SavedView>(`/insights/views/${made.body.id}`, { name: 'Northside now' });
  assert.equal(renamed.body.name, 'Northside now');
  assert.deepEqual(renamed.body.input, input);
  const moved = await d.patch<SavedView>(`/insights/views/${made.body.id}`, { tool: 'measure_change', input: { measure: 'satisfaction', period: { kind: 'first_to_last' } } });
  assert.equal(moved.body.tool, 'measure_change');
  // Bad saves.
  assert.equal((await d.post('/insights/views', { name: '', tool: 'summarize_measure', input })).status, 400);
  assert.equal((await d.post('/insights/views', { name: 'x'.repeat(81), tool: 'summarize_measure', input })).status, 400);
  assert.equal((await d.post('/insights/views', { name: 'Writing', tool: 'shared_writing', input: {} })).status, 400);
  assert.equal((await d.post('/insights/views', { name: 'Broken', tool: 'summarize_measure', input: { measure: 3 } })).status, 400);
  assert.equal((await d.post('/insights/views', { name: 'Huge', tool: 'kpi_overview', input: { padding: 'x'.repeat(5000) } })).status, 400);
  assert.equal((await d.patch(`/insights/views/${made.body.id}`, { input: { measure: 3 } })).status, 400);

  // Another Director in the same realm, and the sample Director: not found, for every verb.
  const otherId = Number(db.prepare(`INSERT INTO users (email, password_hash, name, role, created_at, views, is_demo) SELECT 'second.director@fixture.test', password_hash, 'Second Director', 'director', created_at, '["director"]', 0 FROM users WHERE id = ?`).run(f.director).lastInsertRowid);
  const other = await as(base, 'second.director@fixture.test', FIXTURE_PASSWORD);
  const sample = await demoDirector(base);
  for (const c of [other, sample]) {
    assert.deepEqual((await c.get('/insights/views')).body, []);
    assert.equal((await c.get(`/insights/views/${made.body.id}`)).status, 404);
    assert.equal((await c.patch(`/insights/views/${made.body.id}`, { name: 'Mine now' })).status, 404);
    assert.equal((await c.del(`/insights/views/${made.body.id}`)).status, 404);
  }
  // A view saved in the sample realm is the sample Director's alone, and is cleared with the sample data.
  const sampleView = await sample.post<SavedView>('/insights/views', { name: 'Sample', tool: 'projects_overview', input: {} });
  assert.equal(sampleView.status, 201);
  assert.equal((await d.get(`/insights/views/${sampleView.body.id}`)).status, 404);
  assert.equal((await d.get('/insights/views/abc')).status, 404);
  assert.equal((await d.get('/insights/views')).body.length, 1);
  assert.equal((await sample.del(`/insights/views/${sampleView.body.id}`)).status, 200);

  assert.equal((await d.del(`/insights/views/${made.body.id}`)).status, 200);
  assert.deepEqual((await d.get('/insights/views')).body, []);
  assert.equal((await d.get(`/insights/views/${made.body.id}`)).status, 404);
  db.prepare('DELETE FROM users WHERE id = ?').run(otherId);
});

test('saved views go with the sample data when it is reset', () => {
  const directorId = (db.prepare(`SELECT id FROM users WHERE email = 'director@dreamcoach.demo'`).get() as { id: number }).id;
  db.prepare(`INSERT INTO saved_views (user_id, is_demo, name, tool, input, created_at, updated_at) VALUES (?, 1, 'Sample view', 'projects_overview', '{}', '2026-01-01', '2026-01-01')`).run(directorId);
  db.prepare(`INSERT INTO saved_views (user_id, is_demo, name, tool, input, created_at, updated_at) VALUES (?, 0, 'Real view', 'projects_overview', '{}', '2026-01-01', '2026-01-01')`).run(f.director);
  resetAndSeed(db);
  const left = db.prepare('SELECT name FROM saved_views').all() as { name: string }[];
  assert.deepEqual(left.map((r) => r.name), ['Real view']);
  db.prepare('DELETE FROM saved_views').run();
});

test('runs have a per-person limit a minute', async () => {
  const base = await serve({ explore: { runsPerMinute: 3 } });
  const d = await realDirector(base);
  for (let i = 0; i < 3; i++) assert.equal((await d.post('/insights/run', { tool: 'projects_overview', input: {} })).status, 200);
  const r = await d.post('/insights/run', { tool: 'projects_overview', input: {} });
  assert.equal(r.status, 429);
  assert.equal(r.body.code, 'rate_limited');
  // Someone else is not held up by it.
  assert.equal((await (await demoDirector(base)).post('/insights/run', { tool: 'projects_overview', input: {} })).status, 200);
});

/** Every analysis Explore offers, over every fixture person and the fixture's groups, orgs, coaches, surveys and KPI. */
function everyExploreCall(): [string, Record<string, unknown>][] {
  const cohorts = [{}, { org_id: f.org1 }, { group_id: f.group }, { coach_id: f.coach1 }, { coach_id: f.coach1, coach_basis: 'sessions_run' }, { exclude_dreamer_ids: [f.d[1]], active_only: true }];
  const calls: [string, Record<string, unknown>][] = [];
  for (const measure of a.MEASURE_KEYS) for (const cohort of cohorts) {
    if (measure === 'group_session_rating' && 'coach_basis' in cohort) continue;
    calls.push(['summarize_measure', { measure, cohort }], ['measure_change', { measure, cohort, period: { kind: 'first_to_last' }, include_people: true }], ['measure_over_time', { measure, cohort, by: 'month' }]);
    if ('group_id' in cohort) calls.push(['measure_change', { measure, cohort, period: { kind: 'group_start_to_finish' }, include_people: true }], ['measure_over_time', { measure, cohort, by: 'group_session' }]);
  }
  for (const by of ['org', 'group', 'coach']) for (const mode of ['latest', 'change_first_to_last']) calls.push(['compare_cohorts', { measure: 'satisfaction', by, mode }], ['compare_cohorts', { measure: 'care_average', by, mode, exclude_dreamer_ids: [f.d[0]] }]);
  for (const id of f.d) {
    calls.push(['person_overview', { dreamer_id: id }]);
    for (const measure of a.MEASURE_KEYS) calls.push(['person_measure_history', { dreamer_id: id, measure }], ['measure_change', { measure, cohort: { dreamer_id: id }, period: { kind: 'first_to_last' }, include_people: true }]);
  }
  for (const kind of a.ACTIVITY_KINDS) for (const cohort of cohorts.slice(0, 4)) calls.push(['count_activity', { kind, cohort }]);
  calls.push(['coach_activity', {}], ['coach_activity', { coach_id: f.coach1, from: '2026-01-01', to: '2026-12-31' }]);
  calls.push(['kpi_overview', {}], ['kpi_overview', { owner_ids: [f.coach1, f.coach2], from: '2026-01-01' }], ['kpi_values', { kpi_id: f.kpi }], ['kpi_reviews', {}], ['kpi_reviews', { person_id: f.coach1, latest_only: true }]);
  calls.push(['groups_overview', {}], ['groups_overview', { group_id: f.group }], ['group_session_feedback', { group_id: f.group }], ...f.sessions.map((sid): [string, Record<string, unknown>] => ['group_session_feedback', { group_id: f.group, session_id: sid }]));
  calls.push(['survey_results', { survey_id: f.surveyA }], ['survey_results', { survey_id: f.surveyB, org_id: f.org1 }], ['compare_surveys', { survey_ids: [f.surveyA, f.surveyB] }], ['compare_surveys', { survey_ids: [f.surveyA, f.surveyB], matched: false }], ['survey_response_rates', {}], ['survey_response_rates', { survey_id: f.surveyB }]);
  calls.push(['dream_timelines', {}], ['dream_timelines', { focus_only: true }], ['dream_timelines', { from_month: '2026-01', to_month: '2027-12', cohort: { org_id: f.org1 } }], ...f.d.map((id): [string, Record<string, unknown>] => ['dream_timelines', { cohort: { dreamer_id: id } }]));
  calls.push(['dream_credits', {}], ['dream_credits', { who: 'dropped' }], ['dream_credits', { who: 'credits_off' }], ...f.d.map((id): [string, Record<string, unknown>] => ['dream_credits', { dreamer_id: id }]));
  calls.push(['team_workload', {}], ['projects_overview', { include_archived: true }], ['project_tasks', { state: 'all' }], ['project_tasks', { unassigned: true }]);
  return calls;
}

/** Caveats and method notes are for a person: never an instruction to the AI ("say…", "pass survey_id") or an internal name. */
function assertForAPerson(tool: string, input: unknown, body: ExploreRunResult) {
  const notes = [...body.caveats, ...(body.display?.caveats ?? []), ...(body.display?.method.notes ?? [])];
  for (const n of notes) assert.ok(!FOR_THE_AI.test(n), `${tool} ${JSON.stringify(input)}: “${n.slice(0, 300)}”`);
}

test('privacy sweep: nothing marked private, no Only-me dream, no private note and no email in anything Explore returns', async () => {
  const base = await serve({ explore: { runsPerMinute: 100_000 } });
  const d = await realDirector(base);
  // A KPI review with a private note (the Director reads it on the review page; no analysis ever does).
  const review = Number(db.prepare(`INSERT INTO kpi_reviews (subject_user_id, director_user_id, status, notes, private_notes, commitments, started_at, completed_at) VALUES (?, ?, 'completed', 'REVIEW-SHARED-NOTE', 'REVIEW-PRIVATE-EXPLORE-SECRET', '[]', '2026-05-20T10:00:00.000Z', '2026-05-20T11:00:00.000Z')`).run(f.coach1, f.director).lastInsertRowid);
  db.prepare(`INSERT INTO kpi_review_items (review_id, kpi_id, comment) VALUES (?, ?, 'REVIEW-COMMENT-SHARED')`).run(review, f.kpi);
  // An application note's words go only to the AI, with the look-ups about that group or person (DECISIONS #172): Explore
  // shows that a note was written, never its words.
  const secrets = [...PRIVATE_TEXT, APPLICATION_NOTE, 'REVIEW-PRIVATE-EXPLORE-SECRET'];
  const calls = everyExploreCall();
  calls.push(['kpi_reviews', { review_id: review }]);
  assert.deepEqual([...new Set(calls.map((c) => c[0]))].sort(), [...EXPLORE_TOOLS].sort(), 'every allow-listed analysis is exercised');
  let all = '';
  for (const [tool, input] of calls) {
    const r = await d.post<ExploreRunResult>('/insights/run', { tool, input });
    assert.equal(r.status, 200, `${tool} ${JSON.stringify(input)}: ${JSON.stringify(r.body).slice(0, 200)}`);
    const text = allStrings(r.body).join('\n');
    all += text;
    for (const s of secrets) assert.ok(!text.includes(s), `${s} in ${tool} ${JSON.stringify(input)}`);
    assert.ok(!text.includes('@fixture.test'), `an email in ${tool}`);
    assert.deepEqual(Object.keys(r.body).sort(), ['caveats', 'display'], `${tool}: only what the page shows, never what the AI is sent`);
    assertForAPerson(tool, input, r.body);
  }
  // The catalog too.
  const cat = JSON.stringify((await d.get('/insights/catalog')).body);
  for (const s of [...PRIVATE_TEXT, APPLICATION_NOTE]) assert.ok(!cat.includes(s), `${s} in the catalog`);
  // And it is not empty: names and the shared words a Director sees on the session and review pages do arrive.
  for (const n of DREAMER_NAMES) assert.ok(all.includes(n), `${n} is named`);
  for (const k of ['ratingComment', 'poll'] as const) assert.ok(all.includes(SHARED_TEXT[k]), `shared ${k} is shown`);
  assert.ok(all.includes('REVIEW-COMMENT-SHARED'), 'a review’s shared comment is shown');
  db.prepare('DELETE FROM kpi_reviews WHERE id = ?').run(review);

  // The sample data's own review private notes, Only-me dreams and private entries never come out either.
  const sample = await demoDirector(base);
  const demoSecrets = [
    ...(db.prepare(`SELECT r.private_notes AS t FROM kpi_reviews r JOIN users u ON u.id = r.subject_user_id WHERE u.is_demo = 1 AND r.private_notes <> ''`).all() as { t: string }[]).map((r) => r.t),
    ...(db.prepare(`SELECT d.title AS t FROM dreams d JOIN dreamers p ON p.id = d.dreamer_id JOIN users u ON u.id = p.user_id WHERE u.is_demo = 1 AND d.is_private = 1`).all() as { t: string }[]).map((r) => r.t),
    ...(db.prepare(`SELECT j.body AS t FROM journal_entries j JOIN dreamers p ON p.id = j.dreamer_id JOIN users u ON u.id = p.user_id WHERE u.is_demo = 1 AND j.is_private = 1 AND length(j.body) > 24`).all() as { t: string }[]).map((r) => r.t),
    ...(db.prepare(`SELECT a.title AS t FROM actions a JOIN dreamers p ON p.id = a.dreamer_id JOIN users u ON u.id = p.user_id WHERE u.is_demo = 1 AND a.is_private = 1 AND length(a.title) > 12`).all() as { t: string }[]).map((r) => r.t),
  ];
  assert.ok(demoSecrets.length > 3, 'the sample data has private things to look for');
  const sampleCat = (await sample.get<ExploreCatalog>('/insights/catalog')).body;
  const sampleCalls: [string, Record<string, unknown>][] = [
    ['kpi_reviews', {}], ...sampleCat.kpiReviews.map((r): [string, Record<string, unknown>] => ['kpi_reviews', { review_id: r.id }]),
    ['dream_timelines', {}], ['measure_change', { measure: 'dream_progress', period: { kind: 'first_to_last' }, include_people: true }],
    ...sampleCat.people.map((p): [string, Record<string, unknown>] => ['person_overview', { dreamer_id: p.dreamerId }]),
    ...sampleCat.groups.map((g): [string, Record<string, unknown>] => ['group_session_feedback', { group_id: g.id }]),
    // The rest of the analyses on the sample data, as a demo visitor would first open them.
    ['summarize_measure', { measure: 'care_average' }], ['measure_over_time', { measure: 'care_average', by: 'month' }],
    ...(['org', 'group', 'coach'] as const).map((by): [string, Record<string, unknown>] => ['compare_cohorts', { measure: 'care_average', by, mode: 'latest' }]),
    ['compare_cohorts', { measure: 'care_average', by: 'coach', mode: 'change_first_to_last' }],
    ...sampleCat.people.slice(0, 4).map((p): [string, Record<string, unknown>] => ['person_measure_history', { dreamer_id: p.dreamerId, measure: 'care_average' }]),
    ...sampleCat.activityKinds.map((kind): [string, Record<string, unknown>] => ['count_activity', { kind }]),
    ['coach_activity', {}], ['kpi_overview', {}], ...sampleCat.kpis.map((k): [string, Record<string, unknown>] => ['kpi_values', { kpi_id: k.id }]),
    ['groups_overview', {}], ...sampleCat.groups.map((g): [string, Record<string, unknown>] => ['groups_overview', { group_id: g.id }]),
    ...sampleCat.surveys.filter((x) => x.sentOn).map((x): [string, Record<string, unknown>] => ['survey_results', { survey_id: x.id }]),
    ['survey_response_rates', {}], ['team_workload', {}], ['projects_overview', {}], ['project_tasks', {}], ['project_tasks', { unassigned: true }],
  ];
  for (const [tool, input] of sampleCalls) {
    const r = await sample.post<ExploreRunResult>('/insights/run', { tool, input });
    assert.equal(r.status, 200, `${tool} ${JSON.stringify(input)}`);
    const text = allStrings(r.body).join('\n');
    for (const s of demoSecrets) assert.ok(!text.includes(s), `sample private text in ${tool} ${JSON.stringify(input)}: ${s.slice(0, 40)}`);
    assertForAPerson(tool, input, r.body);
  }
});

test('dream timelines show a dream’s status as the app words it, never the stored code', async () => {
  const base = await serve();
  const sample = await demoDirector(base);
  const r = await sample.post<ExploreRunResult>('/insights/run', { tool: 'dream_timelines', input: {} });
  assert.equal(r.status, 200);
  const statuses = new Set(r.body.display!.table.rows.map((row) => row[3]));
  for (const code of ['active', 'achieved', 'on_hold', 'let_go']) assert.ok(!statuses.has(code), `${code} in ${[...statuses].join(', ')}`);
  assert.ok([...statuses].every((s) => ['Active', 'Living it', 'On hold', 'Let go'].includes(String(s))), [...statuses].join(', '));
});

test('the sample data is shared by every demo visitor: each sign-in has its own saved views and its own minute of runs', async () => {
  const base = await serve({ explore: { runsPerMinute: 2 } });
  const one = await demoDirector(base);
  const two = await demoDirector(base);
  const mine = await one.post<SavedView>('/insights/views', { name: 'Visitor one’s view', tool: 'projects_overview', input: {} });
  assert.equal(mine.status, 201);
  // Another visitor signed in as the same demo Director sees none of it, and cannot open, rename or remove it.
  assert.deepEqual((await two.get('/insights/views')).body, []);
  assert.equal((await two.get(`/insights/views/${mine.body.id}`)).status, 404);
  assert.equal((await two.patch(`/insights/views/${mine.body.id}`, { name: 'Taken' })).status, 404);
  assert.equal((await two.del(`/insights/views/${mine.body.id}`)).status, 404);
  assert.deepEqual((await one.get<SavedView[]>('/insights/views')).body.map((v) => v.name), ['Visitor one’s view']);
  // The session token is never stored with the view.
  const row = db.prepare('SELECT * FROM saved_views WHERE id = ?').get(mine.body.id) as Record<string, unknown>;
  assert.ok(typeof row.visitor === 'string' && (row.visitor as string).length === 32);
  const tokens = (db.prepare('SELECT token FROM auth_sessions').all() as { token: string }[]).map((t) => t.token);
  assert.ok(!tokens.some((t) => JSON.stringify(row).includes(t)), 'no session token in the row');
  // Views nobody has touched for a while go when the next sample view is saved; real-data views never do.
  db.prepare(`UPDATE saved_views SET updated_at = '2020-01-01T00:00:00.000Z' WHERE id = ?`).run(mine.body.id);
  const realOld = Number(db.prepare(`INSERT INTO saved_views (user_id, is_demo, name, tool, input, created_at, updated_at) VALUES (?, 0, 'Old real view', 'projects_overview', '{}', '2020-01-01', '2020-01-01')`).run(f.director).lastInsertRowid);
  assert.equal((await two.post('/insights/views', { name: 'Visitor two', tool: 'projects_overview', input: {} })).status, 201);
  assert.equal((await one.get(`/insights/views/${mine.body.id}`)).status, 404, 'the stale sample view is gone');
  assert.ok(db.prepare('SELECT 1 FROM saved_views WHERE id = ?').get(realOld), 'a real view is kept however old');
  // One visitor using up their runs for the minute does not hold up the next.
  for (let i = 0; i < 2; i++) assert.equal((await one.post('/insights/run', { tool: 'projects_overview', input: {} })).status, 200);
  assert.equal((await one.post('/insights/run', { tool: 'projects_overview', input: {} })).status, 429);
  assert.equal((await two.post('/insights/run', { tool: 'projects_overview', input: {} })).status, 200);
  db.prepare('DELETE FROM saved_views').run();
});

test('settings saved with the old word for "the coach’s dreamers now" keep working: rewritten at startup, and accepted in links', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { checkToolInput } = await import('../../server/insights/tools.ts');
  // A link made before the rename still runs, read as "assigned".
  assert.equal(checkToolInput('compare_cohorts', { measure: 'care_average', by: 'coach', coach_basis: 'caseload' }), null);
  assert.match(checkToolInput('compare_cohorts', { measure: 'care_average', by: 'coach', coach_basis: 'nonsense' }) ?? '', /coach_basis/);
  // A saved view holding the old value is rewritten when the database opens.
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dc-basis-')), 'old.db');
  const old = openDatabase(file);
  old.exec(`INSERT INTO users (id, email, name, role, password_hash, created_at) VALUES (1, 'd@x.test', 'D', 'director', 'x', '2026-01-01')`);
  old.prepare('INSERT INTO saved_views (user_id, is_demo, visitor, name, tool, input, created_at, updated_at) VALUES (1, 0, \'\', ?, ?, ?, ?, ?)')
    .run('By coach', 'compare_cohorts', JSON.stringify({ measure: 'care_average', by: 'coach', coach_basis: 'caseload' }), '2026-01-01', '2026-01-01');
  old.close();
  const again = openDatabase(file);
  const input = JSON.parse((again.prepare('SELECT input FROM saved_views').get() as { input: string }).input);
  assert.deepEqual(input, { measure: 'care_average', by: 'coach', coach_basis: 'assigned' });
  assert.equal(checkToolInput('compare_cohorts', input), null);
  again.close();
});
