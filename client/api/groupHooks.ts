/** Hooks for Dream Circle / Dream Accelerator groups, their live sessions, and session plans. */
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { del, get, patch, post, put } from './client';
import type {
  GroupDetail, GroupKind, GroupSessionUnchanged, GroupSessionView, GroupSummary, PlanBlockInput, PlanBody, PlanLibrary,
  PollAnswerValue, QuickPollBody, SavePlanBody, SavePlanResult, SessionPlan, StartSessionBody, UpdateSessionBody,
} from '@shared/types';

import type { MySessionMark } from '@shared/types';
export type { MySessionMark };
export type GroupDetailView = GroupDetail;
export type GroupSessionRoom = GroupSessionView;
export interface GroupCandidate { userId: number; name: string; /** The viewer coaches this dreamer. */ mine?: boolean }
/** How long after a session ends its attendees can still rate it (the server enforces it). */
export const RATING_WINDOW = 'a few days';

export const KIND_NAME: Record<GroupKind, string> = { circle: 'Dream Circle', accelerator: 'Dream Accelerator' };

const sessionKey = (sid: number) => ['groups', 'session', sid] as const;
const PLANS_KEY = ['groups', 'plans'] as const;
const planKey = (id: number) => ['groups', 'plan', id] as const;

/** The list is how a member learns their group has started meeting, so it refreshes on its own. */
export const useGroups = (enabled = true) => useQuery<GroupSummary[]>({ queryKey: ['groups', 'list'], queryFn: () => get('/groups'), refetchInterval: 15_000, enabled });
export const useGroup = (id: number) => useQuery<GroupDetailView>({ queryKey: ['groups', 'group', id], queryFn: () => get(`/groups/${id}`), refetchInterval: 15_000 });
export const useCandidates = (id: number, enabled: boolean) => useQuery<GroupCandidate[]>({ queryKey: ['groups', 'candidates', id], queryFn: () => get(`/groups/${id}/candidates`), enabled });

/**
 * A live session is a shared room: everyone's screen follows within a couple of seconds. Each request carries the
 * version of what this screen already shows; when nothing the viewer can see has changed the server answers with a
 * few bytes and the cached object is kept as it is (same reference, so nothing re-renders).
 */
export function useGroupSession(sid: number) {
  const qc = useQueryClient();
  const key = sessionKey(sid);
  return useQuery<GroupSessionRoom>({
    queryKey: key,
    queryFn: async () => {
      const prev = qc.getQueryData<GroupSessionRoom>(key);
      const r = await get<GroupSessionRoom | GroupSessionUnchanged>(`/groups/sessions/${sid}${prev ? `?since=${encodeURIComponent(prev.version)}` : ''}`);
      return 'unchanged' in r ? prev! : r;
    },
    refetchInterval: (q) => (q.state.data?.status === 'ended' ? false : 2_000),
    retry: false,
    staleTime: 0,
  });
}

/** True while a live session has had no good answer from the server for a while: what is on screen may be old. */
export function useSessionStale(q: UseQueryResult<GroupSessionRoom>) {
  const [, tick] = useState(0);
  const live = q.data?.status === 'live';
  useEffect(() => {
    if (!live) return;
    const t = window.setInterval(() => tick((n) => n + 1), 2_000);
    return () => window.clearInterval(t);
  }, [live]);
  // Only when requests are failing (or the phone is offline): a tab that was in the background simply catches up.
  const failing = q.errorUpdatedAt > q.dataUpdatedAt || q.fetchStatus === 'paused';
  return live && failing && Date.now() - q.dataUpdatedAt > 10_000;
}

function useGroupMutation<V, D>(fn: (v: V) => Promise<D>) {
  const qc = useQueryClient();
  return useMutation<D, Error, V>({ mutationFn: fn, onSuccess: () => { void qc.invalidateQueries({ queryKey: ['groups'] }); } });
}

/**
 * Every change inside a session answers with the caller's fresh view of it. A check already on its way to the
 * server is dropped first, so it cannot paint older state over the answer.
 */
