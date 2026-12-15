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
import * as team from './teamData.ts';
import { CREDIT_WHO, dreamCredits } from './creditsData.ts';

export interface ToolDef { name: string; description: string; input_schema: Record<string, unknown> }

const id = z.number().int().positive();
const day = z.string().max(40).nullish();
// 'caseload' is what "assigned" was called before; links and saved settings made then still work.
const basisZ = z.preprocess((v) => (v === 'caseload' ? 'assigned' : v), z.enum(['assigned', 'sessions_run']).nullish());
const excludeZ = z.array(id).max(20).nullish();
const cohortZ = z.object({ org_id: id.nullish(), group_id: id.nullish(), coach_id: id.nullish(), coach_basis: basisZ, dreamer_id: id.nullish(), exclude_dreamer_ids: excludeZ, active_only: z.boolean().nullish(), joined_on_or_after: day, joined_before: day }).nullish();
const measureZ = z.string().max(60);
const sourceZ = z.enum(['any', 'session', 'self']).nullish();
const toCohort = (c: z.infer<typeof cohortZ>): a.CohortSpec => ({ orgId: c?.org_id ?? null, groupId: c?.group_id ?? null, coachId: c?.coach_id ?? null, coachBasis: c?.coach_basis ?? null, dreamerId: c?.dreamer_id ?? null, excludeDreamerIds: c?.exclude_dreamer_ids ?? null, activeOnly: c?.active_only ?? null, joinedOnOrAfter: c?.joined_on_or_after ?? null, joinedBefore: c?.joined_before ?? null });

