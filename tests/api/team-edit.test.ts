import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client, type TestServer } from './helpers.ts';
import { ensureAdmin } from '../../server/admin.ts';
import { addDays } from '../../shared/teamDates.ts';

let s: TestServer;
let maya: Client, daniel: Client, dir: Client, dreamer: Client, admin: Client;
const as = async (email: string, pw?: string) => { const c = new Client(s.base); await c.login(email, pw); return c; };
const today = new Date().toISOString().slice(0, 10);
before(async () => {
  s = await startServer();
  [maya, daniel, dir, dreamer] = await Promise.all(['maya', 'daniel', 'director', 'alicia'].map((n) => as(`${n}@dreamcoach.demo`))) as [Client, Client, Client, Client];
  process.env.DC_ADMIN_EMAIL = 'admin@example.org'; process.env.DC_ADMIN_PASSWORD = 'admin-pass-2026';
  ensureAdmin(s.db);
  admin = await as('admin@example.org', 'admin-pass-2026');
});
after(async () => { await s.close(); });

/** A fresh project (three columns) with tasks, made by Maya. */
async function board(name: string, titles: string[] = []) {
  const p = (await maya.post('/team/projects', { name })).body;
  const tasks = [];
  for (const title of titles) tasks.push((await maya.post(`/team/projects/${p.id}/tasks`, { title })).body);
  return { p, cols: p.columns as { id: number; name: string; isDone: boolean }[], tasks };
}
const task = async (c: Client, projectId: number, id: number) => (await c.get(`/team/projects/${projectId}`)).body.tasks.find((t: any) => t.id === id);

test('overwrite fix: a stale edit is refused with the current task; nothing is lost and a retry lands both changes', async () => {
  const { p, cols, tasks: [t] } = await board('Overwrite', ['Shared task']);
  assert.deepEqual([t.rev, t.updatedBy, t.dueKind, t.topFor], [1, null, 'target', []]);
  // Maya and Daniel both have the task open at rev 1.
  const a = await maya.patch(`/team/tasks/${t.id}`, { rev: 1, title: 'Shared task, renamed' });
  assert.deepEqual([a.status, a.body.rev, a.body.updatedBy.name], [200, 2, 'Maya Thompson']);
  const b = await daniel.patch(`/team/tasks/${t.id}`, { rev: 1, dueOn: '2030-01-01' });
  assert.deepEqual([b.status, b.body.code, b.body.error], [409, 'conflict', 'Someone else changed this task.']);
  assert.deepEqual([b.body.task.title, b.body.task.rev, b.body.task.dueOn, b.body.task.updatedBy.name], ['Shared task, renamed', 2, null, 'Maya Thompson'], 'the 409 carries the task as it is now, and nothing was written');
  const again = await daniel.patch(`/team/tasks/${t.id}`, { rev: b.body.task.rev, dueOn: '2030-01-01' });
  assert.deepEqual([again.status, again.body.title, again.body.dueOn, again.body.rev, again.body.updatedBy.name], [200, 'Shared task, renamed', '2030-01-01', 3, 'Daniel Okafor']);

  // An old browser tab (no rev) is told to reload instead of silently overwriting.
  for (const body of [{ title: 'From an old tab' }, { description: 'x' }, { assigneeId: null }, { dueOn: null }, { dueKind: 'deadline' }, { priority: 'high' }, { checklist: [] }, { labels: ['x'] }, { rev: 3, labels: [] }]) {
    const r = await maya.patch(`/team/tasks/${t.id}`, body);
    assert.deepEqual([r.status, r.body.code, r.body.error], [400, 'stale_client', 'This page is out of date. Reload it to keep editing.'], JSON.stringify(body));
  }
  assert.equal((await task(maya, p.id, t.id)).title, 'Shared task, renamed');

  // A move needs no rev and does not change it (drag and drop stays last-write-wins).
  const moved = await daniel.patch(`/team/tasks/${t.id}`, { columnId: cols[1]!.id });
  assert.deepEqual([moved.status, moved.body.columnId, moved.body.rev, moved.body.updatedBy.name], [200, cols[1]!.id, 3, 'Daniel Okafor']);
  assert.equal((await maya.patch(`/team/tasks/${t.id}`, { beforeTaskId: null })).body.rev, 3);
  // A move together with content is a content edit.
  assert.equal((await maya.patch(`/team/tasks/${t.id}`, { columnId: cols[0]!.id, title: 'x', rev: 1 })).status, 409);
  assert.equal((await task(maya, p.id, t.id)).columnId, cols[1]!.id, 'a refused edit moves nothing either');
  const both = await maya.patch(`/team/tasks/${t.id}`, { columnId: cols[0]!.id, priority: 'high', rev: 3 });
  assert.deepEqual([both.body.columnId, both.body.priority, both.body.rev], [cols[0]!.id, 'high', 4]);
});

