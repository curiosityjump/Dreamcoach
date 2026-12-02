/**
 * Proposed plans and the audit trail.
 *
 * A plan is stored when the assistant proposes it: an id, the person and the signed-in session it belongs to (a hash
 * of the session token), the steps exactly as shown, and the message with placeholders. It lives 10 minutes. Run
 * executes exactly that stored plan (never a regenerated one) and deletes it, so it cannot run twice; Cancel deletes
 * it. A newer plan from the same session replaces an older one.
 *
 * The audit trail keeps who, when, the command, and each step's action, non-secret arguments and result. Never a
 * password, an invite link address, or the conversation.
 */
import crypto from 'node:crypto';
import type { DB } from '../db.ts';
import { nowIso } from '../db.ts';
import type { Viewer } from '../auth.ts';
import { HttpError } from '../commands.ts';
import { generatePassword } from '../admin.ts';
import { ASSISTANT_PLAN_MINUTES, type AssistantPlan, type AssistantRunResult, type AuditEntry, type RunStepResult } from '../../shared/adminAssistant.ts';
import { sessionHash } from './stepUp.ts';
import { StepFailed, auditArgs, fillPlaceholders, runSteps, sensitivity, toPlanSteps, type StoredStep } from './steps.ts';

export const PLAN_TTL_MS = ASSISTANT_PLAN_MINUTES * 60_000;
const AUDIT_COMMAND_MAX = 1000;
const NOT_AVAILABLE = 'That plan is not available any more. Ask again to get a new one.';

interface PlanRow { id: string; user_id: number; session_hash: string; command: string; steps: string; message: string | null; created_at: string; expires_at: string }

/** A word after "password is / to / :" is hidden before a command is kept (passwords are never typed here, but just in case). */
export const redactCommand = (command: string) => command.replace(/(pass(?:word|code|phrase)?(?:\s+(?:is|to|as|of)\s+|\s*[:=]\s*))(\S+)/gi, '$1[hidden]').slice(0, AUDIT_COMMAND_MAX);

/** Discards this session's waiting plan. Done on every new command, so only the plan shown last can ever run. */
export function dropSessionPlan(db: DB, viewer: Viewer): void {
  db.prepare('DELETE FROM admin_assistant_plans WHERE user_id = ? AND session_hash = ?').run(viewer.user.id, sessionHash(viewer.token));
}

/**
 * The command text kept with a plan and in the audit: every command of the conversation that led to it (so the
 * original request is kept, not only "yes, go ahead"), each redacted, capped, and shortened in the middle if long.
 */
export function conversationCommand(commands: string[]): string {
  const joined = commands.map((c) => redactCommand(c.trim())).filter(Boolean).join('\n→ ');
  if (joined.length <= AUDIT_COMMAND_MAX) return joined;
  const half = Math.floor((AUDIT_COMMAND_MAX - 3) / 2);
  return `${joined.slice(0, half)} … ${joined.slice(-half)}`;
}

