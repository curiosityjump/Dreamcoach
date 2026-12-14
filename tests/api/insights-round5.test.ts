/**
 * "Ask the data", evaluation round 5: the results carry what the answers needed, so the model neither leaves people out
 * nor makes up a limitation. Every expected figure below is worked out by hand from tests/api/insights-fixture.ts plus
 * the additions in `before`. The clock is fixed at Wednesday 1 Jul 2026 20:00 UTC; the Director's own day is 1 Jul 2026.
 *  - coach_activity: paused people checked against the same line, with their day count (r5q02); dreamers of other
 *    coaches seen in group sessions, said apart from one-on-ones (r5q03);
 *  - groups_overview: a session in progress is not "held" and does not pull the attendance down (r5q12);
 *    group_session_feedback: one session or few ratings is flagged as small numbers (r5q12);
 *  - survey_response_rates: who missed how many of the surveys sent to them, and every survey an org fell short on (r5q14);
 *  - compare_cohorts: the highest figure from a row too small to compare is flagged, and a row's figure without the
 *    people who are paused (r5q16, r5q17); cohorts can leave named people out or keep active people only (r5q17);
 *  - measure_change: two decimals whenever one decimal would not add up, for each person and the average (r5q17);
 *  - person_measure_history: where each value came from, and a time for two values on one day (r5q18);
 *  - survey_person_answers: one named person's whole answers to a survey that is not anonymous (r5q20);
 *  - dream progress: one value per occasion, not one per dream entry (r5q21); person_overview: "the same at first and
 *    latest" is not "stayed" when it moved in between (r5q21);
 *  - kpi_overview: values recorded in a KPI review, and a value logged part-way through the period (r5q24);
 *  - the prompt carries the round 5 rules (r5q02, r5q03, r5q16, r5q17, r5q19, r5q20).
 */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, type DB } from '../../server/db.ts';
import { resetAndSeed } from '../../server/seed.ts';
import * as a from '../../server/insights/analytics.ts';
import { runTool } from '../../server/insights/tools.ts';
import { SYSTEM_PROMPT } from '../../server/insights/ask.ts';
import { PRIVATE_TEXT, buildFixture, viewerFor, type Fixture } from './insights-fixture.ts';

const NOW = new Date('2026-07-01T20:00:00.000Z');
let db: DB; let f: Fixture; let ctx: a.Ctx;
const extra: Record<string, number> = {};
let anonSurvey = 0; let liveSession = 0;

const run = (c: a.Ctx, name: string, input: unknown) => { const r = runTool(c, name, input); assert.ok(r.ok, JSON.stringify(r.forModel)); return r; };
const m = (r: { forModel: unknown }) => r.forModel as any;

/**
 * Added to the base fixture (Ana Cruz coaches Zed, Yara, Xan; Ben Diaz coaches Wilhelmina, Vee; Dana is the Director).
 *  - Three dreamers coached by Ben with self-rated CARE (all four areas at one moment each):
 *    Pia Quarter 5, 6, 6, 6 = 5.75 (1 Mar) → 8, 8, 8, 8 = 8.00 (1 Jun): +2.25;
 *    Quin Paused 6, 6, 6, 5 = 5.75 (1 Mar) → 7, 7, 6, 7 = 6.75 (1 Jun): +1.00; Quin is paused, last one-on-one (Ben) 20 May;
 *    Rory Whole 6, 6, 6, 6 = 6.00 (1 Mar) → 7, 7, 7, 7 = 7.00 (1 Jun): +1.00.
 *    Ben's three: start 17.5 / 3 = 5.833 (5.83), end 21.75 / 3 = 7.25, change 7.25 − 5.83 = +1.42 (two decimals: at one,
 *    5.8 → 7.3 is +1.5 but the change rounds to +1.4). Without Quin (paused): start 5.875 (5.88), end 7.50, +1.63 (the exact mean change 1.625, rounded once).
 *    Ana's dreamers has one person with CARE (Zed: 6.00 on 5 Mar, 8.00 on 5 May): +2.00, the highest, from one person.
 *  - Wilhelmina (Ben's dreamer) was let in to the group's "Finish line" (1 May, facilitated by Ana), with no rating.
 *  - A live session of the group started 1 Jul 18:00 with nobody let in.
 *  - Vee was also sent "Fixture: before" and did not answer: she missed 2 of 2; Southside fell short on both surveys.
 *  - An anonymous survey "Fixture: anonymous" (closed).
 *  - Yara has two focus dreams: a one-on-one on 5 Jun recorded 10% and 20% at one moment (one occasion: 15%), and on
 *    20 Jun she set the first to 40% herself ((40 + 20) / 2 = 30%).
 *  - Wilhelmina's satisfaction: 8 (1 Feb, recorded by Ana), then two self check-ins on 15 Jun: 6 at 09:00 and 8 at 18:00.
 *  - Ana's KPI "Fixture sessions held" (target 6): 6 recorded in a KPI review on 10 Jun 2026 (after 3, 5, 7 by Ana).
 */
