/**
 * Explore (Director): the analyses Ask the data runs, run by hand. The page calls the very same server code the AI
 * uses (server/insights/tools.ts runTool), so a figure on Explore always equals the figure in an AI answer.
 */
import type { InsightResult } from './insights.ts';

/**
 * The analyses Explore offers: the ones that return figures or a structured table. Look-ups that hand back what
 * people wrote at length (shared writing, a person's notes, written survey answers, one person's survey answers) and
 * the plain lists that already have their own page (top 3s, ideas for later, session plans) are left to Ask the data
 * and those pages. DECISIONS #113.
 */
export const EXPLORE_TOOLS = [
  'summarize_measure', 'measure_change', 'measure_over_time', 'compare_cohorts', 'person_overview', 'person_measure_history',
  'count_activity', 'coach_activity',
  'kpi_overview', 'kpi_values', 'kpi_reviews',
  'groups_overview', 'group_session_feedback',
  'survey_results', 'compare_surveys', 'survey_response_rates',
  'dream_timelines', 'dream_credits',
  'team_workload', 'projects_overview', 'project_tasks',
] as const;
export type ExploreTool = (typeof EXPLORE_TOOLS)[number];
export const isExploreTool = (name: unknown): name is ExploreTool => typeof name === 'string' && (EXPLORE_TOOLS as readonly string[]).includes(name);

/** Most analyses one person may run a minute (no AI is called; this only keeps a stuck page or a script in check). */
export const EXPLORE_RUNS_PER_MINUTE = 120;
/** A saved view: its name, and how big its settings may be. */
export const SAVED_VIEW_MAX_NAME = 80;
export const SAVED_VIEW_MAX_INPUT = 4000;
export const SAVED_VIEWS_MAX = 100;
/**
 * The sample data's Director account is shared by everyone trying the demo (its password is public), so there each
 * sign-in keeps its own views, views not touched for this many days are cleared, and the whole sample realm holds at
 * most this many (DECISIONS #116).
 */
export const SAMPLE_VIEW_DAYS = 14;
export const SAMPLE_VIEWS_TOTAL = 2000;

export type ExploreInput = Record<string, unknown>;

export interface ExploreRunInput { tool: ExploreTool; input: ExploreInput }

/** One analysis, worked out: the same table, chart, method and caveats Ask the data shows. */
export interface ExploreRunResult {
  display: Omit<InsightResult, 'id' | 'source'> | null;
  /** Things to know about the run as a whole (for example, that there was nothing to show). */
  caveats: string[];
}

/** What the pickers on Explore offer: the same catalog Ask the data starts from, without the long parts. */
export interface ExploreCatalog {
  data: 'sample data' | 'real people';
  /** The Director's own calendar day (YYYY-MM-DD), for the quick date ranges. */
  today: string;
  measures: { key: string; label: string; scale: string }[];
  orgs: { id: number; name: string; dreamers: number }[];
  groups: { id: number; name: string; kind: string; sessions: { id: number; title: string; day: string }[] }[];
  coaches: { id: number; name: string; dreamers: number }[];
  people: { dreamerId: number; name: string; coach: string | null }[];
  surveys: { id: number; title: string; status: string; anonymous: boolean; sentOn: string | null }[];
  kpis: { id: number; name: string; owner: string; ownerId: number }[];
  team: { id: number; name: string }[];
  kpiReviews: { id: number; person: string; on: string }[];
  projects: { id: number; name: string; archived: boolean }[];
  activityKinds: string[];
}

export interface SavedView { id: number; name: string; tool: ExploreTool; input: ExploreInput; createdAt: string; updatedAt: string }
export interface SavedViewInput { name: string; tool: ExploreTool; input: ExploreInput }
