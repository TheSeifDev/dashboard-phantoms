import 'server-only';
import type { Member, Note, Task } from '../../types/db';
import {
  getCairoDate,
  parseTaskContributions,
  type TaskContributions,
} from '../../features/dashboard/taskContributions';
import { restSelect, rpc, sessionToken } from './gateway';

/**
 * Explicit non-sensitive columns granted SELECT to `authenticated` on `public.members`.
 * `session_token` and `push_subscription` are intentionally excluded by column-level security.
 */
export const SAFE_MEMBER_COLUMNS = [
  'id',
  'full_name',
  'email',
  'phone',
  'residence',
  'device',
  'work_status',
  'work_conditions',
  'can_go_alexandria',
  'meeting_attendance',
  'completion_rank',
  'team_notes',
  'bonus_infinite',
  'custom_fields',
  'gender',
  'bio',
  'specialization',
  'academic_number',
  'academic_group',
  'university_email',
  'linkedin_url',
  'portfolio_url',
  'created_at',
].join(',');

export function getCairoHour(now: Date = new Date()): number {
  return Number(
    new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      hourCycle: 'h23',
      timeZone: 'Africa/Cairo',
    }).format(now),
  );
}

export type MainDashboardServerData = {
  members: Member[];
  tasks: Task[];
  notes: Note[];
  initialYear: number;
  serverCairoDate: string;
  serverCairoHour: number;
  initialContributions: TaskContributions | null;
};

export async function loadMainDashboardData(): Promise<MainDashboardServerData> {
  const token = await sessionToken();
  const now = new Date();
  const serverCairoDate = getCairoDate(now);
  const serverCairoHour = getCairoHour(now);
  const initialYear = Number(serverCairoDate.slice(0, 4));

  const [members, tasks, notes, rawContributions] = await Promise.all([
    restSelect<Member>('members', SAFE_MEMBER_COLUMNS, token, { order: 'id.asc', limit: '500' }),
    restSelect<Task>('tasks', '*', token, { order: 'created_at.desc', limit: '1000' }),
    restSelect<Note>('notes', '*', token, { order: 'created_at.desc', limit: '500' }).catch(
      () => [] as Note[],
    ),
    rpc('get_task_contributions', { p_year: initialYear, p_member_id: null }, token).catch(
      () => null,
    ),
  ]);

  return {
    members,
    tasks,
    notes,
    initialYear,
    serverCairoDate,
    serverCairoHour,
    initialContributions: parseTaskContributions(rawContributions, initialYear),
  };
}
