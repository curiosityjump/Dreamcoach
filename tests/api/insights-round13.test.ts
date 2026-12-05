/**
 * "Ask the data", evaluation round 13. Every expected figure below is worked out by hand from tests/api/insights-fixture.ts
 * plus the additions in `before`. The clock is fixed at Friday 4 Dec 2026 12:00 UTC (the Director's own day, offset 0).
 *  - coach_activity: a period that starts the day after the last one-on-one also gives the counts from that day (r13q01);
 *  - person_overview: CARE area ratings split by source (r13q02), "too little history" for a usual gap (r13q03), how each
 *    measure moved between first and latest (r13q22), check-ins that rated anything;
 *  - one_on_one_gaps: everyone's gaps and own activity since in one look-up, paused people included (r13q03, r13q24);
 *  - kpi_values: what the KPI counts, the earlier own values at target outside a run (r13q08, r13q21); "how many more"
 *    this period; kpi_reviews: reviews under way and completed this quarter (r13q06);
 *  - projects_overview / project_tasks: share of tasks done, when a project was created, the top 3 column (r13q10);
 *  - person_shared_notes: since the last one-on-one to the minute, not the day (r13q20);
 *  - count_activity: any check-in or session, the share and each org side by side; nobody in the programme (r13q21);
 *  - dream_timelines: the life area column and every dream per life area; shared_writing: matches per word (r13q23);
 *  - the prompt carries the round 13 rules (r13q01, r13q05, r13q06, r13q10, r13q24).
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, type DB } from '../../server/db.ts';
import { resetAndSeed } from '../../server/seed.ts';
import * as a from '../../server/insights/analytics.ts';
import { runTool } from '../../server/insights/tools.ts';
import { SYSTEM_PROMPT } from '../../server/insights/ask.ts';
import { pathShapeOf } from '../../server/insights/teamData.ts';
import { displayForPerson, FOR_THE_AI } from '../../server/insights/forPerson.ts';
import { buildFixture, viewerFor, PRIVATE_TEXT, type Fixture } from './insights-fixture.ts';

const NOW = new Date('2026-12-04T12:00:00.000Z');
let db: DB; let f: Fixture; let ctx: a.Ctx;
const ids: Record<string, number> = {};

const run = (c: a.Ctx, name: string, input: unknown) => { const r = runTool(c, name, input); assert.ok(r.ok, JSON.stringify(r.forModel)); return r; };
/** What the model receives: JSON, so fields left undefined are gone. */
const m = (r: { forModel: unknown }) => JSON.parse(JSON.stringify(r.forModel)) as any;
const at = (day: string, time = '15:00:00') => `${day}T${time}.000Z`;
const row = (out: { display: { table: { rows: unknown[][] } } | null }, what: string) => out.display!.table.rows.find((x) => x[0] === what)?.[1];
/** Nothing a person reads under a result is an instruction to the AI. */
const plainForPerson = (out: { display: any }) => {
  const d = displayForPerson(out.display);
  for (const t of [...d.caveats, ...d.method.notes]) assert.doesNotMatch(t, FOR_THE_AI, t);
};

/**
 * Added to the base fixture (Ana Cruz coaches Zed, Yara, Xan; Ben Diaz coaches Wilhelmina, Vee; Zed's one-on-ones
 * 20 Mar and 5 May, Yara's 21 Mar, all run by Ana; Zed's self check-in 5 Mar; the Accelerator's Kick-off 1 Mar with Zed
 * and Yara; Northside Fixture = Zed, Yara, Xan, Wilhelmina; Southside Fixture = Vee).
 *  - Ben's one-on-ones: Wilhelmina 4 Sep and 10 Oct, Vee 5 Sep (all 15:00).
 *  - Vee's shared entries: 5 Sep 10:00 (before that day's one-on-one), 5 Sep 18:00 and 9 Sep (after it).
 *  - New dreamers of Ana, joined 1 Jun: "R13 Regular" (1 Jul, 31 Jul, 30 Aug, 29 Sep, 3 Nov: gaps 30, 30, 30, 35),
 *    "R13 Steady" (1 Aug, 1 Sep, 1 Oct, 1 Nov, 1 Dec: gaps 31, 30, 31, 30), and paused "R13 Paused" (1 Jun, 1 Jul,
 *    1 Aug, 6 Oct: gaps 30, 31, 66) with a shared reflection on 20 Oct.
 *  - Ana's quarterly KPI "R13 reviews held" (target 3, higher is better): 0 on 13 Sep, 1 on 12 Nov; its description
 *    says what it counts. A completed review of Ana on 11 Nov; a review of Ben started 1 Dec, still live.
 *  - Project "R13 board", created 3 Dec: "Done one" (done), "Open one" (Ana, first in Ana's top 3), "Open two" (no one).
 *  - Zed's dream "Get the team lead job" in Work & career.
 */
