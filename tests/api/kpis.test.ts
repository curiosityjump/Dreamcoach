import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client, loginAsAdmin, uniqueMarker, type TestServer } from './helpers.ts';
import { ensureAdmin } from '../../server/admin.ts';
import { resetAndSeed } from '../../server/seed.ts';
import { openDatabase } from '../../server/db.ts';
import { entryDate, kpiProgress, kpiStatus, periodStart, periodStartAt } from '../../server/kpis.ts';

let s: TestServer;
before(async () => { s = await startServer(); });
after(async () => { await s.close(); });
const as = async (email: string) => { const c = new Client(s.base); await c.login(`${email}@dreamcoach.demo`); return c; };
/** Data exports live in the Admin view; the sample Director holds both views. */
const jordanAdmin = () => loginAsAdmin(s.base, 'director@dreamcoach.demo');
const csv = async (c: Client, path: string) => { const r = await fetch(`${s.base}/api${path}`, { headers: { cookie: c.cookie } }); return { status: r.status, text: await r.text() }; };
const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toISOString();

test('kpis: sample data for each coach and the Director, and the Director’s team view', async () => {
  const maya = await as('maya');
  const board = (await maya.get('/kpis')).body;
  assert.deepEqual([board.person.name, board.isMe, board.canAdd, board.roles], ['Maya Thompson', true, true, ['coach']]);
  assert.deepEqual(board.kpis.map((k: any) => k.name), ['Sessions held per week', 'Dreamers checked in this month', 'Days to first session', 'Session notes completed within 24h']);
  const sessions = board.kpis[0];
  assert.deepEqual([sessions.unit, sessions.direction, sessions.target, sessions.cadence, sessions.role, sessions.setBy], ['sessions', 'up', 6, 'weekly', 'coach', null]);
  assert.equal(sessions.entries.length, 12);
  const span = Date.parse(sessions.entries.at(-1).occurredAt) - Date.parse(sessions.entries[0].occurredAt);
  assert.ok(span > 70 * 86400000 && span < 85 * 86400000, 'about twelve weeks of entries');
  assert.deepEqual([sessions.latest.value, sessions.previousValue, sessions.change, sessions.trend, sessions.status, sessions.progress, sessions.canEdit, sessions.canLog], [7, 6, 1, 'better', 'on_target', 100, true, true]);
  // Lower is better: 8 days against a target of 7 is off target, though it is improving.
  const first = board.kpis[2];
  assert.deepEqual([first.direction, first.latest.value, first.status, first.trend, first.change, first.progress], ['down', 8, 'off_target', 'better', -1, 88]);
  assert.equal(sessions.entries.filter((e: any) => e.source === 'review').length, 1, 'one value came from the review');

  const jordan = await as('director');
  const own = (await jordan.get('/kpis')).body.kpis;
  assert.ok(own.length >= 3 && own.every((k: any) => k.role === 'director'));
  assert.ok(own.some((k: any) => k.name === 'New orgs onboarded' && k.cadence === 'quarterly'));
  const priya = (await (await as('priya')).get('/kpis')).body.kpis;
  assert.equal(priya.find((k: any) => k.name === 'Sessions shadowed with new coaches').setBy.name, 'Jordan Ellis');
  assert.equal(priya.find((k: any) => k.name === 'Group sessions facilitated').status, 'no_target');

  const team = (await jordan.get('/kpis/team')).body;
  assert.deepEqual(team.map((m: any) => m.person.name), ['Daniel Okafor', 'Jordan Ellis', 'Maya Thompson', 'Priya Raman']);
  const row = (n: string) => team.find((m: any) => m.person.name.startsWith(n));
  assert.deepEqual([row('Maya').kpis, row('Maya').onTarget, row('Maya').offTarget, row('Maya').noTarget, row('Maya').noData], [4, 3, 1, 0, 0]);
  assert.deepEqual([row('Daniel').onTarget, row('Daniel').offTarget], [1, 3]);
  assert.ok(row('Daniel').due >= 1, 'Daniel has not logged his sessions for over a week');
  assert.equal(row('Priya').noTarget, 1);
  assert.deepEqual([row('Jordan').isMe, row('Jordan').canReview, row('Maya').canReview, row('Maya').liveReviewId], [true, false, true, null]);
  const last = Date.now() - Date.parse(row('Maya').lastReviewAt);
  assert.ok(last > 20 * 86400000 && last < 22 * 86400000, 'Maya was reviewed about three weeks ago');
  assert.equal(row('Daniel').lastReviewAt, null);
  assert.equal((await maya.get('/kpis/team')).status, 403);

  // Seeding again leaves exactly one copy.
  const db = openDatabase(':memory:');
  try {
    resetAndSeed(db); resetAndSeed(db);
    const n = (t: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n;
    assert.deepEqual([n('kpis'), n('kpi_reviews'), n('kpi_review_items')], [16, 1, 4]);
    assert.equal(n('kpi_entries'), 98);
  } finally { db.close(); }
});

test('kpis: set, edit and archive your own; log, back-date, edit and delete entries; status, progress and due-ness', async () => {
  const daniel = await as('daniel');
  assert.equal((await daniel.post('/kpis', { name: '  ' })).status, 400);
  assert.equal((await daniel.post('/kpis', { name: 'x', direction: 'sideways' })).status, 400);
  assert.equal((await daniel.post('/kpis', { name: 'x', role: 'director' })).status, 400, 'a coach cannot hold a Director KPI');
  const made = await daniel.post('/kpis', { name: ' Referrals ', description: 'New dreamers referred by mine.', unit: 'people', target: 4, cadence: 'weekly' });
  assert.equal(made.status, 201);
  let k = made.body;
  assert.deepEqual([k.name, k.role, k.direction, k.target, k.cadence, k.owner.name, k.setBy, k.archivedAt], ['Referrals', 'coach', 'up', 4, 'weekly', 'Daniel Okafor', null, null]);
  assert.deepEqual([k.latest, k.change, k.trend, k.status, k.progress, k.due, k.entries.length], [null, null, null, 'no_data', null, true, 0]);
  assert.equal(k.periodStart, periodStart('weekly'));

  // Entries: a number is required; dates may be in the past but not the future.
  assert.equal((await daniel.post(`/kpis/${k.id}/entries`, {})).status, 400);
  assert.equal((await daniel.post(`/kpis/${k.id}/entries`, { value: 'three' })).status, 400);
  assert.equal((await daniel.post(`/kpis/${k.id}/entries`, { value: 3, occurredAt: daysAgo(-2) })).status, 400);
  assert.equal((await daniel.post(`/kpis/${k.id}/entries`, { value: 3, occurredAt: new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10) })).status, 400);
  assert.equal((await daniel.post(`/kpis/${k.id}/entries`, { value: 3, occurredAt: 'last week' })).status, 400);
  const back = await daniel.post(`/kpis/${k.id}/entries`, { value: 2, note: 'Slow start.', occurredAt: daysAgo(20) });
  assert.equal(back.status, 201);
  k = back.body;
  assert.deepEqual([k.latest.value, k.latest.note, k.latest.source, k.latest.by.name, k.latest.canEdit, k.status, k.progress, k.due], [2, 'Slow start.', 'self', 'Daniel Okafor', true, 'off_target', 50, true]);
  assert.equal(k.change, null, 'one entry is not a change yet');
  k = (await daniel.post(`/kpis/${k.id}/entries`, { value: 5 })).body;
  assert.deepEqual([k.latest.value, k.previousValue, k.change, k.trend, k.status, k.progress, k.due], [5, 2, 3, 'better', 'on_target', 100, false]);
  assert.ok(Date.now() - Date.parse(k.latest.occurredAt) < 60000, 'the date defaults to now');
  // A back-dated entry lands in order, so "latest" is still the newest by date.
  k = (await daniel.post(`/kpis/${k.id}/entries`, { value: 9, occurredAt: new Date(Date.now() - 10 * 86400000).toISOString().slice(0, 10) })).body;
  assert.deepEqual([k.entries.map((e: any) => e.value), k.latest.value, k.previousValue, k.change, k.trend], [[2, 9, 5], 5, 9, -4, 'worse']);
  // Edit and delete.
  const mid = k.entries[1];
  assert.equal((await daniel.patch(`/kpis/entries/${mid.id}`, { occurredAt: daysAgo(-3) })).status, 400);
  k = (await daniel.patch(`/kpis/entries/${mid.id}`, { value: 4.5, note: 'Recounted.' })).body;
  assert.deepEqual([k.entries[1].value, k.entries[1].note, k.entries[1].occurredAt, k.change], [4.5, 'Recounted.', mid.occurredAt, 0.5]);
  k = (await daniel.del(`/kpis/entries/${k.latest.id}`)).body;
  assert.deepEqual([k.entries.length, k.latest.value, k.due], [2, 4.5, true], 'with this week’s entry gone, one is due again');
  assert.equal((await daniel.del('/kpis/entries/99999999')).status, 404);

  // Lower is better.
  let down = (await daniel.post('/kpis', { name: 'Reschedules', unit: '', direction: 'down', target: 2, cadence: 'monthly' })).body;
  down = (await daniel.post(`/kpis/${down.id}/entries`, { value: 4, occurredAt: daysAgo(40) })).body;
  assert.deepEqual([down.status, down.progress], ['off_target', 50]);
  down = (await daniel.post(`/kpis/${down.id}/entries`, { value: 2 })).body;
  assert.deepEqual([down.status, down.progress, down.change, down.trend, down.due], ['on_target', 100, -2, 'better', false]);
  down = (await daniel.post(`/kpis/${down.id}/entries`, { value: 3 })).body;
  assert.deepEqual([down.status, down.trend], ['off_target', 'worse']);
  // Without a target there is nothing to be on or off.
  down = (await daniel.patch(`/kpis/${down.id}`, { target: null, name: 'Reschedules per month', unit: 'sessions' })).body;
  assert.deepEqual([down.name, down.unit, down.target, down.status, down.progress, down.direction], ['Reschedules per month', 'sessions', null, 'no_target', null, 'down']);
  assert.equal((await daniel.patch(`/kpis/${down.id}`, { name: '' })).status, 400);
  assert.equal((await daniel.patch(`/kpis/${down.id}`, { cadence: 'daily' })).status, 400);
  assert.equal((await daniel.get(`/kpis/${down.id}`)).body.name, 'Reschedules per month');

  // Archive: nothing is due, nothing can be logged, and it sorts last; restoring brings it back.
  const archived = (await daniel.patch(`/kpis/${k.id}`, { archived: true })).body;
  assert.ok(archived.archivedAt);
  assert.deepEqual([archived.due, archived.canLog], [false, false]);
  assert.equal((await daniel.post(`/kpis/${k.id}/entries`, { value: 1 })).status, 400);
  assert.equal((await daniel.get('/kpis')).body.kpis.at(-1).id, k.id);
  assert.equal((await daniel.patch(`/kpis/${k.id}`, { archived: false })).body.archivedAt, null);

  // The pure rules, both directions and every cadence.
  assert.deepEqual([kpiStatus('up', 10, 10), kpiStatus('up', 10, 9.9), kpiStatus('down', 10, 10), kpiStatus('down', 10, 10.1), kpiStatus('up', null, 5), kpiStatus('down', 3, null)], ['on_target', 'off_target', 'on_target', 'off_target', 'no_target', 'no_data']);
  assert.deepEqual([kpiProgress('up', 80, 60), kpiProgress('up', 80, 90), kpiProgress('down', 5, 10), kpiProgress('down', 5, 4), kpiProgress('down', 0, 3), kpiProgress('up', 0, -1), kpiProgress('up', 5, null)], [75, 100, 50, 100, 0, 0, null]);
  const wed = new Date('2026-08-19T10:00:00Z');
  assert.deepEqual([periodStart('weekly', wed), periodStart('monthly', wed), periodStart('quarterly', wed), periodStart('weekly', new Date('2026-08-16T23:00:00Z')), periodStart('weekly', new Date('2026-08-17T00:00:00Z'))], ['2026-08-17', '2026-08-01', '2026-07-01', '2026-08-10', '2026-08-17']);
});

