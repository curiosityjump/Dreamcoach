/**
 * "Ask the data", evaluation round 18. Every expected figure below is worked out by hand from tests/api/insights-fixture.ts
 * plus the additions in `before`. The clock is fixed at Friday 4 Dec 2026 12:00 UTC (the Director's own day, offset 0).
 *  - kpi_values: the app's first one-on-one set beside the logged values that may cover it; the same KPI's table shown
 *    once when it was looked up twice (r18q05);
 *  - kpi_values since_review_id: a value recorded in the review itself is neither the baseline nor a value since (r18q08);
 *  - project_tasks: where each unassigned task outside the window falls, by its own date (r18q10);
 *  - list_session_plans: run as saved, or changed from the plan; groups_overview: a live session's polls (r18q13);
 *  - compare_surveys / survey_results: a scale question's range, so "0 to 10" is backed by the data (r18q14);
 *  - compare_cohorts by group: a headline with the baseline, the change from joining, and the answer check (r18q17);
 *  - coach_activity: the small-numbers caveat for one coach says what it is about (r18q21);
 *  - one_on_one_gaps: everything of a person's own since their last one-on-one, group sessions included (r18q22);
 *  - dream_timelines: dreams by kind of target, "Someday" kept apart (r18q23); pay questions (r18q24).
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, type DB } from '../../server/db.ts';
import { resetAndSeed } from '../../server/seed.ts';
import * as a from '../../server/insights/analytics.ts';
import * as groupPlans from '../../server/groupPlans.ts';
import * as groups from '../../server/groups.ts';
import { runTool } from '../../server/insights/tools.ts';
import { SYSTEM_PROMPT, askData, baselineCheck, repeatedKpiTables, unsupportedNumbers } from '../../server/insights/ask.ts';
import { scriptedModel, toolTurn, callTool, textTurn } from '../../server/insights/fakeModel.ts';
import { displayForPerson, FOR_THE_AI } from '../../server/insights/forPerson.ts';
import { buildFixture, viewerFor, PRIVATE_TEXT, type Fixture } from './insights-fixture.ts';

const NOW = new Date('2026-12-04T12:00:00.000Z');
let db: DB; let f: Fixture; let ctx: a.Ctx;
const ids: Record<string, number> = {};

const run = (c: a.Ctx, name: string, input: unknown) => { const r = runTool(c, name, input); assert.ok(r.ok, JSON.stringify(r.forModel)); return r; };
const m = (r: { forModel: unknown }) => JSON.parse(JSON.stringify(r.forModel)) as any;
const at = (day: string, time = '15:00:00') => `${day}T${time}.000Z`;
const plainForPerson = (out: { display: any }) => {
  const d = displayForPerson(out.display);
  for (const t of [...d.caveats, ...d.method.notes]) assert.doesNotMatch(t, FOR_THE_AI, t);
  return d;
};

/**
 * Added to the base fixture (Ana Cruz coaches Zed, Yara, Xan; Ben Diaz coaches Wilhelmina, Vee; every one-on-one in it
 * was run by Ana: Zed 20 Mar and 5 May, Yara 21 Mar; Ana's KPI "Fixture sessions held", monthly, target 6, up: 3 on
 * 1 Mar, 5 on 1 Apr, 7 on 1 May):
 *  - Ana's KPI gets 4 on 4 Nov (own), 5 recorded by Dana in a KPI review of Ana (11 Nov 15:00, completed 16:00), then
 *    6 on 11 Nov 21:00 and 8 on 18 Nov (own).
 *  - "R18 Newcomer" joins as one of Ben's dreamers on 3 Oct, first one-on-one (run by Ben) 15 Oct: 12 days. Ben's KPI "Days to
 *    first session" (monthly, target 7, down, set up 28 Aug): 12 on 1 Sep, 10 on 2 Oct, 9 on 1 Nov, 8 on 29 Nov.
 *  - "R18 project": an open task with Ana dated 10 Dec; unassigned: 17 Dec target, 2 Mar 2027 deadline.
 *  - "R18 circle": Zed a member since 10 Jun; one ended session, 20 Jun, Zed let in. The Fixture cohort's members are
 *    marked as decided on 25 Apr (for the "from joining" figures).
 *  - Dana's plan from the ready-made circle plan: "R18 as saved group" has a live session started from it, untouched;
 *    "R18 changed group" has an ended one with its second part renamed.
 *  - Dreams: Yara "R18 month dream" (target 2027-01) and "R18 year dream" (within a year).
 */
