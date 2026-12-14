/**
 * Team projects for coaches and the Director: Think out loud, calm dates, the top 3, the Prioritizer, ideas for
 * later, and two people editing one task without overwriting each other.
 *
 * Think out loud runs with the test planner here (DC_AI_FAKE=1; no AI is called); where a richer plan is needed the
 * browser's request to /api/team/think/plan is answered by the test, built from real ids.
 */
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { laterOnCreditDialog } from './creditDialog';

const ADMIN = { email: 'admin@example.org', password: 'admin-pass-2026' };
const TAG = Date.now() % 100000;

async function signedIn(browser: Browser, who: string): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await laterOnCreditDialog(page);
  await page.goto('/demo');
  await page.getByTestId(`demo-${who}@dreamcoach.demo`).click();
  await page.click('button[type=submit]');
  await page.waitForURL((u) => !u.pathname.startsWith('/demo') && !u.pathname.startsWith('/login'));
  return page;
}
async function api<T = any>(ctx: BrowserContext, method: 'get' | 'post' | 'patch' | 'put' | 'delete', path: string, data?: unknown): Promise<T> {
  const r = await ctx.request.fetch(`/api${path}`, { method, data });
  expect(r.ok(), `${method} ${path} → ${r.status()}`).toBeTruthy();
  return (await r.json()) as T;
}
const pad = (n: number) => String(n).padStart(2, '0');
const day = (offset: number) => { const d = new Date(); d.setDate(d.getDate() + offset); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// "Jan 3", as the think-out-loud plan writes a date (never with a year).
const plainWords = (d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;
// As a task's date chip and its toasts write it: with the year when it is not this year ("Jan 3, 2027" in December).
const words = (d: string) => `${plainWords(d)}${d.slice(0, 4) !== day(0).slice(0, 4) ? `, ${d.slice(0, 4)}` : ''}`;

interface Col { id: number; name: string; isDone: boolean }
interface TaskT { id: number; rev: number; title: string; projectId: number; columnId: number; description: string; dueOn: string | null; dueKind: string; priority: string; checklist: { id: string; text: string; done: boolean }[]; assignee: { id: number; name: string } | null; topFor: unknown[] }
interface ProjectT { id: number; name: string; columns: Col[]; tasks: TaskT[] }
const newProject = (ctx: BrowserContext, name: string) => api<ProjectT>(ctx, 'post', '/team/projects', { name: `${name} ${TAG}`, columns: ['To do', 'Doing', 'Done'] });
const newTask = (ctx: BrowserContext, p: ProjectT, body: Record<string, unknown>) => api<TaskT>(ctx, 'post', `/team/projects/${p.id}/tasks`, { columnId: p.columns[0]!.id, ...body });
const getTask = async (ctx: BrowserContext, projectId: number, taskId: number) => (await api<ProjectT>(ctx, 'get', `/team/projects/${projectId}`)).tasks.find((t) => t.id === taskId)!;

test.describe.configure({ mode: 'serial' });

test('Think out loud, test planner: what is sent is on screen; a plan is checked, unticked and set up', async ({ browser }) => {
  const page = await signedIn(browser, 'maya');
  await page.goto('/projects');
  await page.getByTestId('think-open').click();
  await expect(page).toHaveURL(/\/projects\/think$/);
  const sent = page.getByTestId('think-what-is-sent');
  await expect(sent).toContainText('Test planner');
  await expect(sent).toContainText('Nothing leaves this server');
  await expect(sent).toContainText('Never sent: anything about dreamers');
  await expect(sent).toContainText('Nothing is saved until you press Set it up');
  await expect(page.getByTestId('think-sort')).toBeDisabled();

  await page.getByTestId('think-example').click();
  await page.getByTestId('think-sort').click();
  await expect(page.getByTestId('think-summary')).toContainText('Sample plan.');
  const items = page.getByTestId('think-item');
  await expect(items).toHaveCount(3);
  await expect(items.nth(0)).toHaveAttribute('data-kind', 'task');
  await expect(items.nth(1)).toHaveAttribute('data-kind', 'idea');
  await expect(items.nth(2)).toHaveAttribute('data-kind', 'comment');
  await expect(items.nth(2)).toContainText('Book the community room');

  // Untick the idea: two things are set up, the idea is not.
  const ideasBefore = (await api<unknown[]>(page.context(), 'get', '/team/ideas')).length;
  await items.nth(1).getByTestId('think-tick').uncheck();
  await expect(page.getByTestId('think-apply')).toHaveText('Set it up (2)');
  await page.getByTestId('think-apply').click();
  const made = page.getByTestId('think-made').getByRole('link');
  await expect(made).toHaveCount(2);
  await expect(made.nth(0)).toContainText('Task:');
  await expect(made.nth(1)).toContainText('Note on: Book the community room');
  expect((await api<unknown[]>(page.context(), 'get', '/team/ideas')).length).toBe(ideasBefore);

  await made.nth(1).click();
  await expect(page.getByTestId('task-dialog')).toBeVisible();
  await expect(page.getByTestId('task-title')).toHaveText('Book the community room');
  await expect(page.getByTestId('comment').filter({ hasText: 'the deposit is paid now' })).toBeVisible();
  // The plan is gone from this browser once it is set up.
  await page.goto('/projects');
  await expect(page.getByTestId('think-open')).toHaveText(/Think out loud/);
  await page.context().close();
});

test('Think out loud: an update shows before and after, a problem item cannot be ticked, a revision sends history, a reload keeps the plan', async ({ browser }) => {
  const page = await signedIn(browser, 'priya');
  const ctx = page.context();
  const project = await newProject(ctx, 'Think stub');
  const task = await newTask(ctx, project, { title: 'Prepare the hall', dueOn: day(5), checklist: [{ text: 'Call the caretaker', done: true }, { text: 'Borrow chairs' }, { text: 'Print the signs' }] });
  const other = await newTask(ctx, project, { title: 'Write the welcome note' });
  const base = { notes: '', why: 'because you said so', tasks: [] as string[], projectId: 0, projectRef: '', taskId: 0, taskRef: '', column: '', when: '', deadline: false, who: '', importance: '', labels: [] as string[], rank: 0 };
  const snapshot = (t: TaskT) => ({ id: t.id, rev: t.rev, projectId: project.id, projectName: project.name, title: t.title, description: t.description, checklist: t.checklist, dueOn: t.dueOn, dueKind: t.dueKind, assignee: t.assignee, priority: t.priority });
  const plan = {
    summary: 'Three changes to the hall work.', questions: ['Who brings the chairs back?'],
    items: [
      { ...base, ref: 'i1', kind: 'update', title: task.title, taskId: task.id, tasks: ['call the caretaker', 'Print the signs', 'Set out the tables'], notes: 'The caretaker opens at eight.', when: day(9), deadline: true, importance: 'high', before: snapshot(task) },
      { ...base, ref: 'i2', kind: 'steps', title: other.title, taskId: other.id, tasks: ['Ask Jordan for a quote'], before: snapshot(other) },
      { ...base, ref: 'i3', kind: 'priority', title: other.title, taskId: other.id, rank: 1, before: snapshot(other) },
      { ...base, ref: 'i4', kind: 'comment', title: 'A task that has gone', taskId: 999999, notes: 'Still waiting.', problem: 'That task is no longer open.' },
    ],
  };
  const bodies: any[] = [];
  await page.route('**/api/team/think/plan', async (route) => {
    bodies.push(route.request().postDataJSON());
    await route.fulfill({ json: { plan, sent: { projects: 3, tasks: 14, ideas: 3, members: 4, namesRemoved: 2 } } });
  });

  await page.goto('/projects/think');
  await page.getByTestId('think-text').fill('The hall: chairs are sorted, tables are not. It has to be ready by the ninth.');
  await page.getByTestId('think-sort').click();
  await expect(page.getByTestId('think-item')).toHaveCount(4);
  await expect(page.getByTestId('think-sent')).toContainText('2 mentions of dreamers were left out');
  await expect(page.getByTestId('think-questions')).toContainText('Who brings the chairs back?');

  const update = page.getByTestId('think-item').nth(0);
  await expect(update).toContainText('Checklist becomes');
  await expect(update.locator('li', { hasText: 'Call the caretaker' })).toContainText('Done:');
  await expect(update.locator('li', { hasText: 'Set out the tables' })).toContainText('new');
  await expect(update.locator('li', { hasText: 'Print the signs' })).not.toContainText('new');
  await expect(update.getByTestId('think-comes-off')).toHaveText('Comes off: Borrow chairs');
  await expect(update).toContainText('Adds to the description');
  await expect(update.getByTestId('think-change').filter({ hasText: 'Date:' })).toContainText(`Target ${plainWords(day(5))}`);
  await expect(update.getByTestId('think-change').filter({ hasText: 'Date:' })).toContainText(`Deadline ${plainWords(day(9))}`);
  await expect(update.getByTestId('think-change').filter({ hasText: 'Importance:' })).toContainText('Normal');
  await expect(page.getByTestId('think-item').nth(1)).toContainText('Adds to the checklist');
  await expect(page.getByTestId('think-item').nth(2)).toContainText('Puts this at #1 of your top 3');

  const gone = page.getByTestId('think-item').nth(3);
  await expect(gone.getByTestId('think-problem')).toContainText('That task is no longer open.');
  await expect(gone.getByTestId('think-tick')).toBeDisabled();
  await expect(gone.getByTestId('think-tick')).not.toBeChecked();
  await expect(page.getByTestId('think-apply')).toHaveText('Set it up (3)');

  // Asking for a change sends the earlier plan (without the server's notes) and the feedback along; what I
  // unticked stays unticked in the revised plan.
  await page.getByTestId('think-item').nth(1).getByTestId('think-tick').uncheck();
  await page.getByTestId('think-feedback').fill('Keep the chairs step.');
  await page.getByTestId('think-revise').click();
  await expect.poll(() => bodies.length).toBe(2);
  await expect(page.getByTestId('think-kept-off')).toHaveText('The item you unticked stays unticked.');
  await expect(page.getByTestId('think-item').nth(1).getByTestId('think-tick')).not.toBeChecked();
  await expect(page.getByTestId('think-apply')).toHaveText('Set it up (2)');
  await page.getByTestId('think-item').nth(1).getByTestId('think-tick').check();
  expect(bodies[1].history).toHaveLength(1);
  expect(bodies[1].history[0].feedback).toBe('Keep the chairs step.');
  expect(bodies[1].history[0].plan.items[0].before).toBeUndefined();
  expect(bodies[1].history[0].plan.items).toHaveLength(4);

  // A reload keeps the plan, and the Projects page offers the way back.
  await page.reload();
  await expect(page.getByTestId('think-plan')).toBeVisible();
  await expect(page.getByTestId('think-item')).toHaveCount(4);

  await page.getByTestId('think-apply').click();
  await expect(page.getByTestId('think-made').getByRole('link')).toHaveCount(3);
  const after = await getTask(ctx, project.id, task.id);
  expect(after.checklist.map((c) => [c.text, c.done])).toEqual([['Call the caretaker', true], ['Print the signs', false], ['Set out the tables', false]]);
  expect(after.checklist[0]!.id).toBe(task.checklist[0]!.id);
  expect(after.description).toContain('The caretaker opens at eight.');
  expect([after.dueOn, after.dueKind, after.priority]).toEqual([day(9), 'deadline', 'high']);
  expect((await getTask(ctx, project.id, other.id)).checklist.map((c) => c.text)).toEqual(['Ask Jordan for a quote']);
  expect((await api<{ mine: number[] }>(ctx, 'get', '/team/priorities')).mine[0]).toBe(other.id);
  await api(ctx, 'put', '/team/priorities/mine', { taskIds: [] });
  await api(ctx, 'delete', `/team/projects/${project.id}`);
  await ctx.close();
});

test('Think out loud is hidden where it is not connected, and the Director sees a paused person with Resume', async ({ browser }) => {
  // A real (non-demo) Director on a server without an API key: no button, and the page says so plainly.
  const real = await (await browser.newContext()).newPage();
  await real.goto('/login');
  await real.fill('#email', ADMIN.email);
  await real.fill('#password', ADMIN.password);
  await real.click('button[type=submit]');
  await real.waitForURL((u) => !u.pathname.startsWith('/login'));
  // This test server runs the test planner, so the status is answered as a server without a key would answer it.
  await real.route('**/api/team/think/status', (route) => route.fulfill({ json: { mode: 'off', paused: false, perHour: 60, textMax: 20000 } }));
  await real.goto('/projects');
  await expect(real.getByTestId('project-add')).toBeVisible();
  await expect(real.getByTestId('think-open')).toHaveCount(0);
  await real.goto('/projects/think');
  await expect(real.getByTestId('think-off')).toContainText('isn’t connected on this server yet');
  await real.context().close();

  const director = await signedIn(browser, 'director');
  let resumed: any = null;
  let alerts = [{ member: { id: 4242, name: 'Maya Thompson', initials: 'MT' }, pausedAt: new Date().toISOString(), calls: 60 }];
  await director.route('**/api/team/think/alerts', (route) => route.fulfill({ json: alerts }));
  await director.route('**/api/team/think/resume', (route) => { resumed = route.request().postDataJSON(); alerts = []; return route.fulfill({ json: { ok: true } }); });
  await director.goto('/projects');
  await expect(director.getByTestId('think-alert')).toContainText('Think out loud is paused for Maya Thompson. It was used 60 times within an hour');
  await director.getByRole('button', { name: 'Resume Think out loud for Maya Thompson' }).click();
  await expect(director.getByText('Think out loud is back on for Maya.')).toBeVisible();
  expect(resumed).toEqual({ userId: 4242 });
  await expect(director.getByTestId('think-alert')).toHaveCount(0);
  await director.context().close();

  const coach = await signedIn(browser, 'daniel');
  let asked = false;
  await coach.route('**/api/team/think/alerts', (route) => { asked = true; return route.fulfill({ json: alerts }); });
  await coach.goto('/projects');
  await expect(coach.getByTestId('my-tasks')).toBeVisible();
  await expect(coach.getByTestId('think-alert')).toHaveCount(0);
  expect(asked).toBe(false);
  await coach.context().close();
});

test('dates: the date itself opens the sheet; a pick saves with Undo; a target can become a deadline', async ({ browser }) => {
  const page = await signedIn(browser, 'priya');
  const ctx = page.context();
  const project = await newProject(ctx, 'Dates');
  const task = await newTask(ctx, project, { title: 'Order the cake', dueOn: day(20) });
  await page.goto(`/projects/${project.id}?view=board`);
  const card = page.getByTestId('task-card').filter({ hasText: 'Order the cake' });
  await expect(card.getByTestId('due-chip')).toHaveText(`Target ${words(day(20))}`);

  await card.getByTestId('due-chip').click();
  await expect(page.getByTestId('date-sheet')).toBeVisible();
  await expect(page.getByTestId('task-dialog')).toHaveCount(0); // the chip did not open the task
  await page.getByTestId('date-tomorrow').click();
  await expect(page.getByTestId('date-sheet')).toHaveCount(0);
  await expect(card.getByTestId('due-chip')).toHaveText(`Target ${words(day(1))}`);
  await expect(page.getByText(`Target moved to ${words(day(1))}`)).toBeVisible();

  await card.getByTestId('due-chip').click();
  await page.getByTestId('date-deadline').click();
  await expect(page.getByText(`Deadline set for ${words(day(1))}`)).toBeVisible();
  await expect(page.getByTestId('date-sheet')).toBeVisible(); // the switch saves and the sheet stays
  await expect(page.getByRole('dialog', { name: /Deadline for/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(card.getByTestId('due-chip')).toHaveText(`Deadline ${words(day(1))}`);
  expect((await getTask(ctx, project.id, task.id)).dueKind).toBe('deadline');

  // Undo puts the kind back; the month grid picks any day; arrow keys move through it.
  await page.locator('.toast-action', { hasText: 'Undo' }).last().click();
  await expect(card.getByTestId('due-chip')).toHaveText(`Target ${words(day(1))}`);
  await card.getByTestId('due-chip').click();
  await page.locator(`[data-day="${day(1)}"]`).focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator(`[data-day="${day(8)}"]`)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(card.getByTestId('due-chip')).toHaveText(`Target ${words(day(8))}`);
  await card.getByTestId('due-chip').click();
  await page.getByTestId('date-none').click();
  await expect(page.getByText('Date cleared')).toBeVisible();
  await expect(card.getByTestId('due-chip')).toHaveCount(0);
  await api(ctx, 'delete', `/team/projects/${project.id}`);
  await ctx.close();
});

test('My tasks: passed targets are folded under "Ready when you are", with one-tap new targets and Fresh start', async ({ browser }) => {
  const page = await signedIn(browser, 'maya');
  await page.goto('/projects');
  const ready = page.getByTestId('my-tasks-ready');
  await expect(ready.getByTestId('ready-toggle')).toHaveAttribute('aria-expanded', 'false');
  await expect(ready.getByTestId('my-task')).toHaveCount(0);
  await ready.getByTestId('ready-toggle').click();
  const rows = ready.getByTestId('my-task');
  const before = await rows.count();
  expect(before).toBeGreaterThanOrEqual(2);
  await expect(rows.first().getByTestId('retarget')).toContainText('Ready when you are · target was');

  // One chip moves one task out of the group.
  await rows.first().getByTestId('retarget-tomorrow').click();
  await expect(page.getByText(`Target moved to ${words(day(1))}`)).toBeVisible();
  await expect(rows).toHaveCount(before - 1);

  // Fresh start gives the rest new targets; Undo puts them back.
  await page.getByTestId('fresh-start').click();
  await expect(page.getByRole('dialog')).toContainText('Deadlines are not touched');
  await page.getByRole('button', { name: 'Give them new targets' }).click();
  await expect(page.getByText(/New targets for \d+ tasks?/)).toBeVisible();
  await expect(page.getByTestId('my-tasks-ready')).toHaveCount(0);
  await page.locator('.toast-action', { hasText: 'Undo' }).last().click();
  await expect(page.getByTestId('my-tasks-ready')).toBeVisible();
  await expect(page.getByTestId('ready-toggle')).toContainText(String(before - 1));
  await page.context().close();
});

test('urgency wording: no "past due" or "urgent" anywhere, and one Time-sensitive chip in the sample project', async ({ browser }) => {
  const page = await signedIn(browser, 'director');
  const projects = await api<{ id: number; name: string }[]>(page.context(), 'get', '/team/projects');
  const graduation = projects.find((p) => p.name === 'Dream Series graduation')!;
  const banned = /past due|was due|urgent|overdue/i;
  await page.goto('/projects');
  await expect(page.getByTestId('my-tasks')).toBeVisible();
  await expect(page.getByTestId('project-card').filter({ hasText: 'Dream Series graduation' }).getByTestId('project-missed')).toHaveText('1 missed deadline');
  expect(await page.locator('main').innerText()).not.toMatch(banned);
  for (const view of ['board', 'list']) {
    await page.goto(`/projects/${graduation.id}?view=${view}`);
    await expect(page.getByTestId('project-page')).toBeVisible();
    await expect(page.getByTestId('time-sensitive')).toHaveCount(1);
    expect(await page.locator('main').innerText()).not.toMatch(banned);
  }
  await expect(page.getByTestId('due-chip').filter({ hasText: 'Missed deadline' })).toHaveCount(1);
  await page.getByRole('button', { name: 'Choose a guest speaker', exact: true }).click();
  await expect(page.getByTestId('task-priority')).toHaveValue('urgent'); // stored value unchanged…
  await expect(page.getByTestId('task-priority').locator('option:checked')).toHaveText('Critical'); // …shown as importance
  expect(await page.getByTestId('task-dialog').innerText()).not.toMatch(banned);
  await page.context().close();
});

test('top 3: add from the picker, a fourth warns what drops off, arrows reorder, the team sees it, Done clears it; the Prioritizer helps choose', async ({ browser }) => {
  const page = await signedIn(browser, 'priya');
  const ctx = page.context();
  const me = await api<{ user: { id: number } }>(ctx, 'get', '/auth/me');
  await api(ctx, 'put', '/team/priorities/mine', { taskIds: [] });
  const project = await newProject(ctx, 'Top three');
  const titles = ['Alpha task', 'Bravo task', 'Charlie task', 'Delta task'];
  const tasks: TaskT[] = [];
  for (const title of titles) tasks.push(await newTask(ctx, project, { title: `${title} ${TAG}`, assigneeId: me.user.id }));

  await page.goto('/projects');
  const card = page.getByTestId('my-top3');
  await expect(card).toContainText('Pick up to three tasks that matter most to you right now');
  const add = async (title: string, place: number) => {
    await card.getByTestId('top-add').click();
    await page.getByTestId('top-search').fill(title);
    await page.getByTestId('top-pick').filter({ hasText: title }).click();
    return page.getByTestId(`top-place-${place}`);
  };
  await (await add('Alpha task', 1)).click();
  await expect(card.getByTestId('top-slot').nth(0)).toContainText('Alpha task');
  await (await add('Bravo task', 2)).click();
  await (await add('Charlie task', 3)).click();
  await expect(card.getByTestId('top-slot').nth(2)).toContainText('Charlie task');

  // A fourth at number 1 says what would drop off before anything changes.
  const first = await add('Delta task', 1);
  await expect(first.getByTestId('top-bump')).toContainText('Charlie task');
  await first.click();
  await expect(card.getByTestId('top-slot').nth(0)).toContainText('Delta task');
  await expect(card.getByTestId('top-slot').nth(2)).toContainText('Bravo task');
  await expect(card).not.toContainText('Charlie task');

  // Arrows reorder.
  await card.getByRole('button', { name: /Move “Alpha task .*” up/ }).click();
  await expect(card.getByTestId('top-slot').nth(0)).toContainText('Alpha task');
  await expect(card.getByTestId('top-slot').nth(1)).toContainText('Delta task');

  // The badge is on the board card and in the task dialog; another coach sees it on the team page.
  await page.goto(`/projects/${project.id}?view=board`);
  await expect(page.getByTestId('task-card').filter({ hasText: 'Alpha task' }).getByTestId('top-badge')).toContainText('#1 you');
  const daniel = await signedIn(browser, 'daniel');
  await daniel.goto('/projects/priorities');
  const hers = daniel.getByTestId('top-member').filter({ hasText: 'Priya Raman' });
  await expect(hers.getByTestId('top-slot').nth(0)).toContainText('Alpha task');
  await expect(hers.getByTestId('top-up')).toHaveCount(0); // only the owner changes a list
  await daniel.goto(`/projects/${project.id}?view=board`);
  await expect(daniel.getByTestId('task-card').filter({ hasText: 'Alpha task' }).getByTestId('top-badge')).toContainText('#1 Priya');
  await daniel.context().close();

  // The task dialog: choosing a place that pushes something off asks first.
  await page.getByRole('button', { name: `Charlie task ${TAG}`, exact: true }).click();
  await page.getByTestId('task-top3-1').click();
  await expect(page.getByTestId('task-top3-bump')).toContainText('Bravo task');
  await page.getByTestId('task-top3-confirm').click();
  await expect.poll(async () => (await api<{ mine: number[] }>(ctx, 'get', '/team/priorities')).mine).toEqual([tasks[2]!.id, tasks[0]!.id, tasks[3]!.id]);
  await page.keyboard.press('Escape');

  // Moving a task to Done takes it off every list.
  await page.getByTestId('task-card').filter({ hasText: 'Charlie task' }).getByTestId('task-tick').getByRole('checkbox').click();
  await expect.poll(async () => (await api<{ mine: number[] }>(ctx, 'get', '/team/priorities')).mine).toEqual([tasks[0]!.id, tasks[3]!.id]);

  // Help me choose: three open tasks, three questions, Back undoes one, and nothing changes until the button.
  await api(ctx, 'put', '/team/priorities/mine', { taskIds: [] });
  const mine = (await api<{ id: number; done: boolean }[]>(ctx, 'get', '/team/my-tasks')).filter((t) => !t.done);
  // Only this test's three open tasks are Priya's for a moment (her other tasks get her back at the end).
  const lent = mine.filter((t) => !tasks.some((x) => x.id === t.id));
  for (const t of lent) await api(ctx, 'patch', `/team/tasks/${t.id}`, { assigneeId: null, rev: (t as any).rev });
  await page.goto('/projects');
  await page.getByTestId('top-help').click();
  await expect(page.getByTestId('pz-progress')).toHaveText('1 of 3');
  await page.getByTestId('pz-choice').filter({ hasText: 'Alpha task' }).click();
  await expect(page.getByTestId('pz-progress')).toHaveText('2 of 3');
  await page.getByTestId('pz-back').click();
  await expect(page.getByTestId('pz-progress')).toHaveText('1 of 3');
  // Delta beats everything, then Bravo beats Alpha.
  for (let i = 0; i < 3; i++) {
    const choices = page.getByTestId('pz-choice');
    const delta = choices.filter({ hasText: 'Delta task' });
    if (await delta.count()) await delta.click(); else await choices.filter({ hasText: 'Bravo task' }).click();
  }
  await expect(page.getByTestId('pz-result').locator('li')).toHaveText([/Delta task/, /Bravo task/, /Alpha task/]);
  expect((await api<{ mine: number[] }>(ctx, 'get', '/team/priorities')).mine).toEqual([]);
  await page.getByTestId('pz-done').click();
  await expect(page.getByTestId('prioritizer')).toHaveCount(0);
  await expect(page.getByTestId('my-top3').getByTestId('top-slot').nth(0)).toContainText('Delta task');
  expect((await api<{ mine: number[] }>(ctx, 'get', '/team/priorities')).mine).toEqual([tasks[3]!.id, tasks[1]!.id, tasks[0]!.id]);

  // A column put in order with the same questions: the order is shared, and survives a reload.
  await page.goto(`/projects/${project.id}?view=board`);
  const column = page.getByTestId('board-column').filter({ has: page.getByText('To do', { exact: true }) });
  await expect(column.getByTestId('task-card')).toHaveText([/Alpha/, /Bravo/, /Delta/]);
  await column.getByTestId('column-menu').click();
  await page.getByTestId('column-order').click();
  for (let i = 0; i < 3; i++) await page.getByTestId('pz-choice').nth(1).click(); // the later one first, every time
  await expect(page.getByTestId('pz-result').locator('li')).toHaveText([/Delta/, /Bravo/, /Alpha/]);
  await page.getByTestId('pz-done').click();
  await expect(column.getByTestId('task-card')).toHaveText([/Delta/, /Bravo/, /Alpha/]);
  await page.reload();
  await expect(column.getByTestId('task-card')).toHaveText([/Delta/, /Bravo/, /Alpha/]);

  for (const t of lent) await api(ctx, 'patch', `/team/tasks/${t.id}`, { assigneeId: me.user.id, rev: (t as any).rev + 1 });
  await api(ctx, 'put', '/team/priorities/mine', { taskIds: [] });
  await api(ctx, 'delete', `/team/projects/${project.id}`);
  await ctx.close();
});

test('ideas for later: add, edit, move one onto a board, start a project from another', async ({ browser }) => {
  const page = await signedIn(browser, 'daniel');
  const ctx = page.context();
  const project = await newProject(ctx, 'Idea home');
  await page.goto('/projects');
  await page.getByTestId('ideas-link').click();
  await expect(page).toHaveURL(/\/projects\/ideas$/);

  const one = `A lending shelf ${TAG}`;
  await page.getByTestId('idea-input').fill(one);
  await page.getByTestId('idea-add').click();
  await expect(page.getByText('Idea saved.')).toBeVisible();
  const row = page.getByTestId('idea-row').filter({ hasText: one });
  await expect(row).toBeVisible();

  // Edit: notes and where it belongs.
  await row.click();
  await page.getByTestId('idea-notes').fill('Books and tools the coaches pass around.');
  await page.getByTestId('idea-project').selectOption({ label: project.name });
  await page.getByTestId('idea-save').click();
  await expect(row).toContainText('Books and tools');
  await expect(row).toContainText(`belongs with ${project.name}`);
  // It is on no board and in nobody's list.
  expect((await api<ProjectT>(ctx, 'get', `/team/projects/${project.id}`)).tasks).toHaveLength(0);

  // Move to a project: it becomes a task and leaves the list.
  await row.click();
  await page.getByTestId('idea-move-open').click();
  await expect(page.getByTestId('idea-move-project').locator('option:checked')).toHaveText(project.name);
  await page.getByTestId('idea-move-column').selectOption({ label: 'Doing' });
  await page.getByTestId('idea-move-confirm').click();
  await expect(page.getByText(`Moved to ${project.name}`)).toBeVisible();
  await expect(row).toHaveCount(0);
  await page.goto(`/projects/${project.id}?view=board`);
  const card = page.getByTestId('board-column').filter({ has: page.getByText('Doing', { exact: true }) }).getByTestId('task-card').filter({ hasText: one });
  await expect(card).toBeVisible();
  await card.click();
  await expect(page.getByTestId('task-description')).toHaveValue('Books and tools the coaches pass around.');
  await page.keyboard.press('Escape');

  // Start a project from an idea: the form is filled in, the idea goes once the project exists.
  const two = `Winter open house ${TAG}`;
  await api(ctx, 'post', '/team/ideas', { title: two, notes: 'An evening for families in January.' });
  await page.goto('/projects/ideas');
  await page.getByTestId('idea-row').filter({ hasText: two }).click();
  await page.getByTestId('idea-start-project').click();
  await expect(page.getByTestId('project-name')).toHaveValue(two);
  await expect(page.getByTestId('project-description')).toHaveValue('An evening for families in January.');
  await page.getByTestId('project-save').click();
  await expect(page).toHaveURL(/\/projects\/\d+$/);
  await expect(page.getByTestId('project-title')).toHaveText(two);
  const made = Number(page.url().split('/').pop());
  expect((await api<{ title: string }[]>(ctx, 'get', '/team/ideas')).some((i) => i.title === two)).toBe(false);
  await api(ctx, 'delete', `/team/projects/${made}`);
  await api(ctx, 'delete', `/team/projects/${project.id}`);
  await ctx.close();
});

test('two people on one task: different fields both stick, a description clash keeps both texts, ticks never overwrite', async ({ browser }) => {
  const a = await signedIn(browser, 'maya');
  const b = await signedIn(browser, 'daniel');
  const project = await newProject(a.context(), 'Shared task');
  const task = await newTask(a.context(), project, { title: 'Plan the walkthrough', description: 'First draft.', checklist: [{ text: 'Step one' }, { text: 'Step two' }] });
  const url = `/projects/${project.id}?view=board&task=${task.id}`;
  await a.goto(url);
  await b.goto(url);
  await expect(a.getByTestId('task-dialog')).toBeVisible();
  await expect(b.getByTestId('task-dialog')).toBeVisible();

  // A changes the importance; B, still looking at the old task, changes the date. Both stick, nobody is asked anything.
  await a.getByTestId('task-priority').selectOption('high');
  await expect(a.getByTestId('task-save-state')).toContainText('Saved');
  await b.getByTestId('task-due').getByTestId('due-chip').click();
  await b.getByTestId('date-tomorrow').click();
  await expect(b.getByTestId('task-due').getByTestId('due-chip')).toHaveText(`Target ${words(day(1))}`);
  await expect(b.getByTestId('task-clash')).toHaveCount(0);
  await expect(b.getByTestId('task-priority')).toHaveValue('high'); // A's change arrived with the answer
  let now = await getTask(a.context(), project.id, task.id);
  expect([now.priority, now.dueOn]).toEqual(['high', day(1)]);

  // Both change the importance: the second one is told, and chooses.
  await a.getByTestId('task-priority').selectOption('low');
  await expect(a.getByTestId('task-save-state')).toContainText('Saved');
  await b.getByTestId('task-priority').selectOption('urgent');
  await expect(b.getByTestId('task-clash')).toContainText('Maya changed the importance to Nice to have while you were editing.');
  expect((await getTask(a.context(), project.id, task.id)).priority).toBe('low'); // not overwritten
  await b.getByTestId('clash-mine').click();
  await expect(b.getByTestId('task-clash')).toHaveCount(0);
  await expect.poll(async () => (await getTask(a.context(), project.id, task.id)).priority).toBe('urgent');

  // Both edit the description. B's text stays in the box; nothing of A's is lost until B chooses.
  await a.getByTestId('task-description').fill('Maya’s version of the plan.');
  await a.getByTestId('task-title').focus();
  await expect(a.getByTestId('task-save-state')).toContainText('Saved');
  await b.getByTestId('task-description').fill('Daniel’s version of the plan.');
  await b.getByTestId('task-title').focus();
  await expect(b.getByTestId('desc-clash')).toContainText('Maya also edited this description. Your text is still here.');
  await expect(b.getByTestId('task-description')).toHaveValue('Daniel’s version of the plan.');
  expect((await getTask(a.context(), project.id, task.id)).description).toBe('Maya’s version of the plan.');
  await b.getByTestId('desc-show-theirs').click();
  await expect(b.getByTestId('desc-theirs')).toContainText('Maya’s version of the plan.');
  await b.getByTestId('desc-save-mine').click();
  await expect(b.getByTestId('desc-clash')).toHaveCount(0);
  await expect.poll(async () => (await getTask(a.context(), project.id, task.id)).description).toBe('Daniel’s version of the plan.');

  // Each ticks a different step from the same starting state: both ticks are kept.
  await a.reload();
  await b.reload();
  await a.getByTestId('checklist-item').filter({ hasText: 'Step one' }).getByRole('checkbox').click();
  await b.getByTestId('checklist-item').filter({ hasText: 'Step two' }).getByRole('checkbox').click();
  await expect.poll(async () => (await getTask(a.context(), project.id, task.id)).checklist.map((c) => c.done)).toEqual([true, true]);
  await expect(b.getByTestId('task-checklist-progress')).toHaveText('2/2');
  // A removes a step B is about to rename: B is told, and sees the task as it is.
  await a.getByRole('button', { name: 'Remove “Step two”' }).click();
  await expect(a.getByTestId('checklist-item')).toHaveCount(1);
  await b.getByTestId('checklist-item').filter({ hasText: 'Step two' }).getByRole('checkbox').click();
  await expect(b.getByText('That step was removed by someone else.')).toBeVisible();
  await expect(b.getByTestId('checklist-item')).toHaveCount(1);

  await api(a.context(), 'delete', `/team/projects/${project.id}`);
  await a.context().close();
  await b.context().close();
});
