# Dream Coach — client implementation guide

This guide is for anyone implementing or changing a client page. The server, data
model, privacy layer, shared types, UI kit, hooks, routing and app shell already
exist. Pages are built on top of them — do not duplicate or bypass them.

## Run / check

```bash
npm run dev            # API on :3000 + Vite on :5173 (proxying /api)
npm run typecheck      # tsc for client AND server — must pass before you are done
npm run build          # production client build into dist/
# screenshot a page (server must be running on :3005 or pass base as 6th arg)
node scripts/screenshot.mjs /care out.png 1280 800 alicia@dreamcoach.demo
```

A shared dev server is often already running on **http://localhost:3005** using
`data/dev.db` (`DC_PORT=3005 DC_DB=data/dev.db npx tsx server/index.ts`). It serves
the *built* client from `dist/`, so run `npm run build` to see client changes
there, or use Vite on :5173 for hot reload (`npm run dev:client` with
`DC_PORT=3000` server).

Demo accounts (password `dream2026` for all): dreamers `alicia@dreamcoach.demo`
(highly engaged), `darnell@dreamcoach.demo` (has the Energy 4→8 journal story),
`grace@dreamcoach.demo`, `marcus@dreamcoach.demo` (achieved a dream),
`tamsin@dreamcoach.demo` (light user), `lena@dreamcoach.demo` (new, 2 months);
coaches `maya@`, `daniel@`, `priya@dreamcoach.demo`; director
`director@dreamcoach.demo` (also coaches Sam Whitaker).

## Where things live

| Path | What |
|---|---|
| `shared/types.ts` | **The API contract.** Every response/request shape. Read it first. |
| `shared/care.ts` | CARE categories, `CATEGORY_META` (label, color, tint, prompt, sub-areas) |
| `client/api/hooks.ts` | TanStack Query hooks for every endpoint + mutations (auto-invalidate) |
| `client/api/client.ts` | `get/post/patch/put/del`, `errorMessage(e)` |
| `client/auth/AuthContext.tsx` | `useAuth()` → `{ auth, login, logout, unlockPrivate, lockPrivate }`; `useUser()` |
| `client/components/ui.tsx` | UI kit (below) |
| `client/components/icons.tsx` | Inline SVG icons (`IconLock`, `IconCheck`, …) |
| `client/components/charts.tsx` | `TrendChart`, `MultiTrendChart`, `SourceLegend`, `Sparkline` |
| `client/components/WheelOfLife.tsx` | The CARE wheel (static or interactive, with compare overlay) |
| `client/components/toast.tsx` | `useToast().toast(message, 'success' \| 'error' \| 'info' \| 'private')` |
| `client/lib/format.ts` | `fmtDate`, `fmtDateTime`, `relativeTime`, `dayHeading`, `pct`, `num`, `signed`, `plural`, `firstName` |
| `client/app/routes.ts` | `staffDreamerPath(id, tab?)`, `sessionPath(id, sid)`, `presentPath(id, sid)` |
| `client/app/Shell.tsx` | Top bar + nav for dreamer and staff; `PrivacyControl` lives in the dreamer top bar |
| `client/styles/*.css` | tokens → base → components → features. Add page CSS to `client/styles/features.css` under a clearly labelled section, using the tokens. |
| `client/features/<role>/<Page>.tsx` | Pages. One file per page; small sub-components may live next to it (`features/<role>/<Thing>.tsx`). |

Path aliases: `@/…` → `client/…`, `@shared/…` → `shared/…`.

## UI kit (client/components/ui.tsx)

- `Button` — `variant: 'primary'|'secondary'|'ghost'|'danger'|'gold'`, `size: 'sm'|'md'|'lg'`, `block`, `icon`, `loading`
- `Card` (`pad`, `pad="sm"`, `soft`), `CardHead({title, sub, actions})`
- `PageHeader({eyebrow, title, lead, actions})`
- `Field({label, hint, error, htmlFor})`, `TextInput`, `TextArea` (auto-grows)
- `RatingInput({value, onChange, category?, compact?, allowClear?, decimals?})` — 0–10 pills, colored by category;
  `decimals` adds the *In between?* box for a value like 7.5 (dreamer ratings, group session wrap-up ratings and scale polls)
- `PercentInput({value, onChange, color?})` — range + number for 0–100 (the number box takes one decimal, like 62.5)
- `ScoreInput({kind: 'rating'|'progress', value, onChange, label})` — the one-decimal number box both of those use
  (a text field with a decimal keyboard, role spinbutton; "7," and "7." wait for the digit)