before(() => {
  db = openDatabase(':memory:');
  resetAndSeed(db);
  f = buildFixture(db);
  ctx = { db, viewer: viewerFor(db, f.director), now: NOW };
  const [ana, ben, dana] = [f.coach1, f.coach2, f.director];
  const program = (db.prepare('SELECT program_id FROM dreamers WHERE id = ?').get(f.d[0]) as { program_id: number }).program_id;
  const oneOnOne = (dreamer: number, coach: number, day: string) => db.prepare(`INSERT INTO coaching_sessions (dreamer_id, coach_user_id, status, occurred_at, completed_at, notes, focus, created_at, updated_at) VALUES (?, ?, 'completed', ?, ?, '', '', ?, ?)`).run(dreamer, coach, at(day), at(day, '16:00:00'), at(day), at(day));
  oneOnOne(f.d[3]!, ben, '2026-09-04'); oneOnOne(f.d[3]!, ben, '2026-10-10'); oneOnOne(f.d[4]!, ben, '2026-09-05');

  const journal = (dreamer: number, user: number, body: string, iso: string) => db.prepare(`INSERT INTO journal_entries (dreamer_id, body, occurred_at, is_private, source, author_id, created_at, updated_at) VALUES (?, ?, ?, 0, 'self', ?, ?, ?)`).run(dreamer, body, iso, user, iso, iso);
  journal(f.d[4]!, f.users[4]!, 'R13 written before the one-on-one', at('2026-09-05', '10:00:00'));
  journal(f.d[4]!, f.users[4]!, 'R13 written after the one-on-one', at('2026-09-05', '18:00:00'));
  journal(f.d[4]!, f.users[4]!, 'R13 a few days later', at('2026-09-09'));

  const dreamer = (name: string, status: string) => {
    const u = Number(db.prepare(`INSERT INTO users (email, password_hash, name, role, created_at, views, is_demo) VALUES (?, 'x', ?, 'dreamer', ?, '["dreamer"]', 0)`).run(`${name.toLowerCase().replace(/[^a-z0-9]+/g, '.')}@fixture.test`, name, at('2026-06-01')).lastInsertRowid);
    return { u, d: Number(db.prepare(`INSERT INTO dreamers (user_id, coach_user_id, program_id, status, joined_on, about) VALUES (?, ?, ?, ?, '2026-06-01', '')`).run(u, ana, program, status).lastInsertRowid) };
  };
  const regular = dreamer('R13 Regular', 'active'); ids.regular = regular.d;
  for (const d of ['2026-07-01', '2026-07-31', '2026-08-30', '2026-09-29', '2026-11-03']) oneOnOne(regular.d, ana, d);
  const steady = dreamer('R13 Steady', 'active');
  for (const d of ['2026-08-01', '2026-09-01', '2026-10-01', '2026-11-01', '2026-12-01']) oneOnOne(steady.d, ana, d);
  const paused = dreamer('R13 Paused', 'paused'); ids.paused = paused.d;
  for (const d of ['2026-06-01', '2026-07-01', '2026-08-01', '2026-10-06']) oneOnOne(paused.d, ana, d);
  journal(paused.d, paused.u, 'R13 a reflection while paused', at('2026-10-20'));

  ids.kpi = Number(db.prepare(`INSERT INTO kpis (user_id, role, name, description, unit, direction, target, cadence, created_by, created_at, updated_at) VALUES (?, 'coach', 'R13 reviews held', 'Dream Team KPI reviews held with coaches this quarter', 'reviews', 'up', 3, 'quarterly', ?, ?, ?)`).run(ana, ana, at('2026-09-01'), at('2026-09-01')).lastInsertRowid);
  for (const [day, v] of [['2026-09-13', 0], ['2026-11-12', 1]] as const) db.prepare(`INSERT INTO kpi_entries (kpi_id, value, note, occurred_at, source, created_by, created_at) VALUES (?, ?, '', ?, 'self', ?, ?)`).run(ids.kpi, v, at(day), ana, at(day));
  db.prepare(`INSERT INTO kpi_reviews (subject_user_id, director_user_id, status, notes, private_notes, commitments, started_at, completed_at) VALUES (?, ?, 'completed', '', 'R13-PRIVATE-REVIEW-NOTE', '[]', ?, ?)`).run(ana, dana, at('2026-11-11', '09:00:00'), at('2026-11-11', '10:00:00'));
  db.prepare(`INSERT INTO kpi_reviews (subject_user_id, director_user_id, status, notes, private_notes, commitments, started_at, completed_at) VALUES (?, ?, 'live', '', '', '[]', ?, NULL)`).run(ben, dana, at('2026-12-01', '09:00:00'));

  const p = Number(db.prepare(`INSERT INTO projects (name, description, color, is_demo, created_by, created_at) VALUES ('R13 board', '', 'teal', 0, ?, ?)`).run(dana, at('2026-12-03')).lastInsertRowid);
  ids.project = p;
  const todo = Number(db.prepare(`INSERT INTO project_columns (project_id, name, position, is_done) VALUES (?, 'To do', 0, 0)`).run(p).lastInsertRowid);
  const done = Number(db.prepare(`INSERT INTO project_columns (project_id, name, position, is_done) VALUES (?, 'Done', 1, 1)`).run(p).lastInsertRowid);
  const task = (col: number, title: string, who: number | null, pos: number) => Number(db.prepare(`INSERT INTO tasks (project_id, column_id, title, assignee_id, due_on, due_kind, priority, labels, checklist, position, created_by, created_at, updated_at, completed_at) VALUES (?, ?, ?, ?, NULL, 'target', 'normal', '[]', '[]', ?, ?, ?, ?, ?)`).run(p, col, title, who, pos, dana, at('2026-12-03'), at('2026-12-03'), col === done ? at('2026-12-03') : null).lastInsertRowid);
  task(done, 'Done one', ana, 0);
  const open1 = task(todo, 'Open one', ana, 0);
  task(todo, 'Open two', null, 1);
  db.prepare(`INSERT INTO team_priorities (user_id, task_id, rank, updated_at) VALUES (?, ?, 1, ?)`).run(ana, open1, at('2026-12-03'));

  db.prepare(`INSERT INTO dreams (dreamer_id, title, description, status, is_focus, is_private, sort_order, life_area, created_at, updated_at) VALUES (?, 'Get the team lead job', '', 'active', 0, 0, 0, 'work', ?, ?)`).run(f.d[0], at('2026-02-01'), at('2026-02-01'));
});
after(() => db.close());