test('kpis: coaches see only their own, dreamers nothing, realms never mix; a Director sees all and can set one for a coach', async () => {
  const maya = await as('maya'); const daniel = await as('daniel'); const jordan = await as('director');
  const team = (await jordan.get('/kpis/team')).body;
  const uid = (n: string) => team.find((m: any) => m.person.name.startsWith(n)).person.id;
  const mayaKpi = (await maya.get('/kpis')).body.kpis[0];
  const reviewId = (await maya.get('/kpis/reviews')).body[0].id;

  // Another coach: everything of Maya's is simply not there.
  for (const r of [
    await daniel.get(`/kpis?userId=${uid('Maya')}`), await daniel.get(`/kpis/${mayaKpi.id}`), await daniel.patch(`/kpis/${mayaKpi.id}`, { name: 'Mine now' }),
    await daniel.post(`/kpis/${mayaKpi.id}/entries`, { value: 1 }), await daniel.patch(`/kpis/entries/${mayaKpi.latest.id}`, { value: 1 }), await daniel.del(`/kpis/entries/${mayaKpi.latest.id}`),
    await daniel.post('/kpis', { name: 'For Maya', userId: uid('Maya') }), await daniel.get(`/kpis/reviews?userId=${uid('Maya')}`), await daniel.get(`/kpis/reviews/${reviewId}`),
    await daniel.patch(`/kpis/reviews/${reviewId}`, { commitments: [{ id: 'c2', done: true }] }), await daniel.post(`/kpis/reviews/${reviewId}/entries`, { kpiId: mayaKpi.id, value: 1 }),
  ]) assert.equal(r.status, 404);
  assert.equal((await daniel.get(`/kpis?userId=${uid('Daniel')}`)).body.isMe, true, 'asking for yourself by id is fine');
  assert.deepEqual((await daniel.get('/kpis/reviews')).body, []);
  assert.equal((await daniel.post('/kpis/reviews', { subjectUserId: uid('Maya') })).status, 403);
  assert.equal((await maya.get(`/kpis/${mayaKpi.id}`)).body.name, 'Sessions held per week', 'nothing changed');

  // Dreamers have no access at all, and signed-out visitors are asked to sign in.
  const alicia = await as('alicia');
  for (const r of [await alicia.get('/kpis'), await alicia.get('/kpis/team'), await alicia.get(`/kpis/${mayaKpi.id}`), await alicia.post('/kpis', { name: 'x' }), await alicia.get('/kpis/reviews'), await alicia.get(`/kpis/reviews/${reviewId}`)]) assert.equal(r.status, 403);
  assert.equal((await new Client(s.base).get('/kpis')).status, 401);

  // A Director sees everyone, including the people's own names on the board.
  const seen = (await jordan.get(`/kpis?userId=${uid('Maya')}`)).body;
  assert.deepEqual([seen.person.name, seen.isMe, seen.canAdd, seen.kpis.length], ['Maya Thompson', false, true, 4]);
  assert.deepEqual([seen.kpis[0].canEdit, seen.kpis[0].canLog, seen.kpis[0].latest.canEdit], [true, false, false]);
  assert.equal((await jordan.get(`/kpis?userId=${(await alicia.get('/auth/me')).body.user?.id ?? 0}`)).status, 404, 'a dreamer has no KPIs to look at');
  // ...and sets one for a coach, recorded as set by them.
  const set = await jordan.post('/kpis', { userId: uid('Daniel'), name: 'Rebooked cancellations', unit: '%', target: 90 });
  assert.equal(set.status, 201);
  assert.deepEqual([set.body.owner.name, set.body.role, set.body.setBy.name, set.body.canLog], ['Daniel Okafor', 'coach', 'Jordan Ellis', false]);
  assert.equal((await jordan.post('/kpis', { userId: uid('Daniel'), name: 'x', role: 'director' })).status, 400);
  const mine = (await daniel.get(`/kpis/${set.body.id}`)).body;
  assert.deepEqual([mine.setBy.name, mine.canEdit, mine.canLog], ['Jordan Ellis', true, true]);
  // The Director edits and archives it, but the values are the owner's to log.
  assert.equal((await jordan.patch(`/kpis/${set.body.id}`, { target: 95 })).body.target, 95);
  assert.equal((await jordan.post(`/kpis/${set.body.id}/entries`, { value: 80 })).status, 403);
  const logged = (await daniel.post(`/kpis/${set.body.id}/entries`, { value: 80 })).body;
  assert.equal((await jordan.patch(`/kpis/entries/${logged.latest.id}`, { value: 99 })).status, 403);
  assert.equal((await jordan.del(`/kpis/entries/${logged.latest.id}`)).status, 403);
  assert.ok((await jordan.patch(`/kpis/${set.body.id}`, { archived: true })).body.archivedAt);
  assert.ok((await daniel.get('/kpis')).body.kpis.some((x: any) => x.id === set.body.id && x.archivedAt));
  assert.equal((await jordan.get('/kpis')).body.kpis[0].role, 'director', 'a Director’s own KPIs default to the Director role');

  // The real realm: its Director sees none of the sample data, and the sample team none of theirs.
  process.env.DC_ADMIN_EMAIL = 'kpi-owner@example.org'; process.env.DC_ADMIN_PASSWORD = 'a-long-password-1';
  ensureAdmin(s.db);
  const real = new Client(s.base); await real.login('kpi-owner@example.org', 'a-long-password-1');
  assert.deepEqual((await real.get('/kpis/team')).body.map((m: any) => m.person.name), ['Director']);
  assert.deepEqual((await real.get('/kpis/reviews')).body, []);
  for (const r of [
    await real.get(`/kpis?userId=${uid('Maya')}`), await real.get(`/kpis/${mayaKpi.id}`), await real.patch(`/kpis/${mayaKpi.id}`, { archived: true }), await real.post('/kpis', { userId: uid('Maya'), name: 'x' }),
    await real.patch(`/kpis/entries/${mayaKpi.latest.id}`, { value: 0 }), await real.get(`/kpis/reviews/${reviewId}`), await real.patch(`/kpis/reviews/${reviewId}`, { notes: 'x' }),
    await real.post('/kpis/reviews', { subjectUserId: uid('Maya') }), await real.get(`/kpis/reviews?userId=${uid('Maya')}`),
  ]) assert.equal(r.status, 404);
  const theirs = (await real.post('/kpis', { name: 'Orgs visited', cadence: 'quarterly' })).body;
  assert.equal(theirs.role, 'director');
  assert.equal((await jordan.get(`/kpis/${theirs.id}`)).status, 404);
  assert.equal((await jordan.get(`/kpis?userId=${theirs.owner.id}`)).status, 404);
  assert.equal((await jordan.post('/kpis/reviews', { subjectUserId: theirs.owner.id })).status, 404);
  assert.ok(!(await csv(await loginAsAdmin(s.base, 'kpi-owner@example.org', 'a-long-password-1'), '/admin/data/exports/kpis.csv')).text.includes('dreamcoach.demo'));
  assert.ok(!(await csv(await jordanAdmin(), '/admin/data/exports/kpis.csv')).text.includes('Orgs visited'));
});

