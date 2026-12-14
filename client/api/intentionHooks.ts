/** Intentions and their updates (owner decision #177): the journey toward a dream or a rating category. */
import { useQuery } from '@tanstack/react-query';
import type { RatingCategory } from '@shared/care';
import type { Intention } from '@shared/types';
import { del, get, patch, post } from './client';
import { useDreamerMutation, type DreamerRef } from './hooks';

/** Every intention of a dreamer the viewer may see, each with its updates. */
export const useIntentions = (id: DreamerRef, opts?: { enabled?: boolean; refetchInterval?: number }) =>
  useQuery<Intention[]>({ queryKey: ['dreamer', id, 'intentions'], queryFn: () => get(`/dreamers/${id}/intentions`), ...opts });

export type IntentionSubject = { dreamId: number; category?: undefined } | { category: RatingCategory; dreamId?: undefined };

/** Each write answers with the intention as a read would show it now (null when it is Only me while private entries are hidden). */
export const useCreateIntention = (id: DreamerRef) =>
  useDreamerMutation<{ title: string; dreamId?: number | null; category?: RatingCategory | null; sessionId?: number | null; isActive?: boolean }, Intention | null>(id, (input) => post(`/dreamers/${id}/intentions`, input));
export const useUpdateIntention = (id: DreamerRef) =>
  useDreamerMutation<{ intentionId: number; title?: string; isActive?: boolean; isPrivate?: boolean }, Intention | null>(id, ({ intentionId, ...body }) => patch(`/dreamers/${id}/intentions/${intentionId}`, body));
export const useDeleteIntention = (id: DreamerRef) => useDreamerMutation<number, { ok: true }>(id, (intentionId) => del(`/dreamers/${id}/intentions/${intentionId}`));
export const useAddIntentionUpdate = (id: DreamerRef) =>
  useDreamerMutation<{ intentionId: number; body: string; sessionId?: number | null }, Intention | null>(id, ({ intentionId, ...body }) => post(`/dreamers/${id}/intentions/${intentionId}/updates`, body));
export const useEditIntentionUpdate = (id: DreamerRef) =>
  useDreamerMutation<{ updateId: number; body: string }, Intention | null>(id, ({ updateId, ...body }) => patch(`/dreamers/${id}/intention-updates/${updateId}`, body));
export const useDeleteIntentionUpdate = (id: DreamerRef) => useDreamerMutation<number, { ok: true }>(id, (updateId) => del(`/dreamers/${id}/intention-updates/${updateId}`));
