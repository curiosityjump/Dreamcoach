/**
 * The Dream Journal: an open list of dreams (add without overwriting), sort / filter / group remembered per
 * device, each dream's own journal, Only-me dreams that staff never see, "Living it", and the coach's side.
 * Every test works on dreams it adds itself, so the seeded dreams other specs rely on stay as they are.
 */
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { laterOnCreditDialog } from './creditDialog';

const PASSWORD = 'dream2026';
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };

async function signedIn(browser: Browser, who: string, phone = false): Promise<Page> {
  const ctx = await browser.newContext(phone ? PHONE : { viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await laterOnCreditDialog(page);
  await page.goto('/login');
  await page.fill('#email', `${who}@dreamcoach.demo`);
  await page.fill('#password', PASSWORD);
  await page.click('button[type=submit]');
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
  return page;
}
async function unlock(page: Page) {
  await page.getByTestId('privacy-toggle').click();
  await page.fill('#unlock-password', PASSWORD);
  await page.getByTestId('unlock-form').getByRole('button', { name: /show private entries/i }).click();
  await expect(page.getByTestId('privacy-toggle')).toContainText(/hide private/i);
}
async function api<T = any>(ctx: BrowserContext, method: 'get' | 'post' | 'patch' | 'delete' | 'put', path: string, data?: unknown): Promise<T> {
  const r = await ctx.request.fetch(`/api${path}`, { method, data });
  expect(r.ok(), `${method} ${path} → ${r.status()}`).toBeTruthy();
  return (await r.json()) as T;
}
const card = (page: Page, title: string) => page.locator('[data-testid="dream-card"]', { hasText: title });
const kinds = (page: Page) => page.getByTestId('dream-entry').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.kind));
const dayInput = (daysAgo: number) => { const d = new Date(Date.now() - daysAgo * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

test.describe.configure({ mode: 'serial' });

test('add a dream without overwriting any, with a target month; the new card gets focus', async ({ browser }) => {
  const page = await signedIn(browser, 'alicia');
  await page.goto('/dreams');
  await expect(page.getByTestId('dream-card').first()).toBeVisible();
  const before = await page.getByTestId('dream-card-link').allTextContents();
  // Shortest term first by default: the program dream leads, Someday comes last.
  await expect(page.getByTestId('dream-sort')).toHaveValue('timeline');
  const headings = await page.getByTestId('dream-group-heading').allTextContents();
  expect(headings[0]).toMatch(/^During the program/);
  expect(headings[headings.length - 1]).toMatch(/^Someday/);
  expect(before[0]).toBe('Read twelve books during the program');

  await page.getByTestId('dream-add').click();
  await expect(page.getByText('Describe the experience of living this dream')).toBeVisible();
  await expect(page.getByTestId('dream-timeline-during_program')).toBeAttached();
  await page.getByTestId('dream-form-title').fill('Walk the Camino with my sister');
  await page.getByTestId('dream-form-why').fill('Five weeks of walking and talking.');
  await page.getByTestId('dream-timeline-month').check({ force: true });
  await page.getByTestId('dream-timeline-month-select').selectOption('06');
  await page.getByTestId('dream-timeline-year-select').selectOption(String(new Date().getFullYear() + 2));
  await page.getByTestId('dream-form-area').selectOption('adventure');
  await page.getByTestId('dream-form-save').click();

  const added = card(page, 'Walk the Camino with my sister');
  await expect(added).toBeVisible();
  await expect(added.getByTestId('dream-chip-timeline')).toHaveText(`By Jun ${new Date().getFullYear() + 2}`);
  await expect(added.getByTestId('dream-card-link')).toBeFocused();
  const after = await page.getByTestId('dream-card-link').allTextContents();
  expect(after.length).toBe(before.length + 1);
  for (const t of before) expect(after, `"${t}" is still in the list`).toContain(t);
  await page.context().close();
});

test('sort, filter and group; the choice is remembered on this device; Clear filters restores', async ({ browser }) => {
  const page = await signedIn(browser, 'alicia');
  await page.goto('/dreams');
  await page.getByTestId('dream-group').selectOption('status');
  await page.getByTestId('dream-sort').selectOption('az');
  const headings = await page.getByTestId('dream-group-heading').allTextContents();
  expect(headings[0]).toMatch(/^Active/);
  expect(headings.some((h) => /^On hold/.test(h))).toBe(true);
  const titles = await page.getByTestId('dream-section').first().getByTestId('dream-card-link').allTextContents();
  expect(titles).toEqual([...titles].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })));

  await page.getByTestId('dream-filter-status').selectOption('on_hold');
  await expect(page.getByTestId('dream-card')).toHaveCount(1);
  await expect(page.getByTestId('dream-card').first()).toHaveAttribute('data-status', 'on_hold');
  await expect(page.getByTestId('dream-results')).toContainText(/^Showing 1 of \d+ dreams, grouped by status/);

  await page.reload();
  await expect(page.getByTestId('dream-card')).toHaveCount(1);
  await expect(page.getByTestId('dream-sort')).toHaveValue('az');
  await expect(page.getByTestId('dream-group')).toHaveValue('status');
  await expect(page.getByTestId('dream-filter-status')).toHaveValue('on_hold');

  await page.getByTestId('dream-search').fill('no dream is called this');
  await expect(page.getByTestId('dream-card')).toHaveCount(0);
  await page.getByTestId('dream-filters-clear').click();
  expect(await page.getByTestId('dream-card').count()).toBeGreaterThan(5);
  await page.context().close();
});

