import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../../../lib/supabase/client';
import { toAppError } from '../../../lib/supabase/errors';
import { useAuthStore } from '../../../store/auth';
import type {
  TeamInternalProject,
  TeamProjectMilestone,
  TeamProjectMilestoneStatus,
  TeamProjectPriority,
  TeamProjectStatus,
  TeamProjectTask,
  TeamProjectTaskStatus,
  TeamProjectWorkspace,
} from '../../../types/db';

export const teamProjectWorkspaceKey = (teamId: string) => ['team-project-workspace', teamId] as const;

async function unwrapRpc<T>(request: PromiseLike<{ data: unknown; error: unknown | null }>, fallback: string): Promise<T> {
  const { data, error } = await request;
  if (error) throw toAppError(error, fallback);
  return data as T;
}

export function useTeamProjectWorkspace(teamId: string, enabled = true) {
  const userId = useAuthStore((state) => state.user?.id ?? 'anonymous');
  return useQuery({
    queryKey: [...teamProjectWorkspaceKey(teamId), userId],
    queryFn: () => unwrapRpc<TeamProjectWorkspace>(
      supabase.rpc('team_project_workspace_get', { p_team_id: teamId }),
      'معرفناش نحمّل مشروعات الفريق الداخلية.',
    ),
    enabled: enabled && Boolean(teamId),
    staleTime: 10_000,
    retry: false,
  });
}

function useInvalidateTeamProjectWorkspace(teamId: string) {
  const client = useQueryClient();
  return async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: teamProjectWorkspaceKey(teamId) }),
      client.invalidateQueries({ queryKey: ['team-console', teamId] }),
    ]);
  };
}

export function useSaveTeamProject(teamId: string) {
  const invalidate = useInvalidateTeamProjectWorkspace(teamId);
  return useMutation({
    mutationFn: (input: {
      id: string | null;
      title: string;
      description: string;
      status: TeamProjectStatus;
      priority: TeamProjectPriority;
      startDate: string | null;
      dueDate: string | null;
    }) => unwrapRpc<TeamInternalProject>(supabase.rpc('team_project_save', {
      p_team_id: teamId,
      p_project_id: input.id,
      p_title: input.title,
      p_description: input.description,
      p_status: input.status,
      p_priority: input.priority,
      p_start_date: input.startDate,
      p_due_date: input.dueDate,
    }), 'معرفناش نحفظ المشروع الداخلي.'),
    onSuccess: invalidate,
  });
}

export function useSaveTeamProjectMilestone(teamId: string) {
  const invalidate = useInvalidateTeamProjectWorkspace(teamId);
  return useMutation({
    mutationFn: (input: {
      projectId: string;
      id: string | null;
      title: string;
      description: string;
      status: TeamProjectMilestoneStatus;
      startDate: string | null;
      dueDate: string | null;
    }) => unwrapRpc<TeamProjectMilestone>(supabase.rpc('team_project_milestone_save', {
      p_team_id: teamId,
      p_project_id: input.projectId,
      p_milestone_id: input.id,
      p_title: input.title,
      p_description: input.description,
      p_status: input.status,
      p_start_date: input.startDate,
      p_due_date: input.dueDate,
    }), 'معرفناش نحفظ مرحلة المشروع.'),
    onSuccess: invalidate,
  });
}

export function useSaveTeamProjectTask(teamId: string) {
  const invalidate = useInvalidateTeamProjectWorkspace(teamId);
  return useMutation({
    mutationFn: (input: {
      projectId: string;
      id: string | null;
      milestoneId: string | null;
      title: string;
      description: string;
      assignedMemberId: number | null;
      status: TeamProjectTaskStatus;
      priority: TeamProjectPriority;
      startDate: string | null;
      dueDate: string | null;
    }) => unwrapRpc<TeamProjectTask>(supabase.rpc('team_project_task_save', {
      p_team_id: teamId,
      p_project_id: input.projectId,
      p_task_id: input.id,
      p_milestone_id: input.milestoneId,
      p_title: input.title,
      p_description: input.description,
      p_assigned_member_id: input.assignedMemberId,
      p_status: input.status,
      p_priority: input.priority,
      p_start_date: input.startDate,
      p_due_date: input.dueDate,
    }), 'معرفناش نحفظ مهمة المشروع.'),
    onSuccess: invalidate,
  });
}
