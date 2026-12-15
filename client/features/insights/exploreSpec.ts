/**
 * What Explore offers, in plain words: each analysis Ask the data can run (shared/explore.ts), grouped by topic, with
 * a one-line description and the small form that sets it up. A field writes straight into the analysis's own
 * settings (the same names the AI's look-ups use), so "Open in Explore" can show an AI look-up exactly as it ran.
 */
import type { ExploreCatalog, ExploreInput, ExploreTool } from '@shared/explore';

export interface Option { value: string | number; label: string }
type Options = Option[] | ((cat: ExploreCatalog, input: ExploreInput) => Option[]);

interface Base {
  /** Where the value goes in the settings, with dots for nesting ("period.kind"). */
  key: string;
  label: string;
  hint?: string;
  required?: boolean;
  /** Shown only when this is true. A hidden field's value is dropped when the form changes (changeSetting). */
  when?: (input: ExploreInput) => boolean;
  /** Settings that no longer make sense once this one changes (another group's session, say): cleared with it. */
  resets?: string[];
}
export type FieldSpec =
  | (Base & { kind: 'measure' })
  | (Base & { kind: 'select'; options: Options; numeric?: boolean; any?: string })
  | (Base & { kind: 'choice'; options: Option[] })
  | (Base & { kind: 'multi'; options: Options; min?: number; max: number })
  | (Base & { kind: 'check'; defaultValue?: boolean })
  | (Base & { kind: 'number'; min: number; max: number; placeholder?: string })
  | (Base & { kind: 'text'; placeholder?: string })
  | (Base & { kind: 'date' })
  | (Base & { kind: 'months'; to: string })
  | (Base & { kind: 'dates'; to: string; presets?: boolean })
  | (Base & { kind: 'cohort' })
  | (Base & { kind: 'source' });

export interface AnalysisSpec { tool: ExploreTool; topic: string; name: string; about: string; fields: FieldSpec[]; defaults: ExploreInput }

/* ---------- Option lists from the catalog ---------- */

export const people = (c: ExploreCatalog): Option[] => c.people.map((p) => ({ value: p.dreamerId, label: p.coach ? `${p.name} (${p.coach})` : p.name }));
const orgs = (c: ExploreCatalog): Option[] => c.orgs.map((o) => ({ value: o.id, label: o.name }));
const groups = (c: ExploreCatalog): Option[] => c.groups.map((g) => ({ value: g.id, label: g.name }));
const coaches = (c: ExploreCatalog): Option[] => c.coaches.map((m) => ({ value: m.id, label: m.name }));
const team = (c: ExploreCatalog): Option[] => c.team.map((m) => ({ value: m.id, label: m.name }));
const surveys = (c: ExploreCatalog): Option[] => c.surveys.map((s) => ({ value: s.id, label: s.sentOn ? `${s.title} (sent ${s.sentOn})` : s.title }));
const kpis = (c: ExploreCatalog): Option[] => c.kpis.map((k) => ({ value: k.id, label: `${k.name} · ${k.owner}` }));
const projects = (c: ExploreCatalog): Option[] => c.projects.map((p) => ({ value: p.id, label: p.archived ? `${p.name} (archived)` : p.name }));
const reviews = (c: ExploreCatalog): Option[] => c.kpiReviews.map((r) => ({ value: r.id, label: `${r.person}, ${r.on}` }));
const sessionsOf = (c: ExploreCatalog, input: ExploreInput): Option[] => (c.groups.find((g) => g.id === input.group_id)?.sessions ?? []).map((s) => ({ value: s.id, label: `${s.title} (${s.day})` }));
const ACTIVITY: Record<string, string> = { coaching_sessions: 'One-on-ones (completed)', self_check_ins: 'Self check-ins', actions_completed: 'Intention items done', group_sessions_attended: 'Group sessions attended', any_check_in_or_session: 'Any check-in or session' };
const activity = (c: ExploreCatalog): Option[] => c.activityKinds.map((k) => ({ value: k, label: ACTIVITY[k] ?? k }));