before(() => {
  db = openDatabase(':memory:');
  resetAndSeed(db);
  f = buildFixture(db);
  ctx = { db, viewer: viewerFor(db, f.director), now: NOW };
  const [ana, ben, dana] = [f.coach1, f.coach2, f.director];
  const director = viewerFor(db, dana);

  // A KPI review of Ana with a value recorded in it.
  ids.review = Number(db.prepare(`INSERT INTO kpi_reviews (subject_user_id, director_user_id, status, notes, private_notes, commitments, started_at, completed_at) VALUES (?, ?, 'completed', '', 'R18-PRIVATE-REVIEW-NOTE', '[]', ?, ?)`)
    .run(ana, dana, at('2026-11-11', '15:00:00'), at('2026-11-11', '16:00:00')).lastInsertRowid);
  const entry = (kpi: number, v: number, iso: string, by: number, review: number | null = null) => db.prepare(`INSERT INTO kpi_entries (kpi_id, value, note, occurred_at, source, review_id, created_by, created_at) VALUES (?, ?, '', ?, ?, ?, ?, ?)`)
    .run(kpi, v, iso, review ? 'review' : 'self', review, by, iso);
  entry(f.kpi, 4, at('2026-11-04'), ana);
  entry(f.kpi, 5, at('2026-11-11', '15:00:00'), dana, ids.review);
  entry(f.kpi, 6, at('2026-11-11', '21:00:00'), ana);
  entry(f.kpi, 8, at('2026-11-18'), ana);

  // A newcomer coached by Ben, and Ben's "Days to first session".
  const nu = Number(db.prepare(`INSERT INTO users (email, password_hash, name, role, created_at, views, is_demo) VALUES ('r18.newcomer@fixture.test', 'x', 'R18 Newcomer', 'dreamer', ?, '["dreamer"]', 0)`).run(at('2026-10-03')).lastInsertRowid);
  ids.newcomer = Number(db.prepare(`INSERT INTO dreamers (user_id, coach_user_id, program_id, status, joined_on, about) VALUES (?, ?, (SELECT program_id FROM dreamers LIMIT 1), 'active', '2026-10-03', '')`).run(nu, ben).lastInsertRowid);
  db.prepare(`INSERT INTO coaching_sessions (dreamer_id, coach_user_id, status, occurred_at, completed_at, notes, focus, created_at, updated_at) VALUES (?, ?, 'completed', ?, ?, '', '', ?, ?)`).run(ids.newcomer, ben, at('2026-10-15'), at('2026-10-15', '16:00:00'), at('2026-10-15'), at('2026-10-15'));
  ids.days = Number(db.prepare(`INSERT INTO kpis (user_id, role, name, description, unit, direction, target, cadence, created_by, created_at, updated_at) VALUES (?, 'coach', 'Days to first session', '', 'days', 'down', 7, 'monthly', ?, ?, ?)`).run(ben, ben, at('2026-08-28'), at('2026-08-28')).lastInsertRowid);
  entry(ids.days, 12, at('2026-09-01'), ben); entry(ids.days, 10, at('2026-10-02'), ben); entry(ids.days, 9, at('2026-11-01'), ben); entry(ids.days, 8, at('2026-11-29'), ben);

  // A project: one task inside the next 12 days, two unassigned outside them.
  const project = Number(db.prepare(`INSERT INTO projects (name, description, color, is_demo, created_by, created_at) VALUES ('R18 project', '', 'teal', 0, ?, ?)`).run(dana, at('2026-11-01')).lastInsertRowid);
  ids.project = project;
  const todo = Number(db.prepare(`INSERT INTO project_columns (project_id, name, position, is_done) VALUES (?, 'To do', 0, 0)`).run(project).lastInsertRowid);
  const task = (title: string, who: number | null, due: string | null, kind: string) => db.prepare(`INSERT INTO tasks (project_id, column_id, title, assignee_id, due_on, due_kind, priority, labels, checklist, position, created_by, created_at, updated_at, completed_at) VALUES (?, ?, ?, ?, ?, ?, 'normal', '[]', '[]', 0, ?, ?, ?, NULL)`)
    .run(project, todo, title, who, due, kind, dana, at('2026-11-01'), at('2026-11-01'));
  task('R18 inside', ana, '2026-12-10', 'target');
  task('R18 two days out', null, '2026-12-17', 'target');
  task('R18 in March', null, '2027-03-02', 'deadline');

  // A circle Zed joined on 10 Jun, with one ended session on 20 Jun that he was let in to.
  ids.circle = Number(db.prepare(`INSERT INTO groups (name, kind, description, facilitator_user_id, accepting, flow, is_demo, created_at) VALUES ('R18 circle', 'circle', '', ?, 0, '[]', 0, ?)`).run(ana, at('2026-06-01')).lastInsertRowid);
  db.prepare(`INSERT INTO group_members (group_id, user_id, status, note, applied_at, decided_at) VALUES (?, ?, 'member', '', ?, ?)`).run(ids.circle, f.users[0], at('2026-06-09'), at('2026-06-10', '09:00:00'));
  const gs = Number(db.prepare(`INSERT INTO group_sessions (group_id, title, status, flow, current_step, started_by, started_at, ended_at) VALUES (?, 'R18 Circle 1', 'ended', '[]', 0, ?, ?, ?)`).run(ids.circle, ana, at('2026-06-20', '18:00:00'), at('2026-06-20', '19:00:00')).lastInsertRowid);
  db.prepare(`INSERT INTO group_session_attendees (session_id, user_id, status, requested_at, decided_at, was_in) VALUES (?, ?, 'approved', ?, ?, 1)`).run(gs, f.users[0], at('2026-06-20', '18:00:00'), at('2026-06-20', '18:01:00'));
  db.prepare(`UPDATE group_members SET decided_at = ? WHERE group_id = ? AND status = 'member'`).run(at('2026-04-25', '09:00:00'), f.group);

  // Dana's plan, one session run as saved (live) and one with a part renamed (ended).
  const plan = groupPlans.createPlan(db, director, { name: 'R18 plan', starter: 'circle-classic' });
  ids.plan = plan.id;
  const mk = (name: string) => Number(db.prepare(`INSERT INTO groups (name, kind, description, facilitator_user_id, accepting, flow, is_demo, created_at) VALUES (?, 'circle', '', ?, 1, '[]', 0, ?)`).run(name, dana, at('2026-11-01')).lastInsertRowid);
  ids.savedGroup = mk('R18 as saved group'); ids.changedGroup = mk('R18 changed group');
  const saved = groups.startSession(db, director, ids.savedGroup, { planId: plan.id, title: 'As saved' });
  db.prepare('UPDATE group_sessions SET started_at = ? WHERE id = ?').run(at('2026-12-04', '10:00:00'), saved.id);
  const changed = groups.startSession(db, director, ids.changedGroup, { planId: plan.id, title: 'Changed' });
  const row = db.prepare('SELECT flow FROM group_sessions WHERE id = ?').get(changed.id) as { flow: string };
  const flow = JSON.parse(row.flow) as { title: string }[];
  flow[1]!.title = 'R18 renamed part';
  db.prepare(`UPDATE group_sessions SET flow = ?, status = 'ended', started_at = ?, ended_at = ? WHERE id = ?`).run(JSON.stringify(flow), at('2026-11-25', '18:00:00'), at('2026-11-25', '19:00:00'), changed.id);

  // Two dreams of Yara's: a target month, and a rough timeframe.
  const dream = (title: string, horizon: string | null, month: string | null) => db.prepare(`INSERT INTO dreams (dreamer_id, title, description, status, is_focus, is_private, sort_order, horizon, target_month, created_at, updated_at) VALUES (?, ?, '', 'active', 0, 0, 0, ?, ?, ?, ?)`).run(f.d[1], title, horizon, month, at('2026-10-01'), at('2026-10-01'));
  dream('R18 month dream', null, '2027-01'); dream('R18 year dream', 'within_year', null);
});
after(() => db.close());

