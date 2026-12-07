/**
 * "Ask the data", evaluation round 3: results now say what is right on a line, what was never there to begin with, and
 * who gave what, so the answer does not have to guess. Every expected figure below is worked out by hand from
 * tests/api/insights-fixture.ts plus the additions in `before`. The clock is fixed at 1 Jul 2026 20:00 UTC, and the
 * Director's own day is 1 Jul 2026.
 *  - coach_activity: the most recent one-on-one before the period, flagged when it is exactly on the line (r3q03);
 *  - kpi_overview: every KPI's "what it counts" in the notes, not the first 12; first-value dates differ (r3q04);
 *  - kpi_values: when the KPI was set up and first logged; who logged covers only these values (r3q05);
 *  - kpi_reviews: on target now for the first time, or back on target, from the values before the review (r3q07);
 *  - project_tasks: an unassigned look-up also lists what at the same filters IS assigned, with missed deadlines,
 *    importance_at_least, and tasks with the Director asking (r3q10);
 *  - group_session_feedback and groups_overview: no "0 of 0" rows for a poll never opened, a session in progress is
 *    "not let in yet", anonymous polls are said, no field names in the Director's caveats, descriptions (r3q12, r3q13, r3q17);
 *  - survey_response_rates: paused people, and "did not answer" for a closed survey (r3q14);
 *  - compare_cohorts: start and end to 2 decimals when 1 would not subtract to the change, short spans, where values
 *    came from, and "more than 30 days old" by calendar day (r3q16, r3q17);
 *  - shared_writing: "entries", the dates left out, and the caveat rewritten when a later look-up read them (r3q19);
 *  - the prompt carries the round 3 rules.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, type DB } from '../../server/db.ts';
import { resetAndSeed } from '../../server/seed.ts';
import type { Viewer } from '../../server/auth.ts';
import * as a from '../../server/insights/analytics.ts';
import { runTool } from '../../server/insights/tools.ts';
import { SYSTEM_PROMPT, askData, rangesCover } from '../../server/insights/ask.ts';
import { callTool, scriptedModel, textTurn, toolTurn } from '../../server/insights/fakeModel.ts';
import { buildFixture, viewerFor, type Fixture } from './insights-fixture.ts';

const NOW = new Date('2026-07-01T20:00:00.000Z');
let db: DB; let f: Fixture; let real: Viewer; let ctx: a.Ctx;
let backKpi = 0; let review = 0; let project = 0; let circle = 0; let ended = 0; let liveSession = 0;
const benKpis: number[] = [];

/**
 * Added to the base fixture (Ana Cruz coaches Zed, Yara, Xan; Ben Diaz coaches Wilhelmina, Vee; Dana is the Director).
 * Completed one-on-ones in the base fixture: Zed 20 Mar and 5 May, Yara 21 Mar (all run by Ana).
 *  - Ben ran a one-on-one with Wilhelmina on 17 Jun 15:00 UTC: exactly 14 days before 1 Jul.
 *  - Wilhelmina's satisfaction: 8 on 1 Feb (base, from a session), and now 10 on 1 Jun 15:00 from a self check-in.
 *  - Ben has 14 KPIs "R3 KPI 1".."R3 KPI 14", each with a description; KPI 1 has a value on 1 Jun, KPI 2 on 15 Jun.
 *  - Ana's KPI "Back again" (target 5, higher is better): 6 on 1 Mar (on target), 4 on 1 Apr, 7 on 1 May. A completed
 *    review of Ana on 15 Apr covers "Fixture sessions held" (3, 5, then 7: never on target before) and "Back again".
 *  - A project "Round three": "Speaker" (critical, deadline 30 Jun, with Dana: missed), "Room" (important, target
 *    3 Jul, with Ana), "Loose" (normal, no one), "Low" (nice to have, no one).
 *  - A circle "R3 circle" (Ana facilitates; members Zed and Yara; description "Six sessions, now finished."):
 *    "Ended R3" on 1 Jun: Zed came and rated 8, Yara was not there; an anonymous choice poll "Pick one" (closed; Zed
 *    chose "A") and a choice poll "Never" that was never opened. "Live R3", live since 1 Jul 19:00, nobody let in,
 *    with a choice poll "Later" not opened yet.
 *  - Vee wrote 85 short shared entries, one a day from 1 Oct 2025 to 24 Dec 2025.
 */
