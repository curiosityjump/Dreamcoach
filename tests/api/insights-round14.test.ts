/**
 * "Ask the data", evaluation round 14. Every expected figure below is worked out by hand from tests/api/insights-fixture.ts
 * plus the additions in `before`. The clock is fixed at Friday 4 Dec 2026 12:00 UTC (the Director's own day, offset 0;
 * the KPI week started Monday 30 Nov).
 *  - KPIs: a share (unit %) or a weekly value below target is a gap in its own unit, never "N more by <date>" (r14q04);
 *    whether the app records what a KPI counts at all (r14q06); values outside a run are not part of it (r14q08);
 *  - projects_overview shows the critical count it reasons about (r14q10); team_workload names who has the most open
 *    tasks by count (r14q11);
 *  - survey_response_rates: per-org rates on the surveys sent to everyone, and on closed surveys only (r14q14);
 *  - compare_cohorts (change): who went down within each row, and the rows on coaches' readings only (r14q17);
 *  - person_measure_history: each step with the value before it and its source, each source's own path (r14q18);
 *  - the people-count check for themes in shared writing (r14q20);
 *  - count_activity self_check_ins: the share counting sessions too, and without paused people (r14q21);
 *  - person_overview: falls along a measure's path; "since the last one-on-one" starts when it ended (r14q22);
 *  - one_on_one_gaps: a neutral order by name (r14q24); the prompt carries the round 14 rules.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, type DB } from '../../server/db.ts';
import { resetAndSeed } from '../../server/seed.ts';
import * as a from '../../server/insights/analytics.ts';
import { runTool } from '../../server/insights/tools.ts';
import { SYSTEM_PROMPT, writingPeopleCheck } from '../../server/insights/ask.ts';
import { fallsOf, pathShapeOf } from '../../server/insights/teamData.ts';
import { displayForPerson, FOR_THE_AI } from '../../server/insights/forPerson.ts';
import { buildFixture, viewerFor, type Fixture } from './insights-fixture.ts';

const NOW = new Date('2026-12-04T12:00:00.000Z');
let db: DB; let f: Fixture; let ctx: a.Ctx;
const ids: Record<string, number> = {};

const run = (c: a.Ctx, name: string, input: unknown) => { const r = runTool(c, name, input); assert.ok(r.ok, JSON.stringify(r.forModel)); return r; };
const m = (r: { forModel: unknown }) => JSON.parse(JSON.stringify(r.forModel)) as any;
const at = (day: string, time = '15:00:00') => `${day}T${time}.000Z`;
const plainForPerson = (out: { display: any }) => {
  const d = displayForPerson(out.display);
  for (const t of [...d.caveats, ...d.method.notes]) assert.doesNotMatch(t, FOR_THE_AI, t);
};

/**
 * Added to the base fixture (Ana Cruz coaches Zed, Yara, Xan; Ben Diaz coaches Wilhelmina, Vee; Northside Fixture =
 * Zed, Yara, Xan, Wilhelmina; Southside Fixture = Vee; satisfaction from one-on-ones: Zed 4, 6, 7, 9; Yara 5, 5;
 * Xan 6, 4; Wilhelmina 8; surveys "Fixture: before" (Zed, Yara, Xan answered) and "Fixture: after" (Zed, Yara,
 * Wilhelmina answered, Vee did not), both closed).
 *  - Wilhelmina is paused. Yara's own self check-in on 1 Jun rates satisfaction 3. Xan has a one-on-one on 10 Jun.
 *  - "R14 Energy" (no org, Ana's, joined 1 Aug). Energy: 3 (one-on-one 1 Sep, Ana), 4 (self 10 Sep), 6 (one-on-one 6 Oct),
 *    5 (self 26 Oct), 5 (one-on-one 3 Nov, 15:00 to 16:00). Entries: 3 Nov 15:00:00 (written as the one-on-one began,
 *    stored without milliseconds) and 3 Nov 18:00.
 *  - Survey "R14 everyone", open, sent 1 Sep to all six real dreamers: answered by Zed, Yara, Wilhelmina and Vee.
 *  - KPIs of Ana: "R14 notes on time" (%, weekly, target 90): 74 on Wed 2 Dec; "R14 sessions" (sessions, weekly, target
 *    5): 3 on 2 Dec; "R14 shadowed" (sessions, quarterly, target 3, "Sessions where a new coach sat in with me"): 2 on
 *    20 Nov; "R14 run" (weekly, target 6): 7 (2 Nov), 4 (9 Nov), 7 (16 Nov), 8 (23 Nov).
 *  - Project "R14 board": "Choose a speaker" (Ana, critical, deadline 30 Nov), "Book the room" (Ana), "Draft" (Ben).
 */
