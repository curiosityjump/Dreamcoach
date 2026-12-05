/**
 * "Ask the data", evaluation round 6: the results carry what the answers needed, so a caveat is given for every KPI it
 * applies to (and only where it applies), counts come with the items behind them, and no figure is the difference of
 * two already-rounded averages. Every expected figure below is worked out by hand from tests/api/insights-fixture.ts
 * plus the additions in `before`. The clock is fixed at Wednesday 1 Jul 2026 20:00 UTC; the Director's own day is
 * 1 Jul 2026, the KPI week runs Monday 29 Jun to Sunday 5 Jul, the month 1 to 31 Jul, the quarter 1 Jul to 30 Sep.
 *  - KPIs: a value logged on the owner's usual weekday is not "may cover a different span" (r6q05, r6q08); every KPI
 *    already logged this period, and those not yet, by cadence (r6q04); each value's calendar period (r6q06);
 *  - kpi_reviews: a commitment's tick is the review page's, not proof of what happened (r6q08);
 *  - team_workload: the tasks behind the missed-deadline, passed-target and critical counts (r6q09);
 *  - team_ideas: the project's name even when no idea matches (r6q11);
 *  - groups_overview: all groups together, pooled ratings (r6q12); exact session averages, first to last session, and
 *    a numbered first session means earlier meetings were probably not recorded (r6q13, r6q22);
 *  - survey_response_rates: an org that was never sent a survey, with why (r6q14);
 *  - compare_surveys: the change from the unrounded averages, to two decimals when one would not subtract (r6q15);
 *  - person_overview: each focus dream, and recent shared writing (r6q21, r6q22);
 *  - the prompt carries the round 6 rules (r6q04, r6q05, r6q06, r6q08, r6q09, r6q12, r6q14, r6q22, r6q23).
 * coach_activity's group wording (r6q01) and compare_cohorts' precision and single comparable row (r6q17) are checked
 * in tests/api/insights-round5.test.ts, where their fixture lives.
 */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, type DB } from '../../server/db.ts';
import { resetAndSeed } from '../../server/seed.ts';
import * as a from '../../server/insights/analytics.ts';
import * as admin from '../../server/admin.ts';
import { runTool } from '../../server/insights/tools.ts';
import { SYSTEM_PROMPT } from '../../server/insights/ask.ts';
import { buildFixture, viewerFor, type Fixture } from './insights-fixture.ts';

const NOW = new Date('2026-07-01T20:00:00.000Z');
let db: DB; let f: Fixture; let ctx: a.Ctx;
const ids: Record<string, number> = {};

const run = (c: a.Ctx, name: string, input: unknown) => { const r = runTool(c, name, input); assert.ok(r.ok, JSON.stringify(r.forModel)); return r; };
/** What the model receives: JSON, so fields left undefined are gone. */
const m = (r: { forModel: unknown }) => JSON.parse(JSON.stringify(r.forModel)) as any;

/**
 * Added to the base fixture (Dana Fixture is the Director; Ana Cruz and Ben Diaz coach; users[0..4] are Zed, Yara, Xan,
 * Wilhelmina, Vee; the Fixture cohort's sessions Kick-off 1 Mar rated 6 and 8, Midpoint 1 Apr none, Finish line 1 May
 * rated 9, 7 and 8; Ana's monthly KPI "Fixture sessions held" 3, 5, 7 from March to May, target 6).
 *  - KPIs: Ana's weekly "R6 notes on time" (%, target 90): 80, 85, 88 on Wednesdays 10, 17, 24 Jun, then 91 on
 *    Wednesday 1 Jul (her usual weekday: 3 of the last 3). Ben's weekly "R6 calls" (target 5): 4, 5, 6 on Mondays 8, 15,
 *    22 Jun, then 3 on Tuesday 30 Jun (off his pattern: 0 of 3). Ben's quarterly "R6 shadowing" (target 3): 1 on 1 Jul,
 *    its first value, off target while the quarter runs to 30 Sep.
 *  - A completed review of Ana on 20 Jun with one commitment not ticked done.
 *  - A project "Round six project": "Choose a speaker" (Dana, deadline 30 Jun: missed, critical) and "Pick colours"
 *    (Ana, target 25 Jun: passed). No ideas for it.
 *  - Thursday Circle (Ben): members Zed, Wilhelmina, Vee. "Circle 5" (10 Jun): Zed 7, Wilhelmina 8 (mean 7.5);
 *    "Circle 6" (17 Jun): Zed 7, Yara 7, Xan 8, Wilhelmina 7 (29 / 4 = 7.25, not 7.3).
 *    All groups: 3 + 2 = 5 sessions, (2 + 0 + 3) + (2 + 4) = 11 attendances, 11 / 5 = 2.2 per session; ratings
 *    6 + 8 + 9 + 7 + 8 = 38, 7 + 8 = 15, 29: 82 / 11 = 7.4545 (7.45), not the mean of the group averages (7.6, 7.33).
 *  - Surveys "R6 start" (sent 1 Jun) and "R6 end" (sent 20 Jun), "How settled do you feel?" 0 to 10, answered by Zed,
 *    Yara and Xan (Northside): 5, 5, 6 → 16 / 3 = 5.333; then 7, 6, 7 → 20 / 3 = 6.667. Exact change 1.333 (+1.3); the
 *    rounded averages 5.3 and 6.7 would give +1.4, so the tool gives 5.33 → 6.67, +1.34 (the shown figures subtract).
 *  - Org "Late Org", set up 30 Jun, after the last survey went out (20 Jun): never sent a survey.
 *  - Zed: a shared reflection on 25 Jun and a private one on 26 Jun (the private one is never read).
 */
