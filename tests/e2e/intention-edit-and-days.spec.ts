/**
 * Owner decision #185: any intention item or update, past ones too, is changed by clicking its words (Enter or moving
 * away saves, Escape puts them back); an update has a day (today unless another is picked), shown dim after it, and
 * updates are in the order of their days; Follow Through is a rating between Commitment and Satisfaction.
 * Grace Oyelaran (coached by Priya) is not used by the other specs for intention items.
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

async function api<T = any>(ctx: BrowserContext, method: 'get' | 'post' | 'patch', path: string, data?: unknown): Promise<T> {
  const r = await ctx.request.fetch(`/api${path}`, { method, data });
  expect(r.ok(), `${method} ${path} → ${r.status()}`).toBeTruthy();
  return (await r.json()) as T;
}

/** A local day N days from today, as YYYY-MM-DD (the browser and the test share a clock and a zone). */
const dayFromToday = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const localDayOf = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const shown = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString('en-US', new Date(`${day}T12:00:00`).getFullYear() === new Date().getFullYear() ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' });

test.describe.configure({ mode: 'serial' });

let graceId: number;

test('in a completed session, clicking an item’s words changes them in place: Enter saves, Escape puts them back, clicking away saves', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await ctx.newPage();
  await login(page, 'priya@dreamcoach.demo');
  const dash = await api(ctx, 'get', '/coach/dashboard');
  graceId = dash.dreamers.find((c: any) => c.dreamer.name.startsWith('Grace')).dreamer.id;
  const sessions = await api<any[]>(ctx, 'get', `/dreamers/${graceId}/sessions`);
  const past = sessions.filter((s) => s.status === 'completed')[0]!;
  await page.goto(`/dreamers/${graceId}/session/${past.id}`);
  await expect(page.getByTestId('session-status')).toHaveText('Completed');

  const id = Number(await page.getByTestId('intention').filter({ has: page.getByTestId('intention-update') }).first().getAttribute('data-intention-id'));
  const item = page.locator(`[data-testid="intention"][data-intention-id="${id}"]`);
  const title = item.getByTestId('intention-title');
  const before = (await title.textContent())!;
  // The words are a button, named for what it does.
  await expect(title).toHaveAttribute('aria-label', `${before}. Change the words`);
  await title.click();
  const input = item.getByTestId('intention-edit-input');
  await expect(input).toBeFocused();
  await expect(input).toHaveValue(before);
  await input.fill(`${before} (reworded)`);
  await input.press('Enter');
  await expect(item.getByTestId('intention-title')).toHaveText(`${before} (reworded)`);
  await expect.poll(async () => (await api<any[]>(ctx, 'get', `/dreamers/${graceId}/actions`)).find((a) => a.id === id)?.title).toBe(`${before} (reworded)`);

  // Escape puts the words back.
  await item.getByTestId('intention-title').click();
  await item.getByTestId('intention-edit-input').fill('Not this');
  await item.getByTestId('intention-edit-input').press('Escape');
  await expect(item.getByTestId('intention-title')).toHaveText(`${before} (reworded)`);
  // Clicking away saves; by keyboard, Enter on the words opens them too.
  await item.getByTestId('intention-title').focus();
  await page.keyboard.press('Enter');
  await item.getByTestId('intention-edit-input').fill(before);
  await page.getByTestId('session-status').click();
  await expect(item.getByTestId('intention-title')).toHaveText(before);
  await expect.poll(async () => (await api<any[]>(ctx, 'get', `/dreamers/${graceId}/actions`)).find((a) => a.id === id)?.title).toBe(before);

  // An update: click its words, change its day; it moves into the order of its day, and the newest by day is bold.
  const upd = item.getByTestId('intention-update').first();
  const body = (await upd.getByTestId('intention-update-text').textContent())!;
  await upd.getByTestId('intention-update-text').click();
  const box = item.getByTestId('intention-update-edit-input-box');
  await expect(item.getByTestId('intention-update-edit-input')).toHaveValue(body);
  const early = dayFromToday(-400);
  await box.getByTestId('intention-update-edit-input-day').fill(early);
  await item.getByTestId('intention-update-edit-input').press('Enter');
  const moved = item.getByTestId('intention-update').filter({ hasText: body });
  await expect(moved.getByTestId('intention-update-day-text')).toHaveText(`· ${shown(early)}`);
  await expect(item.getByTestId('intention-update').first()).toHaveAttribute('data-day', early);
  const days = await item.getByTestId('intention-update').evaluateAll((els) => els.map((e) => e.getAttribute('data-day')!));
  expect(days).toEqual([...days].sort());
  await expect(item.locator('[data-testid="intention-update"][data-latest]')).toHaveAttribute('data-day', days[days.length - 1]!);
  const saved = (await api<any[]>(ctx, 'get', `/dreamers/${graceId}/actions`)).find((a) => a.id === id)!;
  expect(localDayOf(saved.updates.find((u: any) => u.body === body).occurredAt)).toBe(early);
  await ctx.close();
});

