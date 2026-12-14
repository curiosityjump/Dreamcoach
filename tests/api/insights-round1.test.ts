/**
 * "Ask the data", evaluation round 1: the tool results now carry what a Director needed to read the answers right.
 * Every expected figure below is worked out by hand from tests/api/insights-fixture.ts plus the additions in `before`
 * (see the comments there). The clock is fixed at 1 Jul 2026 20:00 UTC.
 *  - coach_activity: "not seen in N days" by calendar day (today included), with the day each person was last seen;
 *    paused dreamers with a coach; dreamers seen by someone other than their current coach, by name; a group session
 *    that is live now is not counted as run; a Director who coaches is said to be the Director;
 *  - kpi_overview: the KPI pages' own trend (since the previous value) beside the change since the first value, and
 *    values not logged yet this period; kpi_reviews: each KPI's value now beside the review's record, and who has had no review;
 *  - groups: who came to each session and which members did not; every rating; choice polls in the table;
 *  - compare_cohorts: few people, old latest values, paused people, people who joined recently, the Director's row,
 *    and "counted in each" only when someone really is in two rows;
 *  - person_measure_history and cohort.dreamer_id for one person's own path; compare_surveys: each person's own change;
 *  - the answer check knows the catalog's own counts; the system prompt asks for the wording the graders asked for.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, type DB } from '../../server/db.ts';
import { resetAndSeed } from '../../server/seed.ts';
import type { Viewer } from '../../server/auth.ts';
import * as a from '../../server/insights/analytics.ts';
import { runTool } from '../../server/insights/tools.ts';
import { SYSTEM_PROMPT, catalogFigures, unsupportedNumbers } from '../../server/insights/ask.ts';
import { buildFixture, viewerFor, PRIVATE_TEXT, type Fixture } from './insights-fixture.ts';

const NOW = new Date('2026-07-01T20:00:00.000Z');
let db: DB; let f: Fixture; let real: Viewer; let ctx: a.Ctx; let demoCtx: a.Ctx;
let live = 0; let benWeekly = 0;

/**
 * Added to the base fixture (Ana Cruz coaches Zed, Yara, Xan; Ben Diaz coaches Wilhelmina, Vee; Dana is the Director):
 *  - Xan now has Dana (the Director) as coach. Vee is paused, and joined on 25 Jun.
 *  - Ben ran one-on-ones with Yara (Ana's) on 1 Jun at 22:00 UTC and with Wilhelmina on 2 Jun at 01:00 UTC.
 *  - The Accelerator (Ana facilitates) has a fourth session, "Live one", live since 1 Jul 19:30 with nobody let in yet.
 *    In "Finish line" Xan's rating (8) has no comment, Wilhelmina's request to come in was declined, and a closed
 *    choice poll "What would help?" was answered: Zed and Yara "A quiet hour", Xan "Someone to check in".
 *  - Ben's weekly KPI "Weekly calls" (target 5, higher is better): 3 on 1 Apr, 6 on 1 May, 4 on 1 Jun.
 *  - A completed review of Ana on 15 Apr 12:00, covering "Fixture sessions held" (5 then: off target; 7 now: on target).
 */
