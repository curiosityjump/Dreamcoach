/**
 * "Ask the data", evaluation round 20. Every expected figure below is worked out by hand from tests/api/insights-fixture.ts
 * plus the additions in `before`. The clock is fixed at Friday 4 Dec 2026 12:00 UTC (the Director's own day, offset 0).
 *  - coach_activity: a period and a not-seen count that are the same window name one first day (r20q03);
 *  - the KPI count check: "4 have no value yet for this week" is a count for the current period, not a status (r20q04);
 *  - kpi_values "Days to first session": a value logged before the first one-on-one never covers it, and one person's
 *    figure is not said to cast doubt on a figure logged for the month (r20q05);
 *  - project_tasks: each task's comment count, never what comments or descriptions say (r20q11);
 *  - list_session_plans: a session in progress names the group's applicants and its start day (r20q13);
 *  - survey_response_rates: lowest and highest org on each basis, ties kept, closed surveys first (r20q14);
 *  - compare_cohorts by group: the change split at the group's first session; each person's join-basis change, and
 *    the answer check that sends back a join question answered without the join-basis start and end (r20q17);
 *  - the prompt carries the round 20 rules (r20q03, r20q13, r20q17, r20q24).
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, type DB } from '../../server/db.ts';
import { resetAndSeed } from '../../server/seed.ts';
import * as a from '../../server/insights/analytics.ts';
import * as groupPlans from '../../server/groupPlans.ts';
import * as groups from '../../server/groups.ts';
import { runTool } from '../../server/insights/tools.ts';
import { SYSTEM_PROMPT, askData, kpiCountCheck, joinBasisCheck, JOIN_WORDING } from '../../server/insights/ask.ts';
import { scriptedModel, toolTurn, callTool, textTurn } from '../../server/insights/fakeModel.ts';
import { displayForPerson, FOR_THE_AI } from '../../server/insights/forPerson.ts';
import { buildFixture, viewerFor, type Fixture } from './insights-fixture.ts';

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
/** The first value under `key` anywhere in a result. */
const find = (v: any, key: string): any => {
  if (!v || typeof v !== 'object') return undefined;
  if (key in v) return v[key];
  for (const x of Object.values(v)) { const r = find(x, key); if (r !== undefined) return r; }
  return undefined;
};

/**
 * Added to the base fixture (Ana Cruz coaches Zed, Yara, Xan; Ben Diaz coaches Wilhelmina and Vee, joined 5 Jan):
 *  - "R20 Newcomer" on Ben's caseload, joined 3 Oct, first one-on-one with Ben on 15 Oct (12 days). Ben's KPI "Days to
 *    first session" (monthly, lower is better, target 7): 12 on 1 Sep, 10 on 2 Oct, 9 on 1 Nov, 8 on 29 Nov.
 *  - "R20 project": "R20 book the room" (a description and one comment by Ana on 30 Nov 2026, neither of them read)
 *    and "R20 no comments".
 *  - "R20 circle" with Zed a member and Vee an applicant (applied 30 Nov, note never read); a session from Dana's plan
 *    "R20 plan", live since 3 Dec 15:24 (20 hours by now).
 *  - Org "R20 Third" with one dreamer, "R20 Thirdson" (joined 5 Jan), sent "Fixture: after" (closed) and not answering.
 *    A survey "R20 open", still open, sent 20 Nov to all seven dreamers (R20 Newcomer in no org): Zed and R20 Thirdson
 *    have not answered; everyone else has.
 *  - The Fixture cohort's dreamer members (Zed, Yara, Xan, Wilhelmina) marked as let in on 1 Apr.
 */