test('r18q05: the app’s first one-on-one is set beside the logged values that may cover it; one table for a KPI looked up twice', () => {
  const out = run(ctx, 'kpi_values', { kpi_id: ids.days, from: '2026-09-01', sets_beside_the_app: true });
  const o = m(out).firstOneOnOnesInTheApp;
  // Joined since 1 Sep: only R18 Newcomer (3 Oct), first one-on-one 15 Oct = 12 days, the only first one in October.
  // Values that may cover October: 9 (1 Nov, in the first days of November). The 10 logged on 2 Oct came before the
  // first one-on-one (15 Oct) and before R18 Newcomer joined (3 Oct), so it cannot include it (round 20).
  // (Round 21) The 10 logged on 2 Oct, which a reader would take for October's figure, is named as logged before they joined.
  assert.deepEqual(o.setBesideTheLoggedValues, [{ name: 'R18 Newcomer', joinedOn: '2026-10-03', period: 'Oct 2026', daysToFirstOneOnOne: 12, loggedValuesThatMayCoverIt: [{ on: '2026-11-01', value: 9 }], loggedBeforeItSoCannotIncludeIt: [{ on: '2026-10-02', value: 10, why: 'logged before R18 Newcomer joined on 2026-10-03' }], agrees: false }]);
  const d = plainForPerson(out);
  assert.ok(d.caveats.includes('R18 Newcomer’s first one-on-one, 12 days after joining, is the only one in the app in Oct 2026, a different figure from the value logged after it that may cover that month (9 days on 1 Nov 2026); one person’s figure can neither confirm nor rule out a figure logged for the month, and what a logged value counts is not recorded.'), d.caveats.join(' | '));
  assert.ok(d.caveats.includes('The 10 days logged on 2 Oct 2026 was logged before R18 Newcomer joined on 3 Oct 2026, so it cannot include R18 Newcomer.'), d.caveats.join(' | '));
  assert.ok(d.caveats.includes('The app’s figures cover only dreamers coached by Ben Diaz now; the logged values are self-logged and are not checked by the app.'));
  assert.match(m(out).firstOneOnOnesInTheApp.words, /give no reason for a difference/);

  // Looked up again from 1 Aug (before the KPI was set up on 28 Aug): the same four rows, over wider dates. Only that
  // table is kept; a different KPI's table is never dropped.
  const wider = run(ctx, 'kpi_values', { kpi_id: ids.days, from: '2026-08-01' });
  const other = run(ctx, 'kpi_values', { kpi_id: f.kpi });
  const shown = [out.display!, wider.display!, other.display!];
  const calls = [{ tool: 'kpi_values', input: { kpi_id: ids.days, from: '2026-09-01' } }, { tool: 'kpi_values', input: { kpi_id: ids.days, from: '2026-08-01' } }, { tool: 'kpi_values', input: { kpi_id: f.kpi } }];
  assert.deepEqual(repeatedKpiTables(shown, calls), [1, 2]);
  // In the other order, the wider one (first now) is kept.
  assert.deepEqual(repeatedKpiTables([wider.display!, out.display!], [calls[1]!, calls[0]!]), [0]);
  // A narrower window with fewer rows than the other is the one left out; different KPIs are both kept.
  const nov = run(ctx, 'kpi_values', { kpi_id: ids.days, from: '2026-11-01' });
  assert.deepEqual(repeatedKpiTables([nov.display!, out.display!], [{ tool: 'kpi_values', input: { kpi_id: ids.days, from: '2026-11-01' } }, calls[0]!]), [1]);
  assert.match(SYSTEM_PROMPT, /do not call kpi_values again for that KPI with an earlier from/);
});

