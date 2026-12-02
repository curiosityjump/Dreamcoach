import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Avatar, Button, Check, Chip, ConfirmDialog, Modal, TextArea, TextInput } from '@/components/ui';
import { IconCheck, IconInfo, IconPlus, IconTrash, IconX } from '@/components/icons';
import { useToast } from '@/components/toast';
import { errorMessage } from '@/api/client';
import { useAddComment, useDeleteComment, useDeleteTask, useTaskComments, type TaskBody } from '@/api/teamHooks';
import { useUser } from '@/auth/AuthContext';
import { fmtDate, relativeTime } from '@/lib/format';
import type { TaskField, TaskFields } from '@shared/taskMerge';
import { IMPORTANCE_WORDS, fmtDay } from '@shared/teamDates';
import type { ProjectDetail, Task, TaskPriority, TeamMember } from '@shared/types';
import { DueChip, RetargetPrompt, TimeSensitive } from './dueUi';
import { changedBy, type Clash, type SaveState, type SaveTask, type TaskOp } from './taskSave';
import { InlineText, PRIORITIES, colorStyle, todayKey } from './teamShared';
import { TopThreeControl } from './topThree';

const MAX_LABELS = 10;

export function TaskDialog({ project, task, members, saveState, save, op, clash, onClashDone, onMove, canMoveUp, canMoveDown, onClose }: {
  project: ProjectDetail; task: Task; members: TeamMember[]; saveState: SaveState; save: SaveTask; op: TaskOp;
  /** Someone changed the same field of this task while I was editing it (not the description: that shows by its box). */
  clash: Clash | null; onClashDone: () => void;
  onMove: (dir: -1 | 1) => void; canMoveUp: boolean; canMoveDown: boolean; onClose: () => void;
}) {
  const { user } = useUser();
  const { toast } = useToast();
  const remove = useDeleteTask();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const column = project.columns.find((c) => c.id === task.columnId);
  const done = !!column?.isDone;
  const commit = (body: TaskBody, optimistic?: Partial<Task>, base?: Partial<TaskFields>) => save(task, body, optimistic, base);
  const by = changedBy(task);

  /* Title: the edit remembers the title it began from, so a change someone else made meanwhile is never overwritten. */
  const titleBase = useRef(task.title);

  /* Description: typed text is a draft until it is saved; a refetch never replaces it, and a failed save keeps it.
     `descBase` is the description the draft builds on: when the task's description is no longer that, someone else
     has edited it, and the draft waits for a choice instead of saving over theirs. */
  const [desc, setDesc] = useState<string | null>(null);
  const descBase = useRef(task.description);
  // On a phone the banner sits below the side panel: bring it into view when it appears.
  const clashRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (clash) clashRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, [clash]);
  const descRef = useRef<{ draft: string | null; saving: string | null; clash: boolean }>({ draft: null, saving: null, clash: false });
  const descClash = desc != null && task.description !== descBase.current && desc.trim() !== task.description;
  descRef.current.draft = desc;
  descRef.current.clash = descClash;
  const [showTheirs, setShowTheirs] = useState(false);
  const saveDesc = async (text: string, overTheirs = false) => {
    if (descRef.current.saving === text) return;
    if (text.trim() === task.description) { setDesc((cur) => (cur === text ? null : cur)); return; }
    if (descRef.current.clash && !overTheirs) return; // waits for the choice in the banner
    const base = overTheirs ? task.description : descBase.current;
    descRef.current.saving = text;
    descBase.current = text.trim();
    const outcome = await commit({ description: text }, { description: text.trim() }, { description: base });
    descRef.current.saving = null;
    if (outcome === 'saved') { setShowTheirs(false); setDesc((cur) => (cur === text ? null : cur)); }
    else descBase.current = base;
  };
  // Closing with Escape never blurs the field, so whatever is still unsaved goes out as the dialog closes.
  const saveDescRef = useRef(saveDesc);
  saveDescRef.current = saveDesc;
  useEffect(() => () => { const d = descRef.current.draft; if (d != null) void saveDescRef.current(d); }, []);
  const copyTheirs = () => { void navigator.clipboard?.writeText(task.description).then(() => toast('Copied.'), () => toast('Couldn’t copy. Select the text instead.', 'info')); };

  /* Labels: one at a time, so two people adding labels both keep theirs. */
  const [label, setLabel] = useState('');
  const addLabel = (raw: string) => {
    const l = raw.trim().slice(0, 30);
    if (!l) return;
    setLabel('');
    if (task.labels.some((x) => x.toLowerCase() === l.toLowerCase())) return;
    if (task.labels.length >= MAX_LABELS) { toast(`A task can carry up to ${MAX_LABELS} labels.`, 'info'); return; }
    void op(task, { kind: 'label', op: 'add', label: l }, { labels: [...task.labels, l] });
  };
  const removeLabel = (l: string) => void op(task, { kind: 'label', op: 'remove', label: l }, { labels: task.labels.filter((x) => x !== l) });
  const suggestions = project.labels.filter((l) => !task.labels.includes(l)).slice(0, 8);

  /* Checklist: every change is to one step, by its id. */
  const [item, setItem] = useState('');
  const addItem = async (e: FormEvent) => {
    e.preventDefault();
    const text = item.trim();
    if (!text) return;
    setItem('');
    const ok = await op(task, { kind: 'checklist', op: 'add', text });
    if (!ok) setItem((cur) => cur || text);
  };
  const stepWith = (id: string, change: { text?: string; done?: boolean }) => ({ checklist: task.checklist.map((c) => (c.id === id ? { ...c, ...change } : c)) });
  const ticked = task.checklist.filter((i) => i.done).length;
  // Everything else saves as it changes; only a half-typed comment, label or step, or a description waiting for a choice, could be lost by closing.
  const [commentDraft, setCommentDraft] = useState(false);
  const dirty = commentDraft || !!label.trim() || !!item.trim() || descClash;

  const del = () => remove.mutate(task.id, {
    onSuccess: () => { toast('Task deleted.'); setConfirmDelete(false); onClose(); },
    onError: (err) => toast(errorMessage(err), 'error'),
  });

  /* What a clash says, field by field: their value, and mine. */
  const today = todayKey();
  const person = (id: number | null | undefined) => (id == null ? 'no one' : members.find((m) => m.id === id)?.name ?? 'someone else');
  const said = (f: TaskField, v: Partial<TaskFields>): string => {
    switch (f) {
      case 'title': return `“${v.title}”`;
      case 'assigneeId': return person(v.assigneeId);
      case 'dueOn': return v.dueOn ? fmtDay(v.dueOn, today) : 'no date';
      case 'dueKind': return v.dueKind === 'deadline' ? 'a deadline' : 'a target';
      case 'priority': return IMPORTANCE_WORDS[v.priority ?? 'normal'];
      default: return '';
    }
  };
  const FIELD_WORDS: Record<TaskField, string> = { title: 'the title', description: 'the description', assigneeId: 'who this is assigned to', dueOn: 'the date', dueKind: 'the kind of date', priority: 'the importance' };
  const theirFields = clash ? { title: clash.theirs.title, assigneeId: clash.theirs.assignee?.id ?? null, dueOn: clash.theirs.dueOn, dueKind: clash.theirs.dueKind, priority: clash.theirs.priority } : {};
  const useMine = () => {
    if (!clash) return;
    const mine = clash.mine as TaskBody;
    const optimistic: Partial<Task> = { ...('title' in mine ? { title: mine.title } : {}), ...('dueOn' in mine ? { dueOn: mine.dueOn } : {}), ...('dueKind' in mine ? { dueKind: mine.dueKind } : {}), ...('priority' in mine ? { priority: mine.priority } : {}), ...('assigneeId' in mine ? { assignee: members.find((m) => m.id === mine.assigneeId) ?? null } : {}) };
    onClashDone();
    void commit(mine, optimistic);
  };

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
    <Modal open onClose={onClose} title={head} size="lg" dirty={dirty}
      discardTitle={descClash ? 'Close without saving your description?' : 'Close without adding what you typed?'}
      discardBody={descClash ? `${by} edited the description while you were writing, so yours has not been saved. Closing now drops what you wrote.` : 'A comment, label or checklist step you started has not been added yet. Everything else is saved.'}>
      <div className="tm-task" data-testid="task-dialog">
        <div className="tm-task-title">
          <InlineText value={task.title} label="Edit title" maxLength={300} className="tm-task-title-text" testId="task-title"
            onEdit={(v) => { titleBase.current = v; }}
            onSave={(title) => commit({ title }, { title }, { title: titleBase.current }).then((o) => o !== 'failed')} />
          {!done && <div className="tm-task-flags"><TimeSensitive task={task} done={done} /></div>}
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
          <div className="tm-prop tm-prop-mwide" data-testid="task-due">
            <span>Date</span>
            <div><DueChip task={task} done={done} emptyLabel="Add a date" /></div>
            <RetargetPrompt task={task} done={done} short />
          </div>
          <label className="tm-prop">
            <span>Importance</span>
            <select value={task.priority} data-testid="task-priority"
              onChange={(e) => { const priority = e.target.value as TaskPriority; void commit({ priority }, { priority }); }}>
              {PRIORITIES.map((p) => <option key={p} value={p}>{IMPORTANCE_WORDS[p]}</option>)}
            </select>
          </label>
          {!done && <TopThreeControl task={task} />}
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
          {clash && (
            <div className="tm-clash" role="status" data-testid="task-clash" ref={clashRef}>
              <IconInfo />
              <div className="tm-clash-text">
                {clash.fields.map((f) => <p key={f}>{clash.by} changed {FIELD_WORDS[f]} to {said(f, theirFields)} while you were editing.</p>)}
                <div className="row-wrap">
                  <Button variant="secondary" size="sm" onClick={onClashDone} data-testid="clash-keep">Keep {clash.by}’s</Button>
                  <Button variant="secondary" size="sm" onClick={useMine} data-testid="clash-mine">Use mine: {clash.fields.map((f) => said(f, clash.mine)).join(', ')}</Button>
                </div>
              </div>
            </div>
          )}
          <section className="tm-block">
            <label className="tm-block-title" htmlFor="tm-task-desc">Description</label>
            <TextArea id="tm-task-desc" value={desc ?? task.description} maxLength={8000} rows={3} placeholder="Add more detail, links or context…" data-testid="task-description"
              onChange={(e) => { if (desc == null) descBase.current = task.description; setDesc(e.target.value); }} onBlur={() => { if (desc != null) void saveDesc(desc); }} />
            {descClash ? (
              <div className="tm-clash" role="status" data-testid="desc-clash">
                <IconInfo />
                <div className="tm-clash-text">
                  <p>{by} also edited this description. Your text is still here.</p>
                  <div className="row-wrap">
                    <Button variant="secondary" size="sm" aria-expanded={showTheirs} onClick={() => setShowTheirs((v) => !v)} data-testid="desc-show-theirs">{showTheirs ? `Hide ${by}’s version` : `Show ${by}’s version`}</Button>
                    <Button variant="secondary" size="sm" onClick={() => void saveDesc(desc!, true)} data-testid="desc-save-mine">Save mine instead</Button>
                    <Button variant="secondary" size="sm" onClick={() => { setShowTheirs(false); setDesc(null); }} data-testid="desc-use-theirs">Use {by}’s</Button>
                  </div>
                  {showTheirs && (
                    <div className="tm-clash-theirs" data-testid="desc-theirs">
                      <p>{task.description || <span className="muted">(empty)</span>}</p>
                      <Button variant="ghost" size="sm" onClick={copyTheirs}>Copy</Button>
                    </div>
                  )}
                </div>
              </div>
            ) : desc != null && saveState === 'error' && <div className="tm-keep small"><IconInfo /> This has not been saved yet. Your text is still here — click outside the box to try again.</div>}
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
                  {task.checklist.map((c) => (
                    <li key={c.id} className={c.done ? 'is-done' : undefined} data-testid="checklist-item">
                      <Check checked={c.done} label={c.text} onChange={(v) => void op(task, { kind: 'checklist', op: 'toggle', itemId: c.id, done: v }, stepWith(c.id, { done: v }))} />
                      <span className="grow tm-step-text">
                        <InlineText value={c.text} label="Edit step" maxLength={200} testId="checklist-text"
                          onSave={(text) => op(task, { kind: 'checklist', op: 'rename', itemId: c.id, text }, stepWith(c.id, { text }))} />
                      </span>
                      <Button variant="ghost" size="sm" icon aria-label={`Remove “${c.text}”`} onClick={() => void op(task, { kind: 'checklist', op: 'remove', itemId: c.id }, { checklist: task.checklist.filter((x) => x.id !== c.id) })}><IconX /></Button>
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
            <span className="muted tiny">Added by {task.createdBy.name} on {fmtDate(task.createdAt)} · updated {relativeTime(task.updatedAt)}{task.updatedBy ? ` by ${task.updatedBy.name}` : ''}</span>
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
