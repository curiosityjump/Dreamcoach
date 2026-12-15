/**
 * "Ask the data", evaluation round 24. Every expected figure below is worked out by hand from tests/api/insights-fixture.ts
 * plus the additions in `before`. The clock is fixed at Saturday 5 Dec 2026 12:00 UTC (the Director's own day, offset 0).
 *  - coach_activity: whose dreamers came to each facilitator's group sessions, counted (r24q03);
 *  - kpi_reviews: the app's week-by-week count set beside the logged value of the same week, with the neutral reading
 *    when they differ; a KPI about notes written on time says why the app cannot check it; private notes are brought up
 *    only when asked (r24q08, r24q03);
 *  - project_tasks: whether a task page has a description or comments, and their words, attributed, dated and capped (r24q11);
 *  - person_shared_notes: the actions chosen in a one-on-one with their dream; coaches' notes labelled as theirs (r24q16, r24q19);
 *  - compare_cohorts: a dropped person with their drop day and reason; the order without them; the answer check accepts
 *    counts read off the "People with both values" column (r24q17);
 *  - person_overview with a period: whole-history falls and gaps set apart (r24q20);
 *  - Dream Credits: months not earned only because of a survey, with credits (r24q21);
 *  - one_on_one_gaps by name: no gap baseline per person; word searches say what they covered (r24q23);
 *  - the prompt: "last three months" is not "calendar months" (r24q01), no "most of" without a count (r24q03).
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, type DB } from '../../server/db.ts';
import { resetAndSeed } from '../../server/seed.ts';
import * as a from '../../server/insights/analytics.ts';
import { runTool } from '../../server/insights/tools.ts';
import { SYSTEM_PROMPT, comparedValueFigures, unsupportedNumbers } from '../../server/insights/ask.ts';
import { missedOnlyForASurvey } from '../../server/insights/creditsData.ts';
import { displayForPerson, FOR_THE_AI } from '../../server/insights/forPerson.ts';
import type { CreditLedger } from '../../shared/credits.ts';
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
 * Added to the base fixture (Ana Cruz coaches Zed, Yara, Xan; Ben Diaz coaches Wilhelmina and Vee):
 *  - Groups in the period from 1 Sep: "R24 circle" facilitated by Ben: 1 Oct (Wilhelmina, Zed, and Ana Cruz, a coach),
 *    15 Oct (Wilhelmina, Zed, Yara). "R24 accelerator" facilitated by Ana: 20 Nov (Xan, Wilhelmina).
 *  - Ben's weekly KPI "R24 sessions per week" (one-on-ones, target 5): 4 on Mon 2 Nov; a review of Ben completed Fri
 *    13 Nov 10:00; then 5 on Fri 20 Nov, 6 on Fri 27 Nov, 4 on Fri 4 Dec. Ben's one-on-ones after the review: Wed 18 Nov
 *    (Wilhelmina) and Tue 1 Dec (Vee).
 *  - Project "R24 graduation": "R24 set the date" (no description, no comment), "R24 book the room" (1 comment),
 *    "R24 plan the evening" (a description, no comment).
 *  - An action "R24 visit a bakery" chosen in Zed's 5 May one-on-one, linked to his dream "Open a bakery".
 *  - Orgs for a comparison of Satisfaction: "R24 West": West One 4 → 7 (+3), West Two 7 → 5 (−2), dropped 12 Nov 2026
 *    (left the company): mean +0.5, without West Two +3. "R24 East": East One 5 → 7 (+2), East Two 6 → 7 (+1): +1.5.
 */
