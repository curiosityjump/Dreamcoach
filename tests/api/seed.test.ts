import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../server/db.ts';
import { resetAndSeed } from '../../server/seed.ts';
import { ledgerFor } from '../../server/credits.ts';
import { MONTHLY_WITHDRAWAL_LIMIT, programMonths, type CreditLedger } from '../../shared/credits.ts';
import { addMonths, lastDayOfMonth, monthOfInstant } from '../../shared/zone.ts';

interface Word { body: string; created_at: string; dream_id: number; progress_id: number | null; point_at: string | null; value: number | null; occurred_at: string | null }
interface Step { title: string; created_at: string; completed_at: string | null; archived_at: string | null }

test('the demo dreamers’ words about a dream never run ahead of its steps', () => {
  const db = openDatabase(':memory:');
  try {
    resetAndSeed(db);
    // Every word tagged to a dream, with the moment the progress value it sits on was recorded (a session's end).
    const words = db.prepare(
      `SELECT j.body, j.created_at, j.dream_id, j.progress_id, COALESCE(s.completed_at, p.occurred_at) AS point_at, p.value, p.occurred_at
         FROM journal_entries j LEFT JOIN dream_progress p ON p.id = j.progress_id LEFT JOIN coaching_sessions s ON s.id = p.session_id
        WHERE j.dream_id IS NOT NULL`,
    ).all() as Word[];
    const steps = db.prepare('SELECT title, created_at, completed_at, archived_at FROM actions WHERE dream_id = ?');
    const previous = db.prepare('SELECT value FROM dream_progress WHERE dream_id = ? AND occurred_at < ? ORDER BY occurred_at DESC LIMIT 1');
    const t = (iso: string) => Date.parse(iso);
    const doneBefore = (w: Word, title: string) => {
      const step = (steps.all(w.dream_id) as Step[]).find((s) => s.title === title);
      assert.ok(step?.completed_at, `“${w.body}” needs “${title}” done, but it is ${step ? 'not done' : 'not a step'}`);
      assert.ok(t(step.completed_at) <= Math.min(t(w.created_at), w.point_at ? t(w.point_at) : Infinity), `“${w.body}” was written before “${title}” was done`);
      return step;
    };
    let stepNotes = 0;
    for (const w of words) {
      const m = /^(.*) — (done\.|done, and it moved this one along\.|done\. On to the next step\.|finally done\.)$/.exec(w.body);
      if (!m) continue;
      stepNotes++;
      const step = doneBefore(w, m[1]!);
      if (m[2]!.includes('moved this one along')) {
        const was = previous.get(w.dream_id, w.occurred_at) as { value: number } | undefined;
        assert.ok(was && w.value! > was.value, `“${w.body}” sits beside a value that did not rise (${was?.value} → ${w.value})`);
      }
      if (m[2]!.startsWith('finally')) assert.ok(t(step.completed_at!) - t(step.created_at) >= 28 * 86400000, `“${w.body}” took under four weeks`);
      if (m[2]!.includes('next step')) {
        const open = (steps.all(w.dream_id) as Step[]).some((s) => s.title !== step.title && t(s.created_at) <= t(w.created_at) && [s.completed_at, s.archived_at].every((x) => !x || t(x) > t(w.created_at)));
        assert.ok(open, `“${w.body}” with no other step of the dream open`);
      }
    }
    assert.ok(stepNotes > 10, `enough step notes to judge (${stepNotes})`);
    // Lines that presuppose a particular step only follow it.
    const presuppose: [string, string][] = [
      ['One of the boys at Cedar Court asked whether his mentor', 'Pair the first mentors with students'],
      ['The principal at Lincoln Middle wants', 'Meet the principal at Lincoln Middle'],
      ['The kids asked when the next mentor night', 'Plan the first mentor check-in night'],
      ['Explaining the leave rules to the study group', 'Join the online study group'],
      ['Eight people around the table', 'Send the first invitation'],
      ['The studio corner is the only place', 'Set up the spare room as a studio corner'],
      ['The coverage handbook is written', 'Write the coverage handbook'],
      ['The new property managers asked good questions', 'Lead the budgeting workshop for new PMs'],
      ['Phones in the basket', 'Buy a basket for phones by the door'],
      ['The early swims are getting easier', 'Swim Monday and Thursday mornings'],
    ];
    for (const w of words) for (const [line, title] of presuppose) if (w.body.startsWith(line)) doneBefore(w, title);
  } finally {
    db.close();
  }
});

