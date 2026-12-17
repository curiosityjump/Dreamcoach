/**
 * Orgs, people, invite links and surveys.
 *
 * Everything here is scoped to the viewer's realm: a sample-data Director manages sample data only,
 * a real Director manages real people only. Nothing in this file reads dreamer entries, so the
 * privacy layer (privacy.ts / queries.ts) is not involved.
 */
import crypto from 'node:crypto';
import type { DB } from './db.ts';
import { nowIso } from './db.ts';
import { HAS_VIEW, hashPassword, initials, parseViews, type Viewer } from './auth.ts';
import { HttpError } from './commands.ts';
import { assertNotLastAdmin } from './access.ts';
import { ALWAYS_REAL, REAL, includingDummies } from './dummySql.ts';
import { dayOfInstant } from '../shared/zone.ts';
import { nextCountPeriods, type CountPeriod } from '../shared/credits.ts';
import type {
  InviteLink, InvitePreview, MySurvey, MySurveyDetail, OrgRef, OrgSummary, Person, Role, SurveyAnswerValue, SurveyDetail,
  SurveyComparePoint, SurveyComparison, SurveyQuestion, SurveyQuestionInput, SurveyQuestionResult, SurveyResponse, SurveyResults, SurveySettings, SurveySummary,
} from '../shared/types.ts';

const demoFlag = (v: Viewer) => (v.isDemo ? 1 : 0);
const ROLES: Role[] = ['dreamer', 'coach', 'director', 'admin'];
const cleanViews = (views: Role[]) => ROLES.filter((r) => views.includes(r));

/* ---------- Bootstrap ---------- */

/** The (legacy) dream slot labels every program row carries. */
export const PROGRAM_SLOT_LABELS = ['6–12 month dream', 'Program dream', '3–5 year dream', 'Lifetime dream'];
export const PROGRAM_SLOT_GUIDANCE = [
  'A dream you hope to accomplish in roughly 6–12 months.',
  'A dream you intend to live out during the program.',
  'A larger dream on a 3–5 year horizon.',
  'A significant lifetime dream.',
];

/** The program real dreamers join. Created on first need. */
export function ensureProgram(db: DB, isDemo: boolean): number {
  const row = db.prepare('SELECT id FROM programs WHERE is_demo = ? ORDER BY id LIMIT 1').get(isDemo ? 1 : 0) as { id: number } | undefined;
  if (row) return row.id;
  const start = new Date();
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 10, start.getUTCDate()));
  return Number(
    db
      .prepare('INSERT INTO programs (name, description, slot_labels, slot_guidance, starts_on, ends_on, is_demo) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(
        'Dream Program',
        'Dream Coaching: regular one-on-ones, your Dream Journal, and the CARE framework.',
        JSON.stringify(PROGRAM_SLOT_LABELS),
        JSON.stringify(PROGRAM_SLOT_GUIDANCE),
        start.toISOString().slice(0, 10),
        end.toISOString().slice(0, 10),
        isDemo ? 1 : 0,
      ).lastInsertRowid,
  );
}

/**
 * Creates the first real Admin (who is also a Director) from DC_ADMIN_EMAIL / DC_ADMIN_PASSWORD (and optional DC_ADMIN_NAME)
 * when that email has no account yet. Returns the email when an account exists or was created.
 */
export function ensureAdmin(db: DB): string | null {
  const email = process.env.DC_ADMIN_EMAIL?.trim();
  const password = process.env.DC_ADMIN_PASSWORD;
  ensureProgram(db, false);
  if (!email || !password) return null;
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (!existing) {
    db.prepare(`INSERT INTO users (email, password_hash, name, role, created_at, views, is_demo) VALUES (?, ?, ?, 'director', ?, '["director","admin"]', 0)`)
      .run(email, hashPassword(password), process.env.DC_ADMIN_NAME?.trim() || 'Director', nowIso());
  }
  return email;
}

/**
 * A dreamer profile. The Dream Journal starts empty: the dreamer (or their coach) adds dreams as they come.
 * A new profile is also enrolled in its program (credits off), like every dreamer the Dream Credits migration found:
 * being in a program is what shows the program's name and schedule. `programId` defaults to the realm's first program.
 */
export function ensureDreamerProfile(db: DB, userId: number, isDemo: boolean, coachUserId: number | null = null, programId?: number): number {
  const existing = db.prepare('SELECT id FROM dreamers WHERE user_id = ?').get(userId) as { id: number } | undefined;
  if (existing) return existing.id;
  const program = programId ?? ensureProgram(db, isDemo);
  const now = nowIso();
  const today = dayOfInstant(now);
  const id = Number(
    db.prepare(`INSERT INTO dreamers (user_id, coach_user_id, program_id, status, joined_on, about) VALUES (?, ?, ?, 'active', ?, NULL)`).run(userId, coachUserId, program, now.slice(0, 10)).lastInsertRowid,
  );
  if (!db.prepare(`SELECT 1 FROM program_enrollments WHERE user_id = ? AND program_id = ? AND status = 'enrolled'`).get(userId, program)) {
    db.prepare(`INSERT INTO program_enrollments (user_id, program_id, status, started_on, created_at, updated_at) VALUES (?, ?, 'enrolled', ?, ?, ?)`).run(userId, program, today, now, now);
  }
  return id;
}

/* ---------- Orgs ---------- */

function orgRow(db: DB, viewer: Viewer, orgId: number) {
  const row = db.prepare('SELECT id, name, archived_at, created_at FROM orgs WHERE id = ? AND is_demo = ?').get(orgId, demoFlag(viewer)) as
    | { id: number; name: string; archived_at: string | null; created_at: string }
    | undefined;
  if (!row) throw new HttpError(404, 'Org not found.', 'not_found');
  return row;
}

/** Each org's counts are figures: real people only, unless dummy data is included (#189). */
export function listOrgs(db: DB, viewer: Viewer): OrgSummary[] {
  const rows = db
    .prepare(
      `SELECT o.id, o.name, o.archived_at, o.created_at,
              (SELECT COUNT(*) FROM org_members m JOIN users u ON u.id = m.user_id WHERE m.org_id = o.id AND ${REAL('u')}) AS members,
              (SELECT COUNT(*) FROM org_members m JOIN dreamers d ON d.user_id = m.user_id JOIN users u ON u.id = m.user_id WHERE m.org_id = o.id AND ${REAL('u')}) AS dreamers,
              (SELECT COUNT(*) FROM org_members m JOIN users u ON u.id = m.user_id WHERE m.org_id = o.id AND ${HAS_VIEW('u', 'coach')} AND ${REAL('u')}) AS coaches,
              (SELECT COUNT(*) FROM invite_links l WHERE l.org_id = o.id AND l.active = 1) AS links
       FROM orgs o WHERE o.is_demo = ? ORDER BY o.archived_at IS NOT NULL, o.name COLLATE NOCASE`,
    )
    .all(demoFlag(viewer)) as { id: number; name: string; archived_at: string | null; created_at: string; members: number; dreamers: number; coaches: number; links: number }[];
  return rows.map((r) => ({ id: r.id, name: r.name, archivedAt: r.archived_at, createdAt: r.created_at, members: r.members, dreamers: r.dreamers, coaches: r.coaches, activeLinks: r.links }));
}

export function createOrg(db: DB, viewer: Viewer, name: string): OrgSummary {
  const clean = name.trim();
  if (!clean) throw new HttpError(400, 'Give the org a name.', 'invalid');
  const dup = db.prepare('SELECT 1 FROM orgs WHERE name = ? COLLATE NOCASE AND is_demo = ?').get(clean, demoFlag(viewer));
  if (dup) throw new HttpError(409, 'There is already an org with that name.', 'conflict');
  const id = Number(db.prepare('INSERT INTO orgs (name, is_demo, created_at) VALUES (?, ?, ?)').run(clean, demoFlag(viewer), nowIso()).lastInsertRowid);
  return listOrgs(db, viewer).find((o) => o.id === id)!;
}

export function updateOrg(db: DB, viewer: Viewer, orgId: number, patch: { name?: string; archived?: boolean }): OrgSummary {
  const row = orgRow(db, viewer, orgId);
  const name = patch.name?.trim();
  if (patch.name !== undefined && !name) throw new HttpError(400, 'Give the org a name.', 'invalid');
  if (name && db.prepare('SELECT 1 FROM orgs WHERE name = ? COLLATE NOCASE AND is_demo = ? AND id <> ?').get(name, demoFlag(viewer), orgId)) throw new HttpError(409, 'There is already an org with that name.', 'conflict');
  const archivedAt = patch.archived === undefined ? row.archived_at : patch.archived ? (row.archived_at ?? nowIso()) : null;
  db.prepare('UPDATE orgs SET name = COALESCE(?, name), archived_at = ? WHERE id = ?').run(name ?? null, archivedAt, orgId);
  return listOrgs(db, viewer).find((o) => o.id === orgId)!;
}

export function orgsOf(db: DB, userId: number): OrgRef[] {
  return db.prepare('SELECT o.id, o.name FROM org_members m JOIN orgs o ON o.id = m.org_id WHERE m.user_id = ? ORDER BY o.name COLLATE NOCASE').all(userId) as OrgRef[];
}

/* ---------- People ---------- */

interface UserRow { id: number; name: string; email: string; role: string; views: string; created_at: string; is_dummy?: number }

function toPerson(db: DB, u: UserRow): Person {
  const d = db.prepare('SELECT d.id, c.name AS coach, d.coach_user_id AS coachId FROM dreamers d LEFT JOIN users c ON c.id = d.coach_user_id WHERE d.user_id = ?').get(u.id) as { id: number; coach: string | null; coachId: number | null } | undefined;
  const views = parseViews(u.views, u.role as Role);
  return {
    id: u.id, name: u.name, email: u.email, initials: initials(u.name), views,
    landingView: views.includes(u.role as Role) ? (u.role as Role) : views[0]!,
    orgs: orgsOf(db, u.id), dreamerId: d?.id ?? null, coachName: d?.coach ?? null, coachUserId: d?.coachId ?? null, createdAt: u.created_at,
    ...(u.is_dummy ? { isDummy: true } : {}),
  };
}