before(() => {
  db = openDatabase(':memory:');
  resetAndSeed(db);
  f = buildFixture(db);
  ctx = { db, viewer: viewerFor(db, f.director), now: NOW };
  const [ana, ben, dana] = [f.coach1, f.coach2, f.director];
  const at = (day: string, time = '15:00:00') => `${day}T${time}.000Z`;

  // KPIs.
  const kpi = (owner: number, name: string, unit: string, target: number, cadence: string) => Number(db.prepare(`INSERT INTO kpis (user_id, role, name, description, unit, direction, target, cadence, created_by, created_at, updated_at) VALUES (?, 'coach', ?, '', ?, 'up', ?, ?, ?, '2026-06-01T00:00:00.000Z', '2026-06-01T00:00:00.000Z')`).run(owner, name, unit, target, cadence, owner).lastInsertRowid);
  const value = (k: number, owner: number, when: string, v: number) => db.prepare(`INSERT INTO kpi_entries (kpi_id, value, note, occurred_at, source, created_by, created_at) VALUES (?, ?, '', ?, 'self', ?, ?)`).run(k, v, when, owner, when);
  ids.notes = kpi(ana, 'R6 notes on time', '%', 90, 'weekly');
  for (const [d, v] of [['2026-06-10', 80], ['2026-06-17', 85], ['2026-06-24', 88], ['2026-07-01', 91]] as const) value(ids.notes, ana, at(d, '19:00:00'), v);
  ids.calls = kpi(ben, 'R6 calls', '', 5, 'weekly');
  for (const [d, v] of [['2026-06-08', 4], ['2026-06-15', 5], ['2026-06-22', 6], ['2026-06-30', 3]] as const) value(ids.calls, ben, at(d), v);
  ids.shadow = kpi(ben, 'R6 shadowing', '', 3, 'quarterly');
  value(ids.shadow, ben, at('2026-07-01', '09:00:00'), 1);

  // A completed review with a commitment not ticked done.
  ids.review = Number(db.prepare(`INSERT INTO kpi_reviews (subject_user_id, director_user_id, status, notes, private_notes, commitments, started_at, completed_at) VALUES (?, ?, 'completed', '', 'R6-PRIVATE-REVIEW-SECRET', ?, ?, ?)`)
    .run(ana, dana, JSON.stringify([{ id: 'c1', text: 'Share the notes template', done: false }]), at('2026-06-20', '09:00:00'), at('2026-06-20', '10:00:00')).lastInsertRowid);
  db.prepare(`INSERT INTO kpi_review_items (review_id, kpi_id, comment) VALUES (?, ?, '')`).run(ids.review, ids.notes);

  // A project with a missed critical deadline (with the Director) and a passed target; no ideas.
  ids.project = Number(db.prepare(`INSERT INTO projects (name, description, color, is_demo, archived_at, created_by, created_at) VALUES ('Round six project', '', 'teal', 0, NULL, ?, ?)`).run(dana, at('2026-06-01')).lastInsertRowid);
  const todo = Number(db.prepare(`INSERT INTO project_columns (project_id, name, position, is_done) VALUES (?, 'To do', 0, 0)`).run(ids.project).lastInsertRowid);
  db.prepare(`INSERT INTO project_columns (project_id, name, position, is_done) VALUES (?, 'Done', 1, 1)`).run(ids.project);
  const task = (title: string, who: number, due: string, kind: string, priority: string, pos: number) => Number(db.prepare(`INSERT INTO tasks (project_id, column_id, title, description, assignee_id, due_on, due_kind, priority, labels, checklist, position, created_by, created_at, updated_at, completed_at) VALUES (?, ?, ?, '', ?, ?, ?, ?, '[]', '[]', ?, ?, ?, ?, NULL)`)
    .run(ids.project, todo, title, who, due, kind, priority, pos, dana, at('2026-06-01'), at('2026-06-01')).lastInsertRowid);
  ids.speaker = task('Choose a speaker', dana, '2026-06-30', 'deadline', 'urgent', 1);
  ids.colours = task('Pick colours', ana, '2026-06-25', 'target', 'normal', 2);

  // Thursday Circle: its first recorded session is "Circle 5".
  ids.circle = Number(db.prepare(`INSERT INTO groups (name, kind, description, facilitator_user_id, accepting, flow, is_demo, created_at) VALUES ('Thursday Circle', 'circle', 'Meets every other Thursday.', ?, 0, '[]', 0, ?)`).run(ben, at('2026-06-01')).lastInsertRowid);
  for (const u of [f.users[0], f.users[3], f.users[4]]) db.prepare(`INSERT INTO group_members (group_id, user_id, status, note, applied_at, decided_at) VALUES (?, ?, 'member', '', ?, ?)`).run(ids.circle, u, at('2026-06-01'), at('2026-06-01'));
  const gs = (title: string, day: string) => Number(db.prepare(`INSERT INTO group_sessions (group_id, title, status, flow, current_step, started_by, started_at, ended_at) VALUES (?, ?, 'ended', '[]', 0, ?, ?, ?)`).run(ids.circle, title, ben, at(day, '18:00:00'), at(day, '19:00:00')).lastInsertRowid);
  const came = (sid: number, user: number, rating: number) => db.prepare(`INSERT INTO group_session_attendees (session_id, user_id, status, requested_at, decided_at, rating, rated_at, was_in) VALUES (?, ?, 'approved', ?, ?, ?, ?, 1)`).run(sid, user, at('2026-06-10'), at('2026-06-10'), rating, at('2026-06-10'));
  const c5 = gs('Circle 5', '2026-06-10'); came(c5, f.users[0]!, 7); came(c5, f.users[3]!, 8);
  const c6 = gs('Circle 6', '2026-06-17'); came(c6, f.users[0]!, 7); came(c6, f.users[1]!, 7); came(c6, f.users[2]!, 8); came(c6, f.users[3]!, 7);

  // Two surveys whose averages, rounded to one decimal, do not subtract to the change.
  const survey = (title: string, day: string) => Number(db.prepare(`INSERT INTO surveys (title, description, status, anonymous, is_demo, created_by, created_at, updated_at, sent_at, closed_at) VALUES (?, '', 'closed', 0, 0, ?, ?, ?, ?, ?)`).run(title, dana, at(day), at(day), at(day), at(day, '23:00:00')).lastInsertRowid);
  ids.s1 = survey('R6 start', '2026-06-01'); ids.s2 = survey('R6 end', '2026-06-20');
  const q = (sid: number) => Number(db.prepare(`INSERT INTO survey_questions (survey_id, position, type, prompt, options, required, qkey, config) VALUES (?, 0, 'scale', 'How settled do you feel?', '[]', 0, 'k0', '{"min":0,"max":10}')`).run(sid).lastInsertRowid);
  const q1 = q(ids.s1); const q2 = q(ids.s2);
  const answer = (sid: number, qid: number, i: number, v: number, day: string) => {
    db.prepare('INSERT INTO survey_recipients (survey_id, user_id, org_id, sent_at, submitted_at) VALUES (?, ?, ?, ?, ?)').run(sid, f.users[i], f.org1, at(day), at(day, '18:00:00'));
    db.prepare('INSERT INTO survey_answers (survey_id, question_id, user_id, value) VALUES (?, ?, ?, ?)').run(sid, qid, f.users[i], JSON.stringify(v));
  };
  [5, 5, 6].forEach((v, i) => answer(ids.s1!, q1, i, v, '2026-06-01'));
  [7, 6, 7].forEach((v, i) => answer(ids.s2!, q2, i, v, '2026-06-20'));

  // An org set up after the last survey went out.
  db.prepare(`INSERT INTO orgs (name, is_demo, created_at) VALUES ('Late Org', 0, ?)`).run(at('2026-06-30', '10:00:00'));

  // Zed's writing in the last 30 days: one shared, one private.
  const dreamerOf0 = f.d[0]!;
  db.prepare(`INSERT INTO journal_entries (id, dreamer_id, body, occurred_at, is_private, source, author_id, created_at, updated_at) VALUES (990600001, ?, 'Baked for the market', ?, 0, 'self', ?, ?, ?)`).run(dreamerOf0, at('2026-06-25'), f.users[0], at('2026-06-25'), at('2026-06-25'));
  db.prepare(`INSERT INTO journal_entries (id, dreamer_id, body, occurred_at, is_private, source, author_id, created_at, updated_at) VALUES (990600002, ?, 'R6-PRIVATE-JOURNAL-SECRET', ?, 1, 'self', ?, ?, ?)`).run(dreamerOf0, at('2026-06-26'), f.users[0], at('2026-06-26'), at('2026-06-26'));
});

