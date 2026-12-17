import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer, Client, type TestServer } from './helpers.ts';
import { openDatabase, type DB } from '../../server/db.ts';
import { resetAndSeed } from '../../server/seed.ts';

let s: TestServer;
before(async () => { s = await startServer(); });
after(async () => { await s.close(); });

test('a coach runs a full session and the dreamer sees it; values upsert, not duplicate', async () => {
  const coach = new Client(s.base);
  await coach.login('daniel@dreamcoach.demo');
  const dash = await coach.get('/coach/dashboard');
  const entry = dash.body.dreamers.find((c: any) => c.dreamer.name === 'Hana Sato');
  const id = entry.dreamer.id;
  const beforeSessions = (await coach.get(`/dreamers/${id}/sessions`)).body.length;

  const start = await coach.post(`/dreamers/${id}/sessions`, {});
  assert.equal(start.status, 201);
  const sid = start.body.id;
  assert.equal(start.body.status, 'in_progress');
  assert.equal(start.body.number, beforeSessions + 1);
  // Starting again returns the same open session.
  assert.equal((await coach.post(`/dreamers/${id}/sessions`, {})).body.id, sid);

  for (const [cat, v] of [['contribution', 7], ['alignment', 6], ['relationships', 8], ['energy', 5], ['commitment', 9], ['satisfaction', 8]] as const) {
    const r = await coach.put(`/dreamers/${id}/sessions/${sid}/ratings`, { category: cat, value: v });
    assert.equal(r.status, 200, JSON.stringify(r.body));
  }
  // Correct a value: upsert.
  await coach.put(`/dreamers/${id}/sessions/${sid}/ratings`, { category: 'energy', value: 6 });
  const dreams = (await coach.get(`/dreamers/${id}/dreams`)).body;
  for (const d of dreams) await coach.put(`/dreamers/${id}/sessions/${sid}/progress`, { dreamId: d.id, value: Math.min(100, (d.progress ?? 0) + 5) });
  const act = await coach.post(`/dreamers/${id}/actions`, { title: 'Call the Y about swim times', dreamId: dreams[1].id, sessionId: sid });
  assert.equal(act.status, 201);
  const notes = await coach.patch(`/dreamers/${id}/sessions/${sid}`, { notes: 'Great energy today.\nAgreed to protect Sunday mornings.', focus: 'Energy — protect sleep' });
  assert.equal(notes.status, 200);
  const done = await coach.patch(`/dreamers/${id}/sessions/${sid}`, { status: 'completed' });
  assert.equal(done.body.status, 'completed');
  assert.equal(done.body.ratings.energy, 6);
  assert.equal(Object.keys(done.body.ratings).length, 6);
  assert.equal(Object.keys(done.body.progress).length, dreams.length);
  assert.equal(done.body.actionsCreated, 1);

  const energyRows = s.db.prepare(`SELECT COUNT(*) AS n FROM ratings WHERE session_id = ? AND category = 'energy'`).get(sid) as { n: number };
  assert.equal(energyRows.n, 1, 'upsert produced one row');

  // Dreamer sees it.
  const dreamer = new Client(s.base);
  await dreamer.login('hana@dreamcoach.demo');
  const ov = await dreamer.get('/dreamers/me/overview');
  assert.equal(ov.body.snapshot.latest.energy.value, 6);
  assert.equal(ov.body.snapshot.latest.energy.source, 'session');
  assert.equal(ov.body.snapshot.lastSession.id, sid);
  const hist = await dreamer.get('/dreamers/me/care/energy');
  const last = hist.body.entries[hist.body.entries.length - 1];
  assert.equal(last.sessionId, sid);
  assert.equal(last.recordedBy.name, 'Daniel Okafor');
  const sessions = await dreamer.get('/dreamers/me/sessions');
  assert.ok(sessions.body.find((x: any) => x.id === sid).notes.includes('Sunday mornings'));
  const actions = await dreamer.get('/dreamers/me/actions?status=active');
  const mine = actions.body.find((a: any) => a.title === 'Call the Y about swim times');
  assert.ok(mine && mine.sessionId === sid && mine.createdBy.role === 'coach');

  // Dreamer completes the action; coach sees it reflected.
  const complete = await dreamer.patch(`/dreamers/me/actions/${mine.id}`, { status: 'completed' });
  assert.equal(complete.body.status, 'completed');
  assert.ok(complete.body.completedAt);
  const coachView = await coach.get(`/dreamers/${id}/actions?status=completed`);
  assert.ok(coachView.body.some((a: any) => a.id === mine.id));

  // Dreamer cannot edit session metadata or record session ratings.
  assert.equal((await dreamer.patch(`/dreamers/me/sessions/${sid}`, { notes: 'hacked' })).status, 403);
  assert.equal((await dreamer.put(`/dreamers/me/sessions/${sid}/ratings`, { category: 'energy', value: 10 })).status, 403);
  assert.equal((await dreamer.post(`/dreamers/me/sessions`, {})).status, 403);
});

