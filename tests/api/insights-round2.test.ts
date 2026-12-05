/**
 * "Ask the data", evaluation round 2: the tool results now carry the figures the answers had to work out themselves,
 * and say plainly what was not there. Every expected figure below is worked out by hand from
 * tests/api/insights-fixture.ts plus the additions in `before` (see the comments there). The clock is fixed at
 * 1 Jul 2026 20:00 UTC, and the Director's own day is 1 Jul 2026.
 *  - coach_activity: team totals for the period, and "run by someone other than the coach now" for the period AND all time;
 *  - kpi_values: how many values met the target (by direction), which missed, and which were recorded in a review;
 *  - kpi_overview: what each KPI counts, when it was last on target, and how many values in the period were on target;
 *  - kpi_reviews: better / worse / same since the review, by direction, with counts; where the private notes can be read;
 *  - project_tasks within_days and the next-7-days window; team_top3 lists open tasks of someone with no top 3;
 *  - group_session_feedback: polls never opened vs not answered, and members not there vs came and did not rate;
 *  - survey_response_rates names who has not answered (as the People tab does), never for an anonymous survey;
 *  - compare_cohorts by group says when each group last met;
 *  - shared_writing searches several words at the start of a word, and says a word search is not a theme count;
 *  - the answer check accepts totals of a column shown in a table; the prompt carries the new rules.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, type DB } from '../../server/db.ts';
import { resetAndSeed } from '../../server/seed.ts';
import type { Viewer } from '../../server/auth.ts';
import * as a from '../../server/insights/analytics.ts';
import { runTool } from '../../server/insights/tools.ts';
import { SYSTEM_PROMPT, askData, tableFigures, unsupportedNumbers } from '../../server/insights/ask.ts';
import { callTool, scriptedModel, textTurn, toolTurn } from '../../server/insights/fakeModel.ts';
import { matchedTerms } from '../../server/insights/sharedText.ts';
import { buildFixture, viewerFor, type Fixture } from './insights-fixture.ts';

const NOW = new Date('2026-07-01T20:00:00.000Z');
let db: DB; let f: Fixture; let real: Viewer; let ctx: a.Ctx;
let weekly = 0; let daysKpi = 0; let review = 0; let project = 0;

/**
 * Added to the base fixture (Ana Cruz coaches Zed, Yara, Xan; Ben Diaz coaches Wilhelmina, Vee; Dana is the Director).
 * Completed one-on-ones in the base fixture: Zed 20 Mar and 5 May, Yara 21 Mar (all run by Ana; Zed's 1 Jun is in progress).
 *  - Ben ran one-on-ones with Yara (Ana's) on 1 Jun 22:00 UTC and with Wilhelmina on 2 Jun 01:00 UTC.
 *    All time: 5 completed, 1 run by someone other than the coach now (Yara, 1 Jun, by Ben).
 *  - Ben's weekly KPI "Weekly calls" (target 5, higher is better, "Calls to dreamers made in the week"):
 *    3 on 1 Apr, 6 on 1 May, 4 on 1 Jun (his own), and 4 on 15 Jun recorded in a KPI review by Dana.
 *  - Ana's KPI "Days to first call" (target 3, lower is better): 5 on 1 Apr, 4 recorded in her 15 Apr review, 6 on 20 May.
 *  - A completed review of Ana on 15 Apr (11:00 to 12:00) covering "Fixture sessions held" (nothing recorded: 5 before,
 *    off target; 7 now, on target) and "Days to first call" (4 recorded: off target; 6 now: worse, still off target).
 *  - A project "Round two" with tasks dated 30 Jun (no one), 1 Jul (Ana), 7 Jul (Ana) and 8 Jul (Ben, a deadline);
 *    Ana has "Seven" in her top 3, Ben has no top 3.
 *  - Midpoint (1 Apr): Zed came and rated 7, Yara came and did not rate; its plan has the text poll "One word for
 *    today" (closed, nobody answered) and a scale poll "How full is your tank?" that was never opened.
 *  - Shared writing from 1 Jun: Yara "Getting to bed earlier most nights.", Zed "Slept badly, very tired today.",
 *    Xan "My interest in baking grows."
 */