test('checklist steps: stable ids and one-step operations, so two people never undo each other', async () => {
  const { p } = await board('Steps');
  const t = (await maya.post(`/team/projects/${p.id}/tasks`, { title: 'With steps', checklist: [{ text: 'One', done: false }, { text: ' Two ', done: true }, { text: '   ' }] })).body;
  assert.deepEqual(t.checklist.map((i: any) => [i.text, i.done]), [['One', false], ['Two', true]]);
  const [one, two] = t.checklist;
  assert.ok(/^[0-9a-f]{8}$/.test(one.id) && one.id !== two.id);

  // Both start from the same picture and tick different steps: both ticks land.
  const [ra, rb] = await Promise.all([
    maya.post(`/team/tasks/${t.id}/checklist`, { op: 'toggle', itemId: one.id, done: true }),
    daniel.post(`/team/tasks/${t.id}/checklist`, { op: 'toggle', itemId: two.id, done: false }),
  ]);
  assert.deepEqual([ra.status, rb.status], [200, 200]);
  let now = await task(maya, p.id, t.id);
  assert.deepEqual(now.checklist.map((i: any) => [i.id, i.done]), [[one.id, true], [two.id, false]]);
  assert.equal(now.rev, 3, 'each step change moves the rev on');
  // Ticking to the value it already has changes nothing.
  assert.equal((await maya.post(`/team/tasks/${t.id}/checklist`, { op: 'toggle', itemId: one.id, done: true })).body.rev, 3);

  // Two adds: both steps are there.
  await Promise.all([maya.post(`/team/tasks/${t.id}/checklist`, { op: 'add', text: 'From Maya' }), daniel.post(`/team/tasks/${t.id}/checklist`, { op: 'add', text: 'From Daniel' })]);
  now = await task(maya, p.id, t.id);
  assert.deepEqual(now.checklist.map((i: any) => i.text).sort(), ['From Daniel', 'From Maya', 'One', 'Two']);
  assert.equal(new Set(now.checklist.map((i: any) => i.id)).size, 4);
  assert.deepEqual(now.checklist.slice(0, 2).map((i: any) => i.id), [one.id, two.id], 'ids never change');

  // Rename keeps the id and the tick.
  const renamed = (await daniel.post(`/team/tasks/${t.id}/checklist`, { op: 'rename', itemId: one.id, text: ' Step one ' })).body;
  assert.deepEqual(renamed.checklist[0], { id: one.id, text: 'Step one', done: true });
  assert.equal(renamed.updatedBy.name, 'Daniel Okafor');

  // Maya removes a step; Daniel, who still sees it, ticks it → told calmly, with the task as it is now.
  assert.equal((await maya.post(`/team/tasks/${t.id}/checklist`, { op: 'remove', itemId: two.id })).body.checklist.length, 3);
  for (const body of [{ op: 'toggle', itemId: two.id, done: true }, { op: 'rename', itemId: two.id, text: 'x' }, { op: 'remove', itemId: two.id }]) {
    const gone = await daniel.post(`/team/tasks/${t.id}/checklist`, body);
    assert.deepEqual([gone.status, gone.body.code, gone.body.error, gone.body.task.checklist.length], [409, 'gone', 'That step was removed by someone else.', 3]);
  }
  // Bad input and limits.
  assert.equal((await maya.post(`/team/tasks/${t.id}/checklist`, { op: 'add', text: '  ' })).status, 400);
  assert.equal((await maya.post(`/team/tasks/${t.id}/checklist`, { op: 'flip', itemId: one.id })).status, 400);
  assert.equal((await maya.post(`/team/tasks/${t.id}/checklist`, { op: 'rename', itemId: one.id, text: '' })).status, 400);
  const full = (await maya.post(`/team/projects/${p.id}/tasks`, { title: 'Full', checklist: Array.from({ length: 50 }, (_, i) => ({ text: `Step ${i}` })) })).body;
  assert.equal(full.checklist.length, 50);
  assert.equal((await maya.post(`/team/tasks/${full.id}/checklist`, { op: 'add', text: 'One more' })).status, 400);
  // A checklist written without ids (the CSV import, an older writer) gets them on first read, and keeps them.
  s.db.prepare('UPDATE tasks SET checklist = ? WHERE id = ?').run(JSON.stringify([{ text: 'Old style', done: true }]), full.id);
  const healed = await task(maya, p.id, full.id);
  assert.ok(healed.checklist[0].id && healed.checklist[0].done);
  assert.equal((await task(daniel, p.id, full.id)).checklist[0].id, healed.checklist[0].id);
});

