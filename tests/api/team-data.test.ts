import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client, loginAsAdmin, uniqueMarker, type TestServer } from './helpers.ts';
import { ensureAdmin } from '../../server/admin.ts';

let s: TestServer;
let dir: Client;
/** The sample Director's account in its Admin view, where Data lives. */
let plat: Client;
before(async () => { s = await startServer(); dir = new Client(s.base); await dir.login('director@dreamcoach.demo'); plat = await loginAsAdmin(s.base, 'director@dreamcoach.demo'); });
after(async () => { await s.close(); });
const as = async (email: string, pw?: string) => { const c = new Client(s.base); await c.login(email, pw); return c; };
const csv = async (c: Client, path: string) => { const r = await fetch(`${s.base}/api${path}`, { headers: { cookie: c.cookie } }); return { status: r.status, text: await r.text() }; };

test('projects: board, tasks, moves, checklists, comments, my tasks; coaches included, dreamers not', async () => {
  const maya = await as('maya@dreamcoach.demo');
  const seeded = (await maya.get('/team/projects')).body;
  assert.deepEqual(seeded.map((p: any) => p.name), ['Coach onboarding', 'Dream Series graduation']);
  assert.ok(seeded[1].overdue >= 1);
  assert.equal((await (await as('alicia@dreamcoach.demo')).get('/team/projects')).status, 403);

  const made = await maya.post('/team/projects', { name: 'Garden day', color: 'green', columns: ['Ideas', 'Doing', 'Done'] });
  assert.equal(made.status, 201);
  const p = made.body;
  assert.deepEqual(p.columns.map((c: any) => [c.name, c.isDone]), [['Ideas', false], ['Doing', false], ['Done', true]]);
  const [ideas, doing, done] = p.columns;
  const members = (await maya.get('/team/members')).body;
  const daniel = members.find((m: any) => m.name === 'Daniel Okafor');
  assert.equal(members.length, 4);

  const a = (await maya.post(`/team/projects/${p.id}/tasks`, { title: 'Buy seeds', assigneeId: daniel.id, dueOn: '2020-01-01', priority: 'high', labels: ['Supplies', 'supplies ', 'Supplies'], checklist: [{ text: 'Tomatoes', done: false }] })).body;
  const b = (await maya.post(`/team/projects/${p.id}/tasks`, { title: 'Book the lot' })).body;
  const c = (await maya.post(`/team/projects/${p.id}/tasks`, { title: 'First', beforeTaskId: a.id })).body;
  assert.deepEqual(a.labels, ['Supplies', 'supplies']);
  assert.equal(a.columnId, ideas.id);
  let board = (await maya.get(`/team/projects/${p.id}`)).body;
  assert.deepEqual(board.tasks.filter((t: any) => t.columnId === ideas.id).map((t: any) => t.title), ['First', 'Buy seeds', 'Book the lot']);
  assert.equal(board.overdue, 1);
  // Move to another column at a position; into Done completes it; back out reopens.
  await maya.patch(`/team/tasks/${b.id}`, { columnId: doing.id });
  await maya.patch(`/team/tasks/${a.id}`, { columnId: doing.id, beforeTaskId: b.id });
  board = (await maya.get(`/team/projects/${p.id}`)).body;
  assert.deepEqual(board.tasks.filter((t: any) => t.columnId === doing.id).map((t: any) => t.title), ['Buy seeds', 'Book the lot']);
  // Checklist steps have ids and are changed one at a time (a whole-array PATCH is refused as an out-of-date page).
  assert.equal((await maya.patch(`/team/tasks/${a.id}`, { columnId: done.id, checklist: [{ text: 'Tomatoes', done: true }] })).body.code, 'stale_client');
  assert.equal((await maya.post(`/team/tasks/${a.id}/checklist`, { op: 'toggle', itemId: a.checklist[0].id, done: true })).body.checklist[0].done, true);
  const finished = (await maya.patch(`/team/tasks/${a.id}`, { columnId: done.id })).body;
  assert.ok(finished.completedAt);
  assert.equal(finished.checklist[0].done, true);
  assert.equal((await maya.get(`/team/projects/${p.id}`)).body.overdue, 0, 'done tasks are never overdue');
  assert.equal((await maya.patch(`/team/tasks/${a.id}`, { columnId: doing.id })).body.completedAt, null);
  const rev = (await maya.get(`/team/projects/${p.id}`)).body.tasks.find((t: any) => t.id === a.id).rev;
  assert.equal((await maya.patch(`/team/tasks/${a.id}`, { rev, assigneeId: 99999 })).body.code, 'invalid');
  assert.equal((await maya.patch(`/team/tasks/${a.id}`, { rev, dueOn: 'soon' })).body.code, 'invalid');
  // Comments.
  const comments = (await maya.post(`/team/tasks/${a.id}/comments`, { body: 'Ordered online.' })).body;
  assert.equal(comments.length, 1);
  const dan = await as('daniel@dreamcoach.demo');
  assert.equal((await dan.del(`/team/tasks/${a.id}/comments/${comments[0].id}`)).status, 403);
  assert.equal((await dir.del(`/team/tasks/${a.id}/comments/${comments[0].id}`)).status, 200);
  // My tasks.
  const mine = (await dan.get('/team/my-tasks')).body;
  assert.ok(mine.some((t: any) => t.title === 'Buy seeds' && t.projectName === 'Garden day' && !t.done));
  // Columns.
  const withCol = (await maya.post(`/team/projects/${p.id}/columns`, { name: 'Blocked' })).body;
  assert.deepEqual(withCol.columns.map((x: any) => x.name), ['Ideas', 'Doing', 'Blocked', 'Done']);
  assert.equal((await maya.del(`/team/projects/${p.id}/columns/${doing.id}`)).status, 400, 'a column with tasks cannot be removed');
  const blocked = withCol.columns[2];
  assert.equal((await maya.del(`/team/projects/${p.id}/columns/${blocked.id}`)).status, 200);
  // Realms.
  process.env.DC_ADMIN_EMAIL = 'admin@example.org'; process.env.DC_ADMIN_PASSWORD = 'admin-pass-2026';
  ensureAdmin(s.db);
  const admin = await as('admin@example.org', 'admin-pass-2026');
  assert.equal((await admin.get('/team/projects')).body.length, 0);
  assert.equal((await admin.get(`/team/projects/${p.id}`)).status, 404);
  assert.equal((await admin.patch(`/team/tasks/${c.id}`, { title: 'x', rev: 1 })).status, 404);
  assert.equal((await maya.del(`/team/tasks/${c.id}`)).status, 200);
  assert.equal((await maya.patch(`/team/projects/${p.id}`, { archived: true })).body.archivedAt !== null, true);
});

