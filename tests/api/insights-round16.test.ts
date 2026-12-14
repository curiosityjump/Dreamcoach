/**
 * "Ask the data", evaluation round 16. Every expected figure below is worked out by hand from tests/api/insights-fixture.ts
 * plus the additions in `before`. The clock is fixed at Friday 4 Dec 2026 12:00 UTC (the Director's own day, offset 0).
 *  - coach_activity: each person's last group session run by their own coach beside their last one-on-one, and who has
 *    gone longest without seeing their coach on each reading (r16q02);
 *  - the "not an earlier intake" sentence is for drop-out and retention answers only (r16q02, r16q03);
 *  - kpi_values: a value logged in the first days of its period names the period before, for the app's own figure (r16q05);
 *    "days to first session" is checked against who joined as one of the owner's dreamers and their first one-on-one (r16q08);
 *  - project_tasks: unassigned open tasks outside a dated window (r16q10);
 *  - team_workload: no other duties to explain a smaller count; checklist steps are steps of a task (r16q11);
 *  - groups_overview: open to applications; a session left open for hours (r16q13);
 *  - compare_cohorts by group: first values from before the group's first session are said (r16q17);
 *  - person_measure_history: shared words written beside a value, never private ones (r16q18);
 *  - count_activity: the figure without paused people on the "counting sessions" basis too (r16q21);
 *  - person_overview: one copy-ready path sentence with every fall, and the answer check for dropped falls (r16q22).
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, type DB } from '../../server/db.ts';
import { resetAndSeed } from '../../server/seed.ts';
import * as a from '../../server/insights/analytics.ts';
import { runTool } from '../../server/insights/tools.ts';
import { SYSTEM_PROMPT, fallsCheck } from '../../server/insights/ask.ts';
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
};

/**
 * Added to the base fixture (Ana Cruz coaches Zed, Yara, Xan; Ben Diaz coaches Wilhelmina, Vee; the Fixture cohort is
 * Ana's group, not open to applications, with Zed, Yara, Xan and Wilhelmina as members; it met 1 Mar (Zed, Yara),
 * 1 Apr and 1 May (Zed, Yara, Xan); base one-on-ones: Zed 20 Mar and 5 May, Yara 21 Mar, all Ana's).
 *  - Wilhelmina is paused. Vee joined on 3 Oct (everyone else on 5 Jan).
 *  - One-on-ones: Zed 5 Oct, Yara 8 Oct, Xan 10 Nov (Ana); Wilhelmina 2 Oct, Vee 15 Oct and 19 Nov (Ben).
 *    Vee's 15 Oct one-on-one rates her Energy 5, with Ben's shared note "R16-COACH-NOTE".
 *  - Fixture cohort sessions run by Ana: "R16 Session" on 14 Oct (Zed let in), "R16 Other" on 20 Oct (Wilhelmina let in).
 *  - "R16 Late group" (Ben's, open to applications; Xan a member): "Session 1" on 1 Jun (Xan let in), and "Session 2"
 *    started 3 Dec 15:24 UTC, still live, nobody let in.
 *  - Yara's Satisfaction: 8 on 1 Sep, 6 on 1 Oct, 9 on 1 Nov (after the base 5 on 25 Feb and 5 on 20 Apr).
 *  - KPIs: Ana's "R16 group sessions facilitated" (monthly, no target; 2 on 1 Nov, 2 on 29 Nov) and "R16 shadowed"
 *    (no app record; 1 on 1 Nov); Ben's "R16 days to first session" (monthly, lower is better, target 7; 8 on 1 Nov).
 *  - "R16 project": open tasks dated 10 Dec (no one), 6 Dec deadline (Ana), 2 Mar 2027 deadline (no one), undated
 *    (no one, nice to have); a done task with no one on 5 Jan 2027.
 */