test('labels are added and removed one at a time, without regard to case', async () => {
  const { tasks: [t] } = await board('Labels', ['Tagged']);
  const [a, b] = await Promise.all([maya.post(`/team/tasks/${t.id}/labels`, { op: 'add', label: 'Event' }), daniel.post(`/team/tasks/${t.id}/labels`, { op: 'add', label: ' Outreach ' })]);
  assert.deepEqual([a.status, b.status], [200, 200]);
  let now = (await maya.post(`/team/tasks/${t.id}/labels`, { op: 'add', label: 'event' })).body;
  assert.deepEqual([...now.labels].sort(), ['Event', 'Outreach'], 'both adds landed; adding one that is there changes nothing');
  assert.equal(now.rev, 3);
  now = (await maya.post(`/team/tasks/${t.id}/labels`, { op: 'remove', label: 'EVENT' })).body;
  assert.deepEqual([now.labels, now.rev], [['Outreach'], 4]);
  assert.equal((await maya.post(`/team/tasks/${t.id}/labels`, { op: 'remove', label: 'Event' })).body.rev, 4, 'removing one that is not there changes nothing');
  assert.equal((await maya.post(`/team/tasks/${t.id}/labels`, { op: 'add', label: '  ' })).status, 400);
  for (let i = 0; i < 9; i++) await maya.post(`/team/tasks/${t.id}/labels`, { op: 'add', label: `L${i}` });
  assert.equal((await maya.post(`/team/tasks/${t.id}/labels`, { op: 'add', label: 'Eleventh' })).status, 400);
});

