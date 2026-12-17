/**
 * Personal KPIs for the Dream Team, and the Dream Team KPI review.
 *
 * Every coach and Director sets their own KPIs for their role and logs values over time. A person sees their
 * own KPIs; Directors see everyone's in their realm. Coaches never see another coach's KPIs or reviews (404).
 *
 * A Dream Team KPI review is a session a Director runs with one coach or Director (never themselves): a new
 * value and a comment per KPI, shared notes, commitments, and private notes that only Directors read. The
 * person being reviewed opens it read-only, can tick their commitments, and is never sent the private notes.
 * Nothing here touches dreamer entries.
 */
import type { DB } from './db.ts';
import { nowIso } from './db.ts';
import { HAS_VIEW, initials, parseViews, type Viewer } from './auth.ts';
import { HttpError } from './commands.ts';
import type {
  Kpi, KpiBoard, KpiCadence, KpiCommitment, KpiDirection, KpiEntry, KpiEntryInput, KpiEntrySource, KpiInput, KpiPerson, KpiReview, KpiReviewItem,
  KpiReviewPatch, KpiReviewStatus, KpiReviewSummary, KpiRole, KpiStatus, KpiTeamMember, Role,
} from '../shared/types.ts';

const demo = (v: Viewer) => (v.isDemo ? 1 : 0);
const isDirector = (v: Viewer) => v.user.role === 'director';
const person = (id: number, name: string, isDummy?: number): KpiPerson => ({ id, name, initials: initials(name), ...(isDummy ? { isDummy: true as const } : {}) });
const notFound = (what: string) => new HttpError(404, `${what} not found.`, 'not_found');
function staffOnly(v: Viewer) {
  if (v.user.role === 'dreamer') throw new HttpError(403, 'KPIs are for coaches and Directors.', 'forbidden');
}

/* ---------- People ---------- */

interface StaffRow { id: number; name: string; role: string; views: string; is_dummy: number }
const staffRoles = (u: { role: string; views: string }): KpiRole[] => parseViews(u.views, u.role as Role).filter((r): r is KpiRole => r !== 'dreamer');
/**
 * One rule for every route here: KPIs and reviews belong to people who are on the Dream Team now. Someone who
 * no longer has a coach or Director view is not found anywhere in this feature (their history stays in the
 * database and in the Directors' CSV exports, and comes back if they rejoin).
 */
const IS_STAFF = (alias: string) => `(${HAS_VIEW(alias, 'coach')} OR ${HAS_VIEW(alias, 'director')})`;

/** A coach or Director in the viewer's realm, or undefined. */
function staffMember(db: DB, v: Viewer, id: number): StaffRow | undefined {
  return db.prepare(`SELECT u.id, u.name, u.role, u.views, u.is_dummy FROM users u WHERE u.id = ? AND u.is_demo = ? AND ${IS_STAFF('u')}`).get(id, demo(v)) as StaffRow | undefined;
}
/** The person whose KPIs the viewer is asking about: themselves, or (Directors only) anyone on the team. */
function subject(db: DB, v: Viewer, userId: number | null | undefined): StaffRow {
  staffOnly(v);
  const id = userId ?? v.user.id;
  const u = id === v.user.id || isDirector(v) ? staffMember(db, v, id) : undefined;
  if (!u) throw notFound('Person');
  return u;
}

/* ---------- Periods, status and progress ---------- */

/** Minutes east of UTC where the viewer is (their browser says so on each request); 0 when unknown. */
const tz = (v: Viewer) => v.tzOffsetMin ?? 0;
/**
 * First day of the cadence period that holds `now`: the week's Monday, the 1st of the month, or of the quarter.
 * Days are the viewer's own (`offsetMin` minutes east of UTC), so a value logged on Monday morning in Auckland
 * counts for that week even though it is still Sunday in UTC.
 */
