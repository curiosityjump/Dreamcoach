// Dates for team tasks (pure; `today` is always passed in as YYYY-MM-DD).
// A date is a Target (when we would like it; it can slide) or a Deadline (it has to happen by then).
// A passed target is a calm nudge, a missed deadline is stated as a fact, and only a Critical task whose
// deadline is within two days (or missed) is called "Time-sensitive".
import type { DueKind, TaskPriority } from './types.ts';

const MS_DAY = 86400000;
const utc = (d: string) => Date.parse(`${d}T00:00:00Z`);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const isDay = (d: unknown): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(utc(d)) && iso(utc(d)) === d;
export const addDays = (d: string, n: number): string => iso(utc(d) + n * MS_DAY);
/** 0 = Sunday … 6 = Saturday. */
export const dayOfWeek = (d: string): number => new Date(utc(d)).getUTCDay();
/** Whole days from `a` to `b` (negative when b is earlier). */
export const daysBetween = (a: string, b: string): number => Math.round((utc(b) - utc(a)) / MS_DAY);
/** The Monday after `d` (a Monday gives the Monday a week later). */
export const nextMonday = (d: string): string => addDays(d, ((8 - dayOfWeek(d)) % 7) || 7);
/** `n` weekdays after `d`, skipping Saturdays and Sundays. */
export function addWorkingDays(d: string, n: number): string {
  let out = d;
  for (let left = n; left > 0; ) {
    out = addDays(out, 1);
    const w = dayOfWeek(out);
    if (w !== 0 && w !== 6) left--;
  }
  return out;
}
/** "Dec 4" (with the year when it is not `today`'s year). */
export function fmtDay(d: string, today?: string): string {
  const [y, m, day] = d.split('-').map(Number) as [number, number, number];
  return `${MONTHS[m - 1]} ${day}${today && today.slice(0, 4) !== d.slice(0, 4) ? `, ${y}` : ''}`;
}
/** Weeks of a month ('YYYY-MM'), Sunday first; days outside the month are null. */
export function monthGrid(month: string): (string | null)[][] {
  const first = `${month}-01`;
  const [y, m] = month.split('-').map(Number) as [number, number];
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells: (string | null)[] = Array.from({ length: dayOfWeek(first) }, () => null);
  for (let i = 0; i < days; i++) cells.push(addDays(first, i));
  while (cells.length % 7) cells.push(null);
  const weeks: (string | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}
/** The month before (-1) or after (+1) a 'YYYY-MM'. */
export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
}

/** The quick picks of the date sheet, in order. */
export function quickPicks(today: string): { key: string; label: string; date: string }[] {
  return [
    { key: 'today', label: 'Today', date: today },
    { key: 'tomorrow', label: 'Tomorrow', date: addDays(today, 1) },
    { key: 'next-week', label: 'Next week', date: nextMonday(today) },
    { key: 'two-weeks', label: 'In two weeks', date: addDays(today, 14) },
    { key: 'month', label: 'In a month', date: addDays(today, 30) },
  ];
}

export type DueState = 'none' | 'done' | 'ahead' | 'pastTarget' | 'missedDeadline';
interface Dated { dueOn: string | null; dueKind: DueKind; done?: boolean }

/** Today itself is never "past". A finished task has no state beyond its plain date. */
export function dueState(t: Dated, today: string): DueState {
  if (!t.dueOn) return 'none';
  if (t.done) return 'done';
  if (t.dueOn >= today) return 'ahead';
  return t.dueKind === 'deadline' ? 'missedDeadline' : 'pastTarget';
}

/** The only red: an open Critical task whose deadline is within two days or missed. Never a target. */
export function isTimeSensitive(t: Dated & { priority: TaskPriority }, today: string): boolean {
  return !t.done && !!t.dueOn && t.dueKind === 'deadline' && t.priority === 'urgent' && daysBetween(today, t.dueOn) <= 2;
}

/** The words shown for a date, the same everywhere. `short` is the form used on board cards. */
export function dueWords(state: DueState, kind: DueKind, dateText: string, short = false): string {
  switch (state) {
    case 'none': return '';
    case 'done': return dateText;
    case 'ahead': return `${kind === 'deadline' ? 'Deadline' : 'Target'} ${dateText}`;
    case 'pastTarget': return short ? `Target was ${dateText}` : `Ready when you are · target was ${dateText}`;
    case 'missedDeadline': return `Missed deadline · ${dateText}`;
  }
}

/** The stored priority values, shown as importance. */
export const IMPORTANCE_WORDS: Record<TaskPriority, string> = { low: 'Nice to have', normal: 'Normal', high: 'Important', urgent: 'Critical' };
const IMPORTANCE_ORDER: TaskPriority[] = ['urgent', 'high', 'normal', 'low'];

export interface FreshStartTask { id: number; dueOn: string | null; dueKind: DueKind; priority: TaskPriority; done?: boolean; /** Place in the person's top 3, when it has one. */ rank?: number | null }

/**
 * Fresh start: new targets for every open task whose target has passed, spread over the next ten working days.
 * Top 3 first, then importance, then the oldest target. Deadlines, finished tasks and dates still ahead are left alone.
 */
export function freshStartDates(tasks: FreshStartTask[], today: string): { id: number; dueOn: string }[] {
  const late = tasks.filter((t) => dueState(t, today) === 'pastTarget');
  const sorted = [...late].sort((a, b) =>
    (a.rank ?? 99) - (b.rank ?? 99)
    || IMPORTANCE_ORDER.indexOf(a.priority) - IMPORTANCE_ORDER.indexOf(b.priority)
    || a.dueOn!.localeCompare(b.dueOn!)
    || a.id - b.id);
  return sorted.map((t, k) => ({ id: t.id, dueOn: addWorkingDays(today, 1 + Math.floor((k * 10) / sorted.length)) }));
}
