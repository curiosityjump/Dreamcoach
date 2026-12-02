# Dream Coach

A connected coaching tool for **Dreamers**, **Dream Coaches**, and the **Director**
of a Dream Team. Dreamers keep a Dream Journal (as many dreams as they like, each with a
timeline, progress and its own notes), action items, CARE / Wheel of Life
ratings, and reflections — with granular, server-enforced privacy. Coaches run live
one-on-one sessions in a spreadsheet-like workspace. The Director sees honest
team-level metrics derived only from shared information.

> Dreams belong to the dreamer. Coaches help people understand themselves, explore
> possibilities, get resourceful, decide what they want, and move forward.

## Quick start

Requirements: Node.js 20.19+ (22 recommended) and npm.

```bash
npm install
npm run build        # builds the client into dist/
npm start            # http://localhost:3000  (creates and seeds data/dreamcoach.db on first run)
```

For development with hot reload:

```bash
npm run dev          # API on :3000, client on http://localhost:5173
```

Reset the demo data at any time with `npm run seed`.

## Signing in: real accounts and the demo

There is one sign-in page (`/login`). A small **Demo** link on it opens `/demo`, which lists the
sample accounts below. Sample data and real data live side by side but never see each other: a
demo Director manages only the sample orgs and people, and a real Director only real ones.

To create the first real Director, open the app and follow **Set up your Director account** on the
sign-in page (or go to `/setup`). It works once: as soon as a Director exists the page closes for
good. Do this right after your first deploy, before sharing the address.

If you prefer, you can create the Director from environment variables instead:

```bash
DC_ADMIN_EMAIL=you@example.org DC_ADMIN_PASSWORD='a-strong-password' npm start
```

(Optional: `DC_ADMIN_NAME`.) The account is created once; after that, change views and passwords
from **People** in the app. From there the Director creates **Orgs**, generates **invite links**
per org (each link grants its own views: dreamer, coach or director), and everyone else creates
their account through a link. The Director can pause, edit, reroute or re-address any link, enable
views for anyone, filter metrics by org, and build and send **Surveys**.

Every dreamer has a **Dream Journal**: an open list of dreams that can be sorted, filtered and
grouped (the choice is remembered on each device). A dream has a title, why it matters, a timeline
(a target month, a rough timeframe, or "Someday"), an optional life area, a status (active, on
hold, let go, living it), a progress percentage with history, and its own stream of notes, progress
updates and milestones. Up to six **focus dreams** are the ones worked on in coaching sessions. A
whole dream, or any single entry, can be **Only me**. The page that lists every reflection is
called **Reflections**.

Coaches and Directors also run **Groups** (Dream Circles and Dream Accelerators): dreamers apply,
the facilitator starts a live session when the group meets and lets in the members who are present.
Sessions are built from reusable **Session plans** (Groups → Session plans): ready-made plans to
copy, and an editor for parts (check-in, something to talk about, poll, wrap-up) that can be
added, reordered, edited and locked "until I get to it". The live session is an **itinerary**: the
part the facilitator is on is marked "We are here", dreamers follow along, may open any unlocked
part, and return with **Back to the group**; the facilitator sees where each person is and can
**Bring everyone here** or one person. **Polls** (one choice, several, 0 to 10, short answer) say
who will see an answer before anyone answers, show live results, and are kept in the session
record with the 0–10 wrap-up ratings.

Upgrading a database from before the Dream Journal happens by itself at startup. The server first
writes a full copy next to the database (`<database>.before-dream-journal-<time>.bak`; the volume
needs room for it) and existing dreams, progress, notes and actions are kept as they were. See
[docs/VERIFICATION.md](docs/VERIFICATION.md) for the rollback steps.

Coaches and Directors each keep **KPIs** for their own role and log them over time. A Director
sits down with a coach in a **Dream Team KPI review**: values, comments, shared notes and
commitments, plus private notes only Directors see. The team also has **Projects** (boards and
tasks), and the Director has **Data** for CSV exports and guided imports.

**Projects** are for coaches and the Director only; dreamers never see them. Dates are calm: a date
is a **target** unless someone marks it a **deadline**, a passed target reads "Ready when you are ·
target was Dec 4", and the only red is **Time-sensitive** (a Critical task whose deadline is within
two days or missed). Tapping a date opens one sheet with quick picks (Tomorrow, Next week, In two
weeks), a month calendar and the target/deadline switch, and every change has Undo. **My tasks**
folds passed targets under "Ready when you are" with one-tap new targets and **Fresh start**. Each
person keeps a **top 3** that the whole team can see, with **Help me choose** (two tasks at a time, up to
seven tasks) to rank it or to put a column in order. **Ideas for later** is a parking
place off the boards, with **Move to a project** when one is ready. Two people editing the same
task no longer overwrite each other: a clash is shown with both versions, and checklist ticks are
saved one step at a time.

### Think out loud (optional: `ANTHROPIC_API_KEY`)

Set `ANTHROPIC_API_KEY` on the server to turn on **Projects → Think out loud** for coaches and the
Director (sample-data accounts too). Without it the button is hidden and nothing is ever sent.
Someone writes or dictates what is on their mind; **Sort it out** proposes a plan in the app's
terms (a new project with tasks, a task in an existing project, checklist steps, an update to an
existing task shown as before and after, a note on a task, an idea for later, a place in their own
top 3), each with a short reason. They untick what they don't want or say what to change, and
**Set it up** makes it through the normal server rules. Nothing is stored until then.

