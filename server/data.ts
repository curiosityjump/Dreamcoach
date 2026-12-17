/**
 * CSV export and import for Directors.
 *
 * Exports read the same shared-only data a Director sees on screen: every query filters
 * `is_private = 0` (and a note only with a shared parent), and everything is limited to the
 * Director's realm. Imports validate every row, can be previewed without saving (the whole run
 * happens in a transaction that is rolled back), and never write private data.
 */
import { timelineProblem } from '../shared/actionTimeline.ts';
import crypto from 'node:crypto';
import type { DB } from './db.ts';
import { ACHIEVED_AT_SQL, DREAM_ORDER, nowIso } from './db.ts';
import { HAS_VIEW, hashPassword, parseViews, type Viewer } from './auth.ts';
import { HttpError, SLOT_REACH } from './commands.ts';
import { randomId } from './ids.ts';
import { COUNTED, REAL } from './dummySql.ts';
import { ensureDreamerProfile, enrollInOpenSurveys } from './admin.ts';
import * as metrics from './metrics.ts';
import { kpiStatus } from './kpis.ts';
import { CATEGORY_META, RATING_CATEGORIES, type RatingCategory } from '../shared/care.ts';
import { parseScore, type ScoreKind } from '../shared/score.ts';
import { AREA_META, DREAM_AREAS, DREAM_HORIZONS, MAX_FOCUS_DREAMS, STATUS_META, TIMEFRAME_META, isDreamArea, isDreamHorizon, isTargetMonth, timelineLabel, type DreamArea, type DreamHorizon } from '../shared/dreams.ts';
import type { DataColumn, ExportDataset, ImportDataset, ImportResult, ImportRowResult, Role } from '../shared/types.ts';

const demo = (v: Viewer) => (v.isDemo ? 1 : 0);
type Row = Record<string, unknown>;
/**
 * `includeDummy`: dummy accounts are left out of every export unless dummy data is included (owner decisions #188, #189).
 * The route sets it from the request's switch; the SQL fragments read the same switch, so the two always agree.
 */
export interface ExportFilters { orgId?: number | null; from?: string | null; to?: string | null; includeDummy?: boolean }

/* ---------- CSV ---------- */

