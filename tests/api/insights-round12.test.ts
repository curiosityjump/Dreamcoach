/**
 * "Ask the data", evaluation round 12. Every expected figure below is worked out by hand from tests/api/insights-fixture.ts
 * plus the additions in `before`. The clock is fixed at Friday 4 Dec 2026 12:00 UTC (the Director's own day, offset 0).
 *  - person_overview: a self check-in that rated no CARE area (dream progress only) is said, with what each check-in
 *    recorded; the gaps between one-on-ones (current against longest and median); a live group session's three states
 *    (not joined, waiting, let in); where a group stands; survey answers as own activity (r12q02, r12q03, r12q22, r12q24);
 *  - coach_activity: a survey answer after the last one-on-one is own activity too (r12q24);
 *  - the catalog: the programme with its dates and who is in it, and that no earlier cohort is recorded (r12q24);
 *  - kpi_values / kpi_reviews: the run of values at or above target, own values and with the review's value (r12q08);
 *  - compare_cohorts: two comparable rows exactly level are neither highest nor lowest (r12q17);
 *  - group_session_feedback: each person's own first-to-last rating; groups_overview: attendance per member (r12q12, r12q13);
 *  - person_measure_history: one CARE area against the other three, and the actions tagged with it (r12q18);
 *  - person_shared_notes: the person's group-session rating comments (r12q20);
 *  - measure_change rounds the mean change once (r12q12: covered in insights-round5.test.ts, r5q17);
 *  - the prompt carries the round 12 rules.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, type DB } from '../../server/db.ts';
import { resetAndSeed } from '../../server/seed.ts';
import * as a from '../../server/insights/analytics.ts';
import { runTool } from '../../server/insights/tools.ts';
import { SYSTEM_PROMPT } from '../../server/insights/ask.ts';
import { oneOnOneGapsOf } from '../../server/insights/teamData.ts';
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
 * Added to the base fixture (Dana Fixture is the Director; Ana Cruz coaches Zed, Yara, Xan; Ben Diaz coaches
 * Wilhelmina, Vee; the Accelerator "Dream Accelerator: Fixture cohort" (members Zed, Yara, Xan, Wilhelmina and Ben) had
 * Kick-off 1 Mar (Zed 6, Yara 8), Midpoint 1 Apr (nobody), Finish line 1 May (Zed 9, Yara 7, Xan 8), every rating with
 * the comment "RATING-COMMENT-SHARED").
 *  - The programme runs 1 Jan 2026 to 31 Jan 2027.
 *  - Zed: a self check-in on 5 Oct that recorded only dream progress (Run a 10k, 10%), no rating.
 *  - Wilhelmina: one-on-ones with Ben on 1 Jun, 1 Jul, 15 Sep, 15 Oct (gaps 30, 76, 30; 50 days since).
 *    Vee: 1 Sep, 1 Oct, 20 Oct (gaps 30, 19; 45 days since).
 *  - The Accelerator: "All hands" (1 Jun, ended): all five members let in, ratings Zed 8, Yara 9, Xan 9, Wilhelmina 7, Ben
 *    none, no comments. "R12 live" (started 3 Dec, live): Xan let in, Yara waiting, Zed has not joined.
 *  - Zed: a shared action tagged Contribution ("R12 Volunteer at the food bank", set 1 Nov) and a private one.
 *  - Ana's weekly KPI "R12 weekly" (target 6): 5 (Wed 7 Oct), 6 (14 Oct), 7 (21 Oct), 6 (28 Oct), then 6 recorded by
 *    Dana in a KPI review completed 4 Nov (comment: "Five weeks running at or above six"), then 7 (11 Nov).
 *  - Satisfaction for a level comparison: Ben's new dreamers R12 One (5 → 6) and R12 Two (5 → 6), and Wilhelmina 8 → 9
 *    (a value on 1 Nov): Ben +1.00 over 3 people. Ana: Zed 4 → 9 (+5), Yara 5 → 5 (0), Xan 6 → 4 (−2): +1.00 over 3.
 *    Dana's own dreamer R12 Solo: 6 → 5 (−1), one person.
 */
