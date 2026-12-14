/**
 * Intentions and their updates (owner decision #177): the journey toward a dream or a rating category, named in a
 * coaching session, active (+) or inactive (−), with short updates under each. Shared like the session record; an
 * intention on an Only-me dream never reaches staff, and another coach never sees any of it.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client, allStrings, loginAsAdmin, uniqueMarker, type TestServer } from './helpers.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../../server/db.ts';
import { askData } from '../../server/insights/ask.ts';
import { callTool, scriptedModel, textTurn, toolTurn } from '../../server/insights/fakeModel.ts';
import { viewerFor } from './insights-fixture.ts';

let s: TestServer;
before(async () => { s = await startServer(); });
after(async () => { await s.close(); });

async function as(email: string) {
  const c = new Client(s.base);
  const auth = await c.login(email);
  return Object.assign(c, { dreamerId: auth.dreamerId as number, userId: auth.user.id as number });
}
const unlock = (c: Client) => c.post('/auth/privacy/unlock', { password: 'dream2026' });
const lock = (c: Client) => c.post('/auth/privacy/lock');

test('a coach names intentions under a dream and an area in a session, marks them, and writes updates; the dreamer reads the journey', async () => {
  const coach = await as('daniel@dreamcoach.demo');
  const hana = await as('hana@dreamcoach.demo');
  const id = hana.dreamerId;
  const dream = (await coach.get(`/dreamers/${id}/dreams`)).body.find((d: any) => d.isFocus);
  const sid = (await coach.post(`/dreamers/${id}/sessions`, {})).body.id;
  const marker = uniqueMarker();

  // Exactly one of a dream and an area, a few words, a session of this dreamer.
  for (const bad of [{ title: 'x' }, { title: 'x', dreamId: dream.id, category: 'energy' }, { title: '   ', dreamId: dream.id }, { title: 'x', category: 'energy', sessionId: 999999 }, { title: 'x', category: 'nope' }]) {
    const r = await coach.post(`/dreamers/${id}/intentions`, bad);
    assert.equal(r.status, 400, JSON.stringify(bad));
  }

  const onDream = await coach.post(`/dreamers/${id}/intentions`, { title: `Swim twice a week ${marker}`, dreamId: dream.id, sessionId: sid });
  assert.equal(onDream.status, 201, JSON.stringify(onDream.body));
  assert.deepEqual([onDream.body.dreamId, onDream.body.category, onDream.body.isActive, onDream.body.isPrivate, onDream.body.sessionId, onDream.body.updates.length], [dream.id, null, true, false, sid, 0]);
  const sessions = (await coach.get(`/dreamers/${id}/sessions`)).body;
  assert.equal(onDream.body.sessionNumber, sessions.find((x: any) => x.id === sid).number);
  const onArea = (await coach.post(`/dreamers/${id}/intentions`, { title: `Lights out by eleven ${marker}`, category: 'energy', sessionId: sid })).body;
  assert.deepEqual([onArea.category, onArea.dreamId], ['energy', null]);

  // An update under it (an arrow bullet in the session), then − and + again.
  const withUpdate = await coach.post(`/dreamers/${id}/intentions/${onDream.body.id}/updates`, { body: `Found a pool near work ${marker}`, sessionId: sid });
  assert.equal(withUpdate.status, 201);
  assert.equal(withUpdate.body.updates.length, 1);
  assert.equal(withUpdate.body.updates[0].sessionId, sid);
  assert.equal((await coach.post(`/dreamers/${id}/intentions/${onDream.body.id}/updates`, { body: '  ' })).status, 400);
  assert.equal((await coach.patch(`/dreamers/${id}/intentions/${onArea.id}`, { isActive: false })).body.isActive, false);

  // The session counts them, so it is no longer empty and can't be deleted.
  const sess = (await coach.get(`/dreamers/${id}/sessions/${sid}`)).body;
  assert.deepEqual([sess.intentionsAdded, sess.intentionUpdatesAdded], [2, 1]);
  assert.equal((await coach.del(`/dreamers/${id}/sessions/${sid}`)).status, 400);

  // The dreamer reads the same journey, and may toggle and add updates of their own, but not reword the coach's.
  const mine = (await hana.get('/dreamers/me/intentions')).body as any[];
  const seen = mine.find((x) => x.id === onDream.body.id);
  assert.equal(seen.updates[0].body, `Found a pool near work ${marker}`);
  assert.equal(mine.find((x) => x.id === onArea.id).isActive, false);
  assert.equal((await hana.get(`/dreamers/me/intentions?dreamId=${dream.id}`)).body.every((x: any) => x.dreamId === dream.id), true);
  assert.equal((await hana.get('/dreamers/me/intentions?category=energy')).body.every((x: any) => x.category === 'energy'), true);
  assert.equal((await hana.patch(`/dreamers/me/intentions/${onArea.id}`, { isActive: true })).body.isActive, true);
  assert.equal((await hana.patch(`/dreamers/me/intentions/${onDream.body.id}`, { title: 'Changed' })).status, 403);
  const herUpdate = (await hana.post(`/dreamers/me/intentions/${onDream.body.id}/updates`, { body: `Went on Tuesday ${marker}` })).body.updates.at(-1);
  assert.equal(herUpdate.sessionId, null);
  assert.equal((await coach.patch(`/dreamers/${id}/intention-updates/${herUpdate.id}`, { body: 'nope' })).status, 403);
  assert.equal((await coach.del(`/dreamers/${id}/intention-updates/${herUpdate.id}`)).status, 403);

  // The author fixes their own mistakes; an intention with someone else's update under it stays.
  const fixed = await coach.patch(`/dreamers/${id}/intention-updates/${withUpdate.body.updates[0].id}`, { body: `Found a pool near the office ${marker}` });
  assert.equal(fixed.body.updates[0].body, `Found a pool near the office ${marker}`);
  assert.equal((await coach.patch(`/dreamers/${id}/intentions/${onDream.body.id}`, { title: `Swim twice a week, mornings ${marker}` })).body.title, `Swim twice a week, mornings ${marker}`);
  const refused = await coach.del(`/dreamers/${id}/intentions/${onDream.body.id}`);
  assert.deepEqual([refused.status, refused.body.code], [409, 'has_updates']);
  assert.equal((await coach.del(`/dreamers/${id}/intention-updates/${withUpdate.body.updates[0].id}`)).status, 200);
  assert.equal((await hana.del(`/dreamers/me/intention-updates/${herUpdate.id}`)).status, 200);
  assert.equal((await coach.del(`/dreamers/${id}/intentions/${onDream.body.id}`)).status, 200);
  assert.equal((await hana.get('/dreamers/me/intentions')).body.some((x: any) => x.id === onDream.body.id), false);
  assert.equal((await coach.get(`/dreamers/${id}/sessions/${sid}`)).body.intentionsAdded, 1);

  // Active ones are listed before inactive ones under the same area.
  const later = (await coach.post(`/dreamers/${id}/intentions`, { title: `Walk at lunch ${marker}`, category: 'energy', sessionId: sid, isActive: false })).body;
  const energy = (await coach.get(`/dreamers/${id}/intentions?category=energy`)).body as any[];
  const firstInactive = energy.findIndex((x) => !x.isActive);
  assert.ok(firstInactive === -1 || energy.slice(firstInactive).every((x) => !x.isActive), 'active first, then inactive');
  assert.ok(energy.some((x) => x.id === later.id));
  await coach.patch(`/dreamers/${id}/sessions/${sid}`, { status: 'completed' });
});

test('another coach never sees a dreamer’s intentions; the Director does', async () => {
  const daniel = await as('daniel@dreamcoach.demo');
  const maya = await as('maya@dreamcoach.demo');
  const director = await as('director@dreamcoach.demo');
  const darnell = (await daniel.get('/coach/dashboard')).body.dreamers.find((c: any) => c.dreamer.name === 'Darnell Price').dreamer.id;
  const it = (await daniel.post(`/dreamers/${darnell}/intentions`, { title: 'Ask about the night class', category: 'contribution' })).body;
  for (const r of [
    await maya.get(`/dreamers/${darnell}/intentions`),
    await maya.post(`/dreamers/${darnell}/intentions`, { title: 'x', category: 'energy' }),
    await maya.patch(`/dreamers/${darnell}/intentions/${it.id}`, { isActive: false }),
    await maya.post(`/dreamers/${darnell}/intentions/${it.id}/updates`, { body: 'x' }),
    await maya.del(`/dreamers/${darnell}/intentions/${it.id}`),
  ]) assert.equal(r.status, 404);
  assert.ok((await director.get(`/dreamers/${darnell}/intentions`)).body.some((x: any) => x.id === it.id));
  // A coach's id in another dreamer's path is not found either.
  const hana = (await daniel.get('/coach/dashboard')).body.dreamers.find((c: any) => c.dreamer.name === 'Hana Sato').dreamer.id;
  assert.equal((await daniel.patch(`/dreamers/${hana}/intentions/${it.id}`, { isActive: false })).status, 404);
});

test('an intention the dreamer names on a dream out of focus gives that dream a row in the coach’s session grid', async () => {
  const coach = await as('daniel@dreamcoach.demo');
  const hana = await as('hana@dreamcoach.demo');
  const id = hana.dreamerId;
  const marker = uniqueMarker();
  const quiet = (await hana.post('/dreamers/me/dreams', { title: `Quiet dream ${marker}` })).body;
  assert.equal(quiet.isFocus, false);
  const gridIds = async () => (await coach.get(`/dreamers/${id}/grid`)).body.dreams.map((d: any) => d.id) as number[];
  assert.equal((await gridIds()).includes(quiet.id), false, 'no row before there is anything to show');
  const it = await hana.post('/dreamers/me/intentions', { title: `Look at train fares ${marker}`, dreamId: quiet.id });
  assert.equal(it.status, 201);
  const ids = await gridIds();
  assert.ok(ids.includes(quiet.id), 'the dream joins the grid so the coach reviews its journey in the session');
  const row = (await coach.get(`/dreamers/${id}/grid`)).body.dreams.find((d: any) => d.id === quiet.id);
  assert.equal(row.isFocus, false);
  assert.ok((await coach.get(`/dreamers/${id}/intentions`)).body.some((x: any) => x.id === it.body.id));
});

test('an intention on an Only-me dream is Only me with it: staff never see it, and sharing the dream again brings back what was shared', async () => {
  const owen = await as('owen@dreamcoach.demo');
  const maya = await as('maya@dreamcoach.demo');
  const director = await as('director@dreamcoach.demo');
  const id = owen.dreamerId;
  const marker = uniqueMarker();
  await unlock(owen);
  const secret = (await owen.post('/dreamers/me/dreams', { title: `Secret dream ${marker}`, isPrivate: true })).body;
  const hidden = await owen.post('/dreamers/me/intentions', { title: `Hidden intention ${marker}`, dreamId: secret.id });
  assert.equal(hidden.status, 201);
  assert.equal(hidden.body.isPrivate, true);
  await owen.post(`/dreamers/me/intentions/${hidden.body.id}/updates`, { body: `Hidden update ${marker}` });
  // It cannot be shared while its dream is Only me, and staff can't name the dream at all.
  assert.deepEqual((await owen.patch(`/dreamers/me/intentions/${hidden.body.id}`, { isPrivate: false })).body.code, 'dream_private');
  assert.equal((await maya.post(`/dreamers/${id}/intentions`, { title: 'x', dreamId: secret.id })).status, 400);
  for (const r of [await maya.patch(`/dreamers/${id}/intentions/${hidden.body.id}`, { isActive: false }), await maya.post(`/dreamers/${id}/intentions/${hidden.body.id}/updates`, { body: 'x' })]) assert.equal(r.status, 404);

  // A shared dream with a shared intention, then made Only me: the intention goes with it.
  const shared = (await owen.post('/dreamers/me/dreams', { title: `Shared dream ${marker}` })).body;
  const sharedIt = (await maya.post(`/dreamers/${id}/intentions`, { title: `Shared intention ${marker}`, dreamId: shared.id })).body;
  await maya.post(`/dreamers/${id}/intentions/${sharedIt.id}/updates`, { body: `Shared update ${marker}` });
  assert.equal((await owen.patch(`/dreamers/me/dreams/${shared.id}`, { isPrivate: true })).status, 200);

  for (const c of [maya, director]) {
    const payloads = [(await c.get(`/dreamers/${id}/intentions`)).body, (await c.get(`/dreamers/${id}/sessions`)).body, (await c.get(`/dreamers/${id}/grid`)).body];
    assert.equal(allStrings(payloads).some((x) => x.includes(marker)), false, 'no trace of the Only-me journey for staff');
  }
  // In hidden mode the dreamer sees what staff see.
  await lock(owen);
  assert.equal(allStrings((await owen.get('/dreamers/me/intentions')).body).some((x) => x.includes(marker)), false);
  assert.equal((await owen.patch(`/dreamers/me/intentions/${hidden.body.id}`, { isActive: false })).status, 404);
  await unlock(owen);
  const mine = (await owen.get('/dreamers/me/intentions')).body as any[];
  assert.deepEqual(mine.filter((x) => x.title.includes(marker)).map((x) => x.isPrivate), [true, true]);

  // Sharing the dream again with its earlier entries brings the shared intention back, not the one that was always Only me.
  assert.equal((await owen.patch(`/dreamers/me/dreams/${shared.id}`, { isPrivate: false, restoreShared: true })).status, 200);
  const back = (await maya.get(`/dreamers/${id}/intentions`)).body as any[];
  assert.equal(back.find((x) => x.id === sharedIt.id)?.updates[0]?.body, `Shared update ${marker}`);
  assert.equal(back.some((x) => x.id === hidden.body.id), false);
  // A dream with intentions has history, so it can't be removed.
  assert.equal((await owen.del(`/dreamers/me/dreams/${secret.id}`)).body.code, 'has_history');

  // Ask the data reads the shared journey for the Director, like session notes, and never the Only-me one (fake model only).
  const directorUser = (s.db.prepare(`SELECT id FROM users WHERE email = 'director@dreamcoach.demo'`).get() as { id: number }).id;
  const m = scriptedModel([toolTurn(callTool('person_shared_notes', { dreamer_id: id })), textTurn('Done.')]);
  await askData(s.db, viewerFor(s.db, directorUser), m, { question: 'What has Owen been working toward?' });
  const sent = JSON.stringify(m.requests.at(-1)!.messages);
  assert.ok(sent.includes(`Shared intention ${marker}`) && sent.includes(`Shared update ${marker}`), 'the shared journey is read');
  assert.equal(sent.includes(`Hidden intention ${marker}`) || sent.includes(`Hidden update ${marker}`), false, 'the Only-me journey is never sent');

  // The database guard holds whatever writes it.
  assert.throws(() => s.db.prepare('UPDATE intentions SET is_private = 0 WHERE id = ?').run(hidden.body.id), /shared row under a private dream/);
});

test('the Intentions export carries the shared journey with its updates, and nothing Only me', async () => {
  const owen = await as('owen@dreamcoach.demo');
  const maya = await as('maya@dreamcoach.demo');
  const id = owen.dreamerId;
  const marker = uniqueMarker();
  await unlock(owen);
  const shared = (await owen.post('/dreamers/me/dreams', { title: `Export dream ${marker}` })).body;
  const secret = (await owen.post('/dreamers/me/dreams', { title: `Export secret ${marker}`, isPrivate: true })).body;
  const it = (await maya.post(`/dreamers/${id}/intentions`, { title: `Export intention ${marker}`, dreamId: shared.id })).body;
  await maya.post(`/dreamers/${id}/intentions/${it.id}/updates`, { body: `Export update ${marker}` });
  await maya.patch(`/dreamers/${id}/intentions/${it.id}`, { isActive: false });
  await owen.post('/dreamers/me/intentions', { title: `Export hidden ${marker}`, dreamId: secret.id });

  const admin = await loginAsAdmin(s.base, 'director@dreamcoach.demo');
  assert.ok((await admin.get('/admin/data/exports')).body.some((d: any) => d.key === 'intentions'));
  const r = await fetch(`${s.base}/api/admin/data/exports/intentions.csv`, { headers: { cookie: admin.cookie } });
  assert.equal(r.status, 200);
  const text = await r.text();
  const line = text.split('\r\n').find((l) => l.includes(`Export intention ${marker}`));
  assert.ok(line, 'the shared intention is exported');
  assert.ok(line!.includes(`Export dream ${marker}`) && line!.includes(',no,') && line!.includes(`→ Export update ${marker}`), line);
  assert.equal(text.includes(`Export hidden ${marker}`) || text.includes(`Export secret ${marker}`), false, 'nothing Only me');
});

test('an older database gains the intention tables at startup and keeps its session notes', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dc-intentions-')), 'old.db');
  const db = openDatabase(file);
  // As a database from before intentions: no tables, no triggers, a session with notes.
  db.exec('DROP TRIGGER trg_dream_private_guard_intentions; DROP TABLE intention_updates; DROP TABLE intentions;');
  db.exec(`INSERT INTO users (id, email, name, role, password_hash, created_at) VALUES (1, 'c@x.test', 'C', 'coach', 'x', '2026-01-01');
    INSERT INTO programs (id, name, slot_labels, slot_guidance, starts_on, ends_on) VALUES (1, 'P', '[]', '[]', '2026-01-01', '2026-10-31');
    INSERT INTO users (id, email, name, role, password_hash, created_at) VALUES (2, 'd@x.test', 'D', 'dreamer', 'x', '2026-01-01');
    INSERT INTO dreamers (id, user_id, coach_user_id, program_id, joined_on) VALUES (1, 2, 1, 1, '2026-01-01');
    INSERT INTO coaching_sessions (id, dreamer_id, coach_user_id, status, occurred_at, notes, focus, created_at, updated_at) VALUES (1, 1, 1, 'completed', '2026-02-01T10:00:00Z', 'Old notes', '', '2026-02-01', '2026-02-01');`);
  db.close();
  const again = openDatabase(file);
  assert.equal((again.prepare('SELECT notes FROM coaching_sessions WHERE id = 1').get() as { notes: string }).notes, 'Old notes');
  const tables = (again.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'intention%' ORDER BY name`).all() as { name: string }[]).map((t) => t.name);
  assert.deepEqual(tables, ['intention_updates', 'intentions']);
  const triggers = (again.prepare(`SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE '%intention%' ORDER BY name`).all() as { name: string }[]).map((t) => t.name);
  assert.deepEqual(triggers, ['trg_dream_private_guard_intentions', 'trg_intention_private_dream_ins', 'trg_intention_private_dream_upd']);
  again.close();
});

test('the demo has a journey: active and inactive intentions with updates from past sessions, and none staff should not see', async () => {
  const maya = await as('maya@dreamcoach.demo');
  const dash = (await maya.get('/coach/dashboard')).body.dreamers;
  let active = 0; let inactive = 0; let updates = 0; let fromSessions = 0;
  for (const d of dash) {
    const list = (await maya.get(`/dreamers/${d.dreamer.id}/intentions`)).body as any[];
    assert.equal(list.every((x) => x.isPrivate === false), true);
    active += list.filter((x) => x.isActive).length;
    inactive += list.filter((x) => !x.isActive).length;
    updates += list.reduce((n, x) => n + x.updates.length, 0);
    fromSessions += list.filter((x) => x.sessionNumber != null).length;
  }
  assert.ok(active >= 5 && inactive >= 3 && updates >= 10 && fromSessions >= 5, JSON.stringify({ active, inactive, updates, fromSessions }));
  // No intention sits under an Only-me dream as shared.
  assert.equal((s.db.prepare('SELECT COUNT(*) AS n FROM intentions i JOIN dreams d ON d.id = i.dream_id WHERE d.is_private = 1 AND i.is_private = 0').get() as { n: number }).n, 0);
});
