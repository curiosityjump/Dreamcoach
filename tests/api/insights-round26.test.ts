/**
 * "Ask the data", evaluation round 26. Every expected figure below is worked out by hand from tests/api/insights-fixture.ts
 * plus the additions in `before`. The clock is fixed at Saturday 5 Dec 2026 12:00 UTC (the Director's own day, offset 0).
 *  - kpi_overview / kpi_values: a month or quarter value logged at its start (or at the owner's usual point) is not this
 *    period's figure "so far", and may be the previous period's (r26q03);
 *  - project_tasks: how a done task's done day sits against its date, worked out by the server (r26q09);
 *  - person_measure_history: the latest value against the level before the fall, and the latest from each source (r26q13);
 *  - groups_overview: declined applications counted and named, and members who applied (r26q16);
 *  - Dream Credits: a closed survey can still be answered; months not counted after someone left (r26q17, r26q21);
 *  - compare_surveys: people who have since left the programme (r26q18);
 *  - shared_writing: no named "shared nothing" line beside a word search; the writer-count check reads only counts said
 *    about writing (r26q23);
 *  - the prompt: review values, the app's records, private notes, logged days, per-person counts (r26q03, r26q05-07, r26q20).
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, type DB } from '../../server/db.ts';
import { resetAndSeed } from '../../server/seed.ts';
import * as a from '../../server/insights/analytics.ts';
import { runTool } from '../../server/insights/tools.ts';
import { SYSTEM_PROMPT, writingPeopleCheck } from '../../server/insights/ask.ts';
import { missedOnlyForASurvey, notCountedAfterLeaving } from '../../server/insights/creditsData.ts';
import { doneVsDate } from '../../server/insights/teamData.ts';
import { displayForPerson, FOR_THE_AI } from '../../server/insights/forPerson.ts';
import type { CreditLedger, LedgerMonth } from '../../shared/credits.ts';
import { buildFixture, viewerFor, PRIVATE_TEXT, type Fixture } from './insights-fixture.ts';

const NOW = new Date('2026-12-05T12:00:00.000Z');
let db: DB; let f: Fixture; let ctx: a.Ctx;
const ids: Record<string, number> = {};
let programName = '';

const run = (c: a.Ctx, name: string, input: unknown) => { const r = runTool(c, name, input); assert.ok(r.ok, JSON.stringify(r.forModel)); return r; };
const m = (r: { forModel: unknown }) => JSON.parse(JSON.stringify(r.forModel)) as any;
const at = (day: string, time = '15:00:00') => `${day}T${time}.000Z`;
const plainForPerson = (out: { display: any }) => {
  const d = displayForPerson(out.display) as { caveats: string[]; method: { notes: string[]; data: string } };
  for (const t of [...d.caveats, ...d.method.notes]) assert.doesNotMatch(t, FOR_THE_AI, t);
  return d;
};
const noPrivate = (out: unknown) => { for (const t of PRIVATE_TEXT) assert.ok(!JSON.stringify(out).includes(t), t); };

/**
 * Added to the base fixture (Ana Cruz coaches Zed, Yara, Xan; Ben Diaz coaches Wilhelmina and Vee):
 *  - KPIs: Ana's monthly "R26 checked in" (%, target 80): 70 (1 Oct), 75 (1 Nov), 83 (1 Dec): logged on the 1st each
 *    time, so 1 Dec is the owner's usual point and the start of December. Ben's monthly "R26 first log" (sessions,
 *    target 10): one value, 4 on 2 Dec (day 2 of December, no earlier pattern). Ben's quarterly "R26 shadowed"
 *    (sessions, target 3): 1 (20 Sep), 2 (20 Nov, day 51 of the Oct to Dec quarter: part-way through).
 *  - Board "R26 board": "Set the date" (target 28 Nov, done 29 Nov 23:46 UTC), "Send the draft" (deadline 28 Nov, done
 *    25 Nov), "Book the room" (open).
 *  - Xan's energy: 6 (1 Sep, self), 7 (14 Sep, self), 6 (21 Sep, one-on-one by Ana), 5 (1 Oct, self), 4 (11 Oct, self),
 *    6 (12 Nov, one-on-one by Ana), 7 (4 Dec, self).
 *  - Group "R26 accelerator" (Ben, open to applications): Zed applied 19 Nov and was let in 20 Nov; Yara added directly
 *    on 21 Nov (no application); Vee applied 2 Dec and is waiting. Nobody declined. Group "R26 circle": Xan applied
 *    1 Nov and was declined 3 Nov.
 *  - Wilhelmina left the programme on 12 Nov 2026 (left the company); Yara left on 12 Nov too and has not rejoined.
 */
