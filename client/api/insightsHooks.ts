/** Hooks for "Ask the data" (Director). The conversation itself lives in the page's own state, never on the server. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { get, post } from './client';
import type { InsightsAnswer, InsightsAskInput, InsightsStatus } from '@shared/insights';

/** Whether the server has the AI service set up, the limits, and example questions. */
export const useInsightsStatus = (enabled = true) => useQuery<InsightsStatus>({ queryKey: ['insights', 'status'], queryFn: () => get('/insights/status'), enabled, staleTime: 60_000, retry: false });

export function useAskData() {
  const qc = useQueryClient();
  return useMutation<InsightsAnswer, Error, InsightsAskInput>({
    mutationFn: (input) => post('/insights/ask', input),
    onSuccess: (answer) => { qc.setQueryData<InsightsStatus>(['insights', 'status'], (s) => (s ? { ...s, remainingThisHour: answer.remainingThisHour, demoRemainingToday: answer.demoRemainingToday } : s)); },
  });
}
