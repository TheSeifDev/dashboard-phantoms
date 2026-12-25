import 'server-only';
import { GatewayError, rpc, sessionToken, uuid } from './task-gateway';
import { shellData } from './shell-data';
import { navigationItems, workspaceBase } from './workspace-navigation';
import { cairoDateInput } from '../../../packages/domain/src/date-time';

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

async function table(name: string, columns: string, token: string, filter?: { column: string; value: string }): Promise<Row[]> {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_ANON_KEY;
  if (!url || !key) throw new GatewayError(503);
  const query = new URLSearchParams({ select:columns, limit:'500' });
  if (filter) query.set(filter.column, `eq.${filter.value}`);
  const response = await fetch(`${url.replace(/\/$/, '')}/rest/v1/${name}?${query}`, {
    cache: 'no-store', headers: { apikey: key, Authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw new GatewayError(response.status === 403 ? 403 : 400);
  return rows(await response.json());
}
export async function productProject(kind: string, id: string) {
  if (!['member','admin'].includes(kind) || !uuid.test(id)) throw new GatewayError(404);
  const access = await shellData();
  if (!access) throw new GatewayError(401);
  const workspace = access.workspaces.find(w => w.kind === kind);
  const section = kind === 'member' ? 'projects' : 'web-projects';
  if (!workspace || !navigationItems(workspace).some(item => item.href === `/${kind}/${section}`)) throw new GatewayError(403);
  const token = await sessionToken();
  const project = (await table('web_projects','id,name,description,short_description,status,priority,expected_delivery_date',token,{column:'id',value:id}))[0];
  if (!project) throw new GatewayError(404);
  const filter = {column:'project_id',value:id};
  const panels = [
    panel('Project', [project], {title:['name'],detail:['description','short_description'],meta:['status']}),
    panel('Tasks', await table('web_project_tasks','title,description,status,priority,due_date',token,filter),
      {title:['title'],detail:['description'],meta:['status'],date:'due_date'}),
    panel('Milestones', await table('web_project_milestones','title,description,status,due_date',token,filter),
      {title:['title'],detail:['description'],meta:['status'],date:'due_date'}),
    panel('Updates', await table('web_project_updates','title,body,update_type,created_at',token,filter),
      {title:['title'],detail:['body'],meta:['update_type'],date:'created_at'}),
    panel('Reports', await table('web_project_member_reports','completed_this_week,working_on,next_week_plan,status,submitted_at',token,filter),
      {title:['completed_this_week','working_on'],detail:['next_week_plan'],meta:['status'],date:'submitted_at'}),
    panel('Resources', await table('web_resources','title,description,external_url,access_status',token,filter),
      {title:['title'],detail:['description'],meta:['access_status'],url:'external_url'}),
  ];
  return { title:string(project.name), workspace, panels };
}
export async function productTeam(id: string) {
  if (!uuid.test(id)) throw new GatewayError(404);
  const access = await shellData();
  if (!access) throw new GatewayError(401);
  const workspace = access.workspaces.find(w => w.kind === 'admin' && w.permissions.includes('owner'));
  if (!workspace) throw new GatewayError(403);
  const token = await sessionToken();
  const teams = rows(await rpc('owner_list_teams', {}, token));
  const team = teams.find(t => t.team_id === id);
  if (!team) throw new GatewayError(404);
  const panels = [panel('Team', [team], {title:['name'],meta:['slug']}),
    panel('Leadership', team.assignments, {title:['email'],meta:['role'],date:'created_at'})];
  if (team.is_active) {
    const roster = await rpc('team_list_roster', {p_team_id:id,p_feature:'members'}, token);
    panels.push(panel('Roster', roster, {title:['full_name'],meta:['membership_status']}));
    const ranking = await rpc('team_list_ranking', {p_team_id:id}, token);
    panels.push(panel('Ranking', ranking, {title:['full_name'],meta:['bonus_points']}));
  }
  return { title:string(team.name), workspace, panels };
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
  const initial: Record<string,string> = {};
  const choices: Record<string,Array<{value:string;label:string}>> = {};
  const add = (title: string, value: unknown, fields: RecordFields = names) => panels.push(panel(title, value, fields));
  const teamArgs = { p_team_id: teamId };
  if (!section || section === 'dashboard') {
    if (kind === 'member') {
      const s = await snapshot();
      add('Recent assignments', await call('work_task_list', {p_workspace:'member',p_team:null}),
        {title:['title'],meta:['state'],date:'deadline',href:'assignmentId'});
      add('My teams', s.teams, { title: ['name'], meta: ['status'] });
      add('Recent evaluations', s.evaluations);
    } else if (kind === 'team') {
      add('Team', [{ name: workspace.label }]);
      if (workspace.permissions.includes('members')) add('Members', await call('team_list_roster', { ...teamArgs, p_feature: 'members' }));
      if (workspace.permissions.includes('tasks')) add('Recent assignments', await call('work_task_list', { p_workspace: 'team', p_team: teamId }),
        { title:['title'],meta:['state'],date:'deadline',href:'assignmentId' });
    } else {
      if (workspace.permissions.includes('tasks')) {
        const tasks = await call('work_task_list', { p_workspace: 'admin', p_team: null });
        add('Recent assignments', tasks, {title:['title'],meta:['state'],date:'deadline',href:'assignmentId'});
      }
    }
  } else if (kind === 'member' && ['performance','team','settings'].includes(section)) {
    const s = await snapshot();
    if (section === 'team') add('My teams', s.teams);
    if (section === 'settings') {
      const profile = object(s.profile);
      add('Profile', [profile], { title: ['full_name'], detail: ['bio'], meta: ['email'] });
      for (const [key,column] of Object.entries({ fullName:'full_name',phone:'phone',academicNumber:'academic_number',
        academicGroup:'academic_group',specialization:'specialization',residence:'residence',workConditions:'work_conditions',
        bio:'bio',device:'device',gender:'gender',linkedinUrl:'linkedin_url',portfolioUrl:'portfolio_url' })) initial[key] = string(profile[column]);
    }
    if (section === 'performance') {
      add('Leaderboard', s.ranking, { title: ['name'], meta: ['rank','bonus'] });
      add('Evaluations', s.evaluations, { title: ['title'], detail: ['feedback'], meta: ['grade'], date: 'created_at' });
      add('Related notes', s.notes, { title: ['text'], date: 'created_at' });
    }
  } else if (kind === 'admin' && section === 'teams') add('Internal teams', (await call('owner_list_teams') as Row[]).map(r => ({...r,id:r.team_id})),
    { title: ['name'], meta: ['member_count'], href:'id' });
  else if (kind === 'team' && section === 'members') add('Roster', await call('team_list_roster', { ...teamArgs, p_feature: 'members' }));
  else if (kind === 'team' && section === 'performance') {
    add('Ranking', await call('team_list_ranking', teamArgs), { title: ['full_name'], meta: ['bonus_points'] });
    add('Evaluations', await call('team_list_evaluations', teamArgs));
  } else if (kind === 'team' && section === 'notes') add('Notes', await call('team_list_notes', teamArgs), { title: ['text'], meta: ['target_name'], date: 'created_at' });
  else if (kind === 'team' && section === 'announcements') add('Announcements', await call('team_list_announcements', teamArgs));
  else if (section === 'ledger') {
    const s = object(await call(kind === 'member' ? 'member_ledger' : kind === 'team' ? 'admin_ledger_overview' : 'admin_ledger_overview',
      kind === 'admin' ? { p_unit: null } : kind === 'team' ? { p_team_id: teamId } : {}));
    const summary = object(s.summary);
    add('Balances', Object.entries(summary).map(([key,value]) => ({ title:key.replaceAll('_',' '), value })),
      { title:['title'], meta:['value'] });
    choices.receiver_user_id = rows(s.receivers).map(r => ({ value:string(r.user_id), label:string(r.name ?? r.full_name ?? r.email ?? r.user_id) }));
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
      calendar: ['icpc_calendar', { p_from: cairoDateInput(new Date().toISOString()),
        p_to: cairoDateInput(new Date(Date.now()+30*86400000).toISOString()) }],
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
  else if (kind === 'admin' && section === 'access') add('Accounts', await call('admin_list_accounts'), { title: ['email'], meta: ['role'], date:'created_at' });
  else if (kind === 'admin' && section === 'communications') {
    const state = object(await call('telegram_admin_state'));
    add('Telegram', [{ title:state.bot_username || 'Bot connection', status:state.enabled ? 'Enabled' : 'Disabled' }]);
    add('Delivery queue', Object.entries(object(state.outbox)).map(([key,value]) => ({ title:key, value })), { title:['title'],meta:['value'] });
  }
  else throw new GatewayError(404);
  return { workspace, panels, initial, choices };
}
