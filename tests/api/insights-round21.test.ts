/**
 * "Ask the data", evaluation round 21. Every expected figure below is worked out by hand from tests/api/insights-fixture.ts
 * plus the additions in `before`. The clock is fixed at Friday 4 Dec 2026 12:00 UTC (the Director's own day, offset 0).
 *  - coach_activity with not_seen_since: the window is named by its first day, a last one-on-one the day before it is
 *    "the day before the window", not "exactly 29 days ago", and the count over everyone on a caseload is given (r21q02);
 *  - the KPI freshness check reads "4 of 5 were logged this week" as 4, never 5 (r21q04);
 *  - kpi_values "Days to first session": a value logged before the dreamer joined is named, later values with nothing to
 *    check are listed without the one already compared, joins are read from the month before, and each value against
 *    the one before (r21q05);
 *  - a weekly value logged at the owner's usual point is that week's figure, not one "so far" (r21q06);
 *  - groups_overview: turnout as a share of places, and each measure compared on its own (r21q13);
 *  - survey_response_rates: open surveys kept apart from shortfalls, a basis that includes an open survey says so, and
 *    the time people took to answer per org (r21q14);
 *  - the change split at a group's first session by its start time, and on the join basis too (r21q17);
 *  - person_measure_history's self check-in counts name the dates read; person_shared_notes counts every entry (r21q18);
 *  - kpi_overview carries the owner's note beside a latest value; team_workload counts ideas (r21q21);
 *  - person_overview with from: each measure inside the period, falls step by step, the day someone was let in (r21q22);
 *  - one_on_one_gaps by name: no "past it now" count or "days past usual" column (r21q23);
 *  - the prompt carries the round 21 rules.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, type DB } from '../../server/db.ts';
import { resetAndSeed } from '../../server/seed.ts';
import * as a from '../../server/insights/analytics.ts';
import { runTool } from '../../server/insights/tools.ts';
import { SYSTEM_PROMPT, kpiCountCheck } from '../../server/insights/ask.ts';
import { displayForPerson, FOR_THE_AI } from '../../server/insights/forPerson.ts';
import { buildFixture, viewerFor, KPI_OWN_NOTE, PRIVATE_TEXT, type Fixture } from './insights-fixture.ts';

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
 * Added to the base fixture (Ana Cruz coaches Zed, Yara, Xan; Ben Diaz coaches Wilhelmina and Vee, joined 5 Jan):
 *  - On Ana's caseload: "R21 Edge" (last one-on-one 5 Nov, 29 days ago), "R21 Seen" (10 Nov) and "R21 Paused" (paused,
 *    last one-on-one 6 Oct). All joined 5 Jan, in no org.
 *  - On Ben's caseload: "R21 Newcomer", joined 3 Oct, first one-on-one 15 Oct (12 days). Ben's KPI "Days to first
 *    session" (monthly, lower is better, target 7): 12 on 1 Sep, 10 on 2 Oct, 9 on 1 Nov, 8 on 29 Nov.
 *  - Ana's weekly KPI "R21 calls" (target 5): 5, 6, 4, 6 logged on Wednesdays 11, 18, 25 Nov and 2 Dec.
 *  - "R21 circle" (Ana): members Zed, Yara, Xan, Vee, let in 1 Oct; one ended session "R21 Circle 1" on 18 Nov 18:00 with
 *    Zed 6, Yara 7, Xan 8 (Vee not there).
 *  - The Fixture cohort's members marked as let in on 1 Apr.
 *  - Survey "R21 open", still open, sent 20 Nov 15:00 to everyone (audience all orgs) and to the five fixture dreamers:
 *    Yara answered 21 Nov 20:00, Xan 23 Nov 15:00, Wilhelmina 20 Nov 21:00; Zed and Vee not yet.
 *  - Xan's Contribution: 8 (15 Aug, self check-in), 7 (9 Sep, one-on-one), 6 (22 Sep, self check-in), 7 (19 Oct,
 *    one-on-one).
 *  - One idea for later added by Ana.
 */
