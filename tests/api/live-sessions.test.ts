import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client, allStrings, uniqueMarker, type TestServer } from './helpers.ts';
import { ensureAdmin } from '../../server/admin.ts';

let s: TestServer;
let priya: Client, maya: Client, director: Client, theo: Client, grace: Client, sam: Client, admin: Client;
const ids: Record<string, number> = {};
before(async () => {
  s = await startServer();
  const as = async (name: string) => { const c = new Client(s.base); ids[name] = (await c.login(`${name}@dreamcoach.demo`)).user.id; return c; };
  [priya, maya, director, theo, grace, sam] = await Promise.all(['priya', 'maya', 'director', 'theo', 'grace', 'sam'].map(as)) as [Client, Client, Client, Client, Client, Client];
  process.env.DC_ADMIN_EMAIL = 'admin@example.org';
  process.env.DC_ADMIN_PASSWORD = 'admin-pass-2026';
  ensureAdmin(s.db);
  admin = new Client(s.base);
  await admin.login('admin@example.org', 'admin-pass-2026');
});
after(async () => { await s.close(); });

const LOCKED_BODY = uniqueMarker();
const single = (extra: object = {}) => ({ kind: 'single', options: [{ id: 'a', label: 'Tea' }, { id: 'b', label: 'Coffee' }], ...extra });
/** A plan that exercises every part type: open content, a locked content part, polls of each kind, a wrap-up. */
const PLAN = [
  { id: 'in', type: 'checkin', title: '' },
  { id: 'talk', type: 'content', title: 'Talk', body: 'Open words', prompts: ['One', ' ', 'Two'], link: { url: 'https://example.org/read', label: '' } },
  { id: 'secret', type: 'content', title: 'Later', body: LOCKED_BODY, prompts: [`${LOCKED_BODY}-prompt`], link: { url: `https://example.org/${LOCKED_BODY}` }, startsLocked: true },
  { id: 'p1', type: 'poll', title: 'Tea or coffee?', poll: single({ showResults: 'after' }) },
  { id: 'p2', type: 'poll', title: 'Which fit?', startsLocked: false, poll: { kind: 'multi', options: [{ id: 'x', label: 'X' }, { id: 'y', label: 'Y' }, { id: 'z', label: 'Z' }], showResults: 'live', anonymous: false } },
  { id: 'p3', type: 'poll', title: 'How sure?', startsLocked: false, poll: { kind: 'scale', lowLabel: 'Not', highLabel: 'Very', showResults: 'never' } },
  { id: 'p4', type: 'poll', title: 'One word', startsLocked: false, poll: { kind: 'text', showResults: 'live' } },
  { id: 'out', type: 'wrapup', title: '' },
];

let n = 0;
/** A fresh group run by Priya with Theo and Grace as members, and a live session with both let in. */
async function room(flow: object[] = PLAN, admit = true) {
  const gid = (await priya.post('/groups', { name: `Live test ${++n}`, kind: 'circle', flow })).body.id as number;
  for (const who of ['theo', 'grace']) assert.equal((await priya.post(`/groups/${gid}/members`, { userId: ids[who] })).status, 200);
  const started = await priya.post(`/groups/${gid}/sessions`, {});
  assert.equal(started.status, 201);
  const sid = started.body.id as number;
  if (admit) for (const who of ['theo', 'grace']) assert.equal((await priya.patch(`/groups/sessions/${sid}/attendees/${ids[who]}`, { status: 'approved' })).status, 200);
  const url = `/groups/sessions/${sid}`;
  const see = async (c: Client) => (await c.get(url)).body;
  const part = (view: any, id: string) => view.flow.find((b: any) => b.id === id);
  return { gid, sid, url, see, part };
}
const err = (r: { status: number; body: any }) => [r.status, r.body.code, r.body.error];

test('plans: a personal library, ready-made plans, copies, validation and who may reach them', async () => {
  // Dreamers have no plans at all.
  for (const r of [await theo.get('/groups/plans'), await theo.post('/groups/plans', { name: 'x' }), await theo.get('/groups/plans/1'), await theo.patch('/groups/plans/1', { name: 'y' }), await theo.del('/groups/plans/1')]) {
    assert.deepEqual(err(r), [403, 'forbidden', 'Session plans are for coaches and Directors.']);
  }
  const lib = (await priya.get('/groups/plans')).body;
  assert.deepEqual(lib.plans, []);
  assert.deepEqual(lib.starters.map((x: any) => x.key), ['circle-classic', 'accelerator-sprint', 'quick-pulse']);
  assert.deepEqual(lib.starters[0].blocks.map((b: any) => b.type), ['checkin', 'poll', 'content', 'content', 'poll', 'content', 'wrapup']);
  assert.deepEqual((await maya.get('/groups/plans')).body.plans.map((p: any) => p.name).sort(), ['New year reset', 'Thursday circle (my version)'], 'the sample library');
  assert.deepEqual((await director.get('/groups/plans')).body.plans, [], 'a Director does not see coaches’ plans');

  // Blank, from a ready-made plan, and as a copy.
  assert.deepEqual(err(await priya.post('/groups/plans', {})), [400, 'invalid', 'Give the plan a name.']);
  const blank = await priya.post('/groups/plans', { name: '  My plan  ' });
  assert.equal(blank.status, 201);
  assert.deepEqual([blank.body.name, blank.body.parts, blank.body.polls, blank.body.blocks.map((b: any) => [b.type, b.title, b.startsLocked])], ['My plan', 2, 0, [['checkin', 'Check in', false], ['wrapup', 'Wrap up', true]]]);
  const fromStarter = (await priya.post('/groups/plans', { starter: 'quick-pulse' })).body;
  assert.deepEqual([fromStarter.name, fromStarter.parts, fromStarter.polls], ['Quick pulse (15 minutes)', 4, 2]);
  const starterIds = lib.starters[2].blocks.map((b: any) => b.id);
  assert.ok(fromStarter.blocks.every((b: any) => !starterIds.includes(b.id)), 'a copy gets its own ids');
  assert.deepEqual(err(await priya.post('/groups/plans', { starter: 'nope' })), [400, 'invalid', 'That ready-made plan no longer exists.']);
  const copy = (await priya.post('/groups/plans', { copyOf: fromStarter.id })).body;
  assert.equal(copy.name, 'Copy of Quick pulse (15 minutes)');
  assert.deepEqual(copy.blocks.map((b: any) => b.title), fromStarter.blocks.map((b: any) => b.title));
  assert.ok(copy.blocks.every((b: any, i: number) => b.id !== fromStarter.blocks[i].id));
  assert.equal((await priya.post('/groups/plans', { copyOf: fromStarter.id, starter: 'quick-pulse' })).status, 400);
  assert.deepEqual((await priya.get('/groups/plans')).body.plans.map((p: any) => p.id), [copy.id, fromStarter.id, blank.body.id], 'newest change first');

  // Nobody else reaches it: another coach, a Director, the other realm. All look like "not there".
  const mayaPlan = (await maya.get('/groups/plans')).body.plans[0];
  for (const c of [maya, director, admin]) {
    assert.deepEqual(err(await c.get(`/groups/plans/${copy.id}`)), [404, 'not_found', 'Plan not found.']);
    assert.equal((await c.patch(`/groups/plans/${copy.id}`, { name: 'Mine now' })).status, 404);
    assert.equal((await c.del(`/groups/plans/${copy.id}`)).status, 404);
    assert.equal((await c.post('/groups/plans', { copyOf: copy.id })).status, 404);
  }
  assert.equal((await priya.get(`/groups/plans/${mayaPlan.id}`)).status, 404);
  assert.deepEqual((await admin.get('/groups/plans')).body.plans, [], 'a real account has its own, empty library');
  assert.equal((await admin.get('/groups/plans')).body.starters.length, 3, 'ready-made plans are for everyone');
  const real = (await admin.post('/groups/plans', { name: 'Real plan' })).body;
  for (const c of [priya, director]) assert.equal((await c.get(`/groups/plans/${real.id}`)).status, 404, 'a sample account cannot read a real plan');

  // Rename, edit, delete.
  assert.deepEqual(err(await priya.patch(`/groups/plans/${copy.id}`, { name: '  ' })), [400, 'invalid', 'Give the plan a name.']);
  const edited = (await priya.patch(`/groups/plans/${copy.id}`, { name: 'Pulse two', description: 'Shorter.', blocks: PLAN })).body;
  assert.deepEqual([edited.name, edited.description, edited.parts, edited.polls], ['Pulse two', 'Shorter.', 8, 4]);
  const talk = edited.blocks[1];
  assert.deepEqual([talk.prompts, talk.link, talk.poll], [['One', 'Two'], { url: 'https://example.org/read', label: 'https://example.org/read' }, null]);
  assert.deepEqual(edited.blocks.map((b: any) => [b.id, b.title, b.startsLocked]), [['in', 'Check in', false], ['talk', 'Talk', false], ['secret', 'Later', true], ['p1', 'Tea or coffee?', true], ['p2', 'Which fit?', false], ['p3', 'How sure?', false], ['p4', 'One word', false], ['out', 'Wrap up', true]]);
  assert.deepEqual(edited.blocks[3].poll, { kind: 'single', options: [{ id: 'a', label: 'Tea' }, { id: 'b', label: 'Coffee' }], lowLabel: '', highLabel: '', showResults: 'after', anonymous: true });
  assert.deepEqual([edited.blocks[5].poll.lowLabel, edited.blocks[5].poll.options, edited.blocks[6].poll.showResults], ['Not', [], 'live']);
  assert.equal(JSON.stringify(edited).includes('"locked"') || JSON.stringify(edited).includes('"state"'), false, 'a plan carries no session state');

  // Every rule has its own sentence.
  const bad = async (blocks: object[]) => { const r = await priya.patch(`/groups/plans/${copy.id}`, { blocks }); assert.equal(r.status, 400); assert.equal(r.body.code, 'invalid'); return r.body.error; };
  const content = { type: 'content', title: 'T' };
  assert.equal(await bad([]), 'A plan needs at least one part.');
  assert.equal(await bad(Array.from({ length: 31 }, () => content)), 'A plan can have up to 30 parts.');
  assert.equal(await bad([{ type: 'checkin', title: '' }, { type: 'checkin', title: '' }]), 'A plan can have one check-in.');
  assert.equal(await bad([{ type: 'wrapup', title: '' }, { type: 'wrapup', title: '' }]), 'A plan can have one wrap-up.');
  assert.equal(await bad([{ type: 'content', title: ' ' }]), 'Give every part a title.');
  assert.equal(await bad([{ type: 'poll', title: '', poll: single() }]), 'Write the poll’s question.');
  assert.equal(await bad([{ ...content, link: { url: 'javascript:alert(1)' } }]), 'That link doesn’t look right. It should start with https://');
  assert.equal(await bad([{ type: 'poll', title: 'Q', poll: { kind: 'single', options: [{ label: 'Only' }, { label: ' ' }] } }]), 'Give the poll at least two answers to choose from.');
  assert.equal(await bad([{ type: 'poll', title: 'Q', poll: { kind: 'multi', options: Array.from({ length: 9 }, (_, i) => ({ label: `A${i}` })) } }]), 'A poll can have up to 8 answers.');
  assert.equal(await bad([{ type: 'poll', title: 'Q', poll: { kind: 'single', options: [{ label: 'Same' }, { label: 'same ' }] } }]), 'Two answers are the same.');
  assert.equal(await bad([{ type: 'poll', title: 'Q' }]), 'Choose what kind of poll this is.');
  assert.equal((await priya.patch(`/groups/plans/${copy.id}`, { blocks: [{ type: 'video', title: 'x' }] })).status, 400);
  assert.equal((await priya.get(`/groups/plans/${copy.id}`)).body.parts, 8, 'a refused edit changes nothing');
  // Ids: bad or repeated ones are replaced, option ids too.
  const reid = (await priya.patch(`/groups/plans/${copy.id}`, { blocks: [{ ...content, id: 'same' }, { ...content, id: 'same' }, { ...content, id: 'no spaces!' }, { type: 'poll', title: 'Q', poll: { kind: 'single', options: [{ id: 'o', label: 'A' }, { id: 'o', label: 'B' }] } }] })).body.blocks;
  assert.equal(new Set(reid.map((b: any) => b.id)).size, 4);
  assert.ok(reid.every((b: any) => /^[A-Za-z0-9_-]{1,24}$/.test(b.id)) && reid[0].id === 'same');
  assert.equal(new Set(reid[3].poll.options.map((o: any) => o.id)).size, 2);

  assert.deepEqual((await priya.del(`/groups/plans/${blank.body.id}`)).body, { ok: true });
  assert.equal((await priya.get(`/groups/plans/${blank.body.id}`)).status, 404);
  assert.equal((await priya.get('/groups/plans')).body.plans.length, 2);
  assert.equal((await priya.get('/groups/plans/abc')).status, 404);
});

