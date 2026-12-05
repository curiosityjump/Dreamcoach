/**
 * A small hand-made programme in the REAL realm (is_demo = 0), next to the seeded sample data, with values chosen
 * so every expected figure in the insights tests can be worked out by hand. Fictional people only.
 */
import type { DB } from '../../server/db.ts';
import { ensureProgram } from '../../server/admin.ts';
import { hashPassword, createAuthSession, loadViewer, type Viewer } from '../../server/auth.ts';

export const FIXTURE_PASSWORD = 'fixture-pass-2026';
/**
 * Text marked private (or under an Only-me dream, or hidden with a private parent): the Director's own screens never
 * show it, so it must never reach the model or any result.
 */
export const PRIVATE_TEXT = [
  'PRIVATE-DREAM-SECRET', 'PRIVATE-JOURNAL-SECRET', 'PRIVATE-ACTION-SECRET', 'NOTE-ON-PRIVATE-RATING-SECRET', 'PRIVATE-NOTE-ON-SHARED-RATING-SECRET',
  'ONLY-ME-DREAM-NOTE-SECRET', 'PRIVATE-PROGRESS-NOTE-SECRET', 'PRIVATE-CHECKIN-REFLECTION-SECRET',
];
/**
 * The note Vee wrote with her application to the Accelerator (she is still waiting to be let in). A Director sees it on
 * the group page, so groups_overview (the group's applicants) and person_overview (about Vee) pass it on as her own
 * words (DECISIONS #172). Every other look-up must leave it out: carriesApplicationNote says which may carry it.
 */
export const APPLICATION_NOTE = 'APPLICATION-NOTE-FROM-VEE';
/** Whether a look-up may carry APPLICATION_NOTE: about the group's applicants, or about Vee herself (dreamer f.d[4]). */
export const carriesApplicationNote = (tool: string, input: unknown, f: { d: number[] }) =>
  tool === 'groups_overview' || (tool === 'person_overview' && (input as { dreamer_id?: number } | null)?.dreamer_id === f.d[4]);
/** The note the KPI's owner wrote beside each of their own values: shown on the KPI page, so kpi_values passes it on. */
export const KPI_OWN_NOTE = 'KPI-OWN-NOTE-SHARED';
/** Text people shared, which the Director sees on their own screens: the assistant may be given it. */
export const SHARED_TEXT = {
  reflection: 'SHARED-REFLECTION about the bakery', checkIn: 'CHECKIN-REFLECTION-SHARED', ratingNote: 'NOTE-ON-SHARED-RATING', action: 'SHARED-ACTION',
  sessionNote: 'COACH-SESSION-NOTE', ratingComment: 'RATING-COMMENT-SHARED', survey: 'SURVEY-TEXT-SHARED', other: 'OTHER-OPTION-SHARED', poll: 'POLL-TEXT-SHARED', about: 'ABOUT-SHARED',
};
/** Dream Credits text the Director sees on /director/credits (a request's own words, a drop note, a reason hidden from the dreamer). */
export const CREDIT_TEXT = { request: 'CREDIT-REQUEST-TEXT', dropNote: 'CREDIT-DROP-NOTE', reason: 'CREDIT-REASON-HIDDEN-FROM-THEM' };
export const DREAMER_NAMES = ['Zed Alphason', 'Yara Betancourt', 'Xan Gammage', 'Wilhelmina Deltoro', 'Vee Epsilonas'];

export interface Fixture {
  director: number; coach1: number; coach2: number;
  /** dreamer ids (dreamers.id) in the order of DREAMER_NAMES */
  d: number[]; users: number[];
  org1: number; org2: number; group: number; sessions: number[];
  surveyA: number; surveyB: number; kpi: number;
  directorEmail: string;
}

const t = (day: string, time = '15:00:00') => `${day}T${time}.000Z`;

