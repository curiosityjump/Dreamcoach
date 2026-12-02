import { useEffect, useRef, useState } from 'react';
import { Button, Field, Modal, ModalCancel, TextArea, TextInput } from '@/components/ui';
import { IconChevronDown, IconPlus, IconTrash } from '@/components/icons';
import { announce } from '@/lib/page';
import type { FlowStep } from '@shared/types';

const STEP_KIND: Record<FlowStep['type'], string> = { checkin: 'Opens every session', content: 'Session content', wrapup: 'Closes every session' };

/** Edit a session flow. The check-in stays first and the wrap-up last; everything between is the facilitator's. */
export function FlowEditor({ open, onClose, flow, onSave, saving, title = 'Edit the session flow', note }: {
  open: boolean; onClose: () => void; flow: FlowStep[]; onSave: (flow: FlowStep[]) => void; saving?: boolean; title?: string; note?: string;
}) {
  const [dirty, setDirty] = useState(false);
  return (
    <Modal open={open} onClose={onClose} title={title} size="lg" dirty={dirty && !saving} discardTitle="Discard your changes to the flow?">
      {open && <Editor flow={flow} onSave={onSave} saving={saving} note={note} onDirty={setDirty} />}
    </Modal>
  );
}

function Editor({ flow, onSave, saving, note, onDirty }: { flow: FlowStep[]; onSave: (flow: FlowStep[]) => void; saving?: boolean; note?: string; onDirty: (dirty: boolean) => void }) {
  const [steps, setSteps] = useState<FlowStep[]>(flow);
  const [checked, setChecked] = useState(false);
  const list = useRef<HTMLOListElement>(null);
  const focusTitle = useRef<string | null>(null);
  const changed = JSON.stringify(steps) !== JSON.stringify(flow);
  useEffect(() => { onDirty(changed); }, [changed, onDirty]);
  useEffect(() => () => onDirty(false), [onDirty]);
  // A new step, or the first one still missing its title when saving: bring its title field into view and focus it.
  useEffect(() => {
    if (!focusTitle.current) return;
    const el = list.current?.querySelector<HTMLInputElement>(`[data-step="${focusTitle.current}"] input`);
    focusTitle.current = null;
    if (el) { el.scrollIntoView({ block: 'center' }); el.focus({ preventScroll: true }); }
  });
  const set = (i: number, patch: Partial<FlowStep>) => setSteps((s) => s.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const move = (i: number, by: number) => {
    setSteps((s) => { const n = [...s]; const [x] = n.splice(i, 1); n.splice(i + by, 0, x!); return n; });
    announce(`${steps[i]!.title || 'Step'} is now step ${i + by + 1} of ${steps.length}.`);
  };
  const add = () => {
    const id = `c${Date.now().toString(36)}`;
    setSteps((s) => [...s.slice(0, -1), { id, type: 'content', title: '', body: '' }, s[s.length - 1]!]);
    focusTitle.current = id;
  };
  const remove = (i: number) => {
    announce(`${steps[i]!.title || 'Step'} removed.`);
    setSteps((x) => x.filter((_, j) => j !== i));
  };
  const isBlank = (s: FlowStep) => s.type === 'content' && !s.title.trim();
  const blanks = steps.filter(isBlank);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (blanks.length) { setChecked(true); focusTitle.current = blanks[0]!.id; return; }
    onSave(steps);
  };
  const addButton = <Button type="button" variant="secondary" onClick={add} data-testid="flow-add-step"><IconPlus /> Add a step</Button>;
  return (
    <form onSubmit={submit} noValidate data-testid="flow-editor">
      {note && <p className="muted small" style={{ marginTop: 0 }}>{note}</p>}
      <ol className="gs-edit-list" ref={list}>
        {steps.map((s, i) => {
          const name = s.title.trim() || `step ${i + 1}`;
          return (
            <li key={s.id} className="gs-edit-item">
              {/* New steps go in just before the wrap-up, so the button sits there, between the cards. */}
              {s.type === 'wrapup' && <div className="gs-edit-add">{addButton}</div>}
              <div className={`gs-edit-step gs-edit-${s.type}`} data-step={s.id}>
                <div className="split">
                  <span className="gs-step-kind split-text">{i + 1}. {STEP_KIND[s.type]}</span>
                  {s.type === 'content' && (
                    <span className="split-actions gs-edit-btns">
                      <Button type="button" variant="ghost" size="sm" className="btn-icon gs-up" aria-label={`Move ${name} up`} disabled={i <= 1} onClick={() => move(i, -1)}><IconChevronDown /></Button>
                      <Button type="button" variant="ghost" size="sm" className="btn-icon" aria-label={`Move ${name} down`} disabled={i >= steps.length - 2} onClick={() => move(i, 1)}><IconChevronDown /></Button>
                      <Button type="button" variant="ghost" size="sm" className="btn-icon danger-gap" aria-label={`Remove ${name}`} onClick={() => remove(i)}><IconTrash /></Button>
                    </span>
                  )}
                </div>
                <Field label="Title" htmlFor={`gs-t-${s.id}`} error={checked && isBlank(s) ? 'Give this step a title.' : undefined}>
                  <TextInput id={`gs-t-${s.id}`} value={s.title} maxLength={80} placeholder="e.g. Sharing wins" aria-invalid={checked && isBlank(s) ? true : undefined} onChange={(e) => set(i, { title: e.target.value })} data-testid="flow-step-title" />
                </Field>
                <Field label={s.type === 'content' ? 'What happens' : 'Words shown to the group'} htmlFor={`gs-b-${s.id}`}><TextArea id={`gs-b-${s.id}`} value={s.body} rows={2} maxLength={2000} onChange={(e) => set(i, { body: e.target.value })} /></Field>
                {s.type === 'checkin' && <p className="muted small gs-fixed-note">Each person does their own self check-in in the app. What they rate stays in their own record, with their own privacy choices.</p>}
                {s.type === 'wrapup' && <p className="muted small gs-fixed-note">Each person rates how valuable the session was, from 0 to 10, with an optional comment.</p>}
              </div>
            </li>
          );
        })}
      </ol>
      <div className="modal-actions">
        {checked && blanks.length > 0 && <p className="error gs-edit-error" role="alert">{blanks.length === 1 ? 'One step still needs a title.' : `${blanks.length} steps still need a title.`}</p>}
        <ModalCancel type="button" variant="ghost" />
        <Button type="submit" variant="primary" loading={saving} data-testid="flow-save">Save flow</Button>
      </div>
    </form>
  );
}