export function listPeople(db: DB, viewer: Viewer, orgId: number | null = null): Person[] {
  const rows = db
    .prepare(
      `SELECT u.id, u.name, u.email, u.role, u.views, u.created_at, u.is_dummy FROM users u
       WHERE u.is_demo = ? ${orgId != null ? 'AND EXISTS (SELECT 1 FROM org_members m WHERE m.user_id = u.id AND m.org_id = ?)' : ''}
       ORDER BY u.name COLLATE NOCASE`,
    )
    .all(...(orgId != null ? [demoFlag(viewer), orgId] : [demoFlag(viewer)])) as UserRow[];
  return rows.map((u) => toPerson(db, u));
}

function personRow(db: DB, viewer: Viewer, userId: number): UserRow {
  const u = db.prepare('SELECT id, name, email, role, views, created_at, is_dummy FROM users WHERE id = ? AND is_demo = ?').get(userId, demoFlag(viewer)) as UserRow | undefined;
  if (!u) throw new HttpError(404, 'Person not found.', 'not_found');
  return u;
}

export function updatePerson(
  db: DB,
  viewer: Viewer,
  userId: number,
  patch: { name?: string; views?: Role[]; landingView?: Role; orgIds?: number[]; password?: string; coachUserId?: number | null },
): Person {
  const u = personRow(db, viewer, userId);
  const current = parseViews(u.views, u.role as Role);
  const views = patch.views ? cleanViews(patch.views) : current;
  if (!views.length) throw new HttpError(400, 'Everyone needs at least one view.', 'invalid');
  if (current.includes('director') && !views.includes('director')) {
    if (userId === viewer.user.id) throw new HttpError(400, 'You cannot remove your own Director view.', 'invalid');
    const others = db.prepare(`SELECT COUNT(*) AS n FROM users u WHERE u.is_demo = ? AND u.id <> ? AND ${HAS_VIEW('u', 'director')}`).get(demoFlag(viewer), userId) as { n: number };
    if (!others.n) throw new HttpError(400, 'At least one person must keep the Director view.', 'invalid');
  }
  if (current.includes('admin') && !views.includes('admin')) assertNotLastAdmin(db, userId);
  // A dummy account (#188) is never an Admin: it is made up for practice, and its password was shown on screen.
  if (u.is_dummy && views.includes('admin') && !current.includes('admin')) throw new HttpError(400, 'A dummy account cannot have the Admin view.', 'invalid');
  // The stored landing view is one of dreamer / coach / director; Admin is reached from the account menu,
  // and is where an Admin-only account lands because it has nowhere else to go.
  if (patch.landingView === 'admin' && views.some((v) => v !== 'admin')) throw new HttpError(400, 'Admin cannot be the landing view. Choose another; Admin is one tap away in the account menu.', 'invalid');
  if (patch.coachUserId !== undefined && !views.includes('dreamer')) throw new HttpError(400, 'Only dreamers have a coach.', 'invalid');
  if (patch.coachUserId != null) checkCoach(db, viewer, patch.coachUserId);
  let landing = patch.landingView ?? (u.role as Role);
  if (patch.landingView && !views.includes(patch.landingView)) throw new HttpError(400, 'The landing view must be one of the enabled views.', 'invalid');
  if (!views.includes(landing)) landing = views.includes('dreamer') ? 'dreamer' : views[0]!;
  const name = patch.name?.trim();
  if (patch.name !== undefined && !name) throw new HttpError(400, 'A name is required.', 'invalid');
  if (patch.password !== undefined && patch.password.length < 8) throw new HttpError(400, 'Use at least 8 characters for the password.', 'invalid');
  db.transaction(() => {
    db.prepare('UPDATE users SET name = COALESCE(?, name), views = ?, role = ?, password_hash = COALESCE(?, password_hash) WHERE id = ?')
      .run(name ?? null, JSON.stringify(views), landing === 'admin' ? u.role : landing, patch.password ? hashPassword(patch.password) : null, userId);
    if (patch.password) db.prepare('DELETE FROM auth_sessions WHERE user_id = ? AND token <> ?').run(userId, viewer.token);
    // Losing the Admin view ends any "Confirm it's you" on every session, so giving the view back later never revives it.
    if (current.includes('admin') && !views.includes('admin')) db.prepare('UPDATE auth_sessions SET elevated_until = NULL WHERE user_id = ?').run(userId);
    if (views.includes('dreamer')) ensureDreamerProfile(db, userId, viewer.isDemo);
    if (patch.coachUserId !== undefined) db.prepare('UPDATE dreamers SET coach_user_id = ? WHERE user_id = ?').run(patch.coachUserId, userId);
    // Someone who can no longer coach keeps no dreamers assigned.
    if (!views.includes('coach') && !views.includes('director')) db.prepare('UPDATE dreamers SET coach_user_id = NULL WHERE coach_user_id = ?').run(userId);
    if (patch.orgIds) {
      const wanted = [...new Set(patch.orgIds)];
      for (const id of wanted) orgRow(db, viewer, id);
      db.prepare('DELETE FROM org_members WHERE user_id = ?').run(userId);
      const ins = db.prepare('INSERT INTO org_members (org_id, user_id, created_at) VALUES (?, ?, ?)');
      for (const id of wanted) ins.run(id, userId, nowIso());
    }
    enrollInOpenSurveys(db, userId);
  })();
  return toPerson(db, personRow(db, viewer, userId));
}

/* ---------- Add account (Admin) ---------- */

/** Letters and digits that cannot be mistaken for each other when read aloud or copied by hand (no 0/o, 1/l/i). */
const READABLE = 'abcdefghjkmnpqrstuvwxyz23456789';
/** A strong, readable password: three groups of four, about 59 bits (e.g. "k7qm-x4tp-9wcz"). Never stored or logged. */
export function generatePassword(): string {
  const group = () => Array.from({ length: 4 }, () => READABLE[crypto.randomInt(READABLE.length)]).join('');
  return `${group()}-${group()}-${group()}`;
}

export interface NewAccountInput { name: string; email: string; password: string; views: Role[]; orgIds?: number[]; coachUserId?: number | null }

/**
 * An Admin creates an account directly (People › Add account, and the Admin assistant). Same rules as an invite
 * sign-up: it joins the Admin's own realm, gets a dreamer profile when it has the Dreamer view, and is enrolled in
 * open surveys meant for newcomers. Route guards make sure only the Admin view reaches this.
 */
/** Addresses reserved for examples (RFC 2606 / 6761) and the sample's own domain: never a real person's inbox. */
export const isExampleEmail = (email: string) =>
  /@(?:[a-z0-9-]+\.)*(?:example\.(?:com|org|net)|dreamcoach\.demo)$|\.(?:test|example|invalid|localhost|demo)$/i.test(email);