before(() => {
  db = openDatabase(':memory:');
  resetAndSeed(db);
  f = buildFixture(db);
  ctx = { db, viewer: viewerFor(db, f.director), now: NOW };
  const [ana, ben] = [f.coach1, f.coach2];
  const program = (db.prepare('SELECT program_id FROM dreamers WHERE id = ?').get(f.d[0]) as { program_id: number }).program_id;
  const dreamer = (name: string, status: string) => {
    const u = Number(db.prepare(`INSERT INTO users (email, password_hash, name, role, created_at, views, is_demo) VALUES (?, 'x', ?, 'dreamer', '2026-01-01T00:00:00.000Z', '["dreamer"]', 0)`).run(`${name.split(' ')[0]!.toLowerCase()}@fixture.test`, name).lastInsertRowid);
    extra[name] = Number(db.prepare(`INSERT INTO dreamers (user_id, coach_user_id, program_id, status, joined_on, about) VALUES (?, ?, ?, ?, '2026-02-01', '')`).run(u, ben, program, status).lastInsertRowid);
    extra[`${name}:user`] = u;
  };
  dreamer('Pia Quarter', 'active'); dreamer('Quin Paused', 'paused'); dreamer('Rory Whole', 'active');
  let rid = 990_500_000;
  const rating = (dreamerId: number, userId: number, category: string, at: string, value: number, source = 'self') => db.prepare(`INSERT INTO ratings (id, dreamer_id, category, value, occurred_at, source, session_id, check_in_id, recorded_by, is_private, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, ?, 0, ?, ?)`).run(++rid, dreamerId, category, value, at, source, userId, at, at);
  const care = (name: string, day: string, vals: number[]) => ['contribution', 'alignment', 'relationships', 'energy'].forEach((c, i) => rating(extra[name]!, extra[`${name}:user`]!, c, `${day}T10:00:00.000Z`, vals[i]!));
  care('Pia Quarter', '2026-03-01', [5, 6, 6, 6]); care('Pia Quarter', '2026-06-01', [8, 8, 8, 8]);
  care('Quin Paused', '2026-03-01', [6, 6, 6, 5]); care('Quin Paused', '2026-06-01', [7, 7, 6, 7]);
  care('Rory Whole', '2026-03-01', [6, 6, 6, 6]); care('Rory Whole', '2026-06-01', [7, 7, 7, 7]);
  const session = (dreamerId: number, coach: number, at: string) => Number(db.prepare(`INSERT INTO coaching_sessions (dreamer_id, coach_user_id, status, occurred_at, completed_at, notes, focus, created_at, updated_at) VALUES (?, ?, 'completed', ?, ?, '', '', ?, ?)`).run(dreamerId, coach, at, at, at, at).lastInsertRowid);
  session(extra['Quin Paused']!, ben, '2026-05-20T15:00:00.000Z');

  // Groups: Wilhelmina at "Finish line"; a live session nobody has been let in to yet.
  db.prepare(`INSERT INTO group_session_attendees (session_id, user_id, status, requested_at, decided_at, was_in) VALUES (?, ?, 'approved', ?, ?, 1)`).run(f.sessions[2], f.users[3], '2026-05-01T18:00:00.000Z', '2026-05-01T18:00:00.000Z');
  liveSession = Number(db.prepare(`INSERT INTO group_sessions (group_id, title, status, flow, current_step, started_by, started_at) VALUES (?, 'Live now', 'live', '[]', 0, ?, '2026-07-01T18:00:00.000Z')`).run(f.group, ana).lastInsertRowid);

  // Surveys: Vee was sent the before survey too; an anonymous survey.
  db.prepare('INSERT INTO survey_recipients (survey_id, user_id, org_id, sent_at) VALUES (?, ?, ?, ?)').run(f.surveyA, f.users[4], f.org2, '2026-02-01T15:00:00.000Z');
  anonSurvey = Number(db.prepare(`INSERT INTO surveys (title, description, status, anonymous, is_demo, created_by, created_at, updated_at, sent_at, closed_at) VALUES ('Fixture: anonymous', '', 'closed', 1, 0, ?, ?, ?, ?, ?)`).run(f.director, '2026-06-01T15:00:00.000Z', '2026-06-01T15:00:00.000Z', '2026-06-01T15:00:00.000Z', '2026-06-02T15:00:00.000Z').lastInsertRowid);

  // Yara's dream progress: two dreams recorded together in one one-on-one, then one later on its own.
  const dream = (title: string) => Number(db.prepare(`INSERT INTO dreams (dreamer_id, title, description, status, is_focus, is_private, sort_order, created_at, updated_at) VALUES (?, ?, '', 'active', 1, 0, 0, '2026-01-10T00:00:00.000Z', '2026-01-10T00:00:00.000Z')`).run(f.d[1], title).lastInsertRowid);
  const d1 = dream('Write a book'); const d2 = dream('Learn to sail');
  const yaraSession = session(f.d[1]!, ana, '2026-06-05T15:00:00.000Z');
  const prog = (dreamId: number, value: number, at: string, source: string, sid: number | null, by: number) => db.prepare(`INSERT INTO dream_progress (id, dreamer_id, dream_id, value, occurred_at, source, session_id, recorded_by, is_private, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`).run(++rid, f.d[1], dreamId, value, at, source, sid, by, at, at);
  prog(d1, 10, '2026-06-05T15:00:00.000Z', 'session', yaraSession, ana); prog(d2, 20, '2026-06-05T15:00:00.000Z', 'session', yaraSession, ana);
  prog(d1, 40, '2026-06-20T10:00:00.000Z', 'self', null, f.users[1]!);

  // Wilhelmina's two self check-ins on one day.
  rating(f.d[3]!, f.users[3]!, 'satisfaction', '2026-06-15T09:00:00.000Z', 6);
  rating(f.d[3]!, f.users[3]!, 'satisfaction', '2026-06-15T18:00:00.000Z', 8);

  // A KPI value recorded in a review.
  db.prepare(`INSERT INTO kpi_entries (kpi_id, value, note, occurred_at, source, created_by, created_at) VALUES (?, 6, '', '2026-06-10T15:00:00.000Z', 'review', ?, '2026-06-10T15:00:00.000Z')`).run(f.kpi, f.director);
});

