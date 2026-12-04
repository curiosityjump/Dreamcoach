// Dream Credits review fixes (stage fix-1): forfeits close a bucket, "Counts for Dream Credits" switched after sending,
// changes of history that would overdraw, the late-answer exception only in the dreamer view, the schedule's survey
// list, Only-me dreams on the request form, real calendar dates and calm validation messages, count_month and the cap.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client, type TestServer } from './helpers.ts';
import { hashPassword, type Viewer } from '../../server/auth.ts';
import { HttpError } from '../../server/commands.ts';
import * as cr from '../../server/credits.ts';
import { monthOfInstant, zoneAt } from '../../shared/zone.ts';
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

const PW = 'credits-fix-pass-2026';
let seq = 0;
async function person(name: string, views: Role[] = ['dreamer']): Promise<{ id: number; c: Client }> {
  const email = `crfix${++seq}-${name.toLowerCase().replace(/\W+/g, '')}@credits.test`;
  const id = Number(s.db.prepare('INSERT INTO users (email, password_hash, name, role, created_at, views, is_demo) VALUES (?, ?, ?, ?, ?, ?, 1)')
    .run(email, hashPassword(PW), name, views.includes('dreamer') ? 'dreamer' : 'coach', new Date().toISOString(), JSON.stringify(views)).lastInsertRowid);
  const c = new Client(s.base);
  await c.login(email, PW);
  return { id, c };
}
const dreamerIdOf = (userId: number) => (s.db.prepare('SELECT id FROM dreamers WHERE user_id = ?').get(userId) as { id: number } | undefined)?.id ?? null;
const viewerOf = (userId: number, role: Role, opts: Partial<Viewer> = {}): Viewer => {
  const u = s.db.prepare('SELECT id, email, name FROM users WHERE id = ?').get(userId) as { id: number; email: string; name: string };
  return { user: { id: u.id, email: u.email, name: u.name, role, initials: '' }, views: [role], isDemo: true, token: '', dreamerId: dreamerIdOf(userId), privateUnlocked: false, privateUnlockedUntil: null, ...opts };
};
const dir = () => viewerOf(directorId, 'director');
const on = (month: string, day = 15, hour = 12) => zoneAt(new Date(`${month}-${String(day).padStart(2, '0')}T00:00:00Z`), hour);
let programSeq = 0;
async function program(startMonth: string, months = 10): Promise<number> {
  const r = await director.post('/credits/director/programs', { name: `Fix Series ${++programSeq}`, startMonth, months });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.id;
}
async function enrollOn(programId: number, userId: number, from: string) {
  const r = await director.post(`/credits/director/programs/${programId}/enrollments`, { userIds: [userId], startedOn: `${from}-01`, creditsOn: true, creditsFromMonth: from });
  assert.equal(r.status, 201, JSON.stringify(r.body));
}
const enrollmentId = (userId: number, programId: number) => (s.db.prepare(`SELECT id FROM program_enrollments WHERE user_id = ? AND program_id = ? AND status = 'enrolled'`).get(userId, programId) as { id: number }).id;
function oneOnOne(userId: number, at: string) {
  s.db.prepare(`INSERT INTO coaching_sessions (dreamer_id, coach_user_id, status, occurred_at, completed_at, created_at, updated_at) VALUES (?, ?, 'completed', ?, ?, ?, ?)`)
    .run(dreamerIdOf(userId), directorId, at, at, at, at);
}
let groupId = 0;
function groupSession(userId: number, at: string) {
  if (!groupId) groupId = Number(s.db.prepare(`INSERT INTO groups (name, kind, facilitator_user_id, is_demo, created_at) VALUES ('Fix Test Circle', 'circle', ?, 1, ?)`).run(directorId, at).lastInsertRowid);
  const sid = Number(s.db.prepare(`INSERT INTO group_sessions (group_id, title, status, started_by, started_at, ended_at) VALUES (?, 'Circle', 'ended', ?, ?, ?)`).run(groupId, directorId, at, at).lastInsertRowid);
  s.db.prepare(`INSERT INTO group_session_attendees (session_id, user_id, status, requested_at, was_in) VALUES (?, ?, 'approved', ?, 1)`).run(sid, userId, at);
}
function months(userId: number, list: string[], opts: { events?: boolean } = {}) {
  for (const m of list) {
    oneOnOne(userId, on(m, 8));
    if (opts.events !== false) groupSession(userId, on(m, 20));
  }
}
function request(userId: number, amount: number, status: 'requested' | 'approved', at: string): number {
  return Number(s.db.prepare(`INSERT INTO credit_requests (user_id, dream_text, amount, board, status, created_at, month, decided_at) VALUES (?, 'A trip', ?, 'yes', ?, ?, ?, ?)`)
    .run(userId, amount, status, at, monthOfInstant(at), status === 'approved' ? at : null).lastInsertRowid);
}
async function survey(title: string, countsForCredits: boolean): Promise<number> {
  const r = await director.post('/admin/surveys', { title, questions: [{ type: 'short_text', prompt: 'How is it going?', required: true }], settings: { countsForCredits } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.id;
}
function openFor(surveyId: number, sentAt: string, userIds: number[], status: 'open' | 'closed', submittedAt: string | null = null) {
  s.db.prepare('UPDATE surveys SET status = ?, sent_at = ?, closed_at = ? WHERE id = ?').run(status, sentAt, status === 'closed' ? sentAt : null, surveyId);
  for (const u of userIds) s.db.prepare('INSERT INTO survey_recipients (survey_id, user_id, sent_at, submitted_at, first_submitted_at) VALUES (?, ?, ?, ?, ?)').run(surveyId, u, sentAt, submittedAt, submittedAt);
}
const throwsHttp = (fn: () => unknown, status: number, code?: string) => assert.throws(fn, (e: unknown) => e instanceof HttpError && e.status === status && (!code || e.code === code));

test('a forfeit at a drop covers held requests: returning one afterwards frees nothing', async () => {
  const pid = await program('2026-01');
  const u = await person('Fran Forfeit');
  await enrollOn(pid, u.id, '2026-01');
  months(u.id, ['2026-01', '2026-02', '2026-03']);
  const rid = request(u.id, 400, 'requested', on('2026-04', 2));
  const before = cr.ledgerFor(s.db, u.id, on('2026-04', 9));
  assert.deepEqual([before.totals.availableNow, before.totals.held], [200, 400]);

  cr.dropEnrollment(s.db, dir(), enrollmentId(u.id, pid), { reason: 'left_company', forfeit: true }, on('2026-04', 10));
  cr.decideRequest(s.db, dir(), rid, 'returned', 'They have left Annex.', on('2026-04', 12));
  const l = cr.ledgerFor(s.db, u.id, on('2026-05', 20));
  assert.deepEqual([l.totals.availableNow, l.totals.held, l.totals.forfeited], [0, 0, 600], 'everything was forfeited at separation');
  const adj = s.db.prepare(`SELECT amount FROM credit_adjustments WHERE user_id = ? AND kind = 'forfeit'`).get(u.id) as { amount: number };
  assert.equal(adj.amount, 200, 'the record keeps what was unused at the time');

  // Only held credits left: the Director can still forfeit by hand (it closes the bucket).
  const pid2 = await program('2025-01');
  const v = await person('Hal Held');
  await enrollOn(pid2, v.id, '2025-01');
  months(v.id, ['2025-01', '2025-02']);
  request(v.id, 400, 'requested', on('2025-03', 2));
  cr.addAdjustment(s.db, dir(), v.id, { programId: pid2, kind: 'forfeit', reason: 'Left Annex', reasonVisible: false }, on('2025-03', 5));
  assert.equal(cr.ledgerFor(s.db, v.id, on('2025-03', 6)).totals.forfeited, 0, 'held, not yet forfeited');
  s.db.prepare(`UPDATE credit_requests SET status = 'returned' WHERE user_id = ?`).run(v.id);
  assert.deepEqual([cr.ledgerFor(s.db, v.id, on('2025-03', 6)).totals.availableNow, cr.ledgerFor(s.db, v.id, on('2025-03', 6)).totals.forfeited], [0, 400]);
});

test('"Counts for Dream Credits" switched on or off after sending never rewrites closed months', async () => {
  const pid = await program('2026-01');
  const u = await person('Cory Counts');
  await enrollOn(pid, u.id, '2026-01');
  months(u.id, ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10']);
  request(u.id, 400, 'approved', on('2026-11', 3));
  const sid = await survey('An old survey', false);
  openFor(sid, on('2026-01', 2), [u.id], 'closed');
  const earned = () => cr.ledgerFor(s.db, u.id).buckets.find((b) => b.programId === pid)!;
  assert.equal(earned().earned, 2000);

  const onR = await director.patch(`/admin/surveys/${sid}`, { settings: { countsForCredits: true } });
  assert.equal(onR.status, 200, JSON.stringify(onR.body));
  assert.equal(onR.body.settings.countsForCredits, true);
  assert.equal('countsForCreditsPeriods' in onR.body.settings, false, 'the recorded periods stay on the server');
  assert.deepEqual(earned().months.map((m) => m.state), Array(10).fill('earned'));
  assert.deepEqual(cr.ledgerFor(s.db, u.id).uncovered, []);
  // It counts from now on: a closed, unanswered counted survey stays open to them, and holds up the coming months.
  const mine = await u.c.get('/surveys');
  assert.equal(mine.body.find((x: { id: number }) => x.id === sid)?.answerableAfterClose, true);

  const offR = await director.patch(`/admin/surveys/${sid}`, { settings: { countsForCredits: false } });
  assert.equal(offR.status, 200);
  const raw = JSON.parse((s.db.prepare('SELECT settings FROM surveys WHERE id = ?').get(sid) as { settings: string }).settings);
  assert.equal(raw.countsForCreditsPeriods.length, 1);
  assert.ok(raw.countsForCreditsPeriods[0].from && raw.countsForCreditsPeriods[0].to);
  // A client can't write the periods itself.
  await director.patch(`/admin/surveys/${sid}`, { settings: { countsForCreditsPeriods: [] } });
  assert.equal(JSON.parse((s.db.prepare('SELECT settings FROM surveys WHERE id = ?').get(sid) as { settings: string }).settings).countsForCreditsPeriods.length, 1);
});

test('changes of history that would leave credits approved or waiting uncovered are refused; approval re-checks', async () => {
  const pid = await program('2026-01');
  const u = await person('Gus Guard');
  await enrollOn(pid, u.id, '2026-01');
  months(u.id, ['2026-01', '2026-02', '2026-03'], { events: false });
  const now = on('2026-05', 5);
  const ev: number[] = [];
  for (const m of ['2026-01', '2026-02', '2026-03']) {
    const e = cr.createEvent(s.db, dir(), pid, { title: `Inspiration ${m}`, kind: 'inspiration', startsAt: on(m, 18) }, now);
    cr.setAttendance(s.db, dir(), e.id, [u.id], now);
    ev.push(e.id);
  }
  request(u.id, 400, 'approved', on('2026-04', 3));
  assert.equal(cr.ledgerFor(s.db, u.id, now).totals.earned, 600);

  cr.deleteEvent(s.db, dir(), ev[1]!, now); // earned 400, used 400: still covered
  assert.equal(cr.ledgerFor(s.db, u.id, now).totals.earned, 400);
  throwsHttp(() => cr.deleteEvent(s.db, dir(), ev[2]!, now), 409, 'would_overdraw');
  assert.ok(s.db.prepare('SELECT 1 FROM program_events WHERE id = ?').get(ev[2]!), 'nothing was changed');
  throwsHttp(() => cr.setAttendance(s.db, dir(), ev[0]!, [], now), 409, 'would_overdraw');
  throwsHttp(() => cr.updateProgram(s.db, dir(), pid, { months: 1 }, now), 409, 'would_overdraw');
  throwsHttp(() => cr.updateEvent(s.db, dir(), ev[2]!, { startsAt: on('2026-06', 18) }, now), 409, 'would_overdraw');

  // An add that is now spent can't be undone.
  cr.addAdjustment(s.db, dir(), u.id, { programId: pid, kind: 'add', amount: 300, reason: 'Hosted a session', reasonVisible: true }, now);
  request(u.id, 300, 'approved', on('2026-05', 6));
  const add = s.db.prepare(`SELECT id FROM credit_adjustments WHERE user_id = ? AND kind = 'add'`).get(u.id) as { id: number };
  throwsHttp(() => cr.undoAdjustment(s.db, dir(), add.id, on('2026-05', 7)), 409, 'would_overdraw');

  // A waiting request that its credits no longer cover can't be approved (it can be returned).
  const held = request(u.id, 200, 'requested', on('2026-05', 6));
  throwsHttp(() => cr.decideRequest(s.db, dir(), held, 'approved', undefined, on('2026-05', 7)), 409, 'would_overdraw');
  assert.equal(cr.decideRequest(s.db, dir(), held, 'returned', 'Not covered any more.', on('2026-05', 7)).status, 'returned');
});

test('the late-answer exception and the survey list follow the view in use', async () => {
  const pid = await program('2026-01');
  const dual = await person('Dana Dual', ['dreamer', 'coach']);
  await enrollOn(pid, dual.id, '2026-01');
  const sid = await survey('Counted closed survey', true);
  openFor(sid, on('2026-03', 2), [dual.id], 'closed');
  const asDreamer = await dual.c.get('/surveys');
  assert.equal(asDreamer.body.find((x: { id: number }) => x.id === sid)?.answerableAfterClose, true);

  await dual.c.post('/auth/view', { view: 'coach' });
  const me = await dual.c.get('/auth/me');
  assert.equal(me.body.credits, null);
  assert.equal(me.body.pendingSurveys, 0);
  assert.equal((await dual.c.get('/surveys')).body.some((x: { id: number }) => x.id === sid), false);
  assert.equal((await dual.c.get(`/surveys/${sid}`)).status, 404);
  assert.equal((await dual.c.post(`/surveys/${sid}/submit`, { answers: {} })).status, 404);
});

test("the program schedule lists counted surveys only to people with credits on, and only ones they can open", async () => {
  const pid = await program('2026-01');
  const plain = await person('Owen Plain');
  const r = await director.post(`/credits/director/programs/${pid}/enrollments`, { userIds: [plain.id], startedOn: '2026-01-01' });
  assert.equal(r.status, 201);
  const credited = await person('Cleo Credited');
  await enrollOn(pid, credited.id, '2026-01');
  const closedUnanswered = await survey('Start survey', true);
  openFor(closedUnanswered, on('2026-01', 5), [plain.id, credited.id], 'closed');
  const answered = await survey('Mid survey', true);
  openFor(answered, on('2026-03', 5), [plain.id, credited.id], 'closed', on('2026-03', 9));

  const p1 = await plain.c.get('/program/me');
  assert.equal(p1.status, 200);
  assert.equal(p1.body.creditsVisible, false);
  assert.deepEqual(p1.body.surveys, [], 'which surveys count for credits is credit information');
  const p2 = await credited.c.get('/program/me');
  assert.deepEqual(p2.body.surveys.map((x: { id: number }) => x.id).sort(), [closedUnanswered, answered].sort());
  for (const x of p2.body.surveys) assert.equal((await credited.c.get(`/surveys/${x.id}`)).status, 200, 'every listed survey opens');
});

test('an Only-me dream is marked in the picker and is never sent to the Dream Team to post', async () => {
  const pid = await program('2026-01');
  const u = await person('Pia Private');
  await enrollOn(pid, u.id, '2026-01');
  months(u.id, ['2026-01', '2026-02']);
  const at = new Date().toISOString();
  const dreamId = 912345678901;
  s.db.prepare('INSERT INTO dreams (id, dreamer_id, title, is_private, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)').run(dreamId, dreamerIdOf(u.id), 'A very personal dream', at, at);
  const unlocked = viewerOf(u.id, 'dreamer', { privateUnlocked: true });
  const now = on('2026-03', 10);
  assert.deepEqual(cr.myCredits(s.db, unlocked, now).dreams.find((d) => d.id === dreamId), { id: dreamId, title: 'A very personal dream', isPrivate: true });
  assert.equal(cr.myCredits(s.db, viewerOf(u.id, 'dreamer'), now).dreams.some((d) => d.id === dreamId), false, 'hidden while private entries are hidden');
  throwsHttp(() => cr.createRequest(s.db, unlocked, { dreamText: 'A very personal dream', dreamId, amount: 100, board: 'please_add' }, now), 400);
  assert.equal(cr.createRequest(s.db, unlocked, { dreamText: 'Something personal', dreamId, amount: 100, board: 'not_willing' }, now).status, 'requested');
});

test('a counted month on a capped program adds its 200', async () => {
  const pid = await program('2025-01', 12);
  const u = await person('Cap Count');
  await enrollOn(pid, u.id, '2025-01');
  const all = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'].map((m) => `2025-${m}`);
  months(u.id, all.filter((m) => m !== '2025-02'));
  const now = on('2026-02', 4);
  assert.equal(cr.ledgerFor(s.db, u.id, now).totals.earned, 2000);
  const d = cr.addAdjustment(s.db, dir(), u.id, { programId: pid, kind: 'count_month', month: '2025-02', reason: 'Coach was away', reasonVisible: true }, now);
  assert.equal(d.ledger.totals.earned, 2200);
});

test('impossible dates are refused and validation messages are calm', async () => {
  const pid = await program('2026-01');
  const u = await person('Dee Dates');
  await enrollOn(pid, u.id, '2026-01');
  const eid = enrollmentId(u.id, pid);
  const drop = await director.post(`/credits/director/enrollments/${eid}/drop`, { reason: 'other', endedOn: '2026-02-31' });
  assert.equal(drop.status, 400);
  assert.equal(drop.body.error, 'Choose a real date.');
  for (const startMonth of ['0000-01', '9999-06']) {
    const p = await director.post('/credits/director/programs', { name: `Odd ${startMonth}`, startMonth });
    assert.equal(p.status, 400, startMonth);
    assert.equal(p.body.error, 'Choose the month the program starts.');
  }
  const half = await director.post('/credits/director/programs', { name: 'Half month', startMonth: '2027-01', months: 1.5 });
  assert.deepEqual([half.status, half.body.error], [400, 'A program runs from 1 to 36 months.']);
  const ev = await director.post(`/credits/director/programs/${pid}/events`, { title: 'Bad day', startsAt: '2026-02-30T10:00:00Z' });
  assert.deepEqual([ev.status, ev.body.error], [400, 'Choose when the event starts.']);
  const ids = await director.post('/credits/director/turn-on', { programId: 'x', userIds: [u.id] });
  assert.equal(ids.status, 400);
  assert.doesNotMatch(ids.body.error, /Expected|Invalid|received/);
  assert.equal(cr.isDay('2026-02-28'), true);
  assert.equal(cr.isDay('2028-02-29'), true);
  assert.equal(cr.isDay('2026-02-29'), false);
});

/* ---------- stage fix-2 ---------- */

const NOW2 = on('2026-12', 4);
const TEN = ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10'];

test('fix-2: a backdated drop or completion that would uncount paid months is refused; one that does not goes through', async () => {
  const pid = await program('2026-01');
  const p = await person('Backdated Drop');
  await enrollOn(pid, p.id, '2026-01');
  months(p.id, TEN);
  request(p.id, 1600, 'approved', on('2026-11', 20));
  request(p.id, 400, 'requested', on('2026-12', 2));
  const eid = enrollmentId(p.id, pid);
  throwsHttp(() => cr.dropEnrollment(s.db, dir(), eid, { reason: 'other', endedOn: '2026-03-10' }, NOW2), 409, 'would_overdraw');
  throwsHttp(() => cr.completeEnrollment(s.db, dir(), eid, { endedOn: '2026-03-10' }, NOW2), 409, 'would_overdraw');
  assert.equal((s.db.prepare('SELECT status FROM program_enrollments WHERE id = ?').get(eid) as { status: string }).status, 'enrolled', 'nothing changed');
  assert.equal(cr.ledgerFor(s.db, p.id, NOW2).totals.earned, 2000);
  // Completing at the program's end (or dropping today) leaves every paid month counted.
  assert.equal(cr.completeEnrollment(s.db, dir(), eid, { endedOn: '2026-10-31' }, NOW2).status, 'completed');
  assert.deepEqual(cr.ledgerFor(s.db, p.id, NOW2).uncovered, []);
});

test('fix-2: turning credits back on never moves the count-from month later', async () => {
  const pid = await program('2026-01');
  const p = await person('Back On');
  await enrollOn(pid, p.id, '2026-01');
  months(p.id, TEN);
  request(p.id, 1600, 'approved', on('2026-11', 20));
  cr.setCredits(s.db, dir(), p.id, { on: false, note: 'Paused' }, NOW2);
  const d = cr.setCredits(s.db, dir(), p.id, { programId: pid, on: true, fromMonth: '2026-09' }, on('2026-12', 5));
  assert.equal(d.enrollments.find((e) => e.programId === pid)!.creditsFromMonth, '2026-01', 'the earlier month is kept');
  assert.deepEqual([d.ledger.totals.earned, d.ledger.uncovered.length], [2000, 0]);
  // Bulk turn-on clamps the same way.
  cr.setCredits(s.db, dir(), p.id, { on: false }, on('2026-12', 6));
  cr.turnCreditsOn(s.db, dir(), pid, [p.id], '2026-10', on('2026-12', 7));
  assert.equal((s.db.prepare('SELECT credits_from_month AS m FROM program_enrollments WHERE id = ?').get(enrollmentId(p.id, pid)) as { m: string }).m, '2026-01');
  assert.equal(cr.ledgerFor(s.db, p.id, on('2026-12', 7)).totals.earned, 2000);
});

test('fix-2: count_month on a month already earned in another program is refused', async () => {
  const a = await program('2026-01');
  const b = await program('2026-03');
  const p = await person('Overlap Count');
  await enrollOn(a, p.id, '2026-01');
  await enrollOn(b, p.id, '2026-03');
  months(p.id, ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05']);
  throwsHttp(() => cr.addAdjustment(s.db, dir(), p.id, { programId: b, kind: 'count_month', month: '2026-04', reason: 'Missed by mistake', reasonVisible: true }, NOW2), 409, 'conflict');
  assert.equal((s.db.prepare(`SELECT COUNT(*) AS n FROM credit_adjustments WHERE user_id = ?`).get(p.id) as { n: number }).n, 0);
});

test('fix-2: "Turn Dream Credits off" in the drop dialog turns them off in every program, so the dreamer sees nothing', async () => {
  const a = await program('2025-01');
  const b = await program('2026-03');
  const p = await person('Two Programs');
  await enrollOn(a, p.id, '2025-01');
  await enrollOn(b, p.id, '2026-03');
  assert.equal((await director.post(`/credits/director/enrollments/${enrollmentId(p.id, a)}/complete`, {})).status, 200);
  assert.notEqual((await p.c.get('/auth/me')).body.credits, null);
  const r = await director.post(`/credits/director/enrollments/${enrollmentId(p.id, b)}/drop`, { reason: 'left_company', creditsOff: true, forfeit: true });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal((await p.c.get('/auth/me')).body.credits, null);
  assert.equal((await p.c.get('/credits/me')).status, 404);
  const detail = await director.get(`/credits/director/people/${p.id}`);
  assert.equal(detail.body.creditsVisible, false);
  assert.deepEqual(detail.body.enrollments.map((e: { creditsOn: boolean }) => e.creditsOn), [false, false]);
});

test('fix-2: the 400 a month counts a waiting request against this month and an approval against the month approved', async () => {
  const pid = await program('2026-01');
  const p = await person('Monthly Limit');
  await enrollOn(pid, p.id, '2026-01');
  months(p.id, TEN);
  // Made Nov 30 at 11pm ET, still waiting on Dec 4: December has no room left.
  const waiting = request(p.id, 400, 'requested', on('2026-11', 30, 23));
  assert.equal(cr.ledgerFor(s.db, p.id, NOW2).monthlyRoom, 0);
  // A second waiting request made under the old rule (by creation month) can't also be approved this month.
  const second = request(p.id, 400, 'requested', on('2026-12', 1));
  cr.decideRequest(s.db, dir(), waiting, 'approved', undefined, NOW2);
  throwsHttp(() => cr.decideRequest(s.db, dir(), second, 'approved', undefined, NOW2), 409, 'over_limit');
  // Next month it can be.
  assert.equal(cr.decideRequest(s.db, dir(), second, 'approved', undefined, on('2027-01', 4)).status, 'approved');
});