test('KPIs: a value logged on the owner’s usual weekday carries no “different span” doubt; one logged off it does (r6q05, r6q08)', () => {
  const notes = m(run(ctx, 'kpi_values', { kpi_id: ids.notes }));
  assert.deepEqual({ ...notes.currentPeriod.valueLoggedThisPeriod, words: undefined }, { value: 91, on: '2026-07-01', loggedAtTheUsualPointInThePeriod: true, words: undefined });
  assert.match(notes.currentPeriod.valueLoggedThisPeriod.words, /^logged on 2026-07-01 \(a Wednesday\), the same point in the week as the owner’s earlier values \(3 of the last 3\)/);
  assert.doesNotMatch(notes.currentPeriod.valueLoggedThisPeriod.words, /it may reflect|week before|part-way/);
  assert.match(notes.currentPeriod.valueLoggedThisPeriod.words, /do not add a caveat that it may cover a different span\. Say the day it was logged\.$/);
  // (Round 21) A weekly value at the usual point is that week's figure: not one "so far", and the week is not said to be running.
  assert.match(notes.currentPeriod.valueLoggedThisPeriod.words, /so it is the owner’s figure for this week, as comparable as the earlier ones\. .*do not call it a figure “so far”, do not say the week is not over/);
  assert.doesNotMatch(notes.currentPeriod.valueLoggedThisPeriod.words, /which is not over yet/);
  assert.match(notes.currentPeriod.words, /its value is already logged, at the owner’s usual point in the week$/);
  const calls = m(run(ctx, 'kpi_values', { kpi_id: ids.calls }));
  assert.equal(calls.currentPeriod.valueLoggedThisPeriod.loggedAtTheUsualPointInThePeriod, false);
  assert.match(calls.currentPeriod.valueLoggedThisPeriod.words, /^logged part-way through this week \(on 2026-06-30\)\. That is a Tuesday, not the point in the week where the owner’s earlier values were logged \(only 0 of the last 3 were\)\..*it may reflect the week before rather than this one/);
  // The first value of a KPI has no pattern to compare with: the caveat stays.
  assert.equal(m(run(ctx, 'kpi_values', { kpi_id: ids.shadow })).currentPeriod.valueLoggedThisPeriod.loggedAtTheUsualPointInThePeriod, false);
  // The pattern rule itself: weekly needs the same weekday, monthly allows a few days either way.
  assert.deepEqual(a.usualLoggingPoint('weekly', ['2026-06-10', '2026-06-17', '2026-06-24'], '2026-07-01'), { usual: true, matching: 3, of: 3 });
  assert.deepEqual(a.usualLoggingPoint('monthly', ['2026-03-30', '2026-04-29', '2026-05-31'], '2026-06-28'), { usual: true, matching: 3, of: 3 });
  assert.deepEqual(a.usualLoggingPoint('monthly', ['2026-03-01', '2026-04-01', '2026-05-01'], '2026-06-15'), { usual: false, matching: 0, of: 3 });
  assert.equal(a.usualLoggingPoint('weekly', ['2026-06-24'], '2026-07-01'), null, 'one earlier value is not a pattern');
});

