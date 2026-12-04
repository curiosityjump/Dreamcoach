/**
 * "Ask the data", evaluation round 15. Every expected figure below is worked out by hand from tests/api/insights-fixture.ts
 * plus the additions in `before`. The clock is fixed at Friday 4 Dec 2026 12:00 UTC (the Director's own day, offset 0).
 *  - coach_activity: everyone on a caseload with their last one-on-one, who has gone longest across everyone and among
 *    the active only, who had none in the period, and a "no session" line that starts on the question's own day (r15q03);
 *  - KPIs: the gap to target of every off-target KPI from its latest value, whatever period, either direction (r15q04);
 *    a self-logged KPI against the app's records: the app's count as a number, never joined with "so" (r15q05);
 *  - compare_surveys (matched): each person's own answer on yes/no and choice questions, by name (r15q15);
 *  - compare_cohorts: rows of 3 to 5 people are "all still small", never "large enough" (r15q16; see round 7 and 12 too);
 *  - person_shared_notes: shared writing outside the dates read, and group sessions as three facts (r15q20);
 *  - count_activity: the only shares a small group can give (r15q21);
 *  - person_overview: a long list of partial CARE check-ins is summed up in the table row (r15q22);
 *  - the catalog: group cohorts are not earlier intakes; the programme's end (r15q23); the prompt carries the round 15 rules.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, type DB } from '../../server/db.ts';
import { resetAndSeed } from '../../server/seed.ts';
import * as a from '../../server/insights/analytics.ts';
import { orderedOptionRanks } from '../../server/admin.ts';
import { runTool } from '../../server/insights/tools.ts';
import { SYSTEM_PROMPT } from '../../server/insights/ask.ts';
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
 * Added to the base fixture (Ana Cruz coaches Zed, Yara, Xan; Ben Diaz coaches Wilhelmina, Vee; base one-on-ones: Zed
 * 20 Mar and 5 May, Yara 21 Mar, all run by Ana; Zed attended the group's Kick-off (1 Mar, rated 6) and Finish line
 * (1 May, rated 9), each with a comment; Zed's own shared entries: 5 Mar and 6 Mar).
 *  - Wilhelmina is paused. One-on-ones: Zed 5 Oct (Ana), Yara 8 Oct (Ana), Xan 10 Nov (Ana), Wilhelmina 2 Oct (Ben),
 *    Vee 19 Nov (Ben).
 *  - The programme runs 1 Apr 2026 to 31 Jan 2027.
 *  - KPIs of Ana: "R15 participation" (%, monthly, target 85): 79 on 1 Nov, 81 on 29 Nov; "R15 days to first session"
 *    (days, monthly, lower is better, target 7): 8 on 29 Nov.
 *  - Surveys "R15 start" (1 Apr) and "R15 mid" (1 Aug), both closed: a yes/no "Clear on your next step?", an agree scale
 *    "I feel supported" and a plain choice "Favourite session". Zed, Yara and Xan answered both; Vee only the start.
 *  - Yara: one one-on-one on 1 Sep (Ana) rating all four CARE areas (6 each), and four self check-ins (2, 9, 16 and
 *    23 Sep) each rating energy only.
 */
