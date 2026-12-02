import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { openDatabase } from '../../server/db.ts';
import type { Viewer } from '../../server/auth.ts';
import * as g from '../../server/groups.ts';
import { listPlans } from '../../server/groupPlans.ts';

/** The four group tables exactly as they were before session plans, polls and positions. */
const OLD_GROUP_TABLES = `
-- Dream Accelerator / Dream Circle groups and their live sessions.
CREATE TABLE IF NOT EXISTS groups (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'circle',          -- accelerator | circle
  description TEXT NOT NULL DEFAULT '',
  org_id INTEGER REFERENCES orgs(id) ON DELETE SET NULL,
  facilitator_user_id INTEGER NOT NULL REFERENCES users(id),
  accepting INTEGER NOT NULL DEFAULT 1,          -- open to applications
  flow TEXT NOT NULL DEFAULT '[]',               -- the group's usual session flow (JSON steps)
  is_demo INTEGER NOT NULL DEFAULT 0,
  archived_at TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS group_members (
  group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'applied',        -- applied | member | declined
  note TEXT NOT NULL DEFAULT '',
  applied_at TEXT NOT NULL,
  decided_at TEXT,
  PRIMARY KEY (group_id, user_id)
);
CREATE TABLE IF NOT EXISTS group_sessions (
  id INTEGER PRIMARY KEY,
  group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'live',           -- live | ended
  flow TEXT NOT NULL DEFAULT '[]',
  current_step INTEGER NOT NULL DEFAULT 0,
  started_by INTEGER NOT NULL REFERENCES users(id),
  started_at TEXT NOT NULL,
  ended_at TEXT
);
CREATE TABLE IF NOT EXISTS group_session_attendees (
  session_id INTEGER NOT NULL REFERENCES group_sessions(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'requested',      -- requested | approved | declined
  requested_at TEXT NOT NULL,
  decided_at TEXT,
  checked_in_at TEXT,                            -- the dreamer says they have done their check-in
  rating INTEGER,
  rating_comment TEXT NOT NULL DEFAULT '',
  rated_at TEXT,
  PRIMARY KEY (session_id, user_id)
);
`;
const OLD_FLOW = JSON.stringify([
  { id: 'checkin', type: 'checkin', title: 'Check in', body: 'Rate where you are today.' },
  { id: 'c0', type: 'content', title: 'Wins', body: 'One thing that moved.' },
  { id: 'c1', type: 'content', title: 'Spotlight', body: 'One dream.' },
  { id: 'wrapup', type: 'wrapup', title: 'Wrap up', body: 'How valuable was today?' },
]);
const TABLES = ['groups', 'group_members', 'group_sessions', 'group_session_attendees'];

