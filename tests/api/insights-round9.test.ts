/**
 * "Ask the data", evaluation round 9. Every expected figure below is worked out by hand from tests/api/insights-fixture.ts
 * plus the additions in `before`. The clock is fixed at Friday 4 Dec 2026 12:00 UTC (the Director's own day, offset 0).
 *  - person_overview: who ran the one-on-ones (sessions, not ratings), days since the last one, shared writing ever,
 *    actions with the latest completion, completed in the last 90 days and follow-through as on the coach page (r9q02,
 *    r9q03, r9q22);
 *  - coach_activity: follow-through with its basis, and both action figures in the table (r9q22);
 *  - kpi_values ranges, and askData's check of a range the answer states (r9q06);
 *  - team_workload: the tasks behind "due in 7 days" and each person's open tasks (r9q10);
 *  - project_tasks: missed deadlines outside a dated window (r9q11);
 *  - groups_overview: applicants named, their notes still unread (r9q13);
 *  - survey_response_rates for one survey: orgs not sent it, with the reason; survey_written_answers: who left a written
 *    question blank (r9q14);
 *  - compare_cohorts: the change is the exact mean change rounded once, exact ties are level, and filters that make two
 *    rows level change the order (r9q17);
 *  - dream_timelines: a paused dreamer named as paused, "Within a year" dreams first (r9q18);
 *  - person_dream_history: one dream step by step, and which steps were recorded in check-ins or one-on-ones (r9q19);
 *  - journal entries: when the progress update a note is about was made, and an action completed earlier (r9q20);
 *  - the prompt carries the round 9 rules (r9q02 to r9q24).
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, type DB } from '../../server/db.ts';
import { resetAndSeed } from '../../server/seed.ts';
import * as a from '../../server/insights/analytics.ts';
import { coachSummary } from '../../server/metrics.ts';
import { runTool } from '../../server/insights/tools.ts';
import { SYSTEM_PROMPT, askData, rangeCheck, seriesIn } from '../../server/insights/ask.ts';
import { callTool, scriptedModel, textTurn, toolTurn } from '../../server/insights/fakeModel.ts';
import { buildFixture, viewerFor, PRIVATE_TEXT, APPLICATION_NOTE, type Fixture } from './insights-fixture.ts';

const NOW = new Date('2026-12-04T12:00:00.000Z');
let db: DB; let f: Fixture; let ctx: a.Ctx;
const ids: Record<string, number> = {};

const run = (c: a.Ctx, name: string, input: unknown) => { const r = runTool(c, name, input); assert.ok(r.ok, JSON.stringify(r.forModel)); return r; };
/** What the model receives: JSON, so fields left undefined are gone. */
const m = (r: { forModel: unknown }) => JSON.parse(JSON.stringify(r.forModel)) as any;
const at = (day: string, time = '15:00:00') => `${day}T${time}.000Z`;

/**
 * Added to the base fixture (Dana Fixture is the Director; Ana Cruz coaches Zed, Yara, Xan; Ben Diaz coaches
 * Wilhelmina, Vee):
 *  - Zed: a completed one-on-one run by Ben on 10 Nov (Ana is still his coach), so 3 completed: Ana 2, Ben 1.
 *  - Zed's actions (besides the base two shared ones, created 1 Mar, completed 15 Mar and 15 Apr, and a private one):
 *    "Submit the form" (created 20 Aug, completed 1 Sep), "Book the venue" (active, created 20 Nov), "Set aside idea"
 *    (archived, created 1 Jun), "Recent done" (created 1 Oct, completed 23 Nov).
 *  - Zed's "Open a bakery": shared progress 20 (1 Mar, self) and 60 (1 May, self) from the base, plus 70 (1 Jun, one-on-one,
 *    recorded by Ana), 81 (31 Aug, self) and 86 (8 Sep, one-on-one, recorded by Ana). A note on the 8 Sep update, written
 *    by Zed on 11 Sep: "Submit the form — done." Target Jan 2027. "Learn the cello": "Within a year", no month.
 *  - Pat Paused: paused, joined 1 Aug 2026, in "R9 Early Org" (set up 1 Jan 2026, joined it 1 Aug 2026), focus dream
 *    "Climb a hill" target Jan 2027. "R9 Late Org": set up 1 Jun 2026, no members.
 *  - Commitment, first to latest, in three new orgs of new dreamers (all joined 5 Jan 2026 unless said):
 *    R9 Alpha: Al1 7 → 8, Al2 6 → 8, Al3 6 → 7 (start 19/3, end 23/3, change 4/3);
 *    R9 Beta: Be1 8 → 9, Be2 7 → 8, Be3 8 → 8 (start 23/3, end 25/3, change 2/3);
 *    R9 Gamma: Ga1 7 → 8, Ga2 8 → 9, Ga3 7 → 7 (change 2/3), and Ga4 (joined 3 Oct 2026) 7 → 8.
 *  - Ben's weekly KPI "R9 notes within 24h" (%, target 90): 82, 80, 76, 70, 74, 72, 68, 75, 71, 73, 70, 74 on the
 *    Wednesdays from 16 Sep to 2 Dec.
 *  - "R9 project": "Book the room" (Ana, deadline 5 Dec, important, steps Call ticked / Pay the deposit open, Ana's #1),
 *    "Choose speaker" (Dana, deadline 30 Nov, missed, critical, in nobody's top 3), "Draft program" (Dana, target 8 Dec,
 *    Dana's #1), "Later thing" (Ana, target 20 Dec), "Old target" (Ana, target 24 Nov, passed).
 */
