/**
 * Things a review found on a phone: Only-me dreams that looked lost after signing in again, the "10 of 11" count,
 * the Sharing filter, the More button at 320px, and removing a dream that has history.
 */
import { test, expect, type Browser, type Page } from '@playwright/test';
import { laterOnCreditDialog } from './creditDialog';

async function signedIn(browser: Browser, who: string, width: number, height: number): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await laterOnCreditDialog(page);
  await page.goto('/demo');
  await page.getByTestId(`demo-${who}@dreamcoach.demo`).click();
  await page.click('button[type=submit]');
  await page.waitForURL((u) => !u.pathname.startsWith('/demo') && !u.pathname.startsWith('/login'));
  return page;
}

test('after a fresh sign-in the Dream Journal says what is not on screen, and the Sharing filter is there', async ({ browser }) => {
  const page = await signedIn(browser, 'alicia', 390, 844);
  await page.goto('/dreams');
  await expect(page.getByTestId('dream-card').first()).toBeVisible();
  // Only-me dreams are hidden until "Show private": the page says so instead of looking as if one was lost.
  await expect(page.getByTestId('dreams-hidden-line')).toContainText('Only me are hidden on this screen');
  // Dreams that were let go are left out of the default view, and the count line explains itself.
  await expect(page.getByTestId('dream-letgo-hidden')).toContainText('you let go');
  await page.getByTestId('dream-filters-open').click();
  const sharing = page.getByTestId('dream-filters-dialog').getByTestId('dream-filter-sharing');
  await expect(sharing).toBeVisible();
  // Choosing "Only me" while private entries are hidden asks for the password, then applies the filter.
  await sharing.selectOption('private');
  await page.locator('input[type=password]').fill('dream2026');
  await page.locator('input[type=password]').press('Enter');
  // Only Only-me dreams are left (other specs may have added one of their own to this shared database).
  const seeded = page.getByTestId('dream-card').filter({ hasText: 'Start my own events business' });
  await expect(seeded).toHaveCount(1);
  await expect(page.getByTestId('dream-card').filter({ hasText: 'Run a full marathon' })).toHaveCount(0);
  const shown = await page.getByTestId('dream-card').count();
  await expect(page.getByTestId('dream-card').getByTestId('dream-chip-private')).toHaveCount(shown);
  await expect(page.getByTestId('dreams-hidden-line')).toHaveCount(0);
  await page.context().close();
});

test('removing a dream that has history offers "Let go" straight away, without a failed attempt', async ({ browser }) => {
  const page = await signedIn(browser, 'alicia', 390, 844);
  let deletes = 0;
  page.on('request', (r) => { if (r.method() === 'DELETE') deletes++; });
  await page.goto('/dreams');
  const card = page.getByTestId('dream-card').filter({ hasText: 'Run a full marathon' });
  await card.getByTestId('dream-menu').click();
  await page.getByTestId('dream-menu-remove').click();
  await expect(page.getByTestId('dream-remove-error')).toContainText('already has history');
  await expect(page.getByTestId('dream-remove-letgo')).toBeVisible();
  await expect(page.getByTestId('dream-remove-confirm')).toHaveCount(0);
  expect(deletes).toBe(0);
  await page.context().close();
});

test('at 320px wide every dream card keeps its More button on screen, and a dream’s journal fits', async ({ browser }) => {
  const page = await signedIn(browser, 'marcus', 320, 568);
  await page.goto('/dreams');
  await expect(page.getByTestId('dream-card').first()).toBeVisible();
  const edges = await page.getByTestId('dream-menu').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().right));
  expect(edges.length).toBeGreaterThan(0);
  for (const right of edges) expect(right).toBeLessThanOrEqual(320);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.getByTestId('dream-card-link').first().click();
  // The editor opens over the list and fits too; its link leads to the dream's journal.
  await expect(page.getByRole('dialog', { name: 'Edit dream' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.getByTestId('dream-editor-page-link').click();
  await expect(page.getByTestId('dream-journal')).toBeVisible();
  const tabs = await page.locator('.dd-composer .segmented button, .dd-stream-filter .segmented button').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().right));
  for (const right of tabs) expect(right).toBeLessThanOrEqual(320);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.context().close();
});
