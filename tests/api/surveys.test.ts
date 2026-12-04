import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer, Client, type TestServer } from './helpers.ts';
import { openDatabase } from '../../server/db.ts';

let s: TestServer;
let dir: Client;
before(async () => { s = await startServer(); dir = new Client(s.base); await dir.login('director@dreamcoach.demo'); });
after(async () => { await s.close(); });
const as = async (email: string) => { const c = new Client(s.base); await c.login(email); return c; };

test('an older database keeps its surveys and answers through the upgrade', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dc-')), 'old.db');
  let db = openDatabase(file);
  db.pragma('foreign_keys = OFF');
  db.exec(`DROP TABLE survey_questions;
    CREATE TABLE survey_questions (id INTEGER PRIMARY KEY, survey_id INTEGER NOT NULL REFERENCES surveys(id) ON DELETE CASCADE, position INTEGER NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('short_text','long_text','single_choice','multi_choice','scale','yes_no')), prompt TEXT NOT NULL, options TEXT NOT NULL DEFAULT '[]',
      low_label TEXT NOT NULL DEFAULT '', high_label TEXT NOT NULL DEFAULT '', required INTEGER NOT NULL DEFAULT 0);
    INSERT INTO users (id, email, password_hash, name, role, views) VALUES (1, 'a@b.c', 'x', 'A', 'director', '["director"]');
    INSERT INTO surveys (id, title, created_by, created_at, updated_at) VALUES (1, 'Old', 1, 'x', 'x');
    INSERT INTO survey_questions (id, survey_id, position, type, prompt) VALUES (7, 1, 0, 'scale', 'How?');
    INSERT INTO survey_answers (survey_id, question_id, user_id, value) VALUES (1, 7, 1, '8');`);
  db.close();
  db = openDatabase(file);
  const q = db.prepare('SELECT id, type, prompt, qkey FROM survey_questions').get();
  assert.deepEqual(q, { id: 7, type: 'scale', prompt: 'How?', qkey: 'q7' });
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM survey_answers').get() as { n: number }).n, 1);
  assert.deepEqual(db.pragma('foreign_key_check'), []);
  db.prepare(`INSERT INTO survey_questions (survey_id, position, type, prompt) VALUES (1, 1, 'stars', 'New type')`).run();
  db.prepare('DELETE FROM survey_questions WHERE id = 7').run();
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM survey_answers').get() as { n: number }).n, 0, 'answers still cascade with their question');
  db.close();
});

