/** Hooks for orgs, people, invite links and surveys. */
import { useMemo } from 'react';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { del, get, patch, post } from './client';
import { useAuth } from '@/auth/AuthContext';
import { put } from './client';
import type { CreatedDummy, DeletedDummies, DummyAccountInput, DummyDefaults, AuthState, InviteLink, MySurvey, MySurveyDetail, OrgSummary, Person, Role, SurveyAnswerValue, SurveyComparison, SurveyDetail, SurveyQuestion, SurveyQuestionInput, SurveyResponse, SurveyResults, SurveySettings, SurveySummary } from '@shared/types';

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
  useAdminMutation<{ id: number; name?: string; views?: Role[]; landingView?: Role; orgIds?: number[]; password?: string; coachUserId?: number | null }, Person>(({ id, ...b }) => patch(`/admin/people/${id}`, b));

/* Dummy accounts (owner decision #188). */
export const useDummyDefaults = (enabled = true) => useQuery<DummyDefaults>({ queryKey: ['admin', 'dummy-defaults'], queryFn: () => get('/admin/people/dummy-defaults'), enabled, staleTime: 0, gcTime: 0 });
export const useCreateDummies = () => useAdminMutation<DummyAccountInput, { accounts: CreatedDummy[] }>((b) => post('/admin/people/dummies', b));
export const useDeleteDummy = () => useAdminMutation<number, { ok: true }>((id) => del(`/admin/people/${id}/dummy`));
export const useDeleteAllDummies = () => useAdminMutation<void, DeletedDummies>(() => del('/admin/people/dummies'));
/** Ends this browser's session and signs it in as a dummy dreamer. The caller reloads the app. */
export const signInAsDummy = (userId: number) => post<AuthState>('/auth/sign-in-as', { userId });

export interface LinkBody { orgId?: number; label?: string; views?: Role[]; coachUserId?: number | null; active?: boolean; maxUses?: number | null; expiresAt?: string | null; regenerate?: boolean }
export const useCreateLink = () => useAdminMutation<LinkBody, InviteLink>((b) => post('/admin/invites', b));
export const useUpdateLink = () => useAdminMutation<LinkBody & { id: number }, InviteLink>(({ id, ...b }) => patch(`/admin/invites/${id}`, b));
export const useDeleteLink = () => useAdminMutation<number, { ok: true }>((id) => del(`/admin/invites/${id}`));

export const useAdminSurveys = () => useQuery<SurveySummary[]>({ queryKey: ['admin', 'surveys'], queryFn: () => get('/admin/surveys') });
export const useAdminSurvey = (id: number | null) => useQuery<SurveyDetail>({ queryKey: ['admin', 'survey', id], queryFn: () => get(`/admin/surveys/${id}`), enabled: id != null });
export interface ResultFilters { orgId: number | null; view: Role | null; from: string; to: string; compare: boolean }
export function filterQuery(f: ResultFilters): string {
  const p = new URLSearchParams();
  if (f.orgId != null) p.set('orgId', String(f.orgId));
  if (f.view) p.set('view', f.view);
  if (f.from) p.set('from', new Date(`${f.from}T00:00:00`).toISOString());
  if (f.to) p.set('to', new Date(`${f.to}T23:59:59.999`).toISOString());
  if (f.compare) p.set('compare', '1');
  const s = p.toString();
  return s ? `?${s}` : '';
}
export const useSurveyResults = (id: number, f: ResultFilters) => useQuery<SurveyResults>({ queryKey: ['admin', 'survey', id, 'results', filterQuery(f)], queryFn: () => get(`/admin/surveys/${id}/results${filterQuery(f)}`), placeholderData: (prev) => prev });
export const useSurveyResponses = (id: number, f: ResultFilters, enabled: boolean) => useQuery<SurveyResponse[]>({ queryKey: ['admin', 'survey', id, 'responses', filterQuery(f)], queryFn: () => get(`/admin/surveys/${id}/responses${filterQuery(f)}`), enabled });
export interface SurveyBody { title?: string; description?: string; anonymous?: boolean; questions?: SurveyQuestionInput[]; status?: 'open' | 'closed'; settings?: Partial<SurveySettings> }
export const useCreateSurvey = () => useAdminMutation<SurveyBody, SurveyDetail>((b) => post('/admin/surveys', b));
export const useUpdateSurvey = () => useAdminMutation<SurveyBody & { id: number }, SurveyDetail>(({ id, ...b }) => patch(`/admin/surveys/${id}`, b));
export const useDeleteSurvey = () => useAdminMutation<number, { ok: true }>((id) => del(`/admin/surveys/${id}`));
export const useDuplicateSurvey = () => useAdminMutation<number, SurveyDetail>((id) => post(`/admin/surveys/${id}/duplicate`));
export interface Audience { orgIds: number[] | 'all'; views: Role[]; includeDummy?: boolean }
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

export const VIEW_LABEL: Record<Role, string> = { dreamer: 'Dreamer', coach: 'Coach', director: 'Director', admin: 'Admin' };
export const inviteUrl = (token: string) => `${window.location.origin}/join/${token}`;

export const saveSurveyDraft = (id: number, answers: Record<number, SurveyAnswerValue>) => put(`/surveys/${id}/draft`, { answers });

export const useSurveyComparison = (ids: number[], f: { orgId: number | null; view: Role | null; matched: boolean }) => {
  const p = new URLSearchParams({ ids: ids.join(',') });
  if (f.orgId != null) p.set('orgId', String(f.orgId));
  if (f.view) p.set('view', f.view);
  if (f.matched) p.set('matched', '1');
  return useQuery<SurveyComparison>({ queryKey: ['admin', 'survey-compare', p.toString()], queryFn: () => get(`/admin/surveys/compare?${p}`), enabled: ids.length >= 2, placeholderData: (prev) => prev });
};

/* ---------- Which surveys can be compared with which ---------- */
/** Mirrors the server's compareSurveys: two questions match when wording, type and scale or choices are the same. */
const norm = (t: string) => t.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() || t.trim().toLowerCase();
const COMPARABLE = ['scale', 'stars', 'number', 'single_choice', 'multi_choice', 'yes_no'];
const signature = (q: SurveyQuestion) => [norm(q.prompt), q.type, q.type === 'scale' || q.type === 'stars' ? `${q.min}-${q.max}` : '', q.type === 'single_choice' || q.type === 'multi_choice' ? q.options.map(norm).join('|') : ''].join('#');

/**
 * For the surveys given (sent ones), how many questions each pair has in common. `shared(a, b)` is null while
 * the questions are still loading, so callers can avoid saying "nothing in common" too early.
 */
export function useSharedQuestions(ids: number[], enabled = true) {
  const results = useQueries({
    queries: ids.map((id) => ({ queryKey: ['admin', 'survey', id], queryFn: () => get<SurveyDetail>(`/admin/surveys/${id}`), enabled, staleTime: 60_000 })),
  });
  const stamp = results.map((r) => r.dataUpdatedAt).join(',');
  return useMemo(() => {
    const sigs = new Map<number, Set<string>>();
    results.forEach((r, i) => { if (r.data) sigs.set(ids[i]!, new Set(r.data.questions.filter((x) => COMPARABLE.includes(x.type)).map(signature))); });
    const shared = (a: number, b: number): number | null => {
      const x = sigs.get(a), y = sigs.get(b);
      if (!x || !y) return null;
      let n = 0;
      for (const s of x) if (y.has(s)) n++;
      return n;
    };
    return { shared, ready: ids.every((id) => sigs.has(id)) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stamp, ids.join(',')]);
}