before(() => {
  db = openDatabase(':memory:');
  resetAndSeed(db);
  f = buildFixture(db);
  ctx = { db, viewer: viewerFor(db, f.director), now: NOW };
  const [ana, ben, dana] = [f.coach1, f.coach2, f.director];
  let rid = 960_000_000;
  db.prepare(`UPDATE dreamers SET status = 'paused' WHERE id = ?`).run(f.d[3]);
  const program = (db.prepare('SELECT program_id FROM dreamers WHERE id = ?').get(f.d[0]) as { program_id: number }).program_id;
  db.prepare(`UPDATE programs SET starts_on = '2026-04-01', ends_on = '2027-01-31' WHERE id = ?`).run(program);
  const session = (dreamer: number, coach: number, day: string) => Number(db.prepare(`INSERT INTO coaching_sessions (dreamer_id, coach_user_id, status, occurred_at, completed_at, notes, focus, created_at, updated_at) VALUES (?, ?, 'completed', ?, ?, '', '', ?, ?)`).run(dreamer, coach, at(day), at(day, '16:00:00'), at(day), at(day)).lastInsertRowid);
  session(f.d[0]!, ana, '2026-10-05'); session(f.d[2]!, ana, '2026-11-10'); session(f.d[3]!, ben, '2026-10-02'); session(f.d[4]!, ben, '2026-11-19');
  const rate = (dreamer: number, category: string, day: string, value: number, o: { self?: number; session?: number; by: number }) => db.prepare(`INSERT INTO ratings (id, dreamer_id, category, value, occurred_at, source, session_id, check_in_id, recorded_by, is_private, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`)
    .run(++rid, dreamer, category, value, at(day), o.self ? 'self' : 'session', o.session ?? null, o.self ?? null, o.by, at(day), at(day));
  const checkIn = (dreamer: number, user: number, day: string) => Number(db.prepare('INSERT INTO check_ins (id, dreamer_id, occurred_at, created_by, created_at) VALUES (?, ?, ?, ?, ?)').run(++rid, dreamer, at(day), user, at(day)).lastInsertRowid);
  const yaraCare = session(f.d[1]!, ana, '2026-09-01');
  for (const c of ['contribution', 'alignment', 'relationships', 'energy']) rate(f.d[1]!, c, '2026-09-01', 6, { session: yaraCare, by: ana });
  for (const day of ['2026-09-02', '2026-09-09', '2026-09-16', '2026-09-23']) rate(f.d[1]!, 'energy', day, 7, { self: checkIn(f.d[1]!, f.users[1]!, day), by: f.users[1]! });
  session(f.d[1]!, ana, '2026-10-08');

  const kpi = (name: string, unit: string, direction: string, target: number, values: [string, number][]) => {
    const id = Number(db.prepare(`INSERT INTO kpis (user_id, role, name, description, unit, direction, target, cadence, created_by, created_at, updated_at) VALUES (?, 'coach', ?, '', ?, ?, ?, 'monthly', ?, ?, ?)`).run(ana, name, unit, direction, target, ana, at('2026-09-01'), at('2026-09-01')).lastInsertRowid);
    for (const [day, v] of values) db.prepare(`INSERT INTO kpi_entries (kpi_id, value, note, occurred_at, source, created_by, created_at) VALUES (?, ?, '', ?, 'self', ?, ?)`).run(id, v, at(day), ana, at(day));
    return id;
  };
  ids.share = kpi('R15 participation', '%', 'up', 85, [['2026-11-01', 79], ['2026-11-29', 81]]);
  ids.down = kpi('R15 days to first session', 'days', 'down', 7, [['2026-11-29', 8]]);

  const survey = (title: string, day: string) => Number(db.prepare(`INSERT INTO surveys (title, description, status, anonymous, is_demo, created_by, created_at, updated_at, sent_at, closed_at) VALUES (?, '', 'closed', 0, 0, ?, ?, ?, ?, ?)`).run(title, dana, at(day), at(day), at(day), at(day, '23:00:00')).lastInsertRowid);
  const question = (sid: number, pos: number, type: string, prompt: string, options = '[]') => Number(db.prepare(`INSERT INTO survey_questions (survey_id, position, type, prompt, options, required, qkey, config) VALUES (?, ?, ?, ?, ?, 0, ?, '{}')`).run(sid, pos, type, prompt, options, `k${pos}`).lastInsertRowid);
  const AGREE = '["Strongly disagree","Disagree","Neutral","Agree","Strongly agree"]';
  const sids = [survey('R15 start', '2026-04-01'), survey('R15 mid', '2026-08-01')];
  ids.start = sids[0]!; ids.mid = sids[1]!;
  const qs = sids.map((sid) => ({ sid, yn: question(sid, 0, 'yes_no', 'Clear on your next step?'), sup: question(sid, 1, 'single_choice', 'I feel supported', AGREE), fav: question(sid, 2, 'single_choice', 'Favourite session', '["Kick-off","Midpoint"]') }));
  const answer = (k: number, i: number, yn: boolean, sup: string, fav: string) => {
    const x = qs[k]!; const day = k ? '2026-08-02' : '2026-04-02';
    db.prepare('INSERT INTO survey_recipients (survey_id, user_id, org_id, sent_at, submitted_at) VALUES (?, ?, ?, ?, ?)').run(x.sid, f.users[i], i < 4 ? f.org1 : f.org2, at(day), at(day, '18:00:00'));
    for (const [qid, v] of [[x.yn, yn], [x.sup, sup], [x.fav, fav]] as const) db.prepare('INSERT INTO survey_answers (survey_id, question_id, user_id, value) VALUES (?, ?, ?, ?)').run(x.sid, qid, f.users[i], JSON.stringify(v));
  };
  // Zed: no → yes, Disagree → Neutral, Kick-off both. Yara: yes both, Agree → Strongly agree, Kick-off → Midpoint.
  // Xan: no both, Neutral → Disagree, Midpoint both. Vee: the start only.
  answer(0, 0, false, 'Disagree', 'Kick-off'); answer(1, 0, true, 'Neutral', 'Kick-off');
  answer(0, 1, true, 'Agree', 'Kick-off'); answer(1, 1, true, 'Strongly agree', 'Midpoint');
  answer(0, 2, false, 'Neutral', 'Midpoint'); answer(1, 2, false, 'Disagree', 'Midpoint');
  answer(0, 4, true, 'Agree', 'Kick-off');
});
after(() => db.close());

