/**
 * "Ask the data", evaluation round 10. Every expected figure below is worked out by hand from tests/api/insights-fixture.ts
 * plus the additions in `before`. The clock is fixed at Friday 4 Dec 2026 12:00 UTC (the Director's own day, offset 0).
 *  - person_overview and person_measure_history: an occasion that rated only some CARE areas has no CARE average, and
 *    that is said with the areas rated; how many CARE averages and single area ratings; each measure's occasions split
 *    into one-on-ones and self check-ins (r10q02, r10q03);
 *  - person_overview: actions completed in the last 30 days and the oldest open action (r10q03);
 *  - kpi_overview: a value logged at the start of its period is never "the final figure" of that period; a previous value
 *    from the start of its period is compared by date; who recorded review values (r10q04, r10q23);
 *  - team_workload: every open task by project and every dreamer of each coach, side by side; the effort caveat
 *    covers dreamers and sessions too (r10q09);
 *  - groups_overview: no membership history, members not active now, a small group (r10q12);
 *  - compare_surveys with an org the surveys were not sent to: "not sent", never the whole survey's totals (r10q14);
 *  - compare_cohorts: what valuesFrom counts in change mode; the method note when start and end are rounded apart
 *    (r10q15, r10q16);
 *  - person_dream_history: the largest rises keep a tie (r10q18);
 *  - shared_writing: a note on progress recorded in a one-on-one says both days (r10q19);
 *  - count_activity: who checked in, on which days, and who did not (r10q23);
 *  - the prompt carries the round 10 rules.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, type DB } from '../../server/db.ts';
import { resetAndSeed } from '../../server/seed.ts';
import * as a from '../../server/insights/analytics.ts';
import { runTool } from '../../server/insights/tools.ts';
import { SYSTEM_PROMPT } from '../../server/insights/ask.ts';
import { withTies } from '../../server/insights/teamData.ts';
import { displayForPerson, FOR_THE_AI } from '../../server/insights/forPerson.ts';
import { buildFixture, viewerFor, PRIVATE_TEXT, type Fixture } from './insights-fixture.ts';

const NOW = new Date('2026-12-04T12:00:00.000Z');
let db: DB; let f: Fixture; let ctx: a.Ctx;
const ids: Record<string, number> = {};

const run = (c: a.Ctx, name: string, input: unknown) => { const r = runTool(c, name, input); assert.ok(r.ok, JSON.stringify(r.forModel)); return r; };
/** What the model receives: JSON, so fields left undefined are gone. */
const m = (r: { forModel: unknown }) => JSON.parse(JSON.stringify(r.forModel)) as any;
const at = (day: string, time = '15:00:00') => `${day}T${time}.000Z`;

/**
 * Added to the base fixture (Dana Fixture is the Director; Ana Cruz coaches Zed, Yara, Xan; Ben Diaz coaches
 * Wilhelmina, Vee). The base fixture already gives Zed CARE on three occasions: a self check-in on 5 Mar with all four
 * areas (4, 6, 8, 6 = 6), a one-on-one on 20 Mar with only Contribution, Alignment and Relationships (10 each), and a
 * one-on-one on 5 May with all four (8 each).
 *  - Yara is paused.
 *  - Zed's actions (besides the base two shared completed ones, created 1 Mar, done 15 Mar and 15 Apr): "R10 done Oct"
 *    (done 15 Oct), "R10 done Nov" (done 20 Nov), "R10 open old" (active, set 5 Oct), "R10 open new" (active, set 25 Nov).
 *  - Zed's "Open a bakery" (base: 20 on 1 Mar, 60 on 1 May, both self): 70 (1 Jun, one-on-one by Ana), 75 (1 Jul, self),
 *    80 (1 Aug, one-on-one by Ana), 78 (1 Sep, self). Steps +40, +10, +5, +5, −2. A note by Zed written 2 Aug on the
 *    1 Aug value: "Baked for the market stall."
 *  - Xan: a self check-in satisfaction of 5 on 1 Apr (between his 6 on 10 Mar and 4 on 30 Apr, both one-on-one).
 *  - Vee: two self check-ins on 1 Dec, each with a shared Energy rating.
 *  - Ben's weekly KPI "R10 sessions held" (sessions, target 5): 4, 5, 3 on Mondays 9, 16, 23 Nov; nothing this week.
 *  - "R10 Alpha" org: three new dreamers, commitment 7 → 8, 6 → 8, 6 → 7 (start 19/3, end 23/3, change 4/3).
 *  - "R10 Elsewhere" org: no members, sent no survey.
 *  - Two projects: "R10 alpha" with Ana's "Task one" (target 10 Dec), "R10 beta" with Ana's "Task two" (deadline 20 Dec,
 *    Ana's #1).
 */