before(() => {
  db = openDatabase(':memory:');
  resetAndSeed(db);
  f = buildFixture(db);
  ctx = { db, viewer: viewerFor(db, f.director), now: NOW };
  const [ana, ben, dana] = [f.coach1, f.coach2, f.director];
  const director = viewerFor(db, dana);
  const program = (db.prepare('SELECT program_id FROM dreamers LIMIT 1').get() as { program_id: number }).program_id;
  const newUser = (email: string, name: string) => Number(db.prepare(`INSERT INTO users (email, password_hash, name, role, created_at, views, is_demo) VALUES (?, 'x', ?, 'dreamer', ?, '["dreamer"]', 0)`).run(email, name, at('2026-01-05')).lastInsertRowid);

  // Ben's newcomer and his "Days to first session".
  const nu = newUser('r20.newcomer@fixture.test', 'R20 Newcomer');
  const nd = Number(db.prepare(`INSERT INTO dreamers (user_id, coach_user_id, program_id, status, joined_on, about) VALUES (?, ?, ?, 'active', '2026-10-03', '')`).run(nu, ben, program).lastInsertRowid);
  db.prepare(`INSERT INTO coaching_sessions (dreamer_id, coach_user_id, status, occurred_at, completed_at, notes, focus, created_at, updated_at) VALUES (?, ?, 'completed', ?, ?, '', '', ?, ?)`).run(nd, ben, at('2026-10-15'), at('2026-10-15', '16:00:00'), at('2026-10-15'), at('2026-10-15'));
  ids.days = Number(db.prepare(`INSERT INTO kpis (user_id, role, name, description, unit, direction, target, cadence, created_by, created_at, updated_at) VALUES (?, 'coach', 'Days to first session', '', 'days', 'down', 7, 'monthly', ?, ?, ?)`).run(ben, ben, at('2026-08-28'), at('2026-08-28')).lastInsertRowid);
  for (const [day, v] of [['2026-09-01', 12], ['2026-10-02', 10], ['2026-11-01', 9], ['2026-11-29', 8]] as const) {
    db.prepare(`INSERT INTO kpi_entries (kpi_id, value, note, occurred_at, source, created_by, created_at) VALUES (?, ?, '', ?, 'self', ?, ?)`).run(ids.days, v, at(day), ben, at(day));
  }

  // A project: one task with a description and a comment, one with neither.
  const project = Number(db.prepare(`INSERT INTO projects (name, description, color, is_demo, created_by, created_at) VALUES ('R20 project', '', 'teal', 0, ?, ?)`).run(dana, at('2026-11-01')).lastInsertRowid);
  ids.project = project;
  const todo = Number(db.prepare(`INSERT INTO project_columns (project_id, name, position, is_done) VALUES (?, 'In progress', 0, 0)`).run(project).lastInsertRowid);
  const task = (title: string, description: string, pos: number) => Number(db.prepare(`INSERT INTO tasks (project_id, column_id, title, description, assignee_id, due_on, due_kind, priority, labels, checklist, position, created_by, created_at, updated_at, completed_at) VALUES (?, ?, ?, ?, ?, '2026-12-05', 'deadline', 'high', '[]', '[{"text":"Pay the deposit","done":false}]', ?, ?, ?, ?, NULL)`)
    .run(project, todo, title, description, ana, pos, dana, at('2026-11-01'), at('2026-11-01')).lastInsertRowid);
  const room = task('R20 book the room', 'The venue keeps the date until the deposit is paid.', 0);
  task('R20 no comments', '', 1);
  db.prepare('INSERT INTO task_comments (task_id, author_id, body, created_at) VALUES (?, ?, ?, ?)').run(room, ana, 'Venue confirmed for the 14th. I will send the invitation draft tomorrow.', at('2026-11-30', '10:00:00'));

  // A circle with a member, an applicant, and a session in progress from Dana's plan.
  ids.circle = Number(db.prepare(`INSERT INTO groups (name, kind, description, facilitator_user_id, accepting, flow, is_demo, created_at) VALUES ('R20 circle', 'circle', '', ?, 1, '[]', 0, ?)`).run(dana, at('2026-11-01')).lastInsertRowid);
  db.prepare(`INSERT INTO group_members (group_id, user_id, status, note, applied_at, decided_at) VALUES (?, ?, 'member', '', ?, ?)`).run(ids.circle, f.users[0], at('2026-11-02'), at('2026-11-02'));
  db.prepare(`INSERT INTO group_members (group_id, user_id, status, note, applied_at) VALUES (?, ?, 'applied', 'R20-APPLICATION-NOTE', ?)`).run(ids.circle, f.users[4], at('2026-11-30'));
  const plan = groupPlans.createPlan(db, director, { name: 'R20 plan', starter: 'circle-classic' });
  const live = groups.startSession(db, director, ids.circle, { planId: plan.id, title: 'R20 live session' });
  db.prepare('UPDATE group_sessions SET started_at = ? WHERE id = ?').run(at('2026-12-03', '15:24:00'), live.id);

  // A third org and an open survey.
  const third = newUser('r20.thirdson@fixture.test', 'R20 Thirdson');
  db.prepare(`INSERT INTO dreamers (user_id, coach_user_id, program_id, status, joined_on, about) VALUES (?, ?, ?, 'active', '2026-01-05', '')`).run(third, ana, program);
  const org3 = Number(db.prepare('INSERT INTO orgs (name, is_demo, created_at) VALUES (?, 0, ?)').run('R20 Third', at('2026-01-01')).lastInsertRowid);
  db.prepare('INSERT INTO org_members (org_id, user_id, created_at) VALUES (?, ?, ?)').run(org3, third, at('2026-01-01'));
  db.prepare('INSERT INTO survey_recipients (survey_id, user_id, org_id, sent_at) VALUES (?, ?, ?, ?)').run(f.surveyB, third, org3, at('2026-05-10'));
  const open = Number(db.prepare(`INSERT INTO surveys (title, description, status, anonymous, is_demo, created_by, created_at, updated_at, sent_at, closed_at) VALUES ('R20 open', '', 'open', 0, 0, ?, ?, ?, ?, NULL)`).run(dana, at('2026-11-20'), at('2026-11-20'), at('2026-11-20')).lastInsertRowid);
  const recipients: [number, number, string | null][] = [[f.users[0]!, f.org1, null], [f.users[1]!, f.org1, at('2026-11-21')], [f.users[2]!, f.org1, at('2026-11-21')], [f.users[3]!, f.org1, at('2026-11-21')], [f.users[4]!, f.org2, at('2026-11-21')], [third, org3, null], [nu, null as unknown as number, at('2026-11-22')]];
  for (const [u, o, sub] of recipients) db.prepare('INSERT INTO survey_recipients (survey_id, user_id, org_id, sent_at, submitted_at) VALUES (?, ?, ?, ?, ?)').run(open, u, o, at('2026-11-20'), sub);

  // The Fixture cohort's dreamer members let in on 1 Apr.
  db.prepare(`UPDATE group_members SET decided_at = ? WHERE group_id = ? AND status = 'member'`).run(at('2026-04-01'), f.group);
});
after(() => db.close());

