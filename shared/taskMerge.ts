// What to do when a task changed on the server while someone was editing it (pure).
import type { DueKind, Task, TaskPriority } from './types.ts';

/** The fields a content edit can change, in the shape the PATCH body uses. */
export interface TaskFields { title: string; description: string; assigneeId: number | null; dueOn: string | null; dueKind: DueKind; priority: TaskPriority }
export type TaskField = keyof TaskFields;
export const TASK_FIELDS: TaskField[] = ['title', 'description', 'assigneeId', 'dueOn', 'dueKind', 'priority'];

export const taskFields = (t: Pick<Task, 'title' | 'description' | 'assignee' | 'dueOn' | 'dueKind' | 'priority'>): TaskFields =>
  ({ title: t.title, description: t.description, assigneeId: t.assignee?.id ?? null, dueOn: t.dueOn, dueKind: t.dueKind, priority: t.priority });

export type Resolution =
  /** The other person changed something else (or the same thing to the same value): send mine again with the new rev. */
  | { kind: 'retry'; send: Partial<TaskFields> }
  /** Both changed the same field to different values. Nothing is sent; the person chooses. `send` holds my fields that did not clash. */
  | { kind: 'clash'; fields: TaskField[]; send: Partial<TaskFields> };

/**
 * `base` is what the fields I am changing held when my edit began, `mine` what I am saving, `theirs` the task as the
 * server has it now. A field clashes only when the server's value differs from both my base and my new value.
 */
export function resolveConflict(base: Partial<TaskFields>, mine: Partial<TaskFields>, theirs: TaskFields): Resolution {
  const fields: TaskField[] = [];
  const send: Partial<TaskFields> = {};
  for (const f of TASK_FIELDS) {
    if (!(f in mine) || mine[f] === undefined) continue;
    if (theirs[f] === mine[f]) continue; // already what I wanted
    if (!(f in base) || theirs[f] !== base[f]) fields.push(f); // changed under me (or I cannot tell)
    else (send as Record<string, unknown>)[f] = mine[f];
  }
  return fields.length ? { kind: 'clash', fields, send } : { kind: 'retry', send };
}