test('Dream Team KPI review: start, record values and comments, commitments, private notes, complete, reopen', async () => {
  const jordan = await as('director'); const priya = await as('priya'); const maya = await as('maya');
  const team = (await jordan.get('/kpis/team')).body;
  const uid = (n: string) => team.find((m: any) => m.person.name.startsWith(n)).person.id;
  const secret = uniqueMarker();

  // The seeded review of Maya: she reads it, private notes excepted.
  const history = (await maya.get('/kpis/reviews')).body;
  assert.deepEqual(history.map((r: any) => [r.subject.name, r.director.name, r.status, r.commitments, r.commitmentsDone, r.canManage]), [['Maya Thompson', 'Jordan Ellis', 'completed', 3, 1, false]]);
  const seeded = await maya.get(`/kpis/reviews/${history[0].id}`);
  assert.deepEqual([seeded.body.items.length, seeded.body.commitments.length, seeded.body.items.filter((i: any) => i.entry).length], [4, 3, 2]);
  assert.ok(seeded.body.notes.includes('first session') && seeded.body.items.every((i: any) => i.comment));
  assert.ok(!('privateNotes' in seeded.body) && !JSON.stringify(seeded.body).includes('ready to mentor'));
  assert.ok((await jordan.get(`/kpis/reviews/${history[0].id}`)).body.privateNotes.includes('ready to mentor'));

  // Starting: Directors only, never with yourself, one live review per person.
  assert.equal((await priya.post('/kpis/reviews', { subjectUserId: uid('Priya') })).status, 403);
  assert.equal((await jordan.post('/kpis/reviews', { subjectUserId: uid('Jordan') })).status, 400);
  assert.equal((await jordan.post('/kpis/reviews', { subjectUserId: 99999999 })).status, 404);
  assert.equal((await jordan.post('/kpis/reviews', {})).status, 400);
  const started = await jordan.post('/kpis/reviews', { subjectUserId: uid('Priya') });
  assert.equal(started.status, 201);
  const rid = started.body.id;
  assert.deepEqual([started.body.status, started.body.subject.name, started.body.director.name, started.body.canManage, started.body.completedAt, started.body.privateNotes, started.body.notes], ['live', 'Priya Raman', 'Jordan Ellis', true, null, '', '']);
  assert.deepEqual(started.body.items.map((i: any) => [i.kpi.name, i.comment, i.entry]), (await priya.get('/kpis')).body.kpis.map((k: any) => [k.name, '', null]), 'every active KPI is on the table');
  assert.equal((await jordan.post('/kpis/reviews', { subjectUserId: uid('Priya') })).body.id, rid, 'starting again returns the live one');
  assert.equal((await jordan.get('/kpis/team')).body.find((m: any) => m.person.name.startsWith('Priya')).liveReviewId, rid);

  // Recording a value makes an entry on the KPI, marked as coming from the review.
  const [a, b] = started.body.items.map((i: any) => i.kpi);
  assert.equal((await jordan.post(`/kpis/reviews/${rid}/entries`, { kpiId: a.id })).status, 400);
  assert.equal((await jordan.post(`/kpis/reviews/${rid}/entries`, { kpiId: (await maya.get('/kpis')).body.kpis[0].id, value: 1 })).status, 400, 'only this person’s KPIs');
  let rv = (await jordan.post(`/kpis/reviews/${rid}/entries`, { kpiId: a.id, value: 8, note: 'Counted together.' })).body;
  assert.deepEqual([rv.items[0].entry.value, rv.items[0].entry.source, rv.items[0].entry.reviewId, rv.items[0].entry.by.name, rv.items[0].kpi.latest.value], [8, 'review', rid, 'Jordan Ellis', 8]);
  rv = (await jordan.post(`/kpis/reviews/${rid}/entries`, { kpiId: a.id, value: 7 })).body;
  assert.deepEqual([rv.items[0].entry.value, rv.items[0].entry.note, rv.items[0].kpi.entries.filter((e: any) => e.reviewId === rid).length], [7, 'Counted together.', 1], 'recording again corrects the value');
  const onKpi = (await priya.get(`/kpis/${a.id}`)).body;
  assert.deepEqual([onKpi.latest.value, onKpi.latest.source, onKpi.latest.canEdit, onKpi.due], [7, 'review', false, false]);
  assert.equal((await priya.patch(`/kpis/entries/${onKpi.latest.id}`, { value: 99 })).status, 403, 'the person reviewed cannot rewrite what the Director recorded');
  assert.equal((await priya.del(`/kpis/entries/${onKpi.latest.id}`)).status, 403);

  // Notes, private notes, comments per KPI and commitments.
  assert.equal((await jordan.patch(`/kpis/reviews/${rid}`, { items: [{ kpiId: 99999999, comment: 'x' }] })).status, 400);
  rv = (await jordan.patch(`/kpis/reviews/${rid}`, {
    notes: 'Good month.', privateNotes: secret, items: [{ kpiId: b.id, comment: 'Close to target.' }],
    commitments: [{ text: 'Invite Lena to the circle' }, { text: '   ' }, { text: 'Book the shadow session', done: true }],
  })).body;
  assert.deepEqual([rv.notes, rv.privateNotes, rv.items[1].comment, rv.items[0].comment], ['Good month.', secret, 'Close to target.', '']);
  assert.deepEqual(rv.commitments.map((c: any) => [c.text, c.done]), [['Invite Lena to the circle', false], ['Book the shadow session', true]]);
  const [c1, c2] = rv.commitments;
  assert.ok(c1.id && c2.id && c1.id !== c2.id);
  // Editing the list keeps ids; a partial patch leaves the rest alone.
  rv = (await jordan.patch(`/kpis/reviews/${rid}`, { commitments: [{ id: c1.id, text: 'Invite Lena and Hana', done: false }, c2, { text: 'Third thing' }] })).body;
  assert.deepEqual([rv.commitments.map((c: any) => c.id).slice(0, 2), rv.commitments[0].text, rv.commitments.length, rv.notes, rv.privateNotes], [[c1.id, c2.id], 'Invite Lena and Hana', 3, 'Good month.', secret]);

  // The person being reviewed: reads it live, never gets the private notes, and can only tick commitments.
  const raw = await fetch(`${s.base}/api/kpis/reviews/${rid}`, { headers: { cookie: priya.cookie } });
  const rawText = await raw.text();
  assert.equal(raw.status, 200);
  assert.ok(!rawText.includes(secret) && !rawText.includes('privateNotes') && !rawText.toLowerCase().includes('private'), 'private notes never reach the subject');
  assert.ok(rawText.includes('Good month.') && rawText.includes('Close to target.'));
  const hers = JSON.parse(rawText);
  assert.deepEqual([hers.canManage, hers.status, hers.items.length, hers.items[0].entry.value], [false, 'live', started.body.items.length, 7]);
  const listRaw = JSON.stringify((await priya.get('/kpis/reviews')).body);
  assert.ok(listRaw.includes(`"id":${rid}`) && !listRaw.includes(secret));
  for (const body of [{ notes: 'Mine' }, { privateNotes: 'Mine' }, { status: 'completed' }, { items: [{ kpiId: a.id, comment: 'Mine' }] }, { commitments: [], notes: 'x' }]) assert.equal((await priya.patch(`/kpis/reviews/${rid}`, body)).status, 403);
  assert.equal((await priya.post(`/kpis/reviews/${rid}/entries`, { kpiId: a.id, value: 100 })).status, 403);
  assert.equal((await priya.del(`/kpis/reviews/${rid}`)).status, 403);
  const ticked = await priya.patch(`/kpis/reviews/${rid}`, { commitments: [{ id: c1.id, done: true, text: 'Rewritten by Priya' }, { text: 'Added by Priya', done: true }, { id: 'nope', done: true }] });
  assert.equal(ticked.status, 200);
  assert.deepEqual(ticked.body.commitments.map((c: any) => [c.text, c.done]), [['Invite Lena and Hana', true], ['Book the shadow session', true], ['Third thing', false]], 'only the done flag moves; nothing is added, removed or reworded');
  assert.ok(!JSON.stringify(ticked.body).includes(secret) && !('privateNotes' in ticked.body));
  assert.equal((await priya.patch(`/kpis/reviews/${rid}`, { commitments: [{ id: c1.id, done: false }] })).body.commitments[0].done, false);
  assert.equal((await jordan.get(`/kpis/reviews/${rid}`)).body.privateNotes, secret, 'still there for the Director');

  // Complete, then reopen.
  let done = (await jordan.patch(`/kpis/reviews/${rid}`, { status: 'completed' })).body;
  assert.equal(done.status, 'completed');
  assert.ok(Date.now() - Date.parse(done.completedAt) < 60000);
  assert.equal(done.items.length, started.body.items.length, 'the KPIs covered stay on the record');
  assert.equal((await jordan.post(`/kpis/reviews/${rid}/entries`, { kpiId: b.id, value: 1 })).status, 400, 'no new values once completed');
  let row = (await jordan.get('/kpis/team')).body.find((m: any) => m.person.name.startsWith('Priya'));
  assert.deepEqual([row.liveReviewId, row.lastReviewId, row.lastReviewAt], [null, rid, done.completedAt]);
  // A KPI added afterwards is not part of the completed review, and commitments can still be ticked.
  const later = (await priya.post('/kpis', { name: 'Added after the review' })).body;
  assert.ok(!(await priya.get(`/kpis/reviews/${rid}`)).body.items.some((i: any) => i.kpi.id === later.id));
  assert.equal((await priya.patch(`/kpis/reviews/${rid}`, { commitments: [{ id: c1.id, done: true }] })).body.commitments[0].done, true);
  const reopened = (await jordan.patch(`/kpis/reviews/${rid}`, { status: 'live' })).body;
  assert.deepEqual([reopened.status, reopened.completedAt], ['live', null]);
  assert.ok(reopened.items.some((i: any) => i.kpi.id === later.id));
  assert.equal((await jordan.post(`/kpis/reviews/${rid}/entries`, { kpiId: b.id, value: 82 })).status, 200);
  done = (await jordan.patch(`/kpis/reviews/${rid}`, { status: 'completed' })).body;
  // With a newer review live, the older one cannot be reopened beside it.
  const second = (await jordan.post('/kpis/reviews', { subjectUserId: uid('Priya') })).body;
  assert.notEqual(second.id, rid);
  assert.equal((await jordan.patch(`/kpis/reviews/${rid}`, { status: 'live' })).status, 400);
  assert.deepEqual((await jordan.get(`/kpis/reviews?userId=${uid('Priya')}`)).body.map((r: any) => [r.id, r.status]), [[second.id, 'live'], [rid, 'completed']]);
  assert.ok((await jordan.get('/kpis/reviews?all=1')).body.length >= 3, 'a Director can list the whole team’s history');
  // A review started by mistake can be removed, with the values recorded in it.
  await jordan.post(`/kpis/reviews/${second.id}/entries`, { kpiId: later.id, value: 5 });
  assert.equal((await jordan.del(`/kpis/reviews/${second.id}`)).status, 200);
  assert.equal((await jordan.get(`/kpis/reviews/${second.id}`)).status, 404);
  assert.equal((await priya.get(`/kpis/${later.id}`)).body.entries.length, 0);

  // A Director who is the one being reviewed is a subject like anyone else: read-only, no private notes.
  s.db.prepare(`INSERT INTO users (email, password_hash, name, role, created_at, views, is_demo) SELECT 'second-director@dreamcoach.demo', password_hash, 'Sam Second', 'director', created_at, '["director"]', 1 FROM users WHERE email = 'director@dreamcoach.demo'`).run();
  const other = await as('second-director');
  const ofJordan = (await other.post('/kpis/reviews', { subjectUserId: uid('Jordan') })).body;
  assert.deepEqual([ofJordan.subject.name, ofJordan.items.length > 0], ['Jordan Ellis', true]);
  await other.patch(`/kpis/reviews/${ofJordan.id}`, { privateNotes: secret, commitments: [{ text: 'Visit Cedar Court' }] });
  const jordanSees = await jordan.get(`/kpis/reviews/${ofJordan.id}`);
  assert.deepEqual([jordanSees.status, jordanSees.body.canManage, 'privateNotes' in jordanSees.body], [200, false, false]);
  assert.ok(!JSON.stringify(jordanSees.body).includes(secret));
  assert.equal((await jordan.patch(`/kpis/reviews/${ofJordan.id}`, { status: 'completed' })).status, 403);
  assert.equal((await jordan.post(`/kpis/reviews/${ofJordan.id}/entries`, { kpiId: ofJordan.items[0].kpi.id, value: 1 })).status, 403);
  assert.equal((await jordan.patch(`/kpis/reviews/${ofJordan.id}`, { commitments: [{ id: jordanSees.body.commitments[0].id, done: true }] })).body.commitments[0].done, true);
  // Any other Director of the realm can pick the review up, and sees other Directors' KPIs.
  assert.equal((await other.get(`/kpis/reviews/${rid}`)).body.privateNotes, secret);
  assert.equal((await other.get(`/kpis?userId=${uid('Jordan')}`)).body.kpis[0].role, 'director');
});

