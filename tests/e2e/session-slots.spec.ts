/**
 * Every cell in the session, and numbered columns (owner decision #187): a past session's number is changed right in
 * the grid, with no edit step; a missed meeting leaves its column blank ("Missed") and the session after it is
 * "Session N + 1" everywhere; typing into a blank column records a completed session there. Owen (all sessions
 * completed, no other spec writes to him) gets one new session; it is completed at the end.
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

async function api<T = any>(ctx: BrowserContext, method: 'get' | 'post' | 'patch' | 'put' | 'delete', path: string, data?: unknown): Promise<T> {
  const r = await ctx.request.fetch(`/api${path}`, { method, data });
  expect(r.ok(), `${method} ${path} → ${r.status()}`).toBeTruthy();
  return (await r.json()) as T;
}

interface S { id: number; number: number; status: string; occurredAt: string; ratings: Record<string, number | undefined> }

test.describe.configure({ mode: 'serial' });

let owenId: number;
let held: S[];
let sessionId: number | null = null;

test.afterAll(async ({ browser }) => {
  if (!sessionId) return;
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await login(page, 'maya@dreamcoach.demo');
  await api(ctx, 'patch', `/dreamers/${owenId}/sessions/${sessionId}`, { status: 'completed' });
  await ctx.close();
});

test('a value in a past completed session is changed right where it is, with no edit step', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await ctx.newPage();
  await login(page, 'maya@dreamcoach.demo');
  owenId = (await api(ctx, 'get', '/coach/dashboard')).dreamers.find((c: any) => c.dreamer.name === 'Owen Fitzgerald').dreamer.id;
  held = (await api<S[]>(ctx, 'get', `/dreamers/${owenId}/sessions`)).sort((a, b) => a.number - b.number);
  expect(held.every((x) => x.status === 'completed')).toBe(true);
  expect(held.map((x) => x.number)).toEqual(held.map((_, i) => i + 1));
  const latest = held.at(-1)!;
  const before = held.at(-2)!;
  await page.evaluate(() => localStorage.clear());
  await page.goto(`/dreamers/${owenId}/session/${latest.id}`);
  await expect(page.getByTestId('session-status')).toHaveText('Completed');
  await expect(page.getByTestId('grid-edit-toggle')).toHaveCount(0);

  // Click the earlier session's Energy, type, Enter: saved to that session, and the cursor goes down its column.
  const cell = page.getByTestId(`grid-rating-energy-s${before.number}`);
  const was = before.ratings.energy;
  const next = was === 9 ? '8.5' : '9';
  await cell.click();
  await page.keyboard.type(next);
  await page.keyboard.press('Enter');
  await expect(page.locator(`input[data-cs-slot="${before.number}"]:focus`)).toHaveCount(1);
  await expect(page.getByTestId('grid-save-status')).toHaveText('Saved');
  await expect.poll(async () => (await api<S>(ctx, 'get', `/dreamers/${owenId}/sessions/${before.id}`)).ratings.energy).toBe(Number(next));
  // The session open on the page is unchanged by it.
  expect((await api<S>(ctx, 'get', `/dreamers/${owenId}/sessions/${latest.id}`)).ratings.energy).toBe(latest.ratings.energy);

  // ← and → go across: from the open column's Energy to the session before it, same row.
  await page.getByTestId('grid-rating-energy').click();
  await page.keyboard.press('ArrowLeft');
  await expect(cell).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('grid-rating-energy')).toBeFocused();

  // Put the value back.
  await cell.click();
  await page.keyboard.type(was == null ? '' : String(was));
  if (was == null) await page.keyboard.press('Backspace');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await api<S>(ctx, 'get', `/dreamers/${owenId}/sessions/${before.id}`)).ratings.energy).toBe(was);
  await ctx.close();
});

test('a missed meeting: the empty session moves to the next column, the one before reads Missed, and it is that number everywhere', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await ctx.newPage();
  await login(page, 'maya@dreamcoach.demo');
  const n = held.length;
  const started = await api<S>(ctx, 'post', `/dreamers/${owenId}/sessions`, {});
  sessionId = started.id;
  expect(started.number).toBe(n + 1);
  await page.goto(`/dreamers/${owenId}/session/${sessionId}`);
  await expect(page.locator('.cs-session-label')).toHaveText(`Session ${n + 1}`);

  // Owen missed Session n + 1: the coach types into the next column. There is always one after the open session,
  // however many sessions he has had (no + first).
  const skip = n + 2;
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.locator(`[data-testid=session-grid] thead th[data-session-number="${skip}"]`)).toContainText('Later');
  await page.getByTestId(`grid-rating-energy-s${skip}`).click();
  await page.keyboard.type('7');
  await page.keyboard.press('Enter');
  await expect(page.locator('.cs-session-label')).toHaveText(`Session ${skip}`);
  const missed = page.locator(`[data-testid=session-grid] thead th[data-session-number="${n + 1}"]`);
  await expect(missed).toHaveClass(/cs-missed/);
  await expect(missed).toContainText('Missed');
  await expect(page.locator(`[data-testid=session-grid] thead th[data-session-number="${skip}"]`)).toHaveClass(/cs-cur/);
  // The value is in the open session, and the cursor went down its column, which kept its place.
  await expect(page.getByTestId('grid-rating-energy')).toHaveValue('7');
  await expect(page.locator(`input[data-cs-slot="${skip}"]:focus`)).toHaveCount(1);
  await expect(page.getByTestId('grid-rating-energy')).not.toBeFocused();
  await expect.poll(async () => {
    const x = await api<S>(ctx, 'get', `/dreamers/${owenId}/sessions/${sessionId}`);
    return `${x.number}:${x.ratings.energy}`;
  }).toBe(`${skip}:7`);
  const all = await api<S[]>(ctx, 'get', `/dreamers/${owenId}/sessions`);
  expect(all.map((x) => x.number)).toEqual([...held.map((x) => x.number), skip]);

  // Staff history says Session n + 2, and nothing for n + 1.
  await page.goto(`/dreamers/${owenId}/sessions`);
  const rows = page.getByTestId('session-row');
  await expect(rows.first()).toContainText(`Session ${skip}`);
  await expect(page.getByTestId('sessions-list')).not.toContainText(`Session ${n + 1}`);
  // The read-only grid's header too.
  await expect(page.locator(`[data-testid=session-grid] thead th[data-session-number="${skip}"]`)).toBeVisible();
  await expect(page.locator(`[data-testid=session-grid] thead th[data-session-number="${n + 1}"]`)).toHaveCount(0);
  await ctx.close();

  // And so does the dreamer's own view.
  const dctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const dpage = await dctx.newPage();
  await login(dpage, 'owen@dreamcoach.demo');
  await dpage.goto('/sessions');
  await expect(dpage.getByTestId('sessions-latest')).toContainText(`Session ${skip}`);
  await expect(dpage.getByTestId('sessions-latest-open')).toHaveText(new RegExp(`Open session ${skip}`));
  // On a phone the page never scrolls sideways.
  expect(await dpage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await dctx.close();
});

test('typing into the Missed column records a completed session there, dated just before the open one', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await ctx.newPage();
  await login(page, 'maya@dreamcoach.demo');
  const n = held.length;
  await page.goto(`/dreamers/${owenId}/session/${sessionId}`);
  const missedCell = page.getByTestId(`grid-rating-alignment-s${n + 1}`);
  await expect(missedCell).toBeEditable();
  // Two quick entries into the blank column: one session.
  await missedCell.click();
  await page.keyboard.type('6');
  await page.keyboard.press('Enter');
  await page.keyboard.type('5');
  await page.keyboard.press('Enter');
  const header = page.locator(`[data-testid=session-grid] thead th[data-session-number="${n + 1}"]`);
  await expect(header).not.toHaveClass(/cs-missed/);
  await expect(header).toHaveAttribute('data-cs-col', /\d+/);
  await expect(page.getByTestId('grid-save-status')).toHaveText('Saved');
  const all = await api<S[]>(ctx, 'get', `/dreamers/${owenId}/sessions`);
  const made = all.filter((x) => x.number === n + 1);
  expect(made).toHaveLength(1);
  expect(made[0]!.status).toBe('completed');
  expect(made[0]!.ratings.alignment).toBe(6);
  expect(made[0]!.ratings.relationships).toBe(5);
  // Dated between its neighbours, so the session held today stays the latest (its values are the latest values).
  await expect(page.getByText(`Session ${n + 1} recorded, dated just before Session ${n + 2}`)).toBeVisible();
  const open = all.find((x) => x.id === sessionId)!;
  expect(Date.parse(made[0]!.occurredAt)).toBeLessThan(Date.parse(open.occurredAt));
  expect(Date.parse(made[0]!.occurredAt)).toBeGreaterThan(Date.parse(held.at(-1)!.occurredAt));
  // The open session is still the one after it, and still open.
  await expect(page.locator('.cs-session-label')).toHaveText(`Session ${n + 2}`);
  await expect(page.getByTestId('session-status')).toHaveText('In progress');

  // Its header opens it, where the date can be changed.
  await header.getByRole('button').first().click();
  await expect(page).toHaveURL(new RegExp(`/session/${made[0]!.id}$`));
  await expect(page.locator('.cs-session-label')).toHaveText(`Session ${n + 1}`);
  await expect(page.getByTestId('session-date')).toBeVisible();
  await ctx.close();
});