test('a session counts the intention items named in it, and how many of those are now done', async () => {
  const coach = new Client(s.base);
  await coach.login('priya@dreamcoach.demo');
  const entry = (await coach.get('/coach/dashboard')).body.dreamers.find((c: any) => !c.snapshot.openSession);
  const id = entry.dreamer.id;
  const sid = (await coach.post(`/dreamers/${id}/sessions`, {})).body.id;
  const chosen: any[] = [];
  for (const title of ['Book the pottery taster', 'Phone Gran on Sunday', 'Draft the cover letter']) chosen.push((await coach.post(`/dreamers/${id}/actions`, { title, sessionId: sid })).body);
  // An action from outside this session, completed while it is open, is not this session's.
  const elsewhere = (await coach.post(`/dreamers/${id}/actions`, { title: 'Water the balcony plants' })).body;
  await coach.patch(`/dreamers/${id}/actions/${elsewhere.id}`, { status: 'completed' });
  await coach.patch(`/dreamers/${id}/actions/${chosen[0].id}`, { status: 'completed' });
  await coach.patch(`/dreamers/${id}/actions/${chosen[1].id}`, { status: 'archived' });
  let session = (await coach.patch(`/dreamers/${id}/sessions/${sid}`, { status: 'completed' })).body;
  assert.equal(session.actionsCreated, 3);
  assert.equal(session.actionsCompleted, 1);
  // Completing a chosen action after the session still counts for the session it was chosen in.
  await coach.patch(`/dreamers/${id}/actions/${chosen[2].id}`, { status: 'completed' });
  session = (await coach.get(`/dreamers/${id}/sessions/${sid}`)).body;
  assert.equal(session.actionsCompleted, 2);
  // Every session's counts match its own actions.
  const actions = (await coach.get(`/dreamers/${id}/actions`)).body;
  for (const x of (await coach.get(`/dreamers/${id}/sessions`)).body) {
    const mine = actions.filter((a: any) => a.sessionId === x.id);
    assert.equal(x.actionsCreated, mine.length, `session ${x.number} created`);
    assert.equal(x.actionsCompleted, mine.filter((a: any) => a.status === 'completed').length, `session ${x.number} completed`);
  }
  // A chosen action the dreamer makes private drops out of the coach's counts, not the dreamer's.
  const dreamer = new Client(s.base);
  await dreamer.login(entry.dreamer.email);
  await dreamer.post('/auth/privacy/unlock', { password: 'dream2026' });
  assert.equal((await dreamer.patch(`/dreamers/me/actions/${chosen[0].id}`, { isPrivate: true })).status, 200);
  const coachView = (await coach.get(`/dreamers/${id}/sessions/${sid}`)).body;
  assert.equal(coachView.actionsCreated, 2);
  assert.equal(coachView.actionsCompleted, 1);
  const ownerView = (await dreamer.get(`/dreamers/me/sessions/${sid}`)).body;
  assert.equal(ownerView.actionsCreated, 3);
  assert.equal(ownerView.actionsCompleted, 2);
  await dreamer.patch(`/dreamers/me/actions/${chosen[0].id}`, { isPrivate: false });
});

test('an empty in-progress session can be deleted; a completed one cannot', async () => {
  const coach = new Client(s.base);
  await coach.login('priya@dreamcoach.demo');
  const dash = await coach.get('/coach/dashboard');
  const id = dash.body.dreamers[0].dreamer.id;
  const started = await coach.post(`/dreamers/${id}/sessions`, {});
  assert.equal((await coach.del(`/dreamers/${id}/sessions/${started.body.id}`)).status, 200);
  const sessions = await coach.get(`/dreamers/${id}/sessions`);
  const completed = sessions.body.find((x: any) => x.status === 'completed');
  assert.equal((await coach.del(`/dreamers/${id}/sessions/${completed.id}`)).status, 400);
});

