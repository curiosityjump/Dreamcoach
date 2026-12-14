/**
 * "Ask the data", evaluation round 8: KPI counts across several people from one look-up (and a check on the counts an
 * answer states), a status change since a review given as part of the counts, workload with how many dreamers each coaches, a group whose one
 * session is live, members who have not joined told apart from people waiting, the plan each session came from and the
 * Director's plan library, "every row is small", people the filters drop who are in no row, recent joiners named with
 * the figure without them, dream target months, and who in a group shared nothing. Every expected figure below is worked
 * out by hand from tests/api/insights-fixture.ts plus the additions in `before`. The clock is fixed at Friday 4 Dec 2026
 * 12:00 UTC.
 *  - kpi_overview owner_ids, and askData's KPI count check (r8q05);
 *  - team_workload: how many dreamers each person coaches (r8q09);
 *  - groupInfo / group_session_feedback for a single live session, waiting vs not joined, plans (r8q11, r8q12);
 *  - list_session_plans (r8q12);
 *  - compare_cohorts: filtered-out people in no row, recent joiners with a value (r8q17, r8q22);
 *  - dream_timelines, person_shared_notes and person_overview timelines; entries attached to a dream or not (r8q18, r8q19);
 *  - shared_writing: who shared nothing (r8q20);
 *  - the prompt carries the round 8 rules (r8q07, r8q09, r8q24 and the rest).
 */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, type DB } from '../../server/db.ts';
import { resetAndSeed } from '../../server/seed.ts';
import * as a from '../../server/insights/analytics.ts';
import * as groupPlans from '../../server/groupPlans.ts';
import { runTool } from '../../server/insights/tools.ts';
import { SYSTEM_PROMPT, askData, kpiCountCheck } from '../../server/insights/ask.ts';
import { callTool, scriptedModel, textTurn, toolTurn } from '../../server/insights/fakeModel.ts';
import { buildFixture, viewerFor, PRIVATE_TEXT, type Fixture } from './insights-fixture.ts';

const NOW = new Date('2026-12-04T12:00:00.000Z');
let db: DB; let f: Fixture; let ctx: a.Ctx;
const ids: Record<string, number> = {};

const run = (c: a.Ctx, name: string, input: unknown) => { const r = runTool(c, name, input); assert.ok(r.ok, JSON.stringify(r.forModel)); return r; };
/** What the model receives: JSON, so fields left undefined are gone. */
const m = (r: { forModel: unknown }) => JSON.parse(JSON.stringify(r.forModel)) as any;

/**
 * Added to the base fixture (Dana Fixture is the Director; Ana Cruz coaches Zed, Yara, Xan; Ben Diaz coaches
 * Wilhelmina, Vee; Northside Fixture is Zed, Yara, Xan, Wilhelmina; Southside Fixture is Vee):
 *  - KPIs. Ana: the base "Fixture sessions held" (target 6, latest 7: on target), "R8 checked in" (%, target 90, 80 on
 *    29 Nov: off target). Ben: "R8 new orgs" (quarterly, target 3, 3 on 20 Nov: on target), "R8 groups" (no target,
 *    2 on 29 Nov). Ana 1 on, 1 off; Ben 1 on, 1 with no target; together 4 KPIs: 2 on target, 1 off target, 1 with no
 *    target.
 *  - Uma Recent: Ben's dreamer, in Northside, joined 3 Oct 2026 (62 days before 4 Dec), satisfaction 2 on 20 Nov.
 *    Sol Nocoach: no coach, in Southside, joined 3 Dec 2026, no values.
 *  - "R8 Circle" (circle, facilitator Ben, members Zed, Yara, Xan): one session "Session 1", live since 2 Dec 18:00,
 *    started from a plan called "Thursday circle (Ben)" that is not Dana's: Xan let in, Yara waiting (requested), Zed
 *    never asked to join.
 *  - Dana's own plan "Dana circle plan" (from the ready-made "Dream Circle: the classic": 7 parts, 2 polls), used for
 *    "Plan run" of "R8 Plans group" (ended, 20 Nov 18:00 to 19:00).
 *  - Dreams: Zed's "Open a bakery" target Jan 2027, "Run a 10k" target Oct 2026 (passed), "Learn the cello" rough
 *    timeframe 1–3 years; Yara's "Write a book" (focus) target Jan 2027; Wilhelmina's "Sail the coast" target Dec 2026,
 *    achieved 15 Nov 2026.
 */
