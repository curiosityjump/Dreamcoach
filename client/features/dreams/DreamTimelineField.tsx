/**
 * "When would you love to be living this?" A rough timeframe, Someday, or a month and year. Real radios in a
 * fieldset (arrow keys move), drawn as chips. Month and year are two selects: <input type="month"> is missing in
 * desktop Safari and Firefox.
 */
import { useId } from 'react';
import { DREAM_TIMEFRAMES, TIMEFRAME_META, timeframeOf, type DreamHorizon, type DreamTimeframe } from '@shared/dreams';

export interface TimelineValue { horizon: DreamHorizon | null; targetMonth: string | null; /** "Pick a month" is chosen (a month may not be complete yet). */ picking: boolean }
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export const timelineValueOf = (d: { horizon: DreamHorizon | null; targetMonth: string | null }): TimelineValue => ({ horizon: d.horizon, targetMonth: d.targetMonth, picking: !!d.targetMonth });
export const timelinePatch = (v: TimelineValue): { horizon: DreamHorizon | null; targetMonth: string | null } => (v.picking && v.targetMonth ? { horizon: null, targetMonth: v.targetMonth } : { horizon: v.picking ? null : v.horizon, targetMonth: null });

export function DreamTimelineField({ value, onChange }: { value: TimelineValue; onChange: (v: TimelineValue) => void }) {
  const name = useId();
  const now = new Date();
  const thisYear = now.getFullYear();
  const chosen: DreamTimeframe | 'month' = value.picking ? 'month' : value.horizon ?? 'someday';
  const [y, m] = value.targetMonth ? value.targetMonth.split('-') : [String(thisYear + 1), String(now.getMonth() + 1).padStart(2, '0')];
  const years = Array.from({ length: 61 }, (_, i) => thisYear + i);
  if (!years.includes(Number(y))) years.unshift(Number(y));
  const pick = (opt: DreamTimeframe | 'month') => {
    if (opt === 'month') onChange({ horizon: null, targetMonth: value.targetMonth ?? `${y}-${m}`, picking: true });
    else onChange({ horizon: opt === 'someday' ? null : opt, targetMonth: value.targetMonth, picking: false });
  };
  const hint = chosen === 'month'
    ? value.targetMonth ? `That makes it a “${TIMEFRAME_META[timeframeOf(null, value.targetMonth)].label.toLowerCase()}” dream. A hope, not a deadline.` : ''
    : TIMEFRAME_META[chosen].hint;
  const options: { key: DreamTimeframe | 'month'; label: string }[] = [...DREAM_TIMEFRAMES.map((t) => ({ key: t, label: TIMEFRAME_META[t].label })), { key: 'month', label: 'Pick a month' }];
  return (
    <fieldset className="dd-timeline" data-testid="dream-form-timeline">
      <legend>When would you love to be living this?</legend>
      <div className="dd-timeline-opts">
        {options.map((o) => (
          <label key={o.key} className={`dd-timeline-opt${chosen === o.key ? ' on' : ''}`}>
            <input type="radio" name={name} value={o.key} checked={chosen === o.key} onChange={() => pick(o.key)} data-testid={`dream-timeline-${o.key}`} />
            <span>{o.label}</span>
          </label>
        ))}
      </div>
      {chosen === 'month' && (
        <div className="dd-month-row">
          <div className="field">
            <label htmlFor={`${name}-m`}>Month</label>
            <select id={`${name}-m`} value={m} onChange={(e) => onChange({ horizon: null, targetMonth: `${y}-${e.target.value}`, picking: true })} data-testid="dream-timeline-month-select">
              {MONTH_NAMES.map((label, i) => <option key={label} value={String(i + 1).padStart(2, '0')}>{label}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor={`${name}-y`}>Year</label>
            <select id={`${name}-y`} value={y} onChange={(e) => onChange({ horizon: null, targetMonth: `${e.target.value}-${m}`, picking: true })} data-testid="dream-timeline-year-select">
              {years.map((yr) => <option key={yr} value={yr}>{yr}</option>)}
            </select>
          </div>
        </div>
      )}
      <p className="hint dd-timeline-hint" aria-live="polite">{hint}</p>
    </fieldset>
  );
}
