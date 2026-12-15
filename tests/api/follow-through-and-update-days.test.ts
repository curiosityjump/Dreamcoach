/**
 * Owner decision #185:
 *  - Follow Through is a seventh rating (0–10, one decimal), between Commitment and Satisfaction everywhere; an old
 *    database's category CHECKs (ratings, journal_entries, actions) are rebuilt once, after a backup.
 *  - The share of intention items done keeps its key (followThrough) but is never called "Follow-through" on screen.
 *  - Anyone who can see an intention item or an update may change its words (an Only-me item: only its owner); removing
 *    stays with the author.
 *  - An update has a day: today unless another is picked (local YYYY-MM-DD, from 2000 to tomorrow), changeable later.
 * Owner decision #186: that day is stored as picked (occurred_on), so every viewer and the export read the same day.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { startServer, Client, loginAsAdmin, uniqueMarker, type TestServer } from './helpers.ts';
import { openDatabase } from '../../server/db.ts';
import { updateOccurredAt } from '../../server/commands.ts';
import { PROGRAM_CATEGORIES, RATING_CATEGORIES, CATEGORY_META } from '../../shared/care.ts';
import { MEASURES } from '../../server/insights/analytics.ts';
import { SYSTEM_PROMPT } from '../../server/insights/ask.ts';

let s: TestServer;
before(async () => { s = await startServer(); });
after(async () => { await s.close(); });

async function as(email: string) {
  const c = new Client(s.base);
  const auth = await c.login(email);
  return Object.assign(c, { dreamerId: auth.dreamerId as number, userId: auth.user.id as number });
}
const unlock = (c: Client) => c.post('/auth/privacy/unlock', { password: 'dream2026' });
/** Sydney in summer: the person's days start 11 hours before UTC's. */
const OFF = 660;
const TZ = { 'x-dc-tz-offset': String(OFF) };
const dayAt = (ms: number, off = OFF) => new Date(ms + off * 60000).toISOString().slice(0, 10);
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00.000Z`) + n * 86400000).toISOString().slice(0, 10);

test('Follow Through is a program rating between Commitment and Satisfaction', () => {
  assert.deepEqual([...PROGRAM_CATEGORIES], ['commitment', 'follow_through', 'satisfaction']);
  assert.deepEqual(RATING_CATEGORIES.slice(-3), ['commitment', 'follow_through', 'satisfaction']);
  assert.equal(CATEGORY_META.follow_through.label, 'Follow Through');
  const colors = Object.values(CATEGORY_META).map((m) => m.color);
  assert.equal(new Set(colors).size, colors.length, 'its own colour');
  assert.equal(MEASURES.follow_through.label, 'Follow Through');
  assert.deepEqual(Object.keys(MEASURES).indexOf('follow_through') - Object.keys(MEASURES).indexOf('commitment'), 1);
  assert.match(SYSTEM_PROMPT, /Commitment, Follow Through and Satisfaction/);
  assert.match(SYSTEM_PROMPT, /never "follow-through"/);
});

test('a coach records Follow Through in a session; it comes back in order, in the grid, the overview and the exports, and seeds the demo', async () => {
  const coach = await as('maya@dreamcoach.demo');
  const dash = (await coach.get('/coach/dashboard')).body;
  const id = dash.dreamers[0].dreamer.id as number;
  const sid = (await coach.post(`/dreamers/${id}/sessions`, {})).body.id as number;
  for (const [category, value] of [['satisfaction', 8], ['follow_through', 6.5], ['commitment', 9]] as const) {
    assert.equal((await coach.put(`/dreamers/${id}/sessions/${sid}/ratings`, { category, value })).status, 200);
  }
  assert.equal((await coach.put(`/dreamers/${id}/sessions/${sid}/ratings`, { category: 'follow_through', value: 6.25 })).status, 400, 'one decimal at most');
  const sess = (await coach.get(`/dreamers/${id}/sessions/${sid}`)).body;
  assert.deepEqual(Object.keys(sess.ratings).slice(-3), ['commitment', 'follow_through', 'satisfaction']);
  assert.equal(sess.ratings.follow_through, 6.5);
  const overview = (await coach.get(`/dreamers/${id}/overview`)).body;
  assert.equal(overview.snapshot.latest.follow_through.value, 6.5);
  // An intention item can sit under the Follow Through row.
  const item = await coach.post(`/dreamers/${id}/actions`, { title: 'Say it, then do it', category: 'follow_through', sessionId: sid });
  assert.deepEqual([item.status, item.body.category], [201, 'follow_through']);
  await coach.del(`/dreamers/${id}/actions/${item.body.id}`);
  await coach.patch(`/dreamers/${id}/sessions/${sid}`, { status: 'completed' });

  // Every seeded session holds one, so its charts are never empty.
  const held = (s.db.prepare(`SELECT COUNT(*) AS n FROM coaching_sessions c JOIN dreamers d ON d.id = c.dreamer_id JOIN users u ON u.id = d.user_id WHERE u.is_demo = 1 AND c.status = 'completed'`).get() as { n: number }).n;
  const rated = (s.db.prepare(`SELECT COUNT(DISTINCT session_id) AS n FROM ratings WHERE category = 'follow_through' AND source = 'session'`).get() as { n: number }).n;
  assert.equal(rated, held);
  const range = s.db.prepare(`SELECT MIN(value) AS lo, MAX(value) AS hi FROM ratings WHERE category = 'follow_through'`).get() as { lo: number; hi: number };
  assert.ok(range.lo >= 1 && range.hi <= 10 && range.hi > range.lo, JSON.stringify(range));

  // The Director's figures: an average of the latest Follow Through ratings, beside the share of intention items done.
  const director = await as('director@dreamcoach.demo');
  const totals = (await director.get('/director/overview')).body.totals;
  assert.equal(typeof totals.avgFollowThrough, 'number');
  assert.ok('followThrough' in totals);

  // Exports and imports name it as on screen, in its place.
  const admin = await loginAsAdmin(s.base, 'director@dreamcoach.demo');
  const imports = (await admin.get('/admin/data/imports')).body as any[];
  const keys = (imports.find((d) => d.key === 'sessions').columns as { key: string; label: string }[]).map((c) => c.key);
  assert.deepEqual(keys.slice(keys.indexOf('commitment'), keys.indexOf('commitment') + 3), ['commitment', 'follow_through', 'satisfaction']);
  assert.equal(imports.find((d) => d.key === 'sessions').columns.find((c: any) => c.key === 'follow_through').label, 'Follow Through (0–10)');
  const exports = (await admin.get('/admin/data/exports')).body as any[];
  const sessionsExport = exports.find((d) => d.key === 'sessions');
  assert.ok(sessionsExport.columns.some((c: any) => c.label === 'Follow Through'), JSON.stringify(sessionsExport.columns));
});

test('a self check-in can rate Follow Through', async () => {
  const hana = await as('hana@dreamcoach.demo');
  const r = await hana.post('/dreamers/me/check-ins', { ratings: [{ category: 'follow_through', value: 7.5, note: 'Did the three things I said.' }] });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const latest = (await hana.get('/dreamers/me/overview')).body.snapshot.latest.follow_through;
  assert.deepEqual([latest.value, latest.source], [7.5, 'self']);
});

test('a database from before Follow Through: ratings, notes and intention items keep every row, after a backup, and take the new category', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-follow-through-'));
  const file = path.join(dir, 'old.db');
  const fresh = openDatabase(file);
  fresh.close();
  // Put back the six-category CHECKs, as every database before #185 has them, with a few rows in each table.
  const old = new Database(file);
  old.pragma('foreign_keys = OFF');
  const sqlOf = (t: string) => (old.prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?`).get(t) as { sql: string }).sql;
  const triggers = old.prepare(`SELECT sql FROM sqlite_master WHERE type = 'trigger'`).all() as { sql: string }[];
  old.exec((old.prepare(`SELECT name FROM sqlite_master WHERE type = 'trigger'`).all() as { name: string }[]).map((t) => `DROP TRIGGER ${t.name};`).join('\n'));
  for (const t of ['ratings', 'journal_entries', 'actions']) {
    const indexes = old.prepare(`SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = ? AND sql IS NOT NULL`).all(t) as { sql: string }[];
    const sql = sqlOf(t).replace(`CREATE TABLE ${t}`, `CREATE TABLE ${t}_old`).replaceAll("'commitment','follow_through','satisfaction'", "'commitment','satisfaction'");
    old.exec(`${sql}; DROP TABLE ${t}; ALTER TABLE ${t}_old RENAME TO ${t};`);
    for (const ix of indexes) old.exec(ix.sql);
  }
  for (const t of triggers) old.exec(t.sql);
  // And no stored day on updates, as before #186.
  old.exec('ALTER TABLE action_updates DROP COLUMN occurred_on');
  old.exec(`
    INSERT INTO users (id, email, name, role, password_hash, created_at) VALUES (1, 'c@x.test', 'C', 'coach', 'x', '2026-01-01'), (2, 'd@x.test', 'D', 'dreamer', 'x', '2026-01-01');
    INSERT INTO programs (id, name, slot_labels, slot_guidance, starts_on, ends_on) VALUES (1, 'P', '[]', '[]', '2026-01-01', '2026-10-31');
    INSERT INTO dreamers (id, user_id, coach_user_id, program_id, joined_on) VALUES (1, 2, 1, 1, '2026-01-01');
    INSERT INTO dreams (id, dreamer_id, title, is_private, created_at, updated_at) VALUES (10, 1, 'Secret dream', 1, '2026-01-02', '2026-01-02');
    INSERT INTO coaching_sessions (id, dreamer_id, coach_user_id, status, occurred_at, created_at, updated_at) VALUES (5, 1, 1, 'completed', '2026-02-01T10:00:00Z', '2026-02-01', '2026-02-01');
    INSERT INTO ratings (id, dreamer_id, category, value, occurred_at, source, session_id, recorded_by, created_at, updated_at) VALUES
      (50, 1, 'commitment', 8, '2026-02-01T10:00:00Z', 'session', 5, 1, 't', 't'), (51, 1, 'satisfaction', 7.5, '2026-02-01T10:00:00Z', 'session', 5, 1, 't', 't');
    INSERT INTO journal_entries (id, dreamer_id, body, occurred_at, source, session_id, rating_id, category, author_id, created_at, updated_at) VALUES
      (60, 1, 'Note on commitment', '2026-02-01T10:00:00Z', 'session', 5, 50, 'commitment', 1, 't', 't');
    INSERT INTO actions (id, dreamer_id, title, category, dream_id, is_private, created_by, session_id, created_at, updated_at, sort_order) VALUES
      (70, 1, 'Under satisfaction', 'satisfaction', NULL, 0, 1, 5, 't', 't', 1), (71, 1, 'Secret', NULL, 10, 1, 2, NULL, 't', 't', 2);
    INSERT INTO action_updates (id, action_id, body, created_by, occurred_at, created_at, updated_at) VALUES (80, 70, 'An update', 1, 't', 't', 't');
  `);
  assert.throws(() => old.prepare(`INSERT INTO ratings (dreamer_id, category, value, occurred_at, source, recorded_by, created_at, updated_at) VALUES (1, 'follow_through', 5, 't', 'self', 2, 't', 't')`).run(), /CHECK/);
  old.close();

  const db = openDatabase(file);
  try {
    assert.ok(fs.readdirSync(dir).some((f) => f.startsWith('old.db.before-follow-through-') && f.endsWith('.bak')), 'a backup copy first');
    for (const t of ['ratings', 'journal_entries', 'actions']) assert.match(sqlOfDb(db, t), /'commitment','follow_through','satisfaction'/, t);
    // Every row and link is where it was.
    assert.deepEqual(db.prepare('SELECT id, category, value, session_id FROM ratings ORDER BY id').all(), [{ id: 50, category: 'commitment', value: 8, session_id: 5 }, { id: 51, category: 'satisfaction', value: 7.5, session_id: 5 }]);
    assert.deepEqual(db.prepare('SELECT id, rating_id, category FROM journal_entries').all(), [{ id: 60, rating_id: 50, category: 'commitment' }]);
    assert.deepEqual(db.prepare('SELECT id, category, is_private, sort_order FROM actions ORDER BY id').all(), [{ id: 70, category: 'satisfaction', is_private: 0, sort_order: 1 }, { id: 71, category: null, is_private: 1, sort_order: 2 }]);
    assert.deepEqual(db.prepare('SELECT action_id, body, occurred_at, occurred_on FROM action_updates WHERE id = 80').get(),
      { action_id: 70, body: 'An update', occurred_at: 't', occurred_on: null }, 'the update gains an empty day (#186) and keeps the rest');
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    // The new category is taken everywhere.
    db.prepare(`INSERT INTO ratings (id, dreamer_id, category, value, occurred_at, source, session_id, recorded_by, created_at, updated_at) VALUES (52, 1, 'follow_through', 6.5, 't', 'session', 5, 1, 't', 't')`).run();
    db.prepare(`INSERT INTO journal_entries (dreamer_id, body, occurred_at, source, category, author_id, created_at, updated_at) VALUES (1, 'x', 't', 'self', 'follow_through', 2, 't', 't')`).run();
    db.prepare(`INSERT INTO actions (dreamer_id, title, category, created_by, created_at, updated_at) VALUES (1, 'x', 'follow_through', 1, 't', 't')`).run();
    // Indexes and the guards came back: one shared value per session cell, and nothing shared under an Only-me dream.
    assert.throws(() => db.prepare(`INSERT INTO ratings (dreamer_id, category, value, occurred_at, source, session_id, recorded_by, created_at, updated_at) VALUES (1, 'follow_through', 7, 't', 'session', 5, 1, 't', 't')`).run(), /UNIQUE/);
    assert.throws(() => db.prepare('UPDATE actions SET is_private = 0 WHERE id = 71').run(), /shared row under a private dream/);
    // Removing a rating still takes its note with it.
    db.prepare('DELETE FROM ratings WHERE id = 50').run();
    assert.equal(db.prepare('SELECT 1 FROM journal_entries WHERE id = 60').get(), undefined);
  } finally {
    db.close();
  }
  const again = openDatabase(file);
  again.close();
  assert.equal(fs.readdirSync(dir).filter((f) => f.includes('before-follow-through')).length, 1, 'no second backup');
});
const sqlOfDb = (db: Database.Database, t: string) => (db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?`).get(t) as { sql: string }).sql;

test('an update has a day: today by default, another picked in the person’s own days, from 2000 to tomorrow, and it can be changed', async () => {
  const coach = await as('maya@dreamcoach.demo');
  const owen = await as('owen@dreamcoach.demo');
  const id = owen.dreamerId;
  const marker = uniqueMarker();
  const item = (await owen.post('/dreamers/me/actions', { title: `Text Sam ${marker}` })).body;
  const today = dayAt(Date.now());

  const plain = (await owen.post(`/dreamers/me/actions/${item.id}/updates`, { body: 'Texted', }, TZ)).body.updates.at(-1);
  assert.equal(dayAt(Date.parse(plain.occurredAt)), today, 'today by default');
  assert.equal(plain.occurredOn, today, 'stored as the writer’s own today (#186)');
  const lastWeek = addDays(today, -7);
  const back = await owen.post(`/dreamers/me/actions/${item.id}/updates`, { body: 'Called', occurredOn: lastWeek }, TZ);
  assert.equal(back.status, 201, JSON.stringify(back.body));
  const called = back.body.updates.find((u: any) => u.body === 'Called');
  assert.equal(dayAt(Date.parse(called.occurredAt)), lastWeek, 'the day picked, in the person’s own days');
  assert.equal(called.occurredOn, lastWeek);
  // Someone 16 hours behind reads the very same day (#186).
  const fromNewYork = (await coach.get(`/dreamers/${id}/actions?status=all`, { 'x-dc-tz-offset': '-300' })).body.find((a: any) => a.id === item.id);
  assert.equal(fromNewYork.updates.find((u: any) => u.id === called.id).occurredOn, lastWeek);
  assert.equal(called.createdAt > called.occurredAt, true);
  // Kept in order of the day: last week's comes before today's although it was written after it.
  assert.deepEqual(back.body.updates.map((u: any) => u.body), ['Called', 'Texted']);

  const bad = async (occurredOn: unknown) => (await owen.post(`/dreamers/me/actions/${item.id}/updates`, { body: 'x', occurredOn }, TZ));
  assert.equal((await bad(addDays(today, 1))).status, 201, 'tomorrow is allowed, for a clock a little ahead');
  for (const day of [addDays(today, 2), '1999-12-31', '2026-02-30', '12/12/2026', 'yesterday', 20261212]) {
    const r = await bad(day);
    assert.equal(r.status, 400, `${day} → ${r.status}`);
  }
  assert.match((await bad(addDays(today, 2))).body.error, /still to come/);
  assert.match((await bad('1999-12-31')).body.error, /2000/);

  // The coach may change the day and the words of the dreamer's update; the same day keeps the very moment it had.
  const moved = await coach.call('PATCH', `/dreamers/${id}/action-updates/${plain.id}`, { occurredOn: addDays(today, -10) }, TZ);
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  const m = moved.body.updates.find((u: any) => u.id === plain.id);
  assert.deepEqual([m.body, dayAt(Date.parse(m.occurredAt)), m.occurredOn], ['Texted', addDays(today, -10), addDays(today, -10)]);
  assert.equal(moved.body.updates[0].id, plain.id, 'now the earliest');
  const reworded = (await coach.call('PATCH', `/dreamers/${id}/action-updates/${plain.id}`, { body: 'Texted Sam', occurredOn: addDays(today, -10) }, TZ)).body.updates.find((u: any) => u.id === plain.id);
  assert.deepEqual([reworded.body, reworded.occurredAt], ['Texted Sam', m.occurredAt]);
  assert.equal((await coach.call('PATCH', `/dreamers/${id}/action-updates/${plain.id}`, { occurredOn: addDays(today, 3) }, TZ)).status, 400);
  assert.equal((await coach.call('PATCH', `/dreamers/${id}/action-updates/${plain.id}`, { body: '  ' }, TZ)).status, 400);
  const empty = await coach.call('PATCH', `/dreamers/${id}/action-updates/${plain.id}`, {}, TZ);
  assert.deepEqual([empty.status, empty.body.error], [400, 'Nothing to change.']);
  // A change that leaves the words and the day as they were writes nothing.
  const stamp = (s.db.prepare('SELECT updated_at FROM action_updates WHERE id = ?').get(plain.id) as { updated_at: string }).updated_at;
  assert.equal((await coach.call('PATCH', `/dreamers/${id}/action-updates/${plain.id}`, { body: 'Texted Sam', occurredOn: addDays(today, -10) }, TZ)).status, 200);
  assert.equal((s.db.prepare('SELECT updated_at FROM action_updates WHERE id = ?').get(plain.id) as { updated_at: string }).updated_at, stamp);
  // An item under Follow Through, for its area in the export.
  const ft = (await owen.post('/dreamers/me/actions', { title: `Do what I said ${marker}`, category: 'follow_through' })).body;
  // Early morning in Sydney is still yesterday in UTC: the export gives the day as the writer has it.
  const early = Date.parse(`${today}T07:00:00.000Z`) - OFF * 60000;
  s.db.prepare(`INSERT INTO action_updates (id, action_id, body, created_by, occurred_at, occurred_on, created_at, updated_at) VALUES (?, ?, 'Morning check', ?, ?, ?, ?, ?)`)
    .run(987654321, ft.id, owen.userId, new Date(early).toISOString(), today, new Date(early).toISOString(), new Date(early).toISOString());
  // An update from before #186 has no stored day: read as the day of its moment where the viewer is.
  s.db.prepare(`INSERT INTO action_updates (id, action_id, body, created_by, occurred_at, created_at, updated_at) VALUES (?, ?, 'Old note', ?, '2026-03-01T23:30:00.000Z', 't', 't')`)
    .run(987654322, ft.id, owen.userId);
  const old = (await coach.get(`/dreamers/${id}/actions?status=all`, TZ)).body.find((a: any) => a.id === ft.id).updates;
  assert.deepEqual(old.map((u: any) => [u.body, u.occurredOn]), [['Old note', null], ['Morning check', today]]);

  // The export carries the day.
  const admin = await loginAsAdmin(s.base, 'director@dreamcoach.demo');
  const csv = await (await fetch(`${s.base}/api/admin/data/exports/intention-items.csv`, { headers: { cookie: admin.cookie } })).text();
  const line = csv.split('\r\n').find((l) => l.includes(`Text Sam ${marker}`))!;
  assert.ok(line.includes(`→ Called (${lastWeek}, `), line);
  const ftLine = csv.split('\r\n').find((l) => l.includes(`Do what I said ${marker}`))!;
  assert.ok(ftLine.includes(',Follow Through,'), `the area by its label: ${ftLine}`);
  assert.ok(ftLine.includes(`→ Morning check (${today}, `), ftLine);
  assert.ok(ftLine.includes('→ Old note (2026-03-01, '), ftLine);
  assert.ok(ftLine.indexOf('Old note') < ftLine.indexOf('Morning check'), 'in the order of their days');
});

test('updateOccurredAt: midday of the day picked where the person is, or now for today', () => {
  const now = Date.parse('2026-12-15T20:00:00.000Z'); // 16 Dec 07:00 in Sydney
  assert.equal(updateOccurredAt('2026-12-16', 660, now), new Date(now).toISOString(), 'today there');
  assert.equal(updateOccurredAt('2026-12-15', 660, now), '2026-12-15T01:00:00.000Z', 'midday in Sydney');
  assert.equal(updateOccurredAt('2026-12-17', 660, now).slice(0, 10), '2026-12-17');
  assert.throws(() => updateOccurredAt('2026-12-18', 660, now), /still to come/);
  assert.equal(updateOccurredAt('2026-12-16', -480, now), '2026-12-16T20:00:00.000Z', 'tomorrow in Los Angeles is allowed');
  assert.throws(() => updateOccurredAt('2026-12-17', -480, now), /still to come/);
  assert.equal(updateOccurredAt('2000-01-01', 0, now), '2000-01-01T12:00:00.000Z');
});

test('anyone who sees an item may change its words; an Only-me item stays its owner’s; removing stays with the author', async () => {
  const coach = await as('maya@dreamcoach.demo');
  const director = await as('director@dreamcoach.demo');
  const owen = await as('owen@dreamcoach.demo');
  const id = owen.dreamerId;
  const marker = uniqueMarker();
  const hers = (await owen.post('/dreamers/me/actions', { title: `Owen’s words ${marker}` })).body;
  const up = (await owen.post(`/dreamers/me/actions/${hers.id}/updates`, { body: 'First go' })).body.updates.at(-1);
  // A completed session's item, named long ago, is no different.
  const r1 = await coach.patch(`/dreamers/${id}/actions/${hers.id}`, { title: `Owen’s words, tidied ${marker}` });
  assert.deepEqual([r1.status, r1.body.title, r1.body.createdBy.id], [200, `Owen’s words, tidied ${marker}`, owen.userId]);
  assert.equal((await director.patch(`/dreamers/${id}/actions/${hers.id}`, { details: 'Context from the Director' })).body.details, 'Context from the Director');
  assert.equal((await director.patch(`/dreamers/${id}/action-updates/${up.id}`, { body: 'First go, on Monday' })).status, 200);
  assert.equal((await coach.del(`/dreamers/${id}/actions/${hers.id}`)).status, 403);
  assert.equal((await coach.del(`/dreamers/${id}/action-updates/${up.id}`)).status, 403);
  // Only me: staff never reach it, so they cannot change it.
  await unlock(owen);
  const secret = (await owen.post('/dreamers/me/actions', { title: `Only me ${marker}`, isPrivate: true })).body;
  const secretUp = (await owen.post(`/dreamers/me/actions/${secret.id}/updates`, { body: 'Private step' })).body.updates.at(-1);
  assert.equal((await coach.patch(`/dreamers/${id}/actions/${secret.id}`, { title: 'x' })).status, 404);
  assert.equal((await coach.patch(`/dreamers/${id}/action-updates/${secretUp.id}`, { body: 'x' })).status, 404);
  assert.equal((await owen.patch(`/dreamers/me/actions/${secret.id}`, { title: `Only me, reworded ${marker}` })).body.title, `Only me, reworded ${marker}`);
  // Another coach never sees it at all.
  const other = await as('daniel@dreamcoach.demo');
  assert.equal((await other.patch(`/dreamers/${id}/actions/${hers.id}`, { title: 'x' })).status, 404);
});
