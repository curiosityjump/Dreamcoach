/**
 * Caveats, method notes and error messages put into words for a person reading them.
 *
 * The analyses (analytics.ts, teamData.ts, sharedText.ts) write one set of caveats for both readers: the AI, which gets
 * them with its look-up, and the Director, who reads them under a result. Some of those sentences are instructions to
 * the AI ("say…", "quote these counts…", "pass survey_id") or name a setting by its internal name. A person should never
 * read those. This file rewrites or drops them for display only; the AI's own copy (forModel) is untouched, and so is
 * every figure. Ask the data's result cards and Explore both use it, so the two always show the same notes
 * (DECISIONS #116).
 *
 * The list is matched against known sentences; tests/api/explore.test.ts sweeps every analysis Explore offers and fails
 * if anything that reads like an instruction to the AI or an internal name is left.
 */
import type { InsightResult } from '../../shared/insights.ts';

type Rewrite = [RegExp, string | ((...m: string[]) => string)];

/** Sentences (or parts) written for the AI, and what a person reads instead ('' drops them). */
const TEXT: Rewrite[] = [
  [/\s*When one value pulls a small row’s average, name the person and this context; the data does not show that it is the reason\./g, ' The data does not show that this is the reason for the difference.'],
  [/\s*Say when each group last met\./g, ''],
  [/\s*Repeat “logged by its owner or recorded in a KPI review” in full; never say these values were all logged by the owner\./g, ''],
  [/; say which one you mean\./g, '.'],
  [/ \(whatItCounts\)/g, ''],
  [/“now” gives each KPI’s latest value and status today: for what is still open since a review, use both\./g, '“Now” gives each KPI’s latest value and status today; read the two together to see what is still open since a review.'],
  [/\s*Quote these counts rather than counting yourself, and give a change between off and on target as a clause on that KPI, never as a further count beside better, worse and the same\./g, ''],
  [/, so say “not ticked done on the review page” rather than that it has not happened\./g, '.'],
  [/\s*Answer “as far as the board shows” and say which steps are ticked and which are still open\./g, ' The Steps column shows which checklist steps are ticked.'],
  [/: say how many ratings it rests on\./g, '.'],
  [/\s*Say “(?:one session is|\d+ sessions are) recorded”, never that the group has met only (?:once|\d+ times)\./g, ''],
  [/\s*Say so \(for example “[^”]*”\) before judging how it went\./g, ''],
  [/ \(pass survey_id\)\./g, ': choose a survey to see the names.'],
  [/Ask for the change for the same people to separate the two\./g, '“How a measure changed” follows the same people, which separates the two.'],
  [/ \(you, the Director asking\)/g, ' (you)'],
  [/\s*Say so in the answer\./g, ''],
  [/\s*Say “waiting” only of someone listed as waiting to be let in\./g, ''],
  [/: do not say “the [a-z]+ is not over” about them\./g, '.'],
  [/ \(that month has passed: say “target month passed”, never overdue or late\)/g, ' (target month passed)'],
  [/; say so plainly, by name, and do not tie it to the caveat about what people chose to share\./g, '.'],
  [/, so do not say anything about “since then” or “most recent” from this look-up alone\./g, '; those are not part of this result.'],
];

/** Error messages from an analysis that was asked for something it cannot do. */
const ERRORS: Rewrite[] = [
  [/: pass cohort\.group_id from the catalog\./g, ': choose one under Who.'],
  [/There is no ([A-Za-z ]+?) with (?:id [\d, ]+|that id)\.(?: Use [^.]*\.)?/g, (_m, what) => `That ${what} could not be found. It may have been removed.`],
  [/^"[^"]*" is not a stored measure\..*$/s, 'That measure is not one this app records. Choose one from the list.'],
  [/^"[^"]*" is not something I can count\..*$/s, 'That is not something this app counts. Choose one from the list.'],
  [/"[^"]*" is not a [a-z ]+ I can read\. Use YYYY-MM-DD\./g, 'One of the dates could not be read.'],
  [/ \(YYYY-MM-DD\)/g, ''],
  [/Use coach_activity for/g, 'See “What each coach did” for'],
  [/One of the dreamers to leave out is not in the catalog\..*$/s, 'One of the dreamers to leave out could not be found.'],
  [/: say that Dream Coach does not hold bookings, and do not suggest another screen for them\./g, '.'],
  [/ Members’ own values from first to latest can still be compared: use compare_cohorts by group \(first to latest\), which says when values came before the group’s first session\./g, ' “Compare orgs, groups or coaches” can still compare members’ own values from first to latest.'],
  [/^(.+) has no session with id \d+\.$/s, (_m, group) => `${group} has no such session. Choose a session from the list.`],
];

/** Words a person should never read in a note: instructions to the AI, and settings by their internal names. */
export const FOR_THE_AI = /\b(?:catalog|pass|yourself|quote|repeat|[Ss]ay|[Ss]aying)\b|\b[a-z]+_[a-z_]+\b/;

const apply = (text: string, rules: Rewrite[]) => rules.reduce((t, [re, to]) => t.replace(re, to as never), text).replace(/\s{2,}/g, ' ').trim();

/** One caveat or note, for a person. */
export const noteForPerson = (text: string): string => apply(text, TEXT);

/** An analysis's error message, for a person. Anything still written for the AI becomes a plain general message. */
export function errorForPerson(text: string | undefined | null): string {
  const out = apply(apply(text ?? '', ERRORS), TEXT);
  return out && !FOR_THE_AI.test(out) ? out : 'This analysis could not be worked out with these settings. Check the choices above and try again.';
}

/** A result as a person reads it: the same table, chart and figures; caveats and method notes in plain words. */
export function displayForPerson<T extends Pick<InsightResult, 'caveats' | 'method'>>(d: T): T {
  return {
    ...d,
    caveats: d.caveats.map(noteForPerson).filter(Boolean),
    method: { ...d.method, notes: d.method.notes.map(noteForPerson).filter(Boolean) },
  };
}
