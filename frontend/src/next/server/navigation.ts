export type ShellWorkspace = {
  kind: 'member' | 'admin' | 'team';
  teamId?: string;
  roleLabel: string;
  roleLabelAr: string;
  label: string;
  labelAr: string;
  permissions: string[];
};

export type NavigationIcon =
  | 'grid'
  | 'tasks'
  | 'chart'
  | 'users'
  | 'folder'
  | 'code'
  | 'wallet'
  | 'calendar'
  | 'book'
  | 'bell'
  | 'megaphone'
  | 'message'
  | 'sparkles'
  | 'shield'
  | 'settings';

export type NavigationItem = {
  key: string;
  label: string;
  labelAr: string;
  href: string;
  icon: NavigationIcon;
  group: 'core' | 'work' | 'operations' | 'system';
};

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function shellWorkspaces(
  memberActive: boolean,
  access: {
    role?: string;
    permissions?: Record<string, boolean>;
    teams?: Array<{
      team_id: string;
      name: string;
      role: string | null;
      permissions?: Record<string, boolean>;
    }>;
  },
): ShellWorkspace[] {
  const enabled = (permissions?: Record<string, boolean>) =>
    Object.keys(permissions ?? {}).filter((key) => permissions?.[key] === true);

  const result: ShellWorkspace[] = [];

  if (access.role === 'owner' || access.role === 'admin') {
    const isOwner = access.role === 'owner';
    result.push({
      kind: 'admin',
      label: isOwner ? 'Owner Workspace' : 'Admin Workspace',
      labelAr: isOwner ? 'مساحة المالك' : 'مساحة الإدارة',
      roleLabel: isOwner ? 'Owner' : 'Admin',
      roleLabelAr: isOwner ? 'مالك' : 'إداري',
      permissions: isOwner
        ? [
            'dashboard',
            'tasks',
            'members',
            'ranking',
            'notes',
            'announcements',
            'whatsapp',
            'ai_assistant',
            'web_projects',
            'owner',
          ]
        : enabled(access.permissions),
    });
  }

  for (const team of access.teams ?? []) {
    if (uuidPattern.test(team.team_id) && (team.role === 'head' || team.role === 'monitor')) {
      const isHead = team.role === 'head';
      result.push({
        kind: 'team',
        teamId: team.team_id,
        label: team.name,
        labelAr: team.name,
        roleLabel: isHead ? 'Team Head' : 'Team Monitor',
        roleLabelAr: isHead ? 'قائد فريق' : 'مراقب فريق',
        permissions: enabled(team.permissions),
      });
    }
  }

  if (memberActive) {
    result.push({
      kind: 'member',
      label: 'Member Portal',
      labelAr: 'بوابة العضو',
      roleLabel: 'Member',
      roleLabelAr: 'عضو',
      permissions: [],
    });
  }

  return result;
}

export function workspaceBase(workspace: ShellWorkspace): string {
  return workspace.kind === 'team' ? `/team/${workspace.teamId}` : `/${workspace.kind}`;
}

export function workspaceLandingHref(workspace: ShellWorkspace): string {
  if (workspace.kind === 'admin') {
    return workspace.permissions.includes('dashboard') ? '/admin/dashboard' : '/admin/tasks';
  }
  return workspaceBase(workspace);
}

export function workspaceFromLocation(
  path: string,
  options: ShellWorkspace[],
): ShellWorkspace | undefined {
  return options.find(
    (option) => path === workspaceBase(option) || path.startsWith(`${workspaceBase(option)}/`),
  );
}