test('coach_activity: a period starting the day after the last one-on-one also gives the counts from that day (r13q01)', () => {
  // 5 Sep to 4 Dec (91 days): Ben ran Vee 5 Sep and Wilhelmina 10 Oct = 2. The last before it is Wilhelmina with Ben on
  // 4 Sep, the day before: from 4 Sep, Ben 3, Ana 0, 3 in all over 92 days.
  const out = run(ctx, 'coach_activity', { from: '2026-09-05', to: '2026-12-04' });
  const r = m(out);
  assert.equal(r.period.days, 91);
  const { justBeforeTheWindowMeans, ...lastBefore } = r.lastOneOnOneBeforePeriod;
  assert.deepEqual(lastBefore, { on: '2026-09-04', daysAgo: 91, dreamer: 'Wilhelmina Deltoro', ranBy: 'Ben Diaz', justBeforeTheWindow: true });
  assert.match(justBeforeTheWindowMeans, /^It was on 4 Sep 2026, the day before this period started \(91 days ago\)\./);
  const ben = r.coaches.find((c: any) => c.name === 'Ben Diaz');
  assert.equal(ben.oneOnOnesRun, 2);
  const from4 = r.countedFromTheDayBefore;
  assert.deepEqual([from4.from, from4.to, from4.days], ['2026-09-04', '2026-12-04', 92]);
  assert.equal(from4.byCoach.find((x: any) => x.coach === 'Ben Diaz').oneOnOnesRun, 3);
  // Ana in the period: R13 Regular 29 Sep and 3 Nov, R13 Steady 1 Oct, 1 Nov and 1 Dec, R13 Paused 6 Oct = 6; none on 4 Sep.
  assert.equal(r.coaches.find((c: any) => c.name === 'Ana Cruz').oneOnOnesRun, 6);
  assert.equal(from4.byCoach.find((x: any) => x.coach === 'Ana Cruz').oneOnOnesRun, 6);
  assert.deepEqual([r.teamTotalsForThePeriod.oneOnOnesRun, from4.oneOnOnesRunInAll], [8, 9]);
  // (Round 21) No "right on the line" in the caveat: it says the day before, and the counts from that day.
  const caveat = out.display!.caveats.find((c) => c.startsWith('This period starts on'))!;
  assert.match(caveat, /^This period starts on 5 Sep 2026\. The most recent one-on-one before it, Wilhelmina Deltoro with Ben Diaz on 4 Sep 2026, was the day before it started, so it is not counted here\. Counted from 4 Sep 2026 instead, the one-on-ones run would be: .*Ana Cruz 6, Ben Diaz 3.*\(9 in all\)\.$/);
  assert.ok(!out.display!.caveats.some((c) => /Right on the line/.test(c)));
  assert.doesNotMatch(caveat, /days ago/);
  // No line, no second count: from 4 Sep the last one before is not the day before.
  assert.equal(m(run(ctx, 'coach_activity', { from: '2026-09-04', to: '2026-12-04' })).countedFromTheDayBefore, undefined);
  // The paused dreamer over the line carries their own activity since (the 20 Oct reflection after the 6 Oct one-on-one).
  const ana = m(run(ctx, 'coach_activity', { coach_id: f.coach1 })).coaches[0];
  const p = ana.notActiveAndOverTheLine.find((x: any) => x.name === 'R13 Paused');
  assert.deepEqual([p.lastOneOnOneOn, p.daysSince, p.ownActivityInTheAppSince.on], ['2026-10-06', 59, '2026-10-20']);
  plainForPerson(out);
});

