import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';

type Role = 'owner' | 'admin' | 'head' | 'monitor' | 'member' | 'other' | 'temporary';
interface Fixtures {
  users: Record<Role, { email: string; password: string; memberId: number }>;
  teams: { software: string; hardware: string };
  assignments: { direct: string; revision: string };
}
const fixtures = JSON.parse(process.env.PHANTOMS_E2E_FIXTURES ?? 'null') as Fixtures | null;
if (!fixtures) throw new Error('Run through the disposable CI fixture runner');
const data = fixtures;
const origin = 'http://127.0.0.1:4317';
async function signIn(page: Page, role: Role) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(data.users[role].email);
  await page.getByLabel('Password').fill(data.users[role].password);
  const responsePromise = page.waitForResponse(response => response.url().endsWith('/api/work/session') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Sign in' }).click();
  expect((await responsePromise).status(), `Sign in for ${role}`).toBe(200);
  await expect(page.getByRole('heading', { name: 'PHANTOMS Tasks' })).toBeVisible();
}
const teamPath = (id = data.teams.software) => `/team/${id}/tasks`;
const memberTask = (name: 'direct' | 'revision') => `/member/tasks/${data.assignments[name]}`;

test('reference editing preserves its team scope', async ({ page }) => {
  await signIn(page,'owner');
  await page.goto('/admin/references');
  const editor = page.locator('details.product-editor');
  await page.locator('details.product-editor > summary').filter({hasText:/^Add reference$/}).click();
  await page.getByLabel('Title', {exact:true}).fill('Disposable reference');
  await page.getByLabel('URL', {exact:true}).fill('https://example.invalid/reference');
  await page.getByLabel('Category').selectOption('docs');
  await page.getByLabel('Team slug (empty for all)').fill('software');
  await page.getByRole('button',{name:'Add reference'}).click();
  await expect(editor.getByRole('status')).toHaveText('Saved successfully.');
  await page.getByLabel('Action').selectOption('reference-edit');
  const reference = page.getByLabel('Reference', {exact:true});
  const id = await reference.locator('option').filter({hasText:'Disposable reference'}).getAttribute('value');
  expect(id).toBeTruthy();
  await reference.selectOption(id!);
  await expect(page.getByLabel('URL', {exact:true})).toHaveValue('https://example.invalid/reference');
  await expect(page.getByLabel('Team slug (empty for all)')).toHaveValue('software');
  await page.getByLabel('Title', {exact:true}).fill('Updated disposable reference');
  await page.getByRole('button',{name:'Edit reference'}).click();
  await expect(editor.getByRole('status')).toHaveText('Saved successfully.');
});

test('owner team profile and ledger edits retain authorization boundaries', async ({ page }) => {
  await signIn(page, 'owner');
  await page.goto(`/admin/teams/${data.teams.software}`);
  await page.locator('details.product-editor > summary').filter({hasText:/^Update team details$/}).click();
  await page.getByLabel('Action').selectOption('team-profile');
  const profile = page.locator('form').filter({has:page.getByRole('button',{name:'Update team profile'})});
  await profile.getByLabel('Tagline').fill('Disposable team profile');
  await profile.getByRole('button',{name:'Update team profile'}).click();
  await expect(profile.getByRole('status')).toHaveText('Saved successfully.');
  const post = (section:string, command:string, values:object, teamId?:string) => page.request.post('/api/product/commands',{
    headers:{Origin:origin},data:{kind:'admin',section,command,values,teamId}});
  expect((await post('ledger','expense',{title:'Fixture expense',amount:'12.50',occurred_on:'2026-12-25',note:''})).status()).toBe(200);
  await page.goto('/admin/ledger');
  await page.locator('details.product-editor > summary').filter({hasText:/^Record expense$/}).click();
  await page.getByLabel('Action').selectOption('expense-edit');
  const expense = page.getByLabel('Expense', { exact:true });
  const expenseId = await expense.locator('option').filter({hasText:'Fixture expense'}).getAttribute('value');
  expect(expenseId).toBeTruthy();
  await expense.selectOption(expenseId!);
  await page.getByLabel('Amount').fill('13.50');
  await page.getByRole('button',{name:'Edit expense'}).click();
  await expect(page.getByRole('status')).toHaveText('Saved successfully.');
  await signIn(page, 'head');
  const denied = await page.request.post('/api/product/commands',{headers:{Origin:origin},data:{
    kind:'admin',teamId:data.teams.software,section:'team-detail',command:'team-profile',
    values:{tagline:'Unauthorized',accent:'primary',focus:''}}});
  expect(denied.status()).toBe(403);
});