before(() => {
  db = openDatabase(':memory:');
  resetAndSeed(db);
  f = buildFixture(db);
  ctx = { db, viewer: viewerFor(db, f.director), now: NOW };
  const [ana, ben, dana] = [f.coach1, f.coach2, f.director];
  let rid = 970_000_000;
  db.prepare(`UPDATE dreamers SET status = 'paused' WHERE id = ?`).run(f.d[3]);
  db.prepare(`UPDATE dreamers SET joined_on = '2026-10-03' WHERE id = ?`).run(f.d[4]);
  const session = (dreamer: number, coach: number, day: string) => Number(db.prepare(`INSERT INTO coaching_sessions (dreamer_id, coach_user_id, status, occurred_at, completed_at, notes, focus, created_at, updated_at) VALUES (?, ?, 'completed', ?, ?, '', '', ?, ?)`).run(dreamer, coach, at(day), at(day, '16:00:00'), at(day), at(day)).lastInsertRowid);
  session(f.d[0]!, ana, '2026-10-05'); session(f.d[1]!, ana, '2026-10-08'); session(f.d[2]!, ana, '2026-11-10');
  session(f.d[3]!, ben, '2026-10-02'); const veeFirst = session(f.d[4]!, ben, '2026-10-15'); session(f.d[4]!, ben, '2026-11-19');
  const rate = (dreamer: number, category: string, day: string, value: number, by: number, sessionId: number | null = null) => {
    const id = ++rid;
    db.prepare(`INSERT INTO ratings (id, dreamer_id, category, value, occurred_at, source, session_id, check_in_id, recorded_by, is_private, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'session', ?, NULL, ?, 0, ?, ?)`).run(id, dreamer, category, value, at(day), sessionId, by, at(day), at(day));
    return id;
  };
  const veeEnergy = rate(f.d[4]!, 'energy', '2026-10-15', 5, ben, veeFirst);
  db.prepare(`INSERT INTO journal_entries (id, dreamer_id, body, occurred_at, is_private, source, check_in_id, rating_id, progress_id, dream_id, category, author_id, created_at, updated_at) VALUES (?, ?, 'R16-COACH-NOTE', ?, 0, 'session', NULL, ?, NULL, NULL, 'energy', ?, ?, ?)`)
    .run(++rid, f.d[4], at('2026-10-15'), veeEnergy, ben, at('2026-10-15'), at('2026-10-15'));
  rate(f.d[1]!, 'satisfaction', '2026-09-01', 8, ana); rate(f.d[1]!, 'satisfaction', '2026-10-01', 6, ana); rate(f.d[1]!, 'satisfaction', '2026-11-01', 9, ana);

  const gs = (group: number, title: string, startedAt: string, endedAt: string | null) => Number(db.prepare(`INSERT INTO group_sessions (group_id, title, status, flow, current_step, started_by, started_at, ended_at) VALUES (?, ?, ?, '[]', 0, ?, ?, ?)`).run(group, title, endedAt ? 'ended' : 'live', dana, startedAt, endedAt).lastInsertRowid);
  const letIn = (sid: number, user: number) => db.prepare(`INSERT INTO group_session_attendees (session_id, user_id, status, requested_at, decided_at, was_in) VALUES (?, ?, 'approved', ?, ?, 1)`).run(sid, user, at('2026-01-01'), at('2026-01-01'));
  letIn(gs(f.group, 'R16 Session', at('2026-10-14', '18:00:00'), at('2026-10-14', '19:00:00')), f.users[0]!);
  letIn(gs(f.group, 'R16 Other', at('2026-10-20', '18:00:00'), at('2026-10-20', '19:00:00')), f.users[3]!);
  const late = Number(db.prepare(`INSERT INTO groups (name, kind, description, facilitator_user_id, accepting, flow, is_demo, created_at) VALUES ('R16 Late group', 'circle', '', ?, 1, '[]', 0, ?)`).run(ben, at('2026-05-20')).lastInsertRowid);
  db.prepare(`INSERT INTO group_members (group_id, user_id, status, note, applied_at, decided_at) VALUES (?, ?, 'member', '', ?, ?)`).run(late, f.users[2], at('2026-05-21'), at('2026-05-22'));
  letIn(gs(late, 'Session 1', at('2026-06-01', '18:00:00'), at('2026-06-01', '19:00:00')), f.users[2]!);
  gs(late, 'Session 2', '2026-12-03T15:24:00.000Z', null);
  ids.late = late;

  const kpi = (owner: number, name: string, description: string, unit: string, direction: string, target: number | null, values: [string, number][]) => {
    const id = Number(db.prepare(`INSERT INTO kpis (user_id, role, name, description, unit, direction, target, cadence, created_by, created_at, updated_at) VALUES (?, 'coach', ?, ?, ?, ?, ?, 'monthly', ?, ?, ?)`).run(owner, name, description, unit, direction, target, owner, at('2026-09-01'), at('2026-09-01')).lastInsertRowid);
    for (const [day, v] of values) db.prepare(`INSERT INTO kpi_entries (kpi_id, value, note, occurred_at, source, created_by, created_at) VALUES (?, ?, '', ?, 'self', ?, ?)`).run(id, v, at(day), owner, at(day));
    return id;
  };
  ids.groupKpi = kpi(ana, 'R16 group sessions facilitated', 'Dream Circle and Accelerator sessions I ran this month.', 'sessions', 'up', null, [['2026-11-01', 2], ['2026-11-29', 2]]);
  ids.shadow = kpi(ana, 'R16 shadowed', 'Sessions where a new coach sat in with me.', 'sessions', 'up', null, [['2026-11-01', 1]]);
  ids.first = kpi(ben, 'R16 days to first session', 'Average days from a dreamer joining to their first session with me.', 'days', 'down', 7, [['2026-11-01', 8]]);

  const project = Number(db.prepare(`INSERT INTO projects (name, description, color, is_demo, created_by, created_at) VALUES ('R16 project', '', 'teal', 0, ?, ?)`).run(dana, at('2026-11-01')).lastInsertRowid);
  const todo = Number(db.prepare(`INSERT INTO project_columns (project_id, name, position, is_done) VALUES (?, 'To do', 0, 0)`).run(project).lastInsertRowid);
  const done = Number(db.prepare(`INSERT INTO project_columns (project_id, name, position, is_done) VALUES (?, 'Done', 1, 1)`).run(project).lastInsertRowid);
  const task = (col: number, title: string, who: number | null, due: string | null, kind: string, priority: string, checklist = '[]') => db.prepare(`INSERT INTO tasks (project_id, column_id, title, assignee_id, due_on, due_kind, priority, labels, checklist, position, created_by, created_at, updated_at, completed_at) VALUES (?, ?, ?, ?, ?, ?, ?, '[]', ?, 0, ?, ?, ?, ?)`)
    .run(project, col, title, who, due, kind, priority, checklist, dana, at('2026-11-01'), at('2026-11-01'), col === done ? at('2026-11-20') : null);
  task(todo, 'R16 soon unassigned', null, '2026-12-10', 'target', 'normal');
  task(todo, 'R16 soon Ana', ana, '2026-12-06', 'deadline', 'high', JSON.stringify([{ id: 's1', text: 'Pay the deposit', done: false }, { id: 's2', text: 'Ask for the key', done: true }]));
  task(todo, 'R16 later unassigned deadline', null, '2027-03-02', 'deadline', 'normal');
  task(todo, 'R16 undated unassigned', null, null, 'target', 'low');
  task(done, 'R16 done unassigned', null, '2027-01-05', 'target', 'normal');
});
after(() => db.close());

