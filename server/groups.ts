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
import { createHash } from 'node:crypto';
import type { DB } from './db.ts';
import { nowIso } from './db.ts';
import { HAS_VIEW, initials, type Viewer } from './auth.ts';
import { HttpError } from './commands.ts';
import { REAL } from './dummySql.ts';
import { ONE_DECIMAL_MESSAGE, hasAtMostOneDecimal, roundScore } from '../shared/score.ts';
import { MAX_BLOCKS, cleanBlocks, defaultFlow, insertPlan, ownPlanRow, parseBlocks, replacePlanBlocks, starterPlan, toPlanBlock, toSessionBlock, type StoredBlock } from './groupPlans.ts';
import type {
  GroupDetail, GroupKind, GroupMemberStatus, GroupPerson, GroupSessionSummary, GroupSessionView, GroupSummary, PlanBlock, PlanBlockInput, PollAnswerValue, PollResults, PollView,
  QuickPollBody, SavePlanBody, SavePlanResult, SessionAttendee, SessionBlock, StartSessionBody, UpdateSessionBody,
} from '../shared/types.ts';

export { defaultFlow };
export type GroupDetailView = GroupDetail;
export type GroupSessionRoom = GroupSessionView & { ratingOpen: boolean };

/** People who attended can add or change their rating until this long after the session ends. */
export const RATING_WINDOW_DAYS = 3;
const ratingOpen = (s: { status: string; ended_at: string | null }) => !(s.status === 'ended' && s.ended_at && Date.parse(s.ended_at) < Date.now() - RATING_WINDOW_DAYS * 86400000);

const demo = (v: Viewer) => (v.isDemo ? 1 : 0);
const isStaff = (v: Viewer) => v.user.role !== 'dreamer';

/** A group's usual plan. Rows written before plans existed (check-in, content, wrap-up) read as they are. */
const groupFlow = (g: { flow: string; kind: GroupKind }): PlanBlock[] => parseBlocks(g.flow) ?? defaultFlow(g.kind);
/** What a dreamer may know of a plan before a session: parts that start locked are a title and a type, and a poll's settings stay with staff. */
const previewFlow = (blocks: PlanBlock[]): PlanBlock[] => blocks.map((b) => (b.startsLocked ? { ...b, title: lockedTitle(b), body: '', prompts: [], link: null, poll: null } : { ...b, poll: null }));
/** A poll's title is its question, so a poll that is not open yet goes out under a plain name. */
const LOCKED_POLL_TITLE = 'Poll';
const lockedTitle = (b: { type: string; title: string }) => (b.type === 'poll' ? LOCKED_POLL_TITLE : b.title);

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

/** Each session's figures (attendance and ratings) count real people only, unless dummy data is included (#189). */
function sessionSummaries(db: DB, groupId: number): GroupSessionSummary[] {
  return (db.prepare(
    `SELECT s.id, s.title, s.status, s.started_at, s.ended_at,
            (SELECT COUNT(*) FROM group_session_attendees a JOIN users u ON u.id = a.user_id WHERE a.session_id = s.id AND a.status = 'approved' AND ${REAL('u')}) AS attended,
            (SELECT AVG(a.rating) FROM group_session_attendees a JOIN users u ON u.id = a.user_id WHERE a.session_id = s.id AND a.status = 'approved' AND a.rating IS NOT NULL AND ${REAL('u')}) AS avg,
            (SELECT COUNT(a.rating) FROM group_session_attendees a JOIN users u ON u.id = a.user_id WHERE a.session_id = s.id AND a.status = 'approved' AND ${REAL('u')}) AS ratings
     FROM group_sessions s WHERE s.group_id = ? ORDER BY s.started_at DESC`,
  ).all(groupId) as { id: number; title: string; status: 'live' | 'ended'; started_at: string; ended_at: string | null; attended: number; avg: number | null; ratings: number }[])
    .map((s) => ({ id: s.id, title: s.title, status: s.status, startedAt: s.started_at, endedAt: s.ended_at, attended: s.attended, averageRating: s.avg == null ? null : Math.round(s.avg * 10) / 10, ratings: s.ratings }));
}

export function getGroup(db: DB, v: Viewer, id: number): GroupDetailView {
  const g = groupRow(db, v, id);
  const summary = toSummary(db, v, g);
  const people = summary.canManage
    ? (db.prepare(`SELECT m.user_id, m.status, m.note, m.applied_at, u.name, u.is_dummy, d.id AS dreamer_id FROM group_members m JOIN users u ON u.id = m.user_id LEFT JOIN dreamers d ON d.user_id = u.id WHERE m.group_id = ? ORDER BY m.status = 'applied' DESC, u.name COLLATE NOCASE`).all(id) as { user_id: number; status: GroupMemberStatus; note: string; applied_at: string; name: string; is_dummy: number; dreamer_id: number | null }[])
      .map((p): GroupPerson => ({ userId: p.user_id, dreamerId: p.dreamer_id, name: p.name, initials: initials(p.name), status: p.status, note: p.note, appliedAt: p.applied_at, ...(p.is_dummy ? { isDummy: true as const } : {}) }))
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
  return { ...summary, flow: isStaff(v) ? groupFlow(g) : previewFlow(groupFlow(g)), people, sessions, ...(isStaff(v) ? {} : { myApplication: application ? { note: application.note, appliedAt: application.applied_at } : null }) };
}