const period = (input: ExploreInput) => (input.period as { kind?: string } | undefined)?.kind;

/* ---------- The analyses ---------- */

export const TOPICS = ['People & measures', 'Coaching', 'KPIs', 'Groups', 'Surveys', 'Dreams', 'Dream Credits', 'Team projects'] as const;

export const ANALYSES: AnalysisSpec[] = [
  {
    tool: 'summarize_measure', topic: 'People & measures', name: 'A measure today',
    about: 'Average, middle value and range of one measure, using each person’s latest value.',
    defaults: { measure: 'care_average' },
    fields: [
      { kind: 'measure', key: 'measure', label: 'Measure', required: true },
      { kind: 'cohort', key: 'cohort', label: 'Who' },
      { kind: 'date', key: 'as_of', label: 'As it was on', hint: 'Leave empty for today.' },
      { kind: 'date', key: 'from', label: 'Ignore values before' },
      { kind: 'source', key: 'source', label: 'Values from' },
    ],
  },
  {
    tool: 'measure_change', topic: 'People & measures', name: 'How a measure changed',
    about: 'The same people at the start and at the end: the average change, and who went up or down.',
    defaults: { measure: 'care_average', period: { kind: 'first_to_last' } },
    fields: [
      { kind: 'measure', key: 'measure', label: 'Measure', required: true },
      { kind: 'choice', key: 'period.kind', label: 'From and to', required: true, options: [{ value: 'first_to_last', label: 'First to latest' }, { value: 'group_start_to_finish', label: 'A group, start to finish' }, { value: 'between_dates', label: 'Between two days' }] },
      { kind: 'dates', key: 'period.from', to: 'period.to', label: 'Between', presets: true, required: true, when: (i) => period(i) === 'between_dates' },
      { kind: 'dates', key: 'period.from', to: 'period.to', label: 'Only values between', hint: 'Optional.', when: (i) => period(i) === 'first_to_last' },
      { kind: 'cohort', key: 'cohort', label: 'Who', hint: 'For a group start to finish, choose the group here.' },
      { kind: 'check', key: 'include_people', label: 'List each person' },
      { kind: 'source', key: 'source', label: 'Values from' },
    ],
  },
  {
    tool: 'measure_over_time', topic: 'People & measures', name: 'A measure over time',
    about: 'Month by month, or session by session for a group, with how many people are behind each point.',
    defaults: { measure: 'care_average', by: 'month' },
    fields: [
      { kind: 'measure', key: 'measure', label: 'Measure', required: true },
      { kind: 'choice', key: 'by', label: 'Step', required: true, options: [{ value: 'month', label: 'Each month' }, { value: 'group_session', label: 'Each group session' }] },
      { kind: 'cohort', key: 'cohort', label: 'Who', hint: 'For each group session, choose the group here.' },
      { kind: 'dates', key: 'from', to: 'to', label: 'Dates', presets: true },
      { kind: 'source', key: 'source', label: 'Values from' },
    ],
  },
  {
    tool: 'compare_cohorts', topic: 'People & measures', name: 'Compare orgs, groups or coaches',
    about: 'One measure side by side for every org, group or coach.',
    defaults: { measure: 'care_average', by: 'org', mode: 'latest' },
    fields: [
      { kind: 'measure', key: 'measure', label: 'Measure', required: true },
      { kind: 'choice', key: 'by', label: 'Side by side', required: true, options: [{ value: 'org', label: 'Orgs' }, { value: 'group', label: 'Groups' }, { value: 'coach', label: 'Coaches' }] },
      { kind: 'choice', key: 'mode', label: 'Show', options: [{ value: 'latest', label: 'Latest values' }, { value: 'change_first_to_last', label: 'Change, first to latest' }] },
      { kind: 'select', key: 'coach_basis', label: 'A coach’s dreamers are', any: 'Those assigned to them now', options: [{ value: 'sessions_run', label: 'Those they ran one-on-ones with' }], when: (i) => i.by === 'coach' },
      { kind: 'check', key: 'active_only', label: 'Only dreamers active now' },
      { kind: 'multi', key: 'exclude_dreamer_ids', label: 'Leave out', options: people, max: 20 },
      { kind: 'date', key: 'joined_on_or_after', label: 'Joined on or after' },
      { kind: 'date', key: 'joined_before', label: 'Joined before' },
      { kind: 'source', key: 'source', label: 'Values from' },
    ],
  },
  {
    tool: 'person_overview', topic: 'People & measures', name: 'One dreamer at a glance',
    about: 'Sessions, groups, surveys and the first and latest value of every measure, for one person.',
    defaults: {},
    fields: [{ kind: 'select', key: 'dreamer_id', label: 'Dreamer', options: people, numeric: true, required: true }],
  },
  {
    tool: 'person_measure_history', topic: 'People & measures', name: 'One dreamer’s measure, step by step',
    about: 'Every shared value of one measure for one person, with where it came from.',
    defaults: { measure: 'care_average' },
    fields: [
      { kind: 'select', key: 'dreamer_id', label: 'Dreamer', options: people, numeric: true, required: true },
      { kind: 'measure', key: 'measure', label: 'Measure', required: true },
      { kind: 'dates', key: 'from', to: 'to', label: 'Dates', presets: true },
      { kind: 'source', key: 'source', label: 'Values from' },
    ],
  },
  {
    tool: 'coach_activity', topic: 'Coaching', name: 'What each coach did',
    about: 'One-on-ones run, dreamers seen, dreamers coached now, who has not been seen lately, and group sessions.',
    defaults: {},
    fields: [
      { kind: 'select', key: 'coach_id', label: 'Coach', options: team, numeric: true, any: 'Every coach' },
      { kind: 'dates', key: 'from', to: 'to', label: 'Dates', presets: true, hint: 'Leave empty for the last 90 days.' },
      { kind: 'number', key: 'not_seen_days', label: 'Not seen in (days)', min: 1, max: 365, placeholder: '30' },
    ],
  },
  {
    tool: 'count_activity', topic: 'Coaching', name: 'Count what happened',
    about: 'One-on-ones, self check-ins, intention items done or group sessions attended, in total and by month.',
    defaults: { kind: 'coaching_sessions' },
    fields: [
      { kind: 'select', key: 'kind', label: 'Count', options: activity, required: true },
      { kind: 'cohort', key: 'cohort', label: 'Who' },
      { kind: 'dates', key: 'from', to: 'to', label: 'Dates', presets: true },
    ],
  },
  {
    tool: 'kpi_overview', topic: 'KPIs', name: 'How the KPIs are doing',
    about: 'Every KPI with its latest value, target and trend, and how many are on target.',
    defaults: {},
    fields: [
      { kind: 'multi', key: 'owner_ids', label: 'Whose KPIs', options: team, max: 20, hint: 'Leave empty for everyone.' },
      { kind: 'select', key: 'owner_id', label: 'One person’s KPIs', options: team, numeric: true, any: 'Anyone', when: (i) => i.owner_id != null },
      { kind: 'select', key: 'status', label: 'Only', any: 'Every KPI', options: [{ value: 'on_target', label: 'On target' }, { value: 'off_target', label: 'Off target' }, { value: 'no_target', label: 'No target set' }, { value: 'no_data', label: 'No value yet' }] },
      { kind: 'dates', key: 'from', to: 'to', label: 'Period for the change', presets: true },
    ],
  },
  {
    tool: 'kpi_values', topic: 'KPIs', name: 'One KPI’s values',
    about: 'Every value of one KPI with its date, and how many met the target.',
    defaults: {},
    fields: [
      { kind: 'select', key: 'kpi_id', label: 'KPI', options: kpis, numeric: true, required: true },
      { kind: 'dates', key: 'from', to: 'to', label: 'Dates', presets: true },
      { kind: 'check', key: 'sets_beside_the_app', label: 'Set beside first one-on-ones in the app (days-to-first-session KPIs)' },
    ],
  },
  {
    tool: 'kpi_reviews', topic: 'KPIs', name: 'KPI reviews',
    about: 'Reviews as the review page shows them: values before and after, comments and commitments. Never private notes.',
    defaults: {},
    fields: [
      { kind: 'select', key: 'person_id', label: 'Reviews of', options: team, numeric: true, any: 'Anyone' },
      { kind: 'select', key: 'review_id', label: 'One review', options: reviews, numeric: true, any: 'Any review' },
      { kind: 'check', key: 'latest_only', label: 'Only the most recent' },
      { kind: 'dates', key: 'from', to: 'to', label: 'Dates', presets: true },
    ],
  },
  {
    tool: 'groups_overview', topic: 'Groups', name: 'Groups at a glance',
    about: 'Members, sessions held, attendance and wrap-up ratings, for every group or one.',
    defaults: {},
    fields: [{ kind: 'select', key: 'group_id', label: 'Group', options: groups, numeric: true, any: 'Every group' }],
  },
  {
    tool: 'group_session_feedback', topic: 'Groups', name: 'A group’s ratings and comments',
    about: 'Ratings, comments and poll answers for a group’s sessions, as the session page shows them.',
    defaults: {},
    fields: [
      { kind: 'select', key: 'group_id', label: 'Group', options: groups, numeric: true, required: true, resets: ['session_id'] },
      { kind: 'select', key: 'session_id', label: 'Session', options: sessionsOf, numeric: true, any: 'The latest 12 sessions', when: (i) => i.group_id != null },
    ],
  },
  {
    tool: 'survey_results', topic: 'Surveys', name: 'Survey results',
    about: 'For each question of one survey: how many answered, and the average or the count per choice.',
    defaults: {},
    fields: [
      { kind: 'select', key: 'survey_id', label: 'Survey', options: surveys, numeric: true, required: true },
      { kind: 'select', key: 'org_id', label: 'Org', options: orgs, numeric: true, any: 'Every org' },
    ],
  },
  {
    tool: 'compare_surveys', topic: 'Surveys', name: 'Compare surveys, before and after',
    about: 'Two to six surveys on the questions they ask the same way.',
    defaults: {},
    fields: [
      { kind: 'multi', key: 'survey_ids', label: 'Surveys to compare', hint: 'Compared in the order they were sent, whatever order you add them in.', options: surveys, min: 2, max: 6, required: true },
      { kind: 'check', key: 'matched', label: 'Only people who answered all of them', defaultValue: true },
      { kind: 'select', key: 'org_id', label: 'Org', options: orgs, numeric: true, any: 'Every org' },
    ],
  },
  {
    tool: 'survey_response_rates', topic: 'Surveys', name: 'Survey response rates',
    about: 'How many people each survey went to and how many answered, overall and per org.',
    defaults: {},
    fields: [{ kind: 'select', key: 'survey_id', label: 'Survey', options: surveys, numeric: true, any: 'Every sent survey' }],
  },
  {
    tool: 'dream_timelines', topic: 'Dreams', name: 'Dream timelines',
    about: 'Every shared dream with its target month or rough timeframe and its latest progress. Never Only-me dreams.',
    defaults: {},
    fields: [
      { kind: 'cohort', key: 'cohort', label: 'Whose dreams' },
      { kind: 'months', key: 'from_month', to: 'to_month', label: 'Target month between' },
      { kind: 'check', key: 'focus_only', label: 'Only focus dreams' },
    ],
  },
  {
    tool: 'dream_credits', topic: 'Dream Credits', name: 'Dream Credits',
    about: 'Balances, months earned or missed and why, requests and when credits stop being usable. People whose credits are off and people who dropped are included and labelled.',
    defaults: {},
    fields: [
      { kind: 'select', key: 'who', label: 'Who', any: 'Everyone with a program record', options: [{ value: 'credits_on', label: 'Credits on' }, { value: 'credits_off', label: 'Credits turned off' }, { value: 'never_on', label: 'Never in Dream Credits' }, { value: 'dropped', label: 'Dropped' }] },
      { kind: 'select', key: 'dreamer_id', label: 'One dreamer', options: people, numeric: true, any: 'Everyone', hint: 'One person shows every month with why it did or did not earn.' },
      { kind: 'select', key: 'coach_id', label: 'One coach’s dreamers', options: coaches, numeric: true, any: 'Every coach' },
    ],
  },
  {
    tool: 'team_workload', topic: 'Team projects', name: 'Workload per person',
    about: 'Open tasks, missed deadlines, targets passed and work done, for each person on the team.',
    defaults: {},
    fields: [
      { kind: 'select', key: 'project_id', label: 'Project', options: projects, numeric: true, any: 'Every project' },
      { kind: 'dates', key: 'from', to: 'to', label: 'Done between', presets: true, hint: 'Leave empty for the last 30 days.' },
    ],
  },
  {
    tool: 'projects_overview', topic: 'Team projects', name: 'Projects at a glance',
    about: 'Every project: open and done tasks, missed deadlines, targets passed and what is due soon.',
    defaults: {},
    fields: [{ kind: 'check', key: 'include_archived', label: 'Include archived projects' }],
  },
  {
    tool: 'project_tasks', topic: 'Team projects', name: 'Find tasks',
    about: 'Tasks that match what you choose, with who has them, dates, importance and steps.',
    defaults: {},
    fields: [
      { kind: 'select', key: 'project_id', label: 'Project', options: projects, numeric: true, any: 'Every project' },
      { kind: 'select', key: 'assignee_id', label: 'With', options: team, numeric: true, any: 'Anyone', when: (i) => !i.unassigned },
      { kind: 'check', key: 'unassigned', label: 'Only tasks with no one assigned' },
      { kind: 'select', key: 'state', label: 'State', any: 'Open', options: [{ value: 'done', label: 'Done' }, { value: 'all', label: 'Open and done' }] },
      { kind: 'select', key: 'due', label: 'Date', any: 'Any', options: [{ value: 'missed_deadline', label: 'Missed deadline' }, { value: 'passed_target', label: 'Target passed (ready when you are)' }, { value: 'ahead', label: 'Today or later' }, { value: 'no_date', label: 'No date' }] },
      { kind: 'select', key: 'date_kind', label: 'Kind of date', any: 'Targets and deadlines', options: [{ value: 'target', label: 'Targets only' }, { value: 'deadline', label: 'Deadlines only' }] },
      { kind: 'number', key: 'within_days', label: 'Dated in the next (days)', min: 1, max: 366 },
      { kind: 'dates', key: 'due_from', to: 'due_to', label: 'Dated between' },
      { kind: 'dates', key: 'done_from', to: 'done_to', label: 'Done between', presets: true, hint: 'Done tasks only.' },
      { kind: 'select', key: 'importance_at_least', label: 'Importance', any: 'Any', options: [{ value: 'normal', label: 'Normal or higher' }, { value: 'important', label: 'Important or critical' }, { value: 'critical', label: 'Critical' }] },
      { kind: 'text', key: 'column', label: 'Column', placeholder: 'For example, In progress' },
      { kind: 'text', key: 'label', label: 'Label' },
      { kind: 'check', key: 'include_archived', label: 'Include archived projects' },
    ],
  },
];

