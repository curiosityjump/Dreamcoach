/**
 * "Ask the data", evaluation round 23. Every expected figure below is worked out by hand from tests/api/insights-fixture.ts
 * plus the additions in `before`. The clock is fixed at Saturday 5 Dec 2026 12:00 UTC (the Director's own day, offset 0).
 *  - person_overview: programme events (Inspiration Sessions, workshops) are read, and "last seen" covers them (r23q02);
 *  - kpiCountCheck: "on or off target" in the sentence before does not make a count about off-target KPIs; the recheck
 *    talk is taken off the answer (r23q04);
 *  - kpi_values: a monthly value logged at the owner's usual point is not a figure "so far", and a later value logged at
 *    the same early point is read the same way as one set beside a first one-on-one (r23q05);
 *  - kpi_reviews: the app's own one-on-ones since the review, week by week, for a KPI that counts them (r23q08, in
 *    insights-team.test.ts);
 *  - team_top3: every open critical task and whose top 3 it is in (r23q10);
 *  - survey_response_rates: time to answer ranked by median, with one slow answer named (r23q13);
 *  - compare_cohorts: every row small, with every row's number of people; people left out by the filters with their
 *    own change and status; "nobody went down" scoped to the people counted (r23q15, r23q17);
 *  - person_overview: a measure that rose and came back down in the period (r23q20); shared writing labelled by source
 *    (r23q24); one_on_one_gaps labels a later note on a one-on-one and leaves it out of "since" (r23q23);
 *  - the written-date check never reads "November 2026" as 20 Nov and a 26 (r23q21);
 *  - Dream Credits: "paid out" is checked, approved requests say what approved means (r23q22).
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, type DB } from '../../server/db.ts';
import { resetAndSeed } from '../../server/seed.ts';
import * as a from '../../server/insights/analytics.ts';
import { runTool } from '../../server/insights/tools.ts';
import { SYSTEM_PROMPT, askData, kpiCountCheck, paidCheck, unsupportedNumbers, withoutRecheckTalk } from '../../server/insights/ask.ts';
import { scriptedModel, toolTurn, callTool, textTurn } from '../../server/insights/fakeModel.ts';
import { displayForPerson, FOR_THE_AI } from '../../server/insights/forPerson.ts';
import { buildFixture, viewerFor, PRIVATE_TEXT, type Fixture } from './insights-fixture.ts';

const NOW = new Date('2026-12-05T12:00:00.000Z');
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
const noPrivate = (out: unknown) => { for (const t of PRIVATE_TEXT) assert.ok(!JSON.stringify(out).includes(t), t); };

/**
 * Added to the base fixture (Ana Cruz coaches Zed, Yara, Xan; Ben Diaz coaches Wilhelmina and Vee; Zed's last
 * one-on-one is 5 May and his last group session 1 May):
 *  - Programme events in the fixture's programme: Zed attended a workshop "R23 Budgeting" on 17 Sep and an Inspiration
 *    Session "R23 Family dreams" on 10 Nov; a third event on 20 Dec (after today) lists him too and must not count.
 *  - "R23 Energy" on Ben's caseload, joined 5 Jan. One-on-ones with Ben on 4 Oct and 29 Nov. Energy 6 (4 Oct, in that
 *    one-on-one), 7 (30 Oct), 6 (29 Nov, in that one-on-one); a note on the 29 Nov rating written on 30 Nov; a journal
 *    entry on 1 Dec. Satisfaction 5 (1 Sep) and 6 (1 Nov).
 *  - "R23 Newcomer" on Ben's caseload, joined 3 Oct, first one-on-one 16 Oct (13 days). Ben's KPI "Days to first
 *    session" (monthly, lower is better, target 7): 12 on 3 Sep, 10 on 4 Oct, 9 on 3 Nov, 8 on 1 Dec.
 *  - Projects: "R23 project" with an urgent task "R23 guest speaker" (Ana, deadline 2 Dec, in nobody's top 3), a high
 *    task "R23 room" (Ben, in Ben's top 3 at #1) and a normal task with a passed target.
 *  - Survey "R23 speed" (closed, sent 1 Jun) to four Northside people: answers after 3, 3, 3 and 90 days.
 */
