/**
 * Dates on team tasks, said the same calm way everywhere: a date is a Target or a Deadline. A passed target is a
 * nudge ("Ready when you are"), a missed deadline is stated as a fact, and only a Critical task whose deadline is
 * close or missed is called "Time-sensitive". The words come from shared/teamDates.ts.
 */
import { createContext, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button, ConfirmDialog } from '@/components/ui';
import { IconCalendar, IconClock, IconFlag } from '@/components/icons';
import { useToast } from '@/components/toast';
import { errorMessage } from '@/api/client';
import { useSetDates } from '@/api/teamHooks';
import { plural } from '@/lib/format';
import { addDays, dueState, dueWords, fmtDay, freshStartDates, isTimeSensitive, nextMonday } from '@shared/teamDates';
import type { DueKind, MyTask, Task } from '@shared/types';
import { DateSheet, type DateChange } from './DateSheet';
import type { SaveTask } from './taskSave';
import { todayKey } from './teamShared';

interface DateApi { open: (task: Task) => void; change: (task: Task, next: DateChange) => Promise<void> }
const Ctx = createContext<DateApi | null>(null);
export const useDates = () => useContext(Ctx);

/** What a saved date change is called in its toast. */
function changeWords(task: Task, next: DateChange, today: string): string {
  const dueOn = 'dueOn' in next ? next.dueOn ?? null : task.dueOn;
  const kind: DueKind = next.dueKind ?? task.dueKind;
  if (!dueOn) return 'dueOn' in next ? 'Date cleared' : kind === 'deadline' ? 'A date here will be a deadline' : 'A date here will be a target';
  const day = fmtDay(dueOn, today);
  if (!('dueOn' in next) || dueOn === task.dueOn) return kind === 'deadline' ? `Deadline set for ${day}` : `Now a target: ${day}`;
  return kind === 'deadline' ? `Deadline set for ${day}` : `Target moved to ${day}`;
}

/**
 * Put once around a page's tasks. It owns the one date sheet, so the sheet stays open while the task it is for moves
 * between groups, and gives every DueChip and RetargetPrompt inside it the same save with the same Undo.
 */
export function DateSheetHost({ save, find, children }: { save: SaveTask; find: (id: number) => Task | undefined; children: ReactNode }) {
  const { toast, dismiss } = useToast();
  const [openId, setOpenId] = useState<number | null>(null);
  const today = todayKey();
  // One date toast at a time: a newer change replaces the older toast, and an older Undo can no longer undo it.
  const last = useRef<{ taskId: number; toastId: number; seq: number } | null>(null);
  const seq = useRef(0);
  const api = useMemo<DateApi>(() => ({
    open: (task) => setOpenId(task.id),
    change: async (task, next) => {
      const before: DateChange = { ...('dueOn' in next ? { dueOn: task.dueOn } : {}), ...(next.dueKind ? { dueKind: task.dueKind } : {}) };
      if (('dueOn' in next ? next.dueOn === task.dueOn : true) && (next.dueKind ? next.dueKind === task.dueKind : true)) return;
      const mine = ++seq.current;
      if (last.current) dismiss(last.current.toastId);
      const outcome = await save(task, next, next);
      if (outcome !== 'saved' || mine !== seq.current) return;
      const after = { ...task, ...next } as Task;
      const toastId = toast(changeWords(task, next, today), 'success', {
        action: { label: 'Undo', onClick: () => { if (last.current?.seq === mine) { last.current = null; void save(after, before, before); } } },
      });
      last.current = { taskId: task.id, toastId, seq: mine };
    },
  }), [save, toast, dismiss, today]);
  const task = openId == null ? undefined : find(openId);
  return (
    <Ctx.Provider value={api}>
      {children}
      {task && <DateSheet task={task} today={today} onChange={(next) => void api.change(task, next)} onClose={() => setOpenId(null)} />}
    </Ctx.Provider>
  );
}

/**
 * A task's date, in words. Inside a DateSheetHost it is a button that opens the date sheet; elsewhere (or with
 * `readOnly`) it is plain text. With no date it shows `emptyLabel`, or nothing.
 */
export function DueChip({ task, done, short, emptyLabel, readOnly }: { task: Task; done: boolean; short?: boolean; emptyLabel?: string; readOnly?: boolean }) {
  const dates = useDates();
  const today = todayKey();
  const state = dueState({ dueOn: task.dueOn, dueKind: task.dueKind, done }, today);
  if (state === 'none' && (!emptyLabel || readOnly || !dates)) return null;
  const words = state === 'none' ? emptyLabel! : dueWords(state, task.dueKind, fmtDay(task.dueOn!, today), short);
  const cls = `tm-duechip${state === 'pastTarget' ? ' is-ready' : state === 'missedDeadline' ? ' is-missed' : state === 'none' ? ' is-empty' : ''}`;
  const inner = <>{task.dueKind === 'deadline' && state !== 'none' && state !== 'done' ? <IconFlag /> : <IconCalendar />}<span>{words}</span></>;
  if (readOnly || !dates) return <span className={cls} data-testid="due-chip">{inner}</span>;
  return (
    <button type="button" className={cls} data-testid="due-chip" aria-label={state === 'none' ? `${words} to “${task.title}”` : `${words}. Change the date`}
      onClick={(e) => { e.stopPropagation(); dates.open(task); }}>
      {inner}
    </button>
  );
}

