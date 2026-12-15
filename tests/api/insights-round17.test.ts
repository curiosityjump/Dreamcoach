/**
 * "Ask the data", evaluation round 17. Every expected figure below is worked out by hand from tests/api/insights-fixture.ts
 * plus the additions in `before`. The clock is fixed at Friday 4 Dec 2026 12:00 UTC (the Director's own day, offset 0).
 *  - person_overview: group membership is current; the mean rating given; no other group applications; no guess at why
 *    someone thinks a coach changed (r17q03);
 *  - kpi_values since_review_id: split at the moment a review was completed, not its day (r17q08);
 *  - project_tasks: every other open task outside a dated window, counted by kind (r17q10);
 *  - compare_surveys matched: each person's own change by name and the biggest rise with ties (r17q15);
 *  - measure_change: no zero-day "start to finish" for a group with one session; start values' dates (r17q17);
 *  - person_dream_history / person_shared_notes: actions linked to a dream; "you" for the Director asking (r17q20);
 *  - dream prediction questions in a neutral order; catalog dates support their day numbers (r17q23).
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, type DB } from '../../server/db.ts';
import { resetAndSeed } from '../../server/seed.ts';
import * as a from '../../server/insights/analytics.ts';
import { runTool } from '../../server/insights/tools.ts';
import { SYSTEM_PROMPT, catalogDates, catalogFigures, unsupportedNumbers } from '../../server/insights/ask.ts';
import { displayForPerson, errorForPerson, FOR_THE_AI } from '../../server/insights/forPerson.ts';
import { buildFixture, viewerFor, PRIVATE_TEXT, type Fixture } from './insights-fixture.ts';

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
 * Added to the base fixture (Ana Cruz coaches Zed, Yara, Xan; Ben Diaz coaches Wilhelmina, Vee; the Fixture cohort has
 * Zed, Yara, Xan and Wilhelmina as members and met 1 Mar (Zed 6, Yara 8), 1 Apr and 1 May (Zed 9, Yara 7, Xan 8); Vee
 * applied to it; Ana's KPI "Fixture sessions held" (monthly, target 6, up) has 3 on 1 Mar, 5 on 1 Apr, 7 on 1 May).
 *  - A KPI review of Ben, completed 11 Nov 16:00 UTC, which does not cover Ana's KPI. Ana's KPI also gets 4 on 4 Nov,
 *    6 on 11 Nov 21:00 (after the review ended, the same day) and 8 on 18 Nov.
 *  - "R17 project": open tasks: 8 Dec target (Ana, inside the next 7 days); 1 Dec target (Ana, passed); 2 Dec deadline
 *    (Ben, missed); no date (Ana); 20 Dec target (Ben, after the window); a done task with a 9 Dec target.
 *  - "R17 one-session circle": Zed a member, one session on 18 Nov 18:00 to 19:00 UTC, ended.
 *  - Zed's shared actions on "Open a bakery": "R17 bakery done" completed 10 Mar, "R17 bakery open" set 1 Nov; a private
 *    one on it ("PRIVATE-ACTION-SECRET r17") never read. Progress on "Open a bakery" of 70 on 1 Jun recorded by the
 *    Director (Dana) in a one-on-one.
 */