before(() => {
  db = openDatabase(':memory:');
  resetAndSeed(db);
  f = buildFixture(db);
  ctx = { db, viewer: viewerFor(db, f.director), now: NOW };
  const [ana, ben, dana] = [f.coach1, f.coach2, f.director];
  const zed = f.d[0]!; const zedUser = f.users[0]!;
  const program = (db.prepare('SELECT program_id FROM dreamers WHERE id = ?').get(zed) as { program_id: number }).program_id;
  db.prepare(`UPDATE programs SET starts_on = '2026-01-01', ends_on = '2027-01-31' WHERE id = ?`).run(program);

  // Zed's progress-only check-in.
  const tenK = (db.prepare(`SELECT id FROM dreams WHERE dreamer_id = ? AND title = 'Run a 10k'`).get(zed) as { id: number }).id;
  const ci = 993_000_001;
  db.prepare('INSERT INTO check_ins (id, dreamer_id, occurred_at, created_by, created_at) VALUES (?, ?, ?, ?, ?)').run(ci, zed, at('2026-10-05'), zedUser, at('2026-10-05'));
  db.prepare(`INSERT INTO dream_progress (id, dreamer_id, dream_id, value, occurred_at, source, check_in_id, recorded_by, is_private, created_at, updated_at) VALUES (?, ?, ?, 10, ?, 'self', ?, ?, 0, ?, ?)`).run(993_000_002, zed, tenK, at('2026-10-05'), ci, zedUser, at('2026-10-05'), at('2026-10-05'));

  // One-on-ones.
  const oneOnOne = (i: number, day: string) => db.prepare(`INSERT INTO coaching_sessions (dreamer_id, coach_user_id, status, occurred_at, completed_at, notes, focus, created_at, updated_at) VALUES (?, ?, 'completed', ?, ?, '', '', ?, ?)`).run(f.d[i], ben, at(day), at(day, '16:00:00'), at(day), at(day));
  for (const d of ['2026-06-01', '2026-07-01', '2026-09-15', '2026-10-15']) oneOnOne(3, d);
  for (const d of ['2026-09-01', '2026-10-01', '2026-10-20']) oneOnOne(4, d);

  // Group sessions.
  const gs = (title: string, day: string, status: string) => Number(db.prepare(`INSERT INTO group_sessions (group_id, title, status, flow, current_step, started_by, started_at, ended_at) VALUES (?, ?, ?, '[]', 0, ?, ?, ?)`).run(f.group, title, status, ana, at(day, '18:00:00'), status === 'ended' ? at(day, '19:00:00') : null).lastInsertRowid);
  const attend = (sid: number, user: number, status: string, rating: number | null) => db.prepare(`INSERT INTO group_session_attendees (session_id, user_id, status, requested_at, decided_at, rating, rating_comment, was_in) VALUES (?, ?, ?, ?, ?, ?, '', ?)`).run(sid, user, status, at('2026-06-01'), at('2026-06-01'), rating, status === 'approved' ? 1 : 0);
  ids.allHands = gs('All hands', '2026-06-01', 'ended');
  [[0, 8], [1, 9], [2, 9], [3, 7]].forEach(([i, r]) => attend(ids.allHands, f.users[i!]!, 'approved', r!));
  attend(ids.allHands, ben, 'approved', null);
  ids.live = gs('R12 live', '2026-12-03', 'live');
  attend(ids.live, f.users[2]!, 'approved', null);
  attend(ids.live, f.users[1]!, 'requested', null);

  // Actions tagged with a CARE area.
  const action = (title: string, priv: number) => db.prepare(`INSERT INTO actions (dreamer_id, title, details, status, category, is_private, created_by, created_at, updated_at) VALUES (?, ?, '', 'active', 'contribution', ?, ?, ?, ?)`).run(zed, title, priv, zedUser, at('2026-11-01'), at('2026-11-01'));
  action('R12 Volunteer at the food bank', 0); action('PRIVATE-ACTION-SECRET tagged', 1);

  // KPI and its review.
  ids.kpi = Number(db.prepare(`INSERT INTO kpis (user_id, role, name, description, unit, direction, target, cadence, created_by, created_at, updated_at) VALUES (?, 'coach', 'R12 weekly', '', '', 'up', 6, 'weekly', ?, ?, ?)`).run(ana, ana, at('2026-09-01'), at('2026-09-01')).lastInsertRowid);
  const val = (day: string, v: number, source = 'self', review: number | null = null, by = ana, time = '15:00:00') => db.prepare(`INSERT INTO kpi_entries (kpi_id, value, note, occurred_at, source, review_id, created_by, created_at) VALUES (?, ?, '', ?, ?, ?, ?, ?)`).run(ids.kpi, v, at(day, time), source, review, by, at(day, time));
  for (const [d, v] of [['2026-10-07', 5], ['2026-10-14', 6], ['2026-10-21', 7], ['2026-10-28', 6]] as const) val(d, v);
  ids.review = Number(db.prepare(`INSERT INTO kpi_reviews (subject_user_id, director_user_id, status, notes, private_notes, commitments, started_at, completed_at) VALUES (?, ?, 'completed', 'Steady at six or more a week.', 'R12-PRIVATE-REVIEW-NOTE', '[]', ?, ?)`).run(ana, dana, at('2026-11-04', '09:00:00'), at('2026-11-04', '11:00:00')).lastInsertRowid);
  db.prepare(`INSERT INTO kpi_review_items (review_id, kpi_id, comment) VALUES (?, ?, 'Five weeks running at or above six')`).run(ids.review, ids.kpi);
  val('2026-11-04', 6, 'review', ids.review, dana, '10:00:00');
  val('2026-11-11', 7);

  // Satisfaction for the level comparison.
  const newDreamer = (name: string, coach: number) => {
    const u = Number(db.prepare(`INSERT INTO users (email, password_hash, name, role, created_at, views, is_demo) VALUES (?, 'x', ?, 'dreamer', ?, '["dreamer"]', 0)`).run(`${name.toLowerCase().replace(/[^a-z0-9]+/g, '.')}@fixture.test`, name, at('2026-02-01')).lastInsertRowid);
    return Number(db.prepare(`INSERT INTO dreamers (user_id, coach_user_id, program_id, status, joined_on, about) VALUES (?, ?, ?, 'active', '2026-02-01', '')`).run(u, coach, program).lastInsertRowid);
  };
  let rid = 993_100_000;
  const sat = (dreamerId: number, day: string, value: number) => db.prepare(`INSERT INTO ratings (id, dreamer_id, category, value, occurred_at, source, session_id, check_in_id, recorded_by, is_private, created_at, updated_at) VALUES (?, ?, 'satisfaction', ?, ?, 'session', NULL, NULL, ?, 0, ?, ?)`).run(++rid, dreamerId, value, at(day), ben, at(day), at(day));
  const one = newDreamer('R12 One', ben); sat(one, '2026-03-01', 5); sat(one, '2026-06-01', 6);
  const two = newDreamer('R12 Two', ben); sat(two, '2026-03-01', 5); sat(two, '2026-06-01', 6);
  sat(f.d[3]!, '2026-11-01', 9);
  const solo = newDreamer('R12 Solo', dana); sat(solo, '2026-03-01', 6); sat(solo, '2026-06-01', 5);
});
after(() => db.close());

