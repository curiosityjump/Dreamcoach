/**
 * Dreamers are never named to the AI service. Before anything is sent, names are swapped for the person's
 * pseudonym ("Dreamer C"); when the answer comes back, pseudonyms are swapped for names again, for the Director.
 */
import type { Person } from './analytics.ts';

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const EDGE_L = '(?<![\\p{L}\\p{N}])';
const EDGE_R = '(?![\\p{L}\\p{N}])';
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
/** First names that are also everyday words: left as typed, because "hope" or "grace" in a question is rarely a person. */
const ORDINARY = new Set(['hope', 'grace', 'faith', 'joy', 'will', 'may', 'april', 'june', 'august', 'summer', 'autumn', 'dawn', 'eve', 'rose', 'ivy', 'sky', 'mark', 'art', 'bill', 'pat', 'sue', 'drew', 'chase', 'miles', 'rich', 'frank', 'angel', 'destiny', 'harmony', 'charity', 'patience', 'christian', 'star', 'sunny', 'holly', 'iris', 'jade', 'pearl', 'ruby', 'amber', 'olive', 'page', 'guy', 'dean', 'earl', 'duke', 'king', 'prince', 'baby', 'honor', 'justice', 'love', 'mercy', 'coach', 'dream', 'dreamer', 'director', 'team']);

const firstOf = (name: string) => name.trim().split(/\s+/)[0] ?? '';

/** Replace dreamers' names (full names; first names when only one dreamer has it) and any email address. */
export function scrubNames(text: string, people: Person[]): { text: string; replaced: string[] } {
  let out = text.replace(EMAIL, '[email]');
  const replaced = new Set<string>();
  const swap = (needle: string, p: Person, flags: string) => {
    if (needle.length < 2) return;
    out = out.replace(new RegExp(`${EDGE_L}${esc(needle).replace(/\s+/g, '\\s+')}${EDGE_R}`, flags), () => { replaced.add(p.name); return p.pseudonym; });
  };
  for (const p of [...people].sort((a, b) => b.name.length - a.name.length)) if (p.name.trim().includes(' ')) swap(p.name.trim(), p, 'giu');
  const counts = new Map<string, number>();
  for (const p of people) counts.set(firstOf(p.name).toLowerCase(), (counts.get(firstOf(p.name).toLowerCase()) ?? 0) + 1);
  for (const p of people) {
    const first = firstOf(p.name);
    // Exact capitalisation only, and never an everyday word.
    if (first.length < 3 || counts.get(first.toLowerCase()) !== 1 || ORDINARY.has(first.toLowerCase()) || first[0] === first[0]!.toLowerCase()) continue;
    swap(first, p, 'gu');
  }
  return { text: out, replaced: [...replaced] };
}

/** Put real names back where the model wrote a pseudonym. */
export function restoreNames(text: string, people: Person[]): string {
  const by = new Map(people.map((p) => [p.pseudonym, p.name]));
  return text.replace(/Dreamer ([A-Z]{1,3})(?![A-Za-z])/g, (whole) => by.get(whole) ?? whole);
}