test('task editing is scoped, versioned and replay safe', async ({ page }) => {
  await signIn(page, 'head');
  await page.goto(`/team/${data.teams.software}/tasks/${data.assignments.direct}`);
  await page.getByText('Edit task', { exact:true }).click();
  const form = page.locator('form').filter({ has:page.getByRole('button', { name:'Save task' }) });
  await form.getByLabel('Description').fill('Updated in disposable browser test');
  const responsePromise = page.waitForResponse(response => response.url().endsWith('/api/work/task-edit'));
  await form.getByRole('button', { name:'Save task' }).click();
  const response = await responsePromise;
  expect(response.status()).toBe(200);
  const payload = response.request().postDataJSON();
  const key = response.request().headers()['idempotency-key'];
  const replay = await page.request.post('/api/work/task-edit', { headers:{ Origin:origin, 'Idempotency-Key':key }, data:payload });
  expect(await replay.json()).toEqual(await response.json());
  const stale = await page.request.post('/api/work/task-edit', { headers:{ Origin:origin, 'Idempotency-Key':randomUUID() }, data:payload });
  expect(stale.status()).toBe(409);
  await signIn(page, 'member');
  const denied = await page.request.post('/api/work/task-edit', { headers:{ Origin:origin, 'Idempotency-Key':randomUUID() }, data:payload });
  expect(denied.status()).toBe(403);
});

test('account settings and installation information', async ({page}) => {
  await page.goto('/download');
  await expect(page.getByRole('heading',{name:'Install PHANTOMS'})).toBeVisible();
  await expect(page.getByRole('link',{name:'Download APK'})).toHaveAttribute('href',
    'https://github.com/TheSeifDev/dashboard-phantoms/releases/download/latest-apk/phantoms-app.apk');
  await signIn(page,'member');
  await page.goto('/account/settings');
  await expect(page.getByRole('heading',{name:'Account settings'})).toBeVisible();
  await page.getByRole('link',{name:'Open member settings'}).click();
  await expect(page.getByRole('heading',{name:'Settings'})).toBeVisible();
});

test('member experience preview validates locally and requires member administration', async ({page}) => {
  await signIn(page,'admin');
  await page.goto('/admin/members/experience');
  await expect(page.getByRole('heading',{name:'Member experience preview'})).toBeVisible();
  await page.getByRole('button',{name:'Validate preview'}).click();
  await expect(page.getByRole('status')).toBeVisible();
  await signIn(page,'member');
  await page.goto('/admin/members/experience');
  await expect(page.getByRole('heading',{name:'Access denied'})).toBeVisible();
});

test('temporary passwords cannot open the workspace session', async ({page}) => {
  await page.goto('/login');
  await page.getByLabel('Email').fill(data.users.temporary.email);
  await page.getByLabel('Password').fill(data.users.temporary.password);
  await page.getByRole('button',{name:'Sign in'}).click();
  await expect(page.getByText(/Your temporary password must be changed/)).toBeVisible();
  expect((await page.context().cookies()).some(c => c.name === 'phantoms_access')).toBe(false);
});

test('password change rejects invalid input and foreign origins before invoking the provider', async ({page}) => {
  await signIn(page,'member');
  const invalid = await page.request.post('/api/account/password',{headers:{Origin:origin},data:{
    currentPassword:'old',newPassword:'short',confirmPassword:'short',
  }});
  expect(invalid.status()).toBe(400);
  const crossOrigin = await page.request.post('/api/account/password',{headers:{Origin:'https://untrusted.example'},data:{}});
  expect(crossOrigin.status()).toBe(403);
});

test('recovery rejects malformed links and foreign origins without sending email', async ({page}) => {
  await page.goto('/forgot-password');
  await expect(page.getByRole('heading',{name:'Account recovery'})).toBeVisible();
  const invalid = await page.request.post('/api/account/recovery',{headers:{Origin:origin},data:{action:'verify',code:'invalid'}});
  expect(invalid.status()).toBe(400);
  const foreign = await page.request.post('/api/account/recovery',{headers:{Origin:'https://untrusted.example'},
    data:{action:'request',email:'fixture@example.test'}});
  expect(foreign.status()).toBe(403);
});
const teamTask = (name: 'direct' | 'revision') => `${teamPath()}/${data.assignments[name]}`;
async function command(page: Page, payload: object, key = randomUUID()) {
  return page.request.post('/api/work/tasks', {
    headers: { Origin: origin, 'Idempotency-Key': key },
    data: { workspace: { kind: 'member' }, payload },
  });
}

