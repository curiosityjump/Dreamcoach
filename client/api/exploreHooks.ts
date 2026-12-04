/** Hooks for Explore (Director): the pickers' lists, one analysis, and the Director's saved views. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { del, get, patch, post } from './client';
import type { ExploreCatalog, ExploreInput, ExploreRunResult, ExploreTool, SavedView, SavedViewInput } from '@shared/explore';

export const useExploreCatalog = () => useQuery<ExploreCatalog>({ queryKey: ['explore', 'catalog'], queryFn: () => get('/insights/catalog'), staleTime: 60_000 });

/**
 * Runs when `run` is given. Keyed by the exact settings, so going back to an earlier analysis shows it at once.
 * While new settings of the same analysis are worked out, the previous result stays (dimmed by the page); another
 * analysis never shows the previous one's result.
 */
export function useExploreRun(run: { tool: ExploreTool; input: ExploreInput; key: string } | null) {
  return useQuery<ExploreRunResult>({
    queryKey: ['explore', 'run', run?.tool, run?.key],
    queryFn: () => post('/insights/run', { tool: run!.tool, input: run!.input }),
    enabled: !!run,
    staleTime: 30_000,
    placeholderData: (prev, prevQuery) => (run && prevQuery?.queryKey[2] === run.tool ? prev : undefined),
    retry: false,
  });
}

export const useSavedViews = () => useQuery<SavedView[]>({ queryKey: ['explore', 'views'], queryFn: () => get('/insights/views') });

export function useSaveView() {
  const qc = useQueryClient();
  return useMutation<SavedView, Error, SavedViewInput>({
    mutationFn: (v) => post('/insights/views', v),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['explore', 'views'] }),
  });
}

export function useUpdateView() {
  const qc = useQueryClient();
  return useMutation<SavedView, Error, { id: number } & Partial<SavedViewInput>>({
    mutationFn: ({ id, ...v }) => patch(`/insights/views/${id}`, v),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['explore', 'views'] }),
  });
}

export function useDeleteView() {
  const qc = useQueryClient();
  return useMutation<unknown, Error, number>({
    mutationFn: (id) => del(`/insights/views/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['explore', 'views'] }),
  });
}
