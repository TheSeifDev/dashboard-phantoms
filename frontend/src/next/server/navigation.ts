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

/**
 * One navigation model for every workspace (Admin, Team, Member).
 *
 * Groups mirror the older PHANTOMS (legacy Vite) sidebar: a fixed home item,
 * a few collapsible sections of flat links. There is no nesting beyond one
 * collapsible group, and each route appears exactly once. Every entry is gated
 * by the workspace's server-derived permissions, so the shell can never show a
 * destination the server would reject (`assertNavAllowed` uses the same list).
 */
export type NavigationGroupKey = 'home' | 'operations' | 'icpc' | 'web' | 'communication' | 'account';

export type NavigationGroup = {
  key: NavigationGroupKey;
  label: string;
  labelAr: string;
  /** Home groups are always expanded and have no toggle. */
  home?: boolean;
  items: NavigationItem[];
};

export type NavigationItem = {
  key: string;
  label: string;
  labelAr: string;
  href: string;
  icon: NavigationIcon;
  group: NavigationGroupKey;
};

type Entry = [key: string, label: string, labelAr: string, path: string, icon: NavigationIcon, permission?: string];

const GROUP_LABELS: Record<Exclude<NavigationGroupKey, 'home'>, [string, string]> = {
  operations: ['العمليات', 'Operations'],
  icpc: ['البرمجة التنافسية', 'Competitive programming'],
  web: ['مشروعات الويب', 'Web projects'],
  communication: ['التواصل', 'Communication'],
  account: ['الحساب والإدارة', 'Account & administration'],
};

const LAYOUT: Array<Exclude<NavigationGroupKey, 'home'>> = ['operations', 'icpc', 'web', 'communication', 'account'];

function entriesFor(workspace: ShellWorkspace): { home: Entry[]; groups: Record<Exclude<NavigationGroupKey, 'home'>, Entry[]> } {
  const p = workspace.permissions;
  const has = (permission?: string) => !permission || p.includes(permission);
  const pick = (list: Entry[]) => list.filter((entry) => has(entry[5]));

  if (workspace.kind === 'member') {
    return {
      home: pick([['overview', 'Home', 'الرئيسية', '', 'grid']]),
      groups: {
        operations: pick([
          ['tasks', 'My Tasks', 'مهامي', 'tasks', 'tasks'],
          ['performance', 'My Performance', 'أدائي', 'performance', 'chart'],
          ['meetings', 'Meetings & My QR', 'الاجتماعات وكود حضوري', 'meetings', 'calendar'],
          ['team', 'My Teams', 'فرقي', 'team', 'users'],
          ['ledger', 'Team Ledger', 'خزنة التيم', 'ledger', 'wallet'],
          ['references', 'References', 'المراجع', 'references', 'book'],
        ]),
        icpc: pick([['icpc', 'ICPC Hub', 'ICPC Hub', 'icpc', 'code']]),
        web: pick([['projects', 'Web Projects', 'مشروعات الويب', 'projects', 'folder']]),
        communication: pick([['notifications', 'Notifications', 'الإشعارات', 'notifications', 'bell']]),
        account: pick([['settings', 'Profile & Settings', 'الحساب والإعدادات', 'settings', 'settings']]),
      },
    };
  }

  if (workspace.kind === 'admin') {
    return {
      home: pick([['dashboard', 'Dashboard', 'الرئيسية', 'dashboard', 'grid', 'dashboard']]),
      groups: {
        operations: pick([
          ['tasks', 'Tasks', 'المهام', 'tasks', 'tasks', 'tasks'],
          ['members', 'Members', 'الأعضاء', 'members', 'users', 'members'],
          ['teams', 'Internal Teams', 'الفرق الداخلية', 'teams', 'users', 'members'],
          ['performance', 'Evaluations & Ranking', 'التقييمات والترتيب', 'performance', 'chart', 'ranking'],
          ['meetings', 'Meetings & Attendance', 'الاجتماعات والحضور', 'meetings', 'calendar', 'members'],
          ['ledger', 'Ledger', 'الخزنة', 'ledger', 'wallet', 'members'],
          ['references', 'References', 'المصادر', 'references', 'book', 'members'],
        ]),
        icpc: pick([['icpc', 'ICPC Hub', 'ICPC Hub', 'icpc', 'code', 'dashboard']]),
        web: pick([['web-projects', 'Web Projects', 'مشروعات الويب', 'web-projects', 'folder', 'web_projects']]),
        communication: pick([
          ['announcements', 'Announcements', 'الإعلانات', 'announcements', 'megaphone', 'announcements'],
          ['communications', 'Telegram & Queue', 'بوت تلجرام', 'communications', 'message', 'whatsapp'],
          ['assistant', 'AI Assistant', 'المساعد الذكي', 'assistant', 'sparkles', 'ai_assistant'],
        ]),
        account: pick([['access', 'Admins & Access', 'إدارة المشرفين والصلاحيات', 'access', 'shield', 'owner']]),
      },
    };
  }

  return {
    home: pick([['overview', 'Team Home', 'الرئيسية', '', 'grid', 'dashboard']]),
    groups: {
      operations: pick([
        ['tasks', 'Team Tasks', 'مهام الفريق', 'tasks', 'tasks', 'tasks'],
        ['members', 'Team Members', 'أعضاء الفريق', 'members', 'users', 'members'],
        ['performance', 'Evaluations & Ranking', 'التقييمات والترتيب', 'performance', 'chart', 'ranking'],
        ['plan', 'Plan & Schedule', 'الخطة والجدول', 'plan', 'calendar', 'dashboard'],
        ['notes', 'Team Notes', 'ملاحظات الفريق', 'notes', 'book', 'notes'],
        ['announcements', 'Announcements', 'الإعلانات', 'announcements', 'megaphone', 'announcements'],
        ['ledger', 'Team Ledger', 'مالية الفريق', 'ledger', 'wallet', 'members'],
      ]),
      icpc: [],
      web: [],
      communication: [],
      account: [],
    },
  };
}

export function navigationGroups(workspace: ShellWorkspace): NavigationGroup[] {
  const base = workspaceBase(workspace);
  const { home, groups } = entriesFor(workspace);
  const toItems = (entries: Entry[], group: NavigationGroupKey): NavigationItem[] =>
    entries.map(([key, label, labelAr, path, icon]) => ({
      key,
      label,
      labelAr,
      icon,
      group,
      href: path ? `${base}/${path}` : base,
    }));
  const result: NavigationGroup[] = [
    { key: 'home', label: 'Home', labelAr: 'الرئيسية', home: true, items: toItems(home, 'home') },
  ];
  for (const key of LAYOUT) {
    const items = toItems(groups[key], key);
    if (items.length) result.push({ key, label: GROUP_LABELS[key][1], labelAr: GROUP_LABELS[key][0], items });
  }
  return result;
}

/** Flat, permission-filtered list used for route authorization checks. */
export function navigationItems(workspace: ShellWorkspace): NavigationItem[] {
  return navigationGroups(workspace).flatMap((group) => group.items);
}
