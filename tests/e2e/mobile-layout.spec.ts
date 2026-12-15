/**
 * Phone layout, for every role, at 390×844: the things a usability study found and that must not come back.
 *  - nothing sticks out sideways (measured on element boxes: the page clips overflow, so scrollWidth cannot tell);
 *  - no field under 16px (iOS zooms the page on focus below that);
 *  - no two controls that sit side by side overlap (the Orgs invite-link row and the check-in save bar by name,
 *    and every page in general);
 *  - a docked bar never covers the last control on a page;
 *  - the bottom bar marks the page you are on, exactly once;
 *  - a new page opens at its top.
 */
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { laterOnCreditDialog } from './creditDialog';

const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };

async function signedIn(browser: Browser, who: string): Promise<Page> {
  const ctx = await browser.newContext(PHONE);
  const page = await ctx.newPage();
  await laterOnCreditDialog(page);
  await page.goto('/demo');
  await page.getByTestId(`demo-${who}@dreamcoach.demo`).click();
  await page.click('button[type=submit]');
  await page.waitForURL((u) => !u.pathname.startsWith('/demo') && !u.pathname.startsWith('/login'));
  return page;
}
async function api<T = any>(ctx: BrowserContext, method: 'get' | 'post' | 'patch' | 'delete', path: string, data?: unknown): Promise<T> {
  const r = await ctx.request.fetch(`/api${path}`, { method, data });
  expect(r.ok(), `${method} ${path} → ${r.status()}`).toBeTruthy();
  return (await r.json()) as T;
}

