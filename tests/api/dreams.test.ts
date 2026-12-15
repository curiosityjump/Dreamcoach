/**
 * The Dream Journal: an open-ended list of dreams with a timeline, life area, status, focus flag, progress and
 * entries. Privacy of whole dreams ("Only me") is in dreams-privacy.test.ts.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import Database from 'better-sqlite3';
import { startServer, Client, loginAsAdmin, type TestServer } from './helpers.ts';
import { openDatabase } from '../../server/db.ts';
import { createApp } from '../../server/app.ts';
import { hashPassword } from '../../server/auth.ts';
import { ensureDreamerProfile } from '../../server/admin.ts';
import { MAX_FOCUS_DREAMS, isTargetMonth, sortByTimeline, timeframeOf, timelineLabel, timelineSortKey } from '../../shared/dreams.ts';

let s: TestServer;
before(async () => { s = await startServer(); });
after(async () => { await s.close(); });

async function as(email: string, password?: string) {
  const c = new Client(s.base);
  const auth = await c.login(email, password);
  return Object.assign(c, { dreamerId: auth.dreamerId as number });
}
const unlock = (c: Client) => c.post('/auth/privacy/unlock', { password: 'dream2026' });
/** 'YYYY-MM' this many months from the current month (UTC). */
const monthsAhead = (n: number, now = new Date()) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + n, 1)).toISOString().slice(0, 7);

/* ---------- shared/dreams.ts ---------- */

test('timeframes are derived from a target month or a rough horizon', () => {
  const now = new Date(Date.UTC(2026, 11, 15)); // December 2026
  assert.equal(timeframeOf(null, null, now), 'someday');
  assert.equal(timeframeOf('years_3_5', null, now), 'years_3_5');
  assert.equal(timeframeOf(null, '2027-06', now), 'within_year');
  assert.equal(timeframeOf(null, '2027-12', now), 'within_year', 'twelve months away is still within a year');
  assert.equal(timeframeOf(null, '2028-01', now), 'years_1_3');
  assert.equal(timeframeOf(null, '2029-12', now), 'years_1_3');
  assert.equal(timeframeOf(null, '2030-04', now), 'years_3_5');
  assert.equal(timeframeOf(null, '2031-12', now), 'years_3_5');
  assert.equal(timeframeOf(null, '2032-10', now), 'years_5_plus');
  assert.equal(timeframeOf(null, '2026-03', now), 'within_year', 'a month that has passed stays within a year');
  // A month wins over a horizon if both were ever stored.
  assert.equal(timeframeOf('years_5_plus', '2027-01', now), 'within_year');

  assert.equal(timelineLabel({ horizon: null, targetMonth: '2027-06' }, now), 'By Jun 2027');
  assert.equal(timelineLabel({ horizon: null, targetMonth: '2026-03' }, now), 'Hoped for by Mar 2026');
  assert.equal(timelineLabel({ horizon: null, targetMonth: '2026-03', achievedAt: '2026-02-01T00:00:00.000Z' }, now), 'By Mar 2026');
  assert.equal(timelineLabel({ horizon: 'within_year', targetMonth: null }, now), 'Within a year');
  assert.equal(timelineLabel({ horizon: null, targetMonth: null }, now), 'Someday');

  const keys = [
    { timeframe: 'someday', targetMonth: null }, { timeframe: 'within_year', targetMonth: null }, { timeframe: 'within_year', targetMonth: '2027-06' },
    { timeframe: 'years_1_3', targetMonth: '2028-02' }, { timeframe: 'within_year', targetMonth: '2027-01' },
  ] as const;
  assert.deepEqual([...keys].sort((a, b) => timelineSortKey(a).localeCompare(timelineSortKey(b))).map((k) => `${k.timeframe}:${k.targetMonth}`),
    ['within_year:2027-01', 'within_year:2027-06', 'within_year:null', 'years_1_3:2028-02', 'someday:null']);
  // "During the program" is the shortest timeframe: first in every list.
  assert.equal(timeframeOf('during_program', null, now), 'during_program');
  assert.equal(timelineLabel({ horizon: 'during_program', targetMonth: null }, now), 'During the program');
  assert.deepEqual(sortByTimeline([...keys, { timeframe: 'during_program', targetMonth: null }]).map((k) => k.timeframe), ['during_program', 'within_year', 'within_year', 'within_year', 'years_1_3', 'someday']);

  for (const ok of ['2000-01', '2027-12', '2150-06']) assert.ok(isTargetMonth(ok), ok);
  for (const bad of ['2027-13', '2027-00', '1999-12', '2151-01', '2027-6', '2027-06-01', '', null, 202706]) assert.ok(!isTargetMonth(bad), String(bad));
});

/* ---------- migration ---------- */

