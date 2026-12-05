/**
 * "Ask the data", evaluation round 7: attendance said as "N of M members" with who was not there, a "figure so far"
 * caveat given evenly (and never for an earlier period's final figure), the period of a previous value, gaps worked out
 * by the server, joined-date filters with the people they leave out and an order they change, and a dreamer's group
 * applications and every session rating. Every expected figure below is worked out by hand from
 * tests/api/insights-fixture.ts plus the additions in `before`. The clock is fixed at Friday 4 Dec 2026 12:00 UTC; the
 * KPI week runs Monday 30 Nov to Sunday 6 Dec, the month 1 to 31 Dec, the quarter 1 Oct to 31 Dec.
 *  - coach_activity: each group session run, as N of M members with the members not there (r7q02);
 *  - kpi_overview: "not over yet" for every KPI logged this period, on or off target; an earlier period's final figure is
 *    named as such; the previous value's period; units in the singular (r7q04, r7q05);
 *  - compare_cohorts: the gap of two close changes, extreme words at the table's precision and "about the same" for a
 *    tie, joined-date filters, who the filters left out, and an order the filters change (r7q16, r7q17);
 *  - person_overview: every session rating in a group, and a group applied to but not joined (r7q21);
 *  - the prompt carries the round 7 rules.
 */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, type DB } from '../../server/db.ts';
import { resetAndSeed } from '../../server/seed.ts';
import * as a from '../../server/insights/analytics.ts';
import { fmtValue, unitFor } from '../../server/insights/teamData.ts';
import { runTool } from '../../server/insights/tools.ts';
import { SYSTEM_PROMPT } from '../../server/insights/ask.ts';
import { buildFixture, viewerFor, type Fixture } from './insights-fixture.ts';

const NOW = new Date('2026-12-04T12:00:00.000Z');
let db: DB; let f: Fixture; let ctx: a.Ctx;
const ids: Record<string, number> = {};

const run = (c: a.Ctx, name: string, input: unknown) => { const r = runTool(c, name, input); assert.ok(r.ok, JSON.stringify(r.forModel)); return r; };
/** What the model receives: JSON, so fields left undefined are gone. */
const m = (r: { forModel: unknown }) => JSON.parse(JSON.stringify(r.forModel)) as any;

/**
 * Added to the base fixture (Dana Fixture is the Director; Ana Cruz coaches Zed, Yara, Xan; Ben Diaz coaches
 * Wilhelmina, Vee; the Fixture cohort, facilitated by Ana, has members Zed, Yara, Xan, Wilhelmina and Ben Diaz, and Vee
 * has applied; Kick-off 1 Mar let in Zed (rated 6) and Yara (8), Midpoint 1 Apr nobody, Finish line 1 May Zed (9),
 * Yara (7), Xan (8); Ana's monthly "Fixture sessions held" 3, 5, 7 on 1 Mar, 1 Apr, 1 May).
 *  - The Fixture cohort's next session "Spring 1" has been live since 3 Dec with nobody let in.
 *  - Satisfaction, first to latest per person (the base gives Zed 4 → 9, Yara 5 → 5, Xan 6 → 4, Wilhelmina 8):
 *    Yara 6 on 1 Nov (5 → 6, +1); Wilhelmina 10 on 20 Nov (8 → 10, +2); Vee, now paused, 6 on 10 Feb and 5 on 10 Nov
 *    (−1); two new dreamers of Ben's: Uma Zetterlund, joined 3 Oct, 5 on 15 Oct and 7 on 3 Nov (+2), and Tess Omega,
 *    joined 5 Jan, 5 on 1 Mar and 7 on 1 Nov (+2); one dreamer of Dana's (the Director): Sol Kappa, joined 5 Jan, 4 on
 *    1 Mar and 7 on 1 Nov (+3).
 *    By coach, everyone in: Ana (4 + 5 + 6) / 3 = 5.00 → (9 + 6 + 4) / 3 = 6.33, +1.33; Ben (8 + 6 + 5 + 5) / 4 = 6.00
 *    → (10 + 5 + 7 + 7) / 4 = 7.25, +1.25; Dana 4.00 → 7.00, +3.00 (1 person). Ana and Ben both round to +1.3: a gap of
 *    1.33 − 1.25 = 0.08. Active and joined before 1 Sep only (Vee and Uma out): Ben (8 + 5) / 2 = 6.50 → (10 + 7) / 2
 *    = 8.50, +2.00, now above Ana's +1.33.
 *  - KPIs. Weekly (Wednesdays 18 and 25 Nov, then 2 Dec, the owners' usual weekday): Ana's "R7 sessions" (target 6)
 *    6, 7, 7, on target; Ben's "R7 notes" (%, target 90) 70, 72, 74, off target. Monthly: Ana's "R7 checked in" (%,
 *    target 75) 70, 72, 66 on 29 Sep, 29 Oct, 29 Nov: off target, but November's final figure, nothing yet for
 *    December. Quarterly: Ben's "R7 new orgs" (orgs, target 2) 1 on 31 May, 1 on 28 Aug, 2 on 22 Nov, on target so far;
 *    Ben's "R7 reviews" (reviews, target 3) 0 on 20 Aug, 1 on 12 Nov, off target so far.
 */
