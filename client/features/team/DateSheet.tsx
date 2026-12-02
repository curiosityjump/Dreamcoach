/**
 * The date sheet: quick picks, "This is a deadline", a month grid and "No date". It opens from the date itself
 * wherever a task's date is shown. Picking a day saves and closes; the deadline switch saves at once and stays open.
 */
import { useEffect, useRef, useState } from 'react';
import { Button, Modal } from '@/components/ui';
import { IconChevronLeft, IconChevronRight } from '@/components/icons';
import { addDays, addMonths, fmtDay, monthGrid, quickPicks } from '@shared/teamDates';
import type { DueKind, Task } from '@shared/types';

export interface DateChange { dueOn?: string | null; dueKind?: DueKind }
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthName = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
const fullDate = (d: string) => `${WEEKDAYS[new Date(`${d}T00:00:00Z`).getUTCDay()]}, ${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}, ${d.slice(0, 4)}`;

export function DateSheet({ task, today, onChange, onClose }: {
  task: Pick<Task, 'title' | 'dueOn' | 'dueKind'>; today: string; onChange: (next: DateChange) => void; onClose: () => void;
}) {
  // Without a date the switch has nothing to save yet: it is remembered here and goes out with the day that is picked.
  const [kindDraft, setKindDraft] = useState<DueKind>(task.dueKind);
  const kind = task.dueOn ? task.dueKind : kindDraft;
  const [month, setMonth] = useState((task.dueOn ?? today).slice(0, 7));
  // The day the arrow keys are on (one day of the grid is always reachable with Tab).
  const [cursor, setCursor] = useState(task.dueOn ?? today);
  const grid = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    grid.current?.querySelector<HTMLElement>(`[data-day="${cursor}"]`)?.focus();
  }, [cursor, month]);

  const pick = (dueOn: string | null) => {
    if (dueOn === null) onChange({ dueOn: null });
    else onChange(task.dueOn ? { dueOn } : { dueOn, dueKind: kind });
    onClose();
  };
  const setKind = (deadline: boolean) => {
    const next: DueKind = deadline ? 'deadline' : 'target';
    if (task.dueOn) onChange({ dueKind: next }); else setKindDraft(next);
  };
  const step = (days: number) => {
    const next = addDays(cursor, days);
    moved.current = true;
    setCursor(next);
    if (next.slice(0, 7) !== month) setMonth(next.slice(0, 7));
  };
  const turn = (by: -1 | 1) => {
    const next = addMonths(month, by);
    setMonth(next);
    setCursor(`${next}-01`);
  };
  const tabDay = cursor.slice(0, 7) === month ? cursor : `${month}-01`;
  const onKey = (e: React.KeyboardEvent) => {
    const by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (by == null) return;
    e.preventDefault();
    step(by);
  };

  return (
    <Modal open onClose={onClose} title={`${kind === 'deadline' ? 'Deadline' : 'Target'} for “${task.title}”`}>
      <div className="tm-datesheet" data-testid="date-sheet">
        <div className="tm-quick" role="group" aria-label="Quick picks">
          {quickPicks(today).map((q) => (
            <Button key={q.key} variant="secondary" onClick={() => pick(q.date)} data-testid={`date-${q.key}`}>
              {q.label} <span className="muted small">{fmtDay(q.date, today)}</span>
            </Button>
          ))}
        </div>

        <label className="tm-switch" data-testid="date-deadline">
          <input type="checkbox" role="switch" checked={kind === 'deadline'} onChange={(e) => setKind(e.target.checked)} />
          <span className="tm-switch-track" aria-hidden />
          <span className="tm-switch-text"><b>This is a deadline</b><span className="muted small">It has to happen by then. Otherwise the date is a target, and it can move.</span></span>
        </label>

        <div className="tm-month">
          <div className="tm-month-head">
            <Button variant="ghost" icon aria-label="Previous month" onClick={() => turn(-1)} data-testid="date-prev"><IconChevronLeft /></Button>
            <b aria-live="polite" data-testid="date-month">{monthName(month)}</b>
            <Button variant="ghost" icon aria-label="Next month" onClick={() => turn(1)} data-testid="date-next"><IconChevronRight /></Button>
          </div>
          <div className="tm-month-grid" role="group" aria-label={monthName(month)} ref={grid} onKeyDown={onKey}>
            {WEEKDAYS.map((w) => <span key={w} className="tm-weekday" aria-hidden>{w.slice(0, 2)}</span>)}
            {monthGrid(month).flat().map((d, i) => (d == null ? <span key={`x${i}`} aria-hidden /> : (
              <button key={d} type="button" data-day={d} tabIndex={d === tabDay ? 0 : -1}
                className={`tm-day${d === today ? ' is-today' : ''}${d === task.dueOn ? ' is-chosen' : ''}`}
                aria-label={`${fullDate(d)}${d === today ? ', today' : ''}${d === task.dueOn ? ', the date now' : ''}`} aria-pressed={d === task.dueOn}
                onFocus={() => setCursor(d)} onClick={() => pick(d)}>
                {Number(d.slice(8, 10))}
              </button>
            )))}
          </div>
        </div>

        <div className="tm-datesheet-foot">
          {task.dueOn ? <Button variant="ghost" onClick={() => pick(null)} data-testid="date-none">No date</Button> : <span className="muted small">No date yet.</span>}
        </div>
      </div>
    </Modal>
  );
}
