import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, addMonths, addWorkingDays, dayOfWeek, daysBetween, dueState, dueWords, fmtDay, freshStartDates, isDay, isTimeSensitive, monthGrid, nextMonday, quickPicks } from '../../shared/teamDates.ts';

const TODAY = '2026-12-02'; // a Wednesday

test('day helpers', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(dayOfWeek(TODAY), 3);
  assert.equal(daysBetween(TODAY, '2026-12-05'), 3);
  assert.equal(daysBetween(TODAY, '2026-11-30'), -2);
  assert.ok(isDay('2028-02-29'));
  for (const bad of ['2026-02-30', '2026-13-01', 'soon', '', null, 20261202]) assert.equal(isDay(bad), false, String(bad));
  assert.equal(fmtDay('2026-12-04'), 'Dec 4');
  assert.equal(fmtDay('2027-01-09', TODAY), 'Jan 9, 2027');
  assert.equal(fmtDay('2026-12-09', TODAY), 'Dec 9');
});

test('nextMonday from each weekday is the Monday after', () => {
  // Sun Nov 29 … Sat Dec 5, 2026
  const expected = ['2026-11-30', '2026-12-07', '2026-12-07', '2026-12-07', '2026-12-07', '2026-12-07', '2026-12-07'];
  expected.forEach((want, i) => assert.equal(nextMonday(addDays('2026-11-29', i)), want));
  assert.deepEqual(quickPicks(TODAY).map((q) => [q.label, q.date]), [['Today', TODAY], ['Tomorrow', '2026-12-03'], ['Next week', '2026-12-07'], ['In two weeks', '2026-12-16'], ['In a month', '2027-01-01']]);
});

test('addWorkingDays skips weekends', () => {
  assert.equal(addWorkingDays(TODAY, 1), '2026-12-03');
  assert.equal(addWorkingDays(TODAY, 3), '2026-12-07', 'Wed + 3 = Mon');
  assert.equal(addWorkingDays('2026-12-04', 1), '2026-12-07', 'Fri + 1 = Mon');
  assert.equal(addWorkingDays('2026-12-05', 1), '2026-12-07', 'Sat + 1 = Mon');
  assert.equal(addWorkingDays(TODAY, 10), '2026-12-16');
  assert.equal(addWorkingDays(TODAY, 0), TODAY);
});

test('monthGrid: Sunday first, whole weeks, blanks outside the month', () => {
  const feb = monthGrid('2026-02'); // starts on a Sunday, 28 days: exactly four weeks
  assert.equal(feb.length, 4);
  assert.equal(feb[0]![0], '2026-02-01');
  assert.equal(feb[3]![6], '2026-02-28');
  const leap = monthGrid('2028-02'); // starts on a Tuesday, 29 days
  assert.deepEqual(leap[0], [null, null, '2028-02-01', '2028-02-02', '2028-02-03', '2028-02-04', '2028-02-05']);
  assert.equal(leap.flat().filter(Boolean).length, 29);
  assert.ok(leap.every((w) => w.length === 7));
  assert.equal(monthGrid('2026-12').flat().filter(Boolean).length, 31);
  assert.equal(addMonths('2026-12', 1), '2027-01');
  assert.equal(addMonths('2026-01', -1), '2025-12');
});

test('dueState: today is not past; a finished task has no state; kinds differ only once the date has passed', () => {
  assert.equal(dueState({ dueOn: null, dueKind: 'target' }, TODAY), 'none');
  assert.equal(dueState({ dueOn: TODAY, dueKind: 'target' }, TODAY), 'ahead');
  assert.equal(dueState({ dueOn: TODAY, dueKind: 'deadline' }, TODAY), 'ahead');
  assert.equal(dueState({ dueOn: '2026-12-01', dueKind: 'target' }, TODAY), 'pastTarget');
  assert.equal(dueState({ dueOn: '2026-12-01', dueKind: 'deadline' }, TODAY), 'missedDeadline');
  assert.equal(dueState({ dueOn: '2026-12-01', dueKind: 'deadline', done: true }, TODAY), 'done');
  assert.equal(dueState({ dueOn: null, dueKind: 'deadline', done: true }, TODAY), 'none');
});

