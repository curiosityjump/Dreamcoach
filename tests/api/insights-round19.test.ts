/**
 * "Ask the data", evaluation round 19. Every expected figure below is worked out by hand from tests/api/insights-fixture.ts
 * plus the additions in `before`. The clock is fixed at Friday 4 Dec 2026 12:00 UTC (the Director's own day, offset 0).
 *  - kpi_values "Days to first session": several people share the latest joining date, so nobody is "the newest" (r19q05);
 *  - kpi_values and kpi_reviews: the owner's own note beside a value is read, a note beside a review's value is not (r19q08);
 *  - projects_overview: the passed targets, missed deadlines and unassigned tasks behind the counts, by title (r19q11);
 *  - list_session_plans: a plan not in the library is not a flat "no"; a ready-made plan is named as one; a session in
 *    progress comes with its status (r19q13);
 *  - compare_cohorts by group: who rose, stayed level and fell from joining the group (r19q17);
 *  - person_measure_history: counts up to the highest and each step after it (r19q18);
 *  - count_activity: of those with none, who did something else, who joined during the period, who has nothing (r19q21).
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, type DB } from '../../server/db.ts';
import { resetAndSeed } from '../../server/seed.ts';
import * as a from '../../server/insights/analytics.ts';
import * as groupPlans from '../../server/groupPlans.ts';
import * as groups from '../../server/groups.ts';
import { runTool } from '../../server/insights/tools.ts';
import { SYSTEM_PROMPT } from '../../server/insights/ask.ts';
import { displayForPerson, FOR_THE_AI } from '../../server/insights/forPerson.ts';
import { buildFixture, viewerFor, PRIVATE_TEXT, KPI_OWN_NOTE, type Fixture } from './insights-fixture.ts';

const NOW = new Date('2026-12-04T12:00:00.000Z');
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

/**
 * Added to the base fixture (Ana Cruz coaches Zed, Yara, Xan; Ben Diaz coaches Wilhelmina and Vee, both joined 5 Jan;
 * Ana's KPI "Fixture sessions held" has 3, 5, 7 on 1 Mar, 1 Apr, 1 May, each with her own note KPI_OWN_NOTE):
 *  - Ben's one-on-one with Wilhelmina on 20 Jan (15 days after joining); Ben's KPI "Days to first session" (monthly,
 *    target 7, down, set up 28 Aug): 6 on 1 Sep, 7 on 2 Oct.
 *  - A KPI review of Ana completed 11 Nov 16:00, its commitment "Send a reminder on the 20th" not ticked; 5 recorded in
 *    it (with a note on the review's value); then Ana's own 6 on 18 Nov with "The reminder on the 20th helped.", and
 *    8 on 25 Nov with no note.
 *  - "R19 project" (To do / Done): done 1 of 4; a target passed (Ana, 24 Nov), a missed deadline (Ben, 30 Nov) and an
 *    unassigned task (deadline 2 Mar 2027).
 *  - Session plans: one session from the ready-made "Dream Circle: the classic", live since 3 Dec 15:24 (20 hours by
 *    now), Zed a member who has not joined; one ended session from Dana's plan "R19 gone plan", deleted since.
 *  - Xan's Alignment: 3 (1 Apr, one-on-one), 5 (1 May, own check-in), 7 (1 Jun, one-on-one), 6 (1 Jul, one-on-one),
 *    5 (1 Aug, own check-in).
 *  - The Fixture cohort's members are marked as let in on 25 Apr.
 *  - Ben's dreamers in 4 Nov to 4 Dec: Vee answered "R19 survey" on 14 Nov and applied to "R19 circle" on 30 Nov
 *    (waiting); "R19 Newcomer" joined on 3 Dec; Wilhelmina has nothing.
 */
