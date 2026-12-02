/**
 * Dream Accelerator / Dream Circle groups and their live sessions.
 *
 * Dreamers apply; the facilitator (or a Director) accepts. When the group meets, the facilitator starts a
 * session, members ask to join, and the facilitator admits those actually in the room. A session follows a
 * flow: a check-in first (the dreamer's ordinary self check-in, with its ordinary privacy), then content
 * steps, then a wrap-up where each person rates the session's value 0–10.
 *
 * Privacy: the facilitator only ever learns that someone SAID they checked in. The check-in itself is a normal
 * entry in the dreamer's own record, visible to staff only if the dreamer shares it there.
 */
import type { DB } from './db.ts';
import { nowIso } from './db.ts';
import { HAS_VIEW, initials, type Viewer } from './auth.ts';
import { HttpError } from './commands.ts';
import type { FlowStep, GroupDetail, GroupKind, GroupMemberStatus, GroupPerson, GroupSessionSummary, GroupSessionView, GroupSummary, SessionAttendee } from '../shared/types.ts';

export type GroupDetailView = GroupDetail;
export type GroupSessionRoom = GroupSessionView & { ratingOpen: boolean };

/** People who attended can add or change their rating until this long after the session ends. */
export const RATING_WINDOW_DAYS = 3;
const ratingOpen = (s: { status: string; ended_at: string | null }) => !(s.status === 'ended' && s.ended_at && Date.parse(s.ended_at) < Date.now() - RATING_WINDOW_DAYS * 86400000);

const demo = (v: Viewer) => (v.isDemo ? 1 : 0);
const isStaff = (v: Viewer) => v.user.role !== 'dreamer';

export function defaultFlow(kind: GroupKind): FlowStep[] {
  const content: [string, string][] = kind === 'accelerator'
    ? [['Progress update', 'Each person gives a short update on the dream they are working on.'], ['Work session', 'Quiet, focused time on your hardest next step.'], ['Commitments', 'Say out loud what you will finish before next time.']]
    : [['Wins since last time', 'Go around the circle: one thing that moved, however small.'], ['Conversation', 'Today’s topic or spotlight.'], ['One step', 'Each person names one action for the days ahead.']];
  return [
    { id: 'checkin', type: 'checkin', title: 'Check in', body: 'Take a couple of quiet minutes to rate where you are today.' },
    ...content.map(([title, body], i) => ({ id: `c${i + 1}`, type: 'content' as const, title, body })),
    { id: 'wrapup', type: 'wrapup', title: 'Wrap up', body: 'How valuable was today’s session for you?' },
  ];
}

/** Whatever is sent, a flow always opens with the check-in and closes with the wrap-up. */
function cleanFlow(input: FlowStep[] | undefined, fallback: FlowStep[]): FlowStep[] {
  if (!input) return fallback;
  const text = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);
  const find = (type: FlowStep['type'], title: string, body: string): FlowStep => {
    const s = input.find((x) => x.type === type);
    return { id: type, type, title: text(s?.title, 80) || title, body: text(s?.body, 2000) || body };
  };
  const content = input.filter((x) => x.type === 'content').slice(0, 12).map((x, i) => ({ id: text(x.id, 20) || `c${i + 1}`, type: 'content' as const, title: text(x.title, 80), body: text(x.body, 2000) })).filter((x) => x.title);
  const ids = new Set<string>();
  for (const c of content) { while (ids.has(c.id) || c.id === 'checkin' || c.id === 'wrapup') c.id = `c${Math.random().toString(36).slice(2, 8)}`; ids.add(c.id); }
  return [find('checkin', 'Check in', 'Take a couple of quiet minutes to rate where you are today.'), ...content, find('wrapup', 'Wrap up', 'How valuable was today’s session for you?')];
}
const parseFlow = (json: string, kind: GroupKind): FlowStep[] => { try { const f = JSON.parse(json) as FlowStep[]; return f.length ? f : defaultFlow(kind); } catch { return defaultFlow(kind); } };