test('isTimeSensitive: only an open Critical task whose deadline is within two days or missed', () => {
  const t = (dueOn: string | null, over: object = {}) => ({ dueOn, dueKind: 'deadline' as const, priority: 'urgent' as const, ...over });
  assert.equal(isTimeSensitive(t('2026-12-04'), TODAY), true, 'two days ahead');
  assert.equal(isTimeSensitive(t('2026-12-05'), TODAY), false, 'three days ahead');
  assert.equal(isTimeSensitive(t(TODAY), TODAY), true);
  assert.equal(isTimeSensitive(t('2026-11-20'), TODAY), true, 'missed');
  assert.equal(isTimeSensitive(t('2026-11-20', { dueKind: 'target' }), TODAY), false, 'a target never is');
  assert.equal(isTimeSensitive(t('2026-11-20', { priority: 'high' }), TODAY), false, 'Important never is');
  assert.equal(isTimeSensitive(t('2026-11-20', { done: true }), TODAY), false);
  assert.equal(isTimeSensitive(t(null), TODAY), false);
});

test('dueWords: the exact strings', () => {
  assert.equal(dueWords('none', 'target', ''), '');
  assert.equal(dueWords('ahead', 'target', 'Dec 4'), 'Target Dec 4');
  assert.equal(dueWords('ahead', 'deadline', 'Dec 4'), 'Deadline Dec 4');
  assert.equal(dueWords('pastTarget', 'target', 'Dec 4'), 'Ready when you are · target was Dec 4');
  assert.equal(dueWords('pastTarget', 'target', 'Dec 4', true), 'Target was Dec 4');
  assert.equal(dueWords('missedDeadline', 'deadline', 'Dec 4'), 'Missed deadline · Dec 4');
  assert.equal(dueWords('done', 'deadline', 'Dec 4'), 'Dec 4');
});

test('freshStartDates: passed targets only, top 3 first, then importance, then oldest; spread over ten working days', () => {
  const mk = (id: number, dueOn: string | null, over: object = {}) => ({ id, dueOn, dueKind: 'target' as const, priority: 'normal' as const, ...over });
  const out = freshStartDates([
    mk(1, '2026-11-20'),
    mk(2, '2026-11-10'),
    mk(3, '2026-11-25', { priority: 'high' }),
    mk(4, '2026-11-28', { rank: 2 }),
    mk(5, '2026-11-01', { dueKind: 'deadline' }),
    mk(6, '2026-12-20'),
    mk(7, '2026-11-01', { done: true }),
    mk(8, null),
    mk(9, '2026-11-29', { rank: 1, priority: 'low' }),
  ], TODAY);
  assert.deepEqual(out.map((o) => o.id), [9, 4, 3, 2, 1]);
  assert.deepEqual(out.map((o) => o.dueOn), ['2026-12-03', '2026-12-07', '2026-12-09', '2026-12-11', '2026-12-15'], '+1, +3, +5, +7, +9 working days');
  assert.deepEqual(freshStartDates([mk(1, '2026-11-20')], TODAY), [{ id: 1, dueOn: '2026-12-03' }]);
  assert.deepEqual(freshStartDates([], TODAY), []);
  const many = freshStartDates(Array.from({ length: 25 }, (_, i) => mk(i + 1, '2026-11-20')), TODAY);
  assert.equal(many.length, 25);
  assert.equal(many[0]!.dueOn, '2026-12-03');
  assert.equal(many[24]!.dueOn, addWorkingDays(TODAY, 10));
  assert.ok(many.every((m) => m.dueOn > TODAY && m.dueOn <= addWorkingDays(TODAY, 10) && ![0, 6].includes(dayOfWeek(m.dueOn))));
  assert.deepEqual(many.map((m) => m.dueOn), [...many.map((m) => m.dueOn)].sort(), 'most pressing first');
});