before(() => {
  db = openDatabase(':memory:');
  resetAndSeed(db);
  f = buildFixture(db);
  ctx = { db, viewer: viewerFor(db, f.director), now: NOW };
  const [ana, ben] = [f.coach1, f.coach2];
  const program = (db.prepare('SELECT program_id FROM dreamers LIMIT 1').get() as { program_id: number }).program_id;
  const newUser = (email: string, name: string) => Number(db.prepare(`INSERT INTO users (email, password_hash, name, role, created_at, views, is_demo) VALUES (?, 'x', ?, 'dreamer', ?, '["dreamer"]', 0)`).run(email, name, at('2026-01-05')).lastInsertRowid);
  const newDreamer = (name: string, coach: number, status: string, joined: string) => {
    const u = newUser(`${name.toLowerCase().replace(/[^a-z0-9]+/g, '.')}@fixture.test`, name);
    return Number(db.prepare(`INSERT INTO dreamers (user_id, coach_user_id, program_id, status, joined_on, about) VALUES (?, ?, ?, ?, ?, '')`).run(u, coach, program, status, joined).lastInsertRowid);
  };
  const oneOnOne = (d: number, coach: number, day: string) => Number(db.prepare(`INSERT INTO coaching_sessions (dreamer_id, coach_user_id, status, occurred_at, completed_at, notes, focus, created_at, updated_at) VALUES (?, ?, 'completed', ?, ?, '', '', ?, ?)`).run(d, coach, at(day), at(day, '16:00:00'), at(day), at(day)).lastInsertRowid);
  oneOnOne(newDreamer('R21 Edge', ana, 'active', '2026-01-05'), ana, '2026-11-05');
  oneOnOne(newDreamer('R21 Seen', ana, 'active', '2026-01-05'), ana, '2026-11-10');
  oneOnOne(newDreamer('R21 Paused', ana, 'paused', '2026-01-05'), ana, '2026-10-06');
  oneOnOne(newDreamer('R21 Newcomer', ben, 'active', '2026-10-03'), ben, '2026-10-15');

  const kpi = (owner: number, name: string, unit: string, direction: string, target: number, cadence: string, values: [string, number][]) => {
    const id = Number(db.prepare(`INSERT INTO kpis (user_id, role, name, description, unit, direction, target, cadence, created_by, created_at, updated_at) VALUES (?, 'coach', ?, '', ?, ?, ?, ?, ?, ?, ?)`).run(owner, name, unit, direction, target, cadence, owner, at('2026-08-28'), at('2026-08-28')).lastInsertRowid);
    for (const [day, v] of values) db.prepare(`INSERT INTO kpi_entries (kpi_id, value, note, occurred_at, source, created_by, created_at) VALUES (?, ?, '', ?, 'self', ?, ?)`).run(id, v, at(day), owner, at(day));
    return id;
  };
  ids.days = kpi(ben, 'Days to first session', 'days', 'down', 7, 'monthly', [['2026-09-01', 12], ['2026-10-02', 10], ['2026-11-01', 9], ['2026-11-29', 8]]);
  ids.calls = kpi(ana, 'R21 calls', 'calls', 'up', 5, 'weekly', [['2026-11-11', 5], ['2026-11-18', 6], ['2026-11-25', 4], ['2026-12-02', 6]]);

  // The circle, and the Fixture cohort's let-in day moved to 1 Apr.
  const circle = Number(db.prepare(`INSERT INTO groups (name, kind, description, facilitator_user_id, accepting, flow, is_demo, created_at) VALUES ('R21 circle', 'circle', '', ?, 1, '[]', 0, ?)`).run(ana, at('2026-09-20')).lastInsertRowid);
  const [zed, yara, xan, wil, vee] = f.users;
  for (const u of [zed, yara, xan, vee]) db.prepare(`INSERT INTO group_members (group_id, user_id, status, note, applied_at, decided_at) VALUES (?, ?, 'member', '', ?, ?)`).run(circle, u, at('2026-09-30'), at('2026-10-01'));
  const cs = Number(db.prepare(`INSERT INTO group_sessions (group_id, title, status, flow, current_step, started_by, started_at, ended_at) VALUES (?, 'R21 Circle 1', 'ended', '[]', 0, ?, ?, ?)`).run(circle, ana, at('2026-11-18', '18:00:00'), at('2026-11-18', '19:30:00')).lastInsertRowid);
  for (const [u, r] of [[zed, 6], [yara, 7], [xan, 8]] as const) db.prepare(`INSERT INTO group_session_attendees (session_id, user_id, status, requested_at, decided_at, rating, rating_comment, rated_at, was_in) VALUES (?, ?, 'approved', ?, ?, ?, '', ?, 1)`).run(cs, u, at('2026-11-18', '18:00:00'), at('2026-11-18', '18:00:00'), r, at('2026-11-18', '19:30:00'));
  db.prepare(`UPDATE group_members SET decided_at = ? WHERE group_id = ? AND status = 'member'`).run(at('2026-04-01'), f.group);

  // The open survey, sent to everyone.
  const open = Number(db.prepare(`INSERT INTO surveys (title, description, status, anonymous, is_demo, created_by, created_at, updated_at, sent_at, audience) VALUES ('R21 open', '', 'open', 0, 0, ?, ?, ?, ?, '[{"orgIds":"all"}]')`).run(f.director, at('2026-11-20'), at('2026-11-20'), at('2026-11-20')).lastInsertRowid);
  const q = Number(db.prepare(`INSERT INTO survey_questions (survey_id, position, type, prompt, options, required, qkey, config) VALUES (?, 0, 'scale', 'How is it going?', '[]', 0, 'q1', '{"min":0,"max":10}')`).run(open).lastInsertRowid);
  const send = (i: number, org: number, submitted: string | null) => {
    db.prepare('INSERT INTO survey_recipients (survey_id, user_id, org_id, sent_at, submitted_at) VALUES (?, ?, ?, ?, ?)').run(open, f.users[i], org, at('2026-11-20'), submitted);
    if (submitted) db.prepare('INSERT INTO survey_answers (survey_id, question_id, user_id, value) VALUES (?, ?, ?, ?)').run(open, q, f.users[i], '7');
  };
  send(0, f.org1, null); send(1, f.org1, '2026-11-21T20:00:00.000Z'); send(2, f.org1, '2026-11-23T15:00:00.000Z'); send(3, f.org1, '2026-11-20T21:00:00.000Z'); send(4, f.org2, null);
  void wil;

  // Xan's Contribution: two self check-ins and two one-on-one readings.
  let rid = 910_000_000;
  const xanD = f.d[2]!;
  const rate = (day: string, value: number, self: boolean) => {
    const checkIn = self ? Number(db.prepare('INSERT INTO check_ins (id, dreamer_id, occurred_at, created_by, created_at) VALUES (?, ?, ?, ?, ?)').run(++rid, xanD, at(day), xan, at(day)).lastInsertRowid) : null;
    db.prepare(`INSERT INTO ratings (id, dreamer_id, category, value, occurred_at, source, session_id, check_in_id, recorded_by, is_private, created_at, updated_at) VALUES (?, ?, 'contribution', ?, ?, ?, NULL, ?, ?, 0, ?, ?)`)
      .run(++rid, xanD, value, at(day), self ? 'self' : 'session', checkIn, self ? xan : ana, at(day), at(day));
  };
  rate('2026-08-15', 8, true); rate('2026-09-09', 7, false); rate('2026-09-22', 6, true); rate('2026-10-19', 7, false);

  db.prepare(`INSERT INTO team_ideas (title, notes, project_id, is_demo, created_by, created_at, updated_at) VALUES ('R21 idea', '', NULL, 0, ?, ?, ?)`).run(ana, at('2026-11-02'), at('2026-11-02'));
});
after(() => db.close());

