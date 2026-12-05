/**
 * "Ask the data", evaluation round 4: results now carry the facts the answers lacked, so the model does not have to
 * guess or pair things up itself. Every expected figure below is worked out by hand from tests/api/insights-fixture.ts
 * plus the additions in `before`. The clock is fixed at Wednesday 1 Jul 2026 20:00 UTC; the Director's own day is
 * 1 Jul 2026 and the KPI week started on Monday 29 Jun 2026.
 *  - coach_activity: dreamers with no coach (r4q01); who DID have a one-on-one in the window, "last one-on-one" not
 *    "last seen", own activity in the app since (r4q02); each one-on-one by dreamer and day (r4q22); a period after
 *    today is refused, one that runs past today says why its later days are empty (r4q24);
 *  - project_tasks: checklist steps ticked and still open, a Steps column, board is not the world; team_ideas: ideas
 *    with no project beside a one-project look-up (r4q11);
 *  - compare_surveys: few people, not a cause, and who was left out of the match by name (r4q15);
 *  - compare_cohorts: one precision for the whole comparison, and changes that tie at one decimal (r4q16, r4q17);
 *  - shared_writing: what was shared after a period that ends before today (r4q23);
 *  - person_overview: one dreamer's whole picture, with when they were last in a session of either kind (r4q21);
 *  - kpi_values and kpi_overview: the current KPI period and whether it already has a value (r4q24);
 *  - the prompt carries the round 4 rules.
 */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, type DB } from '../../server/db.ts';
import { resetAndSeed } from '../../server/seed.ts';
import type { Viewer } from '../../server/auth.ts';
import * as a from '../../server/insights/analytics.ts';
import { runTool } from '../../server/insights/tools.ts';
import { SYSTEM_PROMPT, askData } from '../../server/insights/ask.ts';
import { callTool, scriptedModel, textTurn, toolTurn } from '../../server/insights/fakeModel.ts';
import { buildFixture, viewerFor, type Fixture } from './insights-fixture.ts';

const NOW = new Date('2026-07-01T20:00:00.000Z');
let db: DB; let f: Fixture; let real: Viewer; let ctx: a.Ctx;
let project = 0; let otherProject = 0; let weekly = 0;
const extra: Record<string, number> = {};

const run = (c: a.Ctx, name: string, input: unknown) => { const r = runTool(c, name, input); assert.ok(r.ok, JSON.stringify(r.forModel)); return r; };
const m = (r: { forModel: unknown }) => r.forModel as any;

/**
 * Added to the base fixture (Ana Cruz coaches Zed, Yara, Xan; Ben Diaz coaches Wilhelmina, Vee; Dana is the Director;
 * completed one-on-ones, all run by Ana: Zed 20 Mar and 5 May, Yara 21 Mar; Zed's 1 Jun one is still in progress).
 *  - Una Newcomer: a dreamer with no coach, active, joined 1 Jul 2026.
 *  - Tia Thirdson and Uri Upton: two more dreamers on Ben's caseload, active, never seen.
 *  - Ben ran one-on-ones with Wilhelmina on 10 Jun and with Vee on 11 Jun (alphabetically Vee comes first).
 *  - Yara shared a reflection on 20 Jun 2026.
 *  - Satisfaction, first to latest, by caseload: Ana: Zed 4 → 9, Yara 5 → 6 (a new 6 on 1 Jun), Xan 6 → 4: start
 *    15 / 3 = 5.00, end 19 / 3 = 6.33, change 4 / 3 = +1.33. Ben: Wilhelmina 8 → 9 (new 9 on 1 Jun), Vee 5 → 7, Tia 6 → 7,
 *    Uri 7 → 8 (all new, 1 Mar and 1 Jun): start 26 / 4 = 6.50, end 31 / 4 = 7.75, change 5 / 4 = +1.25. At one decimal both
 *    changes are +1.3 (and each row subtracts: 6.3 − 5.0, 7.8 − 6.5), at two they differ.
 *  - Xan answered "Fixture: after" too (8, on 12 May): Zed, Yara and Xan answered both surveys; Wilhelmina only the after one.
 *  - A project "Round four": "Book the room" (To do, with Ana) with steps "Call the venue" ✓, "Confirm date" ✓,
 *    "Pay the deposit"; an idea on it and an idea on no project; another project "Other" with an idea of its own.
 *  - Ana's weekly KPI "Weekly one-on-ones" (target 6): 5 on 22 Jun, 7 on 30 Jun (this KPI week).
 */
