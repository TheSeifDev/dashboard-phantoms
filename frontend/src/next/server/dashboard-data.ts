import 'server-only';
import type { Member, Note, Task } from '../../types/db';
import {
  getCairoDate,
  parseTaskContributions,
  type TaskContributions,
} from '../../features/dashboard/taskContributions';
import { restSelect, rpc, sessionToken } from './gateway';

export type MainDashboardServerData = {
  members: Member[];
  tasks: Task[];
  notes: Note[];
  initialYear: number;
  initialContributions: TaskContributions | null;
};

export async function loadMainDashboardData(): Promise<MainDashboardServerData> {
  const token = await sessionToken();
  const initialYear = Number(getCairoDate().slice(0, 4));

  const [members, tasks, notes, rawContributions] = await Promise.all([
    restSelect<Member>('members', '*', token, { order: 'id.asc', limit: '500' }),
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
    initialContributions: parseTaskContributions(rawContributions, initialYear),
  };
}
