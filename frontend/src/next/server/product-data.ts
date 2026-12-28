import 'server-only';
import {
  cairoDateInput,
  formatCairoDateTime,
  PHANTOMS_TIME_ZONE,
} from '../../../../packages/domain/src/date-time.ts';
import { GatewayError, logServerLoaderError, restSelect, rpc, sessionToken, uuid } from './gateway';
import { memberAttendanceCard, type AttendanceMember } from './attendance';
import { navigationItems, workspaceBase, type ShellWorkspace } from './navigation';
import { shellData } from './shell';
import { loadCanonicalTasks } from './tasks';

type Row = Record<string, unknown>;
type RecordFields = {
  title: string[];
  detail?: string[];
  meta?: string[];
  date?: string;
  url?: string;
  href?: string;
  linkHref?: string;
};
export type ProductRecord = {
  title: string;
  detail?: string;
  meta?: string;
  date?: string;
  url?: string;
  href?: string;
  linkHref?: string;
};
export type ProductPanel = {
  id: string;
  title: string;
  titleAr?: string;
  records: ProductRecord[];
};

const rows = (value: unknown): Row[] =>
  Array.isArray(value)
    ? value.filter((r): r is Row => !!r && typeof r === 'object' && !Array.isArray(r))
    : [];
const obj = (value: unknown): Row =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Row) : {};
const str = (value: unknown) =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : '';