export const analysisFor = (tool: string | null | undefined) => ANALYSES.find((a) => a.tool === tool) ?? null;

/* ---------- Reading and writing settings by path ---------- */

export function getAt(input: ExploreInput, key: string): unknown {
  let v: unknown = input;
  for (const k of key.split('.')) v = v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined;
  return v;
}

const isEmpty = (v: unknown) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0) || (typeof v === 'object' && !Array.isArray(v) && Object.keys(v as object).length === 0);

/** A copy with one value set; an empty value removes the key (and an object left empty by it). */
export function setAt(input: ExploreInput, key: string, value: unknown): ExploreInput {
  const [head, ...rest] = key.split('.');
  const out: ExploreInput = { ...input };
  if (!rest.length) {
    if (isEmpty(value)) delete out[head!]; else out[head!] = value;
    return out;
  }
  const inner = out[head!] && typeof out[head!] === 'object' && !Array.isArray(out[head!]) ? out[head!] as ExploreInput : {};
  const next = setAt(inner, rest.join('.'), value);
  if (isEmpty(next)) delete out[head!]; else out[head!] = next;
  return out;
}

export const COHORT_KEYS = ['org_id', 'group_id', 'coach_id', 'coach_basis', 'dreamer_id', 'exclude_dreamer_ids', 'active_only', 'joined_on_or_after', 'joined_before'];

