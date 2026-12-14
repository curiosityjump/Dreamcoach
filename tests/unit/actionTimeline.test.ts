import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  actionTimelineLabel, compareByTimeline, fmtClock, fmtTimelineDay, localDay, quickTimeline, resolveTimelineDate, sortByActionTimeline,
  timelinePassed, timelineProblem, weekendDate, type ActionTimeline,
} from '../../shared/actionTimeline.ts';

// 2026-12-14 is a Monday; Dec 19 the Saturday after, Dec 20 the Sunday.
const WEEK = {
  mon: '2026-12-14', tue: '2026-12-15', wed: '2026-12-16', thu: '2026-12-17', fri: '2026-12-18', sat: '2026-12-19', sun: '2026-12-20',
};

test('This weekend is the coming Saturday on a weekday, and today on Saturday or Sunday', () => {
  for (const d of [WEEK.mon, WEEK.tue, WEEK.wed, WEEK.thu, WEEK.fri]) assert.equal(weekendDate(d), WEEK.sat, d);
  assert.equal(weekendDate(WEEK.sat), WEEK.sat);
  assert.equal(weekendDate(WEEK.sun), WEEK.sun);
  // Across a month and a year.
  assert.equal(weekendDate('2026-12-31'), '2027-01-02');
  assert.equal(weekendDate('2027-02-26'), '2027-02-27');
});

test('Today is today; quick choices carry no time', () => {
  assert.equal(resolveTimelineDate('today', WEEK.wed), WEEK.wed);
  assert.equal(resolveTimelineDate('weekend', WEEK.wed), WEEK.sat);
  assert.deepEqual(quickTimeline('today', WEEK.sun), { kind: 'today', date: WEEK.sun, time: null });
  assert.deepEqual(quickTimeline('weekend', WEEK.sun), { kind: 'weekend', date: WEEK.sun, time: null });
});

test('localDay is the calendar day of the local clock, not UTC', () => {
  assert.equal(localDay(new Date(2026, 11, 19, 23, 59)), WEEK.sat);
  assert.equal(localDay(new Date(2026, 0, 1, 0, 0)), '2026-01-01');
});

test('what can be stored', () => {
  assert.equal(timelineProblem({ kind: 'today', date: WEEK.wed }), null);
  assert.equal(timelineProblem({ kind: 'weekend', date: WEEK.sat }), null);
  assert.equal(timelineProblem({ kind: 'weekend', date: WEEK.sun }), null);
  assert.equal(timelineProblem({ kind: 'date', date: WEEK.fri, time: '18:30' }), null);
  assert.equal(timelineProblem({ kind: 'date', date: WEEK.fri, time: null }), null);
  assert.match(timelineProblem({ kind: 'weekend', date: WEEK.fri })!, /Saturday or a Sunday/);
  assert.match(timelineProblem({ kind: 'soon', date: WEEK.fri })!, /Today, This weekend or a date/);
  assert.match(timelineProblem({ kind: 'date', date: '2026-02-30' })!, /Pick a day/);
  assert.match(timelineProblem({ kind: 'date', date: WEEK.fri, time: '24:00' })!, /time like 18:30/);
  assert.match(timelineProblem({ kind: 'date', date: WEEK.fri, time: '6pm' })!, /time like 18:30/);
  assert.match(timelineProblem({ kind: 'today', date: WEEK.fri, time: '09:00' })!, /goes with a date you pick/);
});

test('labels read calmly, before and after the day', () => {
  const t = (kind: ActionTimeline['kind'], date: string, time: string | null = null): ActionTimeline => ({ kind, date, time });
  assert.equal(fmtTimelineDay(WEEK.sat), 'Sat, Dec 19');
  assert.equal(fmtTimelineDay('2027-01-02', WEEK.mon), 'Sat, Jan 2, 2027');
  assert.equal(fmtClock('18:30'), '6:30 PM');
  assert.equal(fmtClock('00:05'), '12:05 AM');
  assert.equal(fmtClock('12:00'), '12:00 PM');
  assert.equal(actionTimelineLabel(t('today', WEEK.mon), WEEK.mon), 'Today');
  assert.equal(actionTimelineLabel(t('date', WEEK.mon, '18:30'), WEEK.mon), 'Today · 6:30 PM');
  assert.equal(actionTimelineLabel(t('date', WEEK.tue), WEEK.mon), 'Tomorrow');
  assert.equal(actionTimelineLabel(t('date', WEEK.fri, '09:00'), WEEK.mon), 'Fri, Dec 18 · 9:00 AM');
  assert.equal(actionTimelineLabel(t('weekend', WEEK.sat), WEEK.mon), 'This weekend (Sat, Dec 19)');
  // A weekend lasts until its Sunday.
  assert.equal(actionTimelineLabel(t('weekend', WEEK.sat), WEEK.sun), 'This weekend (Sat, Dec 19)');
  assert.equal(timelinePassed(t('weekend', WEEK.sat), WEEK.sun), false);
  assert.equal(timelinePassed(t('weekend', WEEK.sat), '2026-12-21'), true);
  assert.equal(actionTimelineLabel(t('weekend', WEEK.sat), '2026-12-21'), 'Was planned for the weekend of Sat, Dec 19');
  // Chosen on a Sunday, This weekend is that Sunday.
  assert.equal(timelinePassed(t('weekend', WEEK.sun), '2026-12-21'), true);
  // A day gone by is never late or overdue.
  assert.equal(actionTimelineLabel(t('today', '2026-12-08'), WEEK.mon), 'Was planned for Tue, Dec 8');
  assert.equal(actionTimelineLabel(t('date', '2026-12-08', '18:30'), WEEK.mon), 'Was planned for Tue, Dec 8 · 6:30 PM');
  for (const today of [WEEK.mon, '2027-03-01']) {
    assert.doesNotMatch(actionTimelineLabel(t('date', '2026-12-01'), today), /overdue|late|missed/i);
  }
});

test('By timeline: soonest first, times within a day, undated last, ties as they came', () => {
  const items = [
    { id: 1, timeline: null },
    { id: 2, timeline: { kind: 'date', date: WEEK.fri, time: null } },
    { id: 3, timeline: { kind: 'weekend', date: WEEK.sat, time: null } },
    { id: 4, timeline: { kind: 'date', date: WEEK.fri, time: '18:30' } },
    { id: 5, timeline: { kind: 'today', date: WEEK.mon, time: null } },
    { id: 6, timeline: null },
    { id: 7, timeline: { kind: 'date', date: WEEK.fri, time: '07:30' } },
    { id: 8, timeline: { kind: 'date', date: '2026-12-08', time: null } },
  ] as { id: number; timeline: ActionTimeline | null }[];
  assert.deepEqual(sortByActionTimeline(items).map((x) => x.id), [8, 5, 7, 4, 2, 3, 1, 6]);
  // The input is left as it was.
  assert.deepEqual(items.map((x) => x.id), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(compareByTimeline(null, null), 0);
  // With today known, what is coming up leads and days gone by follow (the most recent first), before undated ones.
  const more = [...items, { id: 9, timeline: { kind: 'date', date: '2026-12-11', time: null } }] as typeof items;
  assert.deepEqual(sortByActionTimeline(more, WEEK.mon).map((x) => x.id), [5, 7, 4, 2, 3, 9, 8, 1, 6]);
});
