/**
 * Think out loud for team projects: what is sent to the planner, checking the plan that comes back, setting up what the
 * person accepted, and the bot guard.
 *
 * The privacy line: the context is team-project data only. This module reads projects, their columns, tasks, ideas for
 * later, top 3 lists and the names of team members. It never reads comments, orgs, KPIs, groups, sessions, surveys or
 * anything a dreamer wrote. Dreamers' names and email addresses are read for one purpose: to take them out of whatever
 * is sent. Nothing is stored between "Sort it out" and "Set it up".
 */
import { z } from 'zod';
import type { DB } from './db.ts';
import { nowIso } from './db.ts';
import { HAS_VIEW, initials, type Viewer } from './auth.ts';
import { HttpError } from './commands.ts';
import * as team from './team.ts';
import { aiReady, makePlanner, type Planner } from './teamAi.ts';
import { samplePlan, type SampleData } from './teamThinkSample.ts';
import { assignPriority } from '../shared/priorities.ts';
import { daysBetween, IMPORTANCE_WORDS, isDay } from '../shared/teamDates.ts';
import { mergeChecklist, newSteps, stepKey, updateDate } from '../shared/thinkPlan.ts';
import type { ChecklistItem, DueKind, TaskPriority, TaskSnapshot, TeamMember, ThinkAlert, ThinkApplyItem, ThinkItem, ThinkItemCore, ThinkKind, ThinkMade, ThinkPlan, ThinkSent, ThinkSkipped, ThinkStatus } from '../shared/types.ts';

const demo = (v: Viewer) => (v.isDemo ? 1 : 0);
export const TEXT_MAX = 20000;
export const HISTORY_MAX = 6;
export const PLAN_JSON_MAX = 60000;
export const ITEMS_MAX = 30;
export const CAPS = { projects: 12, tasksPerProject: 40, tasks: 150, description: 300, step: 200, stepChars: 60000, ideas: 30, ideaNotes: 160, projectDescription: 200 };
/** Everything that goes to the planner in one request (context, the person's words, earlier plans), in characters. */
export const INPUT_MAX = 300000;

/* ---------- Availability and the caps ---------- */

/** Calls per person per hour before the pause. It is a bot guard, not a budget. */
export const hourlyCap = () => { const n = Number(process.env.DC_AI_HOURLY); return Number.isInteger(n) && n > 0 ? n : 60; };
/** Plans per UTC day for the whole demo realm (its password is public), on top of the per-person cap. */
export const demoDailyCap = () => { const n = Number(process.env.DC_AI_DEMO_DAILY); return Number.isInteger(n) && n >= 0 && process.env.DC_AI_DEMO_DAILY?.trim() ? n : 200; };
/** The test planner: only on a server that is not production, and only when asked for with DC_AI_FAKE=1. */
export const fakePlanner = () => process.env.NODE_ENV !== 'production' && process.env.DC_AI_FAKE === '1';

/**
 * off: no key, so the feature is hidden. ai: the real model (or a planner passed in by a test), the same for sample-data
 * accounts and real ones. sample: the built-in test planner (fakePlanner()), never in production.
 */
export function thinkMode(_viewer: Viewer, injected = false): ThinkStatus['mode'] {
  if (injected) return 'ai';
  if (fakePlanner()) return 'sample';
  return aiReady() ? 'ai' : 'off';
}

/** One plan request at a time per person (per server process; a plan takes seconds). */
const busy = new WeakMap<DB, Set<number>>();
const busyOf = (db: DB) => { let b = busy.get(db); if (!b) busy.set(db, (b = new Set())); return b; };
const PAUSED = 'Think out loud is paused for you while the Director takes a look. It will be back soon.';
export const DEMO_FULL = 'The demo has had its share of Think out loud for today. It will be back tomorrow.';
const isPaused = (db: DB, userId: number) => !!db.prepare('SELECT 1 FROM team_ai_pauses WHERE user_id = ?').get(userId);
const HOUR = 3600_000;
const startOfUtcDay = (now: number) => now - (now % 86400_000);
/** Calls that count toward the person's hourly cap (a Director's Resume starts the count again). */
const hourlyCalls = (db: DB, userId: number, now: number) => (db.prepare('SELECT COUNT(*) AS n FROM team_ai_calls WHERE user_id = ? AND hourly = 1 AND at > ?').get(userId, now - HOUR) as { n: number }).n;
const demoCallsToday = (db: DB, now: number) => (db.prepare('SELECT COUNT(*) AS n FROM team_ai_calls WHERE is_demo = 1 AND at >= ?').get(startOfUtcDay(now)) as { n: number }).n;

export function thinkStatus(db: DB, viewer: Viewer, injected = false): ThinkStatus {
  return { mode: thinkMode(viewer, injected), paused: isPaused(db, viewer.user.id), perHour: hourlyCap(), textMax: TEXT_MAX, ...(viewer.isDemo ? { demoPerDay: demoDailyCap() } : {}) };
}