before(() => {
  db = openDatabase(':memory:');
  resetAndSeed(db);
  f = buildFixture(db);
  ctx = { db, viewer: viewerFor(db, f.director), now: NOW };
  const [ana, ben, dana] = [f.coach1, f.coach2, f.director];
  const zed = f.d[0]!; const zedUser = f.users[0]!;

  // A one-on-one with Zed run by Ben.
  db.prepare(`INSERT INTO coaching_sessions (dreamer_id, coach_user_id, status, occurred_at, completed_at, notes, focus, created_at, updated_at) VALUES (?, ?, 'completed', ?, ?, '', '', ?, ?)`).run(zed, ben, at('2026-11-10'), at('2026-11-10', '16:00:00'), at('2026-11-10'), at('2026-11-10'));

  // Zed's actions.
  let aid = 990_900_000;
  const action = (title: string, status: string, created: string, completed: string | null, archived: string | null = null) => db.prepare(`INSERT INTO actions (id, dreamer_id, title, details, status, is_private, created_by, created_at, completed_at, archived_at, updated_at) VALUES (?, ?, ?, '', ?, 0, ?, ?, ?, ?, ?)`)
    .run(++aid, zed, title, status, zedUser, at(created), completed ? at(completed) : null, archived ? at(archived) : null, at(completed ?? archived ?? created));
  action('Submit the form', 'completed', '2026-08-20', '2026-09-01');
  action('Book the venue', 'active', '2026-11-20', null);
  action('Set aside idea', 'archived', '2026-06-01', null, '2026-07-01');
  action('Recent done', 'completed', '2026-10-01', '2026-11-23');

  // Zed's bakery: three more progress values, a note on one, a target month; the cello "Within a year".
  const bakery = (db.prepare(`SELECT id FROM dreams WHERE dreamer_id = ? AND title = 'Open a bakery'`).get(zed) as { id: number }).id;
  ids.bakery = bakery;
  let pid = 990_910_000;
  const prog = (day: string, value: number, source: 'self' | 'session') => { const id = ++pid; db.prepare(`INSERT INTO dream_progress (id, dreamer_id, dream_id, value, occurred_at, source, recorded_by, is_private, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`).run(id, zed, bakery, value, at(day), source, source === 'self' ? zedUser : ana, at(day), at(day)); return id; };
  prog('2026-06-01', 70, 'session'); prog('2026-08-31', 81, 'self'); const sep8 = prog('2026-09-08', 86, 'session');
  db.prepare(`INSERT INTO journal_entries (id, dreamer_id, body, occurred_at, is_private, source, progress_id, dream_id, author_id, created_at, updated_at) VALUES (990920001, ?, 'Submit the form — done.', ?, 0, 'self', ?, ?, ?, ?, ?)`).run(zed, at('2026-09-08'), sep8, bakery, zedUser, at('2026-09-11'), at('2026-09-11'));
  db.prepare(`UPDATE dreams SET target_month = '2027-01' WHERE id = ?`).run(bakery);
  db.prepare(`UPDATE dreams SET horizon = 'within_year' WHERE dreamer_id = ? AND title = 'Learn the cello'`).run(zed);

  // New people and orgs.
  const program = (db.prepare('SELECT program_id FROM dreamers WHERE id = ?').get(zed) as { program_id: number }).program_id;
  const org = (name: string, created: string) => Number(db.prepare('INSERT INTO orgs (name, is_demo, created_at) VALUES (?, 0, ?)').run(name, at(created)).lastInsertRowid);
  const dreamer = (name: string, joined: string, orgId: number, status = 'active') => {
    const u = Number(db.prepare(`INSERT INTO users (email, password_hash, name, role, created_at, views, is_demo) VALUES (?, 'x', ?, 'dreamer', ?, '["dreamer"]', 0)`).run(`${name.toLowerCase().replace(/[^a-z0-9]+/g, '.')}@fixture.test`, name, at('2026-01-01')).lastInsertRowid);
    db.prepare('INSERT INTO org_members (org_id, user_id, created_at) VALUES (?, ?, ?)').run(orgId, u, at(joined));
    return Number(db.prepare(`INSERT INTO dreamers (user_id, coach_user_id, program_id, status, joined_on, about) VALUES (?, ?, ?, ?, ?, '')`).run(u, ben, program, status, joined).lastInsertRowid);
  };
  ids.early = org('R9 Early Org', '2026-01-01'); ids.late = org('R9 Late Org', '2026-06-01');
  ids.pat = dreamer('Pat Paused', '2026-08-01', ids.early, 'paused');
  db.prepare(`INSERT INTO dreams (dreamer_id, title, description, status, is_focus, is_private, sort_order, target_month, created_at, updated_at) VALUES (?, 'Climb a hill', '', 'active', 1, 0, 0, '2027-01', ?, ?)`).run(ids.pat, at('2026-08-02'), at('2026-08-02'));

  let rid = 990_930_000;
  const commit = (d: number, day: string, value: number) => db.prepare(`INSERT INTO ratings (id, dreamer_id, category, value, occurred_at, source, session_id, check_in_id, recorded_by, is_private, created_at, updated_at) VALUES (?, ?, 'commitment', ?, ?, 'session', NULL, NULL, ?, 0, ?, ?)`).run(++rid, d, value, at(day), ben, at(day), at(day));
  const cohortOrg = (name: string, people: [number, number][], late?: [number, number]) => {
    const o = org(name, '2026-01-01');
    people.forEach(([s, e], i) => { const d = dreamer(`${name} P${i + 1}`, '2026-01-05', o); commit(d, i === 1 ? '2026-02-20' : '2026-03-01', s); commit(d, '2026-09-01', e); });
    if (late) { const d = dreamer(`${name} Late`, '2026-10-03', o); commit(d, '2026-10-10', late[0]); commit(d, '2026-11-10', late[1]); }
    return o;
  };
  cohortOrg('R9 Alpha', [[7, 8], [6, 8], [6, 7]]);
  cohortOrg('R9 Beta', [[8, 9], [7, 8], [8, 8]]);
  cohortOrg('R9 Gamma', [[7, 8], [8, 9], [7, 7]], [7, 8]);

  // Ben's weekly KPI.
  ids.kpi = Number(db.prepare(`INSERT INTO kpis (user_id, role, name, description, unit, direction, target, cadence, created_by, created_at, updated_at) VALUES (?, 'coach', 'R9 notes within 24h', '', '%', 'up', 90, 'weekly', ?, ?, ?)`).run(ben, ben, at('2026-09-01'), at('2026-09-01')).lastInsertRowid);
  const weekly = [82, 80, 76, 70, 74, 72, 68, 75, 71, 73, 70, 74];
  weekly.forEach((v, i) => { const day = new Date(Date.UTC(2026, 8, 16 + 7 * i)).toISOString().slice(0, 10); db.prepare(`INSERT INTO kpi_entries (kpi_id, value, note, occurred_at, source, created_by, created_at) VALUES (?, ?, '', ?, 'self', ?, ?)`).run(ids.kpi, v, at(day, '09:00:00'), ben, at(day, '09:00:00')); });

  // A team project.
  const project = Number(db.prepare(`INSERT INTO projects (name, description, color, is_demo, created_by, created_at) VALUES ('R9 project', '', 'teal', 0, ?, ?)`).run(dana, at('2026-11-01')).lastInsertRowid);
  const todo = Number(db.prepare(`INSERT INTO project_columns (project_id, name, position, is_done) VALUES (?, 'To do', 0, 0)`).run(project).lastInsertRowid);
  db.prepare(`INSERT INTO project_columns (project_id, name, position, is_done) VALUES (?, 'Done', 1, 1)`).run(project);
  const task = (title: string, who: number, due: string, kind: string, priority: string, checklist = '[]') => Number(db.prepare(`INSERT INTO tasks (project_id, column_id, title, assignee_id, due_on, due_kind, priority, labels, checklist, position, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, '[]', ?, 0, ?, ?, ?)`).run(project, todo, title, who, due, kind, priority, checklist, dana, at('2026-11-01'), at('2026-11-01')).lastInsertRowid);
  const room = task('Book the room', ana, '2026-12-05', 'deadline', 'high', JSON.stringify([{ text: 'Call', done: true }, { text: 'Pay the deposit', done: false }]));
  task('Choose speaker', dana, '2026-11-30', 'deadline', 'urgent');
  const draft = task('Draft program', dana, '2026-12-08', 'target', 'normal');
  task('Later thing', ana, '2026-12-20', 'target', 'normal');
  task('Old target', ana, '2026-11-24', 'target', 'normal');
  db.prepare(`INSERT INTO team_priorities (user_id, task_id, rank, updated_at) VALUES (?, ?, 1, ?)`).run(ana, room, at('2026-11-02'));
  db.prepare(`INSERT INTO team_priorities (user_id, task_id, rank, updated_at) VALUES (?, ?, 1, ?)`).run(dana, draft, at('2026-11-02'));
});
after(() => db.close());

