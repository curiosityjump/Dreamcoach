/**
 * The changes the Admin assistant can put in a plan, and how a plan runs.
 *
 * Every step runs through the SAME server functions and guards as the Admin screens (server/admin.ts,
 * server/access.ts), with the signed-in Admin's own viewer, so every rule holds: the realm, the last-Admin rule,
 * "no invite link grants Admin", duplicate names and emails, and so on. A step is stored with ids resolved and
 * names copied for display; it never holds a password (passwords are generated while the plan runs).
 *
 * A plan runs in one transaction: if any step fails, nothing from it is kept.
 */
import type { DB } from '../db.ts';
import { HAS_VIEW, parseViews, type Viewer } from '../auth.ts';
import { HttpError } from '../commands.ts';
import * as a from '../admin.ts';
import { guardExistingLink, guardLinkViews, guardPersonPatch } from '../access.ts';
import type { Role } from '../../shared/types.ts';
import type { AssistantAction, PlanStep } from '../../shared/adminAssistant.ts';

export type StoredStep =
  | { action: 'create_org'; name: string }
  | { action: 'rename_org'; orgId: number; orgName: string; name: string }
  | { action: 'archive_org'; orgId: number; orgName: string }
  | { action: 'create_account'; name: string; email: string; views: Role[]; orgId: number | null; orgFromStep: number | null; orgName: string | null; coachId: number | null; coachName: string | null }
  | { action: 'change_views'; personId: number; personName: string; add: Role[]; remove: Role[] }
  | { action: 'assign_coach'; personId: number; personName: string; coachId: number | null; coachName: string | null }
  | { action: 'reset_password'; personId: number; personName: string }
  | { action: 'create_invite_link'; orgId: number | null; orgFromStep: number | null; orgName: string; views: Role[]; label: string; coachId: number | null; coachName: string | null }
  | { action: 'pause_invite_link'; linkId: number; linkName: string };

export const VIEW_NAME: Record<Role, string> = { dreamer: 'Dreamer', coach: 'Coach', director: 'Director', admin: 'Admin' };
const list = (views: Role[]) => views.map((v) => VIEW_NAME[v]).join(', ');
const PLATFORM: Role[] = ['director', 'admin'];
export const VIEW_LIST: Role[] = ['dreamer', 'coach', 'director', 'admin'];
const cleanViews = (v: Role[]) => VIEW_LIST.filter((x) => v.includes(x));

type Idx = { password: number | null; inviteLink: number | null };
/** Placeholders are numbered by the order of the steps that make them: {{password:1}}, {{password:2}}, {{invite_link:1}} … */
export function placeholderIndexes(steps: StoredStep[]): Idx[] {
  let pw = 0; let link = 0;
  return steps.map((s) => ({
    password: s.action === 'create_account' || s.action === 'reset_password' ? ++pw : null,
    inviteLink: s.action === 'create_invite_link' ? ++link : null,
  }));
}

export function summarize(s: StoredStep, idx: Idx): string {
  const plural = (v: Role[]) => (v.length > 1 ? 's' : '');
  switch (s.action) {
    case 'create_org': return `Create an org named “${s.name}”.`;
    case 'rename_org': return `Rename the org “${s.orgName}” to “${s.name}”.`;
    case 'archive_org': return `Archive the org “${s.orgName}” (its invite links stop working).`;
    case 'create_account': return `Create an account for ${s.name} (${s.email}) with the ${list(s.views)} view${plural(s.views)}${s.orgName ? `, in ${s.orgName}` : ', in no org'}${s.coachName ? `, coached by ${s.coachName}` : ''}, with a new random password (password ${idx.password}).`;
    case 'change_views': return `Change ${s.personName}’s views:${s.add.length ? ` add ${list(s.add)}` : ''}${s.add.length && s.remove.length ? ';' : ''}${s.remove.length ? ` remove ${list(s.remove)}` : ''}.`;
    case 'assign_coach': return s.coachId ? `Make ${s.coachName} the coach of ${s.personName}.` : `Take ${s.personName} off their coach’s caseload (no coach).`;
    case 'reset_password': return `Set a new random password for ${s.personName} (password ${idx.password}). This signs them out everywhere.`;
    case 'create_invite_link': return `Create an invite link for ${s.orgName} that gives the ${list(s.views)} view${plural(s.views)}${s.label ? `, labelled “${s.label}”` : ''}${s.coachName ? `, with ${s.coachName} as coach` : ''} (invite link ${idx.inviteLink}).`;
    case 'pause_invite_link': return `Pause the invite link “${s.linkName}”.`;
  }
}

