/**
 * "Ask the data", evaluation round 11. Every expected figure below is worked out by hand from tests/api/insights-fixture.ts
 * plus the additions in `before`. The clock is fixed at Friday 4 Dec 2026 12:00 UTC (the Director's own day, offset 0).
 *  - person_overview: who facilitates each group and who ran the sessions attended (group contact, not coaching); the
 *    CARE row counts CARE averages; shared writing since the last one-on-one, with each quoted entry's dream; how many
 *    measures are up, the same or down (r11q02, r11q23, r11q24);
 *  - kpi_overview: only latest values recorded in a review are said by value; how current each off-target value is;
 *    one reading note per cadence; the answer check on "N are from this week" (r11q04, r11q05);
 *  - kpi_values: a period with two values or none, values logged in the first days of their period, "By <owner>" (r11q06);
 *  - survey_response_rates: who answered every survey; an open survey not answered yet is not missed (r11q15);
 *  - compare_cohorts: where the compared values came from across the whole comparison, and a row whose first and
 *    latest values come from different sources (r11q17);
 *  - person_shared_notes: how many entries were written on each dream (r11q19);
 *  - count_activity: someone who joined after the period is not among those with none; a paused person is marked (r11q21);
 *  - dream_timelines: each dream's life area (r11q22);
 *  - the prompt carries the round 11 rules.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, type DB } from '../../server/db.ts';
import { resetAndSeed } from '../../server/seed.ts';
import * as a from '../../server/insights/analytics.ts';
import { runTool } from '../../server/insights/tools.ts';
import { SYSTEM_PROMPT, kpiCountCheck } from '../../server/insights/ask.ts';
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
 * Wilhelmina, Vee; Ana facilitates the Accelerator, whose sessions Kick-off 1 Mar, Midpoint 1 Apr, Finish line 1 May
 * Zed attended Kick-off and Finish line).
 *  - The Finish line session was run by Ben Diaz (the session's own facilitator).
 *  - Zed's shared entries: 5 May 10:00 on "Open a bakery" (before his 15:00 one-on-one that day), 10 May on "Open a
 *    bakery", 20 Nov on "Run a 10k". "Open a bakery" is a Work & career dream. Zed checks in on 10 Nov (commitment 7).
 *  - Xan: a self check-in satisfaction of 5 on 15 May (after his one-on-one values 6 on 10 Mar and 4 on 30 Apr).
 *  - Yara is paused. "R11 Late" joins Northside on 3 Dec 2026.
 *  - KPIs: Ben's weekly "R11 notes" (target 90): 70 Wed 25 Nov, 74 Wed 2 Dec. Ben's weekly "R11 sessions" (target 5): 4
 *    Mon 16 Nov, 3 Mon 23 Nov. Ana's monthly "R11 reviews" (target 3): 1 Thu 12 Nov. Ana's quarterly "R11 shadowed"
 *    (target 3): 1 on 23 Sep, 2 Fri 20 Nov. Ana's monthly "R11 reviewed old" (target 90): 92 on 11 Nov recorded by Dana
 *    in a review, 92 Wed 2 Dec by Ana. Ana's monthly "R11 days" (lower is better, target 7): 12 (1 Sep), 10 (2 Oct),
 *    9 (1 Nov), 8 (29 Nov). Ana's monthly "R11 gap" (target 1): 1 on 1 Aug, 2 on 3 Oct.
 *  - An open survey "R11 open" sent to Zed (answered) and Xan (not yet).
 */