/** The fields the form shows for these settings. */
export const visibleFields = (spec: AnalysisSpec, input: ExploreInput) => spec.fields.filter((f) => !f.when || f.when(input));

/** Every setting a field writes. */
function keysOf(f: FieldSpec): string[] {
  if (f.kind === 'dates' || f.kind === 'months') return [f.key, f.to];
  if (f.kind === 'cohort') return COHORT_KEYS.map((k) => `${f.key}.${k}`);
  return [f.key];
}

/**
 * One change on the form. Settings it makes meaningless go with it: those the field names in `resets`, and the
 * values of fields the change hides (a hidden "With" person behind "Only tasks with no one assigned" would otherwise
 * still filter the results with nothing on screen to say so).
 */
export function changeSetting(spec: AnalysisSpec, input: ExploreInput, key: string, value: unknown): ExploreInput {
  const field = spec.fields.find((f) => f.key === key);
  let out = setAt(input, key, value);
  if (field?.resets && JSON.stringify(getAt(input, key)) !== JSON.stringify(value)) for (const k of field.resets) out = setAt(out, k, undefined);
  const shown = new Set(visibleFields(spec, out).flatMap(keysOf));
  const wasShown = new Set(visibleFields(spec, input).flatMap(keysOf));
  for (const f of spec.fields) for (const k of keysOf(f)) if (wasShown.has(k) && !shown.has(k)) out = setAt(out, k, undefined);
  return out;
}