test('a dream’s journal: note, Only-me milestone and progress in one stream; hiding private takes the milestone away', async ({ browser }) => {
  const page = await signedIn(browser, 'alicia');
  await unlock(page);
  await page.goto('/dreams');
  // The title opens the editor over the list; the dream's journal is a link in it (and in the More menu).
  await card(page, 'Walk the Camino with my sister').getByTestId('dream-card-link').click();
  await expect(page.getByRole('dialog', { name: 'Edit dream' })).toBeVisible();
  await expect(page).toHaveURL(/\/dreams$/);
  await page.getByTestId('dream-editor-page-link').click();
  await expect(page.getByTestId('dream-detail')).toBeVisible();

  await page.getByTestId('dream-entry-body').fill('Bought the guidebook.');
  await page.getByTestId('dream-entry-save').click();
  await expect(page.getByTestId('dream-entry')).toHaveCount(1);

  await page.getByTestId('dream-entry-composer').getByRole('button', { name: 'Milestone' }).click();
  await page.getByTestId('dream-entry-body').fill('Booked the flights');
  await page.getByTestId('dream-entry-date').fill(dayInput(7));
  await page.getByTestId('dream-entry-private').getByRole('button').click();
  await page.getByTestId('dream-entry-save').click();
  await expect(page.getByTestId('dream-entry')).toHaveCount(2);

  await page.getByTestId('dream-entry-composer').getByRole('button', { name: 'Progress' }).click();
  await page.getByTestId('dream-entry-progress').click();
  await page.getByTestId('progress-dialog').getByRole('spinbutton').fill('20');
  await page.getByTestId('progress-save').click();
  await expect(page.getByTestId('dream-entry')).toHaveCount(3);
  // Newest first: today's progress and note, then last week's milestone.
  expect((await kinds(page)).at(-1)).toBe('milestone');
  expect((await kinds(page)).slice(0, 2).sort()).toEqual(['note', 'progress']);

  await page.getByTestId('dream-journal').getByRole('button', { name: 'Milestones' }).click();
  expect(await kinds(page)).toEqual(['milestone']);
  await expect(page.getByTestId('journal-entry-milestone')).toBeVisible();
  await page.getByTestId('dream-journal').getByRole('button', { name: 'All', exact: true }).click();

  await page.getByTestId('privacy-toggle').click();
  await expect(page.getByTestId('privacy-toggle')).toContainText(/show private/i);
  await expect(page.getByTestId('dream-entry')).toHaveCount(2);
  await expect(page.getByText('Booked the flights')).toHaveCount(0);
  await page.context().close();
});

test('an Only-me dream leaves every coach view, and comes back with its progress when shared again', async ({ browser }) => {
  const page = await signedIn(browser, 'alicia');
  const coach = await signedIn(browser, 'maya');
  const me = await api(page.context(), 'get', '/dreamers/me/overview');
  const dreamerId = me.dreamer.id as number;
  const coachSees = async () => {
    const [dreams, overview, grid] = await Promise.all([
      api(coach.context(), 'get', `/dreamers/${dreamerId}/dreams`), api(coach.context(), 'get', `/dreamers/${dreamerId}/overview`), api(coach.context(), 'get', `/dreamers/${dreamerId}/grid`),
    ]);
    return JSON.stringify([dreams, overview, grid]);
  };
  expect(await coachSees()).toContain('Walk the Camino');

  await unlock(page);
  await page.goto('/dreams');
  const mine = card(page, 'Walk the Camino with my sister');
  await mine.getByTestId('dream-menu').click();
  await page.getByTestId('dream-menu-privacy').click();
  await expect(page.getByTestId('dream-privacy-dialog')).toContainText('Your coach and the Director will no longer see this dream or anything in it');
  await page.getByTestId('dream-privacy-confirm').click();
  await expect(mine.getByTestId('dream-chip-private')).toHaveText('Only me');

  expect(await coachSees()).not.toContain('Camino');
  for (const tab of ['', '/dreams', '/history']) {
    await coach.goto(`/dreamers/${dreamerId}${tab}`);
    await coach.waitForLoadState('networkidle');
    const body = (await coach.locator('body').innerText()).toLowerCase();
    expect(body, `coach page ${tab || 'overview'}`).not.toContain('camino');
    expect(body).not.toContain('only me');
  }

  await mine.getByTestId('dream-menu').click();
  await page.getByTestId('dream-menu-privacy').click();
  await expect(page.getByTestId('dream-restore-shared')).toBeChecked();
  await page.getByTestId('dream-privacy-confirm').click();
  await expect(mine.getByTestId('dream-chip-private')).toHaveCount(0);

  await coach.goto(`/dreamers/${dreamerId}/dreams`);
  await expect(card(coach, 'Walk the Camino with my sister').getByTestId('dream-progress-value')).toHaveText('20%');
  await coach.context().close();
  await page.context().close();
});

