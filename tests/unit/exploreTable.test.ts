/** Explore's own table helpers: sorting the server's mixed cells, and CSV that a spreadsheet cannot run. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareCells, leadingNumber, sortRows } from '../../client/lib/sortRows.ts';
import { csvCell, csvFileName, toCsv } from '../../client/lib/csv.ts';
import { datePresets, missing, otherSettings, analysisFor, setAt, stableJson } from '../../client/features/insights/exploreSpec.ts';

test('cells sort by the number they start with, words after numbers, empty cells last', () => {
  assert.equal(leadingNumber('+2'), 2);
  assert.equal(leadingNumber('−1.5'), -1.5);
  assert.equal(leadingNumber('7 (3 Dec 2026)'), 7);
  assert.equal(leadingNumber('40%'), 40);
  assert.equal(leadingNumber('Maya'), null);
  assert.ok(compareCells('9', '10') < 0, 'numerically, not as text');
  assert.ok(compareCells(3, 'Maya') < 0);
  assert.ok(compareCells(null, 1) > 0);
  const rows = [['Ana', '+1'], ['Ben', null], ['Cy', '−2'], ['Dee', '+3'], ['Average of 3', '+0.7']];
  assert.deepEqual(sortRows(rows, 1, 'desc').map((r) => r[0]), ['Dee', 'Ana', 'Cy', 'Ben', 'Average of 3']);
  assert.deepEqual(sortRows(rows, 1, 'asc').map((r) => r[0]), ['Cy', 'Ana', 'Dee', 'Ben', 'Average of 3']);
  assert.equal(sortRows(rows, null, 'asc'), rows, 'no column: the server’s order');
});

test('CSV: quoted where needed, formulas defused, signed numbers kept', () => {
  assert.equal(csvCell('a, "b"'), '"a, ""b"""');
  assert.equal(csvCell('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"');
  assert.equal(csvCell('@sum'), "'@sum");
  assert.equal(csvCell('+2'), '+2');
  assert.equal(csvCell('-1.5'), '-1.5');
  assert.equal(csvCell(null), '');
  assert.equal(toCsv(['A', 'B'], [[1, 'x\ny']]), 'A,B\r\n1,"x\ny"');
  assert.equal(csvFileName('Change in care average: All dreamers'), 'change-in-care-average-all-dreamers.csv');
});

test('the form’s settings: nested keys, what is missing, and settings the form has no field for', () => {
  let input = setAt({}, 'cohort.org_id', 3);
  input = setAt(input, 'period.kind', 'between_dates');
  assert.deepEqual(input, { cohort: { org_id: 3 }, period: { kind: 'between_dates' } });
  assert.deepEqual(setAt(input, 'cohort.org_id', undefined), { period: { kind: 'between_dates' } }, 'an emptied object goes');
  const change = analysisFor('measure_change')!;
  assert.deepEqual(missing(change, { measure: 'commitment', period: { kind: 'between_dates' } }), ['Between: choose both days.']);
  assert.deepEqual(missing(change, { measure: 'commitment', period: { kind: 'group_start_to_finish' } }), ['Who: choose the group.']);
  assert.deepEqual(missing(change, change.defaults), []);
  assert.deepEqual(otherSettings(analysisFor('kpi_reviews')!, { person_id: 2, mystery: 1 }), [['mystery', 1]]);
  assert.equal(stableJson({ b: 1, a: { d: 2, c: [1] } }), stableJson({ a: { c: [1], d: 2 }, b: 1 }));
  const p = Object.fromEntries(datePresets('2026-12-04').map((x) => [x.label, [x.from, x.to]]));
  assert.deepEqual(p['Last 30 days'], ['2026-11-05', '2026-12-04']);
  assert.deepEqual(p['This quarter'], ['2026-10-01', '2026-12-04']);
  assert.deepEqual(p['Since September'], ['2026-09-01', '2026-12-04']);
  assert.deepEqual(Object.fromEntries(datePresets('2026-03-10').map((x) => [x.label, x.from]))['Since September'], '2025-09-01');
});
