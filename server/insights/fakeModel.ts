/**
 * Stand-ins for the AI model, so the page and the tool loop can be exercised without a key.
 *  - scriptedModel: tests hand it the turns to play.
 *  - demoModel: a small rule-based "model" that reads the question, calls one or two real tools and writes a
 *    sentence from their results. Used only when DC_AI_FAKE=1 and NODE_ENV is not production (see routes/insights.ts).
 * Neither one is a language model: they prove the plumbing, not the quality of real answers.
 */
import type { Catalog, MeasureKey } from './analytics.ts';
import { ModelError, type ModelClient, type ModelRequest, type ModelToolCall, type ModelTurn } from './model.ts';

let seq = 0;
export const callTool = (name: string, input: unknown): ModelToolCall => ({ id: `fake_${++seq}`, name, input });
export const toolTurn = (...calls: ModelToolCall[]): ModelTurn => ({ stop: 'tool_use', text: '', toolCalls: calls, content: calls.map((c) => ({ type: 'tool_use', id: c.id, name: c.name, input: c.input })) });
export const textTurn = (text: string): ModelTurn => ({ stop: 'end', text, toolCalls: [], content: [{ type: 'text', text }] });

type Step = ModelTurn | ((req: ModelRequest) => ModelTurn | Promise<ModelTurn>);
/** Plays the given turns in order and keeps every request it was sent, for tests to inspect. */
export function scriptedModel(steps: Step[]): ModelClient & { requests: ModelRequest[] } {
  const requests: ModelRequest[] = [];
  let i = 0;
  return {
    name: 'scripted',
    requests,
    async turn(req) {
      requests.push({ ...req, messages: structuredClone(req.messages) });
      const step = steps[Math.min(i++, steps.length - 1)]!;
      return typeof step === 'function' ? step(req) : step;
    },
  };
}

/** Tool results the model has received since the latest question, parsed. */
export function resultsSince(req: ModelRequest): { ok: boolean; data: any }[] {
  let from = 0;
  req.messages.forEach((m, i) => { if (m.role === 'user' && typeof m.content === 'string') from = i; });
  return req.messages.slice(from + 1).flatMap((m) => (m.role === 'user' && Array.isArray(m.content) ? (m.content as { type: string; content: string; is_error?: boolean }[]).filter((b) => b.type === 'tool_result').map((b) => ({ ok: !b.is_error, data: JSON.parse(b.content) })) : []));
}

const MEASURE_WORDS: [RegExp, MeasureKey][] = [[/care/i, 'care_average'], [/commitment/i, 'commitment'], [/follow[ -]?through/i, 'follow_through'], [/satisf/i, 'satisfaction'], [/energy/i, 'energy'], [/contribution/i, 'contribution'], [/alignment/i, 'alignment'], [/relationship/i, 'relationships'], [/progress/i, 'dream_progress'], [/session rating|rated/i, 'group_session_rating']];