test('a database from before the Dream Journal migrates at startup without losing or changing a row', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-dreams-'));
  const file = path.join(dir, 'old.db');
  const t = (d: number) => new Date(Date.UTC(2026, 0, d, 12)).toISOString();
  try {
    // Build the database the way the release before this one did.
    const old = new Database(file);
    old.exec(fs.readFileSync(new URL('./fixtures/schema-before-dream-journal.sql', import.meta.url), 'utf8'));
    old.prepare(`INSERT INTO programs (id, name, slot_labels, slot_guidance, starts_on, ends_on) VALUES (1, 'Dream Program', '["6–12 month dream","Program dream","3–5 year dream","Lifetime dream"]', '["a","b","c","d"]', '2026-01-01', '2026-10-31')`).run();
    const user = old.prepare(`INSERT INTO users (id, email, password_hash, name, role, views, is_demo) VALUES (?, ?, ?, ?, ?, ?, 0)`);
    const pw = hashPassword('a-good-password');
    user.run(1, 'coach@example.org', pw, 'Cora Coach', 'coach', '["coach"]');
    user.run(2, 'ana@example.org', pw, 'Ana Real', 'dreamer', '["dreamer"]');
    user.run(3, 'ben@example.org', pw, 'Ben Real', 'dreamer', '["dreamer"]');
    old.prepare(`INSERT INTO dreamers (id, user_id, coach_user_id, program_id, joined_on) VALUES (1, 2, 1, 1, '2026-01-02'), (2, 3, 1, 1, '2026-01-02')`).run();
    const dream = old.prepare('INSERT INTO dreams (id, dreamer_id, slot, title, description, achieved_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    // Slots deliberately not in id order, to prove the order follows the slot.
    dream.run(11, 1, 2, 'Read twelve books', 'One a month.', null, t(2), t(9));
    dream.run(12, 1, 1, 'Run a 10K', '', t(20), t(2), t(3));
    dream.run(13, 1, 4, 'See Patagonia', 'With my sister.', null, t(2), t(2));
    dream.run(14, 1, 3, 'Open a bakery', '', null, t(2), t(2));
    for (let slot = 1; slot <= 4; slot++) dream.run(20 + slot, 2, slot, `My dream ${slot}`, '', null, t(2), t(2));
    old.prepare(`INSERT INTO coaching_sessions (id, dreamer_id, coach_user_id, status, occurred_at, completed_at, created_at, updated_at) VALUES (1, 1, 1, 'completed', ?, ?, ?, ?)`).run(t(10), t(10), t(10), t(10));
    old.prepare(`INSERT INTO check_ins (id, dreamer_id, occurred_at, created_by, created_at) VALUES (1, 1, ?, 2, ?)`).run(t(20), t(20));
    const progress = old.prepare('INSERT INTO dream_progress (id, dreamer_id, dream_id, value, occurred_at, source, session_id, check_in_id, recorded_by, is_private, created_at, updated_at) VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    progress.run(101, 12, 40, t(10), 'session', 1, null, 1, 0, t(10), t(10));
    progress.run(102, 11, 25, t(10), 'session', 1, null, 1, 0, t(10), t(10));
    progress.run(103, 12, 100, t(20), 'self', null, 1, 2, 0, t(20), t(20));
    progress.run(104, 14, 15, t(21), 'self', null, 1, 2, 1, t(21), t(21));
    const journal = old.prepare('INSERT INTO journal_entries (id, dreamer_id, body, occurred_at, is_private, source, check_in_id, progress_id, dream_id, author_id, created_at, updated_at) VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, 2, ?, ?)');
    journal.run(201, 'Crossed the line smiling.', t(20), 0, 'self', 1, 103, 12, t(20), t(20));
    journal.run(202, 'A private thought about the bakery.', t(22), 1, 'self', null, null, 14, t(22), t(22));
    journal.run(203, 'Shared words about Patagonia.', t(23), 0, 'self', null, null, 13, t(23), t(23));
    const action = old.prepare(`INSERT INTO actions (id, dreamer_id, title, status, dream_id, is_private, created_by, session_id, created_at, updated_at) VALUES (?, 1, ?, 'active', ?, ?, ?, ?, ?, ?)`);
    action.run(301, 'Borrow the first book', 11, 0, 1, 1, t(10), t(10));
    action.run(302, 'Price ovens quietly', 14, 1, 2, null, t(22), t(22));
    const tables = ['programs', 'users', 'dreamers', 'dreams', 'coaching_sessions', 'check_ins', 'dream_progress', 'journal_entries', 'actions'];
    const dump = (db: Database.Database) => Object.fromEntries(tables.map((name) => [name, db.prepare(`SELECT * FROM ${name} ORDER BY id`).all() as Record<string, unknown>[]]));
    const beforeRows = dump(old);
    old.close();

    const db = openDatabase(file);
    // Before the one-way step, a complete copy of the database as it stood is written next to it (for rolling back).
    const backups = fs.readdirSync(dir).filter((f) => f.startsWith('old.db.before-dream-journal-') && f.endsWith('.bak'));
    assert.equal(backups.length, 1, 'one backup file');
    const kept = new Database(path.join(dir, backups[0]!), { readonly: true });
    assert.deepEqual(dump(kept), beforeRows, 'the backup holds every row as it was, slots included');
    assert.ok((kept.prepare('PRAGMA table_info(dreams)').all() as { name: string }[]).some((c) => c.name === 'slot'));
    kept.close();
    const afterRows = dump(db);
    for (const name of tables) {
      assert.equal(afterRows[name]!.length, beforeRows[name]!.length, `${name}: same number of rows`);
      beforeRows[name]!.forEach((was, i) => {
        const now = afterRows[name]![i]!;
        for (const [col, value] of Object.entries(was)) {
          if (name === 'dreams' && col === 'slot') continue;
          assert.deepEqual(now[col], value, `${name} #${was.id} ${col} is untouched`);
        }
      });
    }
    const slotOf = new Map(beforeRows.dreams!.map((d) => [d.id, d.slot as number]));
    for (const d of afterRows.dreams!) {
      const slot = slotOf.get(d.id)!;
      assert.ok(!('slot' in d));
      assert.equal(d.sort_order, slot);
      assert.equal(d.horizon, ['within_year', 'within_year', 'years_3_5', 'years_5_plus'][slot - 1]);
      assert.deepEqual([d.is_focus, d.is_private, d.status, d.target_month, d.life_area, d.created_by], [1, 0, 'active', null, null, null]);
    }
    for (const j of afterRows.journal_entries!) assert.deepEqual([j.kind, j.hidden_with_dream], ['note', 0]);
    for (const r of [...afterRows.dream_progress!, ...afterRows.actions!]) assert.equal(r.hidden_with_dream, 0);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    assert.equal(db.pragma('foreign_keys', { simple: true }), 1, 'foreign keys are back on');
    // The four-slot limit is gone, and links into dreams are still enforced.
    db.prepare(`INSERT INTO dreams (id, dreamer_id, title, sort_order, created_at, updated_at) VALUES (15, 1, 'A fifth dream', 5, ?, ?)`).run(t(25), t(25));
    assert.throws(() => db.prepare(`INSERT INTO actions (id, dreamer_id, title, dream_id, created_by, created_at, updated_at) VALUES (399, 1, 'x', 987654, 2, ?, ?)`).run(t(25), t(25)), /FOREIGN KEY/);
    assert.throws(() => db.prepare('DELETE FROM dreams WHERE id = 12').run(), /FOREIGN KEY/);
    db.prepare('DELETE FROM dreams WHERE id = 15').run();
    const migrated = dump(db);
    db.close();

    // Starting again changes nothing.
    const again = openDatabase(file);
    assert.deepEqual(dump(again), migrated);

    // And the old data reads correctly through the API.
    const app = createApp(again, { staticDir: '/nonexistent' });
    const server = await new Promise<import('node:http').Server>((resolve) => { const srv = app.listen(0, () => resolve(srv)); });
    try {
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const ana = new Client(base);
      await ana.login('ana@example.org', 'a-good-password');
      const coach = new Client(base);
      await coach.login('coach@example.org', 'a-good-password');
      const dreams = (await coach.get('/dreamers/1/dreams')).body;
      assert.deepEqual(
        dreams.map((d: any) => [d.id, d.title, d.timeframe, d.horizon, d.targetMonth, d.status, d.isFocus, d.isPrivate, d.progress, d.createdBy]),
        [
          [12, 'Run a 10K', 'within_year', 'within_year', null, 'achieved', true, false, 100, null],
          [11, 'Read twelve books', 'within_year', 'within_year', null, 'active', true, false, 25, null],
          [14, 'Open a bakery', 'years_3_5', 'years_3_5', null, 'active', true, false, null, null],
          [13, 'See Patagonia', 'years_5_plus', 'years_5_plus', null, 'active', true, false, null, null],
        ],
      );
      assert.equal(dreams[0].achievedAt, t(20));
      assert.equal(dreams[1].updatedAt, t(9));
      const grid = (await coach.get('/dreamers/1/grid')).body;
      assert.deepEqual(grid.dreams.map((d: any) => d.id), [12, 11, 14, 13]);
      assert.deepEqual(grid.sessions[0].progress, { 11: 25, 12: 40 });
      const overview = (await ana.get('/dreamers/me/overview')).body;
      assert.equal(overview.snapshot.dreams.length, 4);
      assert.ok(!('slotLabels' in overview.dreamer.program));
      await ana.post('/auth/privacy/unlock', { password: 'a-good-password' });
      assert.equal((await ana.get('/dreamers/me/dreams')).body.find((d: any) => d.id === 14).progress, 15, 'the owner still sees their private update');
      // The dreamer can now add a fifth dream without overwriting anything.
      const fifth = await ana.post('/dreamers/me/dreams', { title: 'Learn the cello' });
      assert.equal(fifth.status, 201);
      assert.deepEqual((await ana.get('/dreamers/me/dreams')).body.map((d: any) => d.title), ['Run a 10K', 'Read twelve books', 'Open a bakery', 'See Patagonia', 'Learn the cello']);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    again.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a database from before "During the program" migrates: the horizon check gains it, every dream, id and link kept', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-during-'));
  const file = path.join(dir, 'old.db');
  const t = (d: number) => new Date(Date.UTC(2026, 0, d, 12)).toISOString();
  const prevSkip = process.env.DC_SKIP_MIGRATION_BACKUP;
  delete process.env.DC_SKIP_MIGRATION_BACKUP;
  try {
    const old = new Database(file);
    old.exec(fs.readFileSync(new URL('./fixtures/schema-before-dream-credits.sql', import.meta.url), 'utf8'));
    assert.throws(() => old.exec(`INSERT INTO dreams (dreamer_id, title, horizon, created_at, updated_at) VALUES (1, 'x', 'during_program', 'a', 'a')`), /CHECK|FOREIGN/);
    old.prepare(`INSERT INTO programs (id, name, slot_labels, slot_guidance, starts_on, ends_on) VALUES (1, 'Dream Program', '[]', '[]', '2026-01-01', '2026-10-31')`).run();
    old.prepare(`INSERT INTO users (id, email, password_hash, name, role, views, is_demo) VALUES (1, 'coach@example.org', 'x', 'Cora Coach', 'coach', '["coach"]', 0), (2, 'ana@example.org', 'x', 'Ana', 'dreamer', '["dreamer"]', 0)`).run();
    old.prepare(`INSERT INTO dreamers (id, user_id, coach_user_id, program_id, joined_on) VALUES (7, 2, 1, 1, '2026-01-02')`).run();
    const dream = old.prepare('INSERT INTO dreams (id, dreamer_id, title, description, horizon, target_month, life_area, status, is_focus, is_private, sort_order, created_by, created_at, updated_at) VALUES (?, 7, ?, ?, ?, ?, ?, ?, ?, ?, ?, 2, ?, ?)');
    dream.run(901, 'Run a 10K', 'Legs that carry me.', 'within_year', null, 'health', 'active', 1, 0, 1, t(2), t(3));
    dream.run(902, 'See Patagonia', '', null, '2031-05', 'adventure', 'on_hold', 0, 0, 2, t(4), t(5));
    dream.run(903, 'A quiet one', 'Mine alone.', 'years_5_plus', null, null, 'active', 0, 1, 3, t(6), t(6));
    old.prepare(`INSERT INTO dream_progress (id, dreamer_id, dream_id, value, occurred_at, source, recorded_by, is_private, created_at, updated_at) VALUES (1001, 7, 901, 40, ?, 'self', 2, 0, ?, ?)`).run(t(7), t(7), t(7));
    old.prepare(`INSERT INTO actions (id, dreamer_id, title, status, dream_id, is_private, created_by, created_at, updated_at) VALUES (1101, 7, 'Buy shoes', 'active', 901, 0, 2, ?, ?)`).run(t(8), t(8));
    const dump = (db: Database.Database) => ['dreams', 'dream_progress', 'actions'].map((name) => db.prepare(`SELECT * FROM ${name} ORDER BY id`).all());
    const before = dump(old);
    old.close();

    const db = openDatabase(file);
    assert.equal(fs.readdirSync(dir).filter((f) => f.startsWith('old.db.before-during-program-') && f.endsWith('.bak')).length, 1, 'a full copy is kept first');
    // Actions (intention items) also gain their (empty) timeline columns (DECISIONS #175) and an order (#179); nothing else changes.
    // …and an order: each dreamer's items numbered by when they were named (#179, #182).
    const named = (rows: object[]) => {
      const list = rows as { id: number; dreamer_id: number; created_at: string }[];
      return list.map((a) => ({ ...a, timeline_kind: null, timeline_date: null, timeline_time: null, from_intention: 0,
        sort_order: list.filter((b) => b.dreamer_id === a.dreamer_id && (b.created_at < a.created_at || (b.created_at === a.created_at && b.id <= a.id))).length }));
    };
    assert.deepEqual(dump(db), [before[0], before[1], named(before[2] as object[])], 'every dream and the rows under it are unchanged');
    assert.match((db.prepare(`SELECT sql FROM sqlite_master WHERE name = 'dreams'`).get() as { sql: string }).sql, /'during_program'/);
    assert.ok(!db.prepare(`SELECT 1 FROM sqlite_master WHERE name = 'dreams_new'`).get());
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    assert.equal(db.pragma('foreign_keys', { simple: true }), 1);
    // The new horizon is allowed; an unknown one still is not; the guards and links still hold.
    db.prepare(`INSERT INTO dreams (id, dreamer_id, title, horizon, created_at, updated_at) VALUES (904, 7, 'Twelve books', 'during_program', ?, ?)`).run(t(9), t(9));
    assert.throws(() => db.prepare(`INSERT INTO dreams (dreamer_id, title, horizon, created_at, updated_at) VALUES (7, 'x', 'next_week', ?, ?)`).run(t(9), t(9)), /CHECK/);
    assert.throws(() => db.prepare(`INSERT INTO actions (id, dreamer_id, title, dream_id, is_private, created_by, created_at, updated_at) VALUES (1102, 7, 'x', 903, 0, 2, ?, ?)`).run(t(9), t(9)), /shared row under a private dream/);
    assert.throws(() => db.prepare('UPDATE dreams SET is_private = 1 WHERE id = 901').run(), /shared row under a private dream/);
    assert.throws(() => db.prepare('DELETE FROM dreams WHERE id = 901').run(), /FOREIGN KEY/);
    const after = dump(db);
    db.close();
    // Starting again changes nothing and writes no second copy.
    const again = openDatabase(file);
    assert.deepEqual(dump(again), after);
    assert.equal(fs.readdirSync(dir).filter((f) => f.includes('.before-during-program-')).length, 1);
    again.close();
  } finally {
    if (prevSkip === undefined) delete process.env.DC_SKIP_MIGRATION_BACKUP; else process.env.DC_SKIP_MIGRATION_BACKUP = prevSkip;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/* ---------- create and edit ---------- */

test('a dreamer adds as many dreams as they like; nothing is overwritten', async () => {
  const lena = await as('lena@dreamcoach.demo');
  const start = (await lena.get('/dreamers/me/dreams')).body;
  assert.equal(start.length, 4);
  const titles = ['Fifth', 'Sixth', 'Seventh', 'Eighth', 'Ninth'];
  for (const title of titles) assert.equal((await lena.post('/dreamers/me/dreams', { title: `  ${title}  ` })).status, 201);
  const list = (await lena.get('/dreamers/me/dreams')).body;
  assert.deepEqual(list.map((d: any) => d.title), [...start.map((d: any) => d.title), ...titles], 'new dreams follow the existing ones, in the order they were added');
  assert.deepEqual(list.slice(0, 4), start, 'the existing dreams are exactly as they were');
  const fifth = list[4];
  assert.deepEqual(
    { ...fifth, id: 0, createdAt: '', updatedAt: '', lastActivityAt: '' },
    {
      id: 0, dreamerId: lena.dreamerId, title: 'Fifth', description: '', horizon: null, targetMonth: null, timeframe: 'someday', lifeArea: null, status: 'active', isFocus: false, isPrivate: false,
      progress: null, progressAt: null, previousProgress: null, achievedAt: null, createdAt: '', updatedAt: '', lastActivityAt: '', activeActions: 0,
      createdBy: { id: fifth.createdBy.id, name: 'Lena Hoffmann', role: 'dreamer' },
    },
  );
  assert.ok(fifth.id > 1_000_000, 'new dreams get random ids');
  assert.ok(!('sort_order' in fifth) && !('sortOrder' in fifth) && !('slot' in fifth));
  assert.equal(fifth.lastActivityAt, fifth.updatedAt);

  // Validation, in plain words.
  for (const [body, message] of [
    [{}, /needs a title/], [{ title: '   ' }, /needs a title/], [{ title: 'x'.repeat(201) }, /200/],
    [{ title: 'T', targetMonth: '2027-13' }, /month/i], [{ title: 'T', horizon: 'soon' }, /timeframe/i], [{ title: 'T', lifeArea: 'gardening' }, /life area/i],
    [{ title: 'T', targetMonth: monthsAhead(6), horizon: 'within_year' }, /not both/],
  ] as const) {
    const r = await lena.post('/dreamers/me/dreams', body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.equal(r.body.code, 'invalid');
    assert.match(r.body.error, message);
  }
  assert.equal((await lena.get('/dreamers/me/dreams')).body.length, 9, 'a refused dream is not saved');
});

test('timeline: a month or a rough timeframe, never both; the timeframe is derived', async () => {
  const lena = await as('lena@dreamcoach.demo');
  const made = (await lena.post('/dreamers/me/dreams', { title: 'Timeline dream', horizon: 'years_1_3', lifeArea: 'adventure', description: ' Why it matters. ' })).body;
  assert.deepEqual([made.horizon, made.targetMonth, made.timeframe, made.lifeArea, made.description], ['years_1_3', null, 'years_1_3', 'adventure', 'Why it matters.']);
  const patch = async (body: unknown) => (await lena.patch(`/dreamers/me/dreams/${made.id}`, body)).body;
  // A month clears the horizon; the derived timeframe follows how far away it is.
  for (const [n, timeframe] of [[6, 'within_year'], [13, 'years_1_3'], [40, 'years_3_5'], [70, 'years_5_plus'], [-3, 'within_year']] as const) {
    const d = await patch({ targetMonth: monthsAhead(n) });
    assert.deepEqual([d.targetMonth, d.horizon, d.timeframe], [monthsAhead(n), null, timeframe], `${n} months away`);
  }
  // A horizon clears the month.
  let d = await patch({ horizon: 'years_5_plus' });
  assert.deepEqual([d.targetMonth, d.horizon, d.timeframe], [null, 'years_5_plus', 'years_5_plus']);
  // Clearing only the one that is not set changes nothing; clearing both means Someday.
  d = await patch({ targetMonth: null });
  assert.deepEqual([d.targetMonth, d.horizon], [null, 'years_5_plus']);
  d = await patch({ targetMonth: null, horizon: null });
  assert.deepEqual([d.targetMonth, d.horizon, d.timeframe], [null, null, 'someday']);
  const both = await lena.patch(`/dreamers/me/dreams/${made.id}`, { targetMonth: monthsAhead(3), horizon: 'within_year' });
  assert.deepEqual([both.status, both.body.code], [400, 'invalid']);
  assert.equal((await lena.patch(`/dreamers/me/dreams/${made.id}`, { targetMonth: '2027-1' })).status, 400);
  assert.equal((await lena.patch(`/dreamers/me/dreams/${made.id}`, { lifeArea: 'nope' })).status, 400);
  assert.equal((await lena.patch(`/dreamers/me/dreams/${made.id}`, { title: ' ' })).status, 400);
  assert.equal((await lena.patch(`/dreamers/me/dreams/${made.id}`, { status: 'achieved' })).status, 400, 'achieved is derived, never set');
  d = await patch({ lifeArea: null, title: 'Renamed', description: '' });
  assert.deepEqual([d.lifeArea, d.title, d.description], [null, 'Renamed', '']);
  // An empty patch returns the dream unchanged, updated_at included.
  assert.deepEqual(await patch({}), d);
  assert.equal((await lena.patch('/dreamers/me/dreams/999999', { title: 'x' })).status, 404);
  assert.equal((await lena.patch('/dreamers/me/dreams/abc', { title: 'x' })).status, 404);
});

test('"recently updated" follows edits, progress and entries in the dream’s journal', async () => {
  const theo = await as('theo@dreamcoach.demo');
  const d = (await theo.post('/dreamers/me/dreams', { title: 'Activity dream' })).body;
  const read = async () => (await theo.get('/dreamers/me/dreams')).body.find((x: any) => x.id === d.id);
  const wait = () => new Promise((r) => setTimeout(r, 5));
  await wait();
  await theo.post('/dreamers/me/journal', { body: 'A first note.', dreamId: d.id });
  const afterNote = await read();
  assert.ok(afterNote.lastActivityAt > d.lastActivityAt, 'a new note moves it');
  assert.equal(afterNote.updatedAt, d.updatedAt, 'but the dream itself was not edited');
  await wait();
  await theo.post('/dreamers/me/check-ins', { progress: [{ dreamId: d.id, value: 20 }] });
  const afterProgress = await read();
  assert.ok(afterProgress.lastActivityAt > afterNote.lastActivityAt, 'a progress update moves it');
  assert.equal(afterProgress.progress, 20);
  await wait();
  const edited = (await theo.patch(`/dreamers/me/dreams/${d.id}`, { description: 'Now with a why.' })).body;
  assert.ok(edited.updatedAt > d.updatedAt);
  assert.equal(edited.lastActivityAt, edited.updatedAt);
});

test('every list of dreams comes shortest term first: During the program, then by month within a timeframe, Someday last', async () => {
  const tamsin = await as('tamsin@dreamcoach.demo');
  const add = async (title: string, timeline: Record<string, string>) => (await tamsin.post('/dreamers/me/dreams', { title, ...timeline })).body;
  await add('T someday', {});
  await add('T five plus', { horizon: 'years_5_plus' });
  await add('T year, no month', { horizon: 'within_year' });
  await add('T in three months', { targetMonth: monthsAhead(3) });
  await add('T in two years', { targetMonth: monthsAhead(24) });
  await add('T one to three', { horizon: 'years_1_3' });
  await add('T in one month', { targetMonth: monthsAhead(1) });
  await add('T program', { horizon: 'during_program' });
  const mine = (await tamsin.get('/dreamers/me/dreams')).body.filter((d: any) => d.title.startsWith('T '));
  assert.deepEqual(mine.map((d: any) => d.title), ['T program', 'T in one month', 'T in three months', 'T year, no month', 'T in two years', 'T one to three', 'T five plus', 'T someday']);
  const all = (await tamsin.get('/dreamers/me/dreams')).body;
  assert.deepEqual(all.map((d: any) => d.id), sortByTimeline(all).map((d: any) => d.id), 'the server order is the client order');
  // Staff, the session grid and the export read the same order.
  const maya = await as('maya@dreamcoach.demo');
  assert.deepEqual((await maya.get(`/dreamers/${tamsin.dreamerId}/dreams`)).body.map((d: any) => d.id), all.map((d: any) => d.id));
  const grid = (await maya.get(`/dreamers/${tamsin.dreamerId}/grid`)).body;
  assert.deepEqual(grid.dreams.map((d: any) => d.id), all.filter((d: any) => d.isFocus).map((d: any) => d.id));
  assert.equal(grid.dreams[0].timeframe, 'during_program', 'the program dream leads the session');
});

/* ---------- focus ---------- */

test('focus dreams: up to four, shared and active only', async () => {
  const hana = await as('hana@dreamcoach.demo');
  const focusCount = async () => (await hana.get('/dreamers/me/dreams')).body.filter((d: any) => d.isFocus).length;
  assert.equal(MAX_FOCUS_DREAMS, 4);
  assert.equal(await focusCount(), 4, 'the four dreams of the programme start as the focus dreams, the most there can be');
  const fifth = await hana.post('/dreamers/me/dreams', { title: 'Focus five', isFocus: true });
  assert.deepEqual([fifth.status, fifth.body.code], [409, 'focus_full']);
  assert.match(fifth.body.error, /up to 4 focus dreams/);
  assert.ok(!(await hana.get('/dreamers/me/dreams')).body.some((d: any) => d.title === 'Focus five'), 'a refused dream is not saved');
  const other = (await hana.post('/dreamers/me/dreams', { title: 'Not in focus' })).body;
  const full = await hana.patch(`/dreamers/me/dreams/${other.id}`, { isFocus: true });
  assert.deepEqual([full.status, full.body.code], [409, 'focus_full']);
  // Re-sending focus on a dream already in focus is fine at the limit.
  const inFocus = (await hana.get('/dreamers/me/dreams')).body.filter((d: any) => d.isFocus);
  assert.equal((await hana.patch(`/dreamers/me/dreams/${inFocus[0].id}`, { isFocus: true })).status, 200);
  // Taking one out makes room for one more, and no more.
  assert.equal((await hana.patch(`/dreamers/me/dreams/${inFocus[3].id}`, { isFocus: false })).body.isFocus, false);
  const fourth = await hana.post('/dreamers/me/dreams', { title: 'Focus four', isFocus: true });
  assert.deepEqual([fourth.status, fourth.body.isFocus], [201, true]);
  assert.equal(await focusCount(), MAX_FOCUS_DREAMS);
  assert.equal((await hana.post('/dreamers/me/dreams', { title: 'Focus five again', isFocus: true })).status, 409);
  // On hold and let go take a dream out of focus, and make room.
  const held = (await hana.patch(`/dreamers/me/dreams/${fourth.body.id}`, { status: 'on_hold' })).body;
  assert.deepEqual([held.status, held.isFocus], ['on_hold', false]);
  assert.equal((await hana.patch(`/dreamers/me/dreams/${other.id}`, { isFocus: true })).body.isFocus, true);
  const gone = (await hana.patch(`/dreamers/me/dreams/${other.id}`, { status: 'let_go' })).body;
  assert.deepEqual([gone.status, gone.isFocus], ['let_go', false]);
  const fifthBody = fourth.body;
  // A dream that is on hold cannot be put in focus until it is active again.
  const notActive = await hana.patch(`/dreamers/me/dreams/${fifthBody.id}`, { isFocus: true });
  assert.deepEqual([notActive.status, notActive.body.code], [409, 'not_active']);
  const back = (await hana.patch(`/dreamers/me/dreams/${fifthBody.id}`, { status: 'active', isFocus: true })).body;
  assert.deepEqual([back.status, back.isFocus], ['active', true]);
  // Only me and focus do not go together.
  await unlock(hana);
  const priv = await hana.post('/dreamers/me/dreams', { title: 'Private focus', isFocus: true, isPrivate: true });
  assert.deepEqual([priv.status, priv.body.code], [409, 'dream_private']);
  const mine = (await hana.post('/dreamers/me/dreams', { title: 'Just mine', isPrivate: true })).body;
  const onPrivate = await hana.patch(`/dreamers/me/dreams/${mine.id}`, { isFocus: true });
  assert.deepEqual([onPrivate.status, onPrivate.body.code], [409, 'dream_private']);
  assert.match(onPrivate.body.error, /needs to be shared/);
});

test('a dreamer who had five or six focus dreams before the limit came down to four keeps them; another waits until fewer than four', async () => {
  const victor = await as('victor@dreamcoach.demo');
  const extra = [];
  for (const title of ['Older focus five', 'Older focus six']) extra.push((await victor.post('/dreamers/me/dreams', { title })).body);
  // Written straight into the database, as an older release allowed.
  s.db.prepare(`UPDATE dreams SET is_focus = 1 WHERE id IN (${extra.map((d) => d.id).join(',')})`).run();
  const focus = async () => (await victor.get('/dreamers/me/dreams')).body.filter((d: any) => d.isFocus);
  assert.equal((await focus()).length, 6, 'nothing is taken out of focus on its own');
  const more = await victor.post('/dreamers/me/dreams', { title: 'One more', isFocus: true });
  assert.deepEqual([more.status, more.body.code], [409, 'focus_full']);
  assert.equal(more.body.error, 'There are 6 focus dreams; up to 4 from now on. Take one out of focus to add another.');
  // Re-saving a dream that is already in focus still works.
  assert.equal((await victor.patch(`/dreamers/me/dreams/${extra[0].id}`, { isFocus: true, title: 'Older focus five, renamed' })).status, 200);
  // Taking dreams out of focus works one at a time; another can be added once there are fewer than four.
  for (const d of (await focus()).slice(0, 2)) assert.equal((await victor.patch(`/dreamers/me/dreams/${d.id}`, { isFocus: false })).status, 200);
  assert.equal((await victor.post('/dreamers/me/dreams', { title: 'Still waiting', isFocus: true })).status, 409);
  assert.equal((await victor.patch(`/dreamers/me/dreams/${(await focus())[0].id}`, { isFocus: false })).status, 200);
  assert.deepEqual((await victor.post('/dreamers/me/dreams', { title: 'Room again', isFocus: true })).body.isFocus, true);
  assert.equal((await focus()).length, 4);
});

/* ---------- status ---------- */

test('"Living it" is a shared 100% update: it sets the status, and removing it brings the dream back', async () => {
  const theo = await as('theo@dreamcoach.demo');
  const d = (await theo.post('/dreamers/me/dreams', { title: 'Lived dream', horizon: 'within_year' })).body;
  const read = async () => (await theo.get('/dreamers/me/dreams')).body.find((x: any) => x.id === d.id);
  const when = new Date(Date.now() - 86400000).toISOString();
  const ci = await theo.post('/dreamers/me/check-ins', { occurredAt: when, progress: [{ dreamId: d.id, value: 100, note: 'We did it.' }] });
  assert.equal(ci.status, 201);
  let now = await read();
  assert.deepEqual([now.status, now.achievedAt, now.progress], ['achieved', when, 100]);
  assert.equal(now.updatedAt, d.updatedAt, 'a derived badge is not an edit of the dream');
  // Status cannot be changed while it is marked as lived.
  const refused = await theo.patch(`/dreamers/me/dreams/${d.id}`, { status: 'on_hold' });
  assert.deepEqual([refused.status, refused.body.code], [409, 'achieved']);
  assert.match(refused.body.error, /marked as lived/);
  // Other edits are still fine.
  assert.equal((await theo.patch(`/dreamers/me/dreams/${d.id}`, { lifeArea: 'adventure' })).status, 200);
  // Changing the 100% update takes the badge away again.
  const pid = ci.body.progress[0].id;
  await theo.patch(`/dreamers/me/progress/${pid}`, { value: 90 });
  now = await read();
  assert.deepEqual([now.status, now.achievedAt], ['active', null]);
  assert.equal((await theo.patch(`/dreamers/me/dreams/${d.id}`, { status: 'let_go' })).body.status, 'let_go');
  assert.equal((await theo.patch(`/dreamers/me/dreams/${d.id}`, { status: 'active' })).body.status, 'active');
  // A coach sees the same status.
  await theo.patch(`/dreamers/me/progress/${pid}`, { value: 100 });
  const priya = await as('priya@dreamcoach.demo');
  assert.equal((await priya.get(`/dreamers/${theo.dreamerId}/dreams`)).body.find((x: any) => x.id === d.id).status, 'achieved');
});

/* ---------- delete ---------- */

test('a dream can be removed only while it has no history; otherwise it can be let go', async () => {
  const owen = await as('owen@dreamcoach.demo');
  const maya = await as('maya@dreamcoach.demo');
  const make = async (title: string) => (await owen.post('/dreamers/me/dreams', { title })).body.id as number;
  const empty = await make('Empty dream');
  assert.equal((await maya.del(`/dreamers/${owen.dreamerId}/dreams/${empty}`)).status, 403, 'only the dreamer removes a dream');
  assert.deepEqual((await owen.del(`/dreamers/me/dreams/${empty}`)).body, { ok: true });
  assert.ok(!(await owen.get('/dreamers/me/dreams')).body.some((d: any) => d.id === empty));
  assert.equal((await owen.del(`/dreamers/me/dreams/${empty}`)).status, 404);

  const withProgress = await make('Has progress');
  await owen.post('/dreamers/me/check-ins', { progress: [{ dreamId: withProgress, value: 5 }] });
  const withNote = await make('Has a note');
  await owen.post('/dreamers/me/journal', { body: 'A note.', dreamId: withNote });
  const withAction = await make('Has an action');
  await owen.post('/dreamers/me/actions', { title: 'A step', dreamId: withAction });
  const withPrivate = await make('Has a private note');
  await owen.post('/dreamers/me/journal', { body: 'Hidden.', dreamId: withPrivate, isPrivate: true });
  for (const id of [withProgress, withNote, withAction, withPrivate]) {
    const r = await owen.del(`/dreamers/me/dreams/${id}`);
    assert.deepEqual([r.status, r.body.code], [409, 'has_history']);
    assert.match(r.body.error, /let it go instead/);
  }
  assert.equal((await owen.patch(`/dreamers/me/dreams/${withNote}`, { status: 'let_go' })).body.status, 'let_go');
  // The four original dreams have history too.
  const first = (await owen.get('/dreamers/me/dreams')).body[0];
  assert.equal((await owen.del(`/dreamers/me/dreams/${first.id}`)).status, 409);
});

/* ---------- staff, other coaches, other realms ---------- */

test('staff add and edit shared dreams; other coaches and the other realm get 404', async () => {
  const grace = await as('grace@dreamcoach.demo');
  const priya = await as('priya@dreamcoach.demo'); // Grace's coach
  const daniel = await as('daniel@dreamcoach.demo'); // someone else's coach
  const director = await as('director@dreamcoach.demo');
  const id = grace.dreamerId;

  // Grace has four focus dreams, the most there can be: her coach makes room first.
  const graceFocus = (await priya.get(`/dreamers/${id}/dreams`)).body.filter((d: any) => d.isFocus);
  assert.equal(graceFocus.length, 4);
  assert.equal((await priya.post(`/dreamers/${id}/dreams`, { title: 'No room yet', isFocus: true })).body.code, 'focus_full');
  assert.equal((await priya.patch(`/dreamers/${id}/dreams/${graceFocus[3].id}`, { isFocus: false })).body.isFocus, false, 'staff can take a dream out of focus');
  const made = await priya.post(`/dreamers/${id}/dreams`, { title: 'Added in a first session', horizon: 'within_year', isFocus: true });
  assert.equal(made.status, 201);
  assert.deepEqual([made.body.createdBy.name, made.body.createdBy.role, made.body.isFocus, made.body.isPrivate], ['Priya Raman', 'coach', true, false]);
  assert.ok(!('progressIsPrivate' in made.body), 'staff never get owner-only markers');
  assert.ok((await grace.get('/dreamers/me/dreams')).body.some((d: any) => d.id === made.body.id), 'the dreamer sees it');
  const edited = await priya.patch(`/dreamers/${id}/dreams/${made.body.id}`, { title: 'Renamed by the coach', lifeArea: 'work', status: 'on_hold' });
  assert.deepEqual([edited.status, edited.body.title, edited.body.lifeArea, edited.body.status, edited.body.isFocus], [200, 'Renamed by the coach', 'work', 'on_hold', false]);
  assert.equal((await director.patch(`/dreamers/${id}/dreams/${made.body.id}`, { status: 'active', isFocus: true })).body.isFocus, true, 'the Director may too');

  // Only the dreamer chooses Only me.
  for (const r of [
    await priya.post(`/dreamers/${id}/dreams`, { title: 'Sneaky', isPrivate: true }),
    await priya.patch(`/dreamers/${id}/dreams/${made.body.id}`, { isPrivate: true }),
    await priya.patch(`/dreamers/${id}/dreams/${made.body.id}`, { isPrivate: false, restoreShared: true }),
    await director.patch(`/dreamers/${id}/dreams/${made.body.id}`, { isPrivate: true }),
    await priya.del(`/dreamers/${id}/dreams/${made.body.id}`),
  ]) assert.deepEqual([r.status, r.body.code], [403, 'forbidden']);
  assert.ok(!(await grace.get('/dreamers/me/dreams')).body.some((d: any) => d.title === 'Sneaky'));

  // A coach who is not theirs, and nobody signed in.
  for (const r of [
    await daniel.get(`/dreamers/${id}/dreams`), await daniel.post(`/dreamers/${id}/dreams`, { title: 'x' }), await daniel.patch(`/dreamers/${id}/dreams/${made.body.id}`, { title: 'x' }),
    await daniel.del(`/dreamers/${id}/dreams/${made.body.id}`), await daniel.get(`/dreamers/${id}/dreams/${made.body.id}/history`),
  ]) assert.deepEqual([r.status, r.body.code], [404, 'not_found']);
  const nobody = new Client(s.base);
  for (const r of [await nobody.get(`/dreamers/${id}/dreams`), await nobody.post(`/dreamers/${id}/dreams`, { title: 'x' }), await nobody.del(`/dreamers/${id}/dreams/${made.body.id}`)]) assert.equal(r.status, 401);
  // Another dreamer cannot reach it either, and a dream id from another dreamer is not found under their own.
  const theo = await as('theo@dreamcoach.demo');
  assert.equal((await theo.get(`/dreamers/${id}/dreams`)).status, 404);
  assert.equal((await theo.patch(`/dreamers/me/dreams/${made.body.id}`, { title: 'x' })).status, 404);
  assert.equal((await theo.del(`/dreamers/me/dreams/${made.body.id}`)).status, 404);
  assert.equal((await theo.get(`/dreamers/me/dreams/${made.body.id}/history`)).status, 404);

  // Realms: a real Director and a real dreamer, next to the sample people.
  const pw = hashPassword('a-good-password');
  const insert = s.db.prepare(`INSERT INTO users (email, password_hash, name, role, created_at, views, is_demo) VALUES (?, ?, ?, ?, ?, ?, 0)`);
  const now = new Date().toISOString();
  insert.run('real-director@example.org', pw, 'Real Director', 'director', now, '["director","admin"]');
  const realUser = Number(insert.run('real-dreamer@example.org', pw, 'Real Dreamer', 'dreamer', now, '["dreamer"]').lastInsertRowid);
  const realDreamerId = ensureDreamerProfile(s.db, realUser, false);
  const realDirector = await as('real-director@example.org', 'a-good-password');
  const realDreamer = await as('real-dreamer@example.org', 'a-good-password');
  assert.deepEqual((await realDreamer.get('/dreamers/me/dreams')).body, [], 'a new dreamer starts with an empty Dream Journal');
  const realDream = (await realDreamer.post('/dreamers/me/dreams', { title: 'A real dream' })).body;
  assert.equal((await realDirector.get(`/dreamers/${realDreamerId}/dreams`)).body.length, 1);
  for (const r of [
    await director.get(`/dreamers/${realDreamerId}/dreams`), await director.post(`/dreamers/${realDreamerId}/dreams`, { title: 'x' }),
    await director.patch(`/dreamers/${realDreamerId}/dreams/${realDream.id}`, { title: 'x' }), await director.get(`/dreamers/${realDreamerId}/dreams/${realDream.id}/history`),
    await realDirector.get(`/dreamers/${id}/dreams`), await realDirector.post(`/dreamers/${id}/dreams`, { title: 'x' }),
    await realDirector.patch(`/dreamers/${id}/dreams/${made.body.id}`, { title: 'x' }), await realDirector.del(`/dreamers/${id}/dreams/${made.body.id}`),
  ]) assert.deepEqual([r.status, r.body.code], [404, 'not_found']);
  assert.equal((await realDreamer.get('/dreamers/me/dreams')).body[0].title, 'A real dream');
  // The sample Director's exports hold no real dream, and the real Director's no sample one.
  assert.ok(!(await (await loginAsAdmin(s.base, 'director@dreamcoach.demo')).get('/admin/data/exports/dreams.csv')).body.includes('A real dream'));
  const realCsv = (await (await loginAsAdmin(s.base, 'real-director@example.org', 'a-good-password')).get('/admin/data/exports/dreams.csv')).body as string;
  assert.ok(realCsv.includes('A real dream') && !realCsv.includes('Renamed by the coach'));
});

/* ---------- entries ---------- */

test('milestones belong to a dream and show in its journal with the notes', async () => {
  const sam = await as('sam@dreamcoach.demo');
  const director = await as('director@dreamcoach.demo'); // Sam's coach
  const dream = (await sam.get('/dreamers/me/dreams')).body[0];
  const orphan = await sam.post('/dreamers/me/journal', { body: 'A milestone with no dream.', kind: 'milestone' });
  assert.deepEqual([orphan.status, orphan.body.code, orphan.body.error], [400, 'invalid', 'A milestone belongs to a dream.']);
  assert.equal((await sam.post('/dreamers/me/journal', { body: 'x', kind: 'party', dreamId: dream.id })).status, 400);
  const lastWeek = new Date(Date.now() - 7 * 86400000).toISOString();
  const milestone = await sam.post('/dreamers/me/journal', { body: 'First site fully on the new schedule.', kind: 'milestone', dreamId: dream.id, occurredAt: lastWeek });
  assert.deepEqual([milestone.status, milestone.body.kind, milestone.body.dreamId, milestone.body.occurredAt], [201, 'milestone', dream.id, lastWeek]);
  const note = (await sam.post('/dreamers/me/journal', { body: 'A plain note on the dream.', dreamId: dream.id })).body;
  assert.equal(note.kind, 'note');
  await unlock(sam);
  const secret = (await sam.post('/dreamers/me/journal', { body: 'A private milestone.', kind: 'milestone', dreamId: dream.id, isPrivate: true })).body;
  assert.deepEqual([secret.kind, secret.isPrivate], ['milestone', true]);

  const kinds = (h: any) => h.reflections.filter((j: any) => [milestone.body.id, note.id, secret.id].includes(j.id)).map((j: any) => [j.body, j.kind]).sort();
  assert.deepEqual(kinds((await sam.get(`/dreamers/me/dreams/${dream.id}/history`)).body), [['A plain note on the dream.', 'note'], ['A private milestone.', 'milestone'], ['First site fully on the new schedule.', 'milestone']]);
  assert.deepEqual(kinds((await director.get(`/dreamers/${sam.dreamerId}/dreams/${dream.id}/history`)).body), [['A plain note on the dream.', 'note'], ['First site fully on the new schedule.', 'milestone']], 'staff see the shared ones only');
  // Kind travels with the entry everywhere it is listed.
  assert.equal((await sam.get('/dreamers/me/journal')).body.find((j: any) => j.id === milestone.body.id).kind, 'milestone');
  assert.equal((await sam.get('/dreamers/me/timeline')).body.find((i: any) => i.kind === 'journal' && i.item.id === milestone.body.id).item.kind, 'milestone');
  assert.ok((await (await loginAsAdmin(s.base, 'director@dreamcoach.demo')).get('/admin/data/exports/reflections.csv')).body.includes('Milestone,First site fully on the new schedule.'));

  // A note can become a milestone and back; a milestone whose dream is cleared becomes a note.
  assert.equal((await sam.patch(`/dreamers/me/journal/${note.id}`, { kind: 'milestone' })).body.kind, 'milestone');
  assert.equal((await sam.patch(`/dreamers/me/journal/${note.id}`, { kind: 'note' })).body.kind, 'note');
  const cleared = (await sam.patch(`/dreamers/me/journal/${milestone.body.id}`, { dreamId: null })).body;
  assert.deepEqual([cleared.kind, cleared.dreamId], ['note', null]);
  const untagged = await sam.patch(`/dreamers/me/journal/${milestone.body.id}`, { kind: 'milestone' });
  assert.deepEqual([untagged.status, untagged.body.error], [400, 'A milestone belongs to a dream.']);
  // Staff write journal entries only inside a session they run (unchanged), milestone or not.
  assert.equal((await director.post(`/dreamers/${sam.dreamerId}/journal`, { body: 'x', kind: 'milestone', dreamId: dream.id })).status, 403);
});

test('a check-in can carry progress on many dreams at once', async () => {
  const lena = await as('lena@dreamcoach.demo');
  const dreams = (await lena.get('/dreamers/me/dreams')).body;
  assert.ok(dreams.length > 4);
  const ci = await lena.post('/dreamers/me/check-ins', { progress: dreams.map((d: any, i: number) => ({ dreamId: d.id, value: 10 + i })) });
  assert.equal(ci.status, 201);
  assert.deepEqual(ci.body.progress.map((p: any) => p.dreamId), dreams.map((d: any) => d.id), 'entries of one check-in keep the order of the dreams');
  const tooMany = await lena.post('/dreamers/me/check-ins', { progress: Array.from({ length: 51 }, () => ({ dreamId: dreams[0].id, value: 1 })) });
  assert.equal(tooMany.status, 400);
  const unknown = await lena.post('/dreamers/me/check-ins', { progress: [{ dreamId: 424242, value: 1 }] });
  assert.deepEqual([unknown.status, unknown.body.error], [400, 'Unknown dream.']);
});

/* ---------- staff views with any number of dreams ---------- */

test('the session grid shows focus dreams, and keeps a dream that left focus while it holds a session value', async () => {
  const darnell = await as('darnell@dreamcoach.demo');
  const daniel = await as('daniel@dreamcoach.demo');
  const id = darnell.dreamerId;
  const all = (await daniel.get(`/dreamers/${id}/dreams`)).body;
  const focus = all.filter((d: any) => d.isFocus);
  assert.equal(focus.length, 4);
  assert.ok(all.length > 4, 'Darnell has dreams beyond the focus four');
  const gridIds = async (c: Client = daniel) => (await c.get(`/dreamers/${id}/grid`)).body.dreams.map((d: any) => d.id);
  assert.deepEqual(await gridIds(), focus.map((d: any) => d.id), 'only focus dreams, in order');
  const grid = (await daniel.get(`/dreamers/${id}/grid`)).body;
  assert.deepEqual(Object.keys(grid.dreams[0]).sort(), ['achievedAt', 'horizon', 'id', 'isFocus', 'status', 'targetMonth', 'timeframe', 'title']);

  // A value recorded in a session for a dream outside focus adds its row, tagged as not in focus.
  const other = all.find((d: any) => !d.isFocus);
  const sid = (await daniel.post(`/dreamers/${id}/sessions`, {})).body.id;
  assert.equal((await daniel.put(`/dreamers/${id}/sessions/${sid}/progress`, { dreamId: other.id, value: 45 })).status, 200);
  assert.deepEqual(await gridIds(), [...focus.map((d: any) => d.id), other.id]);
  assert.equal((await daniel.get(`/dreamers/${id}/grid`)).body.dreams.at(-1).isFocus, false);
  // Taking a focus dream out of focus keeps its row (it has session values) after the focus dreams.
  const second = focus[1];
  assert.equal((await daniel.patch(`/dreamers/${id}/dreams/${second.id}`, { isFocus: false })).body.isFocus, false);
  assert.deepEqual(await gridIds(), [focus[0].id, focus[2].id, focus[3].id, second.id, other.id]);
  assert.deepEqual(await gridIds(darnell), await gridIds(), 'the dreamer sees the same rows');
  // Clearing the only session value of a dream outside focus removes its row again.
  await daniel.put(`/dreamers/${id}/sessions/${sid}/progress`, { dreamId: other.id, value: null });
  assert.deepEqual(await gridIds(), [focus[0].id, focus[2].id, focus[3].id, second.id]);
  // An id that is not this dreamer's dream is refused.
  const unknown = await daniel.put(`/dreamers/${id}/sessions/${sid}/progress`, { dreamId: 1, value: 10 });
  assert.equal(unknown.status, all.some((d: any) => d.id === 1) ? 200 : 400);
  assert.deepEqual((await daniel.put(`/dreamers/${id}/sessions/${sid}/progress`, { dreamId: 987654321, value: 10 })).body, { error: 'Unknown dream.', code: 'invalid' });
});

test('dream progress averages are over focus dreams; every shared dream counts when achieved', async () => {
  const sam = await as('sam@dreamcoach.demo');
  const director = await as('director@dreamcoach.demo');
  const row = async () => (await director.get('/director/dreamers')).body.find((r: any) => r.dreamer.id === sam.dreamerId);
  const totals = async () => (await director.get('/director/overview')).body.totals;
  const [row0, totals0] = [await row(), await totals()];
  const achieved0 = row0.snapshot.dreams.filter((d: any) => d.achievedAt).length;
  // A dream outside focus, however far along, does not move the average.
  const extra = (await sam.post('/dreamers/me/dreams', { title: 'Outside focus' })).body;
  await sam.post('/dreamers/me/check-ins', { progress: [{ dreamId: extra.id, value: 95 }] });
  assert.equal((await row()).dreamAverage, row0.dreamAverage);
  assert.equal((await totals()).avgDreamProgress, totals0.avgDreamProgress);
  assert.equal((await totals()).dreamsAchieved, totals0.dreamsAchieved);
  // Achieving it counts, in or out of focus.
  await sam.post('/dreamers/me/check-ins', { progress: [{ dreamId: extra.id, value: 100 }] });
  assert.equal((await row()).snapshot.dreams.filter((d: any) => d.achievedAt).length, achieved0 + 1);
  assert.equal((await totals()).dreamsAchieved, totals0.dreamsAchieved + 1);
  assert.equal((await row()).dreamAverage, row0.dreamAverage);
  // Putting it in focus (in place of one of the four) brings it into the average.
  const samFocus = (await sam.get('/dreamers/me/dreams')).body.filter((d: any) => d.isFocus);
  assert.equal((await sam.patch(`/dreamers/me/dreams/${extra.id}`, { isFocus: true })).body.code, 'focus_full', 'four is the most');
  await sam.patch(`/dreamers/me/dreams/${samFocus[3].id}`, { isFocus: false });
  assert.equal((await sam.patch(`/dreamers/me/dreams/${extra.id}`, { isFocus: true })).body.isFocus, true);
  const focusValues = (await row()).snapshot.dreams.filter((d: any) => d.isFocus && d.progress != null).map((d: any) => d.progress);
  assert.equal(focusValues.length, 4);
  assert.ok((await row()).snapshot.dreams.some((d: any) => d.id === extra.id && d.isFocus));
  assert.equal((await row()).dreamAverage, Math.round((focusValues.reduce((a: number, b: number) => a + b, 0) / focusValues.length) * 10) / 10);
});

/* ---------- exports and demo data ---------- */

test('the dreams export lists every shared dream with its timeline, status and focus', async () => {
  const director = await as('director@dreamcoach.demo');
  const sets = (await (await loginAsAdmin(s.base, 'director@dreamcoach.demo')).get('/admin/data/exports')).body;
  const dreams = sets.find((d: any) => d.key === 'dreams');
  assert.deepEqual(dreams.columns.map((c: any) => c.key), ['dreamer', 'email', 'orgs', 'title', 'description', 'timeline', 'target_month', 'life_area', 'status', 'focus', 'progress', 'progress_at', 'achieved_at', 'created_at']);
  assert.ok(!sets.find((d: any) => d.key === 'progress').columns.some((c: any) => c.key === 'slot'));
  assert.deepEqual(sets.find((d: any) => d.key === 'sessions').columns.filter((c: any) => c.key.startsWith('dream_')).map((c: any) => c.label), [1, 2, 3, 4].map((n) => `Focus dream ${n} %`));
  const csv = ((await (await loginAsAdmin(s.base, 'director@dreamcoach.demo')).get('/admin/data/exports/dreams.csv?columns=dreamer,title,timeline,life_area,status,focus')).body as string).replace('﻿', '').split('\r\n');
  assert.ok(csv.includes('Marcus Bell,Coach my daughter’s softball team for a season,Within a year,Family & relationships,Living it,no'));
  assert.ok(csv.includes('Alicia Moreno,Become a landlord,5+ years or lifetime,Money & home,Let go,no'));
  assert.ok(csv.includes('Alicia Moreno,Foster a rescue dog,Someday,Family & relationships,Active,no'));
  assert.ok(csv.includes('Alicia Moreno,Read twelve books during the program,During the program,Learning & growth,Active,yes'));
  // Each dreamer's dreams come shortest term first: During the program, then the dated ones, …, Someday last.
  const alicias = csv.filter((l) => l.startsWith('Alicia Moreno,')).map((l) => l.split(',')[2]);
  assert.equal(alicias[0], 'During the program');
  assert.equal(alicias[alicias.length - 1], 'Someday');
  assert.ok(csv.some((line) => /^Alicia Moreno,Run the Riverfront Half Marathon,By [A-Z][a-z]{2} \d{4},Health & energy,Active,yes$/.test(line)), csv.find((l) => l.includes('Riverfront')));
  assert.ok(!csv.some((line) => line.includes('Start my own events business')), 'an Only-me dream is never exported');
});

test('demo data: dreams beyond the focus four, and Only-me dreams hold nothing shared', async () => {
  const alicia = await as('alicia@dreamcoach.demo');
  const hidden = (await alicia.get('/dreamers/me/dreams')).body;
  assert.equal(hidden.filter((d: any) => d.isFocus).length, 4);
  assert.ok(hidden.length >= 11, 'Alicia has a real list');
  assert.ok(!hidden.some((d: any) => d.isPrivate));
  await unlock(alicia);
  const shown = (await alicia.get('/dreamers/me/dreams')).body;
  assert.equal(shown.length, hidden.length + 1);
  assert.deepEqual(shown.filter((d: any) => d.isPrivate).map((d: any) => d.title), ['Start my own events business']);
  // Enough variety for sorting, filtering and grouping to do something.
  assert.deepEqual([...new Set(shown.map((d: any) => d.timeframe))].sort(), ['during_program', 'someday', 'within_year', 'years_1_3', 'years_3_5', 'years_5_plus']);
  assert.deepEqual([...new Set(shown.map((d: any) => d.status))].sort(), ['active', 'let_go', 'on_hold']);
  assert.ok(new Set(shown.map((d: any) => d.lifeArea)).size >= 5);
  assert.ok(shown.every((d: any) => d.lifeArea), 'every seeded dream has a life area');
  const ocean = shown.find((d: any) => d.title === 'Take Mom to see the ocean');
  const history = (await alicia.get(`/dreamers/me/dreams/${ocean.id}/history`)).body;
  assert.deepEqual([history.entries.length, history.reflections.filter((j: any) => j.kind === 'note').length, history.reflections.filter((j: any) => j.kind === 'milestone').length], [3, 2, 1]);
  const marcus = await as('marcus@dreamcoach.demo');
  assert.ok((await marcus.get('/dreamers/me/dreams')).body.some((d: any) => !d.isFocus && d.status === 'achieved'), 'Marcus is living a dream outside his focus four');

  const privateDreams = s.db.prepare('SELECT id FROM dreams WHERE is_private = 1').all() as { id: number }[];
  assert.ok(privateDreams.length >= 1);
  for (const { id } of privateDreams) {
    for (const table of ['dream_progress', 'journal_entries', 'actions']) {
      assert.equal((s.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE dream_id = ? AND is_private = 0`).get(id) as { n: number }).n, 0, `${table} under an Only-me dream`);
    }
  }
  assert.equal((s.db.prepare('SELECT COUNT(*) AS n FROM dreams WHERE is_private = 1 AND is_focus = 1').get() as { n: number }).n, 0);
});