test('person_overview: who ran the one-on-ones in sessions, days since the last, writing ever, intention items lately (r9q02, r9q03, r9q22)', () => {
  const out = run(ctx, 'person_overview', { dreamer_id: f.d[0] });
  const r = m(out);
  // 20 Mar and 5 May with Ana, 10 Nov with Ben (the open 1 Jun session is not completed). 10 Nov to 4 Dec: 24 days.
  assert.deepEqual(r.oneOnOnesRunBy.runBy, [{ coach: 'Ana Cruz', oneOnOnes: 2 }, { coach: 'Ben Diaz', oneOnOnes: 1 }]);
  assert.equal(r.oneOnOnesRunBy.runBySomeoneOtherThanTheCoachNow, 1);
  assert.match(r.oneOnOnesRunBy.words, /Counts of one-on-one SESSIONS by who ran them \(3 in all\)/);
  assert.equal(r.lastOneOnOneDaysAgo, 24);
  const row = (what: string) => out.display!.table.rows.find((x) => x[0] === what)?.[1];
  assert.equal(row('One-on-ones'), '3 completed, 20 Mar 2026 to 10 Nov 2026 (last with Ben Diaz, 24 days ago); 1 in progress now');
  assert.equal(row('One-on-ones run by'), 'Ana Cruz: 2 of 3; Ben Diaz: 1 of 3; 1 run by someone other than the coach now');
  // Zed's own shared entries: check-in reflection 5 Mar, reflection 6 Mar, the note written 11 Sep. Private ones unread.
  assert.deepEqual({ ...r.sharedWritingEver, words: undefined }, { entries: 3, latestOn: '2026-09-11', firstOn: '2026-03-05', words: undefined });
  assert.equal(row('Shared writing, ever'), '3 entries, latest 11 Sep 2026');
  // Actions: 6 shared (private one unread): 1 active, 4 completed (15 Mar, 15 Apr, 1 Sep, 23 Nov), 1 archived.
  // In the last 90 days (from 5 Sep 12:00): only 23 Nov. Set more than 30 days ago (by 4 Nov 12:00): the two base ones,
  // Submit the form, Set aside idea, Recent done = 5, of which 4 completed = 80%. "Book the venue" (20 Nov) is too new.
  const act = r.actions;
  assert.deepEqual([act.total, act.active, act.completed, act.archived, act.other], [6, 1, 4, 1, undefined]);
  assert.equal(act.completedLast90Days, 1);
  assert.deepEqual(act.latestCompleted, { title: { text: 'Recent done' }, on: '2026-11-23', daysAgo: 11 });
  assert.deepEqual({ ...act.followThrough, basis: undefined }, { percent: 80, completed: 4, ofActions: 5, basis: undefined });
  assert.match(act.followThrough.basis, /set more than 30 days ago that are now completed, as on the coach page/);
  assert.match(act.words, /call them inactive, never “neither completed nor open”/);
  assert.equal(row('Intention items'), '6 shared: 1 active, 4 completed, 1 inactive');
  assert.equal(row('Intention items lately'), '1 completed in the last 90 days; latest completed “Recent done” 23 Nov 2026; intention items done 80% (4 of the 5 set more than 30 days ago are completed)');
  for (const s of PRIVATE_TEXT) assert.ok(!JSON.stringify(r).includes(s), s);

  // Xan: no one-on-one, no shared writing ever, no actions.
  const xan = run(ctx, 'person_overview', { dreamer_id: f.d[2] });
  const x = m(xan);
  assert.equal(x.oneOnOnesRunBy, undefined);
  assert.equal(x.sharedWritingEver.entries, 0);
  assert.match(x.sharedWritingEver.words, /never shared a written entry/);
  assert.equal(xan.display!.table.rows.find((y) => y[0] === 'Shared writing, ever')![1], 'None ever shared');
  assert.equal(xan.display!.table.rows.find((y) => y[0] === 'Intention items lately')![1], '0 completed in the last 90 days; none completed yet');
});

