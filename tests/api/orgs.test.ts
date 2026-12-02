import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client, type TestServer } from './helpers.ts';
import { ensureAdmin } from '../../server/admin.ts';
import { resetAndSeed } from '../../server/seed.ts';

let s: TestServer;
let admin: Client;
/** The same account using its Admin view: platform work (orgs, passwords, Director and Admin views). */
let plat: Client;
before(async () => {
  s = await startServer();
  process.env.DC_ADMIN_EMAIL = 'admin@example.org';
  process.env.DC_ADMIN_PASSWORD = 'admin-pass-2026';
  ensureAdmin(s.db);
  admin = new Client(s.base);
  await admin.login('admin@example.org', 'admin-pass-2026');
  plat = new Client(s.base);
  await plat.login('admin@example.org', 'admin-pass-2026');
  assert.equal((await plat.post('/auth/view', { view: 'admin' })).body.user.role, 'admin');
});
after(async () => { await s.close(); });

async function demoDirector() { const c = new Client(s.base); await c.login('director@dreamcoach.demo'); return c; }

test('real and sample-data realms never see each other', async () => {
  const me = await admin.get('/auth/me');
  assert.equal(me.body.user.role, 'director');
  assert.equal(me.body.isDemo, false);
  assert.equal((await admin.get('/director/dreamers')).body.length, 0, 'a real director sees no sample dreamers');
  assert.equal((await admin.get('/director/overview')).body.totals.dreamers, 0);
  assert.equal((await admin.get('/dreamers/1/overview')).status, 404, 'sample dreamers are unreachable by id');
  assert.equal((await admin.get('/admin/people')).body.length, 1);
  assert.equal((await admin.get('/admin/orgs')).body.length, 0);
  const demo = await demoDirector();
  assert.equal((await demo.get('/director/dreamers')).body.length, 11);
  assert.equal((await demo.get('/admin/orgs')).body.length, 3);
  assert.ok(!(await demo.get('/admin/people')).body.some((p: any) => p.email === 'admin@example.org'));
  assert.ok(!(await new Client(s.base).get('/auth/demo-accounts')).body.some((p: any) => p.email === 'admin@example.org'), 'the demo picker lists sample accounts only');
});