before(() => {
  db = openDatabase(':memory:');
  resetAndSeed(db);
  f = buildFixture(db);
  ctx = { db, viewer: viewerFor(db, f.director), now: NOW };
  const [ana, ben] = [f.coach1, f.coach2];
  const program = (db.prepare('SELECT program_id FROM dreamers WHERE id = ?').get(f.d[0]) as { program_id: number }).program_id;
  programName = (db.prepare('SELECT name FROM programs WHERE id = ?').get(program) as { name: string }).name;

  const kpi = (owner: number, name: string, unit: string, cadence: string, target: number, values: [string, number][]) => {
    const id = Number(db.prepare(`INSERT INTO kpis (user_id, role, name, description, unit, direction, target, cadence, created_by, created_at, updated_at) VALUES (?, 'coach', ?, '', ?, 'up', ?, ?, ?, ?, ?)`).run(owner, name, unit, target, cadence, owner, at('2026-08-30'), at('2026-08-30')).lastInsertRowid);
    for (const [day, v] of values) db.prepare(`INSERT INTO kpi_entries (kpi_id, value, note, occurred_at, source, created_by, created_at) VALUES (?, ?, '', ?, 'self', ?, ?)`).run(id, v, at(day), owner, at(day));
    return id;
  };
  ids.checkedIn = kpi(ana, 'R26 checked in', '%', 'monthly', 80, [['2026-10-01', 70], ['2026-11-01', 75], ['2026-12-01', 83]]);
  ids.firstLog = kpi(ben, 'R26 first log', 'sessions', 'monthly', 10, [['2026-12-02', 4]]);
  ids.shadowed = kpi(ben, 'R26 shadowed', 'sessions', 'quarterly', 3, [['2026-09-20', 1], ['2026-11-20', 2]]);

  const p = Number(db.prepare(`INSERT INTO projects (name, description, color, is_demo, created_by, created_at) VALUES ('R26 board', '', 'teal', 0, ?, ?)`).run(f.director, at('2026-11-01')).lastInsertRowid);
  const todo = Number(db.prepare(`INSERT INTO project_columns (project_id, name, position, is_done) VALUES (?, 'To do', 0, 0)`).run(p).lastInsertRowid);
  const done = Number(db.prepare(`INSERT INTO project_columns (project_id, name, position, is_done) VALUES (?, 'Done', 1, 1)`).run(p).lastInsertRowid);
  const task = (title: string, col: number, pos: number, due: string | null, kind: string, completedAt: string | null) => db.prepare(`INSERT INTO tasks (project_id, column_id, title, assignee_id, due_on, due_kind, priority, labels, checklist, position, created_by, created_at, updated_at, completed_at) VALUES (?, ?, ?, ?, ?, ?, 'normal', '[]', '[]', ?, ?, ?, ?, ?)`).run(p, col, title, ana, due, kind, pos, f.director, at('2026-11-01'), at('2026-11-01'), completedAt);
  task('Set the date', done, 0, '2026-11-28', 'target', '2026-11-29T23:46:00.000Z');
  task('Send the draft', done, 1, '2026-11-28', 'deadline', at('2026-11-25'));
  task('Book the room', todo, 2, '2026-12-07', 'deadline', null);
  ids.board = p;

  const energy = (day: string, value: number, source: 'self' | 'session') => db.prepare(`INSERT INTO ratings (dreamer_id, category, value, occurred_at, source, session_id, check_in_id, recorded_by, is_private, created_at, updated_at) VALUES (?, 'energy', ?, ?, ?, NULL, NULL, ?, 0, ?, ?)`).run(f.d[2], value, at(day), source, source === 'self' ? f.users[2] : ana, at(day), at(day));
  energy('2026-09-01', 6, 'self'); energy('2026-09-14', 7, 'self'); energy('2026-09-21', 6, 'session'); energy('2026-10-01', 5, 'self');
  energy('2026-10-11', 4, 'self'); energy('2026-11-12', 6, 'session'); energy('2026-12-04', 7, 'self');

  const group = (name: string, accepting: number) => Number(db.prepare(`INSERT INTO groups (name, kind, description, facilitator_user_id, accepting, flow, is_demo, created_at) VALUES (?, 'accelerator', '', ?, ?, '[]', 0, ?)`).run(name, ben, accepting, at('2026-11-01')).lastInsertRowid);
  const member = (g: number, u: number, status: string, applied: string, decided: string | null, note = '') => db.prepare(`INSERT INTO group_members (group_id, user_id, status, note, applied_at, decided_at) VALUES (?, ?, ?, ?, ?, ?)`).run(g, u, status, note, applied, decided);
  ids.acc = group('R26 accelerator', 1);
  member(ids.acc, f.users[0]!, 'member', at('2026-11-19'), at('2026-11-20'));
  member(ids.acc, f.users[1]!, 'member', at('2026-11-21'), at('2026-11-21'));
  member(ids.acc, f.users[4]!, 'applied', at('2026-12-02'), null, 'R26 waiting note');
  ids.circle = group('R26 circle', 1);
  member(ids.circle, f.users[2]!, 'declined', at('2026-11-01'), at('2026-11-03'), 'R26 DECLINED NOTE');

  const left = (u: number) => db.prepare(`INSERT INTO program_enrollments (user_id, program_id, status, started_on, ended_on, drop_reason, drop_note, credits_on, created_by, created_at, updated_at) VALUES (?, ?, 'dropped', '2026-01-05', '2026-11-12', 'left_company', '', 0, ?, ?, ?)`).run(u, program, f.director, at('2026-01-05'), at('2026-11-12'));
  left(f.users[3]!);
  // Yara's enrolment (in the fixture, credits never on) ends: she left on 12 Nov and is not enrolled anywhere now.
  db.prepare(`UPDATE program_enrollments SET status = 'dropped', ended_on = '2026-11-12', drop_reason = 'left_company' WHERE user_id = ?`).run(f.users[1]);
  assert.equal((db.prepare(`SELECT COUNT(*) AS n FROM program_enrollments WHERE user_id = ? AND status = 'enrolled'`).get(f.users[1]) as { n: number }).n, 0);
});
after(() => db.close());