before(() => {
  db = openDatabase(':memory:');
  resetAndSeed(db);
  f = buildFixture(db);
  ctx = { db, viewer: viewerFor(db, f.director), now: NOW };
  const [ana, ben, dana] = [f.coach1, f.coach2, f.director];
  const zed = f.d[0]!; const zedUser = f.users[0]!;
  db.prepare(`UPDATE dreamers SET status = 'paused' WHERE id = ?`).run(f.d[1]);

  let aid = 991_000_000;
  const action = (title: string, status: string, created: string, completed: string | null) => db.prepare(`INSERT INTO actions (id, dreamer_id, title, details, status, is_private, created_by, created_at, completed_at, archived_at, updated_at) VALUES (?, ?, ?, '', ?, 0, ?, ?, ?, NULL, ?)`)
    .run(++aid, zed, title, status, zedUser, at(created), completed ? at(completed) : null, at(completed ?? created));
  action('R10 done Oct', 'completed', '2026-09-20', '2026-10-15');
  action('R10 done Nov', 'completed', '2026-10-20', '2026-11-20');
  action('R10 open old', 'active', '2026-10-05', null);
  action('R10 open new', 'active', '2026-11-25', null);

  const bakery = (db.prepare(`SELECT id FROM dreams WHERE dreamer_id = ? AND title = 'Open a bakery'`).get(zed) as { id: number }).id;
  ids.bakery = bakery;
  let pid = 991_010_000;
  const prog = (day: string, value: number, source: 'self' | 'session') => { const id = ++pid; db.prepare(`INSERT INTO dream_progress (id, dreamer_id, dream_id, value, occurred_at, source, recorded_by, is_private, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`).run(id, zed, bakery, value, at(day), source, source === 'self' ? zedUser : ana, at(day), at(day)); return id; };
  prog('2026-06-01', 70, 'session'); prog('2026-07-01', 75, 'self'); const aug1 = prog('2026-08-01', 80, 'session'); prog('2026-09-01', 78, 'self');
  db.prepare(`INSERT INTO journal_entries (id, dreamer_id, body, occurred_at, is_private, source, progress_id, dream_id, author_id, created_at, updated_at) VALUES (991020001, ?, 'Baked for the market stall.', ?, 0, 'self', ?, ?, ?, ?, ?)`).run(zed, at('2026-08-01'), aug1, bakery, zedUser, at('2026-08-02'), at('2026-08-02'));

  // Xan's self check-in satisfaction, and Vee's two check-ins on 1 Dec.
  let cid = 991_030_000; let rid = 991_040_000;
  const checkIn = (i: number, day: string, time: string, category: string, value: number) => {
    const c = ++cid;
    db.prepare('INSERT INTO check_ins (id, dreamer_id, occurred_at, created_by, created_at) VALUES (?, ?, ?, ?, ?)').run(c, f.d[i], at(day, time), f.users[i], at(day, time));
    db.prepare(`INSERT INTO ratings (id, dreamer_id, category, value, occurred_at, source, session_id, check_in_id, recorded_by, is_private, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'self', NULL, ?, ?, 0, ?, ?)`).run(++rid, f.d[i], category, value, at(day, time), c, f.users[i], at(day, time), at(day, time));
  };
  checkIn(2, '2026-04-01', '10:00:00', 'satisfaction', 5);
  checkIn(4, '2026-12-01', '09:00:00', 'energy', 6);
  checkIn(4, '2026-12-01', '20:00:00', 'energy', 7);

  // Ben's weekly KPI, logged on Mondays.
  ids.kpi = Number(db.prepare(`INSERT INTO kpis (user_id, role, name, description, unit, direction, target, cadence, created_by, created_at, updated_at) VALUES (?, 'coach', 'R10 sessions held', '', 'sessions', 'up', 5, 'weekly', ?, ?, ?)`).run(ben, ben, at('2026-11-01'), at('2026-11-01')).lastInsertRowid);
  for (const [day, v] of [['2026-11-09', 4], ['2026-11-16', 5], ['2026-11-23', 3]] as const) db.prepare(`INSERT INTO kpi_entries (kpi_id, value, note, occurred_at, source, created_by, created_at) VALUES (?, ?, '', ?, 'self', ?, ?)`).run(ids.kpi, v, at(day, '21:00:00'), ben, at(day, '21:00:00'));

  // New orgs and dreamers.
  const program = (db.prepare('SELECT program_id FROM dreamers WHERE id = ?').get(zed) as { program_id: number }).program_id;
  const org = (name: string) => Number(db.prepare('INSERT INTO orgs (name, is_demo, created_at) VALUES (?, 0, ?)').run(name, at('2026-01-01')).lastInsertRowid);
  ids.alpha = org('R10 Alpha'); ids.elsewhere = org('R10 Elsewhere');
  [[7, 8], [6, 8], [6, 7]].forEach(([s, e], i) => {
    const u = Number(db.prepare(`INSERT INTO users (email, password_hash, name, role, created_at, views, is_demo) VALUES (?, 'x', ?, 'dreamer', ?, '["dreamer"]', 0)`).run(`r10.alpha.${i}@fixture.test`, `R10 Alpha P${i + 1}`, at('2026-01-01')).lastInsertRowid);
    db.prepare('INSERT INTO org_members (org_id, user_id, created_at) VALUES (?, ?, ?)').run(ids.alpha, u, at('2026-01-05'));
    const d = Number(db.prepare(`INSERT INTO dreamers (user_id, coach_user_id, program_id, status, joined_on, about) VALUES (?, ?, ?, 'active', '2026-01-05', '')`).run(u, ben, program).lastInsertRowid);
    for (const [day, v] of [['2026-03-01', s], ['2026-09-01', e]] as const) db.prepare(`INSERT INTO ratings (id, dreamer_id, category, value, occurred_at, source, session_id, check_in_id, recorded_by, is_private, created_at, updated_at) VALUES (?, ?, 'commitment', ?, ?, 'session', NULL, NULL, ?, 0, ?, ?)`).run(++rid, d, v, at(day), ben, at(day), at(day));
  });

  // Two projects with Ana's tasks.
  const project = (name: string) => {
    const p = Number(db.prepare(`INSERT INTO projects (name, description, color, is_demo, created_by, created_at) VALUES (?, '', 'teal', 0, ?, ?)`).run(name, dana, at('2026-11-01')).lastInsertRowid);
    const todo = Number(db.prepare(`INSERT INTO project_columns (project_id, name, position, is_done) VALUES (?, 'To do', 0, 0)`).run(p).lastInsertRowid);
    db.prepare(`INSERT INTO project_columns (project_id, name, position, is_done) VALUES (?, 'Done', 1, 1)`).run(p);
    return { p, todo };
  };
  const task = (pr: { p: number; todo: number }, title: string, due: string, kind: string) => Number(db.prepare(`INSERT INTO tasks (project_id, column_id, title, assignee_id, due_on, due_kind, priority, labels, checklist, position, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'normal', '[]', '[]', 0, ?, ?, ?)`).run(pr.p, pr.todo, title, ana, due, kind, dana, at('2026-11-01'), at('2026-11-01')).lastInsertRowid);
  task(project('R10 alpha'), 'Task one', '2026-12-10', 'target');
  const two = task(project('R10 beta'), 'Task two', '2026-12-20', 'deadline');
  db.prepare(`INSERT INTO team_priorities (user_id, task_id, rank, updated_at) VALUES (?, ?, 1, ?)`).run(ana, two, at('2026-11-02'));
});
after(() => db.close());