before(() => {
  db = openDatabase(':memory:');
  resetAndSeed(db);
  f = buildFixture(db);
  real = viewerFor(db, f.director);
  ctx = { db, viewer: real, now: NOW };
  demoCtx = { db, viewer: viewerFor(db, (db.prepare(`SELECT id FROM users WHERE email = 'director@dreamcoach.demo'`).get() as { id: number }).id), now: NOW };
  const [ana, ben, dana] = [f.coach1, f.coach2, f.director];
  db.prepare('UPDATE dreamers SET coach_user_id = ? WHERE id = ?').run(dana, f.d[2]);
  db.prepare(`UPDATE dreamers SET status = 'paused', joined_on = '2026-06-25' WHERE id = ?`).run(f.d[4]);
  const session = (coach: number, i: number, at: string) => db.prepare(`INSERT INTO coaching_sessions (dreamer_id, coach_user_id, status, occurred_at, completed_at, notes, focus, created_at, updated_at) VALUES (?, ?, 'completed', ?, ?, '', '', ?, ?)`).run(f.d[i], coach, at, at, at, at);
  session(ben, 1, '2026-06-01T22:00:00.000Z');
  session(ben, 3, '2026-06-02T01:00:00.000Z');
  live = Number(db.prepare(`INSERT INTO group_sessions (group_id, title, status, flow, current_step, started_by, started_at, ended_at) VALUES (?, 'Live one', 'live', '[]', 0, ?, '2026-07-01T19:30:00.000Z', NULL)`).run(f.group, ana).lastInsertRowid);
  const finish = f.sessions[2]!;
  db.prepare(`UPDATE group_session_attendees SET rating_comment = '' WHERE session_id = ? AND user_id = ?`).run(finish, f.users[2]);
  db.prepare(`INSERT INTO group_session_attendees (session_id, user_id, status, requested_at) VALUES (?, ?, 'declined', ?)`).run(finish, f.users[3], '2026-05-01T18:05:00.000Z');
  db.prepare('UPDATE group_sessions SET flow = ? WHERE id = ?').run(JSON.stringify([
    { id: 'intro', type: 'content', title: 'Welcome', body: '', startsLocked: false, locked: false },
    { id: 'help', type: 'poll', title: 'What would help?', startsLocked: false, locked: false, poll: { kind: 'single', options: [{ id: 'q', label: 'A quiet hour' }, { id: 'c', label: 'Someone to check in' }, { id: 'i', label: 'An introduction' }], showResults: 'after', anonymous: true, state: 'closed' } },
  ]), finish);
  for (const [i, v] of [[0, 'q'], [1, 'q'], [2, 'c']] as const) db.prepare(`INSERT INTO group_poll_answers (session_id, block_id, user_id, value, answered_at, updated_at) VALUES (?, 'help', ?, ?, ?, ?)`).run(finish, f.users[i], JSON.stringify(v), '2026-05-01T18:30:00.000Z', '2026-05-01T18:30:00.000Z');
  benWeekly = Number(db.prepare(`INSERT INTO kpis (user_id, role, name, description, unit, direction, target, cadence, created_by, created_at, updated_at) VALUES (?, 'coach', 'Weekly calls', '', 'calls', 'up', 5, 'weekly', ?, '2026-03-01T00:00:00.000Z', '2026-03-01T00:00:00.000Z')`).run(ben, ben).lastInsertRowid);
  for (const [day, v] of [['2026-04-01', 3], ['2026-05-01', 6], ['2026-06-01', 4]] as const) db.prepare(`INSERT INTO kpi_entries (kpi_id, value, note, occurred_at, source, created_by, created_at) VALUES (?, ?, '', ?, 'self', ?, ?)`).run(benWeekly, v, `${day}T15:00:00.000Z`, ben, `${day}T15:00:00.000Z`);
  const review = Number(db.prepare(`INSERT INTO kpi_reviews (subject_user_id, director_user_id, status, notes, private_notes, commitments, started_at, completed_at) VALUES (?, ?, 'completed', '', 'REVIEW-PRIVATE-SECRET', '[]', '2026-04-15T11:00:00.000Z', '2026-04-15T12:00:00.000Z')`).run(ana, dana).lastInsertRowid);
  db.prepare(`INSERT INTO kpi_review_items (review_id, kpi_id, comment) VALUES (?, ?, '')`).run(review, f.kpi);
});
after(() => db.close());

const run = (c: a.Ctx, name: string, input: unknown) => { const r = runTool(c, name, input); assert.ok(r.ok, `${name}: ${JSON.stringify(r.forModel)}`); return r; };
const m = (r: { forModel: unknown }) => r.forModel as any;
const row = (out: any, name: string) => out.coaches.find((c: any) => c.name === name);

