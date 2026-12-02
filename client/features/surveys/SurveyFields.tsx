/** How a question is asked. Shared by the answering page and the builder's live preview. */
import { TextArea, TextInput } from '@/components/ui';
import { IconCheck } from '@/components/icons';
import { fmtDate } from '@/lib/format';
import type { SurveyAnswerValue, SurveyQuestion } from '@shared/types';

export type Answers = Record<number, SurveyAnswerValue>;

/** Mirrors the server: a question with a "show if" rule is asked only when its source answer matches. */
export function askedQuestions<Q extends Pick<SurveyQuestion, 'id' | 'key' | 'type' | 'showIf'>>(questions: Q[], answers: Answers): Q[] {
  const byKey = new Map<string, SurveyAnswerValue>();
  const out: Q[] = [];
  for (const q of questions) {
    if (q.showIf) {
      const v = byKey.get(q.showIf.key);
      const given = v === undefined ? [] : Array.isArray(v) ? v : [typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v)];
      if (!given.some((x) => q.showIf!.anyOf.includes(x))) continue;
    }
    out.push(q);
    const a = answers[q.id];
    if (q.type !== 'section' && a !== undefined) byKey.set(q.key, a);
  }
  return out;
}

export const isAnswered = (v: SurveyAnswerValue | undefined) => v !== undefined && v !== '' && !(Array.isArray(v) && v.length === 0);

/** Arrow keys move through a radio group and choose as they go; the group is one tab stop. */
function radioKeys(e: React.KeyboardEvent<HTMLElement>) {
  const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
  if (!step || (e.target as HTMLElement).getAttribute('role') !== 'radio') return;
  const radios = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')];
  const next = radios[radios.indexOf(e.target as HTMLElement) + step];
  if (!next) return;
  e.preventDefault();
  next.focus();
  if (next.getAttribute('aria-checked') !== 'true' && next.getAttribute('aria-disabled') !== 'true') next.click();
}

/** The mark on the answer someone gave, when they read a sent survey back: a tick and words, not colour alone. */
const Yours = () => <span className="sv-yours"><IconCheck aria-hidden /> Your answer</span>;