/** People in the viewer's realm whose Think out loud is paused (for the Director's alert). */
export function listAlerts(db: DB, viewer: Viewer): ThinkAlert[] {
  return (db.prepare('SELECT u.id, u.name, a.paused_at, a.calls FROM team_ai_pauses a JOIN users u ON u.id = a.user_id WHERE u.is_demo = ? ORDER BY a.paused_at').all(demo(viewer)) as { id: number; name: string; paused_at: string; calls: number }[])
    .map((r) => ({ member: { id: r.id, name: r.name, initials: initials(r.name) }, pausedAt: r.paused_at, calls: r.calls }));
}
/** Any Director in the realm may resume anyone, themselves included (a team with one Director must not lock itself out). */
export function resume(db: DB, viewer: Viewer, userId: number): void {
  if (!db.prepare('SELECT 1 FROM users WHERE id = ? AND is_demo = ?').get(userId, demo(viewer))) throw new HttpError(404, 'Person not found.', 'not_found');
  db.transaction(() => {
    db.prepare('DELETE FROM team_ai_pauses WHERE user_id = ?').run(userId);
    // The person's hourly count starts again; the calls still count toward the demo's day.
    db.prepare('UPDATE team_ai_calls SET hourly = 0 WHERE user_id = ?').run(userId);
  })();
}

/* ---------- What is sent ---------- */

const clip = (x: unknown, n: number) => { const v = String(x ?? '').replace(/\s+/g, ' ').trim(); return v.length > n ? `${v.slice(0, n)}…` : v; };
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

interface Named { member: TeamMember; label: string; role: 'coach' | 'director' }
/** Team members as the planner knows them: first names, with a last initial only where two share a first name. */
export function teamNames(db: DB, viewer: Viewer): Named[] {
  const rows = db.prepare(`SELECT u.id, u.name, ${HAS_VIEW('u', 'director')} AS is_director FROM users u WHERE u.is_demo = ? AND (${HAS_VIEW('u', 'coach')} OR ${HAS_VIEW('u', 'director')}) ORDER BY u.name COLLATE NOCASE`).all(demo(viewer)) as { id: number; name: string; is_director: number }[];
  const first = (n: string) => n.trim().split(/\s+/)[0] ?? n;
  const count = new Map<string, number>();
  for (const r of rows) count.set(first(r.name).toLowerCase(), (count.get(first(r.name).toLowerCase()) ?? 0) + 1);
  return rows.map((r) => {
    const parts = r.name.trim().split(/\s+/);
    const shared = (count.get(first(r.name).toLowerCase()) ?? 0) > 1 && parts.length > 1;
    return { member: { id: r.id, name: r.name, initials: initials(r.name) }, label: shared ? `${parts[0]} ${parts[parts.length - 1]!.charAt(0)}.` : first(r.name), role: r.is_director ? 'director' as const : 'coach' as const };
  });
}

interface CtxTask { id: number; project_id: number; column_name: string; title: string; description: string; assignee_id: number | null; due_on: string | null; due_kind: DueKind; priority: TaskPriority; labels: string; checklist: string }

/**
 * What went out for each task's checklist: step id → the text the planner saw. A step whose text went out unchanged
 * can be kept, changed or taken off by the plan; a step the planner saw only as a placeholder (it mentions a dreamer,
 * or it was clipped), or did not see at all (over the budget), is always kept.
 */
export type ShownSteps = Map<number, Map<string, string>>;

/**
 * The team's open work as text, with caps: 12 projects (most recently active first), 40 open tasks per project and
 * 150 in all (most recently changed first), descriptions clipped to 300 characters, whole checklists (a task holds at
 * most 50 steps of 200 characters) up to 60,000 characters of steps in all, 30 ideas. Done tasks are only counted.
 * No comments. Every task, step and idea line, project, column and label that mentions a dreamer is left out (see
 * dreamerGuard); the task itself is still listed by number so the planner can refer to it.
 */