function plan(question: string, cat: Catalog): ModelToolCall[] {
  const ql = question.toLowerCase();
  const measure = MEASURE_WORDS.find(([re]) => re.test(question))?.[1] ?? 'satisfaction';
  const group = cat.groups.find((g) => ql.includes(g.name.toLowerCase())) ?? (/accelerator/.test(ql) ? cat.groups.find((g) => g.kind === 'accelerator') : /circle/.test(ql) ? cat.groups.find((g) => g.kind === 'circle') : undefined);
  const org = cat.orgs.find((o) => ql.includes(o.name.toLowerCase()));
  const coach = cat.coaches.find((c) => ql.includes(c.name.toLowerCase()) || new RegExp(`\\b${(c.name.split(' ')[0] ?? '').toLowerCase().replace(/[^a-z]/g, '')}’?s dreamers\\b`).test(ql));
  const person = cat.people.find((p) => ql.includes(p.name.toLowerCase()));
  const cohort = { ...(group ? { group_id: group.id } : {}), ...(org ? { org_id: org.id } : {}), ...(coach ? { coach_id: coach.id } : {}) };
  const team = teamPlan(ql, cat, group);
  if (team) return team;
  // Questions about people's own words.
  if (/comment|poll/.test(ql) && group) return [callTool('group_session_feedback', { group_id: group.id })];
  if (/written answer|wrote in the survey|survey comments/.test(ql)) {
    const sent = cat.surveys.filter((x) => x.sentOn && x.questions.some((k) => /text/.test(k.type))).sort((x, y) => (x.sentOn! < y.sentOn! ? 1 : -1));
    const named = sent.find((x) => ql.includes(x.title.toLowerCase())) ?? sent[0];
    return named ? [callTool('survey_written_answers', { survey_id: named.id })] : [];
  }
  if (person && /shar|wrote|writ|say|said|note|reflect|doing/.test(ql)) return [callTool('person_shared_notes', { dreamer_id: person.dreamerId })];
  if (/shared|wrote|write about|writing|reflection|in their own words|say about|said about/.test(ql)) return [callTool('shared_writing', { cohort })];
  if (/\bhope\b/.test(ql)) {
    // Not a stored score: use surveys that ask about it when at least two do, otherwise the closest stored measure.
    const asking = cat.surveys.filter((s) => !s.anonymous && s.sentOn && s.questions.some((x) => /hope/i.test(x.prompt))).sort((x, y) => (x.sentOn! < y.sentOn! ? -1 : 1));
    return [callTool('list_catalog', { search: 'hope' }), asking.length >= 2
      ? callTool('compare_surveys', { survey_ids: asking.slice(0, 6).map((s) => s.id), matched: true })
      : callTool('measure_change', { measure: 'satisfaction', cohort, period: { kind: group ? 'group_start_to_finish' : 'first_to_last' } })];
  }
  if (/survey|answered both/.test(ql)) {
    const sent = cat.surveys.filter((s) => !s.anonymous && s.sentOn).sort((x, y) => (x.sentOn! < y.sentOn! ? -1 : 1));
    const named = sent.filter((s) => ql.includes(s.title.toLowerCase()));
    const pick = named.length >= 2 ? named : sent.slice(0, 2);
    return pick.length >= 2 ? [callTool('compare_surveys', { survey_ids: pick.map((s) => s.id), matched: true })] : sent[0] ? [callTool('survey_results', { survey_id: sent[0].id })] : [];
  }
  if (/\bwho\b|each dreamer|which dreamer/.test(ql)) return [callTool('measure_change', { measure, cohort, period: { kind: 'first_to_last' }, include_people: true })];
  if (/how many|sessions were|completed each/.test(ql)) return [callTool('count_activity', { kind: /check-?in/.test(ql) ? 'self_check_ins' : /action/.test(ql) ? 'actions_completed' : 'coaching_sessions', cohort })];
  if (/compare|across/.test(ql)) return [callTool('compare_cohorts', { measure, by: /coach/.test(ql) ? 'coach' : /group/.test(ql) ? 'group' : 'org' })];
  if (/month|over time|trend/.test(ql)) return [callTool('measure_over_time', { measure, cohort, by: 'month' })];
  if (/start to finish/.test(ql) && group) return [callTool('measure_change', { measure, cohort, period: { kind: 'group_start_to_finish' } })];
  if (/chang|improv|since/.test(ql)) return [callTool('measure_change', { measure, cohort, period: { kind: 'first_to_last' } })];
  return [callTool('summarize_measure', { measure, cohort })];
}

/** A team member named in the question, by full name or first name. */
const memberIn = (ql: string, cat: Catalog) => (cat.team ?? []).find((m) => ql.includes(m.name.toLowerCase())) ?? (cat.team ?? []).find((m) => new RegExp(`\\b${(m.name.split(' ')[0] ?? '').toLowerCase().replace(/[^a-z]/g, '')}\\b`).test(ql));
/** "the last three months", "past 6 weeks": a start day counted back from the catalog's today. */
function periodStart(ql: string, today: string): string | null {
  const m = /(?:last|past)\s+(\d+|one|two|three|four|six|twelve)?\s*(day|week|month|year)s?/.exec(ql);
  if (!m) return /this quarter|last quarter/.test(ql) ? shift(today, 0, -3) : null;
  const n = ({ one: 1, two: 2, three: 3, four: 4, six: 6, twelve: 12 } as Record<string, number>)[m[1] ?? ''] ?? (Number(m[1]) || 1);
  return m[2] === 'day' ? shift(today, -n, 0) : m[2] === 'week' ? shift(today, -7 * n, 0) : m[2] === 'month' ? shift(today, 0, -n) : shift(today, 0, -12 * n);
}
const shift = (day: string, days: number, months: number) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + months); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };

/** Questions about the Dream Team itself: coaches, KPIs and reviews, projects, groups, survey response rates. */
function teamPlan(ql: string, cat: Catalog, group: Catalog['groups'][number] | undefined): ModelToolCall[] | null {
  const who = memberIn(ql, cat);
  const from = periodStart(ql, cat.today);
  if (/\bkpis?\b/.test(ql) && /review/.test(ql)) return [callTool('kpi_reviews', { ...(who ? { person_id: who.id } : {}), latest_only: /latest|most recent|last/.test(ql) })];
  if (/\bkpis?\b/.test(ql)) return [callTool('kpi_overview', { ...(who ? { owner_id: who.id } : {}), ...(/off target|behind|missing|below target/.test(ql) ? { status: 'off_target' } : /on target/.test(ql) && !/against|tracking/.test(ql) ? { status: 'on_target' } : {}), ...(from ? { from } : {}) })];
  if (/top ?3|top three/.test(ql) && /task|project|team/.test(ql)) return [callTool('team_top3', {})];
  if (/ideas? for later/.test(ql)) return [callTool('team_ideas', {})];
  if (/\btasks?\b|overdue|deadline|workload|projects?\b/.test(ql) && !/dreamer/.test(ql)) {
    if (/\bwho\b|each person|per person|workload|on the team/.test(ql)) return [callTool('team_workload', {})];
    if (/missed|deadline|overdue|late/.test(ql)) return [callTool('project_tasks', { due: 'missed_deadline', ...(who ? { assignee_id: who.id } : {}) })];
    if (/passed target|ready when/.test(ql)) return [callTool('project_tasks', { due: 'passed_target', ...(who ? { assignee_id: who.id } : {}) })];
    if (who) return [callTool('project_tasks', { assignee_id: who.id })];
    return [callTool('projects_overview', {})];
  }
  if (/response rate|how many (?:people )?(?:answered|responded)|who answered the survey/.test(ql)) return [callTool('survey_response_rates', {})];
  if (/\bgroups?\b|circle|accelerator/.test(ql) && /attend|sessions held|members|wrap-?up|how (?:are|is) (?:the|our) groups?/.test(ql)) return [callTool('groups_overview', group ? { group_id: group.id } : {})];
  if (/\bcoach(?:es)?\b/.test(ql) && /\bran\b|\brun\b|\bmost\b|how many dreamers|activity|not seen|haven.t seen|busiest|facilitat|how is|how are/.test(ql) && !/dreamers\b.*\b(?:average|progress|satisf|commitment|care)\b/.test(ql)) {
    const coach = who && cat.coaches.some((c) => c.id === who.id) ? who : undefined;
    return [callTool('coach_activity', { ...(coach ? { coach_id: coach.id } : {}), ...(from ? { from } : {}) })];
  }
  return null;
}

