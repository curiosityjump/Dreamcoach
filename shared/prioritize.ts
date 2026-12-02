// The Prioritizer (pure): orders a list by asking "Which comes first?" for every pair.
// Pairs go 1v2, 1v3 … 1vN, then 2v3 … until every pair has been compared.
// Order = most comparisons won first. A tie between two goes to whoever won their own comparison.
// A three-way cycle (A beat B, B beat C, C beat A) is settled by asking the person to pick the one
// that goes first; the rest then follow by their own comparison (pick A → A, B, C; pick B → B, C, A).

export type Pair = [string, string];
/** Winner of each pair, keyed by pairKey. */
export type Results = Record<string, string>;
/** A tie group the person settled: groupKey → the one they put first. */
export type Picks = Record<string, string>;

/** The most items one run compares (7 items = 21 questions). */
export const MAX_COMPARE = 7;

export const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
export const groupKey = (ids: string[]) => [...ids].sort().join('|');

/** Every pair, in the order they are asked. */
export function pairs(ids: string[]): Pair[] {
  const out: Pair[] = [];
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) out.push([ids[i]!, ids[j]!]);
  return out;
}

export type Ranking = { order: string[] } | { tie: string[] };

/**
 * Rank by wins. Ties are settled within the tied group by the same rule (wins against each other;
 * for two, their own comparison). A group where everyone is still level is a cycle: it comes back as
 * `{ tie }` until `picks` names who goes first.
 */
export function rank(ids: string[], results: Results, picks: Picks = {}): Ranking {
  const order: string[] = [];
  const tie = settle(ids, results, picks, order);
  return tie ? { tie } : { order };
}

function settle(group: string[], results: Results, picks: Picks, out: string[]): string[] | undefined {
  if (group.length <= 1) {
    out.push(...group);
    return undefined;
  }
  const wins = new Map(group.map((id) => [id, 0]));
  for (const [a, b] of pairs(group)) {
    const w = results[pairKey(a, b)];
    if (w === a || w === b) wins.set(w, wins.get(w)! + 1);
  }
  // Keep the original order inside equal scores so results are stable.
  const sorted = [...group].sort((a, b) => wins.get(b)! - wins.get(a)!);
  const levels: string[][] = [];
  for (const id of sorted) {
    const last = levels[levels.length - 1];
    if (last && wins.get(last[0]!) === wins.get(id)) last.push(id);
    else levels.push([id]);
  }
  if (levels.length === 1) {
    // Everyone in this group is level.
    if (group.length === 2) {
      const [a, b] = group as [string, string];
      const w = results[pairKey(a, b)];
      out.push(...(w === b ? [b, a] : [a, b]));
      return undefined;
    }
    const first = picks[groupKey(group)];
    if (!first || !group.includes(first)) return cycleOrder(group, results);
    out.push(first);
    return settle(group.filter((id) => id !== first), results, picks, out);
  }
  for (const level of levels) {
    const tie = settle(level, results, picks, out);
    if (tie) return tie;
  }
  return undefined;
}

/** Show a cycle in its own order (A, the one A beat, the one that beat…) so it reads naturally. */
function cycleOrder(group: string[], results: Results): string[] {
  const out = [group[0]!];
  while (out.length < group.length) {
    const cur = out[out.length - 1]!;
    const next = group.find((id) => !out.includes(id) && results[pairKey(cur, id)] === cur);
    out.push(next ?? group.find((id) => !out.includes(id))!);
  }
  return out;
}

/**
 * A column's new order after a run: the compared tasks first, in ranked order, then everything else in
 * the order it already had.
 */
export function mergeOrder<T>(current: T[], ranked: T[]): T[] {
  const top = ranked.filter((id) => current.includes(id));
  return [...top, ...current.filter((id) => !top.includes(id))];
}
