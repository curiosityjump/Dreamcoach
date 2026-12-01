/** Hooks for team projects (coaches and directors) and Director data export / import. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { del, get, patch, post } from './client';
import type { ChecklistItem, ExportDataset, ImportDataset, ImportResult, MyTask, ProjectDetail, ProjectSummary, Task, TaskComment, TaskPriority, TeamMember } from '@shared/types';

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
export interface TaskBody {
  title?: string; description?: string; columnId?: number; assigneeId?: number | null; dueOn?: string | null; priority?: TaskPriority;
  labels?: string[]; checklist?: ChecklistItem[];
  /** Place before this task in the column; null = at the end. */
  beforeTaskId?: number | null;
}
export const PROJECT_COLORS = ['teal', 'gold', 'violet', 'rose', 'blue', 'green'] as const;
export const useCreateProject = () => useTeamMutation<ProjectBody, ProjectDetail>((b) => post('/team/projects', b));
export const useUpdateProject = () => useTeamMutation<ProjectBody & { id: number }, ProjectDetail>(({ id, ...b }) => patch(`/team/projects/${id}`, b));
export const useDeleteProject = () => useTeamMutation<number, { ok: true }>((id) => del(`/team/projects/${id}`));
export const useAddColumn = (projectId: number) => useTeamMutation<{ name: string }, ProjectDetail>((b) => post(`/team/projects/${projectId}/columns`, b));
export const useUpdateColumn = (projectId: number) => useTeamMutation<{ columnId: number; name?: string; isDone?: boolean; position?: number }, ProjectDetail>(({ columnId, ...b }) => patch(`/team/projects/${projectId}/columns/${columnId}`, b));
export const useDeleteColumn = (projectId: number) => useTeamMutation<number, ProjectDetail>((columnId) => del(`/team/projects/${projectId}/columns/${columnId}`));
export const useCreateTask = (projectId: number) => useTeamMutation<TaskBody, Task>((b) => post(`/team/projects/${projectId}/tasks`, b));
export const useUpdateTask = () => useTeamMutation<TaskBody & { id: number }, Task>(({ id, ...b }) => patch(`/team/tasks/${id}`, b));
export const useDeleteTask = () => useTeamMutation<number, { ok: true }>((id) => del(`/team/tasks/${id}`));
export const useAddComment = (taskId: number) => useTeamMutation<{ body: string }, TaskComment[]>((b) => post(`/team/tasks/${taskId}/comments`, b));
export const useDeleteComment = (taskId: number) => useTeamMutation<number, TaskComment[]>((commentId) => del(`/team/tasks/${taskId}/comments/${commentId}`));

/* ---------- Data (Director) ---------- */
export interface ExportOptions { columns: string[]; orgId: number | null; from: string; to: string }
/** Query string for an export or its preview. `from`/`to` are YYYY-MM-DD in the browser's time zone. */
export function exportQuery(o: ExportOptions): string {
  const p = new URLSearchParams();
  if (o.columns.length) p.set('columns', o.columns.join(','));
  if (o.orgId != null) p.set('orgId', String(o.orgId));
  if (o.from) p.set('from', new Date(`${o.from}T00:00:00`).toISOString());
  if (o.to) p.set('to', new Date(`${o.to}T23:59:59.999`).toISOString());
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