test('person_overview: CARE ratings split by source, too little history for a usual gap, how a measure moved (r13q02, r13q03, r13q22)', () => {
  const zed = run(ctx, 'person_overview', { dreamer_id: f.d[0] });
  const r = m(zed);
  // 11 area ratings: 4 from the 5 Mar check-in, 3 (20 Mar) + 4 (5 May) from one-on-ones. CARE averages 6 (check-in), 8 (one-on-one).
  assert.deepEqual(r.careCounts.areaRatingsBySource, { fromOneOnOnes: 7, fromSelfCheckIns: 4, total: 11, words: r.careCounts.areaRatingsBySource.words });
  assert.match(r.careCounts.areaRatingsBySource.words, /^11 area ratings in all: 7 recorded in one-on-ones and 4 from their own self check-ins\..*never give the total and then the self check-in part as if it were extra/);
  assert.deepEqual(r.careCounts.careAveragesFrom, { oneOnOnes: 1, selfCheckIns: 1 });
  // CARE average 6 (5 Mar) then 8 (5 May): up, never below 6.
  assert.equal(r.measures.find((x: any) => x.measure === 'care_average').pathShape, 'up from 6 to 8; never below its first value (6)');
  // One self check-in, and it rated something.
  assert.deepEqual([r.selfCheckIns.count, r.selfCheckIns.withAnyRating, r.selfCheckIns.withNoRating], [1, 1, 0]);
  // Zed: 20 Mar and 5 May, one earlier gap of 46 days, 213 days since: too little history for a usual gap.
  assert.match(r.oneOnOneGaps.tooLittleHistory, /^Only 1 earlier gap: too little history for a usual gap/);
  assert.equal(row(zed, 'Gaps between one-on-ones'), '213 days since the last one (5 May 2026); only 1 earlier gap (46 days, 20 Mar 2026 to 5 May 2026): too little history for a usual gap');
  // R13 Regular: four gaps (30, 30, 30, 35), a usual gap of 30, 31 days since 3 Nov.
  const reg = m(run(ctx, 'person_overview', { dreamer_id: ids.regular })).oneOnOneGaps;
  assert.deepEqual([reg.earlierGaps, reg.medianGap, reg.tooLittleHistory, reg.currentGap.daysSoFar], [4, 30, undefined, 31]);
  assert.match(SYSTEM_PROMPT, /A person with tooLittleHistory \(fewer than three earlier gaps\) has no usual gap/);
  assert.match(SYSTEM_PROMPT, /Never say a measure "dipped" or "rose in between" unless pathShape says so/);
  assert.match(SYSTEM_PROMPT, /the area ratings as one total split by source/);
  plainForPerson(zed);
});

