/**
 * Sort, filter and group for the Dream Journal list. Pure functions over the list the server returned: the server
 * has already left out anything the viewer may not see, so nothing here is a privacy filter.
 */
import { AREA_META, DREAM_AREAS, DREAM_STATUSES, DREAM_TIMEFRAMES, STATUS_META, TIMEFRAME_META, timelineSortKey, type DreamArea, type DreamStatus, type DreamTimeframe } from '@shared/dreams';
import type { Dream } from '@shared/types';

export type DreamSort = 'timeline' | 'progress' | 'updated' | 'newest' | 'az';
export type DreamGroup = 'timeframe' | 'status' | 'area' | 'none';
export interface DreamView {
  sort: DreamSort;
  group: DreamGroup;
  /** 'current' = everything except let go (the default). */
  status: 'current' | DreamStatus | 'all';
  timeframe: DreamTimeframe | 'all';
  /** 'none' = dreams with no life area. */
  area: DreamArea | 'none' | 'all';
  sharing: 'all' | 'shared' | 'private';
}
export const DEFAULT_VIEW: DreamView = { sort: 'timeline', group: 'timeframe', status: 'current', timeframe: 'all', area: 'all', sharing: 'all' };

export const SORT_LABELS: Record<DreamSort, string> = {
  timeline: 'Timeline, soonest first',
  progress: 'Progress, furthest along first',
  updated: 'Recently updated',
  newest: 'Newest first',
  az: 'A to Z',
};
export const GROUP_LABELS: Record<DreamGroup, string> = { timeframe: 'Timeframe', status: 'Status', area: 'Life area', none: 'No groups' };
export const STATUS_FILTER_LABELS: Record<DreamView['status'], string> = {
  current: 'All current dreams',
  active: STATUS_META.active.label,
  achieved: STATUS_META.achieved.label,
  on_hold: STATUS_META.on_hold.label,
  let_go: STATUS_META.let_go.label,
  all: 'Everything',
};
export const SHARING_LABELS: Record<DreamView['sharing'], string> = { all: 'All', shared: 'Coach can see', private: 'Only me' };
export const NO_AREA_LABEL = 'No life area';

const SORTS = Object.keys(SORT_LABELS) as DreamSort[];
const GROUPS = Object.keys(GROUP_LABELS) as DreamGroup[];
const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T => (typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : fallback);

/** Anything unknown or damaged in storage falls back to the default for that field. */
export function parseView(raw: unknown): DreamView {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    sort: pick(o.sort, SORTS, DEFAULT_VIEW.sort),
    group: pick(o.group, GROUPS, DEFAULT_VIEW.group),
    status: pick(o.status, ['current', ...DREAM_STATUSES, 'all'], DEFAULT_VIEW.status),
    timeframe: pick(o.timeframe, [...DREAM_TIMEFRAMES, 'all'], DEFAULT_VIEW.timeframe),
    area: pick(o.area, [...DREAM_AREAS, 'none', 'all'], DEFAULT_VIEW.area),
    sharing: pick(o.sharing, ['all', 'shared', 'private'], DEFAULT_VIEW.sharing),
  };
}
// Typed by hand so this file also compiles where there is no DOM (it is unit-tested under node).
const storage = () => (globalThis as { localStorage?: { getItem(k: string): string | null; setItem(k: string, v: string): void } }).localStorage;
/** The choice remembered on this device. It holds no dream content. */
export function loadView(storageKey: string): DreamView {
  try { return parseView(JSON.parse(storage()?.getItem(storageKey) ?? 'null')); } catch { return { ...DEFAULT_VIEW }; }
}
export function saveView(storageKey: string, view: DreamView): void {
  try { storage()?.setItem(storageKey, JSON.stringify({ v: 1, ...view })); } catch { /* not remembered */ }
}