/** The only red on a task: Critical, and its deadline is within two days or missed. */
export function TimeSensitive({ task, done }: { task: Task; done: boolean }) {
  if (!isTimeSensitive({ dueOn: task.dueOn, dueKind: task.dueKind, priority: task.priority, done }, todayKey())) return null;
  return <span className="tm-sensitive" data-testid="time-sensitive"><IconClock /> Time-sensitive</span>;
}

/** On a passed target: one tap gives it a new one. Renders nothing for any other state. */
export function RetargetPrompt({ task, done, short }: { task: Task; done: boolean; /** The date chip above already says it: ask only. */ short?: boolean }) {
  const dates = useDates();
  const today = todayKey();
  if (!dates || dueState({ dueOn: task.dueOn, dueKind: task.dueKind, done }, today) !== 'pastTarget') return null;
  const set = (dueOn: string | null) => void dates.change(task, { dueOn });
  return (
    <div className="tm-retarget" data-testid="retarget" onClick={(e) => e.stopPropagation()}>
      <span className="tm-retarget-text">{short ? 'New target?' : `${dueWords('pastTarget', 'target', fmtDay(task.dueOn!, today))}. New target?`}</span>
      <div className="tm-retarget-chips" role="group" aria-label={`New target for “${task.title}”`}>
        <Button variant="secondary" size="sm" onClick={() => set(addDays(today, 1))} data-testid="retarget-tomorrow">Tomorrow</Button>
        <Button variant="secondary" size="sm" onClick={() => set(nextMonday(today))} data-testid="retarget-next-week">Next week</Button>
        <Button variant="secondary" size="sm" onClick={() => set(addDays(today, 14))} data-testid="retarget-two-weeks">In two weeks</Button>
        <Button variant="secondary" size="sm" onClick={() => dates.open(task)} data-testid="retarget-pick">Pick a date</Button>
        <Button variant="ghost" size="sm" onClick={() => set(null)} data-testid="retarget-none">No date</Button>
      </div>
    </div>
  );
}

/** Fresh start: every passed target of mine gets a new one, spread over the next two weeks. Deadlines stay put. */
export function FreshStart({ tasks, ranks }: { tasks: MyTask[]; /** My top 3, in order. */ ranks: number[] }) {
  const { toast } = useToast();
  const setDates = useSetDates();
  const [asking, setAsking] = useState(false);
  const today = todayKey();
  const plan = freshStartDates(tasks.map((t) => ({ id: t.id, dueOn: t.dueOn, dueKind: t.dueKind, priority: t.priority, done: t.done, rank: ranks.includes(t.id) ? ranks.indexOf(t.id) + 1 : null })), today);
  if (!plan.length) return null;
  const fail = (err: unknown) => toast(errorMessage(err), 'error');
  const run = () => {
    const was = new Map(tasks.map((t) => [t.id, t]));
    setDates.mutate(plan.map((p) => ({ ...p, rev: was.get(p.id)?.rev ?? 0 })), {
      onSuccess: (r) => {
        setAsking(false);
        const moved = r.tasks;
        const left = r.skipped.length ? ` ${plural(r.skipped.length, 'task')} changed meanwhile and kept ${r.skipped.length === 1 ? 'its' : 'their'} date.` : '';
        if (!moved.length) { toast(`Nothing was moved.${left}`, 'info'); return; }
        // Undo puts back only what this moved, and only where nobody changed it since (the revs this call returned).
        const back = moved.map((t) => ({ id: t.id, rev: t.rev, dueOn: was.get(t.id)?.dueOn ?? null }));
        toast(`New targets for ${plural(moved.length, 'task')}.${left}`, 'success', {
          action: { label: 'Undo', onClick: () => setDates.mutate(back, { onSuccess: (u) => toast(u.skipped.length ? `Targets put back, except ${plural(u.skipped.length, 'task')} someone changed since.` : 'Targets put back.'), onError: fail }) },
        });
      },
      onError: (err) => { setAsking(false); fail(err); },
    });
  };
  return (
    <>
      <Button variant="secondary" size="sm" onClick={() => setAsking(true)} data-testid="fresh-start">Fresh start</Button>
      <ConfirmDialog open={asking} onClose={() => setAsking(false)} onConfirm={run} loading={setDates.isPending} confirmLabel="Give them new targets"
        title={plan.length === 1 ? 'Give this task a new target?' : `Give these ${plan.length} tasks new targets?`}
        body={plan.length === 1 ? 'It gets a target in the next two weeks. Deadlines are not touched.' : 'They are spread over the next two weeks, your top 3 first. Deadlines are not touched.'} />
    </>
  );
}