test('workspace access and scope for all roles', async ({ page }) => {
  for (const role of ['owner', 'admin', 'head', 'monitor', 'member', 'other'] as const) {
    await signIn(page, role);
    await expect(page.getByRole('link', { name: 'Member Portal' })).toBeVisible();
    if (role === 'owner' || role === 'admin') {
      await expect(page.getByRole('link', { name: 'Admin Workspace' })).toBeVisible();
      await page.goto('/admin/tasks');
      await expect(page.getByRole('heading', { name: 'Tasks' })).toBeVisible();
    } else {
      await page.goto('/admin/tasks');
      await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible();
    }
    if (role === 'head' || role === 'monitor') {
      await page.goto('/');
      await expect(page.getByRole('link', { name: 'Software Team Console' })).toBeVisible();
      await page.goto(teamPath());
      await expect(page.getByRole('heading', { name: 'Tasks' })).toBeVisible();
      await page.goto(teamPath(data.teams.hardware));
      await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible();
    }
    await page.goto('/');
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  }
});

test('cross-member, forged projection, invalid UUID, origin and revoked session denied', async ({ page, browser }) => {
  await signIn(page, 'other');
  await page.evaluate(() => localStorage.setItem('access', JSON.stringify({ role: 'owner', canReview: true })));
  await page.goto(memberTask('direct'));
  await expect(page.getByRole('heading', { name: 'Access denied' })).toBeVisible();
  const forged = await command(page, { action: 'start', assignmentId: data.assignments.direct, expectedVersion: 0 });
  expect(forged.status()).toBe(403);
  await page.goto('/member/tasks/not-a-uuid');
  await expect(page.getByRole('heading', { name: /not found/i })).toBeVisible();
  const crossOrigin = await page.request.post('/api/work/tasks', {
    headers: { Origin: 'https://untrusted.example', 'Idempotency-Key': randomUUID() }, data: {},
  });
  expect(crossOrigin.status()).toBe(403);
  const cookie = (await page.context().cookies()).find(c => c.name === 'phantoms_access');
  expect(cookie?.httpOnly).toBe(true);
  expect(cookie?.sameSite).toBe('Strict');
  await page.goto('/');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  const replay = await browser.newContext({ baseURL: origin });
  await replay.addCookies([cookie!]);
  const revoked = await replay.request.post('/api/work/tasks', {
    headers: { Origin: origin, 'Idempotency-Key': randomUUID() },
    data: { workspace: { kind: 'member' }, payload: { action: 'start', assignmentId: data.assignments.direct, expectedVersion: 0 } },
  });
  expect([401, 403]).toContain(revoked.status());
  await replay.close();
});

test('assigned to approved with duplicate and stale command protection', async ({ page }) => {
  await signIn(page, 'member');
  await page.goto(memberTask('direct'));
  await page.getByRole('button', { name: 'Start task' }).click();
  await expect(page.getByText('in progress', { exact: true })).toBeVisible();
  const payload = { action: 'submit', assignmentId: data.assignments.direct, expectedVersion: 1, note: 'Ready' };
  const key = randomUUID();
  const first = await command(page, payload, key);
  expect(first.ok()).toBe(true);
  const replay = await command(page, payload, key);
  expect(await replay.json()).toEqual(await first.json());
  expect((await command(page, payload)).status()).toBe(409);
  await page.getByRole('button', { name: 'Sign out' }).count();
  await signIn(page, 'head');
  await page.goto(teamTask('direct'));
  await page.getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByText('approved', { exact: true }).first()).toBeVisible();
});

test('revision, resubmission and approval across Monitor and Admin', async ({ page }) => {
  await signIn(page, 'member');
  await page.goto(memberTask('revision'));
  await page.getByRole('button', { name: 'Start task' }).click();
  await expect(page.getByText('in progress', { exact: true })).toBeVisible();
  await page.getByLabel('Note').fill('First draft');
  await page.getByRole('button', { name: 'Submit', exact: true }).click();
  await expect(page.getByText('submitted', { exact: true })).toBeVisible();
  await signIn(page, 'monitor');
  await page.goto(teamTask('revision'));
  await page.getByLabel('Feedback').fill('Please revise');
  await page.getByRole('button', { name: 'Request revision' }).click();
  await expect(page.getByText('revision requested', { exact: true }).first()).toBeVisible();
  await signIn(page, 'member');
  await page.goto(memberTask('revision'));
  await page.getByLabel('Note').fill('Updated draft');
  await page.getByRole('button', { name: 'Submit', exact: true }).click();
  await expect(page.getByText('submitted', { exact: true })).toBeVisible();
  await signIn(page, 'admin');
  await page.goto(`/admin/tasks/${data.assignments.revision}`);
  await page.getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByText('approved', { exact: true }).first()).toBeVisible();
});

