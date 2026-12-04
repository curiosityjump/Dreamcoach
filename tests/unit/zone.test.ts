import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addMonths, dayOfInstant, fmtEasternTime, fmtLongDay, fmtMonth, isMonth, lastDayOfMonth, monthEndInstant, monthOfInstant,
  monthRange, monthStartInstant, monthsBetween, unwall, wall, zoneAt, zoneDate,
} from '../../shared/zone.ts';

test('month arithmetic', () => {
  assert.equal(addMonths('2026-10', 12), '2027-10');
  assert.equal(addMonths('2026-12', 1), '2027-01');
  assert.equal(addMonths('2026-01', -1), '2025-12');
  assert.equal(addMonths('2026-03', -15), '2024-12');
  assert.equal(monthsBetween('2026-12', '2027-10'), 10);
  assert.equal(monthsBetween('2027-10', '2026-12'), -10);
  assert.deepEqual(monthRange('2026-11', '2027-02'), ['2026-11', '2026-12', '2027-01', '2027-02']);
  assert.deepEqual(monthRange('2027-02', '2026-11'), []);
  assert.equal(lastDayOfMonth('2028-02'), '2028-02-29');
  assert.equal(lastDayOfMonth('2027-02'), '2027-02-28');
  assert.equal(lastDayOfMonth('2027-10'), '2027-10-31');
  for (const ok of ['2026-01', '2026-12']) assert.ok(isMonth(ok));
  for (const bad of ['2026-13', '2026-00', '2026-1', '2026-01-01', '', null]) assert.ok(!isMonth(bad), String(bad));
});

test('month boundaries follow Eastern time across DST', () => {
  // EST (UTC-5) in winter, EDT (UTC-4) in summer. DST 2026: Mar 8 to Nov 1.
  assert.equal(monthStartInstant('2026-03'), '2026-03-01T05:00:00.000Z');
  assert.equal(monthEndInstant('2026-03'), '2026-04-01T03:59:59.999Z', 'March ends in EDT');
  assert.equal(monthStartInstant('2026-04'), '2026-04-01T04:00:00.000Z');
  assert.equal(monthStartInstant('2026-11'), '2026-11-01T04:00:00.000Z', 'Nov 1 midnight is still EDT (the change is at 2am)');
  assert.equal(monthEndInstant('2026-11'), '2026-12-01T04:59:59.999Z', 'November ends in EST');
  assert.equal(monthEndInstant('2026-12'), '2027-01-01T04:59:59.999Z');
  // The owner's example: a program ending October 2026 expires at end of day ET on October 31, 2027.
  assert.equal(monthEndInstant('2027-10'), '2027-11-01T03:59:59.999Z');
});

test('instants fall in their Eastern month and day', () => {
  // 11:30pm ET on the 31st belongs to that month, though it is already the 1st in UTC.
  assert.equal(monthOfInstant('2026-11-01T03:30:00.000Z'), '2026-10', 'Oct 31, 11:30pm EDT');
  assert.equal(dayOfInstant('2026-11-01T03:30:00.000Z'), '2026-10-31');
  assert.equal(monthOfInstant('2027-01-01T04:30:00.000Z'), '2026-12', 'Dec 31, 11:30pm EST');
  assert.equal(monthOfInstant('2027-01-01T05:00:00.000Z'), '2027-01', 'midnight ET starts January');
  assert.equal(monthOfInstant('2026-03-31T23:30:00.000Z'), '2026-03');
  assert.equal(monthOfInstant('2026-04-01T03:59:59.999Z'), '2026-03');
  assert.equal(monthOfInstant('2026-04-01T04:00:00.000Z'), '2026-04');
  assert.equal(monthOfInstant(Date.parse('2026-12-04T12:00:00Z')), '2026-12');
  assert.equal(monthOfInstant(new Date('2026-12-04T12:00:00Z')), '2026-12');
});

test('wall/unwall round trip and DST edges', () => {
  for (const iso of ['2026-01-15T17:00:00.000Z', '2026-07-04T02:15:00.000Z', '2026-11-01T05:30:00.000Z', '2026-03-08T07:30:00.000Z']) {
    const t = Date.parse(iso);
    assert.equal(unwall(wall(t)), t, iso);
  }
  // Spring forward: 2:30am never happens on Mar 8 2026; it reads as 1:30 EST.
  assert.equal(new Date(unwall(Date.UTC(2026, 2, 8, 2, 30))).toISOString(), '2026-03-08T06:30:00.000Z');
  // Fall back: 1:30am happens twice on Nov 1 2026; the first (EDT) is picked.
  assert.equal(new Date(unwall(Date.UTC(2026, 10, 1, 1, 30))).toISOString(), '2026-11-01T05:30:00.000Z');
});

test('the seed helpers keep their meaning (zoneAt, zoneDate)', () => {
  assert.equal(zoneAt(new Date('2026-01-15T00:00:00Z')), '2026-01-15T20:00:00.000Z', '3pm EST');
  assert.equal(zoneAt(new Date('2026-07-15T00:00:00Z'), 9, 30), '2026-07-15T13:30:00.000Z', '9:30am EDT');
  assert.equal(zoneDate(Date.parse('2026-11-01T03:30:00Z')).toISOString(), '2026-10-31T00:00:00.000Z');
});

test('formatting', () => {
  assert.equal(fmtMonth('2027-10'), 'October 2027');
  assert.equal(fmtMonth('2027-10', true), 'Oct 2027');
  assert.equal(fmtLongDay('2027-10-31'), 'October 31, 2027');
  assert.equal(fmtEasternTime('2026-11-01T03:30:00.000Z'), '11:30 PM');
  assert.equal(fmtEasternTime('2026-12-04T17:05:00.000Z'), '12:05 PM');
  assert.equal(fmtEasternTime('2026-12-04T05:00:00.000Z'), '12:00 AM');
});
