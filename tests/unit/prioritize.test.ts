import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupKey, mergeOrder, pairKey, pairs, rank, type Results } from '../../shared/prioritize.ts';

const win = (...ws: [string, string][]): Results => Object.fromEntries(ws.map(([w, l]) => [pairKey(w, l), w]));

test('pairs are asked 1v2, 1v3 … then 2v3 …; seven items make 21', () => {
  assert.deepEqual(pairs(['a', 'b', 'c']), [['a', 'b'], ['a', 'c'], ['b', 'c']]);
  assert.equal(pairs(['a', 'b', 'c', 'd', 'e', 'f', 'g']).length, 21);
  assert.equal(pairKey('b', 'a'), pairKey('a', 'b'));
});

test('order is most wins first', () => {
  assert.deepEqual(rank(['a', 'b', 'c'], win(['c', 'a'], ['c', 'b'], ['b', 'a'])), { order: ['c', 'b', 'a'] });
});

test('a two-way tie goes to whoever won their own comparison', () => {
  // a beats c and d; b beats a and c; c beats d; d beats b → a and b have two wins each, and b beat a.
  const r = win(['b', 'a'], ['a', 'c'], ['a', 'd'], ['b', 'c'], ['d', 'b'], ['c', 'd']);
  assert.deepEqual(rank(['a', 'b', 'c', 'd'], r), { order: ['b', 'a', 'c', 'd'] });
});

test('a three-way cycle comes back as a tie until the person picks who goes first', () => {
  const r = win(['a', 'b'], ['b', 'c'], ['c', 'a']);
  assert.deepEqual(rank(['a', 'b', 'c'], r), { tie: ['a', 'b', 'c'] });
  assert.deepEqual(rank(['a', 'b', 'c'], r, { [groupKey(['a', 'b', 'c'])]: 'a' }), { order: ['a', 'b', 'c'] });
  assert.deepEqual(rank(['a', 'b', 'c'], r, { [groupKey(['c', 'a', 'b'])]: 'b' }), { order: ['b', 'c', 'a'] });
  assert.deepEqual(rank(['a', 'b', 'c'], r, { [groupKey(['a', 'b', 'c'])]: 'c' }), { order: ['c', 'a', 'b'] });
  assert.deepEqual(rank(['a', 'b', 'c'], r, { [groupKey(['a', 'b', 'c'])]: 'zzz' }), { tie: ['a', 'b', 'c'] }, 'a pick outside the group is ignored');
});

test('nothing answered: two keep their order, three or more are a tie in their own order; one or none is itself', () => {
  assert.deepEqual(rank(['x', 'y'], {}), { order: ['x', 'y'] });
  assert.deepEqual(rank(['x', 'y', 'z'], {}), { tie: ['x', 'y', 'z'] });
  assert.deepEqual(rank(['x'], {}), { order: ['x'] });
  assert.deepEqual(rank([], {}), { order: [] });
});

test('mergeOrder puts the compared ones first and leaves the rest as they were', () => {
  assert.deepEqual(mergeOrder([1, 2, 3, 4, 5], [4, 2]), [4, 2, 1, 3, 5]);
  assert.deepEqual(mergeOrder([1, 2, 3], [9, 3]), [3, 1, 2], 'an id that left the column is ignored');
});