test('kpis: CSV exports for Directors, never with review notes', async () => {
  const jordan = await as('director');
  const sets = (await (await jordanAdmin()).get('/admin/data/exports')).body;
  const kpis = sets.find((x: any) => x.key === 'kpis'); const entries = sets.find((x: any) => x.key === 'kpi_entries');
  assert.ok(kpis.rows >= 16 && entries.rows >= 90);
  assert.deepEqual([kpis.filters, entries.filters], [['dates', 'dummy'], ['dates', 'dummy']]);
  const k = (await csv(await jordanAdmin(), '/admin/data/exports/kpis.csv')).text.replace('﻿', '').split('\r\n');
  assert.equal(k[0], 'Person,Email,Role,KPI,Description,Unit,Better when,Target,Cadence,Latest value,Latest entry,Status,Entries,Set by,Created,Archived');
  assert.ok(k.some((l) => l.startsWith('Maya Thompson,maya@dreamcoach.demo,coach,Days to first session,') && l.includes(',days,Lower,7,monthly,8,') && l.includes(',Off target,4,Maya Thompson,')));
  assert.ok(k.some((l) => l.startsWith('Priya Raman,') && l.includes('Sessions shadowed with new coaches') && l.includes(',Jordan Ellis,')));
  const picked = (await csv(await jordanAdmin(), '/admin/data/exports/kpis.csv?columns=name,status')).text.replace('﻿', '').split('\r\n');
  assert.equal(picked[0], 'KPI,Status');
  const e = (await csv(await jordanAdmin(), '/admin/data/exports/kpi_entries.csv')).text.replace('﻿', '').split('\r\n');
  assert.equal(e[0], 'Person,Email,Role,KPI,Unit,When,Value,Note,Recorded,Logged by');
  assert.equal(e.length - 1, (s.db.prepare('SELECT COUNT(*) AS n FROM kpi_entries e JOIN kpis k ON k.id = e.kpi_id JOIN users u ON u.id = k.user_id WHERE u.is_demo = 1').get() as { n: number }).n);
  assert.ok(e.some((l) => l.startsWith('Maya Thompson,') && l.endsWith(',In a review,Jordan Ellis')));
  assert.ok(e.some((l) => l.includes('Out sick for two days.') && l.endsWith(',By the person,Daniel Okafor')));
  const recent = (await (await jordanAdmin()).get(`/admin/data/exports/kpi_entries/preview?from=${encodeURIComponent(new Date(Date.now() - 10 * 86400000).toISOString())}`)).body;
  assert.ok(recent.total > 0 && recent.total < entries.rows);
  assert.ok(![...k, ...e].join('\n').includes('ready to mentor'), 'private review notes are not exported');
  assert.equal((await (await as('maya')).get('/admin/data/exports/kpis/preview')).status, 403);
});