before(() => {
  db = openDatabase(':memory:');
  resetAndSeed(db);
  f = buildFixture(db);
  real = viewerFor(db, f.director);
  ctx = { db, viewer: real, now: NOW };
  const [ana, ben, dana] = [f.coach1, f.coach2, f.director];
  const session = (coach: number, i: number, at: string) => db.prepare(`INSERT INTO coaching_sessions (dreamer_id, coach_user_id, status, occurred_at, completed_at, notes, focus, created_at, updated_at) VALUES (?, ?, 'completed', ?, ?, '', '', ?, ?)`).run(f.d[i], coach, at, at, at, at);
  session(ben, 1, '2026-06-01T22:00:00.000Z');
  session(ben, 3, '2026-06-02T01:00:00.000Z');

  const kpi = (user: number, name: string, description: string, unit: string, direction: string, target: number, cadence: string) => Number(db.prepare(`INSERT INTO kpis (user_id, role, name, description, unit, direction, target, cadence, created_by, created_at, updated_at) VALUES (?, 'coach', ?, ?, ?, ?, ?, ?, ?, '2026-03-01T00:00:00.000Z', '2026-03-01T00:00:00.000Z')`).run(user, name, description, unit, direction, target, cadence, user).lastInsertRowid);
  const entry = (k: number, value: number, at: string, by: number, source = 'self', reviewId: number | null = null) => db.prepare(`INSERT INTO kpi_entries (kpi_id, value, note, occurred_at, source, review_id, created_by, created_at) VALUES (?, ?, '', ?, ?, ?, ?, ?)`).run(k, value, at, source, reviewId, by, at);
  weekly = kpi(ben, 'Weekly calls', 'Calls to dreamers made in the week', 'calls', 'up', 5, 'weekly');
  for (const [day, v] of [['2026-04-01', 3], ['2026-05-01', 6], ['2026-06-01', 4]] as const) entry(weekly, v, `${day}T15:00:00.000Z`, ben);
  entry(weekly, 4, '2026-06-15T15:00:00.000Z', dana, 'review');
  daysKpi = kpi(ana, 'Days to first call', '', 'days', 'down', 3, 'monthly');
  review = Number(db.prepare(`INSERT INTO kpi_reviews (subject_user_id, director_user_id, status, notes, private_notes, commitments, started_at, completed_at) VALUES (?, ?, 'completed', '', 'REVIEW-PRIVATE-SECRET', '[]', '2026-04-15T11:00:00.000Z', '2026-04-15T12:00:00.000Z')`).run(ana, dana).lastInsertRowid);
  db.prepare(`INSERT INTO kpi_review_items (review_id, kpi_id, comment) VALUES (?, ?, '')`).run(review, f.kpi);
  db.prepare(`INSERT INTO kpi_review_items (review_id, kpi_id, comment) VALUES (?, ?, '')`).run(review, daysKpi);
  entry(daysKpi, 5, '2026-04-01T15:00:00.000Z', ana);
  entry(daysKpi, 4, '2026-04-15T11:30:00.000Z', dana, 'review', review);
  entry(daysKpi, 6, '2026-05-20T15:00:00.000Z', ana);

  project = Number(db.prepare(`INSERT INTO projects (name, description, color, is_demo, created_by, created_at) VALUES ('Round two', '', 'teal', 0, ?, '2026-06-01T00:00:00.000Z')`).run(dana).lastInsertRowid);
  const todo = Number(db.prepare(`INSERT INTO project_columns (project_id, name, position, is_done) VALUES (?, 'To do', 0, 0)`).run(project).lastInsertRowid);
  db.prepare(`INSERT INTO project_columns (project_id, name, position, is_done) VALUES (?, 'Done', 1, 1)`).run(project);
  const task = (title: string, who: number | null, due: string, kind: string) => Number(db.prepare(`INSERT INTO tasks (project_id, column_id, title, assignee_id, due_on, due_kind, priority, labels, checklist, position, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'normal', '[]', '[]', 0, ?, '2026-06-01T00:00:00.000Z', '2026-06-01T00:00:00.000Z')`).run(project, todo, title, who, due, kind, dana).lastInsertRowid);
  task('Past', null, '2026-06-30', 'target'); task('Today', ana, '2026-07-01', 'target');
  const seven = task('Seven', ana, '2026-07-07', 'target'); task('Eight', ben, '2026-07-08', 'deadline');
  db.prepare('INSERT INTO team_priorities (user_id, task_id, rank, updated_at) VALUES (?, ?, 1, ?)').run(ana, seven, '2026-06-01T00:00:00.000Z');

  const mid = f.sessions[1]!;
  db.prepare('UPDATE group_sessions SET flow = ? WHERE id = ?').run(JSON.stringify([
    { id: 'word', type: 'poll', title: 'One word for today', startsLocked: false, locked: false, poll: { kind: 'text', options: [], showResults: 'after', anonymous: true, state: 'closed' } },
    { id: 'tank', type: 'poll', title: 'How full is your tank?', startsLocked: false, locked: false, poll: { kind: 'scale', options: [], lowLabel: 'Empty', highLabel: 'Full', showResults: 'after', anonymous: false, state: 'ready' } },
  ]), mid);
  const attend = (i: number, rating: number | null) => db.prepare(`INSERT INTO group_session_attendees (session_id, user_id, status, requested_at, decided_at, rating, rating_comment, was_in) VALUES (?, ?, 'approved', ?, ?, ?, '', 1)`).run(mid, f.users[i], '2026-04-01T18:00:00.000Z', '2026-04-01T18:00:00.000Z', rating);
  attend(0, 7); attend(1, null);

  const journal = (id: number, i: number, body: string, day: string) => db.prepare(`INSERT INTO journal_entries (id, dreamer_id, body, occurred_at, is_private, source, author_id, created_at, updated_at) VALUES (?, ?, ?, ?, 0, 'self', ?, ?, ?)`).run(id, f.d[i], body, `${day}T15:00:00.000Z`, f.users[i], `${day}T15:00:00.000Z`, `${day}T15:00:00.000Z`);
  journal(990_000_001, 1, 'Getting to bed earlier most nights.', '2026-06-03');
  journal(990_000_002, 0, 'Slept badly, very tired today.', '2026-06-05');
  journal(990_000_003, 2, 'My interest in baking grows.', '2026-06-06');
});
after(() => db.close());

