/**
 * Intention items (owner decisions #177, #179): actions and intentions are one thing, kept in `actions`, under a dream,
 * an area (the four CARE areas, Commitment or Satisfaction), both or neither: active (+), inactive (−, status 'archived')
 * or done ('completed'), with short updates (the journey). Shared like the session record; an item on an Only-me dream
 * never reaches staff, and another coach never sees any of it.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { startServer, Client, allStrings, loginAsAdmin, uniqueMarker, type TestServer } from './helpers.ts';
import { openDatabase } from '../../server/db.ts';
import { coachSummary } from '../../server/metrics.ts';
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

test('a coach names intention items under a dream and an area in a session, marks them, and writes updates; the dreamer reads the journey', async () => {
  const coach = await as('daniel@dreamcoach.demo');
  const hana = await as('hana@dreamcoach.demo');
  const id = hana.dreamerId;
  const dream = (await coach.get(`/dreamers/${id}/dreams`)).body.find((d: any) => d.isFocus);
  const sid = (await coach.post(`/dreamers/${id}/sessions`, {})).body.id;
  const marker = uniqueMarker();

  // A few words (at most 300), a known area, a session of this dreamer.
  for (const bad of [{ title: '   ', dreamId: dream.id }, { title: 'x', category: 'energy', sessionId: 999999 }, { title: 'x', category: 'nope' }, { title: 'x'.repeat(301) }, { title: 'x', status: 'someday' }]) {
    const r = await coach.post(`/dreamers/${id}/actions`, bad);
    assert.equal(r.status, 400, JSON.stringify(bad));
    assert.equal(allStrings(r.body).some((t) => /\baction/i.test(t)), false, 'no error says "action"');
  }

  const onDream = await coach.post(`/dreamers/${id}/actions`, { title: `Swim twice a week ${marker}`, dreamId: dream.id, sessionId: sid });
  assert.equal(onDream.status, 201, JSON.stringify(onDream.body));
  assert.deepEqual([onDream.body.dreamId, onDream.body.category, onDream.body.status, onDream.body.isPrivate, onDream.body.sessionId, onDream.body.updates.length], [dream.id, null, 'active', false, sid, 0]);
  const sessions = (await coach.get(`/dreamers/${id}/sessions`)).body;
  assert.equal(onDream.body.sessionNumber, sessions.find((x: any) => x.id === sid).number);
  // Commitment and Satisfaction are areas too (the grid's rows), and an item may sit under neither a dream nor an area.
  const onArea = (await coach.post(`/dreamers/${id}/actions`, { title: `Lights out by eleven ${marker}`, category: 'energy', sessionId: sid })).body;
  const onCommitment = (await coach.post(`/dreamers/${id}/actions`, { title: `Name one thing that kept me going ${marker}`, category: 'commitment', sessionId: sid })).body;
  assert.deepEqual([onArea.category, onArea.dreamId, onCommitment.category], ['energy', null, 'commitment']);
  const loose = (await coach.post(`/dreamers/${id}/actions`, { title: `Call the library ${marker}` })).body;
  assert.deepEqual([loose.dreamId, loose.category, loose.sessionId], [null, null, null]);
  assert.ok(onCommitment.sortOrder > onArea.sortOrder, 'named in order');
  // Named as inactive from the start (an idea talked about and set down).
  const idea = (await coach.post(`/dreamers/${id}/actions`, { title: `Walk at lunch ${marker}`, category: 'energy', sessionId: sid, status: 'archived' })).body;
  assert.equal(idea.status, 'archived');
  assert.ok(idea.archivedAt);

  // Updates under it (the "→" segments, oldest first), then −, done and + again.
  const withUpdate = await coach.post(`/dreamers/${id}/actions/${onDream.body.id}/updates`, { body: `Found a pool near work ${marker}`, sessionId: sid });
  assert.equal(withUpdate.status, 201);
  assert.equal(withUpdate.body.updates.length, 1);
  assert.deepEqual([withUpdate.body.updates[0].sessionId, withUpdate.body.updates[0].actionId, withUpdate.body.updates[0].sessionNumber], [sid, onDream.body.id, onDream.body.sessionNumber]);
  const second = await coach.post(`/dreamers/${id}/actions/${onDream.body.id}/updates`, { body: `Booked Tuesdays ${marker}`, sessionId: sid });
  assert.deepEqual(second.body.updates.map((u: any) => u.body), [`Found a pool near work ${marker}`, `Booked Tuesdays ${marker}`], 'the most recent last');
  assert.equal((await coach.post(`/dreamers/${id}/actions/${onDream.body.id}/updates`, { body: '  ' })).status, 400);
  assert.equal((await coach.post(`/dreamers/${id}/actions/${onDream.body.id}/updates`, { body: 'x'.repeat(2001) })).status, 400);
  assert.equal((await coach.patch(`/dreamers/${id}/actions/${onArea.id}`, { status: 'archived' })).body.status, 'archived');
  const done = (await coach.patch(`/dreamers/${id}/actions/${onArea.id}`, { status: 'completed' })).body;
  assert.ok(done.completedAt && !done.archivedAt);
  assert.equal((await coach.patch(`/dreamers/${id}/actions/${onArea.id}`, { status: 'active' })).body.completedAt, null);

  // The session counts them, so it is no longer empty and can't be deleted.
  const sess = (await coach.get(`/dreamers/${id}/sessions/${sid}`)).body;
  assert.deepEqual([sess.actionsCreated, sess.updatesAdded], [4, 2]);
  assert.equal('intentionsAdded' in sess, false);
  assert.equal((await coach.del(`/dreamers/${id}/sessions/${sid}`)).status, 400);

  // The dreamer reads the same journey, marks items, adds updates of their own and may reword the coach's (#185).
  const mine = (await hana.get('/dreamers/me/actions')).body as any[];
  assert.equal(mine.find((x) => x.id === onDream.body.id).updates[0].body, `Found a pool near work ${marker}`);
  assert.equal((await hana.get(`/dreamers/me/actions?dreamId=${dream.id}`)).body.every((x: any) => x.dreamId === dream.id), true);
  assert.equal((await hana.get('/dreamers/me/actions?category=energy')).body.every((x: any) => x.category === 'energy'), true);
  assert.equal((await hana.patch(`/dreamers/me/actions/${idea.id}`, { status: 'active' })).body.status, 'active');
  const reworded = await hana.patch(`/dreamers/me/actions/${onDream.body.id}`, { title: `Swim twice a week ${marker} (her words)`, details: 'Changed' });
  assert.deepEqual([reworded.status, reworded.body.title, reworded.body.details], [200, `Swim twice a week ${marker} (her words)`, 'Changed'], 'anyone who sees an item may change its words (#185)');
  assert.equal(reworded.body.createdBy.id, onDream.body.createdBy.id, 'it is still the coach’s item');
  assert.equal((await hana.patch(`/dreamers/me/actions/${onDream.body.id}`, { timeline: { kind: 'date', date: '2027-01-05', time: null } })).status, 200, 'a timeline is part of the conversation');
  const herUpdate = (await hana.post(`/dreamers/me/actions/${onDream.body.id}/updates`, { body: `Went on Tuesday ${marker}` })).body.updates.at(-1);
  assert.equal(herUpdate.sessionId, null);
  const coachFix = await coach.patch(`/dreamers/${id}/action-updates/${herUpdate.id}`, { body: `Went on Tuesday morning ${marker}` });
  assert.equal(coachFix.status, 200, 'the coach may change the words of her update (#185)');
  assert.equal(coachFix.body.updates.find((u: any) => u.id === herUpdate.id).createdBy.id, herUpdate.createdBy.id, 'it is still her update');
  assert.equal((await coach.del(`/dreamers/${id}/action-updates/${herUpdate.id}`)).status, 403, 'removing stays with its author');
  // The dreamer can't remove an item the coach named (it is marked inactive instead).
  assert.equal((await hana.del(`/dreamers/me/actions/${loose.id}`)).status, 403);

  // The author fixes their own mistakes; an item with someone else's update under it stays.
  const fixed = await coach.patch(`/dreamers/${id}/action-updates/${withUpdate.body.updates[0].id}`, { body: `Found a pool near the office ${marker}` });
  assert.equal(fixed.body.updates[0].body, `Found a pool near the office ${marker}`);
  assert.equal((await coach.patch(`/dreamers/${id}/actions/${onDream.body.id}`, { title: `Swim twice a week, mornings ${marker}` })).body.title, `Swim twice a week, mornings ${marker}`);
  const refused = await coach.del(`/dreamers/${id}/actions/${onDream.body.id}`);
  assert.deepEqual([refused.status, refused.body.code], [409, 'has_updates']);
  assert.match(refused.body.error, /intention item/);
  assert.equal((await hana.del(`/dreamers/me/action-updates/${herUpdate.id}`)).status, 200);
  assert.equal((await coach.del(`/dreamers/${id}/actions/${onDream.body.id}`)).status, 200, 'the coach removes their own item once only their words are under it');
  assert.equal((await coach.del(`/dreamers/${id}/actions/${loose.id}`)).status, 200);
  assert.equal((await hana.get('/dreamers/me/actions')).body.some((x: any) => x.id === onDream.body.id), false);
  assert.equal((s.db.prepare('SELECT COUNT(*) AS n FROM action_updates WHERE body LIKE ?').get(`%${marker}%`) as { n: number }).n, 0, 'its updates went with it');
  const after = (await coach.get(`/dreamers/${id}/sessions/${sid}`)).body;
  assert.deepEqual([after.actionsCreated, after.updatesAdded], [3, 0]);

  // Active ones are listed first, then done ones, then inactive ones.
  await coach.patch(`/dreamers/${id}/actions/${onCommitment.id}`, { status: 'archived' });
  const order = (await coach.get(`/dreamers/${id}/actions`)).body.map((x: any) => x.status) as string[];
  const rank = { active: 0, completed: 1, archived: 2 } as Record<string, number>;
  assert.deepEqual(order, [...order].sort((a, b) => rank[a]! - rank[b]!));
  await coach.patch(`/dreamers/${id}/sessions/${sid}`, { status: 'completed' });
});

test('another coach never sees a dreamer’s intention items; the Director does', async () => {
  const daniel = await as('daniel@dreamcoach.demo');
  const maya = await as('maya@dreamcoach.demo');
  const director = await as('director@dreamcoach.demo');
  const darnell = (await daniel.get('/coach/dashboard')).body.dreamers.find((c: any) => c.dreamer.name === 'Darnell Price').dreamer.id;
  const it = (await daniel.post(`/dreamers/${darnell}/actions`, { title: 'Ask about the night class', category: 'contribution' })).body;
  const up = (await daniel.post(`/dreamers/${darnell}/actions/${it.id}/updates`, { body: 'Asked; waiting to hear.' })).body.updates[0];
  for (const r of [
    await maya.get(`/dreamers/${darnell}/actions`),
    await maya.post(`/dreamers/${darnell}/actions`, { title: 'x', category: 'energy' }),
    await maya.patch(`/dreamers/${darnell}/actions/${it.id}`, { status: 'archived' }),
    await maya.post(`/dreamers/${darnell}/actions/${it.id}/updates`, { body: 'x' }),
    await maya.patch(`/dreamers/${darnell}/action-updates/${up.id}`, { body: 'x' }),
    await maya.del(`/dreamers/${darnell}/action-updates/${up.id}`),
    await maya.del(`/dreamers/${darnell}/actions/${it.id}`),
  ]) assert.equal(r.status, 404);
  assert.ok((await director.get(`/dreamers/${darnell}/actions`)).body.some((x: any) => x.id === it.id && x.updates.length === 1));
  // A coach's id in another dreamer's path is not found either.
  const hana = (await daniel.get('/coach/dashboard')).body.dreamers.find((c: any) => c.dreamer.name === 'Hana Sato').dreamer.id;
  assert.equal((await daniel.patch(`/dreamers/${hana}/actions/${it.id}`, { status: 'archived' })).status, 404);
  assert.equal((await daniel.post(`/dreamers/${hana}/actions/${it.id}/updates`, { body: 'x' })).status, 404);
  // The separate intentions API is gone: one API for intention items.
  assert.equal((await daniel.get(`/dreamers/${darnell}/intentions`)).status, 404);
});

test('an intention item the dreamer names on a dream out of focus gives that dream a row in the coach’s session grid', async () => {
  const coach = await as('daniel@dreamcoach.demo');
  const hana = await as('hana@dreamcoach.demo');
  const id = hana.dreamerId;
  const marker = uniqueMarker();
  const quiet = (await hana.post('/dreamers/me/dreams', { title: `Quiet dream ${marker}` })).body;
  assert.equal(quiet.isFocus, false);
  const gridIds = async () => (await coach.get(`/dreamers/${id}/grid`)).body.dreams.map((d: any) => d.id) as number[];
  assert.equal((await gridIds()).includes(quiet.id), false, 'no row before there is anything to show');
  const it = await hana.post('/dreamers/me/actions', { title: `Look at train fares ${marker}`, dreamId: quiet.id });
  assert.equal(it.status, 201);
  assert.ok((await gridIds()).includes(quiet.id), 'the dream joins the grid so the coach reviews its journey in the session');
  const row = (await coach.get(`/dreamers/${id}/grid`)).body.dreams.find((d: any) => d.id === quiet.id);
  assert.equal(row.isFocus, false);
  assert.ok((await coach.get(`/dreamers/${id}/actions`)).body.some((x: any) => x.id === it.body.id));
});

test('an intention item on an Only-me dream is Only me with it: staff never see it or its updates, and sharing the dream again brings back what was shared', async () => {
  const owen = await as('owen@dreamcoach.demo');
  const maya = await as('maya@dreamcoach.demo');
  const director = await as('director@dreamcoach.demo');
  const id = owen.dreamerId;
  const marker = uniqueMarker();
  await unlock(owen);
  const secret = (await owen.post('/dreamers/me/dreams', { title: `Secret dream ${marker}`, isPrivate: true })).body;
  const hidden = await owen.post('/dreamers/me/actions', { title: `Hidden item ${marker}`, dreamId: secret.id });
  assert.equal(hidden.status, 201);
  assert.equal(hidden.body.isPrivate, true);
  await owen.post(`/dreamers/me/actions/${hidden.body.id}/updates`, { body: `Hidden update ${marker}` });
  // It cannot be shared while its dream is Only me, and staff can't name the dream at all.
  assert.deepEqual((await owen.patch(`/dreamers/me/actions/${hidden.body.id}`, { isPrivate: false })).body.code, 'dream_private');
  assert.equal((await maya.post(`/dreamers/${id}/actions`, { title: 'x', dreamId: secret.id })).status, 400);
  for (const r of [await maya.patch(`/dreamers/${id}/actions/${hidden.body.id}`, { status: 'archived' }), await maya.post(`/dreamers/${id}/actions/${hidden.body.id}/updates`, { body: 'x' })]) assert.equal(r.status, 404);

  // A shared dream with a shared item, then made Only me: the item goes with it.
  const shared = (await owen.post('/dreamers/me/dreams', { title: `Shared dream ${marker}` })).body;
  const sharedIt = (await maya.post(`/dreamers/${id}/actions`, { title: `Shared item ${marker}`, dreamId: shared.id })).body;
  await maya.post(`/dreamers/${id}/actions/${sharedIt.id}/updates`, { body: `Shared update ${marker}` });
  assert.equal((await owen.patch(`/dreamers/me/dreams/${shared.id}`, { isPrivate: true })).status, 200);

  for (const c of [maya, director]) {
    const payloads = [(await c.get(`/dreamers/${id}/actions`)).body, (await c.get(`/dreamers/${id}/sessions`)).body, (await c.get(`/dreamers/${id}/grid`)).body, (await c.get(`/dreamers/${id}/timeline`)).body];
    assert.equal(allStrings(payloads).some((x) => x.includes(marker)), false, 'no trace of the Only-me journey for staff');
  }
  // In hidden mode the dreamer sees what staff see.
  await lock(owen);
  assert.equal(allStrings((await owen.get('/dreamers/me/actions')).body).some((x) => x.includes(marker)), false);
  assert.equal((await owen.patch(`/dreamers/me/actions/${hidden.body.id}`, { status: 'archived' })).status, 404);
  await unlock(owen);
  const mine = (await owen.get('/dreamers/me/actions')).body as any[];
  assert.deepEqual(mine.filter((x) => x.title.includes(marker)).map((x) => x.isPrivate), [true, true]);

  // Sharing the dream again with its earlier entries brings the shared item back, not the one that was always Only me.
  assert.equal((await owen.patch(`/dreamers/me/dreams/${shared.id}`, { isPrivate: false, restoreShared: true })).status, 200);
  const back = (await maya.get(`/dreamers/${id}/actions`)).body as any[];
  assert.equal(back.find((x) => x.id === sharedIt.id)?.updates[0]?.body, `Shared update ${marker}`);
  assert.equal(back.some((x) => x.id === hidden.body.id), false);
  // A dream with intention items has history, so it can't be removed.
  assert.equal((await owen.del(`/dreamers/me/dreams/${secret.id}`)).body.code, 'has_history');

  // Ask the data reads the shared journey for the Director and never the Only-me one (fake model only).
  const directorUser = (s.db.prepare(`SELECT id FROM users WHERE email = 'director@dreamcoach.demo'`).get() as { id: number }).id;
  const m = scriptedModel([toolTurn(callTool('person_shared_notes', { dreamer_id: id })), textTurn('Done.')]);
  await askData(s.db, viewerFor(s.db, directorUser), m, { question: 'What has Owen been working toward?' });
  const sent = JSON.stringify(m.requests.at(-1)!.messages);
  assert.ok(sent.includes(`Shared item ${marker}`) && sent.includes(`Shared update ${marker}`), 'the shared journey is read');
  assert.equal(sent.includes(`Hidden item ${marker}`) || sent.includes(`Hidden update ${marker}`), false, 'the Only-me journey is never sent');

  // The database guard holds whatever writes it.
  assert.throws(() => s.db.prepare('UPDATE actions SET is_private = 0 WHERE id = ?').run(hidden.body.id), /shared row under a private dream/);
});

test('the Intention items export carries the shared journey with its updates and plain status words, and nothing Only me', async () => {
  const owen = await as('owen@dreamcoach.demo');
  const maya = await as('maya@dreamcoach.demo');
  const id = owen.dreamerId;
  const marker = uniqueMarker();
  await unlock(owen);
  const shared = (await owen.post('/dreamers/me/dreams', { title: `Export dream ${marker}` })).body;
  const secret = (await owen.post('/dreamers/me/dreams', { title: `Export secret ${marker}`, isPrivate: true })).body;
  const it = (await maya.post(`/dreamers/${id}/actions`, { title: `Export item ${marker}`, dreamId: shared.id })).body;
  await maya.post(`/dreamers/${id}/actions/${it.id}/updates`, { body: `Export update ${marker}` });
  await maya.patch(`/dreamers/${id}/actions/${it.id}`, { status: 'archived' });
  await owen.post('/dreamers/me/actions', { title: `Export hidden ${marker}`, dreamId: secret.id });

  const admin = await loginAsAdmin(s.base, 'director@dreamcoach.demo');
  const list = (await admin.get('/admin/data/exports')).body as any[];
  const ds = list.find((d) => d.key === 'intention-items');
  assert.ok(ds, 'one export for intention items');
  assert.equal(list.some((d) => d.key === 'actions' || d.key === 'intentions'), false);
  assert.equal(allStrings(ds).some((t) => /\baction/i.test(t)), false, 'no header or label says "action"');
  const r = await fetch(`${s.base}/api/admin/data/exports/intention-items.csv`, { headers: { cookie: admin.cookie } });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-disposition') ?? '', /dream-coach-intention-items-/);
  const text = await r.text();
  const line = text.split('\r\n').find((l) => l.includes(`Export item ${marker}`));
  assert.ok(line, 'the shared item is exported');
  assert.ok(line!.includes(`Export dream ${marker}`) && line!.includes(',inactive,') && line!.includes(`→ Export update ${marker}`), line);
  assert.equal(text.includes(`Export hidden ${marker}`) || text.includes(`Export secret ${marker}`), false, 'nothing Only me');

  // The import takes the words on screen for status, and an area that is Commitment or Satisfaction.
  const imports = (await admin.get('/admin/data/imports')).body as any[];
  const imp = imports.find((d) => d.key === 'intention-items');
  assert.ok(imp && !imports.some((d) => d.key === 'actions'));
  assert.equal(allStrings(imp).some((t) => /\baction/i.test(t)), false);
  const email = 'owen@dreamcoach.demo';
  const res = (await admin.post('/admin/data/imports/intention-items', { dryRun: false, rows: [
    { email, title: `Imported done ${marker}`, status: 'done', category: 'satisfaction' },
    { email, title: `Imported inactive ${marker}`, status: 'inactive' },
    { email, title: `Imported odd ${marker}`, status: 'someday' },
  ] })).body;
  assert.equal(res.ok, 2, JSON.stringify(res));
  const mine = (await owen.get('/dreamers/me/actions')).body as any[];
  assert.deepEqual([mine.find((x) => x.title === `Imported done ${marker}`)?.status, mine.find((x) => x.title === `Imported done ${marker}`)?.category, mine.find((x) => x.title === `Imported inactive ${marker}`)?.status], ['completed', 'satisfaction', 'archived']);
});

test('a database from before: intentions and their updates become intention items with the same words, people, sessions, privacy and times; the old tables go, after a backup', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-intention-items-'));
  const file = path.join(dir, 'old.db');
  // Build a database as #177/#178 left it: actions without Commitment/Satisfaction or sort_order, and the two intention tables.
  const fresh = openDatabase(file);
  fresh.close();
  const old = new Database(file);
  old.pragma('foreign_keys = OFF');
  old.exec(`
    DROP TRIGGER IF EXISTS trg_action_private_dream_ins; DROP TRIGGER IF EXISTS trg_action_private_dream_upd; DROP TRIGGER IF EXISTS trg_dream_private_guard;
    DROP TABLE action_updates;
    ALTER TABLE actions RENAME TO actions_x;
    CREATE TABLE actions (id INTEGER PRIMARY KEY, dreamer_id INTEGER NOT NULL REFERENCES dreamers(id), title TEXT NOT NULL, details TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','completed','archived')), dream_id INTEGER REFERENCES dreams(id),
      category TEXT CHECK (category IS NULL OR category IN ('contribution','alignment','relationships','energy')),
      is_private INTEGER NOT NULL DEFAULT 0 CHECK (is_private IN (0,1)), created_by INTEGER NOT NULL REFERENCES users(id),
      session_id INTEGER REFERENCES coaching_sessions(id) ON DELETE SET NULL, created_at TEXT NOT NULL, completed_at TEXT, archived_at TEXT, updated_at TEXT NOT NULL,
      hidden_with_dream INTEGER NOT NULL DEFAULT 0, timeline_kind TEXT CHECK (timeline_kind IS NULL OR timeline_kind IN ('today','weekend','date')), timeline_date TEXT, timeline_time TEXT);
    DROP TABLE actions_x;
    CREATE TABLE intentions (id INTEGER PRIMARY KEY, dreamer_id INTEGER NOT NULL REFERENCES dreamers(id), dream_id INTEGER REFERENCES dreams(id),
      category TEXT CHECK (category IS NULL OR category IN ('contribution','alignment','relationships','energy','commitment','satisfaction')), title TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)), is_private INTEGER NOT NULL DEFAULT 0 CHECK (is_private IN (0,1)), hidden_with_dream INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0, created_by INTEGER NOT NULL REFERENCES users(id), session_id INTEGER REFERENCES coaching_sessions(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, CHECK ((dream_id IS NULL) <> (category IS NULL)));
    CREATE TABLE intention_updates (id INTEGER PRIMARY KEY, intention_id INTEGER NOT NULL REFERENCES intentions(id) ON DELETE CASCADE, body TEXT NOT NULL,
      created_by INTEGER NOT NULL REFERENCES users(id), session_id INTEGER REFERENCES coaching_sessions(id) ON DELETE SET NULL, occurred_at TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TRIGGER trg_dream_private_guard_intentions BEFORE UPDATE OF is_private ON dreams
      WHEN NEW.is_private = 1 AND EXISTS (SELECT 1 FROM intentions i WHERE i.dream_id = NEW.id AND i.is_private = 0)
      BEGIN SELECT RAISE(ABORT, 'shared row under a private dream'); END;
    INSERT INTO users (id, email, name, role, password_hash, created_at) VALUES (1, 'c@x.test', 'C', 'coach', 'x', '2026-01-01');
    INSERT INTO programs (id, name, slot_labels, slot_guidance, starts_on, ends_on) VALUES (1, 'P', '[]', '[]', '2026-01-01', '2026-10-31');
    INSERT INTO users (id, email, name, role, password_hash, created_at) VALUES (2, 'd@x.test', 'D', 'dreamer', 'x', '2026-01-01');
    INSERT INTO dreamers (id, user_id, coach_user_id, program_id, joined_on) VALUES (1, 2, 1, 1, '2026-01-01');
    INSERT INTO dreams (id, dreamer_id, title, is_private, created_at, updated_at) VALUES (10, 1, 'Shared dream', 0, '2026-01-02', '2026-01-02'), (11, 1, 'Secret dream', 1, '2026-01-02', '2026-01-02');
    INSERT INTO coaching_sessions (id, dreamer_id, coach_user_id, status, occurred_at, notes, focus, created_at, updated_at) VALUES (5, 1, 1, 'completed', '2026-02-01T10:00:00Z', 'Old notes', 'Old focus', '2026-02-01', '2026-02-01');
    INSERT INTO actions (id, dreamer_id, title, status, dream_id, category, created_by, session_id, created_at, completed_at, updated_at, timeline_kind, timeline_date)
      VALUES (100, 1, 'Old action', 'completed', 10, 'energy', 1, 5, '2026-02-01T10:30:00Z', '2026-02-10T09:00:00Z', '2026-02-10T09:00:00Z', 'date', '2026-02-09');
    INSERT INTO intentions (id, dreamer_id, dream_id, category, title, is_active, is_private, hidden_with_dream, sort_order, created_by, session_id, created_at, updated_at) VALUES
      (100, 1, NULL, 'commitment', 'Clashing id, active', 1, 0, 0, 1, 1, 5, '2026-02-01T10:40:00Z', '2026-02-03T10:00:00Z'),
      (200, 1, 10, NULL, 'Talked about, set down', 0, 0, 0, 2, 2, NULL, '2026-02-04T19:00:00Z', '2026-02-05T19:00:00Z'),
      (300, 1, 11, NULL, 'Under the secret dream', 1, 1, 1, 3, 2, NULL, '2026-02-06T19:00:00Z', '2026-02-06T19:00:00Z');
    INSERT INTO intention_updates (id, intention_id, body, created_by, session_id, occurred_at, created_at, updated_at) VALUES
      (900, 100, 'First update', 1, 5, '2026-02-01T10:45:00Z', '2026-02-01T10:45:00Z', '2026-02-01T10:45:00Z'),
      (901, 100, 'Second update', 2, NULL, '2026-02-03T10:00:00Z', '2026-02-03T10:00:00Z', '2026-02-03T10:00:00Z'),
      (902, 300, 'Secret update', 2, NULL, '2026-02-06T19:00:00Z', '2026-02-06T19:00:00Z', '2026-02-06T19:00:00Z');
  `);
  old.close();

  const db = openDatabase(file);
  try {
    // The tables and their triggers are gone; a backup was written first.
    const left = (db.prepare(`SELECT name FROM sqlite_master WHERE name LIKE '%intention%'`).all() as { name: string }[]).map((t) => t.name);
    assert.deepEqual(left, []);
    assert.ok(fs.readdirSync(dir).some((f) => f.startsWith('old.db.before-intention-items-') && f.endsWith('.bak')), 'a backup copy first');
    // The old action is unchanged.
    const action = db.prepare('SELECT * FROM actions WHERE id = 100').get() as Record<string, unknown>;
    assert.deepEqual([action.title, action.status, action.category, action.session_id, action.timeline_date, action.completed_at], ['Old action', 'completed', 'energy', 5, '2026-02-09', '2026-02-10T09:00:00Z']);
    // One order for the dreamer's items, by when each was named (the old action first), and only former intentions
    // carry the flag that keeps them out of follow-through.
    assert.deepEqual([action.sort_order, action.from_intention], [1, 0]);
    // Each intention is an intention item: same words, who, session, order, privacy, times; active -> active, inactive -> archived.
    const rows = db.prepare('SELECT * FROM actions WHERE id <> 100 ORDER BY sort_order').all() as Record<string, any>[];
    assert.equal(rows.length, 3);
    const [clash, setDown, secret] = rows;
    assert.notEqual(clash!.id, 100, 'an id an action already held is given a new one');
    assert.deepEqual([clash!.title, clash!.status, clash!.category, clash!.dream_id, clash!.session_id, clash!.created_by, clash!.created_at, clash!.updated_at, clash!.sort_order], ['Clashing id, active', 'active', 'commitment', null, 5, 1, '2026-02-01T10:40:00Z', '2026-02-03T10:00:00Z', 2]);
    assert.deepEqual(rows.map((r) => [r.sort_order, r.from_intention]), [[2, 1], [3, 1], [4, 1]]);
    assert.deepEqual([setDown!.id, setDown!.status, setDown!.archived_at, setDown!.dream_id, setDown!.created_by], [200, 'archived', '2026-02-05T19:00:00Z', 10, 2]);
    assert.deepEqual([secret!.id, secret!.is_private, secret!.hidden_with_dream, secret!.dream_id], [300, 1, 1, 11]);
    // Updates keep their ids, words, writers, sessions and times, under the item they belonged to.
    const ups = db.prepare('SELECT id, action_id, body, created_by, session_id, occurred_at FROM action_updates ORDER BY id').all() as Record<string, any>[];
    assert.deepEqual(ups.map((u) => [u.id, u.action_id, u.body, u.created_by, u.session_id]), [[900, clash!.id, 'First update', 1, 5], [901, clash!.id, 'Second update', 2, null], [902, 300, 'Secret update', 2, null]]);
    // The new rules hold: Commitment and Satisfaction are areas, and the Only-me guard covers the items.
    db.prepare(`INSERT INTO actions (id, dreamer_id, title, category, created_by, created_at, updated_at) VALUES (400, 1, 'x', 'satisfaction', 1, 't', 't')`).run();
    assert.throws(() => db.prepare('UPDATE actions SET is_private = 0 WHERE id = 300').run(), /shared row under a private dream/);
    assert.equal((db.prepare('SELECT notes FROM coaching_sessions WHERE id = 5').get() as { notes: string }).notes, 'Old notes');
    // Follow-through is what it was before the step: the old action (done), not the two shared former intentions,
    // which could never be marked done when they were named (#182). They are still active / inactive items.
    db.prepare(`UPDATE users SET views = '["coach"]' WHERE id = 1`).run();
    const summary = coachSummary(db, viewerFor(db, 1), 1);
    assert.deepEqual(summary?.followThrough, { rate: 100, n: 1 });
  } finally {
    db.close();
  }
  // Opening it again changes nothing.
  const again = openDatabase(file);
  assert.equal((again.prepare('SELECT COUNT(*) AS n FROM actions').get() as { n: number }).n, 5);
  assert.equal(fs.readdirSync(dir).filter((f) => f.endsWith('.bak')).length, 1, 'no second backup');
  again.close();
});

test('the demo has one set of intention items: active, done and inactive, with updates from past sessions and in between, several with timelines, and none staff should not see', async () => {
  const maya = await as('maya@dreamcoach.demo');
  const dash = (await maya.get('/coach/dashboard')).body.dreamers;
  const n = { active: 0, done: 0, inactive: 0, updates: 0, fromSessions: 0, byDreamer: 0, timelines: 0, areas: 0, withUpdatesActive: 0, withUpdatesInactive: 0 };
  for (const d of dash) {
    const list = (await maya.get(`/dreamers/${d.dreamer.id}/actions`)).body as any[];
    assert.equal(list.every((x) => x.isPrivate === false), true);
    n.active += list.filter((x) => x.status === 'active').length;
    n.done += list.filter((x) => x.status === 'completed').length;
    n.inactive += list.filter((x) => x.status === 'archived').length;
    n.updates += list.reduce((k, x) => k + x.updates.length, 0);
    n.fromSessions += list.filter((x) => x.updates.some((u: any) => u.sessionNumber != null)).length;
    n.byDreamer += list.filter((x) => x.updates.some((u: any) => u.createdBy.id === d.dreamer.userId || u.createdBy.role === 'dreamer')).length;
    n.timelines += list.filter((x) => x.timeline).length;
    n.areas += list.filter((x) => x.category === 'commitment' || x.category === 'satisfaction').length;
    n.withUpdatesActive += list.filter((x) => x.updates.length && x.status === 'active').length;
    n.withUpdatesInactive += list.filter((x) => x.updates.length && x.status === 'archived').length;
  }
  assert.ok(n.active >= 10 && n.done >= 10 && n.inactive >= 5 && n.updates >= 20 && n.fromSessions >= 10 && n.byDreamer >= 3 && n.timelines >= 10 && n.withUpdatesActive >= 3 && n.withUpdatesInactive >= 3, JSON.stringify(n));
  // No intention item sits under an Only-me dream as shared, and the old tables are not there.
  assert.equal((s.db.prepare('SELECT COUNT(*) AS n FROM actions a JOIN dreams d ON d.id = a.dream_id WHERE d.is_private = 1 AND a.is_private = 0').get() as { n: number }).n, 0);
  assert.equal((s.db.prepare(`SELECT COUNT(*) AS n FROM sqlite_master WHERE name LIKE 'intention%'`).get() as { n: number }).n, 0);
});