test('r18q08: a value recorded in the review itself is neither the baseline going into it nor a value since', () => {
  const out = run(ctx, 'kpi_values', { kpi_id: f.kpi, since_review_id: ids.review });
  const s = m(out).sinceTheReview;
  assert.equal(s.reviewOf, 'Ana Cruz');
  // 4 on 4 Nov is the last of Ana's own values before the review; 5 was recorded in it at 15:00, before 16:00.
  assert.deepEqual(s.lastValueBeforeTheReview, { on: '2026-11-04', value: 4, onTarget: false, loggedBy: 'the owner' });
  assert.deepEqual(s.recordedInTheReview, [{ on: '2026-11-11', value: 5, onTarget: false, loggedBy: 'recorded in a KPI review by Dana Fixture' }]);
  assert.deepEqual(s.valuesAfterTheReview.map((v: any) => [v.on, v.value]), [['2026-11-11', 6], ['2026-11-18', 8]]);
  // 4 → 8, higher is better: +4.
  assert.deepEqual(s.latestComparedWithTheValueBefore, { from: 4, to: 8, change: 4, movement: 'better' });
  const d = plainForPerson(out);
  assert.ok(d.caveats.includes('Since the KPI review of Ana Cruz (completed 11 Nov 2026): going into it: 4 sessions (4 Nov 2026); recorded in the review: 5 sessions (11 Nov 2026, recorded in a KPI review by Dana Fixture); after it: 6 sessions (11 Nov 2026, logged after the review ended that day), 8 sessions (18 Nov 2026).'), d.caveats.join(' | '));
  assert.doesNotMatch(JSON.stringify(out), /R18-PRIVATE-REVIEW-NOTE/);
  assert.match(SYSTEM_PROMPT, /When the question does not ask why a figure moved, do not quote a comment that gives a reason for it/);
});