test('coach_activity: a paused person is checked against the same line, with their day count (r5q02)', () => {
  const out = run(ctx, 'coach_activity', { from: '2026-04-15', to: '2026-05-31', not_seen_days: 35 });
  const ben = m(out).coaches.find((c: any) => c.name === 'Ben Diaz');
  // 1 Jul 2026 back 35 calendar days, today included: 28 May to 1 Jul. Quin's last one-on-one, 20 May, is 42 days ago.
  assert.deepEqual(ben.notActiveAndOverTheLine, [{ name: 'Quin Paused', status: 'paused', lastOneOnOneOn: '2026-05-20', daysSince: 42 }]);
  assert.deepEqual(ben.notActiveAmongTheirDreamers.find((n: any) => n.name === 'Quin Paused'), { name: 'Quin Paused', status: 'paused', lastSessionOn: '2026-05-20', daysSince: 42, noOneOnOneInThoseDays: true });
  assert.match(out.display!.caveats.join(' | '), /Quin Paused’s last one-on-one was 20 May 2026, 42 days ago, over the 35-day line/);
  // What "more than N days" means on the line, and that everyone on each side is named.
  assert.match(m(out).notSeenMeans, /a one-on-one exactly 35 days ago \(2026-05-27\) is outside these days.*on the line, not over it/);
  assert.match(m(out).notSeenMeans, /name every person on each side/);
});