test('orgs, invite links and sign-up: dreamer link, coach link, reroute, deactivate', async () => {
  const org = (await plat.post('/admin/orgs', { name: 'Union at 16th' })).body;
  assert.equal(org.name, 'Union at 16th');
  assert.equal((await plat.post('/admin/orgs', { name: 'union at 16th' })).status, 409);
  const link = (await admin.post('/admin/invites', { orgId: org.id, label: 'Residents' })).body;
  assert.deepEqual(link.views, ['dreamer']);
  assert.equal(link.blockedReason, null);

  const anon = new Client(s.base);
  const preview = await anon.get(`/auth/invite/${link.token}`);
  assert.deepEqual(preview.body, { valid: true, reason: null, orgName: 'Union at 16th', views: ['dreamer'] });
  assert.equal((await anon.post(`/auth/invite/${link.token}/accept`, { name: 'Rosa Diaz', email: 'rosa@example.org', password: 'short' })).status, 400);
  const joined = await anon.post(`/auth/invite/${link.token}/accept`, { name: 'Rosa Diaz', email: 'Rosa@Example.org', password: 'a-good-password' });
  assert.equal(joined.status, 201);
  assert.equal(joined.body.user.role, 'dreamer');
  assert.deepEqual(joined.body.views, ['dreamer']);
  assert.deepEqual(joined.body.orgs.map((o: any) => o.name), ['Union at 16th']);
  assert.equal(joined.body.isDemo, false);
  // The new dreamer has a working profile: an empty Dream Journal they can add to, and they can check in.
  const ov = await anon.get('/dreamers/me/overview');
  assert.equal(ov.status, 200);
  assert.equal(ov.body.snapshot.dreams.length, 0);
  const firstDream = await anon.post('/dreamers/me/dreams', { title: 'Open a flower stall' });
  assert.equal(firstDream.status, 201);
  assert.equal((await anon.post('/dreamers/me/check-ins', { progress: [{ dreamId: firstDream.body.id, value: 10 }] })).status, 201);
  assert.deepEqual((await anon.get('/dreamers/me/dreams')).body.map((d: any) => [d.title, d.progress, d.timeframe]), [['Open a flower stall', 10, 'someday']]);
  assert.equal((await anon.post('/dreamers/me/check-ins', { ratings: [{ category: 'energy', value: 6 }] })).status, 201);
  assert.equal((await anon.get('/admin/orgs')).status, 403);
  assert.equal((await new Client(s.base).post(`/auth/invite/${link.token}/accept`, { name: 'Dup', email: 'rosa@example.org', password: 'a-good-password' })).status, 409);

  // The director sees her under the org; the sample-data director does not.
  const rows = (await admin.get(`/director/dreamers?orgId=${org.id}`)).body;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].dreamer.name, 'Rosa Diaz');
  assert.deepEqual(rows[0].dreamer.orgs, [{ id: org.id, name: 'Union at 16th' }]);
  assert.equal((await (await demoDirector()).get(`/dreamers/${rows[0].dreamer.id}/overview`)).status, 404);

  // The same link is changed to grant coach status; a second link stays dreamer-only.
  const changed = (await admin.patch(`/admin/invites/${link.id}`, { views: ['coach'], label: 'Coaches' })).body;
  assert.deepEqual(changed.views, ['coach']);
  assert.equal(changed.token, link.token);
  const coach = new Client(s.base);
  const cj = await coach.post(`/auth/invite/${link.token}/accept`, { name: 'Cory Coach', email: 'cory@example.org', password: 'a-good-password' });
  assert.equal(cj.body.user.role, 'coach');
  assert.equal((await coach.get('/coach/dashboard')).status, 200);
  assert.equal((await coach.get('/dreamers/me/overview')).status, 404);
  const coachId = cj.body.user.id;
  const dreamerLink = (await admin.post('/admin/invites', { orgId: org.id, label: 'Residents', coachUserId: coachId })).body;
  const d2 = new Client(s.base);
  await d2.post(`/auth/invite/${dreamerLink.token}/accept`, { name: 'Sol Reyes', email: 'sol@example.org', password: 'a-good-password' });
  const dash = (await coach.get('/coach/dashboard')).body;
  assert.deepEqual(dash.caseload.map((c: any) => c.dreamer.name), ['Sol Reyes'], 'the link assigned the new dreamer to its coach');
  assert.deepEqual(dash.orgs.map((o: any) => o.name), ['Union at 16th']);

  // Reroute to another org, then deactivate.
  const org2 = (await plat.post('/admin/orgs', { name: 'Maple Row' })).body;
  const rerouted = (await admin.patch(`/admin/invites/${dreamerLink.id}`, { orgId: org2.id })).body;
  assert.equal(rerouted.org.name, 'Maple Row');
  assert.equal((await anon.get(`/auth/invite/${dreamerLink.token}`)).body.orgName, 'Maple Row');
  const off = (await admin.patch(`/admin/invites/${dreamerLink.id}`, { active: false })).body;
  assert.equal(off.blockedReason, 'inactive');
  assert.deepEqual((await anon.get(`/auth/invite/${dreamerLink.token}`)).body, { valid: false, reason: 'inactive', orgName: null, views: [] });
  assert.equal((await new Client(s.base).post(`/auth/invite/${dreamerLink.token}/accept`, { name: 'Late', email: 'late@example.org', password: 'a-good-password' })).status, 410);
  // A regenerated link gets a new address; the old one stops working.
  const regen = (await admin.patch(`/admin/invites/${dreamerLink.id}`, { active: true, regenerate: true })).body;
  assert.notEqual(regen.token, dreamerLink.token);
  assert.equal((await anon.get(`/auth/invite/${dreamerLink.token}`)).body.reason, 'not_found');
  // Use limits.
  const once = (await admin.post('/admin/invites', { orgId: org2.id, maxUses: 1 })).body;
  assert.equal((await new Client(s.base).post(`/auth/invite/${once.token}/accept`, { name: 'One', email: 'one@example.org', password: 'a-good-password' })).status, 201);
  assert.equal((await anon.get(`/auth/invite/${once.token}`)).body.reason, 'used_up');
  // An existing account joins another org through a link.
  const j = await anon.post(`/auth/invite/${regen.token}/join`);
  assert.deepEqual(j.body.orgs.map((o: any) => o.name).sort(), ['Maple Row', 'Union at 16th']);
  // Sample-data links cannot be used by real accounts.
  assert.equal((await anon.post('/auth/invite/demo-cedar-court-residents/join')).status, 410);
});