test('starting from a plan copies it: the plan, the group and the session then change separately', async () => {
  const plan = (await priya.post('/groups/plans', { name: 'Run sheet', blocks: PLAN })).body;
  const gid = (await priya.post('/groups', { name: 'Plan starts', kind: 'accelerator' })).body.id;
  await priya.post(`/groups/${gid}/members`, { userId: ids.theo });
  const mayaPlan = (await maya.get('/groups/plans')).body.plans[0];
  assert.deepEqual(err(await priya.post(`/groups/${gid}/sessions`, { planId: mayaPlan.id })), [404, 'not_found', 'Plan not found.']);
  assert.deepEqual(err(await priya.post(`/groups/${gid}/sessions`, { starter: 'gone' })), [400, 'invalid', 'That ready-made plan no longer exists.']);
  assert.equal((await priya.post(`/groups/${gid}/sessions`, { planId: plan.id, starter: 'quick-pulse' })).status, 400);
  assert.equal((await theo.post(`/groups/${gid}/sessions`, { planId: plan.id })).status, 403);
  assert.equal((await maya.post(`/groups/${gid}/sessions`, { starter: 'quick-pulse' })).status, 403, 'another coach cannot start this group’s session');

  const live = (await priya.post(`/groups/${gid}/sessions`, { title: 'With my plan', planId: plan.id })).body;
  assert.deepEqual([live.title, live.plan, live.currentStep, live.currentBlockId], ['With my plan', { id: plan.id, name: 'Run sheet' }, 0, 'in']);
  assert.deepEqual(live.flow.map((b: any) => [b.id, b.locked, b.canOpen, b.poll?.state ?? null]), [['in', false, true, null], ['talk', false, true, null], ['secret', true, true, null], ['p1', true, true, 'ready'], ['p2', false, true, 'ready'], ['p3', false, true, 'ready'], ['p4', false, true, 'ready'], ['out', true, true, null]]);
  const url = `/groups/sessions/${live.id}`;
  // A Director who opens the session can run it, but the plan is not theirs.
  assert.deepEqual((await director.get(url)).body.plan, { id: null, name: 'Run sheet' });

  // Three copies, three lives.
  await priya.patch(`/groups/plans/${plan.id}`, { name: 'Run sheet v2', blocks: [{ type: 'content', title: 'Only this' }] });
  assert.equal((await priya.get(url)).body.flow.length, 8, 'editing the plan leaves the session alone');
  assert.deepEqual((await priya.get(url)).body.plan, { id: plan.id, name: 'Run sheet' }, 'the session remembers the name it started with');
  const cut = (await priya.patch(url, { flowRev: (await priya.get(url)).body.flowRev, flow: live.flow.slice(0, 3) })).body;
  assert.equal(cut.flow.length, 3);
  assert.equal((await priya.get(`/groups/plans/${plan.id}`)).body.parts, 1, 'editing the session leaves the plan alone');
  assert.equal((await priya.get(`/groups/${gid}`)).body.flow.length, 6, 'and the group’s usual plan');
  await priya.patch(url, { status: 'ended' });

  // A ready-made plan, and the group's usual plan.
  const pulse = (await priya.post(`/groups/${gid}/sessions`, { starter: 'quick-pulse' })).body;
  assert.deepEqual([pulse.title, pulse.plan, pulse.flow.length, pulse.flow[0].type, pulse.flow[0].locked], ['Session 2', { id: null, name: 'Quick pulse (15 minutes)' }, 4, 'poll', false]);
  await priya.patch(`/groups/sessions/${pulse.id}`, { status: 'ended' });
  const usual = (await priya.post(`/groups/${gid}/sessions`, {})).body;
  assert.deepEqual([usual.plan, usual.flow.map((b: any) => b.type)], [null, ['checkin', 'content', 'poll', 'content', 'content', 'wrapup']]);
  // Deleting the plan a session came from leaves the session whole.
  await priya.del(`/groups/plans/${plan.id}`);
  const after = (await priya.get(url)).body;
  assert.deepEqual([after.plan, after.flow.length], [{ id: null, name: 'Run sheet' }, 3]);
});