function cell(v: unknown): string {
  let s = v == null ? '' : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v);
  if (/^[=+\-@\t\r]/.test(s) && Number.isNaN(Number(s))) s = `'${s}`; // never let a spreadsheet run a value as a formula
  return /[",\r\n]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
}
export const toCsv = (head: string[], rows: unknown[][]) => [head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');

/* ---------- Export ---------- */

interface Dataset { key: string; label: string; description: string; columns: DataColumn[]; filters: ('org' | 'dates' | 'dummy')[]; rows: (db: DB, v: Viewer, f: ExportFilters) => Row[] }

const ORGS_OF = `(SELECT group_concat(o.name, '; ') FROM org_members m JOIN orgs o ON o.id = m.org_id WHERE m.user_id = u.id)`;
/** FROM/WHERE for rows that belong to a dreamer: realm, org and a date range on `dateCol`. */
function dreamerScope(v: Viewer, f: ExportFilters, dateCol: string | null): { sql: string; params: unknown[] } {
  const where = [COUNTED('u')];
  const params: unknown[] = [demo(v)];
  if (f.orgId != null) { where.push('EXISTS (SELECT 1 FROM org_members m WHERE m.user_id = u.id AND m.org_id = ?)'); params.push(f.orgId); }
  if (dateCol && f.from) { where.push(`${dateCol} >= ?`); params.push(f.from); }
  if (dateCol && f.to) { where.push(`${dateCol} <= ?`); params.push(f.to); }
  return { sql: where.join(' AND '), params };
}
const col = (key: string, label: string): DataColumn => ({ key, label });
const FOCUS_NUMBERS = Array.from({ length: MAX_FOCUS_DREAMS }, (_, i) => i + 1);
/** A dreamer who already has the most focus dreams (or more, from before the limit was 4). */
const FOCUS_FULL = (n: number) => (n > MAX_FOCUS_DREAMS ? `This dreamer has ${n} focus dreams; up to ${MAX_FOCUS_DREAMS} from now on.` : `This dreamer already has ${MAX_FOCUS_DREAMS} focus dreams.`);
/** A dreamer's focus dreams in canonical order: "focus dream 1" is the first. Focus dreams are always shared. */
function focusDreamIds(db: DB, dreamerId: number): number[] {
  return (db.prepare(`SELECT id FROM dreams WHERE dreamer_id = ? AND is_focus = 1 AND is_private = 0 ORDER BY ${DREAM_ORDER()}`).all(dreamerId) as { id: number }[]).map((r) => r.id);
}
/** How an intention item's status reads in a file (DECISIONS #179), and the words an import takes for each. */
const ITEM_STATUS_WORD: Record<string, string> = { active: 'active', completed: 'done', archived: 'inactive' };
const ITEM_STATUS_FROM_WORD: Record<string, 'active' | 'completed' | 'archived'> = {
  active: 'active', '+': 'active', done: 'completed', completed: 'completed', inactive: 'archived', '−': 'archived', '-': 'archived', archived: 'archived', 'set aside': 'archived',
};

const WHO = [col('dreamer', 'Dreamer'), col('email', 'Email'), col('orgs', 'Orgs')];

const DATASETS: Dataset[] = [
  {
    key: 'people', label: 'People', description: 'Everyone with an account: views, orgs and coach.', filters: ['org', 'dates', 'dummy'],
    columns: [col('name', 'Name'), col('email', 'Email'), col('views', 'Views'), col('landing_view', 'Opens on'), col('orgs', 'Orgs'), col('coach', 'Coach'), col('coach_email', 'Coach email'), col('joined', 'Account created')],
    rows: (db, v, f) => {
      const s = dreamerScope(v, f, 'u.created_at');
      return (db.prepare(`SELECT u.name, u.email, u.views, u.role, ${ORGS_OF} AS orgs, c.name AS coach, c.email AS coach_email, u.created_at AS joined
        FROM users u LEFT JOIN dreamers d ON d.user_id = u.id LEFT JOIN users c ON c.id = d.coach_user_id WHERE ${s.sql} ORDER BY u.name COLLATE NOCASE`).all(...s.params) as Row[])
        .map((r) => ({ ...r, views: parseViews(r.views as string, r.role as Role).join('; '), landing_view: r.role }));
    },
  },
  {
    key: 'dreamers', label: 'Dreamer summary', description: 'One row per dreamer with their latest shared ratings, progress and activity.', filters: ['org', 'dummy'],
    columns: [...WHO, col('coach', 'Coach'), col('status', 'Status'), col('joined', 'Joined'), col('sessions', 'Sessions completed'), col('last_session', 'Last session'), col('last_self_activity', 'Last self activity'),
      ...RATING_CATEGORIES.map((c) => col(c, CATEGORY_META[c].label)), col('care_average', 'CARE average'), col('care_change', 'CARE change since first session'),
      col('dream_average', 'Dream progress average'), col('dreams_achieved', 'Dreams achieved'), col('active_actions', 'Active intention items'), col('self_checkins_30d', 'Self check-ins (30d)')],
    rows: (db, v, f) => metrics.directorDreamers(db, v, f.orgId ?? null).map((r) => ({
      dreamer: r.dreamer.name, email: r.dreamer.email, orgs: r.dreamer.orgs.map((o) => o.name).join('; '), coach: r.dreamer.coach?.name ?? '', status: r.dreamer.status, joined: r.dreamer.joinedOn,
      sessions: r.sessionsCompleted, last_session: r.snapshot.lastSession?.occurredAt ?? '', last_self_activity: r.snapshot.lastSelfActivity?.at ?? '',
      ...Object.fromEntries(RATING_CATEGORIES.map((c) => [c, r.snapshot.latest[c]?.value ?? ''])), care_average: r.careAverage ?? '', care_change: r.careChange ?? '',
      dream_average: r.dreamAverage ?? '', dreams_achieved: r.snapshot.dreams.filter((d) => d.achievedAt).length, active_actions: r.snapshot.activeActions, self_checkins_30d: r.snapshot.selfCheckIns30d,
    })),
  },
  {
    key: 'dreams', label: 'Dreams', description: 'Every shared dream with its timeline, status and current shared progress.', filters: ['org', 'dummy'],
    columns: [...WHO, col('title', 'Title'), col('description', 'Describe the experience of living this dream'), col('timeline', 'Timeline'), col('target_month', 'Target month'), col('life_area', 'Life area'), col('status', 'Status'), col('focus', 'Focus dream'),
      col('progress', 'Progress %'), col('progress_at', 'Progress updated'), col('achieved_at', 'Living it since'), col('created_at', 'Added')],
    rows: (db, v, f) => {
      const s = dreamerScope(v, f, null);
      // Only-me dreams are never read here (x.is_private = 0), like every other private row.
      const rows = db.prepare(`SELECT u.name AS dreamer, u.email, ${ORGS_OF} AS orgs, x.title, x.description, x.horizon, x.target_month, x.life_area, x.status AS stored_status, x.is_focus, x.achieved_at, x.created_at,
        (SELECT p.value FROM dream_progress p WHERE p.dream_id = x.id AND p.is_private = 0 ORDER BY p.occurred_at DESC, p.id DESC LIMIT 1) AS progress,
        (SELECT p.occurred_at FROM dream_progress p WHERE p.dream_id = x.id AND p.is_private = 0 ORDER BY p.occurred_at DESC, p.id DESC LIMIT 1) AS progress_at
        FROM dreams x JOIN dreamers d ON d.id = x.dreamer_id JOIN users u ON u.id = d.user_id WHERE x.is_private = 0 AND ${s.sql} ORDER BY u.name COLLATE NOCASE, u.id, ${DREAM_ORDER('x')}`).all(...s.params) as
        (Row & { horizon: string | null; target_month: string | null; life_area: string | null; stored_status: 'active' | 'on_hold' | 'let_go'; is_focus: number; achieved_at: string | null })[];
      return rows.map((r) => ({
        ...r,
        timeline: timelineLabel({ horizon: isDreamHorizon(r.horizon) ? r.horizon : null, targetMonth: r.target_month, achievedAt: r.achieved_at }),
        target_month: r.target_month ?? '',
        life_area: isDreamArea(r.life_area) ? AREA_META[r.life_area].label : '',
        status: STATUS_META[r.achieved_at ? 'achieved' : r.stored_status].label,
        focus: r.is_focus ? 'yes' : 'no',
      }));
    },
  },
  {
    key: 'ratings', label: 'Ratings history', description: 'Every shared CARE, commitment, follow through and satisfaction rating, with its shared note.', filters: ['org', 'dates', 'dummy'],
    columns: [...WHO, col('category', 'Category'), col('value', 'Value'), col('occurred_at', 'When'), col('source', 'Source'), col('recorded_by', 'Recorded by'), col('note', 'Note')],
    rows: (db, v, f) => {
      const s = dreamerScope(v, f, 'x.occurred_at');
      return db.prepare(`SELECT u.name AS dreamer, u.email, ${ORGS_OF} AS orgs, x.category, x.value, x.occurred_at, x.source, rb.name AS recorded_by,
        (SELECT j.body FROM journal_entries j WHERE j.rating_id = x.id AND j.is_private = 0) AS note
        FROM ratings x JOIN dreamers d ON d.id = x.dreamer_id JOIN users u ON u.id = d.user_id JOIN users rb ON rb.id = x.recorded_by
        WHERE x.is_private = 0 AND ${s.sql} ORDER BY x.occurred_at, u.name`).all(...s.params) as Row[];
    },
  },
  {
    key: 'progress', label: 'Dream progress history', description: 'Every shared progress update, with its shared note.', filters: ['org', 'dates', 'dummy'],
    columns: [...WHO, col('dream', 'Dream'), col('value', 'Progress %'), col('occurred_at', 'When'), col('source', 'Source'), col('note', 'Note')],
    rows: (db, v, f) => {
      const s = dreamerScope(v, f, 'x.occurred_at');
      return db.prepare(`SELECT u.name AS dreamer, u.email, ${ORGS_OF} AS orgs, dr.title AS dream, x.value, x.occurred_at, x.source,
        (SELECT j.body FROM journal_entries j WHERE j.progress_id = x.id AND j.is_private = 0) AS note
        FROM dream_progress x JOIN dreams dr ON dr.id = x.dream_id JOIN dreamers d ON d.id = x.dreamer_id JOIN users u ON u.id = d.user_id
        WHERE x.is_private = 0 AND ${s.sql} ORDER BY x.occurred_at, u.name`).all(...s.params) as Row[];
    },
  },
  {
    // Intention items (DECISIONS #179; once "actions" and "intentions"): one row per shared item in every state, its
    // updates in one cell, oldest first, as "→" lines.
    key: 'intention-items', label: 'Intention items', description: 'Shared intention items under each dream and area, active (+), done or inactive (−), with their updates.', filters: ['org', 'dates', 'dummy'],
    columns: [...WHO, col('title', 'Intention item'), col('details', 'Details'), col('status', 'Status'), col('dream', 'Dream'), col('category', 'Area'), col('created_at', 'Named on'),
      col('session', 'Named in session #'), col('created_by', 'Named by'), col('completed_at', 'Done on'), col('archived_at', 'Inactive since'), col('planned_for', 'Planned for'), col('planned_time', 'Planned time'), col('updates', 'Updates')],
    rows: (db, v, f) => {
      const s = dreamerScope(v, f, 'x.created_at');
      // Shared rows only: an item under an Only-me dream is Only me itself, and is never read here.
      const rows = db.prepare(`SELECT x.id, u.name AS dreamer, u.email, ${ORGS_OF} AS orgs, x.title, x.details, x.status, dr.title AS dream, x.category, x.created_at, cb.name AS created_by, x.completed_at, x.archived_at,
          x.timeline_date AS planned_for, x.timeline_time AS planned_time,
          cs.slot AS session_number
        FROM actions x JOIN dreamers d ON d.id = x.dreamer_id JOIN users u ON u.id = d.user_id JOIN users cb ON cb.id = x.created_by
          LEFT JOIN dreams dr ON dr.id = x.dream_id LEFT JOIN coaching_sessions cs ON cs.id = x.session_id
        WHERE x.is_private = 0 AND (dr.id IS NULL OR dr.is_private = 0) AND ${s.sql} ORDER BY x.created_at, u.name, x.id`).all(...s.params) as (Row & { id: number; status: string; category: string | null; session_number: number | null })[];
      // Each update's day as its writer picked it (#186); one written before that has only its moment, read as UTC's day.
      const dayOf = (x: { occurred_on: string | null; occurred_at: string }) => x.occurred_on ?? x.occurred_at.slice(0, 10);
      const ups = db.prepare(`SELECT up.body, up.occurred_at, up.occurred_on, up.created_at, up.id, w.name AS by_name FROM action_updates up JOIN users w ON w.id = up.created_by WHERE up.action_id = ?`);
      return rows.map(({ id, session_number, ...r }) => ({
        ...r,
        status: ITEM_STATUS_WORD[r.status] ?? r.status,
        dream: r.dream ?? '',
        category: r.category ? CATEGORY_META[r.category as RatingCategory].label : '',
        session: session_number || '',
        updates: (ups.all(id) as { body: string; occurred_at: string; occurred_on: string | null; created_at: string; id: number; by_name: string }[])
          .map((x) => ({ ...x, day: dayOf(x) }))
          .sort((a, b) => a.day.localeCompare(b.day) || a.created_at.localeCompare(b.created_at) || a.id - b.id)
          .map((x) => `→ ${x.body} (${x.day}, ${x.by_name})`).join('\n'),
      }));
    },
  },
  {
    key: 'reflections', label: 'Shared reflections', description: 'Journal reflections dreamers chose to share (never private ones, and not notes on ratings).', filters: ['org', 'dates', 'dummy'],
    columns: [...WHO, col('occurred_at', 'When'), col('kind', 'Kind'), col('body', 'Reflection'), col('dream', 'Dream'), col('category', 'CARE area')],
    rows: (db, v, f) => {
      const s = dreamerScope(v, f, 'x.occurred_at');
      return db.prepare(`SELECT u.name AS dreamer, u.email, ${ORGS_OF} AS orgs, x.occurred_at, CASE x.kind WHEN 'milestone' THEN 'Milestone' ELSE 'Note' END AS kind, x.body, dr.title AS dream, x.category
        FROM journal_entries x JOIN dreamers d ON d.id = x.dreamer_id JOIN users u ON u.id = d.user_id LEFT JOIN dreams dr ON dr.id = x.dream_id
        WHERE x.is_private = 0 AND x.rating_id IS NULL AND x.progress_id IS NULL AND ${s.sql} ORDER BY x.occurred_at, u.name`).all(...s.params) as Row[];
    },
  },
  {
    key: 'sessions', label: 'Coaching sessions', description: 'One row per session with the shared values recorded in it, focus and notes.', filters: ['org', 'dates', 'dummy'],
    columns: [...WHO, col('session', 'Session #'), col('coach', 'Coach'), col('occurred_at', 'When'), col('status', 'Status'), ...RATING_CATEGORIES.map((c) => col(c, CATEGORY_META[c].label)),
      ...FOCUS_NUMBERS.map((n) => col(`dream_${n}`, `Focus dream ${n} %`)), col('focus', 'Focus'), col('notes', 'Notes')],
    rows: (db, v, f) => {
      const s = dreamerScope(v, f, 'x.occurred_at');
      const rows = db.prepare(`SELECT x.id, x.dreamer_id AS dreamer_id, u.name AS dreamer, u.email, ${ORGS_OF} AS orgs, x.slot AS session, c.name AS coach, x.occurred_at, x.status, x.focus, x.notes
        FROM coaching_sessions x JOIN dreamers d ON d.id = x.dreamer_id JOIN users u ON u.id = d.user_id JOIN users c ON c.id = x.coach_user_id WHERE ${s.sql} ORDER BY x.occurred_at, u.name`).all(...s.params) as (Row & { id: number; dreamer_id: number })[];
      const rat = db.prepare('SELECT category, value FROM ratings WHERE session_id = ? AND is_private = 0');
      // dream_1 … dream_4 are the dreamer's first four focus dreams as they stand now, in timeline order; values
      // recorded for any other dream (out of focus, or a 5th or 6th focus dream kept from before the limit was 4)
      // are in "Dream progress history".
      const prog = db.prepare('SELECT p.dream_id, p.value FROM dream_progress p WHERE p.session_id = ? AND p.is_private = 0');
      const focusOf = new Map<number, number[]>();
      const focus = (dreamerId: number) => {
        if (!focusOf.has(dreamerId)) focusOf.set(dreamerId, focusDreamIds(db, dreamerId).slice(0, MAX_FOCUS_DREAMS));
        return focusOf.get(dreamerId)!;
      };
      return rows.map((r) => ({
        ...r,
        ...Object.fromEntries((rat.all(r.id) as { category: string; value: number }[]).map((x) => [x.category, x.value])),
        ...Object.fromEntries((prog.all(r.id) as { dream_id: number; value: number }[]).filter((x) => focus(r.dreamer_id).includes(x.dream_id)).map((x) => [`dream_${focus(r.dreamer_id).indexOf(x.dream_id) + 1}`, x.value])),
      }));
    },
  },
  {
    key: 'orgs', label: 'Orgs', description: 'Orgs with member counts.', filters: ['dummy'],
    columns: [col('name', 'Org'), col('members', 'Members'), col('dreamers', 'Dreamers'), col('coaches', 'Coaches'), col('created_at', 'Created'), col('archived_at', 'Archived')],
    rows: (db, v, f) => {
      // Dummy accounts are left out of the counts unless dummy data is included (#188, #189).
      const real = REAL('u');
      return db.prepare(`SELECT o.name, o.created_at, o.archived_at,
        (SELECT COUNT(*) FROM org_members m JOIN users u ON u.id = m.user_id WHERE m.org_id = o.id AND ${real}) AS members,
        (SELECT COUNT(*) FROM org_members m JOIN users u ON u.id = m.user_id JOIN dreamers d ON d.user_id = m.user_id WHERE m.org_id = o.id AND ${real}) AS dreamers,
        (SELECT COUNT(*) FROM org_members m JOIN users u ON u.id = m.user_id WHERE m.org_id = o.id AND ${HAS_VIEW('u', 'coach')} AND ${real}) AS coaches
        FROM orgs o WHERE o.is_demo = ? ORDER BY o.name COLLATE NOCASE`).all(demo(v)) as Row[];
    },
  },
  {
    key: 'tasks', label: 'Project tasks', description: 'Tasks from the team’s projects.', filters: ['dates'],
    columns: [col('project', 'Project'), col('title', 'Task'), col('status', 'Status'), col('assignee', 'Assignee'), col('assignee_email', 'Assignee email'), col('due_on', 'Due'), col('due_kind', 'Date kind'), col('priority', 'Priority'), col('labels', 'Labels'), col('description', 'Description'), col('created_at', 'Created'), col('completed_at', 'Completed')],
    rows: (db, v, f) => {
      const where = ['p.is_demo = ?']; const params: unknown[] = [demo(v)];
      if (f.from) { where.push('t.created_at >= ?'); params.push(f.from); }
      if (f.to) { where.push('t.created_at <= ?'); params.push(f.to); }
      return (db.prepare(`SELECT p.name AS project, t.title, c.name AS status, a.name AS assignee, a.email AS assignee_email, t.due_on, t.due_kind, t.priority, t.labels, t.description, t.created_at, t.completed_at
        FROM tasks t JOIN projects p ON p.id = t.project_id JOIN project_columns c ON c.id = t.column_id LEFT JOIN users a ON a.id = t.assignee_id WHERE ${where.join(' AND ')} ORDER BY p.name, c.position, t.position`).all(...params) as Row[])
        .map((r) => ({ ...r, labels: (JSON.parse(r.labels as string) as string[]).join('; ') }));
    },
  },
  {
    // The two KPI exports are the full record: they keep people who have since left the Dream Team, whom the KPI pages no longer show.
    key: 'kpis', label: 'Dream Team KPIs', description: 'The KPIs coaches and Directors have set for their roles, with the latest value against target.', filters: ['dates', 'dummy'],
    columns: [col('person', 'Person'), col('email', 'Email'), col('role', 'Role'), col('name', 'KPI'), col('description', 'Description'), col('unit', 'Unit'), col('direction', 'Better when'), col('target', 'Target'), col('cadence', 'Cadence'),
      col('latest_value', 'Latest value'), col('latest_at', 'Latest entry'), col('status', 'Status'), col('entries', 'Entries'), col('set_by', 'Set by'), col('created_at', 'Created'), col('archived_at', 'Archived')],
    rows: (db, v, f) => {
      const where = [COUNTED('u')]; const params: unknown[] = [demo(v)];
      if (f.from) { where.push('k.created_at >= ?'); params.push(f.from); }
      if (f.to) { where.push('k.created_at <= ?'); params.push(f.to); }
      const latest = (c: string) => `(SELECT e.${c} FROM kpi_entries e WHERE e.kpi_id = k.id ORDER BY e.occurred_at DESC, e.id DESC LIMIT 1)`;
      return (db.prepare(`SELECT u.name AS person, u.email, k.role, k.name, k.description, k.unit, k.direction, k.target, k.cadence, ${latest('value')} AS latest_value, ${latest('occurred_at')} AS latest_at,
          (SELECT COUNT(*) FROM kpi_entries e WHERE e.kpi_id = k.id) AS entries, c.name AS set_by, k.created_at, k.archived_at
        FROM kpis k JOIN users u ON u.id = k.user_id LEFT JOIN users c ON c.id = k.created_by WHERE ${where.join(' AND ')} ORDER BY u.name COLLATE NOCASE, k.id`).all(...params) as Row[])
        .map((r) => ({ ...r, direction: r.direction === 'down' ? 'Lower' : 'Higher', status: { on_target: 'On target', off_target: 'Off target', no_target: 'No target', no_data: 'No entries yet' }[kpiStatus(r.direction as 'up' | 'down', r.target as number | null, r.latest_value as number | null)] }));
    },
  },
  {
    key: 'kpi_entries', label: 'Dream Team KPI entries', description: 'Every value logged against a Dream Team KPI, including those recorded in a Dream Team KPI review.', filters: ['dates', 'dummy'],
    columns: [col('person', 'Person'), col('email', 'Email'), col('role', 'Role'), col('kpi', 'KPI'), col('unit', 'Unit'), col('occurred_at', 'When'), col('value', 'Value'), col('note', 'Note'), col('source', 'Recorded'), col('logged_by', 'Logged by')],
    rows: (db, v, f) => {
      const where = [COUNTED('u')]; const params: unknown[] = [demo(v)];
      if (f.from) { where.push('e.occurred_at >= ?'); params.push(f.from); }
      if (f.to) { where.push('e.occurred_at <= ?'); params.push(f.to); }
      return (db.prepare(`SELECT u.name AS person, u.email, k.role, k.name AS kpi, k.unit, e.occurred_at, e.value, e.note, e.source, b.name AS logged_by
        FROM kpi_entries e JOIN kpis k ON k.id = e.kpi_id JOIN users u ON u.id = k.user_id LEFT JOIN users b ON b.id = e.created_by WHERE ${where.join(' AND ')} ORDER BY u.name COLLATE NOCASE, k.id, e.occurred_at, e.id`).all(...params) as Row[])
        .map((r) => ({ ...r, source: r.source === 'review' ? 'In a review' : 'By the person' }));
    },
  },
];

export function exportDatasets(db: DB, viewer: Viewer): ExportDataset[] {
  return DATASETS.map((d) => ({ key: d.key, label: d.label, description: d.description, columns: d.columns, filters: d.filters, rows: d.rows(db, viewer, {}).length }));
}

/** The dataset can include dummy accounts' rows or counts (its file is named "-with-dummy-data" when it does, #189). */
export const datasetHasDummyFilter = (key: string) => !!DATASETS.find((x) => x.key === key)?.filters.includes('dummy');

function dataset(key: string): Dataset {
  const d = DATASETS.find((x) => x.key === key);
  if (!d) throw new HttpError(404, 'Unknown dataset.', 'not_found');
  return d;
}
function checkOrgFilter(db: DB, viewer: Viewer, f: ExportFilters) {
  if (f.orgId != null && !db.prepare('SELECT 1 FROM orgs WHERE id = ? AND is_demo = ?').get(f.orgId, demo(viewer))) throw new HttpError(404, 'Org not found.', 'not_found');
}

/** Rows for the chosen columns, in the chosen order. `limit` is for on-screen previews. */
/**
 * Tells a dummy account's row from a real person's: by the email the row carries (unique to the account), else by the
 * person's name (made-up names are unique in the realm).
 */
function dummyRowTest(db: DB, viewer: Viewer): (r: Row) => boolean {
  const people = db.prepare('SELECT email, name FROM users WHERE is_demo = ? AND is_dummy = 1').all(demo(viewer)) as { email: string; name: string }[];
  const emails = new Set(people.map((p) => p.email.toLowerCase()));
  const names = new Set(people.map((p) => p.name));
  return (r) => {
    for (const k of ['email', 'assignee_email']) if (typeof r[k] === 'string' && emails.has((r[k] as string).toLowerCase())) return true;
    if (typeof r.email === 'string' && r.email) return false;
    return ['dreamer', 'person', 'name'].some((k) => typeof r[k] === 'string' && names.has(r[k] as string));
  };
}

export function exportRows(db: DB, viewer: Viewer, key: string, columns: string[] | null, f: ExportFilters, limit?: number): { head: string[]; keys: string[]; rows: unknown[][]; total: number } {
  const d = dataset(key);
  checkOrgFilter(db, viewer, f);
  const cols = columns?.length ? columns.map((k) => d.columns.find((c) => c.key === k)).filter((c): c is DataColumn => !!c) : [...d.columns];
  if (!cols.length) throw new HttpError(400, 'Choose at least one column.', 'invalid');
  const all = d.rows(db, viewer, f);
  // While dummy data is included (#189), a last column marks each dummy account's row (the Orgs counts have no rows to mark).
  if (f.includeDummy && d.filters.includes('dummy') && d.key !== 'orgs') {
    const dummy = dummyRowTest(db, viewer);
    cols.push(col('dummy_account', 'Dummy account'));
    for (const r of all) r.dummy_account = dummy(r) ? 'Yes' : '';
  }
  // Timestamps leave as plain days (YYYY-MM-DD): a spreadsheet reads them as dates, and nobody needs the milliseconds.
  const day = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(v) ? v.slice(0, 10) : v);
  const rows = (limit ? all.slice(0, limit) : all).map((r) => cols.map((c) => day(r[c.key] ?? '')));
  return { head: cols.map((c) => c.label), keys: cols.map((c) => c.key), rows, total: all.length };
}

