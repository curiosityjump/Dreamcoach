/**
 * Dream Team KPIs end to end: a coach sets a KPI of her own and logs a value; the Director starts a Dream Team
 * KPI review with her, records a value, a comment, a commitment and private notes, and completes it; the coach
 * then reads the review, never sees the private notes, and ticks her commitment. Two browsers, one each.
 */
import { test, expect, type Browser, type Page } from '@playwright/test';
import { laterOnCreditDialog } from './creditDialog';

const KPI = `Dream check-ins sent ${Date.now() % 100000}`;
const PRIVATE = 'Keep an eye on workload before adding more.';

async function signedIn(browser: Browser, who: string, viewport = { width: 1280, height: 900 }, timezoneId?: string): Promise<Page> {
  const ctx = await browser.newContext({ viewport, ...(timezoneId ? { timezoneId } : {}) });
  const page = await ctx.newPage();
  await laterOnCreditDialog(page);
  await page.goto('/demo');
  await page.getByTestId(`demo-${who}@dreamcoach.demo`).click();
  await page.click('button[type=submit]');
  await page.waitForURL((u) => !u.pathname.startsWith('/demo') && !u.pathname.startsWith('/login'));
  return page;
}

test('a coach sets and logs a KPI; a Dream Team KPI review is run, completed and read back', async ({ browser }) => {
  test.setTimeout(120_000);
  const coach = await signedIn(browser, 'priya', { width: 390, height: 844 });
  const director = await signedIn(browser, 'director');

  // The coach adds a KPI of her own from the nav and logs a first value.
  await coach.getByRole('navigation', { name: 'Main' }).last().getByRole('link', { name: 'My KPIs' }).click();
  await expect(coach.getByTestId('kpis-page')).toBeVisible();
  await coach.getByTestId('add-kpi').click();
  await coach.getByTestId('kpi-name').fill(KPI);
  await coach.getByTestId('kpi-unit').fill('messages');
  await coach.getByTestId('kpi-target').fill('10');
  await coach.getByTestId('kpi-save').click();
  const card = coach.getByTestId('kpi-card').filter({ hasText: KPI });
  await expect(card).toContainText('Nothing logged yet');
  await expect(card.getByTestId('kpi-due')).toBeVisible();
  await card.getByTestId('kpi-log-value').fill('6');
  await card.getByTestId('kpi-log-save').click();
  await expect(card.getByTestId('kpi-latest')).toHaveText('6 messages');
  await expect(card.getByTestId('kpi-status')).toHaveText('Off target');
  await expect(card.getByTestId('kpi-due')).toHaveCount(0);

  // The Director finds her on the team page and starts the review.
  await director.getByRole('navigation', { name: 'Main' }).first().getByRole('link', { name: 'KPIs', exact: true }).click();
  await expect(director.getByTestId('kpi-team-page')).toBeVisible();
  await director.getByTestId('kpi-team-row').filter({ hasText: 'Priya' }).getByTestId('start-kpi-review').click();
  // Starting a review asks first: the other person sees it straight away.
  await director.getByRole('button', { name: 'Start review', exact: true }).click();
  await expect(director.getByRole('heading', { name: 'Dream Team KPI review' })).toBeVisible();
  await expect(director.getByTestId('review-status')).toContainText('Under way');

  // A value and a comment on her new KPI, shared notes, a commitment, and private notes.
  const item = director.getByTestId('review-item').filter({ hasText: KPI });
  await item.getByTestId('review-value').fill('11');
  await item.getByTestId('record-value').click();
  await expect(item.getByTestId('kpi-status')).toHaveText('On target');
  await item.getByTestId('review-comment').fill('Up from 6. The Monday reminder is working.');
  await item.getByTestId('review-comment').blur();
  await expect(item.getByTestId('save-state').last()).toHaveText('Saved');
  await director.getByTestId('review-notes').fill('Good month. Talked about keeping Mondays free for messages.');
  await director.getByTestId('review-notes').blur();
  await director.getByTestId('new-commitment').fill('Block Monday mornings for check-in messages');
  await director.getByTestId('add-commitment').click();
  await expect(director.getByTestId('commitment')).toHaveCount(1);
  await director.getByTestId('review-private-notes').fill(PRIVATE);
  await director.getByTestId('review-private-notes').blur();
  await expect(director.getByTestId('review-private-card')).toContainText('Only Directors see this');
  await expect(director.getByTestId('review-private-card').getByTestId('save-state')).toHaveText('Saved');
  await expect(director.getByTestId('review-commitments').getByTestId('save-state')).toHaveText('Saved');

  // While it is live the coach's list shows it; her page follows along without a reload.
  await expect(coach.getByTestId('kpi-review-row').first()).toContainText('Under way', { timeout: 30_000 });
  await coach.getByTestId('kpi-review-row').first().click();
  await expect(coach.getByTestId('review-notes-text')).toContainText('keeping Mondays free');

  // Typing survives the regular refresh of a live review.
  await director.getByTestId('review-notes').pressSequentially(' More');
  await director.waitForTimeout(6_000);
  await expect(director.getByTestId('review-notes')).toHaveValue(/keeping Mondays free for messages\. More$/);

  await director.getByTestId('complete-review').click();
  await director.getByRole('button', { name: 'Complete review' }).last().click();
  await expect(director.getByTestId('review-status')).toContainText('Completed');
  await expect(director.getByTestId('reopen-review')).toBeVisible();
  await director.reload();
  await expect(director.getByTestId('review-private-notes')).toHaveValue(PRIVATE);

  // The coach reads the completed review: everything but the private notes, and she ticks her commitment.
  await expect(coach.getByTestId('review-status')).toContainText('Completed', { timeout: 40_000 });
  await expect(coach.getByTestId('review-recorded')).toHaveText('11 messages');
  await expect(coach.getByTestId('review-comment-text')).toContainText('The Monday reminder is working.');
  await expect(coach.getByTestId('review-private-card')).toHaveCount(0);
  await expect(coach.getByTestId('review-private-notes')).toHaveCount(0);
  await expect(coach.locator('body')).not.toContainText(PRIVATE);
  await expect(coach.locator('body')).not.toContainText('Only Directors see this');
  await expect(coach.getByTestId('review-notes')).toHaveCount(0);
  const tick = coach.getByTestId('commitment').getByRole('checkbox');
  await tick.click();
  await expect(tick).toHaveAttribute('aria-checked', 'true');
  await expect(coach.getByTestId('review-commitments')).toContainText('1 of 1 done');

  // Her KPI now carries the value recorded in the review, and the review sits in her history.
  await coach.goto('/kpis');
  await expect(coach.getByTestId('kpi-card').filter({ hasText: KPI }).getByTestId('kpi-latest')).toHaveText('11 messages');
  await expect(coach.getByTestId('kpi-review-row').first()).toContainText('1 of 1 commitment done');

  // A coach cannot open the team page or anyone else's KPIs.
  await coach.goto('/kpis/team');
  await expect(coach.getByText('This page is for Directors')).toBeVisible();
});

