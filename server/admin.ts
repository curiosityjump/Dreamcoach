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
import type {
  InviteLink, InvitePreview, MySurvey, MySurveyDetail, OrgRef, OrgSummary, Person, Role, SurveyAnswerValue, SurveyDetail,
  SurveyQuestion, SurveyQuestionInput, SurveyQuestionResult, SurveyResults, SurveySummary,
} from '../shared/types.ts';

const demoFlag = (v: Viewer) => (v.isDemo ? 1 : 0);
const ROLES: Role[] = ['dreamer', 'coach', 'director'];
const cleanViews = (views: Role[]) => ROLES.filter((r) => views.includes(r));

/* ---------- Bootstrap ---------- */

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
        'Dream Coaching: regular one-on-ones, four dreams, and the CARE framework.',
        JSON.stringify(['6–12 month dream', 'Program dream', '3–5 year dream', 'Lifetime dream']),
        JSON.stringify([
          'A dream you hope to accomplish in roughly 6–12 months.',
          'A dream you intend to live out during the program.',
          'A larger dream on a 3–5 year horizon.',
          'A significant lifetime dream.',
        ]),
        start.toISOString().slice(0, 10),
        end.toISOString().slice(0, 10),
        isDemo ? 1 : 0,
      ).lastInsertRowid,
  );
}

/**
 * Creates the first real Director from DC_ADMIN_EMAIL / DC_ADMIN_PASSWORD (and optional DC_ADMIN_NAME)
 * when that email has no account yet. Returns the email when an account exists or was created.
 */
export function ensureAdmin(db: DB): string | null {
  const email = process.env.DC_ADMIN_EMAIL?.trim();
  const password = process.env.DC_ADMIN_PASSWORD;
  ensureProgram(db, false);
  if (!email || !password) return null;
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (!existing) {
    db.prepare(`INSERT INTO users (email, password_hash, name, role, created_at, views, is_demo) VALUES (?, ?, ?, 'director', ?, '["director"]', 0)`)
      .run(email, hashPassword(password), process.env.DC_ADMIN_NAME?.trim() || 'Director', nowIso());
  }
  return email;
}