test('a session that looks empty to the coach can be deleted after clearing values the dreamer had written notes on', async () => {
  const coach = new Client(s.base);
  await coach.login('maya@dreamcoach.demo');
  const dreamer = new Client(s.base);
  const auth = await dreamer.login('lena@dreamcoach.demo');
  const id = auth.dreamerId;
  await dreamer.post('/auth/privacy/unlock', { password: 'dream2026' });
  const started = await coach.post(`/dreamers/${id}/sessions`, {});
  assert.equal(started.status, 201);
  const sid = started.body.id;
  const dream = (await coach.get(`/dreamers/${id}/dreams`)).body[0];
  await coach.put(`/dreamers/${id}/sessions/${sid}/ratings`, { category: 'energy', value: 6 });
  await coach.put(`/dreamers/${id}/sessions/${sid}/progress`, { dreamId: dream.id, value: 20 });
  const rating = (await dreamer.get('/dreamers/me/ratings?category=energy')).body.find((r: any) => r.sessionId === sid);
  const progress = (await dreamer.get(`/dreamers/me/progress?dreamId=${dream.id}`)).body.find((p: any) => p.sessionId === sid);
  const shared = 'Slept properly three nights in a row before this.';
  const kept = 'Only 20% because I have not started the study guide yet.';
  assert.equal((await dreamer.patch(`/dreamers/me/ratings/${rating.id}`, { note: shared, notePrivate: false })).status, 200);
  assert.equal((await dreamer.patch(`/dreamers/me/progress/${progress.id}`, { note: kept, notePrivate: true })).status, 200);
  // A dreamer's own entry tied to the session is theirs, not session content.
  const own = await dreamer.post('/dreamers/me/journal', { body: 'Talked it through with Maya today.', sessionId: sid });
  assert.equal(own.status, 201);

  // The coach clears both cells: to them the session is empty again, and it can be deleted.
  await coach.put(`/dreamers/${id}/sessions/${sid}/ratings`, { category: 'energy', value: null });
  const cleared = (await coach.put(`/dreamers/${id}/sessions/${sid}/progress`, { dreamId: dream.id, value: null })).body;
  assert.deepEqual([cleared.ratings, cleared.progress, cleared.notes, cleared.focus, cleared.actionsCreated], [{}, {}, '', '', 0]);
  const del = await coach.del(`/dreamers/${id}/sessions/${sid}`);
  assert.equal(del.status, 200, JSON.stringify(del.body));

  // The dreamer's words survive as their own reflections, no longer part of any session.
  const journal = (await dreamer.get('/dreamers/me/journal')).body;
  const sharedNote = journal.find((j: any) => j.body === shared);
  const privateNote = journal.find((j: any) => j.body === kept);
  assert.deepEqual([sharedNote.sessionId, sharedNote.ratingId, sharedNote.source, sharedNote.category, sharedNote.isPrivate], [null, null, 'self', 'energy', false]);
  assert.deepEqual([privateNote.sessionId, privateNote.progressId, privateNote.source, privateNote.dreamId, privateNote.isPrivate], [null, null, 'self', dream.id, true]);
  assert.equal(journal.find((j: any) => j.id === own.body.id).sessionId, null);
  const staffJournal = (await coach.get(`/dreamers/${id}/journal`)).body;
  assert.equal(staffJournal.find((j: any) => j.body === shared).sessionId, null);
  assert.ok(!staffJournal.some((j: any) => j.body === kept));
  for (const j of [sharedNote, privateNote, own.body]) await dreamer.del(`/dreamers/me/journal/${j.id}`);
});

test('staff session payloads keep a fixed cell order: a private note on a session value moves nothing', async () => {
  const director = new Client(s.base);
  await director.login('director@dreamcoach.demo');
  const dreamer = new Client(s.base);
  const auth = await dreamer.login('alicia@dreamcoach.demo');
  const id = auth.dreamerId;
  await dreamer.post('/auth/privacy/unlock', { password: 'dream2026' });
  const paths = [`/dreamers/${id}/sessions`, `/dreamers/${id}/grid`, `/dreamers/${id}/overview`, `/dreamers/${id}/timeline`, `/dreamers/${id}/progress`, '/director/dreamers'];
  const capture = async () => Promise.all(paths.map(async (p) => JSON.stringify((await director.get(p)).body)));
  const sessions = (await director.get(`/dreamers/${id}/sessions`)).body;
  for (const x of sessions) assert.deepEqual(Object.keys(x.ratings), ['contribution', 'alignment', 'relationships', 'energy', 'commitment', 'follow_through', 'satisfaction'].filter((c) => c in x.ratings), `session ${x.number} lists cells in CARE order`);
  const before = await capture();
  // A private note on the first CARE value of the first and the latest session.
  const targets = [sessions[0], sessions.filter((x: any) => x.status === 'completed').slice(-1)[0]];
  const ratings = (await dreamer.get('/dreamers/me/ratings?category=contribution')).body;
  for (const x of targets) {
    const r = ratings.find((e: any) => e.sessionId === x.id);
    assert.equal((await dreamer.patch(`/dreamers/me/ratings/${r.id}`, { note: 'Not something I want to bring up yet.', notePrivate: true })).status, 200);
  }
  const after = await capture();
  paths.forEach((p, i) => assert.equal(after[i], before[i], `${p} is byte-identical for staff`));
  for (const x of targets) await dreamer.patch(`/dreamers/me/ratings/${ratings.find((e: any) => e.sessionId === x.id).id}`, { note: null });
});

test('director can run a session for any dreamer; coach cannot for another coach’s dreamer', async () => {
  const director = new Client(s.base);
  await director.login('director@dreamcoach.demo');
  const rows = await director.get('/director/dreamers');
  const someone = rows.body.find((r: any) => r.dreamer.coach?.name === 'Maya Thompson');
  const st = await director.post(`/dreamers/${someone.dreamer.id}/sessions`, {});
  assert.equal(st.status, 201);
  assert.equal((await director.del(`/dreamers/${someone.dreamer.id}/sessions/${st.body.id}`)).status, 200);
  const coach = new Client(s.base);
  await coach.login('priya@dreamcoach.demo');
  assert.equal((await coach.post(`/dreamers/${someone.dreamer.id}/sessions`, {})).status, 404);
});