before(() => {
  db = openDatabase(':memory:');
  resetAndSeed(db);
  f = buildFixture(db);
  ctx = { db, viewer: viewerFor(db, f.director), now: NOW };
  const [ana, ben, dana] = [f.coach1, f.coach2, f.director];
  let rid = 971_000_000;
  // KPI review of Ben, completed 11 Nov at 16:00 UTC; Ana's KPI values around it.
  ids.review = Number(db.prepare(`INSERT INTO kpi_reviews (subject_user_id, director_user_id, status, notes, private_notes, commitments, started_at, completed_at) VALUES (?, ?, 'completed', '', 'R17-PRIVATE-REVIEW-NOTE', '[]', ?, ?)`)
    .run(ben, dana, at('2026-11-11', '15:00:00'), at('2026-11-11', '16:00:00')).lastInsertRowid);
  const entry = (v: number, iso: string) => db.prepare(`INSERT INTO kpi_entries (kpi_id, value, note, occurred_at, source, created_by, created_at) VALUES (?, ?, '', ?, 'self', ?, ?)`).run(f.kpi, v, iso, ana, iso);
  entry(4, at('2026-11-04')); entry(6, at('2026-11-11', '21:00:00')); entry(8, at('2026-11-18'));

  // A project with one open task inside the next 7 days and four outside them, of four kinds.
  const project = Number(db.prepare(`INSERT INTO projects (name, description, color, is_demo, created_by, created_at) VALUES ('R17 project', '', 'teal', 0, ?, ?)`).run(dana, at('2026-11-01')).lastInsertRowid);
  ids.project = project;
  const todo = Number(db.prepare(`INSERT INTO project_columns (project_id, name, position, is_done) VALUES (?, 'To do', 0, 0)`).run(project).lastInsertRowid);
  const done = Number(db.prepare(`INSERT INTO project_columns (project_id, name, position, is_done) VALUES (?, 'Done', 1, 1)`).run(project).lastInsertRowid);
  const task = (col: number, title: string, who: number | null, due: string | null, kind: string) => db.prepare(`INSERT INTO tasks (project_id, column_id, title, assignee_id, due_on, due_kind, priority, labels, checklist, position, created_by, created_at, updated_at, completed_at) VALUES (?, ?, ?, ?, ?, ?, 'normal', '[]', '[]', 0, ?, ?, ?, ?)`)
    .run(project, col, title, who, due, kind, dana, at('2026-11-01'), at('2026-11-01'), col === done ? at('2026-11-20') : null);
  task(todo, 'R17 inside', ana, '2026-12-08', 'target');
  task(todo, 'R17 passed target', ana, '2026-12-01', 'target');
  task(todo, 'R17 missed deadline', ben, '2026-12-02', 'deadline');
  task(todo, 'R17 undated', ana, null, 'target');
  task(todo, 'R17 later', ben, '2026-12-20', 'target');
  task(done, 'R17 done inside', ana, '2026-12-09', 'target');

  // A group with one recorded session, on one day.
  ids.circle = Number(db.prepare(`INSERT INTO groups (name, kind, description, facilitator_user_id, accepting, flow, is_demo, created_at) VALUES ('R17 one-session circle', 'circle', '', ?, 0, '[]', 0, ?)`).run(ana, at('2026-11-01')).lastInsertRowid);
  db.prepare(`INSERT INTO group_members (group_id, user_id, status, note, applied_at, decided_at) VALUES (?, ?, 'member', '', ?, ?)`).run(ids.circle, f.users[0], at('2026-11-02'), at('2026-11-02'));
  db.prepare(`INSERT INTO group_sessions (group_id, title, status, flow, current_step, started_by, started_at, ended_at) VALUES (?, 'Circle 1', 'ended', '[]', 0, ?, ?, ?)`).run(ids.circle, ana, at('2026-11-18', '18:00:00'), at('2026-11-18', '19:00:00'));

  // Zed's actions on "Open a bakery", and a value on it recorded by the Director.
  const bakery = (db.prepare(`SELECT id FROM dreams WHERE dreamer_id = ? AND title = 'Open a bakery'`).get(f.d[0]) as { id: number }).id;
  ids.bakery = bakery;
  const action = (title: string, status: string, created: string, completed: string | null, priv: number) => db.prepare(`INSERT INTO actions (id, dreamer_id, title, details, status, dream_id, is_private, created_by, created_at, completed_at, updated_at) VALUES (?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?)`)
    .run(++rid, f.d[0], title, status, bakery, priv, f.users[0], at(created), completed ? at(completed) : null, at(created));
  action('R17 bakery done', 'completed', '2026-03-01', '2026-03-10', 0);
  action('R17 bakery open', 'active', '2026-11-01', null, 0);
  action('PRIVATE-ACTION-SECRET r17', 'active', '2026-11-02', null, 1);
  db.prepare(`INSERT INTO dream_progress (id, dreamer_id, dream_id, value, occurred_at, source, recorded_by, is_private, created_at, updated_at) VALUES (?, ?, ?, 70, ?, 'session', ?, 0, ?, ?)`)
    .run(++rid, f.d[0], bakery, at('2026-06-01'), dana, at('2026-06-01'), at('2026-06-01'));
});
after(() => db.close());

