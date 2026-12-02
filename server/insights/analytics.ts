/**
 * "Ask the data": the read-only analytics layer the AI assistant's tools are built on.
 *
 * Everything the assistant can learn about the programme comes out of this file, so the rules live here:
 *  - Realm: every query is tied to the viewer's realm (sample data or real people). No argument can change it.
 *  - Private rows never load: ratings and progress carry `is_private = 0`, dreams `is_private = 0` (Only-me dreams).
 *  - Numbers only: no notes, reflections, journal text, check-in text, comments, or free-text survey and poll answers
 *    are selected by any query here.
 *  - Dreamers are never named in what goes to the model (`forModel`): per-person rows carry a stable pseudonym
 *    ("Dreamer C"). Real names appear only in `display`, which goes to the Director's browser and never to the model.
 *  - Groups of fewer than SMALL_N people are flagged in the caveats.
 * Nothing here writes to the database.
 */
import type { DB } from '../db.ts';
import type { Viewer } from '../auth.ts';
import { HAS_VIEW } from '../auth.ts';
import { staffScope } from '../privacy.ts';
import * as q from '../queries.ts';
import * as admin from '../admin.ts';
import { HttpError } from '../commands.ts';
import { CARE_CATEGORIES, CATEGORY_META, RATING_CATEGORIES, type RatingCategory } from '../../shared/care.ts';
import type { InsightChart, InsightResult } from '../../shared/insights.ts';

export const SMALL_N = 3;
const MAX_MONTHS = 36;
const MAX_COMPARE = 12;

export interface Ctx { db: DB; viewer: Viewer; now?: Date }

/** A problem with what was asked for (unknown id, missing argument). The message is safe to show the model. */
export class AnalyticsError extends Error {}

/** What a tool hands back: `forModel` is sent to the AI service; `display` goes only to the Director's browser. */
export interface ToolOutput { forModel: unknown; display: Omit<InsightResult, 'id'> | null }

/* ---------- Small helpers ---------- */

