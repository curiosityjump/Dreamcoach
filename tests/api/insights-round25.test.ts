/**
 * "Ask the data", evaluation round 25. Every expected figure below is worked out by hand from tests/api/insights-fixture.ts
 * plus the additions in `before`. The clock is fixed at Saturday 5 Dec 2026 12:00 UTC (the Director's own day, offset 0).
 *  - coach_activity: coverage over a period on the people active in the programme, with anyone who left part-way set
 *    apart with the day they left, and no "over the line" for them (r25q03);
 *  - kpi_overview: the server's own count and list of KPIs never on target (r25q04);
 *  - kpi_values: the latest step and the one before it, how far inside the target the latest value is, and one
 *    sentence on what span a value covers when the question names a period (r25q05);
 *  - groups_overview (all groups): members not active now, with the day they left, marked in "not there" (r25q13);
 *  - Dream Credits: the month that still counts if a survey is answered now, what is gone for good, months missed
 *    for other reasons, and which surveys count for credits (r25q14, r25q22);
 *  - compare_cohorts: the span median comes with its range (r25q16); a figure no result gives is sent back once;
 *  - person_shared_notes: a neutral title when coaches' notes are in the table (r25q19);
 *  - shared_writing: what a read covers and leaves out, with or without a word search (r25q20);
 *  - the prompt: board facts not world verdicts (r25q10), earlier intakes and the everyone-or-no-one rule (r25q23).
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, type DB } from '../../server/db.ts';
import { resetAndSeed } from '../../server/seed.ts';
import * as a from '../../server/insights/analytics.ts';
import { runTool } from '../../server/insights/tools.ts';
import { SYSTEM_PROMPT, askData } from '../../server/insights/ask.ts';
import { missedOnlyForASurvey, missedForOtherReasons } from '../../server/insights/creditsData.ts';
import { READ_SCOPE_FOR_A_PERSON } from '../../server/insights/sharedText.ts';
import { scriptedModel, toolTurn, callTool, textTurn } from '../../server/insights/fakeModel.ts';
import { displayForPerson, FOR_THE_AI } from '../../server/insights/forPerson.ts';
import type { CreditLedger } from '../../shared/credits.ts';
import { buildFixture, viewerFor, PRIVATE_TEXT, type Fixture } from './insights-fixture.ts';

const NOW = new Date('2026-12-05T12:00:00.000Z');
let db: DB; let f: Fixture; let ctx: a.Ctx;
const ids: Record<string, number> = {};
let programName = '';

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
 *  - Wilhelmina left the programme: dreamer status dropped, her enrolment dropped on 12 Nov 2026 (left the company).
 *    Her last one-on-one (with Ben) was 15 Oct 2026, 51 days before 5 Dec.
 *  - One-on-ones in November: Zed (Ana) 5 Nov, Yara (Ana) 10 Nov, Vee (Ben) 18 Nov. Xan has never had one.
 *  - KPIs: Ana's "R25 never A" (higher is better, target 10): 4, 6, never on target; Ben's "R25 never B" (lower is
 *    better, target 2): 5, 4, never on target; Ana's "R25 met once" (target 5): 6, then 3 (off target now, met
 *    before); Ben's "R25 days" (lower is better, target 7): 6 (3 Sep), 7 (4 Oct), 5 (3 Nov), 6 (1 Dec).
 *  - Group "R25 circle" (Ben): members Zed and Wilhelmina; Session A on 1 Sep (both there), Session B on 15 Sep (Zed only).
 */