export function buildContext(db: DB, viewer: Viewer, today: string, guard: DreamerGuard = dreamerGuard(db, viewer)): { text: string; sent: Omit<ThinkSent, 'namesRemoved'>; sample: SampleData; steps: ShownSteps } {
  const names = teamNames(db, viewer);
  const label = (id: number | null) => names.find((n) => n.member.id === id)?.label ?? '';
  const me = names.find((n) => n.member.id === viewer.user.id);
  const tops = team.priorityRows(db, viewer);
  const json = <T,>(s: string, fallback: T): T => { try { return JSON.parse(s) as T; } catch { return fallback; } };
  /** The text as it may be sent, or the placeholder when it mentions a dreamer. */
  const safe = (text: string, placeholder: string) => (guard.mentions(text) ? (guard.leftOut(), placeholder) : text);

  const projects = (db.prepare(
    `SELECT p.id, p.name, p.description, (SELECT MAX(t.updated_at) FROM tasks t WHERE t.project_id = p.id) AS active
     FROM projects p WHERE p.is_demo = ? AND p.archived_at IS NULL ORDER BY COALESCE(active, p.created_at) DESC, p.id LIMIT ?`,
  ).all(demo(viewer), CAPS.projects) as { id: number; name: string; description: string }[]);
  const lines: string[] = [
    `Today is ${today} (${WEEKDAYS[new Date(`${today}T00:00:00Z`).getUTCDay()]}).`,
    `I am ${me?.label ?? 'a team member'} (${viewer.user.role === 'director' ? 'director' : 'coach'}).`,
    `Team (first names): ${names.map((n) => `${n.label} (${n.role})`).join(', ')}.`,
    '',
    'Open projects ([x] = a ticked checklist step):',
  ];
  const sample: SampleData = { projects: projects.map((p) => ({ id: p.id, name: p.name })), tasks: [] };
  const steps: ShownSteps = new Map();
  let listed = 0;
  let stepChars = 0;
  for (const p of projects) {
    const cols = db.prepare('SELECT name, is_done FROM project_columns WHERE project_id = ? ORDER BY position, id').all(p.id) as { name: string; is_done: number }[];
    const open = db.prepare(
      `SELECT t.id, t.project_id, c.name AS column_name, t.title, t.description, t.assignee_id, t.due_on, t.due_kind, t.priority, t.labels, t.checklist
       FROM tasks t JOIN project_columns c ON c.id = t.column_id WHERE t.project_id = ? AND c.is_done = 0 ORDER BY t.updated_at DESC, t.id DESC`,
    ).all(p.id) as CtxTask[];
    const done = (db.prepare('SELECT COUNT(*) AS n FROM tasks t JOIN project_columns c ON c.id = t.column_id WHERE t.project_id = ? AND c.is_done = 1').get(p.id) as { n: number }).n;
    const shown = open.slice(0, Math.max(0, Math.min(CAPS.tasksPerProject, CAPS.tasks - listed)));
    listed += shown.length;
    const colName = (name: string, n: number) => safe(clip(name, 60), `column ${n + 1}`);
    const pname = safe(clip(p.name, 120), '(a project whose name mentions a dreamer)');
    const pdesc = p.description.trim() ? safe(clip(p.description, CAPS.projectDescription), '') : '';
    lines.push(`## P${p.id} "${pname}"${pdesc ? ` — ${pdesc}` : ''}`);
    lines.push(`Columns: ${cols.map((c, n) => `${colName(c.name, n)}${c.is_done ? ' (done)' : ''}`).join(' | ')}`);
    const okLabel = (l: string) => !guard.mentions(l);
    const inUse = [...new Set(open.flatMap((t) => json<string[]>(t.labels, [])))].filter((l) => okLabel(l) || (guard.leftOut(), false)).sort((a, b) => a.localeCompare(b));
    if (inUse.length) lines.push(`Labels in use: ${inUse.slice(0, 20).join(', ')}`);
    for (const t of shown) {
      sample.tasks.push({ id: t.id, title: t.title, projectId: p.id });
      const labels = json<string[]>(t.labels, []).filter((l) => !guard.mentions(l));
      const top = tops.filter((r) => r.taskId === t.id).sort((a, b) => a.rank - b.rank).map((r) => `#${r.rank} ${label(r.userId)}`);
      const col = cols.findIndex((c) => c.name === t.column_name);
      lines.push([
        `- T${t.id} "${safe(clip(t.title, 300), '(title left out: it mentions a dreamer)')}" [${colName(t.column_name, Math.max(0, col))}]`,
        label(t.assignee_id) && `who: ${label(t.assignee_id)}`,
        t.due_on && `${t.due_kind === 'deadline' ? 'deadline' : 'target'}: ${t.due_on}`,
        t.priority !== 'normal' && `importance: ${IMPORTANCE_WORDS[t.priority]?.toLowerCase() ?? t.priority}`,
        labels.length && `labels: ${labels.join(', ')}`,
        top.length && `top 3: ${top.join(', ')}`,
      ].filter(Boolean).join('; '));
      if (t.description.trim()) lines.push(`    notes: ${safe(clip(t.description, CAPS.description), '(left out: it mentions a dreamer)')}`);
      const list = team.parseChecklist(db, t.id, t.checklist);
      const sent = new Map<string, string>();
      let n = 0;
      for (const [i, c] of list.entries()) {
        const text = safe(clip(c.text, CAPS.step), `(step ${i + 1} left out: it mentions a dreamer)`);
        if (stepChars + text.length > CAPS.stepChars) break;
        stepChars += text.length;
        sent.set(c.id, text);
        lines.push(`    ${c.done ? '[x]' : '[ ]'} ${text}`);
        n++;
      }
      if (list.length > n) lines.push(`    (+ ${list.length - n} more step${list.length - n === 1 ? '' : 's'} not shown)`);
      steps.set(t.id, sent);
    }
    if (!open.length) lines.push('(no open tasks)');
    if (open.length > shown.length) lines.push(`(+ ${open.length - shown.length} more open task${open.length - shown.length === 1 ? '' : 's'} not shown)`);
    if (done) lines.push(`(+ ${done} done task${done === 1 ? '' : 's'} not shown)`);
    lines.push('');
  }
  if (!projects.length) lines.push('(none)', '');

  const ideas = db.prepare(
    `SELECT i.id, i.title, i.notes, CASE WHEN p.archived_at IS NULL THEN i.project_id END AS project_id FROM team_ideas i LEFT JOIN projects p ON p.id = i.project_id
     WHERE i.is_demo = ? ORDER BY i.created_at DESC, i.id DESC LIMIT ?`,
  ).all(demo(viewer), CAPS.ideas) as { id: number; title: string; notes: string; project_id: number | null }[];
  lines.push('Ideas for later:');
  for (const i of ideas) {
    // An idea that mentions a dreamer anywhere goes out as a placeholder only, without its notes.
    const out = guard.mentions(i.title) || guard.mentions(i.notes);
    if (out) guard.leftOut();
    const notes = out ? '' : clip(i.notes, CAPS.ideaNotes);
    lines.push(`- I${i.id} "${out ? '(an idea that mentions a dreamer)' : clip(i.title, 300)}"${i.project_id ? ` (belongs with P${i.project_id})` : ''}${notes ? `: ${notes}` : ''}`);
  }
  if (!ideas.length) lines.push('(none)');
  const mine = tops.filter((r) => r.userId === viewer.user.id);
  lines.push('', `My top 3: ${mine.length ? mine.map((r) => `${r.rank}. T${r.taskId}`).join('  ') : '(empty)'}`);
  return { text: lines.join('\n'), sent: { projects: projects.length, tasks: listed, ideas: ideas.length, members: names.length }, sample, steps };
}

