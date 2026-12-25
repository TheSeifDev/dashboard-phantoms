import 'server-only';
import { GatewayError, rpc, sessionToken, uuid } from './task-gateway';
import { shellData } from './shell-data';
import { navigationItems, workspaceBase } from './workspace-navigation';

type Row = Record<string, unknown>;
type RecordFields = { title: string[]; detail?: string[]; meta?: string[]; date?: string; url?: string; href?: string };
export type ProductRecord = { title: string; detail?: string; meta?: string; date?: string; url?: string; href?: string };
export type ProductPanel = { title: string; records: ProductRecord[] };
const rows = (value: unknown): Row[] => Array.isArray(value) ? value.filter((r): r is Row => !!r && typeof r === 'object' && !Array.isArray(r)) : [];
const object = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {};
const string = (value: unknown) => typeof value === 'string' || typeof value === 'number' ? String(value) : '';
function panel(title: string, data: unknown, fields: RecordFields): ProductPanel {
  const pick = (row: Row, keys: string[] = []) => keys.map(key => string(row[key])).find(Boolean) ?? '';
  return { title, records: rows(data).map(row => {
    const url = fields.url ? string(row[fields.url]) : '';
    const href = fields.href ? string(row[fields.href]) : '';
    return { title: pick(row, fields.title) || 'Record', detail: pick(row, fields.detail), meta: pick(row, fields.meta),
      date: fields.date ? string(row[fields.date]) : '', url: /^https?:\/\//i.test(url) ? url : undefined,
      href: uuid.test(href) ? href : undefined };
  }) };
}
const names = { title: ['title','name','full_name','member_name','member'], detail: ['description','feedback','text'], meta: ['status','role','grade'], date: 'created_at' };

