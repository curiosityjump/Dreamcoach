/**
 * Action timelines (DECISIONS #175): the quiet Today / This weekend / Date & time choice in the session composer,
 * worked out in the browser's own day, and the "By timeline" order on the dreamer's and the coach's action lists.
 * The browser clock is fixed to a Wednesday so "This weekend" is a known Saturday.
 */
import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { laterOnCreditDialog } from './creditDialog';

const PASSWORD = 'dream2026';
// Wednesday 16 December 2026, mid-morning in the browser's own time zone.
const WEDNESDAY = new Date(2026, 11, 16, 10, 0, 0);

async function login(page: Page, email: string) {
  await laterOnCreditDialog(page);
  await page.clock.setFixedTime(WEDNESDAY);
  await page.goto('/login');
  await page.fill('#email', email);
  await page.fill('#password', PASSWORD);
  await page.click('button[type=submit]');
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
}

async function api<T = any>(ctx: BrowserContext, method: 'get' | 'post' | 'patch', path: string, data?: unknown): Promise<T> {
  const r = await ctx.request.fetch(`/api${path}`, { method, data });
  expect(r.ok(), `${method} ${path} → ${r.status()}`).toBeTruthy();
  return (await r.json()) as T;
}

/** The planned days of the rows in a list, in the order shown ('' for a row without a timeline). */
/** Each row's planned day ('' for none), with "~" in front when that day has gone by (the row reads "Was planned for …"). */
async function shownDays(page: Page, scope = page.getByTestId('action-list')) {
  return scope.getByTestId('intention').evaluateAll((rows) =>
    rows.map((r) => {
      const el = r.querySelector('[data-testid="action-timeline"]') as HTMLElement | null;
      return el ? `${el.classList.contains('is-passed') ? '~' : ''}${el.dataset.date}` : '';
    }));
}

/** What is coming up first (soonest first), then days gone by (the most recent first), then rows without a timeline. */
function expectTimelineOrder(days: string[]) {
  const firstUndated = days.indexOf('');
  const dated = firstUndated < 0 ? days : days.slice(0, firstUndated);
  expect(dated.length, 'some rows have a timeline').toBeGreaterThan(0);
  const firstPassed = dated.findIndex((d) => d.startsWith('~'));
  const upcoming = firstPassed < 0 ? dated : dated.slice(0, firstPassed);
  const passed = firstPassed < 0 ? [] : dated.slice(firstPassed);
  expect(passed.every((d) => d.startsWith('~')), 'days gone by come after what is coming up').toBe(true);
  expect([...upcoming].sort(), 'what is coming up comes soonest first').toEqual(upcoming);
  expect([...passed].sort().reverse(), 'days gone by, the most recent first').toEqual(passed);
  if (firstUndated >= 0) expect(days.slice(firstUndated).every((d) => d === ''), 'rows without a timeline come last').toBe(true);
}

test.describe.configure({ mode: 'serial' });

// Lena is not used by the other specs, so the session opened here changes nothing they expect.
let lenaId: number;

test('in a session, an item’s timeline chip: This weekend works out the coming Saturday; a picked date takes a time; chips clear on a second press', async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await login(page, 'maya@dreamcoach.demo');
  const dash = await api(ctx, 'get', '/coach/dashboard');
  lenaId = dash.dreamers.find((c: any) => c.dreamer.name === 'Lena Hoffmann').dreamer.id;
  const session = await api(ctx, 'post', `/dreamers/${lenaId}/sessions`, {});
  await page.goto(`/dreamers/${lenaId}/session/${session.id}`);
  // Intention items are named under their row of the grid (decision #179) and get a timeline from their own chip.
  const row = page.getByTestId('intentions-cat-relationships');
  const box = page.getByTestId('intention-new-cat-relationships');
  await box.fill('Walk the lake path with Jada');
  await box.press('Enter');
  await box.fill('Call the running club');
  await box.press('Enter');
  const added = row.getByTestId('intention').filter({ hasText: 'Walk the lake path with Jada' });
  const call = row.getByTestId('intention').filter({ hasText: 'Call the running club' });
  // Dim until chosen.
  await expect(added.getByTestId('intention-timeline')).toHaveClass(/is-empty/);
  await added.getByTestId('intention-timeline').click();
  const picker = added.getByTestId('intention-timeline-picker');

  // Quiet until chosen; pressing a chosen chip again clears it.
  const today = picker.getByTestId('action-when-today');
  await expect(today).toHaveAttribute('aria-pressed', 'false');
  await today.click();
  await expect(today).toHaveAttribute('aria-pressed', 'true');
  await today.click();
  await expect(today).toHaveAttribute('aria-pressed', 'false');

  // This weekend: worked out in the background (Wednesday → Saturday 19 December).
  await picker.getByTestId('action-when-weekend').click();
  await expect(picker.getByTestId('action-when-weekend')).toHaveText('This weekend · Sat, Dec 19');
  await added.getByTestId('intention-timeline-done').click();
  await expect(added.getByTestId('action-timeline')).toHaveText('This weekend (Sat, Dec 19)');
  await expect(added.getByTestId('intention-timeline')).not.toHaveClass(/is-empty/);

  // A picked date with a time.
  await call.getByTestId('intention-timeline').click();
  const callPicker = call.getByTestId('intention-timeline-picker');
  await callPicker.getByTestId('action-when-date-toggle').click();
  await expect(callPicker.getByTestId('action-when-time')).toBeDisabled();
  await callPicker.getByTestId('action-when-date').fill('2026-12-17');
  await callPicker.getByTestId('action-when-time').fill('18:30');
  await expect(call.getByTestId('action-timeline')).toHaveText('Tomorrow · 6:30 PM');
  await call.getByTestId('intention-timeline-done').click();

  await expect.poll(async () => (await api(ctx, 'get', `/dreamers/${lenaId}/actions`)).find((a: any) => a.title === 'Call the running club').timeline).toEqual({ kind: 'date', date: '2026-12-17', time: '18:30' });
  const actions = await api(ctx, 'get', `/dreamers/${lenaId}/actions`);
  expect(actions.find((a: any) => a.title === 'Walk the lake path with Jada').timeline).toEqual({ kind: 'weekend', date: '2026-12-19', time: null });

  // Changing it: This weekend becomes Today.
  await added.getByTestId('intention-timeline').click();
  await expect(added.getByTestId('action-when-weekend')).toHaveAttribute('aria-pressed', 'true');
  await added.getByTestId('action-when-today').click();
  await added.getByTestId('intention-timeline-done').click();
  await expect(added.getByTestId('action-timeline')).toHaveText('Today');
  await api(ctx, 'patch', `/dreamers/${lenaId}/sessions/${session.id}`, { status: 'completed' });
  await ctx.close();
});