test('builder: sections, new types, other, ranges, show-if rules, settings', async () => {
  const made = await dir.post('/admin/surveys', {
    title: 'Deep survey', settings: { allowEdit: true, onePerPage: true, thankYou: 'Thanks a lot!', autoEnroll: true },
    questions: [
      { type: 'section', prompt: 'About your sessions', help: 'A few quick ones.' },
      { type: 'yes_no', prompt: 'Have you met your coach?', key: 'met', required: true },
      { type: 'stars', prompt: 'Rate your coach', required: true, showIf: { key: 'met', anyOf: ['Yes'] } },
      { type: 'single_choice', prompt: 'What got in the way?', options: ['Time', 'Unsure how'], allowOther: true, required: true, showIf: { key: 'met', anyOf: ['No', 'Bogus'] } },
      { type: 'scale', prompt: 'Confidence', min: 1, max: 5, lowLabel: 'Low', highLabel: 'High' },
      { type: 'multi_choice', prompt: 'Interests', options: ['Garden', 'Fitness'], allowOther: true },
      { type: 'number', prompt: 'Hours a week you can give' },
      { type: 'date', prompt: 'Best start date' },
      { type: 'short_text', prompt: 'Bad rule', showIf: { key: 'later', anyOf: ['x'] } },
    ],
  });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const sv = made.body;
  assert.equal(sv.questionCount, 8, 'sections are not counted as questions');
  assert.deepEqual(sv.settings, { allowEdit: true, onePerPage: true, thankYou: 'Thanks a lot!', closesAt: null, autoEnroll: true, countsForCredits: false });
  const [sec, met, stars, why, conf, , , , bad] = sv.questions;
  assert.equal(sec.required, false);
  assert.deepEqual([stars.min, stars.max], [1, 5]);
  assert.deepEqual(stars.showIf, { key: 'met', anyOf: ['Yes'] });
  assert.deepEqual(why.showIf, { key: 'met', anyOf: ['No'] }, 'unknown values are dropped from a rule');
  assert.deepEqual([conf.min, conf.max], [1, 5]);
  assert.equal(bad.showIf, null, 'a rule cannot point at a missing or later question');
  assert.equal((await dir.post('/admin/surveys', { title: 'x', questions: [{ type: 'section', prompt: 'Only a heading' }] })).status, 201);
  assert.equal((await dir.post('/admin/surveys', { title: 'x', questions: [{ type: 'essay', prompt: 'p' }] })).status, 400);

  const orgs = (await dir.get('/admin/orgs')).body;
  const cedar = orgs.find((o: any) => o.name === 'Cedar Court');
  await dir.post(`/admin/surveys/${sv.id}/send`, { orgIds: [cedar.id], views: ['dreamer'] });

  // Drafts: saved, resumed, and visible to the director only as "in progress".
  const darnell = await as('darnell@dreamcoach.demo');
  assert.equal((await darnell.put(`/surveys/${sv.id}/draft`, { answers: { [met.id]: true, [stars.id]: 9 } })).status, 200);
  let mine = (await darnell.get(`/surveys/${sv.id}`)).body;
  assert.deepEqual(mine.answers, { [met.id]: true }, 'invalid values are not kept in a draft');
  assert.equal(mine.inProgress, true);
  assert.equal(mine.onePerPage, true);
  let res = (await dir.get(`/admin/surveys/${sv.id}/results`)).body;
  assert.equal(res.responses, 0);
  assert.equal(res.inProgress, 1);
  assert.equal(res.questions[0].answered, 0, 'draft answers never count');

  // Conditional questions: required only when asked; answers to unasked questions are dropped.
  assert.equal((await darnell.post(`/surveys/${sv.id}/submit`, { answers: { [met.id]: true } })).status, 400, 'stars is required after Yes');
  const ok = await darnell.post(`/surveys/${sv.id}/submit`, { answers: { [met.id]: true, [stars.id]: 4, [why.id]: 'Time', [conf.id]: 5, [sv.questions[5].id]: ['Garden', 'Chess club'], [sv.questions[6].id]: 2.5, [sv.questions[7].id]: '2027-01-15', [bad.id]: 'x' } });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.answers[why.id], undefined, 'not asked, so not stored');
  assert.deepEqual(ok.body.answers[sv.questions[5].id], ['Garden', 'Chess club']);
  assert.equal((await darnell.post(`/surveys/${sv.id}/submit`, { answers: { [met.id]: true, [stars.id]: 4, [conf.id]: 6 } })).status, 200, 'out-of-range optional answers are ignored');
  // allowEdit: answers can be changed, replacing the old ones.
  const hana = await as('hana@dreamcoach.demo');
  await hana.post(`/surveys/${sv.id}/submit`, { answers: { [met.id]: false, [why.id]: 'My shifts changed' } });
  const again = await darnell.post(`/surveys/${sv.id}/submit`, { answers: { [met.id]: true, [stars.id]: 5, [sv.questions[6].id]: 4 } });
  assert.equal(again.status, 200);
  assert.equal(again.body.answers[conf.id], undefined);

  res = (await dir.get(`/admin/surveys/${sv.id}/results?compare=1`)).body;
  assert.equal(res.responses, 2);
  assert.equal(res.questions.length, 8);
  const byPrompt = (p: string) => res.questions.find((q: any) => q.question.prompt === p);
  assert.equal(byPrompt('Rate your coach').average, 5);
  assert.equal(byPrompt('Rate your coach').distribution.length, 5);
  assert.deepEqual(byPrompt('What got in the way?').counts, [{ option: 'Time', count: 0 }, { option: 'Unsure how', count: 0 }, { option: 'Other', count: 1 }]);
  assert.equal(byPrompt('What got in the way?').texts[0].text, 'My shifts changed');
  assert.equal(byPrompt('Hours a week you can give').average, 4);
  assert.equal(res.timeline.reduce((n: number, d: any) => n + d.count, 0), 2);
  assert.deepEqual(res.questions[0].groups, [], 'one org only: nothing to compare');
  const responses = (await dir.get(`/admin/surveys/${sv.id}/responses`)).body;
  assert.deepEqual(responses.map((r: any) => r.name).sort(), ['Darnell Price', 'Hana Sato']);
  assert.equal((await darnell.get(`/admin/surveys/${sv.id}/responses`)).status, 403);

  // autoEnroll: someone who joins the org later receives the open survey.
  const link = (await dir.post('/admin/invites', { orgId: cedar.id })).body;
  const newcomer = new Client(s.base);
  const joined = await newcomer.post(`/auth/invite/${link.token}/accept`, { name: 'New Neighbor', email: 'new@example.org', password: 'a-good-password' });
  assert.equal(joined.body.pendingSurveys, 1);
  // A closing time closes the survey by itself; reopening clears it.
  s.db.prepare('UPDATE surveys SET settings = ? WHERE id = ?').run(JSON.stringify({ ...sv.settings, closesAt: new Date(Date.now() - 1000).toISOString() }), sv.id);
  assert.equal((await newcomer.get('/surveys')).body.length, 0);
  assert.equal((await dir.get(`/admin/surveys/${sv.id}`)).body.status, 'closed');
  const reopened = await dir.patch(`/admin/surveys/${sv.id}`, { status: 'open' });
  assert.equal(reopened.body.status, 'open');
  assert.equal(reopened.body.settings.closesAt, null);
});

