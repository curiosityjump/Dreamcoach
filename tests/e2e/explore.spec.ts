/**
 * Explore, in a browser, on the sample data: a Director runs an analysis, sorts and saves it, reopens the saved view,
 * and goes from an Ask the data answer to the same look-up with "Open in Explore" (DC_AI_FAKE=1: the server's
 * rule-based stand-in for the model, see playwright.config.ts; no AI service is called).
 */
import { test, expect, type Browser, type Page } from '@playwright/test';
import { laterOnCreditDialog } from './creditDialog';

async function signedIn(browser: Browser, who: string): Promise<Page> {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  await laterOnCreditDialog(page);
  await page.goto('/demo');
  await page.getByTestId(`demo-${who}@dreamcoach.demo`).click();
  await page.click('button[type=submit]');
  await page.waitForURL((u) => !u.pathname.startsWith('/demo') && !u.pathname.startsWith('/login'));
  return page;
}

test('a Director runs an analysis, sorts the table, saves the view and opens it again', async ({ browser }) => {
  const page = await signedIn(browser, 'director');
  await page.getByTestId('explore-link').click();
  await expect(page).toHaveURL(/\/director\/explore$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Explore' })).toBeVisible();
  await expect(page.getByTestId('explore-intro')).toBeVisible();

  // Compare coaches on commitment, change from first to latest.
  await page.getByTestId('explore-pick-compare_cohorts').click();
  await expect(page.getByTestId('explore-result')).toBeVisible();
  const form = page.getByTestId('explore-form');
  await form.getByTestId('explore-field-measure').selectOption('commitment');
  await form.getByTestId('explore-field-by').getByRole('button', { name: 'Coaches' }).click();
  await form.getByTestId('explore-field-mode').getByRole('button', { name: 'Change, first to latest' }).click();
  await expect(page.getByTestId('explore-changed')).toBeVisible();
  await page.getByTestId('explore-run').click();
  await expect(page).toHaveURL(/a=compare_cohorts&in=/);
  const result = page.getByTestId('explore-result');
  await expect(result).toContainText('Commitment');
  const table = result.getByTestId('explore-table');
  await expect(table).toContainText('Maya Thompson');
  expect(await table.locator('tbody tr').count()).toBeGreaterThan(1);

  // Sorting by the first column: A to Z, then Z to A.
  const names = async () => (await table.locator('tbody th').allTextContents()).filter((n) => !/^(All|Everyone|Average)/.test(n));
  await table.getByTestId('explore-sort').first().click();
  await expect(table.locator('thead th').first()).toHaveAttribute('aria-sort', 'ascending');
  const az = await names();
  expect(az).toEqual([...az].sort((a, b) => a.localeCompare(b)));
  await table.getByTestId('explore-sort').first().click();
  await expect(table.locator('thead th').first()).toHaveAttribute('aria-sort', 'descending');
  expect(await names()).toEqual([...az].reverse());

  // "How this was worked out" is there, as in an Ask the data answer.
  await result.getByTestId('explore-how').locator('summary').click();
  await expect(result.getByTestId('explore-how')).toContainText('No AI was involved');

  // Save it, go elsewhere, and open it again from the list.
  const shownUrl = page.url();
  await result.getByTestId('explore-save').click();
  await page.getByTestId('explore-view-name').fill('Coaches on commitment');
  await page.getByTestId('explore-view-save').click();
  const saved = page.getByTestId('explore-view').filter({ hasText: 'Coaches on commitment' });
  await expect(saved).toBeVisible();
  await expect(page.getByTestId('explore-open-view')).toContainText('Coaches on commitment');
  await page.getByTestId('explore-pick-projects_overview').click();
  await expect(page.getByTestId('explore-result')).toContainText('Team projects');
  await saved.click();
  await expect(page).toHaveURL(new RegExp(`${new URL(shownUrl).search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}&v=\\d+$`));
  await expect(page.getByTestId('explore-table')).toContainText('Maya Thompson');
  await expect(page.getByTestId('explore-field-measure')).toHaveValue('commitment');

  // The back button goes to the previous analysis.
  await page.goBack();
  await expect(page.getByTestId('explore-result')).toContainText('Team projects');
  await page.goForward();
  await expect(page.getByTestId('explore-result')).toContainText('Commitment');

  // Remove it again, so the next run of this test starts clean.
  await page.getByRole('button', { name: 'Remove Coaches on commitment' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByTestId('explore-view').filter({ hasText: 'Coaches on commitment' })).toHaveCount(0);
  await page.context().close();
});

test('from an Ask the data answer, "Open in Explore" shows the same look-up with the same figures', async ({ browser }) => {
  const page = await signedIn(browser, 'director');
  await page.goto('/director/insights');
  await page.getByTestId('ask-acknowledge').click(); // a new browser context: the notice shows first
  await page.getByTestId('ask-input').fill('Who improved the most in commitment?');
  await page.getByTestId('ask-send').click();
  const answer = page.getByTestId('ask-result').first();
  await expect(answer).toBeVisible();
  const title = (await answer.locator('.ask-result-title').textContent())!.trim();
  const askRows = (await answer.getByTestId('ask-table').locator('tbody tr').allTextContents()).map((t) => t.replace(/\s+/g, ' ').trim());
  // Explore opens in a new tab: the conversation lives only on this page, and must still be there afterwards.
  const [tab] = await Promise.all([page.context().waitForEvent('page'), answer.getByTestId('ask-open-explore').click()]);
  await expect(page).toHaveURL(/\/director\/insights$/);
  await expect(page.getByTestId('ask-result')).toHaveCount(1);
  await expect(page.getByTestId('ask-result').first()).toContainText(title);

  await expect(tab).toHaveURL(/\/director\/explore\?a=measure_change&in=/);
  const result = tab.getByTestId('explore-result');
  await expect(result.getByRole('heading', { name: title })).toBeVisible();
  const exploreRows = (await result.getByTestId('explore-table').locator('tbody tr').allTextContents()).map((t) => t.replace(/\s+/g, ' ').trim());
  expect(exploreRows).toEqual(askRows);
  // The form shows the settings the AI used, and the notes read as words for a person.
  await expect(tab.getByTestId('explore-field-measure')).toHaveValue('commitment');
  await expect(tab.getByTestId('explore-field-include_people').locator('input')).toBeChecked();
  const notes = (await result.locator('.ask-caveats, .ask-how').allTextContents()).join(' ');
  expect(notes).not.toMatch(/\b(catalog|pass|yourself|quote|repeat|[Ss]ay)\b|\b[a-z]+_[a-z_]+\b/);
  await page.context().close();
});

test('choosing an analysis that needs a choice never shows the previous analysis’s result', async ({ browser }) => {
  const page = await signedIn(browser, 'director');
  await page.goto('/director/explore');
  await page.getByTestId('explore-pick-compare_cohorts').click();
  await expect(page.getByTestId('explore-result')).toContainText('CARE average');
  await page.getByTestId('explore-pick-person_overview').click();
  await expect(page.getByTestId('explore-form')).toContainText('One dreamer at a glance');
  await expect(page.getByTestId('explore-result')).toHaveCount(0);
  await expect(page.getByTestId('explore-save')).toHaveCount(0);
  // "Show results" without a dreamer says what is missing; with one, that dreamer's result appears.
  await page.getByTestId('explore-run').click();
  await expect(page.getByTestId('explore-needs')).toContainText('Dreamer');
  await page.getByTestId('explore-field-dreamer_id').selectOption({ index: 1 });
  await page.getByTestId('explore-run').click();
  await expect(page.getByTestId('explore-result')).toBeVisible();
  await expect(page.getByTestId('explore-result')).not.toContainText('CARE average by');

  // A group's ratings: choosing another group clears the first group's session.
  await page.getByTestId('explore-pick-group_session_feedback').click();
  await expect(page.getByTestId('explore-result')).toHaveCount(0);
  const group = page.getByTestId('explore-field-group_id');
  await group.selectOption({ label: 'Dream Accelerator: Winter cohort' });
  await page.getByTestId('explore-field-session_id').selectOption({ index: 1 });
  await group.selectOption({ label: 'Thursday Dream Circle' });
  await expect(page.getByTestId('explore-field-session_id')).toHaveValue('');
  await page.getByTestId('explore-run').click();
  await expect(page.getByTestId('explore-result')).toBeVisible();
  await expect(page.getByTestId('explore-error')).toHaveCount(0);
  await page.context().close();
});

test('a coach cannot open Explore', async ({ browser }) => {
  const page = await signedIn(browser, 'maya');
  await page.goto('/director/explore');
  await expect(page.getByTestId('explore-page')).toHaveCount(0);
  await expect(page.getByTestId('explore-form')).toHaveCount(0);
  await page.context().close();
});
