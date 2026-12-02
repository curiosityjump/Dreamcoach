/** Hooks for People › Add account, "Confirm it's you" and the Admin assistant (Admin view only). */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { get, post } from './client';
import { useAuth } from '@/auth/AuthContext';
import type { Person, Role } from '@shared/types';
import type { AssistantCommandInput, AssistantReply, AssistantRunResult, AssistantStatus, AuditEntry, StepUpStatus } from '@shared/adminAssistant';

const STATUS = ['admin', 'assistant', 'status'];

/** Whether the server has the AI service set up, the limits, and how long this session stays confirmed. */
export const useAssistantStatus = (enabled = true) =>
  useQuery<AssistantStatus>({ queryKey: STATUS, queryFn: () => get('/admin/assistant/status'), enabled, staleTime: 30_000, retry: false });
export const useAssistantAudit = () => useQuery<AuditEntry[]>({ queryKey: ['admin', 'assistant', 'audit'], queryFn: () => get('/admin/assistant/audit') });

function useSetStepUp() {
  const qc = useQueryClient();
  return (s: StepUpStatus) => qc.setQueryData<AssistantStatus>(STATUS, (old) => (old ? { ...old, ...s } : old));
}
export function useStepUp() {
  const set = useSetStepUp();
  return useMutation<StepUpStatus, Error, string>({ mutationFn: (password) => post('/admin/step-up', { password }), onSuccess: set });
}
export function useLockStepUp() {
  const set = useSetStepUp();
  return useMutation<StepUpStatus, Error, void>({ mutationFn: () => post('/admin/step-up/lock'), onSuccess: set });
}

export function useAssistantCommand() {
  const qc = useQueryClient();
  return useMutation<AssistantReply, Error, AssistantCommandInput>({
    mutationFn: (input) => post('/admin/assistant/command', input),
    // Fetch the status again rather than patch it: the confirmation's time left is counted from when it was read.
    onSettled: () => void qc.invalidateQueries({ queryKey: STATUS }),
  });
}

/** After anything changes, every Admin and Director list may have moved. */
function useRefreshAll() {
  const qc = useQueryClient();
  const { refresh } = useAuth();
  return () => { for (const key of ['admin', 'director', 'coach', 'dreamer', 'surveys']) void qc.invalidateQueries({ queryKey: [key] }); void refresh(); };
}
export function useRunPlan() {
  const refresh = useRefreshAll();
  return useMutation<AssistantRunResult, Error, { id: string; confirm: number[] }>({ mutationFn: ({ id, confirm }) => post(`/admin/assistant/plans/${id}/run`, { confirm }), onSuccess: refresh });
}
export const useCancelPlan = () => useMutation<{ ok: true }, Error, string>({ mutationFn: (id) => post(`/admin/assistant/plans/${id}/cancel`) });

export interface NewAccount { name: string; email: string; password: string; views: Role[]; orgIds: number[]; coachUserId: number | null }
export function useCreateAccount() {
  const refresh = useRefreshAll();
  return useMutation<Person, Error, NewAccount>({ mutationFn: (b) => post('/admin/people', b), onSuccess: refresh });
}
export const generatePassword = () => post<{ password: string }>('/admin/people/generate-password');

/** Copy text; falls back to selecting it in a field when the clipboard is not available. */
export async function copyText(text: string, fallback?: HTMLTextAreaElement | null): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* fall through */ }
  if (fallback) { fallback.focus(); fallback.select(); try { return document.execCommand('copy'); } catch { return false; } }
  return false;
}

export const loginUrl = () => `${window.location.origin}/login`;
