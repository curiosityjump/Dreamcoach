/**
 * The session plan editor: an ordered list of parts that a coach can add to, reorder with buttons, edit and remove.
 * The same component edits a plan in the library, a group's usual plan and the parts of a live session.
 */
import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { Button, ConfirmDialog, Field, Modal, ModalCancel, TextArea, TextInput } from '@/components/ui';
import { IconCheck, IconChevronDown, IconEdit, IconLock, IconPlus, IconTrash } from '@/components/icons';
import { useAuth } from '@/auth/AuthContext';
import { firstName } from '@/lib/format';
import { announce } from '@/lib/page';
import { MAX_PARTS, MAX_PROMPTS, POLL_KIND_LABEL, TYPE_ADD, TYPE_LABEL, TypeIcon, fieldId, findProblem, newBlock, type BlockProblem, type EditBlock } from './blockMeta';
import { PollFields } from './PollFields';
import type { BlockType, PlanBlockInput } from '@shared/types';

const TYPES: BlockType[] = ['checkin', 'content', 'poll', 'wrapup'];
const nameOf = (b: EditBlock, i: number) => b.title.trim() || `part ${i + 1}`;

/** What is sent to the server: the editor's parts without anything a session added to them. */
export const toInput = (blocks: EditBlock[]): PlanBlockInput[] => blocks.map((b) => ({
  id: b.id, type: b.type, title: b.title, body: b.body, startsLocked: b.startsLocked, prompts: b.prompts, link: b.link?.url.trim() ? b.link : null,
  poll: b.poll ? { kind: b.poll.kind, options: b.poll.options, lowLabel: b.poll.lowLabel, highLabel: b.poll.highLabel, showResults: b.poll.showResults, anonymous: b.poll.anonymous } : null,
}));