test('r20q03: coach_activity with a period and a matching not-seen count names one first day', () => {
  // "The last six weeks" on Fri 4 Dec: from Fri 23 Oct. 23 Oct to 4 Dec is 43 calendar days, both ends included; the
  // model asked for 42 (one off the period's span), so the line starts on 23 Oct, not 24 Oct.
  const out = run(ctx, 'coach_activity', { from: '2026-10-23', to: '2026-12-04', not_seen_days: 42 });
  const o = m(out);
  assert.equal(find(o, 'notSeenSince'), '2026-10-23');
  assert.equal(find(o, 'notSeenDays'), 43);
  assert.match(find(o, 'notSeenMeans'), /from 2026-10-23 to 2026-12-04: 43 calendar days, both ends included, starting on the period’s own first day; give this window once, as 23 Oct 2026 to 4 Dec 2026\./);
  // (Round 21) A window that starts on a given day is named by that day, not by its 43 calendar days.
  assert.match(out.display!.method.people, /“Active, no session since 23 Oct 2026”: .*from 23 Oct 2026 to 4 Dec 2026, with the day of their last one\./);
  assert.ok(out.display!.table.columns.includes('Active, no session since 23 Oct 2026'));
  // A not-seen count far from the period's span (30 against 43) is its own window: 5 Nov to 4 Dec.
  const other = m(run(ctx, 'coach_activity', { from: '2026-10-23', to: '2026-12-04', not_seen_days: 30 }));
  assert.equal(find(other, 'notSeenSince'), undefined);
  assert.equal(find(other, 'notSeenDays'), 30);
  assert.match(find(other, 'notSeenMeans'), /from 2026-11-05 to 2026-12-04: the last 30 calendar days, today included\./);
  // A period that does not end today never moves the line.
  const past = m(run(ctx, 'coach_activity', { from: '2026-10-01', to: '2026-10-31', not_seen_days: 31 }));
  assert.equal(find(past, 'notSeenSince'), undefined);
});