before(() => {
  db = openDatabase(':memory:');
  resetAndSeed(db);
  f = buildFixture(db);
  ctx = { db, viewer: viewerFor(db, f.director), now: NOW };
  const [ana, ben] = [f.coach1, f.coach2];
  const program = (db.prepare('SELECT program_id FROM dreamers WHERE id = ?').get(f.d[0]) as { program_id: number }).program_id;
  programName = (db.prepare('SELECT name FROM programs WHERE id = ?').get(program) as { name: string }).name;

  // Wilhelmina left the programme on 12 Nov.
  db.prepare(`UPDATE dreamers SET status = 'dropped' WHERE id = ?`).run(f.d[3]);
  db.prepare(`INSERT INTO program_enrollments (user_id, program_id, status, started_on, ended_on, drop_reason, drop_note, credits_on, created_by, created_at, updated_at) VALUES (?, ?, 'dropped', '2026-01-05', '2026-11-12', 'left_company', '', 0, ?, ?, ?)`).run(f.users[3], program, f.director, at('2026-01-05'), at('2026-11-12'));

  const oneOnOne = (d: number, coach: number, day: string) => db.prepare(`INSERT INTO coaching_sessions (dreamer_id, coach_user_id, status, occurred_at, completed_at, notes, focus, created_at, updated_at) VALUES (?, ?, 'completed', ?, ?, '', '', ?, ?)`).run(d, coach, at(day), at(day, '16:00:00'), at(day), at(day));
  oneOnOne(f.d[3]!, ben, '2026-10-15');
  oneOnOne(f.d[0]!, ana, '2026-11-05'); oneOnOne(f.d[1]!, ana, '2026-11-10'); oneOnOne(f.d[4]!, ben, '2026-11-18');

  const kpi = (owner: number, name: string, direction: string, target: number | null, values: [string, number][]) => {
    const id = Number(db.prepare(`INSERT INTO kpis (user_id, role, name, description, unit, direction, target, cadence, created_by, created_at, updated_at) VALUES (?, 'coach', ?, '', ?, ?, ?, 'monthly', ?, ?, ?)`).run(owner, name, name === 'R25 days' ? 'days' : 'sessions', direction, target, owner, at('2026-08-30'), at('2026-08-30')).lastInsertRowid);
    for (const [day, v] of values) db.prepare(`INSERT INTO kpi_entries (kpi_id, value, note, occurred_at, source, created_by, created_at) VALUES (?, ?, '', ?, 'self', ?, ?)`).run(id, v, at(day), owner, at(day));
    return id;
  };
  kpi(ana, 'R25 never A', 'up', 10, [['2026-10-01', 4], ['2026-11-01', 6]]);
  kpi(ben, 'R25 never B', 'down', 2, [['2026-10-01', 5], ['2026-11-01', 4]]);
  kpi(ana, 'R25 met once', 'up', 5, [['2026-10-01', 6], ['2026-11-01', 3]]);
  ids.days = kpi(ben, 'R25 days', 'down', 7, [['2026-09-03', 6], ['2026-10-04', 7], ['2026-11-03', 5], ['2026-12-01', 6]]);

  const g = Number(db.prepare(`INSERT INTO groups (name, kind, description, facilitator_user_id, accepting, flow, is_demo, created_at) VALUES ('R25 circle', 'circle', '', ?, 0, '[]', 0, ?)`).run(ben, at('2026-08-01')).lastInsertRowid);
  for (const u of [f.users[0]!, f.users[3]!]) db.prepare(`INSERT INTO group_members (group_id, user_id, status, note, applied_at, decided_at) VALUES (?, ?, 'member', '', ?, ?)`).run(g, u, at('2026-08-02'), at('2026-08-03'));
  const session = (title: string, day: string, who: number[]) => {
    const sid = Number(db.prepare(`INSERT INTO group_sessions (group_id, title, status, flow, current_step, started_by, started_at, ended_at) VALUES (?, ?, 'ended', '[]', 0, ?, ?, ?)`).run(g, title, ben, at(day, '18:00:00'), at(day, '19:00:00')).lastInsertRowid);
    for (const u of who) db.prepare(`INSERT INTO group_session_attendees (session_id, user_id, status, requested_at, decided_at, was_in) VALUES (?, ?, 'approved', ?, ?, 1)`).run(sid, u, at(day, '18:00:00'), at(day, '18:01:00'));
  };
  session('Session A', '2026-09-01', [f.users[0]!, f.users[3]!]);
  session('Session B', '2026-09-15', [f.users[0]!]);
});
after(() => db.close());