before(() => {
  db = openDatabase(':memory:');
  resetAndSeed(db);
  f = buildFixture(db);
  ctx = { db, viewer: viewerFor(db, f.director), now: NOW };
  const [ana, ben, dana] = [f.coach1, f.coach2, f.director];
  const director = viewerFor(db, dana);

  // Ben's dreamers and his "Days to first session".
  db.prepare(`INSERT INTO coaching_sessions (dreamer_id, coach_user_id, status, occurred_at, completed_at, notes, focus, created_at, updated_at) VALUES (?, ?, 'completed', ?, ?, '', '', ?, ?)`).run(f.d[3], ben, at('2026-01-20'), at('2026-01-20', '16:00:00'), at('2026-01-20'), at('2026-01-20'));
  const entry = (kpi: number, v: number, iso: string, by: number, note = '', review: number | null = null) => db.prepare(`INSERT INTO kpi_entries (kpi_id, value, note, occurred_at, source, review_id, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(kpi, v, note, iso, review ? 'review' : 'self', review, by, iso);
  ids.days = Number(db.prepare(`INSERT INTO kpis (user_id, role, name, description, unit, direction, target, cadence, created_by, created_at, updated_at) VALUES (?, 'coach', 'Days to first session', '', 'days', 'down', 7, 'monthly', ?, ?, ?)`).run(ben, ben, at('2026-08-28'), at('2026-08-28')).lastInsertRowid);
  entry(ids.days, 6, at('2026-09-01'), ben); entry(ids.days, 7, at('2026-10-02'), ben);

  // A KPI review of Ana, an open commitment, and her own notes since.
  ids.review = Number(db.prepare(`INSERT INTO kpi_reviews (subject_user_id, director_user_id, status, notes, private_notes, commitments, started_at, completed_at) VALUES (?, ?, 'completed', '', 'R19-PRIVATE-REVIEW-NOTE', ?, ?, ?)`)
    .run(ana, dana, JSON.stringify([{ id: 'c1', text: 'Send a reminder on the 20th', done: false }]), at('2026-11-11', '15:00:00'), at('2026-11-11', '16:00:00')).lastInsertRowid);
  db.prepare(`INSERT INTO kpi_review_items (review_id, kpi_id, comment) VALUES (?, ?, '')`).run(ids.review, f.kpi);
  entry(f.kpi, 5, at('2026-11-11', '15:30:00'), dana, 'R19-REVIEW-ENTRY-NOTE', ids.review);
  entry(f.kpi, 6, at('2026-11-18'), ana, 'The reminder on the 20th helped.');
  entry(f.kpi, 8, at('2026-11-25'), ana);

  // A project.
  const project = Number(db.prepare(`INSERT INTO projects (name, description, color, is_demo, created_by, created_at) VALUES ('R19 project', '', 'teal', 0, ?, ?)`).run(dana, at('2026-11-01')).lastInsertRowid);
  const todo = Number(db.prepare(`INSERT INTO project_columns (project_id, name, position, is_done) VALUES (?, 'To do', 0, 0)`).run(project).lastInsertRowid);
  const done = Number(db.prepare(`INSERT INTO project_columns (project_id, name, position, is_done) VALUES (?, 'Done', 1, 1)`).run(project).lastInsertRowid);
  const task = (title: string, col: number, who: number | null, due: string | null, kind: string, completed: string | null = null) => Number(db.prepare(`INSERT INTO tasks (project_id, column_id, title, assignee_id, due_on, due_kind, priority, labels, checklist, position, created_by, created_at, updated_at, completed_at) VALUES (?, ?, ?, ?, ?, ?, 'normal', '[]', '[]', 0, ?, ?, ?, ?)`)
    .run(project, col, title, who, due, kind, dana, at('2026-11-01'), at('2026-11-01'), completed).lastInsertRowid);
  task('R19 done', done, ana, null, 'target', at('2026-11-20'));
  ids.passed = task('R19 passed target', todo, ana, '2026-11-24', 'target');
  ids.missed = task('R19 missed deadline', todo, ben, '2026-11-30', 'deadline');
  ids.unassigned = task('R19 unassigned', todo, null, '2027-03-02', 'deadline');

  // Session plans: a ready-made plan's session (live), and a session from a plan deleted since (ended).
  const mk = (name: string, accepting = 1) => Number(db.prepare(`INSERT INTO groups (name, kind, description, facilitator_user_id, accepting, flow, is_demo, created_at) VALUES (?, 'circle', '', ?, ?, '[]', 0, ?)`).run(name, dana, accepting, at('2026-11-01')).lastInsertRowid);
  ids.starterGroup = mk('R19 starter group');
  db.prepare(`INSERT INTO group_members (group_id, user_id, status, note, applied_at, decided_at) VALUES (?, ?, 'member', '', ?, ?)`).run(ids.starterGroup, f.users[0], at('2026-11-02'), at('2026-11-02'));
  const live = groups.startSession(db, director, ids.starterGroup, { starter: 'circle-classic', title: 'Starter session' });
  db.prepare('UPDATE group_sessions SET started_at = ? WHERE id = ?').run(at('2026-12-03', '15:24:00'), live.id);
  const gone = groupPlans.createPlan(db, director, { name: 'R19 gone plan', starter: 'circle-classic' });
  ids.goneGroup = mk('R19 gone group');
  const s = groups.startSession(db, director, ids.goneGroup, { planId: gone.id, title: 'From the gone plan' });
  db.prepare(`UPDATE group_sessions SET status = 'ended', started_at = ?, ended_at = ? WHERE id = ?`).run(at('2026-11-18', '18:00:00'), at('2026-11-18', '19:00:00'), s.id);
  groupPlans.deletePlan(db, director, gone.id);

  // Xan's Alignment.
  const rate = (value: number, day: string, self: boolean) => {
    const checkIn = self ? Number(db.prepare('INSERT INTO check_ins (dreamer_id, occurred_at, created_by, created_at) VALUES (?, ?, ?, ?)').run(f.d[2], at(day), f.users[2], at(day)).lastInsertRowid) : null;
    db.prepare(`INSERT INTO ratings (dreamer_id, category, value, occurred_at, source, session_id, check_in_id, recorded_by, is_private, created_at, updated_at) VALUES (?, 'alignment', ?, ?, ?, NULL, ?, ?, 0, ?, ?)`)
      .run(f.d[2], value, at(day), self ? 'self' : 'session', checkIn, self ? f.users[2] : ana, at(day), at(day));
  };
  rate(3, '2026-04-01', false); rate(5, '2026-05-01', true); rate(7, '2026-06-01', false); rate(6, '2026-07-01', false); rate(5, '2026-08-01', true);

  // The Fixture cohort, let in on 25 Apr.
  db.prepare(`UPDATE group_members SET decided_at = ? WHERE group_id = ? AND status = 'member'`).run(at('2026-04-25', '09:00:00'), f.group);

  // Ben's dreamers in November.
  const survey = Number(db.prepare(`INSERT INTO surveys (title, description, status, anonymous, is_demo, created_by, created_at, updated_at, sent_at, closed_at) VALUES ('R19 survey', '', 'closed', 0, 0, ?, ?, ?, ?, ?)`).run(dana, at('2026-11-10'), at('2026-11-10'), at('2026-11-10'), at('2026-11-30')).lastInsertRowid);
  db.prepare('INSERT INTO survey_recipients (survey_id, user_id, org_id, sent_at, submitted_at) VALUES (?, ?, ?, ?, ?)').run(survey, f.users[4], f.org2, at('2026-11-10'), at('2026-11-14'));
  ids.circle = mk('R19 circle');
  db.prepare(`INSERT INTO group_members (group_id, user_id, status, note, applied_at) VALUES (?, ?, 'applied', 'R19-APPLICATION-NOTE', ?)`).run(ids.circle, f.users[4], at('2026-11-30'));
  const nu = Number(db.prepare(`INSERT INTO users (email, password_hash, name, role, created_at, views, is_demo) VALUES ('r19.newcomer@fixture.test', 'x', 'R19 Newcomer', 'dreamer', ?, '["dreamer"]', 0)`).run(at('2026-12-03')).lastInsertRowid);
  db.prepare(`INSERT INTO dreamers (user_id, coach_user_id, program_id, status, joined_on, about) VALUES (?, ?, (SELECT program_id FROM dreamers LIMIT 1), 'active', '2026-12-03', '')`).run(nu, ben);
});
after(() => db.close());

test('r19q05: several people joined on the latest date, so nobody is “the newest”; their first one-on-ones all listed', () => {
  const out = run(ctx, 'kpi_values', { kpi_id: ids.days, sets_beside_the_app: true });
  const o = m(out).firstOneOnOnesInTheApp;
  // The period starts with the month before the first value (1 Sep): 1 Aug. Ben's dreamers: Vee and Wilhelmina, both
  // joined 5 Jan (R19 Newcomer, 3 Dec, joined after it and is the one latest joiner: see below).
  assert.equal(o.since, '2026-08-01');
  assert.deepEqual(o.latestJoining, { on: '2026-12-03', joinedThatDay: ['R19 Newcomer'], newestAmongTheirDreamers: 'R19 Newcomer' });
  // Without the newcomer (looked at as of before he joined): a tie on 5 Jan.
  db.prepare(`UPDATE dreamers SET coach_user_id = ? WHERE joined_on = '2026-12-03' AND coach_user_id = ?`).run(f.coach1, f.coach2);
  try {
    const tied = run(ctx, 'kpi_values', { kpi_id: ids.days, sets_beside_the_app: true });
    const t = m(tied).firstOneOnOnesInTheApp;
    assert.deepEqual(t.latestJoining, { on: '2026-01-05', joinedThatDay: ['Vee Epsilonas', 'Wilhelmina Deltoro'], noSingleNewest: '2 people joined on 2026-01-05, the latest joining date: none of them is “the newest”' });
    assert.equal(t.newestAmongTheirDreamers, undefined);
    assert.equal(t.noneJoinedAfter, '2026-01-05');
    // Wilhelmina's first one-on-one: 20 Jan, 15 days after joining; Vee has none.
    assert.deepEqual(t.firstOneOnOnesOutsideThePeriod.map((x: any) => [x.name, x.firstOneOnOneOn, x.daysToFirstOneOnOne]), [['Vee Epsilonas', null, null], ['Wilhelmina Deltoro', '2026-01-20', 15]]);
    const d = plainForPerson(tied);
    assert.ok(d.caveats.includes('In the app, for Ben Diaz’s dreamers now: nobody joined since 1 Aug 2026. Nobody has joined as one of their dreamers since 5 Jan 2026 (2 people joined that day, none of them later than the others: Vee Epsilonas and Wilhelmina Deltoro), so the app has no later first one-on-one to set beside a logged value. Their first one-on-ones, all before this period: Vee Epsilonas none yet (joined 5 Jan 2026); Wilhelmina Deltoro 20 Jan 2026 (15 days after joining 5 Jan 2026).'), d.caveats.join(' | '));
    assert.ok(!d.caveats.some((c: string) => /the newest/.test(c)));
    assert.match(t.words, /Call one person “the newest” only when latestJoining has newestAmongTheirDreamers/);
  } finally {
    db.prepare(`UPDATE dreamers SET coach_user_id = ? WHERE joined_on = '2026-12-03' AND coach_user_id = ?`).run(f.coach2, f.coach1);
  }
});

test('r19q08: the owner’s own notes beside their values are read and attributed; a note on a review’s value is not', () => {
  const out = run(ctx, 'kpi_values', { kpi_id: f.kpi, since_review_id: ids.review });
  const r = m(out);
  // Values: 3, 5, 7 (own, with KPI_OWN_NOTE), 5 recorded in the review (its note not read), 6 (own note), 8 (no note).
  assert.deepEqual(r.values.map((v: any) => [v.on, v.value, v.ownersOwnWordsWrittenWithIt?.text ?? null]), [
    ['2026-03-01', 3, KPI_OWN_NOTE], ['2026-04-01', 5, KPI_OWN_NOTE], ['2026-05-01', 7, KPI_OWN_NOTE],
    ['2026-11-11', 5, null], ['2026-11-18', 6, 'The reminder on the 20th helped.'], ['2026-11-25', 8, null],
  ]);
  assert.equal(r.ownersNotesBesideTheValues.valuesWithANote, 4);
  assert.match(r.ownersNotesBesideTheValues.words, /never say it caused the change/);
  // Since the review (completed 11 Nov 16:00): 6 on 18 Nov with her note, 8 on 25 Nov.
  assert.deepEqual(r.sinceTheReview.valuesAfterTheReview.map((v: any) => [v.on, v.value, v.ownersOwnWordsWrittenWithIt ?? null]), [['2026-11-18', 6, { text: 'The reminder on the 20th helped.', by: 'Ana Cruz' }], ['2026-11-25', 8, null]]);
  const d = plainForPerson(out);
  assert.deepEqual(out.display!.table.columns, ['Date', 'Value (sessions)', 'On target', 'Ana Cruz’s note', 'Logged']);
  assert.deepEqual(out.display!.table.rows[4], ['18 Nov 2026', 6, 'Yes', 'The reminder on the 20th helped.', 'By Ana Cruz']);
  assert.match(d.method.data, /Ana Cruz’s own notes beside their values are read; a note written beside a value recorded in a KPI review is not\./);
  assert.ok(!JSON.stringify(out).includes('R19-REVIEW-ENTRY-NOTE'));

  // kpi_reviews: the open commitment, and the notes Ana wrote beside her own values after the review.
  const rv = run(ctx, 'kpi_reviews', { review_id: ids.review });
  const review = m(rv).reviews[0];
  assert.deepEqual(review.commitments, [{ text: 'Send a reminder on the 20th', done: false }]);
  assert.deepEqual(review.ownNotesBesideValuesSinceTheReview.notes, [{ kpi: 'Fixture sessions held', on: '2026-11-18', value: 6, wordsWrittenWithIt: { text: 'The reminder on the 20th helped.', by: 'Ana Cruz' } }]);
  const rd = plainForPerson(rv);
  assert.ok((rd.table!.rows as unknown[][]).some((row) => row[0] === 'Ana Cruz’s note with “Fixture sessions held” on 18 Nov 2026' && row.at(-1) === 'The reminder on the 20th helped.'));
  for (const s of ['R19-REVIEW-ENTRY-NOTE', 'R19-PRIVATE-REVIEW-NOTE', ...PRIVATE_TEXT]) assert.ok(!JSON.stringify([rv, out]).includes(s), s);
  assert.match(SYSTEM_PROMPT, /look in ownNotesBesideValuesSinceTheReview \(and in kpi_values' ownersOwnWordsWrittenWithIt\) for a note by the KPI's owner/);
});

test('r19q11: projects_overview names the missed deadlines, passed targets and unassigned tasks behind its counts', () => {
  const out = run(ctx, 'projects_overview', {});
  const p = m(out).projects.find((x: any) => x.name === 'R19 project');
  assert.equal(p.doneShare, '1 of 4 tasks done (25%)');
  assert.deepEqual([p.missedDeadlines, p.passedTargets, p.openWithNoOneAssigned], [1, 1, 1]);
  assert.deepEqual(p.missedDeadlineTasks, [{ taskId: ids.missed, title: 'R19 missed deadline', with: 'Ben Diaz', date: 'Deadline 30 Nov 2026 (missed)' }]);
  assert.deepEqual(p.passedTargetTasks, [{ taskId: ids.passed, title: 'R19 passed target', with: 'Ana Cruz', date: 'Target 24 Nov 2026 (passed: ready when you are)' }]);
  assert.deepEqual(p.unassignedOpenTasks, [{ taskId: ids.unassigned, title: 'R19 unassigned', with: 'no one assigned', date: 'Deadline 2 Mar 2027' }]);
  assert.match(m(out).progressMeans, /Do not rank the projects/);
  const d = plainForPerson(out);
  assert.ok(d.method.notes.includes('R19 project: missed deadlines: R19 missed deadline (Ben Diaz, deadline 30 Nov 2026). targets passed: R19 passed target (Ana Cruz, target 24 Nov 2026). no one assigned: R19 unassigned (no one assigned, deadline 2 Mar 2027).'), d.method.notes.join(' | '));
  assert.match(SYSTEM_PROMPT, /For how far along each project is \(each one, not which is ahead\)/);
});

test('r19q13: a plan not in the library is not a flat no; a ready-made plan is named as one; a live session has its status', () => {
  const out = run(ctx, 'list_session_plans', {});
  const r = m(out);
  assert.deepEqual(r.sessionsFromPlansNotInYourLibrary, [{ planName: 'R19 gone plan', sessions: [{ group: 'R19 gone group', session: 'From the gone plan', on: '2026-11-18' }] }]);
  assert.match(r.notInYourLibraryMeans, /say “not from any plan in your library now”, never a flat no/);
  assert.deepEqual(r.sessionsFromReadyMadePlans, [{ group: 'R19 starter group', session: 'Starter session', on: '2026-12-03', readyMadePlan: 'Dream Circle: the classic' }]);
  // 3 Dec 15:24 to 4 Dec 12:00: 20 hours 36 minutes, so 20 hours. Nobody let in; Zed has not joined; 2 polls not opened.
  const { words, ...live } = r.sessionsInProgress[0];
  assert.deepEqual(live, { group: 'R19 starter group', session: 'Starter session', on: '2026-12-03', hoursSinceItStarted: 20, letInSoFar: 0, waitingToBeLetIn: [], membersNotJoinedYet: ['Zed Alphason'], polls: { polls: 2, notOpenedYet: 2, openNow: 0, closed: 0 } });
  assert.match(words, /do not guess why it is still open/);
  const d = plainForPerson(out);
  assert.ok(d.caveats.includes('Sessions started from a plan that is not in your plan library now (only its name is shown, so whose plan it was, and whether it has since been deleted or changed, cannot be read here): “R19 gone plan”: R19 gone group: From the gone plan (18 Nov 2026).'), d.caveats.join(' | '));
  assert.ok(d.caveats.includes('Started from a ready-made plan: R19 starter group: Starter session (3 Dec 2026, in progress) from “Dream Circle: the classic”.'));
  assert.ok(d.caveats.includes('In progress: R19 starter group: Starter session (3 Dec 2026, in progress): started 20 hours ago and still marked in progress; nobody let in yet; members who have not joined it: Zed Alphason. Neither of its 2 polls has been opened yet.'), d.caveats.join(' | '));
  assert.ok(!(out.display!.table.rows as unknown[][]).some((row) => row[0] === 'Dream Circle: the classic' && row[1] === 'Not in your library'));
  assert.match(SYSTEM_PROMPT, /is "not from any plan in your library now", never a flat "no"/);
});

test('r19q17: from joining the group, who rose, stayed level and fell; lead with it when asked “since they joined”', () => {
  const out = run(ctx, 'compare_cohorts', { measure: 'satisfaction', by: 'group', mode: 'change_first_to_last' });
  const j = m(out).fromJoiningTheGroup.rows.find((x: any) => x.name === 'Dream Accelerator: Fixture cohort');
  // Let in 25 Apr: Zed 6 (15 Apr) to 9, Yara 5 (20 Apr; the private 10 on 25 Apr is not read) to 5, Xan 6 (10 Mar) to 4.
  assert.deepEqual([j.people, j.meanAtStart, j.meanAtEnd, j.meanChange], [3, 5.67, 6, 0.33]);
  // Round 20: each person's own start, end and change on this basis too (let in on 25 Apr: Zed 6 on 15 Apr to 9; Yara 5
  // on 20 Apr to 5; Xan 6 on 10 Mar to 4).
  assert.deepEqual(j.eachPerson, { rose: ['Zed Alphason'], level: ['Yara Betancourt'], fell: [{ name: 'Xan Gammage', from: 6, to: 4, change: -2 }], people: [{ name: 'Zed Alphason', joinedOn: '2026-04-25', from: 6, to: 9, change: 3 }, { name: 'Yara Betancourt', joinedOn: '2026-04-25', from: 5, to: 5, change: 0 }, { name: 'Xan Gammage', joinedOn: '2026-04-25', from: 6, to: 4, change: -2 }] });
  assert.match(m(out).fromJoiningTheGroup.words, /lead with these figures and give the first-value figures \(the table rows\) second/);
  const d = plainForPerson(out);
  assert.ok(d.method.notes.some((n: string) => n.includes('Dream Accelerator: Fixture cohort 5.67 to 6.00 (+0.33, 3 people), 1 rose, 1 level (Yara Betancourt), 1 fell (Xan Gammage 6.00 to 4.00)') && n.includes('The day someone joined is the day they were let into the group')), d.method.notes.join(' | '));
  assert.match(SYSTEM_PROMPT, /When the question itself says "since they joined"/);
});

test('r19q18: counts up to the highest and each step after it, by source', () => {
  const out = run(ctx, 'person_measure_history', { dreamer_id: f.d[2], measure: 'alignment' });
  const r = m(out);
  assert.deepEqual(r.valuesFrom.selfCheckIns + r.valuesFrom.recordedInOneOnOnes, 5);
  const s = r.sinceTheHighest;
  // 3, 5, 7 up to the highest (1 Jun): 3 values, 2 from one-on-ones and 1 own check-in; then 7 to 6 (1 Jul, one-on-one)
  // and 6 to 5 (1 Aug, own check-in): two steps down.
  assert.deepEqual([s.highest, s.lastAtTheHighestOn, s.upToTheHighest, s.fallsAfterTheHighest], [7, '2026-06-01', { values: 3, selfCheckIns: 1, recordedInOneOnOnes: 2, from: '2026-04-01', to: '2026-06-01' }, 2]);
  assert.deepEqual(s.stepsAfterTheHighest, [
    { on: '2026-07-01', from: 7, to: 6, step: -1, source: 'one-on-one, recorded by Ana Cruz' },
    { on: '2026-08-01', from: 6, to: 5, step: -1, source: 'self check-in' },
  ]);
  assert.match(s.words, /2 steps down here/);
  const d = plainForPerson(out);
  assert.ok(d.method.notes.includes('Up to the latest time it was at its highest (7 on 1 Jun 2026): 3 values (2 from one-on-ones, 1 from self check-ins). After it: 7 to 6 on 1 Jul 2026 (one-on-one, recorded by Ana Cruz); 6 to 5 on 1 Aug 2026 (self check-in).'), d.method.notes.join(' | '));
  // A series whose latest value is its highest has no such block (Zed's Satisfaction: 4, 6, 7, 9).
  assert.equal(m(run(ctx, 'person_measure_history', { dreamer_id: f.d[0], measure: 'satisfaction' })).sinceTheHighest, undefined);
});

test('r19q21: of those with none, who did something else, who joined during the period and who has nothing', () => {
  const out = run(ctx, 'count_activity', { kind: 'any_check_in_or_session', cohort: { coach_id: f.coach2 }, from: '2026-11-04', to: '2026-12-04' });
  const r = m(out);
  assert.deepEqual(r.peopleWithNone, ['R19 Newcomer', 'Vee Epsilonas', 'Wilhelmina Deltoro']);
  const o = r.ofThoseWithNone;
  assert.deepEqual(o.didSomethingElseOfTheirOwn, [{ name: 'Vee Epsilonas', what: [{ on: '2026-11-14', what: 'answered the survey “R19 survey”' }, { on: '2026-11-30', what: 'applied to R19 circle (waiting for a decision)' }] }]);
  assert.deepEqual(o.joinedDuringThePeriod, [{ name: 'R19 Newcomer', joinedOn: '2026-12-03' }]);
  assert.deepEqual(o.nothingOfTheirOwnInTheseDates, ['Wilhelmina Deltoro']);
  const words = 'Of the 3 with none: 1 did something else of their own in these dates (Vee Epsilonas: answered the survey “R19 survey” 14 Nov 2026, applied to R19 circle (waiting for a decision) 30 Nov 2026); 1 joined during the period (R19 Newcomer, 3 Dec 2026); 1 had nothing of their own in these dates (Wilhelmina Deltoro).';
  assert.equal(o.words, words);
  assert.match(o.means, /Copy the counts from words; never count these yourself/);
  const d = plainForPerson(out);
  assert.ok(d.method.notes.includes(words), d.method.notes.join(' | '));
  assert.ok(!JSON.stringify(out).includes('R19-APPLICATION-NOTE'));
  assert.match(SYSTEM_PROMPT, /use count_activity's ofThoseWithNone/);
});