before(() => {
  db = openDatabase(':memory:');
  resetAndSeed(db);
  f = buildFixture(db);
  ctx = { db, viewer: viewerFor(db, f.director), now: NOW };
  const [ana, ben, dana] = [f.coach1, f.coach2, f.director];
  const at = (day: string, time = '15:00:00') => `${day}T${time}.000Z`;

  db.prepare(`INSERT INTO group_sessions (group_id, title, status, flow, current_step, started_by, started_at, ended_at) VALUES (?, 'Spring 1', 'live', '[]', 0, ?, ?, NULL)`).run(f.group, ana, at('2026-12-03', '18:00:00'));

  // Satisfaction.
  const program = (db.prepare('SELECT program_id FROM dreamers WHERE id = ?').get(f.d[0]) as { program_id: number }).program_id;
  const dreamer = (name: string, coach: number, joined: string) => {
    const u = Number(db.prepare(`INSERT INTO users (email, password_hash, name, role, created_at, views, is_demo) VALUES (?, 'x', ?, 'dreamer', ?, '["dreamer"]', 0)`).run(`${name.toLowerCase().replace(/[^a-z]+/g, '.')}@fixture.test`, name, at('2026-01-01')).lastInsertRowid);
    return Number(db.prepare(`INSERT INTO dreamers (user_id, coach_user_id, program_id, status, joined_on, about) VALUES (?, ?, ?, 'active', ?, '')`).run(u, coach, program, joined).lastInsertRowid);
  };
  ids.uma = dreamer('Uma Zetterlund', ben, '2026-10-03');
  ids.tess = dreamer('Tess Omega', ben, '2026-01-05');
  ids.sol = dreamer('Sol Kappa', dana, '2026-01-05');
  db.prepare(`UPDATE dreamers SET status = 'paused' WHERE id = ?`).run(f.d[4]);
  let rid = 990_700_000;
  const sat = (dreamerId: number, day: string, value: number) => db.prepare(`INSERT INTO ratings (id, dreamer_id, category, value, occurred_at, source, session_id, check_in_id, recorded_by, is_private, created_at, updated_at) VALUES (?, ?, 'satisfaction', ?, ?, 'session', NULL, NULL, ?, 0, ?, ?)`).run(++rid, dreamerId, value, at(day), ana, at(day), at(day));
  sat(f.d[1]!, '2026-11-01', 6); sat(f.d[3]!, '2026-11-20', 10);
  sat(f.d[4]!, '2026-02-10', 6); sat(f.d[4]!, '2026-11-10', 5);
  sat(ids.uma, '2026-10-15', 5); sat(ids.uma, '2026-11-03', 7);
  sat(ids.tess, '2026-03-01', 5); sat(ids.tess, '2026-11-01', 7);
  sat(ids.sol, '2026-03-01', 4); sat(ids.sol, '2026-11-01', 7);

  // KPIs.
  const kpi = (owner: number, name: string, unit: string, target: number, cadence: string) => Number(db.prepare(`INSERT INTO kpis (user_id, role, name, description, unit, direction, target, cadence, created_by, created_at, updated_at) VALUES (?, 'coach', ?, '', ?, 'up', ?, ?, ?, '2026-05-01T00:00:00.000Z', '2026-05-01T00:00:00.000Z')`).run(owner, name, unit, target, cadence, owner).lastInsertRowid);
  const value = (k: number, owner: number, day: string, v: number) => db.prepare(`INSERT INTO kpi_entries (kpi_id, value, note, occurred_at, source, created_by, created_at) VALUES (?, ?, '', ?, 'self', ?, ?)`).run(k, v, at(day), owner, at(day));
  const k1 = kpi(ana, 'R7 sessions', 'sessions', 6, 'weekly'); [['2026-11-18', 6], ['2026-11-25', 7], ['2026-12-02', 7]].forEach(([d, v]) => value(k1, ana, d as string, v as number));
  const k2 = kpi(ben, 'R7 notes', '%', 90, 'weekly'); [['2026-11-18', 70], ['2026-11-25', 72], ['2026-12-02', 74]].forEach(([d, v]) => value(k2, ben, d as string, v as number));
  const k3 = kpi(ana, 'R7 checked in', '%', 75, 'monthly'); [['2026-09-29', 70], ['2026-10-29', 72], ['2026-11-29', 66]].forEach(([d, v]) => value(k3, ana, d as string, v as number));
  const k4 = kpi(ben, 'R7 new orgs', 'orgs', 2, 'quarterly'); [['2026-05-31', 1], ['2026-08-28', 1], ['2026-11-22', 2]].forEach(([d, v]) => value(k4, ben, d as string, v as number));
  const k5 = kpi(ben, 'R7 reviews', 'reviews', 3, 'quarterly'); [['2026-08-20', 0], ['2026-11-12', 1]].forEach(([d, v]) => value(k5, ben, d as string, v as number));
});

