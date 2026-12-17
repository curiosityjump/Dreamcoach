/**
 * Dummy accounts (owner decision #188): made-up people an Admin or Director adds at will to practise with, with no
 * email or password to type.
 *
 * - The server makes the sign-in: a reserved address that can never receive mail (`dummy-…@dummy.dreamcoach.invalid`;
 *   `.invalid` is reserved by RFC 2606 / 6761, see isExampleEmail) and a generated password, returned once and never
 *   stored or logged.
 * - `users.is_dummy` marks them. They take part in everything (Dream Credits and surveys too, #189) and are listed with a
 *   "Dummy" tag, but every figure, result and export leaves them out unless a Director includes dummy data (dummySql.ts).
 * - Only a dummy account can be deleted outright, with everything that is theirs. Everything is scoped to the viewer's
 *   realm, as in admin.ts.
 */
import crypto from 'node:crypto';
import type { DB } from './db.ts';
import { nowIso } from './db.ts';
import { HAS_VIEW, parseViews, type Viewer } from './auth.ts';
import { HttpError } from './commands.ts';
import { createAccount, generatePassword, listPeople } from './admin.ts';
import { assertNotLastAdmin } from './access.ts';
import { ALWAYS_REAL_DREAMER } from './dummySql.ts';
import type { CreatedDummy, DeletedDummies, DummyAccountInput, DummyDefaults, Person, Role } from '../shared/types.ts';

const demoFlag = (v: Viewer) => (v.isDemo ? 1 : 0);
export const DUMMY_DOMAIN = 'dummy.dreamcoach.invalid';
export const MAX_DUMMIES_AT_ONCE = 20;

const FIRST = ['Avery', 'Blake', 'Casey', 'Dakota', 'Emery', 'Finley', 'Harper', 'Indigo', 'Jules', 'Kai', 'Lane', 'Marlow', 'Noel', 'Oakley', 'Parker', 'Quinn', 'Reese', 'Sage', 'Tatum', 'Wren', 'Rowan', 'Skyler', 'Ellis', 'Hollis'];
const LAST = ['Ashford', 'Brightwater', 'Clearbrook', 'Dalton', 'Evergreen', 'Fairweather', 'Goodwin', 'Hartley', 'Juniper', 'Kingsley', 'Larkspur', 'Meadows', 'Northcott', 'Oakridge', 'Pemberton', 'Rivers', 'Stillwater', 'Thornbury', 'Underhill', 'Whitlock'];

/** A friendly made-up name nobody in the viewer's realm has (case aside), avoiding `taken` too. */
export function dummyName(db: DB, viewer: Viewer, taken: Set<string> = new Set()): string {
  const used = (n: string) => taken.has(n.toLowerCase()) || !!db.prepare('SELECT 1 FROM users WHERE name = ? COLLATE NOCASE AND is_demo = ?').get(n, demoFlag(viewer));
  for (let i = 0; i < 60; i++) {
    const n = `${FIRST[crypto.randomInt(FIRST.length)]} ${LAST[crypto.randomInt(LAST.length)]}`;
    if (!used(n)) return n;
  }
  const base = `${FIRST[crypto.randomInt(FIRST.length)]} ${LAST[crypto.randomInt(LAST.length)]}`;
  for (let k = 2; ; k++) if (!used(`${base} ${k}`)) return `${base} ${k}`;
}

/** A sign-in address that can never reach anyone: unique, random and under a reserved domain. */
export const dummyEmail = () => `dummy-${crypto.randomBytes(6).toString('hex')}@${DUMMY_DOMAIN}`;

/** The views this viewer may give a dummy: only an Admin grants Director (#63), and no dummy is ever an Admin. */
export const dummyViewsFor = (viewer: Viewer): Role[] => (viewer.user.role === 'admin' ? ['dreamer', 'coach', 'director'] : ['dreamer', 'coach']);

/**
 * Everything the Add dummy account dialog starts with. Coach: the viewer when they coach (a Director may coach people
 * directly, as Add account allows), else the first coach.
 */
export function dummyDefaults(db: DB, viewer: Viewer): DummyDefaults {
  const coaches = db.prepare(`SELECT u.id FROM users u WHERE u.is_demo = ? AND (${HAS_VIEW('u', 'coach')} OR ${HAS_VIEW('u', 'director')}) ORDER BY u.is_dummy, ${HAS_VIEW('u', 'coach')} DESC, u.name COLLATE NOCASE, u.id`).all(demoFlag(viewer)) as { id: number }[];
  const meCoach = (viewer.views.includes('coach') || viewer.views.includes('director')) && coaches.some((c) => c.id === viewer.user.id);
  const org = db.prepare('SELECT o.id FROM org_members m JOIN orgs o ON o.id = m.org_id WHERE m.user_id = ? AND o.archived_at IS NULL AND o.is_demo = ? ORDER BY o.name COLLATE NOCASE LIMIT 1').get(viewer.user.id, demoFlag(viewer)) as { id: number } | undefined;
  return { name: dummyName(db, viewer), coachUserId: meCoach ? viewer.user.id : (coaches[0]?.id ?? null), orgIds: org ? [org.id] : [], views: dummyViewsFor(viewer) };
}