test('pathShapeOf: a dip is said only when a value in between went below both ends (r13q22)', () => {
  // Theo's Relationships: 4, 5, 4, 5, 5, 4, 4: never below 4, so no dip.
  assert.equal(pathShapeOf([4, 5, 4, 5, 5, 4, 4]), 'back at its first value (4) after rising to 5 in between; never below its first value (4)');
  // His CARE average: 5.75 ... 4.75 ... 5.75: a dip, never above where it started.
  assert.equal(pathShapeOf([5.75, 5.75, 4.75, 4.75, 5.25, 5.5, 5.75]), 'back at its first value (5.75) after dipping to 4.75 in between; never above its first value (5.75)');
  assert.equal(pathShapeOf([6, 4, 9, 7]), 'up from 6 to 7, rising to 9 and dipping to 4 in between');
  assert.equal(pathShapeOf([8, 6]), 'down from 8 to 6; never above its first value (8)');
  assert.equal(pathShapeOf([3, 3]), 'the same at every value (3): no rise or dip');
  assert.equal(pathShapeOf([5]), 'one value (5)');
});

test('one_on_one_gaps: everyone in one look-up, past their own usual gap, paused people and their activity since (r13q03, r13q24)', () => {
  const out = run(ctx, 'one_on_one_gaps', {});
  const r = m(out);
  const by = (name: string) => r.people.find((x: any) => x.name === name);
  // R13 Paused: gaps 30, 31, 66 (median 31); 59 days since 6 Oct: 28 past. R13 Regular: median 30, 31 days since 3 Nov:
  // 1 past. R13 Steady: gaps 31, 30, 31, 30 (median 30.5); 3 days since 1 Dec: −27.5.
  assert.deepEqual(r.people.slice(0, 3).map((x: any) => [x.name, x.daysPastTheirMedianGap]), [['R13 Paused', 28], ['R13 Regular', 1], ['R13 Steady', -27.5]]);
  assert.deepEqual([by('R13 Paused').status, by('R13 Paused').medianEarlierGap, by('R13 Paused').longestEarlierGap, by('R13 Paused').ownActivityInTheAppSince.on], ['paused', 31, { days: 66, between: [{ from: '2026-08-01', to: '2026-10-06' }] }, '2026-10-20']);
  // Too little history: Wilhelmina (4 Sep, 10 Oct: one gap of 36 days; 55 days since), Vee (one one-on-one, 90 days since).
  assert.deepEqual([by('Wilhelmina Deltoro').tooLittleHistory, by('Wilhelmina Deltoro').earlierGaps, by('Wilhelmina Deltoro').daysSinceLastOneOnOne, by('Wilhelmina Deltoro').daysPastTheirMedianGap], [true, 1, 55, undefined]);
  assert.deepEqual([by('Vee Epsilonas').tooLittleHistory, by('Vee Epsilonas').daysSinceLastOneOnOne], [true, 90]);
  // Vee wrote after her 5 Sep one-on-one: the latest of her own entries is 9 Sep.
  assert.equal(by('Vee Epsilonas').ownActivityInTheAppSince.on, '2026-09-09');
  // Xan has no one-on-one: last in the list, said in a caveat.
  assert.equal(r.people.at(-1).name, 'Xan Gammage');
  assert.ok(out.display!.caveats.includes('No one-on-one yet: Xan Gammage (joined 5 Jan 2026).'));
  assert.deepEqual(r.furthestPastTheirMedian.map((x: any) => x.name), ['R13 Paused', 'R13 Regular']);
  assert.deepEqual(out.display!.table.rows[0], ['R13 Paused', 'paused', 'Ana Cruz', '6 Oct 2026', 59, 31, '66 days (1 Aug 2026 to 6 Oct 2026)', 28, 'reflection 20 Oct 2026']);
  // One coach's caseload.
  assert.deepEqual(m(run(ctx, 'one_on_one_gaps', { coach_id: f.coach2 })).people.map((x: any) => x.name).sort(), ['Vee Epsilonas', 'Wilhelmina Deltoro']);
  assert.match(SYSTEM_PROMPT, /one_on_one_gaps gives all of this for everyone, paused people included, in one look-up: use it, not coach_activity/);
  assert.match(SYSTEM_PROMPT, /Do not bring up one missed group session unprompted/);
  plainForPerson(out);
});

