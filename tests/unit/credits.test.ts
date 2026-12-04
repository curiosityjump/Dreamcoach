import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CREDIT_CAP_PER_PROGRAM, MONTHLY_WITHDRAWAL_LIMIT, alignedProgramDates, blockingSurveyText, checkRequestAmount, computeCreditLedger,
  expiryMonthOf, expirySignalText, monthReasonForDirector, nextCountPeriods, monthReasonForDreamer, programMonths, quickReference,
  type LedgerAdjustment, type LedgerEnrollment, type LedgerInput, type LedgerMonth, type LedgerProgram, type LedgerRequest, type LedgerSurvey,
} from '../../shared/credits.ts';
import { addMonths, monthRange, zoneAt } from '../../shared/zone.ts';

/* ---------- fixture helpers ---------- */

const P2026: LedgerProgram = { id: 1, name: 'Employee Dream Series 2026', startsOn: '2026-01-01', endsOn: '2026-10-31' };
/** Noon Eastern on the given day of a month. */
const on = (month: string, day = 15, hour = 12) => zoneAt(new Date(`${month}-${String(day).padStart(2, '0')}T00:00:00Z`), hour);
const every = (from: string, to: string, day = 15) => monthRange(from, to).map((m) => on(m, day));

function enr(over: Partial<LedgerEnrollment> = {}): LedgerEnrollment {
  return { id: 1, programId: 1, status: 'enrolled', startedOn: '2026-01-01', endedOn: null, creditsOn: true, creditsFromMonth: null, creditsOnAt: '2026-01-01T15:00:00.000Z', creditsOffAt: null, ...over };
}
function survey(id: number, title: string, sentAt: string, firstSubmittedAt: string | null): LedgerSurvey {
  return { surveyId: id, title, sentAt, firstSubmittedAt };
}
let adjId = 100;
function adj(over: Partial<LedgerAdjustment>): LedgerAdjustment {
  return { id: adjId++, programId: 1, kind: 'add', month: null, amount: 0, reason: '', reasonVisible: false, createdAt: '2026-01-02T15:00:00.000Z', undoneAt: null, ...over };
}
let reqId = 1;
function req(amount: number, status: LedgerRequest['status'], createdAt: string): LedgerRequest {
  return { id: reqId++, amount, status, createdAt, month: createdAt.slice(0, 7) };
}
function ledger(over: Partial<LedgerInput> & { now: string }): ReturnType<typeof computeCreditLedger> {
  return computeCreditLedger({
    programs: [P2026],
    enrollments: [enr()],
    oneOnOnes: every('2026-01', '2026-12'),
    events: every('2026-01', '2026-12', 20),
    surveys: [],
    adjustments: [],
    requests: [],
    ...over,
  });
}
const states = (ms: LedgerMonth[]) => Object.fromEntries(ms.map((m) => [m.month, m.state]));
const month = (l: ReturnType<typeof computeCreditLedger>, m: string, programId = 1) => l.buckets.find((b) => b.programId === programId)!.months.find((x) => x.month === m)!;

/* ---------- program periods ---------- */

test('program periods, aligned dates and the expiry month', () => {
  assert.deepEqual(alignedProgramDates('2026-01'), { startsOn: '2026-01-01', endsOn: '2026-10-31' });
  assert.deepEqual(alignedProgramDates('2026-04', 10), { startsOn: '2026-04-01', endsOn: '2027-01-31' });
  assert.deepEqual(alignedProgramDates('2027-12', 3), { startsOn: '2027-12-01', endsOn: '2028-02-29' });
  assert.equal(programMonths('2026-01-01', '2026-10-31').length, 10);
  // An unaligned program counts every month it touches.
  assert.deepEqual(programMonths('2026-01-20', '2026-03-02'), ['2026-01', '2026-02', '2026-03']);
  // The owner's example: a program ending October 2026 expires at the end of October 31, 2027 (ET).
  assert.equal(expiryMonthOf('2026-10-31'), '2027-10');
  const l = ledger({ now: '2026-12-04T15:00:00.000Z' });
  assert.equal(l.buckets[0]!.expiresAt, '2027-11-01T03:59:59.999Z');
  assert.equal(l.buckets[0]!.expiresOn, '2027-10-31');
});

/* ---------- month states ---------- */

test('a clean program earns 200 a month, 2,000 in all, usable the month after', () => {
  const l = ledger({ now: '2026-12-04T15:00:00.000Z' });
  const b = l.buckets[0]!;
  assert.deepEqual(Object.values(states(b.months)), Array(10).fill('earned'));
  assert.equal(b.accrued, 2000);
  assert.deepEqual(b.months.map((m) => m.availableFrom), monthRange('2026-02', '2026-11'));
  assert.deepEqual(l.totals, { availableNow: 2000, comingLater: 0, earned: 2000, used: 0, held: 0, expired: 0, forfeited: 0 });
  assert.equal(l.creditsOn, true);
  assert.equal(l.expiry, null, '11 months left for 5 months of requests: no signal yet');
  assert.deepEqual(l.blockingSurveys, [], 'the program is over');
});

test('current month is in progress with live checks; later months are upcoming; nothing is usable before the month ends', () => {
  const l = ledger({ now: on('2026-04', 10), oneOnOnes: every('2026-01', '2026-03'), events: [...every('2026-01', '2026-03', 20), on('2026-04', 2)] });
  const s = states(l.buckets[0]!.months);
  assert.deepEqual([s['2026-03'], s['2026-04'], s['2026-05'], s['2026-10']], ['earned', 'in_progress', 'upcoming', 'upcoming']);
  const apr = month(l, '2026-04');
  assert.deepEqual([apr.checks.oneOnOnes, apr.checks.events, apr.checks.outstandingSurveys], [0, 1, []]);
  assert.equal(apr.amount, 0);
  assert.match(monthReasonForDreamer(apr), /one-on-one still to come; group session or event done; surveys done/);
  assert.equal(l.totals.availableNow, 600);
});

test('each requirement on its own makes a month missed, with reasons', () => {
  const l = ledger({
    now: '2026-12-04T15:00:00.000Z',
    oneOnOnes: every('2026-01', '2026-12').filter((t) => !t.startsWith('2026-02')),
    events: every('2026-01', '2026-12', 20).filter((t) => !t.startsWith('2026-03')),
    surveys: [survey(1, 'Intake survey', on('2026-04', 2), on('2026-05', 3))],
  });
  assert.deepEqual(month(l, '2026-02').reasons, { noOneOnOne: true, noEvent: false, outstandingSurveys: [] });
  assert.deepEqual(month(l, '2026-03').reasons, { noOneOnOne: false, noEvent: true, outstandingSurveys: [] });
  // April was missed only because of the survey, so it is granted late once the survey was done in May.
  assert.equal(month(l, '2026-04').state, 'earned_late');
  assert.equal(month(l, '2026-05').state, 'earned');
  assert.equal(l.buckets[0]!.accrued, 1600);
});

