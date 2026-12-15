/**
 * The coaching session as a paper worksheet (owner decision #183): sessions in order, Session 1 next to the row
 * names, the open session's input column right after the ones held, and empty columns for the sessions still to
 * come — six in all by default. + adds one, × deletes an empty one, any other session can be hidden and shown
 * again, and the choices are remembered for that dreamer. "Show intentions" sits beside the status, not over the
 * grid. Lena (two sessions held) gets a third, empty one, which is discarded at the end.
 */
import { test, expect, type Page, type BrowserContext } from '@playwright/test';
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

/** The session numbers of the header's columns, left to right ("S3" when the current one, "F4" when empty). */
async function headers(page: Page): Promise<string[]> {
  return page.locator('[data-testid=session-grid] thead th[data-session-number]').evaluateAll((ths) =>
    ths.map((th) => `${th.classList.contains('cs-future') ? 'F' : th.classList.contains('cs-cur') ? 'C' : 'S'}${(th as HTMLElement).dataset.sessionNumber}`));
}

test.describe.configure({ mode: 'serial' });

let lenaId: number;
let sessionId: number;
let held: { id: number; number: number }[];

test.afterAll(async ({ browser }) => {
  if (!sessionId) return;
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await login(page, 'maya@dreamcoach.demo');
  await api(ctx, 'delete', `/dreamers/${lenaId}/sessions/${sessionId}`);
  await ctx.close();
});

test('the input column sits right after the sessions held, with empty ones after it: six in all', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await ctx.newPage();
  await login(page, 'maya@dreamcoach.demo');
  const dash = await api(ctx, 'get', '/coach/dashboard');
  lenaId = dash.dreamers.find((c: any) => c.dreamer.name === 'Lena Hoffmann').dreamer.id;
  const before = await api<{ id: number; number: number; status: string }[]>(ctx, 'get', `/dreamers/${lenaId}/sessions`);
  expect(before.every((s) => s.status === 'completed')).toBe(true);
  sessionId = (await api(ctx, 'post', `/dreamers/${lenaId}/sessions`, {})).id;
  held = (await api<{ id: number; number: number }[]>(ctx, 'get', `/dreamers/${lenaId}/sessions`)).sort((a, b) => a.number - b.number);
  const n = held.length;
  expect(n).toBeLessThan(6);
  await page.evaluate(() => localStorage.clear());
  await page.goto(`/dreamers/${lenaId}/session/${sessionId}`);
  await expect(page.getByTestId('session-grid')).toBeVisible();

  // Session 1 first, next to the names; the open session after the ones held; then empty columns up to six.
  const expected = [...held.slice(0, -1).map((s) => `S${s.number}`), `C${n}`, ...Array.from({ length: 6 - n }, (_, i) => `F${n + i + 1}`)];
  expect(await headers(page)).toEqual(expected);
  expect(held[0]!.number).toBe(1);
  // The first column after the names is Session 1 and the input column is right after the sessions held.
  const corner = await page.locator('.cs-corner').boundingBox();
  const first = await page.locator('thead th[data-session-number="1"]').boundingBox();
  expect(Math.abs(first!.x - (corner!.x + corner!.width))).toBeLessThanOrEqual(2);
  const cur = page.locator('thead th.cs-cur');
  await expect(cur).toContainText(`Session ${n}`);
  const input = page.getByTestId('grid-rating-contribution');
  const inputBox = await input.boundingBox();
  const curBox = await cur.boundingBox();
  expect(inputBox!.x).toBeGreaterThanOrEqual(curBox!.x);
  expect(inputBox!.x + inputBox!.width).toBeLessThanOrEqual(curBox!.x + curBox!.width);
  // Every cell is a box to type in (#187): the open column, each past session's (holding its value) and each empty
  // column's (blank, dashed). Each row has one per column.
  await expect(page.getByTestId('grid-future-col')).toHaveCount(6 - n);
  await expect(page.getByTestId('grid-future-cell').first()).toBeVisible();
  await expect(page.getByTestId('grid-row-r-energy').getByTestId('grid-future-cell').locator('input')).toHaveCount(6 - n);
  await expect(page.getByTestId('grid-row-r-energy').locator('input[data-cs-cell]')).toHaveCount(6);
  await expect(page.locator('[data-testid=session-grid] .cs-cell-edit.is-blank input').first()).toHaveValue('');
  const past = held.find((x) => x.id !== sessionId)!;
  const pastValue = (past as unknown as { ratings: Record<string, number> }).ratings.energy;
  if (pastValue != null) await expect(page.getByTestId(`grid-rating-energy-s${past.number}`)).toHaveValue(String(pastValue));
  // A past session's value is shown in its own column, the open one is the editable one, and the whole grid fits.
  await expect(cur.getByTestId('grid-hide-' + sessionId)).toHaveCount(0);
  await expect(page.getByTestId('grid-add-column')).toBeVisible();
  await ctx.close();
});