test('r21q02: a since-window is named by its first day; the day before it is not "on the line"; the count over everyone', () => {
  // "The last four weeks" on Fri 4 Dec: from Fri 6 Nov, 29 calendar days with both ends. R21 Edge's last one-on-one,
  // 5 Nov, is the day before: one day beyond four weeks (29 days ago), not "exactly on the line".
  const out = run(ctx, 'coach_activity', { from: '2026-11-06', to: '2026-12-04', not_seen_since: '2026-11-06' });
  const o = m(out);
  const ana = o.coaches.find((c: any) => c.name === 'Ana Cruz');
  const edge = ana.activeNotSeenInDays.people.find((p: any) => p.name === 'R21 Edge');
  assert.deepEqual([edge.lastSessionOn, edge.daysSince, edge.theDayBeforeTheWindowStarted, edge.justOutsideTheWindow], ['2026-11-05', 29, true, undefined]);
  assert.equal(ana.activeNotSeenInDays.since, '2026-11-06');
  assert.match(o.notSeenMeans, /named by its first day \(“since 6 Nov 2026”\), not by its 29 calendar days.*never “right on the line” or “exactly 29 days ago”/);
  const d = plainForPerson(out);
  assert.ok(d.table!.columns.includes('Active, no session since 6 Nov 2026'), d.table!.columns.join(' | '));
  assert.ok(!d.caveats.some((c: string) => /exactly 29 days ago|Right on the line/.test(c)), d.caveats.join(' | '));
  assert.ok(d.caveats.includes('Some dreamers listed as not seen since 6 Nov 2026 had their last one-on-one on 5 Nov 2026, the day before the window starts: R21 Edge.'), d.caveats.join(' | '));
  // R21 Paused (6 Oct, 59 days ago) is before the window, said by its first day.
  assert.ok(d.caveats.some((c: string) => c.includes('R21 Paused’s last one-on-one was 6 Oct 2026, 59 days ago, before the window starting 6 Nov 2026')), d.caveats.join(' | '));
  // Everyone on a caseload: Ana 6 (Zed, Yara, Xan, R21 Edge, R21 Seen, R21 Paused), Ben 3 (Wilhelmina, Vee, R21
  // Newcomer) = 9. A one-on-one since 6 Nov: R21 Seen only (10 Nov). 8 had none, R21 Paused among them.
  const c = o.lastOneOnOneOfEveryoneOnACaseload.countOverEveryoneOnACaseload;
  assert.deepEqual([c.from, c.to, c.onACaseload, c.hadAOneOnOne, c.hadNone, c.notActiveAmongThoseWithNone], ['2026-11-06', '2026-12-04', 9, 1, 8, ['R21 Paused (paused)']]);
  assert.match(c.words, /^1 of the 9 people on a caseload \(paused people included\) had a one-on-one from 6 Nov 2026 to 4 Dec 2026; 8 had none, one of them not active now \(R21 Paused \(paused\)\)\./);
  assert.match(d.method.people, /Everyone on a caseload, paused people included: 1 of 9 had a one-on-one in that window, 8 had none\.$/);
  // The one-on-one the day before the period: 29 days ago, so "on the line" only for a question about 29 days.
  assert.deepEqual([o.lastOneOnOneBeforePeriod.on, o.lastOneOnOneBeforePeriod.daysAgo, o.lastOneOnOneBeforePeriod.justBeforeTheWindow], ['2026-11-05', 29, true]);
  assert.match(o.lastOneOnOneBeforePeriod.justBeforeTheWindowMeans, /only when the question asked about exactly 29 days; when the span asked about is shorter than that \(“the last four weeks” is 28 days/);
  assert.match(o.countedFromTheDayBefore.words, /Only when the question’s start was loose .* For an exact window \(“the last four weeks”, “since 6 Nov”, “the last 30 days”\) give this one window only/);

  // Counted back with not_seen_days instead (29 days: 6 Nov to 4 Dec): a one-on-one exactly 29 days ago is on the line.
  const days = m(run(ctx, 'coach_activity', { not_seen_days: 29 }));
  const edge2 = days.coaches.find((x: any) => x.name === 'Ana Cruz').activeNotSeenInDays.people.find((p: any) => p.name === 'R21 Edge');
  assert.deepEqual([edge2.justOutsideTheWindow, edge2.theDayBeforeTheWindowStarted], [true, undefined]);
  assert.match(SYSTEM_PROMPT, /a last one-on-one the day before it \(theDayBeforeTheWindowStarted\) is "the day before the window started", never "right on the line"/);
  assert.match(SYSTEM_PROMPT, /copied from lastOneOnOneOfEveryoneOnACaseload\.countOverEveryoneOnACaseload/);
  assert.match(SYSTEM_PROMPT, /only when the question's start was loose \("the last month", "lately", "the last three months"\); for an exact window/);
});

test('r21q04: "4 of 5 were logged this week" is a count of 4, never of 5', () => {
  // Five weekly KPIs of one owner: K1 to K3 on target, K4 and K5 off; K1 to K4 logged this week. This week: 4 logged
  // (3 on target, 1 off target), so 4, 3 and 1 are counts the result supports; 5 is how many weekly KPIs there are.
  const k = (id: number, status: string, now: boolean) => ({ kpiId: id, status, owner: 'Ana Cruz', cadence: 'weekly', currentPeriod: now ? { valueLoggedThisPeriod: { value: 1 } } : { nothingLoggedYetThisPeriod: true } });
  const r = { kpiCount: 5, summary: { onTarget: 3, offTarget: 2, noTarget: 0, noValueYet: 0 }, byPerson: [], kpis: [k(1, 'On target', true), k(2, 'On target', true), k(3, 'On target', true), k(4, 'Off target', true), k(5, 'Off target', false)] };
  assert.deepEqual(kpiCountCheck('Of the weekly ones, 4 of 5 were logged this week.', [r])!.fresh, []);
  assert.deepEqual(kpiCountCheck('Four of the five weekly KPIs were logged this week.', [r])!.fresh, []);
  assert.deepEqual(kpiCountCheck('5 were logged this week.', [r])!.fresh, ['“5 were logged this week”']);
  assert.deepEqual(kpiCountCheck('2 of 5 were logged this week.', [r])!.fresh, ['“2 of 5 were logged this week”']);
  // A wrong denominator: there are 5 weekly KPIs, not 7.
  assert.deepEqual(kpiCountCheck('4 of 7 were logged this week.', [r])!.fresh, ['“4 of 7 were logged this week”']);
});

test('r21q05: a value logged before the dreamer joined is named; only unchecked values are listed; value to value', () => {
  const out = run(ctx, 'kpi_values', { kpi_id: ids.days, from: '2026-09-01', sets_beside_the_app: true });
  const o = m(out);
  const fo = o.firstOneOnOnesInTheApp;
  // The first value here (1 Sep) was logged in the first days of September, so it may be August's: joins are read from 1 Aug.
  assert.equal(fo.since, '2026-08-01');
  assert.match(fo.sinceWhy, /^joins are read from 2026-08-01, the start of the month before the first value here/);
  assert.deepEqual(fo.joinedSince.map((x: any) => x.name), ['R21 Newcomer']);
  assert.deepEqual(fo.setBesideTheLoggedValues, [{ name: 'R21 Newcomer', joinedOn: '2026-10-03', period: 'Oct 2026', daysToFirstOneOnOne: 12, loggedValuesThatMayCoverIt: [{ on: '2026-11-01', value: 9 }], loggedBeforeItSoCannotIncludeIt: [{ on: '2026-10-02', value: 10, why: 'logged before R21 Newcomer joined on 2026-10-03' }], agrees: false }]);
  // Nobody joined after 3 Oct: of the values logged after it (1 Nov, 29 Nov), 1 Nov is already set beside the first
  // one-on-one, so only 29 Nov has nothing in the app to check it against.
  assert.deepEqual([fo.noneJoinedAfter, fo.valuesWithNoFirstOneOnOneToCheck], ['2026-10-03', [{ on: '2026-11-29', value: 8 }]]);
  assert.match(fo.words, /Never lead or headline with a verdict such as “doesn’t match”/);
  // 12, 10, 9, 8: each step lower, an improvement for a lower-is-better KPI.
  assert.deepEqual([o.valueToValue.betterThanTheOneBefore, o.valueToValue.sameAsTheOneBefore, o.valueToValue.worseThanTheOneBefore, o.valueToValue.steps, o.valueToValue.everyStep], [3, 0, 0, 3, 'each value better than the one before']);
  assert.match(o.valueToValue.words, /^Each value better than the one before \(12 days, 10 days, 9 days, 8 days; lower is better\)\./);
  const d = plainForPerson(out);
  assert.ok(d.caveats.includes('The 10 days logged on 2 Oct 2026 was logged before R21 Newcomer joined on 3 Oct 2026, so it cannot include R21 Newcomer.'), d.caveats.join(' | '));
  assert.match(SYSTEM_PROMPT, /never lead or headline with a verdict \("doesn't match", "doesn't square"\)/);
  assert.match(SYSTEM_PROMPT, /also say how it moved from value to value \(valueToValue/);
});

test('r21q06: a weekly value logged at the owner’s usual point is that week’s figure, not one "so far"', () => {
  // R21 calls: Wednesdays 11, 18, 25 Nov, then Wed 2 Dec in the week of Mon 30 Nov: the usual point (3 of the last 3).
  const v = m(run(ctx, 'kpi_values', { kpi_id: ids.calls }));
  const now = v.currentPeriod.valueLoggedThisPeriod;
  assert.deepEqual([now.value, now.on, now.loggedAtTheUsualPointInThePeriod], [6, '2026-12-02', true]);
  assert.match(now.words, /so it is the owner’s figure for this week, as comparable as the earlier ones\. .*do not call it a figure “so far”, do not say the week is not over/);
  assert.doesNotMatch(now.words, /not over yet/);
  assert.match(v.currentPeriod.words, /its value is already logged, at the owner’s usual point in the week$/);
  // 5, 6, 4, 6: up, down, up.
  assert.deepEqual([v.valueToValue.betterThanTheOneBefore, v.valueToValue.worseThanTheOneBefore, v.valueToValue.everyStep], [2, 1, undefined]);
  assert.match(SYSTEM_PROMPT, /is that week's figure like the earlier ones: never call it "on target so far" or say the week isn't over/);
});

test('r21q13: groups compared measure by measure, turnout as a share of places', () => {
  const out = run(ctx, 'groups_overview', {});
  const o = m(out);
  const g = (n: string) => o.groups.find((x: any) => x.name === n);
  // Fixture cohort: 5 members (4 dreamers and Ben), 3 ended sessions: Kick-off Zed, Yara; Midpoint nobody; Finish line
  // Zed, Yara, Xan = 5 of 15 places (33%). Ratings 6, 8, 9, 7, 8 = 7.6; Kick-off 7.00, Finish line 8.00.
  const fx = g('Dream Accelerator: Fixture cohort');
  assert.deepEqual([fx.turnout.membersThere, fx.turnout.places, fx.turnout.sessions, fx.turnout.members, fx.turnout.percent], [5, 15, 3, 5, 33]);
  assert.deepEqual([fx.ratingsFirstToLastSession.first.average, fx.ratingsFirstToLastSession.last.average, fx.ratingsFirstToLastSession.change, fx.ratingsFirstToLastSession.path], [7, 8, 1, 'rose at every session']);
  assert.deepEqual(fx.membersNotThereBySession.map((x: any) => [x.session, x.membersNotThere]), [['Kick-off', ['Ben Diaz', 'Wilhelmina Deltoro', 'Xan Gammage']], ['Midpoint', ['Ben Diaz', 'Wilhelmina Deltoro', 'Xan Gammage', 'Yara Betancourt', 'Zed Alphason']], ['Finish line', ['Ben Diaz', 'Wilhelmina Deltoro']]]);
  // R21 circle: 4 members, 1 session, Zed, Yara, Xan there = 3 of 4 (75%); ratings 6, 7, 8 = 7.
  const ci = g('R21 circle');
  assert.deepEqual([ci.turnout.membersThere, ci.turnout.places, ci.turnout.percent], [3, 4, 75]);
  assert.deepEqual(ci.membersNotThereBySession, [{ session: 'R21 Circle 1', on: '2026-11-18', membersNotThere: ['Vee Epsilonas'] }]);
  // Turnout: the circle is higher (75% against 33%); rating: the cohort is higher (7.6 against 7): different groups.
  const cg = o.comparingGroups;
  assert.deepEqual([cg.turnout.highest, cg.rating.highest, cg.aDifferentGroupIsHighestOnEachMeasure], [['R21 circle'], ['Dream Accelerator: Fixture cohort'], true]);
  assert.deepEqual(cg.smallGroups, ['Dream Accelerator: Fixture cohort (5 members)', 'R21 circle (4 members)']);
  assert.match(cg.inWords, /Turnout \(today’s members there, out of members × ended sessions\): Dream Accelerator: Fixture cohort 5 of 15 places \(33%; 5 members × 3 sessions\); R21 circle 3 of 4 places \(75%; 4 members × 1 session\)\. Highest: R21 circle\./);
  assert.match(cg.inWords, /Wrap-up rating \(mean of every rating given\): Dream Accelerator: Fixture cohort 7\.6 from 5 ratings at 3 sessions, rose at every session from 7 to 8; R21 circle 7 from 3 ratings at 1 session\. Highest: Dream Accelerator: Fixture cohort\. A different group is highest on each measure\./);
  assert.match(cg.words, /never call one group higher, better or ahead overall/);
  const d = plainForPerson(out);
  assert.deepEqual(d.table!.rows.find((r: unknown[]) => r[0] === 'R21 circle')!.slice(5, 8), [3, '3 of 4 (75%)', 7]);
  assert.ok(d.method.notes.includes('A different group is highest on turnout than on rating, so neither has the higher figures overall.'));
  assert.match(SYSTEM_PROMPT, /never name one group as having the better or higher figures overall/);
});

test('r21q14: open surveys apart from shortfalls; a basis with an open survey says so; time to answer by org', () => {
  const out = run(ctx, 'survey_response_rates', {});
  const r = m(out).acrossAllSurveys;
  const org = (n: string) => r.byOrgAcrossSurveys.find((x: any) => x.org === n);
  // Northside: before 3 of 3, after 3 of 3 (closed), R21 open 3 of 4 so far. Southside: after 0 of 1, R21 open 0 of 1 so far.
  assert.deepEqual([org('Northside Fixture').surveysBelow100Percent, org('Northside Fixture').openSurveysNotAllAnsweredYet], [[], ['R21 open: 3 of 4 so far (still open)']]);
  assert.deepEqual([org('Southside Fixture').surveysBelow100Percent, org('Southside Fixture').openSurveysNotAllAnsweredYet], [['Fixture: after: 0 of 1 (0%)'], ['R21 open: 0 of 1 so far (still open)']]);
  assert.deepEqual([r.byOrgSurveysSentToEveryoneOnly.surveys, r.byOrgSurveysSentToEveryoneOnly.includesOpenSurvey], [['R21 open'], ['R21 open']]);
  // Time to answer, Northside (Southside's only invitee never answered): six answers 3 hours after they were sent
  // (0.125 days), Wilhelmina 6 hours (0.25), Yara 29 hours (1.21), Xan 3 days. Mean 5.21 / 9 = 0.58 → 0.6; median 0.125 → 0.1.
  // Round 23: each org's longest wait (Xan, 3 days, on "R21 open"). No outlier note: the median is 0.1, but the average
  // without Xan's answer is (5.21 - 3) / 8 = 0.28, under a day from 0.6, so one answer does not carry it.
  assert.deepEqual(r.timeToAnswerByOrg.orgs, [{ org: 'Northside Fixture', answers: 9, medianDays: 0.1, averageDays: 0.6, longestWait: { days: 3, survey: 'R21 open', person: 'Xan Gammage' } }]);
  const d = plainForPerson(out);
  assert.ok(d.caveats.includes('Time to answer (surveys that are not anonymous, from the day each was sent to the day it was submitted, people who answered only): Northside Fixture median 0.1 days (average 0.6, 9 answers).'), d.caveats.join(' | '));
  assert.ok(d.caveats.some((c: string) => c.includes('Counting only the 1 survey sent to everyone in the programme (R21 open still open, so not answered yet counts as not answered there)')), d.caveats.join(' | '));
  assert.match(SYSTEM_PROMPT, /"Slowest at getting surveys back" can mean the response rate or the time people took to answer \(timeToAnswerByOrg/);
});

test('r21q17: the split at a group’s first session goes by its start time; the join basis is split too', () => {
  // A reading at 18:15 on the day of a session that started at 18:00 is after it.
  const start = { at: '2026-04-01T10:00:00.000Z', value: 5.75 };
  const mid = { at: '2026-08-05T18:15:00.000Z', value: 6.25 };
  const end = { at: '2026-10-01T10:00:00.000Z', value: 6.25 };
  assert.deepEqual(a.splitAtTheFirstSession(start, end, [start, mid, end], 'Hana', '2026-08-05', '2026-08-05T18:00:00.000Z'), { name: 'Hana', before: 0, after: 0.5 });
  // By day only (no start time known), the same reading counts up to the session.
  assert.deepEqual(a.splitAtTheFirstSession(start, end, [start, mid, end], 'Hana', '2026-08-05', null), { name: 'Hana', before: 0.5, after: 0 });
  assert.deepEqual(a.changeAroundTheFirstSession([{ name: 'Hana', before: 0, after: 0.5 }, { name: 'Ivo', before: 0.25, after: 0.25 }]), { meanChangeUpToIt: 0.13, meanChangeAfterIt: 0.38, people: 2, peopleWhoseValueChangedAfterIt: [{ name: 'Hana', changeAfterIt: 0.5 }, { name: 'Ivo', changeAfterIt: 0.25 }], peopleWhoseValueChangedUpToIt: [{ name: 'Ivo', changeUpToIt: 0.25 }] });

  // Join basis, satisfaction, Fixture cohort (let in 1 Apr; first session 1 Mar 18:00): Zed 4 (20 Feb) → 9, Yara 5 → 5,
  // Xan 6 (10 Mar) → 4. Up to the first session nothing changed (Zed's and Yara's values then are their starting ones;
  // Xan's start is after it): +5, 0, −2 after it, mean +1.00.
  const o = m(run(ctx, 'compare_cohorts', { measure: 'satisfaction', by: 'group', mode: 'change_first_to_last' }));
  const j = o.fromJoiningTheGroup.rows.find((x: any) => x.name === 'Dream Accelerator: Fixture cohort');
  assert.equal(j.meanChange, 1);
  const ar = j.aroundTheFirstSession;
  assert.deepEqual([ar.groupFirstSessionOn, ar.meanChangeUpToIt, ar.meanChangeAfterIt, ar.noChangeUpToIt, ar.peopleWhoseValueChangedAfterIt.map((x: any) => [x.name, x.changeAfterIt]).sort()], ['2026-03-01', 0, 1, true, [['Xan Gammage', -2], ['Zed Alphason', 5]]]);
  assert.match(o.fromJoiningTheGroup.inWords, /Dream Accelerator: Fixture cohort 5\.00 to 6\.00 \(\+1\.00, 3 people\), 1 rose, 1 level \(Yara Betancourt\), 1 fell \(Xan Gammage 6\.00 to 4\.00\); of that change, all of it came after the group’s first session \(1 Mar 2026\)/);
  assert.match(o.fromJoiningTheGroup.words, /aroundTheFirstSession splits each row’s change since joining .*quote this split, not startsBeforeTheGroup’s split/);
});

test('r21q18: self check-in counts name the dates read; every shared entry counts', () => {
  // Xan's Contribution from 1 Sep: 7 (one-on-one), 6 (self check-in), 7 (one-on-one); one more self check-in before (15 Aug).
  const h = m(run(ctx, 'person_measure_history', { dreamer_id: f.d[2], measure: 'contribution', from: '2026-09-01' }));
  assert.deepEqual([h.valuesFrom.selfCheckIns, h.valuesFrom.recordedInOneOnOnes], [1, 2]);
  const w = h.valuesFrom.onlyTheDatesRead;
  assert.deepEqual([w.from, w.ownSelfCheckInValues, w.selfCheckInValuesBeforeTheseDates], ['2026-09-01', [6], 1]);
  assert.match(w.words, /^These counts cover only values from 1 Sep 2026: .*never “both times”, “every time” or “always” as if it were all their check-ins \(they gave 1 self check-in value before these dates\)\.$/);
  const notes = m(run(ctx, 'person_shared_notes', { dreamer_id: f.d[0] }));
  assert.match(notes.everyEntryCounts, /^For “what has Zed Alphason said” .*give every entry here in the period \(\d+ entr(y|ies)\), of every kind \(notes on dream progress and action notes as well/);
  assert.match(SYSTEM_PROMPT, /Give every entry they shared in the period, of every kind \(notes on dream progress too/);
});

test('r21q21: the owner’s note beside a latest KPI value; ideas added per person', () => {
  const k = m(run(ctx, 'kpi_overview', { owner_id: f.coach1 })).kpis.find((x: any) => x.kpiId === f.kpi);
  // Fixture sessions held: latest 7 on 1 May, with the owner's note.
  assert.deepEqual(k.latest, { value: 7, on: '2026-05-01', ownersNoteWithIt: { text: KPI_OWN_NOTE, by: 'Ana Cruz' } });
  const w = m(run(ctx, 'team_workload', {}));
  const people = Object.fromEntries(w.people.filter((p: any) => p.personId != null).map((p: any) => [p.name, p.ideasAdded]));
  assert.deepEqual([people['Ana Cruz'], people['Ben Diaz']], [1, 0]);
  assert.match(w.ideasAddedMeans, /say how many ideas they have added, zero included/);
  assert.match(SYSTEM_PROMPT, /past participles as "has run"/);
});

test('r21q22: person_overview from a date: measures inside the period, falls step by step, the day they were let in', () => {
  const out = run(ctx, 'person_overview', { dreamer_id: f.d[2], from: '2026-09-01' });
  const o = m(out);
  const c = o.measures.find((x: any) => x.measure === 'contribution');
  // 8 (15 Aug, self) → 7 (9 Sep) → 6 (22 Sep, self) → 7 (19 Oct): one fall in two steps, 8 to 7 to 6.
  assert.deepEqual(c.fallsInMoreThanOneStep, ['8 (15 Aug 2026, self check-in) to 7 (9 Sep 2026, one-on-one) to 6 (22 Sep 2026, self check-in)']);
  assert.deepEqual(c.inThePeriod.valueBefore, { value: 8, on: '2026-08-15', from: 'self check-in' });
  assert.deepEqual(c.inThePeriod.values.map((v: any) => [v.value, v.on, v.from]), [[7, '2026-09-09', 'one-on-one'], [6, '2026-09-22', 'self check-in'], [7, '2026-10-19', 'one-on-one']]);
  assert.equal(c.inThePeriod.inWords, 'Contribution since 1 Sep 2026: 8 before it (15 Aug 2026, self check-in), then 7 (9 Sep 2026, one-on-one), 6 (22 Sep 2026, self check-in), 7 (19 Oct 2026, one-on-one); one fall in that time: 8 (15 Aug 2026, self check-in) to 7 (9 Sep 2026, one-on-one) to 6 (22 Sep 2026, self check-in).');
  // Satisfaction (6 on 10 Mar, 4 on 30 Apr): nothing since 1 Sep.
  const s = o.measures.find((x: any) => x.measure === 'satisfaction');
  assert.equal(s.inThePeriod.inWords, 'Satisfaction since 1 Sep 2026: no value since then; the last was 4 (30 Apr 2026, one-on-one); no fall in that time.');
  // Let in to the Fixture cohort on 1 Apr: Midpoint (1 Apr) and Finish line (1 May) since; to R21 circle on 1 Oct: 1 session.
  const g = Object.fromEntries(o.groups.map((x: any) => [x.group, [x.letInOn, x.sessionsSinceTheyWereLetIn]]));
  assert.deepEqual([g['Dream Accelerator: Fixture cohort'], g['R21 circle']], [['2026-04-01', 2], ['2026-10-01', 1]]);
  // Without from, no period rows.
  assert.equal(m(run(ctx, 'person_overview', { dreamer_id: f.d[2] })).measures.find((x: any) => x.measure === 'contribution').inThePeriod, undefined);
  plainForPerson(out);
  for (const p of PRIVATE_TEXT) assert.ok(!JSON.stringify(out).includes(p), p);
  assert.match(SYSTEM_PROMPT, /When the question gives a period \("since September"\), pass its first day as from and describe each measure inside that period only/);
});

test('r21q23: one_on_one_gaps by name gives no "past it now" count and no days-past-usual column', () => {
  const out = run(ctx, 'one_on_one_gaps', { order: 'name' });
  const d = plainForPerson(out);
  // Round 24 (r24q23): the longest earlier gap is gone from this list too: beside "Days since" it picked out whoever was
  // past their own longest gap, a list of people to watch by another name.
  // Round 27 (r27q23): no "Own activity since" column either: lists of different lengths read as an engagement ranking.
  assert.deepEqual(d.table!.columns, ['Dreamer', 'Status', 'Coach now', 'Last one-on-one', 'Days since']);
  assert.doesNotMatch(d.method.people, /past it now/);
  assert.equal(m(out).furthestPastTheirMedian, undefined);
  // Ordered by the gap, the usual-gap columns and count stay.
  const byGap = run(ctx, 'one_on_one_gaps', {});
  assert.ok(byGap.display!.table.columns.includes('Days past usual'));
  assert.match(byGap.display!.method.people, /past it now/);
  assert.match(SYSTEM_PROMPT, /If you give no one's usual gap, do not mention usual gaps, "too little history" or "what is usual for them" for anyone\./);
});