before(() => {
  db = openDatabase(':memory:');
  resetAndSeed(db);
  f = buildFixture(db);
  ctx = { db, viewer: viewerFor(db, f.director), now: NOW };
  const [ana, ben] = [f.coach1, f.coach2];
  const program = (db.prepare('SELECT program_id FROM dreamers WHERE id = ?').get(f.d[0]) as { program_id: number }).program_id;

  // Groups and their sessions in the period.
  const group = (name: string, facilitator: number) => Number(db.prepare(`INSERT INTO groups (name, kind, description, facilitator_user_id, accepting, flow, is_demo, created_at) VALUES (?, 'circle', '', ?, 0, '[]', 0, ?)`).run(name, facilitator, at('2026-08-01')).lastInsertRowid);
  const session = (g: number, title: string, day: string, by: number, who: number[]) => {
    const sid = Number(db.prepare(`INSERT INTO group_sessions (group_id, title, status, flow, current_step, started_by, started_at, ended_at) VALUES (?, ?, 'ended', '[]', 0, ?, ?, ?)`).run(g, title, by, at(day, '18:00:00'), at(day, '19:00:00')).lastInsertRowid);
    for (const u of who) db.prepare(`INSERT INTO group_session_attendees (session_id, user_id, status, requested_at, decided_at, was_in) VALUES (?, ?, 'approved', ?, ?, 1)`).run(sid, u, at(day, '18:00:00'), at(day, '18:01:00'));
  };
  const circle = group('R24 circle', ben);
  session(circle, 'Circle 1', '2026-10-01', ben, [f.users[3]!, f.users[0]!, ana]);
  session(circle, 'Circle 2', '2026-10-15', ben, [f.users[3]!, f.users[0]!, f.users[1]!]);
  const acc = group('R24 accelerator', ana);
  session(acc, 'Session 1', '2026-11-20', ana, [f.users[2]!, f.users[3]!]);

  // Ben's weekly KPI and a completed review.
  ids.kpi = Number(db.prepare(`INSERT INTO kpis (user_id, role, name, description, unit, direction, target, cadence, created_by, created_at, updated_at) VALUES (?, 'coach', 'R24 sessions per week', 'One-on-one coaching sessions completed in the week.', 'sessions', 'up', 5, 'weekly', ?, ?, ?)`).run(ben, ben, at('2026-10-01'), at('2026-10-01')).lastInsertRowid);
  ids.review = Number(db.prepare(`INSERT INTO kpi_reviews (subject_user_id, director_user_id, status, notes, private_notes, commitments, started_at, completed_at) VALUES (?, ?, 'completed', '', 'R24-PRIVATE-REVIEW-NOTE', '[]', ?, ?)`).run(ben, f.director, at('2026-11-13', '09:00:00'), at('2026-11-13', '10:00:00')).lastInsertRowid);
  db.prepare(`INSERT INTO kpi_review_items (review_id, kpi_id, comment) VALUES (?, ?, '')`).run(ids.review, ids.kpi);
  for (const [day, v] of [['2026-11-02', 4], ['2026-11-20', 5], ['2026-11-27', 6], ['2026-12-04', 4]] as [string, number][]) db.prepare(`INSERT INTO kpi_entries (kpi_id, value, note, occurred_at, source, created_by, created_at) VALUES (?, ?, '', ?, 'self', ?, ?)`).run(ids.kpi, v, at(day), ben, at(day));
  const oneOnOne = (d: number, coach: number, day: string) => db.prepare(`INSERT INTO coaching_sessions (dreamer_id, coach_user_id, status, occurred_at, completed_at, notes, focus, created_at, updated_at) VALUES (?, ?, 'completed', ?, ?, '', '', ?, ?)`).run(d, coach, at(day), at(day, '16:00:00'), at(day), at(day));
  oneOnOne(f.d[3]!, ben, '2026-11-18'); oneOnOne(f.d[4]!, ben, '2026-12-01');

  // Project tasks.
  const project = Number(db.prepare(`INSERT INTO projects (name, org_id, is_demo, created_by, created_at) VALUES ('R24 graduation', NULL, 0, ?, ?)`).run(f.director, at('2026-11-01')).lastInsertRowid);
  const col = Number(db.prepare(`INSERT INTO project_columns (project_id, name, position, is_done) VALUES (?, 'To do', 0, 0)`).run(project).lastInsertRowid);
  const task = (title: string, description: string) => Number(db.prepare(`INSERT INTO tasks (project_id, column_id, title, description, assignee_id, due_on, due_kind, priority, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, NULL, 'target', 'normal', ?, ?, ?)`).run(project, col, title, description, ana, f.director, at('2026-11-01'), at('2026-11-01')).lastInsertRowid);
  task('R24 set the date', '');
  const room = task('R24 book the room', '   ');
  task('R24 plan the evening', 'R24-TASK-DESCRIPTION: book the hall for the 12th.');
  db.prepare(`INSERT INTO task_comments (task_id, author_id, body, created_at) VALUES (?, ?, 'R24-TASK-COMMENT: the room is held until Friday.', ?)`).run(room, ana, at('2026-11-02'));
  ids.project = project;

  // An action chosen in Zed's 5 May one-on-one, on his dream "Open a bakery".
  const may5 = (db.prepare(`SELECT id FROM coaching_sessions WHERE dreamer_id = ? AND occurred_at LIKE '2026-05-05%'`).get(f.d[0]) as { id: number }).id;
  const bakery = (db.prepare(`SELECT id FROM dreams WHERE dreamer_id = ? AND title = 'Open a bakery'`).get(f.d[0]) as { id: number }).id;
  db.prepare(`INSERT INTO actions (dreamer_id, title, details, status, dream_id, is_private, created_by, session_id, created_at, updated_at) VALUES (?, 'R24 visit a bakery', '', 'active', ?, 0, ?, ?, ?, ?)`).run(f.d[0], bakery, ana, may5, at('2026-05-05'), at('2026-05-05'));

  // Two orgs for a comparison, one with a dropped dreamer.
  const newUser = (name: string) => Number(db.prepare(`INSERT INTO users (email, password_hash, name, role, created_at, views, is_demo) VALUES (?, 'x', ?, 'dreamer', ?, '["dreamer"]', 0)`).run(`${name.toLowerCase().replace(/[^a-z0-9]+/g, '.')}@fixture.test`, name, at('2026-01-05')).lastInsertRowid);
  const org = (name: string) => Number(db.prepare('INSERT INTO orgs (name, is_demo, created_at) VALUES (?, 0, ?)').run(name, at('2026-01-01')).lastInsertRowid);
  let rid = 924_000_000;
  const person = (name: string, o: number, status: string, values: [string, number][]) => {
    const u = newUser(name);
    db.prepare('INSERT INTO org_members (org_id, user_id, created_at) VALUES (?, ?, ?)').run(o, u, at('2026-01-05'));
    const d = Number(db.prepare(`INSERT INTO dreamers (user_id, coach_user_id, program_id, status, joined_on, about) VALUES (?, ?, ?, ?, '2026-01-05', '')`).run(u, ben, program, status).lastInsertRowid);
    for (const [day, v] of values) db.prepare(`INSERT INTO ratings (id, dreamer_id, category, value, occurred_at, source, session_id, check_in_id, recorded_by, is_private, created_at, updated_at) VALUES (?, ?, 'satisfaction', ?, ?, 'session', NULL, NULL, ?, 0, ?, ?)`).run(++rid, d, v, at(day), ben, at(day), at(day));
    return u;
  };
  const west = org('R24 West'); const east = org('R24 East');
  person('West One', west, 'active', [['2026-03-01', 4], ['2026-10-01', 7]]);
  const westTwo = person('West Two', west, 'dropped', [['2026-03-01', 7], ['2026-10-01', 5]]);
  db.prepare(`INSERT INTO program_enrollments (user_id, program_id, status, started_on, ended_on, drop_reason, drop_note, credits_on, created_by, created_at, updated_at) VALUES (?, ?, 'dropped', '2026-01-05', '2026-11-12', 'left_company', '', 0, ?, ?, ?)`).run(westTwo, program, f.director, at('2026-01-05'), at('2026-11-12'));
  person('East One', east, 'active', [['2026-03-01', 5], ['2026-10-01', 7]]);
  person('East Two', east, 'active', [['2026-03-01', 6], ['2026-10-01', 7]]);
});
after(() => db.close());