before(() => {
  db = openDatabase(':memory:');
  resetAndSeed(db);
  f = buildFixture(db);
  ctx = { db, viewer: viewerFor(db, f.director), now: NOW };
  const [ana, ben, dana] = [f.coach1, f.coach2, f.director];
  const program = (db.prepare('SELECT program_id FROM dreamers WHERE id = ?').get(f.d[0]) as { program_id: number }).program_id;
  let rid = 950_000_000;
  db.prepare(`UPDATE dreamers SET status = 'paused' WHERE id = ?`).run(f.d[3]);
  const session = (dreamer: number, coach: number, day: string) => Number(db.prepare(`INSERT INTO coaching_sessions (dreamer_id, coach_user_id, status, occurred_at, completed_at, notes, focus, created_at, updated_at) VALUES (?, ?, 'completed', ?, ?, '', '', ?, ?)`).run(dreamer, coach, at(day), at(day, '16:00:00'), at(day), at(day)).lastInsertRowid);
  const checkIn = (dreamer: number, user: number, day: string) => Number(db.prepare('INSERT INTO check_ins (id, dreamer_id, occurred_at, created_by, created_at) VALUES (?, ?, ?, ?, ?)').run(++rid, dreamer, at(day), user, at(day)).lastInsertRowid);
  const rate = (dreamer: number, category: string, day: string, value: number, o: { self?: number; session?: number; by: number }) => db.prepare(`INSERT INTO ratings (id, dreamer_id, category, value, occurred_at, source, session_id, check_in_id, recorded_by, is_private, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`)
    .run(++rid, dreamer, category, value, at(day), o.self ? 'self' : 'session', o.session ?? null, o.self ?? null, o.by, at(day), at(day));
  rate(f.d[1]!, 'satisfaction', '2026-06-01', 3, { self: checkIn(f.d[1]!, f.users[1]!, '2026-06-01'), by: f.users[1]! });
  session(f.d[2]!, ana, '2026-06-10');

  const u = Number(db.prepare(`INSERT INTO users (email, password_hash, name, role, created_at, views, is_demo) VALUES ('r14.energy@fixture.test', 'x', 'R14 Energy', 'dreamer', ?, '["dreamer"]', 0)`).run(at('2026-08-01')).lastInsertRowid);
  const d = Number(db.prepare(`INSERT INTO dreamers (user_id, coach_user_id, program_id, status, joined_on, about) VALUES (?, ?, ?, 'active', '2026-08-01', '')`).run(u, ana, program).lastInsertRowid);
  ids.energy = d; ids.energyUser = u;
  rate(d, 'energy', '2026-09-01', 3, { session: session(d, ana, '2026-09-01'), by: ana });
  rate(d, 'energy', '2026-09-10', 4, { self: checkIn(d, u, '2026-09-10'), by: u });
  rate(d, 'energy', '2026-10-06', 6, { session: session(d, ana, '2026-10-06'), by: ana });
  rate(d, 'energy', '2026-10-26', 5, { self: checkIn(d, u, '2026-10-26'), by: u });
  rate(d, 'energy', '2026-11-03', 5, { session: session(d, ana, '2026-11-03'), by: ana });
  const journal = (body: string, iso: string) => db.prepare(`INSERT INTO journal_entries (dreamer_id, body, occurred_at, is_private, source, author_id, created_at, updated_at) VALUES (?, ?, ?, 0, 'self', ?, ?, ?)`).run(d, body, iso, u, iso, iso);
  journal('R14 written as the one-on-one began', '2026-11-03T15:00:00Z');
  journal('R14 written that evening', at('2026-11-03', '18:00:00'));

  const sent = at('2026-09-01', '09:00:00');
  const sid = Number(db.prepare(`INSERT INTO surveys (title, description, status, anonymous, is_demo, created_by, created_at, updated_at, sent_at) VALUES ('R14 everyone', '', 'open', 0, 0, ?, ?, ?, ?)`).run(dana, sent, sent, sent).lastInsertRowid);
  const recipients: [number, number | null, boolean][] = [[f.users[0]!, f.org1, true], [f.users[1]!, f.org1, true], [f.users[2]!, f.org1, false], [f.users[3]!, f.org1, true], [f.users[4]!, f.org2, true], [u, null, false]];
  for (const [user, org, did] of recipients) db.prepare('INSERT INTO survey_recipients (survey_id, user_id, org_id, sent_at, submitted_at) VALUES (?, ?, ?, ?, ?)').run(sid, user, org, sent, did ? at('2026-09-02') : null);

  const kpi = (name: string, description: string, unit: string, cadence: string, target: number, values: [string, number][]) => {
    const id = Number(db.prepare(`INSERT INTO kpis (user_id, role, name, description, unit, direction, target, cadence, created_by, created_at, updated_at) VALUES (?, 'coach', ?, ?, ?, 'up', ?, ?, ?, ?, ?)`).run(ana, name, description, unit, target, cadence, ana, at('2026-09-01'), at('2026-09-01')).lastInsertRowid);
    for (const [day, v] of values) db.prepare(`INSERT INTO kpi_entries (kpi_id, value, note, occurred_at, source, created_by, created_at) VALUES (?, ?, '', ?, 'self', ?, ?)`).run(id, v, at(day), ana, at(day));
    return id;
  };
  ids.share = kpi('R14 notes on time', 'Share of sessions with notes written up within a day.', '%', 'weekly', 90, [['2026-11-25', 70], ['2026-12-02', 74]]);
  ids.weeklyCount = kpi('R14 sessions', 'One-on-one coaching sessions completed in the week.', 'sessions', 'weekly', 5, [['2026-11-25', 4], ['2026-12-02', 3]]);
  ids.shadowed = kpi('R14 shadowed', 'Sessions where a new coach sat in with me, or I sat in with them.', 'sessions', 'quarterly', 3, [['2026-09-20', 1], ['2026-11-20', 2]]);
  ids.run = kpi('R14 run', '', '', 'weekly', 6, [['2026-11-02', 7], ['2026-11-09', 4], ['2026-11-16', 7], ['2026-11-23', 8]]);

  const p = Number(db.prepare(`INSERT INTO projects (name, description, color, is_demo, created_by, created_at) VALUES ('R14 board', '', 'teal', 0, ?, ?)`).run(dana, at('2026-11-01')).lastInsertRowid);
  const todo = Number(db.prepare(`INSERT INTO project_columns (project_id, name, position, is_done) VALUES (?, 'To do', 0, 0)`).run(p).lastInsertRowid);
  db.prepare(`INSERT INTO project_columns (project_id, name, position, is_done) VALUES (?, 'Done', 1, 1)`).run(p);
  const task = (title: string, who: number, pos: number, priority: string, due: string | null, kind: string) => db.prepare(`INSERT INTO tasks (project_id, column_id, title, assignee_id, due_on, due_kind, priority, labels, checklist, position, created_by, created_at, updated_at, completed_at) VALUES (?, ?, ?, ?, ?, ?, ?, '[]', '[]', ?, ?, ?, ?, NULL)`).run(p, todo, title, who, due, kind, priority, pos, dana, at('2026-11-01'), at('2026-11-01'));
  task('Choose a speaker', ana, 0, 'urgent', '2026-11-30', 'deadline');
  task('Book the room', ana, 1, 'normal', null, 'target');
  task('Draft', ben, 2, 'normal', null, 'target');
});
after(() => db.close());