test('reseeding the sample data leaves real people’s plans, sessions and poll answers exactly as they were', () => {
  const db = openDatabase(':memory:');
  try {
    resetAndSeed(db);
    const t = '2026-03-01T10:00:00.000Z';
    // Real accounts (is_demo = 0) with a group, a plan, a session run from it and answers to its poll.
    const user = db.prepare(`INSERT INTO users (email, password_hash, name, role, views, is_demo) VALUES (?, 'x', ?, ?, ?, 0)`);
    const coach = Number(user.run('real.coach@example.org', 'Real Coach', 'coach', '["coach"]').lastInsertRowid);
    const dreamer = Number(user.run('real.dreamer@example.org', 'Real Dreamer', 'dreamer', '["dreamer"]').lastInsertRowid);
    const blocks = JSON.stringify([{ id: 'p', type: 'poll', title: 'Real question', body: '', startsLocked: false, poll: { kind: 'text', options: [], lowLabel: '', highLabel: '', showResults: 'after', anonymous: true, state: 'closed' } }]);
    const plan = Number(db.prepare('INSERT INTO session_plans (owner_user_id, name, description, blocks, is_demo, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?)').run(coach, 'Real plan', '', blocks, t, t).lastInsertRowid);
    const group = Number(db.prepare(`INSERT INTO groups (name, kind, facilitator_user_id, flow, is_demo, created_at) VALUES ('Real circle', 'circle', ?, ?, 0, ?)`).run(coach, blocks, t).lastInsertRowid);
    db.prepare(`INSERT INTO group_members (group_id, user_id, status, note, applied_at) VALUES (?, ?, 'member', '', ?)`).run(group, dreamer, t);
    const session = Number(db.prepare(`INSERT INTO group_sessions (group_id, title, status, flow, current_step, started_by, started_at, ended_at, plan_id, plan_name, facilitator_user_id) VALUES (?, 'Real session', 'ended', ?, 0, ?, ?, ?, ?, 'Real plan', ?)`).run(group, blocks, coach, t, t, plan, coach).lastInsertRowid);
    db.prepare(`INSERT INTO group_session_attendees (session_id, user_id, status, requested_at, was_in) VALUES (?, ?, 'approved', ?, 1)`).run(session, dreamer, t);
    db.prepare('INSERT INTO group_poll_answers (session_id, block_id, user_id, value, answered_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(session, 'p', dreamer, '"A real answer"', t, t);
    const real = () => ({
      users: db.prepare('SELECT * FROM users WHERE is_demo = 0 ORDER BY id').all(),
      plans: db.prepare('SELECT * FROM session_plans WHERE is_demo = 0 ORDER BY id').all(),
      groups: db.prepare('SELECT * FROM groups WHERE is_demo = 0 ORDER BY id').all(),
      members: db.prepare('SELECT * FROM group_members WHERE group_id = ?').all(group),
      sessions: db.prepare('SELECT * FROM group_sessions WHERE group_id = ?').all(group),
      attendees: db.prepare('SELECT * FROM group_session_attendees WHERE session_id = ?').all(session),
      answers: db.prepare('SELECT * FROM group_poll_answers WHERE session_id = ?').all(session),
    });
    const before = real();
    assert.deepEqual([before.plans.length, before.sessions.length, before.answers.length], [1, 1, 1]);
    resetAndSeed(db);
    assert.deepEqual(real(), before);
    assert.ok((db.prepare('SELECT COUNT(*) AS n FROM session_plans WHERE is_demo = 1').get() as { n: number }).n > 0, 'the sample plans are back too');
  } finally {
    db.close();
  }
});

test('the sample Dream Credits are consistent and show every feature', () => {
  const db = openDatabase(':memory:');
  try {
    resetAndSeed(db);
    const now = Date.now();
    const current = monthOfInstant(now);
    const all = <T,>(sql: string, ...p: unknown[]) => db.prepare(sql).all(...p) as T[];
    const one = <T,>(sql: string, ...p: unknown[]) => db.prepare(sql).get(...p) as T;
    const uid = (key: string) => one<{ id: number }>('SELECT id FROM users WHERE email = ?', `${key}@dreamcoach.demo`).id;
    const ledger = (key: string): CreditLedger => ledgerFor(db, uid(key), now);
    const programs = all<{ id: number; name: string; starts_on: string; ends_on: string }>('SELECT id, name, starts_on, ends_on FROM programs WHERE is_demo = 1 ORDER BY id');
    assert.equal(programs.length, 2, "this year's program and last year's");
    const [program, earlier] = programs as [typeof programs[0], typeof programs[0]];
    assert.ok(earlier.ends_on < program.starts_on, 'last year’s program ended before this one began');
    assert.equal(earlier.ends_on.slice(0, 7), addMonths(current, -11), 'last year’s program ended eleven months ago');

    // Enrollments: every demo dreamer in this year's program once; the dreamers row follows it.
    const enrollments = all<{ key: string; user_id: number; program_id: number; status: string; started_on: string; ended_on: string | null; drop_reason: string | null; drop_note: string; credits_on: number; credits_on_at: string | null; credits_off_at: string | null; d_status: string; d_program: number; joined_on: string }>(
      `SELECT substr(u.email, 1, instr(u.email, '@') - 1) AS key, e.*, d.status AS d_status, d.program_id AS d_program, d.joined_on
         FROM program_enrollments e JOIN users u ON u.id = e.user_id JOIN dreamers d ON d.user_id = u.id WHERE u.is_demo = 1 ORDER BY u.id`);
    const dreamerCount = one<{ n: number }>('SELECT COUNT(*) AS n FROM dreamers d JOIN users u ON u.id = d.user_id WHERE u.is_demo = 1').n;
    const thisYear = enrollments.filter((e) => e.program_id === program.id);
    assert.equal(thisYear.length, dreamerCount, 'one enrollment each in this year’s program');
    for (const e of thisYear) {
      assert.equal(e.d_program, program.id);
      assert.equal(e.started_on, e.joined_on, `${e.key} started when they joined`);
      assert.equal(e.d_status, e.status === 'dropped' ? 'dropped' : 'active', `${e.key}: dreamers.status follows the enrollment`);
    }
    const byKey = new Map(thisYear.map((e) => [e.key, e]));
    assert.deepEqual(thisYear.filter((e) => e.credits_on).map((e) => e.key).sort(), ['alicia', 'grace', 'hana', 'lena', 'marcus', 'sam', 'tamsin', 'theo']);
    const victor = byKey.get('victor')!;
    assert.deepEqual([victor.status, victor.d_status, victor.drop_reason, victor.credits_on], ['dropped', 'dropped', 'left_company', 0]);
    assert.ok(victor.drop_note.length > 0 && victor.ended_on && victor.credits_on_at && victor.credits_off_at, 'a drop note, a date, and credits turned off after being on');
    for (const key of ['darnell', 'owen']) assert.deepEqual([byKey.get(key)!.status, byKey.get(key)!.credits_on, byKey.get(key)!.credits_on_at], ['enrolled', 0, null], `${key} is not in Dream Credits`);
    assert.deepEqual(enrollments.filter((e) => e.program_id === earlier.id).map((e) => [e.key, e.status]), [['alicia', 'completed']]);

    // Counted surveys and first submissions.
    const counted = all<{ title: string }>(`SELECT title FROM surveys WHERE is_demo = 1 AND json_extract(settings, '$.countsForCredits') = 1 ORDER BY sent_at`).map((s) => s.title);
    assert.deepEqual(counted, ['Start of program survey', 'Mid-program survey']);
    assert.equal(one<{ n: number }>(`SELECT COUNT(*) AS n FROM survey_recipients r JOIN surveys s ON s.id = r.survey_id WHERE s.is_demo = 1 AND r.first_submitted_at IS NOT r.submitted_at`).n, 0, 'first submission = submission');
    assert.equal(one<{ n: number }>(`SELECT COUNT(*) AS n FROM survey_recipients r JOIN surveys s ON s.id = r.survey_id WHERE s.is_demo = 1 AND r.submitted_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM survey_answers a WHERE a.survey_id = r.survey_id AND a.user_id = r.user_id)`).n, 0, 'every submission has answers');

    // Program events: one Inspiration Session a month in each program; attendance only once an event has happened.
    for (const p of programs) {
      const months = all<{ starts_at: string }>(`SELECT starts_at FROM program_events WHERE program_id = ? AND kind = 'inspiration' ORDER BY starts_at`, p.id).map((e) => monthOfInstant(e.starts_at));
      assert.deepEqual(months, programMonths(p.starts_on, p.ends_on), `${p.name}: one Inspiration Session a month`);
    }
    assert.equal(one<{ n: number }>(`SELECT COUNT(*) AS n FROM program_event_attendance a JOIN program_events e ON e.id = a.event_id WHERE e.starts_at > ? OR a.recorded_at < e.starts_at OR a.recorded_at > ?`, new Date(now).toISOString(), new Date(now).toISOString()).n, 0);
    assert.ok(one<{ n: number }>(`SELECT COUNT(DISTINCT kind) AS n FROM program_events`).n >= 3, 'several kinds of event');

    // Requests: every state; within the 400 a month; months in Eastern time; decisions after the request, before now.
    const requests = all<{ user_id: number; amount: number; status: string; month: string; created_at: string; decided_at: string | null; decided_by: number | null; director_note: string; dream_id: number | null }>('SELECT * FROM credit_requests');
    assert.deepEqual([...new Set(requests.map((r) => r.status))].sort(), ['approved', 'cancelled', 'requested', 'returned']);
    const perMonth = new Map<string, number>();
    for (const r of requests) {
      assert.equal(r.month, monthOfInstant(r.created_at));
      assert.ok(Date.parse(r.created_at) <= now && r.dream_id != null);
      if (r.status === 'requested') assert.equal(r.decided_at, null);
      else assert.ok(r.decided_at && r.decided_at >= r.created_at && Date.parse(r.decided_at) <= now && r.decided_by);
      if (r.status === 'returned') assert.ok(r.director_note.length > 0, 'a returned request has a note');
      if (r.status === 'requested' || r.status === 'approved') perMonth.set(`${r.user_id} ${r.month}`, (perMonth.get(`${r.user_id} ${r.month}`) ?? 0) + r.amount);
    }
    for (const [k, n] of perMonth) assert.ok(n <= MONTHLY_WITHDRAWAL_LIMIT, `${k}: ${n} in one month`);

    // Adjustments: a visible and a hidden reason, an undo, a forfeit; always in a program the person was in.
    const adjustments = all<{ user_id: number; program_id: number; kind: string; reason_visible: number; undone_at: string | null; created_at: string }>('SELECT * FROM credit_adjustments');
    assert.ok(adjustments.some((a) => a.reason_visible && !a.undone_at) && adjustments.some((a) => !a.reason_visible && !a.undone_at && a.kind !== 'forfeit'));
    assert.ok(adjustments.some((a) => a.undone_at) && adjustments.some((a) => a.kind === 'forfeit'));
    for (const a of adjustments) {
      assert.ok(enrollments.some((e) => e.user_id === a.user_id && e.program_id === a.program_id) && Date.parse(a.created_at) <= now);
    }

    // Every ledger: nothing overdrawn, and each sample story shows.
    for (const e of thisYear) {
      const l = ledger(e.key);
      for (const b of l.buckets) {
        assert.ok(b.used + b.held + b.forfeited <= b.earned, `${e.key}: ${b.programName} is not overdrawn`);
        for (const m of b.months) if (m.month < e.started_on.slice(0, 7) && b.programId === program.id) assert.equal(m.state, 'not_counted');
      }
      if (e.credits_on) assert.ok(l.creditsOn && l.totals.earned > 0, `${e.key} has credits`);
    }
    const months = (key: string, programId = program.id) => ledger(key).buckets.find((b) => b.programId === programId)!.months;

    const alicia = ledger('alicia');
    assert.deepEqual([alicia.expiry?.level, alicia.expiry?.programId, alicia.expiry?.expiresOn], ['urgent', earlier.id, lastDayOfMonth(addMonths(current, 1))], 'Alicia: last year’s credits expire at the end of next month');
    assert.ok(alicia.expiry!.amount > 0 && alicia.blockingSurveys.length === 0);
    assert.ok(months('alicia', earlier.id).some((m) => m.state === 'counted' && m.counted!.reasonVisible), 'counted from last year’s records, reason shown');

    const marcus = ledger('marcus');
    assert.deepEqual(marcus.blockingSurveys.map((s) => s.title), ['Mid-program survey'], 'Marcus sees the survey banner');
    const blocked = months('marcus').filter((m) => m.state === 'missed');
    assert.ok(blocked.length >= 3 && blocked.every((m) => !m.reasons!.noOneOnOne && !m.reasons!.noEvent && m.reasons!.outstandingSurveys.includes('Mid-program survey')), 'Marcus misses months only for the survey');

    const grace = months('grace');
    const late = grace.filter((m) => m.state === 'earned_late');
    assert.equal(late.length, 1, 'Grace has one month counted late');
    assert.ok(late[0]!.availableFrom! > late[0]!.month && grace.some((m) => m.month < late[0]!.month && m.state === 'missed' && m.reasons!.outstandingSurveys.includes('Start of program survey')));
    assert.equal(ledger('grace').blockingSurveys.length, 0);

    assert.ok(months('tamsin').some((m) => m.state === 'missed' && m.reasons!.noOneOnOne), 'Tamsin missed one-on-ones');
    const lena = months('lena');
    assert.ok(lena.some((m) => m.state === 'not_counted' && m.notCountedWhy === 'not_enrolled') && lena.some((m) => m.state === 'earned'), 'Lena joined late');
    assert.ok(months('sam').some((m) => m.state === 'counted' && !m.counted!.reasonVisible), 'Sam: a month counted, reason hidden');

    const victorLedger = ledger('victor');
    const vb = victorLedger.buckets[0]!;
    assert.equal(victorLedger.creditsOn, false, 'Victor sees nothing');
    assert.ok(vb.accrued > 0 && vb.used > 0 && vb.forfeited > 0 && vb.unused === 0, 'his history stays: earned, used, the rest forfeited');
    assert.ok(vb.months.some((m) => m.state === 'not_counted' && m.notCountedWhy === 'not_enrolled'));
    for (const key of ['darnell', 'owen']) assert.deepEqual(ledger(key).buckets, [], `${key} has no credits`);

    // Pending requests for the Director's queue; the dreamer's held credits.
    assert.ok(requests.filter((r) => r.status === 'requested').every((r) => ledgerFor(db, r.user_id, now).totals.held >= r.amount));

    // Reseeding replaces the sample credits rather than adding to them.
    const count = () => ['program_events', 'program_event_attendance', 'program_enrollments', 'credit_adjustments', 'credit_requests'].map((t) => one<{ n: number }>(`SELECT COUNT(*) AS n FROM ${t}`).n);
    const before = count();
    resetAndSeed(db);
    assert.deepEqual(count(), before);
    assert.equal(one<{ n: number }>('SELECT COUNT(*) AS n FROM programs WHERE is_demo = 1').n, 2);
  } finally {
    db.close();
  }
});