before(() => {
  db = openDatabase(':memory:');
  resetAndSeed(db);
  f = buildFixture(db);
  ctx = { db, viewer: viewerFor(db, f.director), now: NOW };
  const [ana, ben, dana] = [f.coach1, f.coach2, f.director];
  const zed = f.d[0]!; const zedUser = f.users[0]!;

  db.prepare('UPDATE group_sessions SET facilitator_user_id = ? WHERE id = ?').run(ben, f.sessions[2]);

  const bakery = (db.prepare(`SELECT id FROM dreams WHERE dreamer_id = ? AND title = 'Open a bakery'`).get(zed) as { id: number }).id;
  const tenK = (db.prepare(`SELECT id FROM dreams WHERE dreamer_id = ? AND title = 'Run a 10k'`).get(zed) as { id: number }).id;
  ids.bakery = bakery;
  db.prepare(`UPDATE dreams SET life_area = 'work' WHERE id = ?`).run(bakery);
  let jid = 992_000_000;
  const journal = (body: string, when: string, dream: number) => db.prepare(`INSERT INTO journal_entries (id, dreamer_id, body, occurred_at, is_private, source, dream_id, author_id, created_at, updated_at) VALUES (?, ?, ?, ?, 0, 'self', ?, ?, ?, ?)`).run(++jid, zed, body, when, dream, zedUser, when, when);
  journal('R11 before the session', at('2026-05-05', '10:00:00'), bakery);
  journal('R11 after the session', at('2026-05-10'), bakery);
  journal('R11 ran 5k', at('2026-11-20'), tenK);

  let cid = 992_010_000; let rid = 992_020_000;
  const checkIn = (i: number, day: string, category: string, value: number) => {
    const c = ++cid;
    db.prepare('INSERT INTO check_ins (id, dreamer_id, occurred_at, created_by, created_at) VALUES (?, ?, ?, ?, ?)').run(c, f.d[i], at(day), f.users[i], at(day));
    db.prepare(`INSERT INTO ratings (id, dreamer_id, category, value, occurred_at, source, session_id, check_in_id, recorded_by, is_private, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'self', NULL, ?, ?, 0, ?, ?)`).run(++rid, f.d[i], category, value, at(day), c, f.users[i], at(day), at(day));
  };
  checkIn(2, '2026-05-15', 'satisfaction', 5);
  checkIn(0, '2026-11-10', 'commitment', 7);

  db.prepare(`UPDATE dreamers SET status = 'paused' WHERE id = ?`).run(f.d[1]);
  const program = (db.prepare('SELECT program_id FROM dreamers WHERE id = ?').get(zed) as { program_id: number }).program_id;
  const late = Number(db.prepare(`INSERT INTO users (email, password_hash, name, role, created_at, views, is_demo) VALUES ('r11.late@fixture.test', 'x', 'R11 Late', 'dreamer', ?, '["dreamer"]', 0)`).run(at('2026-12-03')).lastInsertRowid);
  db.prepare('INSERT INTO org_members (org_id, user_id, created_at) VALUES (?, ?, ?)').run(f.org1, late, at('2026-12-03'));
  db.prepare(`INSERT INTO dreamers (user_id, coach_user_id, program_id, status, joined_on, about) VALUES (?, ?, ?, 'active', '2026-12-03', '')`).run(late, ben, program);

  const kpi = (owner: number, name: string, cadence: string, target: number, direction = 'up') => Number(db.prepare(`INSERT INTO kpis (user_id, role, name, description, unit, direction, target, cadence, created_by, created_at, updated_at) VALUES (?, 'coach', ?, '', '', ?, ?, ?, ?, ?, ?)`).run(owner, name, direction, target, cadence, owner, at('2026-08-01'), at('2026-08-01')).lastInsertRowid);
  const val = (k: number, day: string, v: number, by: number, source = 'self') => db.prepare(`INSERT INTO kpi_entries (kpi_id, value, note, occurred_at, source, created_by, created_at) VALUES (?, ?, '', ?, ?, ?, ?)`).run(k, v, at(day), source, by, at(day));
  ids.notes = kpi(ben, 'R11 notes', 'weekly', 90); val(ids.notes, '2026-11-25', 70, ben); val(ids.notes, '2026-12-02', 74, ben);
  ids.sessions = kpi(ben, 'R11 sessions', 'weekly', 5); val(ids.sessions, '2026-11-16', 4, ben); val(ids.sessions, '2026-11-23', 3, ben);
  ids.reviews = kpi(ana, 'R11 reviews', 'monthly', 3); val(ids.reviews, '2026-11-12', 1, ana);
  ids.shadowed = kpi(ana, 'R11 shadowed', 'quarterly', 3); val(ids.shadowed, '2026-09-23', 1, ana); val(ids.shadowed, '2026-11-20', 2, ana);
  ids.old = kpi(ana, 'R11 reviewed old', 'monthly', 90); val(ids.old, '2026-11-11', 92, dana, 'review'); val(ids.old, '2026-12-02', 92, ana);
  ids.days = kpi(ana, 'R11 days', 'monthly', 7, 'down'); for (const [d, v] of [['2026-09-01', 12], ['2026-10-02', 10], ['2026-11-01', 9], ['2026-11-29', 8]] as const) val(ids.days, d, v, ana);
  ids.gap = kpi(ana, 'R11 gap', 'monthly', 1); val(ids.gap, '2026-08-01', 1, ana); val(ids.gap, '2026-10-03', 2, ana);

  ids.survey = Number(db.prepare(`INSERT INTO surveys (title, description, status, anonymous, is_demo, created_by, created_at, updated_at, sent_at) VALUES ('R11 open', '', 'open', 0, 0, ?, ?, ?, ?)`).run(dana, at('2026-11-20'), at('2026-11-20'), at('2026-11-20')).lastInsertRowid);
  db.prepare('INSERT INTO survey_recipients (survey_id, user_id, org_id, sent_at, submitted_at) VALUES (?, ?, ?, ?, ?)').run(ids.survey, zedUser, f.org1, at('2026-11-20'), at('2026-11-21'));
  db.prepare('INSERT INTO survey_recipients (survey_id, user_id, org_id, sent_at) VALUES (?, ?, ?, ?)').run(ids.survey, f.users[2], f.org1, at('2026-11-20'));
});
after(() => db.close());