test('locks: a locked part reaches attendees as a title only, until the facilitator gets to it or unlocks it', async () => {
  const { url, sid, see, part } = await room();
  let mine = await see(theo);
  assert.deepEqual(mine.flow.map((b: any) => [b.id, b.locked, b.canOpen]), [['in', false, true], ['talk', false, true], ['secret', true, false], ['p1', true, false], ['p2', false, true], ['p3', false, true], ['p4', false, true], ['out', true, false]]);
  assert.deepEqual(part(mine, 'secret'), { id: 'secret', type: 'content', title: 'Later', body: '', startsLocked: true, prompts: [], link: null, locked: true, canOpen: false, poll: null });
  // A poll's title is its question, so a locked poll goes out under a plain name.
  assert.deepEqual([part(mine, 'p1').title, part(mine, 'p1').poll], ['Poll', null]);
  assert.ok(!allStrings(mine).some((x) => x.includes('Tea or coffee')), 'the question of a locked poll does not reach attendees');
  assert.equal(part(await see(priya), 'p1').title, 'Tea or coffee?');
  assert.ok(!allStrings(mine).some((x) => x.includes(LOCKED_BODY)), 'nothing of a locked part leaks');
  assert.ok(allStrings(await see(priya)).some((x) => x.includes(LOCKED_BODY)), 'the facilitator sees everything');
  assert.equal(part(mine, 'talk').body, 'Open words');

  // Dreamers cannot lock, unlock or move; another coach cannot even see the session.
  assert.deepEqual(err(await theo.post(`${url}/blocks/secret/lock`, { locked: false })), [403, 'forbidden', 'Only the facilitator runs the session.']);
  assert.equal((await theo.patch(url, { currentBlockId: 'secret' })).status, 403);
  assert.equal((await maya.post(`${url}/blocks/secret/lock`, { locked: false })).status, 404);
  assert.equal((await sam.post(`${url}/blocks/secret/lock`, { locked: false })).status, 404, 'not a member');

  // The group arrives: open, and it stays open after moving on.
  const moved = (await priya.patch(url, { currentBlockId: 'secret' })).body;
  assert.deepEqual([moved.currentStep, moved.currentBlockId, part(moved, 'secret').locked], [2, 'secret', false]);
  mine = await see(theo);
  assert.deepEqual([part(mine, 'secret').canOpen, part(mine, 'secret').body, part(mine, 'secret').prompts, part(mine, 'secret').link.url], [true, LOCKED_BODY, [`${LOCKED_BODY}-prompt`], `https://example.org/${LOCKED_BODY}`]);
  assert.deepEqual(err(await priya.post(`${url}/blocks/secret/lock`, { locked: true })), [400, 'invalid', 'The part the group is on is always open.']);
  await priya.patch(url, { currentBlockId: 'talk' });
  assert.equal(part(await see(theo), 'secret').canOpen, true);
  // Locked again by hand: closed again.
  assert.equal(part((await priya.post(`${url}/blocks/secret/lock`, { locked: true })).body, 'secret').locked, true);
  mine = await see(theo);
  assert.equal(part(mine, 'secret').canOpen, false);
  assert.ok(!allStrings(mine).some((x) => x.includes(LOCKED_BODY)));
  // Unlocked by hand without moving.
  await priya.post(`${url}/blocks/out/lock`, { locked: false });
  assert.equal(part(await see(theo), 'out').canOpen, true);
  assert.deepEqual(err(await priya.post(`${url}/blocks/nope/lock`, { locked: true })), [404, 'not_found', 'That part is no longer in this session.']);
  // The wrap-up and the check-in respect the lock while the session is live.
  await priya.post(`${url}/blocks/out/lock`, { locked: true });
  assert.deepEqual(err(await theo.post(`${url}/rating`, { value: 7 })), [403, 'locked', 'That part isn’t open yet.']);
  await priya.post(`${url}/blocks/in/lock`, { locked: true });
  assert.deepEqual(err(await theo.post(`${url}/checked-in`)), [403, 'locked', 'That part isn’t open yet.']);
  await priya.post(`${url}/blocks/in/lock`, { locked: false });
  assert.equal((await theo.post(`${url}/checked-in`)).body.me.checkedIn, true);
  // Ending opens the wrap-up for the record; parts that stayed locked stay locked.
  await priya.patch(url, { status: 'ended' });
  mine = await see(theo);
  assert.deepEqual([part(mine, 'out').canOpen, part(mine, 'secret').canOpen, part(mine, 'p1').canOpen], [true, false, false]);
  assert.equal((await theo.post(`${url}/rating`, { value: 7 })).body.me.rating, 7);
  assert.deepEqual(err(await priya.post(`${url}/blocks/secret/lock`, { locked: false })), [400, 'invalid', 'This session has ended.']);
  assert.equal(sid > 0, true);

  // A session with no wrap-up or check-in says so.
  const bare = await room([{ type: 'content', title: 'Just talk' }]);
  assert.deepEqual(err(await theo.post(`${bare.url}/rating`, { value: 7 })), [400, 'invalid', 'This session has no wrap-up.']);
  assert.deepEqual(err(await theo.post(`${bare.url}/checked-in`)), [400, 'invalid', 'This session has no check-in.']);
  // What a dreamer sees of the group's plan before any session: locked-from-start parts by title, polls without settings.
  const g = await room();
  const preview = (await theo.get(`/groups/${g.gid}`)).body.flow;
  assert.ok(!allStrings(preview).some((x) => x.includes(LOCKED_BODY)));
  assert.ok(preview.every((b: any) => b.poll === null));
  assert.equal(preview.find((b: any) => b.id === 'talk').body, 'Open words');
  assert.equal((await priya.get(`/groups/${g.gid}`)).body.flow.find((b: any) => b.id === 'p1').poll.kind, 'single');
});

