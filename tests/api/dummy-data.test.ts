/**
 * Dummy data (owner decision #189): dummy accounts take part in everything (Dream Credits are in dummy-accounts.test.ts,
 * surveys here), every figure leaves them out by default, and the Director (or Admin) view alone may include them with
 * the `x-dc-include-dummy` header. Ask the data marks their rows and says the answer includes dummy data; exports name
 * the file and mark the rows; delete removes what they took part in and keeps real people's credit records whole.
 * No AI service is called: Ask the data runs on a scripted stand-in for the model.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { startServer, Client, loginAsAdmin, type TestServer } from './helpers.ts';
import { createApp } from '../../server/app.ts';
import { callTool, resultsSince, scriptedModel, textTurn, toolTurn } from '../../server/insights/fakeModel.ts';
import { markDummyRows } from '../../server/insights/ask.ts';
import { includingDummies, withDummies, COUNTED, REAL } from '../../server/dummySql.ts';
import { runTool } from '../../server/insights/tools.ts';
import { loadViewer, createAuthSession, type Viewer } from '../../server/auth.ts';

let s: TestServer;
let admin: Client;    // the sample Director's account, Admin view
let director: Client; // the same account, Director view
let coach: Client;    // Maya, sample coach
let dreamer: Client;  // Alicia, sample dreamer
const INC = { 'x-dc-include-dummy': '1' };

const as = async (base: string, email: string, pw?: string) => { const c = new Client(base); await c.login(email, pw); return c; };
const userId = (email: string) => (s.db.prepare('SELECT id FROM users WHERE email = ?').get(email) as { id: number }).id;
const download = (c: Client, p: string, headers: Record<string, string> = {}) => fetch(`${s.base}/api${p}`, { headers: { cookie: c.cookie, ...headers } });
async function addDummies(c: Client, body: Record<string, unknown> = {}) {
  const r = await c.post('/admin/people/dummies', body);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.accounts as { person: any; email: string; password: string }[];
}

before(async () => {
  s = await startServer();
  admin = await loginAsAdmin(s.base, 'director@dreamcoach.demo');
  director = await as(s.base, 'director@dreamcoach.demo');
  coach = await as(s.base, 'maya@dreamcoach.demo');
  dreamer = await as(s.base, 'alicia@dreamcoach.demo');
});
after(async () => { await s.close(); });

test('the shared filter follows the request’s switch, and only inside it', () => {
  assert.equal(includingDummies(), false);
  assert.match(COUNTED('u'), /is_dummy = 0/);
  withDummies(true, () => {
    assert.equal(includingDummies(), true);
    assert.equal(COUNTED('u'), 'u.is_demo = ?', 'the realm is still bound');
    assert.equal(REAL('x'), '1 = 1');
  });
  assert.equal(REAL('x'), 'x.is_dummy = 0', 'and off again outside it');
});

test('the header includes dummies for the Director and Admin views only; coaches and dreamers asking are ignored', async () => {
  const before = (await director.get('/director/overview')).body.totals;
  const coachBefore = (await coach.get('/coach/dashboard')).body.stats;
  const [d] = await addDummies(admin, { coachUserId: userId('maya@dreamcoach.demo') });
  const did = d!.person.dreamerId as number;
  const sess = await coach.post(`/dreamers/${did}/sessions`, {});
  assert.equal(sess.status, 201);
  await coach.put(`/dreamers/${did}/sessions/${sess.body.id}/ratings`, { category: 'commitment', value: 9 });
  assert.equal((await coach.patch(`/dreamers/${did}/sessions/${sess.body.id}`, { status: 'completed' })).status, 200);

  // Off by default for everyone.
  assert.deepEqual((await director.get('/director/overview')).body.totals.dreamers, before.dreamers);
  const meOff = (await director.get('/auth/me')).body;
  assert.equal(meOff.includeDummy, false);
  assert.ok(meOff.dummyAccounts >= 1, 'the Director is told how many dummy accounts there are');
  // The Director asks: the figures count the dummy.
  const on = (await director.get('/director/overview', INC)).body.totals;
  assert.equal(on.dreamers, before.dreamers + 1);
  assert.equal(on.sessionsTotal, before.sessionsTotal + 1);
  assert.equal((await director.get('/auth/me', INC)).body.includeDummy, true);
  // The Admin view too, where it reads data (its exports).
  assert.equal((await admin.get('/auth/me', INC)).body.includeDummy, true);
  // A coach and a dreamer asking change nothing.
  assert.deepEqual((await coach.get('/coach/dashboard', INC)).body.stats, coachBefore, 'the coach’s figures ignore the header');
  const coachMe = (await coach.get('/auth/me', INC)).body;
  assert.deepEqual([coachMe.includeDummy, coachMe.dummyAccounts], [false, 0]);
  const dreamerMe = (await dreamer.get('/auth/me', INC)).body;
  assert.deepEqual([dreamerMe.includeDummy, dreamerMe.dummyAccounts], [false, 0]);
  // The same person, switched to a coach view, is ignored as well.
  const both = await as(s.base, 'director@dreamcoach.demo');
  const uid = userId('director@dreamcoach.demo');
  const views = s.db.prepare('SELECT views FROM users WHERE id = ?').pluck().get(uid) as string;
  s.db.prepare('UPDATE users SET views = ? WHERE id = ?').run(JSON.stringify([...JSON.parse(views), 'coach']), uid);
  try {
    const switched = await both.post('/auth/view', { view: 'coach' }, INC);
    assert.equal(switched.body.includeDummy, false, 'the view just switched to decides');
    assert.equal((await both.get('/auth/me', INC)).body.includeDummy, false);
  } finally { s.db.prepare('UPDATE users SET views = ? WHERE id = ?').run(views, uid); }
});

test('surveys: a dummy receives and answers one; results and counts leave it out by default and show it, tagged, when included', async () => {
  const [d] = await addDummies(admin, {});
  const sv = (await director.post('/admin/surveys', { title: 'Dummy data survey', questions: [{ type: 'scale', prompt: 'How is it going?' }] })).body;
  assert.equal((await director.post(`/admin/surveys/${sv.id}/send`, { orgIds: 'all', views: ['dreamer'], includeDummy: true })).status, 200);
  const me = await as(s.base, d!.email, d!.password);
  const mine = (await me.get(`/surveys/${sv.id}`)).body;
  const qid = mine.questions[0].id;
  const sub = await me.post(`/surveys/${sv.id}/submit`, { answers: { [qid]: 10 } });
  assert.equal(sub.status, 200, JSON.stringify(sub.body));

  const plain = (await director.get(`/admin/surveys/${sv.id}/results`)).body;
  assert.equal(plain.responses, 0, 'the dummy’s answer is left out');
  assert.ok(!plain.people.some((p: any) => p.id === d!.person.id));
  assert.equal(plain.includesDummy, undefined);
  assert.equal((await director.get(`/admin/surveys/${sv.id}`)).body.responses, 0, 'and from the survey’s count');
  assert.equal((await director.get('/admin/surveys')).body.find((x: any) => x.id === sv.id).responses, 0, 'and from the list');

  const inc = (await director.get(`/admin/surveys/${sv.id}/results`, INC)).body;
  assert.equal(inc.responses, 1);
  assert.equal(inc.includesDummy, true);
  assert.equal(inc.questions[0].average, 10);
  assert.equal(inc.people.find((p: any) => p.id === d!.person.id).isDummy, true);
  const responses = (await director.get(`/admin/surveys/${sv.id}/responses`, INC)).body;
  assert.equal(responses.find((r: any) => r.userId === d!.person.id).isDummy, true);
  assert.equal((await director.get(`/admin/surveys/${sv.id}/responses`)).body.length, 0);

  // A coach asking for dummy data is ignored (and cannot read results at all).
  assert.equal((await coach.get(`/admin/surveys/${sv.id}/results`, INC)).status, 403);

  // The CSV: a plain link carries includeDummy=1; the name and a last column say so.
  const file = await download(director, `/admin/surveys/${sv.id}/export.csv?includeDummy=1`);
  assert.match(file.headers.get('content-disposition') ?? '', /survey-\d+-with-dummy-data\.csv/);
  const text = await file.text();
  assert.match(text.split('\r\n')[0]!, /"Dummy account"$/);
  assert.ok(text.includes(d!.email) && /"Yes"$/.test(text.split('\r\n').find((l) => l.includes(d!.email))!));
  const plainFile = await download(director, `/admin/surveys/${sv.id}/export.csv`);
  assert.doesNotMatch(plainFile.headers.get('content-disposition') ?? '', /dummy/);
  assert.ok(!(await plainFile.text()).includes(d!.email));
});

test('Ask the data: with dummy data included, the model is told, rows are marked dummy: true, and the answer is marked', async () => {
  const [d] = await addDummies(admin, { name: 'Zebedee Dummyperson', coachUserId: userId('maya@dreamcoach.demo') });
  const did = d!.person.dreamerId as number;
  const me = await as(s.base, d!.email, d!.password);
  assert.equal((await me.post(`/dreamers/${did}/dreams`, { title: 'Learn to sail' })).status, 201);
  let seen: any[] = [];
  const answer = (req: Parameters<typeof resultsSince>[0]) => { seen = resultsSince(req); return textTurn('This includes dummy data. Everyone is seen regularly.'); };
  // One look-up and an answer for each of the two questions.
  const model = scriptedModel([toolTurn(callTool('one_on_one_gaps', {})), answer, toolTurn(callTool('one_on_one_gaps', {})), answer]);
  const app = createApp(s.db, { staticDir: '/nonexistent', insights: { model } });
  const server = await new Promise<import('node:http').Server>((resolve) => { const x = app.listen(0, () => resolve(x)); });
  try {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const dir = await as(base, 'director@dreamcoach.demo');
    // Off: nothing about the dummy reaches the model.
    const off = await dir.post('/insights/ask', { question: 'Who has dreams?' });
    assert.equal(off.status, 200, JSON.stringify(off.body));
    assert.equal(off.body.includesDummy, undefined);
    assert.ok(!JSON.stringify(model.requests).includes('Zebedee'));
    assert.ok(!JSON.stringify(model.requests).includes('dummy data'));
    // On: told, marked.
    model.requests.length = 0;
    const on = await dir.post('/insights/ask', { question: 'Who has dreams?' }, INC);
    assert.equal(on.status, 200, JSON.stringify(on.body));
    assert.equal(on.body.includesDummy, true);
    assert.ok(on.body.notes.some((n: string) => /includes dummy data/.test(n)));
    const first = model.requests[0]!.messages.at(-1)!.content as string;
    assert.match(first, /included dummy data/);
    assert.match(first, /must|Say plainly/);
    const text = JSON.stringify(seen);
    assert.ok(text.includes('Zebedee'), 'the dummy is in the look-up');
    assert.ok(text.includes('"dummy":true'), 'and its row is marked');
    assert.ok(seen.some((r) => r.data.dummyPeopleInThisResult?.includes('Zebedee Dummyperson')), 'and named in the result’s list of dummy people');
    // A coach cannot ask at all; the header does not change that.
    const c = await as(base, 'maya@dreamcoach.demo');
    assert.equal((await c.post('/insights/ask', { question: 'x' }, INC)).status, 403);
  } finally { await new Promise((r) => server.close(() => r(null))); }
});

test('markDummyRows marks rows by the person’s name and lists dummies named in plain lists', () => {
  const dummies = new Set(['Dee Dummy']);
  const out = markDummyRows({ rows: [{ name: 'Dee Dummy', value: 3 }, { name: 'Real Person', value: 4 }], names: ['Dee Dummy'] }, dummies) as any;
  assert.equal(out.rows[0].dummy, true);
  assert.equal(out.rows[1].dummy, undefined);
  assert.deepEqual(out.dummyPeopleInThisResult, ['Dee Dummy']);
  assert.deepEqual(markDummyRows([{ dreamer: 'Real Person' }], dummies), [{ dreamer: 'Real Person' }], 'nothing added when no dummy is named');
});

test('exports: with dummy data included the file is named so and a last column marks dummy rows', async () => {
  const [d] = await addDummies(admin, {});
  const plain = await download(admin, '/admin/data/exports/people.csv');
  assert.doesNotMatch(plain.headers.get('content-disposition') ?? '', /dummy/);
  const plainText = await plain.text();
  assert.ok(!plainText.includes(d!.email) && !plainText.includes('Dummy account'));
  for (const [how, file] of [['link', await download(admin, '/admin/data/exports/people.csv?includeDummy=1')], ['header', await download(admin, '/admin/data/exports/people.csv', INC)]] as const) {
    assert.match(file.headers.get('content-disposition') ?? '', /dream-coach-people-with-dummy-data-\d{4}-\d\d-\d\d\.csv/, how);
    const lines = (await file.text()).split('\r\n');
    assert.match(lines[0]!, /Dummy account$/, how);
    assert.match(lines.find((l) => l.includes(d!.email))!, /,Yes$/, how);
    assert.match(lines.find((l) => l.includes('alicia@dreamcoach.demo'))!, /,$/, `${how}: a real person’s row is not marked`);
  }
  const preview = (await admin.get('/admin/data/exports/dreamers/preview', INC)).body;
  assert.equal(preview.head.at(-1), 'Dummy account');
  // Tasks hold no people's rows to mark: named as before.
  assert.doesNotMatch((await download(admin, '/admin/data/exports/tasks.csv', INC)).headers.get('content-disposition') ?? '', /dummy/);
  // A coach cannot export at all, header or not.
  assert.equal((await download(coach, '/admin/data/exports/people.csv', INC)).status, 403);
});

test('delete: everything a dummy took part in goes too (credits, requests, survey answers); a real person’s credit record keeps who decided it', async () => {
  const [d] = await addDummies(admin, {});
  const uid = d!.person.id;
  const program = (s.db.prepare('SELECT id FROM programs WHERE is_demo = 1 ORDER BY starts_on DESC, id DESC LIMIT 1').get() as { id: number }).id;
  await director.post(`/credits/director/programs/${program}/enrollments`, { userIds: [uid] });
  assert.equal((await director.post('/credits/director/turn-on', { programId: program, userIds: [uid] })).status, 200);
  assert.equal((await director.post(`/credits/director/people/${uid}/adjustments`, { programId: program, kind: 'add', amount: 200, reason: 'Testing', reasonVisible: false })).status, 201);
  const me = await as(s.base, d!.email, d!.password);
  const req = await me.post('/credits/requests', { dreamText: 'Practice', amount: 50, board: 'yes' });
  assert.equal(req.status, 201, JSON.stringify(req.body));
  const sv = (await director.post('/admin/surveys', { title: 'Delete check', questions: [{ type: 'yes_no', prompt: 'Fine?' }] })).body;
  await director.post(`/admin/surveys/${sv.id}/send`, { orgIds: 'all', views: ['dreamer'], includeDummy: true });
  const qid = (await me.get(`/surveys/${sv.id}`)).body.questions[0].id;
  assert.equal((await me.post(`/surveys/${sv.id}/submit`, { answers: { [qid]: true } })).status, 200);
  for (const t of ['program_enrollments', 'credit_adjustments', 'credit_requests', 'survey_recipients', 'survey_answers']) {
    assert.ok((s.db.prepare(`SELECT COUNT(*) AS n FROM "${t}" WHERE user_id = ?`).get(uid) as { n: number }).n > 0, `${t} has their row`);
  }
  assert.equal((await director.del(`/admin/people/${uid}/dummy`)).status, 200);
  for (const t of ['program_enrollments', 'credit_adjustments', 'credit_requests', 'survey_recipients', 'survey_answers']) {
    assert.equal((s.db.prepare(`SELECT COUNT(*) AS n FROM "${t}" WHERE user_id = ?`).get(uid) as { n: number }).n, 0, `${t} is cleared`);
  }

  // A dummy Director who decided a real person's request is kept, so that record still says who decided it.
  const [dd] = await addDummies(admin, { views: ['director'] });
  const alicia = userId('alicia@dreamcoach.demo');
  const rid = Number(s.db.prepare(`INSERT INTO credit_requests (user_id, dream_text, amount, board, status, decided_by, decided_at, created_at, month) VALUES (?, 'Real request', 10, 'yes', 'approved', ?, ?, ?, '2026-12')`)
    .run(alicia, dd!.person.id, new Date().toISOString(), new Date().toISOString()).lastInsertRowid);
  const held = await admin.del(`/admin/people/${dd!.person.id}/dummy`);
  assert.deepEqual([held.status, held.body.code], [409, 'dummy_in_use']);
  assert.match(held.body.error, /Dream Credits record of real people/);
  assert.equal(s.db.prepare('SELECT decided_by FROM credit_requests WHERE id = ?').pluck().get(rid), dd!.person.id, 'unchanged');
  s.db.prepare('DELETE FROM credit_requests WHERE id = ?').run(rid);
  assert.equal((await admin.del(`/admin/people/${dd!.person.id}/dummy`)).status, 200);
});

test('anonymous surveys: dummies never count toward the five-person floor, and the CSV never marks dummy rows', async () => {
  const org = (await admin.post('/admin/orgs', { name: 'Floor check org' })).body;
  const alicia = userId('alicia@dreamcoach.demo');
  s.db.prepare('INSERT INTO org_members (org_id, user_id, created_at) VALUES (?, ?, ?)').run(org.id, alicia, new Date().toISOString());
  const dummies = await addDummies(admin, { count: 4, views: ['dreamer'], orgIds: [org.id] });
  assert.equal(dummies.length, 4);
  const sv = (await director.post('/admin/surveys', { title: 'Floor check', anonymous: true, questions: [{ type: 'long_text', prompt: 'Anything to add?' }] })).body;
  assert.equal((await director.post(`/admin/surveys/${sv.id}/send`, { orgIds: [org.id], views: ['dreamer'], includeDummy: true })).status, 200);
  const answer = async (c: Client, text: string) => {
    const q = (await c.get(`/surveys/${sv.id}`)).body.questions[0].id;
    assert.equal((await c.post(`/surveys/${sv.id}/submit`, { answers: { [q]: text } })).status, 200);
  };
  await answer(dreamer, 'A real person wrote this');
  for (const d of dummies) await answer(await as(s.base, d.email, d.password), 'made up');

  for (const headers of [{}, INC]) {
    const r = (await director.get(`/admin/surveys/${sv.id}/results?orgId=${org.id}`, headers)).body;
    assert.equal(r.suppressed, true, 'one real person and four dummies stay withheld');
    assert.ok(!JSON.stringify(r.questions).includes('A real person wrote this'));
  }
  const csv = await (await download(director, `/admin/surveys/${sv.id}/export.csv?orgId=${org.id}&includeDummy=1`)).text();
  assert.ok(!csv.includes('A real person wrote this'), 'the narrowed CSV is withheld too');
  // Unnarrowed, an anonymous CSV with dummies included still carries no column that tells the rows apart.
  const all = await (await download(director, `/admin/surveys/${sv.id}/export.csv?includeDummy=1`)).text();
  assert.ok(!all.includes('Dummy account'));
});

test('people shown one by one carry the Dummy tag: coaches on the overview, KPI team rows, group members, event attendees', async () => {
  const [c] = await addDummies(admin, { views: ['coach'] });
  const cid = c!.person.id as number;
  const coaches = (await director.get('/director/overview', INC)).body.coaches as any[];
  assert.equal(coaches.find((x) => x.coach.id === cid)?.isDummy, true, 'a dummy coach on the overview is marked');
  assert.ok(!(await director.get('/director/overview')).body.coaches.some((x: any) => x.coach.id === cid), 'and left out by default');
  assert.ok(coaches.filter((x) => x.coach.id !== cid).every((x) => x.isDummy === undefined), 'real coaches are not');
  assert.equal((await director.get(`/director/coaches/${cid}`)).body.summary.isDummy, true, 'and on their own page');
  const team = (await director.get('/kpis/team')).body as any[];
  assert.equal(team.find((m) => m.person.id === cid)?.person.isDummy, true);
  assert.equal(team.find((m) => m.person.id !== cid)?.person.isDummy, undefined);
  assert.equal((await director.get(`/kpis?userId=${cid}`)).body.person.isDummy, true, 'and on their KPI page');

  const [d] = await addDummies(admin, {});
  const program = (s.db.prepare('SELECT id FROM programs WHERE is_demo = 1 ORDER BY starts_on DESC, id DESC LIMIT 1').get() as { id: number }).id;
  const ev = (await director.post(`/credits/director/programs/${program}/events`, { title: 'Dummy check meetup', kind: 'workshop', startsAt: '2026-12-01T18:00:00.000Z' }));
  assert.ok(ev.status === 201 || ev.status === 200, JSON.stringify(ev.body));
  assert.equal((await director.put(`/credits/director/events/${ev.body.id}/attendance`, { userIds: [d!.person.id, userId('alicia@dreamcoach.demo')] })).status, 200);
  const att = (await director.get(`/credits/director/programs/${program}`)).body.events.find((e: any) => e.id === ev.body.id).attendees as any[];
  assert.equal(att.find((a) => a.userId === d!.person.id).isDummy, true, 'kept in the list (saving it back keeps them), marked');
  assert.equal(att.find((a) => a.userId !== d!.person.id).isDummy, undefined);
});

test('groups: a dummy member is tagged, and a dummy’s attendance and rating stay out of a session’s figures unless included', async () => {
  const [d] = await addDummies(admin, {});
  const alicia = userId('alicia@dreamcoach.demo');
  // Maya facilitates, so she sees the group's sessions as a coach.
  const g = (await director.post('/groups', { name: 'Dummy check circle', kind: 'circle', facilitatorUserId: userId('maya@dreamcoach.demo') })).body;
  assert.ok(g.id, JSON.stringify(g));
  for (const u of [alicia, d!.person.id]) assert.equal((await director.post(`/groups/${g.id}/members`, { userId: u })).status, 200);
  const people = (await director.get(`/groups/${g.id}`)).body.people as any[];
  assert.equal(people.find((p) => p.userId === d!.person.id).isDummy, true);
  assert.equal(people.find((p) => p.userId === alicia).isDummy, undefined);
  const started = await director.post(`/groups/${g.id}/sessions`, {});
  assert.equal(started.status, 201, JSON.stringify(started.body));
  const sid = started.body.id as number;
  for (const u of [alicia, d!.person.id]) assert.equal((await director.patch(`/groups/sessions/${sid}/attendees/${u}`, { status: 'approved' })).status, 200);
  const room = (await director.get(`/groups/sessions/${sid}`)).body;
  assert.equal(room.attendees.find((a: any) => a.userId === d!.person.id).isDummy, true, 'tagged in the room');
  s.db.prepare('UPDATE group_session_attendees SET rating = ? WHERE session_id = ? AND user_id = ?').run(8, sid, alicia);
  s.db.prepare('UPDATE group_session_attendees SET rating = ? WHERE session_id = ? AND user_id = ?').run(2, sid, d!.person.id);
  const ended = await director.patch(`/groups/sessions/${sid}`, { status: 'ended' });
  assert.equal(ended.status, 200, JSON.stringify(ended.body));
  const plain = (await director.get(`/groups/${g.id}`)).body.sessions[0];
  assert.deepEqual([plain.attended, plain.averageRating, plain.ratings], [1, 8, 1], 'real people only by default');
  const inc = (await director.get(`/groups/${g.id}`, INC)).body.sessions[0];
  assert.deepEqual([inc.attended, inc.averageRating, inc.ratings], [2, 5, 2], 'included when the Director asks');
  const asCoach = await coach.get(`/groups/${g.id}`, INC);
  assert.equal(asCoach.status, 200, 'staff see every group');
  assert.equal(asCoach.body.sessions[0].averageRating, 8, 'a coach asking for dummy data is ignored');
  // Ask the data's group figures follow the same rule.
  const viewer = loadViewer(s.db, createAuthSession(s.db, userId('director@dreamcoach.demo')))! as Viewer;
  const out = JSON.stringify(runTool({ db: s.db, viewer }, 'groups_overview', { group_id: g.id }));
  assert.ok(!/"averageRating":5\b/.test(out), 'the model is not given the average with the dummy in it');
});

test('orgs: member, dreamer and coach counts leave dummies out by default and count them when included', async () => {
  const org = (await admin.post('/admin/orgs', { name: 'Count check org' })).body;
  s.db.prepare('INSERT INTO org_members (org_id, user_id, created_at) VALUES (?, ?, ?)').run(org.id, userId('alicia@dreamcoach.demo'), new Date().toISOString());
  await addDummies(admin, { count: 2, orgIds: [org.id] });
  const pick = (list: any[]) => { const o = list.find((x) => x.id === org.id); return [o.members, o.dreamers]; };
  assert.deepEqual(pick((await director.get('/admin/orgs')).body), [1, 1]);
  assert.deepEqual(pick((await director.get('/admin/orgs', INC)).body), [3, 3]);
  const asCoach = await coach.get('/admin/orgs', INC);
  if (asCoach.status === 200) assert.deepEqual(pick(asCoach.body), [1, 1], 'a coach asking is ignored');
});

test('Ask the data’s time to answer a survey leaves a dummy’s late reply out by default', async () => {
  const org = (await admin.post('/admin/orgs', { name: 'Reply time org' })).body;
  s.db.prepare('INSERT INTO org_members (org_id, user_id, created_at) VALUES (?, ?, ?)').run(org.id, userId('alicia@dreamcoach.demo'), new Date().toISOString());
  const [d] = await addDummies(admin, { orgIds: [org.id] });
  const sv = (await director.post('/admin/surveys', { title: 'Reply time check', questions: [{ type: 'yes_no', prompt: 'Okay?' }] })).body;
  assert.equal((await director.post(`/admin/surveys/${sv.id}/send`, { orgIds: [org.id], views: ['dreamer'], includeDummy: true })).status, 200);
  const answer = async (c: Client) => { const q = (await c.get(`/surveys/${sv.id}`)).body.questions[0].id; assert.equal((await c.post(`/surveys/${sv.id}/submit`, { answers: { [q]: true } })).status, 200); };
  await answer(dreamer);
  const viewer = loadViewer(s.db, createAuthSession(s.db, userId('director@dreamcoach.demo')))! as Viewer;
  const times = (include: boolean) => withDummies(include, () => (runTool({ db: s.db, viewer }, 'survey_response_rates', {}) as any).forModel.acrossAllSurveys.timeToAnswerByOrg);
  const before = times(false);
  await answer(await as(s.base, d!.email, d!.password));
  const sentAt = s.db.prepare('SELECT sent_at FROM survey_recipients WHERE survey_id = ? AND user_id = ?').pluck().get(sv.id, d!.person.id) as string;
  s.db.prepare('UPDATE survey_recipients SET submitted_at = ? WHERE survey_id = ? AND user_id = ?').run(new Date(Date.parse(sentAt) + 40 * 86400000).toISOString(), sv.id, d!.person.id);
  assert.deepEqual(times(false), before, 'unchanged by default');
  assert.ok(!JSON.stringify(times(false)).includes(d!.person.name), 'nor named as anyone’s longest wait');
  assert.notDeepEqual(times(true), before, 'counted when dummy data is included');
});
