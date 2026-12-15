/**
 * Intention items and their updates (owner decisions #177, #179). One store and one API (`/dreamers/:id/actions`,
 * `…/actions/:aid/updates`, `…/action-updates/:uid`); these hooks give the journey views each item with `isActive`
 * ("+": status 'active') and its updates. A done item (status 'completed') is neither + nor −: `isDone`.
 */
import { useQuery } from '@tanstack/react-query';
import type { RatingCategory } from '@shared/care';
import type { ActionItem, ActionUpdate } from '@shared/types';
import { del, get, patch, post } from './client';
import { useDreamerMutation, type DreamerRef } from './hooks';

export type IntentionUpdate = ActionUpdate & { intentionId: number };
export type Intention = Omit<ActionItem, 'updates'> & { isActive: boolean; isDone: boolean; updates: IntentionUpdate[] };

export const toIntention = (a: ActionItem): Intention => ({
  ...a,
  isActive: a.status === 'active',
  isDone: a.status === 'completed',
  updates: a.updates.map((u) => ({ ...u, intentionId: u.actionId })),
});
const one = (a: ActionItem | null) => (a ? toIntention(a) : null);

/** Every intention item of a dreamer the viewer may see, each with its updates. */
export const useIntentions = (id: DreamerRef, opts?: { enabled?: boolean; refetchInterval?: number }) =>
  useQuery<ActionItem[], Error, Intention[]>({ queryKey: ['dreamer', id, 'actions', 'all'], queryFn: () => get(`/dreamers/${id}/actions?status=all`), select: (list) => list.map(toIntention), ...opts });

export type IntentionSubject = { dreamId: number; category?: undefined } | { category: RatingCategory; dreamId?: undefined };

/** Each write answers with the item as a read would show it now (null when it is Only me while private entries are hidden). */
export const useCreateIntention = (id: DreamerRef) =>
  useDreamerMutation<{ title: string; dreamId?: number | null; category?: RatingCategory | null; sessionId?: number | null; isActive?: boolean }, Intention | null>(id, async ({ isActive, ...input }) =>
    one(await post<ActionItem | null>(`/dreamers/${id}/actions`, { ...input, ...(isActive === false ? { status: 'archived' } : {}) })));
export const useUpdateIntention = (id: DreamerRef) =>
  useDreamerMutation<{ intentionId: number; title?: string; isActive?: boolean; isPrivate?: boolean }, Intention | null>(id, async ({ intentionId, isActive, ...body }) =>
    one(await patch<ActionItem | null>(`/dreamers/${id}/actions/${intentionId}`, { ...body, ...(isActive === undefined ? {} : { status: isActive ? 'active' : 'archived' }) })));
export const useDeleteIntention = (id: DreamerRef) => useDreamerMutation<number, { ok: true }>(id, (intentionId) => del(`/dreamers/${id}/actions/${intentionId}`));
export const useAddIntentionUpdate = (id: DreamerRef) =>
  useDreamerMutation<{ intentionId: number; body: string; sessionId?: number | null }, Intention | null>(id, async ({ intentionId, ...body }) =>
    one(await post<ActionItem | null>(`/dreamers/${id}/actions/${intentionId}/updates`, body)));
export const useEditIntentionUpdate = (id: DreamerRef) =>
  useDreamerMutation<{ updateId: number; body: string }, Intention | null>(id, async ({ updateId, ...body }) => one(await patch<ActionItem | null>(`/dreamers/${id}/action-updates/${updateId}`, body)));
export const useDeleteIntentionUpdate = (id: DreamerRef) => useDreamerMutation<number, { ok: true }>(id, (updateId) => del(`/dreamers/${id}/action-updates/${updateId}`));