test('positions: following, looking around, the group arriving, and being brought back', async () => {
  const { url, see, part } = await room(PLAN, false);
  // At the door nothing can be done, and nothing is shown.
  await theo.post(`${url}/join`);
  let mine = await see(theo);
  assert.deepEqual([mine.me.status, mine.me.following, mine.me.atBlockId, mine.flow, mine.currentBlockId, mine.currentStep], ['requested', false, null, [], null, 0]);
  assert.deepEqual(err(await theo.post(`${url}/position`, { blockId: 'talk' })), [403, 'forbidden', 'The facilitator has not let you in yet.']);
  await priya.patch(url, { currentBlockId: 'talk' });
  for (const who of ['theo', 'grace']) await priya.patch(`${url}/attendees/${ids[who]}`, { status: 'approved' });
  // Let in: on the facilitator's part, following.
  mine = await see(theo);
  assert.deepEqual([mine.me.following, mine.me.atBlockId, mine.me.broughtSeq, mine.currentBlockId, mine.currentStep], [true, 'talk', 0, 'talk', 1]);

  // Looking around: any open part, never a locked one, never one that is not there.
  mine = (await theo.post(`${url}/position`, { blockId: 'p2' })).body;
  assert.deepEqual([mine.me.following, mine.me.atBlockId, mine.currentBlockId], [false, 'p2', 'talk']);
  assert.deepEqual(err(await theo.post(`${url}/position`, { blockId: 'secret' })), [403, 'locked', 'That part isn’t open yet.']);
  assert.deepEqual(err(await theo.post(`${url}/position`, { blockId: 'nope' })), [400, 'invalid', 'That part is no longer in this session.']);
  assert.deepEqual(err(await priya.post(`${url}/position`, { blockId: 'p2' })), [400, 'invalid', 'You are running this session.']);
  assert.equal((await maya.post(`${url}/position`, { blockId: 'p2' })).status, 404);
  assert.equal((await sam.post(`${url}/position`, { blockId: 'p2' })).status, 404);
  assert.equal((await see(theo)).me.atBlockId, 'p2', 'a refused move changes nothing');

  // The facilitator sees where each person is; an attendee sees only themselves.
  let fac = await see(priya);
  const where = (v: any) => Object.fromEntries(v.attendees.map((a: any) => [a.name.split(' ')[0], [a.following, a.atBlockId]]));
  assert.deepEqual(where(fac), { Grace: [true, 'talk'], Theo: [false, 'p2'] });
  const graces = await see(grace);
  assert.deepEqual([graces.attendees, graces.notHere], [[], []]);
  assert.ok(!allStrings(graces).some((x) => x.includes('Theo')), 'no other attendee’s name in an attendee’s payload');

  // The facilitator moves: the follower moves, the one looking around stays.
  await priya.patch(url, { currentBlockId: 'p3' });
  assert.deepEqual(where(await see(priya)), { Grace: [true, 'p3'], Theo: [false, 'p2'] });
  assert.deepEqual([(await see(grace)).me.atBlockId, (await see(theo)).me.atBlockId], ['p3', 'p2']);
  // The facilitator arrives on the part someone is looking at: they are following again, without being "brought".
  await priya.patch(url, { currentBlockId: 'p2' });
  mine = await see(theo);
  assert.deepEqual([mine.me.following, mine.me.atBlockId, mine.me.broughtSeq], [true, 'p2', 0]);
  await priya.patch(url, { currentBlockId: 'p4' });
  assert.equal((await see(theo)).me.atBlockId, 'p4', 'and they keep following');
  // Opening the group's own part, or null, means following.
  await theo.post(`${url}/position`, { blockId: 'talk' });
  assert.equal((await theo.post(`${url}/position`, { blockId: 'p4' })).body.me.following, true);
  await theo.post(`${url}/position`, { blockId: 'talk' });
  assert.equal((await theo.post(`${url}/position`, { blockId: null })).body.me.following, true);

  // Bring one, bring everyone: only people who were away are told.
  await theo.post(`${url}/position`, { blockId: 'talk' });
  await grace.post(`${url}/position`, { blockId: 'p2' });
  assert.deepEqual(err(await theo.post(`${url}/bring`, {})), [403, 'forbidden', 'Only the facilitator runs the session.']);
  assert.deepEqual(err(await priya.post(`${url}/bring`, { userId: ids.sam })), [400, 'invalid', 'That person is not in the session.']);
  fac = (await priya.post(`${url}/bring`, { userId: ids.theo })).body;
  assert.deepEqual(where(fac), { Grace: [false, 'p2'], Theo: [true, 'p4'] });
  assert.deepEqual([(await see(theo)).me.broughtSeq, (await see(grace)).me.broughtSeq], [1, 0]);
  await priya.post(`${url}/bring`, {});
  assert.deepEqual(where(await see(priya)), { Grace: [true, 'p4'], Theo: [true, 'p4'] });
  assert.deepEqual([(await see(theo)).me.broughtSeq, (await see(grace)).me.broughtSeq], [1, 1], 'someone already with the group is not "brought"');
  // A Director can do the same for a coach's session.
  await theo.post(`${url}/position`, { blockId: 'talk' });
  assert.equal((await director.post(`${url}/bring`, {})).status, 200);
  assert.equal((await see(theo)).me.broughtSeq, 2);

  // Locking the part someone is on returns them; so does removing it.
  await theo.post(`${url}/position`, { blockId: 'talk' });
  await priya.post(`${url}/blocks/talk/lock`, { locked: true });
  mine = await see(theo);
  assert.deepEqual([mine.me.following, mine.me.atBlockId, mine.me.broughtSeq, part(mine, 'talk').canOpen], [true, 'p4', 2, false]);
  await theo.post(`${url}/position`, { blockId: 'p3' });
  fac = await see(priya);
  const without = (await priya.patch(url, { flowRev: (await priya.get(url)).body.flowRev, flow: fac.flow.filter((b: any) => b.id !== 'p3') })).body;
  assert.deepEqual([without.flow.length, without.currentBlockId, without.currentStep], [7, 'p4', 5], 'the facilitator stays on the same part by id');
  assert.deepEqual([(await see(theo)).me.following, (await see(theo)).me.atBlockId], [true, 'p4']);
  // Removing the part the group is on steps back to the part before it; what is still locked ahead stays locked.
  await theo.post(`${url}/position`, { blockId: 'p2' });
  const back = (await priya.patch(url, { flowRev: (await priya.get(url)).body.flowRev, flow: without.flow.filter((b: any) => b.id !== 'p4') })).body;
  assert.deepEqual([back.currentBlockId, part(back, 'out').locked], ['p2', true]);
  assert.deepEqual([(await see(theo)).me.following, part(await see(theo), 'out').canOpen], [true, false]);
  const dropped = (await priya.patch(url, { currentBlockId: 'out' })).body;
  // Someone removed from the session and let back in starts with the group again.
  await priya.patch(`${url}/attendees/${ids.theo}`, { status: 'declined' });
  assert.deepEqual([(await see(theo)).flow, (await see(theo)).me.following], [[], false]);
  await priya.patch(`${url}/attendees/${ids.theo}`, { status: 'approved' });
  assert.deepEqual([(await see(theo)).me.following, (await see(theo)).me.atBlockId], [true, 'out']);
  // After the end nobody moves on the server.
  await priya.patch(url, { status: 'ended' });
  assert.deepEqual(err(await theo.post(`${url}/position`, { blockId: 'in' })), [400, 'invalid', 'This session has ended.']);
  assert.deepEqual(err(await priya.post(`${url}/bring`, {})), [400, 'invalid', 'This session has ended.']);
  assert.equal((await priya.patch(url, { currentBlockId: 'in' })).body.currentBlockId, 'out', 'a move is ignored once the session has ended');
  assert.deepEqual(err(await priya.patch(url, { flowRev: (await priya.get(url)).body.flowRev, flow: dropped.flow.slice(0, 2) })), [400, 'invalid', 'This session has ended.']);
});

