import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Avatar, Button, Check, Chip, ConfirmDialog, Modal, TextArea, TextInput } from '@/components/ui';
import { IconCheck, IconInfo, IconPlus, IconTrash, IconX } from '@/components/icons';
import { useToast } from '@/components/toast';
import { errorMessage } from '@/api/client';
import { useAddComment, useDeleteComment, useDeleteTask, useTaskComments, type TaskBody } from '@/api/teamHooks';
import { useUser } from '@/auth/AuthContext';
import { fmtDate, relativeTime } from '@/lib/format';
import type { ChecklistItem, ProjectDetail, Task, TaskPriority, TeamMember } from '@shared/types';
import { InlineText, PRIORITIES, PRIORITY_LABEL, colorStyle, fmtDue, isPastDue } from './teamShared';

export type SaveState = 'idle' | 'saving' | 'saved' | 'error';
/** Saves a change to a task; `optimistic` is shown at once. Resolves false (after a toast) when the save failed. */
export type SaveTask = (task: Task, body: TaskBody, optimistic?: Partial<Task>) => Promise<boolean>;

const MAX_LABELS = 10;

export function TaskDialog({ project, task, members, saveState, save, onMove, canMoveUp, canMoveDown, onClose }: {
  project: ProjectDetail; task: Task; members: TeamMember[]; saveState: SaveState; save: SaveTask;
  onMove: (dir: -1 | 1) => void; canMoveUp: boolean; canMoveDown: boolean; onClose: () => void;
}) {
  const { user } = useUser();
  const { toast } = useToast();
  const remove = useDeleteTask();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const column = project.columns.find((c) => c.id === task.columnId);
  const done = !!column?.isDone;
  const commit = (body: TaskBody, optimistic?: Partial<Task>) => save(task, body, optimistic);

  /* Description: typed text is a draft until it is saved; a refetch never replaces it, and a failed save keeps it. */
  const [desc, setDesc] = useState<string | null>(null);
  const descRef = useRef<{ draft: string | null; saving: string | null }>({ draft: null, saving: null });
  descRef.current.draft = desc;
  const saveDesc = async (text: string) => {
    if (descRef.current.saving === text) return;
    if (text.trim() === task.description) { setDesc((cur) => (cur === text ? null : cur)); return; }
    descRef.current.saving = text;
    const ok = await commit({ description: text }, { description: text.trim() });
    descRef.current.saving = null;
    if (ok) setDesc((cur) => (cur === text ? null : cur));
  };
  // Closing with Escape never blurs the field, so whatever is still unsaved goes out as the dialog closes.
  const saveDescRef = useRef(saveDesc);
  saveDescRef.current = saveDesc;
  useEffect(() => () => { const d = descRef.current.draft; if (d != null) void saveDescRef.current(d); }, []);

  /* Due date: typing a year passes through several valid dates, so it settles for a moment before saving. */
  const [due, setDue] = useState<string | null>(null);
  const dueTimer = useRef<number | undefined>(undefined);
  const saveDue = async (value: string) => {
    window.clearTimeout(dueTimer.current);
    const next = value || null;
    if (next !== task.dueOn) await commit({ dueOn: next }, { dueOn: next });
    setDue((cur) => (cur === value ? null : cur));
  };
  useEffect(() => () => window.clearTimeout(dueTimer.current), []);

  /* Labels */
  const [label, setLabel] = useState('');
  const addLabel = (raw: string) => {
    const l = raw.trim().slice(0, 30);
    if (!l) return;
    setLabel('');
    if (task.labels.some((x) => x.toLowerCase() === l.toLowerCase())) return;
    if (task.labels.length >= MAX_LABELS) { toast(`A task can carry up to ${MAX_LABELS} labels.`, 'info'); return; }
    const labels = [...task.labels, l];
    void commit({ labels }, { labels });
  };
  const removeLabel = (l: string) => { const labels = task.labels.filter((x) => x !== l); void commit({ labels }, { labels }); };
  const suggestions = project.labels.filter((l) => !task.labels.includes(l)).slice(0, 8);

  /* Checklist */
  const [item, setItem] = useState('');
  const setChecklist = (checklist: ChecklistItem[]) => commit({ checklist }, { checklist });
  const addItem = async (e: FormEvent) => {
    e.preventDefault();
    const text = item.trim();
    if (!text) return;
    setItem('');
    const ok = await setChecklist([...task.checklist, { text, done: false }]);
    if (!ok) setItem((cur) => cur || text);
  };
  const ticked = task.checklist.filter((i) => i.done).length;
  // Everything else saves as it changes; only a half-typed comment, label or step could be lost by closing.
  const [commentDraft, setCommentDraft] = useState(false);
  const dirty = commentDraft || !!label.trim() || !!item.trim();

  const del = () => remove.mutate(task.id, {
    onSuccess: () => { toast('Task deleted.'); setConfirmDelete(false); onClose(); },
    onError: (err) => toast(errorMessage(err), 'error'),
  });

  const head = (
    <span className="tm-dialog-head" style={colorStyle(project.color)}>
      <span className="tm-dot" aria-hidden /> <span className="truncate">{project.name}</span>
      <span className={`tm-save tm-save-${saveState}`} role="status" data-testid="task-save-state">
        {saveState === 'idle' && <span className="tm-save-hint">Saves as you go</span>}
        {saveState === 'saving' && 'Saving…'}
        {saveState === 'saved' && <><IconCheck /> Saved</>}
        {saveState === 'error' && 'Not saved'}
      </span>
    </span>
  );

  return (
    <Modal open onClose={onClose} title={head} size="lg" dirty={dirty} discardTitle="Close without adding what you typed?" discardBody="A comment, label or checklist step you started has not been added yet. Everything else is saved.">
      <div className="tm-task" data-testid="task-dialog">
        <div className="tm-task-title">
          <InlineText value={task.title} label="Edit title" maxLength={300} className="tm-task-title-text" testId="task-title"
            onSave={(title) => commit({ title }, { title })} />
        </div>

        <div className="tm-task-side">
          <label className="tm-prop">
            <span>Status</span>
            <select value={task.columnId} data-testid="task-status"
              onChange={(e) => { const columnId = Number(e.target.value); void commit({ columnId, beforeTaskId: null }, { columnId, position: Number.MAX_SAFE_INTEGER }); }}>
              {project.columns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label className="tm-prop tm-prop-mwide">
            <span>Assignee</span>
            <select value={task.assignee?.id ?? ''} data-testid="task-assignee"
              onChange={(e) => { const assigneeId = e.target.value ? Number(e.target.value) : null; void commit({ assigneeId }, { assignee: members.find((m) => m.id === assigneeId) ?? null }); }}>
              <option value="">Unassigned</option>
              {task.assignee && !members.some((m) => m.id === task.assignee!.id) && <option value={task.assignee.id}>{task.assignee.name}</option>}
              {members.map((m) => <option key={m.id} value={m.id}>{m.id === user.id ? `${m.name} (me)` : m.name}</option>)}
            </select>
          </label>
          <div className="tm-prop tm-prop-mwide">
            <label htmlFor="tm-task-due">Due date</label>
            <div className="row">
              <input id="tm-task-due" type="date" value={due ?? task.dueOn ?? ''} data-testid="task-due"
                onChange={(e) => {
                  const v = e.target.value;
                  setDue(v);
                  window.clearTimeout(dueTimer.current);
                  if (v) dueTimer.current = window.setTimeout(() => void saveDue(v), 700);
                }}
                onBlur={() => { if (due != null) void saveDue(due); }} />
              {(due ?? task.dueOn) && <Button variant="ghost" size="sm" onClick={() => { setDue(''); void saveDue(''); }} data-testid="task-due-clear">Clear</Button>}
            </div>
            {task.dueOn && !done && isPastDue(task.dueOn) && <span className="tm-pastdue tiny">Was due {fmtDue(task.dueOn)}</span>}
          </div>
          <label className="tm-prop">
            <span>Priority</span>
            <select value={task.priority} data-testid="task-priority"
              onChange={(e) => { const priority = e.target.value as TaskPriority; void commit({ priority }, { priority }); }}>
              {PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
            </select>
          </label>
          <div className="tm-prop tm-prop-wide">
            <span id="tm-labels-title">Labels</span>
            {task.labels.length > 0 && (
              <div className="row-wrap" data-testid="task-labels">
                {task.labels.map((l) => (
                  <Chip key={l} className="tm-label">
                    {l}
                    <button type="button" className="tm-chip-x" aria-label={`Remove label ${l}`} onClick={() => removeLabel(l)}><IconX /></button>
                  </Chip>
                ))}
              </div>
            )}
            <form className="row" onSubmit={(e) => { e.preventDefault(); addLabel(label); }}>
              <TextInput value={label} maxLength={30} placeholder="Add a label" aria-labelledby="tm-labels-title" data-testid="task-label-input"
                onChange={(e) => { const v = e.target.value; if (v.endsWith(',')) addLabel(v.slice(0, -1)); else setLabel(v); }} />
              <Button type="submit" variant="secondary" icon aria-label="Add label" disabled={!label.trim()}><IconPlus /></Button>
            </form>
            {suggestions.length > 0 && (
              <div className="row-wrap">
                {suggestions.map((l) => <button key={l} type="button" className="chip chip-button tm-suggest" onClick={() => addLabel(l)}>+ {l}</button>)}
              </div>
            )}
          </div>
          <div className="tm-prop tm-prop-wide">
            <span>Order in {column?.name ?? 'column'}</span>
            <div className="row">
              <Button variant="secondary" size="sm" disabled={!canMoveUp} onClick={() => onMove(-1)} data-testid="task-move-up">Move up</Button>
              <Button variant="secondary" size="sm" disabled={!canMoveDown} onClick={() => onMove(1)} data-testid="task-move-down">Move down</Button>
            </div>
          </div>
        </div>

        <div className="tm-task-main">
          <section className="tm-block">
            <label className="tm-block-title" htmlFor="tm-task-desc">Description</label>
            <TextArea id="tm-task-desc" value={desc ?? task.description} maxLength={8000} rows={3} placeholder="Add more detail, links or context…" data-testid="task-description"
              onChange={(e) => setDesc(e.target.value)} onBlur={() => { if (desc != null) void saveDesc(desc); }} />
            {desc != null && saveState === 'error' && <div className="tm-keep small"><IconInfo /> This has not been saved yet. Your text is still here — click outside the box to try again.</div>}
          </section>

          <section className="tm-block">
            <div className="spread">
              <h3 className="tm-block-title">Checklist</h3>
              {task.checklist.length > 0 && <span className="muted small tnum" data-testid="task-checklist-progress">{ticked}/{task.checklist.length}</span>}
            </div>
            {task.checklist.length > 0 && (
              <>
                <div className="tm-progress" role="progressbar" aria-label="Checklist progress" aria-valuemin={0} aria-valuemax={task.checklist.length} aria-valuenow={ticked}><span style={{ width: `${(ticked / task.checklist.length) * 100}%` }} /></div>
                <ul className="tm-checklist">
                  {task.checklist.map((c, i) => (
                    <li key={`${i}-${c.text}`} className={c.done ? 'is-done' : undefined} data-testid="checklist-item">
                      <Check checked={c.done} label={c.text} onChange={(v) => void setChecklist(task.checklist.map((x, j) => (j === i ? { ...x, done: v } : x)))} />
                      <span className="grow">{c.text}</span>
                      <Button variant="ghost" size="sm" icon aria-label={`Remove “${c.text}”`} onClick={() => void setChecklist(task.checklist.filter((_, j) => j !== i))}><IconX /></Button>
                    </li>
                  ))}
                </ul>
              </>
            )}
            <form className="row" onSubmit={addItem}>
              <TextInput value={item} onChange={(e) => setItem(e.target.value)} maxLength={200} placeholder="Add a step" aria-label="Add a checklist step" data-testid="checklist-input" />
              <Button type="submit" variant="secondary" disabled={!item.trim()} data-testid="checklist-add">Add</Button>
            </form>
          </section>

          <Comments taskId={task.id} onDraft={setCommentDraft} />

          <div className="tm-task-foot">
            <span className="muted tiny">Added by {task.createdBy.name} on {fmtDate(task.createdAt)} · updated {relativeTime(task.updatedAt)}</span>
            <Button variant="ghost" size="sm" className="tm-danger-link" onClick={() => setConfirmDelete(true)} data-testid="task-delete"><IconTrash /> Delete task</Button>
          </div>
        </div>
      </div>
      <ConfirmDialog open={confirmDelete} onClose={() => setConfirmDelete(false)} danger title="Delete this task?" confirmLabel="Delete task" loading={remove.isPending}
        body={`“${task.title}” and its comments will be removed for everyone. This cannot be undone.`} onConfirm={del} />
    </Modal>
  );
}

function Comments({ taskId, onDraft }: { taskId: number; onDraft: (hasText: boolean) => void }) {
  const { user } = useUser();
  const { toast } = useToast();
  const comments = useTaskComments(taskId);
  const add = useAddComment(taskId);
  const remove = useDeleteComment(taskId);
  const [body, setBody] = useState('');
  const list = comments.data ?? [];
  const hasText = !!body.trim();
  useEffect(() => { onDraft(hasText); }, [hasText]); // eslint-disable-line react-hooks/exhaustive-deps
  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    const text = body.trim();
    if (!text || add.isPending) return;
    // The box is only cleared once the comment is safely stored.
    add.mutate({ body: text }, { onSuccess: () => setBody((cur) => (cur.trim() === text ? '' : cur)), onError: (err) => toast(errorMessage(err), 'error') });
  };
  return (
    <section className="tm-block" data-testid="task-comments">
      <h3 className="tm-block-title">Comments{list.length > 0 && <span className="muted tnum"> {list.length}</span>}</h3>
      {comments.isLoading ? <div className="muted small">Loading comments…</div>
        : comments.isError ? <div className="callout callout-muted" role="alert"><IconInfo /> {errorMessage(comments.error)}</div>
        : !list.length ? <div className="muted small">No comments yet. Leave a note for the team.</div>
        : (
          <ul className="tm-comments">
            {list.map((c) => (
              <li key={c.id} data-testid="comment">
                <Avatar initials={c.author.initials} size="sm" />
                <div className="grow">
                  <div className="tm-comment-meta">
                    <b>{c.author.name}</b> <span className="muted">{relativeTime(c.createdAt)}</span>
                    {(c.author.id === user.id || user.role === 'director') && (
                      <button type="button" className="tm-linkbtn" disabled={remove.isPending} aria-label={`Delete comment by ${c.author.name}, ${relativeTime(c.createdAt)}`} data-testid="comment-delete"
                        onClick={() => remove.mutate(c.id, { onSuccess: () => toast('Comment deleted.'), onError: (err) => toast(errorMessage(err), 'error') })}>Delete</button>
                    )}
                  </div>
                  <div className="tm-comment-body">{c.body}</div>
                </div>
              </li>
            ))}
          </ul>
        )}
      <form className="tm-comment-form" onSubmit={submit}>
        <TextArea value={body} onChange={(e) => setBody(e.target.value)} rows={2} maxLength={4000} placeholder="Write a comment…" aria-label="Write a comment" data-testid="comment-input"
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit(); }} />
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <Button type="submit" variant="primary" size="sm" loading={add.isPending} disabled={!body.trim()} data-testid="comment-add">Comment</Button>
        </div>
      </form>
    </section>
  );
}
