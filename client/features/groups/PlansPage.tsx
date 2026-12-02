/** /groups/plans and /groups/plans/:planId — a coach's or Director's own library of reusable session plans. */
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Button, Card, ConfirmDialog, DiscardGuard, EmptyState, Field, LoadingPage, Modal, ModalCancel, PageHeader, TextArea, TextInput } from '@/components/ui';
import { IconArrowLeft, IconBook, IconEdit, IconPlus, IconTrash } from '@/components/icons';
import { useToast } from '@/components/toast';
import { ApiRequestError, errorMessage } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import { fetchPlan, useCreatePlan, useDeletePlan, usePlan, usePlans, useUpdatePlan } from '@/api/groupHooks';
import { plural, relativeTime } from '@/lib/format';
import { PartList, findProblem, type BlockProblem, type EditBlock } from './blockMeta';
import { PlanEditor, toInput } from './PlanEditor';
import type { SessionPlanSummary } from '@shared/types';

const planPath = (id: number) => `/groups/plans/${id}`;

function NotForDreamers() {
  return <div className="page page-narrow"><Card><EmptyState icon={<IconBook />} title="Page not found" action={<Link to="/groups" className="btn btn-secondary">Groups</Link>}>Session plans are for coaches and Directors.</EmptyState></Card></div>;
}

