/**
 * Search, sort, group and filter for the dream list. On a laptop one wrapping toolbar; on a phone the search, two
 * selects side by side, and a Filters button that opens the filters in a dialog (chosen filters show as chips).
 */
import { useId, useState, type ReactNode } from 'react';
import { AREA_META, DREAM_AREAS, DREAM_TIMEFRAMES, TIMEFRAME_META } from '@shared/dreams';
import { Button, Modal } from '@/components/ui';
import { IconSearch, IconX } from '@/components/icons';
import { plural } from '@/lib/format';
import { useNarrow } from '@/features/dreamer/CareShared';
import { DEFAULT_VIEW, GROUP_LABELS, NO_AREA_LABEL, SHARING_LABELS, SORT_LABELS, STATUS_FILTER_LABELS, activeFilters, clearFilters, type DreamGroup, type DreamSort, type DreamView } from './dreamList';

function Select<T extends string>({ label, value, onChange, options, testId }: { label: string; value: T; onChange: (v: T) => void; options: [T, string][]; testId: string }) {
  const id = useId();
  return (
    <div className="field dd-ctl">
      <label htmlFor={id}>{label}</label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value as T)} data-testid={testId}>
        {options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
      </select>
    </div>
  );
}
const entries = <T extends string>(o: Record<T, string>) => Object.entries(o) as [T, string][];

export interface DreamListControlsProps {
  view: DreamView;
  onChange: (v: DreamView) => void;
  search: string;
  onSearch: (s: string) => void;
  /** The Sharing filter: only the dreamer, and only while private entries are shown. */
  canSeePrivate: boolean;
  /** The dreamer chose "Only me" in the Sharing filter while private entries are hidden: ask to show them. Without it the filter is left out while hidden (staff). */
  onAskPrivate?: () => void;
  /** How many dreams a view would show, for the dialog's "Show N dreams" button. */
  countFor: (v: DreamView) => number;
}

export function DreamListControls({ view, onChange, search, onSearch, canSeePrivate, onAskPrivate, countFor }: DreamListControlsProps) {
  const phone = useNarrow(759);
  const searchId = useId();
  const [open, setOpen] = useState(false);
  const set = <K extends keyof DreamView>(key: K) => (value: DreamView[K]) => onChange({ ...view, [key]: value });
  const chips = activeFilters(view, { canSeePrivate });

  const filterSelects = (v: DreamView, change: (next: DreamView) => void): ReactNode => (
    <>
      <Select label="Status" value={v.status} onChange={(x) => change({ ...v, status: x })} options={entries(STATUS_FILTER_LABELS)} testId="dream-filter-status" />
      <Select label="Timeframe" value={v.timeframe} onChange={(x) => change({ ...v, timeframe: x })} options={[['all', 'Any timeframe'], ...DREAM_TIMEFRAMES.map((t) => [t, TIMEFRAME_META[t].label] as [DreamView['timeframe'], string])]} testId="dream-filter-timeframe" />
      <Select label="Life area" value={v.area} onChange={(x) => change({ ...v, area: x })} options={[['all', 'Any life area'], ...DREAM_AREAS.map((a) => [a, AREA_META[a].label] as [DreamView['area'], string]), ['none', NO_AREA_LABEL]]} testId="dream-filter-area" />
      {canSeePrivate && <Select label="Sharing" value={v.sharing} onChange={(x) => change({ ...v, sharing: x })} options={entries(SHARING_LABELS)} testId="dream-filter-sharing" />}
      {/* Hidden mode: the filter stays where people look for it. Everything on screen is shared, so only "Only me" does anything: it asks for the password. */}
      {!canSeePrivate && onAskPrivate && (
        <Select label="Sharing" value="all" onChange={(x) => { if (x === 'private') { setOpen(false); onAskPrivate(); } }} options={[['all', 'All (Only-me dreams are hidden)'], ['private', 'Only me: show private first…']] as ['all' | 'private', string][]} testId="dream-filter-sharing" />
      )}
    </>
  );
  const searchField = (
    <div className="field dd-ctl dd-ctl-search">
      <label htmlFor={searchId}>Search dreams</label>
      <span className="dd-search">
        <IconSearch />
        <input id={searchId} type="search" value={search} onChange={(e) => onSearch(e.target.value)} placeholder="Title, description or life area" data-testid="dream-search" />
      </span>
    </div>
  );
  const sortGroup = (
    <>
      <Select<DreamSort> label="Sort by" value={view.sort} onChange={set('sort')} options={entries(SORT_LABELS)} testId="dream-sort" />
      <Select<DreamGroup> label="Group by" value={view.group} onChange={set('group')} options={entries(GROUP_LABELS)} testId="dream-group" />
    </>
  );

  if (!phone) return <div className="dd-controls" role="group" aria-label="Sort, group and filter dreams" data-testid="dream-controls">{searchField}{sortGroup}{filterSelects(view, onChange)}</div>;

  return (
    <div className="dd-controls dd-controls-phone" role="group" aria-label="Sort, group and filter dreams" data-testid="dream-controls">
      {searchField}
      <div className="dd-controls-pair">{sortGroup}</div>
      <div className="dd-filter-row">
        <Button variant="secondary" size="sm" onClick={() => setOpen(true)} data-testid="dream-filters-open">Filters{chips.length ? ` (${chips.length})` : ''}</Button>
        {chips.map((c) => (
          <button key={c.key} type="button" className="chip chip-button dd-filter-chip" aria-label={`Remove filter: ${c.label}`} onClick={() => onChange({ ...view, [c.key]: c.key === 'status' ? DEFAULT_VIEW.status : 'all' })} data-testid="dream-filter-chip">
            {c.label} <IconX />
          </button>
        ))}
      </div>
      {open && <FiltersDialog view={view} onApply={(v) => { onChange(v); setOpen(false); }} onClose={() => setOpen(false)} countFor={countFor} render={filterSelects} />}
    </div>
  );
}

/** The phone's filters. Choices apply when "Show N dreams" is pressed; closing any other way changes nothing. */
function FiltersDialog({ view, onApply, onClose, countFor, render }: { view: DreamView; onApply: (v: DreamView) => void; onClose: () => void; countFor: (v: DreamView) => number; render: (v: DreamView, change: (next: DreamView) => void) => ReactNode }) {
  const [draft, setDraft] = useState(view);
  const n = countFor(draft);
  return (
    <Modal
      open
      onClose={onClose}
      title="Filter dreams"
      footer={<><Button variant="secondary" onClick={() => setDraft(clearFilters(draft))} data-testid="dream-filters-clear-all">Clear all</Button><Button variant="primary" onClick={() => onApply(draft)} data-testid="dream-filters-apply">Show {plural(n, 'dream')}</Button></>}
    >
      <div className="stack dd-filters-dialog" data-testid="dream-filters-dialog">{render(draft, setDraft)}</div>
    </Modal>
  );
}