test('r20q04: "N have no value yet for this week or this month" is a count for the current period, not a KPI status', () => {
  // Seven off-target KPIs, none with status "No value yet" (every KPI has a latest value).
  const kpis = [1, 2, 3, 4, 5, 6, 7].map((i) => ({ kpiId: i, status: 'Off target', owner: i <= 3 ? 'A' : 'B', cadence: i === 1 ? 'weekly' : 'monthly' }));
  const result = { kpiCount: 7, summary: { onTarget: 0, offTarget: 7, noTarget: 0, noValueYet: 0 }, byPerson: [], kpis };
  const ok = kpiCountCheck('Only 3 of these are from the current period. The other 4 have no value yet for this week or this month, so their latest values are older.', [result])!;
  assert.deepEqual(ok.mismatches, []);
  assert.deepEqual(kpiCountCheck('Two have no value yet this month.', [result])!.mismatches, []);
  assert.deepEqual(kpiCountCheck('4 have no value yet in the current quarter.', [result])!.mismatches, []);
  // A bare "4 have no value yet" is still a claim about KPIs with no value at all: 0 here, so it is flagged.
  assert.deepEqual(kpiCountCheck('4 have no value yet.', [result])!.mismatches, ['“4 have no value yet”']);
  assert.match(SYSTEM_PROMPT, /when you give the value before the latest \("up from 70%"\) for one KPI in a list, give it for every KPI in that list/);
});

test('r20q05: a value logged before the first one-on-one never covers it; one person’s figure is not a check on a monthly figure', () => {
  const out = run(ctx, 'kpi_values', { kpi_id: ids.days, from: '2026-09-01', sets_beside_the_app: true });
  const o = m(out).firstOneOnOnesInTheApp;
  // R20 Newcomer: joined 3 Oct, first one-on-one 15 Oct = 12 days, the only first one-on-one in October. Values that may
  // cover October: 10 on 2 Oct is logged before both the joining and the one-on-one, so it cannot; 9 on 1 Nov (first days
  // of November) can; 8 on 29 Nov counts toward November.
  // (Round 21) The 10 logged on 2 Oct, which a reader would take for October's figure, is named as logged before they joined.
  assert.deepEqual(o.setBesideTheLoggedValues, [{ name: 'R20 Newcomer', joinedOn: '2026-10-03', period: 'Oct 2026', daysToFirstOneOnOne: 12, loggedValuesThatMayCoverIt: [{ on: '2026-11-01', value: 9 }], loggedBeforeItSoCannotIncludeIt: [{ on: '2026-10-02', value: 10, why: 'logged before R20 Newcomer joined on 2026-10-03' }], agrees: false }]);
  for (const c of o.setBesideTheLoggedValues) for (const v of c.loggedValuesThatMayCoverIt) assert.ok(v.on >= '2026-10-15', `${v.on} is before the first one-on-one`);
  const d = plainForPerson(out);
  assert.ok(d.caveats.includes('R20 Newcomer’s first one-on-one, 12 days after joining, is the only one in the app in Oct 2026, a different figure from the value logged after it that may cover that month (9 days on 1 Nov 2026); one person’s figure can neither confirm nor rule out a figure logged for the month, and what a logged value counts is not recorded.'), d.caveats.join(' | '));
  assert.ok(d.caveats.includes('The 10 days logged on 2 Oct 2026 was logged before R20 Newcomer joined on 3 Oct 2026, so it cannot include R20 Newcomer.'), d.caveats.join(' | '));
  assert.ok(!d.caveats.some((c: string) => /does not confirm/.test(c)));
  assert.match(o.words, /never say the logged value is wrong, off or unconfirmed because of it/);
  assert.doesNotMatch(SYSTEM_PROMPT, /so it does not confirm the 10 or 9 logged/);
  assert.match(SYSTEM_PROMPT, /never beside a value logged before it or before the dreamer joined/);
});

