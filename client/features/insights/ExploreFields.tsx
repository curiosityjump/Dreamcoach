/**
 * The controls on Explore's form, one per kind of field in exploreSpec.ts. Each one reads and writes a single setting
 * of the analysis (by its path), so what is on screen is exactly what will run.
 */
import { useId, type ReactNode } from 'react';
import type { ExploreCatalog, ExploreInput } from '@shared/explore';
import { Segmented } from '@/components/ui';
import { IconX } from '@/components/icons';
import { datePresets, getAt, people, type FieldSpec, type Option } from './exploreSpec';

type Change = (key: string, value: unknown) => void;
interface Props { field: FieldSpec; input: ExploreInput; cat: ExploreCatalog; onChange: Change }

const optionsOf = (o: Option[] | ((c: ExploreCatalog, i: ExploreInput) => Option[]), cat: ExploreCatalog, input: ExploreInput) => (typeof o === 'function' ? o(cat, input) : o);

function Labelled({ id, label, hint, children, wide }: { id: string; label: ReactNode; hint?: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={`field explore-field${wide ? ' explore-field-wide' : ''}`}>
      <label htmlFor={id}>{label}</label>
      {children}
      {hint && <div className="hint">{hint}</div>}
    </div>
  );
}

/** A select over a list; an empty choice means "leave it out" ("any") unless the field is required. */
function Select({ id, value, options, any, required, numeric, onChange, testId, ariaLabel }: { id?: string; value: unknown; options: Option[]; any?: string; required?: boolean; numeric?: boolean; onChange: (v: unknown) => void; testId?: string; ariaLabel?: string }) {
  // A value the list does not have (an AI look-up can name an older review, say) still shows, so nothing is hidden.
  const list = value != null && value !== '' && !options.some((o) => String(o.value) === String(value)) ? [...options, { value: value as string | number, label: `${String(value)} (not in the list)` }] : options;
  return (
    <select id={id} value={value == null ? '' : String(value)} aria-label={ariaLabel} data-testid={testId} onChange={(e) => onChange(e.target.value === '' ? undefined : numeric ? Number(e.target.value) : e.target.value)}>
      {(!required || value == null || value === '') && <option value="" disabled={required}>{required ? 'Choose…' : any ?? 'Any'}</option>}
      {list.map((o) => <option key={String(o.value)} value={String(o.value)}>{o.label}</option>)}
    </select>
  );
}

function Multi({ id, value, options, max, onChange, testId }: { id: string; value: unknown; options: Option[]; max: number; onChange: (v: unknown) => void; testId?: string }) {
  const chosen = Array.isArray(value) ? (value as (string | number)[]) : [];
  const label = (v: string | number) => options.find((o) => String(o.value) === String(v))?.label ?? String(v);
  const left = options.filter((o) => !chosen.some((c) => String(c) === String(o.value)));
  return (
    <div className="explore-multi" data-testid={testId}>
      {chosen.length > 0 && (
        <ul className="explore-multi-chosen">
          {chosen.map((v, i) => (
            <li key={String(v)} className="explore-multi-item">
              <span>{chosen.length > 1 && <span className="muted">{i + 1}. </span>}{label(v)}</span>
              <button type="button" className="explore-multi-remove" aria-label={`Remove ${label(v)}`} onClick={() => onChange(chosen.filter((c) => c !== v))}><IconX /></button>
            </li>
          ))}
        </ul>
      )}
      {chosen.length < max && left.length > 0 && (
        <select id={id} value="" onChange={(e) => { const o = left.find((x) => String(x.value) === e.target.value); if (o) onChange([...chosen, o.value]); }}>
          <option value="">{chosen.length ? 'Add another…' : 'Add…'}</option>
          {left.map((o) => <option key={String(o.value)} value={String(o.value)}>{o.label}</option>)}
        </select>
      )}
    </div>
  );
}

function Tick({ label, checked, onChange, testId }: { label: string; checked: boolean; onChange: (v: boolean) => void; testId?: string }) {
  return (
    <label className="explore-check" data-testid={testId}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /> <span>{label}</span>
    </label>
  );
}