test('Dream Team KPI review: a Director’s own list is their own; the whole team’s is asked for', async () => {
  const jordan = await as('director'); const maya = await as('maya');
  const me = (await jordan.get('/kpis')).body.person.id;
  const mine = (await jordan.get('/kpis/reviews')).body;
  assert.ok(mine.every((r: any) => r.subject.id === me), 'with no userId a Director gets reviews of themselves, like everyone else');
  assert.deepEqual(mine, (await jordan.get(`/kpis/reviews?userId=${me}`)).body);
  const all = (await jordan.get('/kpis/reviews?all=1')).body;
  assert.ok(all.some((r: any) => r.subject.name === 'Maya Thompson') && all.length > mine.length);
  assert.equal((await maya.get('/kpis/reviews?all=1')).status, 403);
});

test('Dream Team KPI review: a completed review is a record: not discarded, values fixed, shown as it stood', async () => {
  const jordan = await as('director'); const maya = await as('maya');
  const rid = (await maya.get('/kpis/reviews')).body.find((r: any) => r.status === 'completed').id;
  const before = (await jordan.get(`/kpis/reviews/${rid}`)).body;
  const item = before.items.find((i: any) => i.kpi.name === 'Sessions held per week');
  const entries = (await maya.get(`/kpis/${item.kpi.id}`)).body.entries;
  const at = entries.findIndex((e: any) => e.id === item.entry.id);
  assert.ok(at > 0 && at < entries.length - 1, 'the sample review sits in the middle of the history, with newer values after it');

  // Shown as it stood on the day: nothing from after the review, and "before" is the value that came before it.
  assert.deepEqual([item.before.value, item.before.occurredAt], [entries[at - 1].value, entries[at - 1].occurredAt]);
  assert.notEqual(item.before.value, entries.at(-1).value, 'not today’s value');
  assert.deepEqual([item.kpi.latest.id, item.kpi.entries.length, item.kpi.previousValue, item.kpi.due], [item.entry.id, at + 1, entries[at - 1].value, false]);
  for (const i of before.items) assert.ok(i.kpi.entries.every((e: any) => e.occurredAt <= before.completedAt) && !i.kpi.due, i.kpi.name);
  const unrecorded = before.items.find((i: any) => !i.entry);
  assert.ok(unrecorded.before.occurredAt <= before.startedAt);
  // A value logged afterwards moves the KPI, not the record of the review. The subject gets the same view.
  await maya.post(`/kpis/${item.kpi.id}/entries`, { value: 1 });
  const after = (await maya.get(`/kpis/reviews/${rid}`)).body.items.find((i: any) => i.kpi.id === item.kpi.id);
  assert.deepEqual([after.before, after.kpi.latest.value, after.kpi.status, after.kpi.change, after.kpi.entries.length], [item.before, item.kpi.latest.value, item.kpi.status, item.kpi.change, at + 1]);
  assert.equal((await maya.get(`/kpis/${item.kpi.id}`)).body.latest.value, 1);

  // It cannot be discarded: the review and the values recorded in it stay.
  const del = await jordan.del(`/kpis/reviews/${rid}`);
  assert.deepEqual([del.status, del.body.code], [400, 'invalid']);
  assert.equal((await jordan.get(`/kpis/reviews/${rid}`)).body.items.filter((i: any) => i.entry).length, before.items.filter((i: any) => i.entry).length);
  assert.ok((await maya.get(`/kpis/${item.kpi.id}`)).body.entries.some((e: any) => e.id === item.entry.id));

  // A value recorded in it cannot be rewritten or deleted without reopening, and says so.
  assert.equal(item.entry.canEdit, false);
  assert.equal((await jordan.patch(`/kpis/entries/${item.entry.id}`, { value: 99 })).status, 400);
  assert.equal((await jordan.del(`/kpis/entries/${item.entry.id}`)).status, 400);
  assert.equal((await maya.patch(`/kpis/entries/${item.entry.id}`, { value: 99 })).status, 403);
  assert.equal((await maya.get(`/kpis/${item.kpi.id}`)).body.entries.find((e: any) => e.id === item.entry.id).value, item.entry.value);

  // Comments on what it covered can be tidied; a KPI that was not part of it cannot be added to the record.
  const added = (await maya.post('/kpis', { name: 'Set after the review' })).body;
  assert.equal((await jordan.patch(`/kpis/reviews/${rid}`, { items: [{ kpiId: added.id, comment: '' }] })).status, 400);
  const tidy = await jordan.patch(`/kpis/reviews/${rid}`, { items: [{ kpiId: item.kpi.id, comment: 'Steady.' }] });
  assert.deepEqual([tidy.status, tidy.body.items.length, tidy.body.items.find((i: any) => i.kpi.id === item.kpi.id).comment], [200, before.items.length, 'Steady.']);

  // Reopened, it is live again: the value can be corrected, and only then can the review be discarded.
  const live = (await jordan.patch(`/kpis/reviews/${rid}`, { status: 'live' })).body;
  const again = live.items.find((i: any) => i.kpi.id === item.kpi.id);
  assert.deepEqual([again.entry.canEdit, again.kpi.latest.value, live.items.some((i: any) => i.kpi.id === added.id)], [true, 1, true]);
  assert.equal((await jordan.patch(`/kpis/entries/${item.entry.id}`, { value: item.entry.value })).status, 200);
  assert.equal((await jordan.patch(`/kpis/reviews/${rid}`, { status: 'completed' })).body.status, 'completed');
  await maya.patch(`/kpis/${added.id}`, { archived: true });
});

