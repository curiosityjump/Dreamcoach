/**
 * Admin runs the platform; Director runs the program. These tests pin the split on the server:
 * what only the Admin view may do, what the Admin view can never read, the last-Admin rule,
 * the startup migration, first-run setup, and that the two realms stay apart.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client, loginAsAdmin, allStrings, type TestServer } from './helpers.ts';
import { openDatabase } from '../../server/db.ts';
import { resetAndSeed } from '../../server/seed.ts';
import { ensureAdmin } from '../../server/admin.ts';
import { ensureAdminViews } from '../../server/access.ts';
import { createApp } from '../../server/app.ts';
import type { AddressInfo } from 'node:net';

let s: TestServer;
/** The sample Director's account in its Admin view (it holds both views). */
let admin: Client;
/** The same account in its Director view. */
let both: Client;
/** A sample account with the Director view and nothing else. */
let dirOnly: Client;
/** A sample account with the Admin view and nothing else. */
let adminOnly: Client;
let coach: Client;
let dreamer: Client;
/** A real-realm account with both views. */
let realAdmin: Client;

const as = async (email: string, pw?: string) => { const c = new Client(s.base); await c.login(email, pw); return c; };
const csv = async (c: Client, path: string) => { const r = await fetch(`${s.base}/api${path}`, { headers: { cookie: c.cookie } }); return { status: r.status, text: await r.text() }; };
/** A sample account made straight in the database, sharing the sample password. */
function addDemoUser(email: string, name: string, role: string, views: string[]) {
  s.db.prepare(`INSERT INTO users (email, password_hash, name, role, created_at, views, is_demo) SELECT ?, password_hash, ?, ?, ?, ?, 1 FROM users WHERE email = 'maya@dreamcoach.demo'`)
    .run(email, name, role, new Date().toISOString(), JSON.stringify(views));
}

before(async () => {
  s = await startServer();
  addDemoUser('dir-only@dreamcoach.demo', 'Dana Directoronly', 'director', ['director']);
  addDemoUser('admin-only@dreamcoach.demo', 'Ari Adminonly', 'director', ['admin']);
  process.env.DC_ADMIN_EMAIL = 'owner@example.org'; process.env.DC_ADMIN_PASSWORD = 'owner-pass-2026';
  ensureAdmin(s.db);
  admin = await loginAsAdmin(s.base, 'director@dreamcoach.demo');
  both = await as('director@dreamcoach.demo');
  dirOnly = await as('dir-only@dreamcoach.demo');
  adminOnly = await as('admin-only@dreamcoach.demo');
  coach = await as('maya@dreamcoach.demo');
  dreamer = await as('alicia@dreamcoach.demo');
  realAdmin = await loginAsAdmin(s.base, 'owner@example.org', 'owner-pass-2026');
});
after(async () => { await s.close(); });

const person = async (c: Client, email: string) => (await c.get('/admin/people')).body.find((p: any) => p.email === email);

test('views: the sample Director holds Admin too and switches; an Admin-only account lands in Admin', async () => {
  const me = (await both.get('/auth/me')).body;
  assert.deepEqual(me.views, ['director', 'admin']);
  assert.equal(me.user.role, 'director', 'signing in still lands in the Director view');
  assert.equal((await admin.get('/auth/me')).body.user.role, 'admin');
  assert.equal((await adminOnly.get('/auth/me')).body.user.role, 'admin');
  assert.deepEqual((await adminOnly.get('/auth/me')).body.views, ['admin']);
  for (const c of [dirOnly, coach, dreamer]) assert.equal((await c.post('/auth/view', { view: 'admin' })).status, 403);
  // The env-var path creates both views.
  const owner = (await realAdmin.get('/auth/me')).body;
  assert.deepEqual(owner.views, ['director', 'admin']);
  assert.equal(owner.isDemo, false);
});

