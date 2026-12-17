/**
 * Dummy data (owner decision #189), end to end in the sample realm: a dummy dreamer takes part in Dream Credits and a
 * survey; the Director turns on "Include dummy data" from the account menu, is told so, sees the strip on every page
 * and the figures change with an "Includes dummy data" mark; opening a dummy dreamer's page shows the notice; the
 * dummy's request is in the queue tagged Dummy and is approved; the phone shows the strip at 390px. The last test
 * deletes every dummy it made, so no other spec ever sees one.
 */
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { laterOnCreditDialog } from './creditDialog';

const PASSWORD = 'dream2026';
const NOTICE = 'This is dummy data, made up for testing.';

test.describe.configure({ mode: 'serial' });

async function signIn(browser: Browser, email: string, password = PASSWORD, phone = false): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } : { viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await laterOnCreditDialog(page);
  await page.goto('/login');
  await page.fill('#email', email);
  await page.fill('#password', password);
  await page.click('button[type=submit]');
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
  return { ctx, page };
}
async function api<T = any>(ctx: BrowserContext, method: 'get' | 'post' | 'delete', path: string, data?: unknown, headers?: Record<string, string>): Promise<T> {
  const r = await ctx.request.fetch(`/api${path}`, { method, data, headers });
  expect(r.ok(), `${method} ${path} → ${r.status()} ${await r.text()}`).toBeTruthy();
  return (await r.json()) as T;
}
/** The Dreamers figure on the Team page, with its line underneath ("active of 11 in the program"). */
const dreamersFigure = async (page: Page) => (await page.getByTestId('director-stat-dreamers').innerText()).replace(/\s+/g, ' ');

let dummy = { id: 0, dreamerId: 0, name: '', email: '', password: '' };
let requestId = 0;
let surveyId = 0;

test('a dummy dreamer takes part: Dream Credits on, a request made, and a survey answered', async ({ browser }) => {
  const { ctx } = await signIn(browser, 'director@dreamcoach.demo');
  const made = await api(ctx, 'post', '/admin/people/dummies', {});
  const a = made.accounts[0];
  dummy = { id: a.person.id, dreamerId: a.person.dreamerId, name: a.person.name, email: a.email, password: a.password };
  // Dream Credits: the Director enrolls them, turns credits on and adds some (dummy data included to find them).
  const programs = await api(ctx, 'get', '/credits/director/programs');
  const program = programs[0].id;
  await ctx.request.post(`/api/credits/director/programs/${program}/enrollments`, { data: { userIds: [dummy.id] } });
  await api(ctx, 'post', '/credits/director/turn-on', { programId: program, userIds: [dummy.id] });
  await api(ctx, 'post', `/credits/director/people/${dummy.id}/adjustments`, { programId: program, kind: 'add', amount: 300, reason: 'For testing', reasonVisible: true });
  // A survey sent with the dummy ticked in.
  const sv = await api(ctx, 'post', '/admin/surveys', { title: `Dummy data check ${Date.now()}`, questions: [{ type: 'yes_no', prompt: 'Is this a test?', required: true }] });
  surveyId = sv.id;
  await api(ctx, 'post', `/admin/surveys/${surveyId}/send`, { orgIds: 'all', views: ['dreamer'], includeDummy: true });
  await ctx.close();

  // The dummy signs in like anyone: Dream Credits are there, and they answer the survey on the page.
  const me = await signIn(browser, dummy.email, dummy.password);
  await me.page.goto('/credits');
  await expect(me.page.locator('main')).toContainText('300');
  const req = await api(me.ctx, 'post', '/credits/requests', { dreamText: 'A practice trip', amount: 100, board: 'yes' });
  requestId = req.id;
  await me.page.goto(`/surveys/${surveyId}`);
  await me.page.getByRole('radio', { name: 'Yes' }).click();
  await me.page.getByTestId('answer-submit').click();
  await expect(me.page.getByTestId('survey-thanks')).toBeVisible();
  await me.ctx.close();
});

test('the Director turns on dummy data: a notice, the strip on every page, figures that change and say so', async ({ browser }) => {
  const { ctx, page } = await signIn(browser, 'director@dreamcoach.demo');
  await page.goto('/director');
  await expect(page.getByTestId('director-overview')).toBeVisible();
  const before = await dreamersFigure(page);
  await expect(page.getByTestId('dummy-data-banner')).toHaveCount(0);
  await expect(page.getByTestId('dummy-data-mark')).toHaveCount(0);
  // Not in the queue while dummy data is left out.
  await page.goto('/director/credits');
  await expect(page.getByTestId('director-credits')).toBeVisible();
  await expect(page.locator(`[data-request-id="${requestId}"]`)).toHaveCount(0);

  await page.goto('/director');
  await page.getByTestId('user-menu').click();
  // The menu closes once it is chosen, like any menu item.
  await page.getByTestId('dummy-data-switch').locator('input').click();
  await expect(page.locator('.toast').filter({ hasText: 'Dummy data is now included' })).toBeVisible();
  await expect(page.getByTestId('dummy-data-banner')).toContainText('Including dummy data');
  await expect.poll(() => dreamersFigure(page)).not.toBe(before);
  await expect(page.getByTestId('dummy-data-mark').first()).toBeVisible();
  await expect(page.getByTestId('director-chart-care').getByTestId('dummy-data-mark')).toBeVisible();

  // The strip follows every page, and the page switches agree.
  for (const path of ['/director/dreamers', '/director/surveys', '/director/explore', '/kpis/team', '/groups', '/director/people']) {
    await page.goto(path);
    await expect(page.getByTestId('dummy-data-banner'), path).toBeVisible();
  }
  await page.goto('/director/surveys');
  await expect(page.getByTestId('dummy-data-switch-page').locator('input')).toBeChecked();

  // The dummy's answer is in the results, tagged, and the results say they include dummy data.
  await page.goto(`/director/surveys/${surveyId}`);
  await expect(page.getByTestId('survey-results')).toBeVisible();
  await expect(page.getByTestId('data-page-switch').getByTestId('dummy-data-mark')).toBeVisible();
  await page.getByTestId('results-tab-people').click();
  await expect(page.locator('.adm-people-grid').getByTestId('dummy-tag')).toBeVisible();

  // The dummy's request waits in the queue, tagged Dummy; the Director approves it.
  await page.goto('/director/credits');
  const row = page.locator(`[data-request-id="${requestId}"]`);
  await expect(row.getByTestId('dummy-tag')).toBeVisible();
  await row.getByTestId('cr-approve').click();
  await expect(page.locator(`[data-request-id="${requestId}"]`)).toHaveCount(0);
  const mine = await api(ctx, 'get', `/credits/director/people/${dummy.id}`);
  expect(mine.requests.find((r: any) => r.id === requestId).status).toBe('approved');

  // Turned off from the strip: gone everywhere, figures back.
  await page.goto('/director');
  await page.getByTestId('dummy-data-off').click();
  await expect(page.getByTestId('dummy-data-banner')).toHaveCount(0);
  await expect.poll(() => dreamersFigure(page)).toBe(before);
  await expect(page.getByTestId('dummy-data-mark')).toHaveCount(0);
  await ctx.close();
});

