import { Router } from 'express';
import { z } from 'zod';
import {
  SESSION_COOKIE,
  checkLockout,
  clearFailures,
  createAuthSession,
  destroyAuthSession,
  recordFailure,
  setPrivateUnlocked,
  toUser,
  verifyPassword,
  hashPassword,
  loadViewer,
  mayIncludeDummy,
  requireAuth,
} from '../auth.ts';
import type { AuthState } from '../../shared/types.ts';
import type { Viewer } from '../auth.ts';
import type { DB } from '../db.ts';
import * as admin from '../admin.ts';
import { needsSetup } from '../access.ts';
import { assertCanSignInAs, recordSignInAs } from '../dummy.ts';
import { ALWAYS_REAL, includingDummies, withDummies } from '../dummySql.ts';
import { authCreditsFor, pendingCreditRequestCount } from '../credits.ts';

export const authRouter = Router();

function authState(db: DB, v: Viewer): AuthState {
  // After a view switch the request's flag may belong to the view just left: only the view in use now decides (#189).
  const include = includingDummies() && mayIncludeDummy(v);
  return withDummies(include, () => authStateFor(db, v, include));
}

function authStateFor(db: DB, v: Viewer, includeDummy: boolean): AuthState {
  const coaches = db.prepare('SELECT 1 FROM dreamers WHERE coach_user_id = ? LIMIT 1').get(v.user.id);
  return {
    user: v.user,
    privateUnlocked: v.privateUnlocked,
    privateUnlockedUntil: v.privateUnlockedUntil,
    // Relative, so the browser can time the re-hide without trusting its own clock to agree with ours.
    privateUnlockedForMs: v.privateUnlockedUntil ? Math.max(0, Date.parse(v.privateUnlockedUntil) - Date.now()) : null,
    dreamerId: v.dreamerId,
    coachesDreamers: !!coaches,
    views: v.views,
    isDemo: v.isDemo,
    orgs: admin.orgsOf(db, v.user.id),
    pendingSurveys: admin.pendingSurveyCount(db, v),
    credits: authCreditsFor(db, v),
    pendingCreditRequests: pendingCreditRequestCount(db, v),
    includeDummy,
    dummyAccounts: mayIncludeDummy(v) ? (db.prepare('SELECT COUNT(*) AS n FROM users WHERE is_demo = ? AND is_dummy = 1').get(v.isDemo ? 1 : 0) as { n: number }).n : 0,
  };
}

const cookieOpts = { httpOnly: true, sameSite: 'lax' as const, path: '/', secure: process.env.DC_SECURE_COOKIES === '1' };

