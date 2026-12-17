/**
 * Dream Credits on the server: loads a person's inputs (realm-scoped), runs the pure ledger (shared/credits.ts) and
 * makes every change the Director and the dreamer can make. `now` is a parameter everywhere so tests can fix it.
 *
 * Who sees what:
 * - the dreamer sees their own credits only in the dreamer view and only while some enrollment has credits on;
 * - the Director (Director view) sees and changes everyone's in their realm, including people with credits off;
 * - coaches see nothing: no coach or StaffDreamer payload reads anything from here.
 * Policy and reasoning: docs/DECISIONS.md "Dream Credits".
 */
import { DREAM_ORDER, type DB } from './db.ts';
import { HAS_VIEW, parseViews, type Viewer } from './auth.ts';
import { HttpError } from './commands.ts';
import { COUNTED, REAL } from './dummySql.ts';
import { creditCountPeriodsOf, creditsOnFor, ensureDreamerProfile, mySurveys, PROGRAM_SLOT_GUIDANCE, PROGRAM_SLOT_LABELS } from './admin.ts';
import {
  ADJUSTMENT_KINDS, BOARD_ANSWERS, CREDITS_PER_MONTH, DROP_REASON_LABEL, DROP_REASONS, MONTHLY_WITHDRAWAL_LIMIT, PROGRAM_EVENT_KIND_LABEL, PROGRAM_EVENT_KINDS,
  PROGRAM_MONTHS_DEFAULT, alignedProgramDates, checkRequestAmount, computeCreditLedger, expiryMonthOf, isOneOf, programMonths,
  quickReference, type AdjustmentKind, type BoardAnswer, type CreditLedger, type CreditRequestStatus, type DropReason,
  type CountPeriod, type EnrollmentStatus, type LedgerEnrollment, type LedgerInput, type ProgramEventKind,
} from '../shared/credits.ts';
import { dayOfInstant, isMonth, lastDayOfMonth, monthOfInstant } from '../shared/zone.ts';
import type {
  AttendedSession, BulkCreditResult, CreditAdjustmentView, CreditCandidates, CreditOverview, CreditPersonDetail, CreditPersonRow,
  CreditProgram, CreditRequestView, DropOptions, EnrollmentView, MyCreditAdjustment, MyCredits, MyProgramSchedule, NewCreditRequest,
  ProgramDetail, ProgramEventView,
} from '../shared/creditTypes.ts';
import type { AuthCredits } from '../shared/types.ts';

