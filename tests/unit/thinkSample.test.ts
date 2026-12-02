import { test } from 'node:test';
import assert from 'node:assert/strict';
import { samplePlan, SAMPLE_MAX } from '../../server/teamThinkSample.ts';

const data = {
  projects: [{ id: 12, name: 'Dream Series graduation' }, { id: 13, name: 'Coach onboarding' }],
  tasks: [{ id: 41, title: 'Book the community room', projectId: 12 }, { id: 52, title: 'Record a sample session walkthrough', projectId: 13 }],
};

test('the seeded example gives a task, an idea and a note on an existing task', () => {
  const plan = samplePlan('The invitations still have not gone out. Maybe one day we film a highlights video. Book the community room: the deposit is paid now.', data);
  assert.ok(plan.summary.startsWith('Sample plan.'));
  assert.deepEqual(plan.items.map((i) => [i.ref, i.kind]), [['i1', 'task'], ['i2', 'idea'], ['i3', 'comment']]);
  assert.deepEqual([plan.items[0]!.title, plan.items[0]!.projectId], ['The invitations still have not gone out', 12], 'no project named: the most recently active one');
  assert.equal(plan.items[1]!.title, 'Film a highlights video');
  assert.deepEqual([plan.items[2]!.taskId, plan.items[2]!.title, plan.items[2]!.notes], [41, 'Book the community room', 'The deposit is paid now']);
  assert.ok(plan.items.every((i) => i.when === '' && i.who === '' && i.deadline === false && i.importance === ''), 'never a date, person or importance');
});

test('a named project gets the task; at most eight items; feedback does not change it and the summary says so', () => {
  assert.equal(samplePlan('Write a welcome note for coach onboarding', data).items[0]!.projectId, 13);
  const many = samplePlan(Array.from({ length: 12 }, (_, i) => `Thing number ${i + 1}`).join('. '), data);
  assert.equal(many.items.length, SAMPLE_MAX);
  const again = samplePlan('Order the cake.', data, true);
  assert.ok(again.summary.startsWith('Sample plan.') && again.summary.includes('does not read change requests'));
  assert.deepEqual(again.items, samplePlan('Order the cake.', data).items);
});

test('nothing to sort, and no open project', () => {
  const empty = samplePlan(' .. ', data);
  assert.deepEqual(empty.items, []);
  assert.ok(empty.summary.startsWith('Sample plan.'));
  assert.equal(samplePlan('Order the cake', { projects: [], tasks: [] }).items[0]!.kind, 'idea');
});
