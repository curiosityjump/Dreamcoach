/**
 * Session plans: the parts ("blocks") a group session is made of, the ready-made plans, and each
 * facilitator's own library.
 *
 * Parts live as JSON in three places, always as copies and never as pointers: a library plan
 * (`session_plans.blocks`), a group's usual plan (`groups.flow`) and a session (`group_sessions.flow`).
 * `parseBlocks` is the only way stored JSON is read (tolerant: flows written before polls and locks existed
 * are valid as they are); `cleanBlocks` is the only way parts sent by a client are accepted (strict).
 */
import type { DB } from './db.ts';
import { nowIso } from './db.ts';
import type { Viewer } from './auth.ts';
import { HttpError } from './commands.ts';
import type { BlockType, GroupKind, PlanBlock, PlanBlockInput, PlanBody, PlanLibrary, PollConfig, PollKind, PollReveal, PollState, SessionPlan, SessionPlanSummary, StarterPlan } from '../shared/types.ts';

/** A part as it is stored in a session: the plan part plus what has happened to it since the session started. */
export interface StoredPoll extends PollConfig { state: PollState; openedAt: string | null; closedAt: string | null }
export interface StoredBlock extends Omit<PlanBlock, 'poll'> { locked: boolean; poll: StoredPoll | null }

export const MAX_BLOCKS = 30;
export const MAX_PLANS = 100;
const ID_RE = /^[A-Za-z0-9_-]{1,24}$/;
const TYPES: BlockType[] = ['checkin', 'content', 'poll', 'wrapup'];
const KINDS: PollKind[] = ['single', 'multi', 'scale', 'text'];
const REVEALS: PollReveal[] = ['live', 'after', 'never'];
const randomId = (prefix: string, n: number) => { let s = ''; while (s.length < n) s += Math.random().toString(36).slice(2); return prefix + s.slice(0, n); };
const invalid = (message: string) => new HttpError(400, message, 'invalid');
const str = (v: unknown) => (typeof v === 'string' ? v : '');

/* ---------- Reading stored JSON ---------- */

const EMPTY_POLL: PollConfig = { kind: 'text', options: [], lowLabel: '', highLabel: '', showResults: 'after', anonymous: true };

function readPoll(raw: unknown): PollConfig {
  if (!raw || typeof raw !== 'object') return { ...EMPTY_POLL };
  const p = raw as Record<string, unknown>;
  const kind = KINDS.includes(p.kind as PollKind) ? (p.kind as PollKind) : 'text';
  const options = Array.isArray(p.options) ? p.options.filter((o) => o && typeof o === 'object').map((o, i) => ({ id: str((o as { id?: unknown }).id) || `o${i + 1}`, label: str((o as { label?: unknown }).label) })) : [];
  return {
    kind, options: kind === 'single' || kind === 'multi' ? options : [], lowLabel: str(p.lowLabel), highLabel: str(p.highLabel),
    showResults: REVEALS.includes(p.showResults as PollReveal) ? (p.showResults as PollReveal) : 'after', anonymous: p.anonymous !== false,
  };
}

/**
 * Reads a stored list of parts. Never throws; returns null when there is nothing usable (the caller falls back).
 * With `session`, the runtime fields are filled too: a part with no stored `locked` reads as open in an ended
 * session and as its `startsLocked` setting in a live one; a poll with no stored state is `ready`.
 */
export function parseBlocks(json: string | null | undefined): PlanBlock[] | null;
export function parseBlocks(json: string | null | undefined, session: { ended: boolean }): StoredBlock[] | null;
export function parseBlocks(json: string | null | undefined, session?: { ended: boolean }): (PlanBlock | StoredBlock)[] | null {
  let raw: unknown;
  try { raw = JSON.parse(json ?? ''); } catch { return null; }
  if (!Array.isArray(raw)) return null;
  const seen = new Set<string>();
  const out: (PlanBlock | StoredBlock)[] = [];
  raw.forEach((item, i) => {
    if (!item || typeof item !== 'object') return;
    const b = item as Record<string, unknown>;
    const type = TYPES.includes(b.type as BlockType) ? (b.type as BlockType) : 'content';
    let id = str(b.id) || `b${i + 1}`;
    while (seen.has(id)) id = `${id}-${i + 1}`;
    seen.add(id);
    const startsLocked = typeof b.startsLocked === 'boolean' ? b.startsLocked : type === 'wrapup';
    const link = b.link && typeof b.link === 'object' && str((b.link as { url?: unknown }).url) ? { url: str((b.link as { url?: unknown }).url), label: str((b.link as { label?: unknown }).label) || str((b.link as { url?: unknown }).url) } : null;
    const plan: PlanBlock = {
      id, type, title: str(b.title), body: str(b.body), startsLocked,
      prompts: type === 'content' && Array.isArray(b.prompts) ? b.prompts.filter((p): p is string => typeof p === 'string') : [],
      link: type === 'content' ? link : null,
      poll: type === 'poll' ? readPoll(b.poll) : null,
    };
    if (!session) { out.push(plan); return; }
    const rp = (b.poll && typeof b.poll === 'object' ? b.poll : {}) as Record<string, unknown>;
    out.push({
      ...plan,
      locked: typeof b.locked === 'boolean' ? b.locked : session.ended ? false : startsLocked,
      poll: plan.poll ? { ...plan.poll, state: rp.state === 'open' || rp.state === 'closed' ? rp.state : 'ready', openedAt: str(rp.openedAt) || null, closedAt: str(rp.closedAt) || null } : null,
    });
  });
  return out.length ? out : null;
}