test('coach_activity: each group session run, as N of M members with the members not there (r7q02)', () => {
  const out = run(ctx, 'coach_activity', { coach_id: f.coach1, from: '2026-03-01', to: '2026-05-31' });
  const ana = m(out).coaches[0];
  // Five members (Zed, Yara, Xan, Wilhelmina, Ben Diaz); Vee only applied, so she is not a member who was not there.
  assert.deepEqual(ana.groupSessionsRunInPeriod, [
    { group: 'Dream Accelerator: Fixture cohort', session: 'Kick-off', on: '2026-03-01', came: 2, recordedLengthMinutes: 60, ofMembers: 5, membersThere: 2, membersNotThere: ['Ben Diaz', 'Wilhelmina Deltoro', 'Xan Gammage'], attendance: '2 of 5 members (Ben Diaz, Wilhelmina Deltoro, Xan Gammage not there)' },
    { group: 'Dream Accelerator: Fixture cohort', session: 'Midpoint', on: '2026-04-01', came: 0, recordedLengthMinutes: 60, ofMembers: 5, membersThere: 0, membersNotThere: ['Ben Diaz', 'Wilhelmina Deltoro', 'Xan Gammage', 'Yara Betancourt', 'Zed Alphason'], attendance: '0 of 5 members (Ben Diaz, Wilhelmina Deltoro, Xan Gammage, Yara Betancourt, Zed Alphason not there)' },
    { group: 'Dream Accelerator: Fixture cohort', session: 'Finish line', on: '2026-05-01', came: 3, recordedLengthMinutes: 60, ofMembers: 5, membersThere: 3, membersNotThere: ['Ben Diaz', 'Wilhelmina Deltoro'], attendance: '3 of 5 members (Ben Diaz, Wilhelmina Deltoro not there)' },
  ]);
  assert.equal(ana.groupAttendees, 5);
  assert.ok(out.display!.caveats.includes('Group sessions run in this period, with attendance: Ana Cruz: Dream Accelerator: Fixture cohort, “Kick-off” (1 Mar 2026): 2 of 5 members (Ben Diaz, Wilhelmina Deltoro, Xan Gammage not there); Dream Accelerator: Fixture cohort, “Midpoint” (1 Apr 2026): 0 of 5 members (Ben Diaz, Wilhelmina Deltoro, Xan Gammage, Yara Betancourt, Zed Alphason not there); Dream Accelerator: Fixture cohort, “Finish line” (1 May 2026): 3 of 5 members (Ben Diaz, Wilhelmina Deltoro not there). Members are the group’s members now.'));
  // groups_overview gives the same words for each ended session, and none for the live one.
  const g = m(run(ctx, 'groups_overview', { group_id: f.group }));
  assert.deepEqual(g.sessions.map((s: any) => [s.title, s.attendance]), [['Kick-off', '2 of 5 members (Ben Diaz, Wilhelmina Deltoro, Xan Gammage not there)'], ['Midpoint', '0 of 5 members (Ben Diaz, Wilhelmina Deltoro, Xan Gammage, Yara Betancourt, Zed Alphason not there)'], ['Finish line', '3 of 5 members (Ben Diaz, Wilhelmina Deltoro not there)'], ['Spring 1', undefined]]);
});