/* ---------- Keeping dreamers out ---------- */

/** Accents and case do not matter when a name is matched: "José Ñandú" is "jose nandu". */
const fold = (s: string) => s.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase();
const WORD = /[\p{L}\p{M}\p{N}]+/gu;
/**
 * Everyday words that are also given names. Written with a capital letter they count as a name ("Will said…"); in
 * lower case they are left alone ("we will book…").
 */
const EVERYDAY = new Set(['will', 'may', 'can', 'mark', 'bill', 'art', 'hope', 'joy', 'grace', 'faith', 'rose', 'june', 'april', 'august', 'summer', 'autumn', 'dawn', 'sky', 'star', 'rich', 'frank', 'chance', 'max', 'pat', 'ray', 'drew', 'jack', 'sunny', 'young', 'long', 'white', 'black', 'brown', 'green', 'king', 'love', 'day', 'major', 'page', 'hall', 'wood', 'park', 'cook', 'west', 'north', 'price', 'fair', 'bright', 'gay', 'just', 'hart', 'lane', 'rice', 'nice', 'best', 'early', 'new', 'old', 'good', 'well', 'little', 'small', 'short', 'strong', 'the', 'and', 'for', 'van', 'von', 'de', 'la', 'le', 'da', 'del', 'di', 'du', 'el', 'al', 'bin', 'ben', 'mac', 'mc']);
const NAME_OUT = '[name removed]';

export interface DreamerGuard {
  /** True when the text names a dreamer (any part of a dreamer's name, or their email address). */
  mentions: (s: string) => boolean;
  /** The text with every dreamer's name and email taken out ("[name removed]"), counted. */
  clean: (s: string) => string;
  /** The same, not counted (used to recognise steps that come back). */
  quiet: (s: string) => string;
  /** Counts one line left out because it mentions a dreamer. */
  leftOut: () => void;
  /** Names taken out plus lines left out so far. */
  removed: () => number;
}

/**
 * Keeps dreamers out of what is sent. The dreamers' names and email addresses in the viewer's realm are read for this
 * one purpose. Every word of a dreamer's name counts on its own (first name, last name, a one-word name), matched
 * without regard to case or accents and in any order ("Quixano, Zelda", "Zelda Q.", "Ms Quixano"). Words that are also
 * part of a team member's name are not matched (a task can be theirs; someone who is a dreamer and on the team keeps
 * their name). Stored team work uses `mentions` and leaves the whole line out; what the person writes uses `clean`.
 */
export function dreamerGuard(db: DB, viewer: Viewer): DreamerGuard {
  const rows = db.prepare(
    `SELECT u.name, u.email FROM users u WHERE u.is_demo = ? AND (EXISTS (SELECT 1 FROM dreamers d WHERE d.user_id = u.id) OR ${HAS_VIEW('u', 'dreamer')})
       AND NOT (${HAS_VIEW('u', 'coach')} OR ${HAS_VIEW('u', 'director')})`,
  ).all(demo(viewer)) as { name: string; email: string }[];
  const split = (name: string) => fold(name).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 2);
  const teamWords = new Set(listTeamNames(db, viewer).flatMap(split));
  const words = new Set(rows.flatMap((r) => split(r.name)).filter((w) => !teamWords.has(w)));
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const emails = [...new Set(rows.map((r) => r.email.trim()).filter(Boolean).map(esc))].sort((a, b) => b.length - a.length);
  const emailRes: RegExp[] = [];
  for (let i = 0; i < emails.length; i += 200) emailRes.push(new RegExp(`(?:${emails.slice(i, i + 200).join('|')})`, 'giu'));
  const isName = (w: string) => { const f = fold(w); return words.has(f) && (!EVERYDAY.has(f) || /^\p{Lu}/u.test(w)); };
  const MARK = '\u0000';
  const strip = (s: string, count: boolean) => {
    let out = s.normalize('NFC');
    for (const re of emailRes) out = out.replace(re, MARK);
    out = out.replace(WORD, (w) => (isName(w) ? MARK : w));
    // "Zelda Quixano", "Quixano, Zelda" and "Zelda-Quixano" are one name: one "[name removed]".
    return out.replace(/\u0000(?:[\s,.\-_'’]{0,3}\u0000)*/g, () => { if (count) n++; return NAME_OUT; });
  };
  let n = 0;
  return {
    mentions: (s) => { const t = s.normalize('NFC'); if (emailRes.some((re) => { re.lastIndex = 0; return re.test(t); })) return true; for (const m of t.matchAll(WORD)) if (isName(m[0])) return true; return false; },
    clean: (s) => strip(s, true),
    quiet: (s) => strip(s, false),
    leftOut: () => { n++; },
    removed: () => n,
  };
}
const listTeamNames = (db: DB, viewer: Viewer) => team.listMembers(db, viewer).map((m) => m.name);
const deepClean = (v: unknown, clean: (s: string) => string): unknown =>
  typeof v === 'string' ? clean(v) : Array.isArray(v) ? v.map((x) => deepClean(x, clean)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deepClean(x, clean)])) : v;