test('person_overview: CARE averages and single area ratings, the occasion with no CARE average, occasions by kind (r10q02, r10q03)', () => {
  const out = run(ctx, 'person_overview', { dreamer_id: f.d[0] });
  const r = m(out);
  // CARE averages: 5 Mar check-in (6) and 5 May one-on-one (8). Area ratings: Contribution, Alignment and Relationships
  // on 5 Mar, 20 Mar and 5 May (3 each); Energy on 5 Mar and 5 May (2): 11.
  assert.deepEqual([r.careCounts.careAverages, r.careCounts.areaRatings], [2, 11]);
  assert.deepEqual(r.careCounts.byArea.map((x: any) => x.ratings), [3, 3, 3, 2]);
  assert.deepEqual(r.careCounts.occasionsWithoutACareAverage, [{ on: '2026-03-20', from: 'one-on-one, recorded by Ana Cruz', areasRated: ['Contribution', 'Alignment', 'Relationships'], areasNotRated: ['Energy'] }]);
  assert.match(r.careCounts.words, /give both: 2 CARE averages \(1 from one-on-ones, 1 from self check-ins\), then the area ratings as one total split by source/);
  // Of the 11 area ratings: 4 from the 5 Mar self check-in, 3 + 4 from the one-on-ones of 20 Mar and 5 May (round 13).
  assert.deepEqual([r.careCounts.areaRatingsBySource.fromOneOnOnes, r.careCounts.areaRatingsBySource.fromSelfCheckIns, r.careCounts.areaRatingsBySource.total], [7, 4, 11]);
  const care = r.measures.find((x: any) => x.measure === 'care_average');
  assert.deepEqual([care.occasions.oneOnOnes, care.occasions.selfCheckIns], [1, 1]);
  assert.match(care.occasions.words, /over 1 one-on-one and 1 self check-in/);
  // Satisfaction: 4 values, all recorded in sessions: "over 4 one-on-ones", never "sessions and check-ins".
  const sat = r.measures.find((x: any) => x.measure === 'satisfaction');
  assert.deepEqual([sat.occasions.oneOnOnes, sat.occasions.selfCheckIns], [4, 0]);
  assert.match(sat.occasions.words, /^all 4 one-on-ones: say “over 4 one-on-ones”/);
  const row = (what: string) => out.display!.table.rows.find((x) => x[0] === what)?.[1];
  assert.equal(row('CARE average'), '2 CARE averages (from 1 one-on-one and 1 self check-in); one-on-one on 20 Mar 2026 rated only 3 of 4 areas, so it has no CARE average: first 6 (5 Mar 2026), latest 8 (5 May 2026), lowest 6, highest 8');
  assert.ok(out.display!.caveats.includes('One occasion has no CARE average because not all four areas were rated: a one-on-one (recorded by Ana Cruz) on 20 Mar 2026 rated only 3 of the 4 CARE areas (Contribution, Alignment, Relationships; not Energy). Their area ratings still count under each area.'));
  assert.doesNotMatch(r.words, /over N sessions and check-ins/);
  for (const s of PRIVATE_TEXT) assert.ok(!JSON.stringify(r).includes(s), s);
});