test('r25q03: coach_activity counts coverage over the people active in the programme and sets apart someone who left part-way', () => {
  const out = run(ctx, 'coach_activity', { from: '2026-11-01', to: '2026-11-30' });
  const r = m(out);
  const cov = r.lastOneOnOneOfEveryoneWithACoach.coverageInThisPeriod;
  // Active with a coach: Zed, Yara, Xan (Ana) and Vee (Ben) = 4. In November: Zed, Yara, Vee = 3; Xan none (never had one).
  assert.deepEqual([cov.activeInTheProgrammeWithACoach, cov.hadAOneOnOne, cov.hadNone], [4, 3, 1]);
  assert.deepEqual(cov.activeWithNone, [{ name: 'Xan Gammage', coach: 'Ana Cruz', lastOneOnOneOn: null, daysSince: null }]);
  // Wilhelmina left on 12 Nov, inside 1 to 30 Nov: not counted, with the day and reason.
  assert.deepEqual(cov.notCountedLeftDuringThePeriod, [{ name: 'Wilhelmina Deltoro', leftTheProgrammeOn: '2026-11-12', words: `12 Nov 2026 from ${programName}, left the company`, oneOnOnesInPeriod: 0 }]);
  assert.equal(cov.words, `From 1 Nov 2026 to 30 Nov 2026, 3 of the 4 people active in the programme now and with a coach had a one-on-one; 1 had none: Xan Gammage (coached by Ana Cruz; last one-on-one none yet). Not counted: Wilhelmina Deltoro left the programme on 12 Nov 2026 from ${programName}, left the company, part-way through this period.`);
  assert.match(cov.howToUse, /never in the list of people who had none or slipped through/);
  // The not-active caveat says she left, and her 15 Oct one-on-one (51 days before 5 Dec) is not called over a line.
  const ben = r.coaches.find((c: any) => c.name === 'Ben Diaz');
  assert.deepEqual(ben.notActiveAmongTheirDreamers[0].leftTheProgramme, { endedOn: '2026-11-12', program: programName, reason: 'left the company', words: `12 Nov 2026 from ${programName}, left the company` });
  const cav = out.display!.caveats.find((c) => c.startsWith('Not every coach’s dreamers are all active'))!;
  assert.equal(cav, `Not every coach’s dreamers are all active: Ben Diaz coaches 2, 1 active (Wilhelmina Deltoro is dropped: left the programme on 12 Nov 2026 from ${programName}, left the company): Wilhelmina Deltoro’s last one-on-one was 15 Oct 2026, 51 days ago, before they left the programme.`);
  assert.ok(!out.display!.caveats.some((c) => /Wilhelmina[^.]*-day line/.test(c)));
  assert.ok(out.display!.caveats.includes(cov.words));
  plainForPerson(out);
  noPrivate(out);
  assert.match(SYSTEM_PROMPT, /open instead with coverageInThisPeriod/);
  assert.match(SYSTEM_PROMPT, /is not someone who went without or slipped through/);
});

test('r25q04: kpi_overview counts and lists the KPIs never on target', () => {
  const out = run(ctx, 'kpi_overview', {});
  const r = m(out);
  // Fixture sessions held met its target at 7; R25 met once met it at 6; R25 days has met its target. Never met: R25 never A
  // (4, 6 against 10) and R25 never B (5, 4 against 2 or fewer). Off target: never A, never B, met once (3 < 5) = 3.
  assert.equal(r.neverOnTarget.count, 2);
  assert.deepEqual([...r.neverOnTarget.kpis].sort(), ['Ana Cruz’s “R25 never A”', 'Ben Diaz’s “R25 never B”']);
  assert.deepEqual([r.neverOnTarget.offTargetAndNeverMet.count, r.neverOnTarget.offTargetAndNeverMet.ofOffTarget], [2, 3]);
  assert.match(r.neverOnTarget.howToUse, /never count lastOnTarget fields yourself/);
  assert.ok(out.display!.caveats.some((c) => /^2 KPIs have never been on target in the values logged: /.test(c)));
  plainForPerson(out);
});

