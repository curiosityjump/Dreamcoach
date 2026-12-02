/**
 * Only-me dreams. A dream the dreamer keeps to themselves, and everything in it, does not exist for staff:
 * not in any list, count, average, grid, export or error message.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client, loginAsAdmin, allStrings, uniqueMarker, type TestServer } from './helpers.ts';

let s: TestServer;
before(async () => { s = await startServer(); });
after(async () => { await s.close(); });

async function as(email: string) {
  const c = new Client(s.base);
  const auth = await c.login(email);
  return Object.assign(c, { dreamerId: auth.dreamerId as number });
}
const unlock = (c: Client) => c.post('/auth/privacy/unlock', { password: 'dream2026' });
const lock = (c: Client) => c.post('/auth/privacy/lock');

/** Everything staff can read about a dreamer, plus the aggregates and every CSV export. */
async function staffPayloads(coach: Client, director: Client, id: number) {
  const out: Record<string, unknown> = {};
  for (const p of ['dreams', 'overview', 'grid', 'timeline', 'journal', 'actions', 'progress', 'check-ins', 'sessions']) {
    out[`coach ${p}`] = (await coach.get(`/dreamers/${id}/${p}`)).body;
    out[`director ${p}`] = (await director.get(`/dreamers/${id}/${p}`)).body;
  }
  out.dashboard = (await coach.get('/coach/dashboard')).body;
  out.directorOverview = (await director.get('/director/overview')).body;
  out.directorDreamers = (await director.get('/director/dreamers')).body;
  for (const d of (await (await loginAsAdmin(s.base, 'director@dreamcoach.demo')).get('/admin/data/exports')).body) out[`export ${d.key}`] = (await (await loginAsAdmin(s.base, 'director@dreamcoach.demo')).get(`/admin/data/exports/${d.key}.csv`)).body;
  return out;
}