/** A session's part with everything that happened in the session taken off again. */
export const toPlanBlock = (b: PlanBlock | StoredBlock): PlanBlock => ({
  id: b.id, type: b.type, title: b.title, body: b.body, startsLocked: b.startsLocked, prompts: [...b.prompts], link: b.link ? { ...b.link } : null,
  poll: b.poll ? { kind: b.poll.kind, options: b.poll.options.map((o) => ({ ...o })), lowLabel: b.poll.lowLabel, highLabel: b.poll.highLabel, showResults: b.poll.showResults, anonymous: b.poll.anonymous } : null,
});
/** A plan part as a session starts with it. */
export const toSessionBlock = (b: PlanBlock): StoredBlock => ({ ...toPlanBlock(b), locked: b.startsLocked, poll: b.poll ? { ...toPlanBlock(b).poll!, state: 'ready', openedAt: null, closedAt: null } : null });

/** The same parts under new ids (every copy into a library gets its own). */
export function freshIds(blocks: PlanBlock[]): PlanBlock[] {
  return blocks.map((b) => ({ ...toPlanBlock(b), id: randomId('b', 8), poll: b.poll ? { ...toPlanBlock(b).poll!, options: b.poll.options.map((o) => ({ id: randomId('o', 6), label: o.label })) } : null }));
}

/* ---------- Accepting parts from a client ---------- */

function cleanPoll(raw: NonNullable<PlanBlockInput['poll']> | null | undefined): PollConfig {
  if (!raw || !KINDS.includes(raw.kind)) throw invalid('Choose what kind of poll this is.');
  const kind = raw.kind;
  let options: PollConfig['options'] = [];
  if (kind === 'single' || kind === 'multi') {
    const labelled = (raw.options ?? []).map((o) => ({ id: o.id, label: str(o.label).trim().slice(0, 80) })).filter((o) => o.label);
    if (labelled.length < 2) throw invalid('Give the poll at least two answers to choose from.');
    if (labelled.length > 8) throw invalid('A poll can have up to 8 answers.');
    const labels = new Set<string>(); const ids = new Set<string>();
    options = labelled.map((o) => {
      const key = o.label.toLowerCase();
      if (labels.has(key)) throw invalid('Two answers are the same.');
      labels.add(key);
      let id = typeof o.id === 'string' && ID_RE.test(o.id) && !ids.has(o.id) ? o.id : randomId('o', 6);
      while (ids.has(id)) id = randomId('o', 6);
      ids.add(id);
      return { id, label: o.label };
    });
  }
  return {
    kind, options,
    lowLabel: kind === 'scale' ? str(raw.lowLabel).trim().slice(0, 40) : '', highLabel: kind === 'scale' ? str(raw.highLabel).trim().slice(0, 40) : '',
    showResults: raw.showResults && REVEALS.includes(raw.showResults) ? raw.showResults : 'after', anonymous: raw.anonymous !== false,
  };
}

/**
 * Validates parts sent by a client (400 `invalid` with a plain sentence on the first problem).
 * With `existing` (a session's parts as stored) the result carries runtime state: a part whose id and type
 * are already in the session keeps its lock and poll state, and a poll that has been opened keeps its stored
 * settings whatever was sent, so a promise made to people who answered cannot be changed afterwards.
 */