export function QuestionField({ q, value, onChange, readOnly }: { q: SurveyQuestion; value: SurveyAnswerValue | undefined; onChange: (v: SurveyAnswerValue | undefined) => void; readOnly?: boolean }) {
  const pick = (v: SurveyAnswerValue) => { if (!readOnly) onChange(value === v ? undefined : v); };
  // Read back, the choices are shown at full strength but cannot be changed: aria-disabled, not the dimmed disabled state.
  const fixed = readOnly ? { 'aria-disabled': true, tabIndex: -1 } as const : {};
  const ro = readOnly ? ' sv-readonly' : '';
  if (q.type === 'scale' || q.type === 'stars') {
    const nums = Array.from({ length: q.max - q.min + 1 }, (_, i) => q.min + i);
    const stars = q.type === 'stars';
    const chosen = typeof value === 'number' ? value : null;
    // One tab stop: the chosen number, or the first before anything is chosen.
    const tab = (n: number) => (readOnly ? -1 : n === (chosen ?? q.min) ? 0 : -1);
    return (
      <div className={`sv-scale-box${ro}`}>
        <div className={stars ? 'sv-stars' : `sv-scale${nums.length > 7 ? ' sv-scale-two' : nums.length > 5 ? ' sv-scale-mid' : ''}`} style={stars ? undefined : ({ '--n': nums.length, '--half': Math.ceil(nums.length / 2) } as React.CSSProperties)}
          role="radiogroup" aria-label={q.prompt} onKeyDown={radioKeys}>
          {nums.map((n) => stars ? (
            <button key={n} type="button" role="radio" aria-checked={value === n} aria-label={`${n} of ${q.max}`} {...fixed} tabIndex={tab(n)} className={chosen != null && n <= chosen ? 'on' : ''} onClick={() => pick(n)}><span aria-hidden>{chosen != null && n <= chosen ? '★' : '☆'}</span></button>
          ) : (
            <button key={n} type="button" role="radio" aria-checked={value === n} aria-label={`${n}${n === q.min && q.lowLabel ? `, ${q.lowLabel}` : n === q.max && q.highLabel ? `, ${q.highLabel}` : ''}`} {...fixed} tabIndex={tab(n)} className={value === n ? 'on' : chosen != null && n < chosen ? 'below' : ''} onClick={() => pick(n)}>{n}</button>
          ))}
        </div>
        {(q.lowLabel || q.highLabel) && <div className="sv-ends" aria-hidden><span>{q.lowLabel && `${q.min} = ${q.lowLabel}`}</span><span>{q.highLabel && `${q.max} = ${q.highLabel}`}</span></div>}
        {readOnly && chosen != null && <div className="sv-yours-line"><Yours />: <b>{chosen}</b> {stars ? `of ${q.max} stars` : `on a scale of ${q.min} to ${q.max}`}</div>}
      </div>
    );
  }
  if (q.type === 'yes_no') {
    const tab = (b: boolean) => (readOnly ? -1 : value === b || (typeof value !== 'boolean' && b) ? 0 : -1);
    return (
      <div className={`row-wrap${ro}`} role="radiogroup" aria-label={q.prompt} onKeyDown={radioKeys}>
        {[true, false].map((b) => <button key={String(b)} type="button" role="radio" aria-checked={value === b} className={`sv-choice${value === b ? ' on' : ''}`} {...fixed} tabIndex={tab(b)} onClick={() => pick(b)}><span>{b ? 'Yes' : 'No'}</span>{readOnly && value === b && <Yours />}</button>)}
      </div>
    );
  }
  if (q.type === 'single_choice') {
    const other = typeof value === 'string' && !q.options.includes(value);
    const first = typeof value === 'string' && q.options.includes(value) ? value : q.options[0];
    return (
      <div className={`stack${ro}`} style={{ gap: 6 }} role="radiogroup" aria-label={q.prompt} onKeyDown={radioKeys}>
        {q.options.map((o) => <button key={o} type="button" role="radio" aria-checked={value === o} className={`sv-choice block${value === o ? ' on' : ''}`} {...fixed} tabIndex={readOnly ? -1 : o === first ? 0 : -1} onClick={() => pick(o)}><span>{o}</span>{readOnly && value === o && <Yours />}</button>)}
        {q.allowOther && (!readOnly || other) && (
          <label className={`sv-other${other ? ' on' : ''}`}>
            <span>Other</span>
            <TextInput value={other ? (value as string) : ''} onChange={(e) => onChange(e.target.value || undefined)} placeholder={readOnly ? undefined : 'Type your own answer'} maxLength={300} readOnly={readOnly} aria-label="Other answer" />
            {readOnly && other && <Yours />}
          </label>
        )}
      </div>
    );
  }
  if (q.type === 'multi_choice') {
    const list = Array.isArray(value) ? value : [];
    const other = list.find((v) => !q.options.includes(v)) ?? '';
    const set = (next: string[]) => onChange(next.length ? next : undefined);
    return (
      <div className={`stack${ro}`} style={{ gap: 6 }} role="group" aria-label={q.prompt}>
        {q.options.map((o) => {
          const on = list.includes(o);
          return <button key={o} type="button" role="checkbox" aria-checked={on} className={`sv-choice block${on ? ' on' : ''}`} {...fixed} onClick={() => { if (!readOnly) set(on ? list.filter((x) => x !== o) : [...list, o]); }}><span>{o}</span>{readOnly && on && <Yours />}</button>;
        })}
        {q.allowOther && (!readOnly || other) && (
          <label className={`sv-other${other ? ' on' : ''}`}>
            <span>Other</span>
            <TextInput value={other} onChange={(e) => set([...list.filter((v) => q.options.includes(v)), ...(e.target.value ? [e.target.value] : [])])} placeholder={readOnly ? undefined : 'Type your own answer'} maxLength={300} readOnly={readOnly} aria-label="Other answer" />
            {readOnly && other && <Yours />}
          </label>
        )}
        {!readOnly && <div className="muted tiny">Choose as many as you like.</div>}
      </div>
    );
  }
  // Read back, what was typed is shown as plain text at full contrast rather than in a greyed field.
  if (readOnly) return value === undefined || value === '' ? null : <div className="sv-typed"><div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{q.type === 'date' && typeof value === 'string' ? fmtDate(`${value}T12:00:00`) : formatAnswer(value)}</div><Yours /></div>;
  if (q.type === 'number') return <TextInput type="number" inputMode="decimal" value={typeof value === 'number' ? value : ''} onChange={(e) => onChange(e.target.value === '' || Number.isNaN(Number(e.target.value)) ? undefined : Number(e.target.value))} aria-label={q.prompt} style={{ maxWidth: 180 }} />;
  if (q.type === 'date') return <TextInput type="date" value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value || undefined)} aria-label={q.prompt} style={{ maxWidth: 200 }} />;
  if (q.type === 'short_text') return <TextInput value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value || undefined)} maxLength={400} aria-label={q.prompt} />;
  if (q.type === 'long_text') return <TextArea value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value || undefined)} maxLength={4000} rows={3} aria-label={q.prompt} />;
  return null;
}

export function formatAnswer(v: SurveyAnswerValue | undefined): string {
  if (v === undefined) return '—';
  if (Array.isArray(v)) return v.join(', ');
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  return String(v);
}