before(() => {
  db = openDatabase(':memory:');
  resetAndSeed(db);
  f = buildFixture(db);
  real = viewerFor(db, f.director);
  ctx = { db, viewer: real, now: NOW };
  const [ana, ben] = [f.coach1, f.coach2];
  const program = (db.prepare('SELECT program_id FROM dreamers WHERE id = ?').get(f.d[0]) as { program_id: number }).program_id;
  const dreamer = (name: string, coach: number | null, joined: string) => {
    const u = Number(db.prepare(`INSERT INTO users (email, password_hash, name, role, created_at, views, is_demo) VALUES (?, 'x', ?, 'dreamer', '2026-01-01T00:00:00.000Z', '["dreamer"]', 0)`).run(`${name.split(' ')[0]!.toLowerCase()}@fixture.test`, name).lastInsertRowid);
    extra[name] = Number(db.prepare(`INSERT INTO dreamers (user_id, coach_user_id, program_id, status, joined_on, about) VALUES (?, ?, ?, 'active', ?, '')`).run(u, coach, program, joined).lastInsertRowid);
    extra[`${name}:user`] = u;
  };
  dreamer('Una Newcomer', null, '2026-07-01'); dreamer('Tia Thirdson', ben, '2026-02-01'); dreamer('Uri Upton', ben, '2026-02-01');

  const session = (dreamerId: number, coach: number, at: string) => db.prepare(`INSERT INTO coaching_sessions (dreamer_id, coach_user_id, status, occurred_at, completed_at, notes, focus, created_at, updated_at) VALUES (?, ?, 'completed', ?, ?, '', '', ?, ?)`).run(dreamerId, coach, at, at, at, at);
  session(f.d[3]!, ben, '2026-06-10T15:00:00.000Z'); session(f.d[4]!, ben, '2026-06-11T15:00:00.000Z');

  const yaraUser = f.users[1]!;
  db.prepare(`INSERT INTO journal_entries (id, dreamer_id, body, occurred_at, is_private, source, author_id, created_at, updated_at) VALUES (990400001, ?, 'Slept well this week.', '2026-06-20T10:00:00.000Z', 0, 'self', ?, '2026-06-20T10:00:00.000Z', '2026-06-20T10:00:00.000Z')`).run(f.d[1], yaraUser);

  let rid = 990_400_100;
  const rate = (dreamerId: number, day: string, value: number) => db.prepare(`INSERT INTO ratings (id, dreamer_id, category, value, occurred_at, source, session_id, check_in_id, recorded_by, is_private, created_at, updated_at) VALUES (?, ?, 'satisfaction', ?, ?, 'session', NULL, NULL, ?, 0, ?, ?)`).run(++rid, dreamerId, value, `${day}T15:00:00.000Z`, ana, `${day}T15:00:00.000Z`, `${day}T15:00:00.000Z`);
  rate(f.d[1]!, '2026-06-01', 6); rate(f.d[3]!, '2026-06-01', 9);
  rate(f.d[4]!, '2026-03-01', 5); rate(f.d[4]!, '2026-06-01', 7);
  rate(extra['Tia Thirdson']!, '2026-03-01', 6); rate(extra['Tia Thirdson']!, '2026-06-01', 7);
  rate(extra['Uri Upton']!, '2026-03-01', 7); rate(extra['Uri Upton']!, '2026-06-01', 8);

  const qb = (db.prepare('SELECT id FROM survey_questions WHERE survey_id = ? AND position = 0').get(f.surveyB) as { id: number }).id;
  db.prepare('INSERT INTO survey_recipients (survey_id, user_id, org_id, sent_at, submitted_at) VALUES (?, ?, ?, ?, ?)').run(f.surveyB, f.users[2], f.org1, '2026-05-10T15:00:00.000Z', '2026-05-12T18:00:00.000Z');
  db.prepare('INSERT INTO survey_answers (survey_id, question_id, user_id, value) VALUES (?, ?, ?, ?)').run(f.surveyB, qb, f.users[2], '8');

  project = Number(db.prepare(`INSERT INTO projects (name, description, color, is_demo, created_by, created_at) VALUES ('Round four', '', 'teal', 0, ?, '2026-06-01T00:00:00.000Z')`).run(f.director).lastInsertRowid);
  otherProject = Number(db.prepare(`INSERT INTO projects (name, description, color, is_demo, created_by, created_at) VALUES ('Other', '', 'teal', 0, ?, '2026-06-01T00:00:00.000Z')`).run(f.director).lastInsertRowid);
  const todo = Number(db.prepare(`INSERT INTO project_columns (project_id, name, position, is_done) VALUES (?, 'To do', 0, 0)`).run(project).lastInsertRowid);
  db.prepare(`INSERT INTO project_columns (project_id, name, position, is_done) VALUES (?, 'Done', 1, 1)`).run(project);
  const steps = JSON.stringify([{ id: 'a', text: 'Call the venue', done: true }, { id: 'b', text: 'Confirm date', done: true }, { id: 'c', text: 'Pay the deposit', done: false }]);
  db.prepare(`INSERT INTO tasks (project_id, column_id, title, assignee_id, due_on, due_kind, priority, labels, checklist, position, created_by, created_at, updated_at) VALUES (?, ?, 'Book the room', ?, '2026-07-03', 'deadline', 'high', '[]', ?, 0, ?, '2026-06-01T00:00:00.000Z', '2026-06-01T00:00:00.000Z')`).run(project, todo, ana, steps, f.director);
  const idea = (title: string, p: number | null, at: string) => db.prepare(`INSERT INTO team_ideas (title, notes, project_id, is_demo, created_by, created_at, updated_at) VALUES (?, '', ?, 0, ?, ?, ?)`).run(title, p, f.director, at, at);
  idea('Snacks for the kickoff', project, '2026-06-02T00:00:00.000Z'); idea('A yearly get-together', null, '2026-06-03T00:00:00.000Z'); idea('Something else', otherProject, '2026-06-04T00:00:00.000Z');

  weekly = Number(db.prepare(`INSERT INTO kpis (user_id, role, name, description, unit, direction, target, cadence, created_by, created_at, updated_at) VALUES (?, 'coach', 'Weekly one-on-ones', 'One-on-ones completed in the week', '', 'up', 6, 'weekly', ?, '2026-06-01T00:00:00.000Z', '2026-06-01T00:00:00.000Z')`).run(ana, ana).lastInsertRowid);
  for (const [at, v] of [['2026-06-22T15:00:00.000Z', 5], ['2026-06-30T15:00:00.000Z', 7]] as const) db.prepare(`INSERT INTO kpi_entries (kpi_id, value, note, occurred_at, source, created_by, created_at) VALUES (?, ?, '', ?, 'self', ?, ?)`).run(weekly, v, at, ana, at);
});