before(() => {
  db = openDatabase(':memory:');
  resetAndSeed(db);
  f = buildFixture(db);
  real = viewerFor(db, f.director);
  ctx = { db, viewer: real, now: NOW };
  const [ana, ben, dana] = [f.coach1, f.coach2, f.director];
  db.prepare(`INSERT INTO coaching_sessions (dreamer_id, coach_user_id, status, occurred_at, completed_at, notes, focus, created_at, updated_at) VALUES (?, ?, 'completed', ?, ?, '', '', ?, ?)`).run(f.d[3], ben, '2026-06-17T15:00:00.000Z', '2026-06-17T16:00:00.000Z', '2026-06-17T15:00:00.000Z', '2026-06-17T15:00:00.000Z');
  db.prepare(`INSERT INTO ratings (id, dreamer_id, category, value, occurred_at, source, session_id, check_in_id, recorded_by, is_private, created_at, updated_at) VALUES (?, ?, 'satisfaction', 10, ?, 'self', NULL, NULL, ?, 0, ?, ?)`).run(990_100_001, f.d[3], '2026-06-01T15:00:00.000Z', f.users[3], '2026-06-01T15:00:00.000Z', '2026-06-01T15:00:00.000Z');

  const kpi = (user: number, name: string, description: string, unit: string, direction: string, target: number, cadence: string) => Number(db.prepare(`INSERT INTO kpis (user_id, role, name, description, unit, direction, target, cadence, created_by, created_at, updated_at) VALUES (?, 'coach', ?, ?, ?, ?, ?, ?, ?, '2026-03-01T00:00:00.000Z', '2026-03-01T00:00:00.000Z')`).run(user, name, description, unit, direction, target, cadence, user).lastInsertRowid);
  const entry = (k: number, value: number, at: string, by: number) => db.prepare(`INSERT INTO kpi_entries (kpi_id, value, note, occurred_at, source, review_id, created_by, created_at) VALUES (?, ?, '', ?, 'self', NULL, ?, ?)`).run(k, value, at, by, at);
  for (let i = 1; i <= 14; i++) benKpis.push(kpi(ben, `R3 KPI ${i}`, `Counts thing ${i}`, '', 'up', 5, 'monthly'));
  entry(benKpis[0]!, 4, '2026-06-01T15:00:00.000Z', ben);
  entry(benKpis[1]!, 6, '2026-06-15T15:00:00.000Z', ben);
  backKpi = kpi(ana, 'Back again', '', '', 'up', 5, 'monthly');
  entry(backKpi, 6, '2026-03-01T15:00:00.000Z', ana); entry(backKpi, 4, '2026-04-01T15:00:00.000Z', ana); entry(backKpi, 7, '2026-05-01T15:00:00.000Z', ana);
  review = Number(db.prepare(`INSERT INTO kpi_reviews (subject_user_id, director_user_id, status, notes, private_notes, commitments, started_at, completed_at) VALUES (?, ?, 'completed', '', '', '[]', '2026-04-15T11:00:00.000Z', '2026-04-15T12:00:00.000Z')`).run(ana, dana).lastInsertRowid);
  for (const k of [f.kpi, backKpi]) db.prepare(`INSERT INTO kpi_review_items (review_id, kpi_id, comment) VALUES (?, ?, '')`).run(review, k);

  project = Number(db.prepare(`INSERT INTO projects (name, description, color, is_demo, created_by, created_at) VALUES ('Round three', '', 'teal', 0, ?, '2026-06-01T00:00:00.000Z')`).run(dana).lastInsertRowid);
  const todo = Number(db.prepare(`INSERT INTO project_columns (project_id, name, position, is_done) VALUES (?, 'To do', 0, 0)`).run(project).lastInsertRowid);
  db.prepare(`INSERT INTO project_columns (project_id, name, position, is_done) VALUES (?, 'Done', 1, 1)`).run(project);
  const task = (title: string, who: number | null, due: string | null, kind: string, priority: string) => db.prepare(`INSERT INTO tasks (project_id, column_id, title, assignee_id, due_on, due_kind, priority, labels, checklist, position, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, '[]', '[]', 0, ?, '2026-06-01T00:00:00.000Z', '2026-06-01T00:00:00.000Z')`).run(project, todo, title, who, due, kind, priority, dana);
  task('Speaker', dana, '2026-06-30', 'deadline', 'urgent'); task('Room', ana, '2026-07-03', 'target', 'high');
  task('Loose', null, null, 'target', 'normal'); task('Low', null, null, 'target', 'low');

  circle = Number(db.prepare(`INSERT INTO groups (name, kind, description, facilitator_user_id, accepting, flow, is_demo, created_at) VALUES ('R3 circle', 'circle', 'Six sessions, now finished.', ?, 0, '[]', 0, '2026-05-01T00:00:00.000Z')`).run(ana).lastInsertRowid);
  for (const u of [f.users[0], f.users[1]]) db.prepare(`INSERT INTO group_members (group_id, user_id, status, note, applied_at, decided_at) VALUES (?, ?, 'member', '', ?, ?)`).run(circle, u, '2026-05-01T00:00:00.000Z', '2026-05-01T00:00:00.000Z');
  const choice = (id: string, title: string, state: string, anonymous: boolean) => ({ id, type: 'poll', title, startsLocked: false, locked: false, poll: { kind: 'single', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], showResults: 'after', anonymous, state } });
  ended = Number(db.prepare(`INSERT INTO group_sessions (group_id, title, status, flow, current_step, started_by, started_at, ended_at) VALUES (?, 'Ended R3', 'ended', ?, 0, ?, '2026-06-01T18:00:00.000Z', '2026-06-01T19:00:00.000Z')`).run(circle, JSON.stringify([choice('pick', 'Pick one', 'closed', true), choice('never', 'Never', 'ready', false)]), ana).lastInsertRowid);
  db.prepare(`INSERT INTO group_session_attendees (session_id, user_id, status, requested_at, decided_at, rating, rating_comment, was_in) VALUES (?, ?, 'approved', ?, ?, 8, '', 1)`).run(ended, f.users[0], '2026-06-01T18:00:00.000Z', '2026-06-01T18:00:00.000Z');
  db.prepare(`INSERT INTO group_poll_answers (session_id, block_id, user_id, value, answered_at, updated_at) VALUES (?, 'pick', ?, ?, ?, ?)`).run(ended, f.users[0], JSON.stringify('a'), '2026-06-01T18:30:00.000Z', '2026-06-01T18:30:00.000Z');
  liveSession = Number(db.prepare(`INSERT INTO group_sessions (group_id, title, status, flow, current_step, started_by, started_at, ended_at) VALUES (?, 'Live R3', 'live', ?, 0, ?, '2026-07-01T19:00:00.000Z', NULL)`).run(circle, JSON.stringify([choice('later', 'Later', 'ready', false)]), ana).lastInsertRowid);

  for (let i = 0; i < 85; i++) {
    const day = new Date(Date.UTC(2025, 9, 1 + i)).toISOString().slice(0, 10);
    db.prepare(`INSERT INTO journal_entries (id, dreamer_id, body, occurred_at, is_private, source, author_id, created_at, updated_at) VALUES (?, ?, ?, ?, 0, 'self', ?, ?, ?)`).run(990_200_000 + i, f.d[4], `Day ${i + 1} note.`, `${day}T15:00:00.000Z`, f.users[4], `${day}T15:00:00.000Z`, `${day}T15:00:00.000Z`);
  }
});
after(() => db.close());