const run = (c: a.Ctx, name: string, input: unknown) => { const r = runTool(c, name, input); assert.ok(r.ok, `${name}: ${JSON.stringify(r.forModel)}`); return r; };
const m = (r: { forModel: unknown }) => r.forModel as any;

test('coach_activity: team totals for the period, and coach changes checked for the period and for all time', () => {
  const out = run(ctx, 'coach_activity', {});
  const r = m(out);
  // 3 Apr to 1 Jul: Ana ran Zed (5 May); Ben ran Yara (1 Jun) and Wilhelmina (2 Jun). 3 one-on-ones, 3 different dreamers.
  // Group sessions: Finish line (1 May, Ana, 3 let in). No actions were chosen in a session.
  assert.deepEqual(r.teamTotalsForThePeriod, { oneOnOnesRun: 3, differentDreamersSeen: 3, groupSessionsFacilitated: 1, groupAttendees: 3, actionsSetInSessions: 0, dreamersOnACaseload: 5, dreamersWithNoCoach: 0 });
  assert.deepEqual(out.display!.table.rows.at(-1), ['All coaches', 3, 3, null, null, 1, 3, null, 0, null, null, null]); // round 9: three per-coach columns, blank on the totals row
  const check = r.oneOnOnesRunBySomeoneOtherThanTheCoachNow;
  const yara = [{ dreamer: 'Yara Betancourt', on: '2026-06-01', ranBy: 'Ben Diaz', coachNow: 'Ana Cruz' }];
  assert.deepEqual(check.inThisPeriod, { from: '2026-04-03', to: '2026-07-01', completedOneOnOnes: 3, runBySomeoneOtherThanTheDreamersCoachNow: 1, firstOn: '2026-05-05', lastOn: '2026-06-02', sessions: yara });
  assert.deepEqual({ ...check.allTime, words: undefined }, { words: undefined, completedOneOnOnes: 5, runBySomeoneOtherThanTheDreamersCoachNow: 1, firstOn: '2026-03-20', lastOn: '2026-06-02', sessions: yara });

  // A period with no coach change (1 Mar to 31 May: Zed 20 Mar, Yara 21 Mar, Zed 5 May, all Ana's) still says what all time shows.
  const quiet = m(run(ctx, 'coach_activity', { from: '2026-03-01', to: '2026-05-31' }));
  assert.equal(quiet.coachChanges, 'One-on-ones only: in this period (1 Mar 2026 to 31 May 2026) every dreamer had their one-on-ones with the coach they have now: none of the 3 one-on-ones was run by someone other than the dreamer’s current coach. Over all time (every completed one-on-one, 20 Mar 2026 to 2 Jun 2026), 1 of 5 were run by someone other than the dreamer’s coach now.');
  // One coach: no team totals, and the check covers that coach's own sessions (Ana: 3, all with her own dreamers).
  const ana = m(run(ctx, 'coach_activity', { coach_id: f.coach1 }));
  assert.equal(ana.teamTotalsForThePeriod, undefined);
  assert.deepEqual([ana.oneOnOnesRunBySomeoneOtherThanTheCoachNow.allTime.completedOneOnOnes, ana.oneOnOnesRunBySomeoneOtherThanTheCoachNow.allTime.runBySomeoneOtherThanTheDreamersCoachNow], [3, 0]);
});

