/**
 * Admin and Director, end to end, in the real (non-sample) realm.
 * An account holding every view switches to Admin, creates an org and grants someone a view.
 * A Director-only account opens the same pages and finds the platform controls switched off, with the reason.
 *
 * The file name sorts after orgs-surveys.spec.ts on purpose: both use the real realm of one shared database,
 * and that spec counts who a survey reaches, so the people made here must not exist yet when it runs.
 */
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { laterOnCreditDialog } from './creditDialog';

const OWNER = { email: 'admin@example.org', password: 'admin-pass-2026' };
const STAMP = Date.now();
const PASSWORD = 'a-good-password';
const EVERY = { name: 'Avery Allviews', email: `avery${STAMP}@example.org` };
const DIRECTOR = { name: 'Dee Directoronly', email: `dee${STAMP}@example.org` };
const RESIDENT = { name: 'Remy Resident', email: `remy${STAMP}@example.org` };
const SETUP_ORG = `Setup Org ${STAMP % 100000}`;
const NEW_ORG = `Admin Made ${STAMP % 100000}`;

async function api<T = any>(ctx: BrowserContext, method: 'get' | 'post' | 'patch', path: string, data?: unknown): Promise<T> {
  const r = await ctx.request.fetch(`/api${path}`, { method, data });
  expect(r.ok(), `${method} ${path} → ${r.status()}`).toBeTruthy();
  return (await r.json()) as T;
}
async function signIn(browser: Browser, email: string, password = PASSWORD): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await laterOnCreditDialog(page);
  await page.goto('/login');
  await page.fill('#email', email);
  await page.fill('#password', password);
  await page.click('button[type=submit]');
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
  return page;
}

test.describe.configure({ mode: 'serial' });

test('setting up: the owner (Admin view) makes the accounts this spec needs', async ({ browser }) => {
  const ctx = await browser.newContext();
  await api(ctx, 'post', '/auth/login', OWNER);
  await api(ctx, 'post', '/auth/view', { view: 'admin' });
  const org = await api<{ id: number }>(ctx, 'post', '/admin/orgs', { name: SETUP_ORG });
  const links = {
    director: await api<{ token: string }>(ctx, 'post', '/admin/invites', { orgId: org.id, label: 'Directors', views: ['director'] }),
    resident: await api<{ token: string }>(ctx, 'post', '/admin/invites', { orgId: org.id, label: 'Residents', views: ['dreamer'] }),
  };
  const join = async (token: string, who: { name: string; email: string }) => {
    const c = await browser.newContext();
    const made = await api<{ user: { id: number } }>(c, 'post', `/auth/invite/${token}/accept`, { ...who, password: PASSWORD });
    await c.close();
    return made.user.id;
  };
  const every = await join(links.director.token, EVERY);
  await join(links.director.token, DIRECTOR);
  await join(links.resident.token, RESIDENT);
  const all = await api<{ views: string[] }>(ctx, 'patch', `/admin/people/${every}`, { views: ['dreamer', 'coach', 'director', 'admin'] });
  expect(all.views).toEqual(['dreamer', 'coach', 'director', 'admin']);
  await ctx.close();
});

test('an account with every view switches to Admin, creates an org and grants a view', async ({ browser }) => {
  const page = await signIn(browser, EVERY.email);
  await expect(page).toHaveURL(/\/director$/, { timeout: 15_000 });
  await page.getByTestId('user-menu').click();
  for (const v of ['dreamer', 'coach', 'admin']) await expect(page.getByTestId(`switch-view-${v}`)).toBeVisible();
  await page.getByTestId('switch-view-admin').click();
  await expect(page).toHaveURL(/\/admin\/orgs$/);
  // The Admin view's navigation is Orgs, People, Data and nothing from the program (plus the Admin assistant,
  // because playwright.config.ts runs the server with its stand-in AI model; without one it is not there).
  await expect(page.getByRole('navigation', { name: 'Main' }).first().getByRole('link')).toHaveText(['Orgs', 'People', 'Data', 'Assistant']);

  await page.getByTestId('org-add').click();
  await page.getByTestId('org-name-input').fill(NEW_ORG);
  await page.getByTestId('org-create').click();
  await expect(page.getByTestId('org-detail')).toContainText(NEW_ORG);
  await expect(page).toHaveURL(/\/admin\/orgs\/\d+$/);
  await expect(page.getByTestId('org-rename')).toBeEnabled();
  // Only an Admin's link dialog offers the Director view; no dialog offers Admin.
  await page.getByTestId('link-add').click();
  await expect(page.getByTestId('link-view-director').locator('input')).toBeEnabled();
  await expect(page.getByTestId('link-view-admin')).toHaveCount(0);
  await page.keyboard.press('Escape');

  // Grant the resident the Coach and Director views, and set a new password while there.
  await page.getByRole('navigation', { name: 'Main' }).first().getByRole('link', { name: 'People' }).click();
  await expect(page).toHaveURL(/\/admin\/people$/);
  await page.getByTestId('people-search').fill(RESIDENT.email);
  await page.getByTestId('person-edit').click();
  await page.getByTestId('person-view-coach').locator('input').check();
  await page.getByTestId('person-view-director').locator('input').check();
  await expect(page.getByTestId('person-view-admin').locator('input')).toBeEnabled();
  await expect(page.getByTestId('person-password')).toBeVisible();
  await page.getByTestId('person-save').click();
  await expect(page.getByTestId('person-row')).toContainText('Coach');
  await expect(page.getByTestId('person-row')).toContainText('Director');

  // Data lives here too, and a program page sends the Admin view home.
  await page.getByRole('navigation', { name: 'Main' }).first().getByRole('link', { name: 'Data' }).click();
  await expect(page.getByTestId('data-page')).toBeVisible();
  await page.goto('/director/dreamers');
  await expect(page).toHaveURL(/\/admin\/orgs$/);
  await page.context().close();

  // The resident now really has the views.
  const remy = await signIn(browser, RESIDENT.email);
  await remy.getByTestId('user-menu').click();
  await expect(remy.getByTestId('switch-view-coach')).toBeVisible();
  await expect(remy.getByTestId('switch-view-director')).toBeVisible();
  await expect(remy.getByTestId('switch-view-admin')).toHaveCount(0);
  await remy.context().close();
});

