import 'server-only';
import { notFound, redirect } from 'next/navigation';
import type { WorkspaceRef } from '../../../../packages/domain/src/workspaces.ts';
import type { InboxItem } from '../components/NotificationsInboxView';
import type { TaskListItem } from '../components/TasksWorkspaceView';
import { GatewayError, isAuthError, logServerLoaderError, restSelect, rpc, sessionToken } from './gateway';
import { navigationItems, type ShellWorkspace } from './navigation';
import { shellData, type ShellData } from './shell';

export const ICPC_TABS = [
  { key: 'overview', label: 'Overview', labelAr: 'نظرة عامة' },
  { key: 'training', label: 'Training', labelAr: 'التدريب' },
  { key: 'problems', label: 'Problems', labelAr: 'المسائل' },
  { key: 'contests', label: 'Contests', labelAr: 'المسابقات' },
  { key: 'team', label: 'Team', labelAr: 'الفريق' },
  { key: 'calendar', label: 'Calendar', labelAr: 'التقويم' },
  { key: 'knowledge', label: 'Knowledge', labelAr: 'المعرفة' },
  { key: 'analytics', label: 'Analytics', labelAr: 'التحليلات' },
];

export const SECTION_META: Record<
  string,
  { kicker: string; kickerAr: string; title: string; titleAr: string; description: string; descriptionAr: string }