test('reporting: filters by org, role and date; org comparison; filtered export', async () => {
  const id = (await dir.get('/admin/surveys')).body.find((x: any) => x.title === 'Dream Series check-in').id;
  const all = (await dir.get(`/admin/surveys/${id}/results?compare=1`)).body;
  assert.equal(all.recipients, 11);
  const scale = all.questions[0];
  assert.equal(scale.groups.length, 3);
  assert.equal(scale.groups.reduce((n: number, g: any) => n + g.answered, 0), scale.answered);
  const orgs = (await dir.get('/admin/orgs')).body;
  const cedar = orgs.find((o: any) => o.name === 'Cedar Court');
  const one = (await dir.get(`/admin/surveys/${id}/results?orgId=${cedar.id}`)).body;
  assert.equal(one.recipients, 3);
  assert.ok(one.people.every((p: any) => p.orgName === 'Cedar Court'));
  assert.equal((await dir.get(`/admin/surveys/${id}/results?view=coach`)).body.recipients, 0);
  const future = (await dir.get(`/admin/surveys/${id}/results?from=${encodeURIComponent(new Date(Date.now() + 86400000).toISOString())}`)).body;
  assert.equal(future.responses, 0);
  const csv = await (await fetch(`${s.base}/api/admin/surveys/${id}/export.csv?orgId=${cedar.id}`, { headers: { cookie: dir.cookie } })).text();
  assert.equal(csv.trim().split('\r\n').length - 1, one.responses);
});

test('comparing surveys lines up shared questions and can follow one matched group', async () => {
  const list = (await dir.get('/admin/surveys')).body;
  const start = list.find((x: any) => x.title === 'Start of program survey');
  const mid = list.find((x: any) => x.title === 'Mid-program survey');
  const pulse = list.find((x: any) => x.title === 'Dream Series check-in');
  const cmp = (await dir.get(`/admin/surveys/compare?ids=${mid.id},${start.id},${pulse.id}`)).body;
  assert.deepEqual(cmp.surveys.map((x: any) => x.title), ['Start of program survey', 'Mid-program survey', 'Dream Series check-in'], 'oldest first');
  assert.equal(cmp.questions.length, 3);
  const conf = cmp.questions[0];
  assert.equal(conf.question.prompt, 'How confident are you that you can reach your dreams?');
  assert.equal(conf.points[2], null, 'not asked in the third survey');
  assert.ok(conf.points[1].average > conf.points[0].average);
  // The change is worked out from the unrounded averages, not from the two averages already rounded to one decimal.
  assert.equal(conf.change, Math.round((conf.points[1].exactAverage - conf.points[0].exactAverage) * 10) / 10);
  assert.equal(conf.points[0].average, Math.round(conf.points[0].exactAverage * 10) / 10);
  const agree = cmp.questions[1];
  assert.equal(agree.points[0].counts.reduce((n: number, c: any) => n + c.count, 0), agree.points[0].answered);
  assert.equal(cmp.notShared[2].prompts.length, 5);
  // Matched group: only people who answered both.
  const two = (await dir.get(`/admin/surveys/compare?ids=${start.id},${mid.id}&matched=1`)).body;
  assert.ok(two.matchedPeople > 0 && two.matchedPeople < 11);
  assert.equal(two.surveys[0].responses, two.matchedPeople);
  assert.equal(two.surveys[1].responses, two.matchedPeople);
  assert.equal(two.questions[0].points[0].answered, two.matchedPeople);
  // Wording that differs only in case or punctuation still matches; a different scale does not.
  const a = (await dir.post('/admin/surveys', { title: 'A', questions: [{ type: 'scale', prompt: 'How are you?' }, { type: 'scale', prompt: 'Range differs', min: 1, max: 5 }] })).body;
  const b = (await dir.post('/admin/surveys', { title: 'B', questions: [{ type: 'scale', prompt: 'how are you' }, { type: 'scale', prompt: 'Range differs' }] })).body;
  assert.equal((await dir.get(`/admin/surveys/compare?ids=${a.id},${b.id}`)).status, 400, 'drafts cannot be compared');
  for (const x of [a, b]) await dir.post(`/admin/surveys/${x.id}/send`, { orgIds: 'all', views: ['dreamer'] });
  const ab = (await dir.get(`/admin/surveys/compare?ids=${a.id},${b.id}`)).body;
  assert.deepEqual(ab.questions.map((x: any) => x.question.prompt), ['How are you?']);
  assert.equal((await dir.get(`/admin/surveys/compare?ids=${a.id}`)).status, 400);
  const coach = await as('maya@dreamcoach.demo');
  assert.equal((await coach.get(`/admin/surveys/compare?ids=${a.id},${b.id}`)).status, 403);
});