test('polls: open and close, one changeable answer each, and who sees what', async () => {
  const { url, see, part } = await room();
  const poll = async (c: Client, id: string) => part(await see(c), id).poll;
  const put = (c: Client, id: string, value: unknown) => c.put(`${url}/blocks/${id}/answer`, { value });

  // Nothing is accepted before the facilitator opens the poll; only the facilitator opens it.
  assert.deepEqual(err(await put(theo, 'p2', ['x'])), [400, 'poll_closed', 'This poll isn’t open right now.']);
  assert.deepEqual(err(await put(theo, 'p1', 'a')), [403, 'locked', 'That part isn’t open yet.']);
  assert.deepEqual(err(await theo.post(`${url}/blocks/p2/poll`, { action: 'open' })), [403, 'forbidden', 'Only the facilitator runs the session.']);
  assert.equal((await maya.post(`${url}/blocks/p2/poll`, { action: 'open' })).status, 404);
  assert.deepEqual(err(await priya.post(`${url}/blocks/talk/poll`, { action: 'open' })), [400, 'invalid', 'That part is not a poll.']);
  assert.equal((await priya.post(`${url}/blocks/nope/poll`, { action: 'open' })).status, 404);
  assert.equal((await priya.post(`${url}/blocks/p2/poll`, { action: 'explode' })).status, 400);
  assert.equal(part((await priya.post(`${url}/blocks/p2/poll`, { action: 'close' })).body, 'p2').poll.state, 'ready', 'closing a poll that is not open does nothing');
  // Opening unlocks the part without moving the group.
  let fac = (await priya.post(`${url}/blocks/p1/poll`, { action: 'open' })).body;
  assert.deepEqual([part(fac, 'p1').locked, part(fac, 'p1').poll.state, typeof part(fac, 'p1').poll.openedAt, fac.currentBlockId], [false, 'open', 'string', 'in']);
  for (const id of ['p2', 'p3', 'p4']) await priya.post(`${url}/blocks/${id}/poll`, { action: 'open' });
  assert.deepEqual(err(await put(priya, 'p1', 'a')), [400, 'invalid', 'You are running this session.']);
  assert.equal((await put(sam, 'p1', 'a')).status, 404);
  assert.equal((await put(theo, 'talk', 'a')).status, 400);
  assert.equal((await put(theo, 'nope', 'a')).status, 404);

  // Each kind takes its own kind of answer.
  for (const v of ['c', '', 3, ['a']]) assert.deepEqual(err(await put(theo, 'p1', v)), [400, 'invalid', 'Choose one of the answers.']);
  assert.deepEqual(err(await put(theo, 'p2', [])), [400, 'invalid', 'Choose at least one answer.']);
  assert.deepEqual(err(await put(theo, 'p2', 'x')), [400, 'invalid', 'Choose at least one answer.']);
  for (const v of [['x', 'nope'], ['x', 'x']]) assert.deepEqual(err(await put(theo, 'p2', v)), [400, 'invalid', 'Choose one of the answers.']);
  for (const v of [11, -1, 10.5, '7', ['7']]) assert.deepEqual(err(await put(theo, 'p3', v)), [400, 'invalid', 'Choose a number from 0 to 10.']);
  // One decimal, like every rating (#178); a second one is refused, never rounded.
  assert.deepEqual(err(await put(theo, 'p3', 2.55)), [400, 'invalid', 'Use at most one decimal, like 7.5.']);
  for (const v of ['   ', 4, []]) assert.deepEqual(err(await put(theo, 'p4', v)), [400, 'invalid', 'Write a few words first.']);
  assert.deepEqual(err(await put(theo, 'p4', 'x'.repeat(141))), [400, 'invalid', 'Keep it to 140 characters.']);
  assert.equal((await theo.put(`${url}/blocks/p1/answer`, {})).status, 400);
  assert.equal((await poll(priya, 'p1')).answered, 0, 'refused answers are not stored');

  // "after": nobody in the room sees results until the poll is closed. The facilitator always does, with names.
  let mine = part((await put(theo, 'p1', 'a')).body, 'p1').poll;
  assert.deepEqual([mine.myAnswer, mine.answered, mine.eligible, mine.results, mine.waitingOn, mine.state], ['a', 1, 2, null, [], 'open']);
  mine = part((await put(theo, 'p1', 'b')).body, 'p1').poll;
  assert.deepEqual([mine.myAnswer, mine.answered], ['b', 1], 'a second answer replaces the first');
  await put(grace, 'p1', 'b');
  let facPoll = await poll(priya, 'p1');
  assert.deepEqual([facPoll.answered, facPoll.eligible, facPoll.myAnswer, facPoll.waitingOn], [2, 2, null, []]);
  assert.deepEqual(facPoll.results.counts, [{ optionId: 'a', label: 'Tea', count: 0, names: [] }, { optionId: 'b', label: 'Coffee', count: 2, names: ['Grace Oyelaran', 'Theo Lindqvist'] }]);
  assert.deepEqual((await director.get(url)).body.flow.find((b: any) => b.id === 'p1').poll.results.counts[1].names, ['Grace Oyelaran', 'Theo Lindqvist'], 'Directors see names too');
  // Withdraw while open.
  mine = part((await grace.del(`${url}/blocks/p1/answer`)).body, 'p1').poll;
  assert.deepEqual([mine.myAnswer, mine.answered], [null, 1]);
  assert.deepEqual((await poll(priya, 'p1')).waitingOn, ['Grace Oyelaran']);
  assert.equal((await grace.del(`${url}/blocks/p1/answer`)).status, 200, 'taking back nothing is fine');
  await put(grace, 'p1', 'a');
  fac = (await priya.post(`${url}/blocks/p1/poll`, { action: 'close' })).body;
  assert.deepEqual([part(fac, 'p1').poll.state, typeof part(fac, 'p1').poll.closedAt], ['closed', 'string']);
  mine = await poll(theo, 'p1');
  assert.deepEqual(mine.results, { counts: [{ optionId: 'a', label: 'Tea', count: 1 }, { optionId: 'b', label: 'Coffee', count: 1 }], average: null, distribution: [], texts: [] }, 'closed: counts, and no names because it is anonymous');
  assert.deepEqual(err(await put(theo, 'p1', 'a')), [400, 'poll_closed', 'This poll isn’t open right now.']);
  assert.deepEqual(err(await theo.del(`${url}/blocks/p1/answer`)), [400, 'poll_closed', 'This poll isn’t open right now.']);
  const whole = await see(theo);
  assert.ok(!allStrings(whole).some((x) => x.includes('Grace')), 'an anonymous poll puts no other attendee’s name in the payload');
  assert.ok(!JSON.stringify(part(whole, 'p1')).includes('"names"'));

  // "live" with names: results once you have answered, with names.
  await put(theo, 'p2', ['z', 'x']);
  assert.deepEqual((await poll(theo, 'p2')).myAnswer, ['x', 'z'], 'kept in the poll’s own order');
  assert.equal((await poll(grace, 'p2')).results, null, 'not before you have answered');
  assert.equal((await poll(grace, 'p2')).answered, 1);
  await put(grace, 'p2', ['x']);
  assert.deepEqual((await poll(grace, 'p2')).results.counts, [{ optionId: 'x', label: 'X', count: 2, names: ['Grace Oyelaran', 'Theo Lindqvist'] }, { optionId: 'y', label: 'Y', count: 0, names: [] }, { optionId: 'z', label: 'Z', count: 1, names: ['Theo Lindqvist'] }]);
  await grace.del(`${url}/blocks/p2/answer`);
  assert.equal((await poll(grace, 'p2')).results, null, 'taking the answer back hides the live results again');
  await put(grace, 'p2', ['x']);

  // "never": only the facilitator, even after closing.
  await put(theo, 'p3', 7.5); await put(grace, 'p3', 0);
  assert.equal((await poll(theo, 'p3')).results, null);
  await priya.post(`${url}/blocks/p3/poll`, { action: 'close' });
  assert.deepEqual([(await poll(theo, 'p3')).results, (await poll(theo, 'p3')).myAnswer], [null, 7.5]);
  facPoll = await poll(priya, 'p3');
  // 7.5 sits in the 7 column (7 to 7.9); the average keeps its decimal.
  assert.deepEqual([facPoll.results.average, facPoll.results.distribution.length, facPoll.results.distribution[7], facPoll.results.distribution[0], facPoll.results.distribution[5]], [3.8, 11, { value: 7, count: 1, names: ['Theo Lindqvist'] }, { value: 0, count: 1, names: ['Grace Oyelaran'] }, { value: 5, count: 0, names: [] }]);

  // Short answers: the same word in any capitals counts once; without names nothing says who or in what order.
  await put(theo, 'p4', '  Hopeful ');
  await put(grace, 'p4', 'hopeful');
  assert.deepEqual((await poll(grace, 'p4')).results.texts, [{ text: 'Hopeful', count: 2 }]);
  await put(grace, 'p4', 'A new start');
  assert.deepEqual((await poll(theo, 'p4')).results.texts, [{ text: 'A new start', count: 1 }, { text: 'Hopeful', count: 1 }]);
  assert.deepEqual((await poll(priya, 'p4')).results.texts, [{ text: 'A new start', count: 1, names: ['Grace Oyelaran'] }, { text: 'Hopeful', count: 1, names: ['Theo Lindqvist'] }]);
  assert.equal((await put(theo, 'p4', 'é'.repeat(140))).status, 200);
  await put(theo, 'p4', 'Hopeful');

  // Someone taken out of the session keeps their answer in the result (see the test on leaving below).
  await priya.patch(`${url}/attendees/${ids.grace}`, { status: 'declined' });
  facPoll = await poll(priya, 'p4');
  assert.deepEqual([facPoll.answered, facPoll.eligible, facPoll.waitingOn, facPoll.results.texts], [2, 2, [], [{ text: 'A new start', count: 1, names: ['Grace Oyelaran'] }, { text: 'Hopeful', count: 1, names: ['Theo Lindqvist'] }]]);
  assert.deepEqual((await poll(theo, 'p4')).results.texts, [{ text: 'A new start', count: 1 }, { text: 'Hopeful', count: 1 }], 'the room’s result does not change when someone is taken out');
  assert.deepEqual([(await see(grace)).me.status, (await see(grace)).me.wasIn, (await see(grace)).flow], ['declined', true, []]);
  assert.deepEqual(err(await put(grace, 'p4', 'again')), [403, 'forbidden', 'The facilitator has not let you in yet.']);
  await priya.patch(`${url}/attendees/${ids.grace}`, { status: 'approved' });
  assert.deepEqual([(await poll(priya, 'p4')).answered, (await poll(priya, 'p4')).eligible], [2, 2]);

  // A poll that has been opened keeps its settings whatever an edit sends; its wording can still change.
  fac = await see(priya);
  const tampered = fac.flow.map((b: any) => (b.id === 'p1' ? { ...b, title: 'Tea or coffee, then?', poll: { kind: 'text', showResults: 'live', anonymous: false } } : b));
  fac = (await priya.patch(url, { flowRev: (await priya.get(url)).body.flowRev, flow: tampered })).body;
  assert.deepEqual([part(fac, 'p1').title, part(fac, 'p1').poll.kind, part(fac, 'p1').poll.showResults, part(fac, 'p1').poll.anonymous, part(fac, 'p1').poll.state, part(fac, 'p1').poll.answered], ['Tea or coffee, then?', 'single', 'after', true, 'closed', 2]);
  // Open again keeps the answers; clearing deletes them and lets the settings change.
  assert.equal(part((await priya.post(`${url}/blocks/p1/poll`, { action: 'open' })).body, 'p1').poll.answered, 2);
  fac = (await priya.post(`${url}/blocks/p1/poll`, { action: 'reset' })).body;
  assert.deepEqual([part(fac, 'p1').poll.state, part(fac, 'p1').poll.answered, part(fac, 'p1').poll.openedAt, part(fac, 'p1').poll.results.counts.map((c: any) => c.count)], ['ready', 0, null, [0, 0]]);
  assert.equal((await poll(theo, 'p1')).myAnswer, null);
  fac = (await priya.patch(url, { flowRev: (await priya.get(url)).body.flowRev, flow: fac.flow.map((b: any) => (b.id === 'p1' ? { ...b, poll: { kind: 'scale', showResults: 'live' } } : b)) })).body;
  assert.deepEqual([part(fac, 'p1').poll.kind, part(fac, 'p1').poll.showResults, part(fac, 'p1').poll.options], ['scale', 'live', []]);
  // Changing a part's type makes it a different part: the old one's answers go with it.
  fac = (await priya.patch(url, { flowRev: (await priya.get(url)).body.flowRev, deleteAnswers: true, flow: fac.flow.map((b: any) => (b.id === 'p3' ? { id: 'p3', type: 'content', title: 'Was a poll' } : b)) })).body;
  assert.ok(!fac.flow.some((b: any) => b.id === 'p3') && fac.flow.some((b: any) => b.title === 'Was a poll'));
  assert.equal((s.db.prepare('SELECT COUNT(*) AS n FROM group_poll_answers WHERE session_id = ? AND block_id = ?').get(fac.id, 'p3') as { n: number }).n, 0);

  // Ending closes what is open; the record keeps the results, for the facilitator and for those who attended.
  await priya.post(`${url}/blocks/p1/poll`, { action: 'open' });
  await put(theo, 'p1', 4);
  fac = (await priya.patch(url, { status: 'ended' })).body;
  assert.deepEqual(fac.flow.filter((b: any) => b.poll).map((b: any) => [b.id, b.poll.state]), [['p1', 'closed'], ['p2', 'closed'], ['p4', 'closed']]);
  assert.equal(part(fac, 'p1').poll.results.average, 4);
  mine = await poll(theo, 'p2');
  assert.deepEqual([mine.myAnswer, mine.results.counts[0].names], [['x', 'z'], ['Grace Oyelaran', 'Theo Lindqvist']]);
  assert.deepEqual(err(await put(theo, 'p2', ['y'])), [400, 'invalid', 'This session has ended.']);
  assert.deepEqual(err(await priya.post(`${url}/blocks/p2/poll`, { action: 'open' })), [400, 'invalid', 'This session has ended.']);
  // Reopening the session does not reopen its polls.
  fac = (await priya.patch(url, { status: 'live' })).body;
  assert.equal(part(fac, 'p2').poll.state, 'closed');
  // The other realm: the session is not there.
  for (const r of [await admin.get(url), await admin.post(`${url}/blocks/p2/poll`, { action: 'open' }), await admin.put(`${url}/blocks/p2/answer`, { value: ['x'] }), await admin.post(`${url}/bring`, {}), await admin.post(`${url}/quick-poll`, { title: 'Q', poll: { kind: 'text' } }), await admin.post(`${url}/save-plan`, { target: 'new' })]) assert.equal(r.status, 404);
  // Deleting the session's group removes the answers with it; deleting an answerer's account removes theirs.
  assert.ok((s.db.prepare('SELECT COUNT(*) AS n FROM group_poll_answers WHERE session_id = ?').get(fac.id) as { n: number }).n > 0);
  s.db.prepare('DELETE FROM groups WHERE id = ?').run(fac.group.id);
  assert.equal((s.db.prepare('SELECT COUNT(*) AS n FROM group_poll_answers WHERE session_id = ?').get(fac.id) as { n: number }).n, 0);
});