test('every Admin-only action is refused (403, with the reason) for a Director, a coach and a dreamer', async () => {
  const org = (await admin.post('/admin/orgs', { name: 'Guard Org' })).body;
  const directorLink = (await admin.post('/admin/invites', { orgId: org.id, label: 'Directors', views: ['director'] })).body;
  assert.deepEqual(directorLink.views, ['director']);
  const maya = await person(admin, 'maya@dreamcoach.demo');
  const dana = await person(admin, 'dir-only@dreamcoach.demo');
  const boss = await person(admin, 'director@dreamcoach.demo');

  const adminOnlyCalls: [string, (c: Client) => Promise<{ status: number; body: any }>, RegExp][] = [
    ['create an org', (c) => c.post('/admin/orgs', { name: 'Nope' }), /Only an Admin can create, rename or archive orgs/],
    ['rename an org', (c) => c.patch(`/admin/orgs/${org.id}`, { name: 'Renamed' }), /Only an Admin can create, rename or archive orgs/],
    ['archive an org', (c) => c.patch(`/admin/orgs/${org.id}`, { archived: true }), /Only an Admin can create, rename or archive orgs/],
    ['reset a password', (c) => c.patch(`/admin/people/${maya.id}`, { password: 'a-new-password-9' }), /Only an Admin can reset passwords/],
    ['grant Director', (c) => c.patch(`/admin/people/${maya.id}`, { views: ['coach', 'director'] }), /Only an Admin can grant or remove the Director and Admin views/],
    ['grant Admin', (c) => c.patch(`/admin/people/${maya.id}`, { views: ['coach', 'admin'] }), /Only an Admin can grant or remove the Director and Admin views/],
    ['remove Director', (c) => c.patch(`/admin/people/${dana.id}`, { views: ['coach'] }), /Only an Admin can grant or remove the Director and Admin views/],
    ['remove Admin', (c) => c.patch(`/admin/people/${boss.id}`, { views: ['director'] }), /Only an Admin can grant or remove the Director and Admin views/],
    ['create a Director link', (c) => c.post('/admin/invites', { orgId: org.id, views: ['director'] }), /Only an Admin can create an invite link that grants the Director view/],
    ['turn a link into a Director link', async (c) => { const l = (await admin.post('/admin/invites', { orgId: org.id })).body; return c.patch(`/admin/invites/${l.id}`, { views: ['dreamer', 'director'] }); }, /Only an Admin can create an invite link that grants the Director view/],
    ['edit a Director link', (c) => c.patch(`/admin/invites/${directorLink.id}`, { label: 'Mine now' }), /Only an Admin can change an invite link that grants the Director view/],
    ['re-address a Director link', (c) => c.patch(`/admin/invites/${directorLink.id}`, { regenerate: true }), /Only an Admin can change an invite link that grants the Director view/],
    ['delete a Director link', (c) => c.del(`/admin/invites/${directorLink.id}`), /Only an Admin can change an invite link that grants the Director view/],
    ['list exports', (c) => c.get('/admin/data/exports'), /Only an Admin can export or import data/],
    ['preview an export', (c) => c.get('/admin/data/exports/people/preview'), /Only an Admin can export or import data/],
    ['download an export', (c) => c.get('/admin/data/exports/people.csv'), /Only an Admin can export or import data/],
    ['list imports', (c) => c.get('/admin/data/imports'), /Only an Admin can export or import data/],
    ['run an import', (c) => c.post('/admin/data/imports/orgs', { rows: [{ name: 'Imported' }], dryRun: false }), /Only an Admin can export or import data/],
  ];
  for (const [what, call, reason] of adminOnlyCalls) {
    // A Director-only account, and an Admin who is using the Director view, get the reason.
    for (const [who, c] of [['Director', dirOnly], ['Admin in the Director view', both]] as const) {
      const r = await call(c);
      assert.equal(r.status, 403, `${who} may not ${what}`);
      assert.match(r.body.error, reason, `${who}: ${what}`);
    }
    // Coaches and dreamers are refused before any detail.
    for (const [who, c] of [['coach', coach], ['dreamer', dreamer]] as const) assert.equal((await call(c)).status, 403, `${who} may not ${what}`);
  }
  // Nothing changed.
  assert.equal((await admin.get('/admin/orgs')).body.find((o: any) => o.id === org.id).name, 'Guard Org');
  assert.ok(!(await admin.get('/admin/orgs')).body.some((o: any) => o.name === 'Nope' || o.name === 'Imported'));
  assert.deepEqual((await person(admin, 'maya@dreamcoach.demo')).views, ['coach']);
  assert.equal((await admin.get('/admin/invites')).body.find((l: any) => l.id === directorLink.id).token, directorLink.token);
  await as('maya@dreamcoach.demo'); // the old password still works

  // Nobody, not even an Admin, makes a link that grants Admin.
  for (const c of [admin, dirOnly]) {
    const r = await c.post('/admin/invites', { orgId: org.id, views: ['dreamer', 'admin'] });
    assert.equal(r.status, 403);
    assert.match(r.body.error, /cannot grant the Admin view/);
  }
  assert.equal((await admin.patch(`/admin/invites/${directorLink.id}`, { views: ['admin'] })).status, 403);
});