for (const [name, width, height] of [['mobile', 390, 844], ['tablet', 768, 1024], ['desktop', 1280, 800]] as const) {
  test(`responsive task and notifications on ${name}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await signIn(page, 'member');
    await page.goto(memberTask('revision'));
    await expect(page.getByRole('heading', { name: 'E2E revision' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.goto('/member/notifications');
    await expect(page.getByRole('heading', { name: 'My notifications' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}

test('product navigation and scoped feature reads', async ({ page }) => {
  await signIn(page, 'member');
  for (const [path, heading] of [
    ['/member','Member dashboard'], ['/member/performance','Performance'], ['/member/team','Team'],
    ['/member/projects','Projects'], ['/member/ledger','Ledger'], ['/member/meetings','Meetings'],
    ['/member/references','References'], ['/member/settings','Settings'], ['/member/icpc','Icpc'],
  ]) {
    const response = await page.goto(path);
    expect(response?.status(), path).toBe(200);
    await expect(page.getByRole('heading', {name:heading,exact:true,level:1})).toBeVisible();
  }
  const denied = await page.request.post('/api/product/commands', {
    headers:{Origin:origin}, data:{kind:'team',teamId:data.teams.software,section:'notes',command:'note',values:{text:'Forged',member:''}},
  });
  expect(denied.status()).toBe(403);
  const crossOrigin = await page.request.post('/api/product/commands', {
    headers:{Origin:'https://untrusted.example'}, data:{kind:'member',section:'settings',command:'profile',values:{}},
  });
  expect(crossOrigin.status()).toBe(403);
});

test('head and monitor retain both portals and deny other teams', async ({ page }) => {
  for (const role of ['head','monitor'] as const) {
    await signIn(page, role);
    await page.goto('/member');
    await expect(page.getByRole('heading', {name:'Member dashboard',exact:true})).toBeVisible();
    await page.goto(`/team/${data.teams.software}/performance`);
    await expect(page.getByRole('heading', {name:'Performance',exact:true})).toBeVisible();
    await page.goto(`/team/${data.teams.hardware}/notes`);
    await expect(page.getByRole('heading', {name:'Access denied'})).toBeVisible();
  }
});

for (const [name,width,height] of [['mobile',390,844],['tablet',768,1024],['desktop',1280,800]] as const) {
  test(`workspace shell navigation on ${name}`, async ({ page }) => {
    await page.setViewportSize({width,height});
    await signIn(page,'member');
    await page.goto('/member/settings');
    if (width <= 900) await page.getByRole('button',{name:'Open navigation'}).click();
    await expect(page.getByRole('navigation',{name:'Workspace navigation'})).toBeVisible();
    if (width <= 900) await page.getByRole('button',{name:'Close navigation'}).click();
    await page.getByRole('button',{name:/Search/}).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByRole('button',{name:'Close search'}).click();
    await page.keyboard.press('Control+k');
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByLabel('Search pages').fill('Performance');
    await expect(page.getByRole('dialog').getByRole('link',{name:/Performance/})).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}

test('scoped task creation and team note use server commands', async ({page}) => {
  await signIn(page,'head');
  await page.goto(teamPath());
  await page.getByText('Create task',{exact:true}).first().click();
  const form = page.locator('form').filter({has:page.getByRole('button',{name:'Create task',exact:true})});
  await form.getByLabel('Title').fill('Disposable product task');
  await form.getByLabel('Description').fill('Synthetic fixture');
  await form.getByLabel('Assignees').selectOption(String(data.users.member.memberId));
  await form.getByRole('button',{name:'Create task'}).click();
  await expect(form.getByRole('status')).toHaveText('Task created.');
  await page.goto(`/team/${data.teams.software}/notes`);
  await page.getByText('Add team note',{exact:true}).first().click();
  const note = page.locator('form');
  await note.getByLabel('Note',{exact:true}).fill('Synthetic team note');
  await note.getByLabel('Member ID').selectOption(String(data.users.member.memberId));
  await note.getByRole('button',{name:'Add team note'}).click();
  await expect(note.getByRole('status')).toHaveText('Saved successfully.');
  const denied = await page.request.post('/api/product/commands',{headers:{Origin:origin},data:{
    kind:'team',teamId:data.teams.hardware,section:'notes',command:'note',values:{text:'Cross-team',member:''},
  }});
  expect(denied.status()).toBe(403);
});

test('team plan and goals stay within the authorized workspace', async ({page}) => {
  await signIn(page,'head');
  await page.goto(`/team/${data.teams.software}/plan`);
  await expect(page.getByRole('heading',{name:'Plan',level:1})).toBeVisible();
  await page.getByText('Save team plan',{exact:true}).first().click();
  const form = page.locator('form');
  await form.getByLabel('Team plan',{exact:true}).fill('Synthetic planning fixture');
  await form.getByRole('button',{name:'Save team plan'}).click();
  await expect(form.getByRole('status')).toHaveText('Saved successfully.');
  const goal = await page.request.post('/api/product/commands',{headers:{Origin:origin},data:{kind:'team',
    teamId:data.teams.software,section:'plan',command:'team-goal',values:{goal:'',title:'Synthetic goal',
      metric:'reviews',target:'10',current:'1',due:'',status:'active'}}});
  expect(goal.status()).toBe(200);
  const denied = await page.request.post('/api/product/commands',{headers:{Origin:origin},data:{kind:'team',
    teamId:data.teams.hardware,section:'plan',command:'team-plan',values:{plan:'Cross-team'}}});
  expect(denied.status()).toBe(403);
});

test('owner and admin feature destinations render with authorized data', async ({page}) => {
  await signIn(page,'owner');
  for (const [path,heading] of [
    ['/admin/dashboard','Team dashboard'],['/admin/teams','Teams'],['/admin/members','Members'],
    ['/admin/performance','Performance'],['/admin/ledger','Ledger'],['/admin/meetings','Meetings'],
    ['/admin/references','References'],['/admin/announcements','Announcements'],
    ['/admin/communications','Communications'],['/admin/access','Access'],['/admin/assistant','PHANTOMS Assistant'],
  ]) {
    const response = await page.goto(path);
    expect(response?.status(),path).toBe(200);
    await expect(page.getByRole('heading',{name:heading,level:1,exact:true})).toBeVisible();
  }
  await signIn(page,'admin');
  await page.goto('/admin/teams');
  await expect(page.getByRole('heading',{name:'Teams',level:1})).toBeVisible();
  const denied = await page.request.post('/api/product/commands',{headers:{Origin:origin},data:{
    kind:'admin',section:'teams',command:'team-create',values:{name:'Unauthorized',slug:'unauthorized'},
  }});
  expect(denied.status()).toBe(403);
});

test('project invitations require the invited member and current agreement', async ({page}) => {
  await signIn(page,'owner');
  const created = await page.request.post('/api/product/commands',{headers:{Origin:origin},data:{
    kind:'admin',section:'web-projects',command:'project',values:{name:'E2E project',slug:'e2e-project',
      owner:String(data.users.member.memberId),lead:''},
  }});
  expect(created.status()).toBe(200);
  await page.goto('/admin/web-projects');
  await page.getByRole('link',{name:'E2E project'}).click();
  await expect(page.getByRole('heading',{name:'E2E project',level:1})).toBeVisible();
  const id = new URL(page.url()).pathname.split('/').at(-1)!;
  const milestone = await page.request.post('/api/product/commands',{headers:{Origin:origin},data:{
    kind:'admin',section:'project-detail',projectId:id,command:'project-milestone',
    values:{milestoneId:'',title:'Synthetic milestone',description:'Fixture',phase:'',status:'planned',start:'',due:''},
  }});
  expect(milestone.status()).toBe(200);
  const second = await page.request.post('/api/product/commands',{headers:{Origin:origin},data:{
    kind:'admin',section:'project-detail',projectId:id,command:'project-milestone',
    values:{milestoneId:'',title:'Second milestone',description:'',phase:'',status:'planned',start:'',due:''},
  }});
  expect(second.status()).toBe(200);
  await page.reload();
  const dependency = page.locator('details.product-editor').filter({has:page.getByLabel('Action')});
  await dependency.locator('summary').click();
  await dependency.getByLabel('Action').selectOption('project-dependency');
  const firstId = await dependency.getByLabel('Milestone',{exact:true}).getByRole('option',{name:'Synthetic milestone'}).getAttribute('value');
  const secondId = await dependency.getByLabel('Depends on milestone').getByRole('option',{name:'Second milestone'}).getAttribute('value');
  expect(firstId).toBeTruthy();
  expect(secondId).toBeTruthy();
  const addDependency = await page.request.post('/api/product/commands',{headers:{Origin:origin},data:{
    kind:'admin',section:'project-detail',projectId:id,command:'project-dependency',
    values:{milestoneId:firstId,dependsOn:secondId},
  }});
  expect(addDependency.status()).toBe(200);
  const cycle = await page.request.post('/api/product/commands',{headers:{Origin:origin},data:{
    kind:'admin',section:'project-detail',projectId:id,command:'project-dependency',
    values:{milestoneId:secondId,dependsOn:firstId},
  }});
  expect(cycle.status()).not.toBe(200);
  const integration = await page.request.post('/api/product/commands',{headers:{Origin:origin},data:{
    kind:'admin',section:'project-detail',projectId:id,command:'project-integration',
    values:{integrationId:'',label:'Fixture repository',url:'https://example.com/repo',integrationType:'repository'},
  }});
  expect(integration.status()).toBe(200);
  await signIn(page,'other');
  const denied = await page.request.post('/api/product/commands',{headers:{Origin:origin},data:{
    kind:'member',section:'projects',command:'project-accept',values:{invitation:id,version:'1'},
  }});
  expect(denied.status()).not.toBe(200);
  await signIn(page,'member');
  await page.goto('/member/projects');
  await expect(page.getByText('E2E project',{exact:true})).toBeVisible();
  const pendingConsent = await page.request.post('/api/product/commands',{headers:{Origin:origin},data:{
    kind:'member',section:'project-detail',projectId:id,command:'project-consent',
    values:{consent:'public_showcase',granted:'yes'},
  }});
  expect(pendingConsent.status()).not.toBe(200);
  const accepted = await page.request.post('/api/product/commands',{headers:{Origin:origin},data:{
    kind:'member',section:'projects',command:'project-accept',values:{invitation:id,version:'1'},
  }});
  expect(accepted.status()).toBe(200);
  await page.goto(`/member/projects/${id}`);
  await expect(page.getByRole('heading',{name:'E2E project',level:1})).toBeVisible();
  await signIn(page,'owner');
  const task = await page.request.post('/api/product/commands',{headers:{Origin:origin},data:{
    kind:'admin',section:'project-detail',projectId:id,command:'project-task-create',
    values:{title:'Fixture project task',description:'',priority:'normal',reporter:String(data.users.member.memberId),due:''},
  }});
  expect(task.status()).toBe(200);
  await page.goto(`/admin/web-projects/projects/${id}`);
  const taskEditor = page.locator('details.product-editor').filter({has:page.getByLabel('Action')});
  await taskEditor.locator('summary').click();
  await taskEditor.getByLabel('Action').selectOption('project-task-assign');
  const taskId = await taskEditor.getByLabel('Task',{exact:true}).getByRole('option',{name:'Fixture project task'}).getAttribute('value');
  const assignment = await page.request.post('/api/product/commands',{headers:{Origin:origin},data:{
    kind:'admin',section:'project-detail',projectId:id,command:'project-task-assign',
    values:{task:taskId,assignee:String(data.users.member.memberId)},
  }});
  expect(assignment.status()).toBe(200);
});

test('member payment is reviewed within the authorized team', async ({page}) => {
  await signIn(page,'member');
  await page.goto('/member/ledger');
  await page.getByText('Declare payment',{exact:true}).first().click();
  let form = page.locator('form');
  await form.getByLabel('Amount',{exact:true}).fill('12.50');
  await form.getByLabel('Receiver').selectOption({label:'Fixture owner'});
  await form.getByLabel('Payment date').fill('2026-12-25');
  await form.getByRole('button',{name:'Declare payment'}).click();
  await expect(form.getByRole('status')).toHaveText('Saved successfully.');
  await signIn(page,'head');
  await page.goto(`/team/${data.teams.software}/ledger`);
  await page.getByText('Review payment',{exact:true}).first().click();
  form = page.locator('form');
  const payment = await form.getByLabel('Pending payment').locator('option').filter({hasText:'Fixture member'}).getAttribute('value');
  expect(payment).toBeTruthy();
  await form.getByLabel('Pending payment').selectOption(payment!);
  await form.getByLabel('Decision',{exact:true}).selectOption('approve');
  await form.getByRole('button',{name:'Review payment'}).click();
  await expect(form.getByRole('status')).toHaveText('Saved successfully.');
});

test('team membership controls respect the selected team', async ({page}) => {
  await signIn(page,'owner');
  const added = await page.request.post('/api/product/commands',{headers:{Origin:origin},data:{
    kind:'admin',teamId:data.teams.software,section:'team-detail',command:'member-add',
    values:{member:String(data.users.other.memberId)},
  }});
  expect(added.status()).toBe(200);
  await signIn(page,'head');
  const denied = await page.request.post('/api/product/commands',{headers:{Origin:origin},data:{
    kind:'team',teamId:data.teams.hardware,section:'members',command:'member-review',
    values:{member:String(data.users.other.memberId),decision:'approve'},
  }});
  expect(denied.status()).toBe(403);
  await page.goto(`/team/${data.teams.software}/members`);
  await expect(page.getByText('Fixture other',{exact:true})).toBeVisible();
});

test('evaluation links a single ranking note to the member record', async ({page}) => {
  await signIn(page,'owner');
  const created = await page.request.post('/api/product/commands',{headers:{Origin:origin},data:{
    kind:'admin',section:'performance',command:'admin-evaluation',values:{
      member:String(data.users.member.memberId),title:'Synthetic evaluation',grade:'good',points:'3',feedback:'Useful review',
    },
  }});
  expect(created.status()).toBe(200);
  await signIn(page,'member');
  await page.goto('/member/performance');
  await expect(page.getByText('Synthetic evaluation',{exact:true})).toBeVisible();
});

test('invitation links keep tokens out of requests and reject forged submissions', async ({page}) => {
  const token = `phpw_${'a'.repeat(64)}`;
  await page.goto(`/join#invite=${token}`);
  await expect(page.getByRole('heading',{name:'Accept member invitation'})).toBeVisible();
  await expect(page.getByLabel('Full name')).toBeVisible();
  await expect.poll(() => new URL(page.url()).hash).toBe('');
  await page.goto('/reset?invite=phpw_invalid');
  await expect(page.getByText('Open the invitation link provided by your administrator to continue.')).toBeVisible();
  const originDenied = await page.request.post('/api/account/invitation',{data:{}});
  expect(originDenied.status()).toBe(403);
  const invalid = await page.request.post('/api/account/invitation',{headers:{Origin:origin},data:{
    email:'fixture@example.test',token:'invalid',password:'ValidPassword123',confirmPassword:'ValidPassword123',
  }});
  expect(invalid.status()).toBe(400);
});