test('exports: chosen columns, filters, and never a private entry', async () => {
  const sets = (await plat.get('/admin/data/exports')).body;
  assert.ok(sets.length >= 10);
  assert.equal(sets.find((x: any) => x.key === 'dreamers').rows, 11);
  // A dreamer writes private and shared things with unique markers.
  const alicia = await as('alicia@dreamcoach.demo');
  await alicia.post('/auth/privacy/unlock', { password: 'dream2026' });
  const [privNote, privRefl, privAction, sharedRefl, sharedNoteOnPrivate] = [uniqueMarker(), uniqueMarker(), uniqueMarker(), uniqueMarker(), uniqueMarker()];
  await alicia.post('/dreamers/me/check-ins', { ratings: [{ category: 'energy', value: 3, note: privNote, notePrivate: true }, { category: 'alignment', value: 1, isPrivate: true, note: sharedNoteOnPrivate }], reflection: { body: privRefl, isPrivate: true } });
  await alicia.post('/dreamers/me/journal', { body: sharedRefl });
  await alicia.post('/dreamers/me/actions', { title: privAction, isPrivate: true });
  let all = '';
  for (const d of sets) { const r = await csv(plat, `/admin/data/exports/${d.key}.csv`); assert.equal(r.status, 200, d.key); all += r.text; }
  for (const m of [privNote, privRefl, privAction, sharedNoteOnPrivate]) assert.ok(!all.includes(m), 'a private entry leaked into an export');
  assert.ok(all.includes(sharedRefl));
  // Private rows are not counted either.
  const ratings = (await csv(plat, '/admin/data/exports/ratings.csv')).text.trim().split('\r\n');
  const n = (s.db.prepare(`SELECT COUNT(*) AS n FROM ratings r JOIN dreamers d ON d.id = r.dreamer_id JOIN users u ON u.id = d.user_id WHERE r.is_private = 0 AND u.is_demo = 1`).get() as { n: number }).n;
  assert.equal(ratings.length - 1, n);
  // Column choice and order; org and date filters.
  const picked = (await csv(plat, '/admin/data/exports/people.csv?columns=email,name')).text.replace('﻿', '').split('\r\n');
  assert.equal(picked[0], 'Email,Name');
  const orgs = (await dir.get('/admin/orgs')).body;
  const cedar = orgs.find((o: any) => o.name === 'Cedar Court');
  const prev = (await plat.get(`/admin/data/exports/dreamers/preview?orgId=${cedar.id}&columns=dreamer,energy`)).body;
  assert.equal(prev.total, 3);
  assert.deepEqual(prev.head, ['Dreamer', 'Energy']);
  const future = (await plat.get(`/admin/data/exports/ratings/preview?from=${encodeURIComponent(new Date(Date.now() + 86400000).toISOString())}`)).body;
  assert.equal(future.total, 0);
  assert.equal((await plat.get('/admin/data/exports/nope/preview')).status, 404);
  assert.equal((await (await as('maya@dreamcoach.demo')).get('/admin/data/exports')).status, 403);
  // Realm: a real director's export has none of the sample people.
  const admin = await loginAsAdmin(s.base, 'admin@example.org', 'admin-pass-2026');
  assert.ok(!(await csv(admin, '/admin/data/exports/people.csv')).text.includes('dreamcoach.demo'));
});

