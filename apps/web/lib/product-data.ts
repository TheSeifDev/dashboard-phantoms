import 'server-only';
import { GatewayError, rpc, sessionToken, uuid } from './task-gateway';
import { shellData } from './shell-data';
import { navigationItems, workspaceBase } from './workspace-navigation';
import { cairoDateInput, formatCairoDateTime, PHANTOMS_TIME_ZONE } from '../../../packages/domain/src/date-time';

type Row = Record<string, unknown>;
type RecordFields = { title: string[]; detail?: string[]; meta?: string[]; date?: string; url?: string; href?: string };
export type ProductRecord = { title: string; detail?: string; meta?: string; date?: string; url?: string; href?: string };
export type ProductPanel = { title: string; records: ProductRecord[] };
const rows = (value: unknown): Row[] => Array.isArray(value) ? value.filter((r): r is Row => !!r && typeof r === 'object' && !Array.isArray(r)) : [];
const object = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {};
const string = (value: unknown) => typeof value === 'string' || typeof value === 'number' ? String(value) : '';
function cairoLocalInput(value: unknown) {
  const date = new Date(string(value));
  if (!Number.isFinite(date.getTime())) return '';
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:PHANTOMS_TIME_ZONE,year:'numeric',
    month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(date).map(p => [p.type,p.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}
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
  const tasks = await table('web_project_tasks','id,title,description,status,priority,due_date',token,filter);
  const reports = await table('web_project_member_reports','id,member_id,completed_this_week,working_on,next_week_plan,status,submitted_at',token,filter);
  const milestones = await table('web_project_milestones','id,title,description,phase,status,start_date,due_date',token,filter);
  const dependencies = await table('web_project_milestone_dependencies','id,milestone_id,depends_on_milestone_id',token,filter);
  const resources = await table('web_resources','id,title,description,category,external_url,access_status',token,filter);
  const integrations = await table('web_project_integrations','id,label,integration_type,link_url',token,filter);
  const deliverables = await table('web_project_deliverables','id,title,description,evidence,due_date,status,submitted_by_member_id',token,filter);
  const memberId = kind === 'member' ? await rpc('web_current_member_id',{},token) : null;
  const canContribute = kind === 'member' && await rpc('web_is_project_contributor',{p_project_id:id},token) === true;
  const agreements = await table('web_project_agreements','version,ownership_model,ownership_notes,license_name,attribution_notes,terms,created_at',token,filter);
  const panels = [
    panel('Project', [project], {title:['name'],detail:['description','short_description'],meta:['status']}),
    panel('Agreement history', agreements.map(a => ({...a,title:`Agreement version ${string(a.version)}`,
      detail:[string(a.ownership_model),string(a.ownership_notes),string(a.license_name),string(a.attribution_notes),
        JSON.stringify(a.terms ?? {})].filter(Boolean).join('\n')})), {title:['title'],detail:['detail'],date:'created_at'}),
    panel('Tasks', tasks,
      {title:['title'],detail:['description'],meta:['status'],date:'due_date'}),
    panel('Milestones', milestones,
      {title:['title'],detail:['description'],meta:['status'],date:'due_date'}),
    panel('Milestone dependencies', dependencies.map(d => ({title:string(milestones.find(m => m.id === d.milestone_id)?.title),
      detail:`Depends on ${string(milestones.find(m => m.id === d.depends_on_milestone_id)?.title)}`})),
      {title:['title'],detail:['detail']}),
    panel('Updates', await table('web_project_updates','title,body,update_type,created_at',token,filter),
      {title:['title'],detail:['body'],meta:['update_type'],date:'created_at'}),
    panel('Reports', reports,
      {title:['completed_this_week','working_on'],detail:['next_week_plan'],meta:['status'],date:'submitted_at'}),
    panel('Resources', resources,
      {title:['title'],detail:['description'],meta:['access_status'],url:'external_url'}),
    panel('Integration links',integrations,{title:['label'],meta:['integration_type'],url:'link_url'}),
    panel('Deliverables',deliverables,{title:['title'],detail:['description'],meta:['status'],date:'due_date'}),
  ];
  const roster = kind === 'admin' ? rows(await rpc('web_list_project_roster',{p_project_id:id},token)) : [];
  const choices = {task:tasks.map(t => ({value:string(t.id),label:string(t.title)})),
    milestoneId:milestones.map(m => ({value:string(m.id),label:string(m.title)})),
    dependsOn:milestones.map(m => ({value:string(m.id),label:string(m.title)})),
    resourceId:resources.map(r => ({value:string(r.id),label:string(r.title)})),
    integrationId:integrations.map(r => ({value:string(r.id),label:string(r.label)})),
    deliverable:deliverables.filter(d => ['submitted','under_review'].includes(string(d.status)))
      .map(d => ({value:string(d.id),label:string(d.title)})),
    deliverableId:deliverables.filter(d => d.submitted_by_member_id === memberId && ['draft','revision_requested','rejected'].includes(string(d.status)))
      .map(d => ({value:string(d.id),label:string(d.title)})),
    rosterMember:roster.map(m => ({value:string(m.member_id),label:`${string(m.full_name)} · ${string(m.role)}`})),
    reporter:roster.filter(m => m.status === 'active' && ['lead','contributor'].includes(string(m.role)))
      .map(m => ({value:string(m.member_id),label:string(m.full_name)})),
    assignee:roster.filter(m => m.status === 'active' && ['lead','contributor'].includes(string(m.role)))
      .map(m => ({value:string(m.member_id),label:string(m.full_name)})),
    report:reports.map(r => ({value:string(r.id),label:`${string(r.completed_this_week)} · ${string(r.status)}`})),
    member:kind === 'admin' ? rows(await rpc('web_list_member_candidates',{p_project_id:id},token))
      .map(m => ({value:string(m.member_id),label:string(m.full_name)})) : []};
  const initialByChoice: Record<string,Record<string,string>> = {};
  for (const m of milestones) initialByChoice[string(m.id)] = {milestoneId:string(m.id),title:string(m.title),
    description:string(m.description),phase:string(m.phase),status:string(m.status),start:string(m.start_date),due:string(m.due_date)};
  for (const r of resources) initialByChoice[string(r.id)] = {resourceId:string(r.id),title:string(r.title),
    description:string(r.description),url:string(r.external_url),category:string(r.category)};
  for (const i of integrations) initialByChoice[string(i.id)] = {integrationId:string(i.id),label:string(i.label),
    url:string(i.link_url),integrationType:string(i.integration_type)};
  for (const d of deliverables) initialByChoice[string(d.id)] = {deliverableId:string(d.id),title:string(d.title),
    description:string(d.description),due:string(d.due_date),
    evidence:string(object(Array.isArray(d.evidence) ? d.evidence[0] : null).url)};
  return { title:string(project.name), workspace, panels, choices, initialByChoice, canContribute };
}
export async function productTeam(id: string) {
  if (!uuid.test(id)) throw new GatewayError(404);
  const access = await shellData();
  if (!access) throw new GatewayError(401);
  const workspace = access.workspaces.find(w => w.kind === 'admin' && w.permissions.includes('members'));
  if (!workspace) throw new GatewayError(403);
  const token = await sessionToken();
  const owner = workspace.permissions.includes('owner');
  const teams = owner ? rows(await rpc('owner_list_teams', {}, token))
    : rows(object(await rpc('get_admin_access', {}, token)).teams);
  const team = teams.find(t => t.team_id === id);
  if (!team) throw new GatewayError(404);
  const panels = [panel('Team', [team], {title:['name'],meta:['slug']})];
  const profile = owner ? object(await rpc('team_profile_get',{p_team_id:id},token)) : {};
  if (owner) panels.push(panel('Team profile',[{...profile,focus:Array.isArray(profile.focus_areas) ? profile.focus_areas.join(', ') : ''}],
    {title:['tagline'],meta:['accent']}));
  if (owner) panels.push(panel('Leadership', team.assignments, {title:['email'],meta:['role'],date:'created_at'}));
  if (team.is_active || !owner) {
    const roster = await rpc('owner_list_team_members', {p_team_id:id}, token);
    panels.push(panel('Roster', roster, {title:['full_name'],meta:['membership_status']}));
    if (workspace.permissions.includes('ranking')) {
      const ranking = await rpc('team_list_ranking', {p_team_id:id}, token);
      panels.push(panel('Ranking', ranking, {title:['full_name'],meta:['bonus_points']}));
    }
  }
  const candidates = owner ? rows(await rpc('owner_list_team_admin_candidates', {}, token)) : [];
  const members = owner && team.is_active ? rows(await rpc('owner_list_team_member_candidates',{p_team_id:id},token)) : [];
  return { title:string(team.name), workspace, panels, initial:{name:string(team.name),slug:string(team.slug),
    tagline:string(profile.tagline),accent:string(profile.accent) || 'primary',
    focus:Array.isArray(profile.focus_areas) ? profile.focus_areas.join(', ') : ''},
    editable:owner, choices:{user:candidates.map(c => ({value:string(c.user_id),label:string(c.email)})),
      member:members.filter(m => m.work_status === 'active').map(m => ({value:string(m.member_id),label:string(m.full_name)}))} };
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
  let icpcCanManage = false;
  const choices: Record<string,Array<{value:string;label:string}>> = {};
  const initialByChoice: Record<string,Record<string,string>> = {};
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
  } else if (kind === 'admin' && section === 'teams') {
    const teams = workspace.permissions.includes('owner') ? rows(await call('owner_list_teams')) : rows(object(await call('get_admin_access')).teams);
    add('Internal teams', teams.map(r => ({...r,id:r.team_id})), {title:['name'],meta:['slug'],href:'id'});
  }
  else if (kind === 'team' && section === 'members') {
    const roster = rows(await call('owner_list_team_members',teamArgs));
    add('Roster',roster,{title:['full_name'],meta:['membership_status']});
    choices.member = roster.filter(m => m.membership_status === 'pending')
      .map(m => ({value:string(m.member_id),label:string(m.full_name)}));
    const fields = rows(await call('team_list_custom_fields',teamArgs));
    add('Team fields',fields,{title:['label'],meta:['field_type']});
    choices.customField = fields.map(f => ({value:string(f.id),label:string(f.label)}));
    choices.customMember = roster.filter(m => m.membership_status === 'active')
      .map(m => ({value:string(m.member_id),label:string(m.full_name)}));
  }
  else if (kind === 'team' && section === 'performance') {
    add('Ranking', await call('team_list_ranking', teamArgs), { title: ['full_name'], meta: ['bonus_points'] });
    add('Evaluations', await call('team_list_evaluations', teamArgs));
  } else if (kind === 'team' && section === 'notes') add('Notes', await call('team_list_notes', teamArgs), { title: ['text'], meta: ['target_name'], date: 'created_at' });
  else if (kind === 'team' && section === 'plan') {
    const plan = object(await call('team_plan_get',teamArgs));
    const consoleData = object(await call('owner_team_console',teamArgs));
    initial.plan = string(plan.plan);
    add('Team plan',[{title: string(plan.plan) || 'No plan recorded', updated_at:plan.updated_at}],
      {title:['title'],date:'updated_at'});
    const goals = rows(consoleData.goals);
    add('Performance goals',goals.map(g => ({...g,progress:`${string(g.current_value)} / ${string(g.target_value)} ${string(g.metric)}`})),
      {title:['title'],detail:['progress'],meta:['status'],date:'due_date'});
    choices.goal = goals.map(g => ({value:string(g.id),label:string(g.title)}));
    for (const g of goals) initialByChoice[string(g.id)] = {title:string(g.title),metric:string(g.metric),target:string(g.target_value),
      current:string(g.current_value),due:string(g.due_date),status:string(g.status)};
  }
  else if (kind === 'team' && section === 'announcements') {
    const announcements = rows(await call('team_list_announcements', teamArgs));
    add('Announcements', announcements, {title:['title'],detail:['content'],meta:['priority'],date:'created_at'});
    choices.announcementId = announcements.map(a => ({value:string(a.id),label:string(a.title)}));
  }
  else if (section === 'ledger') {
    const roster = kind === 'team' ? rows(await call('team_list_roster', {...teamArgs,p_feature:'members'})) : [];
    const s = object(await call(kind === 'member' ? 'member_ledger' : 'admin_ledger_overview',
      kind === 'member' ? {} : {p_unit:null}));
    if (kind === 'team') {
      // The legacy ledger is global. Only return records for the independently
      // authorized team roster, and omit global expenses and aggregate totals.
      const members = new Set(roster.map(r => string(r.member_id)));
      s.entries = rows(s.entries).filter(r => members.has(string(r.member_id)));
      s.dues = rows(s.dues).filter(r => members.has(string(r.member_id)));
      s.summary = {members:members.size};
    }
    const summary = object(s.summary);
    add('Balances', Object.entries(summary).map(([key,value]) => ({ title:key.replaceAll('_',' '), value })),
      { title:['title'], meta:['value'] });
    choices.receiver_user_id = rows(s.receivers).map(r => ({ value:string(r.user_id), label:string(r.display_name ?? r.email ?? r.user_id) }));
    if (kind !== 'member') choices.payment = rows(s.entries).filter(r => r.kind === 'payment' && r.status === 'pending')
      .map(r => ({value:string(r.id),label:`${string(r.member_name)} · ${string(r.amount)}`}));
    if (kind === 'admin') {
      const expenses = rows(s.entries).filter(r => r.kind === 'expense');
      choices.expenseId = expenses.map(r => ({value:string(r.id),label:`${string(r.title)} · ${string(r.amount)}`}));
      choices.dueId = rows(s.dues).map(r => ({value:string(r.id),label:`${string(r.full_name)} · ${string(r.label)}`}));
      for (const r of expenses) initialByChoice[`expenseId:${string(r.id)}`] = {expenseId:string(r.id),
        title:string(r.title),amount:string(r.amount),occurred_on:string(r.occurred_on),note:string(r.note),category:string(r.category) || 'other'};
      for (const r of rows(s.dues)) initialByChoice[`dueId:${string(r.id)}`] = {dueId:string(r.id),member:string(r.member_id),
        label:string(r.label),amount:string(r.amount),due_on:string(r.due_on)};
    }
    for (const key of ['entries','dues','payments','expenses']) if (Array.isArray(s[key]))
      add(key, s[key], { title: ['title','label','kind'], detail: ['note'], meta: ['status','amount'], date: 'occurred_on' });
  } else if (section === 'meetings') {
    const s = object(await call(kind === 'member' ? 'member_meetings' : 'admin_list_meetings', kind === 'member' ? {} : { p_limit: 100, p_offset: 0 }));
    const meetingGroups = Array.isArray(s.meetings) ? ['meetings'] : ['upcoming','history'];
    for (const key of meetingGroups) if (Array.isArray(s[key]))
      add(key, s[key], { title: ['title'], detail: ['description'], meta: ['mode'], date: 'starts_at', url: 'online_url' });
    if (kind === 'admin') {
      choices.meeting = rows(s.meetings).map(m => ({value:string(m.id),label:`${string(m.title)} · ${formatCairoDateTime(new Date(string(m.starts_at)).toISOString())}`}));
      choices.meetingId = choices.meeting;
      Object.assign(initial, {audienceType:'all',status:'scheduled',mode:'online'});
      for (const m of rows(s.meetings)) {
        const audience = object(m.audience);
        const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {timeZone:PHANTOMS_TIME_ZONE,year:'numeric',
          month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
          .formatToParts(new Date(string(m.starts_at))).map(p => [p.type,p.value]));
        initialByChoice[string(m.id)] = {meetingId:string(m.id),title:string(m.title),description:string(m.description),
          mode:string(m.mode),starts_at:`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`,
          duration_minutes:string(m.duration_minutes),online_url:string(m.online_url),location:string(m.location),
          audienceType:string(audience.type) || 'all',audienceTargets:
            (Array.isArray(audience.teams) ? audience.teams : Array.isArray(audience.member_ids) ? audience.member_ids : []).join(','),
          status:string(m.status)};
      }
    }
  } else if (section === 'references') {
    const s = object(await call(kind === 'member' ? 'member_references' : 'admin_list_references'));
    add('Reference library', s.links, { title: ['title'], detail: ['description'], meta: ['category'], url: 'url' });
    if (kind === 'admin') {
      choices.referenceId = rows(s.links).map(r => ({value:string(r.id),label:string(r.title)}));
      for (const r of rows(s.links)) initialByChoice[`referenceId:${string(r.id)}`] = {referenceId:string(r.id),
        title:string(r.title),url:string(r.url),description:string(r.description),category:string(r.category),team_slug:string(r.team_slug)};
    }
  } else if (section === 'icpc') {
    const allowed = ['overview','training','problems','contests','team','calendar','knowledge','analytics'];
    const chosen = allowed.includes(tab ?? '') ? tab : 'overview';
    if (kind === 'admin') {
      icpcCanManage = object(await call('icpc_context')).can_manage === true;
      if (icpcCanManage && (chosen === 'problems' || chosen === 'contests')) {
        choices.user = rows(await call('icpc_directory')).filter(u => uuid.test(string(u.user_id)))
          .map(u => ({value:string(u.user_id),label:string(u.full_name)}));
      }
    }
    const calls: Record<string, [string, object]> = {
      overview: ['icpc_overview', { p_days: 180, p_scope: null }], training: ['icpc_training', {}],
      problems: ['icpc_problems', { p_filters: {} }], contests: ['icpc_contests', {}], team: ['icpc_team', { p_days: 90 }],
      calendar: ['icpc_calendar', { p_from: cairoDateInput(new Date().toISOString()),
        p_to: cairoDateInput(new Date(Date.now()+30*86400000).toISOString()) }],
      knowledge: ['icpc_notes', { p_query: null }], analytics: ['icpc_analytics', { p_days: 90 }],
    };
    const [name,args] = calls[chosen ?? 'overview'];
    const s = object(await call(name,args));
    const kpis = object(s.kpis);
    if (Object.keys(kpis).length) add('Activity summary', Object.entries(kpis).map(([key,value]) => ({title:key.replaceAll('_',' '),value})),
      {title:['title'],meta:['value']});
    for (const [key,value] of Object.entries(s)) if (Array.isArray(value) && key !== 'directory') {
      if (key === 'stages') {
        const topics = rows(value).flatMap(stage => rows(stage.topics));
        add('Training topics',topics,{title:['title_en','title_ar'],detail:['description'],meta:['status']});
        choices.id = topics.map(t => ({value:string(t.id),label:string(t.title_en ?? t.title_ar)}));
      } else if (value.every(v => typeof v === 'string')) {
        add(key,value.map(title => ({title})),{title:['title']});
      } else add(key.replaceAll('_',' '), value, {
        title: ['title','name','problem','topic','member','platform','difficulty','week','status','stage'], detail: ['description','content_md'],
        meta: ['status','solved','total'], date: 'starts_at', url: 'url',
      });
    }
    if (chosen === 'problems') {
      choices.id = rows(s.problems).flatMap(p => rows(p.assignments)
        .map(a => ({value:string(a.id),label:`${string(p.title)} · ${string(a.member)}`})));
      if (kind === 'admin') {
        choices.problem = rows(s.problems).map(p => ({value:string(p.id),label:string(p.title)}));
        choices.problemId = choices.problem;
        for (const p of rows(s.problems)) initialByChoice[string(p.id)] = {problemId:string(p.id),title:string(p.title),
          url:string(p.url),platform:string(p.platform),difficulty:string(p.difficulty),description:string(p.description),
          externalId:string(p.external_id),editorialUrl:string(p.editorial_url),topics:Array.isArray(p.topics) ? p.topics.join(', ') : ''};
      }
    }
    if (chosen === 'contests') {
      choices.id = rows(s.contests).map(c => ({value:string(c.id),label:string(c.name)}));
      choices.contest = choices.id;
      if (kind === 'admin') {
        choices.contestId = choices.id;
        for (const c of rows(s.contests)) initialByChoice[string(c.id)] = {contestId:string(c.id),name:string(c.name),
          starts_at:cairoLocalInput(c.starts_at),duration_minutes:string(c.duration_minutes),description:string(c.description)};
      }
    }
    if (chosen === 'calendar' && kind === 'admin') {
      choices.sessionId = rows(s.sessions).map(s => ({value:string(s.id),label:string(s.title)}));
      for (const session of rows(s.sessions)) initialByChoice[string(session.id)] = {sessionId:string(session.id),
        title:string(session.title),kind:string(session.kind),starts_at:cairoLocalInput(session.starts_at),
        duration_minutes:string(session.duration_minutes),url:string(session.url),location:string(session.location),topic:string(session.topic)};
    }
    if (chosen === 'knowledge') {
      const context = object(await call('icpc_context'));
      const editable = rows(s.notes).filter(n => context.can_manage === true || n.author_id === context.user_id);
      choices.noteId = editable.map(n => ({value:string(n.id),label:string(n.title)}));
      for (const n of editable) initialByChoice[string(n.id)] = {noteId:string(n.id),title:string(n.title),content_md:string(n.content_md)};
    }
    if (chosen === 'overview' && Array.isArray(object(s.workout).items)) add('Today’s workout', object(s.workout).items,
      {title:['title'],meta:['status'],url:'url'});
    if (!panels.length) add('Overview', [s], { title: ['title','name'], meta: ['streak','weekly'] });
  } else if (section === 'projects' || section === 'web-projects') {
    const projects = await table('web_projects', 'id,name,short_description,status,updated_at', token);
    add('Projects', projects, { title: ['name'], detail: ['short_description'], meta: ['status'], date: 'updated_at', href: 'id' });
    add('Ideas', await table('web_ideas', 'id,title,short_description,review_status,submitted_at', token),
      { title: ['title'], detail: ['short_description'], meta: ['review_status'], date: 'submitted_at' });
    if (kind === 'member') {
      const invitations = rows(await call('web_list_my_project_invitations'));
      add('Project agreements',invitations.map(i => ({...i,description:[string(i.ownership_model),string(i.ownership_notes),
        string(i.license_name),string(i.attribution_notes),JSON.stringify(i.terms)].filter(Boolean).join(' · ')})),
        {title:['project_name'],detail:['description'],meta:['role']});
      choices.invitation = invitations.map(i => ({value:string(i.project_id),label:string(i.project_name)}));
      for (const i of invitations) initialByChoice[string(i.project_id)] = {version:string(i.current_agreement_version)};
    } else {
      const ideas = await table('web_ideas','id,title,review_status',token);
      choices.idea = ideas.filter(i => ['proposed','under_review'].includes(string(i.review_status)))
        .map(i => ({value:string(i.id),label:string(i.title)}));
      choices.owner = rows(await call('web_list_member_candidates',{p_project_id:null}))
        .map(m => ({value:string(m.member_id),label:string(m.full_name)}));
      choices.lead = choices.owner;
    }
  } else if (kind === 'admin' && section === 'performance') {
    add('Evaluations', await table('member_evaluations','id,title,feedback,grade,points,created_at',token));
    if (workspace.permissions.includes('notes')) add('Notes', await table('notes','id,text,target_name,created_at',token), { title: ['text'], meta: ['target_name'], date: 'created_at' });
    add('Member ranking', await table('members','id,full_name,completion_rank,bonus_infinite',token),
      { title: ['full_name'], meta: ['completion_rank','bonus_infinite'] });
  } else if (kind === 'admin' && section === 'members') {
    add('Members', await table('members','id,full_name,email,work_status',token));
    const requests = rows(object(await call('admin_list_member_deletion_requests')).requests);
    add('Account deletion requests',requests,{title:['member_name'],detail:['member_reason'],meta:['status'],date:'requested_at'});
    choices.request = requests.filter(r => r.status === 'pending')
      .map(r => ({value:string(r.request_id),label:string(r.member_name)}));
  }
  else if (kind === 'admin' && section === 'announcements') {
    const announcements = await table('announcements','id,title,content,priority,is_active,created_at,team_id',token);
    add('Announcements', announcements, {title:['title'],detail:['content'],meta:['priority'],date:'created_at'});
    const global = announcements.filter(a => a.team_id == null);
    choices.announcementId = global.map(a => ({value:string(a.id),label:string(a.title)}));
    for (const a of global) initialByChoice[string(a.id)] = {announcementId:string(a.id),title:string(a.title),
      content:string(a.content),priority:string(a.priority),active:a.is_active ? 'active' : 'inactive'};
  }
  else if (kind === 'admin' && section === 'access') {
    const accounts = rows(await call('admin_list_accounts'));
    add('Accounts', accounts, { title: ['email'], meta: ['role'], date:'created_at' });
    choices.user = accounts.filter(a => a.role === 'admin').map(a => ({value:string(a.user_id),label:string(a.email)}));
    for (const account of accounts.filter(a => a.role === 'admin')) {
      const permissions = object(account.permissions);
      initialByChoice[string(account.user_id)] = {permissions:Object.keys(permissions).filter(k => permissions[k] === true).join(',')};
    }
    const matrix = rows(await call('admin_capability_matrix'));
    add('Capabilities', matrix.map(a => ({title:a.email,detail:Object.entries(object(a.capabilities))
      .filter(([,v]) => object(v).allowed === true).map(([key]) => key.replaceAll('_',' ')).join(', ') || 'No additional capabilities'})),
      {title:['title'],detail:['detail']});
  }
  else if (kind === 'admin' && section === 'communications') {
    const state = object(await call('telegram_admin_state'));
    add('Telegram', [{ title:state.bot_username || 'Bot connection', status:state.enabled ? 'Enabled' : 'Disabled' }]);
    add('Delivery queue', Object.entries(object(state.outbox)).map(([key,value]) => ({ title:key, value })), { title:['title'],meta:['value'] });
  }
  else throw new GatewayError(404);
  if (kind === 'team' && (section === 'notes' || section === 'performance')) {
    const roster = await call('team_list_roster', {...teamArgs,p_feature:section === 'notes' ? 'notes' : 'ranking'});
    choices.member = rows(roster).map(r => ({value:string(r.member_id),label:string(r.full_name)}));
  }
  if (kind === 'admin' && (section === 'performance' || section === 'ledger' || section === 'members')) {
    choices.member = (await table('members','id,full_name',token)).map(r => ({value:string(r.id),label:string(r.full_name)}));
  }
  return { workspace, panels, initial, choices, initialByChoice, icpcCanManage };
}