test('dream progress reaching 100% marks the dream achieved, based on shared entries', async () => {
  const dreamer = new Client(s.base);
  await dreamer.login('theo@dreamcoach.demo');
  await dreamer.post('/auth/privacy/unlock', { password: 'dream2026' });
  const dreams = (await dreamer.get('/dreamers/me/dreams')).body;
  const d = dreams[0];
  // A private 100% does not mark it achieved for anyone.
  await dreamer.post('/dreamers/me/check-ins', { progress: [{ dreamId: d.id, value: 100, isPrivate: true }] });
  let after = (await dreamer.get('/dreamers/me/dreams')).body.find((x: any) => x.id === d.id);
  assert.equal(after.achievedAt, null);
  assert.equal(after.progress, 100, 'the owner still sees their private 100%');
  await dreamer.post('/dreamers/me/check-ins', { progress: [{ dreamId: d.id, value: 100 }] });
  after = (await dreamer.get('/dreamers/me/dreams')).body.find((x: any) => x.id === d.id);
  assert.ok(after.achievedAt);
});

test('sharing an older private 100% marks the dream achieved, dated by that entry, whatever came after', async () => {
  const dreamer = new Client(s.base);
  await dreamer.login('sam@dreamcoach.demo');
  await dreamer.post('/auth/privacy/unlock', { password: 'dream2026' });
  const dream = (await dreamer.get('/dreamers/me/dreams')).body.find((d: any) => !d.achievedAt);
  const daysAgo = (n: number) => new Date(Date.now() - n * 86400_000).toISOString();
  const hundred = (await dreamer.post('/dreamers/me/check-ins', { occurredAt: daysAgo(6), progress: [{ dreamId: dream.id, value: 100, isPrivate: true }] })).body.progress[0];
  const later = (await dreamer.post('/dreamers/me/check-ins', { occurredAt: daysAgo(3), progress: [{ dreamId: dream.id, value: 40 }] })).body.progress[0];
  const achievedAt = async () => (await dreamer.get('/dreamers/me/dreams')).body.find((d: any) => d.id === dream.id).achievedAt;
  assert.equal(await achievedAt(), null);
  await dreamer.patch(`/dreamers/me/progress/${hundred.id}`, { isPrivate: false });
  assert.equal(await achievedAt(), hundred.occurredAt, 'achieved since the shared 100%, although a lower value came later');
  // Moving that entry moves the date; removing it removes the badge.
  const moved = (await dreamer.patch(`/dreamers/me/progress/${hundred.id}`, { occurredAt: daysAgo(5) })).body;
  assert.equal(await achievedAt(), moved.occurredAt);
  for (const p of [later, hundred]) await dreamer.del(`/dreamers/me/progress/${p.id}`);
  assert.equal(await achievedAt(), null);
});

test('a dream achieved in a session is dated with it when the session’s date changes', async () => {
  const coach = new Client(s.base);
  await coach.login('maya@dreamcoach.demo');
  const marcus = (await coach.get('/coach/dashboard')).body.dreamers.find((c: any) => c.dreamer.name === 'Marcus Bell').dreamer.id;
  const dreams = async () => (await coach.get(`/dreamers/${marcus}/dreams`)).body as any[];
  const achieved = (await dreams()).find((d) => d.achievedAt);
  const session = (await coach.get(`/dreamers/${marcus}/sessions`)).body.find((x: any) => x.occurredAt === achieved.achievedAt);
  assert.ok(session, 'seeded: the dream was achieved in a coaching session');
  const earlier = new Date(Date.parse(session.occurredAt) - 86400_000).toISOString();
  assert.equal((await coach.patch(`/dreamers/${marcus}/sessions/${session.id}`, { occurredAt: earlier })).status, 200);
  const moved = (await dreams()).find((d) => d.id === achieved.id);
  assert.equal(moved.achievedAt, earlier);
  assert.equal(moved.updatedAt, achieved.updatedAt, 'a derived badge is not an edit of the dream');
  await coach.patch(`/dreamers/${marcus}/sessions/${session.id}`, { occurredAt: session.occurredAt });
  assert.deepEqual((await dreams()).find((d) => d.id === achieved.id), achieved);
});

test('a database written by an earlier version has its Achieved badges derived again when it opens', () => {
  const file = path.join(os.tmpdir(), `dc-achieved-${process.pid}-${Date.now()}.db`);
  const read = (db: DB) => db.prepare('SELECT id, achieved_at, updated_at FROM dreams ORDER BY id').all() as { id: number; achieved_at: string | null; updated_at: string }[];
  try {
    let db = openDatabase(file);
    resetAndSeed(db);
    const derived = read(db);
    const achieved = derived.filter((d) => d.achieved_at);
    assert.ok(achieved.length > 0);
    // What the earlier rule could leave behind: a badge lost after a private-and-back round trip, and a stray one.
    db.prepare('UPDATE dreams SET achieved_at = NULL WHERE id = ?').run(achieved[0]!.id);
    db.prepare('UPDATE dreams SET achieved_at = ? WHERE id = ?').run(new Date().toISOString(), derived.find((d) => !d.achieved_at)!.id);
    db.close();
    db = openDatabase(file);
    assert.deepEqual(read(db), derived);
    db.close();
  } finally {
    for (const f of [file, `${file}-wal`, `${file}-shm`]) fs.rmSync(f, { force: true });
  }
});

