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


/** WCAG contrast ratio between an element's text colour and the first opaque background behind it. */
async function textContrast(loc: import('@playwright/test').Locator): Promise<number> {
  return loc.evaluate((el) => {
    const rgb = (c: string) => (c.match(/[\d.]+/g) || []).map(Number);
    const lum = ([r, g, b]: number[]) => {
      const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const fg = rgb(getComputedStyle(el).color);
    let node: Element | null = el;
    let bg = [255, 255, 255];
    while (node) {
      const c = rgb(getComputedStyle(node).backgroundColor);
      if (c.length >= 3 && (c.length < 4 || c[3] > 0.5)) { bg = c.slice(0, 3); break; }
      node = node.parentElement;
    }
    const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
    return (a + 0.05) / (b + 0.05);
  });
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
  // No notes section, and (decision #179) no focus line or separate cards for new or previous items either.
  await expect(page.getByTestId('section-notes')).toHaveCount(0);
  await expect(page.getByTestId('session-notes')).toHaveCount(0);
  await expect(page.getByTestId('section-new')).toHaveCount(0);
  await expect(page.getByTestId('section-review')).toHaveCount(0);
  await expect(page.getByTestId('session-focus')).toHaveCount(0);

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
  await expect(added.getByTestId('intention-title')).toHaveAttribute('title', /named in this session/);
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
  // Both marks read clearly: the + that says "we check in on this next time" most of all.
  expect(await textContrast(toggle)).toBeGreaterThanOrEqual(4.5);
  await toggle.click();
  await expect(areaItem).toHaveAttribute('data-active', 'false');
  await expect(toggle).toHaveText('−');
  expect(await textContrast(toggle)).toBeGreaterThanOrEqual(4.5);
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await toggle.click();
  await expect(toggle).toHaveText('+');

  // An update on the dream's new intention, to the right of it after a small arrow.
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

  const saved = await api(ctx, 'get', `/dreamers/${dreamerId}/actions`);
  const mine = saved.find((x: any) => x.title === NEW_DREAM_INTENTION);
  expect(mine).toMatchObject({ dreamId, sessionId, status: 'active' });
  expect(mine.updates.map((u: any) => [u.body, u.sessionId])).toEqual([[UPDATE, sessionId]]);

  // One click to just the numbers, remembered on this device; one more to show them again.
  const fold = page.getByTestId('grid-intentions-toggle');
  await expect(fold).toHaveText('Just the numbers');
  // The toggle can be seen in its default state, not white text on the white card.
  expect(await textContrast(fold)).toBeGreaterThanOrEqual(4.5);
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
  await expect(page.getByTestId('complete-summary').getByTestId('summary-intentions')).toHaveText(/1 item named · 1 update$/);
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
  // There is no edit step any more (#187): a completed session's intention items can be marked where they are,
  // and its numbers are boxes to type in.
  await expect(page.getByTestId('intention-toggle').first()).toBeVisible();
  await expect(page.getByTestId('grid-edit-toggle')).toHaveCount(0);
  await expect(page.getByTestId('grid-rating-energy')).toBeEditable();
  await ctx.close();
});

test('an intention the dreamer names on a dream out of focus reaches the coach: a row in the session, and the journey on History', async ({ browser }) => {
  const dreamerCtx = await browser.newContext();
  const dreamerPage = await dreamerCtx.newPage();
  await login(dreamerPage, 'victor@dreamcoach.demo');
  const title = `See the northern lights ${Date.now()}`;
  const quiet = await api(dreamerCtx, 'post', '/dreamers/me/dreams', { title });
  expect(quiet.isFocus).toBe(false);
  const words = 'Look at train fares to the coast';
  await api(dreamerCtx, 'post', '/dreamers/me/actions', { title: words, dreamId: quiet.id });
  await dreamerCtx.close();

  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await login(page, 'daniel@dreamcoach.demo');
  const sid = (await api(ctx, 'post', `/dreamers/${dreamerId}/sessions`, {})).id;
  await page.goto(`/dreamers/${dreamerId}/session/${sid}`);
  const row = page.getByTestId(`intentions-dream-${quiet.id}`);
  await expect(row.getByTestId('intention').filter({ hasText: words })).toBeVisible();
  // The coach can mark it and add to it there, like any other.
  await row.getByTestId('intention').filter({ hasText: words }).getByTestId('intention-toggle').click();
  await expect(row.getByTestId('intention').filter({ hasText: words })).toHaveAttribute('data-active', 'false');
  await api(ctx, 'patch', `/dreamers/${dreamerId}/sessions/${sid}`, { status: 'completed' });

  await page.goto(`/dreamers/${dreamerId}/history?dream=${quiet.id}`);
  const journey = page.getByTestId('history-dream-journey');
  await expect(journey.getByTestId('intention').filter({ hasText: words })).toBeVisible();
  await expect(journey.getByTestId('intention-toggle')).toHaveCount(0);
  await ctx.close();
});
