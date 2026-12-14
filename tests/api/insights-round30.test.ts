/**
 * "Ask the data", evaluation round 30. Every expected figure below is worked out by hand from tests/api/insights-fixture.ts
 * plus the additions in `before`. The clock is fixed at Monday 7 Dec 2026 12:00 UTC (the Director's own day, offset 0).
 *  - person_overview and one_on_one_gaps: someone who left the programme is given with the day and the reason recorded;
 *    "no reason recorded" only for a status with no leaving record (r30q02);
 *  - kpi_values: without sets_beside_the_app the app's first one-on-ones are held back (no dreamer named), and an answer
 *    that still checks values against them is sent back once (r30q05);
 *  - kpi_reviews: every value logged since the review, "the same" only at the latest value said so, a counting sentence
 *    that names what each KPI is compared with, "off target going into the review" (r30q07);
 *  - team_top3: the Director asking is "you", with tasks no one has and passed dates in nobody's top 3 (r30q10);
 *  - dream_credits: the months an unanswered survey still holds up, approved totals with their days (r30q13), one row
 *    per programme and one coach's dreamers (r30q22);
 *  - shared_writing: "no entries on their dreamer page", and someone who left given with the day (r30q19);
 *  - the prompt rules for all of the above, and r30q18's series wording and r30q24's "gone quiet" premise.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, type DB } from '../../server/db.ts';
import { resetAndSeed } from '../../server/seed.ts';
import * as a from '../../server/insights/analytics.ts';
import { runTool } from '../../server/insights/tools.ts';
import { SYSTEM_PROMPT, askData, firstOneOnOneAuditCheck } from '../../server/insights/ask.ts';
import { sinceReviewCount } from '../../server/insights/teamData.ts';
import { missedOnlyForASurvey } from '../../server/insights/creditsData.ts';
import { callTool, scriptedModel, textTurn, toolTurn } from '../../server/insights/fakeModel.ts';
import { displayForPerson, FOR_THE_AI } from '../../server/insights/forPerson.ts';
import { buildFixture, viewerFor, type Fixture } from './insights-fixture.ts';
import type { CreditLedger } from '../../shared/credits.ts';

const NOW = new Date('2026-12-07T12:00:00.000Z');
let db: DB; let f: Fixture; let ctx: a.Ctx;
const ids: Record<string, number> = {};

const run = (c: a.Ctx, name: string, input: unknown) => { const r = runTool(c, name, input); assert.ok(r.ok, JSON.stringify(r.forModel)); return r; };
const m = (r: { forModel: unknown }) => JSON.parse(JSON.stringify(r.forModel)) as any;
const at = (day: string, time = '15:00:00') => `${day}T${time}.000Z`;
const plainForPerson = (out: { display: any }) => {
  const d = displayForPerson(out.display) as { caveats: string[]; method: { notes: string[]; data: string; people: string; filters: string[] }; table: { columns: string[]; rows: unknown[][] } };
  for (const t of [...d.caveats, ...d.method.notes]) assert.doesNotMatch(t, FOR_THE_AI, t);
  return d;
};

/**
 * Added to the base fixture (Ana Cruz coaches Zed, Yara, Xan; Ben Diaz coaches Wilhelmina and Vee; Dana Fixture is the
 * Director asking; Zed has credits on in "Dream Program"):
 *  - R30 Leaver (Ana's dreamers, joined 3 Apr 2026, dropped): left Dream Program on 12 Nov 2026, left the company; one
 *    one-on-one with Ana on 15 Oct. R30 Paused (Ana's dreamers, paused, no leaving record).
 *  - Org "R30 Circle": R30 Writer (wrote an entry on 20 Nov), R30 Leaver and R30 Quiet (no entries).
 *  - Ben's monthly "R30 Days to first session" (lower is better, target 7): 12 (1 Sep), 10 (2 Oct), 9 (1 Nov), 8 (1 Dec).
 *    R30 Newcomer joined as one of Ben's dreamers on 3 Oct, first one-on-one 16 Oct (13 days).
 *  - Ana's KPIs reviewed by Dana on Fri 13 Nov (completed 10:30), nothing recorded in the review for either:
 *    "R30 notes within 24h" (%, target 90): 92 (2 Nov), then 95 (20 Nov), 90 (27 Nov), 92 (4 Dec): the same at the latest
 *    value, after values that moved. "R30 check-ins" (%, target 80): 74 (3 Nov), then 83 (1 Dec): better, and on target
 *    for the first time.
 *  - Project "R30 evening": "R30 Draft the programme" (Dana, target 10 Dec), "R30 Book the room" (Ana, deadline 7 Dec),
 *    "R30 Choose a speaker" (Dana, deadline 2 Dec, critical), "R30 Confirm pairs" (Ben, target 30 Nov), "R30 Invite
 *    families" (no one, target 19 Dec, nice to have). Dana's top 3: #1 Draft, #2 Book; Ana's: #1 Book.
 *  - A second programme for Zed, "R30 earlier programme" (2025, completed), with 600 added by hand; an approved request
 *    of Zed's for 50 (requested 10 Jun, approved 12 Jun).
 */