test('quick poll: added after the part the group is on, the group moves to it, and it is open', async () => {
  const { url, see, part } = await room();
  await priya.patch(url, { currentBlockId: 'talk' });
  await grace.post(`${url}/position`, { blockId: 'in' });
  assert.deepEqual(err(await theo.post(`${url}/quick-poll`, { title: 'Q', poll: { kind: 'text' } })), [403, 'forbidden', 'Only the facilitator runs the session.']);
  assert.deepEqual(err(await priya.post(`${url}/quick-poll`, { title: ' ', poll: { kind: 'text' } })), [400, 'invalid', 'Write the poll’s question.']);
  assert.deepEqual(err(await priya.post(`${url}/quick-poll`, { title: 'Q', poll: { kind: 'single', options: [{ label: 'One' }] } })), [400, 'invalid', 'Give the poll at least two answers to choose from.']);
  const fac = (await priya.post(`${url}/quick-poll`, { title: 'Ready to go on?', poll: { kind: 'scale', showResults: 'live' } })).body;
  assert.deepEqual([fac.flow.length, fac.currentStep, fac.flow[2].title, fac.flow[2].type, fac.flow[1].id, fac.flow[3].id], [9, 2, 'Ready to go on?', 'poll', 'talk', 'secret']);
  const q = fac.flow[2];
  assert.deepEqual([fac.currentBlockId, q.locked, q.startsLocked, q.poll.state, q.poll.kind, q.poll.showResults, q.poll.anonymous, typeof q.poll.openedAt], [q.id, false, false, 'open', 'scale', 'live', true, 'string']);
  // Followers are on it without doing anything; someone looking around stays where they are.
  assert.deepEqual([(await see(theo)).me.atBlockId, (await see(grace)).me.atBlockId], [q.id, 'in']);
  assert.equal(part((await theo.put(`${url}/blocks/${q.id}/answer`, { value: 7 })).body, q.id).poll.results.average, 7);
  assert.equal(part(await see(priya), q.id).poll.results.average, 7);
  // Up to thirty parts.
  const full = Array.from({ length: 30 }, (_, i) => ({ type: 'content', title: `Part ${i + 1}` }));
  const packed = await room(full);
  assert.deepEqual(err(await priya.post(`${packed.url}/quick-poll`, { title: 'Q', poll: { kind: 'text' } })), [400, 'invalid', 'A plan can have up to 30 parts.']);
  await priya.patch(url, { status: 'ended' });
  assert.deepEqual(err(await priya.post(`${url}/quick-poll`, { title: 'Q', poll: { kind: 'text' } })), [400, 'invalid', 'This session has ended.']);
});

test('save as a plan: a new plan, over the plan it came from, or as the group’s usual plan', async () => {
  const plan = (await priya.post('/groups/plans', { name: 'Source', blocks: PLAN.slice(0, 2) })).body;
  const gid = (await priya.post('/groups', { name: 'Savers', kind: 'circle', flow: PLAN })).body.id;
  await priya.post(`/groups/${gid}/members`, { userId: ids.theo });
  const live = (await priya.post(`/groups/${gid}/sessions`, { planId: plan.id })).body;
  const url = `/groups/sessions/${live.id}`;
  await priya.patch(`${url}/attendees/${ids.theo}`, { status: 'approved' });
  const q = (await priya.post(`${url}/quick-poll`, { title: 'Quick one', poll: { kind: 'text' } })).body;
  await theo.put(`${url}/blocks/${q.currentBlockId}/answer`, { value: 'SAVED-ANSWER' });
  assert.deepEqual(err(await theo.post(`${url}/save-plan`, { target: 'new', name: 'Mine' })), [403, 'forbidden', 'Only the facilitator runs the session.']);
  assert.equal((await maya.post(`${url}/save-plan`, { target: 'new', name: 'Mine' })).status, 404);
  assert.equal((await priya.post(`${url}/save-plan`, { target: 'everywhere' })).status, 400);

  // Over the plan it came from.
  const src = (await priya.post(`${url}/save-plan`, { target: 'source' })).body;
  assert.deepEqual([src.plan.id, src.plan.name, src.plan.parts, src.plan.polls, src.session.id], [plan.id, 'Source', 3, 1, live.id]);
  let saved = (await priya.get(`/groups/plans/${plan.id}`)).body;
  assert.deepEqual(saved.blocks.map((b: any) => b.title), ['Check in', 'Quick one', 'Talk']);
  assert.deepEqual(saved.blocks[1].poll, { kind: 'text', options: [], lowLabel: '', highLabel: '', showResults: 'after', anonymous: true });
  const raw = (s.db.prepare('SELECT blocks FROM session_plans WHERE id = ?').get(plan.id) as { blocks: string }).blocks;
  for (const word of ['locked', 'state', 'openedAt', 'closedAt', 'SAVED-ANSWER', 'canOpen', 'answered']) assert.ok(!raw.includes(`"${word}"`) && !raw.includes('SAVED-ANSWER'), `no ${word} in a saved plan`);
  // A new plan is a copy: the session still points at the plan it was started from.
  const made = (await priya.post(`${url}/save-plan`, { target: 'new', name: 'From tonight' })).body;
  assert.deepEqual([made.plan.name, made.plan.parts, made.session.plan], ['From tonight', 3, { id: plan.id, name: 'Source' }]);
  // Saving under a name already in the library never makes two plans that look the same.
  const again = (await priya.post(`${url}/save-plan`, { target: 'new', name: 'From tonight' })).body;
  assert.equal(again.plan.name, 'From tonight (2)');
  assert.equal((await priya.post(`${url}/save-plan`, { target: 'source' })).body.plan.id, plan.id, 'the plan it came from can still be replaced');
  assert.ok((await priya.get('/groups/plans')).body.plans.some((p: any) => p.id === made.plan.id));
  // With no name: the name the session carries. A Director saving gets it in their own library.
  const dir = (await director.post(`${url}/save-plan`, { target: 'new' })).body;
  assert.equal(dir.plan.name, 'Source');
  assert.deepEqual((await director.get('/groups/plans')).body.plans.map((p: any) => p.id), [dir.plan.id]);
  assert.equal((await priya.get(`/groups/plans/${dir.plan.id}`)).status, 404);
  assert.deepEqual(err(await director.post(`${url}/save-plan`, { target: 'source' })), [400, 'invalid', 'That plan is no longer in your library.'], 'the plan it came from is Priya’s, not the Director’s');
  // As the group's usual plan; works after the session has ended too.
  await priya.patch(url, { status: 'ended' });
  const grp = (await priya.post(`${url}/save-plan`, { target: 'group' })).body;
  assert.deepEqual([grp.plan, grp.session.status], [null, 'ended']);
  const usual = (await priya.get(`/groups/${gid}`)).body.flow;
  assert.deepEqual(usual.map((b: any) => b.title), ['Check in', 'Quick one', 'Talk']);
  assert.ok(!JSON.stringify(usual).includes('"state"'));
  // The plan it came from is gone.
  await priya.del(`/groups/plans/${plan.id}`);
  assert.deepEqual(err(await priya.post(`${url}/save-plan`, { target: 'source' })), [400, 'invalid', 'That plan is no longer in your library.']);
  assert.deepEqual((await priya.get(url)).body.plan, { id: null, name: 'Source' });
});

