import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { openDatabase } from '../../server/db.ts';

const here = path.dirname(new URL(import.meta.url).pathname);

test('team-projects update on an existing database: rows, texts, ticks and dates stay; steps get ids once; a second start changes nothing', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dc-team-mig-')), 'old.db');
  process.env.DC_SKIP_MIGRATION_BACKUP = '1';
  const old = new Database(file);
  old.exec(fs.readFileSync(path.join(here, 'fixtures/schema-before-team-update.sql'), 'utf8'));
  old.prepare(`INSERT INTO users (id, email, password_hash, name, role, views, is_demo) VALUES (1, 'dir@example.org', 'x', 'Dana Reyes', 'director', '["director","coach"]', 0)`).run();
  old.prepare(`INSERT INTO projects (id, name, created_by, created_at) VALUES (1, 'Real project', 1, '2026-01-01T00:00:00.000Z')`).run();
  old.prepare(`INSERT INTO project_columns (id, project_id, name, position, is_done) VALUES (1, 1, 'To do', 0, 0), (2, 1, 'Done', 1, 1)`).run();
  const ins = old.prepare(`INSERT INTO tasks (id, project_id, column_id, title, description, assignee_id, due_on, priority, labels, checklist, position, created_by, created_at, updated_at, completed_at) VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, '2026-01-02T00:00:00.000Z', ?, ?)`);
  ins.run(1, 1, 'With steps', 'Notes stay.', 1, '2020-05-05', 'urgent', '["A","B"]', JSON.stringify([{ text: 'One', done: true }, { text: 'Two', done: false }, { text: 'One', done: false }]), 1.5, '2026-02-01T10:00:00.000Z', null);
  ins.run(2, 2, 'Done, no steps', '', null, null, 'normal', '[]', '[]', 2, '2026-02-02T10:00:00.000Z', '2026-02-02T10:00:00.000Z');
  ins.run(3, 1, 'Odd checklist', '', null, '2030-01-01', 'low', '[]', 'not json', 3, '2026-02-03T10:00:00.000Z', null);
  old.prepare(`INSERT INTO task_comments (task_id, author_id, body, created_at) VALUES (1, 1, 'A comment', '2026-02-01T11:00:00.000Z')`).run();
  const before = old.prepare('SELECT * FROM tasks ORDER BY id').all() as Record<string, unknown>[];
  old.close();

  const read = () => {
    const db = openDatabase(file);
    const rows = db.prepare('SELECT * FROM tasks ORDER BY id').all() as Record<string, any>[];
    const counts = ['users', 'projects', 'project_columns', 'tasks', 'task_comments', 'team_ideas', 'team_priorities', 'team_ai_pauses'].map((t) => (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n);
    db.close();
    return { rows, counts };
  };
  const first = read();
  assert.deepEqual(first.counts, [1, 1, 2, 3, 1, 0, 0, 0]);
  first.rows.forEach((r, i) => {
    for (const k of Object.keys(before[i]!)) if (k !== 'checklist') assert.deepEqual(r[k], before[i]![k], `tasks.${k} of task ${r.id} is unchanged`);
    assert.deepEqual([r.due_kind, r.rev, r.updated_by], ['target', 1, null]);
  });
  const steps = JSON.parse(first.rows[0]!.checklist) as { id: string; text: string; done: boolean }[];
  assert.deepEqual(steps.map((s) => [s.text, s.done]), [['One', true], ['Two', false], ['One', false]], 'texts, ticks and order stay');
  assert.ok(steps.every((s) => /^[0-9a-f]{8}$/.test(s.id)) && new Set(steps.map((s) => s.id)).size === 3, 'every step has its own id');
  assert.equal(first.rows[1]!.checklist, '[]');
  assert.equal(first.rows[2]!.checklist, 'not json', 'a checklist that cannot be read is left alone');
  assert.deepEqual(read(), first, 'a second start changes nothing (same ids, same rows)');
});

test('a fresh database has the new columns and tables, and opening it again is harmless', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dc-team-new-')), 'new.db');
  for (let i = 0; i < 2; i++) {
    const db = openDatabase(file);
    const cols = (db.prepare('PRAGMA table_info(tasks)').all() as { name: string }[]).map((c) => c.name);
    assert.ok(['due_kind', 'rev', 'updated_by'].every((c) => cols.includes(c)));
    assert.equal(cols.filter((c) => c === 'rev').length, 1);
    for (const t of ['team_ideas', 'team_priorities', 'team_ai_pauses']) assert.equal((db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n, 0);
    db.close();
  }
});
