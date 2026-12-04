/**
 * Orgs, invite links, views and surveys, end to end as a real (non-demo) account that holds the Admin and
 * Director views: sign in from the main page, switch to Admin to create an org and its invite link, a resident signs up through it,
 * the Director pauses the link, enables another view for the resident, and runs a survey.
 */
import { test, expect, type Page } from '@playwright/test';
import { laterOnCreditDialog } from './creditDialog';

const ADMIN = { email: 'admin@example.org', password: 'admin-pass-2026' };
const ORG = `Union at 16th ${Date.now() % 10000}`;
const RESIDENT = { name: 'Rosa Diaz', email: `rosa${Date.now()}@example.org`, password: 'a-good-password' };
let inviteUrl = '';

async function login(page: Page, email: string, password: string) {
  await laterOnCreditDialog(page);
  await page.goto('/login');
  await page.fill('#email', email);
  await page.fill('#password', password);
  await page.click('button[type=submit]');
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
}

test.describe.configure({ mode: 'serial' });

test('the main sign-in page is clean, with a quiet "See the demo" link to the sample accounts', async ({ page }) => {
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

test('an admin creates an org and an invite link; a resident signs up through it', async ({ page, browser }) => {
  await login(page, ADMIN.email, ADMIN.password);
  await expect(page).toHaveURL(/\/director$/);
  // In the Director view the org controls are there but switched off, with the reason.
  await page.goto('/director/orgs');
  await expect(page.getByTestId('org-add')).toBeDisabled();
  await expect(page.getByTestId('orgs-admin-only')).toContainText('Only an Admin can create, rename or archive orgs');
  // Creating an org is platform work: the Admin view, one tap away in the account menu.
  await page.getByTestId('user-menu').click();
  await page.getByTestId('switch-view-admin').click();
  await expect(page).toHaveURL(/\/admin\/orgs$/);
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
  // A new dreamer starts with an empty Dream Journal (no placeholder dreams to overwrite).
  await expect(visitor.getByTestId('home-dream')).toHaveCount(0);
  await expect(visitor.getByTestId('home-dreams')).toContainText('Add your first dream to your Dream Journal.');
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
  await page.getByTestId('question-add').click();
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
  await expect(rosa.getByTestId('answer-progress')).toContainText('2 of 2 answered');
  await rosa.getByTestId('answer-submit').click();
  await expect(rosa.getByTestId('survey-thanks')).toBeVisible();
  await rosa.goto('/surveys');
  await expect(rosa.getByTestId('my-survey-done')).toBeVisible();
  await expect(rosa.getByTestId('survey-pill')).toHaveCount(0);
  await ctx.close();

  await page.reload();
  const results = page.getByTestId('question-result');
  await expect(results.first()).toContainText('9');
  await expect(results.nth(1)).toContainText('Evening');
  await expect(page.getByTestId('survey-results')).toContainText('100% response rate');
});

test('template, conditional question, one-at-a-time answering with a saved draft, and compared results', async ({ page, browser }) => {
  // Sample-data director: three orgs to compare.
  await login(page, 'director@dreamcoach.demo', 'dream2026');
  await page.goto('/director/surveys/new');
  await page.getByTestId('survey-template').filter({ hasText: 'New member welcome' }).click();
  await expect(page.getByTestId('survey-question')).toHaveCount(8);
  // The live preview follows the rule: the follow-up appears only after answering Yes.
  const preview = page.getByTestId('survey-preview');
  await expect(preview).not.toContainText('What was most helpful');
  await preview.getByRole('radio', { name: 'Yes' }).click();
  await expect(preview).toContainText('What was most helpful');
  await page.getByText('One question at a time').click();
  await page.getByText('People can change their answers').click();
  await page.getByTestId('survey-send-open').click();
  await page.getByTestId('survey-send').click();
  await expect(page.getByTestId('survey-results')).toContainText('Welcome! A few questions');
  const surveyUrl = page.url();

  const ctx = await browser.newContext();
  const alicia = await ctx.newPage();
  await login(alicia, 'alicia@dreamcoach.demo', 'dream2026');
  await alicia.getByTestId('survey-prompt').click();
  // Step 1 is optional; step 2 (required) refuses to advance unanswered.
  await alicia.getByTestId('answer-next').click();
  await alicia.getByTestId('answer-next').click();
  await expect(alicia.getByText('This one needs an answer.')).toBeVisible();
  await alicia.getByRole('radio', { name: 'No', exact: true }).click();
  await alicia.getByTestId('answer-next').click();
  // "No" skips the follow-up: next is the meeting-time question. Leave and come back: the draft is kept.
  await expect(alicia.getByTestId('answer-question')).toContainText('best time to meet');
  await expect(alicia.getByTestId('answer-progress')).toContainText('saved');
  await alicia.goto('/surveys');
  await expect(alicia.getByTestId('my-survey').first()).toContainText('Continue');
  await alicia.getByTestId('my-survey').first().click();
  await expect(alicia.getByTestId('answer-progress')).toContainText('1 of');
  await alicia.getByTestId('answer-next').click();
  await alicia.getByTestId('answer-next').click();
  await alicia.getByLabel('Other answer').fill('Weekends');
  await alicia.getByTestId('answer-next').click();
  await alicia.getByRole('radio', { name: '8', exact: true }).click();
  await alicia.getByTestId('answer-next').click();
  await alicia.getByTestId('answer-submit').click();
  await expect(alicia.getByTestId('survey-thanks')).toBeVisible();
  // She may change her answers afterwards.
  await alicia.goto('/surveys');
  await alicia.getByTestId('my-survey-done').first().click();
  await expect(alicia.getByTestId('answer-edit')).toBeVisible();
  await ctx.close();

  await page.goto(surveyUrl);
  await expect(page.getByTestId('survey-results')).toContainText('Weekends');
  await page.getByTestId('results-compare').check();
  await expect(page.getByTestId('result-groups').first()).toContainText('Oakwood Commons');
  await page.getByTestId('results-tab-responses').click();
  await expect(page.getByTestId('responses-table')).toContainText('Alicia Moreno');
});

test('comparing surveys: shared questions side by side, with a matched group', async ({ page }) => {
  await login(page, 'director@dreamcoach.demo', 'dream2026');
  await page.goto('/director/surveys');
  await page.getByTestId('compare-start').click();
  await page.getByTestId('compare-pick').filter({ hasText: 'Start of program survey' }).click();
  await page.getByTestId('compare-pick').filter({ hasText: 'Mid-program survey' }).click();
  await page.getByTestId('compare-go').click();
  await expect(page.getByTestId('survey-compare')).toBeVisible();
  await expect(page.getByTestId('compare-question')).toHaveCount(3);
  await expect(page.getByTestId('compare-question').first()).toContainText('How confident are you');
  await expect(page.getByTestId('compare-change').first()).toContainText('+');
  await expect(page.getByTestId('compare-question').nth(1)).toContainText('Strongly agree');
  await page.getByTestId('compare-matched').check();
  await expect(page.getByTestId('compare-legend')).toContainText('in the matched group');
});