test('members cannot review join requests', async ({page}) => {
  await signIn(page,'member');
  const denied = await page.request.post('/api/account/join-review',{headers:{Origin:origin},data:{action:'list'}});
  expect(denied.status()).toBe(403);
  const approve = await page.request.post('/api/account/join-review',{headers:{Origin:origin},data:{action:'approve',memberId:data.users.other.memberId}});
  expect(approve.status()).toBe(403);
  const issue = await page.request.post('/api/account/invitations',{headers:{Origin:origin},data:{
    action:'issue',purpose:'join',email:'fixture@example.test',
  }});
  expect(issue.status()).toBe(403);
});

test('meeting audience and edits are validated on the server', async ({page}) => {
  await signIn(page,'admin');
  const values = {meetingId:'',title:'Synthetic meeting',description:'Fixture meeting',mode:'offline',
    starts_at:'2026-12-25T14:00',duration_minutes:'60',online_url:'',location:'Room 1',
    audienceType:'members',audienceTargets:String(data.users.member.memberId),status:'scheduled'};
  const command = (v: typeof values) => page.request.post('/api/product/commands',{headers:{Origin:origin},
    data:{kind:'admin',section:'meetings',command:'meeting',values:v}});
  expect((await command({...values,audienceTargets:'invalid'})).status()).toBe(400);
  expect((await command(values)).status()).toBe(200);
  await page.goto('/admin/meetings');
  const editor = page.locator('details').filter({has:page.locator('summary', {hasText:'Save meeting'})});
  await editor.locator('summary').click();
  const meeting = editor.getByLabel('Existing meeting');
  const meetingId = await meeting.locator('option').filter({hasText:'Synthetic meeting'}).getAttribute('value');
  expect(meetingId).toBeTruthy();
  await meeting.selectOption(meetingId!);
  await editor.getByLabel('Status',{exact:true}).selectOption('cancelled');
  await editor.getByRole('button',{name:'Save meeting'}).click();
  await expect(editor.getByRole('status')).toHaveText('Saved successfully.');
});