test('kpi_values: each value’s calendar period, and no remark on who logged when the owner logged every value (r6q06)', () => {
  const notes = m(run(ctx, 'kpi_values', { kpi_id: ids.notes }));
  // 10, 17, 24 Jun and 1 Jul are Wednesdays: their KPI weeks start Monday 8, 15, 22 and 29 Jun.
  assert.deepEqual(notes.values.map((v: any) => [v.on, v.countsTowardTheWeekStarting, v.value]), [['2026-06-10', '2026-06-08', 80], ['2026-06-17', '2026-06-15', 85], ['2026-06-24', '2026-06-22', 88], ['2026-07-01', '2026-06-29', 91]]);
  assert.match(notes.valuePeriods, /calendar week \(Monday to Sunday\) that holds the day it was logged/);
  assert.match(notes.valuePeriods, /never describe what a value covers beyond this/);
  assert.match(notes.loggedBy, /do not mention who logged them at all/);
  // A quarterly KPI's values count toward the quarter that holds them.
  assert.deepEqual(m(run(ctx, 'kpi_values', { kpi_id: ids.shadow })).values.map((v: any) => v.countsTowardTheQuarterStarting), ['2026-07-01']);
});

test('kpi_overview: every KPI already logged this period and every one not yet, by cadence (r6q04)', () => {
  const out = run(ctx, 'kpi_overview', {});
  const by = Object.fromEntries(m(out).currentPeriodSummary.byCadence.map((c: any) => [c.cadence, c]));
  // Weekly: both weekly KPIs have a value this week (Ana's on her usual day, Ben's off his); none is missing one.
  assert.deepEqual([by.weekly.kpis, by.weekly.periodStarts, by.weekly.periodEnds, by.weekly.noValueYetThisPeriod], [2, '2026-06-29', '2026-07-05', { count: 0, of: 2, kpis: [] }]);
  assert.deepEqual(by.weekly.loggedThisPeriod.map((x: any) => [x.kpi, x.value, x.on, x.atTheOwnersUsualPoint, x.onTargetSoFar]).sort(), [
    ['Ana Cruz’s “R6 notes on time”', '91%', '2026-07-01', true, true],
    ['Ben Diaz’s “R6 calls”', '3', '2026-06-30', false, false],
  ]);
  // Monthly: the one monthly KPI has nothing for July yet.
  assert.deepEqual([by.monthly.kpis, by.monthly.periodStarts, by.monthly.periodEnds, by.monthly.loggedThisPeriod, by.monthly.noValueYetThisPeriod], [1, '2026-07-01', '2026-07-31', [], {
    count: 1, of: 1, kpis: ['Ana Cruz’s “Fixture sessions held”'],
    // Round 7 (r7q04): its latest value, 7 on 1 May, is from an earlier month, never this month's figure so far.
    // Round 10 (r10q04): logged on 1 May, the first day of May, it may be April's figure: never called May's final one.
    latestValuesFromEarlierPeriods: [{ kpi: 'Ana Cruz’s “Fixture sessions held”', value: '7 sessions', on: '2026-05-01', period: 'May 2026', loggedEarlyInThatPeriod: true }],
    words: 'Their latest values were logged before this month began (Ana Cruz’s “Fixture sessions held”: 7 sessions on Fri 1 May 2026, the start of May 2026, so it may be the figure for the month before). What span each one measures is not recorded. They are not figures for this month in progress: do not say “the month is not over” about them.',
  }]);
  // Quarterly: Ben's shadowing is off target while the quarter runs to 30 Sep.
  // Round 26 (r26q03): logged on 1 Jul, the start of the quarter, it may be the Apr to Jun figure: not "off target while
  // the quarter is still running".
  assert.deepEqual([by.quarterly.periodEnds, by.quarterly.offTargetWhileThePeriodIsStillRunning], ['2026-09-30', undefined]);
  assert.deepEqual(by.quarterly.loggedAtTheStartOrTheUsualPoint.kpis, ['Ben Diaz’s “R6 shadowing” (off target, 1 Jul 2026)']);
  const caveats = out.display!.caveats.join(' | ');
  assert.match(caveats, /Weekly KPIs \(this week: 29 Jun 2026 to 5 Jul 2026\): already logged this week: /);
  assert.match(caveats, /Ana Cruz’s “R6 notes on time” 91% on 1 Jul 2026 \(the owner’s usual point in the week\)/);
  assert.match(caveats, /Ben Diaz’s “R6 calls” 3 on 30 Jun 2026 \(part-way through, not at the owner’s usual point: it may reflect the week before\)/);
  assert.match(caveats, /Monthly KPIs \(this month: 1 Jul 2026 to 31 Jul 2026\): none logged yet this month \(1 of 1\)\./);
  assert.doesNotMatch(caveats, /Off target while the quarter is still running/);
  assert.match(caveats, /Logged at the start of the quarter or at the owner’s usual point in it: Ben Diaz’s “R6 shadowing” \(off target, 1 Jul 2026\)\. The app records only the day a value was logged, not which span it measures, so a value logged at the start of the quarter may be the figure for the Apr to Jun 2026 quarter\./);
  assert.match(m(out).kpiComparisons, /never call one KPI’s change “the biggest”/);
});