before(() => {
  db = openDatabase(':memory:');
  resetAndSeed(db);
  f = buildFixture(db);
  ctx = { db, viewer: viewerFor(db, f.director), now: NOW };
  const [ana, ben, dana] = [f.coach1, f.coach2, f.director];
  const at = (day: string, time = '15:00:00') => `${day}T${time}.000Z`;

  // KPIs.
  const kpi = (owner: number, name: string, unit: string, target: number | null, cadence: string) => Number(db.prepare(`INSERT INTO kpis (user_id, role, name, description, unit, direction, target, cadence, created_by, created_at, updated_at) VALUES (?, 'coach', ?, '', ?, 'up', ?, ?, ?, '2026-05-01T00:00:00.000Z', '2026-05-01T00:00:00.000Z')`).run(owner, name, unit, target, cadence, owner).lastInsertRowid);
  const value = (k: number, owner: number, day: string, v: number) => db.prepare(`INSERT INTO kpi_entries (kpi_id, value, note, occurred_at, source, created_by, created_at) VALUES (?, ?, '', ?, 'self', ?, ?)`).run(k, v, at(day), owner, at(day));
  value(kpi(ana, 'R8 checked in', '%', 90, 'monthly'), ana, '2026-11-29', 80);
  value(kpi(ben, 'R8 new orgs', 'orgs', 3, 'quarterly'), ben, '2026-11-20', 3);
  value(kpi(ben, 'R8 groups', 'groups', null, 'monthly'), ben, '2026-11-29', 2);

  // Two new dreamers.
  const program = (db.prepare('SELECT program_id FROM dreamers WHERE id = ?').get(f.d[0]) as { program_id: number }).program_id;
  const dreamer = (name: string, coach: number | null, joined: string, org: number) => {
    const u = Number(db.prepare(`INSERT INTO users (email, password_hash, name, role, created_at, views, is_demo) VALUES (?, 'x', ?, 'dreamer', ?, '["dreamer"]', 0)`).run(`${name.toLowerCase().replace(/[^a-z]+/g, '.')}@fixture.test`, name, at('2026-01-01')).lastInsertRowid);
    db.prepare('INSERT INTO org_members (org_id, user_id, created_at) VALUES (?, ?, ?)').run(org, u, at(joined));
    return Number(db.prepare(`INSERT INTO dreamers (user_id, coach_user_id, program_id, status, joined_on, about) VALUES (?, ?, ?, 'active', ?, '')`).run(u, coach, program, joined).lastInsertRowid);
  };
  ids.uma = dreamer('Uma Recent', ben, '2026-10-03', f.org1);
  ids.sol = dreamer('Sol Nocoach', null, '2026-12-03', f.org2);
  db.prepare(`INSERT INTO ratings (id, dreamer_id, category, value, occurred_at, source, session_id, check_in_id, recorded_by, is_private, created_at, updated_at) VALUES (990800001, ?, 'satisfaction', 2, ?, 'session', NULL, NULL, ?, 0, ?, ?)`).run(ids.uma, at('2026-11-20'), ben, at('2026-11-20'), at('2026-11-20'));

  // A circle whose one session is live, started from someone else's plan.
  const circle = Number(db.prepare(`INSERT INTO groups (name, kind, description, facilitator_user_id, accepting, flow, is_demo, created_at) VALUES ('R8 Circle', 'circle', '', ?, 0, '[]', 0, ?)`).run(ben, at('2026-11-01')).lastInsertRowid);
  for (const u of f.users.slice(0, 3)) db.prepare(`INSERT INTO group_members (group_id, user_id, status, note, applied_at, decided_at) VALUES (?, ?, 'member', '', ?, ?)`).run(circle, u, at('2026-11-02'), at('2026-11-02'));
  const live = Number(db.prepare(`INSERT INTO group_sessions (group_id, title, status, flow, current_step, started_by, started_at, ended_at, plan_id, plan_name) VALUES (?, 'Session 1', 'live', '[]', 0, ?, ?, NULL, NULL, 'Thursday circle (Ben)')`).run(circle, ben, at('2026-12-02', '18:00:00')).lastInsertRowid);
  db.prepare(`INSERT INTO group_session_attendees (session_id, user_id, status, requested_at, decided_at, was_in) VALUES (?, ?, 'approved', ?, ?, 1)`).run(live, f.users[2], at('2026-12-02', '18:01:00'), at('2026-12-02', '18:02:00'));
  db.prepare(`INSERT INTO group_session_attendees (session_id, user_id, status, requested_at, was_in) VALUES (?, ?, 'requested', ?, 0)`).run(live, f.users[1], at('2026-12-02', '18:03:00'));
  ids.circle = circle;

  // Dana's own plan, and a session started from it.
  const plan = groupPlans.createPlan(db, viewerFor(db, dana), { name: 'Dana circle plan', starter: 'circle-classic' });
  db.prepare(`UPDATE session_plans SET updated_at = '2026-11-01T10:00:00.000Z' WHERE id = ?`).run(plan.id);
  ids.plan = plan.id;
  const plansGroup = Number(db.prepare(`INSERT INTO groups (name, kind, description, facilitator_user_id, accepting, flow, is_demo, created_at) VALUES ('R8 Plans group', 'circle', '', ?, 0, '[]', 0, ?)`).run(dana, at('2026-11-01')).lastInsertRowid);
  db.prepare(`INSERT INTO group_sessions (group_id, title, status, flow, current_step, started_by, started_at, ended_at, plan_id, plan_name) VALUES (?, 'Plan run', 'ended', '[]', 0, ?, ?, ?, ?, 'Dana circle plan')`).run(plansGroup, dana, at('2026-11-20', '18:00:00'), at('2026-11-20', '19:00:00'), plan.id);
  ids.plansGroup = plansGroup;

  // Dream timelines.
  db.prepare(`UPDATE dreams SET target_month = '2027-01' WHERE dreamer_id = ? AND title = 'Open a bakery'`).run(f.d[0]);
  db.prepare(`UPDATE dreams SET target_month = '2026-10' WHERE dreamer_id = ? AND title = 'Run a 10k'`).run(f.d[0]);
  db.prepare(`UPDATE dreams SET horizon = 'years_1_3' WHERE dreamer_id = ? AND title = 'Learn the cello'`).run(f.d[0]);
  const dream = (i: number, title: string, focus: number, target: string, achieved: string | null) => db.prepare(`INSERT INTO dreams (dreamer_id, title, description, status, is_focus, is_private, sort_order, target_month, achieved_at, created_at, updated_at) VALUES (?, ?, '', 'active', ?, 0, 0, ?, ?, ?, ?)`).run(f.d[i], title, focus, target, achieved, at('2026-02-01'), at('2026-02-01'));
  dream(1, 'Write a book', 1, '2027-01', null);
  dream(3, 'Sail the coast', 0, '2026-12', at('2026-11-15'));
});

