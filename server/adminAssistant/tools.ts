/**
 * The Admin assistant's tools. Look-ups run at once and return directory data only (names, emails, views, orgs,
 * who coaches whom, counts); nothing here reads coaching content. Change tools do NOT change anything: each one
 * checks its step and adds it to the plan the Admin will see, which runs only when the Admin chooses Run.
 *
 * Scope comes from the signed-in session, never from the model: every query carries the viewer's realm, and an id
 * from the other realm behaves like one that does not exist.
 */
import { z } from 'zod';
import type { DB } from '../db.ts';
import { HAS_VIEW, type Viewer } from '../auth.ts';
import * as a from '../admin.ts';
import { COUNTED } from '../dummySql.ts';
import type { ToolDef } from './model.ts';
import type { AssistantAction } from '../../shared/adminAssistant.ts';

const id = z.number().int().positive();
const view = z.enum(['dreamer', 'coach', 'director', 'admin']);
const text = (max: number) => z.string().trim().min(1).max(max);
const viewSchema = { type: 'string', enum: ['dreamer', 'coach', 'director', 'admin'] };
const orgRefSchema = {
  org_id: { type: 'integer', description: 'The org id from find_orgs.' },
  org_name: { type: 'string', description: 'Or the org’s exact name. Refused when no org, or more than one, has that name.' },
  org_from_step: { type: 'integer', description: 'Or the number of an earlier step in this plan that creates the org (create_org).' },
};

export interface LookupCtx { db: DB; viewer: Viewer }
interface Lookup<S extends z.ZodTypeAny> { def: ToolDef; schema: S; run: (ctx: LookupCtx, args: z.output<S>) => unknown }
const lookup = <S extends z.ZodTypeAny>(t: Lookup<S>) => t as unknown as Lookup<z.ZodTypeAny>;

type Org = ReturnType<typeof a.listOrgs>[number];
const words = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3);
export function orgMatches(orgs: Org[], query: string) {
  const q = query.trim().toLowerCase();
  const exact = orgs.filter((o) => o.name.trim().toLowerCase() === q);
  const contains = orgs.filter((o) => !exact.includes(o) && (o.name.toLowerCase().includes(q) || q.includes(o.name.toLowerCase())));
  const qw = words(q);
  const similar = orgs.filter((o) => !exact.includes(o) && !contains.includes(o) && words(o.name).some((w) => qw.some((x) => w.startsWith(x.slice(0, 3)))));
  return { exact, similar: [...contains, ...similar] };
}
const orgOut = (o: Org) => ({ id: o.id, name: o.name, archived: !!o.archivedAt, members: o.members, dreamers: o.dreamers, coaches: o.coaches, active_invite_links: o.activeLinks });
const personOut = (p: ReturnType<typeof a.listPeople>[number]) => ({
  id: p.id, name: p.name, email: p.email, views: p.views, orgs: p.orgs.map((o) => o.name), ...(p.isDummy ? { dummy_account: true } : {}),
  ...(p.views.includes('dreamer') ? { coach: p.coachName ?? null, coach_id: p.coachUserId ?? null } : {}),
});

