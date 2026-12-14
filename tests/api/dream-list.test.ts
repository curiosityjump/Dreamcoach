/** Unit tests (no server) for the Dream Journal's sort / filter / group logic and its remembered view. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Dream } from '../../shared/types';
import { DEFAULT_VIEW, activeFilters, applyView, clearFilters, parseView, pickerGroups, type DreamView } from '../../client/features/dreams/dreamList';

let nextId = 1;
function dream(p: Partial<Dream> & { title: string }): Dream {
  const id = nextId++;
  return {
    id, dreamerId: 1, description: '', horizon: null, targetMonth: null, timeframe: 'someday', lifeArea: null, status: 'active', isFocus: false, isPrivate: false,
    progress: null, progressAt: null, previousProgress: null, achievedAt: null, createdAt: `2026-01-${String(id).padStart(2, '0')}T00:00:00.000Z`, updatedAt: '2026-01-01T00:00:00.000Z',
    lastActivityAt: `2026-02-${String(id).padStart(2, '0')}T00:00:00.000Z`, activeActions: 0, createdBy: null, ...p,
  };
}
const dreams: Dream[] = [
  dream({ title: 'banana bread stall', timeframe: 'years_1_3', horizon: 'years_1_3', progress: 10, lifeArea: 'work' }),
  dream({ title: 'Alps hike', timeframe: 'within_year', targetMonth: '2026-09', progress: 80, lifeArea: 'adventure', isFocus: true }),
  dream({ title: 'Cello lessons', timeframe: 'within_year', horizon: 'within_year', progress: null, status: 'on_hold' }),
  dream({ title: 'Diary of my own', timeframe: 'someday', progress: 100, status: 'achieved', achievedAt: '2026-03-01T00:00:00.000Z', isPrivate: true, description: 'A quiet secret' }),
  dream({ title: 'Estate agent', timeframe: 'years_5_plus', horizon: 'years_5_plus', progress: 5, status: 'let_go', lifeArea: 'money' }),
];
const all = { canSeePrivate: true };
const titles = (view: Partial<DreamView>, search = '', opts = all) => applyView(dreams, { ...DEFAULT_VIEW, group: 'none', status: 'all', ...view }, search, opts).flatMap((g) => g.dreams.map((d) => d.title));

test('default view: grouped by timeframe in order, let-go dreams left out, soonest first', () => {
  const groups = applyView(dreams, DEFAULT_VIEW, '', all);
  assert.deepEqual(groups.map((g) => g.label), ['Within a year', '1–3 years', 'Someday']);
  assert.deepEqual(groups[0]!.dreams.map((d) => d.title), ['Alps hike', 'Cello lessons']); // a month sorts before a rough timeframe
});

test('"During the program" is the shortest timeframe: its own group, first, and first in the timeline sort', () => {
  const withProgram = [...dreams, dream({ title: 'Zine every month of the program', timeframe: 'during_program', horizon: 'during_program' })];
  const groups = applyView(withProgram, DEFAULT_VIEW, '', all);
  assert.deepEqual(groups.map((g) => g.label), ['During the program', 'Within a year', '1–3 years', 'Someday']);
  assert.equal(applyView(withProgram, { ...DEFAULT_VIEW, group: 'none' }, '', all)[0]!.dreams[0]!.title, 'Zine every month of the program');
  assert.deepEqual(applyView(withProgram, { ...DEFAULT_VIEW, timeframe: 'during_program' }, '', all).flatMap((g) => g.dreams.map((d) => d.title)), ['Zine every month of the program']);
  assert.equal(parseView({ timeframe: 'during_program' }).timeframe, 'during_program');
  assert.deepEqual(activeFilters({ ...DEFAULT_VIEW, timeframe: 'during_program' }, all).map((f) => f.label), ['During the program']);
  assert.equal(DEFAULT_VIEW.sort, 'timeline', 'shortest term first by default');
});

test('the timeline sort keeps the server’s order on a tie, as every other view lists dreams', () => {
  const zebra = dream({ title: 'Zebra rescue volunteer', timeframe: 'years_1_3', horizon: 'years_1_3' });
  const apple = dream({ title: 'Apple orchard', timeframe: 'years_1_3', horizon: 'years_1_3' });
  // The server sends them in the order they were added (zebra first), not A to Z.
  assert.deepEqual(applyView([zebra, apple], { ...DEFAULT_VIEW, group: 'none', status: 'all' }, '', all)[0]!.dreams.map((d) => d.title), ['Zebra rescue volunteer', 'Apple orchard']);
});

test('every sort', () => {
  assert.deepEqual(titles({ sort: 'az' }), ['Alps hike', 'banana bread stall', 'Cello lessons', 'Diary of my own', 'Estate agent']);
  assert.deepEqual(titles({ sort: 'progress' }), ['Diary of my own', 'Alps hike', 'banana bread stall', 'Estate agent', 'Cello lessons']);
  assert.deepEqual(titles({ sort: 'updated' }), ['Estate agent', 'Diary of my own', 'Cello lessons', 'Alps hike', 'banana bread stall']);
  assert.deepEqual(titles({ sort: 'newest' }), ['Estate agent', 'Diary of my own', 'Cello lessons', 'Alps hike', 'banana bread stall']);
  assert.deepEqual(titles({ sort: 'timeline' }), ['Alps hike', 'Cello lessons', 'banana bread stall', 'Estate agent', 'Diary of my own']);
});

test('every group, in its own order, without empty groups', () => {
  const labels = (group: DreamView['group']) => applyView(dreams, { ...DEFAULT_VIEW, group, status: 'all' }, '', all).map((g) => `${g.label}:${g.dreams.length}`);
  assert.deepEqual(labels('status'), ['Active:2', 'Living it:1', 'On hold:1', 'Let go:1']);
  assert.deepEqual(labels('area'), ['Money & home:1', 'Travel & adventure:1', 'Work & career:1', 'No life area:2']);
  assert.deepEqual(labels('timeframe'), ['Within a year:2', '1–3 years:1', '5+ years or lifetime:1', 'Someday:1']);
  assert.deepEqual(labels('none'), [':5']);
});

test('every filter, and search over title, description and life area', () => {
  assert.deepEqual(titles({ status: 'current', sort: 'az' }), ['Alps hike', 'banana bread stall', 'Cello lessons', 'Diary of my own']);
  assert.deepEqual(titles({ status: 'on_hold' }), ['Cello lessons']);
  assert.deepEqual(titles({ status: 'achieved' }), ['Diary of my own']);
  assert.deepEqual(titles({ timeframe: 'within_year', sort: 'az' }), ['Alps hike', 'Cello lessons']);
  assert.deepEqual(titles({ area: 'money' }), ['Estate agent']);
  assert.deepEqual(titles({ area: 'none', sort: 'az' }), ['Cello lessons', 'Diary of my own']);
  assert.deepEqual(titles({ sharing: 'private' }), ['Diary of my own']);
  assert.equal(titles({ sharing: 'shared' }).length, 4);
  assert.deepEqual(titles({}, 'SECRET'), ['Diary of my own']);
  assert.deepEqual(titles({}, 'travel'), ['Alps hike']);
  assert.deepEqual(titles({}, ' alps '), ['Alps hike']);
});

test('the sharing filter is ignored, and kept, when private entries cannot be seen', () => {
  const hidden = { canSeePrivate: false };
  assert.equal(titles({ sharing: 'private' }, '', hidden).length, 5);
  assert.deepEqual(activeFilters({ ...DEFAULT_VIEW, sharing: 'private' }, hidden), []);
  assert.deepEqual(activeFilters({ ...DEFAULT_VIEW, sharing: 'private', status: 'on_hold' }, all).map((f) => f.label), ['On hold', 'Only me']);
  assert.deepEqual(clearFilters({ ...DEFAULT_VIEW, sort: 'az', group: 'status', sharing: 'private', area: 'money', timeframe: 'someday', status: 'all' }), { ...DEFAULT_VIEW, sort: 'az', group: 'status' });
});

test('a damaged remembered view falls back field by field', () => {
  assert.deepEqual(parseView(null), DEFAULT_VIEW);
  assert.deepEqual(parseView('nonsense'), DEFAULT_VIEW);
  assert.deepEqual(parseView({ v: 1, sort: 'az', group: 'sideways', status: 42, timeframe: 'someday', area: 'none', sharing: 'everyone' }), { ...DEFAULT_VIEW, sort: 'az', timeframe: 'someday', area: 'none' });
});

test('pickers: focus dreams first, let-go dreams only when already chosen', () => {
  const g = pickerGroups(dreams);
  assert.deepEqual(g.focus.map((d) => d.title), ['Alps hike']);
  assert.ok(!g.other.some((d) => d.title === 'Estate agent'));
  assert.ok(pickerGroups(dreams, dreams[4]!.id).other.some((d) => d.title === 'Estate agent'));
});