/** `dummy`: a dummy account (owner decision #188), marked before it is enrolled anywhere, so it is never counted. */
export function createAccount(db: DB, viewer: Viewer, input: NewAccountInput, opts: { dummy?: boolean } = {}): Person {
  const name = input.name.trim();
  const email = input.email.trim().toLowerCase();
  const views = cleanViews(input.views);
  if (!name) throw new HttpError(400, 'A name is required.', 'invalid');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) throw new HttpError(400, 'Enter a valid email address.', 'invalid');
  if (input.password.length < 8) throw new HttpError(400, 'Use at least 8 characters for the password.', 'invalid');
  if (!views.length) throw new HttpError(400, 'Choose at least one view.', 'invalid');
  if (input.coachUserId != null && !views.includes('dreamer')) throw new HttpError(400, 'Only dreamers have a coach.', 'invalid');
  checkCoach(db, viewer, input.coachUserId);
  const orgIds = [...new Set(input.orgIds ?? [])];
  for (const id of orgIds) orgRow(db, viewer, id);
  // The sample (demo) realm's password is public. New accounts there use example addresses only, so the sample never
  // holds a real person's email and cannot be used to check whether a real account exists (emails are unique across realms).
  if (viewer.isDemo && !isExampleEmail(email)) {
    throw new HttpError(400, 'In the sample data, new accounts use example addresses only, such as name@example.org or anything ending in .test or .demo.', 'demo_email');
  }
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) throw new HttpError(409, 'There is already an account with that email.', 'email_taken');
  // The stored landing view is one of dreamer / coach / director; an Admin-only account lands in Admin (see loadViewer).
  const landing: Role = views.includes('dreamer') ? 'dreamer' : views.includes('coach') ? 'coach' : 'director';
  const userId = db.transaction(() => {
    const now = nowIso();
    const id = Number(db.prepare('INSERT INTO users (email, password_hash, name, role, created_at, views, is_demo, is_dummy) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(email, hashPassword(input.password), name, landing, now, JSON.stringify(views), demoFlag(viewer), opts.dummy ? 1 : 0).lastInsertRowid);
    const ins = db.prepare('INSERT INTO org_members (org_id, user_id, created_at) VALUES (?, ?, ?)');
    for (const orgId of orgIds) ins.run(orgId, id, now);
    if (views.includes('dreamer')) ensureDreamerProfile(db, id, viewer.isDemo, input.coachUserId ?? null);
    enrollInOpenSurveys(db, id);
    return id;
  })();
  return toPerson(db, personRow(db, viewer, userId));
}

/* ---------- Invite links ---------- */

interface LinkRow {
  id: number; token: string; org_id: number; org_name: string; org_archived: string | null; label: string; views: string;
  coach_user_id: number | null; coach_name: string | null; active: number; max_uses: number | null; expires_at: string | null; uses: number; created_at: string;
}
const LINK_SELECT = `
  SELECT l.id, l.token, l.org_id, o.name AS org_name, o.archived_at AS org_archived, l.label, l.views, l.coach_user_id, c.name AS coach_name,
         l.active, l.max_uses, l.expires_at, l.uses, l.created_at
  FROM invite_links l JOIN orgs o ON o.id = l.org_id LEFT JOIN users c ON c.id = l.coach_user_id`;

function blocked(r: LinkRow): InviteLink['blockedReason'] {
  if (!r.active) return 'inactive';
  if (r.org_archived) return 'org_archived';
  if (r.expires_at && Date.parse(r.expires_at) <= Date.now()) return 'expired';
  if (r.max_uses != null && r.uses >= r.max_uses) return 'used_up';
  return null;
}
function toLink(r: LinkRow): InviteLink {
  return {
    id: r.id, token: r.token, org: { id: r.org_id, name: r.org_name }, label: r.label, views: parseViews(r.views, 'dreamer'),
    coach: r.coach_user_id ? { id: r.coach_user_id, name: r.coach_name ?? '' } : null,
    active: !!r.active, maxUses: r.max_uses, expiresAt: r.expires_at, uses: r.uses, createdAt: r.created_at, blockedReason: blocked(r),
  };
}
const newToken = () => crypto.randomBytes(9).toString('base64url');

export function listLinks(db: DB, viewer: Viewer, orgId: number | null = null): InviteLink[] {
  const rows = db
    .prepare(`${LINK_SELECT} WHERE o.is_demo = ? ${orgId != null ? 'AND l.org_id = ?' : ''} ORDER BY o.name COLLATE NOCASE, l.created_at`)
    .all(...(orgId != null ? [demoFlag(viewer), orgId] : [demoFlag(viewer)])) as LinkRow[];
  return rows.map(toLink);
}

function linkRow(db: DB, viewer: Viewer, id: number): LinkRow {
  const r = db.prepare(`${LINK_SELECT} WHERE l.id = ? AND o.is_demo = ?`).get(id, demoFlag(viewer)) as LinkRow | undefined;
  if (!r) throw new HttpError(404, 'Invite link not found.', 'not_found');
  return r;
}

function checkCoach(db: DB, viewer: Viewer, coachUserId: number | null | undefined) {
  if (coachUserId == null) return;
  const ok = db.prepare(`SELECT 1 FROM users u WHERE u.id = ? AND u.is_demo = ? AND (${HAS_VIEW('u', 'coach')} OR ${HAS_VIEW('u', 'director')})`).get(coachUserId, demoFlag(viewer));
  if (!ok) throw new HttpError(400, 'Unknown coach.', 'invalid');
}

export interface LinkInput { orgId?: number; label?: string; views?: Role[]; coachUserId?: number | null; active?: boolean; maxUses?: number | null; expiresAt?: string | null; regenerate?: boolean }

export function createLink(db: DB, viewer: Viewer, input: LinkInput): InviteLink {
  if (input.orgId == null) throw new HttpError(400, 'Choose an org for the link.', 'invalid');
  orgRow(db, viewer, input.orgId);
  const views = cleanViews(input.views ?? ['dreamer']);
  if (!views.length) throw new HttpError(400, 'Choose at least one view for the link.', 'invalid');
  checkCoach(db, viewer, input.coachUserId);
  const now = nowIso();
  const id = Number(
    db.prepare('INSERT INTO invite_links (token, org_id, label, views, coach_user_id, active, max_uses, expires_at, uses, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)')
      .run(newToken(), input.orgId, input.label?.trim() ?? '', JSON.stringify(views), input.coachUserId ?? null, input.active === false ? 0 : 1, input.maxUses ?? null, input.expiresAt ?? null, viewer.user.id, now, now).lastInsertRowid,
  );
  return toLink(linkRow(db, viewer, id));
}

export function updateLink(db: DB, viewer: Viewer, id: number, input: LinkInput): InviteLink {
  const r = linkRow(db, viewer, id);
  if (input.orgId != null) orgRow(db, viewer, input.orgId);
  const views = input.views ? cleanViews(input.views) : null;
  if (views && !views.length) throw new HttpError(400, 'Choose at least one view for the link.', 'invalid');
  if (input.coachUserId !== undefined) checkCoach(db, viewer, input.coachUserId);
  db.prepare(
    `UPDATE invite_links SET org_id = ?, label = ?, views = ?, coach_user_id = ?, active = ?, max_uses = ?, expires_at = ?, token = ?, updated_at = ? WHERE id = ?`,
  ).run(
    input.orgId ?? r.org_id,
    input.label !== undefined ? input.label.trim() : r.label,
    views ? JSON.stringify(views) : r.views,
    input.coachUserId !== undefined ? input.coachUserId : r.coach_user_id,
    input.active !== undefined ? (input.active ? 1 : 0) : r.active,
    input.maxUses !== undefined ? input.maxUses : r.max_uses,
    input.expiresAt !== undefined ? input.expiresAt : r.expires_at,
    input.regenerate ? newToken() : r.token,
    nowIso(),
    id,
  );
  return toLink(linkRow(db, viewer, id));
}

export function deleteLink(db: DB, viewer: Viewer, id: number): void {
  linkRow(db, viewer, id);
  db.prepare('DELETE FROM invite_links WHERE id = ?').run(id);
}

function linkByToken(db: DB, token: string): (LinkRow & { is_demo: number }) | undefined {
  return db.prepare(`${LINK_SELECT.replace('l.created_at', 'l.created_at, o.is_demo')} WHERE l.token = ?`).get(token) as (LinkRow & { is_demo: number }) | undefined;
}

export function previewInvite(db: DB, token: string): InvitePreview {
  const r = linkByToken(db, token);
  if (!r) return { valid: false, reason: 'not_found', orgName: null, views: [] };
  const reason = blocked(r);
  // A link that no longer works says nothing about where it used to lead.
  return reason ? { valid: false, reason, orgName: null, views: [] } : { valid: true, reason: null, orgName: r.org_name, views: parseViews(r.views, 'dreamer') };
}

function usableLink(db: DB, token: string) {
  const r = linkByToken(db, token);
  if (!r || blocked(r)) throw new HttpError(410, 'This invite link is no longer active. Ask the person who shared it for a new one.', 'invite_closed');
  return r;
}

/** Create an account through an invite link. Returns the new user's id. */
export function acceptInvite(db: DB, token: string, input: { name: string; email: string; password: string }): number {
  const r = usableLink(db, token);
  const name = input.name.trim();
  const email = input.email.trim().toLowerCase();
  if (!name) throw new HttpError(400, 'Tell us your name.', 'invalid');
  if (input.password.length < 8) throw new HttpError(400, 'Use at least 8 characters for your password.', 'invalid');
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) throw new HttpError(409, 'There is already an account with that email. Sign in, then open this link again to join.', 'email_taken');
  const views = parseViews(r.views, 'dreamer');
  const landing: Role = views.includes('dreamer') ? 'dreamer' : views.includes('coach') ? 'coach' : 'director';
  return db.transaction(() => {
    const now = nowIso();
    const userId = Number(
      db.prepare('INSERT INTO users (email, password_hash, name, role, created_at, views, is_demo) VALUES (?, ?, ?, ?, ?, ?, ?)').run(email, hashPassword(input.password), name, landing, now, JSON.stringify(views), r.is_demo).lastInsertRowid,
    );
    db.prepare('INSERT INTO org_members (org_id, user_id, created_at) VALUES (?, ?, ?)').run(r.org_id, userId, now);
    if (views.includes('dreamer')) ensureDreamerProfile(db, userId, !!r.is_demo, r.coach_user_id);
    db.prepare('UPDATE invite_links SET uses = uses + 1 WHERE id = ?').run(r.id);
    enrollInOpenSurveys(db, userId);
    return userId;
  })();
}

/** A signed-in person opens an invite link: they join the org and gain the link's views. */
export function joinWithInvite(db: DB, viewer: Viewer, token: string): void {
  const r = usableLink(db, token);
  if (!!r.is_demo !== viewer.isDemo) throw new HttpError(410, 'This invite link cannot be used with this account.', 'invite_closed');
  const views = cleanViews([...viewer.views, ...parseViews(r.views, 'dreamer')]);
  db.transaction(() => {
    const now = nowIso();
    const added = db.prepare('INSERT OR IGNORE INTO org_members (org_id, user_id, created_at) VALUES (?, ?, ?)').run(r.org_id, viewer.user.id, now);
    db.prepare('UPDATE users SET views = ? WHERE id = ?').run(JSON.stringify(views), viewer.user.id);
    if (views.includes('dreamer')) {
      const had = db.prepare('SELECT 1 FROM dreamers WHERE user_id = ?').get(viewer.user.id);
      ensureDreamerProfile(db, viewer.user.id, viewer.isDemo, r.coach_user_id);
      void had;
    }
    if (added.changes) db.prepare('UPDATE invite_links SET uses = uses + 1 WHERE id = ?').run(r.id);
    enrollInOpenSurveys(db, viewer.user.id);
  })();
}

/* ---------- Surveys: building and sending (Director) ---------- */

interface SurveyRow { id: number; title: string; description: string; status: SurveySummary['status']; anonymous: number; created_at: string; sent_at: string | null; closed_at: string | null; settings: string; audience: string | null }
interface QuestionRow { id: number; type: SurveyQuestion['type']; prompt: string; options: string; low_label: string; high_label: string; required: number; qkey: string; help: string; config: string }

export const QUESTION_TYPES: SurveyQuestion['type'][] = ['section', 'short_text', 'long_text', 'single_choice', 'multi_choice', 'scale', 'stars', 'yes_no', 'number', 'date'];
const isChoice = (t: string) => t === 'single_choice' || t === 'multi_choice';