test('r26q03: a monthly value logged at the start of the month is not this month’s figure “so far”; a quarter value part-way through is', () => {
  const out = run(ctx, 'kpi_overview', {});
  const r = m(out);
  const monthly = r.currentPeriodSummary.byCadence.find((c: any) => c.cadence === 'monthly');
  const quarterly = r.currentPeriodSummary.byCadence.find((c: any) => c.cadence === 'quarterly');
  // December: 83% on 1 Dec (Ana's usual point, the 1st, on target 83 >= 80) and 4 on 2 Dec (day 2, off target 4 < 10).
  assert.ok(monthly.loggedAtTheStartOrTheUsualPoint.kpis.includes('Ana Cruz’s “R26 checked in” (on target, 1 Dec 2026)'));
  assert.ok(monthly.loggedAtTheStartOrTheUsualPoint.kpis.includes('Ben Diaz’s “R26 first log” (off target, 2 Dec 2026)'));
  assert.match(monthly.loggedAtTheStartOrTheUsualPoint.words, /may be the figure for Nov 2026/);
  assert.equal(monthly.notOverYetFor, undefined);
  assert.equal(monthly.offTargetWhileThePeriodIsStillRunning, undefined);
  // The quarter: 2 on 20 Nov, part-way through Oct to Dec, off target (2 < 3): a figure so far.
  assert.ok(quarterly.notOverYetFor.kpis.includes('Ben Diaz’s “R26 shadowed” (off target so far)'));
  assert.ok(quarterly.offTargetWhileThePeriodIsStillRunning.includes('Ben Diaz’s “R26 shadowed”'));
  const d = plainForPerson(out);
  assert.ok(!d.caveats.some((c) => /while the month is still running/.test(c)), d.caveats.join(' | '));
  const start = d.caveats.find((c) => c.startsWith('Logged at the start of the month or at the owner’s usual point in it: '))!;
  assert.ok(start, d.caveats.join(' | '));
  assert.match(start, /Ana Cruz’s “R26 checked in” \(on target, 1 Dec 2026\)/);
  assert.match(start, /The app records only the day a value was logged, not which span it measures, so a value logged at the start of the month may be the figure for Nov 2026\.$/);
  assert.ok(d.caveats.some((c) => c.startsWith('Off target while the quarter is still running (to 31 Dec 2026): ') && c.includes('Ben Diaz’s “R26 shadowed”')));
  assert.match(d.caveats.join(' | '), /Ana Cruz’s “R26 checked in” 83% on 1 Dec 2026 \(logged at the start of the month, so it may be the figure for Nov 2026\)/);
  // Per KPI: Ana's 83% is at her usual point and at the start; Ben's 4 is at the start only. Neither is a figure so far,
  // so neither gets "N more by 31 Dec"; Ben's is a gap below the target (10 − 4 = 6 sessions).
  const ana = m(run(ctx, 'kpi_values', { kpi_id: ids.checkedIn })).currentPeriod.valueLoggedThisPeriod;
  assert.deepEqual([ana.loggedAtTheUsualPointInThePeriod, ana.loggedAtTheStartOfThePeriod, ana.figureSoFarFor], [true, true, undefined]);
  const ben = m(run(ctx, 'kpi_values', { kpi_id: ids.firstLog })).currentPeriod;
  assert.deepEqual([ben.valueLoggedThisPeriod.loggedAtTheUsualPointInThePeriod, ben.valueLoggedThisPeriod.loggedAtTheStartOfThePeriod, ben.valueLoggedThisPeriod.figureSoFarFor, ben.toReachTheTargetThisPeriod], [false, true, undefined, undefined]);
  assert.match(ben.valueLoggedThisPeriod.words, /^logged on 2026-12-02, at the start of this month\. .*so it may be the figure for Nov 2026\./);
  assert.equal(ben.belowTheTarget.gap, 6);
  assert.match(ben.belowTheTarget.words, /not a figure that builds up through this month/);
  // The quarterly count part-way through keeps "1 more by 31 Dec" (3 − 2).
  const q = m(run(ctx, 'kpi_values', { kpi_id: ids.shadowed })).currentPeriod;
  assert.deepEqual([q.toReachTheTargetThisPeriod.more, q.toReachTheTargetThisPeriod.by, q.valueLoggedThisPeriod.figureSoFarFor], [1, '2026-12-31', { from: '2026-10-01', to: '2026-12-05' }]);
  // Per-person counts cover every KPI in one line; "or" never joins two KPIs' targets.
  assert.match(SYSTEM_PROMPT, /never "2 of 4 on target, plus 1 with no target"/);
  assert.match(SYSTEM_PROMPT, /never joined with "or"/);
  assert.match(SYSTEM_PROMPT, /is not this period's figure so far: never call it on or off target "so far"/);
});

test('r26q09: project_tasks says how a done task’s done day sits against its date', () => {
  const out = run(ctx, 'project_tasks', { project_id: ids.board, state: 'all' });
  const r = m(out);
  const t = (title: string) => r.tasks.find((x: any) => x.title === title);
  // 29 Nov 23:46 UTC is 29 Nov at offset 0: one day after the 28 Nov target, which is not late.
  assert.equal(t('Set the date').doneVsDate, 'done on 29 Nov 2026, 1 day after its target (28 Nov 2026); a target is not a deadline, so it is not late');
  // 25 Nov against a 28 Nov deadline: 3 days before.
  assert.equal(t('Send the draft').doneVsDate, 'done on 25 Nov 2026, 3 days before its deadline (28 Nov 2026)');
  assert.equal(t('Book the room').doneVsDate, undefined);
  assert.match(r.doneVsDateMeans, /never call a task early, ahead of, on time or late from the two dates yourself/);
  const row = out.display!.table.rows.find((x) => x[0] === 'Set the date')!;
  assert.equal(row[4], 'Target 28 Nov 2026 (done on 29 Nov 2026, 1 day after its target (28 Nov 2026); a target is not a deadline, so it is not late)');
  // The Director's own day: at offset +60 minutes, 23:46 UTC on 29 Nov is already 30 Nov, two days after the target.
  const east = { ...ctx, viewer: { ...ctx.viewer, tzOffsetMin: 60 } };
  assert.equal(doneVsDate(east, { completedAt: '2026-11-29T23:46:00.000Z', dueOn: '2026-11-28', dueKind: 'target' })!.daysAfterTheDate, 2);
  assert.equal(doneVsDate(ctx, { completedAt: at('2026-11-28'), dueOn: '2026-11-28', dueKind: 'deadline' })!.words, 'done on 28 Nov 2026, the day of its deadline');
  assert.equal(doneVsDate(ctx, { completedAt: null, dueOn: '2026-11-28', dueKind: 'deadline' }), null);
  assert.match(SYSTEM_PROMPT, /say how its done day relates to its date only from doneVsDate/);
  plainForPerson(out);
});

test('r26q13: person_measure_history compares the latest value with the level before the fall', () => {
  const out = run(ctx, 'person_measure_history', { dreamer_id: f.d[2], measure: 'energy' });
  const r = m(out);
  // 6, 7, 6, 5, 4, 6, 7: the lowest is 4 (11 Oct); the run of falls to it began after 7 on 14 Sep; the latest is 7 (4 Dec).
  const rec = r.lowestPointAndRecovery;
  assert.deepEqual(rec.lowPoint, { value: 4, on: '2026-10-11', from: 'self check-in' });
  assert.deepEqual(rec.beforeTheFall, { value: 7, on: '2026-09-14', from: 'self check-in' });
  assert.deepEqual(rec.latest, { value: 7, on: '2026-12-04', from: 'self check-in' });
  assert.deepEqual([rec.latestAgainstBeforeTheFall, rec.difference], ['same', 0]);
  assert.equal(rec.words, 'The lowest was 4 on 11 Oct 2026 (self check-in). Just before the fall that led to it, the value was 7 on 14 Sep 2026 (self check-in). The latest, 7 on 4 Dec 2026 (self check-in), is back to the same level as before the fall.');
  // The latest one-on-one reading: 6 on 12 Nov, recorded by Ana Cruz; the latest self check-in 7 on 4 Dec.
  assert.deepEqual([r.latestFromEachSource.selfCheckIn, r.latestFromEachSource.oneOnOne], [{ value: 7, on: '2026-12-04' }, { value: 6, on: '2026-11-12', recordedBy: 'Ana Cruz' }]);
  assert.ok(plainForPerson(out).method.notes.includes(rec.words));
  // Ending one point higher reads "above ..., by 1"; still at the low gives no block.
  const shorter = m(run(ctx, 'person_measure_history', { dreamer_id: f.d[2], measure: 'energy', to: '2026-11-12' })).lowestPointAndRecovery;
  assert.deepEqual([shorter.latestAgainstBeforeTheFall, shorter.difference], ['below', -1]);
  assert.match(shorter.words, /is still below the level before the fall, by 1\.$/);
  assert.equal(m(run(ctx, 'person_measure_history', { dreamer_id: f.d[2], measure: 'energy', to: '2026-10-11' })).lowestPointAndRecovery, undefined);
  assert.match(SYSTEM_PROMPT, /copy lowestPointAndRecovery/);
  noPrivate(out);
});

test('r26q16: groups_overview counts and names declined applications, and lists members who applied', () => {
  const out = run(ctx, 'groups_overview', { group_id: ids.acc });
  const r = m(out);
  // Nobody declined: the count is said as 0.
  assert.deepEqual([r.declinedApplications.count, r.declinedApplications.people], [0, []]);
  assert.match(r.declinedApplications.words, /^Declined applications: 0\. Nobody has been turned down for this group\./);
  // Zed applied 19 Nov and was let in 20 Nov; Yara was added directly (the same moment), so she is not listed.
  // Round 28 (r28q13): Zed wrote no note with his application, and that is said.
  assert.deepEqual(r.membersWhoApplied.people, [{ name: 'Zed Alphason', appliedOn: '2026-11-19', letInOn: '2026-11-20', wroteNoNote: true }]);
  assert.deepEqual(r.applicants, [{ name: 'Vee Epsilonas', appliedOn: '2026-12-02' }]);
  const d = plainForPerson(out);
  assert.ok(d.caveats.includes('Declined applications: 0. Nobody has been turned down for this group.'), d.caveats.join(' | '));
  assert.ok(d.caveats.includes('Members who applied and were let in: Zed Alphason (applied 19 Nov 2026 without a note, let in 20 Nov 2026).'));
  assert.match(d.method.data, /Declined applications are counted and named, as the group page lists them; their notes are not shown here\./);
  // One declined: named with both days; the note stays out (it comes only with person_overview about Xan).
  const circle = run(ctx, 'groups_overview', { group_id: ids.circle });
  assert.deepEqual(m(circle).declinedApplications.people, [{ name: 'Xan Gammage', appliedOn: '2026-11-01', declinedOn: '2026-11-03' }]);
  assert.ok(circle.display!.caveats.includes('Declined applications: 1 (Xan Gammage, applied 1 Nov 2026, declined 3 Nov 2026).'));
  assert.ok(!JSON.stringify(circle).includes('R26 DECLINED NOTE'));
  assert.match(SYSTEM_PROMPT, /Never sweep people one by one with person_overview for it/);
  assert.match(SYSTEM_PROMPT, /never say it shows only people still waiting/);
});

test('r26q17/r26q21: a closed survey can still be answered; months not counted after someone left', () => {
  const month = (month: string, state: string, extra: Partial<LedgerMonth> = {}) => ({ month, index: 1, state, amount: 0, availableFrom: null, checks: { oneOnOnes: 0, events: 0, outstandingSurveys: [] }, ...extra }) as unknown as LedgerMonth;
  const survey = { noOneOnOne: false, noEvent: false, outstandingSurveys: ['Mid'] };
  const ledger = { buckets: [{ programId: 1, months: ['2026-08', '2026-09', '2026-10', '2026-11'].map((x) => month(x, 'missed', { reasons: survey })) }], blockingSurveys: [{ surveyId: 1, title: 'Mid', sentAt: '' }] } as unknown as CreditLedger;
  // Credits on: the Mid survey stays in their My surveys after it closes, so it can still be answered.
  const on = missedOnlyForASurvey(ledger, { creditsOn: true })!;
  assert.deepEqual([on.notCountedSoFar, on.recoverableIfAnsweredNow, on.goneForGood], [800, { months: ['2026-11'], credits: 200 }, 600]);
  assert.match(on.canStillAnswer!, /^Mid can still be answered: a survey that counts for Dream Credits stays in the person’s My surveys after it closes/);
  assert.equal(missedOnlyForASurvey(ledger, { creditsOn: false })!.canStillAnswer, undefined);
  // Left on 12 Nov: November and December not counted (not enrolled), each said with the day they left; October counted.
  const left = notCountedAfterLeaving([{ programId: 1, status: 'dropped', endedOn: '2026-11-12' }], [{ programId: 1, months: [month('2026-10', 'earned'), month('2026-11', 'not_counted', { notCountedWhy: 'not_enrolled' }), month('2026-12', 'not_counted', { notCountedWhy: 'not_enrolled' })] }])!;
  assert.deepEqual(left.months, [{ month: '2026-11', why: 'left the programme on 12 Nov 2026' }, { month: '2026-12', why: 'left the programme on 12 Nov 2026' }]);
  assert.match(left.howToUse, /never say “at month end”/);
  assert.equal(notCountedAfterLeaving([{ programId: 1, status: 'enrolled', endedOn: null }], [{ programId: 1, months: [month('2026-12', 'not_counted', { notCountedWhy: 'not_enrolled' })] }]), null);
  // The whole look-up runs, and every person in the month in progress has "so far this month" words.
  const r = m(run(ctx, 'dream_credits', {}));
  for (const p of r.people) if (p.thisMonth) assert.match(p.thisMonth.soFarThisMonth, /^So far this month: /);
  assert.match(SYSTEM_PROMPT, /never present its closed status on the survey list as conflicting with the Dream Credits pages/);
  assert.match(SYSTEM_PROMPT, /never "at month end" for the current month/);
  assert.match(SYSTEM_PROMPT, /While the survey is still unanswered, call those credits "not counted so far", never "lost" or "losing"/);
});

test('r26q18: compare_surveys says who has since left the programme, matched or left out', () => {
  const out = run(ctx, 'compare_surveys', { survey_ids: [f.surveyA, f.surveyB], matched: true });
  const r = m(out);
  // Matched on the hope question: Zed 3 → 6 (+3) and Yara 5 → 5 (0). Yara left on 12 Nov; Zed did not.
  const people = r.questions[0].eachPersonsOwnChange.byPerson;
  assert.deepEqual(people.map((p: any) => [p.name, p.change, p.hasSinceLeftTheProgramme?.endedOn ?? null]), [['Yara Betancourt', 0, '2026-11-12'], ['Zed Alphason', 3, null]]);
  assert.ok(people.every((p: any) => !('userId' in p)));
  // Left out: Xan answered only the first survey; Wilhelmina only the second, and she has since left.
  const leftOut = Object.fromEntries(r.leftOutOfMatch.map((x: any) => [x.name, x.hasSinceLeftTheProgramme?.words ?? null]));
  assert.deepEqual(leftOut, { 'Wilhelmina Deltoro': `12 Nov 2026 from ${programName}, left the company`, 'Xan Gammage': null });
  const d = plainForPerson(out);
  assert.ok(d.caveats.includes(`Yara Betancourt has since left the programme (12 Nov 2026 from ${programName}, left the company); their answers still count here.`), d.caveats.join(' | '));
  assert.ok(d.caveats.includes(`Wilhelmina Deltoro has since left the programme (12 Nov 2026 from ${programName}, left the company); their answers still count here.`));
  assert.match(SYSTEM_PROMPT, /When a matched or left-out person has since left the programme \(hasSinceLeftTheProgramme\), say so beside their name/);
});

test('r26q23: a word search names nobody who shared nothing; the writer-count check reads only counts about writing', () => {
  const plain = m(run(ctx, 'shared_writing', { cohort: {} }));
  const search = run(ctx, 'shared_writing', { cohort: {}, search: 'bakery' });
  const s = m(search);
  // Without a search, the people who shared nothing are named (a small group of 5); with one, only their count is kept.
  assert.ok(Array.isArray(plain.peopleWhoSharedNothingInThisPeriod) && plain.peopleWhoSharedNothingInThisPeriod.length > 0, JSON.stringify(plain.peopleWhoSharedNothingInThisPeriod));
  assert.equal(s.peopleWhoSharedNothingInThisPeriod, plain.peopleWhoSharedNothingInThisPeriod.length);
  assert.ok(plain.caveats.some((c: string) => c.startsWith('No entries on their dreamer page from ')));
  assert.ok(!search.display!.caveats.some((c) => /Nothing shared in writing by|shared nothing in writing|No entries on their dreamer page/.test(c)), search.display!.caveats.join(' | '));
  assert.match(s.notCoveredWords, /every item in notCovered that no other look-up in this answer read \(group application notes and coaches’ one-on-one notes included\)/);
  // "10 dreamers are active" is a status count, not a count of writers.
  const result = { entries: [{ name: 'Alicia Moreno' }], peopleInCohort: 11, peopleWhoShared: 1 };
  assert.deepEqual(writingPeopleCheck('The programme has 10 dreamers active and 1 dropped. Alicia Moreno wrote “Booked the time off”.', [result]).mismatches, []);
  assert.deepEqual(writingPeopleCheck('Time off came up for 3 people: Alicia Moreno.', [result]).mismatches, ['“3 people”']);
  assert.match(SYSTEM_PROMPT, /do not name or quote the people whose entries matched by accident/);
  assert.match(SYSTEM_PROMPT, /never name the people who shared nothing in writing/);
  noPrivate(search);
});

test('r26q05/r26q06/r26q07/r26q20: the prompt carries the round 26 rules', () => {
  for (const rule of [
    // r26q05: a review value is still the owner's KPI value; the app records the days; one neutral clause allowed.
    'never call it "not hers", "isn\'t hers" or "not her own value"',
    'say "the app records only the day each value was logged", never that Ask the data records it',
    '"the logged values may count sessions not recorded in Dream Coach"',
    'do not suggest reasons for the difference',
    // r26q06: private notes only when asked; plain "what came out" questions leave the app check out.
    'Call kpi_reviews with asks_about_private_notes true only when the question asks about a review\'s private notes',
    'leave appCheckSinceReview out unless the question asks what changed since',
    // r26q07: the logged day, never "for the week of"; the app check in the middle, never the closing point.
    'never say a value is "for the week of" or "for the month of" a date',
    'never as its closing point, unless the question asks whether the figures can be trusted',
    // r26q20: what was not read, named once.
    'name once every place not read',
  ]) assert.ok(SYSTEM_PROMPT.includes(rule), `the prompt says: ${rule}`);
});