test('the dreamer sorts every intention item by timeline, and the coach can too', async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await login(page, 'lena@dreamcoach.demo');
  await api(ctx, 'post', '/dreamers/me/actions', { title: 'TL later in January', timeline: { kind: 'date', date: '2027-01-20', time: null } });
  await api(ctx, 'post', '/dreamers/me/actions', { title: 'TL Thursday morning', timeline: { kind: 'date', date: '2026-12-17', time: '07:30' } });
  await api(ctx, 'post', '/dreamers/me/actions', { title: 'TL last Wednesday', timeline: { kind: 'today', date: '2026-12-09', time: null } });
  await api(ctx, 'post', '/dreamers/me/actions', { title: 'TL whenever' });

  await page.goto('/intentions');
  const list = page.getByTestId('actions-list-card');
  // Latest first by default: the newest is on top.
  await expect(list.getByTestId('intention-title').first()).toHaveText('TL whenever');
  await page.getByTestId('action-order-timeline').click();
  await expect(page.getByTestId('action-list')).toHaveAttribute('data-order', 'timeline');
  const titles = await list.getByTestId('intention-title').allTextContents();
  const at = (t: string) => titles.indexOf(t);
  expect(at('TL Thursday morning')).toBeLessThan(at('TL later in January'));
  expect(at('TL later in January')).toBeLessThan(at('TL whenever'));
  expectTimelineOrder(await shownDays(page));
  // Thursday at 7:30 comes before the walk planned for that Thursday at 6:30 PM.
  expect(at('TL Thursday morning')).toBeLessThan(at('Call the running club'));
  // A day that has gone by reads calmly.
  await expect(list.getByTestId('intention').filter({ hasText: 'TL last Wednesday' }).getByTestId('action-timeline')).toHaveText('Was planned for Wed, Dec 9');
  // What is coming up leads; a day gone by follows it, before the actions with no timeline.
  expect(at('TL Thursday morning')).toBeLessThan(at('TL last Wednesday'));
  expect(at('TL later in January')).toBeLessThan(at('TL last Wednesday'));
  expect(at('TL last Wednesday')).toBeLessThan(at('TL whenever'));
  await expect(list.getByTestId('action-timeline').filter({ hasText: /overdue|\blate\b|missed/i })).toHaveCount(0);

  // "Today" chosen on an earlier day is not today any more: in the edit form the chip isn't pressed, and one press
  // moves the action to today rather than clearing it.
  const stale = list.getByTestId('intention').filter({ hasText: 'TL last Wednesday' });
  await stale.getByTestId('action-menu').click();
  await page.getByTestId('action-edit').click();
  const staleForm = list.getByTestId('action-edit-form');
  await expect(staleForm.getByTestId('action-when-today')).toHaveAttribute('aria-pressed', 'false');
  await staleForm.getByTestId('action-when-today').click();
  await expect(staleForm.getByTestId('action-when-today')).toHaveAttribute('aria-pressed', 'true');
  await staleForm.getByTestId('action-edit-save').click();
  await expect(stale.getByTestId('action-timeline')).toHaveText('Today');

  // The choice is remembered on this device.
  await page.reload();
  await expect(page.getByTestId('action-list')).toHaveAttribute('data-order', 'timeline');
  await page.getByTestId('action-order-latest').click();
  await expect(list.getByTestId('intention-title').first()).toHaveText('TL whenever');
  await ctx.close();

  const coachCtx = await browser.newContext();
  const coach = await coachCtx.newPage();
  await login(coach, 'maya@dreamcoach.demo');
  await coach.goto(`/dreamers/${lenaId}/intentions`);
  await coach.getByTestId('action-order-timeline').click();
  await expect(coach.getByTestId('action-list')).toHaveAttribute('data-order', 'timeline');
  const staffTitles = await coach.getByTestId('action-list').getByTestId('intention-title').allTextContents();
  expect(staffTitles.indexOf('TL Thursday morning')).toBeLessThan(staffTitles.indexOf('TL whenever'));
  expectTimelineOrder(await shownDays(coach));
  await coachCtx.close();
});