test('coach_activity: follow-through with what it is a share of, and both intention item figures in the table (r9q22)', () => {
  const out = run(ctx, 'coach_activity', { from: '2026-09-06', to: '2026-12-04' });
  const r = m(out);
  const ana = r.coaches.find((c: any) => c.name === 'Ana Cruz');
  const page = coachSummary(db, ctx.viewer, f.coach1)!;
  assert.ok(page.followThrough, 'Ana’s dreamers has shared intention items older than 30 days');
  assert.deepEqual(Object.keys(ana.asOnTheirCoachPageToday.followThrough), ['percent', 'ofActions', 'basis']);
  assert.deepEqual([ana.asOnTheirCoachPageToday.followThrough.percent, ana.asOnTheirCoachPageToday.followThrough.ofActions], [page.followThrough!.rate, page.followThrough!.n]);
  assert.match(ana.asOnTheirCoachPageToday.followThrough.basis, /^of the shared intention items \(private ones are never read\) of the dreamers coached by them now that were set more than 30 days ago/);
  const cols = out.display!.table.columns;
  assert.deepEqual(cols.slice(-4), ['Intention items set in sessions', 'Of those, done so far', 'Intention items done (coach page)', 'One-on-ones, last 30 days']);
  const anaRow = out.display!.table.rows.find((x) => x[0] === 'Ana Cruz')!;
  assert.equal(anaRow[cols.indexOf('Intention items done (coach page)')], `${page.followThrough!.rate}% of ${page.followThrough!.n}`);
  assert.equal(anaRow[cols.indexOf('One-on-ones, last 30 days')], page.sessionsLast30d);
  // Ben ran Zed's 10 Nov one-on-one in this period; no action was set in it, so "done so far" is blank.
  const benRow = out.display!.table.rows.find((x) => x[0] === 'Ben Diaz')!;
  assert.deepEqual([benRow[cols.indexOf('One-on-ones run')], benRow[cols.indexOf('Intention items set in sessions')], benRow[cols.indexOf('Of those, done so far')]], [1, 0, null]);
  assert.ok(out.display!.method.notes.some((n) => n.startsWith('“Intention items set in sessions”: shared intention items chosen in the one-on-ones they ran in this period') && n.includes('private intention items are not read for either')));
});

test('kpi_values: ranges after each value, highest and lowest with dates (r9q06)', () => {
  const r = m(run(ctx, 'kpi_values', { kpi_id: ids.kpi }));
  const g = r.ranges;
  assert.deepEqual(g.highest, { value: 82, on: ['2026-09-16'] });
  assert.deepEqual(g.lowest, { value: 68, on: ['2026-10-28'] });
  assert.equal(g.afterEachValue.length, 11);
  // After 16 Sep: 80, 76, 70, 74, 72, 68, 75, 71, 73, 70, 74 → 68 to 80. After 30 Sep: 70 … 74 → 68 to 75.
  assert.deepEqual(g.afterEachValue[0], { after: '2026-09-16', valuesAfter: 11, lowest: 68, highest: 80 });
  assert.deepEqual(g.afterEachValue[2], { after: '2026-09-30', valuesAfter: 9, lowest: 68, highest: 75 });
  assert.deepEqual(g.afterEachValue[10], { after: '2026-11-25', valuesAfter: 1, lowest: 74, highest: 74 });
  assert.match(g.words, /Never work out a range yourself/);
  assert.deepEqual(a.kpiRanges([{ on: '2026-01-01', value: 3 }, { on: '2026-02-01', value: 3 }]).highest, { value: 3, on: ['2026-01-01', '2026-02-01'] });
});