/* ---------- The plan's shape ---------- */

const KINDS: ThinkKind[] = ['project', 'task', 'steps', 'update', 'comment', 'idea', 'priority'];
const str = (n: number) => z.string().catch('').transform((s) => s.slice(0, n));
const int = z.number().int().catch(0).transform((n) => (Number.isSafeInteger(n) && n > 0 ? n : 0));
/** One plan item as the planner writes it. Unknown keys are dropped, wrong types become "not set", long text is cut. */
export const coreItem = z.object({
  ref: str(20), kind: z.enum(KINDS as [ThinkKind, ...ThinkKind[]]), title: str(300), notes: str(8000), why: str(300),
  tasks: z.array(str(300)).catch([]).transform((a) => a.slice(0, 50)),
  projectId: int, projectRef: str(20), taskId: int, taskRef: str(20), column: str(60), when: str(10), deadline: z.boolean().catch(false), who: str(80),
  importance: z.enum(['', 'low', 'normal', 'high', 'urgent']).catch(''), labels: z.array(str(30)).catch([]).transform((a) => a.slice(0, 10)), rank: int,
});
/** A plan as it travels: the planner's answer, and the earlier plans the browser sends back with feedback. */
export const corePlan = z.object({ summary: str(1000), questions: z.array(str(300)).catch([]), items: z.array(z.unknown()) });
export const applyItem = coreItem.extend({ removeItemIds: z.array(z.string().max(40)).max(60).optional(), rev: z.number().int().optional() });

function parseCore(raw: unknown): { summary: string; questions: string[]; items: ThinkItemCore[] } | null {
  const p = corePlan.safeParse(raw);
  if (!p.success) return null;
  const items: ThinkItemCore[] = [];
  for (const it of p.data.items.slice(0, 100)) { const r = coreItem.safeParse(it); if (r.success) items.push(r.data); }
  return { summary: p.data.summary, questions: p.data.questions.filter(Boolean).slice(0, 3), items };
}

const GONE_TASK = 'That task is no longer open.';
const GONE_PROJECT = 'That project isn’t available.';
export const CHANGED = 'This task changed since the plan was made. Sort it out again to see it as it is now.';

function snapshot(db: DB, viewer: Viewer, taskId: number): TaskSnapshot | null {
  try {
    const place = team.taskPlace(db, viewer, taskId);
    if (!place.open) return null;
    const t = team.getTask(db, viewer, taskId);
    return { id: t.id, rev: t.rev, projectId: t.projectId, projectName: place.projectName, title: t.title, description: t.description, checklist: t.checklist, dueOn: t.dueOn, dueKind: t.dueKind, assignee: t.assignee, priority: t.priority };
  } catch (e) {
    if (e instanceof HttpError && e.status === 404) return null;
    throw e;
  }
}
function openProject(db: DB, viewer: Viewer, projectId: number): { id: number; name: string } | null {
  return (db.prepare('SELECT id, name FROM projects WHERE id = ? AND is_demo = ? AND archived_at IS NULL').get(projectId, demo(viewer)) as { id: number; name: string } | undefined) ?? null;
}
/** `who` → the one team member it names (first name as listed, a unique first name, or the full name). */
function resolveWho(names: Named[], who: string): { member: TeamMember | null; note?: string } {
  const w = who.trim().replace(/\s+/g, ' ').toLowerCase();
  if (!w) return { member: null };
  const hits = names.filter((n) => n.label.toLowerCase() === w || n.member.name.trim().replace(/\s+/g, ' ').toLowerCase() === w || (n.member.name.trim().split(/\s+/)[0] ?? '').toLowerCase() === w);
  if (hits.length === 1) return { member: hits[0]!.member };
  return { member: null, note: hits.length ? `More than one person is called ${who.trim()}. Say which with a last initial in “Anything to change?”.` : `No one called ${who.trim()} is on the team.` };
}

/**
 * The plan's steps for an existing task, in the task's own words. A step the planner saw as a placeholder or clipped
 * comes back in that form; it is given its own words again, so it is recognised as the step it is (and keeps its id
 * and tick) instead of looking like a new one. For an update (the complete revised list), a step the planner did not
 * see word for word and left out is put back where it was: only steps it really saw can come off.
 */
export function recogniseSteps(current: ChecklistItem[], texts: string[], shown: Map<string, string> | undefined, quiet: (s: string) => string, complete: boolean): string[] {
  const sentAs = (c: ChecklistItem) => shown?.get(c.id);
  const out = texts.map((t) => {
    const k = stepKey(t);
    if (current.some((c) => stepKey(c.text) === k)) return t;
    const hit = current.find((c) => { const s = sentAs(c); return (s !== undefined && stepKey(s) === k) || stepKey(quiet(c.text)) === k; });
    return hit ? hit.text : t;
  });
  if (!complete || !out.some((t) => t.trim())) return out;
  const keys = () => new Set(out.map(stepKey));
  current.forEach((c, i) => {
    if (sentAs(c) === c.text || keys().has(stepKey(c.text))) return;
    // Put it back after the nearest earlier step that is still on the list (or first).
    let at = 0;
    for (let j = i - 1; j >= 0; j--) { const k = out.findIndex((t) => stepKey(t) === stepKey(current[j]!.text)); if (k !== -1) { at = k + 1; break; } }
    out.splice(at, 0, c.text);
  });
  return out;
}