/** Plain names for settings an AI look-up can set that have no field of their own on the form. */
const SETTING_LABELS: Record<string, string> = {
  importance: 'Importance (exactly)', limit: 'At most', column: 'Column', label: 'Label', as_of: 'As it was on', from: 'From', to: 'To',
  owner_id: 'Whose KPIs', coach_basis: 'A coach’s dreamers are', matched: 'Only people who answered all', include_people: 'List each person',
};
/** A setting's name for a person: its own label, or its name in plain words ("due_from" → "Due from"). */
export function settingLabel(path: string): string {
  const last = path.split('.').at(-1) ?? path;
  const known = SETTING_LABELS[last];
  if (known) return known;
  const words = last.replace(/_ids?$/, '').replace(/_/g, ' ').trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : path;
}

const plainValue = (v: unknown): string => (Array.isArray(v) ? v.map(plainValue).join(', ') : typeof v === 'boolean' ? (v ? 'yes' : 'no') : typeof v === 'string' ? v.replace(/_/g, ' ') : typeof v === 'number' ? String(v) : JSON.stringify(v));

/** A setting the form does not show, in words: its field's label and choice when it has one, else plain words. */
export function describeSetting(spec: AnalysisSpec, cat: ExploreCatalog, input: ExploreInput, path: string, value: unknown): { label: string; value: string } {
  const f = spec.fields.find((x) => x.key === path);
  if (f && (f.kind === 'select' || f.kind === 'multi' || f.kind === 'choice')) {
    const opts = typeof f.options === 'function' ? f.options(cat, input) : f.options;
    const name = (v: unknown) => opts.find((o) => String(o.value) === String(v))?.label ?? plainValue(v);
    return { label: f.label, value: Array.isArray(value) ? value.map(name).join(', ') : name(value) };
  }
  return { label: f?.label ?? settingLabel(path), value: plainValue(value) };
}