test('the switch sits beside the status, not over the grid; no empty bar above it', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await ctx.newPage();
  await login(page, 'maya@dreamcoach.demo');
  await page.goto(`/dreamers/${lenaId}/session/${sessionId}`);
  const status = page.getByTestId('session-status');
  const toggle = page.getByTestId('grid-intentions-toggle');
  await expect(status).toHaveText('In progress');
  await expect(page.locator('.cs-head-meta').getByTestId('grid-intentions-toggle')).toBeVisible();
  await expect(page.getByTestId('section-grid').getByTestId('grid-intentions-toggle')).toHaveCount(0);
  await expect(page.getByTestId('grid-toolbar')).toHaveCount(0);
  const s = await status.boundingBox();
  const t = await toggle.boundingBox();
  // Right after the status, on the same line.
  expect(t!.x).toBeGreaterThan(s!.x + s!.width - 1);
  expect(t!.x - (s!.x + s!.width)).toBeLessThan(24);
  expect(Math.abs((t!.y + t!.height / 2) - (s!.y + s!.height / 2))).toBeLessThan(6);
  await toggle.click();
  await expect(toggle).toHaveText('Show intentions');
  await expect(page.getByTestId('grid-extra-r-contribution')).toHaveCount(0);
  await toggle.click();
  await expect(toggle).toHaveText('Just the numbers');
  await expect(page.getByTestId('grid-extra-r-contribution')).toBeVisible();
  await ctx.close();
});

test('+ adds a column, × deletes an empty one, a past session hides and comes back; all remembered', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await ctx.newPage();
  await login(page, 'maya@dreamcoach.demo');
  await page.evaluate(() => localStorage.clear());
  await page.goto(`/dreamers/${lenaId}/session/${sessionId}`);
  const n = held.length;
  const future = page.getByTestId('grid-future-col');
  await expect(future).toHaveCount(6 - n);

  // + adds a seventh column, numbered on.
  await page.getByTestId('grid-add-column').click();
  await expect(future).toHaveCount(7 - n);
  expect((await headers(page)).at(-1)).toBe('F7');
  // The rows grow with it: every row has a cell for each column.
  await expect(page.getByTestId('grid-row-r-energy').locator('td.cs-future')).toHaveCount(7 - n);

  // × on an empty column deletes it (keyboard: it is a button with a name); the keyboard lands on +.
  const del = future.last().getByTestId('grid-future-delete');
  await expect(del).toHaveAttribute('aria-label', 'Delete the empty Session 7 column');
  await del.focus();
  await page.keyboard.press('Enter');
  await expect(future).toHaveCount(6 - n);
  await expect(page.getByTestId('grid-add-column')).toBeFocused();
  await future.first().hover();
  await future.first().getByTestId('grid-future-delete').click();
  await expect(future).toHaveCount(5 - n);
  expect(await headers(page)).toHaveLength(5);

  // Hide Session 1: it folds away and the corner says so; the open column can never be hidden.
  const s1 = held[0]!;
  await page.locator(`thead th[data-cs-col="${s1.id}"]`).hover();
  await page.getByTestId(`grid-hide-${s1.id}`).click();
  await expect(page.locator(`thead th[data-cs-col="${s1.id}"]`)).toHaveCount(0);
  await expect(page.getByTestId('grid-show-hidden')).toHaveText('1 hidden · Show');
  await expect(page.getByTestId(`grid-hide-${sessionId}`)).toHaveCount(0);

  // Remembered on reload, for this dreamer.
  await page.reload();
  await expect(page.getByTestId('session-grid')).toBeVisible();
  await expect(future).toHaveCount(5 - n);
  await expect(page.locator(`thead th[data-cs-col="${s1.id}"]`)).toHaveCount(0);
  await expect(page.getByTestId('grid-show-hidden')).toBeVisible();

  // Show brings it back, first again.
  await page.getByTestId('grid-show-hidden').click();
  await expect(page.locator(`thead th[data-cs-col="${s1.id}"]`)).toBeVisible();
  await expect(page.getByTestId('grid-show-hidden')).toHaveCount(0);
  expect((await headers(page))[0]).toBe('S1');
  await page.reload();
  await expect(page.locator(`thead th[data-cs-col="${s1.id}"]`)).toBeVisible();

  // Another dreamer's sheet is untouched: six columns.
  const dash = await api(ctx, 'get', '/coach/dashboard');
  const other = dash.dreamers.find((c: any) => c.dreamer.name === 'Alicia Moreno').dreamer.id;
  const theirs = (await api<{ id: number; status: string }[]>(ctx, 'get', `/dreamers/${other}/sessions`)).find((s) => s.status === 'completed')!;
  await page.goto(`/dreamers/${other}/session/${theirs.id}`);
  await expect(page.getByTestId('session-grid')).toBeVisible();
  expect((await headers(page)).length).toBeGreaterThanOrEqual(6);
  await expect(page.getByTestId('grid-show-hidden')).toHaveCount(0);
  // A completed session has no bar and no edit step: its own column is a box to type in, like every other (#187).
  await expect(page.getByTestId('grid-toolbar')).toHaveCount(0);
  await expect(page.getByTestId('grid-edit-toggle')).toHaveCount(0);
  await expect(page.getByTestId('grid-rating-energy')).toBeEditable();
  await ctx.close();
});