test('a session at 11:30pm ET on the 31st counts for that month', () => {
  const late = '2026-11-01T03:30:00.000Z'; // Oct 31, 11:30pm EDT
  const l = ledger({ now: '2026-12-04T15:00:00.000Z', oneOnOnes: [...every('2026-01', '2026-09'), late] });
  assert.equal(month(l, '2026-10').state, 'earned');
  const early = '2026-10-01T03:30:00.000Z'; // Sep 30, 11:30pm EDT: September, not October
  const l2 = ledger({ now: '2026-12-04T15:00:00.000Z', oneOnOnes: [...every('2026-01', '2026-09'), early] });
  assert.equal(month(l2, '2026-10').state, 'missed');
});

test('a survey submitted at 11:30pm ET on the last day is done in time; at 12:30am it is late', () => {
  const s = (done: string) => [survey(1, 'Midpoint survey', on('2026-05', 4), done)];
  assert.equal(month(ledger({ now: '2026-12-04T15:00:00.000Z', surveys: s('2026-06-01T03:30:00.000Z') }), '2026-05').state, 'earned');
  const l = ledger({ now: '2026-12-04T15:00:00.000Z', surveys: s('2026-06-01T04:30:00.000Z') });
  assert.equal(month(l, '2026-05').state, 'earned_late');
  assert.equal(month(l, '2026-05').availableFrom, '2026-06');
});

/* ---------- the retroactive rule ---------- */

test("owner's example: Midpoint outstanding Jan-Mar, done Apr 10 -> only March is earned late, usable from April", () => {
  const surveys = [survey(7, 'Midpoint survey', on('2026-01', 5), on('2026-04', 10))];
  const l = ledger({ now: on('2026-05', 15), surveys });
  const s = states(l.buckets[0]!.months);
  assert.deepEqual([s['2026-01'], s['2026-02'], s['2026-03'], s['2026-04'], s['2026-05']], ['missed', 'missed', 'earned_late', 'earned', 'in_progress']);
  const mar = month(l, '2026-03');
  assert.equal(mar.amount, 200);
  assert.equal(mar.availableFrom, '2026-04');
  assert.deepEqual(mar.late?.surveys, ['Midpoint survey']);
  assert.equal(monthReasonForDreamer(mar), 'Counted once your Midpoint survey was done.');
  assert.match(monthReasonForDirector(mar), /^Counted after a late survey \(Midpoint survey, done April 10, 2026\)$/);
  assert.deepEqual(month(l, '2026-01').reasons, { noOneOnOne: false, noEvent: false, outstandingSurveys: ['Midpoint survey'] });
  assert.equal(l.buckets[0]!.accrued, 400);

  // Before it is done: nothing is granted, April is in progress and the survey is blocking.
  const before = ledger({ now: on('2026-04', 5), surveys });
  assert.deepEqual(Object.values(states(before.buckets[0]!.months)).slice(0, 4), ['missed', 'missed', 'missed', 'in_progress']);
  assert.deepEqual(month(before, '2026-04').checks.outstandingSurveys, [{ surveyId: 7, title: 'Midpoint survey' }]);
  assert.deepEqual(before.blockingSurveys.map((b) => b.title), ['Midpoint survey']);
  assert.equal(before.totals.earned, 0);
});

test('a never-finished survey costs every month after it; nothing is granted', () => {
  const l = ledger({ now: '2026-12-04T15:00:00.000Z', surveys: [survey(7, 'Midpoint survey', on('2026-05', 4), null)] });
  const s = states(l.buckets[0]!.months);
  assert.deepEqual(monthRange('2026-05', '2026-10').map((m) => s[m]), Array(6).fill('missed'));
  assert.equal(l.buckets[0]!.accrued, 800);
});

test('a late month is usable from the month the survey was done when that is later than the month after', () => {
  // January missed only for the survey; February also had no one-on-one; survey done March 10.
  const l = ledger({
    now: on('2026-04', 15),
    oneOnOnes: every('2026-01', '2026-12').filter((t) => !t.startsWith('2026-02')),
    surveys: [survey(1, 'Intake survey', on('2026-01', 5), on('2026-03', 10))],
  });
  assert.equal(month(l, '2026-01').state, 'earned_late');
  assert.equal(month(l, '2026-01').availableFrom, '2026-03');
  assert.equal(month(l, '2026-02').state, 'missed', 'not survey-only, so never granted');
  assert.equal(month(l, '2026-03').state, 'earned');
});

test('two separate retro groups each grant their own latest month', () => {
  const l = ledger({
    now: '2026-12-04T15:00:00.000Z',
    surveys: [survey(1, 'Intake survey', on('2026-01', 5), on('2026-03', 5)), survey(2, 'Midpoint survey', on('2026-05', 5), on('2026-08', 2))],
  });
  const s = states(l.buckets[0]!.months);
  assert.deepEqual(monthRange('2026-01', '2026-10').map((m) => s[m]), ['missed', 'earned_late', 'earned', 'earned', 'missed', 'missed', 'earned_late', 'earned', 'earned', 'earned']);
  assert.equal(month(l, '2026-02').availableFrom, '2026-03');
  assert.equal(month(l, '2026-07').availableFrom, '2026-08');
});

test('overlapping surveys make one episode: its latest month earns once every survey in it is done', () => {
  // A: sent Jan, done Mar 3. B: sent Feb, done Apr 2. Jan owes A; Feb owes A and B; Mar owes B: one episode.
  const l = ledger({
    now: on('2026-06', 15),
    surveys: [survey(1, 'Intake survey', on('2026-01', 5), on('2026-03', 3)), survey(2, 'Pulse survey', on('2026-02', 5), on('2026-04', 2))],
  });
  const s = states(l.buckets[0]!.months);
  assert.deepEqual(['2026-01', '2026-02', '2026-03', '2026-04'].map((m) => s[m]), ['missed', 'missed', 'earned_late', 'earned']);
  assert.equal(month(l, '2026-03').availableFrom, '2026-04');
  assert.equal(monthReasonForDreamer(month(l, '2026-03')), 'Counted once your Intake survey and Pulse survey were done.');
});

