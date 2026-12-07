/**
 * "Ask the data", evaluation round 27. Every expected figure below is worked out by hand from tests/api/insights-fixture.ts
 * plus the additions in `before`. The clock is fixed at Saturday 5 Dec 2026 12:00 UTC (the Director's own day, offset 0).
 *  - kpi_values: "N more by" says what it counts from; a value recorded in a review by the Director asking is "you"; no
 *    second run that leaves a review's value out; the notes-on-time reason in words to copy (r27q03, r27q04);
 *  - kpi_reviews: the app's records since the review only for a question about change since; the first week named by
 *    its own days; the gap to target now (r27q06, r27q07);
 *  - count_activity: possible shares only for a question about trusting the figures (r27q07);
 *  - project_tasks / team_ideas: no field for an event's date or venue; when a task was added and by whom; an idea still
 *    listed has not been moved onto a project (r27q09, r27q10);
 *  - group_session_feedback: the method note says names are left out for anonymous polls (r27q11);
 *  - groups_overview: a member's application note is not shown, and that is said as how the page works (r27q12);
 *  - Dream Credits: the most still earnable, so far this month beside credits held up, credits off (r27q13, r27q21, r27q22);
 *  - shared_writing: other writing in the same dates; a search on a sensitive subject names nobody (r27q18, r27q23);
 *  - one_on_one_gaps by name: no one's activity since (r27q23);
 *  - coach_activity: the last 30 calendar days, and that session lengths are not recorded (r27q24);
 *  - person_overview: the group's latest session as N of M, and who decides on an application (r27q19, r27q21);
 *  - the answer check: an answer that closes on a check of someone's figures is sent back once (r27q07);
 *  - the prompt rules for all of the above.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, type DB } from '../../server/db.ts';
import { resetAndSeed } from '../../server/seed.ts';
import * as a from '../../server/insights/analytics.ts';
import { runTool } from '../../server/insights/tools.ts';
import { SYSTEM_PROMPT, askData, closingDoubtCheck } from '../../server/insights/ask.ts';
import { mostStillEarnable, soFarInWords } from '../../server/insights/creditsData.ts';
import { kpiGapToTarget, minutesWords } from '../../server/insights/teamData.ts';
import { scriptedModel, textTurn } from '../../server/insights/fakeModel.ts';
import { displayForPerson, FOR_THE_AI } from '../../server/insights/forPerson.ts';
import type { LedgerMonth } from '../../shared/credits.ts';
import { buildFixture, viewerFor, PRIVATE_TEXT, type Fixture } from './insights-fixture.ts';

const NOW = new Date('2026-12-05T12:00:00.000Z');
let db: DB; let f: Fixture; let ctx: a.Ctx;
const ids: Record<string, number> = {};

const run = (c: a.Ctx, name: string, input: unknown) => { const r = runTool(c, name, input); assert.ok(r.ok, JSON.stringify(r.forModel)); return r; };
const m = (r: { forModel: unknown }) => JSON.parse(JSON.stringify(r.forModel)) as any;
const at = (day: string, time = '15:00:00') => `${day}T${time}.000Z`;
const plainForPerson = (out: { display: any }) => {
  const d = displayForPerson(out.display) as { caveats: string[]; method: { notes: string[]; data: string }; table: { columns: string[]; rows: unknown[][] } };
  for (const t of [...d.caveats, ...d.method.notes]) assert.doesNotMatch(t, FOR_THE_AI, t);
  return d;
};

/**
 * Added to the base fixture (Ana Cruz coaches Zed, Yara, Xan; Ben Diaz coaches Wilhelmina and Vee; Dana Fixture is the
 * Director asking):
 *  - Ana's weekly "R27 sessions per week" (sessions, target 6, counts one-on-ones): 5 (Mon 2 Nov), 6 (9 Nov), 7 recorded
 *    in Dana's KPI review of Fri 13 Nov (completed 10:30), 7 (20 Nov). Ana's monthly "R27 days to first session" (days,
 *    lower is better, target 7): 9 (3 Nov), 8 (1 Dec). Both are in the review; only the first has a value recorded in it.
 *  - Board "R27 graduation": "R27 shadow a session", added by Dana on 7 Nov, with one comment. Idea "R27 shadowing idea"
 *    on that board, added by Ben on 22 Nov.
 *  - Group "R27 circle" (Ben): Zed applied 19 Nov (note "R27-MEMBER-NOTE") and was let in 20 Nov; Yara added directly;
 *    Xan applied 2 Dec and is waiting. Session "Circle 5", 20 Nov 18:00 to 19:00 UTC, run by Ben: Zed came, Yara did not.
 *  - Ben's one-on-ones: Vee on 5 Nov 21:00 UTC and Wilhelmina on 20 Nov 15:00 UTC.
 *  - Zed's reflection on 20 Nov: "Booked the time off for the trip."
 */