test('coach activity: calendar-day "not seen", paused dreamers, coach changes by name, live group sessions, the Director', () => {
  const out = run(ctx, 'coach_activity', {});
  const r = m(out);
  // The last 90 days, today included: 3 Apr to 1 Jul. "Not seen in 30 days": nothing from 2 Jun to 1 Jul (30 calendar days).
  assert.deepEqual([r.period.from, r.period.to], ['2026-04-03', '2026-07-01']);
  assert.match(r.notSeenMeans, /from 2026-06-02 to 2026-07-01/);
  const ana = row(r, 'Ana Cruz');
  // Ana ran one completed one-on-one in the period (Zed, 5 May; 1 Jun is still in progress). Her dreamers: Yara and Zed.
  assert.deepEqual([ana.oneOnOnesRun, ana.dreamersSeenNames, ana.dreamersCoachedNow, ana.activeAmongTheirDreamersNow], [1, ['Zed Alphason'], 2, 2]);
  // Yara's last one-on-one was 1 Jun at 22:00 (with Ben): exactly 30 days ago, the day before the window, whatever the
  // time of day (a rolling 30 × 24 hours would have counted it as seen). Zed: 5 May, 57 days ago.
  assert.deepEqual(ana.activeNotSeenInDays, { days: 30, count: 2, people: [
    { name: 'Yara Betancourt', lastSessionOn: '2026-06-01', daysSince: 30, justOutsideTheWindow: true },
    // Round 12: Zed answered the named survey “Fixture: after” on 11 May, after that one-on-one (his own activity).
    { name: 'Zed Alphason', lastSessionOn: '2026-05-05', daysSince: 57, answeredASurveySince: { on: '2026-05-11', survey: 'Fixture: after' } },
  ] });
  // Group sessions: "Finish line" (1 May: 3 let in, ratings 9, 7, 8) has ended; "Live one" is live and not counted.
  assert.deepEqual([ana.groupSessionsFacilitated, ana.groupAttendees, ana.averageAttendancePerGroupSession, ana.groupWrapUpRatings, ana.averageGroupWrapUpRating], [1, 3, 3, 3, 8]);
  assert.deepEqual(ana.groupSessionsLiveNow, [{ group: 'Dream Accelerator: Fixture cohort', title: 'Live one', startedOn: '2026-07-01', letInSoFar: 0 }]);
  // Ben ran two: Yara (Ana's dreamers) and Wilhelmina. Vee is paused: assigned to the coach, not active.
  const ben = row(r, 'Ben Diaz');
  assert.deepEqual([ben.oneOnOnesRun, ben.dreamersSeenNames, ben.dreamersSeenNotCoachedByThemNow, ben.seenNotCoachedByThemNow], [2, ['Wilhelmina Deltoro', 'Yara Betancourt'], 1, [{ name: 'Yara Betancourt', currentCoach: 'Ana Cruz' }]]);
  assert.deepEqual([ben.dreamersCoachedNow, ben.activeAmongTheirDreamersNow, ben.notActiveAmongTheirDreamers, ben.activeNotSeenInDays.count], [2, 1, [{ name: 'Vee Epsilonas', status: 'paused', lastSessionOn: null, noOneOnOneInThoseDays: true }], 0]);
  // Dana is the Director and coaches Xan, who has never had a one-on-one.
  const dana = row(r, 'Dana Fixture');
  assert.deepEqual([dana.role, dana.dreamersCoachedNow, dana.activeNotSeenInDays.people], ['Director', 1, [{ name: 'Xan Gammage', lastSessionOn: null, daysSince: null, answeredASurveySince: { on: '2026-02-03', survey: 'Fixture: before' } }]]); // round 12: his last named survey answer (no one-on-one ever)
  assert.match(r.coachChanges, /Ben Diaz saw Yara Betancourt \(coached by Ana Cruz now\)/);
  const caveats = out.display!.caveats.join(' | ');
  assert.match(caveats, /Dana Fixture is the Director, not a staff coach, and also coaches 1 dreamer\./);
  assert.match(caveats, /Ben Diaz coaches 2, 1 active \(Vee Epsilonas is paused\)/);
  assert.match(caveats, /live now are not counted as run.*“Live one” \(Ana Cruz, started 1 Jul 2026, 0 people let in so far\)/);
  assert.match(caveats, /exactly 30 days ago \(1 Jun 2026\), just outside the window: Yara Betancourt/);
  assert.match(out.display!.method.people, /from 2 Jun 2026 to 1 Jul 2026 \(30 calendar days, today included\)/);
  assert.deepEqual(out.display!.table.rows.map((x) => [x[0], x[3], x[4], x[5]]), [
    ['Ana Cruz', 2, '2: Yara Betancourt (last one-on-one 1 Jun 2026), Zed Alphason (last one-on-one 5 May 2026)', '1 (+1 live now)'],
    ['Ben Diaz', '2 (1 active)', 0, 0],
    ['Dana Fixture (Director)', 1, '1: Xan Gammage (last one-on-one never)', 0],
    // Round 2: team totals as a row of their own (group sessions 1 + 0 + 0), so a sum across coaches is a server figure.
    ['All coaches', null, null, 1],
  ]);
  // In Los Angeles (UTC−7) it is 1 Jul 13:00, and Ben's 2 Jun 01:00 UTC session with Wilhelmina was on 1 Jun there:
  // the Director's own day decides, so she is exactly 30 days out too.
  const la = row(m(run({ db, viewer: { ...real, tzOffsetMin: -420 }, now: NOW }, 'coach_activity', { coach_id: f.coach2 })), 'Ben Diaz');
  assert.deepEqual(la.activeNotSeenInDays.people, [{ name: 'Wilhelmina Deltoro', lastSessionOn: '2026-06-01', daysSince: 30, justOutsideTheWindow: true }]);
  // A period with no coach change says so plainly (Ana ran Zed's 5 May session; nobody else ran any).
  const quiet = m(run(ctx, 'coach_activity', { from: '2026-04-01', to: '2026-05-31' }));
  assert.match(quiet.coachChanges, /^One-on-ones only: in this period \(1 Apr 2026 to 31 May 2026\) every dreamer had their one-on-ones with the coach they have now/);
  assert.ok(quiet.coaches.every((c: any) => c.dreamersSeenNotCoachedByThemNow === 0));
});

