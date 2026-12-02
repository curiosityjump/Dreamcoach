/**
 * Saving a change to a team task so that two people editing at once never silently overwrite each other.
 *
 * - One at a time per task: a second change waits for the first and goes out with the `rev` the first returned.
 * - A content change carries the `rev` it started from and remembers the values it started from (its base).
 * - When the server says the task changed meanwhile (409), shared/taskMerge.ts decides: the other person changed
 *   something else → send again, silently; both changed the same thing → a clash, which the caller shows as a choice.
 *   Nothing of mine is lost and nothing of theirs is overwritten.
 * - Checklist steps and labels are single-item operations and need no rev.
 */
import { useCallback, useRef, useState } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { ApiRequestError, errorMessage, patch as apiPatch, post } from '@/api/client';
import type { TaskBody } from '@/api/teamHooks';
import { useToast } from '@/components/toast';
import { firstName } from '@/lib/format';
import { resolveConflict, taskFields, TASK_FIELDS, type TaskField, type TaskFields } from '@shared/taskMerge';
import type { ChecklistOp, LabelOp, MyTask, ProjectDetail, Task } from '@shared/types';

export type SaveState = 'idle' | 'saving' | 'saved' | 'error';
/** saved = on the server. clash = someone changed the same thing; nothing was overwritten. failed = an error (already shown). */
export type SaveOutcome = 'saved' | 'clash' | 'failed';
/**
 * Saves a change to a task; `optimistic` is shown at once. `base` is what the changed fields held when the edit began;
 * left out, it is read from `task` (right for a select or a button, where the edit begins and ends in one tap).
 */
export type SaveTask = (task: Task, body: TaskBody, optimistic?: Partial<Task>, base?: Partial<TaskFields>) => Promise<SaveOutcome>;
export type TaskOp = (task: Task, op: ({ kind: 'checklist' } & ChecklistOp) | ({ kind: 'label' } & LabelOp), optimistic?: Partial<Task>) => Promise<boolean>;
/** Someone changed the same field while I was editing. `theirs` is the task as the server has it now. */
export interface Clash { theirs: Task; fields: TaskField[]; mine: Partial<TaskFields>; by: string }

// Shared by every page: what is on its way for each task, and the newest rev any answer has shown.
const chains = new Map<number, Promise<unknown>>();
const latestRev = new Map<number, number>();
const sawRev = (t: Task) => { if ((latestRev.get(t.id) ?? 0) < t.rev) latestRev.set(t.id, t.rev); };
const hasContent = (b: TaskBody) => TASK_FIELDS.some((f) => f in b);

/** Show a change to a task wherever it is on screen: its project's board and "My tasks". */
export function patchTaskCaches(qc: QueryClient, projectId: number, taskId: number, change: Partial<Task>) {
  qc.setQueryData<ProjectDetail>(['team', 'project', projectId], (p) => p && { ...p, tasks: p.tasks.map((t) => (t.id === taskId ? { ...t, ...change } : t)) });
  qc.setQueryData<MyTask[]>(['team', 'my-tasks'], (list) => list?.map((t) => (t.id === taskId ? { ...t, ...change } : t)));
}

export const changedBy = (t: Task) => (t.updatedBy ? firstName(t.updatedBy.name) : 'Someone');