/** The filters that are not at their default, for the chips and the count on the phone's Filters button. */
export function activeFilters(view: DreamView, opts: { canSeePrivate: boolean }): { key: 'status' | 'timeframe' | 'area' | 'sharing'; label: string }[] {
  const out: { key: 'status' | 'timeframe' | 'area' | 'sharing'; label: string }[] = [];
  if (view.status !== DEFAULT_VIEW.status) out.push({ key: 'status', label: STATUS_FILTER_LABELS[view.status] });
  if (view.timeframe !== 'all') out.push({ key: 'timeframe', label: TIMEFRAME_META[view.timeframe].label });
  if (view.area !== 'all') out.push({ key: 'area', label: view.area === 'none' ? NO_AREA_LABEL : AREA_META[view.area].label });
  if (opts.canSeePrivate && view.sharing !== 'all') out.push({ key: 'sharing', label: SHARING_LABELS[view.sharing] });
  return out;
}
export const clearFilters = (view: DreamView): DreamView => ({ ...view, status: DEFAULT_VIEW.status, timeframe: 'all', area: 'all', sharing: 'all' });

const byTitle = (a: Dream, b: Dream) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }) || a.id - b.id;
const SORTERS: Record<DreamSort, (a: Dream, b: Dream) => number> = {
  timeline: (a, b) => timelineSortKey(a).localeCompare(timelineSortKey(b)),
  progress: (a, b) => (b.progress ?? -1) - (a.progress ?? -1),
  updated: (a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt),
  newest: (a, b) => b.createdAt.localeCompare(a.createdAt),
  az: () => 0,
};

export function matchesView(d: Dream, view: DreamView, search: string, opts: { canSeePrivate: boolean }): boolean {
  if (view.status === 'current' ? d.status === 'let_go' : view.status !== 'all' && d.status !== view.status) return false;
  if (view.timeframe !== 'all' && d.timeframe !== view.timeframe) return false;
  if (view.area !== 'all' && (view.area === 'none' ? d.lifeArea != null : d.lifeArea !== view.area)) return false;
  if (opts.canSeePrivate && view.sharing !== 'all' && d.isPrivate !== (view.sharing === 'private')) return false;
  const q = search.trim().toLowerCase();
  if (!q) return true;
  return [d.title, d.description, d.lifeArea ? AREA_META[d.lifeArea].label : ''].some((s) => s.toLowerCase().includes(q));
}

export interface DreamGroupResult { key: string; label: string; dreams: Dream[] }

export function applyView(dreams: Dream[], view: DreamView, search: string, opts: { canSeePrivate: boolean }): DreamGroupResult[] {
  // The timeline sort keeps the server's order on a tie (sort is stable), so the Journal lists dreams exactly as every
  // other view does (DREAM_ORDER: then the order they were added); the other sorts fall back to the title.
  const tie = view.sort === 'timeline' ? () => 0 : byTitle;
  const shown = dreams.filter((d) => matchesView(d, view, search, opts)).sort((a, b) => SORTERS[view.sort](a, b) || tie(a, b));
  if (!shown.length) return [];
  if (view.group === 'none') return [{ key: 'all', label: '', dreams: shown }];
  const order: { key: string; label: string }[] =
    view.group === 'timeframe' ? DREAM_TIMEFRAMES.map((t) => ({ key: t, label: TIMEFRAME_META[t].label }))
    : view.group === 'status' ? DREAM_STATUSES.map((s) => ({ key: s, label: STATUS_META[s].label }))
    : [...DREAM_AREAS.map((a) => ({ key: a as string, label: AREA_META[a].label })).sort((a, b) => a.label.localeCompare(b.label)), { key: 'none', label: NO_AREA_LABEL }];
  const keyOf = (d: Dream) => (view.group === 'timeframe' ? d.timeframe : view.group === 'status' ? d.status : d.lifeArea ?? 'none');
  return order.map((g) => ({ ...g, dreams: shown.filter((d) => keyOf(d) === g.key) })).filter((g) => g.dreams.length > 0);
}

/** Dreams for a picker: focus dreams first, then the rest; let-go ones left out unless `keepId` is one of them. */
export function pickerGroups<T extends { id: number; isFocus?: boolean; status?: DreamStatus }>(dreams: T[], keepId?: number | null): { focus: T[]; other: T[] } {
  const usable = dreams.filter((d) => d.status !== 'let_go' || d.id === keepId);
  return { focus: usable.filter((d) => d.isFocus), other: usable.filter((d) => !d.isFocus) };
}

/** What a dream picker or a tag needs to know about a dream. A whole `Dream` fits. */
export type DreamRef = Pick<Dream, 'id' | 'title'> & Partial<Pick<Dream, 'isFocus' | 'status' | 'isPrivate'>>;