test('the range check: a "since then" range that leaves out a value is caught, and askData asks once to fix it (r9q06)', async () => {
  const series = seriesIn(m(run(ctx, 'kpi_values', { kpi_id: ids.kpi })), 'kpi_values');
  assert.deepEqual(series.map((s) => [s.label, s.values.length]), [['R9 notes within 24h', 12]]);
  const wrong = 'His highest was 82% on 16 Sep. Since then it has been between 68% and 76%.';
  const right = 'His highest was 82% on 16 Sep. Since then it has been between 68% and 80%.';
  assert.deepEqual(rangeCheck(wrong, series), { mismatches: ['“between 68% and 76”'], facts: ['after 16 Sep 2026, R9 notes within 24h ran from 68 to 80 (11 values)'] });
  assert.deepEqual(rangeCheck(right, series).mismatches, []);
  // With no date to anchor it, a range is fine when some run of consecutive values has those ends (76, 70, 74, 72, 68).
  assert.deepEqual(rangeCheck('For a while it was between 68 and 76.', series).mismatches, []);
  assert.deepEqual(rangeCheck('It ranged from 70 to 74 in October.', series).mismatches, []);
  // Since 30 Sep: the values after it run 68 to 75 (with 30 Sep's own 76, 68 to 76), so "between 70 and 76" is wrong either
  // way, and "between 68 and 76" fits the reading that includes the day itself. Ends that are not both values are not checked.
  assert.deepEqual(rangeCheck('On 30 Sep it was 76. Since then it has been between 70 and 76.', series).mismatches, ['“between 70 and 76”']);
  assert.deepEqual(rangeCheck('On 30 Sep it was 76. Since then it has been between 68 and 76.', series).mismatches, []);
  assert.deepEqual(rangeCheck('Since 16 Sep it has been between 1 and 2.', series).mismatches, []);

  const real = viewerFor(db, f.director);
  const model = scriptedModel([toolTurn(callTool('kpi_values', { kpi_id: ids.kpi })), textTurn(wrong), textTurn(right)]);
  const ans = await askData(db, real, model, { question: 'Has Ben’s notes-within-24h ever reached 90?' }, { now: NOW });
  assert.equal(ans.answer, right);
  assert.deepEqual(ans.notes, []);
  assert.equal(model.requests.length, 3);
  const nudge = model.requests[2]!.messages.at(-1)!.content as string;
  assert.match(nudge, /it gives the range “between 68% and 76”, which is not the lowest and highest of the values it describes \(the results show: after 16 Sep 2026, R9 notes within 24h ran from 68 to 80 \(11 values\)\)/);
  // Still wrong after one try: kept, with a note pointing to the tables.
  const stubborn = scriptedModel([toolTurn(callTool('kpi_values', { kpi_id: ids.kpi })), textTurn(wrong), textTurn(wrong)]);
  const kept = await askData(db, real, stubborn, { question: 'Notes within 24h?' }, { now: NOW });
  assert.equal(kept.answer, wrong);
  assert.ok(kept.notes.includes('Check the ranges against the tables: the answer says “between 68% and 76”, which is not the lowest and highest of the values it describes (after 16 Sep 2026, R9 notes within 24h ran from 68 to 80 (11 values)). The tables are the record.'), kept.notes.join(' | '));
});

test('team_workload: the tasks behind “due in 7 days” and each person’s open tasks, most pressing first (r9q10)', () => {
  const out = run(ctx, 'team_workload', {});
  const r = m(out);
  const p = (name: string) => r.people.find((x: any) => x.name === name);
  // Next 7 days: 4 to 10 Dec. Ana: "Book the room" (deadline tomorrow). Dana: "Draft program" (target 8 Dec, in 4 days).
  assert.deepEqual(p('Ana Cruz').dueInNext7DaysTasks, [{ taskId: p('Ana Cruz').dueInNext7DaysTasks[0].taskId, title: 'Book the room', project: 'R9 project', date: 'Deadline 5 Dec 2026', importance: 'Important', column: 'To do', steps: '1 of 2 (open: Pay the deposit)', inTopThreeOf: ['Ana Cruz #1'], deadlineInDays: 1 }]);
  assert.deepEqual(p('Dana Fixture').dueInNext7DaysTasks.map((t: any) => [t.title, t.targetInDays, t.withTheDirectorAsking, t.inTopThreeOf]), [['Draft program', 4, true, ['Dana Fixture #1']]]);
  // Open tasks, most pressing first: missed deadlines, then dates ahead soonest first, then passed targets.
  assert.deepEqual(p('Ana Cruz').openTasks.map((t: any) => t.title), ['Book the room', 'Later thing', 'Old target']);
  assert.deepEqual(p('Dana Fixture').openTasks.map((t: any) => [t.title, t.date]), [['Choose speaker', 'Deadline 30 Nov 2026 (missed)'], ['Draft program', 'Target 8 Dec 2026']]);
  assert.equal(p('Ben Diaz').openTasks, undefined);
  assert.match(r.comparingPeople, /do not confirm, dispute or size the question’s words/);
  assert.match(r.openTasksMeans, /name a deadline in it/);
  assert.ok(out.display!.caveats.some((c) => c.startsWith('Dated in the next 7 days (4 Dec 2026 to 10 Dec 2026): ') && c.includes('“Book the room” (R9 project; Deadline 5 Dec 2026; important; checklist steps of this task: 1 of 2 (open: Pay the deposit); with Ana Cruz)') && c.includes('“Draft program” (R9 project; Target 8 Dec 2026; normal; with Dana Fixture)')), out.display!.caveats.join(' | '));
});

