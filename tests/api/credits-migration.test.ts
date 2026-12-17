import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { openDatabase } from '../../server/db.ts';

const here = path.dirname(new URL(import.meta.url).pathname);
const CREDIT_TABLES = ['program_events', 'program_event_attendance', 'program_enrollments', 'credit_adjustments', 'credit_requests'];
const t = (d: number) => new Date(Date.UTC(2026, 0, d, 12)).toISOString();

test('a database from before Dream Credits migrates: dreamers gain "dropped" with every row, id and link kept; enrollments and first submissions are backfilled once', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-credits-mig-'));
  const file = path.join(dir, 'old.db');
  delete process.env.DC_SKIP_MIGRATION_BACKUP;
  const old = new Database(file);
  old.exec(fs.readFileSync(path.join(here, 'fixtures/schema-before-dream-credits.sql'), 'utf8'));
  old.prepare(`INSERT INTO programs (id, name, slot_labels, slot_guidance, starts_on, ends_on) VALUES (1, 'Dream Program', '[]', '[]', '2026-01-01', '2026-10-31'), (2, 'Earlier', '[]', '[]', '2025-01-01', '2025-10-31')`).run();
  const user = old.prepare(`INSERT INTO users (id, email, password_hash, name, role, views, is_demo) VALUES (?, ?, 'x', ?, ?, ?, 0)`);
  user.run(1, 'coach@example.org', 'Cora Coach', 'coach', '["coach"]');
  user.run(2, 'ana@example.org', 'Ana Active', 'dreamer', '["dreamer"]');
  user.run(3, 'pat@example.org', 'Pat Paused', 'dreamer', '["dreamer"]');
  user.run(4, 'cam@example.org', 'Cam Completed', 'dreamer', '["dreamer"]');
  // Dreamer ids deliberately not equal to user ids, so a shifted id would show.
  old.prepare(`INSERT INTO dreamers (id, user_id, coach_user_id, program_id, status, joined_on, about) VALUES
    (11, 2, 1, 1, 'active', '2026-01-05', 'Loves maps'), (12, 3, NULL, 1, 'paused', '2026-02-01', NULL), (13, 4, 1, 2, 'completed', '2025-01-03', '')`).run();
  old.prepare(`INSERT INTO dreams (id, dreamer_id, title, created_at, updated_at) VALUES (501, 11, 'Run a 10K', ?, ?), (502, 13, 'Bake bread', ?, ?)`).run(t(2), t(2), t(2), t(2));
  old.prepare(`INSERT INTO coaching_sessions (id, dreamer_id, coach_user_id, status, occurred_at, completed_at, created_at, updated_at) VALUES (21, 11, 1, 'completed', ?, ?, ?, ?), (22, 12, 1, 'in_progress', ?, NULL, ?, ?)`).run(t(10), t(10), t(10), t(10), t(11), t(11), t(11));
  old.prepare(`INSERT INTO check_ins (id, dreamer_id, occurred_at, created_by, created_at) VALUES (31, 11, ?, 2, ?)`).run(t(12), t(12));
  old.prepare(`INSERT INTO actions (id, dreamer_id, title, status, dream_id, is_private, created_by, created_at, updated_at) VALUES (41, 11, 'Buy shoes', 'active', 501, 0, 2, ?, ?)`).run(t(3), t(3));
  old.prepare(`INSERT INTO surveys (id, title, status, created_by, created_at, updated_at, sent_at) VALUES (61, 'Midpoint survey', 'open', 1, ?, ?, ?)`).run(t(1), t(1), t(1));
  old.prepare(`INSERT INTO survey_recipients (survey_id, user_id, sent_at, submitted_at) VALUES (61, 2, ?, ?), (61, 3, ?, NULL)`).run(t(1), t(4), t(1));
  const tables = ['programs', 'users', 'dreamers', 'dreams', 'coaching_sessions', 'check_ins', 'actions', 'surveys'];
  const dump = (db: Database.Database) => Object.fromEntries(tables.map((name) => [name, db.prepare(`SELECT * FROM ${name} ORDER BY id`).all()]));
  const recipients = (db: Database.Database) => db.prepare('SELECT * FROM survey_recipients ORDER BY user_id').all() as Record<string, unknown>[];
  const before = dump(old);
  const recipientsBefore = recipients(old);
  old.close();

  const db = openDatabase(file);
  // A full copy of the database as it stood is written first (the rebuild is one-way).
  const backups = fs.readdirSync(dir).filter((f) => f.startsWith('old.db.before-dropped-status-') && f.endsWith('.bak'));
  assert.equal(backups.length, 1, 'one backup file');
  const kept = new Database(path.join(dir, backups[0]!), { readonly: true });
  assert.deepEqual(dump(kept), before, 'the backup holds every row as it was');
  kept.close();

  // Actions (intention items) also gain their (empty) timeline columns (DECISIONS #175) and an order (#179); nothing else changes.
  // …and an order: each dreamer's items numbered by when they were named (#179, #182).
  const named = (rows: object[]) => {
    const list = rows as { id: number; dreamer_id: number; created_at: string }[];
    return list.map((a) => ({ ...a, timeline_kind: null, timeline_date: null, timeline_time: null, from_intention: 0,
      sort_order: list.filter((b) => b.dreamer_id === a.dreamer_id && (b.created_at < a.created_at || (b.created_at === a.created_at && b.id <= a.id))).length }));
  };
  // …and each coaching session its numbered column (#187): one session per dreamer here, so each is Session 1.
  const slotted = (before.coaching_sessions as object[]).map((s) => ({ ...s, slot: 1 }));
  // Every account is real after the step (#188): the one column it adds reads 0 on every existing row.
  const real = (before.users as object[]).map((u) => ({ ...u, is_dummy: 0 }));
  assert.deepEqual(dump(db), { ...before, actions: named(before.actions as object[]), coaching_sessions: slotted, users: real }, 'every row, id and value is unchanged');
  recipients(db).forEach((r, i) => {
    for (const [k, v] of Object.entries(recipientsBefore[i]!)) assert.deepEqual(r[k], v, `survey_recipients.${k}`);
  });
  assert.deepEqual(recipients(db).map((r) => r.first_submitted_at), [t(4), null], 'first submission backfilled from submitted_at');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(db.pragma('foreign_keys', { simple: true }), 1, 'foreign keys are back on');
  const sql = (db.prepare(`SELECT sql FROM sqlite_master WHERE name = 'dreamers'`).get() as { sql: string }).sql;
  assert.match(sql, /'dropped'/);
  assert.ok(!db.prepare(`SELECT 1 FROM sqlite_master WHERE name = 'dreamers_new'`).get());

  // 'dropped' is now allowed; anything else still is not; links into dreamers are still enforced.
  db.prepare(`UPDATE dreamers SET status = 'dropped' WHERE id = 12`).run();
  assert.throws(() => db.prepare(`UPDATE dreamers SET status = 'gone' WHERE id = 12`).run(), /CHECK/);
  assert.throws(() => db.prepare(`INSERT INTO check_ins (dreamer_id, occurred_at, created_by, created_at) VALUES (999, ?, 2, ?)`).run(t(5), t(5)), /FOREIGN KEY/);
  db.prepare(`UPDATE dreamers SET status = 'paused' WHERE id = 12`).run();

  // One enrollment per existing dreamer, in the program they are in; credits off.
  const enrollments = () => db.prepare('SELECT user_id, program_id, status, started_on, ended_on, credits_on, credits_from_month FROM program_enrollments ORDER BY user_id').all();
  assert.deepEqual(enrollments(), [
    { user_id: 2, program_id: 1, status: 'enrolled', started_on: '2026-01-05', ended_on: null, credits_on: 0, credits_from_month: null },
    { user_id: 3, program_id: 1, status: 'enrolled', started_on: '2026-02-01', ended_on: null, credits_on: 0, credits_from_month: null },
    { user_id: 4, program_id: 2, status: 'completed', started_on: '2025-01-03', ended_on: null, credits_on: 0, credits_from_month: null },
  ]);
  for (const table of CREDIT_TABLES) assert.ok(db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(table), table);

  // At most one open enrollment per person and program; a rejoin after a drop is a new row.
  const enroll = db.prepare(`INSERT INTO program_enrollments (user_id, program_id, status, started_on, created_at, updated_at) VALUES (?, ?, ?, '2026-05-01', ?, ?)`);
  assert.throws(() => enroll.run(2, 1, 'enrolled', t(6), t(6)), /UNIQUE/);
  db.prepare(`UPDATE program_enrollments SET status = 'dropped', ended_on = '2026-04-10', drop_reason = 'chose_to_leave' WHERE user_id = 2`).run();
  enroll.run(2, 1, 'enrolled', t(6), t(6));
  // A person added after the migration is not backfilled on a later start (the app enrolls them).
  db.prepare(`INSERT INTO users (id, email, password_hash, name, role, views, is_demo) VALUES (5, 'new@example.org', 'x', 'Nia New', 'dreamer', '["dreamer"]', 0)`).run();
  db.prepare(`INSERT INTO dreamers (id, user_id, program_id, joined_on) VALUES (14, 5, 1, '2026-06-01')`).run();
  const afterFirst = { rows: dump(db), enrollments: db.prepare('SELECT * FROM program_enrollments ORDER BY id').all(), recipients: recipients(db) };
  db.close();

  // A second start changes nothing and writes no new backup.
  const again = openDatabase(file);
  assert.deepEqual({ rows: dump(again), enrollments: again.prepare('SELECT * FROM program_enrollments ORDER BY id').all(), recipients: recipients(again) }, afterFirst);
  assert.equal(fs.readdirSync(dir).filter((f) => f.includes('.before-dropped-status-')).length, 1);
  assert.deepEqual(again.prepare('PRAGMA foreign_key_check').all(), []);
  again.close();
});