- Ratings, progress, their averages and changes are formatted with `shared/score.ts` (`fmtScore`, `fmtPercent`,
  `fmtSignedScore`; `num`, `pct` and `signed` in `lib/format.ts` call them): a decimal only when there is one.
- `PrivacyToggle({value, onChange, size?})` — the per-entry Shared/Private switch (shows lock icon when private)
- `Chip`, `CategoryChip({category, short?})`, `SourceChip({source, coachName?})`, `PrivateChip`
- `Avatar({initials, size?, tone?})`, `Segmented({value, onChange, options})`
- `EmptyState({icon, title, children, action})` — every list needs a warm empty state
- `Spinner`, `LoadingPage`, `Skeleton`
- `Stat({label, value, sub, delta})`, `Delta({value, suffix?})` (rounded to one decimal), `Bar({value, color, large})`
- `Check({checked, onChange, label})` — round completion checkbox
- `Modal({open, onClose, title, footer, size?})`, `ConfirmDialog(...)`, `Dropdown({trigger, children})`
- `Tooltip({tip, children, label?, testId?})` (`components/Tooltip.tsx`) — a button that explains itself: hover, keyboard
  focus, tap to toggle on touch; linked with `aria-describedby`; portaled and kept inside the viewport. For a short "why",
  never the only copy of something important.

CSS utility classes: `.page`, `.page-narrow`, `.page-wide`, `.grid .grid-2/3/4`,
`.stack`, `.row`, `.row-wrap`, `.spread`, `.grow`, `.muted`, `.small`, `.tiny`,
`.tnum`, `.table-wrap table.table`, `.list .list-item`, `.timeline .timeline-item`,
`.note-block(.private)`, `.callout(.callout-private|.callout-gold|.callout-muted)`,
`.tabs .tab`, `.stat-row`, `.chart-wrap`, `.legend`.

## Charts

Read `CATEGORY_META[cat].color` for series colors; never invent colors. One y-axis
per chart. Session entries = solid dots, self check-ins = hollow dots (the
`TrendChart` does this; add `<SourceLegend color=…/>` under it). Direct-label
series. Use `MultiTrendChart` when showing all four CARE lines together.

## Data & privacy rules (non-negotiable)

1. **Never filter privacy client-side.** The server already returns only what the
   viewer may see. `isPrivate` is only ever `true` on the dreamer's own entries when
   their session is unlocked. Render a `PrivateChip`/lock on those; never show
   placeholders, counts, or "hidden" hints anywhere.
2. **Staff pages must not mention private entries at all** — not even "no private
   entries". Only the dreamer's own UI has privacy controls.
3. Dreamer pages use `'me'` as the dreamer ref (`useOverview('me')`). Staff pages
   use the numeric `dreamerId` from the route.
4. After a mutation the hooks invalidate the dreamer's queries + coach/director
   aggregates; you do not need manual refetches. Show a toast on success
   (`'private'` kind when something was saved as private, with the message
   "Saved as private — private entries are currently hidden." if
   `!auth.privateUnlocked`).
5. When the dreamer marks something private while private entries are hidden, it
   disappears from the list; that is expected — the toast explains it.
