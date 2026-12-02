/**
 * "Confirm it's you": the signed-in Admin types their own password again and THIS session (one row of
 * auth_sessions) is marked elevated for 15 minutes. It does not slide: after 15 minutes it ends, whatever the
 * activity. It also ends on "Lock now", on sign-out (the row is deleted), and on switching away from the Admin view
 * (POST /api/auth/view clears it). Another session of the same person is never elevated by this one.
 *
 * Wrong passwords are counted per signed-in session, in a sliding 15-minute window: the 5th wrong one locks THAT
 * session out of trying again for 15 minutes from that 5th try. Another session of the same person is not affected
 * (the demo director account is shared by everyone who knows the public password, so a per-person lock would let
 * anyone keep the demo assistant locked). A new session needs the password to sign in, so this does not widen guessing.
 */
import crypto from 'node:crypto';
import type { DB } from '../db.ts';
import { verifyPassword, type Viewer } from '../auth.ts';
import { HttpError } from '../commands.ts';
import { STEP_UP_MINUTES, type StepUpStatus } from '../../shared/adminAssistant.ts';

export const STEP_UP_MS = STEP_UP_MINUTES * 60_000;
export const STEP_UP_MAX_FAILURES = 5;
export const STEP_UP_WINDOW_MS = 15 * 60_000;

export const sessionHash = (token: string) => crypto.createHash('sha256').update(token).digest('base64url');

/** Milliseconds this session stays elevated, or null. Only ever counts in the Admin view. */
export function elevatedForMs(db: DB, viewer: Viewer, now = Date.now()): number | null {
  if (viewer.user.role !== 'admin') return null;
  const row = db.prepare('SELECT elevated_until FROM auth_sessions WHERE token = ?').get(viewer.token) as { elevated_until: string | null } | undefined;
  const until = row?.elevated_until ? Date.parse(row.elevated_until) : 0;
  return until > now ? until - now : null;
}

interface FailureRow { times: string; locked_until: string | null }
interface Failures { times: number[]; lockedUntil: number | null }
/** This session's wrong tries in the last 15 minutes, and its lock. Stale rows are removed. */
function failures(db: DB, hash: string, now: number): Failures {
  db.prepare('DELETE FROM step_up_failures WHERE last_at <= ? AND (locked_until IS NULL OR locked_until <= ?)').run(new Date(now - STEP_UP_WINDOW_MS).toISOString(), new Date(now).toISOString());
  const row = db.prepare('SELECT times, locked_until FROM step_up_failures WHERE session_hash = ?').get(hash) as FailureRow | undefined;
  if (!row) return { times: [], lockedUntil: null };
  const lockedUntil = row.locked_until && Date.parse(row.locked_until) > now ? Date.parse(row.locked_until) : null;
  const times = lockedUntil ? [] : (JSON.parse(row.times) as number[]).filter((t) => t > now - STEP_UP_WINDOW_MS);
  return { times, lockedUntil };
}

export function stepUpStatus(db: DB, viewer: Viewer, now = Date.now()): StepUpStatus {
  const f = failures(db, sessionHash(viewer.token), now);
  return { elevatedForMs: elevatedForMs(db, viewer, now), lockedForMs: f.lockedUntil ? f.lockedUntil - now : null };
}

const minutes = (ms: number) => { const m = Math.max(1, Math.ceil(ms / 60_000)); return `${m} minute${m === 1 ? '' : 's'}`; };

export function stepUp(db: DB, viewer: Viewer, password: string, now = Date.now()): StepUpStatus {
  if (viewer.user.role !== 'admin') throw new HttpError(403, 'Only the Admin view can confirm for the Admin assistant.', 'forbidden');
  const hash = sessionHash(viewer.token);
  const f = failures(db, hash, now);
  if (f.lockedUntil) throw new HttpError(429, `Too many wrong passwords. You can try again in ${minutes(f.lockedUntil - now)}.`, 'locked');
  const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(viewer.user.id) as { password_hash: string };
  if (!verifyPassword(password, row.password_hash)) {
    const times = [...f.times, now];
    const lockedUntil = times.length >= STEP_UP_MAX_FAILURES ? now + STEP_UP_WINDOW_MS : null;
    db.prepare(`INSERT INTO step_up_failures (session_hash, user_id, times, last_at, locked_until) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(session_hash) DO UPDATE SET times = excluded.times, last_at = excluded.last_at, locked_until = excluded.locked_until`)
      .run(hash, viewer.user.id, JSON.stringify(lockedUntil ? [] : times), new Date(now).toISOString(), lockedUntil ? new Date(lockedUntil).toISOString() : null);
    if (lockedUntil) throw new HttpError(429, `That password isn’t right, and that was the last try for now. You can try again in ${minutes(lockedUntil - now)}.`, 'locked');
    const left = STEP_UP_MAX_FAILURES - times.length;
    // 401 with code bad_credentials keeps the browser signed in (see client/api/client.ts).
    throw new HttpError(401, `That password isn’t right. ${left} ${left === 1 ? 'try' : 'tries'} left.`, 'bad_credentials');
  }
  db.prepare('DELETE FROM step_up_failures WHERE session_hash = ?').run(hash);
  db.prepare('UPDATE auth_sessions SET elevated_until = ? WHERE token = ?').run(new Date(now + STEP_UP_MS).toISOString(), viewer.token);
  return stepUpStatus(db, viewer, now);
}

export function lockStepUp(db: DB, viewer: Viewer): StepUpStatus {
  db.prepare('UPDATE auth_sessions SET elevated_until = NULL WHERE token = ?').run(viewer.token);
  return stepUpStatus(db, viewer);
}

/** Refuses (403 step_up_required) unless this session is confirmed right now. */
export function requireElevated(db: DB, viewer: Viewer): void {
  if (!elevatedForMs(db, viewer)) throw new HttpError(403, 'Please confirm it’s you first: type your password again to use the Admin assistant.', 'step_up_required');
}