test('a fresh database has the Dream Credits tables and columns; opening it twice is harmless', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dc-credits-new-')), 'new.db');
  for (let i = 0; i < 2; i++) {
    const db = openDatabase(file);
    for (const table of CREDIT_TABLES) assert.equal((db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n, 0, table);
    const cols = (db.prepare('PRAGMA table_info(survey_recipients)').all() as { name: string }[]).map((c) => c.name);
    assert.equal(cols.filter((c) => c === 'first_submitted_at').length, 1);
    assert.match((db.prepare(`SELECT sql FROM sqlite_master WHERE name = 'dreamers'`).get() as { sql: string }).sql, /'dropped'/);
    const indexes = (db.prepare(`SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name IN (${CREDIT_TABLES.map(() => '?').join(',')})`).all(...CREDIT_TABLES) as { name: string }[]).map((r) => r.name);
    for (const ix of ['idx_program_events_program', 'idx_program_event_attendance_user', 'idx_program_enrollments_user', 'idx_program_enrollments_one_open', 'idx_credit_adjustments_user', 'idx_credit_requests_user', 'idx_credit_requests_status']) assert.ok(indexes.includes(ix), ix);
    assert.equal(fs.readdirSync(path.dirname(file)).filter((f) => f.endsWith('.bak')).length, 0, 'nothing to back up on a fresh database');
    db.close();
  }
});
