/**
 * Owner decision #184: an update's own edit and remove float above it on hover or focus, and in the session grid
 * they were cut off on the first intention row (under the sticky row names, at the edge of the grid's scroll
 * container). Nothing that pops up from an update may be clipped or covered: it opens above when there is room and
 * below when there is not, and the band of intention items sits over the row names while it is hovered or focused.
 * Darnell Price is not used by the other specs.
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

async function api<T = any>(ctx: BrowserContext, method: 'get' | 'post', path: string, data?: unknown): Promise<T> {
  const r = await ctx.request.fetch(`/api${path}`, { method, data });
  expect(r.ok(), `${method} ${path} → ${r.status()}`).toBeTruthy();
  return (await r.json()) as T;
}

/**
 * The tools are wholly inside the window and every clipping ancestor (the grid's scroll container among them), and
 * each button is what is actually on top at its centre (not hidden under the sticky row names or the top bar).
 */
async function expectUnclipped(page: Page, tools: Locator) {
  await expect(tools).toBeVisible();
  const r = await tools.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const clips: { top: number; bottom: number; left: number; right: number }[] = [];
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const cs = getComputedStyle(p);
      if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') {
        const b = p.getBoundingClientRect();
        clips.push({ top: b.top, bottom: b.bottom, left: b.left, right: b.right });
      }
    }
    const onTop = [...el.querySelectorAll('button')].map((btn) => {
      const b = btn.getBoundingClientRect();
      const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
      return !!hit && btn.contains(hit);
    });
    const bar = document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 0;
    return { box: { top: box.top, bottom: box.bottom, left: box.left, right: box.right }, clips, onTop, bar, vw: innerWidth, vh: innerHeight };
  });
  expect(r.clips.length, 'the grid scrolls inside its card').toBeGreaterThan(0);
  expect(r.box.top).toBeGreaterThanOrEqual(Math.max(0, r.bar));
  expect(r.box.left).toBeGreaterThanOrEqual(0);
  expect(r.box.right).toBeLessThanOrEqual(r.vw);
  expect(r.box.bottom).toBeLessThanOrEqual(r.vh);
  for (const c of r.clips) {
    expect(r.box.top, 'not cut off at the top of a scroll container').toBeGreaterThanOrEqual(c.top);
    expect(r.box.bottom).toBeLessThanOrEqual(c.bottom);
    expect(r.box.left).toBeGreaterThanOrEqual(c.left);
    expect(r.box.right).toBeLessThanOrEqual(c.right);
  }
  expect(r.onTop.length).toBeGreaterThan(0);
  expect(r.onTop, 'each button is on top, not under the row names').toEqual(r.onTop.map(() => true));
}

test.describe.configure({ mode: 'serial' });

let dreamerId: number;
let sessionId: number;

test('an update on the first intention row shows its edit and remove whole, above it', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await ctx.newPage();
  await login(page, 'daniel@dreamcoach.demo');
  const dash = await api(ctx, 'get', '/coach/dashboard');
  dreamerId = dash.dreamers.find((c: any) => c.dreamer.name === 'Darnell Price').dreamer.id;
  sessionId = (await api(ctx, 'post', `/dreamers/${dreamerId}/sessions`, {})).id;
  await page.goto(`/dreamers/${dreamerId}/session/${sessionId}`);
  await expect(page.getByTestId('session-grid')).toBeVisible();

  // The very first band of intention items in the grid. Its items are marked done, so a new item with a short
  // title comes first and its update starts right beside the row names: the place the tools were cut off.
  const band = page.locator('[data-testid^="grid-extra-"]').first();
  const active = band.locator('[data-testid="intention"]:not(.is-done)');
  while (await active.count()) {
    const n = await active.count();
    await active.first().hover();
    await active.first().getByTestId('intention-done').click();
    await expect(active).toHaveCount(n - 1);
  }
  const box = band.locator('[data-testid^="intention-new-"]').first();
  await box.fill('Call Sam');
  await box.press('Shift+Enter');
  await page.keyboard.type('Asked');
  await page.keyboard.press('Enter');
  const first = band.getByTestId('intention').first();
  await expect(first.getByTestId('intention-title')).toHaveText('Call Sam');
  const upd = first.getByTestId('intention-update').filter({ hasText: 'Asked' });
  await expect(upd).toBeVisible();
  await expect(upd).not.toHaveClass(/is-saving/);

  await upd.hover();
  const tools = upd.locator('.int-upd-tools');
  await expectUnclipped(page, tools);
  // With room above, they float above the update, as before.
  const t = (await tools.boundingBox())!;
  const u = (await upd.boundingBox())!;
  expect(t.y + t.height).toBeLessThanOrEqual(u.y + 1);
  await expect(upd.getByTestId('intention-update-edit')).toBeVisible();
  await ctx.close();
});

test('with no room above (just under the top bar), they open below the update instead', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await ctx.newPage();
  await login(page, 'daniel@dreamcoach.demo');
  await page.goto(`/dreamers/${dreamerId}/session/${sessionId}`);
  const band = page.locator('[data-testid^="grid-extra-"]').first();
  const upd = band.getByTestId('intention').first().getByTestId('intention-update').filter({ hasText: 'Asked' });
  await expect(upd).toBeVisible();
  // Scroll the page so the update sits a few pixels under the sticky top bar.
  const bar = (await page.locator('.topbar').boundingBox())!;
  const u0 = (await upd.boundingBox())!;
  await page.evaluate((dy) => window.scrollBy(0, dy), u0.y - (bar.y + bar.height) - 6);
  await upd.hover();
  const tools = upd.locator('.int-upd-tools');
  await expectUnclipped(page, tools);
  const t = (await tools.boundingBox())!;
  const u = (await upd.boundingBox())!;
  expect(t.y).toBeGreaterThanOrEqual(u.y + u.height - 1);
  await ctx.close();
});

test('on a phone, the tools show whole on focus, and a tap opens the update in place, whole inside the grid (#185)', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await login(page, 'daniel@dreamcoach.demo');
  await page.goto(`/dreamers/${dreamerId}/session/${sessionId}`);
  const band = page.locator('[data-testid^="grid-extra-"]').first();
  const upd = band.getByTestId('intention').first().getByTestId('intention-update').filter({ hasText: 'Asked' });
  await upd.scrollIntoViewIfNeeded();
  // Its words are a button: focused (as from a keyboard), the update's own tools show whole.
  const text = upd.getByTestId('intention-update-text');
  await text.focus();
  await expectUnclipped(page, upd.locator('.int-upd-tools'));
  // A tap on the words opens them in place (#185), with the day and, for whoever wrote it, remove: all inside the grid.
  await text.tap();
  const editBox = band.getByTestId('intention-update-edit-input-box');
  await expect(band.getByTestId('intention-update-edit-input')).toBeFocused();
  await expect(editBox.getByTestId('intention-update-edit-input-day')).toBeVisible();
  await expectUnclipped(page, editBox);
  await page.keyboard.press('Escape');
  await expect(upd).toBeVisible();
  // Nothing slides the page sideways.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await ctx.close();
});