authRouter.post('/login', (req, res) => {
  const parsed = z.object({ email: z.string().trim().email(), password: z.string().min(1) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Enter your email and password.', code: 'invalid' });
  const { email, password } = parsed.data;
  const key = `login:${email.toLowerCase()}`;
  const lock = checkLockout(req.db, key);
  if (lock.locked) return res.status(429).json({ error: `Too many attempts. Try again in ${lock.retryAfterSec}s.`, code: 'locked' });
  const row = req.db.prepare('SELECT id, email, name, role, password_hash, created_at FROM users WHERE email = ?').get(email) as
    | { id: number; email: string; name: string; role: string; password_hash: string; created_at: string }
    | undefined;
  if (!row || !verifyPassword(password, row.password_hash)) {
    recordFailure(req.db, key);
    return res.status(401).json({ error: 'That email and password don’t match.', code: 'bad_credentials' });
  }
  clearFailures(req.db, key);
  // Signing in always starts a fresh session with private entries hidden.
  if (req.cookies?.[SESSION_COOKIE]) destroyAuthSession(req.db, req.cookies[SESSION_COOKIE]);
  const token = createAuthSession(req.db, row.id);
  res.cookie(SESSION_COOKIE, token, cookieOpts);
  const viewer = loadViewer(req.db, token)!;
  res.json(authState(req.db, viewer));
});

authRouter.post('/logout', (req, res) => {
  const token = req.cookies?.[SESSION_COOKIE];
  if (token) destroyAuthSession(req.db, token);
  res.clearCookie(SESSION_COOKIE, cookieOpts);
  res.json({ ok: true });
});

authRouter.get('/me', requireAuth, (req, res) => {
  res.json(authState(req.db, req.viewer!));
});

/**
 * Sign in as a dummy dreamer (owner decision #188), from People in the Admin or Director view: this browser's session
 * ends and a new one starts as the dummy, so the owner sees the dreamer side. Refused for any real account, another
 * realm, or a dummy with more than the Dreamer view (dummy.ts). Logged in account_audit.
 */
authRouter.post('/sign-in-as', requireAuth, (req, res) => {
  const parsed = z.object({ userId: z.number().int() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Choose a dummy account.', code: 'invalid' });
  const v = req.viewer!;
  const target = assertCanSignInAs(req.db, v, parsed.data.userId);
  const token = req.db.transaction(() => {
    recordSignInAs(req.db, v, target);
    destroyAuthSession(req.db, v.token);
    return createAuthSession(req.db, target.id);
  })();
  res.cookie(SESSION_COOKIE, token, cookieOpts);
  res.json(authState(req.db, loadViewer(req.db, token)!));
});

/** Switch this session to another of the person's enabled views. Private entries hide again. */
authRouter.post('/view', requireAuth, (req, res) => {
  const v = req.viewer!;
  const parsed = z.object({ view: z.enum(['dreamer', 'coach', 'director', 'admin']) }).safeParse(req.body);
  if (!parsed.success || !v.views.includes(parsed.data.view)) return res.status(403).json({ error: 'That view is not enabled for your account.', code: 'forbidden' });
  // Switching view also ends "Confirm it's you" (Admin assistant): it belongs to the Admin view it was given in.
  req.db.prepare('UPDATE auth_sessions SET active_view = ?, private_unlocked_until = NULL, elevated_until = NULL WHERE token = ?').run(parsed.data.view, v.token);
  res.json(authState(req.db, loadViewer(req.db, v.token)!));
});

/** First-run setup: open only while no real Director or Admin exists. The account it creates holds both views. */
authRouter.get('/setup', (req, res) => res.json({ needed: needsSetup(req.db) }));
authRouter.post('/setup', (req, res) => {
  const parsed = z.object({ name: z.string().trim().min(1).max(120), email: z.string().trim().email().max(200), password: z.string().min(8).max(200) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Enter your name, email and a password of at least 8 characters.', code: 'invalid' });
  const email = parsed.data.email.toLowerCase();
  // Checked and written in one transaction, so two people cannot both claim the first account.
  const userId = req.db.transaction(() => {
    if (!needsSetup(req.db)) return null;
    if (req.db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) return -1;
    return Number(req.db.prepare(`INSERT INTO users (email, password_hash, name, role, created_at, views, is_demo) VALUES (?, ?, ?, 'director', ?, '["director","admin"]', 0)`)
      .run(email, hashPassword(parsed.data.password), parsed.data.name, new Date().toISOString()).lastInsertRowid);
  })();
  if (userId === null) return res.status(410).json({ error: 'Dream Coach has already been set up. Sign in instead.', code: 'setup_done' });
  if (userId === -1) return res.status(409).json({ error: 'That email already has an account.', code: 'email_taken' });
  admin.ensureProgram(req.db, false);
  if (req.cookies?.[SESSION_COOKIE]) destroyAuthSession(req.db, req.cookies[SESSION_COOKIE]);
  const token = createAuthSession(req.db, userId);
  res.cookie(SESSION_COOKIE, token, cookieOpts);
  res.status(201).json(authState(req.db, loadViewer(req.db, token)!));
});

/** What an invite link offers (public: the sign-up page reads it before anyone has an account). */
authRouter.get('/invite/:token', (req, res) => {
  res.json(admin.previewInvite(req.db, String(req.params.token)));
});

/** Create an account through an invite link and sign in. */
authRouter.post('/invite/:token/accept', (req, res) => {
  const parsed = z.object({ name: z.string().trim().min(1).max(120), email: z.string().trim().email().max(200), password: z.string().min(1).max(200) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Enter your name, email and a password.', code: 'invalid' });
  const key = `invite:${String(req.params.token)}`;
  const lock = checkLockout(req.db, key);
  if (lock.locked) return res.status(429).json({ error: `Too many attempts. Try again in ${lock.retryAfterSec}s.`, code: 'locked' });
  let userId: number;
  try {
    userId = admin.acceptInvite(req.db, String(req.params.token), parsed.data);
  } catch (e) {
    recordFailure(req.db, key);
    throw e;
  }
  if (req.cookies?.[SESSION_COOKIE]) destroyAuthSession(req.db, req.cookies[SESSION_COOKIE]);
  const token = createAuthSession(req.db, userId);
  res.cookie(SESSION_COOKIE, token, cookieOpts);
  res.status(201).json(authState(req.db, loadViewer(req.db, token)!));
});

/** A signed-in person joins the link's org and gains its views. */
authRouter.post('/invite/:token/join', requireAuth, (req, res) => {
  admin.joinWithInvite(req.db, req.viewer!, String(req.params.token));
  res.json(authState(req.db, loadViewer(req.db, req.viewer!.token)!));
});

/** Reveal private entries for this session — requires the account password again. */
authRouter.post('/privacy/unlock', requireAuth, (req, res) => {
  const v = req.viewer!;
  if (v.user.role !== 'dreamer') return res.status(403).json({ error: 'Only dreamers have private entries.', code: 'forbidden' });
  const parsed = z.object({ password: z.string().min(1) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Enter your password.', code: 'invalid' });
  const key = `unlock:${v.user.id}`;
  const lock = checkLockout(req.db, key);
  if (lock.locked) return res.status(429).json({ error: `Too many attempts. Try again in ${lock.retryAfterSec}s.`, code: 'locked' });
  const row = req.db.prepare('SELECT password_hash FROM users WHERE id = ?').get(v.user.id) as { password_hash: string };
  if (!verifyPassword(parsed.data.password, row.password_hash)) {
    recordFailure(req.db, key);
    return res.status(401).json({ error: 'That password isn’t right.', code: 'bad_credentials' });
  }
  clearFailures(req.db, key);
  setPrivateUnlocked(req.db, v.token, true);
  res.json(authState(req.db, loadViewer(req.db, v.token)!));
});

/** Hide private entries immediately — no confirmation needed. */
authRouter.post('/privacy/lock', requireAuth, (req, res) => {
  const v = req.viewer!;
  setPrivateUnlocked(req.db, v.token, false);
  res.json(authState(req.db, loadViewer(req.db, v.token)!));
});

/** Demo helper: list the demo accounts (names + emails only; never password hashes). */
authRouter.get('/demo-accounts', (req, res) => {
  const rows = req.db
    .prepare(
      `SELECT u.id, u.email, u.name, u.role, c.name AS coach_name,
              (SELECT COUNT(*) FROM dreamers d2 JOIN users u2 ON u2.id = d2.user_id WHERE d2.coach_user_id = u.id AND ${ALWAYS_REAL('u2')}) AS dreamer_count
       FROM users u LEFT JOIN dreamers d ON d.user_id = u.id LEFT JOIN users c ON c.id = d.coach_user_id
       WHERE u.is_demo = 1 AND ${ALWAYS_REAL('u')}
       ORDER BY CASE u.role WHEN 'director' THEN 0 WHEN 'coach' THEN 1 ELSE 2 END, u.name`,
    )
    .all() as { id: number; email: string; name: string; role: string; coach_name: string | null; dreamer_count: number }[];
  res.json(rows.map((r) => ({ ...toUser(r), coachName: r.coach_name, dreamerCount: r.dreamer_count })));
});