/** A dreamer profile with four dreams waiting to be named. */
export function ensureDreamerProfile(db: DB, userId: number, isDemo: boolean, coachUserId: number | null = null): number {
  const existing = db.prepare('SELECT id FROM dreamers WHERE user_id = ?').get(userId) as { id: number } | undefined;
  if (existing) return existing.id;
  const programId = ensureProgram(db, isDemo);
  const now = nowIso();
  const id = Number(
    db.prepare(`INSERT INTO dreamers (user_id, coach_user_id, program_id, status, joined_on, about) VALUES (?, ?, ?, 'active', ?, NULL)`).run(userId, coachUserId, programId, now.slice(0, 10)).lastInsertRowid,
  );
  const labels: string[] = JSON.parse((db.prepare('SELECT slot_labels FROM programs WHERE id = ?').get(programId) as { slot_labels: string }).slot_labels);
  const ins = db.prepare('INSERT INTO dreams (dreamer_id, slot, title, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)');
  for (let slot = 1; slot <= 4; slot++) ins.run(id, slot, `My ${(labels[slot - 1] ?? `dream ${slot}`).toLowerCase()}`, '', now, now);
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

export function listOrgs(db: DB, viewer: Viewer): OrgSummary[] {
  const rows = db
    .prepare(
      `SELECT o.id, o.name, o.archived_at, o.created_at,
              (SELECT COUNT(*) FROM org_members m WHERE m.org_id = o.id) AS members,
              (SELECT COUNT(*) FROM org_members m JOIN dreamers d ON d.user_id = m.user_id WHERE m.org_id = o.id) AS dreamers,
              (SELECT COUNT(*) FROM org_members m JOIN users u ON u.id = m.user_id WHERE m.org_id = o.id AND ${HAS_VIEW('u', 'coach')}) AS coaches,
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

interface UserRow { id: number; name: string; email: string; role: string; views: string; created_at: string }

function toPerson(db: DB, u: UserRow): Person {
  const d = db.prepare('SELECT d.id, c.name AS coach FROM dreamers d LEFT JOIN users c ON c.id = d.coach_user_id WHERE d.user_id = ?').get(u.id) as { id: number; coach: string | null } | undefined;
  const views = parseViews(u.views, u.role as Role);
  return {
    id: u.id, name: u.name, email: u.email, initials: initials(u.name), views,
    landingView: views.includes(u.role as Role) ? (u.role as Role) : views[0]!,
    orgs: orgsOf(db, u.id), dreamerId: d?.id ?? null, coachName: d?.coach ?? null, createdAt: u.created_at,
  };
}

export function listPeople(db: DB, viewer: Viewer, orgId: number | null = null): Person[] {
  const rows = db
    .prepare(
      `SELECT u.id, u.name, u.email, u.role, u.views, u.created_at FROM users u
       WHERE u.is_demo = ? ${orgId != null ? 'AND EXISTS (SELECT 1 FROM org_members m WHERE m.user_id = u.id AND m.org_id = ?)' : ''}
       ORDER BY u.name COLLATE NOCASE`,
    )
    .all(...(orgId != null ? [demoFlag(viewer), orgId] : [demoFlag(viewer)])) as UserRow[];
  return rows.map((u) => toPerson(db, u));
}

function personRow(db: DB, viewer: Viewer, userId: number): UserRow {
  const u = db.prepare('SELECT id, name, email, role, views, created_at FROM users WHERE id = ? AND is_demo = ?').get(userId, demoFlag(viewer)) as UserRow | undefined;
  if (!u) throw new HttpError(404, 'Person not found.', 'not_found');
  return u;
}

export function updatePerson(
  db: DB,
  viewer: Viewer,
  userId: number,
  patch: { name?: string; views?: Role[]; landingView?: Role; orgIds?: number[]; password?: string },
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
  let landing = patch.landingView ?? (u.role as Role);
  if (patch.landingView && !views.includes(patch.landingView)) throw new HttpError(400, 'The landing view must be one of the enabled views.', 'invalid');
  if (!views.includes(landing)) landing = views.includes('dreamer') ? 'dreamer' : views[0]!;
  const name = patch.name?.trim();
  if (patch.name !== undefined && !name) throw new HttpError(400, 'A name is required.', 'invalid');
  if (patch.password !== undefined && patch.password.length < 8) throw new HttpError(400, 'Use at least 8 characters for the password.', 'invalid');
  db.transaction(() => {
    db.prepare('UPDATE users SET name = COALESCE(?, name), views = ?, role = ?, password_hash = COALESCE(?, password_hash) WHERE id = ?')
      .run(name ?? null, JSON.stringify(views), landing, patch.password ? hashPassword(patch.password) : null, userId);
    if (patch.password) db.prepare('DELETE FROM auth_sessions WHERE user_id = ? AND token <> ?').run(userId, viewer.token);
    if (views.includes('dreamer')) ensureDreamerProfile(db, userId, viewer.isDemo);
    // Someone who can no longer coach keeps no caseload.
    if (!views.includes('coach') && !views.includes('director')) db.prepare('UPDATE dreamers SET coach_user_id = NULL WHERE coach_user_id = ?').run(userId);
    if (patch.orgIds) {
      const wanted = [...new Set(patch.orgIds)];
      for (const id of wanted) orgRow(db, viewer, id);
      db.prepare('DELETE FROM org_members WHERE user_id = ?').run(userId);
      const ins = db.prepare('INSERT INTO org_members (org_id, user_id, created_at) VALUES (?, ?, ?)');
      for (const id of wanted) ins.run(id, userId, nowIso());
    }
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
  })();
}

/* ---------- Surveys: building and sending (Director) ---------- */

interface SurveyRow { id: number; title: string; description: string; status: SurveySummary['status']; anonymous: number; created_at: string; sent_at: string | null; closed_at: string | null }
interface QuestionRow { id: number; type: SurveyQuestion['type']; prompt: string; options: string; low_label: string; high_label: string; required: number }

const toQuestion = (q: QuestionRow): SurveyQuestion => ({ id: q.id, type: q.type, prompt: q.prompt, options: JSON.parse(q.options) as string[], lowLabel: q.low_label, highLabel: q.high_label, required: !!q.required });
const questionsOf = (db: DB, surveyId: number) => (db.prepare('SELECT * FROM survey_questions WHERE survey_id = ? ORDER BY position, id').all(surveyId) as QuestionRow[]).map(toQuestion);

function toSummary(db: DB, s: SurveyRow): SurveySummary {
  const c = db.prepare(
    `SELECT (SELECT COUNT(*) FROM survey_questions WHERE survey_id = ?) AS q, COUNT(*) AS r, SUM(CASE WHEN submitted_at IS NOT NULL THEN 1 ELSE 0 END) AS a FROM survey_recipients WHERE survey_id = ?`,
  ).get(s.id, s.id) as { q: number; r: number; a: number | null };
  return { id: s.id, title: s.title, description: s.description, status: s.status, anonymous: !!s.anonymous, questionCount: c.q, recipients: c.r, responses: c.a ?? 0, createdAt: s.created_at, sentAt: s.sent_at, closedAt: s.closed_at };
}

function surveyRow(db: DB, viewer: Viewer, id: number): SurveyRow {
  const s = db.prepare('SELECT * FROM surveys WHERE id = ? AND is_demo = ?').get(id, demoFlag(viewer)) as SurveyRow | undefined;
  if (!s) throw new HttpError(404, 'Survey not found.', 'not_found');
  return s;
}

export function listSurveys(db: DB, viewer: Viewer): SurveySummary[] {
  return (db.prepare('SELECT * FROM surveys WHERE is_demo = ? ORDER BY created_at DESC, id DESC').all(demoFlag(viewer)) as SurveyRow[]).map((s) => toSummary(db, s));
}

export function getSurvey(db: DB, viewer: Viewer, id: number): SurveyDetail {
  const s = surveyRow(db, viewer, id);
  const audience = db
    .prepare(
      `SELECT r.org_id AS id, o.name, COUNT(*) AS recipients, SUM(CASE WHEN r.submitted_at IS NOT NULL THEN 1 ELSE 0 END) AS responses
       FROM survey_recipients r LEFT JOIN orgs o ON o.id = r.org_id WHERE r.survey_id = ? GROUP BY r.org_id ORDER BY o.name COLLATE NOCASE`,
    )
    .all(id) as { id: number | null; name: string | null; recipients: number; responses: number | null }[];
  return { ...toSummary(db, s), questions: questionsOf(db, id), audience: audience.map((a) => ({ org: a.id != null ? { id: a.id, name: a.name ?? '' } : null, recipients: a.recipients, responses: a.responses ?? 0 })) };
}

function cleanQuestions(input: SurveyQuestionInput[]): SurveyQuestionInput[] {
  return input.map((q, i) => {
    const prompt = q.prompt.trim();
    if (!prompt) throw new HttpError(400, `Question ${i + 1} needs its wording.`, 'invalid');
    const choice = q.type === 'single_choice' || q.type === 'multi_choice';
    const options = choice ? [...new Set(q.options.map((o) => o.trim()).filter(Boolean))] : [];
    if (choice && options.length < 2) throw new HttpError(400, `Question ${i + 1} needs at least two choices.`, 'invalid');
    return { ...q, prompt, options, lowLabel: q.type === 'scale' ? q.lowLabel.trim() : '', highLabel: q.type === 'scale' ? q.highLabel.trim() : '' };
  });
}

function writeQuestions(db: DB, surveyId: number, questions: SurveyQuestionInput[]) {
  const keep = questions.map((q) => q.id).filter((x): x is number => x != null);
  const existing = (db.prepare('SELECT id FROM survey_questions WHERE survey_id = ?').all(surveyId) as { id: number }[]).map((r) => r.id);
  for (const id of existing) if (!keep.includes(id)) db.prepare('DELETE FROM survey_questions WHERE id = ?').run(id);
  questions.forEach((q, i) => {
    if (q.id != null && existing.includes(q.id)) {
      db.prepare('UPDATE survey_questions SET position = ?, type = ?, prompt = ?, options = ?, low_label = ?, high_label = ?, required = ? WHERE id = ?')
        .run(i, q.type, q.prompt, JSON.stringify(q.options), q.lowLabel, q.highLabel, q.required ? 1 : 0, q.id);
    } else {
      db.prepare('INSERT INTO survey_questions (survey_id, position, type, prompt, options, low_label, high_label, required) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(surveyId, i, q.type, q.prompt, JSON.stringify(q.options), q.lowLabel, q.highLabel, q.required ? 1 : 0);
    }
  });
}

export interface SurveyInput { title?: string; description?: string; anonymous?: boolean; questions?: SurveyQuestionInput[]; status?: 'open' | 'closed' }

export function createSurvey(db: DB, viewer: Viewer, input: SurveyInput): SurveyDetail {
  const title = input.title?.trim();
  if (!title) throw new HttpError(400, 'Give the survey a title.', 'invalid');
  const questions = cleanQuestions(input.questions ?? []);
  const now = nowIso();
  const id = db.transaction(() => {
    const sid = Number(
      db.prepare(`INSERT INTO surveys (title, description, status, anonymous, is_demo, created_by, created_at, updated_at) VALUES (?, ?, 'draft', ?, ?, ?, ?, ?)`)
        .run(title, input.description?.trim() ?? '', input.anonymous ? 1 : 0, demoFlag(viewer), viewer.user.id, now, now).lastInsertRowid,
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
  const now = nowIso();
  db.transaction(() => {
    db.prepare('UPDATE surveys SET title = COALESCE(?, title), description = COALESCE(?, description), anonymous = COALESCE(?, anonymous), status = COALESCE(?, status), closed_at = ?, updated_at = ? WHERE id = ?')
      .run(title ?? null, input.description?.trim() ?? null, input.anonymous === undefined ? null : input.anonymous ? 1 : 0, input.status ?? null, input.status === 'closed' ? now : input.status === 'open' ? null : s.closed_at, now, id);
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
  return createSurvey(db, viewer, { title: `${s.title} (copy)`, description: s.description, anonymous: s.anonymous, questions: s.questions.map(({ id: _id, ...q }) => q) });
}

/** Who a send would reach: people in the chosen orgs (or everyone) who have one of the chosen views. */
function audienceOf(db: DB, viewer: Viewer, orgIds: number[] | 'all', views: Role[]): { userId: number; orgId: number | null }[] {
  const wanted = cleanViews(views);
  if (!wanted.length) throw new HttpError(400, 'Choose who should receive the survey.', 'invalid');
  const viewSql = wanted.map((v) => HAS_VIEW('u', v)).join(' OR ');
  if (orgIds === 'all') {
    const rows = db.prepare(`SELECT u.id, (SELECT MIN(m.org_id) FROM org_members m WHERE m.user_id = u.id) AS org FROM users u WHERE u.is_demo = ? AND (${viewSql})`).all(demoFlag(viewer)) as { id: number; org: number | null }[];
    return rows.map((r) => ({ userId: r.id, orgId: r.org }));
  }
  const out = new Map<number, number>();
  for (const orgId of [...new Set(orgIds)]) {
    orgRow(db, viewer, orgId);
    const rows = db.prepare(`SELECT u.id FROM users u JOIN org_members m ON m.user_id = u.id WHERE m.org_id = ? AND u.is_demo = ? AND (${viewSql})`).all(orgId, demoFlag(viewer)) as { id: number }[];
    for (const r of rows) if (!out.has(r.id)) out.set(r.id, orgId);
  }
  return [...out].map(([userId, orgId]) => ({ userId, orgId }));
}

export function previewAudience(db: DB, viewer: Viewer, orgIds: number[] | 'all', views: Role[]): { people: number } {
  return { people: audienceOf(db, viewer, orgIds, views).length };
}

/** Send (or send to more people): adds recipients who don't have the survey yet and opens it. */
export function sendSurvey(db: DB, viewer: Viewer, id: number, orgIds: number[] | 'all', views: Role[]): SurveyDetail & { added: number } {
  const s = surveyRow(db, viewer, id);
  if (!questionsOf(db, id).length) throw new HttpError(400, 'Add at least one question before sending.', 'invalid');
  if (s.status === 'closed') throw new HttpError(400, 'Reopen the survey before sending it to more people.', 'invalid');
  const people = audienceOf(db, viewer, orgIds, views);
  if (!people.length) throw new HttpError(400, 'Nobody matches that audience yet.', 'invalid');
  const now = nowIso();
  let added = 0;
  db.transaction(() => {
    const ins = db.prepare('INSERT OR IGNORE INTO survey_recipients (survey_id, user_id, org_id, sent_at) VALUES (?, ?, ?, ?)');
    for (const p of people) added += ins.run(id, p.userId, p.orgId, now).changes;
    db.prepare(`UPDATE surveys SET status = 'open', sent_at = COALESCE(sent_at, ?), updated_at = ? WHERE id = ?`).run(now, now, id);
  })();
  return { ...getSurvey(db, viewer, id), added };
}

export function surveyResults(db: DB, viewer: Viewer, id: number, orgId: number | null = null): SurveyResults {
  const survey = getSurvey(db, viewer, id);
  const recipients = db
    .prepare(
      `SELECT r.user_id AS id, u.name, o.name AS org, r.submitted_at FROM survey_recipients r JOIN users u ON u.id = r.user_id LEFT JOIN orgs o ON o.id = r.org_id
       WHERE r.survey_id = ? ${orgId != null ? 'AND r.org_id = ?' : ''} ORDER BY u.name COLLATE NOCASE`,
    )
    .all(...(orgId != null ? [id, orgId] : [id])) as { id: number; name: string; org: string | null; submitted_at: string | null }[];
  const who = new Map(recipients.map((r) => [r.id, r]));
  const answers = (db.prepare('SELECT question_id, user_id, value FROM survey_answers WHERE survey_id = ?').all(id) as { question_id: number; user_id: number; value: string }[])
    .filter((a) => who.get(a.user_id)?.submitted_at);
  const questions: SurveyQuestionResult[] = survey.questions.map((question) => {
    const mine = answers.filter((a) => a.question_id === question.id).map((a) => ({ user: who.get(a.user_id)!, value: JSON.parse(a.value) as SurveyAnswerValue }));
    const out: SurveyQuestionResult = { question, answered: mine.length, counts: [], average: null, distribution: [], texts: [] };
    if (question.type === 'single_choice' || question.type === 'multi_choice') {
      out.counts = question.options.map((option) => ({ option, count: mine.filter((m) => (Array.isArray(m.value) ? m.value.includes(option) : m.value === option)).length }));
    } else if (question.type === 'yes_no') {
      out.counts = [{ option: 'Yes', count: mine.filter((m) => m.value === true).length }, { option: 'No', count: mine.filter((m) => m.value === false).length }];
    } else if (question.type === 'scale') {
      const nums = mine.map((m) => Number(m.value)).filter((n) => Number.isFinite(n));
      out.distribution = Array.from({ length: 11 }, (_, n) => nums.filter((x) => x === n).length);
      out.average = nums.length ? Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 10) / 10 : null;
    } else {
      out.texts = mine.filter((m) => typeof m.value === 'string' && m.value.trim()).map((m) => ({ text: String(m.value), name: survey.anonymous ? null : m.user.name, orgName: m.user.org }));
      // Anonymous answers are listed in a stable order unrelated to who wrote them.
      if (survey.anonymous) out.texts.sort((a, b) => a.text.localeCompare(b.text));
    }
    return out;
  });
  return {
    survey,
    recipients: recipients.length,
    responses: recipients.filter((r) => r.submitted_at).length,
    questions,
    people: survey.anonymous ? [] : recipients.map((r) => ({ id: r.id, name: r.name, orgName: r.org, submittedAt: r.submitted_at })),
  };
}

export function surveyCsv(db: DB, viewer: Viewer, id: number): string {
  const survey = getSurvey(db, viewer, id);
  const rows = db
    .prepare(`SELECT r.user_id AS id, u.name, u.email, o.name AS org, r.submitted_at FROM survey_recipients r JOIN users u ON u.id = r.user_id LEFT JOIN orgs o ON o.id = r.org_id WHERE r.survey_id = ? AND r.submitted_at IS NOT NULL ORDER BY r.submitted_at`)
    .all(id) as { id: number; name: string; email: string; org: string | null; submitted_at: string }[];
  const answers = db.prepare('SELECT question_id, user_id, value FROM survey_answers WHERE survey_id = ?').all(id) as { question_id: number; user_id: number; value: string }[];
  const cell = (v: unknown) => {
    let s = v == null ? '' : Array.isArray(v) ? v.join('; ') : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // never let a spreadsheet run an answer as a formula
    return `"${s.replace(/"/g, '""')}"`;
  };
  const head = [...(survey.anonymous ? [] : ['Name', 'Email']), 'Org', ...(survey.anonymous ? [] : ['Submitted']), ...survey.questions.map((q) => q.prompt)];
  const ordered = survey.anonymous ? [...rows].sort((a, b) => a.id - b.id) : rows;
  const lines = ordered.map((r) => [
    ...(survey.anonymous ? [] : [r.name, r.email]), r.org ?? '', ...(survey.anonymous ? [] : [r.submitted_at]),
    ...survey.questions.map((q) => { const a = answers.find((x) => x.question_id === q.id && x.user_id === r.id); return a ? JSON.parse(a.value) : ''; }),
  ].map(cell).join(','));
  return [head.map(cell).join(','), ...lines].join('\r\n');
}