> = {
  overview: {
    kicker: 'Overview',
    kickerAr: 'نظرة عامة',
    title: 'Workspace Overview',
    titleAr: 'نظرة عامة على المساحة',
    description: 'Live summary of your active work, upcoming schedule, and team standing.',
    descriptionAr: 'ملخص مباشر لأعمالك النشطة والجدول القادم وترتيبك في الفريق.',
  },
  performance: {
    kicker: 'Unified Performance & Ranking',
    kickerAr: 'الأداء والتقييم والترتيب الموحد',
    title: 'Performance, Evaluations & Ranking',
    titleAr: 'الأداء والتقييم والترتيب',
    description: 'Notes, approved evaluations, and auditable performance points combined in one workflow.',
    descriptionAr: 'الملاحظات والتقييمات المعتمدة ونقاط الأداء القابلة للتدقيق في مسار واحد موحد.',
  },
  teams: {
    kicker: 'Organization Structure',
    kickerAr: 'الهيكل التنظيمي',
    title: 'Internal Teams',
    titleAr: 'الفرق الداخلية',
    description: 'Manage PHANTOMS internal teams, leadership seats, plans, and rosters.',
    descriptionAr: 'إدارة فرق PHANTOMS الداخلية ومقاعد القيادة والخطط وقوائم الأعضاء.',
  },
  team: {
    kicker: 'Team Workspace',
    kickerAr: 'فريقي',
    title: 'My Team',
    titleAr: 'فريقي',
    description: 'Your team membership, announcements, goals, and shared resources.',
    descriptionAr: 'عضويتك في الفريق والإعلانات والأهداف والموارد المشتركة.',
  },
  members: {
    kicker: 'Directory & Onboarding',
    kickerAr: 'الدليل والانضمام',
    title: 'Members & Invitations',
    titleAr: 'الأعضاء والدعوات',
    description: 'Member directory, status management, invitations, join approvals, and deletion requests.',
    descriptionAr: 'دليل الأعضاء وحالات العمل والدعوات ومراجعة طلبات الانضمام وحذف الحسابات.',
  },
  'web-projects': {
    kicker: 'Web Engineering Studio',
    kickerAr: 'مشاريع الويب',
    title: 'Web Projects & Ideas',
    titleAr: 'مشاريع الويب والأفكار',
    description: 'First-class project registry, ideas review, milestones, deliverables, and agreements.',
    descriptionAr: 'سجل مشاريع الويب ومراجعة الأفكار والمعالم الزمنية والمخرجات والاتفاقيات.',
  },
  projects: {
    kicker: 'Web Engineering Studio',
    kickerAr: 'مشاريع الويب',
    title: 'Web Projects & Agreements',
    titleAr: 'مشاريع الويب والاتفاقيات',
    description: 'Explore projects, submit new ideas, accept agreements, and submit weekly progress.',
    descriptionAr: 'استعرض المشاريع واقترح أفكاراً جديدة واقبل الاتفاقيات وأرسل تقاريرك الأسبوعية.',
  },
  icpc: {
    kicker: 'Competitive Programming',
    kickerAr: 'البرمجة التنافسية',
    title: 'ICPC Hub',
    titleAr: 'مركز ICPC',
    description: 'Training roadmap, problem assignments, contests, sessions, and knowledge base.',
    descriptionAr: 'خطة التدريب وتكليفات المسائل والمسابقات والجلسات وقاعدة المعرفة.',
  },
  meetings: {
    kicker: 'Scheduling & Attendance',
    kickerAr: 'الجدولة والحضور',
    title: 'Meetings & Schedule',
    titleAr: 'الاجتماعات والجدول',
    description: 'Unified meeting scheduling and attendance tracking in Cairo time (Africa/Cairo).',
    descriptionAr: 'نظام موحد لجدولة الاجتماعات وتسجيل الحضور بتوقيت القاهرة.',
  },
  ledger: {
    kicker: 'Financial Operations',
    kickerAr: 'العمليات المالية',
    title: 'Financial Ledger',
    titleAr: 'السجل المالي',
    description: 'Dues, member payments, approval decisions, expenses, and balances.',
    descriptionAr: 'المستحقات ومدفوعات الأعضاء ومراجعتها والمصروفات والأرصدة.',
  },
  references: {
    kicker: 'Knowledge Resources',
    kickerAr: 'مكتبة الموارد',
    title: 'Reference Library',
    titleAr: 'مكتبة المراجع',
    description: 'Curated learning links, guides, and team documentation.',
    descriptionAr: 'روابط التعلم والأدلة والمراجع المعتمدة للفريق.',
  },
  announcements: {
    kicker: 'Broadcasts',
    kickerAr: 'التعميمات',
    title: 'Announcements',
    titleAr: 'الإعلانات',
    description: 'Publish prioritized announcements to PHANTOMS members and teams.',
    descriptionAr: 'نشر الإعلانات حسب الأولوية لأعضاء وفرق PHANTOMS.',
  },
  communications: {
    kicker: 'Outbox & Channels',
    kickerAr: 'القنوات وطابور الإرسال',
    title: 'Telegram & Notification Queue',
    titleAr: 'تيليجرام وطابور الإشعارات',
    description: 'Unified notification outbox monitoring and Telegram bot channel controls with Cairo dates.',
    descriptionAr: 'متابعة طابور الإشعارات الموحد والتحكم بقناة تيليجرام بتوقيت القاهرة.',
  },
  access: {
    kicker: 'Governance & RBAC',
    kickerAr: 'الحوكمة والصلاحيات',
    title: 'Access & Governance',
    titleAr: 'الصلاحيات والحوكمة',
    description: 'Server-enforced Owner/Admin/Head/Monitor roles and capability matrix.',
    descriptionAr: 'إدارة صلاحيات المالك والإدارة وقادة ومراقبي الفرق ومصفوفة الصلاحيات.',
  },
  plan: {
    kicker: 'Team Strategy',
    kickerAr: 'استراتيجية الفريق',
    title: 'Team Plan & Goals',
    titleAr: 'خطة وأهداف الفريق',
    description: 'Maintain your team roadmap and measurable performance goals.',
    descriptionAr: 'تحديث خطة الفريق وأهداف الأداء القابلة للقياس.',
  },
  notes: {
    kicker: 'Team Context',
    kickerAr: 'ملاحظات الفريق',
    title: 'Team Notes',
    titleAr: 'ملاحظات الفريق',
    description: 'Shared team notes linked to members and performance reviews.',
    descriptionAr: 'ملاحظات الفريق المشتركة المرتبطة بالأعضاء وتقييمات الأداء.',
  },
  settings: {
    kicker: 'Member Profile',
    kickerAr: 'ملف العضو',
    title: 'Profile & Settings',
    titleAr: 'الملف الشخصي والإعدادات',
    description: 'Keep your profile, specialization, links, and account preferences up to date.',
    descriptionAr: 'حدّث بياناتك الشخصية والتخصص والروابط وإعدادات حسابك.',
  },
};

export async function requireShellSession(): Promise<ShellData> {
  const data = await shellData();
  if (!data) redirect('/login');
  return data;
}