before(() => {
  db = openDatabase(':memory:');
  resetAndSeed(db);
  f = buildFixture(db);
  ctx = { db, viewer: viewerFor(db, f.director), now: NOW };
  const [ana, ben] = [f.coach1, f.coach2];
  const program = (db.prepare('SELECT program_id FROM dreamers WHERE id = ?').get(f.d[0]) as { program_id: number }).program_id;
  const newUser = (name: string) => Number(db.prepare(`INSERT INTO users (email, password_hash, name, role, created_at, views, is_demo) VALUES (?, 'x', ?, 'dreamer', ?, '["dreamer"]', 0)`).run(`${name.toLowerCase().replace(/[^a-z0-9]+/g, '.')}@fixture.test`, name, at('2026-01-05')).lastInsertRowid);
  const users: Record<string, number> = {};
  const newDreamer = (name: string, coach: number, joined: string) => {
    users[name] = newUser(name);
    return Number(db.prepare(`INSERT INTO dreamers (user_id, coach_user_id, program_id, status, joined_on, about) VALUES (?, ?, ?, 'active', ?, '')`).run(users[name], coach, program, joined).lastInsertRowid);
  };
  const oneOnOne = (d: number, coach: number, day: string) => Number(db.prepare(`INSERT INTO coaching_sessions (dreamer_id, coach_user_id, status, occurred_at, completed_at, notes, focus, created_at, updated_at) VALUES (?, ?, 'completed', ?, ?, '', '', ?, ?)`).run(d, coach, at(day), at(day, '16:00:00'), at(day), at(day)).lastInsertRowid);

  // Programme events.
  const event = (title: string, kind: string, day: string, who: number[]) => {
    const id = Number(db.prepare(`INSERT INTO program_events (program_id, title, kind, starts_at, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(program, title, kind, at(day, '17:00:00'), f.director, at('2026-08-01'), at('2026-08-01')).lastInsertRowid);
    for (const u of who) db.prepare('INSERT INTO program_event_attendance (event_id, user_id, recorded_by, recorded_at) VALUES (?, ?, ?, ?)').run(id, u, f.director, at(day, '19:00:00'));
  };
  event('R23 Budgeting', 'workshop', '2026-09-17', [f.users[0]!]);
  event('R23 Family dreams', 'inspiration', '2026-11-10', [f.users[0]!]);
  event('R23 Later', 'inspiration', '2026-12-20', [f.users[0]!]);

  // R23 Energy.
  ids.energy = newDreamer('R23 Energy', ben, '2026-01-05');
  const eUser = users['R23 Energy']!;
  const oct4 = oneOnOne(ids.energy, ben, '2026-10-04'); const nov29 = oneOnOne(ids.energy, ben, '2026-11-29');
  let rid = 923_000_000;
  const rate = (category: string, day: string, value: number, session: number | null) => Number(db.prepare(`INSERT INTO ratings (id, dreamer_id, category, value, occurred_at, source, session_id, check_in_id, recorded_by, is_private, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'session', ?, NULL, ?, 0, ?, ?)`)
    .run(++rid, ids.energy, category, value, at(day), session, ben, at(day), at(day)).lastInsertRowid);
  rate('energy', '2026-10-04', 6, oct4); rate('energy', '2026-10-30', 7, null); const nov29Energy = rate('energy', '2026-11-29', 6, nov29);
  rate('satisfaction', '2026-09-01', 5, null); rate('satisfaction', '2026-11-01', 6, null);
  db.prepare(`INSERT INTO journal_entries (id, dreamer_id, body, occurred_at, is_private, source, session_id, rating_id, category, author_id, created_at, updated_at) VALUES (?, ?, 'R23 tired after the trip', ?, 0, 'self', ?, ?, 'energy', ?, ?, ?)`)
    .run(++rid, ids.energy, at('2026-11-29'), nov29, nov29Energy, eUser, at('2026-11-30'), at('2026-11-30'));
  db.prepare(`INSERT INTO journal_entries (id, dreamer_id, body, occurred_at, is_private, source, author_id, created_at, updated_at) VALUES (?, ?, 'R23 a quiet weekend', ?, 0, 'self', ?, ?, ?)`)
    .run(++rid, ids.energy, at('2026-12-01'), eUser, at('2026-12-01'), at('2026-12-01'));

  // R23 Newcomer and Ben's KPI.
  ids.newcomer = newDreamer('R23 Newcomer', ben, '2026-10-03');
  oneOnOne(ids.newcomer, ben, '2026-10-16');
  const kpi = Number(db.prepare(`INSERT INTO kpis (user_id, role, name, description, unit, direction, target, cadence, created_by, created_at, updated_at) VALUES (?, 'coach', 'Days to first session', '', 'days', 'down', 7, 'monthly', ?, ?, ?)`).run(ben, ben, at('2026-08-30'), at('2026-08-30')).lastInsertRowid);
  for (const [day, v] of [['2026-09-03', 12], ['2026-10-04', 10], ['2026-11-03', 9], ['2026-12-01', 8]] as [string, number][]) db.prepare(`INSERT INTO kpi_entries (kpi_id, value, note, occurred_at, source, created_by, created_at) VALUES (?, ?, '', ?, 'self', ?, ?)`).run(kpi, v, at(day), ben, at(day));
  ids.days = kpi;

  // Team project with an urgent task in nobody's top 3.
  const project = Number(db.prepare(`INSERT INTO projects (name, org_id, is_demo, created_by, created_at) VALUES ('R23 project', NULL, 0, ?, ?)`).run(f.director, at('2026-11-01')).lastInsertRowid);
  const col = Number(db.prepare(`INSERT INTO project_columns (project_id, name, position, is_done) VALUES (?, 'To do', 0, 0)`).run(project).lastInsertRowid);
  const task = (title: string, who: number, due: string, kind: string, priority: string) => Number(db.prepare(`INSERT INTO tasks (project_id, column_id, title, description, assignee_id, due_on, due_kind, priority, labels, checklist, position, created_by, created_at, updated_at) VALUES (?, ?, ?, '', ?, ?, ?, ?, '[]', '[]', 0, ?, ?, ?)`)
    .run(project, col, title, who, due, kind, priority, f.director, at('2026-11-01'), at('2026-11-01')).lastInsertRowid);
  task('R23 guest speaker', ana, '2026-12-02', 'deadline', 'urgent');
  const room = task('R23 room', ben, '2026-12-20', 'target', 'high');
  task('R23 flyers', ben, '2026-11-20', 'target', 'normal');
  db.prepare('INSERT INTO team_priorities (user_id, task_id, rank, updated_at) VALUES (?, ?, 1, ?)').run(ben, room, at('2026-11-02'));

  // Survey "R23 speed": sent 1 Jun to four Northside people (Zed, Yara, Xan, Wilhelmina); answered 3, 3, 3 and 90 days later.
  const sid = Number(db.prepare(`INSERT INTO surveys (title, description, status, anonymous, is_demo, created_by, created_at, updated_at, sent_at, closed_at) VALUES ('R23 speed', '', 'closed', 0, 0, ?, ?, ?, ?, ?)`).run(f.director, at('2026-06-01'), at('2026-06-01'), at('2026-06-01'), at('2026-09-30')).lastInsertRowid);
  const qid = Number(db.prepare(`INSERT INTO survey_questions (survey_id, position, type, prompt, options, required, qkey, config) VALUES (?, 0, 'scale', 'How is it going?', '[]', 0, 'q1', '{"min":0,"max":10}')`).run(sid).lastInsertRowid);
  ([[0, '2026-06-04'], [1, '2026-06-04'], [2, '2026-06-04'], [3, '2026-08-30']] as [number, string][]).forEach(([i, day]) => {
    db.prepare('INSERT INTO survey_recipients (survey_id, user_id, org_id, sent_at, submitted_at) VALUES (?, ?, ?, ?, ?)').run(sid, f.users[i], f.org1, at('2026-06-01'), at(day));
    db.prepare('INSERT INTO survey_answers (survey_id, question_id, user_id, value) VALUES (?, ?, ?, ?)').run(sid, qid, f.users[i], '7');
  });
  ids.speed = sid;
});
after(() => db.close());

test('r23q02: person_overview reads programme events, and "last seen" covers them', () => {
  const out = run(ctx, 'person_overview', { dreamer_id: f.d[0] });
  const r = m(out);
  // One-on-ones and group sessions: the last is the 5 May one-on-one (the 1 May Finish line is earlier).
  assert.deepEqual(r.lastTimeInASession, { on: '2026-05-05', kind: 'one-on-one' });
  // Programme events up to today: 17 Sep workshop and 10 Nov Inspiration Session; the 20 Dec one is after today.
  assert.equal(r.programmeEvents.attended, 2);
  assert.deepEqual(r.lastProgrammeEvent, { on: '2026-11-10', title: 'R23 Family dreams', kind: 'Inspiration Session' });
  assert.deepEqual(r.lastSeenAnyKind, { on: '2026-11-10', kind: 'programme event (Inspiration Session: “R23 Family dreams”)' });
  const d = plainForPerson(out);
  assert.ok(d.caveats.includes('Last one-on-one or group session: 5 May 2026, a one-on-one.'), d.caveats.join(' | '));
  assert.ok(d.caveats.includes('Last programme event attended: 10 Nov 2026, Inspiration Session “R23 Family dreams”.'), d.caveats.join(' | '));
  assert.ok(d.caveats.includes('Most recent one-on-one, group session or programme event: 10 Nov 2026, a programme event (Inspiration Session: “R23 Family dreams”).'), d.caveats.join(' | '));
  assert.match(out.display!.method.data, /the Dream Credits programme page/);
  // With a period: the two events since 1 Aug, by name and day.
  const p = m(run(ctx, 'person_overview', { dreamer_id: f.d[0], from: '2026-08-01' }));
  assert.deepEqual(p.programmeEvents.inThePeriod.events, [{ on: '2026-09-17', title: 'R23 Budgeting', kind: 'Workshop' }, { on: '2026-11-10', title: 'R23 Family dreams', kind: 'Inspiration Session' }]);
  const row = run(ctx, 'person_overview', { dreamer_id: f.d[0], from: '2026-08-01' }).display!.table.rows.find((x) => x[0] === 'Programme events attended')!;
  assert.equal(row[1], '2 events since 1 Aug 2026: Workshop “R23 Budgeting” 17 Sep 2026; Inspiration Session “R23 Family dreams” 10 Nov 2026; 2 in all');
  noPrivate(out);
  assert.match(SYSTEM_PROMPT, /Say "any session" or "last seen" only from lastSeenAnyKind, and call it the last time they were seen at a session or event, never "contact of any kind"/);
});

test('r23q04: "on or off target" in the sentence before is not about the off-target KPIs; recheck talk is taken off', () => {
  // Three quarterly KPIs, all logged this quarter (one off target); a monthly one off target and logged; a weekly one off
  // target and not logged this week; one more monthly on target. Off target: q1, m1, w1.
  const k = (kpiId: number, status: string, cadence: string, logged: boolean) => ({ kpiId, status, owner: 'Maya Thompson', cadence, ...(logged ? { currentPeriod: { valueLoggedThisPeriod: { value: 1 } } } : { currentPeriod: {} }) });
  const results = [{ kpiCount: 6, summary: {}, byPerson: [], kpis: [k(1, 'Off target', 'quarterly', true), k(2, 'On target', 'quarterly', true), k(3, 'On target', 'quarterly', true), k(4, 'Off target', 'monthly', true), k(5, 'On target', 'monthly', true), k(6, 'Off target', 'weekly', false)] }];
  // All KPIs, quarterly: 3 of 3 logged this quarter. Before round 23 "on or off target" in the sentence before made this
  // a count of off-target KPIs (1 quarterly, 2 with monthly), so 3 was flagged.
  const ok = kpiCountCheck("The month isn't over for any of them, on or off target. For quarterly KPIs (1 Oct to 31 Dec), 3 of 3 were logged this quarter.", results)!;
  assert.deepEqual(ok.fresh, []);
  // A count that really is about the off-target KPIs is still checked: 1 quarterly, 2 with monthly, never 3.
  const bad = kpiCountCheck('Of the off-target KPIs, 3 were logged this quarter.', results)!;
  assert.deepEqual(bad.fresh, ['“3 were logged this quarter”']);
  assert.equal(withoutRecheckTalk('I checked the figures again, and "3 were logged this quarter" was right. I\'ve rewritten the answer.\n\nMaya has 6 KPIs.'), 'Maya has 6 KPIs.');
  // An answer that opens with what it looked at is left alone.
  const plain = 'I looked at Maya’s figures since the review.\n\nAll 6 are logged.';
  assert.equal(withoutRecheckTalk(plain), plain);
});

test('r23q04: the server’s recheck prompt asks for the answer only, and talk about the check is taken off', async () => {
  const model = scriptedModel([
    toolTurn(callTool('dream_credits', {})),
    textTurn('Zed’s request was paid out on 20 Jun.'),
    textTurn('I checked the answer again and corrected it.\n\nZed’s request of 100 is waiting for your decision.'),
  ]);
  const ans = await askData(db, ctx.viewer, model, { question: 'What is happening with Dream Credits requests?' }, { now: NOW });
  assert.equal(ans.answer, 'Zed’s request of 100 is waiting for your decision.');
  const recheck = model.requests[2]!.messages.at(-1)!;
  assert.match(JSON.stringify(recheck.content), /never paid, paid out or disbursed/);
  assert.match(JSON.stringify(recheck.content), /Reply with only the answer for the Director: do not mention this check/);
  assert.ok(!ans.notes.some((n) => /not whether it was paid/.test(n)), ans.notes.join(' | '));
});

test('r23q22: "paid" is flagged unless the sentence says payment is outside the app; approved says what it means', () => {
  assert.deepEqual(paidCheck('400 of those were paid out through his request, approved on 24 Aug.'), ['“paid out”']);
  assert.deepEqual(paidCheck('It was approved on 24 Aug. HR pays through payroll outside the app, so whether it was paid is not recorded.'), []);
  assert.deepEqual(paidCheck('The request was approved on 24 Aug.'), []);
  const out = run(ctx, 'dream_credits', { dreamer_id: f.d[0] });
  const d = plainForPerson(out);
  assert.ok(d.method.notes.includes('Approved means the Director approved the request. HR pays through payroll outside the app, so the app does not record payments.'));
  // One person: the filter names them, not "everyone".
  assert.deepEqual(out.display!.method.filters.slice(1), ['Dreamer: Zed Alphason']);
  assert.deepEqual(m(out).across.returnedRequests, []);
});

test('r23q21: "November 2026" is a month and a year, never 20 Nov and a 26', () => {
  assert.deepEqual(unsupportedNumbers('For both, August to November 2026 were missed, and May 2026 too.', 'Who missed credits?', [], [], ['2026-11-20', '2026-05-20']), []);
  // A real "20 Nov" is still taken out as a known date, and an unknown figure is still flagged.
  assert.deepEqual(unsupportedNumbers('Sent on Nov 20, with 37 answers.', 'q', [], [], ['2026-11-20']), [37]);
});

test('r23q05: a monthly value at the owner’s usual point is not a figure "so far"; later early values read the same way', () => {
  const out = run(ctx, 'kpi_values', { kpi_id: ids.days, from: '2026-09-01', sets_beside_the_app: true });
  const r = m(out);
  // 1 Dec is day 1 of December; the earlier values were logged on days 3, 4 and 3: within 3 days, so the usual point.
  const v = r.currentPeriod.valueLoggedThisPeriod;
  assert.deepEqual([v.value, v.on, v.loggedAtTheUsualPointInThePeriod, v.figureSoFarFor], [8, '2026-12-01', true, undefined]);
  assert.doesNotMatch(v.words, /not over yet/);
  // Round 26 (r26q03): at the owner's usual point, which is the start of the month, so it may be November's figure.
  assert.match(v.words, /never call it this month’s figure “so far”/);
  assert.match(v.words, /so it may be the figure for Nov 2026/);
  assert.equal(v.loggedAtTheStartOfThePeriod, true);
  assert.match(r.currentPeriod.words, /its value is already logged, at the owner’s usual point in the month$/);
  // R23 Newcomer: joined 3 Oct, first one-on-one 16 Oct (13 days), the only one in October. Set beside it: the 9 logged
  // on 3 Nov (early in November, so it may cover October); the 10 on 4 Oct came before the one-on-one. The 8 on 1 Dec is
  // at the same early point in its month, so it may likewise cover November.
  const fo = r.firstOneOnOnesInTheApp;
  assert.deepEqual(fo.setBesideTheLoggedValues.map((c: any) => [c.name, c.period, c.daysToFirstOneOnOne, c.loggedValuesThatMayCoverIt]), [['R23 Newcomer', 'Oct 2026', 13, [{ on: '2026-11-03', value: 9 }]]]);
  assert.deepEqual(fo.laterValuesAtTheSameEarlyPoint.values, [{ on: '2026-12-01', value: 8, mayCover: 'Nov 2026' }]);
  const d = plainForPerson(out);
  assert.ok(d.caveats.includes('Logged at the same early point in its month: the 8 days logged on 1 Dec 2026 may likewise cover Nov 2026. What span a logged value measures is not recorded.'), d.caveats.join(' | '));
});

test('r23q10: team_top3 names every open critical task and whose top 3 it is in', () => {
  const r = m(run(ctx, 'team_top3', {}));
  assert.deepEqual(r.criticalNotInAnyTop3, ['R23 guest speaker']);
  assert.deepEqual(r.criticalOpenTasks.map((t: any) => [t.title, t.with, t.date, t.dateKind, t.inTopThreeOf]), [['R23 guest speaker', 'Ana Cruz', '2026-12-02', 'deadline', []]]);
  assert.equal(r.criticalOpenTasksInWords, 'The only open critical task is “R23 guest speaker” (R23 project, with Ana Cruz, deadline 2 Dec 2026, missed 3 days ago; in nobody’s top 3). Only these are urgent (critical); other tasks, passed targets and deadlines are not.');
  assert.match(SYSTEM_PROMPT, /Use "urgent" or "critical" only for tasks whose priority is critical \(urgent\), in headings and body text alike/);
});

test('r23q13: time to answer is ranked by median, and one slow answer is named', () => {
  const out = run(ctx, 'survey_response_rates', {});
  const r = m(out).acrossAllSurveys;
  // Northside's answers: the base fixture's six (Zed, Yara, Xan on "Fixture: before"; Zed, Yara, Wilhelmina on "Fixture:
  // after") were each sent at 15:00 and submitted at 18:00 the same day (0.125 days); "R23 speed" adds 3, 3, 3 and 90
  // days. Ten answers: mean (0.75 + 9 + 90) / 10 = 9.975 → 10; median of 0.125 and 0.125 → 0.1; without the 90-day
  // answer, 9.75 / 9 = 1.08 → 1.1. Southside's only invitee did not answer.
  const north = r.timeToAnswerByOrg.orgs.find((o: any) => o.org === 'Northside Fixture');
  assert.deepEqual([north.answers, north.medianDays, north.averageDays, north.longestWait], [10, 0.1, 10, { days: 90, survey: 'R23 speed', person: 'Wilhelmina Deltoro' }]);
  assert.equal(north.outlierNote, 'Northside Fixture’s average of 10 days rests partly on one answer that took 90 days (Wilhelmina Deltoro, “R23 speed”); without it the average is 1.1 days, and the median is 0.1 days.');
  assert.match(r.timeToAnswerByOrg.words, /Rank orgs by medianDays, never by the average alone/);
  const d = plainForPerson(out);
  assert.ok(d.caveats.some((c: string) => c.includes('rests partly on one answer that took 90 days (Wilhelmina Deltoro, “R23 speed”)')), d.caveats.join(' | '));
});

test('r23q15, r23q17: every row small with every row’s size; who the filters left out, with their own change', () => {
  // Satisfaction, first to latest, by coach. Ana: Zed 4 → 9 (+5), Yara 5 → 5 (0; the private 10 is never read), Xan 6 → 4
  // (-2): +1.00 over 3 people. Ben: R23 Energy 5 → 6 (+1) over 1 person (Wilhelmina has one value, Vee none).
  const all = m(run(ctx, 'compare_cohorts', { measure: 'satisfaction', by: 'coach', mode: 'change_first_to_last' }));
  assert.equal(all.everyRowIsSmallInWords.sentence, 'Every row is small (people with a value): Ben Diaz 1, Ana Cruz 3. Rows of fewer than 3 (Ben Diaz) are too small to set beside the others, which is why a “highest” among the rest leaves them out.');
  // Leaving Xan out: Ana is Zed +5 and Yara 0, +2.50 over 2. Xan is named with his own change and nobody counted fell.
  const out = run(ctx, 'compare_cohorts', { measure: 'satisfaction', by: 'coach', mode: 'change_first_to_last', exclude_dreamer_ids: [f.d[2]] });
  const r = m(out);
  const ana = r.rows.find((x: any) => x.name === 'Ana Cruz');
  assert.deepEqual([ana.meanChange, ana.peopleWithBothValues], [2.5, 2]);
  assert.deepEqual(ana.leftOutByFilters, [{ name: 'Xan Gammage', why: 'left out on request', statusNow: 'active', ownFirstToLatest: { first: 6, latest: 4, change: -2 } }]);
  const d = plainForPerson(out);
  const all2 = [...d.caveats, ...d.method.notes];
  assert.ok(all2.some((c: string) => c.includes('Xan Gammage (left out on request; own value 6 to 4, -2.00)')), all2.join(' | '));
  assert.ok(all2.includes('Among the people counted, those whose own value went down from first to latest: nobody. With everyone in, also down: Xan Gammage (Ana Cruz, 6 to 4; left out by the filters).'), all2.join(' | '));
  // With everyone in, Ana (+1.0) and Ben (+1.0) are level; with Xan out, Ana is above: the start and end are given too, at
  // the table's precision (one decimal here).
  assert.ok(all2.some((c: string) => c.includes('With everyone in: Ana Cruz 5.0 to 6.0 (+1.0, 3 people); Ben Diaz 5.0 to 6.0 (+1.0, 1 person).')), all2.join(' | '));
  assert.match(SYSTEM_PROMPT, /When filters left people out, a "nobody went down" or "everyone rose" holds only for the people counted/);
});

test('r23q20, r23q24: a measure back where it started in the period; writing labelled by where it was written', () => {
  const out = run(ctx, 'person_overview', { dreamer_id: ids.energy, from: '2026-10-01' });
  const r = m(out);
  // Energy in the period: 6 (4 Oct), 7 (30 Oct), 6 (29 Nov): level first to latest, and a fall.
  assert.deepEqual(r.roseThenFellBackInThePeriod.measures, ['Energy 6 (4 Oct 2026) to 7 (30 Oct 2026) to 6 (29 Nov 2026): back where it started in the period, so it is level first to latest and also fell.']);
  // The last 30 days (from 5 Nov): the journal entry of 1 Dec and the note on the 29 Nov rating, written 30 Nov.
  assert.deepEqual(r.recentSharedWriting.latest.map((x: any) => [x.on, x.kindOfEntry]), [['2026-12-01', 'journal entry'], ['2026-11-30', 'note on a rating']]);
  assert.match(SYSTEM_PROMPT, /Call a piece of writing by its source \(a journal entry, a note on a rating in a check-in, a note on dream progress\)/);
  assert.match(SYSTEM_PROMPT, /seven held or rose, though Energy came back down to 6/);
});

test('r23q23: a note written later on a one-on-one is not "since" it; no usual-gap note when the table has no such column', () => {
  const out = run(ctx, 'one_on_one_gaps', { order: 'name', coach_id: f.coach2 });
  const r = m(out);
  // Round 27 (r27q23): the list by name carries no activity since; the list by gap does, with the same rule.
  const e = m(run(ctx, 'one_on_one_gaps', { coach_id: f.coach2 })).people.find((p: any) => p.name === 'R23 Energy');
  assert.equal(r.people.find((p: any) => p.name === 'R23 Energy').everythingOfTheirOwnSince, undefined);
  // Last one-on-one 29 Nov. The note on its rating, written 30 Nov, belongs to it; the 1 Dec entry is the only thing since.
  assert.equal(e.lastOneOnOneOn, '2026-11-29');
  assert.deepEqual(e.everythingOfTheirOwnSince.checkInsAndWrittenEntries, { count: 1, list: [{ on: '2026-12-01', kind: 'reflection' }] });
  const d = plainForPerson(out);
  assert.ok(!d.caveats.some((c: string) => /usual gap|too little history/i.test(c)), d.caveats.join(' | '));
  assert.ok(d.caveats.includes('Gaps are calendar days between completed one-on-ones.'));
  // Ordered by days past the usual gap, the table has that column, so the note explains it.
  const ranked = plainForPerson(run(ctx, 'one_on_one_gaps', { coach_id: f.coach2 }));
  assert.ok(ranked.caveats.some((c: string) => /A person’s usual gap is the median/.test(c)), ranked.caveats.join(' | '));
});

test('the prompt carries the round 23 rules', () => {
  assert.match(SYSTEM_PROMPT, /a step of one or two points between a few values is not a trend/);
  assert.match(SYSTEM_PROMPT, /give each reviewed KPI's appCheckSinceReview beside its self-logged values/);
  assert.match(SYSTEM_PROMPT, /On time to answer, rank by the median \(medianDays\)/);
  assert.match(SYSTEM_PROMPT, /everyRowIsSmallInWords lists them all/);
  assert.match(SYSTEM_PROMPT, /Will someone stay, quit, keep going or succeed: Ask the data makes no predictions/);
});
