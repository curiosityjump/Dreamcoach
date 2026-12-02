/**
 * People › Add account (Admin view only) and "Confirm it's you" (the step-up the Admin assistant needs).
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { DEMO_PASSWORD } from '../../server/seed.ts';
import { Client } from './helpers.ts';
import { sessionHash, stepUp } from '../../server/adminAssistant/stepUp.ts';
import type { Viewer } from '../../server/auth.ts';
import { REAL_ADMIN, REAL_PASSWORD, idOf, signIn, demoAdmin, realAdmin, world, say, scripted, type World } from './admin-assistant-helpers.ts';

let w: World; let base: string;
before(async () => { w = world(); base = await w.serve({ model: scripted([say('ok')]) }); });
after(async () => { await w.close(); });

const newAccount = (over: Record<string, unknown> = {}) => ({ name: 'Nia Newperson', email: `nia-${Math.random().toString(36).slice(2, 8)}@example.org`, password: 'a-good-pass-1', views: ['dreamer'], ...over });

/* ---------- Add account ---------- */

test('add account: only the Admin view may; every other view gets 403 and signed-out 401', async () => {
  const director = await signIn(base, 'director@dreamcoach.demo');
  const coach = await signIn(base, 'maya@dreamcoach.demo');
  const dreamer = await signIn(base, 'alicia@dreamcoach.demo');
  for (const [who, c] of [['director view', director], ['coach', coach], ['dreamer', dreamer]] as const) {
    const r = await c.post('/admin/people', newAccount());
    assert.equal(r.status, 403, who);
    assert.equal((await c.post('/admin/people/generate-password')).status, 403, `${who} generate`);
  }
  assert.equal((await new Client(base).post('/admin/people', newAccount())).status, 401);
  const admin = await demoAdmin(base, false);
  const made = await admin.post('/admin/people', newAccount());
  assert.equal(made.status, 201, JSON.stringify(made.body));
});

test('add account: validated, and a duplicate email is 409 whatever its case', async () => {
  const admin = await demoAdmin(base, false);
  for (const bad of [{ password: 'short' }, { views: [] }, { email: 'not-an-email' }, { name: '  ' }, { views: ['coach'], coachUserId: idOf(w.db, 'maya@dreamcoach.demo') }]) {
    assert.equal((await admin.post('/admin/people', newAccount(bad))).status, 400, JSON.stringify(bad));
  }
  const dup = await admin.post('/admin/people', newAccount({ email: 'ALICIA@dreamcoach.demo' }));
  assert.deepEqual([dup.status, dup.body.code], [409, 'email_taken']);
  // An email taken in the other realm is taken too (emails are unique for sign-in).
  assert.equal((await admin.post('/admin/people', newAccount({ email: REAL_ADMIN }))).status, 409);
});

test('add account: lands in the Admin’s own realm, with a dreamer profile and coach, and can sign in', async () => {
  const admin = await demoAdmin(base, false);
  const org = (await admin.get('/admin/orgs')).body[0];
  const maya = idOf(w.db, 'maya@dreamcoach.demo');
  const input = newAccount({ orgIds: [org.id], coachUserId: maya });
  const made = await admin.post('/admin/people', input);
  assert.equal(made.status, 201);
  assert.equal(made.body.coachUserId, maya);
  assert.deepEqual(made.body.orgs.map((o: any) => o.id), [org.id]);
  const row = w.db.prepare('SELECT is_demo, role FROM users WHERE id = ?').get(made.body.id) as { is_demo: number; role: string };
  assert.deepEqual([row.is_demo, row.role], [1, 'dreamer']);
  assert.ok(w.db.prepare('SELECT 1 FROM dreamers WHERE user_id = ? AND coach_user_id = ?').get(made.body.id, maya), 'dreamer profile with the coach');
  const me = await signIn(base, input.email as string, input.password as string);
  assert.equal((await me.get('/auth/me')).body.isDemo, true);
  // No dreamer profile without the Dreamer view.
  const staff = await admin.post('/admin/people', newAccount({ views: ['coach', 'director'] }));
  assert.equal(staff.status, 201);
  assert.equal(w.db.prepare('SELECT 1 FROM dreamers WHERE user_id = ?').get(staff.body.id), undefined);
});

test('add account: the other realm’s orgs and coaches do not exist for this Admin', async () => {
  const demo = await demoAdmin(base, false);
  assert.equal((await demo.post('/admin/people', newAccount({ orgIds: [w.realOrgId] }))).status, 404);
  assert.equal((await demo.post('/admin/people', newAccount({ coachUserId: w.realCoachId }))).status, 400);
  const real = await realAdmin(base, false);
  const made = await real.post('/admin/people', newAccount({ orgIds: [w.realOrgId], coachUserId: w.realCoachId }));
  assert.equal(made.status, 201);
  assert.equal((w.db.prepare('SELECT is_demo FROM users WHERE id = ?').get(made.body.id) as { is_demo: number }).is_demo, 0);
  assert.equal((await demo.get('/admin/people')).body.some((p: any) => p.id === made.body.id), false, 'the sample Admin does not see it');
});