test('person_overview: a check-in that rated no CARE area is said, with what each check-in recorded (r12q02)', () => {
  const out = run(ctx, 'person_overview', { dreamer_id: f.d[0] });
  const r = m(out);
  // Zed's shared check-ins: 5 Mar (four CARE ratings and a reflection) and 5 Oct (dream progress only). None since 5 Nov.
  assert.deepEqual([r.selfCheckIns.count, r.selfCheckIns.inTheLast30Days, r.selfCheckIns.latest.on, r.selfCheckIns.latest.careAreasRated], [2, 0, '2026-10-05', 0]);
  assert.equal(r.selfCheckIns.latestRecorded, 'no ratings; dream progress (Run a 10k 10%)');
  assert.deepEqual(r.selfCheckIns.ratedNoCareArea, [{ on: '2026-10-05', recorded: 'no ratings; dream progress (Run a 10k 10%)' }]);
  assert.deepEqual(r.careCounts.checkInsWithNoCareRating, [{ on: '2026-10-05', recorded: 'no ratings; dream progress (Run a 10k 10%)' }]);
  assert.match(r.careCounts.words, /checkInsWithNoCareRating rated none of the four areas, so they add no CARE reading of any kind/);
  // What the latest check-in recorded, for the model: no rating, the 10k dream at 10%, no reflection.
  assert.deepEqual(r.selfCheckIns.latest, { on: '2026-10-05', careAreasRated: 0, ratings: [], dreamProgress: [{ dream: { text: 'Run a 10k' }, value: 10 }], wroteAReflection: false });
  assert.equal(row(out, 'Self check-ins'), '2 shared, 0 in the last 30 days; latest 5 Oct 2026 (no ratings; dream progress (Run a 10k 10%)); rated no CARE area: 5 Oct 2026');
  // Own activity: the check-in of 5 Oct, and the last named survey answered (Fixture: after, 11 May).
  assert.deepEqual(r.ownActivityInTheApp.lastSurveyAnswered, { title: 'Fixture: after', on: '2026-05-11' });
  // Round 29 (r29q22): the last action they added themselves is their own activity too.
  assert.equal(row(out, 'Own activity in the app'), 'check-in on 5 Oct 2026; last survey answered: Fixture: after (11 May 2026); last intention item they added: R12 Volunteer at the food bank (1 Nov 2026)');
  plainForPerson(out);
});