test('coach_activity: the last group session run by their own coach, and who has gone longest on each reading (r16q02)', () => {
  const out = run(ctx, 'coach_activity', { from: '2026-11-01', to: '2026-12-04', not_seen_since: '2026-11-01' });
  const e = m(out).lastOneOnOneOfEveryoneWithACoach;
  // To 4 Dec: Wilhelmina 2 Oct = 63 (paused), Zed 5 Oct = 60, Yara 8 Oct = 57, Xan 10 Nov = 24, Vee 19 Nov = 15.
  const row = (n: string) => e.people.find((x: any) => x.name === n);
  // Zed was let in to Ana's (his coach's) "R16 Session" on 14 Oct: 17 + 30 + 4 = 51 days. Yara and Xan last met Ana in a
  // group at Finish line, 1 May: 30 + 30 + 31 + 31 + 30 + 31 + 30 + 4 = 217 days. Wilhelmina's 20 Oct session was run by
  // Ana, not her coach (Ben): none. Vee was never in a group session.
  assert.deepEqual(row('Zed Alphason').lastGroupSessionWithOwnCoach, { on: '2026-10-14', group: 'Dream Accelerator: Fixture cohort', title: 'R16 Session', daysSince: 51 });
  assert.deepEqual(row('Yara Betancourt').lastGroupSessionWithOwnCoach, { on: '2026-05-01', group: 'Dream Accelerator: Fixture cohort', title: 'Finish line', daysSince: 217 });
  assert.equal(row('Wilhelmina Deltoro').lastGroupSessionWithOwnCoach, undefined);
  assert.equal(row('Vee Epsilonas').lastGroupSessionWithOwnCoach, undefined);
  // By one-on-ones: Wilhelmina (paused) 63, Zed among the active 60.
  assert.deepEqual(e.longestSinceAmongEveryone.map((x: any) => [x.name, x.daysSince]), [['Wilhelmina Deltoro', 63]]);
  assert.deepEqual(e.longestSinceAmongActiveOnly.map((x: any) => [x.name, x.daysSince]), [['Zed Alphason', 60]]);
  // Counting group sessions run by their own coach: Zed drops to 51, so among the active Yara (57, a one-on-one) is longest.
  const s = e.longestSinceSeeingTheirCoachCountingGroupSessions;
  assert.deepEqual(s.longestAmongEveryone, [{ name: 'Wilhelmina Deltoro', status: 'paused', lastSawTheirCoachOn: '2026-10-02', daysSince: 63, at: 'one-on-one' }]);
  assert.deepEqual(s.longestAmongActiveOnly, [{ name: 'Yara Betancourt', status: 'active', lastSawTheirCoachOn: '2026-10-08', daysSince: 57, at: 'one-on-one' }]);
  assert.match(s.words, /give both readings, each in its own sentence/);
  assert.ok(out.display!.caveats.includes('Seen by their own coach in a group session after their last one-on-one: Zed Alphason (last one-on-one 5 Oct 2026; Dream Accelerator: Fixture cohort, “R16 Session”, run by Ana Cruz, 14 Oct 2026). “Last one-on-one” here does not count group sessions.'), out.display!.caveats.join(' | '));
  // One coach (Ben): no one coached by him saw him in a group, so no second reading is given.
  assert.equal(m(run(ctx, 'coach_activity', { coach_id: f.coach2, from: '2026-11-01' })).lastOneOnOneOfEveryoneWithACoach.longestSinceSeeingTheirCoachCountingGroupSessions, undefined);
  assert.match(SYSTEM_PROMPT, /For "without seeing their coach" \(or "with their coach"\), give each person's last one-on-one and, where the result has one, their last group session run by their own coach/);
  assert.match(SYSTEM_PROMPT, /bring in check-ins or survey answers only when the question asks about the dreamer's own activity/);
  plainForPerson(out);
});

test('the "not an earlier intake" sentence belongs to drop-out and retention answers only (r16q02, r16q03)', () => {
  assert.match(SYSTEM_PROMPT, /In these drop-out, retention or earlier-intake answers only, when you name a group cohort/);
  assert.match(SYSTEM_PROMPT, /In any other answer \(coach history, one person, groups, KPIs\), do not add that sentence/);
  assert.doesNotMatch(SYSTEM_PROMPT, /Say whether any earlier intake exists to compare with \(the catalog's programmesMean\)\. When you name a group cohort/);
  const cat = a.catalog(ctx) as any;
  assert.match(cat.programmesMean, /When a question is about leaving, retention or earlier intakes and you name such a cohort \(or one of its surveys\), say that; in other answers, leave it out\./);
});

test('kpi_values: a value logged early in its period names the period before for the app’s own figure (r16q05)', () => {
  const r = m(run(ctx, 'kpi_values', { kpi_id: ids.groupKpi }));
  assert.equal(r.appRecords.recordedInTheApp, 'group sessions');
  // 1 Nov is in the first days of November, so it may be October's figure: 1 Oct to 31 Oct. 29 Nov is not early.
  assert.deepEqual(r.appFigureForThePeriodBefore.values, [{ valueOn: '2026-11-01', value: 2, periodItCountsToward: 'Nov 2026', periodBefore: { label: 'Oct 2026', from: '2026-10-01', to: '2026-10-31' } }]);
  assert.match(r.appFigureForThePeriodBefore.words, /also give the app’s own figure for that earlier period/);
  // A KPI the app keeps no record of (shadowing): nothing to look up for the period before.
  assert.equal(m(run(ctx, 'kpi_values', { kpi_id: ids.shadow })).appFigureForThePeriodBefore, undefined);
  assert.match(SYSTEM_PROMPT, /also give the app's own figure for that earlier period \(kpi_values' appFigureForThePeriodBefore gives its dates/);
});

test('kpi_values: “days to first session” beside who joined as one of their dreamers and their first one-on-one (r16q08)', () => {
  assert.equal(a.kpiAppRecords('Days to first session', 'Average days from a dreamer joining to their first session with me.')!.recordedInTheApp, 'first one-on-ones');
  assert.equal(a.kpiAppRecords('Sessions held per week', 'One-on-one coaching sessions completed in the week.')!.recordedInTheApp, 'one-on-ones');
  const out = run(ctx, 'kpi_values', { kpi_id: ids.first, sets_beside_the_app: true });
  const fo = m(out).firstOneOnOnesInTheApp;
  // The first value (1 Nov) counts toward November; the period before starts 1 Oct. Ben's dreamers: Wilhelmina joined
  // 5 Jan (before), Vee joined 3 Oct, first one-on-one 15 Oct (Ben): 12 days.
  assert.equal(fo.since, '2026-10-01');
  assert.deepEqual(fo.joinedSince, [{ name: 'Vee Epsilonas', status: 'active', joinedOn: '2026-10-03', firstOneOnOneOn: '2026-10-15', firstOneOnOneRunBy: 'Ben Diaz', daysToFirstOneOnOne: 12 }]);
  assert.equal(fo.noneJoinedAfter, '2026-10-03');
  assert.equal(fo.noneJoinedSince, undefined);
  assert.ok(out.display!.caveats.includes('In the app, for Ben Diaz’s dreamers now: joined since 1 Oct 2026: Vee Epsilonas joined 3 Oct 2026, first one-on-one 15 Oct 2026 (12 days). Nobody has joined as one of their dreamers since 3 Oct 2026 (Vee Epsilonas, the newest), so the app has no later first one-on-one to set beside a logged value.'), out.display!.caveats.join(' | '));
  // From 1 Nov (round 21): the first value, 1 Nov, was logged in the first days of November and may be October's
  // figure, so joins are read from 1 Oct too: Vee (joined 3 Oct) is named, not "nobody joined".
  const nov = m(run(ctx, 'kpi_values', { kpi_id: ids.first, from: '2026-11-01', sets_beside_the_app: true })).firstOneOnOnesInTheApp;
  assert.deepEqual([nov.since, nov.joinedSince.map((x: any) => x.name), nov.noneJoinedSince], ['2026-10-01', ['Vee Epsilonas'], undefined]);
  assert.match(nov.sinceWhy, /^joins are read from 2026-10-01, the start of the month before the first value here/);
  // From 15 Nov (no value logged early in it): joins are read from 15 Nov only, and nobody joined.
  const mid = m(run(ctx, 'kpi_values', { kpi_id: ids.first, from: '2026-11-15', sets_beside_the_app: true })).firstOneOnOnesInTheApp;
  assert.deepEqual([mid.since, mid.joinedSince, mid.noneJoinedSince, mid.sinceWhy], ['2026-11-15', [], '2026-11-15', undefined]);
  assert.match(SYSTEM_PROMPT, /When a review hoped a KPI would move .*give the app's own check for each such KPI where one exists/);
  plainForPerson(out);
});

test('project_tasks: unassigned open tasks outside a dated window are named (r16q10)', () => {
  const out = run(ctx, 'project_tasks', { project_id: undefined, within_days: 14 });
  const r = m(out);
  // 4 Dec to 17 Dec: "R16 soon unassigned" (10 Dec) and "R16 soon Ana" (6 Dec) fall inside (with the fixture's other tasks, none).
  assert.deepEqual(r.tasks.map((t: any) => t.title).sort(), ['R16 soon Ana', 'R16 soon unassigned']);
  // Outside: the 2 Mar 2027 deadline first, then the undated one; the done task is not open.
  assert.deepEqual(r.unassignedOutsideTheseDates.tasks.map((t: any) => [t.title, t.date, t.dateKind, t.importance]), [
    ['R16 later unassigned deadline', '2027-03-02', 'deadline', 'Normal'],
    ['R16 undated unassigned', null, null, 'Nice to have'],
  ]);
  assert.ok(out.display!.caveats.includes('Outside these dates, still open with no one assigned: “R16 later unassigned deadline” (R16 project; deadline 2 Mar 2027, 75 days after the window ends (17 Dec 2026); normal); “R16 undated unassigned” (R16 project; no date; nice to have).'), out.display!.caveats.join(' | '));
  // Asking for unassigned tasks, or one person's: not given.
  assert.equal(m(run(ctx, 'project_tasks', { within_days: 14, unassigned: true })).unassignedOutsideTheseDates, undefined);
  assert.equal(m(run(ctx, 'project_tasks', { within_days: 14, assignee_id: f.coach1 })).unassignedOutsideTheseDates, undefined);
  // No dated window: not given.
  assert.equal(m(run(ctx, 'project_tasks', {})).unassignedOutsideTheseDates, undefined);
  assert.match(SYSTEM_PROMPT, /then name any unassigned tasks outside it \(unassignedOutsideTheseDates\), deadlines especially/);
  plainForPerson(out);
});

test('team_workload: no other duties to account for a smaller count; a checklist step is a step of its task (r16q11)', () => {
  const out = run(ctx, 'team_workload', {});
  const r = m(out);
  assert.match(r.comparingPeople, /do not bring in their KPIs, groups or other duties from the catalog to account for the difference, and do not suggest a reason/);
  assert.match(r.openTasksMeans, /Name an open checklist step as a step of its task .*never as a task of its own, and give task titles in full/);
  assert.ok(!out.display!.caveats.some((c) => /or run groups/.test(c)));
  // 6 Dec is in the next 7 days: its open step is said as a step of the task.
  assert.ok(out.display!.caveats.some((c) => c.includes('“R16 soon Ana” (R16 project; Deadline 6 Dec 2026; important; checklist steps of this task: 1 of 2 (open: Pay the deposit); with Ana Cruz)')), out.display!.caveats.join(' | '));
  plainForPerson(out);
});

test('groups_overview: open to applications, and a session left open for hours (r16q13)', () => {
  const out = run(ctx, 'groups_overview', {});
  const r = m(out);
  const g = (n: string) => r.groups.find((x: any) => x.name === n);
  assert.deepEqual([g('Dream Accelerator: Fixture cohort').openToApplications, g('R16 Late group').openToApplications], [false, true]);
  assert.deepEqual(out.display!.table.columns, ['Group', 'Facilitator', 'Members', 'Open to applications', 'Sessions held', 'Avg attendance', 'Turnout (members there)', 'Avg rating']);
  assert.equal(out.display!.table.rows.find((x) => x[0] === 'R16 Late group')![3], 'Yes');
  // 3 Dec 15:24 to 4 Dec 12:00 UTC: 20 hours 36 minutes, so 20 hours.
  assert.deepEqual(g('R16 Late group').sessionInProgressNow, [{ title: 'Session 2', startedOn: '2026-12-03', hoursSinceItStarted: 20, letInSoFar: 0, polls: { polls: 2, notOpenedYet: 2, openNow: 0, closed: 0 } }]);
  assert.ok(out.display!.caveats.includes('R16 Late group: Session 2 (started 3 Dec 2026) is in progress now, so it is not counted in Sessions or attendance yet (nobody let in yet). Neither of its 2 polls has been opened yet. It started 20 hours ago and is still marked in progress, so it may have been left open rather than still running.'), out.display!.caveats.join(' | '));
  assert.match(r.words, /say for each group whether it is open to applications \(openToApplications\)/);
  assert.match(r.words, /never that its members are “still in the programme”/);
  const one = run(ctx, 'groups_overview', { group_id: ids.late });
  const live = m(one).sessions.find((s: any) => s.title === 'Session 2').inProgressNow;
  assert.equal(live.hoursSinceItStarted, 20);
  assert.match(live.mayHaveBeenLeftOpen, /may have been left open/);
  assert.match(SYSTEM_PROMPT, /A session marked in progress for hours \(mayHaveBeenLeftOpen\) may have been left open/);
  plainForPerson(out); plainForPerson(one);
});

test('compare_cohorts by group: first values from before the group’s first session are said (r16q17)', () => {
  const out = run(ctx, 'compare_cohorts', { measure: 'satisfaction', by: 'group', mode: 'change_first_to_last' });
  const r = m(out);
  const row = (n: string) => r.rows.find((x: any) => x.name === n);
  // Fixture cohort (first session 1 Mar): Zed 20 Feb → 10 Jun, Yara 25 Feb → 1 Nov, Xan 10 Mar → 30 Apr (Wilhelmina has
  // one value). Two first values, 20 and 25 Feb, come before 1 Mar; no latest value does.
  // Round 20: the change split at 1 Mar (each person's latest value on or before it): Zed 4 and Yara 5 are their first
  // values, so nothing changed up to it; after it Zed +5 (to 9), Yara +4 (to 9), Xan −2 (6 to 4): (5 + 4 − 2) / 3 = +2.33.
  assert.deepEqual({ ...row('Dream Accelerator: Fixture cohort').startsBeforeTheGroup, words: undefined }, { groupFirstSessionOn: '2026-03-01', firstValuesBeforeIt: 2, of: 3, firstValuesFrom: '2026-02-20', firstValuesTo: '2026-02-25', latestValuesAlsoBeforeIt: [], changeUpToAndAfterTheFirstSession: { meanChangeUpToIt: 0, meanChangeAfterIt: 2.33, people: 3, peopleWhoseValueChangedAfterIt: [{ name: 'Zed Alphason', changeAfterIt: 5 }, { name: 'Yara Betancourt', changeAfterIt: 4 }, { name: 'Xan Gammage', changeAfterIt: -2 }], noChangeUpToIt: true }, words: undefined });
  // R16 Late group (first session 1 Jun): Xan's first (10 Mar) and latest (30 Apr) are both from before it.
  // Round 20: all of Xan's −2 (6 to 4) came before 1 Jun.
  assert.deepEqual({ ...row('R16 Late group').startsBeforeTheGroup, words: undefined }, { groupFirstSessionOn: '2026-06-01', firstValuesBeforeIt: 1, of: 1, firstValuesFrom: '2026-03-10', firstValuesTo: '2026-03-10', latestValuesAlsoBeforeIt: [{ name: 'Xan Gammage', latestOn: '2026-04-30' }], changeUpToAndAfterTheFirstSession: { meanChangeUpToIt: -2, meanChangeAfterIt: 0, people: 1, peopleWhoseValueChangedAfterIt: [], peopleWhoseValueChangedUpToIt: [{ name: 'Xan Gammage', changeUpToIt: -2 }], noChangeAfterIt: true }, words: undefined });
  const notes = out.display!.method.notes;
  assert.ok(notes.includes('Dream Accelerator: Fixture cohort: the change runs from each person’s first value in the programme, not from joining the group. 2 of 3 first values (20 Feb 2026 to 25 Feb 2026) come before the group’s first session recorded here (1 Mar 2026), but none of the change came before it. Split at that session (each person’s latest value before it started on 1 Mar 2026): 0.00 up to it and +2.33 after it, on average over 3 people (each rounded on its own). Changed after it: Zed Alphason +5.00, Yara Betancourt +4.00, Xan Gammage -2.00; nobody else’s value changed after it.'), notes.join(' | '));
  assert.ok(notes.includes('R16 Late group: the change runs from each person’s first value in the programme, not from joining the group. The first value (10 Mar 2026) comes before the group’s first session recorded here (1 Jun 2026), so all of the change came before the group met. Split at that session (each person’s latest value before it started on 1 Jun 2026): -2.00 up to it and 0.00 after it, on average over 1 person (each rounded on its own). Nobody’s value changed after it. The latest value is from before that session too for Xan Gammage (30 Apr 2026), so none of their change came while the group was meeting.'), notes.join(' | '));
  // Latest values only: nothing to say about a baseline.
  assert.ok(m(run(ctx, 'compare_cohorts', { measure: 'satisfaction', by: 'group', mode: 'latest' })).rows.every((x: any) => !x.startsBeforeTheGroup));
  assert.match(SYSTEM_PROMPT, /the change runs from each person's first value in the programme, not from joining the group/);
  plainForPerson(out);
});

test('person_measure_history: shared words written beside a value, never private ones (r16q18)', () => {
  // Vee's Energy 5 on 15 Oct, with Ben's shared note on that rating.
  const vee = m(run(ctx, 'person_measure_history', { dreamer_id: f.d[4], measure: 'energy' }));
  assert.deepEqual(vee.history, [{ on: '2026-10-15', value: 5, from: 'one-on-one, recorded by Ben Diaz', wordsWrittenWithIt: [{ by: 'Ben Diaz’s note', text: 'R16-COACH-NOTE', area: 'Energy' }] }]);
  assert.match(vee.wordsWrittenWithTheValues.words, /quote their own words beside a dip and beside the recovery after it/);
  // Zed's first Satisfaction (4 on 20 Feb) has a PRIVATE note: never read, so no words at all.
  const zed = run(ctx, 'person_measure_history', { dreamer_id: f.d[0], measure: 'satisfaction' });
  assert.ok(m(zed).history.every((v: any) => !v.wordsWrittenWithIt));
  assert.equal(m(zed).wordsWrittenWithTheValues, undefined);
  // Yara's private 10 (25 Apr) and its note never load; her CARE check-in that is all private does not exist for staff.
  const yara = run(ctx, 'person_measure_history', { dreamer_id: f.d[1], measure: 'satisfaction' });
  const text = JSON.stringify(m(zed)) + JSON.stringify(m(yara)) + JSON.stringify(m(run(ctx, 'person_measure_history', { dreamer_id: f.d[0], measure: 'care_average' })));
  for (const s of PRIVATE_TEXT) assert.ok(!text.includes(s), s);
  assert.match(SYSTEM_PROMPT, /quote the dreamer's own words beside a dip and beside the recovery after it, dated and attributed/);
  plainForPerson(zed);
});

test('count_activity: the figure without paused people on the “counting sessions” basis too (r16q21)', () => {
  const out = run(ctx, 'count_activity', { kind: 'self_check_ins', cohort: { coach_id: f.coach2 }, from: '2026-11-01', to: '2026-11-30' });
  const r = m(out);
  // Ben's dreamers: Wilhelmina (paused) and Vee. No self check-ins in November: 0 of 2; without Wilhelmina, 0 of 1.
  // Counting sessions: Vee's one-on-one on 19 Nov, so 1 of 2 (50%); without Wilhelmina, 1 of 1 (100%).
  assert.deepEqual([r.shareWithAtLeastOne.people, r.shareWithAtLeastOne.of], [0, 2]);
  assert.deepEqual([r.alsoCountingSessions.people, r.alsoCountingSessions.of, r.alsoCountingSessions.percent], [1, 2, 50]);
  assert.deepEqual(r.alsoCountingSessions.withoutThoseNotActiveNow, { leftOut: ['Wilhelmina Deltoro (paused)'], people: 1, of: 1, percent: 100, words: 'Counting sessions too, without Wilhelmina Deltoro (paused): 1 of 1 (100%).' });
  assert.ok(out.display!.method.notes.includes('Without Wilhelmina Deltoro (paused): 0 of 1 (0%); counting one-on-ones and group sessions too, 1 of 1 (100%).'), out.display!.method.notes.join(' | '));
  assert.match(SYSTEM_PROMPT, /Under a "who's missing" \(or "none"\) heading, list only the people with none on that basis/);
  plainForPerson(out);
});

test('person_overview: one path sentence with every fall, and the answer check for dropped falls (r16q22)', () => {
  const yara = run(ctx, 'person_overview', { dreamer_id: f.d[1] });
  const sat = m(yara).measures.find((x: any) => x.measure === 'satisfaction');
  // 5 (25 Feb), 5 (20 Apr), 8 (1 Sep), 6 (1 Oct), 9 (1 Nov): one fall, 8 to 6.
  assert.equal(sat.pathInWords, 'Satisfaction: 5 (25 Feb 2026) to 9 (1 Nov 2026); along the way it fell once: 8 (1 Sep) to 6 (1 Oct).');
  // Two values only: no "along the way".
  const xan = m(run(ctx, 'person_overview', { dreamer_id: f.d[2] })).measures.find((x: any) => x.measure === 'satisfaction');
  assert.equal(xan.pathInWords, 'Satisfaction: 6 (10 Mar 2026) to 4 (30 Apr 2026).');
  const zed = m(run(ctx, 'person_overview', { dreamer_id: f.d[0] }));
  const y = m(yara);
  // The path told by first and latest only: caught, with the sentence to copy.
  const miss = fallsCheck('Yara’s Satisfaction went from 5 to 9.', [y]);
  assert.deepEqual(miss.missing, ['Yara Betancourt’s Satisfaction']);
  assert.deepEqual(miss.copy, ['Yara Betancourt: Satisfaction: 5 (25 Feb 2026) to 9 (1 Nov 2026); along the way it fell once: 8 (1 Sep) to 6 (1 Oct).']);
  // The fall named, or no path told: nothing to ask.
  assert.deepEqual(fallsCheck('Yara’s Satisfaction went from 5 to 9, after falling from 8 on 1 Sep to 6 on 1 Oct.', [y]).missing, []);
  assert.deepEqual(fallsCheck('Yara’s Satisfaction is 9 now.', [y]).missing, []);
  // Two people: only the paragraph about the person whose measure fell is checked.
  assert.deepEqual(fallsCheck('Zed: Satisfaction went from 4 to 9.\n\nYara: Satisfaction went from 5 to 9.', [zed, y]).missing, ['Yara Betancourt’s Satisfaction']);
  assert.deepEqual(fallsCheck('Zed: Satisfaction went from 4 to 9.', [zed, y]).missing, []);
  assert.match(SYSTEM_PROMPT, /person_overview's pathInWords is a ready sentence with first, latest and every fall/);
  plainForPerson(yara);
});