test('kpi_values: values on target by direction, the misses, and values recorded in a review', () => {
  const out = run(ctx, 'kpi_values', { kpi_id: weekly });
  const r = m(out);
  // 3, 6, 4, 4 against "at least 5": only 6 (1 May) meets it.
  assert.deepEqual(r.againstTarget, { target: 5, betterWhen: 'higher', valuesConsidered: 4, onTarget: 1, offTarget: 3, misses: [{ on: '2026-04-01', value: 3 }, { on: '2026-06-01', value: 4 }, { on: '2026-06-15', value: 4 }] });
  assert.deepEqual(r.values.map((v: any) => [v.on, v.onTarget, v.loggedBy]), [
    ['2026-04-01', false, 'the owner'], ['2026-05-01', true, 'the owner'], ['2026-06-01', false, 'the owner'], ['2026-06-15', false, 'recorded in a KPI review by Dana Fixture'],
  ]);
  assert.deepEqual(out.display!.table.columns, ['Date', 'Value (calls)', 'On target', 'Logged']);
  assert.deepEqual(out.display!.table.rows.at(-1), ['15 Jun 2026', 4, 'No', 'In a KPI review (Dana Fixture)']);
  assert.ok(out.display!.method.notes.includes('1 of 4 values met the target of 5 calls (at or above); missed: 1 Apr 2026 (3), 1 Jun 2026 (4), 15 Jun 2026 (4). Periods with no value logged are not counted either way.'));
  assert.match(out.display!.caveats.join(' '), /Not all of these were logged by Ben Diaz: 15 Jun 2026 \(4\) was recorded in a KPI review by Dana Fixture\./);
  // Lower is better: 5, 4, 6 against "at most 3": none on target.
  assert.deepEqual(m(run(ctx, 'kpi_values', { kpi_id: daysKpi })).againstTarget.onTarget, 0);
  // From 1 May: 6, 4, 4.
  assert.deepEqual([m(run(ctx, 'kpi_values', { kpi_id: weekly, from: '2026-05-01' })).againstTarget.onTarget, m(run(ctx, 'kpi_values', { kpi_id: weekly, from: '2026-05-01' })).againstTarget.valuesConsidered], [1, 3]);
});