export function navigationItems(workspace: ShellWorkspace): NavigationItem[] {
  const base = workspaceBase(workspace);

  const entries: Array<
    [string, string, string, string, NavigationIcon, NavigationItem['group'], string?]
  > =
    workspace.kind === 'member'
      ? [
          ['overview', 'Overview', 'نظرة عامة', '', 'grid', 'core'],
          ['tasks', 'Tasks', 'مهامي', 'tasks', 'tasks', 'core'],
          ['performance', 'Performance & Ranking', 'الأداء والترتيب', 'performance', 'chart', 'core'],
          ['team', 'My Team', 'فريقي', 'team', 'users', 'work'],
          ['projects', 'Web Projects', 'مشاريع الويب', 'projects', 'folder', 'work'],
          ['icpc', 'ICPC Hub', 'مركز ICPC', 'icpc', 'code', 'work'],
          ['meetings', 'Meetings & Schedule', 'الاجتماعات والجدول', 'meetings', 'calendar', 'operations'],
          ['ledger', 'Ledger', 'السجل المالي', 'ledger', 'wallet', 'operations'],
          ['references', 'References', 'المراجع', 'references', 'book', 'operations'],
          ['notifications', 'Notifications', 'الإشعارات', 'notifications', 'bell', 'system'],
          ['settings', 'Profile & Settings', 'الملف والإعدادات', 'settings', 'settings', 'system'],
        ]
      : workspace.kind === 'admin'
        ? [
            ['dashboard', 'Main Dashboard', 'لوحة التحكم الرئيسية', 'dashboard', 'grid', 'core', 'dashboard'],
            ['tasks', 'Tasks & Reviews', 'المهام والمراجعات', 'tasks', 'tasks', 'core', 'tasks'],
            ['performance', 'Performance & Ranking', 'الأداء والتقييم والترتيب', 'performance', 'chart', 'core', 'ranking'],
            ['teams', 'Teams', 'الفرق', 'teams', 'users', 'work', 'members'],
            ['members', 'Members', 'الأعضاء', 'members', 'users', 'work', 'members'],
            ['web-projects', 'Web Projects', 'مشاريع الويب', 'web-projects', 'folder', 'work', 'web_projects'],
            ['icpc', 'ICPC Hub', 'مركز ICPC', 'icpc', 'code', 'work', 'dashboard'],
            ['meetings', 'Meetings & Schedule', 'الاجتماعات والجدول', 'meetings', 'calendar', 'operations', 'members'],
            ['ledger', 'Ledger', 'السجل المالي', 'ledger', 'wallet', 'operations', 'members'],
            ['references', 'References', 'المراجع', 'references', 'book', 'operations', 'members'],
            ['announcements', 'Announcements', 'الإعلانات', 'announcements', 'megaphone', 'operations', 'announcements'],
            ['communications', 'Telegram & Queue', 'تيليجرام والطابور', 'communications', 'message', 'system', 'whatsapp'],
            ['assistant', 'AI Assistant', 'المساعد الذكي', 'assistant', 'sparkles', 'system', 'ai_assistant'],
            ['access', 'Access & Governance', 'الصلاحيات والحوكمة', 'access', 'shield', 'system', 'owner'],
          ]
        : [
            ['overview', 'Team Overview', 'نظرة عامة للفريق', '', 'grid', 'core', 'dashboard'],
            ['tasks', 'Team Tasks', 'مهام الفريق', 'tasks', 'tasks', 'core', 'tasks'],
            ['performance', 'Performance & Ranking', 'الأداء والتقييم والترتيب', 'performance', 'chart', 'core', 'ranking'],
            ['members', 'Team Roster', 'أعضاء الفريق', 'members', 'users', 'work', 'members'],
            ['plan', 'Plan & Schedule', 'الخطة والجدول', 'plan', 'calendar', 'work', 'dashboard'],
            ['notes', 'Team Notes', 'ملاحظات الفريق', 'notes', 'book', 'operations', 'notes'],
            ['announcements', 'Announcements', 'إعلانات الفريق', 'announcements', 'megaphone', 'operations', 'announcements'],
            ['ledger', 'Team Ledger', 'مالية الفريق', 'ledger', 'wallet', 'operations', 'members'],
          ];

  return entries
    .filter(([, , , , , , permission]) => !permission || workspace.permissions.includes(permission))
    .map(([key, label, labelAr, path, icon, group]) => ({
      key,
      label,
      labelAr,
      icon,
      group,
      href: path ? `${base}/${path}` : base,
    }));
}
