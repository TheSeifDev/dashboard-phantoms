import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import pg from 'pg';

// This runner can create accounts only in the CI-owned, loopback-only stack.
const run = process.env.GITHUB_RUN_ID ?? '';
const root = resolve(import.meta.dirname, '../../..');
const config = readFileSync(resolve(root, 'backend/supabase/config.toml'), 'utf8');
if (process.env.CI !== 'true' || process.env.GITHUB_ACTIONS !== 'true' || !/^\d+$/.test(run)
  || !config.includes(`project_id = "phantoms-disposable-${run}"`)
  || existsSync(resolve(root, 'backend/supabase/.temp/project-ref'))
  || ['SUPABASE_ACCESS_TOKEN','SUPABASE_DB_PASSWORD','DATABASE_URL','SUPABASE_DB_URL','SUPABASE_SERVICE_ROLE_KEY','SUPABASE_SECRET_KEY'].some(k => process.env[k])) {
  throw new Error('Disposable CI environment required');
}
const output = execFileSync('npx', ['--yes','supabase@3.8.0','status','--workdir','backend','-o','env'], {
  cwd: root, encoding: 'utf8', stdio: ['ignore','pipe','pipe'], shell: process.platform === 'win32',
});
const env = Object.fromEntries(output.split(/\r?\n/).flatMap(line => {
  const m = line.match(/^([A-Z_]+)="(.*)"$/); return m ? [[m[1], m[2]]] : [];
}));
for (const [key, protocol] of [['API_URL','http:'],['DB_URL','postgresql:']]) {
  const url = new URL(env[key]);
  if (url.protocol !== protocol || !['127.0.0.1','localhost'].includes(url.hostname) || !url.port) throw new Error('Non-local endpoint refused');
}
if (!env.ANON_KEY || !env.SERVICE_ROLE_KEY) throw new Error('Local keys unavailable');
const db = new pg.Client({ connectionString: env.DB_URL });
await db.connect();
const fixtures = { users: {}, assignments: {}, teams: {} };
try {
  for (const slug of ['software','hardware']) {
    const { rows } = await db.query('select id from public.teams where slug=$1', [slug]);
    fixtures.teams[slug] = rows[0].id;
  }
  const permissions = Object.fromEntries(['dashboard','members','tasks','ranking','notes','announcements','whatsapp','ai_assistant'].map(k => [k, true]));
  for (const role of ['owner','admin','head','monitor','member','other','temporary']) {
    const email = `${role}-${randomUUID()}@phantoms-test.example`;
    const password = randomBytes(32).toString('base64url');
    const response = await fetch(`${env.API_URL}/auth/v1/admin/users`, { method: 'POST',
      headers: { apikey: env.SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, email_confirm: true }) });
    if (!response.ok) throw new Error(`Local Auth fixture failed (${response.status})`);
    const user = await response.json();
    const { rows: [member] } = await db.query('insert into public.members(email,full_name,completion_rank) values($1,$2,0) returning id', [email, `Fixture ${role}`]);
    await db.query('insert into public.member_auth_bindings(member_id,auth_user_id,normalized_email,password_ready) values($1,$2,$3,true)', [member.id,user.id,email]);
    if (role === 'temporary') await db.query('update public.member_auth_bindings set must_change_password=true where member_id=$1',[member.id]);
    const team = role === 'other' ? fixtures.teams.hardware : fixtures.teams.software;
    await db.query("insert into public.team_memberships(team_id,member_id,status) values($1,$2,'active')", [team,member.id]);
    if (['owner','admin'].includes(role)) await db.query('insert into public.admin_accounts(user_id,role,permissions) values($1,$2,$3)', [user.id,role,{ ...permissions, web_projects: false }]);
    if (['head','monitor'].includes(role)) await db.query('insert into public.team_admin_assignments(team_id,user_id,role,permissions) values($1,$2,$3,$4)', [team,user.id,role,permissions]);
    fixtures.users[role] = { email, password, memberId: member.id };
  }
  for (const name of ['direct','revision']) {
    const { rows: [task] } = await db.query('insert into public.work_tasks(team_id,title,description,points,created_by) values($1,$2,$3,5,$4) returning id',
      [fixtures.teams.software, `E2E ${name}`, 'Disposable task', (await db.query('select auth_user_id from public.member_auth_bindings where member_id=$1', [fixtures.users.owner.memberId])).rows[0].auth_user_id]);
    const { rows: [assignment] } = await db.query('insert into public.work_assignments(task_id,member_id) values($1,$2) returning id', [task.id,fixtures.users.member.memberId]);
    await db.query("select public.work_emit($1,$2,$3,0,'task_assigned')", [task.id,assignment.id,fixtures.users.member.memberId]);
    fixtures.assignments[name] = assignment.id;
  }
} finally { await db.end(); }
const require = createRequire(import.meta.url);
const childEnv = Object.fromEntries(['PATH','HOME','CI','TMPDIR','SYSTEMROOT'].filter(k => process.env[k]).map(k => [k,process.env[k]]));
Object.assign(childEnv, { SUPABASE_URL: env.API_URL, SUPABASE_ANON_KEY: env.ANON_KEY, PHANTOMS_APP_ORIGIN: 'http://127.0.0.1:4317',
  PHANTOMS_E2E_FIXTURES: JSON.stringify(fixtures), NEXT_TELEMETRY_DISABLED: '1' });
const result = spawnSync(process.execPath, [require.resolve('@playwright/test/cli'), 'test'], {
  cwd: resolve(root,'apps/web'), env: childEnv, stdio: 'inherit',
});
process.exitCode = result.status ?? 1;