test('a Director still views orgs and people, manages Dreamer and Coach links, grants those views and assigns coaches', async () => {
  const orgs = (await dirOnly.get('/admin/orgs')).body;
  assert.ok(orgs.length >= 3);
  assert.ok((await dirOnly.get('/admin/people')).body.length > 10);
  const org = orgs.find((o: any) => o.name === 'Guard Org');
  const link = await dirOnly.post('/admin/invites', { orgId: org.id, label: 'Residents', views: ['dreamer', 'coach'] });
  assert.equal(link.status, 201);
  assert.equal((await dirOnly.patch(`/admin/invites/${link.body.id}`, { active: false })).body.blockedReason, 'inactive');
  assert.equal((await dirOnly.patch(`/admin/invites/${link.body.id}`, { views: ['coach'], regenerate: true })).status, 200);
  assert.equal((await dirOnly.del(`/admin/invites/${link.body.id}`)).status, 200);
  assert.ok((await dirOnly.get('/admin/invites')).body.some((l: any) => l.views.includes('director')), 'a Director sees that a Director link exists');

  // Coach and Dreamer views, on anyone: including someone who holds Director or Admin, whose other views stay put.
  const lena = await person(dirOnly, 'lena@dreamcoach.demo');
  assert.deepEqual((await dirOnly.patch(`/admin/people/${lena.id}`, { views: ['dreamer', 'coach'] })).body.views, ['dreamer', 'coach']);
  assert.deepEqual((await dirOnly.patch(`/admin/people/${lena.id}`, { views: ['dreamer'] })).body.views, ['dreamer']);
  const boss = await person(dirOnly, 'director@dreamcoach.demo');
  assert.deepEqual((await dirOnly.patch(`/admin/people/${boss.id}`, { views: ['coach', 'director', 'admin'] })).body.views, ['coach', 'director', 'admin']);
  assert.deepEqual((await dirOnly.patch(`/admin/people/${boss.id}`, { views: ['director', 'admin'] })).body.views, ['director', 'admin']);

  // Assigning a dreamer to a coach, from People, by a Director and by an Admin.
  const daniel = await person(dirOnly, 'daniel@dreamcoach.demo');
  const moved = await dirOnly.patch(`/admin/people/${lena.id}`, { coachUserId: daniel.id });
  assert.deepEqual([moved.body.coachName, moved.body.coachUserId], ['Daniel Okafor', daniel.id]);
  const maya = await person(admin, 'maya@dreamcoach.demo');
  assert.equal((await admin.patch(`/admin/people/${lena.id}`, { coachUserId: maya.id })).body.coachName, 'Maya Thompson');
  assert.equal((await admin.patch(`/admin/people/${lena.id}`, { coachUserId: null })).body.coachName, null);
  assert.equal((await admin.patch(`/admin/people/${lena.id}`, { coachUserId: lena.id })).status, 400, 'the coach must hold a coaching view');
  assert.equal((await admin.patch(`/admin/people/${maya.id}`, { coachUserId: daniel.id })).status, 400, 'only dreamers have a coach');
  await admin.patch(`/admin/people/${lena.id}`, { coachUserId: maya.id });
  // The program stays the Director's.
  for (const path of ['/director/overview', '/director/dreamers', '/admin/surveys', '/kpis/team', '/team/projects', '/groups']) assert.equal((await dirOnly.get(path)).status, 200, path);
});

