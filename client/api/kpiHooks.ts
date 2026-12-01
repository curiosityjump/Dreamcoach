/** Hooks for Dream Team KPIs and the Dream Team KPI review. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiRequestError, del, get, patch, post } from './client';
import type { Kpi, KpiBoard, KpiEntryInput, KpiInput, KpiReview, KpiReviewPatch, KpiReviewSummary, KpiTeamMember } from '@shared/types';

/** One person's KPIs: mine without a userId; a Director may ask for anyone on the Dream Team. */
export const useKpiBoard = (userId?: number) => useQuery<KpiBoard>({ queryKey: ['kpis', 'board', userId ?? 'me'], queryFn: () => get(`/kpis${userId != null ? `?userId=${userId}` : ''}`), retry: false });
export const useKpiTeam = (enabled = true) => useQuery<KpiTeamMember[]>({ queryKey: ['kpis', 'team'], queryFn: () => get('/kpis/team'), enabled, refetchInterval: 30_000 });
/** Reviews of one person (mine without a userId), newest first. Refreshes so a review that has just started shows up. */
export const useKpiReviews = (userId?: number, enabled = true) => useQuery<KpiReviewSummary[]>({ queryKey: ['kpis', 'reviews', userId ?? 'me'], queryFn: () => get(`/kpis/reviews${userId != null ? `?userId=${userId}` : ''}`), enabled, refetchInterval: 20_000 });
/** The review is gone (discarded on another screen) or was never open to this person. */
export const isGone = (err: unknown) => err instanceof ApiRequestError && (err.status === 404 || err.status === 403);
/**
 * A live review is shared by the Director and the person reviewed: each screen follows the other within a few seconds.
 * Once the server says it is gone there is nothing left to follow, so the refresh stops.
 */
export const useKpiReview = (id: number) => useQuery<KpiReview>({
  queryKey: ['kpis', 'review', id], queryFn: () => get(`/kpis/reviews/${id}`),
  refetchInterval: (q) => (isGone(q.state.error) ? false : q.state.data?.status === 'completed' ? 30_000 : 5_000), retry: false,
});

function useKpiMutation<V, D>(fn: (v: V) => Promise<D>) {
  const qc = useQueryClient();
  return useMutation<D, Error, V>({ mutationFn: fn, onSuccess: () => { void qc.invalidateQueries({ queryKey: ['kpis'] }); } });
}
/** Review edits put the server's answer straight into the cache, so the screen never waits for the next poll. */
function useReviewMutation<V>(id: number, fn: (v: V) => Promise<KpiReview>) {
  const qc = useQueryClient();
  return useMutation<KpiReview, Error, V>({
    mutationFn: fn,
    onSuccess: (review) => {
      // A poll that left before this save would bring back the older version: drop it.
      void qc.cancelQueries({ queryKey: ['kpis', 'review', id] });
      qc.setQueryData(['kpis', 'review', id], review);
      void qc.invalidateQueries({ queryKey: ['kpis'], predicate: (q) => q.queryKey[1] !== 'review' });
    },
  });
}

export const useCreateKpi = () => useKpiMutation<KpiInput, Kpi>((b) => post('/kpis', b));
export const useUpdateKpi = () => useKpiMutation<{ id: number } & KpiInput, Kpi>(({ id, ...b }) => patch(`/kpis/${id}`, b));
export const useAddKpiEntry = (kpiId: number) => useKpiMutation<KpiEntryInput, Kpi>((b) => post(`/kpis/${kpiId}/entries`, b));
export const useUpdateKpiEntry = () => useKpiMutation<{ entryId: number } & KpiEntryInput, Kpi>(({ entryId, ...b }) => patch(`/kpis/entries/${entryId}`, b));
export const useDeleteKpiEntry = () => useKpiMutation<number, Kpi>((entryId) => del(`/kpis/entries/${entryId}`));
export const useStartKpiReview = () => useKpiMutation<number, KpiReview>((subjectUserId) => post('/kpis/reviews', { subjectUserId }));
export const useUpdateKpiReview = (id: number) => useReviewMutation<KpiReviewPatch>(id, (b) => patch(`/kpis/reviews/${id}`, b));
export const useRecordReviewValue = (id: number) => useReviewMutation<{ kpiId: number; value: number; note?: string }>(id, (b) => post(`/kpis/reviews/${id}/entries`, b));
export const useDeleteKpiReview = () => useKpiMutation<number, { ok: true }>((id) => del(`/kpis/reviews/${id}`));