test('coach_activity: other coaches’ dreamers in group sessions are said apart from one-on-ones (r5q03)', () => {
  const out = run(ctx, 'coach_activity', { from: '2026-04-15', to: '2026-05-31' });
  const ana = m(out).coaches.find((c: any) => c.name === 'Ana Cruz');
  // "Finish line" (1 May): Zed, Yara and Xan are Ana's; Wilhelmina is Ben's.
  assert.deepEqual(ana.groupAttendeesNotCoachedByThem, [{ group: 'Dream Accelerator: Fixture cohort', session: 'Finish line', on: '2026-05-01', letIn: 4, attendance: '4 of 5 members (Ben Diaz not there)', dreamers: [{ name: 'Wilhelmina Deltoro', coachNow: 'Ben Diaz' }] }]);
  assert.equal(m(out).coaches.find((c: any) => c.name === 'Ben Diaz').groupAttendeesNotCoachedByThem, undefined);
  // One-on-ones in the period (Zed 5 May with Ana, Quin 20 May with Ben) were all with the coach they have now, and the
  // sentence says it is about one-on-ones only, not a blanket "every dreamer seen".
  assert.match(m(out).coachChanges, /^One-on-ones only: in this period \(15 Apr 2026 to 31 May 2026\) every dreamer had their one-on-ones with the coach they have now: none of the 2 one-on-ones/);
  // Round 6: the shown words say how many came in all and that only those coached by others are named; the
  // instruction to the model ("not cover; say it separately") is in the model-only notes, not in the shown caveat.
  assert.equal(m(out).groupSessionsWithOtherCoachesDreamers, 'Group sessions are separate from one-on-ones: in this period Ana Cruz facilitated Dream Accelerator: Fixture cohort, “Finish line” (1 May 2026, 4 of 5 members (Ben Diaz not there)), which included a dreamer coached by others: Wilhelmina Deltoro (coached by Ben Diaz). Only the dreamers coached by others are named here, not everyone who came.');
  assert.match(out.display!.caveats.join(' | '), /Group sessions are separate from one-on-ones/);
  assert.doesNotMatch(out.display!.caveats.join(' | '), /say it separately/);
  assert.match(m(out).seeingDreamersOffTheirList, /not cover or a change of coach/);
  assert.match(m(out).seeingDreamersOffTheirList, /separate sentences/);
});

test('groups_overview: a session in progress is not counted as held; few ratings are flagged (r5q12)', () => {
  const out = run(ctx, 'groups_overview', {});
  const g = m(out).groups[0];
  // Ended: Kick-off 2, Midpoint 0, Finish line 4 (with Wilhelmina) → 6 / 3 = 2. Counting the live one would give 1.5.
  assert.deepEqual([g.sessionsHeld, g.averageAttendance, g.wrapUpRatings, g.averageWrapUpRating], [3, 2, 5, 7.6]);
  assert.deepEqual(g.sessionInProgressNow, [{ title: 'Live now', startedOn: '2026-07-01', hoursSinceItStarted: 2, letInSoFar: 0, polls: { polls: 1, notOpenedYet: 1, openNow: 0, closed: 0 } }]);
  // (Round 21) Turnout: members there at the 3 ended sessions (2 + 0 + 4 = 6, all members) of 5 members × 3 sessions = 15.
  assert.deepEqual(out.display!.table.rows[0], ['Dream Accelerator: Fixture cohort', 'Ana Cruz', 5, 'No', '3 (+1 in progress now)', 2, '6 of 15 (40%)', 7.6]);
  assert.match(out.display!.caveats.join(' | '), /Dream Accelerator: Fixture cohort: Live now \(started 1 Jul 2026\) is in progress now, so it is not counted in Sessions or attendance yet \(nobody let in yet\)/);
  // One session read, with 2 ratings (Zed 6, Yara 8): small numbers, said with the counts.
  const kickOff = run(ctx, 'group_session_feedback', { group_id: f.group, session_id: f.sessions[0] });
  assert.match(m(kickOff).caveats.join(' | '), /Small numbers: based on 2 ratings at 1 session\. Say so \(for example “from 2 ratings at one session”\)/);
  // All four sessions read (three ended, 5 ratings): not flagged.
  assert.ok(!/Small numbers/.test(m(run(ctx, 'group_session_feedback', { group_id: f.group })).caveats.join(' ')));
});

