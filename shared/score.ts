/**
 * Ratings (0 to 10) and dream progress (0 to 100%) take at most one decimal (owner decision #174): 7.5 and
 * 63.5% are fine, 7.25 is not. This is the one place that parses, checks and formats them, so the server,
 * the CSV import and every screen agree on what a value looks like.
 *
 * Display rule: a value shows a decimal only when it has one ("7", "7.5", "63.5%"); averages and changes
 * are rounded to one decimal the same way ("+0.5", "+2.5 pts").
 */
import { PROGRESS_MAX, PROGRESS_MIN, RATING_MAX, RATING_MIN } from './care.ts';

export type ScoreKind = 'rating' | 'progress';

export const SCORE_RANGE: Record<ScoreKind, { min: number; max: number }> = {
  rating: { min: RATING_MIN, max: RATING_MAX },
  progress: { min: PROGRESS_MIN, max: PROGRESS_MAX },
};

/** Tolerance for binary floating point: 7.5 * 10 is exact, 0.3 * 10 is 3.0000000000000004. */
const EPS = 1e-6;

/** Whether a number has at most one decimal place (7, 7.5, 63.5 yes; 7.25 no). */
export function hasAtMostOneDecimal(n: number): boolean {
  return Number.isFinite(n) && Math.abs(n * 10 - Math.round(n * 10)) < EPS;
}

/** Rounds to one decimal, the precision every rating, progress value, average and change is kept at. */
export function roundScore(n: number): number {
  const r = Math.round(n * 10) / 10;
  return r === 0 ? 0 : r; // never -0
}

export const ONE_DECIMAL_MESSAGE = 'Use at most one decimal, like 7.5.';

export function rangeMessage(kind: ScoreKind): string {
  return kind === 'rating' ? `Ratings go from ${RATING_MIN} to ${RATING_MAX}.` : `Progress goes from ${PROGRESS_MIN} to ${PROGRESS_MAX}%.`;
}

/** Why a value can't be stored, or null when it can. */
export function scoreError(n: number, kind: ScoreKind): string | null {
  const { min, max } = SCORE_RANGE[kind];
  if (typeof n !== 'number' || !Number.isFinite(n) || n < min || n > max) return rangeMessage(kind);
  if (!hasAtMostOneDecimal(n)) return ONE_DECIMAL_MESSAGE;
  return null;
}

/**
 * Reads a typed value: "7.5", "7,5" (a decimal comma), " 63.5 % ". Empty text is null (no value).
 * Anything else that is not a number in range with at most one decimal is an error with a calm message.
 */
export function parseScore(text: string, kind: ScoreKind): { ok: true; value: number | null } | { ok: false; error: string } {
  const t = kind === 'progress' ? text.trim().replace(/\s*%$/, '') : text.trim();
  if (t === '') return { ok: true, value: null };
  if (!/^\d+(?:[.,]\d*)?$|^[.,]\d+$/.test(t)) return { ok: false, error: kind === 'rating' ? `Enter a number from ${RATING_MIN} to ${RATING_MAX}.` : `Enter a number from ${PROGRESS_MIN} to ${PROGRESS_MAX}.` };
  const n = Number(t.replace(',', '.'));
  const err = scoreError(n, kind);
  return err ? { ok: false, error: err } : { ok: true, value: roundScore(n) };
}

/**
 * Cleans text as it is typed into a score field: digits and one decimal point (a comma becomes a point),
 * at most one digit after it. "7." stays as typed so the next digit can follow; ".5" becomes "0.5".
 * With `keepExtraDigits`, a second decimal digit stays in the text so the field can say why it can't be
 * saved ("Use at most one decimal") instead of quietly saving a shorter number (the session grid does this).
 */
export function cleanScoreTyping(raw: string, opts: { keepExtraDigits?: boolean } = {}): string {
  let s = raw.replace(/,/g, '.').replace(/[^\d.]/g, '');
  if (s.startsWith('.')) s = `0${s}`;
  const dot = s.indexOf('.');
  if (dot < 0) return s;
  const after = s.slice(dot + 1).replace(/\./g, '');
  return `${s.slice(0, dot)}.${opts.keepExtraDigits ? after : after.slice(0, 1)}`;
}

/** "7", "7.5", "63.5" — a decimal only when the value has one. Null/undefined shows `empty`. */
export function fmtScore(n: number | null | undefined, empty = '—'): string {
  if (n == null || !Number.isFinite(n)) return empty;
  return String(roundScore(n));
}

/** "63.5%", "70%". */
export function fmtPercent(n: number | null | undefined, empty = '—'): string {
  return n == null || !Number.isFinite(n) ? empty : `${fmtScore(n)}%`;
}

/** A change, one decimal at most: "+0.5", "−2", "±0". Uses a true minus sign. */
export function fmtSignedScore(n: number | null | undefined, empty = '—'): string {
  if (n == null || !Number.isFinite(n)) return empty;
  const r = roundScore(n);
  const s = fmtScore(Math.abs(r));
  return r > 0 ? `+${s}` : r < 0 ? `−${s}` : '±0';
}

/** The change between two values, rounded to one decimal so 7.3 − 7.1 reads 0.2, not 0.1999…. */
export function scoreDelta(now: number, before: number): number {
  return roundScore(now - before);
}