function DateRange({ id, from, to, today, presets, onFrom, onTo, onBoth, month }: { id: string; from: unknown; to: unknown; today: string; presets?: boolean; onFrom: (v: unknown) => void; onTo: (v: unknown) => void; onBoth: (f: string | null, t: string | null) => void; month?: boolean }) {
  const type = month ? 'month' : 'date';
  return (
    <div className="explore-dates">
      <div className="explore-dates-inputs">
        <input id={id} type={type} value={typeof from === 'string' ? from : ''} max={typeof to === 'string' && to ? to : undefined} aria-label="From" onChange={(e) => onFrom(e.target.value || undefined)} />
        <span className="muted small" aria-hidden>to</span>
        <input type={type} value={typeof to === 'string' ? to : ''} min={typeof from === 'string' && from ? from : undefined} aria-label="To" onChange={(e) => onTo(e.target.value || undefined)} />
      </div>
      {presets && (
        <div className="explore-presets" role="group" aria-label="Quick dates">
          {datePresets(today).map((p) => {
            const on = (p.from ?? undefined) === (from || undefined) && (p.to ?? undefined) === (to || undefined);
            return <button key={p.label} type="button" className="chip chip-button explore-preset" aria-pressed={on} onClick={() => onBoth(p.from, p.to)}>{p.label}</button>;
          })}
        </div>
      )}
    </div>
  );
}

const SOURCES: Option[] = [{ value: 'session', label: 'Coaching sessions only' }, { value: 'self', label: 'Self check-ins only' }];

function Cohort({ field, input, cat, onChange }: Props) {
  const base = useId();
  const at = (k: string) => getAt(input, `${field.key}.${k}`);
  const set = (k: string) => (v: unknown) => onChange(`${field.key}.${k}`, v);
  const sel = (k: string, label: string, options: Option[], any: string) => (
    <Labelled id={`${base}-${k}`} label={label}>
      <Select id={`${base}-${k}`} value={at(k)} options={options} any={any} numeric onChange={set(k)} testId={`explore-cohort-${k}`} />
    </Labelled>
  );
  // In one line, who is included now: the summary of a section that stays folded until it is wanted.
  const named = (list: { id: number; name: string }[], k: string) => list.find((x) => x.id === at(k))?.name ?? String(at(k));
  const parts = [
    at('org_id') != null && `Org: ${named(cat.orgs, 'org_id')}`,
    at('group_id') != null && `Group: ${named(cat.groups, 'group_id')}`,
    at('coach_id') != null && `Coach: ${named(cat.coaches, 'coach_id')}${at('coach_basis') === 'sessions_run' ? ' (one-on-ones they ran)' : ''}`,
    at('dreamer_id') != null && (cat.people.find((p) => p.dreamerId === at('dreamer_id'))?.name ?? `Dreamer ${String(at('dreamer_id'))}`),
    at('active_only') && 'active now',
    at('joined_on_or_after') != null && `joined on or after ${String(at('joined_on_or_after'))}`,
    at('joined_before') != null && `joined before ${String(at('joined_before'))}`,
    Array.isArray(at('exclude_dreamer_ids')) && `leaving out ${(at('exclude_dreamer_ids') as unknown[]).length}`,
  ].filter(Boolean) as string[];
  return (
    <details className="explore-cohort" data-testid="explore-cohort">
      <summary><span className="explore-cohort-label">{field.label}</span> <span className="explore-cohort-now" data-testid="explore-cohort-now">{parts.length ? parts.join(' · ') : 'Everyone'}</span></summary>
      <p className="muted small explore-cohort-lead">{field.hint ?? 'Everyone, unless you narrow it. Choices combine.'}</p>
      <div className="explore-grid">
        {sel('org_id', 'Org', cat.orgs.map((o) => ({ value: o.id, label: o.name })), 'Any org')}
        {sel('group_id', 'Group', cat.groups.map((g) => ({ value: g.id, label: g.name })), 'Any group')}
        {sel('coach_id', 'Coach', cat.coaches.map((c) => ({ value: c.id, label: c.name })), 'Any coach')}
        {sel('dreamer_id', 'One dreamer', people(cat), 'Everyone')}
        {at('coach_id') != null && (
          <Labelled id={`${base}-basis`} label="A coach’s dreamers are">
            <Select id={`${base}-basis`} value={at('coach_basis')} options={[{ value: 'sessions_run', label: 'Those they ran one-on-ones with' }]} any="Those on their caseload now" onChange={set('coach_basis')} />
          </Labelled>
        )}
        <div className="explore-field explore-field-wide"><Tick label="Only dreamers active now" checked={!!at('active_only')} onChange={(v) => set('active_only')(v || undefined)} /></div>
        <Labelled id={`${base}-after`} label="Joined on or after"><input id={`${base}-after`} type="date" value={String(at('joined_on_or_after') ?? '')} onChange={(e) => set('joined_on_or_after')(e.target.value || undefined)} /></Labelled>
        <Labelled id={`${base}-before`} label="Joined before"><input id={`${base}-before`} type="date" value={String(at('joined_before') ?? '')} onChange={(e) => set('joined_before')(e.target.value || undefined)} /></Labelled>
        <Labelled id={`${base}-leave`} label="Leave out" wide><Multi id={`${base}-leave`} value={at('exclude_dreamer_ids')} options={people(cat)} max={20} onChange={set('exclude_dreamer_ids')} /></Labelled>
      </div>
    </details>
  );
}