export type Now = Date | string | number;
const isoOf = (now: Now) => new Date(now).toISOString();
const demo = (v: Viewer) => (v.isDemo ? 1 : 0);
/** A real calendar day 'YYYY-MM-DD' (2026-02-30 is refused: it must round-trip) between 2000 and 2100. */
export const isDay = (d: unknown): d is string => {
  if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d) || d < '2000-01-01' || d > '2100-12-31') return false;
  const t = Date.parse(`${d}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === d;
};
/** Program and credit months stay within a sane range. */
const inRange = (m: string) => m >= '2000-01' && m <= '2100-12';
const notFound = (what: string) => new HttpError(404, `${what} not found.`, 'not_found');
const invalid = (msg: string) => new HttpError(400, msg, 'invalid');
const placeholders = (n: number) => Array(n).fill('?').join(',');

/* ---------- rows ---------- */

interface ProgramRow { id: number; name: string; description: string; starts_on: string; ends_on: string; is_demo: number }
interface EnrollmentRow {
  id: number; user_id: number; program_id: number; status: EnrollmentStatus; started_on: string; ended_on: string | null;
  drop_reason: string | null; drop_note: string; credits_on: number; credits_from_month: string | null; credits_on_at: string | null;
  credits_off_at: string | null; credits_off_note: string; credits_gaps: string; created_at: string;
}
interface AdjustmentRow {
  id: number; user_id: number; program_id: number; kind: AdjustmentKind; month: string | null; amount: number; reason: string;
  reason_visible: number; created_by: number | null; created_at: string; undone_at: string | null; undone_by: number | null;
}
interface RequestRow {
  id: number; user_id: number; dream_text: string; dream_id: number | null; amount: number; board: BoardAnswer; status: CreditRequestStatus;
  director_note: string; decided_by: number | null; decided_at: string | null; created_at: string; month: string;
}
interface EventRow { id: number; program_id: number; title: string; kind: string; starts_at: string; ends_at: string | null; location: string; description: string }
interface UserRow { id: number; name: string; email: string; role: string; views: string }

const gapsOf = (json: string | null): { offAt: string; onAt: string }[] => {
  try {
    const v = JSON.parse(json || '[]');
    return Array.isArray(v) ? v.filter((g) => g && typeof g.offAt === 'string' && typeof g.onAt === 'string') : [];
  } catch {
    return [];
  }
};

const toLedgerEnrollment = (r: EnrollmentRow): LedgerEnrollment => ({
  id: r.id, programId: r.program_id, status: r.status, startedOn: r.started_on, endedOn: r.ended_on, creditsOn: !!r.credits_on,
  creditsFromMonth: r.credits_from_month, creditsOnAt: r.credits_on_at, creditsOffAt: r.credits_off_at, creditsGaps: gapsOf(r.credits_gaps),
});

/* ---------- realm checks ---------- */

// Dummy accounts take part in Dream Credits like anyone else (owner decision #189): turned on, enrolled, earning,
// requesting and decided by a Director. Lists and figures leave them out unless dummy data is included (dummySql.ts);
// a single person, enrollment or request opened by id is reached whoever it belongs to in the realm.

function realmUser(db: DB, viewer: Viewer, userId: number): UserRow & { is_dummy: number } {
  const u = db.prepare('SELECT id, name, email, role, views, is_dummy FROM users WHERE id = ? AND is_demo = ?').get(userId, demo(viewer)) as (UserRow & { is_dummy: number }) | undefined;
  if (!u) throw notFound('Person');
  return u;
}

function realmUsers(db: DB, viewer: Viewer, ids: number[]): UserRow[] {
  const unique = [...new Set(ids)];
  if (!unique.length) return [];
  const rows = db.prepare(`SELECT id, name, email, role, views FROM users WHERE is_demo = ? AND id IN (${placeholders(unique.length)})`).all(demo(viewer), ...unique) as UserRow[];
  if (rows.length !== unique.length) throw notFound('Person');
  const byId = new Map(rows.map((r) => [r.id, r]));
  return unique.map((id) => byId.get(id)!);
}

function realmProgram(db: DB, viewer: Viewer, programId: number): ProgramRow {
  const p = db.prepare('SELECT id, name, description, starts_on, ends_on, is_demo FROM programs WHERE id = ? AND is_demo = ?').get(programId, demo(viewer)) as ProgramRow | undefined;
  if (!p) throw notFound('Program');
  return p;
}

function realmEnrollment(db: DB, viewer: Viewer, id: number): EnrollmentRow {
  const e = db.prepare('SELECT e.* FROM program_enrollments e JOIN users u ON u.id = e.user_id WHERE e.id = ? AND u.is_demo = ?').get(id, demo(viewer)) as EnrollmentRow | undefined;
  if (!e) throw notFound('Enrollment');
  return e;
}

function realmEvent(db: DB, viewer: Viewer, id: number): EventRow {
  const e = db.prepare('SELECT e.* FROM program_events e JOIN programs p ON p.id = e.program_id WHERE e.id = ? AND p.is_demo = ?').get(id, demo(viewer)) as EventRow | undefined;
  if (!e) throw notFound('Event');
  return e;
}

const hasView = (u: UserRow, view: 'dreamer' | 'coach' | 'director') => parseViews(u.views, u.role as 'dreamer').includes(view);

/* ---------- loading a person's ledger ---------- */

const enrollmentsOf = (db: DB, userId: number) =>
  db.prepare('SELECT * FROM program_enrollments WHERE user_id = ? ORDER BY started_on, id').all(userId) as EnrollmentRow[];

/** Everything the pure ledger reads, for one person. Only rows that are theirs; their realm follows from them. */
export function ledgerInputFor(db: DB, userId: number, now: Now = new Date()): LedgerInput {
  const nowIso = isoOf(now);
  const enrollments = enrollmentsOf(db, userId);
  const adjustments = db.prepare('SELECT * FROM credit_adjustments WHERE user_id = ? ORDER BY created_at, id').all(userId) as AdjustmentRow[];
  const programIds = [...new Set([...enrollments.map((e) => e.program_id), ...adjustments.map((a) => a.program_id)])];
  const programs = programIds.length
    ? (db.prepare(`SELECT id, name, starts_on, ends_on FROM programs WHERE id IN (${placeholders(programIds.length)})`).all(...programIds) as ProgramRow[])
    : [];
  const oneOnOnes = (db.prepare(
    `SELECT cs.occurred_at AS at FROM coaching_sessions cs JOIN dreamers d ON d.id = cs.dreamer_id WHERE d.user_id = ? AND cs.status = 'completed'`,
  ).all(userId) as { at: string }[]).map((r) => r.at);
  const groupEvents = (db.prepare(
    `SELECT gs.started_at AS at FROM group_session_attendees a JOIN group_sessions gs ON gs.id = a.session_id
     WHERE a.user_id = ? AND gs.status = 'ended' AND (a.was_in = 1 OR a.status = 'approved')`,
  ).all(userId) as { at: string }[]).map((r) => r.at);
  const programEvents = (db.prepare(
    `SELECT e.starts_at AS at FROM program_event_attendance a JOIN program_events e ON e.id = a.event_id WHERE a.user_id = ? AND e.starts_at <= ?`,
  ).all(userId, nowIso) as { at: string }[]).map((r) => r.at);
  const requests = db.prepare('SELECT id, amount, status, created_at, month, decided_at FROM credit_requests WHERE user_id = ?').all(userId) as RequestRow[];
  return {
    programs: programs.map((p) => ({ id: p.id, name: p.name, startsOn: p.starts_on, endsOn: p.ends_on })),
    enrollments: enrollments.map(toLedgerEnrollment),
    oneOnOnes,
    events: [...groupEvents, ...programEvents],
    surveys: countedSurveysOf(db, userId).map((s) => ({ surveyId: s.id, title: s.title, sentAt: s.sentAt, firstSubmittedAt: s.firstSubmittedAt, ...(s.countsDuring ? { countsDuring: s.countsDuring } : {}) })),
    adjustments: adjustments.map((a) => ({
      id: a.id, programId: a.program_id, kind: a.kind, month: a.month, amount: a.amount, reason: a.reason, reasonVisible: !!a.reason_visible,
      createdAt: a.created_at, undoneAt: a.undone_at,
    })),
    requests: requests.map((r) => ({ id: r.id, amount: r.amount, status: r.status, createdAt: r.created_at, month: r.month, decidedAt: r.decided_at })),
    now: nowIso,
  };
}

/**
 * Surveys sent to this person that count, or once counted, for Dream Credits (any status but draft), with when they
 * counted. Only completion times, never answers.
 */
function countedSurveysOf(db: DB, userId: number): { id: number; title: string; sentAt: string; submittedAt: string | null; firstSubmittedAt: string | null; countsNow: boolean; countsDuring?: CountPeriod[] }[] {
  const rows = db.prepare(
    `SELECT s.id, s.title, s.settings, r.sent_at, r.submitted_at, COALESCE(r.first_submitted_at, r.submitted_at) AS first_at
     FROM survey_recipients r JOIN surveys s ON s.id = r.survey_id WHERE r.user_id = ? AND s.status <> 'draft' ORDER BY r.sent_at, s.id`,
  ).all(userId) as { id: number; title: string; settings: string | null; sent_at: string; submitted_at: string | null; first_at: string | null }[];
  const out: ReturnType<typeof countedSurveysOf> = [];
  for (const r of rows) {
    let on = false;
    try { on = !!JSON.parse(r.settings || '{}').countsForCredits; } catch { /* not counted */ }
    const periods = creditCountPeriodsOf(r.settings);
    if (!on && !periods?.length) continue;
    out.push({ id: r.id, title: r.title, sentAt: r.sent_at, submittedAt: r.submitted_at, firstSubmittedAt: r.first_at, countsNow: on, ...(periods ? { countsDuring: periods } : {}) });
  }
  return out;
}

export function ledgerFor(db: DB, userId: number, now: Now = new Date()): CreditLedger {
  return computeCreditLedger(ledgerInputFor(db, userId, now));
}

const uncoveredTotal = (l: CreditLedger) => l.uncovered.reduce((n, u) => n + u.amount, 0);

/**
 * Run a change of history (an event, attendance, a program's months, an undo) and refuse it, changing nothing, when it
 * would leave anyone with more credits approved or waiting than their credits cover. Months themselves may change:
 * those are corrections of fact, and the Director sees the ledger move.
 */
function guardBalances<T>(db: DB, userIds: number[], now: Now, change: () => T): T {
  const ids = [...new Set(userIds)];
  return db.transaction(() => {
    const before = new Map(ids.map((id) => [id, uncoveredTotal(ledgerFor(db, id, now))]));
    const out = change();
    const short = ids.filter((id) => uncoveredTotal(ledgerFor(db, id, now)) > before.get(id)!);
    if (short.length) {
      const names = (db.prepare(`SELECT name FROM users WHERE id IN (${placeholders(short.length)}) ORDER BY name COLLATE NOCASE`).all(...short) as { name: string }[]).map((r) => r.name);
      const who = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
      throw new HttpError(409, `Nothing was changed: this would leave ${who} with more credits approved or waiting than they have earned. If the change is right, return a waiting request or add credits by hand first.`, 'would_overdraw');
    }
    return out;
  })();
}

/** What counted towards months: completed one-on-ones, group sessions attended and program events attended. */
export function attendedSessions(db: DB, userId: number, now: Now = new Date()): AttendedSession[] {
  const out: AttendedSession[] = [];
  for (const r of db.prepare(
    `SELECT cs.occurred_at AS at, u.name AS coach FROM coaching_sessions cs JOIN dreamers d ON d.id = cs.dreamer_id
     LEFT JOIN users u ON u.id = cs.coach_user_id WHERE d.user_id = ? AND cs.status = 'completed'`,
  ).all(userId) as { at: string; coach: string | null }[]) {
    out.push({ kind: 'one_on_one', at: r.at, month: monthOfInstant(r.at), title: 'One-on-one', detail: r.coach ?? 'Your coach' });
  }
  for (const r of db.prepare(
    `SELECT gs.started_at AS at, gs.title, g.name AS group_name FROM group_session_attendees a JOIN group_sessions gs ON gs.id = a.session_id
     JOIN groups g ON g.id = gs.group_id WHERE a.user_id = ? AND gs.status = 'ended' AND (a.was_in = 1 OR a.status = 'approved')`,
  ).all(userId) as { at: string; title: string; group_name: string }[]) {
    out.push({ kind: 'group_session', at: r.at, month: monthOfInstant(r.at), title: r.title.trim() || r.group_name, detail: r.group_name });
  }
  for (const r of db.prepare(
    `SELECT e.starts_at AS at, e.title, e.kind FROM program_event_attendance a JOIN program_events e ON e.id = a.event_id WHERE a.user_id = ? AND e.starts_at <= ?`,
  ).all(userId, isoOf(now)) as { at: string; title: string; kind: string }[]) {
    out.push({ kind: 'program_event', at: r.at, month: monthOfInstant(r.at), title: r.title, detail: isOneOf(PROGRAM_EVENT_KINDS, r.kind) ? PROGRAM_EVENT_KIND_LABEL[r.kind] : PROGRAM_EVENT_KIND_LABEL.other });
  }
  return out.sort((a, b) => b.at.localeCompare(a.at));
}

/** The ledger as the dreamer may see it: a hand-counted month's reason only when the Director chose to show it. */
function ledgerForDreamer(l: CreditLedger): CreditLedger {
  return {
    ...l,
    buckets: l.buckets.map((b) => ({
      ...b,
      months: b.months.map((m) => (m.counted && !m.counted.reasonVisible ? { ...m, counted: { ...m.counted, reason: '' } } : m)),
    })),
  };
}

/* ---------- views ---------- */

function requestView(r: RequestRow & { is_dummy?: number }, forDirector: { name?: string; decidedByName?: string | null } | null): CreditRequestView {
  const v: CreditRequestView = {
    id: r.id, userId: r.user_id, dreamText: r.dream_text, dreamId: r.dream_id, amount: r.amount, board: r.board, status: r.status,
    directorNote: r.director_note, decidedAt: r.decided_at, createdAt: r.created_at, month: r.month,
  };
  if (forDirector) {
    if (forDirector.name !== undefined) v.name = forDirector.name;
    if (r.is_dummy) v.isDummy = true;
    v.decidedByName = forDirector.decidedByName ?? null;
  }
  return v;
}

function enrollmentView(db: DB, r: EnrollmentRow): EnrollmentView {
  const names = db.prepare('SELECT (SELECT name FROM users WHERE id = ?) AS person, (SELECT is_dummy FROM users WHERE id = ?) AS dummy, (SELECT name FROM programs WHERE id = ?) AS program').get(r.user_id, r.user_id, r.program_id) as { person: string; dummy: number; program: string };
  return {
    id: r.id, userId: r.user_id, name: names.person, ...(names.dummy ? { isDummy: true as const } : {}), programId: r.program_id, programName: names.program, status: r.status, startedOn: r.started_on,
    endedOn: r.ended_on, dropReason: isOneOf(DROP_REASONS, r.drop_reason) ? r.drop_reason : null, dropNote: r.drop_note, creditsOn: !!r.credits_on,
    creditsFromMonth: r.credits_from_month, creditsOnAt: r.credits_on_at, creditsOffAt: r.credits_off_at, creditsOffNote: r.credits_off_note, createdAt: r.created_at,
  };
}

type AttendeeRow = { userId: number; name: string; is_dummy: number };
function eventView(r: EventRow, attendees?: AttendeeRow[]): ProgramEventView {
  const v: ProgramEventView = {
    id: r.id, programId: r.program_id, title: r.title, kind: isOneOf(PROGRAM_EVENT_KINDS, r.kind) ? r.kind : 'other', startsAt: r.starts_at,
    endsAt: r.ends_at, location: r.location, description: r.description, month: monthOfInstant(r.starts_at),
  };
  // The list saved back on the attendance dialog, so a dummy who attended stays in it (marked), whatever the switch says.
  if (attendees) v.attendees = attendees.map((a) => ({ userId: a.userId, name: a.name, ...(a.is_dummy ? { isDummy: true as const } : {}) }));
  return v;
}

/* ---------- the dreamer ---------- */

/** Dream Credits are visible to this viewer: the dreamer view, and credits on for some enrollment. */
export function creditsVisibleTo(db: DB, viewer: Viewer): boolean {
  return viewer.user.role === 'dreamer' && creditsOnFor(db, viewer.user.id);
}

/** AuthState.credits: null unless the view in use is dreamer and credits are on for them. */
export function authCreditsFor(db: DB, viewer: Viewer, now: Now = new Date()): AuthCredits | null {
  if (!creditsVisibleTo(db, viewer)) return null;
  const l = ledgerFor(db, viewer.user.id, now);
  return {
    blockingSurveys: l.blockingSurveys.map((s) => ({ id: s.surveyId, title: s.title, keepsEarning: s.keepsEarning })),
    expiry: l.expiry ? { level: l.expiry.level, amount: l.expiry.amount, expiresOn: l.expiry.expiresOn, monthsNeeded: l.expiry.monthsNeeded } : null,
    availableNow: l.totals.availableNow,
    monthlyRoom: l.monthlyRoom,
    currentMonth: l.currentMonth,
  };
}

/** AuthState.pendingCreditRequests: the Director view's queue size; 0 in every other view. */
export function pendingCreditRequestCount(db: DB, viewer: Viewer): number {
  if (viewer.user.role !== 'director') return 0;
  return (db.prepare(`SELECT COUNT(*) AS n FROM credit_requests r JOIN users u ON u.id = r.user_id WHERE r.status = 'requested' AND ${COUNTED('u')}`).get(demo(viewer)) as { n: number }).n;
}

/** Their own dreams for the request form (Only-me dreams only while private entries are showing). */
function ownDreams(db: DB, viewer: Viewer): { id: number; title: string; isPrivate: boolean }[] {
  if (!viewer.dreamerId) return [];
  return (db.prepare(`SELECT id, title, is_private FROM dreams WHERE dreamer_id = ? AND (is_private = 0 OR ?) ORDER BY ${DREAM_ORDER()}`)
    .all(viewer.dreamerId, viewer.privateUnlocked ? 1 : 0) as { id: number; title: string; is_private: number }[])
    .map((d) => ({ id: d.id, title: d.title, isPrivate: !!d.is_private }));
}

/** An Only-me dream can't be put on the Dream Board for them: the Dream Team would see it. */
export const ONLY_ME_BOARD_MESSAGE = "This dream is Only me, so the Dream Team won't add it to the Dream Board. Choose another answer, such as \"I'm not willing to add this dream to the board\".";

export function myCredits(db: DB, viewer: Viewer, now: Now = new Date()): MyCredits {
  if (!creditsVisibleTo(db, viewer)) throw notFound('Page');
  const userId = viewer.user.id;
  const l = ledgerFor(db, userId, now);
  const requests = (db.prepare('SELECT * FROM credit_requests WHERE user_id = ? ORDER BY created_at DESC, id DESC').all(userId) as RequestRow[]).map((r) => requestView(r, null));
  const adjustments: MyCreditAdjustment[] = (db.prepare('SELECT * FROM credit_adjustments WHERE user_id = ? AND undone_at IS NULL AND created_at <= ? ORDER BY created_at DESC, id DESC').all(userId, isoOf(now)) as AdjustmentRow[])
    .map((a) => ({ id: a.id, programId: a.program_id, kind: a.kind, month: a.month, amount: a.amount, reason: a.reason_visible && a.reason.trim() ? a.reason : null, createdAt: a.created_at }));
  return {
    name: viewer.user.name,
    ledger: ledgerForDreamer(l),
    sessions: attendedSessions(db, userId, now),
    requests,
    adjustments,
    reference: quickReference(l.buckets.map((b) => b.expiresOn)),
    dreams: ownDreams(db, viewer),
  };
}

export function createRequest(db: DB, viewer: Viewer, input: NewCreditRequest, now: Now = new Date()): CreditRequestView {
  if (!creditsVisibleTo(db, viewer)) throw notFound('Page');
  const dreamText = String(input.dreamText ?? '').trim();
  if (!dreamText) throw invalid('Tell us which dream you would like to fund.');
  if (dreamText.length > 2000) throw invalid('Keep the description under 2,000 characters.');
  if (!isOneOf(BOARD_ANSWERS, input.board)) throw invalid('Choose an answer about the Dream Board.');
  let dreamId: number | null = null;
  if (input.dreamId != null) {
    const d = ownDreams(db, viewer).find((x) => x.id === input.dreamId);
    if (!d) throw invalid("That dream isn't one of yours.");
    if (d.isPrivate && input.board === 'please_add') throw invalid(ONLY_ME_BOARD_MESSAGE);
    dreamId = input.dreamId;
  }
  const at = isoOf(now);
  const id = db.transaction(() => {
    const l = ledgerFor(db, viewer.user.id, now);
    const problem = checkRequestAmount(l, input.amount);
    if (problem) throw new HttpError(400, problem.message, problem.problem === 'over_available' || problem.problem === 'over_monthly_room' ? 'over_limit' : 'invalid');
    return Number(db.prepare(`INSERT INTO credit_requests (user_id, dream_text, dream_id, amount, board, status, created_at, month) VALUES (?, ?, ?, ?, ?, 'requested', ?, ?)`)
      .run(viewer.user.id, dreamText, dreamId, input.amount, input.board, at, monthOfInstant(at)).lastInsertRowid);
  })();
  return requestView(db.prepare('SELECT * FROM credit_requests WHERE id = ?').get(id) as RequestRow, null);
}

export function cancelRequest(db: DB, viewer: Viewer, id: number, now: Now = new Date()): CreditRequestView {
  if (!creditsVisibleTo(db, viewer)) throw notFound('Page');
  const r = db.prepare('SELECT * FROM credit_requests WHERE id = ? AND user_id = ?').get(id, viewer.user.id) as RequestRow | undefined;
  if (!r) throw notFound('Request');
  if (r.status !== 'requested') throw new HttpError(409, 'This request has already been decided.', 'conflict');
  db.prepare(`UPDATE credit_requests SET status = 'cancelled', decided_by = ?, decided_at = ? WHERE id = ?`).run(viewer.user.id, isoOf(now), id);
  return requestView(db.prepare('SELECT * FROM credit_requests WHERE id = ?').get(id) as RequestRow, null);
}

/** The schedule of the program the dreamer is enrolled in (anyone enrolled; credit states only when credits are on). */
export function myProgramSchedule(db: DB, viewer: Viewer, now: Now = new Date()): MyProgramSchedule {
  if (viewer.user.role !== 'dreamer') throw notFound('Program');
  const e = db.prepare(`SELECT * FROM program_enrollments WHERE user_id = ? AND status = 'enrolled' ORDER BY started_on DESC, id DESC LIMIT 1`).get(viewer.user.id) as EnrollmentRow | undefined;
  if (!e) throw notFound('Program');
  const p = db.prepare('SELECT * FROM programs WHERE id = ?').get(e.program_id) as ProgramRow;
  const events = (db.prepare('SELECT * FROM program_events WHERE program_id = ? ORDER BY starts_at, id').all(p.id) as EventRow[]).map((r) => eventView(r));
  const visible = creditsVisibleTo(db, viewer);
  const bucket = visible ? ledgerFor(db, viewer.user.id, now).buckets.find((b) => b.programId === p.id) : undefined;
  const openable = new Set(visible ? mySurveys(db, viewer).map((s) => s.id) : []);
  return {
    program: { id: p.id, name: p.name, description: p.description, startsOn: p.starts_on, endsOn: p.ends_on },
    months: programMonths(p.starts_on, p.ends_on).map((month, i) => {
      const m = bucket?.months.find((x) => x.month === month);
      return { month, index: i + 1, events: events.filter((ev) => ev.month === month), ...(m ? { credit: { state: m.state, amount: m.amount, checks: m.checks } } : {}) };
    }),
    // Which surveys count for Dream Credits is itself credit information: listed only while credits are visible, and
    // only the ones they can still open (their own survey list, which keeps a closed counted survey open to them).
    surveys: visible ? countedSurveysOf(db, viewer.user.id).filter((s) => s.countsNow && openable.has(s.id)).map((s) => ({ id: s.id, title: s.title, sentAt: s.sentAt, submittedAt: s.submittedAt })) : [],
    creditsVisible: visible,
  };
}

/* ---------- Director: programs and events ---------- */

function programView(db: DB, p: ProgramRow): CreditProgram {
  const c = db.prepare(
    `SELECT SUM(e.status = 'enrolled') AS enrolled, SUM(e.status = 'dropped') AS dropped, SUM(e.status = 'completed') AS completed, SUM(e.credits_on = 1) AS on_,
            (SELECT COUNT(*) FROM program_events WHERE program_id = ?) AS events
     FROM program_enrollments e JOIN users u ON u.id = e.user_id WHERE e.program_id = ? AND ${REAL('u')}`,
  ).get(p.id, p.id) as { enrolled: number | null; dropped: number | null; completed: number | null; on_: number | null; events: number };
  const months = programMonths(p.starts_on, p.ends_on);
  const expiryMonth = expiryMonthOf(p.ends_on);
  return {
    id: p.id, name: p.name, description: p.description, startsOn: p.starts_on, endsOn: p.ends_on, startMonth: months[0]!, endMonth: months[months.length - 1]!,
    months, expiryMonth, expiresOn: lastDayOfMonth(expiryMonth), enrolled: c.enrolled ?? 0, dropped: c.dropped ?? 0, completed: c.completed ?? 0,
    creditsOn: c.on_ ?? 0, eventCount: c.events,
  };
}

export function listPrograms(db: DB, viewer: Viewer): CreditProgram[] {
  return (db.prepare('SELECT * FROM programs WHERE is_demo = ? ORDER BY starts_on DESC, id DESC').all(demo(viewer)) as ProgramRow[]).map((p) => programView(db, p));
}

export function programDetail(db: DB, viewer: Viewer, programId: number): ProgramDetail {
  const p = realmProgram(db, viewer, programId);
  const att = db.prepare('SELECT a.user_id AS userId, u.name, u.is_dummy FROM program_event_attendance a JOIN users u ON u.id = a.user_id WHERE a.event_id = ? ORDER BY u.name COLLATE NOCASE');
  const events = (db.prepare('SELECT * FROM program_events WHERE program_id = ? ORDER BY starts_at, id').all(p.id) as EventRow[])
    .map((e) => eventView(e, att.all(e.id) as AttendeeRow[]));
  const enrollments = (db.prepare(`SELECT e.* FROM program_enrollments e JOIN users u ON u.id = e.user_id WHERE e.program_id = ? AND ${REAL('u')} ORDER BY u.name COLLATE NOCASE, e.started_on, e.id`).all(p.id) as EnrollmentRow[])
    .map((e) => enrollmentView(db, e));
  return { ...programView(db, p), events, enrollments };
}

export interface ProgramInput { name?: string; description?: string; startMonth?: string; months?: number }

function cleanProgram(input: ProgramInput, current?: ProgramRow) {
  const name = input.name === undefined ? current?.name : input.name.trim();
  if (!name) throw invalid('Give the program a name.');
  if (name.length > 200) throw invalid('Keep the name under 200 characters.');
  const description = (input.description ?? current?.description ?? '').trim().slice(0, 2000);
  let dates = current ? { startsOn: current.starts_on, endsOn: current.ends_on } : null;
  if (input.startMonth !== undefined || input.months !== undefined || !current) {
    const startMonth = input.startMonth ?? current?.starts_on.slice(0, 7);
    if (!isMonth(startMonth) || !inRange(startMonth)) throw invalid('Choose the month the program starts.');
    const months = input.months ?? (current ? programMonths(current.starts_on, current.ends_on).length : PROGRAM_MONTHS_DEFAULT);
    if (!Number.isInteger(months) || months < 1 || months > 36) throw invalid('A program runs from 1 to 36 months.');
    dates = alignedProgramDates(startMonth, months);
  }
  return { name, description, ...dates! };
}

export function createProgram(db: DB, viewer: Viewer, input: ProgramInput): ProgramDetail {
  const p = cleanProgram(input);
  if (db.prepare('SELECT 1 FROM programs WHERE name = ? COLLATE NOCASE AND is_demo = ?').get(p.name, demo(viewer))) throw new HttpError(409, 'There is already a program with that name.', 'conflict');
  const id = Number(db.prepare('INSERT INTO programs (name, description, slot_labels, slot_guidance, starts_on, ends_on, is_demo) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(p.name, p.description, JSON.stringify(PROGRAM_SLOT_LABELS), JSON.stringify(PROGRAM_SLOT_GUIDANCE), p.startsOn, p.endsOn, demo(viewer)).lastInsertRowid);
  return programDetail(db, viewer, id);
}

export function updateProgram(db: DB, viewer: Viewer, programId: number, input: ProgramInput, now: Now = new Date()): ProgramDetail {
  const cur = realmProgram(db, viewer, programId);
  const p = cleanProgram(input, cur);
  if (db.prepare('SELECT 1 FROM programs WHERE name = ? COLLATE NOCASE AND is_demo = ? AND id <> ?').get(p.name, demo(viewer), programId)) throw new HttpError(409, 'There is already a program with that name.', 'conflict');
  const people = (db.prepare('SELECT user_id FROM program_enrollments WHERE program_id = ? UNION SELECT user_id FROM credit_adjustments WHERE program_id = ?').all(programId, programId) as { user_id: number }[]).map((r) => r.user_id);
  guardBalances(db, people, now, () => {
    db.prepare('UPDATE programs SET name = ?, description = ?, starts_on = ?, ends_on = ? WHERE id = ?').run(p.name, p.description, p.startsOn, p.endsOn, programId);
  });
  return programDetail(db, viewer, programId);
}

export interface EventInput { title?: string; kind?: string; startsAt?: string; endsAt?: string | null; location?: string; description?: string }

function cleanEvent(input: EventInput, current?: EventRow) {
  const title = input.title === undefined ? current?.title : input.title.trim();
  if (!title) throw invalid('Give the event a title.');
  const kind = input.kind ?? current?.kind ?? 'other';
  if (!isOneOf(PROGRAM_EVENT_KINDS, kind)) throw invalid('Choose what kind of event it is.');
  const startsAt = input.startsAt ?? current?.starts_at;
  if (!startsAt || Number.isNaN(Date.parse(startsAt)) || !isDay(startsAt.slice(0, 10))) throw invalid('Choose when the event starts.');
  const endsAt = input.endsAt === undefined ? (current?.ends_at ?? null) : input.endsAt;
  if (endsAt != null && (Number.isNaN(Date.parse(endsAt)) || !isDay(endsAt.slice(0, 10)))) throw invalid('Choose when the event ends.');
  if (endsAt != null && Date.parse(endsAt) < Date.parse(startsAt)) throw invalid('The event ends before it starts. Check the times.');
  return {
    title: title.slice(0, 200), kind: kind as ProgramEventKind, startsAt: new Date(startsAt).toISOString(), endsAt: endsAt ? new Date(endsAt).toISOString() : null,
    location: (input.location ?? current?.location ?? '').trim().slice(0, 300), description: (input.description ?? current?.description ?? '').trim().slice(0, 4000),
  };
}

export function createEvent(db: DB, viewer: Viewer, programId: number, input: EventInput, now: Now = new Date()): ProgramEventView {
  realmProgram(db, viewer, programId);
  const e = cleanEvent(input);
  const at = isoOf(now);
  const id = Number(db.prepare('INSERT INTO program_events (program_id, title, kind, starts_at, ends_at, location, description, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(programId, e.title, e.kind, e.startsAt, e.endsAt, e.location, e.description, viewer.user.id, at, at).lastInsertRowid);
  return eventWithAttendees(db, id);
}

const attendeesOf = (db: DB, eventId: number) => (db.prepare('SELECT user_id FROM program_event_attendance WHERE event_id = ?').all(eventId) as { user_id: number }[]).map((r) => r.user_id);

function eventWithAttendees(db: DB, id: number): ProgramEventView {
  const r = db.prepare('SELECT * FROM program_events WHERE id = ?').get(id) as EventRow;
  return eventView(r, db.prepare('SELECT a.user_id AS userId, u.name, u.is_dummy FROM program_event_attendance a JOIN users u ON u.id = a.user_id WHERE a.event_id = ? ORDER BY u.name COLLATE NOCASE').all(id) as AttendeeRow[]);
}

export function updateEvent(db: DB, viewer: Viewer, eventId: number, input: EventInput, now: Now = new Date()): ProgramEventView {
  const cur = realmEvent(db, viewer, eventId);
  const e = cleanEvent(input, cur);
  guardBalances(db, attendeesOf(db, eventId), now, () => {
    db.prepare('UPDATE program_events SET title = ?, kind = ?, starts_at = ?, ends_at = ?, location = ?, description = ?, updated_at = ? WHERE id = ?')
      .run(e.title, e.kind, e.startsAt, e.endsAt, e.location, e.description, isoOf(now), eventId);
  });
  return eventWithAttendees(db, eventId);
}

export function deleteEvent(db: DB, viewer: Viewer, eventId: number, now: Now = new Date()): void {
  realmEvent(db, viewer, eventId);
  guardBalances(db, attendeesOf(db, eventId), now, () => {
    db.prepare('DELETE FROM program_events WHERE id = ?').run(eventId);
  });
}

/** Replace who attended an event. */
export function setAttendance(db: DB, viewer: Viewer, eventId: number, userIds: number[], now: Now = new Date()): ProgramEventView {
  realmEvent(db, viewer, eventId);
  const people = realmUsers(db, viewer, userIds);
  const at = isoOf(now);
  guardBalances(db, [...attendeesOf(db, eventId), ...people.map((p) => p.id)], now, () => {
    const keep = new Set(people.map((p) => p.id));
    for (const r of db.prepare('SELECT user_id FROM program_event_attendance WHERE event_id = ?').all(eventId) as { user_id: number }[]) {
      if (!keep.has(r.user_id)) db.prepare('DELETE FROM program_event_attendance WHERE event_id = ? AND user_id = ?').run(eventId, r.user_id);
    }
    const ins = db.prepare('INSERT OR IGNORE INTO program_event_attendance (event_id, user_id, recorded_by, recorded_at) VALUES (?, ?, ?, ?)');
    for (const p of people) ins.run(eventId, p.id, viewer.user.id, at);
  });
  return eventWithAttendees(db, eventId);
}

/* ---------- Director: enrollments ---------- */

/** Keep dreamers.status in step with the enrollment history: in a program → active (paused stays paused), else the last outcome. */
function syncDreamerStatus(db: DB, userId: number): void {
  const d = db.prepare('SELECT id, status FROM dreamers WHERE user_id = ?').get(userId) as { id: number; status: string } | undefined;
  if (!d) return;
  const open = db.prepare(`SELECT program_id FROM program_enrollments WHERE user_id = ? AND status = 'enrolled' ORDER BY started_on DESC, id DESC LIMIT 1`).get(userId) as { program_id: number } | undefined;
  if (open) {
    db.prepare(`UPDATE dreamers SET program_id = ?, status = CASE WHEN status IN ('dropped','completed') THEN 'active' ELSE status END WHERE id = ?`).run(open.program_id, d.id);
    return;
  }
  const last = db.prepare(`SELECT status, program_id FROM program_enrollments WHERE user_id = ? ORDER BY COALESCE(ended_on, started_on) DESC, id DESC LIMIT 1`).get(userId) as { status: EnrollmentStatus; program_id: number } | undefined;
  if (last && (last.status === 'dropped' || last.status === 'completed')) db.prepare('UPDATE dreamers SET status = ?, program_id = ? WHERE id = ?').run(last.status, last.program_id, d.id);
}

/** The month credits count from when the Director doesn't say: this month, or the program's first month if later. */
function defaultFromMonth(p: ProgramRow, now: Now): string {
  const cur = monthOfInstant(now);
  const start = p.starts_on.slice(0, 7);
  return cur > start ? cur : start;
}

function checkFromMonth(p: ProgramRow, fromMonth: string | undefined | null): string | null {
  if (fromMonth == null) return null;
  if (!isMonth(fromMonth) || !inRange(fromMonth)) throw invalid('Choose the month credits count from.');
  if (fromMonth > p.ends_on.slice(0, 7)) throw invalid('That month is after the program ends.');
  return fromMonth;
}

function turnOnRow(db: DB, row: EnrollmentRow, fromMonth: string | null, p: ProgramRow, now: Now): void {
  const at = isoOf(now);
  const gaps = gapsOf(row.credits_gaps);
  // Turned back on after being off: remember the gap, so months that ended while off stay uncounted.
  if (row.credits_on_at && row.credits_off_at) gaps.push({ offAt: row.credits_off_at, onAt: at });
  // Turned on before: months that counted then stay counted, so the from-month may move earlier but never later (a
  // later choice keeps the earlier month; the off period itself is the gap above).
  const earlier = row.credits_on_at ? row.credits_from_month ?? row.started_on.slice(0, 7) : null;
  let from = fromMonth ?? row.credits_from_month ?? defaultFromMonth(p, now);
  if (earlier && from > earlier) from = earlier;
  db.prepare(`UPDATE program_enrollments SET credits_on = 1, credits_on_at = ?, credits_off_at = NULL, credits_off_note = '', credits_gaps = ?, credits_from_month = ?, updated_at = ? WHERE id = ?`)
    .run(at, JSON.stringify(gaps), from, at, row.id);
}

function turnOffRows(db: DB, userId: number, programId: number | null, note: string, now: Now): number {
  const at = isoOf(now);
  return db.prepare(`UPDATE program_enrollments SET credits_on = 0, credits_off_at = ?, credits_off_note = ?, updated_at = ? WHERE user_id = ? AND credits_on = 1 ${programId != null ? 'AND program_id = ?' : ''}`)
    .run(at, note.trim().slice(0, 1000), at, userId, ...(programId != null ? [programId] : [])).changes;
}

const openRow = (db: DB, userId: number, programId: number) =>
  db.prepare(`SELECT * FROM program_enrollments WHERE user_id = ? AND program_id = ? AND status = 'enrolled'`).get(userId, programId) as EnrollmentRow | undefined;

/** Enroll one person (creating their dreamer profile if needed). Returns the open row, or a reason it was skipped. */
function enrollOne(db: DB, viewer: Viewer, u: UserRow, p: ProgramRow, opts: { startedOn?: string; creditsOn?: boolean; fromMonth?: string | null }, now: Now): { row: EnrollmentRow; created: boolean } | { skip: string } {
  if (!hasView(u, 'dreamer')) return { skip: "They don't use the dreamer view." };
  const existing = openRow(db, u.id, p.id);
  if (existing) return { row: existing, created: false };
  const at = isoOf(now);
  const startedOn = opts.startedOn ?? dayOfInstant(now);
  if (!db.prepare('SELECT 1 FROM dreamers WHERE user_id = ?').get(u.id)) ensureDreamerProfile(db, u.id, viewer.isDemo, null, p.id);
  const made = openRow(db, u.id, p.id);
  if (made) {
    db.prepare('UPDATE program_enrollments SET started_on = ?, created_by = ?, updated_at = ? WHERE id = ?').run(startedOn, viewer.user.id, at, made.id);
  } else {
    db.prepare(`INSERT INTO program_enrollments (user_id, program_id, status, started_on, created_by, created_at, updated_at) VALUES (?, ?, 'enrolled', ?, ?, ?, ?)`)
      .run(u.id, p.id, startedOn, viewer.user.id, at, at);
  }
  const row = openRow(db, u.id, p.id)!;
  if (opts.creditsOn) turnOnRow(db, row, opts.fromMonth ?? null, p, now);
  syncDreamerStatus(db, u.id);
  return { row: openRow(db, u.id, p.id)!, created: true };
}

export interface EnrollInput { userIds: number[]; startedOn?: string; creditsOn?: boolean; creditsFromMonth?: string | null }

export function enroll(db: DB, viewer: Viewer, programId: number, input: EnrollInput, now: Now = new Date()): BulkCreditResult {
  const p = realmProgram(db, viewer, programId);
  if (input.startedOn !== undefined && !isDay(input.startedOn)) throw invalid('Choose the date they joined.');
  const fromMonth = checkFromMonth(p, input.creditsFromMonth);
  const people = realmUsers(db, viewer, input.userIds);
  const out: BulkCreditResult = { changed: [], alreadyOn: [], enrolled: [], skipped: [] };
  db.transaction(() => {
    for (const u of people) {
      const r = enrollOne(db, viewer, u, p, { startedOn: input.startedOn, creditsOn: input.creditsOn, fromMonth }, now);
      if ('skip' in r) out.skipped.push({ userId: u.id, name: u.name, reason: r.skip });
      else if (r.created) { out.enrolled.push(u.id); out.changed.push(u.id); }
      else out.skipped.push({ userId: u.id, name: u.name, reason: 'Already in this program.' });
    }
  })();
  return out;
}

export function dropEnrollment(db: DB, viewer: Viewer, enrollmentId: number, opts: DropOptions, now: Now = new Date()): EnrollmentView {
  const e = realmEnrollment(db, viewer, enrollmentId);
  if (e.status !== 'enrolled') throw new HttpError(409, 'They are not in this program now.', 'conflict');
  if (!isOneOf(DROP_REASONS, opts.reason)) throw invalid('Choose a reason for the drop.');
  const endedOn = opts.endedOn ?? dayOfInstant(now);
  if (!isDay(endedOn)) throw invalid('Choose the date they left.');
  if (endedOn < e.started_on) throw invalid('They left before they joined? Check the date.');
  if (endedOn > dayOfInstant(now)) throw invalid('The date they left can’t be in the future.');
  const note = (opts.note ?? '').trim().slice(0, 2000);
  const at = isoOf(now);
  // A backdated drop can uncount months that requests already drew on: refuse that, as for other changes of history.
  guardBalances(db, [e.user_id], now, () => {
    db.prepare(`UPDATE program_enrollments SET status = 'dropped', ended_on = ?, drop_reason = ?, drop_note = ?, updated_at = ? WHERE id = ?`).run(endedOn, opts.reason, note, at, e.id);
    if (opts.unassignCoach) db.prepare('UPDATE dreamers SET coach_user_id = NULL WHERE user_id = ?').run(e.user_id);
    // Leaving orgs keeps the account and the dreamer view: it becomes a personal account.
    if (opts.removeFromOrgs) db.prepare('DELETE FROM org_members WHERE user_id = ?').run(e.user_id);
    // Off in every program: anything still on elsewhere would keep Dream Credits in their view (visibility is any row on).
    if (opts.creditsOff) turnOffRows(db, e.user_id, null, `Dropped: ${DROP_REASON_LABEL[opts.reason]}`, now);
    // Forfeiting follows the policy for leaving Annex: every program's unused credits, recorded as they stand now.
    if (opts.forfeit) {
      for (const b of ledgerFor(db, e.user_id, now).buckets) {
        // Held requests are covered too: the forfeit closes the bucket, so a request returned later frees nothing.
        if (b.isExpired || b.unused + b.held <= 0) continue;
        db.prepare(`INSERT INTO credit_adjustments (user_id, program_id, kind, amount, reason, reason_visible, created_by, created_at) VALUES (?, ?, 'forfeit', ?, ?, 0, ?, ?)`)
          .run(e.user_id, b.programId, b.unused, `Forfeited when dropped (${DROP_REASON_LABEL[opts.reason]})${note ? `: ${note}` : ''}`, viewer.user.id, at);
      }
    }
    syncDreamerStatus(db, e.user_id);
  });
  return enrollmentView(db, realmEnrollment(db, viewer, enrollmentId));
}

export function completeEnrollment(db: DB, viewer: Viewer, enrollmentId: number, input: { endedOn?: string }, now: Now = new Date()): EnrollmentView {
  const e = realmEnrollment(db, viewer, enrollmentId);
  if (e.status !== 'enrolled') throw new HttpError(409, 'They are not in this program now.', 'conflict');
  const endedOn = input.endedOn ?? dayOfInstant(now);
  if (!isDay(endedOn) || endedOn < e.started_on) throw invalid('Choose the date they finished.');
  guardBalances(db, [e.user_id], now, () => {
    db.prepare(`UPDATE program_enrollments SET status = 'completed', ended_on = ?, updated_at = ? WHERE id = ?`).run(endedOn, isoOf(now), e.id);
    syncDreamerStatus(db, e.user_id);
  });
  return enrollmentView(db, realmEnrollment(db, viewer, enrollmentId));
}

/** Rejoin: a NEW enrollment row (same program by default); the program's 2,000 cap carries across rows. */
export function rejoin(db: DB, viewer: Viewer, enrollmentId: number, input: { programId?: number; startedOn?: string; creditsOn?: boolean; creditsFromMonth?: string | null }, now: Now = new Date()): EnrollmentView {
  const e = realmEnrollment(db, viewer, enrollmentId);
  if (e.status === 'enrolled') throw new HttpError(409, 'They are already in this program.', 'conflict');
  const p = realmProgram(db, viewer, input.programId ?? e.program_id);
  if (input.startedOn !== undefined && !isDay(input.startedOn)) throw invalid('Choose the date they rejoined.');
  const fromMonth = checkFromMonth(p, input.creditsFromMonth);
  const u = realmUser(db, viewer, e.user_id);
  const r = db.transaction(() => enrollOne(db, viewer, u, p, { startedOn: input.startedOn, creditsOn: input.creditsOn, fromMonth }, now))();
  if ('skip' in r) throw invalid(r.skip);
  if (!r.created) throw new HttpError(409, 'They are already in that program.', 'conflict');
  return enrollmentView(db, r.row);
}

/* ---------- Director: credits on / off, adjustments ---------- */

/** Turn credits on for a checklist of people (expanded from an org or group by the client: a snapshot, not a rule). */
export function turnCreditsOn(db: DB, viewer: Viewer, programId: number, userIds: number[], fromMonthIn?: string | null, now: Now = new Date()): BulkCreditResult {
  const p = realmProgram(db, viewer, programId);
  const fromMonth = checkFromMonth(p, fromMonthIn);
  const people = realmUsers(db, viewer, userIds);
  const out: BulkCreditResult = { changed: [], alreadyOn: [], enrolled: [], skipped: [] };
  guardBalances(db, people.map((u) => u.id), now, () => {
    for (const u of people) {
      let row = openRow(db, u.id, p.id);
      if (!row) {
        const past = db.prepare('SELECT status FROM program_enrollments WHERE user_id = ? AND program_id = ? ORDER BY id DESC LIMIT 1').get(u.id, p.id) as { status: EnrollmentStatus } | undefined;
        if (past) {
          out.skipped.push({ userId: u.id, name: u.name, reason: past.status === 'dropped' ? 'Dropped from this program. Rejoin them first.' : 'Finished this program.' });
          continue;
        }
        const r = enrollOne(db, viewer, u, p, { creditsOn: true, fromMonth }, now);
        if ('skip' in r) { out.skipped.push({ userId: u.id, name: u.name, reason: r.skip }); continue; }
        out.enrolled.push(u.id);
        out.changed.push(u.id);
        continue;
      }
      if (row.credits_on) { out.alreadyOn.push(u.id); continue; }
      turnOnRow(db, row, fromMonth, p, now);
      row = openRow(db, u.id, p.id)!;
      out.changed.push(u.id);
    }
  });
  return out;
}

/** One person's credits on or off. Off without a program turns off every enrollment. */
export function setCredits(db: DB, viewer: Viewer, userId: number, input: { programId?: number; on: boolean; note?: string; fromMonth?: string | null }, now: Now = new Date()): CreditPersonDetail {
  realmUser(db, viewer, userId);
  if (input.on) {
    if (input.programId == null) throw invalid('Choose the program.');
    const p = realmProgram(db, viewer, input.programId);
    const fromMonth = checkFromMonth(p, input.fromMonth);
    const row = openRow(db, userId, p.id);
    if (!row) throw invalid("They're not in this program now. Enroll or rejoin them first.");
    if (!row.credits_on) guardBalances(db, [userId], now, () => turnOnRow(db, row, fromMonth, p, now));
  } else {
    if (input.programId != null) realmProgram(db, viewer, input.programId);
    guardBalances(db, [userId], now, () => turnOffRows(db, userId, input.programId ?? null, input.note ?? '', now));
  }
  return creditPersonDetail(db, viewer, userId, now);
}

export interface AdjustmentInput { programId: number; kind: AdjustmentKind; amount?: number; month?: string | null; reason: string; reasonVisible: boolean }

export function addAdjustment(db: DB, viewer: Viewer, userId: number, input: AdjustmentInput, now: Now = new Date()): CreditPersonDetail {
  realmUser(db, viewer, userId);
  const p = realmProgram(db, viewer, input.programId);
  if (!isOneOf(ADJUSTMENT_KINDS, input.kind)) throw invalid('Choose what kind of change this is.');
  const reason = String(input.reason ?? '').trim();
  if (!reason) throw invalid('Add a reason, for the record.');
  if (reason.length > 1000) throw invalid('Keep the reason under 1,000 characters.');
  if (!db.prepare('SELECT 1 FROM program_enrollments WHERE user_id = ? AND program_id = ?').get(userId, p.id)) throw invalid('They have never been in this program.');
  const at = isoOf(now);
  db.transaction(() => {
    const l = ledgerFor(db, userId, now);
    const bucket = l.buckets.find((b) => b.programId === p.id);
    let amount = 0;
    let month: string | null = null;
    switch (input.kind) {
      case 'add':
      case 'remove': {
        amount = Number(input.amount);
        if (!Number.isInteger(amount) || amount < 1 || amount > 100000) throw invalid('Enter a whole number of credits.');
        if (input.kind === 'remove' && amount > (bucket?.unused ?? 0)) throw invalid(`They have ${bucket?.unused ?? 0} unused credits in this program.`);
        break;
      }
      case 'count_month': {
        month = input.month ?? null;
        if (!isMonth(month) || !programMonths(p.starts_on, p.ends_on).includes(month)) throw invalid('Choose a month of this program.');
        if (month >= l.currentMonth) throw invalid('A month can be counted once it has ended.');
        // A calendar month earns in one program only, so one that already counts anywhere can't be counted again.
        const counts = (x: { month: string; state: string }) => x.month === month && (x.state === 'earned' || x.state === 'earned_late' || x.state === 'counted');
        if (bucket?.months.some(counts)) throw new HttpError(409, 'That month already counts.', 'conflict');
        const elsewhere = l.buckets.find((b) => b.programId !== p.id && b.months.some(counts));
        if (elsewhere) throw new HttpError(409, `That month already counts in ${elsewhere.programName}. A month earns in one program only.`, 'conflict');
        amount = CREDITS_PER_MONTH;
        break;
      }
      case 'forfeit': {
        // Records what is unused now; the forfeit closes the bucket, so credits held in waiting requests are covered too.
        amount = bucket && !bucket.isExpired ? bucket.unused : 0;
        if (!bucket || bucket.isExpired || bucket.unused + bucket.held <= 0) throw invalid('There are no unused credits to forfeit in this program.');
        break;
      }
    }
    db.prepare('INSERT INTO credit_adjustments (user_id, program_id, kind, month, amount, reason, reason_visible, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(userId, p.id, input.kind, month, amount, reason, input.reasonVisible ? 1 : 0, viewer.user.id, at);
  })();
  return creditPersonDetail(db, viewer, userId, now);
}

export function undoAdjustment(db: DB, viewer: Viewer, adjustmentId: number, now: Now = new Date()): CreditPersonDetail {
  const a = db.prepare('SELECT a.* FROM credit_adjustments a JOIN users u ON u.id = a.user_id WHERE a.id = ? AND u.is_demo = ?').get(adjustmentId, demo(viewer)) as AdjustmentRow | undefined;
  if (!a) throw notFound('Change');
  if (a.undone_at) throw new HttpError(409, 'That change was already undone.', 'conflict');
  guardBalances(db, [a.user_id], now, () => {
    db.prepare('UPDATE credit_adjustments SET undone_at = ?, undone_by = ? WHERE id = ?').run(isoOf(now), viewer.user.id, adjustmentId);
  });
  return creditPersonDetail(db, viewer, a.user_id, now);
}

/* ---------- Director: requests ---------- */

const REQUEST_SELECT = `SELECT r.*, u.name AS person, u.is_dummy, d.name AS decider FROM credit_requests r JOIN users u ON u.id = r.user_id LEFT JOIN users d ON d.id = r.decided_by`;
type RequestJoin = RequestRow & { person: string; decider: string | null; is_dummy: number };

export function listRequests(db: DB, viewer: Viewer, status: CreditRequestStatus | 'all' = 'all', now: Now = new Date()): CreditRequestView[] {
  const rows = db.prepare(`${REQUEST_SELECT} WHERE ${COUNTED('u')} ${status === 'all' ? '' : 'AND r.status = ?'} ORDER BY r.status = 'requested' DESC, CASE WHEN r.status = 'requested' THEN r.created_at END ASC, r.created_at DESC, r.id DESC`)
    .all(demo(viewer), ...(status === 'all' ? [] : [status])) as RequestJoin[];
  const ledgers = new Map<number, CreditLedger>();
  return rows.map((r) => {
    const v = requestView(r, { name: r.person, decidedByName: r.decider });
    if (r.status === 'requested') {
      if (!ledgers.has(r.user_id)) ledgers.set(r.user_id, ledgerFor(db, r.user_id, now));
      const l = ledgers.get(r.user_id)!;
      v.balance = { availableNow: l.totals.availableNow, held: l.totals.held, monthlyRoom: l.monthlyRoom };
    }
    return v;
  });
}

function realmRequest(db: DB, viewer: Viewer, id: number): RequestJoin {
  const r = db.prepare(`${REQUEST_SELECT} WHERE r.id = ? AND u.is_demo = ?`).get(id, demo(viewer)) as RequestJoin | undefined;
  if (!r) throw notFound('Request');
  return r;
}

export function decideRequest(db: DB, viewer: Viewer, id: number, decision: 'approved' | 'returned', note: string | undefined, now: Now = new Date()): CreditRequestView {
  const r = realmRequest(db, viewer, id);
  if (r.status !== 'requested') throw new HttpError(409, 'This request has already been decided.', 'conflict');
  const clean = (note ?? '').trim();
  if (decision === 'returned' && !clean) throw invalid('Add a note so they know why it came back.');
  if (clean.length > 2000) throw invalid('Keep the note under 2,000 characters.');
  if (decision === 'approved') {
    // Held credits can stop being covered after a change of history; approve only what their credits still cover.
    const l = ledgerFor(db, r.user_id, now);
    if (l.uncovered.some((u) => u.requestId === id)) {
      throw new HttpError(409, `Their credits no longer cover this request (${l.totals.availableNow.toLocaleString('en-US')} available besides what is held). Return it with a note, or add credits by hand first.`, 'would_overdraw');
    }
    // At most 400 approved in an Eastern month. Waiting requests already count against this month, so this only
    // catches requests made under the earlier rule; kept as a safety net.
    const cur = monthOfInstant(now);
    const approvedThisMonth = (db.prepare(`SELECT amount, decided_at, month FROM credit_requests WHERE user_id = ? AND status = 'approved'`).all(r.user_id) as { amount: number; decided_at: string | null; month: string }[])
      .filter((x) => (x.decided_at ? monthOfInstant(x.decided_at) : x.month) === cur)
      .reduce((n, x) => n + x.amount, 0);
    if (approvedThisMonth + r.amount > MONTHLY_WITHDRAWAL_LIMIT) {
      throw new HttpError(409, `${approvedThisMonth.toLocaleString('en-US')} credits are already approved for them this month (${MONTHLY_WITHDRAWAL_LIMIT} a month). Approve this one next month, or return it with a note.`, 'over_limit');
    }
  }
  db.prepare('UPDATE credit_requests SET status = ?, director_note = ?, decided_by = ?, decided_at = ? WHERE id = ?').run(decision, clean, viewer.user.id, isoOf(now), id);
  const after = realmRequest(db, viewer, id);
  return requestView(after, { name: after.person, decidedByName: after.decider });
}

/* ---------- Director: overview, person, candidates ---------- */

function personRow(db: DB, u: { id: number; name: string; email: string; dreamer_id: number | null; is_dummy: number }, now: Now): CreditPersonRow {
  const l = ledgerFor(db, u.id, now);
  const rows = enrollmentsOf(db, u.id);
  const open = [...rows].reverse().find((r) => r.status === 'enrolled');
  const latest = open ?? [...rows].sort((a, b) => (a.ended_on ?? a.started_on).localeCompare(b.ended_on ?? b.started_on) || a.id - b.id).pop();
  const program = latest ? (db.prepare('SELECT id, name FROM programs WHERE id = ?').get(latest.program_id) as { id: number; name: string }) : null;
  const pending = (db.prepare(`SELECT COUNT(*) AS n FROM credit_requests WHERE user_id = ? AND status = 'requested'`).get(u.id) as { n: number }).n;
  const withUnused = l.buckets.filter((b) => !b.isExpired && b.unused > 0).sort((a, b) => a.expiresOn.localeCompare(b.expiresOn));
  const cur = open ? l.buckets.find((b) => b.programId === open.program_id)?.months.find((m) => m.month === l.currentMonth) : undefined;
  return {
    userId: u.id, name: u.name, ...(u.is_dummy ? { isDummy: true as const } : {}), email: u.email, dreamerId: u.dreamer_id, program, enrollmentStatus: latest?.status ?? null,
    dropped: !open && latest?.status === 'dropped', dropReason: !open && latest && isOneOf(DROP_REASONS, latest.drop_reason) ? (latest.drop_reason as DropReason) : null,
    creditsOn: l.creditsOn, everOn: rows.some((r) => r.credits_on || r.credits_on_at),
    available: l.totals.availableNow, comingLater: l.totals.comingLater, held: l.totals.held, used: l.totals.used, earned: l.totals.earned,
    expired: l.totals.expired, forfeited: l.totals.forfeited, expiresOn: withUnused[0]?.expiresOn ?? null, expiryLevel: l.expiry?.level ?? 'none',
    thisMonth: cur ? { state: cur.state, checks: cur.checks } : null,
    surveysOutstanding: l.blockingSurveys.map((s) => s.title), pendingRequests: pending,
  };
}

/** Everyone in the realm with a program history or any credit record. */
export function creditOverview(db: DB, viewer: Viewer, now: Now = new Date()): CreditOverview {
  const people = db.prepare(
    `SELECT u.id, u.name, u.email, u.is_dummy, d.id AS dreamer_id FROM users u LEFT JOIN dreamers d ON d.user_id = u.id
     WHERE ${COUNTED('u')} AND (EXISTS (SELECT 1 FROM program_enrollments e WHERE e.user_id = u.id)
       OR EXISTS (SELECT 1 FROM credit_adjustments a WHERE a.user_id = u.id) OR EXISTS (SELECT 1 FROM credit_requests r WHERE r.user_id = u.id))
     ORDER BY u.name COLLATE NOCASE, u.id`,
  ).all(demo(viewer)) as { id: number; name: string; email: string; dreamer_id: number | null; is_dummy: number }[];
  return {
    people: people.map((u) => personRow(db, u, now)),
    pendingRequests: pendingCreditRequestCount(db, viewer),
    programs: listPrograms(db, viewer),
    currentMonth: monthOfInstant(now),
  };
}

export function creditPersonDetail(db: DB, viewer: Viewer, userId: number, now: Now = new Date()): CreditPersonDetail {
  const u = realmUser(db, viewer, userId);
  const d = db.prepare('SELECT d.id, d.status, c.name AS coach FROM dreamers d LEFT JOIN users c ON c.id = d.coach_user_id WHERE d.user_id = ?').get(userId) as { id: number; status: string; coach: string | null } | undefined;
  const adjustments: CreditAdjustmentView[] = (db.prepare(
    `SELECT a.*, p.name AS program, c.name AS creator, x.name AS undoer FROM credit_adjustments a JOIN programs p ON p.id = a.program_id
     LEFT JOIN users c ON c.id = a.created_by LEFT JOIN users x ON x.id = a.undone_by WHERE a.user_id = ? ORDER BY a.created_at DESC, a.id DESC`,
  ).all(userId) as (AdjustmentRow & { program: string; creator: string | null; undoer: string | null })[]).map((a) => ({
    id: a.id, userId: a.user_id, programId: a.program_id, programName: a.program, kind: a.kind, month: a.month, amount: a.amount, reason: a.reason,
    reasonVisible: !!a.reason_visible, createdAt: a.created_at, createdByName: a.creator, undoneAt: a.undone_at, undoneByName: a.undoer,
  }));
  const requests = (db.prepare(`${REQUEST_SELECT} WHERE r.user_id = ? ORDER BY r.created_at DESC, r.id DESC`).all(userId) as RequestJoin[])
    .map((r) => requestView(r, { name: r.person, decidedByName: r.decider }));
  return {
    person: { userId: u.id, name: u.name, email: u.email, dreamerId: d?.id ?? null, dreamerStatus: d?.status ?? null, coachName: d?.coach ?? null, ...(u.is_dummy ? { isDummy: true as const } : {}) },
    ledger: ledgerFor(db, userId, now),
    creditsVisible: creditsOnFor(db, userId),
    enrollments: enrollmentsOf(db, userId).map((e) => enrollmentView(db, e)),
    adjustments,
    requests,
    sessions: attendedSessions(db, userId, now),
  };
}

/** People the Turn on dialog can pick from, with their orgs and groups so the client can expand either into a checklist. */
export function creditCandidates(db: DB, viewer: Viewer): CreditCandidates {
  const users = db.prepare(`SELECT id, name, email, role, views, is_dummy FROM users u WHERE ${COUNTED('u')} AND ${HAS_VIEW('u', 'dreamer')} ORDER BY name COLLATE NOCASE, id`).all(demo(viewer)) as (UserRow & { is_dummy: number })[];
  const orgsOf = db.prepare('SELECT org_id FROM org_members WHERE user_id = ? ORDER BY org_id');
  const groupsOf = db.prepare(`SELECT group_id FROM group_members WHERE user_id = ? AND status = 'member' ORDER BY group_id`);
  const enr = db.prepare('SELECT id, program_id, status, credits_on FROM program_enrollments WHERE user_id = ? ORDER BY id');
  return {
    people: users.map((u) => ({
      userId: u.id, name: u.name, ...(u.is_dummy ? { isDummy: true as const } : {}), email: u.email, isStaff: hasView(u, 'coach') || hasView(u, 'director'),
      orgIds: (orgsOf.all(u.id) as { org_id: number }[]).map((r) => r.org_id),
      groupIds: (groupsOf.all(u.id) as { group_id: number }[]).map((r) => r.group_id),
      enrollments: (enr.all(u.id) as { id: number; program_id: number; status: EnrollmentStatus; credits_on: number }[]).map((r) => ({ id: r.id, programId: r.program_id, status: r.status, creditsOn: !!r.credits_on })),
    })),
    orgs: db.prepare('SELECT id, name FROM orgs WHERE is_demo = ? AND archived_at IS NULL ORDER BY name COLLATE NOCASE').all(demo(viewer)) as { id: number; name: string }[],
    groups: db.prepare('SELECT id, name, kind FROM groups WHERE is_demo = ? AND archived_at IS NULL ORDER BY name COLLATE NOCASE').all(demo(viewer)) as { id: number; name: string; kind: string }[],
  };
}