const run = (c: a.Ctx, name: string, input: unknown) => { const r = runTool(c, name, input); assert.ok(r.ok, `${name}: ${JSON.stringify(r.forModel)}`); return r; };
const m = (r: { forModel: unknown }) => r.forModel as any;

test('coach_activity: the most recent one-on-one before the period, flagged when it is exactly on the line (r3q03)', () => {
  // "The last two weeks": 18 Jun to 1 Jul, 14 days. Nothing in it; Ben's one-on-one with Wilhelmina on 17 Jun was 14 days ago.
  const out = run(ctx, 'coach_activity', { from: '2026-06-18', to: '2026-07-01' });
  const r = m(out);
  assert.equal(r.teamTotalsForThePeriod.oneOnOnesRun, 0);
  assert.deepEqual([r.period.days, r.period.words], [14, 'the last 14 calendar days, today included']);
  const { justBeforeTheWindowMeans, ...lastBefore } = r.lastOneOnOneBeforePeriod;
  assert.deepEqual(lastBefore, { on: '2026-06-17', daysAgo: 14, dreamer: 'Wilhelmina Deltoro', ranBy: 'Ben Diaz', justBeforeTheWindow: true });
  // (Round 21) 14 days ago is exactly two weeks: on the line only for a question about 14 days (two weeks).
  assert.match(justBeforeTheWindowMeans, /the day before this period started \(14 days ago\)\. Call it “right on the line” only when the question asked about exactly 14 days \(2 weeks\)/);
  // Round 13: the boundary is said by dates only (no "14 days ago" inside and outside at once), with the counts from the day before.
  assert.match(out.display!.caveats.join(' | '), /This period starts on 18 Jun 2026\. The most recent one-on-one before it, Wilhelmina Deltoro with Ben Diaz on 17 Jun 2026, was the day before it started, so it is not counted here\. Counted from 17 Jun 2026 instead, the one-on-ones run would be: Ana Cruz 0, Ben Diaz 1 \(1 in all\)\./);
  assert.doesNotMatch(out.display!.caveats.join(' | '), /exactly 14 days ago|Counted inclusively/);
  assert.match(out.display!.method.dates, /18 Jun 2026 to 1 Jul 2026 \(14 days, both ends included\).*The most recent one-on-one before this period: 17 Jun 2026 \(Wilhelmina Deltoro with Ben Diaz\)\./);
  // A window that starts earlier: the last one before 10 Jun is Zed's on 5 May (57 days ago), not on the line.
  const wider = m(run(ctx, 'coach_activity', { from: '2026-06-10' }));
  assert.deepEqual(wider.lastOneOnOneBeforePeriod, { on: '2026-05-05', daysAgo: 57, dreamer: 'Zed Alphason', ranBy: 'Ana Cruz' });
  assert.ok(!run(ctx, 'coach_activity', { from: '2026-06-10' }).display!.caveats.some((c) => c.startsWith('Right on the line')));
  // One coach: only their own sessions count. Ana's last before 18 Jun is Zed, 5 May.
  assert.equal(m(run(ctx, 'coach_activity', { coach_id: f.coach1, from: '2026-06-18' })).lastOneOnOneBeforePeriod.on, '2026-05-05');
});