test('r25q05: kpi_values gives the latest step, the one before, how far inside the target, and the period sentence', () => {
  const r = m(run(ctx, 'kpi_values', { kpi_id: ids.days }));
  // 6 (3 Sep), 7 (4 Oct), 5 (3 Nov), 6 (1 Dec), lower is better: latest step 5 → 6 (+1, worse); before it 7 → 5 (−2, better).
  assert.deepEqual(r.lastSteps.latestStep, { from: 5, fromOn: '2026-11-03', to: 6, toOn: '2026-12-01', change: 1, movement: 'up', direction: 'worse' });
  assert.deepEqual(r.lastSteps.stepBeforeTheLatest, { from: 7, fromOn: '2026-10-04', to: 5, toOn: '2026-11-03', change: -2, movement: 'down', direction: 'better' });
  assert.match(r.lastSteps.words, /“went up again”/);
  // 6 against a target of 7 or fewer: 1 day inside it.
  assert.deepEqual([r.latestInsideTheTarget.insideBy, r.latestInsideTheTarget.words], [1, '6 days is 1 day under the target of 7 days (lower is better), so on target.']);
  assert.match(r.periodWordsInTheQuestion, /only the day each value was logged is recorded/);
  assert.match(r.periodWordsInTheQuestion, /1 Dec 2026/);
  assert.match(r.spanOfAValue, /beyond the one sentence periodWordsInTheQuestion asks for/);
});

test('r25q13: groups_overview for every group names members not active now, with the day they left', () => {
  const out = run(ctx, 'groups_overview', {});
  const g = m(out).groups.find((x: any) => x.name === 'R25 circle');
  assert.deepEqual(g.membersNotActiveNow, [{ name: 'Wilhelmina Deltoro', status: 'dropped', leftTheProgrammeOn: '2026-11-12', leftTheProgramme: `12 Nov 2026 from ${programName}, left the company` }]);
  // Session B (15 Sep): Wilhelmina not there, and she is not active now.
  assert.deepEqual(g.membersNotThereBySession, [{ session: 'Session B', on: '2026-09-15', membersNotThere: ['Wilhelmina Deltoro'], ofWhomNotActiveNow: ['Wilhelmina Deltoro'] }]);
  assert.ok(out.display!.caveats.some((c) => c.startsWith('Members not active now: ') && c.includes(`R25 circle: Wilhelmina Deltoro (dropped, left the programme on 12 Nov 2026 from ${programName}, left the company)`)));
  // The one-group look-up says the same.
  const one = run(ctx, 'groups_overview', { group_id: g.groupId });
  assert.ok(one.display!.caveats.includes(`Not active now: Wilhelmina Deltoro (dropped, left the programme on 12 Nov 2026 from ${programName}, left the company).`));
  assert.deepEqual(m(one).membersNotActiveNow, g.membersNotActiveNow);
  plainForPerson(out);
});