test('r18q10: each unassigned task outside the window is placed by its own date', () => {
  const out = run(ctx, 'project_tasks', { project_id: ids.project, within_days: 12 });
  const o = m(out);
  // 4 Dec to 15 Dec (12 days, both ends): only "R18 inside" (10 Dec).
  assert.deepEqual(o.tasks.map((t: any) => t.title), ['R18 inside']);
  // 15 Dec → 17 Dec is 2 days; 15 Dec → 2 Mar 2027 is 16 + 31 + 28 + 2 = 77 days. The deadline is listed first.
  assert.deepEqual(o.unassignedOutsideTheseDates.tasks.map((t: any) => [t.title, t.whereItFalls]), [
    ['R18 in March', '77 days after the window ends (15 Dec 2026)'],
    ['R18 two days out', '2 days after the window ends (15 Dec 2026)'],
  ]);
  assert.match(o.datedWindowReading, /give both ends of the window as dates in the answer \(4 Dec 2026 to 15 Dec 2026\)/);
  const d = plainForPerson(out);
  assert.ok(d.caveats.includes('Outside these dates, still open with no one assigned: “R18 in March” (R18 project; deadline 2 Mar 2027, 77 days after the window ends (15 Dec 2026); normal); “R18 two days out” (R18 project; target 17 Dec 2026, 2 days after the window ends (15 Dec 2026); normal).'), d.caveats.join(' | '));
  assert.match(SYSTEM_PROMPT, /never as "just outside" or "soon" unless it is a day or two away/);
});

