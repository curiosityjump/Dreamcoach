/** How a question is asked. Shared by the answering page and the builder's live preview. */
import { TextArea, TextInput } from '@/components/ui';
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

export function QuestionField({ q, value, onChange, readOnly }: { q: SurveyQuestion; value: SurveyAnswerValue | undefined; onChange: (v: SurveyAnswerValue | undefined) => void; readOnly?: boolean }) {
  const pick = (v: SurveyAnswerValue) => onChange(value === v ? undefined : v);
  if (q.type === 'scale' || q.type === 'stars') {
    const nums = Array.from({ length: q.max - q.min + 1 }, (_, i) => q.min + i);
    return (
      <div>
        <div className={q.type === 'stars' ? 'sv-stars' : 'sv-scale'} role="radiogroup" aria-label={q.prompt}>
          {nums.map((n) => q.type === 'stars' ? (
            <button key={n} type="button" role="radio" aria-checked={value === n} aria-label={`${n} of ${q.max}`} disabled={readOnly} className={typeof value === 'number' && n <= value ? 'on' : ''} onClick={() => pick(n)}>★</button>
          ) : (
            <button key={n} type="button" role="radio" aria-checked={value === n} aria-label={String(n)} disabled={readOnly} className={value === n ? 'on' : typeof value === 'number' && n < value ? 'below' : ''} onClick={() => pick(n)}>{n}</button>
          ))}
        </div>
        {(q.lowLabel || q.highLabel) && <div className="spread muted tiny" style={{ marginTop: 6 }}><span>{q.lowLabel}</span><span>{q.highLabel}</span></div>}
      </div>
    );
  }
  if (q.type === 'yes_no') {
    return (
      <div className="row-wrap" role="radiogroup" aria-label={q.prompt}>
        {[true, false].map((b) => <button key={String(b)} type="button" role="radio" aria-checked={value === b} className={`sv-choice${value === b ? ' on' : ''}`} disabled={readOnly} onClick={() => pick(b)}>{b ? 'Yes' : 'No'}</button>)}
      </div>
    );
  }
  if (q.type === 'single_choice') {
    const other = typeof value === 'string' && !q.options.includes(value);
    return (
      <div className="stack" style={{ gap: 6 }} role="radiogroup" aria-label={q.prompt}>
        {q.options.map((o) => <button key={o} type="button" role="radio" aria-checked={value === o} className={`sv-choice block${value === o ? ' on' : ''}`} disabled={readOnly} onClick={() => pick(o)}>{o}</button>)}
        {q.allowOther && (
          <div className={`sv-other${other ? ' on' : ''}`}>
            <span>Other</span>
            <TextInput value={other ? (value as string) : ''} onChange={(e) => onChange(e.target.value || undefined)} placeholder="Type your own answer" maxLength={300} readOnly={readOnly} aria-label="Other answer" />
          </div>
        )}
      </div>
    );
  }
  if (q.type === 'multi_choice') {
    const list = Array.isArray(value) ? value : [];
    const other = list.find((v) => !q.options.includes(v)) ?? '';
    const set = (next: string[]) => onChange(next.length ? next : undefined);
    return (
      <div className="stack" style={{ gap: 6 }} role="group" aria-label={q.prompt}>
        {q.options.map((o) => {
          const on = list.includes(o);
          return <button key={o} type="button" role="checkbox" aria-checked={on} className={`sv-choice block${on ? ' on' : ''}`} disabled={readOnly} onClick={() => set(on ? list.filter((x) => x !== o) : [...list, o])}>{o}</button>;
        })}
        {q.allowOther && (
          <div className={`sv-other${other ? ' on' : ''}`}>
            <span>Other</span>
            <TextInput value={other} onChange={(e) => set([...list.filter((v) => q.options.includes(v)), ...(e.target.value ? [e.target.value] : [])])} placeholder="Type your own answer" maxLength={300} readOnly={readOnly} aria-label="Other answer" />
          </div>
        )}
        {!readOnly && <div className="muted tiny">Choose as many as you like.</div>}
      </div>
    );
  }
  if (q.type === 'number') return <TextInput type="number" inputMode="decimal" value={typeof value === 'number' ? value : ''} onChange={(e) => onChange(e.target.value === '' || Number.isNaN(Number(e.target.value)) ? undefined : Number(e.target.value))} readOnly={readOnly} aria-label={q.prompt} style={{ maxWidth: 180 }} />;
  if (q.type === 'date') return <TextInput type="date" value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value || undefined)} readOnly={readOnly} aria-label={q.prompt} style={{ maxWidth: 200 }} />;
  if (q.type === 'short_text') return <TextInput value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value || undefined)} maxLength={400} readOnly={readOnly} aria-label={q.prompt} />;
  if (q.type === 'long_text') return <TextArea value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value || undefined)} maxLength={4000} rows={3} readOnly={readOnly} aria-label={q.prompt} />;
  return null;
}

export function formatAnswer(v: SurveyAnswerValue | undefined): string {
  if (v === undefined) return '—';
  if (Array.isArray(v)) return v.join(', ');
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  return String(v);
}