test('targeted announcements are visible only to their recipients', async ({page}) => {
  await signIn(page,'admin');
  const values = {title:'Synthetic targeted notice',content:'Fixture content',priority:'normal',recipients:String(data.users.member.memberId)};
  const publish = await page.request.post('/api/product/commands',{headers:{Origin:origin},data:{
    kind:'admin',section:'announcements',command:'publish',values,
  }});
  expect(publish.status()).toBe(200);
  await signIn(page,'other');
  await page.goto('/member/notifications');
  await expect(page.getByText(values.title,{exact:true})).toHaveCount(0);
  await signIn(page,'member');
  await page.goto('/member/notifications');
  await expect(page.getByText(values.title,{exact:true})).toBeVisible();
  await signIn(page,'admin');
  await page.goto('/admin/announcements');
  const editor = page.locator('details.product-editor').filter({has:page.getByLabel('Action')});
  await editor.locator('summary').click();
  await editor.getByLabel('Action').selectOption('announcement-update');
  await editor.getByLabel('Announcement ID').selectOption({label:values.title});
  await editor.getByLabel('Visibility').selectOption('inactive');
  page.once('dialog',dialog => void dialog.accept());
  await editor.getByRole('button',{name:'Update announcement'}).click();
  await expect(editor.getByRole('status')).toHaveText('Saved successfully.');
});