test('kpi_values: what the KPI counts, the earlier values at target outside a run, and how many more this quarter (r13q06, r13q08, r13q21)', () => {
  const out = run(ctx, 'kpi_values', { kpi_id: ids.kpi });
  const r = m(out);
  assert.deepEqual(r.kpi.whatItCounts, { text: 'Dream Team KPI reviews held with coaches this quarter' });
  assert.match(r.whatItCountsMeans, /work out the app’s own figure for the same period/);
  assert.match(out.display!.method.data, /What it counts, as its owner describes it: Dream Team KPI reviews held with coaches this quarter/);
  // This quarter (1 Oct to 31 Dec): 1 logged on 12 Nov against a target of 3: 2 more by 31 Dec.
  // Round 27 (r27q03): it also says what it counts from (the self-logged 1 of 12 Nov), so more may have happened since.
  assert.deepEqual(r.currentPeriod.toReachTheTargetThisPeriod, { more: 2, by: '2026-12-31', countsFrom: { value: 1, loggedOn: '2026-11-12' }, words: r.currentPeriod.toReachTheTargetThisPeriod.words });
  assert.match(r.currentPeriod.toReachTheTargetThisPeriod.words, /in the same sentence that it counts from the self-logged figure of 1 logged on 12 Nov 2026, so more may already have happened and not been logged yet \(“2 more by 31 Dec would reach the target, counting from the self-logged 1 logged on 12 Nov; more may already have happened and not been logged yet”\)/);
  assert.match(r.currentPeriod.toReachTheTargetThisPeriod.words, /is 2 short of the target of 3: for “how many more”, say 2 more by 31 Dec 2026/);
  // The run rule, on its own: 85 (1 Oct), 90 (28 Oct, met), 86 (4 Nov, missed), 92 recorded in a review (11 Nov).
  const met = (v: number) => v >= 90;
  const e = (day: string, value: number, fromReview = false) => ({ value, at: at(day), fromReview });
  const run4 = a.targetRun([e('2026-10-01', 85), e('2026-10-28', 90), e('2026-11-04', 86), e('2026-11-11', 92, true)], met, at('2026-11-11'))!;
  assert.deepEqual([run4.values, run4.ownValuesOnly.values, run4.brokenBy, run4.ownValuesBeforeThisRunThatMetTheTarget], [1, 0, { on: '2026-11-04', value: 86 }, [{ on: '2026-10-28', value: 90 }]]);
  assert.match(SYSTEM_PROMPT, /Never say a value was the only one at target.*ownValuesBeforeThisRunThatMetTheTarget/);
  assert.match(SYSTEM_PROMPT, /copy the number from the result \(currentPeriod\.toReachTheTargetThisPeriod/);
  plainForPerson(out);
});

test('kpi_reviews: reviews under way now and completed this quarter (r13q06)', () => {
  const out = run(ctx, 'kpi_reviews', {});
  const r = m(out);
  assert.deepEqual(r.reviewsUnderWayNow.map((x: any) => [x.person, x.startedOn]), [['Ben Diaz', '2026-12-01']]);
  assert.deepEqual([r.completedThisQuarter.starts, r.completedThisQuarter.ends, r.completedThisQuarter.completed, r.completedThisQuarter.reviews], ['2026-10-01', '2026-12-31', 1, [{ person: 'Ana Cruz', completedOn: '2026-11-11' }]]);
  assert.ok(out.display!.caveats.includes('Under way now (started, not completed): Ben Diaz, started 1 Dec 2026.'));
  assert.ok(out.display!.caveats.includes('Completed this quarter (1 Oct 2026 to 31 Dec 2026): 1 (Ana Cruz, 11 Nov 2026).'));
  // For Ana alone nothing is under way.
  const ana = run(ctx, 'kpi_reviews', { person_id: f.coach1 });
  assert.deepEqual(m(ana).reviewsUnderWayNow, []);
  assert.ok(ana.display!.caveats.includes('No review is under way now: none has been started and left uncompleted.'));
  assert.ok(!JSON.stringify(m(out)).includes('R13-PRIVATE-REVIEW-NOTE'));
  plainForPerson(out);
});

test('projects: share of tasks done and when created; each task’s place in a top 3 (r13q10)', () => {
  const ov = run(ctx, 'projects_overview', {});
  const p = m(ov).projects.find((x: any) => x.name === 'R13 board');
  assert.deepEqual([p.createdOn, p.doneShare], ['2026-12-03', '1 of 3 tasks done (33%)']);
  assert.match(m(ov).furthestAlongMeans, /tasks done of all tasks, by count/);
  assert.deepEqual(ov.display!.table.rows.find((x) => x[0] === 'R13 board'), ['R13 board', '3 Dec 2026', 2, 1, '1 of 3 (33%)', 0, 0, 0, 0, 1]);
  const tasks = run(ctx, 'project_tasks', { project_id: ids.project });
  assert.deepEqual(tasks.display!.table.rows.map((x) => [x[0], x[7]]), [['Open one', 'Ana Cruz #1'], ['Open two', 'No one’s']]);
  assert.ok(tasks.display!.method.notes.some((n) => n.startsWith('“In a top 3”: checked against each person’s own top 3 on the Priorities page')));
  assert.match(SYSTEM_PROMPT, /Never call passed targets "overdue" or "late", not even in a heading/);
  plainForPerson(ov); plainForPerson(tasks);
});

test('person_shared_notes: since the last one-on-one is to the minute, so an entry earlier that day is not "since" (r13q20)', () => {
  // Vee's last one-on-one: 5 Sep 15:00. Written 5 Sep 10:00 (before), 5 Sep 18:00 and 9 Sep (after).
  const since = m(run(ctx, 'person_shared_notes', { dreamer_id: f.d[4], since_last_one_on_one: true }));
  assert.deepEqual(since.writing.map((w: any) => w.text), ['R13 a few days later', 'R13 written after the one-on-one']);
  assert.deepEqual([since.lastOneOnOne.on, since.lastOneOnOne.coach, since.lastOneOnOne.entriesAfterIt, since.lastOneOnOne.onlyAfterIt], ['2026-09-05', 'Ben Diaz', 2, true]);
  // By the day: all three, each marked against the one-on-one, the earlier one listed as written before it.
  const byDay = m(run(ctx, 'person_shared_notes', { dreamer_id: f.d[4], from: '2026-09-05' }));
  assert.deepEqual(byDay.writing.map((w: any) => [w.text, w.relativeToLastOneOnOne]), [
    ['R13 a few days later', 'after the last one-on-one'],
    ['R13 written after the one-on-one', 'written after the last one-on-one, the same day'],
    ['R13 written before the one-on-one', 'written earlier that day, before the last one-on-one'],
  ]);
  assert.deepEqual(byDay.lastOneOnOne.writtenEarlierThatDayBeforeIt.map((w: any) => w.text), ['R13 written before the one-on-one']);
  assert.equal(byDay.lastOneOnOne.entriesAfterIt, 2);
  // Someone with no one-on-one: the option is refused with the reason.
  const xan = runTool(ctx, 'person_shared_notes', { dreamer_id: f.d[2], since_last_one_on_one: true });
  assert.equal(xan.ok, false);
  assert.match(SYSTEM_PROMPT, /person_shared_notes with since_last_one_on_one/);
});

test('count_activity: any check-in or session, the share with one and each org side by side (r13q21)', () => {
  // March: Zed (Kick-off 1 Mar, check-in 5 Mar, one-on-one 20 Mar) and Yara (Kick-off 1 Mar, one-on-one 21 Mar).
  // Xan, Wilhelmina, Vee: none. The three R13 dreamers joined 1 Jun, after March: not counted.
  const out = run(ctx, 'count_activity', { kind: 'any_check_in_or_session', from: '2026-03-01', to: '2026-03-31' });
  const r = m(out);
  assert.deepEqual([r.total, r.peopleWithAtLeastOne, r.shareWithAtLeastOne.of, r.shareWithAtLeastOne.percent], [5, 2, 5, 40]);
  assert.deepEqual(r.byPerson.map((x: any) => [x.name, x.count, x.what]), [['Zed Alphason', 3, ['group session', 'self check-in', 'one-on-one']], ['Yara Betancourt', 2, ['group session', 'one-on-one']]]);
  assert.deepEqual(r.byOrg.map((o: any) => [o.org, o.withAtLeastOne, o.people, o.percent, o.withNone]), [['Northside Fixture', 2, 4, 50, ['Xan Gammage', 'Wilhelmina Deltoro']], ['Southside Fixture', 0, 1, 0, ['Vee Epsilonas']]]);
  assert.ok(out.display!.method.notes.includes('2 of 5 people had at least one (40%).'));
  assert.ok(out.display!.method.notes.includes('By org: Northside Fixture 2 of 4 (none: Xan Gammage, Wilhelmina Deltoro); Southside Fixture 0 of 1 (none: Vee Epsilonas).'));
  // One person who joined after the period: nobody was in the programme, and no "small group of 1" beside it.
  const one = run(ctx, 'count_activity', { kind: 'any_check_in_or_session', cohort: { dreamer_id: ids.regular }, from: '2026-03-01', to: '2026-03-31' });
  assert.ok(one.display!.caveats.includes('Nobody in this group was in the programme during this period (everyone joined after it).'));
  assert.ok(!one.display!.caveats.some((c) => c.startsWith('Small group')));
  assert.match(SYSTEM_PROMPT, /count_activity with any_check_in_or_session gives shareWithAtLeastOne and byOrg/);
  plainForPerson(out);
});

test('dream_timelines and shared_writing: the life area of each dream, and what each searched word matched (r13q23)', () => {
  const out = run(ctx, 'dream_timelines', {});
  assert.equal(out.display!.table.columns.at(-1), 'Life area');
  assert.deepEqual(out.display!.table.rows.find((x) => x[1] === 'Get the team lead job')!.at(-1), 'Work & career');
  const work = m(out).dreamsByLifeArea.find((x: any) => x.lifeArea === 'Work & career');
  assert.deepEqual(work, { lifeArea: 'Work & career', dreams: 1, list: ['Zed Alphason: Get the team lead job (active)'] });
  // The bakery reflection matches "bakery", nothing matches "promotion".
  const sw = m(run(ctx, 'shared_writing', { search: ['promotion', 'bakery'], written_by: 'anyone' }));
  assert.deepEqual(sw.entriesMatchingEachWord, [{ word: 'promotion', entries: 0 }, { word: 'bakery', entries: 1 }]);
  assert.match(SYSTEM_PROMPT, /When you report a word search, name every word you searched for/);
  for (const s of PRIVATE_TEXT) assert.ok(!JSON.stringify(m(out)).includes(s), s);
});

test('the prompt carries the round 13 rules (r13q01, r13q05, r13q06)', () => {
  for (const rule of [
    '"the last N months" runs from the same day of the month N months back to today (on 4 Dec, "the last three months" is 4 Sep to 4 Dec)',
    'A time phrase that opens the question ("Since October started, ...") usually covers every part',
    'give that part under both readings in one sentence',
    'that your answer mentions, on or off target, in the same words (do not bring in KPIs the question is not about just to say this)',
    'say whether any review is under way (reviewsUnderWayNow)',
    'use projects_overview\'s doneShare',
  ]) assert.ok(SYSTEM_PROMPT.includes(rule), `the prompt says: ${rule}`);
});
