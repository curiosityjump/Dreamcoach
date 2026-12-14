import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client, type TestServer } from './helpers.ts';

let s: TestServer;
before(async () => { s = await startServer(); });
after(async () => { await s.close(); });
const as = async (email: string) => { const c = new Client(s.base); await c.login(`${email}@dreamcoach.demo`); return c; };

test('groups: apply, accept, live session with approved joins, flow, check-in mark and wrap-up rating', async () => {
  const priya = await as('priya');
  const made = await priya.post('/groups', { name: 'Saturday Accelerator', kind: 'accelerator', description: 'Six weeks.' });
  assert.equal(made.status, 201);
  const gid = made.body.id;
  assert.deepEqual(made.body.flow.map((f: any) => f.type), ['checkin', 'content', 'poll', 'content', 'content', 'wrapup']);
  assert.equal(made.body.facilitator.name, 'Priya Raman');

  const theo = await as('theo'); const grace = await as('grace'); const sam = await as('sam');
  assert.equal((await theo.post('/groups', { name: 'x' })).status, 403);
  // Dreamers browse and apply.
  const seen = (await theo.get('/groups')).body.find((x: any) => x.id === gid);
  assert.deepEqual([seen.myStatus, seen.canManage, seen.pendingApplications], [null, false, 0]);
  assert.equal((await theo.post(`/groups/${gid}/apply`, { note: 'I want in.' })).body.myStatus, 'applied');
  await grace.post(`/groups/${gid}/apply`, {});
  await sam.post(`/groups/${gid}/apply`, {});
  assert.deepEqual((await theo.get(`/groups/${gid}`)).body.people, [], 'dreamers never see who else applied');
  let detail = (await priya.get(`/groups/${gid}`)).body;
  assert.equal(detail.pendingApplications, 3);
  assert.equal(detail.people.find((p: any) => p.name === 'Theo Lindqvist').note, 'I want in.');
  const uid = (n: string) => detail.people.find((p: any) => p.name.startsWith(n)).userId;
  // Another coach cannot decide; the facilitator and a Director can.
  const maya = await as('maya');
  assert.equal((await maya.patch(`/groups/${gid}/members/${uid('Theo')}`, { status: 'member' })).status, 403);
  await priya.patch(`/groups/${gid}/members/${uid('Theo')}`, { status: 'member' });
  await priya.patch(`/groups/${gid}/members/${uid('Grace')}`, { status: 'member' });
  await (await as('director')).patch(`/groups/${gid}/members/${uid('Sam')}`, { status: 'declined' });
  assert.equal((await sam.get('/groups')).body.find((x: any) => x.id === gid).myStatus, 'declined');

  // The facilitator edits the plan: parts are kept exactly as sent; a check-in and a wrap-up are optional, one of each at most.
  const flow = [{ id: 'x', type: 'content', title: 'Hot seat', body: 'One dream, ten minutes.' }, { id: 'wrapup', type: 'wrapup', title: 'Closing', body: '' }];
  detail = (await priya.patch(`/groups/${gid}`, { flow })).body;
  assert.deepEqual(detail.flow.map((f: any) => [f.type, f.title, f.startsLocked]), [['content', 'Hot seat', false], ['wrapup', 'Closing', true]]);
  const twoCheckins = await priya.patch(`/groups/${gid}`, { flow: [{ type: 'checkin', title: '' }, { type: 'checkin', title: '' }] });
  assert.deepEqual([twoCheckins.status, twoCheckins.body.error], [400, 'A plan can have one check-in.']);
  const untitled = await priya.patch(`/groups/${gid}`, { flow: [{ type: 'content', title: '  ' }] });
  assert.deepEqual([untitled.status, untitled.body.error], [400, 'Give every part a title.']);
  assert.equal((await priya.get(`/groups/${gid}`)).body.flow.length, 2, 'a refused edit changes nothing');
  detail = (await priya.patch(`/groups/${gid}`, { flow: [{ type: 'checkin', title: '' }, ...flow] })).body;
  assert.deepEqual(detail.flow.map((f: any) => [f.type, f.title]), [['checkin', 'Check in'], ['content', 'Hot seat'], ['wrapup', 'Closing']]);
  assert.deepEqual((await theo.get(`/groups/${gid}`)).body.flow.map((f: any) => [f.title, f.body]), [['Check in', ''], ['Hot seat', 'One dream, ten minutes.'], ['Closing', '']], 'a dreamer’s preview shows a locked part by title only');

  // Start: members see it is live; a non-member cannot reach it.
  assert.equal((await theo.post(`/groups/${gid}/sessions`, {})).status, 403);
  const live = (await priya.post(`/groups/${gid}/sessions`, {})).body;
  const sid = live.id;
  assert.equal((await priya.post(`/groups/${gid}/sessions`, {})).body.id, sid, 'one live session per group');
  assert.equal((await theo.get('/groups')).body.find((x: any) => x.id === gid).liveSessionId, sid);
  assert.equal((await sam.get('/groups')).body.find((x: any) => x.id === gid).liveSessionId, null);
  assert.equal((await sam.get(`/groups/sessions/${sid}`)).status, 404);
  assert.equal((await sam.post(`/groups/sessions/${sid}/join`)).status, 404);

  // Waiting at the door: no content yet, and nothing can be done until admitted.
  const waiting = (await theo.post(`/groups/sessions/${sid}/join`)).body;
  assert.deepEqual([waiting.me.status, waiting.flow.length, waiting.attendees.length], ['requested', 0, 0]);
  assert.equal((await theo.post(`/groups/sessions/${sid}/checked-in`)).status, 403);
  assert.equal((await theo.post(`/groups/sessions/${sid}/rating`, { value: 9 })).status, 403);
  await grace.post(`/groups/sessions/${sid}/join`);
  let room = (await priya.get(`/groups/sessions/${sid}`)).body;
  assert.deepEqual(room.attendees.map((a: any) => [a.name, a.status]), [['Grace Oyelaran', 'requested'], ['Theo Lindqvist', 'requested']]);
  assert.equal((await theo.patch(`/groups/sessions/${sid}/attendees/${uid('Theo')}`, { status: 'approved' })).status, 403, 'nobody admits themselves');
  await priya.patch(`/groups/sessions/${sid}/attendees/${uid('Theo')}`, { status: 'approved' });
  await priya.patch(`/groups/sessions/${sid}/attendees/${uid('Grace')}`, { status: 'declined' });
  assert.equal((await priya.patch(`/groups/sessions/${sid}/attendees/${uid('Sam')}`, { status: 'approved' })).status, 400, 'only members attend');
  const inRoom = (await theo.get(`/groups/sessions/${sid}`)).body;
  assert.deepEqual([inRoom.me.status, inRoom.flow.length, inRoom.currentStep, inRoom.approvedCount], ['approved', 3, 0, 1]);
  assert.deepEqual([inRoom.currentBlockId, inRoom.me.following, inRoom.me.atBlockId], [inRoom.flow[0].id, true, inRoom.flow[0].id], 'let in means with the group');
  assert.equal((await grace.get(`/groups/sessions/${sid}`)).body.flow.length, 0);

  // Step 1: the ordinary check-in, private if the dreamer wishes; the room only learns "checked in".
  await theo.post('/auth/privacy/unlock', { password: 'dream2026' });
  await theo.post('/dreamers/me/check-ins', { ratings: [{ category: 'energy', value: 2, isPrivate: true, note: 'SECRET-GROUP-NOTE' }] });
  await theo.post(`/groups/sessions/${sid}/checked-in`);
  room = (await priya.get(`/groups/sessions/${sid}`)).body;
  assert.equal(room.attendees.find((a: any) => a.name.startsWith('Theo')).checkedIn, true);
  assert.ok(!JSON.stringify(room).includes('SECRET-GROUP-NOTE') && !JSON.stringify(room).includes('"energy"'));
  // The facilitator moves through the flow and may change it mid-session.
  assert.equal((await theo.patch(`/groups/sessions/${sid}`, { currentStep: 2 })).status, 403);
  assert.equal((await priya.patch(`/groups/sessions/${sid}`, { currentStep: 1 })).body.currentStep, 1);
  // The wrap-up is locked until the group gets to it.
  const early = await theo.post(`/groups/sessions/${sid}/rating`, { value: 9 });
  assert.deepEqual([early.status, early.body.code], [403, 'locked']);
  const edited = (await priya.patch(`/groups/sessions/${sid}`, { flowRev: (await priya.get(`/groups/sessions/${sid}`)).body.flowRev, flow: [...room.flow.slice(0, 2), { id: 'new', type: 'content', title: 'Pairs', body: '' }, room.flow[2]], currentStep: 99 })).body;
  assert.deepEqual(edited.flow.map((f: any) => f.title), ['Check in', 'Hot seat', 'Pairs', 'Closing']);
  assert.equal(edited.currentStep, 3, 'the step is kept inside the flow');
  const gone = await priya.patch(`/groups/sessions/${sid}`, { flowRev: (await priya.get(`/groups/sessions/${sid}`)).body.flowRev, flow: edited.flow.filter((f: any) => f.id !== 'new') });
  assert.deepEqual(gone.body.flow.map((f: any) => f.title), ['Check in', 'Hot seat', 'Closing']);
  const missing = await priya.patch(`/groups/sessions/${sid}`, { currentBlockId: 'new' });
  assert.deepEqual([missing.status, missing.body.error], [400, 'That part is no longer in this session.']);
  assert.equal((await priya.get(`/groups/${gid}`)).body.flow.length, 3, 'editing a session leaves the group’s usual flow alone');
  // Wrap-up.
  assert.equal((await theo.post(`/groups/sessions/${sid}/rating`, { value: 11 })).status, 400);
  const rated = (await theo.post(`/groups/sessions/${sid}/rating`, { value: 9, comment: 'Worth it.' })).body;
  assert.deepEqual([rated.me.rating, rated.averageRating], [9, null], 'members see their own rating, not the average');
  const ended = (await priya.patch(`/groups/sessions/${sid}`, { status: 'ended' })).body;
  assert.deepEqual([ended.status, ended.averageRating, ended.approvedCount], ['ended', 9, 1]);
  assert.equal((await grace.post(`/groups/sessions/${sid}/join`)).status, 400);
  assert.equal((await theo.get('/groups')).body.find((x: any) => x.id === gid).liveSessionId, null);
  const history = (await priya.get(`/groups/${gid}`)).body.sessions;
  assert.deepEqual([history[0].attended, history[0].averageRating, history[0].ratings], [1, 9, 1]);
  assert.equal((await theo.get(`/groups/${gid}`)).body.sessions[0].averageRating, null);
  // A member sees their own part in a past session, can open it, and can still rate it for a few days.
  const mine = (await theo.get(`/groups/${gid}`)).body;
  assert.deepEqual(mine.sessions[0].mine, { attended: true, rating: 9, canRate: true });
  assert.equal(mine.myApplication.note, 'I want in.', 'a dreamer reads back their own application');
  assert.equal((await priya.get(`/groups/${gid}`)).body.myApplication, undefined);
  assert.equal((await theo.get(`/groups/sessions/${sid}`)).body.ratingOpen, true);
  assert.equal((await theo.post(`/groups/sessions/${sid}/rating`, { value: 8, comment: 'On reflection.' })).body.me.rating, 8);
  // One decimal, like every rating (#178): 8.5 is kept, 8.25 is refused.
  assert.equal((await theo.post(`/groups/sessions/${sid}/rating`, { value: 8.25 })).body.error ?? '', 'Use at most one decimal, like 7.5.');
  assert.equal((await theo.post(`/groups/sessions/${sid}/rating`, { value: 8.5, comment: 'On reflection.' })).body.me.rating, 8.5);
  assert.equal((await theo.post(`/groups/sessions/${sid}/rating`, { value: 8, comment: 'On reflection.' })).body.me.rating, 8);
  assert.equal((await priya.get(`/groups/${gid}`)).body.sessions[0].averageRating, 8);
  // Leaving, closing applications.
  await priya.patch(`/groups/${gid}`, { accepting: false });
  assert.equal((await sam.post(`/groups/${gid}/apply`, {})).status, 400);
  assert.equal((await theo.post(`/groups/${gid}/leave`)).status, 200);
  assert.equal((await theo.get(`/groups/sessions/${sid}`)).status, 404);
});