before(() => {
  db = openDatabase(':memory:');
  resetAndSeed(db);
  f = buildFixture(db);
  ctx = { db, viewer: viewerFor(db, f.director), now: NOW };
  const [ana, ben] = [f.coach1, f.coach2];
  const program = (db.prepare('SELECT program_id FROM dreamers WHERE id = ?').get(f.d[0]) as { program_id: number }).program_id;
  const users: Record<string, number> = {};
  const newDreamer = (name: string, coach: number, joined: string, status = 'active') => {
    users[name] = Number(db.prepare(`INSERT INTO users (email, password_hash, name, role, created_at, views, is_demo) VALUES (?, 'x', ?, 'dreamer', ?, '["dreamer"]', 0)`).run(`${name.toLowerCase().replace(/[^a-z0-9]+/g, '.')}@fixture.test`, name, at('2026-01-05')).lastInsertRowid);
    return Number(db.prepare(`INSERT INTO dreamers (user_id, coach_user_id, program_id, status, joined_on, about) VALUES (?, ?, ?, ?, ?, '')`).run(users[name], coach, program, status, joined).lastInsertRowid);
  };
  const oneOnOne = (d: number, coach: number, day: string) => db.prepare(`INSERT INTO coaching_sessions (dreamer_id, coach_user_id, status, occurred_at, completed_at, notes, focus, created_at, updated_at) VALUES (?, ?, 'completed', ?, ?, '', '', ?, ?)`).run(d, coach, at(day), at(day, '16:00:00'), at(day), at(day));

  // r30q02: one who left the programme, one paused.
  ids.leaver = newDreamer('R30 Leaver', ana, '2026-04-03', 'dropped');
  db.prepare(`INSERT INTO program_enrollments (user_id, program_id, status, started_on, ended_on, drop_reason, drop_note, credits_on, created_by, created_at, updated_at) VALUES (?, ?, 'dropped', '2026-04-03', '2026-11-12', 'left_company', '', 0, ?, ?, ?)`).run(users['R30 Leaver'], program, f.director, at('2026-04-03'), at('2026-11-12'));
  oneOnOne(ids.leaver, ana, '2026-10-15');
  ids.paused = newDreamer('R30 Paused', ana, '2026-04-03', 'paused');

  // r30q19: a small org.
  ids.writer = newDreamer('R30 Writer', ana, '2026-04-03');
  ids.quiet = newDreamer('R30 Quiet', ana, '2026-04-03');
  ids.circle = Number(db.prepare('INSERT INTO orgs (name, is_demo, created_at) VALUES (?, 0, ?)').run('R30 Circle', at('2026-01-01')).lastInsertRowid);
  for (const n of ['R30 Writer', 'R30 Leaver', 'R30 Quiet']) db.prepare('INSERT INTO org_members (org_id, user_id, created_at) VALUES (?, ?, ?)').run(ids.circle, users[n], at('2026-01-05'));
  db.prepare(`INSERT INTO journal_entries (id, dreamer_id, body, occurred_at, is_private, source, dream_id, author_id, created_at, updated_at) VALUES (930000001, ?, 'R30 a decent week', ?, 0, 'self', NULL, ?, ?, ?)`).run(ids.writer, at('2026-11-20'), users['R30 Writer'], at('2026-11-20'), at('2026-11-20'));

  // KPIs.
  const kpi = (owner: number, name: string, unit: string, direction: string, target: number, created: string) => Number(db.prepare(`INSERT INTO kpis (user_id, role, name, description, unit, direction, target, cadence, created_by, created_at, updated_at) VALUES (?, 'coach', ?, '', ?, ?, ?, 'monthly', ?, ?, ?)`).run(owner, name, unit, direction, target, owner, at(created), at(created)).lastInsertRowid);
  const entry = (k: number, owner: number, day: string, v: number) => db.prepare(`INSERT INTO kpi_entries (kpi_id, value, note, occurred_at, source, review_id, created_by, created_at) VALUES (?, ?, '', ?, 'self', NULL, ?, ?)`).run(k, v, at(day), owner, at(day));
  ids.days = kpi(ben, 'R30 Days to first session', 'days', 'down', 7, '2026-08-30');
  for (const [day, v] of [['2026-09-01', 12], ['2026-10-02', 10], ['2026-11-01', 9], ['2026-12-01', 8]] as const) entry(ids.days, ben, day, v);
  ids.newcomer = newDreamer('R30 Newcomer', ben, '2026-10-03');
  oneOnOne(ids.newcomer, ben, '2026-10-16');
  ids.notes = kpi(ana, 'R30 notes within 24h', '%', 'up', 90, '2026-10-01');
  ids.checkIns = kpi(ana, 'R30 check-ins', '%', 'up', 80, '2026-10-01');
  entry(ids.notes, ana, '2026-11-02', 92); entry(ids.checkIns, ana, '2026-11-03', 74);
  ids.review = Number(db.prepare(`INSERT INTO kpi_reviews (subject_user_id, director_user_id, status, notes, private_notes, commitments, started_at, completed_at) VALUES (?, ?, 'completed', '', '', '[]', ?, ?)`).run(ana, f.director, at('2026-11-13', '09:30:00'), at('2026-11-13', '10:30:00')).lastInsertRowid);
  for (const k of [ids.notes, ids.checkIns]) db.prepare(`INSERT INTO kpi_review_items (review_id, kpi_id, comment) VALUES (?, ?, '')`).run(ids.review, k);
  entry(ids.notes, ana, '2026-11-20', 95); entry(ids.notes, ana, '2026-11-27', 90); entry(ids.notes, ana, '2026-12-04', 92);
  entry(ids.checkIns, ana, '2026-12-01', 83);

  // Team tasks.
  const project = Number(db.prepare(`INSERT INTO projects (name, org_id, is_demo, created_by, created_at) VALUES ('R30 evening', NULL, 0, ?, ?)`).run(f.director, at('2026-11-01')).lastInsertRowid);
  const todo = Number(db.prepare(`INSERT INTO project_columns (project_id, name, position, is_done) VALUES (?, 'To do', 0, 0)`).run(project).lastInsertRowid);
  const task = (title: string, assignee: number | null, due: string, kind: string, priority: string, pos: number) => Number(db.prepare(`INSERT INTO tasks (project_id, column_id, title, description, assignee_id, due_on, due_kind, priority, position, created_by, created_at, updated_at) VALUES (?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?)`).run(project, todo, title, assignee, due, kind, priority, pos, f.director, at('2026-11-01'), at('2026-11-01')).lastInsertRowid);
  const draft = task('R30 Draft the programme', f.director, '2026-12-10', 'target', 'normal', 0);
  const room = task('R30 Book the room', ana, '2026-12-07', 'deadline', 'normal', 1);
  task('R30 Choose a speaker', f.director, '2026-12-02', 'deadline', 'urgent', 2);
  task('R30 Confirm pairs', ben, '2026-11-30', 'target', 'normal', 3);
  task('R30 Invite families', null, '2026-12-19', 'target', 'low', 4);
  const top = db.prepare('INSERT INTO team_priorities (user_id, task_id, rank, updated_at) VALUES (?, ?, ?, ?)');
  top.run(f.director, draft, 1, at('2026-12-01')); top.run(f.director, room, 2, at('2026-12-01')); top.run(ana, room, 1, at('2026-12-01'));

  // Dream Credits: Zed's earlier programme, and an approved request.
  const p2 = Number(db.prepare(`INSERT INTO programs (name, slot_labels, slot_guidance, starts_on, ends_on, is_demo) VALUES ('R30 earlier programme', '[]', '[]', '2025-01-01', '2025-12-31', 0)`).run().lastInsertRowid);
  db.prepare(`INSERT INTO program_enrollments (user_id, program_id, status, started_on, ended_on, drop_reason, drop_note, credits_on, credits_from_month, credits_on_at, credits_off_at, created_by, created_at, updated_at) VALUES (?, ?, 'completed', '2025-01-01', '2025-12-31', NULL, '', 1, '2025-01', ?, NULL, ?, ?, ?)`).run(f.users[0], p2, at('2025-01-01'), f.director, at('2025-01-01'), at('2025-01-01'));
  db.prepare(`INSERT INTO credit_adjustments (user_id, program_id, kind, amount, reason, reason_visible, created_by, created_at) VALUES (?, ?, 'add', 600, 'R30 carried', 1, ?, ?)`).run(f.users[0], p2, f.director, at('2025-06-02'));
  db.prepare(`INSERT INTO credit_requests (user_id, dream_text, dream_id, amount, board, status, decided_by, decided_at, created_at, month) VALUES (?, 'R30 course', NULL, 50, 'yes', 'approved', ?, ?, ?, '2026-06')`).run(f.users[0], f.director, at('2026-06-12'), at('2026-06-10'));
});
after(() => db.close());