function useSessionMutation<V>(sid: number, fn: (v: V) => Promise<GroupSessionRoom>, lists = false) {
  const qc = useQueryClient();
  const key = sessionKey(sid);
  return useMutation<GroupSessionRoom, Error, V>({
    mutationFn: fn,
    onMutate: async () => { await qc.cancelQueries({ queryKey: key }); },
    onSuccess: async (data) => {
      await qc.cancelQueries({ queryKey: key });
      qc.setQueryData(key, data);
      if (lists) { void qc.invalidateQueries({ queryKey: ['groups', 'list'] }); void qc.invalidateQueries({ queryKey: ['groups', 'group'] }); }
    },
  });
}

export interface GroupBody { name?: string; kind?: GroupKind; description?: string; orgId?: number | null; facilitatorUserId?: number; accepting?: boolean; archived?: boolean; flow?: PlanBlockInput[] }
export const useCreateGroup = () => useGroupMutation<GroupBody, GroupDetailView>((b) => post('/groups', b));
export const useUpdateGroup = (id: number) => useGroupMutation<GroupBody, GroupDetailView>((b) => patch(`/groups/${id}`, b));
export const useApply = (id: number) => useGroupMutation<{ note: string }, GroupDetailView>((b) => post(`/groups/${id}/apply`, b));
export const useLeave = (id: number) => useGroupMutation<void, { ok: true }>(() => post(`/groups/${id}/leave`));
export const useDecideMember = (id: number) => useGroupMutation<{ userId: number; status: 'member' | 'declined' | 'removed' }, GroupDetailView>(({ userId, status }) => patch(`/groups/${id}/members/${userId}`, { status }));
export const useAddMember = (id: number) => useGroupMutation<number, GroupDetailView>((userId) => post(`/groups/${id}/members`, { userId }));
export function useStartSession(id: number) {
  const qc = useQueryClient();
  return useMutation<GroupSessionRoom, Error, StartSessionBody>({
    mutationFn: (b) => post(`/groups/${id}/sessions`, b),
    onSuccess: (s) => {
      qc.setQueryData(sessionKey(s.id), s);
      void qc.invalidateQueries({ queryKey: ['groups', 'list'] });
      void qc.invalidateQueries({ queryKey: ['groups', 'group'] });
    },
  });
}

/* ---------- Inside a session ---------- */
export const useJoinSession = (sid: number) => useSessionMutation<void>(sid, () => post(`/groups/sessions/${sid}/join`));
export const useDecideAttendee = (sid: number) => useSessionMutation<{ userId: number; status: 'approved' | 'declined' }>(sid, ({ userId, status }) => patch(`/groups/sessions/${sid}/attendees/${userId}`, { status }));
/** Title, parts, ending and reopening. Ending and reopening also refresh the group lists. */
export const useUpdateSession = (sid: number) => useSessionMutation<UpdateSessionBody>(sid, (b) => patch(`/groups/sessions/${sid}`, b), true);
/** The facilitator moves the whole group to a part. */
export const useMoveGroup = (sid: number) => useSessionMutation<string>(sid, (currentBlockId) => patch(`/groups/sessions/${sid}`, { currentBlockId }));
export const useMarkCheckedIn = (sid: number) => useSessionMutation<void>(sid, () => post(`/groups/sessions/${sid}/checked-in`));
export const useRateSession = (sid: number) => useSessionMutation<{ value: number; comment: string }>(sid, (b) => post(`/groups/sessions/${sid}/rating`, b), true);
/** Bring one person (userId) or everyone (no userId) back to where the group is. */
export const useBring = (sid: number) => useSessionMutation<{ userId?: number }>(sid, (b) => post(`/groups/sessions/${sid}/bring`, b));
export const useLockBlock = (sid: number) => useSessionMutation<{ blockId: string; locked: boolean }>(sid, ({ blockId, locked }) => post(`/groups/sessions/${sid}/blocks/${encodeURIComponent(blockId)}/lock`, { locked }));
export const usePollAction = (sid: number) => useSessionMutation<{ blockId: string; action: 'open' | 'close' | 'reset' | 'hide' }>(sid, ({ blockId, action }) => post(`/groups/sessions/${sid}/blocks/${encodeURIComponent(blockId)}/poll`, { action }));
export const useAnswerPoll = (sid: number) => useSessionMutation<{ blockId: string; value: PollAnswerValue }>(sid, ({ blockId, value }) => put(`/groups/sessions/${sid}/blocks/${encodeURIComponent(blockId)}/answer`, { value }));
export const useClearAnswer = (sid: number) => useSessionMutation<string>(sid, (blockId) => del(`/groups/sessions/${sid}/blocks/${encodeURIComponent(blockId)}/answer`));
export const useQuickPoll = (sid: number) => useSessionMutation<QuickPollBody>(sid, (b) => post(`/groups/sessions/${sid}/quick-poll`, b));