export const LOOKUPS = [
  lookup({
    def: { name: 'find_orgs', description: 'Find orgs by name. Returns exact matches (same name, ignoring case) and similar names separately. Use it before referring to any org.', input_schema: { type: 'object', required: ['query'], properties: { query: { type: 'string' } } } },
    schema: z.object({ query: text(120) }),
    run: ({ db, viewer }, x) => { const m = orgMatches(a.listOrgs(db, viewer), x.query); return { query: x.query, exact_matches: m.exact.map(orgOut), similar_names: m.similar.slice(0, 10).map(orgOut) }; },
  }),
  lookup({
    def: { name: 'list_orgs', description: 'Every org, with member counts and whether it is archived.', input_schema: { type: 'object', properties: {} } },
    schema: z.object({}).passthrough(),
    run: ({ db, viewer }) => ({ orgs: a.listOrgs(db, viewer).map(orgOut) }),
  }),
  lookup({
    def: {
      name: 'find_people', description: 'Find people by part of their name or email, optionally only those with a view or in an org. Up to 25 results. Use it before referring to any person; ids come from here.',
      input_schema: { type: 'object', properties: { query: { type: 'string' }, view: viewSchema, org_id: { type: 'integer' } } },
    },
    schema: z.object({ query: z.string().trim().max(200).nullish(), view: view.nullish(), org_id: id.nullish() }),
    run: ({ db, viewer }, x) => {
      const q = (x.query ?? '').toLowerCase();
      const all = a.listPeople(db, viewer, x.org_id ?? null).filter((p) => (!x.view || p.views.includes(x.view)) && (!q || p.name.toLowerCase().includes(q) || p.email.toLowerCase().includes(q)));
      return { matches: all.slice(0, 25).map(personOut), total_matching: all.length };
    },
  }),
  lookup({
    def: { name: 'list_invite_links', description: 'Invite links (optionally for one org): id, org, label, the views each grants, whether it works, and uses. The link address itself is never shown to you.', input_schema: { type: 'object', properties: { org_id: { type: 'integer' } } } },
    schema: z.object({ org_id: id.nullish() }),
    run: ({ db, viewer }, x) => ({ links: a.listLinks(db, viewer, x.org_id ?? null).map((l) => ({ id: l.id, org: l.org.name, org_id: l.org.id, label: l.label, views: l.views, coach: l.coach?.name ?? null, works: !l.blockedReason, not_working_because: l.blockedReason, uses: l.uses, max_uses: l.maxUses })) }),
  }),
  lookup({
    def: { name: 'summary_counts', description: 'Counts: orgs (active, archived), real people in total and per view, dreamers with no coach, active invite links, and dummy accounts (made-up practice people, counted separately and left out of the other figures).', input_schema: { type: 'object', properties: {} } },
    schema: z.object({}).passthrough(),
    run: ({ db, viewer }) => {
      const realm = viewer.isDemo ? 1 : 0;
      const n = (sql: string) => (db.prepare(sql).get(realm) as { n: number }).n;
      const perView = Object.fromEntries((['dreamer', 'coach', 'director', 'admin'] as const).map((v) => [v, n(`SELECT COUNT(*) AS n FROM users u WHERE ${COUNTED('u')} AND ${HAS_VIEW('u', v)}`)]));
      return {
        orgs_active: n('SELECT COUNT(*) AS n FROM orgs WHERE is_demo = ? AND archived_at IS NULL'),
        orgs_archived: n('SELECT COUNT(*) AS n FROM orgs WHERE is_demo = ? AND archived_at IS NOT NULL'),
        people: n(`SELECT COUNT(*) AS n FROM users u WHERE ${COUNTED('u')}`),
        people_with_view: perView,
        dreamers_without_coach: n(`SELECT COUNT(*) AS n FROM dreamers d JOIN users u ON u.id = d.user_id WHERE ${COUNTED('u')} AND d.coach_user_id IS NULL`),
        // Dummy accounts (#188) are left out of the figures above and given on their own.
        dummy_accounts: n('SELECT COUNT(*) AS n FROM users WHERE is_demo = ? AND is_dummy = 1'),
        active_invite_links: n('SELECT COUNT(*) AS n FROM invite_links l JOIN orgs o ON o.id = l.org_id WHERE o.is_demo = ? AND l.active = 1'),
      };
    },
  }),
];

/* ---------- Change tools: each adds one step to the plan (nothing runs until the Admin chooses Run) ---------- */