export function cleanBlocks(input: PlanBlockInput[]): PlanBlock[];
export function cleanBlocks(input: PlanBlockInput[], opts: { existing: StoredBlock[] }): StoredBlock[];
export function cleanBlocks(input: PlanBlockInput[], opts?: { existing: StoredBlock[] }): (PlanBlock | StoredBlock)[] {
  if (!Array.isArray(input) || input.length < 1) throw invalid('A plan needs at least one part.');
  if (input.length > MAX_BLOCKS) throw invalid(`A plan can have up to ${MAX_BLOCKS} parts.`);
  if (input.filter((b) => b.type === 'checkin').length > 1) throw invalid('A plan can have one check-in.');
  if (input.filter((b) => b.type === 'wrapup').length > 1) throw invalid('A plan can have one wrap-up.');
  const before = new Map((opts?.existing ?? []).map((b) => [b.id, b]));
  const ids = new Set<string>();
  // Ids that are in use, or were until this edit, are never handed to a different part: answers are keyed by them.
  const taken = new Set<string>([...before.keys(), ...input.map((b) => b.id).filter((x): x is string => typeof x === 'string')]);
  const newId = () => { let id = randomId('b', 8); while (taken.has(id)) id = randomId('b', 8); taken.add(id); return id; };
  return input.map((raw) => {
    if (!TYPES.includes(raw.type)) throw invalid('That kind of part is not known.');
    const type = raw.type;
    let title = str(raw.title).trim().slice(0, 120);
    if (!title) {
      if (type === 'poll') throw invalid('Write the poll’s question.');
      if (type === 'content') throw invalid('Give every part a title.');
      title = type === 'checkin' ? 'Check in' : 'Wrap up';
    }
    const old = typeof raw.id === 'string' ? before.get(raw.id) : undefined;
    const same = old && old.type === type && !ids.has(old.id) ? old : undefined;
    // A part that changed type is a different part: it gets a new id, and the old one counts as removed.
    const id = same ? same.id : typeof raw.id === 'string' && ID_RE.test(raw.id) && !ids.has(raw.id) && !old ? raw.id : newId();
    ids.add(id);
    const startsLocked = typeof raw.startsLocked === 'boolean' ? raw.startsLocked : type === 'poll' || type === 'wrapup';
    let prompts: string[] = []; let link: PlanBlock['link'] = null;
    if (type === 'content') {
      prompts = (raw.prompts ?? []).map((p) => str(p).trim().slice(0, 200)).filter(Boolean).slice(0, 8);
      const url = str(raw.link?.url).trim();
      if (url) {
        if (!/^https?:\/\/\S+$/i.test(url) || url.length > 500) throw invalid('That link doesn’t look right. It should start with https://');
        link = { url, label: str(raw.link?.label).trim().slice(0, 80) || url };
      }
    }
    const frozen = same?.poll && same.poll.state !== 'ready' ? same.poll : null;
    const poll = type === 'poll' ? (frozen ? toPlanBlock(same!).poll! : cleanPoll(raw.poll)) : null;
    const plan: PlanBlock = { id, type, title, body: str(raw.body).trim().slice(0, 2000), startsLocked, prompts, link, poll };
    if (!opts) return plan;
    return { ...plan, locked: same ? same.locked : startsLocked, poll: poll ? { ...poll, state: same?.poll?.state ?? 'ready', openedAt: same?.poll?.openedAt ?? null, closedAt: same?.poll?.closedAt ?? null } : null } satisfies StoredBlock;
  });
}

/* ---------- Ready-made plans (code, not rows: the same for everyone in both realms) ---------- */

const part = (id: string, type: BlockType, title: string, body = '', extra: Partial<PlanBlock> = {}): PlanBlock =>
  ({ id, type, title, body, startsLocked: type === 'wrapup', prompts: [], link: null, poll: null, ...extra });
const pollPart = (id: string, title: string, kind: PollKind, showResults: PollReveal, startsLocked: boolean, extra: Partial<PollConfig> & { labels?: string[] } = {}): PlanBlock => {
  const { labels, ...rest } = extra;
  return part(id, 'poll', title, '', { startsLocked, poll: { kind, options: (labels ?? []).map((label, i) => ({ id: `${id}-${i + 1}`, label })), lowLabel: '', highLabel: '', showResults, anonymous: true, ...rest } });
};
const CHECKIN_BODY = 'Take a couple of quiet minutes to rate where you are today.';
const WRAPUP_BODY = 'How valuable was today’s session for you?';