test('coach_activity: dreamers with no coach, who was seen in the window, one-on-ones by dreamer and day (r4q01, r4q02, r4q22)', () => {
  const out = run(ctx, 'coach_activity', { from: '2026-06-01', to: '2026-07-01' });
  const r = m(out);
  // Una has no coach: on no caseload. 7 dreamers are on one (Ana 3, Ben 4).
  assert.deepEqual(r.dreamersWithNoCoachNow, [{ name: 'Una Newcomer', status: 'active', joinedOn: '2026-07-01' }]);
  assert.deepEqual([r.teamTotalsForThePeriod.dreamersOnACaseload, r.teamTotalsForThePeriod.dreamersWithNoCoach, r.teamTotalsForThePeriod.oneOnOnesRun], [7, 1, 2]);
  assert.ok(out.display!.caveats.includes('1 dreamer has no coach yet, so is on no caseload: Una Newcomer (active, joined 1 Jul 2026).'));
  assert.deepEqual(out.display!.table.rows.find((x) => String(x[0]).startsWith('No coach yet')), ['No coach yet: Una Newcomer', null, null, 1, null, null, null, null, null, null, null, null]);

  const ben = r.coaches.find((c: any) => c.name === 'Ben Diaz');
  // The names come alphabetically (Vee, Wilhelmina); the sessions say who was seen on which day (Wilhelmina first).
  assert.deepEqual(ben.dreamersSeenNames, ['Vee Epsilonas', 'Wilhelmina Deltoro']);
  assert.deepEqual(ben.oneOnOnesInPeriod, [{ dreamer: 'Wilhelmina Deltoro', on: '2026-06-10' }, { dreamer: 'Vee Epsilonas', on: '2026-06-11' }]);
  // Window: 2 Jun to 1 Jul. Vee (11 Jun, 20 days ago) and Wilhelmina (10 Jun, 21 days ago) had one; Tia and Uri never.
  assert.deepEqual(ben.activeWithAOneOnOneInThoseDays, [{ name: 'Vee Epsilonas', lastOneOnOneOn: '2026-06-11', daysSince: 20 }, { name: 'Wilhelmina Deltoro', lastOneOnOneOn: '2026-06-10', daysSince: 21 }]);
  assert.deepEqual(ben.activeNotSeenInDays.people.map((p: any) => p.name), ['Tia Thirdson', 'Uri Upton']);
  // Ana ran no one-on-one in the period, so no list. Yara's last one-on-one was 21 Mar, but she shared a reflection on 20 Jun.
  const ana = r.coaches.find((c: any) => c.name === 'Ana Cruz');
  assert.equal(ana.oneOnOnesInPeriod, undefined);
  assert.deepEqual(ana.activeNotSeenInDays.people.find((p: any) => p.name === 'Yara Betancourt'), { name: 'Yara Betancourt', lastSessionOn: '2026-03-21', daysSince: 102, ownActivityInTheAppSince: { on: '2026-06-20', kind: 'reflection' }, answeredASurveySince: { on: '2026-05-11', survey: 'Fixture: after' } }); // round 12: her survey answer of 11 May
  // Zed's own entries (5 and 6 Mar) are older than his last one-on-one (5 May): nothing to add.
  assert.equal(ana.activeNotSeenInDays.people.find((p: any) => p.name === 'Zed Alphason').ownActivityInTheAppSince, undefined);
  assert.match(r.notSeenMeans, /call it their "last one-on-one", never "last seen"/);
  assert.match(String(out.display!.table.rows.find((x) => x[0] === 'Ana Cruz')![4]), /Yara Betancourt \(last one-on-one 21 Mar 2026\)/);

  // One coach: no "no coach" list (it is about that coach).
  assert.equal(m(run(ctx, 'coach_activity', { coach_id: f.coach2, from: '2026-06-01' })).dreamersWithNoCoachNow, undefined);
});