test('the Admin view does platform work: orgs, any view, passwords, Director links', async () => {
  const org = (await admin.post('/admin/orgs', { name: 'Platform Org' })).body;
  assert.equal((await admin.patch(`/admin/orgs/${org.id}`, { name: 'Platform Org 2' })).body.name, 'Platform Org 2');
  assert.ok((await admin.patch(`/admin/orgs/${org.id}`, { archived: true })).body.archivedAt);
  assert.equal((await admin.patch(`/admin/orgs/${org.id}`, { archived: false })).body.archivedAt, null);
  const owen = await person(admin, 'owen@dreamcoach.demo');
  const up = await admin.patch(`/admin/people/${owen.id}`, { views: ['dreamer', 'director', 'admin'], password: 'owen-new-pass-1' });
  assert.deepEqual(up.body.views, ['dreamer', 'director', 'admin']);
  const o = await as('owen@dreamcoach.demo', 'owen-new-pass-1');
  assert.equal((await o.post('/auth/view', { view: 'admin' })).body.user.role, 'admin');
  // Admin is never the stored landing view while the person has another view to land in.
  assert.equal((await admin.patch(`/admin/people/${owen.id}`, { landingView: 'admin' })).status, 400);
  assert.deepEqual((await admin.patch(`/admin/people/${owen.id}`, { views: ['dreamer'] })).body.views, ['dreamer']);
  assert.equal((await o.get('/admin/orgs')).status, 403, 'losing the view takes effect on the next request');
  const link = await admin.post('/admin/invites', { orgId: org.id, views: ['coach', 'director'] });
  assert.equal(link.status, 201);
  // Someone who joins through it gets Director, never Admin.
  const joined = await new Client(s.base).post(`/auth/invite/${link.body.token}/accept`, { name: 'New Lead', email: 'new-lead@example.org', password: 'a-good-password' });
  assert.deepEqual(joined.body.views, ['coach', 'director']);
  // An Admin who opens an invite link keeps the Admin view.
  await realAdmin.post('/admin/orgs', { name: 'Real Org' });
  const realOrg = (await realAdmin.get('/admin/orgs')).body[0];
  const realLink = (await realAdmin.post('/admin/invites', { orgId: realOrg.id, views: ['coach'] })).body;
  assert.deepEqual((await realAdmin.post(`/auth/invite/${realLink.token}/join`)).body.views, ['coach', 'director', 'admin']);
  // Importing someone who already has an account never takes the Admin view away.
  const imp = await realAdmin.post('/admin/data/imports/people', { dryRun: false, rows: [{ name: 'Owner', email: 'owner@example.org', views: 'dreamer' }] });
  assert.equal(imp.body.ok, 1);
  assert.deepEqual((await realAdmin.get('/auth/me')).body.views, ['dreamer', 'coach', 'director', 'admin']);
  assert.equal((await realAdmin.post('/admin/data/imports/people', { dryRun: true, rows: [{ name: 'X', email: 'x@example.org', views: 'admin' }] })).body.errors, 1, 'an import cannot grant Admin');
});

