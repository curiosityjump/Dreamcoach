/**
 * Dummy accounts (owner decision #188), end to end in the real realm: the owner adds a dummy dreamer in one click and
 * sees the Dummy tag, adds several at once, signs in with the details shown once and with Sign in as, and deletes them
 * all. Everything this spec makes is deleted by its last test, so no other spec ever sees a dummy.
 */
import { test, expect, type Browser, type Page } from '@playwright/test';
import { laterOnCreditDialog } from './creditDialog';

const OWNER = { email: 'admin@example.org', password: 'admin-pass-2026' };

async function signIn(browser: Browser, email: string, password: string, viewport?: { width: number; height: number }): Promise<Page> {
  const page = await (await browser.newContext(viewport ? { viewport } : {})).newPage();
  await laterOnCreditDialog(page);
  await page.goto('/login');
  await page.fill('#email', email);
  await page.fill('#password', password);
  await page.click('button[type=submit]');
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
  return page;
}
async function ownerPeople(browser: Browser, viewport?: { width: number; height: number }): Promise<Page> {
  const page = await signIn(browser, OWNER.email, OWNER.password, viewport);
  expect((await page.request.post('/api/auth/view', { data: { view: 'admin' } })).ok()).toBeTruthy();
  await page.goto('/admin/people');
  await expect(page.getByTestId('people-page')).toBeVisible();
  return page;
}

test.describe.configure({ mode: 'serial' });

let first = { name: '', email: '', password: '' };

test('one click adds a dummy dreamer, its sign-in is shown once, and People tags it Dummy', async ({ browser }) => {
  const page = await ownerPeople(browser);
  await page.getByTestId('people-add-dummy').click();
  const name = page.getByTestId('dummy-name');
  await expect(name).not.toHaveValue('');
  await expect(page.getByTestId('dummy-view-dreamer').locator('input')).toBeChecked();
  // The owner has the Director view, may coach directly, and is the default coach.
  const ownerId = (await (await page.request.get('/api/auth/me')).json()).user.id;
  await expect(page.getByTestId('dummy-coach')).toHaveValue(String(ownerId));
  // Nothing to type: Create straight away.
  await page.getByTestId('dummy-create').click();
  await expect(page.getByTestId('dummy-done')).toBeVisible();
  first = {
    name: (await page.getByTestId('dummy-signin').locator('b').textContent())!.trim(),
    email: (await page.getByTestId('dummy-email').textContent())!.trim(),
    password: (await page.getByTestId('dummy-password').textContent())!.trim(),
  };
  expect(first.email).toMatch(/^dummy-[0-9a-f]{12}@dummy\.dreamcoach\.invalid$/);
  expect(first.password).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
  await page.getByTestId('dummy-done-close').click();
  await page.getByTestId('people-search').fill(first.name);
  const row = page.getByTestId('person-row');
  await expect(row).toHaveCount(1);
  await expect(row.getByTestId('dummy-tag')).toHaveText('Dummy');
  await expect(row.getByTestId('person-sign-in-as')).toBeVisible();
  await expect(page.getByTestId('people-dummy-bar')).toContainText('1 dummy account');
  await page.context().close();
});

test('several at once, on a phone: each gets its own name and sign-in, and nothing runs off the screen', async ({ browser }) => {
  const page = await ownerPeople(browser, { width: 390, height: 844 });
  await page.getByTestId('people-add-dummy').click();
  // Cleared, the field stays empty (Create waits for a number), then takes a new one as typed.
  await page.getByTestId('dummy-count').fill('');
  await expect(page.getByTestId('dummy-count')).toHaveValue('');
  await expect(page.getByTestId('dummy-create')).toBeDisabled();
  await page.getByTestId('dummy-count').pressSequentially('3');
  await expect(page.getByTestId('dummy-count')).toHaveValue('3');
  await expect(page.getByTestId('dummy-name')).toHaveCount(0);
  await expect(page.getByTestId('dummy-create')).toHaveText('Add 3');
  await page.getByTestId('dummy-create').click();
  await expect(page.getByTestId('dummy-signin')).toHaveCount(3);
  const names = await page.getByTestId('dummy-signin').locator('b').allTextContents();
  expect(new Set(names).size).toBe(3);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByTestId('dummy-done-close').click();
  await expect(page.getByTestId('people-dummy-bar')).toContainText('4 dummy accounts');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.context().close();
});

test('the details shown once sign in as the dummy, and the Director view lists it with the Dummy tag', async ({ browser }) => {
  const page = await signIn(browser, first.email, first.password);
  const me = await (await page.request.get('/api/auth/me')).json();
  expect(me.user.name).toBe(first.name);
  expect(me.views).toEqual(['dreamer']);
  await page.context().close();
  // The owner's Director view: the dummy is listed on Dreamers with its tag.
  const owner = await signIn(browser, OWNER.email, OWNER.password);
  expect((await owner.request.post('/api/auth/view', { data: { view: 'director' } })).ok()).toBeTruthy();
  await owner.goto('/director/dreamers');
  await expect(owner.getByText(first.name).first()).toBeVisible();
  await expect(owner.getByTestId('dummy-tag').first()).toBeVisible();
  await owner.context().close();
});

test('Sign in as: after a confirm, this browser becomes the dummy dreamer', async ({ browser }) => {
  const page = await ownerPeople(browser);
  await page.getByTestId('people-search').fill(first.name);
  await page.getByTestId('person-sign-in-as').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('signs out of your account');
  await dialog.getByRole('button', { name: /^Sign in as/ }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/admin'));
  const me = await (await page.request.get('/api/auth/me')).json();
  expect(me.user.name).toBe(first.name);
  expect(me.user.role).toBe('dreamer');
  await page.context().close();
});

test('Delete all dummy accounts: after the confirm, every dummy is gone and real people stay', async ({ browser }) => {
  const page = await ownerPeople(browser);
  const total = (await page.request.get('/api/admin/people').then((r) => r.json())) as { isDummy?: boolean }[];
  const real = total.filter((p) => !p.isDummy).length;
  await page.getByTestId('people-delete-all-dummies').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Real accounts are never deleted this way.');
  await dialog.getByRole('button', { name: 'Delete all dummy accounts' }).click();
  await expect(page.getByText('4 dummy accounts deleted.')).toBeVisible();
  await expect(page.getByTestId('people-dummy-bar')).toHaveCount(0);
  await expect(page.getByTestId('dummy-tag')).toHaveCount(0);
  const after = (await page.request.get('/api/admin/people').then((r) => r.json())) as { isDummy?: boolean }[];
  expect(after.length).toBe(real);
  // The dummy's details no longer sign in.
  const r = await page.request.post('/api/auth/login', { data: { email: first.email, password: first.password } });
  expect(r.status()).toBe(401);
  await page.context().close();
});
