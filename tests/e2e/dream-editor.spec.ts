/**
 * Clicking a dream anywhere opens its editor over the page you are on (owner decision #176): the address stays the
 * same, Escape closes and gives focus back, saving refreshes the page underneath, and the dream's own page is one
 * link away. Works on Tamsin's dreams, which other specs leave alone; a seeded title that is changed is put back.
 */
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { laterOnCreditDialog } from './creditDialog';

const PASSWORD = 'dream2026';

async function signedIn(browser: Browser, who: string): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await laterOnCreditDialog(page);
  await page.goto('/login');
  await page.fill('#email', `${who}@dreamcoach.demo`);
  await page.fill('#password', PASSWORD);
  await page.click('button[type=submit]');
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
  return page;
}
async function api<T = any>(ctx: BrowserContext, method: 'get' | 'post' | 'patch' | 'delete', path: string, data?: unknown): Promise<T> {
  const r = await ctx.request.fetch(`/api${path}`, { method, data });
  expect(r.ok(), `${method} ${path} → ${r.status()}`).toBeTruthy();
  return (await r.json()) as T;
}
const editor = (page: Page) => page.getByRole('dialog', { name: 'Edit dream' });
const path = (page: Page) => new URL(page.url()).pathname;

test.describe.configure({ mode: 'serial' });

test('dreamer: a dream opens its editor over Intention items, Home and the Dream Journal; saving updates the page', async ({ browser }) => {
  const page = await signedIn(browser, 'tamsin');
  const ctx = page.context();
  const dream = await api(ctx, 'post', '/dreamers/me/dreams', { title: 'Plant a lemon tree', horizon: 'during_program' });
  await api(ctx, 'post', '/dreamers/me/actions', { title: 'Find a sunny corner for the lemon tree', dreamId: dream.id });

  // Intention items: the dream tag on an item.
  await page.goto('/intentions');
  const row = page.getByTestId('intention').filter({ hasText: 'Find a sunny corner for the lemon tree' });
  await row.getByTestId('action-dream-link').click();
  await expect(editor(page)).toBeVisible();
  expect(path(page)).toBe('/intentions');
  await expect(page.getByTestId('dream-form-title')).toHaveValue('Plant a lemon tree');
  await page.getByTestId('dream-form-title').fill('Plant two lemon trees');
  await page.getByTestId('dream-form-save').click();
  await expect(editor(page)).toBeHidden();
  expect(path(page)).toBe('/intentions');
  await expect(row.getByTestId('action-dream-link')).toHaveText('Plant two lemon trees');
  // Focus comes back to the tag that opened the dialog.
  await expect(row.getByTestId('action-dream-link')).toBeFocused();

  // Home: a dream row opens the editor; Escape closes it and focus returns. Enter on the title works too.
  await page.goto('/home');
  const first = page.getByTestId('home-dream-open').first();
  await first.click();
  await expect(editor(page)).toBeVisible();
  expect(path(page)).toBe('/home');
  await page.keyboard.press('Escape');
  await expect(editor(page)).toBeHidden();
  await expect(first).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(editor(page)).toBeVisible();
  await page.keyboard.press('Escape');

  // Dream Journal: the card's title opens the editor; the dream's own journal page is one link away.
  await page.goto('/dreams');
  const card = page.locator('[data-testid="dream-card"]', { hasText: 'Plant two lemon trees' });
  await card.getByTestId('dream-card-link').click();
  await expect(editor(page)).toBeVisible();
  expect(path(page)).toBe('/dreams');
  await page.getByTestId('dream-form-why').fill('Lemons on the balcony every winter.');
  await page.getByTestId('dream-form-save').click();
  await expect(editor(page)).toBeHidden();
  await expect(card).toContainText('Lemons on the balcony every winter.');
  await card.getByTestId('dream-card-link').click();
  await page.getByTestId('dream-editor-page-link').click();
  await expect(page).toHaveURL(new RegExp(`/dreams/${dream.id}$`));
  await expect(page.getByTestId('dream-detail')).toBeVisible();
  await expect(editor(page)).toBeHidden();
  // The dream's own page keeps its address for deep links, and its editor offers no link to itself.
  await page.reload();
  await expect(page.getByTestId('dream-title')).toHaveText('Plant two lemon trees');
  await page.getByTestId('dream-edit-inline').click();
  await expect(editor(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await page.context().close();
});

test('coach: a dream opens its editor over the dreamer’s overview, the session grid and the dream’s history', async ({ browser }) => {
  const coach = await signedIn(browser, 'maya');
  const ctx = coach.context();
  const dash = await api(ctx, 'get', '/coach/dashboard');
  const tamsin = dash.dreamers.find((e: any) => e.dreamer.name.startsWith('Tamsin')).dreamer.id as number;
  const focus = (await api<any[]>(ctx, 'get', `/dreamers/${tamsin}/dreams`)).filter((d) => d.isFocus);
  const target = focus[0];
  expect(target).toBeTruthy();
  try {
    // Overview: the focus dream card.
    await coach.goto(`/dreamers/${tamsin}`);
    const card = coach.getByTestId('overview-dream-card').filter({ hasText: target.title });
    await card.getByTestId('overview-dream-open').click();
    await expect(editor(coach)).toBeVisible();
    expect(path(coach)).toBe(`/dreamers/${tamsin}`);
    await expect(coach.getByTestId('dream-form-private')).toHaveCount(0);
    await coach.getByTestId('dream-form-title').fill(`${target.title} soon`);
    await coach.getByTestId('dream-form-save').click();
    await expect(editor(coach)).toBeHidden();
    await expect(coach.getByTestId('overview-dream-card').filter({ hasText: `${target.title} soon` })).toHaveCount(1);
    expect(path(coach)).toBe(`/dreamers/${tamsin}`);

    // Sessions tab: the dream row label of the session grid.
    await coach.goto(`/dreamers/${tamsin}/sessions`);
    await coach.getByTestId(`grid-dream-${target.id}`).click();
    await expect(editor(coach)).toBeVisible();
    await expect(coach.getByTestId('dream-form-title')).toHaveValue(`${target.title} soon`);
    expect(path(coach)).toBe(`/dreamers/${tamsin}/sessions`);
    await coach.getByTestId('dream-form-title').fill(target.title);
    await coach.getByTestId('dream-form-save').click();
    await expect(editor(coach)).toBeHidden();
    await expect(coach.getByTestId(`grid-dream-${target.id}`)).toHaveText(target.title);

    // History: the dream's own staff page has an Edit button that opens the same editor, with no link to itself.
    await coach.goto(`/dreamers/${tamsin}/history?dream=${target.id}`);
    await coach.getByTestId('history-dream-edit').click();
    await expect(editor(coach)).toBeVisible();
    await expect(coach.getByTestId('dream-editor-page-link')).toHaveCount(0);
    await coach.keyboard.press('Escape');
    await expect(editor(coach)).toBeHidden();
    await expect(coach.getByTestId('history-dream-edit')).toBeFocused();
  } finally {
    await api(ctx, 'patch', `/dreamers/${tamsin}/dreams/${target.id}`, { title: target.title });
    await coach.context().close();
  }
});
