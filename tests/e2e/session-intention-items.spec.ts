/**
 * The coaching session after owner decision #179: the grid takes the whole width (no sidebar, no review or
 * "Focus and new actions" cards, no "Session grid" heading), every intention item sits under its row (or "Other"),
 * Enter / Shift + Enter move through the boxes, and updates flow to the right of their item, each kept whole on a
 * line, the most recent bold. Hana is not used by the other specs.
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

test.describe.configure({ mode: 'serial' });

let hanaId: number;
let sessionId: number;

test('the session takes the whole width: no sidebar, no review or new-items cards, no grid heading', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await ctx.newPage();
  await login(page, 'daniel@dreamcoach.demo');
  const dash = await api(ctx, 'get', '/coach/dashboard');
  hanaId = dash.dreamers.find((c: any) => c.dreamer.name === 'Hana Sato').dreamer.id;
  sessionId = (await api(ctx, 'post', `/dreamers/${hanaId}/sessions`, {})).id;
  await page.goto(`/dreamers/${hanaId}/session/${sessionId}`);
  await expect(page.getByTestId('session-grid')).toBeVisible();

  for (const gone of ['session-steps', 'since-last-session', 'dreams-glance', 'section-review', 'section-new', 'session-focus', 'review-toggle', 'action-composer']) {
    await expect(page.getByTestId(gone), gone).toHaveCount(0);
  }
  const text = await page.getByTestId('session-workspace').innerText();
  for (const words of ['Session grid', 'Months side by side', 'is open for entry', 'Session flow', 'Since last session', 'Dreams at a glance', 'Review previous actions', 'Focus and new actions', 'Focus for the coming period']) {
    expect(text, words).not.toContain(words);
  }
  expect(text.toLowerCase()).not.toMatch(/\bactions?\b/);
  // The switch sits beside the status in the header (#183); no toolbar on an open session and no heading in the grid's card.
  await expect(page.locator('.cs-head-meta').getByTestId('grid-intentions-toggle')).toBeVisible();
  await expect(page.getByTestId('grid-toolbar')).toHaveCount(0);
  await expect(page.getByTestId('section-grid').locator('h2, h3')).toHaveCount(0);
  // Full width: the grid's card is as wide as the page header.
  const head = await page.locator('.cs-head').boundingBox();
  const card = await page.getByTestId('section-grid').boundingBox();
  expect(Math.abs(card!.width - head!.width)).toBeLessThanOrEqual(2);
  // The Enter / Shift + Enter hint, under the grid.
  await expect(page.getByTestId('intention-keys-hint')).toContainText('Shift');
  await ctx.close();
});

test('Enter adds and waits in the next box; Shift + Enter starts an update beside it; updates to the right, newest bold', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await ctx.newPage();
  await login(page, 'daniel@dreamcoach.demo');
  await page.goto(`/dreamers/${hanaId}/session/${sessionId}`);
  const row = page.getByTestId('intentions-cat-contribution');
  const box = page.getByTestId('intention-new-cat-contribution');
  const item = (t: string) => row.getByTestId('intention').filter({ has: page.getByTestId('intention-title').filter({ hasText: t }) });

  // Enter: added, and the cursor is in the (now empty) box right below it.
  await box.fill('Offer to mentor one new hire');
  await box.press('Enter');
  await expect(item('Offer to mentor one new hire')).toBeVisible();
  await expect(box).toBeFocused();
  await expect(box).toHaveValue('');
  await page.keyboard.type('Ask about the volunteer day');
  await page.keyboard.press('Shift+Enter');
  // Shift + Enter: added, and an update opens beside it with the cursor in it.
  const second = item('Ask about the volunteer day');
  await expect(second).toBeVisible();
  const upd = second.getByTestId('intention-update-input');
  await expect(upd).toBeFocused();
  await page.keyboard.type('Emailed Rosa.');
  await page.keyboard.press('Shift+Enter');
  // Shift + Enter in an update: saved, and another one opens on the same item.
  await expect(second.getByTestId('intention-update').filter({ hasText: 'Emailed Rosa.' })).toBeVisible();
  await expect(upd).toBeFocused();
  await expect(upd).toHaveValue('');
  await page.keyboard.type('Signed up for March.');
  await page.keyboard.press('Enter');
  // Enter in an update: saved, and back to the row's new-intention box.
  await expect(second.getByTestId('intention-update').filter({ hasText: 'Signed up for March.' })).toBeVisible();
  await expect(box).toBeFocused();
  await expect(second.getByTestId('intention-update-input')).toHaveCount(0);

  // The most recent update is bold, the one before is not.
  const updates = second.getByTestId('intention-update');
  await expect(updates).toHaveCount(2);
  await expect(updates.nth(1)).toHaveAttribute('data-latest', 'true');
  const weight = (i: number) => updates.nth(i).getByTestId('intention-update-text').evaluate((el) => Number(getComputedStyle(el).fontWeight));
  expect(await weight(1)).toBeGreaterThanOrEqual(600);
  expect(await weight(0)).toBeLessThan(600);
  // Its session and day show on hover.
  await expect(updates.nth(0)).toHaveAttribute('title', /This session/);
  // The updates sit to the right of the title, on its line.
  const title = await second.getByTestId('intention-title').boundingBox();
  const first = await updates.nth(0).boundingBox();
  expect(first!.x).toBeGreaterThan(title!.x + title!.width - 1);
  expect(Math.abs(first!.y - title!.y)).toBeLessThan(8);

  // Shift + Enter on the empty box: an update on the row's last active item; Escape lets go and returns to the box.
  await box.press('Shift+Enter');
  await expect(second.getByTestId('intention-update-input')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(second.getByTestId('intention-update-input')).toHaveCount(0);
  await expect(box).toBeFocused();

  const saved = await api(ctx, 'get', `/dreamers/${hanaId}/actions?category=contribution`);
  const two = saved.find((x: any) => x.title === 'Ask about the volunteer day');
  expect(two).toMatchObject({ category: 'contribution', dreamId: null, sessionId, status: 'active' });
  expect(two.updates.map((u: any) => [u.body, u.sessionId])).toEqual([['Emailed Rosa.', sessionId], ['Signed up for March.', sessionId]]);
  await ctx.close();
});

test('typing straight on after Enter or Shift + Enter loses no keys, and the items keep their order', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await ctx.newPage();
  await login(page, 'daniel@dreamcoach.demo');
  await page.goto(`/dreamers/${hanaId}/session/${sessionId}`);
  // Each write takes a while, so anything typed before the server answers would show up as lost keys.
  await page.route('**/api/dreamers/*/actions**', async (route) => {
    if (route.request().method() === 'POST') await new Promise((r) => setTimeout(r, 400));
    await route.continue();
  });
  const box = page.getByTestId('intention-new-cat-relationships');
  await box.click();
  // No waits between: one item, Enter, the next item, Enter, a third, Shift + Enter, its update, Enter, a fourth.
  await page.keyboard.type('Stretch before bed');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Drink water at lunch');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Bike to work Friday');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('Pumped the tyres');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Quick one');
  await page.keyboard.press('Enter');
  await expect(box).toBeFocused();
  await expect(box).toHaveValue('');

  const row = page.getByTestId('intentions-cat-relationships');
  const titles = ['Stretch before bed', 'Drink water at lunch', 'Bike to work Friday', 'Quick one'];
  await expect(row.getByTestId('intention').filter({ hasText: 'Quick one' }).getByTestId('intention-toggle')).toBeVisible();
  await expect(row.getByTestId('intention-update').filter({ hasText: 'Pumped the tyres' })).toBeVisible();
  const shown = await row.getByTestId('intention-title').allInnerTexts();
  expect(shown.filter((t) => titles.includes(t))).toEqual(titles);
  await expect.poll(async () => {
    const saved = await api(ctx, 'get', `/dreamers/${hanaId}/actions?category=relationships`);
    return saved.filter((x: any) => titles.includes(x.title)).sort((x: any, y: any) => x.sortOrder - y.sortOrder).map((x: any) => [x.title, x.updates.map((u: any) => u.body)]);
  }).toEqual([['Stretch before bed', []], ['Drink water at lunch', []], ['Bike to work Friday', ['Pumped the tyres']], ['Quick one', []]]);
  await ctx.close();
});

test('updates wrap whole onto the next line; done and inactive items follow the active ones; a timeline from the item; an Other row', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 700, height: 900 } });
  const page = await ctx.newPage();
  await login(page, 'daniel@dreamcoach.demo');
  const made = await api(ctx, 'post', `/dreamers/${hanaId}/actions`, { title: 'Walk at lunch', category: 'energy', sessionId });
  for (const body of ['Monday, around the block.', 'Tuesday too, with Sam from leasing.', 'Wednesday it rained, so the stairs.', 'Thursday and Friday both.', 'Kept it up the next week.']) {
    await api(ctx, 'post', `/dreamers/${hanaId}/actions/${made.id}/updates`, { body, sessionId });
  }
  const loose = await api(ctx, 'post', `/dreamers/${hanaId}/actions`, { title: 'Look at the bus timetable' });
  await page.goto(`/dreamers/${hanaId}/session/${sessionId}`);
  const item = page.getByTestId('intentions-cat-energy').getByTestId('intention').filter({ hasText: 'Walk at lunch' });
  const texts = item.getByTestId('intention-update-text');
  await expect(texts).toHaveCount(5);
  const lines = await texts.evaluateAll((els) => els.map((el) => ({ rects: el.getClientRects().length, top: Math.round(el.getBoundingClientRect().top) })));
  // Each short update is one line box: never split across lines…
  for (const l of lines) expect(l.rects).toBe(1);
  // …and together they do wrap onto more than one line.
  expect(new Set(lines.map((l) => l.top)).size).toBeGreaterThan(1);
  await expect(page.locator('html')).toHaveJSProperty('scrollWidth', 700);

  // Done via its own control; it then follows the active items, and inactive ones come last.
  await item.getByTestId('intention-done').click();
  await expect(item).toHaveAttribute('data-status', 'completed');
  await expect(item.getByTestId('intention-toggle')).toHaveText('✓');
  const order = await page.getByTestId('intentions-cat-energy').getByTestId('intention').evaluateAll((els) => els.map((e) => e.getAttribute('data-status')));
  const rank = { active: 0, completed: 1, archived: 2 } as Record<string, number>;
  expect(order.map((x) => rank[x!])).toEqual([...order.map((x) => rank[x!])].sort());

  // A timeline set from the item itself.
  await item.getByTestId('intention-timeline').click();
  await item.getByTestId('action-when-today').click();
  await expect(item.getByTestId('intention-timeline').getByTestId('action-timeline')).toHaveText('Today');
  await item.getByTestId('intention-timeline-done').click();
  await expect(item.getByTestId('intention-timeline-picker')).toHaveCount(0);

  // An item with neither a dream nor an area is reviewed under "Other".
  const other = page.getByTestId('grid-extra-other');
  await expect(other.getByTestId('intention').filter({ hasText: 'Look at the bus timetable' })).toBeVisible();
  await other.getByTestId('intention-new-other').fill('Book the dentist');
  await other.getByTestId('intention-new-other').press('Enter');
  await expect(other.getByTestId('intention').filter({ hasText: 'Book the dentist' })).toBeVisible();
  const all = await api(ctx, 'get', `/dreamers/${hanaId}/actions`);
  expect(all.find((x: any) => x.title === 'Book the dentist')).toMatchObject({ dreamId: null, category: null, sessionId });
  expect(all.find((x: any) => x.id === loose.id).timeline).toBeNull();
  expect(all.find((x: any) => x.id === made.id).timeline).toMatchObject({ kind: 'today' });
  await ctx.close();
});

test('completing asks with a short summary of what the session holds, and it is fine to complete with gaps', async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await login(page, 'daniel@dreamcoach.demo');
  await page.goto(`/dreamers/${hanaId}/session/${sessionId}`);
  // Words typed and not added yet are asked about first.
  await page.getByTestId('intention-new-cat-alignment').fill('Write down three values');
  await page.getByTestId('session-complete').click();
  await expect(page.getByRole('dialog')).toContainText('Save “Write down three values” before completing?');
  await page.getByTestId('draft-action-add').click();
  const summary = page.getByTestId('complete-summary');
  await expect(summary).toBeVisible();
  await expect(summary.getByTestId('summary-care')).toContainText('Not filled in');
  await expect(summary.getByTestId('summary-intentions')).toContainText(/\d+ items named · \d+ updates/);
  await expect(summary).toContainText('It’s fine to complete with gaps.');
  await page.getByTestId('complete-confirm').click();
  await expect(page).toHaveURL(new RegExp(`/dreamers/${hanaId}/sessions`));
  const all = await api(ctx, 'get', `/dreamers/${hanaId}/actions?category=alignment`);
  expect(all.some((x: any) => x.title === 'Write down three values' && x.sessionId === sessionId)).toBe(true);
  await ctx.close();
});