test('KPIs: a share or a weekly value below target is a gap in its unit; a quarterly count keeps "N more by" (r14q04)', () => {
  const share = m(run(ctx, 'kpi_values', { kpi_id: ids.share })).currentPeriod;
  // 74% logged Wed 2 Dec, this week (30 Nov to 6 Dec): 90 − 74 = 16 percentage points.
  assert.equal(share.toReachTheTargetThisPeriod, undefined);
  assert.deepEqual([share.belowTheTarget.gap, share.belowTheTarget.unit], [16, 'percentage points']);
  assert.match(share.belowTheTarget.words, /^The latest value \(74%\) is 16 percentage points below the target of 90%\. .*never “16 more by 6 Dec 2026”/);
  // A weekly count: 3 against 5, the week's one figure, so 2 sessions below, not "2 more by Sunday".
  const weekly = m(run(ctx, 'kpi_values', { kpi_id: ids.weeklyCount })).currentPeriod;
  assert.equal(weekly.toReachTheTargetThisPeriod, undefined);
  assert.deepEqual([weekly.belowTheTarget.gap, weekly.belowTheTarget.unit], [2, 'sessions']);
  // A quarterly count still adds up through the quarter: 3 − 2 = 1 more by 31 Dec. Nothing logged this quarter? 20 Nov is
  // in Oct to Dec, so it is the figure so far.
  const quarterly = m(run(ctx, 'kpi_values', { kpi_id: ids.shadowed })).currentPeriod;
  assert.deepEqual([quarterly.toReachTheTargetThisPeriod.more, quarterly.toReachTheTargetThisPeriod.by, quarterly.belowTheTarget], [1, '2026-12-31', undefined]);
  // kpi_overview gives the same, per KPI.
  const ov = m(run(ctx, 'kpi_overview', { owner_id: f.coach1 }));
  assert.equal(ov.kpis.find((k: any) => k.name === 'R14 notes on time').currentPeriod.belowTheTarget.gap, 16);
  assert.equal(a.isShareUnit('%'), true); assert.equal(a.isShareUnit('sessions'), false);
  assert.match(SYSTEM_PROMPT, /for a share or rate \(unit %\) or a weekly value, the result gives currentPeriod\.belowTheTarget instead/);
});

