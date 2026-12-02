/** Small pieces the team project pages share: colours, due-date helpers, inline text editing and the project form. */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Button, Field, Modal, ModalCancel, TextArea, TextInput } from '@/components/ui';
import { IconCheck } from '@/components/icons';
import { useToast } from '@/components/toast';
import { errorMessage } from '@/api/client';
import { useOrgs } from '@/api/adminHooks';
import { PROJECT_COLORS, useCreateProject, useUpdateProject, type ProjectBody } from '@/api/teamHooks';
import { useUser } from '@/auth/AuthContext';
import { dayKey, fmtDate } from '@/lib/format';
import type { ProjectDetail, ProjectSummary, TaskPriority } from '@shared/types';

/* ---------- Colours (all from tokens.css) ---------- */
const COLOR_VARS: Record<string, { color: string; tint: string; label: string }> = {
  teal: { color: 'var(--accent)', tint: 'var(--accent-soft)', label: 'Teal' },
  gold: { color: 'var(--gold)', tint: 'var(--gold-soft)', label: 'Gold' },
  violet: { color: 'var(--plum)', tint: 'var(--t-alignment)', label: 'Violet' },
  rose: { color: 'var(--c-relationships)', tint: 'var(--t-relationships)', label: 'Rose' },
  blue: { color: 'var(--c-commitment)', tint: 'var(--t-commitment)', label: 'Blue' },
  green: { color: 'var(--c-energy)', tint: 'var(--t-energy)', label: 'Green' },
};
export const projectColor = (name: string) => COLOR_VARS[name] ?? COLOR_VARS.teal!;
export const colorStyle = (name: string) => ({ '--tm-color': projectColor(name).color, '--tm-tint': projectColor(name).tint }) as React.CSSProperties;

/* ---------- Dates and priority ---------- */
export const todayKey = () => dayKey(new Date().toISOString());
const addDays = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return dayKey(d.toISOString()); };
/** A YYYY-MM-DD due date as "Dec 4" (or Today / Tomorrow / Yesterday). */
export function fmtDue(dueOn: string): string {
  if (dueOn === todayKey()) return 'Today';
  if (dueOn === addDays(1)) return 'Tomorrow';
  if (dueOn === addDays(-1)) return 'Yesterday';
  return fmtDate(`${dueOn}T12:00:00`);
}
export const isPastDue = (dueOn: string | null) => dueOn != null && dueOn < todayKey();
export type DueGroup = 'overdue' | 'week' | 'later' | 'none';
export function dueGroup(dueOn: string | null): DueGroup {
  if (!dueOn) return 'none';
  if (dueOn < todayKey()) return 'overdue';
  return dueOn <= addDays(6) ? 'week' : 'later';
}
export const PRIORITIES: TaskPriority[] = ['low', 'normal', 'high', 'urgent'];
export const PRIORITY_LABEL: Record<TaskPriority, string> = { low: 'Low', normal: 'Normal', high: 'High', urgent: 'Urgent' };
export const PRIORITY_RANK: Record<TaskPriority, number> = { urgent: 0, high: 1, normal: 2, low: 3 };

/* ---------- Click-to-edit text ---------- */
/**
 * Text that turns into an input when clicked. Enter or leaving the field saves, Escape cancels.
 * `onSave` resolves false when the save failed: the field then stays open with what was typed.
 */
export function InlineText({ value, onSave, label, className = '', maxLength, testId, children }: {
  value: string; onSave: (v: string) => Promise<boolean>; label: string; className?: string; maxLength?: number; testId?: string; children?: ReactNode;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const skipBlur = useRef(false);
  useEffect(() => { if (draft != null && !busy) input.current?.focus(); }, [draft == null, busy]); // eslint-disable-line react-hooks/exhaustive-deps
  const commit = async () => {
    if (draft == null || busy) return;
    const next = draft.trim();
    if (!next || next === value) { setDraft(null); return; }
    setBusy(true);
    const ok = await onSave(next);
    setBusy(false);
    if (ok) setDraft(null);
  };
  if (draft == null) {
    return (
      <button type="button" className={`tm-inline ${className}`} onClick={() => setDraft(value)} title={label} aria-label={`${value} — ${label}`} data-testid={testId}>
        {children ?? value}
      </button>
    );
  }
  return (
    <input
      ref={input} className={`tm-inline-input ${className}`} value={draft} maxLength={maxLength} aria-label={label} disabled={busy} data-testid={testId ? `${testId}-input` : undefined}
      onChange={(e) => setDraft(e.target.value)}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={() => { if (skipBlur.current) { skipBlur.current = false; return; } void commit(); }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); void commit(); }
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); skipBlur.current = true; setDraft(null); }
      }}
    />
  );
}

/* ---------- New / edit project ---------- */
const COLUMN_PRESETS = [
  { key: 'simple', label: 'To do / In progress / Done', columns: ['To do', 'In progress', 'Done'] },
  { key: 'review', label: 'To do / In progress / Review / Done', columns: ['To do', 'In progress', 'Review', 'Done'] },
] as const;

