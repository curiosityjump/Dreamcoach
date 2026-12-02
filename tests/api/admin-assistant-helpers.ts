/** Shared set-up for the Add account, "Confirm it's you" and Admin assistant tests. No AI service is called. */
import type { AddressInfo } from 'node:net';
import { openDatabase, type DB } from '../../server/db.ts';
import { createApp } from '../../server/app.ts';
import { resetAndSeed, DEMO_PASSWORD } from '../../server/seed.ts';
import { hashPassword } from '../../server/auth.ts';
import type { AssistantOptions } from '../../server/routes/adminAssistant.ts';
import type { ModelClient, ModelRequest, ModelTurn, ModelToolCall } from '../../server/adminAssistant/model.ts';
import { Client } from './helpers.ts';

export const REAL_PASSWORD = 'real-admin-pass-2026';
export const REAL_ADMIN = 'real-admin@example.org';

export interface World { db: DB; realOrgId: number; realPersonId: number; realCoachId: number; close: () => Promise<void>; serve: (opts: AssistantOptions) => Promise<string> }

/** One database with the sample data plus a small real realm (an Admin + Director, an org, a coach and a dreamer). */
export function world(): World {
  const db = openDatabase(':memory:');
  resetAndSeed(db);
  const now = new Date().toISOString();
  const add = (email: string, name: string, role: string, views: string[]) => Number(db.prepare('INSERT INTO users (email, password_hash, name, role, created_at, views, is_demo) VALUES (?, ?, ?, ?, ?, ?, 0)')
    .run(email, hashPassword(REAL_PASSWORD), name, role, now, JSON.stringify(views)).lastInsertRowid);
  add(REAL_ADMIN, 'Rory Realadmin', 'director', ['director', 'admin']);
  const realCoachId = add('real-coach@example.org', 'Casey Realcoach', 'coach', ['coach']);
  const realPersonId = add('real-dreamer@example.org', 'Robin Realdreamer', 'dreamer', ['dreamer']);
  const realOrgId = Number(db.prepare('INSERT INTO orgs (name, is_demo, created_at) VALUES (?, 0, ?)').run('Real Riverside', now).lastInsertRowid);
  const closers: (() => Promise<void>)[] = [];
  return {
    db, realOrgId, realPersonId, realCoachId,
    async serve(opts) {
      const app = createApp(db, { staticDir: '/nonexistent' });
      app.locals.adminAssistant = opts;
      const server = await new Promise<import('node:http').Server>((resolve) => { const s = app.listen(0, () => resolve(s)); });
      closers.push(() => new Promise((resolve) => server.close(() => resolve())));
      return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    },
    async close() { for (const c of closers) await c(); db.close(); },
  };
}

export async function signIn(base: string, email: string, password = DEMO_PASSWORD, view?: string): Promise<Client> {
  const c = new Client(base);
  await c.login(email, password);
  if (view) { const r = await c.post('/auth/view', { view }); if (r.status !== 200) throw new Error(`${email} cannot use the ${view} view`); }
  return c;
}
/** The sample Director in the Admin view, confirmed ("Confirm it's you"). */
export async function demoAdmin(base: string, confirm = true): Promise<Client> {
  const c = await signIn(base, 'director@dreamcoach.demo', DEMO_PASSWORD, 'admin');
  if (confirm) { const r = await c.post('/admin/step-up', { password: DEMO_PASSWORD }); if (r.status !== 200) throw new Error(`step-up failed: ${r.status}`); }
  return c;
}
export async function realAdmin(base: string, confirm = true): Promise<Client> {
  const c = await signIn(base, REAL_ADMIN, REAL_PASSWORD, 'admin');
  if (confirm) await c.post('/admin/step-up', { password: REAL_PASSWORD });
  return c;
}

/* ---------- A scripted stand-in for the model ---------- */

let seq = 0;
export const call = (name: string, input: unknown): ModelToolCall => ({ id: `t_${++seq}`, name, input });
export const tools = (...calls: ModelToolCall[]): ModelTurn => ({ stop: 'tool_use', text: '', toolCalls: calls, content: calls.map((c) => ({ type: 'tool_use', id: c.id, name: c.name, input: c.input })) });
export const say = (text: string): ModelTurn => ({ stop: 'end', text, toolCalls: [], content: [{ type: 'text', text }] });
type Step = ModelTurn | ((req: ModelRequest) => ModelTurn | Promise<ModelTurn>);
/** Plays the given turns in order and keeps a deep copy of every request it was sent. */
export function scripted(steps: Step[]): ModelClient & { requests: ModelRequest[]; push: (...s: Step[]) => void } {
  const requests: ModelRequest[] = [];
  const queue = [...steps];
  let last = steps[steps.length - 1]!;
  return {
    name: 'scripted', requests,
    push: (...s) => queue.push(...s),
    async turn(req) {
      requests.push({ ...req, messages: structuredClone(req.messages) });
      // Each turn plays the next step; when they run out, the last one repeats.
      const step = queue.length ? (last = queue.shift()!) : last;
      return typeof step === 'function' ? step(req) : step;
    },
  };
}
/** The tool results in the latest request, parsed. */
export function lastResults(req: ModelRequest): { ok: boolean; data: any }[] {
  const m = req.messages[req.messages.length - 1]!;
  return Array.isArray(m.content) ? (m.content as any[]).filter((b) => b.type === 'tool_result').map((b) => ({ ok: !b.is_error, data: JSON.parse(b.content) })) : [];
}
export const idOf = (db: DB, email: string) => (db.prepare('SELECT id FROM users WHERE email = ?').get(email) as { id: number }).id;