export function PlanEditor({ blocks, onChange, problem, fac }: {
  blocks: EditBlock[]; onChange: Dispatch<SetStateAction<EditBlock[]>>;
  /** The first thing wrong when the person last pressed Save: its part opens and its field takes focus. */
  problem: BlockProblem | null;
  /** The facilitator's first name, for the sentence dreamers read above a poll. Defaults to the person editing. */
  fac?: string;
}) {
  const { auth } = useAuth();
  const who = fac ?? firstName(auth?.user.name ?? 'Your facilitator');
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [removed, setRemoved] = useState<{ block: EditBlock; index: number } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const wantFocus = useRef<string | null>(null);
  // Focus follows what the person just did: the new part's title, the button they moved a part with, Undo after a removal.
  useEffect(() => {
    if (!wantFocus.current) return;
    const el = root.current?.querySelector<HTMLElement>(wantFocus.current);
    if (!el) return;
    wantFocus.current = null;
    el.scrollIntoView({ block: 'nearest' });
    el.focus({ preventScroll: true });
  });
  useEffect(() => {
    if (!problem?.id) return;
    setOpenId(problem.id);
    wantFocus.current = problem.field === 'options' ? `#${fieldId(problem.id, 'poll')}-options input` : `#${fieldId(problem.id, problem.field === 'link' ? 'link' : 'title')}`;
  }, [problem]);

  const set = (id: string, patch: Partial<EditBlock>) => onChange((list) => list.map((b) => (b.id === id ? { ...b, ...patch } : b)));
  const move = (i: number, by: number) => {
    const b = blocks[i]!;
    const to = i + by;
    onChange((list) => { const n = [...list]; const [x] = n.splice(i, 1); n.splice(to, 0, x!); return n; });
    setRemoved(null);
    announce(`${nameOf(b, i)} is now part ${to + 1} of ${blocks.length}.`);
    // The button just used is disabled at either end: focus then goes to its neighbour.
    wantFocus.current = `[data-row="${b.id}"] ${by < 0 ? (to === 0 ? '.plan-down' : '.plan-up') : (to === blocks.length - 1 ? '.plan-up' : '.plan-down')}`;
  };
  const add = (type: BlockType) => {
    const b = newBlock(type) as EditBlock;
    onChange((list) => {
      const last = list[list.length - 1];
      return last?.type === 'wrapup' && type !== 'wrapup' ? [...list.slice(0, -1), b, last] : [...list, b];
    });
    setAdding(false); setRemoved(null); setOpenId(b.id);
    wantFocus.current = `#${fieldId(b.id, 'title')}`;
    announce(`${TYPE_ADD[type].name} added. Give it a title.`);
  };
  const remove = (i: number) => {
    const b = blocks[i]!;
    onChange((list) => list.filter((x) => x.id !== b.id));
    setRemoved({ block: b, index: i });
    setOpenId(null);
    announce(`${nameOf(b, i)} removed.`);
    wantFocus.current = '[data-testid="plan-undo"]';
  };
  const undo = () => {
    if (!removed) return;
    const { block, index } = removed;
    onChange((list) => (list.some((x) => x.id === block.id) ? list : [...list.slice(0, index), block, ...list.slice(index)]));
    setRemoved(null);
    announce(`${nameOf(block, index)} is back.`);
    wantFocus.current = `[data-row="${block.id}"] .plan-edit`;
  };
  const has = (t: BlockType) => blocks.some((b) => b.type === t);
  const full = blocks.length >= MAX_PARTS;
  // The removed part cannot come back once the plan has another of its kind (one check-in, one wrap-up).
  const canUndo = removed && !((removed.block.type === 'checkin' || removed.block.type === 'wrapup') && has(removed.block.type)) && !full;
  const undoRow = removed && (
    <li className="plan-removed" key="removed" role="status">
      <span className="grow">“{nameOf(removed.block, removed.index)}” removed.</span>
      {canUndo && <Button size="sm" variant="secondary" onClick={undo} data-testid="plan-undo">Undo<span className="sr-only">: put {nameOf(removed.block, removed.index)} back</span></Button>}
    </li>
  );

  return (
    <div className="plan-editor" ref={root} data-testid="plan-editor">
      {problem && !problem.id && <p className="error" role="alert">{problem.message}</p>}
      <ol className="plan-list">
        {blocks.map((b, i) => {
          const open = openId === b.id;
          const name = nameOf(b, i);
          const bad = problem?.id === b.id ? problem : null;
          const tid = fieldId(b.id, 'title');
          const frozen = !!b.poll?.state && b.poll.state !== 'ready';
          return [
            removed?.index === i && undoRow,
            <li key={b.id} className={`plan-row${open ? ' is-open' : ''}`} data-row={b.id} data-testid="plan-row">
              <div className="plan-row-head">
                <div className="plan-row-text" onClick={() => setOpenId(open ? null : b.id)}>
                  <span className="plan-num" aria-hidden>{i + 1}</span>
                  <span className="plan-row-words">
                    <span className="plan-kind"><TypeIcon type={b.type} /> <span className="sr-only">Part {i + 1}, </span>{TYPE_LABEL[b.type]}{b.type === 'poll' && b.poll ? ` · ${POLL_KIND_LABEL[b.poll.kind].toLowerCase()}` : ''}</span>
                    <span className="plan-title">{b.title.trim() || <span className="muted">No title yet</span>}{b.startsLocked && <span className="plan-lock" title="Locked until you get to it"><IconLock /><span className="sr-only"> Locked until you get to it</span></span>}</span>
                  </span>
                </div>
                <div className="plan-row-btns">
                  <Button variant="ghost" icon className="plan-up" aria-label={`Move ${name} up`} disabled={i === 0} onClick={() => move(i, -1)}><IconChevronDown /></Button>
                  <Button variant="ghost" icon className="plan-down" aria-label={`Move ${name} down`} disabled={i === blocks.length - 1} onClick={() => move(i, 1)}><IconChevronDown /></Button>
                  <Button variant={open ? 'secondary' : 'ghost'} icon className="plan-edit" aria-label={open ? `Close ${name}` : `Edit ${name}`} aria-expanded={open} onClick={() => setOpenId(open ? null : b.id)} data-testid="plan-row-edit">{open ? <IconCheck /> : <IconEdit />}</Button>
                </div>
              </div>
              {open && (
                <div className="plan-row-form stack" data-testid="plan-row-form">
                  <Field label={b.type === 'poll' ? 'Question' : 'Title'} htmlFor={tid} error={bad?.field === 'title' ? bad.message : undefined}>
                    <TextInput id={tid} value={b.title} maxLength={120} placeholder={b.type === 'poll' ? 'e.g. What would help you most this week?' : b.type === 'content' ? 'e.g. Sharing wins' : undefined} aria-invalid={bad?.field === 'title' ? true : undefined} onChange={(e) => set(b.id, { title: e.target.value })} data-testid="plan-part-title" />
                  </Field>
                  <Field label="Words shown to the group (optional)" htmlFor={fieldId(b.id, 'body')}>
                    <TextArea id={fieldId(b.id, 'body')} value={b.body} rows={2} maxLength={2000} onChange={(e) => set(b.id, { body: e.target.value })} data-testid="plan-part-body" />
                  </Field>
                  {b.type === 'checkin' && <p className="muted small plan-note">Each person does their own self check-in in the app. What they rate stays in their own record, with their own privacy choices.</p>}
                  {b.type === 'wrapup' && <p className="muted small plan-note">Each person rates how valuable the session was, from 0 to 10, with an optional comment.</p>}
                  {b.type === 'content' && (
                    <>
                      <div className="field" role="group" aria-labelledby={fieldId(b.id, 'prompts-l')}>
                        <span className="field-label" id={fieldId(b.id, 'prompts-l')}>Prompts (optional)</span>
                        {b.prompts.length > 0 && (
                          <ul className="plan-options">
                            {b.prompts.map((p, j) => (
                              <li key={j} className="plan-option">
                                <TextInput value={p} maxLength={200} aria-label={`Prompt ${j + 1}`} placeholder="e.g. What moved?" onChange={(e) => set(b.id, { prompts: b.prompts.map((x, k) => (k === j ? e.target.value : x)) })} data-testid="plan-part-prompt" />
                                <Button variant="ghost" icon aria-label={`Remove prompt ${j + 1}`} onClick={() => set(b.id, { prompts: b.prompts.filter((_, k) => k !== j) })}><IconTrash /></Button>
                              </li>
                            ))}
                          </ul>
                        )}
                        <div><Button size="sm" variant="secondary" disabled={b.prompts.length >= MAX_PROMPTS} onClick={() => { set(b.id, { prompts: [...b.prompts, ''] }); wantFocus.current = `[data-row="${b.id}"] .plan-options li:last-child input`; }} data-testid="plan-add-prompt"><IconPlus /> Add a prompt</Button></div>
                      </div>
                      <div className="field-row plan-link">
                        <Field label="Link (optional)" htmlFor={fieldId(b.id, 'link')} error={bad?.field === 'link' ? bad.message : undefined} hint="A web address to open during the session.">
                          <TextInput id={fieldId(b.id, 'link')} type="url" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={b.link?.url ?? ''} maxLength={500} placeholder="https://" aria-invalid={bad?.field === 'link' ? true : undefined}
                            onChange={(e) => set(b.id, { link: e.target.value || b.link?.label ? { url: e.target.value, label: b.link?.label ?? '' } : null })} data-testid="plan-part-link" />
                        </Field>
                        <Field label="Words on the button" htmlFor={fieldId(b.id, 'linklabel')}>
                          <TextInput id={fieldId(b.id, 'linklabel')} value={b.link?.label ?? ''} maxLength={80} placeholder="e.g. Read the chapter" onChange={(e) => set(b.id, { link: { url: b.link?.url ?? '', label: e.target.value } })} />
                        </Field>
                      </div>
                    </>
                  )}
                  {b.type === 'poll' && b.poll && (
                    <PollFields poll={b.poll} onChange={(poll) => set(b.id, { poll })} idp={fieldId(b.id, 'poll')} fac={who} frozen={frozen} optionsError={bad?.field === 'options' ? bad.message : undefined} />
                  )}
                  <div className="plan-lock-field">
                    <label className="row gs-check"><input type="checkbox" checked={b.startsLocked} aria-describedby={fieldId(b.id, 'lock-hint')} onChange={(e) => set(b.id, { startsLocked: e.target.checked })} data-testid="plan-part-lock" /> Locked until I get to it</label>
                    <div className="muted small" id={fieldId(b.id, 'lock-hint')}>Dreamers see the title but can’t open it until you move the group there or unlock it.</div>
                  </div>
                  <div className="plan-row-foot">
                    <Button size="sm" variant="ghost" className="danger-gap" disabled={blocks.length <= 1} onClick={() => remove(i)} data-testid="plan-part-remove"><IconTrash /> Remove this part</Button>
                    {blocks.length <= 1 && <span className="muted small">A plan needs at least one part.</span>}
                    <Button size="sm" variant="secondary" onClick={() => { setOpenId(null); wantFocus.current = `[data-row="${b.id}"] .plan-edit`; }} data-testid="plan-part-done">Done</Button>
                  </div>
                </div>
              )}
            </li>,
          ];
        })}
        {removed && removed.index >= blocks.length && undoRow}
      </ol>
      <div className="plan-add">
        <Button variant="secondary" aria-expanded={adding} aria-controls="plan-add-menu" disabled={full} onClick={() => setAdding((a) => !a)} data-testid="plan-add"><IconPlus /> Add a part</Button>
        {full && <span className="muted small"> A plan can have up to {MAX_PARTS} parts.</span>}
        {adding && (
          <ul className="plan-add-menu" id="plan-add-menu" aria-label="Kinds of part">
            {TYPES.map((t) => {
              const taken = (t === 'checkin' || t === 'wrapup') && has(t);
              return (
                <li key={t}>
                  <button type="button" className="plan-add-item" aria-disabled={taken || undefined} onClick={() => { if (!taken) add(t); }} data-testid={`plan-add-${t}`}>
                    <span className="plan-add-icon"><TypeIcon type={t} /></span>
                    <span><b>{TYPE_ADD[t].name}</b><span className="muted">: {taken ? 'already in this plan' : TYPE_ADD[t].line}</span></span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

/** The editor in a dialog: for a group's usual plan and for the parts of a live session. */
/** What the editor needs to know when the plan being edited is a session that is running. */
export interface LiveEdit {
  /** The session's parts revision. The editor keeps the one it opened with and hands it back on save. */
  flowRev: string;
  /** The part the group is on. */
  currentId: string | null;
  /** How many answers each poll part holds right now. */
  answers: Record<string, number>;
}
export interface SaveExtra { flowRev?: string; deleteAnswers?: boolean }

export function PlanEditorDialog({ open, onClose, blocks, onSave, saving, title = 'Edit the session plan', note, saveLabel = 'Save plan', fac, live, error }: {
  open: boolean; onClose: () => void; blocks: EditBlock[]; onSave: (blocks: PlanBlockInput[], extra: SaveExtra) => void; saving?: boolean; title?: string; note?: string; saveLabel?: string; fac?: string;
  live?: LiveEdit; /** Why the last save did not go through. */ error?: string;
}) {
  const [dirty, setDirty] = useState(false);
  return (
    <Modal open={open} onClose={onClose} title={title} size="lg" dirty={dirty && !saving} discardTitle="Discard your changes to the plan?">
      {open && <DialogBody blocks={blocks} onSave={onSave} saving={saving} note={note} saveLabel={saveLabel} onDirty={setDirty} fac={fac} live={live} error={error} />}
    </Modal>
  );
}

function DialogBody({ blocks, onSave, saving, note, saveLabel, onDirty, fac, live, error }: { blocks: EditBlock[]; onSave: (blocks: PlanBlockInput[], extra: SaveExtra) => void; saving?: boolean; note?: string; saveLabel: string; onDirty: (dirty: boolean) => void; fac?: string; live?: LiveEdit; error?: string }) {
  // The dialog works on its own copy from the moment it opens: a live session changing underneath does not disturb it.
  const [initial] = useState(() => JSON.stringify(toInput(blocks)));
  const [list, setList] = useState<EditBlock[]>(blocks);
  const [problem, setProblem] = useState<BlockProblem | null>(null);
  const changed = JSON.stringify(toInput(list)) !== initial;
  useEffect(() => { onDirty(changed); }, [changed, onDirty]);
  useEffect(() => () => onDirty(false), [onDirty]);
  // In a running session: the revision this copy was made from, and what removing a part would take with it.
  const [rev] = useState(live?.flowRev);
  const [confirming, setConfirming] = useState(false);
  const gone = blocks.filter((b) => !list.some((x) => x.id === b.id));
  const answered = live ? gone.map((b) => ({ title: b.title, n: live.answers[b.id] ?? 0 })).filter((x) => x.n > 0) : [];
  const goneCurrent = live ? gone.find((b) => b.id === live.currentId) : undefined;
  const extra = (deleteAnswers: boolean): SaveExtra => (live ? { flowRev: rev, ...(deleteAnswers ? { deleteAnswers } : {}) } : {});
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const p = findProblem(list);
    // A new object each time, so pressing Save again goes back to the same field.
    setProblem(p ? { ...p } : null);
    if (p) return;
    if (answered.length) setConfirming(true);
    else onSave(toInput(list), extra(false));
  };
  const answersLine = (x: { title: string; n: number }) => `“${x.title}” has ${x.n} ${x.n === 1 ? 'answer' : 'answers'}.`;
  return (
    <form onSubmit={submit} noValidate>
      {note && <p className="muted small" style={{ marginTop: 0 }}>{note}</p>}
      <PlanEditor blocks={list} onChange={(v) => { setProblem(null); setList(v); }} problem={problem} fac={fac} />
      {(answered.length > 0 || goneCurrent) && (
        <div className="callout callout-gold plan-live-warn" role="status" data-testid="plan-live-warn">
          {answered.map((x) => <p key={x.title}>{answersLine(x)} Saving deletes {x.n === 1 ? 'it' : 'them'} for good. Use Undo to keep the poll.</p>)}
          {goneCurrent && <p>The group is on “{goneCurrent.title}” right now. When you save, everyone moves back to the part before it.</p>}
        </div>
      )}
      {error && <p className="error plan-error" role="alert" data-testid="plan-save-error">{error}</p>}
      <ConfirmDialog open={confirming} onClose={() => setConfirming(false)} title={answered.length === 1 && answered[0]!.n === 1 ? 'Delete this answer?' : 'Delete these answers?'} confirmLabel="Remove and delete answers" danger loading={saving}
        body={`${answered.map(answersLine).join(' ')} Removing ${answered.length === 1 ? 'this poll' : 'these polls'} deletes what people answered. This can’t be undone.`}
        onConfirm={() => { setConfirming(false); onSave(toInput(list), extra(true)); }} />
      <div className="modal-actions">
        {problem && <p className="error plan-error" role="alert">{problem.message}</p>}
        <ModalCancel type="button" variant="ghost" />
        <Button type="submit" variant="primary" loading={saving} data-testid="flow-save">{saveLabel}</Button>
      </div>
    </form>
  );
}