export function ExploreField(props: Props) {
  const { field: f, input, cat, onChange } = props;
  const id = useId();
  const value = getAt(input, f.key);
  const set = (v: unknown) => onChange(f.key, v);
  const testId = `explore-field-${f.key.replace(/\./g, '-')}`;
  switch (f.kind) {
    case 'cohort': return <Cohort {...props} />;
    case 'measure':
      return <Labelled id={id} label={f.label} hint={f.hint}><Select id={id} value={value} options={cat.measures.map((m) => ({ value: m.key, label: `${m.label} (${m.scale})` }))} required={f.required} onChange={set} testId={testId} /></Labelled>;
    case 'source':
      return <Labelled id={id} label={f.label} hint={f.hint}><Select id={id} value={value === 'any' ? undefined : value} options={SOURCES} any="Sessions and self check-ins" onChange={set} testId={testId} /></Labelled>;
    case 'select':
      return <Labelled id={id} label={f.label} hint={f.hint}><Select id={id} value={value} options={optionsOf(f.options, cat, input)} any={f.any} required={f.required} numeric={f.numeric} onChange={set} testId={testId} /></Labelled>;
    case 'choice':
      return (
        <div className="field explore-field explore-field-wide" data-testid={testId}>
          <span className="field-label" id={id}>{f.label}</span>
          <Segmented<string> value={String(value ?? f.options[0]!.value)} onChange={set} options={f.options.map((o) => ({ value: String(o.value), label: o.label }))} ariaLabel={f.label} />
          {f.hint && <div className="hint">{f.hint}</div>}
        </div>
      );
    case 'multi':
      return <Labelled id={id} label={f.label} hint={f.hint} wide><Multi id={id} value={value} options={optionsOf(f.options, cat, input)} max={f.max} onChange={set} testId={testId} /></Labelled>;
    case 'check':
      return <div className="field explore-field explore-field-wide"><Tick label={f.label} checked={value == null ? !!f.defaultValue : !!value} onChange={(v) => set(f.defaultValue ? v : v || undefined)} testId={testId} />{f.hint && <div className="hint">{f.hint}</div>}</div>;
    case 'number':
      return <Labelled id={id} label={f.label} hint={f.hint}><input id={id} type="number" inputMode="numeric" min={f.min} max={f.max} placeholder={f.placeholder} value={typeof value === 'number' ? value : ''} onChange={(e) => set(e.target.value === '' ? undefined : Math.max(f.min, Math.min(f.max, Math.round(Number(e.target.value)))))} data-testid={testId} /></Labelled>;
    case 'text':
      return <Labelled id={id} label={f.label} hint={f.hint}><input id={id} type="text" maxLength={40} placeholder={f.placeholder} value={typeof value === 'string' ? value : ''} onChange={(e) => set(e.target.value || undefined)} data-testid={testId} /></Labelled>;
    case 'date':
      return <Labelled id={id} label={f.label} hint={f.hint}><input id={id} type="date" value={typeof value === 'string' ? value : ''} onChange={(e) => set(e.target.value || undefined)} data-testid={testId} /></Labelled>;
    case 'dates':
    case 'months':
      return (
        <Labelled id={id} label={f.label} hint={f.hint} wide>
          <DateRange
            id={id} month={f.kind === 'months'} from={value} to={getAt(input, f.to)} today={cat.today} presets={f.kind === 'dates' && f.presets}
            onFrom={set} onTo={(v) => onChange(f.to, v)} onBoth={(a, b) => { onChange(f.key, a ?? undefined); onChange(f.to, b ?? undefined); }}
          />
        </Labelled>
      );
  }
}