test('project_tasks: a dated window names the missed deadlines outside it (r9q11)', () => {
  const out = run(ctx, 'project_tasks', { within_days: 7 });
  const r = m(out);
  assert.deepEqual(r.tasks.map((t: any) => t.title).sort(), ['Book the room', 'Draft program']);
  assert.equal(r.missedDeadlinesOutsideTheseDates.count, 1);
  assert.deepEqual(r.missedDeadlinesOutsideTheseDates.tasks.map(({ taskId: _t, ...x }: any) => x), [{ title: 'Choose speaker', project: 'R9 project', with: 'Dana Fixture', withTheDirectorAsking: true, deadline: '2026-11-30', importance: 'Critical', inTopThreeOf: [] }]);
  assert.match(r.datedWindowReading, /Say which reading of a loose phrase you used/);
  assert.ok(out.display!.caveats.includes('Outside these dates, still open with a missed deadline: “Choose speaker” (R9 project; deadline 30 Nov 2026; critical; with Dana Fixture (you, the Director asking); in nobody’s top 3).'), out.display!.caveats.join(' | '));
  // Asking for missed deadlines themselves, or for Ana's tasks only, adds nothing.
  assert.equal(m(run(ctx, 'project_tasks', { due: 'missed_deadline' })).missedDeadlinesOutsideTheseDates, undefined);
  assert.equal(m(run(ctx, 'project_tasks', { within_days: 7, assignee_id: f.coach1 })).missedDeadlinesOutsideTheseDates, undefined);
});

test('groups_overview names who has applied, with the day, and gives the application note as theirs, attributed and dated (r9q13, DECISIONS #172)', () => {
  const one = run(ctx, 'groups_overview', { group_id: f.group });
  const r = m(one);
  assert.equal(r.applicationsWaiting, 1);
  assert.deepEqual(r.applicants, [{ name: 'Vee Epsilonas', appliedOn: '2026-02-11' }]);
  assert.match(r.applicantsMeans, /letting them in is the facilitator’s decision/);
  assert.ok(one.display!.caveats.includes('Applied, not a member yet: Vee Epsilonas (applied 11 Feb 2026). Letting them in is the facilitator’s decision.'), one.display!.caveats.join(' | '));
  const all = run(ctx, 'groups_overview', {});
  assert.deepEqual(m(all).groups.find((g: any) => g.groupId === f.group).applicants, [{ name: 'Vee Epsilonas', appliedOn: '2026-02-11' }]);
  assert.ok(all.display!.caveats.some((c) => c.includes('Dream Accelerator: Fixture cohort: Vee Epsilonas (applied 11 Feb 2026)')));
  // Vee's note comes as her own words with the day she applied, never in what the page shows; never a ranking.
  assert.deepEqual(r.applicationNotes, [{ writtenBy: 'Vee Epsilonas', appliedOn: '2026-02-11', note: { text: APPLICATION_NOTE } }]);
  assert.deepEqual(m(all).groups.find((g: any) => g.groupId === f.group).applicationNotes, [{ writtenBy: 'Vee Epsilonas', appliedOn: '2026-02-11', note: { text: APPLICATION_NOTE } }]);
  assert.match(r.applicationNotesMean, /never rank, compare or recommend applicants/);
  assert.ok(!JSON.stringify([one.display, all.display]).includes(APPLICATION_NOTE));
});

test('survey_response_rates for one survey names the orgs it was not sent to, and why; written answers name who left a question blank (r9q14)', () => {
  // "Fixture: after" went out on 10 May 2026 to Northside and Southside.
  const out = run(ctx, 'survey_response_rates', { survey_id: f.surveyB });
  const r = m(out);
  const not = Object.fromEntries(r.orgsNotSentThisSurvey.map((o: any) => [o.org, o.words]));
  assert.equal(not['R9 Late Org'], 'R9 Late Org was not sent this survey: it was set up on 1 Jun 2026, after the survey went out on 10 May 2026. So it has no response rate for it (not a 0% rate, and not missing data).');
  assert.equal(not['R9 Early Org'], 'R9 Early Org was not sent this survey: everyone in it now joined after the survey went out on 10 May 2026 (Pat Paused, joined 1 Aug 2026). So it has no response rate for it (not a 0% rate, and not missing data).');
  assert.match(not['R9 Alpha'], /^R9 Alpha was not sent this survey: it was not among the orgs this survey was sent to\./);
  assert.equal(not['Northside Fixture'], undefined);
  assert.ok(out.display!.table.rows.some((x) => x[1] === 'R9 Late Org (not sent this survey)' && x[2] === 0 && x[4] === null));
  assert.ok(out.display!.caveats.includes(not['R9 Late Org']));
  // Without survey_id nothing of the kind is added.
  assert.equal(m(run(ctx, 'survey_response_rates', {})).orgsNotSentThisSurvey, undefined);

  // "Anything else?": Zed wrote something; Yara and Wilhelmina submitted the survey and left it blank; Vee never submitted.
  const w = run(ctx, 'survey_written_answers', { survey_id: f.surveyB });
  const q = m(w).questions.find((x: any) => x.prompt === 'Anything else?');
  assert.deepEqual(q.answers.map((x: any) => x.name), ['Zed Alphason']);
  assert.deepEqual([...q.answeredButLeftBlank].sort(), ['Wilhelmina Deltoro', 'Yara Betancourt']);
  assert.ok(w.display!.caveats.some((c) => c.startsWith('Answered the survey but left “Anything else?” blank: ') && c.includes('Yara Betancourt') && c.includes('Wilhelmina Deltoro')));
  assert.ok(w.display!.table.rows.some((x) => x[1] === 'Yara Betancourt' && x[2] === '(answered the survey, left this blank)'));
  // The choice question's "Other" text is not a written question: nobody is listed as leaving it blank.
  assert.equal(m(w).questions.find((x: any) => x.prompt === 'Would you join again?')?.answeredButLeftBlank, undefined);
});