test('validation: out-of-range and malformed input is rejected cleanly', async () => {
  const dreamer = new Client(s.base);
  await dreamer.login('owen@dreamcoach.demo');
  assert.equal((await dreamer.post('/dreamers/me/check-ins', { ratings: [{ category: 'energy', value: 11 }] })).status, 400);
  assert.equal((await dreamer.post('/dreamers/me/check-ins', { ratings: [{ category: 'vibes', value: 5 }] })).status, 400);
  assert.equal((await dreamer.post('/dreamers/me/check-ins', {})).status, 400);
  assert.equal((await dreamer.post('/dreamers/me/actions', { title: '   ' })).status, 400);
  assert.equal((await dreamer.post('/dreamers/me/journal', { body: '' })).status, 400);
  const res = await fetch(`${s.base}/api/dreamers/me/journal`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: dreamer.cookie }, body: '{bad json' });
  assert.equal(res.status, 400);
});

test('ratings and progress take one decimal: 7.5 and 63.5% are kept, more decimals and out-of-range values are refused (decision #174)', async () => {
  const coach = new Client(s.base);
  await coach.login('daniel@dreamcoach.demo');
  const id = (await coach.get('/coach/dashboard')).body.dreamers.find((c: any) => c.dreamer.name === 'Hana Sato').dreamer.id;
  const sid = (await coach.post(`/dreamers/${id}/sessions`, {})).body.id;
  const dream = (await coach.get(`/dreamers/${id}/dreams`)).body.find((d: any) => d.isFocus && !d.achievedAt);
  const rate = (category: string, value: unknown) => coach.put(`/dreamers/${id}/sessions/${sid}/ratings`, { category, value });
  const progress = (value: unknown) => coach.put(`/dreamers/${id}/sessions/${sid}/progress`, { dreamId: dream.id, value });

  // Session grid writes.
  assert.equal((await rate('energy', 7.5)).body.ratings.energy, 7.5);
  assert.equal((await rate('commitment', 0.1)).body.ratings.commitment, 0.1);
  assert.equal((await rate('alignment', 10)).body.ratings.alignment, 10);
  assert.equal((await progress(63.5)).body.progress[dream.id], 63.5);
  for (const [r, message] of [[await rate('energy', 7.25), 'Use at most one decimal, like 7.5.'], [await rate('energy', 10.5), 'Ratings go from 0 to 10.'], [await rate('energy', -0.5), 'Ratings go from 0 to 10.'],
    [await progress(63.55), 'Use at most one decimal, like 7.5.'], [await progress(100.5), 'Progress goes from 0 to 100%.']] as const) {
    assert.deepEqual([r.status, r.body.code, r.body.error], [400, 'invalid', message]);
  }
  const stored = s.db.prepare(`SELECT value, typeof(value) AS t FROM ratings WHERE session_id = ? AND category = 'energy'`).get(sid) as { value: number; t: string };
  assert.deepEqual(stored, { value: 7.5, t: 'real' }, 'a refused value leaves the stored one alone, kept exactly');
  // 99.9% is not "Living it"; 100 is.
  await progress(99.9);
  assert.equal((await coach.get(`/dreamers/${id}/dreams`)).body.find((d: any) => d.id === dream.id).achievedAt, null);
  await progress(100);
  assert.ok((await coach.get(`/dreamers/${id}/dreams`)).body.find((d: any) => d.id === dream.id).achievedAt);
  await progress(63.5);
  assert.equal((await coach.get(`/dreamers/${id}/dreams`)).body.find((d: any) => d.id === dream.id).achievedAt, null, 'nothing else reached 100');
  assert.equal((await coach.patch(`/dreamers/${id}/sessions/${sid}`, { status: 'completed' })).status, 200);

  // Self check-ins and edits.
  const dreamer = new Client(s.base);
  await dreamer.login('hana@dreamcoach.demo');
  const ci = await dreamer.post('/dreamers/me/check-ins', { ratings: [{ category: 'relationships', value: 6.5 }], progress: [{ dreamId: dream.id, value: 42.5 }] });
  assert.equal(ci.status, 201, JSON.stringify(ci.body));
  assert.deepEqual([ci.body.ratings[0].value, ci.body.progress[0].value], [6.5, 42.5]);
  const countBefore = (s.db.prepare('SELECT COUNT(*) AS n FROM check_ins').get() as { n: number }).n;
  const bad = await dreamer.post('/dreamers/me/check-ins', { ratings: [{ category: 'relationships', value: 8 }], progress: [{ dreamId: dream.id, value: 42.55 }] });
  assert.deepEqual([bad.status, bad.body.error], [400, 'Use at most one decimal, like 7.5.']);
  assert.equal((s.db.prepare('SELECT COUNT(*) AS n FROM check_ins').get() as { n: number }).n, countBefore, 'nothing of a refused check-in is saved');
  const rid = ci.body.ratings[0].id;
  assert.deepEqual([(await dreamer.patch(`/dreamers/me/ratings/${rid}`, { value: 7.25 })).status, (await dreamer.patch(`/dreamers/me/ratings/${rid}`, { value: 12 })).status], [400, 400]);
  assert.equal((await dreamer.patch(`/dreamers/me/ratings/${rid}`, { value: 8.5 })).body.value, 8.5);
  const pid = ci.body.progress[0].id;
  assert.equal((await dreamer.patch(`/dreamers/me/progress/${pid}`, { value: 42.55 })).status, 400);
  assert.equal((await dreamer.patch(`/dreamers/me/progress/${pid}`, { value: 47.5 })).body.value, 47.5);
  // Floating point noise from a client is stored as the one-decimal value it means.
  assert.equal((await dreamer.patch(`/dreamers/me/progress/${pid}`, { value: 0.1 + 0.2 })).body.value, 0.3);
  const ov = (await dreamer.get('/dreamers/me/overview')).body;
  assert.equal(ov.snapshot.latest.relationships.value, 8.5);
});