interface GroupRow { id: number; name: string; kind: GroupKind; description: string; org_id: number | null; org_name: string | null; facilitator_user_id: number; fac_name: string; accepting: number; flow: string; archived_at: string | null }
const GROUP_SELECT = `SELECT g.*, o.name AS org_name, f.name AS fac_name FROM groups g LEFT JOIN orgs o ON o.id = g.org_id JOIN users f ON f.id = g.facilitator_user_id`;

const canManage = (v: Viewer, g: GroupRow) => isStaff(v) && (v.user.role === 'director' || g.facilitator_user_id === v.user.id);
const myStatus = (db: DB, v: Viewer, groupId: number) => (db.prepare('SELECT status FROM group_members WHERE group_id = ? AND user_id = ?').get(groupId, v.user.id) as { status: GroupMemberStatus } | undefined)?.status ?? null;

/** Dreamers see groups for everyone or for an org they belong to; staff see every group in their realm. */
function visibleTo(db: DB, v: Viewer, g: GroupRow): boolean {
  if (isStaff(v)) return true;
  if (myStatus(db, v, g.id)) return true;
  if (g.archived_at) return false;
  return g.org_id == null || !!db.prepare('SELECT 1 FROM org_members WHERE org_id = ? AND user_id = ?').get(g.org_id, v.user.id);
}

function toSummary(db: DB, v: Viewer, g: GroupRow): GroupSummary {
  const c = db.prepare(`SELECT SUM(CASE WHEN status = 'member' THEN 1 ELSE 0 END) AS m, SUM(CASE WHEN status = 'applied' THEN 1 ELSE 0 END) AS a FROM group_members WHERE group_id = ?`).get(g.id) as { m: number | null; a: number | null };
  const mine = isStaff(v) ? null : myStatus(db, v, g.id);
  const manage = canManage(v, g);
  const live = (isStaff(v) || mine === 'member') ? (db.prepare(`SELECT id FROM group_sessions WHERE group_id = ? AND status = 'live'`).get(g.id) as { id: number } | undefined)?.id ?? null : null;
  return {
    id: g.id, name: g.name, kind: g.kind, description: g.description, org: g.org_id ? { id: g.org_id, name: g.org_name ?? '' } : null,
    facilitator: { id: g.facilitator_user_id, name: g.fac_name, initials: initials(g.fac_name) }, accepting: !!g.accepting && !g.archived_at, archivedAt: g.archived_at,
    members: c.m ?? 0, pendingApplications: manage ? (c.a ?? 0) : 0, myStatus: mine, liveSessionId: live, canManage: manage,
  };
}

function groupRow(db: DB, v: Viewer, id: number): GroupRow {
  const g = db.prepare(`${GROUP_SELECT} WHERE g.id = ? AND g.is_demo = ?`).get(id, demo(v)) as GroupRow | undefined;
  if (!g || !visibleTo(db, v, g)) throw new HttpError(404, 'Group not found.', 'not_found');
  return g;
}
function managed(db: DB, v: Viewer, id: number): GroupRow {
  const g = groupRow(db, v, id);
  if (!canManage(v, g)) throw new HttpError(403, 'Only the group’s facilitator or a Director can do that.', 'forbidden');
  return g;
}

export function listGroups(db: DB, v: Viewer): GroupSummary[] {
  return (db.prepare(`${GROUP_SELECT} WHERE g.is_demo = ? ORDER BY g.archived_at IS NOT NULL, g.name COLLATE NOCASE`).all(demo(v)) as GroupRow[]).filter((g) => visibleTo(db, v, g)).map((g) => toSummary(db, v, g));
}