test('kpi_overview: "not over yet" for every KPI logged this period, never for an earlier period’s final figure (r7q04)', () => {
  const out = run(ctx, 'kpi_overview', {});
  const by = Object.fromEntries(m(out).currentPeriodSummary.byCadence.map((c: any) => [c.cadence, c]));
  // Weekly: both logged on Wednesday 2 Dec, the owners' usual weekday, on and off target alike.
  assert.deepEqual([by.weekly.periodStarts, by.weekly.periodEnds], ['2026-11-30', '2026-12-06']);
  assert.deepEqual([...by.weekly.notOverYetFor.kpis].sort(), ['Ana Cruz’s “R7 sessions” (on target so far)', 'Ben Diaz’s “R7 notes” (off target so far)']);
  assert.match(by.weekly.notOverYetFor.words, /say it for every one listed here that your answer mentions, in the same words \(do not bring in KPIs the question is not about just to say this\); when every one was logged at the owner’s usual point, you may instead say nothing about it for any of them\./);
  // Monthly: nothing logged for December. "R7 checked in" is off target, but 66% is November's final figure: it is not
  // "off target while the month is still running".
  assert.equal(by.monthly.offTargetWhileThePeriodIsStillRunning, undefined);
  assert.equal(by.monthly.notOverYetFor, undefined);
  // Round 10 (r10q04): 1 May is the first day of May (it may be April's figure); 29 Nov is late in November.
  assert.deepEqual(by.monthly.noValueYetThisPeriod.latestValuesFromEarlierPeriods.map((x: any) => [x.kpi, x.value, x.on, x.period, !!x.loggedEarlyInThatPeriod]).sort(), [
    ['Ana Cruz’s “Fixture sessions held”', '7 sessions', '2026-05-01', 'May 2026', true],
    ['Ana Cruz’s “R7 checked in”', '66%', '2026-11-29', 'Nov 2026', false],
  ]);
  assert.match(by.monthly.noValueYetThisPeriod.words, /^Their latest values were logged before this month began \(.*Ana Cruz’s “R7 checked in”: 66% on Sun 29 Nov 2026, in Nov 2026.*\)\. What span each one measures is not recorded\. They are not figures for this month in progress: do not say “the month is not over” about them\.$/);
  assert.ok(!/final figure/.test(by.monthly.noValueYetThisPeriod.words));
  // Quarterly: both logged this quarter, on and off target, so both get the same caveat.
  assert.deepEqual([...by.quarterly.notOverYetFor.kpis].sort(), ['Ben Diaz’s “R7 new orgs” (on target so far)', 'Ben Diaz’s “R7 reviews” (off target so far)']);
  assert.deepEqual(by.quarterly.offTargetWhileThePeriodIsStillRunning, ['Ben Diaz’s “R7 reviews”']);
  const caveats = out.display!.caveats;
  assert.ok(!caveats.some((c) => /while the month is still running/.test(c)), 'no month-still-running caveat for November’s figures');
  const q = caveats.find((c) => c.startsWith('Figures so far while the quarter is still running (to 31 Dec 2026): '));
  assert.ok(q, caveats.join(' | '));
  assert.match(q!, /Ben Diaz’s “R7 new orgs” \(on target so far\)/);
  assert.match(q!, /Ben Diaz’s “R7 reviews” \(off target so far\)/);
  assert.match(q!, /The quarter is not over for any of them, on or off target\.$/);
  assert.match(m(out).loggedBy, /^Every value here was logged by its owner/);
  assert.match(m(out).selfLoggedAgainstAppRecords, /do not suggest reasons for the difference/);
});