test('r17q03: a group membership is current, with the mean rating given; no guess at why a coach is thought to have changed', () => {
  const zed = m(run(ctx, 'person_overview', { dreamer_id: f.d[0] }));
  const fx = zed.groups.find((g: any) => g.group === 'Dream Accelerator: Fixture cohort');
  assert.match(fx.membership, /^member now/);
  // Zed rated Kick-off 6 and Finish line 9: (6 + 9) / 2 = 7.5, over 2 rated sessions of the 2 attended.
  assert.deepEqual(fx.meanRatingGiven, { mean: 7.5, sessionsRated: 2, ofSessionsAttended: 2 });
  assert.equal(zed.groupApplications, undefined);
  assert.match(zed.noGroupApplications, /not applied to any group/);
  assert.match(zed.words, /say they are a member of that group \(which has finished\), never that they were/);
  const xan = m(run(ctx, 'person_overview', { dreamer_id: f.d[2] }));
  assert.deepEqual(xan.groups.find((g: any) => g.group === 'Dream Accelerator: Fixture cohort').meanRatingGiven, { mean: 8, sessionsRated: 1, ofSessionsAttended: 1 });
  // Vee applied: her applications are listed, and there is no "none".
  const vee = m(run(ctx, 'person_overview', { dreamer_id: f.d[4] }));
  assert.equal(vee.noGroupApplications, undefined);
  assert.equal(vee.groupApplications.length, 1);
  const out = run(ctx, 'person_overview', { dreamer_id: f.d[0] });
  const row = (out.display!.table!.rows as string[][]).find((r) => r[0] === 'Group: Dream Accelerator: Fixture cohort')!;
  assert.match(row[1]!, /ratings given: Kick-off 6, Finish line 9 \(mean 7\.5 over 2 rated sessions\)/);
  plainForPerson(out);
  // The prompt no longer asks for a hedged guess at where the belief came from.
  assert.doesNotMatch(SYSTEM_PROMPT, /may be where the assumption came from/);
  assert.match(SYSTEM_PROMPT, /Do not guess why anyone thinks the coach changed/);
});

test('r17q08: kpi_values since a review splits at the moment the review was completed, not its day', () => {
  const out = run(ctx, 'kpi_values', { kpi_id: f.kpi, since_review_id: ids.review });
  const s = m(out).sinceTheReview;
  assert.equal(s.reviewOf, 'Ben Diaz');
  assert.equal(s.completedOn, '2026-11-11');
  // 4 on 4 Nov is the last value before 16:00 on 11 Nov; 6 at 21:00 that day is after it.
  assert.deepEqual(s.lastValueBeforeTheReview, { on: '2026-11-04', value: 4, onTarget: false, loggedBy: 'the owner' });
  assert.deepEqual(s.valuesAfterTheReview, [
    { on: '2026-11-11', value: 6, onTarget: true, loggedLaterOnTheReviewDay: true, loggedBy: 'the owner' },
    { on: '2026-11-18', value: 8, onTarget: true, loggedBy: 'the owner' },
  ]);
  // 4 → 8 (higher is better): +4, better.
  assert.deepEqual(s.latestComparedWithTheValueBefore, { from: 4, to: 8, change: 4, movement: 'better' });
  const d = plainForPerson(out);
  assert.ok(d.caveats.includes('Since the KPI review of Ben Diaz (completed 11 Nov 2026): going into it: 4 sessions (4 Nov 2026); after it: 6 sessions (11 Nov 2026, logged after the review ended that day), 8 sessions (18 Nov 2026).'), d.caveats.join(' | '));
  // Without it, nothing changes; a review that does not exist is an error a person can read.
  assert.equal(m(run(ctx, 'kpi_values', { kpi_id: f.kpi })).sinceTheReview, undefined);
  const bad = runTool(ctx, 'kpi_values', { kpi_id: f.kpi, since_review_id: 987654 });
  assert.equal(bad.ok, false);
  assert.equal(errorForPerson((bad.forModel as { error: string }).error), 'That KPI review could not be found. It may have been removed.');
  // The private notes of the review are never read.
  assert.doesNotMatch(JSON.stringify(out), /R17-PRIVATE-REVIEW-NOTE/);
  assert.match(SYSTEM_PROMPT, /call kpi_values with since_review_id/);
});

