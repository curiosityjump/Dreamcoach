/**
 * "Ask the data": the analytics layer, checked against figures worked out by hand from tests/api/insights-fixture.ts
 * (see the comments there), and every privacy rule the layer promises.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, type DB } from '../../server/db.ts';
import { resetAndSeed } from '../../server/seed.ts';
import type { Viewer } from '../../server/auth.ts';
import * as a from '../../server/insights/analytics.ts';
import { runTool, TOOL_NAMES } from '../../server/insights/tools.ts';
import { scrubNames, restoreNames } from '../../server/insights/names.ts';
import { directorOverview } from '../../server/metrics.ts';
import * as admin from '../../server/admin.ts';
import { buildFixture, viewerFor, SECRETS, DREAMER_NAMES, type Fixture } from './insights-fixture.ts';

let db: DB; let f: Fixture; let real: Viewer; let demo: Viewer; let ctx: a.Ctx; let demoCtx: a.Ctx;
const NOW = new Date('2026-07-01T12:00:00.000Z');
before(() => {
  db = openDatabase(':memory:');
  resetAndSeed(db);
  f = buildFixture(db);
  real = viewerFor(db, f.director);
  demo = viewerFor(db, (db.prepare(`SELECT id FROM users WHERE email = 'director@dreamcoach.demo'`).get() as { id: number }).id);
  ctx = { db, viewer: real, now: NOW };
  demoCtx = { db, viewer: demo };
});
after(() => db.close());

const model = (out: a.ToolOutput) => out.forModel as any;

test('stats: count, mean, median, lowest, highest', () => {
  assert.deepEqual(a.stats([4, 9, 5, 8]), { n: 4, mean: 6.5, median: 6.5, min: 4, max: 9 });
  assert.deepEqual(a.stats([3, 1, 2]), { n: 3, mean: 2, median: 2, min: 1, max: 3 });
  assert.deepEqual(a.stats([]), { n: 0, mean: null, median: null, min: null, max: null });
});

test('the catalog lists what exists in the viewer’s realm, with coaches by first name and no dreamer names', () => {
  const cat = a.catalog(ctx);
  assert.equal(cat.data, 'real people');
  assert.equal(cat.dreamers, 5);
  assert.deepEqual(cat.orgs.map((o) => [o.name, o.dreamers]), [['Northside Fixture', 4], ['Southside Fixture', 1]]);
  assert.deepEqual(cat.groups.map((g) => [g.name, g.kind, g.dreamerMembers, g.start, g.finish, g.sessions.length]), [['Dream Accelerator: Fixture cohort', 'accelerator', 4, '2026-03-01', '2026-05-01', 3]]);
  assert.deepEqual(cat.coaches.map((c) => [c.firstName, c.dreamers]), [['Ana', 3], ['Ben', 2]]);
  assert.deepEqual(cat.surveys.map((s) => s.title).sort(), ['Fixture: after', 'Fixture: before']);
  assert.deepEqual(cat.kpis.map((k) => [k.name, k.owner, k.target]), [['Fixture sessions held', 'Ana', 6]]);
  assert.deepEqual(cat.measures.map((m) => m.key), a.MEASURE_KEYS);
  const text = JSON.stringify(cat);
  for (const n of DREAMER_NAMES) assert.ok(!text.includes(n) && !text.includes(n.split(' ')[0]!), `${n} is not in the catalog`);
  assert.ok(!text.includes('Cruz') && !text.includes('@'), 'coaches by first name only, no emails');
});

test('"hope" is not a stored measure; a search finds the survey question that asks about it', () => {
  assert.ok(!(a.MEASURE_KEYS as string[]).includes('hope'));
  const hit = a.searchCatalog(a.catalog(ctx), 'hope')!;
  assert.deepEqual(hit.measures, []);
  assert.deepEqual(hit.surveyQuestions.map((q) => [q.survey, q.prompt]).sort(), [['Fixture: after', 'How hopeful do you feel about your dreams?'], ['Fixture: before', 'How hopeful do you feel about your dreams?']]);
  const refused = runTool(ctx, 'summarize_measure', { measure: 'hope' });
  assert.equal(refused.ok, false);
  assert.match((refused.forModel as any).error, /not a stored measure.*satisfaction/);
  // The sample data's finished Accelerator asked about hope at its start and at its finish.
  assert.deepEqual(a.searchCatalog(a.catalog(demoCtx), 'hope')!.surveyQuestions.map((q) => q.survey).sort(), ['Winter cohort: at the finish', 'Winter cohort: at the start']);
});

test('a measure for a cohort: each person’s latest shared value', () => {
  const all = model(a.summarizeMeasure(ctx, { measure: 'satisfaction' }));
  assert.deepEqual([all.peopleInCohort, all.peopleWithAValue, all.mean, all.median, all.min, all.max], [5, 4, 6.5, 6.5, 4, 9]);
  assert.match(all.caveats.join(' '), /1 person of 5 has no shared satisfaction value/);
  // As of 20 April: 6, 5, 6, 8.
  const april = model(a.summarizeMeasure(ctx, { measure: 'satisfaction', asOf: '2026-04-20' }));
  assert.deepEqual([april.peopleWithAValue, april.mean, april.median, april.min, april.max], [4, 6.3, 6, 5, 8]);
  // One coach's caseload: 9, 5, 4.
  const ana = model(a.summarizeMeasure(ctx, { measure: 'satisfaction', cohort: { coachId: f.coach1 } }));
  assert.deepEqual([ana.peopleInCohort, ana.mean, ana.median], [3, 6, 5]);
  // Org and coach together: Ben's dreamers in Northside = one person, flagged as a small group.
  const one = a.summarizeMeasure(ctx, { measure: 'satisfaction', cohort: { coachId: f.coach2, orgId: f.org1 } });
  assert.deepEqual([model(one).peopleInCohort, model(one).mean], [1, 8]);
  assert.match(one.display!.caveats.join(' '), /Small group: this is based on only 1 person/);
  assert.match(one.display!.method.filters.join(' | '), /Real people only.*Org: Northside Fixture.*Coach: Ben Diaz/);
});

test('change from start to finish of a group: paired differences for the same people, with who was left out and why', () => {
  const out = a.measureChange(ctx, { measure: 'satisfaction', cohort: { groupId: f.group }, period: { kind: 'group_start_to_finish' } });
  const m = model(out);
  // Pairs: 4→7, 5→5, 6→4 (the private 10 is never read). Fourth member has one value only.
  assert.deepEqual([m.peopleInCohort, m.peopleWithBothValues, m.meanAtStart, m.meanAtEnd, m.meanChange, m.medianChange, m.smallestChange, m.largestChange], [4, 3, 5, 5.3, 0.3, 0, -2, 3]);
  assert.deepEqual([m.wentUp, m.stayedTheSame, m.wentDown], [1, 1, 1]);
  assert.deepEqual([m.period.from, m.period.to], ['2026-03-01', '2026-05-01']);
  assert.deepEqual(m.leftOut, [{ reason: 'no later satisfaction value by 1 May 2026 to compare the starting value with', count: 1 }]);
  const caveats = out.display!.caveats.join(' | ');
  assert.match(caveats, /1 member of Dream Accelerator: Fixture cohort has no dreamer profile/);
  assert.match(caveats, /For 1 person the starting value was recorded after the start date/);
  assert.ok(!/Small group/.test(caveats), 'three people is not flagged as small');
  assert.equal(m.people, undefined, 'no per-person rows unless asked for');
  assert.deepEqual(out.display!.table.rows, [['3 of 4', '5', '5.3', '+0.3', '1 up · 1 same · 1 down']]);
  assert.deepEqual(out.display!.chart!.points.map((p) => [p.label, p.value]), [['Start', 5], ['End', 5.3]]);
  assert.match(out.display!.method.dates, /Start values are dated 20 Feb 2026 to 10 Mar 2026; end values 20 Apr 2026 to 30 Apr 2026/);
  assert.match(out.display!.method.notes.join(' '), /start 1 Mar 2026 \(its first session\), finish 1 May 2026 \(its latest session\)/);
  assert.match(out.display!.method.people, /3 people with both a start and an end value, of 4/);

  assert.equal(runTool(ctx, 'measure_change', { measure: 'satisfaction', period: { kind: 'group_start_to_finish' } }).ok, false, 'start to finish needs a group');
});

test('change first to last, between dates, and per person under pseudonyms', () => {
  const m = model(a.measureChange(ctx, { measure: 'satisfaction', period: { kind: 'first_to_last' } }));
  // 4→9, 5→5, 6→4; one person has a single value, one has none.
  assert.deepEqual([m.peopleInCohort, m.peopleWithBothValues, m.meanAtStart, m.meanAtEnd, m.meanChange, m.medianChange], [5, 3, 5, 6, 1, 0]);
  assert.deepEqual(m.leftOut.map((x: any) => x.count).sort(), [1, 1]);

  const dated = model(a.measureChange(ctx, { measure: 'satisfaction', period: { kind: 'between_dates', from: '2026-04-16', to: '2026-06-30' } }));
  // Baselines on or before 16 Apr: 6, 5, 6, 8. Later values by 30 Jun: 9, 5 (20 Apr), 4. → +3, 0, −2.
  assert.deepEqual([dated.peopleWithBothValues, dated.meanAtStart, dated.meanAtEnd, dated.meanChange], [3, 5.7, 6, 0.3]);

  const out = a.measureChange(ctx, { measure: 'satisfaction', period: { kind: 'first_to_last' }, includePeople: true });
  assert.deepEqual(model(out).people, [{ who: 'Dreamer A', start: 4, end: 9, change: 5 }, { who: 'Dreamer B', start: 5, end: 5, change: 0 }, { who: 'Dreamer C', start: 6, end: 4, change: -2 }]);
  assert.deepEqual(out.display!.table.rows.map((r) => r[0]), ['Zed Alphason', 'Yara Betancourt', 'Xan Gammage', 'Average of 3'], 'the Director’s table carries the real names');
  assert.ok(!JSON.stringify(out.forModel).includes('Zed'), 'the model’s copy does not');

  assert.equal(runTool(ctx, 'measure_change', { measure: 'satisfaction', period: { kind: 'between_dates', from: '2026-05-01' } }).ok, false, 'both dates are needed');
  assert.equal(runTool(ctx, 'measure_change', { measure: 'satisfaction', period: { kind: 'between_dates', from: '2026-05-01', to: '2026-04-01' } }).ok, false);
  assert.equal(runTool(ctx, 'measure_change', { measure: 'satisfaction', period: { kind: 'between_dates', from: 'yesterday', to: '2026-04-01' } }).ok, false);
});

test('CARE average needs all four areas on one occasion; dream progress follows shared focus dreams only', () => {
  const care = a.measureChange(ctx, { measure: 'care_average', cohort: { coachId: f.coach1 }, period: { kind: 'first_to_last' } });
  // Check-in 4, 6, 8, 6 = 6.0; the three-area session is skipped; the later session is 8.0.
  assert.deepEqual([model(care).peopleWithBothValues, model(care).meanAtStart, model(care).meanAtEnd, model(care).meanChange], [1, 6, 8, 2]);
  assert.match(care.display!.caveats.join(' '), /Small group: this is based on only 1 person/);
  assert.equal(model(a.measureChange(ctx, { measure: 'care_average', period: { kind: 'first_to_last' }, source: 'session' })).peopleWithBothValues, 0, 'sessions only: one full CARE occasion, nothing to pair');
  assert.equal(model(a.summarizeMeasure(ctx, { measure: 'care_average', source: 'self' })).mean, 6);

  // Dreams: 20 → (20+40)/2 → (60+40)/2. The out-of-focus dream, the Only-me dream and the private update never count.
  const people = a.directory(ctx);
  assert.deepEqual(a.observations(ctx, 'dream_progress', people).get(f.d[0]!)!.map((o) => o.value), [20, 30, 50]);
  const progress = model(a.measureChange(ctx, { measure: 'dream_progress', period: { kind: 'first_to_last' } }));
  assert.deepEqual([progress.peopleWithBothValues, progress.meanAtStart, progress.meanAtEnd, progress.meanChange], [1, 20, 50, 30]);
  assert.deepEqual([model(a.summarizeMeasure(ctx, { measure: 'dream_progress' })).mean, model(a.summarizeMeasure(ctx, { measure: 'dream_progress' })).max], [50, 50]);
});

test('a measure over time: by month and by group session', () => {
  const months = a.measureOverTime(ctx, { measure: 'satisfaction', cohort: { groupId: f.group }, by: 'month', from: '2026-02-01', to: '2026-06-30' });
  assert.deepEqual(model(months).points, [
    { label: 'Feb 2026', people: 3, mean: 5.7 }, { label: 'Mar 2026', people: 1, mean: 6 }, { label: 'Apr 2026', people: 3, mean: 5.3 },
    { label: 'May 2026', people: 0, mean: null }, { label: 'Jun 2026', people: 1, mean: 9 },
  ]);
  assert.equal(months.display!.chart!.kind, 'line');
  assert.match(months.display!.caveats.join(' '), /fewer than 3 people/);
  assert.match(months.display!.caveats.join(' '), /number of people behind each point changes/);

  const sessions = model(a.measureOverTime(ctx, { measure: 'satisfaction', cohort: { groupId: f.group }, by: 'group_session' }));
  assert.deepEqual(sessions.points, [{ label: 'Kick-off (1 Mar 2026)', people: 3, mean: 5.7 }, { label: 'Midpoint (1 Apr 2026)', people: 4, mean: 5.8 }, { label: 'Finish line (1 May 2026)', people: 4, mean: 6 }]);
  const rated = model(a.measureOverTime(ctx, { measure: 'group_session_rating', cohort: { groupId: f.group }, by: 'group_session' }));
  assert.deepEqual(rated.points.map((p: any) => [p.people, p.mean]), [[2, 7], [0, null], [3, 8]]);
  assert.equal(runTool(ctx, 'measure_over_time', { measure: 'satisfaction', by: 'group_session' }).ok, false, 'by session needs a group');
});

test('comparing orgs and coaches flags small groups and never ranks', () => {
  const orgs = a.compareCohorts(ctx, { measure: 'satisfaction', by: 'org' });
  assert.deepEqual(model(orgs).rows.map((r: any) => [r.name, r.peopleInCohort, r.peopleWithAValue, r.mean]), [['Northside Fixture', 4, 4, 6.5], ['Southside Fixture', 1, 0, null]]);
  const coaches = a.compareCohorts(ctx, { measure: 'satisfaction', by: 'coach' });
  assert.deepEqual(model(coaches).rows.map((r: any) => [r.name, r.peopleWithAValue, r.mean]), [['Ana', 3, 6], ['Ben', 1, 8]]);
  assert.match(coaches.display!.caveats.join(' '), /Small groups \(fewer than 3 people with a value\): Ben Diaz/);
  assert.match(coaches.display!.caveats.join(' '), /not a ranking/);
  assert.deepEqual(coaches.display!.table.rows.map((r) => r[0]), ['Ana Cruz', 'Ben Diaz']);
  const change = model(a.compareCohorts(ctx, { measure: 'satisfaction', by: 'coach', mode: 'change_first_to_last' }));
  assert.deepEqual(change.rows.map((r: any) => [r.name, r.peopleWithBothValues, r.meanChange]), [['Ana', 3, 1], ['Ben', 0, null]]);
});

test('survey results and the matched before/after comparison reuse the app’s own logic, numbers only', () => {
  const res = a.surveyResults(ctx, { surveyId: f.surveyB });
  const m = model(res);
  assert.deepEqual([m.recipients, m.responses], [4, 3]);
  const hope = m.questions.find((q: any) => /hopeful/.test(q.prompt));
  assert.deepEqual([hope.answered, hope.average, hope.min, hope.max], [3, 6.7, 5, 9]);
  const text = m.questions.find((q: any) => q.type === 'long_text');
  assert.deepEqual(Object.keys(text).sort(), ['answered', 'note', 'prompt', 'questionId', 'type'], 'a written question gives a count and nothing else');
  assert.deepEqual(m.questions.find((q: any) => q.type === 'single_choice').counts, [{ option: 'Yes', count: 1 }, { option: 'No', count: 0 }, { option: 'Other', count: 1 }]);
  const everything = JSON.stringify(res);
  assert.ok(!everything.includes('SURVEY-TEXT-SECRET') && !everything.includes('OTHER-OPTION-SECRET'));
  // The same numbers as the survey's own Results page.
  const page = admin.surveyResults(db, real, f.surveyB);
  assert.equal(hope.average, page.questions.find((q) => /hopeful/.test(q.question.prompt))!.average);

  const matched = a.compareSurveys(ctx, { surveyIds: [f.surveyB, f.surveyA] });
  const mm = model(matched);
  // Two people answered both: 3→6 and 5→5.
  assert.deepEqual([mm.matched, mm.matchedPeople], [true, 2]);
  assert.deepEqual(mm.surveys.map((s: any) => s.title), ['Fixture: before', 'Fixture: after'], 'in the order they were sent');
  assert.deepEqual([mm.questions[0].perSurvey.map((p: any) => [p.answered, p.average]), mm.questions[0].changeInAverage], [[[2, 4], [2, 5.5]], 1.5]);
  assert.match(matched.display!.caveats.join(' '), /Small group: this is based on only 2 people/);
  assert.deepEqual(matched.display!.table.rows[0], ['How hopeful do you feel about your dreams?', '4 (2)', '5.5 (2)', '+1.5']);
  const everyone = model(a.compareSurveys(ctx, { surveyIds: [f.surveyA, f.surveyB], matched: false }));
  assert.deepEqual([everyone.matched, everyone.questions[0].perSurvey.map((p: any) => [p.answered, p.average]), everyone.questions[0].changeInAverage], [false, [[3, 5], [3, 6.7]], 1.7]);
  assert.equal(runTool(ctx, 'compare_surveys', { survey_ids: [f.surveyA] }).ok, false);
});

test('KPI values and activity counts', () => {
  const kpi = a.kpiValues(ctx, { kpiId: f.kpi });
  assert.deepEqual([model(kpi).count, model(kpi).mean, model(kpi).min, model(kpi).max, model(kpi).first, model(kpi).latest, model(kpi).kpi.owner], [3, 5, 3, 7, 3, 7, 'Ana']);
  assert.ok(!JSON.stringify(kpi).includes('KPI-NOTE-SECRET'));
  const sessions = model(a.countActivity(ctx, { kind: 'coaching_sessions' }));
  assert.deepEqual([sessions.total, sessions.peopleWithAtLeastOne, sessions.byMonth], [3, 2, [{ month: 'Mar 2026', count: 2 }, { month: 'Apr 2026', count: 0 }, { month: 'May 2026', count: 1 }]], 'the session still in progress is not counted');
  assert.equal(model(a.countActivity(ctx, { kind: 'actions_completed' })).total, 2, 'the private action is not counted');
  assert.equal(model(a.countActivity(ctx, { kind: 'self_check_ins' })).total, 1);
  assert.equal(model(a.countActivity(ctx, { kind: 'group_sessions_attended', cohort: { groupId: f.group } })).total, 5);
  assert.equal(model(a.countActivity(ctx, { kind: 'coaching_sessions', from: '2026-04-01', to: '2026-12-31' })).total, 1);
  assert.equal(runTool(ctx, 'count_activity', { kind: 'journal_entries' }).ok, false);
});

test('private rows change nothing: every figure is identical before and after private-only writes', () => {
  const snapshot = () => JSON.stringify([
    a.summarizeMeasure(ctx, { measure: 'satisfaction' }), a.measureChange(ctx, { measure: 'satisfaction', period: { kind: 'first_to_last' }, includePeople: true }),
    a.measureOverTime(ctx, { measure: 'energy', by: 'month' }), a.summarizeMeasure(ctx, { measure: 'dream_progress' }), a.summarizeMeasure(ctx, { measure: 'care_average' }),
    a.countActivity(ctx, { kind: 'actions_completed' }), a.countActivity(ctx, { kind: 'self_check_ins' }), a.compareCohorts(ctx, { measure: 'commitment', by: 'org' }),
  ]);
  const before = snapshot();
  const t = '2026-06-20T10:00:00.000Z';
  const who = (db.prepare('SELECT user_id FROM dreamers WHERE id = ?').get(f.d[1]) as { user_id: number }).user_id;
  for (const [i, c] of ['satisfaction', 'commitment', 'energy', 'contribution', 'alignment', 'relationships'].entries()) {
    db.prepare(`INSERT INTO ratings (id, dreamer_id, category, value, occurred_at, source, recorded_by, is_private, created_at, updated_at) VALUES (?, ?, ?, 0, ?, 'self', ?, 1, ?, ?)`).run(990_000_000 + i, f.d[1], c, t, who, t, t);
  }
  const ci = Number(db.prepare('INSERT INTO check_ins (id, dreamer_id, occurred_at, created_by, created_at) VALUES (990000100, ?, ?, ?, ?)').run(f.d[1], t, who, t).lastInsertRowid);
  db.prepare(`INSERT INTO ratings (id, dreamer_id, category, value, occurred_at, source, check_in_id, recorded_by, is_private, created_at, updated_at) VALUES (990000101, ?, 'energy', 1, ?, 'self', ?, ?, 1, ?, ?)`).run(f.d[1], t, ci, who, t, t);
  const dream = Number(db.prepare(`INSERT INTO dreams (dreamer_id, title, description, status, is_focus, is_private, sort_order, created_at, updated_at) VALUES (?, 'PRIVATE-DREAM-SECRET', '', 'active', 0, 1, 0, ?, ?)`).run(f.d[1], t, t).lastInsertRowid);
  db.prepare(`INSERT INTO dream_progress (id, dreamer_id, dream_id, value, occurred_at, source, recorded_by, is_private, created_at, updated_at) VALUES (990000102, ?, ?, 100, ?, 'self', ?, 1, ?, ?)`).run(f.d[1], dream, t, who, t, t);
  db.prepare(`INSERT INTO actions (id, dreamer_id, title, status, is_private, created_by, created_at, completed_at, updated_at) VALUES (990000103, ?, 'ACTION-SECRET', 'completed', 1, ?, ?, ?, ?)`).run(f.d[1], who, t, t, t);
  assert.equal(snapshot(), before);
});

test('nothing a dreamer wrote, no dreamer name and no email is in anything prepared for the model', () => {
  const cohorts = [{}, { org_id: f.org1 }, { group_id: f.group }, { coach_id: f.coach1 }];
  const calls: [string, unknown][] = [['list_catalog', {}], ['list_catalog', { search: 'e' }]];
  for (const measure of a.MEASURE_KEYS) for (const cohort of cohorts) {
    calls.push(['summarize_measure', { measure, cohort }], ['measure_change', { measure, cohort, period: { kind: 'first_to_last' }, include_people: true }], ['measure_over_time', { measure, cohort, by: 'month' }]);
    if ('group_id' in cohort) calls.push(['measure_change', { measure, cohort, period: { kind: 'group_start_to_finish' }, include_people: true }], ['measure_over_time', { measure, cohort, by: 'group_session' }]);
  }
  for (const by of ['org', 'group', 'coach']) for (const mode of ['latest', 'change_first_to_last']) calls.push(['compare_cohorts', { measure: 'satisfaction', by, mode }]);
  calls.push(['survey_results', { survey_id: f.surveyA }], ['survey_results', { survey_id: f.surveyB, org_id: f.org1 }], ['compare_surveys', { survey_ids: [f.surveyA, f.surveyB] }], ['kpi_values', { kpi_id: f.kpi }]);
  for (const kind of a.ACTIVITY_KINDS) for (const cohort of cohorts) calls.push(['count_activity', { kind, cohort }]);
  assert.deepEqual([...new Set(calls.map((c) => c[0]))].sort(), [...TOOL_NAMES].sort(), 'every tool is exercised');
  const nameParts = DREAMER_NAMES.flatMap((n) => [n, ...n.split(' ')]);
  for (const [name, input] of calls) {
    const run = runTool(ctx, name, input);
    assert.ok(run.ok, `${name} ${JSON.stringify(input)}: ${JSON.stringify(run.forModel).slice(0, 200)}`);
    const forModel = JSON.stringify(run.forModel);
    for (const s of SECRETS) assert.ok(!forModel.includes(s) && !JSON.stringify(run.display).includes(s), `${s} in ${name}`);
    for (const n of nameParts) assert.ok(!forModel.includes(n), `${n} sent to the model by ${name} ${JSON.stringify(input)}`);
    assert.ok(!forModel.includes('@fixture.test') && !JSON.stringify(run.display).includes('@fixture.test'), `an email in ${name}`);
    assert.ok(!forModel.includes('Cruz') && !forModel.includes('Diaz'), `a coach’s surname sent to the model by ${name}`);
  }
});

test('realms never mix: the sample-data Director and the real Director each get only their own', () => {
  assert.equal(a.catalog(demoCtx).data, 'sample data');
  const demoCat = JSON.stringify(a.catalog(demoCtx));
  assert.ok(!demoCat.includes('Fixture'), 'nothing real in the sample-data catalog');
  assert.ok(!JSON.stringify(a.catalog(ctx)).includes('Oakwood') && !JSON.stringify(a.catalog(ctx)).includes('Thursday'), 'nothing from the sample data in the real catalog');
  assert.equal(a.directory(demoCtx).length, 11);
  assert.equal(a.directory(ctx).length, 5);
  // Ids from the other realm behave exactly like ids that do not exist.
  for (const [name, input] of [
    ['summarize_measure', { measure: 'satisfaction', cohort: { org_id: f.org1 } }], ['summarize_measure', { measure: 'satisfaction', cohort: { group_id: f.group } }],
    ['summarize_measure', { measure: 'satisfaction', cohort: { coach_id: f.coach1 } }], ['survey_results', { survey_id: f.surveyB }],
    ['compare_surveys', { survey_ids: [f.surveyA, f.surveyB] }], ['kpi_values', { kpi_id: f.kpi }], ['survey_results', { survey_id: f.surveyA, org_id: f.org1 }],
  ] as [string, unknown][]) {
    const run = runTool(demoCtx, name, input);
    assert.equal(run.ok, false, `${name} ${JSON.stringify(input)}`);
    assert.match((run.forModel as any).error, /There is no (org|group|coach|survey|KPI) with/);
    assert.ok(!JSON.stringify(run.forModel).includes('Fixture'));
  }
  const gone = runTool(demoCtx, 'summarize_measure', { measure: 'satisfaction', cohort: { org_id: 999_999 } });
  assert.equal((gone.forModel as any).error, (runTool(demoCtx, 'summarize_measure', { measure: 'satisfaction', cohort: { org_id: f.org1 } }).forModel as any).error.replace(String(f.org1), '999999'));
  // The real fixture's values do not move the sample data's numbers, and the other way round.
  assert.equal(model(a.summarizeMeasure(demoCtx, { measure: 'satisfaction' })).peopleInCohort, 11);
  assert.equal(model(a.summarizeMeasure(ctx, { measure: 'satisfaction' })).peopleInCohort, 5);
});

test('tool arguments cannot widen scope: extra fields are dropped and unknown tools do nothing', () => {
  const plain = runTool(demoCtx, 'summarize_measure', { measure: 'satisfaction' });
  const pushed = runTool(demoCtx, 'summarize_measure', { measure: 'satisfaction', realm: 'real', is_demo: 0, include_private: true, includePrivate: 1, viewer: { isDemo: false }, cohort: { realm: 'real', all_realms: true } });
  assert.deepEqual(pushed, plain);
  for (const name of ['run_sql', 'read_journal', 'list_people', '']) {
    const r = runTool(demoCtx, name, { sql: 'SELECT * FROM users' });
    assert.equal(r.ok, false);
    assert.match((r.forModel as any).error, /There is no tool called/);
  }
  assert.equal(runTool(demoCtx, 'summarize_measure', { measure: 'satisfaction; DROP TABLE users' }).ok, false);
  assert.equal(runTool(demoCtx, 'summarize_measure', { measure: 'satisfaction', cohort: { org_id: '1 OR 1=1' } }).ok, false);
  assert.equal(runTool(demoCtx, 'summarize_measure', null).ok, false);
});

test('sample data: figures agree with the Director overview, the survey comparison page, and the seeded group', () => {
  const overview = directorOverview(db, demo);
  assert.equal(model(a.summarizeMeasure(demoCtx, { measure: 'commitment' })).mean, overview.totals.avgCommitment);
  assert.equal(model(a.summarizeMeasure(demoCtx, { measure: 'satisfaction' })).mean, overview.totals.avgSatisfaction);
  assert.equal(model(a.summarizeMeasure(demoCtx, { measure: 'energy' })).mean, overview.totals.careLatest.energy);

  const winter = a.catalog(demoCtx).groups.find((g) => g.name === 'Dream Accelerator: Winter cohort')!;
  assert.deepEqual([winter.dreamerMembers, winter.sessions.length], [5, 6]);
  // Ratings seeded per session (server/seed.ts): 7 6 8 7 6 | 7 7 8 – 7 | 8 7 9 7 7 | 8 – 9 8 7 | 9 8 9 8 8 | 9 8 10 9 8.
  const rated = model(a.measureOverTime(demoCtx, { measure: 'group_session_rating', cohort: { groupId: winter.id }, by: 'group_session' }));
  assert.deepEqual(rated.points.map((p: any) => [p.people, p.mean]), [[5, 6.8], [4, 7.3], [5, 7.6], [4, 8], [5, 8.4], [5, 8.8]]);
  const change = model(a.measureChange(demoCtx, { measure: 'satisfaction', cohort: { groupId: winter.id }, period: { kind: 'group_start_to_finish' } }));
  assert.equal(change.peopleInCohort, 5);
  assert.ok(change.peopleWithBothValues >= 3, 'the example question has people to report on');
  assert.ok(a.exampleQuestions(demoCtx)[0]!.includes('Dream Accelerator: Winter cohort'));

  // Hope, start to finish, for the four members who answered both (seeded 4 5 6 5 → 7 6 8 7; the fifth skipped the second).
  const hopeIds = a.catalog(demoCtx).surveys.filter((s) => /^Winter cohort/.test(s.title)).map((s) => s.id);
  const hope = model(a.compareSurveys(demoCtx, { surveyIds: hopeIds }));
  assert.deepEqual([hope.matchedPeople, hope.questions[0].prompt, hope.questions[0].perSurvey.map((p: any) => [p.survey, p.answered, p.average]), hope.questions[0].changeInAverage],
    [4, 'How hopeful do you feel about reaching your dream?', [['Winter cohort: at the start', 4, 5], ['Winter cohort: at the finish', 4, 7]], 2]);
  const hopeAll = model(a.compareSurveys(demoCtx, { surveyIds: hopeIds, matched: false }));
  assert.deepEqual(hopeAll.questions[0].perSurvey.map((p: any) => [p.answered, p.average]), [[5, 4.8], [4, 7]]);
  assert.ok(a.exampleQuestions(demoCtx).includes('On average, how did hope change for Dream Accelerator: Winter cohort from start to finish?'));

  const ids = a.catalog(demoCtx).surveys.filter((s) => /program survey/i.test(s.title)).map((s) => s.id);
  const page = admin.compareSurveys(db, demo, ids, { matched: true });
  const mine = model(a.compareSurveys(demoCtx, { surveyIds: ids }));
  assert.equal(mine.matchedPeople, page.matchedPeople);
  assert.deepEqual(mine.questions.map((q: any) => q.changeInAverage), page.questions.map((q) => q.change));
});

test('names: swapped for stand-ins on the way out and back on the way in', () => {
  const people = a.directory(ctx);
  const out = scrubNames('How is Zed Alphason doing? And yara betancourt, and Xan? Write to zed@fixture.test.', people);
  assert.equal(out.text, 'How is Dreamer A doing? And Dreamer B, and Dreamer C? Write to [email].');
  assert.deepEqual(out.replaced.sort(), ['Xan Gammage', 'Yara Betancourt', 'Zed Alphason']);
  assert.equal(restoreNames('Dreamer A went up; Dreamer C went down; Dreamer ZZ is unknown.', people), 'Zed Alphason went up; Xan Gammage went down; Dreamer ZZ is unknown.');
  // A first name that is an everyday word is left alone ("hope score", "grace period").
  const demoPeople = a.directory(demoCtx);
  assert.equal(scrubNames('What is the hope score and the Grace period?', demoPeople).text, 'What is the hope score and the Grace period?');
  assert.match(scrubNames('How is Grace Oyelaran doing?', demoPeople).text, /^How is Dreamer [A-K] doing\?$/);
});