export function buildFixture(db: DB): Fixture {
  const program = ensureProgram(db, false);
  const hash = hashPassword(FIXTURE_PASSWORD);
  let rid = 900_000_000;
  const next = () => ++rid;
  const user = (name: string, role: string, views: string[]) => Number(db.prepare('INSERT INTO users (email, password_hash, name, role, created_at, views, is_demo) VALUES (?, ?, ?, ?, ?, ?, 0)')
    .run(`${name.toLowerCase().replace(/[^a-z]+/g, '.')}@fixture.test`, hash, name, role, t('2026-01-01'), JSON.stringify(views)).lastInsertRowid);
  const director = user('Dana Fixture', 'director', ['director']);
  const coach1 = user('Ana Cruz', 'coach', ['coach']);
  const coach2 = user('Ben Diaz', 'coach', ['coach']);
  const users = DREAMER_NAMES.map((n) => user(n, 'dreamer', ['dreamer']));
  const d = users.map((u, i) => Number(db.prepare(`INSERT INTO dreamers (user_id, coach_user_id, program_id, status, joined_on, about) VALUES (?, ?, ?, 'active', '2026-01-05', 'ABOUT-SHARED')`).run(u, i < 3 ? coach1 : coach2, program).lastInsertRowid));

  const org = (name: string, members: number[]) => { const id = Number(db.prepare('INSERT INTO orgs (name, is_demo, created_at) VALUES (?, 0, ?)').run(name, t('2026-01-01')).lastInsertRowid); for (const u of members) db.prepare('INSERT INTO org_members (org_id, user_id, created_at) VALUES (?, ?, ?)').run(id, u, t('2026-01-01')); return id; };
  const org1 = org('Northside Fixture', users.slice(0, 4));
  const org2 = org('Southside Fixture', users.slice(4));

  // Satisfaction (shared unless said). day, value, private?
  const rate = (i: number, category: string, day: string, value: number, o: { priv?: boolean; source?: string; session?: number | null; checkIn?: number | null } = {}) => {
    const rid = next();
    db.prepare(`INSERT INTO ratings (id, dreamer_id, category, value, occurred_at, source, session_id, check_in_id, recorded_by, is_private, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(rid, d[i], category, value, t(day), o.source ?? 'session', o.session ?? null, o.checkIn ?? null, coach1, o.priv ? 1 : 0, t(day), t(day));
    return rid;
  };
  const zedFirst = rate(0, 'satisfaction', '2026-02-20', 4); rate(0, 'satisfaction', '2026-04-15', 6); rate(0, 'satisfaction', '2026-04-28', 7); rate(0, 'satisfaction', '2026-06-10', 9);
  rate(1, 'satisfaction', '2026-02-25', 5); rate(1, 'satisfaction', '2026-04-20', 5);
  const privateTen = rate(1, 'satisfaction', '2026-04-25', 10, { priv: true }); // private: must change nothing
  rate(2, 'satisfaction', '2026-03-10', 6); rate(2, 'satisfaction', '2026-04-30', 4);
  const sharedEight = rate(3, 'satisfaction', '2026-02-01', 8);

  // One-on-one sessions (completed), with a coach's notes the Director sees on the dreamer's page.
  const session = (i: number, day: string, status = 'completed') => Number(db.prepare(`INSERT INTO coaching_sessions (dreamer_id, coach_user_id, status, occurred_at, completed_at, notes, focus, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'COACH-SESSION-NOTE', 'Focus on the bakery', ?, ?)`)
    .run(d[i], coach1, status, t(day), status === 'completed' ? t(day, '16:00:00') : null, t(day), t(day)).lastInsertRowid);
  const s1 = session(0, '2026-03-20'); const s2 = session(0, '2026-05-05'); session(1, '2026-03-21'); session(0, '2026-06-01', 'in_progress');
  // CARE: a self check-in with all four areas (4, 6, 8, 6 = 6.0), a session with only three (ignored), a session with all four (8.0).
  const checkIn = Number(db.prepare('INSERT INTO check_ins (id, dreamer_id, occurred_at, created_by, created_at) VALUES (?, ?, ?, ?, ?)').run(next(), d[0], t('2026-03-05'), users[0], t('2026-03-05')).lastInsertRowid);
  (['contribution', 'alignment', 'relationships', 'energy'] as const).forEach((c, k) => rate(0, c, '2026-03-05', [4, 6, 8, 6][k]!, { source: 'self', checkIn }));
  (['contribution', 'alignment', 'relationships'] as const).forEach((c) => rate(0, c, '2026-03-20', 10, { session: s1 }));
  (['contribution', 'alignment', 'relationships', 'energy'] as const).forEach((c) => rate(0, c, '2026-05-05', 8, { session: s2 }));

  // Dreams of dreamer 0: two shared focus dreams, one shared dream out of focus, one Only-me dream.
  const dream = (title: string, focus: number, priv: number) => Number(db.prepare(`INSERT INTO dreams (dreamer_id, title, description, status, is_focus, is_private, sort_order, created_at, updated_at) VALUES (?, ?, '', 'active', ?, ?, 0, ?, ?)`).run(d[0], title, focus, priv, t('2026-01-10'), t('2026-01-10')).lastInsertRowid);
  const A = dream('Open a bakery', 1, 0); const B = dream('Run a 10k', 1, 0); const E = dream('Learn the cello', 0, 0); const C = dream('PRIVATE-DREAM-SECRET', 0, 1);
  const prog = (dreamId: number, day: string, value: number, priv = 0) => db.prepare(`INSERT INTO dream_progress (id, dreamer_id, dream_id, value, occurred_at, source, recorded_by, is_private, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'self', ?, ?, ?, ?)`).run(next(), d[0], dreamId, value, t(day), users[0], priv, t(day), t(day));
  prog(A, '2026-03-01', 20); prog(B, '2026-04-01', 40); prog(A, '2026-05-01', 60); prog(E, '2026-05-02', 90);
  const onlyMeProgress = prog(C, '2026-05-03', 100, 1).lastInsertRowid;
  const privateProgress = prog(B, '2026-05-04', 100, 1).lastInsertRowid; // a private update on a shared dream: ignored

  // Written entries: shared ones the Director reads on the dreamer's page, private ones nobody but the dreamer sees.
  const journal = (i: number, body: string, day: string, priv: number, o: { rating?: number | bigint; progress?: number | bigint; checkIn?: number; dream?: number; category?: string } = {}) =>
    db.prepare(`INSERT INTO journal_entries (id, dreamer_id, body, occurred_at, is_private, source, check_in_id, rating_id, progress_id, dream_id, category, author_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'self', ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(next(), d[i], body, t(day), priv, o.checkIn ?? null, o.rating ?? null, o.progress ?? null, o.dream ?? null, o.category ?? null, users[i], t(day), t(day));
  journal(0, 'SHARED-REFLECTION about the bakery', '2026-03-06', 0, { dream: A });
  journal(0, 'CHECKIN-REFLECTION-SHARED', '2026-03-05', 0, { checkIn });
  journal(0, 'PRIVATE-JOURNAL-SECRET', '2026-03-07', 1);
  journal(3, 'NOTE-ON-SHARED-RATING', '2026-02-01', 0, { rating: sharedEight, category: 'satisfaction' });
  journal(1, 'NOTE-ON-PRIVATE-RATING-SECRET', '2026-04-25', 0, { rating: privateTen, category: 'satisfaction' }); // shared itself, hidden with its private rating
  journal(0, 'PRIVATE-NOTE-ON-SHARED-RATING-SECRET', '2026-02-20', 1, { rating: zedFirst, category: 'satisfaction' }); // the rating stays shared, its note does not
  journal(0, 'ONLY-ME-DREAM-NOTE-SECRET', '2026-05-03', 1, { dream: C });
  journal(0, 'PRIVATE-PROGRESS-NOTE-SECRET', '2026-05-04', 1, { progress: privateProgress });
  void onlyMeProgress;
  // A check-in whose every entry is private: for staff it does not exist.
  const hiddenCheckIn = Number(db.prepare('INSERT INTO check_ins (id, dreamer_id, occurred_at, created_by, created_at) VALUES (?, ?, ?, ?, ?)').run(next(), d[1], t('2026-04-26'), users[1], t('2026-04-26')).lastInsertRowid);
  rate(1, 'energy', '2026-04-26', 2, { source: 'self', checkIn: hiddenCheckIn, priv: true });
  journal(1, 'PRIVATE-CHECKIN-REFLECTION-SECRET', '2026-04-26', 1, { checkIn: hiddenCheckIn });
  const action = (title: string, day: string, priv: number) => db.prepare(`INSERT INTO actions (id, dreamer_id, title, details, status, is_private, created_by, created_at, completed_at, updated_at) VALUES (?, ?, ?, ?, 'completed', ?, ?, ?, ?, ?)`).run(next(), d[0], title, title, priv, users[0], t('2026-03-01'), t(day), t(day));
  action('SHARED-ACTION', '2026-03-15', 0); action('SHARED-ACTION two', '2026-04-15', 0); action('PRIVATE-ACTION-SECRET', '2026-04-16', 1);

  // An Accelerator: four members who are dreamers, one coach as a member, one applicant. Three sessions.
  const group = Number(db.prepare(`INSERT INTO groups (name, kind, description, facilitator_user_id, accepting, flow, is_demo, created_at) VALUES ('Dream Accelerator: Fixture cohort', 'accelerator', 'A test group', ?, 0, '[]', 0, ?)`).run(coach1, t('2026-02-10')).lastInsertRowid);
  for (const u of [...users.slice(0, 4), coach2]) db.prepare(`INSERT INTO group_members (group_id, user_id, status, note, applied_at, decided_at) VALUES (?, ?, 'member', '', ?, ?)`).run(group, u, t('2026-02-11'), t('2026-02-12'));
  db.prepare(`INSERT INTO group_members (group_id, user_id, status, note, applied_at) VALUES (?, ?, 'applied', ?, ?)`).run(group, users[4], APPLICATION_NOTE, t('2026-02-11'));
  const flow = JSON.stringify([
    { id: 'intro', type: 'content', title: 'Welcome', body: '', startsLocked: false, locked: false },
    { id: 'word', type: 'poll', title: 'One word for today', startsLocked: true, locked: false, poll: { kind: 'text', options: [], showResults: 'after', anonymous: true, state: 'closed' } },
  ]);
  const gs = (title: string, day: string) => Number(db.prepare(`INSERT INTO group_sessions (group_id, title, status, flow, current_step, started_by, started_at, ended_at) VALUES (?, ?, 'ended', ?, 0, ?, ?, ?)`).run(group, title, flow, coach1, t(day, '18:00:00'), t(day, '19:00:00')).lastInsertRowid);
  const sessions = [gs('Kick-off', '2026-03-01'), gs('Midpoint', '2026-04-01'), gs('Finish line', '2026-05-01')];
  const attend = (sid: number, i: number, rating: number) => db.prepare(`INSERT INTO group_session_attendees (session_id, user_id, status, requested_at, decided_at, rating, rating_comment, rated_at, was_in) VALUES (?, ?, 'approved', ?, ?, ?, 'RATING-COMMENT-SHARED', ?, 1)`).run(sid, users[i], t('2026-03-01'), t('2026-03-01'), rating, null);
  attend(sessions[0]!, 0, 6); attend(sessions[0]!, 1, 8);
  attend(sessions[2]!, 0, 9); attend(sessions[2]!, 1, 7); attend(sessions[2]!, 2, 8);
  db.prepare(`INSERT INTO group_poll_answers (session_id, block_id, user_id, value, answered_at, updated_at) VALUES (?, 'word', ?, '"POLL-TEXT-SHARED"', ?, ?)`).run(sessions[0], users[0], t('2026-03-01'), t('2026-03-01'));

  // Two surveys asking the same "hope" question, before and after.
  const survey = (title: string, day: string) => Number(db.prepare(`INSERT INTO surveys (title, description, status, anonymous, is_demo, created_by, created_at, updated_at, sent_at, closed_at) VALUES (?, '', 'closed', 0, 0, ?, ?, ?, ?, ?)`).run(title, director, t(day), t(day), t(day), t(day, '23:00:00')).lastInsertRowid);
  const question = (sid: number, pos: number, type: string, prompt: string, options = '[]', config = '{}') => Number(db.prepare(`INSERT INTO survey_questions (survey_id, position, type, prompt, options, required, qkey, config) VALUES (?, ?, ?, ?, ?, 0, ?, ?)`).run(sid, pos, type, prompt, options, `k${pos}`, config).lastInsertRowid);
  const HOPE = 'How hopeful do you feel about your dreams?';
  const surveyA = survey('Fixture: before', '2026-02-01'); const surveyB = survey('Fixture: after', '2026-05-10');
  const qa = question(surveyA, 0, 'scale', HOPE, '[]', '{"min":0,"max":10}');
  const qb = question(surveyB, 0, 'scale', HOPE, '[]', '{"min":0,"max":10}');
  const qText = question(surveyB, 1, 'long_text', 'Anything else?');
  const qChoice = question(surveyB, 2, 'single_choice', 'Would you join again?', '["Yes","No"]', '{"allowOther":true}');
  const answer = (sid: number, qid: number, i: number, value: unknown, day: string) => {
    db.prepare('INSERT OR IGNORE INTO survey_recipients (survey_id, user_id, org_id, sent_at, submitted_at) VALUES (?, ?, ?, ?, ?)').run(sid, users[i], i < 4 ? org1 : org2, t(day), t(day, '18:00:00'));
    db.prepare('INSERT INTO survey_answers (survey_id, question_id, user_id, value) VALUES (?, ?, ?, ?)').run(sid, qid, users[i], JSON.stringify(value));
  };
  answer(surveyA, qa, 0, 3, '2026-02-02'); answer(surveyA, qa, 1, 5, '2026-02-02'); answer(surveyA, qa, 2, 7, '2026-02-03');
  answer(surveyB, qb, 0, 6, '2026-05-11'); answer(surveyB, qb, 1, 5, '2026-05-11'); answer(surveyB, qb, 3, 9, '2026-05-12');
  answer(surveyB, qText, 0, 'SURVEY-TEXT-SHARED', '2026-05-11');
  answer(surveyB, qChoice, 0, 'Yes', '2026-05-11'); answer(surveyB, qChoice, 1, 'OTHER-OPTION-SHARED', '2026-05-11');
  db.prepare('INSERT INTO survey_recipients (survey_id, user_id, org_id, sent_at) VALUES (?, ?, ?, ?)').run(surveyB, users[4], org2, t('2026-05-10'));

  // A coach's KPI: 3, 5, 7.
  const kpi = Number(db.prepare(`INSERT INTO kpis (user_id, role, name, description, unit, direction, target, cadence, created_by, created_at, updated_at) VALUES (?, 'coach', 'Fixture sessions held', '', 'sessions', 'up', 6, 'monthly', ?, ?, ?)`).run(coach1, coach1, t('2026-02-01'), t('2026-02-01')).lastInsertRowid);
  [['2026-03-01', 3], ['2026-04-01', 5], ['2026-05-01', 7]].forEach(([day, v]) => db.prepare(`INSERT INTO kpi_entries (kpi_id, value, note, occurred_at, source, created_by, created_at) VALUES (?, ?, '${KPI_OWN_NOTE}', ?, 'self', ?, ?)`).run(kpi, v, t(day as string), coach1, t(day as string)));

  // Dream Credits (the Director sees all of it on /director/credits, so dream_credits may read it): Zed has credits on
  // from February, a request waiting (its own words, linked to his Only-me dream, whose title must never come out) and
  // 50 added by hand with the reason hidden from him; Yara is in the programme with credits never on; Vee had credits
  // on, dropped in March (chose to leave) with credits turned off, and rejoined in May.
  const enrol = (u: number, o: { status?: string; started?: string; ended?: string | null; reason?: string | null; note?: string; on?: number; from?: string | null; onAt?: string | null; offAt?: string | null }) =>
    db.prepare(`INSERT INTO program_enrollments (user_id, program_id, status, started_on, ended_on, drop_reason, drop_note, credits_on, credits_from_month, credits_on_at, credits_off_at, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(u, program, o.status ?? 'enrolled', o.started ?? '2026-01-05', o.ended ?? null, o.reason ?? null, o.note ?? '', o.on ?? 0, o.from ?? null, o.onAt ?? null, o.offAt ?? null, director, t('2026-01-05'), t('2026-01-05'));
  enrol(users[0]!, { on: 1, from: '2026-02', onAt: t('2026-02-01') });
  enrol(users[1]!, {});
  enrol(users[4]!, { status: 'dropped', ended: '2026-03-15', reason: 'chose_to_leave', note: CREDIT_TEXT.dropNote, from: '2026-02', onAt: t('2026-02-01'), offAt: t('2026-03-15') });
  enrol(users[4]!, { started: '2026-05-01' });
  db.prepare(`INSERT INTO credit_adjustments (user_id, program_id, kind, amount, reason, reason_visible, created_by, created_at) VALUES (?, ?, 'add', 50, ?, 0, ?, ?)`).run(users[0], program, CREDIT_TEXT.reason, director, t('2026-06-02'));
  db.prepare(`INSERT INTO credit_requests (user_id, dream_text, dream_id, amount, board, status, created_at, month) VALUES (?, ?, ?, 100, 'not_willing', 'requested', ?, '2026-06')`).run(users[0], CREDIT_TEXT.request, C, t('2026-06-20'));

  return { director, coach1, coach2, d, users, org1, org2, group, sessions, surveyA, surveyB, kpi, directorEmail: 'dana.fixture@fixture.test' };
}

export function viewerFor(db: DB, userId: number): Viewer {
  return loadViewer(db, createAuthSession(db, userId))!;
}
