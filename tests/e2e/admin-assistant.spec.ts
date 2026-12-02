/**
 * People › Add account, "Confirm it's you" and the Admin assistant, in a browser, with the server's rule-based
 * stand-in for the AI model (DC_AI_FAKE=1; the server ignores that switch in production). No AI service is called.
 */
import { test, expect, type Browser, type Page } from '@playwright/test';

const OWNER = 'Create a new dreamer account with name \'sally jenkins\' in org Oak Grove with a randomly generated password, then give me the login info and the link to the login page in a copy-pastable message to sally.';

async function adminView(browser: Browser, viewport = { width: 1280, height: 900 }): Promise<Page> {
  const ctx = await browser.newContext({ viewport });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
  const page = await ctx.newPage();
  await page.goto('/demo');
  await page.getByTestId('demo-director@dreamcoach.demo').click();
  await page.click('button[type=submit]');
  await expect(page).toHaveURL(/\/director$/, { timeout: 15_000 });
  await expect(page.getByTestId('user-menu')).toBeVisible();
  // The menu can re-render while the first page settles: open it until the Admin view is clickable.
  await expect(async () => {
    if (!(await page.getByTestId('switch-view-admin').isVisible())) await page.getByTestId('user-menu').click();
    await page.getByTestId('switch-view-admin').click({ timeout: 2_000 });
  }).toPass({ timeout: 15_000 });
  await expect(page).toHaveURL(/\/admin\/orgs$/);
  return page;
}
const noSidewaysScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

test('Add account with a generated password shows a welcome message once, and the new person can sign in', async ({ browser }) => {
  const page = await adminView(browser);
  await page.getByRole('navigation', { name: 'Main' }).first().getByRole('link', { name: 'People' }).click();
  await page.getByTestId('people-add').click();
  const form = page.getByTestId('add-account-form');
  await form.getByLabel('Name').fill('Jo Example');
  await form.getByLabel('Email').fill('jo.example@example.org');
  await page.getByTestId('new-generate').click();
  await expect(page.getByTestId('new-password')).toHaveValue(/^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
  await expect(page.getByTestId('new-password')).toHaveAttribute('type', 'text');
  const password = await page.getByTestId('new-password').inputValue();
  await page.getByTestId('new-save').click();
  const msg = page.getByTestId('welcome-text');
  await expect(msg).toHaveValue(new RegExp(`Password: ${password}`));
  await expect(msg).toHaveValue(/Sign in here: http:\/\/localhost:\d+\/login/);
  await expect(page.getByTestId('welcome-message')).toContainText('only time the password is shown');
  await page.getByTestId('welcome-copy').click();
  await expect(page.getByTestId('welcome-copy')).toHaveText(/Copied/);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(password);
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByTestId('person-row').filter({ hasText: 'jo.example@example.org' })).toHaveCount(1);

  const jo = await (await browser.newContext()).newPage();
  await jo.goto('/login');
  await jo.getByLabel('Email').fill('jo.example@example.org');
  await jo.getByLabel('Password', { exact: true }).fill(password);
  await jo.click('button[type=submit]');
  await expect(jo).not.toHaveURL(/\/login/);
});