test('person_measure_history: the CARE occasion without an average is said, with the areas rated (r10q02)', () => {
  const r = m(run(ctx, 'person_measure_history', { dreamer_id: f.d[0], measure: 'care_average' }));
  assert.deepEqual(r.history.map((v: any) => [v.on, v.value]), [['2026-03-05', 6], ['2026-05-05', 8]]);
  assert.deepEqual(r.occasionsWithoutACareAverage.occasions, [{ on: '2026-03-20', from: 'one-on-one, recorded by Ana Cruz', areasRated: ['Contribution', 'Alignment', 'Relationships'], areasNotRated: ['Energy'] }]);
  assert.ok(r.caveats.some((c: string) => c.startsWith('One occasion has no CARE average because not all four areas were rated: a one-on-one (recorded by Ana Cruz) on 20 Mar 2026')));
  // A single area is never "incomplete".
  assert.equal(m(run(ctx, 'person_measure_history', { dreamer_id: f.d[0], measure: 'energy' })).occasionsWithoutACareAverage, undefined);
});

test('person_overview: intention items in the last 30 days and the oldest open intention item (r10q03)', () => {
  const out = run(ctx, 'person_overview', { dreamer_id: f.d[0] });
  const act = m(out).actions;
  // From 4 Nov 12:00: only "R10 done Nov" (20 Nov). From 5 Sep 12:00: 15 Oct and 20 Nov. Oldest open: set 5 Oct, 60 days.
  assert.deepEqual([act.completedLast30Days, act.completedLast90Days], [1, 2]);
  assert.deepEqual(act.oldestOpenAction, { title: { text: 'R10 open old' }, setOn: '2026-10-05', daysAgo: 60 });
  assert.match(act.words, /give completedLast30Days beside completedLast90Days/);
  assert.equal(out.display!.table.rows.find((x) => x[0] === 'Intention items, last 30 days')![1], '1 completed; oldest open intention item “R10 open old”, set 5 Oct 2026 (60 days ago)');
});