test('person_overview: gaps between one-on-ones, the current gap against the longest and median earlier gap (r12q03)', () => {
  // Wilhelmina: 1 Jun, 1 Jul, 15 Sep, 15 Oct: gaps 30, 76 (1 Jul to 15 Sep), 30; median 30; 50 days since 15 Oct, which
  // is shorter than the 76-day gap, so not her longest.
  const w = run(ctx, 'person_overview', { dreamer_id: f.d[3] });
  const g = m(w).oneOnOneGaps;
  assert.deepEqual([g.earlierGaps, g.medianGap, g.shortestGap, g.longestGap], [3, 30, 30, { days: 76, between: [{ from: '2026-07-01', to: '2026-09-15' }] }]);
  assert.deepEqual(g.currentGap, { since: '2026-10-15', daysSoFar: 50, comparedWithEarlierGaps: 'shorter than 1 earlier gap (not their longest)', earlierGapsLongerThanThis: [{ from: '2026-07-01', to: '2026-09-15', days: 76 }] });
  assert.equal(row(w, 'Gaps between one-on-ones'), '50 days since the last one (15 Oct 2026), shorter than 1 earlier gap (not their longest); longest earlier gap 76 days (1 Jul 2026 to 15 Sep 2026); median gap 30 days; earlier gaps 30 to 76 days (3 gaps)');
  // Vee: 1 Sep, 1 Oct, 20 Oct: gaps 30 and 19 (median 24.5); 45 days since 20 Oct, longer than every earlier gap.
  const v = run(ctx, 'person_overview', { dreamer_id: f.d[4] });
  assert.deepEqual([m(v).oneOnOneGaps.medianGap, m(v).oneOnOneGaps.currentGap.comparedWithEarlierGaps, m(v).oneOnOneGaps.currentGap.earlierGapsLongerThanThis], [24.5, 'longer than every earlier gap', undefined]);
  // Round 13: two earlier gaps are too little history for a usual gap, so the row does not offer a median as "usual".
  assert.match(m(v).oneOnOneGaps.tooLittleHistory, /^Only 2 earlier gaps: too little history for a usual gap/);
  assert.equal(row(v, 'Gaps between one-on-ones'), '45 days since the last one (20 Oct 2026); only 2 earlier gaps (30 days, 1 Sep 2026 to 1 Oct 2026; 19 days, 1 Oct 2026 to 20 Oct 2026): too little history for a usual gap');
  assert.equal(m(w).oneOnOneGaps.tooLittleHistory, undefined);
  // Yara has one one-on-one (21 Mar): no earlier gap to compare with, and no row.
  const y = run(ctx, 'person_overview', { dreamer_id: f.d[1] });
  assert.deepEqual(m(y).oneOnOneGaps.currentGap, { since: '2026-03-21', daysSoFar: 258 });
  assert.equal(m(y).oneOnOneGaps.earlierGaps, 0);
  assert.equal(row(y, 'Gaps between one-on-ones'), undefined);
  // The same rule on its own: equal to the longest earlier gap.
  assert.equal(oneOnOneGapsOf(['2026-01-01', '2026-01-11', '2026-01-15'], '2026-01-25')!.currentGap.comparedWithEarlierGaps, 'as long as the longest earlier gap');
  assert.equal(oneOnOneGapsOf([], '2026-01-25'), null);
  assert.match(SYSTEM_PROMPT, /use person_overview's oneOnOneGaps.*say plainly when the current gap is not their longest.*Never describe someone's one-on-ones as "regular"/);
  plainForPerson(w);
});