test('opening a dummy dreamer’s page or their credits shows the notice, once per visit', async ({ browser }) => {
  const { ctx, page } = await signIn(browser, 'director@dreamcoach.demo');
  await page.goto(`/dreamers/${dummy.dreamerId}`);
  await expect(page.locator('.toast').filter({ hasText: NOTICE })).toHaveCount(1);
  await expect(page.locator('.cv-head-name').getByTestId('dummy-tag')).toBeVisible();
  await page.goto(`/director/credits/${dummy.id}`);
  await expect(page.locator('.toast').filter({ hasText: NOTICE })).toBeVisible();
  await expect(page.getByTestId('director-credit-person').getByTestId('dummy-tag').first()).toBeVisible();
  // A real dreamer's page has no such notice.
  const alicia = (await api(ctx, 'get', '/director/dreamers')).find((r: any) => r.dreamer.name.startsWith('Alicia'));
  await page.goto(`/dreamers/${alicia.dreamer.id}`);
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(6500);
  await expect(page.locator('.toast').filter({ hasText: NOTICE })).toHaveCount(0);
  await ctx.close();
});

test('dummy people shown one by one carry the Dummy tag: a coach on the overview and KPIs, a dreamer needing attention', async ({ browser }) => {
  const { ctx, page } = await signIn(browser, 'director@dreamcoach.demo');
  const made = await api(ctx, 'post', '/admin/people/dummies', { views: ['coach'] });
  const coachId = made.accounts[0].person.id as number;
  await page.goto('/director');
  await page.evaluate(() => localStorage.setItem('dc:include-dummy', '1'));
  await page.reload();
  await expect(page.locator(`[data-testid="director-coach-row"][data-coach-id="${coachId}"]`).getByTestId('dummy-tag')).toBeVisible();
  await page.goto('/kpis/team');
  await expect(page.locator(`[data-testid="kpi-team-row"][data-user-id="${coachId}"]`).getByTestId('dummy-tag')).toBeVisible();
  // The Director coaches the dummy dreamer (#188): on My coaching they are tagged in Needs attention, and the figures say
  // they include dummy data.
  await page.goto('/coach');
  await expect(page.getByTestId('needs-attention-item').filter({ hasText: dummy.name }).getByTestId('dummy-tag')).toBeVisible();
  await expect(page.getByTestId('data-page-switch').getByTestId('dummy-data-mark')).toBeVisible();
  await page.getByTestId('dummy-data-off').click();
  await expect(page.getByTestId('data-page-switch').getByTestId('dummy-data-mark')).toHaveCount(0);
  // Left out, the tiles count real people only: a narrowed list never shows the dummy.
  const unseen = page.getByTestId('coach-stat-unseen');
  if (await unseen.count()) {
    await unseen.click();
    await expect(page.getByTestId('your-dreamers-focus')).toBeVisible();
    await expect(page.locator('.cv-list').getByText(dummy.name)).toHaveCount(0);
  }
  await ctx.close();
});

test('on a phone the strip shows at 390px with nothing running off the screen, and Turn off works', async ({ browser }) => {
  const { ctx, page } = await signIn(browser, 'director@dreamcoach.demo', PASSWORD, true);
  await page.goto('/director');
  await page.evaluate(() => localStorage.setItem('dc:include-dummy', '1'));
  await page.reload();
  const strip = page.getByTestId('dummy-data-banner');
  await expect(strip).toBeVisible();
  const box = (await strip.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  for (const path of ['/director', '/director/credits', `/director/surveys/${surveyId}`]) {
    await page.goto(path);
    await expect(strip, path).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), path).toBeLessThanOrEqual(0);
  }
  await page.getByTestId('dummy-data-off').click();
  await expect(strip).toHaveCount(0);
  await ctx.close();
});

test('clean up: the dummy and its survey are deleted', async ({ browser }) => {
  const { ctx } = await signIn(browser, 'director@dreamcoach.demo');
  await api(ctx, 'delete', `/admin/surveys/${surveyId}`);
  const r = await api(ctx, 'delete', '/admin/people/dummies');
  expect(r.kept).toEqual([]);
  await ctx.close();
});