test('kpi_overview: a value logged at the start of its period is not called that period’s final figure (r10q04, r10q23)', () => {
  const out = run(ctx, 'kpi_overview', {});
  const r = m(out);
  const weekly = r.currentPeriodSummary.byCadence.find((c: any) => c.cadence === 'weekly');
  // This week runs Mon 30 Nov to Sun 6 Dec; Ben's value of 3 was logged on Monday 23 Nov, the first day of its week.
  assert.deepEqual(weekly.noValueYetThisPeriod.latestValuesFromEarlierPeriods, [{ kpi: 'Ben Diaz’s “R10 sessions held”', value: '3 sessions', on: '2026-11-23', period: 'the week starting 23 Nov 2026', loggedEarlyInThatPeriod: true }]);
  assert.equal(weekly.noValueYetThisPeriod.words, 'Their latest values were logged before this week began (Ben Diaz’s “R10 sessions held”: 3 sessions on Mon 23 Nov 2026, the start of the week starting 23 Nov 2026, so it may be the figure for the week before). What span each one measures is not recorded. They are not figures for this week in progress: do not say “the week is not over” about them.');
  const shown = displayForPerson(out.display!);
  assert.ok(!shown.caveats.some((c) => /final figure/.test(c)), 'no caveat calls a value a final figure');
  const weeklyCaveat = shown.caveats.find((c) => c.startsWith('Weekly KPIs'))!;
  assert.match(weeklyCaveat, /3 sessions on Mon 23 Nov 2026, the start of the week starting 23 Nov 2026, so it may be the figure for the week before\)\. What span each one measures is not recorded\. They are not figures for this week in progress\.$/);
  // The previous value of "R10 sessions held" (5, Monday 16 Nov) and of "Fixture sessions held" (5, 1 Apr) were logged
  // at the start of their periods: compared by date.
  const k = (id: number) => r.kpis.find((x: any) => x.kpiId === id);
  assert.equal(k(ids.kpi).previousValueFrom.loggedEarlyInItsPeriod, true);
  assert.match(k(f.kpi).previousValueFrom.compareByDate, /^The previous value was logged on 1 Apr 2026, the start of Apr 2026, so it may be the figure for the month before: compare with it by its date \(“up from 5 sessions on 1 Apr”\), never “earlier in the month”\.$/);
  assert.match(SYSTEM_PROMPT, /latestValuesFromEarlierPeriods/);
  assert.doesNotMatch(SYSTEM_PROMPT, /holds an earlier period's final figure/);
});

test('kpi_overview: who recorded values in a KPI review (r10q04)', () => {
  // A value Dana (the Director asking) recorded in a review.
  const k2 = Number(db.prepare(`INSERT INTO kpis (user_id, role, name, description, unit, direction, target, cadence, created_by, created_at, updated_at) VALUES (?, 'coach', 'R10 reviewed', '', '', 'up', 3, 'monthly', ?, ?, ?)`).run(f.coach1, f.coach1, at('2026-10-01'), at('2026-10-01')).lastInsertRowid);
  db.prepare(`INSERT INTO kpi_entries (kpi_id, value, note, occurred_at, source, created_by, created_at) VALUES (?, 1, '', ?, 'review', ?, ?)`).run(k2, at('2026-11-12'), f.director, at('2026-11-12'));
  const out = run(ctx, 'kpi_overview', { owner_id: f.coach1 });
  assert.deepEqual(m(out).kpis.find((x: any) => x.kpiId === k2).valuesRecordedInAKpiReviewBy, ['you (the Director asking)']);
  assert.ok(displayForPerson(out.display!).caveats.some((c) => /Ana Cruz’s “R10 reviewed”: 1 on 12 Nov 2026\. Recorded in the review by you\.$/.test(c)));
  db.prepare('DELETE FROM kpi_entries WHERE kpi_id = ?').run(k2);
  db.prepare('DELETE FROM kpis WHERE id = ?').run(k2);
});