test('dates: target or deadline; project counts keep them apart; several dates at once is all or nothing', async () => {
  const { p, cols } = await board('Dates');
  const past = addDays(today, -3), ahead = addDays(today, 5);
  const mk = async (title: string, body: object) => (await maya.post(`/team/projects/${p.id}/tasks`, { title, ...body })).body;
  const target = await mk('Past target', { dueOn: past });
  const deadline = await mk('Missed deadline', { dueOn: past, dueKind: 'deadline' });
  const doneLate = await mk('Done late', { dueOn: past, dueKind: 'deadline', columnId: cols[2]!.id });
  const later = await mk('Later', { dueOn: ahead, dueKind: 'deadline' });
  const todayTask = await mk('Today', { dueOn: today, dueKind: 'deadline' });
  assert.deepEqual([target.dueKind, deadline.dueKind], ['target', 'deadline']);
  assert.equal((await maya.post(`/team/projects/${p.id}/tasks`, { title: 'Bad', dueKind: 'someday' })).status, 400);
  let sum = (await maya.get('/team/projects')).body.find((x: any) => x.id === p.id);
  assert.deepEqual([sum.missedDeadlines, sum.pastTargets, sum.overdue, sum.openTasks], [1, 1, 2, 4], 'done tasks and today are not counted');
  // The kind round-trips through an edit, with or without a date.
  const flipped = (await maya.patch(`/team/tasks/${target.id}`, { rev: target.rev, dueKind: 'deadline' })).body;
  assert.deepEqual([flipped.dueKind, flipped.dueOn, flipped.rev], ['deadline', past, 2]);
  sum = (await maya.get(`/team/projects/${p.id}`)).body;
  assert.deepEqual([sum.missedDeadlines, sum.pastTargets], [2, 0]);
  assert.equal((await maya.patch(`/team/tasks/${later.id}`, { rev: 1, dueOn: null })).body.dueKind, 'deadline', 'a kind without a date is kept, and has no effect');
  assert.equal((await maya.patch(`/team/tasks/${later.id}`, { rev: 2, dueKind: 'weekly' })).status, 400);

  // Fresh start's call: dates only, each task one rev on, each item checked against the rev it was planned from.
  const plain = await mk('Plain target', { dueOn: past });
  const set = await maya.post('/team/tasks/dates', { items: [{ id: target.id, rev: 2, dueOn: ahead }, { id: plain.id, rev: 1, dueOn: null }] });
  assert.equal(set.status, 200);
  assert.deepEqual(set.body.tasks.map((t: any) => [t.id, t.dueOn, t.rev]), [[plain.id, null, 2]]);
  assert.deepEqual(set.body.skipped.map((x: any) => [x.id, x.reason, x.task.dueOn]), [[target.id, 'That task has a deadline, so its date stays.', past]], 'a deadline is never moved by a batch');
  assert.equal((await maya.post('/team/tasks/dates', { items: [{ id: todayTask.id, dueOn: ahead }] })).body.code, 'stale_client', 'an item without a rev is from an old page');

  // A lost update, inside the poll window: Maya's list is from before Daniel's change.
  const slip = await mk('Slipped', { dueOn: past });
  const dan = await daniel.patch(`/team/tasks/${slip.id}`, { rev: slip.rev, dueOn: ahead, dueKind: 'deadline' });
  assert.equal(dan.status, 200);
  const late = await maya.post('/team/tasks/dates', { items: [{ id: slip.id, rev: slip.rev, dueOn: addDays(today, 9) }] });
  assert.deepEqual([late.status, late.body.tasks, late.body.skipped[0].reason, late.body.skipped[0].task.dueOn, late.body.skipped[0].task.dueKind], [200, [], 'Someone else changed this task.', ahead, 'deadline']);
  // Undo sends the revs the first call returned; a task changed after that is left alone, so no deadline is made up.
  const fresh = await mk('Fresh', { dueOn: past });
  const first = (await maya.post('/team/tasks/dates', { items: [{ id: fresh.id, rev: fresh.rev, dueOn: ahead }] })).body.tasks[0];
  const undo = await maya.post('/team/tasks/dates', { items: [{ id: fresh.id, rev: first.rev, dueOn: past }] });
  assert.deepEqual([undo.body.tasks[0].dueOn, undo.body.tasks[0].rev], [past, first.rev + 1]);
  const again = (await maya.post('/team/tasks/dates', { items: [{ id: fresh.id, rev: first.rev + 1, dueOn: ahead }] })).body.tasks[0];
  await daniel.patch(`/team/tasks/${fresh.id}`, { rev: again.rev, dueKind: 'deadline' });
  const lateUndo = await maya.post('/team/tasks/dates', { items: [{ id: fresh.id, rev: again.rev, dueOn: past }] });
  assert.deepEqual([lateUndo.body.tasks, (await task(maya, p.id, fresh.id)).dueOn, (await task(maya, p.id, fresh.id)).dueKind], [[], ahead, 'deadline']);
  // A done task is left alone.
  const doneNow = await maya.post('/team/tasks/dates', { items: [{ id: doneLate.id, rev: doneLate.rev, dueOn: ahead }] });
  assert.deepEqual([doneNow.body.tasks, doneNow.body.skipped[0].reason], [[], 'That task is done or archived now.']);
  // An id from the other realm is skipped, never changed; a bad date anywhere changes nothing.
  const real = (await admin.post('/team/projects', { name: 'Real' })).body;
  const realTask = (await admin.post(`/team/projects/${real.id}/tasks`, { title: 'Real task' })).body;
  const mixed = await maya.post('/team/tasks/dates', { items: [{ id: realTask.id, rev: 1, dueOn: ahead }] });
  assert.deepEqual([mixed.status, mixed.body.skipped[0].task], [200, null]);
  assert.equal((await admin.get(`/team/projects/${real.id}`)).body.tasks[0].dueOn, null);
  const later2 = await mk('Later two', { dueOn: past });
  assert.equal((await maya.post('/team/tasks/dates', { items: [{ id: later2.id, rev: 1, dueOn: ahead }, { id: doneLate.id, rev: 1, dueOn: 'soon' }] })).status, 400);
  assert.equal((await task(maya, p.id, later2.id)).dueOn, past, 'a bad date anywhere changes nothing');
  assert.equal((await maya.post('/team/tasks/dates', { items: [] })).status, 400);
  assert.equal((await maya.post('/team/tasks/dates', { items: Array.from({ length: 51 }, () => ({ id: later2.id, rev: 1, dueOn: null })) })).status, 400);
});

test('dates are counted in the person’s own day (the browser’s time zone)', async () => {
  const { p } = await board('Time zones');
  const utcToday = new Date().toISOString().slice(0, 10);
  await maya.post(`/team/projects/${p.id}/tasks`, { title: 'Due today (UTC)', dueOn: utcToday, dueKind: 'deadline' });
  const at = async (offset: number | null) => (await maya.get(`/team/projects/${p.id}`, offset == null ? {} : { 'x-dc-tz-offset': String(offset) })).body.missedDeadlines;
  // 14 hours ahead it is tomorrow somewhere (unless UTC is already past 10:00, when it is tomorrow there anyway);
  // 12 hours behind it may still be yesterday. Work out what each place's day is and check against it.
  const dayAt = (offset: number) => new Date(Date.now() + offset * 60000).toISOString().slice(0, 10);
  assert.equal(await at(null), 0, 'without the header, UTC');
  assert.equal(await at(840), dayAt(840) > utcToday ? 1 : 0, 'where it is already tomorrow, today’s deadline has passed');
  assert.equal(await at(-720), 0, 'where it is still today or yesterday, it has not');
  assert.equal(await at(9999), 0, 'a nonsense offset is ignored');
});