export interface GroupInput { name?: string; kind?: GroupKind; description?: string; orgId?: number | null; facilitatorUserId?: number; accepting?: boolean; archived?: boolean; flow?: PlanBlockInput[] }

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
    .run(name, kind, input.description?.trim() ?? '', input.orgId ?? null, facilitator, input.accepting === false ? 0 : 1, JSON.stringify(input.flow ? cleanBlocks(input.flow) : defaultFlow(kind)), demo(v), nowIso()).lastInsertRowid);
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
  db.prepare('UPDATE groups SET name = COALESCE(?, name), kind = ?, description = COALESCE(?, description), org_id = CASE WHEN ? = 1 THEN ? ELSE org_id END, facilitator_user_id = ?, accepting = COALESCE(?, accepting), flow = COALESCE(?, flow), archived_at = ? WHERE id = ?').run(
    name ?? null, kind, input.description?.trim() ?? null, input.orgId !== undefined ? 1 : 0, input.orgId ?? null, facilitator,
    input.accepting === undefined ? null : input.accepting ? 1 : 0, input.flow ? JSON.stringify(cleanBlocks(input.flow)) : null,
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

interface SessionRow { id: number; group_id: number; title: string; status: 'live' | 'ended'; flow: string; current_step: number; started_at: string; ended_at: string | null; plan_id: number | null; plan_name: string; started_by: number; facilitator_user_id: number | null }
interface AttendeeRow { user_id: number; name: string; is_dummy: number; status: 'requested' | 'approved' | 'declined'; checked_in_at: string | null; rating: number | null; rating_comment: string; at_block: string | null; brought_seq: number; was_in: number }
interface AnswerRow { block_id: string; user_id: number; value: string; name: string }

const ENDED = 'This session has ended.';
const NO_PART = 'That part is no longer in this session.';
const locked = () => new HttpError(403, 'That part isn’t open yet.', 'locked');

function sessionAccess(db: DB, v: Viewer, sessionId: number): { s: SessionRow; g: GroupRow; manage: boolean } {
  const s = db.prepare('SELECT * FROM group_sessions WHERE id = ?').get(sessionId) as SessionRow | undefined;
  const g = s ? (db.prepare(`${GROUP_SELECT} WHERE g.id = ? AND g.is_demo = ?`).get(s.group_id, demo(v)) as GroupRow | undefined) : undefined;
  if (!s || !g) throw new HttpError(404, 'Session not found.', 'not_found');
  const manage = canManage(v, g);
  // Only the people running the group and its members can reach a session at all.
  if (!manage && !(v.user.role === 'dreamer' && myStatus(db, v, g.id) === 'member')) throw new HttpError(404, 'Session not found.', 'not_found');
  return { s, g, manage };
}

/** The session's own copy of its parts, with their live state. Sessions stored before locks and polls read as they are. */
function sessionBlocks(s: SessionRow, g: GroupRow): StoredBlock[] {
  const ended = s.status === 'ended';
  return parseBlocks(s.flow, { ended }) ?? groupFlow(g).map((b) => ({ ...toSessionBlock(b), locked: ended ? false : b.startsLocked }));
}
const currentIndex = (s: SessionRow, blocks: StoredBlock[]) => Math.max(0, Math.min(s.current_step, blocks.length - 1));
/**
 * A fingerprint of the session's parts as written (titles, order, settings; not locks, poll state or answers).
 * The editor sends back the one it started from, so a save built on an out-of-date copy is refused, not merged.
 */
const flowRevOf = (blocks: StoredBlock[]) => createHash('sha1').update(JSON.stringify(blocks.map(toPlanBlock))).digest('hex').slice(0, 12);
/**
 * Who sees names on poll answers whatever the poll's setting: Directors, and the facilitator the session was run
 * by. That is who each dreamer was told about before answering, so someone who takes the group over later gets
 * what the room got. (Sessions from before this was recorded fall back to the group's facilitator.)
 */
const sessionFacilitatorId = (s: SessionRow, g: GroupRow) => s.facilitator_user_id ?? g.facilitator_user_id;
const seesNames = (v: Viewer, s: SessionRow, g: GroupRow, manage: boolean) => manage && (v.user.role === 'director' || v.user.id === sessionFacilitatorId(s, g));
const saveBlocks = (db: DB, sessionId: number, blocks: StoredBlock[], current: number) => db.prepare('UPDATE group_sessions SET flow = ?, current_step = ? WHERE id = ?').run(JSON.stringify(blocks), current, sessionId);
/** Anyone looking around at this part is with the group again (it was locked, removed, or the group arrived on it). */
const releaseFrom = (db: DB, sessionId: number, blockId: string) => db.prepare('UPDATE group_session_attendees SET at_block = NULL WHERE session_id = ? AND at_block = ?').run(sessionId, blockId);

/** The facilitator's side of a session mutation: who may, and (when asked) only while the session is live. */
function running(db: DB, v: Viewer, sessionId: number, opts: { live: boolean }) {
  const a = sessionAccess(db, v, sessionId);
  if (!a.manage) throw new HttpError(403, 'Only the facilitator runs the session.', 'forbidden');
  if (opts.live && a.s.status !== 'live') throw new HttpError(400, ENDED, 'invalid');
  const blocks = sessionBlocks(a.s, a.g);
  return { ...a, blocks, current: currentIndex(a.s, blocks) };
}
/** An admitted attendee's side: staff never take part, and nothing can be done from the door. */
function attending(db: DB, v: Viewer, sessionId: number) {
  const a = sessionAccess(db, v, sessionId);
  if (a.manage) throw new HttpError(400, 'You are running this session.', 'invalid');
  const row = db.prepare('SELECT status FROM group_session_attendees WHERE session_id = ? AND user_id = ?').get(sessionId, v.user.id) as { status: string } | undefined;
  if (row?.status !== 'approved') throw new HttpError(403, 'The facilitator has not let you in yet.', 'forbidden');
  const blocks = sessionBlocks(a.s, a.g);
  return { ...a, blocks, current: currentIndex(a.s, blocks) };
}
const mustBeLive = (s: SessionRow) => { if (s.status !== 'live') throw new HttpError(400, ENDED, 'invalid'); };
const findBlock = (blocks: StoredBlock[], id: string) => { const i = blocks.findIndex((b) => b.id === id); if (i < 0) throw new HttpError(404, NO_PART, 'not_found'); return i; };

export function startSession(db: DB, v: Viewer, groupId: number, body: StartSessionBody = {}): GroupSessionRoom {
  const g = managed(db, v, groupId);
  if (g.archived_at) throw new HttpError(400, 'Restore the group before starting a session.', 'invalid');
  const live = db.prepare(`SELECT id FROM group_sessions WHERE group_id = ? AND status = 'live'`).get(groupId) as { id: number } | undefined;
  if (live) return getSession(db, v, live.id);
  if (body.planId != null && body.starter != null) throw new HttpError(400, 'Choose one plan to start from.', 'invalid');
  let source = groupFlow(g); let planId: number | null = null; let planName = '';
  if (body.planId != null) {
    const plan = ownPlanRow(db, v, body.planId);
    if (!plan) throw new HttpError(404, 'Plan not found.', 'not_found');
    source = parseBlocks(plan.blocks) ?? source; planId = plan.id; planName = plan.name;
  } else if (body.starter != null) {
    const starter = starterPlan(body.starter);
    if (!starter) throw new HttpError(400, 'That ready-made plan no longer exists.', 'invalid');
    source = starter.blocks; planName = starter.name;
  }
  // The session gets its own copy; the group is on the first part, so that part is open.
  const blocks = source.map(toSessionBlock);
  blocks[0]!.locked = false;
  const n = (db.prepare('SELECT COUNT(*) AS n FROM group_sessions WHERE group_id = ?').get(groupId) as { n: number }).n;
  const id = Number(db.prepare(`INSERT INTO group_sessions (group_id, title, status, flow, current_step, started_by, started_at, plan_id, plan_name, facilitator_user_id) VALUES (?, ?, 'live', ?, 0, ?, ?, ?, ?, ?)`)
    .run(groupId, body.title?.trim() || `Session ${n + 1}`, JSON.stringify(blocks), v.user.id, nowIso(), planId, planName, g.facilitator_user_id).lastInsertRowid);
  return getSession(db, v, id);
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const sortNames = (names: string[]) => [...names].sort((a, b) => a.localeCompare(b));
const parseAnswer = (json: string): PollAnswerValue | null => { try { const x = JSON.parse(json) as unknown; return typeof x === 'string' || typeof x === 'number' || (Array.isArray(x) && x.every((y) => typeof y === 'string')) ? (x as PollAnswerValue) : null; } catch { return null; } };

/** Adds up a poll's answers. Without names the result holds counts only: no ids, and nothing ordered by time or by person. */
function tally(poll: NonNullable<StoredBlock['poll']>, answers: { name: string; value: PollAnswerValue }[], withNames: boolean): PollResults {
  const named = (names: string[]) => (withNames ? { names: sortNames(names) } : {});
  const out: PollResults = { counts: [], average: null, distribution: [], texts: [] };
  if (poll.kind === 'single' || poll.kind === 'multi') {
    out.counts = poll.options.map((o) => {
      const who = answers.filter((a) => (Array.isArray(a.value) ? a.value.includes(o.id) : a.value === o.id)).map((a) => a.name);
      return { optionId: o.id, label: o.label, count: who.length, ...named(who) };
    });
  } else if (poll.kind === 'scale') {
    const nums = answers.filter((a): a is { name: string; value: number } => typeof a.value === 'number');
    out.average = nums.length ? round1(nums.reduce((n, a) => n + a.value, 0) / nums.length) : null;
    // Each whole number's column holds the answers from it up to the next one (7 counts 7 to 7.9; DECISIONS #178).
    out.distribution = Array.from({ length: 11 }, (_, value) => { const who = nums.filter((a) => Math.floor(a.value) === value).map((a) => a.name); return { value, count: who.length, ...named(who) }; });
  } else {
    const groups = new Map<string, { spellings: Map<string, number>; who: string[] }>();
    for (const a of answers) {
      if (typeof a.value !== 'string') continue;
      const text = a.value.trim(); const key = text.toLowerCase();
      const grp = groups.get(key) ?? { spellings: new Map<string, number>(), who: [] };
      grp.spellings.set(text, (grp.spellings.get(text) ?? 0) + 1); grp.who.push(a.name); groups.set(key, grp);
    }
    out.texts = [...groups.values()].map((grp) => {
      // The commonest spelling stands for the group (ties: A to Z), so the order answers arrived in never shows.
      const text = [...grp.spellings.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]![0];
      return { text, count: grp.who.length, ...named(grp.who) };
    }).sort((a, b) => b.count - a.count || a.text.localeCompare(b.text) || (a.text < b.text ? -1 : 1));
  }
  return out;
}

export function getSession(db: DB, v: Viewer, sessionId: number): GroupSessionRoom {
  const { s, g, manage } = sessionAccess(db, v, sessionId);
  const rows = db.prepare(`SELECT a.*, u.name, u.is_dummy FROM group_session_attendees a JOIN users u ON u.id = a.user_id WHERE a.session_id = ? ORDER BY a.status = 'requested' DESC, u.name COLLATE NOCASE`).all(sessionId) as AttendeeRow[];
  const mine = rows.find((r) => r.user_id === v.user.id);
  const approved = rows.filter((r) => r.status === 'approved');
  const rated = approved.filter((r) => r.rating != null);
  const blocks = sessionBlocks(s, g);
  const current = currentIndex(s, blocks);
  const here = blocks[current]!;
  const admitted = manage || mine?.status === 'approved';
  const canOpen = (b: StoredBlock) => manage || !b.locked || b.id === here.id;
  // Where someone is: their own part while it still exists and is open, otherwise with the group.
  const position = (r: AttendeeRow) => {
    const away = r.status === 'approved' && r.at_block != null && r.at_block !== here.id && blocks.some((b) => b.id === r.at_block && !b.locked);
    return r.status === 'approved' ? { following: !away, atBlockId: away ? r.at_block : here.id } : { following: false, atBlockId: null };
  };
  // An answer stays in the result once given, even if the person is later taken out of the room: a bar that
  // shrinks in front of everyone would show how they answered.
  const answers = admitted && blocks.some((b) => b.poll)
    ? db.prepare(`SELECT a.block_id, a.user_id, a.value, u.name FROM group_poll_answers a JOIN users u ON u.id = a.user_id WHERE a.session_id = ?`).all(sessionId) as AnswerRow[]
    : [];
  const names = seesNames(v, s, g, manage);
  const facId = sessionFacilitatorId(s, g);
  const facName = facId === g.facilitator_user_id ? g.fac_name : (db.prepare('SELECT name FROM users WHERE id = ?').get(facId) as { name: string } | undefined)?.name ?? g.fac_name;
  const pollView = (b: StoredBlock): PollView => {
    const poll = b.poll!;
    const given = answers.filter((a) => a.block_id === b.id).map((a) => ({ userId: a.user_id, name: a.name, value: parseAnswer(a.value) })).filter((a): a is { userId: number; name: string; value: PollAnswerValue } => a.value != null);
    const own = manage ? undefined : given.find((a) => a.userId === v.user.id);
    // The facilitator and Directors always see who answered what; the room sees what the poll promised.
    const show = manage || (poll.showResults !== 'never' && (poll.state === 'closed' || (poll.showResults === 'live' && poll.state === 'open' && !!own)));
    return {
      kind: poll.kind, options: poll.options, lowLabel: poll.lowLabel, highLabel: poll.highLabel, showResults: poll.showResults, anonymous: poll.anonymous,
      state: poll.state, openedAt: poll.openedAt, closedAt: poll.closedAt, answered: given.length,
      eligible: approved.length + given.filter((a) => !approved.some((r) => r.user_id === a.userId)).length,
      myAnswer: own?.value ?? null,
      results: show ? tally(poll, given, names || !poll.anonymous) : null,
      waitingOn: names ? sortNames(approved.filter((r) => !given.some((a) => a.userId === r.user_id)).map((r) => r.name)) : [],
    };
  };
  const flow: SessionBlock[] = admitted ? blocks.map((b) => (canOpen(b)
    ? { id: b.id, type: b.type, title: b.title, body: b.body, startsLocked: b.startsLocked, prompts: b.prompts, link: b.link, locked: b.locked, canOpen: true, poll: b.poll ? pollView(b) : null }
    // A part that is not open yet is a title and a type, nothing more. Stripped here, not hidden by the page.
    : { id: b.id, type: b.type, title: lockedTitle(b), body: '', startsLocked: b.startsLocked, prompts: [], link: null, locked: b.locked, canOpen: false, poll: null })) : [];
  const ownsPlan = manage && s.plan_id != null && !!ownPlanRow(db, v, s.plan_id);
  const room: Omit<GroupSessionRoom, 'version'> = {
    id: s.id, group: { id: g.id, name: g.name, kind: g.kind }, title: s.title, status: s.status, startedAt: s.started_at, endedAt: s.ended_at,
    facilitator: { id: facId, name: facName }, canManage: manage,
    ...(manage ? { flowRev: flowRevOf(blocks), seesNames: names } : {}),
    // Someone still waiting at the door sees that a session is on, not what is being discussed.
    flow, currentStep: admitted ? current : 0, currentBlockId: admitted ? here.id : null,
    ...(manage && !names ? { ratingsGiven: rated.length } : {}),
    plan: manage && s.plan_name ? { id: ownsPlan ? s.plan_id : null, name: s.plan_name } : null,
    me: manage || !mine ? null : { status: mine.status, checkedIn: !!mine.checked_in_at, rating: mine.rating, ratingComment: mine.rating_comment, ...position(mine), broughtSeq: mine.brought_seq, wasIn: !!mine.was_in },
    attendees: manage ? rows.map((r): SessionAttendee => ({ userId: r.user_id, name: r.name, initials: initials(r.name), status: r.status, checkedIn: !!r.checked_in_at, rating: names ? r.rating : null, ratingComment: names ? r.rating_comment : '', ...position(r), ...(r.is_dummy ? { isDummy: true as const } : {}) })) : [],
    notHere: manage ? (db.prepare(`SELECT u.id AS userId, u.name, u.is_dummy FROM group_members m JOIN users u ON u.id = m.user_id WHERE m.group_id = ? AND m.status = 'member' AND NOT EXISTS (SELECT 1 FROM group_session_attendees a WHERE a.session_id = ? AND a.user_id = u.id) ORDER BY u.name COLLATE NOCASE`).all(g.id, sessionId) as { userId: number; name: string; is_dummy: number }[]).map((m) => ({ userId: m.userId, name: m.name, ...(m.is_dummy ? { isDummy: true as const } : {}) })) : [],
    approvedCount: approved.length,
    ratingOpen: mine?.status === 'approved' && ratingOpen(s),
    averageRating: manage && rated.length ? round1(rated.reduce((n, r) => n + r.rating!, 0) / rated.length) : null,
  };
  // The version is a fingerprint of exactly what this viewer was sent, so it cannot go stale and gives nothing else away.
  return { ...room, version: createHash('sha1').update(JSON.stringify(room)).digest('hex').slice(0, 16) };
}

/** A member asks to join the session that is on. */
export function requestJoin(db: DB, v: Viewer, sessionId: number): GroupSessionRoom {
  const { s, manage } = sessionAccess(db, v, sessionId);
  if (manage) throw new HttpError(400, 'You are running this session.', 'invalid');
  mustBeLive(s);
  db.prepare(`INSERT INTO group_session_attendees (session_id, user_id, status, requested_at) VALUES (?, ?, 'requested', ?)
              ON CONFLICT(session_id, user_id) DO UPDATE SET status = CASE WHEN status = 'declined' THEN 'requested' ELSE status END, requested_at = excluded.requested_at`).run(sessionId, v.user.id, nowIso());
  return getSession(db, v, sessionId);
}

export function decideAttendee(db: DB, v: Viewer, sessionId: number, userId: number, status: 'approved' | 'declined'): GroupSessionRoom {
  const { s, g, manage } = sessionAccess(db, v, sessionId);
  if (!manage) throw new HttpError(403, 'Only the facilitator admits people.', 'forbidden');
  mustBeLive(s);
  if (!db.prepare(`SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ? AND status = 'member'`).get(g.id, userId)) throw new HttpError(400, 'Only members of the group can attend.', 'invalid');
  // The facilitator can also mark someone present who is in the room but has not opened the app.
  // Whoever is let in starts with the group: on the facilitator's part, following.
  db.prepare(`INSERT INTO group_session_attendees (session_id, user_id, status, requested_at, decided_at, was_in) VALUES (?, ?, ?, ?, ?, ?)
              ON CONFLICT(session_id, user_id) DO UPDATE SET status = excluded.status, decided_at = excluded.decided_at, at_block = NULL, was_in = MAX(was_in, excluded.was_in)`).run(sessionId, userId, status, nowIso(), nowIso(), status === 'approved' ? 1 : 0);
  return getSession(db, v, sessionId);
}

/**
 * The facilitator's changes, applied in this order: title, parts, where the group is, live or ended.
 * Moving the group opens the part it lands on for good, and anyone already looking at that part is following again.
 */
export function updateSession(db: DB, v: Viewer, sessionId: number, patch: UpdateSessionBody): GroupSessionRoom {
  db.transaction(() => {
    const { s, g, blocks: stored, current: was } = running(db, v, sessionId, { live: false });
    const live = s.status === 'live';
    let blocks = stored; let current = was; let dirty = false;
    const arrive = (i: number) => { current = i; blocks[i]!.locked = false; releaseFrom(db, sessionId, blocks[i]!.id); dirty = true; };
    if (patch.flow) {
      // An ended session is a record (its poll answers hang off its parts); reopen it to change it.
      if (!live) throw new HttpError(400, ENDED, 'invalid');
      // The whole list is replaced, so it must be built on the list as it stands now. A copy from before someone
      // else (or another device) added a poll or changed a part would silently undo that.
      if (patch.flowRev !== flowRevOf(blocks)) throw new HttpError(409, 'This session’s parts changed while you were editing, so your changes were not saved. Close this and open Edit again to start from how it is now.', 'stale');
      const hereId = blocks[current]!.id;
      const next = cleanBlocks(patch.flow, { existing: blocks });
      const removed = blocks.filter((b) => !next.some((n) => n.id === b.id));
      // Answers people gave are part of the session's record: they go only when the facilitator has said so.
      const answered = removed.map((b) => ({ b, n: (db.prepare('SELECT COUNT(*) AS n FROM group_poll_answers WHERE session_id = ? AND block_id = ?').get(sessionId, b.id) as { n: number }).n })).filter((x) => x.n > 0);
      if (answered.length && !patch.deleteAnswers) {
        const { b, n } = answered[0]!;
        throw new HttpError(409, `“${b.title}” has ${n} ${n === 1 ? 'answer' : 'answers'}. Removing it deletes ${n === 1 ? 'that answer' : 'those answers'} for good.`, 'has_answers');
      }
      for (const gone of removed) {
        db.prepare('DELETE FROM group_poll_answers WHERE session_id = ? AND block_id = ?').run(sessionId, gone.id);
        releaseFrom(db, sessionId, gone.id);
      }
      const kept = blocks.findIndex((b) => b.id === hereId);
      blocks = next;
      let i = blocks.findIndex((b) => b.id === hereId);
      if (i < 0) {
        // The part the group was on is gone: step back to the nearest earlier part that is still there (the group
        // has already been through it), so nothing the facilitator has kept locked opens by accident.
        const earlier = stored.slice(0, kept).reverse().find((b) => blocks.some((n) => n.id === b.id));
        i = earlier ? blocks.findIndex((n) => n.id === earlier.id) : 0;
      }
      arrive(i);
    }
    if (live && patch.currentBlockId !== undefined) {
      const i = blocks.findIndex((b) => b.id === patch.currentBlockId);
      if (i < 0) throw new HttpError(400, NO_PART, 'invalid');
      arrive(i);
    } else if (live && patch.currentStep !== undefined) arrive(Math.max(0, Math.min(blocks.length - 1, patch.currentStep)));
    let status = s.status; let endedAt = s.ended_at;
    if (patch.status === 'ended' && live) {
      const now = nowIso();
      for (const b of blocks) {
        if (b.poll?.state === 'open') { b.poll.state = 'closed'; b.poll.closedAt = now; }
        // Whoever attended can still rate for a few days, so the wrap-up is open in the record.
        if (b.type === 'wrapup') b.locked = false;
      }
      db.prepare('UPDATE group_session_attendees SET at_block = NULL WHERE session_id = ?').run(sessionId);
      status = 'ended'; endedAt = now; dirty = true;
    } else if (patch.status === 'live' && !live) {
      if (db.prepare(`SELECT 1 FROM group_sessions WHERE group_id = ? AND status = 'live'`).get(g.id)) throw new HttpError(400, 'Another session for this group is already running.', 'invalid');
      status = 'live'; endedAt = null;
    }
    // Parts are written back only when something about them changed, so an old session's stored flow stays as it was.
    if (dirty) saveBlocks(db, sessionId, blocks, current);
    db.prepare('UPDATE group_sessions SET title = COALESCE(?, title), status = ?, ended_at = ? WHERE id = ?').run(patch.title?.trim() || null, status, endedAt, sessionId);
  })();
  return getSession(db, v, sessionId);
}

/** An attendee opens another open part (and stops following), or comes back to the group (`null`, or the group's part). */
export function setPosition(db: DB, v: Viewer, sessionId: number, blockId: string | null): GroupSessionRoom {
  db.transaction(() => {
    const { s, blocks, current } = attending(db, v, sessionId);
    mustBeLive(s);
    let at: string | null = null;
    if (blockId != null && blockId !== blocks[current]!.id) {
      const b = blocks.find((x) => x.id === blockId);
      if (!b) throw new HttpError(400, NO_PART, 'invalid');
      if (b.locked) throw locked();
      at = b.id;
    }
    db.prepare('UPDATE group_session_attendees SET at_block = ? WHERE session_id = ? AND user_id = ?').run(at, sessionId, v.user.id);
  })();
  return getSession(db, v, sessionId);
}

/** "Bring everyone here" / "Bring here": people who were looking around follow again, and are told so. */
export function bringToGroup(db: DB, v: Viewer, sessionId: number, userId?: number): GroupSessionRoom {
  db.transaction(() => {
    running(db, v, sessionId, { live: true });
    if (userId != null && !db.prepare(`SELECT 1 FROM group_session_attendees WHERE session_id = ? AND user_id = ? AND status = 'approved'`).get(sessionId, userId)) throw new HttpError(400, 'That person is not in the session.', 'invalid');
    db.prepare(`UPDATE group_session_attendees SET at_block = NULL, brought_seq = brought_seq + 1 WHERE session_id = ? AND status = 'approved' AND at_block IS NOT NULL AND (? IS NULL OR user_id = ?)`).run(sessionId, userId ?? null, userId ?? null);
  })();
  return getSession(db, v, sessionId);
}

export function lockBlock(db: DB, v: Viewer, sessionId: number, blockId: string, lock: boolean): GroupSessionRoom {
  db.transaction(() => {
    const { blocks, current } = running(db, v, sessionId, { live: true });
    const i = findBlock(blocks, blockId);
    if (lock && i === current) throw new HttpError(400, 'The part the group is on is always open.', 'invalid');
    if (blocks[i]!.locked === lock) return;
    blocks[i]!.locked = lock;
    saveBlocks(db, sessionId, blocks, current);
    if (lock) releaseFrom(db, sessionId, blockId);
  })();
  return getSession(db, v, sessionId);
}

/** Open, close, or clear a poll. An action that does not fit the poll's state changes nothing. */
export function pollAction(db: DB, v: Viewer, sessionId: number, blockId: string, action: 'open' | 'close' | 'reset' | 'hide'): GroupSessionRoom {
  db.transaction(() => {
    const { blocks, current } = running(db, v, sessionId, { live: true });
    const b = blocks[findBlock(blocks, blockId)]!;
    if (!b.poll) throw new HttpError(400, 'That part is not a poll.', 'invalid');
    const now = nowIso();
    if (action === 'open' && b.poll.state !== 'open') { b.poll.state = 'open'; b.poll.openedAt ??= now; b.poll.closedAt = null; b.locked = false; }
    else if (action === 'close' && b.poll.state === 'open') { b.poll.state = 'closed'; b.poll.closedAt = now; }
    // Showing fewer people than was promised is always safe, so results can be hidden from the room at any time.
    // The other direction would break the promise made before people answered, and stays frozen.
    else if (action === 'hide' && b.poll.showResults !== 'never') b.poll.showResults = 'never';
    else if (action === 'reset') { db.prepare('DELETE FROM group_poll_answers WHERE session_id = ? AND block_id = ?').run(sessionId, blockId); b.poll.state = 'ready'; b.poll.openedAt = null; b.poll.closedAt = null; }
    else return;
    saveBlocks(db, sessionId, blocks, current);
  })();
  return getSession(db, v, sessionId);
}

/** The poll an attendee may answer right now: in a live session, on a part open to them, while the poll is open. */
function openPoll(db: DB, v: Viewer, sessionId: number, blockId: string) {
  const { s, blocks, current } = attending(db, v, sessionId);
  mustBeLive(s);
  const i = findBlock(blocks, blockId);
  const b = blocks[i]!;
  if (!b.poll) throw new HttpError(400, 'That part is not a poll.', 'invalid');
  if (b.locked && i !== current) throw locked();
  if (b.poll.state !== 'open') throw new HttpError(400, 'This poll isn’t open right now.', 'poll_closed');
  return b.poll;
}

function cleanAnswer(poll: NonNullable<StoredBlock['poll']>, value: unknown): PollAnswerValue {
  const invalid = (m: string) => new HttpError(400, m, 'invalid');
  const ids = new Set(poll.options.map((o) => o.id));
  if (poll.kind === 'single') {
    if (typeof value !== 'string' || !ids.has(value)) throw invalid('Choose one of the answers.');
    return value;
  }
  if (poll.kind === 'multi') {
    if (!Array.isArray(value) || value.length === 0) throw invalid('Choose at least one answer.');
    if (value.some((x) => typeof x !== 'string' || !ids.has(x)) || new Set(value).size !== value.length) throw invalid('Choose one of the answers.');
    // Stored in the poll's own order, so the stored value says nothing about the order of tapping.
    return poll.options.map((o) => o.id).filter((id) => value.includes(id));
  }
  if (poll.kind === 'scale') {
    // One decimal at most, like every rating (DECISIONS #178).
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 10) throw invalid('Choose a number from 0 to 10.');
    if (!hasAtMostOneDecimal(value)) throw invalid(ONE_DECIMAL_MESSAGE);
    return roundScore(value);
  }
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw invalid('Write a few words first.');
  if ([...text].length > 140) throw invalid('Keep it to 140 characters.');
  return text;
}

/** One answer per person: sending again replaces it, for as long as the poll is open. */
export function answerPoll(db: DB, v: Viewer, sessionId: number, blockId: string, value: unknown): GroupSessionRoom {
  db.transaction(() => {
    const clean = cleanAnswer(openPoll(db, v, sessionId, blockId), value);
    const now = nowIso();
    db.prepare(`INSERT INTO group_poll_answers (session_id, block_id, user_id, value, answered_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(session_id, block_id, user_id) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).run(sessionId, blockId, v.user.id, JSON.stringify(clean), now, now);
  })();
  return getSession(db, v, sessionId);
}

export function clearAnswer(db: DB, v: Viewer, sessionId: number, blockId: string): GroupSessionRoom {
  db.transaction(() => {
    openPoll(db, v, sessionId, blockId);
    db.prepare('DELETE FROM group_poll_answers WHERE session_id = ? AND block_id = ? AND user_id = ?').run(sessionId, blockId, v.user.id);
  })();
  return getSession(db, v, sessionId);
}

/** A poll asked on the spot: added after the part the group is on, the group moves to it, and it is open at once. */
export function quickPoll(db: DB, v: Viewer, sessionId: number, body: QuickPollBody): GroupSessionRoom {
  db.transaction(() => {
    const { blocks, current } = running(db, v, sessionId, { live: true });
    if (blocks.length >= MAX_BLOCKS) throw new HttpError(400, `A plan can have up to ${MAX_BLOCKS} parts.`, 'invalid');
    // Cleaned together with the session's ids, so the new part cannot take the id of one that is there.
    const made = cleanBlocks([{ type: 'poll', title: body.title, body: body.body, startsLocked: false, poll: body.poll }], { existing: blocks })[0]!;
    made.locked = false;
    made.poll = { ...made.poll!, state: 'open', openedAt: nowIso(), closedAt: null };
    blocks.splice(current + 1, 0, made);
    saveBlocks(db, sessionId, blocks, current + 1);
  })();
  return getSession(db, v, sessionId);
}

/** Keep what was run: as a new plan, over the plan it started from, or as the group's usual plan. Answers and attendance are never copied. */
export function savePlan(db: DB, v: Viewer, sessionId: number, body: SavePlanBody): SavePlanResult {
  const plan = db.transaction(() => {
    const { s, g, blocks } = running(db, v, sessionId, { live: false });
    const parts = blocks.map(toPlanBlock);
    if (body.target === 'group') {
      db.prepare('UPDATE groups SET flow = ? WHERE id = ?').run(JSON.stringify(parts), g.id);
      return null;
    }
    if (body.target === 'source') {
      const saved = s.plan_id != null ? replacePlanBlocks(db, v, s.plan_id, parts) : null;
      if (!saved) throw new HttpError(400, 'That plan is no longer in your library.', 'invalid');
      return saved;
    }
    // The session keeps pointing at the plan it was started from; the new plan is only a copy of what was run.
    return insertPlan(db, v, (body.name?.trim() || s.plan_name || s.title).slice(0, 120), '', parts);
  })();
  return { plan: plan ? { id: plan.id, name: plan.name, description: plan.description, parts: plan.parts, polls: plan.polls, updatedAt: plan.updatedAt } : null, session: getSession(db, v, sessionId) };
}

/** The part of this type, if the session has one, and whether it is open to attendees right now. */
function partFor(db: DB, v: Viewer, sessionId: number, type: 'checkin' | 'wrapup') {
  const { s, blocks, current } = attending(db, v, sessionId);
  const i = blocks.findIndex((b) => b.type === type);
  if (i < 0) throw new HttpError(400, type === 'checkin' ? 'This session has no check-in.' : 'This session has no wrap-up.', 'invalid');
  // After the session the record is settled: whoever attended may still rate for a few days.
  if (s.status === 'live' && blocks[i]!.locked && i !== current) throw locked();
  return s;
}

/** The dreamer tells the room they have done their check-in. What they rated stays in their own record. */
export function markCheckedIn(db: DB, v: Viewer, sessionId: number): GroupSessionRoom {
  partFor(db, v, sessionId, 'checkin');
  db.prepare('UPDATE group_session_attendees SET checked_in_at = COALESCE(checked_in_at, ?) WHERE session_id = ? AND user_id = ?').run(nowIso(), sessionId, v.user.id);
  return getSession(db, v, sessionId);
}

/** Wrap-up: how valuable was the session, 0–10. Can be added or changed until a few days after the session ends. */
export function rateSession(db: DB, v: Viewer, sessionId: number, value: number, comment: string): GroupSessionRoom {
  const s = partFor(db, v, sessionId, 'wrapup');
  if (!Number.isFinite(value) || value < 0 || value > 10) throw new HttpError(400, 'Choose a number from 0 to 10.', 'invalid');
  if (!hasAtMostOneDecimal(value)) throw new HttpError(400, ONE_DECIMAL_MESSAGE, 'invalid');
  value = roundScore(value);
  if (!ratingOpen(s)) throw new HttpError(400, 'Ratings for this session are closed.', 'invalid');
  db.prepare('UPDATE group_session_attendees SET rating = ?, rating_comment = ?, rated_at = ? WHERE session_id = ? AND user_id = ?').run(value, comment.trim().slice(0, 1000), nowIso(), sessionId, v.user.id);
  return getSession(db, v, sessionId);
}
