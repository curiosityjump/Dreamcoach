/** Hooks for team projects (coaches and directors) and Director data export / import. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { del, get, patch, post, put } from './client';
import type {
  ChecklistOp, DueKind, ExportDataset, ImportDataset, ImportResult, LabelOp, MyTask, ProjectDetail, ProjectSummary, Task, TaskComment, TaskPriority, TeamIdea, TeamMember,
  TeamPriorities, ThinkAlert, ThinkApplyItem, ThinkItemCore, ThinkMade, ThinkPlan, ThinkSent, ThinkSkipped, ThinkStatus,
} from '@shared/types';

export const useProjects = () => useQuery<ProjectSummary[]>({ queryKey: ['team', 'projects'], queryFn: () => get('/team/projects') });
export const useProject = (id: number) => useQuery<ProjectDetail>({ queryKey: ['team', 'project', id], queryFn: () => get(`/team/projects/${id}`), refetchInterval: 20_000 });
export const useMyTasks = () => useQuery<MyTask[]>({ queryKey: ['team', 'my-tasks'], queryFn: () => get('/team/my-tasks') });
export const useTeamMembers = () => useQuery<TeamMember[]>({ queryKey: ['team', 'members'], queryFn: () => get('/team/members'), staleTime: 60_000 });
export const useTaskComments = (taskId: number | null) => useQuery<TaskComment[]>({ queryKey: ['team', 'comments', taskId], queryFn: () => get(`/team/tasks/${taskId}/comments`), enabled: taskId != null });

function useTeamMutation<V, D>(fn: (v: V) => Promise<D>) {
  const qc = useQueryClient();
  return useMutation<D, Error, V>({ mutationFn: fn, onSuccess: () => { void qc.invalidateQueries({ queryKey: ['team'] }); } });
}
export interface ProjectBody { name?: string; description?: string; color?: string; orgId?: number | null; archived?: boolean; columns?: string[] }
/** A change to a task. A content change (anything but a move) carries the `rev` it started from. */
export interface TaskBody {
  rev?: number;
  title?: string; description?: string; columnId?: number; assigneeId?: number | null; dueOn?: string | null; dueKind?: DueKind; priority?: TaskPriority;
  /** Place before this task in the column; null = at the end. */
  beforeTaskId?: number | null;
}
/** A new task may bring its labels and checklist; afterwards those change one label or step at a time. */
export interface NewTaskBody extends Omit<TaskBody, 'rev'> { labels?: string[]; checklist?: { text: string; done?: boolean }[] }
export const PROJECT_COLORS = ['teal', 'gold', 'violet', 'rose', 'blue', 'green'] as const;
export const useCreateProject = () => useTeamMutation<ProjectBody, ProjectDetail>((b) => post('/team/projects', b));
export const useUpdateProject = () => useTeamMutation<ProjectBody & { id: number }, ProjectDetail>(({ id, ...b }) => patch(`/team/projects/${id}`, b));
export const useDeleteProject = () => useTeamMutation<number, { ok: true }>((id) => del(`/team/projects/${id}`));
export const useAddColumn = (projectId: number) => useTeamMutation<{ name: string }, ProjectDetail>((b) => post(`/team/projects/${projectId}/columns`, b));
export const useUpdateColumn = (projectId: number) => useTeamMutation<{ columnId: number; name?: string; isDone?: boolean; position?: number }, ProjectDetail>(({ columnId, ...b }) => patch(`/team/projects/${projectId}/columns/${columnId}`, b));
export const useDeleteColumn = (projectId: number) => useTeamMutation<number, ProjectDetail>((columnId) => del(`/team/projects/${projectId}/columns/${columnId}`));
export const useCreateTask = (projectId: number) => useTeamMutation<NewTaskBody, Task>((b) => post(`/team/projects/${projectId}/tasks`, b));
export const useUpdateTask = () => useTeamMutation<TaskBody & { id: number }, Task>(({ id, ...b }) => patch(`/team/tasks/${id}`, b));
export const useDeleteTask = () => useTeamMutation<number, { ok: true }>((id) => del(`/team/tasks/${id}`));
export const useAddComment = (taskId: number) => useTeamMutation<{ body: string }, TaskComment[]>((b) => post(`/team/tasks/${taskId}/comments`, b));
export const useDeleteComment = (taskId: number) => useTeamMutation<number, TaskComment[]>((commentId) => del(`/team/tasks/${taskId}/comments/${commentId}`));

/* Checklist steps and labels change one at a time, so two people never overwrite each other's. */
export const useChecklistOp = () => useTeamMutation<ChecklistOp & { taskId: number }, Task>(({ taskId, ...op }) => post(`/team/tasks/${taskId}/checklist`, op));
export const useLabelOp = () => useTeamMutation<LabelOp & { taskId: number }, Task>(({ taskId, ...op }) => post(`/team/tasks/${taskId}/labels`, op));
/**
 * Dates only (Fresh start and its Undo). Each item carries the rev it was planned from; a task changed since, a
 * deadline or a finished task is left as it is and comes back in `skipped`.
 */