test('kpi_overview: what each KPI counts, when it was last on target, and values on target in the period', () => {
  const out = run(ctx, 'kpi_overview', { owner_id: f.coach2 });
  const k = m(out).kpis.find((x: any) => x.kpiId === weekly);
  assert.deepEqual(k.whatItCounts, { text: 'Calls to dreamers made in the week' });
  // Last on target: 6 on 1 May, not the latest value (4 on 15 Jun, recorded in a review).
  assert.deepEqual(k.lastOnTarget, { value: 6, on: '2026-05-01' });
  assert.equal(k.latestRecordedInAKpiReview, true);
  assert.deepEqual([k.inPeriod.values, k.inPeriod.onTarget, k.inPeriod.offTarget], [4, 1, 3]);
  assert.deepEqual(out.display!.table.rows.find((x) => x[1] === 'Weekly calls')!.slice(-2), ['1 of 4', '6 calls (1 May 2026)']);
  assert.ok(out.display!.method.notes.includes('What “Weekly calls” (Ben Diaz) counts: Calls to dreamers made in the week'));
  // Ana's "Days to first call" (5, 4, 6 against at most 3) was never on target.
  const days = m(run(ctx, 'kpi_overview', { owner_id: f.coach1 })).kpis.find((x: any) => x.kpiId === daysKpi);
  assert.equal(days.lastOnTarget, 'never on target in the values logged');
  // Ana's "Fixture sessions held": 3, 5, 7 against at least 6: last on target is the latest value.
  const held = m(run(ctx, 'kpi_overview', { owner_id: f.coach1 })).kpis.find((x: any) => x.kpiId === f.kpi);
  assert.deepEqual(held.lastOnTarget, { value: 7, on: '2026-05-01', isTheLatestValue: true });
});

test('kpi_reviews: better, worse or the same since the review by direction, with counts; where the private notes are', () => {
  const out = run(ctx, 'kpi_reviews', { review_id: review });
  const r = m(out).reviews[0];
  const held = r.kpis.find((k: any) => k.kpi === 'Fixture sessions held');
  const days = r.kpis.find((k: any) => k.kpi === 'Days to first call');
  // Held: nothing recorded in the review, 5 before it, 7 now (higher is better): better, and off → on target.
  assert.deepEqual([held.recordedInReview, held.noValueRecordedInTheReview, held.before, held.sinceReview, held.comparedWith, held.newValueLoggedSinceReview],
    [null, true, { value: 5, on: '2026-04-01' }, 'better', 'the value before the review (none was recorded in it)', true]);
  // Days to first call: 4 recorded in the review, 6 now (lower is better): worse; off target then and now.
  assert.deepEqual([days.recordedInReview, days.statusThen, days.now.status, days.sinceReview, days.comparedWith], [4, 'Off target', 'Off target', 'worse', 'the value recorded in the review']);
  assert.deepEqual(r.counts.sinceReview, { better: 1, worse: 1, same: 0, noValueToCompare: 0, statusChanged: 1 });
  assert.equal(r.privateNotesReadableBy, 'the Director on the review page (not here)');
  const caveats = out.display!.caveats.join(' | ');
  assert.match(caveats, /Ana Cruz’s review of 15 Apr 2026, value now against the value then \(better or worse by each KPI’s direction\), of 2 KPIs: 1 better \(“Fixture sessions held”\), 1 worse \(“Days to first call”\), 0 the same\. Separately, on or off target: 1 of these same 2 KPIs changed \(“Fixture sessions held”, off target then, on target now, counted above as better\)\. That is not an extra group: the counts of better, worse and the same already cover all 2 KPIs\. Quote these counts/);
  // Round 26 (r26q06): the private notes are named only when the question asks about them.
  assert.doesNotMatch(caveats, /Private notes/);
  assert.match(out.display!.caveats.join(' | '), /The notes people write beside their own KPI values after a completed review are included/);
  const asked = run(ctx, 'kpi_reviews', { review_id: review, asks_about_private_notes: true });
  assert.match(asked.display!.caveats.join(' | '), /never read here\. The Director can still read them on the review page itself/);
  assert.deepEqual(out.display!.table.columns, ['KPI', 'Before', 'In the review', 'Target', 'Now', 'Since the review', 'Comment']);
  assert.deepEqual(out.display!.table.rows.find((x) => x[0] === 'Fixture sessions held')!.slice(1, 3), ['5 sessions', 'Not recorded in the review']);
  assert.ok(!JSON.stringify(out).includes('REVIEW-PRIVATE-SECRET'), 'private notes are never read');
});