export const STARTER_PLANS: StarterPlan[] = [
  {
    key: 'circle-classic', name: 'Dream Circle: the classic', description: 'Check in, share wins, one spotlight, one step. About an hour.',
    blocks: [
      part('checkin', 'checkin', 'Check in', CHECKIN_BODY),
      pollPart('arriving', 'One word for how you’re arriving today', 'text', 'live', false),
      part('wins', 'content', 'Wins since last time', 'Go around the circle: one thing that moved, however small.', { prompts: ['What moved?', 'Who helped?'] }),
      part('spotlight', 'content', 'Spotlight', 'One person shares a dream they are stuck on. The circle asks questions before offering ideas.', { prompts: ['What have you already tried?', 'What would make this 10% easier?'] }),
      pollPart('help', 'What would help you most before next time?', 'single', 'after', true, { labels: ['Someone to check in with me', 'A quiet hour to plan', 'An introduction to someone', 'Just time'] }),
      part('onestep', 'content', 'One step', 'Each person names one action for the days ahead.'),
      part('wrapup', 'wrapup', 'Wrap up', WRAPUP_BODY),
    ],
  },
  {
    key: 'accelerator-sprint', name: 'Dream Accelerator: work sprint', description: 'Update, focused work time, commitments. About 75 minutes.',
    blocks: [
      part('checkin', 'checkin', 'Check in', CHECKIN_BODY),
      part('update', 'content', 'Where it stands', 'Each person gives a two-minute update on the dream they are working on.'),
      pollPart('confidence', 'How confident are you that you’ll finish this week’s step?', 'scale', 'after', true, { lowLabel: 'Not at all', highLabel: 'Completely' }),
      part('work', 'content', 'Work session', 'Quiet, focused time on your hardest next step.'),
      part('commit', 'content', 'Commitments', 'Say out loud what you will finish before next time.'),
      part('wrapup', 'wrapup', 'Wrap up', WRAPUP_BODY),
    ],
  },
  {
    key: 'quick-pulse', name: 'Quick pulse (15 minutes)', description: 'A short touch-base when there is no time for a full session.',
    blocks: [
      pollPart('energy', 'How is your energy today?', 'scale', 'live', false, { lowLabel: 'Running on empty', highLabel: 'Full of energy' }),
      part('onething', 'content', 'One thing', 'One sentence each: the one thing you’re working on this week.'),
      pollPart('blockers', 'What’s getting in the way?', 'multi', 'after', true, { labels: ['Time', 'Money', 'Confidence', 'Not sure of the next step', 'Nothing right now'] }),
      part('wrapup', 'wrapup', 'Wrap up', WRAPUP_BODY),
    ],
  },
];
export const starterPlan = (key: string) => STARTER_PLANS.find((s) => s.key === key);
/** What a new group starts with, and what a group or session with no readable plan falls back to. */
export const defaultFlow = (kind: GroupKind): PlanBlock[] => starterPlan(kind === 'accelerator' ? 'accelerator-sprint' : 'circle-classic')!.blocks.map(toPlanBlock);

/* ---------- The library ---------- */

