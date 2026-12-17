# Architecture

Dream Coach is a single Node.js process serving a JSON API and a built React
client, backed by one SQLite file. It is deliberately simple: one `npm install`,
one `npm start`, no external services.

```
┌──────────────────────────────────────────────────────────────────┐
│  Browser — React 19 + TypeScript (Vite)                          │
│  react-router 7 · TanStack Query 5 · Recharts 3 · custom SVG     │
│  client/                                                         │
│    app/        shells (dreamer / staff / bare), router            │
│    auth/       AuthContext: login, logout, show/hide private      │
│    api/        fetch client + query/mutation hooks                │
│    components/ UI kit, icons, charts, Wheel of Life, toasts       │
│    features/   dreamer · coach · director · shared pages          │
└──────────────┬───────────────────────────────────────────────────┘
               │ /api/* (same origin, httpOnly cookie)
┌──────────────┴───────────────────────────────────────────────────┐
│  Express 5 (server/)                                             │
│    auth.ts      scrypt passwords, sessions, lockout, viewer       │
│    privacy.ts   Scope: who is looking, may they see private rows  │
│    queries.ts   every read filtered by Scope in SQL               │
│    commands.ts  every write checks ownership via Scope            │
│    metrics.ts   staff aggregates (always private-excluded)        │
│    access.ts    Admin vs Director: guards, last-Admin rule, migration │
│    routes/      auth · dreamers (self + staff) · coach · director │
│    seed.ts      deterministic fictional demo data                 │
└──────────────┬───────────────────────────────────────────────────┘
               │ better-sqlite3 (synchronous, WAL)
┌──────────────┴───────────────────────────────────────────────────┐
│  SQLite  data/dreamcoach.db                                      │
│  programs · users · dreamers · dreams · coaching_sessions ·      │
│  check_ins · ratings · dream_progress · journal_entries ·        │
│  actions (intention items) · action_updates · auth_sessions ·    │
│  login_attempts · groups · group_sessions ·                      │
│  group_session_attendees · session_plans ·                       │
│  group_poll_answers (and orgs, surveys, KPIs, projects)          │
└──────────────────────────────────────────────────────────────────┘
```

## Data model

- **users** — one row per person. `views` is the JSON list of views they may use
  (`dreamer | coach | director | admin`); `role` is the one they land in (`dreamer | coach |
  director`; Admin is reached from the account menu). The view a session is using is
  `viewer.user.role`, and every permission check reads that.
- **dreamers** — the dreamer profile: assigned coach (`coach_user_id`, may be the
  Director), program, status (`active | paused | completed | dropped`), joined date, short
  "about". `status` and `program_id` follow the person's program enrollments (below).
- **programs** — name and dates. A program period is every US Eastern month the dates touch
  (programs made in the app are month-aligned, 10 months by default). (`slot_labels` /
  `slot_guidance` remain in the table from before the Dream Journal and are no longer read.)