/**
 * Checks a plan against the team's real work before it reaches the browser: every id must be an open thing in the
 * viewer's realm, refs must point at items in the same plan, names resolve to team members, and what cannot be set up
 * says why. Adds the "before" picture for items that change an existing task.
 */
export function checkPlan(db: DB, viewer: Viewer, raw: unknown, seen?: { steps: ShownSteps; quiet: (s: string) => string }): ThinkPlan {
  const core = parseCore(raw);
  if (!core) throw new HttpError(502, 'The plan came back garbled. Try again.', 'ai_error');
  const names = teamNames(db, viewer);
  const taken = new Set<string>();
  const items: ThinkItem[] = core.items.slice(0, ITEMS_MAX).map((c) => ({ ...c, title: c.title.trim(), notes: c.notes.trim(), tasks: c.tasks.map((t) => t.trim()).filter(Boolean), labels: c.labels.map((l) => l.trim()).filter(Boolean) }));
  items.forEach((it, i) => {
    let ref = it.ref.trim();
    if (!ref || taken.has(ref)) { for (let n = i + 1; ; n++) if (!taken.has(`i${n}`)) { ref = `i${n}`; break; } }
    taken.add(ref);
    it.ref = ref;
  });
  const kindOf = new Map(items.map((it) => [it.ref, it.kind]));
  const ranks = new Set(items.filter((it) => it.kind === 'priority' && it.rank >= 1 && it.rank <= 3).map((it) => it.rank));
  for (const it of items) {
    const notes2: string[] = [];
    if (!isDay(it.when)) it.when = '';
    if (it.kind !== 'priority') it.rank = 0;
    if (it.kind === 'project') {
      if (!it.title) it.problem = 'This project has no name.';
    } else if (it.kind === 'task') {
      if (!it.title) it.problem = 'This task has no title.';
      else if (it.projectRef && kindOf.get(it.projectRef) === 'project') it.projectId = 0;
      else {
        it.projectRef = '';
        const p = it.projectId ? openProject(db, viewer, it.projectId) : null;
        if (p) it.projectName = p.name;
        else it.problem = it.projectId ? GONE_PROJECT : 'It isn’t clear which project this belongs to. Say which in “Anything to change?”.';
      }
    } else if (it.kind === 'idea') {
      if (!it.title) it.problem = 'This idea has no title.';
      const p = it.projectId ? openProject(db, viewer, it.projectId) : null;
      if (p) it.projectName = p.name; else it.projectId = 0;
    } else if (it.kind === 'priority' && it.taskRef && kindOf.get(it.taskRef) === 'task') {
      it.taskId = 0;
    } else {
      // steps, update, comment, or priority on an existing task
      it.taskRef = '';
      const before = it.taskId ? snapshot(db, viewer, it.taskId) : null;
      if (!before) it.problem = GONE_TASK;
      else {
        it.before = before;
        it.title = before.title;
        it.projectName = before.projectName;
        if (seen) it.tasks = recogniseSteps(before.checklist, it.tasks, seen.steps.get(before.id), seen.quiet, it.kind === 'update');
        if (it.kind === 'steps' && !newSteps(before.checklist, it.tasks).length) it.problem = it.tasks.length ? 'Those steps are already on the checklist.' : 'There are no steps to add.';
        if (it.kind === 'comment' && !it.notes) it.problem = 'There is no note to add.';
      }
    }
    if (it.kind === 'priority' && !(it.rank >= 1 && it.rank <= 3)) {
      it.rank = [1, 2, 3].find((r) => !ranks.has(r)) ?? 3;
      ranks.add(it.rank);
    }
    if (it.who && (it.kind === 'task' || it.kind === 'update')) {
      const r = resolveWho(names, it.who);
      it.assignee = r.member;
      if (r.note) notes2.push(`${r.note} ${it.kind === 'update' ? 'The person on this task stays as it is.' : 'This stays unassigned.'}`);
    }
    if (notes2.length) it.notes2 = notes2;
  }
  return { summary: core.summary.trim(), questions: core.questions, items };
}

/* ---------- Sort it out ---------- */

export interface PlanBody { text: string; today?: string; history?: { plan: unknown; feedback: string }[] }

/**
 * One plan request. Order: is it available, is the person paused, is one already running, the person's hourly count,
 * the demo's daily count; then the context is built with dreamers left out, the person's words and earlier plans have
 * dreamers' names taken out, the whole request is held to INPUT_MAX, the planner answers and the plan is checked.
 * Nothing is written to the database apart from the call's time (for the caps) and a pause when the cap is reached.
 */