test('kpi_overview with owner_ids: one look-up, the combined count by the server, and counts per person (r8q05)', () => {
  const out = run(ctx, 'kpi_overview', { owner_ids: [f.coach1, f.coach2] });
  const r = m(out);
  // Ana: Fixture sessions held (on), R8 checked in (off). Ben: R8 new orgs (on), R8 groups (no target).
  assert.equal(r.kpiCount, 4);
  assert.deepEqual(r.summary, { onTarget: 2, offTarget: 1, noTarget: 1, noValueYet: 0 });
  assert.match(r.summaryWords, /^All 2 people together \(Ana Cruz, Ben Diaz\): 4 KPIs: 2 on target, 1 off target, 1 with no target\. These counts cover every KPI in this result, everyone together/);
  assert.deepEqual(r.byPerson.map((p: any) => [p.person, p.kpis, p.onTarget, p.offTarget, p.noTarget]), [['Ana Cruz', 2, 1, 1, 0], ['Ben Diaz', 2, 1, 0, 1]]);
  assert.equal(out.display!.title, 'KPIs: Ana Cruz, Ben Diaz');
  assert.ok(out.display!.method.filters.includes('Owners: Ana Cruz, Ben Diaz'));
  assert.equal(out.display!.method.people, '4 KPIs of 2 people: 2 on target, 1 off target, 1 with no target, 0 with no value yet. Per person: Ana Cruz 1 on, 1 off; Ben Diaz 1 on, 0 off, 1 no target.');
  // One person still works as before.
  assert.equal(m(run(ctx, 'kpi_overview', { owner_id: f.coach2 })).kpiCount, 2);
});