test('person_overview: a live group session in three states, and where the group stands (r12q22, r12q02)', () => {
  const state = (i: number) => m(run(ctx, 'person_overview', { dreamer_id: f.d[i] })).groups[0].sessionLiveNow;
  assert.deepEqual(state(0), [{ session: 'R12 live', startedOn: '2026-12-03', them: 'has not joined it yet (has not asked to join, so not waiting)' }]);
  assert.equal(state(1)[0].them, 'waiting to be let in');
  assert.equal(state(2)[0].them, 'let in');
  const out = run(ctx, 'person_overview', { dreamer_id: f.d[0] });
  assert.deepEqual(m(out).groups[0].groupNow, { now: 'a session is in progress now', archived: false, description: { text: 'A test group' } });
  // Zed came to Kick-off, Finish line and All hands (4 recorded, ended), missed Midpoint.
  assert.equal(row(out, 'Group: Dream Accelerator: Fixture cohort'), 'Facilitated by Ana Cruz; 3 of 4 recorded sessions attended; missed Midpoint (1 Apr 2026); ratings given: Kick-off 6, Finish line 9, All hands 8 (mean 7.7 over 3 rated sessions); R12 live in progress since 3 Dec 2026: Zed Alphason has not joined it yet');
  assert.match(m(out).words, /say who facilitated it in the past tense/);
  assert.match(SYSTEM_PROMPT, /A member who "has not joined" a session in progress \(sessionLiveNow.them\) has not asked to join: never say they have not been let in/);
});

test('coach_activity and the catalog: survey answers as own activity; the programme and no earlier cohort (r12q24)', () => {
  // Ben's dreamers: Wilhelmina (last one-on-one 15 Oct, 50 days) and Vee (20 Oct, 45 days), R12 One and R12 Two (none).
  // Wilhelmina answered no survey after 15 Oct, so nothing is added for her.
  const ben = m(run(ctx, 'coach_activity', { coach_id: f.coach2 })).coaches[0];
  const w = ben.activeNotSeenInDays.people.find((p: any) => p.name === 'Wilhelmina Deltoro');
  assert.deepEqual(w, { name: 'Wilhelmina Deltoro', lastSessionOn: '2026-10-15', daysSince: 50 });
  // Ana's Zed: last one-on-one 5 May; his check-in of 5 Oct and his survey answer of 11 May are both after it.
  const ana = m(run(ctx, 'coach_activity', { coach_id: f.coach1 })).coaches[0];
  const z = ana.activeNotSeenInDays.people.find((p: any) => p.name === 'Zed Alphason');
  assert.deepEqual([z.ownActivityInTheAppSince, z.answeredASurveySince], [{ on: '2026-10-05', kind: 'check-in' }, { on: '2026-05-11', survey: 'Fixture: after' }]);
  // The programme: 1 Jan 2026 to 31 Jan 2027, 58 days after 4 Dec; 8 dreamers (5 + R12 One, Two, Solo), all active.
  const cat = a.catalog(ctx);
  assert.deepEqual(cat.programmes, [{ name: 'Dream Program', startsOn: '2026-01-01', endsOn: '2027-01-31', daysUntilEnd: 58, dreamers: 8, byStatus: { active: 8 }, joinedFrom: '2026-01-05', joinedTo: '2026-02-01' }]);
  // Round 15 (r15q23): group cohorts are groups within the programme, not earlier intakes.
  assert.match(cat.programmesMean, /No earlier intake of a programme is recorded, so drop-out or retention cannot be compared with a past intake/);
  assert.match(SYSTEM_PROMPT, /Never say the data "has no record" of something.*check the catalog first/);
  assert.match(SYSTEM_PROMPT, /Drop-out, "at risk".*do not order people by risk.*survey answers/);
});

