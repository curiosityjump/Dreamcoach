/**
 * The dreamer's list and the staff tab after owner decisions #179–#181: both say "Intention items" (never actions),
 * and every row is the coaching session's row: mark, words, timeline chip and the updates to the right, each kept
 * whole on a line, the most recent bold. Old /actions links still arrive. Sam (coached by the Director) is used here
 * with words of this spec's own.
 */
import { test, expect, type Page, type BrowserContext, type Locator } from '@playwright/test';
import { laterOnCreditDialog } from './creditDialog';

async function login(page: Page, email: string) {
  await laterOnCreditDialog(page);
  await page.goto('/login');
  await page.fill('#email', email);
  await page.fill('#password', 'dream2026');
  await page.click('button[type=submit]');
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
}

async function api<T = any>(ctx: BrowserContext, method: 'get' | 'post' | 'patch' | 'delete', path: string, data?: unknown): Promise<T> {
  const r = await ctx.request.fetch(`/api${path}`, { method, data });
  expect(r.ok(), `${method} ${path} → ${r.status()}`).toBeTruthy();
  return (await r.json()) as T;
}

const WALK = 'Walk to the river before work';
const COMPOSED = 'Ask the library about the evening class';
const U1 = 'Went twice, both cold mornings';
const U2 = 'Missed Monday, rain';
const U3 = 'Back on it, three times this week';

const weight = (l: Locator) => l.evaluate((el) => Number(getComputedStyle(el).fontWeight));
const noActionWords = (text: string, where: string) => {
  expect(text.toLowerCase(), where).not.toMatch(/\bactions?\b/);
  expect(text.toLowerCase(), where).not.toContain('set aside');
};

test.describe.configure({ mode: 'serial' });

let samId: number;