export function storePlan(db: DB, viewer: Viewer, /** From conversationCommand(). */ command: string, steps: StoredStep[], message: string | null, now = Date.now()): AssistantPlan {
  const id = crypto.randomBytes(16).toString('base64url');
  const hash = sessionHash(viewer.token);
  db.transaction(() => {
    db.prepare('DELETE FROM admin_assistant_plans WHERE expires_at <= ?').run(new Date(now).toISOString());
    db.prepare('DELETE FROM admin_assistant_plans WHERE user_id = ? AND session_hash = ?').run(viewer.user.id, hash);
    db.prepare('INSERT INTO admin_assistant_plans (id, user_id, session_hash, command, steps, message, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, viewer.user.id, hash, command.slice(0, AUDIT_COMMAND_MAX), JSON.stringify(steps), message, new Date(now).toISOString(), new Date(now + PLAN_TTL_MS).toISOString());
  })();
  return { id, steps: toPlanSteps(steps), messageTemplate: message, expiresInMs: PLAN_TTL_MS };
}

/** The plan, if it belongs to this person AND this signed-in session. Anyone else gets "not found". */
function ownPlan(db: DB, viewer: Viewer, id: string): PlanRow {
  const row = db.prepare('SELECT * FROM admin_assistant_plans WHERE id = ?').get(id) as PlanRow | undefined;
  if (!row || row.user_id !== viewer.user.id || row.session_hash !== sessionHash(viewer.token)) throw new HttpError(404, NOT_AVAILABLE, 'plan_not_found');
  return row;
}

export function cancelPlan(db: DB, viewer: Viewer, id: string): void {
  ownPlan(db, viewer, id);
  db.prepare('DELETE FROM admin_assistant_plans WHERE id = ?').run(id);
}

export function runPlan(db: DB, viewer: Viewer, id: string, confirmed: number[], urls: { origin: string; loginUrl: string }, now = Date.now()): AssistantRunResult {
  const row = ownPlan(db, viewer, id);
  if (Date.parse(row.expires_at) <= now) {
    db.prepare('DELETE FROM admin_assistant_plans WHERE id = ?').run(id);
    throw new HttpError(410, `That plan was ready for ${ASSISTANT_PLAN_MINUTES} minutes and has expired. Nothing was changed. Ask again to get a fresh plan.`, 'plan_expired');
  }
  const steps = JSON.parse(row.steps) as StoredStep[];
  const unticked = steps.map((s, i) => (sensitivity(s) && !confirmed.includes(i + 1) ? i + 1 : 0)).filter(Boolean);
  if (unticked.length) throw new HttpError(400, `Tick step ${unticked.join(' and ')} to confirm ${unticked.length === 1 ? 'it' : 'them'}, or cancel the plan.`, 'confirm_needed');
  // Claim it: only one Run can ever execute a plan.
  if (db.prepare('DELETE FROM admin_assistant_plans WHERE id = ?').run(id).changes !== 1) throw new HttpError(404, NOT_AVAILABLE, 'plan_not_found');

  const shown = toPlanSteps(steps);
  let results: RunStepResult[];
  let out: AssistantRunResult;
  try {
    const done = runSteps(db, viewer, steps, { dry: false, origin: urls.origin, newPassword: generatePassword });
    results = shown.map((s, i) => ({ n: s.n, summary: s.summary, status: 'done', detail: done.details[i] ?? 'Done.' }));
    out = {
      outcome: 'done', steps: results,
      message: row.message ? fillPlaceholders(row.message, done.secrets, urls.loginUrl) : null,
      secrets: done.secrets.map((s) => ({ label: s.label, value: s.value })),
      error: null,
    };
  } catch (e) {
    if (!(e instanceof StepFailed)) throw e;
    const why = e.reason instanceof HttpError ? e.reason.message : 'Something went wrong on our side.';
    if (!(e.reason instanceof HttpError)) console.error('Admin assistant: a step failed unexpectedly:', e.reason instanceof Error ? e.reason.message : 'unknown');
    results = shown.map((s, i) => ({
      n: s.n, summary: s.summary,
      status: i < e.index ? 'undone' : i === e.index ? 'failed' : 'not_run',
      detail: i < e.index ? 'Undone, because a later step could not be done.' : i === e.index ? why : 'Not run.',
    }));
    out = { outcome: 'failed', steps: results, message: null, secrets: [], error: `Step ${e.index + 1} could not be done: ${why} Nothing in this plan was changed.` };
  }
  db.prepare('INSERT INTO admin_assistant_audit (user_id, user_name, is_demo, command, steps, outcome, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    viewer.user.id, viewer.user.name, viewer.isDemo ? 1 : 0, row.command,
    JSON.stringify(steps.map((s, i) => ({ n: i + 1, action: s.action, args: auditArgs(s), result: `${results[i]!.status}: ${results[i]!.detail}` }))),
    out.outcome, nowIso(),
  );
  return out;
}

export function recentAudit(db: DB, viewer: Viewer, limit = 20): AuditEntry[] {
  const rows = db.prepare('SELECT id, user_name, command, steps, outcome, created_at FROM admin_assistant_audit WHERE is_demo = ? ORDER BY created_at DESC, id DESC LIMIT ?')
    .all(viewer.isDemo ? 1 : 0, limit) as { id: number; user_name: string; command: string; steps: string; outcome: 'done' | 'failed'; created_at: string }[];
  return rows.map((r) => ({ id: r.id, at: r.created_at, who: r.user_name, command: r.command, outcome: r.outcome, steps: JSON.parse(r.steps) }));
}