/* ---------- Import ---------- */

interface Ctx { db: DB; viewer: Viewer; passwords: ImportResult['passwords']; dryRun: boolean }
interface Importer { key: string; label: string; description: string; columns: DataColumn[]; run: (ctx: Ctx, row: Record<string, string>) => string }
class Skip extends Error {}
const need = (row: Record<string, string>, key: string, label: string) => { const v = (row[key] ?? '').trim(); if (!v) throw new Error(`${label} is missing.`); return v; };
const opt = (row: Record<string, string>, key: string) => (row[key] ?? '').trim();

function orgByName(ctx: Ctx, name: string, create: boolean): number {
  const o = ctx.db.prepare('SELECT id FROM orgs WHERE name = ? COLLATE NOCASE AND is_demo = ?').get(name, demo(ctx.viewer)) as { id: number } | undefined;
  if (o) return o.id;
  if (!create) throw new Error(`There is no org called “${name}”.`);
  return Number(ctx.db.prepare('INSERT INTO orgs (name, is_demo, created_at) VALUES (?, ?, ?)').run(name, demo(ctx.viewer), nowIso()).lastInsertRowid);
}
function userByEmail(ctx: Ctx, email: string) {
  return ctx.db.prepare('SELECT id, name, role, views FROM users WHERE email = ? AND is_demo = ?').get(email, demo(ctx.viewer)) as { id: number; name: string; role: string; views: string } | undefined;
}
function dreamerByEmail(ctx: Ctx, email: string): { id: number; userId: number } {
  const d = ctx.db.prepare('SELECT d.id, d.user_id AS userId FROM dreamers d JOIN users u ON u.id = d.user_id WHERE u.email = ? AND u.is_demo = ?').get(email, demo(ctx.viewer)) as { id: number; userId: number } | undefined;
  if (!d) throw new Error(`No dreamer has the email ${email}.`);
  return d;
}
function staffByEmail(ctx: Ctx, email: string): number {
  const u = ctx.db.prepare(`SELECT u.id FROM users u WHERE u.email = ? AND u.is_demo = ? AND (${HAS_VIEW('u', 'coach')} OR ${HAS_VIEW('u', 'director')})`).get(email, demo(ctx.viewer)) as { id: number } | undefined;
  if (!u) throw new Error(`${email} is not a coach or director.`);
  return u.id;
}
function focusNumber(text: string): number {
  const n = Number(text);
  if (!Number.isInteger(n) || n < 1 || n > MAX_FOCUS_DREAMS) throw new Error(`Focus dream number must be 1 to ${MAX_FOCUS_DREAMS}.`);
  return n;
}
/** The id of a dreamer's Nth focus dream; a row error when they have none in that position. */
function focusDream(ctx: Ctx, dreamerId: number, n: number, tail: string): number {
  const id = focusDreamIds(ctx.db, dreamerId)[n - 1];
  if (id == null) throw new Error(`This dreamer has no focus dream ${n}${tail}`);
  return id;
}
const plain = (text: string) => text.toLowerCase().replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();
/** A timeframe by its label or key ("1–3 years", "5+ years", "someday"…); undefined when the cell is empty. */
function parseTimeframe(text: string): DreamHorizon | 'someday' | undefined {
  if (!text) return undefined;
  const t = plain(text);
  if (t === 'someday') return 'someday';
  const hit = DREAM_HORIZONS.find((h) => h === t || plain(TIMEFRAME_META[h].label) === t) ?? (['5+ years', 'lifetime', '5+ years / lifetime'].includes(t) ? 'years_5_plus' : undefined);
  if (!hit) throw new Error(`“${text}” is not a timeframe (use during the program, within a year, 1–3 years, 3–5 years, 5+ years or someday).`);
  return hit;
}
/** A life area by its label or key; undefined when the cell is empty. */
function parseArea(text: string): DreamArea | undefined {
  if (!text) return undefined;
  const t = plain(text);
  const hit = DREAM_AREAS.find((a) => a === t || plain(AREA_META[a].label) === t);
  if (!hit) throw new Error(`“${text}” is not a life area (use ${DREAM_AREAS.map((a) => AREA_META[a].label).join(', ')}).`);
  return hit;
}
function parseViewList(text: string): Role[] {
  const parts = text.toLowerCase().split(/[;,|/ ]+/).filter(Boolean);
  const bad = parts.find((p) => !['dreamer', 'coach', 'director'].includes(p));
  if (bad) throw new Error(`“${bad}” is not a view (use dreamer, coach or director).`);
  return (['dreamer', 'coach', 'director'] as Role[]).filter((v) => parts.includes(v));
}
function parseDate(text: string, label: string): string {
  const t = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(text) ? `${text}T12:00:00` : text);
  if (Number.isNaN(t)) throw new Error(`${label} “${text}” is not a date (use YYYY-MM-DD).`);
  if (t > Date.now() + 300000) throw new Error(`${label} is in the future.`);
  return new Date(t).toISOString();
}
/** A rating (0–10) or progress (0–100%) cell: one decimal at most, a decimal comma read as a point (decision #174). */
function scoreIn(text: string, kind: ScoreKind, label: string): number {
  const r = parseScore(text, kind);
  if (!r.ok) throw new Error(`${label}: ${r.error}`);
  return r.value!;
}

