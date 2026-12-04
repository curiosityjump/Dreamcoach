// Dream Credits API: accrual from real rows, every endpoint's permissions, requests, drops, rejoin and late surveys.
// People and programs are made here (fresh users, fresh programs), so the seeded demo can change without breaking this.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client, type TestServer } from './helpers.ts';
import { hashPassword, type Viewer } from '../../server/auth.ts';
import * as cr from '../../server/credits.ts';
import { addMonths, monthOfInstant, zoneAt } from '../../shared/zone.ts';
import type { Role } from '../../shared/types.ts';

let s: TestServer;
let director: Client;
let directorId: number;
before(async () => {
  s = await startServer();
  director = new Client(s.base);
  directorId = (await director.login('director@dreamcoach.demo')).user.id;
});
after(async () => { await s.close(); });

const PW = 'credits-pass-2026';
let seq = 0;
/** A fresh account in the sample realm (or the real one), signed in on its own client. */
async function person(name: string, views: Role[] = ['dreamer'], isDemo = true): Promise<{ id: number; c: Client; email: string }> {
  const email = `cr${++seq}-${name.toLowerCase().replace(/\W+/g, '')}@credits.test`;
  const id = Number(s.db.prepare('INSERT INTO users (email, password_hash, name, role, created_at, views, is_demo) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(email, hashPassword(PW), name, views.includes('dreamer') ? 'dreamer' : views.includes('coach') ? 'coach' : 'director', new Date().toISOString(), JSON.stringify(views), isDemo ? 1 : 0).lastInsertRowid);
  const c = new Client(s.base);
  await c.login(email, PW);
  return { id, c, email };
}
const dreamerIdOf = (userId: number) => (s.db.prepare('SELECT id FROM dreamers WHERE user_id = ?').get(userId) as { id: number } | undefined)?.id;
const viewerOf = (userId: number, role: Role = 'dreamer', opts: Partial<Viewer> = {}): Viewer => {
  const u = s.db.prepare('SELECT id, email, name, is_demo FROM users WHERE id = ?').get(userId) as { id: number; email: string; name: string; is_demo: number };
  return { user: { id: u.id, email: u.email, name: u.name, role, initials: '' }, views: [role], isDemo: !!u.is_demo, token: '', dreamerId: dreamerIdOf(userId) ?? null, privateUnlocked: false, privateUnlockedUntil: null, ...opts };
};
/** Noon Eastern on a day. */
const on = (month: string, day = 15, hour = 12) => zoneAt(new Date(`${month}-${String(day).padStart(2, '0')}T00:00:00Z`), hour);
let programSeq = 0;
async function program(startMonth: string, months = 10): Promise<number> {
  const r = await director.post('/credits/director/programs', { name: `Test Series ${++programSeq}`, description: 'For tests', startMonth, months });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.id;
}
async function enroll(programId: number, userIds: number[], extra: Record<string, unknown> = {}) {
  const r = await director.post(`/credits/director/programs/${programId}/enrollments`, { userIds, ...extra });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
}
const enrollmentOf = (userId: number, programId: number, status = 'enrolled') =>
  s.db.prepare('SELECT * FROM program_enrollments WHERE user_id = ? AND program_id = ? AND status = ? ORDER BY id DESC').get(userId, programId, status) as { id: number; credits_on: number; credits_gaps: string } | undefined;
function oneOnOne(userId: number, at: string, status: 'completed' | 'in_progress' = 'completed') {
  s.db.prepare('INSERT INTO coaching_sessions (dreamer_id, coach_user_id, status, occurred_at, completed_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(dreamerIdOf(userId), directorId, status, at, status === 'completed' ? at : null, at, at);
}
let groupId = 0;
function groupSession(userId: number, at: string, attendee: { status: string; wasIn: number }, sessionStatus: 'ended' | 'live' = 'ended') {
  if (!groupId) groupId = Number(s.db.prepare(`INSERT INTO groups (name, kind, facilitator_user_id, is_demo, created_at) VALUES ('Credits Test Circle', 'circle', ?, 1, ?)`).run(directorId, at).lastInsertRowid);
  const sid = Number(s.db.prepare('INSERT INTO group_sessions (group_id, title, status, started_by, started_at, ended_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(groupId, `Circle ${at.slice(0, 7)}`, sessionStatus, directorId, at, sessionStatus === 'ended' ? at : null).lastInsertRowid);
  s.db.prepare('INSERT INTO group_session_attendees (session_id, user_id, status, requested_at, was_in) VALUES (?, ?, ?, ?, ?)').run(sid, userId, attendee.status, at, attendee.wasIn);
}
async function countedSurvey(title: string): Promise<number> {
  const r = await director.post('/admin/surveys', { title, questions: [{ type: 'short_text', prompt: 'How is it going?', required: true }], settings: { countsForCredits: true } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.settings.countsForCredits, true);
  return r.body.id;
}
/** Open a survey for exactly these people (the send dialog picks orgs; here the recipients are written directly). */
function openFor(surveyId: number, sentAt: string, recipients: { userId: number; firstSubmittedAt?: string | null }[], status: 'open' | 'closed' = 'open') {
  s.db.prepare('UPDATE surveys SET status = ?, sent_at = ?, closed_at = ? WHERE id = ?').run(status, sentAt, status === 'closed' ? sentAt : null, surveyId);
  for (const r of recipients) {
    s.db.prepare('INSERT INTO survey_recipients (survey_id, user_id, sent_at, submitted_at, first_submitted_at) VALUES (?, ?, ?, ?, ?)').run(surveyId, r.userId, sentAt, r.firstSubmittedAt ?? null, r.firstSubmittedAt ?? null);
  }
}
const keysDeep = (v: unknown, out: string[] = []): string[] => {
  if (Array.isArray(v)) v.forEach((x) => keysDeep(x, out));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.push(k); keysDeep(x, out); }
  return out;
};

/* ---------- accrual from real data ---------- */

test('accrual from real rows: one-on-ones, group sessions (was_in or approved), program events, a counted survey and the late month', async () => {
  const pid = await program('2026-01');
  const u = await person('Ana Accrual');
  const res = await enroll(pid, [u.id], { startedOn: '2026-01-01', creditsOn: true, creditsFromMonth: '2026-01' });
  assert.deepEqual(res.enrolled, [u.id]);
  assert.ok(dreamerIdOf(u.id), 'enrolling creates the dreamer profile');

  for (const m of ['2026-01', '2026-02', '2026-03', '2026-04']) oneOnOne(u.id, on(m, 8));
  oneOnOne(u.id, on('2026-05', 8), 'in_progress'); // not completed: does not count
  groupSession(u.id, on('2026-01', 20), { status: 'approved', wasIn: 1 });
  groupSession(u.id, on('2026-02', 20), { status: 'approved', wasIn: 0 }); // older rows: approved without was_in
  groupSession(u.id, on('2026-05', 20), { status: 'declined', wasIn: 0 }); // never let in: not attended
  groupSession(u.id, on('2026-05', 22), { status: 'approved', wasIn: 1 }, 'live'); // not ended: not counted
  for (const m of ['2026-03', '2026-04']) {
    const ev = await director.post(`/credits/director/programs/${pid}/events`, { title: `Inspiration Session ${m}`, kind: 'inspiration', startsAt: on(m, 18, 18) });
    assert.equal(ev.status, 201, JSON.stringify(ev.body));
    const att = await director.put(`/credits/director/events/${ev.body.id}/attendance`, { userIds: [u.id] });
    assert.deepEqual(att.body.attendees.map((a: { userId: number }) => a.userId), [u.id]);
  }
  const sid = await countedSurvey('Midpoint survey (accrual)');
  openFor(sid, on('2026-02', 10), [{ userId: u.id, firstSubmittedAt: on('2026-05', 10) }], 'closed');

  const l = cr.ledgerFor(s.db, u.id, on('2026-06', 15));
  const b = l.buckets.find((x) => x.programId === pid)!;
  const state = (m: string) => b.months.find((x) => x.month === m)!;
  assert.deepEqual(b.months.slice(0, 7).map((m) => m.state), ['earned', 'missed', 'missed', 'earned_late', 'missed', 'in_progress', 'upcoming']);
  assert.deepEqual(state('2026-02').reasons, { noOneOnOne: false, noEvent: false, outstandingSurveys: ['Midpoint survey (accrual)'] });
  assert.deepEqual(state('2026-05').reasons, { noOneOnOne: true, noEvent: true, outstandingSurveys: [] });
  assert.equal(state('2026-04').availableFrom, '2026-05', 'the late month is usable from the month the survey was done');
  assert.equal(l.totals.availableNow, 400);

  const sessions = cr.attendedSessions(s.db, u.id, on('2026-06', 15));
  assert.equal(sessions.filter((x) => x.kind === 'one_on_one').length, 4);
  assert.deepEqual(sessions.filter((x) => x.kind === 'group_session').map((x) => x.month).sort(), ['2026-01', '2026-02']);
  assert.deepEqual(sessions.filter((x) => x.kind === 'program_event').map((x) => x.detail), ['Inspiration Session', 'Inspiration Session']);

  // Over HTTP the dreamer sees their own ledger (today's clock), the sessions and the quick reference.
  const me = await u.c.get('/credits/me');
  assert.equal(me.status, 200, JSON.stringify(me.body));
  assert.equal(me.body.name, 'Ana Accrual');
  assert.equal(me.body.ledger.buckets[0].programId, pid);
  assert.equal(me.body.sessions.length, 8);
  assert.ok(me.body.reference.length >= 5);
  assert.ok(!JSON.stringify(me.body.reference).match(/late|retro/i), 'the quick reference never mentions late credit');
});

test('a counted survey blocks: the banner shows, and a closed survey stays answerable for people with credits on', async () => {
  const now = new Date();
  const pid = await program(addMonths(monthOfInstant(now), -2));
  const on1 = await person('Bea Blocked');
  const off1 = await person('Cal Nocredits');
  await enroll(pid, [on1.id, off1.id], { creditsOn: false });
  assert.equal((await director.post('/credits/director/turn-on', { programId: pid, userIds: [on1.id] })).status, 200);
  const sid = await countedSurvey('Intake survey (blocking)');
  openFor(sid, new Date(now.getTime() - 5 * 86400000).toISOString(), [{ userId: on1.id }, { userId: off1.id }]);

  const auth = (await on1.c.get('/auth/me')).body;
  assert.deepEqual(auth.credits.blockingSurveys, [{ id: sid, title: 'Intake survey (blocking)', keepsEarning: true }]);
  assert.equal((await off1.c.get('/auth/me')).body.credits, null, 'credits off: nothing about credits');
  const listed = (await on1.c.get('/surveys')).body.find((x: { id: number }) => x.id === sid);
  assert.equal(listed.countsForCredits, true);
  assert.equal((await off1.c.get('/surveys')).body.find((x: { id: number }) => x.id === sid).countsForCredits, undefined);

  // The Director closes it. The person with credits can still see, draft and submit it; the other can't.
  assert.equal((await director.patch(`/admin/surveys/${sid}`, { status: 'closed' })).status, 200);
  const after = (await on1.c.get('/surveys')).body.find((x: { id: number }) => x.id === sid);
  assert.equal(after.status, 'closed');
  assert.equal(after.answerableAfterClose, true);
  const pending = (await on1.c.get('/auth/me')).body.pendingSurveys;
  assert.ok(pending >= 1, 'the closed counted survey still counts as waiting');
  assert.equal((await off1.c.get('/surveys')).body.some((x: { id: number }) => x.id === sid), false);
  assert.equal((await off1.c.get(`/surveys/${sid}`)).status, 404);
  assert.equal((await off1.c.post(`/surveys/${sid}/submit`, { answers: {} })).status, 404);

  const detail = (await on1.c.get(`/surveys/${sid}`)).body;
  const qid = detail.questions[0].id;
  assert.equal((await on1.c.put(`/surveys/${sid}/draft`, { answers: { [qid]: 'Half way' } })).status, 200);
  assert.equal((await on1.c.get(`/surveys/${sid}`)).body.answers[qid], 'Half way', 'the draft was kept after close');
  const sub = await on1.c.post(`/surveys/${sid}/submit`, { answers: { [qid]: 'Going well' } });
  assert.equal(sub.status, 200, JSON.stringify(sub.body));
  const row = s.db.prepare('SELECT submitted_at, first_submitted_at FROM survey_recipients WHERE survey_id = ? AND user_id = ?').get(sid, on1.id) as { submitted_at: string; first_submitted_at: string };
  assert.ok(row.first_submitted_at);
  assert.equal(row.first_submitted_at, row.submitted_at);
  assert.deepEqual((await on1.c.get('/auth/me')).body.credits.blockingSurveys, []);
  assert.equal((await on1.c.post(`/surveys/${sid}/submit`, { answers: { [qid]: 'Again' } })).status, 400, 'closed and answered: no second submit');
  // The Director's results include the late answer.
  assert.equal((await director.get(`/admin/surveys/${sid}`)).body.responses, 1);
});

test('late survey submit after close releases the most recent survey-only month (fixed clock)', async () => {
  const pid = await program('2026-01');
  const u = await person('Dee Late');
  await enroll(pid, [u.id], { startedOn: '2026-01-01', creditsOn: true, creditsFromMonth: '2026-01' });
  for (const m of ['2026-01', '2026-02', '2026-03', '2026-04']) { oneOnOne(u.id, on(m, 6)); groupSession(u.id, on(m, 21), { status: 'approved', wasIn: 1 }); }
  const sid = await countedSurvey('Midpoint survey (late)');
  openFor(sid, on('2026-01', 5), [{ userId: u.id }], 'closed');
  const before = cr.ledgerFor(s.db, u.id, on('2026-05', 2));
  assert.deepEqual(before.buckets[0]!.months.slice(0, 4).map((m) => m.state), ['missed', 'missed', 'missed', 'missed']);
  assert.deepEqual(before.blockingSurveys.map((b) => b.surveyId), [sid]);
  // They answer it on May 3 (closed, but it counts and their credits are on).
  const v = viewerOf(u.id);
  const { submitSurvey, mySurvey } = await import('../../server/admin.ts');
  const qid = mySurvey(s.db, v, sid).questions[0]!.id;
  submitSurvey(s.db, v, sid, { [qid]: 'Done at last' });
  s.db.prepare('UPDATE survey_recipients SET first_submitted_at = ?, submitted_at = ? WHERE survey_id = ? AND user_id = ?').run(on('2026-05', 3), on('2026-05', 3), sid, u.id);
  const later = cr.ledgerFor(s.db, u.id, on('2026-05', 20));
  assert.deepEqual(later.buckets[0]!.months.slice(0, 4).map((m) => m.state), ['missed', 'missed', 'missed', 'earned_late']);
  assert.equal(later.buckets[0]!.months[3]!.availableFrom, '2026-05');
  assert.deepEqual(later.blockingSurveys, []);
});

/* ---------- permissions ---------- */

test('permissions: Director ok; coach 403/404 with no credit fields anywhere; non-enrolled 404; other realm 404', async () => {
  const pid = await program(addMonths(monthOfInstant(new Date()), -3));
  const u = await person('Eli Enrolled');
  await enroll(pid, [u.id], { creditsOn: true });
  const coachId = (s.db.prepare(`SELECT id FROM users WHERE email = 'maya@dreamcoach.demo'`).get() as { id: number }).id;
  s.db.prepare('UPDATE dreamers SET coach_user_id = ? WHERE user_id = ?').run(coachId, u.id);
  s.db.prepare(`INSERT INTO credit_adjustments (user_id, program_id, kind, amount, reason, reason_visible, created_by, created_at) VALUES (?, ?, 'add', 300, 'Welcome', 1, ?, ?)`).run(u.id, pid, directorId, new Date().toISOString());
  const req = await u.c.post('/credits/requests', { dreamText: 'A guitar', amount: 100, board: 'yes' });
  assert.equal(req.status, 201, JSON.stringify(req.body));

  // Director: everything.
  for (const path of ['/credits/director/overview', '/credits/director/candidates', `/credits/director/people/${u.id}`, '/credits/director/requests', '/credits/director/programs', `/credits/director/programs/${pid}`]) {
    assert.equal((await director.get(path)).status, 200, path);
  }
  const dAuth = (await director.get('/auth/me')).body;
  assert.ok(dAuth.pendingCreditRequests >= 1);
  assert.equal(dAuth.credits, null);

  // Coach: 403 on Director endpoints, 404 on the dreamer's, and nothing about credits in any coach payload.
  const coach = new Client(s.base);
  await coach.login('maya@dreamcoach.demo');
  for (const path of ['/credits/director/overview', `/credits/director/people/${u.id}`, '/credits/director/requests', '/credits/director/programs']) {
    assert.equal((await coach.get(path)).status, 403, path);
  }
  assert.equal((await coach.post('/credits/director/turn-on', { programId: pid, userIds: [u.id] })).status, 403);
  assert.equal((await coach.post(`/credits/director/requests/${req.body.id}/approve`, {})).status, 403);
  assert.equal((await coach.get('/credits/me')).status, 404);
  assert.equal((await coach.post('/credits/requests', { dreamText: 'x', amount: 1, board: 'yes' })).status, 404);
  assert.equal((await coach.get('/program/me')).status, 404);
  const cAuth = (await coach.get('/auth/me')).body;
  assert.equal(cAuth.credits, null);
  assert.equal(cAuth.pendingCreditRequests, 0);
  const did = dreamerIdOf(u.id)!;
  const coachPayloads = await Promise.all(['/coach/dashboard', `/dreamers/${did}/overview`, `/dreamers/${did}/timeline`, `/dreamers/${did}/sessions`, `/dreamers/${did}/dreams`, '/groups', '/surveys'].map((p) => coach.get(p)));
  for (const r of coachPayloads) {
    assert.equal(r.status, 200);
    const keys = keysDeep(r.body).filter((k) => /credit/i.test(k));
    assert.deepEqual(keys, [], 'no credit fields in coach payloads');
    assert.doesNotMatch(JSON.stringify(r.body), /A guitar/);
  }

  // The dreamer: their own endpoints; never the Director's.
  assert.equal((await u.c.get('/credits/me')).status, 200);
  assert.equal((await u.c.get('/credits/director/overview')).status, 403);
  assert.equal((await u.c.get(`/credits/director/people/${u.id}`)).status, 403);
  const uAuth = (await u.c.get('/auth/me')).body;
  assert.equal(uAuth.credits.availableNow, 200, '300 added, 100 held');
  assert.equal(uAuth.pendingCreditRequests, 0);

  // The same account in another view sees nothing: credits follow the view in use.
  const dual = await person('Uma Dualview', ['dreamer', 'coach']);
  await enroll(pid, [dual.id], { creditsOn: true });
  assert.equal((await dual.c.get('/credits/me')).status, 200);
  assert.equal((await dual.c.post('/auth/view', { view: 'coach' })).body.credits, null);
  assert.equal((await dual.c.get('/credits/me')).status, 404);
  assert.equal((await dual.c.get('/program/me')).status, 404);

  // Not enrolled at all, and enrolled with credits off: 404 and no AuthState.credits.
  const none = await person('Finn Notenrolled');
  const offp = await person('Gia Creditsoff');
  await enroll(pid, [offp.id]);
  for (const x of [none, offp]) {
    assert.equal((await x.c.get('/credits/me')).status, 404);
    assert.equal((await x.c.post('/credits/requests', { dreamText: 'x', amount: 1, board: 'yes' })).status, 404);
    assert.equal((await x.c.post(`/credits/requests/${req.body.id}/cancel`)).status, 404);
    assert.equal((await x.c.get('/auth/me')).body.credits, null);
  }
  assert.equal((await none.c.get('/program/me')).status, 404, 'no program, no schedule');
  assert.equal((await offp.c.get('/program/me')).status, 200, 'enrolled without credits: the schedule, without credit states');
  assert.equal((await offp.c.get('/program/me')).body.creditsVisible, false);
  assert.ok((await offp.c.get('/program/me')).body.months.every((m: Record<string, unknown>) => !('credit' in m)));

  // Credits turned off: hidden from the dreamer, still visible to the Director.
  const off = await director.post(`/credits/director/people/${u.id}/credits`, { on: false, note: 'Paused for now' });
  assert.equal(off.status, 200, JSON.stringify(off.body));
  assert.equal(off.body.creditsVisible, false);
  assert.equal((await u.c.get('/credits/me')).status, 404);
  assert.equal((await u.c.get('/auth/me')).body.credits, null);
  assert.equal((await u.c.post(`/credits/requests/${req.body.id}/cancel`)).status, 404);
  const seen = (await director.get(`/credits/director/people/${u.id}`)).body;
  assert.equal(seen.ledger.totals.earned, 300);
  assert.equal(seen.requests.length, 1);
  const row = (await director.get('/credits/director/overview')).body.people.find((p: { userId: number }) => p.userId === u.id);
  assert.equal(row.creditsOn, false);
  assert.equal(row.everOn, true);
  assert.equal((await u.c.get('/program/me')).body.creditsVisible, false);

  // Another realm: a real-realm Director gets 404 for every sample id.
  const real = await person('Rae Realdirector', ['director'], false);
  for (const path of [`/credits/director/people/${u.id}`, `/credits/director/programs/${pid}`]) assert.equal((await real.c.get(path)).status, 404, path);
  assert.equal((await real.c.post('/credits/director/turn-on', { programId: pid, userIds: [u.id] })).status, 404);
  assert.equal((await real.c.post(`/credits/director/requests/${req.body.id}/approve`, {})).status, 404);
  assert.equal((await real.c.post(`/credits/director/people/${u.id}/adjustments`, { programId: pid, kind: 'add', amount: 5, reason: 'x', reasonVisible: false })).status, 404);
  const realProgram = await real.c.post('/credits/director/programs', { name: 'Real Series', startMonth: '2026-01' });
  assert.equal(realProgram.status, 201);
  assert.equal((await real.c.post(`/credits/director/programs/${realProgram.body.id}/enrollments`, { userIds: [u.id] })).status, 404, 'a sample person cannot join a real program');
  const realOverview = (await real.c.get('/credits/director/overview')).body;
  assert.ok(!realOverview.people.some((p: { userId: number }) => p.userId === u.id));
  assert.ok(!realOverview.programs.some((p: { id: number }) => p.id === pid));
  assert.ok(!(await real.c.get('/credits/director/requests')).body.some((r: { id: number }) => r.id === req.body.id));
  assert.equal((await director.get(`/credits/director/programs/${realProgram.body.id}`)).status, 404);
  const ev = await director.post(`/credits/director/programs/${pid}/events`, { title: 'Workshop', kind: 'workshop', startsAt: new Date().toISOString() });
  assert.equal((await director.put(`/credits/director/events/${ev.body.id}/attendance`, { userIds: [real.id] })).status, 404);
  assert.equal((await real.c.del(`/credits/director/events/${ev.body.id}`)).status, 404);
});

/* ---------- requests: 400 a month, balance, FIFO, expiry ---------- */

test('requests: whole numbers, the balance, 400 a month, FIFO across programs, approve and return, cancel', async () => {
  const oldP = await program('2025-01'); // ends Oct 2025, expires Oct 31 2026
  const newP = await program('2026-01'); // ends Oct 2026, expires Oct 31 2027
  const u = await person('Hal Requests');
  await enroll(oldP, [u.id], { startedOn: '2025-01-01', creditsOn: true, creditsFromMonth: '2025-01' });
  await enroll(newP, [u.id], { startedOn: '2026-01-01', creditsOn: true, creditsFromMonth: '2026-01' });
  const dv = viewerOf(directorId, 'director');
  const t0 = on('2026-06', 2);
  cr.addAdjustment(s.db, dv, u.id, { programId: oldP, kind: 'add', amount: 500, reason: 'Opening balance', reasonVisible: true }, t0);
  cr.addAdjustment(s.db, dv, u.id, { programId: newP, kind: 'add', amount: 600, reason: 'Opening balance', reasonVisible: true }, t0);
  const v = viewerOf(u.id);
  const ask = (amount: unknown, now: string) => cr.createRequest(s.db, v, { dreamText: 'Cooking class', amount: amount as number, board: 'not_yet' }, now);
  const refused = (amount: unknown, now: string, re: RegExp) => assert.throws(() => ask(amount, now), (e: Error & { status?: number }) => e.status === 400 && re.test(e.message));

  refused(0, on('2026-06', 5), /at least 1/);
  refused(1.5, on('2026-06', 5), /whole number/);
  refused('abc', on('2026-06', 5), /whole number/);
  const a = ask(300, on('2026-06', 5));
  assert.equal(a.status, 'requested');
  assert.equal(a.month, '2026-06');
  refused(150, on('2026-06', 6), /up to 100 credits more this month/);
  const b = ask(100, on('2026-06', 7));
  refused(1, on('2026-06', 8), /reached this month/);
  // Still waiting in July: waiting requests count against the month they wait in (approved at the earliest then).
  refused(1, on('2026-07', 2), /reached this month/);

  // Director decisions: approve, and return (a note is required).
  assert.equal((await director.post(`/credits/director/requests/${a.id}/approve`, {})).body.status, 'approved');
  assert.equal((await director.post(`/credits/director/requests/${a.id}/approve`, {})).status, 409);
  assert.equal((await director.post(`/credits/director/requests/${b.id}/return`, { note: '  ' })).status, 400);
  const ret = await director.post(`/credits/director/requests/${b.id}/return`, { note: 'Please tell us a little more about the dream.' });
  assert.equal(ret.body.status, 'returned');
  assert.equal(ret.body.decidedByName, 'Jordan Ellis');

  // Decided: room again; the balance counts what is held.
  const c = ask(400, on('2026-07', 3));
  let l = cr.ledgerFor(s.db, u.id, on('2026-07', 4));
  assert.equal(l.totals.held, 400);
  assert.equal(l.totals.availableNow, 400);
  const byP = (pid: number) => l.buckets.find((x) => x.programId === pid)!;
  assert.deepEqual([byP(oldP).used, byP(oldP).held], [300, 200], 'the oldest-expiring program is drawn first');
  assert.equal(byP(newP).held, 200);
  l = cr.ledgerFor(s.db, u.id, on('2026-08', 4));
  assert.equal(l.totals.used, 300);
  assert.equal(l.totals.held, 400);
  assert.equal(l.totals.availableNow, 400, 'a returned request releases its credits');
  refused(401, on('2026-08', 5), /400 credits available now/);

  // The dreamer sees their requests with the note, and never the Director's name.
  const mine = cr.myCredits(s.db, v, on('2026-08', 5)).requests;
  const returned = mine.find((r) => r.id === b.id)!;
  assert.equal(returned.directorNote, 'Please tell us a little more about the dream.');
  assert.equal('decidedByName' in returned, false);

  // Cancel: own and still requested only.
  assert.equal(cr.cancelRequest(s.db, v, c.id, on('2026-08', 6)).status, 'cancelled');
  assert.throws(() => cr.cancelRequest(s.db, v, c.id, on('2026-08', 6)), (e: Error & { status?: number }) => e.status === 409);
  const other = await person('Ivy Other');
  await enroll(newP, [other.id], { creditsOn: true });
  assert.throws(() => cr.cancelRequest(s.db, viewerOf(other.id), a.id), (e: Error & { status?: number }) => e.status === 404);

  // A dream that isn't theirs can't be attached.
  const someoneElsesDream = (s.db.prepare('SELECT id FROM dreams LIMIT 1').get() as { id: number }).id;
  assert.throws(() => cr.createRequest(s.db, v, { dreamText: 'x', dreamId: someoneElsesDream, amount: 1, board: 'yes' }, on('2026-08', 7)), /isn't one of yours/);
  // Board answer and description are required (HTTP validation).
  const http = await u.c.post('/credits/requests', { dreamText: 'x', amount: 1, board: 'maybe' });
  assert.equal(http.status, 400);
  assert.equal((await u.c.post('/credits/requests', { dreamText: '   ', amount: 1, board: 'yes' })).status, 400);

  // Expiry: after Oct 31 2026 (Eastern) the old program's unused credits are gone; the held request still draws.
  l = cr.ledgerFor(s.db, u.id, on('2026-11', 2));
  assert.equal(byP(oldP).isExpired, true);
  assert.equal(byP(oldP).expiresOn, '2026-10-31');
  // The approved 300 came from the old program first; the cancelled request no longer draws, so 200 expired.
  assert.equal(byP(oldP).used, 300);
  assert.equal(byP(oldP).expired, 200);
  const w = await person('Jo Expiry');
  await enroll(oldP, [w.id], { startedOn: '2025-01-01', creditsOn: true });
  cr.addAdjustment(s.db, dv, w.id, { programId: oldP, kind: 'add', amount: 500, reason: 'Opening balance', reasonVisible: false }, on('2026-06', 1));
  cr.createRequest(s.db, viewerOf(w.id), { dreamText: 'Trip', amount: 200, board: 'please_add' }, on('2026-06', 3));
  const soon = cr.ledgerFor(s.db, w.id, on('2026-09', 1));
  assert.equal(soon.expiry?.level, 'urgent', 'two months left for 300 credits: the urgent signal');
  const gone = cr.ledgerFor(s.db, w.id, on('2026-11', 2));
  assert.equal(gone.totals.expired, 300);
  assert.equal(gone.totals.availableNow, 0);
});

/* ---------- adjustments ---------- */

test('adjustments: reasons shown only when chosen, count_month, forfeit and undo', async () => {
  const pid = await program('2026-01');
  const u = await person('Kai Adjust');
  await enroll(pid, [u.id], { startedOn: '2026-01-01', creditsOn: true, creditsFromMonth: '2026-01' });
  const dv = viewerOf(directorId, 'director');
  const now = on('2026-05', 10);
  oneOnOne(u.id, on('2026-01', 5)); groupSession(u.id, on('2026-01', 9), { status: 'approved', wasIn: 1 });
  let d = cr.addAdjustment(s.db, dv, u.id, { programId: pid, kind: 'add', amount: 50, reason: 'Hidden bonus note', reasonVisible: false }, now);
  d = cr.addAdjustment(s.db, dv, u.id, { programId: pid, kind: 'count_month', month: '2026-02', reason: 'Out sick, coach confirmed', reasonVisible: true }, now);
  d = cr.addAdjustment(s.db, dv, u.id, { programId: pid, kind: 'count_month', month: '2026-03', reason: 'Private reason', reasonVisible: false }, now);
  assert.equal(d.ledger.buckets[0]!.months[1]!.state, 'counted');
  const mine = cr.myCredits(s.db, viewerOf(u.id), now);
  assert.deepEqual(mine.adjustments.map((a) => a.reason), [null, 'Out sick, coach confirmed', null]);
  assert.equal(mine.ledger.buckets[0]!.months[1]!.counted!.reason, 'Out sick, coach confirmed');
  assert.equal(mine.ledger.buckets[0]!.months[2]!.counted!.reason, '', 'a hidden reason never reaches the dreamer');
  assert.doesNotMatch(JSON.stringify(mine), /Hidden bonus note|Private reason/);
  assert.equal(d.adjustments.find((a) => a.month === '2026-03')!.reason, 'Private reason', 'the Director sees every reason');
  // Over HTTP too.
  const http = (await u.c.get('/credits/me')).body;
  assert.doesNotMatch(JSON.stringify(http), /Hidden bonus note|Private reason/);

  const bad = (input: Partial<cr.AdjustmentInput>, re: RegExp, status = 400) =>
    assert.throws(() => cr.addAdjustment(s.db, dv, u.id, { programId: pid, kind: 'add', reason: 'r', reasonVisible: false, ...input } as cr.AdjustmentInput, now), (e: Error & { status?: number }) => e.status === status && re.test(e.message));
  bad({ kind: 'count_month', month: '2026-01' }, /already counts/, 409);
  bad({ kind: 'count_month', month: '2026-05' }, /once it has ended/);
  bad({ kind: 'count_month', month: '2027-03' }, /month of this program/);
  bad({ reason: '  ' }, /reason/);
  bad({ amount: 0 }, /whole number/);
  bad({ kind: 'remove', amount: 10000 }, /unused credits/);

  const total = d.ledger.totals.earned;
  assert.equal(total, 200 * 3 + 50);
  const undone = cr.undoAdjustment(s.db, dv, d.adjustments.find((a) => a.month === '2026-02')!.id, now);
  assert.equal(undone.ledger.buckets[0]!.months[1]!.state, 'missed');
  assert.equal(undone.ledger.totals.earned, total - 200);
  assert.throws(() => cr.undoAdjustment(s.db, dv, d.adjustments.find((a) => a.month === '2026-02')!.id, now), (e: Error & { status?: number }) => e.status === 409);

  const f = cr.addAdjustment(s.db, dv, u.id, { programId: pid, kind: 'forfeit', reason: 'Left Annex', reasonVisible: true }, now);
  assert.equal(f.adjustments[0]!.amount, total - 200);
  assert.equal(f.ledger.totals.availableNow, 0);
  assert.equal(f.ledger.totals.forfeited, total - 200);
  bad({ kind: 'forfeit' }, /no unused credits/);

  // HTTP: adjustments and undo through the Director's routes.
  const add = await director.post(`/credits/director/people/${u.id}/adjustments`, { programId: pid, kind: 'add', amount: 25, reason: 'Thanks', reasonVisible: true });
  assert.equal(add.status, 201, JSON.stringify(add.body));
  const undo = await director.post(`/credits/director/adjustments/${add.body.adjustments[0].id}/undo`);
  assert.equal(undo.status, 200);
  assert.ok(undo.body.adjustments[0].undoneAt);
  assert.equal(undo.body.adjustments[0].undoneByName, 'Jordan Ellis');
});

/* ---------- enrollments: drop, rejoin, complete; turning credits on ---------- */

test('drop with side effects: out of orgs and coach, credits off, forfeited; can still sign in with history intact', async () => {
  const pid = await program(addMonths(monthOfInstant(new Date()), -4));
  const u = await person('Lou Leaving');
  await enroll(pid, [u.id], { creditsOn: true });
  const coachId = (s.db.prepare(`SELECT id FROM users WHERE email = 'daniel@dreamcoach.demo'`).get() as { id: number }).id;
  const orgId = (s.db.prepare('SELECT id FROM orgs WHERE is_demo = 1 ORDER BY id LIMIT 1').get() as { id: number }).id;
  s.db.prepare('UPDATE dreamers SET coach_user_id = ? WHERE user_id = ?').run(coachId, u.id);
  s.db.prepare('INSERT INTO org_members (org_id, user_id, created_at) VALUES (?, ?, ?)').run(orgId, u.id, new Date().toISOString());
  const dream = await u.c.post('/dreamers/me/dreams', { title: 'Open a bakery' });
  assert.equal(dream.status, 201, JSON.stringify(dream.body));
  oneOnOne(u.id, new Date(Date.now() - 40 * 86400000).toISOString());
  await director.post(`/credits/director/people/${u.id}/adjustments`, { programId: pid, kind: 'add', amount: 300, reason: 'Opening balance', reasonVisible: false });

  const e = enrollmentOf(u.id, pid)!;
  assert.equal((await director.post(`/credits/director/enrollments/${e.id}/drop`, { reason: 'gone' })).status, 400);
  const drop = await director.post(`/credits/director/enrollments/${e.id}/drop`, {
    reason: 'left_company', note: 'Moved to another state', unassignCoach: true, removeFromOrgs: true, creditsOff: true, forfeit: true,
  });
  assert.equal(drop.status, 200, JSON.stringify(drop.body));
  assert.equal(drop.body.status, 'dropped');
  assert.equal(drop.body.dropReason, 'left_company');
  assert.equal(drop.body.dropNote, 'Moved to another state');
  assert.equal(drop.body.creditsOn, false);
  assert.equal((s.db.prepare('SELECT COUNT(*) AS n FROM org_members WHERE user_id = ?').get(u.id) as { n: number }).n, 0);
  const d = s.db.prepare('SELECT coach_user_id, status FROM dreamers WHERE user_id = ?').get(u.id) as { coach_user_id: number | null; status: string };
  assert.deepEqual(d, { coach_user_id: null, status: 'dropped' });
  const detail = (await director.get(`/credits/director/people/${u.id}`)).body;
  assert.equal(detail.ledger.totals.forfeited, 300);
  assert.equal(detail.adjustments[0].kind, 'forfeit');
  assert.equal(detail.sessions.length, 1, 'their history stays with the Director');
  const row = (await director.get('/credits/director/overview')).body.people.find((p: { userId: number }) => p.userId === u.id);
  assert.equal(row.dropped, true);
  assert.equal(row.dropReason, 'left_company');
  assert.equal((await director.post(`/credits/director/enrollments/${e.id}/drop`, { reason: 'other' })).status, 409);

  // They still sign in and use the dreamer view as a personal account.
  const again = new Client(s.base);
  const auth = await again.login(u.email, PW);
  assert.equal(auth.user.role, 'dreamer');
  assert.equal(auth.credits, null);
  const overview = await again.get('/dreamers/me/overview');
  assert.equal(overview.status, 200);
  assert.equal(overview.body.dreamer.inProgram, false);
  assert.equal(overview.body.dreamer.coach, null);
  assert.deepEqual(overview.body.dreamer.orgs, []);
  assert.ok((await again.get('/dreamers/me/dreams')).body.some((x: { title: string }) => x.title === 'Open a bakery'));
  assert.equal((await again.get('/dreamers/me/sessions')).body.length, 1);
  assert.equal((await again.get('/credits/me')).status, 404);
  assert.equal((await again.get('/program/me')).status, 404, 'no open enrollment: no schedule');

  // Rejoin: a new row, credits back on; the old row stays in the history.
  const rj = await director.post(`/credits/director/enrollments/${e.id}/rejoin`, { creditsOn: true });
  assert.equal(rj.status, 201, JSON.stringify(rj.body));
  assert.notEqual(rj.body.id, e.id);
  assert.equal(rj.body.status, 'enrolled');
  assert.equal(rj.body.creditsOn, true);
  assert.equal((s.db.prepare('SELECT COUNT(*) AS n FROM program_enrollments WHERE user_id = ? AND program_id = ?').get(u.id, pid) as { n: number }).n, 2);
  assert.equal((s.db.prepare('SELECT status FROM dreamers WHERE user_id = ?').get(u.id) as { status: string }).status, 'active');
  assert.equal((await again.get('/dreamers/me/overview')).body.dreamer.inProgram, true);
  assert.equal((await again.get('/credits/me')).status, 200);
  assert.equal((await director.post(`/credits/director/enrollments/${e.id}/rejoin`, {})).status, 409, 'already back in');

  // Complete.
  const done = await director.post(`/credits/director/enrollments/${rj.body.id}/complete`, {});
  assert.equal(done.body.status, 'completed');
  assert.equal((s.db.prepare('SELECT status FROM dreamers WHERE user_id = ?').get(u.id) as { status: string }).status, 'completed');
});

test('drop without turning credits off: what they have can still be requested; turning on in bulk and back on after off', async () => {
  const pid = await program(addMonths(monthOfInstant(new Date()), -4));
  const u = await person('Mo Stays');
  const coachOnly = await person('Ned Coachonly', ['coach']);
  const fresh = await person('Oli Fresh');
  await enroll(pid, [u.id], { creditsOn: true });
  await director.post(`/credits/director/people/${u.id}/adjustments`, { programId: pid, kind: 'add', amount: 200, reason: 'Opening balance', reasonVisible: false });
  const e = enrollmentOf(u.id, pid)!;
  const drop = await director.post(`/credits/director/enrollments/${e.id}/drop`, { reason: 'chose_to_leave' });
  assert.equal(drop.body.creditsOn, true);
  assert.equal((await u.c.get('/credits/me')).status, 200);
  const r = await u.c.post('/credits/requests', { dreamText: 'Running shoes', amount: 150, board: 'not_willing' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal((await u.c.get('/auth/me')).body.credits.blockingSurveys.length, 0);

  // Bulk turn-on: the dropped person is skipped (rejoin first), the coach-only account too; the fresh one is enrolled.
  const bulk = await director.post('/credits/director/turn-on', { programId: pid, userIds: [u.id, coachOnly.id, fresh.id] });
  assert.equal(bulk.status, 200, JSON.stringify(bulk.body));
  assert.deepEqual(bulk.body.enrolled, [fresh.id]);
  assert.deepEqual(bulk.body.skipped.map((x: { userId: number }) => x.userId).sort(), [u.id, coachOnly.id].sort());
  assert.match(bulk.body.skipped.find((x: { userId: number }) => x.userId === u.id).reason, /Rejoin/);
  const again = await director.post('/credits/director/turn-on', { programId: pid, userIds: [fresh.id] });
  assert.deepEqual(again.body.alreadyOn, [fresh.id]);
  assert.equal((await director.post('/credits/director/turn-on', { programId: pid, userIds: [fresh.id], fromMonth: '2099-01' })).status, 400);
  assert.equal(enrollmentOf(fresh.id, pid)!.credits_on, 1);
  assert.equal((await fresh.c.get('/auth/me')).body.credits.availableNow, 0);

  // Off, then back on: the gap is remembered.
  await director.post(`/credits/director/people/${fresh.id}/credits`, { on: false, programId: pid });
  assert.equal((await fresh.c.get('/credits/me')).status, 404);
  const back = await director.post(`/credits/director/people/${fresh.id}/credits`, { on: true, programId: pid });
  assert.equal(back.status, 200, JSON.stringify(back.body));
  assert.equal(JSON.parse(enrollmentOf(fresh.id, pid)!.credits_gaps).length, 1);
  assert.equal((await fresh.c.get('/credits/me')).status, 200);
  assert.equal((await director.post(`/credits/director/people/${u.id}/credits`, { on: true, programId: pid })).status, 400, 'dropped: rejoin first');
});

/* ---------- programs and events ---------- */

test('programs and events: month-aligned periods, edits, validation and attendance', async () => {
  const p = await director.post('/credits/director/programs', { name: 'Employee Dream Series Test', startMonth: '2027-02' });
  assert.equal(p.status, 201);
  assert.equal(p.body.startsOn, '2027-02-01');
  assert.equal(p.body.endsOn, '2027-11-30');
  assert.equal(p.body.months.length, 10);
  assert.equal(p.body.expiresOn, '2028-11-30');
  assert.equal((await director.post('/credits/director/programs', { name: 'employee dream series test', startMonth: '2027-02' })).status, 409);
  assert.equal((await director.post('/credits/director/programs', { name: 'No start' })).status, 400);
  assert.equal((await director.post('/credits/director/programs', { name: 'Too long', startMonth: '2027-02', months: 99 })).status, 400);
  const ed = await director.patch(`/credits/director/programs/${p.body.id}`, { months: 6, description: 'Shorter' });
  assert.equal(ed.body.endsOn, '2027-07-31');
  assert.equal(ed.body.description, 'Shorter');
  assert.ok((await director.get('/credits/director/programs')).body.some((x: { id: number }) => x.id === p.body.id));

  const ev = await director.post(`/credits/director/programs/${p.body.id}/events`, { title: 'Dream Manager Session', kind: 'dream_manager', startsAt: '2027-03-10T17:00:00Z', location: 'Room 2' });
  assert.equal(ev.status, 201);
  assert.equal(ev.body.month, '2027-03');
  assert.equal((await director.post(`/credits/director/programs/${p.body.id}/events`, { title: 'Bad', kind: 'party', startsAt: '2027-03-10T17:00:00Z' })).status, 400);
  assert.equal((await director.post(`/credits/director/programs/${p.body.id}/events`, { title: 'Bad', startsAt: '2027-03-10T17:00:00Z', endsAt: '2027-03-09T17:00:00Z' })).status, 400);
  const up = await director.patch(`/credits/director/events/${ev.body.id}`, { title: 'Dream Manager Session 1' });
  assert.equal(up.body.title, 'Dream Manager Session 1');
  assert.equal(up.body.location, 'Room 2');
  const a = await person('Pia Attendee');
  assert.deepEqual((await director.put(`/credits/director/events/${ev.body.id}/attendance`, { userIds: [a.id] })).body.attendees.map((x: { name: string }) => x.name), ['Pia Attendee']);
  assert.deepEqual((await director.put(`/credits/director/events/${ev.body.id}/attendance`, { userIds: [] })).body.attendees, []);
  const detail = (await director.get(`/credits/director/programs/${p.body.id}`)).body;
  assert.equal(detail.events.length, 1);
  assert.equal(detail.eventCount, 1);
  assert.equal((await director.del(`/credits/director/events/${ev.body.id}`)).status, 200);
  assert.equal((await director.get(`/credits/director/programs/${p.body.id}`)).body.events.length, 0);

  // The dreamer's schedule shows the program's events by month.
  await enroll(p.body.id, [a.id]);
  await director.post(`/credits/director/programs/${p.body.id}/events`, { title: 'Inspiration Session', kind: 'inspiration', startsAt: '2027-04-08T22:00:00Z' });
  const sched = (await a.c.get('/program/me')).body;
  assert.equal(sched.program.id, p.body.id);
  assert.equal(sched.months.find((m: { month: string }) => m.month === '2027-04').events[0].title, 'Inspiration Session');
});

test('a new dreamer profile is enrolled in its program; enrolling needs the dreamer view', async () => {
  const pid = await program('2026-09');
  const staff = await person('Quin Staff', ['coach']);
  const res = await director.post(`/credits/director/programs/${pid}/enrollments`, { userIds: [staff.id] });
  assert.equal(res.status, 201);
  assert.equal(res.body.skipped[0].userId, staff.id);
  assert.equal(dreamerIdOf(staff.id), undefined);
  // An account given the dreamer view gets a profile and an open enrollment in the realm's program.
  const admin = new Client(s.base);
  await admin.login('director@dreamcoach.demo');
  await admin.post('/auth/view', { view: 'admin' });
  const made = await admin.post('/admin/people', { name: 'Rory Newcomer', email: 'rory-newcomer@credits.test', password: 'long-enough-1', views: ['dreamer'] });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const rows = s.db.prepare(`SELECT status, credits_on FROM program_enrollments WHERE user_id = ?`).all(made.body.id) as { status: string; credits_on: number }[];
  assert.deepEqual(rows, [{ status: 'enrolled', credits_on: 0 }]);
});