function parseSettings(json: string | null): SurveySettings {
  let o: Partial<SurveySettings> = {};
  try { o = JSON.parse(json || '{}'); } catch { /* defaults */ }
  return { allowEdit: !!o.allowEdit, onePerPage: !!o.onePerPage, thankYou: typeof o.thankYou === 'string' ? o.thankYou : '', closesAt: typeof o.closesAt === 'string' ? o.closesAt : null, autoEnroll: !!o.autoEnroll, countsForCredits: !!o.countsForCredits };
}

/** Server-kept key in surveys.settings: when a sent survey counted for Dream Credits (see nextCountPeriods). */
export const CREDIT_PERIODS_KEY = 'countsForCreditsPeriods';

/** The recorded periods a survey counted for credits, or undefined when none were recorded (it counts since sending). */
export function creditCountPeriodsOf(json: string | null): CountPeriod[] | undefined {
  try {
    const v = JSON.parse(json || '{}')[CREDIT_PERIODS_KEY];
    if (!Array.isArray(v)) return undefined;
    return v.filter((p) => p && (p.from === null || typeof p.from === 'string') && (p.to === null || typeof p.to === 'string'));
  } catch {
    return undefined;
  }
}

function toQuestion(q: QuestionRow): SurveyQuestion {
  let c: { min?: number; max?: number; allowOther?: boolean; showIf?: SurveyQuestion['showIf'] } = {};
  try { c = JSON.parse(q.config || '{}'); } catch { /* defaults */ }
  const stars = q.type === 'stars';
  return {
    id: q.id, key: q.qkey || `q${q.id}`, type: q.type, prompt: q.prompt, help: q.help, options: JSON.parse(q.options) as string[],
    allowOther: !!c.allowOther, min: stars ? 1 : (c.min ?? 0), max: stars ? 5 : (c.max ?? 10),
    lowLabel: q.low_label, highLabel: q.high_label, required: !!q.required, showIf: c.showIf ?? null,
  };
}
const questionsOf = (db: DB, surveyId: number) => (db.prepare('SELECT * FROM survey_questions WHERE survey_id = ? ORDER BY position, id').all(surveyId) as QuestionRow[]).map(toQuestion);

/** A survey past its closing time closes itself the next time anyone looks. */
function autoClose(db: DB, s: SurveyRow): SurveyRow {
  const closesAt = parseSettings(s.settings).closesAt;
  if (s.status === 'open' && closesAt && Date.parse(closesAt) <= Date.now()) {
    db.prepare(`UPDATE surveys SET status = 'closed', closed_at = ? WHERE id = ?`).run(closesAt, s.id);
    return { ...s, status: 'closed', closed_at: closesAt };
  }
  return s;
}

function toSummary(db: DB, row: SurveyRow): SurveySummary {
  const s = autoClose(db, row);
  const c = db.prepare(
    `SELECT (SELECT COUNT(*) FROM survey_questions WHERE survey_id = ? AND type <> 'section') AS q, COUNT(*) AS r, SUM(CASE WHEN r.submitted_at IS NOT NULL THEN 1 ELSE 0 END) AS a FROM survey_recipients r JOIN users u ON u.id = r.user_id WHERE r.survey_id = ? AND ${REAL('u')}`,
  ).get(s.id, s.id) as { q: number; r: number; a: number | null };
  return { id: s.id, title: s.title, description: s.description, status: s.status, anonymous: !!s.anonymous, settings: parseSettings(s.settings), questionCount: c.q, recipients: c.r, responses: c.a ?? 0, createdAt: s.created_at, sentAt: s.sent_at, closedAt: s.closed_at };
}

function surveyRow(db: DB, viewer: Viewer, id: number): SurveyRow {
  const s = db.prepare('SELECT * FROM surveys WHERE id = ? AND is_demo = ?').get(id, demoFlag(viewer)) as SurveyRow | undefined;
  if (!s) throw new HttpError(404, 'Survey not found.', 'not_found');
  return autoClose(db, s);
}

export function listSurveys(db: DB, viewer: Viewer): SurveySummary[] {
  return (db.prepare('SELECT * FROM surveys WHERE is_demo = ? ORDER BY created_at DESC, id DESC').all(demoFlag(viewer)) as SurveyRow[]).map((s) => toSummary(db, s));
}

export function getSurvey(db: DB, viewer: Viewer, id: number): SurveyDetail {
  const s = surveyRow(db, viewer, id);
  const audience = db
    .prepare(
      `SELECT r.org_id AS id, o.name, COUNT(*) AS recipients, SUM(CASE WHEN r.submitted_at IS NOT NULL THEN 1 ELSE 0 END) AS responses
       FROM survey_recipients r JOIN users u ON u.id = r.user_id LEFT JOIN orgs o ON o.id = r.org_id WHERE r.survey_id = ? AND ${REAL('u')} GROUP BY r.org_id ORDER BY o.name COLLATE NOCASE`,
    )
    .all(id) as { id: number | null; name: string | null; recipients: number; responses: number | null }[];
  return { ...toSummary(db, s), questions: questionsOf(db, id), audience: audience.map((a) => ({ org: a.id != null ? { id: a.id, name: a.name ?? '' } : null, recipients: a.recipients, responses: a.responses ?? 0 })) };
}

type CleanQuestion = Omit<SurveyQuestion, 'id'> & { id?: number };
function cleanQuestions(input: SurveyQuestionInput[]): CleanQuestion[] {
  const out: CleanQuestion[] = [];
  const seen = new Map<string, CleanQuestion>();
  input.forEach((q, i) => {
    if (!QUESTION_TYPES.includes(q.type)) throw new HttpError(400, `Question ${i + 1} has an unknown type.`, 'invalid');
    const prompt = q.prompt.trim();
    if (!prompt) throw new HttpError(400, q.type === 'section' ? 'Give each section a heading.' : `Question ${i + 1} needs its wording.`, 'invalid');
    const choice = isChoice(q.type);
    const options = choice ? [...new Set((q.options ?? []).map((o) => o.trim()).filter(Boolean))] : [];
    if (choice && options.length < 2) throw new HttpError(400, `“${prompt}” needs at least two choices.`, 'invalid');
    let min = 0, max = 10;
    if (q.type === 'scale') {
      min = q.min === 1 ? 1 : 0;
      max = Number.isInteger(q.max) && q.max! >= 3 && q.max! <= 10 ? q.max! : 10;
    } else if (q.type === 'stars') { min = 1; max = 5; }
    let key = (q.key ?? '').trim() || crypto.randomBytes(5).toString('hex');
    if (seen.has(key)) key = crypto.randomBytes(5).toString('hex');
    // A "show if" rule may only look back at an earlier choice or yes/no question.
    let showIf: SurveyQuestion['showIf'] = null;
    const src = q.showIf ? seen.get(q.showIf.key) : undefined;
    if (q.showIf && src && (isChoice(src.type) || src.type === 'yes_no')) {
      const allowed = src.type === 'yes_no' ? ['Yes', 'No'] : src.options;
      const anyOf = q.showIf.anyOf.filter((v) => allowed.includes(v));
      if (anyOf.length) showIf = { key: src.key, anyOf };
    }
    const scaleLike = q.type === 'scale';
    const clean: CleanQuestion = {
      id: q.id, key, type: q.type, prompt, help: (q.help ?? '').trim(), options, allowOther: choice && !!q.allowOther, min, max,
      lowLabel: scaleLike ? (q.lowLabel ?? '').trim() : '', highLabel: scaleLike ? (q.highLabel ?? '').trim() : '',
      required: q.type !== 'section' && !!q.required, showIf,
    };
    seen.set(key, clean);
    out.push(clean);
  });
  return out;
}