test('imports: preview saves nothing; people, session history, intention items and tasks import with per-row results', async () => {
  const rows = [
    { name: 'Ana Ruiz', email: 'ana@example.org', org: 'Maple Row', views: 'dreamer', coach_email: 'maya@dreamcoach.demo' },
    { name: 'Ben Cole', email: 'ben@example.org', org: 'Maple Row', views: 'coach; dreamer', password: 'ben-password-1' },
    { name: '', email: 'bad@example.org' },
    { name: 'Bad View', email: 'bv@example.org', views: 'wizard' },
    { name: 'Alicia Again', email: 'alicia@dreamcoach.demo', org: 'Maple Row', views: 'coach' },
  ];
  const before = (await dir.get('/admin/people')).body.length;
  const dry = (await plat.post('/admin/data/imports/people', { rows, dryRun: true })).body;
  assert.deepEqual([dry.ok, dry.errors, dry.skipped], [3, 2, 0]);
  assert.deepEqual(dry.passwords, []);
  assert.equal((await dir.get('/admin/people')).body.length, before, 'a preview creates nobody');
  assert.ok(!(await dir.get('/admin/orgs')).body.some((o: any) => o.name === 'Maple Row'), 'nor any org');
  const real = (await plat.post('/admin/data/imports/people', { rows, dryRun: false })).body;
  assert.equal(real.ok, 3);
  assert.equal(real.rows[2].status, 'error');
  assert.match(real.rows[3].message, /wizard/);
  assert.equal(real.passwords.length, 1);
  assert.equal(real.passwords[0].email, 'ana@example.org');
  const ana = await as('ana@example.org', real.passwords[0].password);
  const ov = (await ana.get('/dreamers/me/overview')).body;
  assert.equal(ov.dreamer.coach.name, 'Maya Thompson');
  assert.deepEqual(ov.dreamer.orgs.map((o: any) => o.name), ['Maple Row']);
  assert.deepEqual((await as('ben@example.org', 'ben-password-1').then((c) => c.get('/auth/me'))).body.views, ['dreamer', 'coach']);
  const people = (await dir.get('/admin/people')).body;
  assert.deepEqual(people.find((p: any) => p.email === 'alicia@dreamcoach.demo').views, ['dreamer', 'coach'], 'existing people gain the views and org');

  // Dreams, then session history as from a spreadsheet.
  assert.equal((await plat.post('/admin/data/imports/dreams', { rows: [{ email: 'ana@example.org', slot: '1', title: 'Open a bakery' }, { email: 'ana@example.org', slot: '2', title: 'Learn to swim', timeframe: '1–3 years', life_area: 'Health & energy' }, { email: 'ana@example.org', slot: '9', title: 'x' }], dryRun: false })).body.ok, 2);
  // Without a focus number a row matches by title (updating) or adds a dream; it never needs a slot.
  const alps = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 50, 1)).toISOString().slice(0, 7);
  const byTitle = (await plat.post('/admin/data/imports/dreams', { dryRun: false, rows: [
    { email: 'ana@example.org', title: ' learn to SWIM ', description: 'Lengths, not doggy paddle.' },
    { email: 'ana@example.org', title: 'See the Alps', target_month: alps, focus: 'no' },
    { email: 'ana@example.org', title: 'Both', target_month: alps, timeframe: 'someday' },
    { email: 'ana@example.org', title: 'Bad area', life_area: 'Gardening' },
  ] })).body;
  assert.deepEqual(byTitle.rows.map((r: any) => r.status), ['ok', 'ok', 'error', 'error']);
  assert.deepEqual(
    (await ana.get('/dreamers/me/dreams')).body.map((d: any) => [d.title, d.description, d.timeframe, d.targetMonth, d.lifeArea, d.isFocus, d.createdBy?.name]),
    // Shortest term first: the order of every list of dreams, and of the focus numbers.
    [['Learn to swim', 'Lengths, not doggy paddle.', 'years_1_3', null, 'health', true, 'Jordan Ellis'], ['See the Alps', '', 'years_3_5', alps, null, false, 'Jordan Ellis'], ['Open a bakery', '', 'someday', null, null, true, 'Jordan Ellis']],
  );
  const sess = (await plat.post('/admin/data/imports/sessions', { dryRun: false, rows: [
    { email: 'ana@example.org', date: '2026-01-10', contribution: '5', alignment: '6', relationships: '7', energy: '4', commitment: '8', satisfaction: '6', dream_1: '10%', dream_2: '0', notes: 'First session.' },
    { email: 'ana@example.org', date: '2026-02-12', energy: '7', dream_1: '100' },
    { email: 'ana@example.org', date: '2026-02-12', energy: '9' },
    { email: 'ana@example.org', date: '2026-03-01', energy: '11' },
    { email: 'nobody@example.org', date: '2026-03-01' },
    { email: 'ana@example.org', date: '2026-03-05', energy: '6', dream_3: '20' },
    // One decimal (decision #174), a decimal comma read as a point; a second decimal is refused before anything is saved.
    { email: 'ana@example.org', date: '2026-03-10', contribution: '7,5', energy: '6.5', dream_2: '12.5%' },
    { email: 'ana@example.org', date: '2026-03-12', contribution: '8', energy: '7.25' },
  ] })).body;
  assert.deepEqual(sess.rows.map((r: any) => r.status), ['ok', 'ok', 'skip', 'error', 'error', 'error', 'ok', 'error']);
  assert.match(sess.rows[3].message, /Energy: Ratings go from 0 to 10/);
  assert.match(sess.rows[5].message, /no focus dream 3/);
  assert.match(sess.rows[7].message, /Energy: Use at most one decimal, like 7\.5/);
  const grid = (await ana.get('/dreamers/me/grid')).body;
  assert.equal(grid.sessions.length, 3, 'the row with two decimals left no session behind');
  assert.equal(grid.sessions[0].ratings.energy, 4);
  assert.deepEqual([grid.sessions[2].ratings.contribution, grid.sessions[2].ratings.energy], [7.5, 6.5]);
  assert.equal(grid.sessions[0].coach.name, 'Maya Thompson');
  // Focus dream 1 is now the shortest-term focus dream (Learn to swim), 2 the next (Open a bakery).
  const dreams = (await ana.get('/dreamers/me/dreams')).body;
  assert.equal(dreams[0].title, 'Learn to swim');
  assert.equal(dreams[0].progress, 100);
  assert.ok(dreams[0].achievedAt);
  assert.equal(dreams.find((d: any) => d.title === 'Open a bakery').progress, 12.5);
  // Intention items and tasks.
  assert.equal((await plat.post('/admin/data/imports/intention-items', { dryRun: false, rows: [{ email: 'ana@example.org', title: 'Visit three bakeries', dream_slot: '1' }, { email: 'ana@example.org', title: 'x', status: 'someday' }] })).body.ok, 1);
  assert.ok((await ana.get('/dreamers/me/actions?status=active')).body.some((a: any) => a.title === 'Visit three bakeries' && !a.isPrivate));
  const tasks = (await plat.post('/admin/data/imports/tasks', { dryRun: false, rows: [
    { project: 'Imported project', title: 'One', status: 'Done', assignee_email: 'maya@dreamcoach.demo', due_on: '2027-01-01', due_kind: 'Deadline', priority: 'high', labels: 'A; B' },
    { project: 'Imported project', title: 'Two', status: 'Nope' },
    { project: 'Imported project', title: 'Three', due_on: '2027-02-01' },
    { project: 'Imported project', title: 'Four', due_kind: 'someday' },
  ] })).body;
  assert.deepEqual(tasks.rows.map((r: any) => r.status), ['ok', 'error', 'ok', 'error']);
  const proj = (await dir.get('/team/projects')).body.find((p: any) => p.name === 'Imported project');
  const board = (await dir.get(`/team/projects/${proj.id}`)).body;
  assert.deepEqual([board.tasks[0].labels, board.tasks[0].assignee.name, !!board.tasks[0].completedAt], [['A', 'B'], 'Maya Thompson', true]);
  assert.deepEqual(board.tasks.map((t: any) => [t.title, t.dueKind]), [['One', 'deadline'], ['Three', 'target']], 'date kind imports; target is the default');
  const exported = (await csv(plat, '/admin/data/exports/tasks.csv')).text;
  assert.ok(exported.includes('Imported project,One,Done,Maya Thompson,maya@dreamcoach.demo,2027-01-01,deadline,high'));
  assert.ok(exported.split('\r\n')[0]!.includes('Due,Date kind,Priority'));
  assert.equal((await (await as('maya@dreamcoach.demo')).post('/admin/data/imports/orgs', { rows: [{ name: 'X' }], dryRun: false })).status, 403);
});