test('retroactive credit never depends on the order the surveys were done in', () => {
  // Review case: Intake outstanding from Jan, Midpoint sent Mar 2; both done in early April, in either order.
  const run = (intakeDay: number, midDay: number) => ledger({
    now: on('2026-06', 15),
    surveys: [survey(1, 'Intake', on('2026-01', 2), on('2026-04', intakeDay)), survey(2, 'Midpoint', on('2026-03', 2), on('2026-04', midDay))],
  });
  for (const l of [run(1, 2), run(2, 1)]) {
    assert.deepEqual(['2026-01', '2026-02', '2026-03'].map((m) => month(l, m).state), ['missed', 'missed', 'earned_late']);
    assert.equal(l.buckets[0]!.accrued, 600, "Mar (late) + Apr + May, whichever survey was done first");
  }
  // A survey still open keeps the whole episode waiting, even for months only the other survey held up.
  const half = ledger({ now: on('2026-06', 15), surveys: [survey(1, 'Intake', on('2026-01', 2), on('2026-04', 1)), survey(2, 'Midpoint', on('2026-03', 2), null)] });
  assert.ok(half.buckets[0]!.months.every((m) => m.state !== 'earned_late'));
  // One survey whose missed months are split by a month missed for another reason is still one episode: one grant.
  const split = ledger({
    now: on('2026-06', 15),
    events: every('2026-01', '2026-12', 20).filter((t) => !t.startsWith('2026-02')),
    surveys: [survey(1, 'Intake', on('2026-01', 2), on('2026-04', 1))],
  });
  assert.deepEqual(['2026-01', '2026-02', '2026-03'].map((m) => month(split, m).state), ['missed', 'missed', 'earned_late']);
});

test('a group with any survey still unanswered is not granted', () => {
  const l = ledger({
    now: on('2026-06', 15),
    surveys: [survey(1, 'Intake survey', on('2026-01', 5), on('2026-02', 3)), survey(2, 'Pulse survey', on('2026-01', 6), null)],
  });
  assert.deepEqual(monthRange('2026-01', '2026-05').map((m) => month(l, m).state), Array(5).fill('missed'));
});

test('the current month is never retro: finishing the survey this month simply lets the month earn', () => {
  const surveys = [survey(1, 'Midpoint survey', on('2026-03', 2), on('2026-03', 20))];
  const l = ledger({ now: on('2026-03', 25), surveys });
  assert.equal(month(l, '2026-03').state, 'in_progress');
  assert.deepEqual(month(l, '2026-03').checks.outstandingSurveys, []);
  assert.ok(l.buckets[0]!.months.every((m) => m.state !== 'earned_late'));
  assert.deepEqual(l.blockingSurveys, []);
  const later = ledger({ now: on('2026-04', 2), surveys });
  assert.equal(month(later, '2026-03').state, 'earned');
  // A submission in the future (relative to now) does not cure anything yet.
  const early = ledger({ now: on('2026-04', 2), surveys: [survey(1, 'Midpoint survey', on('2026-02', 2), on('2026-04', 20))] });
  assert.equal(month(early, '2026-03').state, 'missed');
  assert.equal(early.blockingSurveys.length, 1);
});

/* ---------- enrollment and turning credits on/off ---------- */