test('r30q02: someone who left is given with the day and reason recorded; "no reason" only without a leaving record', () => {
  const out = run(ctx, 'person_overview', { dreamer_id: ids.leaver });
  const d = plainForPerson(out);
  assert.ok(d.caveats.includes('R30 Leaver is dropped now: left Dream Program on 12 Nov 2026 (reason recorded: left the company).'), d.caveats.join(' | '));
  assert.ok(!d.caveats.some((c) => /records no reason/.test(c)), d.caveats.join(' | '));
  assert.deepEqual(d.table.rows.find((r) => r[0] === 'Status'), ['Status', 'dropped: left Dream Program on 12 Nov 2026 (left the company); joined 3 Apr 2026']);
  assert.deepEqual(m(out).person.whyNotActive, { leftTheProgrammeOn: '2026-11-12', programme: 'Dream Program', reasonRecorded: 'left the company', words: 'The app records why they left (left the company): give it with the day, and add no reason beyond it.' });
  assert.doesNotMatch(JSON.stringify(m(out)), /records no reason/);
  // Paused, with no leaving record.
  const p = plainForPerson(run(ctx, 'person_overview', { dreamer_id: ids.paused }));
  assert.ok(p.caveats.includes('R30 Paused is paused now. The app records no reason for it.'), p.caveats.join(' | '));
  assert.deepEqual(p.table.rows.find((r) => r[0] === 'Status'), ['Status', 'paused, joined 3 Apr 2026']);
  // Everyone's gaps, people who left included: the leaver with the day; "no reason" only for the pause.
  const g = plainForPerson(run(ctx, 'one_on_one_gaps', { include_completed: true, coach_id: f.coach1 }));
  assert.ok(g.caveats.includes('Not active now: R30 Leaver (dropped, left the programme on 12 Nov 2026 from Dream Program, left the company), R30 Paused (paused). The app records no reason for a pause.'), g.caveats.join(' | '));
});