export const useSetDates = () => useTeamMutation<{ id: number; rev: number; dueOn: string | null }[], { tasks: Task[]; skipped: { id: number; reason: string; task: Task | null }[] }>((items) => post('/team/tasks/dates', { items }));
export const useOrderColumn = (projectId: number) => useTeamMutation<{ columnId: number; taskIds: number[] }, ProjectDetail>(({ columnId, taskIds }) => put(`/team/projects/${projectId}/columns/${columnId}/order`, { taskIds }));

/* Ideas for later */
export interface IdeaBody { title?: string; notes?: string; projectId?: number | null }
export const useIdeas = () => useQuery<TeamIdea[]>({ queryKey: ['team', 'ideas'], queryFn: () => get('/team/ideas') });
export const useCreateIdea = () => useTeamMutation<IdeaBody, TeamIdea>((b) => post('/team/ideas', b));
export const useUpdateIdea = () => useTeamMutation<IdeaBody & { id: number; rev: number }, TeamIdea>(({ id, ...b }) => patch(`/team/ideas/${id}`, b));
export const useDeleteIdea = () => useTeamMutation<number, { ok: true }>((id) => del(`/team/ideas/${id}`));
export const useMoveIdea = () => useTeamMutation<{ id: number; projectId: number; columnId?: number }, { task: Task }>(({ id, ...b }) => post(`/team/ideas/${id}/move`, b));

/* Top 3 */
export const usePriorities = () => useQuery<TeamPriorities>({ queryKey: ['team', 'priorities'], queryFn: () => get('/team/priorities') });
export const useSetMyPriorities = () => useTeamMutation<number[], TeamPriorities>((taskIds) => put('/team/priorities/mine', { taskIds }));

/* Think out loud */
export interface ThinkHistory { plan: { summary: string; questions: string[]; items: ThinkItemCore[] }; feedback: string }
export const useThinkStatus = () => useQuery<ThinkStatus>({ queryKey: ['team', 'think', 'status'], queryFn: () => get('/team/think/status'), staleTime: 5 * 60_000 });
/** Asks for a plan. Nothing is made or stored by this, so nothing is refetched. */
export const useThinkPlan = () => useMutation<{ plan: ThinkPlan; sent: ThinkSent }, Error, { text: string; today: string; history: ThinkHistory[] }>({ mutationFn: (b) => post('/team/think/plan', b) });
export const useThinkApply = () => useTeamMutation<ThinkApplyItem[], { made: ThinkMade[]; skipped: ThinkSkipped[] }>((items) => post('/team/think/apply', { items }));
export const useThinkAlerts = (enabled: boolean) => useQuery<ThinkAlert[]>({ queryKey: ['team', 'think', 'alerts'], queryFn: () => get('/team/think/alerts'), enabled });
export const useThinkResume = () => useTeamMutation<number, { ok: true }>((userId) => post('/team/think/resume', { userId }));

/* ---------- Data (Director) ---------- */
export interface ExportOptions { columns: string[]; orgId: number | null; from: string; to: string; includeDummy?: boolean }
/** Query string for an export or its preview. `from`/`to` are YYYY-MM-DD in the browser's time zone. */
export function exportQuery(o: ExportOptions): string {
  const p = new URLSearchParams();
  if (o.columns.length) p.set('columns', o.columns.join(','));
  if (o.orgId != null) p.set('orgId', String(o.orgId));
  if (o.from) p.set('from', new Date(`${o.from}T00:00:00`).toISOString());
  if (o.to) p.set('to', new Date(`${o.to}T23:59:59.999`).toISOString());
  if (o.includeDummy) p.set('includeDummy', '1');
  const s = p.toString();
  return s ? `?${s}` : '';
}
export const exportUrl = (key: string, o: ExportOptions) => `/api/admin/data/exports/${key}.csv${exportQuery(o)}`;
export interface ExportPreview { head: string[]; keys: string[]; rows: (string | number | null)[][]; total: number }
export const useExportDatasets = () => useQuery<ExportDataset[]>({ queryKey: ['data', 'exports'], queryFn: () => get('/admin/data/exports') });
export const useExportPreview = (key: string | null, o: ExportOptions) => useQuery<ExportPreview>({ queryKey: ['data', 'preview', key, exportQuery(o)], queryFn: () => get(`/admin/data/exports/${key}/preview${exportQuery(o)}`), enabled: !!key, placeholderData: (prev) => prev });
export const useImportDatasets = () => useQuery<ImportDataset[]>({ queryKey: ['data', 'imports'], queryFn: () => get('/admin/data/imports') });
/** rows: one object per CSV row, keyed by the import's column keys. dryRun = check only, save nothing. */
export const useRunImport = () => {
  const qc = useQueryClient();
  return useMutation<ImportResult, Error, { key: string; rows: Record<string, string>[]; dryRun: boolean }>({
    mutationFn: ({ key, ...b }) => post(`/admin/data/imports/${key}`, b),
    onSuccess: (_d, v) => { if (!v.dryRun) void qc.invalidateQueries(); },
  });
};