test('r18q13: a session run as saved is said so, a changed one is not; a live session’s polls', () => {
  const out = run(ctx, 'list_session_plans', {});
  const p = m(out).yourPlans.find((x: any) => x.planId === ids.plan);
  // The ready-made circle plan: 7 parts. The live session kept them all; the other had its second part renamed.
  assert.deepEqual(p.sessionsStartedFromIt, [
    { group: 'R18 changed group', session: 'Changed', on: '2026-11-25', partsAgainstThePlan: 'changed from the plan: 1 of its 7 parts differ or are missing' },
    { group: 'R18 as saved group', session: 'As saved', on: '2026-12-04', inProgressNow: true, partsAgainstThePlan: 'run as saved: every part is the same as the plan now' },
  ]);
  const d = plainForPerson(out);
  assert.ok(d.caveats.some((c: string) => c.includes('R18 as saved group: As saved (4 Dec 2026) from “R18 plan”, run as saved: every part is the same as the plan now')), d.caveats.join(' | '));
  assert.ok(d.caveats.some((c: string) => c.endsWith('A session keeps its own copy of its plan, so its parts can differ from the plan.')));
  assert.ok(!d.caveats.some((c: string) => /may have been changed on the day/.test(c)));
  // groups_overview: the live session's two polls, neither opened yet (the ready-made circle plan has two).
  const g = m(run(ctx, 'groups_overview', {})).groups.find((x: any) => x.name === 'R18 as saved group');
  assert.deepEqual(g.sessionInProgressNow[0].polls, { polls: 2, notOpenedYet: 2, openNow: 0, closed: 0 });
  const one = run(ctx, 'groups_overview', { group_id: ids.savedGroup });
  assert.ok(plainForPerson(one).caveats.some((c: string) => c.includes('and members not there may still join. Neither of its 2 polls has been opened yet.')), plainForPerson(one).caveats.join(' | '));
  assert.match(SYSTEM_PROMPT, /whether its polls have been opened \(polls: notOpenedYet, openNow, closed\)/);
});

test('r18q14: a scale question carries its range, so "0 to 10" is a figure the server gave', () => {
  const out = run(ctx, 'compare_surveys', { survey_ids: [f.surveyA, f.surveyB], matched: true });
  const q = m(out).questions.find((x: any) => /hopeful/.test(x.prompt));
  assert.deepEqual(q.scale, { min: 0, max: 10 });
  const res = m(run(ctx, 'survey_results', { survey_id: f.surveyB })).questions;
  assert.deepEqual(res.find((x: any) => /hopeful/.test(x.prompt)).scale, { min: 0, max: 10 });
  assert.equal(res.find((x: any) => x.type === 'single_choice').scale, undefined);
  const json = JSON.stringify(out.forModel);
  assert.deepEqual(unsupportedNumbers('On the hope question (0 to 10), the same people went from 3 and 5 to 6 and 5.', 'Did hope go up?', [json]), []);
});

