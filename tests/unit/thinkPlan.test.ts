import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isEmptyUpdate, mergeChecklist, newSteps, previewUpdate, updateDate } from '../../shared/thinkPlan.ts';
import type { TaskSnapshot } from '../../shared/types.ts';

const before: TaskSnapshot = {
  id: 41, rev: 3, projectId: 12, projectName: 'Graduation', title: 'Book the community room', description: 'Seats eighty.',
  checklist: [{ id: 'a1', text: 'Call the venue', done: true }, { id: 'b2', text: 'Confirm date', done: true }, { id: 'c3', text: 'Pay the deposit', done: false }],
  dueOn: '2026-12-04', dueKind: 'target', assignee: { id: 1, name: 'Maya Thompson', initials: 'MT' }, priority: 'normal',
};
const item = (over: object = {}) => ({ tasks: [] as string[], notes: '', when: '', deadline: false, importance: '' as const, ...over });

test('previewUpdate: kept steps keep their ids and ticks, new ones are marked, the rest come off', () => {
  const p = previewUpdate(before, item({ tasks: ['  call the  VENUE ', 'Confirm date', 'Send the contract'] }));
  assert.deepEqual(p.checklist, [
    { id: 'a1', text: 'Call the venue', done: true, isNew: false },
    { id: 'b2', text: 'Confirm date', done: true, isNew: false },
    { id: null, text: 'Send the contract', done: false, isNew: true },
  ]);
  assert.deepEqual(p.comesOff.map((c) => c.id), ['c3']);
  assert.equal(isEmptyUpdate(p), false);
});

test('previewUpdate: an empty list leaves the checklist alone; each change is one line in words', () => {
  const none = previewUpdate(before, item());
  assert.equal(none.checklist, null);
  assert.deepEqual(none.comesOff, []);
  assert.ok(isEmptyUpdate(none));
  const p = previewUpdate(before, item({ notes: ' The deposit is paid. ', when: '2026-12-09', deadline: true, importance: 'high', assignee: { id: 2, name: 'Priya Nair', initials: 'PN' } }));
  assert.equal(p.addsToDescription, 'The deposit is paid.');
  assert.deepEqual(p.changes, [
    { field: 'date', label: 'Date', from: 'Target Dec 4', to: 'Deadline Dec 9' },
    { field: 'who', label: 'Who', from: 'Maya Thompson', to: 'Priya Nair' },
    { field: 'importance', label: 'Importance', from: 'Normal', to: 'Important' },
  ]);
  assert.deepEqual(previewUpdate(before, item({ when: '2026-12-04', importance: 'normal', assignee: before.assignee })).changes, [], 'the same values are not changes');
  assert.deepEqual(previewUpdate({ ...before, dueOn: null, assignee: null }, item({ when: '2026-12-09', assignee: before.assignee })).changes.map((c) => [c.from, c.to]), [['No date', 'Target Dec 9'], ['No one', 'Maya Thompson']]);
});

test('updateDate: a date only when one was said; a bare "deadline" turns the existing date into one', () => {
  assert.equal(updateDate(before, { when: '', deadline: false }), null);
  assert.equal(updateDate(before, { when: 'next week', deadline: false }), null);
  assert.deepEqual(updateDate(before, { when: '', deadline: true }), { dueOn: '2026-12-04', dueKind: 'deadline' });
  assert.equal(updateDate({ dueOn: null, dueKind: 'target' }, { when: '', deadline: true }), null);
  assert.deepEqual(updateDate(before, { when: '2026-12-09', deadline: false }), { dueOn: '2026-12-09', dueKind: 'target' });
});

test('mergeChecklist: only steps the person saw under "Comes off" are removed, so a teammate’s later step survives', () => {
  const now = [...before.checklist, { id: 'd4', text: 'Ask about parking', done: false }]; // added after the plan was made
  const merged = mergeChecklist(now, ['Call the venue', 'Confirm date', 'Send the contract'], ['c3']);
  assert.deepEqual(merged.map((s) => [s.id, s.text, s.done]), [['a1', 'Call the venue', true], ['b2', 'Confirm date', true], [null, 'Send the contract', false], ['d4', 'Ask about parking', false]]);
  assert.deepEqual(mergeChecklist(now, ['Confirm date'], []).map((s) => s.id), ['b2', 'a1', 'c3', 'd4'], 'nothing is removed without its id');
  assert.deepEqual(mergeChecklist(now, [], ['a1', 'b2']).map((s) => s.id), ['a1', 'b2', 'c3', 'd4'], 'an empty list changes nothing');
  assert.deepEqual(mergeChecklist(now, ['New', 'new ', 'NEW'], []).filter((s) => s.isNew).length, 1, 'repeats collapse');
});

test('newSteps: only what is not already there', () => {
  assert.deepEqual(newSteps(before.checklist, ['pay the deposit', 'Order chairs', ' ', 'order  chairs']), ['Order chairs']);
});