export function periodStart(cadence: KpiCadence, now = new Date(), offsetMin = 0): string {
  const local = new Date(now.getTime() + offsetMin * 60000);
  const y = local.getUTCFullYear(); const m = local.getUTCMonth(); const d = local.getUTCDate();
  const start = cadence === 'weekly' ? new Date(Date.UTC(y, m, d - ((local.getUTCDay() + 6) % 7)))
    : cadence === 'monthly' ? new Date(Date.UTC(y, m, 1)) : new Date(Date.UTC(y, m - (m % 3), 1));
  return start.toISOString().slice(0, 10);
}
/** The moment that period starts: midnight of its first day where the viewer is, as an ISO instant. */
export function periodStartAt(cadence: KpiCadence, now = new Date(), offsetMin = 0): string {
  return new Date(Date.parse(`${periodStart(cadence, now, offsetMin)}T00:00:00.000Z`) - offsetMin * 60000).toISOString();
}
export function kpiStatus(direction: KpiDirection, target: number | null, value: number | null): KpiStatus {
  if (target == null) return 'no_target';
  if (value == null) return 'no_data';
  return (direction === 'up' ? value >= target : value <= target) ? 'on_target' : 'off_target';
}
/** 0–100: how far the value is toward the target. Higher-is-better counts up to it; lower-is-better closes in on it. */
export function kpiProgress(direction: KpiDirection, target: number | null, value: number | null): number | null {
  if (target == null || value == null) return null;
  if (direction === 'up' ? value >= target : value <= target) return 100;
  const f = direction === 'up' ? (target > 0 ? value / target : 0) : (value > 0 ? target / value : 0);
  return Math.max(0, Math.min(99, Math.round(f * 100)));
}
const round = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Dates may be back-dated but not in the future. A bare day (YYYY-MM-DD) is kept at midday where the person
 * is, so it shows as that day on their screen and falls in the right week, month or quarter.
 */
export function entryDate(input: string | undefined, offsetMin?: number): string {
  if (!input) return nowIso();
  const now = Date.now();
  if (/^\d{4}-\d{2}-\d{2}$/.test(input)) {
    const noon = Date.parse(`${input}T12:00:00.000Z`) - (offsetMin ?? 0) * 60000;
    if (Number.isNaN(noon)) throw new HttpError(400, 'Invalid date.', 'invalid');
    // Today's midday can be up to 12 hours away. Without knowing where the person is, "today" can also be a day ahead of UTC.
    if (noon > now + (offsetMin == null ? 26 : 12) * 3600000) throw new HttpError(400, 'That date is still to come. Choose today or earlier.', 'invalid');
    return new Date(Math.min(noon, now)).toISOString();
  }
  const t = Date.parse(input);
  if (Number.isNaN(t)) throw new HttpError(400, 'Invalid date.', 'invalid');
  if (t > now + 5 * 60000) throw new HttpError(400, 'That date is still to come. Choose today or earlier.', 'invalid');
  return new Date(t).toISOString();
}
function entryValue(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new HttpError(400, 'Enter a number.', 'invalid');
  return value;
}

/* ---------- KPIs ---------- */

interface KpiRow {
  id: number; user_id: number; owner_name: string; role: KpiRole; name: string; description: string; unit: string; direction: KpiDirection; target: number | null;
  cadence: KpiCadence; archived_at: string | null; created_by: number | null; creator_name: string | null; created_at: string; owner_role: string; owner_views: string;
}
const KPI_SELECT = `SELECT k.*, u.name AS owner_name, u.role AS owner_role, u.views AS owner_views, c.name AS creator_name FROM kpis k JOIN users u ON u.id = k.user_id LEFT JOIN users c ON c.id = k.created_by`;
interface EntryRow { id: number; kpi_id: number; value: number; note: string; occurred_at: string; source: KpiEntrySource; review_id: number | null; created_by: number | null; by_name: string | null; user_id: number; review_status: KpiReviewStatus | null }
const ENTRY_SELECT = `SELECT e.*, b.name AS by_name, k.user_id, rv.status AS review_status FROM kpi_entries e JOIN kpis k ON k.id = e.kpi_id LEFT JOIN users b ON b.id = e.created_by LEFT JOIN kpi_reviews rv ON rv.id = e.review_id`;