test('kpi_overview: a previous value from an earlier quarter is named as such; the figure so far is dated; units singular (r7q05)', () => {
  const out = run(ctx, 'kpi_overview', { owner_id: f.coach2 });
  const k = (name: string) => m(out).kpis.find((x: any) => x.name === name);
  assert.deepEqual({ ...k('R7 new orgs').previousValueFrom, words: undefined }, { value: 1, on: '2026-08-28', period: 'the Jul to Sep 2026 quarter', latestIsThisPeriodSoFar: true, words: undefined });
  assert.match(k('R7 new orgs').previousValueFrom.words, /^The latest value is the figure for the Oct to Dec 2026 quarter so far; the previous value is the figure for the Jul to Sep 2026 quarter\. Name that period when you compare them \(“up from 1 org for the Jul to Sep 2026 quarter”\)/);
  // A weekly value logged this week against last week's: both are weeks, named.
  assert.deepEqual({ ...k('R7 notes').previousValueFrom, words: undefined }, { value: 72, on: '2026-11-25', period: 'the week starting 23 Nov 2026', latestIsThisPeriodSoFar: true, words: undefined });
  const row = (name: string) => out.display!.table.rows.find((r) => r[1] === name)!;
  assert.equal(row('R7 new orgs')[5], 'better (from 1 org, the Jul to Sep 2026 quarter)');
  assert.equal(row('R7 reviews')[5], 'better (from 0 reviews, the Jul to Sep 2026 quarter)');
  assert.equal(row('R7 reviews')[2], '1 review (12 Nov 2026)');
  // The quarter's figure so far: 22 Nov is day 53 of the quarter, the earlier values days 61 and 59 of theirs, so it is
  // not at the owner's usual point; the words give the dates it covers so far, with no "may cover a different span".
  const v = k('R7 new orgs').currentPeriod.valueLoggedThisPeriod;
  assert.deepEqual([v.value, v.on, v.figureSoFarFor, v.loggedAtTheUsualPointInThePeriod], [2, '2026-11-22', { from: '2026-10-01', to: '2026-12-04' }, false]);
  assert.match(v.words, /it is the figure for 1 Oct 2026 to 4 Dec 2026 so far, not the quarter’s final one, and the owner’s earlier values are figures for earlier quarters\./);
  assert.doesNotMatch(v.words, /different span/);
  // Units for one.
  assert.deepEqual([fmtValue(1, 'orgs'), fmtValue(2, 'orgs'), fmtValue(1, 'days'), fmtValue(1, '%'), fmtValue(1, ''), unitFor(1, 'class'), unitFor(1, 'calls per week')], ['1 org', '2 orgs', '1 day', '1%', '1', 'class', 'calls per week']);
  assert.equal(a.kpiPeriodLabel('monthly', '2026-11-01'), 'Nov 2026');
  assert.equal(a.kpiPeriodLabel('quarterly', '2026-10-01'), 'the Oct to Dec 2026 quarter');
});

