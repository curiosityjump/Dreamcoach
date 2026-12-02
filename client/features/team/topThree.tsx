/**
 * Top 3: each person keeps a ranked list of up to three open team tasks, and everyone can see everyone's.
 * It informs only; no date, order or importance changes because of it. Only the owner changes their own list.
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useQueries } from '@tanstack/react-query';
import { Button, Card, CardHead, Modal, ModalCancel, Segmented } from '@/components/ui';
import { IconChevronDown, IconInfo, IconPlus, IconSearch, IconX } from '@/components/icons';
import { useToast } from '@/components/toast';
import { errorMessage, get } from '@/api/client';
import { useMyTasks, usePriorities, useProjects, useSetMyPriorities } from '@/api/teamHooks';
import { useUser } from '@/auth/AuthContext';
import { firstName } from '@/lib/format';
import { assignPriority, movePriority, wouldBump } from '@shared/priorities';
import type { MyTask, ProjectDetail, Task, TopFor } from '@shared/types';
import { DueChip } from './dueUi';
import { Prioritizer } from './Prioritizer';
import { colorStyle, taskPath } from './teamShared';

type Ranked = MyTask & { rank: 1 | 2 | 3 };

/** My own list, and the one way to change it: the whole new list goes to the server. */
export function useMyTop() {
  const { user } = useUser();
  const { toast } = useToast();
  const priorities = usePriorities();
  const mutation = useSetMyPriorities();
  const list = priorities.data?.mine ?? [];
  const tasks: Ranked[] = priorities.data?.members.find((m) => m.member.id === user.id)?.tasks ?? [];
  const title = (id: number | undefined) => tasks.find((t) => t.id === id)?.title;
  const set = (next: number[], done: string) => mutation.mutateAsync(next).then(
    () => { toast(done, 'success', { action: { label: 'Undo', onClick: () => mutation.mutate(list, { onError: (err) => toast(errorMessage(err), 'error') }) } }); return true; },
    (err) => { toast(errorMessage(err), 'error'); return false; },
  );
  return { list, tasks, title, set, busy: mutation.isPending, loaded: !!priorities.data, error: priorities.error };
}

/** "#1 Maya" chips: whose top 3 a task is in. `mineOnly` shows just my own place, as "#1". */
export function TopBadges({ topFor, mineOnly }: { topFor: TopFor[]; mineOnly?: boolean }) {
  const { user } = useUser();
  const shown = mineOnly ? topFor.filter((t) => t.member.id === user.id) : topFor;
  if (!shown.length) return null;
  return (
    <>
      {shown.map((t) => {
        const mine = t.member.id === user.id;
        const whose = mine ? 'Your' : `${firstName(t.member.name)}’s`;
        return (
          <span key={t.member.id} className={`tm-top${mine ? ' is-mine' : ''}`} title={`${whose} number ${t.rank}`} data-testid="top-badge">
            <span aria-hidden>#{t.rank}{mineOnly ? '' : ` ${mine ? 'you' : firstName(t.member.name)}`}</span>
            <span className="sr-only">{whose} number {t.rank}</span>
          </span>
        );
      })}
    </>
  );
}