What is sent to Anthropic (model `claude-opus-5-5`) on each **Sort it out**: the person's words,
today's date, the team's first names and roles, and the team's open project work: up to 12
unarchived projects (name, description, columns), up to 40 open tasks each and 150 in all (title,
column, assignee's first name, date and whether it is a target or deadline, importance, labels,
whose top 3 it is in, description up to 300 characters, the checklist with ticks), up to 30 ideas
for later, the person's own top 3, and when revising, the earlier plans and feedback. **Never
sent:** task comments and anything about dreamers (names, emails, dreams, check-ins, sessions,
surveys, groups, KPIs). A project, task, step, idea or label that mentions a dreamer by name goes
out only as a placeholder, and names in the person's own words are replaced with "[name removed]".
The screen shows the same list before anything is sent. Optional limits: `DC_AI_HOURLY` (plans per
person per hour before that person is paused until a Director presses Resume; default 60) and
`DC_AI_DEMO_DAILY` (plans per day for all sample-data accounts together; default 200). See
DECISIONS #63–#76.

`npm run seed` and `DC_RESET_DB=1` reset the sample data only; real people, orgs and surveys are kept.

## Demo accounts

Every account uses the password **`dream2026`**. The login page lists them all;
click one to fill the form.

| Role | Account | Notes |
|---|---|---|
| Director | `director@dreamcoach.demo` — Jordan Ellis | Oversees 3 coaches / 11 dreamers; also coaches Sam Whitaker directly |
| Dream Coach | `maya@dreamcoach.demo` — Maya Thompson | 5 dreamers (Alicia, Marcus, Tamsin, Owen, Lena) |
| Dream Coach | `daniel@dreamcoach.demo` — Daniel Okafor | 3 dreamers (Darnell, Hana, Victor — paused) |
| Dream Coach | `priya@dreamcoach.demo` — Priya Raman | 2 dreamers (Grace, Theo) |
| Dreamer | `alicia@dreamcoach.demo` — Alicia Moreno | Highly engaged; weekly self check-ins, private entries |
| Dreamer | `darnell@dreamcoach.demo` — Darnell Price | Engaged; has the Energy 4 → 8 journal story |
| Dreamer | `grace@dreamcoach.demo` — Grace Oyelaran | Engaged; many reflections, several private |
| Dreamer | `marcus@dreamcoach.demo` — Marcus Bell | Moderate; one dream achieved |
| Dreamer | `tamsin@dreamcoach.demo` — Tamsin Reyes | Light user: the odd check-in, and no session for the last couple of months |
| Dreamer | `lena@dreamcoach.demo` — Lena Hoffmann | Joined two months ago |

All people and data are fictional. Private entries in the seed belong to dreamers
only — sign in as the dreamer and use **Show private** (password again) to reveal
them; coaches and the Director never receive them.

## Documentation

- [docs/DEMO-GUIDE.md](docs/DEMO-GUIDE.md) — a guided tour of every role and the complete journey from the brief
- [docs/VERIFICATION.md](docs/VERIFICATION.md) — feature-by-feature verification of the brief's requirements
- [docs/DECISIONS.md](docs/DECISIONS.md) — the decision log for ambiguous points
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — stack, data model, privacy layer
- [docs/SECURITY-AND-LIMITATIONS.md](docs/SECURITY-AND-LIMITATIONS.md) — what is real, what is missing before real personal data
- [docs/CLIENT-GUIDE.md](docs/CLIENT-GUIDE.md) — conventions for developers working on the client

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | API + Vite dev server with hot reload |
| `npm run build` | Production client build |
| `npm start` | Serve API + built client on one port (`DC_PORT`, default 3000) |
| `npm run seed` | Reset `data/dreamcoach.db` to the demo dataset |
| `npm run typecheck` | TypeScript for client and server |
| `npm run test:unit` | Unit tests for the shared logic (dates, ranking, top 3, merge, plans) |
| `npm run test:api` | API & privacy tests (node:test) against an in-memory database |
| `npm run test:e2e` | Playwright end-to-end journey (starts its own server on :3100) |

## Deploying (Railway or any Docker host)

The included `Dockerfile` builds the client and runs the server in one container.
It listens on `$PORT` when the platform provides it (Railway does) and otherwise
on 3000.

On **Railway**: connect the GitHub repo (the `Dockerfile` and `railway.toml` are
picked up automatically), then in the service settings:

1. Attach a **Volume** mounted at `/data` so the SQLite database survives
   redeploys. Without a volume the app still runs, but reseeds the demo data on
   every deploy.
2. Add the variable `DC_SECURE_COOKIES=1` so session cookies are marked Secure
   (Railway serves over HTTPS).
3. Open the site and use **Set up your Director account** on the sign-in page (once, right after deploying).
4. Optionally set `DC_RESET_DB=1` once to refresh the demo dataset, then remove it.
5. Optionally set `ANTHROPIC_API_KEY` to turn on Think out loud (see above for what is sent).

The first request after a deploy may take a second while the demo data is seeded.

## Tech

Node.js · Express 5 · SQLite (better-sqlite3) · TypeScript · React 19 · Vite ·
TanStack Query · react-router 7 · Recharts · Playwright.