test('survey_response_rates across surveys: who missed how many, and every survey an org fell short on (r5q14)', () => {
  const out = run(ctx, 'survey_response_rates', {});
  const across = m(out).acrossAllSurveys;
  // Vee: sent "Fixture: before" and "Fixture: after", answered neither. The anonymous survey names nobody.
  assert.equal(across.peopleWhoMissedAny.length, 1);
  const vee = across.peopleWhoMissedAny[0];
  assert.deepEqual([vee.name, vee.org, vee.surveysSent, vee.surveysNotAnswered, [...vee.notAnswered].sort()], ['Vee Epsilonas', 'Southside Fixture', 2, 2, ['Fixture: after (closed)', 'Fixture: before (closed)']]);
  assert.equal(across.anonymousSurveysLeftOutOfNames, 1);
  // Northside: before 3 of 3, after 3 of 3 → 6 of 6. Southside: 0 of 1 on each → 0 of 2, short on both.
  const orgs = Object.fromEntries(across.byOrgAcrossSurveys.map((o: any) => [o.org, o]));
  assert.deepEqual([orgs['Northside Fixture'].sentTo, orgs['Northside Fixture'].answered, orgs['Northside Fixture'].responseRatePercent, orgs['Northside Fixture'].surveysBelow100Percent], [6, 6, 100, []]);
  assert.deepEqual([orgs['Southside Fixture'].sentTo, orgs['Southside Fixture'].answered, orgs['Southside Fixture'].responseRatePercent, [...orgs['Southside Fixture'].surveysBelow100Percent].sort()], [2, 0, 0, ['Fixture: after: 0 of 1 (0%)', 'Fixture: before: 0 of 1 (0%)']]);
  assert.ok(out.display!.table.rows.some((r) => String(r[1]).startsWith('Missed 2 of 2: Vee Epsilonas (Southside Fixture)')));
});

test('compare_cohorts: the highest figure from a row too small to compare, and a row without its paused people (r5q16, r5q17)', () => {
  const out = run(ctx, 'compare_cohorts', { measure: 'care_average', by: 'coach', mode: 'change_first_to_last' });
  const rows = Object.fromEntries(m(out).rows.map((r: any) => [r.name, r]));
  assert.deepEqual([rows['Ana Cruz'].peopleWithBothValues, rows['Ana Cruz'].meanAtStart, rows['Ana Cruz'].meanAtEnd, rows['Ana Cruz'].meanChange], [1, 6, 8, 2]);
  assert.deepEqual([rows['Ben Diaz'].peopleWithBothValues, rows['Ben Diaz'].meanAtStart, rows['Ben Diaz'].meanAtEnd, rows['Ben Diaz'].meanChange], [3, 5.83, 7.25, 1.42]);
  // The highest change (+2.00) is one person's: flagged. Ben's row (3 people) is the only one over the small-row line,
  // but 3 is still 5 or fewer: round 8 (r8q17) says every row is small, never "the only row large enough to compare".
  assert.deepEqual({ ...m(out).highestIsASmallGroup, words: undefined }, { name: 'Ana Cruz', value: 2, people: 1, everyRowIsSmall: { smallMeansUpTo: 5, rows: [{ name: 'Ben Diaz', people: 3 }] }, words: undefined });
  assert.match(out.display!.caveats.join(' | '), /The highest figure \(\+2\.00\) is Ana Cruz’s, from 1 person: too few to compare\. Every row is small \(5 or fewer people with a value; the most is 3\), so none can be read as larger or more reliable than another, and there is no meaningful highest among them\./);
  assert.ok(!out.display!.caveats.join(' ').includes('large enough to compare'));
  // Ben's row without Quin (paused): Pia 5.75 → 8, Rory 6 → 7: start 5.875 (5.88), end 7.50, change (2.25 + 1) / 2 = 1.625.
  // Round 9 (r9q17): the change is the exact mean change rounded once (+1.63), not 7.50 − 5.88 (+1.62).
  assert.deepEqual({ ...rows['Ben Diaz'].withoutThoseNotActiveNow, words: undefined }, { leftOut: ['Quin Paused (paused)'], people: 2, meanAtStart: 5.88, meanAtEnd: 7.5, meanChange: 1.63, words: undefined });
  // Leaving Quin out by name gives the same people. Round 6 (r6q17): the CARE average is always given to two decimals in
  // change mode, so this call matches withoutThoseNotActiveNow above (5.88 → 7.50, +1.63 since round 9) instead of 5.9 → 7.5, +1.6.
  const without = m(run(ctx, 'compare_cohorts', { measure: 'care_average', by: 'coach', mode: 'change_first_to_last', exclude_dreamer_ids: [extra['Quin Paused']] }));
  const ben = without.rows.find((r: any) => r.name === 'Ben Diaz');
  assert.deepEqual([ben.peopleWithBothValues, ben.meanAtStart, ben.meanAtEnd, ben.meanChange], [2, 5.88, 7.5, 1.63]);
  assert.match(without.caveats.join(' ') + JSON.stringify(run(ctx, 'compare_cohorts', { measure: 'care_average', by: 'coach', mode: 'change_first_to_last', exclude_dreamer_ids: [extra['Quin Paused']] }).display!.method.notes), /Left out of every row on request: Quin Paused/);
});