test('a Director’s own reviews are their own, and a past review reads as it stood on the day', async ({ browser }) => {
  const director = await signedIn(browser, 'director');
  // "My reviews" on the Director's own KPIs lists reviews of the Director, not of the people they reviewed.
  await director.goto('/kpis');
  await expect(director.getByTestId('kpi-reviews')).toContainText('My reviews');
  await expect(director.getByTestId('kpi-reviews')).toContainText('When your Director runs a Dream Team KPI review with you');
  await expect(director.getByTestId('kpi-reviews').getByTestId('kpi-review-row')).toHaveCount(0);

  // Maya's sample review from three weeks ago: newer values have been logged since, and the record does not move.
  await director.goto('/kpis/team');
  await director.getByTestId('kpi-team-row').filter({ hasText: 'Maya' }).getByRole('link', { name: /Maya Thompson/ }).click();
  await director.getByTestId('kpi-reviews').getByTestId('kpi-review-row').filter({ hasText: 'Completed' }).first().click();
  await expect(director.getByTestId('review-meta')).toHaveText(/^With Maya Thompson · started .+ · completed [^·]+$/);
  const sessions = director.getByTestId('review-item').filter({ hasText: 'Sessions held per week' });
  await expect(sessions.getByTestId('review-before')).toHaveText(/Before this review\s*6 sessions/);
  await expect(sessions.getByTestId('review-recorded')).toHaveText('6 sessions');
  const notes = director.getByTestId('review-item').filter({ hasText: 'Session notes completed within 24h' });
  await expect(notes.getByTestId('review-before')).toHaveText(/Before this review\s*86%/);
  await expect(notes.getByTestId('review-recorded')).toHaveText('92%');
  await expect(director.getByTestId('review-item').filter({ hasText: 'Days to first session' }).getByTestId('review-before')).toContainText('Value at the time');
  await expect(director.getByTestId('kpi-due')).toHaveCount(0);
  // A completed review is history: there is no way to discard it.
  await expect(director.getByTestId('discard-review')).toHaveCount(0);
});

