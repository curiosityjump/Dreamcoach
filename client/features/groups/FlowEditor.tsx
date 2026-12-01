import { useState } from 'react';
import { Button, Field, Modal, TextArea, TextInput } from '@/components/ui';
import { IconChevronDown, IconPlus, IconTrash } from '@/components/icons';
import type { FlowStep } from '@shared/types';

const STEP_KIND: Record<FlowStep['type'], string> = { checkin: 'Opens every session', content: 'Session content', wrapup: 'Closes every session' };

/** Edit a session flow. The check-in stays first and the wrap-up last; everything between is the facilitator's. */
export function FlowEditor({ open, onClose, flow, onSave, saving, title = 'Edit the session flow', note }: {
  open: boolean; onClose: () => void; flow: FlowStep[]; onSave: (flow: FlowStep[]) => void; saving?: boolean; title?: string; note?: string;
}) {
  return (
    <Modal open={open} onClose={onClose} title={title} size="lg">
      {open && <Editor flow={flow} onSave={onSave} onClose={onClose} saving={saving} note={note} />}
    </Modal>
  );
}

function Editor({ flow, onSave, onClose, saving, note }: { flow: FlowStep[]; onSave: (flow: FlowStep[]) => void; onClose: () => void; saving?: boolean; note?: string }) {
  const [steps, setSteps] = useState<FlowStep[]>(flow);
  const set = (i: number, patch: Partial<FlowStep>) => setSteps((s) => s.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const move = (i: number, by: number) => setSteps((s) => { const n = [...s]; const [x] = n.splice(i, 1); n.splice(i + by, 0, x!); return n; });
  const add = () => setSteps((s) => [...s.slice(0, -1), { id: `c${Date.now().toString(36)}`, type: 'content', title: '', body: '' }, s[s.length - 1]!]);
  const blank = steps.some((s) => s.type === 'content' && !s.title.trim());
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (!blank) onSave(steps); }} data-testid="flow-editor">
      {note && <p className="muted small" style={{ marginTop: 0 }}>{note}</p>}
      <ol className="gs-edit-list">
        {steps.map((s, i) => (
          <li key={s.id} className={`gs-edit-step gs-edit-${s.type}`}>
            <div className="spread">
              <span className="gs-step-kind">{i + 1}. {STEP_KIND[s.type]}</span>
              {s.type === 'content' && (
                <span className="row" style={{ gap: 2 }}>
                  <Button type="button" variant="ghost" size="sm" className="btn-icon gs-up" aria-label="Move up" disabled={i <= 1} onClick={() => move(i, -1)}><IconChevronDown /></Button>
                  <Button type="button" variant="ghost" size="sm" className="btn-icon" aria-label="Move down" disabled={i >= steps.length - 2} onClick={() => move(i, 1)}><IconChevronDown /></Button>
                  <Button type="button" variant="ghost" size="sm" className="btn-icon" aria-label="Remove step" onClick={() => setSteps((x) => x.filter((_, j) => j !== i))}><IconTrash /></Button>
                </span>
              )}
            </div>
            <Field label="Title"><TextInput value={s.title} maxLength={80} placeholder="e.g. Spotlight" onChange={(e) => set(i, { title: e.target.value })} data-testid="flow-step-title" /></Field>
            <Field label={s.type === 'content' ? 'What happens' : 'Words shown to the group'}><TextArea value={s.body} rows={2} maxLength={2000} onChange={(e) => set(i, { body: e.target.value })} /></Field>
            {s.type === 'checkin' && <p className="muted small gs-fixed-note">Each person does their own self check-in in the app. What they rate stays in their own record, with their own privacy choices.</p>}
            {s.type === 'wrapup' && <p className="muted small gs-fixed-note">Each person rates how valuable the session was, from 0 to 10, with an optional comment.</p>}
            {i === steps.length - 2 && <Button type="button" variant="secondary" size="sm" onClick={add} data-testid="flow-add-step" style={{ marginTop: 10 }}><IconPlus /> Add a step</Button>}
          </li>
        ))}
      </ol>
      {steps.length === 2 && <Button type="button" variant="secondary" size="sm" onClick={add}><IconPlus /> Add a step</Button>}
      <div className="gs-edit-foot">
        <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
        <Button type="submit" variant="primary" loading={saving} disabled={blank} data-testid="flow-save">Save flow</Button>
      </div>
    </form>
  );
}