test('measure_change: two decimals for every row when one would not add up; leave people out; active only (r5q17)', () => {
  const out = run(ctx, 'measure_change', { measure: 'care_average', cohort: { coach_id: f.coach2 }, period: { kind: 'first_to_last' }, include_people: true });
  const r = m(out);
  // Pia 5.75 → 8.00 (+2.25); at one decimal that would read 5.8 → 8, +2.3, which does not add up.
  assert.deepEqual(r.people.map((p: any) => [p.name, p.start, p.end, p.change]), [['Pia Quarter', 5.75, 8, 2.25], ['Quin Paused', 5.75, 6.75, 1], ['Rory Whole', 6, 7, 1]]);
  assert.deepEqual([r.peopleWithBothValues, r.meanAtStart, r.meanAtEnd, r.meanChange], [3, 5.83, 7.25, 1.42]);
  assert.match(r.precision, /Given to 2 decimals/);
  assert.deepEqual(out.display!.table.rows, [
    ['Pia Quarter', '5.75 (1 Mar 2026)', '8.00 (1 Jun 2026)', '+2.25'],
    ['Quin Paused', '5.75 (1 Mar 2026)', '6.75 (1 Jun 2026)', '+1.00'],
    ['Rory Whole', '6.00 (1 Mar 2026)', '7.00 (1 Jun 2026)', '+1.00'],
    ['Average of 3', '5.83', '7.25', '+1.42'],
  ]);
  // "Without Quin", by name or as active only: Pia and Rory, 5.88 → 7.50. Round 12 (r12q12): the change is the exact
  // mean change (2.25 + 1) / 2 = 1.625 rounded once, +1.63 (as compare_cohorts gives it since round 9), not 7.50 − 5.88;
  // the start and end are said to be rounded separately.
  const named = run(ctx, 'measure_change', { measure: 'care_average', cohort: { coach_id: f.coach2, exclude_dreamer_ids: [extra['Quin Paused']] }, period: { kind: 'first_to_last' } });
  assert.deepEqual([m(named).peopleWithBothValues, m(named).meanAtStart, m(named).meanAtEnd, m(named).meanChange], [2, 5.88, 7.5, 1.63]);
  assert.match(m(named).startAndEndRoundedSeparately, /exact mean of each person’s own change, rounded once/);
  assert.equal(m(named).cohort, 'Ben Diaz’s dreamers (without Quin Paused)');
  assert.match(named.display!.method.filters.join(' | '), /Left out on request: Quin Paused/);
  const active = run(ctx, 'measure_change', { measure: 'care_average', cohort: { coach_id: f.coach2, active_only: true }, period: { kind: 'first_to_last' } });
  assert.deepEqual([m(active).peopleWithBothValues, m(active).meanChange], [2, 1.63]);
  assert.match(m(active).caveats.join(' '), /Left out because they are not active now: Quin Paused \(paused\)/);
  // Satisfaction stays at one decimal where it adds up (the existing results do not change).
  // Ana's dreamers: Zed 4 → 9, Yara 5 → 5, Xan 6 → 4: 5 → 6, +1.
  const sat = m(run(ctx, 'measure_change', { measure: 'satisfaction', cohort: { coach_id: f.coach1 }, period: { kind: 'first_to_last' } }));
  assert.deepEqual([sat.meanAtStart, sat.meanAtEnd, sat.meanChange, sat.precision], [5, 6, 1, undefined]);
  assert.equal(runTool(ctx, 'measure_change', { measure: 'care_average', cohort: { exclude_dreamer_ids: [999_999] }, period: { kind: 'first_to_last' } }).ok, false, 'an unknown id is refused');
});