export function ProjectDialog({ project, onClose, onSaved }: { project?: ProjectSummary | null; onClose: () => void; onSaved?: (p: ProjectDetail) => void }) {
  const { user } = useUser();
  const isDirector = user.role === 'director';
  const orgs = useOrgs(isDirector);
  const create = useCreateProject();
  const update = useUpdateProject();
  const { toast } = useToast();
  const [name, setName] = useState(project?.name ?? '');
  const [description, setDescription] = useState(project?.description ?? '');
  const [color, setColor] = useState(project?.color ?? 'teal');
  const [orgId, setOrgId] = useState<number | null>(project?.org?.id ?? null);
  const [preset, setPreset] = useState<'simple' | 'review' | 'custom'>('simple');
  const [custom, setCustom] = useState('');
  const customColumns = [...new Set(custom.split(',').map((c) => c.trim()).filter(Boolean))];
  const columnsOk = preset !== 'custom' || customColumns.length >= 2;
  const busy = create.isPending || update.isPending;
  const dirty = !busy && (name.trim() !== (project?.name ?? '') || description.trim() !== (project?.description ?? '') || !!custom.trim());
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const body: ProjectBody = { name, description, color, ...(isDirector ? { orgId } : {}) };
    const onError = (err: unknown) => toast(errorMessage(err), 'error');
    if (project) {
      update.mutate({ id: project.id, ...body }, { onSuccess: (p) => { toast('Project updated.'); onSaved?.(p); onClose(); }, onError });
    } else {
      const columns = preset === 'custom' ? customColumns : [...COLUMN_PRESETS.find((p) => p.key === preset)!.columns];
      create.mutate({ ...body, columns }, { onSuccess: (p) => { toast(`${p.name} created.`); onSaved?.(p); onClose(); }, onError });
    }
  };
  const orgOptions = (orgs.data ?? []).filter((o) => !o.archivedAt || o.id === orgId);
  return (
    <Modal open onClose={onClose} title={project ? 'Edit project' : 'New project'} dirty={dirty}>
      <form onSubmit={submit} className="stack" data-testid="project-form">
        <Field label="Name" htmlFor="tm-project-name">
          <TextInput id="tm-project-name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} placeholder="For example: Spring graduation" data-testid="project-name" />
        </Field>
        <Field label="Description" htmlFor="tm-project-desc" hint="Optional. A line or two about what this project is for.">
          <TextArea id="tm-project-desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} rows={2} data-testid="project-description" />
        </Field>
        <div className="field">
          <span className="field-label" id="tm-color-label">Colour</span>
          <div className="tm-swatches" role="radiogroup" aria-labelledby="tm-color-label">
            {PROJECT_COLORS.map((c) => (
              <button key={c} type="button" role="radio" aria-checked={color === c} aria-label={projectColor(c).label} title={projectColor(c).label} className="tm-swatch" style={colorStyle(c)} onClick={() => setColor(c)} data-testid={`project-color-${c}`}>
                {color === c && <IconCheck />}
              </button>
            ))}
          </div>
        </div>
        {isDirector && (
          <Field label="Org" htmlFor="tm-project-org" hint="Optional. Link the project to one org, or leave it for the whole team.">
            <select id="tm-project-org" value={orgId ?? ''} onChange={(e) => setOrgId(e.target.value ? Number(e.target.value) : null)} data-testid="project-org">
              <option value="">No org — whole team</option>
              {project?.org && !orgOptions.some((o) => o.id === project.org!.id) && <option value={project.org.id}>{project.org.name}</option>}
              {orgOptions.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
          </Field>
        )}
        {!project && (
          <div className="field">
            <span className="field-label" id="tm-columns-label">Starting columns</span>
            <div className="stack tm-choices" role="radiogroup" aria-labelledby="tm-columns-label">
              {COLUMN_PRESETS.map((p) => (
                <label key={p.key} className="tm-choice" data-testid={`project-columns-${p.key}`}>
                  <input type="radio" name="tm-columns" checked={preset === p.key} onChange={() => setPreset(p.key)} /> {p.label}
                </label>
              ))}
              <label className="tm-choice" data-testid="project-columns-custom">
                <input type="radio" name="tm-columns" checked={preset === 'custom'} onChange={() => setPreset('custom')} /> My own columns
              </label>
            </div>
            {preset === 'custom' && (
              <TextInput value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="Ideas, Planning, Doing, Done" aria-label="Column names, separated by commas" autoFocus data-testid="project-columns-input" />
            )}
            <div className="hint">
              {preset === 'custom' ? 'Separate names with commas. The last column is where finished tasks go.' : 'Columns are the stages a task moves through, from first to last. You can rename, add and reorder them at any time.'}
            </div>
          </div>
        )}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <ModalCancel />
          <Button variant="primary" type="submit" loading={busy} disabled={!name.trim() || !columnsOk} data-testid="project-save">{project ? 'Save changes' : 'Create project'}</Button>
        </div>
      </form>
    </Modal>
  );
}