test('coach_activity: no bookings, so a period after today is refused and one running past today says why (r4q24)', () => {
  const future = runTool(ctx, 'coach_activity', { from: '2026-07-06', to: '2026-07-12' });
  assert.equal(future.ok, false);
  assert.match((future.forModel as any).error, /6 Jul 2026 to 12 Jul 2026\) is after today \(1 Jul 2026\)\. Dream Coach has no calendar, bookings or scheduled sessions/);
  const week = run(ctx, 'coach_activity', { from: '2026-06-29', to: '2026-07-05' });
  assert.ok(week.display!.caveats.some((c) => c.startsWith('This period runs to 5 Jul 2026, after today (1 Jul 2026). Dream Coach has no calendar, bookings or scheduled sessions')));
  assert.ok(!run(ctx, 'coach_activity', { from: '2026-06-01' }).display!.caveats.some((c) => c.startsWith('This period runs to')));
});

test('project_tasks: checklist steps ticked and still open, a Steps column, the board is not the world; ideas with no project (r4q11)', () => {
  const out = run(ctx, 'project_tasks', { project_id: project });
  const t = m(out).tasks.find((x: any) => x.title === 'Book the room');
  assert.equal(t.steps, '2 of 3 done');
  assert.deepEqual(t.checklist, { stepsTicked: ['Call the venue', 'Confirm date'], stepsStillOpen: ['Pay the deposit'] });
  assert.deepEqual(out.display!.table.columns, ['Task', 'Project', 'Column', 'With', 'Date', 'Importance', 'Steps', 'In a top 3']);
  assert.equal(out.display!.table.rows.find((x) => x[0] === 'Book the room')![6], '2 of 3 (open: Pay the deposit)');
  assert.ok(out.display!.caveats.some((c) => c.startsWith('The board shows the team’s tasks and checklist steps, not what has happened in the world')));

  const ideas = run(ctx, 'team_ideas', { project_id: project });
  assert.deepEqual(m(ideas).ideas.map((i: any) => i.title.text), ['Snacks for the kickoff']);
  // The idea on no project is said beside it; the idea on another project is not.
  assert.deepEqual(m(ideas).ideasWithNoProject.map((i: any) => i.title.text), ['A yearly get-together']);
  assert.ok(ideas.display!.caveats.includes('1 idea for later is attached to no project, so is not counted for this one: “A yearly get-together”.'));
  assert.equal(m(run(ctx, 'team_ideas', {})).ideasWithNoProject, undefined);
});

