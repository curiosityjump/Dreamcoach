import type { CoachingSession } from '@shared/types';

/**
 * What a "current value" change is measured against: always a coaching session, named in the label,
 * so dreamer and staff views agree with the session grid. A value recorded in session N is compared
 * with the session before it (as the grid's column is); a self check-in since then with the latest
 * session before it. `sessions` must be in session order (by number, as the grid's columns are; DECISIONS #187).
 */
export function sessionBaseline(
  sessions: CoachingSession[],
  at: string,
  fromSession: boolean,
  valueOf: (s: CoachingSession) => number | undefined,
): { value: number; label: string } | null {
  if (fromSession) {
    const i = sessions.findIndex((s) => s.occurredAt === at);
    const prev = i > 0 ? sessions[i - 1]! : null;
    const v = prev ? valueOf(prev) : undefined;
    return prev && v != null ? { value: v, label: `since session ${prev.number}` } : null;
  }
  // The latest session held on or before that moment (by its date: a column filled in later may be dated earlier).
  const t = Date.parse(at);
  let best: { s: CoachingSession; v: number; t: number } | null = null;
  for (const s of sessions) {
    const v = valueOf(s);
    const st = Date.parse(s.occurredAt);
    if (v != null && st <= t && (!best || st >= best.t)) best = { s, v, t: st };
  }
  return best ? { value: best.v, label: `since session ${best.s.number}` } : null;
}