test('compare_cohorts: the exact mean change rounded once, exact ties level, and filters that make rows level change the order (r9q17)', () => {
  const out = run(ctx, 'compare_cohorts', { measure: 'commitment', by: 'org', mode: 'change_first_to_last' });
  const r = m(out);
  const row = (n: string) => r.rows.find((x: any) => x.name === n);
  // Alpha: 19/3 = 6.333 → 23/3 = 7.667, change 4/3 = +1.33 (not 7.67 − 6.33 = 1.34).
  assert.deepEqual([row('R9 Alpha').meanAtStart, row('R9 Alpha').meanAtEnd, row('R9 Alpha').meanChange], [6.33, 7.67, 1.33]);
  // Beta 23/3 → 25/3 and Gamma (4 people: 29/4 → 32/4, change 3/4) unfiltered.
  assert.deepEqual([row('R9 Beta').meanAtStart, row('R9 Beta').meanAtEnd, row('R9 Beta').meanChange], [7.67, 8.33, 0.67]);
  assert.deepEqual([row('R9 Gamma').meanAtStart, row('R9 Gamma').meanAtEnd, row('R9 Gamma').meanChange], [7.25, 8, 0.75]);
  assert.deepEqual([...r.startAndEndRoundedSeparately.rows].sort(), ['R9 Alpha', 'R9 Beta']);
  assert.equal(r.sameChange, undefined);
  // Spans: Alpha P2 from 20 Feb (193 days), P1 and P3 from 1 Mar (184 days) to 1 Sep.
  assert.deepEqual(row('R9 Alpha').spanRange, { shortest: { name: 'R9 Alpha P1', days: 184 }, longest: { name: 'R9 Alpha P2', days: 193 } });
  assert.match(r.spansMean, /never give a range of days of your own/);

  // Joined before 1 Sep: Gamma's late joiner is left out, so Gamma is 2/3, exactly Beta's.
  const fl = run(ctx, 'compare_cohorts', { measure: 'commitment', by: 'org', mode: 'change_first_to_last', joined_before: '2026-09-01' });
  const g = m(fl);
  assert.equal(g.rows.find((x: any) => x.name === 'R9 Gamma').meanChange, 0.67);
  assert.deepEqual(g.sameChange.map(({ words: _w, ...x }: any) => x), [{ rows: ['R9 Beta', 'R9 Gamma'], change: '+0.67' }]);
  assert.match(g.sameChange[0].words, /exactly equal: say they are level/);
  assert.deepEqual(g.orderChangedByFilters.pairs, [{ withTheFilters: 'R9 Beta and R9 Gamma are level (+0.67 each)', withoutTheFilters: 'R9 Gamma (+0.75) is above R9 Beta (+0.67)' }]);
  const cav = fl.display!.caveats;
  assert.ok(cav.includes('The same change: R9 Beta and R9 Gamma (+0.67 each, exactly equal). They are level, not one ahead of the other.'), cav.join(' | '));
  assert.ok(cav.some((c) => c.includes('with them, R9 Beta and R9 Gamma are level (+0.67 each); with everyone in, R9 Gamma (+0.75) is above R9 Beta (+0.67)')), cav.join(' | '));
});

test('dream_timelines: a paused dreamer named as paused, and “Within a year” dreams named first (r9q18)', () => {
  const out = run(ctx, 'dream_timelines', { from_month: '2027-01', to_month: '2027-01' });
  const r = m(out);
  assert.deepEqual(r.dreams.map((d: any) => [d.name, d.dreamerStatus, d.title.text, d.dreamStatus]), [['Zed Alphason', undefined, 'Open a bakery', 'active'], ['Pat Paused', 'paused', 'Climb a hill', 'active']]);
  assert.deepEqual(out.display!.table.rows.map((x) => [x[0], x[1], x[5]]), [['Zed Alphason', 'Open a bakery', '86% (8 Sep 2026)'], ['Pat Paused (paused)', 'Climb a hill', 'None shared']]);
  const cav = out.display!.caveats;
  assert.ok(cav.includes('2 dreams have no target month (a rough timeframe or “Someday”), so they cannot be placed in these months: Zed Alphason’s “Learn the cello” (Within a year); Zed Alphason’s “Run a 10k” (Someday).'), cav.join(' | '));
  assert.ok(cav.includes('Dreams with the timeframe “During the program” (before the dreamer’s program ends) or “Within a year” and no month chosen could fall in these months or not; the data cannot place them: Zed Alphason’s “Learn the cello” (Within a year; 90%).'), cav.join(' | '));
  assert.ok(cav.includes('Not active as dreamers now: Pat Paused (paused). A dream’s status (active, achieved, on hold) is the dream’s, not the person’s.'), cav.join(' | '));
  assert.match(r.words, /say “still in progress” for an active dream/);
});