test('the Admin view never reads what dreamers wrote or rated, or any program content', async () => {
  const dreamerId = (await both.get('/director/dreamers')).body[0].dreamer.id;
  const coachId = (await person(admin, 'maya@dreamcoach.demo')).id;
  const groupId = (await both.get('/groups')).body.groups?.[0]?.id ?? (await both.get('/groups')).body[0]?.id ?? 1;
  const dreamId = (await both.get(`/dreamers/${dreamerId}/dreams`)).body[0].id;
  assert.equal((await both.get(`/dreamers/${dreamerId}/dreams/${dreamId}/history`)).status, 200, 'the Director view does read a shared dream');
  const plan = await both.post('/groups/plans', { name: 'Admin-view check plan' });
  assert.equal(plan.status, 201);
  const planId = plan.body.id;
  const sessionId = (s.db.prepare('SELECT id FROM group_sessions ORDER BY id LIMIT 1').get() as { id: number } | undefined)?.id ?? 1;
  const closed: [string, number][] = [
    [`/dreamers/${dreamerId}/overview`, 404], [`/dreamers/${dreamerId}/dreams`, 404], [`/dreamers/${dreamerId}/ratings`, 404], [`/dreamers/${dreamerId}/journal`, 404],
    [`/dreamers/${dreamerId}/actions`, 404], [`/dreamers/${dreamerId}/sessions`, 404], [`/dreamers/${dreamerId}/timeline`, 404], ['/dreamers/me/overview', 404],
    ['/director/overview', 403], ['/director/dreamers', 403], [`/director/coaches/${coachId}`, 403], ['/director/staff', 403], ['/coach/dashboard', 403],
    ['/admin/surveys', 403], ['/admin/surveys/1', 403], ['/admin/surveys/1/results', 403], ['/admin/surveys/1/responses', 403], ['/admin/surveys/1/export.csv', 403],
    [`/dreamers/${dreamerId}/dreams/${dreamId}/history`, 404], [`/dreamers/${dreamerId}/grid`, 404], [`/dreamers/${dreamerId}/progress`, 404], [`/dreamers/${dreamerId}/check-ins`, 404], [`/dreamers/${dreamerId}/care/energy`, 404],
    // Dream Journal and live sessions: plans, session rooms (poll questions and answers), who could join.
    ['/groups/plans', 403], [`/groups/plans/${planId}`, 403], [`/groups/sessions/${sessionId}`, 403], [`/groups/${groupId}/candidates`, 403],
    ['/groups', 403], [`/groups/${groupId}`, 403], ['/kpis', 403], ['/kpis/team', 403], ['/kpis/reviews', 403], ['/team/projects', 403],
  ];
  // Both an Admin-only account and one that also holds Director, while it is using the Admin view.
  for (const c of [adminOnly, admin]) {
    for (const [path, status] of closed) assert.equal((await c.get(path)).status, status, path);
    assert.equal((await c.post(`/dreamers/${dreamerId}/sessions`, {})).status, 404);
    assert.equal((await c.post('/groups/plans', { name: 'Nope' })).status, 403);
    assert.equal((await c.post(`/groups/sessions/${sessionId}/join`)).status, 403);
    assert.equal((await c.put(`/groups/sessions/${sessionId}/blocks/x/answer`, { value: 1 })).status, 403);
    assert.equal((await c.post(`/dreamers/${dreamerId}/dreams`, { title: 'Nope' })).status, 404);
    assert.equal((await c.patch(`/director/dreamers/${dreamerId}`, { status: 'paused' })).status, 403);
    assert.equal((await c.post('/auth/privacy/unlock', { password: 'dream2026' })).status, 403);
  }
  // An Admin who is also a dreamer does not reach their own entries from the Admin view either.
  const alicia = await person(admin, 'alicia@dreamcoach.demo');
  await admin.patch(`/admin/people/${alicia.id}`, { views: ['dreamer', 'admin'] });
  const a = await loginAsAdmin(s.base, 'alicia@dreamcoach.demo');
  assert.equal((await a.get('/dreamers/me/overview')).status, 404);
  await admin.patch(`/admin/people/${alicia.id}`, { views: ['dreamer'] });

  // What the Admin view does read (orgs, people, links) carries no entry text: a fresh shared reflection never shows up.
  const marker = `ADMINVIEW-${Math.random().toString(36).slice(2, 10)}`;
  assert.equal((await dreamer.post('/dreamers/me/journal', { body: `A shared thought ${marker}`, isPrivate: false })).status, 201);
  assert.ok((await csv(admin, '/admin/data/exports/reflections.csv')).text.includes(marker), 'the marker is really there for an account that also holds Director');
  for (const path of ['/admin/orgs', '/admin/people', '/admin/invites', '/auth/me', '/admin/data/exports', '/admin/data/imports', '/admin/data/exports/people/preview', '/admin/data/exports/orgs/preview']) {
    const r = await adminOnly.get(path);
    assert.equal(r.status, 200, path);
    assert.ok(!allStrings(r.body).some((x) => x.includes(marker)), path);
  }
  // Data, for the Admin view on its own: platform datasets only.
  assert.deepEqual((await adminOnly.get('/admin/data/exports')).body.map((d: any) => d.key).sort(), ['orgs', 'people']);
  assert.deepEqual((await adminOnly.get('/admin/data/imports')).body.map((d: any) => d.key).sort(), ['orgs', 'people']);
  const all = (await admin.get('/admin/data/exports')).body.map((d: any) => d.key);
  assert.ok(all.includes('reflections') && all.includes('ratings') && all.length >= 12, 'an Admin who also holds Director exports everything');
  for (const key of all.filter((k: string) => k !== 'people' && k !== 'orgs')) {
    const p = await adminOnly.get(`/admin/data/exports/${key}/preview`);
    assert.equal(p.status, 403, key);
    assert.match(p.body.error, /needs the Director view/);
    const file = await csv(adminOnly, `/admin/data/exports/${key}.csv`);
    assert.equal(file.status, 403, key);
    assert.ok(!file.text.includes(marker));
  }
  for (const key of ['dreams', 'intention-items', 'sessions', 'tasks']) assert.equal((await adminOnly.post(`/admin/data/imports/${key}`, { dryRun: true, rows: [{ email: 'alicia@dreamcoach.demo' }] })).status, 403, key);
  assert.equal((await csv(adminOnly, '/admin/data/exports/people.csv')).status, 200);
  assert.equal((await adminOnly.post('/admin/data/imports/orgs', { dryRun: true, rows: [{ name: 'Dry Org' }] })).body.ok, 1);
});