test('r20q11: project_tasks gives each task’s comment count, and the comment and description as the writers’ own words (DECISIONS #172)', () => {
  const out = run(ctx, 'project_tasks', { project_id: ids.project, state: 'all' });
  const o = m(out);
  const room = o.tasks.find((t: any) => t.title === 'R20 book the room');
  const none = o.tasks.find((t: any) => t.title === 'R20 no comments');
  assert.equal(room.comments, 1);
  assert.equal(none.comments, 0);
  // The comment comes with who wrote it and the day (30 Nov 10:00 UTC, offset 0); the description has no author or date.
  assert.deepEqual(room.commentsOnTheTaskPage, [{ writtenBy: 'Ana Cruz', on: '2026-11-30', comment: { text: 'Venue confirmed for the 14th. I will send the invitation draft tomorrow.' } }]);
  assert.deepEqual(room.description, { text: 'The venue keeps the date until the deposit is paid.' });
  assert.equal(none.commentsOnTheTaskPage, undefined);
  assert.equal(none.description, undefined);
  // A comment is never a fact about the world, and 0 comments is said as such.
  assert.match(o.taskWordsMean, /never say or imply there are none when comments is above 0/);
  assert.match(o.taskWordsMean, /“Maya wrote on 30 Nov that the venue is confirmed for the 14th”\), never as a fact about the world/);
  const d = plainForPerson(out);
  assert.ok(d.caveats.includes('Comments on the task pages: “R20 book the room”, 1 comment. Ask the data reads the latest 5 on each task as each writer’s own words, with who wrote them and when.'), d.caveats.join(' | '));
  assert.match(d.method.data, /how many comments it has \(as the task card counts them\)\. Done means in a done column\. Each listed task’s description and its latest 5 comments, with who wrote each and when, are read as the writers’ own words\./);
  // The overview of projects names no task's words: they come only with the list of tasks.
  const overview = run(ctx, 'projects_overview', {});
  assert.match(overview.display!.method.data, /Task descriptions and comments are read with the list of tasks \(Project tasks\), not in this overview\./);
  for (const s of ['Venue confirmed for the 14th', 'The venue keeps the date until the deposit is paid']) {
    assert.ok(!JSON.stringify(overview).includes(s), s);
    for (const name of ['team_workload', 'team_top3', 'team_ideas', 'groups_overview', 'person_overview']) assert.ok(!JSON.stringify(run(ctx, name, name === 'person_overview' ? { dreamer_id: f.d[4] } : {})).includes(s), `${s} in ${name}`);
  }
  assert.match(SYSTEM_PROMPT, /For "has X posted an update", give the latest comments with who wrote them and when; when comments is above 0, never say or imply there are none/);
});

test('r20q13: a session in progress names the group’s applicants and its start day; the application note is not read', () => {
  const out = run(ctx, 'list_session_plans', {});
  const o = m(out);
  const s = o.sessionsInProgress.find((x: any) => x.group === 'R20 circle');
  // Started 3 Dec 15:24; now 4 Dec 12:00 = 20 h 36 min, so 20 whole hours.
  assert.equal(s.on, '2026-12-03');
  assert.equal(s.hoursSinceItStarted, 20);
  assert.deepEqual(s.appliedToTheGroupNotMembersYet, [{ name: 'Vee Epsilonas', appliedOn: '2026-11-30' }]);
  assert.match(s.words, /never “it has not actually happened”/);
  const d = plainForPerson(out);
  assert.ok(d.caveats.some((c: string) => c.includes('R20 circle: R20 live session (3 Dec 2026, in progress): started 20 hours ago and still marked in progress; nobody let in yet; members who have not joined it: Zed Alphason.') && c.includes('Applied to the group, not members yet: Vee Epsilonas (applied 30 Nov 2026); letting them in is the facilitator’s decision.')), d.caveats.join(' | '));
  assert.ok(!JSON.stringify(out).includes('R20-APPLICATION-NOTE'));
  assert.match(SYSTEM_PROMPT, /never say it has or has not "actually happened"/);
});

