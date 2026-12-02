// Top 3 (pure): each person keeps a ranked list of at most three task ids.

export const MAX_PRIORITIES = 3;

/**
 * Put `taskId` at `rank` (1–3) in a person's list, or take it off (rank null).
 * Inserting pushes lower items down; anything pushed past #3 comes back as `bumped`.
 */
export function assignPriority(list: number[], taskId: number, rank: number | null): { list: number[]; bumped?: number } {
  const without = list.filter((id) => id !== taskId);
  if (rank === null) return { list: without.slice(0, MAX_PRIORITIES) };
  const r = Math.min(Math.max(1, Math.round(rank)), MAX_PRIORITIES);
  const next = [...without];
  next.splice(Math.min(r - 1, next.length), 0, taskId);
  const bumped = next[MAX_PRIORITIES];
  return bumped === undefined ? { list: next.slice(0, MAX_PRIORITIES) } : { list: next.slice(0, MAX_PRIORITIES), bumped };
}

/** What would drop off if `taskId` were placed at `rank` (for a warning before saving). */
export function wouldBump(list: number[], taskId: number, rank: number): number | undefined {
  return assignPriority(list, taskId, rank).bumped;
}

/** Move a task one place up (-1) or down (+1) in the list; no change at either end. */
export function movePriority(list: number[], taskId: number, by: -1 | 1): number[] {
  const i = list.indexOf(taskId);
  const j = i + by;
  if (i === -1 || j < 0 || j >= list.length) return list;
  const next = [...list];
  [next[i], next[j]] = [next[j]!, next[i]!];
  return next;
}