test('compare_surveys: few people, a change is not a cause, and who was left out of the match by name (r4q15)', () => {
  // Matched: Zed 3 → 6, Yara 5 → 5, Xan 7 → 8 (3 people): 2 up, 1 the same. Wilhelmina answered only the after survey.
  const out = run(ctx, 'compare_surveys', { survey_ids: [f.surveyA, f.surveyB], matched: true });
  const r = m(out);
  assert.equal(r.matchedPeople, 3);
  assert.deepEqual(r.questions[0].eachPersonsOwnChange, {
    people: 3, wentUp: 2, stayedTheSame: 1, wentDown: 0, medianChange: 1,
    byPerson: [{ name: 'Xan Gammage', first: 7, last: 8, change: 1 }, { name: 'Yara Betancourt', first: 5, last: 5, change: 0 }, { name: 'Zed Alphason', first: 3, last: 6, change: 3 }], biggestRise: { change: 3, people: ['Zed Alphason'] }, peopleWhoWentDown: [],
  });
  assert.deepEqual(r.leftOutOfMatch, [{ name: 'Wilhelmina Deltoro', answered: ['Fixture: after'], didNotAnswer: ['Fixture: before'] }]);
  const cav = out.display!.caveats;
  assert.ok(cav.includes('Only 3 people answered all of these surveys, so one person can move an average a lot: read it as these people’s own changes, not a pattern to generalise from.'));
  assert.ok(cav.includes('Left out because they did not answer every survey: Wilhelmina Deltoro (did not answer “Fixture: before”).'));
  assert.ok(cav.some((c) => c.startsWith('This shows how answers changed between the surveys, not what caused the change')));
  // Not matched: no "left out" (everyone who answered each survey counts), and the cause caveat still holds.
  const all = run(ctx, 'compare_surveys', { survey_ids: [f.surveyA, f.surveyB], matched: false });
  assert.equal(m(all).leftOutOfMatch, undefined);
  assert.ok(all.display!.caveats.some((c) => c.startsWith('This shows how answers changed')));
});

test('compare_cohorts: changes that tie at one decimal are all given to two, and every row subtracts (r4q16, r4q17)', () => {
  const out = run(ctx, 'compare_cohorts', { measure: 'satisfaction', by: 'coach', mode: 'change_first_to_last' });
  const r = m(out);
  const row = (n: string) => r.rows.find((x: any) => x.name === n);
  assert.deepEqual([row('Ana Cruz').meanAtStart, row('Ana Cruz').meanAtEnd, row('Ana Cruz').meanChange], [5, 6.33, 1.33]);
  assert.deepEqual([row('Ben Diaz').meanAtStart, row('Ben Diaz').meanAtEnd, row('Ben Diaz').meanChange], [6.5, 7.75, 1.25]);
  assert.deepEqual(r.closeButNotTheSame, [{ rows: ['Ana Cruz', 'Ben Diaz'], changes: ['+1.33', '+1.25'], gap: 0.08 }]);
  assert.match(r.precision, /Every row is given to 2 decimals/);
  assert.deepEqual(out.display!.table.rows.map((x) => x.slice(2)), [['5.00', '6.33', '+1.33'], ['6.50', '7.75', '+1.25']]);
  assert.ok(out.display!.caveats.some((c) => c.startsWith('Close but not the same: Ana Cruz (+1.33) and Ben Diaz (+1.25), a gap of 0.08: they round to the same figure at one decimal')));
  // By org: Northside +1.25 (Zed +5, Yara +1, Xan −2, Wilhelmina +1) and Southside +2.00 (Vee): no tie at one decimal.
  const one = m(run(ctx, 'compare_cohorts', { measure: 'satisfaction', by: 'org', mode: 'change_first_to_last' }));
  assert.equal(one.closeButNotTheSame, undefined);
});