const ADDS = 'Adds a step to the plan; nothing changes until the Admin reviews the plan and chooses Run.';
export const CHANGES: { def: ToolDef; action: AssistantAction; schema: z.ZodTypeAny }[] = [
  { action: 'create_org', schema: z.object({ name: text(120) }), def: { name: 'create_org', description: `Create an org. ${ADDS} Later steps can use it with org_from_step.`, input_schema: { type: 'object', required: ['name'], properties: { name: { type: 'string' } } } } },
  { action: 'rename_org', schema: z.object({ org_id: id, name: text(120) }), def: { name: 'rename_org', description: `Rename an org. ${ADDS}`, input_schema: { type: 'object', required: ['org_id', 'name'], properties: { org_id: { type: 'integer' }, name: { type: 'string' } } } } },
  { action: 'archive_org', schema: z.object({ org_id: id }), def: { name: 'archive_org', description: `Archive an org: its invite links stop working; its people keep their accounts. ${ADDS}`, input_schema: { type: 'object', required: ['org_id'], properties: { org_id: { type: 'integer' } } } } },
  {
    action: 'create_account',
    schema: z.object({ name: text(120), email: text(200).email(), views: z.array(view).min(1).max(4), org_id: id.nullish(), org_name: z.string().trim().max(120).nullish(), org_from_step: id.nullish(), coach_id: id.nullish() }),
    def: {
      name: 'create_account',
      description: `Create an account with a new random password that the app generates (you never see it; refer to it in the message as {{password:N}}). The email must be one the Admin typed: never make one up. ${ADDS}`,
      input_schema: { type: 'object', required: ['name', 'email', 'views'], properties: { name: { type: 'string', description: 'Full name, capitalised as a name.' }, email: { type: 'string' }, views: { type: 'array', items: viewSchema }, ...orgRefSchema, coach_id: { type: 'integer', description: 'For a dreamer: a coach’s person id from find_people (view "coach").' } } },
    },
  },
  { action: 'change_views', schema: z.object({ person_id: id, add: z.array(view).max(4).nullish(), remove: z.array(view).max(4).nullish() }), def: { name: 'change_views', description: `Add or remove views for a person. ${ADDS}`, input_schema: { type: 'object', required: ['person_id'], properties: { person_id: { type: 'integer' }, add: { type: 'array', items: viewSchema }, remove: { type: 'array', items: viewSchema } } } } },
  { action: 'assign_coach', schema: z.object({ person_id: id, coach_id: id.nullable() }), def: { name: 'assign_coach', description: `Assign a dreamer to a coach (coach_id null for no coach). ${ADDS}`, input_schema: { type: 'object', required: ['person_id', 'coach_id'], properties: { person_id: { type: 'integer' }, coach_id: { type: ['integer', 'null'] } } } } },
  { action: 'reset_password', schema: z.object({ person_id: id }), def: { name: 'reset_password', description: `Give a person a new random password (you never see it; refer to it as {{password:N}}). It signs them out everywhere. ${ADDS}`, input_schema: { type: 'object', required: ['person_id'], properties: { person_id: { type: 'integer' } } } } },
  {
    action: 'create_invite_link',
    schema: z.object({ org_id: id.nullish(), org_name: z.string().trim().max(120).nullish(), org_from_step: id.nullish(), views: z.array(view).min(1).max(3).nullish(), label: z.string().max(120).nullish(), coach_id: id.nullish() }),
    def: { name: 'create_invite_link', description: `Create an invite link for an org (views: dreamer, coach, director; never admin). Refer to its address in a message as {{invite_link:N}}. ${ADDS}`, input_schema: { type: 'object', properties: { ...orgRefSchema, views: { type: 'array', items: viewSchema }, label: { type: 'string' }, coach_id: { type: 'integer' } } } },
  },
  { action: 'pause_invite_link', schema: z.object({ link_id: id }), def: { name: 'pause_invite_link', description: `Pause an invite link (from list_invite_links). ${ADDS}`, input_schema: { type: 'object', required: ['link_id'], properties: { link_id: { type: 'integer' } } } } },
];

export const WRITE_MESSAGE: ToolDef = {
  name: 'write_message',
  description: 'Write the message the Admin will copy and send (for example a welcome note with sign-in details). Use placeholders, never real values: {{login_url}} for the sign-in page, {{password:N}} for the Nth new password in the plan, {{invite_link:N}} for the Nth new invite link. The app fills them in on the Admin’s screen after Run. Calling it again replaces the message.',
  input_schema: { type: 'object', required: ['text'], properties: { text: { type: 'string' } } },
};
export const writeMessageSchema = z.object({ text: z.string().trim().min(1).max(2000) });

export const TOOL_DEFS: ToolDef[] = [...LOOKUPS.map((t) => t.def), ...CHANGES.map((t) => t.def), WRITE_MESSAGE];

export function runLookup(ctx: LookupCtx, name: string, input: unknown): { ok: true; data: unknown } | { ok: false; error: string } | null {
  const t = LOOKUPS.find((l) => l.def.name === name);
  if (!t) return null;
  const parsed = t.schema.safeParse(input ?? {});
  if (!parsed.success) return { ok: false, error: `Invalid input: ${parsed.error.issues[0]?.message ?? 'check the fields'}` };
  return { ok: true, data: t.run(ctx, parsed.data) };
}
