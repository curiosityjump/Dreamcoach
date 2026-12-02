// Think out loud (pure): how an "update" item changes an existing task. The plan screen uses previewUpdate for the
// before → after card, and the server uses the same helpers at set-up, so what is shown is what happens.
import type { ChecklistItem, DueKind, TaskPriority, TaskSnapshot, TeamMember, ThinkItemCore } from './types.ts';
import { dueWords, fmtDay, IMPORTANCE_WORDS, isDay } from './teamDates.ts';

/** Two step texts are the same step when they match after trimming, collapsing spaces and ignoring case. */
export const stepKey = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase();

export interface MergedStep { id: string | null; text: string; done: boolean; isNew: boolean }

/**
 * The checklist after an update. `texts` is the complete revised list, in order: a text that matches a current step
 * keeps that step's id and tick, anything else is new. A current step missing from the list comes off only when its id
 * is in `removeItemIds`; otherwise it is kept at the end (so a step a teammate added after the plan was made survives).
 * An empty `texts` leaves the checklist alone.
 */
export function mergeChecklist(current: ChecklistItem[], texts: string[], removeItemIds: string[] = []): MergedStep[] {
  const keep = (c: ChecklistItem): MergedStep => ({ id: c.id, text: c.text, done: c.done, isNew: false });
  const wanted = texts.map((t) => t.trim()).filter(Boolean);
  if (!wanted.length) return current.map(keep);
  const left = [...current];
  const out: MergedStep[] = [];
  const seen = new Set<string>();
  for (const text of wanted) {
    const key = stepKey(text);
    if (seen.has(key)) continue;
    seen.add(key);
    const i = left.findIndex((c) => stepKey(c.text) === key);
    if (i === -1) out.push({ id: null, text, done: false, isNew: true });
    else out.push(keep(left.splice(i, 1)[0]!));
  }
  for (const c of left) if (!removeItemIds.includes(c.id)) out.push(keep(c));
  return out;
}

/** Steps to append: the texts not already on the checklist (and not repeated among themselves). */
export function newSteps(current: ChecklistItem[], texts: string[]): string[] {
  const have = new Set(current.map((c) => stepKey(c.text)));
  const out: string[] = [];
  for (const raw of texts) {
    const text = raw.trim();
    if (!text || have.has(stepKey(text))) continue;
    have.add(stepKey(text));
    out.push(text);
  }
  return out;
}

/** The date an update item sets, or null when it leaves the date alone. A bare `deadline` turns an existing date into a deadline. */
export function updateDate(before: Pick<TaskSnapshot, 'dueOn' | 'dueKind'>, item: Pick<ThinkItemCore, 'when' | 'deadline'>): { dueOn: string; dueKind: DueKind } | null {
  if (isDay(item.when)) return { dueOn: item.when, dueKind: item.deadline ? 'deadline' : 'target' };
  if (item.deadline && before.dueOn && before.dueKind !== 'deadline') return { dueOn: before.dueOn, dueKind: 'deadline' };
  return null;
}

export interface UpdatePreview {
  /** The checklist as it will be, or null when the update leaves it alone. */
  checklist: MergedStep[] | null;
  /** Current steps that would be removed. Their ids go back to the server as `removeItemIds`. */
  comesOff: ChecklistItem[];
  /** Text added to the end of the description ('' = none). */
  addsToDescription: string;
  /** One line per value that changes, both sides in words. */
  changes: { field: 'date' | 'who' | 'importance'; label: string; from: string; to: string }[];
}

const dateWords = (dueOn: string | null, kind: DueKind) => (dueOn ? dueWords('ahead', kind, fmtDay(dueOn)) : 'No date');

/**
 * Before → after for an `update` item. `assignee` is the team member the server resolved `who` to (null or undefined
 * leaves the assignee alone).
 */
export function previewUpdate(before: TaskSnapshot, item: Pick<ThinkItemCore, 'tasks' | 'notes' | 'when' | 'deadline' | 'importance'> & { assignee?: TeamMember | null }): UpdatePreview {
  const wanted = item.tasks.map((t) => t.trim()).filter(Boolean);
  let checklist: MergedStep[] | null = null;
  let comesOff: ChecklistItem[] = [];
  if (wanted.length) {
    const keys = new Set(wanted.map(stepKey));
    comesOff = before.checklist.filter((c) => !keys.has(stepKey(c.text)));
    checklist = mergeChecklist(before.checklist, wanted, comesOff.map((c) => c.id));
  }
  const changes: UpdatePreview['changes'] = [];
  const date = updateDate(before, item);
  if (date && (date.dueOn !== before.dueOn || date.dueKind !== before.dueKind)) changes.push({ field: 'date', label: 'Date', from: dateWords(before.dueOn, before.dueKind), to: dateWords(date.dueOn, date.dueKind) });
  if (item.assignee && item.assignee.id !== before.assignee?.id) changes.push({ field: 'who', label: 'Who', from: before.assignee?.name ?? 'No one', to: item.assignee.name });
  if (item.importance && item.importance !== before.priority) changes.push({ field: 'importance', label: 'Importance', from: IMPORTANCE_WORDS[before.priority], to: IMPORTANCE_WORDS[item.importance as TaskPriority] });
  return { checklist, comesOff, addsToDescription: item.notes.trim(), changes };
}

/** True when an update item would change nothing at all. */
export const isEmptyUpdate = (p: UpdatePreview) => !p.changes.length && !p.addsToDescription && !p.comesOff.length && !(p.checklist ?? []).some((s) => s.isNew);