test('put a column in order: listed tasks first, the rest keep their order; nothing from another column', async () => {
  const { p, cols, tasks } = await board('Order', ['A', 'B', 'C', 'D']);
  const [a, b, c, d] = tasks.map((t: any) => t.id) as [number, number, number, number];
  const titles = async () => (await maya.get(`/team/projects/${p.id}`)).body.tasks.filter((t: any) => t.columnId === cols[0]!.id).map((t: any) => t.title);
  const r = await maya.put(`/team/projects/${p.id}/columns/${cols[0]!.id}/order`, { taskIds: [d, b] });
  assert.equal(r.status, 200);
  assert.deepEqual(await titles(), ['D', 'B', 'A', 'C']);
  assert.ok(r.body.tasks.every((t: any) => t.rev === 1), 'ordering is a move: no rev changes');
  await maya.patch(`/team/tasks/${c}`, { columnId: cols[1]!.id });
  assert.equal((await maya.put(`/team/projects/${p.id}/columns/${cols[0]!.id}/order`, { taskIds: [a, c] })).status, 400);
  assert.equal((await maya.put(`/team/projects/${p.id}/columns/${cols[0]!.id}/order`, { taskIds: [a, a] })).status, 400);
  assert.equal((await maya.put(`/team/projects/${p.id}/columns/${cols[0]!.id}/order`, { taskIds: [] })).status, 400);
  assert.equal((await maya.put(`/team/projects/${p.id}/columns/999999/order`, { taskIds: [a] })).status, 404);
  assert.deepEqual(await titles(), ['D', 'B', 'A']);
  assert.equal((await admin.put(`/team/projects/${p.id}/columns/${cols[0]!.id}/order`, { taskIds: [a] })).status, 404, 'the other realm cannot reach it');
});

test('drag and drop into the same gap many times keeps a real order (the column is renumbered when the gap gets tiny)', async () => {
  const { p, cols, tasks } = await board('Gaps', ['A', 'B', 'C']);
  const [a, b, c] = tasks.map((t: any) => t.id) as [number, number, number];
  // Keep swapping B and C just under A.
  for (let i = 0; i < 70; i++) {
    const order = (await maya.get(`/team/projects/${p.id}`)).body.tasks.filter((t: any) => t.columnId === cols[0]!.id).map((t: any) => t.id);
    const last = order[2];
    assert.equal((await maya.patch(`/team/tasks/${last}`, { beforeTaskId: order[1] })).status, 200);
  }
  const rows = (await maya.get(`/team/projects/${p.id}`)).body.tasks.filter((t: any) => t.columnId === cols[0]!.id);
  assert.equal(new Set(rows.map((t: any) => t.position)).size, 3, 'positions stay distinct');
  assert.equal(rows[0].id, a);
  assert.deepEqual(rows.map((t: any) => t.id).sort(), [a, b, c].sort());
  assert.ok(rows.every((t: any) => t.rev === 1), 'moves never change rev');
});