/**
 * An attendee opens another part (a block id) or goes back to the group (null). The screen changes at once and
 * is put back if the server says no (the part was locked a moment ago).
 */
export function useSetPosition(sid: number) {
  const qc = useQueryClient();
  const key = sessionKey(sid);
  return useMutation<GroupSessionRoom, Error, string | null, { prev?: GroupSessionRoom }>({
    mutationFn: (blockId) => post(`/groups/sessions/${sid}/position`, { blockId }),
    onMutate: async (blockId) => {
      await qc.cancelQueries({ queryKey: key });
      const prev = qc.getQueryData<GroupSessionRoom>(key);
      if (prev?.me) {
        const follow = blockId == null || blockId === prev.currentBlockId;
        qc.setQueryData<GroupSessionRoom>(key, { ...prev, me: { ...prev.me, following: follow, atBlockId: follow ? prev.currentBlockId : blockId } });
      }
      return { prev };
    },
    onError: (_e, _v, ctx) => { if (ctx?.prev) qc.setQueryData(key, ctx.prev); void qc.invalidateQueries({ queryKey: key }); },
    onSuccess: async (data) => { await qc.cancelQueries({ queryKey: key }); qc.setQueryData(key, data); },
  });
}

export function useSavePlan(sid: number) {
  const qc = useQueryClient();
  const key = sessionKey(sid);
  return useMutation<SavePlanResult, Error, SavePlanBody>({
    mutationFn: (b) => post(`/groups/sessions/${sid}/save-plan`, b),
    onSuccess: async (r) => {
      await qc.cancelQueries({ queryKey: key });
      qc.setQueryData(key, r.session);
      void qc.invalidateQueries({ queryKey: PLANS_KEY });
      void qc.invalidateQueries({ queryKey: ['groups', 'plan'] });
      void qc.invalidateQueries({ queryKey: ['groups', 'group'] });
    },
  });
}

/* ---------- Session plans (a coach's or Director's own library) ---------- */
export const usePlans = (enabled = true) => useQuery<PlanLibrary>({ queryKey: PLANS_KEY, queryFn: () => get('/groups/plans'), enabled });
export const fetchPlan = (id: number) => get<SessionPlan>(`/groups/plans/${id}`);
export const usePlan = (id: number) => useQuery<SessionPlan>({ queryKey: planKey(id), queryFn: () => fetchPlan(id), retry: false, enabled: Number.isFinite(id) });
export function useCreatePlan() {
  const qc = useQueryClient();
  return useMutation<SessionPlan, Error, PlanBody>({
    mutationFn: (b) => post('/groups/plans', b),
    onSuccess: (p) => { qc.setQueryData(planKey(p.id), p); void qc.invalidateQueries({ queryKey: PLANS_KEY }); },
  });
}
export function useUpdatePlan(id: number) {
  const qc = useQueryClient();
  return useMutation<SessionPlan, Error, Pick<PlanBody, 'name' | 'description' | 'blocks'>>({
    mutationFn: (b) => patch(`/groups/plans/${id}`, b),
    onSuccess: (p) => { qc.setQueryData(planKey(p.id), p); void qc.invalidateQueries({ queryKey: PLANS_KEY }); },
  });
}
export function useDeletePlan() {
  const qc = useQueryClient();
  return useMutation<{ ok: true }, Error, number>({
    mutationFn: (id) => del(`/groups/plans/${id}`),
    onSuccess: (_r, id) => { qc.removeQueries({ queryKey: planKey(id) }); void qc.invalidateQueries({ queryKey: PLANS_KEY }); },
  });
}