test('person_measure_history: where each value came from, and the time of two values on one day (r5q18)', () => {
  const zed = m(run(ctx, 'person_measure_history', { dreamer_id: f.d[0], measure: 'care_average' }));
  // 5 Mar: self check-in 4, 6, 8, 6 = 6. 5 May: one-on-one, 8, 8, 8, 8 = 8, recorded by Ana Cruz.
  // The 5 Mar check-in carries Zed’s shared reflection (the private one never loads).
  assert.deepEqual(zed.history, [{ on: '2026-03-05', value: 6, from: 'self check-in', wordsWrittenWithIt: [{ by: 'their own words', text: 'CHECKIN-REFLECTION-SHARED' }] }, { on: '2026-05-05', value: 8, from: 'one-on-one, recorded by Ana Cruz' }]);
  assert.deepEqual({ ...zed.valuesFrom, words: undefined }, { selfCheckIns: 1, recordedInOneOnOnes: 1, words: undefined });
  const w = run(ctx, 'person_measure_history', { dreamer_id: f.d[3], measure: 'satisfaction' });
  assert.deepEqual(m(w).history, [
    { on: '2026-02-01', value: 8, from: 'one-on-one, recorded by Ana Cruz', wordsWrittenWithIt: [{ by: 'their own words', text: 'NOTE-ON-SHARED-RATING', area: 'Satisfaction' }] },
    { on: '2026-06-15', time: '09:00 UTC', value: 6, from: 'self check-in' },
    { on: '2026-06-15', time: '18:00 UTC', value: 8, from: 'self check-in' },
  ]);
  assert.deepEqual(w.display!.table.columns, ['Date', 'Satisfaction', 'From']);
  assert.deepEqual(w.display!.table.rows, [['1 Feb 2026', '8', 'One-on-one (Ana Cruz)'], ['15 Jun 2026 (09:00 UTC)', '6', 'Self check-in'], ['15 Jun 2026 (18:00 UTC)', '8', 'Self check-in']]);
});

test('person_overview: "the same at first and latest" lists the values in between (r5q21)', () => {
  const w = m(run(ctx, 'person_overview', { dreamer_id: f.d[3] }));
  const sat = w.measures.find((x: any) => x.measure === 'satisfaction');
  assert.deepEqual([sat.values, sat.first.value, sat.latest.value, sat.sameAtFirstAndLatestButMovedInBetween], [3, 8, 8, '6 (15 Jun 2026)']);
});

test('dream progress: one value per occasion, not one per dream entry (r5q21)', () => {
  const people = a.directory(ctx).filter((p) => p.dreamerId === f.d[1]);
  // 5 Jun one-on-one: 10% and 20% at one moment = 15% (not 10% then 15%). 20 Jun: (40 + 20) / 2 = 30%.
  assert.deepEqual(a.observations(ctx, 'dream_progress', people).get(f.d[1]!)!.map((o) => [o.at.slice(0, 10), o.value, o.source]), [['2026-06-05', 15, 'session'], ['2026-06-20', 30, 'self']]);
  const yara = m(run(ctx, 'person_overview', { dreamer_id: f.d[1] })).measures.find((x: any) => x.measure === 'dream_progress');
  assert.deepEqual([yara.values, yara.first.value, yara.first.on, yara.latest.value], [2, 15, '2026-06-05', 30]);
  // Zed's dreams were each recorded on their own day, so nothing changes for him: 20, 30, 50.
  assert.deepEqual(a.observations(ctx, 'dream_progress', a.directory(ctx).filter((p) => p.dreamerId === f.d[0])).get(f.d[0]!)!.map((o) => o.value), [20, 30, 50]);
});