6. No dead buttons. Every control must do something real through a hook, or not exist.
7. Dummy accounts (DECISIONS #188, #189): the server leaves them out of every figure unless the
   Director or Admin view has **Include dummy data** on, so never filter or recount them
   client-side. The one exception is a count the page works out itself from a people list that
   holds dummies (My coaching's tiles): count `!isDummy` unless `useDummyData().on`, so it matches
   the server's figures beside it. Wherever a person or their data is shown and the payload has `isDummy: true`,
   show `<DummyTag />` (`features/shared/DummyTag.tsx`) next to the name. Adding, Sign in as and
   deleting live on People (`features/admin/AddDummyDialog.tsx`, `PeoplePage.tsx`, hooks in
   `api/adminHooks.ts`).
8. Include dummy data (#189) is one switch per browser (`lib/dummyData.ts`); `api/client.ts`
   sends it as `x-dc-include-dummy: 1` on every request, and a download link adds
   `includeDummy=1`. Use `features/shared/DummyData.tsx`: `<DataPageSwitch />` under the header of
   a new data page, `<DummyDataMark />` beside each figure, chart or table on it,
   `useDummyNotice(isDummy)` on a page that shows one person's data. The strip under the top bar
   (`<DummyDataBanner />`) is already in every Director and Admin shell. After changing the switch,
   every query is cancelled and refetched; a new hook needs nothing extra.

## Tone & design

- Warm, calm, personal. Encouraging without being childish; no gamification, no
  streak shaming, no overdue/red alarms. Marking an intention item inactive (−) is a
  neutral act, never a failure. Say "intention item(s)" (or "intention(s)" in tight
  spots), never "action" for these (#179, #181). Use language like "What's on your
  mind?", "Make active again", "Celebrate".
- Clear hierarchy: `PageHeader` with an eyebrow, then cards. Keep text concise.
- Responsive: phones (≥360px) and laptops. Use the grid utilities; tables wrap in
  `.table-wrap`. Touch targets ≥ 44px.
- Loading: use `LoadingPage` or `Skeleton`; errors: a `.callout` with
  `errorMessage(error)`.
- Dates: `fmtDate`, `relativeTime`, `dayHeading` from `lib/format`.
- Add `data-testid` attributes to key controls so E2E tests can target them
  (e.g. `data-testid="add-action"`, `"intention"`, `"checkin-save"`; test ids may keep
  the internal name "action", the words on screen may not).

## Distinguishing sources

A rating or progress entry has `source: 'session' | 'self'`. Always make this
visible where entries are listed or charted (`SourceChip`, hollow vs solid dots).
Coaching sessions have a `number` ("Session 6") and `occurredAt`. The number is the session's worksheet column
(DECISIONS #187): fixed, not derived from the date, and it skips a missed meeting (Session 3 blank, then Session 4).
Show it as it comes; never count sessions to make one.

## Page expectations (summary)

See the brief in `docs/BRIEF.md` for the full product vision. Page-by-page notes:

**Dreamer** (`features/dreamer`, ref `'me'`)
- `HomePage` — greeting, privacy status hint, the focus dreams with progress bars, latest
  CARE snapshot (small wheel), active intention items (the same rows as the list), "Check in" and
  "Write" CTAs, recent activity, next/last session.
- `DreamsPage` + `DreamDetailPage` — the Dream Journal: an open list of dreams with sort / filter / group
  (remembered per device), add and edit in `features/dreams/DreamFormDialog`, and one dream's own journal
  (notes, progress updates, milestones in one stream) with its intention items. Shared pieces live in
  `client/features/dreams/` (`dreamList.ts` is the pure sort/filter/group logic; `DreamMenu.tsx` holds the
  More menu, `useDreamActions` and `<DreamDialogs>`, which a page renders once). The staff Dreams tab
  (`StaffDreamsTab`) reuses the same list and never mentions privacy. Labels and timeframe helpers come
  from `shared/dreams.ts`, including `sortByTimeline`: every list of dreams (and the server, `DREAM_ORDER`)
  defaults to shortest term first, During the program to Someday. At most four focus dreams
  (`MAX_FOCUS_DREAMS`). The old `/journal` page is now called **Reflections**.
- Clicking a dream anywhere opens its editor over the current page (#176): wrap a dream's title or chip in
  `<DreamButton dreamerRef dreamId>` from `features/dreams/DreamEditor` (or call `useDreamEditor()`); the
  `DreamEditorProvider` in `RootLayout` loads the dream and shows `DreamFormDialog`. The dream's own page
  (`/dreams/:id`, staff History `?dream=`) is linked from the editor and from "Open journal" in the More menu.
- `ActionsPage` (internal name) — **Intention items** at `/intentions` (`/actions` redirects; #181): Active + /
  Done ✓ / Inactive − tabs, filters, Sort: Latest / By timeline, and *Add an intention item*. Its `ActionList`
  (`features/shared/ActionItems.tsx`) draws every row with the session's `IntentionItem` (`features/shared/Intentions.tsx`):
  mark, check for done, words, the dream or area, a timeline chip and the updates to the right, each whole on a
  line, the newest bold ("→ update": Enter saves, Shift + Enter saves and opens another, Escape lets go), plus a ⋯
  menu (edit words/details/dream/area/when, mark −/+/✓, privacy for the dreamer, remove for whoever wrote it). The
  same list serves Home and the staff *Intention items* tab. Clicking the words of an item or an update (or Enter on
  them: they are buttons) opens them in place (`InlineEditor`): Enter or clicking away saves, Escape puts them back;
  an update's box also has its day. Anyone who sees an item may change its words (#185); `IntentionItem` and
  `IntentionList` take `canEdit` (defaults to `canWrite`) so a read-only place (a completed session, the staff
  History journey) still allows it. Each update shows its day dim after it ("→ Texted Sam · Dec 12", the year only
  when it is not this year; `updateDay` reads `occurredOn`, the day as its writer picked it, #186); its words are an
  inline span with `role="button"` (not a `<button>`, so they wrap after the arrow on a phone); `toIntention` puts updates in the order of their days (`orderUpdates`, then as written),
  so the last is the most recent and bold. A new update's box has a small *Today* day button (`DayPick`) that opens a
  date box for another day (sent as `occurredOn`, YYYY-MM-DD in the browser's own day). Pass extra row parts through `IntentionItem`'s `extras`
  (`context`, `below`, `menu`, `onSetStatus`) rather than building another row.
- Timelines on intention items (`features/shared/ActionTimeline.tsx`, `shared/actionTimeline.ts`): the composer and the edit form
  show quiet chips *Today*, *This weekend* and *Date & time* (a date, then an optional time); pressing the chosen one
  again clears it. Today and This weekend are worked out in the browser's own day (`localDay`, `weekendDate`: the
  coming Saturday, or today on a Saturday or Sunday) and stored as `timeline: { kind, date, time }`. Rows show
  `ActionTimelineLine` ("This weekend (Sat, Dec 19)", "Today · 6:30 PM"; a day gone by reads "Was planned for …",
  never late or overdue; a time reads "· 6:30 PM" in both). `ActionList`'s `order="timeline"` lists what is coming up
  first (soonest first, times within a day), then days gone by (the most recent first), undated last. A quick chip
  shows as chosen only while it still means the same day, so "Today" saved yesterday moves to today in one press;
  `ActionOrderControl` + `useActionOrder()` (remembered on the device) offer it on the dreamer's Intention items page
  and the staff Intention items tab.
- `CarePage` — interactive Wheel of Life (click a quadrant → rate), latest values
  with deltas, Commitment, Follow Through & Satisfaction (`PROGRAM_CATEGORIES`), trends (MultiTrendChart), links to each
  category history.
- `CategoryHistoryPage` — one category: trend chart with session vs self markers,
  chronological entries with their notes and check-in reflections, edit/privacy on
  own self entries, quick "rate now".
- `CheckInPage` — self check-in: choose categories to rate (any subset of the seven), each with
  value, optional note, privacy for rating and note separately; optional dream
  progress updates; optional overall reflection. Save → toast → back home.
- `JournalPage` — timeline of reflections and notes grouped by day; write new
  entry (private toggle, optional dream/category tag); edit/delete own; filter.
- `MySessionsPage` — list of coaching sessions with ratings/progress recorded,
  what each session added (intention items named, updates written, newest bold; an
  old focus line and notes written before intention items are still shown);
  `/sessions/:sessionId` opens one, with a link to the Intention items page to mark
  or update them.
- `DreamDetailPage` has one **Intention items** card laid out as in a session: the items
  on that dream (+ active, − inactive, ✓ done) with their updates to the right, the
  newest bold, and a *New intention* box (Enter adds, Shift + Enter adds and starts an
  update).

**Coach** (`features/coach`, numeric id)
- `CoachDashboardPage` — stats row, “Your dreamers” cards/table (last session, last
  self activity, CARE avg, dream avg, active intention items, open session), start/continue
  session.
- `StaffDreamerPage` — tabs: Overview (dreams, wheel vs previous, latest ratings,
  intention item counts, recent shared reflections), Sessions (grid like the spreadsheet + list; a session's
  detail shows the intention items named and updated in it), Intention items (`/dreamers/:id/intentions`, the old
  `/actions` tab address still opens it; the same rows as the dreamer's list, with Sort: Latest / By timeline),
  History (per category/dream charts; a dream also shows **The journey**, its intention items and updates,
  read-only but for changing words by clicking them), Journal (shared reflections).
  Buttons: Start session / Continue session.
- `SessionWorkspacePage` — the live one-on-one, at the page's full width (no sidebar, no separate review or
  "new items" cards; DECISIONS #179, #180): a grid laid out like a paper worksheet (DECISIONS #183): numbered
  columns, Session 1 next to the row names, then dim empty columns for the sessions to come so the sheet shows six
  by default. Every cell is a box to type in (DECISIONS #187): the open session's, each past session's (a plain
  number until pointed at), and each blank column's (dashed). A blank column before the last one used is a missed
  meeting, headed "Missed". Typing into a blank column after an empty open session moves that session there; into
  any other blank column, it records a completed session for it, dated today, or just before the next session when
  it is an earlier column (`slotWrite` in `worksheetColumns.ts`; one at a time, so two quick entries make one
  session). While the open session is in progress in the last column there is always one blank column after it to
  type into (`futureFloor`). Changing a session's date to one out of column order says so in the toast
  (`dateOrderNote`); numbers stay. ↑ ↓ Enter stay in a column, ← → cross to the next. A
  session's header opens it in the workspace. A + at the end of the header adds a column, × deletes
  an empty one, and any session but the current one can be hidden (the corner's "2 hidden · Show" brings them
  back); these choices are kept per dreamer in this browser (`worksheetColumns.ts`, localStorage). Columns keep
  their own width (leftover width is blank after the +); after + or × the sheet scrolls just enough to keep the +
  in view, and the column beside the row names is always whole. Read-only grids
  (Sessions tab, the dreamer's Sessions page) use the same order with no empty columns or column controls. The
  header has *Just the numbers* / *Show intentions* and the save state beside the status; there is no bar over the
  grid and no edit step, a completed session's numbers included;
  "Present" and "Complete session". Intention items sit under each CARE area, dream and Commitment / Follow Through / Satisfaction row
  of the grid, and under a last "Other" row for items with neither a dream row nor an area
  (`features/shared/Intentions.tsx`; a dream out of focus has a row once it holds an item). Each item is one line:
  its mark (+ active, − inactive, ✓ done; click the mark to switch + and −, the check button for done), its words,
  an optional timeline chip (Today / This weekend / a date and time; dim when empty, click to set), and its updates
  to the right after small arrows, each kept whole on a line, the most recent in bold; hover an update for its
  session and day. Keys: in a row's *New intention* box, Enter adds and stays in the box for the next one, Shift +
  Enter adds and opens an update beside it (on an empty box, an update on the row's last active item); in an
  update, Enter saves and returns to the box, Shift + Enter saves and starts another, Escape lets go; *Today* beside
  the update box picks another day. In a completed session too, clicking an item's or an update's words changes
  them in place (#185). Nothing waits
  on the server (#182): the box empties and takes the next keys at once, a new item shows in its place straight
  away (dim until saved; an update typed on it waits for it), and the words come back only if a save fails. Touch has
  the same as buttons. Words typed and not saved are asked about before completing or leaving. Completing shows a
  short summary (ratings, progress, items named and updated this session); gaps are fine. There is no notes box or
  focus line; a session's earlier focus and notes show read-only, and the previous session's as one small line
  above the grid that opens on demand.
- `PresentPage` — clean full-screen view for screen-sharing: wheel now vs last,
  dream progress bars with deltas, trend lines, commitment / follow through / satisfaction.

**Director** (`features/director`)
- `DirectorOverviewPage` — totals, coaches table (dreamers, sessions, participation,
  CARE change with n, engagement), program-wide month trends, caveat text about
  comparisons.
- `DirectorDreamersPage` — searchable/sortable table of all dreamers → dreamer page.
- `DirectorCoachPage` — one coach: summary, their dreamers, trends.

## Drafts and private entries (dreamer pages)

Hiding private entries — by hand, by the 30-minute re-hide or from another tab —
resets the `['dreamer']` queries, and it must never cost the dreamer what they were
typing. `client/features/dreamer/drafts.tsx` holds the conventions:

- Gate a page's skeleton on `useLoadedOnce(...)`, not `isLoading`, so forms stay
  mounted while data reloads.
- Wrap row editors in `KeepDrafts` / `useKeptDraft` so an open edit survives its
  row reloading.
- Cover a draft whose privacy switch is on with `useCovered` / `CoveredDraft`
  while private entries are hidden; it can still be saved, and its words come back
  when private entries are shown. `useCovered` / `useCoveredParts` return
  `[covered, uncover]`: a form that stays open after saving or clearing its draft
  calls `uncover()` (or `uncover(parts)` for the parts it discarded). A part is
  never uncovered just because it stopped being private — it may still hold the
  same private words.
- A composer never unmounts because of what its list shows, a filter or tab
  change, Show/Hide private or a successful Add. `ActionComposer`'s `onDone`
  receives `(action, typing)`; forms that close after an Add use
  `useCloseAfterAdd`, which waits 1.5 s and stays open while the next entry is
  being typed.
- An untouched progress draft (progress dialog, check-in dream card) has no number
  of its own: it follows the dream's currently visible progress, so hiding or
  showing private entries re-baselines it, and a value taken from a private update
  can't be saved as shared until the dreamer changes it or makes the update
  private.
- Dialogs are portaled; `Modal` stops form submits at its root and only the
  topmost dialog answers Escape and Tab.
- A dream's title can now be private (an Only-me dream). A page that keeps the last list while it reloads
  (`useLastKnown`) must drop dreams with `isPrivate` the moment private entries are hidden, and a dream's own
  page covers itself (title and tab title too) while keeping its drafts mounted underneath (`hidden` + `inert`).

## Team projects (coaches and the Director)

Everything under `/projects` lives in `client/features/team/` with styles in `client/styles/features/team.css`
(`tm-` prefix). The reasoning is in `docs/DECISIONS.md` #63–72; the rules below are what a page must keep to.

- **Saving a task goes through `useTaskSaver()` (`taskSave.ts`), never a bare PATCH.** It queues changes per task,
  sends the `rev` the edit started from, and on a 409 lets `shared/taskMerge.ts` decide: someone changed
  something else → sent again silently; both changed the same thing → a *clash*, shown as a choice
  (`TaskDialog`'s banners), with nothing overwritten. A draft that began earlier (title, description) passes the
  value it began from as `base`. Checklist steps and labels are single-item operations (`op(...)`), keyed by the
  step's id. A PATCH must never carry `labels` or `checklist`.
- **Dates.** A date is a Target or a Deadline, and the words come only from `shared/teamDates.ts`
  (`dueState`, `dueWords`, `isTimeSensitive`). Show a date with `DueChip` (`dueUi.tsx`); inside a
  `DateSheetHost` it is a button that opens the one `DateSheet`, and `RetargetPrompt` / `FreshStart` use the same
  save with the same Undo toast. No "past due", "was due", "overdue" or "urgent" in the UI: a passed target is
  "Ready when you are" in violet, a missed deadline is amber, and red is only the "Time-sensitive" chip. The stored
  priority values are shown as importance with `IMPORTANCE_WORDS`.
- **Top 3** (`topThree.tsx`): `useMyTop()` is the only writer (it sends the person's whole list, with Undo);
  `TopBadges`, `TopSlots`, `TopThreeControl` show it. Nobody edits someone else's list.
- **Prioritizer** (`Prioritizer.tsx`): give it `{ id, title, sub }[]`; it asks every pair once
  (`shared/prioritize.ts`), shows the result, and calls `onDone(orderedIds)` only when the person presses the
  button. Used for "Help me choose" (top 3) and a column's "Put in order…".
- **Ideas for later** (`IdeasPage.tsx`) are not tasks: they appear on no board, list or count.
- **Think out loud** (`ThinkOutLoudPage.tsx`): the "What is sent" panel is always on screen above the button and
  its wording matches what `server/teamThink.ts` really sends; change them together. The draft and the plan in
  progress live in `localStorage` under `dc.think.<userId>` and are cleared after set-up. Only the plan's core
  fields go back to the server (`core()`), plus, for an update, `removeItemIds` taken from the same
  `previewUpdate` the card showed and `rev` from its `before` picture (a task changed since is left out). On a
  revision, items the person unticked stay unticked when the same item comes back (`sameKey`). The entry button
  is rendered only when `/team/think/status` says `ai` or `sample` (`sample` is the test planner, never in
  production).
- **Dates** (`dueUi.tsx`): one date toast at a time; an older date toast's Undo does nothing once the same page
  has made a newer date change. Fresh start sends each task's `rev` and says which tasks kept their date.
- **Prioritizer** `current` prop: the ids the list holds now; the result names any that would come off.
- End-to-end tests: `tests/e2e/team-flow.spec.ts`; the phone walk in `tests/e2e/mobile-layout.spec.ts` covers the
  date sheet, the Prioritizer, ideas, the team's top 3 and both Think out loud steps.

## Explore (Director)

`/director/explore` (`client/features/insights/`, styles in `client/styles/features/explore.css`, `explore-` prefix;
results reuse Ask the data's `ask-` parts). DECISIONS #113–118.

- **Never work a figure out on the page.** Every number comes from `POST /api/insights/run`, which is the AI's own
  `runTool`. Show `display` as it is, exactly like an Ask the data result.
- **Adding an analysis**: add the tool name to `EXPLORE_TOOLS` (`shared/explore.ts`) and an entry to `ANALYSES`
  (`exploreSpec.ts`) whose field `key`s are the tool's own argument names (dots for nesting, `cohort.org_id`). The
  privacy sweep in `tests/api/explore.test.ts` must then exercise it.
- The address is the state: `?a=<tool>&in=<JSON>` runs, `&v=<id>` marks an open saved view. Choose an analysis with
  a link, not with local state, so the back button works.
- Tables use `SortableTable` (our own; sorts days and months by date, other cells by their leading number, keeps a
  closing summary row last, scrolls inside its box on a phone).
- Form changes go through `changeSetting`: a field's `resets` (a group's `session_id`) and the values of fields a
  change hides are cleared, so nothing out of sight filters the results. Settings that arrive from a link or an AI
  look-up without a visible field are listed under "Also set", by their field's label or in plain words.
- A result shows only for the analysis and settings in the address; choosing another analysis never leaves the
  previous one's result on screen. CSV via `lib/csv.ts`. No new dependencies (DECISIONS #118).
- Tests: `tests/e2e/explore.spec.ts`; the phone walk in `tests/e2e/mobile-layout.spec.ts` includes the page.

## Dream Credits (dreamer and Director)

`client/features/credits/` (styles in `client/styles/features/credits.css`, `cr-` prefix; hooks in
`client/api/creditHooks.ts`). DECISIONS #120–155.

- **Show nothing unless the server says so.** Every dreamer-side credit element renders only when `auth.credits` is
  set (dreamer view, credits on). No nav item, card, chip or word "credit" otherwise: residents, people whose
  credits are off and coaches must not learn that credits exist. `/credits` without it is the ordinary Not found
  page. Coach pages never read credit data; Director-only links check `auth.user.role === 'director'`.
- **Never work a credit figure out on the page.** Balances, month states and reasons come from the server's ledger
  (`shared/credits.ts`); for wording use its helpers (`monthReasonForDreamer` / `monthReasonForDirector`,
  `blockingSurveyText`, `expirySignalText`, `fmtCredits`, `fmtExpiry`) and validate a request amount with the
  shared `checkRequestAmount`, so the form and the server say the same thing. Dates and times are US Eastern
  (`shared/zone.ts`; `etDay`, `etDayTime` in `creditUi.tsx`), whatever the browser's zone.
- **The unmissable-signal pattern** (for something the person must act on every time they open the app; use it
  only for that). `CreditSignals` is rendered once, as the first thing in `DreamerShell`'s `<main>`, so it is on
  every dreamer page:
  - a full-width gold banner (`.cr-signals`, gold-soft background, never red), one line per signal with a specific,
    calm sentence and ONE button that goes straight to where the person acts (`/surveys/:id`, or the request form);
  - an on-open `Modal` with a single primary action ("Take the survey now" / "Plan my requests") and "Later". Each
    signal is shown once per tab: its key (survey id, expiry date) is recorded in sessionStorage per user, with an
    in-memory fallback, so a new signal gets its own dialog and a reload does not repeat one;
  - on the page a signal points to, leave its banner line and dialog out (that page carries its own note), and
    never block the page: "Later" always closes it.
  Driven by `AuthState.credits`, so it updates with `refresh()` after a survey is submitted or a request made.
- **Tooltip** (`components/Tooltip.tsx`) for the ledger's "why": hover, keyboard focus, tap to toggle on touch,
  `aria-describedby`, kept inside the viewport. Add a visible hint ("Hover over a month, or tap it…") where it is
  the main way to learn something; the Director's ledger uses a visible "Why" column instead.
- **The late-survey grant is never advertised to dreamers**: the dreamer chip for it is the plain green "Earned"
  (`DreamerStateChip`), and only its tooltip says "Counted once your … was done". Director screens say "Counted
  after a late survey".
- Gold for "act on this", amber for a missed month, teal for counted, muted for not counted. No red, no "need".
- Tests ids use the `cr-` / `credit-` prefixes (`credit-dialog-later` closes the on-open dialog; e2e specs that sign
  in as Alicia, Marcus or Hana must press it).
