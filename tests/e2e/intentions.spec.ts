/**
 * Intentions in the coaching session (owner decision #177): nested under each dream and CARE area of the grid, + for
 * active and − for inactive, arrow-bullet updates under each, one click to see just the numbers, and no notes
 * section. The dreamer then reads what the session added to the journey, and the journey on the dream's page.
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

const NEW_DREAM_INTENTION = `Ride along on a weekend route ${Date.now()}`;
const NEW_AREA_INTENTION = 'Stretch for ten minutes after each shift';
const UPDATE = 'Asked the dispatcher; Saturday works.';
let dreamerId: number;
let sessionId: number;
let dreamId: number;

test('the coach adds intentions under a dream and an area, marks them, adds an update, and folds them away', async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await login(page, 'daniel@dreamcoach.demo');
  const dash = await api(ctx, 'get', '/coach/dashboard');
  dreamerId = dash.dreamers.find((c: any) => c.dreamer.name === 'Victor Alvarez').dreamer.id;
  const grid = await api(ctx, 'get', `/dreamers/${dreamerId}/grid`);
  dreamId = grid.dreams[0].id;
  sessionId = (await api(ctx, 'post', `/dreamers/${dreamerId}/sessions`, {})).id;

  await page.goto(`/dreamers/${dreamerId}/session/${sessionId}`);
  await expect(page.getByTestId('session-workspace')).toBeVisible();
  // No notes section any more: the focus sits with the new actions.
  await expect(page.getByTestId('section-notes')).toHaveCount(0);
  await expect(page.getByTestId('session-notes')).toHaveCount(0);
  await expect(page.getByTestId('section-new').getByTestId('session-focus')).toBeVisible();

  // The journey so far sits under its dream: active ones (+) first, then inactive ones (−).
  const underDream = page.getByTestId(`intentions-dream-${dreamId}`);
  await expect(underDream).toBeVisible();
  const marks = await underDream.getByTestId('intention').evaluateAll((els) => els.map((e) => e.getAttribute('data-active')));
  expect(marks.length).toBeGreaterThan(0);
  expect(marks.indexOf('false') === -1 || marks.slice(marks.indexOf('false')).every((m) => m === 'false')).toBeTruthy();
  await expect(underDream.getByTestId('intention-update').first()).toContainText('→');

  // A new intention under the dream, Enter to add.
  const newDream = page.getByTestId(`intention-new-dream-${dreamId}`);
  await newDream.fill(NEW_DREAM_INTENTION);
  await newDream.press('Enter');
  const added = underDream.getByTestId('intention').filter({ hasText: NEW_DREAM_INTENTION });
  await expect(added).toBeVisible();
  await expect(added).toHaveAttribute('data-active', 'true');
  await expect(added).toContainText('This session');
  await expect(newDream).toHaveValue('');

  // And one under a CARE area.
  const newArea = page.getByTestId('intention-new-cat-energy');
  await newArea.fill(NEW_AREA_INTENTION);
  await newArea.press('Enter');
  const areaItem = page.getByTestId('intentions-cat-energy').getByTestId('intention').filter({ hasText: NEW_AREA_INTENTION });
  await expect(areaItem).toBeVisible();

  // + / −: a button that says whether it is pressed.
  const toggle = areaItem.getByTestId('intention-toggle');
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(toggle).toHaveText('+');
  await toggle.click();
  await expect(areaItem).toHaveAttribute('data-active', 'false');
  await expect(toggle).toHaveText('−');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await toggle.click();
  await expect(toggle).toHaveText('+');

  // An update under the dream's new intention, as an arrow bullet.
  await added.getByTestId('intention-add-update').click();
  const input = added.getByTestId('intention-update-input');
  await expect(input).toBeFocused();
  await input.fill(UPDATE);
  await input.press('Enter');
  await expect(added.getByTestId('intention-update').filter({ hasText: UPDATE })).toBeVisible();

  // A mistake is removed after a calm question; the intention with the update stays.
  await areaItem.getByTestId('intention-delete').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByTestId('intentions-cat-energy').getByTestId('intention').filter({ hasText: NEW_AREA_INTENTION })).toHaveCount(0);

  const saved = await api(ctx, 'get', `/dreamers/${dreamerId}/intentions`);
  const mine = saved.find((x: any) => x.title === NEW_DREAM_INTENTION);
  expect(mine).toMatchObject({ dreamId, sessionId, isActive: true });
  expect(mine.updates.map((u: any) => [u.body, u.sessionId])).toEqual([[UPDATE, sessionId]]);

  // Step 5 is done by what was added here.
  await expect(page.getByTestId('step-focus')).toHaveAttribute('data-done', 'true');

  // One click to just the numbers, remembered on this device; one more to show them again.
  const fold = page.getByTestId('grid-intentions-toggle');
  await expect(fold).toHaveText('Just the numbers');
  await fold.click();
  await expect(page.getByTestId(`intentions-dream-${dreamId}`)).toHaveCount(0);
  await expect(page.getByTestId('grid-progress-' + dreamId)).toBeVisible();
  await expect(fold).toHaveText('Show intentions');
  await page.reload();
  await expect(page.getByTestId('session-grid')).toBeVisible();
  await expect(page.getByTestId('grid-intentions-toggle')).toHaveText('Show intentions');
  await expect(page.getByTestId(`intentions-dream-${dreamId}`)).toHaveCount(0);
  await page.getByTestId('grid-intentions-toggle').click();
  await expect(page.getByTestId(`intentions-dream-${dreamId}`).getByTestId('intention').filter({ hasText: NEW_DREAM_INTENTION })).toBeVisible();

  // A session with only an intention in it is not empty: completing doesn't ask about an empty session.
  await page.getByTestId('session-complete').click();
  await expect(page.getByTestId('complete-summary')).toContainText('1 intention named · 1 update');
  await page.getByTestId('complete-confirm').click();
  await expect(page).toHaveURL(new RegExp(`/dreamers/${dreamerId}/sessions`));
  // The staff session record shows what the session added to the journey.
  await expect(page.getByTestId('session-detail').getByTestId('session-journey')).toContainText(NEW_DREAM_INTENTION);
  await expect(page.getByTestId('session-detail').getByTestId('session-journey')).toContainText(UPDATE);
  await ctx.close();
});

test('the dreamer reads what the session added, and the journey on the dream’s page', async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await login(page, 'victor@dreamcoach.demo');
  await page.goto(`/sessions/${sessionId}`);
  const journey = page.getByTestId('session-detail').getByTestId('session-journey');
  await expect(journey).toContainText(NEW_DREAM_INTENTION);
  await expect(journey.getByTestId('journey-update')).toContainText(UPDATE);
  await expect(page.getByTestId('session-notes')).toHaveCount(0);

  await page.goto(`/dreams/${dreamId}`);
  const card = page.getByTestId('dream-journey');
  await expect(card.getByTestId('intention').filter({ hasText: NEW_DREAM_INTENTION })).toBeVisible();
  // The dreamer adds an update of their own between sessions.
  const item = card.getByTestId('intention').filter({ hasText: NEW_DREAM_INTENTION });
  await item.getByTestId('intention-add-update').click();
  await item.getByTestId('intention-update-input').fill('Rode along on Saturday.');
  await item.getByTestId('intention-update-input').press('Enter');
  await expect(item.getByTestId('intention-update').filter({ hasText: 'Rode along on Saturday.' })).toContainText('you');
  await ctx.close();
});

test('a session’s notes from before stay readable, folded away', async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await login(page, 'daniel@dreamcoach.demo');
  const sessions = await api(ctx, 'get', `/dreamers/${dreamerId}/sessions`);
  const old = sessions.find((s: any) => s.notes.trim());
  expect(old).toBeTruthy();
  await page.goto(`/dreamers/${dreamerId}/session/${old.id}`);
  const before = page.getByTestId('session-old-notes');
  await expect(before).toBeVisible();
  await expect(page.getByTestId('session-old-notes-text')).toHaveCount(0);
  await page.getByTestId('session-old-notes-toggle').click();
  await expect(page.getByTestId('session-old-notes-text')).toContainText(old.notes.split('\n')[0]);
  // A completed session's intentions are read-only until its values are opened for editing.
  await expect(page.getByTestId('intention-toggle')).toHaveCount(0);
  await ctx.close();
});