test('KPI overview: the pages’ own trend beside the change since the first value, and values not logged this period', () => {
  const out = run(ctx, 'kpi_overview', {});
  const r = m(out);
  // Weekly calls: 3 → 6 → 4. Since the previous value (6): worse. Since the first (3, 1 Apr): better. 4 < 5: off target.
  assert.deepEqual(r.offTargetKpis, ['Ben Diaz: Weekly calls']);
  const calls = r.kpis.find((k: any) => k.kpiId === benWeekly);
  assert.deepEqual([calls.trendSincePreviousValue, calls.previousValue, calls.inPeriod.first, calls.inPeriod.trend, calls.latestMayBeOutOfDate], ['worse', 6, { value: 3, on: '2026-04-01' }, 'better', 'last logged 30 days ago, more than a whole weekly period']);
  assert.deepEqual(out.display!.table.columns, ['Owner', 'KPI', 'Latest', 'Target', 'Status', 'Since previous value', 'First value in period', 'Since first value', 'Values', 'On target in period', 'Last on target']);
  // Round 2: of 3, 6, 4 only 6 (1 May) meets "at least 5".
  assert.deepEqual(out.display!.table.rows.find((x) => x[1] === 'Weekly calls'), ['Ben Diaz', 'Weekly calls', '4 calls (1 Jun 2026)', '≥ 5 calls', 'Off target', 'worse (from 6 calls)', '3 calls (1 Apr 2026)', 'better', 3, '1 of 3', '6 calls (1 May 2026)']);
  // Ana's: 3 → 5 → 7, better both ways, first logged 1 Mar; only 7 meets "at least 6".
  assert.deepEqual(out.display!.table.rows.find((x) => x[1] === 'Fixture sessions held')!.slice(5), ['better (from 5 sessions)', '3 sessions (1 Mar 2026)', 'better', 3, '1 of 3', '7 sessions (1 May 2026)']);
  const caveats = out.display!.caveats.join(' | ');
  assert.match(caveats, /can point different ways for the same KPI/);
  // Both are due on the KPI pages and older than a whole period of their cadence (61 days for a monthly KPI, 30 for a weekly one).
  assert.match(caveats, /Not logged for more than a whole period of their cadence.*Ana Cruz’s “Fixture sessions held” \(last logged 1 May 2026\); Ben Diaz’s “Weekly calls” \(last logged 1 Jun 2026\)/);
  assert.match(out.display!.method.dates, /every value logged, so the first value’s date differs from KPI to KPI/);
});

