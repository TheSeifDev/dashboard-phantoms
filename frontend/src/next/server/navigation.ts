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
  | 'settings'
  | 'help';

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
 * A fixed Home item, then a few shallow labelled sections of flat links
 * (Operations, Projects, Finance, Communication, Account) that can be
 * collapsed. Each route appears exactly once. Every entry is gated by the
 * workspace's server-derived permissions, so the shell can never show a
 * destination the server would reject (`assertNavAllowed` uses the same list).
 */
export type NavigationGroupKey = 'home' | 'operations' | 'projects' | 'finance' | 'communication' | 'account';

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
  projects: ['المشاريع', 'Projects'],
  finance: ['المالية', 'Finance'],
  communication: ['التواصل', 'Communication'],
  account: ['الحساب', 'Account'],
};

const LAYOUT: Array<Exclude<NavigationGroupKey, 'home'>> = [
  'operations',
  'projects',
  'finance',
  'communication',
  'account',
];

function entriesFor(workspace: ShellWorkspace): { home: Entry[]; groups: Record<Exclude<NavigationGroupKey, 'home'>, Entry[]> } {
  const p = workspace.permissions;
  const has = (permission?: string) => !permission || p.includes(permission);
  const pick = (list: Entry[]) => list.filter((entry) => has(entry[5]));

  if (workspace.kind === 'member') {
    return {
      home: pick([['overview', 'Home', 'الرئيسية', '', 'grid']]),
      groups: {
        operations: pick([
          ['tasks', 'Tasks', 'المهام', 'tasks', 'tasks'],
          ['meetings', 'Meetings & QR', 'الاجتماعات وكود الحضور', 'meetings', 'calendar'],
          ['team', 'My Teams', 'فرقي', 'team', 'users'],
          ['performance', 'Performance', 'الأداء', 'performance', 'chart'],
        ]),
        projects: pick([
          ['projects', 'Web Projects', 'مشروعات الويب', 'projects', 'folder'],
          ['icpc', 'ICPC Hub', 'مركز ICPC', 'icpc', 'code'],
          ['references', 'References', 'المراجع', 'references', 'book'],
        ]),
        finance: pick([['ledger', 'Team Ledger', 'خزنة الفريق', 'ledger', 'wallet']]),
        communication: pick([['notifications', 'Notifications', 'الإشعارات', 'notifications', 'bell']]),
        account: pick([['settings', 'Settings', 'الإعدادات', 'settings', 'settings']]),
      },
    };
  }

  if (workspace.kind === 'admin') {
    return {
      home: pick([['dashboard', 'Dashboard', 'لوحة التحكم', 'dashboard', 'grid', 'dashboard']]),
      groups: {
        operations: pick([
          ['tasks', 'Tasks', 'المهام', 'tasks', 'tasks', 'tasks'],
          ['meetings', 'Meetings', 'الاجتماعات', 'meetings', 'calendar', 'members'],
          ['members', 'Members', 'الأعضاء', 'members', 'users', 'members'],
          ['teams', 'Teams', 'الفرق', 'teams', 'users', 'members'],
          ['performance', 'Performance', 'الأداء والترتيب', 'performance', 'chart', 'ranking'],
        ]),
        projects: pick([
          ['web-projects', 'Web Projects', 'مشروعات الويب', 'web-projects', 'folder', 'web_projects'],
          ['icpc', 'ICPC Hub', 'مركز ICPC', 'icpc', 'code', 'dashboard'],
          ['references', 'References', 'المراجع', 'references', 'book', 'members'],
        ]),
        finance: pick([['ledger', 'Ledger', 'الخزنة', 'ledger', 'wallet', 'members']]),
        communication: pick([
          ['announcements', 'Announcements', 'الإعلانات', 'announcements', 'megaphone', 'announcements'],
          ['communications', 'Telegram & Queue', 'تيليجرام وقائمة الانتظار', 'communications', 'message', 'whatsapp'],
          ['assistant', 'AI Assistant', 'المساعد الذكي', 'assistant', 'sparkles', 'ai_assistant'],
        ]),
        account: pick([['access', 'Access', 'الصلاحيات', 'access', 'shield', 'owner']]),
      },
    };
  }

  return {
    home: pick([['overview', 'Team Home', 'الرئيسية', '', 'grid', 'dashboard']]),
    groups: {
      operations: pick([
        ['tasks', 'Tasks', 'المهام', 'tasks', 'tasks', 'tasks'],
        ['members', 'Members', 'الأعضاء', 'members', 'users', 'members'],
        ['performance', 'Performance', 'الأداء والترتيب', 'performance', 'chart', 'ranking'],
        ['plan', 'Plan & Schedule', 'الخطة والجدول', 'plan', 'calendar', 'dashboard'],
      ]),
      projects: [],
      finance: pick([['ledger', 'Team Ledger', 'خزنة الفريق', 'ledger', 'wallet', 'members']]),
      communication: pick([
        ['announcements', 'Announcements', 'الإعلانات', 'announcements', 'megaphone', 'announcements'],
        ['notes', 'Team Notes', 'ملاحظات الفريق', 'notes', 'book', 'notes'],
      ]),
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

export type NavigationAction = {
  key: string;
  label: string;
  labelAr: string;
  /** Destination page that owns the create flow. */
  href: string;
  icon: NavigationIcon;
};

/**
 * Context-aware "Create" destinations for the top navbar. Each entry points at
 * a page the workspace is already authorized for (checked against
 * `navigationItems`), so the navbar never links to a route the server rejects.
 */
export function navigationActions(workspace: ShellWorkspace): NavigationAction[] {
  const base = workspaceBase(workspace);
  const allowed = new Set(navigationItems(workspace).map((item) => item.href));
  const candidates: Array<NavigationAction & { itemHref: string }> = [
    { key: 'task', label: 'New task', labelAr: 'مهمة جديدة', icon: 'tasks', itemHref: `${base}/tasks`, href: `${base}/tasks` },
    { key: 'meeting', label: 'New meeting', labelAr: 'اجتماع جديد', icon: 'calendar', itemHref: `${base}/meetings`, href: `${base}/meetings` },
    { key: 'announcement', label: 'New announcement', labelAr: 'إعلان جديد', icon: 'megaphone', itemHref: `${base}/announcements`, href: `${base}/announcements` },
    { key: 'project', label: 'New web project', labelAr: 'مشروع ويب جديد', icon: 'folder', itemHref: `${base}/web-projects`, href: `${base}/web-projects` },
    { key: 'ledger', label: 'New ledger entry', labelAr: 'قيد مالي جديد', icon: 'wallet', itemHref: `${base}/ledger`, href: `${base}/ledger` },
  ];
  if (workspace.kind === 'member') return [];
  return candidates
    .filter((action) => allowed.has(action.itemHref))
    .map(({ itemHref: _itemHref, ...action }) => action);
}

/** Notifications destination for the navbar bell, always an authorized route. */
export function notificationsHref(workspace: ShellWorkspace): string {
  if (workspace.kind === 'member') return '/member/notifications';
  const base = workspaceBase(workspace);
  const allowed = navigationItems(workspace).map((item) => item.href);
  return [ `${base}/communications`, `${base}/announcements` ].find((href) => allowed.includes(href)) ?? '/account/settings';
}