test('Dream Team KPI review: a Director’s save keeps a tick the other person just made', async () => {
  const jordan = await as('director'); const daniel = await as('daniel');
  const danielId = (await daniel.get('/kpis')).body.person.id;
  const rid = (await jordan.post('/kpis/reviews', { subjectUserId: danielId })).body.id;
  const [a, b] = (await jordan.patch(`/kpis/reviews/${rid}`, { commitments: [{ text: 'Offer two evening slots' }, { text: 'Write notes the same day', done: true }] })).body.commitments;
  assert.deepEqual([a.done, b.done], [false, true]);
  await daniel.patch(`/kpis/reviews/${rid}`, { commitments: [{ id: a.id, done: true }] });
  // The Director, who has not seen that tick yet, rewords one commitment and adds another: wording only, no done flags.
  let rv = (await jordan.patch(`/kpis/reviews/${rid}`, { commitments: [{ id: a.id, text: 'Offer two evening slots a week' }, { id: b.id, text: b.text }, { text: 'New one' }] })).body;
  assert.deepEqual(rv.commitments.map((c: any) => [c.text, c.done]), [['Offer two evening slots a week', true], ['Write notes the same day', true], ['New one', false]]);
  // A tick the Director makes is sent, and applies.
  rv = (await jordan.patch(`/kpis/reviews/${rid}`, { commitments: [{ id: a.id, text: a.text, done: false }, { id: b.id, text: b.text }] })).body;
  assert.deepEqual(rv.commitments.map((c: any) => [c.text, c.done]), [['Offer two evening slots', false], ['Write notes the same day', true]]);
  assert.equal((await jordan.del(`/kpis/reviews/${rid}`)).status, 200, 'a live review can still be discarded');
});