export async function planFromText(db: DB, viewer: Viewer, body: PlanBody, injected?: Planner): Promise<{ plan: ThinkPlan; sent: ThinkSent }> {
  const mode = thinkMode(viewer, !!injected);
  if (mode === 'off') throw new HttpError(503, 'Think out loud isn’t connected yet.', 'ai_off');
  const uid = viewer.user.id;
  if (isPaused(db, uid)) throw new HttpError(403, PAUSED, 'ai_paused');
  const running = busyOf(db);
  if (running.has(uid)) throw new HttpError(409, 'Still sorting your last one. Give it a moment.', 'busy');
  const now = Date.now();
  const recent = hourlyCalls(db, uid, now);
  if (recent >= hourlyCap()) {
    db.prepare('INSERT INTO team_ai_pauses (user_id, paused_at, calls) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET paused_at = excluded.paused_at, calls = excluded.calls').run(uid, nowIso(), recent);
    throw new HttpError(429, PAUSED, 'ai_paused');
  }
  if (viewer.isDemo && demoCallsToday(db, now) >= demoDailyCap()) throw new HttpError(429, DEMO_FULL, 'ai_demo_full');
  db.transaction(() => {
    db.prepare('DELETE FROM team_ai_calls WHERE at < ?').run(now - 2 * 86400_000);
    db.prepare('INSERT INTO team_ai_calls (user_id, is_demo, at) VALUES (?, ?, ?)').run(uid, demo(viewer), now);
  })();
  running.add(uid);
  try {
    const server = new Date().toISOString().slice(0, 10);
    const today = isDay(body.today) && Math.abs(daysBetween(server, body.today)) <= 1 ? body.today : server;
    const guard = dreamerGuard(db, viewer);
    const ctx = buildContext(db, viewer, today, guard);
    let raw: unknown;
    if (mode === 'sample') {
      // The test planner: nothing leaves the server.
      raw = samplePlan(body.text, ctx.sample, (body.history ?? []).length > 0);
    } else {
      const text = guard.clean(body.text);
      const history = (body.history ?? []).slice(-HISTORY_MAX).map((h) => ({ plan: deepClean(h.plan, guard.clean), feedback: guard.clean(h.feedback) }));
      // The whole request stays within INPUT_MAX: the oldest earlier plans go first.
      const size = () => ctx.text.length + text.length + history.reduce((n, h) => n + JSON.stringify(h.plan).length + h.feedback.length, 0);
      while (history.length && size() > INPUT_MAX) history.shift();
      if (size() > INPUT_MAX) throw new HttpError(400, 'That is a lot at once. Try it in two parts.', 'invalid');
      raw = await (injected ?? makePlanner())({ context: ctx.text, text, history });
    }
    return { plan: checkPlan(db, viewer, raw, { steps: ctx.steps, quiet: guard.quiet }), sent: { ...ctx.sent, namesRemoved: mode === 'sample' ? 0 : guard.removed() } };
  } finally {
    running.delete(uid);
  }
}

/**
 * History entries as the browser sends them, cut to what the planner wrote (server annotations and anything else
 * dropped, at most ITEMS_MAX items) and measured after that, so a plan cannot grow on the server.
 */
export function cleanHistory(history: { plan?: unknown; feedback: string }[] | undefined): { plan: unknown; feedback: string }[] {
  return (history ?? []).slice(-HISTORY_MAX).map((h) => {
    const parsed = parseCore(h.plan);
    if (!parsed) throw new HttpError(400, 'That earlier plan could not be read. Start over.', 'invalid');
    const plan = { ...parsed, items: parsed.items.slice(0, ITEMS_MAX) };
    if (JSON.stringify(plan).length > PLAN_JSON_MAX) throw new HttpError(400, 'That plan is too long to revise. Start over with a shorter note.', 'invalid');
    return { plan, feedback: h.feedback };
  });
}

/* ---------- Set it up ---------- */

class Skip extends Error {}
const ORDER: ThinkKind[] = ['project', 'task', 'steps', 'update', 'comment', 'idea', 'priority'];

/**
 * Creates what the person left ticked, in one transaction, through the same functions the screens use (so every normal
 * rule and limit applies), acting as the viewer. The items come from the browser and are treated as untrusted. An item
 * whose target has gone is skipped with a reason and the rest still happen; an unexpected failure rolls everything back.
 */
