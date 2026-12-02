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

const MEASURE_WORDS: [RegExp, MeasureKey][] = [[/care/i, 'care_average'], [/commitment/i, 'commitment'], [/satisf/i, 'satisfaction'], [/energy/i, 'energy'], [/contribution/i, 'contribution'], [/alignment/i, 'alignment'], [/relationship/i, 'relationships'], [/progress/i, 'dream_progress'], [/session rating|rated/i, 'group_session_rating']];

function plan(question: string, cat: Catalog): ModelToolCall[] {
  const ql = question.toLowerCase();
  const measure = MEASURE_WORDS.find(([re]) => re.test(question))?.[1] ?? 'satisfaction';
  const group = cat.groups.find((g) => ql.includes(g.name.toLowerCase())) ?? (/accelerator/.test(ql) ? cat.groups.find((g) => g.kind === 'accelerator') : /circle/.test(ql) ? cat.groups.find((g) => g.kind === 'circle') : undefined);
  const org = cat.orgs.find((o) => ql.includes(o.name.toLowerCase()));
  const coach = cat.coaches.find((c) => ql.includes(c.name.toLowerCase()) || new RegExp(`\\b${(c.name.split(' ')[0] ?? '').toLowerCase().replace(/[^a-z]/g, '')}’?s dreamers\\b`).test(ql));
  const person = cat.people.find((p) => ql.includes(p.name.toLowerCase()));
  const cohort = { ...(group ? { group_id: group.id } : {}), ...(org ? { org_id: org.id } : {}), ...(coach ? { coach_id: coach.id } : {}) };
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

function describe(d: any): string {
  if (d.error) return `That could not be looked up: ${d.error}`;
  // People's own words: say how much there is and quote one short piece, as a model summarising would.
  const quote = (t: string) => `“${t.length > 120 ? `${t.slice(0, 119)}…` : t}”`;
  if (d.entries) return d.entries.length ? `${d.peopleWhoShared} of ${d.peopleInCohort} people in ${d.cohort} shared ${d.entriesFound} written ${d.entriesFound === 1 ? 'entry' : 'entries'}. The most recent, from ${d.entries[0].name}: ${quote(d.entries[0].text)}` : `Nobody in ${d.cohort} shared anything in writing for that.`;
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