test('a Director-only account sees the platform controls switched off, with the reason', async ({ browser }) => {
  const page = await signIn(browser, DIRECTOR.email);
  await expect(page).toHaveURL(/\/director$/);
  await page.getByTestId('user-menu').click();
  await expect(page.getByTestId('switch-view-admin')).toHaveCount(0);
  await page.keyboard.press('Escape');
  // No Data in the Director's navigation, and the old address leads nowhere for them.
  await expect(page.getByRole('navigation', { name: 'Main' }).first().getByRole('link', { name: 'Data' })).toHaveCount(0);

  await page.goto('/director/orgs');
  await expect(page.getByTestId('org-add')).toBeDisabled();
  await expect(page.getByTestId('orgs-admin-only')).toHaveText('Only an Admin can create, rename or archive orgs.');
  await page.getByTestId('org-card').filter({ hasText: SETUP_ORG }).click();
  await expect(page.getByTestId('org-rename')).toBeDisabled();
  await expect(page.getByTestId('org-archive')).toBeDisabled();
  await expect(page.getByTestId('org-admin-only')).toContainText('Only an Admin can rename or archive an org.');
  // The link that grants Director is listed but locked; the Dreamer link is theirs to manage.
  const directorLink = page.getByTestId('invite-link').filter({ hasText: 'Directors' });
  await expect(directorLink.getByTestId('link-edit')).toBeDisabled();
  await expect(directorLink.getByTestId('link-toggle')).toBeDisabled();
  await expect(directorLink.getByTestId('link-admin-only')).toContainText('Only an Admin can change a link that grants the Director view.');
  const residentLink = page.getByTestId('invite-link').filter({ hasText: 'Residents' });
  await expect(residentLink.getByTestId('link-edit')).toBeEnabled();
  await residentLink.getByTestId('link-toggle').click();
  await expect(residentLink.getByTestId('link-status')).toHaveText('Paused');
  // A new link: Dreamer and Coach can be ticked, Director cannot.
  await page.getByTestId('link-add').click();
  await expect(page.getByTestId('link-view-coach').locator('input')).toBeEnabled();
  await expect(page.getByTestId('link-view-director').locator('input')).toBeDisabled();
  await expect(page.getByTestId('link-director-admin-only')).toContainText('Only an Admin can make a link that grants the Director view.');
  await page.getByTestId('link-view-coach').locator('input').check();
  await page.getByTestId('link-label').fill('Coaches');
  await page.getByTestId('link-save').click();
  await expect(page.getByTestId('invite-link').filter({ hasText: 'Coaches' })).toContainText('Coach view');

  // People: Coach and Dreamer are theirs to grant; Director, Admin and passwords are not.
  await page.goto('/director/people');
  await expect(page.getByTestId('people-admin-only')).toContainText('Only an Admin can grant or remove the Director and Admin views, or reset a password.');
  await page.getByTestId('people-search').fill(RESIDENT.email);
  await page.getByTestId('person-edit').click();
  await expect(page.getByTestId('person-view-director').locator('input')).toBeDisabled();
  await expect(page.getByTestId('person-view-admin').locator('input')).toBeDisabled();
  await expect(page.getByTestId('person-view-coach').locator('input')).toBeEnabled();
  await expect(page.getByTestId('person-password')).toHaveCount(0);
  await expect(page.getByTestId('person-password-admin-only')).toContainText('Only an Admin can set a new password for someone.');
  // Assigning the dreamer to a coach is still theirs.
  await page.getByTestId('person-coach').selectOption({ label: DIRECTOR.name });
  await page.getByTestId('person-save').click();
  await expect(page.getByTestId('person-row')).toContainText(DIRECTOR.name);

  // The server says the same thing the screen does.
  const ctx = page.context();
  const refused = async (method: 'post' | 'patch' | 'get', path: string, data?: unknown) => {
    const r = await ctx.request.fetch(`/api${path}`, { method, data });
    expect(r.status(), `${method} ${path}`).toBe(403);
    return ((await r.json()) as { error: string }).error;
  };
  expect(await refused('post', '/admin/orgs', { name: 'Nope' })).toContain('Only an Admin can create, rename or archive orgs');
  expect(await refused('get', '/admin/data/exports')).toContain('Only an Admin can export or import data');
  // The address of the old Data page goes home, not to an error.
  await page.goto('/director/data');
  await expect(page).toHaveURL(/\/director$/);
  await ctx.close();
});
