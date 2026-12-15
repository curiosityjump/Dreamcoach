/**
 * Numbered session columns (owner decision #187): a session keeps the worksheet column it fills, a blank column is a
 * missed meeting (never a session, never counted), an empty open session can move to a later column, a blank column
 * can take a session recorded straight into it, and the server never lets two sessions share a column.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer, Client, loginAsAdmin, type TestServer } from './helpers.ts';
import { openDatabase } from '../../server/db.ts';
import { createAuthSession, loadViewer } from '../../server/auth.ts';
import { runTool } from '../../server/insights/tools.ts';

let s: TestServer;
before(async () => { s = await startServer(); });
after(async () => { await s.close(); });

async function coachAndDreamer(name: string, coachEmail: string) {
  const coach = new Client(s.base);
  await coach.login(coachEmail);
  const entry = (await coach.get('/coach/dashboard')).body.dreamers.find((c: any) => c.dreamer.name === name);
  return { coach, id: entry.dreamer.id as number };
}

test('a skipped column: the empty open session moves on, the next number stays, and nothing counts the blank column', async () => {
  const { coach, id } = await coachAndDreamer('Hana Sato', 'daniel@dreamcoach.demo');
  const numbers = async () => ((await coach.get(`/dreamers/${id}/sessions`)).body as any[]).map((x) => x.number);
  const held = await numbers();
  const n = held.length;
  assert.deepEqual(held, Array.from({ length: n }, (_, i) => i + 1), 'the demo sessions are numbered 1..N');
  const stats = async () => (await coach.get('/coach/dashboard')).body.stats;
  const snapshot = async () => (await coach.get(`/dreamers/${id}/overview`)).body.snapshot;

  const start = await coach.post(`/dreamers/${id}/sessions`, {});
  assert.equal(start.status, 201);
  const sid = start.body.id;
  assert.equal(start.body.number, n + 1, 'a new session takes the column after the highest');
  const statsBefore = await stats();
  const snapBefore = await snapshot();

  // The dreamer missed Session n+1: the coach types into the next column, and the open session moves there.
  const moved = await coach.patch(`/dreamers/${id}/sessions/${sid}`, { slot: n + 2 });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  assert.equal(moved.body.number, n + 2);
  assert.deepEqual(await numbers(), [...held, n + 2], 'the column before stays blank: there is no session in it');
  assert.equal((await coach.get(`/dreamers/${id}/sessions/${sid}`)).body.number, n + 2);
  // Grid, intention items and the dreamer's own view read the same number.
  assert.equal((await coach.get(`/dreamers/${id}/grid`)).body.sessions.at(-1).number, n + 2);
  const item = await coach.post(`/dreamers/${id}/actions`, { title: 'Walk after dinner', category: 'energy', sessionId: sid });
  assert.equal(item.status, 201);
  assert.equal(item.body.sessionNumber, n + 2);
  const dreamer = new Client(s.base);
  await dreamer.login('hana@dreamcoach.demo');
  assert.equal(((await dreamer.get('/dreamers/me/sessions')).body as any[]).find((x) => x.id === sid).number, n + 2);

  // A blank column is not a session: no figure moved.
  assert.deepEqual(await stats(), statsBefore, 'the coach figures are the same after the move');
  const snapAfter = await snapshot();
  assert.equal(snapAfter.sessionsCompleted, snapBefore.sessionsCompleted);
  assert.deepEqual(snapAfter.lastSession, snapBefore.lastSession);

  // Completing it: Session n+2, and the dreamer's last session says so; still one more completed session, not two.
  await coach.put(`/dreamers/${id}/sessions/${sid}/ratings`, { category: 'energy', value: 7 });
  const done = await coach.patch(`/dreamers/${id}/sessions/${sid}`, { status: 'completed' });
  assert.equal(done.body.number, n + 2);
  const snapDone = await snapshot();
  assert.equal(snapDone.sessionsCompleted, snapBefore.sessionsCompleted + 1);
  assert.equal(snapDone.lastSession.number, n + 2);
  const last = (await coach.get('/coach/dashboard')).body.dreamers.find((c: any) => c.dreamer.id === id).snapshot.lastSession;
  assert.equal(last.number, n + 2, 'the coach dashboard names the last session by its column');
  const director = new Client(s.base);
  await director.login('director@dreamcoach.demo');
  assert.ok((await director.get('/director/overview')).status === 200);

  // A completed session keeps its number.
  const stay = await coach.patch(`/dreamers/${id}/sessions/${sid}`, { slot: n + 4 });
  assert.equal(stay.status, 400);
  assert.match(stay.body.error, /Only a session in progress can move/);
  // Nor once reopened: the dreamer has already seen its number, even with nothing left in it.
  assert.equal((await coach.put(`/dreamers/${id}/sessions/${sid}/ratings`, { category: 'energy', value: null })).status, 200);
  assert.equal((await coach.patch(`/dreamers/${id}/sessions/${sid}`, { status: 'in_progress' })).body.status, 'in_progress');
  const reopened = await coach.patch(`/dreamers/${id}/sessions/${sid}`, { slot: n + 4 });
  assert.equal(reopened.status, 400);
  assert.match(reopened.body.error, /Only a session in progress can move/);
  await coach.put(`/dreamers/${id}/sessions/${sid}/ratings`, { category: 'energy', value: 7 });
  assert.equal((await coach.patch(`/dreamers/${id}/sessions/${sid}`, { status: 'completed' })).body.number, n + 2);
  // Its date can change; its number does not.
  const redated = await coach.patch(`/dreamers/${id}/sessions/${sid}`, { occurredAt: new Date(Date.now() - 400 * 86400000).toISOString() });
  assert.equal(redated.body.number, n + 2);
});

test('a session recorded into a blank column is completed, dated before the next one, and counts once; a column never holds two', async () => {
  const { coach, id } = await coachAndDreamer('Hana Sato', 'daniel@dreamcoach.demo');
  const list = async () => (await coach.get(`/dreamers/${id}/sessions`)).body as any[];
  const missed = new Set<number>();
  const all = await list();
  const highest = Math.max(...all.map((x) => x.number));
  for (let k = 1; k < highest; k++) if (!all.some((x) => x.number === k)) missed.add(k);
  assert.equal(missed.size, 1, 'the earlier test left one blank column');
  const slot = [...missed][0]!;
  const completedBefore = (await coach.get(`/dreamers/${id}/overview`)).body.snapshot.sessionsCompleted;
  const monthBefore = (await coach.get('/coach/dashboard')).body.stats.sessionsThisMonth;

  // Two entries into the same blank column at once: one session, the other told it is already there.
  const both = await Promise.all([1, 2].map(() => coach.post(`/dreamers/${id}/sessions`, { slot, status: 'completed' })));
  assert.deepEqual(both.map((r) => r.status).sort(), [201, 409]);
  assert.match(both.find((r) => r.status === 409)!.body.error, new RegExp(`Session ${slot} is already recorded`));
  const made = both.find((r) => r.status === 201)!.body;
  assert.equal(made.number, slot);
  assert.equal(made.status, 'completed');
  // Before a session already there, it is dated a minute before the next one by column, never as the newest.
  const nextHeld = all.filter((x) => x.number > slot).sort((a, b) => a.number - b.number)[0]!;
  assert.equal(made.occurredAt, new Date(Date.parse(nextHeld.occurredAt) - 60000).toISOString(), 'dated just before the next session');
  assert.equal((s.db.prepare('SELECT COUNT(*) AS n FROM coaching_sessions WHERE dreamer_id = ? AND slot = ?').get(id, slot) as { n: number }).n, 1);
  assert.deepEqual((await list()).map((x) => x.number), Array.from({ length: highest }, (_, i) => i + 1), 'in column order, no gap left');
  assert.equal((await coach.get(`/dreamers/${id}/overview`)).body.snapshot.sessionsCompleted, completedBefore + 1);
  // It counts in the month it is dated (here the month before the next session, which the first test dated last year).
  const thisMonth = made.occurredAt.slice(0, 7) === new Date().toISOString().slice(0, 7);
  assert.equal((await coach.get('/coach/dashboard')).body.stats.sessionsThisMonth, monthBefore + (thisMonth ? 1 : 0));
  // Its values are written like any session's.
  const v = await coach.put(`/dreamers/${id}/sessions/${made.id}/ratings`, { category: 'alignment', value: 6.5 });
  assert.equal(v.status, 200);
  assert.equal(v.body.ratings.alignment, 6.5);

  // Moving back into an earlier column (taken or not), or recording into a taken one, is refused; so is a column far
  // out of reach.
  const open = await coach.post(`/dreamers/${id}/sessions`, {});
  assert.equal(open.body.number, highest + 1);
  assert.equal((await coach.patch(`/dreamers/${id}/sessions/${open.body.id}`, { slot })).status, 400);
  assert.equal((await coach.post(`/dreamers/${id}/sessions`, { slot: 1, status: 'completed' })).status, 409);
  assert.equal((await coach.post(`/dreamers/${id}/sessions`, { slot: highest + 500, status: 'completed' })).status, 400);
  assert.equal((await coach.post(`/dreamers/${id}/sessions`, { status: 'completed' })).status, 400, 'a recorded session needs its column');
  // Deleting the empty open session frees its column for the next one.
  const moved = await coach.patch(`/dreamers/${id}/sessions/${open.body.id}`, { slot: highest + 3 });
  assert.equal(moved.body.number, highest + 3);
  // The move rule is the server's too: only to a later column, and only while the session holds nothing.
  const back = await coach.patch(`/dreamers/${id}/sessions/${open.body.id}`, { slot: highest + 2 });
  assert.equal(back.status, 400);
  assert.match(back.body.error, /only to a later column/);
  await coach.patch(`/dreamers/${id}/sessions/${open.body.id}`, { focus: 'Sleep' });
  const full = await coach.patch(`/dreamers/${id}/sessions/${open.body.id}`, { slot: highest + 4 });
  assert.equal(full.status, 400);
  assert.match(full.body.error, /already has entries/);
  await coach.patch(`/dreamers/${id}/sessions/${open.body.id}`, { focus: '' });
  assert.equal((await coach.del(`/dreamers/${id}/sessions/${open.body.id}`)).status, 200);
  const again = await coach.post(`/dreamers/${id}/sessions`, {});
  assert.equal(again.body.number, highest + 1, 'after the highest column still in use');
  assert.equal((await coach.del(`/dreamers/${id}/sessions/${again.body.id}`)).status, 200);

  // Only the dreamer's coach (or the Director) records sessions.
  const dreamer = new Client(s.base);
  await dreamer.login('hana@dreamcoach.demo');
  assert.equal((await dreamer.post('/dreamers/me/sessions', { slot: highest + 2, status: 'completed' })).status, 403);
});

test('exports name each session by its column; an import may give the number, or takes the one after the highest', async () => {
  const plat = await loginAsAdmin(s.base, 'director@dreamcoach.demo');
  const preview = (await plat.get('/admin/data/exports/sessions/preview')).body;
  assert.ok(preview.keys.includes('session') && preview.head.includes('Session #'));
  const { coach, id } = await coachAndDreamer('Hana Sato', 'daniel@dreamcoach.demo');
  const sessions = (await coach.get(`/dreamers/${id}/sessions`)).body as any[];
  const withItem = sessions.find((x) => x.actionsCreated > 0)!;
  const csv = await fetch(`${s.base}/api/admin/data/exports/intention-items.csv`, { headers: { cookie: plat.cookie } }).then((r) => r.text());
  assert.ok(csv.includes('Named in session #'));
  assert.ok(withItem.number >= 1);

  const email = 'hana@dreamcoach.demo';
  const highest = Math.max(...sessions.map((x) => x.number));
  const snapBefore = (await coach.get(`/dreamers/${id}/overview`)).body.snapshot;
  const res = (await plat.post('/admin/data/imports/sessions', { dryRun: false, rows: [
    { email, date: '2019-03-01', session: String(highest + 2), energy: '5' },
    { email, date: '2019-03-02', energy: '6' },
    { email, date: '2019-03-03', session: '1', energy: '6' },
    { email, date: '2019-03-04', session: 'two', energy: '6' },
    { email, date: '2019-03-05', session: String(highest + 400), energy: '6' },
  ] })).body;
  assert.deepEqual(res.rows.map((r: any) => r.status), ['ok', 'error', 'skip', 'error', 'error'], JSON.stringify(res.rows));
  // A row dated before their latest session needs its number; it is never put after it by default.
  const latestHeld = [...sessions].sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt))[0]!;
  assert.equal(res.rows[1].message, `This date is before their latest session, Session ${latestHeld.number} (${latestHeld.occurredAt.slice(0, 10)}). Give its Session # to put it in the right column.`);
  // A number as far out as the app allows (a few past the highest), not a typo that lays out hundreds of blank columns.
  assert.match(res.rows[4].message, /Session # is out of reach/);
  const after = (await coach.get(`/dreamers/${id}/sessions`)).body as any[];
  assert.equal(after.find((x) => x.occurredAt.startsWith('2019-03-01')).number, highest + 2);
  assert.equal(after.filter((x) => x.occurredAt.startsWith('2019-')).length, 1);

  // The past-dated session in the highest column is not "the last session": that is the latest by date, everywhere.
  const snap = (await coach.get(`/dreamers/${id}/overview`)).body.snapshot;
  assert.deepEqual(snap.lastSession, snapBefore.lastSession, 'the last session held, by date');
  assert.notEqual(snap.lastSession.number, highest + 2);
  const directorId = (s.db.prepare(`SELECT id FROM users WHERE email = 'director@dreamcoach.demo'`).get() as { id: number }).id;
  const ctx = { db: s.db, viewer: loadViewer(s.db, createAuthSession(s.db, directorId))! };
  const tool = (name: string, input: unknown) => { const r = runTool(ctx, name, input); assert.ok(r.ok, JSON.stringify(r.forModel)); return JSON.parse(JSON.stringify(r.forModel)) as any; };
  const lastDay = (iso: string) => iso.slice(0, 10);
  const notes = tool('person_shared_notes', { dreamer_id: id, since_last_one_on_one: true });
  assert.equal(notes.lastOneOnOne.on.slice(0, 4), lastDay(snap.lastSession.occurredAt).slice(0, 4), 'since the last one-on-one by date, not 2019');
  const overview = tool('person_overview', { dreamer_id: id });
  assert.notEqual(overview.oneOnOnes.last.on.slice(0, 4), '2019');
  assert.equal(overview.oneOnOnes.first.on, '2019-03-01', 'first by date too');
});

test('a meeting logged late in an earlier column, then today\'s session completed: today\'s values are the latest, and it is the last session', async () => {
  const { coach, id } = await coachAndDreamer('Lena Hoffmann', 'maya@dreamcoach.demo');
  const before = (await coach.get(`/dreamers/${id}/sessions`)).body as any[];
  const n = Math.max(...before.map((x) => x.number));
  // Start Session n+1; Lena missed it, so the coach types Energy 7 into the next column: this is Session n+2.
  const open = (await coach.post(`/dreamers/${id}/sessions`, {})).body;
  assert.equal((await coach.patch(`/dreamers/${id}/sessions/${open.id}`, { slot: n + 2 })).body.number, n + 2);
  await coach.put(`/dreamers/${id}/sessions/${open.id}/ratings`, { category: 'energy', value: 7 });
  // Then remembers they did meet after all, and types Energy 5 into column n+1: a session recorded there.
  const late = await coach.post(`/dreamers/${id}/sessions`, { slot: n + 1, status: 'completed' });
  assert.equal(late.status, 201);
  await coach.put(`/dreamers/${id}/sessions/${late.body.id}/ratings`, { category: 'energy', value: 5 });
  await coach.patch(`/dreamers/${id}/sessions/${open.id}`, { status: 'completed' });

  const list = (await coach.get(`/dreamers/${id}/sessions`)).body as any[];
  const bySlot = list.map((x) => x.number);
  const byDate = [...list].sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt)).map((x) => x.number);
  assert.deepEqual(byDate, bySlot, 'date order matches column order');
  const snap = (await coach.get(`/dreamers/${id}/overview`)).body.snapshot;
  assert.equal(snap.latest.energy.value, 7, 'the session just held has the latest values');
  assert.equal(snap.latest.energy.previous, 5);
  assert.equal(snap.lastSession.number, n + 2);
  assert.equal(snap.lastSession.id, open.id);
  const dash = (await coach.get('/coach/dashboard')).body.dreamers.find((c: any) => c.dreamer.id === id).snapshot.lastSession;
  assert.equal(dash.number, n + 2);
  // The dreamer's own home reads the same.
  const dreamer = new Client(s.base);
  await dreamer.login('lena@dreamcoach.demo');
  const own = (await dreamer.get('/dreamers/me/overview')).body.snapshot;
  assert.equal(own.lastSession.number, n + 2);
  assert.equal(own.latest.energy.value, 7);
});

test('an old database: every session takes the number it had (by date), and a session written without one gets the next', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-slots-'));
  const file = path.join(dir, 'old.db');
  // A current database with the slot column taken away, as a release before #187 left it.
  const fresh = openDatabase(file);
  fresh.exec('DROP TRIGGER trg_session_slot_default; DROP INDEX idx_sessions_slot; ALTER TABLE coaching_sessions DROP COLUMN slot;');
  fresh.prepare(`INSERT INTO users (id, email, name, role, password_hash, created_at) VALUES (1, 'c@x.org', 'Coach', 'coach', 'x', '2026-01-01'), (2, 'd@x.org', 'Dee', 'dreamer', 'x', '2026-01-01'), (3, 'e@x.org', 'Eve', 'dreamer', 'x', '2026-01-01')`).run();
  fresh.prepare(`INSERT INTO programs (id, name, slot_labels, slot_guidance, starts_on, ends_on) VALUES (1, 'P', '[]', '[]', '2026-01-01', '2026-12-31')`).run();
  fresh.prepare(`INSERT INTO dreamers (id, user_id, coach_user_id, program_id, joined_on) VALUES (11, 2, 1, 1, '2026-01-01'), (12, 3, 1, 1, '2026-01-01')`).run();
  const add = fresh.prepare(`INSERT INTO coaching_sessions (id, dreamer_id, coach_user_id, status, occurred_at, created_at, updated_at) VALUES (?, ?, 1, 'completed', ?, ?, ?)`);
  // Ids out of date order on purpose: the number follows the date, as "Session N" did.
  for (const [sid, d, at] of [[31, 11, '2026-03-01'], [32, 11, '2026-01-01'], [33, 12, '2026-02-01'], [34, 11, '2026-02-01']] as const) add.run(sid, d, `${at}T10:00:00.000Z`, at, at);
  fresh.close();

  const db = openDatabase(file);
  const slots = db.prepare('SELECT id, slot FROM coaching_sessions ORDER BY id').all();
  assert.deepEqual(slots, [{ id: 31, slot: 3 }, { id: 32, slot: 1 }, { id: 33, slot: 1 }, { id: 34, slot: 2 }]);
  // Nothing was copied: one added column, no rebuild.
  assert.equal(fs.readdirSync(dir).filter((f) => f.endsWith('.bak')).length, 0);
  // A row written without a slot (a script, an older import) takes the next; two in one column are refused.
  const id = Number(db.prepare(`INSERT INTO coaching_sessions (dreamer_id, coach_user_id, status, occurred_at, created_at, updated_at) VALUES (11, 1, 'completed', '2026-04-01', '2026-04-01', '2026-04-01')`).run().lastInsertRowid);
  assert.equal((db.prepare('SELECT slot FROM coaching_sessions WHERE id = ?').get(id) as { slot: number }).slot, 4);
  assert.throws(() => db.prepare(`INSERT INTO coaching_sessions (dreamer_id, coach_user_id, status, occurred_at, created_at, updated_at, slot) VALUES (11, 1, 'completed', '2026-05-01', '2026-05-01', '2026-05-01', 2)`).run(), /UNIQUE/);
  assert.throws(() => db.prepare(`INSERT INTO coaching_sessions (dreamer_id, coach_user_id, status, occurred_at, created_at, updated_at, slot) VALUES (11, 1, 'completed', '2026-05-01', '2026-05-01', '2026-05-01', 0)`).run(), /CHECK/);
  db.close();
  // Opening it again changes nothing.
  const again = openDatabase(file);
  assert.deepEqual(again.prepare('SELECT id, slot FROM coaching_sessions ORDER BY id').all(), [...slots, { id, slot: 4 }]);
  again.close();
});