function cairoLocalInput(value: unknown) {
  const date = new Date(str(value));
  if (!Number.isFinite(date.getTime())) return '';
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: PHANTOMS_TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(date)
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

function panel(
  title: string,
  data: unknown,
  fields: RecordFields,
  titleAr?: string,
): ProductPanel {
  const pick = (row: Row, keys: string[] = []) =>
    keys.map((key) => str(row[key])).find(Boolean) ?? '';
  return {
    id: title.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    title,
    titleAr,
    records: rows(data).map((row) => {
      const url = fields.url ? str(row[fields.url]) : '';
      const href = fields.href ? str(row[fields.href]) : '';
      const linkHref = fields.linkHref ? str(row[fields.linkHref]) : '';
      return {
        title: pick(row, fields.title) || 'Record',
        detail: pick(row, fields.detail),
        meta: pick(row, fields.meta),
        date: fields.date ? str(row[fields.date]) : '',
        url: /^https?:\/\//i.test(url) ? url : undefined,
        href: uuid.test(href) ? href : undefined,
        linkHref: /^\/(admin|team|member)\//.test(linkHref) ? linkHref : undefined,
      };
    }),
  };
}

const defaultFields: RecordFields = {
  title: ['title', 'name', 'full_name', 'member_name', 'member'],
  detail: ['description', 'feedback', 'text'],
  meta: ['status', 'role', 'grade'],
  date: 'created_at',
};

async function table(
  name: string,
  columns: string,
  token: string,
  filter?: { column: string; value: string },
): Promise<Row[]> {
  return restSelect<Row>(
    name,
    columns,
    token,
    filter ? { [filter.column]: `eq.${filter.value}` } : undefined,
  );
}

export async function productProject(kind: string, id: string) {
  if (!['member', 'admin'].includes(kind) || !uuid.test(id)) throw new GatewayError(404);
  const access = await shellData();
  if (!access) throw new GatewayError(401);
  const workspace = access.workspaces.find((w) => w.kind === kind);
  const section = kind === 'member' ? 'projects' : 'web-projects';
  if (
    !workspace ||
    !navigationItems(workspace).some((item) => item.href === `/${kind}/${section}`)
  ) {
    throw new GatewayError(403);
  }
  const token = await sessionToken();
  const project = (
    await table(
      'web_projects',
      'id,name,description,short_description,status,priority,expected_delivery_date',
      token,
      { column: 'id', value: id },
    )
  )[0];
  if (!project) throw new GatewayError(404);
  const filter = { column: 'project_id', value: id };
  const [tasks, reports, milestones, dependencies, resources, integrations, deliverables, agreements, updates] =
    await Promise.all([
      table('web_project_tasks', 'id,title,description,status,priority,due_date', token, filter),
      table(
        'web_project_member_reports',
        'id,member_id,completed_this_week,working_on,next_week_plan,status,submitted_at',
        token,
        filter,
      ),
      table('web_project_milestones', 'id,title,description,phase,status,start_date,due_date', token, filter),
      table('web_project_milestone_dependencies', 'id,milestone_id,depends_on_milestone_id', token, filter),
      table('web_resources', 'id,title,description,category,external_url,access_status', token, filter),
      table('web_project_integrations', 'id,label,integration_type,link_url', token, filter),
      table(
        'web_project_deliverables',
        'id,title,description,evidence,due_date,status,submitted_by_member_id',
        token,
        filter,
      ),
      table(
        'web_project_agreements',
        'version,ownership_model,ownership_notes,license_name,attribution_notes,terms,created_at',
        token,
        filter,
      ),
      table('web_project_updates', 'title,body,update_type,created_at', token, filter),
    ]);

  const memberId = kind === 'member' ? await rpc('web_current_member_id', {}, token) : null;
  const canContribute =
    kind === 'member' &&
    (await rpc('web_is_project_contributor', { p_project_id: id }, token)) === true;

  const panels: ProductPanel[] = [
    panel('Project Overview', [project], { title: ['name'], detail: ['description', 'short_description'], meta: ['status'] }, 'نظرة عامة على المشروع'),
    panel('Tasks', tasks, { title: ['title'], detail: ['description'], meta: ['status'], date: 'due_date' }, 'المهام'),
    panel('Milestones', milestones, { title: ['title'], detail: ['description'], meta: ['status'], date: 'due_date' }, 'المعالم الزمنية'),
    panel(
      'Milestone Dependencies',
      dependencies.map((d) => ({
        title: str(milestones.find((m) => m.id === d.milestone_id)?.title),
        detail: `Depends on ${str(milestones.find((m) => m.id === d.depends_on_milestone_id)?.title)}`,
      })),
      { title: ['title'], detail: ['detail'] },
      'اعتماديات المعالم',
    ),
    panel('Deliverables', deliverables, { title: ['title'], detail: ['description'], meta: ['status'], date: 'due_date' }, 'المخرجات والتسليمات'),
    panel('Weekly Reports', reports, { title: ['completed_this_week', 'working_on'], detail: ['next_week_plan'], meta: ['status'], date: 'submitted_at' }, 'التقارير الأسبوعية'),
    panel('Updates', updates, { title: ['title'], detail: ['body'], meta: ['update_type'], date: 'created_at' }, 'التحديثات'),
    panel('Resources', resources, { title: ['title'], detail: ['description'], meta: ['access_status'], url: 'external_url' }, 'الموارد'),
    panel('Integrations', integrations, { title: ['label'], meta: ['integration_type'], url: 'link_url' }, 'الروابط والتكاملات'),
    panel(
      'Agreement History',
      agreements.map((a) => ({
        ...a,
        title: `Agreement v${str(a.version)}`,
        detail: [
          str(a.ownership_model),
          str(a.ownership_notes),
          str(a.license_name),
          str(a.attribution_notes),
        ]
          .filter(Boolean)
          .join(' · '),
      })),
      { title: ['title'], detail: ['detail'], date: 'created_at' },
      'سجل الاتفاقية',
    ),
  ];

  const roster = kind === 'admin' ? rows(await rpc('web_list_project_roster', { p_project_id: id }, token)) : [];
  if (kind === 'admin') {
    panels.push(
      panel('Project Roster', roster, { title: ['full_name'], meta: ['role', 'status'] }, 'فريق المشروع'),
    );
  }

  const choices = {
    task: tasks.map((t) => ({ value: str(t.id), label: str(t.title) })),
    milestoneId: milestones.map((m) => ({ value: str(m.id), label: str(m.title) })),
    dependsOn: milestones.map((m) => ({ value: str(m.id), label: str(m.title) })),
    resourceId: resources.map((r) => ({ value: str(r.id), label: str(r.title) })),
    integrationId: integrations.map((r) => ({ value: str(r.id), label: str(r.label) })),
    deliverable: deliverables
      .filter((d) => ['submitted', 'under_review'].includes(str(d.status)))
      .map((d) => ({ value: str(d.id), label: str(d.title) })),
    deliverableId: deliverables
      .filter(
        (d) =>
          d.submitted_by_member_id === memberId &&
          ['draft', 'revision_requested', 'rejected'].includes(str(d.status)),
      )
      .map((d) => ({ value: str(d.id), label: str(d.title) })),
    rosterMember: roster.map((m) => ({
      value: str(m.member_id),
      label: `${str(m.full_name)} · ${str(m.role)}`,
    })),
    reporter: roster
      .filter((m) => m.status === 'active' && ['lead', 'contributor'].includes(str(m.role)))
      .map((m) => ({ value: str(m.member_id), label: str(m.full_name) })),
    assignee: roster
      .filter((m) => m.status === 'active' && ['lead', 'contributor'].includes(str(m.role)))
      .map((m) => ({ value: str(m.member_id), label: str(m.full_name) })),
    report: reports.map((r) => ({
      value: str(r.id),
      label: `${str(r.completed_this_week).slice(0, 60)} · ${str(r.status)}`,
    })),
    member:
      kind === 'admin'
        ? rows(await rpc('web_list_member_candidates', { p_project_id: id }, token)).map((m) => ({
            value: str(m.member_id),
            label: str(m.full_name),
          }))
        : [],
  };

  const initialByChoice: Record<string, Record<string, string>> = {};
  for (const m of milestones) {
    initialByChoice[str(m.id)] = {
      milestoneId: str(m.id),
      title: str(m.title),
      description: str(m.description),
      phase: str(m.phase),
      status: str(m.status),
      start: str(m.start_date),
      due: str(m.due_date),
    };
  }
  for (const r of resources) {
    initialByChoice[str(r.id)] = {
      resourceId: str(r.id),
      title: str(r.title),
      description: str(r.description),
      url: str(r.external_url),
      category: str(r.category),
    };
  }
  for (const i of integrations) {
    initialByChoice[str(i.id)] = {
      integrationId: str(i.id),
      label: str(i.label),
      url: str(i.link_url),
      integrationType: str(i.integration_type),
    };
  }
  for (const d of deliverables) {
    initialByChoice[str(d.id)] = {
      deliverableId: str(d.id),
      title: str(d.title),
      description: str(d.description),
      due: str(d.due_date),
      evidence: str(obj(Array.isArray(d.evidence) ? d.evidence[0] : null).url),
    };
  }

  return {
    title: str(project.name),
    status: str(project.status),
    priority: str(project.priority),
    workspace,
    panels,
    choices,
    initialByChoice,
    canContribute,
  };
}

export async function productTeam(id: string) {
  if (!uuid.test(id)) throw new GatewayError(404);
  const access = await shellData();
  if (!access) throw new GatewayError(401);
  const workspace = access.workspaces.find(
    (w) => w.kind === 'admin' && w.permissions.includes('members'),
  );
  if (!workspace) throw new GatewayError(403);
  const token = await sessionToken();
  const owner = workspace.permissions.includes('owner');
  const teams = owner
    ? rows(await rpc('owner_list_teams', {}, token))
    : rows(obj(await rpc('get_admin_access', {}, token)).teams);
  const team = teams.find((t) => t.team_id === id);
  if (!team) throw new GatewayError(404);
  const panels: ProductPanel[] = [
    panel('Team', [team], { title: ['name'], meta: ['slug'] }, 'بيانات الفريق'),
  ];
  const profile = owner ? obj(await rpc('team_profile_get', { p_team_id: id }, token)) : {};
  if (owner) {
    panels.push(
      panel(
        'Team Profile',
        [
          {
            ...profile,
            focus: Array.isArray(profile.focus_areas) ? profile.focus_areas.join(', ') : '',
          },
        ],
        { title: ['tagline'], detail: ['focus'], meta: ['accent'] },
        'ملف الفريق',
      ),
    );
    panels.push(
      panel(
        'Leadership Seats',
        team.assignments,
        { title: ['email'], meta: ['role'], date: 'created_at' },
        'قيادة الفريق',
      ),
    );
  }
  if (team.is_active || !owner) {
    const roster = await rpc('owner_list_team_members', { p_team_id: id }, token);
    panels.push(
      panel('Roster', roster, { title: ['full_name'], meta: ['membership_status'] }, 'أعضاء الفريق'),
    );
    if (workspace.permissions.includes('ranking')) {
      const ranking = await rpc('team_list_ranking', { p_team_id: id }, token);
      panels.push(
        panel('Ranking', ranking, { title: ['full_name'], meta: ['bonus_points'] }, 'ترتيب الفريق'),
      );
    }
  }
  const candidates = owner ? rows(await rpc('owner_list_team_admin_candidates', {}, token)) : [];
  const members =
    owner && team.is_active
      ? rows(await rpc('owner_list_team_member_candidates', { p_team_id: id }, token))
      : [];

  return {
    title: str(team.name),
    slug: str(team.slug),
    workspace,
    panels,
    initial: {
      name: str(team.name),
      slug: str(team.slug),
      tagline: str(profile.tagline),
      accent: str(profile.accent) || 'primary',
      focus: Array.isArray(profile.focus_areas) ? profile.focus_areas.join(', ') : '',
    },
    editable: owner,
    choices: {
      user: candidates.map((c) => ({ value: str(c.user_id), label: str(c.email) })),
      member: members
        .filter((m) => m.work_status === 'active')
        .map((m) => ({ value: str(m.member_id), label: str(m.full_name) })),
    },
  };
}

export type ProductPageData = {
  workspace: ShellWorkspace;
  panels: ProductPanel[];
  initial: Record<string, string>;
  choices: Record<string, Array<{ value: string; label: string }>>;
  initialByChoice: Record<string, Record<string, string>>;
  icpcCanManage: boolean;
  /** Static academic-ID QR card for the signed-in member (member `meetings` only). */
  attendanceCard?: AttendanceMember;
  kpis?: Array<{ label: string; labelAr?: string; value: string; tone?: 'primary' | 'success' | 'warning' | 'danger' }>;
};

function addCanonicalTaskPerformanceKpis(
  canonical: Awaited<ReturnType<typeof loadCanonicalTasks>>,
  kpis: NonNullable<ProductPageData['kpis']>,
): void {
  const countGroups = (states: string[]) => canonical.groups.filter((task) => states.includes(task.state)).length;
  const scoreImpact = canonical.items.reduce((sum, item) => sum + item.scoreImpact, 0);
  const bonus = canonical.groups.reduce((sum, task) => sum + task.bonus, 0);
  const minus = canonical.groups.reduce((sum, task) => sum + task.minus, 0);
  const completed = countGroups(['approved']);
  const overdue = canonical.groups.filter((task) => task.overdue).length;
  const needsReview = countGroups(['submitted', 'under_review']);
  const outcomes = `${countGroups(['approved'])} / ${countGroups(['revision_requested', 'changes_requested'])} / ${countGroups(['rejected'])}`;
  kpis.push(
    { label: 'Completed Tasks', labelAr: 'المهام المكتملة', value: String(completed), tone: 'success' },
    { label: 'Overdue Tasks', labelAr: 'المهام المتأخرة', value: String(overdue), tone: overdue ? 'danger' : 'primary' },
    { label: 'Awaiting Review', labelAr: 'بانتظار المراجعة', value: String(needsReview), tone: 'warning' },
    { label: 'Review Outcomes (Approved / Changes / Rejected)', labelAr: 'نتائج المراجعة (معتمدة / تعديل / مرفوضة)', value: outcomes, tone: 'primary' },
    { label: 'Configured Bonus / Minus', labelAr: 'المكافآت / الخصومات المحددة', value: `+${bonus} / −${minus}`, tone: 'primary' },
    { label: 'Canonical Task Score Impact', labelAr: 'أثر نقاط المهام المعتمد', value: `${scoreImpact > 0 ? '+' : ''}${scoreImpact}`, tone: scoreImpact < 0 ? 'danger' : 'success' },
  );
}

function memberTasksLink(base: string, memberId: unknown): string {
  const id = str(memberId);
  return /^[1-9][0-9]*$/.test(id) ? `${base}/tasks?member=${id}` : '';
}

function canonicalPerformanceHistory(result: unknown, tasksBase?: string) {
  const data = obj(result);
  const ranking = rows(data.ranking).map((row) => {
    const numericScore = Number(row.score ?? 0) || 0;
    const sign = numericScore > 0 ? '+' : '';
    return {
      ...row,
      scoreSummary: `#${str(row.rank)} · ${sign}${numericScore} pts`,
      memberTasksHref: tasksBase ? memberTasksLink(tasksBase, row.memberId) : '',
    };
  });
  const scoreHistory = rows(data.scoreHistory).map((event) => ({
    ...event,
    historyTitle: str(event.taskTitle) || `${str(event.type).replaceAll('_', ' ')} score event`,
    historyDetail: [str(event.memberName), str(event.reason)].filter(Boolean).join(' · '),
    scoreLabel: `${Number(event.points) > 0 ? '+' : ''}${str(event.points)} pts · ${str(event.type).replaceAll('_', ' ')}`,
    memberTasksHref: tasksBase ? memberTasksLink(tasksBase, event.memberId) : '',
  }));
  const streaks = rows(data.streaks).map((streak) => ({
    ...streak,
    currentStreak: Number(streak.currentStreak ?? 0) || 0,
    bestStreak: Number(streak.bestStreak ?? 0) || 0,
    lastApprovalDate: str(streak.lastApprovalDate),
    streakSummary: `${str(streak.currentStreak)} current · ${str(streak.bestStreak)} best`,
    memberTasksHref: tasksBase ? memberTasksLink(tasksBase, streak.memberId) : '',
  }));
  return { ranking, scoreHistory, streaks };
}

export async function productPage(
  kind: string,
  section: string,
  teamId?: string,
  tab?: string,
): Promise<ProductPageData> {
  if (kind !== 'member' && kind !== 'admin' && kind !== 'team') throw new GatewayError(404);
  if (kind === 'team' && (!teamId || !uuid.test(teamId))) throw new GatewayError(404);
  const data = await shellData();
  if (!data) throw new GatewayError(401);
  const workspace = data.workspaces.find(
    (w) => w.kind === kind && (kind !== 'team' || w.teamId === teamId),
  );
  if (!workspace) throw new GatewayError(403);
  const href = section ? `${workspaceBase(workspace)}/${section}` : workspaceBase(workspace);
  if (!navigationItems(workspace).some((item) => item.href === href)) throw new GatewayError(403);

  const token = await sessionToken();
  const call = (name: string, args: object = {}) => rpc(name, args, token);
  const snapshot = async () => obj(await call('product_member_snapshot'));
  const panels: ProductPanel[] = [];
  const initial: Record<string, string> = {};
  let icpcCanManage = false;
  let attendanceCard: AttendanceMember | undefined;
  const choices: Record<string, Array<{ value: string; label: string }>> = {};
  const initialByChoice: Record<string, Record<string, string>> = {};
  const kpis: NonNullable<ProductPageData['kpis']> = [];
  const add = (
    title: string,
    value: unknown,
    fields: RecordFields = defaultFields,
    titleAr?: string,
  ) => panels.push(panel(title, value, fields, titleAr));
  const teamArgs = { p_team_id: teamId };

  if (!section || section === 'dashboard') {
    if (kind === 'member') {
      const [s, canonical] = await Promise.all([
        snapshot(),
        loadCanonicalTasks(workspace, { route: '/member' }),
      ]);
      const pending = canonical.counts.assigned + canonical.counts.inProgress + canonical.counts.revisionRequested;
      kpis.push(
        { label: 'Active Tasks', labelAr: 'المهام النشطة', value: String(pending), tone: 'warning' },
        { label: 'Approved Tasks', labelAr: 'المهام المعتمدة', value: String(canonical.counts.approved), tone: 'success' },
        { label: 'Overdue Tasks', labelAr: 'المهام المتأخرة', value: String(canonical.counts.overdue), tone: canonical.counts.overdue > 0 ? 'danger' : 'primary' },
        { label: 'My Teams', labelAr: 'فرقي', value: String(rows(s.teams).length), tone: 'primary' },
      );
      add(
        'Recent Assignments',
        canonical.items,
        { title: ['title'], meta: ['state'], date: 'deadline', href: 'assignmentId' },
        'أحدث التكليفات',
      );
      add('My Teams', s.teams, { title: ['name'], meta: ['status'] }, 'فرقي');
      add('Recent Evaluations', s.evaluations, defaultFields, 'أحدث التقييمات');
    } else if (kind === 'team') {
      const [roster, canonical] = await Promise.all([
        workspace.permissions.includes('members')
          ? call('team_list_roster', { ...teamArgs, p_feature: 'members' }).then(rows)
          : Promise.resolve([] as Row[]),
        workspace.permissions.includes('tasks')
          ? loadCanonicalTasks(workspace, { route: `/team/${teamId}` })
          : Promise.resolve(null),
      ]);
      const taskGroups = canonical?.groups ?? [];
      const tasks = taskGroups.map((task) => ({
        ...task,
        assignmentId: task.assignments.find((assignment) => assignment.actionable)?.assignmentId
          ?? task.assignments[0]?.assignmentId
          ?? '',
      }));
      kpis.push(
        { label: 'Team Members', labelAr: 'أعضاء الفريق', value: String(roster.length), tone: 'primary' },
      );
      if (canonical) {
        const needsReview = taskGroups.filter((task) => task.state === 'submitted' || task.state === 'under_review').length;
        const overdue = taskGroups.filter((task) => task.overdue).length;
        const approved = taskGroups.filter((task) => task.state === 'approved').length;
        kpis.push(
          { label: 'Total Tasks', labelAr: 'إجمالي المهام', value: String(taskGroups.length), tone: 'primary' },
          { label: 'Needs Review', labelAr: 'بانتظار المراجعة', value: String(needsReview), tone: 'warning' },
          { label: 'Overdue', labelAr: 'متأخرة', value: String(overdue), tone: overdue > 0 ? 'danger' : 'primary' },
          { label: 'Approved', labelAr: 'المعتمدة', value: String(approved), tone: 'success' },
        );
      }
      if (roster.length) {
        const canOpenMemberTasks = workspace.permissions.includes('tasks');
        add(
          'Team Roster',
          roster.map((member) => ({
            ...member,
            memberTasksHref: canOpenMemberTasks ? memberTasksLink(workspaceBase(workspace), member.member_id ?? member.id) : '',
          })),
          { ...defaultFields, linkHref: canOpenMemberTasks ? 'memberTasksHref' : undefined },
          'أعضاء الفريق',
        );
      }
      if (tasks.length) {
        add(
          'Recent Team Tasks',
          tasks,
          { title: ['title'], meta: ['state'], date: 'deadline', href: 'assignmentId' },
          'أحدث مهام الفريق',
        );
      }
    }
  } else if (kind === 'member' && ['performance', 'team', 'settings'].includes(section)) {
    const s = await snapshot();
    if (section === 'team') add('My Teams', s.teams, { title: ['name'], meta: ['status'] }, 'فرقي');
    if (section === 'settings') {
      const profile = obj(s.profile);
      add('Profile', [profile], { title: ['full_name'], detail: ['bio'], meta: ['email'] }, 'الملف الشخصي');
      for (const [key, column] of Object.entries({
        fullName: 'full_name',
        phone: 'phone',
        academicNumber: 'academic_number',
        academicGroup: 'academic_group',
        specialization: 'specialization',
        residence: 'residence',
        workConditions: 'work_conditions',
        bio: 'bio',
        device: 'device',
        gender: 'gender',
        linkedinUrl: 'linkedin_url',
        portfolioUrl: 'portfolio_url',
      })) {
        initial[key] = str(profile[column]);
      }
    }
    if (section === 'performance') {
      const [rankingResult, canonical] = await Promise.all([
        call('work_performance_ranking_v2', { p_workspace: 'member', p_team: null }),
        loadCanonicalTasks(workspace, { route: '/member/performance' }),
      ]);
      const { ranking: taskRanking, scoreHistory, streaks } = canonicalPerformanceHistory(rankingResult);
      addCanonicalTaskPerformanceKpis(canonical, kpis);
      const ownStreak = streaks[0];
      if (ownStreak) kpis.push({
        label: 'Task Approval Streak (current / best)',
        labelAr: 'سلسلة اعتماد المهام (الحالية / الأفضل)',
        value: `${str(ownStreak.currentStreak)} / ${str(ownStreak.bestStreak)}`,
        tone: Number(ownStreak.currentStreak) > 0 ? 'success' : 'primary',
      });
      add('Canonical Task Score Ranking', taskRanking, { title: ['name'], meta: ['scoreSummary'] }, 'ترتيب نقاط المهام الرسمي');
      add('Task Approval Streak', streaks, { title: ['name'], detail: ['streakSummary'], meta: ['lastApprovalDate'] }, 'سلسلة اعتماد المهام');
      if (scoreHistory.length) add('Recent Task Score History', scoreHistory, { title: ['historyTitle'], detail: ['historyDetail'], meta: ['scoreLabel'], date: 'occurredAt' }, 'سجل نقاط المهام الأخير');
      add(
        'Historical Evaluations (Separate Legacy Scale)',
        s.evaluations,
        { title: ['title'], detail: ['feedback'], meta: ['grade'], date: 'created_at' },
        'التقييمات التاريخية (مقياس منفصل)',
      );
      add('Related Notes', s.notes, { title: ['text'], date: 'created_at' }, 'الملاحظات المرتبطة');
    }
  } else if (kind === 'admin' && section === 'teams') {
    const teams = workspace.permissions.includes('owner')
      ? rows(await call('owner_list_teams'))
      : rows(obj(await call('get_admin_access')).teams);
    kpis.push({
      label: 'Internal Teams',
      labelAr: 'الفرق الداخلية',
      value: String(teams.length),
      tone: 'primary',
    });
    add(
      'Internal Teams',
      teams.map((r) => ({ ...r, id: r.team_id })),
      { title: ['name'], meta: ['slug'], href: 'id' },
      'الفرق الداخلية',
    );
  } else if (kind === 'team' && section === 'members') {
    const [roster, fields] = await Promise.all([
      call('owner_list_team_members', teamArgs).then(rows),
      call('team_list_custom_fields', teamArgs).then(rows),
    ]);
    const canOpenMemberTasks = workspace.permissions.includes('tasks');
    add(
      'Roster',
      roster.map((member) => ({
        ...member,
        memberTasksHref: canOpenMemberTasks ? memberTasksLink(workspaceBase(workspace), member.member_id ?? member.id) : '',
      })),
      { title: ['full_name'], meta: ['membership_status'], linkHref: canOpenMemberTasks ? 'memberTasksHref' : undefined },
      'قائمة الأعضاء',
    );
    add('Team Fields', fields, { title: ['label'], meta: ['field_type'] }, 'حقول الفريق المخصصة');
    choices.member = roster
      .filter((m) => m.membership_status === 'pending')
      .map((m) => ({ value: str(m.member_id), label: str(m.full_name) }));
    choices.customField = fields.map((f) => ({ value: str(f.id), label: str(f.label) }));
    choices.customMember = roster
      .filter((m) => m.membership_status === 'active')
      .map((m) => ({ value: str(m.member_id), label: str(m.full_name) }));
  } else if (kind === 'team' && section === 'performance') {
    const [ranking, evaluations, canonical] = await Promise.all([
      call('work_performance_ranking_v2', { p_workspace: 'team', p_team: teamId }),
      call('team_list_evaluations', teamArgs),
      workspace.permissions.includes('tasks')
        ? loadCanonicalTasks(workspace, { route: `/team/${teamId}/performance` })
        : Promise.resolve(null),
    ]);
    const canOpenTeamTasks = workspace.permissions.includes('tasks');
    const { ranking: teamRanking, scoreHistory, streaks } = canonicalPerformanceHistory(
      ranking,
      canOpenTeamTasks ? workspaceBase(workspace) : undefined,
    );
    if (canonical) addCanonicalTaskPerformanceKpis(canonical, kpis);
    add(
      'Canonical Team Task Score Ranking',
      teamRanking,
      { title: ['name'], meta: ['scoreSummary'], linkHref: canOpenTeamTasks ? 'memberTasksHref' : undefined },
      'ترتيب نقاط مهام الفريق الرسمي',
    );
    if (workspace.permissions.includes('tasks')) {
      kpis.push({
        label: 'Members on an active approval streak',
        labelAr: 'أعضاء لديهم سلسلة اعتماد نشطة',
        value: String(streaks.filter((streak) => Number(streak.currentStreak) > 0).length),
        tone: 'primary',
      });
      add('Task Approval Streaks', streaks, { title: ['name'], detail: ['streakSummary'], meta: ['lastApprovalDate'], linkHref: 'memberTasksHref' }, 'سلاسل اعتماد المهام');
      if (scoreHistory.length) add('Recent Task Score History', scoreHistory, { title: ['historyTitle'], detail: ['historyDetail'], meta: ['scoreLabel'], date: 'occurredAt', linkHref: 'memberTasksHref' }, 'سجل نقاط المهام الأخير');
    }
    add('Historical Evaluations (Separate Legacy Scale)', evaluations, defaultFields, 'التقييمات التاريخية (مقياس منفصل)');
  } else if (kind === 'team' && section === 'notes') {
    add(
      'Team Notes',
      await call('team_list_notes', teamArgs),
      { title: ['text'], meta: ['target_name'], date: 'created_at' },
      'ملاحظات الفريق',
    );
  } else if (kind === 'team' && section === 'plan') {
    const [plan, consoleData] = await Promise.all([
      call('team_plan_get', teamArgs).then(obj),
      call('owner_team_console', teamArgs).then(obj),
    ]);
    initial.plan = str(plan.plan);
    add(
      'Team Plan',
      [{ title: str(plan.plan) || 'No plan recorded yet', updated_at: plan.updated_at }],
      { title: ['title'], date: 'updated_at' },
      'خطة الفريق',
    );
    const goals = rows(consoleData.goals);
    add(
      'Performance Goals',
      goals.map((g) => ({
        ...g,
        progress: `${str(g.current_value)} / ${str(g.target_value)} ${str(g.metric)}`,
      })),
      { title: ['title'], detail: ['progress'], meta: ['status'], date: 'due_date' },
      'أهداف الأداء',
    );
    choices.goal = goals.map((g) => ({ value: str(g.id), label: str(g.title) }));
    for (const g of goals) {
      initialByChoice[str(g.id)] = {
        title: str(g.title),
        metric: str(g.metric),
        target: str(g.target_value),
        current: str(g.current_value),
        due: str(g.due_date),
        status: str(g.status),
      };
    }
  } else if (kind === 'team' && section === 'announcements') {
    const announcements = rows(await call('team_list_announcements', teamArgs));
    add(
      'Team Announcements',
      announcements,
      { title: ['title'], detail: ['content'], meta: ['priority'], date: 'created_at' },
      'إعلانات الفريق',
    );
    choices.announcementId = announcements.map((a) => ({ value: str(a.id), label: str(a.title) }));
  } else if (section === 'ledger') {
    const roster =
      kind === 'team'
        ? rows(await call('team_list_roster', { ...teamArgs, p_feature: 'members' }))
        : [];
    const s = obj(
      await call(
        kind === 'member' ? 'member_ledger' : 'admin_ledger_overview',
        kind === 'member' ? {} : { p_unit: null },
      ),
    );
    if (kind === 'team') {
      const members = new Set(roster.map((r) => str(r.member_id)));
      s.entries = rows(s.entries).filter((r) => members.has(str(r.member_id)));
      s.dues = rows(s.dues).filter((r) => members.has(str(r.member_id)));
      s.summary = { members: members.size };
    }
    const summary = obj(s.summary);
    for (const [key, value] of Object.entries(summary)) {
      kpis.push({ label: key.replaceAll('_', ' '), value: str(value), tone: 'primary' });
    }
    add(
      'Balances',
      Object.entries(summary).map(([key, value]) => ({ title: key.replaceAll('_', ' '), value })),
      { title: ['title'], meta: ['value'] },
      'الأرصدة والملخص',
    );
    choices.receiver_user_id = rows(s.receivers).map((r) => ({
      value: str(r.user_id),
      label: str(r.display_name ?? r.email ?? r.user_id),
    }));
    if (kind !== 'member') {
      choices.payment = rows(s.entries)
        .filter((r) => r.kind === 'payment' && r.status === 'pending')
        .map((r) => ({ value: str(r.id), label: `${str(r.member_name)} · ${str(r.amount)}` }));
    }
    if (kind === 'admin') {
      const expenses = rows(s.entries).filter((r) => r.kind === 'expense');
      choices.expenseId = expenses.map((r) => ({
        value: str(r.id),
        label: `${str(r.title)} · ${str(r.amount)}`,
      }));
      choices.dueId = rows(s.dues).map((r) => ({
        value: str(r.id),
        label: `${str(r.full_name)} · ${str(r.label)}`,
      }));
      for (const r of expenses) {
        initialByChoice[`expenseId:${str(r.id)}`] = {
          expenseId: str(r.id),
          title: str(r.title),
          amount: str(r.amount),
          occurred_on: str(r.occurred_on),
          note: str(r.note),
          category: str(r.category) || 'other',
        };
      }
      for (const r of rows(s.dues)) {
        initialByChoice[`dueId:${str(r.id)}`] = {
          dueId: str(r.id),
          member: str(r.member_id),
          label: str(r.label),
          amount: str(r.amount),
          due_on: str(r.due_on),
        };
      }
    }
    for (const key of ['entries', 'dues', 'payments', 'expenses']) {
      if (Array.isArray(s[key])) {
        add(key, s[key], {
          title: ['title', 'label', 'kind'],
          detail: ['note'],
          meta: ['status', 'amount'],
          date: 'occurred_on',
        });
      }
    }
  } else if (section === 'meetings') {
    const s = obj(
      await call(
        kind === 'member' ? 'member_meetings' : 'admin_list_meetings',
        kind === 'member' ? {} : { p_limit: 100, p_offset: 0 },
      ),
    );
    const groups = Array.isArray(s.meetings) ? ['meetings'] : ['upcoming', 'history'];
    for (const key of groups) {
      if (Array.isArray(s[key])) {
        add(
          key === 'meetings' ? 'Scheduled Meetings' : key === 'upcoming' ? 'Upcoming Meetings' : 'Past Meetings',
          s[key],
          { title: ['title'], detail: ['description'], meta: ['mode'], date: 'starts_at', url: 'online_url' },
          key === 'meetings' ? 'الاجتماعات المجدولة' : key === 'upcoming' ? 'الاجتماعات القادمة' : 'الاجتماعات السابقة',
        );
      }
    }
    if (kind === 'member') {
      try {
        attendanceCard = await memberAttendanceCard(token);
      } catch (error) {
        logServerLoaderError({
          route: '/member/meetings',
          loader: 'productPage:meetings',
          operation: 'rpc:member_attendance_card',
          error,
        });
      }
    }
    if (kind === 'admin') {
      choices.meeting = rows(s.meetings).map((m) => ({
        value: str(m.id),
        label: `${str(m.title)} · ${formatCairoDateTime(new Date(str(m.starts_at)).toISOString())}`,
      }));
      choices.meetingId = choices.meeting;
      Object.assign(initial, { audienceType: 'all', status: 'scheduled', mode: 'online' });
      for (const m of rows(s.meetings)) {
        const audience = obj(m.audience);
        initialByChoice[str(m.id)] = {
          meetingId: str(m.id),
          title: str(m.title),
          description: str(m.description),
          mode: str(m.mode),
          starts_at: cairoLocalInput(m.starts_at),
          duration_minutes: str(m.duration_minutes),
          online_url: str(m.online_url),
          location: str(m.location),
          audienceType: str(audience.type) || 'all',
          audienceTargets: (Array.isArray(audience.teams)
            ? audience.teams
            : Array.isArray(audience.member_ids)
              ? audience.member_ids
              : []
          ).join(','),
          status: str(m.status),
        };
      }
    }
  } else if (section === 'references') {
    const s = obj(await call(kind === 'member' ? 'member_references' : 'admin_list_references'));
    add(
      'Reference Library',
      s.links,
      { title: ['title'], detail: ['description'], meta: ['category'], url: 'url' },
      'مكتبة المراجع',
    );
    if (kind === 'admin') {
      choices.referenceId = rows(s.links).map((r) => ({ value: str(r.id), label: str(r.title) }));
      for (const r of rows(s.links)) {
        initialByChoice[`referenceId:${str(r.id)}`] = {
          referenceId: str(r.id),
          title: str(r.title),
          url: str(r.url),
          description: str(r.description),
          category: str(r.category),
          team_slug: str(r.team_slug),
        };
      }
    }
  } else if (section === 'icpc') {
    const allowed = ['overview', 'training', 'problems', 'contests', 'team', 'calendar', 'knowledge', 'analytics'];
    const chosen = allowed.includes(tab ?? '') ? tab! : 'overview';
    if (kind === 'admin') {
      icpcCanManage = obj(await call('icpc_context')).can_manage === true;
      if (icpcCanManage && (chosen === 'problems' || chosen === 'contests')) {
        choices.user = rows(await call('icpc_directory'))
          .filter((u) => uuid.test(str(u.user_id)))
          .map((u) => ({ value: str(u.user_id), label: str(u.full_name) }));
      }
    }
    const calls: Record<string, [string, object]> = {
      overview: ['icpc_overview', { p_days: 180, p_scope: null }],
      training: ['icpc_training', {}],
      problems: ['icpc_problems', { p_filters: {} }],
      contests: ['icpc_contests', {}],
      team: ['icpc_team', { p_days: 90 }],
      calendar: [
        'icpc_calendar',
        {
          p_from: cairoDateInput(new Date().toISOString()),
          p_to: cairoDateInput(new Date(Date.now() + 30 * 86_400_000).toISOString()),
        },
      ],
      knowledge: ['icpc_notes', { p_query: null }],
      analytics: ['icpc_analytics', { p_days: 90 }],
    };
    const [name, args] = calls[chosen];
    const s = obj(await call(name, args));
    const icpcKpis = obj(s.kpis);
    for (const [key, value] of Object.entries(icpcKpis)) {
      kpis.push({ label: key.replaceAll('_', ' '), value: str(value), tone: 'primary' });
    }
    for (const [key, value] of Object.entries(s)) {
      if (Array.isArray(value) && key !== 'directory') {
        if (key === 'stages') {
          const topics = rows(value).flatMap((stage) => rows(stage.topics));
          add(
            'Training Topics',
            topics,
            { title: ['title_en', 'title_ar'], detail: ['description'], meta: ['status'] },
            'موضوعات التدريب',
          );
          choices.id = topics.map((t) => ({
            value: str(t.id),
            label: str(t.title_en ?? t.title_ar),
          }));
        } else if (value.every((v) => typeof v === 'string')) {
          add(key, value.map((title) => ({ title })), { title: ['title'] });
        } else {
          add(key.replaceAll('_', ' '), value, {
            title: ['title', 'name', 'problem', 'topic', 'member', 'platform', 'difficulty', 'week', 'status', 'stage'],
            detail: ['description', 'content_md'],
            meta: ['status', 'solved', 'total'],
            date: 'starts_at',
            url: 'url',
          });
        }
      }
    }
    if (chosen === 'problems') {
      choices.id = rows(s.problems).flatMap((p) =>
        rows(p.assignments).map((a) => ({
          value: str(a.id),
          label: `${str(p.title)} · ${str(a.member)}`,
        })),
      );
      if (kind === 'admin') {
        choices.problem = rows(s.problems).map((p) => ({ value: str(p.id), label: str(p.title) }));
        choices.problemId = choices.problem;
        for (const p of rows(s.problems)) {
          initialByChoice[str(p.id)] = {
            problemId: str(p.id),
            title: str(p.title),
            url: str(p.url),
            platform: str(p.platform),
            difficulty: str(p.difficulty),
            description: str(p.description),
            externalId: str(p.external_id),
            editorialUrl: str(p.editorial_url),
            topics: Array.isArray(p.topics) ? p.topics.join(', ') : '',
          };
        }
      }
    }
    if (chosen === 'contests') {
      choices.id = rows(s.contests).map((c) => ({ value: str(c.id), label: str(c.name) }));
      choices.contest = choices.id;
      if (kind === 'admin') {
        choices.contestId = choices.id;
        for (const c of rows(s.contests)) {
          initialByChoice[str(c.id)] = {
            contestId: str(c.id),
            name: str(c.name),
            starts_at: cairoLocalInput(c.starts_at),
            duration_minutes: str(c.duration_minutes),
            description: str(c.description),
          };
        }
      }
    }
    if (chosen === 'calendar' && kind === 'admin') {
      choices.sessionId = rows(s.sessions).map((item) => ({
        value: str(item.id),
        label: str(item.title),
      }));
      for (const session of rows(s.sessions)) {
        initialByChoice[str(session.id)] = {
          sessionId: str(session.id),
          title: str(session.title),
          kind: str(session.kind),
          starts_at: cairoLocalInput(session.starts_at),
          duration_minutes: str(session.duration_minutes),
          url: str(session.url),
          location: str(session.location),
          topic: str(session.topic),
        };
      }
    }
    if (chosen === 'knowledge') {
      const context = obj(await call('icpc_context'));
      const editable = rows(s.notes).filter(
        (n) => context.can_manage === true || n.author_id === context.user_id,
      );
      choices.noteId = editable.map((n) => ({ value: str(n.id), label: str(n.title) }));
      for (const n of editable) {
        initialByChoice[str(n.id)] = {
          noteId: str(n.id),
          title: str(n.title),
          content_md: str(n.content_md),
        };
      }
    }
    if (chosen === 'overview' && Array.isArray(obj(s.workout).items)) {
      add('Today’s Workout', obj(s.workout).items, { title: ['title'], meta: ['status'], url: 'url' }, 'تدريب اليوم');
    }
  } else if (section === 'projects' || section === 'web-projects') {
    const [projects, ideas] = await Promise.all([
      table('web_projects', 'id,name,short_description,status,updated_at', token),
      table('web_ideas', 'id,title,short_description,review_status,submitted_at', token),
    ]);
    kpis.push(
      { label: 'Web Projects', labelAr: 'مشاريع الويب', value: String(projects.length), tone: 'primary' },
      { label: 'Submitted Ideas', labelAr: 'الأفكار المقترحة', value: String(ideas.length), tone: 'warning' },
    );
    add(
      'Projects',
      projects,
      { title: ['name'], detail: ['short_description'], meta: ['status'], date: 'updated_at', href: 'id' },
      'مشاريع الويب',
    );
    add(
      'Project Ideas',
      ideas,
      { title: ['title'], detail: ['short_description'], meta: ['review_status'], date: 'submitted_at' },
      'أفكار المشاريع',
    );
    if (kind === 'member') {
      const invitations = rows(await call('web_list_my_project_invitations'));
      add(
        'Project Agreements',
        invitations.map((i) => ({
          ...i,
          description: [str(i.ownership_model), str(i.ownership_notes), str(i.license_name)]
            .filter(Boolean)
            .join(' · '),
        })),
        { title: ['project_name'], detail: ['description'], meta: ['role'] },
        'اتفاقيات المشاريع',
      );
      choices.invitation = invitations.map((i) => ({
        value: str(i.project_id),
        label: str(i.project_name),
      }));
      for (const i of invitations) {
        initialByChoice[str(i.project_id)] = { version: str(i.current_agreement_version) };
      }
    } else {
      choices.idea = ideas
        .filter((i) => ['proposed', 'under_review'].includes(str(i.review_status)))
        .map((i) => ({ value: str(i.id), label: str(i.title) }));
      choices.owner = rows(await call('web_list_member_candidates', { p_project_id: null })).map(
        (m) => ({ value: str(m.member_id), label: str(m.full_name) }),
      );
      choices.lead = choices.owner;
    }
  } else if (kind === 'admin' && section === 'performance') {
    const [evaluations, rankingResult, notes, canonical] = await Promise.all([
      table('member_evaluations', 'id,title,feedback,grade,points,created_at', token),
      call('work_performance_ranking_v2', { p_workspace: 'admin', p_team: null }),
      workspace.permissions.includes('notes')
        ? table('notes', 'id,text,target_name,created_at', token)
        : Promise.resolve([]),
      workspace.permissions.includes('tasks')
        ? loadCanonicalTasks(workspace, { route: '/admin/performance' })
        : Promise.resolve(null),
    ]);
    const canOpenAdminTasks = workspace.permissions.includes('tasks');
    const { ranking: taskRanking, scoreHistory, streaks } = canonicalPerformanceHistory(
      rankingResult,
      canOpenAdminTasks ? '/admin' : undefined,
    );
    if (canonical) addCanonicalTaskPerformanceKpis(canonical, kpis);
    if (workspace.permissions.includes('tasks')) {
      kpis.push({
        label: 'Members on an active approval streak',
        labelAr: 'أعضاء لديهم سلسلة اعتماد نشطة',
        value: String(streaks.filter((streak) => Number(streak.currentStreak) > 0).length),
        tone: 'primary',
      });
    }
    kpis.push(
      { label: 'Ranked Members', labelAr: 'الأعضاء المصنفون', value: String(taskRanking.length), tone: 'primary' },
      { label: 'Evaluations', labelAr: 'التقييمات', value: String(evaluations.length), tone: 'success' },
      { label: 'Contextual Notes', labelAr: 'الملاحظات', value: String(notes.length), tone: 'warning' },
    );
    add(
      'Canonical Task Score Ranking',
      taskRanking,
      { title: ['name'], meta: ['scoreSummary'], linkHref: canOpenAdminTasks ? 'memberTasksHref' : undefined },
      'ترتيب نقاط المهام الرسمي',
    );
    if (workspace.permissions.includes('tasks')) {
      add('Task Approval Streaks', streaks, { title: ['name'], detail: ['streakSummary'], meta: ['lastApprovalDate'], linkHref: 'memberTasksHref' }, 'سلاسل اعتماد المهام');
      if (scoreHistory.length) add('Recent Task Score History', scoreHistory, { title: ['historyTitle'], detail: ['historyDetail'], meta: ['scoreLabel'], date: 'occurredAt', linkHref: 'memberTasksHref' }, 'سجل نقاط المهام الأخير');
    }
    add('Historical Evaluations (Separate Legacy Scale)', evaluations, defaultFields, 'التقييمات التاريخية (مقياس منفصل)');
    if (workspace.permissions.includes('notes')) {
      add('Notes', notes, { title: ['text'], meta: ['target_name'], date: 'created_at' }, 'الملاحظات');
    }
  } else if (kind === 'admin' && section === 'members') {
    const [members, delReqs] = await Promise.all([
      table('members', 'id,full_name,email,work_status,specialization', token),
      call('admin_list_member_deletion_requests').then((r) => rows(obj(r).requests)),
    ]);
    const active = members.filter((m) => str(m.work_status) === 'active').length;
    kpis.push(
      { label: 'Total Members', labelAr: 'إجمالي الأعضاء', value: String(members.length), tone: 'primary' },
      { label: 'Active Members', labelAr: 'الأعضاء النشطون', value: String(active), tone: 'success' },
      { label: 'Deletion Requests', labelAr: 'طلبات الحذف', value: String(delReqs.length), tone: 'warning' },
    );
    add(
      'Account Deletion Requests',
      delReqs,
      { title: ['member_name'], detail: ['member_reason'], meta: ['status'], date: 'requested_at' },
      'طلبات حذف الحسابات',
    );
    choices.request = delReqs
      .filter((r) => r.status === 'pending')
      .map((r) => ({ value: str(r.request_id), label: str(r.member_name) }));
  } else if (kind === 'admin' && section === 'announcements') {
    const announcements = await table(
      'announcements',
      'id,title,content,priority,is_active,created_at,team_id',
      token,
    );
    add(
      'Announcements',
      announcements,
      { title: ['title'], detail: ['content'], meta: ['priority'], date: 'created_at' },
      'الإعلانات',
    );
    const global = announcements.filter((a) => a.team_id == null);
    choices.announcementId = global.map((a) => ({ value: str(a.id), label: str(a.title) }));
    for (const a of global) {
      initialByChoice[str(a.id)] = {
        announcementId: str(a.id),
        title: str(a.title),
        content: str(a.content),
        priority: str(a.priority),
        active: a.is_active ? 'active' : 'inactive',
      };
    }
  } else if (kind === 'admin' && section === 'access') {
    const [accounts, matrix] = await Promise.all([
      call('admin_list_accounts').then(rows),
      call('admin_capability_matrix').then(rows),
    ]);
    add('Admin Accounts', accounts, { title: ['email'], meta: ['role'], date: 'created_at' }, 'حسابات الإدارة');
    choices.user = accounts
      .filter((a) => a.role === 'admin')
      .map((a) => ({ value: str(a.user_id), label: str(a.email) }));
    for (const account of accounts.filter((a) => a.role === 'admin')) {
      const permissions = obj(account.permissions);
      initialByChoice[str(account.user_id)] = {
        permissions: Object.keys(permissions)
          .filter((k) => permissions[k] === true)
          .join(','),
      };
    }
    add(
      'Capabilities Matrix',
      matrix.map((a) => ({
        title: a.email,
        detail:
          Object.entries(obj(a.capabilities))
            .filter(([, v]) => obj(v).allowed === true)
            .map(([key]) => key.replaceAll('_', ' '))
            .join(', ') || 'No additional capabilities',
      })),
      { title: ['title'], detail: ['detail'] },
      'مصفوفة الصلاحيات الدائمة',
    );
  } else if (kind === 'admin' && section === 'communications') {
    const state = obj(await call('telegram_admin_state'));
    const outbox = obj(state.outbox);
    kpis.push(
      {
        label: 'Telegram Bot',
        labelAr: 'بوت تيليجرام',
        value: state.enabled ? 'Connected' : 'Disabled',
        tone: state.enabled ? 'success' : 'warning',
      },
      ...Object.entries(outbox).map(([key, value]) => ({
        label: key.replaceAll('_', ' '),
        value: str(value),
        tone: 'primary' as const,
      })),
    );
    add(
      'Telegram Connection',
      [{ title: state.bot_username || 'PHANTOMS Bot', status: state.enabled ? 'Enabled' : 'Disabled' }],
      { title: ['title'], meta: ['status'] },
      'اتصال تيليجرام',
    );
    add(
      'Notification Outbox Queue',
      Object.entries(outbox).map(([key, value]) => ({ title: key.replaceAll('_', ' '), value })),
      { title: ['title'], meta: ['value'] },
      'طابور الإشعارات',
    );
  } else {
    throw new GatewayError(404);
  }

  if (kind === 'team' && (section === 'notes' || section === 'performance')) {
    const roster = await call('team_list_roster', {
      ...teamArgs,
      p_feature: section === 'notes' ? 'notes' : 'ranking',
    });
    choices.member = rows(roster).map((r) => ({
      value: str(r.member_id),
      label: str(r.full_name),
    }));
  }
  if (kind === 'admin' && (section === 'performance' || section === 'ledger' || section === 'members')) {
    choices.member = (await table('members', 'id,full_name', token)).map((r) => ({
      value: str(r.id),
      label: str(r.full_name),
    }));
  }

  return { workspace, panels, initial, choices, initialByChoice, icpcCanManage, attendanceCard, kpis };
}

export const productSection = productPage;
