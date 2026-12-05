/**
 * "Ask the data", evaluation round 28. Every expected figure below is worked out by hand from tests/api/insights-fixture.ts
 * plus the additions in `before`. The clock is fixed at Saturday 5 Dec 2026 12:00 UTC (the Director's own day, offset 0).
 *  - coach_activity: whole-period coverage said as "at least one in this period", never "none went without one" (r28q03);
 *  - kpi_values: the "N more" example carries the self-logged hedge; a run's review value counts like any other; the run
 *    up to a review only for a look-up about it; why a weekly value counts for this week (r28q04, r28q05);
 *  - kpi_reviews: one figure-check sentence for a since-the-review answer; the answer check for doubts piling up (r28q08);
 *  - project_tasks: a task page with no description or comments is said; team_ideas: the Director asking is "you"
 *    (r28q10, r28q11);
 *  - group_session_feedback: a written poll answer given by two people shows its count; ratings sit together
 *    (r28q12, r28q19);
 *  - groups_overview: a member who applied keeps their note, or wrote none (r28q13);
 *  - Dream Credits: a month a late survey can still count is still earnable; this month is decided at its end; when
 *    credits stop being usable (r28q14, r28q22);
 *  - person_measure_history: all four CARE areas level is its own place (r28q18);
 *  - person_overview: the last meeting is not "contact of any kind" (r28q20);
 *  - the prompt rules for all of the above.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, type DB } from '../../server/db.ts';
import { resetAndSeed } from '../../server/seed.ts';
import * as a from '../../server/insights/analytics.ts';
import { runTool } from '../../server/insights/tools.ts';
import { SYSTEM_PROMPT, askData, doubtPileUpCheck } from '../../server/insights/ask.ts';
import { mostStillEarnable } from '../../server/insights/creditsData.ts';
import { figureCheckSentence } from '../../server/insights/teamData.ts';
import { callTool, scriptedModel, textTurn, toolTurn } from '../../server/insights/fakeModel.ts';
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
 *  - Ben's one-on-ones: Wilhelmina 6 Oct, Vee 10 Nov. Ana's one-on-one with Xan on 25 Nov.
 *  - Ana's weekly "R28 sessions per week" (one-on-ones, target 6), logged on Fridays: 5 (30 Oct), 6 (6 Nov), 6 recorded
 *    in Dana's review of Fri 13 Nov (completed 10:30), 7 (20 Nov), 6 (27 Nov), 7 (4 Dec). Ana's monthly
 *    "R28 notes within 24h" (%, target 90): 92 (2 Nov). Ana's quarterly "R28 reviews held" (Dream Team KPI reviews held,
 *    target 3): 1 (logged Sat 14 Nov). The review covers the first two.
 *  - Board "R28 graduation": "R28 set the date" (Done, completed 29 Nov, no description or comments) and
 *    "R28 book the room" (In progress, with a description and a comment). Idea "R28 alumni evening" added by Dana.
 *  - Group "R28 circle" (Ben): Zed applied 19 Nov with "R28-MEMBER-NOTE", let in 20 Nov; Yara applied 19 Nov with no note,
 *    let in 20 Nov.
 *  - Kick-off's anonymous text poll: Yara also answered "POLL-TEXT-SHARED", so 2 of the 2 who answered gave it.
 *  - Zed: programme event "R28 Family dreams" (Inspiration Session) on 10 Nov, and a reflection on 20 Nov.
 */
