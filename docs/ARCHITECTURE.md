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
│  actions · auth_sessions · login_attempts                        │
└──────────────────────────────────────────────────────────────────┘
```

## Data model

- **users** — one row per person. `views` is the JSON list of views they may use
  (`dreamer | coach | director | admin`); `role` is the one they land in (`dreamer | coach |
  director`; Admin is reached from the account menu). The view a session is using is
  `viewer.user.role`, and every permission check reads that.
- **dreamers** — the dreamer profile: assigned coach (`coach_user_id`, may be the
  Director), program, status, joined date, short "about".
- **programs** — name, dates, and the four dream-slot labels + guidance, so other
  programs can use different dream horizons.
- **dreams** — exactly four per dreamer (slot 1–4). `achieved_at` is derived from
  *shared* progress reaching 100%.
- **coaching_sessions** — one per one-on-one: coach (credited to whoever completes
  it), status (`in_progress` → `completed`), `occurred_at`, running `notes` and
  `focus` (visible to the dreamer), and `actions_reviewed` (the one session-flow
  step that can't be inferred from data).
- **check_ins** — a grouping record for a self check-in (several entries made
  together). Sessions and check-ins are the two *sources* of entries.
- **ratings** — one row per rating: category (`contribution | alignment |
  relationships | energy | commitment | satisfaction`), value 0–10, `source`
  (`session | self`), `session_id` / `check_in_id`, `recorded_by`, `is_private`.
  A unique index on (`session_id`, `category`) over *shared* rows makes session
  values upserts; a session value the dreamer has made private sits beside it,
  untouched by staff writes (DECISIONS #14).
- **dream_progress** — same shape for 0–100% progress per dream.
- **journal_entries** — reflections. Standalone, attached to a check-in, attached
  to one rating (`rating_id`) or one progress entry (`progress_id`), each with its
  own `is_private`. Optional dream/category tags. When staff remove an entry, its
  note is detached into a standalone entry rather than deleted with it.
- **actions** — title, details, status (`active | completed | archived`), optional
  dream or CARE category link, `is_private`, creator, originating session.
- **auth_sessions** — opaque token (httpOnly cookie), idle expiry,
  `private_unlocked_until`.
- **login_attempts** — failure counter and lockout per email / per unlock.

Rows a dreamer can make private (ratings, progress, journal entries, actions,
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
  Everything else is a 404 (identical to "does not exist", so caseloads cannot be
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
| Data: People and Orgs export / import | yes | 403 | 403 |
| Data: every other dataset | only if the account also holds Director | 403 | 403 |
| Dreamer pages, Director and Coach pages, surveys (build and results), groups, KPIs, projects | 404 / 403 | yes | as before |

Removing the Admin view from the last Admin of a realm is 409. There is no account removal in the
app. `ensureAdminViews` runs at startup (after seeding and `ensureAdmin`) and gives the Admin view
to the earliest-created Director of any realm that has no Admin; it is idempotent. Other realms are
404 for Admins exactly as for everyone else.

## Connected updates

Mutations invalidate the TanStack Query caches for the affected dreamer plus the
coach/director aggregates, so a value typed into the live coaching grid shows up on
the dreamer's pages (and the Director's numbers) the next time they are viewed. The
Present view polls its session every few seconds so edits appear live during a
screen-share.

## Running

- `npm run dev` — API (`:3000`) + Vite dev server (`:5173`, proxying `/api`).
- `npm run build && npm start` — one process on `:3000` serving the built client.
- `npm run seed` — reset the database to the demo dataset.
- `npm run typecheck`, `npm run test:api`, `npm run test:e2e`.

Environment: `DC_PORT`, `DC_DB` (path), `DC_RESET_DB=1` (wipe + reseed on start),
`DC_SECURE_COOKIES=1` (when served over HTTPS).
