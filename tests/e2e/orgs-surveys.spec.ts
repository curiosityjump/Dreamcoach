/**
 * Orgs, invite links, views and surveys, end to end as a real (non-demo) Director:
 * sign in from the main page, create an org and its invite link, a resident signs up through it,
 * the Director pauses the link, enables another view for the resident, and runs a survey.
 */
import { test, expect, type Page } from '@playwright/test';

const ADMIN = { email: 'admin@example.org', password: 'admin-pass-2026' };
const ORG = `Union at 16th ${Date.now() % 10000}`;
const RESIDENT = { name: 'Rosa Diaz', email: `rosa${Date.now()}@example.org`, password: 'a-good-password' };
let inviteUrl = '';

async function login(page: Page, email: string, password: string) {
  await page.goto('/login');
  await page.fill('#email', email);
  await page.fill('#password', password);
  await page.click('button[type=submit]');
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
}

test.describe.configure({ mode: 'serial' });

test('the main sign-in page is clean, with a quiet Demo link to the sample accounts', async ({ page }) => {
  await page.goto('/login');
  await expect(page.locator('[data-testid^="demo-"][data-testid$=".demo"]')).toHaveCount(0);
  await page.getByTestId('demo-link').click();
  await expect(page).toHaveURL(/\/demo$/);
  await expect(page.getByTestId('demo-alicia@dreamcoach.demo')).toBeVisible();
  await page.getByTestId('demo-director@dreamcoach.demo').click();
  await page.click('button[type=submit]');
  await expect(page).toHaveURL(/\/director$/);
  // The sample Director sees the three sample orgs and can narrow the team view to one.
  await page.getByTestId('director-org-chip').filter({ hasText: 'Cedar Court' }).click();
  await expect(page.getByTestId('director-stat-dreamers')).toContainText('3');
});

test('a director creates an org and an invite link; a resident signs up through it', async ({ page, browser }) => {
  await login(page, ADMIN.email, ADMIN.password);
  await expect(page).toHaveURL(/\/director$/);
  await page.goto('/director/orgs');
  await page.getByTestId('org-add').click();
  await page.getByTestId('org-name-input').fill(ORG);
  await page.getByTestId('org-create').click();
  await expect(page.getByTestId('org-detail')).toContainText(ORG);
  await page.getByTestId('link-add').click();
  await page.getByTestId('link-label').fill('Residents');
  await page.getByTestId('link-save').click();
  const link = page.getByTestId('invite-link').first();
  await expect(link).toContainText('Dreamer view');
  inviteUrl = await link.getByTestId('link-url').inputValue();
  expect(inviteUrl).toContain('/join/');

  const ctx = await browser.newContext();
  const visitor = await ctx.newPage();
  await visitor.goto(new URL(inviteUrl).pathname);
  await expect(visitor.getByTestId('join-intro')).toContainText(ORG);
  await visitor.fill('#join-name', RESIDENT.name);
  await visitor.fill('#join-email', RESIDENT.email);
  await visitor.fill('#join-password', RESIDENT.password);
  await visitor.getByTestId('join-submit').click();
  await expect(visitor).toHaveURL(/\/home$/);
  await expect(visitor.getByTestId('home-greeting')).toContainText('Rosa');
  await expect(visitor.getByTestId('home-dream')).toHaveCount(4);
  await ctx.close();

  // She shows up in the org, and nowhere in the sample data.
  await page.reload();
  await expect(page.getByTestId('org-detail')).toContainText(RESIDENT.name);
  await expect(page.getByTestId('invite-link').first()).toContainText('1 sign-up');
});

test('pausing a link closes it; the director enables the coach view and the person switches', async ({ page, browser }) => {
  await login(page, ADMIN.email, ADMIN.password);
  await page.goto('/director/orgs');
  await page.getByTestId('org-card').filter({ hasText: ORG }).click();
  await page.getByTestId('link-toggle').first().click();
  await expect(page.getByTestId('link-status').first()).toHaveText('Paused');
  const ctx = await browser.newContext();
  const visitor = await ctx.newPage();
  await visitor.goto(new URL(inviteUrl).pathname);
  await expect(visitor.getByTestId('join-closed')).toBeVisible();
  await ctx.close();

  await page.goto('/director/people');
  await page.getByTestId('people-search').fill(RESIDENT.email);
  await page.getByTestId('person-edit').click();
  await page.getByTestId('person-view-coach').locator('input').check();
  await page.getByTestId('person-save').click();
  await expect(page.getByTestId('person-row')).toContainText('Coach');

  const ctx2 = await browser.newContext();
  const rosa = await ctx2.newPage();
  await login(rosa, RESIDENT.email, RESIDENT.password);
  await expect(rosa).toHaveURL(/\/home$/);
  await rosa.getByTestId('user-menu').click();
  await rosa.getByTestId('switch-view-coach').click();
  await expect(rosa).toHaveURL(/\/coach$/);
  await expect(rosa.getByText('My dreamers').first()).toBeVisible();
  await ctx2.close();
});

test('a director builds and sends a survey; the dreamer answers; results appear', async ({ page, browser }) => {
  await login(page, ADMIN.email, ADMIN.password);
  await page.goto('/director/surveys');
  await page.getByTestId('survey-new').click();
  await page.getByTestId('survey-title').fill('Welcome survey');
  await page.getByTestId('question-prompt').first().fill('How welcome do you feel?');
  await page.getByTestId('question-add').click();
  const q2 = page.getByTestId('survey-question').nth(1);
  await q2.getByTestId('question-prompt').fill('Best time to meet?');
  await q2.getByTestId('question-type').selectOption('single_choice');
  await q2.getByTestId('question-option').nth(0).fill('Morning');
  await q2.getByTestId('question-option').nth(1).fill('Evening');
  await page.getByTestId('survey-send-open').click();
  await expect(page.getByTestId('send-count')).toContainText(/will find/);
  await page.getByTestId('survey-send').click();
  await expect(page.getByTestId('survey-results')).toContainText('Welcome survey');

  const ctx = await browser.newContext();
  const rosa = await ctx.newPage();
  await login(rosa, RESIDENT.email, RESIDENT.password);
  await rosa.getByTestId('survey-pill').click();
  await rosa.getByTestId('my-survey').click();
  const first = rosa.getByTestId('answer-question').first();
  await first.getByRole('radio', { name: '9' }).click();
  await rosa.getByTestId('answer-question').nth(1).getByRole('radio', { name: 'Evening' }).click();
  await rosa.getByTestId('answer-submit').click();
  await expect(rosa.getByTestId('my-survey-done')).toBeVisible();
  await expect(rosa.getByTestId('survey-pill')).toHaveCount(0);
  await ctx.close();

  await page.reload();
  const results = page.getByTestId('question-result');
  await expect(results.first()).toContainText('9');
  await expect(results.nth(1)).toContainText('Evening');
  await expect(page.getByTestId('survey-results')).toContainText('100% response rate');
});