before(() => {
  db = openDatabase(':memory:');
  resetAndSeed(db);
  f = buildFixture(db);
  ctx = { db, viewer: viewerFor(db, f.director), now: NOW };
  const [ana, ben] = [f.coach1, f.coach2];

  const oneOnOne = (d: number, coach: number, day: string) => db.prepare(`INSERT INTO coaching_sessions (dreamer_id, coach_user_id, status, occurred_at, completed_at, notes, focus, created_at, updated_at) VALUES (?, ?, 'completed', ?, ?, '', '', ?, ?)`).run(d, coach, at(day), at(day), at(day), at(day));
  oneOnOne(f.d[3]!, ben, '2026-10-06'); oneOnOne(f.d[4]!, ben, '2026-11-10'); oneOnOne(f.d[2]!, ana, '2026-11-25');

  const kpi = (name: string, description: string, unit: string, target: number, cadence: string) => Number(db.prepare(`INSERT INTO kpis (user_id, role, name, description, unit, direction, target, cadence, created_by, created_at, updated_at) VALUES (?, 'coach', ?, ?, ?, 'up', ?, ?, ?, ?, ?)`).run(ana, name, description, unit, target, cadence, ana, at('2026-10-01'), at('2026-10-01')).lastInsertRowid);
  ids.sessions = kpi('R28 sessions per week', 'One-on-one coaching sessions completed in the week.', 'sessions', 6, 'weekly');
  ids.notes = kpi('R28 notes within 24h', 'Session notes written up within a day.', '%', 90, 'monthly');
  ids.reviews = kpi('R28 reviews held', 'Dream Team KPI reviews held.', 'reviews', 3, 'quarterly');
  ids.review = Number(db.prepare(`INSERT INTO kpi_reviews (subject_user_id, director_user_id, status, notes, private_notes, commitments, started_at, completed_at) VALUES (?, ?, 'completed', '', 'R28-PRIVATE-REVIEW-NOTE', '[]', ?, ?)`).run(ana, f.director, at('2026-11-13', '09:30:00'), at('2026-11-13', '10:30:00')).lastInsertRowid);
  db.prepare(`INSERT INTO kpi_review_items (review_id, kpi_id, comment) VALUES (?, ?, '')`).run(ids.review, ids.sessions);
  db.prepare(`INSERT INTO kpi_review_items (review_id, kpi_id, comment) VALUES (?, ?, '')`).run(ids.review, ids.notes);
  const entry = (k: number, day: string, v: number, source = 'self', time = '15:00:00') => db.prepare(`INSERT INTO kpi_entries (kpi_id, value, note, occurred_at, source, review_id, created_by, created_at) VALUES (?, ?, '', ?, ?, ?, ?, ?)`).run(k, v, at(day, time), source, source === 'review' ? ids.review : null, source === 'review' ? f.director : ana, at(day, time));
  entry(ids.sessions, '2026-10-30', 5); entry(ids.sessions, '2026-11-06', 6); entry(ids.sessions, '2026-11-13', 6, 'review', '10:00:00');
  entry(ids.sessions, '2026-11-20', 7); entry(ids.sessions, '2026-11-27', 6); entry(ids.sessions, '2026-12-04', 7);
  entry(ids.notes, '2026-11-02', 92);
  entry(ids.reviews, '2026-11-14', 1);

  const project = Number(db.prepare(`INSERT INTO projects (name, org_id, is_demo, created_by, created_at) VALUES ('R28 graduation', NULL, 0, ?, ?)`).run(f.director, at('2026-11-01')).lastInsertRowid);
  const col = (name: string, pos: number, done: number) => Number(db.prepare(`INSERT INTO project_columns (project_id, name, position, is_done) VALUES (?, ?, ?, ?)`).run(project, name, pos, done).lastInsertRowid);
  const doing = col('In progress', 1, 0); const done = col('Done', 2, 1);
  db.prepare(`INSERT INTO tasks (project_id, column_id, title, description, assignee_id, due_on, due_kind, priority, created_by, created_at, updated_at, completed_at) VALUES (?, ?, 'R28 set the date', '', ?, '2026-11-28', 'target', 'normal', ?, ?, ?, ?)`).run(project, done, f.director, f.director, at('2026-11-01'), at('2026-11-29'), at('2026-11-29'));
  const room = Number(db.prepare(`INSERT INTO tasks (project_id, column_id, title, description, assignee_id, due_on, due_kind, priority, created_by, created_at, updated_at) VALUES (?, ?, 'R28 book the room', 'The venue keeps the date until the deposit is paid.', ?, '2026-12-07', 'deadline', 'high', ?, ?, ?)`).run(project, doing, ben, f.director, at('2026-11-01'), at('2026-11-01')).lastInsertRowid);
  db.prepare(`INSERT INTO task_comments (task_id, author_id, body, created_at) VALUES (?, ?, 'Venue confirmed for the 14th.', ?)`).run(room, ben, at('2026-12-02'));
  db.prepare(`INSERT INTO team_ideas (title, notes, project_id, is_demo, created_by, created_at, updated_at) VALUES ('R28 alumni evening', '', NULL, 0, ?, ?, ?)`).run(f.director, at('2026-11-14'), at('2026-11-14'));
  ids.project = project;

  ids.circle = Number(db.prepare(`INSERT INTO groups (name, kind, description, facilitator_user_id, accepting, flow, is_demo, created_at) VALUES ('R28 circle', 'circle', '', ?, 1, '[]', 0, ?)`).run(ben, at('2026-11-01')).lastInsertRowid);
  const member = (u: number, note: string) => db.prepare(`INSERT INTO group_members (group_id, user_id, status, note, applied_at, decided_at) VALUES (?, ?, 'member', ?, ?, ?)`).run(ids.circle, u, note, at('2026-11-19'), at('2026-11-20'));
  member(f.users[0]!, 'R28-MEMBER-NOTE'); member(f.users[1]!, '');

  db.prepare(`INSERT INTO group_poll_answers (session_id, block_id, user_id, value, answered_at, updated_at) VALUES (?, 'word', ?, '"POLL-TEXT-SHARED"', ?, ?)`).run(f.sessions[0], f.users[1], at('2026-03-01'), at('2026-03-01'));

  const program = (db.prepare('SELECT program_id FROM dreamers WHERE id = ?').get(f.d[0]) as { program_id: number }).program_id;
  const event = Number(db.prepare(`INSERT INTO program_events (program_id, title, kind, starts_at, created_by, created_at, updated_at) VALUES (?, 'R28 Family dreams', 'inspiration', ?, ?, ?, ?)`).run(program, at('2026-11-10', '17:00:00'), f.director, at('2026-08-01'), at('2026-08-01')).lastInsertRowid);
  db.prepare('INSERT INTO program_event_attendance (event_id, user_id, recorded_by, recorded_at) VALUES (?, ?, ?, ?)').run(event, f.users[0], f.director, at('2026-11-10', '19:00:00'));
  db.prepare(`INSERT INTO journal_entries (dreamer_id, body, occurred_at, is_private, source, author_id, created_at, updated_at) VALUES (?, 'R28 a quiet weekend.', ?, 0, 'self', ?, ?, ?)`).run(f.d[0], at('2026-11-20'), f.users[0], at('2026-11-20'), at('2026-11-20'));
});
after(() => db.close());