test('ideas for later: add, edit with a rev, move into a project, delete; never on a board or in a list', async () => {
  const seeded = (await maya.get('/team/ideas')).body;
  assert.deepEqual(seeded.map((i: any) => [i.title, i.project?.name ?? null, i.createdBy.name]), [
    ['Film a short highlights video of the evening', 'Dream Series graduation', 'Maya Thompson'],
    ['Peer shadowing between coaches each quarter', 'Coach onboarding', 'Daniel Okafor'],
    ['A yearly get-together for past participants', null, (await dir.get('/auth/me')).body.user.name],
  ]);
  const { p, cols } = await board('Idea home');
  assert.equal((await maya.post('/team/ideas', { title: '  ' })).status, 400);
  assert.equal((await maya.post('/team/ideas', { title: 'x', projectId: 999999 })).status, 400);
  const made = await maya.post('/team/ideas', { title: ' A reading corner ', notes: ' Two shelves. ', projectId: p.id });
  assert.equal(made.status, 201);
  const idea = made.body;
  assert.deepEqual([idea.title, idea.notes, idea.project, idea.rev, idea.createdBy.name], ['A reading corner', 'Two shelves.', { id: p.id, name: 'Idea home' }, 1, 'Maya Thompson']);
  assert.equal((await maya.get('/team/ideas')).body[0].id, idea.id, 'newest first');
  // Anyone on the team may edit; a stale rev is a 409 with the idea as it is now.
  const edited = await daniel.patch(`/team/ideas/${idea.id}`, { rev: 1, notes: 'Three shelves.' });
  assert.deepEqual([edited.status, edited.body.notes, edited.body.rev, edited.body.title], [200, 'Three shelves.', 2, 'A reading corner']);
  const stale = await maya.patch(`/team/ideas/${idea.id}`, { rev: 1, title: 'Mine' });
  assert.deepEqual([stale.status, stale.body.code, stale.body.idea.notes, stale.body.idea.rev], [409, 'conflict', 'Three shelves.', 2]);
  assert.equal((await maya.patch(`/team/ideas/${idea.id}`, { title: 'No rev' })).body.code, 'stale_client');
  assert.equal((await maya.patch(`/team/ideas/${idea.id}`, { rev: 2, title: ' ' })).status, 400);
  assert.equal((await maya.patch(`/team/ideas/${idea.id}`, { rev: 2, projectId: null })).body.project, null);
  // It is nowhere on the boards or in anyone's tasks.
  assert.equal((await maya.get(`/team/projects/${p.id}`)).body.tasks.length, 0);
  // Move: an archived project is refused; an open one gets a task with the title and notes, and the idea is gone.
  const shut = (await maya.post('/team/projects', { name: 'Shut' })).body;
  await maya.patch(`/team/projects/${shut.id}`, { archived: true });
  assert.equal((await maya.post(`/team/ideas/${idea.id}/move`, { projectId: shut.id })).status, 400);
  assert.equal((await maya.post(`/team/ideas/${idea.id}/move`, { projectId: p.id, columnId: 999999 })).status, 400);
  const toDone = await maya.post(`/team/ideas/${idea.id}/move`, { projectId: p.id, columnId: cols[2]!.id });
  assert.deepEqual([toDone.status, toDone.body.error], [400, 'An idea starts as open work. Pick a column that isn’t Done.']);
  assert.equal((await maya.get('/team/ideas')).body.length, 4, 'a refused move keeps the idea');
  const moved = await daniel.post(`/team/ideas/${idea.id}/move`, { projectId: p.id, columnId: cols[1]!.id });
  assert.deepEqual([moved.status, moved.body.task.title, moved.body.task.description, moved.body.task.columnId, moved.body.task.createdBy.name], [200, 'A reading corner', 'Three shelves.', cols[1]!.id, 'Maya Thompson'], 'the task keeps who had the idea');
  assert.equal((await maya.get('/team/ideas')).body.length, 3);
  assert.equal((await maya.post(`/team/ideas/${idea.id}/move`, { projectId: p.id })).status, 404);
  const second = (await maya.post('/team/ideas', { title: 'Second', projectId: p.id })).body;
  assert.equal((await maya.post(`/team/ideas/${second.id}/move`, { projectId: p.id })).body.task.columnId, cols[0]!.id, 'the first column unless one is named');
  // Deleting a project leaves its ideas, without the link.
  const third = (await maya.post('/team/ideas', { title: 'Third', projectId: shut.id })).body;
  await maya.del(`/team/projects/${shut.id}`);
  assert.equal((await maya.get('/team/ideas')).body.find((i: any) => i.id === third.id).project, null);
  assert.equal((await maya.del(`/team/ideas/${third.id}`)).status, 200);
  assert.equal((await maya.del(`/team/ideas/${third.id}`)).status, 404);
});