test('project_tasks within_days and the next-7-days window; team_top3 lists the open tasks of someone with no top 3', () => {
  // Today is 1 Jul: the next 7 days are 1 to 7 Jul, both included. "Eight" (8 Jul) is outside; "Past" (30 Jun) too.
  const week = m(run(ctx, 'project_tasks', { project_id: project, within_days: 7 }));
  assert.deepEqual(week.tasks.map((t: any) => t.title), ['Today', 'Seven']);
  assert.deepEqual(week.datedWindow, { from: '2026-07-01', to: '2026-07-07', days: 7, words: 'in the next 7 days (today included)' });
  // A hand-made range to 8 Jul is 8 days, and says so.
  const eight = run(ctx, 'project_tasks', { project_id: project, due_from: '2026-07-01', due_to: '2026-07-08' });
  assert.equal(m(eight).tasksFound, 3);
  assert.ok(eight.display!.method.filters.includes('Dated from 1 Jul 2026 to 8 Jul 2026 (8 days, both ends included)'));
  const overview = m(run(ctx, 'projects_overview', {}));
  assert.deepEqual([overview.next7Days.from, overview.next7Days.to], ['2026-07-01', '2026-07-07']);
  assert.equal(overview.projects.find((p: any) => p.projectId === project).dueInNext7Days, 2);

  const top = run(ctx, 'team_top3', {});
  const ben = m(top).people.find((p: any) => p.person === 'Ben Diaz');
  assert.deepEqual([ben.tasks, ben.openTasksWithThem, ben.noTopThreeButOpenTasks.map((t: any) => [t.title, t.date, t.dateKind, t.dateState])], [[], 1, [['Eight', '2026-07-08', 'deadline', 'Date ahead']]]);
  const ana = m(top).people.find((p: any) => p.person === 'Ana Cruz');
  assert.deepEqual([ana.tasks.map((t: any) => t.title), ana.openTasksWithThem, ana.noTopThreeButOpenTasks], [['Seven'], 2, undefined]);
  assert.deepEqual(top.display!.table.rows.find((x) => x[0] === 'Ben Diaz'), ['Ben Diaz', null, 'No top 3 set (1 open task with them: Eight, deadline 8 Jul 2026)', null, null]);
  assert.deepEqual(top.display!.table.rows.find((x) => x[0] === 'Ana Cruz'), ['Ana Cruz', 1, 'Seven', 'Round two', 'Target 7 Jul 2026']);
});