test('kpi_overview: every KPI’s "what it counts" in the notes, and a hint that first-value dates differ (r3q04)', () => {
  const out = run(ctx, 'kpi_overview', { owner_id: f.coach2 });
  // 14 KPIs with a description, all 14 described (the old cap was 12), and no "shown for" note.
  const notes = out.display!.method.notes.filter((n) => n.startsWith('What “R3 KPI'));
  assert.equal(notes.length, 14);
  assert.ok(notes.includes('What “R3 KPI 14” (Ben Diaz) counts: Counts thing 14'));
  assert.ok(!out.display!.method.notes.some((n) => /is shown here for/.test(n)));
  // First values on 1 Jun (KPI 1) and 15 Jun (KPI 2): different dates, so the model is told not to sum them up.
  assert.match(m(out).firstValueDates, /never sum several dates up as one month/);
  assert.equal(m(run(ctx, 'kpi_overview', { owner_id: f.coach1, from: '2026-05-01' })).firstValueDates, undefined, 'Ana’s values in May are all on 1 May');
});

test('kpi_values: when the KPI was set up and first logged, and who logged covers only these values (r3q05)', () => {
  // "Back again" was set up on 1 Mar and first logged on 1 Mar; "R3 KPI 2" set up 1 Mar, first logged 15 Jun.
  const two = run(ctx, 'kpi_values', { kpi_id: benKpis[1], from: '2026-04-01', to: '2026-06-30' });
  assert.deepEqual([m(two).kpi.setUpOn, m(two).kpi.firstLoggedOn], ['2026-03-01', '2026-06-15']);
  assert.ok(two.display!.caveats.includes('This KPI was set up on 1 Mar 2026 and first logged on 15 Jun 2026, so there are no values before then in this period.'));
  assert.match(m(two).loggedBy, /^every value here was logged by the owner .*says nothing about the owner’s other KPIs$/);
  // A period inside the logged values: no such caveat.
  assert.ok(!run(ctx, 'kpi_values', { kpi_id: backKpi, from: '2026-03-01' }).display!.caveats.some((c) => /was set up on/.test(c)));
  assert.ok(!run(ctx, 'kpi_values', { kpi_id: backKpi }).display!.caveats.some((c) => /was set up on/.test(c)));
});