test('compare_cohorts: the gap of two close changes, and "about the same" at the table’s precision (r7q16)', () => {
  const out = run(ctx, 'compare_cohorts', { measure: 'satisfaction', by: 'coach', mode: 'change_first_to_last' });
  const r = m(out);
  const row = (n: string) => r.rows.find((x: any) => x.name === n);
  assert.deepEqual([row('Ana Cruz').meanAtStart, row('Ana Cruz').meanAtEnd, row('Ana Cruz').meanChange, row('Ana Cruz').peopleWithBothValues], [5, 6.33, 1.33, 3]);
  assert.deepEqual([row('Ben Diaz').meanAtStart, row('Ben Diaz').meanAtEnd, row('Ben Diaz').meanChange, row('Ben Diaz').peopleWithBothValues], [6, 7.25, 1.25, 4]);
  assert.deepEqual([row('Dana Fixture').meanChange, row('Dana Fixture').peopleWithBothValues], [3, 1]);
  assert.deepEqual(r.closeButNotTheSame, [{ rows: ['Ana Cruz', 'Ben Diaz'], changes: ['+1.33', '+1.25'], gap: 0.08 }]);
  const cav = out.display!.caveats;
  assert.ok(cav.some((c) => c.startsWith('Close but not the same: Ana Cruz (+1.33) and Ben Diaz (+1.25), a gap of 0.08: ')), cav.join(' | '));
  // Round 15 (r15q16): rows of 3 and 4 people are still small: "the rows of 3 or more people", never "large enough".
  assert.deepEqual(r.highestIsASmallGroup.amongTheRowsOfThreeOrMorePeopleAllStillSmall, { name: 'Ana Cruz', value: 1.33, people: 3, aboutTheSameAs: { name: 'Ben Diaz', value: 1.25, people: 4, gap: 0.08 } });
  assert.ok(cav.includes('The highest figure (+3.00) is Dana Fixture’s, from 1 person (the Director’s own dreamers): too few to compare. Among the rows with 3 or more people (every row is small, 5 or fewer people each: Dana Fixture 1, Ana Cruz 3, Ben Diaz 4), Ana Cruz (+1.33, 3 people) and Ben Diaz (+1.25, 4 people) are about the same (a gap of 0.08), so neither is the highest in any meaningful way.'), cav.join(' | '));
  // No filters, so no "without the filters" rows.
  assert.equal(r.withoutTheFilters, undefined);
});

test('compare_cohorts: joined-date and active filters name who they leave out, and say when they change the order (r7q17)', () => {
  const out = run(ctx, 'compare_cohorts', { measure: 'satisfaction', by: 'coach', mode: 'change_first_to_last', active_only: true, joined_before: '2026-09-01' });
  const r = m(out);
  const row = (n: string) => r.rows.find((x: any) => x.name === n);
  // Ben without Vee (paused) and Uma (joined 3 Oct): 6.50 → 8.50, +2.00, given to 2 decimals as the comparison with
  // everyone in is.
  assert.deepEqual([row('Ben Diaz').meanAtStart, row('Ben Diaz').meanAtEnd, row('Ben Diaz').meanChange, row('Ben Diaz').peopleWithBothValues], [6.5, 8.5, 2, 2]);
  // Round 23 (r23q17): each person left out comes with their status now and their own first and latest value with
  // everyone in (Vee 6 to 5, Uma 5 to 7, from the fixture's satisfaction values).
  assert.deepEqual(row('Ben Diaz').leftOutByFilters, [{ name: 'Vee Epsilonas', why: 'paused: not active now', statusNow: 'paused', ownFirstToLatest: { first: 6, latest: 5, change: -1 } }, { name: 'Uma Zetterlund', why: 'joined 3 Oct 2026', statusNow: 'active', ownFirstToLatest: { first: 5, latest: 7, change: 2 } }]);
  assert.equal(row('Ana Cruz').leftOutByFilters, undefined);
  assert.deepEqual(out.display!.table.rows.find((x) => x[0] === 'Ben Diaz')!.slice(2), ['6.50', '8.50', '+2.00']);
  assert.deepEqual(r.withoutTheFilters.rows.map((x: any) => [x.name, x.people, x.value]), [['Ana Cruz', 3, 1.33], ['Ben Diaz', 4, 1.25], ['Dana Fixture', 1, 3]]);
  assert.deepEqual(r.orderChangedByFilters.pairs, [{ withTheFilters: 'Ben Diaz (+2.00) is above Ana Cruz (+1.33)', withoutTheFilters: 'Ana Cruz (+1.33) is above Ben Diaz (+1.25)' }]);
  const cav = out.display!.caveats;
  assert.ok(cav.includes('Left out by the filters: from Ben Diaz’s row, Vee Epsilonas (paused: not active now; own value 6 to 5, -1.00), Uma Zetterlund (joined 3 Oct 2026; own value 5 to 7, +2.00).'), cav.join(' | '));
  assert.ok(cav.includes('The filters change the order: with them, Ben Diaz (+2.00) is above Ana Cruz (+1.33); with everyone in, Ana Cruz (+1.33) is above Ben Diaz (+1.25). With everyone in: Ana Cruz 5.00 to 6.33 (+1.33, 3 people); Ben Diaz 6.00 to 7.25 (+1.25, 4 people). Say so in the answer.'), cav.join(' | '));
  assert.ok(out.display!.method.notes.includes('By joined date: only dreamers who joined before 1 Sep 2026, in every row.'));
  // The same filter on a cohort tool: one coach's dreamers who joined before 1 Sep.
  const one = run(ctx, 'summarize_measure', { measure: 'satisfaction', cohort: { coach_id: f.coach2, joined_before: '2026-09-01' } });
  assert.ok(one.display!.method.filters.includes('Only dreamers who joined before 1 Sep 2026'), JSON.stringify(one.display!.method));
});

