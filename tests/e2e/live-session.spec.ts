/**
 * A live session built from a reusable plan, with three browsers at once: the coach on a laptop and two dreamers on
 * phones. The coach builds a plan, starts a session from it and runs it; the dreamers are let in on the part the
 * group is on, look around the unlocked parts, come back on their own or are brought back, and answer polls.
 */
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { laterOnCreditDialog } from './creditDialog';

const STAMP = Date.now() % 100000;
const PLAN = `Pulse ${STAMP}`;
const GROUP = `Pulse Circle ${STAMP}`;
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };

async function signedIn(browser: Browser, who: string, options: Parameters<Browser['newContext']>[0] = { viewport: { width: 1280, height: 900 } }): Promise<Page> {
  const ctx = await browser.newContext(options);
  const page = await ctx.newPage();
  await laterOnCreditDialog(page);
  await page.goto('/demo');
  await page.getByTestId(`demo-${who}@dreamcoach.demo`).click();
  await page.click('button[type=submit]');
  await page.waitForURL((u) => !u.pathname.startsWith('/demo') && !u.pathname.startsWith('/login'));
  return page;
}
async function api<T = any>(ctx: BrowserContext, method: 'get' | 'post' | 'patch', path: string, data?: unknown): Promise<T> {
  const r = await ctx.request.fetch(`/api${path}`, { method, data });
  expect(r.ok(), `${method} ${path} → ${r.status()}`).toBeTruthy();
  return (await r.json()) as T;
}
/** A part of the itinerary, by its title (the part before it also names it, on its Next button). */
const part = (page: Page, title: string) => page.getByTestId('it-part').filter({ has: page.locator('.it-title', { hasText: title }) });
const here = (page: Page) => page.locator('[data-testid=it-part][data-state=current]');