test('kpi_reviews: on target for the first time, or back on target, from the values before the review (r3q07)', () => {
  const out = run(ctx, 'kpi_reviews', { review_id: review });
  const ks = m(out).reviews[0].kpis;
  const held = ks.find((k: any) => k.kpi === 'Fixture sessions held');
  const back = ks.find((k: any) => k.kpi === 'Back again');
  // Held: 3 (1 Mar), 5 (1 Apr) before the review, target at least 6: never. Back again: 6 on 1 Mar met the target of 5.
  assert.equal(held.lastOnTargetBeforeTheReview, 'never: no value logged before the review met the target');
  assert.deepEqual(back.lastOnTargetBeforeTheReview, { value: 6, on: '2026-03-01' });
  const caveats = out.display!.caveats.join(' | ');
  assert.match(caveats, /“Fixture sessions held” was off target going into the review \(last value 5 sessions on 1 Apr 2026; none was recorded in it\) and is on target now \(7 sessions on 1 May 2026\), on target for the first time in the values logged \(none before the review met the target\)/);
  assert.match(caveats, /“Back again” was off target going into the review \(last value [^)]*\) and is on target now \(7 on 1 May 2026\), back on target \(it was last on target before the review at 6 on 1 Mar 2026\)/);
});

test('project_tasks: an unassigned look-up lists what is assigned at the same filters, with missed deadlines; importance_at_least (r3q10)', () => {
  const out = run(ctx, 'project_tasks', { project_id: project, unassigned: true, importance_at_least: 'important' });
  const r = m(out);
  // Nothing important or critical is unassigned; Speaker (critical, Dana, deadline 30 Jun: missed) and Room (important, Ana) are assigned.
  assert.equal(r.tasksFound, 0);
  assert.equal(r.assignedAtTheseFilters.count, 2);
  assert.deepEqual(r.assignedAtTheseFilters.tasks.map((t: any) => [t.title, t.with, t.importance, t.dateKind, t.dateState]), [
    ['Speaker', 'Dana Fixture (you, the Director asking)', 'Critical', 'deadline', 'Missed deadline'],
    ['Room', 'Ana Cruz', 'Important', 'target', 'Date ahead'],
  ]);
  assert.ok(out.display!.caveats.includes('With someone (the same filters, but assigned): 2 tasks, including a missed deadline: “Speaker” (critical, with Dana Fixture (you, the Director asking), deadline 30 Jun 2026).'));
  assert.ok(out.display!.method.filters.includes('Importance: Important or higher'));
  // importance_at_least alone: the two, in board order; Speaker is with the Director asking.
  const both = m(run(ctx, 'project_tasks', { project_id: project, importance_at_least: 'important' }));
  assert.deepEqual(both.tasks.map((t: any) => [t.title, t.withTheDirectorAsking ?? false]), [['Speaker', true], ['Room', false]]);
  assert.equal(both.assignedAtTheseFilters, undefined, 'only beside an unassigned look-up');
  // Unassigned and "normal or higher": Loose (normal) is unassigned; Speaker and Room are listed as assigned.
  const normal = m(run(ctx, 'project_tasks', { project_id: project, unassigned: true, importance_at_least: 'normal' }));
  assert.deepEqual([normal.tasks.map((t: any) => t.title), normal.assignedAtTheseFilters.count], [['Loose'], 2]);
});