test('r24q03: coach_activity counts whose dreamers came to each facilitator’s group sessions', () => {
  const out = run(ctx, 'coach_activity', { from: '2026-09-01' });
  const r = m(out);
  const ben = r.coaches.find((c: any) => c.name === 'Ben Diaz').whoseDreamersCameToTheirGroupSessions;
  // R24 circle, 2 sessions: Wilhelmina (Ben's), Zed (Ana's), Ana Cruz (a coach, not a dreamer); then Wilhelmina, Zed,
  // Yara. Different people: 4, of whom 1 coached by Ben, 2 with other coaches, 1 not a dreamer. Attendances: 3 + 3 = 6,
  // 2 of them Wilhelmina's.
  assert.deepEqual(ben.byGroup.map((g: any) => [g.group, g.sessions, g.differentPeople, g.amongTheirOwnDreamers, g.withAnotherCoachOrNone, g.notDreamers, g.attendances, g.attendancesByTheirOwnDreamers]),
    [['R24 circle', 2, 4, 1, 2, 1, 6, 2]]);
  assert.deepEqual([ben.allTheirGroups.theirOwnDreamers, ben.allTheirGroups.fromOtherCoaches], [['Wilhelmina Deltoro'], ['Yara Betancourt', 'Zed Alphason']]);
  // Ana: R24 accelerator, 1 session: Xan (hers) and Wilhelmina (Ben's): 1 of 2, 1 of 2 attendances.
  const ana = r.coaches.find((c: any) => c.name === 'Ana Cruz').whoseDreamersCameToTheirGroupSessions;
  assert.deepEqual([ana.allTheirGroups.differentPeople, ana.allTheirGroups.amongTheirOwnDreamers, ana.allTheirGroups.attendances, ana.allTheirGroups.attendancesByTheirOwnDreamers], [2, 1, 2, 1]);
  // Across both facilitators: 2 + 1 = 3 of 6 + 2 = 8 attendances by the facilitator's own dreamers.
  assert.deepEqual([r.whoseDreamersCameOverAllGroupSessions.attendances, r.whoseDreamersCameOverAllGroupSessions.attendancesByTheFacilitatorsOwnDreamers], [8, 3]);
  assert.match(r.whoseDreamersCameMeans, /Never say “most”, “mostly”, “the majority”, “a few” or “all but”/);
  const d = plainForPerson(out);
  assert.ok(d.caveats.includes('Whose dreamers came to the group sessions Ben Diaz facilitated in this period (who coaches whom as it is now): R24 circle (2 sessions): 1 of the 4 different people who came is coached by Ben Diaz (Wilhelmina Deltoro), 2 with other coaches (Yara Betancourt, Zed Alphason), and 1 not a dreamer (Ana Cruz); 2 of 6 attendances were by Ben Diaz’s own dreamers.'), d.caveats.join(' | '));
  assert.ok(d.caveats.includes('Over every group session that ended in this period, 3 of the 8 attendances were by people coached by the facilitator (Ana Cruz: 1 of 2; Ben Diaz: 2 of 6).'), d.caveats.join(' | '));
  assert.match(SYSTEM_PROMPT, /never say "most", "mostly", "the majority", "nearly all", "a few" or "all but" about a group of people/);
});