test('a new update can take another day; Follow Through sits between Commitment and Satisfaction and is presented', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await ctx.newPage();
  await login(page, 'priya@dreamcoach.demo');
  const sid = (await api(ctx, 'post', `/dreamers/${graceId}/sessions`, {})).id as number;
  await page.goto(`/dreamers/${graceId}/session/${sid}`);
  await expect(page.getByTestId('session-grid')).toBeVisible();

  // The program rows, in order.
  const keys = await page.locator('[data-testid^="grid-row-r-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
  expect(keys.slice(-3)).toEqual(['grid-row-r-commitment', 'grid-row-r-follow_through', 'grid-row-r-satisfaction']);
  await expect(page.getByTestId('grid-row-r-follow_through')).toContainText('Follow Through');
  const cell = page.getByTestId('grid-rating-follow_through');
  await cell.fill('7.5');
  await cell.press('Tab');
  await expect.poll(async () => (await api(ctx, 'get', `/dreamers/${graceId}/sessions/${sid}`)).ratings.follow_through).toBe(7.5);

  // An intention item under Follow Through, with an update dated three days ago.
  const newBox = page.getByTestId('intention-new-cat-follow_through');
  await newBox.fill('Write it down before saying yes');
  await newBox.press('Shift+Enter');
  const band = page.getByTestId('intentions-cat-follow_through');
  const updBox = band.getByTestId('intention-update-input');
  await expect(updBox).toBeFocused();
  await expect(band.getByTestId('intention-update-day')).toHaveText('Today');
  await band.getByTestId('intention-update-day').click();
  const three = dayFromToday(-3);
  await band.getByTestId('intention-update-day-input').fill(three);
  await band.getByTestId('intention-update-day-input').press('Enter');
  await expect(updBox).toBeFocused();
  await expect(band.getByTestId('intention-update-day')).toHaveText(shown(three));
  await page.keyboard.type('Wrote the list first');
  await page.keyboard.press('Enter');
  const upd = band.getByTestId('intention-update').filter({ hasText: 'Wrote the list first' });
  await expect(upd.getByTestId('intention-update-day-text')).toHaveText(`· ${shown(three)}`);
  // One written today, after it: the newest by day is the bold one.
  await band.getByTestId('intention').first().hover();
  await band.getByTestId('intention-add-update').first().click();
  await page.keyboard.type('Said no to one thing');
  await page.keyboard.press('Enter');
  const today = band.getByTestId('intention-update').filter({ hasText: 'Said no to one thing' });
  await expect(today).toHaveAttribute('data-latest', 'true');
  await expect(today.getByTestId('intention-update-day-text')).toHaveText(`· ${shown(dayFromToday(0))}`);
  const item = (await api<any[]>(ctx, 'get', `/dreamers/${graceId}/actions`)).find((a) => a.title === 'Write it down before saying yes')!;
  expect(item.category).toBe('follow_through');
  expect(item.updates.map((u: any) => localDayOf(u.occurredAt))).toEqual([three, dayFromToday(0)]);

  // Completing lists it; Present shows it with the other program ratings.
  await page.getByTestId('session-complete').click();
  await expect(page.getByTestId('complete-summary')).toContainText('Follow Through');
  await page.getByTestId('complete-cancel').click();
  await page.goto(`/dreamers/${graceId}/session/${sid}/present`);
  await expect(page.getByTestId('present-stats')).toContainText('Follow Through');
  await expect(page.getByTestId('present-stats')).toContainText('7.5');
  await api(ctx, 'patch', `/dreamers/${graceId}/sessions/${sid}`, { status: 'completed' });

  // The Director: the rating's average beside the others, and the share of items done never called "Follow-through".
  const dir = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const dp = await dir.newPage();
  await login(dp, 'director@dreamcoach.demo');
  await dp.goto('/director');
  await expect(dp.getByTestId('director-stat-commitment')).toContainText('Average commitment / follow through / satisfaction');
  await expect(dp.getByText('Intention items done').first()).toBeVisible();
  expect(await dp.locator('body').innerText()).not.toMatch(/follow-through/i);
  await dir.close();
  await ctx.close();
});