test('group_session_feedback: a poll never opened is not an unanswered poll, and absent is not "did not rate"', () => {
  const out = run(ctx, 'group_session_feedback', { group_id: f.group, session_id: f.sessions[1] });
  const r = m(out);
  // Members: Zed, Yara, Xan, Wilhelmina and Ben Diaz. Zed and Yara came; Zed rated 7.
  assert.deepEqual(r.ratingsGiven, [{ session: 'Midpoint', on: '2026-04-01', ratings: [{ name: 'Zed Alphason', rating: 7, leftAComment: false }], average: 7, came: 2, cameButDidNotRate: ['Yara Betancourt'], membersNotThere: ['Ben Diaz', 'Wilhelmina Deltoro', 'Xan Gammage'] }]);
  assert.deepEqual(r.pollsInThePlan, [
    { session: 'Midpoint', poll: 'One word for today', kind: 'text', opened: true, answered: 0, eligible: 2 },
    { session: 'Midpoint', poll: 'How full is your tank?', kind: 'scale', opened: false, answered: 0, eligible: 2, neverOpened: true },
  ]);
  const caveats = out.display!.caveats.join(' | ');
  assert.match(caveats, /The poll “How full is your tank\?” was in the plan but never opened in Midpoint, so there are no answers to it: nobody was asked/);
  assert.match(caveats, /The poll “One word for today” was opened but nobody answered it in Midpoint\./);
  assert.match(caveats, /Nobody left a comment with a rating and no poll has any answers/);
  const rows = out.display!.table.rows;
  assert.ok(rows.some((x) => x[2] === 'Poll: How full is your tank?' && x[3] === 'Never opened in this session (no answers)'));
  assert.ok(rows.some((x) => x[2] === 'Poll: One word for today' && x[3] === 'Opened, 0 of 2 answered'));
  assert.deepEqual(rows.filter((x) => x[2] === 'Not there').map((x) => x[1]), ['Ben Diaz', 'Wilhelmina Deltoro', 'Xan Gammage']);
});

test('survey_response_rates names who has not answered one survey, as its People tab does, never for an anonymous one', () => {
  // "Fixture: after" went to Zed, Yara, Wilhelmina (all answered) and Vee (Southside Fixture, not yet).
  const out = run(ctx, 'survey_response_rates', { survey_id: f.surveyB });
  assert.deepEqual(m(out).rates[0].notAnsweredYet, [{ name: 'Vee Epsilonas', org: 'Southside Fixture' }]);
  // The survey is closed (round 3: "did not answer", not "not answered yet", which suggests they still can).
  assert.ok(out.display!.table.rows.some((x) => x[1] === 'Did not answer: Vee Epsilonas (Southside Fixture)'));
  assert.match(m(run(ctx, 'survey_response_rates', {})).caveats.join(' '), /listed by name only for one survey at a time \(pass survey_id\)/);
  db.prepare('UPDATE surveys SET anonymous = 1 WHERE id = ?').run(f.surveyB);
  try {
    const anon = run(ctx, 'survey_response_rates', { survey_id: f.surveyB });
    assert.equal(m(anon).rates[0].notAnsweredYet, undefined);
    assert.ok(!JSON.stringify(anon).includes('Vee Epsilonas'), 'an anonymous survey never says who has not answered');
    assert.match(m(anon).caveats.join(' '), /anonymous, so who has or has not answered is not shown/);
  } finally {
    db.prepare('UPDATE surveys SET anonymous = 0 WHERE id = ?').run(f.surveyB);
  }
});

test('compare_cohorts by group says when each group last met', () => {
  const out = run(ctx, 'compare_cohorts', { measure: 'satisfaction', by: 'group' });
  // The Accelerator's last session ended on 1 May: 61 days before 1 Jul.
  const row = m(out).rows.find((x: any) => x.name === 'Dream Accelerator: Fixture cohort');
  assert.deepEqual(row.groupMeetings, { sessionsHeld: 3, lastSessionEndedOn: '2026-05-01', daysSinceLastSession: 61 });
  assert.match(out.display!.caveats.join(' '), /Not a like-for-like “right now” comparison: Dream Accelerator: Fixture cohort last met on 1 May 2026 \(61 days ago, after 3 sessions\)/);
  assert.ok(out.display!.method.notes.includes('Dream Accelerator: Fixture cohort: last met on 1 May 2026 (3 sessions so far).'));
});