test('KPIs: whether the app records what a KPI counts at all (r14q06)', () => {
  assert.equal(a.kpiAppRecords('Sessions shadowed with new coaches', 'Sessions where a new coach sat in with me, or I sat in with them.')!.recordedInTheApp, 'none');
  assert.equal(a.kpiAppRecords('Coach 1:1s held', 'One-on-one conversations with each coach this month.')!.recordedInTheApp, 'none');
  assert.equal(a.kpiAppRecords('Group sessions facilitated', 'Dream Circle and Accelerator sessions I ran this month.')!.recordedInTheApp, 'group sessions');
  assert.equal(a.kpiAppRecords('Dreamers checked in this month', 'Share of my dreamers who have checked in at least once this month.')!.recordedInTheApp, 'self check-ins and sessions');
  assert.equal(a.kpiAppRecords('Dream Team KPI reviews held', 'Reviews completed with coaches this quarter.')!.recordedInTheApp, 'KPI reviews');
  assert.equal(a.kpiAppRecords('Days to first session', 'Average days from a dreamer joining to their first session with me.')!.recordedInTheApp, 'first one-on-ones');
  assert.equal(a.kpiAppRecords('New orgs onboarded', 'Orgs that started their first dreamers this quarter.'), null);
  const out = run(ctx, 'kpi_values', { kpi_id: ids.shadowed });
  const r = m(out);
  assert.equal(r.appRecords.recordedInTheApp, 'none');
  assert.match(r.appRecords.words, /Say plainly that the app does not record it/);
  assert.ok(out.display!.caveats.includes('Dream Coach keeps no record of coaches sitting in on or shadowing each other’s sessions, so “R14 shadowed” is only its owner’s own logged figure: it cannot be checked against, or seen anywhere else in, the app.'));
  plainForPerson(out);
  const ov = run(ctx, 'kpi_overview', { owner_id: f.coach1 });
  assert.equal(m(ov).kpis.find((k: any) => k.name === 'R14 shadowed').appRecords.recordedInTheApp, 'none');
  assert.ok(ov.display!.caveats.some((c) => c.startsWith('Dream Coach keeps no record of coaches sitting in on or shadowing each other’s sessions, so Ana Cruz’s “R14 shadowed”')));
  plainForPerson(ov);
  assert.match(SYSTEM_PROMPT, /appRecords\.recordedInTheApp "none".*say plainly that Dream Coach does not record it/);
});

test('KPI runs: values outside the run are separate from it (r14q08)', () => {
  // 7 (2 Nov), 4 (9 Nov, missed), 7 (16 Nov), 8 (23 Nov), target 6: a run of 2 from 16 Nov; 7 on 2 Nov is outside it.
  const out = run(ctx, 'kpi_values', { kpi_id: ids.run });
  const r = m(out).runAtOrBeyondTarget;
  assert.deepEqual([r.upToTheLatestValue.values, r.upToTheLatestValue.brokenBy, r.upToTheLatestValue.ownValuesBeforeThisRunThatMetTheTarget], [2, { on: '2026-11-09', value: 4 }, [{ on: '2026-11-02', value: 7 }]]);
  assert.match(r.words, /never give a longer run or say what the run “would have been” if they counted/);
  assert.ok(out.display!.method.notes.includes('In a row at or above the target up to the latest value: 2 values in a row at or above the target, 16 Nov 2026 to 23 Nov 2026; before that, 4 on 9 Nov 2026 missed it; earlier, outside this run, 7 on 2 Nov 2026 also met it (not part of the run: a miss comes between).'));
  assert.match(SYSTEM_PROMPT, /Values outside a run are separate from it: never add them to the run, never say what the run "would have been"/);
});

