/**
 * Hooks for Dream Credits and program schedules. The dreamer's hooks are only enabled while `auth.credits` is set
 * (the server answers 404 otherwise); the Director's live under ['director', 'credits', ...].
 * Mutations that can change AuthState (the banner, the balance, the Director's pending badge) refresh it.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { del, get, patch, post, put } from './client';
import { useAuth } from '@/auth/AuthContext';
import type { AdjustmentKind, CreditRequestStatus } from '@shared/credits';
import type {
  BulkCreditResult, CreditCandidates, CreditOverview, CreditPersonDetail, CreditProgram, CreditRequestView, DropOptions, EnrollmentView,
  MyCredits, MyProgramSchedule, NewCreditRequest, ProgramDetail, ProgramEventView,
} from '@shared/creditTypes';

const MY_KEY = ['dreamer', 'me', 'credits'] as const;
const SCHEDULE_KEY = ['dreamer', 'me', 'program'] as const;
const DIR = ['director', 'credits'] as const;

/* ---------- dreamer ---------- */

export function useMyCredits() {
  const { auth } = useAuth();
  return useQuery<MyCredits>({ queryKey: MY_KEY, queryFn: () => get('/credits/me'), enabled: !!auth?.credits });
}

/** The program schedule (anyone with an open enrollment; the server answers 404 when there is none). */
export const useMyProgram = (enabled = true) => useQuery<MyProgramSchedule>({ queryKey: SCHEDULE_KEY, queryFn: () => get('/program/me'), enabled });

function useDreamerCreditMutation<V, D>(fn: (v: V) => Promise<D>) {
  const qc = useQueryClient();
  const { refresh } = useAuth();
  return useMutation<D, Error, V>({
    mutationFn: fn,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: MY_KEY });
      void qc.invalidateQueries({ queryKey: SCHEDULE_KEY });
      void refresh();
    },
  });
}

export const useCreateCreditRequest = () => useDreamerCreditMutation<NewCreditRequest, CreditRequestView>((b) => post('/credits/requests', b));
export const useCancelCreditRequest = () => useDreamerCreditMutation<number, CreditRequestView>((id) => post(`/credits/requests/${id}/cancel`));

/* ---------- Director ---------- */

export const useCreditOverview = () => useQuery<CreditOverview>({ queryKey: [...DIR, 'overview'], queryFn: () => get('/credits/director/overview') });
export const useCreditCandidates = (enabled = true) => useQuery<CreditCandidates>({ queryKey: [...DIR, 'candidates'], queryFn: () => get('/credits/director/candidates'), enabled });
export const useCreditPerson = (userId: number | null) =>
  useQuery<CreditPersonDetail>({ queryKey: [...DIR, 'person', userId], queryFn: () => get(`/credits/director/people/${userId}`), enabled: userId != null });
export const useCreditRequests = (status: CreditRequestStatus | 'all' = 'all') =>
  useQuery<CreditRequestView[]>({ queryKey: [...DIR, 'requests', status], queryFn: () => get(`/credits/director/requests?status=${status}`) });
export const usePrograms = () => useQuery<CreditProgram[]>({ queryKey: [...DIR, 'programs'], queryFn: () => get('/credits/director/programs') });
export const useProgram = (id: number | null) =>
  useQuery<ProgramDetail>({ queryKey: [...DIR, 'program', id], queryFn: () => get(`/credits/director/programs/${id}`), enabled: id != null });

/** After a Director change: every credit and people screen may have moved, and so may the pending badge. */
function useDirectorCreditMutation<V, D>(fn: (v: V) => Promise<D>) {
  const qc = useQueryClient();
  const { refresh } = useAuth();
  return useMutation<D, Error, V>({
    mutationFn: fn,
    onSuccess: () => {
      for (const key of [['director'], ['coach'], ['dreamer'], ['admin']]) void qc.invalidateQueries({ queryKey: key });
      void refresh();
    },
  });
}

export const useTurnCreditsOn = () =>
  useDirectorCreditMutation<{ programId: number; userIds: number[]; fromMonth?: string | null }, BulkCreditResult>((b) => post('/credits/director/turn-on', b));
export const useSetCredits = () =>
  useDirectorCreditMutation<{ userId: number; programId?: number; on: boolean; note?: string; fromMonth?: string | null }, CreditPersonDetail>(({ userId, ...b }) => post(`/credits/director/people/${userId}/credits`, b));
export interface AdjustmentBody { userId: number; programId: number; kind: AdjustmentKind; amount?: number; month?: string | null; reason: string; reasonVisible: boolean }
export const useAddAdjustment = () => useDirectorCreditMutation<AdjustmentBody, CreditPersonDetail>(({ userId, ...b }) => post(`/credits/director/people/${userId}/adjustments`, b));
export const useUndoAdjustment = () => useDirectorCreditMutation<number, CreditPersonDetail>((id) => post(`/credits/director/adjustments/${id}/undo`));
export const useApproveRequest = () => useDirectorCreditMutation<{ id: number; note?: string }, CreditRequestView>(({ id, ...b }) => post(`/credits/director/requests/${id}/approve`, b));
export const useReturnRequest = () => useDirectorCreditMutation<{ id: number; note: string }, CreditRequestView>(({ id, ...b }) => post(`/credits/director/requests/${id}/return`, b));

export interface ProgramBody { name?: string; description?: string; startMonth?: string; months?: number }
export const useCreateProgram = () => useDirectorCreditMutation<ProgramBody, ProgramDetail>((b) => post('/credits/director/programs', b));
export const useUpdateProgram = () => useDirectorCreditMutation<ProgramBody & { id: number }, ProgramDetail>(({ id, ...b }) => patch(`/credits/director/programs/${id}`, b));

export interface EventBody { title?: string; kind?: ProgramEventView['kind']; startsAt?: string; endsAt?: string | null; location?: string; description?: string }
export const useCreateEvent = () => useDirectorCreditMutation<EventBody & { programId: number }, ProgramEventView>(({ programId, ...b }) => post(`/credits/director/programs/${programId}/events`, b));
export const useUpdateEvent = () => useDirectorCreditMutation<EventBody & { id: number }, ProgramEventView>(({ id, ...b }) => patch(`/credits/director/events/${id}`, b));
export const useDeleteEvent = () => useDirectorCreditMutation<number, { ok: true }>((id) => del(`/credits/director/events/${id}`));
export const useSetAttendance = () => useDirectorCreditMutation<{ id: number; userIds: number[] }, ProgramEventView>(({ id, userIds }) => put(`/credits/director/events/${id}/attendance`, { userIds }));

export const useEnroll = () =>
  useDirectorCreditMutation<{ programId: number; userIds: number[]; startedOn?: string; creditsOn?: boolean; creditsFromMonth?: string | null }, BulkCreditResult>(({ programId, ...b }) => post(`/credits/director/programs/${programId}/enrollments`, b));
export const useDropEnrollment = () => useDirectorCreditMutation<DropOptions & { id: number }, EnrollmentView>(({ id, ...b }) => post(`/credits/director/enrollments/${id}/drop`, b));
export const useCompleteEnrollment = () => useDirectorCreditMutation<{ id: number; endedOn?: string }, EnrollmentView>(({ id, ...b }) => post(`/credits/director/enrollments/${id}/complete`, b));
export const useRejoin = () =>
  useDirectorCreditMutation<{ id: number; programId?: number; startedOn?: string; creditsOn?: boolean; creditsFromMonth?: string | null }, EnrollmentView>(({ id, ...b }) => post(`/credits/director/enrollments/${id}/rejoin`, b));