export function applyPlan(db: DB, viewer: Viewer, items: ThinkApplyItem[]): { made: ThinkMade[]; skipped: ThinkSkipped[] } {
  const names = teamNames(db, viewer);
  const made: ThinkMade[] = [];
  const skipped: ThinkSkipped[] = [];
  const newProjects = new Map<string, number>();
  const newTasks = new Map<string, { id: number; projectId: number; title: string }>();
  const sorted = items.map((it, i) => ({ it, i })).sort((a, b) => ORDER.indexOf(a.it.kind) - ORDER.indexOf(b.it.kind) || a.i - b.i).map((x) => x.it);
  const openTask = (id: number) => { const s = id ? snapshot(db, viewer, id) : null; if (!s) throw new Skip(GONE_TASK); return s; };
  const who = (name: string) => resolveWho(names, name).member?.id;
  const day = (it: ThinkItemCore) => (isDay(it.when) ? it.when : null);

  const one = (it: ThinkApplyItem): ThinkMade => {
    const title = it.title.trim();
    switch (it.kind) {
      case 'project': {
        if (!title) throw new Skip('This project has no name.');
        const p = team.createProject(db, viewer, { name: title.slice(0, 120), description: it.notes.slice(0, 2000) });
        for (const t of it.tasks) if (t.trim()) team.createTask(db, viewer, p.id, { title: t.trim() });
        newProjects.set(it.ref, p.id);
        return { kind: it.kind, label: `Project: ${p.name}`, href: `/projects/${p.id}` };
      }
      case 'task': {
        if (!title) throw new Skip('This task has no title.');
        const pid = it.projectRef ? newProjects.get(it.projectRef) : openProject(db, viewer, it.projectId)?.id;
        if (!pid) throw new Skip(it.projectRef ? 'Its project was not set up.' : GONE_PROJECT);
        const cols = team.getProject(db, viewer, pid).columns.filter((c) => !c.isDone);
        const col = cols.find((c) => c.name.trim().toLowerCase() === it.column.trim().toLowerCase()) ?? cols[0];
        const t = team.createTask(db, viewer, pid, {
          title, description: it.notes, columnId: col?.id, assigneeId: who(it.who) ?? null, dueOn: day(it), dueKind: day(it) && it.deadline ? 'deadline' : 'target',
          priority: it.importance || 'normal', labels: it.labels, checklist: it.tasks.map((text) => ({ text, done: false })),
        });
        newTasks.set(it.ref, { id: t.id, projectId: pid, title: t.title });
        return { kind: it.kind, label: `Task: ${t.title}`, href: `/projects/${pid}?task=${t.id}` };
      }
      case 'steps': {
        const before = openTask(it.taskId);
        const add = newSteps(before.checklist, it.tasks).slice(0, Math.max(0, 50 - before.checklist.length));
        if (!add.length) throw new Skip('Those steps are already on the checklist.');
        team.reviseTask(db, viewer, before.id, { checklist: [...before.checklist, ...add.map((text) => ({ id: '', text, done: false }))] });
        return { kind: it.kind, label: `Steps added: ${before.title}`, href: `/projects/${before.projectId}?task=${before.id}` };
      }
      case 'update': {
        const before = openTask(it.taskId);
        const patch: Parameters<typeof team.reviseTask>[3] = {};
        const merged = it.tasks.some((t) => t.trim()) ? mergeChecklist(before.checklist, it.tasks, it.removeItemIds ?? []) : null;
        // The person approved a "before" picture. If the task changed since, only adding steps is still safe (steps
        // added or ticked meanwhile are kept by id); anything else would overwrite what someone else just did.
        if (it.rev !== before.rev) {
          const addsOnly = !!merged && !it.notes.trim() && !updateDate(before, it) && !who(it.who) && !it.importance
            && before.checklist.every((c) => merged.some((m) => m.id === c.id && m.text === c.text));
          if (!addsOnly) throw new Skip(CHANGED);
        }
        if (merged) patch.checklist = merged.map((s) => ({ id: s.id ?? '', text: s.text, done: s.done }));
        if (it.notes.trim()) patch.description = (before.description.trim() ? `${before.description.trim()}\n\n` : '') + it.notes.trim();
        const date = updateDate(before, it);
        if (date) { patch.dueOn = date.dueOn; patch.dueKind = date.dueKind; }
        const person = who(it.who);
        if (person) patch.assigneeId = person;
        if (it.importance) patch.priority = it.importance;
        if (!Object.keys(patch).length) throw new Skip('There was nothing to change.');
        if ((patch.description?.length ?? 0) > 8000) throw new Skip('The description would be too long.');
        team.reviseTask(db, viewer, before.id, patch);
        return { kind: it.kind, label: `Updated: ${before.title}`, href: `/projects/${before.projectId}?task=${before.id}` };
      }
      case 'comment': {
        const before = openTask(it.taskId);
        if (!it.notes.trim()) throw new Skip('There is no note to add.');
        team.addComment(db, viewer, before.id, it.notes);
        return { kind: it.kind, label: `Note on: ${before.title}`, href: `/projects/${before.projectId}?task=${before.id}` };
      }
      case 'idea': {
        if (!title) throw new Skip('This idea has no title.');
        const idea = team.createIdea(db, viewer, { title, notes: it.notes, projectId: openProject(db, viewer, it.projectId)?.id ?? null });
        return { kind: it.kind, label: `Idea: ${idea.title}`, href: '/projects/ideas' };
      }
      case 'priority': {
        const fresh = it.taskRef ? newTasks.get(it.taskRef) : undefined;
        if (it.taskRef && !fresh) throw new Skip('Its task was not set up.');
        const target = fresh ?? openTask(it.taskId);
        const mine = team.myPriorityIds(db, viewer);
        const next = assignPriority(mine, target.id, it.rank >= 1 && it.rank <= 3 ? it.rank : mine.length + 1).list;
        team.setMyPriorities(db, viewer, next);
        return { kind: it.kind, label: `Top 3: #${next.indexOf(target.id) + 1} ${target.title}`, href: '/projects/priorities' };
      }
    }
  };

  db.transaction(() => {
    for (const it of sorted) {
      try {
        made.push(db.transaction(() => one(it))());
      } catch (e) {
        // A target that has gone, or a normal rule saying no (400 / 404): leave this one out and carry on.
        if (e instanceof Skip || (e instanceof HttpError && (e.status === 400 || e.status === 404))) skipped.push({ ref: it.ref, title: it.title, reason: e.message });
        else throw e;
      }
    }
  })();
  return { made, skipped };
}