function writeQuestions(db: DB, surveyId: number, questions: CleanQuestion[]) {
  const keep = questions.map((q) => q.id).filter((x): x is number => x != null);
  const existing = (db.prepare('SELECT id FROM survey_questions WHERE survey_id = ?').all(surveyId) as { id: number }[]).map((r) => r.id);
  for (const id of existing) if (!keep.includes(id)) db.prepare('DELETE FROM survey_questions WHERE id = ?').run(id);
  questions.forEach((q, i) => {
    const config = JSON.stringify({ min: q.min, max: q.max, allowOther: q.allowOther, showIf: q.showIf });
    if (q.id != null && existing.includes(q.id)) {
      db.prepare('UPDATE survey_questions SET position = ?, type = ?, prompt = ?, options = ?, low_label = ?, high_label = ?, required = ?, qkey = ?, help = ?, config = ? WHERE id = ?')
        .run(i, q.type, q.prompt, JSON.stringify(q.options), q.lowLabel, q.highLabel, q.required ? 1 : 0, q.key, q.help, config, q.id);
    } else {
      db.prepare('INSERT INTO survey_questions (survey_id, position, type, prompt, options, low_label, high_label, required, qkey, help, config) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(surveyId, i, q.type, q.prompt, JSON.stringify(q.options), q.lowLabel, q.highLabel, q.required ? 1 : 0, q.key, q.help, config);
    }
  });
}

export interface SurveyInput { title?: string; description?: string; anonymous?: boolean; questions?: SurveyQuestionInput[]; status?: 'open' | 'closed'; settings?: Partial<SurveySettings> }

function mergeSettings(current: SurveySettings, patch: Partial<SurveySettings> | undefined): SurveySettings {
  if (!patch) return current;
  const next = { ...current, ...patch };
  if (next.closesAt && Number.isNaN(Date.parse(next.closesAt))) throw new HttpError(400, 'That closing date is not valid.', 'invalid');
  next.thankYou = (next.thankYou ?? '').trim().slice(0, 1000);
  return next;
}

export function createSurvey(db: DB, viewer: Viewer, input: SurveyInput): SurveyDetail {
  const title = input.title?.trim();
  if (!title) throw new HttpError(400, 'Give the survey a title.', 'invalid');
  const questions = cleanQuestions(input.questions ?? []);
  const settings = mergeSettings(parseSettings(null), input.settings);
  const now = nowIso();
  const id = db.transaction(() => {
    const sid = Number(
      db.prepare(`INSERT INTO surveys (title, description, status, anonymous, is_demo, created_by, created_at, updated_at, settings) VALUES (?, ?, 'draft', ?, ?, ?, ?, ?, ?)`)
        .run(title, input.description?.trim() ?? '', input.anonymous ? 1 : 0, demoFlag(viewer), viewer.user.id, now, now, JSON.stringify(settings)).lastInsertRowid,
    );
    writeQuestions(db, sid, questions);
    return sid;
  })();
  return getSurvey(db, viewer, id);
}

export function updateSurvey(db: DB, viewer: Viewer, id: number, input: SurveyInput): SurveyDetail {
  const s = surveyRow(db, viewer, id);
  const title = input.title?.trim();
  if (input.title !== undefined && !title) throw new HttpError(400, 'Give the survey a title.', 'invalid');
  if (s.status !== 'draft' && (input.questions !== undefined || input.anonymous !== undefined)) {
    throw new HttpError(400, 'Questions are locked once a survey has been sent, so every answer is to the same question. Duplicate it to make changes.', 'invalid');
  }
  if (input.status && s.status === 'draft') throw new HttpError(400, 'Send the survey first.', 'invalid');
  const questions = input.questions ? cleanQuestions(input.questions) : null;
  const before = parseSettings(s.settings);
  const settings = mergeSettings(before, input.settings);
  // Reopening a survey whose closing time has passed clears that time, or it would close again at once.
  if (input.status === 'open' && settings.closesAt && Date.parse(settings.closesAt) <= Date.now()) settings.closesAt = null;
  const now = nowIso();
  // "Counts for Dream Credits" switched after sending changes only months from now on: the server keeps when the
  // survey counted (never taken from the client), and the ledger reads it, so closed months are never rewritten.
  const periods = s.status === 'draft' ? undefined : nextCountPeriods(creditCountPeriodsOf(s.settings), before.countsForCredits, settings.countsForCredits, now);
  const stored = periods ? { ...settings, [CREDIT_PERIODS_KEY]: periods } : settings;
  db.transaction(() => {
    db.prepare('UPDATE surveys SET title = COALESCE(?, title), description = COALESCE(?, description), anonymous = COALESCE(?, anonymous), status = COALESCE(?, status), closed_at = ?, settings = ?, updated_at = ? WHERE id = ?')
      .run(title ?? null, input.description?.trim() ?? null, input.anonymous === undefined ? null : input.anonymous ? 1 : 0, input.status ?? null, input.status === 'closed' ? now : input.status === 'open' ? null : s.closed_at, JSON.stringify(stored), now, id);
    if (questions) writeQuestions(db, id, questions);
  })();
  return getSurvey(db, viewer, id);
}

export function deleteSurvey(db: DB, viewer: Viewer, id: number): void {
  surveyRow(db, viewer, id);
  db.prepare('DELETE FROM surveys WHERE id = ?').run(id);
}

export function duplicateSurvey(db: DB, viewer: Viewer, id: number): SurveyDetail {
  const s = getSurvey(db, viewer, id);
  return createSurvey(db, viewer, { title: `${s.title} (copy)`, description: s.description, anonymous: s.anonymous, settings: { ...s.settings, closesAt: null }, questions: s.questions.map(({ id: _id, ...q }) => q) });
}

/** `includeDummy`: dummy accounts (owner decision #188) are left out of every send unless the Director ticks them in. */
type AudienceSpec = { orgIds: number[] | 'all'; views: Role[]; includeDummy?: boolean };

/** Who a send would reach: people in the chosen orgs (or everyone) who have one of the chosen views. */
function audienceOf(db: DB, isDemo: boolean, spec: AudienceSpec, onlyUserId?: number): { userId: number; orgId: number | null }[] {
  const wanted = cleanViews(spec.views);
  if (!wanted.length) throw new HttpError(400, 'Choose who should receive the survey.', 'invalid');
  const viewSql = wanted.map((v) => HAS_VIEW('u', v)).join(' OR ');
  const only = `${onlyUserId != null ? 'AND u.id = ?' : ''} ${spec.includeDummy ? '' : `AND ${ALWAYS_REAL('u')}`}`;
  const extra = onlyUserId != null ? [onlyUserId] : [];
  if (spec.orgIds === 'all') {
    const rows = db.prepare(`SELECT u.id, (SELECT MIN(m.org_id) FROM org_members m WHERE m.user_id = u.id) AS org FROM users u WHERE u.is_demo = ? AND (${viewSql}) ${only}`).all(isDemo ? 1 : 0, ...extra) as { id: number; org: number | null }[];
    return rows.map((r) => ({ userId: r.id, orgId: r.org }));
  }
  const out = new Map<number, number>();
  for (const orgId of [...new Set(spec.orgIds)]) {
    const rows = db.prepare(`SELECT u.id FROM users u JOIN org_members m ON m.user_id = u.id WHERE m.org_id = ? AND u.is_demo = ? AND (${viewSql}) ${only}`).all(orgId, isDemo ? 1 : 0, ...extra) as { id: number }[];
    for (const r of rows) if (!out.has(r.id)) out.set(r.id, orgId);
  }
  return [...out].map(([userId, orgId]) => ({ userId, orgId }));
}

function checkOrgs(db: DB, viewer: Viewer, orgIds: number[] | 'all') {
  if (orgIds !== 'all') for (const id of orgIds) orgRow(db, viewer, id);
}

export function previewAudience(db: DB, viewer: Viewer, orgIds: number[] | 'all', views: Role[], includeDummy = false): { people: number } {
  checkOrgs(db, viewer, orgIds);
  return { people: audienceOf(db, viewer.isDemo, { orgIds, views, includeDummy }).length };
}

/** Send (or send to more people): adds recipients who don't have the survey yet and opens it. */
export function sendSurvey(db: DB, viewer: Viewer, id: number, orgIds: number[] | 'all', views: Role[], includeDummy = false): SurveyDetail & { added: number } {
  const s = surveyRow(db, viewer, id);
  if (!questionsOf(db, id).some((q) => q.type !== 'section')) throw new HttpError(400, 'Add at least one question before sending.', 'invalid');
  if (s.status === 'closed') throw new HttpError(400, 'Reopen the survey before sending it to more people.', 'invalid');
  checkOrgs(db, viewer, orgIds);
  const people = audienceOf(db, viewer.isDemo, { orgIds, views, includeDummy });
  if (!people.length) throw new HttpError(400, 'Nobody matches that audience yet.', 'invalid');
  const now = nowIso();
  let added = 0;
  db.transaction(() => {
    const ins = db.prepare('INSERT OR IGNORE INTO survey_recipients (survey_id, user_id, org_id, sent_at) VALUES (?, ?, ?, ?)');
    for (const p of people) added += ins.run(id, p.userId, p.orgId, now).changes;
    // Remember every audience this survey was sent to, for people who join later.
    const prev: AudienceSpec[] = s.audience ? JSON.parse(s.audience) : [];
    db.prepare(`UPDATE surveys SET status = 'open', sent_at = COALESCE(sent_at, ?), audience = ?, updated_at = ? WHERE id = ?`).run(now, JSON.stringify([...prev, { orgIds, views: cleanViews(views), ...(includeDummy ? { includeDummy: true } : {}) }]), now, id);
  })();
  return { ...getSurvey(db, viewer, id), added };
}

/** Someone joined an org or gained a view: give them the open surveys that are set to include newcomers. */
export function enrollInOpenSurveys(db: DB, userId: number): void {
  const u = db.prepare('SELECT is_demo FROM users WHERE id = ?').get(userId) as { is_demo: number } | undefined;
  if (!u) return;
  const rows = db.prepare(`SELECT * FROM surveys WHERE status = 'open' AND is_demo = ? AND audience IS NOT NULL`).all(u.is_demo) as SurveyRow[];
  const ins = db.prepare('INSERT OR IGNORE INTO survey_recipients (survey_id, user_id, org_id, sent_at) VALUES (?, ?, ?, ?)');
  for (const row of rows) {
    const s = autoClose(db, row);
    if (s.status !== 'open' || !parseSettings(s.settings).autoEnroll) continue;
    for (const spec of JSON.parse(s.audience!) as AudienceSpec[]) {
      const hit = audienceOf(db, !!u.is_demo, spec, userId)[0];
      if (hit) { ins.run(s.id, userId, hit.orgId, nowIso()); break; }
    }
  }
}

/* ---------- Surveys: results ---------- */

const ANON_FLOOR = 5;
export interface ResultFilters { orgId?: number | null; view?: Role | null; from?: string | null; to?: string | null; compare?: boolean; /** Only these people (a matched group across surveys). */ userIds?: Set<number> }
interface RecipientRow { id: number; name: string; email: string; org: string | null; org_id: number | null; submitted_at: string | null; started_at: string | null; views: string; role: string; is_dummy: number }

function filteredRecipients(db: DB, id: number, f: ResultFilters): RecipientRow[] {
  const rows = db
    .prepare(
      `SELECT r.user_id AS id, u.name, u.email, o.name AS org, r.org_id, r.submitted_at, r.started_at, u.views, u.role, u.is_dummy
       FROM survey_recipients r JOIN users u ON u.id = r.user_id LEFT JOIN orgs o ON o.id = r.org_id WHERE r.survey_id = ? AND ${REAL('u')} ORDER BY u.name COLLATE NOCASE`,
    )
    .all(id) as RecipientRow[];
  return rows.filter((r) => {
    if (f.userIds && !f.userIds.has(r.id)) return false;
    if (f.orgId != null && r.org_id !== f.orgId) return false;
    if (f.view && !parseViews(r.views, r.role as Role).includes(f.view)) return false;
    // A date range narrows the answers; people who have not answered stay listed as waiting.
    if (r.submitted_at && f.from && r.submitted_at < f.from) return false;
    if (r.submitted_at && f.to && r.submitted_at > f.to) return false;
    return true;
  });
}

/**
 * People who answered, counting only real people whatever the "Include dummy data" switch says (#189). The anonymity
 * floor is about real people: a group padded with dummy answers someone wrote themselves must stay suppressed.
 */
const realRespondents = (rows: RecipientRow[]) => rows.filter((r) => r.submitted_at && !r.is_dummy).length;

type Answer = { user: RecipientRow; value: SurveyAnswerValue };
const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * The unrounded average of each number, scale or stars result (results show it rounded to one decimal). Kept beside the
 * result rather than in it, so the results pages are unchanged; compareSurveys works out a change from these, so the
 * change is never the difference of two already-rounded averages (5.14 → 6.57 is +1.4, not 6.6 − 5.1 = +1.5).
 */
const exactAverages = new WeakMap<object, number>();
const numericAnswers = (mine: Answer[]) => mine.map((m) => Number(m.value)).filter((n) => Number.isFinite(n));

function tally(question: SurveyQuestion, mine: Answer[], anonymous: boolean): Omit<SurveyQuestionResult, 'groups'> {
  const out: Omit<SurveyQuestionResult, 'groups'> = { question, answered: mine.length, counts: [], average: null, min: null, max: null, distribution: [], texts: [] };
  const text = (m: Answer, t: string) => ({ text: t, name: anonymous ? null : m.user.name, orgName: m.user.org });
  if (isChoice(question.type)) {
    const picked = (m: Answer) => (Array.isArray(m.value) ? m.value : [String(m.value)]);
    out.counts = question.options.map((option) => ({ option, count: mine.filter((m) => picked(m).includes(option)).length }));
    if (question.allowOther) {
      const others = mine.flatMap((m) => picked(m).filter((v) => !question.options.includes(v)).map((v) => text(m, v)));
      out.counts.push({ option: 'Other', count: others.length });
      out.texts = others;
    }
  } else if (question.type === 'yes_no') {
    out.counts = [{ option: 'Yes', count: mine.filter((m) => m.value === true).length }, { option: 'No', count: mine.filter((m) => m.value === false).length }];
  } else if (question.type === 'scale' || question.type === 'stars' || question.type === 'number') {
    const nums = mine.map((m) => Number(m.value)).filter((n) => Number.isFinite(n));
    if (question.type !== 'number') out.distribution = Array.from({ length: question.max - question.min + 1 }, (_, i) => ({ value: question.min + i, count: nums.filter((x) => x === question.min + i).length }));
    if (nums.length) { out.average = round1(nums.reduce((a, b) => a + b, 0) / nums.length); out.min = Math.min(...nums); out.max = Math.max(...nums); }
  } else if (question.type !== 'section') {
    out.texts = mine.filter((m) => typeof m.value === 'string' && m.value.trim()).map((m) => text(m, String(m.value)));
  }
  // Anonymous answers are listed in an order unrelated to who wrote them.
  if (anonymous) out.texts.sort((a, b) => a.text.localeCompare(b.text));
  return out;
}

function loadAnswers(db: DB, id: number, who: Map<number, RecipientRow>) {
  return (db.prepare('SELECT question_id, user_id, value FROM survey_answers WHERE survey_id = ?').all(id) as { question_id: number; user_id: number; value: string }[])
    .filter((a) => who.get(a.user_id)?.submitted_at)
    .map((a) => ({ questionId: a.question_id, user: who.get(a.user_id)!, value: JSON.parse(a.value) as SurveyAnswerValue }));
}

export function surveyResults(db: DB, viewer: Viewer, id: number, f: ResultFilters = {}): SurveyResults {
  const survey = getSurvey(db, viewer, id);
  const recipients = filteredRecipients(db, id, f);
  const who = new Map(recipients.map((r) => [r.id, r]));
  // Anonymous surveys: once the view is narrowed (org, role, dates), a handful of answers could point at
  // particular people, so groups under five show counts of who answered but none of the answers.
  const narrowed = f.orgId != null || !!f.view || !!f.from || !!f.to || !!f.userIds;
  const suppressed = survey.anonymous && narrowed && realRespondents(recipients) < ANON_FLOOR;
  const answers = suppressed ? [] : loadAnswers(db, id, who);
  const orgNames = [...new Set(recipients.map((r) => r.org ?? 'No org'))].sort();
  const questions: SurveyQuestionResult[] = survey.questions.filter((q) => q.type !== 'section').map((question) => {
    const mine = answers.filter((a) => a.questionId === question.id);
    const groups = f.compare && orgNames.length > 1 && !survey.anonymous
      ? orgNames.map((label) => { const t = tally(question, mine.filter((m) => (m.user.org ?? 'No org') === label), true); return { label, answered: t.answered, average: t.average, counts: t.counts }; })
      : [];
    const result = { ...tally(question, mine, survey.anonymous), groups };
    if (result.average != null) { const nums = numericAnswers(mine); if (nums.length) exactAverages.set(result, nums.reduce((a, b) => a + b, 0) / nums.length); }
    return result;
  });
  const days = new Map<string, number>();
  for (const r of recipients) if (r.submitted_at) days.set(r.submitted_at.slice(0, 10), (days.get(r.submitted_at.slice(0, 10)) ?? 0) + 1);
  return {
    survey,
    recipients: recipients.length,
    responses: recipients.filter((r) => r.submitted_at).length,
    inProgress: recipients.filter((r) => !r.submitted_at && r.started_at).length,
    suppressed,
    questions,
    people: survey.anonymous ? [] : recipients.map((r) => ({ id: r.id, name: r.name, orgName: r.org, submittedAt: r.submitted_at, inProgress: !r.submitted_at && !!r.started_at, ...(r.is_dummy ? { isDummy: true as const } : {}) })),
    timeline: [...days].sort().map(([day, count]) => ({ day, count })),
    ...(recipients.some((r) => r.is_dummy) ? { includesDummy: true as const } : {}),
  };
}

/** Each person's full response. Refused for anonymous surveys. */
export function surveyResponses(db: DB, viewer: Viewer, id: number, f: ResultFilters = {}): SurveyResponse[] {
  const survey = getSurvey(db, viewer, id);
  if (survey.anonymous) throw new HttpError(403, 'This survey is anonymous: individual responses are not available.', 'forbidden');
  const recipients = filteredRecipients(db, id, f).filter((r) => r.submitted_at);
  const who = new Map(recipients.map((r) => [r.id, r]));
  const answers = loadAnswers(db, id, who);
  return recipients
    .sort((a, b) => (a.submitted_at! < b.submitted_at! ? 1 : -1))
    .map((r) => ({ userId: r.id, name: r.name, orgName: r.org, submittedAt: r.submitted_at!, answers: Object.fromEntries(answers.filter((a) => a.user.id === r.id).map((a) => [a.questionId, a.value])), ...(r.is_dummy ? { isDummy: true as const } : {}) }));
}

export function surveyCsv(db: DB, viewer: Viewer, id: number, f: ResultFilters = {}): string {
  const survey = getSurvey(db, viewer, id);
  let rows = filteredRecipients(db, id, f).filter((r) => r.submitted_at);
  if (survey.anonymous && (f.orgId != null || !!f.view || !!f.from || !!f.to) && realRespondents(rows) < ANON_FLOOR) rows = [];
  const who = new Map(rows.map((r) => [r.id, r]));
  const answers = loadAnswers(db, id, who);
  const cell = (v: unknown) => {
    let s = v == null ? '' : Array.isArray(v) ? v.join('; ') : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // never let a spreadsheet run an answer as a formula
    return `"${s.replace(/"/g, '""')}"`;
  };
  const qs = survey.questions.filter((q) => q.type !== 'section');
  // While dummy data is included (#189), a last column marks each dummy account's row. Never on an anonymous survey:
  // marking the made-up rows would single out the real people's answers.
  const marked = includingDummies() && !survey.anonymous;
  const head = [...(survey.anonymous ? [] : ['Name', 'Email']), 'Org', ...(survey.anonymous ? [] : ['Submitted']), ...qs.map((q) => q.prompt), ...(marked ? ['Dummy account'] : [])];
  const ordered = survey.anonymous ? [...rows].sort((a, b) => a.id - b.id) : [...rows].sort((a, b) => (a.submitted_at! < b.submitted_at! ? -1 : 1));
  const lines = ordered.map((r) => [
    ...(survey.anonymous ? [] : [r.name, r.email]), r.org ?? '', ...(survey.anonymous ? [] : [r.submitted_at]),
    ...qs.map((q) => answers.find((x) => x.questionId === q.id && x.user.id === r.id)?.value ?? ''),
    ...(marked ? [r.is_dummy ? 'Yes' : ''] : []),
  ].map(cell).join(','));
  return [head.map(cell).join(','), ...lines].join('\r\n');
}

/* ---------- Surveys: comparing several (before / middle / after) ---------- */

/** Case, accents-as-written and punctuation aside; any script. Text with no letters or digits is compared as written. */
const norm = (t: string) => t.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() || t.trim().toLowerCase();
/** Two questions are "the same" when they ask the same thing the same way: wording, type, and scale or choices. */
const signature = (q: SurveyQuestion) => [norm(q.prompt), q.type, q.type === 'scale' || q.type === 'stars' ? `${q.min}-${q.max}` : '', isChoice(q.type) ? q.options.map(norm).join('|') : ''].join('#');
const COMPARABLE = ['scale', 'stars', 'number', 'single_choice', 'multi_choice', 'yes_no'];
const NUMERIC = ['scale', 'stars', 'number'];

/**
 * The rank of each option when a single-choice question's options are a natural scale (agree to disagree, never to
 * always, poor to excellent), in either order; null when they are not, so "went up" is never read into plain choices.
 */
const ORDERED_SCALES: string[][] = [
  ['strongly disagree', 'disagree', 'somewhat disagree', 'neither agree nor disagree', 'neutral', 'somewhat agree', 'agree', 'strongly agree'],
  ['never', 'rarely', 'sometimes', 'often', 'usually', 'always'],
  ['very poor', 'poor', 'fair', 'good', 'very good', 'excellent'],
  ['not at all', 'a little', 'somewhat', 'quite a bit', 'a lot', 'very much', 'completely'],
];
export function orderedOptionRanks(options: string[]): number[] | null {
  if (options.length < 3) return null;
  const norm = options.map((o) => o.trim().toLowerCase().replace(/[.!]+$/, ''));
  for (const scale of ORDERED_SCALES) {
    const ranks = norm.map((o) => scale.indexOf(o));
    if (ranks.some((r) => r < 0) || new Set(ranks).size !== ranks.length) continue;
    const up = ranks.every((r, i) => i === 0 || r > ranks[i - 1]!); const down = ranks.every((r, i) => i === 0 || r < ranks[i - 1]!);
    if (!up && !down) continue;
    // Ranks as consecutive steps in the options' own order, lowest first: 0, 1, 2 …
    const sorted = [...ranks].sort((a, b) => a - b);
    return ranks.map((r) => sorted.indexOf(r));
  }
  return null;
}

export function compareSurveys(db: DB, viewer: Viewer, ids: number[], f: ResultFilters & { matched?: boolean } = {}): SurveyComparison {
  const unique = [...new Set(ids)];
  if (unique.length < 2 || unique.length > 6) throw new HttpError(400, 'Choose between two and six surveys to compare.', 'invalid');
  const details = unique.map((id) => getSurvey(db, viewer, id));
  if (details.some((s) => s.status === 'draft')) throw new HttpError(400, 'Only surveys that have been sent can be compared.', 'invalid');
  details.sort((a, b) => (a.sentAt! < b.sentAt! ? -1 : a.sentAt! > b.sentAt! ? 1 : a.id - b.id));
  const base = { orgId: f.orgId, view: f.view };
  // Following the same people across surveys would tie an anonymous survey's answers to people known from
  // the others, so the matched group is only offered when none of the surveys is anonymous.
  const canMatch = !details.some((s) => s.anonymous);
  const answered = details.map((s) => new Set(filteredRecipients(db, s.id, base).filter((r) => r.submitted_at).map((r) => r.id)));
  const everyone = canMatch ? [...answered[0]!].filter((u) => answered.every((set) => set.has(u))) : [];
  const matched = canMatch && !!f.matched;
  const results = details.map((s) => surveyResults(db, viewer, s.id, { ...base, userIds: matched ? new Set(everyone) : undefined }));

  const order: string[] = [];
  const bySig = new Map<string, { question: SurveyQuestion; raw: (SurveyQuestionResult | null)[] }>();
  const repeated = details.map(() => [] as string[]);
  results.forEach((r, i) => {
    for (const qr of r.questions) {
      const q = qr.question;
      if (!COMPARABLE.includes(q.type)) continue;
      const sig = signature(q);
      if (!bySig.has(sig)) { bySig.set(sig, { question: q, raw: details.map(() => null) }); order.push(sig); }
      const entry = bySig.get(sig)!;
      if (entry.raw[i]) { repeated[i]!.push(q.prompt); continue; } // asked twice in one survey: the first one is compared
      entry.raw[i] = qr;
    }
  });
  const questions = order.map((sig) => bySig.get(sig)!).filter((e) => e.raw.filter(Boolean).length >= 2).map((e) => {
    // One list of options for every survey: the first survey's wording, plus "Other" when any of them offered it.
    const choice = isChoice(e.question.type);
    const anyOther = e.raw.some((r) => r?.question.allowOther);
    const options = choice ? [...e.question.options, ...(anyOther ? ['Other'] : [])] : e.question.type === 'yes_no' ? ['Yes', 'No'] : [];
    const points = e.raw.map((r, i): SurveyComparePoint | null => {
      if (!r) return null;
      const counts = options.map((option, k) => {
        const src = choice ? (k < e.question.options.length ? r.counts[k] : r.question.allowOther ? r.counts[r.counts.length - 1] : undefined) : r.counts[k];
        const count = src?.count ?? 0;
        return { option, count, percent: r.answered ? Math.round((count / r.answered) * 100) : 0 };
      });
      const exact = exactAverages.get(r);
      return { surveyId: results[i]!.survey.id, answered: r.answered, average: r.average, ...(exact != null ? { exactAverage: exact } : {}), counts };
    });
    const withAvg = points.filter((p): p is SurveyComparePoint => !!p && p.average != null);
    // From the unrounded averages: subtracting two rounded ones can be off by 0.1.
    const exactOf = (p: SurveyComparePoint) => p.exactAverage ?? p.average!;
    const change = withAvg.length >= 2 ? round1(exactOf(withAvg[withAvg.length - 1]!) - exactOf(withAvg[0]!)) : null;
    // The same people: each one's own change on a number question, first survey that asked it to the last.
    let individual: SurveyComparison['questions'][number]['individual'];
    const asked = e.raw.map((r, i) => (r ? { surveyId: details[i]!.id, questionId: r.question.id } : null)).filter((x): x is { surveyId: number; questionId: number } => !!x);
    if (matched && NUMERIC.includes(e.question.type) && asked.length >= 2 && everyone.length) {
      const read = (a: { surveyId: number; questionId: number }) => new Map((db.prepare(`SELECT user_id, value FROM survey_answers WHERE survey_id = ? AND question_id = ? AND user_id IN (${everyone.map(() => '?').join(',')})`).all(a.surveyId, a.questionId, ...everyone) as { user_id: number; value: string }[])
        .map((row) => { let v: unknown; try { v = JSON.parse(row.value); } catch { v = null; } return [row.user_id, typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null] as const; })
        .filter((x): x is readonly [number, number] => x[1] != null));
      const first = read(asked[0]!); const last = read(asked[asked.length - 1]!);
      const both = everyone.filter((u) => first.has(u) && last.has(u));
      const diffs = both.map((u) => last.get(u)! - first.get(u)!).sort((x, y) => x - y);
      const mid = diffs.length >> 1;
      // Each matched person's own first and last answer, by name (a survey that can be matched is never anonymous, and the
      // Director sees each named person's answers on its responses page).
      const names = both.length ? new Map((db.prepare(`SELECT id, name FROM users WHERE id IN (${both.map(() => '?').join(',')})`).all(...both) as { id: number; name: string }[]).map((u) => [u.id, u.name])) : new Map<number, string>();
      individual = {
        people: diffs.length, wentUp: diffs.filter((d) => d > 0).length, stayedTheSame: diffs.filter((d) => d === 0).length, wentDown: diffs.filter((d) => d < 0).length,
        medianChange: diffs.length ? round1(diffs.length % 2 ? diffs[mid]! : (diffs[mid - 1]! + diffs[mid]!) / 2) : null,
        byPerson: both.map((u) => ({ name: names.get(u) ?? 'a person', userId: u, first: first.get(u)!, last: last.get(u)!, change: round1(last.get(u)! - first.get(u)!) })).sort((x, y) => x.name.localeCompare(y.name)),
      };
    }
    // The same people on a yes/no or single-choice question: each one's own answer, first to last, by name (a survey that
    // can be matched is never anonymous, and the Director sees each named person's answers on its responses page).
    let answerChanges: SurveyComparison['questions'][number]['answerChanges'];
    if (matched && (e.question.type === 'yes_no' || e.question.type === 'single_choice') && asked.length >= 2 && everyone.length) {
      const read = (a: { surveyId: number; questionId: number }) => new Map((db.prepare(`SELECT user_id, value FROM survey_answers WHERE survey_id = ? AND question_id = ? AND user_id IN (${everyone.map(() => '?').join(',')})`).all(a.surveyId, a.questionId, ...everyone) as { user_id: number; value: string }[])
        .map((row) => { let v: unknown; try { v = JSON.parse(row.value); } catch { v = null; } return [row.user_id, v] as const; }));
      const first = read(asked[0]!); const last = read(asked[asked.length - 1]!);
      const names = new Map((db.prepare(`SELECT id, name FROM users WHERE id IN (${everyone.map(() => '?').join(',')})`).all(...everyone) as { id: number; name: string }[]).map((u) => [u.id, u.name]));
      const both = everyone.filter((u) => first.has(u) && last.has(u)).sort((x, y) => (names.get(x) ?? '').localeCompare(names.get(y) ?? ''));
      const nm = (u: number) => names.get(u) ?? 'a person';
      if (e.question.type === 'yes_no') {
        const yn = both.filter((u) => typeof first.get(u) === 'boolean' && typeof last.get(u) === 'boolean');
        answerChanges = {
          kind: 'yes_no', people: yn.length,
          noToYes: yn.filter((u) => first.get(u) === false && last.get(u) === true).map(nm), yesToNo: yn.filter((u) => first.get(u) === true && last.get(u) === false).map(nm),
          yesBothTimes: yn.filter((u) => first.get(u) === true && last.get(u) === true).map(nm), noBothTimes: yn.filter((u) => first.get(u) === false && last.get(u) === false).map(nm),
        };
      } else {
        const opts = e.question.options;
        const sc = both.filter((u) => typeof first.get(u) === 'string' && typeof last.get(u) === 'string');
        const rank = orderedOptionRanks(opts);
        if (rank) {
          const step = (u: number) => { const a = opts.indexOf(first.get(u) as string); const b = opts.indexOf(last.get(u) as string); return a < 0 || b < 0 ? null : rank[b]! - rank[a]!; };
          const known = sc.filter((u) => step(u) != null);
          answerChanges = {
            kind: 'ordered', people: known.length, order: [...opts].sort((x, y) => rank[opts.indexOf(x)]! - rank[opts.indexOf(y)]!),
            wentUp: known.filter((u) => step(u)! > 0).map(nm), stayedTheSame: known.filter((u) => step(u) === 0).map(nm), wentDown: known.filter((u) => step(u)! < 0).map(nm),
            stepsUp: known.map((u) => ({ name: nm(u), steps: step(u)! })),
          };
        } else {
          answerChanges = { kind: 'unordered', people: sc.length, sameAnswer: sc.filter((u) => first.get(u) === last.get(u)).map(nm), differentAnswer: sc.filter((u) => first.get(u) !== last.get(u)).map(nm) };
        }
      }
    }
    return { question: e.question, options, points, change, ...(individual ? { individual } : {}), ...(answerChanges ? { answerChanges } : {}) };
  });
  const shared = new Set(questions.map((x) => signature(x.question)));
  return {
    surveys: results.map((r) => ({ id: r.survey.id, title: r.survey.title, status: r.survey.status, sentAt: r.survey.sentAt, anonymous: r.survey.anonymous, recipients: r.recipients, responses: r.responses })),
    canMatch,
    matchedPeople: everyone.length,
    matched,
    questions,
    notShared: results.map((r, i) => ({ surveyId: r.survey.id, prompts: [...r.questions.filter((x) => !shared.has(signature(x.question))).map((x) => x.question.prompt), ...repeated[i]!.map((p) => `${p} (asked twice; the first is compared)`)] })),
  };
}

/* ---------- Surveys: answering (everyone) ---------- */

export function pendingSurveyCount(db: DB, viewer: Viewer): number {
  return mySurveysFor(db, viewer.user.id, viewer).filter((s) => !s.submittedAt).length;
}

/** Dream Credits are on for this person (some enrollment has credits on): the one rule for showing them anything. */
export function creditsOnFor(db: DB, userId: number): boolean {
  // Dummy accounts take part in Dream Credits like anyone else (owner decision #189).
  return !!db.prepare('SELECT 1 FROM program_enrollments e WHERE e.user_id = ? AND e.credits_on = 1 LIMIT 1').get(userId);
}

/**
 * The surveys sent to someone. A closed survey drops out of their list unless they answered it, or it counts for Dream
 * Credits, credits are on for them and they haven't answered it: then they can still see, draft and submit it (late
 * completion can still release a month; see DECISIONS "Dream Credits"). Both the credit flag and that exception apply
 * only in the dreamer view: in a coach or Director view the same account sees closing work as it always did.
 */
function mySurveysFor(db: DB, userId: number, viewer: Viewer): (MySurvey & { settings: SurveySettings; lateOk: boolean })[] {
  const showFlag = viewer.user.role === 'dreamer' && creditsOnFor(db, userId);
  const rows = db
    .prepare(
      `SELECT s.*, r.sent_at AS r_sent, r.submitted_at, r.started_at, (SELECT COUNT(*) FROM survey_questions q WHERE q.survey_id = s.id AND q.type <> 'section') AS n
       FROM survey_recipients r JOIN surveys s ON s.id = r.survey_id
       WHERE r.user_id = ? AND s.status <> 'draft' ORDER BY r.submitted_at IS NOT NULL, r.sent_at DESC`,
    )
    .all(userId) as (SurveyRow & { r_sent: string; submitted_at: string | null; started_at: string | null; n: number })[];
  return rows
    .map((row) => ({ row, s: autoClose(db, row) }))
    .map(({ row, s }) => ({ row, s, settings: parseSettings(s.settings) }))
    .map((x) => ({ ...x, lateOk: x.s.status === 'closed' && !x.row.submitted_at && showFlag && (x.settings.countsForCredits || !!creditCountPeriodsOf(x.s.settings)?.length) }))
    .filter(({ row, s, lateOk }) => s.status === 'open' || row.submitted_at || lateOk)
    .map(({ row, s, settings, lateOk }) => {
      const base: MySurvey = { id: s.id, title: s.title, description: s.description, anonymous: !!s.anonymous, status: s.status, questionCount: row.n, sentAt: row.r_sent, submittedAt: row.submitted_at, inProgress: !row.submitted_at && !!row.started_at, closesAt: settings.closesAt, allowEdit: settings.allowEdit && s.status === 'open' };
      if (showFlag && settings.countsForCredits) base.countsForCredits = true;
      if (lateOk) base.answerableAfterClose = true;
      return { ...base, settings, lateOk };
    });
}

export function mySurveys(db: DB, viewer: Viewer): MySurvey[] {
  return mySurveysFor(db, viewer.user.id, viewer).map(({ settings: _s, lateOk: _l, ...rest }) => rest);
}

/** Can this person still answer (or save a draft of) the survey: open, or closed but kept open to them for credits. */
function answerable(db: DB, viewer: Viewer, id: number): boolean {
  const found = mySurveysFor(db, viewer.user.id, viewer).find((s) => s.id === id);
  return !!found && (found.status === 'open' || found.lateOk);
}

export function mySurvey(db: DB, viewer: Viewer, id: number): MySurveyDetail {
  const found = mySurveysFor(db, viewer.user.id, viewer).find((s) => s.id === id);
  if (!found) throw new HttpError(404, 'Survey not found.', 'not_found');
  const { settings, lateOk: _l, ...base } = found;
  let answers: Record<number, SurveyAnswerValue> = {};
  if (base.submittedAt) {
    for (const a of db.prepare('SELECT question_id, value FROM survey_answers WHERE survey_id = ? AND user_id = ?').all(id, viewer.user.id) as { question_id: number; value: string }[]) answers[a.question_id] = JSON.parse(a.value);
  } else {
    const d = db.prepare('SELECT draft FROM survey_recipients WHERE survey_id = ? AND user_id = ?').get(id, viewer.user.id) as { draft: string | null };
    try { answers = d.draft ? JSON.parse(d.draft) : {}; } catch { answers = {}; }
  }
  return { ...base, questions: questionsOf(db, id), answers, onePerPage: settings.onePerPage, thankYou: settings.thankYou };
}

function normalize(q: SurveyQuestion, raw: unknown): SurveyAnswerValue | null {
  const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
  switch (q.type) {
    case 'short_text': return str(raw, 400);
    case 'long_text': return str(raw, 4000);
    case 'single_choice': { const v = str(raw, 300); return v && (q.options.includes(v) || q.allowOther) ? v : null; }
    case 'multi_choice': {
      if (!Array.isArray(raw)) return null;
      const known = q.options.filter((o) => raw.includes(o));
      const other = q.allowOther ? raw.map((v) => str(v, 300)).find((v) => v && !q.options.includes(v)) : null;
      const list = other ? [...known, other] : known;
      return list.length ? list : null;
    }
    case 'scale': case 'stars': return typeof raw === 'number' && Number.isInteger(raw) && raw >= q.min && raw <= q.max ? raw : null;
    case 'number': return typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
    case 'yes_no': return typeof raw === 'boolean' ? raw : null;
    case 'date': return typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw) && !Number.isNaN(Date.parse(raw)) ? raw : null;
    default: return null;
  }
}

