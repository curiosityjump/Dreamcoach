import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { openDatabase } from '../../server/db.ts';
import { startServer, Client, loginAsAdmin, type TestServer } from './helpers.ts';

let s: TestServer;
before(async () => { s = await startServer(); });
after(async () => { await s.close(); });

const here = path.dirname(new URL(import.meta.url).pathname);

async function people() {
  const dreamer = new Client(s.base);
  const auth = await dreamer.login('alicia@dreamcoach.demo');
  const coach = new Client(s.base);
  await coach.login('maya@dreamcoach.demo');
  return { dreamer, coach, dreamerId: auth.dreamerId as number };
}

test('a timeline is optional, round-trips on create and edit, and reaches every intention item payload', async () => {
  const { dreamer, coach, dreamerId } = await people();
  // Without one: null, as before.
  const plain = await dreamer.post('/dreamers/me/actions', { title: 'No timeline' });
  assert.equal(plain.status, 201);
  assert.equal(plain.body.timeline, null);

  // This weekend, resolved in the browser to a Saturday.
  const weekend = await dreamer.post('/dreamers/me/actions', { title: 'Walk the lake path', timeline: { kind: 'weekend', date: '2026-12-19' } });
  assert.equal(weekend.status, 201);
  assert.deepEqual(weekend.body.timeline, { kind: 'weekend', date: '2026-12-19', time: null });

  // A coach adds one in a session with a picked date and time.
  const sid = (await coach.post(`/dreamers/${dreamerId}/sessions`, {})).body.id as number;
  const picked = await coach.post(`/dreamers/${dreamerId}/actions`, { title: 'Call the swim coach', sessionId: sid, timeline: { kind: 'date', date: '2026-12-22', time: '18:30' } });
  assert.equal(picked.status, 201);
  assert.deepEqual(picked.body.timeline, { kind: 'date', date: '2026-12-22', time: '18:30' });

  // Read back in the list (both sides), on the dreamer's timeline and in the dream detail payload.
  const mine = (await dreamer.get('/dreamers/me/actions')).body as any[];
  assert.deepEqual(mine.find((a) => a.id === weekend.body.id).timeline, weekend.body.timeline);
  assert.deepEqual(mine.find((a) => a.id === picked.body.id).timeline, picked.body.timeline);
  const staff = (await coach.get(`/dreamers/${dreamerId}/actions`)).body as any[];
  assert.deepEqual(staff.find((a) => a.id === weekend.body.id).timeline, weekend.body.timeline);
  assert.ok(staff.every((a) => 'timeline' in a), 'every action payload carries its timeline');
  const feed = (await dreamer.get('/dreamers/me/timeline')).body as any;
  const items = (Array.isArray(feed) ? feed : feed.items) as any[];
  assert.ok(items.filter((i) => i.kind === 'action').every((i) => 'timeline' in i.item));

  // Edit: change it, keep it when other fields change, clear it with null.
  const changed = await dreamer.patch(`/dreamers/me/actions/${weekend.body.id}`, { timeline: { kind: 'today', date: '2026-12-16' } });
  assert.equal(changed.status, 200);
  assert.deepEqual(changed.body.timeline, { kind: 'today', date: '2026-12-16', time: null });
  assert.ok(changed.body.updatedAt >= weekend.body.updatedAt);
  const titled = await dreamer.patch(`/dreamers/me/actions/${weekend.body.id}`, { title: 'Walk the long lake path' });
  assert.deepEqual(titled.body.timeline, changed.body.timeline, 'a change to something else keeps the timeline');
  const done = await coach.patch(`/dreamers/${dreamerId}/actions/${weekend.body.id}`, { status: 'completed' });
  assert.deepEqual(done.body.timeline, changed.body.timeline, 'completing keeps the day it was planned for');
  const cleared = await coach.patch(`/dreamers/${dreamerId}/actions/${picked.body.id}`, { timeline: null });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.body.timeline, null);
  const row = s.db.prepare('SELECT timeline_kind, timeline_date, timeline_time FROM actions WHERE id = ?').get(picked.body.id);
  assert.deepEqual(row, { timeline_kind: null, timeline_date: null, timeline_time: null });
});