test('months before credits start, before joining, and after a drop are not counted', () => {
  const from = ledger({ now: '2026-12-04T15:00:00.000Z', enrollments: [enr({ creditsFromMonth: '2026-04' })] });
  assert.deepEqual(monthRange('2026-01', '2026-03').map((m) => month(from, m).notCountedWhy), Array(3).fill('before_credits'));
  assert.equal(from.buckets[0]!.accrued, 1400);

  const lateJoin = ledger({ now: '2026-12-04T15:00:00.000Z', enrollments: [enr({ startedOn: '2026-04-10' })] });
  assert.deepEqual(monthRange('2026-01', '2026-04').map((m) => month(lateJoin, m).state), ['not_counted', 'not_counted', 'not_counted', 'earned']);
  assert.equal(month(lateJoin, '2026-01').notCountedWhy, 'not_enrolled');
  assert.match(monthReasonForDreamer(month(lateJoin, '2026-01')), /weren't in the program at the end of January 2026/);
});

test('dropping mid-month or on the last day: that month is not counted; completing does not stop the month', () => {
  const mid = ledger({ now: '2026-12-04T15:00:00.000Z', enrollments: [enr({ status: 'dropped', endedOn: '2026-05-20' })] });
  assert.deepEqual(monthRange('2026-04', '2026-06').map((m) => month(mid, m).state), ['earned', 'not_counted', 'not_counted']);
  assert.equal(month(mid, '2026-05').notCountedWhy, 'not_enrolled');
  const lastDay = ledger({ now: '2026-12-04T15:00:00.000Z', enrollments: [enr({ status: 'dropped', endedOn: '2026-05-31' })] });
  assert.equal(month(lastDay, '2026-05').state, 'not_counted');
  const done = ledger({ now: '2026-12-04T15:00:00.000Z', enrollments: [enr({ status: 'completed', endedOn: '2026-10-31' })] });
  assert.equal(month(done, '2026-10').state, 'earned');
  assert.equal(done.buckets[0]!.accrued, 2000);
  // A drop in the current month: the month shows as not counted straight away.
  const now = ledger({ now: on('2026-05', 25), enrollments: [enr({ status: 'dropped', endedOn: '2026-05-20' })] });
  assert.equal(month(now, '2026-05').state, 'not_counted');
  assert.deepEqual(now.blockingSurveys, []);
});

test('turning credits off mid-month: that month and later ones are not counted; the dreamer sees nothing', () => {
  const l = ledger({ now: '2026-12-04T15:00:00.000Z', enrollments: [enr({ creditsOn: false, creditsOffAt: on('2026-05', 20) })] });
  assert.deepEqual(monthRange('2026-04', '2026-06').map((m) => month(l, m).state), ['earned', 'not_counted', 'not_counted']);
  assert.equal(month(l, '2026-05').notCountedWhy, 'credits_off');
  assert.equal(l.creditsOn, false, 'credits visible to the dreamer only while on');
  assert.equal(l.buckets[0]!.accrued, 800, 'the Director still sees what was earned');
  assert.equal(checkRequestAmount(l, 100)?.problem, 'credits_off');
  // Off in the current month: not counted now.
  const cur = ledger({ now: on('2026-05', 25), enrollments: [enr({ creditsOn: false, creditsOffAt: on('2026-05', 20) })] });
  assert.equal(month(cur, '2026-05').state, 'not_counted');
  // Never turned on: no ledger at all.
  const never = ledger({ now: '2026-12-04T15:00:00.000Z', enrollments: [enr({ creditsOn: false, creditsOnAt: null })] });
  assert.deepEqual(never.buckets, []);
  assert.equal(never.creditsOn, false);
});

test('credits turned off and back on: only the months whose end fell in the gap are not counted', () => {
  // Off May 20, back on Jul 10: May and June end while off; April and July on either side still earn.
  const l = ledger({ now: '2026-12-04T15:00:00.000Z', enrollments: [enr({ creditsGaps: [{ offAt: on('2026-05', 20), onAt: on('2026-07', 10) }] })] });
  assert.deepEqual(monthRange('2026-04', '2026-08').map((m) => month(l, m).state), ['earned', 'not_counted', 'not_counted', 'earned', 'earned']);
  assert.equal(month(l, '2026-06').notCountedWhy, 'credits_off');
  assert.equal(l.creditsOn, true);
  // Off again later as well: the earlier gap and the current off both apply.
  const again = ledger({ now: '2026-12-04T15:00:00.000Z', enrollments: [enr({ creditsOn: false, creditsOffAt: on('2026-09', 5), creditsGaps: [{ offAt: on('2026-05', 20), onAt: on('2026-07', 10) }] })] });
  assert.deepEqual(monthRange('2026-04', '2026-10').map((m) => month(again, m).state), ['earned', 'not_counted', 'not_counted', 'earned', 'earned', 'not_counted', 'not_counted']);
});

test('rejoining a program continues it: a new row, and one cap across both rows', () => {
  const P12: LedgerProgram = { id: 1, name: 'Long program', startsOn: '2026-01-01', endsOn: '2026-12-31' };
  const rows = [
    enr({ id: 1, status: 'dropped', endedOn: '2026-03-10' }),
    enr({ id: 2, startedOn: '2026-04-15', creditsFromMonth: '2026-04', creditsOnAt: on('2026-04', 15) }),
  ];
  const l = ledger({ now: '2027-02-04T15:00:00.000Z', programs: [P12], enrollments: rows, oneOnOnes: every('2026-01', '2027-01'), events: every('2026-01', '2027-01', 20) });
  const s = states(l.buckets[0]!.months);
  assert.equal(s['2026-03'], 'not_counted', 'dropped in March');
  assert.equal(s['2026-04'], 'earned', 'rejoined in April');
  // Jan, Feb + Apr..Dec = 11 earning months: the 11th is over the cap.
  assert.equal(l.buckets[0]!.accrued, CREDIT_CAP_PER_PROGRAM);
  assert.equal(s['2026-12'], 'capped');
  assert.match(monthReasonForDreamer(month(l, '2026-12')), /2,000 credits for this program/);
  assert.equal(monthReasonForDirector(month(l, '2026-12')), 'Over the 2,000 program cap');
});

test('the cap applies to accrual, not to Director additions', () => {
  const P12: LedgerProgram = { id: 1, name: 'Long program', startsOn: '2026-01-01', endsOn: '2026-12-31' };
  const l = ledger({ now: '2027-02-04T15:00:00.000Z', programs: [P12], adjustments: [adj({ kind: 'add', amount: 150 })] });
  const s = states(l.buckets[0]!.months);
  assert.deepEqual([s['2026-10'], s['2026-11'], s['2026-12']], ['earned', 'capped', 'capped']);
  assert.equal(l.buckets[0]!.accrued, 2000);
  assert.equal(l.buckets[0]!.earned, 2150);
  assert.equal(l.totals.availableNow, 2150);
});

test('a calendar month earns in one program only', () => {
  const A: LedgerProgram = { id: 1, name: 'A', startsOn: '2026-01-01', endsOn: '2026-06-30' };
  const B: LedgerProgram = { id: 2, name: 'B', startsOn: '2026-05-01', endsOn: '2026-08-31' };
  const l = ledger({ now: '2026-12-04T15:00:00.000Z', programs: [A, B], enrollments: [enr({ id: 1, programId: 1 }), enr({ id: 2, programId: 2, startedOn: '2026-05-01' })] });
  assert.equal(month(l, '2026-05', 1).state, 'earned');
  assert.equal(month(l, '2026-05', 2).state, 'not_counted');
  assert.equal(month(l, '2026-05', 2).notCountedWhy, 'counted_elsewhere');
  assert.equal(l.totals.earned, 1600);
});

/* ---------- adjustments ---------- */

test('count_month counts a missed month; undone adjustments are ignored; reasons are shown only when visible', () => {
  const adjustments = [
    adj({ kind: 'count_month', month: '2026-02', reason: 'Your coach was out sick', reasonVisible: true }),
    adj({ kind: 'count_month', month: '2026-03', reason: 'Data fix', reasonVisible: false }),
    adj({ kind: 'add', amount: 500, undoneAt: '2026-03-01T00:00:00.000Z' }),
  ];
  const l = ledger({ now: '2026-12-04T15:00:00.000Z', oneOnOnes: every('2026-01', '2026-12').filter((t) => !/2026-0[23]/.test(t)), adjustments });
  const feb = month(l, '2026-02');
  const mar = month(l, '2026-03');
  assert.deepEqual([feb.state, feb.amount, mar.state], ['counted', 200, 'counted']);
  assert.equal(monthReasonForDreamer(feb), 'Counted by the Director: Your coach was out sick');
  assert.equal(monthReasonForDreamer(mar), 'Counted by the Director.');
  assert.equal(monthReasonForDirector(mar), 'Counted by hand: Data fix (reason hidden from them)');
  assert.equal(l.buckets[0]!.earned, 2000);
});

test('remove reduces what is left; a forfeit closes the bucket and is reported apart', () => {
  const removed = ledger({ now: '2026-12-04T15:00:00.000Z', adjustments: [adj({ kind: 'remove', amount: 200 })], requests: [req(400, 'approved', '2026-11-03T15:00:00.000Z')] });
  assert.deepEqual(removed.totals, { availableNow: 1400, comingLater: 0, earned: 1800, used: 400, held: 0, expired: 0, forfeited: 0 });
  const l = ledger({
    now: '2026-12-04T15:00:00.000Z',
    adjustments: [adj({ kind: 'remove', amount: 200 }), adj({ kind: 'forfeit', amount: 1400, createdAt: '2026-11-20T15:00:00.000Z' })],
    requests: [req(400, 'approved', '2026-11-03T15:00:00.000Z')],
  });
  assert.deepEqual(l.totals, { availableNow: 0, comingLater: 0, earned: 1800, used: 400, held: 0, expired: 0, forfeited: 1400 });
  assert.equal(l.buckets[0]!.closedAt, '2026-11-20T15:00:00.000Z');
});

test('a forfeit covers credits held by waiting requests and credits that arrive later for earlier months', () => {
  // Review case: 3 earned months (600 usable), 400 waiting, then a forfeit at separation (records the 200 unused).
  const base = { now: on('2026-05', 20), oneOnOnes: every('2026-01', '2026-03'), events: every('2026-01', '2026-03', 20) };
  const forfeit = adj({ kind: 'forfeit', amount: 200, createdAt: on('2026-04', 10) });
  const r = req(400, 'requested', on('2026-04', 2));
  const held = ledger({ ...base, adjustments: [forfeit], requests: [r] });
  assert.deepEqual([held.totals.availableNow, held.totals.held, held.totals.forfeited], [0, 400, 200]);
  // The Director returns the waiting request: nothing becomes usable again; it is forfeited too.
  const returned = ledger({ ...base, adjustments: [forfeit], requests: [{ ...r, status: 'returned' }] });
  assert.deepEqual([returned.totals.availableNow, returned.buckets[0]!.unused, returned.totals.forfeited], [0, 0, 600]);
  // Approved instead: it is used, and the rest stays forfeited.
  const approved = ledger({ ...base, adjustments: [forfeit], requests: [{ ...r, status: 'approved' }] });
  assert.deepEqual([approved.totals.availableNow, approved.totals.used, approved.totals.forfeited], [0, 400, 200]);
  // A late-survey month granted after the forfeit (for a month before it) is forfeited too.
  const late = ledger({
    ...base, now: on('2026-06', 5), adjustments: [forfeit],
    surveys: [survey(1, 'Intake', on('2026-03', 2), on('2026-05', 25))],
  });
  assert.equal(month(late, '2026-03').state, 'earned_late');
  assert.deepEqual([late.totals.availableNow, late.totals.forfeited], [0, 600]);
  // A request made after the forfeit can't draw on what it closed.
  const after = ledger({ ...base, adjustments: [forfeit], requests: [req(100, 'requested', on('2026-05', 2))] });
  assert.deepEqual(after.uncovered.map((u) => u.amount), [100]);
  // What comes after it stays usable: later months (e.g. after a rejoin) and additions made later.
  const rejoined = ledger({
    now: on('2026-09', 5), oneOnOnes: [...every('2026-01', '2026-03'), ...every('2026-06', '2026-08')], events: [...every('2026-01', '2026-03', 20), ...every('2026-06', '2026-08', 20)],
    enrollments: [enr({ status: 'dropped', endedOn: '2026-04-08' }), enr({ id: 2, startedOn: '2026-06-01' })],
    adjustments: [forfeit, adj({ kind: 'add', amount: 50, createdAt: on('2026-07', 1) })],
  });
  assert.deepEqual([rejoined.totals.availableNow, rejoined.totals.forfeited], [650, 600]);
  // Undoing the forfeit reopens the bucket.
  const undone = ledger({ ...base, adjustments: [{ ...forfeit, undoneAt: on('2026-05', 1) }], requests: [{ ...r, status: 'returned' }] });
  assert.deepEqual([undone.totals.availableNow, undone.totals.forfeited, undone.buckets[0]!.closedAt], [600, 0, null]);
});

test('a survey switched to count after sending never rewrites closed months; switched off, it keeps the months it held up', () => {
  // Review case: Jan-Apr earned and 800 approved; an old unanswered survey sent Jan 2 is switched on in May.
  const base = { now: on('2026-06', 15), requests: [req(800, 'approved', on('2026-05', 3))] };
  const on_ = ledger({ ...base, surveys: [{ ...survey(9, 'Old survey', on('2026-01', 2), null), countsDuring: [{ from: on('2026-05', 10), to: null }] }] });
  assert.deepEqual(monthRange('2026-01', '2026-05').map((m) => month(on_, m).state), ['earned', 'earned', 'earned', 'earned', 'missed']);
  assert.deepEqual(on_.uncovered, []);
  assert.deepEqual(on_.blockingSurveys.map((s) => s.surveyId), [9]);
  // Counted Jan 2 to Mar 10, then switched off: Jan and Feb stay missed; Mar onwards earn; nothing blocks now.
  const off = ledger({ now: on('2026-06', 15), surveys: [{ ...survey(9, 'Old survey', on('2026-01', 2), null), countsDuring: [{ from: null, to: on('2026-03', 10) }] }] });
  assert.deepEqual(monthRange('2026-01', '2026-04').map((m) => month(off, m).state), ['missed', 'missed', 'earned', 'earned']);
  // Nothing earns because of it now, but Jan and Feb still wait on it (it once counted), so they are asked to finish it.
  assert.deepEqual(off.blockingSurveys.map((s) => [s.surveyId, s.keepsEarning]), [[9, false]]);
});

test('nextCountPeriods records when a sent survey counted', () => {
  assert.equal(nextCountPeriods(undefined, true, true, 'T1'), undefined);
  assert.deepEqual(nextCountPeriods(undefined, false, true, 'T1'), [{ from: 'T1', to: null }]);
  assert.deepEqual(nextCountPeriods(undefined, true, false, 'T1'), [{ from: null, to: 'T1' }]);
  assert.deepEqual(nextCountPeriods([{ from: null, to: 'T1' }], false, true, 'T2'), [{ from: null, to: 'T1' }, { from: 'T2', to: null }]);
});

/* ---------- requests, FIFO and expiry ---------- */

const P2025: LedgerProgram = { id: 2, name: 'Employee Dream Series 2025', startsOn: '2025-01-01', endsOn: '2025-10-31' };
const twoPrograms = (now: string, requests: LedgerRequest[] = []) => ledger({
  now,
  programs: [P2026, P2025],
  enrollments: [enr({ id: 2, programId: 2, status: 'completed', startedOn: '2025-01-01', endedOn: '2025-10-31', creditsOnAt: '2025-01-01T15:00:00.000Z' }), enr()],
  oneOnOnes: every('2025-01', '2026-12'),
  events: every('2025-01', '2026-12', 20),
  requests,
});

test('requests draw on the oldest-expiring credits first; returned and cancelled draw nothing', () => {
  const l = twoPrograms(on('2026-06', 15), [
    req(400, 'approved', on('2026-03', 3)),
    req(1500, 'approved', on('2026-04', 3)),
    req(300, 'requested', on('2026-06', 3)),
    req(250, 'returned', on('2026-06', 4)),
    req(50, 'cancelled', on('2026-06', 5)),
  ]);
  const [b2026, b2025] = [l.buckets.find((b) => b.programId === 1)!, l.buckets.find((b) => b.programId === 2)!];
  assert.equal(b2025.expiresOn, '2026-10-31');
  assert.deepEqual([b2025.used, b2025.held, b2025.available], [1900, 100, 0]);
  assert.deepEqual([b2026.used, b2026.held, b2026.available], [0, 200, 800]);
  assert.deepEqual(l.totals, { availableNow: 800, comingLater: 0, earned: 3000, used: 1900, held: 300, expired: 0, forfeited: 0 });
  assert.equal(l.thisMonthRequested, 300, 'requested + approved this month; returned and cancelled do not count');
  assert.equal(l.monthlyRoom, 100);
});

test('unused credits expire at the end of the 12th month after the program', () => {
  const reqs = [req(400, 'approved', on('2026-03', 3))];
  const justBefore = twoPrograms('2026-11-01T03:59:59.999Z', reqs); // Oct 31, 11:59:59.999pm EDT
  assert.equal(justBefore.buckets.find((b) => b.programId === 2)!.isExpired, false);
  assert.equal(justBefore.totals.expired, 0);
  const after = twoPrograms('2026-11-01T04:00:00.000Z', reqs);
  const old = after.buckets.find((b) => b.programId === 2)!;
  assert.deepEqual([old.isExpired, old.expired, old.available, old.unused], [true, 1600, 0, 0]);
  assert.deepEqual(after.totals, { availableNow: 2000, comingLater: 0, earned: 4000, used: 400, held: 0, expired: 1600, forfeited: 0 });
});

test('expiry signal: early enough to take everything out at 400 a month, with a buffer', () => {
  // 2025 program: 2,000 unused, expiring October 31, 2026: 5 months of requests at 400.
  const at = (m: string) => twoPrograms(on(m, 10)).buckets.find((b) => b.programId === 2)!.expiry;
  assert.deepEqual(at('2026-02'), { level: 'none', monthsLeft: 9, monthsNeeded: 5 });
  assert.deepEqual(at('2026-03'), { level: 'soon', monthsLeft: 8, monthsNeeded: 5 }, 'within 3 months of the last safe start');
  assert.deepEqual(at('2026-04'), { level: 'soon', monthsLeft: 7, monthsNeeded: 5 });
  assert.deepEqual(at('2026-05'), { level: 'urgent', monthsLeft: 6, monthsNeeded: 5 }, 'one month of slack left');
  assert.deepEqual(at('2026-10'), { level: 'urgent', monthsLeft: 1, monthsNeeded: 5 });
  const l = twoPrograms(on('2026-05', 10));
  assert.deepEqual(l.expiry, { level: 'urgent', programId: 2, amount: 2000, expiresOn: '2026-10-31', monthsNeeded: 5, monthsLeft: 6 });
  assert.equal(expirySignalText(l.expiry!), '2,000 credits can be used until October 31, 2026. At 400 credits a month, that takes 5 months of requests. Plan your requests now so none of them expire.');
  // Taking some out lowers what is needed, and the signal calms down.
  const after = twoPrograms(on('2026-05', 10), [req(400, 'approved', on('2026-04', 3)), req(400, 'approved', on('2026-05', 3))]);
  assert.deepEqual(after.buckets.find((b) => b.programId === 2)!.expiry, { level: 'soon', monthsLeft: 6, monthsNeeded: 3 });
  // Later-expiring buckets count everything that expires before them too.
  const both = twoPrograms(on('2027-06', 10));
  assert.equal(both.buckets.find((b) => b.programId === 2)!.isExpired, true);
  assert.deepEqual(both.buckets.find((b) => b.programId === 1)!.expiry, { level: 'urgent', monthsLeft: 5, monthsNeeded: 5 });
});

test('the monthly limit and request checks', () => {
  const l = ledger({
    now: on('2026-06', 15),
    requests: [req(150, 'requested', on('2026-06', 2)), req(100, 'approved', on('2026-06', 3)), req(300, 'returned', on('2026-06', 4)), req(400, 'approved', on('2026-05', 3))],
  });
  assert.equal(l.thisMonthRequested, 250);
  assert.equal(l.monthlyRoom, MONTHLY_WITHDRAWAL_LIMIT - 250);
  assert.equal(l.totals.availableNow, 1000 - 650);
  assert.equal(checkRequestAmount(l, 150), null);
  assert.equal(checkRequestAmount(l, 151)?.problem, 'over_monthly_room');
  assert.equal(checkRequestAmount(l, 151)?.message, 'You can request up to 150 credits more this month (400 credits a month).');
  assert.equal(checkRequestAmount(l, 0)?.problem, 'too_small');
  assert.equal(checkRequestAmount(l, 1.5)?.problem, 'not_whole_number');
  assert.equal(checkRequestAmount(l, '100')?.problem, 'not_whole_number');
  const low = ledger({ now: on('2026-03', 15) });
  assert.equal(low.totals.availableNow, 400);
  assert.equal(checkRequestAmount(low, 401)?.problem, 'over_available');
  assert.equal(checkRequestAmount(low, 401)?.message, 'You have 400 credits available now.');
  const full = ledger({ now: on('2026-06', 15), requests: [req(400, 'requested', on('2026-06', 2))] });
  assert.equal(checkRequestAmount(full, 1)?.message, "You've reached this month's 400 credits. You can request more next month.");
  const none = ledger({ now: on('2026-01', 15) });
  assert.equal(checkRequestAmount(none, 1)?.message, 'You have no credits available right now.');
  // Dropped but credits still on: what they have can still be requested.
  const dropped = ledger({ now: on('2026-06', 15), enrollments: [enr({ status: 'dropped', endedOn: '2026-05-10' })] });
  assert.equal(dropped.totals.availableNow, 800);
  assert.equal(checkRequestAmount(dropped, 400), null);
  // A forfeit leaves nothing to request.
  const gone = ledger({ now: on('2026-06', 15), adjustments: [adj({ kind: 'forfeit', amount: 1000, createdAt: on('2026-06', 1) })] });
  assert.equal(checkRequestAmount(gone, 1)?.problem, 'over_available');
});

test('blocking surveys: only while credits are on, enrolled, and the program months are not over', () => {
  const surveys = [survey(3, 'Midpoint survey', on('2026-05', 4), null), survey(4, 'Pulse', on('2026-06', 1), null), survey(5, 'Done one', on('2026-05', 1), on('2026-05', 2))];
  const live = ledger({ now: on('2026-06', 15), surveys });
  assert.deepEqual(live.blockingSurveys, [{ surveyId: 3, title: 'Midpoint survey', sentAt: on('2026-05', 4), keepsEarning: true }, { surveyId: 4, title: 'Pulse', sentAt: on('2026-06', 1), keepsEarning: true }]);
  assert.equal(blockingSurveyText(['Midpoint survey']), "Finish the Midpoint survey to keep earning Dream Credits. Months don't earn credits while it's open.");
  assert.equal(blockingSurveyText(['Midpoint survey', 'Pulse']), "Finish the Midpoint survey and Pulse to keep earning Dream Credits. Months don't earn credits while they're open.");
  assert.deepEqual(ledger({ now: on('2026-06', 15), surveys, enrollments: [enr({ creditsOn: false, creditsOffAt: on('2026-06', 2) })] }).blockingSurveys, []);
  // Dropped in June (credits still on): June can't earn, but May is still waiting on the Midpoint survey: asked to finish it.
  assert.deepEqual(ledger({ now: on('2026-06', 15), surveys, enrollments: [enr({ status: 'dropped', endedOn: '2026-06-02' })] }).blockingSurveys.map((s) => [s.surveyId, s.keepsEarning]), [[3, false]]);
  // After the program ended in October: nothing earns, but finishing would still count October, so both are asked for.
  assert.deepEqual(ledger({ now: on('2026-11', 15), surveys }).blockingSurveys.map((s) => [s.surveyId, s.keepsEarning]), [[3, false], [4, false]], 'the program ended in October');
  // With nothing waiting (no closed month missed only because of a survey) the program's end leaves no reminder.
  assert.deepEqual(ledger({ now: on('2026-11', 15), surveys: [survey(6, 'Late pulse', on('2026-11', 2), null)] }).blockingSurveys, []);
  assert.equal(ledger({ now: on('2026-10', 15), surveys }).blockingSurveys.length, 2, 'the last program month still earns');
  // A survey sent later than now is not blocking yet.
  assert.deepEqual(ledger({ now: on('2026-04', 15), surveys }).blockingSurveys, []);
  // No month can earn now: before the program starts, before credits count from, or once the cap is reached.
  const old = [survey(1, 'Final (old program)', on('2026-03', 2), null)];
  const P2027: LedgerProgram = { id: 1, name: 'Next', startsOn: '2027-01-01', endsOn: '2027-10-31' };
  assert.deepEqual(ledger({ now: on('2026-12', 4), programs: [P2027], enrollments: [enr({ startedOn: '2026-11-01', creditsFromMonth: '2027-01' })], surveys: old }).blockingSurveys, []);
  assert.deepEqual(ledger({ now: on('2026-06', 15), enrollments: [enr({ creditsFromMonth: '2026-08' })], surveys: old }).blockingSurveys, []);
  const P12: LedgerProgram = { id: 1, name: 'Long program', startsOn: '2026-01-01', endsOn: '2026-12-31' };
  assert.deepEqual(ledger({ now: on('2026-11', 15), programs: [P12], surveys: [survey(1, 'Pulse', on('2026-11', 2), null)] }).blockingSurveys, [], 'the 2,000 cap is reached');
  assert.equal(ledger({ now: on('2026-10', 15), programs: [P12], surveys: [survey(1, 'Pulse', on('2026-10', 2), null)] }).blockingSurveys.length, 1);
});

test('a month the Director counts is never capped and never pushes earned months over the cap', () => {
  // Review case: a 12-month program with Feb missed and the other 11 earned; then the Director counts Feb.
  const P12: LedgerProgram = { id: 1, name: 'Long program', startsOn: '2026-01-01', endsOn: '2026-12-31' };
  const ones = every('2026-01', '2026-12').filter((t) => !t.startsWith('2026-02'));
  const before = ledger({ now: '2027-02-04T15:00:00.000Z', programs: [P12], oneOnOnes: ones });
  assert.equal(before.buckets[0]!.earned, 2000);
  const after = ledger({ now: '2027-02-04T15:00:00.000Z', programs: [P12], oneOnOnes: ones, adjustments: [adj({ kind: 'count_month', month: '2026-02', createdAt: '2027-01-10T15:00:00.000Z' })] });
  const s = states(after.buckets[0]!.months);
  assert.deepEqual([s['2026-02'], s['2026-11'], s['2026-12']], ['counted', 'earned', 'capped']);
  assert.equal(after.buckets[0]!.earned, 2200);
});

test('expiry text after this month\'s 400 is requested says when the rest can be requested', () => {
  const e = { amount: 200, expiresOn: '2027-01-31', monthsNeeded: 1, level: 'urgent' as const };
  assert.equal(expirySignalText(e, { monthlyRoom: 0, currentMonth: '2026-12' }), '200 credits can be used until January 31, 2027. You can request the remaining 200 credits from January 1, 2027.');
  assert.match(expirySignalText(e, { monthlyRoom: 400, currentMonth: '2026-12' }), /Plan your requests now/);
});

/* ---------- fixes after review (fix-2) ---------- */

test('one survey outstanding across two programs is one episode: finishing it grants a single late month', () => {
  const PA: LedgerProgram = { id: 1, name: 'A', startsOn: '2025-03-01', endsOn: '2025-12-31' };
  const PB: LedgerProgram = { id: 2, name: 'B', startsOn: '2026-01-01', endsOn: '2026-10-31' };
  const l = ledger({
    now: on('2026-04', 2), programs: [PA, PB],
    enrollments: [enr({ programId: 1, status: 'completed', startedOn: '2025-03-01', endedOn: '2025-12-31' }), enr({ id: 2, programId: 2 })],
    oneOnOnes: every('2025-03', '2026-12'), events: every('2025-03', '2026-12', 20),
    surveys: [survey(9, 'Final', on('2025-11', 1), on('2026-03', 10))],
  });
  const a = states(l.buckets.find((b) => b.programId === 1)!.months);
  const b = states(l.buckets.find((b) => b.programId === 2)!.months);
  assert.deepEqual([a['2025-11'], a['2025-12'], b['2026-01'], b['2026-02'], b['2026-03']], ['missed', 'missed', 'missed', 'earned_late', 'earned']);
  assert.equal(l.buckets.reduce((n, x) => n + x.months.filter((m) => m.state === 'earned_late').length, 0), 1);
});

test('a request draws only on credits usable when it was made, so credits added later stay in their own program', () => {
  const P2025: LedgerProgram = { id: 2, name: '2025', startsOn: '2025-01-01', endsOn: '2025-10-31' };
  const base = {
    now: on('2026-06', 3), programs: [P2026, P2025],
    enrollments: [enr({ id: 2, programId: 2, status: 'completed', startedOn: '2025-01-01', endedOn: '2025-10-31' }), enr()],
    oneOnOnes: every('2025-01', '2026-12'), events: every('2025-01', '2026-12', 20),
    requests: [req(2000, 'approved', on('2025-12', 2)), req(400, 'approved', on('2026-05', 2))],
  };
  const add = adj({ programId: 2, kind: 'add', amount: 300, createdAt: on('2026-06', 1) });
  const l = ledger({ ...base, adjustments: [add] });
  const [old, cur] = [l.buckets.find((b) => b.programId === 2)!, l.buckets.find((b) => b.programId === 1)!];
  assert.deepEqual([old.earned, old.used, old.unused], [2300, 2000, 300], 'the 300 stays in 2025 and keeps its expiry');
  assert.deepEqual([cur.used, cur.unused], [400, 600]);
  assert.deepEqual(l.uncovered, []);
  // A request no credits covered when it was made is covered by credits added afterwards (e.g. the Director's fix).
  const short = ledger({ now: on('2026-03', 15), requests: [req(600, 'requested', on('2026-02', 20))] });
  assert.deepEqual(short.uncovered.map((u) => u.amount), [200]);
  const fixed = ledger({ now: on('2026-03', 15), requests: [req(600, 'requested', on('2026-02', 20))], adjustments: [adj({ kind: 'add', amount: 200, createdAt: on('2026-03', 1) })] });
  assert.deepEqual(fixed.uncovered, []);
});

test('the 400 a month counts approvals by the month approved and every waiting request against this month', () => {
  const r = (status: LedgerRequest['status'], createdAt: string, decidedAt: string | null) => ({ ...req(400, status, createdAt), decidedAt });
  const now = on('2026-06', 1, 9);
  // Made May 31 at 11pm ET, approved June 1: June's 400.
  assert.equal(ledger({ now, requests: [r('approved', on('2026-05', 31, 23), on('2026-06', 1, 8))] }).monthlyRoom, 0);
  // Still waiting on June 1: it can only be approved from June, so it counts against June.
  assert.equal(ledger({ now, requests: [r('requested', on('2026-05', 31, 23), null)] }).monthlyRoom, 0);
  // Approved in May: May's 400; June is free.
  assert.equal(ledger({ now, requests: [r('approved', on('2026-05', 20), on('2026-05', 31, 23))] }).monthlyRoom, 400);
});

test('after the program ends, an open survey that closed months wait on gets a reminder that promises nothing', () => {
  const surveys = [survey(1, 'Final survey', on('2026-09', 1), null)];
  const l = ledger({ now: on('2026-11', 5), surveys });
  assert.deepEqual(l.blockingSurveys.map((s) => [s.title, s.keepsEarning]), [['Final survey', false]]);
  assert.equal(blockingSurveyText(l.blockingSurveys), 'Please finish the Final survey.');
  assert.equal(blockingSurveyText([{ title: 'Pulse', keepsEarning: true }, { title: 'Final survey', keepsEarning: false }]),
    "Finish the Pulse to keep earning Dream Credits. Months don't earn credits while it's open. Please finish the Final survey too.");
  // Finishing it counts October late.
  const done = ledger({ now: on('2026-11', 5), surveys: [survey(1, 'Final survey', on('2026-09', 1), on('2026-11', 4))] });
  assert.deepEqual([month(done, '2026-09').state, month(done, '2026-10').state], ['missed', 'earned_late']);
  assert.deepEqual(done.blockingSurveys, []);
  // No reminder once nothing could come of it: credits off, the bucket expired, or the cap reached.
  assert.deepEqual(ledger({ now: on('2026-11', 5), surveys, enrollments: [enr({ creditsOn: false, creditsOffAt: on('2026-11', 1) })] }).blockingSurveys, []);
  assert.deepEqual(ledger({ now: on('2027-11', 5), surveys }).blockingSurveys, []);
  const P12: LedgerProgram = { id: 1, name: 'Long program', startsOn: '2026-01-01', endsOn: '2026-12-31' };
  assert.deepEqual(ledger({ now: on('2027-01', 5), programs: [P12], surveys: [survey(1, 'Final survey', on('2026-11', 1), null)] }).blockingSurveys, []);
});

/* ---------- wording ---------- */

test('dreamer wording is calm, specific and never advertises late credit', () => {
  const l = ledger({
    now: '2026-12-04T15:00:00.000Z',
    oneOnOnes: every('2026-01', '2026-12').filter((t) => !t.startsWith('2026-02')),
    events: every('2026-01', '2026-12', 20).filter((t) => !t.startsWith('2026-02')),
    surveys: [survey(1, 'Midpoint survey', on('2026-02', 2), null)],
  });
  const feb = month(l, '2026-02');
  assert.equal(monthReasonForDreamer(feb), "No credits for February 2026: there was no one-on-one with your coach, there was no group session or program event and the Midpoint survey wasn't done by February 28, 2026.");
  assert.equal(monthReasonForDirector(feb), 'Missed: no one-on-one · no group session or event · survey outstanding: Midpoint survey');
  const all = [...l.buckets[0]!.months.map(monthReasonForDreamer), ...quickReference(['2027-10-31'])].join(' ');
  assert.doesNotMatch(all, /\bneeds?\b|late|retro|later complete/i);
  const ref = quickReference(['2027-10-31', '2027-10-31']);
  assert.equal(ref.length, 6);
  assert.match(ref[4]!, /\(October 31, 2027\)/);
  assert.match(ref[0]!, /^You earn 200 Dream Credits \(\$1 each\)/);
});

test('inputs that are odd do not break the ledger', () => {
  const l = ledger({ now: '2026-12-04T15:00:00.000Z', oneOnOnes: ['', 'not a date', ...every('2026-01', '2026-12')], requests: [] });
  assert.equal(l.buckets[0]!.accrued, 2000);
  // A request larger than every bucket (e.g. after a removal) is still accounted for.
  const over = ledger({ now: on('2026-03', 15), requests: [req(400, 'approved', on('2026-03', 2))], adjustments: [adj({ kind: 'remove', amount: 200, createdAt: on('2026-03', 5) })] });
  assert.deepEqual([over.totals.availableNow, over.totals.used], [0, 400]);
  assert.equal(addMonths('2026-12', 0), '2026-12');
});