/**
 * Settings the form does not show (an AI look-up can set them, or a field is hidden by another choice): listed under
 * the form so nothing that changes the results is out of sight.
 */
export function otherSettings(spec: AnalysisSpec, input: ExploreInput): [string, unknown][] {
  const known = new Set(visibleFields(spec, input).flatMap(keysOf));
  const out: [string, unknown][] = [];
  const walk = (obj: ExploreInput, prefix: string) => {
    for (const [k, v] of Object.entries(obj)) {
      const path = prefix ? `${prefix}.${k}` : k;
      if (known.has(path)) continue;
      if (v && typeof v === 'object' && !Array.isArray(v) && [...known].some((p) => p.startsWith(`${path}.`))) walk(v as ExploreInput, path);
      else out.push([path, v]);
    }
  };
  walk(input, '');
  return out;
}

/** What is still missing before the analysis can run, in plain words. */
export function missing(spec: AnalysisSpec, input: ExploreInput): string[] {
  const out: string[] = [];
  for (const f of spec.fields) {
    if (!f.required || (f.when && !f.when(input))) continue;
    const v = getAt(input, f.key);
    if (f.kind === 'multi') { if (!Array.isArray(v) || v.length < (f.min ?? 1)) out.push(`${f.label}: choose at least ${f.min ?? 1}.`); continue; }
    if (f.kind === 'dates') { if (!getAt(input, f.key) || !getAt(input, f.to)) out.push(`${f.label}: choose both days.`); continue; }
    if (v === undefined || v === null || v === '') out.push(`${f.label}: choose one.`);
  }
  if (spec.tool === 'measure_change' && period(input) === 'group_start_to_finish' && getAt(input, 'cohort.group_id') == null) out.push('Who: choose the group.');
  if (spec.tool === 'measure_over_time' && input.by === 'group_session' && getAt(input, 'cohort.group_id') == null) out.push('Who: choose the group.');
  return out;
}