test('team_workload: every open task by project and every dreamer of each coach, side by side (r10q09)', () => {
  const out = run(ctx, 'team_workload', {});
  const r = m(out);
  const ana = r.people.find((p: any) => p.name === 'Ana Cruz');
  assert.deepEqual(ana.namesOfTheirDreamers, [{ name: 'Xan Gammage', status: 'active' }, { name: 'Yara Betancourt', status: 'paused' }, { name: 'Zed Alphason', status: 'active' }]);
  assert.match(r.comparingPeople, /list every open task for each person from openTasks, grouped by project/);
  assert.match(r.comparingPeople, /do not show effort or hours, and that the records cannot say who has more on their plate/);
  const cols = out.display!.table.columns;
  assert.deepEqual(cols.slice(-3), ['Open tasks', 'Dreamers coached', 'Dreamers now']);
  const anaRow = out.display!.table.rows.find((x) => x[0] === 'Ana Cruz')!;
  // Dates ahead, soonest first: 10 Dec, then 20 Dec.
  assert.equal(anaRow[cols.indexOf('Open tasks')], 'R10 alpha: Task one (To do; Target 10 Dec 2026) · R10 beta: Task two (To do; Deadline 20 Dec 2026; top 3: Ana Cruz #1)');
  assert.equal(anaRow[cols.indexOf('Dreamers coached')], 'Xan Gammage, Yara Betancourt (paused), Zed Alphason');
  assert.ok(out.display!.caveats.includes('Counts of tasks, dreamers or sessions do not show effort or hours: dreamers need different amounts of time, and these records cannot show who has more on their plate.'));
  assert.match(SYSTEM_PROMPT, /When asked to put people's projects, tasks or dreamers side by side, give the full lists/);
});

test('groups_overview: no membership history, members not active now, a small group (r10q12)', () => {
  const out = run(ctx, 'groups_overview', { group_id: f.group });
  const r = m(out);
  // Members: Zed, Yara (paused), Xan, Wilhelmina and Ben Diaz (a coach): 5.
  assert.deepEqual(r.membersNotActiveNow, [{ name: 'Yara Betancourt', status: 'paused' }]);
  assert.match(r.membersAreAsOfToday, /never say a group “kept all its members”, “lost nobody”/);
  const c = out.display!.caveats;
  assert.ok(c.includes('Dream Coach keeps only today’s member list. It does not record when members joined, and removed members are not kept, so someone who left or was removed does not appear in any session’s “not there” list.'));
  assert.ok(c.includes('Dream Accelerator: Fixture cohort is a small group (5 members), so one person coming or not changes its figures a lot.'));
  assert.ok(c.includes('Not active now: Yara Betancourt (paused).'));
  assert.ok(out.display!.method.notes.includes('“Members not there” is worked out against today’s member list.'));
  assert.match(SYSTEM_PROMPT, /say plainly that the app keeps no membership history/);
});

test('compare_surveys with an org: not sent there is "not sent", never the whole survey’s totals (r10q14)', () => {
  // Neither survey was sent to anyone at R10 Elsewhere: nothing to compare, said plainly.
  const none = runTool(ctx, 'compare_surveys', { survey_ids: [f.surveyA, f.surveyB], org_id: ids.elsewhere });
  assert.equal(none.ok, false);
  assert.equal((none.forModel as any).error, 'None of these surveys was sent to anyone at R10 Elsewhere, so there is nothing to compare there. Each survey’s audience shows which orgs it was sent to.');
  // Southside: "before" was not sent there (0), "after" was sent to Vee, who did not answer (0 of 1).
  const out = run(ctx, 'compare_surveys', { survey_ids: [f.surveyA, f.surveyB], org_id: f.org2 });
  const r = m(out);
  const before = r.surveys.find((s: any) => s.id === f.surveyA); const afterS = r.surveys.find((s: any) => s.id === f.surveyB);
  assert.deepEqual([before.everyoneSentTo, before.everyoneWhoAnswered, afterS.everyoneSentTo, afterS.everyoneWhoAnswered], [0, 0, 1, 0]);
  assert.match(before.notSentToOrg, /not sent to anyone at Southside Fixture: say “not sent”/);
  assert.equal(afterS.notSentToOrg, undefined);
  assert.ok(out.display!.caveats.includes('Not sent to anyone at Southside Fixture: “Fixture: before”.'));
  assert.match(out.display!.method.people, /In all at Southside Fixture: “Fixture: before” was not sent there, 0 of 1 answered “Fixture: after”\.$/);
  // With no org, the whole surveys' totals as before: "before" 3 of 3, "after" 3 of 4.
  const all = m(run(ctx, 'compare_surveys', { survey_ids: [f.surveyA, f.surveyB] }));
  assert.deepEqual(all.surveys.map((s: any) => [s.everyoneSentTo, s.everyoneWhoAnswered]), [[3, 3], [4, 3]]);
});

test('compare_cohorts: valuesFrom covers the first and latest values only; every value is counted beside it (r10q15)', () => {
  const r = m(run(ctx, 'compare_cohorts', { measure: 'satisfaction', by: 'org', mode: 'change_first_to_last' }));
  const north = r.rows.find((x: any) => x.name === 'Northside Fixture');
  // Pairs: Zed (4 → 9), Yara (5 → 5), Xan (6 → 4): 6 first and latest values, all one-on-ones. Every value: Zed 4,
  // Yara 2 (her private 10 unread), Xan 3 (with his 1 Apr self check-in): 9, one a self check-in.
  assert.deepEqual(north.valuesFrom, { recordedByACoachInAOneOnOne: 6, selfCheckIns: 0 });
  assert.equal(north.valuesFromCovers, 'only the 6 first and latest values compared (each person’s first and latest), not every value these people have');
  assert.deepEqual(north.everyValueOfThesePeople, { values: 9, recordedByACoachInAOneOnOne: 8, selfCheckIns: 1 });
  assert.match(r.valuesFromMeans, /counts only the first and latest values compared/);
});

test('compare_cohorts: the method note says when start and end are rounded apart from the change (r10q16)', () => {
  const out = run(ctx, 'compare_cohorts', { measure: 'commitment', by: 'org', mode: 'change_first_to_last' });
  // R10 Alpha: start 19/3 = 6.33, end 23/3 = 7.67, change 4/3 = +1.33 (7.67 − 6.33 = 1.34).
  assert.deepEqual(out.display!.table.rows.find((x) => x[0] === 'R10 Alpha'), ['R10 Alpha', '3 of 3', '6.33', '7.67', '+1.33']);
  const notes = out.display!.method.notes;
  assert.ok(notes.includes('Every row is shown to two decimals, so close figures are not rounded together. The change is the exact mean of each person’s own change, rounded once, so for R10 Alpha the start and end shown can differ from it by 0.01; for the other rows they subtract to the change as shown.'));
  assert.ok(!notes.some((n) => n.startsWith('Every row is shown to two decimals (so start and end subtract')), 'no note says every row subtracts');
  assert.match(m(out).startAndEndRoundedSeparately.words, /add a short note in the same sentence that they are rounded separately/);
  assert.doesNotMatch(SYSTEM_PROMPT, /so start and end subtract to the change\./);
});

test('person_dream_history: the largest rises keep a tie for the last place (r10q18)', () => {
  const out = run(ctx, 'person_dream_history', { dreamer_id: f.d[0], dream_id: ids.bakery });
  const d = m(out).dreams[0];
  // 20 → 60 → 70 → 75 → 80 → 78: steps +40 (1 May), +10 (1 Jun), +5 (1 Jul), +5 (1 Aug), −2 (1 Sep).
  assert.deepEqual(d.biggestRises.map((v: any) => [v.on, v.step]), [['2026-05-01', 40], ['2026-06-01', 10], ['2026-07-01', 5], ['2026-08-01', 5]]);
  assert.match(d.biggestRisesTied, /^4 steps, not 3, because the last ones are tied at \+5/);
  assert.deepEqual(d.biggestFalls.map((v: any) => [v.on, v.step]), [['2026-09-01', -2]]);
  assert.ok(out.display!.method.notes.includes('Largest rises on “Open a bakery”: +40 (1 May 2026), +10 (1 Jun 2026), +5 (1 Jul 2026), +5 (1 Aug 2026) (the last ones are tied).'));
  assert.deepEqual(withTies([5, 4, 3, 3, 3, 1], 3, (x) => x), [5, 4, 3, 3, 3]);
  assert.deepEqual(withTies([5, 4, 3, 2], 3, (x) => x), [5, 4, 3]);
  assert.match(SYSTEM_PROMPT, /include every value tied with the last one named/);
});

test('shared_writing: a note on progress recorded in a one-on-one says both days; writing is not check-ins (r10q19, r10q23)', () => {
  const r = m(run(ctx, 'shared_writing', { cohort: { dreamer_id: f.d[0] }, from: '2026-08-01', to: '2026-08-31' }));
  const e = r.entries.find((x: any) => x.text === 'Baked for the market stall.');
  assert.equal(e.on, '2026-08-02');
  assert.deepEqual({ ...e.progressUpdate, words: undefined }, { on: '2026-08-01', value: 80, recordedBy: 'Ana Cruz (coach, in a one-on-one)', words: undefined });
  assert.equal(e.progressUpdate.words, 'a note written on 2026-08-02 about a progress update made on 2026-08-01 in a one-on-one, recorded by Ana Cruz: say what they wrote and when they wrote it, and that it is about the progress recorded on 2026-08-01 in that one-on-one (“wrote on 2026-08-02 about the progress recorded in their 2026-08-01 one-on-one”), not that something happened on 2026-08-02');
  assert.match(r.themesAndQuotes, /Every quoted entry about a dream \(about\) names that dream in your sentence/);
  assert.match(r.themesAndQuotes, /This is shared writing, not a record of check-ins/);
  assert.match(SYSTEM_PROMPT, /Shared writing is not a record of check-ins/);
});

test('count_activity: who checked in, on which days, and who did not (r10q23)', () => {
  // Ben's dreamers: Wilhelmina, Vee and the three R10 Alpha dreamers. Since 30 Nov only Vee checked in, twice on 1 Dec.
  const out = run(ctx, 'count_activity', { kind: 'self_check_ins', cohort: { coach_id: f.coach2 }, from: '2026-11-30' });
  const r = m(out);
  assert.equal(r.total, 2);
  assert.deepEqual(r.byPerson, [{ name: 'Vee Epsilonas', count: 2, days: ['2026-12-01', '2026-12-01'] }]);
  assert.deepEqual(r.peopleWithNone, ['R10 Alpha P1', 'R10 Alpha P2', 'R10 Alpha P3', 'Wilhelmina Deltoro']);
  assert.deepEqual(out.display!.method.notes, ['By person: Vee Epsilonas 2 (1 Dec 2026, 1 Dec 2026).', 'None in this period: R10 Alpha P1, R10 Alpha P2, R10 Alpha P3, Wilhelmina Deltoro.']);
  // Ana's dreamers, all dates: Zed's 5 Mar check-in and Xan's 1 Apr one. Yara's check-in has only private entries, so
  // for staff it does not exist and she is among those with none.
  const ana = m(run(ctx, 'count_activity', { kind: 'self_check_ins', cohort: { coach_id: f.coach1 } }));
  assert.deepEqual(ana.byPerson, [{ name: 'Xan Gammage', count: 1, days: ['2026-04-01'] }, { name: 'Zed Alphason', count: 1, days: ['2026-03-05'] }]);
  assert.deepEqual(ana.peopleWithNone, ['Yara Betancourt']);
  for (const s of PRIVATE_TEXT) assert.ok(!JSON.stringify(ana).includes(s), s);
});

test('round 10 notes a person reads carry no instruction to the AI', () => {
  const outs = [
    run(ctx, 'person_overview', { dreamer_id: f.d[0] }), run(ctx, 'person_measure_history', { dreamer_id: f.d[0], measure: 'care_average' }),
    run(ctx, 'kpi_overview', {}), run(ctx, 'team_workload', {}), run(ctx, 'groups_overview', { group_id: f.group }),
    run(ctx, 'compare_surveys', { survey_ids: [f.surveyA, f.surveyB], org_id: f.org2 }), run(ctx, 'compare_cohorts', { measure: 'commitment', by: 'org', mode: 'change_first_to_last' }),
    run(ctx, 'person_dream_history', { dreamer_id: f.d[0], dream_id: ids.bakery }), run(ctx, 'count_activity', { kind: 'self_check_ins', cohort: { coach_id: f.coach2 } }),
  ];
  for (const o of outs) {
    const shown = displayForPerson(o.display!);
    for (const t of [...shown.caveats, ...shown.method.notes]) assert.ok(!FOR_THE_AI.test(t), t);
  }
});
