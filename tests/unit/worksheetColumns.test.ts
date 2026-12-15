/** The coaching session's worksheet columns (DECISIONS #183): six by default, + and × relative to that, hidden sessions. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_WORKSHEET_PREFS, WORKSHEET_MIN_COLUMNS, changeFuture, futureColumns, hiddenNow, parseWorksheetPrefs, setHidden } from '../../client/features/coach/worksheetColumns.ts';

test('six columns by default: empty ones fill up to six, none once six sessions are held', () => {
  assert.equal(WORKSHEET_MIN_COLUMNS, 6);
  assert.equal(futureColumns(1, DEFAULT_WORKSHEET_PREFS), 5);
  assert.equal(futureColumns(3, DEFAULT_WORKSHEET_PREFS), 3);
  assert.equal(futureColumns(6, DEFAULT_WORKSHEET_PREFS), 0);
  assert.equal(futureColumns(9, DEFAULT_WORKSHEET_PREFS), 0);
});

test('+ adds one empty column and × deletes one, never below none', () => {
  const added = changeFuture(3, DEFAULT_WORKSHEET_PREFS, 1);
  assert.equal(futureColumns(3, added), 4);
  const deleted = changeFuture(3, changeFuture(3, DEFAULT_WORKSHEET_PREFS, -1), -1);
  assert.equal(futureColumns(3, deleted), 1);
  let none = DEFAULT_WORKSHEET_PREFS;
  for (let i = 0; i < 8; i++) none = changeFuture(3, none, -1);
  assert.equal(futureColumns(3, none), 0);
  // A + after deleting everything always shows a column.
  assert.equal(futureColumns(3, changeFuture(3, none, 1)), 1);
});

test('an added column stays added as sessions are held, and the sheet grows past six', () => {
  const plusOne = changeFuture(1, DEFAULT_WORKSHEET_PREFS, 1); // Session 1: 7 columns
  assert.equal(1 + futureColumns(1, plusOne), 7);
  assert.equal(3 + futureColumns(3, plusOne), 7); // Session 3: still 7
  assert.equal(8 + futureColumns(8, plusOne), 9); // Session 8: grown, one empty column kept
  assert.equal(futureColumns(8, changeFuture(8, DEFAULT_WORKSHEET_PREFS, 1)), 1);
});

test('hidden sessions: never the open one, only sessions still held', () => {
  let p = setHidden(DEFAULT_WORKSHEET_PREFS, 11, true);
  p = setHidden(p, 12, true);
  p = setHidden(p, 99, true);
  assert.deepEqual([...hiddenNow(p, [11, 12, 13], 12)], [11]);
  assert.deepEqual(setHidden(p, 11, false).hidden, [12, 99]);
  assert.deepEqual(setHidden(p, 11, true).hidden, [12, 99, 11]);
});

test('what was stored is read carefully; anything odd gives the default', () => {
  assert.deepEqual(parseWorksheetPrefs(null), DEFAULT_WORKSHEET_PREFS);
  assert.deepEqual(parseWorksheetPrefs('not json'), DEFAULT_WORKSHEET_PREFS);
  assert.deepEqual(parseWorksheetPrefs('null'), { extra: 0, hidden: [] });
  assert.deepEqual(parseWorksheetPrefs('{"extra":2,"hidden":[4,"x",5.5,6]}'), { extra: 2, hidden: [4, 6] });
  assert.deepEqual(parseWorksheetPrefs('{"extra":1e9}'), { extra: 50, hidden: [] });
});