test('dreamers can change privacy of session-recorded entries but not their values; coaches the reverse', async () => {
  const dreamer = new Client(s.base);
  await dreamer.login('marcus@dreamcoach.demo');
  await dreamer.post('/auth/privacy/unlock', { password: 'dream2026' });
  const ratings = (await dreamer.get('/dreamers/me/ratings?category=energy')).body;
  const sessionRating = ratings.find((r: any) => r.source === 'session');
  // A shared one: a coach never sees a private self rating at all (404), which is not what this checks. Which self
  // rating comes first moves with the sample's dates, and the earliest can be a private one.
  const selfRating = ratings.find((r: any) => r.source === 'self' && !r.isPrivate);
  assert.ok(sessionRating && selfRating);
  assert.equal((await dreamer.patch(`/dreamers/me/ratings/${sessionRating.id}`, { value: 10 })).status, 403);
  assert.equal((await dreamer.patch(`/dreamers/me/ratings/${sessionRating.id}`, { isPrivate: true })).status, 200);
  assert.equal((await dreamer.patch(`/dreamers/me/ratings/${sessionRating.id}`, { isPrivate: false })).status, 200);
  const edited = await dreamer.patch(`/dreamers/me/ratings/${selfRating.id}`, { value: 3, note: 'edited note', notePrivate: true });
  assert.equal(edited.status, 200);
  assert.equal(edited.body.value, 3);
  assert.equal(edited.body.note.body, 'edited note');
  assert.equal(edited.body.note.isPrivate, true);
  const coach = new Client(s.base);
  await coach.login('maya@dreamcoach.demo');
  const id = (await dreamer.get('/dreamers/me/overview')).body.dreamer.id;
  assert.equal((await coach.patch(`/dreamers/${id}/ratings/${selfRating.id}`, { value: 9 })).status, 403);
  assert.equal((await coach.patch(`/dreamers/${id}/ratings/${sessionRating.id}`, { value: 9 })).status, 200);
  assert.equal((await coach.patch(`/dreamers/${id}/ratings/${sessionRating.id}`, { isPrivate: true })).status, 403);
  // Coach's edit shows for the dreamer.
  const after = (await dreamer.get('/dreamers/me/ratings?category=energy')).body.find((r: any) => r.id === sessionRating.id);
  assert.equal(after.value, 9);
});

test('dreamers add, edit and remove their own notes on session-recorded entries; the value stays the coach’s', async () => {
  const dreamer = new Client(s.base);
  const auth = await dreamer.login('owen@dreamcoach.demo');
  await dreamer.post('/auth/privacy/unlock', { password: 'dream2026' });
  const coach = new Client(s.base);
  await coach.login('maya@dreamcoach.demo');
  const id = auth.dreamerId;
  const rating = (await dreamer.get('/dreamers/me/ratings?category=energy')).body.find((r: any) => r.source === 'session' && !r.note);
  const progress = (await dreamer.get('/dreamers/me/progress')).body.find((p: any) => p.source === 'session' && !p.note);
  assert.ok(rating && progress);
  const coachEnergy = async () => (await coach.get(`/dreamers/${id}/care/energy`)).body.entries.find((e: any) => e.id === rating.id);

  // A shared note: the coach sees it next to the value they recorded.
  const added = await dreamer.patch(`/dreamers/me/ratings/${rating.id}`, { note: 'Tired, but it was a good tired.' });
  assert.equal(added.status, 200, JSON.stringify(added.body));
  assert.equal(added.body.value, rating.value);
  assert.equal(added.body.note.body, 'Tired, but it was a good tired.');
  assert.equal(added.body.note.isPrivate, false);
  assert.equal((await coachEnergy()).note.body, 'Tired, but it was a good tired.');

  // Edited and made private: the coach sees the value with no note.
  const edited = await dreamer.patch(`/dreamers/me/ratings/${rating.id}`, { note: 'Honestly I was running on empty.', notePrivate: true });
  assert.equal(edited.status, 200);
  assert.equal(edited.body.note.isPrivate, true);
  const seen = await coachEnergy();
  assert.equal(seen.value, rating.value);
  assert.equal(seen.note, null);

  // Staff can neither write, overwrite nor clear the dreamer's note, and the value stays theirs to record.
  assert.equal((await coach.patch(`/dreamers/${id}/ratings/${rating.id}`, { note: 'Coach words' })).status, 403);
  assert.equal((await coach.patch(`/dreamers/${id}/ratings/${rating.id}`, { note: null })).status, 403);
  assert.equal((await dreamer.patch(`/dreamers/me/ratings/${rating.id}`, { value: 10 })).status, 403);
  assert.equal((await coach.patch(`/dreamers/${id}/ratings/${rating.id}`, { value: rating.value })).status, 200);
  const kept = (await dreamer.get('/dreamers/me/ratings?category=energy')).body.find((r: any) => r.id === rating.id);
  assert.equal(kept.note.body, 'Honestly I was running on empty.');
  assert.equal(kept.note.isPrivate, true);

  // Removing the note.
  const removed = await dreamer.patch(`/dreamers/me/ratings/${rating.id}`, { note: null });
  assert.equal(removed.status, 200);
  assert.equal(removed.body.note, null);

  // Progress entries work the same way, including a private note in one step.
  const p = await dreamer.patch(`/dreamers/me/progress/${progress.id}`, { note: 'Slower than I hoped.', notePrivate: true });
  assert.equal(p.status, 200, JSON.stringify(p.body));
  assert.equal(p.body.value, progress.value);
  assert.equal(p.body.note.isPrivate, true);
  const coachProgress = (await coach.get(`/dreamers/${id}/progress`)).body.find((e: any) => e.id === progress.id);
  assert.equal(coachProgress.note, null);
  assert.equal((await dreamer.patch(`/dreamers/me/progress/${progress.id}`, { value: 99 })).status, 403);
  assert.equal((await coach.patch(`/dreamers/${id}/progress/${progress.id}`, { note: 'x' })).status, 403);
  await dreamer.patch(`/dreamers/me/progress/${progress.id}`, { note: null });
});