export function useTaskSaver(opts: { /** Return true when the clash is shown by the caller; otherwise a toast explains it. */ onClash?: (c: Clash) => boolean } = {}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [state, setState] = useState<SaveState>('idle');
  const pending = useRef(0);
  const onClash = useRef(opts.onClash);
  onClash.current = opts.onClash;

  const begin = (task: Task, optimistic?: Partial<Task>) => {
    pending.current += 1;
    setState('saving');
    sawRev(task);
    void qc.cancelQueries({ queryKey: ['team', 'project', task.projectId] });
    void qc.cancelQueries({ queryKey: ['team', 'my-tasks'] });
    if (optimistic) patchTaskCaches(qc, task.projectId, task.id, optimistic);
  };
  /** The server's answer goes on screen unless another change to the same page is still on its way. */
  const settle = (saved: Task, quiet = false) => {
    sawRev(saved);
    pending.current -= 1;
    if (pending.current > 0) return;
    patchTaskCaches(qc, saved.projectId, saved.id, saved);
    setState(quiet ? 'idle' : 'saved');
    void qc.invalidateQueries({ queryKey: ['team'] });
  };
  const fail = (task: Task, err: unknown) => {
    pending.current -= 1;
    setState('error');
    if (err instanceof ApiRequestError && err.code === 'stale_client') toast(err.message, 'error', { action: { label: 'Reload', onClick: () => window.location.reload() }, duration: 15000 });
    else toast(err instanceof TypeError ? 'Couldn’t reach Dream Coach. Try again in a moment.' : errorMessage(err), 'error');
    void qc.invalidateQueries({ queryKey: ['team', 'project', task.projectId] });
    void qc.invalidateQueries({ queryKey: ['team', 'my-tasks'] });
  };
  const queue = <T,>(taskId: number, run: () => Promise<T>): Promise<T> => {
    const next = (chains.get(taskId) ?? Promise.resolve()).then(run, run);
    const tail = next.catch(() => {});
    chains.set(taskId, tail);
    void tail.then(() => { if (chains.get(taskId) === tail) chains.delete(taskId); });
    return next;
  };
  const clashed = (theirs: Task, fields: TaskField[], mine: Partial<TaskFields>) => {
    const c: Clash = { theirs, fields, mine: Object.fromEntries(fields.map((f) => [f, mine[f]])) as Partial<TaskFields>, by: changedBy(theirs) };
    if (onClash.current?.(c)) return;
    const text = typeof c.mine.description === 'string' ? c.mine.description : null;
    if (text != null) {
      // My words must not vanish with a dialog that has already closed.
      toast(`${c.by} also edited that description, so yours was not saved over it.`, 'info', { duration: 20000, action: { label: 'Copy my text', onClick: () => void navigator.clipboard?.writeText(text) } });
    } else toast(`${c.by} changed that at the same moment, so yours was not saved. Open the task to see it.`, 'info');
  };

  const save: SaveTask = useCallback((task, body, optimistic, baseIn) => {
    const content = hasContent(body);
    const mine = Object.fromEntries(TASK_FIELDS.filter((f) => f in body).map((f) => [f, body[f]])) as Partial<TaskFields>;
    const shown = taskFields(task);
    const base: Partial<TaskFields> = baseIn ?? Object.fromEntries(TASK_FIELDS.filter((f) => f in mine).map((f) => [f, shown[f]]));
    const move = { ...('columnId' in body ? { columnId: body.columnId } : {}), ...('beforeTaskId' in body ? { beforeTaskId: body.beforeTaskId } : {}) };
    // The task may already have changed on screen under a draft that began earlier: that is a clash without asking the server.
    if (content && baseIn) {
      const r = resolveConflict(base, mine, shown);
      if (r.kind === 'clash') { clashed(task, r.fields, mine); return Promise.resolve<SaveOutcome>('clash'); }
    }
    begin(task, optimistic);
    return queue(task.id, async (): Promise<SaveOutcome> => {
      let send: Partial<TaskFields> = mine;
      let rev = Math.max(task.rev, latestRev.get(task.id) ?? 0);
      let outcome: SaveOutcome = 'saved';
      try {
        for (let attempt = 0; ; attempt++) {
          try {
            const saved = await apiPatch<Task>(`/team/tasks/${task.id}`, { ...move, ...send, ...(content ? { rev } : {}) });
            settle(saved);
            return outcome;
          } catch (err) {
            const theirs = err instanceof ApiRequestError && err.status === 409 && err.code === 'conflict' ? (err.body as unknown as { task?: Task }).task : undefined;
            if (!theirs || attempt >= 3) throw err;
            sawRev(theirs);
            const r = resolveConflict(base, send, taskFields(theirs));
            if (r.kind === 'clash') {
              outcome = 'clash';
              patchTaskCaches(qc, theirs.projectId, theirs.id, theirs);
              clashed(theirs, r.fields, send);
            }
            send = r.send;
            rev = theirs.rev;
            // Nothing left of mine to send (it clashed, or the server already has it): show the server's task.
            if (!Object.keys(send).length && !Object.keys(move).length) { settle(theirs, outcome === 'clash'); return outcome; }
          }
        }
      } catch (err) {
        fail(task, err);
        return 'failed';
      }
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /** One checklist step or one label. A step someone else removed comes back as an info toast, with the task as it is now. */
  const op: TaskOp = useCallback((task, { kind, ...body }, optimistic) => {
    begin(task, optimistic);
    return queue(task.id, async () => {
      try {
        settle(await post<Task>(`/team/tasks/${task.id}/${kind === 'checklist' ? 'checklist' : 'labels'}`, body));
        return true;
      } catch (err) {
        const now = err instanceof ApiRequestError && err.status === 409 ? (err.body as unknown as { task?: Task }).task : undefined;
        if (now) { settle(now); toast(errorMessage(err), 'info'); return false; }
        fail(task, err);
        return false;
      }
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return { save, op, state, setState };
}
