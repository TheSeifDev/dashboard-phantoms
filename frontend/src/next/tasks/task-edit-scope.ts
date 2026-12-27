import type { TaskAssignmentScope, TaskEditScope } from '../server/tasks-types';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function taskEditScopeForTask(
  assignmentScope: TaskAssignmentScope,
  selectedTeamId: string | null | undefined,
): { scope: TaskEditScope; teamId: string | null } {
  if (assignmentScope === 'members') {
    return { scope: 'members', teamId: selectedTeamId || null };
  }

  const teamId = selectedTeamId || null;
  return {
    scope: teamId ? 'team' : 'global',
    teamId,
  };
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

export function taskEditScopeMatchesTeam(scope: unknown, teamId: unknown): scope is TaskEditScope {
  return (scope === 'global' && teamId === null)
    || (scope === 'team' && isUuid(teamId))
    || (scope === 'members' && (teamId === null || isUuid(teamId)));
}