test('person_dream_history: one dream step by step, with which steps were recorded in check-ins and which in one-on-ones (r9q19)', () => {
  const out = run(ctx, 'person_dream_history', { dreamer_id: f.d[0], dream_id: ids.bakery });
  const r = m(out);
  assert.equal(r.dreams.length, 1);
  const d = r.dreams[0];
  // 20 (1 Mar, self), 60 (1 May, self, +40), 70 (1 Jun, Ana, +10), 81 (31 Aug, self, +11), 86 (8 Sep, Ana, +5).
  assert.deepEqual(d.history, [
    { on: '2026-03-01', value: 20, from: 'their own self check-in' },
    { on: '2026-05-01', value: 60, step: 40, from: 'their own self check-in' },
    { on: '2026-06-01', value: 70, step: 10, from: 'one-on-one, recorded by Ana Cruz' },
    { on: '2026-08-31', value: 81, step: 11, from: 'their own self check-in' },
    { on: '2026-09-08', value: 86, step: 5, from: 'one-on-one, recorded by Ana Cruz' },
  ]);
  assert.deepEqual([d.change, d.changeRecordedInOwnCheckIns, d.changeRecordedInOneOnOnes, d.changeRecordedOtherwise], [66, 51, 15, undefined]);
  assert.deepEqual(d.biggestRises.map((x: any) => [x.on, x.step]), [['2026-05-01', 40], ['2026-08-31', 11], ['2026-06-01', 10]]);
  assert.equal(d.timeline.target, 'Jan 2027');
  assert.match(r.words, /Never credit one-on-ones with a step recorded in a self check-in/);
  assert.ok(out.display!.caveats.some((c) => c.includes('compares with that dream’s value at the previous one-on-one')));
  assert.deepEqual(out.display!.table.rows[2], ['Open a bakery', '1 Jun 2026', '70%', '+10', 'One-on-one (Ana Cruz)']);
  // Every shared dream when no dream is named; the Only-me dream and the private 100 on "Run a 10k" never load.
  const every = m(run(ctx, 'person_dream_history', { dreamer_id: f.d[0] }));
  assert.deepEqual(every.dreams.map((x: any) => x.title.text).sort(), ['Learn the cello', 'Open a bakery', 'Run a 10k']);
  assert.deepEqual(every.dreams.find((x: any) => x.title.text === 'Run a 10k').history.map((v: any) => v.value), [40]);
  for (const s of PRIVATE_TEXT) assert.ok(!JSON.stringify(every).includes(s), s);
  assert.equal(runTool(ctx, 'person_dream_history', { dreamer_id: f.d[0], dream_id: 999_999 }).ok, false);
  // person_overview gives each focus dream's id for it; person_shared_notes tells the model what a coach note's "up N" means.
  assert.ok(m(run(ctx, 'person_overview', { dreamer_id: f.d[0] })).focusDreams.dreams.some((x: any) => x.dreamId === ids.bakery));
  assert.match(m(run(ctx, 'person_shared_notes', { dreamer_id: f.d[0] })).coachingSessionsMean, /compares with the previous one-on-one, not with the dream’s value just before/);
});

test('journal entries say when the progress update they are about was made, and name an intention item completed before (r9q20)', () => {
  const r = m(run(ctx, 'shared_writing', { cohort: { dreamer_id: f.d[0] }, from: '2026-09-01' }));
  assert.equal(r.entries.length, 1);
  const e = r.entries[0];
  // Written 11 Sep about the 8 Sep update Ana recorded in a one-on-one; "Submit the form" was completed on 1 Sep.
  assert.equal(e.on, '2026-09-11');
  assert.deepEqual({ ...e.progressUpdate, words: undefined }, { on: '2026-09-08', value: 86, recordedBy: 'Ana Cruz (coach, in a one-on-one)', words: undefined });
  assert.match(e.progressUpdate.words, /not that something happened on 2026-09-11/);
  assert.deepEqual({ ...e.actionCompletedEarlier, words: undefined }, { title: 'Submit the form', completedOn: '2026-09-01', words: undefined });
  assert.match(r.themesAndQuotes, /An entry’s date \("on"\) is the day it was written/);
  const notes = m(run(ctx, 'person_shared_notes', { dreamer_id: f.d[0], from: '2026-09-01' }));
  assert.equal(notes.writing.find((x: any) => x.text === 'Submit the form — done.').progressUpdate.on, '2026-09-08');
});

test('the prompt carries the round 9 rules', () => {
  for (const rule of [
    'never put a count from one series on another',
    'say what it is a share of',
    'Never state a range, a "since then" span of values',
    'still call kpi_reviews and give what the review shares',
    'lastOneOnOneDaysAgo',
    'oneOnOnesRunBy',
    'sharedWritingEver',
    'never "neither completed nor open"',
    'nor dispute or size them',
    'dueInNext7DaysTasks',
    'sessionsRunLast30Days',
    'missedDeadlinesOutsideTheseDates',
    'applicants (groups_overview)',
    'orgsNotSentThisSurvey',
    'answeredButLeftBlank',
    'When sameChange lists rows',
    'never give a range of days of your own',
    'dreamerStatus',
    'person_dream_history',
    'An entry\'s date is the day it was written',
    // Kept from round 8.
    'do not answer yes or no and do not confirm the question\'s words',
  ]) assert.ok(SYSTEM_PROMPT.includes(rule), `the prompt says: ${rule}`);
});
