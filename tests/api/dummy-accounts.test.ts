/**
 * Dummy accounts (owner decisions #188, #189): added at will with nothing typed, signed into with the details shown once
 * (or Sign in as, for a dummy dreamer), taking part in Dream Credits like anyone, kept out of every figure, survey send,
 * Ask the data and export unless dummy data is included (more in dummy-data.test.ts), and deleted outright with
 * everything that is theirs. Real accounts are never reached by any of it.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer, Client, loginAsAdmin, type TestServer } from './helpers.ts';
import { openDatabase } from '../../server/db.ts';
import { ensureAdmin } from '../../server/admin.ts';
import { runTool } from '../../server/insights/tools.ts';
import { runLookup } from '../../server/adminAssistant/tools.ts';
import { deleteDummy } from '../../server/dummy.ts';
import type { Viewer } from '../../server/auth.ts';
import { loadViewer, createAuthSession } from '../../server/auth.ts';

let s: TestServer;
let admin: Client;      // sample Director's account, Admin view
let director: Client;   // the same account, Director view
let coach: Client;      // Maya, sample coach
let realAdmin: Client;

const as = async (email: string, pw?: string) => { const c = new Client(s.base); await c.login(email, pw); return c; };
const userId = (email: string) => (s.db.prepare('SELECT id FROM users WHERE email = ?').get(email) as { id: number }).id;
const csv = async (c: Client, p: string) => (await fetch(`${s.base}/api${p}`, { headers: { cookie: c.cookie } })).text();
async function addDummies(c: Client, body: Record<string, unknown> = {}) {
  const r = await c.post('/admin/people/dummies', body);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.accounts as { person: any; email: string; password: string }[];
}

before(async () => {
  s = await startServer();
  process.env.DC_ADMIN_EMAIL = 'owner@example.org'; process.env.DC_ADMIN_PASSWORD = 'owner-pass-2026';
  ensureAdmin(s.db);
  admin = await loginAsAdmin(s.base, 'director@dreamcoach.demo');
  director = await as('director@dreamcoach.demo');
  coach = await as('maya@dreamcoach.demo');
  realAdmin = await loginAsAdmin(s.base, 'owner@example.org', 'owner-pass-2026');
});
after(async () => { await s.close(); });

test('one click: everything is made up on the server, the address can never receive mail, and the password signs in', async () => {
  const defaults = (await admin.get('/admin/people/dummy-defaults')).body;
  assert.ok(defaults.name.split(' ').length >= 2, 'a first and last name');
  assert.deepEqual(defaults.views, ['dreamer', 'coach', 'director'], 'the Admin view may give Director, never Admin');
  assert.ok(defaults.coachUserId, 'a coach is picked');
  const [d] = await addDummies(admin, {});
  assert.match(d!.email, /^dummy-[0-9a-f]{12}@dummy\.dreamcoach\.invalid$/);
  assert.match(d!.password, /^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
  assert.equal(d!.person.isDummy, true);
  assert.deepEqual(d!.person.views, ['dreamer']);
  assert.ok(d!.person.dreamerId, 'a dreamer profile');
  assert.equal(d!.person.coachUserId, defaults.coachUserId, 'the default coach when none is chosen');
  const row = s.db.prepare('SELECT is_dummy, is_demo, password_hash FROM users WHERE id = ?').get(d!.person.id) as { is_dummy: number; is_demo: number; password_hash: string };
  assert.deepEqual([row.is_dummy, row.is_demo], [1, 1], 'marked, in the viewer’s realm');
  assert.ok(!row.password_hash.includes(d!.password), 'the password is stored only as a hash');
  const me = await as(d!.email, d!.password);
  assert.equal((await me.get('/auth/me')).body.user.role, 'dreamer');
  assert.ok(s.db.prepare(`SELECT 1 FROM account_audit WHERE action = 'dummy_created' AND target_user_id = ?`).get(d!.person.id), 'logged');
  // Listed with its tag; a real person is not.
  const people = (await admin.get('/admin/people')).body as any[];
  assert.equal(people.find((p) => p.id === d!.person.id).isDummy, true);
  assert.equal(people.find((p) => p.email === 'alicia@dreamcoach.demo').isDummy, undefined);
});

test('bulk: up to 20 at once, each with its own unused name; the Director view may add dreamers and coaches only', async () => {
  const five = await addDummies(admin, { count: 5, views: ['dreamer'] });
  assert.equal(five.length, 5);
  assert.equal(new Set(five.map((x) => x.person.name.toLowerCase())).size, 5);
  assert.equal(new Set(five.map((x) => x.email)).size, 5);
  assert.equal((await admin.post('/admin/people/dummies', { count: 21 })).status, 400);
  assert.equal((await admin.post('/admin/people/dummies', { count: 0 })).status, 400);
  assert.equal((await admin.post('/admin/people/dummies', { views: ['admin'] })).status, 400, 'never an Admin');
  assert.deepEqual((await director.get('/admin/people/dummy-defaults')).body.views, ['dreamer', 'coach']);
  assert.equal((await director.post('/admin/people/dummies', { views: ['director'] })).status, 403);
  const [c] = await addDummies(director, { name: 'Practice Coach', views: ['coach'] });
  assert.equal(c!.person.name, 'Practice Coach');
  assert.equal((await coach.post('/admin/people/dummies', {})).status, 403, 'a coach cannot add accounts');
  const dreamer = await as('alicia@dreamcoach.demo');
  assert.equal((await dreamer.post('/admin/people/dummies', {})).status, 403);
});

test('figures leave dummies out; their own pages and the lists of people keep them, tagged', async () => {
  const before = (await director.get('/director/overview')).body.totals;
  const coachBefore = (await coach.get('/coach/dashboard')).body.stats;
  const mayaBefore = (await director.get('/director/overview')).body.coaches.find((x: any) => x.coach.id === userId('maya@dreamcoach.demo'));
  const [d] = await addDummies(admin, { coachUserId: userId('maya@dreamcoach.demo') });
  const dreamerId = d!.person.dreamerId;
  // Maya coaches the dummy fully: a completed session with ratings.
  const sess = await coach.post(`/dreamers/${dreamerId}/sessions`, {});
  assert.equal(sess.status, 201);
  assert.equal((await coach.put(`/dreamers/${dreamerId}/sessions/${sess.body.id}/ratings`, { category: 'commitment', value: 9 })).status, 200);
  assert.equal((await coach.patch(`/dreamers/${dreamerId}/sessions/${sess.body.id}`, { status: 'completed' })).status, 200);
  const after = (await director.get('/director/overview')).body.totals;
  for (const k of ['dreamers', 'activeDreamers', 'sessionsTotal', 'sessionsLast30d', 'sessionsThisMonth', 'unassignedDreamers', 'avgCommitment'] as const) assert.deepEqual(after[k], before[k], k);
  const dash = (await coach.get('/coach/dashboard')).body;
  assert.deepEqual(dash.stats, coachBefore, 'the coach’s figures are unchanged');
  assert.equal(dash.dreamers.find((x: any) => x.dreamer.id === dreamerId).dreamer.isDummy, true, 'but the dummy is listed, tagged');
  assert.equal((await director.get('/director/dreamers')).body.find((x: any) => x.dreamer.id === dreamerId).dreamer.isDummy, true);
  const mayaRow = (await director.get('/director/overview')).body.coaches.find((x: any) => x.coach.id === userId('maya@dreamcoach.demo'));
  assert.deepEqual([mayaRow.dreamers, mayaRow.sessionsTotal], [mayaBefore.dreamers, mayaBefore.sessionsTotal], 'Maya’s row on the overview is unchanged');
  assert.equal((await coach.get(`/dreamers/${dreamerId}/overview`)).status, 200, 'their own page works');
  // A dummy coach is not one of the team's coaches in the figures.
  const [dc] = await addDummies(admin, { views: ['coach'] });
  assert.ok(!(await director.get('/director/overview')).body.coaches.some((x: any) => x.coach.id === dc!.person.id));
  assert.equal((await director.get('/director/overview')).body.totals.coaches, before.coaches);
});

test('Dream Credits: a dummy takes part like anyone, and is listed and counted only while dummy data is included (#189)', async () => {
  const [d] = await addDummies(admin, {});
  const uid = d!.person.id;
  const INC = { 'x-dc-include-dummy': '1' };
  assert.ok(!(await director.get('/credits/director/candidates')).body.people.some((p: any) => p.userId === uid), 'not offered by default');
  assert.equal((await director.get('/credits/director/candidates', INC)).body.people.find((p: any) => p.userId === uid)?.isDummy, true, 'offered, tagged, with dummy data included');
  const program = (s.db.prepare('SELECT id FROM programs WHERE is_demo = 1 ORDER BY starts_on DESC, id DESC LIMIT 1').get() as { id: number }).id;
  const en = await director.post(`/credits/director/programs/${program}/enrollments`, { userIds: [uid], creditsOn: true });
  assert.equal(en.status, 201, JSON.stringify(en.body));
  const on = await director.post('/credits/director/turn-on', { programId: program, userIds: [uid] });
  assert.equal(on.status, 200, JSON.stringify(on.body));
  assert.ok(on.body.changed.length + on.body.alreadyOn.length + on.body.enrolled.length >= 1, JSON.stringify(on.body));
  const add = await director.post(`/credits/director/people/${uid}/adjustments`, { programId: program, kind: 'add', amount: 300, reason: 'For testing', reasonVisible: true });
  assert.equal(add.status, 201, JSON.stringify(add.body));
  assert.equal(add.body.person.isDummy, true);
  // The dummy sees their credits and asks for some.
  const me = await as(d!.email, d!.password);
  assert.ok((await me.get('/auth/me')).body.credits, 'Dream Credits are on for them');
  const req = await me.post('/credits/requests', { dreamText: 'A practice trip', amount: 100, board: 'yes' });
  assert.equal(req.status, 201, JSON.stringify(req.body));
  // The Director's queue, badge, balances and program figures leave the dummy out by default…
  assert.ok(!(await director.get('/credits/director/requests')).body.some((r: any) => r.id === req.body.id));
  assert.ok(!(await director.get('/credits/director/overview')).body.people.some((p: any) => p.userId === uid));
  assert.ok(!(await director.get(`/credits/director/programs/${program}`)).body.enrollments.some((e: any) => e.userId === uid));
  const badge = (await director.get('/auth/me')).body.pendingCreditRequests;
  // …and show them, tagged Dummy, with dummy data included.
  const queued = (await director.get('/credits/director/requests', INC)).body.find((r: any) => r.id === req.body.id);
  assert.equal(queued?.isDummy, true);
  assert.equal((await director.get('/auth/me', INC)).body.pendingCreditRequests, badge + 1);
  assert.equal((await director.get('/credits/director/overview', INC)).body.people.find((p: any) => p.userId === uid)?.isDummy, true);
  assert.equal((await director.get(`/credits/director/programs/${program}`, INC)).body.enrollments.find((e: any) => e.userId === uid)?.isDummy, true);
  // Their page and their request are reached by id whatever the switch says; the Director approves it.
  assert.equal((await director.get(`/credits/director/people/${uid}`)).body.person.isDummy, true);
  const ok = await director.post(`/credits/director/requests/${req.body.id}/approve`, {});
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.status, 'approved');
  assert.equal((await me.get('/credits/me')).body.requests.find((r: any) => r.id === req.body.id).status, 'approved');
});

test('surveys: a send leaves dummies out unless they are ticked in', async () => {
  const [d] = await addDummies(admin, {});
  const sv = (await director.post('/admin/surveys', { title: 'Dummy check', questions: [{ type: 'yes_no', prompt: 'Fine?' }] })).body;
  const without = (await director.post(`/admin/surveys/${sv.id}/audience`, { orgIds: 'all', views: ['dreamer'] })).body.people;
  const withDummy = (await director.post(`/admin/surveys/${sv.id}/audience`, { orgIds: 'all', views: ['dreamer'], includeDummy: true })).body.people;
  const dummies = (s.db.prepare(`SELECT COUNT(*) AS n FROM users u WHERE is_demo = 1 AND is_dummy = 1 AND views LIKE '%"dreamer"%'`).get() as { n: number }).n;
  assert.equal(withDummy - without, dummies);
  assert.equal((await director.post(`/admin/surveys/${sv.id}/send`, { orgIds: 'all', views: ['dreamer'] })).status, 200);
  assert.ok(!s.db.prepare('SELECT 1 FROM survey_recipients WHERE survey_id = ? AND user_id = ?').get(sv.id, d!.person.id));
  const me = await as(d!.email, d!.password);
  assert.ok(!(await me.get('/surveys')).body.some((x: any) => x.id === sv.id));
  assert.equal((await director.post(`/admin/surveys/${sv.id}/send`, { orgIds: 'all', views: ['dreamer'], includeDummy: true })).status, 200);
  assert.ok(s.db.prepare('SELECT 1 FROM survey_recipients WHERE survey_id = ? AND user_id = ?').get(sv.id, d!.person.id), 'ticked in, they get it');
});

test('by default Ask the data and Explore never see a dummy, and exports leave them out unless asked', async () => {
  const [d] = await addDummies(admin, { name: 'Zebedee Dummyperson', coachUserId: userId('maya@dreamcoach.demo') });
  const viewer = loadViewer(s.db, createAuthSession(s.db, userId('director@dreamcoach.demo')))! as Viewer;
  const ctx = { db: s.db, viewer };
  const calls: [string, unknown][] = [['list_catalog', {}], ['dream_timelines', {}], ['coach_activity', {}], ['one_on_one_gaps', {}], ['count_activity', { kind: 'coaching_sessions' }],
    ['summarize_measure', { measure: 'commitment' }], ['dream_credits', {}], ['team_workload', {}], ['groups_overview', {}]];
  let all = '';
  for (const [name, input] of calls) {
    const out = JSON.stringify(runTool(ctx, name, input));
    assert.ok(!out.includes('Zebedee'), `${name} leaves the dummy out`);
    all += out;
  }
  const alicia = s.db.prepare(`SELECT name FROM users WHERE email = 'alicia@dreamcoach.demo'`).pluck().get() as string;
  assert.ok(all.includes(alicia), 'the same look-ups do name real dreamers');
  const explore = await director.post('/insights/run', { tool: 'dream_timelines', input: {} });
  assert.equal(explore.status, 200, JSON.stringify(explore.body));
  assert.ok(!JSON.stringify(explore.body).includes('Zebedee'));
  assert.ok(!JSON.stringify((await director.get('/insights/catalog')).body).includes('Zebedee'));
  const people = await csv(admin, '/admin/data/exports/people.csv');
  assert.ok(!people.includes(d!.email) && people.includes('alicia@dreamcoach.demo'));
  assert.ok((await csv(admin, '/admin/data/exports/people.csv?includeDummy=1')).includes(d!.email));
  const list = (await admin.get('/admin/data/exports')).body as any[];
  assert.ok(list.find((x) => x.key === 'people').filters.includes('dummy'));
  assert.ok(list.find((x) => x.key === 'orgs').filters.includes('dummy'));
});

/** Every row anywhere that still points at this user or dreamer profile, read from the schema itself. */
function leftovers(userIdN: number, dreamerId: number | null): string[] {
  const out: string[] = [];
  const tables = (s.db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`).all() as { name: string }[]).map((t) => t.name);
  for (const t of tables) {
    for (const fk of s.db.prepare(`PRAGMA foreign_key_list("${t}")`).all() as { table: string; from: string }[]) {
      const id = fk.table === 'users' ? userIdN : fk.table === 'dreamers' ? dreamerId : null;
      if (id == null) continue;
      const n = (s.db.prepare(`SELECT COUNT(*) AS n FROM "${t}" WHERE "${fk.from}" = ?`).get(id) as { n: number }).n;
      if (n) out.push(`${t}.${fk.from}: ${n}`);
    }
  }
  return out;
}

test('delete: a dummy goes with everything that is theirs; a real account can never be deleted or signed in as this way', async () => {
  const [d] = await addDummies(admin, { coachUserId: userId('maya@dreamcoach.demo') });
  const did = d!.person.dreamerId as number;
  const me = await as(d!.email, d!.password);
  const dream = await me.post(`/dreamers/${did}/dreams`, { title: 'Sail around the island' });
  assert.equal(dream.status, 201, JSON.stringify(dream.body));
  const item = await me.post(`/dreamers/${did}/actions`, { title: 'Book a lesson', dreamId: dream.body.id });
  assert.equal(item.status, 201, JSON.stringify(item.body));
  assert.equal((await me.post(`/dreamers/${did}/actions/${item.body.id}/updates`, { body: 'Called the marina' })).status, 201);
  assert.equal((await me.post(`/dreamers/${did}/journal`, { body: 'Feeling good', dreamId: dream.body.id })).status, 201);
  assert.equal((await me.post(`/dreamers/${did}/check-ins`, { ratings: [{ category: 'energy', value: 7 }], progress: [{ dreamId: dream.body.id, value: 20 }] })).status, 201);
  const sess = await coach.post(`/dreamers/${did}/sessions`, {});
  await coach.put(`/dreamers/${did}/sessions/${sess.body.id}/ratings`, { category: 'energy', value: 6 });
  await coach.post(`/dreamers/${did}/actions`, { title: 'Coach wrote this', sessionId: sess.body.id });
  await coach.patch(`/dreamers/${did}/sessions/${sess.body.id}`, { status: 'completed' });
  assert.ok(leftovers(d!.person.id, did).length > 3, 'there is data to remove');
  // Real accounts: refused, and untouched.
  const alicia = userId('alicia@dreamcoach.demo');
  const real = await admin.del(`/admin/people/${alicia}/dummy`);
  assert.deepEqual([real.status, real.body.code], [403, 'not_dummy']);
  assert.ok(s.db.prepare('SELECT 1 FROM users WHERE id = ?').get(alicia));
  const signReal = await admin.post('/auth/sign-in-as', { userId: alicia });
  assert.deepEqual([signReal.status, signReal.body.code], [403, 'not_dummy']);
  // A coach cannot delete.
  assert.equal((await coach.del(`/admin/people/${d!.person.id}/dummy`)).status, 403);
  // The Director view deletes the dummy dreamer outright.
  assert.equal((await director.del(`/admin/people/${d!.person.id}/dummy`)).status, 200);
  assert.deepEqual(leftovers(d!.person.id, did), [], 'nothing anywhere points at them');
  assert.ok(!s.db.prepare('SELECT 1 FROM users WHERE id = ?').get(d!.person.id));
  assert.ok(!s.db.prepare('SELECT 1 FROM dreams WHERE id = ?').get(dream.body.id));
  assert.equal((await me.get('/auth/me')).status, 401, 'their sessions are gone');
  assert.ok(s.db.prepare(`SELECT 1 FROM account_audit WHERE action = 'dummy_deleted' AND target_user_id = ?`).get(d!.person.id), 'logged, by name');
  assert.ok(s.db.prepare('SELECT 1 FROM users WHERE email = ?').get('maya@dreamcoach.demo'), 'their coach stays');
});

test('sign in as: Admin or Director, a dummy dreamer in the same realm only; the browser becomes the dummy', async () => {
  const [d] = await addDummies(admin, {});
  const [dc] = await addDummies(admin, { views: ['coach'] });
  const c = await loginAsAdmin(s.base, 'director@dreamcoach.demo');
  const oldCookie = c.cookie;
  assert.equal((await c.post('/auth/sign-in-as', { userId: dc!.person.id })).status, 403, 'not a dummy coach');
  assert.equal((await coach.post('/auth/sign-in-as', { userId: d!.person.id })).status, 403, 'not from the coach view');
  assert.equal((await realAdmin.post('/auth/sign-in-as', { userId: d!.person.id })).status, 404, 'not across realms');
  const r = await c.post('/auth/sign-in-as', { userId: d!.person.id });
  assert.equal(r.status, 200);
  assert.equal(r.body.user.id, d!.person.id);
  assert.equal(r.body.user.role, 'dreamer');
  const old = new Client(s.base); old.cookie = oldCookie;
  assert.equal((await old.get('/auth/me')).status, 401, 'the Admin’s session ended');
  assert.ok(s.db.prepare(`SELECT 1 FROM account_audit WHERE action = 'dummy_sign_in' AND target_user_id = ? AND actor_user_id = ?`).get(d!.person.id, userId('director@dreamcoach.demo')));
  // Signed in as a dummy dreamer, there is nothing of the Admin's to reach.
  assert.equal((await c.get('/admin/people')).status, 403);
});

test('realms: the real Admin adds and deletes real-realm dummies; the sample cannot reach them, nor the other way', async () => {
  const [d] = await addDummies(realAdmin, {});
  assert.equal(s.db.prepare('SELECT is_demo FROM users WHERE id = ?').pluck().get(d!.person.id), 0);
  assert.equal((await admin.del(`/admin/people/${d!.person.id}/dummy`)).status, 404);
  const [demoDummy] = await addDummies(admin, {});
  assert.equal((await realAdmin.del(`/admin/people/${demoDummy!.person.id}/dummy`)).status, 404);
  assert.ok(!(await realAdmin.get('/admin/people')).body.some((p: any) => p.id === demoDummy!.person.id));
  assert.equal((await realAdmin.del(`/admin/people/${d!.person.id}/dummy`)).status, 200);
});

test('delete all: dummy dreamers first, then the dummy coach who saw only them; a dummy named on a real person’s records stays', async () => {
  const [dc] = await addDummies(admin, { views: ['coach'], name: 'Dummy Coach One' });
  const [dd] = await addDummies(admin, { coachUserId: dc!.person.id });
  const dcClient = await as(dc!.email, dc!.password);
  const sess = await dcClient.post(`/dreamers/${dd!.person.dreamerId}/sessions`, {});
  assert.equal(sess.status, 201, JSON.stringify(sess.body));
  // A second dummy coach runs a session with a real dreamer: deleting them would take a real person's record.
  const [busy] = await addDummies(admin, { views: ['coach'], name: 'Dummy Coach Two' });
  const alicia = userId('alicia@dreamcoach.demo');
  const aliciaDreamer = s.db.prepare('SELECT id, coach_user_id FROM dreamers WHERE user_id = ?').get(alicia) as { id: number; coach_user_id: number };
  s.db.prepare('UPDATE dreamers SET coach_user_id = ? WHERE id = ?').run(busy!.person.id, aliciaDreamer.id);
  const busyClient = await as(busy!.email, busy!.password);
  assert.equal((await busyClient.post(`/dreamers/${aliciaDreamer.id}/sessions`, {})).status, 201);
  s.db.prepare('UPDATE dreamers SET coach_user_id = ? WHERE id = ?').run(aliciaDreamer.coach_user_id, aliciaDreamer.id);
  const single = await admin.del(`/admin/people/${busy!.person.id}/dummy`);
  assert.deepEqual([single.status, single.body.code], [409, 'dummy_in_use']);
  assert.match(single.body.error, /1 one-on-ones they ran/);
  const realBefore = (s.db.prepare('SELECT COUNT(*) AS n FROM users WHERE is_demo = 1 AND is_dummy = 0').get() as { n: number }).n;
  const r = await admin.del('/admin/people/dummies');
  assert.equal(r.status, 200);
  assert.ok(r.body.deleted >= 2);
  assert.deepEqual(r.body.kept.map((k: any) => k.name), ['Dummy Coach Two']);
  const left = s.db.prepare('SELECT name FROM users WHERE is_demo = 1 AND is_dummy = 1').pluck().all();
  assert.deepEqual(left, ['Dummy Coach Two']);
  assert.equal((s.db.prepare('SELECT COUNT(*) AS n FROM users WHERE is_demo = 1 AND is_dummy = 0').get() as { n: number }).n, realBefore, 'no real account touched');
  assert.ok(s.db.prepare('SELECT 1 FROM coaching_sessions WHERE dreamer_id = ? AND coach_user_id = ?').get(aliciaDreamer.id, busy!.person.id), 'the real dreamer’s session is kept');
});

test('an older database gains the column with every account real, and no copy is needed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-dummy-'));
  const file = path.join(dir, 'old.db');
  const db = openDatabase(file);
  db.prepare(`INSERT INTO users (email, password_hash, name, role, views, is_demo) VALUES ('a@example.org', 'x', 'A', 'dreamer', '["dreamer"]', 0)`).run();
  db.exec('DROP TABLE account_audit; ALTER TABLE users DROP COLUMN is_dummy;');
  db.close();
  const again = openDatabase(file);
  assert.equal(again.prepare(`SELECT is_dummy FROM users WHERE email = 'a@example.org'`).pluck().get(), 0);
  assert.ok(again.prepare(`SELECT 1 FROM sqlite_master WHERE name = 'account_audit'`).get());
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.bak')), []);
  again.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the public sample sign-in page lists and counts real sample people only', async () => {
  const anon = new Client(s.base);
  const maya = userId('maya@dreamcoach.demo');
  const realCoached = (s.db.prepare('SELECT COUNT(*) AS n FROM dreamers d JOIN users u ON u.id = d.user_id WHERE d.coach_user_id = ? AND u.is_dummy = 0').get(maya) as { n: number }).n;
  const [d] = await addDummies(admin, { name: 'Ottoline Pickerel', coachUserId: maya });
  const list = (await anon.get('/auth/demo-accounts')).body as any[];
  assert.ok(!list.some((p) => p.id === d!.person.id || p.email === d!.email), 'a dummy is not on /demo');
  assert.equal(list.find((p) => p.id === maya).dreamerCount, realCoached, 'nor counted on its coach’s card');
  assert.equal((await admin.del(`/admin/people/${d!.person.id}/dummy`)).status, 200);
});

test('a Director who coaches, or simply a Director, is the default coach of the dummy they add', async () => {
  const jordan = userId('director@dreamcoach.demo');
  assert.equal((await director.get('/admin/people/dummy-defaults')).body.coachUserId, jordan);
  const [d] = await addDummies(director, {});
  assert.equal(d!.person.coachUserId, jordan);
  assert.equal((await director.del(`/admin/people/${d!.person.id}/dummy`)).status, 200);
});

test('the Orgs export counts real members only unless dummies are ticked in', async () => {
  const orgId = (await admin.get('/admin/people/dummy-defaults')).body.orgIds[0] as number;
  assert.ok(orgId, 'the adder has an org');
  const before = await csv(admin, '/admin/data/exports/orgs.csv');
  const beforeAll = await csv(admin, '/admin/data/exports/orgs.csv?includeDummy=1');
  const added = await addDummies(admin, { count: 3, orgIds: [orgId] });
  assert.equal(await csv(admin, '/admin/data/exports/orgs.csv'), before, 'members, dreamers and coaches unchanged');
  assert.notEqual(await csv(admin, '/admin/data/exports/orgs.csv?includeDummy=1'), beforeAll, 'ticked in, they count');
  for (const x of added) assert.equal((await admin.del(`/admin/people/${x.person.id}/dummy`)).status, 200);
});

test('Ask the data’s survey figures: a dummy in an org that was not sent a survey changes neither its head count nor its wording', async () => {
  const viewer = loadViewer(s.db, createAuthSession(s.db, userId('director@dreamcoach.demo')))! as Viewer;
  const ctx = { db: s.db, viewer };
  const org = (await admin.post('/admin/orgs', { name: 'Unsurveyed Annex' })).body;
  assert.ok(org.id, JSON.stringify(org));
  const sent = s.db.prepare(`SELECT id FROM surveys WHERE is_demo = 1 AND sent_at IS NOT NULL ORDER BY id DESC LIMIT 1`).pluck().get() as number;
  assert.ok(sent, 'a sent survey');
  const run = () => [JSON.stringify(runTool(ctx, 'survey_response_rates', {})), JSON.stringify(runTool(ctx, 'survey_response_rates', { survey_id: sent }))];
  const before = run();
  assert.ok(before[0]!.includes('Unsurveyed Annex') && before[1]!.includes('Unsurveyed Annex'), 'the org is explained');
  const [d] = await addDummies(admin, { name: 'Quillon Dummyfold', orgIds: [org.id] });
  const after = run();
  assert.deepEqual(after, before);
  assert.ok(!after.join('').includes('Quillon'));
  assert.equal((await admin.del(`/admin/people/${d!.person.id}/dummy`)).status, 200);
});

test('the Admin assistant’s counts leave dummies out and give them on their own', async () => {
  const viewer = loadViewer(s.db, createAuthSession(s.db, userId('director@dreamcoach.demo')))! as Viewer;
  const counts = () => (runLookup({ db: s.db, viewer }, 'summary_counts', {}) as any).data;
  const before = counts();
  const added = [...await addDummies(admin, { count: 2, coachUserId: null }), ...await addDummies(admin, { views: ['coach'] })];
  const after = counts();
  for (const k of ['people', 'people_with_view', 'dreamers_without_coach'] as const) assert.deepEqual(after[k], before[k], k);
  assert.equal(after.dummy_accounts, before.dummy_accounts + 3);
  const found = (runLookup({ db: s.db, viewer }, 'find_people', { query: added[0]!.person.name }) as any).data.matches;
  assert.equal(found[0].dummy_account, true, 'a dummy found by name is said to be one');
  for (const x of added) assert.equal((await admin.del(`/admin/people/${x.person.id}/dummy`)).status, 200);
});

test('a dummy is never given the Admin view, and deleting one never removes the last Admin or a real dreamer’s coach', async () => {
  const [d] = await addDummies(admin, { views: ['coach'] });
  const patched = await admin.patch(`/admin/people/${d!.person.id}`, { views: ['coach', 'admin'] });
  assert.equal(patched.status, 400, JSON.stringify(patched.body));
  assert.equal(s.db.prepare('SELECT views FROM users WHERE id = ?').pluck().get(d!.person.id), '["coach"]');
  // A real dreamer coached by the dummy keeps them: deleting would leave that dreamer with no coach, unseen.
  const alicia = s.db.prepare(`SELECT d.id, d.coach_user_id FROM dreamers d JOIN users u ON u.id = d.user_id WHERE u.email = 'alicia@dreamcoach.demo'`).get() as { id: number; coach_user_id: number };
  s.db.prepare('UPDATE dreamers SET coach_user_id = ? WHERE id = ?').run(d!.person.id, alicia.id);
  const held = await admin.del(`/admin/people/${d!.person.id}/dummy`);
  assert.deepEqual([held.status, held.body.code], [409, 'dummy_in_use']);
  assert.match(held.body.error, /coach of 1 real dreamer/);
  assert.equal(s.db.prepare('SELECT coach_user_id FROM dreamers WHERE id = ?').pluck().get(alicia.id), d!.person.id, 'nothing changed');
  s.db.prepare('UPDATE dreamers SET coach_user_id = ? WHERE id = ?').run(alicia.coach_user_id, alicia.id);
  // Forced into an Admin view in the database: a Director cannot delete it, and an Admin cannot if it is the last Admin.
  s.db.prepare(`UPDATE users SET views = '["coach","admin"]' WHERE id = ?`).run(d!.person.id);
  const dir = await director.del(`/admin/people/${d!.person.id}/dummy`);
  assert.equal(dir.status, 403);
  assert.ok((await director.del('/admin/people/dummies')).body.kept.some((k: any) => k.name === d!.person.name), 'Delete all keeps it for a Director');
  const adminViewer = loadViewer(s.db, createAuthSession(s.db, userId('director@dreamcoach.demo')))! as Viewer;
  const others = s.db.prepare(`SELECT id, views FROM users WHERE is_demo = 1 AND id <> ? AND views LIKE '%"admin"%'`).all(d!.person.id) as { id: number; views: string }[];
  for (const o of others) s.db.prepare('UPDATE users SET views = ? WHERE id = ?').run(JSON.stringify(JSON.parse(o.views).filter((v: string) => v !== 'admin')), o.id);
  try {
    assert.throws(() => deleteDummy(s.db, { ...adminViewer, user: { ...adminViewer.user, role: 'admin' } } as Viewer, d!.person.id), (e: any) => e.code === 'last_admin');
    assert.ok(s.db.prepare('SELECT 1 FROM users WHERE id = ?').get(d!.person.id), 'kept');
  } finally {
    for (const o of others) s.db.prepare('UPDATE users SET views = ? WHERE id = ?').run(o.views, o.id);
  }
  assert.equal((await admin.del(`/admin/people/${d!.person.id}/dummy`)).status, 200, 'with another Admin, it goes');
});