export async function requireWorkspace(
  kind: 'member' | 'admin' | 'team',
  teamId?: string,
): Promise<{ data: ShellData; workspace: ShellWorkspace }> {
  const data = await requireShellSession();
  const workspace = data.workspaces.find(
    (w) => w.kind === kind && (kind !== 'team' || w.teamId === teamId),
  );
  if (!workspace) {
    redirect(data.defaultHref);
  }
  return { data, workspace };
}

export function assertNavAllowed(workspace: ShellWorkspace, href: string) {
  const allowed = navigationItems(workspace).some((item) => item.href === href);
  if (!allowed) notFound();
}

export async function loadWorkspaceTasks(workspace: WorkspaceRef): Promise<TaskListItem[]> {
  const token = await sessionToken();
  const raw = await rpc(
    'work_task_list',
    { p_workspace: workspace.kind, p_team: workspace.teamId ?? null },
    token,
  ).catch((err) => {
    if (err instanceof GatewayError && err.status === 401) redirect('/login');
    return [];
  });

  const list = Array.isArray(raw) ? (raw as Array<Record<string, unknown>>) : [];
  let memberNames = new Map<number, string>();
  if (workspace.kind !== 'member' && list.length > 0) {
    const members = await restSelect<{ id: number; full_name: string }>(
      'members',
      'id,full_name',
      token,
      { limit: '500' },
    ).catch(() => []);
    memberNames = new Map(members.map((m) => [m.id, m.full_name]));
  }

  return list.map((row) => {
    const memberId = typeof row.member_id === 'number' ? row.member_id : undefined;
    return {
      assignmentId: String(row.assignmentId ?? row.assignment_id ?? row.id ?? ''),
      taskId: String(row.taskId ?? row.task_id ?? ''),
      title: String(row.title ?? 'Task'),
      state: String(row.state ?? 'assigned'),
      deadline: row.deadline ? String(row.deadline) : null,
      points: typeof row.points === 'number' ? row.points : Number(row.points ?? 0),
      memberId,
      memberName:
        typeof row.member_name === 'string'
          ? row.member_name
          : memberId
            ? memberNames.get(memberId)
            : undefined,
    };
  });
}

export async function loadMemberInbox(): Promise<InboxItem[]> {
  const token = await sessionToken();
  const [rawNotifs, rawAnnouncements] = await Promise.all([
    rpc('work_my_notifications', {}, token).catch((error) => {
      logServerLoaderError({
        route: '/member/notifications',
        loader: 'loadMemberInbox',
        operation: 'rpc:work_my_notifications',
        error,
      });
      if (isAuthError(error)) throw error;
      return [];
    }),
    restSelect<Record<string, unknown>>(
      'announcements',
      'id,title,content,priority,is_active,created_at',
      token,
      { is_active: 'eq.true', order: 'created_at.desc', limit: '50' },
    ).catch((error) => {
      logServerLoaderError({
        route: '/member/notifications',
        loader: 'loadMemberInbox',
        operation: 'rest:announcements',
        error,
      });
      if (isAuthError(error)) throw error;
      return [];
    }),
  ]);

  const taskNotifications = Array.isArray(rawNotifs)
    ? (rawNotifs as Array<Record<string, unknown>>)
    : [];
  const announcements = Array.isArray(rawAnnouncements) ? rawAnnouncements : [];

  const items: InboxItem[] = [];
  for (const n of taskNotifications) {
    const eventType = typeof n.type === 'string' ? n.type.replaceAll('_', ' ') : 'Task update';
    items.push({
      kind: 'task',
      id: String(n.eventId ?? n.id ?? ''),
      title: String(n.title ?? n.message ?? eventType),
      body: typeof n.body === 'string' ? n.body : typeof n.message === 'string' ? n.message : undefined,
      read: Boolean(n.readAt || n.read_at || n.is_read),
      createdAt: n.createdAt ? String(n.createdAt) : n.created_at ? String(n.created_at) : undefined,
    });
  }
  for (const a of announcements) {
    items.push({
      kind: 'announcement',
      id: String(a.id ?? ''),
      title: String(a.title ?? 'Announcement'),
      body: typeof a.content === 'string' ? a.content : undefined,
      read: Boolean(a.read_at || a.is_read),
      createdAt: a.created_at ? String(a.created_at) : undefined,
      priority: typeof a.priority === 'string' ? a.priority : undefined,
    });
  }
  items.sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));
  return items;
}