function describeTeam(d: any): string | null {
  const list = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
  switch (d.kind) {
    case 'coach_activity': {
      const cs = d.coaches as any[];
      if (!cs.length) return 'There are no coaches to report on.';
      if (cs.length === 1) { const c = cs[0]; return `${c.name} ran ${c.oneOnOnesRun} one-on-ones with ${c.dreamersSeen} dreamers between ${d.period.from} and ${d.period.to}, and has ${c.dreamersCoachedNow} dreamers coached by them now.`; }
      const top = Math.max(...cs.map((c) => c.oneOnOnesRun));
      const most = cs.filter((c) => c.oneOnOnesRun === top).map((c) => c.name);
      return `Between ${d.period.from} and ${d.period.to}, ${list(most)} ran the most one-on-ones, ${top}, counted by who ran each session rather than by current coach. ${cs.map((c) => `${c.name} ran ${c.oneOnOnesRun}`).join(', ')}. Coaches have different numbers of dreamers, so read this as context for a conversation, not a ranking.`;
    }
    case 'kpi_overview': return d.kpiCount ? `Of ${d.kpiCount} KPIs, ${d.summary.onTarget} are on target and ${d.summary.offTarget} are off target${d.summary.noTarget ? `; ${d.summary.noTarget} have no target` : ''}${d.summary.noValueYet ? ` and ${d.summary.noValueYet} have no value yet` : ''}. ${d.byPerson.map((p: any) => `${p.person}: ${p.onTarget} of ${p.kpis} on target`).join('; ')}.` : 'No KPIs match that.';
    case 'kpi_reviews': {
      const r = d.reviews[0];
      if (!r) return 'There is no Dream Team KPI review to report on.';
      return `The most recent review with ${r.person} was ${r.status} on ${r.completedOn ?? r.startedOn}, with ${r.director ?? 'a Director'}. It covered ${r.counts.kpisCovered} KPIs${r.counts.commitmentsSet ? ` and set ${r.counts.commitmentsSet} commitments, ${r.counts.commitmentsDone} done so far` : ''}.${r.sharedNotes ? ` The shared notes begin: “${r.sharedNotes.text.split('. ')[0]}.”` : ''}`;
    }
    case 'projects_overview': return d.projects.length ? `${d.projects.map((p: any) => `${p.name} has ${p.open} open tasks (${p.missedDeadlines} missed deadlines, ${p.passedTargets} passed targets)`).join('; ')}. A passed target is ready when you are, not late.` : 'There are no team projects yet.';
    case 'project_tasks': return d.tasksFound ? `${d.tasksFound} tasks match: ${d.tasks.slice(0, 5).map((t: any) => `“${t.title}” with ${t.with ?? 'no one'}`).join(', ')}.` : 'No task matches that.';
    case 'team_workload': {
      const people = (d.people as any[]).filter((p) => p.personId != null);
      const top = Math.max(...people.map((p) => p.missedDeadlines));
      const most = people.filter((p) => p.missedDeadlines === top).map((p) => p.name);
      return `${top ? `${list(most)} ${most.length === 1 ? 'has' : 'have'} the most missed deadlines, ${top}.` : 'Nobody has a missed deadline.'} ${people.map((p) => `${p.name}: ${p.open} open, ${p.missedDeadlines} missed deadlines, ${p.passedTargets} passed targets`).join('; ')}. A passed target is ready when you are, not overdue.`;
    }
    case 'team_top3': return `${(d.people as any[]).map((p) => `${p.person}: ${p.tasks.length ? p.tasks.map((t: any) => `“${t.title}”`).join(', ') : 'none set'}`).join('; ')}.`;
    case 'team_ideas': return d.ideasFound ? `There are ${d.ideasFound} ideas for later, the newest “${d.ideas[0].title.text}”.` : 'There are no ideas for later.';
    case 'groups_overview': return d.groups.length ? `${(d.groups as any[]).map((g) => `${g.name} has held ${g.sessionsHeld} sessions${g.averageWrapUpRating != null ? `, with an average wrap-up rating of ${g.averageWrapUpRating}` : ''}`).join('; ')}.` : 'There are no groups yet.';
    case 'group_overview': return `${d.group.name} has ${d.memberCount} members and has held ${d.sessionsHeld} sessions${d.averageAttendance != null ? `, with ${d.averageAttendance} people at a session on average` : ''}${d.averageWrapUpRating != null ? ` and an average wrap-up rating of ${d.averageWrapUpRating}` : ''}.`;
    case 'survey_response_rates': return d.rates.length ? `${(d.rates as any[]).map((r) => `“${r.title}”: ${r.answered} of ${r.sentTo} answered`).join('; ')}.` : 'No survey has been sent yet.';
    default: return null;
  }
}