test('KPI reviews: each KPI now beside the review’s record of its day, and who has had no completed review', () => {
  const out = run(ctx, 'kpi_reviews', {});
  const r = m(out);
  const k = r.reviews[0].kpis[0];
  // On 15 Apr the latest value was 5 (1 Apr), below the target of 6; now it is 7 (1 May).
  assert.deepEqual([k.statusThen, k.now], ['Off target', { latest: { value: 7, on: '2026-05-01' }, status: 'On target' }]);
  // Coaches on the team: Ana (reviewed) and Ben (not). Dana has only the Director view.
  assert.deepEqual(r.coachesWithNoCompletedReview, ['Ben Diaz']);
  assert.match(out.display!.caveats.join(' '), /Since the review: Ana Cruz’s “Fixture sessions held” was off target going into the review \(last value [^)]*\) and is on target now \(7 sessions on 1 May 2026\)/);
  assert.match(out.display!.method.people, /No completed review yet: Ben Diaz\./);
  const one = run(ctx, 'kpi_reviews', { person_id: f.coach1 });
  assert.deepEqual(one.display!.table.columns, ['KPI', 'Before', 'In the review', 'Target', 'Now', 'Since the review', 'Comment']);
  assert.equal(one.display!.table.rows[0]![4], '7 sessions (1 May 2026), on target');
  assert.equal(m(one).coachesWithNoCompletedReview, undefined, 'only asked of the whole team');
  assert.ok(!JSON.stringify(out).includes('REVIEW-PRIVATE-SECRET'));
});