test('group feedback: no "0 of 0" for a poll never opened, a live session is "not let in yet", anonymous polls said, plain caveats (r3q12, r3q13)', () => {
  const out = run(ctx, 'group_session_feedback', { group_id: circle });
  const r = m(out);
  // Only the poll that was run has results; "Never" and "Later" are in the plan only.
  assert.deepEqual(r.polls.map((p: any) => [p.session, p.poll, p.answered]), [['Ended R3', 'Pick one', 1]]);
  assert.deepEqual(r.pollsInThePlan.map((p: any) => [p.session, p.poll, p.opened, p.neverOpened ?? false, p.notOpenedYetSessionInProgress ?? false]), [
    ['Ended R3', 'Pick one', true, false, false], ['Ended R3', 'Never', false, true, false], ['Live R3', 'Later', false, false, true],
  ]);
  const rows = out.display!.table.rows;
  assert.ok(!rows.some((x) => / of 0$/.test(String(x[3]))), 'no "0 of 0" rows');
  assert.deepEqual(rows.filter((x) => x[2] === 'Poll: Never' || x[2] === 'Poll: Later').map((x) => [x[0], x[3]]), [
    ['Ended R3 (1 Jun 2026)', 'Never opened in this session (no answers)'], ['Live R3 (1 Jul 2026)', 'Not opened yet (the session is still in progress)'],
  ]);
  assert.deepEqual(rows.filter((x) => x[0] === 'Live R3 (1 Jul 2026)' && x[2] !== 'Poll: Later').map((x) => [x[1], x[2]]), [['Yara Betancourt', 'Has not joined yet'], ['Zed Alphason', 'Has not joined yet']]);
  assert.deepEqual(rows.find((x) => x[0] === 'Ended R3 (1 Jun 2026)' && x[1] === 'Yara Betancourt')!.slice(2), ['Not there', '(member, not at this session)']);
  // Neither asked to join: they have not joined (round 8: never "not let in yet" or "waiting" for them).
  assert.deepEqual(r.sessionsInProgressNow.map(({ words: _w, ...x }: any) => x), [{ session: 'Live R3', on: '2026-07-01', letInSoFar: 0, membersNotJoinedYet: ['Yara Betancourt', 'Zed Alphason'], waitingToBeLetIn: [] }]);
  assert.deepEqual(r.pollsAnonymousToTheRoom, ['Pick one']);
  const shown = out.display!.caveats.join(' | ');
  assert.match(shown, /Live R3 \(1 Jul 2026\) is in progress now: nobody has been let in yet; Yara Betancourt, Zed Alphason have not joined it \(not waiting to be let in\)\. It has no ratings or poll answers yet/);
  // Round 26 (r26q20): the table names nobody for an anonymous poll unless the question asks who answered.
  assert.match(shown, /The poll “Pick one” \(Ended R3\) was set as anonymous for the group, so this table does not name who chose what\. The session page shows the names to a Director\./);
  assert.match(run(ctx, 'group_session_feedback', { group_id: circle, names_for_anonymous_polls: true }).display!.caveats.join(' | '), /The poll “Pick one” \(Ended R3\) was set as anonymous for the group: names are shown here because the session page shows them to a Director, but participants were told their answers were anonymous\./);
  assert.match(shown, /The poll “Later” has not been opened yet in Live R3, which is still in progress/);
  // The Director's caveats are in plain words; the model's name the fields to read.
  assert.ok(shown.includes('the table marks who was not there') && !/membersNotThere|cameButDidNotRate/.test(shown));
  assert.match(r.caveats.join(' '), /membersNotThere lists who was absent/);
});

test('groups_overview: a live session is in progress with nobody let in, where a group stands, its description, a shared facilitator (r3q12, r3q17)', () => {
  const one = run(ctx, 'groups_overview', { group_id: circle });
  const g = m(one);
  assert.deepEqual([g.group.now, g.group.description], ['a session is in progress now', { text: 'Six sessions, now finished.' }]);
  assert.deepEqual(g.sessions.find((s: any) => s.title === 'Live R3').inProgressNow, { polls: { polls: 1, notOpenedYet: 1, openNow: 0, closed: 0 }, hoursSinceItStarted: 1, letInSoFar: 0, membersNotJoinedYet: ['Yara Betancourt', 'Zed Alphason'], waitingToBeLetIn: [], membersNotThereMeans: 'the session is still going, so they may still join: membersNotJoinedYet have not asked to join (not waiting); only waitingToBeLetIn are waiting to be let in' });
  assert.deepEqual(one.display!.table.rows.find((x) => x[0] === 'Live R3')!.slice(0, 4), ['Live R3', '1 Jul 2026', 0, 'In progress; not joined yet: Yara Betancourt, Zed Alphason']);
  assert.match(one.display!.caveats.join(' '), /Live R3 \(started 1 Jul 2026\) is in progress, so its figures can still change: nobody has been let in yet, and members not there may still join\./);
  const all = m(run(ctx, 'groups_overview', {}));
  // The fixture Accelerator last met on 1 May: 61 days before 1 Jul. "Finished" is never claimed from dates alone.
  const acc = all.groups.find((x: any) => x.groupId === f.group);
  assert.deepEqual([acc.daysSinceLastSession, acc.description], [61, { text: 'A test group' }]);
  assert.match(acc.now, /^no session in progress; last met 1 May 2026, 61 days ago\. The app has no “finished” mark/);
  const shared = all.caveats.find((c: string) => c.startsWith('Ana Cruz facilitates '));
  assert.ok(shared && shared.includes('Dream Accelerator: Fixture cohort') && shared.includes('R3 circle'), String(shared));
});