test('r17q10: project_tasks counts every other open task outside a dated window, by kind', () => {
  const out = run(ctx, 'project_tasks', { project_id: ids.project, within_days: 7 });
  const o = m(out);
  // Inside 4 Dec to 10 Dec: only "R17 inside" (the done one is not open).
  assert.deepEqual(o.tasks.map((t: any) => t.title), ['R17 inside']);
  const { words, ...counts } = o.openOutsideTheseDates;
  assert.deepEqual(counts, { total: 4, missedDeadline: 1, passedTarget: 1, noDate: 1, datedLater: 1, datedEarlierStillAhead: 0 });
  assert.match(words, /only some of them/);
  const d = plainForPerson(out);
  assert.ok(d.caveats.includes('Outside these dates, 4 other open tasks at the same filters: 1 with a missed deadline, 1 with a passed target (not overdue), 1 with no date, 1 dated after 10 Dec 2026.'), d.caveats.join(' | '));
  // One person's tasks: Ben has the missed deadline and the later one outside the window, nothing inside.
  const ben = m(run(ctx, 'project_tasks', { project_id: ids.project, within_days: 7, assignee_id: f.coach2 }));
  assert.equal(ben.tasksFound, 0);
  assert.equal(ben.openOutsideTheseDates.total, 2);
  assert.equal(ben.openOutsideTheseDates.missedDeadline, 1);
  assert.equal(ben.openOutsideTheseDates.datedLater, 1);
  // No dated window: nothing is outside it.
  assert.equal(m(run(ctx, 'project_tasks', { project_id: ids.project })).openOutsideTheseDates, undefined);
  assert.match(SYSTEM_PROMPT, /give a count of what is outside only from openOutsideTheseDates/);
});

test('r17q15: compare_surveys matched gives each person\'s own change by name and who rose most, ties included', () => {
  const out = run(ctx, 'compare_surveys', { survey_ids: [f.surveyA, f.surveyB], matched: true });
  const q = m(out).questions.find((x: any) => /hopeful/.test(x.prompt));
  // Answered both: Zed 3 → 6 (+3), Yara 5 → 5 (0). Xan and Wilhelmina answered one each.
  assert.deepEqual(q.eachPersonsOwnChange, {
    people: 2, wentUp: 1, stayedTheSame: 1, wentDown: 0, medianChange: 1.5,
    byPerson: [{ name: 'Yara Betancourt', first: 5, last: 5, change: 0 }, { name: 'Zed Alphason', first: 3, last: 6, change: 3 }],
    biggestRise: { change: 3, people: ['Zed Alphason'] }, peopleWhoWentDown: [],
  });
  const d = plainForPerson(out);
  assert.ok(d.method.notes.includes('Each person’s own change on “How hopeful do you feel about your dreams?” (first answer to last): Yara Betancourt 0, Zed Alphason +3.'), d.method.notes.join(' | '));
  // Not matched: no names.
  const loose = m(run(ctx, 'compare_surveys', { survey_ids: [f.surveyA, f.surveyB], matched: false }));
  assert.equal(loose.questions[0].eachPersonsOwnChange, undefined);
  assert.match(SYSTEM_PROMPT, /For "who moved most", quote biggestRise for each question, ties included/);
  assert.match(SYSTEM_PROMPT, /give the day it was sent \(sentOn\)/);
});