interface PlanRow { id: number; owner_user_id: number; name: string; description: string; blocks: string; updated_at: string }
const demo = (v: Viewer) => (v.isDemo ? 1 : 0);
const summary = (r: PlanRow, blocks: PlanBlock[]): SessionPlanSummary => ({ id: r.id, name: r.name, description: r.description, parts: blocks.length, polls: blocks.filter((b) => b.type === 'poll').length, updatedAt: r.updated_at });
const toPlan = (r: PlanRow): SessionPlan => { const blocks = parseBlocks(r.blocks) ?? []; return { ...summary(r, blocks), blocks }; };
function staffOnly(v: Viewer) {
  if (v.user.role === 'dreamer') throw new HttpError(403, 'Session plans are for coaches and Directors.', 'forbidden');
}
/** A plan is reachable only by the person who owns it, in their own realm. Anything else is "not found". */
export function ownPlanRow(db: DB, v: Viewer, id: number): PlanRow | undefined {
  return db.prepare('SELECT * FROM session_plans WHERE id = ? AND owner_user_id = ? AND is_demo = ?').get(id, v.user.id, demo(v)) as PlanRow | undefined;
}
function planRow(db: DB, v: Viewer, id: number): PlanRow {
  staffOnly(v);
  const r = ownPlanRow(db, v, id);
  if (!r) throw new HttpError(404, 'Plan not found.', 'not_found');
  return r;
}
const cleanName = (name: string | undefined) => (name ?? '').trim().slice(0, 120);
/** Names in one person's library, lower-cased (optionally leaving one plan out). */
function namesInLibrary(db: DB, v: Viewer, exceptId?: number): Set<string> {
  return new Set((db.prepare('SELECT id, name FROM session_plans WHERE owner_user_id = ? AND is_demo = ?').all(v.user.id, demo(v)) as { id: number; name: string }[]).filter((r) => r.id !== exceptId).map((r) => r.name.toLowerCase()));
}
/** Two plans with one name cannot be told apart when starting a session, so a new plan whose name is taken gets " (2)", " (3)"… */
function freeName(db: DB, v: Viewer, name: string): string {
  const taken = namesInLibrary(db, v);
  if (!taken.has(name.toLowerCase())) return name;
  for (let n = 2; ; n++) {
    const suffix = ` (${n})`;
    const candidate = name.slice(0, 120 - suffix.length) + suffix;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

export function listPlans(db: DB, v: Viewer): PlanLibrary {
  staffOnly(v);
  const rows = db.prepare('SELECT * FROM session_plans WHERE owner_user_id = ? AND is_demo = ? ORDER BY updated_at DESC, id DESC').all(v.user.id, demo(v)) as PlanRow[];
  return { plans: rows.map((r) => summary(r, parseBlocks(r.blocks) ?? [])), starters: STARTER_PLANS };
}

export function getPlan(db: DB, v: Viewer, id: number): SessionPlan {
  return toPlan(planRow(db, v, id));
}

/** Adds a plan to the viewer's library from parts that are already clean. */
export function insertPlan(db: DB, v: Viewer, name: string, description: string, blocks: PlanBlock[]): SessionPlan {
  staffOnly(v);
  if (!name) throw invalid('Give the plan a name.');
  const n = (db.prepare('SELECT COUNT(*) AS n FROM session_plans WHERE owner_user_id = ? AND is_demo = ?').get(v.user.id, demo(v)) as { n: number }).n;
  if (n >= MAX_PLANS) throw invalid(`You have ${MAX_PLANS} plans. Delete one you no longer use first.`);
  const now = nowIso();
  const id = Number(db.prepare('INSERT INTO session_plans (owner_user_id, name, description, blocks, is_demo, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(v.user.id, freeName(db, v, name), description, JSON.stringify(blocks), demo(v), now, now).lastInsertRowid);
  return getPlan(db, v, id);
}

export function createPlan(db: DB, v: Viewer, body: PlanBody): SessionPlan {
  staffOnly(v);
  if (body.copyOf != null && body.starter != null) throw invalid('Choose one plan to start from.');
  const description = body.description?.trim().slice(0, 500);
  if (body.copyOf != null) {
    const src = toPlan(planRow(db, v, body.copyOf));
    return insertPlan(db, v, cleanName(body.name) || `Copy of ${src.name}`.slice(0, 120), description ?? src.description, freshIds(body.blocks ? cleanBlocks(body.blocks) : src.blocks));
  }
  if (body.starter != null) {
    const src = starterPlan(body.starter);
    if (!src) throw invalid('That ready-made plan no longer exists.');
    return insertPlan(db, v, cleanName(body.name) || src.name, description ?? src.description, freshIds(body.blocks ? cleanBlocks(body.blocks) : src.blocks));
  }
  const name = cleanName(body.name);
  if (!name) throw invalid('Give the plan a name.');
  const blocks = body.blocks ? cleanBlocks(body.blocks) : cleanBlocks([{ type: 'checkin', title: 'Check in', body: CHECKIN_BODY }, { type: 'wrapup', title: 'Wrap up', body: WRAPUP_BODY }]);
  return insertPlan(db, v, name, description ?? '', blocks);
}

export function updatePlan(db: DB, v: Viewer, id: number, body: { name?: string; description?: string; blocks?: PlanBlockInput[] }): SessionPlan {
  const r = planRow(db, v, id);
  const name = body.name === undefined ? r.name : cleanName(body.name);
  if (!name) throw invalid('Give the plan a name.');
  if (name.toLowerCase() !== r.name.toLowerCase() && namesInLibrary(db, v, id).has(name.toLowerCase())) throw invalid(`You already have a plan called “${name}”. Give this one a different name.`);
  const blocks = body.blocks ? JSON.stringify(cleanBlocks(body.blocks)) : r.blocks;
  db.prepare('UPDATE session_plans SET name = ?, description = ?, blocks = ?, updated_at = ? WHERE id = ?').run(name, body.description === undefined ? r.description : body.description.trim().slice(0, 500), blocks, nowIso(), id);
  return getPlan(db, v, id);
}

export function deletePlan(db: DB, v: Viewer, id: number): { ok: true } {
  planRow(db, v, id);
  db.prepare('DELETE FROM session_plans WHERE id = ?').run(id);
  return { ok: true };
}

/** Overwrites the parts of one of the viewer's own plans (used when a session is saved back). */
export function replacePlanBlocks(db: DB, v: Viewer, id: number, blocks: PlanBlock[]): SessionPlan | null {
  if (v.user.role === 'dreamer' || !ownPlanRow(db, v, id)) return null;
  db.prepare('UPDATE session_plans SET blocks = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(blocks), nowIso(), id);
  return getPlan(db, v, id);
}