test('survey_response_rates: paused people, and "did not answer" once a survey is closed (r3q14)', () => {
  db.prepare(`UPDATE dreamers SET status = 'paused' WHERE id = ?`).run(f.d[4]);
  try {
    const out = run(ctx, 'survey_response_rates', { survey_id: f.surveyB });
    assert.deepEqual(m(out).rates[0].notAnsweredYet, [{ name: 'Vee Epsilonas', org: 'Southside Fixture', status: 'paused' }]);
    assert.ok(out.display!.table.rows.some((x) => x[1] === 'Did not answer: Vee Epsilonas (Southside Fixture, paused)'));
    assert.ok(out.display!.caveats.includes('This survey is closed, so those who did not answer can no longer answer it.'));
    assert.ok(out.display!.caveats.includes('Not active now: Vee Epsilonas (paused).'));
    // An open survey still says "not answered yet".
    db.prepare(`UPDATE surveys SET status = 'open' WHERE id = ?`).run(f.surveyB);
    try {
      assert.ok(run(ctx, 'survey_response_rates', { survey_id: f.surveyB }).display!.table.rows.some((x) => x[1] === 'Not answered yet: Vee Epsilonas (Southside Fixture, paused)'));
    } finally { db.prepare(`UPDATE surveys SET status = 'closed' WHERE id = ?`).run(f.surveyB); }
  } finally { db.prepare(`UPDATE dreamers SET status = 'active' WHERE id = ?`).run(f.d[4]); }
});

test('compare_cohorts: 2 decimals when 1 would not subtract, short spans, where values came from, and 30 days by calendar day (r3q16, r3q17)', () => {
  // Northside, first to latest satisfaction: Zed 4 → 9 (20 Feb to 10 Jun, 110 days), Yara 5 → 5 (25 Feb to 20 Apr, 54),
  // Xan 6 → 4 (10 Mar to 30 Apr, 51), Wilhelmina 8 → 10 (1 Feb to 1 Jun, 120). Start 23 / 4 = 5.75, end 28 / 4 = 7,
  // change (5 + 0 − 2 + 2) / 4 = 1.25. Rounded to 1 decimal, 7.0 − 5.8 = 1.2 ≠ 1.3: so start, end AND change get 2 decimals
  // (round 4: the change too, so the row subtracts as shown: 7.00 − 5.75 = +1.25).
  const out = run(ctx, 'compare_cohorts', { measure: 'satisfaction', by: 'org', mode: 'change_first_to_last' });
  const north = m(out).rows.find((x: any) => x.name === 'Northside Fixture');
  assert.deepEqual([north.peopleWithBothValues, north.meanAtStart, north.meanAtEnd, north.meanChange], [4, 5.75, 7, 1.25]);
  assert.match(m(out).precision, /given to 2 decimals/);
  assert.deepEqual(out.display!.table.rows.find((x) => x[0] === 'Northside Fixture'), ['Northside Fixture', '4 of 4', '5.75', '7.00', '+1.25']);
  // Spans: median of 51, 54, 110, 120 is 82. Yara and Xan are under 90 days, with 2 values each.
  assert.equal(north.typicalDaysFromFirstToLatest, 82);
  assert.deepEqual(north.shortSpans, [
    { name: 'Yara Betancourt', from: '2026-02-25', to: '2026-04-20', days: 54, values: 2 },
    { name: 'Xan Gammage', from: '2026-03-10', to: '2026-04-30', days: 51, values: 2 },
  ]);
  // Round 25: the median comes with its range (51 to 120) and the range without the short spans (110, 120), so no range
  // is made up around the median.
  // Round 4: each short span's own change (Yara 0, Xan −2) and the average without them ((5 + 2) / 2 = +3.50), and no
  // claim that the short spans are why the average is what it is.
  assert.ok(out.display!.caveats.includes('From first to latest value covers very different lengths of time: a median of 82 days between first and latest value across all 4 people (from 51 to 120 days; leaving out the spans under 90 days, from 110 to 120 days for 2 people), but under 90 days for Northside Fixture: Yara Betancourt (2 values, 25 Feb 2026 to 20 Apr 2026, 54 days, 0.00), Xan Gammage (2 values, 10 Mar 2026 to 30 Apr 2026, 51 days, -2.00); without those people, Northside Fixture averages +3.50 (2 people). A shorter span has had less time to change; the data does not show whether that, or anything else, is why someone’s change is larger or smaller.'));
  // Eight values: seven recorded by a coach in a session, Wilhelmina's 10 from a self check-in.
  assert.deepEqual(north.valuesFrom, { recordedByACoachInAOneOnOne: 7, selfCheckIns: 1 });
  // Latest: Wilhelmina's 10 on 1 Jun is exactly 30 days before 1 Jul, so not "more than 30 days old".
  const latest = m(run(ctx, 'compare_cohorts', { measure: 'satisfaction', by: 'org' })).rows.find((x: any) => x.name === 'Northside Fixture');
  assert.deepEqual(latest.latestValueOlderThan30Days, ['Yara Betancourt (20 Apr 2026)', 'Xan Gammage (30 Apr 2026)']);
  assert.deepEqual(latest.latestValuesFrom, { recordedByACoachInAOneOnOne: 3, selfCheckIns: 1 });
  // By group: each group's own description is passed on, and the model is told "finished" comes only from it.
  const byGroup = m(run(ctx, 'compare_cohorts', { measure: 'satisfaction', by: 'group' }));
  assert.deepEqual(byGroup.rows.find((x: any) => x.name === 'R3 circle').groupDescription, { text: 'Six sessions, now finished.' });
  assert.match(byGroup.about, /say it has finished only when its description says so/);
});