test('the dreamer’s Intention items: one name everywhere, updates to the right of each item, the newest bold', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await login(page, 'sam@dreamcoach.demo');
  await api(ctx, 'post', '/dreamers/me/actions', { title: WALK, category: 'energy' });

  // An old link arrives at the new page, named in the bar as Intention items.
  await page.goto('/actions');
  await expect(page).toHaveURL(/\/intentions$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Intention items');
  await expect(page.getByRole('navigation').getByRole('link', { name: 'Intention items' }).first()).toBeVisible();

  // Added from the composer: the same row as in a session.
  await page.getByTestId('actions-composer').getByTestId('action-title-input').fill(COMPOSED);
  await page.getByTestId('actions-composer').getByTestId('add-action').click();
  const composed = page.getByTestId('intention').filter({ hasText: COMPOSED });
  await expect(composed).toBeVisible();
  await expect(composed).toHaveAttribute('data-status', 'active');
  await expect(composed.getByTestId('intention-toggle')).toHaveText('+');

  // Updates: Enter saves one; Shift + Enter saves and opens the next; Enter saves the last.
  const walk = page.getByTestId('intention').filter({ hasText: WALK });
  await expect(walk.locator('.int-ctx')).toContainText('Energy');
  await walk.getByTestId('intention-add-update').click();
  await walk.getByTestId('intention-update-input').fill(U1);
  await walk.getByTestId('intention-update-input').press('Enter');
  await expect(walk.getByTestId('intention-update')).toHaveCount(1);
  await expect(walk.getByTestId('intention-update-input')).toHaveCount(0);
  await walk.getByTestId('intention-add-update').click();
  await walk.getByTestId('intention-update-input').fill(U2);
  await walk.getByTestId('intention-update-input').press('Shift+Enter');
  await expect(walk.getByTestId('intention-update')).toHaveCount(2);
  await expect(walk.getByTestId('intention-update-input')).toBeFocused();
  await walk.getByTestId('intention-update-input').fill(U3);
  await walk.getByTestId('intention-update-input').press('Enter');
  await expect(walk.getByTestId('intention-update')).toHaveCount(3);
  await expect(walk.getByTestId('intention-update-text')).toHaveText([U1, U2, U3]);

  // The newest is bold, the ones before are not.
  const updates = walk.getByTestId('intention-update');
  await expect(updates.nth(2)).toHaveAttribute('data-latest', 'true');
  expect(await weight(updates.nth(2).getByTestId('intention-update-text'))).toBeGreaterThanOrEqual(600);
  expect(await weight(updates.nth(1).getByTestId('intention-update-text'))).toBeLessThan(600);
  // To the right of the title, on its line, each one whole.
  const title = await walk.getByTestId('intention-title').boundingBox();
  const first = await updates.first().boundingBox();
  expect(first!.x).toBeGreaterThan(title!.x + title!.width - 1);
  expect(Math.abs(first!.y - title!.y)).toBeLessThan(12);
  for (let i = 0; i < 3; i += 1) expect(await updates.nth(i).getByTestId('intention-update-text').evaluate((el) => el.getClientRects().length)).toBe(1);

  noActionWords(await page.locator('main').innerText(), '/intentions');

  // − with one click: it leaves Active, says so calmly, and is found under Inactive, dimmed, with its updates.
  await walk.getByTestId('intention-toggle').click();
  await expect(page.getByTestId('action-group-active').getByTestId('intention').filter({ hasText: WALK })).toHaveCount(0);
  await expect(page.locator('.toast').filter({ hasText: /inactive/i }).first()).toBeVisible();
  await page.getByTestId('actions-tab-archived').click();
  const inactive = page.getByTestId('intention').filter({ hasText: WALK });
  await expect(inactive).toHaveAttribute('data-status', 'archived');
  await expect(inactive.getByTestId('intention-toggle')).toHaveText('−');
  await expect(inactive.getByTestId('intention-update')).toHaveCount(3);
  noActionWords(await page.locator('main').innerText(), '/intentions, Inactive');
  // Back to + from its menu.
  await inactive.getByTestId('action-menu').click();
  await page.getByTestId('action-restore').click();
  await page.getByTestId('actions-tab-active').click();
  await expect(page.getByTestId('intention').filter({ hasText: WALK })).toHaveAttribute('data-status', 'active');

  // Done from the row's check; it is shown with ✓ under Done.
  await page.getByTestId('intention').filter({ hasText: COMPOSED }).getByTestId('intention-done').click();
  await page.getByTestId('actions-tab-completed').click();
  await expect(page.getByTestId('intention').filter({ hasText: COMPOSED }).getByTestId('intention-toggle')).toHaveText('✓');

  // Home says the same.
  await page.goto('/home');
  noActionWords(await page.getByTestId('home-actions').innerText(), 'Home');
  await expect(page.getByTestId('home-actions').getByTestId('intention').filter({ hasText: WALK }).getByTestId('intention-update').last()).toHaveAttribute('data-latest', 'true');
  await ctx.close();
});

test('the staff tab is Intention items too, with the same rows; the coach adds an update that reads as the newest', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await login(page, 'director@dreamcoach.demo');
  const dash = await api(ctx, 'get', '/coach/dashboard');
  samId = dash.dreamers.find((c: any) => c.dreamer.name === 'Sam Whitaker').dreamer.id;

  // The old tab address opens the new tab.
  await page.goto(`/dreamers/${samId}/actions`);
  await expect(page.getByTestId('staff-tab-intentions')).toHaveText('Intention items');
  await expect(page.getByTestId('staff-tab-intentions')).toHaveAttribute('aria-current', 'page');
  const walk = page.getByTestId('intention').filter({ hasText: WALK });
  await expect(walk.getByTestId('intention-update')).toHaveCount(3);
  await expect(walk.getByTestId('intention-update').last()).toHaveAttribute('data-latest', 'true');
  // No privacy wording for staff, and no word "action".
  const text = await page.locator('main').innerText();
  noActionWords(text, 'staff tab');
  expect(text.toLowerCase()).not.toContain('private');

  await walk.getByTestId('intention-add-update').click();
  await walk.getByTestId('intention-update-input').fill('Talked it through: mornings suit best');
  await walk.getByTestId('intention-update-input').press('Enter');
  await expect(walk.getByTestId('intention-update')).toHaveCount(4);
  await expect(walk.getByTestId('intention-update').last()).toHaveAttribute('data-latest', 'true');
  await expect(walk.getByTestId('intention-update').nth(2)).not.toHaveAttribute('data-latest', 'true');
  // The coach did not write the item, so its words are not theirs to change or remove.
  await walk.getByTestId('action-menu').click();
  await expect(page.getByTestId('action-delete')).toHaveCount(0);
  await page.keyboard.press('Escape');

  for (const tab of ['', '/sessions']) {
    await page.goto(`/dreamers/${samId}${tab}`);
    await page.waitForLoadState('networkidle');
    noActionWords(await page.locator('main').innerText(), `staff ${tab || 'overview'}`);
  }
  await ctx.close();
});