test('migration: a database from before plans and polls keeps every row, and its sessions still run', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dc-live-mig-')), 'old.db');
  // 1. A database as the old code left it: one group, an ended session and a live one, with attendance and a rating.
  const old = new Database(file);
  old.pragma('foreign_keys = OFF');
  old.exec(OLD_GROUP_TABLES);
  old.prepare(`INSERT INTO groups (id, name, kind, description, facilitator_user_id, accepting, flow, is_demo, created_at) VALUES (1, 'Old circle', 'circle', 'From before', 10, 1, ?, 1, '2026-01-01T00:00:00.000Z')`).run(OLD_FLOW);
  old.prepare(`INSERT INTO groups (id, name, kind, description, facilitator_user_id, accepting, flow, is_demo, created_at) VALUES (2, 'Empty flow', 'accelerator', '', 10, 1, '[]', 1, '2026-01-01T00:00:00.000Z')`).run();
  for (const u of [20, 21]) old.prepare(`INSERT INTO group_members (group_id, user_id, status, note, applied_at, decided_at) VALUES (1, ?, 'member', 'hello', '2026-01-02T00:00:00.000Z', '2026-01-03T00:00:00.000Z')`).run(u);
  old.prepare(`INSERT INTO group_sessions (id, group_id, title, status, flow, current_step, started_by, started_at, ended_at) VALUES (1, 1, 'Past', 'ended', ?, 3, 10, '2026-02-01T18:00:00.000Z', '2026-02-01T19:00:00.000Z')`).run(OLD_FLOW);
  old.prepare(`INSERT INTO group_sessions (id, group_id, title, status, flow, current_step, started_by, started_at, ended_at) VALUES (2, 1, 'Now', 'live', ?, 1, 10, ?, NULL)`).run(OLD_FLOW, new Date().toISOString());
  const insA = old.prepare(`INSERT INTO group_session_attendees (session_id, user_id, status, requested_at, decided_at, checked_in_at, rating, rating_comment, rated_at) VALUES (?, ?, ?, '2026-02-01T18:00:00.000Z', '2026-02-01T18:01:00.000Z', ?, ?, ?, ?)`);
  insA.run(1, 20, 'approved', '2026-02-01T18:05:00.000Z', 9, 'Good.', '2026-02-01T19:00:00.000Z');
  insA.run(2, 20, 'approved', '2026-02-01T18:05:00.000Z', null, '', null);
  insA.run(2, 21, 'requested', null, null, '', null);
  const dump = (d: Database.Database) => Object.fromEntries(TABLES.map((t) => [t, d.prepare(`SELECT * FROM ${t} ORDER BY 1, 2`).all() as Record<string, unknown>[]]));
  const before = dump(old);
  old.close();

  // 2. The new code opens it, twice (the migration must be safe to run again).
  openDatabase(file).close();
  const db = openDatabase(file);
  try {
    const after = dump(db);
    for (const t of TABLES) {
      assert.equal(after[t]!.length, before[t]!.length, `${t}: same number of rows`);
      before[t]!.forEach((row, i) => { for (const [k, v] of Object.entries(row)) assert.deepEqual(after[t]![i]![k], v, `${t}.${k} of row ${i} is untouched`); });
    }
    assert.deepEqual(after.group_sessions!.map((r) => [r.plan_id, r.plan_name]), [[null, ''], [null, '']]);
    assert.deepEqual(after.group_session_attendees!.map((r) => [r.at_block, r.brought_seq]), [[null, 0], [null, 0], [null, 0]]);
    assert.deepEqual(db.prepare('SELECT COUNT(*) AS n FROM session_plans').get(), { n: 0 });
    assert.deepEqual(db.prepare('SELECT COUNT(*) AS n FROM group_poll_answers').get(), { n: 0 });

    // 3. The people those rows point at (the old database had them; here they are added so the app can read the rows).
    const insU = db.prepare(`INSERT INTO users (id, email, password_hash, name, role, views, is_demo) VALUES (?, ?, 'x', ?, ?, ?, 1)`);
    insU.run(10, 'fac@old.test', 'Fay Facilitator', 'coach', '["coach"]');
    insU.run(20, 'ann@old.test', 'Ann Attendee', 'dreamer', '["dreamer"]');
    insU.run(21, 'bo@old.test', 'Bo Waiting', 'dreamer', '["dreamer"]');
    assert.deepEqual(db.pragma('foreign_key_check'), [], 'nothing dangling once the people are there');
    const viewer = (id: number, role: string, name: string) => ({ user: { id, role, name }, views: [role], isDemo: true, token: '', dreamerId: null }) as unknown as Viewer;
    const fay = viewer(10, 'coach', 'Fay Facilitator'); const ann = viewer(20, 'dreamer', 'Ann Attendee'); const bo = viewer(21, 'dreamer', 'Bo Waiting');

    // The old flow reads as a plan: only the wrap-up starts locked. An empty flow falls back to the ready-made plan.
    const group = g.getGroup(db, fay, 1);
    assert.deepEqual(group.flow.map((b) => [b.id, b.type, b.title, b.startsLocked, b.prompts, b.link, b.poll]), [['checkin', 'checkin', 'Check in', false, [], null, null], ['c0', 'content', 'Wins', false, [], null, null], ['c1', 'content', 'Spotlight', false, [], null, null], ['wrapup', 'wrapup', 'Wrap up', true, [], null, null]]);
    assert.equal(group.flow[1]!.body, 'One thing that moved.');
    assert.deepEqual(g.getGroup(db, fay, 2).flow.map((b) => b.type), ['checkin', 'content', 'poll', 'content', 'content', 'wrapup']);
    assert.deepEqual(group.sessions.map((x) => [x.title, x.status, x.attended, x.averageRating]), [['Now', 'live', 1, null], ['Past', 'ended', 1, 9]]);
    assert.equal(listPlans(db, fay).starters.length, 3);

    // The ended session: every part open, the rating as it was.
    const past = g.getSession(db, ann, 1);
    assert.deepEqual([past.status, past.currentStep, past.currentBlockId, past.me?.rating, past.me?.ratingComment, past.me?.checkedIn, past.me?.following, past.me?.broughtSeq], ['ended', 3, 'wrapup', 9, 'Good.', true, true, 0]);
    assert.deepEqual(past.flow.map((b) => [b.locked, b.canOpen, b.body !== '']), [[false, true, true], [false, true, true], [false, true, true], [false, true, true]]);
    assert.deepEqual(g.getSession(db, fay, 1).plan, null);

    // The session that was live across the upgrade: where it was, everyone following, only the wrap-up still locked.
    let now = g.getSession(db, ann, 2);
    assert.deepEqual([now.status, now.currentStep, now.currentBlockId, now.me?.following, now.me?.atBlockId, now.me?.checkedIn], ['live', 1, 'c0', true, 'c0', true]);
    assert.deepEqual(now.flow.map((b) => [b.id, b.locked, b.canOpen]), [['checkin', false, true], ['c0', false, true], ['c1', false, true], ['wrapup', true, false]]);
    assert.deepEqual(g.getSession(db, bo, 2).flow, [], 'still waiting at the door');
    assert.throws(() => g.rateSession(db, ann, 2, 8, ''), /isn’t open yet/);
    // It can be moved, looked around in, polled, ended and rated like any other.
    assert.equal(g.setPosition(db, ann, 2, 'checkin').me?.atBlockId, 'checkin');
    const fac = g.updateSession(db, fay, 2, { currentBlockId: 'c1' });
    assert.deepEqual([fac.currentStep, fac.attendees.find((a) => a.userId === 20)?.atBlockId], [2, 'checkin']);
    assert.equal(g.bringToGroup(db, fay, 2).attendees.find((a) => a.userId === 20)?.following, true);
    const asked = g.quickPoll(db, fay, 2, { title: 'Still with us?', poll: { kind: 'scale' } });
    assert.equal(g.answerPoll(db, ann, 2, asked.currentBlockId!, 8).flow[3]!.poll?.myAnswer, 8);
    g.updateSession(db, fay, 2, { currentStep: 99 });
    assert.equal(g.rateSession(db, ann, 2, 8, 'Fine.').me?.rating, 8);
    const ended = g.updateSession(db, fay, 2, { status: 'ended' });
    assert.deepEqual([ended.status, ended.averageRating, ended.flow.length, ended.flow[3]!.poll?.state, ended.flow[3]!.poll?.results?.average], ['ended', 8, 5, 'closed', 8]);
    now = g.getSession(db, ann, 2);
    assert.equal(now.ratingOpen, true);
    // The old ended session's stored flow was never rewritten by reading it.
    assert.equal((db.prepare('SELECT flow FROM group_sessions WHERE id = 1').get() as { flow: string }).flow, OLD_FLOW);
    assert.equal((db.prepare('SELECT flow FROM groups WHERE id = 1').get() as { flow: string }).flow, OLD_FLOW);
    // Saving an old session as a plan makes a copy and leaves the session's own row alone.
    const saved = g.savePlan(db, fay, 2, { target: 'new', name: 'Kept' });
    assert.equal(saved.plan!.name, 'Kept');
    assert.deepEqual(db.prepare('SELECT plan_id, plan_name, facilitator_user_id FROM group_sessions WHERE id = 2').get(), { plan_id: null, plan_name: '', facilitator_user_id: null });
    // Old sessions have no recorded facilitator: they read as run by the group's facilitator, who sees names as before.
    assert.deepEqual([g.getSession(db, fay, 2).seesNames, g.getSession(db, fay, 2).facilitator.id], [true, 10]);
  } finally {
    db.close();
    fs.rmSync(path.dirname(file), { recursive: true, force: true });
  }
});