test('r25q14/r25q22: a survey still open: the month that still counts if answered now, and what is gone for good', () => {
  const month = (month: string, state: string, reasons?: { noOneOnOne: boolean; noEvent: boolean; outstandingSurveys: string[] }) => ({ month, index: 1, state, amount: state === 'missed' ? 0 : 200, availableFrom: null, checks: {}, ...(reasons ? { reasons } : {}) });
  const survey = (...t: string[]) => ({ noOneOnOne: false, noEvent: false, outstandingSurveys: t });
  // Aug to Nov held up only by the Mid survey, still open: 800 not counted so far; answered now, Nov (the latest) counts,
  // so 200 can still come back and 3 x 200 = 600 are gone for good.
  const open = missedOnlyForASurvey({ buckets: [{ months: ['2026-08', '2026-09', '2026-10', '2026-11'].map((x) => month(x, 'missed', survey('Mid'))) }], blockingSurveys: [{ surveyId: 1, title: 'Mid', sentAt: '' }] } as unknown as CreditLedger)!;
  assert.deepEqual([open.notCountedSoFar, open.recoverableIfAnsweredNow, open.goneForGood], [800, { months: ['2026-11'], credits: 200 }, 600]);
  // Two runs (Apr–May on Start, Aug–Sep on Mid), both open: May and Sep can still count (400); Apr and Aug are gone (400).
  const two = missedOnlyForASurvey({ buckets: [{ months: [month('2026-04', 'missed', survey('Start')), month('2026-05', 'missed', survey('Start')), month('2026-08', 'missed', survey('Mid')), month('2026-09', 'missed', survey('Mid'))] }], blockingSurveys: [{ title: 'Start' }, { title: 'Mid' }] } as unknown as CreditLedger)!;
  assert.deepEqual([two.recoverableIfAnsweredNow, two.goneForGood], [{ months: ['2026-05', '2026-09'], credits: 400 }, 400]);
  // Runs join through a shared survey: Jun (A, B) and Jul (B) are one run; Aug (C) another. Only C is still open, so only Aug.
  const joined = missedOnlyForASurvey({ buckets: [{ months: [month('2026-06', 'missed', survey('A', 'B')), month('2026-07', 'missed', survey('B')), month('2026-08', 'missed', survey('C'))] }], blockingSurveys: [{ title: 'C' }] } as unknown as CreditLedger)!;
  assert.deepEqual([joined.recoverableIfAnsweredNow, joined.goneForGood], [{ months: ['2026-08'], credits: 200 }, 400]);
  // A month with no group session or event is missed for another reason: 200, said with why.
  assert.deepEqual(missedForOtherReasons({ buckets: [{ months: [month('2026-06', 'missed', { noOneOnOne: false, noEvent: true, outstandingSurveys: [] }), month('2026-07', 'missed', survey('Mid')), month('2026-08', 'earned')] }] } as unknown as CreditLedger),
    { months: [{ month: '2026-06', why: 'no group session or event', credits: 200 }], monthCount: 1, credits: 200 });
  assert.match(SYSTEM_PROMPT, /call those credits "not counted so far", never "lost"/);
  assert.match(SYSTEM_PROMPT, /also give monthsMissedForOtherReasons/);
  assert.match(SYSTEM_PROMPT, /every counted survey answered before the month ends/);
});

test('r25q14: dream_credits says which surveys count for Dream Credits', () => {
  const titles = (db.prepare('SELECT id, title FROM surveys WHERE id IN (?, ?) ORDER BY id').all(f.surveyA, f.surveyB) as { id: number; title: string }[]);
  db.prepare(`UPDATE surveys SET settings = json_set(COALESCE(settings, '{}'), '$.countsForCredits', json('true')) WHERE id = ?`).run(f.surveyA);
  try {
    const r = m(run(ctx, 'dream_credits', {}));
    assert.ok(r.surveysForDreamCredits.count.includes(titles.find((x) => x.id === f.surveyA)!.title));
    assert.ok(r.surveysForDreamCredits.doNotCount.includes(titles.find((x) => x.id === f.surveyB)!.title));
    assert.ok(!r.surveysForDreamCredits.count.includes(titles.find((x) => x.id === f.surveyB)!.title));
  } finally {
    db.prepare(`UPDATE surveys SET settings = json_remove(settings, '$.countsForCredits') WHERE id = ?`).run(f.surveyA);
  }
});