test('groups: who came and which members were not there; every rating; choice polls in the table', () => {
  const g = run(ctx, 'groups_overview', { group_id: f.group });
  const r = m(g);
  // Members: Zed, Yara, Xan, Wilhelmina and Ben Diaz. Wilhelmina asked to come to Finish line and was not let in.
  assert.deepEqual(r.sessions.map((s: any) => [s.title, s.cameNames, s.membersNotThere]), [
    ['Kick-off', ['Yara Betancourt', 'Zed Alphason'], ['Ben Diaz', 'Wilhelmina Deltoro', 'Xan Gammage']],
    ['Midpoint', [], ['Ben Diaz', 'Wilhelmina Deltoro', 'Xan Gammage', 'Yara Betancourt', 'Zed Alphason']],
    ['Finish line', ['Xan Gammage', 'Yara Betancourt', 'Zed Alphason'], ['Ben Diaz', 'Wilhelmina Deltoro']],
    ['Live one', [], ['Ben Diaz', 'Wilhelmina Deltoro', 'Xan Gammage', 'Yara Betancourt', 'Zed Alphason']],
  ]);
  assert.deepEqual(g.display!.table.rows[2], ['Finish line', '1 May 2026', 3, 'Ben Diaz, Wilhelmina Deltoro', 3, 8]);
  // Five ratings over four sessions: small numbers, said even though there are more than three.
  assert.match(g.display!.caveats.join(' '), /Small numbers: 4 sessions and 5 ratings so far/);
  assert.match(g.display!.method.data, /which members were not there/);

  // Round 26 (r26q20): the poll is anonymous to the room, so the table names who chose what only when asked.
  const hidden = run(ctx, 'group_session_feedback', { group_id: f.group, session_id: f.sessions[2] });
  assert.deepEqual(hidden.display!.table.rows.filter((x) => String(x[2]).startsWith('Poll: What would help?')).map((x) => x[1]), ['(anonymous to the room)', '(anonymous to the room)', '—']);
  const fb = run(ctx, 'group_session_feedback', { group_id: f.group, session_id: f.sessions[2], names_for_anonymous_polls: true });
  const fr = m(fb);
  assert.deepEqual(fr.ratingsGiven, [{ session: 'Finish line', on: '2026-05-01', ratings: [
    { name: 'Xan Gammage', rating: 8, leftAComment: false }, { name: 'Yara Betancourt', rating: 7, leftAComment: true }, { name: 'Zed Alphason', rating: 9, leftAComment: true },
  ], average: 8, came: 3, cameButDidNotRate: [], membersNotThere: ['Ben Diaz', 'Wilhelmina Deltoro'] }]);
  assert.deepEqual(fr.polls, [{ session: 'Finish line', poll: 'What would help?', kind: 'single', state: 'closed', opened: true, answered: 3, eligible: 3, average: null, counts: [
    { answer: 'A quiet hour', count: 2, names: ['Yara Betancourt', 'Zed Alphason'] }, { answer: 'Someone to check in', count: 1, names: ['Xan Gammage'] }, { answer: 'An introduction', count: 0, names: [] },
  ] }]);
  // The table now holds every poll figure the answer can quote, and the rating that came without a comment.
  const rows = fb.display!.table.rows.filter((x) => String(x[2]).startsWith('Poll: What would help?') || x[3] === '(no comment)');
  // Round 28 (r28q12): each session's ratings come together, before its polls.
  assert.deepEqual(rows, [
    ['Finish line (1 May 2026)', 'Xan Gammage', 'Rated 8', '(no comment)'],
    ['Finish line (1 May 2026)', 'Yara Betancourt, Zed Alphason', 'Poll: What would help?', 'A quiet hour: 2 of 3'],
    ['Finish line (1 May 2026)', 'Xan Gammage', 'Poll: What would help?', 'Someone to check in: 1 of 3'],
    ['Finish line (1 May 2026)', '—', 'Poll: What would help?', 'An introduction: 0 of 3'],
  ]);
  // The live session shows up in the coach figures as live (above), and in the group as in progress.
  assert.ok(r.sessions.some((s: any) => s.sessionId === live && s.status === 'live'));
});

test('team workload says how many dreamers each person coaches, and the words for the next seven days', () => {
  const w = m(run(ctx, 'team_workload', {}));
  // Ana: Zed and Yara. Ben: Wilhelmina and Vee. Dana: Xan.
  assert.deepEqual(w.people.filter((p: any) => p.personId != null).map((p: any) => [p.name, p.dreamersCoachedNow]), [['Ana Cruz', 2], ['Ben Diaz', 2], ['Dana Fixture', 1]]);
  assert.deepEqual([w.next7Days.from, w.next7Days.to], ['2026-07-01', '2026-07-07']);
  assert.match(w.next7Days.words, /not “this week”/);
});