test('a timeline that cannot be right is refused with a plain reason, and nothing is written', async () => {
  const { dreamer } = await people();
  const a = (await dreamer.post('/dreamers/me/actions', { title: 'Keep me as I am', timeline: { kind: 'date', date: '2026-12-21', time: '07:30' } })).body;
  const cases: [unknown, RegExp][] = [
    [{ kind: 'weekend', date: '2026-12-18' }, /Saturday or a Sunday/],
    [{ kind: 'someday', date: '2026-12-18' }, /Today, This weekend or a date/],
    [{ kind: 'date', date: '2026-02-30' }, /Pick a day/],
    [{ kind: 'date', date: '19/12/2026' }, /Pick a day/],
    [{ kind: 'date', date: '2026-12-19', time: '25:00' }, /time like 18:30/],
    [{ kind: 'date', date: '2026-12-19', time: '6pm' }, /time like 18:30/],
    [{ kind: 'today', date: '2026-12-19', time: '09:00' }, /goes with a date you pick/],
    [{ kind: 'weekend', date: '2026-12-19', time: '09:00' }, /goes with a date you pick/],
  ];
  for (const [timeline, why] of cases) {
    const created = await dreamer.post('/dreamers/me/actions', { title: 'Should not exist', timeline });
    assert.equal(created.status, 400, JSON.stringify(timeline));
    assert.match(created.body.error, why);
    const edited = await dreamer.patch(`/dreamers/me/actions/${a.id}`, { timeline });
    assert.equal(edited.status, 400, JSON.stringify(timeline));
  }
  // Not even a shape: refused before it reaches the checks.
  assert.equal((await dreamer.post('/dreamers/me/actions', { title: 'x', timeline: '2026-12-19' })).status, 400);
  assert.equal((await dreamer.post('/dreamers/me/actions', { title: 'x', timeline: { kind: 'date' } })).status, 400);
  const mine = (await dreamer.get('/dreamers/me/actions')).body as any[];
  assert.ok(!mine.some((x) => x.title === 'Should not exist' || x.title === 'x'));
  assert.deepEqual(mine.find((x) => x.id === a.id).timeline, { kind: 'date', date: '2026-12-21', time: '07:30' }, 'a refused edit changes nothing');
});

test('privacy is unchanged: a private intention item with a timeline never reaches staff', async () => {
  const { dreamer, coach, dreamerId } = await people();
  await dreamer.post('/auth/privacy/unlock', { password: 'dream2026' });
  const secret = await dreamer.post('/dreamers/me/actions', { title: 'Private plan', isPrivate: true, timeline: { kind: 'today', date: '2026-12-14' } });
  assert.equal(secret.status, 201);
  assert.deepEqual(secret.body.timeline, { kind: 'today', date: '2026-12-14', time: null });
  const staff = (await coach.get(`/dreamers/${dreamerId}/actions`)).body as any[];
  assert.ok(!staff.some((a) => a.id === secret.body.id));
  assert.equal((await coach.patch(`/dreamers/${dreamerId}/actions/${secret.body.id}`, { timeline: null })).status, 404);
});

test('the demo has active intention items planned for today, this weekend and a day with a time, and some that were planned before', () => {
  const rows = s.db.prepare(`SELECT status, timeline_kind AS kind, timeline_date AS date, timeline_time AS time FROM actions WHERE timeline_kind IS NOT NULL`).all() as { status: string; kind: string; date: string; time: string | null }[];
  const open = rows.filter((r) => r.status === 'active');
  assert.ok(open.some((r) => r.kind === 'today'));
  assert.ok(open.some((r) => r.kind === 'weekend'));
  assert.ok(open.some((r) => r.kind === 'date' && r.time));
  const today = new Date().toISOString().slice(0, 10);
  assert.ok(open.some((r) => r.kind === 'date' && r.date < addDays(today, -1)), 'some open actions were planned for a day gone by');
  assert.ok(rows.some((r) => r.status === 'completed'));
  for (const r of rows.filter((x) => x.kind === 'weekend')) assert.ok([0, 6].includes(new Date(`${r.date}T00:00:00Z`).getUTCDay()), 'a weekend is a Saturday or Sunday');
  assert.ok((s.db.prepare(`SELECT COUNT(*) AS n FROM actions WHERE timeline_kind IS NULL`).get() as { n: number }).n > 0, 'many actions have no timeline');
});

