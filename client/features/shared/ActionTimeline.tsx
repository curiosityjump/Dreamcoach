/**
 * An action's timeline: the quiet "Today" / "This weekend" / "Date & time" choice in the action composer and edit
 * form, the line that shows it on a row, and the "Latest / By timeline" order for lists of actions.
 *
 * Today and This weekend are worked out here, in the browser's own day (`localDay`), and stored as a date together
 * with which choice it was, so a list can be put in timeline order and the row can say "This weekend (Sat, Dec 19)".
 * A day that has gone by reads "Was planned for …": calm, never late or overdue (DECISIONS #4, #175).
 */
import { useId, useState } from 'react';
import { actionTimelineLabel, fmtTimelineDay, localDay, quickTimeline, resolveTimelineDate, timelinePassed, type ActionTimeline } from '@shared/actionTimeline';
import { Segmented } from '@/components/ui';
import { IconCalendar, IconX } from '@/components/icons';
import { useRememberedChoice } from '@/lib/prefs';

/** The quiet choices under an action's title. Each is optional; pressing the chosen one again clears it. */
export function ActionTimelinePicker({ value, onChange, disabled, idPrefix }: {
  value: ActionTimeline | null;
  onChange: (v: ActionTimeline | null) => void;
  disabled?: boolean;
  idPrefix?: string;
}) {
  const autoId = useId();
  const id = idPrefix ?? autoId;
  const today = localDay();
  // The date and time boxes are open while a date is chosen, or after "Date & time" was pressed (no date yet).
  const [picking, setPicking] = useState(false);
  // Cleared from outside (the composer after an Add): the boxes close with it.
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    if (value === null && seen !== null) setPicking(false);
  }
  const kind = value?.kind ?? null;
  const open = kind === 'date' || picking;
  // A quick chip is chosen only while it still stands for the same day: "Today" saved yesterday is not today, so
  // pressing it moves the action to today rather than clearing it.
  const current = (k: 'today' | 'weekend') => kind === k && value!.date === resolveTimelineDate(k, today);

  const quick = (k: 'today' | 'weekend') => { setPicking(false); onChange(current(k) ? null : quickTimeline(k, today)); };
  const toggleDate = () => {
    if (open) { setPicking(false); if (kind === 'date') onChange(null); return; }
    setPicking(true);
    // A quick choice becomes the picked day, so the time can be added to it.
    if (value) onChange({ kind: 'date', date: value.date, time: null });
  };
  const setDate = (date: string) => {
    if (!date) { onChange(null); return; }
    onChange({ kind: 'date', date, time: kind === 'date' ? value!.time : null });
  };
  const setTime = (time: string) => { if (value?.kind === 'date') onChange({ ...value, time: time || null }); };

  return (
    <div className="da-when" role="group" aria-label="When (optional)" data-testid="action-timeline-picker" data-kind={kind ?? ''}>
      <button type="button" className="da-when-chip" aria-pressed={current('today')} onClick={() => quick('today')} disabled={disabled} data-testid="action-when-today">
        Today
      </button>
      <button
        type="button"
        className="da-when-chip"
        aria-pressed={current('weekend')}
        onClick={() => quick('weekend')}
        disabled={disabled}
        title={current('weekend') ? undefined : `This weekend: ${fmtTimelineDay(quickTimeline('weekend', today).date)}`}
        data-testid="action-when-weekend"
      >
        {current('weekend') ? `This weekend · ${fmtTimelineDay(value!.date, today)}` : 'This weekend'}
      </button>
      <button type="button" className="da-when-chip" aria-pressed={open} aria-expanded={open} onClick={toggleDate} disabled={disabled} data-testid="action-when-date-toggle">
        <IconCalendar /> Date &amp; time
      </button>
      {open && (
        <span className="da-when-fields">
          <input
            id={`${id}-date`}
            type="date"
            value={kind === 'date' ? value!.date : ''}
            onChange={(e) => setDate(e.target.value)}
            disabled={disabled}
            aria-label="Date"
            data-testid="action-when-date"
          />
          <input
            id={`${id}-time`}
            type="time"
            value={kind === 'date' ? value!.time ?? '' : ''}
            onChange={(e) => setTime(e.target.value)}
            disabled={disabled || kind !== 'date'}
            aria-label="Time (optional)"
            title={kind === 'date' ? 'Time (optional)' : 'Pick a date first'}
            data-testid="action-when-time"
          />
          {kind === 'date' && (
            <button type="button" className="da-when-clear" onClick={() => { setPicking(false); onChange(null); }} disabled={disabled} aria-label="Clear the date" data-testid="action-when-clear">
              <IconX />
            </button>
          )}
        </span>
      )}
    </div>
  );
}

/** The timeline on an action row: "This weekend (Sat, Dec 19)", "Today · 6:30 PM", "Was planned for Tue, Dec 8". */
export function ActionTimelineLine({ timeline }: { timeline: ActionTimeline }) {
  const today = localDay();
  const passed = timelinePassed(timeline, today);
  return (
    <span className={`da-when-line${passed ? ' is-passed' : ''}`} data-testid="action-timeline" data-date={timeline.date} data-kind={timeline.kind}>
      <IconCalendar />{actionTimelineLabel(timeline, today)}
    </span>
  );
}

export type ActionOrder = 'latest' | 'timeline';
const ORDERS: readonly ActionOrder[] = ['latest', 'timeline'];

/** The order a list of actions is shown in, remembered on this device (one choice for every list that offers it). */
export const useActionOrder = () => useRememberedChoice<ActionOrder>('action-order', ORDERS, 'latest');

/** "Latest | By timeline", next to a list of intention items. */
export function ActionOrderControl({ value, onChange }: { value: ActionOrder; onChange: (v: ActionOrder) => void }) {
  return (
    <div className="da-order" data-testid="action-order">
      <span className="da-filter-label" aria-hidden>Sort</span>
      <Segmented<ActionOrder>
        value={value}
        onChange={onChange}
        ariaLabel="Sort intention items"
        options={[
          { value: 'latest', label: <span data-testid="action-order-latest">Latest</span> },
          { value: 'timeline', label: <span data-testid="action-order-timeline">By timeline</span> },
        ]}
      />
    </div>
  );
}
