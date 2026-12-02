import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { Button, Card, Chip, ConfirmDialog, EmptyState, Field, LoadingPage, Modal, ModalCancel, PageHeader, TextArea, TextInput } from '@/components/ui';
import { IconArrowLeft, IconInfo, IconPlus, IconSun, IconTrash } from '@/components/icons';
import { useToast } from '@/components/toast';
import { ApiRequestError, errorMessage, get } from '@/api/client';
import { useCreateIdea, useDeleteIdea, useIdeas, useMoveIdea, useProjects, useUpdateIdea } from '@/api/teamHooks';
import { useQuery } from '@tanstack/react-query';
import { fmtDate, firstName } from '@/lib/format';
import type { ProjectDetail, TeamIdea } from '@shared/types';
import { ProjectDialog } from './teamShared';

/** /projects/ideas — a calm parking place for not-now thoughts, with a clear way back onto a board. */
export function IdeasPage() {
  const ideas = useIdeas();
  const create = useCreateIdea();
  const { toast } = useToast();
  const [title, setTitle] = useState('');
  const [openId, setOpenId] = useState<number | null>(null);
  if (ideas.isLoading) return <LoadingPage />;
  if (ideas.isError) return <div className="page"><div className="callout callout-muted" role="alert"><IconInfo /> {errorMessage(ideas.error)}</div></div>;
  const list = ideas.data ?? [];
  const open = list.find((i) => i.id === openId);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const text = title.trim();
    if (!text || create.isPending) return;
    create.mutate({ title: text }, { onSuccess: () => { setTitle(''); toast('Idea saved.'); }, onError: (err) => toast(errorMessage(err), 'error') });
  };
  return (
    <div className="page page-narrow" data-testid="ideas-page">
      <Link to="/projects" className="row small" style={{ marginBottom: 12 }}><IconArrowLeft style={{ width: 14, height: 14 }} /> All projects</Link>
      <PageHeader eyebrow="Team" title="Ideas for later" lead="A place for not-now thoughts. They stay here, off the boards and out of everyone’s task lists, until someone moves one into a project." />
      <Card>
        <form className="tm-list-add tm-idea-add" onSubmit={submit}>
          <TextInput value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} placeholder="A quick idea" aria-label="A new idea" enterKeyHint="done" data-testid="idea-input" />
          <Button type="submit" variant="primary" loading={create.isPending} disabled={!title.trim()} data-testid="idea-add"><IconPlus /> Add</Button>
        </form>
        {!list.length ? <EmptyState icon={<IconSun />} title="No ideas yet">Jot one above, or let Think out loud catch them.</EmptyState> : (
          <ul className="tm-ideas" data-testid="idea-list">
            {list.map((i) => (
              <li key={i.id}>
                <button type="button" className="tm-idea" onClick={() => setOpenId(i.id)} data-testid="idea-row">
                  <span className="tm-idea-title">{i.title}</span>
                  {i.notes && <span className="tm-idea-notes">{i.notes}</span>}
                  <span className="tm-myrow-meta">
                    {i.project && <Chip>belongs with {i.project.name}</Chip>}
                    <span>Added by {firstName(i.createdBy.name)} · {fmtDate(i.createdAt)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {open && <IdeaDialog key={open.id} idea={open} onClose={() => setOpenId(null)} />}
    </div>
  );
}

function IdeaDialog({ idea, onClose }: { idea: TeamIdea; onClose: () => void }) {
  const { toast } = useToast();
  const nav = useNavigate();
  const projects = useProjects();
  const update = useUpdateIdea();
  const remove = useDeleteIdea();
  const move = useMoveIdea();
  const [title, setTitle] = useState(idea.title);
  const [notes, setNotes] = useState(idea.notes);
  const [projectId, setProjectId] = useState<number | null>(idea.project?.id ?? null);
  /** The idea as the server last gave it to this form: what a save builds on. */
  const [base, setBase] = useState(idea);
  /** Someone else saved this idea while I was editing: their version, kept beside my text. */
  const [theirs, setTheirs] = useState<TeamIdea | null>(null);
  const [step, setStep] = useState<'edit' | 'move' | 'project' | 'delete'>('edit');
  const active = (projects.data ?? []).filter((p) => !p.archivedAt);
  const dirty = title.trim() !== base.title || notes.trim() !== base.notes || projectId !== (base.project?.id ?? null);
  const fail = (err: unknown) => toast(errorMessage(err), 'error');

  const save = (rev: number, then?: () => void) => update.mutate({ id: idea.id, rev, title, notes, projectId }, {
    onSuccess: (saved) => { setBase(saved); setTheirs(null); if (then) then(); else { toast('Idea saved.'); onClose(); } },
    onError: (err) => {
      const now = err instanceof ApiRequestError && err.status === 409 ? (err.body as unknown as { idea?: TeamIdea }).idea : undefined;
      if (now) setTheirs(now); else fail(err);
    },
  });
  const useTheirs = () => { if (!theirs) return; setTitle(theirs.title); setNotes(theirs.notes); setProjectId(theirs.project?.id ?? null); setBase(theirs); setTheirs(null); };

  /* Move to a project */
  const [toProject, setToProject] = useState<number | null>(idea.project?.id ?? null);
  const target = toProject ?? active[0]?.id ?? null;
  const detail = useQuery<ProjectDetail>({ queryKey: ['team', 'project', target], queryFn: () => get(`/team/projects/${target}`), enabled: step === 'move' && target != null });
  const columns = [...(detail.data?.columns ?? [])].filter((c) => !c.isDone).sort((a, b) => a.position - b.position || a.id - b.id);
  const [toColumn, setToColumn] = useState<number | null>(null);
  const column = columns.find((c) => c.id === toColumn)?.id ?? columns[0]?.id;
  const doMove = () => {
    if (target == null) return;
    move.mutate({ id: idea.id, projectId: target, ...(column ? { columnId: column } : {}) }, {
      onSuccess: ({ task }) => {
        const name = active.find((p) => p.id === target)?.name ?? 'the project';
        toast(`Moved to ${name}`, 'success', { action: { label: 'Open the task', onClick: () => nav(`/projects/${task.projectId}?task=${task.id}`) } });
        onClose();
      },
      onError: fail,
    });
  };
  /** Unsaved edits are saved first, so what moves or starts a project is what is on screen. */
  const go = (next: 'move' | 'project') => { if (dirty) save(base.rev, () => setStep(next)); else setStep(next); };

  if (step === 'project') {
    return <ProjectDialog start={{ name: title.trim(), description: notes.trim().slice(0, 2000) }} onClose={() => setStep('edit')}
      onSaved={(p) => remove.mutate(idea.id, { onSettled: () => nav(`/projects/${p.id}`) })} />;
  }
  if (step === 'move') {
    return (
      <Modal open onClose={() => setStep('edit')} title="Move to a project">
        <div className="stack" data-testid="idea-move">
          <p className="muted small">“{title.trim()}” becomes a task with its notes as the description, and leaves this list.</p>
          {!active.length ? <p>There is no open project to move it to. Start a project from it instead.</p> : (
            <>
              <Field label="Project" htmlFor="tm-idea-to-project">
                <select id="tm-idea-to-project" value={target ?? ''} onChange={(e) => { setToProject(Number(e.target.value)); setToColumn(null); }} data-testid="idea-move-project">
                  {active.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </Field>
              <Field label="Column" htmlFor="tm-idea-to-column">
                <select id="tm-idea-to-column" value={column ?? ''} disabled={!columns.length} onChange={(e) => setToColumn(Number(e.target.value))} data-testid="idea-move-column">
                  {columns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </Field>
            </>
          )}
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <Button variant="secondary" onClick={() => setStep('edit')}>Back</Button>
            <Button variant="primary" loading={move.isPending} disabled={target == null || !columns.length} onClick={doMove} data-testid="idea-move-confirm">Move it</Button>
          </div>
        </div>
      </Modal>
    );
  }
  return (
    <Modal open onClose={onClose} title="Idea for later" dirty={dirty && !update.isPending}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); save(base.rev); }} data-testid="idea-dialog">
        <div className="callout callout-muted"><IconSun /> <span>This is an idea, not a task yet. It is not on any board or in anyone’s list.</span></div>
        {theirs && (
          <div className="tm-clash" role="status" data-testid="idea-clash">
            <span>Someone on the team changed this idea while you were editing. Your text is still here. This is their version:</span>
            <div className="tm-clash-theirs"><b>{theirs.title}</b>{theirs.notes && <p>{theirs.notes}</p>}</div>
            <div className="row-wrap">
              <Button variant="secondary" size="sm" onClick={() => save(theirs.rev)} loading={update.isPending} data-testid="idea-clash-mine">Save mine instead</Button>
              <Button variant="secondary" size="sm" onClick={useTheirs} data-testid="idea-clash-theirs">Use theirs</Button>
            </div>
          </div>
        )}
        <Field label="Title" htmlFor="tm-idea-title">
          <TextInput id="tm-idea-title" value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={300} data-testid="idea-title" />
        </Field>
        <Field label="Notes" htmlFor="tm-idea-notes">
          <TextArea id="tm-idea-notes" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={8000} rows={3} placeholder="Anything worth remembering about it." data-testid="idea-notes" />
        </Field>
        <Field label="Belongs with" htmlFor="tm-idea-project" hint="Optional. The project this idea goes with.">
          <select id="tm-idea-project" value={projectId ?? ''} onChange={(e) => setProjectId(e.target.value ? Number(e.target.value) : null)} data-testid="idea-project">
            <option value="">No project</option>
            {idea.project && !active.some((p) => p.id === idea.project!.id) && <option value={idea.project.id}>{idea.project.name}</option>}
            {active.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
        <div className="tm-idea-ways">
          <Button variant="secondary" disabled={!title.trim() || update.isPending} onClick={() => go('move')} data-testid="idea-move-open">Move to a project…</Button>
          <Button variant="secondary" disabled={!title.trim() || update.isPending} onClick={() => go('project')} data-testid="idea-start-project">Start a project from it</Button>
        </div>
        <div className="tm-task-foot">
          <Button variant="ghost" size="sm" className="tm-danger-link" onClick={() => setStep('delete')} data-testid="idea-delete"><IconTrash /> Delete idea</Button>
          <div className="row">
            <ModalCancel />
            <Button variant="primary" type="submit" loading={update.isPending} disabled={!title.trim() || !dirty} data-testid="idea-save">Save</Button>
          </div>
        </div>
      </form>
      <ConfirmDialog open={step === 'delete'} onClose={() => setStep('edit')} danger title="Delete this idea?" confirmLabel="Delete idea" loading={remove.isPending}
        body={`“${idea.title}” will be removed for everyone. This cannot be undone.`}
        onConfirm={() => remove.mutate(idea.id, { onSuccess: () => { toast('Idea deleted.'); onClose(); }, onError: fail })} />
    </Modal>
  );
}
