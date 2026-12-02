/**
 * The tools the assistant may call. Each one is a thin, validated door onto analytics.ts.
 *
 * Scope never comes from the model: the viewer (and so the realm) is fixed by the signed-in session before any
 * tool runs, and the argument schemas below have no field for it. Unknown fields are dropped, ids are looked up
 * inside the viewer's realm. Every read goes through the readers behind the Director's own screens, so nothing here can
 * return a row marked private. Tools that return what people wrote (sharedText.ts) cap its size and label it as data.
 */
import { z } from 'zod';
import * as a from './analytics.ts';
import type { Ctx, ToolOutput } from './analytics.ts';
import * as t from './sharedText.ts';

export interface ToolDef { name: string; description: string; input_schema: Record<string, unknown> }

const id = z.number().int().positive();
const day = z.string().max(40).nullish();
const cohortZ = z.object({ org_id: id.nullish(), group_id: id.nullish(), coach_id: id.nullish() }).nullish();
const measureZ = z.string().max(60);
const sourceZ = z.enum(['any', 'session', 'self']).nullish();
const toCohort = (c: z.infer<typeof cohortZ>): a.CohortSpec => ({ orgId: c?.org_id ?? null, groupId: c?.group_id ?? null, coachId: c?.coach_id ?? null });

const cohortSchema = {
  type: 'object',
  description: 'Who to include. Leave out for everyone. Fields combine (people must match all of them).',
  properties: {
    org_id: { type: 'integer', description: 'An org id from the catalog.' },
    group_id: { type: 'integer', description: 'A Dream Circle or Accelerator group id from the catalog (its current members).' },
    coach_id: { type: 'integer', description: 'A coach id from the catalog (their current caseload).' },
  },
};
const measureSchema = { type: 'string', enum: a.MEASURE_KEYS, description: 'A stored measure key from the catalog.' };
const sourceSchema = { type: 'string', enum: ['any', 'session', 'self'], description: 'Which entries count: any (default), coaching sessions only, or self check-ins only.' };
const daySchema = (what: string) => ({ type: 'string', description: `${what}, as YYYY-MM-DD.` });

interface Tool<S extends z.ZodTypeAny> { def: ToolDef; schema: S; run: (ctx: Ctx, args: z.output<S>) => ToolOutput; /** Shown to the Director as a result card. */ shows: boolean }
const tool = <S extends z.ZodTypeAny>(t: Tool<S>) => t as unknown as Tool<z.ZodTypeAny>;