function sessionSummaries(db: DB, groupId: number): GroupSessionSummary[] {
  return (db.prepare(
    `SELECT s.id, s.title, s.status, s.started_at, s.ended_at,
            (SELECT COUNT(*) FROM group_session_attendees a WHERE a.session_id = s.id AND a.status = 'approved') AS attended,
            (SELECT AVG(a.rating) FROM group_session_attendees a WHERE a.session_id = s.id AND a.status = 'approved' AND a.rating IS NOT NULL) AS avg,
            (SELECT COUNT(a.rating) FROM group_session_attendees a WHERE a.session_id = s.id AND a.status = 'approved') AS ratings
     FROM group_sessions s WHERE s.group_id = ? ORDER BY s.started_at DESC`,
  ).all(groupId) as { id: number; title: string; status: 'live' | 'ended'; started_at: string; ended_at: string | null; attended: number; avg: number | null; ratings: number }[])
    .map((s) => ({ id: s.id, title: s.title, status: s.status, startedAt: s.started_at, endedAt: s.ended_at, attended: s.attended, averageRating: s.avg == null ? null : Math.round(s.avg * 10) / 10, ratings: s.ratings }));
}

export function getGroup(db: DB, v: Viewer, id: number): GroupDetailView {
  const g = groupRow(db, v, id);
  const summary = toSummary(db, v, g);
  const people = summary.canManage
    ? (db.prepare(`SELECT m.user_id, m.status, m.note, m.applied_at, u.name, d.id AS dreamer_id FROM group_members m JOIN users u ON u.id = m.user_id LEFT JOIN dreamers d ON d.user_id = u.id WHERE m.group_id = ? ORDER BY m.status = 'applied' DESC, u.name COLLATE NOCASE`).all(id) as { user_id: number; status: GroupMemberStatus; note: string; applied_at: string; name: string; dreamer_id: number | null }[])
      .map((p): GroupPerson => ({ userId: p.user_id, dreamerId: p.dreamer_id, name: p.name, initials: initials(p.name), status: p.status, note: p.note, appliedAt: p.applied_at }))
    : [];
  // Dreamers see when their group met and their own part in it (attended, their rating), never other people's ratings.
  const mine = new Map((summary.myStatus === 'member'
    ? db.prepare(`SELECT a.session_id, a.status, a.rating FROM group_session_attendees a JOIN group_sessions s ON s.id = a.session_id WHERE s.group_id = ? AND a.user_id = ?`).all(id, v.user.id) as { session_id: number; status: string; rating: number | null }[]
    : []).map((a) => [a.session_id, a]));
  const sessions = summary.canManage ? sessionSummaries(db, id) : summary.myStatus === 'member'
    ? sessionSummaries(db, id).map((s) => {
      const a = mine.get(s.id); const attended = a?.status === 'approved';
      return { ...s, averageRating: null, ratings: 0, attended: 0, mine: { attended, rating: attended ? a!.rating : null, canRate: attended && s.status === 'ended' && ratingOpen({ status: s.status, ended_at: s.endedAt }) } };
    }) : [];
  const application = summary.canManage || isStaff(v) ? undefined : db.prepare('SELECT note, applied_at FROM group_members WHERE group_id = ? AND user_id = ?').get(id, v.user.id) as { note: string; applied_at: string } | undefined;
  return { ...summary, flow: parseFlow(g.flow, g.kind), people, sessions, ...(isStaff(v) ? {} : { myApplication: application ? { note: application.note, appliedAt: application.applied_at } : null }) };
}

export interface GroupInput { name?: string; kind?: GroupKind; description?: string; orgId?: number | null; facilitatorUserId?: number; accepting?: boolean; archived?: boolean; flow?: FlowStep[] }

function checkFacilitator(db: DB, v: Viewer, userId: number) {
  if (!db.prepare(`SELECT 1 FROM users u WHERE u.id = ? AND u.is_demo = ? AND (${HAS_VIEW('u', 'coach')} OR ${HAS_VIEW('u', 'director')})`).get(userId, demo(v))) throw new HttpError(400, 'The facilitator must be a coach or a Director.', 'invalid');
}
function checkOrg(db: DB, v: Viewer, orgId: number | null | undefined) {
  if (orgId != null && !db.prepare('SELECT 1 FROM orgs WHERE id = ? AND is_demo = ?').get(orgId, demo(v))) throw new HttpError(400, 'Unknown org.', 'invalid');
}