test('the answer check: a KPI count no result states is sent back once, and noted if it stays (r8q05)', async () => {
  const both = m(run(ctx, 'kpi_overview', { owner_ids: [f.coach1, f.coach2] }));
  // The r8q05 mistake: per-person counts added up wrongly (2 + 1 on target written as "three", with "four" KPIs).
  assert.deepEqual(kpiCountCheck('Of the four KPIs, three are on target, one is off target and one has no target.', [both])!.mismatches, ['“three are on target”']);
  assert.deepEqual(kpiCountCheck('Of the four KPIs, two are on target, one is off target and one has no target. Ana has 1 on target.', [both])!.mismatches, []);
  // Two separate look-ups, one per person: the combined count is still known (each KPI once), as is each person's.
  const ana = m(run(ctx, 'kpi_overview', { owner_id: f.coach1 })); const ben = m(run(ctx, 'kpi_overview', { owner_id: f.coach2 }));
  assert.deepEqual(kpiCountCheck('Of the 4 KPIs, 2 are on target.', [ana, ben])!.mismatches, []);
  assert.deepEqual(kpiCountCheck('Of the 5 KPIs, 3 are on target.', [ana, ben])!.mismatches, ['“3 are on target”', '“5 KPIs”']);
  assert.equal(kpiCountCheck('Of the 5 KPIs, 3 are on target.', [ana, ben])!.totals, '4 KPIs of 2 people together: 2 on target, 1 off target, 1 with no target');
  assert.equal(kpiCountCheck('Five are on target.', []), null, 'no KPI look-up, no check');

  const real = viewerFor(db, f.director);
  const wrong = 'Of the four KPIs, three are on target and one is off target.';
  const right = 'Of the four KPIs, two are on target, one is off target and one has no target.';
  const model = scriptedModel([toolTurn(callTool('kpi_overview', { owner_id: f.coach1 }), callTool('kpi_overview', { owner_id: f.coach2 })), textTurn(wrong), textTurn(right)]);
  const ans = await askData(db, real, model, { question: 'How are Ana and Ben doing against their KPIs?' }, { now: NOW });
  assert.equal(ans.answer, right);
  assert.deepEqual(ans.notes, []);
  assert.equal(model.requests.length, 3);
  const nudge = model.requests[2]!.messages.at(-1)!.content as string;
  assert.match(nudge, /it says “three are on target”, which no KPI result states\. The KPI results give, for every KPI they returned: 4 KPIs of 2 people together: 2 on target, 1 off target, 1 with no target\./);
  // Still wrong after one try: the answer is kept, with a note pointing to the tables; asked only once.
  const stubborn = scriptedModel([toolTurn(callTool('kpi_overview', { owner_ids: [f.coach1, f.coach2] })), textTurn(wrong), textTurn(wrong)]);
  const kept = await askData(db, real, stubborn, { question: 'KPIs?' }, { now: NOW });
  assert.equal(stubborn.requests.length, 3);
  assert.equal(kept.answer, wrong);
  assert.ok(kept.notes.includes('Check the KPI counts against the tables: the answer says “three are on target”, but the tables give 4 KPIs of 2 people together: 2 on target, 1 off target, 1 with no target. The tables are the record.'), kept.notes.join(' | '));
});