test('kpi_reviews: a commitment’s tick is the review page’s, not proof that it happened (r6q08)', () => {
  const out = run(ctx, 'kpi_reviews', { review_id: ids.review });
  const r = m(out).reviews[0];
  assert.deepEqual(r.commitments, [{ text: 'Share the notes template', done: false }]);
  assert.match(r.commitmentsDoneMeans, /ticked done on the review page; whether the thing itself has happened is not recorded/);
  assert.equal(r.completedAt, '2026-06-20T10:00:00.000Z');
  assert.match(r.sinceTheReviewMeans, /baseline .* is the last value logged before then/);
  assert.ok(out.display!.caveats.includes('Commitments show only whether they are ticked done on the review page. Whether the thing itself has happened is not recorded: an open commitment may have been done without being ticked, so say “not ticked done on the review page” rather than that it has not happened.'));
  assert.ok(!JSON.stringify(out).includes('R6-PRIVATE-REVIEW-SECRET'));
});

test('team_workload names the tasks behind the late and critical counts (r6q09)', () => {
  const out = run(ctx, 'team_workload', {});
  const rows = Object.fromEntries(m(out).people.map((p: any) => [p.name, p]));
  // "Choose a speaker" is both the missed deadline and the critical task: one task, named once.
  assert.deepEqual([rows['Dana Fixture'].missedDeadlines, rows['Dana Fixture'].openCritical], [1, 1]);
  assert.deepEqual(rows['Dana Fixture'].lateOrCriticalTasks, [{ taskId: ids.speaker, title: 'Choose a speaker', project: 'Round six project', date: 'Deadline 30 Jun 2026 (missed)', importance: 'Critical', missedDeadline: true, critical: true, withTheDirectorAsking: true }]);
  assert.deepEqual(rows['Ana Cruz'].lateOrCriticalTasks, [{ taskId: ids.colours, title: 'Pick colours', project: 'Round six project', date: 'Target 25 Jun 2026 (passed: ready when you are)', importance: 'Normal', passedTarget: true }]);
  assert.equal(rows['Ben Diaz'].lateOrCriticalTasks, undefined);
  assert.ok(out.display!.caveats.includes('Missed deadlines and critical tasks: “Choose a speaker” (Round six project; Deadline 30 Jun 2026 (missed); critical; with Dana Fixture).'));
  // A project filter names the project, from the projects table.
  assert.ok(run(ctx, 'team_workload', { project_id: ids.project }).display!.method.filters.includes('Project: Round six project'));
});