function audit(db: DB, viewer: Viewer, action: 'dummy_created' | 'dummy_deleted' | 'dummy_sign_in', target: { id: number; name: string }) {
  db.prepare('INSERT INTO account_audit (actor_user_id, actor_name, is_demo, action, target_user_id, target_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(viewer.user.id, viewer.user.name, demoFlag(viewer), action, target.id, target.name, nowIso());
}

/**
 * Adds 1–20 dummy accounts in one go. Nothing is required: a name is made up for each (a given name is used when adding
 * one), the address and password are generated, and the views, coach and orgs default as dummyDefaults says. Uses the
 * same rules as Add account (createAccount), so a dreamer gets a profile, its coach and its program.
 */
export function createDummies(db: DB, viewer: Viewer, input: DummyAccountInput): CreatedDummy[] {
  const count = input.count ?? 1;
  if (!Number.isInteger(count) || count < 1 || count > MAX_DUMMIES_AT_ONCE) throw new HttpError(400, `Add between 1 and ${MAX_DUMMIES_AT_ONCE} dummy accounts at a time.`, 'invalid');
  const allowed = dummyViewsFor(viewer);
  if (input.views.includes('admin')) throw new HttpError(400, 'A dummy account cannot have the Admin view.', 'invalid');
  if (input.views.some((v) => !allowed.includes(v))) throw new HttpError(403, 'Only an Admin can give a dummy account the Director view.', 'forbidden');
  const given = input.name?.trim();
  if (given && given.length > 120) throw new HttpError(400, 'Keep the name under 120 characters.', 'invalid');
  // Left out, the coach and orgs are the dialog's defaults; null (no coach) and [] (no org) are kept as chosen.
  const defaults = input.coachUserId === undefined || input.orgIds === undefined ? dummyDefaults(db, viewer) : null;
  const coachUserId = input.coachUserId === undefined ? defaults!.coachUserId : input.coachUserId;
  const orgIds = input.orgIds ?? defaults!.orgIds;
  return db.transaction(() => {
    const taken = new Set<string>();
    const out: CreatedDummy[] = [];
    for (let i = 0; i < count; i++) {
      const name = count === 1 && given ? given : dummyName(db, viewer, taken);
      taken.add(name.toLowerCase());
      let email = dummyEmail();
      while (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) email = dummyEmail();
      const password = generatePassword();
      const person = createAccount(db, viewer, { name, email, password, views: input.views, orgIds, coachUserId: input.views.includes('dreamer') ? coachUserId : null }, { dummy: true });
      audit(db, viewer, 'dummy_created', person);
      out.push({ person, email, password });
    }
    return out;
  })();
}

/* ---------- Deleting ---------- */

interface Fk { table: string; from: string; to: string; onDelete: string; notNull: boolean }

/** Every foreign key in the database that points at `parent`, read from SQLite itself so a table added later is covered. */
function refsTo(db: DB, parent: string): Fk[] {
  const tables = (db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`).all() as { name: string }[]).map((t) => t.name);
  const out: Fk[] = [];
  for (const table of tables) {
    const cols = db.prepare(`PRAGMA table_info("${table}")`).all() as { name: string; notnull: number }[];
    for (const fk of db.prepare(`PRAGMA foreign_key_list("${table}")`).all() as { table: string; from: string; to: string | null; on_delete: string }[]) {
      if (fk.table !== parent) continue;
      out.push({ table, from: fk.from, to: fk.to ?? 'id', onDelete: fk.on_delete.toUpperCase(), notNull: !!cols.find((c) => c.name === fk.from)?.notnull });
    }
  }
  return out;
}

/** SQLite clears these itself when the parent row goes. */
const handledBySqlite = (fk: Fk) => fk.onDelete === 'CASCADE' || fk.onDelete === 'SET NULL';

/** Deletes the rows of `table` matching `where`, and first, recursively, every row that would still point at them. */
function purge(db: DB, table: string, where: string, params: unknown[], depth = 0): void {
  if (depth > 10) throw new Error(`purge: ${table} nested too deep`);
  for (const fk of refsTo(db, table)) {
    if (handledBySqlite(fk)) continue;
    purge(db, fk.table, `"${fk.from}" IN (SELECT "${fk.to}" FROM "${table}" WHERE ${where})`, params, depth + 1);
  }
  db.prepare(`DELETE FROM "${table}" WHERE ${where}`).run(...params);
}

/** What a record a dummy is still named on reads as, for the "kept" note. */
const SHARED_LABEL: Record<string, string> = {
  'coaching_sessions.coach_user_id': 'one-on-ones they ran',
  'actions.created_by': 'intention items they wrote for someone else',
  'action_updates.created_by': 'intention item updates they wrote for someone else',
  'ratings.recorded_by': 'ratings they recorded for someone else',
  'dream_progress.recorded_by': 'progress they recorded for someone else',
  'journal_entries.author_id': 'notes they wrote for someone else',
  'groups.facilitator_user_id': 'groups they facilitate',
  'group_sessions.started_by': 'group sessions they started',
  'projects.created_by': 'team projects they created',
  'tasks.created_by': 'team tasks they created',
  'team_ideas.created_by': 'team ideas they added',
  'task_comments.author_id': 'task comments they wrote',
  'surveys.created_by': 'surveys they made',
  'invite_links.created_by': 'invite links they made',
};


/** Who decided or changed a person's Dream Credits: never cleared on a real person's record (#189). */
const CREDIT_TRAIL: [string, string][] = [
  ['credit_requests', 'decided_by'], ['credit_adjustments', 'created_by'], ['credit_adjustments', 'undone_by'],
  ['program_enrollments', 'created_by'], ['program_event_attendance', 'recorded_by'],
];

/** Deletes the rows that are this person's own: their dreamer profile and everything under it, enrollments, credits, attendance. */
function purgeOwn(db: DB, userId: number): void {
  for (const fk of refsTo(db, 'users')) if (!handledBySqlite(fk) && fk.from === 'user_id') purge(db, fk.table, '"user_id" = ?', [userId]);
}

/** Records belonging to other people that still name this person where a name is required, e.g. a session they ran. */
function stillNamedOn(db: DB, userId: number): string | null {
  const parts: string[] = [];
  for (const fk of refsTo(db, 'users')) {
    if (handledBySqlite(fk) || fk.from === 'user_id' || !fk.notNull) continue;
    const n = (db.prepare(`SELECT COUNT(*) AS n FROM "${fk.table}" WHERE "${fk.from}" = ?`).get(userId) as { n: number }).n;
    if (n) parts.push(`${n} ${SHARED_LABEL[`${fk.table}.${fk.from}`] ?? `${fk.table.replace(/_/g, ' ')} records`}`);
  }
  // A real dreamer they coach would be left with no coach, unseen: so they are kept until that dreamer has another coach.
  const coached = (db.prepare(`SELECT COUNT(*) AS n FROM dreamers d WHERE d.coach_user_id = ? AND ${ALWAYS_REAL_DREAMER('d.id')}`).get(userId) as { n: number }).n;
  if (coached) parts.push(`coach of ${coached} real ${coached === 1 ? 'dreamer' : 'dreamers'}`);
  // A dummy Director who decided or changed a real person's Dream Credits (#189): clearing their name would leave that
  // person's credit record without who did it, so they are kept until those records are someone else's to explain.
  const credits = CREDIT_TRAIL.reduce((n, [table, column]) => n + (db.prepare(`SELECT COUNT(*) AS n FROM "${table}" t JOIN users o ON o.id = t.user_id WHERE t."${column}" = ? AND o.is_dummy = 0`).get(userId) as { n: number }).n, 0);
  if (credits) parts.push(`${credits} Dream Credits ${credits === 1 ? 'record' : 'records'} of real people they decided or changed`);
  return parts.length ? `still named on other people’s records (${parts.join(', ')})` : null;
}

/**
 * Removes one dummy account and everything that is theirs, in one transaction. When records that belong to someone else
 * still need their name (a session they ran with a real dreamer, a team task they created), nothing changes: 409.
 */
function removeOne(db: DB, viewer: Viewer, u: { id: number; name: string; views: string; role: string }): void {
  db.transaction(() => {
    // A safeguard for a dummy given a view it should not keep: the realm always keeps an Admin and a Director.
    const views = parseViews(u.views, u.role as Role);
    if (views.includes('admin')) assertNotLastAdmin(db, u.id);
    if (views.includes('director') && !(db.prepare(`SELECT COUNT(*) AS n FROM users x WHERE x.is_demo = ? AND x.id <> ? AND ${HAS_VIEW('x', 'director')}`).get(demoFlag(viewer), u.id) as { n: number }).n) {
      throw new HttpError(409, `${u.name} is the only Director, so nothing was deleted. Give someone else the Director view first.`, 'last_director');
    }
    purgeOwn(db, u.id);
    const why = stillNamedOn(db, u.id);
    if (why) throw new HttpError(409, `${u.name} is ${why}, so nothing was deleted. Delete the dummy dreamers they work with first, or move those records (and any real dreamers they coach) to someone else.`, 'dummy_in_use');
    // Their name on someone else's row where it is optional (who made, decided or recorded it) is cleared.
    for (const fk of refsTo(db, 'users')) {
      if (!handledBySqlite(fk) && fk.from !== 'user_id') db.prepare(`UPDATE "${fk.table}" SET "${fk.from}" = NULL WHERE "${fk.from}" = ?`).run(u.id);
    }
    db.prepare('DELETE FROM users WHERE id = ?').run(u.id);
    audit(db, viewer, 'dummy_deleted', u);
  })();
}

function dummyRow(db: DB, viewer: Viewer, userId: number): { id: number; name: string; views: string; role: string } {
  const u = db.prepare('SELECT id, name, views, role, is_dummy FROM users WHERE id = ? AND is_demo = ?').get(userId, demoFlag(viewer)) as { id: number; name: string; views: string; role: string; is_dummy: number } | undefined;
  if (!u) throw new HttpError(404, 'Person not found.', 'not_found');
  if (!u.is_dummy) throw new HttpError(403, 'Only a dummy account can be deleted or signed in as. Real accounts are never removed this way.', 'not_dummy');
  return u;
}

/** Only an Admin deletes a dummy that has the Director (or, against the rules, the Admin) view. */
const adminOnly = (u: { views: string; role: string }) => parseViews(u.views, u.role as Role).some((v) => v === 'director' || v === 'admin');
const ADMIN_ONLY_MSG = 'Only an Admin can delete a dummy account with the Director view.';

function guardDelete(viewer: Viewer, u: { id: number; views: string; role: string }) {
  if (u.id === viewer.user.id) throw new HttpError(400, 'You cannot delete the account you are signed in with.', 'invalid');
  if (viewer.user.role !== 'admin' && adminOnly(u)) throw new HttpError(403, ADMIN_ONLY_MSG, 'forbidden');
}

export function deleteDummy(db: DB, viewer: Viewer, userId: number): void {
  const u = dummyRow(db, viewer, userId);
  guardDelete(viewer, u);
  removeOne(db, viewer, u);
}

/**
 * Deletes every dummy account in the viewer's realm that this viewer may delete. Dummy dreamers go first, so a dummy
 * coach whose only sessions were with them goes too; one still named on a real person's records is kept and listed.
 */
export function deleteAllDummies(db: DB, viewer: Viewer): DeletedDummies {
  const rows = db.prepare(`SELECT id, name, views, role FROM users WHERE is_demo = ? AND is_dummy = 1 AND id <> ? ORDER BY ${HAS_VIEW('users', 'coach')} OR ${HAS_VIEW('users', 'director')}, id`)
    .all(demoFlag(viewer), viewer.user.id) as { id: number; name: string; views: string; role: string }[];
  const kept: DeletedDummies['kept'] = [];
  let deleted = 0;
  for (const u of rows) {
    if (viewer.user.role !== 'admin' && adminOnly(u)) { kept.push({ name: u.name, reason: ADMIN_ONLY_MSG }); continue; }
    try { removeOne(db, viewer, u); deleted++; } catch (e) {
      if (e instanceof HttpError && (e.code === 'dummy_in_use' || e.code === 'last_admin' || e.code === 'last_director')) { kept.push({ name: u.name, reason: e.message }); continue; }
      throw e;
    }
  }
  return { deleted, kept };
}

/* ---------- Signing in as a dummy ---------- */

/**
 * Who "Sign in as" may open: a dummy account in the viewer's realm whose only view is Dreamer. Such an account sees only
 * its own made-up entries, so signing in as it can never show anyone a real person's data. A dummy coach or Director could
 * be given real people to look at, so those are reached with the password shown when they were made, like any account.
 */
export function assertCanSignInAs(db: DB, viewer: Viewer, userId: number): { id: number; name: string } {
  if (viewer.user.role !== 'admin' && viewer.user.role !== 'director') throw new HttpError(403, 'Only an Admin or a Director can sign in as a dummy account.', 'forbidden');
  const u = dummyRow(db, viewer, userId);
  const views = parseViews(u.views, u.role as Role);
  if (views.length !== 1 || views[0] !== 'dreamer') throw new HttpError(403, 'Sign in as works for dummy dreamers only. Use the email and password shown when this account was added.', 'forbidden');
  return u;
}

export function recordSignInAs(db: DB, viewer: Viewer, u: { id: number; name: string }): void {
  audit(db, viewer, 'dummy_sign_in', u);
}

/** The dummy accounts of the viewer's realm, as People lists them (for tests and the Delete all count). */
export const listDummies = (db: DB, viewer: Viewer): Person[] => listPeople(db, viewer).filter((p) => p.isDummy);