test('person_overview: every session rating in a group, and a group applied to but not joined (r7q21)', () => {
  const zed = m(run(ctx, 'person_overview', { dreamer_id: f.d[0] }));
  const cohort = zed.groups.find((g: any) => g.group === 'Dream Accelerator: Fixture cohort');
  assert.deepEqual(cohort.attendedSessions, [{ session: 'Kick-off', on: '2026-03-01', rating: 6 }, { session: 'Finish line', on: '2026-05-01', rating: 9 }]);
  assert.equal(zed.groupApplications, undefined);
  // Vee applied to the cohort on 11 Feb and is not a member; its next session is live with nobody let in yet.
  const out = run(ctx, 'person_overview', { dreamer_id: f.d[4] });
  const vee = m(out);
  assert.deepEqual(vee.groups, []);
  assert.deepEqual(vee.groupApplications, [{
    group: 'Dream Accelerator: Fixture cohort', status: 'applied, waiting to be let in (not a member yet)', appliedOn: '2026-02-11',
    // Round 27 (r27q19): whose decision letting her in is, by name.
    facilitator: 'Ana Cruz', whoDecides: 'Letting Vee Epsilonas in is Ana Cruz’s decision, as the group’s facilitator.',
    groupNow: { members: ['Ben Diaz', 'Wilhelmina Deltoro', 'Xan Gammage', 'Yara Betancourt', 'Zed Alphason'], now: 'a session is in progress now', sessionLiveNow: [{ session: 'Spring 1', startedOn: '2026-12-03', letInSoFar: 0 }] },
    applicationNote: { writtenBy: 'Vee Epsilonas', writtenOn: '2026-02-11', note: { text: 'APPLICATION-NOTE-FROM-VEE' } },
  }]);
  assert.ok(out.display!.table.rows.some((x) => x[0] === 'Group application: Dream Accelerator: Fixture cohort' && x[1] === 'Applied 11 Feb 2026; not a member; Spring 1 live since 3 Dec 2026, 0 people let in so far; members now: Ben Diaz, Wilhelmina Deltoro, Xan Gammage, Yara Betancourt, Zed Alphason'));
  assert.match(vee.words, /groupApplications .* say plainly that they are not a member yet/);
  // The application's note comes with it as Vee's own words, dated by the day she applied (DECISIONS #172), and only in
  // what the AI is sent; Zed, who wrote none, gets none.
  assert.ok(JSON.stringify(out.forModel).includes('APPLICATION-NOTE-FROM-VEE') && !JSON.stringify(out.display).includes('APPLICATION-NOTE-FROM-VEE'));
  assert.ok(!JSON.stringify(zed).includes('APPLICATION-NOTE-FROM-VEE'));
});

test('the prompt carries the round 7 rules', () => {
  for (const rule of [
    'Give a session\'s attendance as N of M members and name the members who were not there',
    'do not suggest reasons for the difference',
    'do not open with who ran the most',
    'say it for every KPI in that cadence\'s notOverYetFor that your answer mentions, on or off target',
    'never say the current period is not over for it',
    'name that period in the comparison',
    'use joined_before / joined_on_or_after',
    'when orderChangedByFilters is given, say plainly that the order is different with everyone in',
    'quote its gap as given',
    'give each session they attended with the rating they gave',
    'Never write "I didn\'t look up X"',
  ]) assert.ok(SYSTEM_PROMPT.includes(rule), `the prompt says: ${rule}`);
});