function describe(d: any): string {
  if (d.error) return `That could not be looked up: ${d.error}`;
  const team = describeTeam(d);
  if (team) return team;
  // People's own words: say how much there is and quote one short piece, as a model summarising would.
  const quote = (t: string) => `“${t.length > 120 ? `${t.slice(0, 119)}…` : t}”`;
  if (d.entries) return d.entries.length ? `${d.peopleWhoShared ?? d.peopleWhoseWritingMentionsTheseWords} of ${d.peopleInCohort} people in ${d.cohort} shared ${d.entriesFound ?? d.entriesMentioningTheseWords} written ${(d.entriesFound ?? d.entriesMentioningTheseWords) === 1 ? 'entry' : 'entries'}. The most recent, from ${d.entries[0].name}: ${quote(d.entries[0].text)}` : `Nobody in ${d.cohort} shared anything in writing for that.`;
  if (d.person) return `${d.person.name} has ${d.writingFound} shared written ${d.writingFound === 1 ? 'entry' : 'entries'} and ${d.dreams.length} shared ${d.dreams.length === 1 ? 'dream' : 'dreams'}.${d.writing[0] ? ` Most recently: ${quote(d.writing[0].text)}` : ''}`;
  if (d.survey && d.questions && d.about) { const all = d.questions.flatMap((x: any) => x.answers); return all.length ? `${all.length} written ${all.length === 1 ? 'answer' : 'answers'} to “${d.survey.title}”. For example: ${quote(all[0].text)}` : `Nobody wrote an answer in “${d.survey.title}”.`; }
  if (d.group && d.written) return d.written.length ? `${d.written.length} comments and poll answers from ${d.group.name}. For example: ${quote(d.written[0].text)}` : `Nobody in ${d.group.name} left a comment or written poll answer.`;
  if ('meanChange' in d && d.people) {
    const top = [...d.people].sort((x: any, y: any) => y.change - x.change)[0];
    return top ? `${top.name} moved the most on ${d.measure}, from ${top.start} to ${top.end}. Across ${d.peopleWithBothValues} people with both values the average change was ${d.meanChange}.` : `Nobody in ${d.cohort} has two values to compare.`;
  }
  if ('meanChange' in d) return d.peopleWithBothValues ? `For ${d.cohort}, ${d.measure} went from an average of ${d.meanAtStart} to ${d.meanAtEnd}, an average change of ${d.meanChange}, for the ${d.peopleWithBothValues} of ${d.peopleInCohort} people who have both a start and an end value.` : `Nobody in ${d.cohort} has both a start and an end value for ${d.measure}, so no change can be worked out yet.`;
  if (d.points) { const pts = d.points.filter((p: any) => p.mean != null); return pts.length ? `The average ${d.measure} for ${d.cohort} was ${pts[0].mean} in ${pts[0].label} and ${pts[pts.length - 1].mean} in ${pts[pts.length - 1].label}.` : `There are no shared values for ${d.measure} in that period.`; }
  if (d.rows) { const rows = d.rows.filter((r: any) => (r.mean ?? r.meanChange) != null); return rows.length ? `By ${d.by}: ${rows.map((r: any) => `${r.name} ${r.mean ?? r.meanChange}`).join(', ')}. These groups differ in size, so read this as context, not a ranking.` : 'There is nothing to compare yet.'; }
  if (d.surveys && d.questions) { const x = d.questions.find((k: any) => k.changeInAverage != null && k.perSurvey.every((p: any) => p)); return x ? `Among the ${d.matchedPeople ?? 'people'} who answered both “${d.surveys[0].title}” and “${d.surveys[d.surveys.length - 1].title}”, the average for “${x.prompt}” went from ${x.perSurvey[0].average} to ${x.perSurvey[x.perSurvey.length - 1].average}, a change of ${x.changeInAverage}.` : 'These surveys share no question with an average to compare.'; }
  if (d.survey) return `${d.responses} of ${d.recipients} people answered “${d.survey.title}”.`;
  if ('total' in d) return `${d.total} in total for ${d.cohort}, from ${d.peopleWithAtLeastOne} of ${d.peopleInCohort} people.`;
  if ('peopleWithAValue' in d) return d.peopleWithAValue ? `The average ${d.measure} for ${d.cohort} is ${d.mean}, based on ${d.peopleWithAValue} of ${d.peopleInCohort} people (lowest ${d.min}, highest ${d.max}).` : `Nobody in ${d.cohort} has a shared value for ${d.measure}.`;
  return 'Here is what was found.';
}

export function demoModel(): ModelClient {
  return {
    name: 'fake (no AI service is called)',
    async turn(req) {
      const last = [...req.messages].reverse().find((m) => m.role === 'user' && typeof m.content === 'string')!.content as string;
      const question = /<question>([\s\S]*)<\/question>/.exec(last)?.[1] ?? '';
      if (/fake:refuse/.test(question)) return { stop: 'refusal', text: '', toolCalls: [], content: [] };
      if (/fake:busy/.test(question)) throw new ModelError('rate_limited', 'fake');
      const results = resultsSince(req);
      if (!results.length) {
        const cat = JSON.parse(/<catalog>([\s\S]*)<\/catalog>/.exec(last)?.[1] ?? '{}') as Catalog;
        const calls = plan(question, cat);
        return calls.length ? toolTurn(...calls) : textTurn('There is nothing in the data yet to answer that with.');
      }
      const hope = /\bhope\b/i.test(question);
      const surveyed = results.some((r) => r.ok && r.data.surveys);
      const body = results.filter((r) => !r.data.matches).map((r) => describe(r.data)).join(' ');
      const caveat = results.flatMap((r) => (r.data.caveats as string[] | undefined) ?? []).find((c) => /Small group|no sessions/.test(c));
      return textTurn(`${!hope ? '' : surveyed ? 'Hope is not one of the scores this app tracks in sessions, but two surveys asked about it, so this uses their answers. ' : 'Hope is not a score this app stores, so there is no hope score to report. The closest stored measures are satisfaction, commitment and the four CARE areas. Here is satisfaction instead, labelled as such. '}${body}${caveat ? ` Keep in mind: ${caveat}` : ''}`);
    },
  };
}