/** Why a step needs its own tick before Run, or null. */
export function sensitivity(s: StoredStep): string | null {
  switch (s.action) {
    case 'archive_org': return 'Archiving an org stops its invite links.';
    case 'reset_password': return 'A new password signs this person out everywhere.';
    case 'change_views':
      if ([...s.add, ...s.remove].some((v) => PLATFORM.includes(v))) return 'This grants or removes the Director or Admin view.';
      if (s.remove.length) return 'This removes a view from someone.';
      return null;
    case 'create_account': return s.views.some((v) => PLATFORM.includes(v)) ? 'This account gets the Director or Admin view.' : null;
    case 'create_invite_link': return s.views.includes('director') ? 'Anyone with this link gets the Director view.' : null;
    default: return null;
  }
}

export function toPlanSteps(steps: StoredStep[]): PlanStep[] {
  const idx = placeholderIndexes(steps);
  return steps.map((s, i) => {
    const why = sensitivity(s);
    return { n: i + 1, action: s.action as AssistantAction, summary: summarize(s, idx[i]!), sensitive: !!why, ...(why ? { sensitiveReason: why } : {}) };
  });
}

/* ---------- Turning a model's tool call into a step ---------- */

const demo = (v: Viewer) => (v.isDemo ? 1 : 0);
const fail = (msg: string): never => { throw new HttpError(400, msg, 'invalid'); };

function orgById(db: DB, viewer: Viewer, id: number) {
  const o = db.prepare('SELECT id, name, archived_at FROM orgs WHERE id = ? AND is_demo = ?').get(id, demo(viewer)) as { id: number; name: string; archived_at: string | null } | undefined;
  return o ?? fail(`There is no org with id ${id}. Use find_orgs to look it up.`);
}
function personById(db: DB, viewer: Viewer, id: number) {
  const p = db.prepare('SELECT id, name, role, views FROM users WHERE id = ? AND is_demo = ?').get(id, demo(viewer)) as { id: number; name: string; role: string; views: string } | undefined;
  return p ? { ...p, views: parseViews(p.views, p.role as Role) } : fail(`There is no person with id ${id}. Use find_people to look them up.`);
}
function coachById(db: DB, viewer: Viewer, id: number) {
  const c = db.prepare(`SELECT u.id, u.name FROM users u WHERE u.id = ? AND u.is_demo = ? AND (${HAS_VIEW('u', 'coach')} OR ${HAS_VIEW('u', 'director')})`).get(id, demo(viewer)) as { id: number; name: string } | undefined;
  return c ?? fail(`Person ${id} cannot coach (they need the Coach or Director view). Use find_people with view "coach".`);
}

interface OrgRefInput { org_id?: number | null; org_name?: string | null; org_from_step?: number | null }
/** An org named in a step: an id, an exact name, or an org created by an earlier step of this plan. Never a guess. */
function resolveOrg(db: DB, viewer: Viewer, input: OrgRefInput, steps: StoredStep[]): { orgId: number | null; orgFromStep: number | null; orgName: string } | null {
  if (input.org_from_step != null) {
    const s = steps[input.org_from_step - 1];
    if (!s || s.action !== 'create_org') return fail(`Step ${input.org_from_step} does not create an org.`);
    return { orgId: null, orgFromStep: input.org_from_step, orgName: s.name };
  }
  if (input.org_id != null) {
    const o = orgById(db, viewer, input.org_id);
    if (o.archived_at) fail(`The org “${o.name}” is archived. Ask the Admin whether to use another org.`);
    return { orgId: o.id, orgFromStep: null, orgName: o.name };
  }
  if (input.org_name) {
    const wanted = input.org_name.trim();
    const lower = wanted.toLowerCase();
    const planned = steps.findIndex((s) => s.action === 'create_org' && s.name.toLowerCase() === lower);
    if (planned >= 0) return { orgId: null, orgFromStep: planned + 1, orgName: wanted };
    const all = db.prepare('SELECT id, name, archived_at FROM orgs WHERE is_demo = ?').all(demo(viewer)) as { id: number; name: string; archived_at: string | null }[];
    const exact = all.filter((o) => o.name.trim().toLowerCase() === lower);
    if (exact.length > 1) fail(`More than one org is named “${wanted}”. Ask the Admin which one, then use its org_id.`);
    if (exact.length === 1) {
      if (exact[0]!.archived_at) fail(`The org “${exact[0]!.name}” is archived. Ask the Admin whether to use another org.`);
      return { orgId: exact[0]!.id, orgFromStep: null, orgName: exact[0]!.name };
    }
    const near = all.filter((o) => o.name.toLowerCase().includes(lower) || lower.includes(o.name.toLowerCase()));
    fail(`There is no org named “${wanted}”.${near.length ? ` Similar: ${near.map((o) => `“${o.name}” (id ${o.id})`).join(', ')}.` : ''} Ask the Admin whether to use another org or to create “${wanted}” as an earlier step (create_org, then org_from_step).`);
  }
  return null;
}

