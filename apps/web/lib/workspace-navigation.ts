export type ShellWorkspace = { kind: 'member' | 'admin' | 'team'; teamId?: string; label: string; permissions: string[] };
export type NavigationItem = { label: string; href: string; icon: string };
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function shellWorkspaces(memberActive: boolean, access: {
  role?: string; permissions?: Record<string, boolean>;
  teams?: Array<{ team_id: string; name: string; role: string | null; permissions?: Record<string, boolean> }>;
}): ShellWorkspace[] {
  const enabled = (permissions?: Record<string, boolean>) => Object.keys(permissions ?? {}).filter(key => permissions?.[key] === true);
  const result: ShellWorkspace[] = memberActive ? [{ kind: 'member', label: 'Member workspace', permissions: [] }] : [];
  if (access.role === 'owner' || access.role === 'admin') result.push({
    kind: 'admin', label: 'Admin workspace',
    permissions: access.role === 'owner' ? ['dashboard','tasks','members','ranking','notes','announcements','whatsapp','ai_assistant','web_projects','owner'] : enabled(access.permissions),
  });
  for (const team of access.teams ?? []) {
    if (uuidPattern.test(team.team_id) && (team.role === 'head' || team.role === 'monitor')) result.push({
      kind: 'team', teamId: team.team_id, label: team.name, permissions: enabled(team.permissions),
    });
  }
  return result;
}
export function workspaceBase(workspace: ShellWorkspace): string {
  return workspace.kind === 'team' ? `/team/${workspace.teamId}` : `/${workspace.kind}`;
}
export function workspaceFromLocation(path: string, options: ShellWorkspace[]): ShellWorkspace | undefined {
  return options.find(option => path === workspaceBase(option) || path.startsWith(`${workspaceBase(option)}/`));
}
export function navigationItems(workspace: ShellWorkspace): NavigationItem[] {
  const base = workspaceBase(workspace);
  const entries: Array<[string, string, string, string?]> = workspace.kind === 'member' ? [
    ['Overview','','grid'], ['Tasks','tasks','tasks'], ['Performance','performance','chart'],
    ['Team','team','users'], ['Web Projects','projects','folder'], ['ICPC Hub','icpc','code'],
    ['Ledger','ledger','wallet'], ['Meetings','meetings','calendar'], ['References','references','folder'],
    ['Notifications','notifications','bell'], ['Settings','settings','settings'],
  ] : workspace.kind === 'admin' ? [
    ['Dashboard','dashboard','grid','dashboard'], ['Tasks','tasks','tasks','tasks'], ['Teams','teams','users','members'],
    ['Members','members','users','members'], ['Performance','performance','chart','ranking'],
    ['Web Projects','web-projects','folder','web_projects'], ['ICPC Hub','icpc','code','dashboard'],
    ['Ledger','ledger','wallet','members'], ['Meetings','meetings','calendar','members'],
    ['References','references','folder','members'], ['Announcements','announcements','bell','announcements'],
    ['Communications','communications','bell','whatsapp'], ['Assistant','assistant','code','ai_assistant'],
    ['Access','access','settings','owner'],
  ] : [
    ['Overview','','grid','dashboard'], ['Plan','plan','calendar','dashboard'], ['Tasks','tasks','tasks','tasks'], ['Members','members','users','members'],
    ['Performance','performance','chart','ranking'], ['Notes','notes','tasks','notes'],
    ['Announcements','announcements','bell','announcements'], ['Ledger','ledger','wallet','members'],
  ];
  return entries.filter(([, , , permission]) => !permission || workspace.permissions.includes(permission))
    .map(([label, path, icon]) => ({ label, icon, href: path ? `${base}/${path}` : base }));
}