/* ---------- Surveys: answering (everyone) ---------- */

export function pendingSurveyCount(db: DB, userId: number): number {
  return (db.prepare(`SELECT COUNT(*) AS n FROM survey_recipients r JOIN surveys s ON s.id = r.survey_id WHERE r.user_id = ? AND r.submitted_at IS NULL AND s.status = 'open'`).get(userId) as { n: number }).n;
}

export function mySurveys(db: DB, viewer: Viewer): MySurvey[] {
  const rows = db
    .prepare(
      `SELECT s.id, s.title, s.description, s.anonymous, s.status, r.sent_at, r.submitted_at, (SELECT COUNT(*) FROM survey_questions q WHERE q.survey_id = s.id) AS n
       FROM survey_recipients r JOIN surveys s ON s.id = r.survey_id
       WHERE r.user_id = ? AND (s.status = 'open' OR r.submitted_at IS NOT NULL) ORDER BY r.submitted_at IS NOT NULL, r.sent_at DESC`,
    )
    .all(viewer.user.id) as { id: number; title: string; description: string; anonymous: number; status: MySurvey['status']; sent_at: string; submitted_at: string | null; n: number }[];
  return rows.map((r) => ({ id: r.id, title: r.title, description: r.description, anonymous: !!r.anonymous, status: r.status, questionCount: r.n, sentAt: r.sent_at, submittedAt: r.submitted_at }));
}