test('comparing orgs and coaches: few people, old values, paused and new people, the Director, and overlaps only when real', () => {
  const orgs = run(ctx, 'compare_cohorts', { measure: 'satisfaction', by: 'org' });
  const r = m(orgs);
  // Northside: Zed 9 (10 Jun), Yara 5 (20 Apr; her private 10 is not read), Xan 4 (30 Apr), Wilhelmina 8 (1 Feb): mean 6.5, median (5 + 8) / 2 = 6.5.
  const north = r.rows.find((x: any) => x.name === 'Northside Fixture');
  assert.deepEqual([north.peopleWithAValue, north.mean, north.latestValuesDated], [4, 6.5, { oldest: '2026-02-01', newest: '2026-06-10' }]);
  // Older than 30 days before 1 Jul 20:00: everything before 1 Jun 20:00, so all but Zed's.
  assert.deepEqual(north.latestValueOlderThan30Days, ['Yara Betancourt (20 Apr 2026)', 'Xan Gammage (30 Apr 2026)', 'Wilhelmina Deltoro (1 Feb 2026)']);
  const south = r.rows.find((x: any) => x.name === 'Southside Fixture');
  assert.deepEqual([south.peopleWithAValue, south.noValueYet, south.notActiveButCounted], [0, [{ name: 'Vee Epsilonas', joinedOn: '2026-06-25' }], ['Vee Epsilonas (paused)']]);
  assert.deepEqual(orgs.display!.table.rows.find((x) => x[0] === 'Northside Fixture'), ['Northside Fixture', '4 of 4', '6.5', '6.5', '4', '9', '1 Feb 2026 to 10 Jun 2026']);
  const caveats = orgs.display!.caveats.join(' | ');
  assert.match(caveats, /Few people \(5 or fewer with a value\): Northside Fixture \(4\)/);
  assert.match(caveats, /joined recently: Vee Epsilonas \(joined 25 Jun 2026\)/);
  assert.match(caveats, /some are more than 30 days old: Northside Fixture: Yara Betancourt \(20 Apr 2026\)/);
  assert.match(caveats, /Counted although not active now: Southside Fixture: Vee Epsilonas \(paused\)/);
  assert.ok(!/more than one org/.test(caveats), 'nobody is in two orgs');
  // Once Vee is in both orgs, it is said.
  db.prepare('INSERT INTO org_members (org_id, user_id, created_at) VALUES (?, ?, ?)').run(f.org1, f.users[4], '2026-01-01T00:00:00.000Z');
  try {
    assert.match(run(ctx, 'compare_cohorts', { measure: 'satisfaction', by: 'org' }).display!.caveats.join(' '), /1 person belongs to more than one org and is counted in each\./);
  } finally { db.prepare('DELETE FROM org_members WHERE org_id = ? AND user_id = ?').run(f.org1, f.users[4]); }

  // By coach, change first to last: Ana (Zed 4 → 9, Yara 5 → 5): 4.5 → 7.0, +2.5. Dana (Xan 6 → 4): -2.0. Ben: nobody with two values.
  const coaches = run(ctx, 'compare_cohorts', { measure: 'satisfaction', by: 'coach', mode: 'change_first_to_last' });
  assert.deepEqual(coaches.display!.table.rows, [['Ana Cruz', '2 of 2', '4.5', '7.0', '+2.5'], ['Ben Diaz', '0 of 2', null, null, null], ['Dana Fixture (Director)', '1 of 1', '6.0', '4.0', '-2.0']]);
  assert.equal(m(coaches).rows.find((x: any) => x.name === 'Dana Fixture').role, 'Director');
  assert.match(coaches.display!.caveats.join(' '), /Dana Fixture is the Director, not a staff coach/);
  // One coach's dreamers in a measure tool: context, not a judgement of the coach.
  assert.match(run(ctx, 'measure_change', { measure: 'satisfaction', cohort: { coach_id: f.coach1 }, period: { kind: 'first_to_last' } }).display!.caveats.join(' '), /context for a conversation, not a judgement of the coach/);
});