/** Three numbered places. With `top` (my own list) each filled place can move up, down or come off. */
export function TopSlots({ tasks, top }: { tasks: Ranked[]; top?: ReturnType<typeof useMyTop> }) {
  return (
    <ol className="tm-slots" data-testid="top-slots">
      {[1, 2, 3].map((rank) => {
        const t = tasks.find((x) => x.rank === rank);
        return (
          <li key={rank} className={`tm-slot3${t ? '' : ' is-open'}`} data-testid="top-slot">
            <span className="tm-slot3-rank" aria-hidden>{rank}</span>
            {!t ? <span className="muted">Open</span> : (
              <>
                <div className="tm-slot3-main">
                  <Link to={taskPath(t)} className="tm-slot3-title">{t.title}</Link>
                  <span className="tm-slot3-meta">
                    <span className="tm-myrow-project" style={colorStyle(t.projectColor)}><span className="tm-dot" aria-hidden /> {t.projectName}</span>
                    <span data-testid="top-slot-who">{t.assignee ? t.assignee.name : 'Unassigned'}</span>
                    <DueChip task={t} done={t.done} readOnly short />
                  </span>
                </div>
                {top && (
                  <div className="tm-slot3-actions">
                    {rank > 1 && <Button variant="ghost" size="sm" icon disabled={top.busy} aria-label={`Move “${t.title}” up`} onClick={() => void top.set(movePriority(top.list, t.id, -1), 'Top 3 updated.')} data-testid="top-up"><IconChevronDown style={{ transform: 'rotate(180deg)' }} /></Button>}
                    {rank < tasks.length && <Button variant="ghost" size="sm" icon disabled={top.busy} aria-label={`Move “${t.title}” down`} onClick={() => void top.set(movePriority(top.list, t.id, 1), 'Top 3 updated.')} data-testid="top-down"><IconChevronDown /></Button>}
                    <Button variant="ghost" size="sm" icon disabled={top.busy} aria-label={`Take “${t.title}” off your top 3`} onClick={() => void top.set(assignPriority(top.list, t.id, null).list, 'Taken off your top 3.')} data-testid="top-remove"><IconX /></Button>
                  </div>
                )}
              </>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** The buttons under my own three: add from a picker, or let the Prioritizer help choose. */
export function TopActions({ top }: { top: ReturnType<typeof useMyTop> }) {
  const mine = useMyTasks();
  const [dialog, setDialog] = useState<'add' | 'choose' | null>(null);
  const open = (mine.data ?? []).filter((t) => !t.done);
  return (
    <div className="tm-top-actions">
      <Button variant="secondary" size="sm" onClick={() => setDialog('add')} data-testid="top-add"><IconPlus /> Add a task</Button>
      {/* The choice includes what is already in my top 3 (often someone else's task), so nothing drops off unseen. */}
      {open.length + top.tasks.filter((t) => !open.some((o) => o.id === t.id)).length >= 2 && <Button variant="ghost" size="sm" onClick={() => setDialog('choose')} data-testid="top-help">Help me choose</Button>}
      {dialog === 'add' && <TopPicker top={top} mine={open} onClose={() => setDialog(null)} />}
      {dialog === 'choose' && (
        <Prioritizer title="Choose my top 3" doneLabel="Make these my top 3" keep={3} current={top.list}
          items={[...top.tasks.filter((t) => !open.some((o) => o.id === t.id)), ...open].map((t) => ({ id: t.id, title: t.title, sub: t.assignee && !open.some((o) => o.id === t.id) ? `${t.projectName} · ${t.assignee.name}` : t.projectName }))}
          onClose={() => setDialog(null)}
          onDone={async (ids) => { if (await top.set(ids, 'Your top 3 is set.')) setDialog(null); }} />
      )}
    </div>
  );
}

/** The "My top 3" card on the Projects page. */
export function MyTopThree() {
  const top = useMyTop();
  return (
    <Card className="tm-mytop" data-testid="my-top3">
      <CardHead title="My top 3" sub="What matters most to you right now. The team can see it." actions={<Link to="/projects/priorities" className="small" data-testid="team-top3-link">Team top 3</Link>} />
      {top.error ? <div className="callout callout-muted" role="alert"><IconInfo /> {errorMessage(top.error)}</div>
        : !top.loaded ? <div className="muted small">Loading your top 3…</div>
        : (
          <>
            {!top.tasks.length && <p className="tm-top-empty">Pick up to three tasks that matter most to you right now. The team can see them.</p>}
            <TopSlots tasks={top.tasks} top={top} />
            <TopActions top={top} />
          </>
        )}
    </Card>
  );
}

/** Every open task in the realm (one request per open project), for "Show everyone's tasks". */
function useAllOpenTasks(enabled: boolean): { tasks: MyTask[]; loading: boolean } {
  const projects = useProjects();
  const active = (projects.data ?? []).filter((p) => !p.archivedAt);
  const details = useQueries({ queries: active.map((p) => ({ queryKey: ['team', 'project', p.id], queryFn: () => get<ProjectDetail>(`/team/projects/${p.id}`), enabled, staleTime: 20_000 })) });
  const tasks = details.flatMap((d) => {
    const p = d.data;
    if (!p) return [];
    const cols = new Map(p.columns.map((c) => [c.id, c]));
    return p.tasks.filter((t) => !cols.get(t.columnId)?.isDone).map((t): MyTask => ({ ...t, projectName: p.name, projectColor: p.color, columnName: cols.get(t.columnId)?.name ?? '', done: false }));
  });
  return { tasks, loading: enabled && (projects.isLoading || details.some((d) => d.isLoading)) };
}

function TopPicker({ top, mine, onClose }: { top: ReturnType<typeof useMyTop>; mine: MyTask[]; onClose: () => void }) {
  const [everyone, setEveryone] = useState(false);
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<MyTask | null>(null);
  const all = useAllOpenTasks(everyone);
  const q = search.trim().toLowerCase();
  const rows = (everyone ? all.tasks : mine).filter((t) => !top.list.includes(t.id) && (!q || t.title.toLowerCase().includes(q) || t.projectName.toLowerCase().includes(q)));
  const place = async (rank: number) => {
    if (!picked) return;
    if (await top.set(assignPriority(top.list, picked.id, rank).list, `“${picked.title}” is in your top 3.`)) onClose();
  };
  if (picked) {
    const places = Math.min(3, top.list.length + 1);
    return (
      <Modal open onClose={onClose} title="Which place?">
        <div className="stack" data-testid="top-place">
          <p><b>{picked.title}</b></p>
          <div className="stack tm-choices">
            {Array.from({ length: places }, (_, i) => i + 1).map((rank) => {
              const bumped = top.title(wouldBump(top.list, picked.id, rank));
              return (
                <button key={rank} type="button" className="tm-place" disabled={top.busy} onClick={() => void place(rank)} data-testid={`top-place-${rank}`}>
                  <span className="tm-slot3-rank" aria-hidden>{rank}</span>
                  <span className="tm-place-text"><b>Number {rank}</b>{bumped && <span className="tm-bump" data-testid="top-bump">“{bumped}” would drop off your top 3.</span>}</span>
                </button>
              );
            })}
          </div>
          <div className="row" style={{ justifyContent: 'flex-end' }}><Button variant="secondary" onClick={() => setPicked(null)}>Back to the list</Button></div>
        </div>
      </Modal>
    );
  }
  return (
    <Modal open onClose={onClose} title="Add to my top 3">
      <div className="stack" data-testid="top-picker">
        <label className="tm-search tm-search-wide">
          <IconSearch style={{ width: 16, height: 16 }} />
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search tasks" aria-label="Search tasks" data-testid="top-search" />
        </label>
        <label className="tm-choice" data-testid="top-everyone">
          <input type="checkbox" checked={everyone} onChange={(e) => setEveryone(e.target.checked)} /> Show everyone’s tasks
        </label>
        {all.loading ? <div className="muted small" role="status">Loading tasks…</div>
          : !rows.length ? <p className="muted small">{q ? 'No open tasks match that.' : everyone ? 'There are no other open tasks.' : 'No other open tasks are assigned to you. Switch on “Show everyone’s tasks” to pick from the whole team’s.'}</p>
          : (
            <ul className="tm-picklist">
              {rows.slice(0, 60).map((t) => (
                <li key={t.id}>
                  <button type="button" className="tm-pick" onClick={() => setPicked(t)} data-testid="top-pick">
                    <span className="tm-pick-title">{t.title}</span>
                    <span className="tm-myrow-meta"><span className="tm-myrow-project" style={colorStyle(t.projectColor)}><span className="tm-dot" aria-hidden /> {t.projectName}</span>{everyone && t.assignee && <span>{t.assignee.name}</span>}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        <div className="row" style={{ justifyContent: 'flex-end' }}><ModalCancel>Close</ModalCancel></div>
      </div>
    </Modal>
  );
}

/** In the task dialog: where this task sits in my top 3, and whose else it is in. */
export function TopThreeControl({ task }: { task: Task }) {
  const { user } = useUser();
  const top = useMyTop();
  const [asking, setAsking] = useState<number | null>(null);
  const mine = top.list.indexOf(task.id) + 1;
  const others = useMemo(() => task.topFor.filter((t) => t.member.id !== user.id), [task.topFor, user.id]);
  const value = String(asking ?? mine) as '0' | '1' | '2' | '3';
  const apply = (rank: number) => {
    setAsking(null);
    void top.set(assignPriority(top.list, task.id, rank || null).list, rank ? `Number ${Math.min(rank, top.list.filter((id) => id !== task.id).length + 1)} in your top 3.` : 'Taken off your top 3.');
  };
  const choose = (v: string) => {
    const rank = Number(v);
    if (rank === mine) { setAsking(null); return; }
    if (rank && wouldBump(top.list, task.id, rank) !== undefined) setAsking(rank); else apply(rank);
  };
  const bumped = asking ? top.title(wouldBump(top.list, task.id, asking)) : undefined;
  return (
    <div className="tm-prop tm-prop-wide" data-testid="task-top3">
      <span id="tm-top3-title">My top 3</span>
      <Segmented ariaLabel="Place in my top 3" value={value} onChange={choose}
        options={[{ value: '0', label: <span data-testid="task-top3-off">Not in</span> }, ...[1, 2, 3].map((r) => ({ value: String(r) as '1' | '2' | '3', label: <span data-testid={`task-top3-${r}`}>#{r}</span> }))]} />
      {asking != null && (
        <div className="tm-bumpask" role="status" data-testid="task-top3-bump">
          <span>“{bumped ?? 'Another task'}” would drop off your top 3.</span>
          <div className="row">
            <Button variant="primary" size="sm" loading={top.busy} onClick={() => apply(asking)} data-testid="task-top3-confirm">Confirm</Button>
            <Button variant="secondary" size="sm" onClick={() => setAsking(null)}>Cancel</Button>
          </div>
        </div>
      )}
      {others.length > 0 && <div className="row-wrap"><TopBadges topFor={others} /></div>}
    </div>
  );
}
