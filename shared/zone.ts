// US Eastern time (America/New_York, DST-aware) helpers. Pure and shared by the server, the client and the seed.
// Dream Credits are defined on Eastern calendar months ('YYYY-MM'), and the demo data is written in Eastern
// working and waking hours, so both use the same wall/unwall logic here and can never drift apart.
//
// A "wall" value is a timestamp whose UTC fields read the Eastern wall clock (e.g. the instant 2026-12-04T05:00Z
// has the wall value Date.UTC(2026, 11, 4, 0, 0)). unwall() turns a wall value back into the real instant.

export const EASTERN_TZ = 'America/New_York';

const MINUTE = 60000;
const HOUR = 3600000;
const DAY = 86400000;

const zoneClock = new Intl.DateTimeFormat('en-US', { timeZone: EASTERN_TZ, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
const zoneOffsets = new Map<number, number>(); // by UTC hour: the zone's offsets change only on the hour

/** The Eastern wall clock at instant `t` (ms), as a timestamp whose UTC fields read that wall time. */
export function wall(t: number): number {
  const h = Math.floor(t / HOUR);
  let offset = zoneOffsets.get(h);
  if (offset == null) {
    const p = Object.fromEntries(zoneClock.formatToParts(h * HOUR).map((x) => [x.type, Number(x.value)]));
    offset = Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!) - h * HOUR;
    zoneOffsets.set(h, offset);
  }
  return t + offset;
}

/**
 * The instant at which the Eastern wall clock reads `w` (a wall() value). In the spring-forward gap (a wall time
 * that never happens) it lands an hour earlier (2:30 reads as 1:30 EST); in the fall-back repeat it picks the first
 * (EDT) occurrence.
 */
export function unwall(w: number): number {
  const guess = w - (wall(w) - w);
  return w - (wall(guess) - guess);
}

/** `hour:minute` Eastern on the calendar date of `d` (its UTC date fields), as an ISO instant. */
export function zoneAt(d: Date, hour = 15, minute = 0): string {
  return new Date(unwall(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hour, minute))).toISOString();
}

/** The Eastern calendar date of instant `t`, as a Date at UTC midnight of that date (for zoneAt()). */
export const zoneDate = (t: number): Date => new Date(Math.floor(wall(t) / DAY) * DAY);

const toMs = (t: string | number | Date): number => (typeof t === 'number' ? t : typeof t === 'string' ? Date.parse(t) : t.getTime());
const pad = (n: number) => String(n).padStart(2, '0');

/** Is `m` a 'YYYY-MM' month string? */
export const isMonth = (m: unknown): m is string => typeof m === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(m);

/** The Eastern 'YYYY-MM' month of an instant. */
export function monthOfInstant(t: string | number | Date): string {
  return new Date(wall(toMs(t))).toISOString().slice(0, 7);
}

/** The Eastern 'YYYY-MM-DD' date of an instant. */
export function dayOfInstant(t: string | number | Date): string {
  return new Date(wall(toMs(t))).toISOString().slice(0, 10);
}

/** `n` months after 'YYYY-MM' (negative goes back). */
export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const total = y * 12 + (m - 1) + n;
  return `${Math.floor(total / 12)}-${pad((((total % 12) + 12) % 12) + 1)}`;
}

/** Whole months from `a` to `b` ('YYYY-MM'; negative when b is earlier). monthsBetween('2026-01','2026-03') = 2. */
export function monthsBetween(a: string, b: string): number {
  const [ya, ma] = a.split('-').map(Number) as [number, number];
  const [yb, mb] = b.split('-').map(Number) as [number, number];
  return (yb - ya) * 12 + (mb - ma);
}

/** Every month from `from` through `to`, inclusive (empty when to < from). */
export function monthRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let m = from; m <= to; m = addMonths(m, 1)) out.push(m);
  return out;
}

/** The instant (ms) Eastern midnight starts the month. */
export function monthStartMs(month: string): number {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return unwall(Date.UTC(y, m - 1, 1));
}
/** The instant (ISO) Eastern midnight starts the month. */
export const monthStartInstant = (month: string): string => new Date(monthStartMs(month)).toISOString();

/** The last millisecond of the month in Eastern time (the next month's start minus 1 ms). */
export const monthEndMs = (month: string): number => monthStartMs(addMonths(month, 1)) - 1;
/** The last millisecond of the month in Eastern time, as ISO. End of day Oct 31 2027 ET = 2027-11-01T03:59:59.999Z. */
export const monthEndInstant = (month: string): string => new Date(monthEndMs(month)).toISOString();

/** The last calendar day of a month, 'YYYY-MM-DD'. */
export function lastDayOfMonth(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return `${month}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "October 2027" (or "Oct 2027" with short). */
export function fmtMonth(month: string, short = false): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const name = MONTHS[m - 1]!;
  return `${short ? name.slice(0, 3) : name} ${y}`;
}

/** "October 31, 2027" for a 'YYYY-MM-DD' date. */
export function fmtLongDay(day: string): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return `${MONTHS[m - 1]} ${d}, ${y}`;
}

/** "3:05 PM" Eastern for an instant. */
export function fmtEasternTime(t: string | number | Date): string {
  const w = new Date(wall(toMs(t)));
  const h = w.getUTCHours();
  return `${h % 12 || 12}:${pad(w.getUTCMinutes())} ${h < 12 ? 'AM' : 'PM'}`;
}

export const ZONE_MS = { MINUTE, HOUR, DAY } as const;