test('the director enables views for anyone; people switch between their views', async () => {
  const people = (await admin.get('/admin/people')).body;
  const rosa = people.find((p: any) => p.email === 'rosa@example.org');
  assert.deepEqual(rosa.views, ['dreamer']);
  const upd = await admin.patch(`/admin/people/${rosa.id}`, { views: ['dreamer', 'coach'] });
  assert.deepEqual(upd.body.views, ['dreamer', 'coach']);
  assert.equal(upd.body.landingView, 'dreamer');
  const c = new Client(s.base);
  const a = await c.login('rosa@example.org', 'a-good-password');
  assert.equal(a.user.role, 'dreamer');
  assert.deepEqual(a.views, ['dreamer', 'coach']);
  assert.equal((await c.get('/coach/dashboard')).status, 403, 'in the dreamer view, coach pages are closed');
  await c.post('/auth/privacy/unlock', { password: 'a-good-password' });
  const sw = await c.post('/auth/view', { view: 'coach' });
  assert.equal(sw.body.user.role, 'coach');
  assert.equal(sw.body.privateUnlocked, false, 'switching views hides private entries');
  assert.equal((await c.get('/coach/dashboard')).status, 200);
  assert.equal((await c.post('/auth/view', { view: 'director' })).status, 403);
  // Landing view, director view for self-protection rules.
  assert.equal((await admin.patch(`/admin/people/${rosa.id}`, { landingView: 'director' })).status, 400);
  const me = (await admin.get('/auth/me')).body.user.id;
  assert.equal((await plat.patch(`/admin/people/${me}`, { views: ['coach'] })).status, 400, 'a director cannot remove their own director view');
  // Granting the dreamer view to a coach creates their dreamer profile.
  const cory = people.find((p: any) => p.email === 'cory@example.org');
  const both = await admin.patch(`/admin/people/${cory.id}`, { views: ['dreamer', 'coach'], landingView: 'coach' });
  assert.ok(both.body.dreamerId);
  assert.equal(both.body.landingView, 'coach');
  // Removing the view takes effect on the person's next request.
  await admin.patch(`/admin/people/${rosa.id}`, { views: ['dreamer'] });
  assert.equal((await c.get('/coach/dashboard')).status, 403);
  assert.equal((await c.get('/auth/me')).body.user.role, 'dreamer');
  // Org membership and password reset.
  const orgs = (await admin.get('/admin/orgs')).body;
  const moved = await plat.patch(`/admin/people/${rosa.id}`, { orgIds: [orgs.find((o: any) => o.name === 'Maple Row').id], password: 'a-new-password-1' });
  assert.deepEqual(moved.body.orgs.map((o: any) => o.name), ['Maple Row']);
  assert.equal((await c.get('/auth/me')).status, 401, 'a password reset signs the person out everywhere');
  await new Client(s.base).login('rosa@example.org', 'a-new-password-1');
});

test('org filter narrows director metrics; sample data spans three orgs', async () => {
  const demo = await demoDirector();
  const orgs = (await demo.get('/admin/orgs')).body;
  assert.deepEqual(orgs.map((o: any) => [o.name, o.dreamers]), [['Cedar Court', 3], ['Home Office', 4], ['Oakwood Commons', 4]]);
  const cedar = orgs[0];
  const all = (await demo.get('/director/overview')).body;
  const one = (await demo.get(`/director/overview?orgId=${cedar.id}`)).body;
  assert.equal(all.totals.dreamers, 11);
  assert.equal(one.totals.dreamers, 3);
  assert.ok(one.totals.sessionsTotal < all.totals.sessionsTotal);
  assert.deepEqual(one.coaches.map((c: any) => c.coach.name).sort(), ['Daniel Okafor', 'Jordan Ellis']);
  assert.equal(one.coaches.reduce((n: number, c: any) => n + c.dreamers, 0), 3);
  assert.equal((await demo.get(`/director/dreamers?orgId=${cedar.id}`)).body.length, 3);
  // A coach with dreamers in two orgs can view them separately.
  const maya = new Client(s.base); await maya.login('maya@dreamcoach.demo');
  const dash = (await maya.get('/coach/dashboard')).body;
  assert.deepEqual(dash.orgs.map((o: any) => [o.name, o.dreamers]), [['Home Office', 2], ['Oakwood Commons', 3]]);
  const home = (await maya.get(`/coach/dashboard?orgId=${dash.orgs[0].id}`)).body;
  assert.deepEqual(home.caseload.map((c: any) => c.dreamer.name), ['Lena Hoffmann', 'Owen Fitzgerald']);
  assert.equal(home.stats.dreamers, 2);
});