test('top 3: each person sets their own; open tasks only; a finished or deleted task leaves every list', async () => {
  const seeded = (await maya.get('/team/priorities')).body;
  assert.deepEqual(seeded.members.map((m: any) => m.member.name), ['Maya Thompson', 'Daniel Okafor', (await dir.get('/auth/me')).body.user.name, 'Priya Raman'].sort((a, b) => (a === 'Maya Thompson' ? -1 : b === 'Maya Thompson' ? 1 : a.localeCompare(b))), 'every team member, the viewer first, then by name');
  assert.deepEqual(seeded.members[0].tasks.map((t: any) => [t.rank, t.title, t.projectName]), [[1, 'Book the community room', 'Dream Series graduation'], [2, 'Record a sample session walkthrough', 'Coach onboarding']]);
  assert.deepEqual(seeded.members.find((m: any) => m.member.name === 'Priya Raman').tasks, [], 'an empty list is still listed');
  assert.equal(seeded.mine.length, 2);
  const room = seeded.members[0].tasks[0];
  assert.deepEqual(room.topFor.map((x: any) => [x.rank, x.member.name.split(' ')[0]]), [[1, 'Maya'], [2, (await dir.get('/auth/me')).body.user.name.split(' ')[0]]], 'badges: best rank first');
  assert.deepEqual((await daniel.get(`/team/projects/${room.projectId}`)).body.tasks.find((t: any) => t.id === room.id).topFor.length, 2, 'boards carry the badges too');
  assert.equal((await maya.get('/team/my-tasks')).body.find((t: any) => t.id === room.id).topFor[0].rank, 1);

  const { p, cols, tasks } = await board('Top', ['T1', 'T2', 'T3', 'T4']);
  const [t1, t2, t3, t4] = tasks.map((t: any) => t.id) as [number, number, number, number];
  const mine = async (c: Client) => (await c.get('/team/priorities')).body.mine;
  let r = await maya.put('/team/priorities/mine', { taskIds: [t1, t2, t3] });
  assert.deepEqual([r.status, r.body.mine], [200, [t1, t2, t3]]);
  assert.deepEqual((await maya.put('/team/priorities/mine', { taskIds: [t3, t1] })).body.mine, [t3, t1], 'reorder and drop in one call');
  assert.equal((await maya.put('/team/priorities/mine', { taskIds: [t1, t2, t3, t4] })).status, 400);
  assert.equal((await maya.put('/team/priorities/mine', { taskIds: [t1, t1] })).status, 400);
  assert.equal((await maya.put('/team/priorities/mine', { taskIds: [999999] })).status, 404);
  assert.deepEqual(await mine(maya), [t3, t1], 'a refused change leaves the list as it was');
  // Only ever the caller's own list.
  await daniel.put('/team/priorities/mine', { taskIds: [t1, t4] });
  assert.deepEqual([await mine(maya), await mine(daniel)], [[t3, t1], [t1, t4]]);
  assert.equal((await daniel.put(`/team/priorities/${(await maya.get('/auth/me')).body.user.id}`, { taskIds: [] })).status, 404, 'there is no route to someone else’s list');
  assert.deepEqual((await task(dir, p.id, t1)).topFor.map((x: any) => [x.rank, x.member.name]), [[1, 'Daniel Okafor'], [2, 'Maya Thompson']]);

  // Done tasks and archived projects cannot be added.
  await maya.patch(`/team/tasks/${t4}`, { columnId: cols[2]!.id });
  assert.deepEqual(await mine(daniel), [t1], 'a task in a done column is off every list while it is done');
  const refused = await maya.put('/team/priorities/mine', { taskIds: [t4] });
  assert.deepEqual([refused.status, refused.body.error], [400, 'Only open tasks can be in a top 3.']);
  await maya.patch(`/team/tasks/${t4}`, { columnId: cols[0]!.id });
  assert.deepEqual(await mine(daniel), [t1, t4], 'moving it back (or Undo) puts it back where it was, on someone else’s list too');
  await maya.patch(`/team/tasks/${t4}`, { columnId: cols[2]!.id });
  await daniel.put('/team/priorities/mine', { taskIds: [t1] });
  await maya.patch(`/team/tasks/${t4}`, { columnId: cols[0]!.id });
  assert.deepEqual(await mine(daniel), [t1], 'once the person sets their list again, the finished task is no longer on it');
  // Deleting a task closes the gap: #2 becomes #1.
  await maya.put('/team/priorities/mine', { taskIds: [t2, t3, t1] });
  await maya.del(`/team/tasks/${t2}`);
  assert.deepEqual(await mine(maya), [t3, t1]);
  assert.deepEqual((await maya.get('/team/priorities')).body.members[0].tasks.filter((t: any) => t.projectId === p.id).map((t: any) => t.rank), [1, 2]);
  assert.deepEqual((await maya.put('/team/priorities/mine', { taskIds: [t1, t3, t4] })).body.mine, [t1, t3, t4], 'writing after a gap works');
  // Marking a column done hides its tasks from the lists; archiving the project hides them all.
  await maya.patch(`/team/projects/${p.id}/columns/${cols[1]!.id}`, { isDone: true });
  await maya.patch(`/team/tasks/${t3}`, { columnId: cols[0]!.id });
  await maya.patch(`/team/projects/${p.id}`, { archived: true });
  assert.deepEqual(await mine(maya), []);
  assert.equal((await maya.put('/team/priorities/mine', { taskIds: [t1] })).status, 400);
  assert.deepEqual((await maya.put('/team/priorities/mine', { taskIds: [] })).body.mine, []);
});