test('shared_writing: a period that ends before today says what was shared after it (r4q23)', () => {
  const out = run(ctx, 'shared_writing', { cohort: { dreamer_id: f.d[1] }, from: '2026-03-01', to: '2026-05-31' });
  const r = m(out);
  assert.equal(r.entriesFound, 0);
  assert.deepEqual({ ...r.afterThisPeriod, words: undefined }, { readUpTo: '2026-05-31', today: '2026-07-01', entriesSharedAfterThisPeriod: 1, newestSharedEntryOn: '2026-06-20', peopleWhoSharedSince: 1, words: undefined });
  assert.ok(out.display!.caveats.includes('Only entries up to 31 May 2026 were read. 1 entry was shared after that (the newest on 20 Jun 2026), so do not say anything about “since then” or “most recent” from this look-up alone.'));
  // Read up to today: nothing to add.
  assert.equal(m(run(ctx, 'shared_writing', { cohort: { dreamer_id: f.d[1] }, from: '2026-03-01' })).afterThisPeriod, undefined);
  // Ending before today with nothing since says so.
  assert.ok(run(ctx, 'shared_writing', { cohort: { dreamer_id: f.d[0] }, to: '2026-05-31' }).display!.caveats.includes('Only entries up to 31 May 2026 were read. Nothing was shared between then and today (1 Jul 2026).'));
});

test('person_overview: one dreamer’s sessions, groups, surveys and measures in one look-up (r4q21)', () => {
  // Xan: no one-on-one; in the Accelerator came only to "Finish line" (1 May, rated 8); answered both surveys.
  const out = run(ctx, 'person_overview', { dreamer_id: f.d[2] });
  const r = m(out);
  assert.deepEqual(r.person, { dreamerId: f.d[2], name: 'Xan Gammage', status: 'active', joinedOn: '2026-01-05', coachNow: 'Ana Cruz', orgs: ['Northside Fixture'] });
  assert.deepEqual(r.oneOnOnes, { completed: 0, inProgressNow: 0 });
  // (Round 21) letInOn: the day they were let in (the fixture marks it 12 Feb), and the 3 sessions held since.
  assert.deepEqual(r.groups, [{ group: 'Dream Accelerator: Fixture cohort', membership: 'member now (their membership is current, whether or not the group still meets)', letInOn: '2026-02-12', sessionsSinceTheyWereLetIn: 3, meanRatingGiven: { mean: 8, sessionsRated: 1, ofSessionsAttended: 1 }, facilitatorNow: 'Ana Cruz', sessionsRecordedInDreamCoach: 3, attended: 1, attendedSessions: [{ session: 'Finish line', on: '2026-05-01', rating: 8 }], missed: [{ session: 'Kick-off', on: '2026-03-01' }, { session: 'Midpoint', on: '2026-04-01' }], lastAttended: { session: 'Finish line', on: '2026-05-01', rating: 8 }, latestSessionOfTheGroup: { session: 'Finish line', on: '2026-05-01', them: 'there', membersThere: 3, ofMembers: 5, words: '3 of 5 members were there' }, groupNow: { now: 'no session in progress; last met 1 May 2026, 61 days ago. The app has no “finished” mark for a group: say it has finished only if its description says so', daysSinceLastSession: 61, archived: false, description: { text: 'A test group' } } }]);
  assert.deepEqual(r.lastTimeInASession, { on: '2026-05-01', kind: 'group session (Dream Accelerator: Fixture cohort, “Finish line”)' });
  assert.deepEqual(r.surveys.map((s: any) => [s.title, s.sentOn, s.open, s.answered, s.answeredOn]), [['Fixture: before', '2026-02-01', false, true, '2026-02-03'], ['Fixture: after', '2026-05-10', false, true, '2026-05-12']]);
  const sat = r.measures.find((x: any) => x.measure === 'satisfaction');
  assert.deepEqual([sat.values, sat.first.value, sat.first.on, sat.latest.value, sat.latest.on, sat.lowest, sat.highest], [2, 6, '2026-03-10', 4, '2026-04-30', 4, 6]);
  assert.equal(r.measures.find((x: any) => x.measure === 'care_average').values, 0);

  // Zed: two completed one-on-ones (20 Mar, 5 May, with Ana) and one in progress; last group session 1 May, before
  // his last one-on-one, so his last time in a session is the one-on-one. His CARE: 6.0 (5 Mar check-in), 8.0 (5 May).
  const zed = m(run(ctx, 'person_overview', { dreamer_id: f.d[0] }));
  assert.deepEqual(zed.oneOnOnes, { completed: 2, first: { on: '2026-03-20', coach: 'Ana Cruz' }, last: { on: '2026-05-05', coach: 'Ana Cruz' }, inProgressNow: 1 });
  assert.deepEqual(zed.lastTimeInASession, { on: '2026-05-05', kind: 'one-on-one' });
  const care = zed.measures.find((x: any) => x.measure === 'care_average');
  assert.deepEqual([care.values, care.first.value, care.first.from, care.latest.value, care.latest.from], [2, 6, 'self check-in', 8, 'recorded by a coach in a one-on-one']);
  // Vee did not answer the after survey (closed): "did not answer", not "not yet".
  const vee = run(ctx, 'person_overview', { dreamer_id: f.d[4] });
  assert.deepEqual(m(vee).surveys.map((s: any) => [s.title, s.answered]), [['Fixture: after', false]]);
  assert.ok(vee.display!.table.rows.some((x) => x[0] === 'Survey: Fixture: after' && String(x[1]).startsWith('Did not answer (closed)')));
  assert.equal(runTool(ctx, 'person_overview', { dreamer_id: 999_999 }).ok, false);
});

