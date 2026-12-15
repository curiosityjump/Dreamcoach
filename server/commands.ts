/**
 * Write-side operations. Each takes a Scope so ownership and visibility rules are
 * enforced consistently: a viewer may only modify rows they can see. What a write returns
 * is read back through the same Scope, so it is exactly what a GET would show (null when
 * the written row is not visible, e.g. a private entry saved while private entries are hidden).
 */
import type { DB } from './db.ts';
import { ACHIEVED_AT_SQL, nowIso } from './db.ts';
import { randomId } from './ids.ts';
import type { Scope } from './privacy.ts';
import { INC } from './privacy.ts';
import * as q from './queries.ts';
import { timelineProblem } from '../shared/actionTimeline.ts';
import type { ActionItem, ActionTimeline, ActionTimelineKind, ActionUpdate, CheckIn, CheckInInput, CoachingSession, Dream, DreamInput, DreamPatch, JournalEntry, JournalKind, ProgressEntry, RatingEntry } from '../shared/types.ts';
import { MAX_FOCUS_DREAMS, isDreamArea, isDreamHorizon, isTargetMonth } from '../shared/dreams.ts';
import type { RatingCategory } from '../shared/care.ts';
import { roundScore, scoreError, type ScoreKind } from '../shared/score.ts';

export class HttpError extends Error {
  constructor(public status: number, message: string, public code = 'error') {
    super(message);
  }
}

/**
 * Ratings (0 to 10) and progress (0 to 100) take at most one decimal (owner decision #174). A value outside the
 * range or with more decimals is refused with the reason, never quietly rounded or clamped; what is stored is
 * rounded to one decimal so floating point noise (7.500000001) never reaches the database.
 */
function checkedScore(v: number, kind: ScoreKind): number {
  const err = scoreError(v, kind);
  if (err) throw new HttpError(400, err, 'invalid');
  return roundScore(v);
}
const checkedRating = (v: number) => checkedScore(v, 'rating');
const checkedProgress = (v: number) => checkedScore(v, 'progress');

/** Entries and sessions record what already happened; a few minutes of clock difference are tolerated. */
const FUTURE_SLACK_MS = 5 * 60 * 1000;
function pastDate(input: string): string {
  const t = new Date(input).getTime();
  if (Number.isNaN(t)) throw new HttpError(400, 'Invalid date.', 'invalid');
  if (t > Date.now() + FUTURE_SLACK_MS) throw new HttpError(400, 'That date is still to come. Choose a date and time up to now.', 'invalid');
  return new Date(t).toISOString();
}

function assertOwner(scope: Scope, what = 'this') {
  if (!scope.isOwner) throw new HttpError(403, `Only the dreamer can change ${what}.`, 'forbidden');
}

/**
 * A dream reference must be one of this dreamer's dreams that the viewer can see: for staff (and for the owner
 * while private entries are hidden) an Only-me dream answers exactly like an id that does not exist.
 * Returns whether the dream is Only me, in which case whatever is written under it is Only me too.
 */
function assertOwnDream(db: DB, scope: Scope, dreamId: number | null | undefined): boolean {
  if (dreamId == null) return false;
  const row = db.prepare('SELECT is_private FROM dreams WHERE id = ? AND dreamer_id = ? AND (is_private = 0 OR ? = 1)').get(dreamId, scope.dreamerId, INC(scope)) as { is_private: number } | undefined;
  if (!row) throw new HttpError(400, 'Unknown dream.', 'invalid');
  return !!row.is_private;
}

/** Whether a dream is Only me (false for null / unknown ids). */
function dreamIsPrivate(db: DB, dreamId: number | null | undefined): boolean {
  if (dreamId == null) return false;
  return !!(db.prepare('SELECT is_private FROM dreams WHERE id = ?').get(dreamId) as { is_private: number } | undefined)?.is_private;
}

const dreamPrivateError = (message = 'This belongs to a dream that only you can see. Share the dream first.') => new HttpError(409, message, 'dream_private');

/**
 * "Achieved" ("Living it") is a fact about the history (DECISIONS #10): a progress entry at 100%, dated by the
 * earliest one. On a shared dream only shared entries count; on an Only-me dream, which staff never load, any
 * entry does. It is derived from the rows, never from the latest write, and it is a derived badge rather than
 * an edit of the dream, so it leaves updated_at alone and is written only when it changes. Hiding and re-sharing
 * an entry therefore leaves the dream exactly as it was.
 */
function recomputeAchieved(db: DB, dreamId: number) {
  db.prepare(`UPDATE dreams SET achieved_at = ${ACHIEVED_AT_SQL} WHERE id = ? AND achieved_at IS NOT ${ACHIEVED_AT_SQL}`).run(dreamId);
}

/* ---------- Dreams ---------- */

interface DreamRow {
  id: number; title: string; description: string; horizon: string | null; target_month: string | null; life_area: string | null;
  status: 'active' | 'on_hold' | 'let_go'; is_focus: number; is_private: number; achieved_at: string | null;
}

/** The dream as stored, when the viewer may see it (same rule as every read). */
function visibleDreamRow(db: DB, scope: Scope, dreamId: number): DreamRow {
  const row = Number.isInteger(dreamId)
    ? (db.prepare('SELECT * FROM dreams WHERE id = ? AND dreamer_id = ? AND (is_private = 0 OR ? = 1)').get(dreamId, scope.dreamerId, INC(scope)) as DreamRow | undefined)
    : undefined;
  if (!row) throw new HttpError(404, 'Dream not found.', 'not_found');
  return row;
}

/** A month or a rough timeframe, never both. Returns what to store; `undefined` leaves a column as it is. */
function resolveTimeline(input: { targetMonth?: string | null; horizon?: string | null }): { targetMonth: string | null | undefined; horizon: string | null | undefined } {
  const { targetMonth, horizon } = input;
  if (targetMonth != null && !isTargetMonth(targetMonth)) throw new HttpError(400, 'Choose a month like 2027-06.', 'invalid');
  if (horizon != null && !isDreamHorizon(horizon)) throw new HttpError(400, 'Choose one of the timeframes.', 'invalid');
  if (targetMonth != null && horizon != null) throw new HttpError(400, 'Choose a month or a rough timeframe, not both.', 'invalid');
  if (targetMonth != null) return { targetMonth, horizon: null };
  if (horizon != null) return { targetMonth: null, horizon };
  return { targetMonth, horizon };
}

function assertFocusRoom(db: DB, scope: Scope) {
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM dreams WHERE dreamer_id = ? AND is_focus = 1').get(scope.dreamerId) as { n: number };
  if (n > MAX_FOCUS_DREAMS) throw new HttpError(409, `There are ${n} focus dreams; up to ${MAX_FOCUS_DREAMS} from now on. Take one out of focus to add another.`, 'focus_full');
  if (n >= MAX_FOCUS_DREAMS) throw new HttpError(409, `You can have up to ${MAX_FOCUS_DREAMS} focus dreams. Take one out of focus first.`, 'focus_full');
}

const FOCUS_NEEDS_SHARING = 'A focus dream is one you work on with your coach, so it needs to be shared.';

export function createDream(db: DB, scope: Scope, input: DreamInput): Dream | null {
  if (!scope.isOwner && !scope.isCoachFor) throw new HttpError(403, 'Not allowed.', 'forbidden');
  const title = input.title?.trim();
  if (!title) throw new HttpError(400, 'A dream needs a title.', 'invalid');
  const timeline = resolveTimeline(input);
  if (input.lifeArea != null && !isDreamArea(input.lifeArea)) throw new HttpError(400, 'Choose one of the life areas.', 'invalid');
  if (input.isPrivate && !scope.isOwner) throw new HttpError(403, 'Only the dreamer can mark a dream Only me.', 'forbidden');
  if (input.isFocus && input.isPrivate) throw dreamPrivateError(FOCUS_NEEDS_SHARING);
  const now = nowIso();
  const id = randomId();
  db.transaction(() => {
    if (input.isFocus) assertFocusRoom(db, scope);
    db.prepare(
      `INSERT INTO dreams (id, dreamer_id, title, description, horizon, target_month, life_area, status, is_focus, is_private, sort_order, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM dreams WHERE dreamer_id = ?), ?, ?, ?)`,
    ).run(id, scope.dreamerId, title, input.description?.trim() ?? '', timeline.horizon ?? null, timeline.targetMonth ?? null, input.lifeArea ?? null, input.isFocus ? 1 : 0, input.isPrivate ? 1 : 0, scope.dreamerId, scope.viewer.user.id, now, now);
  })();
  return q.getDream(db, scope, id);
}