test('surveys: build, send by org and view, answer, results, export, close', async () => {
  const orgs = (await admin.get('/admin/orgs')).body;
  const union = orgs.find((o: any) => o.name === 'Union at 16th');
  const created = await admin.post('/admin/surveys', {
    title: 'Welcome survey', description: 'Two minutes.',
    questions: [
      { type: 'scale', prompt: 'How welcome do you feel?', lowLabel: 'Not at all', highLabel: 'Completely', required: true },
      { type: 'single_choice', prompt: 'Best time to meet?', options: ['Morning', 'Evening', 'Morning'], required: true },
      { type: 'multi_choice', prompt: 'What interests you?', options: ['Garden', 'Fitness', 'Classes'] },
      { type: 'yes_no', prompt: 'Have you set your dreams yet?' },
      { type: 'long_text', prompt: 'Anything else?' },
    ],
  });
  assert.equal(created.status, 201);
  const sv = created.body;
  assert.equal(sv.status, 'draft');
  assert.deepEqual(sv.questions[1].options, ['Morning', 'Evening'], 'duplicate choices are merged');
  assert.equal((await admin.post('/admin/surveys', { title: 'x', questions: [{ type: 'single_choice', prompt: 'p', options: ['only'] }] })).status, 400);
  // Drafts are editable; nobody sees them.
  const edited = await admin.patch(`/admin/surveys/${sv.id}`, { title: 'Welcome to Dream Coach', questions: [...sv.questions.slice(0, 4), { ...sv.questions[4], prompt: 'Anything you want us to know?' }] });
  assert.equal(edited.body.questions.length, 5);
  assert.equal(edited.body.questions[4].id, sv.questions[4].id);
  const sol = new Client(s.base); await sol.login('sol@example.org', 'a-good-password');
  assert.equal((await sol.get('/surveys')).body.length, 0);
  assert.equal((await sol.get('/auth/me')).body.pendingSurveys, 0);
  // Audience preview, then send to dreamers of one org.
  assert.equal((await admin.post(`/admin/surveys/${sv.id}/audience`, { orgIds: [union.id], views: ['dreamer'] })).body.people, 2);
  const sent = await admin.post(`/admin/surveys/${sv.id}/send`, { orgIds: [union.id], views: ['dreamer'] });
  assert.equal(sent.body.status, 'open');
  assert.equal(sent.body.added, 2);
  assert.equal(sent.body.recipients, 2); // Sol and Cory (who also has the dreamer view); Rosa moved to Maple Row
  assert.equal((await admin.patch(`/admin/surveys/${sv.id}`, { questions: [] })).status, 400, 'questions lock after sending');
  // The recipient sees it and answers.
  assert.equal((await sol.get('/auth/me')).body.pendingSurveys, 1);
  const mine = (await sol.get('/surveys')).body;
  assert.equal(mine.length, 1);
  const detail = (await sol.get(`/surveys/${sv.id}`)).body;
  const [q1, q2, q3, q4, q5] = detail.questions;
  assert.equal((await sol.post(`/surveys/${sv.id}/submit`, { answers: { [q2.id]: 'Evening' } })).status, 400, 'required questions must be answered');
  assert.equal((await sol.post(`/surveys/${sv.id}/submit`, { answers: { [q1.id]: 11, [q2.id]: 'Evening' } })).status, 400);
  const done = await sol.post(`/surveys/${sv.id}/submit`, { answers: { [q1.id]: 9, [q2.id]: 'Evening', [q3.id]: ['Garden', 'Nope', 'Classes'], [q4.id]: false, [q5.id]: '=HYPERLINK("x") thanks' } });
  assert.equal(done.status, 200);
  assert.deepEqual(done.body.answers[q3.id], ['Garden', 'Classes']);
  assert.equal((await sol.post(`/surveys/${sv.id}/submit`, { answers: {} })).status, 400, 'one response per person');
  assert.equal((await sol.get('/auth/me')).body.pendingSurveys, 0);
  // Someone who was not sent the survey cannot open it.
  const cory = new Client(s.base); await cory.login('rosa@example.org', 'a-new-password-1');
  assert.equal((await cory.get(`/surveys/${sv.id}`)).status, 404);
  assert.equal((await cory.get(`/admin/surveys/${sv.id}/results`)).status, 403);
  // Results.
  const res = (await admin.get(`/admin/surveys/${sv.id}/results`)).body;
  assert.equal(res.recipients, 2);
  assert.equal(res.responses, 1);
  assert.equal(res.questions[0].average, 9);
  assert.deepEqual(res.questions[0].distribution[9], { value: 9, count: 1 });
  assert.deepEqual(res.questions[1].counts, [{ option: 'Morning', count: 0 }, { option: 'Evening', count: 1 }]);
  assert.deepEqual(res.questions[3].counts, [{ option: 'Yes', count: 0 }, { option: 'No', count: 1 }]);
  assert.equal(res.questions[4].texts[0].name, 'Sol Reyes');
  assert.equal(res.people.length, 2);
  const csv = await fetch(`${s.base}/api/admin/surveys/${sv.id}/export.csv`, { headers: { cookie: admin.cookie } });
  const text = await csv.text();
  assert.ok(text.includes('Sol Reyes') && text.includes('Garden; Classes'));
  assert.ok(text.includes(`"'=HYPERLINK`), 'formula-looking answers are neutralised in the export');
  // Send to more people later (coaches everywhere): only new recipients are added.
  const more = await admin.post(`/admin/surveys/${sv.id}/send`, { orgIds: 'all', views: ['dreamer', 'coach'] });
  assert.ok(more.body.added >= 1);
  assert.equal((await cory.get(`/surveys/${sv.id}`)).status, 200);
  // Close: pending recipients no longer see it; the answered one keeps their copy.
  await admin.patch(`/admin/surveys/${sv.id}`, { status: 'closed' });
  assert.equal((await cory.get('/surveys')).body.length, 0);
  assert.equal((await sol.get('/surveys')).body.length, 1);
  assert.equal((await cory.post(`/surveys/${sv.id}/submit`, { answers: {} })).status, 404);
  // Anonymous surveys never return names.
  const anon = (await admin.post('/admin/surveys', { title: 'Anonymous pulse', anonymous: true, questions: [{ type: 'long_text', prompt: 'Say anything', required: true }] })).body;
  await admin.post(`/admin/surveys/${anon.id}/send`, { orgIds: 'all', views: ['dreamer'] });
  const qid = (await sol.get(`/surveys/${anon.id}`)).body.questions[0].id;
  await sol.post(`/surveys/${anon.id}/submit`, { answers: { [qid]: 'Honest words' } });
  const ar = (await admin.get(`/admin/surveys/${anon.id}/results`)).body;
  assert.deepEqual(ar.people, []);
  assert.deepEqual(ar.questions[0].texts, [{ text: 'Honest words', name: null, orgName: ar.questions[0].texts[0].orgName }]);
  assert.ok(!JSON.stringify(ar).includes('Sol Reyes'));
  const acsv = await (await fetch(`${s.base}/api/admin/surveys/${anon.id}/export.csv`, { headers: { cookie: admin.cookie } })).text();
  assert.ok(!acsv.includes('Sol') && !acsv.includes('sol@'));
  // The sample-data director cannot see real surveys, and vice versa.
  const demo = await demoDirector();
  assert.equal((await demo.get(`/admin/surveys/${sv.id}`)).status, 404);
  assert.equal((await demo.get('/admin/surveys')).body.length, 3);
  assert.equal((await admin.get('/admin/surveys')).body.length, 2);
});

test('reseeding the demo data leaves real people, orgs and surveys alone', async () => {
  const before = { people: (await admin.get('/admin/people')).body.length, orgs: (await admin.get('/admin/orgs')).body.length, surveys: (await admin.get('/admin/surveys')).body.length };
  resetAndSeed(s.db);
  assert.equal((await admin.get('/auth/me')).status, 200, 'real sessions survive a demo reseed');
  assert.deepEqual({ people: (await admin.get('/admin/people')).body.length, orgs: (await admin.get('/admin/orgs')).body.length, surveys: (await admin.get('/admin/surveys')).body.length }, before);
  const sol = new Client(s.base); await sol.login('sol@example.org', 'a-good-password');
  assert.equal((await sol.get('/dreamers/me/overview')).status, 200);
  const demo = await demoDirector();
  assert.equal((await demo.get('/director/dreamers')).body.length, 11);
});