test('team_ideas filtered to a project with no ideas still names the project (r6q11)', () => {
  const out = run(ctx, 'team_ideas', { project_id: ids.project });
  assert.equal(m(out).ideasFound, 0);
  assert.equal(m(out).project, 'Round six project');
  assert.ok(out.display!.method.filters.includes('Project: Round six project'));
  assert.equal(out.display!.method.people, 'No ideas match.');
});

test('groups_overview: all groups together with pooled ratings; exact session averages; earlier meetings not recorded (r6q12, r6q13)', () => {
  const out = run(ctx, 'groups_overview', {});
  assert.deepEqual({ ...m(out).acrossAllGroups, meaning: undefined }, { groups: 2, sessionsHeld: 5, attendances: 11, averageAttendancePerSession: 2.2, wrapUpRatings: 11, averageWrapUpRating: 7.45, meaning: undefined });
  assert.deepEqual(out.display!.table.rows.at(-1), ['All groups', null, null, null, 5, 2.2, null, 7.45]);
  assert.match(out.display!.method.notes.join(' '), /“All groups”: 5 sessions held, 11 attendances in all, and the mean of all 11 ratings given \(not the mean of the group averages\)\./);
  const hint = 'Thursday Circle’s earliest session recorded in Dream Coach is titled “Circle 5”, so it probably met before that without those meetings being recorded here. Say “2 sessions are recorded”, never that the group has met only 2 times.';
  assert.ok(out.display!.caveats.includes(hint));
  // The Fixture cohort's first session is "Kick-off": no such hint.
  assert.ok(!out.display!.caveats.some((c) => c.startsWith('Dream Accelerator: Fixture cohort’s earliest')));

  const circle = run(ctx, 'groups_overview', { group_id: ids.circle });
  const c = m(circle);
  assert.deepEqual(c.sessions.map((s: any) => [s.title, s.averageRating, s.ratings]), [['Circle 5', 7.5, 2], ['Circle 6', 7.25, 4]]);
  assert.deepEqual(circle.display!.table.rows.map((r) => r[5]), [7.5, 7.25, 7.33]);
  assert.deepEqual({ ...c.ratingsFirstToLastSession, words: undefined }, {
    first: { session: 'Circle 5', on: '2026-06-10', average: 7.5, ratings: 2 }, last: { session: 'Circle 6', on: '2026-06-17', average: 7.25, ratings: 4 },
    change: -0.25, path: 'fell at every session', overallAverage: 7.33, overallRatings: 6, words: undefined,
  });
  assert.ok(circle.display!.caveats.includes(hint));
  // The Fixture cohort: Kick-off 7 (6, 8), Midpoint no ratings, Finish line 8 (9, 7, 8): +1, over 5 ratings, 7.6.
  const fixture = m(run(ctx, 'groups_overview', { group_id: f.group }));
  assert.deepEqual([fixture.ratingsFirstToLastSession.first.average, fixture.ratingsFirstToLastSession.last.average, fixture.ratingsFirstToLastSession.change, fixture.ratingsFirstToLastSession.path, fixture.ratingsFirstToLastSession.overallAverage], [7, 8, 1, 'rose at every session', 7.6]);
  // The helper on its own: only a first title numbered above 1.
  assert.equal(a.earlierMeetingsHint('G', ['Session 1', 'Session 2']), null);
  assert.equal(a.earlierMeetingsHint('G', ['Kick-off']), null);
  assert.match(a.earlierMeetingsHint('G', ['Circle 5'])!, /Say “one session is recorded”, never that the group has met only once\./);
});