test('comparison and filters never single out people in an anonymous survey; matching is unicode-aware', async () => {
  const named = (await dir.post('/admin/surveys', { title: 'Named', questions: [{ type: 'scale', prompt: '你今天感觉如何？' }, { type: 'scale', prompt: '你对教练满意吗？' }, { type: 'single_choice', prompt: 'Mood', options: ['Good', 'Bad'] }] })).body;
  const anon = (await dir.post('/admin/surveys', { title: 'Anon', anonymous: true, questions: [{ type: 'scale', prompt: '你对教练满意吗？' }, { type: 'single_choice', prompt: 'mood!', options: ['good!', 'bad'], allowOther: true }] })).body;
  for (const x of [named, anon]) await dir.post(`/admin/surveys/${x.id}/send`, { orgIds: 'all', views: ['dreamer'] });
  const alicia = await as('alicia@dreamcoach.demo');
  await alicia.post(`/surveys/${named.id}/submit`, { answers: { [named.questions[0].id]: 1, [named.questions[1].id]: 9, [named.questions[2].id]: 'Good' } });
  for (const who of ['alicia', 'marcus', 'hana']) {
    const c = await as(`${who}@dreamcoach.demo`);
    await c.post(`/surveys/${anon.id}/submit`, { answers: { [anon.questions[0].id]: who === 'alicia' ? 2 : 8, [anon.questions[1].id]: who === 'alicia' ? 'Something else' : 'good!' } });
  }
  const cmp = (await dir.get(`/admin/surveys/compare?ids=${named.id},${anon.id}&matched=1`)).body;
  assert.equal(cmp.canMatch, false);
  assert.equal(cmp.matched, false, 'the matched group is refused when a survey is anonymous');
  assert.equal(cmp.matchedPeople, 0);
  assert.equal(cmp.surveys[1].responses, 3);
  // Non-Latin prompts match only their real counterpart.
  const satisfied = cmp.questions.find((q: any) => q.question.prompt === '你对教练满意吗？');
  assert.deepEqual(satisfied.points.map((p: any) => p.average), [9, 6]);
  assert.ok(!cmp.questions.some((q: any) => q.question.prompt === '你今天感觉如何？'));
  assert.deepEqual(cmp.notShared[0].prompts, ['你今天感觉如何？']);
  // Options line up by meaning, with "Other" kept when only one survey offers it.
  const mood = cmp.questions.find((q: any) => q.question.prompt === 'Mood');
  assert.deepEqual(mood.options, ['Good', 'Bad', 'Other']);
  assert.deepEqual(mood.points[1].counts.map((c: any) => [c.option, c.count]), [['Good', 2], ['Bad', 0], ['Other', 1]]);
  assert.deepEqual(mood.points[0].counts.map((c: any) => c.count), [1, 0, 0]);
  // Narrowing an anonymous survey to a small group withholds the answers (results and export).
  const orgs = (await dir.get('/admin/orgs')).body;
  const oak = orgs.find((o: any) => o.name === 'Oakwood Commons');
  const small = (await dir.get(`/admin/surveys/${anon.id}/results?orgId=${oak.id}`)).body;
  assert.equal(small.responses, 2);
  assert.equal(small.suppressed, true);
  assert.ok(small.questions.every((q: any) => q.answered === 0));
  const csvText = await (await fetch(`${s.base}/api/admin/surveys/${anon.id}/export.csv?orgId=${oak.id}`, { headers: { cookie: dir.cookie } })).text();
  assert.equal(csvText.trim().split('\r\n').length, 1);
  assert.equal((await dir.get(`/admin/surveys/${anon.id}/results`)).body.suppressed, false);
  assert.deepEqual((await dir.get(`/admin/surveys/${anon.id}/results?compare=1`)).body.questions[0].groups, [], 'no per-org breakdown of anonymous answers');
});
