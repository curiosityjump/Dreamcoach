/** Hooks for orgs, people, invite links and surveys. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { del, get, patch, post } from './client';
import { useAuth } from '@/auth/AuthContext';
import type { InviteLink, MySurvey, MySurveyDetail, OrgSummary, Person, Role, SurveyAnswerValue, SurveyDetail, SurveyQuestionInput, SurveyResults, SurveySummary } from '@shared/types';

const q = (orgId?: number | null) => (orgId != null ? `?orgId=${orgId}` : '');

export const useOrgs = (enabled = true) => useQuery<OrgSummary[]>({ queryKey: ['admin', 'orgs'], queryFn: () => get('/admin/orgs'), enabled });
export const usePeople = (orgId?: number | null) => useQuery<Person[]>({ queryKey: ['admin', 'people', orgId ?? 'all'], queryFn: () => get(`/admin/people${q(orgId)}`) });
export const useInviteLinks = (orgId?: number | null) => useQuery<InviteLink[]>({ queryKey: ['admin', 'invites', orgId ?? 'all'], queryFn: () => get(`/admin/invites${q(orgId)}`) });

/** After an admin change, everything a Director looks at may have moved. */
function useAdminMutation<V, D>(fn: (v: V) => Promise<D>) {
  const qc = useQueryClient();
  const { refresh } = useAuth();
  return useMutation<D, Error, V>({
    mutationFn: fn,
    onSuccess: () => {
      for (const key of ['admin', 'director', 'coach', 'dreamer', 'surveys']) void qc.invalidateQueries({ queryKey: [key] });
      void refresh();
    },
  });
}

export const useCreateOrg = () => useAdminMutation<{ name: string }, OrgSummary>((b) => post('/admin/orgs', b));
export const useUpdateOrg = () => useAdminMutation<{ id: number; name?: string; archived?: boolean }, OrgSummary>(({ id, ...b }) => patch(`/admin/orgs/${id}`, b));
export const useUpdatePerson = () =>
  useAdminMutation<{ id: number; name?: string; views?: Role[]; landingView?: Role; orgIds?: number[]; password?: string }, Person>(({ id, ...b }) => patch(`/admin/people/${id}`, b));

export interface LinkBody { orgId?: number; label?: string; views?: Role[]; coachUserId?: number | null; active?: boolean; maxUses?: number | null; expiresAt?: string | null; regenerate?: boolean }
export const useCreateLink = () => useAdminMutation<LinkBody, InviteLink>((b) => post('/admin/invites', b));
export const useUpdateLink = () => useAdminMutation<LinkBody & { id: number }, InviteLink>(({ id, ...b }) => patch(`/admin/invites/${id}`, b));
export const useDeleteLink = () => useAdminMutation<number, { ok: true }>((id) => del(`/admin/invites/${id}`));

export const useAdminSurveys = () => useQuery<SurveySummary[]>({ queryKey: ['admin', 'surveys'], queryFn: () => get('/admin/surveys') });
export const useAdminSurvey = (id: number | null) => useQuery<SurveyDetail>({ queryKey: ['admin', 'survey', id], queryFn: () => get(`/admin/surveys/${id}`), enabled: id != null });
export const useSurveyResults = (id: number, orgId?: number | null) => useQuery<SurveyResults>({ queryKey: ['admin', 'survey', id, 'results', orgId ?? 'all'], queryFn: () => get(`/admin/surveys/${id}/results${q(orgId)}`) });
export interface SurveyBody { title?: string; description?: string; anonymous?: boolean; questions?: SurveyQuestionInput[]; status?: 'open' | 'closed' }
export const useCreateSurvey = () => useAdminMutation<SurveyBody, SurveyDetail>((b) => post('/admin/surveys', b));
export const useUpdateSurvey = () => useAdminMutation<SurveyBody & { id: number }, SurveyDetail>(({ id, ...b }) => patch(`/admin/surveys/${id}`, b));
export const useDeleteSurvey = () => useAdminMutation<number, { ok: true }>((id) => del(`/admin/surveys/${id}`));
export const useDuplicateSurvey = () => useAdminMutation<number, SurveyDetail>((id) => post(`/admin/surveys/${id}/duplicate`));
export interface Audience { orgIds: number[] | 'all'; views: Role[] }
export const useSendSurvey = () => useAdminMutation<Audience & { id: number }, SurveyDetail & { added: number }>(({ id, ...b }) => post(`/admin/surveys/${id}/send`, b));
export const audienceSize = (id: number, a: Audience) => post<{ people: number }>(`/admin/surveys/${id}/audience`, a);

export const useMySurveys = () => useQuery<MySurvey[]>({ queryKey: ['surveys', 'mine'], queryFn: () => get('/surveys') });
export const useMySurvey = (id: number) => useQuery<MySurveyDetail>({ queryKey: ['surveys', 'mine', id], queryFn: () => get(`/surveys/${id}`) });
export const useSubmitSurvey = (id: number) => {
  const qc = useQueryClient();
  const { refresh } = useAuth();
  return useMutation<MySurveyDetail, Error, Record<number, SurveyAnswerValue>>({
    mutationFn: (answers) => post(`/surveys/${id}/submit`, { answers }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['surveys'] }); void refresh(); },
  });
};

export const VIEW_LABEL: Record<Role, string> = { dreamer: 'Dreamer', coach: 'Coach', director: 'Director' };
export const inviteUrl = (token: string) => `${window.location.origin}/join/${token}`;