test('survey_response_rates: an org never sent a survey is named, with why (r6q14)', () => {
  const out = run(ctx, 'survey_response_rates', {});
  const across = m(out).acrossAllSurveys;
  assert.deepEqual(across.orgsNotSentAnySurvey, [{ org: 'Late Org', setUpOn: '2026-06-30', people: 0, words: 'Late Org has not been sent any survey (it was set up on 30 Jun 2026, after the last survey went out on 20 Jun 2026), so it has no response rate.' }]);
  assert.ok(out.display!.caveats.includes('Late Org has not been sent any survey (it was set up on 30 Jun 2026, after the last survey went out on 20 Jun 2026), so it has no response rate.'));
  assert.ok(out.display!.table.rows.some((r) => r[1] === 'Late Org (not sent any survey)'));
  assert.match(across.words, /call them invitations/);
});

test('compare_surveys: the change comes from the unrounded averages, to two decimals when one would not subtract (r6q15)', () => {
  // The Surveys → Compare page: averages 5.3 and 6.7 as before, change from 5.333 and 6.667: +1.3 (not 6.7 − 5.3 = +1.4).
  const page = admin.compareSurveys(db, ctx.viewer, [ids.s1!, ids.s2!], { matched: true });
  assert.deepEqual([page.questions[0]!.points.map((p) => p!.average), page.questions[0]!.change], [[5.3, 6.7], 1.3]);
  const out = run(ctx, 'compare_surveys', { survey_ids: [ids.s1, ids.s2] });
  const q = m(out).questions[0];
  assert.deepEqual([q.perSurvey.map((p: any) => p.average), q.changeInAverage], [[5.33, 6.67], 1.34]);
  assert.match(q.precision, /given to 2 decimals/);
  assert.deepEqual(out.display!.table.rows[0], ['How settled do you feel?', '5.33 (3)', '6.67 (3)', '+1.34', '3 up · 0 same · 0 down']);
  // Zed 5 → 7 (+2), Yara 5 → 6 (+1), Xan 6 → 7 (+1): Zed rose most.
  assert.deepEqual(q.eachPersonsOwnChange, {
    people: 3, wentUp: 3, stayedTheSame: 0, wentDown: 0, medianChange: 1,
    byPerson: [{ name: 'Xan Gammage', first: 6, last: 7, change: 1 }, { name: 'Yara Betancourt', first: 5, last: 6, change: 1 }, { name: 'Zed Alphason', first: 5, last: 7, change: 2 }], biggestRise: { change: 2, people: ['Zed Alphason'] }, peopleWhoWentDown: [],
  });
  assert.match(out.display!.method.notes.join(' '), /worked out from the unrounded averages/);
  // When one decimal subtracts (the fixture's hope question: 4 → 5.5, +1.5), it stays at one decimal.
  const hope = m(run(ctx, 'compare_surveys', { survey_ids: [f.surveyA, f.surveyB] })).questions[0];
  assert.deepEqual([hope.perSurvey.map((p: any) => p.average), hope.changeInAverage, hope.precision], [[4, 5.5], 1.5, undefined]);
});