test('there is always an Admin: the last one cannot lose the view', async () => {
  // The real realm has exactly one Admin.
  const me = (await realAdmin.get('/auth/me')).body.user.id;
  const last = await realAdmin.patch(`/admin/people/${me}`, { views: ['dreamer', 'coach', 'director'] });
  assert.equal(last.status, 409);
  assert.equal(last.body.code, 'last_admin');
  assert.deepEqual((await realAdmin.get('/auth/me')).body.views, ['dreamer', 'coach', 'director', 'admin']);
  // With a second Admin, the first may step down; then the second is the last and is protected in turn.
  const lead = await person(realAdmin, 'new-lead@example.org');
  assert.equal(lead, undefined, 'people from the sample realm are not listed in the real one');
  const link = (await realAdmin.post('/admin/invites', { orgId: (await realAdmin.get('/admin/orgs')).body[0].id, views: ['coach'] })).body;
  const second = new Client(s.base);
  const made = await second.post(`/auth/invite/${link.token}/accept`, { name: 'Second Admin', email: 'second@example.org', password: 'a-good-password' });
  assert.equal((await realAdmin.patch(`/admin/people/${made.body.user.id}`, { views: ['coach', 'admin'] })).status, 200);
  assert.equal((await second.post('/auth/view', { view: 'admin' })).status, 200);
  // Someone else's Admin view can be removed while another Admin remains…
  assert.equal((await second.patch(`/admin/people/${me}`, { views: ['dreamer', 'coach', 'director'] })).status, 200);
  assert.equal((await realAdmin.get('/admin/orgs')).status, 200, 'the session falls back to another of their views (Director still lists orgs)');
  assert.equal((await realAdmin.post('/admin/orgs', { name: 'No longer' })).status, 403);
  // …and now the second is the last: not by their own hand, and their own Admin view is what they are using.
  const own = await second.patch(`/admin/people/${made.body.user.id}`, { views: ['coach'] });
  assert.equal(own.status, 409);
  assert.match(own.body.error, /only Admin/);
  // The sample realm is counted on its own: its Admins do not cover for the real one, and it keeps one too.
  const demoAdmins = (await admin.get('/admin/people')).body.filter((p: any) => p.views.includes('admin'));
  assert.deepEqual(demoAdmins.map((p: any) => p.email).sort(), ['admin-only@dreamcoach.demo', 'director@dreamcoach.demo']);
  assert.equal((await admin.patch(`/admin/people/${demoAdmins.find((p: any) => p.email.startsWith('admin-only')).id}`, { views: ['coach'] })).status, 200);
  const boss = demoAdmins.find((p: any) => p.email.startsWith('director'));
  assert.equal((await admin.patch(`/admin/people/${boss.id}`, { views: ['director'] })).status, 409, 'the last sample Admin is protected too');
  // Put the real owner back for the tests that follow.
  assert.equal((await second.patch(`/admin/people/${me}`, { views: ['dreamer', 'coach', 'director', 'admin'] })).status, 200);
  assert.equal((await realAdmin.post('/auth/view', { view: 'admin' })).status, 200);
});

