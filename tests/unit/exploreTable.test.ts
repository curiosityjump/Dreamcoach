/** Explore's own table helpers: sorting the server's mixed cells, and CSV that a spreadsheet cannot run. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareCells, leadingDate, leadingNumber, sortRows } from '../../client/lib/sortRows.ts';
import { csvCell, csvFileName, toCsv } from '../../client/lib/csv.ts';
import { changeSetting, datePresets, describeSetting, missing, otherSettings, analysisFor, setAt, settingLabel, stableJson } from '../../client/features/insights/exploreSpec.ts';
import type { ExploreCatalog } from '../../shared/explore.ts';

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

test('days and months sort by date, not by the day of the month or the month’s name', () => {
  assert.equal(leadingDate('16 Apr 2026'), 20260416);
  assert.equal(leadingDate('Apr 2026'), 20260400);
  assert.equal(leadingDate('Target 24 Dec 2026'), 20261224);
  assert.equal(leadingDate('Deadline 2 Dec 2026 (missed)'), 20261202);
  assert.equal(leadingDate('target Jan 2027'), 20270100);
  assert.equal(leadingDate('2026-04-16'), 20260416);
  assert.equal(leadingDate('7 (3 Dec 2026)'), null, 'a count with a date beside it is a count');
  assert.equal(leadingDate('60% (1 May 2026)'), null);
  assert.equal(leadingDate('Maya Thompson'), null);
  assert.equal(leadingDate('Within a year'), null);
  assert.equal(leadingDate('Marketing 2026'), null, 'a word that starts like a month is a word');
  assert.equal(leadingDate('16 December 2026'), 20261216);
  // person_measure_history and kpi_values "Date" columns, as the reviewers found them.
  const days = ['3 Jun 2026', '5 Nov 2026', '9 Oct 2026', '11 Sep 2026', '14 Jul 2026', '16 Apr 2026', '18 Aug 2026', '18 May 2026'].map((d) => [d]);
  assert.deepEqual(sortRows(days, 0, 'asc').map((r) => r[0]), ['16 Apr 2026', '18 May 2026', '3 Jun 2026', '14 Jul 2026', '18 Aug 2026', '11 Sep 2026', '9 Oct 2026', '5 Nov 2026']);
  assert.deepEqual(sortRows([['1 Dec 2026'], ['3 Nov 2026'], ['3 Sep 2026'], ['4 Oct 2026']], 0, 'desc').map((r) => r[0]), ['1 Dec 2026', '3 Nov 2026', '4 Oct 2026', '3 Sep 2026']);
  // measure_over_time and count_activity "Month" columns.
  const months = ['Apr 2026', 'Aug 2026', 'Dec 2026', 'Jul 2026', 'Jun 2026', 'May 2026', 'Nov 2026', 'Oct 2026', 'Sep 2026', 'Jan 2027'].map((m) => [m]);
  assert.deepEqual(sortRows(months, 0, 'asc').map((r) => r[0]), ['Apr 2026', 'May 2026', 'Jun 2026', 'Jul 2026', 'Aug 2026', 'Sep 2026', 'Oct 2026', 'Nov 2026', 'Dec 2026', 'Jan 2027']);
  // project_tasks "Date": words before the day; a task with no date goes after the dated ones.
  assert.deepEqual(sortRows([['Target 24 Dec 2026'], ['No date'], ['Deadline 2 Dec 2026 (missed)'], ['Target 3 Jan 2027']], 0, 'asc').map((r) => r[0]), ['Deadline 2 Dec 2026 (missed)', 'Target 24 Dec 2026', 'Target 3 Jan 2027', 'No date']);
  assert.ok(compareCells('9', '10') < 0, 'plain numbers still sort as numbers');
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

test('a change on the form clears what it makes meaningless, and hidden settings are never out of sight', () => {
  // Another group: the old group's session goes with it.
  const fb = analysisFor('group_session_feedback')!;
  assert.deepEqual(changeSetting(fb, { group_id: 1, session_id: 2 }, 'group_id', 3), { group_id: 3 });
  assert.deepEqual(changeSetting(fb, { group_id: 1 }, 'session_id', 2), { group_id: 1, session_id: 2 });
  assert.deepEqual(changeSetting(fb, { group_id: 1, session_id: 2 }, 'group_id', 1), { group_id: 1, session_id: 2 }, 'the same group keeps its session');
  // "Only tasks with no one assigned" hides "With", and its person goes.
  const tasks = analysisFor('project_tasks')!;
  assert.deepEqual(changeSetting(tasks, { assignee_id: 2 }, 'unassigned', true), { unassigned: true });
  // A group start to finish hides the dates, which go; switching between the two dated kinds keeps them.
  const change = analysisFor('measure_change')!;
  const dated = { measure: 'care_average', period: { kind: 'between_dates', from: '2026-01-01', to: '2026-06-30' } };
  assert.deepEqual(changeSetting(change, dated, 'period.kind', 'group_start_to_finish'), { measure: 'care_average', period: { kind: 'group_start_to_finish' } });
  assert.deepEqual(changeSetting(change, dated, 'period.kind', 'first_to_last'), { measure: 'care_average', period: { kind: 'first_to_last', from: '2026-01-01', to: '2026-06-30' } });
  const cmp = analysisFor('compare_cohorts')!;
  assert.deepEqual(changeSetting(cmp, { measure: 'care_average', by: 'coach', coach_basis: 'sessions_run' }, 'by', 'org'), { measure: 'care_average', by: 'org' });
  // Settings that arrive with a hidden field (from an AI look-up or an old link) are listed, by their field's words.
  assert.deepEqual(otherSettings(tasks, { assignee_id: 2, unassigned: true }), [['assignee_id', 2]]);
  const cat = { team: [{ id: 2, name: 'Maya Thompson' }] } as unknown as ExploreCatalog;
  assert.deepEqual(describeSetting(tasks, cat, {}, 'assignee_id', 2), { label: 'With', value: 'Maya Thompson' });
  assert.deepEqual(describeSetting(tasks, cat, {}, 'importance', ['critical', 'nice_to_have']), { label: 'Importance (exactly)', value: 'critical, nice to have' });
  assert.equal(settingLabel('limit'), 'At most');
  assert.equal(settingLabel('cohort.something_new'), 'Something new');
  // Every setting Find tasks can take has a field or a plain name: none shows as a raw name.
  for (const k of ['column', 'date_kind', 'due_from', 'due_to', 'done_from', 'done_to', 'importance', 'limit']) {
    assert.ok(!/_/.test(describeSetting(tasks, cat, {}, k, 'x').label), k);
  }
});