test('version: ?since= answers "unchanged" until something this viewer can see changes', async () => {
  const { url, see } = await room(PLAN, false);
  const since = async (c: Client, v: string) => (await c.get(`${url}?since=${v}`)).body;
  let fac = await see(priya);
  assert.match(fac.version, /^[0-9a-f]{16}$/);
  assert.deepEqual(await since(priya, fac.version), { unchanged: true, version: fac.version });
  assert.equal((await since(priya, 'stale')).id, fac.id, 'an unknown version gets the whole room');
  // A join request is something the facilitator sees.
  await theo.post(`${url}/join`);
  const next = await since(priya, fac.version);
  assert.ok(next.unchanged === undefined && next.version !== fac.version && next.attendees.length === 1);
  fac = next;
  const door = await see(theo);
  assert.deepEqual(await since(theo, door.version), { unchanged: true, version: door.version });
  await priya.patch(`${url}/attendees/${ids.theo}`, { status: 'approved' });
  await priya.patch(`${url}/attendees/${ids.grace}`, { status: 'approved' });
  const inside = await since(theo, door.version);
  assert.ok(inside.flow.length === 8 && inside.version !== door.version);
  // Another attendee looking around is nobody else's business: Theo's version stays; the facilitator's moves.
  let theos = await see(theo);
  fac = await see(priya);
  await grace.post(`${url}/position`, { blockId: 'talk' });
  assert.deepEqual(await since(theo, theos.version), { unchanged: true, version: theos.version });
  assert.equal((await since(priya, fac.version)).unchanged, undefined);
  // Another attendee's check-in mark and rating likewise.
  await grace.post(`${url}/checked-in`);
  assert.deepEqual(await since(theo, theos.version), { unchanged: true, version: theos.version });
  // The facilitator moving, locking or opening a poll is seen by everyone admitted.
  await priya.patch(url, { currentBlockId: 'talk' });
  assert.notEqual((await since(theo, theos.version)).version, theos.version);
  theos = await see(theo);
  await priya.post(`${url}/blocks/p3/poll`, { action: 'open' });
  assert.notEqual((await since(theo, theos.version)).version, theos.version);
  // An answer: the count everyone sees goes up, so versions move; the results stay hidden where they should.
  theos = await see(theo); fac = await see(priya);
  await grace.put(`${url}/blocks/p3/answer`, { value: 3 });
  const after = await since(theo, theos.version);
  assert.deepEqual([after.flow.find((b: any) => b.id === 'p3').poll.answered, after.flow.find((b: any) => b.id === 'p3').poll.results], [1, null]);
  assert.equal((await since(priya, fac.version)).unchanged, undefined);
  // Someone removed stops getting anything but the door; a non-member gets 404 whatever version they send.
  await priya.patch(`${url}/attendees/${ids.theo}`, { status: 'declined' });
  assert.deepEqual((await since(theo, after.version)).flow, []);
  assert.equal((await sam.get(`${url}?since=${after.version}`)).status, 404);
  assert.equal((await maya.get(`${url}?since=${fac.version}`)).status, 404);
});

test('check-in privacy still holds in the new room, and the sample session keeps its poll record', async () => {
  const { url, see } = await room();
  await theo.post('/auth/privacy/unlock', { password: 'dream2026' });
  await theo.post('/dreamers/me/check-ins', { ratings: [{ category: 'energy', value: 2, isPrivate: true, note: 'SECRET-LIVE-NOTE' }] });
  await theo.post(`${url}/checked-in`);
  await priya.post(`${url}/blocks/p4/poll`, { action: 'open' });
  await theo.put(`${url}/blocks/p4/answer`, { value: 'steady' });
  for (const c of [priya, director, grace]) {
    const view = await see(c);
    assert.ok(!JSON.stringify(view).includes('SECRET-LIVE-NOTE') && !JSON.stringify(view).includes('"energy"'));
  }
  assert.equal((await see(priya)).attendees.find((a: any) => a.name.startsWith('Theo')).checkedIn, true);

  // The seeded past session: polls closed, answers in the record for the facilitator; attendees see what was promised.
  const circle = (await maya.get('/groups')).body.find((g: any) => g.name === 'Thursday Dream Circle');
  const past = (await maya.get(`/groups/${circle.id}`)).body.sessions.find((x: any) => x.title === 'Circle 5');
  const record = (await maya.get(`/groups/sessions/${past.id}`)).body;
  assert.deepEqual([record.status, record.plan?.name, record.flow.length, record.currentStep, record.approvedCount, record.averageRating], ['ended', 'Thursday circle (my version)', 7, 6, 3, 9]);
  assert.equal(typeof record.plan.id, 'number');
  const arriving = record.flow.find((b: any) => b.id === 'arriving').poll;
  assert.deepEqual([arriving.state, arriving.answered, arriving.eligible, arriving.results.texts], ['closed', 3, 3, [{ text: 'hopeful', count: 2, names: ['Alicia Moreno', 'Grace Oyelaran'] }, { text: 'tired', count: 1, names: ['Marcus Bell'] }]]);
  assert.deepEqual(record.flow.find((b: any) => b.id === 'help').poll.results.counts.map((c: any) => [c.label, c.count]), [['Someone to check in with me', 1], ['A quiet hour to plan', 2], ['An introduction to someone', 0], ['Just time', 0]]);
  const alicia = new Client(s.base); await alicia.login('alicia@dreamcoach.demo');
  const hers = (await alicia.get(`/groups/sessions/${past.id}`)).body;
  assert.deepEqual([hers.flow.length, hers.flow.every((b: any) => b.canOpen), hers.me.rating], [7, true, 9]);
  assert.deepEqual(hers.flow.find((b: any) => b.id === 'arriving').poll.results.texts, [{ text: 'hopeful', count: 2 }, { text: 'tired', count: 1 }]);
  assert.ok(!allStrings(hers).some((x) => x.includes('Marcus') || x.includes('Grace')));
  // Owen is a member who was not there: no parts at all.
  const owen = new Client(s.base); await owen.login('owen@dreamcoach.demo');
  assert.deepEqual((await owen.get(`/groups/sessions/${past.id}`)).body.flow, []);
});

/* ---------- Rules added after review ---------- */

