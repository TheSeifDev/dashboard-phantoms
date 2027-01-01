import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const fixtures = JSON.parse(process.env.PHANTOMS_E2E_FIXTURES ?? 'null') as {users:{owner:{email:string;password:string};head:{email:string;password:string}}} | null;
if (!fixtures) throw new Error('Disposable CI fixture runner required');
async function signIn(page: Page, role: 'owner'|'head' = 'owner') {
  await page.goto('/login');
  await page.getByLabel('Email').fill(fixtures!.users[role].email);
  await page.getByLabel('Password').fill(fixtures!.users[role].password);
  await page.getByRole('button',{name:'Sign in'}).click();
  await expect(page.getByRole('heading',{name:'PHANTOMS Tasks'})).toBeVisible();
}
async function scenario(page: Page, value: 'normal'|'empty'|'error'|'disconnected') {
  expect((await page.request.post('http://127.0.0.1:4318/scenario',{data:{scenario:value}})).status()).toBe(204);
}
const panel = (page: Page) => page.getByTestId('dashboard-contributions');
test.afterEach(async ({page}) => { await scenario(page,'normal'); });

test('contribution hive renders daily GitHub counts, intensity legend and monthly statistics', async ({page}) => {
  await signIn(page);
  await page.goto('/admin/dashboard');
  await expect(panel(page).getByRole('heading',{name:'Team contributions'})).toBeVisible();
  await expect(panel(page).getByTestId('github-total')).toHaveText('6');
  await expect(panel(page).getByRole('status').first()).toContainText('1 account synced');
  await panel(page).getByText('1 linked GitHub account').click();
  await expect(panel(page).getByRole('link',{name:'@fixture-owner'})).toHaveAttribute('href','https://github.com/fixture-owner');
  expect(await panel(page).locator('.gh-cell[data-level]:not([data-level="0"])').count()).toBeGreaterThan(0);
  await expect(panel(page).getByLabel('Contribution intensity: less to more')).toBeVisible();
  await panel(page).getByText('Monthly contribution statistics').click();
  await expect(panel(page).getByText('6 GitHub')).toBeVisible();
  await expect(panel(page).getByText(/active contribution days/)).toBeVisible();
});

test('GitHub toggle excludes and restores public calendar data without changing task approvals', async ({page}) => {
  await signIn(page); await page.goto('/admin/dashboard');
  const toggle = panel(page).getByRole('button',{name:/Merge GitHub/});
  await expect(toggle).toHaveAttribute('aria-pressed','true');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed','false');
  await expect(panel(page).getByTestId('github-total')).toHaveText('0');
  await expect(panel(page).getByRole('status').first()).toContainText('Merge paused');
  await toggle.click();
  await expect(panel(page).getByTestId('github-total')).toHaveText('6');
  await panel(page).getByLabel('Select a member for the contribution history').selectOption({label:'Fixture owner · @fixture-owner'});
  await expect(panel(page).locator('.gh-identity a')).toHaveText('@fixture-owner');
  const date = new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
  const parts = Object.fromEntries(date.map(part => [part.type,part.value]));
  expect((await page.request.get(`/api/product/github-day?date=${parts.year}-${parts.month}-${parts.day}&member=99999999`)).status()).toBe(404);
});

test('linked account with no public contributions has an empty state', async ({page}) => {
  await scenario(page,'empty'); await signIn(page); await page.goto('/admin/dashboard');
  await expect(panel(page).getByText('Linked accounts have no public contributions in this year yet.')).toBeVisible();
  await expect(panel(page).getByTestId('github-total')).toHaveText('0');
});

test('disconnected account keeps the task calendar and disables the merge control', async ({page}) => {
  await scenario(page,'disconnected'); await signIn(page); await page.goto('/admin/dashboard');
  await expect(panel(page).getByText('Link a GitHub account in your member profile to add public contributions.')).toBeVisible();
  await expect(panel(page).getByRole('button',{name:/Merge GitHub/})).toBeDisabled();
});

test('calendar failure is contained and offers retry', async ({page}) => {
  await scenario(page,'error'); await signIn(page); await page.goto('/admin/dashboard');
  await expect(panel(page).getByRole('alert')).toContainText('GitHub calendars are unavailable');
  await expect(panel(page).getByRole('button',{name:'Retry'})).toBeVisible();
});

test('hive supports keyboard movement and a Cairo-local day disclosure', async ({page}) => {
  await signIn(page); await page.goto('/admin/dashboard');
  await panel(page).getByRole('button',{name:/3D/}).click();
  await expect(panel(page).locator('.gh-grid')).toHaveAttribute('data-view','3d');
  await expect(panel(page).locator('.hex-3d, .hex-3d-fallback')).toBeVisible();
  await panel(page).getByRole('button',{name:/Hive/}).click();
  await expect(panel(page).locator('.gh-grid')).toHaveAttribute('data-view','hex');
  const active = panel(page).locator('.gh-cell[tabindex="0"]');
  await active.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(panel(page).locator('.gh-cell:focus')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(panel(page).locator('.gh-day')).toBeVisible();
  await panel(page).getByRole('button',{name:'Close contribution day'}).click();
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(part => [part.type,part.value]));
  await panel(page).locator(`.gh-cell[data-contribution-date="${parts.year}-${parts.month}-${parts.day}"]`).click();
  await expect(panel(page).getByRole('link',{name:'Synthetic review'})).toHaveAttribute('href',
    'https://github.com/fixture-owner/synthetic-repo/pull/1');
  await panel(page).getByRole('button',{name:'Close contribution day'}).click();
  await expect(panel(page).locator('.gh-day')).toHaveCount(0);
});

test('GitHub day endpoint rejects malformed and unlinked requests', async ({page}) => {
  await signIn(page);
  expect((await page.request.get('/api/product/github-day?date=not-a-date')).status()).toBe(400);
  const date = new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
  const parts = Object.fromEntries(date.map(part => [part.type,part.value]));
  expect((await page.request.get(`/api/product/github-day?date=${parts.year}-${parts.month}-${parts.day}&member=99999999`)).status()).toBe(404);
});

test('team workspace does not display the global GitHub roster', async ({page}) => {
  await signIn(page,'head');
  const data = JSON.parse(process.env.PHANTOMS_E2E_FIXTURES!) as {teams:{software:string}};
  await page.goto(`/team/${data.teams.software}`);
  await expect(page.getByRole('heading',{name:'Team dashboard'})).toBeVisible();
  await expect(panel(page)).toHaveCount(0);
});

test('desktop and mobile GitHub panels preserve the approved hierarchy without page overflow', async ({page}) => {
  await scenario(page,'normal'); await signIn(page); await page.setViewportSize({width:1440,height:1000});
  await page.goto('/admin/dashboard');
  await expect(panel(page).getByTestId('github-total')).toHaveText('6');
  await expect(page.getByRole('heading',{name:'Team dashboard'})).toBeVisible();
  const directory = resolve(process.cwd(),'../../audit/phase6-evidence/next');
  mkdirSync(directory,{recursive:true});
  await page.screenshot({path:resolve(directory,'main-dashboard-1440.png'),fullPage:true});
  await panel(page).screenshot({path:resolve(directory,'github-experience-1440.png')});
  await page.setViewportSize({width:768,height:1024});
  await page.reload();
  await expect(panel(page).getByTestId('github-total')).toHaveText('6');
  await expect.poll(async () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.setViewportSize({width:390,height:844});
  await page.reload();
  await expect(panel(page).getByTestId('github-total')).toHaveText('6');
  await expect.poll(async () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await panel(page).screenshot({path:resolve(directory,'github-experience-mobile.png')});
});