/** The owner changes what they logged themselves; a value recorded in a review belongs to the Directors. */
const ownsEntry = (v: Viewer, e: EntryRow) => (e.source === 'review' ? isDirector(v) && e.user_id !== v.user.id : e.user_id === v.user.id);
/** ...and a value recorded in a review can only change while that review is under way, like the rest of it. */
const reviewClosed = (e: EntryRow) => e.source === 'review' && e.review_status === 'completed';
const canEditEntry = (v: Viewer, e: EntryRow) => ownsEntry(v, e) && !reviewClosed(e);
const toEntry = (v: Viewer, e: EntryRow): KpiEntry => ({
  id: e.id, kpiId: e.kpi_id, value: e.value, note: e.note, occurredAt: e.occurred_at, source: e.source, reviewId: e.review_id,
  by: e.created_by != null && e.by_name != null ? { id: e.created_by, name: e.by_name } : null, canEdit: canEditEntry(v, e),
});

/** The owner still holds the role this KPI is for. A KPI for a role they have left is kept, but read-only. */
const roleHeld = (k: KpiRow) => staffRoles({ role: k.owner_role, views: k.owner_views }).includes(k.role);
/** Counts toward what is due, what a review covers and the team figures: not archived, and for a role the owner holds. */
const isActive = (k: KpiRow) => !k.archived_at && roleHeld(k);

/**
 * `asOf` gives the KPI as it stood at that moment (a completed review is a record of its day): later entries
 * are left out, except the one recorded in `reviewId` itself, and nothing is "due".
 */
function toKpi(db: DB, v: Viewer, k: KpiRow, at?: { asOf: string; reviewId: number }): Kpi {
  const rows = at
    ? db.prepare(`${ENTRY_SELECT} WHERE e.kpi_id = ? AND (e.occurred_at <= ? OR e.review_id = ?) ORDER BY e.occurred_at DESC, e.id DESC LIMIT 200`).all(k.id, at.asOf, at.reviewId)
    : db.prepare(`${ENTRY_SELECT} WHERE e.kpi_id = ? ORDER BY e.occurred_at DESC, e.id DESC LIMIT 200`).all(k.id);
  const entries = (rows as EntryRow[]).reverse().map((e) => toEntry(v, e));
  const latest = entries.at(-1) ?? null;
  const previous = entries.at(-2) ?? null;
  const change = latest && previous ? round(latest.value - previous.value) : null;
  const mine = k.user_id === v.user.id;
  const held = roleHeld(k);
  return {
    id: k.id, owner: person(k.user_id, k.owner_name), role: k.role, roleHeld: held, name: k.name, description: k.description, unit: k.unit, direction: k.direction, target: k.target,
    cadence: k.cadence, archivedAt: k.archived_at, createdAt: k.created_at,
    setBy: k.created_by != null && k.created_by !== k.user_id && k.creator_name != null ? { id: k.created_by, name: k.creator_name } : null,
    latest, previousValue: previous?.value ?? null, change,
    trend: change == null ? null : change === 0 ? 'flat' : (change > 0) === (k.direction === 'up') ? 'better' : 'worse',
    status: kpiStatus(k.direction, k.target, latest?.value ?? null), progress: kpiProgress(k.direction, k.target, latest?.value ?? null),
    due: !at && isActive(k) && !(latest && latest.occurredAt >= periodStartAt(k.cadence, new Date(), tz(v))), periodStart: periodStart(k.cadence, new Date(), tz(v)), entries,
    canEdit: mine || isDirector(v), canLog: mine && isActive(k),
  };
}

/** A KPI the viewer may see: their own, or (Directors) anyone's in their realm. Anything else is 404. */
function kpiRow(db: DB, v: Viewer, id: number): KpiRow {
  staffOnly(v);
  const k = db.prepare(`${KPI_SELECT} WHERE k.id = ? AND u.is_demo = ? AND ${IS_STAFF('u')}`).get(id, demo(v)) as KpiRow | undefined;
  if (!k || (k.user_id !== v.user.id && !isDirector(v))) throw notFound('KPI');
  return k;
}
const kpisOf = (db: DB, userId: number, where = '') => db.prepare(`${KPI_SELECT} WHERE k.user_id = ? ${where} ORDER BY k.archived_at IS NOT NULL, k.role, k.id`).all(userId) as KpiRow[];

