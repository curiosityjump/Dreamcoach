/** The coaching session's worksheet columns (DECISIONS #183): six by default, + and × relative to that, hidden sessions. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_WORKSHEET_PREFS, WORKSHEET_MIN_COLUMNS, changeFuture, dateOrderNote, futureColumns, futureFloor, hiddenNow, parseWorksheetPrefs, setHidden, slotWrite, worksheetColumns } from '../../client/features/coach/worksheetColumns.ts';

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

/* ---------- Numbered columns (DECISIONS #187) ---------- */

const held = (...nums: number[]) => nums.map((number) => ({ id: 100 + number, number }));
const kinds = (cols: ReturnType<typeof worksheetColumns>) => cols.map((c) => `${c.slot}:${c.kind}`);

test('columns are numbered slots: a blank one before the last used is missed, then the ones to come up to six', () => {
  assert.deepEqual(kinds(worksheetColumns(held(1, 2, 4), DEFAULT_WORKSHEET_PREFS)), ['1:held', '2:held', '3:missed', '4:held', '5:later', '6:later']);
  assert.deepEqual(kinds(worksheetColumns(held(), DEFAULT_WORKSHEET_PREFS)), ['1:later', '2:later', '3:later', '4:later', '5:later', '6:later']);
  // The default counts from the last column used, not from the sessions held: a skip never makes the sheet longer.
  assert.deepEqual(kinds(worksheetColumns(held(2, 7), DEFAULT_WORKSHEET_PREFS)), ['1:missed', '2:held', '3:missed', '4:missed', '5:missed', '6:missed', '7:held']);
  const plusOne = changeFuture(4, DEFAULT_WORKSHEET_PREFS, 1);
  assert.equal(worksheetColumns(held(1, 2, 4), plusOne).length, 7);
  // A hidden session leaves the sheet; the blank column stays (there is nothing in it to hide).
  const cols = worksheetColumns(held(1, 2, 4), DEFAULT_WORKSHEET_PREFS, new Set([101]));
  assert.deepEqual(kinds(cols), ['2:held', '3:missed', '4:held', '5:later', '6:later']);
  assert.deepEqual(cols.find((c) => c.slot === 4), { slot: 4, kind: 'held', sessionId: 104 });
});

test('typing into a column: write into its session, move an empty open session on, or record a session there', () => {
  const sessions = held(1, 2, 3);
  const openEmpty = { number: 3, status: 'in_progress' as const, empty: true };
  assert.equal(slotWrite(2, sessions, openEmpty), 'write', 'a past session: changed where it is');
  assert.equal(slotWrite(3, sessions, openEmpty), 'write');
  assert.equal(slotWrite(4, sessions, openEmpty), 'move', 'missed Session 3: the empty open one becomes Session 4');
  assert.equal(slotWrite(6, sessions, openEmpty), 'move');
  // Once anything is recorded in the open session, a blank column gets a session of its own.
  assert.equal(slotWrite(4, sessions, { ...openEmpty, empty: false }), 'record');
  // A blank column before the open one is a meeting not logged at the time: recorded, never a move backwards.
  assert.equal(slotWrite(2, held(1, 3), { number: 3, status: 'in_progress', empty: true }), 'record');
  // A completed session open on the page never moves.
  assert.equal(slotWrite(4, sessions, { number: 3, status: 'completed', empty: true }), 'record');
  assert.equal(slotWrite(4, sessions, null), 'record');
});

test('while the open session is in progress in the last column, there is always a next column to type into', () => {
  const sessions = (status: 'in_progress' | 'completed') => [...held(1, 2, 3, 4, 5, 6, 7, 8).map((s) => ({ ...s, status: 'completed' as const })), { id: 109, number: 9, status }];
  assert.equal(futureFloor(sessions('in_progress'), 109), 1);
  assert.equal(futureFloor(sessions('completed'), 109), 0, 'a completed session needs no skip column');
  assert.equal(futureFloor(sessions('in_progress'), 105), 0, 'another session open on the page');
  assert.equal(futureFloor(sessions('in_progress'), null), 0);
  // Nine held, the ninth open: Session 10 is there without a +.
  assert.deepEqual(kinds(worksheetColumns(held(1, 2, 3, 4, 5, 6, 7, 8, 9), DEFAULT_WORKSHEET_PREFS, new Set(), 1)).slice(-2), ['9:held', '10:later']);
  assert.equal(futureColumns(9, DEFAULT_WORKSHEET_PREFS, 1), 1);
  assert.equal(futureColumns(3, DEFAULT_WORKSHEET_PREFS, 1), 3, 'below six the default already has more');
  // + and × still work from there: + adds a second, × takes the one there away.
  assert.equal(futureColumns(9, changeFuture(9, DEFAULT_WORKSHEET_PREFS, 1, 1), 1), 2);
  assert.equal(futureColumns(9, changeFuture(9, DEFAULT_WORKSHEET_PREFS, -1, 1), 1), 0);
});

test('a session date out of column order is said, calmly; numbers stay', () => {
  const sessions = [{ number: 2, occurredAt: '2026-10-01T10:00:00Z' }, { number: 3, occurredAt: '2026-12-11T10:00:00Z' }, { number: 5, occurredAt: '2026-12-15T10:00:00Z' }];
  assert.equal(dateOrderNote(4, '2026-12-12T10:00:00Z', sessions), null);
  assert.equal(dateOrderNote(4, '2026-11-01T15:00:00Z', sessions), 'This is earlier than Session 3’s date. Session numbers stay as they are.');
  assert.equal(dateOrderNote(4, '2026-12-16T10:00:00Z', sessions), 'This is later than Session 5’s date. Session numbers stay as they are.');
  assert.equal(dateOrderNote(1, '2026-09-01T10:00:00Z', sessions), null, 'nothing before Session 1');
  assert.equal(dateOrderNote(6, '2026-12-14T10:00:00Z', sessions), 'This is earlier than Session 5’s date. Session numbers stay as they are.');
});