/** In view inside the grid (the last element matching): right of the sticky names, left of the card's edge. */
async function inView(page: Page, selector: string) {
  return page.evaluate((sel) => {
    const wrap = document.querySelector('[data-testid=session-grid]')!.getBoundingClientRect();
    const names = document.querySelector('.cs-corner')!.getBoundingClientRect();
    const el = [...document.querySelectorAll(sel)].at(-1)!.getBoundingClientRect();
    return el.left >= names.right - 1 && el.right <= wrap.right + 1;
  }, selector);
}

/** The first session column showing beside the sticky names is shown whole, never sliced under them. */
async function firstColumnWhole(page: Page) {
  return page.evaluate(() => {
    const names = document.querySelector('.cs-corner')!.getBoundingClientRect();
    const first = [...document.querySelectorAll('[data-testid=session-grid] thead th.cs-col')].map((th) => th.getBoundingClientRect()).find((r) => r.right > names.right + 1)!;
    return Math.abs(first.left - names.right) <= 1;
  });
}

test('with many sessions: whole columns beside the names, and + keeps the new column and itself in view', async ({ browser }) => {
  for (const view of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
    const ctx = await browser.newContext({ viewport: view, ...(view.width < 500 ? { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : {}) });
    const page = await ctx.newPage();
    await login(page, 'maya@dreamcoach.demo');
    await page.evaluate(() => localStorage.clear());
    const dash = await api(ctx, 'get', '/coach/dashboard');
    const alicia = dash.dreamers.find((c: any) => c.dreamer.name === 'Alicia Moreno').dreamer.id;
    const theirs = (await api<{ id: number; number: number }[]>(ctx, 'get', `/dreamers/${alicia}/sessions`)).sort((a, b) => b.number - a.number);
    expect(theirs.length).toBeGreaterThanOrEqual(6);
    await page.goto(`/dreamers/${alicia}/session/${theirs[0]!.id}`);
    const grid = page.getByTestId('session-grid');
    await expect(grid).toBeVisible();
    // Opened on the newest session: it is in view, and the column beside the names is whole.
    await expect.poll(() => inView(page, 'thead th.cs-cur')).toBe(true);
    expect(await firstColumnWhole(page)).toBe(true);
    for (let i = 1; i <= 3; i++) {
      await page.getByTestId('grid-add-column').click();
      await expect(page.getByTestId('grid-future-col')).toHaveCount(i);
      // The column just added and the + are both in view, so the next click is right there.
      await expect.poll(() => inView(page, 'thead th.cs-future')).toBe(true);
      expect(await inView(page, '.cs-col-add-cell')).toBe(true);
      expect(await firstColumnWhole(page)).toBe(true);
    }
    // Reopened, it is the same: whole columns, the open one in view.
    await page.reload();
    await expect(grid).toBeVisible();
    await expect.poll(() => inView(page, 'thead th.cs-cur')).toBe(true);
    expect(await firstColumnWhole(page)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(view.width);
    await page.evaluate(() => localStorage.clear());
    await ctx.close();
  }
});

test('with every empty column deleted, the columns keep their size and stay beside the names', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await login(page, 'maya@dreamcoach.demo');
  await page.evaluate(() => localStorage.clear());
  await page.goto(`/dreamers/${lenaId}/session/${sessionId}`);
  await expect(page.getByTestId('session-grid')).toBeVisible();
  const widths = () => page.locator('[data-testid=session-grid] thead th:is(.cs-corner, [data-cs-col])').evaluateAll((ths) => ths.map((th) => Math.round(th.getBoundingClientRect().width)));
  const before = await widths();
  // The hide control has its own strip: it never sits on the session's name.
  const s1 = held[0]!;
  await page.locator(`thead th[data-cs-col="${s1.id}"]`).hover();
  const tool = await page.getByTestId(`grid-hide-${s1.id}`).boundingBox();
  const name = await page.locator(`thead th[data-cs-col="${s1.id}"] .cs-col-num`).boundingBox();
  expect(tool!.x).toBeGreaterThanOrEqual(name!.x + name!.width);
  const future = page.getByTestId('grid-future-col');
  while (await future.count()) {
    await future.last().hover();
    await future.last().getByTestId('grid-future-delete').click();
  }
  await expect(future).toHaveCount(0);
  expect(await widths()).toEqual(before);
  // The open column is right after the sessions held, the + right after it; the rest of the width is blank.
  const names = await page.locator('.cs-corner').boundingBox();
  const cols = await page.locator('[data-testid=session-grid] thead th[data-cs-col]').evaluateAll((ths) => ths.map((th) => { const r = th.getBoundingClientRect(); return [r.left, r.right]; }));
  expect(Math.abs(cols[0]![0]! - (names!.x + names!.width))).toBeLessThanOrEqual(1);
  for (let i = 1; i < cols.length; i++) expect(Math.abs(cols[i]![0]! - cols[i - 1]![1]!)).toBeLessThanOrEqual(1);
  const cur = await page.locator('thead th.cs-cur').boundingBox();
  const add = await page.locator('.cs-col-add-cell').boundingBox();
  expect(Math.abs(add!.x - (cur!.x + cur!.width))).toBeLessThanOrEqual(1);
  await page.evaluate(() => localStorage.clear());
  await ctx.close();
});

test('read-only grids are in the same order, with no empty columns or column controls', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await ctx.newPage();
  await login(page, 'maya@dreamcoach.demo');
  await page.goto(`/dreamers/${lenaId}/sessions`);
  await expect(page.getByTestId('session-grid')).toBeVisible();
  const nums = await page.locator('[data-testid=session-grid] thead th[data-session-number]').evaluateAll((ths) => ths.map((th) => Number((th as HTMLElement).dataset.sessionNumber)));
  expect(nums).toEqual(held.map((s) => s.number));
  await expect(page.getByTestId('grid-future-col')).toHaveCount(0);
  await expect(page.getByTestId('grid-add-column')).toHaveCount(0);
  await expect(page.locator('[data-testid^=grid-hide-]')).toHaveCount(0);
  await ctx.close();
});

test('on a phone the sheet scrolls inside its card with the open column in view, and the page never scrolls sideways', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await login(page, 'maya@dreamcoach.demo');
  await page.goto(`/dreamers/${lenaId}/session/${sessionId}`);
  const grid = page.getByTestId('session-grid');
  await expect(grid).toBeVisible();
  expect(await headers(page)).toHaveLength(6);
  // Wider than the card: it scrolls inside it, and the page itself does not.
  expect(await grid.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  // The open column is in view beside the sticky names.
  const view = await grid.boundingBox();
  const cur = await page.locator('thead th.cs-cur').boundingBox();
  const names = await page.locator('.cs-corner').boundingBox();
  expect(cur!.x).toBeGreaterThanOrEqual(names!.x + names!.width - 1);
  expect(cur!.x + cur!.width).toBeLessThanOrEqual(view!.x + view!.width + 1);
  // Touch screens show the hide and delete controls without hover, as full-width targets.
  const del = page.getByTestId('grid-future-delete').first();
  await grid.evaluate((el) => { el.scrollLeft = el.scrollWidth; });
  await expect(del).toBeVisible();
  expect((await del.boundingBox())!.width).toBeGreaterThanOrEqual(44);
  await ctx.close();
});