test('team_workload: how many dreamers each person coaches beside their tasks, and what “done in period” counts (r8q09)', () => {
  const out = run(ctx, 'team_workload', {});
  const r = m(out);
  const row = (name: string) => r.people.find((p: any) => p.name === name);
  // Ana: Zed, Yara, Xan. Ben: Wilhelmina, Vee, Uma. Dana: none. Sol has no coach.
  assert.deepEqual([row('Ana Cruz').dreamersCoachedNow, row('Ben Diaz').dreamersCoachedNow, row('Dana Fixture').dreamersCoachedNow], [3, 3, 0]);
  assert.equal(out.display!.table.columns.at(-1), 'Dreamers now');
  assert.deepEqual(out.display!.table.rows.find((x) => x[0] === 'Ben Diaz')!.at(-1), 3);
  assert.equal(out.display!.table.rows.find((x) => x[0] === 'No one assigned')!.at(-1), null);
  assert.match(r.dreamersCoachedNowMeans, /never say the number of dreamers is not shown or not available/);
  assert.match(r.doneInPeriodMeans, /never that they marked them done themselves/);
  assert.match(r.comparingPeople, /do not answer yes or no/);
});

test('a group whose one session is live: one note, not two that disagree; not joined vs waiting; the plan it came from (r8q11, r8q12)', () => {
  const g = a.groupInfo(ctx, ids.circle!);
  assert.deepEqual([g.start, g.finish], ['2026-12-02', '2026-12-04']);
  assert.deepEqual(g.notes, ['R8 Circle has one session recorded in Dream Coach (“Session 1”, started 2 Dec 2026), still in progress, so its finish is today.']);
  // One ended session on one day: start and finish are the same day.
  assert.deepEqual(a.groupInfo(ctx, ids.plansGroup!).notes, ['R8 Plans group has one session recorded in Dream Coach (“Plan run”, 20 Nov 2026), so its start and finish are the same day.']);

  const out = run(ctx, 'group_session_feedback', { group_id: ids.circle });
  const r = m(out);
  assert.deepEqual(r.sessionsInProgressNow.map(({ words: _w, ...x }: any) => x), [{ session: 'Session 1', on: '2026-12-02', letInSoFar: 1, membersNotJoinedYet: ['Zed Alphason'], waitingToBeLetIn: ['Yara Betancourt'] }]);
  assert.deepEqual(r.sessionPlans, [{ session: 'Session 1', on: '2026-12-02', startedFromPlan: 'Thursday circle (Ben)', planInYourLibrary: false }]);
  // (The session's own parts are the circle's default plan, whose two polls are not opened yet: rows of their own.)
  const rows = out.display!.table.rows.filter((x) => x[0] === 'Session 1 (2 Dec 2026)' && !String(x[2]).startsWith('Poll:')).map((x) => [x[1], x[2]]);
  assert.deepEqual(rows, [['Zed Alphason', 'Has not joined yet'], ['Yara Betancourt', 'Waiting to be let in']]);
  const cav = out.display!.caveats;
  assert.ok(cav.includes('Session 1 (2 Dec 2026) is in progress now: 1 person let in so far; Zed Alphason has not joined it (not waiting to be let in); Yara Betancourt is waiting to be let in. It has no ratings or poll answers yet beyond what is shown, and members not there may still join. Say “waiting” only of someone listed as waiting to be let in.'), cav.join(' | '));
  assert.ok(cav.includes('Saved plans these sessions were started from (as the session page shows them): Session 1 (2 Dec 2026): “Thursday circle (Ben)” (not in your plan library: another person’s plan, or since deleted).'), cav.join(' | '));
  assert.ok(!cav.some((c) => /same day/.test(c)), 'no "start and finish are the same day" for a live session that started before today');
  assert.equal(out.display!.method.dates, '1 session from 2 Dec 2026 to today (4 Dec 2026; a session is still in progress).');
  // groups_overview says the same of the live session.
  const ov = m(run(ctx, 'groups_overview', { group_id: ids.circle })).sessions[0].inProgressNow;
  assert.deepEqual([ov.letInSoFar, ov.membersNotJoinedYet, ov.waitingToBeLetIn], [1, ['Zed Alphason'], ['Yara Betancourt']]);
});