const demo = (ctx: Ctx) => (ctx.viewer.isDemo ? 1 : 0);
const nowOf = (ctx: Ctx) => ctx.now ?? new Date();
export const round1 = (n: number) => Math.round(n * 10) / 10;
const inList = (xs: unknown[]) => (xs.length ? xs.map(() => '?').join(',') : 'NULL');
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
/** 'YYYY-MM-DD' (or a full ISO time) to the day it names. */
export function toDay(v: string | null | undefined, what = 'date'): string | null {
  if (v == null || v === '') return null;
  const day = String(v).slice(0, 10);
  if (!DAY_RE.test(day) || Number.isNaN(Date.parse(`${day}T00:00:00Z`))) throw new AnalyticsError(`"${String(v).slice(0, 30)}" is not a ${what} I can read. Use YYYY-MM-DD.`);
  return day;
}
const dayStart = (day: string) => `${day}T00:00:00.000Z`;
const dayEnd = (day: string) => `${day}T23:59:59.999Z`;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const fmtDay = (iso: string) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
const fmtMonth = (key: string) => `${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
const nextMonth = (key: string) => { const [y, m] = key.split('-').map(Number); return new Date(Date.UTC(y!, m!, 1)).toISOString().slice(0, 7); };

export interface Stats { n: number; mean: number | null; median: number | null; min: number | null; max: number | null }
export function stats(values: number[]): Stats {
  if (!values.length) return { n: 0, mean: null, median: null, min: null, max: null };
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  const median = s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
  return { n: s.length, mean: round1(s.reduce((a, b) => a + b, 0) / s.length), median: round1(median), min: round1(s[0]!), max: round1(s[s.length - 1]!) };
}
const smallNote = (n: number, what = 'people') => (n > 0 && n < SMALL_N ? [`Small group: this is based on only ${n} ${n === 1 ? what.replace(/people$/, 'person') : what}, so read it as individual stories, not a pattern.`] : []);

/* ---------- People (pseudonyms) ---------- */

export interface Person { dreamerId: number; userId: number; name: string; pseudonym: string; coachUserId: number | null }

const letters = (i: number): string => (i < 26 ? String.fromCharCode(65 + i) : letters(Math.floor(i / 26) - 1) + String.fromCharCode(65 + (i % 26)));

/** Every dreamer in the viewer's realm, each with a pseudonym that stays the same from one question to the next. */
export function directory(ctx: Ctx): Person[] {
  const rows = ctx.db
    .prepare(`SELECT d.id AS dreamerId, d.user_id AS userId, u.name, d.coach_user_id AS coachUserId FROM dreamers d JOIN users u ON u.id = d.user_id WHERE u.is_demo = ? ORDER BY d.id`)
    .all(demo(ctx)) as Omit<Person, 'pseudonym'>[];
  return rows.map((r, i) => ({ ...r, pseudonym: `Dreamer ${letters(i)}` }));
}

interface CoachRow { id: number; name: string; dreamers: number }
function coaches(ctx: Ctx): (CoachRow & { firstName: string })[] {
  const rows = ctx.db
    .prepare(
      `SELECT u.id, u.name, (SELECT COUNT(*) FROM dreamers d JOIN users du ON du.id = d.user_id WHERE d.coach_user_id = u.id AND du.is_demo = u.is_demo) AS dreamers
       FROM users u WHERE u.is_demo = ? AND (${HAS_VIEW('u', 'coach')} OR ${HAS_VIEW('u', 'director')} OR EXISTS (SELECT 1 FROM dreamers d WHERE d.coach_user_id = u.id)) ORDER BY u.name COLLATE NOCASE, u.id`,
    )
    .all(demo(ctx)) as CoachRow[];
  const first = (name: string) => name.trim().split(/\s+/)[0] ?? name;
  // Two coaches with the same first name get a last initial, so the model can tell them apart.
  return rows.map((r) => {
    const f = first(r.name);
    const clash = rows.filter((o) => first(o.name).toLowerCase() === f.toLowerCase()).length > 1;
    const last = r.name.trim().split(/\s+/).slice(1).pop();
    return { ...r, firstName: clash && last ? `${f} ${last[0]!.toUpperCase()}.` : f };
  });
}

/* ---------- Cohorts ---------- */

export interface CohortSpec { orgId?: number | null; groupId?: number | null; coachId?: number | null }

export interface GroupInfo {
  id: number; name: string; kind: string;
  /** Day of the first session (or the day the group was created when it has not met yet). */
  start: string;
  /** Day of the last session's end (today while the group has not met, or a session is live). */
  finish: string;
  sessions: { id: number; title: string; day: string; live: boolean }[];
  memberUserIds: number[];
  notes: string[];
}

function groupInfo(ctx: Ctx, groupId: number): GroupInfo {
  const g = ctx.db.prepare('SELECT id, name, kind, created_at FROM groups WHERE id = ? AND is_demo = ?').get(groupId, demo(ctx)) as { id: number; name: string; kind: string; created_at: string } | undefined;
  if (!g) throw new AnalyticsError(`There is no group with id ${groupId}. Use an id from the catalog.`);
  const sessions = ctx.db.prepare('SELECT id, title, status, started_at, ended_at FROM group_sessions WHERE group_id = ? ORDER BY started_at, id').all(groupId) as { id: number; title: string; status: string; started_at: string; ended_at: string | null }[];
  const members = ctx.db
    .prepare(`SELECT m.user_id FROM group_members m JOIN users u ON u.id = m.user_id WHERE m.group_id = ? AND m.status = 'member' AND u.is_demo = ? ORDER BY m.user_id`)
    .all(groupId, demo(ctx)) as { user_id: number }[];
  const today = nowOf(ctx).toISOString().slice(0, 10);
  const notes: string[] = [];
  let start: string; let finish: string;
  if (!sessions.length) {
    start = g.created_at.slice(0, 10); finish = today;
    notes.push(`${g.name} has no sessions recorded yet, so its start is the day the group was created (${fmtDay(start)}) and its finish is today.`);
  } else {
    const last = sessions[sessions.length - 1]!;
    start = sessions[0]!.started_at.slice(0, 10);
    const live = sessions.some((s) => s.status !== 'ended');
    finish = live ? today : (last.ended_at ?? last.started_at).slice(0, 10);
    if (live) notes.push(`${g.name} has a session in progress, so its finish is today.`);
    if (sessions.length === 1) notes.push(`${g.name} has met once, so its start and finish are the same day (${fmtDay(start)}).`);
  }
  return {
    id: g.id, name: g.name, kind: g.kind, start, finish, notes,
    sessions: sessions.map((s, i) => ({ id: s.id, title: s.title || `Session ${i + 1}`, day: s.started_at.slice(0, 10), live: s.status !== 'ended' })),
    memberUserIds: members.map((m) => m.user_id),
  };
}

export interface Cohort { people: Person[]; label: string; /** The label as sent to the model: coaches by first name only. */ modelLabel: string; filters: string[]; group: GroupInfo | null; notes: string[] }

/** The dreamers a question is about. Ids are looked up inside the viewer's realm only; an id from elsewhere does not exist. */
export function resolveCohort(ctx: Ctx, spec: CohortSpec = {}): Cohort {
  let people = directory(ctx);
  const filters: string[] = [ctx.viewer.isDemo ? 'Sample data only' : 'Real people only (sample data left out)'];
  const labels: string[] = [];
  const modelLabels: string[] = [];
  const notes: string[] = [];
  let group: GroupInfo | null = null;
  if (spec.orgId != null) {
    const org = ctx.db.prepare('SELECT id, name FROM orgs WHERE id = ? AND is_demo = ?').get(spec.orgId, demo(ctx)) as { id: number; name: string } | undefined;
    if (!org) throw new AnalyticsError(`There is no org with id ${spec.orgId}. Use an id from the catalog.`);
    const members = new Set((ctx.db.prepare('SELECT user_id FROM org_members WHERE org_id = ?').all(org.id) as { user_id: number }[]).map((m) => m.user_id));
    people = people.filter((p) => members.has(p.userId));
    filters.push(`Org: ${org.name}`); labels.push(org.name); modelLabels.push(org.name);
  }
  if (spec.coachId != null) {
    const coach = coaches(ctx).find((c) => c.id === spec.coachId);
    if (!coach) throw new AnalyticsError(`There is no coach with id ${spec.coachId}. Use an id from the catalog.`);
    people = people.filter((p) => p.coachUserId === coach.id);
    filters.push(`Coach: ${coach.name} (current caseload)`); labels.push(`${coach.name}’s dreamers`); modelLabels.push(`${coach.firstName}’s dreamers`);
  }
  if (spec.groupId != null) {
    group = groupInfo(ctx, spec.groupId);
    const members = new Set(group.memberUserIds);
    people = people.filter((p) => members.has(p.userId));
    const noProfile = group.memberUserIds.length - directory(ctx).filter((p) => members.has(p.userId)).length;
    filters.push(`Group: ${group.name} (current members; people who only applied are left out)`); labels.push(group.name); modelLabels.push(group.name);
    if (noProfile > 0) notes.push(`${plural(noProfile, 'member')} of ${group.name} ${noProfile === 1 ? 'has' : 'have'} no dreamer profile and ${noProfile === 1 ? 'is' : 'are'} left out.`);
  }
  if (!labels.length) filters.push('Everyone in the programme');
  return { people, label: labels.length ? labels.join(' · ') : 'All dreamers', modelLabel: modelLabels.length ? modelLabels.join(' · ') : 'All dreamers', filters, group, notes };
}

/* ---------- Measures ---------- */

export const MEASURES = {
  care_average: { label: 'CARE average', unit: '', min: 0, max: 10, about: 'Mean of the four CARE areas (Contribution, Alignment, Relationships, Energy), each rated 0 to 10, on occasions when all four were rated together.' },
  contribution: { label: 'Contribution', unit: '', min: 0, max: 10, about: `CARE area, rated 0 to 10. ${CATEGORY_META.contribution.prompt}` },
  alignment: { label: 'Alignment', unit: '', min: 0, max: 10, about: `CARE area, rated 0 to 10. ${CATEGORY_META.alignment.prompt}` },
  relationships: { label: 'Relationships', unit: '', min: 0, max: 10, about: `CARE area, rated 0 to 10. ${CATEGORY_META.relationships.prompt}` },
  energy: { label: 'Energy', unit: '', min: 0, max: 10, about: `CARE area, rated 0 to 10. ${CATEGORY_META.energy.prompt}` },
  commitment: { label: 'Commitment', unit: '', min: 0, max: 10, about: 'Programme rating, 0 to 10: how committed the dreamer feels to their dreams.' },
  satisfaction: { label: 'Satisfaction', unit: '', min: 0, max: 10, about: 'Programme rating, 0 to 10: how satisfied the dreamer feels with their progress.' },
  dream_progress: { label: 'Dream progress', unit: '%', min: 0, max: 100, about: 'Mean progress (0 to 100%) across a dreamer’s shared focus dreams, using each dream’s latest value at the time.' },
  group_session_rating: { label: 'Group session rating', unit: '', min: 0, max: 10, about: 'How valuable an attendee rated a Dream Circle or Accelerator session, 0 to 10.' },
} as const;
export type MeasureKey = keyof typeof MEASURES;
export const MEASURE_KEYS = Object.keys(MEASURES) as MeasureKey[];
export type Source = 'any' | 'session' | 'self';
const SOURCE_LABEL: Record<Source, string> = { any: 'coaching sessions and self check-ins', session: 'coaching sessions only', self: 'self check-ins only' };

export interface Obs { at: string; value: number; sessionId?: number }
type ObsMap = Map<number, Obs[]>;

/**
 * Every shared value of a measure for these people, oldest first, keyed by dreamer id.
 * The only place ratings, progress and session ratings are read: note the privacy conditions in each query.
 */
export function observations(ctx: Ctx, measure: MeasureKey, people: Person[], source: Source = 'any', group: GroupInfo | null = null): ObsMap {
  const out: ObsMap = new Map(people.map((p) => [p.dreamerId, []]));
  if (!people.length) return out;
  const ids = people.map((p) => p.dreamerId);
  const src = source === 'any' ? '' : ` AND r.source = '${source === 'session' ? 'session' : 'self'}'`;
  if ((RATING_CATEGORIES as readonly string[]).includes(measure)) {
    const rows = ctx.db
      .prepare(`SELECT r.dreamer_id AS d, r.value, r.occurred_at AS at FROM ratings r WHERE r.is_private = 0 AND r.category = ? AND r.dreamer_id IN (${inList(ids)})${src} ORDER BY r.occurred_at, r.created_at, r.id`)
      .all(measure, ...ids) as { d: number; value: number; at: string }[];
    for (const r of rows) out.get(r.d)!.push({ at: r.at, value: r.value });
  } else if (measure === 'care_average') {
    const rows = ctx.db
      .prepare(
        `SELECT r.dreamer_id AS d, r.category, r.value, r.occurred_at AS at, r.session_id AS s, r.check_in_id AS c FROM ratings r
         WHERE r.is_private = 0 AND r.category IN (${inList([...CARE_CATEGORIES])}) AND r.dreamer_id IN (${inList(ids)})${src} ORDER BY r.occurred_at, r.created_at, r.id`,
      )
      .all(...CARE_CATEGORIES, ...ids) as { d: number; category: RatingCategory; value: number; at: string; s: number | null; c: number | null }[];
    // One occasion = one session or one check-in. It counts when all four areas were rated (and shared) in it.
    const occasions = new Map<string, { d: number; at: string; vals: Map<string, number> }>();
    for (const r of rows) {
      const key = `${r.d}|${r.s != null ? `s${r.s}` : r.c != null ? `c${r.c}` : `t${r.at}`}`;
      const o = occasions.get(key) ?? { d: r.d, at: r.at, vals: new Map() };
      o.vals.set(r.category, r.value);
      if (r.at > o.at) o.at = r.at;
      occasions.set(key, o);
    }
    for (const o of occasions.values()) if (o.vals.size === CARE_CATEGORIES.length) out.get(o.d)!.push({ at: o.at, value: [...o.vals.values()].reduce((a, b) => a + b, 0) / CARE_CATEGORIES.length });
    for (const list of out.values()) list.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  } else if (measure === 'dream_progress') {
    const rows = ctx.db
      .prepare(
        `SELECT r.dreamer_id AS d, r.dream_id AS dream, r.value, r.occurred_at AS at FROM dream_progress r JOIN dreams dr ON dr.id = r.dream_id
         WHERE r.is_private = 0 AND dr.is_private = 0 AND dr.is_focus = 1 AND r.dreamer_id IN (${inList(ids)})${src} ORDER BY r.occurred_at, r.created_at, r.id`,
      )
      .all(...ids) as { d: number; dream: number; value: number; at: string }[];
    // Replay: after each entry, the dreamer's value is the mean of each focus dream's latest progress so far.
    const latest = new Map<number, Map<number, number>>();
    for (const r of rows) {
      const mine = latest.get(r.d) ?? new Map<number, number>();
      mine.set(r.dream, r.value);
      latest.set(r.d, mine);
      const vals = [...mine.values()];
      out.get(r.d)!.push({ at: r.at, value: vals.reduce((a, b) => a + b, 0) / vals.length });
    }
  } else {
    const byUser = new Map(people.map((p) => [p.userId, p.dreamerId]));
    const users = people.map((p) => p.userId);
    const rows = ctx.db
      .prepare(
        `SELECT a.user_id AS u, a.rating AS value, COALESCE(a.rated_at, s.ended_at, s.started_at) AS at, s.id AS sid FROM group_session_attendees a
         JOIN group_sessions s ON s.id = a.session_id JOIN groups g ON g.id = s.group_id
         WHERE g.is_demo = ? AND a.status = 'approved' AND a.rating IS NOT NULL AND a.user_id IN (${inList(users)})${group ? ' AND g.id = ?' : ''} ORDER BY at, s.id`,
      )
      .all(demo(ctx), ...users, ...(group ? [group.id] : [])) as { u: number; value: number; at: string; sid: number }[];
    for (const r of rows) out.get(byUser.get(r.u)!)!.push({ at: r.at, value: r.value, sessionId: r.sid });
  }
  return out;
}

const latestAt = (list: Obs[], upTo: string, after?: string): Obs | null => {
  let hit: Obs | null = null;
  for (const o of list) { if (o.at > upTo) break; if (after == null || o.at > after) hit = o; }
  return hit;
};

function measureOf(key: string): MeasureKey {
  if (!(MEASURE_KEYS as string[]).includes(key)) throw new AnalyticsError(`"${String(key).slice(0, 40)}" is not a stored measure. The stored measures are: ${MEASURE_KEYS.join(', ')}.`);
  return key as MeasureKey;
}
const withUnit = (v: number | null, m: MeasureKey) => (v == null ? null : `${v}${MEASURES[m].unit}`);
const scaleText = (m: MeasureKey) => `${MEASURES[m].min} to ${MEASURES[m].max}${MEASURES[m].unit}`;
const dataLine = (m: MeasureKey, source: Source) => `${MEASURES[m].label} (${scaleText(m)}): ${MEASURES[m].about}${m === 'group_session_rating' ? '' : ` Taken from ${SOURCE_LABEL[source]}.`} Entries a dreamer marked private, and anything on an Only-me dream, are not read.`;

/* ---------- Catalog ---------- */

export interface Catalog {
  data: 'sample data' | 'real people';
  today: string;
  dreamers: number;
  measures: { key: MeasureKey; label: string; scale: string; about: string }[];
  orgs: { id: number; name: string; dreamers: number }[];
  groups: { id: number; name: string; kind: string; dreamerMembers: number; sessions: { title: string; day: string }[]; start: string; finish: string }[];
  coaches: { id: number; firstName: string; dreamers: number }[];
  surveys: { id: number; title: string; status: string; anonymous: boolean; sentOn: string | null; responses: number; questions: { id: number; type: string; prompt: string; options?: string[] }[] }[];
  kpis: { id: number; name: string; unit: string; owner: string; cadence: string; target: number | null }[];
  activityKinds: string[];
  notStored: string;
}

export const ACTIVITY_KINDS = ['coaching_sessions', 'self_check_ins', 'actions_completed', 'group_sessions_attended'] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

/** What exists in the viewer's realm: names of orgs, groups, surveys, questions and KPIs; coaches by first name. No dreamer names. */
export function catalog(ctx: Ctx): Catalog {
  const people = directory(ctx);
  const dreamerUsers = new Set(people.map((p) => p.userId));
  const orgs = (ctx.db.prepare('SELECT id, name FROM orgs WHERE is_demo = ? AND archived_at IS NULL ORDER BY name COLLATE NOCASE').all(demo(ctx)) as { id: number; name: string }[]).map((o) => ({
    ...o,
    dreamers: (ctx.db.prepare('SELECT user_id FROM org_members WHERE org_id = ?').all(o.id) as { user_id: number }[]).filter((m) => dreamerUsers.has(m.user_id)).length,
  }));
  const groups = (ctx.db.prepare('SELECT id FROM groups WHERE is_demo = ? AND archived_at IS NULL ORDER BY name COLLATE NOCASE').all(demo(ctx)) as { id: number }[]).map(({ id }) => {
    const g = groupInfo(ctx, id);
    return { id, name: g.name, kind: g.kind, dreamerMembers: g.memberUserIds.filter((u) => dreamerUsers.has(u)).length, sessions: g.sessions.map((s) => ({ title: s.title, day: s.day })), start: g.start, finish: g.finish };
  });
  const surveys = admin.listSurveys(ctx.db, ctx.viewer).filter((s) => s.status !== 'draft').slice(0, 30).map((s) => {
    const detail = admin.getSurvey(ctx.db, ctx.viewer, s.id);
    return {
      id: s.id, title: s.title, status: s.status, anonymous: s.anonymous, sentOn: s.sentAt ? s.sentAt.slice(0, 10) : null, responses: s.responses,
      questions: detail.questions.filter((x) => x.type !== 'section').slice(0, 40).map((x) => ({ id: x.id, type: x.type, prompt: x.prompt, ...(x.options.length ? { options: x.options } : {}) })),
    };
  });
  const staff = coaches(ctx);
  const kpis = (ctx.db
    .prepare(`SELECT k.id, k.name, k.unit, k.cadence, k.target, k.user_id FROM kpis k JOIN users u ON u.id = k.user_id WHERE u.is_demo = ? AND k.archived_at IS NULL ORDER BY k.user_id, k.id`)
    .all(demo(ctx)) as { id: number; name: string; unit: string; cadence: string; target: number | null; user_id: number }[])
    .map((k) => ({ id: k.id, name: k.name, unit: k.unit, owner: staff.find((c) => c.id === k.user_id)?.firstName ?? 'a team member', cadence: k.cadence, target: k.target }));
  return {
    data: ctx.viewer.isDemo ? 'sample data' : 'real people',
    today: nowOf(ctx).toISOString().slice(0, 10),
    dreamers: people.length,
    measures: MEASURE_KEYS.map((key) => ({ key, label: MEASURES[key].label, scale: scaleText(key), about: MEASURES[key].about })),
    orgs, groups,
    coaches: staff.filter((c) => c.dreamers > 0).map((c) => ({ id: c.id, firstName: c.firstName, dreamers: c.dreamers })),
    surveys, kpis,
    activityKinds: [...ACTIVITY_KINDS],
    notStored: 'Only the measures listed here are stored as scores. Anything else (for example "hope", "confidence", "wellbeing") is not a stored score: look for a survey question that asks about it, and otherwise say it is not measured and name the closest measures.',
  };
}

/** Catalog entries that mention a word (for "is there anything about hope?"). */
export function searchCatalog(cat: Catalog, term: string) {
  const t = term.trim().toLowerCase();
  if (!t) return null;
  const has = (s: string) => s.toLowerCase().includes(t);
  return {
    term: t,
    measures: cat.measures.filter((m) => has(m.label) || has(m.about)).map((m) => m.key),
    surveyQuestions: cat.surveys.flatMap((s) => s.questions.filter((x) => has(x.prompt)).map((x) => ({ surveyId: s.id, survey: s.title, questionId: x.id, prompt: x.prompt }))),
    surveys: cat.surveys.filter((s) => has(s.title)).map((s) => ({ id: s.id, title: s.title })),
    groups: cat.groups.filter((g) => has(g.name)).map((g) => ({ id: g.id, name: g.name })),
    orgs: cat.orgs.filter((o) => has(o.name)).map((o) => ({ id: o.id, name: o.name })),
    kpis: cat.kpis.filter((k) => has(k.name)).map((k) => ({ id: k.id, name: k.name })),
  };
}

/* ---------- A measure for a cohort ---------- */

export interface SummaryArgs { measure: string; cohort?: CohortSpec; asOf?: string | null; from?: string | null; source?: Source }

export function summarizeMeasure(ctx: Ctx, args: SummaryArgs): ToolOutput {
  const m = measureOf(args.measure);
  const source = args.source ?? 'any';
  const cohort = resolveCohort(ctx, args.cohort);
  const asOf = toDay(args.asOf, 'date') ?? nowOf(ctx).toISOString().slice(0, 10);
  const from = toDay(args.from, 'date');
  const obs = observations(ctx, m, cohort.people, source, cohort.group);
  const picked = cohort.people.map((p) => ({ p, o: latestAt(obs.get(p.dreamerId)!, dayEnd(asOf), from ? dayStart(from).slice(0, -1) : undefined) })).filter((x): x is { p: Person; o: Obs } => !!x.o);
  const s = stats(picked.map((x) => x.o.value));
  const missing = cohort.people.length - s.n;
  const dates = picked.map((x) => x.o.at).sort();
  const caveats = [
    ...cohort.notes,
    ...(!cohort.people.length ? ['Nobody matches these filters.'] : []),
    ...(missing > 0 && cohort.people.length ? [`${plural(missing, 'person', 'people')} of ${cohort.people.length} ${missing === 1 ? 'has' : 'have'} no shared ${MEASURES[m].label.toLowerCase()} value${from ? ' in this period' : ''} and ${missing === 1 ? 'is' : 'are'} left out.`] : []),
    ...smallNote(s.n),
  ];
  const title = `${MEASURES[m].label}: ${cohort.label}`;
  return {
    forModel: { measure: m, scale: scaleText(m), cohort: cohort.modelLabel, peopleInCohort: cohort.people.length, peopleWithAValue: s.n, mean: s.mean, median: s.median, min: s.min, max: s.max, asOf, from, valuesDatedBetween: dates.length ? [dates[0]!.slice(0, 10), dates[dates.length - 1]!.slice(0, 10)] : null, caveats },
    display: {
      title,
      table: { columns: ['People', 'Average', 'Median', 'Lowest', 'Highest'], rows: [[`${s.n} of ${cohort.people.length}`, withUnit(s.mean, m), withUnit(s.median, m), withUnit(s.min, m), withUnit(s.max, m)]] },
      chart: null,
      method: {
        data: dataLine(m, source),
        filters: cohort.filters,
        people: `${plural(s.n, 'person', 'people')} with a value, of ${cohort.people.length} in this group.`,
        dates: `Each person’s most recent value ${from ? `between ${fmtDay(from)} and ${fmtDay(asOf)}` : `on or before ${fmtDay(asOf)}`}${dates.length ? `; the values used are dated ${fmtDay(dates[0]!)} to ${fmtDay(dates[dates.length - 1]!)}` : ''}.`,
        notes: ['Each person counts once, with their latest value. The average is rounded to one decimal place.'],
      },
      caveats,
    },
  };
}

/* ---------- Change for the same people ---------- */

export type Period = { kind: 'first_to_last'; from?: string | null; to?: string | null } | { kind: 'between_dates'; from: string; to: string } | { kind: 'group_start_to_finish' };
export interface ChangeArgs { measure: string; cohort?: CohortSpec; period: Period; source?: Source; includePeople?: boolean }

interface Pair { p: Person; start: Obs; end: Obs }
interface Paired { pairs: Pair[]; excluded: { reason: string; count: number }[]; lateBaseline: number; how: string; from: string | null; to: string | null }

function pairUp(people: Person[], obs: ObsMap, period: Exclude<Period, { kind: 'group_start_to_finish' }>, what: string): Paired {
  const pairs: Pair[] = [];
  const reasons = new Map<string, number>();
  const drop = (r: string) => reasons.set(r, (reasons.get(r) ?? 0) + 1);
  let lateBaseline = 0;
  if (period.kind === 'first_to_last') {
    const from = toDay(period.from, 'start date'); const to = toDay(period.to, 'end date');
    for (const p of people) {
      const list = obs.get(p.dreamerId)!.filter((o) => (!from || o.at >= dayStart(from)) && (!to || o.at <= dayEnd(to)));
      if (!list.length) drop(`no shared ${what} value${from || to ? ' in this period' : ''}`);
      else if (list.length < 2) drop(`only one ${what} value, so nothing to compare it with`);
      else pairs.push({ p, start: list[0]!, end: list[list.length - 1]! });
    }
    return { pairs, excluded: [...reasons].map(([reason, count]) => ({ reason, count })), lateBaseline, from, to, how: `Each person’s first value compared with their latest value${from || to ? ` (${from ? `from ${fmtDay(from)}` : ''}${from && to ? ' ' : ''}${to ? `to ${fmtDay(to)}` : ''})` : ''}.` };
  }
  const from = toDay(period.from, 'start date'); const to = toDay(period.to, 'end date');
  if (!from || !to) throw new AnalyticsError('A change between two dates needs both a start date and an end date (YYYY-MM-DD).');
  if (to < from) throw new AnalyticsError('The end date is before the start date.');
  for (const p of people) {
    const list = obs.get(p.dreamerId)!;
    let start = latestAt(list, dayEnd(from));
    let late = false;
    if (!start) { start = list.find((o) => o.at > dayEnd(from) && o.at <= dayEnd(to)) ?? null; late = !!start; }
    if (!start) { drop(`no shared ${what} value on or before ${fmtDay(to)}`); continue; }
    const end = latestAt(list, dayEnd(to), start.at);
    if (!end) { drop(`no later ${what} value by ${fmtDay(to)} to compare the starting value with`); continue; }
    if (late) lateBaseline++;
    pairs.push({ p, start, end });
  }
  return {
    pairs, excluded: [...reasons].map(([reason, count]) => ({ reason, count })), lateBaseline, from, to,
    how: `Start value: each person’s most recent value on or before ${fmtDay(from)} (their first value after it when they had none yet). End value: their most recent later value on or before ${fmtDay(to)}.`,
  };
}

function changeNumbers(pairs: Pair[]) {
  const diffs = pairs.map((x) => x.end.value - x.start.value);
  const d = stats(diffs);
  return {
    n: pairs.length,
    meanStart: stats(pairs.map((x) => x.start.value)).mean,
    meanEnd: stats(pairs.map((x) => x.end.value)).mean,
    meanChange: d.mean, medianChange: d.median, smallestChange: d.min, largestChange: d.max,
    wentUp: diffs.filter((v) => v > 0.049).length, stayedTheSame: diffs.filter((v) => Math.abs(v) <= 0.049).length, wentDown: diffs.filter((v) => v < -0.049).length,
  };
}
const signed = (v: number | null, unit = '') => (v == null ? null : `${v > 0 ? '+' : ''}${v}${unit === '%' ? ' points' : ''}`);

export function measureChange(ctx: Ctx, args: ChangeArgs): ToolOutput {
  const m = measureOf(args.measure);
  const source = args.source ?? 'any';
  const cohort = resolveCohort(ctx, args.cohort);
  let period = args.period;
  const notes: string[] = [];
  if (period.kind === 'group_start_to_finish') {
    if (!cohort.group) throw new AnalyticsError('"From start to finish of a group" needs a group: pass cohort.group_id from the catalog.');
    notes.push(`${cohort.group.name}: start ${fmtDay(cohort.group.start)} (${cohort.group.sessions.length ? 'its first session' : 'the day it was created'}), finish ${fmtDay(cohort.group.finish)} (${cohort.group.sessions.length ? 'its latest session' : 'today'}).`, ...cohort.group.notes);
    period = { kind: 'between_dates', from: cohort.group.start, to: cohort.group.finish };
  }
  const what = MEASURES[m].label.toLowerCase();
  const obs = observations(ctx, m, cohort.people, source, cohort.group);
  const paired = pairUp(cohort.people, obs, period, what);
  const nums = changeNumbers(paired.pairs);
  const unit = MEASURES[m].unit;
  const startDates = paired.pairs.map((x) => x.start.at).sort();
  const endDates = paired.pairs.map((x) => x.end.at).sort();
  const caveats = [
    ...cohort.notes,
    ...(args.period.kind === 'group_start_to_finish' ? cohort.group!.notes : []),
    ...(!cohort.people.length ? ['Nobody matches these filters.'] : []),
    ...paired.excluded.map((e) => `${plural(e.count, 'person', 'people')} left out: ${e.reason}.`),
    ...(paired.lateBaseline ? [`For ${plural(paired.lateBaseline, 'person', 'people')} the starting value was recorded after the start date, because they had none before it.`] : []),
    ...(cohort.people.length && !nums.n ? ['Nobody has both a start and an end value, so no change can be worked out.'] : []),
    ...smallNote(nums.n),
  ];
  const everyone = paired.pairs.map((x) => ({ p: x.p, start: round1(x.start.value), end: round1(x.end.value), change: round1(x.end.value - x.start.value), startOn: x.start.at.slice(0, 10), endOn: x.end.at.slice(0, 10) }));
  const title = `Change in ${what}: ${cohort.label}`;
  const summaryRow = [`${nums.n} of ${cohort.people.length}`, withUnit(nums.meanStart, m), withUnit(nums.meanEnd, m), signed(nums.meanChange, unit), `${nums.wentUp} up · ${nums.stayedTheSame} same · ${nums.wentDown} down`];
  return {
    forModel: {
      measure: m, scale: scaleText(m), cohort: cohort.modelLabel, peopleInCohort: cohort.people.length, peopleWithBothValues: nums.n,
      meanAtStart: nums.meanStart, meanAtEnd: nums.meanEnd, meanChange: nums.meanChange, medianChange: nums.medianChange, smallestChange: nums.smallestChange, largestChange: nums.largestChange,
      wentUp: nums.wentUp, stayedTheSame: nums.stayedTheSame, wentDown: nums.wentDown,
      period: { from: paired.from, to: paired.to, how: paired.how }, leftOut: paired.excluded, caveats,
      ...(args.includePeople ? { people: everyone.map((e) => ({ who: e.p.pseudonym, start: e.start, end: e.end, change: e.change })) } : {}),
    },
    display: {
      title,
      table: args.includePeople
        ? { columns: ['Dreamer', 'Start', 'End', 'Change'], rows: [...everyone.sort((a, b) => b.change - a.change).map((e) => [e.p.name, withUnit(e.start, m), withUnit(e.end, m), signed(e.change, unit)]), [`Average of ${nums.n}`, withUnit(nums.meanStart, m), withUnit(nums.meanEnd, m), signed(nums.meanChange, unit)]] }
        : { columns: ['People with both values', 'Average at start', 'Average at end', 'Average change', 'Direction'], rows: [summaryRow] },
      chart: nums.n ? { kind: 'bars', title: `${MEASURES[m].label}, same ${plural(nums.n, 'person', 'people')}`, unit, max: MEASURES[m].max, points: [{ label: 'Start', value: nums.meanStart, n: nums.n }, { label: 'End', value: nums.meanEnd, n: nums.n }] } : null,
      method: {
        data: dataLine(m, source),
        filters: cohort.filters,
        people: `${plural(nums.n, 'person', 'people')} with both a start and an end value, of ${cohort.people.length} in this group. Only they are counted, so the two averages describe the same people.`,
        dates: `${paired.how}${startDates.length ? ` Start values are dated ${fmtDay(startDates[0]!)} to ${fmtDay(startDates[startDates.length - 1]!)}; end values ${fmtDay(endDates[0]!)} to ${fmtDay(endDates[endDates.length - 1]!)}.` : ''}`,
        notes: [...notes.filter((n) => !cohort.group?.notes.includes(n)), 'The average change is the mean of each person’s own change (end minus start), rounded to one decimal place.'],
      },
      caveats,
    },
  };
}

/* ---------- Over time ---------- */

export interface SeriesArgs { measure: string; cohort?: CohortSpec; by: 'month' | 'group_session'; from?: string | null; to?: string | null; source?: Source }

export function measureOverTime(ctx: Ctx, args: SeriesArgs): ToolOutput {
  const m = measureOf(args.measure);
  const source = args.source ?? 'any';
  const cohort = resolveCohort(ctx, args.cohort);
  const obs = observations(ctx, m, cohort.people, source, cohort.group);
  const unit = MEASURES[m].unit;
  const notes: string[] = [];
  let points: { label: string; at: string; n: number; mean: number | null }[] = [];
  let how: string; let dates: string;
  if (args.by === 'group_session') {
    if (!cohort.group) throw new AnalyticsError('A series by group session needs a group: pass cohort.group_id from the catalog.');
    if (m === 'group_session_rating') {
      points = cohort.group.sessions.map((s) => {
        const vals = [...obs.values()].flatMap((list) => list.filter((o) => o.sessionId === s.id).map((o) => o.value));
        return { label: `${s.title} (${fmtDay(s.day)})`, at: dayEnd(s.day), n: vals.length, mean: stats(vals).mean };
      });
      how = 'For each session of the group: the mean of the ratings its attendees gave it.';
    } else {
      points = cohort.group.sessions.map((s) => {
        const vals = cohort.people.map((p) => latestAt(obs.get(p.dreamerId)!, dayEnd(s.day))).filter((o): o is Obs => !!o).map((o) => o.value);
        return { label: `${s.title} (${fmtDay(s.day)})`, at: dayEnd(s.day), n: vals.length, mean: stats(vals).mean };
      });
      how = 'For each session of the group: each member’s most recent value on or before that day, then the mean across members.';
    }
    dates = cohort.group.sessions.length ? `${plural(cohort.group.sessions.length, 'session')} from ${fmtDay(cohort.group.start)} to ${fmtDay(cohort.group.finish)}.` : 'The group has no sessions yet.';
  } else {
    const all = [...obs.values()].flat().map((o) => o.at).sort();
    const today = nowOf(ctx).toISOString().slice(0, 10);
    const to = toDay(args.to, 'end date') ?? today;
    let from = toDay(args.from, 'start date') ?? (all[0] ?? today).slice(0, 10);
    if (from > to) throw new AnalyticsError('The end date is before the start date.');
    let keys: string[] = [];
    for (let k = from.slice(0, 7); k <= to.slice(0, 7); k = nextMonth(k)) keys.push(k);
    if (keys.length > MAX_MONTHS) { keys = keys.slice(-MAX_MONTHS); from = `${keys[0]}-01`; notes.push(`Only the latest ${MAX_MONTHS} months are shown.`); }
    points = keys.map((k) => {
      // One value per person per month (their last of that month), so someone who checks in often does not outweigh the rest.
      const vals = cohort.people.map((p) => { const mine = obs.get(p.dreamerId)!.filter((o) => o.at.slice(0, 7) === k && o.at >= dayStart(from) && o.at <= dayEnd(to)); return mine[mine.length - 1]; }).filter((o): o is Obs => !!o).map((o) => o.value);
      return { label: fmtMonth(k), at: `${k}-15T12:00:00.000Z`, n: vals.length, mean: stats(vals).mean };
    });
    how = 'For each month: each person’s last value recorded in that month, then the mean across those people. Months are in UTC.';
    dates = `${fmtDay(from)} to ${fmtDay(to)}, by month.`;
  }
  const withData = points.filter((p) => p.n > 0);
  const caveats = [
    ...cohort.notes,
    ...(!cohort.people.length ? ['Nobody matches these filters.'] : []),
    ...(cohort.people.length && !withData.length ? ['There are no shared values in this period.'] : []),
    ...(withData.some((p) => p.n < SMALL_N) ? [`Some points are based on fewer than ${SMALL_N} people (see the People column), so a jump there may be one person.`] : []),
    ...(new Set(withData.map((p) => p.n)).size > 1 ? ['The number of people behind each point changes, so the line mixes “people changed” with “different people answered”. Ask for the change for the same people to separate the two.'] : []),
  ];
  return {
    forModel: { measure: m, scale: scaleText(m), cohort: cohort.modelLabel, peopleInCohort: cohort.people.length, by: args.by, how, points: points.map((p) => ({ label: p.label, people: p.n, mean: p.mean })), caveats },
    display: {
      title: `${MEASURES[m].label} over time: ${cohort.label}`,
      table: { columns: [args.by === 'month' ? 'Month' : 'Session', 'People', 'Average'], rows: points.map((p) => [p.label, p.n, withUnit(p.mean, m)]) },
      chart: withData.length >= 2 ? { kind: 'line', title: `${MEASURES[m].label}, average`, unit, max: MEASURES[m].max, points: points.map((p) => ({ label: p.label, value: p.mean, at: p.at, n: p.n })) } : null,
      method: { data: dataLine(m, source), filters: cohort.filters, people: `${cohort.people.length} in this group; the People column says how many are behind each point.`, dates, notes: [how, ...notes] },
      caveats,
    },
  };
}

/* ---------- Comparing cohorts ---------- */

export interface CompareArgs { measure: string; by: 'org' | 'group' | 'coach'; mode?: 'latest' | 'change_first_to_last'; source?: Source }

export function compareCohorts(ctx: Ctx, args: CompareArgs): ToolOutput {
  const m = measureOf(args.measure);
  const source = args.source ?? 'any';
  const mode = args.mode ?? 'latest';
  const cat = catalog(ctx);
  const specs: { name: string; modelName: string; spec: CohortSpec }[] =
    args.by === 'org' ? cat.orgs.map((o) => ({ name: o.name, modelName: o.name, spec: { orgId: o.id } }))
    : args.by === 'group' ? cat.groups.map((g) => ({ name: g.name, modelName: g.name, spec: { groupId: g.id } }))
    : coaches(ctx).filter((c) => c.dreamers > 0).map((c) => ({ name: c.name, modelName: c.firstName, spec: { coachId: c.id } }));
  const notes: string[] = [];
  if (specs.length > MAX_COMPARE) notes.push(`Only the first ${MAX_COMPARE} of ${specs.length} are compared.`);
  const unit = MEASURES[m].unit;
  const today = nowOf(ctx).toISOString();
  const rows = specs.slice(0, MAX_COMPARE).map((s) => {
    const cohort = resolveCohort(ctx, s.spec);
    const obs = observations(ctx, m, cohort.people, source, cohort.group);
    if (mode === 'latest') {
      const st = stats(cohort.people.map((p) => latestAt(obs.get(p.dreamerId)!, today)).filter((o): o is Obs => !!o).map((o) => o.value));
      return { ...s, people: cohort.people.length, n: st.n, value: st.mean, cells: [withUnit(st.mean, m), withUnit(st.median, m), withUnit(st.min, m), withUnit(st.max, m)] as (string | null)[], model: { peopleWithAValue: st.n, mean: st.mean, median: st.median, min: st.min, max: st.max } };
    }
    const nums = changeNumbers(pairUp(cohort.people, obs, { kind: 'first_to_last' }, MEASURES[m].label.toLowerCase()).pairs);
    return { ...s, people: cohort.people.length, n: nums.n, value: nums.meanChange, cells: [withUnit(nums.meanStart, m), withUnit(nums.meanEnd, m), signed(nums.meanChange, unit)] as (string | null)[], model: { peopleWithBothValues: nums.n, meanAtStart: nums.meanStart, meanAtEnd: nums.meanEnd, meanChange: nums.meanChange } };
  });
  // Built twice: the Director's copy names coaches in full, the model's copy by first name.
  const caveatsFor = (nameOf: (r: (typeof rows)[number]) => string) => {
    const small = rows.filter((r) => r.n > 0 && r.n < SMALL_N).map(nameOf);
    return [
      ...(!rows.length ? [`There are no ${args.by === 'coach' ? 'coaches with dreamers' : `${args.by}s`} to compare.`] : []),
      ...(small.length ? [`Small groups (fewer than ${SMALL_N} people with a value): ${small.join(', ')}. A difference there may be one person.`] : []),
      ...(rows.some((r) => r.n < r.people) ? ['Some people have no shared value and are left out; the People column shows how many are counted.'] : []),
      ...(args.by !== 'coach' ? [`A person who belongs to more than one ${args.by} is counted in each.`] : ['Dreamers are counted under their current coach, whoever coached them earlier.']),
      'These groups differ in size and in who is in them, so a difference between them is context for a conversation, not a ranking.',
    ];
  };
  const caveats = caveatsFor((r) => r.name);
  const what = args.by === 'org' ? 'Org' : args.by === 'group' ? 'Group' : 'Coach';
  return {
    forModel: { measure: m, scale: scaleText(m), by: args.by, mode, rows: rows.map((r) => ({ name: r.modelName, peopleInCohort: r.people, ...r.model })), caveats: caveatsFor((r) => r.modelName) },
    display: {
      title: `${mode === 'latest' ? MEASURES[m].label : `Change in ${MEASURES[m].label.toLowerCase()}`} by ${what.toLowerCase()}`,
      table: { columns: mode === 'latest' ? [what, 'People', 'Average', 'Median', 'Lowest', 'Highest'] : [what, 'People with both values', 'Average at start', 'Average at end', 'Average change'], rows: rows.map((r) => [r.name, `${r.n} of ${r.people}`, ...r.cells]) },
      chart: rows.filter((r) => r.value != null).length >= 2 ? { kind: 'bars', title: mode === 'latest' ? `${MEASURES[m].label}, average` : `Average change in ${MEASURES[m].label.toLowerCase()}`, unit: mode === 'latest' ? unit : '', max: mode === 'latest' ? MEASURES[m].max : null, points: rows.map((r) => ({ label: r.name, value: r.value, n: r.n })) } : null,
      method: {
        data: dataLine(m, source),
        filters: [ctx.viewer.isDemo ? 'Sample data only' : 'Real people only (sample data left out)', `Every ${args.by === 'coach' ? 'coach with dreamers' : `${args.by} that is not archived`}`],
        people: 'Counted per row: people with a value, of people in that row’s group.',
        dates: mode === 'latest' ? `Each person’s most recent value as of ${fmtDay(today)}.` : 'Each person’s first value compared with their latest value, for people with at least two.',
        notes,
      },
      caveats,
    },
  };
}

/* ---------- Surveys (the app's own results and comparison logic) ---------- */

const viaAdmin = <T,>(fn: () => T, what: string): T => {
  try { return fn(); } catch (e) {
    if (e instanceof HttpError) throw new AnalyticsError(e.status === 404 ? `There is no ${what} with that id. Use an id from the catalog.` : e.message);
    throw e;
  }
};
const TEXT_TYPES = ['short_text', 'long_text', 'date'];
const orgFilter = (ctx: Ctx, orgId: number | null | undefined) => {
  if (orgId == null) return { orgId: null, label: null as string | null };
  const org = ctx.db.prepare('SELECT id, name FROM orgs WHERE id = ? AND is_demo = ?').get(orgId, demo(ctx)) as { id: number; name: string } | undefined;
  if (!org) throw new AnalyticsError(`There is no org with id ${orgId}. Use an id from the catalog.`);
  return { orgId: org.id, label: org.name };
};

export function surveyResults(ctx: Ctx, args: { surveyId: number; orgId?: number | null }): ToolOutput {
  const org = orgFilter(ctx, args.orgId);
  const r = viaAdmin(() => admin.surveyResults(ctx.db, ctx.viewer, args.surveyId, { orgId: org.orgId }), 'survey');
  if (r.survey.status === 'draft') throw new AnalyticsError('That survey has not been sent yet, so it has no results.');
  // Numbers only: counts and averages. Written answers (and what people typed under "Other") never leave this function.
  const questions = r.questions.map((x) => {
    const text = TEXT_TYPES.includes(x.question.type);
    return {
      questionId: x.question.id, prompt: x.question.prompt, type: x.question.type, answered: x.answered,
      ...(text ? { note: 'Written answers are not available to the assistant; only how many people answered.' } : { average: x.average, min: x.min, max: x.max, counts: x.counts.map((c) => ({ option: c.option, count: c.count })) }),
    };
  });
  const caveats = [
    ...(r.suppressed ? ['This survey is anonymous and fewer than five people in this filter answered, so the answers are withheld.'] : []),
    ...(r.responses < r.recipients ? [`${r.responses} of ${r.recipients} people answered; the rest are not counted.`] : []),
    ...smallNote(r.responses, 'responses'),
    ...(questions.some((x) => 'note' in x) ? ['Written answers are not sent to the assistant. Read them on the survey’s Results page.'] : []),
  ];
  const breakdown = (x: (typeof r.questions)[number]) => (x.counts.length ? x.counts.filter((c) => c.count > 0).map((c) => `${c.option} ${c.count}`).join(' · ') || '—' : TEXT_TYPES.includes(x.question.type) ? 'Written answers (not shown here)' : '—');
  return {
    forModel: { survey: { id: r.survey.id, title: r.survey.title, status: r.survey.status, anonymous: r.survey.anonymous, sentOn: r.survey.sentAt?.slice(0, 10) ?? null }, org: org.label, recipients: r.recipients, responses: r.responses, questions, caveats },
    display: {
      title: `Survey results: ${r.survey.title}${org.label ? ` (${org.label})` : ''}`,
      table: { columns: ['Question', 'Answered', 'Average', 'Lowest', 'Highest', 'Breakdown'], rows: r.questions.map((x) => [x.question.prompt, x.answered, x.average, x.min, x.max, breakdown(x)]) },
      chart: null,
      method: {
        data: `Answers to “${r.survey.title}”${r.survey.anonymous ? ' (an anonymous survey)' : ''}: counts and averages only, worked out the same way as the survey’s Results page.`,
        filters: [ctx.viewer.isDemo ? 'Sample data only' : 'Real people only (sample data left out)', org.label ? `Org: ${org.label}` : 'Everyone the survey was sent to'],
        people: `${r.responses} of ${r.recipients} people it was sent to have answered.`,
        dates: r.survey.sentAt ? `Sent ${fmtDay(r.survey.sentAt)}${r.timeline.length ? `; answers received ${fmtDay(r.timeline[0]!.day)} to ${fmtDay(r.timeline[r.timeline.length - 1]!.day)}` : ''}.` : 'Not sent yet.',
        notes: ['Only submitted surveys count; drafts in progress do not.'],
      },
      caveats,
    },
  };
}

export function compareSurveys(ctx: Ctx, args: { surveyIds: number[]; matched?: boolean; orgId?: number | null }): ToolOutput {
  const org = orgFilter(ctx, args.orgId);
  const wantMatched = args.matched !== false;
  const c = viaAdmin(() => admin.compareSurveys(ctx.db, ctx.viewer, args.surveyIds, { orgId: org.orgId, matched: wantMatched }), 'survey');
  const title = (id: number) => c.surveys.find((s) => s.id === id)!.title;
  const cell = (x: (typeof c.questions)[number], i: number): string | null => {
    const p = x.points[i];
    if (!p) return null;
    if (p.average != null) return `${p.average} (${p.answered})`;
    const top = p.counts.filter((k) => k.count > 0).map((k) => `${k.option} ${k.percent}%`).join(' · ');
    return top ? `${top} (${p.answered})` : `— (${p.answered})`;
  };
  const caveats = [
    ...(wantMatched && !c.canMatch ? ['At least one of these surveys is anonymous, so the same people cannot be followed from one to the next. Everyone who answered each survey is counted instead.'] : []),
    ...(c.matched ? smallNote(c.matchedPeople) : []),
    ...(c.matched && !c.matchedPeople ? ['Nobody answered all of these surveys, so there is no matched group.'] : []),
    ...(!c.matched ? ['Each survey counts everyone who answered it, so a change can come from different people answering, not from people changing.'] : []),
    ...(!c.questions.length ? ['These surveys share no question asked the same way, so nothing can be compared.'] : []),
    ...(c.questions.some((x) => x.points.some((p) => p && p.answered < SMALL_N)) && !c.matched ? [`Some questions were answered by fewer than ${SMALL_N} people.`] : []),
  ];
  const numeric = c.questions.find((x) => x.points.filter((p) => p?.average != null).length >= 2);
  return {
    forModel: {
      surveys: c.surveys.map((s) => ({ id: s.id, title: s.title, sentOn: s.sentAt?.slice(0, 10) ?? null, responses: s.responses, recipients: s.recipients })),
      org: org.label, matched: c.matched, matchedPeople: c.matched ? c.matchedPeople : null,
      questions: c.questions.map((x) => ({ prompt: x.question.prompt, type: x.question.type, perSurvey: x.points.map((p, i) => (p ? { survey: c.surveys[i]!.title, answered: p.answered, average: p.average, ...(p.average == null ? { counts: p.counts } : {}) } : null)), changeInAverage: x.change })),
      notAskedInAll: c.notShared.filter((n) => n.prompts.length).map((n) => ({ survey: title(n.surveyId), questions: n.prompts.length })),
      caveats,
    },
    display: {
      title: `Survey comparison: ${c.surveys.map((s) => s.title).join(' → ')}`,
      table: { columns: ['Question', ...c.surveys.map((s) => s.title), 'Change in average'], rows: c.questions.map((x) => [x.question.prompt, ...c.surveys.map((_, i) => cell(x, i)), signed(x.change)]) },
      chart: numeric ? { kind: 'bars', title: numeric.question.prompt, unit: '', max: numeric.question.type === 'number' ? null : numeric.question.max, points: numeric.points.map((p, i) => ({ label: c.surveys[i]!.title, value: p?.average ?? null, n: p?.answered })) } : null,
      method: {
        data: 'Questions asked the same way (same wording, type and scale or choices) in each survey, compared with the same logic as the Surveys → Compare page. Counts and averages only; written answers are not read.',
        filters: [ctx.viewer.isDemo ? 'Sample data only' : 'Real people only (sample data left out)', org.label ? `Org: ${org.label}` : 'Everyone the surveys were sent to'],
        people: c.matched ? `${plural(c.matchedPeople, 'person', 'people')} who answered every one of these surveys. Only they are counted, so the change is for the same people.` : `Everyone who answered each survey: ${c.surveys.map((s) => `${s.responses} for “${s.title}”`).join(', ')}.`,
        dates: `Surveys in the order they were sent: ${c.surveys.map((s) => `${s.title}${s.sentAt ? ` (${fmtDay(s.sentAt)})` : ''}`).join(', ')}.`,
        notes: ['In each cell the number in brackets is how many people answered that question.', 'Change in average = the last survey’s average minus the first survey’s.'],
      },
      caveats,
    },
  };
}

/* ---------- Dream Team KPIs ---------- */

export function kpiValues(ctx: Ctx, args: { kpiId: number; from?: string | null; to?: string | null }): ToolOutput {
  const k = ctx.db
    .prepare(`SELECT k.id, k.name, k.unit, k.direction, k.target, k.cadence, k.user_id, u.name AS owner FROM kpis k JOIN users u ON u.id = k.user_id WHERE k.id = ? AND u.is_demo = ? AND k.archived_at IS NULL`)
    .get(args.kpiId, demo(ctx)) as { id: number; name: string; unit: string; direction: string; target: number | null; cadence: string; user_id: number; owner: string } | undefined;
  if (!k) throw new AnalyticsError(`There is no KPI with id ${args.kpiId}. Use an id from the catalog.`);
  const from = toDay(args.from, 'start date'); const to = toDay(args.to, 'end date');
  // Values and dates only: the note beside a KPI value is free text and is not selected.
  const all = ctx.db.prepare('SELECT value, occurred_at AS at FROM kpi_entries WHERE kpi_id = ? ORDER BY occurred_at, id').all(k.id) as { value: number; at: string }[];
  const inRange = all.filter((e) => (!from || e.at >= dayStart(from)) && (!to || e.at <= dayEnd(to)));
  const entries = inRange.slice(-60);
  const s = stats(entries.map((e) => e.value));
  const ownerFirst = coaches(ctx).find((c) => c.id === k.user_id)?.firstName ?? 'a team member';
  const first = entries[0]; const last = entries[entries.length - 1];
  const unit = k.unit ? ` ${k.unit}` : '';
  const caveats = [...(!entries.length ? ['No values have been logged for this KPI in this period.'] : []), ...(inRange.length > entries.length ? ['Only the latest 60 values are shown.'] : []), 'A KPI is one person’s own measure, logged by them (or in a KPI review).'];
  return {
    forModel: { kpi: { id: k.id, name: k.name, unit: k.unit, owner: ownerFirst, cadence: k.cadence, target: k.target, betterWhen: k.direction === 'down' ? 'lower' : 'higher' }, values: entries.map((e) => ({ on: e.at.slice(0, 10), value: e.value })), count: s.n, mean: s.mean, median: s.median, min: s.min, max: s.max, first: first?.value ?? null, latest: last?.value ?? null, caveats },
    display: {
      title: `KPI: ${k.name} (${k.owner})`,
      table: { columns: ['Date', `Value${k.unit ? ` (${k.unit})` : ''}`], rows: entries.map((e) => [fmtDay(e.at), e.value]) },
      chart: entries.length >= 2 ? { kind: 'bars', title: `${k.name}${k.target != null ? ` · target ${k.target}${unit}` : ''}`, unit: '', max: null, points: entries.slice(-12).map((e) => ({ label: fmtDay(e.at), value: e.value })) } : null,
      method: {
        data: `Values logged for the KPI “${k.name}”${k.target != null ? `, target ${k.target}${unit}` : ''} (${k.cadence}; ${k.direction === 'down' ? 'lower' : 'higher'} is better). The notes beside values are not read.`,
        filters: [ctx.viewer.isDemo ? 'Sample data only' : 'Real people only (sample data left out)', `Owner: ${k.owner}`],
        people: 'One Dream Team member’s own measure.',
        dates: entries.length ? `${plural(entries.length, 'value')} from ${fmtDay(first!.at)} to ${fmtDay(last!.at)}.` : 'No values in this period.',
        notes: s.n ? [`Average ${s.mean}${unit}, lowest ${s.min}${unit}, highest ${s.max}${unit}.`] : [],
      },
      caveats,
    },
  };
}

/* ---------- Activity counts ---------- */

const ACTIVITY_LABEL: Record<ActivityKind, string> = { coaching_sessions: 'Completed one-on-one sessions', self_check_ins: 'Self check-ins', actions_completed: 'Actions completed', group_sessions_attended: 'Group sessions attended' };
const ACTIVITY_DATA: Record<ActivityKind, string> = {
  coaching_sessions: 'One-on-one coaching sessions marked completed, by the day they took place.',
  self_check_ins: 'Self check-ins with at least one shared entry. A check-in whose every entry is private is not counted.',
  actions_completed: 'Shared action items marked completed, by the day they were completed. Private actions are not read.',
  group_sessions_attended: 'Dream Circle and Accelerator sessions a person was let in to, by the day the session started.',
};

export function countActivity(ctx: Ctx, args: { kind: string; cohort?: CohortSpec; from?: string | null; to?: string | null }): ToolOutput {
  if (!(ACTIVITY_KINDS as readonly string[]).includes(args.kind)) throw new AnalyticsError(`"${String(args.kind).slice(0, 40)}" is not something I can count. I can count: ${ACTIVITY_KINDS.join(', ')}.`);
  const kind = args.kind as ActivityKind;
  const cohort = resolveCohort(ctx, args.cohort);
  const from = toDay(args.from, 'start date'); const to = toDay(args.to, 'end date');
  if (from && to && to < from) throw new AnalyticsError('The end date is before the start date.');
  const ids = cohort.people.map((p) => p.dreamerId);
  const lo = from ? dayStart(from) : '0000'; const hi = to ? dayEnd(to) : '9999';
  let events: { d: number; at: string }[] = [];
  if (kind === 'coaching_sessions') {
    events = ctx.db.prepare(`SELECT dreamer_id AS d, occurred_at AS at FROM coaching_sessions WHERE status = 'completed' AND dreamer_id IN (${inList(ids)}) AND occurred_at >= ? AND occurred_at <= ?`).all(...ids, lo, hi) as typeof events;
  } else if (kind === 'actions_completed') {
    events = ctx.db.prepare(`SELECT dreamer_id AS d, completed_at AS at FROM actions WHERE is_private = 0 AND status = 'completed' AND completed_at IS NOT NULL AND dreamer_id IN (${inList(ids)}) AND completed_at >= ? AND completed_at <= ?`).all(...ids, lo, hi) as typeof events;
  } else if (kind === 'self_check_ins') {
    // The app's own reader decides which check-ins exist for staff (at least one shared entry); only dates are kept.
    events = ids.flatMap((id) => q.listCheckIns(ctx.db, staffScope(ctx.viewer, id), { from: from ? lo : undefined, to: to ? hi : undefined }).map((c) => ({ d: id, at: c.occurredAt })));
  } else {
    const byUser = new Map(cohort.people.map((p) => [p.userId, p.dreamerId]));
    const users = cohort.people.map((p) => p.userId);
    events = (ctx.db
      .prepare(
        `SELECT a.user_id AS u, s.started_at AS at FROM group_session_attendees a JOIN group_sessions s ON s.id = a.session_id JOIN groups g ON g.id = s.group_id
         WHERE g.is_demo = ? AND a.status = 'approved' AND a.user_id IN (${inList(users)})${cohort.group ? ' AND g.id = ?' : ''} AND s.started_at >= ? AND s.started_at <= ?`,
      )
      .all(demo(ctx), ...users, ...(cohort.group ? [cohort.group.id] : []), lo, hi) as { u: number; at: string }[]).map((e) => ({ d: byUser.get(e.u)!, at: e.at }));
  }
  events.sort((a, b) => (a.at < b.at ? -1 : 1));
  const months = new Map<string, number>();
  for (const e of events) months.set(e.at.slice(0, 7), (months.get(e.at.slice(0, 7)) ?? 0) + 1);
  let keys: string[] = [];
  if (events.length) for (let k = events[0]!.at.slice(0, 7); k <= events[events.length - 1]!.at.slice(0, 7) && keys.length < 120; k = nextMonth(k)) keys.push(k);
  keys = keys.slice(-MAX_MONTHS);
  const people = new Set(events.map((e) => e.d)).size;
  const byMonth = keys.map((k) => ({ month: fmtMonth(k), count: months.get(k) ?? 0, at: `${k}-15T12:00:00.000Z` }));
  const caveats = [...cohort.notes, ...(!cohort.people.length ? ['Nobody matches these filters.'] : []), ...smallNote(cohort.people.length)];
  return {
    forModel: { counting: kind, cohort: cohort.modelLabel, peopleInCohort: cohort.people.length, total: events.length, peopleWithAtLeastOne: people, from, to, byMonth: byMonth.map((b) => ({ month: b.month, count: b.count })), caveats },
    display: {
      title: `${ACTIVITY_LABEL[kind]}: ${cohort.label}`,
      table: { columns: ['Month', 'Count'], rows: [...byMonth.map((b) => [b.month, b.count] as (string | number)[]), ['Total', events.length]] },
      chart: byMonth.length >= 2 ? { kind: 'bars', title: `${ACTIVITY_LABEL[kind]} per month`, unit: '', max: null, points: byMonth.map((b) => ({ label: b.month, value: b.count })) } : null,
      method: {
        data: ACTIVITY_DATA[kind],
        filters: cohort.filters,
        people: `${plural(people, 'person', 'people')} with at least one, of ${cohort.people.length} in this group.`,
        dates: from || to ? `${from ? `From ${fmtDay(from)}` : 'From the beginning'} ${to ? `to ${fmtDay(to)}` : 'to today'}. Months are in UTC.` : 'All dates. Months are in UTC.',
        notes: [],
      },
      caveats,
    },
  };
}

/* ---------- Example questions ---------- */

/** A few questions that can be answered with what exists in this realm, using its real group, org and survey names. */
export function exampleQuestions(ctx: Ctx): string[] {
  const cat = catalog(ctx);
  const out: string[] = [];
  // The group with the most to show: members, and the longest run of sessions (an Accelerator first).
  const group = cat.groups.filter((g) => g.dreamerMembers > 0).sort((x, y) => Number(y.kind === 'accelerator' && y.sessions.length > 1) - Number(x.kind === 'accelerator' && x.sessions.length > 1) || y.sessions.length - x.sessions.length)[0];
  if (group) out.push(`On average, how did satisfaction change for ${group.name} from start to finish?`);
  if (cat.orgs.filter((o) => o.dreamers > 0).length >= 2) out.push('How does average commitment compare across our orgs?');
  const open = cat.surveys.filter((s) => !s.anonymous && s.responses > 0);
  const sig = (x: { type: string; prompt: string }) => `${x.type}#${x.prompt.toLowerCase()}`;
  const pair = open.flatMap((a) => open.filter((b) => b.id !== a.id && (a.sentOn ?? '') < (b.sentOn ?? '') && a.questions.some((x) => b.questions.some((y) => sig(x) === sig(y)))).map((b) => [a, b] as const))[0];
  // A group's own before-and-after surveys, when it has them: the owner's "hope ... from start to finish" question.
  const hope = open.filter((x) => x.questions.some((k) => /\bhope/i.test(k.prompt))).sort((x, y) => ((x.sentOn ?? '') < (y.sentOn ?? '') ? -1 : 1));
  if (group && hope.length >= 2) out.push(`On average, how did hope change for ${group.name} from start to finish?`);
  if (pair) out.push(`Between “${pair[0].title}” and “${pair[1].title}”, how did answers change for the people who answered both?`);
  if (cat.dreamers) out.push('How has the CARE average changed month by month?');
  const coach = [...cat.coaches].sort((a, b) => b.dreamers - a.dreamers)[0];
  if (coach) out.push(`What is the average dream progress for ${coach.firstName}’s dreamers?`);
  if (cat.dreamers) out.push('How many one-on-one sessions were completed each month?');
  return out.slice(0, 6);
}