test('the owner’s request: confirm it’s you, answer the questions, check the plan, run it once, copy the message', async ({ browser }) => {
  const page = await adminView(browser);
  await expect(page.getByTestId('assistant-link')).toBeVisible();
  await page.getByRole('navigation', { name: 'Main' }).first().getByRole('link', { name: 'Assistant' }).click();
  await expect(page).toHaveURL(/\/admin\/assistant$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Admin assistant' })).toBeVisible();

  // Confirm it's you: a wrong password says how many tries are left and keeps you signed in.
  await expect(page.getByTestId('assistant-input')).toHaveCount(0);
  await page.getByTestId('step-up-password').fill('not-my-password');
  await page.getByTestId('step-up-submit').click();
  await expect(page.getByTestId('step-up-error')).toContainText('4 tries left');
  await expect(page).toHaveURL(/\/admin\/assistant$/);
  await page.getByTestId('step-up-password').fill('dream2026');
  await page.getByTestId('step-up-submit').click();
  await expect(page.getByTestId('step-up-left')).toHaveText('15 minutes');

  // The request: the assistant asks for the email and whether to create the missing org; nothing is planned yet.
  await page.getByTestId('assistant-input').fill(OWNER);
  await page.getByTestId('assistant-send').click();
  await expect(page.getByTestId('assistant-reply').first()).toContainText('no org named “Oak Grove”');
  await expect(page.getByTestId('assistant-reply').first()).toContainText('What email address');
  await expect(page.getByTestId('plan-card')).toHaveCount(0);

  await page.getByTestId('assistant-input').fill('Her email is sally.jenkins@example.org. Yes, create the org.');
  await page.getByTestId('assistant-send').click();
  const plan = page.getByTestId('plan-card');
  await expect(plan.getByTestId('plan-step')).toHaveCount(2);
  await expect(plan.getByTestId('plan-step').first()).toContainText('Oak Grove');
  await expect(plan.getByTestId('plan-step').nth(1)).toContainText('sally.jenkins@example.org');
  await expect(plan.getByTestId('plan-message')).toContainText('[password from step 2]');
  await expect(plan.getByTestId('plan-message')).toContainText('[sign-in page link]');
  await expect(page.getByTestId('assistant-live')).toContainText('Nothing has changed yet');

  await page.getByTestId('plan-run').click();
  const result = page.getByTestId('run-result');
  await expect(result.getByTestId('run-step')).toHaveCount(2);
  await expect(result).toContainText('Done');
  const message = await result.getByTestId('welcome-text').inputValue();
  expect(message).toMatch(/Sign in here: http:\/\/localhost:\d+\/login/);
  expect(message).toContain('sally.jenkins@example.org');
  expect(message).toMatch(/Password: [a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}/);
  await result.getByTestId('welcome-copy').click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(message);
  await expect(page.getByTestId('plan-run')).toHaveCount(0);

  // The audit trail: who and what, never the password.
  const audit = page.getByTestId('audit-entry').first();
  await expect(audit).toContainText('Her email is sally.jenkins@example.org');
  await expect(audit).toContainText('Create a new dreamer account');
  await audit.locator('summary').click();
  const password = /Password: (\S+)/.exec(message)![1]!;
  expect(await page.getByTestId('assistant-audit').innerText()).not.toContain(password);

  // Sally can sign in with it.
  const sally = await (await browser.newContext()).newPage();
  await sally.goto('/login');
  await sally.getByLabel('Email').fill('sally.jenkins@example.org');
  await sally.getByLabel('Password', { exact: true }).fill(password);
  await sally.click('button[type=submit]');
  await expect(sally).not.toHaveURL(/\/login/);

  // Lock now ends it.
  await page.getByTestId('step-up-lock').click();
  await expect(page.getByTestId('step-up-card')).toBeVisible();
  await expect(page.getByTestId('assistant-input')).toHaveCount(0);
});

test('a cancelled plan changes nothing', async ({ browser }) => {
  const page = await adminView(browser);
  await page.goto('/admin/assistant');
  await page.getByTestId('step-up-password').fill('dream2026');
  await page.getByTestId('step-up-submit').click();
  await page.getByTestId('assistant-input').fill('Create a new dreamer account with name \'Kim Cancel\' in org Pine Hollow with a randomly generated password. Her email is kim.cancel@example.org and yes, create the org.');
  await page.getByTestId('assistant-send').click();
  await expect(page.getByTestId('plan-card')).toBeVisible();
  await page.getByTestId('plan-cancel').click();
  await expect(page.getByTestId('plan-closed')).toContainText('Nothing was changed');
  await page.goto('/admin/people');
  await expect(page.getByTestId('person-row').filter({ hasText: 'kim.cancel@example.org' })).toHaveCount(0);
});

test('phones: People › Add account and the assistant fit a 390px screen', async ({ browser }) => {
  const page = await adminView(browser, { width: 390, height: 844 });
  await page.goto('/admin/people');
  await noSidewaysScroll(page);
  await page.getByTestId('people-add').click();
  await expect(page.getByTestId('add-account-form')).toBeVisible();
  await noSidewaysScroll(page);
  expect(await page.getByTestId('new-password').evaluate((e) => parseFloat(getComputedStyle(e).fontSize))).toBeGreaterThanOrEqual(16);
  await page.keyboard.press('Escape');

  await page.goto('/admin/assistant');
  await noSidewaysScroll(page);
  await page.getByTestId('step-up-password').fill('dream2026');
  await page.getByTestId('step-up-submit').click();
  await page.getByTestId('assistant-input').fill(`${OWNER} Her email is sally.phone@example.org and yes, create the org.`);
  await page.getByTestId('assistant-send').click();
  await expect(page.getByTestId('plan-card')).toBeVisible();
  await noSidewaysScroll(page);
  for (const id of ['plan-run', 'plan-cancel', 'step-up-lock', 'assistant-send']) {
    const box = (await page.getByTestId(id).boundingBox())!;
    expect(box.height, id).toBeGreaterThanOrEqual(44);
  }
  expect(await page.getByTestId('assistant-input').evaluate((e) => parseFloat(getComputedStyle(e).fontSize))).toBeGreaterThanOrEqual(16);
  // Nothing hides under the bottom navigation: the last button can be scrolled clear of it.
  await page.getByTestId('assistant-send').scrollIntoViewIfNeeded();
  const nav = (await page.getByTestId('mobile-nav').boundingBox())!;
  const send = (await page.getByTestId('assistant-send').boundingBox())!;
  expect(send.y + send.height).toBeLessThanOrEqual(nav.y);
  await page.screenshot({ path: 'scripts-tmp/adm-phone.png', fullPage: true });
});
