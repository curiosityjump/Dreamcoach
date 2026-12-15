/**
 * Intention items and their updates (owner decisions #177, #179). One store and one API (`/dreamers/:id/actions`,
 * `…/actions/:aid/updates`, `…/action-updates/:uid`); these hooks give the journey views each item with `isActive`
 * ("+": status 'active') and its updates. A done item (status 'completed') is neither + nor −: `isDone`.
 */
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { RatingCategory } from '@shared/care';
import type { ActionItem, ActionUpdate } from '@shared/types';
import type { ActionTimeline } from '@shared/actionTimeline';
import { localDay } from '@shared/actionTimeline';
import { del, get, patch, post } from './client';
import { useDreamerMutation, type DreamerRef } from './hooks';

export type IntentionUpdate = ActionUpdate & { intentionId: number };
export type Intention = Omit<ActionItem, 'updates'> & { isActive: boolean; isDone: boolean; updates: IntentionUpdate[] };

/**
 * The day an update happened (owner decisions #185, #186): the day its writer picked, the same for every viewer. An
 * update written before #186 has none stored and reads as the day of its moment in this browser's own days.
 */
export const updateDay = (u: Pick<ActionUpdate, 'occurredAt' | 'occurredOn'>) => u.occurredOn ?? localDay(new Date(u.occurredAt));

/** Updates in the order of their days, then as they were written; the last is the most recent. */
export const orderUpdates = <U extends ActionUpdate>(list: U[]): U[] =>
  [...list].sort((a, b) => updateDay(a).localeCompare(updateDay(b)) || a.createdAt.localeCompare(b.createdAt) || a.id - b.id);

export const toIntention = (a: ActionItem): Intention => ({
  ...a,
  isActive: a.status === 'active',
  isDone: a.status === 'completed',
  updates: orderUpdates(a.updates).map((u) => ({ ...u, intentionId: u.actionId })),
});
const one = (a: ActionItem | null) => (a ? toIntention(a) : null);

/** Every intention item of a dreamer the viewer may see, each with its updates. */
export const useIntentions = (id: DreamerRef, opts?: { enabled?: boolean; refetchInterval?: number }) =>
  useQuery<ActionItem[], Error, Intention[]>({ queryKey: ['dreamer', id, 'actions', 'all'], queryFn: () => get(`/dreamers/${id}/actions?status=all`), select: (list) => list.map(toIntention), ...opts });

/** What a list of intention items is about: a dream, an area, or (in the session grid's last row) neither. */
export type IntentionSubject =
  | { dreamId: number; category?: undefined; other?: undefined }
  | { category: RatingCategory; dreamId?: undefined; other?: undefined }
  | { other: true; dreamId?: undefined; category?: undefined };

/**
 * Puts the item a write answered with straight into the list, so what was just typed shows at once (and an update
 * box can open beside a new item) before the list is fetched again.
 */
function putInList(qc: QueryClient, id: DreamerRef, item: ActionItem | null) {
  if (!item) return;
  qc.setQueryData<ActionItem[]>(['dreamer', id, 'actions', 'all'], (list) =>
    list ? (list.some((x) => x.id === item.id) ? list.map((x) => (x.id === item.id ? item : x)) : [...list, item]) : list);
}

/** Each write answers with the item as a read would show it now (null when it is Only me while private entries are hidden). */
export const useCreateIntention = (id: DreamerRef) => {
  const qc = useQueryClient();
  return useDreamerMutation<{ title: string; dreamId?: number | null; category?: RatingCategory | null; sessionId?: number | null; isActive?: boolean;
    /** Told the new item's id before it joins the list (a row showing it as "on its way" swaps it in place). */
    onMade?: (made: Intention | null) => void }, Intention | null>(id, async ({ isActive, onMade, ...input }) => {
    const made = await post<ActionItem | null>(`/dreamers/${id}/actions`, { ...input, ...(isActive === false ? { status: 'archived' } : {}) });
    onMade?.(one(made));
    putInList(qc, id, made);
    return one(made);
  });
};
export const useUpdateIntention = (id: DreamerRef) => {
  const qc = useQueryClient();
  return useDreamerMutation<{ intentionId: number; title?: string; details?: string; isActive?: boolean; status?: ActionItem['status']; timeline?: ActionTimeline | null; isPrivate?: boolean }, Intention | null>(id, async ({ intentionId, isActive, ...body }) => {
    const item = await patch<ActionItem | null>(`/dreamers/${id}/actions/${intentionId}`, { ...body, ...(isActive === undefined ? {} : { status: isActive ? 'active' : 'archived' }) });
    putInList(qc, id, item);
    return one(item);
  });
};
export const useDeleteIntention = (id: DreamerRef) => useDreamerMutation<number, { ok: true }>(id, (intentionId) => del(`/dreamers/${id}/actions/${intentionId}`));
export const useAddIntentionUpdate = (id: DreamerRef) => {
  const qc = useQueryClient();
  return useDreamerMutation<{ intentionId: number; body: string; sessionId?: number | null; /** A day other than today (YYYY-MM-DD). */ occurredOn?: string }, Intention | null>(id, async ({ intentionId, ...body }) => {
    const item = await post<ActionItem | null>(`/dreamers/${id}/actions/${intentionId}/updates`, body);
    putInList(qc, id, item);
    return one(item);
  });
};
export const useEditIntentionUpdate = (id: DreamerRef) => {
  const qc = useQueryClient();
  return useDreamerMutation<{ updateId: number; body?: string; occurredOn?: string }, Intention | null>(id, async ({ updateId, ...body }) => {
    const item = await patch<ActionItem | null>(`/dreamers/${id}/action-updates/${updateId}`, body);
    putInList(qc, id, item);
    return one(item);
  });
};
export const useDeleteIntentionUpdate = (id: DreamerRef) => useDreamerMutation<number, { ok: true }>(id, (updateId) => del(`/dreamers/${id}/action-updates/${updateId}`));