test('list_session_plans: the Director’s own library, which sessions used each plan, and plans outside it by name only (r8q12)', () => {
  const out = run(ctx, 'list_session_plans', {});
  const r = m(out);
  assert.equal(r.yourPlans.length, 1);
  const p = r.yourPlans[0];
  // The ready-made "Dream Circle: the classic": 7 parts, 2 of them polls.
  assert.deepEqual([p.planId, p.name.text, p.parts, p.polls, p.updatedOn], [ids.plan, 'Dana circle plan', 7, 2, '2026-11-01']);
  assert.deepEqual(p.partTitles[0], { type: 'checkin', title: { text: 'Check in' } });
  assert.deepEqual(p.sessionsStartedFromIt, [{ group: 'R8 Plans group', session: 'Plan run', on: '2026-11-20', partsAgainstThePlan: 'run as saved: every part is the same as the plan now' }]); // the circle's default parts, the same as the ready-made plan Dana's was copied from
  assert.deepEqual(r.sessionsFromPlansNotInYourLibrary, [{ planName: 'Thursday circle (Ben)', sessions: [{ group: 'R8 Circle', session: 'Session 1', on: '2026-12-02' }] }]);
  // The fixture cohort's three sessions were not started from a saved plan.
  assert.deepEqual(r.sessionsNotStartedFromASavedPlan.map((s: any) => s.session), ['Kick-off', 'Midpoint', 'Finish line']);
  assert.ok(r.readyMadePlans.includes('Dream Circle: the classic'));
  assert.ok(out.display!.caveats.includes('Your saved plans: “Dana circle plan” (used for 1 session).'));
  assert.ok(out.display!.caveats.some((c) => c.startsWith('Plans belong to the person who saved them: other coaches’ libraries are not readable here')));
  assert.deepEqual(out.display!.table.rows.map((x) => [x[0], x[1], x[5]]), [['Dana circle plan', 'Yours', 'R8 Plans group: Plan run (20 Nov 2026)'], ['Thursday circle (Ben)', 'Not in your library', 'R8 Circle: Session 1 (2 Dec 2026, in progress)']]);
  // A coach's own library is theirs alone: Ana has none, and Dana's plan is not hers.
  const anaView = { db, viewer: viewerFor(db, f.coach1), now: NOW };
  assert.deepEqual(m(run(anaView, 'list_session_plans', {})).yourPlans, []);
});

test('compare_cohorts: people the filters drop who are in no row, and a recent joiner named with the row without them (r8q17, r8q22)', () => {
  // Satisfaction, latest, by org. Northside: Zed 9, Yara 5, Xan 4, Wilhelmina 8, Uma 2 = 28 / 5 = 5.6; without Uma
  // (joined 3 Oct, 62 days ago) 26 / 4 = 6.5. Southside: Vee and Sol, no values; Sol joined 3 Dec with no coach.
  const out = run(ctx, 'compare_cohorts', { measure: 'satisfaction', by: 'org' });
  const north = m(out).rows.find((x: any) => x.name === 'Northside Fixture');
  assert.equal(north.mean, 5.6);
  assert.deepEqual(north.joinedRecentlyWithAValue, [{ name: 'Uma Recent', joinedOn: '2026-10-03', daysInTheProgramme: 62, value: 2, on: '2026-11-20' }]);
  assert.deepEqual({ ...north.withoutTheRecentJoiners, words: undefined }, { people: 4, mean: 6.5, words: undefined });
  const cav = out.display!.caveats;
  assert.ok(cav.includes('Joined in the last 90 days, so their latest value reflects a short time in the programme: Uma Recent (Northside Fixture; joined 3 Oct 2026, 2 on 20 Nov 2026); Northside Fixture without them: 6.5 (4 people). When one value pulls a small row’s average, name the person and this context; the data does not show that it is the reason.'), cav.join(' | '));
  assert.ok(cav.includes('No value yet because they joined recently: Sol Nocoach (joined 3 Dec 2026; no coach yet).'), cav.join(' | '));

  // By coach, joined before 1 Sep: Uma leaves Ben's row; Sol is with no coach, so in no row, and is named too.
  const f2 = run(ctx, 'compare_cohorts', { measure: 'satisfaction', by: 'coach', mode: 'change_first_to_last', joined_before: '2026-09-01' });
  assert.deepEqual(m(f2).leftOutByFiltersOutsideEveryRow, [{ name: 'Sol Nocoach', why: 'joined 3 Dec 2026; no coach now' }]);
  assert.ok(f2.display!.caveats.includes('Left out by the filters: from Ben Diaz’s row, Uma Recent (joined 3 Oct 2026); also outside the filters, and in no row anyway: Sol Nocoach (joined 3 Dec 2026; no coach now).'), f2.display!.caveats.join(' | '));
  // Without filters nothing of the kind is said.
  assert.equal(m(run(ctx, 'compare_cohorts', { measure: 'satisfaction', by: 'coach', mode: 'change_first_to_last' })).leftOutByFiltersOutsideEveryRow, undefined);
});