test('r20q14: lowest and highest org on each basis, ties kept, closed surveys first', () => {
  const out = run(ctx, 'survey_response_rates', {});
  const r = m(out).acrossAllSurveys;
  // Closed surveys ("Fixture: before", "Fixture: after"): Northside 3/3 + 3/3 = 6 of 6; Southside 0 of 1 (Vee, after);
  // R20 Third 0 of 1 (Thirdson, after). Southside and R20 Third are level at 0 of 1.
  // All surveys (with "R20 open"): Northside 6/6 + 3/4 = 9 of 10 (90%); Southside 0/1 + 1/1 = 1 of 2 (50%); R20 Third
  // 0/1 + 0/1 = 0 of 2 (0%).
  // Sent to everyone only ("R20 open", to all 7 dreamers; "in no org" is not an org, so not ranked): Northside 3 of 4 (75%), Southside 1 of 1 (100%), R20 Third
  // 0 of 1 (0%).
  const x = r.lowestAndHighestOrg;
  assert.equal(x.leadWith, 'closed surveys only');
  assert.deepEqual(x.byBasis.map((b: any) => [b.basis, b.lowest, b.lowestAt, b.highest, !!b.tiedLowest]), [
    ['closed surveys only', ['Southside Fixture', 'R20 Third'].sort((p, q) => x.byBasis[0].lowest.indexOf(p) - x.byBasis[0].lowest.indexOf(q)), ['0 of 1, 0%', '0 of 1, 0%'], ['Northside Fixture'], true],
    ['all surveys', ['R20 Third'], ['0 of 2, 0%'], ['Northside Fixture'], false],
    ['surveys sent to everyone only', ['R20 Third'], ['0 of 1, 0%'], ['Southside Fixture'], false],
  ]);
  assert.deepEqual([...x.byBasis[0].lowest].sort(), ['R20 Third', 'Southside Fixture']);
  assert.deepEqual(x.lowestOnEveryBasis, ['R20 Third']);
  assert.deepEqual(x.highestOnEveryBasis, []);
  assert.match(x.words, /When orgs are level on that basis \(tiedLowest, tiedHighest\), say they are tied and do not pick one/);
  const d = plainForPerson(out);
  const lowWords = d.caveats.find((c: string) => c.startsWith('Lowest response rate by org:'));
  assert.ok(lowWords && /^Lowest response rate by org: on closed surveys only, (Southside Fixture and R20 Third|R20 Third and Southside Fixture), tied \(.+\); on all surveys, R20 Third \(0 of 2, 0%\); on surveys sent to everyone only, R20 Third \(0 of 1, 0%\)\. R20 Third is lowest or tied lowest on every basis\.$/.test(lowWords), lowWords);
  assert.ok(d.caveats.includes('Highest: on closed surveys only, Northside Fixture (6 of 6, 100%); on all surveys, Northside Fixture (9 of 10, 90%); on surveys sent to everyone only, Southside Fixture (1 of 1, 100%).'), d.caveats.join(' | '));
  assert.match(SYSTEM_PROMPT, /Never call an unanswered invitation to a survey still open a shortfall or a miss\./);
});