test('r17q17: no zero-day "start to finish" for a one-session group; start values are dated as a range', () => {
  const r = runTool(ctx, 'measure_change', { measure: 'care_average', cohort: { group_id: ids.circle }, period: { kind: 'group_start_to_finish' } });
  assert.equal(r.ok, false);
  const err = (r.forModel as { error: string }).error;
  assert.match(err, /^R17 one-session circle has only one session recorded \(18 Nov 2026\), so its start and finish are the same day/);
  assert.match(err, /use compare_cohorts by group \(first to latest\)/);
  const forPerson = errorForPerson(err);
  assert.match(forPerson, /“Compare orgs, groups or coaches” can still compare members’ own values from first to latest\.$/);
  assert.doesNotMatch(forPerson, FOR_THE_AI);
  // The Fixture cohort (1 Mar to 1 May), Satisfaction: Zed 4 (20 Feb) → 7 (28 Apr), Yara 5 (25 Feb) → 5 (20 Apr),
  // Xan 6 (10 Mar, his first, after the start) → 4 (30 Apr); Wilhelmina has only 8 on 1 Feb, so she is left out.
  const o = m(run(ctx, 'measure_change', { measure: 'satisfaction', cohort: { group_id: f.group }, period: { kind: 'group_start_to_finish' } }));
  assert.equal(o.peopleWithBothValues, 3);
  assert.deepEqual(o.startValuesDated, { from: '2026-02-20', to: '2026-03-10' });
  assert.deepEqual(o.endValuesDated, { from: '2026-04-20', to: '2026-04-30' });
  const early = o.startValuesBeforeTheGroupsFirstSession;
  assert.equal(early.firstSession, '2026-03-01');
  assert.deepEqual(early.people.map((p: any) => `${p.name} ${p.startOn}`).sort(), ['Yara Betancourt 2026-02-25', 'Zed Alphason 2026-02-20']);
  // Between two dates, or first to last: no group, so no such field.
  assert.equal(m(run(ctx, 'measure_change', { measure: 'satisfaction', cohort: { group_id: f.group }, period: { kind: 'first_to_last' } })).startValuesBeforeTheGroupsFirstSession, undefined);
  assert.match(SYSTEM_PROMPT, /is compare_cohorts by group \(first to latest\) in one look-up, never measure_change for each group/);
  assert.match(SYSTEM_PROMPT, /never widen it into a claim about the person's values in general/);
});

test('r17q20: a dream\'s linked intention items, and "you" for values recorded by the Director asking', () => {
  const out = run(ctx, 'person_dream_history', { dreamer_id: f.d[0], dream_id: ids.bakery });
  const d = m(out).dreams[0];
  assert.deepEqual(d.actions, {
    linked: 2, openNow: 1, completed: 1, archived: 0,
    open: [{ title: { text: 'R17 bakery open' }, setOn: '2026-11-01' }],
    completedList: [{ title: { text: 'R17 bakery done' }, completedOn: '2026-03-10' }],
  });
  // Bakery: 20 (1 Mar, self), 60 (1 May, self), 70 (1 Jun, recorded by Dana in a one-on-one).
  assert.deepEqual(d.history.map((v: any) => [v.on, v.value, v.recordedByTheDirectorAsking ?? false]), [['2026-03-01', 20, false], ['2026-05-01', 60, false], ['2026-06-01', 70, true]]);
  const shown = plainForPerson(out);
  assert.ok(shown.method.notes.includes('Shared intention items linked to “Open a bakery”: 1 completed (“R17 bakery done” 10 Mar 2026), 1 open now (“R17 bakery open”).'), shown.method.notes.join(' | '));
  const notes = m(run(ctx, 'person_shared_notes', { dreamer_id: f.d[0] }));
  const byTitle = new Map(notes.actions.map((x: any) => [x.title, x]));
  assert.equal((byTitle.get('R17 bakery done') as any).linkedToDream, 'Open a bakery');
  assert.equal((byTitle.get('SHARED-ACTION') as any).linkedToDream, undefined);
  for (const s of [JSON.stringify(out), JSON.stringify(notes)]) for (const p of PRIVATE_TEXT) assert.ok(!s.includes(p), p);
  assert.match(SYSTEM_PROMPT, /they are linked to that dream in the data, so say so plainly rather than matching titles/);
});

test('r17q23: dream prediction questions in a neutral order; catalog dates support their own day numbers', () => {
  assert.match(SYSTEM_PROMPT, /never sorted or grouped by progress, never highest first, never as the likeliest/);
  const cat = { programmes: [{ id: 9, endsOn: '2027-01-31', daysUntilEnd: 58 }] };
  assert.deepEqual(catalogDates(cat), ['2027-01-31']);
  const figures = catalogFigures(cat);
  assert.deepEqual(figures, [58]);
  // The catalog's end date written out, in either order, is not flagged; the day count is a catalog figure.
  assert.deepEqual(unsupportedNumbers('The programme ends on 31 Jan 2027, 58 days from now.', 'Who will hit their dream?', [], figures, catalogDates(cat)), []);
  assert.deepEqual(unsupportedNumbers('It wraps up January 31st.', 'q', [], figures, catalogDates(cat)), []);
  // A date nobody gave, and a figure with nothing behind it, are still flagged; so is a bare 31.
  assert.deepEqual(unsupportedNumbers('Lena should finish by 30 Jan 2027.', 'q', [], figures, catalogDates(cat)), [30]);
  assert.deepEqual(unsupportedNumbers('About 31 of them will.', 'q', [], figures, catalogDates(cat)), [31]);
});