export function createGroup(db: DB, v: Viewer, input: GroupInput): GroupDetailView {
  if (!isStaff(v)) throw new HttpError(403, 'Only coaches and Directors can start a group.', 'forbidden');
  const name = input.name?.trim();
  if (!name) throw new HttpError(400, 'Give the group a name.', 'invalid');
  const kind: GroupKind = input.kind === 'accelerator' ? 'accelerator' : 'circle';
  // A coach starts groups they run themselves; a Director may name another facilitator.
  const facilitator = v.user.role === 'director' && input.facilitatorUserId ? input.facilitatorUserId : v.user.id;
  checkFacilitator(db, v, facilitator);
  checkOrg(db, v, input.orgId);
  const id = Number(db.prepare('INSERT INTO groups (name, kind, description, org_id, facilitator_user_id, accepting, flow, is_demo, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(name, kind, input.description?.trim() ?? '', input.orgId ?? null, facilitator, input.accepting === false ? 0 : 1, JSON.stringify(cleanFlow(input.flow, defaultFlow(kind))), demo(v), nowIso()).lastInsertRowid);
  return getGroup(db, v, id);
}

export function updateGroup(db: DB, v: Viewer, id: number, input: GroupInput): GroupDetailView {
  const g = managed(db, v, id);
  const name = input.name?.trim();
  if (input.name !== undefined && !name) throw new HttpError(400, 'Give the group a name.', 'invalid');
  if (input.orgId !== undefined) checkOrg(db, v, input.orgId);
  let facilitator = g.facilitator_user_id;
  if (input.facilitatorUserId !== undefined && input.facilitatorUserId !== facilitator) {
    if (v.user.role !== 'director') throw new HttpError(403, 'Only a Director can change the facilitator.', 'forbidden');
    checkFacilitator(db, v, input.facilitatorUserId);
    facilitator = input.facilitatorUserId;
  }
  const kind = input.kind === 'accelerator' || input.kind === 'circle' ? input.kind : g.kind;
  db.prepare('UPDATE groups SET name = COALESCE(?, name), kind = ?, description = COALESCE(?, description), org_id = CASE WHEN ? = 1 THEN ? ELSE org_id END, facilitator_user_id = ?, accepting = COALESCE(?, accepting), flow = ?, archived_at = ? WHERE id = ?').run(
    name ?? null, kind, input.description?.trim() ?? null, input.orgId !== undefined ? 1 : 0, input.orgId ?? null, facilitator,
    input.accepting === undefined ? null : input.accepting ? 1 : 0, JSON.stringify(cleanFlow(input.flow, parseFlow(g.flow, g.kind))),
    input.archived === undefined ? g.archived_at : input.archived ? (g.archived_at ?? nowIso()) : null, id,
  );
  return getGroup(db, v, id);
}

/* ---------- Applying and membership ---------- */

export function applyToGroup(db: DB, v: Viewer, id: number, note: string): GroupDetailView {
  if (v.user.role !== 'dreamer') throw new HttpError(403, 'Groups are joined from the dreamer view.', 'forbidden');
  const g = groupRow(db, v, id);
  const current = myStatus(db, v, id);
  if (current === 'member') throw new HttpError(400, 'You are already in this group.', 'invalid');
  if (!g.accepting || g.archived_at) throw new HttpError(400, 'This group is not taking applications right now.', 'invalid');
  db.prepare(`INSERT INTO group_members (group_id, user_id, status, note, applied_at) VALUES (?, ?, 'applied', ?, ?)
              ON CONFLICT(group_id, user_id) DO UPDATE SET status = 'applied', note = excluded.note, applied_at = excluded.applied_at, decided_at = NULL`).run(id, v.user.id, note.trim().slice(0, 1000), nowIso());
  return getGroup(db, v, id);
}

/** Withdraw an application, or leave the group. */
export function leaveGroup(db: DB, v: Viewer, id: number): { ok: true } {
  groupRow(db, v, id);
  db.prepare('DELETE FROM group_members WHERE group_id = ? AND user_id = ?').run(id, v.user.id);
  return { ok: true };
}

export function decideMember(db: DB, v: Viewer, id: number, userId: number, status: 'member' | 'declined' | 'removed'): GroupDetailView {
  managed(db, v, id);
  const row = db.prepare('SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?').get(id, userId);
  if (!row) throw new HttpError(404, 'That person has not applied to this group.', 'not_found');
  if (status === 'removed') db.prepare('DELETE FROM group_members WHERE group_id = ? AND user_id = ?').run(id, userId);
  else db.prepare('UPDATE group_members SET status = ?, decided_at = ? WHERE group_id = ? AND user_id = ?').run(status, nowIso(), id, userId);
  return getGroup(db, v, id);
}

/** Add a dreamer directly (the facilitator invites someone without an application). */
export function addMember(db: DB, v: Viewer, id: number, userId: number): GroupDetailView {
  managed(db, v, id);
  if (!db.prepare('SELECT 1 FROM users u JOIN dreamers d ON d.user_id = u.id WHERE u.id = ? AND u.is_demo = ?').get(userId, demo(v))) throw new HttpError(400, 'Choose a dreamer.', 'invalid');
  db.prepare(`INSERT INTO group_members (group_id, user_id, status, note, applied_at, decided_at) VALUES (?, ?, 'member', '', ?, ?)
              ON CONFLICT(group_id, user_id) DO UPDATE SET status = 'member', decided_at = excluded.decided_at`).run(id, userId, nowIso(), nowIso());
  return getGroup(db, v, id);
}

/**
 * Dreamers a facilitator could add: everyone in the realm (in the group's org, when it has one) not already in it.
 * `mine` marks the dreamers the viewer coaches, so the list can put them first.
 */
export function candidates(db: DB, v: Viewer, id: number): { userId: number; name: string; mine: boolean }[] {
  const g = managed(db, v, id);
  return (db.prepare(
    `SELECT u.id AS userId, u.name, d.coach_user_id AS coach FROM users u JOIN dreamers d ON d.user_id = u.id
     WHERE u.is_demo = ? AND NOT EXISTS (SELECT 1 FROM group_members m WHERE m.group_id = ? AND m.user_id = u.id AND m.status = 'member')
       ${g.org_id != null ? 'AND EXISTS (SELECT 1 FROM org_members om WHERE om.user_id = u.id AND om.org_id = ?)' : ''} ORDER BY u.name COLLATE NOCASE`,
  ).all(...(g.org_id != null ? [demo(v), id, g.org_id] : [demo(v), id])) as { userId: number; name: string; coach: number | null }[])
    .map((c) => ({ userId: c.userId, name: c.name, mine: c.coach === v.user.id }));
}

/* ---------- Live sessions ---------- */

interface SessionRow { id: number; group_id: number; title: string; status: 'live' | 'ended'; flow: string; current_step: number; started_at: string; ended_at: string | null }

function sessionAccess(db: DB, v: Viewer, sessionId: number): { s: SessionRow; g: GroupRow; manage: boolean } {
  const s = db.prepare('SELECT * FROM group_sessions WHERE id = ?').get(sessionId) as SessionRow | undefined;
  const g = s ? (db.prepare(`${GROUP_SELECT} WHERE g.id = ? AND g.is_demo = ?`).get(s.group_id, demo(v)) as GroupRow | undefined) : undefined;
  if (!s || !g) throw new HttpError(404, 'Session not found.', 'not_found');
  const manage = canManage(v, g);
  // Only the people running the group and its members can reach a session at all.
  if (!manage && !(v.user.role === 'dreamer' && myStatus(db, v, g.id) === 'member')) throw new HttpError(404, 'Session not found.', 'not_found');
  return { s, g, manage };
}

export function startSession(db: DB, v: Viewer, groupId: number, title?: string): GroupSessionRoom {
  const g = managed(db, v, groupId);
  if (g.archived_at) throw new HttpError(400, 'Restore the group before starting a session.', 'invalid');
  const live = db.prepare(`SELECT id FROM group_sessions WHERE group_id = ? AND status = 'live'`).get(groupId) as { id: number } | undefined;
  if (live) return getSession(db, v, live.id);
  const n = (db.prepare('SELECT COUNT(*) AS n FROM group_sessions WHERE group_id = ?').get(groupId) as { n: number }).n;
  const id = Number(db.prepare(`INSERT INTO group_sessions (group_id, title, status, flow, current_step, started_by, started_at) VALUES (?, ?, 'live', ?, 0, ?, ?)`)
    .run(groupId, title?.trim() || `Session ${n + 1}`, JSON.stringify(parseFlow(g.flow, g.kind)), v.user.id, nowIso()).lastInsertRowid);
  return getSession(db, v, id);
}

export function getSession(db: DB, v: Viewer, sessionId: number): GroupSessionRoom {
  const { s, g, manage } = sessionAccess(db, v, sessionId);
  const rows = db.prepare(`SELECT a.*, u.name FROM group_session_attendees a JOIN users u ON u.id = a.user_id WHERE a.session_id = ? ORDER BY a.status = 'requested' DESC, u.name COLLATE NOCASE`).all(sessionId) as
    { user_id: number; name: string; status: 'requested' | 'approved' | 'declined'; checked_in_at: string | null; rating: number | null; rating_comment: string }[];
  const mine = rows.find((r) => r.user_id === v.user.id);
  const approved = rows.filter((r) => r.status === 'approved');
  const rated = approved.filter((r) => r.rating != null);
  const flow = parseFlow(s.flow, g.kind);
  const admitted = manage || mine?.status === 'approved';
  return {
    id: s.id, group: { id: g.id, name: g.name, kind: g.kind }, title: s.title, status: s.status, startedAt: s.started_at, endedAt: s.ended_at,
    facilitator: { id: g.facilitator_user_id, name: g.fac_name }, canManage: manage,
    // Someone still waiting at the door sees that a session is on, not what is being discussed.
    flow: admitted ? flow : [], currentStep: Math.min(s.current_step, flow.length - 1),
    me: manage || !mine ? null : { status: mine.status, checkedIn: !!mine.checked_in_at, rating: mine.rating, ratingComment: mine.rating_comment },
    attendees: manage ? rows.map((r): SessionAttendee => ({ userId: r.user_id, name: r.name, initials: initials(r.name), status: r.status, checkedIn: !!r.checked_in_at, rating: r.rating, ratingComment: r.rating_comment })) : [],
    notHere: manage ? (db.prepare(`SELECT u.id AS userId, u.name FROM group_members m JOIN users u ON u.id = m.user_id WHERE m.group_id = ? AND m.status = 'member' AND NOT EXISTS (SELECT 1 FROM group_session_attendees a WHERE a.session_id = ? AND a.user_id = u.id) ORDER BY u.name COLLATE NOCASE`).all(g.id, sessionId) as { userId: number; name: string }[]) : [],
    approvedCount: approved.length,
    ratingOpen: mine?.status === 'approved' && ratingOpen(s),
    averageRating: manage && rated.length ? Math.round((rated.reduce((n, r) => n + r.rating!, 0) / rated.length) * 10) / 10 : null,
  };
}

/** A member asks to join the session that is on. */
export function requestJoin(db: DB, v: Viewer, sessionId: number): GroupSessionRoom {
  const { s, manage } = sessionAccess(db, v, sessionId);
  if (manage) throw new HttpError(400, 'You are running this session.', 'invalid');
  if (s.status !== 'live') throw new HttpError(400, 'This session has ended.', 'invalid');
  db.prepare(`INSERT INTO group_session_attendees (session_id, user_id, status, requested_at) VALUES (?, ?, 'requested', ?)
              ON CONFLICT(session_id, user_id) DO UPDATE SET status = CASE WHEN status = 'declined' THEN 'requested' ELSE status END, requested_at = excluded.requested_at`).run(sessionId, v.user.id, nowIso());
  return getSession(db, v, sessionId);
}

export function decideAttendee(db: DB, v: Viewer, sessionId: number, userId: number, status: 'approved' | 'declined'): GroupSessionRoom {
  const { s, g, manage } = sessionAccess(db, v, sessionId);
  if (!manage) throw new HttpError(403, 'Only the facilitator admits people.', 'forbidden');
  if (s.status !== 'live') throw new HttpError(400, 'This session has ended.', 'invalid');
  if (!db.prepare(`SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ? AND status = 'member'`).get(g.id, userId)) throw new HttpError(400, 'Only members of the group can attend.', 'invalid');
  // The facilitator can also mark someone present who is in the room but has not opened the app.
  db.prepare(`INSERT INTO group_session_attendees (session_id, user_id, status, requested_at, decided_at) VALUES (?, ?, ?, ?, ?)
              ON CONFLICT(session_id, user_id) DO UPDATE SET status = excluded.status, decided_at = excluded.decided_at`).run(sessionId, userId, status, nowIso(), nowIso());
  return getSession(db, v, sessionId);
}

export function updateSession(db: DB, v: Viewer, sessionId: number, patch: { title?: string; currentStep?: number; flow?: FlowStep[]; status?: 'ended' | 'live' }): GroupSessionRoom {
  const { s, g, manage } = sessionAccess(db, v, sessionId);
  if (!manage) throw new HttpError(403, 'Only the facilitator runs the session.', 'forbidden');
  const flow = cleanFlow(patch.flow, parseFlow(s.flow, g.kind));
  if (patch.status === 'live' && s.status === 'ended' && db.prepare(`SELECT 1 FROM group_sessions WHERE group_id = ? AND status = 'live'`).get(g.id)) throw new HttpError(400, 'Another session for this group is already running.', 'invalid');
  const status = patch.status ?? s.status;
  const step = Math.max(0, Math.min(flow.length - 1, patch.currentStep ?? s.current_step));
  db.prepare('UPDATE group_sessions SET title = COALESCE(?, title), flow = ?, current_step = ?, status = ?, ended_at = ? WHERE id = ?')
    .run(patch.title?.trim() || null, JSON.stringify(flow), step, status, status === 'ended' ? (s.ended_at ?? nowIso()) : null, sessionId);
  return getSession(db, v, sessionId);
}

function myAttendance(db: DB, v: Viewer, sessionId: number) {
  const { s } = sessionAccess(db, v, sessionId);
  const a = db.prepare('SELECT status FROM group_session_attendees WHERE session_id = ? AND user_id = ?').get(sessionId, v.user.id) as { status: string } | undefined;
  if (a?.status !== 'approved') throw new HttpError(403, 'The facilitator has not let you in yet.', 'forbidden');
  return s;
}

/** The dreamer tells the room they have done their check-in. What they rated stays in their own record. */
export function markCheckedIn(db: DB, v: Viewer, sessionId: number): GroupSessionRoom {
  myAttendance(db, v, sessionId);
  db.prepare('UPDATE group_session_attendees SET checked_in_at = COALESCE(checked_in_at, ?) WHERE session_id = ? AND user_id = ?').run(nowIso(), sessionId, v.user.id);
  return getSession(db, v, sessionId);
}

/** Wrap-up: how valuable was the session, 0–10. Can be added or changed until a few days after the session ends. */
export function rateSession(db: DB, v: Viewer, sessionId: number, value: number, comment: string): GroupSessionRoom {
  const s = myAttendance(db, v, sessionId);
  if (!Number.isInteger(value) || value < 0 || value > 10) throw new HttpError(400, 'Choose a number from 0 to 10.', 'invalid');
  if (!ratingOpen(s)) throw new HttpError(400, 'Ratings for this session are closed.', 'invalid');
  db.prepare('UPDATE group_session_attendees SET rating = ?, rating_comment = ?, rated_at = ? WHERE session_id = ? AND user_id = ?').run(value, comment.trim().slice(0, 1000), nowIso(), sessionId, v.user.id);
  return getSession(db, v, sessionId);
}