test('realms stay apart for Admins as for everyone: the other realm is 404', async () => {
  const demoPeople = (await admin.get('/admin/people')).body;
  const realPeople = (await realAdmin.get('/admin/people')).body;
  assert.ok(!demoPeople.some((p: any) => p.email.endsWith('@example.org') && p.email !== 'new-lead@example.org'));
  assert.ok(!realPeople.some((p: any) => p.email.endsWith('@dreamcoach.demo')));
  const realPerson = realPeople[0]; const demoPerson = demoPeople.find((p: any) => p.email === 'maya@dreamcoach.demo');
  const realOrg = (await realAdmin.get('/admin/orgs')).body[0]; const demoOrg = (await admin.get('/admin/orgs')).body[0];
  const realLink = (await realAdmin.get('/admin/invites')).body[0]; const demoLink = (await admin.get('/admin/invites')).body[0];
  // Sample Admin and sample Director reaching into the real realm.
  for (const c of [admin, dirOnly]) {
    assert.equal((await c.patch(`/admin/people/${realPerson.id}`, { name: 'Taken' })).status, 404);
    assert.equal((await c.patch(`/admin/people/${realPerson.id}`, { views: ['coach'] })).status, 404);
    assert.equal((await c.patch(`/admin/invites/${realLink.id}`, { active: false })).status, 404);
    assert.equal((await c.del(`/admin/invites/${realLink.id}`)).status, 404);
    assert.equal((await c.post('/admin/invites', { orgId: realOrg.id })).status, 404);
    assert.equal((await c.get(`/admin/people?orgId=${realOrg.id}`)).body.length, 0);
  }
  assert.equal((await admin.patch(`/admin/orgs/${realOrg.id}`, { name: 'Taken' })).status, 404);
  assert.equal((await admin.patch(`/admin/people/${demoPerson.id}`, { coachUserId: realPerson.id })).status, 400, 'a coach from the other realm is unknown');
  assert.equal((await admin.get(`/admin/data/exports/people/preview?orgId=${realOrg.id}`)).status, 404);
  // And the real Admin reaching into the sample realm.
  assert.equal((await realAdmin.patch(`/admin/people/${demoPerson.id}`, { password: 'another-pass-1' })).status, 404);
  assert.equal((await realAdmin.patch(`/admin/orgs/${demoOrg.id}`, { archived: true })).status, 404);
  assert.equal((await realAdmin.del(`/admin/invites/${demoLink.id}`)).status, 404);
  assert.ok(!(await csv(realAdmin, '/admin/data/exports/people.csv')).text.includes('dreamcoach.demo'));
  await as('maya@dreamcoach.demo');
});