test('dream_timelines: target months for everyone in one look-up; a passed month is never overdue; Only-me dreams never read (r8q18, r8q19)', () => {
  const jan = run(ctx, 'dream_timelines', { from_month: '2027-01', to_month: '2027-01' });
  const r = m(jan);
  assert.deepEqual(r.dreams.map((d: any) => [d.name, d.title.text, d.focus, d.timeline.target, d.latestProgress]), [
    ['Zed Alphason', 'Open a bakery', true, 'Jan 2027', { value: 60, on: '2026-05-01' }],
    ['Yara Betancourt', 'Write a book', true, 'Jan 2027', 'no progress shared yet'],
  ]);
  assert.deepEqual([r.dreamsFound, r.peopleWithADreamListed], [2, 2]);
  assert.ok(jan.display!.caveats.includes('1 dream has no target month (a rough timeframe or “Someday”), so it cannot be placed in these months: Zed Alphason’s “Learn the cello” (1–3 years).'), jan.display!.caveats.join(' | '));
  assert.deepEqual(jan.display!.table.rows[0], ['Zed Alphason', 'Open a bakery', 'Focus', 'Active', 'target Jan 2027', '60% (1 May 2026)', 'None chosen']);

  const all = run(ctx, 'dream_timelines', {});
  const every = m(all);
  const by = (title: string) => every.dreams.find((d: any) => d.title.text === title);
  assert.deepEqual(by('Run a 10k').timeline, { targetMonth: '2026-10', target: 'Oct 2026', timeframe: 'target month Oct 2026', targetMonthPassed: true, words: 'target month Oct 2026 (that month has passed: say “target month passed”, never overdue or late)' });
  assert.deepEqual(by('Learn the cello').timeline, { targetMonth: null, target: null, timeframe: '1–3 years', words: 'no target month chosen; a rough timeframe: 1–3 years' });
  // Achieved in Nov with a December target: achieved, not "this month" and not passed.
  assert.deepEqual(by('Sail the coast').timeline, { targetMonth: '2026-12', target: 'Dec 2026', timeframe: 'target month Dec 2026', achievedOn: '2026-11-15', words: 'target month Dec 2026; achieved (living it) on 15 Nov 2026' });
  assert.ok(all.display!.caveats.includes('Target month passed (a hope the dreamer set, not a deadline: never call it overdue or late): Zed Alphason’s “Run a 10k” (Oct 2026).'), all.display!.caveats.join(' | '));
  assert.deepEqual(every.peopleWithNoSharedDream, ['Xan Gammage', 'Vee Epsilonas', 'Uma Recent', 'Sol Nocoach']);
  assert.ok(!JSON.stringify(every).includes('PRIVATE-DREAM-SECRET'));
  assert.ok(!JSON.stringify(all.display).includes('PRIVATE-DREAM-SECRET'));
  assert.equal(runTool(ctx, 'dream_timelines', { from_month: 'January' }).ok, false);
});