test('shared_writing: several words at the start of a word, and a word search is not a count of a theme', () => {
  assert.deepEqual(matchedTerms('My interest in baking', ['rest', 'bak']), ['bak']);
  assert.deepEqual(matchedTerms('Restful night; sleeping well', ['rest', 'sleep']), ['rest', 'sleep']);
  const out = run(ctx, 'shared_writing', { from: '2026-06-01', search: ['sleep', 'bed', 'rest', 'tired'] });
  const r = m(out);
  // Yara "bed", Zed "tired" ("Slept" does not start with "sleep"; "interest" does not start with "rest").
  assert.deepEqual(r.entries.map((e: any) => [e.name, e.matched]), [['Zed Alphason', ['tired']], ['Yara Betancourt', ['bed']]]);
  assert.deepEqual([r.peopleWhoseWritingMentionsTheseWords, r.entriesMentioningTheseWords, r.peopleWhoSharedAnythingInThisPeriod, r.entriesSharedInThisPeriod, r.wordsWithNoMatch], [2, 2, 3, 3, ['sleep', 'rest']]);
  assert.equal(r.peopleWhoShared, undefined, 'a word search never reports a plain "people who shared" figure');
  assert.match(out.display!.caveats.join(' '), /This is a word search \(“sleep”, “bed”, “rest”, “tired”, each at the start of a word\)\. Writing on the same theme in other words is not found, so 2 people is how many mentioned these words, not how many wrote about the theme\. 3 people shared 3 entries in all in this period/);
  assert.ok(out.display!.method.filters.includes('Mentions any of “sleep”, “bed”, “rest”, “tired” (at the start of a word)'));
  // One word as a plain string still works.
  assert.deepEqual(m(run(ctx, 'shared_writing', { from: '2026-06-01', search: 'bed' })).entries.map((e: any) => e.name), ['Yara Betancourt']);
});

test('the answer check accepts the total of a column shown in a table; the prompt carries the round 2 rules', async () => {
  const display = { table: { columns: ['Coach', 'One-on-ones'], rows: [['Maya', 24], ['Daniel', 17], ['Priya', 11], ['Jordan', 6]] } };
  assert.deepEqual(tableFigures(display), [58]);
  assert.deepEqual(unsupportedNumbers('Across the team, 58 one-on-ones were run.', 'How many?', [], tableFigures(display)), []);
  assert.deepEqual(unsupportedNumbers('Across the team, 58 one-on-ones were run.', 'How many?', []), [58]);

  // End to end: quoting kpi_values' own on-target count is not flagged; a figure with nothing behind it still is.
  const model = scriptedModel([toolTurn(callTool('kpi_values', { kpi_id: weekly })), textTurn('Ben Diaz met the target of 5 calls in 1 of 4 weeks logged, on 1 May.')]);
  const ans = await askData(db, real, model, { question: 'How often did Ben hit his weekly calls target?' }, { now: NOW });
  assert.deepEqual(ans.notes, []);
  const model2 = scriptedModel([toolTurn(callTool('kpi_values', { kpi_id: weekly })), textTurn('Ben Diaz met the target in 777 weeks.')]);
  assert.match((await askData(db, real, model2, { question: 'How often?' }, { now: NOW })).notes.join(' '), /mentions 777/);

  for (const rule of [
    'Apply a date limit ("since June") only to the part it belongs to',
    'Never list possible or candidate people',
    'copy counts.sinceReview',
    'within_days',
    'lastOnTarget',
    'neverOpened',
    'N people mentioned these words',
    'say where they can read it',
    'never as 2026-11-20',
    'openTasksWithThem',
    'teamTotalsForThePeriod',
  ]) assert.ok(SYSTEM_PROMPT.includes(rule), `the prompt says: ${rule}`);
});