/** Runs in the page. Returns one line per problem; an empty list is a pass. `scope` narrows the overlap check. */
function layoutProblems(scope?: string): string[] {
  const vw = document.documentElement.clientWidth;
  const out: string[] = [];
  const name = (el: Element) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${(el as HTMLElement).dataset?.testid ? `[${(el as HTMLElement).dataset.testid}]` : typeof el.className === 'string' && el.className ? `.${el.className.trim().split(/\s+/)[0]}` : ''} "${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 30)}"`;
  const shown = (el: Element) => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.display === 'none') return false;
    for (let p: Element | null = el; p; p = p.parentElement) if (Number(getComputedStyle(p).opacity) === 0) return false;
    return true;
  };
  // Inside something that scrolls or clips sideways, sticking out is how it is meant to work.
  const clipped = (el: Element) => { for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) if (getComputedStyle(p).overflowX !== 'visible') return true; return false; };
  const pinned = (el: Element) => { for (let p: Element | null = el; p && p !== document.body; p = p.parentElement) { const pos = getComputedStyle(p).position; if (pos === 'fixed' || pos === 'sticky') return true; } return false; };

  if (!scope) {
    // 1. Sideways: any visible element whose box leaves the screen.
    let sideways = 0;
    for (const el of document.querySelectorAll('body *')) {
      if (el.closest('svg') && el.tagName.toLowerCase() !== 'svg') continue;
      if (el.classList.contains('sr-only') || el.classList.contains('skip-link')) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2 || (r.right <= vw + 1 && r.left >= -1)) continue;
      const s = getComputedStyle(el);
      if (s.visibility === 'hidden' || s.display === 'none' || clipped(el)) continue;
      out.push(`sticks out sideways: ${name(el)} (${Math.round(r.left)}–${Math.round(r.right)} of ${vw})`);
      if (++sideways >= 5) break;
    }
    // 2. Fields under 16px.
    for (const el of document.querySelectorAll<HTMLInputElement>('input, select, textarea')) {
      if (['checkbox', 'radio', 'range', 'hidden', 'file', 'color'].includes(el.type) || !shown(el)) continue;
      const size = parseFloat(getComputedStyle(el).fontSize);
      if (size < 16) out.push(`field under 16px: ${name(el)} is ${size}px`);
    }
  }
  // 3. Controls that share a row or a box must not overlap.
  const root = scope ? document.querySelector(scope) : document.body;
  if (scope && !root) return [`${scope} is not on the page`];
  const controls = [...root!.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [role=button], [role=radio], [role=tab]')]
    .filter((el) => (el as HTMLInputElement).type !== 'hidden' && shown(el) && getComputedStyle(el).pointerEvents !== 'none');
  for (let i = 0; i < controls.length; i++) for (let j = i + 1; j < controls.length; j++) {
    const a = controls[i]!, b = controls[j]!;
    if (a.contains(b) || b.contains(a)) continue;
    if (a.classList.contains('pw-toggle') || b.classList.contains('pw-toggle')) continue; // Show/Hide sits inside the password field by design
    if (pinned(a) !== pinned(b)) continue; // a docked bar over scrolling content: see lastControlProblem
    const pa = a.parentElement, pb = b.parentElement;
    if (!scope && !(pa === pb || pa?.parentElement === pb || pb?.parentElement === pa || pa?.parentElement === pb?.parentElement)) continue;
    const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
    const w = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left), h = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
    if (w > 3 && h > 3) out.push(`overlap: ${name(a)} and ${name(b)} by ${Math.round(w)}×${Math.round(h)}px`);
  }
  return out;
}

/** Runs in the page, after scrolling to the very end: can the lowest control in the page content be tapped? */
function lastControlProblem(): string | null {
  const vh = window.innerHeight, vw = document.documentElement.clientWidth;
  const pinned = (el: Element) => { for (let p: Element | null = el; p && p !== document.body; p = p.parentElement) { const pos = getComputedStyle(p).position; if (pos === 'fixed' || pos === 'sticky') return true; } return false; };
  const scrolledOut = (el: Element) => {
    const r = el.getBoundingClientRect();
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (s.overflowY === 'visible' && s.overflowX === 'visible') continue;
      const pr = p.getBoundingClientRect();
      if (r.bottom > pr.bottom + 1 || r.top < pr.top - 1 || r.right > pr.right + 1 || r.left < pr.left - 1) return true;
    }
    return false;
  };
  const main = document.querySelector('main');
  if (!main) return null;
  let last: HTMLElement | null = null, bottom = -Infinity;
  for (const el of main.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea')) {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || getComputedStyle(el).visibility === 'hidden' || (el as HTMLButtonElement).disabled || pinned(el) || scrolledOut(el) || r.left < 0 || r.right > vw + 1) continue;
    if (r.bottom > bottom) { bottom = r.bottom; last = el; }
  }
  if (!last) return null;
  last.scrollIntoView({ block: 'center' });
  const r = last.getBoundingClientRect();
  const label = `${last.tagName.toLowerCase()} "${(last.getAttribute('aria-label') || last.textContent || '').trim().slice(0, 30)}"`;
  if (r.bottom > vh + 1) return `the last control, ${label}, ends below the screen`;
  const hit = document.elementFromPoint(Math.min(vw - 2, Math.max(2, r.left + r.width / 2)), r.top + r.height / 2);
  if (hit && (hit === last || last.contains(hit) || hit.contains(last) || hit.closest('label')?.contains(last))) return null;
  return `the last control, ${label}, is covered by ${hit ? `${hit.tagName.toLowerCase()}.${String(hit.className).split(' ')[0]}` : 'nothing'}`;
}

const NONE = '(none)';
const MORE = '(More)';
/** Which item of the bottom bar is marked: its label, MORE when the More button is, NONE when nothing is. */
async function marked(page: Page): Promise<string> {
  return page.getByTestId('mobile-nav').evaluate((nav, [none, more]) => {
    const on = [...nav.querySelectorAll<HTMLElement>(':scope > a.active, :scope > button.active, :scope a.active, :scope button.active')];
    const uniq = [...new Set(on)];
    if (!uniq.length) return none!;
    if (uniq.length > 1) return `more than one: ${uniq.map((e) => e.innerText.trim()).join(' + ')}`;
    return uniq[0]!.dataset.testid === 'nav-more' ? more! : (uniq[0]!.querySelector('.sr-only')?.textContent ?? uniq[0]!.innerText).trim().split('\n')[0]!;
  }, [NONE, MORE]);
}

interface Stop { path: string; nav: string; /** Something to do before measuring (open a card, a sheet). */ then?: (page: Page) => Promise<void>; /** Skip the "last control" check (a dialog or sheet is open). */ open?: boolean }

async function walk(page: Page, stops: Stop[]) {
  for (const stop of stops) {
    await test.step(stop.path, async () => {
      await page.goto(stop.path);
      await expect(page.locator('main h1').first()).toBeVisible();
      await page.waitForLoadState('networkidle');
      if (stop.then) await stop.then(page);
      expect(await page.evaluate(layoutProblems, undefined), `layout on ${stop.path}`).toEqual([]);
      expect(await marked(page), `bottom bar on ${stop.path}`).toBe(stop.nav);
      if (!stop.open) {
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        expect(await page.evaluate(lastControlProblem), `end of ${stop.path}`).toBeNull();
        expect(await page.evaluate(layoutProblems, undefined), `layout at the end of ${stop.path}`).toEqual([]);
      }
    });
  }
}

/** From the end of a long page, a tap on the bottom bar opens the next page at its top. */
async function opensAtTop(page: Page, from: string, linkName: string | RegExp) {
  await page.goto(from);
  await expect(page.locator('main h1').first()).toBeVisible();
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  expect(await page.evaluate(() => window.scrollY), `${from} is long enough to scroll`).toBeGreaterThan(100);
  await page.getByTestId('mobile-nav').getByRole('link', { name: linkName }).click();
  await expect(page).not.toHaveURL(new RegExp(`${from}$`));
  await expect(page.locator('main h1').first()).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.scrollY), { message: `scroll position after leaving ${from}` }).toBe(0);
}

test.describe.configure({ mode: 'serial' });

let group: { id: number; session: number; plan: number } | null = null;

test('dreamer on a phone: every page fits, the bar marks where you are, and the check-in save bar stays clear', async ({ browser }) => {
  test.setTimeout(180_000);
  const page = await signedIn(browser, 'alicia');
  const ctx = page.context();
  const me = await api<{ user: { id: number } }>(ctx, 'get', '/auth/me');
  const dreams = await api<{ id: number }[]>(ctx, 'get', '/dreamers/me/dreams');
  const sessions = await api<{ id: number; status: string }[]>(ctx, 'get', '/dreamers/me/sessions');
  const past = sessions.find((s) => s.status === 'completed')!;
  const surveys = await api<{ id: number }[]>(ctx, 'get', '/surveys');

  // A live group session with Alicia in the room, run by her coach.
  const coach = await signedIn(browser, 'maya');
  const g = await api<{ id: number }>(coach.context(), 'post', '/groups', { name: `Phone Circle ${Date.now() % 100000}`, kind: 'circle', description: 'Thursdays at six, in the back room of the library.' });
  await api(coach.context(), 'post', `/groups/${g.id}/members`, { userId: me.user.id });
  const s = await api<{ id: number }>(coach.context(), 'post', `/groups/${g.id}/sessions`, {});
  await api(ctx, 'post', `/groups/sessions/${s.id}/join`, {});
  await api(coach.context(), 'patch', `/groups/sessions/${s.id}/attendees/${me.user.id}`, { status: 'approved' });
  // Alicia looks around at a later part whose poll the coach has opened: the "Back to the group" bar and a poll are on screen.
  await api(coach.context(), 'post', `/groups/sessions/${s.id}/blocks/help/poll`, { action: 'open' });
  await api(ctx, 'post', `/groups/sessions/${s.id}/position`, { blockId: 'help' });
  const plan = await api<{ id: number }>(coach.context(), 'post', '/groups/plans', { starter: 'circle-classic' });
  group = { id: g.id, session: s.id, plan: plan.id };
  await coach.context().close();

  await walk(page, [
    { path: '/home', nav: 'Home' },
    { path: '/dreams', nav: 'Dream Journal' },
    { path: `/dreams/${dreams[0]!.id}`, nav: 'Dream Journal' },
    { path: '/intentions', nav: 'Intention items' },
    { path: '/care', nav: 'CARE' },
    { path: '/care/energy', nav: 'CARE' },
    { path: '/journal', nav: 'Reflections' },
    { path: '/check-in', nav: NONE },
    { path: '/sessions', nav: MORE },
    { path: `/sessions/${past.id}`, nav: MORE },
    { path: '/surveys', nav: MORE },
    ...(surveys[0] ? [{ path: `/surveys/${surveys[0].id}`, nav: MORE }] : []),
    { path: '/groups', nav: MORE },
    { path: `/groups/${g.id}`, nav: MORE },
    { path: `/groups/session/${s.id}`, nav: MORE },
    { path: '/who-can-see', nav: NONE },
    { path: '/home', nav: 'Home', open: true, then: async (p) => { await p.getByTestId('nav-more').click(); await expect(p.getByTestId('more-sheet')).toBeVisible(); } },
  ]);

  // Looking around in a live session: the "Back to the group" bar sits on top of the bottom bar, inside the screen,
  // and the open poll under it can still be reached.
  await page.goto(`/groups/session/${s.id}`);
  await expect(page.getByTestId('back-to-group-bar')).toBeVisible();
  await expect(page.getByTestId('poll-send')).toBeVisible();
  expect(await page.evaluate(layoutProblems, '[data-testid=back-to-group-bar]'), 'back-to-group bar').toEqual([]);
  const backBar = (await page.getByTestId('back-to-group-bar').boundingBox())!;
  const backBtn = (await page.getByTestId('back-to-group').boundingBox())!;
  const bottomNav = (await page.getByTestId('mobile-nav').boundingBox())!;
  expect(backBtn.height, 'Back to the group is a full-size touch target').toBeGreaterThanOrEqual(44);
  expect(backBar.y + backBar.height, 'the bar ends where the bottom bar starts').toBeLessThanOrEqual(bottomNav.y + 1);
  expect(backBtn.x + backBtn.width, 'Back to the group is inside the screen').toBeLessThanOrEqual(390);
  for (const b of await page.getByTestId('it-part-btn').all()) expect((await b.boundingBox())!.height, 'itinerary headers are full-size touch targets').toBeGreaterThanOrEqual(44);

  // Dream Journal: the Filters dialog, the add dialog with "Pick a month" open and a card's More menu all fit, and
  // the docked "Add a dream" bar sits on the bottom bar without covering the last card's buttons.
  await page.goto('/dreams');
  await expect(page.getByTestId('dream-card').first()).toBeVisible();
  await page.getByTestId('dream-filters-open').click();
  await expect(page.getByTestId('dream-filters-dialog')).toBeVisible();
  expect(await page.evaluate(layoutProblems, '.dd-filters-dialog'), 'dream filters dialog').toEqual([]);
  await page.keyboard.press('Escape');
  await page.getByTestId('dream-add-docked').click();
  await page.getByTestId('dream-timeline-month').check({ force: true });
  await expect(page.getByTestId('dream-timeline-year-select')).toBeVisible();
  expect(await page.evaluate(layoutProblems, '.dd-month-row'), 'add-a-dream dialog with a month picked').toEqual([]);
  await page.keyboard.press('Escape');
  await page.getByTestId('dream-menu').first().click();
  await expect(page.getByTestId('dream-menu-edit')).toBeVisible();
  expect(await page.evaluate(layoutProblems, '.menu-floating'), 'a dream card’s More menu').toEqual([]);
  await page.keyboard.press('Escape');
  const addBar = (await page.locator('.dd-add-bar').boundingBox())!;
  const dreamsNav = (await page.getByTestId('mobile-nav').boundingBox())!;
  expect(addBar.y + addBar.height, 'the Add a dream bar ends where the bottom bar starts').toBeLessThanOrEqual(dreamsNav.y + 1);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  expect(await page.evaluate(lastControlProblem), 'end of the dream list, with the Add bar docked').toBeNull();

  // Check-in with an area and a dream open: the save bar's text and button sit side by side, and the bar
  // sits on top of the bottom bar without covering the end of the form.
  await page.goto('/check-in');
  await page.locator('[data-testid=checkin-picker] button', { hasText: 'Energy' }).click();
  await page.locator('[data-testid=checkin-picker] button', { hasText: 'Contribution' }).click();
  await page.getByRole('radio', { name: /^7/ }).first().click();
  expect(await page.evaluate(layoutProblems, undefined), 'check-in with two areas open').toEqual([]);
  expect(await page.evaluate(layoutProblems, '[data-testid=checkin-footer]'), 'check-in save bar').toEqual([]);
  const bar = (await page.getByTestId('checkin-footer').boundingBox())!;
  const save = (await page.getByTestId('checkin-save').boundingBox())!;
  const nav = (await page.getByTestId('mobile-nav').boundingBox())!;
  expect(save.height, 'Save is a full-size touch target').toBeGreaterThanOrEqual(44);
  expect(bar.y + bar.height, 'the save bar ends where the bottom bar starts').toBeLessThanOrEqual(nav.y + 1);
  expect(save.x + save.width, 'Save is inside the screen').toBeLessThanOrEqual(390);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  expect(await page.evaluate(lastControlProblem), 'end of the check-in form, with the save bar docked').toBeNull();
  await expect(page.getByTestId('checkin-save')).toBeInViewport();

  // Leaving the unsaved check-in asks first; this test is about layout, so start clean.
  await page.context().close();
  const fresh = await signedIn(browser, 'alicia');
  await opensAtTop(fresh, '/journal', 'Dream Journal');
  await opensAtTop(fresh, '/care', 'Home');
  await fresh.context().close();
});

test('coach on a phone: their dreamers, a dreamer, the session workspace, groups, projects and KPIs fit', async ({ browser }) => {
  test.setTimeout(180_000);
  const page = await signedIn(browser, 'maya');
  const ctx = page.context();
  const dash = await api<{ dreamers: { dreamer: { id: number; name: string } }[] }>(ctx, 'get', '/coach/dashboard');
  const dreamer = dash.dreamers.find((r) => r.dreamer.name.startsWith('Alicia'))!.dreamer.id;
  const sessions = await api<{ id: number; status: string }[]>(ctx, 'get', `/dreamers/${dreamer}/sessions`);
  let open = sessions.find((s) => s.status !== 'completed');
  const created = !open;
  if (!open) open = await api<{ id: number; status: string }>(ctx, 'post', `/dreamers/${dreamer}/sessions`, {});
  const projects = await api<{ id: number }[]>(ctx, 'get', '/team/projects');

  await walk(page, [
    { path: '/coach', nav: 'My dreamers' },
    { path: `/dreamers/${dreamer}`, nav: 'My dreamers' },
    { path: `/dreamers/${dreamer}/dreams`, nav: 'My dreamers' },
    { path: `/dreamers/${dreamer}/sessions`, nav: 'My dreamers' },
    { path: `/dreamers/${dreamer}/intentions`, nav: 'My dreamers' },
    { path: `/dreamers/${dreamer}/history`, nav: 'My dreamers' },
    { path: `/dreamers/${dreamer}/reflections`, nav: 'My dreamers' },
    { path: `/dreamers/${dreamer}/session/${open.id}`, nav: 'My dreamers' },
    { path: '/groups', nav: 'Groups' },
    { path: '/groups/plans', nav: 'Groups' },
    ...(group ? [
      { path: `/groups/plans/${group.plan}`, nav: 'Groups', then: async (p: Page) => { await p.getByTestId('plan-row-edit').nth(1).click(); await expect(p.getByTestId('plan-row-form')).toBeVisible(); } },
      { path: `/groups/${group.id}`, nav: 'Groups' },
      { path: `/groups/session/${group.session}`, nav: 'Groups' },
      { path: `/groups/session/${group.session}`, nav: 'Groups', open: true, then: async (p: Page) => { await p.getByTestId('session-edit-flow').click(); await p.getByTestId('plan-row-edit').nth(2).click(); await expect(p.getByTestId('plan-row-form')).toBeVisible(); } },
      { path: `/groups/session/${group.session}`, nav: 'Groups', open: true, then: async (p: Page) => { await p.getByTestId('quick-poll').click(); await expect(p.getByTestId('quick-poll-form')).toBeVisible(); } },
    ] : []),
    { path: '/projects', nav: 'Projects' },
    { path: `/projects/${projects[0]!.id}`, nav: 'Projects' },
    { path: `/projects/${projects[0]!.id}`, nav: 'Projects', open: true, then: async (p) => { await p.getByTestId('project-menu').click(); await expect(p.getByTestId('project-delete')).toBeInViewport(); } },
    // Team projects: the date sheet, the Prioritizer, ideas, the team's top 3 and Think out loud (both steps).
    { path: `/projects/${projects[0]!.id}`, nav: 'Projects', open: true, then: async (p) => { await p.getByTestId('due-chip').first().click(); await expect(p.getByTestId('date-sheet')).toBeVisible(); await expect(p.getByTestId('date-none')).toBeInViewport(); } },
    { path: '/projects', nav: 'Projects', then: async (p) => { await p.getByTestId('ready-toggle').click(); await expect(p.getByTestId('retarget').first()).toBeVisible(); } },
    { path: '/projects', nav: 'Projects', open: true, then: async (p) => { await p.getByTestId('top-help').click(); await expect(p.getByTestId('prioritizer')).toBeVisible(); } },
    { path: '/projects/ideas', nav: 'Projects' },
    { path: '/projects/ideas', nav: 'Projects', open: true, then: async (p) => { await p.getByTestId('idea-row').first().click(); await expect(p.getByTestId('idea-dialog')).toBeVisible(); } },
    { path: '/projects/priorities', nav: 'Projects' },
    { path: '/projects/think', nav: 'Projects' },
    { path: '/projects/think', nav: 'Projects', then: async (p) => {
      await p.getByTestId('think-example').click();
      await p.getByTestId('think-sort').click();
      await expect(p.getByTestId('think-item').first()).toBeVisible();
      await expect(p.getByTestId('think-apply')).toBeInViewport(); // the bar sits above the bottom nav
      // Leave no plan behind for the pages that follow.
      p.once('dialog', (d) => void d.accept());
    } },
    { path: '/projects/think', nav: 'Projects', then: async (p) => { await p.getByTestId('think-start-over').click(); await expect(p.getByTestId('think-write')).toBeVisible(); } },
    { path: '/kpis', nav: 'My KPIs' },
    { path: '/surveys', nav: 'Surveys' },
    { path: '/who-can-see', nav: NONE },
  ]);
  await opensAtTop(page, '/kpis', 'Projects');

  if (created) await api(ctx, 'delete', `/dreamers/${dreamer}/sessions/${open.id}`);
  if (group) await api(ctx, 'patch', `/groups/sessions/${group.session}`, { status: 'ended' });
  if (group) await api(ctx, 'delete', `/groups/plans/${group.plan}`);
  await ctx.close();
});

test('Director on a phone: team pages, Orgs with invite links, People, surveys and KPIs fit', async ({ browser }) => {
  test.setTimeout(180_000);
  const page = await signedIn(browser, 'director');
  const ctx = page.context();
  const orgs = await api<{ id: number; name: string }[]>(ctx, 'get', '/admin/orgs');
  const surveys = await api<{ id: number; status: string }[]>(ctx, 'get', '/admin/surveys');
  const sent = surveys.find((s) => s.status !== 'draft');
  const team = await api<{ person: { id: number }; isMe: boolean }[]>(ctx, 'get', '/kpis/team');
  const coach = team.find((m) => !m.isMe)!.person.id;
  const invites = await api<{ orgId?: number; org?: { id: number } }[]>(ctx, 'get', '/admin/invites');
  const org = orgs.find((o) => invites.some((i) => (i.orgId ?? i.org?.id) === o.id)) ?? orgs[0]!;

  await walk(page, [
    { path: '/director', nav: 'Team' },
    { path: '/director/dreamers', nav: 'Dreamers' },
    { path: `/director/coaches/${coach}`, nav: 'Team' },
    { path: '/director/orgs', nav: MORE },
    { path: `/director/orgs/${org.id}`, nav: MORE },
    { path: '/director/people', nav: MORE },
    { path: '/director/surveys', nav: 'Surveys' },
    { path: '/director/surveys/new', nav: 'Surveys' },
    ...(sent ? [{ path: `/director/surveys/${sent.id}`, nav: 'Surveys' }] : []),
    // Ask the data: the "what leaves this app" card first, then an answer with its figures, chart, table and disclosure open.
    { path: '/director/insights', nav: NONE },
    { path: '/director/insights', nav: NONE, then: async (p) => {
      if (await p.getByTestId('ask-acknowledge').count()) await p.getByTestId('ask-acknowledge').click();
      await p.getByTestId('ask-input').fill('Who improved the most in commitment?');
      await p.getByTestId('ask-send').click();
      await expect(p.getByTestId('ask-answer')).toBeVisible();
      await p.getByTestId('ask-how').first().locator('summary').click();
      for (const el of [p.getByTestId('ask-send'), p.getByTestId('ask-how').first().locator('summary')]) expect((await el.boundingBox())!.height, 'Ask the data: full-size touch targets').toBeGreaterThanOrEqual(44);
    } },
    // Explore: the list of analyses, then a result with a wide table that scrolls inside its own box.
    { path: '/director/explore', nav: NONE },
    { path: '/director/explore?a=coach_activity&in=%7B%7D', nav: NONE, then: async (p) => {
      await expect(p.getByTestId('explore-table')).toBeVisible();
      await p.getByTestId('explore-analysis-select').selectOption('measure_change');
      await expect(p.getByTestId('explore-result')).toBeVisible();
      // Picking an analysis runs it; on a phone the result is brought into view rather than left below the form.
      await expect(p.locator('#explore-result-title')).toBeInViewport();
      await p.getByTestId('explore-cohort').locator('summary').click();
      for (const el of [p.getByTestId('explore-run'), p.getByTestId('explore-csv'), p.getByTestId('explore-cohort').locator('summary')]) expect((await el.boundingBox())!.height, 'Explore: full-size touch targets').toBeGreaterThanOrEqual(44);
    } },
    { path: '/kpis/team', nav: 'KPIs' },
    { path: '/kpis', nav: 'KPIs' },
    { path: `/kpis/people/${coach}`, nav: 'KPIs' },
    { path: '/projects', nav: MORE },
    { path: '/groups', nav: MORE },
    { path: '/groups/plans', nav: MORE },
    { path: '/coach', nav: MORE },
    { path: '/surveys', nav: MORE },
    { path: '/director', nav: 'Team', open: true, then: async (p) => { await p.getByTestId('nav-more').click(); await expect(p.getByTestId('more-sheet')).toBeVisible(); } },
  ]);

  // The invite-link row: address, then Copy, Edit, Pause and the two icon buttons, none on top of another
  // and all inside the screen.
  await page.goto(`/director/orgs/${org.id}`);
  const row = page.getByTestId('invite-link').first();
  await expect(row).toBeVisible();
  expect(await page.evaluate(layoutProblems, '[data-testid=invite-link]'), 'invite-link row').toEqual([]);
  for (const control of await row.locator('button, a[href], input').all()) {
    const box = (await control.boundingBox())!;
    expect(box.x, 'control starts inside the screen').toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, 'control ends inside the screen').toBeLessThanOrEqual(390);
  }

  await opensAtTop(page, '/director', 'Dreamers');
  await ctx.close();
});

test('Admin on a phone: Orgs, People, Data and Assistant fit, with exactly those four in the bar', async ({ browser }) => {
  test.setTimeout(180_000);
  const page = await signedIn(browser, 'director');
  const ctx = page.context();
  // The sample Director also holds the Admin view: switch to it the way a person does.
  await page.getByTestId('user-menu').click();
  await page.getByTestId('switch-view-admin').click();
  await expect(page).toHaveURL(/\/admin\/orgs$/);
  const bar = page.getByTestId('mobile-nav');
  // Assistant is there because the e2e server has the stand-in AI model (DC_AI_FAKE=1); without a key it is not.
  await expect(bar.locator(':scope > a')).toHaveText(['Orgs', 'People', 'Data', 'Assistant']);
  await expect(page.getByTestId('nav-more')).toHaveCount(0);
  const orgs = await api<{ id: number; name: string }[]>(ctx, 'get', '/admin/orgs');
  const invites = await api<{ org: { id: number } }[]>(ctx, 'get', '/admin/invites');
  const org = orgs.find((o) => invites.some((i) => i.org.id === o.id)) ?? orgs[0]!;

  await walk(page, [
    { path: '/admin/orgs', nav: 'Orgs' },
    { path: '/admin/orgs', nav: 'Orgs', open: true, then: async (p) => { await p.getByTestId('org-add').click(); await expect(p.getByTestId('org-name-input')).toBeVisible(); } },
    { path: `/admin/orgs/${org.id}`, nav: 'Orgs' },
    { path: `/admin/orgs/${org.id}`, nav: 'Orgs', open: true, then: async (p) => { await p.getByTestId('link-add').click(); await expect(p.getByTestId('link-form')).toBeVisible(); } },
    { path: '/admin/people', nav: 'People' },
    { path: '/admin/people', nav: 'People', open: true, then: async (p) => { await p.getByTestId('person-edit').first().click(); await expect(p.getByTestId('person-form')).toBeVisible(); } },
    { path: '/admin/data', nav: 'Data' },
    { path: '/admin/data?tab=import', nav: 'Data' },
    { path: '/admin/assistant', nav: 'Assistant' },
    { path: '/who-can-see', nav: NONE },
    { path: '/surveys', nav: NONE },
  ]);

  // The invite-link row in the Admin view: every control inside the screen.
  await page.goto(`/admin/orgs/${org.id}`);
  const row = page.getByTestId('invite-link').first();
  await expect(row).toBeVisible();
  expect(await page.evaluate(layoutProblems, '[data-testid=invite-link]'), 'invite-link row').toEqual([]);
  // Tap targets in the bar are at least 44px tall.
  for (const item of await bar.locator(':scope > a').all()) expect((await item.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  // A program page is not part of this view: it goes home to Orgs.
  await page.goto('/director');
  await expect(page).toHaveURL(/\/admin\/orgs$/);
  await ctx.close();
});