async function table(name: string, columns: string, token: string): Promise<Row[]> {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_ANON_KEY;
  if (!url || !key) throw new GatewayError(503);
  const response = await fetch(`${url.replace(/\/$/, '')}/rest/v1/${name}?select=${encodeURIComponent(columns)}&limit=500`, {
    cache: 'no-store', headers: { apikey: key, Authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw new GatewayError(response.status === 403 ? 403 : 400);
  return rows(await response.json());
}
export async function productPage(kind: string, section: string, teamId?: string, tab?: string) {
  if (kind !== 'member' && kind !== 'admin' && kind !== 'team') throw new GatewayError(404);
  if (kind === 'team' && (!teamId || !uuid.test(teamId))) throw new GatewayError(404);
  const data = await shellData();
  if (!data) throw new GatewayError(401);
  const workspace = data.workspaces.find(w => w.kind === kind && (kind !== 'team' || w.teamId === teamId));
  if (!workspace) throw new GatewayError(403);
  const href = section ? `${workspaceBase(workspace)}/${section}` : workspaceBase(workspace);
  if (!navigationItems(workspace).some(item => item.href === href)) throw new GatewayError(403);
  const token = await sessionToken();
  const call = (name: string, args: object = {}) => rpc(name, args, token);
  const snapshot = async () => object(await call('product_member_snapshot'));
  const panels: ProductPanel[] = [];
  const add = (title: string, value: unknown, fields: RecordFields = names) => panels.push(panel(title, value, fields));
  const teamArgs = { p_team_id: teamId };
  if (!section || section === 'dashboard') {
    if (kind === 'member') {
      const s = await snapshot();
      add('My teams', s.teams, { title: ['name'], meta: ['status'] });
      add('Recent evaluations', s.evaluations);
    } else if (kind === 'team') {
      add('Team', [{ name: workspace.label }]);
      if (workspace.permissions.includes('members')) add('Members', await call('team_list_roster', { ...teamArgs, p_feature: 'members' }));
      if (workspace.permissions.includes('tasks')) add('Tasks', await call('work_task_list', { p_workspace: 'team', p_team: teamId }), { title: ['title'], meta: ['state'] });
    } else {
      if (workspace.permissions.includes('tasks')) {
        const tasks = await call('work_task_list', { p_workspace: 'admin', p_team: null });
        add('Current assignments', tasks, { title: ['title'], meta: ['state'] });
      }
    }
  } else if (kind === 'member' && ['performance','team','settings'].includes(section)) {
    const s = await snapshot();
    if (section === 'team') add('My teams', s.teams);
    if (section === 'settings') add('Profile', [s.profile], { title: ['full_name'], detail: ['bio'], meta: ['email'] });
    if (section === 'performance') {
      add('Leaderboard', s.ranking, { title: ['name'], meta: ['rank','bonus'] });
      add('Evaluations', s.evaluations, { title: ['title'], detail: ['feedback'], meta: ['grade'], date: 'created_at' });
      add('Related notes', s.notes, { title: ['text'], date: 'created_at' });
    }
  } else if (kind === 'admin' && section === 'teams') add('Internal teams', await call('owner_list_teams'), { title: ['name'], meta: ['member_count'] });
  else if (kind === 'team' && section === 'members') add('Roster', await call('team_list_roster', { ...teamArgs, p_feature: 'members' }));
  else if (kind === 'team' && section === 'performance') {
    add('Ranking', await call('team_list_ranking', teamArgs), { title: ['full_name'], meta: ['bonus_points'] });
    add('Evaluations', await call('team_list_evaluations', teamArgs));
  } else if (kind === 'team' && section === 'notes') add('Notes', await call('team_list_notes', teamArgs), { title: ['text'], meta: ['target_name'], date: 'created_at' });
  else if (kind === 'team' && section === 'announcements') add('Announcements', await call('team_list_announcements', teamArgs));
  else if (section === 'ledger') {
    const s = object(await call(kind === 'member' ? 'member_ledger' : kind === 'team' ? 'admin_ledger_overview' : 'admin_ledger_overview',
      kind === 'admin' ? { p_unit: null } : kind === 'team' ? { p_team_id: teamId } : {}));
    add('Balances', [object(s.summary)], { title: ['balance','remaining'], meta: ['expected'] });
    for (const key of ['entries','dues','payments','expenses']) if (Array.isArray(s[key]))
      add(key, s[key], { title: ['title','label','kind'], detail: ['note'], meta: ['status','amount'], date: 'occurred_on' });
  } else if (section === 'meetings') {
    const s = object(await call(kind === 'member' ? 'member_meetings' : 'admin_list_meetings', kind === 'member' ? {} : { p_limit: 100, p_offset: 0 }));
    for (const key of ['meetings','upcoming','history']) if (Array.isArray(s[key]))
      add(key, s[key], { title: ['title'], detail: ['description'], meta: ['mode'], date: 'starts_at', url: 'online_url' });
  } else if (section === 'references') {
    const s = object(await call(kind === 'member' ? 'member_references' : 'admin_list_references'));
    add('Reference library', s.links, { title: ['title'], detail: ['description'], meta: ['category'], url: 'url' });
  } else if (section === 'icpc') {
    const allowed = ['overview','training','problems','contests','team','calendar','knowledge','analytics'];
    const chosen = allowed.includes(tab ?? '') ? tab : 'overview';
    const calls: Record<string, [string, object]> = {
      overview: ['icpc_overview', { p_days: 180, p_scope: null }], training: ['icpc_training', {}],
      problems: ['icpc_problems', { p_filters: {} }], contests: ['icpc_contests', {}], team: ['icpc_team', { p_days: 90 }],
      calendar: ['icpc_calendar', { p_from: new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date()),
        p_to: new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date(Date.now()+30*86400000)) }],
      knowledge: ['icpc_notes', { p_query: null }], analytics: ['icpc_analytics', { p_days: 90 }],
    };
    const [name,args] = calls[chosen ?? 'overview'];
    const s = object(await call(name,args));
    for (const [key,value] of Object.entries(s)) if (Array.isArray(value) && key !== 'directory') add(key, value, {
      title: ['title','name','member','platform','difficulty','week','status','stage'], detail: ['description','content_md'],
      meta: ['status','solved','total'], date: 'starts_at', url: 'url',
    });
    if (!panels.length) add('Overview', [s], { title: ['title','name'], meta: ['streak','weekly'] });
  } else if (section === 'projects' || section === 'web-projects') {
    const projects = await table('web_projects', 'id,name,short_description,status,updated_at', token);
    add('Projects', projects, { title: ['name'], detail: ['short_description'], meta: ['status'], date: 'updated_at', href: 'id' });
    add('Ideas', await table('web_ideas', 'id,title,short_description,review_status,submitted_at', token),
      { title: ['title'], detail: ['short_description'], meta: ['review_status'], date: 'submitted_at' });
  } else if (kind === 'admin' && section === 'performance') {
    add('Evaluations', await table('member_evaluations','id,title,feedback,grade,points,created_at',token));
    if (workspace.permissions.includes('notes')) add('Notes', await table('notes','id,text,target_name,created_at',token), { title: ['text'], meta: ['target_name'], date: 'created_at' });
    add('Member ranking', await table('members','id,full_name,completion_rank,bonus_infinite',token),
      { title: ['full_name'], meta: ['completion_rank','bonus_infinite'] });
  } else if (kind === 'admin' && section === 'members') add('Members', await table('members','id,full_name,email,work_status',token));
  else if (kind === 'admin' && section === 'announcements') add('Announcements', await table('announcements','id,title,content,created_at',token));
  else if (kind === 'admin' && section === 'access') add('Team access', await call('owner_list_teams'), { title: ['name'], meta: ['member_count'] });
  else throw new GatewayError(404);
  return { workspace, panels };
}
