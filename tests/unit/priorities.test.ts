import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assignPriority, movePriority, wouldBump } from '../../shared/priorities.ts';

test('assignPriority: insert pushes down, a fourth is bumped, moves, removal, clamping', () => {
  assert.deepEqual(assignPriority([1, 2], 9, 1), { list: [9, 1, 2] });
  assert.deepEqual(assignPriority([1, 2, 3], 9, 1), { list: [9, 1, 2], bumped: 3 });
  assert.deepEqual(assignPriority([1, 2, 3], 9, 3), { list: [1, 2, 9], bumped: 3 });
  assert.deepEqual(assignPriority([1, 2, 3], 3, 1), { list: [3, 1, 2] }, 'moving within the list bumps nothing');
  assert.deepEqual(assignPriority([1, 2, 3], 2, null), { list: [1, 3] });
  assert.deepEqual(assignPriority([1], 9, 3), { list: [1, 9] }, 'no gaps: #3 of a short list is the end');
  assert.deepEqual(assignPriority([1, 2], 9, 0), { list: [9, 1, 2] });
  assert.deepEqual(assignPriority([1, 2], 9, 7), { list: [1, 2, 9] });
});

test('wouldBump and movePriority', () => {
  assert.equal(wouldBump([1, 2, 3], 9, 2), 3);
  assert.equal(wouldBump([1, 2], 9, 1), undefined);
  assert.equal(wouldBump([1, 2, 3], 2, 1), undefined);
  assert.deepEqual(movePriority([1, 2, 3], 2, -1), [2, 1, 3]);
  assert.deepEqual(movePriority([1, 2, 3], 2, 1), [1, 3, 2]);
  assert.deepEqual(movePriority([1, 2, 3], 1, -1), [1, 2, 3]);
  assert.deepEqual(movePriority([1, 2, 3], 3, 1), [1, 2, 3]);
  assert.deepEqual(movePriority([1, 2, 3], 8, 1), [1, 2, 3]);
});