test('the Director’s nav fits a small laptop, and on a phone keeps everything in the bar or under More', async ({ browser }) => {
  for (const width of [1024, 1180]) {
    const page = await signedIn(browser, 'director', { width, height: 800 });
    await page.goto('/kpis/team');
    await expect(page.getByTestId('kpi-team-page')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `no sideways scroll at ${width}px`).toBeLessThanOrEqual(width);
    const menu = await page.getByTestId('user-menu').boundingBox();
    expect(menu!.x + menu!.width).toBeLessThanOrEqual(width);
    await expect(page.getByRole('navigation', { name: 'Main' }).first().getByRole('link', { name: 'My coaching' })).toBeInViewport();
    await page.context().close();
  }
  // On a phone nothing scrolls sideways: four places in the bar, the rest one tap away under More,
  // which is marked when the page you are on lives inside it.
  const phone = await signedIn(browser, 'director', { width: 390, height: 844 });
  const nav = phone.getByRole('navigation', { name: 'Main' }).last();
  await expect(nav.getByRole('link', { name: 'KPIs', exact: true })).toBeInViewport();
  await nav.getByRole('link', { name: 'KPIs', exact: true }).click();
  await expect(phone.getByTestId('kpi-team-page')).toBeVisible();
  await expect(nav.getByRole('link', { name: 'KPIs', exact: true })).toHaveAttribute('aria-current', 'page');
  await phone.getByTestId('nav-more').click();
  await phone.getByTestId('more-sheet').getByRole('link', { name: /^Projects/ }).click();
  await expect(phone).toHaveURL(/\/projects$/);
  await expect(phone.getByTestId('nav-more')).toHaveClass(/active/);
  // Sideways overflow is clipped by the page, so scrollWidth cannot see it; tests/e2e/mobile-layout.spec.ts measures the boxes.
  expect(await phone.getByTestId('nav-more').evaluate((el) => el.getBoundingClientRect().right), 'the bottom bar ends inside the screen').toBeLessThanOrEqual(390);
});