/**
 * Making a dream Only me makes everything in it Only me in the database (its progress updates and their notes,
 * the entries tagged with it, the intention items under it, whose updates follow them), so every `is_private = 0` filter keeps holding for it.
 * Rows that were shared are marked, so they can be shared again in one step. No updated_at moves.
 */
function hideDream(db: DB, dreamId: number) {
  db.prepare('UPDATE dream_progress SET is_private = 1, hidden_with_dream = 1 WHERE dream_id = ? AND is_private = 0').run(dreamId);
  db.prepare('UPDATE actions SET is_private = 1, hidden_with_dream = 1 WHERE dream_id = ? AND is_private = 0').run(dreamId);
  db.prepare(
    `UPDATE journal_entries SET is_private = 1, hidden_with_dream = 1
     WHERE (dream_id = ? OR progress_id IN (SELECT id FROM dream_progress WHERE dream_id = ?)) AND is_private = 0`,
  ).run(dreamId, dreamId);
  db.prepare('UPDATE dreams SET is_private = 1, is_focus = 0 WHERE id = ?').run(dreamId);
}

/** Shares what was shared before the dream was made Only me. Rows written since, or private before, stay private. */
function restoreShared(db: DB, dreamId: number) {
  // A session value comes back only while its cell is still free and its session still exists (as for a single
  // entry, see assertCanShareBack); otherwise it stays private with the dreamer.
  db.prepare(
    `UPDATE dream_progress SET is_private = 0, hidden_with_dream = 0
     WHERE dream_id = ? AND hidden_with_dream = 1 AND is_private = 1
       AND NOT (source = 'session' AND session_id IS NULL)
       AND NOT EXISTS (SELECT 1 FROM dream_progress o WHERE o.session_id = dream_progress.session_id AND o.dream_id = dream_progress.dream_id AND o.is_private = 0)`,
  ).run(dreamId);
  db.prepare('UPDATE actions SET is_private = 0, hidden_with_dream = 0 WHERE dream_id = ? AND hidden_with_dream = 1 AND is_private = 1').run(dreamId);
  db.prepare(
    `UPDATE journal_entries SET is_private = 0, hidden_with_dream = 0
     WHERE (dream_id = ? OR progress_id IN (SELECT id FROM dream_progress WHERE dream_id = ?)) AND hidden_with_dream = 1 AND is_private = 1`,
  ).run(dreamId, dreamId);
}

export function updateDream(db: DB, scope: Scope, dreamId: number, patch: DreamPatch): Dream | null {
  const row = visibleDreamRow(db, scope, dreamId);
  if (!scope.isOwner && !scope.isCoachFor) throw new HttpError(403, 'Not allowed.', 'forbidden');
  if ((patch.isPrivate !== undefined || patch.restoreShared !== undefined) && !scope.isOwner) throw new HttpError(403, 'Only the dreamer can choose who sees a dream.', 'forbidden');
  if (patch.restoreShared && patch.isPrivate !== false) throw new HttpError(400, 'Sharing earlier entries again goes with sharing the dream.', 'invalid');
  const title = patch.title?.trim();
  if (patch.title !== undefined && !title) throw new HttpError(400, 'A dream needs a title.', 'invalid');
  const timeline = resolveTimeline(patch);
  if (patch.lifeArea != null && !isDreamArea(patch.lifeArea)) throw new HttpError(400, 'Choose one of the life areas.', 'invalid');

  const willBePrivate = patch.isPrivate ?? !!row.is_private;
  const status = patch.status ?? row.status;
  if (patch.status !== undefined && patch.status !== row.status && row.achieved_at) {
    throw new HttpError(409, 'This dream is marked as lived. Change its 100% update first if that isn’t right.', 'achieved');
  }
  if (patch.isFocus) {
    if (willBePrivate) throw dreamPrivateError(FOCUS_NEEDS_SHARING);
    if (status !== 'active') throw new HttpError(409, 'Make this dream active again before putting it in focus.', 'not_active');
  }
  // On hold, let go and Only me all take a dream out of focus.
  const isFocus = willBePrivate || status !== 'active' ? 0 : patch.isFocus === undefined ? row.is_focus : patch.isFocus ? 1 : 0;
  const edited = [patch.title, patch.description, patch.targetMonth, patch.horizon, patch.lifeArea, patch.status, patch.isFocus].some((v) => v !== undefined);

  db.transaction(() => {
    // Privacy changes never move updated_at: they are not an edit of the dream.
    if (patch.isPrivate === false && row.is_private) db.prepare('UPDATE dreams SET is_private = 0 WHERE id = ?').run(dreamId);
    if (isFocus && !row.is_focus) assertFocusRoom(db, scope);
    if (edited) {
      db.prepare(
        `UPDATE dreams SET title = COALESCE(?, title), description = COALESCE(?, description),
           horizon = CASE WHEN ? = 1 THEN ? ELSE horizon END, target_month = CASE WHEN ? = 1 THEN ? ELSE target_month END,
           life_area = CASE WHEN ? = 1 THEN ? ELSE life_area END, status = ?, is_focus = ?, updated_at = ? WHERE id = ?`,
      ).run(
        title ?? null,
        patch.description?.trim() ?? null,
        timeline.horizon !== undefined ? 1 : 0,
        timeline.horizon ?? null,
        timeline.targetMonth !== undefined ? 1 : 0,
        timeline.targetMonth ?? null,
        patch.lifeArea !== undefined ? 1 : 0,
        patch.lifeArea ?? null,
        status,
        isFocus,
        nowIso(),
        dreamId,
      );
    }
    if (patch.isPrivate === true && !row.is_private) hideDream(db, dreamId);
    if (patch.isPrivate === false && patch.restoreShared) restoreShared(db, dreamId);
    if (patch.isPrivate !== undefined) recomputeAchieved(db, dreamId);
  })();
  return q.getDream(db, scope, dreamId);
}

/** Removing is only for a dream with no history; otherwise the kind path is "Let go", which keeps everything. */
export function deleteDream(db: DB, scope: Scope, dreamId: number): void {
  visibleDreamRow(db, scope, dreamId);
  assertOwner(scope, 'which dreams are in their journal');
  const used = db
    .prepare(
      `SELECT EXISTS (SELECT 1 FROM dream_progress WHERE dream_id = ?) OR EXISTS (SELECT 1 FROM journal_entries WHERE dream_id = ?) OR EXISTS (SELECT 1 FROM actions WHERE dream_id = ?) AS used`,
    )
    .get(dreamId, dreamId, dreamId) as { used: number };
  if (used.used) throw new HttpError(409, 'This dream already has history, so it can’t be removed. You can let it go instead; it stays in your journal.', 'has_history');
  db.prepare('DELETE FROM dreams WHERE id = ?').run(dreamId);
}

/* ---------- Attached notes ---------- */