test('generate a password: strong, readable, different every time, Admin view only', async () => {
  const admin = await demoAdmin(base, false);
  const a = (await admin.post('/admin/people/generate-password')).body.password;
  const b = (await admin.post('/admin/people/generate-password')).body.password;
  assert.match(a, /^[a-hjkmnp-z2-9]{4}-[a-hjkmnp-z2-9]{4}-[a-hjkmnp-z2-9]{4}$/);
  assert.notEqual(a, b);
});

/* ---------- Confirm it's you ---------- */

const status = async (c: Client) => (await c.get('/admin/step-up')).body;

test('step-up: the right password confirms this session for 15 minutes; Lock now ends it', async () => {
  const admin = await demoAdmin(base, false);
  assert.equal((await status(admin)).elevatedForMs, null);
  assert.equal((await admin.post('/admin/assistant/command', { command: 'hello' })).body.code, 'step_up_required');
  const r = await admin.post('/admin/step-up', { password: DEMO_PASSWORD });
  assert.equal(r.status, 200);
  assert.ok(r.body.elevatedForMs > 14 * 60_000 && r.body.elevatedForMs <= 15 * 60_000);
  assert.equal((await admin.post('/admin/assistant/command', { command: 'hello' })).status, 200);
  assert.equal((await admin.post('/admin/step-up/lock')).body.elevatedForMs, null);
  assert.equal((await admin.post('/admin/assistant/command', { command: 'hello' })).status, 403);
});

const hashOf = (c: { cookie: string }) => sessionHash(decodeURIComponent(c.cookie.split('=')[1]!));

test('step-up: a wrong password is 401 bad_credentials and keeps the person signed in; 5 lock THAT session for 15 minutes', async () => {
  const c = await signIn(base, 'director@dreamcoach.demo', DEMO_PASSWORD, 'admin');
  for (let i = 1; i <= 4; i++) {
    const r = await c.post('/admin/step-up', { password: 'wrong-one' });
    assert.deepEqual([r.status, r.body.code], [401, 'bad_credentials'], `try ${i}`);
    assert.match(r.body.error, new RegExp(`${5 - i} tr`));
  }
  const fifth = await c.post('/admin/step-up', { password: 'wrong-one' });
  assert.deepEqual([fifth.status, fifth.body.code], [429, 'locked']);
  assert.equal((await c.get('/auth/me')).status, 200, 'still signed in');
  // Locked: even the right password is refused in this session until the 15 minutes are up.
  assert.equal((await c.post('/admin/step-up', { password: DEMO_PASSWORD })).status, 429);
  assert.ok((await status(c)).lockedForMs > 14 * 60_000);
  // When the 15 minutes have passed, it works again, and a success clears the count.
  w.db.prepare('UPDATE step_up_failures SET locked_until = ?, last_at = ? WHERE session_hash = ?').run(new Date(Date.now() - 60_000).toISOString(), new Date(Date.now() - 16 * 60_000).toISOString(), hashOf(c));
  assert.equal((await c.post('/admin/step-up', { password: DEMO_PASSWORD })).status, 200);
  assert.equal(w.db.prepare('SELECT 1 FROM step_up_failures WHERE session_hash = ?').get(hashOf(c)), undefined, 'a success clears the count');
});

test('step-up: wrong guesses in one session never lock out another session of the same (shared demo) account', async () => {
  const guesser = await signIn(base, 'director@dreamcoach.demo', DEMO_PASSWORD, 'admin');
  for (let i = 0; i < 5; i++) await guesser.post('/admin/step-up', { password: 'wrong-one' });
  assert.equal((await guesser.post('/admin/step-up', { password: DEMO_PASSWORD })).status, 429);
  const owner = await signIn(base, 'director@dreamcoach.demo', DEMO_PASSWORD, 'admin');
  assert.equal((await status(owner)).lockedForMs, null);
  const r = await owner.post('/admin/step-up', { password: DEMO_PASSWORD });
  assert.equal(r.status, 200, 'the other session confirms with the right password');
  assert.ok(r.body.elevatedForMs > 0);
});

test('step-up: the lock runs 15 minutes from the 5th wrong try, and the window slides (no burst at its edge)', () => {
  const v = { user: { id: idOf(w.db, 'director@dreamcoach.demo'), role: 'admin' }, token: 'unit-test-session', isDemo: true } as unknown as Viewer;
  const t0 = Date.parse('2026-06-01T10:00:00Z');
  const codes: number[] = [];
  const attempt = (at: number) => { try { stepUp(w.db, v, 'wrong-one', at); codes.push(200); } catch (e: any) { codes.push(e.status); } };
  attempt(t0);
  for (let i = 0; i < 4; i++) attempt(t0 + 14 * 60_000 + 59_000);
  // Just after the first try's 15 minutes: still locked, because the lock runs from the 5th try.
  for (let i = 0; i < 6; i++) attempt(t0 + 15 * 60_000 + 1);
  assert.deepEqual(codes, [401, 401, 401, 401, 429, 429, 429, 429, 429, 429, 429]);
  // Four tries just before a boundary and four just after it still meet the sliding count.
  codes.length = 0;
  const t1 = t0 + 2 * 3600_000;
  attempt(t1);
  for (let i = 0; i < 3; i++) attempt(t1 + 14 * 60_000 + 59_000);
  for (let i = 0; i < 4; i++) attempt(t1 + 15 * 60_000 + 1);
  assert.deepEqual(codes, [401, 401, 401, 401, 401, 429, 429, 429], 'never more than 5 wrong passwords checked in any 15 minutes');
});