before(() => {
  db = openDatabase(':memory:');
  resetAndSeed(db);
  f = buildFixture(db);
  ctx = { db, viewer: viewerFor(db, f.director), now: NOW };
  const [ana, ben] = [f.coach1, f.coach2];

  const kpi = (name: string, description: string, unit: string, direction: string, target: number, cadence: string) => Number(db.prepare(`INSERT INTO kpis (user_id, role, name, description, unit, direction, target, cadence, created_by, created_at, updated_at) VALUES (?, 'coach', ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(ana, name, description, unit, direction, target, cadence, ana, at('2026-10-01'), at('2026-10-01')).lastInsertRowid);
  ids.sessions = kpi('R27 sessions per week', 'One-on-one coaching sessions completed in the week.', 'sessions', 'up', 6, 'weekly');
  ids.days = kpi('R27 days to first session', 'Days from joining to the first session.', 'days', 'down', 7, 'monthly');
  ids.review = Number(db.prepare(`INSERT INTO kpi_reviews (subject_user_id, director_user_id, status, notes, private_notes, commitments, started_at, completed_at) VALUES (?, ?, 'completed', 'R27 shared notes.', 'R27-PRIVATE-REVIEW-NOTE', '[]', ?, ?)`).run(ana, f.director, at('2026-11-13', '09:30:00'), at('2026-11-13', '10:30:00')).lastInsertRowid);
  db.prepare(`INSERT INTO kpi_review_items (review_id, kpi_id, comment) VALUES (?, ?, 'R27 comment on sessions.')`).run(ids.review, ids.sessions);
  db.prepare(`INSERT INTO kpi_review_items (review_id, kpi_id, comment) VALUES (?, ?, '')`).run(ids.review, ids.days);
  const entry = (k: number, day: string, v: number, source = 'self', time = '15:00:00') => db.prepare(`INSERT INTO kpi_entries (kpi_id, value, note, occurred_at, source, review_id, created_by, created_at) VALUES (?, ?, '', ?, ?, ?, ?, ?)`).run(k, v, at(day, time), source, source === 'review' ? ids.review : null, source === 'review' ? f.director : ana, at(day, time));
  entry(ids.sessions, '2026-11-02', 5); entry(ids.sessions, '2026-11-09', 6); entry(ids.sessions, '2026-11-13', 7, 'review', '10:00:00'); entry(ids.sessions, '2026-11-20', 7);
  entry(ids.days, '2026-11-03', 9); entry(ids.days, '2026-12-01', 8);

  const project = Number(db.prepare(`INSERT INTO projects (name, org_id, is_demo, created_by, created_at) VALUES ('R27 graduation', NULL, 0, ?, ?)`).run(f.director, at('2026-11-01')).lastInsertRowid);
  const col = Number(db.prepare(`INSERT INTO project_columns (project_id, name, position, is_done) VALUES (?, 'To do', 0, 0)`).run(project).lastInsertRowid);
  const task = Number(db.prepare(`INSERT INTO tasks (project_id, column_id, title, description, assignee_id, due_on, due_kind, priority, created_by, created_at, updated_at) VALUES (?, ?, 'R27 shadow a session', '', ?, NULL, 'target', 'normal', ?, ?, ?)`).run(project, col, ben, f.director, at('2026-11-07'), at('2026-11-07')).lastInsertRowid);
  db.prepare(`INSERT INTO task_comments (task_id, author_id, body, created_at) VALUES (?, ?, 'Room held for the 14th.', ?)`).run(task, ben, at('2026-12-02'));
  db.prepare(`INSERT INTO team_ideas (title, notes, project_id, is_demo, created_by, created_at, updated_at) VALUES ('R27 shadowing idea', '', ?, 0, ?, ?, ?)`).run(project, ben, at('2026-11-22'), at('2026-11-22'));
  ids.project = project;

  ids.circle = Number(db.prepare(`INSERT INTO groups (name, kind, description, facilitator_user_id, accepting, flow, is_demo, created_at) VALUES ('R27 circle', 'circle', '', ?, 1, '[]', 0, ?)`).run(ben, at('2026-11-01')).lastInsertRowid);
  const member = (u: number, status: string, applied: string, decided: string | null, note = '') => db.prepare(`INSERT INTO group_members (group_id, user_id, status, note, applied_at, decided_at) VALUES (?, ?, ?, ?, ?, ?)`).run(ids.circle, u, status, note, at(applied), decided ? at(decided) : null);
  member(f.users[0]!, 'member', '2026-11-19', '2026-11-20', 'R27-MEMBER-NOTE');
  member(f.users[1]!, 'member', '2026-11-21', '2026-11-21');
  member(f.users[2]!, 'applied', '2026-12-02', null, 'R27 waiting note');
  const sid = Number(db.prepare(`INSERT INTO group_sessions (group_id, title, status, flow, current_step, started_by, started_at, ended_at, facilitator_user_id) VALUES (?, 'Circle 5', 'ended', '[]', 0, ?, ?, ?, ?)`).run(ids.circle, ben, at('2026-11-20', '18:00:00'), at('2026-11-20', '19:00:00'), ben).lastInsertRowid);
  db.prepare(`INSERT INTO group_session_attendees (session_id, user_id, status, requested_at, decided_at, was_in) VALUES (?, ?, 'approved', ?, ?, 1)`).run(sid, f.users[0], at('2026-11-20', '18:00:00'), at('2026-11-20', '18:01:00'));

  const oneOnOne = (d: number, day: string, time: string) => db.prepare(`INSERT INTO coaching_sessions (dreamer_id, coach_user_id, status, occurred_at, completed_at, notes, focus, created_at, updated_at) VALUES (?, ?, 'completed', ?, ?, '', '', ?, ?)`).run(d, ben, at(day, time), at(day, time), at(day, time), at(day, time));
  oneOnOne(f.d[4]!, '2026-11-05', '21:00:00'); oneOnOne(f.d[3]!, '2026-11-20', '15:00:00');

  db.prepare(`INSERT INTO journal_entries (dreamer_id, body, occurred_at, is_private, source, author_id, created_at, updated_at) VALUES (?, 'Booked the time off for the trip.', ?, 0, 'self', ?, ?, ?)`).run(f.d[0], at('2026-11-20'), f.users[0], at('2026-11-20'), at('2026-11-20'));
});
after(() => db.close());

test('r27q03 and r27q04: kpi_values says what "N more" counts from, "you" for the Director’s review value, and one run', () => {
  const out = run(ctx, 'kpi_values', { kpi_id: ids.sessions });
  const r = m(out);
  // 4 values: 5 (2 Nov), 6 (9 Nov), 7 (13 Nov, recorded in Dana's review: Dana is the Director asking), 7 (20 Nov).
  assert.deepEqual(r.values.map((v: any) => [v.on, v.loggedBy]), [['2026-11-02', 'the owner'], ['2026-11-09', 'the owner'], ['2026-11-13', 'recorded in a KPI review by you (the Director asking)'], ['2026-11-20', 'the owner']]);
  assert.match(r.loggedBy, /^1 of these 4 values was recorded in a KPI review by you, the Director asking/);
  assert.match(r.loggedBy, /“4 values were logged: 3 by Ana Cruz, 1 recorded in your KPI review”\), never “Ana Cruz logged 4”\./);
  const d = plainForPerson(out);
  assert.ok(d.caveats.includes('Not all of these were logged by Ana Cruz: 13 Nov 2026 (7) was recorded in a KPI review by you.'), d.caveats.join(' | '));
  assert.deepEqual(d.table.rows[2], ['13 Nov 2026', 7, 'Yes', 'In a KPI review (you)']);
  // The run up to 20 Nov: 7, 7 (review), 6, back to 9 Nov; 5 on 2 Nov broke it. One run, with the review's value in it.
  assert.ok(d.method.notes.includes('In a row at or above the target up to the latest value: 3 values in a row at or above the target, 9 Nov 2026 to 20 Nov 2026 (this includes the value recorded in a KPI review, which counts like any other); before that, 5 sessions on 2 Nov 2026 missed it.'), d.method.notes.join(' | '));
  assert.match(r.runAtOrBeyondTarget.words, /never give a second, shorter run that leaves the review’s value out/);
  // The notes-on-time reason is given whole, to copy, never shortened to "it".
  assert.match(a.kpiAppRecords('Session notes within 24h', 'Notes written up within a day.')!.words, /“the app does not record when session notes were written, so this figure cannot be checked against the app”\), never shortened to “it”/);
  // Another Director's review value keeps that Director's name.
  const other = a.kpiAppRecords('Sessions held per week', 'One-on-one coaching sessions completed in the week.')!;
  assert.equal(other.recordedInTheApp, 'one-on-ones');
  for (const t of PRIVATE_TEXT) assert.ok(!JSON.stringify(out).includes(t), t);
});

test('r27q06 and r27q07: kpi_reviews gives the app’s records since only when asked, names the first week by its days, and the gap now', () => {
  const plain = run(ctx, 'kpi_reviews', { review_id: ids.review });
  const r = m(plain).reviews[0];
  // The plain look-up: nothing about the app's one-on-ones since the review in what is shown, or in the caveats.
  const d = plainForPerson(plain);
  assert.ok(!d.caveats.some((c) => c.includes('since the review: In the app')), d.caveats.join(' | '));
  assert.ok(!m(plain).caveats.some((c: string) => c.includes('since the review: In the app')));
  assert.match(r.appCheckSinceReviewMeans, /^Called without asks_about_change_since, so this is not in the results shown/);
  // The first week after the review (completed Fri 13 Nov) starts on Sat 14 Nov: named 14 to 15 Nov, not "week of 9 Nov".
  const check = r.kpis.find((k: any) => k.kpi === 'R27 sessions per week').appCheckSinceReview;
  assert.deepEqual([check.from, check.byWeek[0].weekStarting, check.byWeek[0].countedFrom], ['2026-11-14', '2026-11-09', '2026-11-14']);
  assert.match(check.words, /^In the app, from 14 Nov 2026 to 5 Dec 2026: .* \(14 Nov 2026 to 15 Nov 2026: \d/);
  assert.doesNotMatch(check.words, /week of 9 Nov/);
  // Asked about change since: the same words are shown.
  const since = run(ctx, 'kpi_reviews', { review_id: ids.review, asks_about_change_since: true });
  assert.ok(plainForPerson(since).caveats.some((c) => c.startsWith('Ana Cruz’s “R27 sessions per week” since the review: In the app, from 14 Nov 2026 to 5 Dec 2026: ')));
  assert.equal(m(since).reviews[0].appCheckSinceReviewMeans.startsWith('Called without'), false);
  // Days to first session: 8 now (1 Dec) against at most 7: 1 day above it. Sessions: 7 now, on target: no gap.
  const days = r.kpis.find((k: any) => k.kpi === 'R27 days to first session');
  assert.deepEqual(days.now.gapToTarget, { value: 1, words: '8 days against a target of 7 days or fewer, 1 day above it' });
  assert.equal(r.kpis.find((k: any) => k.kpi === 'R27 sessions per week').now.gapToTarget, undefined);
  assert.deepEqual(kpiGapToTarget(74, 90, 'up', '%'), { value: 16, words: '74% against a target of 90%, 16 percentage points below it' });
  assert.equal(kpiGapToTarget(7, 6, 'up', 'sessions'), null);
  assert.equal(kpiGapToTarget(5, null, 'up', 'sessions'), null);
  // Private notes stay out either way.
  assert.ok(!JSON.stringify(plain).includes('R27-PRIVATE-REVIEW-NOTE') && !JSON.stringify(since).includes('R27-PRIVATE-REVIEW-NOTE'));
});

test('r27q07: possible shares only for a question about trusting the figures; an answer closing on a figure check is sent back once', async () => {
  const o = m(run(ctx, 'count_activity', { kind: 'self_check_ins', cohort: { coach_id: f.coach2 }, from: '2026-11-01', to: '2026-11-30' }));
  assert.match(o.possibleSharesForThisGroup.words, /Only when the question asks whether the figures can be trusted or checked/);
  assert.match(o.possibleSharesForThisGroup.words, /never as the answer’s last sentence/);
  assert.match(o.possibleSharesForThisGroup.words, /Otherwise leave the possible shares out\.$|Otherwise leave the possible shares out\. /);
  // The check itself.
  const doubtful = 'Two of three commitments are not ticked done.\n\nWith 6 people the possible shares are 0%, 17%, 33%, 50%, 67%, 83% and 100%; the 83% logged on 1 Dec is not one of them.';
  assert.equal(closingDoubtCheck(doubtful, 'Since her review, has Maya followed through?'), 'With 6 people the possible shares are 0%, 17%, 33%, 50%, 67%, 83% and 100%; the 83% logged on 1 Dec is not one of them.');
  assert.equal(closingDoubtCheck(doubtful, 'Can I trust Maya’s numbers since her review?'), null);
  assert.equal(closingDoubtCheck('The app does not record when session notes were written, so this figure cannot be checked against the app. Two commitments are still open.', 'What changed since the review?'), null);
  assert.equal(closingDoubtCheck('Two commitments are still open. The app does not record when session notes were written, so this cannot be checked.', 'What changed since the review?'), 'The app does not record when session notes were written, so this cannot be checked.');
  const model = scriptedModel([textTurn(doubtful), textTurn('Two of three commitments are not ticked done. Her logged sessions were 7, 6 and 7.')]);
  const ans = await askData(db, ctx.viewer, model, { question: 'Since her review, has Maya followed through?' }, { now: NOW });
  assert.equal(model.requests.length, 2);
  assert.match(model.requests[1]!.messages.at(-1)!.content as string, /it ends on a check of someone's self-logged figures \(“With 6 people the possible shares are/);
  assert.equal(ans.answer, 'Two of three commitments are not ticked done. Her logged sessions were 7, 6 and 7.');
});

test('r27q09 and r27q10: project_tasks says what the board has no field for and when each task was added; ideas still listed were not moved', () => {
  const t = m(run(ctx, 'project_tasks', { project_id: ids.project, state: 'all' }));
  // Round 29 (r29q11): a task the Director asking added is theirs: “you”.
  assert.deepEqual(t.tasks.map((x: any) => [x.title, x.addedOn, x.addedBy]), [['R27 shadow a session', '2026-11-07', 'you (Dana Fixture)']]);
  assert.deepEqual(t.boardHasNoFieldFor, ['an event’s date', 'a venue’s name or address', 'whether a booking is confirmed (only checklist steps ticked or not)']);
  assert.match(t.taskWordsMean, /say plainly that the board has no field for an event’s date or for a venue’s name or address \(boardHasNoFieldFor\)/);
  assert.match(t.taskWordsMean, /for each part \(the date, the place\) that none of them names, say so separately/);
  const out = run(ctx, 'team_ideas', { project_id: ids.project });
  const i = m(out);
  assert.deepEqual(i.ideas.map((x: any) => [x.title.text, x.addedBy, x.addedOn]), [['R27 shadowing idea', 'Ben Diaz', '2026-11-22']]);
  assert.match(i.ideaToTaskMeans, /^Moving an idea onto a project turns it into a task, dated the day it is moved and credited to whoever had the idea, and takes the idea off this list/);
  assert.match(i.ideaToTaskMeans, /answer from this list: the 1 idea listed is still on it, so it has not been moved onto a project\. An idea still on this list has not become a task, so no task came from it/);
  const d = plainForPerson(out);
  assert.ok(d.caveats.includes('Moving an idea onto a project turns it into a task, dated the day it is moved and credited to whoever had the idea, and takes the idea off this list, so none of the ideas listed here has become a task yet.'), d.caveats.join(' | '));
});

test('r27q11: group_session_feedback’s method note says names are left out for anonymous polls', () => {
  // The fixture's only poll is the anonymous text poll "One word for today".
  const d = plainForPerson(run(ctx, 'group_session_feedback', { group_id: f.group }));
  assert.equal(d.method.data, 'Wrap-up ratings and the comments left with them, written poll answers, and how each choice or scale poll was answered (every option with its count; names are left out for polls the room was told were anonymous (the session page shows them to a Director)), as the session page shows them to a Director.');
  // Asked for names: no anonymous poll is hidden, so the note says who chose each option.
  const named = plainForPerson(run(ctx, 'group_session_feedback', { group_id: f.group, names_for_anonymous_polls: true }));
  assert.match(named.method.data, /every option, with who chose it/);
});

test('r27q12 (changed in round 28, r28q13): groups_overview gives a member’s application note to the AI, never in what a person reads', () => {
  const out = run(ctx, 'groups_overview', { group_id: ids.circle });
  const o = m(out);
  // Zed applied 19 Nov and was let in 20 Nov; Yara was added directly (same moment), so only Zed applied.
  assert.deepEqual(o.membersWhoApplied.people, [{ name: 'Zed Alphason', appliedOn: '2026-11-19', letInOn: '2026-11-20', applicationNote: { writtenBy: 'Zed Alphason', appliedOn: '2026-11-19', note: { text: 'R27-MEMBER-NOTE' } } }]);
  assert.match(o.membersWhoApplied.words, /Never say a note stops being shown, or is hidden, once someone is let in/);
  assert.ok(!JSON.stringify(out.display).includes('R27-MEMBER-NOTE'));
  // The waiting applicant's note is given as before.
  assert.deepEqual(o.applicationNotes.map((n: any) => [n.writtenBy, n.note.text]), [['Xan Gammage', 'R27 waiting note']]);
});

test('r27q13, r27q21 and r27q22: the most still earnable, so far this month, and credits off', () => {
  const month = (mo: string, state: LedgerMonth['state'], amount = 0) => ({ month: mo, index: 0, state, amount, availableFrom: null, checks: { oneOnOnes: 0, events: 0, outstandingSurveys: [] } }) as unknown as LedgerMonth;
  // Apr to Jul and Sep to Nov earned (7 x 200 = 1,400), Aug missed, Dec in progress, Jan to come: 1,400 + 2 x 200 = 1,800.
  const theo = [...['2026-04', '2026-05', '2026-06', '2026-07'].map((x) => month(x, 'earned', 200)), month('2026-08', 'missed'), ...['2026-09', '2026-10', '2026-11'].map((x) => month(x, 'earned', 200)), month('2026-12', 'in_progress'), month('2027-01', 'upcoming')];
  const most = mostStillEarnable(theo, 1400)!;
  assert.deepEqual([most.earnedFromMonthsSoFar, most.monthsStillOpen, most.canStillAdd, most.mostFromMonths, most.canReachTheFullCap], [1400, ['2026-12', '2027-01'], 400, 1800, false]);
  assert.equal(most.words, 'At most 1,800 of the 2,000 can be earned from this programme’s months: 1,400 earned so far; Aug 2026 was not counted; Dec 2026 and Jan 2027 can each add 200 if counted, so the full 2,000 cannot be reached from months alone. Credits the Director adds by hand are separate from this.');
  // Nine months earned (1,800) and two open: only 200 more fit under the cap, which reaches it.
  const nine = [...Array.from({ length: 9 }, (_, k) => month(`2026-0${k + 1}`, 'earned', 200)), month('2026-10', 'in_progress'), month('2026-11', 'upcoming')];
  assert.deepEqual([mostStillEarnable(nine, 1800)!.canStillAdd, mostStillEarnable(nine, 1800)!.mostFromMonths, mostStillEarnable(nine, 1800)!.canReachTheFullCap], [200, 2000, true]);
  // No month left to earn: nothing to say.
  assert.equal(mostStillEarnable([month('2026-10', 'earned', 200)], 200), null);
  assert.equal(soFarInWords('Dec 2026', { oneOnOnes: 0, groupSessionsOrEvents: 0, surveysStillUnanswered: ['Mid-program survey'] }), 'so far in Dec 2026: no one-on-one, no group session or event, and Mid-program survey still unanswered');
  assert.equal(soFarInWords('Dec 2026', { oneOnOnes: 2, groupSessionsOrEvents: 1, surveysStillUnanswered: [] }), 'so far in Dec 2026: 2 one-on-ones, 1 group session or event');
  // Yara (the fixture): in the programme with credits never on.
  const y = m(run(ctx, 'dream_credits', { dreamer_id: f.d[1] })).people[0];
  // Round 29 (r29q14): Yara has answered every survey she was sent, so no line about unanswered surveys at all.
  assert.equal(y.surveysAndCredits, undefined);
  assert.equal(y.surveysNotAnswered, undefined);
  // Zed has credits on: no such line, and a most-still-earnable figure for his programme.
  const z = m(run(ctx, 'dream_credits', { dreamer_id: f.d[0] })).people[0];
  assert.equal(z.surveysAndCredits, undefined);
  assert.ok(z.byProgramme.every((b: any) => !b.mostStillEarnable || b.mostStillEarnable.mostFromMonths <= 2000 + b.fromMonths));
});

test('r27q18 and r27q23: shared_writing names other writing in the dates, and a search on a sensitive subject names nobody', () => {
  // 1 to 31 Mar: the fixture's Kick-off (1 Mar) has 1 poll answer and 2 wrap-up comments.
  const out = run(ctx, 'shared_writing', { cohort: {}, from: '2026-03-01', to: '2026-03-31', search: ['tired'] });
  const o = m(out);
  assert.deepEqual(o.otherWrittenSourcesInTheseDates.sessions, [{ group: 'Dream Accelerator: Fixture cohort', groupId: f.group, session: 'Kick-off', sessionId: f.sessions[0], on: '2026-03-01', pollAnswers: 1, wrapUpComments: 2 }]);
  assert.match(o.otherWrittenSourcesInTheseDates.words, /read them with group_session_feedback \(group_id, session_id\) before answering/);
  assert.ok(plainForPerson(out).caveats.includes('Group sessions in these dates also hold poll answers or wrap-up comments, which this search did not read: Dream Accelerator: Fixture cohort, Kick-off (1 Mar 2026): 1 poll answer, 2 wrap-up comments.'), plainForPerson(out).caveats.join(' | '));
  assert.equal(o.sensitiveSearch, undefined);
  // From 1 Nov, "sick" and "time off": only Zed's "Booked the time off for the trip." matches (1 entry, 1 person).
  const sick = run(ctx, 'shared_writing', { cohort: {}, from: '2026-11-01', search: ['sick', 'time off'] });
  const d = plainForPerson(sick);
  assert.deepEqual([d.table.columns, d.table.rows], [['Search word', 'Entries that mention it'], [['sick', 0], ['time off', 1]]]);
  assert.ok(!JSON.stringify(sick.display).includes('Zed Alphason'), JSON.stringify(sick.display));
  assert.ok(d.caveats.includes('1 entry by 1 person matched a search word. Entries found by a search on a sensitive subject are not listed by name here, so nobody is singled out under it; Ask the data still reads them to tell whether any is about the subject.'), d.caveats.join(' | '));
  assert.ok(!d.caveats.some((c) => /individual stories/.test(c)));
  // The model still reads the entry, to say whether it is about the subject.
  assert.deepEqual(m(sick).entries.map((e: any) => [e.name, e.text]), [['Zed Alphason', 'Booked the time off for the trip.']]);
  assert.match(m(sick).sensitiveSearch, /never with the person’s name/);
  // The model can say so too, for words the list does not know.
  assert.ok(m(run(ctx, 'shared_writing', { cohort: {}, from: '2026-11-01', search: ['trip'], sensitive_theme: true })).sensitiveSearch);
  assert.equal(m(run(ctx, 'shared_writing', { cohort: {}, from: '2026-11-01', search: ['trip'] })).sensitiveSearch, undefined);
});

test('r27q23: one_on_one_gaps by name lists nobody’s activity since', () => {
  const out = run(ctx, 'one_on_one_gaps', { order: 'name' });
  const o = m(out);
  for (const p of o.people) for (const k of ['everythingOfTheirOwnSince', 'ownActivityInTheAppSince', 'answeredASurveySince']) assert.equal(p[k], undefined, `${p.name} ${k}`);
  assert.ok(o.eachPersonInTheSameWords.lines.every((l: string) => /\.$/.test(l) && !l.includes('since then')), o.eachPersonInTheSameWords.lines.join('\n'));
  assert.match(o.words, /Nobody’s own activity since is given in this order either/);
  const d = plainForPerson(out);
  assert.deepEqual(d.table.columns, ['Dreamer', 'Status', 'Coach now', 'Last one-on-one', 'Days since']);
  assert.match(d.method.data, /What each person has done since is not listed side by side here/);
});

test('r27q24: coach_activity gives the last 30 calendar days and says session lengths are not recorded', () => {
  const out = run(ctx, 'coach_activity', { coach_id: f.coach2, from: '2026-11-01' });
  const ben = m(out).coaches[0];
  // 30 calendar days, today included: 6 Nov to 5 Dec. Ben's 20 Nov one-on-one is in; his 5 Nov 21:00 one is not.
  assert.deepEqual([ben.oneOnOnesInTheLast30CalendarDays.from, ben.oneOnOnesInTheLast30CalendarDays.to, ben.oneOnOnesInTheLast30CalendarDays.count], ['2026-11-06', '2026-12-05', 1]);
  assert.match(ben.oneOnOnesInTheLast30CalendarDays.words, /so it can include a session late on 5 Nov 2026\. Never give both as “the last 30 days”\./);
  assert.equal(ben.asOnTheirCoachPageToday.sessionsRunLast30DaysCountsBackTo, '2026-11-05T12:00:00.000Z');
  // Circle 5 ran 18:00 to 19:00: 60 minutes.
  assert.deepEqual(ben.groupSessionsRunInPeriod.map((g: any) => [g.session, g.recordedLengthMinutes]), [['Circle 5', 60]]);
  const d = plainForPerson(out);
  assert.ok(d.caveats.includes('Dream Coach does not record how long a one-on-one lasts, or time spent on coaching or admin: only the day of each session. A group session records when it started and ended (in this period: R27 circle, “Circle 5” (20 Nov 2026): 1 hour).'), d.caveats.join(' | '));
  assert.ok(d.method.notes.includes('“One-on-ones, last 30 days”: as on each coach’s page today, whatever period this table covers. The coach page counts back exactly 30 days from this moment, so it can include a session late on 5 Nov 2026, the day before the 30 calendar days from 6 Nov 2026 to today.'), d.method.notes.join(' | '));
  assert.deepEqual([minutesWords(60), minutesWords(90), minutesWords(45), minutesWords(0)], ['1 hour', '1 hour 30 minutes', '45 minutes', '0 minutes']);
});

test('r27q19 and r27q21: person_overview gives the group’s latest session as N of M and who decides on an application', () => {
  // Yara is a member of R27 circle (2 members) and was not at Circle 5; Zed was, so 1 of 2.
  const yara = m(run(ctx, 'person_overview', { dreamer_id: f.d[1] }));
  assert.deepEqual(yara.groups.find((g: any) => g.group === 'R27 circle').latestSessionOfTheGroup, { session: 'Circle 5', on: '2026-11-20', them: 'not there', membersThere: 1, ofMembers: 2, words: '1 of 2 members were there' });
  // Xan applied to R27 circle (Ben facilitates) and is waiting.
  const xan = m(run(ctx, 'person_overview', { dreamer_id: f.d[2] }));
  const app = xan.groupApplications.find((g: any) => g.group === 'R27 circle');
  assert.deepEqual([app.facilitator, app.whoDecides], ['Ben Diaz', 'Letting Xan Gammage in is Ben Diaz’s decision, as the group’s facilitator.']);
});

test('the prompt carries the round 27 rules', () => {
  assert.match(SYSTEM_PROMPT, /in the same sentence say what it counts from \(countsFrom: "counting from the 1 logged on 14 Nov"\)/);
  assert.match(SYSTEM_PROMPT, /give the possible shares only when the question asks whether the figures can be trusted or checked/);
  assert.match(SYSTEM_PROMPT, /Pass asks_about_change_since true when the question asks what changed since the review/);
  assert.match(SYSTEM_PROMPT, /quote a comment in full or not at all/);
  assert.match(SYSTEM_PROMPT, /Never say Ask the data "didn't give" or "doesn't show" a figure the question did not ask for/);
  assert.match(SYSTEM_PROMPT, /gather every check of the self-logged values against the app .* into at most one short neutral sentence in the middle of the answer, never as its last sentence/);
  assert.match(SYSTEM_PROMPT, /letting someone in keeps their note, so never say the page stops showing it/);
  assert.match(SYSTEM_PROMPT, /first give soFarThisMonth \(what it has so far, 0 included/);
  assert.match(SYSTEM_PROMPT, /never head or describe them as losses/);
  assert.match(SYSTEM_PROMPT, /copy byProgramme's mostStillEarnable/);
  assert.match(SYSTEM_PROMPT, /an unanswered survey has cost them no Dream Credits/);
  assert.match(SYSTEM_PROMPT, /Do not list what each person has done since across people/);
  assert.match(SYSTEM_PROMPT, /pass sensitive_theme true to shared_writing/);
  assert.match(SYSTEM_PROMPT, /the board has no field for an event's date or a venue's name or address/);
  assert.match(SYSTEM_PROMPT, /never link an idea to a task by its title/);
  assert.match(SYSTEM_PROMPT, /Dream Coach does not record how long a one-on-one lasts/);
  assert.match(SYSTEM_PROMPT, /give oneOnOnesInTheLast30CalendarDays with its dates/);
  assert.match(SYSTEM_PROMPT, /Never sum up the tone of one person's writing/);
  assert.match(SYSTEM_PROMPT, /say first that Ask the data cannot judge that/);
  assert.match(SYSTEM_PROMPT, /also read the group sessions that shared_writing's otherWrittenSourcesInTheseDates lists/);
  assert.match(SYSTEM_PROMPT, /never put something dated before an event after "since then" about it/);
  assert.match(SYSTEM_PROMPT, /groups\[\]\.latestSessionOfTheGroup/);
});