test('hiding private entries while an Only-me dream is open covers it, title and all, and keeps a half-typed note', async ({ browser }) => {
  const page = await signedIn(browser, 'alicia');
  await unlock(page);
  await page.goto('/dreams');
  await page.getByTestId('dream-add').click();
  await page.getByTestId('dream-form-title').fill('Write a quiet little book');
  await page.getByTestId('dream-form-private').getByRole('button').click();
  await expect(page.getByTestId('dream-form-focus')).toBeDisabled();
  await page.getByTestId('dream-form-save').click();
  await card(page, 'Write a quiet little book').getByTestId('dream-menu').click();
  await page.getByTestId('dream-menu-journal').click();
  await expect(page.getByTestId('dream-title')).toHaveText('Write a quiet little book');
  // Everything under an Only-me dream is Only me: the switch is fixed.
  await expect(page.getByTestId('dream-entry-private').getByRole('button')).toBeDisabled();
  await page.getByTestId('dream-entry-body').fill('A half-typed thought');

  await page.getByTestId('privacy-toggle').click();
  await expect(page.getByTestId('dream-covered')).toBeVisible();
  await expect(page.getByText('Write a quiet little book').filter({ visible: true })).toHaveCount(0);
  await expect(page).not.toHaveTitle(/quiet little book/);

  await page.getByTestId('dream-covered-show').click();
  await page.fill('#unlock-password', PASSWORD);
  await page.getByTestId('unlock-form').getByRole('button', { name: /show private entries/i }).click();
  await expect(page.getByTestId('dream-title')).toBeVisible();
  await expect(page.getByTestId('dream-entry-body')).toHaveValue('A half-typed thought');

  // With private entries hidden, the dream's own address says the same as any address that leads nowhere.
  const url = page.url();
  await page.getByTestId('dream-entry-body').fill('');
  await page.getByTestId('privacy-toggle').click();
  await expect(page.getByTestId('dream-covered')).toBeVisible();
  await page.goto(url);
  await expect(page.getByTestId('dream-not-found')).toBeVisible();
  await page.context().close();
});

test('“I’m living this dream” dated yesterday shows the Living it chip, and the Status filter finds it', async ({ browser }) => {
  const page = await signedIn(browser, 'alicia');
  await page.goto('/dreams');
  await page.getByTestId('dream-add').click();
  await page.getByTestId('dream-form-title').fill('Sing in the community choir');
  await page.getByTestId('dream-form-save').click();
  const mine = card(page, 'Sing in the community choir');
  await mine.getByTestId('dream-menu').click();
  await page.getByTestId('dream-menu-living').click();
  await page.getByTestId('living-date').fill(dayInput(1));
  await page.getByTestId('living-save').click();
  await expect(mine.getByTestId('dream-chip-living')).toContainText('Living it');
  await page.getByTestId('dream-filter-status').selectOption('achieved');
  await expect(card(page, 'Sing in the community choir')).toBeVisible();
  for (const c of await page.getByTestId('dream-card').all()) await expect(c).toHaveAttribute('data-status', 'achieved');
  await page.context().close();
});