test('startup migration: each realm without an Admin promotes its earliest Director, once', () => {
  const db = openDatabase(':memory:');
  resetAndSeed(db);
  const hash = (db.prepare(`SELECT password_hash AS h FROM users LIMIT 1`).get() as { h: string }).h;
  const add = (email: string, role: string, views: string, isDemo: number, created: string) =>
    Number(db.prepare('INSERT INTO users (email, password_hash, name, role, created_at, views, is_demo) VALUES (?, ?, ?, ?, ?, ?, ?)').run(email, hash, email, role, created, views, isDemo).lastInsertRowid);
  // A database from before the Admin view: nobody has it.
  db.prepare(`UPDATE users SET views = '["director"]' WHERE email = 'director@dreamcoach.demo'`).run();
  const later = add('later@example.org', 'director', '["director"]', 0, '2026-03-01T00:00:00.000Z');
  const first = add('first@example.org', 'coach', '["coach","director"]', 0, '2026-01-01T00:00:00.000Z');
  const coachOnly = add('coach@example.org', 'coach', '["coach"]', 0, '2025-01-01T00:00:00.000Z');
  const laterDemo = add('later-director@dreamcoach.demo', 'director', '["director"]', 1, '2030-01-01T00:00:00.000Z');
  const demoDirector = (db.prepare(`SELECT id FROM users WHERE email = 'director@dreamcoach.demo'`).get() as { id: number }).id;
  const snapshot = () => db.prepare('SELECT id, email, password_hash, name, role, created_at, views, is_demo FROM users ORDER BY id').all() as { id: number; views: string; role: string }[];
  const beforeRows = snapshot();

  assert.deepEqual(ensureAdminViews(db).sort(), [first, demoDirector].sort());
  const afterRows = snapshot();
  const viewsOf = (id: number) => JSON.parse(afterRows.find((r) => r.id === id)!.views);
  assert.deepEqual(viewsOf(first), ['coach', 'director', 'admin'], 'the earliest-created real Director, not the first inserted');
  assert.deepEqual(viewsOf(demoDirector), ['director', 'admin']);
  assert.deepEqual(viewsOf(later), ['director']);
  assert.deepEqual(viewsOf(laterDemo), ['director']);
  assert.deepEqual(viewsOf(coachOnly), ['coach']);
  // Only those two `views` values moved: every other column of every row is as it was (landing view included).
  const strip = (rows: { id: number; views: string }[]) => rows.map((r) => (r.id === first || r.id === demoDirector ? { ...r, views: '' } : r));
  assert.deepEqual(strip(afterRows), strip(beforeRows));
  assert.equal(afterRows.find((r) => r.id === first)!.role, 'coach');

  // Running it again, and again, changes nothing.
  assert.deepEqual(ensureAdminViews(db), []);
  assert.deepEqual(ensureAdminViews(db), []);
  assert.deepEqual(snapshot(), afterRows);

  // A realm with no Director at all is left alone; a realm that already has an Admin is too.
  const empty = openDatabase(':memory:');
  resetAndSeed(empty);
  assert.deepEqual(ensureAdminViews(empty), [], 'the seed already gives the sample Director the Admin view, and there are no real people');
  db.close(); empty.close();
});

test('first-run setup creates Admin + Director, and stays closed once a real Director or Admin exists', async () => {
  const boot = async (prepare: (db: ReturnType<typeof openDatabase>) => void) => {
    const db = openDatabase(':memory:');
    resetAndSeed(db);
    prepare(db);
    const server = await new Promise<import('node:http').Server>((resolve) => { const x = createApp(db, { staticDir: '/nonexistent' }).listen(0, () => resolve(x)); });
    return { db, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => new Promise<void>((r) => server.close(() => { db.close(); r(); })) };
  };
  // Fresh: open, even though the sample realm has Directors and an Admin.
  const fresh = await boot(() => {});
  const c = new Client(fresh.base);
  assert.equal((await c.get('/auth/setup')).body.needed, true);
  const made = await c.post('/auth/setup', { name: 'First Person', email: 'first-person@example.org', password: 'a-strong-password' });
  assert.equal(made.status, 201);
  assert.deepEqual(made.body.views, ['director', 'admin']);
  assert.equal(made.body.user.role, 'director');
  assert.equal(made.body.isDemo, false);
  assert.equal((await c.post('/auth/view', { view: 'admin' })).body.user.role, 'admin');
  assert.equal((await c.post('/admin/orgs', { name: 'Our First Org' })).status, 201);
  assert.equal((await c.get('/auth/setup')).body.needed, false);
  assert.equal((await new Client(fresh.base).post('/auth/setup', { name: 'Eve', email: 'eve@example.org', password: 'a-strong-password' })).status, 410);
  assert.deepEqual(ensureAdminViews(fresh.db), [], 'nothing left for the migration to do');
  await fresh.close();

  // A real account that holds only Admin closes setup as well.
  const onlyAdmin = await boot((db) => {
    db.prepare(`INSERT INTO users (email, password_hash, name, role, created_at, views, is_demo) SELECT 'platform@example.org', password_hash, 'Platform', 'director', created_at, '["admin"]', 0 FROM users LIMIT 1`).run();
  });
  assert.equal((await new Client(onlyAdmin.base).get('/auth/setup')).body.needed, false);
  assert.equal((await new Client(onlyAdmin.base).post('/auth/setup', { name: 'Eve', email: 'eve@example.org', password: 'a-strong-password' })).status, 410);
  await onlyAdmin.close();
});