test('r20q17: the change split at the group’s first session, each person’s join-basis change, and the join-basis answer check', () => {
  const out = run(ctx, 'compare_cohorts', { measure: 'satisfaction', by: 'group', mode: 'change_first_to_last' });
  const o = m(out);
  const row = o.rows.find((r: any) => r.name === 'Dream Accelerator: Fixture cohort');
  // Satisfaction: Zed 4 (20 Feb) ... 9 (10 Jun); Yara 5 (25 Feb) ... 5 (20 Apr); Xan 6 (10 Mar) ... 4 (30 Apr);
  // Wilhelmina one value only. The group's first session: 1 Mar. Zed's and Yara's first values come before it; Xan's after.
  // Latest value on or before 1 Mar: Zed 4, Yara 5 (their first values), so nothing changed up to it. After it:
  // Zed +5, Yara 0, Xan −2 (6 to 4): mean (5 + 0 − 2) / 3 = +1.00. Up to it: 0.00.
  const sp = row.startsBeforeTheGroup.changeUpToAndAfterTheFirstSession;
  assert.deepEqual(sp, { meanChangeUpToIt: 0, meanChangeAfterIt: 1, people: 3, peopleWhoseValueChangedAfterIt: [{ name: 'Zed Alphason', changeAfterIt: 5 }, { name: 'Xan Gammage', changeAfterIt: -2 }].sort((p, q) => sp.peopleWhoseValueChangedAfterIt.findIndex((x: any) => x.name === p.name) - sp.peopleWhoseValueChangedAfterIt.findIndex((x: any) => x.name === q.name)), noChangeUpToIt: true });
  assert.match(row.startsBeforeTheGroup.words, /Say “all of the change came before” only when noChangeAfterIt is true/);
  const d = plainForPerson(out);
  const note = d.method.notes.find((n: string) => n.startsWith('Dream Accelerator: Fixture cohort: the change runs from each person’s first value'));
  assert.ok(note, d.method.notes.join(' | '));
  assert.match(note!, /\(20 Feb 2026 to 25 Feb 2026\) come before the group’s first session recorded here \(1 Mar 2026\), but none of the change came before it\. Split at that session \(each person’s latest value before it started on 1 Mar 2026\): 0\.00 up to it and \+1\.00 after it, on average over 3 people \(each rounded on its own\)\. Changed after it: (Zed Alphason \+5\.00, Xan Gammage -2\.00|Xan Gammage -2\.00, Zed Alphason \+5\.00); nobody else’s value changed after it\./);
  // From joining (let in on 1 Apr): latest value on or before 1 Apr: Zed 4, Yara 5, Xan 6; latest 9, 5, 4.
  const j = o.fromJoiningTheGroup.rows.find((r: any) => r.name === 'Dream Accelerator: Fixture cohort');
  assert.equal(j.meanAtStart, 5); assert.equal(j.meanAtEnd, 6); assert.equal(j.meanChange, 1);
  const people = Object.fromEntries(j.eachPerson.people.map((p: any) => [p.name, [p.joinedOn, p.from, p.to, p.change]]));
  assert.deepEqual(people, { 'Zed Alphason': ['2026-04-01', 4, 9, 5], 'Yara Betancourt': ['2026-04-01', 5, 5, 0], 'Xan Gammage': ['2026-04-01', 6, 4, -2] });
  assert.match(o.fromJoiningTheGroup.inWords, /Dream Accelerator: Fixture cohort 5\.00 to 6\.00 \(\+1\.00, 3 people\), 1 rose, 1 level \(Yara Betancourt\), 1 fell \(Xan Gammage 6\.00 to 4\.00\)/);

  // The answer check: a join question answered without the join-basis start and end is sent back with the sentence.
  const q = 'Who has picked up more since signing up?';
  assert.ok(JOIN_WORDING.test(q) && JOIN_WORDING.test('How much have they improved since they joined?') && !JOIN_WORDING.test('How much have they improved since June?'));
  assert.equal(joinBasisCheck('On that basis the cohort is up +1.00.', q, [o]), o.fromJoiningTheGroup.inWords);
  // Every group's start and end is needed: the R20 circle (Zed, a member since 2 Nov) went from 9.00 to 9.00.
  assert.equal(joinBasisCheck('From joining, the cohort went from 5.00 to 6.00 (+1.00).', q, [o]), o.fromJoiningTheGroup.inWords);
  assert.equal(joinBasisCheck('From joining, the cohort went from 5.00 to 6.00 (+1.00) and the R20 circle from 9.00 to 9.00.', q, [o]), null);
  assert.equal(joinBasisCheck('The cohort is up +1.00.', 'Which group improved more?', [o]), null);
  assert.match(SYSTEM_PROMPT, /never say "all" or "none" of it came before or after unless it says so/);
  assert.match(SYSTEM_PROMPT, /"since signing up"/);
});

test('askData: a join question answered without the join-basis start and end is sent back once with the ready sentence', async () => {
  const model = scriptedModel([
    toolTurn(callTool('compare_cohorts', { measure: 'satisfaction', by: 'group', mode: 'change_first_to_last' })),
    textTurn('From each person’s first Satisfaction value in the programme, not from joining the group: the Fixture cohort +1.00 (3 people), the R20 circle 0.00 (1 person). From joining, the cohort is up +1.00.'),
    textTurn('From the day each person joined: the Fixture cohort 5.00 to 6.00 (+1.00, 3 people) and the R20 circle 9.00 to 9.00. From each person’s first Satisfaction value in the programme, not from joining the group: the Fixture cohort +1.00, the R20 circle 0.00.'),
  ]);
  const ans = await askData(db, ctx.viewer, model, { question: 'Which group has picked up more on satisfaction since signing up?' }, { now: NOW });
  assert.equal(model.requests.length, 3);
  const nudge = model.requests[2]!.messages.at(-1)!.content as string;
  assert.match(nudge, /the question asks about change since joining, but the answer does not give each group's start and end on that basis/);
  assert.match(nudge, /Dream Accelerator: Fixture cohort 5\.00 to 6\.00/);
  assert.match(ans.answer, /^From the day each person joined/);
});

test('r20q24 and r20q03: the prompt carries the drop-out and coach-contact rules', () => {
  assert.match(SYSTEM_PROMPT, /Do not add a summary, heading or closing paragraph that singles out who is furthest past their usual gap or longest unseen/);
  assert.match(SYSTEM_PROMPT, /open with the count over everyone on a caseload, paused people included/);
  assert.match(SYSTEM_PROMPT, /not even as a side note on one person/);
  assert.match(SYSTEM_PROMPT, /on Friday 4 Dec, "the last six weeks" runs from Friday 23 Oct to 4 Dec/);
});