test('members cannot assign ICPC problems through a forged admin workspace', async ({page}) => {
  await signIn(page,'member');
  const denied = await page.request.post('/api/product/commands',{headers:{Origin:origin},data:{
    kind:'admin',section:'icpc',command:'icpc-assign',values:{problem:'1',user:randomUUID(),due:''},
  }});
  expect(denied.status()).toBe(403);
});

test('ICPC managers can edit a problem without losing its metadata', async ({page}) => {
  await signIn(page,'admin');
  const values = {problemId:'',title:'Fixture problem',url:'https://example.com/problem',platform:'codeforces',
    difficulty:'medium',description:'Original',externalId:'123A',editorialUrl:'https://example.com/editorial',topics:'graphs, bfs'};
  const created = await page.request.post('/api/product/commands',{headers:{Origin:origin},data:{
    kind:'admin',section:'icpc',command:'icpc-problem',values,
  }});
  expect(created.status()).toBe(200);
  await page.goto('/admin/icpc?tab=problems');
  const editor = page.locator('details.product-editor').filter({has:page.getByLabel('Action')});
  await editor.locator('summary').click();
  await editor.getByLabel('Action').selectOption('icpc-problem');
  await editor.getByLabel('Existing problem').selectOption({label:values.title});
  await expect(editor.getByLabel('External ID')).toHaveValue('123A');
  await editor.getByLabel('Description').fill('Updated');
  await editor.getByRole('button',{name:'Save problem'}).click();
  await expect(editor.getByRole('status')).toHaveText('Saved successfully.');
  await expect(page.getByText('Updated',{exact:true})).toBeVisible();
});

