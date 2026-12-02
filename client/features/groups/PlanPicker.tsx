/** Choosing a session plan: for a group's usual plan, and when starting a session. */
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Button, Field, Modal, ModalCancel, TextInput } from '@/components/ui';
import { IconPlay } from '@/components/icons';
import { errorMessage } from '@/api/client';
import { fetchPlan, usePlans, useStartSession, type GroupDetailView } from '@/api/groupHooks';
import { plural } from '@/lib/format';
import type { PlanBlock } from '@shared/types';

/** Pick one of my plans or a ready-made plan. `onPick` gets a copy of its parts and its name. */
export function PlanPickerDialog({ open, onClose, onPick, title = 'Use a different plan' }: { open: boolean; onClose: () => void; onPick: (blocks: PlanBlock[], name: string) => void; title?: string }) {
  const plans = usePlans(open);
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState('');
  const pickMine = async (id: number) => {
    setBusy(id); setError('');
    try { const p = await fetchPlan(id); onPick(p.blocks, p.name); } catch (e) { setError(errorMessage(e)); } finally { setBusy(null); }
  };
  return (
    <Modal open={open} onClose={onClose} title={title}>
      <div className="stack" data-testid="plan-picker">
        {plans.isLoading && <p className="muted">Loading…</p>}
        {plans.error && <p className="callout">{errorMessage(plans.error)}</p>}
        {error && <p className="error" role="alert">{error}</p>}
        {plans.data && (
          <>
            <section aria-labelledby="pp-mine">
              <h3 className="plan-pick-h" id="pp-mine">My plans</h3>
              {plans.data.plans.length === 0 ? <p className="muted small" style={{ margin: 0 }}>You have no plans of your own yet.</p> : (
                <ul className="plan-pick-list">
                  {plans.data.plans.map((p) => (
                    <li key={p.id}><button type="button" className="plan-pick" disabled={busy != null} onClick={() => void pickMine(p.id)} data-testid="pick-plan"><b>{p.name}</b><span className="muted small">{plural(p.parts, 'part')}{p.polls ? ` · ${plural(p.polls, 'poll')}` : ''}</span></button></li>
                  ))}
                </ul>
              )}
            </section>
            <section aria-labelledby="pp-ready">
              <h3 className="plan-pick-h" id="pp-ready">Ready-made plans</h3>
              <ul className="plan-pick-list">
                {plans.data.starters.map((p) => (
                  <li key={p.key}><button type="button" className="plan-pick" disabled={busy != null} onClick={() => onPick(p.blocks, p.name)} data-testid="pick-starter"><b>{p.name}</b><span className="muted small">{plural(p.blocks.length, 'part')} · {p.description}</span></button></li>
                ))}
              </ul>
            </section>
          </>
        )}
        <div className="modal-actions"><ModalCancel type="button" variant="ghost" /></div>
      </div>
    </Modal>
  );
}

/** "Start a session": an optional title and which plan to run. The session gets its own copy of the plan. */
export function StartSessionDialog({ open, onClose, group }: { open: boolean; onClose: () => void; group: GroupDetailView }) {
  return <Modal open={open} onClose={onClose} title="Start a session">{open && <StartForm group={group} />}</Modal>;
}
function StartForm({ group }: { group: GroupDetailView }) {
  const nav = useNavigate();
  const plans = usePlans();
  const start = useStartSession(group.id);
  const [title, setTitle] = useState('');
  const [plan, setPlan] = useState('group');
  const [error, setError] = useState('');
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const t = title.trim();
    const body = { ...(t ? { title: t } : {}), ...(plan.startsWith('p:') ? { planId: Number(plan.slice(2)) } : plan.startsWith('s:') ? { starter: plan.slice(2) } : {}) };
    start.mutate(body, { onSuccess: (s) => nav(`/groups/session/${s.id}`), onError: (err) => setError(errorMessage(err)) });
  };
  return (
    <form onSubmit={submit} className="stack" data-testid="start-session-form">
      <Field label="Title (optional)" htmlFor="gs-start-title" hint="Leave it empty and the session is numbered for you.">
        <TextInput id="gs-start-title" value={title} maxLength={120} placeholder="e.g. Circle 6" onChange={(e) => setTitle(e.target.value)} data-testid="start-title" />
      </Field>
      <Field label="Session plan" htmlFor="gs-start-plan" hint="The session gets its own copy. Changing it during the session won’t change the plan.">
        <select id="gs-start-plan" value={plan} onChange={(e) => setPlan(e.target.value)} data-testid="start-plan">
          <option value="group">This group’s usual plan ({plural(group.flow.length, 'part')})</option>
          {(plans.data?.plans.length ?? 0) > 0 && <optgroup label="My plans">{plans.data!.plans.map((p) => <option key={p.id} value={`p:${p.id}`}>{p.name} ({plural(p.parts, 'part')})</option>)}</optgroup>}
          {plans.data && <optgroup label="Ready-made plans">{plans.data.starters.map((p) => <option key={p.key} value={`s:${p.key}`}>{p.name} ({plural(p.blocks.length, 'part')})</option>)}</optgroup>}
        </select>
      </Field>
      <p className="muted small" style={{ margin: 0 }}>Members ask to join and you let them in. They land on the part you are on.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="modal-actions"><ModalCancel type="button" variant="ghost" /><Button type="submit" variant="primary" loading={start.isPending} data-testid="start-session-go"><IconPlay /> Start the session</Button></div>
    </form>
  );
}