const cohortSchema = {
  type: 'object',
  description: 'Who to include. Leave out for everyone. Fields combine (people must match all of them).',
  properties: {
    org_id: { type: 'integer', description: 'An org id from the catalog.' },
    group_id: { type: 'integer', description: 'A Dream Circle or Accelerator group id from the catalog (its current members).' },
    coach_id: { type: 'integer', description: 'A coach id from the catalog. Which dreamers count is set by coach_basis.' },
    coach_basis: { type: 'string', enum: ['assigned', 'sessions_run'], description: 'With coach_id. assigned (default): the dreamers assigned to the coach now. sessions_run: the dreamers the coach ran completed one-on-ones with (whoever coaches them now), counting only values recorded in those sessions and, for count_activity, only the sessions that coach ran.' },
    dreamer_id: { type: 'integer', description: 'One dreamer (a dreamerId from the catalog’s people). For one person’s full dated path, person_measure_history is better.' },
    exclude_dreamer_ids: { type: 'array', items: { type: 'integer' }, maxItems: 20, description: 'Leave these dreamers out (dreamerIds from the catalog’s people), for "without Victor" or "leaving X out". The result then gives the exact figures without them.' },
    active_only: { type: 'boolean', description: 'Only dreamers who are active now (paused and other statuses left out, named in the caveats).' },
    joined_on_or_after: { type: 'string', description: 'YYYY-MM-DD. Only dreamers who joined the programme on or after this day (their joined date).' },
    joined_before: { type: 'string', description: 'YYYY-MM-DD. Only dreamers who joined before this day, for "leave out anyone who joined after the summer" (joined before 1 Sep). Use this rather than a short span between values.' },
  },
};
const coachBasisSchema = { type: 'string', enum: ['assigned', 'sessions_run'], description: 'For by "coach": assigned (default) groups dreamers under the coach assigned now; sessions_run groups them under each coach who ran one-on-ones with them, using only values recorded in those sessions.' };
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
      description: 'List what exists: stored measures, orgs, groups with their sessions and start/finish days, coaches, the Dream Team (team members with their ids, for coach_activity, kpi_overview, kpi_reviews and the project tools), dreamers (with their dreamerId), surveys with their questions, KPIs with their owner, recent KPI reviews, team projects, and what can be counted. Pass `search` to find entries that mention a word (for example "hope", or part of a name). The catalog is also given with the question, so call this only to search or re-check.',
      input_schema: { type: 'object', properties: { search: { type: 'string', description: 'A word to look for in measure, survey question, survey, group, org, KPI, team member, project and dreamer names.' } } },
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
          include_people: { type: 'boolean', description: 'Also return each person’s start and end value with their dates, the change, and how many values lie between, with their name.' },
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
      name: 'person_overview',
      description: 'ONE dreamer’s whole picture in one look-up: status, coach and orgs; one-on-ones (how many, first and last, with whom); every group they are in, with who facilitates it, and each session attended (and the rating they gave at each) or missed; groups they have applied to and are not a member of yet (groupApplications, with the group as it stands now and the note they wrote with the application, as their own words, declined applications included); every sent survey with whether they answered it and whether it is still open; the first and latest value of every measure (CARE average and each CARE area, commitment, follow through (the rating), satisfaction, dream progress) with dates, lowest and highest; each shared focus dream with its dreamId, latest and first progress (focusDreams; dream progress among the measures is their mean; person_dream_history gives one dream step by step); who ran their one-on-ones (oneOnOnesRunBy, counted in sessions); intention items with the latest completed, completed in the last 90 days and the share of intention items done as on the coach page; whether they have ever shared writing (sharedWritingEver); their own last check-in or written entry, what they shared in writing in the last 30 days (recentSharedWriting) and since their last one-on-one (sharedWritingSinceLastOneOnOne); how many measures are up, the same or down (measureDirections); when they were last in a one-on-one or group session (lastTimeInASession), the programme events they attended (Inspiration Sessions, workshops: programmeEvents), and the latest of those meetings (lastSeenAnyKind: one-on-ones, group sessions and programme events only, not their own check-ins, writing or surveys, so never call it "contact of any kind"). It is large: for gaps between one-on-ones or recent contact across several people, use one_on_one_gaps (everyone in one look-up) instead of calling this once per person. Use it first for any question about how one person is doing, when they were last seen, or with several parts about one person; then use person_measure_history or person_shared_notes only for more detail. Nothing marked private is included.',
      input_schema: { type: 'object', required: ['dreamer_id'], properties: { dreamer_id: { type: 'integer', description: 'A dreamerId from the catalog’s people.' }, from: { type: 'string', description: 'YYYY-MM-DD. Optional: when the question asks about a period ("since September"), its first day. Each measure then also gets inThePeriod: the last value before it, every value in it (with where it came from) and only the falls inside it.' } } },
    },
    schema: z.object({ dreamer_id: id, from: day }),
    run: (ctx, x) => team.personOverview(ctx, { dreamerId: x.dreamer_id, from: x.from }),
  }),
  tool({
    shows: true,
    def: {
      name: 'person_measure_history',
      description: 'Every shared value of a measure for ONE dreamer, with dates, oldest first: each value with where it came from (their own self check-in, or a one-on-one with the coach who recorded it), first and latest value with their dates, change, lowest, highest, how many steps went up, down or stayed the same, and a plain description of the path (for example "rose or held steady at every step"). Use it for any question about how one named person’s measure changed over time. Private entries are never included.',
      input_schema: { type: 'object', required: ['dreamer_id', 'measure'], properties: { dreamer_id: { type: 'integer', description: 'A dreamerId from the catalog’s people.' }, measure: measureSchema, from: daySchema('First day'), to: daySchema('Last day'), source: sourceSchema } },
    },
    schema: z.object({ dreamer_id: id, measure: measureZ, from: day, to: day, source: sourceZ }),
    run: (ctx, x) => a.personMeasureHistory(ctx, { dreamerId: x.dreamer_id, measure: x.measure, from: x.from, to: x.to, source: x.source ?? 'any' }),
  }),
  tool({
    shows: true,
    def: {
      name: 'person_dream_history',
      description: 'ONE dreamer’s progress on ONE dream (dream_id from person_overview’s focusDreams or person_shared_notes’ dreams), or on each of their shared dreams when dream_id is left out: every shared value with its date, the step from the value before, and who recorded it (their own self check-in, or a one-on-one with the coach named), plus how much of the change from first to latest was recorded in their own check-ins and how much in one-on-ones, and the biggest rises. Use it for how one dream moved, when, and where (person_measure_history’s dream progress is the mean of the focus dreams). Private values and Only-me dreams are never included.',
      input_schema: { type: 'object', required: ['dreamer_id'], properties: { dreamer_id: { type: 'integer', description: 'A dreamerId from the catalog’s people.' }, dream_id: { type: 'integer', description: 'One dream (its dreamId). Leave out for every shared dream.' } } },
    },
    schema: z.object({ dreamer_id: id, dream_id: id.nullish() }),
    run: (ctx, x) => team.personDreamHistory(ctx, { dreamerId: x.dreamer_id, dreamId: x.dream_id }),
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
      description: 'A measure side by side for every org, every group, or every coach (by current coach, or by who ran the session with coach_basis "sessions_run"). mode "latest" (default): people, mean, median, lowest, highest. mode "change_first_to_last": mean at start, at end and mean change for people with at least two values; a row with someone not active now (paused) also gives its figure without them (withoutThoseNotActiveNow). exclude_dreamer_ids leaves named people out of every row ("without Victor"); active_only leaves out everyone not active now; joined_before / joined_on_or_after keep only dreamers by their joined date ("leave out anyone who joined after the summer": joined_before the first day after it). With any of these, the people each row lost are named (leftOutByFilters), the same comparison with everyone in is given (withoutTheFilters), and orderChangedByFilters says when the filters change which row is higher. The result says which reading of "by coach" was used, and flags when the highest or lowest figure belongs to a row too small to compare (highestIsASmallGroup).',
      input_schema: { type: 'object', required: ['measure', 'by'], properties: { measure: measureSchema, by: { type: 'string', enum: ['org', 'group', 'coach'] }, mode: { type: 'string', enum: ['latest', 'change_first_to_last'] }, source: sourceSchema, coach_basis: coachBasisSchema, exclude_dreamer_ids: { type: 'array', items: { type: 'integer' }, maxItems: 20, description: 'Leave these dreamers out of every row (dreamerIds from the catalog’s people).' }, active_only: { type: 'boolean', description: 'Only dreamers who are active now.' }, joined_on_or_after: { type: 'string', description: 'YYYY-MM-DD: only dreamers who joined on or after this day.' }, joined_before: { type: 'string', description: 'YYYY-MM-DD: only dreamers who joined before this day.' } } },
    },
    schema: z.object({ measure: measureZ, by: z.enum(['org', 'group', 'coach']), mode: z.enum(['latest', 'change_first_to_last']).nullish(), source: sourceZ, coach_basis: basisZ, exclude_dreamer_ids: excludeZ, active_only: z.boolean().nullish(), joined_on_or_after: day, joined_before: day }),
    run: (ctx, x) => a.compareCohorts(ctx, { measure: x.measure, by: x.by, mode: x.mode ?? 'latest', source: x.source ?? 'any', coachBasis: x.coach_basis ?? null, excludeDreamerIds: x.exclude_dreamer_ids ?? null, activeOnly: x.active_only ?? null, joinedOnOrAfter: x.joined_on_or_after ?? null, joinedBefore: x.joined_before ?? null }),
  }),
  tool({
    shows: true,
    def: {
      name: 'survey_results',
      description: 'Results of one sent survey: for each question how many answered, the average (scale, stars, number) or the count per choice. For what people wrote, use survey_written_answers; for how one named person answered a survey that is not anonymous, use survey_person_answers.',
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
      description: 'Every logged value of ONE Dream Team KPI with dates, target, mean, lowest and highest, whether each value met the target, how many did (againstTarget, with the misses), and which values were recorded in a KPI review rather than by the owner, when the KPI was set up and first logged, and what the KPI counts (its description, whatItCounts), and the note the owner wrote beside each of their own values (ownersOwnWordsWrittenWithIt). For how the team’s KPIs are doing (several KPIs, or on/off target), use kpi_overview instead: it returns them all in one look-up.',
      input_schema: { type: 'object', required: ['kpi_id'], properties: { kpi_id: { type: 'integer', description: 'A KPI id from the catalog.' }, from: daySchema('First day'), to: daySchema('Last day'), since_review_id: { type: 'integer', description: 'A completed KPI review id from the catalog (anyone’s review, e.g. one whose commitment names this KPI): adds sinceTheReview, the last value before the review was completed and every value after it, split at the time it was completed, not its day.' }, sets_beside_the_app: { type: 'boolean', description: 'True only when the question sets this KPI beside what the app itself records (first one-on-ones actually held, sessions in the app) or asks whether its values hold up. Leave it out for how a KPI moved or a comparison of people’s KPIs.' } } },
    },
    schema: z.object({ kpi_id: id, from: day, to: day, since_review_id: id.nullish(), sets_beside_the_app: z.boolean().nullish() }),
    run: (ctx, x) => a.kpiValues(ctx, { kpiId: x.kpi_id, from: x.from, to: x.to, sinceReviewId: x.since_review_id, setsBesideTheApp: x.sets_beside_the_app }),
  }),
  tool({
    shows: true,
    def: {
      name: 'count_activity',
      description: 'Count things that happened for a group of dreamers, in total and per month: coaching_sessions (completed one-on-ones), self_check_ins, actions_completed, group_sessions_attended, or any_check_in_or_session (a self check-in, a one-on-one or a group session attended: each person counted once, for "share with a check-in or a session this month"). For a group of up to 60 people it also names who had at least one, how many and on which days (byPerson), who had none (peopleWithNone), the share with at least one (shareWithAtLeastOne) and, without an org filter, the same per org (byOrg): use it for "who checked in this week". For what each coach did (sessions they ran), use coach_activity.',
      input_schema: { type: 'object', required: ['kind'], properties: { kind: { type: 'string', enum: [...a.ACTIVITY_KINDS] }, cohort: cohortSchema, from: daySchema('First day'), to: daySchema('Last day') } },
    },
    schema: z.object({ kind: z.string().max(40), cohort: cohortZ, from: day, to: day }),
    run: (ctx, x) => a.countActivity(ctx, { kind: x.kind, cohort: toCohort(x.cohort), from: x.from, to: x.to }),
  }),
  tool({
    shows: true,
    def: {
      name: 'shared_writing',
      description: 'What a group of dreamers chose to share in writing, newest first: reflections, check-in reflections, notes on their ratings and dream progress, milestones. Each entry has the person’s name, dreamerId, date, kind and text. Entries marked private are never included. Capped in size (80 entries): when entriesLeftOut is given, read the rest in shorter date ranges. When the period ends before today, afterThisPeriod says how much was shared after it. For a theme ("what did people say about sleep"), prefer reading everything in the period; a `search` finds only the words given, so give a broad list of words people might use (for sleep: sleep, slept, bed, bedtime, rest, tired, exhausted, woke, wake, alarm, energy, nap).',
      input_schema: {
        type: 'object',
        properties: {
          cohort: cohortSchema, from: daySchema('First day'), to: daySchema('Last day'),
          written_by: { type: 'string', enum: ['dreamer', 'anyone'], description: 'dreamer (default): only what dreamers wrote. anyone: also notes coaches added to a dreamer’s record.' },
          search: { type: 'array', items: { type: 'string' }, maxItems: 16, description: 'Only entries that mention any of these words or phrases (each matched at the start of a word, so "sleep" also finds "sleeping"). One word may also be given as a plain string.' },
          sensitive_theme: { type: 'boolean', description: 'True when the search is about illness, sickness, absence, leaving or money worries: the results panel then lists no names or quotes (counts only). Common words such as "sick" or "quit" set it anyway.' },
        },
      },
    },
    schema: z.object({ cohort: cohortZ, from: day, to: day, written_by: z.enum(['dreamer', 'anyone']).nullish(), search: z.union([z.string().max(60), z.array(z.string().max(60)).max(16)]).nullish(), sensitive_theme: z.boolean().nullish() }),
    run: (ctx, x) => t.sharedWriting(ctx, { cohort: toCohort(x.cohort), from: x.from, to: x.to, writtenBy: x.written_by ?? 'dreamer', search: x.search, sensitiveTheme: x.sensitive_theme }),
  }),
  tool({
    shows: true,
    def: {
      name: 'dream_timelines',
      description: 'Every shared dream of a group of dreamers (everyone by default) in one look-up: dreamer, title, whether it is a focus dream, status, the target month or rough timeframe the dreamer chose (timeline), when it was achieved, and its latest shared progress with the date. Use it for "whose dreams are due in January", "is anyone past their target date", "how close are people to their dream dates". from_month/to_month keep only dreams whose target month falls in those months (dreams with only a rough timeframe are named separately). A passed target month is "target month passed", never overdue. Only-me dreams are never included.',
      input_schema: {
        type: 'object',
        properties: {
          cohort: cohortSchema,
          from_month: { type: 'string', description: 'First target month to include, as YYYY-MM.' }, to_month: { type: 'string', description: 'Last target month to include, as YYYY-MM.' },
          focus_only: { type: 'boolean', description: 'Only the dreams each person works on with their coach (focus dreams).' },
        },
      },
    },
    schema: z.object({ cohort: cohortZ, from_month: z.string().max(10).nullish(), to_month: z.string().max(10).nullish(), focus_only: z.boolean().nullish() }),
    run: (ctx, x) => t.dreamTimelines(ctx, { cohort: toCohort(x.cohort), fromMonth: x.from_month, toMonth: x.to_month, focusOnly: x.focus_only }),
  }),
  tool({
    shows: true,
    def: {
      name: 'person_shared_notes',
      description: 'Everything one dreamer’s page shows staff, in words: their profile, shared dreams (each with status, progress and its timeline: the target month or rough timeframe the dreamer chose, and when it was achieved), written entries (each says which dream it was written on, or that it is general, with how many were written on each dream), coaching session focus and notes, intentions (the journey toward each shared dream or area: active or inactive, with dated updates and who wrote each), and intention item titles. Use a dreamerId from the catalog’s people. Nothing marked private is included.',
      input_schema: { type: 'object', required: ['dreamer_id'], properties: { dreamer_id: { type: 'integer', description: 'A dreamerId from the catalog.' }, from: daySchema('First day for entries, sessions and intention items'), to: daySchema('Last day'), since_last_one_on_one: { type: 'boolean', description: 'Only what came after their last completed one-on-one, to the minute (an entry written earlier that same day is left out). Use it for "since she last saw her coach" instead of from.' } } },
    },
    schema: z.object({ dreamer_id: id, from: day, to: day, since_last_one_on_one: z.boolean().nullish() }),
    run: (ctx, x) => t.personSharedNotes(ctx, { dreamerId: x.dreamer_id, from: x.from, to: x.to, sinceLastOneOnOne: x.since_last_one_on_one }),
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
      name: 'survey_person_answers',
      description: 'One named person’s full answers to a survey that is NOT anonymous (every question: scale, choice, yes/no, number and written), as the survey’s Responses tab shows a Director; or everyone’s, without dreamer_id. Use it for "how did Tamsin answer the check-in?". Refused for an anonymous survey (no one’s answers can be tied to them): use survey_results for its totals.',
      input_schema: { type: 'object', required: ['survey_id'], properties: { survey_id: { type: 'integer', description: 'A survey id from the catalog.' }, dreamer_id: { type: 'integer', description: 'One person (a dreamerId from the catalog’s people).' } } },
    },
    schema: z.object({ survey_id: id, dreamer_id: id.nullish() }),
    run: (ctx, x) => t.surveyPersonAnswers(ctx, { surveyId: x.survey_id, dreamerId: x.dreamer_id }),
  }),
  tool({
    shows: true,
    def: {
      name: 'group_session_feedback',
      description: 'For a Dream Circle or Accelerator group: the comments people left with their session ratings, every rating, their written poll answers, and how choice and scale polls were answered, with names, as the session page shows a Director. Also, per session, who came but did not rate and which members were not there, and every poll in the plan with whether it was ever opened, which polls the room was told were anonymous, and any session still in progress (with how many have been let in, which members have not joined and who is waiting to be let in), and the saved plan each session was started from (sessionPlans). Latest 12 sessions, or one session by id.',
      input_schema: { type: 'object', required: ['group_id'], properties: { group_id: { type: 'integer', description: 'A group id from the catalog.' }, session_id: { type: 'integer', description: 'One session of that group.' }, names_for_anonymous_polls: { type: 'boolean', description: 'True only when the question asks who gave which answer in a poll that was anonymous to the room; then the results table names them too. Leave it out otherwise.' } } },
    },
    schema: z.object({ group_id: id, session_id: id.nullish(), names_for_anonymous_polls: z.boolean().nullish() }),
    run: (ctx, x) => t.groupSessionFeedback(ctx, { groupId: x.group_id, sessionId: x.session_id, namesForAnonymousPolls: x.names_for_anonymous_polls }),
  }),
  tool({
    shows: true,
    def: {
      name: 'coach_activity',
      description: 'What each coach did in a period, in one look-up (or one coach with coach_id): one-on-ones they RAN (credited to whoever ran the session, even if the dreamer has since moved coach), the dreamers seen by name, any of them who are not coached by that coach now (with their current coach), number of dreamers now with how many are active and who is paused, active dreamers assigned to the coach with no session in the last not_seen_days calendar days (with the day of their last session), the most recent one-on-one before the period (who, with whom, when, and whether it falls right on the line), sessions in progress, ended group sessions they facilitated, each with who came as N of M members and the members not there by name (groupSessionsRunInPeriod), and the average wrap-up rating (and any live now, separately), intention items set in their sessions, and the figures on their coach page today (participation, CARE change, commitment, follow through (the rating), satisfaction, dream progress, intention items done). With several coaches it also gives team totals for the period (teamTotalsForThePeriod). Use it for "which coach ran the most sessions", "how is Maya doing", "who has dreamers not seen lately", and "were any one-on-ones run by someone other than the dreamer’s current coach": that check is given for the period AND for all time (oneOnOnesRunBySomeoneOtherThanTheCoachNow), so no other tool is needed. It also lists everyone with a coach (paused people included) with their last one-on-one, how many they had in the period, and who has gone longest since, across everyone and among the active only (lastOneOnOneOfEveryoneWithACoach), each coach’s one-on-ones in the period by dreamer and day (oneOnOnesInPeriod), the active dreamers who did have a one-on-one in the last not_seen_days days, and (for all coaches) dreamers with no coach now. It counts one-on-ones only, not group sessions, and is about coaches: for one dreamer use person_overview, and for each dreamer’s usual gap between one-on-ones (or who has gone longest past it, or recent contact across everyone) use one_on_one_gaps. Dream Coach has no bookings, so a period after today is refused.',
      input_schema: {
        type: 'object',
        properties: {
          coach_id: { type: 'integer', description: 'One coach (a team member id from the catalog). Leave out for every coach; with one coach the result adds one-on-ones per month.' },
          from: daySchema('First day (default: 90 days before the last day)'), to: daySchema('Last day (default today)'),
          not_seen_days: { type: 'integer', minimum: 1, maximum: 365, description: 'For "no session in N days" (default 30), counted back from today.' },
          not_seen_since: { type: 'string', description: 'YYYY-MM-DD. Instead of not_seen_days: the "no session" line starts on this day and runs to today. When the question gives a period that ends today ("since 1 Oct", "this term"), pass its start here so the line matches the question’s window.' },
        },
      },
    },
    schema: z.object({ coach_id: id.nullish(), from: day, to: day, not_seen_days: z.number().int().min(1).max(365).nullish(), not_seen_since: day }),
    run: (ctx, x) => team.coachActivity(ctx, { coachId: x.coach_id, from: x.from, to: x.to, notSeenDays: x.not_seen_days, notSeenSince: x.not_seen_since }),
  }),
  tool({
    shows: true,
    def: {
      name: 'one_on_one_gaps',
      description: 'Every active and paused dreamer in one look-up (or one coach’s dreamers with coach_id): last one-on-one and days since, their own usual gap (the median of their earlier gaps, only with at least 3 of them; otherwise tooLittleHistory), longest earlier gap with dates, how many days the current gap is past their usual one, and their own activity since the last one-on-one (latest check-in or written entry, survey answered). Use it for "is anyone further past their usual gap", "who have we not seen for a long time compared with before", and for drop-out or "who might we lose" questions (current facts, never a prediction). For one person in depth, use person_overview.',
      input_schema: {
        type: 'object',
        properties: {
          coach_id: { type: 'integer', description: 'Only dreamers coached by this coach now (a team member id from the catalog).' },
          include_completed: { type: 'boolean', description: 'Also people whose programme is completed (default: active and paused only).' },
          order: { type: 'string', enum: ['past_usual', 'name'], description: '"name" lists people alphabetically (use it for drop-out, risk or "who might we lose" questions, so the table is not read as a ranking); "past_usual" (default) lists those furthest past their usual gap first.' },
        },
      },
    },
    schema: z.object({ coach_id: id.nullish(), include_completed: z.boolean().nullish(), order: z.enum(['past_usual', 'name']).nullish() }),
    run: (ctx, x) => team.oneOnOneGapsAll(ctx, { coachId: x.coach_id, includeCompleted: x.include_completed, order: x.order }),
  }),
  tool({
    shows: true,
    def: {
      name: 'kpi_overview',
      description: 'Every Dream Team KPI the Director sees, in one look-up: owner, name, unit, target and whether higher or lower is better, latest value and date, on/off target, progress toward target, trend since the previous value, what the KPI counts (its description), when it was last on target, and for the period (from/to) the first and last value, change, trend, number of values and how many were on target. Also counts per person and in all (summary). Filter by owner_id, owner_ids or status. For a question about two or more people, pass owner_ids in ONE look-up: its summary is the server’s combined count; never call it once per person and add the counts up yourself. Use this for any question about how KPIs are tracking.',
      input_schema: {
        type: 'object',
        properties: {
          owner_id: { type: 'integer', description: 'Only this person’s KPIs (a team member id from the catalog).' },
          owner_ids: { type: 'array', items: { type: 'integer' }, maxItems: 20, description: 'Only these people’s KPIs, in one look-up (team member ids from the catalog), with a combined count (summary) and counts per person (byPerson).' },
          status: { type: 'string', enum: ['on_target', 'off_target', 'no_target', 'no_data'], description: 'Only KPIs whose latest value is on target, off target, have no target, or have no value yet.' },
          from: daySchema('First day of the period for the first value, change and trend (default: every value)'), to: daySchema('Last day of the period (default today)'),
        },
      },
    },
    schema: z.object({ owner_id: id.nullish(), owner_ids: z.array(id).max(20).nullish(), status: z.enum(['on_target', 'off_target', 'no_target', 'no_data']).nullish(), from: day, to: day }),
    run: (ctx, x) => team.kpiOverview(ctx, { ownerId: x.owner_id, ownerIds: x.owner_ids, status: x.status, from: x.from, to: x.to }),
  }),
  tool({
    shows: true,
    def: {
      name: 'kpi_reviews',
      description: 'Dream Team KPI reviews as the review page shows a Director: who was reviewed, by whom, when, status, each KPI’s value before the review and the value recorded in it, its value now and whether it is better, worse or the same since the review (with counts), the comment on each KPI, the shared notes and the commitments (done or not), and, for a completed review, the notes the person wrote beside their own KPI values since it (ownNotesBesideValuesSinceTheReview). Private notes are never included (the Director can read them on the review page). Newest first, at most 5 in full. Use latest_only for "the most recent review with Maya".',
      input_schema: {
        type: 'object',
        properties: {
          person_id: { type: 'integer', description: 'Reviews of this person (a team member id from the catalog).' },
          review_id: { type: 'integer', description: 'One review, by id from the catalog.' },
          latest_only: { type: 'boolean', description: 'Only the most recent review (of that person, or of each person).' },
          asks_about_private_notes: { type: 'boolean', description: 'True only when the question asks about the review’s private notes; then the result says they are not available here and where the Director reads them. Leave it out otherwise.' },
          asks_about_change_since: { type: 'boolean', description: 'True when the question asks what changed since the review, whether commitments were followed through, whether things improved or held up, or whether the figures can be trusted: then the result also sets the app’s own records since the review beside the self-logged values. Leave it out for a plain “what came out of the review”.' },
          from: daySchema('Reviews on or after this day'), to: daySchema('Reviews on or before this day'),
        },
      },
    },
    schema: z.object({ person_id: id.nullish(), review_id: id.nullish(), latest_only: z.boolean().nullish(), asks_about_private_notes: z.boolean().nullish(), asks_about_change_since: z.boolean().nullish(), from: day, to: day }),
    run: (ctx, x) => team.kpiReviews(ctx, { personId: x.person_id, reviewId: x.review_id, latestOnly: x.latest_only, asksAboutPrivateNotes: x.asks_about_private_notes, asksAboutChangeSince: x.asks_about_change_since, from: x.from, to: x.to }),
  }),
  tool({
    shows: true,
    def: {
      name: 'projects_overview',
      description: 'Every team project in one look-up: tasks, open, done, missed deadlines, targets passed ("ready when you are", not overdue), due in the next 7 days (next7Days gives the exact days), open with no one assigned, open critical, and tasks per column.',
      input_schema: { type: 'object', properties: { include_archived: { type: 'boolean', description: 'Also archived projects.' } } },
    },
    schema: z.object({ include_archived: z.boolean().nullish() }),
    run: (ctx, x) => team.projectsOverview(ctx, { includeArchived: x.include_archived }),
  }),
  tool({
    shows: true,
    def: {
      name: 'project_tasks',
      description: 'Team project tasks matching filters, each with project, column, who it is with, date, whether the date is a target or a deadline and its state (missed deadline / target passed / ahead), importance, labels, checklist steps (which are ticked and which are still open), whose top 3 it is in, and the task’s own words: its description and its latest comments, each with who wrote it and when (as written on the task page, not facts about the world). Open tasks unless state says otherwise. Filters combine. With unassigned, it also lists the tasks at the same filters that ARE with someone (assignedAtTheseFilters), with any missed deadline, so "nothing important is unassigned" can name who has the important ones.',
      input_schema: {
        type: 'object',
        properties: {
          project_id: { type: 'integer', description: 'A project id from the catalog.' },
          assignee_id: { type: 'integer', description: 'Tasks with this person (a team member id from the catalog).' },
          unassigned: { type: 'boolean', description: 'Only tasks with no one assigned.' },
          column: { type: 'string', description: 'A column name, for example "In progress".' },
          state: { type: 'string', enum: ['open', 'done', 'all'], description: 'Default open (done when done_from/done_to is given).' },
          date_kind: { type: 'string', enum: ['target', 'deadline'], description: 'Only tasks whose date is a target, or a deadline.' },
          due: { type: 'string', enum: ['missed_deadline', 'passed_target', 'ahead', 'no_date'], description: 'missed_deadline: open, deadline before today. passed_target: open, target before today (ready when you are; not overdue). ahead: today or later. no_date.' },
          within_days: { type: 'integer', minimum: 1, maximum: 366, description: 'Dated from today to today + N − 1, both ends included: 7 means "in the next 7 days" (today and the six days after it). Use this instead of working out due_from/due_to yourself.' },
          due_from: daySchema('Dated on or after this day (included)'), due_to: daySchema('Dated on or before this day (included: due_from 3 Dec to due_to 9 Dec is 7 days)'),
          importance: { type: 'string', enum: ['nice_to_have', 'normal', 'important', 'critical'], description: 'Only tasks of exactly this importance.' },
          importance_at_least: { type: 'string', enum: ['normal', 'important', 'critical'], description: 'Only tasks of this importance or higher: "important" covers important and critical in one call.' },
          label: { type: 'string', description: 'Tasks with this label.' },
          done_from: daySchema('Done on or after this day'), done_to: daySchema('Done on or before this day'),
          include_archived: { type: 'boolean', description: 'Also tasks in archived projects.' },
          limit: { type: 'integer', minimum: 1, maximum: 150, description: 'Most tasks to list (default 60). The total found is always given.' },
        },
      },
    },
    schema: z.object({
      project_id: id.nullish(), assignee_id: id.nullish(), unassigned: z.boolean().nullish(), column: z.string().max(60).nullish(), state: z.enum(['open', 'done', 'all']).nullish(),
      date_kind: z.enum(['target', 'deadline']).nullish(), due: z.enum(['missed_deadline', 'passed_target', 'ahead', 'no_date']).nullish(), due_from: day, due_to: day, within_days: z.number().int().min(1).max(366).nullish(),
      importance: z.enum(['nice_to_have', 'normal', 'important', 'critical', 'low', 'high', 'urgent']).nullish(), importance_at_least: z.enum(['normal', 'important', 'critical', 'high', 'urgent']).nullish(), label: z.string().max(40).nullish(), done_from: day, done_to: day,
      include_archived: z.boolean().nullish(), limit: z.number().int().min(1).max(150).nullish(),
    }),
    run: (ctx, x) => team.projectTasks(ctx, {
      projectId: x.project_id, assigneeId: x.assignee_id, unassigned: x.unassigned, column: x.column, state: x.state, dateKind: x.date_kind, due: x.due, dueFrom: x.due_from, dueTo: x.due_to, withinDays: x.within_days,
      importance: x.importance, importanceAtLeast: x.importance_at_least, label: x.label, doneFrom: x.done_from, doneTo: x.done_to, includeArchived: x.include_archived, limit: x.limit,
    }),
  }),
  tool({
    shows: true,
    def: {
      name: 'team_workload',
      description: 'Project workload per person on the Dream Team in one look-up (and a row for tasks with no one assigned): open tasks, missed deadlines, targets passed (ready when you are), due in the next 7 days, open critical, done in the period (default the last 30 days), and how many tasks they have in their top 3. It also names, per person, the tasks behind their missed deadlines, passed targets and critical tasks (lateOrCriticalTasks: title, project, date), so they can be named without another look-up. Use this for "who has the most…" questions about tasks.',
      input_schema: { type: 'object', properties: { project_id: { type: 'integer', description: 'Only this project.' }, from: daySchema('First day for "done in the period" (default 30 days ago)'), to: daySchema('Last day (default today)') } },
    },
    schema: z.object({ project_id: id.nullish(), from: day, to: day }),
    run: (ctx, x) => team.teamWorkload(ctx, { projectId: x.project_id, from: x.from, to: x.to }),
  }),
  tool({
    shows: true,
    def: { name: 'team_top3', description: 'Each Dream Team member’s own top 3 of open project tasks, in order, with project and date, and how many open tasks are with each person (listing them for anyone with no top 3 set), and every open critical (urgent) task with whose top 3 it is in (criticalOpenTasksInWords, criticalNotInAnyTop3).', input_schema: { type: 'object', properties: {} } },
    schema: z.object({}),
    run: (ctx) => team.teamTopThree(ctx),
  }),
  tool({
    shows: true,
    def: {
      name: 'team_ideas',
      description: 'The team’s Ideas for later list: title, notes, project it belongs with, who added it and when.',
      input_schema: { type: 'object', properties: { project_id: { type: 'integer', description: 'Only ideas that belong with this project.' }, search: { type: 'string', description: 'Only ideas that mention this word.' } } },
    },
    schema: z.object({ project_id: id.nullish(), search: z.string().max(60).nullish() }),
    run: (ctx, x) => team.teamIdeas(ctx, { projectId: x.project_id, search: x.search }),
  }),
  tool({
    shows: true,
    def: { name: 'list_session_plans', description: 'Your own saved session plans (your plan library: name, description, parts and polls, when updated) and, for every group session, the saved plan it was started from: which of your plans have been used, for which sessions, which sessions came from a plan not in your library (another person’s, shown by name only) and which were not started from a saved plan. Other coaches’ plan libraries are not readable.', input_schema: { type: 'object', properties: {} } },
    schema: z.object({}),
    run: (ctx) => team.sessionPlans(ctx),
  }),
  tool({
    shows: true,
    def: {
      name: 'groups_overview',
      description: 'Dream Circle and Accelerator groups as the Groups pages show a Director. Without group_id: every group with facilitator, description, members, sessions held, when it last met (or a session in progress now), average attendance and average wrap-up rating, plus all groups together (acrossAllGroups: sessions held, average attendance, the mean of every rating given). With group_id, also how ratings moved from the first session to the last (ratingsFirstToLastSession). With group_id: its members by name, and each session with date, attendance, number of ratings and average rating. People who applied and are not members yet (applicants), with the note each wrote with their application, as their own words (applicationNotes; never a ranking or a recommendation: letting them in is the facilitator’s decision). For comments and poll results, use group_session_feedback.',
      input_schema: { type: 'object', properties: { group_id: { type: 'integer', description: 'One group, by id from the catalog.' } } },
    },
    schema: z.object({ group_id: id.nullish() }),
    run: (ctx, x) => team.groupsOverview(ctx, { groupId: x.group_id }),
  }),
  tool({
    shows: true,
    def: {
      name: 'survey_response_rates',
      description: 'Response rates of sent surveys: how many people each was sent to, how many answered, and the rate, overall and per org. All sent surveys, or one with survey_id; with survey_id it also names who has not answered yet (notAnsweredYet, with their org and whether they are paused), as the survey’s People tab does, unless the survey is anonymous. Without survey_id it also gives figures across all surveys (acrossAllSurveys: who missed any, split into closed surveys missed and open ones not answered yet, and who answered every survey sent to them) and names any org that was never sent a survey, with why (orgsNotSentAnySurvey).',
      input_schema: { type: 'object', properties: { survey_id: { type: 'integer', description: 'One survey, by id from the catalog.' } } },
    },
    schema: z.object({ survey_id: id.nullish() }),
    run: (ctx, x) => team.surveyResponseRates(ctx, { surveyId: x.survey_id }),
  }),
  tool({
    shows: true,
    def: {
      name: 'dream_credits',
      description: 'Dream Credits, exactly as the Director’s Dream Credits pages show them (read only): each person’s balance (available now, held by requests waiting, approved, expired, forfeited, room left this month), each programme’s credits with the day they stop being usable and any expiry signal, every programme month with its state and why (earned, missed with which requirement was missing, counted after a late survey, counted by hand, not counted while credits were off or they were not in the programme), this month’s progress, surveys holding up credits, every withdrawal request (amount, status, dream, Dream Board answer, the Director’s note) and changes made by hand (with whether the reason is shown to them). Includes people whose credits are turned off and people who dropped from a programme (with the reason), labelled as such, and gives figures across everyone listed (across). Also lists the programmes with their ids and dates. Without dreamer_id, more than 15 people get month counts instead of every month.',
      input_schema: {
        type: 'object',
        properties: {
          dreamer_id: { type: 'integer', description: 'One dreamer (a dreamerId from the catalog’s people): their full month-by-month record.' },
          program_id: { type: 'integer', description: 'Only this programme (an id from the programmes this look-up lists).' },
          coach_id: { type: 'integer', description: 'Only the dreamers coached by this coach now (an id from the catalog’s team list).' },
          who: { type: 'string', enum: [...CREDIT_WHO], description: 'all (default): everyone with a programme or credit record; credits_on; credits_off (credits were on and have been turned off); never_on (in a programme, never in Dream Credits); dropped (dropped from their programme, whatever their credits).' },
        },
      },
    },
    schema: z.object({ dreamer_id: id.nullish(), program_id: id.nullish(), who: z.enum(CREDIT_WHO).nullish(), coach_id: id.nullish() }),
    run: (ctx, x) => dreamCredits(ctx, { dreamerId: x.dreamer_id, programId: x.program_id, who: x.who, coachId: x.coach_id }),
  }),
];

export const TOOL_DEFS: ToolDef[] = TOOLS.map((t) => t.def);
export const TOOL_NAMES = TOOLS.map((t) => t.def.name);

export interface ToolRun { ok: boolean; forModel: unknown; display: ToolOutput['display']; shows: boolean; coverage?: ToolOutput['coverage'] }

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
    return { ok: true, forModel: out.forModel, display: out.display, shows: t.shows, ...(out.coverage ? { coverage: out.coverage } : {}) };
  } catch (e) {
    if (e instanceof a.AnalyticsError) return { ok: false, forModel: { error: e.message }, display: null, shows: false };
    throw e;
  }
}

/** Check an input against a tool's own schema without running it (Explore checks a view before saving it). */
export function checkToolInput(name: string, input: unknown): string | null {
  const t = TOOLS.find((x) => x.def.name === name);
  if (!t) return `There is no analysis called "${String(name).slice(0, 40)}".`;
  const parsed = t.schema.safeParse(input ?? {});
  if (parsed.success) return null;
  const issue = parsed.error.issues[0];
  return `The settings for ${name} are not valid: ${issue?.path.join('.') || 'input'}: ${issue?.message ?? 'invalid'}.`;
}