test('kpis: weeks, months and back-dated days are the person’s own, not UTC', async () => {
  // Monday 9am in Auckland (UTC+13) is still Sunday evening in UTC.
  const nz = new Date('2026-11-29T20:00:00Z');
  assert.deepEqual([periodStart('weekly', nz), periodStart('weekly', nz, 780), periodStartAt('weekly', nz, 780)], ['2026-11-23', '2026-11-30', '2026-11-29T11:00:00.000Z']);
  assert.ok(nz.toISOString() >= periodStartAt('weekly', nz, 780), 'so a value logged then counts for the new week');
  // Sunday 8pm in New York (UTC-5) is already Monday in UTC.
  const ny = new Date('2026-11-30T01:00:00Z');
  assert.deepEqual([periodStart('weekly', ny), periodStart('weekly', ny, -300), periodStartAt('weekly', ny, -300)], ['2026-11-30', '2026-11-23', '2026-11-23T05:00:00.000Z']);
  // The 1st of a month and of a quarter, far east of UTC.
  const first = new Date('2026-09-30T12:30:00Z');
  assert.deepEqual([periodStart('monthly', first, 780), periodStartAt('monthly', first, 780), periodStart('quarterly', first, 780), periodStart('quarterly', first), periodStartAt('monthly', first)], ['2026-10-01', '2026-09-30T11:00:00.000Z', '2026-10-01', '2026-07-01', '2026-09-01T00:00:00.000Z']);
  // A bare day is kept at midday where the person is, so it reads as that day on their screen.
  assert.deepEqual([entryDate('2026-11-20', 780), entryDate('2026-11-20', -660), entryDate('2026-11-20')], ['2026-11-19T23:00:00.000Z', '2026-11-20T23:00:00.000Z', '2026-11-20T12:00:00.000Z']);

  // Over the API the browser sends its offset with each request.
  const priya = await as('priya');
  const call = async (method: string, path: string, offset: string, body?: unknown) => {
    const r = await fetch(`${s.base}/api${path}`, { method, headers: { cookie: priya.cookie, 'content-type': 'application/json', 'x-dc-tz-offset': offset }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json() as any };
  };
  const k = (await priya.post('/kpis', { name: 'Logged from Auckland', cadence: 'weekly' })).body;
  const day = new Date(Date.now() - 40 * 86400000).toISOString().slice(0, 10);
  const logged = await call('POST', `/kpis/${k.id}/entries`, '780', { value: 3, occurredAt: day });
  assert.deepEqual([logged.status, logged.body.latest.occurredAt], [201, new Date(Date.parse(`${day}T12:00:00.000Z`) - 780 * 60000).toISOString()]);
  const local = new Date(Date.parse(logged.body.latest.occurredAt) + 780 * 60000).toISOString().slice(0, 10);
  assert.equal(local, day, 'the same day on an Auckland screen');
  const board = await call('GET', `/kpis/${k.id}`, '780');
  assert.deepEqual([board.body.due, board.body.periodStart], [true, periodStart('weekly', new Date(), 780)]);
  const now = await call('POST', `/kpis/${k.id}/entries`, '780', { value: 4 });
  assert.equal(now.body.due, false);
  // Tomorrow, by that person's calendar, is still refused; a nonsense offset is ignored.
  const tomorrow = new Date(Date.now() + 780 * 60000 + 86400000).toISOString().slice(0, 10);
  assert.equal((await call('POST', `/kpis/${k.id}/entries`, '780', { value: 5, occurredAt: tomorrow })).status, 400);
  assert.equal((await call('GET', `/kpis/${k.id}`, 'abc')).body.periodStart, periodStart('weekly'));
  assert.equal((await call('GET', `/kpis/${k.id}`, '9999')).body.periodStart, periodStart('weekly'));
  await priya.patch(`/kpis/${k.id}`, { archived: true });
});

test('kpis: a KPI for a role its owner no longer holds is kept, read-only and never due', async () => {
  s.db.prepare(`INSERT INTO users (email, password_hash, name, role, created_at, views, is_demo) SELECT 'both-roles@dreamcoach.demo', password_hash, 'Robin Bothroles', 'director', created_at, '["coach","director"]', 1 FROM users WHERE email = 'director@dreamcoach.demo'`).run();
  const robin = await as('both-roles'); const jordan = await as('director');
  const asDirector = (await robin.post('/kpis', { name: 'Orgs visited', cadence: 'weekly', target: 2 })).body;
  const asCoach = (await robin.post('/kpis', { name: 'Sessions', cadence: 'weekly', role: 'coach' })).body;
  assert.deepEqual([asDirector.role, asDirector.roleHeld, asDirector.due, asDirector.canLog, asCoach.role], ['director', true, true, true, 'coach']);
  const row = async () => (await jordan.get('/kpis/team')).body.find((m: any) => m.person.name === 'Robin Bothroles');
  assert.deepEqual([(await row()).kpis, (await row()).due], [2, 2]);

  s.db.prepare(`UPDATE users SET views = '["coach"]', role = 'coach' WHERE email = 'both-roles@dreamcoach.demo'`).run();
  const board = (await robin.get('/kpis')).body;
  assert.deepEqual(board.roles, ['coach']);
  const stale = board.kpis.find((k: any) => k.id === asDirector.id);
  assert.deepEqual([stale.roleHeld, stale.due, stale.canLog, stale.canEdit, stale.archivedAt], [false, false, false, true, null]);
  assert.deepEqual(board.kpis.filter((k: any) => k.id === asCoach.id).map((k: any) => [k.roleHeld, k.due, k.canLog]), [[true, true, true]]);
  const refused = await robin.post(`/kpis/${asDirector.id}/entries`, { value: 1 });
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /no longer hold/);
  // It is not counted for the team, and a review does not cover it.
  assert.deepEqual([(await row()).kpis, (await row()).due, (await row()).noData], [1, 1, 0]);
  const review = (await jordan.post('/kpis/reviews', { subjectUserId: board.person.id })).body;
  assert.deepEqual(review.items.map((i: any) => i.kpi.id), [asCoach.id]);
  assert.deepEqual((await jordan.patch(`/kpis/reviews/${review.id}`, { status: 'completed' })).body.items.map((i: any) => i.kpi.id), [asCoach.id]);
  // Moved to the role they hold, it is theirs to log again.
  const moved = (await robin.patch(`/kpis/${asDirector.id}`, { role: 'coach' })).body;
  assert.deepEqual([moved.roleHeld, moved.due, moved.canLog], [true, true, true]);
  assert.equal((await robin.post(`/kpis/${asDirector.id}/entries`, { value: 1 })).status, 201);
});