test('groups: sample data, org-limited groups, direct adds', async () => {
  const maya = await as('maya');
  const list = (await maya.get('/groups')).body;
  const circle = list.find((x: any) => x.name === 'Thursday Dream Circle');
  assert.deepEqual([circle.members, circle.pendingApplications, circle.canManage], [4, 1, true]);
  assert.equal(list.find((x: any) => x.kind === 'accelerator').canManage, false, 'a coach manages only the groups they facilitate');
  const dir = await as('director');
  const orgs = (await dir.get('/admin/orgs')).body;
  const cedar = orgs.find((o: any) => o.name === 'Cedar Court');
  const g = (await dir.post('/groups', { name: 'Cedar Circle', orgId: cedar.id, facilitatorUserId: circle.facilitator.id })).body;
  assert.equal(g.facilitator.name, 'Maya Thompson');
  assert.ok((await (await as('darnell')).get('/groups')).body.some((x: any) => x.id === g.id), 'visible to a dreamer in the org');
  const alicia = await as('alicia');
  assert.ok(!(await alicia.get('/groups')).body.some((x: any) => x.id === g.id), 'hidden from dreamers in other orgs');
  assert.equal((await alicia.post(`/groups/${g.id}/apply`, {})).status, 404);
  const cands = (await maya.get(`/groups/${g.id}/candidates`)).body;
  assert.deepEqual(cands.map((c: any) => c.name).sort(), ['Darnell Price', 'Hana Sato', 'Sam Whitaker']);
  assert.ok(cands.every((c: any) => typeof c.mine === 'boolean'), 'each candidate says whether the viewer coaches them');
  const added = (await maya.post(`/groups/${g.id}/members`, { userId: cands[0].userId })).body;
  assert.equal(added.members, 1);
});