function upsertAttachedNote(
  db: DB,
  scope: Scope,
  parent: { ratingId?: number; progressId?: number; dreamId?: number | null; category?: RatingCategory | null; checkInId: number | null; sessionId: number | null; occurredAt: string; source: 'session' | 'self' },
  body: string | undefined | null,
  isPrivate: boolean | undefined,
) {
  const col = parent.ratingId != null ? 'rating_id' : 'progress_id';
  const pid = parent.ratingId ?? parent.progressId!;
  const existing = db.prepare(`SELECT id, is_private FROM journal_entries WHERE ${col} = ?`).get(pid) as { id: number; is_private: number } | undefined;
  const text = body?.trim();
  const now = nowIso();
  // An explicit choice settles the note: it is no longer "shared until its dream went Only me".
  const keepMarker = isPrivate === undefined ? 1 : 0;
  // A note under an Only-me dream is Only me, whatever was asked.
  if (dreamIsPrivate(db, parent.dreamId)) isPrivate = true;
  if (existing?.is_private && !scope.includePrivate) {
    // A private note the owner cannot see right now (private entries hidden) is never changed or
    // removed blindly: clearing or re-flagging it is a no-op, and writing over it asks them to unlock.
    if (text) throw new HttpError(409, 'This entry already has a note that is hidden right now. Show private entries to edit it.', 'conflict');
    return;
  }
  if (body === undefined) {
    if (existing && isPrivate !== undefined) db.prepare('UPDATE journal_entries SET is_private = ?, hidden_with_dream = CASE WHEN ? THEN hidden_with_dream ELSE 0 END WHERE id = ?').run(isPrivate ? 1 : 0, keepMarker, existing.id);
    return;
  }
  if (!text) {
    if (existing) db.prepare('DELETE FROM journal_entries WHERE id = ?').run(existing.id);
    return;
  }
  if (existing) {
    db.prepare('UPDATE journal_entries SET body = ?, is_private = ?, hidden_with_dream = CASE WHEN ? THEN hidden_with_dream ELSE 0 END, updated_at = ? WHERE id = ?').run(
      text,
      isPrivate === undefined ? existing.is_private : isPrivate ? 1 : 0,
      keepMarker,
      now,
      existing.id,
    );
  } else {
    db.prepare(
      `INSERT INTO journal_entries (id, dreamer_id, body, occurred_at, is_private, source, session_id, check_in_id, ${col}, dream_id, category, author_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      randomId(),
      scope.dreamerId,
      text,
      parent.occurredAt,
      isPrivate ? 1 : 0,
      parent.source,
      parent.sessionId,
      parent.checkInId,
      pid,
      parent.dreamId ?? null,
      parent.category ?? null,
      scope.viewer.user.id,
      now,
      now,
    );
  }
}

/**
 * Keeps the note of a rating/progress row about to be deleted, as a standalone journal entry with the
 * same words, privacy, tags and author. Used for staff deletes (staff writes never destroy a
 * dreamer's note) and, with `onlyPrivate`, for the dreamer's deletes in hidden mode (a private note they
 * can't see is never removed blindly). It keeps the date it already counted on: a note on a session value
 * took the session's date but counted when it was written, so it now stands on that moment (created_at),
 * and clearing a value never moves the dreamer's activity back in time.
 */
function detachNote(db: DB, parent: { ratingId: number; category: RatingCategory } | { progressId: number; dreamId: number }, onlyPrivate = false) {
  const p = 'ratingId' in parent ? { col: 'rating_id', id: parent.ratingId, category: parent.category, dreamId: null } : { col: 'progress_id', id: parent.progressId, category: null, dreamId: parent.dreamId };
  const byDreamer = q.WRITTEN_BY_DREAMER('journal_entries');
  db.prepare(
    // The dreamer's own words now stand alone as one of their reflections, no longer part of the session.
    // (SQLite evaluates every SET expression against the row as it was, so ACTIVITY_AT reads it still attached.)
    `UPDATE journal_entries SET ${p.col} = NULL, check_in_id = NULL, category = COALESCE(category, ?), dream_id = COALESCE(dream_id, ?),
       occurred_at = ${q.ACTIVITY_AT('journal_entries')},
       source = CASE WHEN ${byDreamer} THEN 'self' ELSE source END,
       session_id = CASE WHEN ${byDreamer} THEN NULL ELSE session_id END
     WHERE ${p.col} = ?${onlyPrivate ? ' AND is_private = 1' : ''}`,
  ).run(p.category, p.dreamId, p.id);
}

/** A change that only flips privacy flags keeps the row's updated_at, so staff never see a row "touched" by it. */
const privacyOnly = (patch: object): number =>
  Object.entries(patch).every(([k, v]) => v === undefined || k === 'isPrivate' || k === 'notePrivate') ? 1 : 0;

/* ---------- Self check-ins ---------- */

export function createCheckIn(db: DB, scope: Scope, input: CheckInInput): CheckIn | null {
  assertOwner(scope, 'their own check-ins');
  const ratings = input.ratings ?? [];
  const progress = input.progress ?? [];
  const reflection = input.reflection?.body?.trim() ? input.reflection : null;
  if (!ratings.length && !progress.length && !reflection) throw new HttpError(400, 'Add at least one rating, progress update, or reflection.', 'invalid');
  const occurredAt = input.occurredAt ? pastDate(input.occurredAt) : nowIso();
  const now = nowIso();
  const run = db.transaction(() => {
    const checkInId = randomId();
    db.prepare('INSERT INTO check_ins (id, dreamer_id, occurred_at, created_by, created_at) VALUES (?, ?, ?, ?, ?)').run(checkInId, scope.dreamerId, occurredAt, scope.viewer.user.id, now);
    for (const r of ratings) {
      const ratingId = randomId();
      db.prepare(
        `INSERT INTO ratings (id, dreamer_id, category, value, occurred_at, source, session_id, check_in_id, recorded_by, is_private, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'self', NULL, ?, ?, ?, ?, ?)`,
      ).run(ratingId, scope.dreamerId, r.category, checkedRating(r.value), occurredAt, checkInId, scope.viewer.user.id, r.isPrivate ? 1 : 0, now, now);
      upsertAttachedNote(db, scope, { ratingId, category: r.category, checkInId, sessionId: null, occurredAt, source: 'self' }, r.note, r.notePrivate);
    }
    for (const p of progress) {
      // Under an Only-me dream the update and its note are Only me, whatever was asked.
      const dreamPrivate = assertOwnDream(db, scope, p.dreamId);
      const progressId = randomId();
      db.prepare(
        `INSERT INTO dream_progress (id, dreamer_id, dream_id, value, occurred_at, source, session_id, check_in_id, recorded_by, is_private, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'self', NULL, ?, ?, ?, ?, ?)`,
      ).run(progressId, scope.dreamerId, p.dreamId, checkedProgress(p.value), occurredAt, checkInId, scope.viewer.user.id, p.isPrivate || dreamPrivate ? 1 : 0, now, now);
      upsertAttachedNote(db, scope, { progressId, dreamId: p.dreamId, checkInId, sessionId: null, occurredAt, source: 'self' }, p.note, p.notePrivate);
      recomputeAchieved(db, p.dreamId);
    }
    if (reflection) {
      db.prepare(
        `INSERT INTO journal_entries (id, dreamer_id, body, occurred_at, is_private, source, session_id, check_in_id, author_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'self', NULL, ?, ?, ?, ?)`,
      ).run(randomId(), scope.dreamerId, reflection.body.trim(), occurredAt, reflection.isPrivate ? 1 : 0, checkInId, scope.viewer.user.id, now, now);
    }
    return checkInId;
  });
  return q.getCheckIn(db, scope, run());
}

/* ---------- Ratings ---------- */

/**
 * Who may change what on a rating/progress entry. Values: the dreamer edits their own self entries,
 * the coach edits session entries. Notes and privacy belong to the dreamer on every entry, including
 * session-recorded ones (DECISIONS #2), so a staff write can never touch a dreamer's private note.
 */
function assertEntryEdit(scope: Scope, existing: { source: 'session' | 'self' }, patch: { value?: number; isPrivate?: boolean; note?: string | null; notePrivate?: boolean }) {
  if (patch.isPrivate !== undefined || patch.notePrivate !== undefined) assertOwner(scope, 'privacy');
  if (patch.note !== undefined) assertOwner(scope, 'notes on their entries');
  const canEditValue = (scope.isOwner && existing.source === 'self') || (scope.isCoachFor && existing.source === 'session');
  if (patch.value !== undefined && !canEditValue) {
    throw new HttpError(403, existing.source === 'session' ? 'Session values are recorded by your coach. You can still add a note or make this entry private.' : 'Not allowed.', 'forbidden');
  }
}

/**
 * A private session value can be shared again only while its cell is free: each session cell holds one
 * shared value, and the coach may have recorded a new one after the dreamer hid this one. A value whose
 * session was deleted belongs to no cell any more, so it stays private.
 */
function assertCanShareBack(existing: { source: 'session' | 'self'; sessionId: number | null; isPrivate: boolean }, patch: { isPrivate?: boolean }, cellTaken: () => boolean) {
  if (patch.isPrivate !== false || !existing.isPrivate || existing.source !== 'session') return;
  if (existing.sessionId == null) throw new HttpError(409, 'This value came from a coaching session that was later removed, so it stays private. You can keep it or delete it.', 'conflict');
  if (cellTaken()) throw new HttpError(409, 'Your coach recorded a new value for this session after you hid this one, so it can’t be shared back. You can keep it private or delete it.', 'conflict');
}

/**
 * Who may delete a rating/progress entry: the dreamer their own self entries, the coach session values.
 * The dreamer may also remove a session value while it is private (staff can't see it, so nothing they
 * see changes) or once its session no longer exists.
 */
function assertEntryDelete(scope: Scope, existing: { source: 'session' | 'self'; sessionId: number | null; isPrivate: boolean }) {
  if (existing.source === 'self') return assertOwner(scope, 'their own entries');
  if (scope.isCoachFor || (scope.isOwner && (existing.isPrivate || existing.sessionId == null))) return;
  throw new HttpError(403, 'Session values are recorded by your coach. You can make this one private, then delete it.', 'forbidden');
}

export function updateRating(
  db: DB,
  scope: Scope,
  id: number,
  patch: { value?: number; isPrivate?: boolean; note?: string | null; notePrivate?: boolean; occurredAt?: string },
): RatingEntry | null {
  const existing = q.getRating(db, scope, id);
  if (!existing) throw new HttpError(404, 'Entry not found.', 'not_found');
  assertEntryEdit(scope, existing, patch);
  const occurredAt = patch.occurredAt ? pastDate(patch.occurredAt) : null;
  assertCanShareBack(existing, patch, () => !!db.prepare('SELECT 1 FROM ratings WHERE session_id = ? AND category = ? AND is_private = 0 AND id <> ?').get(existing.sessionId, existing.category, id));
  const now = nowIso();
  db.transaction(() => {
    db.prepare('UPDATE ratings SET value = COALESCE(?, value), is_private = COALESCE(?, is_private), occurred_at = COALESCE(?, occurred_at), updated_at = CASE WHEN ? THEN updated_at ELSE ? END WHERE id = ?').run(
      patch.value !== undefined ? checkedRating(patch.value) : null,
      patch.isPrivate === undefined ? null : patch.isPrivate ? 1 : 0,
      scope.isOwner && existing.source === 'self' ? occurredAt : null,
      privacyOnly({ ...patch, note: undefined }),
      now,
      id,
    );
    upsertAttachedNote(
      db,
      scope,
      { ratingId: id, category: existing.category, checkInId: existing.checkInId, sessionId: existing.sessionId, occurredAt: existing.occurredAt, source: existing.source },
      patch.note,
      patch.notePrivate,
    );
  })();
  return q.getRating(db, scope, id);
}

export function deleteRating(db: DB, scope: Scope, id: number): void {
  const existing = q.getRating(db, scope, id);
  if (!existing) throw new HttpError(404, 'Entry not found.', 'not_found');
  assertEntryDelete(scope, existing);
  db.transaction(() => {
    // A note goes with its entry only when the dreamer deletes it while able to see it.
    if (!scope.includePrivate) detachNote(db, { ratingId: id, category: existing.category }, scope.isOwner);
    db.prepare('DELETE FROM ratings WHERE id = ?').run(id);
    if (existing.checkInId != null) cleanupCheckIn(db, existing.checkInId);
  })();
}

function cleanupCheckIn(db: DB, checkInId: number) {
  const n = db
    .prepare(
      `SELECT (SELECT COUNT(*) FROM ratings WHERE check_in_id = ?) + (SELECT COUNT(*) FROM dream_progress WHERE check_in_id = ?) + (SELECT COUNT(*) FROM journal_entries WHERE check_in_id = ?) AS n`,
    )
    .get(checkInId, checkInId, checkInId) as { n: number };
  if (n.n === 0) db.prepare('DELETE FROM check_ins WHERE id = ?').run(checkInId);
}

/* ---------- Progress ---------- */

export function updateProgress(
  db: DB,
  scope: Scope,
  id: number,
  patch: { value?: number; isPrivate?: boolean; note?: string | null; notePrivate?: boolean; occurredAt?: string },
): ProgressEntry | null {
  const existing = q.getProgressEntry(db, scope, id);
  if (!existing) throw new HttpError(404, 'Entry not found.', 'not_found');
  assertEntryEdit(scope, existing, patch);
  if ((patch.isPrivate === false || patch.notePrivate === false) && dreamIsPrivate(db, existing.dreamId)) throw dreamPrivateError();
  const occurredAt = patch.occurredAt ? pastDate(patch.occurredAt) : null;
  assertCanShareBack(existing, patch, () => !!db.prepare('SELECT 1 FROM dream_progress WHERE session_id = ? AND dream_id = ? AND is_private = 0 AND id <> ?').get(existing.sessionId, existing.dreamId, id));
  const now = nowIso();
  db.transaction(() => {
    // An explicit privacy choice settles the row: it is no longer "shared until its dream went Only me".
    db.prepare('UPDATE dream_progress SET value = COALESCE(?, value), is_private = COALESCE(?, is_private), hidden_with_dream = CASE WHEN ? THEN 0 ELSE hidden_with_dream END, occurred_at = COALESCE(?, occurred_at), updated_at = CASE WHEN ? THEN updated_at ELSE ? END WHERE id = ?').run(
      patch.value !== undefined ? checkedProgress(patch.value) : null,
      patch.isPrivate === undefined ? null : patch.isPrivate ? 1 : 0,
      patch.isPrivate === undefined ? 0 : 1,
      scope.isOwner && existing.source === 'self' ? occurredAt : null,
      privacyOnly({ ...patch, note: undefined }),
      now,
      id,
    );
    upsertAttachedNote(
      db,
      scope,
      { progressId: id, dreamId: existing.dreamId, checkInId: existing.checkInId, sessionId: existing.sessionId, occurredAt: existing.occurredAt, source: existing.source },
      patch.note,
      patch.notePrivate,
    );
    recomputeAchieved(db, existing.dreamId);
  })();
  return q.getProgressEntry(db, scope, id);
}

export function deleteProgress(db: DB, scope: Scope, id: number): void {
  const existing = q.getProgressEntry(db, scope, id);
  if (!existing) throw new HttpError(404, 'Entry not found.', 'not_found');
  assertEntryDelete(scope, existing);
  db.transaction(() => {
    // A note goes with its entry only when the dreamer deletes it while able to see it.
    if (!scope.includePrivate) detachNote(db, { progressId: id, dreamId: existing.dreamId }, scope.isOwner);
    db.prepare('DELETE FROM dream_progress WHERE id = ?').run(id);
    recomputeAchieved(db, existing.dreamId);
    if (existing.checkInId != null) cleanupCheckIn(db, existing.checkInId);
  })();
}

/* ---------- Journal ---------- */

export function createJournal(
  db: DB,
  scope: Scope,
  input: { body: string; isPrivate?: boolean; dreamId?: number | null; category?: RatingCategory | null; occurredAt?: string; sessionId?: number | null; kind?: JournalKind },
): JournalEntry | null {
  const body = input.body?.trim();
  if (!body) throw new HttpError(400, 'Write something first.', 'invalid');
  // Coaches may add shared reflections only inside a session they run; dreamers write their own.
  if (!scope.isOwner) {
    if (!scope.isCoachFor || input.sessionId == null) throw new HttpError(403, 'Only the dreamer can write journal entries.', 'forbidden');
    if (input.isPrivate) throw new HttpError(403, 'Only the dreamer can mark entries private.', 'forbidden');
  }
  const kind: JournalKind = input.kind ?? 'note';
  if (kind === 'milestone' && input.dreamId == null) throw new HttpError(400, 'A milestone belongs to a dream.', 'invalid');
  // Anything written under an Only-me dream is Only me, whatever was asked.
  const dreamPrivate = assertOwnDream(db, scope, input.dreamId);
  if (input.sessionId != null) {
    const sess = db.prepare('SELECT 1 FROM coaching_sessions WHERE id = ? AND dreamer_id = ?').get(input.sessionId, scope.dreamerId);
    if (!sess) throw new HttpError(400, 'Unknown session.', 'invalid');
  }
  const now = nowIso();
  const occurredAt = input.occurredAt ? pastDate(input.occurredAt) : now;
  const id = randomId();
  db.prepare(
    `INSERT INTO journal_entries (id, dreamer_id, body, occurred_at, is_private, source, session_id, dream_id, category, kind, author_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, scope.dreamerId, body, occurredAt, input.isPrivate || dreamPrivate ? 1 : 0, input.sessionId != null ? 'session' : 'self', input.sessionId ?? null, input.dreamId ?? null, input.category ?? null, kind, scope.viewer.user.id, now, now);
  return q.getJournalEntry(db, scope, id);
}

export function updateJournal(
  db: DB,
  scope: Scope,
  id: number,
  patch: { body?: string; isPrivate?: boolean; dreamId?: number | null; category?: RatingCategory | null; occurredAt?: string; kind?: JournalKind },
): JournalEntry | null {
  const existing = q.getJournalEntry(db, scope, id);
  if (!existing) throw new HttpError(404, 'Entry not found.', 'not_found');
  const isAuthor = existing.author.id === scope.viewer.user.id;
  if (!scope.isOwner && !(scope.isCoachFor && isAuthor)) throw new HttpError(403, 'Not allowed.', 'forbidden');
  if (patch.isPrivate !== undefined) assertOwner(scope, 'privacy');
  const body = patch.body?.trim();
  if (patch.body !== undefined && !body) throw new HttpError(400, 'An entry cannot be empty.', 'invalid');
  assertOwnDream(db, scope, patch.dreamId);
  const dreamId = patch.dreamId !== undefined ? patch.dreamId : existing.dreamId;
  // A milestone belongs to a dream: one whose dream tag is cleared becomes a note.
  if (patch.kind === 'milestone' && dreamId == null) throw new HttpError(400, 'A milestone belongs to a dream.', 'invalid');
  const kind: JournalKind = dreamId == null ? 'note' : (patch.kind ?? existing.kind);
  // Under an Only-me dream (its own tag, or the progress update it is a note on) an entry is Only me: linking a
  // shared entry to one makes it private in the same statement, and it cannot be shared while it sits there.
  const parentDream = existing.progressId != null ? (db.prepare('SELECT dream_id FROM dream_progress WHERE id = ?').get(existing.progressId) as { dream_id: number } | undefined)?.dream_id : null;
  const dreamPrivate = dreamIsPrivate(db, dreamId) || dreamIsPrivate(db, parentDream);
  if (dreamPrivate && patch.isPrivate === false) throw dreamPrivateError();
  const isPrivate = dreamPrivate ? true : patch.isPrivate;
  const occurredAt = patch.occurredAt ? pastDate(patch.occurredAt) : null;
  db.prepare(
    `UPDATE journal_entries SET body = COALESCE(?, body), is_private = COALESCE(?, is_private), kind = ?,
       hidden_with_dream = CASE WHEN ? THEN 0 ELSE hidden_with_dream END,
       dream_id = CASE WHEN ? = 1 THEN ? ELSE dream_id END, category = CASE WHEN ? = 1 THEN ? ELSE category END,
       occurred_at = COALESCE(?, occurred_at), updated_at = CASE WHEN ? THEN updated_at ELSE ? END WHERE id = ?`,
  ).run(
    body ?? null,
    isPrivate === undefined ? null : isPrivate ? 1 : 0,
    kind,
    patch.isPrivate === undefined ? 0 : 1,
    patch.dreamId !== undefined ? 1 : 0,
    patch.dreamId ?? null,
    patch.category !== undefined ? 1 : 0,
    patch.category ?? null,
    scope.isOwner ? occurredAt : null,
    privacyOnly(patch),
    nowIso(),
    id,
  );
  return q.getJournalEntry(db, scope, id);
}

export function deleteJournal(db: DB, scope: Scope, id: number): void {
  const existing = q.getJournalEntry(db, scope, id);
  if (!existing) throw new HttpError(404, 'Entry not found.', 'not_found');
  const isAuthor = existing.author.id === scope.viewer.user.id;
  if (!scope.isOwner && !(scope.isCoachFor && isAuthor)) throw new HttpError(403, 'Not allowed.', 'forbidden');
  db.prepare('DELETE FROM journal_entries WHERE id = ?').run(id);
  if (existing.checkInId != null) cleanupCheckIn(db, existing.checkInId);
}

/* ---------- Intention items and their updates (DECISIONS #177, #179) ---------- */

/** A timeline as sent by a client: which choice, the day it resolved to in the browser, an optional time. */
export type ActionTimelineInput = { kind: string; date: string; time?: string | null };

const ITEM_MAX = 300;
const UPDATE_MAX = 2000;

/** Checks a timeline before it is stored (null and undefined pass through: none, or not changed). */
function checkTimeline(t: ActionTimelineInput | null | undefined): ActionTimeline | null | undefined {
  if (t == null) return t;
  const problem = timelineProblem(t);
  if (problem) throw new HttpError(400, problem, 'invalid');
  return { kind: t.kind as ActionTimelineKind, date: t.date, time: t.time || null };
}

function checkTitle(raw: string | undefined): string {
  const title = raw?.trim();
  if (!title) throw new HttpError(400, 'Give the intention item a few words.', 'invalid');
  if (title.length > ITEM_MAX) throw new HttpError(400, `Keep an intention item under ${ITEM_MAX} characters.`, 'invalid');
  return title;
}

/** A session reference must be one of this dreamer's sessions. */
function assertOwnSession(db: DB, scope: Scope, sessionId: number | null | undefined) {
  if (sessionId == null) return;
  if (!db.prepare('SELECT 1 FROM coaching_sessions WHERE id = ? AND dreamer_id = ?').get(sessionId, scope.dreamerId)) throw new HttpError(400, 'Unknown session.', 'invalid');
}

/** Only who wrote an intention item or update may remove it (its words are open to everyone who sees it, #185). */
function assertAuthor(scope: Scope, createdBy: number, what: string) {
  if (createdBy !== scope.viewer.user.id) throw new HttpError(403, `Only the person who wrote ${what} can remove it.`, 'forbidden');
}

function visibleAction(db: DB, scope: Scope, id: number): ActionItem {
  const it = q.getAction(db, scope, id);
  if (!it) throw new HttpError(404, 'Intention item not found.', 'not_found');
  return it;
}

export function createAction(
  db: DB,
  scope: Scope,
  input: {
    title: string; details?: string; dreamId?: number | null; category?: RatingCategory | null; isPrivate?: boolean; sessionId?: number | null;
    timeline?: ActionTimelineInput | null; status?: ActionItem['status'];
  },
): ActionItem | null {
  const title = checkTitle(input.title);
  const timeline = checkTimeline(input.timeline);
  if (!scope.isOwner && !scope.isCoachFor) throw new HttpError(403, 'Not allowed.', 'forbidden');
  if (input.isPrivate && !scope.isOwner) throw new HttpError(403, 'Only the dreamer can make an intention item private.', 'forbidden');
  // An intention item under an Only-me dream is Only me, whatever was asked.
  const dreamPrivate = assertOwnDream(db, scope, input.dreamId);
  assertOwnSession(db, scope, input.sessionId);
  const status = input.status ?? 'active';
  const now = nowIso();
  const id = randomId();
  db.prepare(
    `INSERT INTO actions (id, dreamer_id, title, details, status, dream_id, category, is_private, created_by, session_id, created_at, completed_at, archived_at, updated_at,
                          timeline_kind, timeline_date, timeline_time, sort_order)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM actions WHERE dreamer_id = ?))`,
  ).run(id, scope.dreamerId, title, input.details?.trim() ?? '', status, input.dreamId ?? null, input.category ?? null, input.isPrivate || dreamPrivate ? 1 : 0,
    scope.viewer.user.id, input.sessionId ?? null, now, status === 'completed' ? now : null, status === 'archived' ? now : null, now,
    timeline?.kind ?? null, timeline?.date ?? null, timeline?.time ?? null, scope.dreamerId);
  return q.getAction(db, scope, id);
}

export function updateAction(
  db: DB,
  scope: Scope,
  id: number,
  patch: { title?: string; details?: string; dreamId?: number | null; category?: RatingCategory | null; isPrivate?: boolean; status?: ActionItem['status']; timeline?: ActionTimelineInput | null },
): ActionItem | null {
  const existing = visibleAction(db, scope, id);
  if (!scope.isOwner && !scope.isCoachFor) throw new HttpError(403, 'Not allowed.', 'forbidden');
  const timeline = checkTimeline(patch.timeline);
  if (patch.isPrivate !== undefined) assertOwner(scope, 'privacy');
  const title = patch.title !== undefined ? checkTitle(patch.title) : undefined;
  // Its words are open to anyone who can see it (owner decision #185): the dreamer, their coach and Directors. An Only-me
  // item never reaches staff (visibleAction is a 404 for them), so only its owner can change it.
  assertOwnDream(db, scope, patch.dreamId);
  // Under an Only-me dream an intention item is Only me: linking makes it private in the same statement, and it
  // cannot be shared while it stays there.
  const dreamPrivate = dreamIsPrivate(db, patch.dreamId !== undefined ? patch.dreamId : existing.dreamId);
  if (dreamPrivate && patch.isPrivate === false) throw dreamPrivateError();
  const isPrivate = dreamPrivate ? true : patch.isPrivate;
  const now = nowIso();
  const status = patch.status ?? existing.status;
  const completedAt = status === 'completed' ? (existing.status === 'completed' ? existing.completedAt : now) : null;
  const archivedAt = status === 'archived' ? (existing.status === 'archived' ? existing.archivedAt : now) : null;
  db.prepare(
    `UPDATE actions SET title = COALESCE(?, title), details = COALESCE(?, details),
       dream_id = CASE WHEN ? = 1 THEN ? ELSE dream_id END, category = CASE WHEN ? = 1 THEN ? ELSE category END,
       is_private = COALESCE(?, is_private), hidden_with_dream = CASE WHEN ? THEN 0 ELSE hidden_with_dream END,
       status = ?, completed_at = ?, archived_at = ?,
       timeline_kind = CASE WHEN ? = 1 THEN ? ELSE timeline_kind END, timeline_date = CASE WHEN ? = 1 THEN ? ELSE timeline_date END,
       timeline_time = CASE WHEN ? = 1 THEN ? ELSE timeline_time END,
       updated_at = CASE WHEN ? THEN updated_at ELSE ? END WHERE id = ?`,
  ).run(
    title ?? null,
    patch.details?.trim() ?? null,
    patch.dreamId !== undefined ? 1 : 0,
    patch.dreamId ?? null,
    patch.category !== undefined ? 1 : 0,
    patch.category ?? null,
    isPrivate === undefined ? null : isPrivate ? 1 : 0,
    patch.isPrivate === undefined ? 0 : 1,
    status,
    completedAt,
    archivedAt,
    patch.timeline !== undefined ? 1 : 0,
    timeline?.kind ?? null,
    patch.timeline !== undefined ? 1 : 0,
    timeline?.date ?? null,
    patch.timeline !== undefined ? 1 : 0,
    timeline?.time ?? null,
    privacyOnly(patch),
    now,
    id,
  );
  return q.getAction(db, scope, id);
}

/**
 * Removing is for a mistake: only its author can (the dreamer what they wrote, a coach what they named), and nobody
 * removes an item with someone else's update under it (409: mark it inactive instead), so nobody's words are lost.
 */
export function deleteAction(db: DB, scope: Scope, id: number): void {
  const existing = visibleAction(db, scope, id);
  assertAuthor(scope, existing.createdBy.id, 'this intention item');
  const others = db.prepare('SELECT 1 FROM action_updates WHERE action_id = ? AND created_by <> ? LIMIT 1').get(id, scope.viewer.user.id);
  if (others) throw new HttpError(409, 'Someone else has written an update under this intention item, so it stays. You can mark it inactive instead.', 'has_updates');
  db.prepare('DELETE FROM actions WHERE id = ?').run(id);
}

function visibleUpdate(db: DB, scope: Scope, updateId: number): { update: ActionUpdate; item: ActionItem } {
  const row = Number.isInteger(updateId) ? (db.prepare('SELECT action_id FROM action_updates WHERE id = ?').get(updateId) as { action_id: number } | undefined) : undefined;
  const item = row ? q.getAction(db, scope, row.action_id) : null;
  const update = item?.updates.find((u) => u.id === updateId);
  if (!item || !update) throw new HttpError(404, 'Update not found.', 'not_found');
  return { update, item };
}

function checkBody(raw: string | undefined): string {
  const body = raw?.trim();
  if (!body) throw new HttpError(400, 'Write a few words for the update.', 'invalid');
  if (body.length > UPDATE_MAX) throw new HttpError(400, `Keep an update under ${UPDATE_MAX.toLocaleString('en-US')} characters.`, 'invalid');
  return body;
}

/** The viewer's own day (`offsetMin` minutes east of UTC) at `at`, as YYYY-MM-DD. */
const localDayAt = (at: number, offsetMin: number) => new Date(at + offsetMin * 60000).toISOString().slice(0, 10);

/**
 * The day an update happened (owner decisions #185, #186), as the person picked it: a local YYYY-MM-DD, from 2000 to
 * tomorrow (one day of grace for a clock a little ahead). The day itself is kept in `occurred_on` and is what every
 * viewer and the export read. `occurred_at` keeps an instant for it too: now when it is today, else midday of that
 * day where the writer is.
 */
export function updateOccurredAt(day: string, offsetMin: number | undefined, now = Date.now()): string {
  const off = offsetMin ?? 0;
  const at = /^\d{4}-\d{2}-\d{2}$/.test(day) ? Date.parse(`${day}T12:00:00.000Z`) : NaN;
  if (Number.isNaN(at) || new Date(at).toISOString().slice(0, 10) !== day) throw new HttpError(400, 'Choose a day for the update, like 2026-12-12.', 'invalid');
  if (day < '2000-01-01') throw new HttpError(400, 'Choose a day from 2000 on.', 'invalid');
  const today = localDayAt(now, off);
  const tomorrow = new Date(Date.parse(`${today}T00:00:00.000Z`) + 86400000).toISOString().slice(0, 10);
  if (day > tomorrow) throw new HttpError(400, 'That day is still to come. Choose today or earlier.', 'invalid');
  if (day === today) return new Date(now).toISOString();
  return new Date(at - off * 60000).toISOString();
}

/** Anyone who can see the item may change an update's words and day (owner decision #185); removing stays with its author. */
function assertMayWrite(scope: Scope) {
  if (!scope.isOwner && !scope.isCoachFor) throw new HttpError(403, 'Not allowed.', 'forbidden');
}

export function createActionUpdate(db: DB, scope: Scope, actionId: number, input: { body: string; sessionId?: number | null; occurredOn?: string }): ActionItem | null {
  visibleAction(db, scope, actionId);
  assertMayWrite(scope);
  const body = checkBody(input.body);
  assertOwnSession(db, scope, input.sessionId);
  const now = nowIso();
  const occurredAt = input.occurredOn ? updateOccurredAt(input.occurredOn, scope.viewer.tzOffsetMin) : now;
  const occurredOn = input.occurredOn ?? localDayAt(Date.parse(now), scope.viewer.tzOffsetMin ?? 0);
  db.transaction(() => {
    db.prepare(
      `INSERT INTO action_updates (id, action_id, body, created_by, session_id, occurred_at, occurred_on, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(randomId(), actionId, body, scope.viewer.user.id, input.sessionId ?? null, occurredAt, occurredOn, now, now);
    db.prepare('UPDATE actions SET updated_at = ? WHERE id = ?').run(now, actionId);
  })();
  return q.getAction(db, scope, actionId);
}

export function updateActionUpdate(db: DB, scope: Scope, updateId: number, patch: { body?: string; occurredOn?: string }): ActionItem | null {
  const { update, item } = visibleUpdate(db, scope, updateId);
  assertMayWrite(scope);
  if (patch.body === undefined && patch.occurredOn === undefined) throw new HttpError(400, 'Nothing to change.', 'invalid');
  const body = patch.body !== undefined ? checkBody(patch.body) : update.body;
  // The same day as before keeps the very moment it had (so its place among that day's updates never moves).
  const day = update.occurredOn ?? localDayAt(Date.parse(update.occurredAt), scope.viewer.tzOffsetMin ?? 0);
  const sameDay = patch.occurredOn === undefined || patch.occurredOn === day;
  const occurredAt = sameDay ? update.occurredAt : updateOccurredAt(patch.occurredOn!, scope.viewer.tzOffsetMin);
  const occurredOn = sameDay ? update.occurredOn : patch.occurredOn!;
  if (body === update.body && sameDay) return item;
  db.prepare('UPDATE action_updates SET body = ?, occurred_at = ?, occurred_on = ?, updated_at = ? WHERE id = ?').run(body, occurredAt, occurredOn, nowIso(), updateId);
  return q.getAction(db, scope, item.id);
}

export function deleteActionUpdate(db: DB, scope: Scope, updateId: number): void {
  const { update } = visibleUpdate(db, scope, updateId);
  assertAuthor(scope, update.createdBy.id, 'this update');
  db.prepare('DELETE FROM action_updates WHERE id = ?').run(updateId);
}

/* ---------- Coaching sessions ---------- */

/** The highest worksheet column a dreamer's sessions use (0 when there are none). */
function highestSlot(db: DB, dreamerId: number): number {
  return (db.prepare('SELECT COALESCE(MAX(slot), 0) AS m FROM coaching_sessions WHERE dreamer_id = ?').get(dreamerId) as { m: number }).m;
}

/** Highest column a session may be put in: a few past the last one used, so a typo never makes "Session 900". */
export const SLOT_REACH = 50;

function checkedSlot(db: DB, dreamerId: number, slot: number, exceptId?: number): number {
  if (!Number.isInteger(slot) || slot < 1 || slot > highestSlot(db, dreamerId) + SLOT_REACH) throw new HttpError(400, 'That session column is out of reach.', 'invalid');
  const taken = db.prepare('SELECT id FROM coaching_sessions WHERE dreamer_id = ? AND slot = ?').get(dreamerId, slot) as { id: number } | undefined;
  if (taken && taken.id !== exceptId) throw new HttpError(409, `Session ${slot} is already recorded.`, 'conflict');
  return slot;
}

/** A second write to the same column at the same moment: the unique index answers, and so does this. */
function slotTaken(e: unknown, slot: number): never {
  if (e instanceof Error && /UNIQUE constraint failed: coaching_sessions/.test(e.message)) throw new HttpError(409, `Session ${slot} is already recorded.`, 'conflict');
  throw e;
}

/**
 * Starts a session (in progress), or returns the one already open. It takes the column after the highest one used
 * unless `slot` names a free one (owner decision #187).
 */
export function startSession(db: DB, scope: Scope, occurredAt?: string, slot?: number): CoachingSession {
  if (!scope.isCoachFor) throw new HttpError(403, 'Only the assigned coach or the Director can run a session.', 'forbidden');
  const open = db.prepare(`SELECT id FROM coaching_sessions WHERE dreamer_id = ? AND status = 'in_progress'`).get(scope.dreamerId) as { id: number } | undefined;
  if (open) return q.getSession(db, scope, open.id)!;
  const now = nowIso();
  const at = occurredAt ? pastDate(occurredAt) : now;
  const id = db.transaction(() => {
    const col = slot != null ? checkedSlot(db, scope.dreamerId, slot) : highestSlot(db, scope.dreamerId) + 1;
    try {
      return Number(db
        .prepare(`INSERT INTO coaching_sessions (dreamer_id, coach_user_id, status, occurred_at, notes, focus, created_at, updated_at, slot) VALUES (?, ?, 'in_progress', ?, '', '', ?, ?, ?)`)
        .run(scope.dreamerId, scope.viewer.user.id, at, now, now, col).lastInsertRowid);
    } catch (e) { return slotTaken(e, col); }
  })();
  return q.getSession(db, scope, id)!;
}

/**
 * The date of a session recorded into a blank column (#187): now when the column comes after every session there;
 * otherwise a minute before the next session by column (between it and the one before, if those are closer than a
 * minute), so a meeting logged late never reads as the newest one.
 */
function backfillDate(db: DB, dreamerId: number, slot: number, now: string): string {
  const next = db.prepare('SELECT occurred_at AS at FROM coaching_sessions WHERE dreamer_id = ? AND slot > ? ORDER BY slot LIMIT 1').get(dreamerId, slot) as { at: string } | undefined;
  if (!next) return now;
  const prev = db.prepare('SELECT occurred_at AS at FROM coaching_sessions WHERE dreamer_id = ? AND slot < ? ORDER BY slot DESC LIMIT 1').get(dreamerId, slot) as { at: string } | undefined;
  const nextMs = Math.min(Date.parse(next.at), Date.parse(now));
  const prevMs = prev ? Date.parse(prev.at) : -Infinity;
  // Between the two when they are less than a minute apart; when they are already out of order, just before the next.
  const at = prevMs < nextMs - 60000 || prevMs >= nextMs ? nextMs - 60000 : Math.round((prevMs + nextMs) / 2);
  return new Date(at).toISOString();
}

/**
 * A session held but not logged at the time: typed straight into a blank worksheet column (owner decision #187).
 * It is completed at once, by whoever records it. Unless `occurredAt` says otherwise it is dated now, or, in a column
 * before a session already there, just before that session (`backfillDate`), so date order matches column order and
 * the latest values stay the latest session's. The date can be changed afterwards. A column already holding a session
 * answers 409, so two quick entries never make two.
 */
export function recordSessionInSlot(db: DB, scope: Scope, slot: number, occurredAt?: string): CoachingSession {
  if (!scope.isCoachFor) throw new HttpError(403, 'Only the assigned coach or the Director can record a session.', 'forbidden');
  const now = nowIso();
  const id = db.transaction(() => {
    const col = checkedSlot(db, scope.dreamerId, slot);
    const at = occurredAt ? pastDate(occurredAt) : backfillDate(db, scope.dreamerId, col, now);
    try {
      return Number(db
        .prepare(`INSERT INTO coaching_sessions (dreamer_id, coach_user_id, status, occurred_at, completed_at, notes, focus, created_at, updated_at, slot) VALUES (?, ?, 'completed', ?, ?, '', '', ?, ?, ?)`)
        .run(scope.dreamerId, scope.viewer.user.id, at, now, now, now, col).lastInsertRowid);
    } catch (e) { return slotTaken(e, col); }
  })();
  return q.getSession(db, scope, id)!;
}

export function updateSession(
  db: DB,
  scope: Scope,
  sessionId: number,
  patch: { notes?: string; focus?: string; occurredAt?: string; status?: 'in_progress' | 'completed'; actionsReviewed?: boolean; slot?: number },
): CoachingSession {
  const s = q.getSession(db, scope, sessionId);
  if (!s) throw new HttpError(404, 'Session not found.', 'not_found');
  if (!scope.isCoachFor) throw new HttpError(403, 'Only the coach can edit a session.', 'forbidden');
  if (patch.slot != null && patch.slot !== s.number) {
    // Only a session still open moves to another column (the one held after a missed meeting); a completed session
    // keeps its number, which the dreamer has already seen.
    // A reopened session was completed once (its completed_at is kept): the dreamer has seen its number.
    const wasCompleted = (db.prepare('SELECT completed_at AS c FROM coaching_sessions WHERE id = ?').get(sessionId) as { c: string | null }).c != null;
    if (s.status !== 'in_progress' || wasCompleted || patch.status === 'completed') throw new HttpError(400, 'Only a session in progress can move to another column.', 'invalid');
    // As on the sheet: an empty session moves on to a later column, past the meeting that was missed.
    if (patch.slot < s.number) throw new HttpError(400, 'A session moves only to a later column.', 'invalid');
    if (sessionHasContent(db, s)) throw new HttpError(400, 'This session already has entries, so it keeps its column.', 'invalid');
    const slot = patch.slot;
    db.transaction(() => {
      checkedSlot(db, scope.dreamerId, slot, sessionId);
      try { db.prepare('UPDATE coaching_sessions SET slot = ?, updated_at = ? WHERE id = ?').run(slot, nowIso(), sessionId); } catch (e) { slotTaken(e, slot); }
    })();
  }
  const now = nowIso();
  const status = patch.status ?? s.status;
  if (status === 'in_progress' && s.status === 'completed') {
    // One open session per dreamer: reopening waits until the current one is finished or deleted.
    const open = db.prepare(`SELECT 1 FROM coaching_sessions WHERE dreamer_id = ? AND status = 'in_progress' AND id <> ?`).get(scope.dreamerId, sessionId);
    if (open) throw new HttpError(409, 'Finish or delete the open session first.', 'conflict');
  }
  const occurredAt = patch.occurredAt ? pastDate(patch.occurredAt) : null;
  db.transaction(() => {
    // Reopening keeps completed_at (it is only shown while completed), so completing again restores when the
    // session really ended. The first completion credits the session to whoever completes it, which may
    // differ from whoever started it (a reassignment, or the Director starting for another coach).
    db.prepare(
      `UPDATE coaching_sessions SET notes = COALESCE(?, notes), focus = COALESCE(?, focus), occurred_at = COALESCE(?, occurred_at), actions_reviewed = COALESCE(?, actions_reviewed),
         coach_user_id = CASE WHEN ? = 'completed' AND completed_at IS NULL THEN ? ELSE coach_user_id END,
         completed_at = CASE WHEN ? = 'completed' THEN COALESCE(completed_at, ?) ELSE completed_at END,
         status = ?, updated_at = ? WHERE id = ?`,
    ).run(
      patch.notes ?? null,
      patch.focus ?? null,
      occurredAt,
      patch.actionsReviewed === undefined ? null : patch.actionsReviewed ? 1 : 0,
      status,
      scope.viewer.user.id,
      status,
      now,
      status,
      now,
      sessionId,
    );
    if (occurredAt) {
      // Keep the session's entries on the session's date so history stays coherent.
      db.prepare('UPDATE ratings SET occurred_at = ? WHERE session_id = ?').run(occurredAt, sessionId);
      db.prepare('UPDATE dream_progress SET occurred_at = ? WHERE session_id = ?').run(occurredAt, sessionId);
      db.prepare('UPDATE journal_entries SET occurred_at = ? WHERE session_id = ? AND (rating_id IS NOT NULL OR progress_id IS NOT NULL)').run(occurredAt, sessionId);
      // A dream achieved in this session is dated with it.
      const moved = db.prepare('SELECT DISTINCT dream_id FROM dream_progress WHERE session_id = ?').all(sessionId) as { dream_id: number }[];
      for (const { dream_id } of moved) recomputeAchieved(db, dream_id);
    }
  })();
  return q.getSession(db, scope, sessionId)!;
}

/** Whether a session holds anything the coach can see: values, notes, focus, intention items, updates or staff reflections. */
function sessionHasContent(db: DB, s: CoachingSession): boolean {
  return (
    Object.keys(s.ratings).length > 0 ||
    Object.keys(s.progress).length > 0 ||
    s.notes.trim() !== '' ||
    s.focus.trim() !== '' ||
    s.updatesAdded > 0 ||
    db.prepare('SELECT 1 FROM actions WHERE session_id = ? AND is_private = 0 LIMIT 1').get(s.id) != null ||
    db.prepare(`SELECT 1 FROM journal_entries j WHERE j.session_id = ? AND NOT ${q.WRITTEN_BY_DREAMER('j')} AND ${q.JOURNAL_VISIBLE('j')} LIMIT 1`).get(s.id, 0, 0, 0) != null
  );
}

export function deleteSession(db: DB, scope: Scope, sessionId: number): void {
  const s = q.getSession(db, scope, sessionId);
  if (!s) throw new HttpError(404, 'Session not found.', 'not_found');
  if (!scope.isCoachFor) throw new HttpError(403, 'Not allowed.', 'forbidden');
  if (s.status !== 'in_progress') throw new HttpError(400, 'Completed sessions are part of the record and cannot be deleted.', 'invalid');
  // Emptiness is judged on what the coach can see in the session (shared rows); the response never reveals
  // private rows. Session content is its values, notes and focus, the intention items named in it and the updates
  // written in it, and the reflections staff wrote in it; anything of the dreamer's survives the
  // deletion, detached from it.
  if (sessionHasContent(db, s)) throw new HttpError(400, 'This session already has entries. Complete it instead of deleting it.', 'invalid');
  db.transaction(() => {
    // Anything the dreamer kept private survives as part of their own history (no longer tied to the session).
    db.prepare('UPDATE ratings SET session_id = NULL WHERE session_id = ? AND is_private = 1').run(sessionId);
    db.prepare('UPDATE dream_progress SET session_id = NULL WHERE session_id = ? AND is_private = 1').run(sessionId);
    db.prepare('UPDATE actions SET session_id = NULL WHERE session_id = ?').run(sessionId);
    db.prepare('UPDATE journal_entries SET session_id = NULL WHERE session_id = ?').run(sessionId);
    db.prepare('UPDATE action_updates SET session_id = NULL WHERE session_id = ?').run(sessionId);
    db.prepare('DELETE FROM coaching_sessions WHERE id = ?').run(sessionId);
  })();
}

/** Upsert a rating recorded during a session; `value: null` clears it. */
export function setSessionRating(db: DB, scope: Scope, sessionId: number, category: RatingCategory, value: number | null): CoachingSession {
  const s = q.getSession(db, scope, sessionId);
  if (!s) throw new HttpError(404, 'Session not found.', 'not_found');
  if (!scope.isCoachFor) throw new HttpError(403, 'Only the coach can record session ratings.', 'forbidden');
  const now = nowIso();
  // Staff writes only ever touch SHARED rows. If the dreamer has made this cell's value private,
  // that row is invisible to the coach and must be neither updated nor deleted: the coach's value
  // becomes a separate shared row, so an empty cell behaves exactly like a never-recorded one.
  // Clearing a cell keeps the dreamer's note on that value as a standalone entry.
  db.transaction(() => {
    if (value === null) {
      const row = db.prepare('SELECT id FROM ratings WHERE session_id = ? AND category = ? AND is_private = 0').get(sessionId, category) as { id: number } | undefined;
      if (row) {
        detachNote(db, { ratingId: row.id, category });
        db.prepare('DELETE FROM ratings WHERE id = ?').run(row.id);
      }
    } else {
      db.prepare(
        `INSERT INTO ratings (id, dreamer_id, category, value, occurred_at, source, session_id, check_in_id, recorded_by, is_private, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'session', ?, NULL, ?, 0, ?, ?)
         ON CONFLICT(session_id, category) WHERE session_id IS NOT NULL AND is_private = 0 DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      ).run(randomId(), scope.dreamerId, category, checkedRating(value), s.occurredAt, sessionId, scope.viewer.user.id, now, now);
    }
  })();
  return q.getSession(db, scope, sessionId)!;
}

export function setSessionProgress(db: DB, scope: Scope, sessionId: number, dreamId: number, value: number | null): CoachingSession {
  const s = q.getSession(db, scope, sessionId);
  if (!s) throw new HttpError(404, 'Session not found.', 'not_found');
  if (!scope.isCoachFor) throw new HttpError(403, 'Only the coach can record session progress.', 'forbidden');
  // Session values go on shared dreams only (in focus or not); an Only-me dream answers like an unknown id.
  const dream = db.prepare('SELECT 1 FROM dreams WHERE id = ? AND dreamer_id = ? AND is_private = 0').get(dreamId, scope.dreamerId);
  if (!dream) throw new HttpError(400, 'Unknown dream.', 'invalid');
  const now = nowIso();
  db.transaction(() => {
    if (value === null) {
      const row = db.prepare('SELECT id FROM dream_progress WHERE session_id = ? AND dream_id = ? AND is_private = 0').get(sessionId, dreamId) as { id: number } | undefined;
      if (row) {
        detachNote(db, { progressId: row.id, dreamId });
        db.prepare('DELETE FROM dream_progress WHERE id = ?').run(row.id);
      }
    } else {
      db.prepare(
        `INSERT INTO dream_progress (id, dreamer_id, dream_id, value, occurred_at, source, session_id, check_in_id, recorded_by, is_private, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'session', ?, NULL, ?, 0, ?, ?)
         ON CONFLICT(session_id, dream_id) WHERE session_id IS NOT NULL AND is_private = 0 DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      ).run(randomId(), scope.dreamerId, dreamId, checkedProgress(value), s.occurredAt, sessionId, scope.viewer.user.id, now, now);
    }
    recomputeAchieved(db, dreamId);
  })();
  return q.getSession(db, scope, sessionId)!;
}

export const _inc = INC;