test('r25q16: a figure no result gives is sent back once, and the answer that comes back is shown', async () => {
  const model = scriptedModel([
    toolTurn(callTool('kpi_values', { kpi_id: ids.days })),
    textTurn('The values are typically about 200 to 220 days apart.'),
    textTurn('The latest value is 6 days, logged on 1 Dec 2026, inside the target of 7 days.'),
  ]);
  const ans = await askData(db, ctx.viewer, model, { question: 'How is the R25 days KPI doing?' }, { now: NOW });
  assert.equal(ans.answer, 'The latest value is 6 days, logged on 1 Dec 2026, inside the target of 7 days.');
  const recheck = JSON.stringify(model.requests[2]!.messages.at(-1)!.content);
  assert.match(recheck, /it mentions 200, 220, which are not among the figures the results give/);
  assert.match(recheck, /never make a range around it/);
  assert.ok(!ans.notes.some((n) => /not among the figures/.test(n)), ans.notes.join(' | '));
  assert.match(SYSTEM_PROMPT, /never a range you made around a single figure/);
});

test('r25q19/r25q20: person_shared_notes titles a table with coaches’ notes neutrally; shared_writing says what it covers', () => {
  // Zed has one-on-ones with Ana's notes: the table is not titled "Shared by Zed".
  const notes = run(ctx, 'person_shared_notes', { dreamer_id: f.d[0] });
  assert.equal(notes.display!.title, 'Zed Alphason: shared writing, with coaches’ one-on-one notes and intention items');
  noPrivate(notes);
  // A period read with no word search still says what it covers and what it leaves out.
  const read = run(ctx, 'shared_writing', { cohort: {}, from: '2026-01-01' });
  const r = m(read);
  assert.match(r.searchedSources, /Not searched: survey answers/);
  assert.deepEqual(r.notCovered, ['survey free-text answers', 'group session poll answers (anonymous polls give unnamed answers)', 'wrap-up rating comments at group sessions', 'group application notes (read with groups_overview for people still waiting to join, and person_overview for one person)', 'coaches’ one-on-one notes']);
  // Application notes are read where they belong (DECISIONS #172): the words say where, never that they are unread.
  assert.match(r.notCoveredWords, /For what applicants or one person wrote when applying to a group, use groups_overview or person_overview/);
  assert.match(r.notCoveredWords, /covers only the written entries read here/);
  assert.match(r.periodRead.words, /give every near-theme entry you find \(or none\), never a selection/);
  assert.ok(read.display!.caveats.includes(READ_SCOPE_FOR_A_PERSON));
  // With a search, the same scope line for a person.
  assert.ok(run(ctx, 'shared_writing', { cohort: {}, search: ['bakery'] }).display!.caveats.includes(READ_SCOPE_FOR_A_PERSON));
  plainForPerson(read);
  noPrivate(read);
});

test('r25q10/r25q23: the prompt keeps board facts apart from the world, and drop-out answers even-handed', () => {
  assert.match(SYSTEM_PROMPT, /never into a verdict about it in other words \("isn't fully booked yet"/);
  // Task comments are read now (DECISIONS #172), but a comment saying something happened is still someone's words that day.
  assert.match(SYSTEM_PROMPT, /A comment or description that says something happened \("booked", "paid"\) is still what someone wrote on the board on that day: give it attributed and dated beside the board facts, never as your own confirmation\./);
  assert.match(SYSTEM_PROMPT, /mention an earlier intake at most as "there is an earlier intake, but it is not compared here"/);
  assert.match(SYSTEM_PROMPT, /\("has shared nothing in writing", "no entries", "no check-ins", "no survey answers"\): give it for everyone you list or for no one/);
  const read = m(run(ctx, 'shared_writing', { cohort: {}, from: '2026-11-01' }));
  // Nobody in the fixture shared anything from 1 Nov, so the people who shared nothing come with the even-handed rule.
  assert.match(read.sharedNothingInLeavingOrAbsenceAnswers, /do not name only the people who shared nothing/);
});