test('exports carry the planned day and time; imports take them as a picked date', async () => {
  const plat = await loginAsAdmin(s.base, 'director@dreamcoach.demo');
  const preview = (await plat.get('/admin/data/exports/intention-items/preview')).body;
  assert.ok(preview.keys.includes('planned_for') && preview.keys.includes('planned_time'));
  assert.ok(preview.head.includes('Planned for') && preview.head.includes('Planned time'));
  const res = (await plat.post('/admin/data/imports/intention-items', { dryRun: false, rows: [
    { email: 'alicia@dreamcoach.demo', title: 'Imported with a day', planned_for: '2027-01-08', planned_time: '09:15' },
    { email: 'alicia@dreamcoach.demo', title: 'Imported with a day only', planned_for: '2027-01-09' },
    { email: 'alicia@dreamcoach.demo', title: 'Time without a day', planned_time: '09:15' },
    { email: 'alicia@dreamcoach.demo', title: 'Bad day', planned_for: '2027-02-30' },
  ] })).body;
  assert.deepEqual(res.rows.map((r: any) => r.status), ['ok', 'ok', 'error', 'error']);
  assert.match(res.rows[2].message, /Planned time goes with a Planned for date/);
  const { dreamer } = await people();
  const mine = (await dreamer.get('/dreamers/me/actions')).body as any[];
  assert.deepEqual(mine.find((a) => a.title === 'Imported with a day').timeline, { kind: 'date', date: '2027-01-08', time: '09:15' });
  assert.deepEqual(mine.find((a) => a.title === 'Imported with a day only').timeline, { kind: 'date', date: '2027-01-09', time: null });
});

test('an older database gains the three timeline columns; every intention item keeps its values and has no timeline', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dc-action-tl-')), 'old.db');
  process.env.DC_SKIP_MIGRATION_BACKUP = '1';
  const old = new Database(file);
  old.exec(fs.readFileSync(path.join(here, 'fixtures/schema-before-team-update.sql'), 'utf8'));
  old.prepare(`INSERT INTO programs (id, name, slot_labels, slot_guidance, starts_on, ends_on) VALUES (1, 'P', '[]', '[]', '2026-01-01', '2026-10-31')`).run();
  old.prepare(`INSERT INTO users (id, email, password_hash, name, role, views, is_demo) VALUES (1, 'd@example.org', 'x', 'Dee', 'dreamer', '["dreamer"]', 0)`).run();
  old.prepare(`INSERT INTO dreamers (id, user_id, program_id, joined_on) VALUES (1, 1, 1, '2026-01-02')`).run();
  old.prepare(`INSERT INTO actions (id, dreamer_id, title, details, status, created_by, created_at, updated_at) VALUES (7, 1, 'Old action', 'kept', 'active', 1, '2026-02-01T10:00:00.000Z', '2026-02-01T10:00:00.000Z')`).run();
  const before = old.prepare('SELECT * FROM actions').get() as Record<string, unknown>;
  old.close();
  for (let i = 0; i < 2; i++) {
    const db = openDatabase(file);
    const row = db.prepare('SELECT * FROM actions WHERE id = 7').get() as Record<string, unknown>;
    for (const k of Object.keys(before)) assert.deepEqual(row[k], before[k], `actions.${k} is unchanged`);
    assert.deepEqual([row.timeline_kind, row.timeline_date, row.timeline_time], [null, null, null]);
    assert.throws(() => db.prepare(`UPDATE actions SET timeline_kind = 'soon' WHERE id = 7`).run(), /CHECK/);
    db.close();
  }
});

function addDays(d: string, n: number) {
  return new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
}