const TOOLS = [
  tool({
    shows: false,
    def: {
      name: 'list_catalog',
      description: 'List what exists: stored measures, orgs, groups with their sessions and start/finish days, coaches, dreamers (with their dreamerId), surveys with their questions, KPI names, and what can be counted. Pass `search` to find entries that mention a word (for example "hope", or part of a name). The catalog is also given with the question, so call this only to search or re-check.',
      input_schema: { type: 'object', properties: { search: { type: 'string', description: 'A word to look for in measure, survey question, survey, group, org, KPI and dreamer names.' } } },
    },
    schema: z.object({ search: z.string().max(60).nullish() }),
    run: (ctx, args) => {
      const cat = a.catalog(ctx);
      return { forModel: args.search ? { matches: a.searchCatalog(cat, args.search), measures: cat.measures.map((m) => m.key), notStored: cat.notStored } : cat, display: null };
    },
  }),
  tool({
    shows: true,
    def: {
      name: 'summarize_measure',
      description: 'A measure for a group of dreamers right now (or as of a day): how many people have a value, mean, median, lowest and highest. Each person counts once with their most recent shared value.',
      input_schema: { type: 'object', required: ['measure'], properties: { measure: measureSchema, cohort: cohortSchema, as_of: daySchema('Use values on or before this day (default today)'), from: daySchema('Ignore values before this day'), source: sourceSchema } },
    },
    schema: z.object({ measure: measureZ, cohort: cohortZ, as_of: day, from: day, source: sourceZ }),
    run: (ctx, x) => a.summarizeMeasure(ctx, { measure: x.measure, cohort: toCohort(x.cohort), asOf: x.as_of, from: x.from, source: x.source ?? 'any' }),
  }),
  tool({
    shows: true,
    def: {
      name: 'measure_change',
      description: 'How a measure changed for the SAME people between two points, as paired differences: people with both values, mean at start, mean at end, mean and median change, how many went up or down, and who was left out and why. period.kind: "first_to_last" (each person’s first value vs their latest), "group_start_to_finish" (needs cohort.group_id; from the group’s first session to its last), or "between_dates" (needs from and to). Set include_people only when the question is about individuals; each comes back with their name and dreamerId.',
      input_schema: {
        type: 'object', required: ['measure', 'period'],
        properties: {
          measure: measureSchema, cohort: cohortSchema, source: sourceSchema,
          period: { type: 'object', required: ['kind'], properties: { kind: { type: 'string', enum: ['first_to_last', 'group_start_to_finish', 'between_dates'] }, from: daySchema('Start day'), to: daySchema('End day') } },
          include_people: { type: 'boolean', description: 'Also return each person’s start, end and change, with their name.' },
        },
      },
    },
    schema: z.object({ measure: measureZ, cohort: cohortZ, source: sourceZ, period: z.object({ kind: z.enum(['first_to_last', 'group_start_to_finish', 'between_dates']), from: day, to: day }), include_people: z.boolean().nullish() }),
    run: (ctx, x) => {
      const period: a.Period = x.period.kind === 'between_dates' ? { kind: 'between_dates', from: x.period.from ?? '', to: x.period.to ?? '' } : x.period.kind === 'group_start_to_finish' ? { kind: 'group_start_to_finish' } : { kind: 'first_to_last', from: x.period.from, to: x.period.to };
      return a.measureChange(ctx, { measure: x.measure, cohort: toCohort(x.cohort), period, source: x.source ?? 'any', includePeople: !!x.include_people });
    },
  }),
  tool({
    shows: true,
    def: {
      name: 'measure_over_time',
      description: 'A measure as a series: by "month" (each person’s last value of the month, then the mean), or by "group_session" (needs cohort.group_id; the members’ values at each session of the group, or the ratings given to each session when the measure is group_session_rating). Each point says how many people are behind it.',
      input_schema: { type: 'object', required: ['measure', 'by'], properties: { measure: measureSchema, cohort: cohortSchema, by: { type: 'string', enum: ['month', 'group_session'] }, from: daySchema('First day'), to: daySchema('Last day'), source: sourceSchema } },
    },
    schema: z.object({ measure: measureZ, cohort: cohortZ, by: z.enum(['month', 'group_session']), from: day, to: day, source: sourceZ }),
    run: (ctx, x) => a.measureOverTime(ctx, { measure: x.measure, cohort: toCohort(x.cohort), by: x.by, from: x.from, to: x.to, source: x.source ?? 'any' }),
  }),
  tool({
    shows: true,
    def: {
      name: 'compare_cohorts',
      description: 'A measure side by side for every org, every group, or every coach’s caseload. mode "latest" (default): people, mean, median, lowest, highest. mode "change_first_to_last": mean at start, at end and mean change for people with at least two values.',
      input_schema: { type: 'object', required: ['measure', 'by'], properties: { measure: measureSchema, by: { type: 'string', enum: ['org', 'group', 'coach'] }, mode: { type: 'string', enum: ['latest', 'change_first_to_last'] }, source: sourceSchema } },
    },
    schema: z.object({ measure: measureZ, by: z.enum(['org', 'group', 'coach']), mode: z.enum(['latest', 'change_first_to_last']).nullish(), source: sourceZ }),
    run: (ctx, x) => a.compareCohorts(ctx, { measure: x.measure, by: x.by, mode: x.mode ?? 'latest', source: x.source ?? 'any' }),
  }),
  tool({
    shows: true,
    def: {
      name: 'survey_results',
      description: 'Results of one sent survey: for each question how many answered, the average (scale, stars, number) or the count per choice. For what people wrote, use survey_written_answers.',
      input_schema: { type: 'object', required: ['survey_id'], properties: { survey_id: { type: 'integer', description: 'A survey id from the catalog.' }, org_id: { type: 'integer', description: 'Only people in this org.' } } },
    },
    schema: z.object({ survey_id: id, org_id: id.nullish() }),
    run: (ctx, x) => a.surveyResults(ctx, { surveyId: x.survey_id, orgId: x.org_id }),
  }),
  tool({
    shows: true,
    def: {
      name: 'compare_surveys',
      description: 'Compare two to six sent surveys on the questions they ask the same way (before / after). With matched true (default) only people who answered every one of them are counted, so the change is for the same people.',
      input_schema: { type: 'object', required: ['survey_ids'], properties: { survey_ids: { type: 'array', items: { type: 'integer' }, minItems: 2, maxItems: 6 }, matched: { type: 'boolean' }, org_id: { type: 'integer', description: 'Only people in this org.' } } },
    },
    schema: z.object({ survey_ids: z.array(id).min(2).max(6), matched: z.boolean().nullish(), org_id: id.nullish() }),
    run: (ctx, x) => a.compareSurveys(ctx, { surveyIds: x.survey_ids, matched: x.matched ?? true, orgId: x.org_id }),
  }),
  tool({
    shows: true,
    def: {
      name: 'kpi_values',
      description: 'The logged values of one Dream Team KPI (a coach’s or Director’s own measure) with dates, target, mean, lowest and highest.',
      input_schema: { type: 'object', required: ['kpi_id'], properties: { kpi_id: { type: 'integer', description: 'A KPI id from the catalog.' }, from: daySchema('First day'), to: daySchema('Last day') } },
    },
    schema: z.object({ kpi_id: id, from: day, to: day }),
    run: (ctx, x) => a.kpiValues(ctx, { kpiId: x.kpi_id, from: x.from, to: x.to }),
  }),
  tool({
    shows: true,
    def: {
      name: 'count_activity',
      description: 'Count things that happened for a group of dreamers, in total and per month: coaching_sessions (completed one-on-ones), self_check_ins, actions_completed, group_sessions_attended.',
      input_schema: { type: 'object', required: ['kind'], properties: { kind: { type: 'string', enum: [...a.ACTIVITY_KINDS] }, cohort: cohortSchema, from: daySchema('First day'), to: daySchema('Last day') } },
    },
    schema: z.object({ kind: z.string().max(40), cohort: cohortZ, from: day, to: day }),
    run: (ctx, x) => a.countActivity(ctx, { kind: x.kind, cohort: toCohort(x.cohort), from: x.from, to: x.to }),
  }),
  tool({
    shows: true,
    def: {
      name: 'shared_writing',
      description: 'What a group of dreamers chose to share in writing, newest first: reflections, check-in reflections, notes on their ratings and dream progress, milestones. Each entry has the person’s name, dreamerId, date, kind and text. Entries marked private are never included. Capped in size: narrow the dates, the group or add `search` when there is a lot.',
      input_schema: {
        type: 'object',
        properties: {
          cohort: cohortSchema, from: daySchema('First day'), to: daySchema('Last day'),
          written_by: { type: 'string', enum: ['dreamer', 'anyone'], description: 'dreamer (default): only what dreamers wrote. anyone: also notes coaches added to a dreamer’s record.' },
          search: { type: 'string', description: 'Only entries that contain this word or phrase.' },
        },
      },
    },
    schema: z.object({ cohort: cohortZ, from: day, to: day, written_by: z.enum(['dreamer', 'anyone']).nullish(), search: z.string().max(60).nullish() }),
    run: (ctx, x) => t.sharedWriting(ctx, { cohort: toCohort(x.cohort), from: x.from, to: x.to, writtenBy: x.written_by ?? 'dreamer', search: x.search }),
  }),
  tool({
    shows: true,
    def: {
      name: 'person_shared_notes',
      description: 'Everything one dreamer’s page shows staff, in words: their profile, shared dreams, written entries, coaching session focus and notes, and action titles. Use a dreamerId from the catalog’s people. Nothing marked private is included.',
      input_schema: { type: 'object', required: ['dreamer_id'], properties: { dreamer_id: { type: 'integer', description: 'A dreamerId from the catalog.' }, from: daySchema('First day for entries, sessions and actions'), to: daySchema('Last day') } },
    },
    schema: z.object({ dreamer_id: id, from: day, to: day }),
    run: (ctx, x) => t.personSharedNotes(ctx, { dreamerId: x.dreamer_id, from: x.from, to: x.to }),
  }),
  tool({
    shows: true,
    def: {
      name: 'survey_written_answers',
      description: 'What people wrote in a sent survey: answers to its written questions, and what they typed under "Other", with names unless the survey is anonymous (as on the survey’s Results page). Pass question_id for one question.',
      input_schema: { type: 'object', required: ['survey_id'], properties: { survey_id: { type: 'integer', description: 'A survey id from the catalog.' }, question_id: { type: 'integer', description: 'A question id from the catalog.' }, org_id: { type: 'integer', description: 'Only people in this org.' } } },
    },
    schema: z.object({ survey_id: id, question_id: id.nullish(), org_id: id.nullish() }),
    run: (ctx, x) => t.surveyWrittenAnswers(ctx, { surveyId: x.survey_id, questionId: x.question_id, orgId: x.org_id }),
  }),
  tool({
    shows: true,
    def: {
      name: 'group_session_feedback',
      description: 'For a Dream Circle or Accelerator group: the comments people left with their session ratings, their written poll answers, and how choice and scale polls were answered, with names, as the session page shows a Director. Latest 12 sessions, or one session by id.',
      input_schema: { type: 'object', required: ['group_id'], properties: { group_id: { type: 'integer', description: 'A group id from the catalog.' }, session_id: { type: 'integer', description: 'One session of that group.' } } },
    },
    schema: z.object({ group_id: id, session_id: id.nullish() }),
    run: (ctx, x) => t.groupSessionFeedback(ctx, { groupId: x.group_id, sessionId: x.session_id }),
  }),
];

export const TOOL_DEFS: ToolDef[] = TOOLS.map((t) => t.def);
export const TOOL_NAMES = TOOLS.map((t) => t.def.name);

export interface ToolRun { ok: boolean; forModel: unknown; display: ToolOutput['display']; shows: boolean }

/** Run one tool call from the model. Never throws for a bad request: the model gets a plain message instead. */
export function runTool(ctx: Ctx, name: string, input: unknown): ToolRun {
  const t = TOOLS.find((x) => x.def.name === name);
  if (!t) return { ok: false, forModel: { error: `There is no tool called "${String(name).slice(0, 40)}". The tools are: ${TOOL_NAMES.join(', ')}.` }, display: null, shows: false };
  const parsed = t.schema.safeParse(input ?? {});
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { ok: false, forModel: { error: `The arguments for ${name} are not valid: ${issue?.path.join('.') || 'input'}: ${issue?.message ?? 'invalid'}.` }, display: null, shows: false };
  }
  try {
    const out = t.run(ctx, parsed.data);
    return { ok: true, forModel: out.forModel, display: out.display, shows: t.shows };
  } catch (e) {
    if (e instanceof a.AnalyticsError) return { ok: false, forModel: { error: e.message }, display: null, shows: false };
    throw e;
  }
}