test('person_overview: who facilitates the group and who ran the sessions attended; CARE averages in the row (r11q02)', () => {
  const out = run(ctx, 'person_overview', { dreamer_id: f.d[0] });
  const g = m(out).groups[0];
  // Ana facilitates the group; Zed came to Kick-off (run by Ana, the group's facilitator) and Finish line (run by Ben).
  assert.equal(g.facilitatorNow, 'Ana Cruz');
  assert.deepEqual(g.attendedSessionsRunBy, [{ facilitator: 'Ana Cruz', sessions: 1 }, { facilitator: 'Ben Diaz', sessions: 1 }]);
  assert.match(m(out).words, /facilitatorNow is who facilitates that group .*that is group contact, not coaching/);
  const row = (what: string) => out.display!.table.rows.find((x) => x[0] === what)?.[1];
  assert.equal(row('Group: Dream Accelerator: Fixture cohort'), 'Facilitated by Ana Cruz (sessions attended run by Ana Cruz: 1, Ben Diaz: 1); 2 of 3 recorded sessions attended; missed Midpoint (1 Apr 2026); ratings given: Kick-off 6, Finish line 9 (mean 7.5 over 2 rated sessions); last met 1 May 2026'); // round 12: when the group last met
  // CARE averages: the 5 Mar check-in (6) and the 5 May one-on-one (8). Satisfaction: four one-on-one ratings, 4 to 9.
  assert.equal(row('CARE average'), '2 CARE averages (from 1 one-on-one and 1 self check-in); one-on-one on 20 Mar 2026 rated only 3 of 4 areas, so it has no CARE average: first 6 (5 Mar 2026), latest 8 (5 May 2026), lowest 6, highest 8');
  assert.equal(row('Satisfaction'), '4 ratings (from 4 one-on-ones): first 4 (20 Feb 2026), latest 9 (10 Jun 2026), lowest 4, highest 9');
  // Without facilitators of their own, sessions fall back to the group's facilitator, and no split is given.
  const yara = m(run(ctx, 'person_overview', { dreamer_id: f.d[1] })).groups[0];
  assert.deepEqual([yara.facilitatorNow, yara.attendedSessionsRunBy], ['Ana Cruz', [{ facilitator: 'Ana Cruz', sessions: 1 }, { facilitator: 'Ben Diaz', sessions: 1 }]]);
  const xan = m(run(ctx, 'person_overview', { dreamer_id: f.d[2] })).groups[0];
  assert.deepEqual([xan.facilitatorNow, xan.attendedSessionsRunBy], ['Ana Cruz', [{ facilitator: 'Ben Diaz', sessions: 1 }]]);
  assert.match(SYSTEM_PROMPT, /Dream Coach keeps no history of coach assignments.*call that group contact, not coaching/);
});