test('kpi_values and kpi_overview: the current KPI period and whether it already has a value (r4q24)', () => {
  // Wednesday 1 Jul: the KPI week started Monday 29 Jun, and 7 was logged on 30 Jun (target 6: on target so far).
  const v = m(run(ctx, 'kpi_values', { kpi_id: weekly }));
  assert.deepEqual({ ...v.currentPeriod, words: undefined }, { starts: '2026-06-29', today: '2026-07-01', words: undefined, valueLoggedThisPeriod: { value: 7, on: '2026-06-30', loggedAtTheUsualPointInThePeriod: false, words: v.currentPeriod.valueLoggedThisPeriod.words }, onTargetSoFar: true });
  // A value logged part-way through the week may cover another span: the result says so (r5q24).
  assert.match(v.currentPeriod.valueLoggedThisPeriod.words, /^logged part-way through this week \(on 2026-06-30\)\..*may cover a different span/);
  assert.match(v.currentPeriod.words, /current week \(Monday to Sunday\), from 2026-06-29; it is not over yet/);
  // The monthly fixture KPI was last logged on 1 May: nothing yet this month (from 1 Jul).
  const o = m(run(ctx, 'kpi_overview', { owner_id: f.coach1 }));
  const monthly = o.kpis.find((k: any) => k.name === 'Fixture sessions held');
  assert.deepEqual({ ...monthly.currentPeriod, words: undefined }, { starts: '2026-07-01', today: '2026-07-01', words: undefined, nothingLoggedYetThisPeriod: true });
});

test('the over-limit message asks the model to name what it could not check', async () => {
  const calls = Array.from({ length: 9 }, () => callTool('kpi_overview', {}));
  const model = scriptedModel([toolTurn(...calls), textTurn('Done.')]);
  const ans = await askData(db, real, model, { question: 'How are the KPIs?' }, { now: NOW });
  assert.match(JSON.stringify(model.requests.at(-1)!.messages), /name in the answer each part of the question you could not check/);
  assert.ok(ans.notes.some((n) => n.includes('limit of 8 look-ups')));
});

test('the prompt carries the round 4 rules', () => {
  for (const rule of [
    'dreamersWithNoCoachNow',
    'call it their "last one-on-one", never "last seen"',
    'activeWithAOneOnOneInThoseDays',
    'Only tie a person to a date (or a figure) when one tool row names both',
    'no calendar, bookings or scheduled sessions',
    'name a screen where the Director can see them only when a tool result or the catalog names that screen',
    'as far as the board shows',
    'leftOutOfMatch',
    'not what caused it',
    'closeButNotTheSame',
    'never call them "the same"',
    'never say a short span is why',
    'go through every returned entry once more',
    'do not say how common a theme is',
    'afterThisPeriod',
    'call person_overview first',
    'name that part in the answer',
    'valueLoggedThisPeriod',
  ]) assert.ok(SYSTEM_PROMPT.includes(rule), `the prompt says: ${rule}`);
});