test('person_overview: each focus dream, recent shared writing, and recorded group sessions (r6q21, r6q22)', () => {
  const out = run(ctx, 'person_overview', { dreamer_id: f.d[0] });
  const r = m(out);
  // Open a bakery 20% (1 Mar) → 60% (1 May); Run a 10k 40% (1 Apr), its private 100% never read. Not the cello (not a
  // focus dream) and never the Only-me dream.
  assert.deepEqual(r.focusDreams.dreams.map((d: any) => [d.title.text, d.latest, d.first, d.values]).sort(), [
    ['Open a bakery', { value: 60, on: '2026-05-01' }, { value: 20, on: '2026-03-01' }, 2],
    ['Run a 10k', { value: 40, on: '2026-04-01' }, { value: 40, on: '2026-04-01' }, 1],
  ]);
  assert.match(r.focusDreams.words, /mean of 2 focus dreams/);
  // Shared writing since 2 Jun (the last 30 days): the shared 25 Jun entry only.
  assert.deepEqual({ ...r.recentSharedWriting, words: undefined }, { days: 30, from: '2026-06-02', entries: 1, latest: [{ on: '2026-06-25', kindOfEntry: 'journal entry', text: { text: 'Baked for the market' } }], words: undefined });
  const circle = r.groups.find((g: any) => g.group === 'Thursday Circle');
  assert.deepEqual([circle.sessionsRecordedInDreamCoach, circle.attended], [2, 2]);
  assert.match(circle.earlierMeetingsNotRecorded, /titled “Circle 5”/);
  assert.match(r.words, /never that the group has met only once/);
  assert.ok(out.display!.table.rows.some((row) => row[0] === 'Focus dream: Open a bakery' && row[1] === '60% (1 May 2026), first 20% (1 Mar 2026)'));
  const all = JSON.stringify(out);
  for (const s of ['R6-PRIVATE-JOURNAL-SECRET', 'PRIVATE-DREAM-SECRET']) assert.ok(!all.includes(s), `${s} must never be read`);
});

test('the prompt carries the round 6 rules', () => {
  for (const rule of [
    'give weekly, monthly and quarterly separately (never one "most weekly and monthly KPIs" claim)',
    'when loggedAtTheUsualPointInThePeriod is true it was logged on the owner\'s usual day',
    'never describe what span a value covers beyond that',
    'When every value was logged by the owner, do not mention who logged them at all',
    'never call one KPI\'s change "the biggest"',
    'name the last value before that point (its date and value) as the baseline',
    'the tick may not match what really happened',
    'never leave open whether two counts are the same task',
    'give groups_overview\'s acrossAllGroups first',
    'never that the group "has met only once"',
    'call them invitations',
    'no reasons why someone missed a session or did not answer a survey',
    'Never say or imply whether any private entry exists',
    'also give each dream\'s latest value',
  ]) assert.ok(SYSTEM_PROMPT.includes(rule), `the prompt says: ${rule}`);
});