test('person_shared_notes and person_overview carry each dream’s timeline; entries say which dream they were written on (r8q18, r8q19)', () => {
  const out = run(ctx, 'person_shared_notes', { dreamer_id: f.d[0] });
  const r = m(out);
  const bakery = r.dreams.find((d: any) => d.title === 'Open a bakery');
  assert.deepEqual([bakery.progress, bakery.progressOn, bakery.timeline.target, bakery.timeline.targetMonthPassed], [60, '2026-05-01', 'Jan 2027', undefined]);
  assert.ok(out.display!.table.rows.some((x) => x[0] === 'Dream' && x[2] === 'Open a bakery (60%, target Jan 2027)'));
  assert.ok(out.display!.table.rows.some((x) => x[0] === 'Dream' && x[2] === 'Run a 10k (40%, target Oct 2026, target month passed)'));
  assert.ok(out.display!.table.rows.some((x) => x[0] === 'Dream' && x[2] === 'Learn the cello (90%, 1–3 years (no month chosen))'));
  const w = (text: string) => r.writing.find((x: any) => x.text === text);
  assert.equal(w('SHARED-REFLECTION about the bakery').attachedToDream, 'Open a bakery');
  assert.deepEqual([w('CHECKIN-REFLECTION-SHARED').attachedToDream, w('CHECKIN-REFLECTION-SHARED').notAttachedToADream], [undefined, true]);
  assert.match(r.writingAndDreams, /label any general entry you include as general/);
  assert.match(r.dreamTimelinesMean, /Say “no target month set” only when timeline\.targetMonth is null/);

  const ov = run(ctx, 'person_overview', { dreamer_id: f.d[0] });
  const focus = m(ov).focusDreams.dreams;
  assert.deepEqual(focus.map((d: any) => [d.title.text, d.timeline.target]).sort(), [['Open a bakery', 'Jan 2027'], ['Run a 10k', 'Oct 2026']]);
  const cell = ov.display!.table.rows.find((x) => x[0] === 'Focus dreams’ timelines')![1] as string;
  assert.ok(cell.includes('Open a bakery: target Jan 2027') && cell.includes('Run a 10k: target Oct 2026, target month passed'), cell);
});

test('shared_writing names who in a small group shared nothing in the period, apart from the "chose to share" caveat (r8q20)', () => {
  // Northside from 1 Jan: Zed (reflection, check-in reflection) and Wilhelmina (note on a rating) shared; Yara's only
  // shared-looking entry hangs on a private rating, so for staff it does not exist; Xan and Uma wrote nothing.
  const out = run(ctx, 'shared_writing', { cohort: { org_id: f.org1 }, from: '2026-01-01' });
  const r = m(out);
  assert.equal(r.peopleWhoShared, 2);
  assert.deepEqual(r.peopleWhoSharedNothingInThisPeriod.map((p: any) => p.name), ['Yara Betancourt', 'Xan Gammage', 'Uma Recent']);
  assert.equal(out.display!.method.people, '2 people shared something on their dreamer page, of 5 in this group (no entries there from Yara Betancourt, Xan Gammage, Uma Recent). Survey answers, group application notes and group session poll answers are not entries on the dreamer page, so they are not part of this.');
  assert.ok(out.display!.caveats.includes('No entries on their dreamer page in this period from Yara Betancourt, Xan Gammage and Uma Recent (of 5 in this group). The data does not show why; say so plainly, by name, and do not tie it to the caveat about what people chose to share.'), out.display!.caveats.join(' | '));
  assert.match(r.themesAndQuotes, /Put each quote under a theme it fits/);
  for (const s of PRIVATE_TEXT) assert.ok(!JSON.stringify(r).includes(s), s);
});

test('the prompt carries the round 8 rules', () => {
  for (const rule of [
    'Never add up counts from separate tool results yourself',
    'kpi_overview with owner_ids',
    'never as a further group beside them',
    'do not answer yes or no and do not confirm the question\'s words',
    'never say the number of dreamers is not shown',
    'never that they marked them done',
    'never that they are "waiting"',
    'list_session_plans',
    'dream_timelines',
    'say "no target month set" only when timeline.targetMonth is null',
    'never that the record has none, was not entered',
    'the only one large enough',
    'joinedRecentlyWithAValue',
    'leftOutByFiltersOutsideEveryRow',
    'peopleWhoSharedNothingInThisPeriod',
    'Put each quote under a theme it fits',
    'never about your "tools"',
    'Invite links and how many people used each are on the admin Orgs pages',
    'no record of when anyone last signed in',
  ]) assert.ok(SYSTEM_PROMPT.includes(rule), `the prompt says: ${rule}`);
  assert.ok(!SYSTEM_PROMPT.includes('this tool cannot'), 'the Director is never told about "this tool"');
});