test('coach: add a dream on the Dreams tab, put it in focus, record a value in the session, take it out of focus', async ({ browser }) => {
  const coach = await signedIn(browser, 'maya');
  const dash = await api(coach.context(), 'get', '/coach/dashboard');
  const dreamerId = dash.dreamers.find((c: any) => !c.dreamer.name.startsWith('Alicia')).dreamer.id as number;
  await coach.goto(`/dreamers/${dreamerId}/dreams`);
  await coach.getByTestId('dream-add').click();
  await expect(coach.getByTestId('dream-form-private')).toHaveCount(0);
  await coach.getByTestId('dream-form-title').fill('Lead a team of my own');
  await coach.getByTestId('dream-form-save').click();
  const mine = card(coach, 'Lead a team of my own');
  // Four focus dreams is the most: the dialog says so, and one comes out to make room.
  await coach.getByTestId('staff-focus-open').click();
  await expect(coach.getByTestId('focus-count')).toHaveText('4 of 4 in focus. Take one out to add another.');
  await expect(coach.locator('[data-testid="focus-row"]', { hasText: 'Lead a team of my own' }).getByTestId('focus-check')).toBeDisabled();
  const madeRoom = coach.locator('[data-testid="focus-row"]').filter({ has: coach.locator('[data-testid="focus-check"]:checked') }).last();
  const madeRoomId = Number(await madeRoom.getAttribute('data-dream-id'));
  await madeRoom.getByTestId('focus-check').uncheck();
  await expect(coach.getByTestId('focus-count')).toHaveText('3 of 4 in focus');
  await coach.getByTestId('focus-done').click();
  await mine.getByTestId('dream-focus-toggle').click();
  await expect(mine.getByTestId('dream-chip-focus')).toBeVisible();

  const dreams = await api(coach.context(), 'get', `/dreamers/${dreamerId}/dreams`);
  const dream = dreams.find((d: any) => d.title === 'Lead a team of my own');
  expect(dream.isFocus).toBe(true);
  expect(dream.createdBy.role).toBe('coach');
  const sessions = await api(coach.context(), 'get', `/dreamers/${dreamerId}/sessions`);
  const existing = sessions.find((s: any) => s.status !== 'completed');
  const open = existing ?? await api(coach.context(), 'post', `/dreamers/${dreamerId}/sessions`, {});
  await coach.goto(`/dreamers/${dreamerId}/session/${open.id}`);
  const row = coach.getByTestId(`grid-row-p-${dream.id}`);
  await expect(row).toBeVisible();
  await expect(row.getByTestId('grid-not-in-focus')).toHaveCount(0);
  const cell = coach.getByTestId(`grid-progress-${dream.id}`);
  await cell.fill('20');
  await cell.press('Enter');
  await expect.poll(async () => (await api(coach.context(), 'get', `/dreamers/${dreamerId}/sessions/${open.id}`)).progress[dream.id]).toBe(20);

  await coach.getByTestId('session-focus-dreams').click();
  await coach.locator('[data-testid="focus-row"]', { hasText: 'Lead a team of my own' }).getByTestId('focus-check').uncheck();
  await coach.getByTestId('focus-done').click();
  await expect(row.getByTestId('grid-not-in-focus')).toBeVisible();
  // Leave no open session behind for the specs that follow, and the focus dreams as they were.
  await api(coach.context(), 'patch', `/dreamers/${dreamerId}/dreams/${madeRoomId}`, { isFocus: true });
  if (!existing) {
    await api(coach.context(), 'put', `/dreamers/${dreamerId}/sessions/${open.id}/progress`, { dreamId: dream.id, value: null });
    await api(coach.context(), 'delete', `/dreamers/${dreamerId}/sessions/${open.id}`);
  }
  await coach.context().close();
});

test('keyboard: the timeline choice, the More menu and (on a phone) the Filters dialog work without a mouse', async ({ browser }) => {
  const page = await signedIn(browser, 'alicia');
  await page.goto('/dreams');
  // More menu: Enter opens it, arrows move, Escape closes and focus returns to the button.
  const menu = page.getByTestId('dream-menu').first();
  await menu.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('dream-menu-edit')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('dream-menu-edit')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('dream-menu-edit')).toHaveCount(0);
  await expect(menu).toBeFocused();

  // Timeline: a real radio group; arrow keys move the choice.
  await page.getByTestId('dream-add').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('dream-form-title')).toBeFocused();
  await page.getByTestId('dream-timeline-someday').focus();
  await expect(page.getByTestId('dream-timeline-someday')).toBeChecked();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('dream-timeline-years_5_plus')).toBeChecked();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('dream-timeline-month')).toBeChecked();
  await expect(page.getByTestId('dream-timeline-month-select')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('dream-form')).toHaveCount(0);
  await expect(page.getByTestId('dream-add')).toBeFocused();
  await page.context().close();

  const phone = await signedIn(browser, 'alicia', true);
  await phone.goto('/dreams');
  await phone.getByTestId('dream-filters-open').focus();
  await phone.keyboard.press('Enter');
  await expect(phone.getByTestId('dream-filters-dialog')).toBeVisible();
  await phone.getByTestId('dream-filter-status').selectOption('on_hold');
  await phone.getByTestId('dream-filters-apply').focus();
  await phone.keyboard.press('Enter');
  await expect(phone.getByTestId('dream-filter-chip')).toHaveText(/On hold/);
  await expect(phone.getByTestId('dream-filters-open')).toBeFocused();
  await phone.getByTestId('dream-filter-chip').click();
  await expect(phone.getByTestId('dream-filter-chip')).toHaveCount(0);
  await phone.context().close();
});