test('coach_activity: everyone on a caseload by their last one-on-one, longest across everyone and among the active (r15q03)', () => {
  const out = run(ctx, 'coach_activity', { from: '2026-10-01', to: '2026-12-04', not_seen_since: '2026-10-01' });
  const r = m(out);
  // 1 Oct to 4 Dec, today included: 31 + 30 + 4 = 65 days.
  assert.deepEqual([r.notSeenDays, r.notSeenSince], [65, '2026-10-01']);
  const e = r.lastOneOnOneOfEveryoneOnACaseload;
  // Days since, to 4 Dec: Wilhelmina 2 Oct = 63 (paused), Zed 5 Oct = 60, Yara 8 Oct = 57, Xan 10 Nov = 24, Vee 19 Nov = 15.
  assert.deepEqual(e.people.map((x: any) => [x.name, x.status, x.lastOneOnOneOn, x.daysSince, x.oneOnOnesInPeriod]), [
    ['Wilhelmina Deltoro', 'paused', '2026-10-02', 63, 1],
    ['Zed Alphason', 'active', '2026-10-05', 60, 1],
    ['Yara Betancourt', 'active', '2026-10-08', 57, 1],
    ['Xan Gammage', 'active', '2026-11-10', 24, 1],
    ['Vee Epsilonas', 'active', '2026-11-19', 15, 1],
  ]);
  assert.deepEqual(e.longestSinceAmongEveryone, [{ name: 'Wilhelmina Deltoro', status: 'paused', lastOneOnOneOn: '2026-10-02', daysSince: 63 }]);
  assert.deepEqual(e.longestSinceAmongActiveOnly, [{ name: 'Zed Alphason', status: 'active', lastOneOnOneOn: '2026-10-05', daysSince: 60 }]);
  assert.deepEqual(e.noOneOnOneInThisPeriod.people, []);
  assert.match(e.words, /say “among active dreamers” in the same sentence/);
  // November alone: Wilhelmina, Zed and Yara had none (their last ones were in early October).
  const nov = m(run(ctx, 'coach_activity', { from: '2026-11-01', to: '2026-11-30' })).lastOneOnOneOfEveryoneOnACaseload.noOneOnOneInThisPeriod;
  assert.deepEqual(nov.people.map((x: any) => [x.name, x.lastOneOnOneOn]), [['Wilhelmina Deltoro', '2026-10-02'], ['Zed Alphason', '2026-10-05'], ['Yara Betancourt', '2026-10-08']]);
  // One coach: only that caseload. A start after today is refused.
  assert.deepEqual(m(run(ctx, 'coach_activity', { coach_id: f.coach2, from: '2026-10-01' })).lastOneOnOneOfEveryoneOnACaseload.people.map((x: any) => x.name), ['Wilhelmina Deltoro', 'Vee Epsilonas']);
  assert.equal(runTool(ctx, 'coach_activity', { not_seen_since: '2026-12-05' }).ok, false);
  plainForPerson(out);
});