test('r28q03: coverage over several months says "at least one in this period", never "none went without one"', () => {
  // Ben's caseload: Wilhelmina (6 Oct) and Vee (10 Nov) both had a one-on-one from 1 Oct to 30 Nov: 2 of 2.
  const out = run(ctx, 'coach_activity', { coach_id: f.coach2, from: '2026-10-01', to: '2026-11-30' });
  const d = plainForPerson(out);
  assert.ok(d.caveats.includes('From 1 Oct 2026 to 30 Nov 2026, 2 of the 2 people active in the programme now and on a caseload had a one-on-one; every one of them had at least one in this period (this is over the whole period, not month by month: a person can have gone a whole calendar month without one).'), d.caveats.join(' | '));
  assert.ok(!JSON.stringify(out).includes('none went without one'));
  // One calendar month: no note about months.
  const nov = plainForPerson(run(ctx, 'coach_activity', { coach_id: f.coach2, from: '2026-11-01', to: '2026-11-30' }));
  const line = nov.caveats.find((c) => c.startsWith('From 1 Nov 2026 to 30 Nov 2026'))!;
  assert.ok(line && !line.includes('month by month'), line);
});

test('r28q04 and r28q05: the "N more" example carries the hedge; a run counts the review value once; why this week', () => {
  // Reviews held: 1 logged on Sat 14 Nov in the quarter 1 Oct to 31 Dec, target 3: 2 more by 31 Dec.
  const reviews = m(run(ctx, 'kpi_values', { kpi_id: ids.reviews })).currentPeriod.toReachTheTargetThisPeriod;
  assert.deepEqual([reviews.more, reviews.by, reviews.countsFrom], [2, '2026-12-31', { value: 1, loggedOn: '2026-11-14' }]);
  assert.match(reviews.words, /\(“2 more by 31 Dec would reach the target, counting from the self-logged 1 logged on 14 Nov; more may already have happened and not been logged yet”\), keeping that last clause in the sentence itself/);
  // Sessions: 7 (4 Dec), 6 (27 Nov), 7 (20 Nov), 6 (13 Nov, in the review), 6 (6 Nov); 5 on 30 Oct broke it: 5 in a row.
  const out = run(ctx, 'kpi_values', { kpi_id: ids.sessions });
  const r = m(out);
  assert.deepEqual([r.runAtOrBeyondTarget.upToTheLatestValue.values, r.runAtOrBeyondTarget.upToTheLatestValue.valuesRecordedInAKpiReview], [5, 1]);
  const d = plainForPerson(out);
  assert.ok(d.method.notes.includes('In a row at or above the target up to the latest value: 5 values in a row at or above the target, 6 Nov 2026 to 4 Dec 2026 (this includes the value recorded in a KPI review, which counts like any other); before that, 5 sessions on 30 Oct 2026 missed it.'), d.method.notes.join(' | '));
  // The run up to the review (6, 6 back to 6 Nov) is only for a look-up about the review.
  assert.ok(!d.method.notes.some((x) => x.includes('up to the KPI review of')));
  assert.match(r.runAtOrBeyondTarget.words, /upToEachCompletedReview is for a question about a KPI review \(or the run at that time\) only/);
  const about = plainForPerson(run(ctx, 'kpi_values', { kpi_id: ids.sessions, since_review_id: ids.review }));
  assert.ok(about.method.notes.includes('In a row at or above the target up to the KPI review of 13 Nov 2026: 2 values in a row at or above the target, 6 Nov 2026 to 13 Nov 2026 (this includes the value recorded in a KPI review, which counts like any other); before that, 5 sessions on 30 Oct 2026 missed it.'), about.method.notes.join(' | '));
  // 4 Dec (a Friday, like the earlier values) counts for this week because the week started on Mon 30 Nov.
  const now = r.currentPeriod;
  assert.equal(now.starts, '2026-11-30');
  assert.match(now.valueLoggedThisPeriod.words, /It counts as this week’s value because it was logged on or after 2026-11-30, the day this calendar week started .* never the day of the week the owner usually logs/);
  assert.match(SYSTEM_PROMPT, /"2 more by 31 Dec would reach the target, counting from the self-logged 1 logged on 14 Nov; more may already have happened and not been logged yet"/);
  assert.match(SYSTEM_PROMPT, /keep the two apart only in counts of who logged the values/);
  assert.match(SYSTEM_PROMPT, /never add how many of the run or count were the owner's own \(no "6 of the 7 are her own values"\)/);
});

test('r28q08: one figure-check sentence for a since-the-review answer, and doubts piling up are sent back once', async () => {
  const since = m(run(ctx, 'kpi_reviews', { review_id: ids.review, asks_about_change_since: true })).reviews[0];
  // After the review (13 Nov 10:30): Ana ran 1 one-on-one (Xan, 25 Nov); she logged 7, 6 and 7. Notes within 24h is not
  // something the app records, so it is not checked.
  assert.equal(since.figureCheckSentence.sentence, 'The app records 1 one-on-one run by Ana Cruz from 14 Nov 2026 to today, beside the 7, 6 and 7 logged for “R28 sessions per week”; the other one is not checked against the app here; both are Ana Cruz’s own logged figures, which may count sessions not recorded in Dream Coach.');
  assert.match(since.figureCheckSentence.words, /is the only remark about checking the self-logged values/);
  assert.match(since.appCheckSinceReviewMeans, /give it only inside figureCheckSentence/);
  // A plain look-up has no such sentence.
  assert.equal(m(run(ctx, 'kpi_reviews', { review_id: ids.review })).reviews[0].figureCheckSentence, undefined);
  assert.equal(figureCheckSentence('Vee', [{ kpi: 'Notes', logged: [90], appCheck: null }]).sentence, 'The KPI is not checked against the app here; it is Vee’s own logged figure.');
  // The answer check: two doubt sentences, or one in the closing paragraph, on a question that does not ask about trust.
  const piled = 'Two of three commitments are not ticked done.\n\nThe app records 0 one-on-ones beside her logged 7, 6 and 7; her logged values may count sessions not recorded in Dream Coach. The app’s own figure for November is 4 of her 5.\n\nWhat is still open: two commitments.';
  assert.deepEqual(doubtPileUpCheck(piled, 'Since her review, what has Maya done?'), ['The app records 0 one-on-ones beside her logged 7, 6 and 7; her logged values may count sessions not recorded in Dream Coach.', 'The app’s own figure for November is 4 of her 5.']);
  assert.equal(doubtPileUpCheck(piled, 'Can I trust Maya’s numbers since her review?'), null);
  assert.equal(doubtPileUpCheck('Two commitments are open.\n\nThe app records 0 one-on-ones beside her logged 7; these may count sessions not recorded in Dream Coach.\n\nWhat is still open: two commitments.', 'What changed since the review?'), null);
  assert.deepEqual(doubtPileUpCheck('Two commitments are open.\n\nAll four KPIs are self-logged.', 'What changed since the review?'), ['All four KPIs are self-logged.']);
  // A "would reach the target" sentence must carry its own hedge and is not counted.
  assert.equal(doubtPileUpCheck('2 more by 31 Dec would reach the target, counting from the self-logged 1 logged on 14 Nov; more may already have happened and not been logged yet. One commitment is open.', 'How is she doing since the review?'), null);
  const model = scriptedModel([toolTurn(callTool('kpi_reviews', { review_id: ids.review, asks_about_change_since: true })), textTurn(piled), textTurn('Two of three commitments are not ticked done. Her logged sessions were 7, 6 and 7.')]);
  const ans = await askData(db, ctx.viewer, model, { question: 'Since her review, what has Ana done?' }, { now: NOW });
  assert.equal(model.requests.length, 3);
  assert.match(model.requests[2]!.messages.at(-1)!.content as string, /it has 2 remarks that check or doubt someone's self-logged figures .*Fold them all into one short neutral sentence in the middle of the answer \(kpi_reviews' figureCheckSentence/);
  assert.equal(ans.answer, 'Two of three commitments are not ticked done. Her logged sessions were 7, 6 and 7.');
  // Without kpi_reviews about change since, the pile-up check is not run (only the closing check).
  const plain = scriptedModel([textTurn('One commitment is open. All four KPIs are self-logged. The app’s own figure is 4 of 5. Nothing else changed.')]);
  await askData(db, ctx.viewer, plain, { question: 'What came out of the review?' }, { now: NOW });
  assert.equal(plain.requests.length, 1);
  assert.match(SYSTEM_PROMPT, /use kpi_reviews' figureCheckSentence .* as the only such remark, mid-answer/);
  assert.ok(!JSON.stringify(since).includes('R28-PRIVATE-REVIEW-NOTE'));
});

test('r28q10 and r28q11: a task page with no words is said; an idea the Director added is "you"', () => {
  const t = m(run(ctx, 'project_tasks', { project_id: ids.project, state: 'all' }));
  const byTitle = Object.fromEntries(t.tasks.map((x: any) => [x.title, x]));
  assert.equal(byTitle['R28 set the date'].pageHasNoDescriptionOrComments, true);
  assert.equal(byTitle['R28 book the room'].pageHasNoDescriptionOrComments, undefined);
  assert.match(SYSTEM_PROMPT, /open with board facts only: the task's column and its steps/);
  assert.match(SYSTEM_PROMPT, /the description says the venue keeps the date until the deposit is paid; the step “Pay the deposit” is not ticked/);
  assert.match(SYSTEM_PROMPT, /\(pageHasNoDescriptionOrComments\), say so/);
  assert.match(SYSTEM_PROMPT, /Use "ready when you are" only as a parenthetical about the date/);
  const out = run(ctx, 'team_ideas', {});
  const idea = m(out).ideas.find((x: any) => x.title.text === 'R28 alumni evening');
  assert.deepEqual([idea.addedBy, idea.addedByTheDirectorAsking], ['you (Dana Fixture)', true]);
  assert.match(m(out).ideaToTaskMeans, /say “you added it”, never their name in the third person/);
  assert.deepEqual(plainForPerson(out).table.rows.find((x) => x[0] === 'R28 alumni evening'), ['R28 alumni evening', null, 'You', '14 Nov 2026']);
});

test('r28q12 and r28q19: a written poll answer given twice shows its count; ratings sit together', () => {
  // Kick-off (1 Mar): Zed and Yara both wrote "POLL-TEXT-SHARED" in the anonymous poll: 2 of 2.
  const out = run(ctx, 'group_session_feedback', { group_id: f.group });
  const d = plainForPerson(out);
  const poll = d.table.rows.filter((x) => x[2] === 'Poll: One word for today' && x[0] === 'Kick-off (1 Mar 2026)');
  assert.deepEqual(poll, [['Kick-off (1 Mar 2026)', '(anonymous to the room)', 'Poll: One word for today', 'POLL-TEXT-SHARED: 2 of 2']]);
  assert.deepEqual(m(out).written.filter((w: any) => w.kind === 'poll answer').map((w: any) => [w.text, w.gaveThisAnswer, w.ofAnswered]), [['POLL-TEXT-SHARED', 2, 2]]);
  // Each session's rows: ratings first (with or without a comment), then polls.
  const kickOff = d.table.rows.filter((x) => x[0] === 'Kick-off (1 Mar 2026)').map((x) => String(x[2]));
  assert.ok(kickOff.findIndex((x) => x.startsWith('Poll')) > Math.max(...kickOff.map((x, i) => (x.startsWith('Rated') ? i : -1))), kickOff.join(' | '));
});

test('r28q13: groups_overview gives a let-in member’s application note, or says they wrote none', () => {
  const out = run(ctx, 'groups_overview', { group_id: ids.circle });
  const o = m(out);
  assert.deepEqual(o.membersWhoApplied.people, [
    { name: 'Yara Betancourt', appliedOn: '2026-11-19', letInOn: '2026-11-20', wroteNoNote: true },
    { name: 'Zed Alphason', appliedOn: '2026-11-19', letInOn: '2026-11-20', applicationNote: { writtenBy: 'Zed Alphason', appliedOn: '2026-11-19', note: { text: 'R28-MEMBER-NOTE' } } },
  ]);
  assert.match(o.membersWhoApplied.words, /for wroteNoNote say plainly that they wrote no note with their application/);
  const d = plainForPerson(out);
  assert.ok(d.caveats.includes('Members who applied and were let in: Yara Betancourt (applied 19 Nov 2026 without a note, let in 20 Nov 2026), Zed Alphason (applied 19 Nov 2026 with a note, let in 20 Nov 2026).'), d.caveats.join(' | '));
  // The note itself is for the AI only, never in what a person reads.
  assert.ok(!JSON.stringify(out.display).includes('R28-MEMBER-NOTE'));
  assert.match(SYSTEM_PROMPT, /letting someone in keeps their note, so never say the page stops showing it/);
  assert.doesNotMatch(SYSTEM_PROMPT, /once someone is let in the group page no longer shows the note/);
});

test('r28q14 and r28q22: a month a late survey can still count is still earnable; this month is decided at its end', () => {
  const month = (mo: string, state: LedgerMonth['state'], amount = 0) => ({ month: mo, index: 0, state, amount, availableFrom: null, checks: { oneOnOnes: 0, events: 0, outstandingSurveys: [] } }) as unknown as LedgerMonth;
  // Hana: Apr, May, Jul earned (600); Jun missed (no event); Aug to Nov missed for the Mid-program survey only, Nov the
  // month it can still bring back; Dec in progress, Jan to come. Most: 600 + 3 x 200 = 1,200.
  const hana = [month('2026-04', 'earned', 200), month('2026-05', 'earned', 200), month('2026-06', 'missed'), month('2026-07', 'earned', 200), ...['2026-08', '2026-09', '2026-10', '2026-11'].map((x) => month(x, 'missed')), month('2026-12', 'in_progress'), month('2027-01', 'upcoming')];
  const most = mostStillEarnable(hana, 600, { months: ['2026-11'], surveys: ['Mid-program survey'] })!;
  assert.deepEqual([most.canStillAdd, most.mostFromMonths, most.monthsStillCountableIfASurveyIsAnswered, most.canReachTheFullCap], [600, 1200, ['2026-11'], false]);
  assert.equal(most.words, 'At most 1,200 of the 2,000 can be earned from this programme’s months: 600 earned so far; Jun 2026, Aug 2026, Sep 2026 and Oct 2026 were not counted; Nov 2026 can still be counted if Mid-program survey is answered; Dec 2026 and Jan 2027 can each add 200 if counted, so the full 2,000 cannot be reached from months alone. Credits the Director adds by hand are separate from this.');
  // Without a survey that can still be answered: 600 + 2 x 200 = 1,000, as before.
  assert.equal(mostStillEarnable(hana, 600)!.mostFromMonths, 1000);
  // Only a recoverable month left (the programme's months are over): still 200 to earn.
  assert.equal(mostStillEarnable([month('2026-10', 'earned', 200), month('2026-11', 'missed')], 200, { months: ['2026-11'], surveys: ['S'] })!.mostFromMonths, 400);
  // Zed has credits on: this month (Dec) is in progress and decided at its end.
  const z = m(run(ctx, 'dream_credits', { dreamer_id: f.d[0] })).people[0];
  assert.equal(z.thisMonth.state, 'In progress');
  assert.match(z.thisMonth.decidedAtTheMonthsEnd, /^This month is decided at its end \(US Eastern time\).*never that surveys are “done”/);
  assert.deepEqual(z.byProgramme.map((b: any) => [b.usableUntil, b.usableUntilMeans]), [['2028-10-31', 'Usable until the end of 31 Oct 2028, US Eastern time.']]);
  assert.match(SYSTEM_PROMPT, /Give mostStillEarnable only when the question asks about the most they can still earn or the 2,000 ceiling/);
});

test('r28q18: all four CARE areas level is its own place, and the prompt asks for counts as they are', () => {
  // Zed's Contribution: lowest on 5 Mar; all four 8 on 5 May.
  const r = m(run(ctx, 'person_measure_history', { dreamer_id: f.d[0], measure: 'contribution' })).againstOtherAreas;
  assert.deepEqual([r.lowest, r.jointLowest, r.allFourLevel], [1, 0, 1]);
  assert.match(r.words, /allFourLevel counts occasions when all four areas had the same value/);
  assert.match(SYSTEM_PROMPT, /never write "hasn't been the lowest since <date>" unless it was lowest on its own before that date/);
  assert.match(SYSTEM_PROMPT, /Do not call a change "modest", "small", "large" or "big"/);
});

test('r28q20: the last meeting is said as such, with their own later activity', () => {
  // Zed: last one-on-one 5 May (fixture), programme event 10 Nov, a reflection on 20 Nov.
  const out = run(ctx, 'person_overview', { dreamer_id: f.d[0] });
  const o = m(out);
  assert.deepEqual(o.lastSeenAnyKind, { on: '2026-11-10', kind: 'programme event (Inspiration Session: “R28 Family dreams”)' });
  assert.match(o.lastSeenAnyKindMeans, /^Meetings only: .*never “contact of any kind”.*, and here some are more recent \(reflection on 20 Nov 2026\)\.$/);
  const d = plainForPerson(out);
  assert.ok(d.caveats.includes('Most recent one-on-one, group session or programme event: 10 Nov 2026, a programme event (Inspiration Session: “R28 Family dreams”). Their own activity in the app is more recent (reflection on 20 Nov 2026).'), d.caveats.join(' | '));
  assert.ok(!d.caveats.some((c) => c.includes('contact of any kind')));
  for (const t of PRIVATE_TEXT) assert.ok(!JSON.stringify(out).includes(t), t);
});