export function PlansPage() {
  const { auth } = useAuth();
  const staff = !!auth && auth.user.role !== 'dreamer';
  const nav = useNavigate();
  const { toast } = useToast();
  const plans = usePlans(staff);
  const create = useCreatePlan();
  const remove = useDeletePlan();
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<SessionPlanSummary | null>(null);
  const [busyDelete, setBusyDelete] = useState(false);
  if (!staff) return <NotForDreamers />;
  if (plans.isLoading) return <LoadingPage />;
  const fail = (err: unknown) => toast(errorMessage(err), 'error');
  const takeStarter = (key: string) => create.mutate({ starter: key }, { onSuccess: (p) => { toast('Added to your plans. Change anything you like.'); nav(planPath(p.id)); }, onError: fail });
  const duplicate = (p: SessionPlanSummary) => create.mutate({ copyOf: p.id }, { onSuccess: (c) => toast(`“${c.name}” added to your plans.`), onError: fail });
  const confirmDelete = async () => {
    if (!deleting) return;
    setBusyDelete(true);
    try {
      // Keep a full copy first, so Undo can put the plan back.
      const full = await fetchPlan(deleting.id);
      await remove.mutateAsync(deleting.id);
      setDeleting(null);
      toast('Plan deleted.', 'success', { action: { label: 'Undo', onClick: () => create.mutate({ name: full.name, description: full.description, blocks: full.blocks }, { onSuccess: () => toast('Plan put back.'), onError: fail }) } });
    } catch (e) { fail(e); } finally { setBusyDelete(false); }
  };
  const mine = plans.data?.plans ?? [];
  const starters = plans.data?.starters ?? [];
  return (
    <div className="page" data-testid="plans-page">
      <Link to="/groups" className="gs-back"><IconArrowLeft /> Groups</Link>
      <PageHeader title="Session plans"
        lead="Build a session once and use it again. A plan is a list of parts: a check-in, things to talk about, polls and a wrap-up."
        actions={<Button variant="primary" onClick={() => setCreating(true)} data-testid="new-plan"><IconPlus /> New plan</Button>} />
      {plans.error && <p className="callout">{errorMessage(plans.error)}</p>}
      <section className="gs-section" aria-labelledby="plans-mine">
        <h2 className="gs-section-title" id="plans-mine">My plans</h2>
        {!mine.length ? <Card soft data-testid="plans-empty"><p className="muted" style={{ margin: 0 }}>No plans of your own yet. Start from a ready-made plan below, or make a new one.</p></Card> : (
          <ul className="gs-grid plan-cards">
            {mine.map((p) => (
              <li key={p.id} className="card card-pad plan-card" data-testid="plan-card">
                <h3><Link to={planPath(p.id)} className="plan-card-name">{p.name}</Link></h3>
                {p.description && <p className="muted plan-card-desc">{p.description}</p>}
                <div className="muted small">{plural(p.parts, 'part')}{p.polls ? ` · ${plural(p.polls, 'poll')}` : ''} · changed {relativeTime(p.updatedAt)}</div>
                <div className="plan-card-actions">
                  <Link to={planPath(p.id)} className="btn btn-secondary btn-sm" aria-label={`Edit ${p.name}`} data-testid="plan-edit"><IconEdit /> Edit</Link>
                  <Button size="sm" variant="ghost" aria-label={`Duplicate ${p.name}`} disabled={create.isPending} onClick={() => duplicate(p)} data-testid="plan-duplicate">Duplicate</Button>
                  <Button size="sm" variant="ghost" className="danger-gap" aria-label={`Delete ${p.name}`} onClick={() => setDeleting(p)} data-testid="plan-delete"><IconTrash /> Delete</Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="gs-section" aria-labelledby="plans-ready">
        <h2 className="gs-section-title" id="plans-ready">Ready-made plans</h2>
        <ul className="gs-grid plan-cards">
          {starters.map((p) => (
            <li key={p.key} className="card card-pad plan-card" data-testid="starter-card">
              <h3>{p.name}</h3>
              <p className="muted plan-card-desc">{p.description}</p>
              <PartList blocks={p.blocks} />
              <div className="plan-card-actions"><Button variant="secondary" loading={create.isPending && create.variables?.starter === p.key} disabled={create.isPending} aria-label={`Use this plan: ${p.name}`} onClick={() => takeStarter(p.key)} data-testid="starter-use">Use this plan</Button></div>
            </li>
          ))}
        </ul>
        <p className="muted small plan-howto">To run a plan, open a group and choose “Start a session”, or make it the group’s usual plan with “Use a different plan”.</p>
      </section>
      <Modal open={creating} onClose={() => setCreating(false)} title="New plan">{creating && <NewPlanForm starters={starters.map((s) => ({ key: s.key, name: s.name }))} />}</Modal>
      <ConfirmDialog open={!!deleting} onClose={() => setDeleting(null)} title={`Delete “${deleting?.name ?? ''}”?`} body="Groups and sessions that already use a copy of it are not affected." confirmLabel="Delete" danger loading={busyDelete} onConfirm={() => void confirmDelete()} />
    </div>
  );
}

function NewPlanForm({ starters }: { starters: { key: string; name: string }[] }) {
  const nav = useNavigate();
  const create = useCreatePlan();
  const [name, setName] = useState('');
  const [from, setFrom] = useState('');
  const [error, setError] = useState('');
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) { setError('Give the plan a name.'); document.getElementById('plan-new-name')?.focus(); return; }
    create.mutate({ name: name.trim(), ...(from ? { starter: from } : {}) }, { onSuccess: (p) => nav(planPath(p.id)), onError: (err) => setError(errorMessage(err)) });
  };
  return (
    <form onSubmit={submit} className="stack" noValidate data-testid="new-plan-form">
      <Field label="Name" htmlFor="plan-new-name" error={error || undefined}>
        <TextInput id="plan-new-name" value={name} maxLength={120} placeholder="e.g. First session of the year" aria-invalid={error ? true : undefined} onChange={(e) => { setName(e.target.value); setError(''); }} data-testid="new-plan-name" />
      </Field>
      <Field label="Start from" htmlFor="plan-new-from">
        <select id="plan-new-from" value={from} onChange={(e) => setFrom(e.target.value)} data-testid="new-plan-from">
          <option value="">Blank (a check-in and a wrap-up)</option>
          {starters.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}
        </select>
      </Field>
      <div className="modal-actions"><ModalCancel type="button" variant="ghost" /><Button type="submit" variant="primary" loading={create.isPending} data-testid="new-plan-save">Create plan</Button></div>
    </form>
  );
}

/** /groups/plans/:planId */
export function PlanPage() {
  const { auth } = useAuth();
  const staff = !!auth && auth.user.role !== 'dreamer';
  const { planId } = useParams();
  const id = Number(planId);
  const plan = usePlan(staff ? id : NaN);
  if (!staff) return <NotForDreamers />;
  if (plan.isLoading) return <LoadingPage />;
  if (!plan.data) {
    const missing = !(plan.error instanceof ApiRequestError) || plan.error.status === 404;
    return <div className="page page-narrow"><Card><EmptyState icon={<IconBook />} title={missing ? 'Plan not found' : 'This plan could not be opened'} action={<Link to="/groups/plans" className="btn btn-secondary">Session plans</Link>}>{missing ? 'It may have been deleted. Plans are only seen by the person who made them.' : errorMessage(plan.error)}</EmptyState></Card></div>;
  }
  // A different plan is a fresh editor.
  return <PlanForm key={plan.data.id} plan={plan.data} />;
}

function PlanForm({ plan }: { plan: { id: number; name: string; description: string; blocks: EditBlock[] } }) {
  const { toast } = useToast();
  const update = useUpdatePlan(plan.id);
  const snap = (name: string, description: string, blocks: EditBlock[]) => JSON.stringify([name.trim(), description.trim(), toInput(blocks)]);
  const [name, setName] = useState(plan.name);
  const [description, setDescription] = useState(plan.description);
  const [blocks, setBlocks] = useState<EditBlock[]>(plan.blocks);
  const [saved, setSaved] = useState(() => snap(plan.name, plan.description, plan.blocks));
  const [problem, setProblem] = useState<BlockProblem | null>(null);
  const [nameError, setNameError] = useState('');
  const dirty = snap(name, description, blocks) !== saved;
  // Nothing being edited: follow the server's copy (it may have been replaced from a session with "Save as a plan").
  useEffect(() => {
    if (dirty) return;
    const fresh = snap(plan.name, plan.description, plan.blocks);
    if (fresh !== saved) { setName(plan.name); setDescription(plan.description); setBlocks(plan.blocks); setSaved(fresh); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan]);
  const save = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!name.trim()) { setNameError('Give the plan a name.'); document.getElementById('plan-name')?.focus(); return; }
    const p = findProblem(blocks);
    setProblem(p ? { ...p } : null);
    if (p) return;
    update.mutate({ name: name.trim(), description: description.trim(), blocks: toInput(blocks) }, {
      onSuccess: (r) => { setName(r.name); setDescription(r.description); setBlocks(r.blocks); setSaved(snap(r.name, r.description, r.blocks)); toast('Plan saved.'); },
      onError: (err) => toast(errorMessage(err), 'error'),
    });
  };
  return (
    <form className="page page-narrow plan-page" onSubmit={save} noValidate data-testid="plan-page">
      <Link to="/groups/plans" className="gs-back"><IconArrowLeft /> Session plans</Link>
      <PageHeader eyebrow="Session plan" title={name.trim() || 'Untitled plan'} />
      <Card className="stack">
        <Field label="Name" htmlFor="plan-name" error={nameError || undefined}>
          <TextInput id="plan-name" value={name} maxLength={120} aria-invalid={nameError ? true : undefined} onChange={(e) => { setName(e.target.value); setNameError(''); }} data-testid="plan-name" />
        </Field>
        <Field label="What it’s for (optional)" htmlFor="plan-desc">
          <TextArea id="plan-desc" value={description} rows={2} maxLength={500} onChange={(e) => setDescription(e.target.value)} data-testid="plan-description" />
        </Field>
      </Card>
      <Card>
        <h2 className="gs-h2">Parts</h2>
        <p className="muted small plan-parts-lead">In the order the group will meet them. Use the arrows to change the order.</p>
        <PlanEditor blocks={blocks} onChange={(v) => { setProblem(null); setBlocks(v); }} problem={problem} />
      </Card>
      <p className="muted small plan-howto">To run this plan, open a group and choose “Start a session”. Each session gets its own copy, so changing this plan later never changes a session that was already held.</p>
      {dirty && (
        <div className="action-bar" data-testid="plan-save-bar">
          <span className="action-bar-text" role="status">{problem ? <span className="error">{problem.message}</span> : 'Changes not saved yet'}</span>
          <Button type="submit" variant="primary" loading={update.isPending} data-testid="plan-save">Save plan</Button>
        </div>
      )}
      <DiscardGuard when={dirty && !update.isPending} body="Your changes to this plan haven’t been saved." />
    </form>
  );
}