test('KPIs: every off-target KPI gets its gap from its latest value, whatever period, either direction (r15q04)', () => {
  const share = m(run(ctx, 'kpi_values', { kpi_id: ids.share })).currentPeriod;
  // December has no value yet; the latest is 81% on 29 Nov: 85 − 81 = 4 percentage points below.
  assert.equal(share.nothingLoggedYetThisPeriod, true);
  assert.equal(share.belowTheTarget, undefined);
  assert.deepEqual(share.latestAgainstTarget, { value: 81, on: '2026-11-29', inTheCurrentPeriod: false, gap: 4, unit: 'percentage points', side: 'below', words: '81% against a target of 85%, 4 percentage points below it (logged 29 Nov 2026).' });
  // Lower is better: 8 days against 7 or fewer, 1 day above it.
  const down = m(run(ctx, 'kpi_values', { kpi_id: ids.down })).currentPeriod;
  assert.equal(down.latestAgainstTarget.words, '8 days against a target of 7 days or fewer, 1 day above it (logged 29 Nov 2026).');
  // On target (the base fixture's 7 sessions against 6): no gap.
  assert.equal(m(run(ctx, 'kpi_values', { kpi_id: f.kpi })).currentPeriod.latestAgainstTarget, undefined);
  // kpi_overview lists the gap of every off-target KPI, the same way for each.
  const ov = m(run(ctx, 'kpi_overview', { owner_id: f.coach1 }));
  assert.deepEqual(ov.offTargetGaps.kpis.map((x: any) => [x.kpi, x.gap, x.side]), [['Ana Cruz’s “R15 participation”', 4, 'below'], ['Ana Cruz’s “R15 days to first session”', 1, 'above']]);
  // "How many more": what would reach the target, not what someone "needs".
  assert.match(SYSTEM_PROMPT, /"2 more by 31 Dec would reach the target"/);
  assert.match(SYSTEM_PROMPT, /for every off-target KPI you name, give its gap from kpi_overview's offTargetGaps/);
  assert.match(ov.selfLoggedAgainstAppRecords, /Give the app’s count as a number beside the logged value, zero included/);
  assert.match(ov.selfLoggedAgainstAppRecords, /never join it to the difference with “so”, “because”/);
});

test('compare_surveys (matched): each person’s own answer on yes/no and choice questions, by name (r15q15)', () => {
  const out = run(ctx, 'compare_surveys', { survey_ids: [ids.start, ids.mid], matched: true });
  const r = m(out);
  assert.equal(r.matchedPeople, 3);
  const q = (p: string) => r.questions.find((x: any) => x.prompt === p);
  assert.deepEqual({ ...q('Clear on your next step?').eachPersonsOwnAnswer, words: undefined }, {
    kind: 'yes_no', people: 3, noToYes: ['Zed Alphason'], yesToNo: [], yesBothTimes: ['Yara Betancourt'], noBothTimes: ['Xan Gammage'], words: undefined,
  });
  // Disagree → Neutral (+1), Agree → Strongly agree (+1), Neutral → Disagree (−1).
  const sup = q('I feel supported').eachPersonsOwnAnswer;
  assert.deepEqual([sup.kind, sup.people, sup.wentUp, sup.stayedTheSame, sup.wentDown, sup.everyoneWentUpOneStep], ['ordered', 3, ['Yara Betancourt', 'Zed Alphason'], [], ['Xan Gammage'], false]);
  assert.deepEqual(sup.order, ['Strongly disagree', 'Disagree', 'Neutral', 'Agree', 'Strongly agree']);
  const fav = q('Favourite session').eachPersonsOwnAnswer;
  assert.deepEqual([fav.kind, fav.sameAnswer, fav.differentAnswer], ['unordered', ['Xan Gammage', 'Zed Alphason'], ['Yara Betancourt']]);
  const row = (p: string) => out.display!.table!.rows.find((x) => x[0] === p)!;
  assert.equal(row('Clear on your next step?').at(-1), 'No to yes: 1 (Zed Alphason); yes to no: 0 (nobody); yes both times: 1 (Yara Betancourt); no both times: 1 (Xan Gammage)');
  assert.equal(row('I feel supported').at(-1), '2 up · 0 same · 1 down (down: Xan Gammage)');
  // Not matched: no one's own answer is given.
  assert.ok(m(run(ctx, 'compare_surveys', { survey_ids: [ids.start, ids.mid], matched: false })).questions.every((x: any) => !x.eachPersonsOwnAnswer));
  // Scales are recognised in either order; plain choices are not scales.
  assert.deepEqual(orderedOptionRanks(['Always', 'Often', 'Sometimes', 'Rarely', 'Never']), [4, 3, 2, 1, 0]);
  assert.equal(orderedOptionRanks(['Kick-off', 'Midpoint', 'Finish line']), null);
  assert.equal(orderedOptionRanks(['Agree', 'Disagree', 'Neutral']), null);
  assert.match(SYSTEM_PROMPT, /"Ask the data cannot show who changed their answer"/);
  plainForPerson(out);
});

test('person_shared_notes: writing outside the dates read is named; group sessions as three facts (r15q20)', () => {
  const out = run(ctx, 'person_shared_notes', { dreamer_id: f.d[0], from: '2026-11-04' });
  const r = m(out);
  assert.equal(r.writingFound, 0);
  // Zed's own shared entries: 5 Mar (a check-in reflection) and 6 Mar (on the bakery); the private ones never count.
  assert.deepEqual([r.sharedWritingOutsideThisPeriod.entries, r.sharedWritingOutsideThisPeriod.latestOn], [2, '2026-03-06']);
  // Group sessions: none since 4 Nov; over all time Kick-off (1 Mar) and Finish line (1 May), each rated with a comment.
  assert.deepEqual(r.groupSessions.inThisPeriod, { sessionsAttended: 0, ratingsGiven: 0, commentsLeft: 0 });
  assert.deepEqual(r.groupSessions.allTime, { sessionsAttended: 2, ratingsGiven: 2, commentsLeft: 2, lastAttendedOn: '2026-05-01' });
  const cav = out.display!.caveats;
  assert.ok(cav.includes('Zed Alphason has 2 shared entries of their own outside this period, the latest on 6 Mar 2026; they are not listed here.'), cav.join(' | '));
  assert.ok(cav.includes('Group sessions: none attended in this period (the last on 1 May 2026); over all time, 2 sessions attended, 2 ratings given and 2 comments left.'), cav.join(' | '));
  // With no dates, nothing is outside.
  const all = m(run(ctx, 'person_shared_notes', { dreamer_id: f.d[0] }));
  assert.equal(all.sharedWritingOutsideThisPeriod, undefined);
  assert.deepEqual(all.groupSessions, { inThisPeriod: { sessionsAttended: 2, ratingsGiven: 2, commentsLeft: 2, lastAttendedOn: '2026-05-01' }, words: all.groupSessions.words });
  const text = JSON.stringify(r) + JSON.stringify(out.display);
  for (const s of PRIVATE_TEXT) assert.ok(!text.includes(s), s);
  assert.match(SYSTEM_PROMPT, /three entries or fewer ever/);
  plainForPerson(out);
});

test('count_activity: the only shares a small group can give (r15q21)', () => {
  // Ben's caseload: Wilhelmina and Vee, 2 people: 0%, 50% or 100%.
  const r = m(run(ctx, 'count_activity', { kind: 'self_check_ins', cohort: { coach_id: f.coach2 }, from: '2026-11-01', to: '2026-11-30' }));
  assert.deepEqual([r.possibleSharesForThisGroup.people, r.possibleSharesForThisGroup.shares], [2, [0, 50, 100]]);
  // Ana's three: 0, 33.3, 66.7, 100.
  assert.deepEqual(m(run(ctx, 'count_activity', { kind: 'self_check_ins', cohort: { coach_id: f.coach1 }, from: '2026-11-01', to: '2026-11-30' })).possibleSharesForThisGroup.shares, [0, 33.3, 66.7, 100]);
  assert.match(SYSTEM_PROMPT, /whether that figure is at or above the KPI's target/);
});

test('person_overview: a long list of partial CARE check-ins is summed up in the CARE average row (r15q22)', () => {
  const out = run(ctx, 'person_overview', { dreamer_id: f.d[1] });
  const row = out.display!.table!.rows.find((x) => x[0] === 'CARE average')!;
  // One CARE average (6.0, the 1 Sep one-on-one); the four energy-only self check-ins have none.
  assert.match(String(row[1]), /^1 CARE average \(from 1 one-on-one\); 4 self check-ins rated only some of the 4 areas, so they have no CARE average \(see the caveats\): first 6/);
  assert.doesNotMatch(String(row[1]), /on 2 Sep 2026/);
  // The caveat still names them (up to six).
  assert.ok(out.display!.caveats.some((c) => c.startsWith('4 occasions have no CARE average because not all four areas were rated: a self check-in on 2 Sep 2026')), out.display!.caveats.join(' | '));
  assert.match(m(out).measureDirections.naming, /name the measures it covers/);
  plainForPerson(out);
});

test('the catalog: group cohorts are not earlier intakes, and the programme’s end (r15q23)', () => {
  const cat = a.catalog(ctx) as any;
  // 4 Dec 2026 to 31 Jan 2027: 27 + 31 = 58 days.
  assert.equal(cat.programmes[0].daysUntilEnd, 58);
  assert.match(cat.programmesMean, /runs from 2026-04-01 to 2027-01-31 .*ending in 58 days/);
  assert.match(cat.programmesMean, /Groups \(Dream Circle and Dream Accelerator cohorts: “Dream Accelerator: Fixture cohort”\) are groups within this programme, not earlier intakes/);
  assert.doesNotMatch(cat.programmesMean, /No earlier programme or cohort/);
  assert.match(SYSTEM_PROMPT, /give its end date and how many days are left/);
});

test('the prompt carries the round 15 rules', () => {
  assert.match(SYSTEM_PROMPT, /Never call anyone or anything "the longest", "the most", "the least", "the only" or "the first" unless a result gives that ranking/);
  assert.match(SYSTEM_PROMPT, /pass its start as not_seen_since/);
  assert.match(SYSTEM_PROMPT, /When every compared row has five or fewer people \(everyComparedRowIsStillSmall\)/);
  assert.match(SYSTEM_PROMPT, /That is a reason to re-read, not to include/);
  assert.match(SYSTEM_PROMPT, /say how many different people that is in all, with their names/);
  assert.match(SYSTEM_PROMPT, /name the measures, or at least every one that held or fell/);
  assert.doesNotMatch(SYSTEM_PROMPT, /for sleep and rest: routines, mornings and evenings/);
});