test('on a phone the list stacks: no sideways scroll, and each short update stays on one line', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await login(page, 'sam@dreamcoach.demo');
  await page.goto('/intentions');
  const walk = page.getByTestId('intention').filter({ hasText: WALK });
  await expect(walk.getByTestId('intention-update')).toHaveCount(4);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  // Each update is whole on one line, unless it alone is wider than the line (then it takes the line).
  const lines = await walk.getByTestId('intention-update').evaluateAll((els) => els.map((el) => {
    const flow = el.closest('.int-flow') as HTMLElement;
    const text = el.querySelector('[data-testid="intention-update-text"]')!;
    return { rects: text.getClientRects().length, full: el.getBoundingClientRect().width >= flow.clientWidth - 24 };
  }));
  expect(lines.length).toBe(4);
  for (const l of lines) expect(l.rects === 1 || l.full, JSON.stringify(l)).toBe(true);
  expect(lines.filter((l) => l.rects === 1).length).toBeGreaterThanOrEqual(2);
  // The bar names the page whole.
  const label = page.getByTestId('mobile-nav').locator('a.active > span:not(.sr-only)');
  await expect(label).toHaveText('Intentions');
  expect(await label.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  // On touch the "→ update" button is always there.
  await expect(walk.getByTestId('intention-add-update')).toBeVisible();
  await ctx.close();
});

test('the dreamer’s top bar fits whole at 1280px; Home and the Director’s pages never say "action"', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  // Alicia has Dream Credits too, so hers is the fullest dreamer bar.
  await login(page, 'alicia@dreamcoach.demo');
  await page.goto('/home');
  await expect(page.getByTestId('home-recent')).toBeVisible();
  const nav = page.locator('nav.nav');
  await expect(nav.getByRole('link', { name: 'Intention items' })).toBeVisible();
  for (const width of [1280, 1100, 1024]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await nav.evaluate((el) => el.scrollWidth - el.clientWidth), `nav at ${width}px`).toBeLessThanOrEqual(0);
  }
  await page.waitForLoadState('networkidle');
  noActionWords(await page.locator('main').innerText(), 'Home');
  await ctx.close();

  const dctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const dpage = await dctx.newPage();
  await login(dpage, 'director@dreamcoach.demo');
  const labels = () => dpage.locator('main [aria-label]').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? '').join('\n'));
  await dpage.goto('/director');
  await expect(dpage.getByTestId('director-chart-actions')).toBeVisible();
  await dpage.waitForLoadState('networkidle');
  const overview = await dpage.locator('main').innerText();
  noActionWords(overview, '/director');
  expect(overview).toMatch(/intention items? older than 30 days/);
  noActionWords(await labels(), '/director labels');
  const coachId = await dpage.getByTestId('director-coach-row').first().evaluate((el) => el.querySelector('a')!.getAttribute('href')!.split('/').pop());
  await dpage.goto(`/director/coaches/${coachId}`);
  await dpage.waitForLoadState('networkidle');
  noActionWords(await dpage.locator('main').innerText(), '/director/coaches/:id');
  noActionWords(await labels(), '/director/coaches/:id labels');
  await dctx.close();
});