test('logging far from UTC: an empty field, a back-dated day that stays that day, and Escape that cancels only the edit', async ({ browser }) => {
  const coach = await signedIn(browser, 'daniel', { width: 1280, height: 900 }, 'Pacific/Auckland');
  const name = `Evening calls ${Date.now() % 100000}`;
  await coach.goto('/kpis');
  await coach.getByTestId('add-kpi').click();
  await coach.getByTestId('kpi-name').fill(name);
  await coach.getByTestId('kpi-save').click();
  const card = coach.getByTestId('kpi-card').filter({ hasText: name });
  // Nothing in the field looks like a value already typed.
  for (const input of await coach.getByTestId('kpi-log-value').all()) expect(await input.getAttribute('placeholder')).toBeNull();
  await expect(card.getByTestId('kpi-log-save')).toBeDisabled();

  const day = await coach.evaluate(() => { const d = new Date(Date.now() - 9 * 86400000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
  const shown = await coach.evaluate((iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }), day);
  await card.getByTestId('kpi-log-value').fill('4');
  await card.getByTestId('kpi-log-more').click();
  await card.getByTestId('kpi-log-date').fill(day);
  await card.getByTestId('kpi-log-save').click();
  await expect(card.getByTestId('kpi-latest')).toHaveText('4');
  await expect(card).toContainText(`Logged ${shown}`);
  await expect(card.getByTestId('kpi-due')).toBeVisible();
  // Logged now, it counts for this week where the coach is.
  await card.getByTestId('kpi-log-value').fill('5');
  await card.getByTestId('kpi-log-save').click();
  await expect(card.getByTestId('kpi-latest')).toHaveText('5');
  await expect(card.getByTestId('kpi-due')).toHaveCount(0);

  await card.getByTestId('kpi-history').click();
  const history = coach.getByTestId('kpi-history-list');
  await history.getByTestId('edit-entry').last().click();
  await expect(coach.getByTestId('entry-date')).toHaveValue(day);
  await coach.getByTestId('entry-value').fill('40');
  await coach.keyboard.press('Escape');
  await expect(coach.getByTestId('entry-edit-form')).toHaveCount(0);
  await expect(history).toBeVisible();
  await expect(history.getByTestId('kpi-entry').last()).toContainText('4');
  await coach.keyboard.press('Escape');
  await expect(history).toHaveCount(0);
});

test('commitments in a review: long ones read in full, removing can be undone, and a discarded review closes on the other screen', async ({ browser }) => {
  const director = await signedIn(browser, 'director');
  const coach = await signedIn(browser, 'daniel');
  await director.goto('/kpis/team');
  await director.getByTestId('kpi-team-row').filter({ hasText: 'Daniel' }).getByTestId('start-kpi-review').click();
  // Starting a review asks first: the other person sees it straight away.
  await director.getByRole('button', { name: 'Start review', exact: true }).click();
  await expect(director.getByTestId('review-status')).toContainText('Under way');
  const long = 'Write notes the same day, even when it is a long day and the last session runs late into the evening';
  for (const text of [long, 'Offer two evening slots']) {
    await director.getByTestId('new-commitment').fill(text);
    await director.getByTestId('add-commitment').click();
  }
  const saved = director.getByTestId('review-commitments').getByTestId('save-state');
  await expect(saved).toHaveText('Saved');
  const first = director.getByTestId('commitment-text').first();
  await expect(first).toHaveValue(long);
  const box = await first.evaluate((el) => ({ scroll: el.scrollHeight, client: el.clientHeight, wide: el.scrollWidth <= el.clientWidth }));
  expect(box.client, 'the field has grown to more than one line').toBeGreaterThan(50);
  expect(box.scroll).toBeLessThanOrEqual(box.client);
  expect(box.wide).toBe(true);

  // The coach ticks one; the Director, straight after, removes the other and brings it back. The tick stays.
  await coach.goto(new URL(director.url()).pathname);
  await coach.getByTestId('commitment').first().getByRole('checkbox').click();
  await expect(coach.getByTestId('review-commitments')).toContainText('1 of 2 done');
  await director.getByTestId('remove-commitment').last().click();
  await expect(director.getByTestId('commitment')).toHaveCount(1);
  await expect(director.getByTestId('commitment-removed')).toContainText('Removed “Offer two evening slots”.');
  await director.getByTestId('undo-remove-commitment').click();
  await expect(director.getByTestId('commitment')).toHaveCount(2);
  await expect(director.getByTestId('commitment-text').last()).toHaveValue('Offer two evening slots');
  await expect(saved).toHaveText('Saved');
  await expect(coach.getByTestId('commitment')).toHaveCount(2, { timeout: 15_000 });
  await expect(coach.getByTestId('commitment').first().getByRole('checkbox')).toHaveAttribute('aria-checked', 'true');
  await expect(director.getByTestId('commitment').first().getByRole('checkbox')).toHaveAttribute('aria-checked', 'true', { timeout: 15_000 });

  // The coach page knows a review is under way.
  const personId = (await director.locator('.kp-back').getAttribute('href'))!.split('/').pop();
  await director.goto(`/director/coaches/${personId}`);
  await expect(director.getByTestId('director-coach-open-review')).toContainText('Open the review');
  await expect(director.getByTestId('director-coach-start-review')).toHaveCount(0);
  await director.getByTestId('director-coach-open-review').click();
  // Discarded by the Director, it stops showing as live for the coach too.
  await director.getByTestId('discard-review').click();
  await director.getByRole('button', { name: 'Discard', exact: true }).click();
  await expect(director.getByTestId('kpi-team-page')).toBeVisible();
  await expect(coach.getByText('Review not found')).toBeVisible({ timeout: 15_000 });
});