test('one open session per dreamer: reopening waits for the open one; completing again keeps the original end', async () => {
  const coach = new Client(s.base);
  await coach.login('daniel@dreamcoach.demo');
  const id = (await coach.get('/coach/dashboard')).body.dreamers.find((c: any) => c.dreamer.name === 'Darnell Price').dreamer.id;
  const last = (await coach.get(`/dreamers/${id}/sessions`)).body.filter((x: any) => x.status === 'completed').slice(-1)[0];
  const open = (await coach.post(`/dreamers/${id}/sessions`, {})).body;
  const refused = await coach.patch(`/dreamers/${id}/sessions/${last.id}`, { status: 'in_progress' });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error, 'Finish or delete the open session first.');
  assert.equal((await coach.del(`/dreamers/${id}/sessions/${open.id}`)).status, 200);

  const reopened = await coach.patch(`/dreamers/${id}/sessions/${last.id}`, { status: 'in_progress' });
  assert.equal(reopened.status, 200);
  assert.equal(reopened.body.completedAt, null);
  assert.equal((await coach.get(`/dreamers/${id}/overview`)).body.snapshot.openSession.id, last.id);
  const again = await coach.patch(`/dreamers/${id}/sessions/${last.id}`, { status: 'completed' });
  assert.equal(again.body.completedAt, last.completedAt, 'the session still ended when it first ended');
  assert.equal(again.body.coach.id, last.coach.id);
});

test('a session is credited to the coach who completes it', async () => {
  const director = new Client(s.base);
  await director.login('director@dreamcoach.demo');
  const daniel = new Client(s.base);
  await daniel.login('daniel@dreamcoach.demo');
  const priya = new Client(s.base);
  const priyaUser = (await priya.login('priya@dreamcoach.demo')).user;
  const hana = (await daniel.get('/coach/dashboard')).body.dreamers.find((c: any) => c.dreamer.name === 'Hana Sato').dreamer;
  const credit = async (name: string) => (await director.get('/director/overview')).body.coaches.find((c: any) => c.coach.name === name).sessionsTotal;
  const before = { daniel: await credit('Daniel Okafor'), priya: await credit('Priya Raman') };

  // Daniel starts a session, then Hana moves to Priya, who finishes it.
  const sid = (await daniel.post(`/dreamers/${hana.id}/sessions`, {})).body.id;
  await daniel.put(`/dreamers/${hana.id}/sessions/${sid}/ratings`, { category: 'energy', value: 7 });
  await director.patch(`/director/dreamers/${hana.id}`, { coachUserId: priyaUser.id });
  const done = await priya.patch(`/dreamers/${hana.id}/sessions/${sid}`, { status: 'completed' });
  assert.equal(done.status, 200);
  assert.equal(done.body.coach.name, 'Priya Raman');
  assert.equal(await credit('Priya Raman'), before.priya + 1);
  assert.equal(await credit('Daniel Okafor'), before.daniel);
  await director.patch(`/director/dreamers/${hana.id}`, { coachUserId: (await daniel.get('/auth/me')).body.user.id });
});