test('person_overview: shared writing since the last one-on-one, each quoted entry with its dream; measures up, same, down (r11q23, r11q24)', () => {
  const r = m(run(ctx, 'person_overview', { dreamer_id: f.d[0] }));
  // Last completed one-on-one: 5 May 15:00. Written after it: 10 May (bakery) and 20 Nov (10k); the 5 May 10:00 entry is
  // before it.
  assert.deepEqual({ ...r.sharedWritingSinceLastOneOnOne, words: undefined }, {
    lastOneOnOneOn: '2026-05-05', entries: 2, firstOn: '2026-05-10', words: undefined,
    latest: [{ on: '2026-11-20', kindOfEntry: 'journal entry', text: { text: 'R11 ran 5k' }, aboutDream: { text: 'Run a 10k' } }, { on: '2026-05-10', kindOfEntry: 'journal entry', text: { text: 'R11 after the session' }, aboutDream: { text: 'Open a bakery' } }],
  });
  assert.match(r.sharedWritingSinceLastOneOnOne.words, /not recentSharedWriting \(a fixed 30 days\)/);
  // The last 30 days run from 5 Nov: only the 20 Nov entry.
  assert.deepEqual([r.recentSharedWriting.from, r.recentSharedWriting.entries, r.recentSharedWriting.latest], ['2026-11-05', 1, [{ on: '2026-11-20', kindOfEntry: 'journal entry', text: { text: 'R11 ran 5k' }, aboutDream: { text: 'Run a 10k' } }]]);
  assert.match(r.recentSharedWriting.words, /never present it as “since” an event/);
  // CARE 6 → 8, Contribution 4 → 8, Alignment 6 → 8, Energy 6 → 8, Satisfaction 4 → 9 up; Relationships 8 → 8 the same;
  // nothing down. (Dream progress, the mean of the focus dreams, also rises: 20 → 50.)
  const d = r.measureDirections;
  for (const x of ['CARE average', 'Contribution', 'Alignment', 'Energy', 'Satisfaction', 'Dream progress']) assert.ok(d.up.includes(x), x);
  assert.deepEqual([d.same, d.down, d.ofMeasures], [['Relationships'], [], 7]);
  assert.equal(d.words, 'First to latest value: 6 of 7 measures up, 1 the same, 0 down. A summary such as “up on most measures” must fit these counts for this person.');
  for (const s of PRIVATE_TEXT) assert.ok(!JSON.stringify(r).includes(s), s);
  assert.match(SYSTEM_PROMPT, /it must be true of each one; check each person's measureDirections/);
  assert.match(SYSTEM_PROMPT, /Never present a tool's own fixed window \("last 30 days"\) as "since" an event/);
});

test('kpi_overview: how current each off-target value is, one reading note per cadence, review values only when latest (r11q04, r11q05)', () => {
  const out = run(ctx, 'kpi_overview', {});
  const r = m(out);
  // Off target: R11 notes (74 < 90, logged Wed 2 Dec, this week), R11 sessions (3 < 5, Mon 23 Nov, no value this week),
  // R11 reviews (1 < 3, 12 Nov, no value this month), R11 shadowed (2 < 3, 20 Nov, this quarter so far). R11 days is
  // 8 > 7 with lower better: off too, logged 29 Nov, no value this month. R11 gap: 2 ≥ 1 on target.
  const fr = r.offTargetFreshness;
  assert.equal(fr.offTarget, 5);
  assert.deepEqual(fr.loggedInTheCurrentPeriod, { weekly: 1, monthly: 0, quarterly: 1 });
  // Each cadence's KPIs in the order the KPI pages list them (Ana's in the order they were set up: R11 reviews, R11 days).
  assert.equal(fr.sentence, '5 off target: 1 weekly logged this week (Ben Diaz’s “R11 notes”, 2 Dec); 1 weekly with no value yet this week, latest logged earlier (Ben Diaz’s “R11 sessions”, 23 Nov); 2 monthly with no value yet this month, latest logged earlier (Ana Cruz’s “R11 reviews”, 12 Nov; Ana Cruz’s “R11 days”, 29 Nov); 1 quarterly logged this quarter (the figure so far) (Ana Cruz’s “R11 shadowed”, 20 Nov).');
  assert.deepEqual(fr.groups.find((g: any) => g.cadence === 'monthly').kpis.sort(), ['Ana Cruz’s “R11 days”', 'Ana Cruz’s “R11 reviews”']);
  // Weekly: this week is Mon 30 Nov to Sun 6 Dec; of R11 notes and R11 sessions, only R11 notes is logged (Wed 2 Dec).
  const notes = r.currentPeriodSummary.readingNotes;
  assert.ok(notes.includes('Weekly (this week: 30 Nov 2026 to 6 Dec 2026): 1 of 2 logged this week (Wed 2 Dec); no value yet this week for Ben Diaz’s “R11 sessions” (last logged Mon 23 Nov).'), notes.join('\n'));
  // Quarterly: Oct to Dec; R11 shadowed logged Fri 20 Nov.
  assert.ok(notes.includes('Quarterly (this quarter: 1 Oct 2026 to 31 Dec 2026): 1 of 1 logged this quarter (Fri 20 Nov).'), notes.join('\n'));
  // Monthly: R11 reviewed old logged Wed 2 Dec; five monthly KPIs in all (Fixture sessions held, R11 reviews, R11 reviewed
  // old, R11 days, R11 gap).
  assert.match(notes.find((n: string) => n.startsWith('Monthly'))!, /^Monthly \(this month: 1 Dec 2026 to 31 Dec 2026\): 1 of 5 logged this month \(Wed 2 Dec\); no value yet this month for /);
  // R11 reviewed old: the 11 Nov value was recorded in a review, the latest (2 Dec) by Ana: not said by value.
  const shown = displayForPerson(out.display!).caveats;
  assert.ok(!shown.some((c) => /Recorded in a KPI review rather than by the owner/.test(c)), 'no current figure is said to be a review value');
  assert.ok(shown.includes('Earlier values of Ana Cruz’s “R11 reviewed old” were recorded in a KPI review; every latest value shown was logged by its owner.'));
  assert.match(r.loggedBy, /^Every latest value here was logged by its owner\. Some earlier values were recorded in a KPI review/);
  assert.equal(r.kpis.find((k: any) => k.kpiId === ids.old).valuesRecordedInAKpiReviewBy[0], 'you (the Director asking)');
  // The stale caveat says it lists only some of the KPIs the pages show as due.
  assert.ok(shown.some((c) => c.startsWith('Not logged for more than a whole period of their cadence, so the latest value may be out of date (only these; the KPI pages also show as due every KPI with no value yet this period)')));
  assert.match(SYSTEM_PROMPT, /A KPI counts as "from this week" only when a value was logged in this week \(loggedThisPeriod\), never because it is a weekly KPI/);
  assert.match(SYSTEM_PROMPT, /add one short reading note per cadence present \(weekly too\)/);
});

test('the answer check: "N are from this week" against the values logged this week (r11q05)', () => {
  const r = run(ctx, 'kpi_overview', {}).forModel;
  // Of the 5 off target, only R11 notes was logged this week.
  const wrong = kpiCountCheck('Of the 5 off target, two are from this week and three are older.', [r])!;
  assert.deepEqual(wrong.fresh, ['“two are from this week”']);
  assert.match(wrong.freshFacts, /^weekly: 1 of 2 logged in the current week \(1 of them off target\); monthly: 1 of 5 logged in the current month \(0 of them off target\); quarterly: 1 of 1 logged in the current quarter \(1 of them off target\)\. 5 off target: /);
  assert.deepEqual(kpiCountCheck('Of the 5 off target, one is from this week.', [r])!.fresh, []);
  assert.deepEqual(kpiCountCheck('Of the 5 off target, one was logged this quarter.', [r])!.fresh, []);
  assert.deepEqual(kpiCountCheck('Two KPIs are on target.', [r])!.fresh, []);
});

test('kpi_values: a month with two values or none is said; first days of a period flagged; logged by the owner by name (r11q06)', () => {
  const out = run(ctx, 'kpi_values', { kpi_id: ids.days });
  const r = m(out);
  // 12 (1 Sep), 10 (2 Oct), 9 (1 Nov), 8 (29 Nov): Sep and Oct hold one value each, Nov two. Days 1, 2 and 1 of their
  // month are among the first five; 29 Nov is not.
  assert.deepEqual(r.periodsWithoutExactlyOneValue.periods, [{ period: 'Nov 2026', values: 2, on: ['2026-11-01', '2026-11-29'] }]);
  assert.deepEqual(r.values.map((v: any) => [v.on, !!v.loggedInTheFirstDaysOfItsPeriod]), [['2026-09-01', true], ['2026-10-02', true], ['2026-11-01', true], ['2026-11-29', false]]);
  // Lower is better, target 7: none on target.
  assert.equal(r.againstTarget.onTarget, 0);
  assert.ok(out.display!.caveats.includes('Not one value per month: 2 values were logged in Nov 2026 (1 Nov 2026, 29 Nov 2026). Each value is shown by the day it was logged; what span it measures is not recorded.'));
  assert.deepEqual(out.display!.table.rows.map((x) => x.at(-1)), ['By Ana Cruz', 'By Ana Cruz', 'By Ana Cruz', 'By Ana Cruz']);
  assert.match(r.spanOfAValue, /Do not add a caveat of your own about what span a value covers/);
  // 1 Aug and 3 Oct: September holds none.
  const gap = m(run(ctx, 'kpi_values', { kpi_id: ids.gap }));
  assert.deepEqual(gap.periodsWithoutExactlyOneValue.periods, [{ period: 'Sep 2026', values: 0, on: [] }]);
  assert.match(gap.periodsWithoutExactlyOneValue.words, /^none was logged in Sep 2026\./);
  // One value per period: nothing said.
  assert.equal(m(run(ctx, 'kpi_values', { kpi_id: f.kpi })).periodsWithoutExactlyOneValue, undefined);
  assert.match(SYSTEM_PROMPT, /Do not add a caveat of your own about what span a value covers/);
});

test('survey_response_rates: who answered every survey; an open survey not answered yet is not missed (r11q15)', () => {
  const out = run(ctx, 'survey_response_rates', {});
  const across = m(out).acrossAllSurveys;
  // Before (closed): Zed, Yara, Xan answered. After (closed): Zed, Yara, Wilhelmina answered, Vee did not. R11 open:
  // Zed answered, Xan not yet.
  const byName = Object.fromEntries(across.peopleWhoMissedAny.map((p: any) => [p.name, p]));
  assert.deepEqual([byName['Vee Epsilonas'].closedSurveysMissed, byName['Vee Epsilonas'].openSurveysNotAnsweredYet, byName['Vee Epsilonas'].surveysSent], [1, 0, 1]);
  assert.deepEqual([byName['Xan Gammage'].closedSurveysMissed, byName['Xan Gammage'].openSurveysNotAnsweredYet, byName['Xan Gammage'].onlyOpenSurveysOutstanding], [0, 1, true]);
  assert.equal(byName['Xan Gammage'].words, 'answered every closed survey sent to them; has not yet answered R11 open (still open, so not missed)');
  assert.deepEqual(across.peopleWhoAnsweredEvery, [
    { name: 'Zed Alphason', org: 'Northside Fixture', surveysSent: 3 },
    { name: 'Yara Betancourt', org: 'Northside Fixture', status: 'paused', surveysSent: 2 },
    { name: 'Wilhelmina Deltoro', org: 'Northside Fixture', surveysSent: 1 },
  ]);
  const rows = out.display!.table.rows.map((x) => String(x[1]));
  assert.ok(rows.includes('Missed 1 of 1: Vee Epsilonas (Southside Fixture): Fixture: after (closed)'), rows.join('\n'));
  assert.ok(rows.includes('Answered all 1 closed, 1 open not answered yet: Xan Gammage (Northside Fixture): R11 open (still open)'), rows.join('\n'));
  assert.ok(rows.includes('Answered all 3: Zed Alphason (Northside Fixture)'));
  assert.ok(rows.includes('Answered all 2: Yara Betancourt (Northside Fixture, paused)'));
  assert.match(SYSTEM_PROMPT, /name everyone in acrossAllSurveys\.peopleWhoAnsweredEvery/);
});

test('compare_cohorts: where the compared values came from across the whole comparison (r11q17)', () => {
  const out = run(ctx, 'compare_cohorts', { measure: 'satisfaction', by: 'org', mode: 'change_first_to_last' });
  const r = m(out);
  // Northside pairs: Zed 4 → 9, Yara 5 → 5 (her private 10 unread), Xan 6 → 5 (the 5 a self check-in). Southside: Vee
  // has none. First values: 3 one-on-ones; latest: 2 one-on-ones and 1 self check-in. Every value: Zed 4, Yara 2, Xan 3
  // (6, 4, 5) = 9, one a self check-in.
  const c = r.comparisonValuesFrom;
  assert.deepEqual([c.people, c.firstAndLatestValuesCompared, c.firstValues, c.latestValues, c.everyValue], [3,
    { values: 6, recordedByACoachInAOneOnOne: 5, selfCheckIns: 1 }, { recordedByACoachInAOneOnOne: 3, selfCheckIns: 0 }, { recordedByACoachInAOneOnOne: 2, selfCheckIns: 1 },
    { values: 9, recordedByACoachInAOneOnOne: 8, selfCheckIns: 1 }]);
  const words = 'Across the whole comparison (3 people, each counted once): of the 6 first and latest values compared, 5 recorded by a coach in a one-on-one and 1 from self check-ins (first values: 3 recorded by a coach in a one-on-one and 0 from self check-ins; latest values: 2 recorded by a coach in a one-on-one and 1 from self check-ins); of all 9 values these people have, 8 recorded by a coach in a one-on-one and 1 from self check-ins.';
  assert.equal(c.words, words);
  assert.ok(out.display!.method.notes.includes(words));
  const north = r.rows.find((x: any) => x.name === 'Northside Fixture');
  assert.deepEqual(north.firstAndLatestFromDifferentSources, { firstValues: { recordedByACoachInAOneOnOne: 3, selfCheckIns: 0 }, latestValues: { recordedByACoachInAOneOnOne: 2, selfCheckIns: 1 } });
  // Latest mode has no first and latest values.
  assert.equal(m(run(ctx, 'compare_cohorts', { measure: 'satisfaction', by: 'org' })).comparisonValuesFrom, undefined);
  assert.match(SYSTEM_PROMPT, /give the comparison-wide split first \(compare_cohorts' comparisonValuesFrom/);
});

test('person_shared_notes: how many entries were written on each dream (r11q19)', () => {
  const r = m(run(ctx, 'person_shared_notes', { dreamer_id: f.d[0] }));
  // On "Open a bakery": the base 6 Mar reflection, 5 May and 10 May. On "Run a 10k": 20 Nov. Private entries are not read.
  const per = r.entriesOnEachDream.dreams.map((x: any) => [x.dream.text, x.entries]).sort();
  assert.deepEqual(per, [['Open a bakery', 3], ['Run a 10k', 1]]);
  assert.match(r.entriesOnEachDream.words, /never present part of the list as the whole/);
  for (const s of PRIVATE_TEXT) assert.ok(!JSON.stringify(r).includes(s), s);
  assert.match(SYSTEM_PROMPT, /quote every entry written on that dream, oldest first/);
});

test('count_activity: someone who joined after the period is not among those with none; a paused person is marked (r11q21)', () => {
  const out = run(ctx, 'count_activity', { kind: 'self_check_ins', cohort: { org_id: f.org1 }, from: '2026-11-01', to: '2026-11-30' });
  const r = m(out);
  // Northside: Zed, Yara (paused), Xan, Wilhelmina, and R11 Late (joined 3 Dec). In November only Zed checked in (10 Nov).
  assert.deepEqual(r.byPerson, [{ name: 'Zed Alphason', count: 1, days: ['2026-11-10'] }]);
  assert.deepEqual(r.peopleWithNone, ['Wilhelmina Deltoro', 'Xan Gammage', 'Yara Betancourt']);
  assert.deepEqual(r.peopleWithNoneNotActiveNow, [{ name: 'Yara Betancourt', status: 'paused' }]);
  assert.deepEqual([r.joinedAfterThisPeriod, r.peopleInTheProgrammeDuringThePeriod, r.peopleInCohort], [[{ name: 'R11 Late', joinedOn: '2026-12-03' }], 4, 5]);
  assert.equal(out.display!.method.people, '1 person with at least one, of 4 in this group during this period (R11 Late joined 3 Dec 2026, after it).');
  assert.deepEqual(out.display!.method.notes, ['By person: Zed Alphason 1 (10 Nov 2026).', 'Without Yara Betancourt (paused): 1 of 3 (33.3%); counting one-on-ones and group sessions too, 1 of 3 (33.3%).', 'None in this period: Wilhelmina Deltoro, Xan Gammage, Yara Betancourt (paused).', 'Not in the programme yet in this period: R11 Late (joined 3 Dec 2026).']);
  // With no end date, nobody joined "after" it.
  const open = m(run(ctx, 'count_activity', { kind: 'self_check_ins', cohort: { org_id: f.org1 }, from: '2026-11-01' }));
  assert.equal(open.joinedAfterThisPeriod, undefined);
  assert.ok(open.peopleWithNone.includes('R11 Late'));
  assert.match(SYSTEM_PROMPT, /never list them as having gone without; say when they joined/);
});

test('dream_timelines: each dream’s life area; the prompt states the jobs limitation (r11q22)', () => {
  const r = m(run(ctx, 'dream_timelines', { cohort: { dreamer_id: f.d[0] } }));
  const area = Object.fromEntries(r.dreams.map((d: any) => [d.title.text, d.lifeArea]));
  assert.deepEqual([area['Open a bakery'], area['Run a 10k']], ['Work & career', 'none chosen']);
  assert.match(SYSTEM_PROMPT, /Ask the data has no record of promotions, job changes, hires, pay rises or anyone leaving a job/);
  assert.match(SYSTEM_PROMPT, /Never turn "none found" into "none happened"/);
});

test('round 11 notes a person reads carry no instruction to the AI', () => {
  const outs = [
    run(ctx, 'person_overview', { dreamer_id: f.d[0] }), run(ctx, 'kpi_overview', {}), run(ctx, 'kpi_values', { kpi_id: ids.days }), run(ctx, 'kpi_values', { kpi_id: ids.gap }),
    run(ctx, 'survey_response_rates', {}), run(ctx, 'compare_cohorts', { measure: 'satisfaction', by: 'org', mode: 'change_first_to_last' }),
    run(ctx, 'person_shared_notes', { dreamer_id: f.d[0] }), run(ctx, 'count_activity', { kind: 'self_check_ins', cohort: { org_id: f.org1 }, from: '2026-11-01', to: '2026-11-30' }),
    run(ctx, 'dream_timelines', { cohort: { dreamer_id: f.d[0] } }),
  ];
  for (const o of outs) {
    const shown = displayForPerson(o.display!);
    for (const t of [...shown.caveats, ...shown.method.notes]) assert.ok(!FOR_THE_AI.test(t), t);
  }
});