test('an Only-me dream and everything in it leaves no trace in anything staff can read', async () => {
  const owen = await as('owen@dreamcoach.demo');
  const maya = await as('maya@dreamcoach.demo');
  const director = await as('director@dreamcoach.demo');
  const id = owen.dreamerId;
  const before = await staffPayloads(maya, director, id);
  const marker = uniqueMarker();

  // Saved while private entries are hidden: the reply is null, like any private row saved that way.
  const hiddenSave = await owen.post('/dreamers/me/dreams', { title: `Hidden-mode dream ${marker}`, description: marker, isPrivate: true, horizon: 'years_1_3', lifeArea: 'work' });
  assert.deepEqual([hiddenSave.status, hiddenSave.body], [201, null]);
  assert.deepEqual(await staffPayloads(maya, director, id), before);
  assert.deepEqual((await owen.get('/dreamers/me/dreams')).body, (await maya.get(`/dreamers/${id}/dreams`)).body, 'hidden: the dreamer sees exactly what the coach sees');

  await unlock(owen);
  const dream = (await owen.post('/dreamers/me/dreams', { title: `Shown-mode dream ${marker}`, isPrivate: true })).body;
  assert.deepEqual([dream.isPrivate, dream.isFocus, dream.status], [true, false, 'active']);
  const mine = (await owen.get('/dreamers/me/dreams')).body;
  assert.equal(mine.filter((d: any) => d.isPrivate).length, 2);
  const first = mine.find((d: any) => d.title.startsWith('Hidden-mode'));

  // Everything written under it is Only me, whatever the request says.
  const ci = (await owen.post('/dreamers/me/check-ins', { progress: [{ dreamId: dream.id, value: 100, isPrivate: false, note: `note ${marker}`, notePrivate: false }, { dreamId: first.id, value: 30 }] })).body;
  // (Entries of one check-in come back in the order of the dreams, so the earlier dream is first.)
  assert.deepEqual(ci.progress.map((p: any) => [p.dreamId, p.isPrivate, p.note?.isPrivate ?? null]), [[first.id, true, null], [dream.id, true, true]]);
  ci.progress.reverse();
  const note = (await owen.post('/dreamers/me/journal', { body: `entry ${marker}`, dreamId: dream.id, isPrivate: false })).body;
  const milestone = (await owen.post('/dreamers/me/journal', { body: `milestone ${marker}`, dreamId: dream.id, kind: 'milestone' })).body;
  const action = (await owen.post('/dreamers/me/actions', { title: `action ${marker}`, dreamId: dream.id, isPrivate: false })).body;
  assert.deepEqual([note.isPrivate, milestone.isPrivate, action.isPrivate], [true, true, true]);
  // A private dream can still be marked as lived, for the dreamer alone.
  const lived = (await owen.get('/dreamers/me/dreams')).body.find((d: any) => d.id === dream.id);
  assert.deepEqual([lived.status, lived.progress, lived.activeActions], ['achieved', 100, 1]);

  const afterWrites = await staffPayloads(maya, director, id);
  assert.deepEqual(afterWrites, before, 'nothing staff can read has changed');
  assert.ok(!allStrings(afterWrites).some((x) => x.includes(marker)));
  for (const table of ['dream_progress', 'journal_entries', 'actions']) {
    assert.equal((s.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE dream_id IN (?, ?) AND is_private = 0`).get(dream.id, first.id) as { n: number }).n, 0);
  }

  // Sharing a single row under it is refused; the dream has to be shared first.
  for (const r of [
    await owen.patch(`/dreamers/me/progress/${ci.progress[0].id}`, { isPrivate: false }),
    await owen.patch(`/dreamers/me/progress/${ci.progress[0].id}`, { notePrivate: false }),
    await owen.patch(`/dreamers/me/journal/${note.id}`, { isPrivate: false }),
    await owen.patch(`/dreamers/me/journal/${ci.progress[0].note.id}`, { isPrivate: false }),
    await owen.patch(`/dreamers/me/actions/${action.id}`, { isPrivate: false }),
  ]) {
    assert.deepEqual([r.status, r.body.code], [409, 'dream_private']);
    assert.match(r.body.error, /Share the dream first/);
  }
  // Other edits of those rows are fine, and they stay private.
  assert.equal((await owen.patch(`/dreamers/me/progress/${ci.progress[0].id}`, { note: `edited ${marker}` })).body.note.isPrivate, true);
  assert.equal((await owen.patch(`/dreamers/me/actions/${action.id}`, { status: 'completed' })).body.isPrivate, true);

  // Linking an existing shared row to it makes that row private in the same step.
  const sharedAction = (await owen.post('/dreamers/me/actions', { title: `linked action ${marker}` })).body;
  const sharedNote = (await owen.post('/dreamers/me/journal', { body: `linked note ${marker}` })).body;
  assert.ok(allStrings((await maya.get(`/dreamers/${id}/actions`)).body).some((x) => x.includes(marker)));
  assert.equal((await owen.patch(`/dreamers/me/actions/${sharedAction.id}`, { dreamId: dream.id })).body.isPrivate, true);
  assert.equal((await owen.patch(`/dreamers/me/journal/${sharedNote.id}`, { dreamId: dream.id })).body.isPrivate, true);
  assert.equal((await owen.patch(`/dreamers/me/actions/${sharedAction.id}`, { dreamId: dream.id, isPrivate: false })).status, 409);
  assert.ok(!allStrings(await staffPayloads(maya, director, id)).some((x) => x.includes(marker)));
  // Moving it off the private dream lets it be shared again.
  assert.equal((await owen.patch(`/dreamers/me/actions/${sharedAction.id}`, { dreamId: null, isPrivate: false })).body.isPrivate, false);
  await owen.del(`/dreamers/me/actions/${sharedAction.id}`);
  await owen.del(`/dreamers/me/journal/${sharedNote.id}`);
  assert.deepEqual(await staffPayloads(maya, director, id), before);

  // Hidden again: the dreamer's own lists equal the coach's, and the dream is not found by id.
  await lock(owen);
  assert.deepEqual((await owen.get('/dreamers/me/dreams')).body, (await maya.get(`/dreamers/${id}/dreams`)).body);
  for (const r of [
    await owen.patch(`/dreamers/me/dreams/${dream.id}`, { title: 'x' }), await owen.patch(`/dreamers/me/dreams/${dream.id}`, { isPrivate: false }),
    await owen.del(`/dreamers/me/dreams/${dream.id}`), await owen.get(`/dreamers/me/dreams/${dream.id}/history`),
  ]) assert.deepEqual([r.status, r.body.code], [404, 'not_found']);
  const blind = await owen.post('/dreamers/me/journal', { body: 'x', dreamId: dream.id });
  assert.deepEqual([blind.status, blind.body.error], [400, 'Unknown dream.']);
});

test('for staff, an Only-me dream id answers exactly like an id that does not exist', async () => {
  const grace = await as('grace@dreamcoach.demo');
  const priya = await as('priya@dreamcoach.demo');
  const director = await as('director@dreamcoach.demo');
  const id = grace.dreamerId;
  await unlock(grace);
  const secret = (await grace.post('/dreamers/me/dreams', { title: 'Nobody else’s business', isPrivate: true })).body.id as number;
  const missing = 987654321012;
  const sid = (await priya.post(`/dreamers/${id}/sessions`, {})).body.id;
  for (const staff of [priya, director]) {
    const probes: ((dreamId: number) => Promise<{ status: number; body: unknown }>)[] = [
      (d) => staff.get(`/dreamers/${id}/dreams/${d}/history`),
      (d) => staff.patch(`/dreamers/${id}/dreams/${d}`, { title: 'x' }),
      (d) => staff.patch(`/dreamers/${id}/dreams/${d}`, { isPrivate: false }),
      (d) => staff.patch(`/dreamers/${id}/dreams/${d}`, { isFocus: true }),
      (d) => staff.del(`/dreamers/${id}/dreams/${d}`),
      (d) => staff.put(`/dreamers/${id}/sessions/${sid}/progress`, { dreamId: d, value: 50 }),
      (d) => staff.put(`/dreamers/${id}/sessions/${sid}/progress`, { dreamId: d, value: null }),
      (d) => staff.post(`/dreamers/${id}/actions`, { title: 'x', dreamId: d }),
      (d) => staff.post(`/dreamers/${id}/journal`, { body: 'x', dreamId: d }),
      (d) => staff.post(`/dreamers/${id}/journal`, { body: 'x', dreamId: d, sessionId: sid }),
      (d) => staff.post(`/dreamers/${id}/journal`, { body: 'x', dreamId: d, sessionId: sid, kind: 'milestone' }),
      (d) => staff.get(`/dreamers/${id}/progress?dreamId=${d}`),
      (d) => staff.get(`/dreamers/${id}/journal?dreamId=${d}`),
    ];
    for (const [i, probe] of probes.entries()) {
      const [a, b] = [await probe(secret), await probe(missing)];
      assert.deepEqual(a, b, `probe ${i}`);
      assert.ok(a.status === 200 ? Array.isArray(a.body) && a.body.length === 0 : a.status >= 400, `probe ${i} gives nothing away`);
    }
    // An action of theirs cannot be moved onto it either.
    const act = (await staff.post(`/dreamers/${id}/actions`, { title: 'A shared step' })).body;
    assert.deepEqual(await staff.patch(`/dreamers/${id}/actions/${act.id}`, { dreamId: secret }), await staff.patch(`/dreamers/${id}/actions/${act.id}`, { dreamId: missing }));
  }
  assert.equal((s.db.prepare('SELECT COUNT(*) AS n FROM dream_progress WHERE dream_id = ?').get(secret) as { n: number }).n, 0);
  // The focus limit never counts it: focus dreams are always shared.
  assert.equal((await grace.get('/dreamers/me/dreams')).body.find((d: any) => d.id === secret).isFocus, false);
});

test('making a shared dream Only me removes it everywhere; sharing it again restores exactly what was shared', async () => {
  const marcus = await as('marcus@dreamcoach.demo');
  const maya = await as('maya@dreamcoach.demo');
  const director = await as('director@dreamcoach.demo');
  const id = marcus.dreamerId;
  await unlock(marcus);
  // A shared dream outside focus that Marcus is living, with a value recorded in a session, a linked action and
  // a private note of his own.
  const dream = (await marcus.get('/dreamers/me/dreams')).body.find((d: any) => !d.isFocus && d.status === 'achieved');
  assert.ok(dream, 'seeded: an achieved dream outside focus');
  const sid = (await maya.post(`/dreamers/${id}/sessions`, {})).body.id;
  await maya.put(`/dreamers/${id}/sessions/${sid}/progress`, { dreamId: dream.id, value: 100 });
  await maya.post(`/dreamers/${id}/actions`, { title: 'Order the team photo', dreamId: dream.id, sessionId: sid });
  const sessionValue = (await marcus.get(`/dreamers/me/progress?dreamId=${dream.id}`)).body.find((p: any) => p.sessionId === sid);
  await marcus.patch(`/dreamers/me/progress/${sessionValue.id}`, { note: 'Proud of this one.' });
  const ownPrivate = (await marcus.post('/dreamers/me/journal', { body: 'Already private before.', dreamId: dream.id, isPrivate: true })).body;
  const shared = await staffPayloads(maya, director, id);
  const ownerBefore = (await marcus.get(`/dreamers/me/dreams/${dream.id}/history`)).body;
  assert.ok(allStrings(shared).some((x) => x === dream.title));
  assert.ok((shared['coach grid'] as any).dreams.some((d: any) => d.id === dream.id && !d.isFocus));
  const totals = (shared.directorOverview as any).totals;
  const rowsBefore = s.db.prepare('SELECT id, updated_at FROM dream_progress WHERE dream_id = ? ORDER BY id').all(dream.id);

  const hidden = await marcus.patch(`/dreamers/me/dreams/${dream.id}`, { isPrivate: true });
  assert.deepEqual([hidden.status, hidden.body.isPrivate, hidden.body.isFocus, hidden.body.status], [200, true, false, 'achieved']);
  assert.equal(hidden.body.updatedAt, dream.updatedAt, 'a privacy change is not an edit of the dream');
  assert.equal(hidden.body.achievedAt, dream.achievedAt);
  const gone = await staffPayloads(maya, director, id);
  for (const text of [dream.title, dream.description, 'Order the team photo', 'Proud of this one.']) assert.ok(!allStrings(gone).some((x) => x.includes(text)), `“${text}” is gone for staff`);
  assert.ok(!(gone['coach dreams'] as any[]).some((d) => d.id === dream.id));
  assert.ok(!(gone['coach grid'] as any).dreams.some((d: any) => d.id === dream.id));
  assert.ok(!(dream.id in (gone['coach sessions'] as any[]).find((x) => x.id === sid).progress), 'the session value left the grid');
  assert.equal((gone.directorOverview as any).totals.dreamsAchieved, totals.dreamsAchieved - 1);
  assert.equal((gone.directorOverview as any).totals.avgDreamProgress, totals.avgDreamProgress, 'it was not a focus dream, so the average stays');
  assert.equal((await maya.get(`/dreamers/${id}/dreams/${dream.id}/history`)).status, 404);
  // The dreamer still has all of it, now private.
  const ownerHidden = (await marcus.get(`/dreamers/me/dreams/${dream.id}/history`)).body;
  assert.deepEqual(ownerHidden.entries.map((e: any) => [e.id, e.value, e.isPrivate]), ownerBefore.entries.map((e: any) => [e.id, e.value, true]));
  assert.ok(ownerHidden.actions.every((a: any) => a.isPrivate) && ownerHidden.reflections.every((j: any) => j.isPrivate));
  assert.deepEqual(s.db.prepare('SELECT id, updated_at FROM dream_progress WHERE dream_id = ? ORDER BY id').all(dream.id), rowsBefore, 'no row was touched as an edit');
  // Written while it is Only me: stays private when the dream is shared again.
  const during = (await marcus.post('/dreamers/me/journal', { body: 'Written while private.', dreamId: dream.id })).body;
  assert.equal(during.isPrivate, true);
  // The coach cannot record on it now.
  assert.equal((await maya.put(`/dreamers/${id}/sessions/${sid}/progress`, { dreamId: dream.id, value: 100 })).status, 400);

  // Shared again with what was shared before: staff see byte for byte what they saw.
  const back = await marcus.patch(`/dreamers/me/dreams/${dream.id}`, { isPrivate: false, restoreShared: true });
  assert.deepEqual([back.status, back.body.isPrivate, back.body.status, back.body.updatedAt], [200, false, 'achieved', dream.updatedAt]);
  assert.deepEqual(await staffPayloads(maya, director, id), shared);
  const ownerAfter = (await marcus.get(`/dreamers/me/dreams/${dream.id}/history`)).body;
  assert.deepEqual(ownerAfter.reflections.filter((j: any) => j.isPrivate).map((j: any) => j.id).sort(), [ownPrivate.id, during.id].sort(), 'what was private before, or written since, stays private');

  // Only me again, then shared WITHOUT restoring: the dream is back, empty for staff.
  await marcus.patch(`/dreamers/me/dreams/${dream.id}`, { isPrivate: true });
  const bare = await marcus.patch(`/dreamers/me/dreams/${dream.id}`, { isPrivate: false });
  assert.deepEqual([bare.body.isPrivate, bare.body.status, bare.body.progress, bare.body.progressIsPrivate], [false, 'active', 100, true], 'no shared 100% any more, so not "achieved" for anyone');
  const coachView = (await maya.get(`/dreamers/${id}/dreams/${dream.id}/history`)).body;
  assert.deepEqual([coachView.dream.progress, coachView.dream.status, coachView.dream.achievedAt, coachView.entries.length, coachView.actions.length, coachView.reflections.length], [null, 'active', null, 0, 0, 0]);
  // A row the dreamer has decided about is settled: restoring later leaves it alone.
  const settled = ownerBefore.entries[0];
  await marcus.patch(`/dreamers/me/progress/${settled.id}`, { isPrivate: true });
  // The rest can still be shared again in one step later.
  assert.equal((await marcus.patch(`/dreamers/me/dreams/${dream.id}`, { isPrivate: false, restoreShared: true })).status, 200);
  const restored = (await maya.get(`/dreamers/${id}/dreams/${dream.id}/history`)).body;
  assert.deepEqual(restored.entries.map((e: any) => e.id), (shared['coach progress'] as any[]).filter((p) => p.dreamId === dream.id && p.id !== settled.id).map((p) => p.id));
  await marcus.patch(`/dreamers/me/progress/${settled.id}`, { isPrivate: false });
  assert.deepEqual(await staffPayloads(maya, director, id), shared);
  // restoreShared only goes with sharing.
  assert.equal((await marcus.patch(`/dreamers/me/dreams/${dream.id}`, { isPrivate: true, restoreShared: true })).status, 400);
  assert.equal((await marcus.patch(`/dreamers/me/dreams/${dream.id}`, { restoreShared: true })).status, 400);
});

test('a focus dream made Only me leaves focus and the averages; sharing it again does not put it back in focus', async () => {
  const hana = await as('hana@dreamcoach.demo');
  const daniel = await as('daniel@dreamcoach.demo');
  const director = await as('director@dreamcoach.demo');
  const id = hana.dreamerId;
  await unlock(hana);
  const row = async () => (await director.get('/director/dreamers')).body.find((r: any) => r.dreamer.id === id);
  const before = (await daniel.get(`/dreamers/${id}/dreams`)).body;
  const focus = before.filter((d: any) => d.isFocus);
  const dream = focus[1];
  assert.ok(dream.progress != null);
  const avgBefore = (await row()).dreamAverage;

  // Hidden mode: the reply is null (the dream is no longer visible on that screen), and it is saved.
  await lock(hana);
  const reply = await hana.patch(`/dreamers/me/dreams/${dream.id}`, { isPrivate: true });
  assert.deepEqual([reply.status, reply.body], [200, null]);
  assert.equal((await hana.patch(`/dreamers/me/dreams/${dream.id}`, { isPrivate: false })).status, 404, 'hidden: it cannot be reached by id');
  await unlock(hana);

  const during = (await daniel.get(`/dreamers/${id}/dreams`)).body;
  assert.deepEqual(during, before.filter((d: any) => d.id !== dream.id), 'the other dreams are untouched');
  assert.deepEqual((await daniel.get(`/dreamers/${id}/grid`)).body.dreams.map((d: any) => d.id), focus.filter((d: any) => d.id !== dream.id).map((d: any) => d.id));
  const rest = focus.filter((d: any) => d.id !== dream.id && d.progress != null).map((d: any) => d.progress);
  assert.equal((await row()).dreamAverage, Math.round((rest.reduce((a: number, b: number) => a + b, 0) / rest.length) * 10) / 10, 'the average is recomputed without it');
  assert.notEqual((await row()).dreamAverage, avgBefore);
  for (const s2 of (await daniel.get(`/dreamers/${id}/sessions`)).body) assert.ok(!(dream.id in s2.progress));

  const back = (await hana.patch(`/dreamers/me/dreams/${dream.id}`, { isPrivate: false, restoreShared: true })).body;
  assert.deepEqual({ ...back, progressIsPrivate: undefined }, { ...dream, isFocus: false, progressIsPrivate: undefined }, 'everything as before, except that it is no longer in focus');
  // Out of focus but with session values: its row is still in the grid, after the focus dreams.
  assert.deepEqual((await daniel.get(`/dreamers/${id}/grid`)).body.dreams.map((d: any) => [d.id, d.isFocus]), [...focus.filter((d: any) => d.id !== dream.id).map((d: any) => [d.id, true]), [dream.id, false]]);
  assert.deepEqual((await daniel.get(`/dreamers/${id}/progress`)).body.filter((p: any) => p.dreamId === dream.id).length > 0, true);
  // The dreamer or the coach can put it back.
  assert.equal((await daniel.patch(`/dreamers/${id}/dreams/${dream.id}`, { isFocus: true })).body.isFocus, true);
  assert.equal((await row()).dreamAverage, avgBefore);
});

test('the database itself refuses a shared row under an Only-me dream', async () => {
  const lena = await as('lena@dreamcoach.demo');
  await unlock(lena);
  const user = (s.db.prepare('SELECT user_id AS id FROM dreamers WHERE id = ?').get(lena.dreamerId) as { id: number }).id;
  const secret = (await lena.post('/dreamers/me/dreams', { title: 'Guarded', isPrivate: true })).body.id as number;
  const open = (await lena.post('/dreamers/me/dreams', { title: 'Open' })).body.id as number;
  const now = new Date().toISOString();
  const progress = (id: number, dreamId: number, priv: number) =>
    s.db.prepare(`INSERT INTO dream_progress (id, dreamer_id, dream_id, value, occurred_at, source, recorded_by, is_private, created_at, updated_at) VALUES (?, ?, ?, 10, ?, 'self', ?, ?, ?, ?)`).run(id, lena.dreamerId, dreamId, now, user, priv, now, now);
  const guard = /shared row under a private dream/;
  assert.throws(() => progress(9001, secret, 0), guard);
  assert.throws(() => s.db.prepare(`INSERT INTO actions (id, dreamer_id, title, dream_id, is_private, created_by, created_at, updated_at) VALUES (9002, ?, 'x', ?, 0, ?, ?, ?)`).run(lena.dreamerId, secret, user, now, now), guard);
  assert.throws(() => s.db.prepare(`INSERT INTO journal_entries (id, dreamer_id, body, occurred_at, is_private, source, dream_id, author_id, created_at, updated_at) VALUES (9003, ?, 'x', ?, 0, 'self', ?, ?, ?, ?)`).run(lena.dreamerId, now, secret, user, now, now), guard);
  progress(9004, secret, 1);
  assert.throws(() => s.db.prepare('UPDATE dream_progress SET is_private = 0 WHERE id = 9004').run(), guard);
  progress(9005, open, 0);
  assert.throws(() => s.db.prepare('UPDATE dream_progress SET dream_id = ? WHERE id = 9005').run(secret), guard);
  assert.throws(() => s.db.prepare('UPDATE dreams SET is_private = 1 WHERE id = ?').run(open), guard, 'a dream cannot go Only me while it holds a shared row');
  assert.throws(() => s.db.prepare('UPDATE dreams SET is_focus = 1 WHERE id = ?').run(secret), /CHECK constraint/, 'an Only-me dream cannot be a focus dream');
  // The API path does it in the right order and succeeds.
  assert.equal((await lena.patch(`/dreamers/me/dreams/${open}`, { isPrivate: true })).body.isPrivate, true);
});