test('r30q05: without sets_beside_the_app the first one-on-ones are held back, and an answer that checks values is sent back', async () => {
  const plain = run(ctx, 'kpi_values', { kpi_id: ids.days, from: '2026-09-01' });
  const o = m(plain);
  assert.deepEqual(o.firstOneOnOnesInTheApp.notSetBesideTheValuesHere, true);
  assert.equal(o.firstOneOnOnesInTheApp.optionalSentence, 'The values are self-logged; the app’s own first one-on-one dates are not set beside them here.');
  assert.doesNotMatch(JSON.stringify(o), /R30 Newcomer|13 days|joinedSince|setBesideTheLoggedValues|loggedBeforeItSoCannotIncludeIt/);
  assert.equal(o.appFigureForThePeriodBefore, undefined);
  const d = plainForPerson(plain);
  assert.ok(d.caveats.includes('The values are self-logged; the app’s own first one-on-one dates are not set beside them here.'), d.caveats.join(' | '));
  assert.ok(!d.caveats.some((c) => /R30 Newcomer|different figure|cannot include/.test(c)), d.caveats.join(' | '));
  // With it: joined 3 Oct, first one-on-one 16 Oct, 13 days.
  const beside = m(run(ctx, 'kpi_values', { kpi_id: ids.days, from: '2026-09-01', sets_beside_the_app: true })).firstOneOnOnesInTheApp;
  assert.deepEqual(beside.joinedSince.map((x: any) => [x.name, x.joinedOn, x.firstOneOnOneOn, x.daysToFirstOneOnOne]), [['R30 Newcomer', '2026-10-03', '2026-10-16', 13]]);

  // The answer check: one dreamer's wait and "can't include" are caught; a plain answer is not.
  const bad = 'Ben’s values fell at every step, 12 to 8, still 1 day over the target of 7.\n\nR30 Newcomer joined on 3 Oct and had a first one-on-one 13 days later. The 10 logged on 2 Oct can’t include them.';
  const hit = firstOneOnOneAuditCheck(bad, [o])!;
  assert.deepEqual(hit.sentences, ['R30 Newcomer joined on 3 Oct and had a first one-on-one 13 days later.', 'The 10 logged on 2 Oct can’t include them.']);
  const good = 'Ben’s values fell at every step, 12 to 8, still 1 day over the target of 7. The values are self-logged; the app’s own first one-on-one dates are not set beside them here.';
  assert.equal(firstOneOnOneAuditCheck(good, [o]), null);
  // When a look-up did set it beside the app, nothing is held back and nothing is checked.
  assert.equal(firstOneOnOneAuditCheck(bad, [o, m(run(ctx, 'kpi_values', { kpi_id: ids.days, sets_beside_the_app: true }))]), null);

  const model = scriptedModel([toolTurn(callTool('kpi_values', { kpi_id: ids.days, from: '2026-09-01' })), textTurn(bad), textTurn(good)]);
  const ans = await askData(db, ctx.viewer, model, { question: 'How have Ben’s days to first session moved since September?' }, { now: NOW });
  assert.equal(model.requests.length, 3);
  assert.match(model.requests[2]!.messages.at(-1)!.content as string, /the question does not set the KPI beside the app's own records, yet the answer checks the logged values against first one-on-ones/);
  assert.equal(ans.answer, good);
  assert.match(SYSTEM_PROMPT, /leave it out: the result then gives no first one-on-ones, so name no dreamer's wait/);
});

test('r30q07: values since the review are listed; "the same" says values in between moved; the count names its basis', () => {
  const out = run(ctx, 'kpi_reviews', { review_id: ids.review, asks_about_change_since: true });
  const r = m(out).reviews[0];
  const k = (name: string) => r.kpis.find((x: any) => x.kpi === name);
  assert.deepEqual(k('R30 notes within 24h').valuesLoggedSinceTheReview, [{ value: 95, on: '2026-11-20', status: 'On target' }, { value: 90, on: '2026-11-27', status: 'On target' }, { value: 92, on: '2026-12-04', status: 'On target' }]);
  assert.equal(k('R30 notes within 24h').sinceReview, 'same');
  assert.equal(k('R30 notes within 24h').movedInBetween, 'The latest value is the same as the value then (92%), but values logged in between differed (95% on 20 Nov 2026, 90% on 27 Nov 2026, 92% on 4 Dec 2026).');
  assert.equal(k('R30 check-ins').sinceReview, 'better');
  assert.equal(k('R30 check-ins').movedInBetween, undefined);
  // 74 (3 Nov) to 83: better; 92 (2 Nov) to 92: the same.
  assert.equal(r.sinceReviewCountSentence, 'By value, latest against then, of 2 KPIs: 1 better, 0 worse, 1 the same (“R30 notes within 24h” against the value logged on 2 Nov 2026; “R30 check-ins” against the value logged on 3 Nov 2026, as nothing was recorded for them in the review). “R30 notes within 24h” is the same as then only at the latest value: values logged in between differed.');
  const d = plainForPerson(out);
  assert.ok(d.caveats.some((c) => c.includes('Ana Cruz’s “R30 check-ins” was off target going into the review (last value 74% on 3 Nov 2026; none was recorded in it) and is on target now (83% on 1 Dec 2026)')), d.caveats.join(' | '));
  assert.ok(d.caveats.includes('Ana Cruz’s values logged since the review of 13 Nov 2026: “R30 notes within 24h” 95% (20 Nov 2026), 90% (27 Nov 2026), 92% (4 Dec 2026); “R30 check-ins” 83% (1 Dec 2026).'), d.caveats.join(' | '));
  // One KPI recorded in the review: "the other" against the review's value.
  assert.equal(sinceReviewCount([{ kpi: 'A', sinceReview: 'better', noValueRecordedInTheReview: true, before: { on: '2026-11-03' } }, { kpi: 'B', sinceReview: 'worse', before: null }]),
    'By value, latest against then, of 2 KPIs: 1 better, 1 worse, 0 the same (“A” against the value logged on 3 Nov 2026, as nothing was recorded for it in the review; the other against the value recorded in it).');
  assert.match(SYSTEM_PROMPT, /never call a KPI "the same" or "unchanged" without naming values in between that moved/);
});

test('r30q10: team_top3 marks the Director asking as “you”, and names what is in nobody’s top 3', () => {
  const out = run(ctx, 'team_top3', {});
  const o = m(out);
  const dana = o.people.find((p: any) => p.person === 'Dana Fixture');
  assert.equal(dana.isTheDirectorAsking, true);
  assert.deepEqual(dana.tasks.map((t: any) => [t.rank, t.title, t.withTheDirectorAsking ?? false]), [[1, 'R30 Draft the programme', true], [2, 'R30 Book the room', false]]);
  assert.equal(o.people.find((p: any) => p.person === 'Ana Cruz').isTheDirectorAsking, undefined);
  // The only critical task is Dana's, deadline 2 Dec: 5 days ago.
  assert.equal(o.criticalOpenTasksInWords, 'The only open critical task is “R30 Choose a speaker” (R30 evening, with you (the Director asking), deadline 2 Dec 2026, missed 5 days ago; in nobody’s top 3, including your own). Only these are urgent (critical); other tasks, passed targets and deadlines are not.');
  assert.deepEqual(o.alsoWorthKnowing.unassignedOpenTasks, { count: 1, tasks: [{ taskId: o.alsoWorthKnowing.unassignedOpenTasks.tasks[0].taskId, title: 'R30 Invite families', project: 'R30 evening', date: '2026-12-19', dateKind: 'target', importance: 'Nice to have' }] });
  assert.deepEqual(o.alsoWorthKnowing.passedTargetsNotInAnyTop3.map((t: any) => [t.title, t.with, t.date, t.daysAgo]), [['R30 Confirm pairs', 'Ben Diaz', '2026-11-30', 7]]);
  assert.deepEqual(o.alsoWorthKnowing.missedDeadlinesNotInAnyTop3.map((t: any) => [t.title, t.withTheDirectorAsking, t.daysAgo, t.critical]), [['R30 Choose a speaker', true, 5, true]]);
  assert.equal(o.alsoWorthKnowing.openTasks, 5);
  const d = plainForPerson(out);
  assert.deepEqual(d.table.rows.filter((r) => String(r[0]).startsWith('You')).map((r) => [r[0], r[1], r[2]]), [['You (Dana Fixture)', 1, 'R30 Draft the programme'], ['You (Dana Fixture)', 2, 'R30 Book the room']]);
  assert.ok(d.caveats.includes('1 open task has no one assigned, so it is in no one’s count: “R30 Invite families” (target 19 Dec 2026).'), d.caveats.join(' | '));
  assert.ok(d.caveats.includes('Missed deadlines in nobody’s top 3: “R30 Choose a speaker” (with you, 2 Dec 2026, 5 days ago).'));
  assert.ok(d.caveats.includes('Passed targets in nobody’s top 3: “R30 Confirm pairs” (with Ben Diaz, 30 Nov 2026, 7 days ago).'));
  assert.match(SYSTEM_PROMPT, /In team_top3, the person row with isTheDirectorAsking is the Director asking: say "you" and "your top 3"/);
});

test('r30q13: the months an unanswered survey still holds up; approved totals with their days', () => {
  // Aug to Nov missed only for "Mid"; Dec (in progress) and Jan (upcoming) still list it as outstanding; Feb does not.
  const month = (mo: string, state: string, outstanding: string[]) => ({ month: mo, state, amount: 0, availableFrom: null, checks: { oneOnOnes: 1, events: 1, outstandingSurveys: outstanding.map((title, i) => ({ surveyId: i + 1, title })) }, ...(state === 'missed' ? { reasons: { noOneOnOne: false, noEvent: false, outstandingSurveys: outstanding } } : {}) });
  const ledger = {
    buckets: [{ months: [month('2026-07', 'earned', []), month('2026-08', 'missed', ['Mid']), month('2026-09', 'missed', ['Mid']), month('2026-10', 'missed', ['Mid']), month('2026-11', 'missed', ['Mid']), month('2026-12', 'in_progress', ['Mid']), month('2027-01', 'upcoming', ['Mid']), month('2027-02', 'upcoming', [])] }],
    blockingSurveys: [{ surveyId: 1, title: 'Mid', sentAt: at('2026-08-16') }],
  } as unknown as CreditLedger;
  const x = missedOnlyForASurvey(ledger, { creditsOn: true })!;
  // 4 months x 200 = 800 not counted so far; answering now counts Nov (200), 600 gone for good.
  assert.deepEqual([x.credits, x.recoverableIfAnsweredNow, x.goneForGood, x.stillHeldUpIfUnanswered], [800, { months: ['2026-11'], credits: 200 }, 600, ['2026-12', '2027-01']]);
  // Answered since: nothing held up ahead.
  assert.equal(missedOnlyForASurvey({ ...ledger, blockingSurveys: [] } as CreditLedger)!.stillHeldUpIfUnanswered, undefined);

  const zed = m(run(ctx, 'dream_credits', { dreamer_id: f.d[0] })).people[0];
  assert.deepEqual(zed.approvedRequests.list, [{ amount: 50, requestedOn: '2026-06-10', approvedOn: '2026-06-12' }]);
  assert.equal(zed.approvedRequests.words, 'Approved: 50 on 12 Jun 2026 (requested 10 Jun 2026). Give the approved total with these days.');
  assert.match(SYSTEM_PROMPT, /name every month still to come that it holds up \(stillHeldUpIfUnanswered/);
  assert.match(SYSTEM_PROMPT, /Give an approved total with the day each part was approved \(approvedRequests/);
});

test('r30q22: one row per programme, each with its own usable-until day; one coach’s dreamers', () => {
  const all = plainForPerson(run(ctx, 'dream_credits', {}));
  const zedRows = all.table.rows.filter((r) => r[0] === 'Zed Alphason');
  assert.equal(zedRows.length, 2);
  // The 2025 programme's credits (600 added by hand) stop being usable on 31 Dec 2026, beside that programme's name.
  assert.deepEqual([zedRows[0]![2], zedRows[0]![6]], ['R30 earlier programme', '31 Dec 2026']);
  assert.equal(zedRows[1]![2], 'Dream Program');
  assert.notEqual(zedRows[1]![6], '31 Dec 2026');
  // Ben's dreamers now: Wilhelmina, Vee and R30 Newcomer; of them only Vee has a programme record.
  const ben = plainForPerson(run(ctx, 'dream_credits', { coach_id: f.coach2 }));
  assert.deepEqual(ben.table.rows.map((r) => r[0]), ['Vee Epsilonas']);
  assert.ok(ben.method.filters.includes('Dreamers of Ben Diaz now'));
  assert.equal(runTool(ctx, 'dream_credits', { coach_id: 999999 }).ok, false);
  assert.match(SYSTEM_PROMPT, /pass dream_credits coach_id so only their dreamers are listed/);
});

test('r30q19: "no entries on their dreamer page", and someone who left by then is given with the day they left', () => {
  const out = run(ctx, 'shared_writing', { cohort: { org_id: ids.circle }, from: '2026-11-07', to: '2026-12-07' });
  const d = plainForPerson(out);
  assert.ok(d.caveats.includes('No entries on their dreamer page in this period from R30 Quiet (of 3 in this group). The data does not show why. R30 Leaver left the programme on 12 Nov 2026 from Dream Program, left the company, and has no entries on their dreamer page in this period.'), d.caveats.join(' | '));
  assert.ok(!d.caveats.some((c) => /Nothing shared in writing/.test(c)));
  assert.equal(d.method.people, '1 person shared something on their dreamer page, of 3 in this group (no entries there from R30 Leaver, R30 Quiet). Survey answers, group application notes and group session poll answers are not entries on the dreamer page, so they are not part of this.');
});

test('r30q18 and r30q24: series tied to their readings, a direct opening, no verdict on a "gone quiet" premise', () => {
  assert.match(SYSTEM_PROMPT, /never say "at all N readings" or "every reading" unless every value is the same/);
  assert.match(SYSTEM_PROMPT, /For a loose window \("since the summer", "lately", "recently"\), say which dates you took it as/);
  assert.match(SYSTEM_PROMPT, /For a yes\/no question .* open with one sentence that answers it directly/);
  assert.match(SYSTEM_PROMPT, /neither agree nor disagree with it and give no verdict either way/);
  assert.match(SYSTEM_PROMPT, /whenever you name a miss .* also name the attendance, answers and completions from the same period/);
  assert.match(SYSTEM_PROMPT, /describe it once \("added 14 Nov and completed 24 Nov"\)/);
  // The gap comparison is for "is this gap long or usual" only.
  assert.match(JSON.stringify(m(run(ctx, 'person_overview', { dreamer_id: f.d[0] }))), /give only the days since their last one-on-one, with no comparison with their earlier gaps/);
});