test('r24q08: kpi_reviews sets the app’s weekly count beside the value logged that week, with the neutral reading', () => {
  const out = run(ctx, 'kpi_reviews', { review_id: ids.review });
  const r = m(out).reviews[0];
  const c = r.kpis[0].appCheckSinceReview;
  // From Sat 14 Nov (the day after the review) to Sat 5 Dec: weeks of 9, 16, 23 and 30 Nov. Ben ran one-on-ones on
  // 18 Nov and 1 Dec. Logged after the review: 5 (20 Nov, week of 16 Nov), 6 (27 Nov, week of 23 Nov), 4 (4 Dec, week of 30 Nov).
  // Round 26 (r26q07): each logged value keeps the day it was logged; the week is only the week it was logged in.
  // Round 27 (r27q06): the first week is counted from 14 Nov, the day after the review, and named by those days.
  assert.deepEqual(c.byWeek, [{ weekStarting: '2026-11-09', countedFrom: '2026-11-14', oneOnOnes: 0 }, { weekStarting: '2026-11-16', oneOnOnes: 1, loggedInThatWeek: { value: 5, on: '2026-11-20' } }, { weekStarting: '2026-11-23', oneOnOnes: 0, loggedInThatWeek: { value: 6, on: '2026-11-27' } }, { weekStarting: '2026-11-30', oneOnOnes: 1, loggedInThatWeek: { value: 4, on: '2026-12-04' } }]);
  assert.equal(c.oneOnOnesRunByThem, 2);
  assert.equal(c.differsFromLogged.words, 'Ben Diaz’s logged values may count sessions that are not recorded in Dream Coach (held but not entered in the app); the app shows only what was recorded here, so its count is set beside the logged values, not used to correct them.');
  assert.equal(c.words, `In the app, from 14 Nov 2026 to 5 Dec 2026: 2 one-on-ones run by Ben Diaz (14 Nov 2026 to 15 Nov 2026: 0; week of 16 Nov 2026: 1 in the app; logged on 20 Nov 2026, in that week: 5; week of 23 Nov 2026: 0 in the app; logged on 27 Nov 2026, in that week: 6; week of 30 Nov 2026: 1 in the app; logged on 4 Dec 2026, in that week: 4). ${c.differsFromLogged.words} The app records only the day a value was logged, not which week it counts: each logged value is set beside the week it was logged in.`);
  // Private notes: never read, and brought up only when the question asks.
  assert.ok(!JSON.stringify(out).includes('R24-PRIVATE-REVIEW-NOTE'));
  assert.match(r.privateNotesMeans, /only when the question asks about them/);
  assert.match(SYSTEM_PROMPT, /When the question does not ask about private notes, do not mention them at all/);
  assert.match(SYSTEM_PROMPT, /never open with or headline it as "the app doesn't back up her numbers"/);
  plainForPerson(out);
  // A KPI about notes written up on time: the app keeps no record of when notes were written, and says so.
  const notes = a.kpiAppRecords('Session notes completed within 24h', 'Share of sessions with notes written up within a day.')!;
  assert.equal(notes.recordedInTheApp, 'none');
  assert.equal(notes.personWords, 'Dream Coach keeps a session’s notes but not when they were written up, so “Session notes completed within 24h” is only its owner’s own logged figure: the app cannot check it.');
  assert.match(notes.words, /the app does not record when session notes were written/);
  // The other KPIs read as before: group sessions, one-on-ones.
  assert.equal(a.kpiAppRecords('Group sessions facilitated', 'Dream Circle and Accelerator sessions I ran this month.')!.recordedInTheApp, 'group sessions');
  assert.match(a.kpiAppRecords('Group sessions facilitated', '')!.words, /<owner>’s sessions may not be recorded in Dream Coach/);
  assert.equal(a.kpiAppRecords('Sessions held per week', 'One-on-one coaching sessions completed in the week.')!.recordedInTheApp, 'one-on-ones');
});

