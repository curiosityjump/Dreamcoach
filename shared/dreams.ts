/** Dream Journal: timeframes, statuses and life areas shared by the server and the client. */

/** Rough timeframes, shortest first. 'during_program' is "before the dreamer's program ends" (no month). */
export const DREAM_HORIZONS = ['during_program', 'within_year', 'years_1_3', 'years_3_5', 'years_5_plus'] as const;
export type DreamHorizon = (typeof DREAM_HORIZONS)[number];
export const DREAM_TIMEFRAMES = [...DREAM_HORIZONS, 'someday'] as const;
export type DreamTimeframe = (typeof DREAM_TIMEFRAMES)[number];
export const TIMEFRAME_META: Record<DreamTimeframe, { label: string; hint: string }> = {
  during_program: { label: 'During the program', hint: 'Something you hope to be living while you are in the program.' },
  within_year: { label: 'Within a year', hint: 'Something you hope to be living in the next 12 months.' },
  years_1_3: { label: '1–3 years', hint: 'A dream for the next few years.' },
  years_3_5: { label: '3–5 years', hint: 'A larger dream that needs time to build.' },
  years_5_plus: { label: '5+ years or lifetime', hint: 'A big one. No rush.' },
  someday: { label: 'Someday', hint: 'No date yet. That is fine.' },
};

export const DREAM_STATUSES = ['active', 'achieved', 'on_hold', 'let_go'] as const;
export type DreamStatus = (typeof DREAM_STATUSES)[number];
export const STATUS_META: Record<DreamStatus, { label: string }> = {
  active: { label: 'Active' },
  achieved: { label: 'Living it' },
  on_hold: { label: 'On hold' },
  let_go: { label: 'Let go' },
};

export const DREAM_AREAS = ['health', 'relationships', 'work', 'money', 'learning', 'adventure', 'creative', 'giving'] as const;
export type DreamArea = (typeof DREAM_AREAS)[number];
export const AREA_META: Record<DreamArea, { label: string }> = {
  health: { label: 'Health & energy' },
  relationships: { label: 'Family & relationships' },
  work: { label: 'Work & career' },
  money: { label: 'Money & home' },
  learning: { label: 'Learning & growth' },
  adventure: { label: 'Travel & adventure' },
  creative: { label: 'Creativity & fun' },
  giving: { label: 'Giving back & purpose' },
};

/**
 * How many dreams a dreamer can work on with their coach at once. Dreamers who had more before the limit came down
 * keep them; another can only be added while they have fewer than this.
 */
export const MAX_FOCUS_DREAMS = 4;

export const isDreamHorizon = (v: unknown): v is DreamHorizon => typeof v === 'string' && (DREAM_HORIZONS as readonly string[]).includes(v);
export const isDreamArea = (v: unknown): v is DreamArea => typeof v === 'string' && (DREAM_AREAS as readonly string[]).includes(v);
/** 'YYYY-MM', month 01–12, year 2000–2150. */
export const isTargetMonth = (v: unknown): v is string => typeof v === 'string' && /^(20\d\d|21[0-4]\d|2150)-(0[1-9]|1[0-2])$/.test(v);

/** Whole months from the current month (UTC) to a 'YYYY-MM' month; negative when it has passed. */
export function monthsUntil(targetMonth: string, now: Date = new Date()): number {
  const [y, m] = targetMonth.split('-').map(Number);
  return (y - now.getUTCFullYear()) * 12 + (m - 1 - now.getUTCMonth());
}

/**
 * Derived timeframe. A target month up to 12 months away (or already past) is "within a year"; up to 36,
 * 1–3 years; up to 60, 3–5 years; beyond, 5+. Months are compared in UTC.
 */
export function timeframeOf(horizon: DreamHorizon | null, targetMonth: string | null, now: Date = new Date()): DreamTimeframe {
  if (targetMonth) {
    const n = monthsUntil(targetMonth, now);
    return n <= 12 ? 'within_year' : n <= 36 ? 'years_1_3' : n <= 60 ? 'years_3_5' : 'years_5_plus';
  }
  return horizon ?? 'someday';
}

/**
 * Rank for "sort by timeline", the default order of dreams everywhere: shortest term first (During the program,
 * within a year, 1–3, 3–5, 5+ years, Someday); within a timeframe, the earlier target month first and dreams with
 * no month after those with one. The server orders every list of dreams the same way (DREAM_ORDER in server/db.ts).
 */
export function timelineSortKey(d: { timeframe: DreamTimeframe; targetMonth: string | null }): string {
  return `${DREAM_TIMEFRAMES.indexOf(d.timeframe)}|${d.targetMonth ?? '9999-99'}`;
}

/** Comparator for the timeline order; ties keep the order they came in (Array.prototype.sort is stable). */
export const byTimeline = (a: { timeframe: DreamTimeframe; targetMonth: string | null }, b: { timeframe: DreamTimeframe; targetMonth: string | null }): number =>
  timelineSortKey(a).localeCompare(timelineSortKey(b));

/** A copy of a list of dreams in the timeline order. */
export const sortByTimeline = <T extends { timeframe: DreamTimeframe; targetMonth: string | null }>(dreams: readonly T[]): T[] => [...dreams].sort(byTimeline);

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** 'YYYY-MM' → "Jun 2027". */
export function monthLabel(targetMonth: string): string {
  const [y, m] = targetMonth.split('-').map(Number);
  return `${MONTHS[m - 1] ?? ''} ${y}`.trim();
}

/**
 * "By Jun 2027", "Within a year", "Someday". A past month on a dream that is not achieved reads
 * "Hoped for by Mar 2026" (neutral, never an alarm).
 */
export function timelineLabel(d: { horizon: DreamHorizon | null; targetMonth: string | null; achievedAt?: string | null }, now: Date = new Date()): string {
  if (d.targetMonth) {
    const past = monthsUntil(d.targetMonth, now) < 0 && !d.achievedAt;
    return `${past ? 'Hoped for by' : 'By'} ${monthLabel(d.targetMonth)}`;
  }
  return TIMEFRAME_META[d.horizon ?? 'someday'].label;
}
