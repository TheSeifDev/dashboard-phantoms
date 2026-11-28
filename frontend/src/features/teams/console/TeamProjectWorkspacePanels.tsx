import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { CalendarClock, Check, FolderKanban, Layers3, ListTodo, Pencil, Plus, Save } from 'lucide-react';
import { Button } from '../../../components/ui/Button';
import { EmptyState } from '../../../components/ui/EmptyState';
import { ErrorState } from '../../../components/ui/ErrorState';
import { CardSkeletons } from '../../../components/ui/Skeleton';
import { useLocale } from '../../../i18n/useLocale';
import { toast } from '../../../store/toast';
import { toAppError } from '../../../lib/supabase/errors';
import type {
  TeamProjectMilestoneStatus,
  TeamProjectPriority,
  TeamProjectStatus,
  TeamProjectTask,
  TeamProjectTaskStatus,
} from '../../../types/db';
import { PanelShell, StateChip } from './shared';
import {
  useSaveTeamProject,
  useSaveTeamProjectMilestone,
  useSaveTeamProjectTask,
  useTeamProjectWorkspace,
} from './projectApi';

const PROJECT_STATUSES: TeamProjectStatus[] = ['planning', 'active', 'on_hold', 'completed', 'archived'];
const MILESTONE_STATUSES: TeamProjectMilestoneStatus[] = ['planned', 'active', 'done', 'blocked'];
const TASK_STATUSES: TeamProjectTaskStatus[] = ['backlog', 'todo', 'in_progress', 'in_review', 'done', 'blocked', 'cancelled'];
const PRIORITIES: TeamProjectPriority[] = ['low', 'normal', 'high', 'critical'];

const projectStatusCopy: Record<TeamProjectStatus, { ar: string; en: string; tone: 'muted' | 'accent' | 'warning' | 'primary' }> = {
  planning: { ar: 'تخطيط', en: 'Planning', tone: 'muted' },
  active: { ar: 'نشط', en: 'Active', tone: 'primary' },
  on_hold: { ar: 'متوقف مؤقتًا', en: 'On hold', tone: 'warning' },
  completed: { ar: 'مكتمل', en: 'Completed', tone: 'primary' },
  archived: { ar: 'مؤرشف', en: 'Archived', tone: 'muted' },
};
const milestoneStatusCopy: Record<TeamProjectMilestoneStatus, { ar: string; en: string }> = {
  planned: { ar: 'مخطط', en: 'Planned' },
  active: { ar: 'جارية', en: 'Active' },
  done: { ar: 'مكتملة', en: 'Done' },
  blocked: { ar: 'متعطلة', en: 'Blocked' },
};
const taskStatusCopy: Record<TeamProjectTaskStatus, { ar: string; en: string; tone: 'muted' | 'accent' | 'warning' | 'primary' }> = {
  backlog: { ar: 'Backlog', en: 'Backlog', tone: 'muted' },
  todo: { ar: 'مطلوبة', en: 'To do', tone: 'muted' },
  in_progress: { ar: 'قيد التنفيذ', en: 'In progress', tone: 'accent' },
  in_review: { ar: 'قيد المراجعة', en: 'In review', tone: 'warning' },
  done: { ar: 'منجزة', en: 'Done', tone: 'primary' },
  blocked: { ar: 'متعطلة', en: 'Blocked', tone: 'warning' },
  cancelled: { ar: 'ملغاة', en: 'Cancelled', tone: 'muted' },
};
const priorityCopy: Record<TeamProjectPriority, { ar: string; en: string }> = {
  low: { ar: 'منخفضة', en: 'Low' },
  normal: { ar: 'عادية', en: 'Normal' },
  high: { ar: 'عالية', en: 'High' },
  critical: { ar: 'حرجة', en: 'Critical' },
};