- **Dream Credits and program history** (`CREDITS_SCHEMA` in `server/db.ts`; rules in DECISIONS #120 to #155):
  - **program_enrollments** — one row per stretch a person spends in a program: `status`
    (`enrolled | dropped | completed`), `started_on`, `ended_on`, `drop_reason` (`chose_to_leave | left_company |
    other`) and `drop_note`, and Dream Credits for that stretch: `credits_on`, `credits_from_month`,
    `credits_on_at`, `credits_off_at`, `credits_off_note`, `credits_gaps` (JSON off periods). A partial unique index
    allows one open (`enrolled`) row per person and program; rejoining adds a row.
  - **program_events** (title, kind `inspiration | workshop | dream_manager | other`, `starts_at`/`ends_at`, location,
    description; cascade with the program) and **program_event_attendance** (event, person, who recorded it).
  - **credit_adjustments** — changes by hand: `kind` (`add | remove | count_month | forfeit`), `month` for a counted
    month, `amount`, `reason`, `reason_visible` (whether the dreamer sees the reason), soft undo (`undone_at`,
    `undone_by`). An active `forfeit` closes that program's bucket as of its time (`amount` is the record of what was
    unused then; the ledger works out the live figure).
  - **credit_requests** — withdrawal requests: the dream in the person's words (`dream_text`, optional `dream_id`),
    `amount`, Dream Board answer (`board`), `status` (`requested | approved | returned | cancelled`),
    `director_note`, `decided_by`/`decided_at`, and `month` (the Eastern month it was made). The 400 limit counts an
    approval against the month of `decided_at` and a waiting request against the current month (DECISIONS #168).
  - **surveys.settings.countsForCredits** marks a survey that counts; once a survey is sent, switching it records
    server-kept `settings.countsForCreditsPeriods` (`[from, to)`), so a switch only changes months from then on.
    **survey_recipients.first_submitted_at** is the first submission, set once, which the credit rules use.
  - Nothing per month is stored: `computeCreditLedger` (`shared/credits.ts`, pure, unit-tested) works out every
    month, balance, expiry signal and blocking survey from these rows plus completed one-on-ones, ended group
    sessions attended and program events attended. Month logic is US Eastern (`shared/zone.ts`).
    `server/credits.ts` loads one person's rows (their realm follows from them) and runs it; every screen, the
    sign-in state and Ask the data call that one function.
- **dreams** — the Dream Journal: any number per dreamer. Title, the experience of living it
  (`description`, asked as "Describe the experience of living this dream"), a timeline (`target_month` 'YYYY-MM' or a rough `horizon`; neither means
  "Someday"; the timeframe shown is derived, see `shared/dreams.ts`), optional `life_area`,
  `status` (`active | on_hold | let_go`), `is_focus` (up to four: the dreams worked on in
  coaching), `is_private` ("Only me"), `sort_order` (the order they were added, a tie-break after the
  timeline in `DREAM_ORDER`; never sent to clients),
  `created_by`. `achieved_at` is derived from *shared* progress reaching 100% (any progress, on
  an Only-me dream) and shows as status "achieved". Dreams from before the Dream Journal keep
  their small ids; new ones get random ids. Databases with the old four-slot table are rebuilt
  once at startup (`openDatabase`), keeping every row.
- **coaching_sessions** — one per one-on-one: coach (credited to whoever completes
  it), status (`in_progress` → `completed`), `occurred_at`, `focus` (visible to the
  dreamer; no longer written in the workspace since DECISIONS #179/#180, kept read-only), `notes` (no longer written in the workspace since DECISIONS #177: kept,
  read-only, as "Notes from before"; the API and import still accept it), and
  `actions_reviewed` (kept from the old session flow; nothing sets it since DECISIONS #179), and `slot`: the
  numbered worksheet column the session fills, its "Session N" everywhere (DECISIONS #187). Unique per dreamer
  (`idx_sessions_slot`); a row written without one takes the column after the dreamer's highest
  (`trg_session_slot_default`). It never changes with the date; an empty open session that was never completed may
  move to a free later column (`PATCH …/sessions/:sid` with `slot`; 400 for an earlier column or a session with
  entries), and `POST …/sessions` with `slot` and `status: 'completed'` records a session straight into a blank
  column (409 when the column is taken), dated just before the next session by column when there is one. A blank
  column is not a row, so no figure counts it. Numbering and column order follow `slot`; anything about time (the
  last session, days since, first to latest) reads the sessions by date (`inDateOrder` in `queries.ts`). Older databases gain the column at startup, numbered 1..N in date order (no rebuild, no copy).
  What a session records in words now goes into intention items and their updates.
- **check_ins** — a grouping record for a self check-in (several entries made
  together). Sessions and check-ins are the two *sources* of entries.
- **ratings** — one row per rating: category (`contribution | alignment |
  relationships | energy | commitment | follow_through | satisfaction`; Follow Through since DECISIONS #185),
  value 0–10, `source`
  (`session | self`), `session_id` / `check_in_id`, `recorded_by`, `is_private`.
  A unique index on (`session_id`, `category`) over *shared* rows makes session
  values upserts; a session value the dreamer has made private sits beside it,
  untouched by staff writes (DECISIONS #14).
- **dream_progress** — same shape for 0–100% progress per dream.
- **journal_entries** — reflections, and with `kind = 'milestone'` the milestones of a dream. Standalone, attached to a check-in, attached
  to one rating (`rating_id`) or one progress entry (`progress_id`), each with its
  own `is_private`. Optional dream/category tags. When staff remove an entry, its
  note is detached into a standalone entry rather than deleted with it.
- **actions** — the intention items (DECISIONS #179; the table keeps its old name, as do the API paths
  `/dreamers/:id/actions`): title, details, status (`active` = "+", `archived` = "−" inactive,
  `completed` = done), optional dream and/or rating category (the four CARE areas, Commitment, Follow Through or
  Satisfaction), `is_private` / `hidden_with_dream`, creator, originating session, `sort_order` (the order
  named), `from_intention` (1 for an intention of #177 brought over at startup; the share of intention items done,
  `followThrough` in the payloads, leaves those out, DECISIONS #182), and an optional timeline: `timeline_kind` (`today | weekend | date`), `timeline_date`
  (YYYY-MM-DD, worked out in the browser), `timeline_time` (HH:MM, only with a picked date) (DECISIONS #175).
  Under an Only-me dream an item is Only me too, and is hidden with the dream when it is made Only me; the
  guard triggers refuse a shared one there.
- **action_updates** — the "→" updates under an intention item: words, who wrote them, the session
  (nullable), `occurred_on` — the day it happened as the writer picked it (DECISIONS #185, #186: the API takes
  and returns `occurredOn`, a local YYYY-MM-DD from 2000 to tomorrow, by default the writer's own today from
  `x-dc-tz-offset`; every viewer and the export read that same day; NULL for updates written before #186, which
  read as the day of `occurred_at` where the viewer is), `occurred_at` (now for today, else midday of that day where
  the writer is) and `created_at` (`POST …/actions/:aid/updates`, `PATCH/DELETE …/action-updates/:uid`; a
  PATCH changes `body`, `occurredOn` or both, and one with neither is refused). The words of an item or an update may be changed by anyone who
  can see it (the dreamer, their coach, Directors); removing stays with whoever wrote it. No privacy flag:
  visible exactly when their item is. The separate `intentions` / `intention_updates` tables of #177 were
  folded into these two at startup (#179) and dropped. On screen every list of them (the dreamer's
  `/intentions` page, the staff *Intention items* tab, a dream's page, Home, the session grid) draws the same row,
  `IntentionItem` in `client/features/shared/Intentions.tsx` (#180, #181).
- **auth_sessions** — opaque token (httpOnly cookie), idle expiry,
  `private_unlocked_until`.
- **login_attempts** — failure counter and lockout per email / per unlock.
- **session_plans**, **group_poll_answers** — live group sessions. A plan is an
  ordered list of parts (JSON; check-in, content, poll, wrap-up) in a coach's or
  Director's own library; a group's usual plan (`groups.flow`) and each session
  (`group_sessions.flow`, which also holds locks and poll state) are *copies*,
  never pointers. Poll answers are one row per person per poll part of a session.
  `group_session_attendees.at_block` is where someone is looking (NULL = following
  the facilitator). `group_sessions.facilitator_user_id` is who ran the session (with
  Directors, the only people who see names on poll answers and ratings);
  `group_session_attendees.was_in` marks someone who was let in at some point. The room a
  facilitator gets carries `flowRev`, which a save of edited parts must send back. Parsing and validation: `server/groupPlans.ts`; the room each
  viewer may see is built, and stripped, in `server/groups.ts`.

Rows a dreamer can make private (ratings, progress, journal entries, intention items,
check-ins) get random ids (`server/ids.ts`), so the gaps in what staff can see
carry no information about private rows. People, dreams and sessions keep
sequential ids.

## The privacy layer

Every request that touches dreamer data resolves a **Scope**
(`server/privacy.ts`):

```
Scope { dreamerId, includePrivate, viewer, isOwner, isCoachFor }
includePrivate = isOwner && viewer.session.private_unlocked_until > now
```

- `/api/dreamers/:id/...` accepts `me` or a numeric id. A dreamer may only resolve
  their own id; a coach only dreamers assigned to them; the Director any dreamer.
  Everything else is a 404 (identical to "does not exist", so coaches’ dreamers cannot be
  probed).
- Every SQL read in `queries.ts` carries `(x.is_private = 0 OR ? = 1)` with
  `includePrivate` as the parameter. Attached notes additionally require their
  parent entry to be visible (`JOURNAL_VISIBLE`). Rows that are not visible are
  never loaded, so they cannot be counted, averaged, sorted, or serialized.
- Derived values (latest rating, current dream progress, counts in the snapshot,
  check-in counts, monthly aggregates, coach/director metrics) are all computed
  from the same filtered reads. A self check-in whose every entry is private does
  not exist for staff — it is not listed and not counted.
- "Show private" (`POST /api/auth/privacy/unlock`) verifies the account password
  and stamps `private_unlocked_until` on the *server-side session*. It slides
  from the last real interaction — every request carries `x-dc-idle`, the
  milliseconds since the person last touched the page — so polling and
  background refetches never keep private entries showing; it expires after 30
  idle minutes. "Hide private" clears it.
  Signing in always starts hidden. Signing out destroys the session.
- Staff can never create private rows (403), never toggle privacy (403), and
  never see `isPrivate: true` in any response. Owner-only markers (a private
  current value, private session cells, a note private with its parent) are
  present only while the owner has private entries showing, and omitted from
  staff and hidden-mode payloads. Write responses are built through the same
  Scope, so a hidden-mode response never carries a private body.

- A whole dream can be Only me. Its progress, notes, milestones and intention items are then
  private rows too (`hidden_with_dream` marks the ones that were shared, so the dreamer can share
  them again in one step), so the filters above cover them with no extra condition. Dream reads
  carry `(d.is_private = 0 OR ? = 1)`; writes that name a dream check it is visible to the
  viewer, so for staff an Only-me dream id behaves exactly like an unknown one. Triggers
  (`GUARD_TRIGGERS` in `db.ts`) make a shared row under an Only-me dream impossible.

- **Dream Credits** follow their own visibility rule (DECISIONS #120). A dreamer sees their own credits only in
  the dreamer view and only while some enrollment has credits on (`creditsVisibleTo`); otherwise every
  `/api/credits` dreamer endpoint is 404 and `AuthState.credits` is null, so a resident, someone whose credits were
  turned off, or the same person in another view sees nothing at all. A change by hand always shows to the dreamer;
  its reason only when the Director ticked "Show the reason to them" (otherwise it is sent as null, and a counted
  month's reason is blanked in the ledger). The approver's name is never sent to the dreamer. Coaches get nothing:
  no coach or StaffDreamer payload reads `server/credits.ts`, and every Director endpoint is
  `requireRole('director')` (403 for a coach). Everything is realm-scoped; an id from the other realm is 404, and
  a bulk list containing one is refused whole. Only the Director sees people whose credits are off, dropped people
  and their history. `tests/api/credits.test.ts` pins all of this.

The client never filters privacy itself; it renders what the server returns. The
`tests/api/privacy.test.ts` suite asserts all of the above end-to-end, including
that director aggregates are byte-identical before and after private-only writes.

## Admin and Director

Admin runs the platform; Director runs the program. The rules live in `server/access.ts` and are
applied in `server/routes/admin.ts` and `server/routes/data.ts`; `tests/api/admin-view.test.ts`
pins them. What a request may do follows the view the session is using.

| | Admin view | Director view | Coach / Dreamer |
|---|---|---|---|
| See orgs, people, invite links | yes | yes | 403 |
| Create, rename, archive orgs | yes | 403 | 403 |
| Invite links granting Dreamer / Coach (create, edit, pause, re-address, delete) | yes | yes | 403 |
| Invite links granting Director (create, or change an existing one) | yes | 403 | 403 |
| Invite links granting Admin | 403 | 403 | 403 |
| Grant or remove Coach and Dreamer views; name; org membership; landing view | yes | yes | 403 |
| Grant or remove Director and Admin views | yes | 403 | 403 |
| Reset a password | yes | 403 | 403 |
| Assign a dreamer to a coach | yes (People) | yes (People, Dreamers) | 403 |
| Add dummy accounts (Dreamer, Coach); Sign in as a dummy dreamer; delete dummies | yes | yes | 403 |
| Add or delete a dummy with the Director view | yes | 403 | 403 |
| Data: People and Orgs export / import | yes | 403 | 403 |
| Data: every other dataset | only if the account also holds Director | 403 | 403 |
| Dreamer pages, Director and Coach pages, surveys (build and results), groups, KPIs, projects | 404 / 403 | yes | as before |

Removing the Admin view from the last Admin of a realm is 409. There is no removal of a real account in the
app (only dummy accounts can be deleted, #188). `ensureAdminViews` runs at startup (after seeding and `ensureAdmin`) and gives the Admin view
to the earliest-created Director of any realm that has no Admin; it is idempotent. Other realms are
404 for Admins exactly as for everyone else.

## Dream Credits and programs

`server/routes/credits.ts` (logic in `server/credits.ts`, every function taking `now` so tests can fix the clock):

```
/api/credits            (dreamer view, credits visible; else 404)
  GET  /me                              summary, ledger, sessions attended, requests, visible changes, quick reference, own dreams
  POST /requests                        { dreamText, dreamId?, amount, board }  -> Requested (credits held)
  POST /requests/:id/cancel             while Requested
/api/credits/director   (Director view; 403 otherwise; realm-checked, other realm 404)
  GET  overview | candidates | people/:userId | requests?status=
  POST people/:userId/credits           on/off for one person (note, count-from month)
  POST people/:userId/adjustments       add | remove | count_month | forfeit, reason, reasonVisible
  POST adjustments/:id/undo | turn-on (bulk user ids) | requests/:id/approve | requests/:id/return (note required)
  GET|POST programs, GET|PATCH programs/:id, POST programs/:id/events, PATCH|DELETE events/:id,
  PUT events/:id/attendance, POST programs/:id/enrollments, POST enrollments/:id/drop|complete|rejoin
/api/program/me         the dreamer's program schedule (anyone with an open enrollment; credit states only if visible)
```

- `AuthState.credits` (`{ blockingSurveys, expiry, availableNow }` or null) drives the dreamer's nav item, Home card,
  and the banner and on-open dialog rendered in `DreamerShell` (`client/features/credits/dreamerCredits.tsx`).
  `AuthState.pendingCreditRequests` drives the Director's nav badge.
- Client: dreamer `/credits` (`MyCreditsPage.tsx`) and `/program` (`MyProgramPage.tsx`); Director
  `/director/credits` (Requests, People, Turn on), `/director/credits/:userId`, `/director/programs[/:id]`
  (`client/features/credits/`). Hooks in `client/api/creditHooks.ts`; payload types in `shared/creditTypes.ts`.
- Surveys marked "Counts for Dream Credits" stay answerable after they close for recipients with credits on who
  have not submitted (`admin.ts` `answerable`).

## Connected updates

Mutations invalidate the TanStack Query caches for the affected dreamer plus the
coach/director aggregates, so a value typed into the live coaching grid shows up on
the dreamer's pages (and the Director's numbers) the next time they are viewed. The
Present view polls its session every few seconds so edits appear live during a
screen-share.

A live group session is kept in step by polling, not by a stream: while a session is live each
browser asks for its room every two seconds and sends the version it already holds (a hash of
that viewer's own payload); when nothing that viewer may see has changed the answer is a few
bytes. This survives phones that sleep and proxies that buffer or cut idle connections
(DECISIONS #48). `group_sessions.current_step` is the facilitator's position (an index into the
session's own copy of the parts); each attendee's `at_block` is NULL while they follow and a
part id while they look around; "bring here" clears it and bumps `brought_seq` so the client
can show and announce the notice once.

## Ask the data (Director)

`/api/insights` (`server/routes/insights.ts`, Director view only) answers plain-language questions.
`GET /status` says whether the AI service is set up and offers example questions built from the
realm's own names; `POST /ask` takes one question plus the browser's copy of the conversation.

```
question ──> ask.ts ──────────────────────────────> model (claude.ts)
                │                                         │ tool calls (max 8)
                │        tools.ts: validate (zod) ──> analytics.ts (numbers), sharedText.ts (words),
                │                                     teamData.ts (coaches, KPIs, reviews, projects, groups),
                │                                     creditsData.ts (Dream Credits, via server/credits.ts):
                │                                     the Director's own readers, realm from the session
                │  forModel (figures, names, shared text) ┘
                └─ display (tables, chart, method, caveats) ──> browser
```

- `teamData.ts` answers questions about the Dream Team in one look-up each: `coach_activity`
  (one-on-ones by who ran them, dreamers coached now, not seen in N days, group sessions, intention items, and the
  coach page's own figures from `metrics.coachSummary`), `kpi_overview`, `kpi_reviews` (as the review
  page shows them, never private notes), `projects_overview`, `project_tasks`, `team_workload`,
  `team_top3`, `team_ideas` (through `team.ts`, with "today" from the `x-dc-tz-offset` header),
  `groups_overview` and `survey_response_rates`. Measures and counts "by coach" take `coach_basis`
  (`assigned` or `sessions_run`) and say which (DECISIONS #107 to #111). `groups_overview` passes on the
  note each person still waiting to join wrote with their application, and `person_overview` the notes
  of that one person's applications (declined ones included); `project_tasks` passes on each listed
  task's description and latest comments (who wrote each, and when). All of it goes in `{ text }` fields as
  the writer's own words, clipped and counted, only in those results (DECISIONS #172).
- `creditsData.ts` answers `dream_credits` (read only): balances, each program month with its state and why,
  requests, changes by hand, expiry and blocking surveys, for everyone with a program or credit record, people whose
  credits are off and dropped people included and labelled, with totals worked out on the server. It calls
  `creditOverview` / `creditPersonDetail` from `server/credits.ts`, so its figures equal the Dream Credits pages. A
  request's linked dream title is never read (only the words typed in the request), so an Only-me dream stays
  private (DECISIONS #148). Explore offers it too.
- `analytics.ts`, `sharedText.ts`, `teamData.ts` and `creditsData.ts` are the only code that reads data for this feature, and they
  write no privacy rule of their own: ratings, progress, dreams, journal entries, sessions, intention items
  and check-ins come from `server/queries.ts` with `staffScope` (what a Director's dreamer pages
  use), surveys from `admin.surveyResults` / `admin.compareSurveys` (the Surveys pages), group
  session comments and poll answers from `groups.getSession` as a Director sees it. People and ids
  are looked up in the viewer's realm only. Text is capped (24,000 characters of people's text a
  look-up, one shared budget for a person's look-up; 100,000 characters of tool results a
  question) and labelled as people's words. The catalog goes into the prompt with `<` and `>`
  escaped (`dataJson`), so a name cannot break out of its block.
- Each tool returns two things: `forModel` (sent to the AI service) and `display` (the server's own
  table, sent to the Director's browser). The page renders `display` as it is.
- `claude.ts` is the single file that calls the Claude API (`@anthropic-ai/sdk`, model
  `claude-opus-5-5` unless `DC_AI_MODEL` is set, adaptive thinking, medium effort, server-side
  refusal fallback). `fakeModel.ts` holds the scripted and rule-based stand-ins used by tests.
- Nothing is written to the database, and no schema change was needed.

Sent to the AI service: what the signed-in Director can see on their own screens, including
names, what dreamers chose to share, group application notes and team task descriptions and comments
(DECISIONS #172). Never sent: anything marked private, Only-me dreams and
everything in them, emails, passwords. The sample data uses the real model when a key is set, with
a realm-wide daily cap. Details and the reasons: DECISIONS #71 to #80.

## Explore (Director)

`/director/explore` runs the analyses behind Ask the data by hand. It adds no calculation: the router
(`server/routes/explore.ts`, mounted under `/api/insights` beside Ask the data, Director view only) calls
`server/insights/explore.ts`, which checks the allow-list in `shared/explore.ts` and the tool's own schema, then calls
`runTool` exactly as an AI look-up does, and returns only `display` (table, chart, method, caveats).

```
GET  /api/insights/catalog     the pickers' lists (analytics.catalog, trimmed)
POST /api/insights/run         { tool, input } ──> runTool ──> analytics.ts / teamData.ts / sharedText.ts
GET|POST /api/insights/views, GET|PATCH|DELETE /api/insights/views/:id   saved views (table saved_views)
```

- The client (`client/features/insights/ExplorePage.tsx`, `ExploreFields.tsx`, `exploreSpec.ts`) builds each form
  from a per-analysis field list whose keys are the tool's own argument names, so "Open in Explore" on an Ask the
  data result (`InsightResult.source`, set in `ask.ts` for allow-listed tools) opens the exact look-up. The address
  holds the analysis and its settings (`?a=&in=&v=`). Tables use `components/SortableTable.tsx`; CSV comes from
  `lib/csv.ts`. No new dependency.
- Caveats, method notes and errors are shown through `server/insights/forPerson.ts`, which drops or rewrites the
  sentences written as instructions to the AI; Ask the data's result cards use it too, so both show the same notes.
- Schema (additive, on start): `saved_views` (per person and realm, and in the sample realm per sign-in via
  `visitor`; cleared with the sample data). Details and the reasons: DECISIONS #113 to #118.

## Dummy accounts (Admin and Director view)

`server/dummy.ts` (DECISIONS #188), routes in `server/routes/admin.ts` and `server/routes/auth.ts`, all
scoped to the viewer's realm:

```
GET    /api/admin/people/dummy-defaults   made-up name, coach, orgs, the views this viewer may give
POST   /api/admin/people/dummies          { count 1..20, name?, views?, coachUserId?, orgIds? } -> accounts,
                                          each with its email and password, returned this once
DELETE /api/admin/people/:id/dummy        one dummy and everything that is theirs (403 not_dummy for a
                                          real account, 409 dummy_in_use when still named on others' records,
                                          still a real dreamer's coach, or the one who decided or changed a
                                          real person's Dream Credits; 409 last_admin / last_director)
DELETE /api/admin/people/dummies          every dummy in the realm; dreamers first; kept ones listed
POST   /api/auth/sign-in-as { userId }    dummy dreamers only; ends this session, starts one as the dummy
```

- `users.is_dummy` marks a dummy; addresses are `dummy-<hex>@dummy.dreamcoach.invalid`.
- `server/dummySql.ts` is the one rule every figure uses: `COUNTED(alias)` (realm and not a dummy),
  `REAL(alias)` and `REAL_DREAMER(column)`. Metrics, insights (analytics, team and credits data),
  Dream Credits lists and figures, survey results and counts, exports and the Admin assistant's counts
  use it; lists that name people keep dummies and send `isDummy`, which the client shows as a Dummy tag
  (`features/shared/DummyTag.tsx`).
- Include dummy data (#189): the browser sends `x-dc-include-dummy: 1` (a download link
  `?includeDummy=1`); `attachViewer` honours it only in the Director or Admin view and runs the rest of
  the request inside `withDummies(flag)`, an AsyncLocalStorage, so `COUNTED`/`REAL`/`REAL_DREAMER` let
  dummies in for that request only (through Ask the data's awaits too). `ALWAYS_REAL*` ignore the switch:
  the public `/demo` list (`/api/auth/demo-accounts`), a survey send without its own tick, and the delete
  check for a real dreamer's coach. `AuthState.includeDummy` and `dummyAccounts` tell the client; survey
  results say `includesDummy`, Ask the data's answer `includesDummy` (its look-ups mark rows `dummy: true`,
  `markDummyRows` in `insights/ask.ts`), exports add a "Dummy account" column and "-with-dummy-data" to
  the file name (never the column on an anonymous survey). The anonymous-survey floor in `admin.ts`
  (`realRespondents`) counts real people only, whatever the switch says.
- Dummies take part in everything (#189): Dream Credits (turned on, enrolled, adjusted, requests
  decided; a person, enrollment or request opened by id is reached whatever the switch), surveys,
  groups, sessions.
- Deleting walks `PRAGMA foreign_key_list` for every table that references `users`, so tables added
  later are covered; it runs in one transaction.
- Schema (additive, on start): `users.is_dummy`, table `account_audit` (dummy added, deleted, signed in as).

## Add account and the Admin assistant (Admin view)

`POST /api/admin/people` (`admin.createAccount`) and `POST /api/admin/people/generate-password` add
an account in the Admin's own realm (`requireAdmin`). The assistant lives in `server/adminAssistant/`
and `server/routes/adminAssistant.ts`, mounted inside the admin router:

```
GET/POST /api/admin/step-up, POST /step-up/lock     Confirm it's you (stepUp.ts)
GET  /api/admin/assistant/status | /audit
POST /api/admin/assistant/command   ──> assistant.ts ──> model (insights/claude.ts)
                                         │  lookups (tools.ts, realm-scoped, read-only)
                                         │  change tools ──> steps.ts resolveStep + dry run
                                         └─ plans.ts storePlan (DB, 10 min, this session)
POST /api/admin/assistant/plans/:id/run    plans.ts runPlan ──> steps.ts runSteps (one transaction,
                                           the same admin.ts functions and guards as People/Orgs)
POST /api/admin/assistant/plans/:id/cancel
```

- The model never writes: change tools only add steps to a stored plan. Each step is resolved
  (names to ids in the viewer's realm) and dry-run in a rolled-back transaction before it is added.
  Run executes the stored steps, not a regenerated plan, deletes the plan first so it runs once,
  and rolls everything back if any step fails.
- Passwords and invite links appear in the plan's message only as `{{password:N}}`,
  `{{invite_link:N}}` and `{{login_url}}`; they are filled after Run and returned that once.
- `requireElevated` (403 `step_up_required`) guards command and run; a wrong step-up password is
  401 `bad_credentials`, so the client keeps the session. `updatePerson` clears `elevated_until` on
  every session of someone who loses the Admin view. Each new command discards the session's
  waiting plan.
- Schema (additive, on start): `auth_sessions.elevated_until`, tables `step_up_failures` (wrong
  passwords per session, sliding 15 minutes),
  `admin_assistant_plans`, `admin_assistant_audit`. `fakeModel.ts` is the rule-based stand-in
  (`DC_AI_FAKE=1`, never in production). Client: `client/features/admin/AdminAssistantPage.tsx`,
  `AddAccountDialog.tsx`, `client/api/adminAssistantHooks.ts`.

## Migrations

`openDatabase` (`server/db.ts`) creates missing tables and adds missing columns every time the
server starts; each step checks first, so starting twice changes nothing. Additive steps (new
tables, new columns with defaults) never touch existing rows. The one rebuild, `dreams` losing
its four-slot `slot` column, copies every row with its id and dates (slot 1 and 2 become "within
a year", 3 "3–5 years", 4 "5+ years or lifetime"; all four start as focus dreams) and is preceded
by a full copy of the database file (DECISIONS #57). `programs.slot_labels` / `slot_guidance`
stay in the table, unread, so that nothing has to be dropped. Stored session flows from before
plans (steps of type checkin / content / wrapup) are read as parts without being rewritten.

The team-projects update is additive: `tasks` gains `due_kind` (default `target`), `rev`
(default 1) and `updated_by`; `team_ideas`, `team_priorities`, `team_ai_pauses` and `team_ai_calls`
are new tables (`CREATE TABLE IF NOT EXISTS`). The only rows it writes are checklists whose steps had no id: each step gets one
(`ensureChecklistIds`), with texts, ticks and order untouched and `rev` / `updated_at` left
alone. `tests/api/team-migration.test.ts` runs it twice on a database built from the previous
schema.

The Dream Credits update is additive apart from one rebuild: `dreamers` is rebuilt once to allow
`status = 'dropped'` (detected from its stored `CREATE` statement; a file backup
`<db>.before-dropped-status-<time>.bak` first, unless `DC_SKIP_MIGRATION_BACKUP=1`; foreign keys off; one
transaction; row count and `foreign_key_check` compared; every id kept). The new tables are created in one
transaction with a one-time backfill of an enrollment per existing dreamer (credits off), run only when
`program_enrollments` did not exist before. `survey_recipients.first_submitted_at` is added and backfilled from
`submitted_at`; `program_enrollments.credits_gaps` is added when missing. `tests/api/credits-migration.test.ts`
runs it twice on a database built from the previous schema (`tests/api/fixtures/schema-before-dream-credits.sql`).

Intention items (DECISIONS #179) rebuild `actions` once, so its category CHECK takes Commitment and Satisfaction
and it gains `sort_order` (detected from its stored `CREATE` statement), and move every row of `intentions` and
`intention_updates` into `actions` and `action_updates` (`is_active` 1 → `active`, 0 → `archived`; ids kept unless
an action already holds one; who, session, privacy and times kept; each marked `from_intention`), number each
dreamer's items once by when they were named (`sort_order`, #182), then drop the old tables. A backup
`<db>.before-intention-items-<time>.bak` comes first; foreign keys off, one transaction, row counts and
`foreign_key_check` compared (`migrateIntentionItems` in `server/db.ts`, tested in
`tests/api/intention-items.test.ts`).

Follow Through (DECISIONS #185) rebuilds every table whose category CHECK lists the rating categories
(`ratings`, `journal_entries`, `actions`) once, from its own stored `CREATE` with `'follow_through'` added (detected
the same way), keeping every row, id and column; indexes on those tables are created again from their stored SQL and
every trigger is dropped first and created again after. A backup `<db>.before-follow-through-<time>.bak` comes first;
foreign keys off, one transaction, row counts and `foreign_key_check` compared (`migrateFollowThrough` in
`server/db.ts`, tested in `tests/api/follow-through-and-update-days.test.ts`).

## Team projects

`server/team.ts` holds projects, columns, tasks, comments, ideas for later and top 3 lists;
`server/routes/team.ts` validates with zod and is open to the coach and Director views only.
Content changes to a task carry a `rev` (DECISIONS #67); checklist steps and labels are changed
one at a time. Think out loud is three files: `server/teamThink.ts` (what is sent, redaction,
checking the plan, set-up, the bot guard), `server/teamAi.ts` (the one call to Claude, through
`@anthropic-ai/sdk`) and `server/teamThinkSample.ts` (a test planner, only with `DC_AI_FAKE=1` outside production). Pure logic
shared with the client lives in `shared/`: `teamDates.ts` (date words, quick picks, Fresh
start), `prioritize.ts` (pairwise ranking), `priorities.ts` (top 3), `taskMerge.ts` (what to do
on a conflict) and `thinkPlan.ts` (the before and after of an update); `tests/unit/` covers them.

## Running

- `npm run dev` — API (`:3000`) + Vite dev server (`:5173`, proxying `/api`).
- `npm run build && npm start` — one process on `:3000` serving the built client.
- `npm run seed` — reset the database to the demo dataset.
- `npm run typecheck`, `npm run test:unit`, `npm run test:api`, `npm run test:e2e`.

Environment: `DC_PORT`, `DC_DB` (path), `DC_RESET_DB=1` (reseed the demo data on start; real
people are kept), `DC_SECURE_COOKIES=1` (when served over HTTPS), `DC_STATIC` (serve a client
build from another folder), `DC_ADMIN_EMAIL` / `DC_ADMIN_PASSWORD` (create the first Director),
`DC_SKIP_MIGRATION_BACKUP=1` (skip the copy made before the Dream Journal migration; not
recommended), `ANTHROPIC_API_KEY` (turns on Ask the data, the Admin assistant and Think out loud; without it both are
hidden), `DC_AI_MODEL` (default `claude-opus-5-5`), `DC_AI_HOURLY_CAP` (questions per person per hour,
default 30), `DC_AI_DEMO_DAILY_CAP` (questions per day for the whole sample data, default 200; 0 is not "off", it means the default), `DC_AI_FAKE=1` (a stand-in model for tests; ignored when `NODE_ENV=production`). `DC_AI_ADMIN_HOURLY_CAP` (Admin assistant requests per Admin per hour, default 20), `DC_AI_ADMIN_DEMO_DAILY_CAP` (Admin assistant requests per day for the whole sample data, default 200). `DC_AI_HOURLY` (Think out loud plans per person per hour before the pause, default 60), `DC_AI_DEMO_DAILY` (Think out loud plans per UTC day for all sample-data accounts together, default 200).