test('team fields remain scoped to the authorized team', async ({page}) => {
  await signIn(page,'head');
  const create = await page.request.post('/api/product/commands',{headers:{Origin:origin},data:{
    kind:'team',teamId:data.teams.software,section:'members',command:'custom-field-create',
    values:{label:'Synthetic field',fieldType:'yes_no',options:''},
  }});
  expect(create.status()).toBe(200);
  await page.goto(`/team/${data.teams.software}/members`);
  const editor = page.locator('details.product-editor').filter({has:page.getByLabel('Action')});
  await editor.locator('summary').click();
  await editor.getByLabel('Action').selectOption('custom-field-value');
  await editor.getByLabel('Member',{exact:true}).selectOption(String(data.users.member.memberId));
  await editor.getByLabel('Field',{exact:true}).selectOption({label:'Synthetic field'});
  await editor.getByLabel('Value').fill('yes');
  await editor.getByRole('button',{name:'Save member field'}).click();
  await expect(editor.getByRole('status')).toHaveText('Saved successfully.');
  const denied = await page.request.post('/api/product/commands',{headers:{Origin:origin},data:{
    kind:'team',teamId:data.teams.hardware,section:'members',command:'custom-field-create',
    values:{label:'Unauthorized',fieldType:'yes_no',options:''},
  }});
  expect(denied.status()).toBe(403);
});