const IMPORTERS: Importer[] = [
  {
    key: 'orgs', label: 'Orgs', description: 'Create orgs by name. Existing names are skipped.',
    columns: [{ key: 'name', label: 'Org name', required: true }],
    run: (ctx, row) => {
      const name = need(row, 'name', 'Org name');
      if (ctx.db.prepare('SELECT 1 FROM orgs WHERE name = ? COLLATE NOCASE AND is_demo = ?').get(name, demo(ctx.viewer))) throw new Skip('Already exists.');
      orgByName(ctx, name, true);
      return `Created ${name}.`;
    },
  },
  {
    key: 'people', label: 'People', description: 'Create accounts in bulk, or add orgs and views to people who already have one. New accounts without a password get a generated one, shown once after the import.',
    columns: [
      { key: 'name', label: 'Name', required: true }, { key: 'email', label: 'Email', required: true },
      { key: 'org', label: 'Org', hint: 'Created if it does not exist yet.' }, { key: 'views', label: 'Views', hint: 'dreamer, coach, director — separate several with ; (default: dreamer)' },
      { key: 'coach_email', label: 'Coach email', hint: 'For dreamers.' }, { key: 'password', label: 'Password', hint: 'At least 8 characters. Leave empty to generate one.' },
    ],
    run: (ctx, row) => {
      const name = need(row, 'name', 'Name');
      const email = need(row, 'email', 'Email').toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error(`“${email}” is not an email address.`);
      const views = opt(row, 'views') ? parseViewList(opt(row, 'views')) : (['dreamer'] as Role[]);
      if (!views.length) throw new Error('No views given.');
      const orgId = opt(row, 'org') ? orgByName(ctx, opt(row, 'org'), true) : null;
      const coachId = opt(row, 'coach_email') ? staffByEmail(ctx, opt(row, 'coach_email').toLowerCase()) : null;
      const now = nowIso();
      const existing = userByEmail(ctx, email);
      let userId: number; let message: string;
      if (existing) {
        const merged = (['dreamer', 'coach', 'director', 'admin'] as Role[]).filter((v) => views.includes(v) || parseViews(existing.views, existing.role as Role).includes(v));
        ctx.db.prepare('UPDATE users SET views = ? WHERE id = ?').run(JSON.stringify(merged), existing.id);
        userId = existing.id; message = `Updated ${existing.name} (already had an account).`;
      } else {
        if (ctx.db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) throw new Error('That email is already in use.');
        let password = opt(row, 'password');
        if (password && password.length < 8) throw new Error('Password must be at least 8 characters.');
        const generated = !password;
        if (generated) password = crypto.randomBytes(8).toString('base64url');
        const landing: Role = views.includes('dreamer') ? 'dreamer' : views.includes('coach') ? 'coach' : 'director';
        // Preview runs skip the (deliberately slow) password hashing; nothing is kept from them anyway.
        userId = Number(ctx.db.prepare('INSERT INTO users (email, password_hash, name, role, created_at, views, is_demo) VALUES (?, ?, ?, ?, ?, ?, ?)').run(email, ctx.dryRun ? 'preview' : hashPassword(password), name, landing, now, JSON.stringify(views), demo(ctx.viewer)).lastInsertRowid);
        if (generated) ctx.passwords.push({ name, email, password });
        message = `Created ${name}${generated ? ' with a generated password' : ''}.`;
      }
      if (orgId != null) ctx.db.prepare('INSERT OR IGNORE INTO org_members (org_id, user_id, created_at) VALUES (?, ?, ?)').run(orgId, userId, now);
      if (views.includes('dreamer')) {
        const dreamerId = ensureDreamerProfile(ctx.db, userId, ctx.viewer.isDemo, coachId);
        if (coachId != null) ctx.db.prepare('UPDATE dreamers SET coach_user_id = ? WHERE id = ?').run(coachId, dreamerId);
      }
      enrollInOpenSurveys(ctx.db, userId);
      return message;
    },
  },
  {
    key: 'dreams', label: 'Dreams', description: 'Add dreams to a dreamer’s Dream Journal, or update ones they already have.',
    columns: [
      { key: 'email', label: 'Dreamer email', required: true }, { key: 'title', label: 'Title', required: true }, { key: 'description', label: 'Describe the experience of living this dream' },
      { key: 'timeframe', label: 'Timeframe', hint: 'during the program, within a year, 1–3 years, 3–5 years, 5+ years or someday' }, { key: 'target_month', label: 'Target month', hint: 'YYYY-MM, instead of a timeframe' },
      { key: 'life_area', label: 'Life area', hint: DREAM_AREAS.map((a) => AREA_META[a].label).join('; ') }, { key: 'focus', label: 'Focus dream', hint: 'yes or no' },
      { key: 'slot', label: `Focus dream number (1–${MAX_FOCUS_DREAMS})`, hint: 'Updates that focus dream (numbered shortest term first, as sessions list them). Leave empty to match by title, or to add a new dream.' },
    ],
    run: (ctx, row) => {
      const d = dreamerByEmail(ctx, need(row, 'email', 'Dreamer email').toLowerCase());
      const title = need(row, 'title', 'Title').slice(0, 200);
      const slot = opt(row, 'slot') ? focusNumber(opt(row, 'slot')) : null;
      const timeframe = parseTimeframe(opt(row, 'timeframe'));
      const month = opt(row, 'target_month');
      if (month && !isTargetMonth(month)) throw new Error(`Target month “${month}” is not a month (use YYYY-MM).`);
      if (month && timeframe !== undefined) throw new Error('Give a target month or a timeframe, not both.');
      const area = parseArea(opt(row, 'life_area'));
      const focusText = opt(row, 'focus').toLowerCase();
      if (focusText && !['yes', 'no', 'y', 'n', 'true', 'false'].includes(focusText)) throw new Error('Focus dream must be yes or no.');
      const wantFocus = focusText ? ['yes', 'y', 'true'].includes(focusText) : undefined;
      // Imports never read or change an Only-me dream: every lookup is over shared dreams.
      const focus = focusDreamIds(ctx.db, d.id);
      const shared = ctx.db.prepare(`SELECT id, title, status, is_focus FROM dreams WHERE dreamer_id = ? AND is_private = 0 ORDER BY ${DREAM_ORDER()}`).all(d.id) as { id: number; title: string; status: string; is_focus: number }[];
      const existing = slot != null ? shared.find((x) => x.id === focus[slot - 1]) : shared.find((x) => x.title.trim().toLowerCase() === title.trim().toLowerCase());
      const horizon = month ? null : timeframe === 'someday' ? null : timeframe;
      const setTimeline = month || timeframe !== undefined ? 1 : 0;
      const now = nowIso();
      if (existing) {
        const isFocus = wantFocus === undefined ? existing.is_focus : wantFocus ? 1 : 0;
        if (isFocus && !existing.is_focus) {
          if (existing.status !== 'active') throw new Error('This dream is on hold or let go, so it cannot be a focus dream.');
          if (focus.length >= MAX_FOCUS_DREAMS) throw new Error(FOCUS_FULL(focus.length));
        }
        ctx.db.prepare(
          `UPDATE dreams SET title = ?, description = CASE WHEN ? = 1 THEN ? ELSE description END, horizon = CASE WHEN ? = 1 THEN ? ELSE horizon END,
             target_month = CASE WHEN ? = 1 THEN ? ELSE target_month END, life_area = COALESCE(?, life_area), is_focus = ?, updated_at = ? WHERE id = ?`,
        ).run(slot != null ? title : existing.title, row.description !== undefined ? 1 : 0, opt(row, 'description'), setTimeline, horizon ?? null, setTimeline, month || null, area ?? null, isFocus, now, existing.id);
        return slot != null ? `Focus dream ${slot} updated.` : 'Dream updated.';
      }
      const isFocus = slot != null || wantFocus === true;
      if (isFocus && focus.length >= MAX_FOCUS_DREAMS) throw new Error(FOCUS_FULL(focus.length));
      ctx.db.prepare(
        `INSERT INTO dreams (id, dreamer_id, title, description, horizon, target_month, life_area, status, is_focus, is_private, sort_order, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, 0, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM dreams WHERE dreamer_id = ?), ?, ?, ?)`,
      ).run(randomId(), d.id, title, opt(row, 'description'), horizon ?? null, month || null, area ?? null, isFocus ? 1 : 0, d.id, ctx.viewer.user.id, now, now);
      return isFocus ? 'Focus dream added.' : 'Dream added.';
    },
  },
  {
    key: 'intention-items', label: 'Intention items', description: 'Add shared intention items for dreamers.',
    columns: [{ key: 'email', label: 'Dreamer email', required: true }, { key: 'title', label: 'Intention item', required: true }, { key: 'details', label: 'Details' }, { key: 'status', label: 'Status', hint: 'active (default), done or inactive' }, { key: 'dream_slot', label: `Focus dream number (1–${MAX_FOCUS_DREAMS})` }, { key: 'category', label: 'Area', hint: 'a CARE area, commitment, follow through or satisfaction' }, { key: 'planned_for', label: 'Planned for', hint: 'YYYY-MM-DD' }, { key: 'planned_time', label: 'Planned time', hint: 'HH:MM, with a date' }],
    run: (ctx, row) => {
      const d = dreamerByEmail(ctx, need(row, 'email', 'Dreamer email').toLowerCase());
      // "done" and "inactive" are the words on screen; the stored words (and "set aside", from before) are taken too.
      const said = (opt(row, 'status') || 'active').toLowerCase().trim();
      const status = ITEM_STATUS_FROM_WORD[said];
      if (!status) throw new Error(`Status “${said}” is not active, done or inactive.`);
      // "Follow Through" as on screen, or follow_through / follow-through.
      const category = opt(row, 'category').toLowerCase().trim().replace(/[\s-]+/g, '_');
      if (category && !(RATING_CATEGORIES as readonly string[]).includes(category)) throw new Error(`“${category}” is not a CARE area, commitment, follow through or satisfaction.`);
      const dream = opt(row, 'dream_slot') ? focusDream(ctx, d.id, focusNumber(opt(row, 'dream_slot')), '.') : null;
      // A planned day comes in as a picked date (with a time if given); "Today" and "This weekend" are only chosen in the app.
      const plannedFor = opt(row, 'planned_for');
      const plannedTime = opt(row, 'planned_time');
      if (plannedTime && !plannedFor) throw new Error('Planned time goes with a Planned for date.');
      if (plannedFor) {
        const problem = timelineProblem({ kind: 'date', date: plannedFor, time: plannedTime || null });
        if (problem) throw new Error(`Planned for / Planned time: ${problem}`);
      }
      const now = nowIso();
      ctx.db.prepare(`INSERT INTO actions (id, dreamer_id, title, details, status, dream_id, category, is_private, created_by, session_id, created_at, completed_at, archived_at, updated_at,
                                           timeline_kind, timeline_date, timeline_time, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, NULL, ?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM actions WHERE dreamer_id = ?))`)
        .run(randomId(), d.id, need(row, 'title', 'Intention item').slice(0, 300), opt(row, 'details'), status, dream ?? null, category || null, ctx.viewer.user.id, now, status === 'completed' ? now : null, status === 'archived' ? now : null, now,
          plannedFor ? 'date' : null, plannedFor || null, plannedFor ? plannedTime || null : null, d.id);
      return 'Intention item added.';
    },
  },
  {
    key: 'sessions', label: 'Coaching session history', description: 'Bring in past sessions, for example from a spreadsheet: one row per session with its ratings and dream progress.',
    columns: [
      { key: 'email', label: 'Dreamer email', required: true }, { key: 'date', label: 'Session date', required: true, hint: 'YYYY-MM-DD' },
      { key: 'session', label: 'Session #', hint: 'Default: the one after their highest (a row dated before their latest session needs its number). Leave a number out for a session that was missed.' }, { key: 'coach_email', label: 'Coach email', hint: 'Default: the dreamer’s coach, or you.' },
      ...RATING_CATEGORIES.map((c) => ({ key: c, label: `${CATEGORY_META[c].label} (0–10)`, hint: 'One decimal at most, like 7.5.' })),
      ...FOCUS_NUMBERS.map((n) => ({ key: `dream_${n}`, label: `Focus dream ${n} progress %`, hint: 'One decimal at most, like 63.5.' })), { key: 'focus', label: 'Focus' }, { key: 'notes', label: 'Notes' },
    ],
    run: (ctx, row) => {
      const d = dreamerByEmail(ctx, need(row, 'email', 'Dreamer email').toLowerCase());
      const when = parseDate(need(row, 'date', 'Session date'), 'Session date');
      const coachId = opt(row, 'coach_email') ? staffByEmail(ctx, opt(row, 'coach_email').toLowerCase())
        : ((ctx.db.prepare('SELECT coach_user_id AS c FROM dreamers WHERE id = ?').get(d.id) as { c: number | null }).c ?? ctx.viewer.user.id);
      if (ctx.db.prepare('SELECT 1 FROM coaching_sessions WHERE dreamer_id = ? AND substr(occurred_at, 1, 10) = ?').get(d.id, when.slice(0, 10))) throw new Skip('A session on that date already exists.');
      // The worksheet column (owner decision #187): as given, or the one after the dreamer's highest. A number is in
      // reach as in the app (a few past the highest), so a typo never lays out hundreds of blank columns; a row dated
      // before their latest session needs its number, or a past meeting would sit after it on the sheet.
      const slotText = opt(row, 'session');
      const slot = slotText ? Number(slotText.replace(/^#/, '')) : null;
      const top = ctx.db.prepare('SELECT MAX(slot) AS slot FROM coaching_sessions WHERE dreamer_id = ?').get(d.id) as { slot: number | null };
      const latest = ctx.db.prepare('SELECT slot, occurred_at AS at FROM coaching_sessions WHERE dreamer_id = ? ORDER BY occurred_at DESC, id DESC LIMIT 1').get(d.id) as { slot: number; at: string } | undefined;
      if (slot != null && (!Number.isInteger(slot) || slot < 1)) throw new Error('Session # must be a whole number from 1.');
      if (slot != null && slot > (top.slot ?? 0) + SLOT_REACH) throw new Error(`Session # is out of reach: their highest is ${top.slot ?? 0}, so up to ${(top.slot ?? 0) + SLOT_REACH}.`);
      if (slot != null && ctx.db.prepare('SELECT 1 FROM coaching_sessions WHERE dreamer_id = ? AND slot = ?').get(d.id, slot)) throw new Skip(`Session ${slot} already exists.`);
      if (slot == null && latest && Date.parse(when) < Date.parse(latest.at)) throw new Error(`This date is before their latest session, Session ${latest.slot} (${latest.at.slice(0, 10)}). Give its Session # to put it in the right column.`);
      // Every dream cell is checked before anything is saved for the row.
      const dreamValues = FOCUS_NUMBERS.filter((n) => opt(row, `dream_${n}`)).map((n) => ({
        dreamId: focusDream(ctx, d.id, n, ' yet. Import their dreams first.'),
        value: scoreIn(opt(row, `dream_${n}`), 'progress', `Focus dream ${n} progress`),
      }));
      const ratingValues = (RATING_CATEGORIES as readonly RatingCategory[]).filter((c) => opt(row, c)).map((c) => ({ c, value: scoreIn(opt(row, c), 'rating', CATEGORY_META[c].label) }));
      const sid = Number(ctx.db.prepare(`INSERT INTO coaching_sessions (dreamer_id, coach_user_id, status, occurred_at, completed_at, notes, focus, created_at, updated_at, slot) VALUES (?, ?, 'completed', ?, ?, ?, ?, ?, ?, ?)`).run(d.id, coachId, when, when, opt(row, 'notes'), opt(row, 'focus'), when, nowIso(), slot).lastInsertRowid);
      let n = 0;
      for (const { c, value } of ratingValues) {
        ctx.db.prepare(`INSERT INTO ratings (id, dreamer_id, category, value, occurred_at, source, session_id, check_in_id, recorded_by, is_private, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'session', ?, NULL, ?, 0, ?, ?)`).run(randomId(), d.id, c, value, when, sid, coachId, when, when);
        n++;
      }
      for (const { dreamId, value } of dreamValues) {
        ctx.db.prepare(`INSERT INTO dream_progress (id, dreamer_id, dream_id, value, occurred_at, source, session_id, check_in_id, recorded_by, is_private, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'session', ?, NULL, ?, 0, ?, ?)`).run(randomId(), d.id, dreamId, value, when, sid, coachId, when, when);
        ctx.db.prepare(`UPDATE dreams SET achieved_at = ${ACHIEVED_AT_SQL} WHERE id = ?`).run(dreamId);
        n++;
      }
      return `Session added with ${n} value${n === 1 ? '' : 's'}.`;
    },
  },
  {
    key: 'tasks', label: 'Project tasks', description: 'Add tasks to team projects. A project that does not exist yet is created.',
    columns: [{ key: 'project', label: 'Project', required: true }, { key: 'title', label: 'Task', required: true }, { key: 'status', label: 'Status', hint: 'A column name; default is the first column.' }, { key: 'assignee_email', label: 'Assignee email' }, { key: 'due_on', label: 'Due date', hint: 'YYYY-MM-DD' }, { key: 'due_kind', label: 'Date kind', hint: 'target or deadline; default is target' }, { key: 'priority', label: 'Priority', hint: 'low, normal, high or urgent' }, { key: 'labels', label: 'Labels', hint: 'Separate with ;' }, { key: 'description', label: 'Description' }],
    run: (ctx, row) => {
      const name = need(row, 'project', 'Project');
      let p = ctx.db.prepare('SELECT id FROM projects WHERE name = ? COLLATE NOCASE AND is_demo = ?').get(name, demo(ctx.viewer)) as { id: number } | undefined;
      if (!p) {
        const pid = Number(ctx.db.prepare(`INSERT INTO projects (name, is_demo, created_by, created_at) VALUES (?, ?, ?, ?)`).run(name, demo(ctx.viewer), ctx.viewer.user.id, nowIso()).lastInsertRowid);
        ['To do', 'In progress', 'Done'].forEach((c, i) => ctx.db.prepare('INSERT INTO project_columns (project_id, name, position, is_done) VALUES (?, ?, ?, ?)').run(pid, c, i, i === 2 ? 1 : 0));
        p = { id: pid };
      }
      const cols = ctx.db.prepare('SELECT id, name, is_done FROM project_columns WHERE project_id = ? ORDER BY position').all(p.id) as { id: number; name: string; is_done: number }[];
      const status = opt(row, 'status');
      const column = status ? cols.find((c) => c.name.toLowerCase() === status.toLowerCase()) : cols[0];
      if (!column) throw new Error(`“${status}” is not a column in ${name} (${cols.map((c) => c.name).join(', ')}).`);
      const priority = (opt(row, 'priority') || 'normal').toLowerCase();
      if (!['low', 'normal', 'high', 'urgent'].includes(priority)) throw new Error(`Priority “${priority}” is not low, normal, high or urgent.`);
      const due = opt(row, 'due_on');
      if (due && (!/^\d{4}-\d{2}-\d{2}$/.test(due) || Number.isNaN(Date.parse(due)))) throw new Error(`Due date “${due}” is not a date (use YYYY-MM-DD).`);
      const dueKind = (opt(row, 'due_kind') || 'target').toLowerCase();
      if (!['target', 'deadline'].includes(dueKind)) throw new Error(`Date kind “${dueKind}” is not target or deadline.`);
      const assignee = opt(row, 'assignee_email') ? staffByEmail(ctx, opt(row, 'assignee_email').toLowerCase()) : null;
      const now = nowIso();
      const pos = ((ctx.db.prepare('SELECT MAX(position) AS m FROM tasks WHERE column_id = ?').get(column.id) as { m: number | null }).m ?? 0) + 1;
      ctx.db.prepare('INSERT INTO tasks (project_id, column_id, title, description, assignee_id, due_on, due_kind, priority, labels, position, created_by, created_at, updated_at, completed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(p.id, column.id, need(row, 'title', 'Task').slice(0, 300), opt(row, 'description'), assignee, due || null, dueKind, priority, JSON.stringify(opt(row, 'labels').split(';').map((l) => l.trim()).filter(Boolean).slice(0, 10)), pos, ctx.viewer.user.id, now, now, column.is_done ? now : null);
      return 'Task added.';
    },
  },
];

export const importDatasets = (): ImportDataset[] => IMPORTERS.map(({ key, label, description, columns }) => ({ key, label, description, columns }));

class Rollback extends Error {}

export function runImport(db: DB, viewer: Viewer, key: string, rows: Record<string, string>[], dryRun: boolean): ImportResult {
  const imp = IMPORTERS.find((i) => i.key === key);
  if (!imp) throw new HttpError(404, 'Unknown import.', 'not_found');
  if (!rows.length) throw new HttpError(400, 'The file has no rows.', 'invalid');
  if (rows.length > 2000) throw new HttpError(400, 'Import at most 2,000 rows at a time.', 'invalid');
  const ctx: Ctx = { db, viewer, passwords: [], dryRun };
  const results: ImportRowResult[] = [];
  const run = db.transaction(() => {
    rows.forEach((row, i) => {
      // Each row stands alone: a failed row is undone without losing the rows before it.
      db.exec('SAVEPOINT import_row');
      try {
        results.push({ row: i + 1, status: 'ok', message: imp.run(ctx, row) });
        db.exec('RELEASE import_row');
      } catch (e) {
        db.exec('ROLLBACK TO import_row; RELEASE import_row');
        if (e instanceof Skip) results.push({ row: i + 1, status: 'skip', message: e.message });
        else results.push({ row: i + 1, status: 'error', message: e instanceof Error && !(e as { code?: string }).code ? e.message : 'This row could not be saved.' });
      }
    });
    if (dryRun) throw new Rollback();
  });
  try { run(); } catch (e) { if (!(e instanceof Rollback)) throw e; }
  return {
    dryRun, ok: results.filter((r) => r.status === 'ok').length, skipped: results.filter((r) => r.status === 'skip').length, errors: results.filter((r) => r.status === 'error').length,
    rows: results, passwords: dryRun ? [] : ctx.passwords,
  };
}
