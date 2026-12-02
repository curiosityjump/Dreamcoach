/**
 * Admin and Director: who may do what.
 *
 * Admin runs the platform (orgs, accounts, views, passwords, data). Director runs the program (metrics,
 * dreamers, surveys, groups, KPIs, projects). What a request may do follows the view the session is USING
 * (`viewer.user.role`), exactly like every other check in the app: someone who holds both views switches
 * to Admin for platform work, and the Admin view on its own reaches nothing a dreamer wrote or rated.
 *
 * Everything here is enforced on the server; the client only hides or disables what would be refused.
 */
import type { Request, Response, NextFunction } from 'express';
import type { DB } from './db.ts';
import { HAS_VIEW, parseViews, type Viewer } from './auth.ts';
import { HttpError } from './commands.ts';
import type { Role } from '../shared/types.ts';

export const isAdmin = (v: Viewer) => v.user.role === 'admin';
const demoFlag = (v: Viewer) => (v.isDemo ? 1 : 0);

/** Route guard: only the Admin view passes. `what` finishes the sentence "Only an Admin can …". */
export function requireAdmin(what: string) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.viewer) { res.status(401).json({ error: 'Please sign in.', code: 'unauthenticated' }); return; }
    if (!isAdmin(req.viewer)) { res.status(403).json({ error: `Only an Admin can ${what}.`, code: 'forbidden' }); return; }
    next();
  };
}

/** Route guard for program areas (groups, KPIs, projects): the Admin view has no part in them. */
export function notForAdminView(req: Request, res: Response, next: NextFunction): void {
  if (req.viewer && isAdmin(req.viewer)) { res.status(403).json({ error: 'This is not part of the Admin view. Switch to another view to open it.', code: 'forbidden' }); return; }
  next();
}

/* ---------- People ---------- */

/** The views only an Admin may grant or remove. */
const PLATFORM_VIEWS: Role[] = ['director', 'admin'];

/** What a Director (not in the Admin view) may not change about a person. Throws 403; 404 across realms. */
export function guardPersonPatch(db: DB, viewer: Viewer, userId: number, patch: { views?: Role[]; password?: string }): void {
  if (isAdmin(viewer)) return;
  const u = db.prepare('SELECT role, views FROM users WHERE id = ? AND is_demo = ?').get(userId, demoFlag(viewer)) as { role: string; views: string } | undefined;
  if (!u) throw new HttpError(404, 'Person not found.', 'not_found');
  if (patch.password !== undefined) throw new HttpError(403, 'Only an Admin can reset passwords.', 'forbidden');
  if (patch.views) {
    const current = parseViews(u.views, u.role as Role);
    if (PLATFORM_VIEWS.some((v) => current.includes(v) !== patch.views!.includes(v))) {
      throw new HttpError(403, 'Only an Admin can grant or remove the Director and Admin views.', 'forbidden');
    }
  }
}

/** Refuses (409) to take the Admin view from, or remove, the only Admin left in that person's realm. */
export function assertNotLastAdmin(db: DB, userId: number): void {
  const u = db.prepare('SELECT is_demo FROM users WHERE id = ?').get(userId) as { is_demo: number } | undefined;
  if (!u) return;
  const others = db.prepare(`SELECT COUNT(*) AS n FROM users u WHERE u.is_demo = ? AND u.id <> ? AND ${HAS_VIEW('u', 'admin')}`).get(u.is_demo, userId) as { n: number };
  if (!others.n) throw new HttpError(409, 'This is the only Admin. Give someone else the Admin view first, so there is always one.', 'last_admin');
}

/* ---------- Invite links ---------- */

/** No link grants Admin, whoever asks; only an Admin makes or changes a link that grants Director. */
export function guardLinkViews(viewer: Viewer, views: Role[] | undefined): void {
  if (!views) return;
  if (views.includes('admin')) throw new HttpError(403, 'An invite link cannot grant the Admin view. An Admin gives it to a person from People.', 'forbidden');
  if (views.includes('director') && !isAdmin(viewer)) throw new HttpError(403, 'Only an Admin can create an invite link that grants the Director view.', 'forbidden');
}

/** A Director may not edit, pause, re-address or delete an existing link that grants Director. 404 across realms. */
export function guardExistingLink(db: DB, viewer: Viewer, linkId: number): void {
  if (isAdmin(viewer)) return;
  const l = db.prepare('SELECT l.views FROM invite_links l JOIN orgs o ON o.id = l.org_id WHERE l.id = ? AND o.is_demo = ?').get(linkId, demoFlag(viewer)) as { views: string } | undefined;
  if (!l) throw new HttpError(404, 'Invite link not found.', 'not_found');
  if (parseViews(l.views, 'dreamer').includes('director')) throw new HttpError(403, 'Only an Admin can change an invite link that grants the Director view.', 'forbidden');
}

/* ---------- Data ---------- */

/**
 * Exports and imports that hold no coaching or program content. The Admin view alone gets these; every
 * other dataset (anything not listed, including ones added later) also needs the account to hold the
 * Director view, so an Admin-only account can never read what dreamers wrote or rated through an export.
 */
const PLATFORM_EXPORTS = new Set(['people', 'orgs']);
const PLATFORM_IMPORTS = new Set(['people', 'orgs']);
export const PROGRAM_DATA_MESSAGE = 'This contains coaching or program data. It needs the Director view on your account as well as Admin.';

export function mayUseDataset(viewer: Viewer, kind: 'export' | 'import', key: string): boolean {
  return (kind === 'export' ? PLATFORM_EXPORTS : PLATFORM_IMPORTS).has(key) || viewer.views.includes('director');
}
export function guardDataset(viewer: Viewer, kind: 'export' | 'import', key: string): void {
  if (!mayUseDataset(viewer, kind, key)) throw new HttpError(403, PROGRAM_DATA_MESSAGE, 'forbidden');
}

/* ---------- Setup and migration ---------- */

/** First-run setup stays open only while no real Director or Admin exists. */
export function needsSetup(db: DB): boolean {
  return !db.prepare(`SELECT 1 FROM users u WHERE u.is_demo = 0 AND (${HAS_VIEW('u', 'director')} OR ${HAS_VIEW('u', 'admin')}) LIMIT 1`).get();
}

/**
 * Startup migration, safe to run every time: in each realm (real, sample) that has no Admin, the
 * earliest-created person with the Director view gains the Admin view. Only that one `views` value
 * changes; their landing view, password and everything else stay as they were. Returns the ids changed.
 */
export function ensureAdminViews(db: DB): number[] {
  const changed: number[] = [];
  db.transaction(() => {
    for (const realm of [0, 1]) {
      const rows = db.prepare('SELECT id, role, views FROM users WHERE is_demo = ? ORDER BY created_at, id').all(realm) as { id: number; role: string; views: string }[];
      const people = rows.map((r) => ({ id: r.id, views: parseViews(r.views, r.role as Role) }));
      if (people.some((p) => p.views.includes('admin'))) continue;
      const first = people.find((p) => p.views.includes('director'));
      if (!first) continue;
      db.prepare('UPDATE users SET views = ? WHERE id = ?').run(JSON.stringify([...first.views, 'admin']), first.id);
      changed.push(first.id);
    }
  })();
  return changed;
}