test('staff only, and the two realms never meet', async () => {
  const { p, tasks: [t] } = await board('Realm check', ['Demo task']);
  const idea = (await maya.post('/team/ideas', { title: 'Demo idea' })).body;
  const calls: [string, string, object?][] = [
    ['GET', '/team/ideas'], ['POST', '/team/ideas', { title: 'x' }], ['PATCH', `/team/ideas/${idea.id}`, { rev: 1, title: 'x' }], ['DELETE', `/team/ideas/${idea.id}`],
    ['POST', `/team/ideas/${idea.id}/move`, { projectId: p.id }], ['GET', '/team/priorities'], ['PUT', '/team/priorities/mine', { taskIds: [t.id] }],
    ['POST', `/team/tasks/${t.id}/checklist`, { op: 'add', text: 'x' }], ['POST', `/team/tasks/${t.id}/labels`, { op: 'add', label: 'x' }],
    ['POST', '/team/tasks/dates', { items: [{ id: t.id, dueOn: null }] }], ['PUT', `/team/projects/${p.id}/columns/${p.columns[0].id}/order`, { taskIds: [t.id] }],
    ['GET', '/team/think/status'], ['POST', '/team/think/plan', { text: 'x' }], ['POST', '/team/think/apply', { items: [] }], ['GET', '/team/think/alerts'], ['POST', '/team/think/resume', { userId: 1 }],
  ];
  for (const [method, path, body] of calls) {
    assert.equal((await dreamer.call(method, path, body)).status, 403, `a dreamer: ${method} ${path}`);
    assert.equal((await new Client(s.base).call(method, path, body)).status, 401, `signed out: ${method} ${path}`);
  }
  // The real realm sees none of the demo's ideas or lists, and demo ids are not found there.
  assert.deepEqual((await admin.get('/team/ideas')).body, []);
  const realTop = (await admin.get('/team/priorities')).body;
  assert.deepEqual([realTop.mine, realTop.members.length, realTop.members[0].tasks], [[], 1, []]);
  for (const [method, path, body] of [
    ['PATCH', `/team/ideas/${idea.id}`, { rev: 1, title: 'x' }], ['DELETE', `/team/ideas/${idea.id}`], ['POST', `/team/ideas/${idea.id}/move`, { projectId: p.id }],
    ['PUT', '/team/priorities/mine', { taskIds: [t.id] }], ['POST', `/team/tasks/${t.id}/checklist`, { op: 'add', text: 'x' }], ['POST', `/team/tasks/${t.id}/labels`, { op: 'add', label: 'x' }],
    ['PATCH', `/team/tasks/${t.id}`, { rev: 1, dueKind: 'deadline' }],
  ] as [string, string, object?][]) assert.equal((await admin.call(method, path, body)).status, 404, `the other realm: ${method} ${path}`);
  // A real idea cannot point at a demo project, or move into one.
  assert.equal((await admin.post('/team/ideas', { title: 'Real idea', projectId: p.id })).status, 400);
  const realIdea = (await admin.post('/team/ideas', { title: 'Real idea' })).body;
  assert.equal((await admin.post(`/team/ideas/${realIdea.id}/move`, { projectId: p.id })).status, 404);
  assert.ok(!(await maya.get('/team/ideas')).body.some((i: any) => i.id === realIdea.id));
  assert.equal((await maya.patch(`/team/ideas/${realIdea.id}`, { rev: 1, title: 'x' })).status, 404);
  const still = await task(maya, p.id, t.id);
  assert.deepEqual([still.rev, still.checklist, still.labels, still.dueKind], [1, [], [], 'target']);
});

test('reseeding the demo clears demo ideas, lists and pauses, and leaves the real realm alone', async () => {
  const { resetAndSeed } = await import('../../server/seed.ts');
  const realIdeas = (await admin.get('/team/ideas')).body.length;
  await maya.post('/team/ideas', { title: 'Will go' });
  s.db.prepare('INSERT OR REPLACE INTO team_ai_pauses (user_id, paused_at, calls) SELECT id, ?, 60 FROM users WHERE email = ?').run(new Date().toISOString(), 'maya@dreamcoach.demo');
  resetAndSeed(s.db);
  const count = (sql: string) => (s.db.prepare(sql).get() as { n: number }).n;
  assert.equal(count('SELECT COUNT(*) AS n FROM team_ideas WHERE is_demo = 1'), 3);
  assert.equal(count('SELECT COUNT(*) AS n FROM team_ideas WHERE is_demo = 0'), realIdeas);
  assert.equal(count('SELECT COUNT(*) AS n FROM team_priorities'), 5);
  assert.equal(count('SELECT COUNT(*) AS n FROM team_ai_pauses'), 0);
  assert.equal(count(`SELECT COUNT(*) AS n FROM tasks WHERE checklist LIKE '%"text"%' AND checklist NOT LIKE '%"id"%'`), 0, 'seeded steps have ids');
  assert.deepEqual(s.db.prepare(`SELECT title, due_kind FROM tasks WHERE due_kind = 'deadline' ORDER BY title`).all(), [{ title: 'Book the community room', due_kind: 'deadline' }, { title: 'Choose a guest speaker', due_kind: 'deadline' }]);
});