test('survey_person_answers: one named person’s whole answers to a survey that is not anonymous (r5q20)', () => {
  const zed = run(ctx, 'survey_person_answers', { survey_id: f.surveyB, dreamer_id: f.d[0] });
  const p = m(zed).people;
  assert.equal(p.length, 1);
  assert.deepEqual(p[0].answers.map((x: any) => [x.prompt, x.answer ?? x.text ?? null, x.notAnswered ?? false]), [
    ['How hopeful do you feel about your dreams?', 6, false], ['Anything else?', 'SURVEY-TEXT-SHARED', false], ['Would you join again?', 'Yes', false],
  ]);
  assert.equal(p[0].answers[0].scale, '0 to 10');
  assert.match(m(zed).caveats.join(' '), /is not anonymous: its Responses tab shows each person’s answers by name/);
  // Yara typed under "Other" and left the written question empty.
  const yara = m(run(ctx, 'survey_person_answers', { survey_id: f.surveyB, dreamer_id: f.d[1] })).people[0];
  assert.deepEqual(yara.answers.map((x: any) => x.answer ?? x.text ?? (x.notAnswered ? '(not answered)' : null)), [5, '(not answered)', 'Other: OTHER-OPTION-SHARED']);
  // Vee was sent it and did not submit (closed); Xan was not sent it.
  assert.match(m(run(ctx, 'survey_person_answers', { survey_id: f.surveyB, dreamer_id: f.d[4] })).caveats.join(' '), /Vee Epsilonas has not submitted “Fixture: after” \(it is closed now\)/);
  assert.match(m(run(ctx, 'survey_person_answers', { survey_id: f.surveyB, dreamer_id: f.d[2] })).caveats.join(' '), /“Fixture: after” was not sent to Xan Gammage/);
  // Everyone: Zed, Yara and Wilhelmina submitted it.
  assert.deepEqual(m(run(ctx, 'survey_person_answers', { survey_id: f.surveyB })).people.map((x: any) => x.name).sort(), ['Wilhelmina Deltoro', 'Yara Betancourt', 'Zed Alphason']);
  // An anonymous survey is refused, with the reason; survey_results points to this tool for one that is not.
  const anon = runTool(ctx, 'survey_person_answers', { survey_id: anonSurvey });
  assert.equal(anon.ok, false);
  assert.match(JSON.stringify(anon.forModel), /is anonymous, so no one’s answers can be tied to them/);
  assert.match(m(run(ctx, 'survey_results', { survey_id: f.surveyB })).eachPersonsAnswers, /Responses tab, and survey_person_answers returns them/);
  for (const s of PRIVATE_TEXT) assert.ok(!JSON.stringify(m(zed)).includes(s));
});

test('kpi_overview: values recorded in a KPI review are named, never "logged by the owner" (r5q24)', () => {
  const out = run(ctx, 'kpi_overview', { owner_id: f.coach1 });
  const k = m(out).kpis.find((x: any) => x.kpiId === f.kpi);
  assert.deepEqual([k.latest, k.latestRecordedBy, k.latestRecordedInAKpiReview, k.valuesRecordedInAKpiReview], [{ value: 6, on: '2026-06-10' }, 'recorded in a KPI review', true, [{ value: 6, on: '2026-06-10' }]]);
  assert.match(out.display!.caveats.join(' | '), /Recorded in a KPI review rather than by the owner: Ana Cruz’s “Fixture sessions held”: 6 sessions on 10 Jun 2026\./);
});

test('the prompt carries the round 5 rules', () => {
  for (const rule of [
    'never leave them out as "not counted"',
    'are separate answers, in separate sentences',
    'in the same sentence as the statement',
    'never that the survey, the app or Dream Coach does not record it',
    'highestIsASmallGroup',
    'never round them again in your sentences',
    'exclude_dreamer_ids',
    'give the number of different people whose entries you attribute to it',
    'survey_person_answers',
    'surveysBelow100Percent',
    'from 3 ratings at one session',
    'logged by the owner or recorded in a KPI review',
    'which values came from their own self check-ins',
  ]) assert.ok(SYSTEM_PROMPT.includes(rule), `the prompt says: ${rule}`);
});