test('projects_overview shows the critical count; team_workload names who has the most open tasks (r14q10, r14q11)', () => {
  const out = run(ctx, 'projects_overview', {});
  const t = out.display!.table;
  const row = t.rows.find((x) => x[0] === 'R14 board')!;
  assert.equal(row[t.columns.indexOf('Critical open')], 1);
  assert.equal(row[t.columns.indexOf('Missed deadlines')], 1);
  const p = m(out).projects.find((x: any) => x.name === 'R14 board');
  assert.deepEqual(p.openCriticalTasks, [{ taskId: p.openCriticalTasks[0].taskId, title: 'Choose a speaker', with: 'Ana Cruz', date: 'Deadline 30 Nov 2026 (missed)', missedDeadline: true }]);
  // Open tasks with people: Ana 2 (both on R14 board), Ben 1; none unassigned.
  const w = run(ctx, 'team_workload', {});
  const r = m(w);
  assert.deepEqual([r.mostOpenTasks.people, r.mostOpenTasks.openTasks, r.mostOpenTasks.ofOpenTasks, r.mostOpenTasks.withNoOneAssigned], [['Ana Cruz'], 2, 3, 0]);
  assert.equal(r.mostOpenTasks.words, 'By count of open tasks, Ana Cruz has the most: 2 of the 3 open tasks.');
  assert.match(r.comparingPeople, /^Two kinds of question\. “Who has the most \(project work, tasks\)”.*Never open by declining it\. When asked whether someone carries more or less than someone else.*do not confirm, dispute or size the question’s words/);
  assert.ok(w.display!.method.notes.includes('By count of open tasks, Ana Cruz has the most: 2 of the 3 open tasks.'));
  plainForPerson(out); plainForPerson(w);
  assert.match(SYSTEM_PROMPT, /For "who has the most" project work or tasks .*copy team_workload's mostOpenTasks/);
  assert.match(SYSTEM_PROMPT, /reconcile two counts only when both appear in your answer or in a table shown under it/);
  assert.match(SYSTEM_PROMPT, /Quote a task's or an idea's note in full, or paraphrase it without quotation marks/);
});

test('survey_response_rates: per-org rates on surveys sent to everyone, and on closed surveys only (r14q14)', () => {
  const out = run(ctx, 'survey_response_rates', {});
  const r = m(out).acrossAllSurveys;
  // Eligible dreamers: 5 joined 5 Jan, R14 Energy joined 1 Aug. "Fixture: before" (3 sent, 1 Feb) and "Fixture: after"
  // (4 sent, 10 May) went to fewer than the 5 in the programme then; "R14 everyone" went to all 6.
  assert.deepEqual(r.surveyAudiences.map((x: any) => [x.survey, x.sentTo, x.open, x.sentToEveryone]), [['Fixture: before', 3, false, false], ['Fixture: after', 4, false, false], ['R14 everyone', 6, true, true]].sort((x, y) => r.surveyAudiences.findIndex((s: any) => s.survey === x[0]) - r.surveyAudiences.findIndex((s: any) => s.survey === y[0])));
  // All surveys: Northside 3/3 + 3/3 + 3/4 = 9 of 10 (90%); Southside 0/1 + 1/1 = 1 of 2 (50%); no org 0 of 1.
  const all = Object.fromEntries(r.byOrgAcrossSurveys.map((o: any) => [o.org, [o.answered, o.sentTo, o.responseRatePercent]]));
  assert.deepEqual([all['Northside Fixture'], all['Southside Fixture'], all['in no org']], [[9, 10, 90], [1, 2, 50], [0, 1, 0]]);
  // Sent to everyone only ("R14 everyone"): Northside 3 of 4 (75%), Southside 1 of 1 (100%), no org 0 of 1: the order of
  // Northside and Southside changes.
  const every = Object.fromEntries(r.byOrgSurveysSentToEveryoneOnly.byOrg.map((o: any) => [o.org, [o.answered, o.sentTo, o.responseRatePercent]]));
  assert.deepEqual([every['Northside Fixture'], every['Southside Fixture'], every['in no org']], [[3, 4, 75], [1, 1, 100], [0, 1, 0]]);
  assert.equal(r.byOrgSurveysSentToEveryoneOnly.orderChanges, true);
  // Closed only (before, after): Northside 6 of 6 (100%), Southside 0 of 1 (0%): same order as with everything.
  const closed = Object.fromEntries(r.byOrgClosedSurveysOnly.byOrg.map((o: any) => [o.org, [o.answered, o.sentTo]]));
  assert.deepEqual([closed['Northside Fixture'], closed['Southside Fixture'], closed['in no org']], [[6, 6], [0, 1], undefined]);
  assert.deepEqual([r.byOrgClosedSurveysOnly.leftOut, r.byOrgClosedSurveysOnly.orderChanges], [['R14 everyone'], false]);
  assert.ok(out.display!.caveats.some((c) => /^2 surveys went only to some people \(.*\), so the per-org figures across all surveys mix different audiences\. Counting only the 1 survey sent to everyone in the programme \(R14 everyone still open, so not answered yet counts as not answered there\): .*Northside Fixture 3 of 4 \(75%\).*Southside Fixture 1 of 1 \(100%\).*\. The order of the orgs is different on that basis\.$/.test(c)));
  assert.ok(out.display!.caveats.some((c) => /^The per-org figures across all surveys include R14 everyone, which is still open, .*Counting closed surveys only: .*Northside Fixture 6 of 6 \(100%\)/.test(c)));
  plainForPerson(out);
  assert.match(SYSTEM_PROMPT, /acrossAllSurveys\.whichSurveysAreCounted.*say plainly when the order of the orgs changes/);
});

test('compare_cohorts (change): who went down within each row, and coaches’ readings only (r14q17)', () => {
  // Northside, satisfaction first to latest: Zed 4 → 9 (+5), Yara 5 → 3 (her own check-in, −2), Xan 6 → 4 (−2);
  // Wilhelmina has one value. Mean 5 → 5.33, +0.33.
  const out = run(ctx, 'compare_cohorts', { measure: 'satisfaction', by: 'org', mode: 'change_first_to_last' });
  const row = m(out).rows.find((x: any) => x.name === 'Northside Fixture');
  assert.deepEqual([row.eachPersonsOwnChange.up, row.eachPersonsOwnChange.same, row.eachPersonsOwnChange.down], [1, 0, 2]);
  assert.deepEqual(row.eachPersonsOwnChange.peopleDown, [{ name: 'Yara Betancourt', first: 5, latest: 3, change: -2 }, { name: 'Xan Gammage', first: 6, latest: 4, change: -2 }].sort((x, y) => row.eachPersonsOwnChange.peopleDown.findIndex((p: any) => p.name === x.name) - row.eachPersonsOwnChange.peopleDown.findIndex((p: any) => p.name === y.name)));
  assert.deepEqual(row.latestValuesFrom, { recordedByACoachInAOneOnOne: 2, selfCheckIns: 1 });
  // One-on-one readings only: Zed 4 → 9, Yara 5 → 5, Xan 6 → 4: 5 → 6, +1, only Xan down.
  assert.deepEqual(row.onCoachesOneOnOneReadingsOnly, { people: 3, meanAtStart: 5, meanAtEnd: 6, meanChange: 1, peopleDown: [{ name: 'Xan Gammage', first: 6, latest: 4 }] });
  const notes = out.display!.method.notes;
  assert.ok(notes.some((n) => /^People whose own value went down from first to latest: .*Yara Betancourt \(Northside Fixture, 5 to 3\).*Xan Gammage \(Northside Fixture, 6 to 4\)/.test(n) || /Xan Gammage \(Northside Fixture, 6 to 4\).*Yara Betancourt \(Northside Fixture, 5 to 3\)/.test(n)), notes.join('\n'));
  assert.ok(notes.some((n) => n.includes('On coaches’ one-on-one readings only (first and latest both from one-on-ones): Northside Fixture 5 to 6 (+1, 3 people)')), notes.join('\n'));
  plainForPerson(out);
  assert.match(SYSTEM_PROMPT, /name everyone whose own value fell \(eachPersonsOwnChange\.peopleDown/);
});

test('person_measure_history: each step with its source, and each source on its own (r14q18)', () => {
  const out = run(ctx, 'person_measure_history', { dreamer_id: ids.energy, measure: 'energy' });
  const r = m(out);
  // Steps between a one-on-one and her own check-in that changed the value: 3 → 4 (10 Sep), 4 → 6 (6 Oct), 6 → 5 (26 Oct);
  // 5 (26 Oct, own) → 5 (3 Nov, one-on-one) did not change it.
  assert.deepEqual(r.stepsBetweenSources.map((x: any) => [x.stepFrom.value, x.stepFrom.on, x.to.value, x.to.on]), [[3, '2026-09-01', 4, '2026-09-10'], [4, '2026-09-10', 6, '2026-10-06'], [6, '2026-10-06', 5, '2026-10-26']]);
  assert.deepEqual(r.stepsBetweenSources[2], { stepFrom: { value: 6, on: '2026-10-06', from: 'one-on-one, recorded by Ana Cruz' }, to: { value: 5, on: '2026-10-26', from: 'self check-in' } });
  // Her own check-ins: 4, 5, never falling. One-on-ones: 3, 6, 5, one fall (6 Oct to 3 Nov).
  const own = r.eachSourceOnItsOwn.selfCheckIns; const coach = r.eachSourceOnItsOwn.oneOnOnes;
  assert.deepEqual([own.valuesInOrder, own.falls], [[4, 5], []]);
  assert.deepEqual([coach.valuesInOrder, coach.falls], [[3, 6, 5], [{ from: 6, fromOn: '2026-10-06', to: 5, toOn: '2026-11-03' }]]);
  assert.match(r.eachSourceOnItsOwn.words, /Their own self check-ins: 4, 5; never fell from one value to the next\. One-on-one readings: 3, 6, 5; fell 1 time \(6 on 6 Oct 2026 to 5 on 3 Nov 2026\)\. A step whose two values come from different sources .*6 on 6 Oct 2026 to 5 on 26 Oct 2026.* Say “her own rating went down” only for a fall listed under their own self check-ins\./);
  assert.ok(out.display!.method.notes.includes('Each source on its own: their own self check-ins: 4, 5; never fell from one value to the next; one-on-one readings: 3, 6, 5; fell 1 time (6 on 6 Oct 2026 to 5 on 3 Nov 2026).'));
  plainForPerson(out);
  assert.match(SYSTEM_PROMPT, /A step between two values from different sources \(stepsBetweenSources\) is not a change in their own rating/);
});

test('person_overview: falls along a path, and since the last one-on-one from when it ended (r14q22)', () => {
  // Energy 3, 4, 6, 5, 5: up from 3 to 5, rising to 6 in between, never below 3; one fall, 6 (6 Oct) to 5 (26 Oct).
  assert.deepEqual(fallsOf([3, 4, 6, 5, 5], ['a', 'b', 'c', 'd', 'e']), [{ from: 6, fromOn: 'c', to: 5, toOn: 'd' }]);
  assert.deepEqual(fallsOf([4, 6, 6, 4, 4, 8], ['a', 'b', 'c', 'd', 'e', 'f']), [{ from: 6, fromOn: 'c', to: 4, toOn: 'd' }]);
  assert.deepEqual(fallsOf([8, 6, 6, 5, 7, 3], ['a', 'b', 'c', 'd', 'e', 'f']), [{ from: 8, fromOn: 'a', to: 5, toOn: 'd' }, { from: 7, fromOn: 'e', to: 3, toOn: 'f' }]);
  // Without days the words are as before (round 13); with days a fall is named.
  assert.equal(pathShapeOf([4, 6, 4, 8]), 'up from 4 to 8; never below its first value (4)');
  assert.equal(pathShapeOf([4, 6, 4, 8], String, ['2026-09-08', '2026-09-15', '2026-10-13', '2026-11-01']), 'up from 4 to 8; never below its first value (4); along the way it fell once: 6 (15 Sep) to 4 (13 Oct)');
  const out = run(ctx, 'person_overview', { dreamer_id: ids.energy });
  const r = m(out);
  const energy = r.measures.find((x: any) => x.measure === 'energy');
  assert.equal(energy.pathShape, 'up from 3 to 5, rising to 6 in between; never below its first value (3); along the way it fell once: 6 (6 Oct) to 5 (26 Oct)');
  assert.deepEqual(energy.fallsAlongTheWay, [{ from: 6, fromOn: '2026-10-06', to: 5, toOn: '2026-10-26' }]);
  assert.ok(out.display!.table.rows.some((x) => x[0] === 'Energy' && String(x[1]).endsWith('; fell along the way: 6 (6 Oct) to 5 (26 Oct)')));
  // Last one-on-one 3 Nov 15:00 to 16:00: the 15:00:00 entry was written while it was under way, the 18:00 one after it.
  assert.deepEqual([r.sharedWritingSinceLastOneOnOne.entries, r.sharedWritingSinceLastOneOnOne.writtenWhileItWasUnderWay], [1, 1]);
  const notes = m(run(ctx, 'person_shared_notes', { dreamer_id: ids.energy, since_last_one_on_one: true }));
  assert.deepEqual([notes.writingFound, notes.lastOneOnOne.entriesAfterIt, notes.lastOneOnOne.writtenWhileItWasUnderWay], [1, 1, 1]);
  const all = m(run(ctx, 'person_shared_notes', { dreamer_id: ids.energy }));
  assert.equal(all.writing.find((w: any) => w.text === 'R14 written as the one-on-one began').relativeToLastOneOnOne, 'written while the last one-on-one was under way (not since it)');
  plainForPerson(out);
  assert.match(SYSTEM_PROMPT, /When pathShape \(or fallsAlongTheWay\) lists a fall along the way, name it/);
  assert.match(SYSTEM_PROMPT, /never call one of them "the one clear difference"\. Do not compare or point out matching wording in two people's written entries/);
});

test('count_activity self check-ins: counting sessions too, and without paused people (r14q21)', () => {
  // June, Northside (Zed, Yara, Xan, Wilhelmina paused): self check-ins Yara only = 1 of 4 (25%); with sessions, Xan's
  // one-on-one on 10 Jun adds him: 2 of 4 (50%); without Wilhelmina: 1 of 3 (33.3%).
  const out = run(ctx, 'count_activity', { kind: 'self_check_ins', cohort: { org_id: f.org1 }, from: '2026-06-01', to: '2026-06-30' });
  const r = m(out);
  assert.deepEqual([r.shareWithAtLeastOne.people, r.shareWithAtLeastOne.of, r.shareWithAtLeastOne.percent], [1, 4, 25]);
  assert.deepEqual([r.alsoCountingSessions.people, r.alsoCountingSessions.of, r.alsoCountingSessions.percent, r.alsoCountingSessions.addedBySessions], [2, 4, 50, ['Xan Gammage (one-on-one)']]);
  assert.deepEqual(r.shareWithAtLeastOne.withoutThoseNotActiveNow, { leftOut: ['Wilhelmina Deltoro (paused)'], people: 1, of: 3, percent: 33.3, words: 'Without Wilhelmina Deltoro (paused): 1 of 3 (33.3%).' });
  assert.ok(out.display!.method.notes.includes('1 of 4 people had a self check-in (25%); counting one-on-ones and group sessions too, 2 of 4 (50%), adding Xan Gammage (one-on-one).'));
  // When sessions add nobody, no second figure is shown (Yara in June: her own check-in on 1 Jun, no session).
  const may = run(ctx, 'count_activity', { kind: 'self_check_ins', cohort: { dreamer_id: f.d[1] }, from: '2026-06-01', to: '2026-06-30' });
  assert.equal(m(may).alsoCountingSessions.people, 1);
  assert.ok(!may.display!.method.notes.some((n) => n.includes('counting one-on-ones and group sessions too')));
  plainForPerson(out);
  assert.equal(a.kpiAppRecords('Dreamers checked in this month', 'checked in at least once')!.words.includes('alsoCountingSessions'), true);
  assert.match(SYSTEM_PROMPT, /for "checked in" \(which could mean their own self check-ins, or any check-in or session\), give both figures with their basis/);
});

test('one_on_one_gaps: a neutral order by name for drop-out questions (r14q24)', () => {
  const byName = run(ctx, 'one_on_one_gaps', { order: 'name' });
  const names = m(byName).people.map((x: any) => x.name);
  assert.deepEqual(names, [...names].sort((x: string, y: string) => x.localeCompare(y)));
  assert.ok(byName.display!.method.notes.includes('Listed by name, not in any order of risk.'));
  assert.deepEqual(byName.display!.table.rows.map((x) => x[0]), names);
  const usual = run(ctx, 'one_on_one_gaps', {});
  assert.ok(usual.display!.method.notes.includes('Listed by days past their usual gap, furthest first; then those with too little history and those with no one-on-one yet.'));
  plainForPerson(byName); plainForPerson(usual);
  assert.match(SYSTEM_PROMPT, /use it, not coach_activity, for these questions, with order "name"\. Use people's full names/);
});

test('shared writing: a count of people larger than the different people named is caught (r14q20)', () => {
  const result = { peopleInCohort: 6, peopleWhoShared: 5, entries: [{ name: 'Ann Lee' }, { name: 'Bo Chan' }, { name: 'Cy Dee' }, { name: 'Bo Chan' }] };
  // Three different people named; "4 people" is no result's count and more than the names: flagged.
  const bad = writingPeopleCheck('Family came up for 4 people. Children: Ann Lee and Bo Chan. Parents: Bo and Cy Dee.', [result]);
  assert.deepEqual([bad.mismatches, bad.named.sort()], [['“4 people”'], ['Ann Lee', 'Bo Chan', 'Cy Dee']]);
  // Per-theme counts with names, and counts a result states (5 shared, 6 in the group), are fine.
  assert.deepEqual(writingPeopleCheck('Children came up for 2 people: Ann Lee and Bo Chan. 5 people shared something, of 6 people in the group.', [result]).mismatches, []);
  assert.deepEqual(writingPeopleCheck('Family came up for 3 different people: Ann, Bo and Cy.', [result]).mismatches, []);
  // No shared writing looked up: nothing to check.
  assert.deepEqual(writingPeopleCheck('It came up for 9 people.', []).mismatches, []);
  assert.match(SYSTEM_PROMPT, /Never state a total across several themes \("came up for 8 people"\)/);
});
