// When a dreamer means to do an action (pure; `today` is always passed in as YYYY-MM-DD, the browser's own day).
// Optional and calm: "Today", "This weekend" or a date (with a time if they like). A date that has gone by reads
// as "Was planned for …", never as late or overdue (DECISIONS #4, #175).
import { addDays, dayOfWeek, isDay } from './teamDates.ts';

export type ActionTimelineKind = 'today' | 'weekend' | 'date';
export const ACTION_TIMELINE_KINDS: readonly ActionTimelineKind[] = ['today', 'weekend', 'date'];

/** The timeline of an action: which choice was made, the day it resolved to, and an optional time on that day. */
export interface ActionTimeline {
  kind: ActionTimelineKind;
  /** 'YYYY-MM-DD', worked out in the browser when Today or This weekend was chosen. */
  date: string;
  /** 'HH:MM' (24-hour), only with a picked date. */
  time: string | null;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export { isDay };
/** 'HH:MM', 00:00 to 23:59. */
export const isClockTime = (t: unknown): t is string => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);

/** The calendar day of a moment in the browser's (or server's) own time zone. */
export function localDay(at: Date = new Date()): string {
  return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;
}

/** "This weekend": the coming Saturday, or today when today is already Saturday or Sunday. */
export function weekendDate(today: string): string {
  const w = dayOfWeek(today);
  if (w === 6 || w === 0) return today;
  return addDays(today, 6 - w);
}

/** The day a quick choice stands for. */
export function resolveTimelineDate(kind: 'today' | 'weekend', today: string): string {
  return kind === 'today' ? today : weekendDate(today);
}

/** A timeline for a quick choice, worked out against `today`. */
export function quickTimeline(kind: 'today' | 'weekend', today: string): ActionTimeline {
  return { kind, date: resolveTimelineDate(kind, today), time: null };
}

/**
 * Why a timeline cannot be stored, or null when it can. Today can be any day (it is the writer's own day);
 * This weekend must be a Saturday or a Sunday; a time goes only with a picked date.
 */
export function timelineProblem(t: { kind: string; date: unknown; time?: unknown }): string | null {
  if (!ACTION_TIMELINE_KINDS.includes(t.kind as ActionTimelineKind)) return 'Choose Today, This weekend or a date.';
  if (!isDay(t.date)) return 'Pick a day, like 2026-12-19.';
  if (t.time != null && t.time !== '') {
    if (!isClockTime(t.time)) return 'Use a time like 18:30.';
    if (t.kind !== 'date') return 'A time goes with a date you pick.';
  }
  if (t.kind === 'weekend' && dayOfWeek(t.date) !== 6 && dayOfWeek(t.date) !== 0) return 'This weekend is a Saturday or a Sunday.';
  return null;
}

/** "Sat, Dec 19" (with the year when it is not `today`'s year). */
export function fmtTimelineDay(d: string, today?: string): string {
  const [y, m, day] = d.split('-').map(Number) as [number, number, number];
  return `${WEEKDAYS[dayOfWeek(d)]}, ${MONTHS[m - 1]} ${day}${today && today.slice(0, 4) !== d.slice(0, 4) ? `, ${y}` : ''}`;
}

/** "6:30 PM" from "18:30". */
export function fmtClock(t: string): string {
  const [h, m] = t.split(':').map(Number) as [number, number];
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

/** The last day a timeline still counts as ahead or now (a weekend lasts until its Sunday). */
const lastDay = (t: ActionTimeline): string => (t.kind === 'weekend' && dayOfWeek(t.date) === 6 ? addDays(t.date, 1) : t.date);

/** Whether the timeline's day (or weekend) has gone by. */
export function timelinePassed(t: ActionTimeline, today: string): boolean {
  return lastDay(t) < today;
}

/**
 * How a timeline reads on an action: "Today", "Today · 6:30 PM", "Tomorrow", "This weekend (Sat, Dec 19)",
 * "Tue, Dec 22 · 9:00 AM", and once it has gone by, "Was planned for Tue, Dec 8" or "Was planned for Tue, Dec 8 ·
 * 6:30 PM" (calmly, never as late; the time joins the day the same way in both).
 */
export function actionTimelineLabel(t: ActionTimeline, today: string): string {
  const at = t.time ? ` · ${fmtClock(t.time)}` : '';
  if (timelinePassed(t, today)) {
    return t.kind === 'weekend' ? `Was planned for the weekend of ${fmtTimelineDay(t.date, today)}` : `Was planned for ${fmtTimelineDay(t.date, today)}${at}`;
  }
  if (t.kind === 'weekend') return `This weekend (${fmtTimelineDay(t.date, today)})`;
  if (t.date === today) return `Today${at}`;
  if (t.date === addDays(today, 1)) return `Tomorrow${at}`;
  return `${fmtTimelineDay(t.date, today)}${at}`;
}

/**
 * "By timeline" order: what is coming up first (today onwards, soonest first; on one day, those with a time in time
 * order, then the ones with none), then those whose day has gone by (the most recent first), then actions without a
 * timeline. Without `today` every dated action counts as coming up. Ties keep the order they came in
 * (Array.prototype.sort is stable).
 */
export function compareByTimeline(a: ActionTimeline | null, b: ActionTimeline | null, today?: string): number {
  if (!a || !b) return a ? -1 : b ? 1 : 0;
  if (today) {
    const pa = timelinePassed(a, today), pb = timelinePassed(b, today);
    if (pa !== pb) return pa ? 1 : -1;
    if (pa) return a.date !== b.date ? (a.date > b.date ? -1 : 1) : sameDay(a, b);
  }
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  return sameDay(a, b);
}

function sameDay(a: ActionTimeline, b: ActionTimeline): number {
  if (a.time && b.time) return a.time < b.time ? -1 : a.time > b.time ? 1 : 0;
  return a.time ? -1 : b.time ? 1 : 0;
}

/** A copy of `items` in "By timeline" order. */
export function sortByActionTimeline<T extends { timeline: ActionTimeline | null }>(items: readonly T[], today?: string): T[] {
  return [...items].sort((x, y) => compareByTimeline(x.timeline, y.timeline, today));
}