test('the dreamer changes the words of the coach’s item on their list, and sees Follow Through at home', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await login(page, 'grace@dreamcoach.demo');
  await page.goto('/intentions');
  const rowId = await page.getByTestId('intention').filter({ hasText: 'Write it down before saying yes' }).getAttribute('data-intention-id');
  const row = page.locator(`[data-testid="intention"][data-intention-id="${rowId}"]`);
  await row.getByTestId('intention-title').click();
  await row.getByTestId('intention-edit-input').fill('Write it down before I say yes');
  await row.getByTestId('intention-edit-input').press('Enter');
  await expect(page.getByTestId('intention').filter({ hasText: 'Write it down before I say yes' })).toBeVisible();
  const item = (await api<any[]>(ctx, 'get', '/dreamers/me/actions')).find((a) => a.title === 'Write it down before I say yes')!;
  expect(item.createdBy.name).toMatch(/^Priya/);
  // The coach's update: its words change for the dreamer too.
  const upd = page.getByTestId('intention').filter({ hasText: 'Write it down before I say yes' }).getByTestId('intention-update').filter({ hasText: 'Said no to one thing' });
  await upd.getByTestId('intention-update-text').click();
  await page.getByTestId('intention-update-edit-input').fill('Said no to one thing, kindly');
  await page.getByTestId('intention-update-edit-input').press('Enter');
  await expect(page.getByTestId('intention-update').filter({ hasText: 'Said no to one thing, kindly' })).toBeVisible();

  await page.goto('/');
  await expect(page.getByTestId('home-stat-follow_through')).toContainText('Follow Through');
  await expect(page.getByTestId('home-stat-follow_through')).toContainText('7.5');
  await ctx.close();
});

test('on a phone, tapping an item’s words opens them in place without sliding the page sideways', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await login(page, 'grace@dreamcoach.demo');
  await page.goto('/intentions');
  const rowId = await page.getByTestId('intention').filter({ hasText: 'Write it down before I say yes' }).getAttribute('data-intention-id');
  const row = page.locator(`[data-testid="intention"][data-intention-id="${rowId}"]`);
  await row.getByTestId('intention-title').tap();
  const input = row.getByTestId('intention-edit-input');
  await expect(input).toBeFocused();
  const box = (await input.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await input.press('Escape');
  await expect(row.getByTestId('intention-title')).toHaveText('Write it down before I say yes');
  // An update's words and day, the same way.
  const upd = row.getByTestId('intention-update').filter({ hasText: 'Wrote the list first' });
  await upd.getByTestId('intention-update-text').tap();
  await expect(row.getByTestId('intention-update-edit-input-day')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.keyboard.press('Escape');
  await ctx.close();
});

test('on a phone, an update’s words wrap straight after its arrow and its day stays with the last word (#186)', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  // Alicia's list has long updates beside long item titles, the ones that once left the arrow alone on its line.
  await login(page, 'alicia@dreamcoach.demo');
  await page.goto('/intentions');
  const updates = page.getByTestId('intention-update');
  await expect(updates.first()).toBeVisible();
  const lines = await updates.evaluateAll((els) => els.map((el) => {
    const arrow = el.querySelector('.int-arrow')!.getBoundingClientRect();
    const rects = [...el.querySelector('[data-testid="intention-update-text"]')!.getClientRects()];
    const day = el.querySelector('[data-testid="intention-update-day-text"]')!.getBoundingClientRect();
    return { text: el.textContent, lines: rects.length, arrowTop: arrow.top, firstTop: rects[0]!.top, lastTop: rects.at(-1)!.top, dayTop: day.top };
  }));
  expect(lines.length).toBeGreaterThan(3);
  expect(lines.some((l) => l.lines > 1), 'at least one update wraps here').toBe(true);
  for (const l of lines) {
    expect(Math.abs(l.arrowTop - l.firstTop), `arrow on the first line: ${JSON.stringify(l)}`).toBeLessThan(5);
    expect(Math.abs(l.dayTop - l.lastTop), `day on the last line: ${JSON.stringify(l)}`).toBeLessThan(5);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  // Still a button for the keyboard: Enter opens the words in place, Escape puts them back.
  const first = updates.first().getByTestId('intention-update-text');
  const words = (await first.textContent())!;
  await expect(first).toHaveAttribute('role', 'button');
  await first.focus();
  await page.keyboard.press('Enter');
  const input = page.getByTestId('intention-update-edit-input');
  await expect(input).toBeFocused();
  await expect(input).toHaveValue(words);
  await input.press('Escape');
  await expect(updates.first().getByTestId('intention-update-text')).toHaveText(words);
  await ctx.close();
});
