/**
 * Dream Credits end to end: the Director's request queue, turning credits on from an org
 * checklist, dropping a person, Marcus's survey banner and on-open dialog, the ledger
 * tooltip (hover, keyboard, tap), what owen and a coach never see, phone layouts and
 * calm wording on every credit page.
 *
 * Serial and stateful: later tests rely on the sample data the earlier ones leave alone
 * (each test changes only the people it is about).
 */
import { test, expect, type Page, type Browser, type BrowserContext } from '@playwright/test';
import { laterOnCreditDialog } from './creditDialog';

const PASSWORD = 'dream2026';
const RETURN_NOTE = `Could you say a little more about the dinner plan? Then send it again. ${Date.now()}`;
const DROP_NOTE = `Moved to a job across town. ${Date.now()}`;
const ALARM = /overdue|past due|urgent/i;
const DREAMER_PAGES = ['/home', '/dreams', '/intentions', '/care', '/journal', '/credits', '/program', '/sessions', '/groups', '/surveys'];

test.describe.configure({ mode: 'serial' });

async function login(page: Page, email: string) {
  await page.goto('/login');
  await page.fill('#email', email);
  await page.fill('#password', PASSWORD);
  await page.click('button[type=submit]');
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
}
async function session(browser: Browser, email: string, opts: { phone?: boolean; keepDialog?: boolean } = {}) {
  const ctx = await browser.newContext(opts.phone ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } : { viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  // The once-per-tab Dream Credits dialog (Alicia, Marcus, Hana) is its own test; elsewhere press "Later".
  if (!opts.keepDialog) await laterOnCreditDialog(page);
  await login(page, email);
  return { ctx, page };
}
async function api<T = any>(ctx: BrowserContext, method: 'get' | 'post', path: string, data?: unknown): Promise<T> {
  const r = await ctx.request.fetch(`/api${path}`, { method, data });
  expect(r.ok(), `${method} ${path} → ${r.status()}`).toBeTruthy();
  return (await r.json()) as T;
}
async function personId(ctx: BrowserContext, name: RegExp): Promise<number> {
  const o = await api(ctx, 'get', '/credits/director/overview');
  const p = o.people.find((x: any) => name.test(x.name));
  expect(p, `${name} in the People table`).toBeTruthy();
  return p.userId;
}
async function goSettled(page: Page, path: string) {
  await page.goto(path);
  await page.waitForLoadState('networkidle');
  // The locator handler presses "Later" before this assertion if the on-open dialog is up.
  await expect(page.getByTestId('credit-dialog')).toHaveCount(0);
}
async function mainText(page: Page) {
  return (await page.locator('main').innerText()).replace(/\s+/g, ' ');
}
async function expectNoSideScroll(page: Page, where: string) {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(over, `${where}: no sideways scroll at 390`).toBeLessThanOrEqual(0);
}

test('Director approves one request and returns another with a note; the dreamer sees the note', async ({ browser }) => {
  const { ctx, page } = await session(browser, 'director@dreamcoach.demo');
  await page.goto('/director/credits');
  await expect(page.getByTestId('cr-tab-requests')).toBeVisible();
  const before = (await api(ctx, 'get', '/auth/me')).pendingCreditRequests as number;
  expect(before).toBeGreaterThanOrEqual(2);

  const sam = page.locator('[data-testid=cr-request][data-status=requested]', { hasText: 'Sam' });
  await sam.getByTestId('cr-approve').click();
  await expect(page.locator('.toast').last()).toBeVisible();
  await expect(page.locator('[data-testid=cr-request][data-status=requested]', { hasText: 'Sam' })).toHaveCount(0);

  const grace = page.locator('[data-testid=cr-request][data-status=requested]', { hasText: 'Grace' });
  await grace.getByTestId('cr-return').click();
  // The note is required.
  await page.getByTestId('cr-return-send').click();
  await expect(page.locator('.modal [role=alert]')).toBeVisible();
  await expect(page.locator('.modal')).toBeVisible();
  await page.getByTestId('cr-return-note').fill(RETURN_NOTE);
  await page.getByTestId('cr-return-send').click();
  await expect(page.locator('.modal')).toHaveCount(0);
  await expect(page.locator('[data-testid=cr-request][data-status=requested]', { hasText: 'Grace' })).toHaveCount(0);
  await expect.poll(async () => (await api(ctx, 'get', '/auth/me')).pendingCreditRequests).toBe(before - 2);

  const all = await api(ctx, 'get', '/credits/director/requests?status=all');
  const list = Array.isArray(all) ? all : all.requests;
  expect(list.find((r: any) => /Sam/.test(r.name) && r.status === 'approved')).toBeTruthy();
  expect(list.find((r: any) => /Grace/.test(r.name) && r.status === 'returned' && r.directorNote === RETURN_NOTE)).toBeTruthy();
  await ctx.close();

  // Grace sees "Returned" with the Director's note, and never the Director's name.
  const g = await session(browser, 'grace@dreamcoach.demo');
  await goSettled(g.page, '/credits');
  const returned = g.page.locator('[data-testid=cr-my-request][data-status=returned]', { hasText: RETURN_NOTE });
  await expect(returned).toBeVisible();
  await expect(returned.getByTestId('cr-my-request-status')).toHaveText(/Returned/);
  await expect(returned.getByTestId('cr-my-request-note')).toContainText('Note from the Director');
  const mine = await api(g.ctx, 'get', '/credits/me');
  expect(JSON.stringify(mine)).not.toContain('decidedByName');
  await g.ctx.close();
});

test('Director turns credits on for an org from the checklist and unticks one person', async ({ browser }) => {
  const { ctx, page } = await session(browser, 'director@dreamcoach.demo');
  const samId = await personId(ctx, /^Sam /);
  const darnellId = (await api(ctx, 'get', '/credits/director/candidates')).people.find((p: any) => /^Darnell/.test(p.name)).userId as number;
  // Sam's credits go off first, so Cedar Court has two people who can be turned on: Sam and Darnell.
  await api(ctx, 'post', `/credits/director/people/${samId}/credits`, { on: false, note: 'Checking the checklist.' });
  const samBefore = (await api(ctx, 'get', `/credits/director/people/${samId}`)).ledger.totals;

  await page.goto('/director/credits?tab=turn-on');
  await page.getByTestId('cr-on-source').selectOption({ label: 'Cedar Court' });
  const row = (name: string) => page.getByTestId('cr-on-person').filter({ hasText: name });
  await expect(row('Sam')).toBeVisible();
  // Everyone who can be turned on starts ticked; people already on are shown but can't be picked.
  await expect(row('Sam').locator('input')).toBeChecked();
  await expect(row('Darnell').locator('input')).toBeChecked();
  await expect(row('Hana').locator('input')).toBeDisabled();
  await expect(row('Hana')).toContainText('Already on');

  await row('Darnell').locator('input').uncheck();
  await expect(page.getByTestId('cr-on-submit')).toHaveText(/Turn on for 1 person/);
  await page.getByTestId('cr-on-submit').click();
  await expect(page.getByTestId('cr-on-result')).toContainText('Turned on for 1 person');

  const o = await api(ctx, 'get', '/credits/director/overview');
  expect(o.people.find((p: any) => p.userId === samId).creditsOn).toBe(true);
  const darnell = o.people.find((p: any) => p.userId === darnellId);
  expect(darnell?.creditsOn ?? false).toBe(false);
  // Sam keeps what he had earned: the earlier count-from month stays.
  const samAfter = (await api(ctx, 'get', `/credits/director/people/${samId}`)).ledger.totals;
  expect(samAfter.availableNow).toBe(samBefore.availableNow);
  await ctx.close();

  // Darnell still sees nothing about credits.
  const d = await session(browser, 'darnell@dreamcoach.demo');
  expect((await api(d.ctx, 'get', '/auth/me')).credits).toBeNull();
  await d.ctx.close();
});

test('Director drops a person with a reason; they still sign in and see their dreams, nothing about credits', async ({ browser }) => {
  const { ctx, page } = await session(browser, 'director@dreamcoach.demo');
  const tamsinId = await personId(ctx, /^Tamsin/);
  await page.goto(`/director/credits/${tamsinId}`);
  await expect(page.getByTestId('director-credit-person')).toBeVisible();
  await page.getByTestId('cr-enrollment').filter({ has: page.getByTestId('cr-drop') }).getByTestId('cr-drop').click();
  await expect(page.getByTestId('cr-drop-dialog')).toBeVisible();
  await page.getByTestId('cr-drop-reason-left_company').locator('input').check();
  // Following the policy, leaving the company turns credits off and forfeits what's unused.
  await expect(page.getByTestId('cr-drop-creditsOff').locator('input')).toBeChecked();
  await expect(page.getByTestId('cr-drop-forfeit').locator('input')).toBeChecked();
  await page.getByTestId('cr-drop-note').fill(DROP_NOTE);
  await page.getByTestId('cr-drop-save').click();
  await expect(page.locator('.modal')).toHaveCount(0);
  await expect(page.getByTestId('cr-dropped-chip').first()).toBeVisible();
  await expect(page.getByTestId('cr-visibility')).toContainText(/sees nothing about Dream Credits/);
  await expect(page.locator('[data-testid=cr-enrollment][data-status=dropped]')).toContainText(DROP_NOTE);

  const detail = await api(ctx, 'get', `/credits/director/people/${tamsinId}`);
  expect(detail.creditsVisible).toBe(false);
  expect(detail.enrollments.some((e: any) => e.status === 'dropped' && e.dropReason === 'left_company')).toBe(true);
  // The Director still has her history, and the People table's Dropped filter finds her.
  expect(detail.ledger.buckets.length).toBeGreaterThan(0);
  await page.goto('/director/credits?tab=people');
  await page.getByRole('button', { name: /^Dropped/ }).click();
  await expect(page.getByTestId('cr-person-row').filter({ hasText: 'Tamsin' }).getByTestId('cr-dropped-chip')).toBeVisible();
  await ctx.close();

  const t = await session(browser, 'tamsin@dreamcoach.demo');
  await goSettled(t.page, '/home');
  await expect(t.page.getByTestId('home-page')).toBeVisible();
  expect(await mainText(t.page)).not.toMatch(/credit/i);
  await expect(t.page.locator('a[href="/credits"]')).toHaveCount(0);
  await goSettled(t.page, '/dreams');
  await expect(t.page.getByTestId('dream-card').first()).toBeVisible();
  expect(await mainText(t.page)).not.toMatch(/credit/i);
  await goSettled(t.page, '/credits');
  expect(await mainText(t.page)).not.toMatch(/credit/i);
  const me = await api(t.ctx, 'get', '/auth/me');
  expect(me.credits).toBeNull();
  expect((await t.ctx.request.get('/api/credits/me')).status()).toBe(404);
  await t.ctx.close();
});

test('the ledger tooltip shows on hover, on keyboard focus and on tap', async ({ browser }) => {
  const { ctx, page } = await session(browser, 'theo@dreamcoach.demo');
  await goSettled(page, '/credits');
  const missed = page.locator('[data-testid=cr-my-month][data-state=missed]').first();
  await missed.scrollIntoViewIfNeeded();
  const open = page.locator('[role=tooltip]:not([hidden])');
  await expect(open).toHaveCount(0);

  await missed.hover();
  await expect(open).toHaveCount(1);
  await expect(open).toContainText(/one-on-one/);
  const desc = await missed.getAttribute('aria-describedby');
  expect(desc).toBeTruthy();
  await expect(page.locator(`[id="${desc}"]`)).toHaveAttribute('role', 'tooltip');
  await page.mouse.move(2, 2);
  await expect(open).toHaveCount(0);

  await missed.focus();
  await expect(open).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(open).toHaveCount(0);
  await ctx.close();

  const phone = await session(browser, 'theo@dreamcoach.demo', { phone: true });
  await goSettled(phone.page, '/credits');
  const tile = phone.page.locator('[data-testid=cr-my-month][data-state=missed]').last();
  await tile.scrollIntoViewIfNeeded();
  await tile.tap();
  const tip = phone.page.locator('[role=tooltip]:not([hidden])');
  await expect(tip).toHaveCount(1);
  const box = (await tip.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  await phone.page.locator('h1').first().tap();
  await expect(tip).toHaveCount(0);
  await phone.ctx.close();
});

test('owen and a coach see nothing about credits', async ({ browser }) => {
  const { ctx, page } = await session(browser, 'owen@dreamcoach.demo');
  expect((await api(ctx, 'get', '/auth/me')).credits).toBeNull();
  for (const path of ['/home', '/dreams', '/program', '/surveys', '/credits']) {
    await goSettled(page, path);
    expect(await page.locator('body').innerText(), `owen ${path}`).not.toMatch(/credit/i);
  }
  await expect(page.locator('a[href="/credits"]')).toHaveCount(0);
  expect((await ctx.request.get('/api/credits/me')).status()).toBe(404);
  await ctx.close();

  const phone = await session(browser, 'owen@dreamcoach.demo', { phone: true });
  await goSettled(phone.page, '/home');
  await phone.page.getByTestId('nav-more').click();
  await expect(phone.page.getByTestId('more-sheet')).toBeVisible();
  expect(await phone.page.getByTestId('more-sheet').innerText()).not.toMatch(/credit/i);
  await phone.ctx.close();

  const coach = await session(browser, 'maya@dreamcoach.demo');
  await coach.page.waitForLoadState('networkidle');
  expect(await coach.page.locator('body').innerText()).not.toMatch(/credit/i);
  const me = await api(coach.ctx, 'get', '/auth/me');
  expect(me.credits).toBeNull();
  expect(me.pendingCreditRequests ?? 0).toBe(0);
  await coach.page.locator('a[href^="/dreamers/"]').first().click();
  await coach.page.waitForLoadState('networkidle');
  expect(await coach.page.locator('body').innerText()).not.toMatch(/credit/i);
  await expect(coach.page.getByTestId('staff-dreamer-credits')).toHaveCount(0);
  expect((await coach.ctx.request.get('/api/credits/director/overview')).status()).toBe(403);
  expect((await coach.ctx.request.get('/api/credits/me')).status()).toBe(404);
  await coach.page.goto('/credits');
  await coach.page.waitForLoadState('networkidle');
  expect(new URL(coach.page.url()).pathname).not.toBe('/credits');
  await coach.ctx.close();
});

test('no sideways scroll at 390 and calm wording on every credit page', async ({ browser }) => {
  const a = await session(browser, 'alicia@dreamcoach.demo', { phone: true });
  for (const path of ['/credits', '/program', '/home']) {
    await goSettled(a.page, path);
    if (path === '/credits') await expect(a.page.getByTestId('cr-my-ledger')).toBeVisible();
    if (path === '/program') await expect(a.page.getByTestId('my-program')).toBeVisible();
    if (path !== '/home') await expectNoSideScroll(a.page, `alicia ${path}`);
    expect(await mainText(a.page), `alicia ${path}`).not.toMatch(ALARM);
  }
  // Alicia's expiry is the most pressing case; its words stay calm and name the date.
  await goSettled(a.page, '/credits');
  await expect(a.page.getByTestId('cr-my-expiry-signal')).toContainText(/usable until|can be used until/i);
  await a.ctx.close();

  const d = await session(browser, 'director@dreamcoach.demo', { phone: true });
  const aliciaId = await personId(d.ctx, /^Alicia/);
  const marcusId = await personId(d.ctx, /^Marcus/);
  for (const path of ['/director/credits', '/director/credits?tab=people', '/director/credits?tab=turn-on', `/director/credits/${aliciaId}`, `/director/credits/${marcusId}`, '/director/programs']) {
    await goSettled(d.page, path);
    await expectNoSideScroll(d.page, path);
    expect(await mainText(d.page), path).not.toMatch(ALARM);
  }
  await d.ctx.close();

  const m = await session(browser, 'marcus@dreamcoach.demo', { phone: true });
  for (const path of ['/credits', '/program']) {
    await goSettled(m.page, path);
    await expectNoSideScroll(m.page, `marcus ${path}`);
    expect(await mainText(m.page), `marcus ${path}`).not.toMatch(ALARM);
  }
  await m.ctx.close();
});

test('marcus sees the survey banner on every page and the on-open dialog, then answers the closed survey', async ({ browser }) => {
  const { ctx, page } = await session(browser, 'marcus@dreamcoach.demo', { keepDialog: true });
  const dialog = page.getByTestId('credit-dialog');
  await expect(dialog).toBeVisible();
  await expect(page.locator('.modal')).toContainText('Mid-program survey');
  expect(await page.locator('.modal').innerText()).not.toMatch(ALARM);
  await page.getByTestId('credit-dialog-later').click();
  await expect(dialog).toHaveCount(0);

  for (const path of DREAMER_PAGES) {
    await page.goto(path);
    await expect(page.getByTestId('credit-signal-survey'), `banner on ${path}`).toBeVisible();
    await expect(page.getByTestId('credit-signal-survey')).toContainText('Mid-program survey');
    // Shown once per tab.
    await expect(dialog).toHaveCount(0);
  }

  // A new tab (a new app open) shows the dialog again; its button goes straight to the survey.
  const again = await ctx.newPage();
  await again.goto('/home');
  await expect(again.getByTestId('credit-dialog')).toBeVisible();
  await again.getByTestId('credit-dialog-go').click();
  await again.waitForURL(/\/surveys\/\d+/);
  await again.close();

  await page.goto('/home');
  await page.getByTestId('credit-signal-survey-go').click();
  await page.waitForURL(/\/surveys\/\d+/);
  await expect(page.getByTestId('survey-answer')).toBeVisible();
  await expect(page.getByTestId('credit-signals')).toHaveCount(0);
  await expect(page.getByTestId('survey-credits-note')).toBeVisible();
  // Closed for everyone else, still open to him.
  await expect(page.getByTestId('survey-answer')).toContainText('It has closed for others, and stays open to you.');

  for (const card of await page.getByTestId('answer-question').all()) {
    await card.locator('button:not([disabled]), input[type=radio], label').first().click();
  }
  await page.getByTestId('answer-submit').click();
  await expect(page.getByTestId('survey-thanks')).toBeVisible();

  await expect.poll(async () => (await api(ctx, 'get', '/auth/me')).credits?.blockingSurveys?.length ?? 0).toBe(0);
  for (const path of ['/home', '/dreams', '/credits']) {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    await expect(page.getByTestId('credit-signal-survey'), `no banner on ${path}`).toHaveCount(0);
  }
  await ctx.close();
});