/** Is this question asked, given the answers so far? (Used identically by the answering page.) */
export function isAsked(q: SurveyQuestion, byKey: Map<string, SurveyAnswerValue>): boolean {
  if (!q.showIf) return true;
  const v = byKey.get(q.showIf.key);
  if (v === undefined) return false;
  const given = Array.isArray(v) ? v : [typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v)];
  return given.some((x) => q.showIf!.anyOf.includes(x));
}

function collect(s: MySurveyDetail, answers: Record<string, unknown>, strict: boolean) {
  const clean: { questionId: number; value: SurveyAnswerValue }[] = [];
  const byKey = new Map<string, SurveyAnswerValue>();
  for (const q of s.questions) {
    if (q.type === 'section' || !isAsked(q, byKey)) continue; // answers to questions that are not asked are dropped
    const value = normalize(q, answers[String(q.id)]);
    if (value === null && q.required && strict) throw new HttpError(400, `Please answer: “${q.prompt}”`, 'invalid');
    if (value !== null) { clean.push({ questionId: q.id, value }); byKey.set(q.key, value); }
  }
  return clean;
}

/** Keep what someone has answered so far, so they can come back and finish. */
export function saveSurveyDraft(db: DB, viewer: Viewer, id: number, answers: Record<string, unknown>): { ok: true } {
  const s = mySurvey(db, viewer, id);
  if (s.submittedAt || !answerable(db, viewer, id)) return { ok: true };
  const clean = collect(s, answers, false);
  db.prepare('UPDATE survey_recipients SET draft = ?, started_at = COALESCE(started_at, ?) WHERE survey_id = ? AND user_id = ?')
    .run(clean.length ? JSON.stringify(Object.fromEntries(clean.map((a) => [a.questionId, a.value]))) : null, clean.length ? nowIso() : null, id, viewer.user.id);
  return { ok: true };
}

export function submitSurvey(db: DB, viewer: Viewer, id: number, answers: Record<string, unknown>): MySurveyDetail {
  const s = mySurvey(db, viewer, id);
  if (!answerable(db, viewer, id)) throw new HttpError(400, 'This survey is closed.', 'invalid');
  if (s.submittedAt && !s.allowEdit) throw new HttpError(400, 'You have already answered this survey.', 'invalid');
  const clean = collect(s, answers, true);
  db.transaction(() => {
    db.prepare('DELETE FROM survey_answers WHERE survey_id = ? AND user_id = ?').run(id, viewer.user.id);
    const ins = db.prepare('INSERT INTO survey_answers (survey_id, question_id, user_id, value) VALUES (?, ?, ?, ?)');
    for (const a of clean) ins.run(id, a.questionId, viewer.user.id, JSON.stringify(a.value));
    // first_submitted_at is set once: Dream Credits count the first submission, so an edit never moves it.
    const at = nowIso();
    db.prepare('UPDATE survey_recipients SET submitted_at = ?, first_submitted_at = COALESCE(first_submitted_at, ?), draft = NULL WHERE survey_id = ? AND user_id = ?').run(at, at, id, viewer.user.id);
  })();
  return mySurvey(db, viewer, id);
}
