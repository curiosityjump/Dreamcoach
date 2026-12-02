import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveConflict, taskFields, type TaskFields } from '../../shared/taskMerge.ts';

const theirs = (over: Partial<TaskFields> = {}): TaskFields => ({ title: 'Book the room', description: 'Seats eighty.', assigneeId: 3, dueOn: '2026-12-04', dueKind: 'target', priority: 'normal', ...over });

test('the other person changed a different field: send mine again', () => {
  assert.deepEqual(resolveConflict({ dueOn: '2026-12-04' }, { dueOn: '2026-12-12' }, theirs({ title: 'Book the big room' })), { kind: 'retry', send: { dueOn: '2026-12-12' } });
});

test('same field, same value: nothing left to send', () => {
  assert.deepEqual(resolveConflict({ priority: 'normal' }, { priority: 'high' }, theirs({ priority: 'high' })), { kind: 'retry', send: {} });
});

test('same field, different value: a clash that names the field, and nothing of mine is sent for it', () => {
  assert.deepEqual(resolveConflict({ dueOn: '2026-12-04' }, { dueOn: '2026-12-12' }, theirs({ dueOn: '2026-12-09' })), { kind: 'clash', fields: ['dueOn'], send: {} });
  const mixed = resolveConflict({ dueOn: '2026-12-04', dueKind: 'target' }, { dueOn: '2026-12-12', dueKind: 'deadline' }, theirs({ dueOn: '2026-12-09' }));
  assert.deepEqual(mixed, { kind: 'clash', fields: ['dueOn'], send: { dueKind: 'deadline' } });
});

test('description clash; clearing an assignee; an unknown base counts as a clash', () => {
  assert.deepEqual(resolveConflict({ description: 'Seats eighty.' }, { description: 'Seats eighty. Has a stage.' }, theirs({ description: 'Seats ninety.' })).kind, 'clash');
  assert.deepEqual(resolveConflict({ assigneeId: 3 }, { assigneeId: null }, theirs()), { kind: 'retry', send: { assigneeId: null } });
  assert.deepEqual(resolveConflict({}, { title: 'Mine' }, theirs()), { kind: 'clash', fields: ['title'], send: {} });
});

test('taskFields reads a task into patch shape', () => {
  assert.deepEqual(taskFields({ title: 'T', description: '', assignee: { id: 7, name: 'Maya', initials: 'M' }, dueOn: null, dueKind: 'deadline', priority: 'low' }), { title: 'T', description: '', assigneeId: 7, dueOn: null, dueKind: 'deadline', priority: 'low' });
});
