/**
 * Group sessions end to end: a coach starts a Dream Circle, a dreamer applies and is accepted, the coach starts
 * a session from the group's plan, the dreamer asks to join and is let in on the part the group is on, does the
 * ordinary check-in, follows the coach through the itinerary and rates the session at the wrap-up. Two browsers, one for each of them.
 */
import { test, expect, type Browser, type Page } from '@playwright/test';
import { laterOnCreditDialog } from './creditDialog';

const NAME = `Friday Circle ${Date.now() % 100000}`;

async function signedIn(browser: Browser, who: string, viewport = { width: 1280, height: 900 }): Promise<Page> {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  await laterOnCreditDialog(page);
  await page.goto('/demo');
  await page.getByTestId(`demo-${who}@dreamcoach.demo`).click();
  await page.click('button[type=submit]');
  await page.waitForURL((u) => !u.pathname.startsWith('/demo') && !u.pathname.startsWith('/login'));
  return page;
}

test('a group session: apply, accept, start, join, check in, flow, wrap-up rating', async ({ browser }) => {
  test.setTimeout(120_000);
  const coach = await signedIn(browser, 'priya');
  const dreamer = await signedIn(browser, 'theo', { width: 390, height: 844 });

  // The coach creates a circle and adds a step to its flow.
  await coach.goto('/groups');
  await coach.getByTestId('new-group').click();
  await coach.getByTestId('group-name').fill(NAME);
  await coach.getByTestId('group-description').fill('Fridays at noon.');
  await coach.getByTestId('group-save').click();
  await expect(coach.getByTestId('group-page')).toContainText(NAME);
  await coach.getByTestId('edit-flow').click();
  await coach.getByTestId('plan-add').click();
  await coach.getByTestId('plan-add-content').click();
  await coach.getByTestId('plan-part-title').fill('Gratitude round');
  await coach.getByTestId('flow-save').click();
  await expect(coach.getByTestId('group-flow')).toContainText('Gratitude round');

  // The dreamer finds it from the account menu and applies.
  await dreamer.getByTestId('user-menu').click();
  await dreamer.getByTestId('menu-groups').click();
  await dreamer.getByTestId('group-card').filter({ hasText: NAME }).click();
  await dreamer.getByTestId('group-apply-note').fill('I would like company on this.');
  await dreamer.getByTestId('group-apply').click();
  await expect(dreamer.getByTestId('group-applied-card')).toBeVisible();

  // Accepted; the session starts.
  await coach.reload();
  await expect(coach.getByTestId('group-applicant')).toContainText('I would like company on this.');
  await coach.getByTestId('accept-applicant').click();
  await expect(coach.getByTestId('group-member')).toHaveCount(1);
  await coach.getByTestId('start-session').click();
  await coach.getByTestId('start-session-go').click();
  await expect(coach.getByTestId('session-door')).toBeVisible();

  // The dreamer's home page says the group is meeting; they ask to join and wait at the door.
  await dreamer.goto('/home');
  await dreamer.getByTestId('group-session-prompt').click();
  await dreamer.getByTestId('request-join').click();
  await expect(dreamer.getByTestId('join-waiting')).toBeVisible();
  await expect(dreamer.getByTestId('session-flow')).toHaveCount(0);
  await coach.getByTestId('approve-join').click();
  await expect(coach.getByTestId('room-person')).toHaveCount(1);

  // Let in: they land on the part the group is on. It is the ordinary check-in, which returns to the session.
  await expect(dreamer.locator('[data-testid=it-part][data-state=current]')).toContainText('Check in');
  await expect(dreamer.getByTestId('it-status')).toContainText('with the group');
  await dreamer.getByTestId('session-checkin').click();
  await expect(dreamer.getByTestId('checkin-page')).toBeVisible();
  await dreamer.locator('[data-testid=checkin-picker] button', { hasText: 'Energy' }).click();
  await dreamer.getByRole('radio', { name: /^7/ }).first().click();
  await dreamer.locator('form button[type=submit]').click();
  await expect(dreamer).toHaveURL(/\/groups\/session\/\d+$/);
  await expect(dreamer.getByTestId('member-checkin')).toContainText('You’ve checked in');
  await expect(coach.getByTestId('checkin-count')).toContainText('1 of 1 checked in');
  await expect(coach.getByTestId('session-room')).not.toContainText('Energy');

  // The coach walks the flow; the dreamer's screen follows, and the rating opens at the wrap-up.
  const parts = await coach.getByTestId('it-part').count();
  await coach.getByTestId('next-step').click();
  await expect(coach.getByTestId('it-status')).toContainText(`Part 2 of ${parts}`);
  const second = (await coach.getByTestId('current-step').locator('.it-title').textContent())!;
  await expect(dreamer.locator('[data-testid=it-part][data-state=current]')).toContainText(second);
  await expect(dreamer.locator('[data-testid=it-part][data-state=current]')).toHaveClass(/is-open/);
  await expect(dreamer.getByTestId('member-rating')).toHaveCount(0);
  for (let i = 3; i <= parts; i++) {
    await coach.getByTestId('next-step').click();
    await expect(coach.getByTestId('it-status')).toContainText(`Part ${i} of ${parts}`);
  }
  await expect(coach.getByTestId('current-step')).toContainText('Wrap up');
  await dreamer.getByTestId('member-rating').getByRole('radio', { name: '9', exact: true }).click();
  await dreamer.getByTestId('rating-comment').fill('Glad I came.');
  await dreamer.getByTestId('submit-rating').click();
  await expect(dreamer.getByTestId('member-rated')).toContainText('9/10');
  await expect(coach.getByTestId('session-ratings')).toContainText('Glad I came.');

  // Ending keeps attendance and the average with the group.
  await coach.getByTestId('end-session').click();
  await coach.getByRole('button', { name: 'End session' }).click();
  await expect(coach.getByTestId('session-summary')).toContainText('1 person attended');
  await coach.goto('/groups');
  await coach.getByTestId('group-card').filter({ hasText: NAME }).click();
  await expect(coach.getByTestId('group-session-row')).toContainText('9/10 from 1 rating');
});