test('shared_writing: "entries", the dates left out, and a caveat that says when a later look-up read them (r3q19)', async () => {
  // 85 entries, 1 Oct to 24 Dec 2025, newest first: the 80 newest (6 Oct to 24 Dec) are kept, 1 to 5 Oct are left out.
  const out = run(ctx, 'shared_writing', { cohort: { dreamer_id: f.d[4] }, to: '2025-12-31' });
  assert.deepEqual([m(out).entriesIncluded, m(out).entriesLeftOut, m(out).leftOutWereWritten], [80, 5, { from: '2025-10-01', to: '2025-10-05' }]);
  const cap = '5 entries more are not included here (written 1 Oct 2025 to 5 Oct 2025), to keep this to a readable size. A look-up for those dates reads them.';
  assert.ok(out.display!.caveats.includes(cap));
  assert.ok(!JSON.stringify(out).includes('entrys'));

  assert.equal(rangesCover([{ from: '2025-10-01', to: '2025-10-03' }, { from: '2025-10-04', to: '2025-10-05' }], '2025-10-01', '2025-10-05'), true);
  assert.equal(rangesCover([{ from: '2025-10-01', to: '2025-10-03' }], '2025-10-01', '2025-10-05'), false);
  assert.equal(rangesCover([{ from: null, to: '2025-10-06' }], '2025-10-01', '2025-10-05'), true);

  // End to end: the second look-up reads 1 to 5 Oct in full, so the first result's caveat says so.
  const model = scriptedModel([
    toolTurn(callTool('shared_writing', { cohort: { dreamer_id: f.d[4] }, to: '2025-12-31' })),
    toolTurn(callTool('shared_writing', { cohort: { dreamer_id: f.d[4] }, from: '2025-10-01', to: '2025-10-05' })),
    textTurn('Vee wrote short daily notes.'),
  ]);
  const ans = await askData(db, real, model, { question: 'What did Vee write in the autumn?' }, { now: NOW });
  assert.equal(ans.results.length, 2);
  assert.ok(!ans.results[0]!.caveats.includes(cap));
  assert.ok(ans.results[0]!.caveats.includes('The 5 entries not included here (1 Oct 2025 to 5 Oct 2025) were read in a further look-up (R2), so nothing in the period was left out of the answer.'));
  // A follow-up that does not reach back far enough leaves the caveat as it was.
  const partial = scriptedModel([
    toolTurn(callTool('shared_writing', { cohort: { dreamer_id: f.d[4] }, to: '2025-12-31' })),
    toolTurn(callTool('shared_writing', { cohort: { dreamer_id: f.d[4] }, from: '2025-10-03', to: '2025-10-05' })),
    textTurn('Vee wrote short daily notes.'),
  ]);
  assert.ok((await askData(db, real, partial, { question: 'What did Vee write?' }, { now: NOW })).results[0]!.caveats.includes(cap));
});

test('the prompt carries the round 3 rules', () => {
  for (const rule of [
    'justBeforeTheWindow',
    'never sum several up as one month',
    'never generalise it to a person\'s other KPIs',
    'Say "back on target" only when',
    'importance_at_least',
    'assignedAtTheseFilters',
    'say so in the first sentence, name each one',
    'pollsAnonymousToTheRoom',
    'say a group has finished only when its description',
    'mention anyone who is paused',
    'never "the biggest"',
    'shortSpans',
    'a value recorded by a coach in a one-on-one is not a self-rating',
  ]) assert.ok(SYSTEM_PROMPT.includes(rule), `the prompt says: ${rule}`);
});