test('entries and sessions cannot be dated in the future', async () => {
  const dreamer = new Client(s.base);
  await dreamer.login('owen@dreamcoach.demo');
  const future = new Date(Date.now() + 2 * 86400000).toISOString();
  const soon = new Date(Date.now() + 60000).toISOString();
  const res = await dreamer.post('/dreamers/me/check-ins', { occurredAt: future, reflection: { body: 'From the future' } });
  assert.equal(res.status, 400);
  assert.match(res.body.error, /Choose a date and time up to now/);
  assert.equal((await dreamer.post('/dreamers/me/journal', { body: 'x', occurredAt: future })).status, 400);
  const ok = await dreamer.post('/dreamers/me/check-ins', { occurredAt: soon, ratings: [{ category: 'energy', value: 6 }] });
  assert.equal(ok.status, 201, 'a minute of clock difference is fine');
  assert.equal((await dreamer.patch(`/dreamers/me/ratings/${ok.body.ratings[0].id}`, { occurredAt: future })).status, 400);
  const j = (await dreamer.post('/dreamers/me/journal', { body: 'Dated today' })).body;
  assert.equal((await dreamer.patch(`/dreamers/me/journal/${j.id}`, { occurredAt: future })).status, 400);

  const coach = new Client(s.base);
  await coach.login('maya@dreamcoach.demo');
  const id = (await dreamer.get('/auth/me')).body.dreamerId;
  assert.equal((await coach.post(`/dreamers/${id}/sessions`, { occurredAt: future })).status, 400);
  const sid = (await coach.post(`/dreamers/${id}/sessions`, {})).body.id;
  assert.equal((await coach.patch(`/dreamers/${id}/sessions/${sid}`, { occurredAt: future })).status, 400);
  await coach.del(`/dreamers/${id}/sessions/${sid}`);
});

test('a journal entry can only be tagged with the dreamer’s own dreams', async () => {
  const dreamer = new Client(s.base);
  await dreamer.login('alicia@dreamcoach.demo');
  const director = new Client(s.base);
  await director.login('director@dreamcoach.demo');
  const mine = (await dreamer.get('/dreamers/me/dreams')).body[0];
  const other = (await director.get('/director/dreamers')).body.find((r: any) => r.dreamer.name === 'Darnell Price').snapshot.dreams[0];
  const j = (await dreamer.post('/dreamers/me/journal', { body: 'Tag me' })).body;
  for (const dreamId of [other.id, 999999]) {
    const res = await dreamer.patch(`/dreamers/me/journal/${j.id}`, { dreamId });
    assert.equal(res.status, 400);
    assert.equal(res.body.error, 'Unknown dream.');
  }
  assert.equal((await dreamer.patch(`/dreamers/me/journal/${j.id}`, { dreamId: mine.id })).body.dreamId, mine.id);
  await dreamer.del(`/dreamers/me/journal/${j.id}`);
});

test('a dreamer’s note on a coach-recorded value is listed when it was written, for the dreamer and staff alike', async () => {
  const dreamer = new Client(s.base);
  const auth = await dreamer.login('grace@dreamcoach.demo');
  const coach = new Client(s.base);
  await coach.login('priya@dreamcoach.demo');
  const id = auth.dreamerId;
  const monthAgo = new Date(Date.now() - 30 * 86400_000).toISOString();
  const rating = (await dreamer.get('/dreamers/me/ratings?category=alignment')).body.find((r: any) => r.source === 'session' && !r.note && r.occurredAt < monthAgo);
  assert.ok(rating);
  const body = 'What I meant by that number, in my own words.';
  const noted = await dreamer.patch(`/dreamers/me/ratings/${rating.id}`, { note: body });
  assert.equal(noted.status, 200);
  const writtenAt = noted.body.note.createdAt;
  // The dreamer's timeline, the coach's "Recent shared activity" and the journal all put it where it counts: now.
  const placed = (items: any[], at: (it: any) => string, what: string) => {
    const i = items.findIndex((it) => (it.item ?? it).body === body);
    assert.ok(i >= 0, `${what} lists the note`);
    assert.equal(at(items[i]), writtenAt, `${what} dates it when it was written`);
    assert.ok(items.slice(0, i).every((it) => at(it) >= writtenAt) && items.slice(i + 1).every((it) => at(it) <= writtenAt), `${what} orders it by that date`);
    return items[i];
  };
  for (const [what, items] of [
    ['the dreamer’s timeline', (await dreamer.get('/dreamers/me/timeline?limit=10')).body],
    ['the staff timeline', (await coach.get(`/dreamers/${id}/timeline?limit=10`)).body],
    ['Recent shared activity', (await coach.get(`/dreamers/${id}/overview`)).body.recentActivity],
  ] as [string, any[]][]) {
    const it = placed(items, (x) => x.at, what);
    assert.equal(it.kind, 'journal');
    assert.equal(it.item.ratingId, rating.id);
    assert.equal(it.item.sessionId, rating.sessionId, 'still tied to its session value');
  }
  const all = (await coach.get(`/dreamers/${id}/timeline?limit=1000`)).body as any[];
  assert.ok(all.some((it) => it.kind === 'session' && it.item.id === rating.sessionId), 'its session is listed too');
  const activity = (j: any) => (j.checkInId == null && (j.ratingId != null || j.progressId != null) ? j.createdAt : j.occurredAt);
  placed((await coach.get(`/dreamers/${id}/journal`)).body, activity, 'the journal');
  // What feeds "Since last session": entries since a moment before it was written include it.
  const since = (await coach.get(`/dreamers/${id}/journal?from=${new Date(Date.parse(writtenAt) - 1000).toISOString()}`)).body;
  assert.deepEqual(since.map((j: any) => j.body), [body]);
  await dreamer.patch(`/dreamers/me/ratings/${rating.id}`, { note: null });
});