test('kpis: someone who has left the Dream Team is not found anywhere here, and comes back whole', async () => {
  s.db.prepare(`INSERT INTO users (email, password_hash, name, role, created_at, views, is_demo) SELECT 'leaver@dreamcoach.demo', password_hash, 'Lee Leaver', 'coach', created_at, '["coach"]', 1 FROM users WHERE email = 'director@dreamcoach.demo'`).run();
  const lee = await as('leaver'); const jordan = await as('director');
  const k = (await lee.post('/kpis', { name: 'Leaver sessions', cadence: 'weekly' })).body;
  const entry = (await lee.post(`/kpis/${k.id}/entries`, { value: 2 })).body.latest;
  const live = (await jordan.post('/kpis/reviews', { subjectUserId: k.owner.id })).body;
  const recorded = (await jordan.post(`/kpis/reviews/${live.id}/entries`, { kpiId: k.id, value: 3 })).body.items[0].entry;

  s.db.prepare(`UPDATE users SET views = '["dreamer"]', role = 'dreamer' WHERE email = 'leaver@dreamcoach.demo'`).run();
  assert.equal((await lee.get('/kpis')).status, 403);
  for (const r of [
    await jordan.get(`/kpis?userId=${k.owner.id}`), await jordan.get(`/kpis/reviews?userId=${k.owner.id}`), await jordan.get(`/kpis/${k.id}`), await jordan.patch(`/kpis/${k.id}`, { name: 'x' }),
    await jordan.get(`/kpis/reviews/${live.id}`), await jordan.patch(`/kpis/reviews/${live.id}`, { notes: 'x' }), await jordan.post(`/kpis/reviews/${live.id}/entries`, { kpiId: k.id, value: 9 }),
    await jordan.del(`/kpis/reviews/${live.id}`), await jordan.patch(`/kpis/entries/${recorded.id}`, { value: 9 }), await jordan.del(`/kpis/entries/${entry.id}`), await jordan.post('/kpis/reviews', { subjectUserId: k.owner.id }),
  ]) assert.equal(r.status, 404);
  assert.ok(!(await jordan.get('/kpis/reviews?all=1')).body.some((r: any) => r.id === live.id));
  assert.ok(!(await jordan.get('/kpis/team')).body.some((m: any) => m.person.id === k.owner.id));
  // The history is still in the Directors' exports.
  assert.ok((await csv(await jordanAdmin(), '/admin/data/exports/kpis.csv')).text.includes('Leaver sessions'));

  s.db.prepare(`UPDATE users SET views = '["coach"]', role = 'coach' WHERE email = 'leaver@dreamcoach.demo'`).run();
  assert.deepEqual((await jordan.get(`/kpis/reviews/${live.id}`)).body.items.map((i: any) => [i.kpi.name, i.entry.value]), [['Leaver sessions', 3]]);
  assert.equal((await jordan.del(`/kpis/reviews/${live.id}`)).status, 200);
});