test('step-up: wrong passwords spread over more than 15 minutes do not add up', async () => {
  const c = await realAdmin(base, false);
  for (let i = 0; i < 4; i++) await c.post('/admin/step-up', { password: 'nope' });
  const old = Date.now() - 16 * 60_000;
  w.db.prepare('UPDATE step_up_failures SET times = ?, last_at = ? WHERE session_hash = ?').run(JSON.stringify([old, old, old, old]), new Date(old).toISOString(), hashOf(c));
  const r = await c.post('/admin/step-up', { password: 'nope' });
  assert.equal(r.status, 401, 'the old ones no longer count');
  assert.match(r.body.error, /4 tries left/);
  assert.equal((await c.post('/admin/step-up', { password: REAL_PASSWORD })).status, 200);
});

test('step-up: losing the Admin view ends confirmation on every session; giving it back does not revive it', async () => {
  const other = await signIn(base, 'director@dreamcoach.demo', DEMO_PASSWORD, 'admin');
  assert.ok((await other.post('/admin/step-up', { password: DEMO_PASSWORD })).body.elevatedForMs > 0);
  const admin = await demoAdmin(base);
  const me = (await admin.get('/admin/people')).body.find((p: any) => p.email === 'director@dreamcoach.demo');
  // Another demo Admin removes and restores this person's Admin view.
  const second = (await admin.get('/admin/people')).body.find((p: any) => p.email === 'maya@dreamcoach.demo');
  assert.equal((await admin.patch(`/admin/people/${second.id}`, { views: [...second.views, 'admin'] })).status, 200);
  const maya = await signIn(base, 'maya@dreamcoach.demo', DEMO_PASSWORD, 'admin');
  assert.equal((await maya.patch(`/admin/people/${me.id}`, { views: me.views.filter((x: string) => x !== 'admin') })).status, 200);
  assert.equal((await maya.patch(`/admin/people/${me.id}`, { views: me.views })).status, 200);
  assert.equal((await status(other)).elevatedForMs, null, 'the restored view starts unconfirmed');
  assert.equal((await maya.patch(`/admin/people/${second.id}`, { views: second.views })).status, 200);
});

test('step-up: it expires after 15 minutes', async () => {
  const admin = await demoAdmin(base);
  assert.ok((await status(admin)).elevatedForMs);
  const token = admin.cookie.split('=')[1]!;
  w.db.prepare('UPDATE auth_sessions SET elevated_until = ? WHERE token = ?').run(new Date(Date.now() - 1000).toISOString(), decodeURIComponent(token));
  assert.equal((await status(admin)).elevatedForMs, null);
  assert.equal((await admin.post('/admin/assistant/command', { command: 'hello' })).body.code, 'step_up_required');
});

test('step-up: switching away from the Admin view ends it, and coming back does not restore it', async () => {
  const admin = await demoAdmin(base);
  assert.equal((await admin.post('/auth/view', { view: 'director' })).status, 200);
  assert.equal((await admin.get('/admin/step-up')).status, 403, 'the Director view has no step-up');
  assert.equal((await admin.post('/auth/view', { view: 'admin' })).status, 200);
  assert.equal((await status(admin)).elevatedForMs, null);
});

test('step-up: another session of the same person is not confirmed; signing out ends it', async () => {
  const first = await demoAdmin(base);
  const second = await signIn(base, 'director@dreamcoach.demo', DEMO_PASSWORD, 'admin');
  assert.ok((await status(first)).elevatedForMs);
  assert.equal((await status(second)).elevatedForMs, null);
  assert.equal((await second.post('/admin/assistant/command', { command: 'hello' })).body.code, 'step_up_required');
  const token = decodeURIComponent(first.cookie.split('=')[1]!);
  await first.post('/auth/logout');
  assert.equal(w.db.prepare('SELECT 1 FROM auth_sessions WHERE token = ?').get(token), undefined);
});

test('step-up: only the Admin view can confirm', async () => {
  for (const email of ['director@dreamcoach.demo', 'maya@dreamcoach.demo', 'alicia@dreamcoach.demo']) {
    const c = await signIn(base, email);
    assert.equal((await c.post('/admin/step-up', { password: DEMO_PASSWORD })).status, 403, email);
  }
  assert.equal((await new Client(base).post('/admin/step-up', { password: DEMO_PASSWORD })).status, 401);
});