test('kpi_values and kpi_reviews: the run at or above target, own values and with the review value (r12q08)', () => {
  // Up to the review (4 Nov): 6 (review), 6, 7, 6 back to 14 Oct; 5 on 7 Oct broke it. Own values only: 3.
  const upToReview = { endingAt: '2026-11-04', values: 4, from: '2026-10-14', to: '2026-11-04', valuesRecordedInAKpiReview: 1, ownValuesOnly: { values: 3, from: '2026-10-14', to: '2026-10-28' }, brokenBy: { on: '2026-10-07', value: 5 }, ownValuesBeforeThisRunThatMetTheTarget: 'none' };
  const rv = m(run(ctx, 'kpi_reviews', { review_id: ids.review })).reviews[0];
  assert.deepEqual(rv.kpis[0].runAtOrBeyondTargetUpToTheReview, upToReview);
  assert.match(rv.runAtOrBeyondTargetMeans, /say whether it was right, then give the actual run/);
  // Up to the latest value (11 Nov): 7, 6 (review), 6, 7, 6: five values, four of them the owner's own.
  const out = run(ctx, 'kpi_values', { kpi_id: ids.kpi });
  const r = m(out).runAtOrBeyondTarget;
  assert.deepEqual(r.upToTheLatestValue, { endingAt: '2026-11-11', values: 5, from: '2026-10-14', to: '2026-11-11', valuesRecordedInAKpiReview: 1, ownValuesOnly: { values: 4, from: '2026-10-14', to: '2026-11-11' }, brokenBy: { on: '2026-10-07', value: 5 }, ownValuesBeforeThisRunThatMetTheTarget: 'none' });
  assert.deepEqual(r.upToEachCompletedReview, [{ reviewId: ids.review, reviewCompletedOn: '2026-11-04', ...upToReview }]);
  // Round 28 (r28q05): the review's value counts like any other; the run up to a review is shown only for a look-up
  // about that review (since_review_id).
  assert.ok(out.display!.method.notes.includes('In a row at or above the target up to the latest value: 5 values in a row at or above the target, 14 Oct 2026 to 11 Nov 2026 (this includes the value recorded in a KPI review, which counts like any other); before that, 5 on 7 Oct 2026 missed it.'));
  assert.ok(!out.display!.method.notes.some((x) => x.includes('up to the KPI review of')));
  const aboutReview = run(ctx, 'kpi_values', { kpi_id: ids.kpi, since_review_id: ids.review });
  assert.ok(aboutReview.display!.method.notes.includes('In a row at or above the target up to the KPI review of 4 Nov 2026: 4 values in a row at or above the target, 14 Oct 2026 to 4 Nov 2026 (this includes the value recorded in a KPI review, which counts like any other); before that, 5 on 7 Oct 2026 missed it.'));
  // A run that has just been broken; the first value missing; a lower-is-better target.
  const met = (v: number) => v >= 6;
  const e = (day: string, value: number, fromReview = false) => ({ value, at: at(day), fromReview });
  assert.deepEqual(a.targetRun([e('2026-01-01', 7), e('2026-01-08', 4)], met, at('2026-02-01')), { endingAt: '2026-01-08', values: 0, valuesRecordedInAKpiReview: 0, ownValuesOnly: { values: 0 }, brokenBy: { on: '2026-01-08', value: 4 }, ownValuesBeforeThisRunThatMetTheTarget: [{ on: '2026-01-01', value: 7 }] });
  assert.deepEqual(a.targetRun([e('2026-01-01', 7), e('2026-01-08', 8)], met, at('2026-02-01'))!.brokenBy, 'no earlier value: the run starts with the first value logged');
  // A review value that missed is skipped when only the owner's own values count.
  assert.deepEqual(a.targetRun([e('2026-01-01', 7), e('2026-01-08', 5, true), e('2026-01-15', 6)], met, at('2026-02-01'))!.ownValuesOnly, { values: 2, from: '2026-01-01', to: '2026-01-15' });
  // Round 27 (r27q04): the run shown to a person, and the words to the model, give no second run that leaves the
  // review's value out: a value recorded in a KPI review is a valid value for its week.
  assert.ok(!out.display!.method.notes.some((n: string) => /counting the owner’s own values only/.test(n)));
  assert.match(r.words, /a value recorded in a KPI review is a valid value for its week or month, so give the run as values/);
  assert.match(r.words, /never give a second, shorter run that leaves the review’s value out/);
  assert.equal(JSON.stringify(m(run(ctx, 'kpi_reviews', { review_id: ids.review }))).includes('R12-PRIVATE-REVIEW-NOTE'), false);
  assert.match(SYSTEM_PROMPT, /a written claim about a run.*how many of the owner's own logged values in a row.*Do not apply that verdict to other text/);
  plainForPerson(out);
});

test('compare_cohorts: two comparable rows exactly level are neither the highest nor the lowest (r12q17)', () => {
  // Satisfaction, first to latest, by coach: Ana +1.00 (3), Ben +1.00 (3), Dana −1.00 (1, the Director's own dreamer).
  const out = run(ctx, 'compare_cohorts', { measure: 'satisfaction', by: 'coach', mode: 'change_first_to_last' });
  const r = m(out);
  const low = r.lowestIsASmallGroup;
  assert.equal(low.name, 'Dana Fixture');
  // Round 15 (r15q16): rows of 3 people are still small, so they are "the rows of 3 or more people", never "large enough".
  const among = low.amongTheRowsOfThreeOrMorePeopleAllStillSmall;
  assert.deepEqual([among.exactlyLevelWith.length, among.aboutTheSameAs], [1, undefined]);
  assert.deepEqual([among.name, among.exactlyLevelWith[0].name].sort(), ['Ana Cruz', 'Ben Diaz']);
  assert.deepEqual(low.everyComparedRowIsStillSmall, { smallMeansUpTo: 5, rows: [{ name: 'Ana Cruz', people: 3 }, { name: 'Ben Diaz', people: 3 }] });
  assert.match(r.lowestIsASmallGroup.words, /Never call them “big enough to compare”/);
  const words = out.display!.caveats.join(' ');
  assert.match(words, /Among the rows with 3 or more people \(every row is small, 5 or fewer people each: Dana Fixture 1, Ana Cruz 3, Ben Diaz 3\), (Ana Cruz|Ben Diaz) \(3 people\) and (Ana Cruz|Ben Diaz) \(3 people\) are exactly level \(\+1\.0+ each\), so none of them is the lowest\./);
  assert.doesNotMatch(words, /large enough to compare/);
  assert.doesNotMatch(words, /the lowest is (Ana Cruz|Ben Diaz)/);
  plainForPerson(out);
});

test('group_session_feedback: each person’s own first-to-last rating; groups_overview: attendance per member (r12q12, r12q13)', () => {
  // Ended sessions: Kick-off (Zed 6, Yara 8), Midpoint (none), Finish line (Zed 9, Yara 7, Xan 8), All hands (Zed 8,
  // Yara 9, Xan 9, Wilhelmina 7). Zed 6 → 8 (+2, mean 23/3 = 7.67, dipped 9 → 8); Yara 8 → 9 (+1, mean 8, dipped 8 → 7);
  // Xan 8 → 9 (+1, mean 8.5); Wilhelmina 7 once. 3 up, none the same or down, 1 rated once.
  const fb = run(ctx, 'group_session_feedback', { group_id: f.group });
  const e = m(fb).eachPersonsRatings;
  assert.deepEqual([e.wentUp, e.stayedTheSame, e.wentDown, e.ratedOnlyOnce], [3, 0, 0, 1]);
  assert.deepEqual(e.people.map((p: any) => [p.name, p.first, p.last, p.change, p.average, p.neverWentDown]), [
    ['Wilhelmina Deltoro', 7, 7, null, 7, undefined], ['Xan Gammage', 8, 9, 1, 8.5, true], ['Yara Betancourt', 8, 9, 1, 8, false], ['Zed Alphason', 6, 8, 2, 7.67, false],
  ]);
  assert.deepEqual(e.people[3].ratings.map((x: any) => [x.session, x.rating]), [['Kick-off', 6], ['Finish line', 9], ['All hands', 8]]);
  assert.ok(fb.display!.method.notes.includes('Each person’s own rating, first rated session to last: 3 went up, 0 stayed the same, 0 went down, 1 rated only once (Wilhelmina Deltoro 7, rated once; Xan Gammage 8 to 9, average 8.5; Yara Betancourt 8 to 9, average 8; Zed Alphason 6 to 8, average 7.67).'));
  // Attendance per member at the 4 ended sessions (the live one is not counted): every member was there only at All hands.
  const g = run(ctx, 'groups_overview', { group_id: f.group });
  const att = m(g).attendanceByMember;
  assert.deepEqual([att.sessionsWithEveryMemberThere, att.endedSessions], [1, 4]);
  assert.deepEqual(Object.fromEntries(att.members.map((x: any) => [x.name, `${x.attended} of ${x.of}`])), { 'Ben Diaz': '1 of 4', 'Wilhelmina Deltoro': '1 of 4', 'Xan Gammage': '2 of 4', 'Yara Betancourt': '3 of 4', 'Zed Alphason': '3 of 4' });
  assert.deepEqual(att.members.find((x: any) => x.name === 'Zed Alphason').missed, [{ session: 'Midpoint', on: '2026-04-01' }]);
  assert.match(att.words, /never “every member came to 1”/);
  assert.match(SYSTEM_PROMPT, /A group's "scores" or "ratings" over its course.*eachPersonsRatings.*never as the headline/);
  assert.match(SYSTEM_PROMPT, /Name who chose what only for a poll the question asks about/);
  plainForPerson(fb); plainForPerson(g);
});

test('person_measure_history: one CARE area against the other three, and the intention items tagged with it (r12q18)', () => {
  // Zed's occasions with all four areas: 5 Mar (C 4, A 6, R 8, E 6) and 5 May (all 8). Contribution: lowest on 5 Mar,
  // joint lowest with the other three on 5 May. The 20 Mar session rated only three areas, so it is not compared.
  const out = run(ctx, 'person_measure_history', { dreamer_id: f.d[0], measure: 'contribution' });
  const r = m(out);
  // Round 28 (r28q18): 5 May has all four level, which is neither joint lowest nor joint highest.
  assert.deepEqual([r.againstOtherAreas.occasions, r.againstOtherAreas.lowest, r.againstOtherAreas.jointLowest, r.againstOtherAreas.inBetween, r.againstOtherAreas.highest, r.againstOtherAreas.allFourLevel], [2, 1, 0, 0, 0, 1]);
  assert.deepEqual(r.againstOtherAreas.eachOccasion.map((x: any) => [x.on, x.value, x.place, x.tiedWith]), [['2026-03-05', 4, 'lowest', undefined], ['2026-05-05', 8, 'all level', ['Alignment', 'Relationships', 'Energy']]]);
  // Energy on 5 Mar (6) ties with Alignment but sits between Contribution 4 and Relationships 8.
  assert.equal(m(run(ctx, 'person_measure_history', { dreamer_id: f.d[0], measure: 'energy' })).againstOtherAreas.eachOccasion[0].place, 'in between');
  // The shared action tagged Contribution; the private one is never read.
  assert.deepEqual(r.actionsTaggedWithThisArea.actions, [{ title: { text: 'R12 Volunteer at the food bank' }, status: 'active', setOn: '2026-11-01' }]);
  assert.equal(JSON.stringify(r).includes('PRIVATE-ACTION-SECRET'), false);
  assert.equal(m(run(ctx, 'person_measure_history', { dreamer_id: f.d[0], measure: 'satisfaction' })).againstOtherAreas, undefined);
  assert.match(SYSTEM_PROMPT, /never say "always", "all along" or "throughout" from first and latest values alone/);
  plainForPerson(out);
});

test('person_shared_notes: the person’s group-session rating comments, in the window asked (r12q20)', () => {
  const out = run(ctx, 'person_shared_notes', { dreamer_id: f.d[0], from: '2026-04-01' });
  // From 1 Apr: Finish line (1 May, rated 9, "RATING-COMMENT-SHARED"); All hands has no comment; Kick-off is before.
  assert.deepEqual(m(out).groupSessionRatingComments, [{ group: 'Dream Accelerator: Fixture cohort', session: 'Finish line', on: '2026-05-01', rating: 9, text: 'RATING-COMMENT-SHARED' }]);
  assert.deepEqual(out.display!.table.rows.find((x) => String(x[0]).startsWith('Group session rating comment')), ['Group session rating comment · Dream Accelerator: Fixture cohort, Finish line', '1 May 2026', 'RATING-COMMENT-SHARED (rated 9)']);
  assert.deepEqual(m(run(ctx, 'person_shared_notes', { dreamer_id: f.d[0] })).groupSessionRatingComments.map((x: any) => x.session), ['Finish line', 'Kick-off']);
  for (const s of PRIVATE_TEXT) assert.equal(JSON.stringify(m(out)).includes(s), false, s);
  assert.match(SYSTEM_PROMPT, /include their group session rating comments.*without adding coaching advice/);
  plainForPerson(out);
});

test('the prompt carries the other round 12 rules', () => {
  assert.match(SYSTEM_PROMPT, /a headline that one "rose further" or "did better" must hold for every measure it covers/);
  assert.match(SYSTEM_PROMPT, /holds nothing on staff outside Dream Coach, so there is no comparison group; never say it holds "only the dreamers"/);
  assert.match(SYSTEM_PROMPT, /A self check-in that rated no CARE area at all.*say it recorded no CARE rating and what it did record/);
});