export function listKpis(db: DB, v: Viewer, userId?: number | null): KpiBoard {
  const u = subject(db, v, userId);
  const isMe = u.id === v.user.id;
  return { person: person(u.id, u.name, u.is_dummy), roles: staffRoles(u), isMe, canAdd: isMe || isDirector(v), kpis: kpisOf(db, u.id).map((k) => toKpi(db, v, k)) };
}
export const getKpi = (db: DB, v: Viewer, id: number): Kpi => toKpi(db, v, kpiRow(db, v, id));

const text = (s: string | undefined, max: number) => s?.trim().slice(0, max);

export function createKpi(db: DB, v: Viewer, input: KpiInput): Kpi {
  const u = subject(db, v, input.userId);
  const name = text(input.name, 120);
  if (!name) throw new HttpError(400, 'Give the KPI a name.', 'invalid');
  const roles = staffRoles(u);
  // Your own KPI is for the view you are in; one a Director adds for someone is for the role that person holds.
  const role = input.role ?? (u.id === v.user.id ? (v.user.role as KpiRole) : roles.includes('coach') ? 'coach' : 'director');
  if (!roles.includes(role)) throw new HttpError(400, `${u.id === v.user.id ? 'You are' : `${u.name} is`} not a ${role === 'director' ? 'Director' : 'coach'}.`, 'invalid');
  const now = nowIso();
  const id = Number(db.prepare('INSERT INTO kpis (user_id, role, name, description, unit, direction, target, cadence, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(u.id, role, name, text(input.description, 2000) ?? '', text(input.unit, 40) ?? '', input.direction ?? 'up', input.target ?? null, input.cadence ?? 'monthly', v.user.id, now, now).lastInsertRowid);
  return getKpi(db, v, id);
}

export function updateKpi(db: DB, v: Viewer, id: number, input: KpiInput): Kpi {
  const k = kpiRow(db, v, id); // only the owner or a Director gets this far
  const name = text(input.name, 120);
  if (input.name !== undefined && !name) throw new HttpError(400, 'Give the KPI a name.', 'invalid');
  if (input.role !== undefined && input.role !== k.role) {
    const owner = staffMember(db, v, k.user_id);
    if (!owner || !staffRoles(owner).includes(input.role)) throw new HttpError(400, `${k.owner_name} is not a ${input.role === 'director' ? 'Director' : 'coach'}.`, 'invalid');
  }
  db.prepare('UPDATE kpis SET name = COALESCE(?, name), description = COALESCE(?, description), unit = COALESCE(?, unit), direction = COALESCE(?, direction), target = CASE WHEN ? = 1 THEN ? ELSE target END, cadence = COALESCE(?, cadence), role = COALESCE(?, role), archived_at = ?, updated_at = ? WHERE id = ?').run(
    name ?? null, text(input.description, 2000) ?? null, text(input.unit, 40) ?? null, input.direction ?? null, input.target !== undefined ? 1 : 0, input.target ?? null, input.cadence ?? null, input.role ?? null,
    input.archived === undefined ? k.archived_at : input.archived ? (k.archived_at ?? nowIso()) : null, nowIso(), id,
  );
  return getKpi(db, v, id);
}

/* ---------- Entries ---------- */

/** The owner logs a value. (Directors record values inside a review instead.) */
export function addEntry(db: DB, v: Viewer, kpiId: number, input: KpiEntryInput): Kpi {
  const k = kpiRow(db, v, kpiId);
  if (k.user_id !== v.user.id) throw new HttpError(403, 'Only the person whose KPI this is logs its values. A Director can record one in a Dream Team KPI review.', 'forbidden');
  if (k.archived_at) throw new HttpError(400, 'Restore this KPI before logging a value.', 'invalid');
  if (!roleHeld(k)) throw new HttpError(400, `This KPI is for the ${k.role === 'director' ? 'Director' : 'coach'} role, which you no longer hold. Edit it to move it to your current role, or archive it.`, 'invalid');
  db.prepare(`INSERT INTO kpi_entries (kpi_id, value, note, occurred_at, source, created_by, created_at) VALUES (?, ?, ?, ?, 'self', ?, ?)`)
    .run(kpiId, entryValue(input.value), text(input.note, 1000) ?? '', entryDate(input.occurredAt, v.tzOffsetMin), v.user.id, nowIso());
  return getKpi(db, v, kpiId);
}

function editableEntry(db: DB, v: Viewer, entryId: number): EntryRow {
  staffOnly(v);
  const e = db.prepare(`${ENTRY_SELECT} JOIN users u ON u.id = k.user_id WHERE e.id = ? AND u.is_demo = ? AND ${IS_STAFF('u')}`).get(entryId, demo(v)) as EntryRow | undefined;
  if (!e || (e.user_id !== v.user.id && !isDirector(v))) throw notFound('Entry');
  if (!ownsEntry(v, e)) throw new HttpError(403, e.source === 'review' ? 'This value was recorded in a review. Only a Director can change it.' : 'Only the person who logged this can change it.', 'forbidden');
  if (reviewClosed(e)) throw new HttpError(400, 'This value was recorded in a completed review. Reopen the review to change it.', 'invalid');
  return e;
}
export function updateEntry(db: DB, v: Viewer, entryId: number, input: KpiEntryInput): Kpi {
  const e = editableEntry(db, v, entryId);
  db.prepare('UPDATE kpi_entries SET value = ?, note = COALESCE(?, note), occurred_at = ? WHERE id = ?')
    .run(input.value === undefined ? e.value : entryValue(input.value), text(input.note, 1000) ?? null, input.occurredAt === undefined ? e.occurred_at : entryDate(input.occurredAt, v.tzOffsetMin), entryId);
  return getKpi(db, v, e.kpi_id);
}
export function deleteEntry(db: DB, v: Viewer, entryId: number): Kpi {
  const e = editableEntry(db, v, entryId);
  db.prepare('DELETE FROM kpi_entries WHERE id = ?').run(entryId);
  return getKpi(db, v, e.kpi_id);
}

/* ---------- Dream Team KPI reviews ---------- */

interface ReviewRow {
  id: number; subject_user_id: number; subject_name: string; director_user_id: number | null; director_name: string | null; status: KpiReviewStatus;
  notes: string; private_notes: string; commitments: string; started_at: string; completed_at: string | null;
}
const REVIEW_SELECT = `SELECT r.*, s.name AS subject_name, d.name AS director_name FROM kpi_reviews r JOIN users s ON s.id = r.subject_user_id LEFT JOIN users d ON d.id = r.director_user_id`;
const parseCommitments = (json: string): KpiCommitment[] => { try { return JSON.parse(json) as KpiCommitment[]; } catch { return []; } };
/** A Director runs any review in their realm except their own. */
const canManage = (v: Viewer, r: ReviewRow) => isDirector(v) && r.subject_user_id !== v.user.id;

function toSummary(v: Viewer, r: ReviewRow): KpiReviewSummary {
  const c = parseCommitments(r.commitments);
  return {
    id: r.id, subject: person(r.subject_user_id, r.subject_name), director: r.director_user_id != null && r.director_name != null ? person(r.director_user_id, r.director_name) : null,
    status: r.status, startedAt: r.started_at, completedAt: r.completed_at, commitments: c.length, commitmentsDone: c.filter((x) => x.done).length, canManage: canManage(v, r),
  };
}

/** Only the Directors of the realm and the person being reviewed can reach a review at all. */
function reviewAccess(db: DB, v: Viewer, id: number): { r: ReviewRow; manage: boolean } {
  staffOnly(v);
  const r = db.prepare(`${REVIEW_SELECT} WHERE r.id = ? AND s.is_demo = ? AND ${IS_STAFF('s')}`).get(id, demo(v)) as ReviewRow | undefined;
  if (!r || (r.subject_user_id !== v.user.id && !isDirector(v))) throw notFound('Review');
  return { r, manage: canManage(v, r) };
}
function managedReview(db: DB, v: Viewer, id: number): ReviewRow {
  const { r, manage } = reviewAccess(db, v, id);
  if (!manage) throw new HttpError(403, 'Only the Director running the review can do that.', 'forbidden');
  return r;
}

/**
 * Reviews of one person, newest first: the viewer's own unless a Director asks for someone else's.
 * `all` (Directors only) lists every review on the Dream Team instead.
 */
export function listReviews(db: DB, v: Viewer, userId?: number | null, all = false): KpiReviewSummary[] {
  staffOnly(v);
  if (all && !isDirector(v)) throw new HttpError(403, 'Only a Director sees the whole team’s reviews.', 'forbidden');
  const only = all && userId == null ? null : subject(db, v, userId).id;
  return (db.prepare(`${REVIEW_SELECT} WHERE s.is_demo = ? AND ${IS_STAFF('s')} ${only != null ? 'AND r.subject_user_id = ?' : ''} ORDER BY r.started_at DESC, r.id DESC`).all(...(only != null ? [demo(v), only] : [demo(v)])) as ReviewRow[])
    .map((r) => toSummary(v, r));
}

export function getReview(db: DB, v: Viewer, id: number): KpiReview {
  const { r, manage } = reviewAccess(db, v, id);
  const comments = new Map((db.prepare('SELECT kpi_id, comment FROM kpi_review_items WHERE review_id = ?').all(id) as { kpi_id: number; comment: string }[]).map((i) => [i.kpi_id, i.comment]));
  const recorded = new Map((db.prepare(`${ENTRY_SELECT} WHERE e.review_id = ?`).all(id) as EntryRow[]).map((e) => [e.kpi_id, e]));
  // While it is live the review covers every active KPI; once completed, the ones that were covered then,
  // each shown as it stood when the review was completed so the record does not move as new values come in.
  const at = r.status === 'completed' && r.completed_at ? { asOf: r.completed_at, reviewId: id } : undefined;
  const items = kpisOf(db, r.subject_user_id)
    .filter((k) => comments.has(k.id) || recorded.has(k.id) || (r.status === 'live' && isActive(k)))
    .map((k): KpiReviewItem => {
      const kpi = toKpi(db, v, k, at);
      const entry = recorded.has(k.id) ? toEntry(v, recorded.get(k.id)!) : null;
      // What the number was going into the review: the last value before the one recorded in it, or before it started.
      const cut = entry?.occurredAt ?? (at ? r.started_at : null);
      const prior = kpi.entries.filter((e) => e.id !== entry?.id && (cut == null || e.occurredAt <= cut)).at(-1) ?? null;
      return { kpi, comment: comments.get(k.id) ?? '', entry, before: prior ? { value: prior.value, occurredAt: prior.occurredAt } : null };
    });
  const { commitments: _n, commitmentsDone: _d, ...summary } = toSummary(v, r);
  return { ...summary, notes: r.notes, ...(manage ? { privateNotes: r.private_notes } : {}), commitments: parseCommitments(r.commitments), items };
}

/** Start a review with one person. If one is already under way for them, that one is returned. */
export function startReview(db: DB, v: Viewer, subjectUserId: number): KpiReview {
  staffOnly(v);
  if (!isDirector(v)) throw new HttpError(403, 'Only a Director starts a Dream Team KPI review.', 'forbidden');
  if (subjectUserId === v.user.id) throw new HttpError(400, 'You cannot run your own review. Ask another Director.', 'invalid');
  const u = staffMember(db, v, subjectUserId);
  if (!u) throw notFound('Person');
  const live = db.prepare(`SELECT id FROM kpi_reviews WHERE subject_user_id = ? AND status = 'live'`).get(u.id) as { id: number } | undefined;
  if (live) return getReview(db, v, live.id);
  const id = Number(db.prepare(`INSERT INTO kpi_reviews (subject_user_id, director_user_id, status, started_at) VALUES (?, ?, 'live', ?)`).run(u.id, v.user.id, nowIso()).lastInsertRowid);
  return getReview(db, v, id);
}

/**
 * The Director's list replaces the stored one, except for ticks: a commitment sent without `done` keeps the
 * tick it has, so saving new wording never undoes a tick the other person has just made.
 */
function cleanCommitments(input: NonNullable<KpiReviewPatch['commitments']>, stored: KpiCommitment[]): KpiCommitment[] {
  const ids = new Set<string>();
  const was = new Map(stored.map((c) => [c.id, c.done]));
  return input.slice(0, 30).map((c) => ({ id: text(c.id, 20) ?? '', text: text(c.text, 300) ?? '', done: c.done ?? was.get(text(c.id, 20) ?? '') ?? false })).filter((c) => c.text).map((c) => {
    while (!c.id || ids.has(c.id)) c.id = `c${Math.random().toString(36).slice(2, 8)}`;
    ids.add(c.id);
    return c;
  });
}

export function updateReview(db: DB, v: Viewer, id: number, patch: KpiReviewPatch): KpiReview {
  const { r, manage } = reviewAccess(db, v, id);
  if (!manage) {
    // The person being reviewed can tick their commitments, and nothing else.
    if (patch.notes !== undefined || patch.privateNotes !== undefined || patch.status !== undefined || patch.items !== undefined) throw new HttpError(403, 'Only the Director running the review can change it. You can tick off your commitments.', 'forbidden');
    const done = new Map((patch.commitments ?? []).filter((c) => c.id && typeof c.done === 'boolean').map((c) => [c.id!, c.done!]));
    const next = parseCommitments(r.commitments).map((c) => (done.has(c.id) ? { ...c, done: done.get(c.id)! } : c));
    db.prepare('UPDATE kpi_reviews SET commitments = ? WHERE id = ?').run(JSON.stringify(next), id);
    return getReview(db, v, id);
  }
  if (patch.status === 'live' && r.status === 'completed' && db.prepare(`SELECT 1 FROM kpi_reviews WHERE subject_user_id = ? AND status = 'live'`).get(r.subject_user_id)) throw new HttpError(400, 'Another review with this person is already under way.', 'invalid');
  const mine = new Set((db.prepare('SELECT id FROM kpis WHERE user_id = ?').all(r.subject_user_id) as { id: number }[]).map((k) => k.id));
  for (const i of patch.items ?? []) if (!mine.has(i.kpiId)) throw new HttpError(400, 'That KPI does not belong to this person.', 'invalid');
  const status = patch.status ?? r.status;
  // A completed review keeps the KPIs it covered: comments can be tidied, but no KPI is added to the record.
  if (r.status === 'completed' && status === 'completed' && patch.items?.length) {
    const covered = new Set([
      ...(db.prepare('SELECT kpi_id FROM kpi_review_items WHERE review_id = ?').all(id) as { kpi_id: number }[]).map((i) => i.kpi_id),
      ...(db.prepare('SELECT kpi_id FROM kpi_entries WHERE review_id = ?').all(id) as { kpi_id: number }[]).map((i) => i.kpi_id),
    ]);
    if (patch.items.some((i) => !covered.has(i.kpiId))) throw new HttpError(400, 'That KPI was not part of this review. Reopen the review to add it.', 'invalid');
  }
  db.transaction(() => {
    const upsert = db.prepare('INSERT INTO kpi_review_items (review_id, kpi_id, comment) VALUES (?, ?, ?) ON CONFLICT(review_id, kpi_id) DO UPDATE SET comment = excluded.comment');
    for (const i of patch.items ?? []) upsert.run(id, i.kpiId, i.comment.trim().slice(0, 2000));
    // Completing keeps a record of which KPIs the review covered.
    if (status === 'completed' && r.status === 'live') {
      const cover = db.prepare(`INSERT OR IGNORE INTO kpi_review_items (review_id, kpi_id, comment) VALUES (?, ?, '')`);
      for (const k of kpisOf(db, r.subject_user_id).filter(isActive)) cover.run(id, k.id);
    }
    db.prepare('UPDATE kpi_reviews SET notes = COALESCE(?, notes), private_notes = COALESCE(?, private_notes), commitments = ?, status = ?, completed_at = ? WHERE id = ?').run(
      text(patch.notes, 8000) ?? null, text(patch.privateNotes, 8000) ?? null, patch.commitments ? JSON.stringify(cleanCommitments(patch.commitments, parseCommitments(r.commitments))) : r.commitments,
      status, status === 'completed' ? (r.completed_at ?? nowIso()) : null, id,
    );
  })();
  return getReview(db, v, id);
}

/** Record a KPI's value during a live review. Recording again for the same KPI replaces the value. */
export function recordReviewEntry(db: DB, v: Viewer, id: number, input: { kpiId: number; value: number; note?: string }): KpiReview {
  const r = managedReview(db, v, id);
  if (r.status !== 'live') throw new HttpError(400, 'This review is completed. Reopen it to record a value.', 'invalid');
  const k = db.prepare('SELECT id, archived_at FROM kpis WHERE id = ? AND user_id = ?').get(input.kpiId, r.subject_user_id) as { id: number; archived_at: string | null } | undefined;
  if (!k) throw new HttpError(400, 'That KPI does not belong to this person.', 'invalid');
  if (k.archived_at) throw new HttpError(400, 'Restore this KPI before recording a value.', 'invalid');
  const value = entryValue(input.value);
  const existing = db.prepare('SELECT id FROM kpi_entries WHERE review_id = ? AND kpi_id = ?').get(id, k.id) as { id: number } | undefined;
  if (existing) db.prepare('UPDATE kpi_entries SET value = ?, note = COALESCE(?, note), created_by = ? WHERE id = ?').run(value, text(input.note, 1000) ?? null, v.user.id, existing.id);
  else db.prepare(`INSERT INTO kpi_entries (kpi_id, value, note, occurred_at, source, review_id, created_by, created_at) VALUES (?, ?, ?, ?, 'review', ?, ?, ?)`).run(k.id, value, text(input.note, 1000) ?? '', nowIso(), id, v.user.id, nowIso());
  return getReview(db, v, id);
}

/** Remove a review started by mistake, along with any values recorded in it. A completed review is history and stays. */
export function deleteReview(db: DB, v: Viewer, id: number): { ok: true } {
  const r = managedReview(db, v, id);
  if (r.status !== 'live') throw new HttpError(400, 'This review is completed, so it stays in the history. Reopen it first if it really needs to be discarded.', 'invalid');
  db.prepare('DELETE FROM kpi_reviews WHERE id = ?').run(id);
  return { ok: true };
}

/* ---------- Director team view ---------- */

export function teamOverview(db: DB, v: Viewer): KpiTeamMember[] {
  if (!isDirector(v)) throw new HttpError(403, 'Only a Director sees the whole team’s KPIs.', 'forbidden');
  const staff = db.prepare(`SELECT u.id, u.name, u.role, u.views, u.is_dummy FROM users u WHERE u.is_demo = ? AND ${IS_STAFF('u')} ORDER BY u.name COLLATE NOCASE`).all(demo(v)) as StaffRow[];
  const last = db.prepare(`SELECT id, completed_at FROM kpi_reviews WHERE subject_user_id = ? AND status = 'completed' ORDER BY completed_at DESC LIMIT 1`);
  const live = db.prepare(`SELECT id FROM kpi_reviews WHERE subject_user_id = ? AND status = 'live'`);
  return staff.map((u) => {
    const kpis = kpisOf(db, u.id).filter(isActive).map((k) => toKpi(db, v, k));
    const count = (s: KpiStatus) => kpis.filter((k) => k.status === s).length;
    const done = last.get(u.id) as { id: number; completed_at: string } | undefined;
    return {
      person: person(u.id, u.name, u.is_dummy), roles: staffRoles(u), isMe: u.id === v.user.id, kpis: kpis.length,
      onTarget: count('on_target'), offTarget: count('off_target'), noTarget: count('no_target'), noData: count('no_data'), due: kpis.filter((k) => k.due).length,
      lastReviewAt: done?.completed_at ?? null, lastReviewId: done?.id ?? null, liveReviewId: (live.get(u.id) as { id: number } | undefined)?.id ?? null, canReview: u.id !== v.user.id,
    };
  });
}
