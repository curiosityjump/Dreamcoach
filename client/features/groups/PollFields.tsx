/** The settings of one poll: kind, answers to choose from, and who sees the results. Used by the plan editor and the quick poll. */
import { useEffect, useRef } from 'react';
import { Button, Field, Segmented, TextInput } from '@/components/ui';
import { IconPlus, IconTrash } from '@/components/icons';
import { MAX_OPTIONS, POLL_KIND_OPTIONS, REVEAL_OPTIONS, audienceLines, newOption, settingsLine, type EditPoll } from './blockMeta';
import type { PollKind, PollReveal } from '@shared/types';

export function PollFields({ poll, onChange, idp, fac, frozen, optionsError, testid = 'plan-poll' }: {
  poll: EditPoll; onChange: (p: EditPoll) => void; /** Prefix for field ids. */ idp: string; /** The facilitator's first name, for the sentence dreamers will read. */ fac: string;
  /** The poll has been opened in a live session: its settings can no longer change. */ frozen?: boolean; optionsError?: string; testid?: string;
}) {
  const list = useRef<HTMLUListElement>(null);
  const focusLast = useRef(false);
  useEffect(() => {
    if (!focusLast.current) return;
    focusLast.current = false;
    const inputs = list.current?.querySelectorAll<HTMLInputElement>('input');
    inputs?.[inputs.length - 1]?.focus();
  });
  if (frozen) {
    return (
      <div className="plan-frozen" data-testid={`${testid}-frozen`}>
        <p className="plan-frozen-line">{settingsLine(poll)}</p>
        {poll.options.length > 0 && <ul className="plan-frozen-options">{poll.options.map((o) => <li key={o.id}>{o.label}</li>)}</ul>}
        <p className="muted small">This poll has been opened, so its settings are fixed. Clear its answers in the session to change them.</p>
      </div>
    );
  }
  const choice = poll.kind === 'single' || poll.kind === 'multi';
  const setKind = (kind: PollKind) => {
    const toChoice = kind === 'single' || kind === 'multi';
    onChange({ ...poll, kind, options: toChoice && poll.options.length < 2 ? [...poll.options, newOption(), newOption()].slice(0, 2) : poll.options });
  };
  const setOption = (i: number, label: string) => onChange({ ...poll, options: poll.options.map((o, j) => (j === i ? { ...o, label } : o)) });
  const lines = audienceLines(poll, fac);
  return (
    <div className="stack plan-poll">
      <Field label="Kind of answer">
        <div data-testid={`${testid}-kind`}><Segmented value={poll.kind} onChange={setKind} ariaLabel="Kind of answer" options={POLL_KIND_OPTIONS} /></div>
      </Field>
      {choice && (
        <div className="field" role="group" aria-labelledby={`${idp}-opts-l`}>
          <span className="field-label" id={`${idp}-opts-l`}>Answers to choose from</span>
          <ul className="plan-options" ref={list} id={`${idp}-options`}>
            {poll.options.map((o, i) => (
              <li key={o.id} className="plan-option">
                <TextInput value={o.label} maxLength={80} aria-label={`Answer ${i + 1}`} placeholder={`Answer ${i + 1}`} aria-invalid={optionsError ? true : undefined} onChange={(e) => setOption(i, e.target.value)} data-testid={`${testid}-option`} />
                <Button variant="ghost" icon aria-label={`Remove answer ${i + 1}${o.label.trim() ? `, ${o.label.trim()}` : ''}`} disabled={poll.options.length <= 2} onClick={() => onChange({ ...poll, options: poll.options.filter((_, j) => j !== i) })}><IconTrash /></Button>
              </li>
            ))}
          </ul>
          {optionsError && <div className="error" role="alert">{optionsError}</div>}
          <div><Button size="sm" variant="secondary" disabled={poll.options.length >= MAX_OPTIONS} onClick={() => { focusLast.current = true; onChange({ ...poll, options: [...poll.options, newOption()] }); }} data-testid={`${testid}-add-option`}><IconPlus /> Add an answer</Button>
            {poll.options.length >= MAX_OPTIONS && <span className="muted small"> Up to {MAX_OPTIONS} answers.</span>}</div>
        </div>
      )}
      {poll.kind === 'scale' && (
        <div className="field-row plan-scale-labels">
          <Field label="Words for 0 (optional)" htmlFor={`${idp}-low`}><TextInput id={`${idp}-low`} value={poll.lowLabel} maxLength={40} placeholder="e.g. Not at all" onChange={(e) => onChange({ ...poll, lowLabel: e.target.value })} /></Field>
          <Field label="Words for 10 (optional)" htmlFor={`${idp}-high`}><TextInput id={`${idp}-high`} value={poll.highLabel} maxLength={40} placeholder="e.g. Completely" onChange={(e) => onChange({ ...poll, highLabel: e.target.value })} /></Field>
        </div>
      )}
      {poll.kind === 'text' && <p className="muted small" style={{ margin: 0 }}>Each person writes a few words (up to 140 characters). The same words are counted together.</p>}
      <Field label="Who sees the results" htmlFor={`${idp}-reveal`}>
        <select id={`${idp}-reveal`} value={poll.showResults} onChange={(e) => onChange({ ...poll, showResults: e.target.value as PollReveal })} data-testid={`${testid}-reveal`}>
          {REVEAL_OPTIONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
        </select>
      </Field>
      <label className={`row gs-check${poll.showResults === 'never' ? ' is-off' : ''}`}>
        <input type="checkbox" checked={!poll.anonymous && poll.showResults !== 'never'} disabled={poll.showResults === 'never'} onChange={(e) => onChange({ ...poll, anonymous: !e.target.checked })} data-testid={`${testid}-names`} /> Show names to the group
      </label>
      <p className="plan-told" data-testid={`${testid}-told`}><span className="muted">Dreamers will be told:</span> “{lines[0]} {lines[1]}”</p>
    </div>
  );
}