test('r18q17: groups compared from first to latest carry a headline with the baseline, and the change from joining', () => {
  const out = run(ctx, 'compare_cohorts', { measure: 'satisfaction', by: 'group', mode: 'change_first_to_last' });
  const o = m(out);
  // Fixture cohort: Zed 4 → 9, Yara 5 → 5, Xan 6 → 4: start 5.0, end 6.0, change +1.0 (3 people; Wilhelmina has one value).
  // R18 circle: Zed 4 → 9, +5.0 (1 person). First values 20 Feb (Zed), 25 Feb (Yara), 10 Mar (Xan).
  assert.equal(o.headline.text, 'From each person’s first Satisfaction value in the programme (20 Feb 2026 to 10 Mar 2026), not from joining the group, to their latest: Dream Accelerator: Fixture cohort +1.0 (3 people), R18 circle +5.0 (1 person).');
  // From joining (latest value on or before the day): Fixture cohort, joined 25 Apr: Zed 6 (15 Apr) → 9, Yara 5 (20 Apr)
  // → 5, Xan 6 (10 Mar) → 4: start 17/3 = 5.67, end 6, change 1/3 = 0.33. R18 circle, joined 10 Jun: Zed 9 → 9, 0.
  const rows = o.fromJoiningTheGroup.rows.filter((x: any) => x.people > 0);
  assert.deepEqual(rows.map((x: any) => [x.name, x.people, x.meanAtStart, x.meanAtEnd, x.meanChange]), [['Dream Accelerator: Fixture cohort', 3, 5.67, 6, 0.33], ['R18 circle', 1, 9, 9, 0]]);
  // +1.0 below +5.0 from first values; 0.33 above 0 from joining: the order flips.
  assert.deepEqual(o.fromJoiningTheGroup.orderDependsOnTheStartPoint, [['Dream Accelerator: Fixture cohort', 'R18 circle']]);
  const d = plainForPerson(out);
  assert.equal(d.method.notes[0], o.headline.text);
  assert.ok(d.caveats.some((c: string) => c.startsWith('The order depends on the start point: from each person’s first value in the programme and from the day they joined the group, Dream Accelerator: Fixture cohort and R18 circle swap places')), d.caveats.join(' | '));
  // The answer check: a bare verdict sentence is sent back with the headline; one that names the baseline is not.
  const forModel = [o];
  assert.equal(baselineCheck('R18 circle has come further: +5.0 against +1.0 for the Fixture cohort. Both are small.', forModel), o.headline.text);
  assert.equal(baselineCheck('From each person’s first Satisfaction value in the programme, not from joining the group, R18 circle is +5.0 and the Fixture cohort +1.0.', forModel), null);
  assert.equal(baselineCheck('Nothing here gives a figure.', forModel), null);
  // By org there is no headline.
  assert.equal(m(run(ctx, 'compare_cohorts', { measure: 'satisfaction', by: 'org', mode: 'change_first_to_last' })).headline, undefined);
});

test('r18q21: the small-numbers caveat for one coach says what it is about', () => {
  // March: Ana ran Zed's (20 Mar) and Yara's (21 Mar) one-on-ones: 2, fewer than 3.
  const one = plainForPerson(run(ctx, 'coach_activity', { coach_id: f.coach1, from: '2026-03-01', to: '2026-03-31' }));
  assert.ok(one.caveats.includes('Small numbers: Ana Cruz ran 2 one-on-ones in this period, fewer than 3; a count this small changes a lot with one or two sessions.'), one.caveats.join(' | '));
  const all = plainForPerson(run(ctx, 'coach_activity', { from: '2026-03-01', to: '2026-03-31' }));
  assert.ok(all.caveats.includes('Small numbers: Ana Cruz ran fewer than 3 one-on-ones in this period, so a difference between coaches there may be one or two sessions.'), all.caveats.join(' | '));
  assert.match(SYSTEM_PROMPT, /name them in that sentence; never "he", "she" or "they" there/);
});

test('r18q22: everything of a person’s own since their last one-on-one, complete, group sessions included', () => {
  // Round 27 (r27q23): the list by name (drop-out questions) no longer carries it; the list by gap does.
  const out = run(ctx, 'one_on_one_gaps', {});
  const zed = m(out).people.find((x: any) => x.name === 'Zed Alphason');
  // Zed's last completed one-on-one is 5 May (the 1 Jun one is still in progress). Since then: the "Fixture: after"
  // survey (answered 11 May) and the R18 circle session (20 Jun); no check-in or written entry after 5 May.
  assert.equal(zed.lastOneOnOneOn, '2026-05-05');
  assert.deepEqual(zed.everythingOfTheirOwnSince, {
    checkInsAndWrittenEntries: { count: 0, list: [] },
    surveysAnswered: { count: 1, list: [{ on: '2026-05-11', survey: 'Fixture: after' }] },
    groupSessionsAttended: { count: 1, list: [{ on: '2026-06-20', group: 'R18 circle', session: 'R18 Circle 1' }] },
    // (Round 19) his application to R18 circle, 9 Jun, is his own too: he was let in on 10 Jun.
    groupApplications: { count: 1, list: [{ on: '2026-06-09', group: 'R18 circle', status: 'let in' }] },
  });
  // The latest-only fields stay as they were.
  assert.deepEqual(zed.answeredASurveySince, { on: '2026-05-11', survey: 'Fixture: after' });
  const d = plainForPerson(out);
  const row = (d.table!.rows as unknown[][]).find((r) => r[0] === 'Zed Alphason')!;
  assert.equal(row[d.table!.columns.indexOf('Own activity since')], 'survey answered: “Fixture: after” 11 May 2026; group session: R18 circle, R18 Circle 1 20 Jun 2026; applied to R18 circle 9 Jun 2026 (let in)');
  assert.match(m(out).words, /say "the only" or "nothing else" only from these counts/);
  for (const p of PRIVATE_TEXT) assert.ok(!JSON.stringify(out).includes(p), p);
  assert.match(SYSTEM_PROMPT, /Never say "the only thing", "nothing else" or "nothing since" about what someone did unless a result gives that list as complete/);
});

