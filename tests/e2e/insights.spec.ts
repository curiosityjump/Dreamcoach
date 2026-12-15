/**
 * Ask the data, in a browser, with the server's rule-based stand-in for the AI model (DC_AI_FAKE=1 in
 * playwright.config.ts; the server ignores that switch in production). No AI service is called.
 */
import { test, expect, type Browser, type Page } from '@playwright/test';
import { laterOnCreditDialog } from './creditDialog';

async function signedIn(browser: Browser, who: string, viewport = { width: 1280, height: 900 }): Promise<Page> {
  const page = await (await browser.newContext({ viewport })).newPage();
  await laterOnCreditDialog(page);
  await page.goto('/demo');
  await page.getByTestId(`demo-${who}@dreamcoach.demo`).click();
  await page.click('button[type=submit]');
  await page.waitForURL((u) => !u.pathname.startsWith('/demo') && !u.pathname.startsWith('/login'));
  return page;
}

test('a Director asks the owner’s question, reads how it was worked out, and asks a follow-up', async ({ browser }) => {
  const page = await signedIn(browser, 'director');
  await page.getByTestId('ask-data-link').click();
  await expect(page).toHaveURL(/\/director\/insights$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Ask the data' })).toBeVisible();

  // Before first use: what is sent and what never is. The question box is not there yet.
  const intro = page.getByTestId('ask-intro');
  await expect(intro).toContainText('Sent to the AI service');
  await expect(intro).toContainText('Never sent');
  await expect(page.getByTestId('ask-sent-summary')).toHaveText('The AI service is sent what you can see here, including names and what dreamers chose to share; never anything marked private.');
  await expect(intro).toContainText('Anything marked private');
  // Application notes and task words are read now (DECISIONS #172): listed as sent, and no longer as never sent.
  await expect(intro).toContainText('The note a person writes when applying to a group, and team task descriptions and comments');
  await expect(intro.locator('h3:has-text("Never sent") + ul')).not.toContainText('task descriptions');
  // Intentions and their updates are read like session notes (DECISIONS #177); those on an Only-me dream never are.
  await expect(intro.locator('h3:has-text("Sent to the AI service") + ul')).toContainText('The intention items for each shared dream and area, active, done or inactive, with their updates');
  await expect(intro.locator('h3:has-text("Never sent") + ul')).toContainText('Only-me dreams with everything in them, their intention items and updates too');
  await expect(page.getByTestId('ask-input')).toHaveCount(0);
  await page.getByTestId('ask-acknowledge').click();
  await expect(page.getByTestId('ask-input')).toBeFocused();

  // Example questions use this realm's own names.
  await expect(page.getByTestId('ask-example').first()).toContainText('Dream Accelerator: Winter cohort');
  await expect(page.getByTestId('ask-send')).toBeDisabled();

  await page.getByTestId('ask-input').fill('On average, how did hope score change for Dream Accelerator: Winter cohort from start to finish?');
  await page.getByTestId('ask-send').click();
  const answer = page.getByTestId('ask-answer');
  await expect(answer).toContainText('Hope is not one of the scores this app tracks in sessions');
  await expect(answer).toContainText('went from 5 to 7, a change of 2');
  // The answer is announced once through the page's live region.
  await expect(page.getByTestId('ask-live')).toHaveAttribute('aria-live', 'polite');
  await expect(page.getByTestId('ask-live')).toContainText('Answer: Hope is not one of the scores');
  // The numbers behind it, and exactly how they were reached.
  const result = page.getByTestId('ask-result');
  await expect(result).toContainText('Survey comparison: Winter cohort: at the start → Winter cohort: at the finish');
  await expect(result.getByTestId('ask-table')).toContainText('How hopeful do you feel about reaching your dream?');
  await expect(result.getByTestId('ask-table')).toContainText('+2');
  await expect(result.getByTestId('ask-chart-bars')).toContainText('Winter cohort: at the finish');
  const how = result.getByTestId('ask-how');
  await expect(how.locator('dl')).toBeHidden();
  await how.locator('summary').click();
  await expect(how).toContainText('Sample data only');
  await expect(how).toContainText('4 people who answered every one of these surveys');
  await expect(how).toContainText('written answers are not read');

  // The same group on a stored score: figures, a before/after chart, and the group's dates.
  await page.getByTestId('ask-input').fill('On average, how did satisfaction change for Dream Accelerator: Winter cohort from start to finish?');
  await page.getByTestId('ask-send').click();
  await expect(page.getByTestId('ask-turn')).toHaveCount(2);
  const stored = page.getByTestId('ask-turn').nth(1);
  await expect(stored.getByTestId('ask-figures')).toContainText('People with both values');
  await stored.getByTestId('ask-how').locator('summary').click();
  await expect(stored.getByTestId('ask-how')).toContainText('Group: Dream Accelerator: Winter cohort');
  await expect(stored.getByTestId('ask-how')).toContainText('its first session');
  await expect(stored.getByTestId('ask-how')).toContainText('Entries a dreamer marked private');

  // A follow-up in the same conversation; people are named, as on the Director's own screens.
  await expect(page.getByLabel('Ask a follow-up')).toBeVisible();
  await page.getByTestId('ask-input').fill('Who improved the most in commitment?');
  await page.getByTestId('ask-input').press('Control+Enter');
  await expect(page.getByTestId('ask-turn')).toHaveCount(3);
  const second = page.getByTestId('ask-turn').nth(2);
  await expect(second.getByTestId('ask-answer')).toContainText(/^[A-Z][a-z]+ [A-Z][a-z]+ moved the most on commitment/);
  await expect(second.getByTestId('ask-table')).toContainText('Average of 11');
  await expect(second.getByTestId('ask-table').locator('tbody tr')).toHaveCount(12);

  // A change over time draws the shared line chart; a comparison draws bars.
  await page.getByTestId('ask-input').fill('How has the CARE average changed month by month?');
  await page.getByTestId('ask-send').click();
  await expect(page.getByTestId('ask-turn')).toHaveCount(4);
  await expect(page.getByTestId('ask-chart-line').locator('[role=img]')).toHaveAttribute('aria-label', /CARE average, average: \d+ points from/);
  await expect(page.getByTestId('ask-turn').nth(3).getByTestId('ask-caveats')).toContainText('Keep in mind');

  // A question about what people wrote: their shared words, in a table, with how it was read.
  await page.getByTestId('ask-input').fill('What did Dream Accelerator: Winter cohort write about?');
  await page.getByTestId('ask-send').click();
  await expect(page.getByTestId('ask-turn')).toHaveCount(5);
  const words = page.getByTestId('ask-turn').nth(4);
  await expect(words.getByTestId('ask-answer')).toContainText('people in Dream Accelerator: Winter cohort shared');
  await expect(words.getByTestId('ask-result')).toContainText('What people shared: Dream Accelerator: Winter cohort');
  await words.getByTestId('ask-how').locator('summary').click();
  await expect(words.getByTestId('ask-how')).toContainText('entries a dreamer marked private');

  // When the AI service declines, the message is plain and the question stays in the box.
  await page.getByTestId('ask-input').fill('fake:refuse this one');
  await page.getByTestId('ask-send').click();
  await expect(page.getByTestId('ask-error')).toContainText('declined to answer');
  await expect(page.getByTestId('ask-input')).toHaveValue('fake:refuse this one');
  await expect(page.getByTestId('ask-turn')).toHaveCount(5);

  // Nothing is kept: starting over, or leaving the page, clears the conversation.
  await page.getByTestId('ask-start-over').click();
  await expect(page.getByTestId('ask-turn')).toHaveCount(0);
  await expect(page.getByTestId('ask-examples')).toBeVisible();
  await page.getByTestId('ask-example').nth(1).click();
  await expect(page.getByTestId('ask-turn')).toHaveCount(1);
  await page.reload();
  await expect(page.getByTestId('ask-turn')).toHaveCount(0);
  await expect(page.getByTestId('ask-intro')).toHaveCount(0); // already acknowledged on this device
  await expect(page.getByTestId('ask-sent-details')).toBeVisible();
  await page.context().close();
});

test('a question that is too long cannot be sent, and says by how much', async ({ browser }) => {
  const page = await signedIn(browser, 'director');
  await page.goto('/director/insights');
  await page.getByTestId('ask-acknowledge').click();
  await page.getByTestId('ask-input').fill('x'.repeat(612));
  await expect(page.getByTestId('ask-form')).toContainText('12 characters too long');
  await expect(page.getByTestId('ask-send')).toBeDisabled();
  await page.context().close();
});

test('coaches and dreamers have no button and no page', async ({ browser }) => {
  const coach = await signedIn(browser, 'maya');
  await expect(coach.locator('main h1').first()).toBeVisible();
  await expect(coach.getByTestId('ask-data-link')).toHaveCount(0);
  await coach.goto('/director/insights');
  await expect(coach.getByText('That page doesn’t exist')).toBeVisible();
  await expect(coach.getByTestId('ask-data-page')).toHaveCount(0);
  expect((await coach.context().request.post('/api/insights/ask', { data: { question: 'How is everyone?' } })).status()).toBe(403);
  await coach.context().close();
  const dreamer = await signedIn(browser, 'alicia');
  await dreamer.goto('/director/insights');
  await expect(dreamer.getByTestId('ask-data-page')).toHaveCount(0);
  expect((await dreamer.context().request.get('/api/insights/status')).status()).toBe(403);
  await dreamer.context().close();
});