export function mySurvey(db: DB, viewer: Viewer, id: number): MySurveyDetail {
  const base = mySurveys(db, viewer).find((s) => s.id === id);
  if (!base) throw new HttpError(404, 'Survey not found.', 'not_found');
  const answers: Record<number, SurveyAnswerValue> = {};
  for (const a of db.prepare('SELECT question_id, value FROM survey_answers WHERE survey_id = ? AND user_id = ?').all(id, viewer.user.id) as { question_id: number; value: string }[]) answers[a.question_id] = JSON.parse(a.value);
  return { ...base, questions: questionsOf(db, id), answers };
}

export function submitSurvey(db: DB, viewer: Viewer, id: number, answers: Record<string, unknown>): MySurveyDetail {
  const s = mySurvey(db, viewer, id);
  if (s.status !== 'open') throw new HttpError(400, 'This survey is closed.', 'invalid');
  if (s.submittedAt) throw new HttpError(400, 'You have already answered this survey.', 'invalid');
  const clean: { questionId: number; value: SurveyAnswerValue }[] = [];
  for (const q of s.questions) {
    const raw = answers[String(q.id)];
    let value: SurveyAnswerValue | null = null;
    if (q.type === 'short_text' || q.type === 'long_text') value = typeof raw === 'string' && raw.trim() ? raw.trim().slice(0, 4000) : null;
    else if (q.type === 'single_choice') value = typeof raw === 'string' && q.options.includes(raw) ? raw : null;
    else if (q.type === 'multi_choice') { const list = Array.isArray(raw) ? q.options.filter((o) => raw.includes(o)) : []; value = list.length ? list : null; }
    else if (q.type === 'scale') value = typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw <= 10 ? raw : null;
    else if (q.type === 'yes_no') value = typeof raw === 'boolean' ? raw : null;
    if (value === null && q.required) throw new HttpError(400, `Please answer: “${q.prompt}”`, 'invalid');
    if (value !== null) clean.push({ questionId: q.id, value });
  }
  db.transaction(() => {
    const ins = db.prepare('INSERT OR REPLACE INTO survey_answers (survey_id, question_id, user_id, value) VALUES (?, ?, ?, ?)');
    for (const a of clean) ins.run(id, a.questionId, viewer.user.id, JSON.stringify(a.value));
    db.prepare('UPDATE survey_recipients SET submitted_at = ? WHERE survey_id = ? AND user_id = ?').run(nowIso(), id, viewer.user.id);
  })();
  return mySurvey(db, viewer, id);
}