/** The email addresses the Admin typed, as whole addresses (so "sally.j@x.test" does not let "j@x.test" through). */
export function typedEmails(typed: string): Set<string> {
  const out = new Set<string>();
  for (const m of typed.matchAll(/[A-Za-z0-9._%+'-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g)) {
    const before = m.index! > 0 ? typed[m.index! - 1]! : '';
    if (/[A-Za-z0-9._%+'-]/.test(before)) continue;
    out.add(m[0].toLowerCase().replace(/^['.]+|['.-]+$/g, ''));
  }
  return out;
}

export interface ResolveCtx { db: DB; viewer: Viewer; steps: StoredStep[]; /** Everything the Admin typed in this conversation. */ typed: string }

/** A validated, resolved step for a change tool call. Throws HttpError with a message the model can act on. */
export function resolveStep(ctx: ResolveCtx, action: AssistantAction, x: any): StoredStep {
  const { db, viewer, steps } = ctx;
  switch (action) {
    case 'create_org': return { action, name: String(x.name).trim() || fail('The org needs a name.') };
    case 'rename_org': { const o = orgById(db, viewer, x.org_id); return { action, orgId: o.id, orgName: o.name, name: String(x.name).trim() || fail('The new name is empty.') }; }
    case 'archive_org': { const o = orgById(db, viewer, x.org_id); return { action, orgId: o.id, orgName: o.name }; }
    case 'create_account': {
      const email = String(x.email).trim().toLowerCase();
      // The assistant never makes up an email: it must be one the Admin typed in this conversation.
      if (!typedEmails(ctx.typed).has(email)) fail(`The Admin has not typed the email “${email}”. Never make up an email: ask the Admin for it.`);
      const views = cleanViews(x.views ?? []);
      if (!views.length) fail('Choose at least one view for the account.');
      const org = resolveOrg(db, viewer, x, steps);
      const coach = x.coach_id != null ? coachById(db, viewer, x.coach_id) : null;
      if (coach && !views.includes('dreamer')) fail('Only dreamers have a coach.');
      return { action, name: String(x.name).trim(), email, views, orgId: org?.orgId ?? null, orgFromStep: org?.orgFromStep ?? null, orgName: org?.orgName ?? null, coachId: coach?.id ?? null, coachName: coach?.name ?? null };
    }
    case 'change_views': {
      const p = personById(db, viewer, x.person_id);
      const add = cleanViews(x.add ?? []).filter((v) => !p.views.includes(v));
      const remove = cleanViews(x.remove ?? []).filter((v) => p.views.includes(v));
      if (!add.length && !remove.length) fail(`${p.name} already has exactly those views (${list(p.views)}). Nothing to change.`);
      return { action, personId: p.id, personName: p.name, add, remove };
    }
    case 'assign_coach': {
      const p = personById(db, viewer, x.person_id);
      if (!p.views.includes('dreamer')) fail(`${p.name} is not a dreamer, so has no coach.`);
      const coach = x.coach_id != null ? coachById(db, viewer, x.coach_id) : null;
      return { action, personId: p.id, personName: p.name, coachId: coach?.id ?? null, coachName: coach?.name ?? null };
    }
    case 'reset_password': { const p = personById(db, viewer, x.person_id); return { action, personId: p.id, personName: p.name }; }
    case 'create_invite_link': {
      const org = resolveOrg(db, viewer, x, steps) ?? fail('Say which org the link is for.');
      const views = cleanViews(x.views ?? ['dreamer']);
      if (!views.length) fail('Choose at least one view for the link.');
      const coach = x.coach_id != null ? coachById(db, viewer, x.coach_id) : null;
      return { action, orgId: org.orgId, orgFromStep: org.orgFromStep, orgName: org.orgName, views, label: String(x.label ?? '').trim().slice(0, 120), coachId: coach?.id ?? null, coachName: coach?.name ?? null };
    }
    case 'pause_invite_link': {
      const l = db.prepare('SELECT l.id, l.label, o.name AS org FROM invite_links l JOIN orgs o ON o.id = l.org_id WHERE l.id = ? AND o.is_demo = ?').get(x.link_id, demo(viewer)) as { id: number; label: string; org: string } | undefined;
      if (!l) return fail(`There is no invite link with id ${x.link_id}. Use list_invite_links.`);
      return { action, linkId: l.id, linkName: `${l.org}${l.label ? `: ${l.label}` : ''}` };
    }
  }
}

/* ---------- Running a plan ---------- */

export interface StepSecret { kind: 'password' | 'invite_link'; index: number; label: string; value: string }
export interface RunOutcome { details: string[]; secrets: StepSecret[] }
export class StepFailed extends Error { constructor(public index: number, public reason: unknown) { super('step failed'); } }
class DryRunRollback extends Error {}

interface RunCtx { db: DB; viewer: Viewer; createdOrgs: Map<number, number>; newPassword: () => string; origin: string; secrets: StepSecret[] }

function runOne(c: RunCtx, s: StoredStep, n: number, idx: Idx): string {
  const { db, viewer } = c;
  const orgOf = (orgId: number | null, fromStep: number | null) => orgId ?? (fromStep != null ? c.createdOrgs.get(fromStep) ?? fail(`Step ${fromStep} did not create an org.`) : null);
  switch (s.action) {
    case 'create_org': { const o = a.createOrg(db, viewer, s.name); c.createdOrgs.set(n, o.id); return `Created the org “${o.name}”.`; }
    case 'rename_org': { const o = a.updateOrg(db, viewer, s.orgId, { name: s.name }); return `Renamed to “${o.name}”.`; }
    case 'archive_org': a.updateOrg(db, viewer, s.orgId, { archived: true }); return 'Archived.';
    case 'create_account': {
      const password = c.newPassword();
      const orgId = orgOf(s.orgId, s.orgFromStep);
      const p = a.createAccount(db, viewer, { name: s.name, email: s.email, password, views: s.views, orgIds: orgId != null ? [orgId] : [], coachUserId: s.coachId });
      c.secrets.push({ kind: 'password', index: idx.password!, label: `Password for ${p.name}`, value: password });
      return `Created the account for ${p.name}.`;
    }
    case 'change_views': {
      const p = a.listPeople(db, viewer).find((x) => x.id === s.personId) ?? fail(`${s.personName} no longer exists.`);
      const views = VIEW_LIST.filter((v) => (p.views.includes(v) || s.add.includes(v)) && !s.remove.includes(v));
      guardPersonPatch(db, viewer, s.personId, { views });
      a.updatePerson(db, viewer, s.personId, { views });
      return `Views are now: ${list(views)}.`;
    }
    case 'assign_coach': a.updatePerson(db, viewer, s.personId, { coachUserId: s.coachId }); return s.coachName ? `Now coached by ${s.coachName}.` : 'No coach now.';
    case 'reset_password': {
      const password = c.newPassword();
      guardPersonPatch(db, viewer, s.personId, { password });
      a.updatePerson(db, viewer, s.personId, { password });
      c.secrets.push({ kind: 'password', index: idx.password!, label: `New password for ${s.personName}`, value: password });
      return 'New password set; they are signed out everywhere.';
    }
    case 'create_invite_link': {
      guardLinkViews(viewer, s.views);
      const l = a.createLink(db, viewer, { orgId: orgOf(s.orgId, s.orgFromStep)!, label: s.label, views: s.views, coachUserId: s.coachId });
      c.secrets.push({ kind: 'invite_link', index: idx.inviteLink!, label: `Invite link for ${l.org.name}`, value: `${c.origin}/join/${l.token}` });
      return 'Invite link created.';
    }
    case 'pause_invite_link': guardExistingLink(db, viewer, s.linkId); a.updateLink(db, viewer, s.linkId, { active: false }); return 'Paused.';
  }
}

/**
 * Runs the steps in one transaction. With `dry`, everything is rolled back at the end (used to check a plan while it
 * is being proposed; no secret leaves this function then). Throws StepFailed when a step fails: then nothing from the
 * plan is kept.
 */
export function runSteps(db: DB, viewer: Viewer, steps: StoredStep[], opts: { dry: boolean; origin: string; newPassword: () => string }): RunOutcome {
  const idx = placeholderIndexes(steps);
  const details: string[] = [];
  const c: RunCtx = { db, viewer, createdOrgs: new Map(), newPassword: opts.newPassword, origin: opts.origin, secrets: [] };
  try {
    db.transaction(() => {
      steps.forEach((s, i) => {
        try { details.push(runOne(c, s, i + 1, idx[i]!)); } catch (e) { throw new StepFailed(i, e); }
      });
      if (opts.dry) throw new DryRunRollback();
    })();
  } catch (e) {
    if (e instanceof DryRunRollback) return { details, secrets: [] };
    throw e;
  }
  return { details, secrets: c.secrets };
}

/** Fill {{password:n}}, {{invite_link:n}} and {{login_url}}. Only ever done for the Admin's browser, after Run. */
export function fillPlaceholders(template: string, secrets: StepSecret[], loginUrl: string): string {
  return template.replace(/\{\{\s*(password|invite_link)\s*:\s*(\d+)\s*\}\}|\{\{\s*login_url\s*\}\}/g, (m, kind?: string, n?: string) => {
    if (!kind) return loginUrl;
    return secrets.find((s) => s.kind === kind && s.index === Number(n))?.value ?? m;
  });
}

/** Placeholders the message uses that no step of the plan will fill. */
export function unknownPlaceholders(template: string, steps: StoredStep[]): string[] {
  const idx = placeholderIndexes(steps);
  const pw = new Set(idx.map((i) => i.password).filter((n): n is number => n != null));
  const links = new Set(idx.map((i) => i.inviteLink).filter((n): n is number => n != null));
  const bad: string[] = [];
  for (const m of template.matchAll(/\{\{([^}]*)\}\}/g)) {
    const body = m[1]!.trim();
    if (body === 'login_url') continue;
    const pm = /^(password|invite_link)\s*:\s*(\d+)$/.exec(body);
    if (pm && (pm[1] === 'password' ? pw : links).has(Number(pm[2]))) continue;
    bad.push(m[0]);
  }
  return bad;
}

/**
 * Why a message template is refused, or null. The only links allowed are the placeholders {{login_url}} and
 * {{invite_link:N}}; any other web address is refused, and a {{password:N}} must stand on its own (spaces or plain
 * punctuation around it), so a message can never carry a password inside a link or glued to other text.
 */
export function unsafeMessage(template: string): string | null {
  const bare = template.replace(/\{\{[^}]*\}\}/g, ' ');
  if (/[a-z][a-z0-9+.-]*:\/\/|\bwww\.|\b[a-z0-9-]+\.(?:com|net|org|io|co|app|dev|link|ly|me|info|biz|xyz|example|test)\/\S/i.test(bare)) {
    return 'The message may not contain any web address except {{login_url}} and {{invite_link:N}}.';
  }
  for (const m of template.matchAll(/\{\{\s*password\s*:\s*\d+\s*\}\}/g)) {
    const before = m.index! > 0 ? template[m.index! - 1]! : ' ';
    const after = template[m.index! + m[0].length] ?? ' ';
    if (!/[\s(“"'`:*]/.test(before) || !/[\s.,;:!)”"'`*]/.test(after)) {
      return `${m[0]} must stand on its own, with a space before it (for example "Password: ${m[0].replace(/\s/g, '')}"), never inside a link or joined to other text.`;
    }
  }
  return null;
}

/** What the audit trail keeps for a step: its non-secret arguments (ids, names, email, views), never a password. */
export function auditArgs(s: StoredStep): Record<string, unknown> {
  const { action: _action, ...rest } = s;
  return Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== null && v !== '' && !(Array.isArray(v) && !v.length)));
}
