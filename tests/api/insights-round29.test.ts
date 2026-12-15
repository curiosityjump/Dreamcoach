/**
 * "Ask the data", evaluation round 29. Every expected figure below is worked out by hand from tests/api/insights-fixture.ts
 * plus the additions in `before`. The clock is fixed at Monday 7 Dec 2026 12:00 UTC (the Director's own day, offset 0).
 *  - the answer checks: a closing "I haven't checked them against..." and three doubt sentences in a row are sent back;
 *    values called the owner's own when one was recorded in a KPI review are sent back (r29q05, r29q08);
 *  - kpi_values: the first-one-on-one headline only for a question that sets the KPI beside the app; no "waited"; a
 *    dropped dreamer assigned to the coach is labelled (r29q06);
 *  - kpi_reviews: one shorter figure-check sentence; a KPI with no value in the review is compared with the value before
 *    (r29q08);
 *  - team_ideas: a similar task added before the idea is said to be separate; project_tasks shows the asker as "You" (r29q11);
 *  - groups_overview: the method note says members' application notes are read; no empty summary row (r29q13);
 *  - dream_credits: the credits-off survey line only for someone with an unanswered survey, naming it (r29q14);
 *  - survey_response_rates: someone who left before a survey was sent is said so (r29q15);
 *  - compare_cohorts latest: averages to 2 decimals when one decimal hides a difference, and gaps to the lowest (r29q18);
 *  - shared_writing: where each unread source can be read; person_shared_notes and person_overview: actions the dreamer
 *    added themselves (r29q19, r29q22);
 *  - the prompt rules for all of the above (and r29q20's "not a trend" placement).
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, type DB } from '../../server/db.ts';
import { resetAndSeed } from '../../server/seed.ts';
import * as a from '../../server/insights/analytics.ts';
import { runTool } from '../../server/insights/tools.ts';
import { SYSTEM_PROMPT, askData, closingDoubtCheck, doubtPileUpCheck, selfLoggedLabelCheck } from '../../server/insights/ask.ts';
import { figureCheckSentence } from '../../server/insights/teamData.ts';
import { callTool, scriptedModel, textTurn, toolTurn } from '../../server/insights/fakeModel.ts';
import { displayForPerson, FOR_THE_AI } from '../../server/insights/forPerson.ts';
import { buildFixture, viewerFor, type Fixture } from './insights-fixture.ts';

const NOW = new Date('2026-12-07T12:00:00.000Z');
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
 *  - Ana's weekly "R29 sessions per week" (one-on-ones, target 6), logged on Fridays: 5 (30 Oct), 6 (6 Nov), 6 recorded in
 *    Dana's review of Fri 13 Nov (completed 10:30), 7 (20 Nov), 6 (27 Nov), 7 (4 Dec): 5 of the 6 at or above 6. Ana's
 *    monthly "R29 notes within 24h" (%, target 90): 92 (2 Nov). The review covers both; only the first has a value in it.
 *  - Ben's monthly "R29 Days to first session" (lower is better, target 7): 12 (1 Sep), 10 (2 Oct), 9 (1 Nov), 8 (29 Nov).
 *    On Ben's dreamers: R29 Newcomer, joined 3 Oct, first one-on-one 15 Oct (12 days); R29 Gone, joined 3 Oct, dropped
 *    (left the programme on 12 Nov, left the company), no one-on-one.
 *  - Project "R29 onboarding": tasks added by Dana "R29 Shadowing schedule for week one" (7 Nov, with Ben), "R29 Confirm
 *    shadowing pairs" (8 Nov, with Ben), "R29 Create accounts for new coaches" (9 Nov, with Dana). Ben's idea "R29 Peer
 *    shadowing between coaches each quarter" (22 Nov) on that project, still on the list.
 *  - Group "R29 spring" (Ben, open to applications), no sessions and no members.
 *  - R29 Owen (Ana's dreamers, in the programme, credits never on) was sent "R29 start" (closed, sent 1 Oct; it does not
 *    count for Dream Credits) and did not answer.
 *  - Survey "R29 check-in" (open, sent 13 Nov): Zed answered on 14 Nov; R29 Gone has not.
 *  - Orgs "R29 Oak" (Relationships 9, 7, 6 and 7, the last from R29 O4, who is paused) and "R29 Home" (6, 6, 7, 5), all on
 *    20 Nov: Oak 29/4 = 7.25, 7.33 without R29 O4 (22/3); Home 24/4 = 6.00. Northside's only Relationships value is
 *    Zed's 8 (5 May).
 *  - R29 Sam (Ana's dreamers): a one-on-one with Ana on 4 Nov 15:00-16:00 in which Ana set "R29 Walk after lunch"; Sam
 *    added "R29 Ten quiet minutes" himself on 28 Nov.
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
  const oneOnOne = (d: number, coach: number, day: string) => Number(db.prepare(`INSERT INTO coaching_sessions (dreamer_id, coach_user_id, status, occurred_at, completed_at, notes, focus, created_at, updated_at) VALUES (?, ?, 'completed', ?, ?, '', '', ?, ?)`).run(d, coach, at(day), at(day, '16:00:00'), at(day), at(day)).lastInsertRowid);
  const enrol = (u: number, o: { status?: string; started?: string; ended?: string | null; reason?: string | null }) => db.prepare(`INSERT INTO program_enrollments (user_id, program_id, status, started_on, ended_on, drop_reason, drop_note, credits_on, credits_from_month, credits_on_at, credits_off_at, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, '', 0, NULL, NULL, NULL, ?, ?, ?)`)
    .run(u, program, o.status ?? 'enrolled', o.started ?? '2026-01-05', o.ended ?? null, o.reason ?? null, f.director, at('2026-01-05'), at('2026-01-05'));

  // Ana's KPIs and Dana's review of them.
  const kpi = (owner: number, name: string, description: string, unit: string, direction: string, target: number, cadence: string, created: string) => Number(db.prepare(`INSERT INTO kpis (user_id, role, name, description, unit, direction, target, cadence, created_by, created_at, updated_at) VALUES (?, 'coach', ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(owner, name, description, unit, direction, target, cadence, owner, at(created), at(created)).lastInsertRowid);
  ids.sessions = kpi(ana, 'R29 sessions per week', 'One-on-one coaching sessions completed in the week.', 'sessions', 'up', 6, 'weekly', '2026-10-01');
  ids.notes = kpi(ana, 'R29 notes within 24h', 'Session notes written up within a day.', '%', 'up', 90, 'monthly', '2026-10-01');
  ids.review = Number(db.prepare(`INSERT INTO kpi_reviews (subject_user_id, director_user_id, status, notes, private_notes, commitments, started_at, completed_at) VALUES (?, ?, 'completed', '', 'R29-PRIVATE-REVIEW-NOTE', '[]', ?, ?)`).run(ana, f.director, at('2026-11-13', '09:30:00'), at('2026-11-13', '10:30:00')).lastInsertRowid);
  db.prepare(`INSERT INTO kpi_review_items (review_id, kpi_id, comment) VALUES (?, ?, '')`).run(ids.review, ids.sessions);
  db.prepare(`INSERT INTO kpi_review_items (review_id, kpi_id, comment) VALUES (?, ?, '')`).run(ids.review, ids.notes);
  const entry = (k: number, owner: number, day: string, v: number, source = 'self', time = '15:00:00') => db.prepare(`INSERT INTO kpi_entries (kpi_id, value, note, occurred_at, source, review_id, created_by, created_at) VALUES (?, ?, '', ?, ?, ?, ?, ?)`).run(k, v, at(day, time), source, source === 'review' ? ids.review : null, source === 'review' ? f.director : owner, at(day, time));
  entry(ids.sessions, ana, '2026-10-30', 5); entry(ids.sessions, ana, '2026-11-06', 6); entry(ids.sessions, ana, '2026-11-13', 6, 'review', '10:00:00');
  entry(ids.sessions, ana, '2026-11-20', 7); entry(ids.sessions, ana, '2026-11-27', 6); entry(ids.sessions, ana, '2026-12-04', 7);
  entry(ids.notes, ana, '2026-11-02', 92);

  // Ben's days to first session, and the newest of his dreamers.
  ids.days = kpi(ben, 'R29 Days to first session', '', 'days', 'down', 7, 'monthly', '2026-08-28');
  for (const [day, v] of [['2026-09-01', 12], ['2026-10-02', 10], ['2026-11-01', 9], ['2026-11-29', 8]] as const) entry(ids.days, ben, day, v);
  ids.newcomer = newDreamer('R29 Newcomer', ben, '2026-10-03');
  oneOnOne(ids.newcomer, ben, '2026-10-15');
  ids.gone = newDreamer('R29 Gone', ben, '2026-10-03', 'dropped');
  enrol(users['R29 Gone']!, { status: 'dropped', started: '2026-10-03', ended: '2026-11-12', reason: 'left_company' });

  // The onboarding project, its tasks and Ben's idea.
  const project = Number(db.prepare(`INSERT INTO projects (name, org_id, is_demo, created_by, created_at) VALUES ('R29 onboarding', NULL, 0, ?, ?)`).run(f.director, at('2026-11-01')).lastInsertRowid);
  const todo = Number(db.prepare(`INSERT INTO project_columns (project_id, name, position, is_done) VALUES (?, 'To do', 0, 0)`).run(project).lastInsertRowid);
  const task = (title: string, assignee: number, day: string, pos: number) => db.prepare(`INSERT INTO tasks (project_id, column_id, title, description, assignee_id, due_on, due_kind, priority, position, created_by, created_at, updated_at) VALUES (?, ?, ?, '', ?, '2026-12-18', 'target', 'normal', ?, ?, ?, ?)`).run(project, todo, title, assignee, pos, f.director, at(day), at(day));
  task('R29 Shadowing schedule for week one', ben, '2026-11-07', 0); task('R29 Confirm shadowing pairs', ben, '2026-11-08', 1); task('R29 Create accounts for new coaches', f.director, '2026-11-09', 2);
  db.prepare(`INSERT INTO team_ideas (title, notes, project_id, is_demo, created_by, created_at, updated_at) VALUES ('R29 Peer shadowing between coaches each quarter', '', ?, 0, ?, ?, ?)`).run(project, ben, at('2026-11-22'), at('2026-11-22'));
  ids.project = project;

  ids.spring = Number(db.prepare(`INSERT INTO groups (name, kind, description, facilitator_user_id, accepting, flow, is_demo, created_at) VALUES ('R29 spring', 'accelerator', '', ?, 1, '[]', 0, ?)`).run(ben, at('2026-11-01')).lastInsertRowid);

  // Surveys.
  const survey = (title: string, status: string, day: string) => Number(db.prepare(`INSERT INTO surveys (title, description, status, anonymous, is_demo, created_by, created_at, updated_at, sent_at, closed_at) VALUES (?, '', ?, 0, 0, ?, ?, ?, ?, ?)`).run(title, status, f.director, at(day), at(day), at(day), status === 'closed' ? at(day, '23:00:00') : null).lastInsertRowid);
  ids.owen = newDreamer('R29 Owen', ana, '2026-01-05');
  enrol(users['R29 Owen']!, {});
  const start = survey('R29 start', 'closed', '2026-10-01');
  db.prepare('INSERT INTO survey_recipients (survey_id, user_id, org_id, sent_at) VALUES (?, ?, NULL, ?)').run(start, users['R29 Owen'], at('2026-10-01'));
  ids.checkIn = survey('R29 check-in', 'open', '2026-11-13');
  db.prepare('INSERT INTO survey_recipients (survey_id, user_id, org_id, sent_at, submitted_at) VALUES (?, ?, ?, ?, ?)').run(ids.checkIn, f.users[0], f.org1, at('2026-11-13'), at('2026-11-14'));
  db.prepare('INSERT INTO survey_recipients (survey_id, user_id, org_id, sent_at) VALUES (?, ?, NULL, ?)').run(ids.checkIn, users['R29 Gone'], at('2026-11-13'));

  // Two orgs' Relationships ratings.
  let rid = 929_000_000;
  const orgOf = (name: string, people: [string, number, string][]) => {
    const org = Number(db.prepare('INSERT INTO orgs (name, is_demo, created_at) VALUES (?, 0, ?)').run(name, at('2026-01-01')).lastInsertRowid);
    for (const [person, value, status] of people) {
      const d = newDreamer(person, ana, '2026-01-05', status);
      db.prepare('INSERT INTO org_members (org_id, user_id, created_at) VALUES (?, ?, ?)').run(org, users[person], at('2026-01-05'));
      db.prepare(`INSERT INTO ratings (id, dreamer_id, category, value, occurred_at, source, session_id, check_in_id, recorded_by, is_private, created_at, updated_at) VALUES (?, ?, 'relationships', ?, ?, 'session', NULL, NULL, ?, 0, ?, ?)`).run(++rid, d, value, at('2026-11-20'), ana, at('2026-11-20'), at('2026-11-20'));
    }
  };
  orgOf('R29 Oak', [['R29 O1', 9, 'active'], ['R29 O2', 7, 'active'], ['R29 O3', 6, 'active'], ['R29 O4', 7, 'paused']]);
  orgOf('R29 Home', [['R29 H1', 6, 'active'], ['R29 H2', 6, 'active'], ['R29 H3', 7, 'active'], ['R29 H4', 5, 'active']]);

  // R29 Sam: a one-on-one with an action Ana set in it, and one he added himself later.
  ids.sam = newDreamer('R29 Sam', ana, '2026-01-05');
  const samSession = oneOnOne(ids.sam, ana, '2026-11-04');
  const action = (title: string, by: number, created: string, sessionId: number | null) => db.prepare(`INSERT INTO actions (id, dreamer_id, title, details, status, is_private, created_by, created_at, completed_at, updated_at, session_id) VALUES (?, ?, ?, '', 'active', 0, ?, ?, NULL, ?, ?)`).run(++rid, ids.sam, title, by, created, created, sessionId);
  action('R29 Walk after lunch', ana, at('2026-11-04', '15:40:00'), samSession);
  action('R29 Ten quiet minutes', users['R29 Sam']!, at('2026-11-28', '19:10:00'), null);
});
after(() => db.close());

test('r29q05: a closing "I haven’t checked them against..." and "these are self-logged" are caught; three doubts in a row pile up', () => {
  const q05 = 'Maya’s values met the target in 8 of the past 10 weeks.\n\nThese are self-logged figures that count completed one-on-ones. I haven’t checked them against the one-on-ones recorded in the app.';
  assert.equal(closingDoubtCheck(q05, 'Is Maya still on a run of weeks at or above her target?'), 'I haven’t checked them against the one-on-ones recorded in the app.');
  assert.equal(closingDoubtCheck('Her values met the target in 8 of 10 weeks. These are self-logged figures.', 'How often has Maya been on target?'), 'These are self-logged figures.');
  assert.equal(closingDoubtCheck(q05, 'Can I trust Maya’s numbers?'), null);
  // r29q08: the cut-up figure check, three sentences in a row.
  const q08 = 'Three of her four KPIs are better than at or before the review.\n\nThe app records 0 one-on-ones run by Maya from 14 Nov to today, beside those logged 7, 6 and 7. The other 3 KPIs are not checked against the app here. All 4 are Maya’s own logged figures, which may count sessions not recorded in Dream Coach.\n\nTwo commitments are still open.';
  assert.deepEqual(doubtPileUpCheck(q08, 'What has changed since Maya’s review?'), [
    'The app records 0 one-on-ones run by Maya from 14 Nov to today, beside those logged 7, 6 and 7.',
    'The other 3 KPIs are not checked against the app here.',
    'All 4 are Maya’s own logged figures, which may count sessions not recorded in Dream Coach.',
  ]);
});

test('r29q05: values called the owner’s own when one was recorded in the review are sent back once, with the words to use', async () => {
  // kpi_values: 6 values, the 13 Nov one recorded in Dana's (the asker's) review; 5 of 6 at or above 6.
  const v = m(run(ctx, 'kpi_values', { kpi_id: ids.sessions }));
  assert.deepEqual(v.values.map((x: any) => x.loggedBy), ['the owner', 'the owner', 'recorded in a KPI review by you (the Director asking)', 'the owner', 'the owner', 'the owner']);
  const bad = 'Ana Cruz logged at or above her target in 5 of the 6 weeks. These are self-logged figures.';
  const hit = selfLoggedLabelCheck(bad, [v])!;
  assert.deepEqual(hit.sentences, ['Ana Cruz logged at or above her target in 5 of the 6 weeks.', 'These are self-logged figures.']);
  assert.match(hit.instead[0]!, /^for Ana Cruz’s KPI, 5 of the 6 values were logged by Ana Cruz and 1 recorded in your KPI review: say “logged by Ana Cruz or recorded in your KPI review”, and for a count say “Ana’s values met the target in N of M”/);
  const good = 'Her values met the target in 5 of 6 weeks: 5 logged by Ana Cruz and 1 recorded in your KPI review.';
  assert.equal(selfLoggedLabelCheck(good, [v]), null);
  // With no value from a review, nothing to check.
  assert.equal(selfLoggedLabelCheck(bad, [m(run(ctx, 'kpi_values', { kpi_id: ids.notes }))]), null);

  const model = scriptedModel([toolTurn(callTool('kpi_values', { kpi_id: ids.sessions })), textTurn(bad), textTurn(good)]);
  const ans = await askData(db, ctx.viewer, model, { question: 'Is Ana still on a run of weeks at or above her target?' }, { now: NOW });
  assert.equal(model.requests.length, 3);
  const sentBack = model.requests[2]!.messages.at(-1)!.content as string;
  assert.match(sentBack, /it calls values the owner's own \(“Ana Cruz logged at or above her target in 5 of the 6 weeks\.” “These are self-logged figures\.”\), but not all of them are/);
  assert.match(sentBack, /it ends on a check of someone's self-logged figures \(“These are self-logged figures\.”\)/);
  assert.equal(ans.answer, good);
  assert.match(SYSTEM_PROMPT, /for a plain "how often on target" or "still on a run" question, add no remark that checks or doubts the figures \(no "self-logged figures", "not checked against the app", "I haven't checked them"\)/);
  assert.match(SYSTEM_PROMPT, /never open with "<owner> logged \.\.\." \(say "her values met the target in 8 of 10 weeks", then who logged them\)/);
});

test('r29q06: the first-one-on-one headline only when the question sets the KPI beside the app; a dropped dreamer is labelled', () => {
  // R29 Newcomer joined 3 Oct, first one-on-one 15 Oct: 12 days, the only first one-on-one in October. 12, 10, 9, 8 falls
  // at every value (lower is better); 8 is above the target of 7.
  const plain = run(ctx, 'kpi_values', { kpi_id: ids.days, from: '2026-09-01' });
  const fo = m(plain).firstOneOnOnesInTheApp;
  assert.equal(fo.headline, undefined);
  // Round 30 (r30q05): without sets_beside_the_app the app's first one-on-ones are held back altogether (see round 30).
  assert.equal(fo.notSetBesideTheValuesHere, true);
  assert.doesNotMatch(JSON.stringify(m(plain)), /R29 Newcomer|R29 Gone/);
  // The dropped dreamer is labelled where the first one-on-ones are given.
  const shown = plainForPerson(run(ctx, 'kpi_values', { kpi_id: ids.days, from: '2026-09-01', sets_beside_the_app: true }));
  assert.ok(shown.caveats.some((c) => c.includes('R29 Gone (has left the programme) joined 3 Oct 2026, no one-on-one yet; R29 Newcomer joined 3 Oct 2026, first one-on-one 15 Oct 2026 (12 days)')), shown.caveats.join(' | '));
  assert.deepEqual(m(run(ctx, 'kpi_values', { kpi_id: ids.days, from: '2026-09-01', sets_beside_the_app: true })).firstOneOnOnesInTheApp.latestJoining.joinedThatDay, ['R29 Gone (has left the programme)', 'R29 Newcomer']);

  const beside = m(run(ctx, 'kpi_values', { kpi_id: ids.days, from: '2026-09-01', sets_beside_the_app: true })).firstOneOnOnesInTheApp;
  assert.equal(beside.headline, 'R29 Newcomer had a first one-on-one 12 days after joining (Oct 2026). R29 Days to first session has fallen at every value (12 days, 10 days, 9 days, 8 days; lower is better), still above the target of 7 days.');
  assert.match(beside.words, /^Open with headline \(the dreamer’s first one-on-one and how the KPI moved\)/);
  assert.doesNotMatch(JSON.stringify(beside), /waited/);
  assert.match(SYSTEM_PROMPT, /Pass kpi_values sets_beside_the_app true only when the question sets the KPI beside what the app records .* for a plain question about how a KPI moved, or a comparison of two or more people's KPIs, leave it out/);
});

test('r29q08: one shorter figure-check sentence; a KPI with no value in the review is compared with the value before it', () => {
  assert.equal(figureCheckSentence('Maya Chen', [{ kpi: 'Sessions per week', logged: [7, 6, 7], appCheck: { oneOnOnes: 0, from: '2026-11-14' } }, { kpi: 'Notes within 24h', logged: [92], appCheck: null }]).sentence,
    'The app records 0 one-on-ones run by Maya Chen since 14 Nov 2026, beside the 7, 6 and 7 Maya Chen logged for “Sessions per week”, which may count sessions not recorded in Dream Coach.');
  assert.equal(figureCheckSentence('Vee', [{ kpi: 'A', logged: [1], appCheck: null }, { kpi: 'B', logged: [2], appCheck: null }]).sentence, 'Both are Vee’s own logged figures.');
  const r = m(run(ctx, 'kpi_reviews', { review_id: ids.review, asks_about_change_since: true })).reviews[0];
  // After the review (13 Nov 10:30) Ana ran no one-on-one (R29 Sam's was 4 Nov); she logged 7, 6 and 7.
  assert.equal(r.figureCheckSentence.sentence, 'The app records 0 one-on-ones run by Ana Cruz since 14 Nov 2026, beside the 7, 6 and 7 Ana Cruz logged for “R29 sessions per week”, which may count sessions not recorded in Dream Coach.');
  assert.match(r.figureCheckSentence.words, /copy it whole, as one sentence \(never split it into several\)/);
  // Notes within 24h had no value in the review: compared with 92 (2 Nov).
  assert.equal(r.sinceReviewComparedWith, '1 KPI had no value recorded in the review, so it is compared with the last value logged before it (each KPI\'s comparedWith). In a sentence that counts them all (counts.sinceReview), say “better than at or before the review”, never only “than at the review”.');
});

test('r29q11: a similar task added before the idea is separate; the asker is “You” in the tasks table', () => {
  const out = run(ctx, 'team_ideas', { project_id: ids.project });
  const idea = m(out).ideas[0];
  assert.equal(idea.title.text, 'R29 Peer shadowing between coaches each quarter');
  assert.deepEqual(idea.tasksOnItsProjectWithSimilarTitles.map((t: any) => [t.title, t.addedOn, t.addedBy, t.addedBeforeThisIdea, t.words]), [
    ['R29 Shadowing schedule for week one', '2026-11-07', 'you (Dana Fixture)', true, '“R29 Shadowing schedule for week one” was added by you on 7 Nov 2026, before this idea (22 Nov 2026), so it is separate and did not come from it.'],
    ['R29 Confirm shadowing pairs', '2026-11-08', 'you (Dana Fixture)', true, '“R29 Confirm shadowing pairs” was added by you on 8 Nov 2026, before this idea (22 Nov 2026), so it is separate and did not come from it.'],
  ]);
  assert.match(m(out).ideaToTaskMeans, /Never say Ask the data cannot show whether they are connected: the dates and the list settle it\./);
  assert.doesNotMatch(JSON.stringify(out), /does not record whether it began as an idea/);
  assert.ok(plainForPerson(out).caveats.includes('Moving an idea onto a project turns it into a task, dated the day it is moved and credited to whoever had the idea, and takes the idea off this list, so none of the ideas listed here has become a task yet.'));
  const tasks = plainForPerson(run(ctx, 'project_tasks', { project_id: ids.project, state: 'all' }));
  assert.deepEqual(tasks.table.rows.map((r) => [r[0], r[3]]), [['R29 Shadowing schedule for week one', 'Ben Diaz'], ['R29 Confirm shadowing pairs', 'Ben Diaz'], ['R29 Create accounts for new coaches', 'You']]);
});

test('r29q13: the method note says members’ notes are read; a group that has not met shows no empty summary row', () => {
  const d = plainForPerson(run(ctx, 'groups_overview', { group_id: ids.spring }));
  assert.deepEqual(d.table.rows, []);
  assert.equal(d.method.data, 'The group page and each session page as a Director sees them: members, sessions, who was let in to each and which members were not there, and the wrap-up ratings (0 to 10). The note each person wrote with their application (people still waiting, and members who applied and were let in) is read as their own words, with the day they applied; a member who wrote none is shown as applying without a note. Declined applications are counted and named, as the group page lists them; their notes are not shown here.');
  const all = plainForPerson(run(ctx, 'groups_overview', {}));
  assert.match(all.method.data, /Members’ own application notes and declined applications are not listed here; each group’s own look-up gives them\.$/);
  // A group that has met keeps its summary row.
  assert.equal(plainForPerson(run(ctx, 'groups_overview', { group_id: f.group })).table.rows.at(-1)![0], 'All sessions');
});

test('r29q14: the credits-off survey line names the unanswered survey, and only for someone who has one', () => {
  const owen = m(run(ctx, 'dream_credits', { dreamer_id: ids.owen }));
  const p = owen.people[0];
  assert.equal(p.surveysAndCredits, 'R29 Owen has not answered R29 start, but credits were never on for them, so it has cost them no Dream Credits. When surveys are part of the question, say so plainly, naming the survey.');
  assert.deepEqual(p.surveysNotAnswered, [{ title: 'R29 start', countsForDreamCredits: false }]);
  assert.deepEqual(owen.across.unansweredSurveysThatCostNoCredits.list, [{ name: 'R29 Owen', survey: 'R29 start', why: 'this survey does not count for Dream Credits' }]);
  // Yara answered everything she was sent: no such line.
  const yara = m(run(ctx, 'dream_credits', { dreamer_id: f.d[1] }));
  assert.equal(yara.people[0].surveysAndCredits, undefined);
  assert.equal(yara.across.unansweredSurveysThatCostNoCredits, undefined);
});

test('r29q15: someone who left before an open survey was sent is given with the day they left, never as able to answer', () => {
  const out = run(ctx, 'survey_response_rates', { survey_id: ids.checkIn });
  const rate = m(out).rates[0];
  // Sent 13 Nov; R29 Gone left on 12 Nov, the day before.
  assert.deepEqual(rate.notAnsweredYet, [{ name: 'R29 Gone', org: 'in no org', status: 'dropped', leftTheProgrammeOn: '2026-11-12', leftBeforeSurveyWasSent: true, leftTheProgramme: 'left the programme on 12 Nov 2026, the day before it was sent' }]);
  const d = plainForPerson(out);
  assert.ok(d.caveats.includes('Not active now: R29 Gone (dropped, left the programme on 12 Nov 2026, the day before it was sent).'), d.caveats.join(' | '));
  assert.ok(d.caveats.includes('This survey is still open, but only people still in the programme are expected to answer it.'));
  assert.match(SYSTEM_PROMPT, /for someone in notAnsweredYet who left \(leftTheProgramme\), give the day they left and whether that was before the survey was sent, and never say they "can still answer"/);
});

test('r29q18: latest averages to 2 decimals when one decimal hides a difference; gaps to the lowest row', () => {
  const out = run(ctx, 'compare_cohorts', { measure: 'relationships', by: 'org', mode: 'latest' });
  const o = m(out);
  const row = (name: string) => o.rows.find((r: any) => r.name === name);
  // Oak: (9 + 7 + 6 + 7) / 4 = 7.25; without R29 O4 (paused): 22 / 3 = 7.33. Both 7.3 at one decimal.
  assert.deepEqual([row('R29 Oak').mean, row('R29 Oak').meanTo2Decimals, row('R29 Oak').withoutThoseNotActiveNow.mean, row('R29 Oak').withoutThoseNotActiveNow.people], [7.25, 7.25, 7.33, 3]);
  assert.equal(row('R29 Home').mean, 6);
  assert.match(o.precision, /^Every average is given to 2 decimals, because one decimal would make different figures look the same \(R29 Oak: 7\.25 with everyone counted, 7\.33 without R29 O4\)/);
  // Lowest: R29 Home 6.00. Oak 7.25 - 6 = 1.25 (7.33 - 6 = 1.33 without R29 O4); Northside (Zed's 8) 2.
  assert.equal(o.gapsToTheLowestRow.lowest, 'R29 Home');
  const gap = (n: string) => o.gapsToTheLowestRow.gaps.find((g: any) => g.row === n);
  assert.deepEqual(gap('R29 Oak'), { row: 'R29 Oak', gap: 1.25, gapWithoutThoseNotActiveNow: 1.33 });
  assert.deepEqual(gap('Northside Fixture'), { row: 'Northside Fixture', gap: 2 });
  const d = plainForPerson(out);
  const cell = (n: string) => d.table.rows.find((r) => r[0] === n)![2];
  assert.deepEqual([cell('R29 Oak'), cell('R29 Home'), cell('Northside Fixture')], ['7.25', '6.00', '8.00']);
  assert.ok(d.caveats.includes('Averages are given to 2 decimals, because one decimal would make different figures look the same: R29 Oak: 7.25 with everyone counted, 7.33 without R29 O4.'), d.caveats.join(' | '));
  // With R29 O4 left out by a filter: 7.33 here, 7.25 with everyone in, so 2 decimals too.
  const active = m(run(ctx, 'compare_cohorts', { measure: 'relationships', by: 'org', mode: 'latest', active_only: true }));
  assert.equal(active.rows.find((r: any) => r.name === 'R29 Oak').mean, 7.33);
  assert.match(active.precision, /R29 Oak: 7\.33 here, 7\.25 with everyone in/);
  assert.match(SYSTEM_PROMPT, /never call any other gap between rows "small" or "large" yourself: for "how far behind" or "is X behind", quote gapsToTheLowestRow/);
});

test('r29q19 and r29q20: where each unread source can be read; the "not a trend" sentence sits with the falls it names', () => {
  const s = m(run(ctx, 'shared_writing', { cohort: {}, from: '2026-11-09', to: '2026-12-07' }));
  assert.deepEqual(s.notCoveredReadWith, { 'survey free-text answers': 'survey_written_answers', 'group session poll answers': 'group_session_feedback', 'wrap-up rating comments at group sessions': 'group_session_feedback', 'group application notes': 'groups_overview (or person_overview for one person)', 'coaches’ one-on-one notes': 'none: not the dreamers’ own words' });
  assert.match(s.everythingTheyShared, /read every source in notCovered that has a look-up in notCoveredReadWith, within the same dates/);
  assert.match(SYSTEM_PROMPT, /When the question asks about "everything" people have shared \(or "anywhere", "all of it"\), read those places too, not only name them/);
  assert.match(SYSTEM_PROMPT, /never "each of these" after a list that mixes rises and falls/);
});

test('r29q22: intention items the dreamer added themselves are told apart from those set in a one-on-one, and shown', () => {
  const out = run(ctx, 'person_shared_notes', { dreamer_id: ids.sam, since_last_one_on_one: true });
  const o = m(out);
  const act = (t: string) => o.actions.find((x: any) => x.title === t);
  assert.deepEqual(act('R29 Walk after lunch'), { title: 'R29 Walk after lunch', status: 'active', mark: '+ active', addedOn: '2026-11-04', addedBy: 'Ana Cruz', setInTheLastOneOnOne: true, namedInOneOnOne: 1, completedOn: null, updates: [] });
  assert.deepEqual(act('R29 Ten quiet minutes'), { title: 'R29 Ten quiet minutes', status: 'active', mark: '+ active', addedOn: '2026-11-28', addedBy: 'the dreamer', addedByThemselves: true, completedOn: null, updates: [] });
  assert.match(o.everyEntryCounts, /also give each intention item they added themselves in the period \(intention items with addedByThemselves, with addedOn\)/);
  const d = plainForPerson(out);
  assert.deepEqual(d.table.rows.filter((r) => r[0] === 'Intention item they added'), [['Intention item they added', '28 Nov 2026', 'R29 Ten quiet minutes']]);
  const ov = m(run(ctx, 'person_overview', { dreamer_id: ids.sam }));
  assert.deepEqual(ov.ownActivityInTheApp.lastActionTheyAdded, { title: 'R29 Ten quiet minutes', on: '2026-11-28' });
});