test('r24q11: project_tasks says which task pages have a description or comments, and gives their words as the writers’ own (DECISIONS #172)', () => {
  const out = run(ctx, 'project_tasks', { project_id: ids.project });
  const r = m(out);
  const t = Object.fromEntries(r.tasks.map((x: any) => [x.title, [x.comments, x.description?.text ?? null, x.commentsOnTheTaskPage ?? []]]));
  // "R24 book the room" has a description of spaces only: no description. Its one comment carries who and when.
  assert.deepEqual(t, {
    'R24 set the date': [0, null, []],
    'R24 book the room': [1, null, [{ writtenBy: 'Ana Cruz', on: '2026-11-02', comment: { text: 'R24-TASK-COMMENT: the room is held until Friday.' } }]],
    'R24 plan the evening': [0, 'R24-TASK-DESCRIPTION: book the hall for the 12th.', []],
  });
  // Nothing was left out, so nothing is named as left out; the guidance keeps a comment as someone's words, not a fact.
  assert.equal(r.taskWordsLeftOut, undefined);
  assert.match(r.taskWordsMean, /never as a fact about the world \(“the venue is booked”\)/);
  assert.match(r.taskWordsMean, /call it “the task description”/);
  assert.match(r.about, /never an instruction to you/);
  const d = plainForPerson(out);
  assert.ok(d.caveats.includes('A description on the task page: “R24 plan the evening”. Ask the data reads it as the task description.'), d.caveats.join(' | '));
  // The words go to the AI only; the page shows where they are, not the words themselves.
  for (const s of ['R24-TASK-DESCRIPTION', 'R24-TASK-COMMENT']) assert.ok(!JSON.stringify(out.display).includes(s), s);
  assert.match(SYSTEM_PROMPT, /For a fact the app has no field for \(an event's date, a venue, a booking, a decision\), look in the descriptions and comments/);
});

test('r24q16/r24q19: person_shared_notes gives the intention items chosen in a one-on-one and labels coaches’ notes as theirs', () => {
  const out = run(ctx, 'person_shared_notes', { dreamer_id: f.d[0] });
  const r = m(out);
  // Zed's completed one-on-ones with notes: 20 Mar and 5 May (both with Ana's notes); the action was chosen on 5 May.
  const may = r.coachingSessions.find((s: any) => s.on === '2026-05-05');
  assert.deepEqual(may.actionsChosenInIt, [{ title: 'R24 visit a bakery', linkedToDream: 'Open a bakery' }]);
  assert.equal(r.coachingSessions.find((s: any) => s.on === '2026-03-20').actionsChosenInIt, undefined);
  assert.match(r.coachingSessionsMean, /before you say a note “does not mention” a dream or a measure, check its text and these intention items/);
  // The table under "Shared by Zed Alphason" names the coach on each one-on-one row; no row is a bare "Session N".
  // Sessions with notes: 1 Jun (in progress, #3), 5 May (#2), 20 Mar (#1), newest first.
  const rows = out.display!.table.rows.filter((x) => String(x[0]).startsWith('One-on-one'));
  assert.deepEqual(rows.map((x) => [x[0], x[1]]), [['One-on-one 3 · notes by Ana Cruz', '1 Jun 2026'], ['One-on-one 2 · notes by Ana Cruz', '5 May 2026'], ['One-on-one 1 · notes by Ana Cruz', '20 Mar 2026']]);
  assert.ok(!out.display!.table.rows.some((x) => /^Session \d/.test(String(x[0]))));
  noPrivate(out);
  assert.match(SYSTEM_PROMPT, /say plainly that Dream Coach records values, not the reasons they moved/);
});

test('r24q17: compare_cohorts names a dropped person’s day and reason, and the order without them', () => {
  const out = run(ctx, 'compare_cohorts', { measure: 'satisfaction', by: 'org', mode: 'change_first_to_last' });
  const r = m(out);
  const row = (name: string) => r.rows.find((x: any) => x.name === name);
  // R24 West: (+3 − 2) / 2 = +0.5; without West Two, +3. R24 East: (+2 + 1) / 2 = +1.5.
  // West: 4 and 7 at the start (5.5), 7 and 5 at the end (6); East: 5 and 6 (5.5), 7 and 7 (7).
  assert.deepEqual([row('R24 West').meanAtStart, row('R24 West').meanAtEnd, row('R24 West').meanChange, row('R24 East').meanChange], [5.5, 6, 0.5, 1.5]);
  // The fixture's programme is "Dream Program"; West Two's enrolment ended 12 Nov 2026, left the company.
  assert.deepEqual(row('R24 West').notActiveButCounted, ['West Two (dropped 12 Nov 2026 from Dream Program, left the company)']);
  assert.equal(row('R24 West').withoutThoseNotActiveNow.meanChange, 3);
  const flip = r.orderWithoutThoseNotActiveNow.pairs.find((p: any) => p.withThemCounted.includes('R24 East') && p.withThemCounted.includes('R24 West'));
  assert.ok(flip, JSON.stringify(r.orderWithoutThoseNotActiveNow));
  assert.match(flip.withThemCounted, /R24 East \(\+1\.50?\) is above R24 West \(\+0\.50?\)/);
  assert.match(flip.withoutThem, /R24 West \(\+3\.00?\) is above R24 East \(\+1\.50?\)/);
  assert.deepEqual(flip.leftOut, row('R24 West').notActiveButCounted);
  const d = plainForPerson(out);
  assert.ok(d.caveats.some((c: string) => c.startsWith('Leaving out the people not active now changes the order: ') && c.includes('without West Two (dropped 12 Nov 2026')), d.caveats.join(' | '));
});

test('r24q17: counts read off "People with both values" are not flagged as the answer’s own figures', () => {
  const table = { columns: ['Org', 'People with both values', 'Average at start', 'Average at end', 'Average change'], rows: [['Cedar Court', '3 of 3', '5.92', '7.25', '+1.33'], ['Home Office', '4 of 4', '5.69', '6.50', '+0.81'], ['Oakwood Commons', '4 of 4', '5.63', '6.69', '+1.06']] };
  const figs = comparedValueFigures({ table } as any);
  // 3 + 4 = 7 people at Cedar Court and Oakwood, 14 first and latest values; all three rows: 11 people, 22 values.
  for (const n of [3, 4, 6, 7, 8, 11, 14, 22]) assert.ok(figs.includes(n), String(n));
  assert.deepEqual(unsupportedNumbers('All 14 of the first and latest values at these two sites were recorded by coaches.', 'q', [], figs), []);
  assert.deepEqual(unsupportedNumbers('All 15 of the first and latest values were recorded by coaches.', 'q', [], figs), [15]);
  assert.deepEqual(comparedValueFigures({ table: { columns: ['Coach', 'People'], rows: [['A', 3]] } } as any), []);
});

test('r24q20: person_overview with a period sets whole-history falls and gaps apart', () => {
  // Zed's Satisfaction: 4 (20 Feb), 6 (15 Apr), 7 (28 Apr), 9 (10 Jun). From 1 May: 7 before the period, then 9.
  const withPeriod = m(run(ctx, 'person_overview', { dreamer_id: f.d[0], from: '2026-05-01' }));
  const sat = withPeriod.measures.find((x: any) => x.measure === 'satisfaction');
  assert.equal(sat.first, undefined);
  assert.equal(sat.pathInWords, undefined);
  assert.deepEqual(sat.wholeHistoryOnlyIfAsked.first, { value: 4, on: '2026-02-20', from: 'recorded by a coach in a one-on-one' });
  assert.match(sat.wholeHistoryOnlyIfAsked.words, /not only since 1 May 2026/);
  assert.deepEqual(sat.inThePeriod.valueBefore, { value: 7, on: '2026-04-28', from: 'one-on-one' });
  assert.deepEqual(sat.inThePeriod.values.map((v: any) => [v.value, v.on]), [[9, '2026-06-10']]);
  assert.equal(withPeriod.oneOnOneGaps, undefined);
  assert.match(withPeriod.oneOnOneGapsOverTheirWholeHistory.words, /not only since 1 May 2026/);
  assert.equal(withPeriod.measureDirections, undefined);
  assert.ok(withPeriod.measureDirectionsOverTheirWholeHistory);
  // Without a period, nothing moves.
  const all = m(run(ctx, 'person_overview', { dreamer_id: f.d[0] }));
  assert.deepEqual(all.measures.find((x: any) => x.measure === 'satisfaction').first, { value: 4, on: '2026-02-20', from: 'recorded by a coach in a one-on-one' });
  assert.ok(all.measureDirections);
  assert.match(SYSTEM_PROMPT, /When "they" could be read as two people/);
});

test('r24q21: months not earned only because of a survey, with their credits', () => {
  const month = (month: string, state: string, reasons?: { noOneOnOne: boolean; noEvent: boolean; outstandingSurveys: string[] }) => ({ month, index: 1, state, amount: state === 'missed' ? 0 : 200, availableFrom: null, checks: {}, ...(reasons ? { reasons } : {}) });
  const survey = (t: string) => ({ noOneOnOne: false, noEvent: false, outstandingSurveys: [t] });
  // Answered since: Apr and May missed only for the start survey (2 x 200 = 400); Jun counted after the late survey;
  // Jul missed with no one-on-one as well, so not "only" the survey.
  const past = missedOnlyForASurvey({ buckets: [{ months: [month('2026-04', 'missed', survey('Start')), month('2026-05', 'missed', survey('Start')), month('2026-06', 'earned_late'), month('2026-07', 'missed', { noOneOnOne: true, noEvent: false, outstandingSurveys: ['Start'] })] }], blockingSurveys: [] } as unknown as CreditLedger);
  assert.deepEqual(past, { months: ['2026-04', '2026-05'], monthCount: 2, credits: 400, surveys: ['Start'], surveyStillUnansweredToday: false, laterMonthsCountedAfterALateSurvey: ['2026-06'] });
  // Still open: Aug to Nov (4 x 200 = 800).
  const open = missedOnlyForASurvey({ buckets: [{ months: ['2026-08', '2026-09', '2026-10', '2026-11'].map((x) => month(x, 'missed', survey('Mid'))) }], blockingSurveys: [{ surveyId: 1, title: 'Mid', sentAt: '' }] } as unknown as CreditLedger);
  assert.deepEqual([open!.credits, open!.surveyStillUnansweredToday, open!.stillUnanswered], [800, true, ['Mid']]);
  assert.equal(missedOnlyForASurvey({ buckets: [{ months: [month('2026-04', 'earned')] }], blockingSurveys: [] } as unknown as CreditLedger), null);
  assert.match(SYSTEM_PROMPT, /copy across\.creditsNotEarnedOnlyBecauseOfASurvey/);
});

test('r24q23: one_on_one_gaps by name carries no gap baseline; a word search says what it covered; sick leave is not recorded', () => {
  const out = run(ctx, 'one_on_one_gaps', { order: 'name' });
  const r = m(out);
  for (const p of r.people) for (const k of ['medianEarlierGap', 'longestEarlierGap', 'daysPastTheirMedianGap', 'tooLittleHistory']) assert.equal(p[k], undefined, `${p.name} ${k}`);
  assert.doesNotMatch(r.words, /tooLittleHistory/);
  const d = plainForPerson(out);
  // Round 27 (r27q23): no "Own activity since" column either.
  assert.deepEqual(d.table!.columns, ['Dreamer', 'Status', 'Coach now', 'Last one-on-one', 'Days since']);
  // Ordered by the gap, the baseline stays.
  assert.ok(m(run(ctx, 'one_on_one_gaps', {})).people.some((p: any) => p.longestEarlierGap));
  const search = m(run(ctx, 'shared_writing', { cohort: {}, search: ['sick', 'ill'] }));
  assert.match(search.searchedSources, /^Searched: the written entries on each dreamer’s page .*Not searched: survey answers, group application notes, group poll answers and wrap-up rating comments\./);
  assert.match(SYSTEM_PROMPT, /"Dream Coach doesn't record sick leave or absence anywhere"/);
});

test('r24q01: "the last three months" is not called calendar months', () => {
  assert.doesNotMatch(SYSTEM_PROMPT, /three calendar months back/);
  assert.match(SYSTEM_PROMPT, /Never call a same-day-to-same-day window "calendar months"/);
});