test('editing a session’s parts: an out-of-date copy is refused, and answers are deleted only when the facilitator says so', async () => {
  const { url, see, part } = await room();
  const stale = await see(director); // the Director opens "Edit" …
  assert.match(stale.flowRev, /^[0-9a-f]{12}$/);
  assert.equal((await see(theo)).flowRev, undefined, 'attendees get no revision');
  // … and meanwhile the facilitator asks a quick poll, which two people answer.
  const q = (await priya.post(`${url}/quick-poll`, { title: 'Ready?', poll: { kind: 'single', options: [{ label: 'Yes' }, { label: 'No' }] } })).body;
  const qid = q.currentBlockId as string;
  assert.notEqual(q.flowRev, stale.flowRev);
  assert.equal((await theo.put(`${url}/blocks/${qid}/answer`, { value: part(q, qid).poll.options[0].id })).status, 200);
  assert.equal((await grace.put(`${url}/blocks/${qid}/answer`, { value: part(q, qid).poll.options[1].id })).status, 200);
  const answers = () => (s.db.prepare('SELECT COUNT(*) AS n FROM group_poll_answers WHERE session_id = ? AND block_id = ?').get(q.id, qid) as { n: number }).n;

  // The Director's save is built on the old list: refused, nothing changes.
  const renamed = stale.flow.map((b: any) => (b.id === 'talk' ? { ...b, title: 'Talk (renamed)' } : b));
  const refused = await director.patch(url, { flow: renamed, flowRev: stale.flowRev });
  assert.deepEqual([refused.status, refused.body.code], [409, 'stale']);
  assert.match(refused.body.error, /changed while you were editing/);
  assert.deepEqual([(await director.patch(url, { flow: renamed })).status, (await director.patch(url, { flow: renamed })).body.code], [409, 'stale'], 'a save with no revision is refused too');
  let now = await see(priya);
  assert.deepEqual([now.currentBlockId, part(now, 'talk').title, part(now, 'secret').locked, answers()], [qid, 'Talk', true, 2]);
  assert.ok(!allStrings(await see(grace)).some((x) => x.includes(LOCKED_BODY)), 'the locked part is still locked for attendees');
  // Locks, moves and answers are not edits: the same revision still saves after them.
  await priya.post(`${url}/blocks/p2/lock`, { locked: true });
  assert.equal((await see(priya)).flowRev, now.flowRev);

  // Removing a poll that has answers needs a clear yes.
  const without = now.flow.filter((b: any) => b.id !== qid);
  const warn = await priya.patch(url, { flow: without, flowRev: now.flowRev });
  assert.deepEqual([warn.status, warn.body.code, warn.body.error], [409, 'has_answers', '“Ready?” has 2 answers. Removing it deletes those answers for good.']);
  assert.equal(answers(), 2);
  // A poll nobody answered goes without a question.
  now = (await priya.patch(url, { flow: now.flow.filter((b: any) => b.id !== 'p3'), flowRev: now.flowRev })).body;
  assert.ok(!now.flow.some((b: any) => b.id === 'p3'));
  // With the yes: the answers go, and the group steps back to the part before (never forward onto a locked one).
  const done = await priya.patch(url, { flow: now.flow.filter((b: any) => b.id !== qid), flowRev: now.flowRev, deleteAnswers: true });
  assert.deepEqual([done.status, done.body.currentBlockId, part(done.body, 'talk').locked, part(done.body, 'secret').locked, answers()], [200, 'in', false, true, 0]);
});

test('names on poll answers stay with the facilitator who ran the session (and Directors) when the group changes hands', async () => {
  const { gid, url, see, part } = await room();
  await priya.patch(url, { currentBlockId: 'p1' });
  for (const id of ['p1', 'p3']) await priya.post(`${url}/blocks/${id}/poll`, { action: 'open' });
  await theo.put(`${url}/blocks/p1/answer`, { value: 'a' });
  await grace.put(`${url}/blocks/p1/answer`, { value: 'b' });
  await theo.put(`${url}/blocks/p3/answer`, { value: 9 });
  await priya.post(`${url}/blocks/out/lock`, { locked: false });
  assert.equal((await theo.post(`${url}/rating`, { value: 7 })).status, 200);
  const mine = await see(priya);
  assert.deepEqual([mine.seesNames, mine.facilitator.name, part(mine, 'p1').poll.results.counts.map((c: any) => c.names)], [true, 'Priya Raman', [['Theo Lindqvist'], ['Grace Oyelaran']]]);
  assert.equal((await maya.get(url)).status, 404);

  // The Director hands the group to Maya.
  const mayaId = (await maya.get('/auth/me')).body.user.id;
  assert.equal((await director.patch(`/groups/${gid}`, { facilitatorUserId: mayaId })).status, 200);
  const hers = (await maya.get(url)).body;
  assert.deepEqual([hers.canManage, hers.seesNames, hers.facilitator.name], [true, false, 'Priya Raman'], 'the session still says who ran it');
  // p1 was anonymous: counts only. p3 was "never shown to the room": the average, no names. Nobody is listed as still to answer.
  assert.deepEqual(part(hers, 'p1').poll.results.counts, [{ optionId: 'a', label: 'Tea', count: 1 }, { optionId: 'b', label: 'Coffee', count: 1 }]);
  assert.deepEqual([part(hers, 'p3').poll.results.average, part(hers, 'p3').poll.results.distribution[9], part(hers, 'p3').poll.waitingOn], [9, { value: 9, count: 1 }, []]);
  assert.ok(!JSON.stringify(hers.flow).includes('Theo') && !JSON.stringify(hers.flow).includes('Grace'), 'no names anywhere in the polls');
  // The same for wrap-up ratings: the average and how many, not who rated what.
  assert.deepEqual([hers.averageRating, hers.ratingsGiven, hers.attendees.map((x: any) => [x.rating, x.ratingComment])], [7, 1, [[null, ''], [null, '']]]);
  assert.equal((await see(director)).attendees.find((x: any) => x.name === 'Theo Lindqvist').rating, 7);
  // Directors see names as before, and a session Maya starts herself is hers.
  assert.deepEqual(part(await see(director), 'p1').poll.results.counts.map((c: any) => c.names), [['Theo Lindqvist'], ['Grace Oyelaran']]);
  await maya.patch(url, { status: 'ended' });
  const next = (await maya.post(`/groups/${gid}/sessions`, {})).body;
  assert.deepEqual([next.seesNames, next.facilitator.name], [true, 'Maya Thompson']);
});

test('results can be hidden from the room at any time, never shown more widely than promised', async () => {
  const { url, part } = await room();
  await priya.post(`${url}/blocks/p4/poll`, { action: 'open' });
  await theo.put(`${url}/blocks/p4/answer`, { value: 'Hopeful' });
  assert.ok(part((await theo.get(url)).body, 'p4').poll.results, 'live results, as promised');
  const hidden = (await priya.post(`${url}/blocks/p4/poll`, { action: 'hide' })).body;
  assert.deepEqual([part(hidden, 'p4').poll.showResults, part(hidden, 'p4').poll.state, part(hidden, 'p4').poll.answered], ['never', 'open', 1]);
  assert.deepEqual([part((await theo.get(url)).body, 'p4').poll.results, part((await theo.get(url)).body, 'p4').poll.myAnswer], [null, 'Hopeful']);
  await priya.post(`${url}/blocks/p4/poll`, { action: 'close' });
  assert.equal(part((await theo.get(url)).body, 'p4').poll.results, null);
  // An edit cannot turn them back on while the poll holds answers.
  const fac = (await priya.get(url)).body;
  const tried = (await priya.patch(url, { flowRev: fac.flowRev, flow: fac.flow.map((b: any) => (b.id === 'p4' ? { ...b, poll: { ...b.poll, showResults: 'live', anonymous: false } } : b)) })).body;
  assert.deepEqual([part(tried, 'p4').poll.showResults, part(tried, 'p4').poll.anonymous], ['never', true]);
  assert.equal((await theo.post(`${url}/blocks/p4/poll`, { action: 'hide' })).status, 403);
});

test('plan names: a new plan never takes a name that is already in the library', async () => {
  const a = (await priya.post('/groups/plans', { starter: 'quick-pulse', name: 'Naming test' })).body;
  const b = (await priya.post('/groups/plans', { starter: 'quick-pulse', name: 'Naming test' })).body;
  const c = (await priya.post('/groups/plans', { name: 'NAMING TEST' })).body;
  assert.deepEqual([a.name, b.name, c.name], ['Naming test', 'Naming test (2)', 'NAMING TEST (3)']);
  assert.deepEqual(err(await priya.patch(`/groups/plans/${b.id}`, { name: a.name })), [400, 'invalid', `You already have a plan called “${a.name}”. Give this one a different name.`]);
  assert.equal((await priya.patch(`/groups/plans/${b.id}`, { name: b.name, description: 'same name is fine' })).status, 200);
  // Another person's library is separate.
  const theirs = (await maya.post('/groups/plans', { name: 'Naming test' })).body;
  assert.equal(theirs.name, a.name);
  for (const p of [a, b, c]) await priya.del(`/groups/plans/${p.id}`);
  await maya.del(`/groups/plans/${theirs.id}`);
});