/* ---------- Quick date ranges, from the Director's own "today" ---------- */

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const addDays = (day: string, n: number) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return iso(d); };

export function datePresets(today: string): { label: string; from: string | null; to: string | null }[] {
  const y = Number(today.slice(0, 4)); const m = Number(today.slice(5, 7));
  const quarterStart = `${y}-${pad(Math.floor((m - 1) / 3) * 3 + 1)}-01`;
  const september = m >= 9 ? `${y}-09-01` : `${y - 1}-09-01`;
  return [
    { label: 'Last 30 days', from: addDays(today, -29), to: today },
    { label: 'Last 90 days', from: addDays(today, -89), to: today },
    { label: 'This quarter', from: quarterStart, to: today },
    { label: 'Since September', from: september, to: today },
    { label: 'This year', from: `${y}-01-01`, to: today },
    { label: 'Clear dates', from: null, to: null },
  ];
}

/* ---------- The address bar ---------- */

/** `?a=<analysis>&in=<settings as JSON>[&v=<saved view>]`. Settings present means "run it". */
export function exploreHref(tool: string, input?: ExploreInput | null, viewId?: number | null): string {
  const p = new URLSearchParams({ a: tool });
  if (input) p.set('in', JSON.stringify(input));
  if (viewId) p.set('v', String(viewId));
  return `/director/explore?${p.toString()}`;
}

export function parseInput(raw: string | null): ExploreInput | null {
  if (!raw) return null;
  try { const v = JSON.parse(raw) as unknown; return v && typeof v === 'object' && !Array.isArray(v) ? v as ExploreInput : null; } catch { return null; }
}

/** The same settings, written the same way whatever order the keys came in: for comparing and caching. */
export function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stableJson((v as Record<string, unknown>)[k])}`).join(',')}}`;
  return JSON.stringify(v ?? null);
}
