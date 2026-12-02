/** Hooks for Dream Circle / Dream Accelerator groups and their live sessions. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { get, patch, post } from './client';
import type { FlowStep, GroupDetail, GroupKind, GroupSessionSummary, GroupSessionView, GroupSummary } from '@shared/types';

import type { MySessionMark } from '@shared/types';
export type { MySessionMark };
export type GroupSessionRow = GroupSessionSummary;
export type GroupDetailView = GroupDetail;
export type GroupSessionRoom = GroupSessionView;
export interface GroupCandidate { userId: number; name: string; /** The viewer coaches this dreamer. */ mine?: boolean }
/** How long after a session ends its attendees can still rate it (the server enforces it). */
export const RATING_WINDOW = 'a few days';

export const KIND_NAME: Record<GroupKind, string> = { circle: 'Dream Circle', accelerator: 'Dream Accelerator' };

/** The list is how a member learns their group has started meeting, so it refreshes on its own. */
export const useGroups = (enabled = true) => useQuery<GroupSummary[]>({ queryKey: ['groups', 'list'], queryFn: () => get('/groups'), refetchInterval: 15_000, enabled });
export const useGroup = (id: number) => useQuery<GroupDetailView>({ queryKey: ['groups', 'group', id], queryFn: () => get(`/groups/${id}`), refetchInterval: 15_000 });
export const useCandidates = (id: number, enabled: boolean) => useQuery<GroupCandidate[]>({ queryKey: ['groups', 'candidates', id], queryFn: () => get(`/groups/${id}/candidates`), enabled });
/** A live session is a shared room: everyone's screen follows within a few seconds. */
export const useGroupSession = (sid: number) => useQuery<GroupSessionRoom>({
  queryKey: ['groups', 'session', sid], queryFn: () => get(`/groups/sessions/${sid}`),
  refetchInterval: (q) => (q.state.data?.status === 'ended' ? false : 4_000), retry: false,
});

function useGroupMutation<V, D>(fn: (v: V) => Promise<D>) {
  const qc = useQueryClient();
  return useMutation<D, Error, V>({ mutationFn: fn, onSuccess: () => { void qc.invalidateQueries({ queryKey: ['groups'] }); } });
}
export interface GroupBody { name?: string; kind?: GroupKind; description?: string; orgId?: number | null; facilitatorUserId?: number; accepting?: boolean; archived?: boolean; flow?: FlowStep[] }
export const useCreateGroup = () => useGroupMutation<GroupBody, GroupDetailView>((b) => post('/groups', b));
export const useUpdateGroup = (id: number) => useGroupMutation<GroupBody, GroupDetailView>((b) => patch(`/groups/${id}`, b));
export const useApply = (id: number) => useGroupMutation<{ note: string }, GroupDetailView>((b) => post(`/groups/${id}/apply`, b));
export const useLeave = (id: number) => useGroupMutation<void, { ok: true }>(() => post(`/groups/${id}/leave`));
export const useDecideMember = (id: number) => useGroupMutation<{ userId: number; status: 'member' | 'declined' | 'removed' }, GroupDetailView>(({ userId, status }) => patch(`/groups/${id}/members/${userId}`, { status }));
export const useAddMember = (id: number) => useGroupMutation<number, GroupDetailView>((userId) => post(`/groups/${id}/members`, { userId }));
export const useStartSession = (id: number) => useGroupMutation<{ title?: string }, GroupSessionRoom>((b) => post(`/groups/${id}/sessions`, b));
export const useJoinSession = (sid: number) => useGroupMutation<void, GroupSessionRoom>(() => post(`/groups/sessions/${sid}/join`));
export const useDecideAttendee = (sid: number) => useGroupMutation<{ userId: number; status: 'approved' | 'declined' }, GroupSessionRoom>(({ userId, status }) => patch(`/groups/sessions/${sid}/attendees/${userId}`, { status }));
export const useUpdateSession = (sid: number) => useGroupMutation<{ title?: string; currentStep?: number; flow?: FlowStep[]; status?: 'ended' | 'live' }, GroupSessionRoom>((b) => patch(`/groups/sessions/${sid}`, b));
export const useMarkCheckedIn = (sid: number) => useGroupMutation<void, GroupSessionRoom>(() => post(`/groups/sessions/${sid}/checked-in`));
export const useRateSession = (sid: number) => useGroupMutation<{ value: number; comment: string }, GroupSessionRoom>((b) => post(`/groups/sessions/${sid}/rating`, b));