const EMPTY_PROJECT = {
  id: null as string | null,
  title: '',
  description: '',
  status: 'planning' as TeamProjectStatus,
  priority: 'normal' as TeamProjectPriority,
  startDate: '',
  dueDate: '',
};
const EMPTY_MILESTONE = {
  id: null as string | null,
  projectId: '',
  title: '',
  description: '',
  status: 'planned' as TeamProjectMilestoneStatus,
  startDate: '',
  dueDate: '',
};
const EMPTY_TASK = {
  id: null as string | null,
  projectId: '',
  milestoneId: '',
  title: '',
  description: '',
  assignedMemberId: '',
  status: 'backlog' as TeamProjectTaskStatus,
  priority: 'normal' as TeamProjectPriority,
  startDate: '',
  dueDate: '',
};

function StatusLabel({ status }: { status: TeamProjectStatus }) {
  const { locale } = useLocale();
  const copy = projectStatusCopy[status];
  return <StateChip tone={copy.tone}>{copy[locale === 'ar' ? 'ar' : 'en']}</StateChip>;
}

export function TeamProjectsPanel({ teamId, canManageProjects }: { teamId: string; canManageProjects: boolean }) {
  const { t, locale, date } = useLocale();
  const query = useTeamProjectWorkspace(teamId, canManageProjects);
  const saveProject = useSaveTeamProject(teamId);
  const saveMilestone = useSaveTeamProjectMilestone(teamId);
  const [projectDraft, setProjectDraft] = useState(EMPTY_PROJECT);
  const [milestoneDraft, setMilestoneDraft] = useState(EMPTY_MILESTONE);
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const data = query.data;
  const projects = data?.projects ?? [];
  const activeProjectId = projects.some((project) => project.id === selectedProjectId)
    ? selectedProjectId
    : projects[0]?.id ?? '';
  const activeMilestones = (data?.milestones ?? []).filter((milestone) => milestone.project_id === activeProjectId);

  useEffect(() => {
    if (activeProjectId) setSelectedProjectId(activeProjectId);
  }, [activeProjectId]);

  const submitProject = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    try {
      await saveProject.mutateAsync({
        id: projectDraft.id,
        title: projectDraft.title.trim(),
        description: projectDraft.description.trim(),
        status: projectDraft.status,
        priority: projectDraft.priority,
        startDate: projectDraft.startDate || null,
        dueDate: projectDraft.dueDate || null,
      });
      toast.success(t('اتحفظ المشروع الداخلي.', 'Internal project saved.'));
      setProjectDraft(EMPTY_PROJECT);
    } catch (error) {
      toast.error(toAppError(error, t('معرفناش نحفظ المشروع.', 'Could not save the project.')).message);
    }
  };

  const submitMilestone = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!activeProjectId) return;
    try {
      await saveMilestone.mutateAsync({
        projectId: activeProjectId,
        id: milestoneDraft.id,
        title: milestoneDraft.title.trim(),
        description: milestoneDraft.description.trim(),
        status: milestoneDraft.status,
        startDate: milestoneDraft.startDate || null,
        dueDate: milestoneDraft.dueDate || null,
      });
      toast.success(t('اتحفظت مرحلة المشروع.', 'Project phase saved.'));
      setMilestoneDraft({ ...EMPTY_MILESTONE, projectId: activeProjectId });
    } catch (error) {
      toast.error(toAppError(error, t('معرفناش نحفظ المرحلة.', 'Could not save the phase.')).message);
    }
  };

  if (query.isPending) return <CardSkeletons count={2} />;
  if (query.isError) return <ErrorState message={t('تعذر تحميل مشروعات الفريق الداخلية.', 'Could not load internal team projects.')} onRetry={() => { void query.refetch(); }} />;

  return (
    <div className="tm-proj-workspace">
      <PanelShell
        id="tm-internal-projects"
        kicker={<><FolderKanban size={14} aria-hidden="true" />{t('مشروعات الفريق', 'Team projects')}</>}
        title={t('مشروعات داخلية للفريق ده', 'Internal projects for this team')}
        hint={t('مشروعات مستقلة عن Web Projects والمهام العامة؛ كل مشروع ومراحله محفوظة تحت الفريق ده.', 'Separate from Web Projects and global tasks; each project and its phases belong only to this team.')}
      >
        {projects.length === 0 ? (
          <EmptyState title={t('لسه مفيش مشروعات', 'No projects yet')} description={t('أضف أول مشروع داخلي للفريق، وبعدها اربط به المراحل والمهام.', 'Add the first internal project, then attach phases and tasks to it.')} />
        ) : (
          <div className="tm-proj-grid">
            {projects.map((project) => {
              const milestoneCount = (data?.milestones ?? []).filter((item) => item.project_id === project.id).length;
              return (
                <article key={project.id} className={`tm-proj-card${activeProjectId === project.id ? ' is-selected' : ''}`}>
                  <button type="button" className="tm-proj-card-main" aria-pressed={activeProjectId === project.id} onClick={() => setSelectedProjectId(project.id)}>
                    <span className="tm-proj-card-icon" aria-hidden="true"><FolderKanban size={17} /></span>
                    <span className="tm-proj-card-copy">
                      <strong>{project.title}</strong>
                      <small>{project.description || t('بدون وصف.', 'No description.')}</small>
                    </span>
                    <StatusLabel status={project.status} />
                  </button>
                  <div className="tm-proj-card-meta">
                    <span>{priorityCopy[project.priority][locale === 'ar' ? 'ar' : 'en']}</span>
                    <span><Layers3 size={12} aria-hidden="true" />{milestoneCount} {t('مرحلة', 'phases')}</span>
                    <span>{project.due_date ? `${t('الاستحقاق', 'Due')} ${date(project.due_date)}` : t('بدون تاريخ تسليم', 'No due date')}</span>
                  </div>
                  {canManageProjects ? (
                    <button type="button" className="tm-proj-text-action" onClick={() => setProjectDraft({
                      id: project.id, title: project.title, description: project.description,
                      status: project.status, priority: project.priority,
                      startDate: project.start_date ?? '', dueDate: project.due_date ?? '',
                    })}>
                      <Pencil size={13} aria-hidden="true" />{t('تعديل المشروع', 'Edit project')}
                    </button>
                  ) : null}
                </article>
              );
            })}
          </div>
        )}
      </PanelShell>

      {canManageProjects ? (
        <PanelShell
          id="tm-project-form"
          kicker={<><Plus size={14} aria-hidden="true" />{projectDraft.id ? t('تعديل مشروع', 'Edit project') : t('مشروع جديد', 'New project')}</>}
          title={projectDraft.id ? t('حدّث بيانات المشروع', 'Update project details') : t('أضف مشروعًا للفريق', 'Add a project to this team')}
        >
          <form className="tmc-form" onSubmit={(event) => void submitProject(event)}>
            <label className="tmc-field"><span>{t('اسم المشروع', 'Project name')}</span><input value={projectDraft.title} onChange={(event) => setProjectDraft({ ...projectDraft, title: event.target.value.slice(0, 160) })} required minLength={1} maxLength={160} /></label>
            <label className="tmc-field"><span>{t('الحالة', 'Status')}</span><select value={projectDraft.status} onChange={(event) => setProjectDraft({ ...projectDraft, status: event.target.value as TeamProjectStatus })}>{PROJECT_STATUSES.map((status) => <option key={status} value={status}>{projectStatusCopy[status][locale === 'ar' ? 'ar' : 'en']}</option>)}</select></label>
            <label className="tmc-field"><span>{t('الأولوية', 'Priority')}</span><select value={projectDraft.priority} onChange={(event) => setProjectDraft({ ...projectDraft, priority: event.target.value as TeamProjectPriority })}>{PRIORITIES.map((priority) => <option key={priority} value={priority}>{priorityCopy[priority][locale === 'ar' ? 'ar' : 'en']}</option>)}</select></label>
            <label className="tmc-field"><span>{t('تاريخ البداية', 'Start date')}</span><input type="date" value={projectDraft.startDate} onChange={(event) => setProjectDraft({ ...projectDraft, startDate: event.target.value })} /></label>
            <label className="tmc-field"><span>{t('تاريخ التسليم المتوقع', 'Expected delivery')}</span><input type="date" value={projectDraft.dueDate} min={projectDraft.startDate || undefined} onChange={(event) => setProjectDraft({ ...projectDraft, dueDate: event.target.value })} /></label>
            <label className="tmc-field tmc-field--wide"><span>{t('وصف المشروع', 'Project description')}</span><textarea value={projectDraft.description} onChange={(event) => setProjectDraft({ ...projectDraft, description: event.target.value.slice(0, 4000) })} maxLength={4000} rows={3} /></label>
            <div className="tmc-form-actions">
              <Button type="submit" icon={<Save size={15} aria-hidden="true" />} isLoading={saveProject.isPending}>{projectDraft.id ? t('حفظ التعديل', 'Save changes') : t('إضافة المشروع', 'Add project')}</Button>
              {projectDraft.id ? <Button type="button" variant="ghost" onClick={() => setProjectDraft(EMPTY_PROJECT)} disabled={saveProject.isPending}>{t('إلغاء التعديل', 'Cancel edit')}</Button> : null}
            </div>
          </form>
        </PanelShell>
      ) : null}

      {activeProjectId ? (
        <PanelShell
          id="tm-project-phases"
          kicker={<><Layers3 size={14} aria-hidden="true" />{t('خطة التنفيذ', 'Execution plan')}</>}
          title={t('مراحل ومعالم المشروع', 'Project phases and milestones')}
          hint={t('المراحل لها مواعيد وحالة داخل المشروع، ويمكن ربط مهام Agile بها.', 'Phases have project-scoped dates and status, and Agile tasks can link to them.')}
        >
          {activeMilestones.length === 0 ? <p className="tmc-note">{t('المشروع لسه ملوش مراحل. أضف مرحلة من النموذج.', 'This project has no phases yet. Add one below.')}</p> : (
            <ul className="tm-proj-phase-list">
              {activeMilestones.map((milestone) => (
                <li key={milestone.id}>
                  <span className={`tm-proj-phase-dot is-${milestone.status}`} aria-hidden="true" />
                  <div><strong>{milestone.title}</strong><small>{milestone.description || t('بدون تفاصيل.', 'No details.')}</small></div>
                  <StateChip tone={milestone.status === 'done' ? 'primary' : milestone.status === 'blocked' ? 'warning' : 'accent'}>{milestoneStatusCopy[milestone.status][locale === 'ar' ? 'ar' : 'en']}</StateChip>
                  <span>{milestone.due_date ? date(milestone.due_date) : t('بدون ميعاد', 'Unscheduled')}</span>
                  {canManageProjects ? <button type="button" className="tm-proj-text-action" onClick={() => setMilestoneDraft({
                    id: milestone.id, projectId: activeProjectId, title: milestone.title, description: milestone.description,
                    status: milestone.status, startDate: milestone.start_date ?? '', dueDate: milestone.due_date ?? '',
                  })}><Pencil size={13} aria-hidden="true" />{t('تعديل', 'Edit')}</button> : null}
                </li>
              ))}
            </ul>
          )}
          {canManageProjects ? (
            <form className="tmc-form tm-proj-milestone-form" onSubmit={(event) => void submitMilestone(event)}>
              <label className="tmc-field"><span>{t('اسم المرحلة', 'Phase name')}</span><input value={milestoneDraft.title} onChange={(event) => setMilestoneDraft({ ...milestoneDraft, projectId: activeProjectId, title: event.target.value.slice(0, 160) })} required minLength={1} maxLength={160} /></label>
              <label className="tmc-field"><span>{t('الحالة', 'Status')}</span><select value={milestoneDraft.status} onChange={(event) => setMilestoneDraft({ ...milestoneDraft, status: event.target.value as TeamProjectMilestoneStatus })}>{MILESTONE_STATUSES.map((status) => <option key={status} value={status}>{milestoneStatusCopy[status][locale === 'ar' ? 'ar' : 'en']}</option>)}</select></label>
              <label className="tmc-field"><span>{t('البداية', 'Start')}</span><input type="date" value={milestoneDraft.startDate} onChange={(event) => setMilestoneDraft({ ...milestoneDraft, startDate: event.target.value })} /></label>
              <label className="tmc-field"><span>{t('الاستحقاق', 'Due')}</span><input type="date" value={milestoneDraft.dueDate} min={milestoneDraft.startDate || undefined} onChange={(event) => setMilestoneDraft({ ...milestoneDraft, dueDate: event.target.value })} /></label>
              <label className="tmc-field tmc-field--wide"><span>{t('تفاصيل المرحلة', 'Phase details')}</span><textarea value={milestoneDraft.description} onChange={(event) => setMilestoneDraft({ ...milestoneDraft, projectId: activeProjectId, description: event.target.value.slice(0, 3000) })} rows={2} maxLength={3000} /></label>
              <div className="tmc-form-actions"><Button type="submit" icon={<Save size={15} aria-hidden="true" />} isLoading={saveMilestone.isPending}>{milestoneDraft.id ? t('حفظ المرحلة', 'Save phase') : t('إضافة المرحلة', 'Add phase')}</Button>{milestoneDraft.id ? <Button type="button" variant="ghost" onClick={() => setMilestoneDraft({ ...EMPTY_MILESTONE, projectId: activeProjectId })} disabled={saveMilestone.isPending}>{t('إلغاء', 'Cancel')}</Button> : null}</div>
            </form>
          ) : null}
        </PanelShell>
      ) : null}
    </div>
  );
}