test('a live session from a plan: itinerary, locks, looking around, bringing back, polls and the record', async ({ browser }) => {
  test.setTimeout(240_000);
  const coach = await signedIn(browser, 'daniel');
  const owen = await signedIn(browser, 'owen', PHONE);
  const hana = await signedIn(browser, 'hana', PHONE);

  // 1. The coach takes a ready-made plan, adds a poll, moves it up, removes a part and undoes that, and saves.
  await coach.goto('/groups');
  await coach.getByTestId('plans-link').click();
  await coach.getByTestId('starter-card').filter({ hasText: 'Quick pulse' }).getByTestId('starter-use').click();
  await expect(coach.getByTestId('plan-page')).toBeVisible();
  await coach.getByTestId('plan-name').fill(PLAN);
  await expect(coach.getByTestId('plan-row')).toHaveCount(4);
  await coach.getByTestId('plan-add').click();
  await coach.getByTestId('plan-add-poll').click();
  await expect(coach.getByTestId('plan-part-title')).toBeFocused();
  await coach.getByTestId('plan-part-title').fill('Tea or coffee?');
  await coach.getByTestId('plan-poll-option').nth(0).fill('Tea');
  await coach.getByTestId('plan-poll-option').nth(1).fill('Coffee');
  await expect(coach.getByTestId('plan-poll-told')).toContainText('without names');
  await expect(coach.getByTestId('plan-row').nth(3)).toContainText('Tea or coffee?');
  await coach.getByRole('button', { name: 'Move Tea or coffee? up' }).click();
  await expect(coach.getByTestId('plan-row').nth(2)).toContainText('Tea or coffee?');
  await expect(coach.locator('#dc-live-polite')).toContainText('Tea or coffee? is now part 3 of 5.');
  await coach.getByRole('button', { name: 'Edit One thing' }).click();
  await coach.getByTestId('plan-part-remove').click();
  await expect(coach.getByTestId('plan-row')).toHaveCount(4);
  await expect(coach.getByTestId('plan-undo')).toBeFocused();
  await coach.getByTestId('plan-undo').click();
  await expect(coach.getByTestId('plan-row')).toHaveCount(5);
  await expect(coach.getByTestId('plan-row').nth(1)).toContainText('One thing');
  await coach.getByTestId('plan-save').click();
  await expect(coach.getByTestId('plan-save-bar')).toHaveCount(0);

  // A group with both dreamers in it; the session starts from that plan.
  const cctx = coach.context();
  const g = await api<{ id: number }>(cctx, 'post', '/groups', { name: GROUP, kind: 'circle' });
  for (const d of [owen, hana]) {
    const me = await api<{ user: { id: number } }>(d.context(), 'get', '/auth/me');
    await api(cctx, 'post', `/groups/${g.id}/members`, { userId: me.user.id });
  }
  await coach.goto(`/groups/${g.id}`);
  await coach.getByTestId('start-session').click();
  await coach.getByTestId('start-plan').selectOption({ label: `${PLAN} (5 parts)` });
  await coach.getByTestId('start-session-go').click();
  await expect(coach.getByTestId('session-door')).toBeVisible();
  await expect(coach.getByTestId('it-part')).toHaveCount(5);
  const sessionUrl = new URL(coach.url()).pathname;

  // 2. The dreamers ask to join and are let in. They land on the part the group is on, open, and follow.
  for (const d of [owen, hana]) {
    await d.goto('/home');
    await d.getByTestId('group-session-prompt').click();
    await d.getByTestId('request-join').click();
    await expect(d.getByTestId('join-waiting')).toBeVisible();
    await expect(d.getByTestId('session-flow')).toHaveCount(0);
  }
  await expect(coach.getByTestId('approve-join')).toHaveCount(2);
  await coach.getByTestId('approve-join').first().click();
  await expect(coach.getByTestId('approve-join')).toHaveCount(1);
  await coach.getByTestId('approve-join').first().click();
  await expect(coach.getByTestId('room-person')).toHaveCount(2);
  for (const d of [owen, hana]) {
    await expect(here(d)).toContainText('How is your energy today?');
    await expect(here(d)).toHaveClass(/is-open/);
    await expect(here(d).getByTestId('it-here')).toHaveText(/We are here/);
    await expect(d.getByTestId('it-status')).toContainText('with the group');
  }
  await expect(owen.locator('#dc-live-polite')).toContainText('You’re in. The group is on part 1 of 5');

  // 3. A locked part shows its lock and will not open. The coach unlocks it; then it opens, and a bar offers the way back.
  // While it is locked a poll shows as "Poll": its title is its question, and that stays with the coach until it opens.
  const lockedTea = owen.getByTestId('it-part').nth(2);
  await expect(lockedTea.getByTestId('it-locked')).toBeVisible();
  await expect(lockedTea.locator('.it-title')).toHaveText('Poll');
  await expect(owen.getByTestId('member-room')).not.toContainText('Tea or coffee?');
  await expect(lockedTea.getByTestId('it-part-btn')).toHaveAttribute('aria-disabled', 'true');
  await lockedTea.getByTestId('it-part-btn').click({ force: true });
  await expect(lockedTea.getByTestId('it-locked-note')).toContainText('hasn’t opened this part yet');
  await expect(lockedTea.getByTestId('it-panel')).toHaveCount(0);
  const tea = part(owen, 'Tea or coffee?');
  await expect(owen.getByTestId('back-to-group-bar')).toHaveCount(0);

  await part(coach, 'Tea or coffee?').getByTestId('it-part-btn').click();
  await part(coach, 'Tea or coffee?').getByTestId('lock-toggle').click();
  await expect(tea.getByTestId('it-locked')).toHaveCount(0);
  await tea.getByTestId('it-part-btn').click();
  await expect(tea.getByTestId('it-panel')).toBeVisible();
  await expect(owen.getByTestId('it-status')).toContainText('You’re looking at part 3. The group is on part 1.');
  const bar = owen.getByTestId('back-to-group-bar');
  await expect(bar).toBeVisible();
  await expect(owen.getByTestId('back-to-group')).toBeInViewport();
  const barBox = (await bar.boundingBox())!;
  const navBox = (await owen.getByTestId('mobile-nav').boundingBox())!;
  expect(barBox.y + barBox.height, 'the bar sits on top of the bottom nav').toBeLessThanOrEqual(navBox.y + 1);
  expect(barBox.x + barBox.width, 'the bar is inside the screen').toBeLessThanOrEqual(390);
  await expect(coach.getByTestId('room-person').filter({ hasText: 'Owen' }).getByTestId('person-position')).toHaveText('Looking at: Tea or coffee?');
  await expect(coach.getByTestId('room-person').filter({ hasText: 'Hana' }).getByTestId('person-position')).toHaveText('With the group');
  await expect(part(coach, 'Tea or coffee?').getByTestId('it-count')).toContainText('1 here');

  // 4. The coach moves on: Hana follows, Owen stays where he is until he presses "Back to the group".
  await here(coach).getByTestId('it-part-btn').click();
  await coach.getByTestId('next-step').click();
  await expect(here(hana)).toContainText('One thing');
  await expect(here(hana)).toHaveClass(/is-open/);
  await expect(hana.locator('#dc-live-polite')).toContainText('Now: One thing, part 2 of 5.');
  await expect(owen.getByTestId('it-status')).toContainText('You’re looking at part 3. The group is on part 2.');
  await expect(tea.getByTestId('it-panel')).toBeVisible();
  await owen.getByTestId('back-to-group').click();
  await expect(here(owen)).toHaveClass(/is-open/);
  await expect(here(owen)).toContainText('One thing');
  await expect(owen.getByTestId('back-to-group-bar')).toHaveCount(0);
  await expect(owen.getByTestId('it-status')).toContainText('with the group');
  await expect(here(owen).getByTestId('it-part-btn')).toBeFocused();

  // 5. Both look around again. "Bring here" brings one person; "Bring everyone here" the rest. They see and hear it.
  await tea.getByTestId('it-part-btn').click();
  await part(hana, 'How is your energy today?').getByTestId('it-part-btn').click();
  await expect(hana.getByTestId('back-to-group-bar')).toBeVisible();
  await expect(coach.getByTestId('it-away')).toContainText('2 people are looking at another part.');
  await coach.getByTestId('room-person').filter({ hasText: 'Hana' }).getByTestId('bring-one').click();
  await expect(hana.getByTestId('brought-notice')).toContainText('Daniel brought you back to the group.');
  await expect(hana.locator('#dc-live-assertive')).toContainText('brought you back');
  await expect(here(hana)).toHaveClass(/is-open/);
  await expect(owen.getByTestId('brought-notice')).toHaveCount(0);
  await expect(tea.getByTestId('it-panel')).toBeVisible();
  await coach.getByTestId('bring-all').click();
  await expect(owen.getByTestId('brought-notice')).toBeVisible();
  // The notice is docked above the bottom nav, so it is on screen wherever the page has scrolled to.
  await expect(owen.getByTestId('brought-notice')).toBeInViewport({ ratio: 1 });
  const noticeBox = (await owen.getByTestId('brought-notice').boundingBox())!;
  expect(noticeBox.y + noticeBox.height, 'the notice sits on top of the bottom nav').toBeLessThanOrEqual((await owen.getByTestId('mobile-nav').boundingBox())!.y + 1);
  await expect(owen.locator('#dc-live-assertive')).toContainText('Daniel brought you back to the group. Now: One thing.');
  await expect(here(owen)).toHaveClass(/is-open/);
  await expect(owen.getByTestId('back-to-group-bar')).toHaveCount(0);
  await expect(coach.getByTestId('it-away')).toHaveCount(0);
  await expect(coach.getByTestId('it-status')).toContainText('2 of 2 with you');

  // 6. A poll: who sees the answer is said before anything is chosen; one answer each; results after it closes.
  await part(coach, 'Tea or coffee?').getByTestId('it-part-btn').click();
  await part(coach, 'Tea or coffee?').getByTestId('move-here').click();
  await expect(here(owen)).toContainText('Tea or coffee?');
  await expect(here(owen).getByTestId('poll')).toContainText('hasn’t opened this poll yet');
  await coach.getByTestId('poll-open').click();
  await expect(owen.getByTestId('poll-send')).toBeVisible();
  await expect(owen.getByTestId('poll-audience')).toContainText('Daniel and the Director see your answer with your name.');
  await expect(owen.getByTestId('poll-audience')).toContainText('without names, after the poll closes');
  await expect(owen.getByTestId('poll-results')).toHaveCount(0);
  await owen.getByTestId('poll-send').click();
  await expect(here(owen).getByRole('alert')).toContainText('Choose one of the answers.');
  await owen.getByLabel('Tea', { exact: true }).check();
  await owen.getByTestId('poll-send').click();
  await expect(owen.getByTestId('poll-mine')).toContainText('Your answer: Tea');
  await expect(owen.getByTestId('poll-results')).toHaveCount(0);
  await expect(coach.getByTestId('poll-count')).toContainText('1 of 2 have answered');
  await expect(coach.getByTestId('poll-waiting')).toContainText('Hana');
  await expect(coach.getByTestId('poll-results')).toContainText('Tea');
  await expect(coach.getByTestId('poll-results').locator('.bar').first()).toBeVisible();
  await coach.getByTestId('poll-close').click();
  await expect(owen.getByTestId('poll-results')).toContainText('1 · 100%');
  await expect(hana.getByTestId('poll-results')).toContainText('Tea');
  await expect(hana.getByTestId('poll-mine')).toContainText('You didn’t answer this one.');
  // Without names: nobody else's name reaches Hana's screen.
  await expect(hana.getByTestId('member-room')).not.toContainText('Owen');

  // 7. A quick poll: the dreamers' screens move to it on their own.
  await coach.getByTestId('quick-poll').click();
  await coach.getByTestId('quick-poll-title').fill('How is the pace?');
  await coach.getByTestId('quick-poll-kind').getByRole('button', { name: '0 to 10' }).click();
  await coach.getByTestId('quick-poll-send').click();
  await expect(coach.getByTestId('it-part')).toHaveCount(6);
  for (const d of [owen, hana]) {
    await expect(here(d)).toContainText('How is the pace?');
    await expect(here(d)).toHaveClass(/is-open/);
  }
  await owen.getByRole('radio', { name: /^7/ }).click();
  await owen.getByTestId('poll-send').click();
  await expect(owen.getByTestId('poll-mine')).toContainText('7 out of 10');
  await expect(here(coach).getByTestId('poll-count')).toContainText('1 of 2 have answered');
  await expect(here(coach).getByTestId('poll-results')).toContainText('7 out of 10');

  // 8. The coach ends the session. The record keeps the poll results, and can be saved as a new plan.
  await coach.getByTestId('session-more').click();
  await coach.getByTestId('end-session-menu').click();
  await coach.getByRole('button', { name: 'End session' }).click();
  await expect(coach.getByTestId('session-summary')).toContainText('2 people attended');
  await expect(owen.getByTestId('it-status')).toContainText('This session has ended.');
  await coach.goto(`/groups/${g.id}`);
  await coach.getByTestId('group-session-row').first().click();
  await expect(coach).toHaveURL(new RegExp(`${sessionUrl}$`));
  await part(coach, 'Tea or coffee?').getByTestId('it-part-btn').click();
  await expect(part(coach, 'Tea or coffee?').getByTestId('poll-results')).toContainText('1 · 100%');
  await part(coach, 'Tea or coffee?').getByTestId('poll-names').locator('summary').click();
  await expect(part(coach, 'Tea or coffee?').getByTestId('poll-names')).toContainText('Owen');
  await coach.getByTestId('session-more').click();
  await coach.getByTestId('save-as-plan').click();
  await expect(coach.getByTestId('save-plan-name')).toHaveValue(new RegExp(`^${PLAN} \\(as run .+\\)$`));
  await coach.getByTestId('save-plan-name').fill(`${PLAN} as run`);
  await coach.getByTestId('save-plan-go').click();
  await expect(coach.getByTestId('save-plan-form')).toHaveCount(0);
  await coach.goto('/groups/plans');
  await expect(coach.getByTestId('plan-card').filter({ hasText: `${PLAN} as run` })).toContainText('6 parts');
  // The plan the session started from was not changed by the quick poll.
  await expect(coach.getByTestId('plan-card').filter({ hasText: PLAN }).filter({ hasNotText: 'as run' })).toContainText('5 parts');

  for (const p of [coach, owen, hana]) await p.context().close();
});