test('one person’s own path: person_measure_history and cohort.dreamer_id', () => {
  // Zed: 4 (20 Feb), 6 (15 Apr), 7 (28 Apr), 9 (10 Jun): three rises, no dip.
  const zed = run(ctx, 'person_measure_history', { dreamer_id: f.d[0], measure: 'satisfaction' });
  const z = m(zed);
  assert.deepEqual([z.name, z.values, z.first, z.latest, z.change, z.lowest, z.highest, z.stepsUp, z.stepsDown, z.path],
    ['Zed Alphason', 4, { on: '2026-02-20', value: 4, from: 'one-on-one, recorded by Ana Cruz' }, { on: '2026-06-10', value: 9, from: 'one-on-one, recorded by Ana Cruz' }, 5, 4, 9, 3, 0, 'rose or held steady at every step, never dipping']);
  assert.deepEqual(zed.display!.table.rows, [['20 Feb 2026', '4', 'One-on-one (Ana Cruz)'], ['15 Apr 2026', '6', 'One-on-one (Ana Cruz)'], ['28 Apr 2026', '7', 'One-on-one (Ana Cruz)'], ['10 Jun 2026', '9', 'One-on-one (Ana Cruz)']]);
  assert.equal(zed.display!.chart!.kind, 'line');
  // Yara: 5 and 5 (her private 10 on 25 Apr is never read). Xan: 6 then 4.
  const yara = m(run(ctx, 'person_measure_history', { dreamer_id: f.d[1], measure: 'satisfaction' }));
  assert.deepEqual([yara.values, yara.path, yara.highest], [2, 'the same at every value', 5]);
  assert.equal(m(run(ctx, 'person_measure_history', { dreamer_id: f.d[2], measure: 'satisfaction' })).path, 'fell or held steady at every step, never rising');
  assert.deepEqual(m(run(ctx, 'person_measure_history', { dreamer_id: f.d[0], measure: 'satisfaction', from: '2026-04-01', to: '2026-04-30' })).history, [{ on: '2026-04-15', value: 6, from: 'one-on-one, recorded by Ana Cruz' }, { on: '2026-04-28', value: 7, from: 'one-on-one, recorded by Ana Cruz' }]);
  assert.match(m(run(ctx, 'person_measure_history', { dreamer_id: f.d[4], measure: 'satisfaction' })).caveats.join(' '), /Vee Epsilonas has no shared satisfaction value/);
  for (const out of [zed, run(ctx, 'person_measure_history', { dreamer_id: f.d[1], measure: 'satisfaction' })]) for (const s of PRIVATE_TEXT) assert.ok(!JSON.stringify(out).includes(s));
  assert.ok(!JSON.stringify(m(run(ctx, 'person_measure_history', { dreamer_id: f.d[1], measure: 'satisfaction' })).history).includes('10'), 'the private 10 is not there');
  // As a cohort filter on the other measure tools.
  assert.deepEqual([m(run(ctx, 'summarize_measure', { measure: 'satisfaction', cohort: { dreamer_id: f.d[0] } })).mean, m(run(ctx, 'summarize_measure', { measure: 'satisfaction', cohort: { dreamer_id: f.d[0] } })).peopleInCohort], [9, 1]);
  // A dreamer of the other realm does not exist here, and the other way round.
  assert.equal(runTool(demoCtx, 'person_measure_history', { dreamer_id: f.d[0], measure: 'satisfaction' }).ok, false);
  assert.equal(runTool(demoCtx, 'summarize_measure', { measure: 'satisfaction', cohort: { dreamer_id: f.d[0] } }).ok, false);
  assert.equal(runTool(ctx, 'person_measure_history', { dreamer_id: 999999, measure: 'satisfaction' }).ok, false);
});

test('the answer check knows the catalog’s own counts (not its ids), and the prompt asks for the right words', () => {
  assert.deepEqual(catalogFigures({ surveys: [{ id: 11, responses: 9, questions: [{ id: 4 }] }], team: [{ id: 19, dreamerCount: 3 }], people: [{ dreamerId: 21 }] }), [9, 3]);
  assert.deepEqual(unsupportedNumbers('9 of the 11 people answered; 21 did not.', 'q', ['{}'], [9]), [11, 21]);
  for (const words of [/never call a target "due"/, /Never assume anyone's gender/, /"in the next 7 days"/, /Before you say the data cannot show something/, /person_measure_history/, /eachPersonsOwnChange/, /Groups of five or fewer people are all small/, /when the Director appears as a coach, say they are the Director/, /value and status now \("now"\)/, /membersNotThere/, /Name every KPI that is off target/]) {
    assert.match(SYSTEM_PROMPT, words);
  }
});