function dateNumber(value: string | null) {
  if (!value) return null;
  const time = Date.parse(`${value.slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(time) ? time : null;
}

function TimelineTrack({ startDate, dueDate, minTime, span }: { startDate: string | null; dueDate: string | null; minTime: number; span: number }) {
  const start = dateNumber(startDate);
  const due = dateNumber(dueDate);
  if (start === null && due === null) return <span className="tm-proj-gantt-unscheduled">—</span>;
  const first = Math.max(minTime, Math.min(start ?? due!, due ?? start!));
  const last = Math.max(first + 86_400_000, Math.max(start ?? due!, due ?? start!));
  const left = Math.max(0, Math.min(100, ((first - minTime) / span) * 100));
  const width = Math.max(2, Math.min(100 - left, ((last - first) / span) * 100));
  return <span className="tm-proj-gantt-track"><span className="tm-proj-gantt-bar" style={{ insetInlineStart: `${left}%`, width: `${width}%` }} /></span>;
}

export function TeamProjectAgileTimelinePanel({ teamId, canManageProjects }: { teamId: string; canManageProjects: boolean }) {
  const { t, locale, date } = useLocale();
  const query = useTeamProjectWorkspace(teamId, canManageProjects);
  const saveTask = useSaveTeamProjectTask(teamId);
  const [projectId, setProjectId] = useState('');
  const [view, setView] = useState<'board' | 'timeline'>('board');
  const [draft, setDraft] = useState(EMPTY_TASK);
  const projects = query.data?.projects ?? [];
  const activeProjectId = projects.some((project) => project.id === projectId) ? projectId : projects[0]?.id ?? '';
  const activeProject = projects.find((project) => project.id === activeProjectId) ?? null;
  const milestones = (query.data?.milestones ?? []).filter((item) => item.project_id === activeProjectId);
  const tasks = (query.data?.tasks ?? []).filter((item) => item.project_id === activeProjectId);
  const canManageTasks = query.data?.can_manage_tasks === true;

  useEffect(() => { if (activeProjectId) setProjectId(activeProjectId); }, [activeProjectId]);
  useEffect(() => { if (draft.id === null && draft.projectId !== activeProjectId) setDraft({ ...EMPTY_TASK, projectId: activeProjectId }); }, [activeProjectId, draft.id, draft.projectId]);

  const grouped = useMemo(() => TASK_STATUSES.map((status) => ({
    status,
    tasks: tasks.filter((task) => task.status === status),
  })), [tasks]);

  const timeline = useMemo(() => {
    const schedule = [
      ...milestones.map((item) => ({ id: `m-${item.id}`, kind: 'milestone' as const, title: item.title, start: item.start_date, due: item.due_date, status: item.status })),
      ...tasks.filter((item) => item.status !== 'cancelled').map((item) => ({ id: `t-${item.id}`, kind: 'task' as const, title: item.title, start: item.start_date, due: item.due_date, status: item.status })),
    ];
    const dates = schedule.flatMap((item) => [dateNumber(item.start), dateNumber(item.due)]).filter((item): item is number => item !== null);
    const minTime = dates.length ? Math.min(...dates) : 0;
    const maxTime = dates.length ? Math.max(...dates) : 86_400_000;
    return { schedule, minTime, span: Math.max(86_400_000, maxTime - minTime) };
  }, [milestones, tasks]);

  const saveTaskInput = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!activeProjectId) return;
    const assignedMemberId = draft.assignedMemberId ? Number(draft.assignedMemberId) : null;
    try {
      await saveTask.mutateAsync({
        projectId: activeProjectId,
        id: draft.id,
        milestoneId: draft.milestoneId || null,
        title: draft.title.trim(),
        description: draft.description.trim(),
        assignedMemberId,
        status: draft.status,
        priority: draft.priority,
        startDate: draft.startDate || null,
        dueDate: draft.dueDate || null,
      });
      toast.success(t('اتحفظت مهمة المشروع، والتحديث ظاهر في اللوحة والجدول الزمني.', 'Project task saved; the board and timeline now share this update.'));
      setDraft({ ...EMPTY_TASK, projectId: activeProjectId });
    } catch (error) {
      toast.error(toAppError(error, t('معرفناش نحفظ مهمة المشروع.', 'Could not save the project task.')).message);
    }
  };

  const updateTaskStatus = async (task: TeamProjectTask, status: TeamProjectTaskStatus) => {
    try {
      await saveTask.mutateAsync({
        projectId: task.project_id, id: task.id, milestoneId: task.milestone_id,
        title: task.title, description: task.description, assignedMemberId: task.assigned_member_id,
        status, priority: task.priority, startDate: task.start_date, dueDate: task.due_date,
      });
    } catch (error) {
      toast.error(toAppError(error, t('معرفناش نحدّث حالة المهمة.', 'Could not update task status.')).message);
    }
  };

  if (query.isPending) return <CardSkeletons count={2} />;
  if (query.isError) return <ErrorState message={t('تعذر تحميل مهام وجدول مشروعات الفريق.', 'Could not load team project tasks and timeline.')} onRetry={() => { void query.refetch(); }} />;
  if (projects.length === 0) return <EmptyState title={t('ابدأ بمشروع داخلي', 'Start with an internal project')} description={t('أنشئ مشروعًا من تبويب المشروعات، وبعدها هتقدر تضيف مراحله ومهامه في لوحة Agile والجدول الزمني.', 'Create a project in the Projects section, then add its phases and tasks to the Agile board and timeline.')} />;

  return (
    <div className="tm-proj-workspace">
      <PanelShell
        id="tm-project-agile-timeline"
        kicker={<><CalendarClock size={14} aria-hidden="true" />{t('Agile + Timeline', 'Agile + Timeline')}</>}
        title={activeProject?.title ?? t('عمل المشروع', 'Project work')}
        hint={t('اختار عرض اللوحة أو الجدول. الاتنين بيقروا ويكتبوا نفس المهام والمراحل المحفوظة.', 'Switch between board and timeline. Both use the same persisted tasks and phases.')}
        actions={(
          <div className="tmc-segmented tmc-segmented--sm" role="group" aria-label={t('اختيار المشروع والعرض', 'Choose project and view')}>
            <select className="tm-proj-select" aria-label={t('المشروع', 'Project')} value={activeProjectId} onChange={(event) => setProjectId(event.target.value)}>
              {projects.map((project) => <option key={project.id} value={project.id}>{project.title}</option>)}
            </select>
            <button type="button" className={view === 'board' ? 'is-active' : ''} onClick={() => setView('board')}><ListTodo size={13} aria-hidden="true" />{t('Agile', 'Agile')}</button>
            <button type="button" className={view === 'timeline' ? 'is-active' : ''} onClick={() => setView('timeline')}><CalendarClock size={13} aria-hidden="true" />{t('الجدول الزمني', 'Timeline')}</button>
          </div>
        )}
      >
        {view === 'board' ? (
          <div className="tm-proj-board-scroll">
            <div className="tm-proj-board">
              {grouped.map(({ status, tasks: columnTasks }) => (
                <section key={status} className="tm-proj-board-column">
                  <header><span className={`tm-proj-phase-dot is-${status}`} aria-hidden="true" /><strong>{taskStatusCopy[status][locale === 'ar' ? 'ar' : 'en']}</strong><b>{columnTasks.length}</b></header>
                  {columnTasks.length === 0 ? <p className="tmc-note">{t('مفيش مهام هنا.', 'No tasks here.')}</p> : columnTasks.map((task) => (
                    <article key={task.id} className="tm-proj-task-card">
                      <div className="tm-proj-task-head"><strong>{task.title}</strong><StateChip tone={taskStatusCopy[task.status].tone}>{priorityCopy[task.priority][locale === 'ar' ? 'ar' : 'en']}</StateChip></div>
                      {task.description ? <p>{task.description}</p> : null}
                      <small>{milestones.find((item) => item.id === task.milestone_id)?.title ?? t('بدون مرحلة', 'No phase')} · {task.assignee_name ?? t('غير معيّن', 'Unassigned')}</small>
                      <div className="tm-proj-task-foot">
                        <span>{task.due_date ? date(task.due_date) : t('بدون استحقاق', 'No due date')}</span>
                        {canManageTasks ? <>
                          <select aria-label={t(`حالة ${task.title}`, `Status for ${task.title}`)} value={task.status} onChange={(event) => void updateTaskStatus(task, event.target.value as TeamProjectTaskStatus)} disabled={saveTask.isPending}>
                            {TASK_STATUSES.map((value) => <option key={value} value={value}>{taskStatusCopy[value][locale === 'ar' ? 'ar' : 'en']}</option>)}
                          </select>
                          <button type="button" className="tm-proj-text-action" onClick={() => setDraft({
                            id: task.id, projectId: task.project_id, milestoneId: task.milestone_id ?? '',
                            title: task.title, description: task.description, assignedMemberId: task.assigned_member_id?.toString() ?? '',
                            status: task.status, priority: task.priority, startDate: task.start_date ?? '', dueDate: task.due_date ?? '',
                          })}><Pencil size={13} aria-hidden="true" />{t('تعديل', 'Edit')}</button>
                        </> : null}
                      </div>
                    </article>
                  ))}
                </section>
              ))}
            </div>
          </div>
        ) : (
          <div className="tm-proj-gantt">
            {timeline.schedule.length === 0 ? <p className="tmc-note">{t('لا توجد مراحل أو مهام مسجلة لهذا المشروع بعد.', 'No phases or tasks are recorded for this project yet.')}</p> : (
              <>
                <div className="tm-proj-gantt-axis"><span>{t('العنصر', 'Item')}</span><span>{t('المدة المسجلة', 'Recorded schedule')}</span><span>{t('التواريخ', 'Dates')}</span></div>
                {timeline.schedule.map((item) => (
                  <div key={item.id} className="tm-proj-gantt-row">
                    <strong><span>{item.kind === 'milestone' ? <Layers3 size={13} aria-hidden="true" /> : <ListTodo size={13} aria-hidden="true" />}</span>{item.title}</strong>
                    <TimelineTrack startDate={item.start} dueDate={item.due} minTime={timeline.minTime} span={timeline.span} />
                    <small>{item.start || item.due ? `${item.start ? date(item.start) : '—'} – ${item.due ? date(item.due) : '—'}` : t('بلا موعد محدد', 'Unscheduled')}</small>
                  </div>
                ))}
              </>
            )}
            {tasks.length > 0 ? <div className="tm-proj-timeline-status"><Check size={13} aria-hidden="true" />{t('الحالات والتواريخ محسوبة من نفس سجلات المهام الظاهرة في لوحة Agile.', 'Status and dates come from the same task records shown on the Agile board.')}</div> : null}
          </div>
        )}
      </PanelShell>

      {canManageTasks ? (
        <PanelShell
          id="tm-project-task-form"
          kicker={<><Plus size={14} aria-hidden="true" />{draft.id ? t('تعديل مهمة', 'Edit task') : t('مهمة مشروع جديدة', 'New project task')}</>}
          title={draft.id ? t('حدّث تفاصيل المهمة', 'Update task details') : t('أضف مهمة إلى المشروع', 'Add a task to this project')}
        >
          <form className="tmc-form" onSubmit={(event) => void saveTaskInput(event)}>
            <label className="tmc-field"><span>{t('عنوان المهمة', 'Task title')}</span><input value={draft.title} onChange={(event) => setDraft({ ...draft, projectId: activeProjectId, title: event.target.value.slice(0, 200) })} required minLength={1} maxLength={200} /></label>
            <label className="tmc-field"><span>{t('الحالة', 'Status')}</span><select value={draft.status} onChange={(event) => setDraft({ ...draft, status: event.target.value as TeamProjectTaskStatus })}>{TASK_STATUSES.map((status) => <option key={status} value={status}>{taskStatusCopy[status][locale === 'ar' ? 'ar' : 'en']}</option>)}</select></label>
            <label className="tmc-field"><span>{t('الأولوية', 'Priority')}</span><select value={draft.priority} onChange={(event) => setDraft({ ...draft, priority: event.target.value as TeamProjectPriority })}>{PRIORITIES.map((priority) => <option key={priority} value={priority}>{priorityCopy[priority][locale === 'ar' ? 'ar' : 'en']}</option>)}</select></label>
            <label className="tmc-field"><span>{t('المرحلة', 'Phase')}</span><select value={draft.milestoneId} onChange={(event) => setDraft({ ...draft, milestoneId: event.target.value })}><option value="">{t('بدون مرحلة', 'No phase')}</option>{milestones.map((milestone) => <option key={milestone.id} value={milestone.id}>{milestone.title}</option>)}</select></label>
            <label className="tmc-field"><span>{t('المسؤول', 'Assignee')}</span><select value={draft.assignedMemberId} onChange={(event) => setDraft({ ...draft, assignedMemberId: event.target.value })}><option value="">{t('غير معيّن', 'Unassigned')}</option>{(query.data?.members ?? []).map((member) => <option key={member.member_id} value={member.member_id}>{member.full_name}</option>)}</select></label>
            <label className="tmc-field"><span>{t('تاريخ البداية', 'Start date')}</span><input type="date" value={draft.startDate} onChange={(event) => setDraft({ ...draft, startDate: event.target.value })} /></label>
            <label className="tmc-field"><span>{t('تاريخ الاستحقاق', 'Due date')}</span><input type="date" value={draft.dueDate} min={draft.startDate || undefined} onChange={(event) => setDraft({ ...draft, dueDate: event.target.value })} /></label>
            <label className="tmc-field tmc-field--wide"><span>{t('الوصف', 'Description')}</span><textarea value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value.slice(0, 4000) })} maxLength={4000} rows={3} /></label>
            <div className="tmc-form-actions"><Button type="submit" icon={<Save size={15} aria-hidden="true" />} isLoading={saveTask.isPending}>{draft.id ? t('حفظ المهمة', 'Save task') : t('إضافة المهمة', 'Add task')}</Button>{draft.id ? <Button type="button" variant="ghost" onClick={() => setDraft({ ...EMPTY_TASK, projectId: activeProjectId })} disabled={saveTask.isPending}>{t('إلغاء التعديل', 'Cancel edit')}</Button> : null}</div>
          </form>
        </PanelShell>
      ) : (
        <p className="tmc-note">{t('عرض مهام المشروع متاح، لكن الإضافة والتعديل يحتاجان صلاحية المهام ومشروعات الفريق.', 'Project tasks are visible; adding and editing requires both team task and project permissions.')}</p>
      )}
    </div>
  );
}