test('r18q23 and r18q24: dreams by kind of target, "Someday" apart; pay has no indirect signs', () => {
  const out = run(ctx, 'dream_timelines', {});
  // Shared dreams: Zed's three (no target: Someday), Yara's "R18 month dream" (Jan 2027) and "R18 year dream" (within a year).
  const { words, ...kinds } = m(out).dreamsByKindOfTarget;
  assert.deepEqual(kinds, { withATargetMonth: 1, roughTimeframeNoMonth: 1, someday: 3 });
  assert.match(words, /keep these three kinds apart/);
  assert.ok(plainForPerson(out).caveats.includes('Of the 5 shared dreams read: 1 with a target month, 1 with a rough timeframe and no month, 3 with no target set (“Someday”).'));
  assert.match(SYSTEM_PROMPT, /never fold "Someday" into "a year or more"/);
  assert.match(SYSTEM_PROMPT, /Pay, salary, income and raises: Dream Coach holds no pay records, and nothing it holds stands in for one/);
  assert.match(SYSTEM_PROMPT, /\(never for pay: see above\)/);
});

test('askData: a KPI looked up twice shows one table; a group verdict without its baseline is sent back once', async () => {
  const kpiModel = scriptedModel([
    toolTurn(callTool('kpi_values', { kpi_id: ids.days, from: '2026-09-01' })),
    toolTurn(callTool('kpi_values', { kpi_id: ids.days, from: '2026-08-01' })),
    textTurn('No: 0 of 4 values are at or below the target of 7.'),
  ]);
  const a1 = await askData(db, ctx.viewer, kpiModel, { question: 'Is Ben on target for days to first session?' }, { now: NOW });
  assert.equal(a1.results.length, 1);
  assert.equal(a1.results[0]!.id, 'R1');
  assert.deepEqual(a1.results[0]!.source, { tool: 'kpi_values', input: { kpi_id: ids.days, from: '2026-08-01' } });

  const groupModel = scriptedModel([
    toolTurn(callTool('compare_cohorts', { measure: 'satisfaction', by: 'group', mode: 'change_first_to_last' })),
    textTurn('R18 circle has come further: +5.0 against +1.0.'),
    textTurn('From each person’s first Satisfaction value in the programme, not from joining the group: R18 circle +5.0 (1 person), the Fixture cohort +1.0 (3 people).'),
  ]);
  const a2 = await askData(db, ctx.viewer, groupModel, { question: 'Which group came further on satisfaction?' }, { now: NOW });
  assert.equal(groupModel.requests.length, 3);
  const nudge = groupModel.requests[2]!.messages.at(-1)!.content as string;
  assert.match(nudge, /does not say what the change is measured from/);
  assert.match(nudge, /From each person’s first Satisfaction value in the programme/);
  assert.match(a2.answer, /^From each person’s first Satisfaction value/);
});
