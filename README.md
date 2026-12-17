# Dream Coach

A connected coaching tool for **Dreamers**, **Dream Coaches**, the **Director**
of a Dream Team, and the **Admin** who looks after the platform. Dreamers keep a Dream Journal (as many dreams as they like, each with a
timeline, progress and its own notes), intention items (with short updates that make up the journey), CARE / Wheel of Life
ratings, and reflections — with granular, server-enforced privacy. Coaches run live
one-on-one sessions in a spreadsheet-like workspace laid out like a paper worksheet (numbered session columns, any
cell editable, a missed meeting left blank). The Director sees honest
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
demo Admin or Director manages only the sample orgs and people, and a real one only real ones.

To create the first real account, open the app and follow **Set up your account** on the sign-in
page (or go to `/setup`). The account gets two views, **Admin** and **Director**. It works once: as
soon as a real Director or Admin exists the page closes for good. Do this right after your first
deploy, before sharing the address.

If you prefer, you can create that account from environment variables instead:

```bash
DC_ADMIN_EMAIL=you@example.org DC_ADMIN_PASSWORD='a-strong-password' npm start
```

(Optional: `DC_ADMIN_NAME`.) The account is created once; after that, change views and passwords
from **People** in the app.

**Admin runs the platform; Director runs the program.** Switch between the two from the account
menu. In the **Admin** view (Orgs, People, Data) you create, rename and archive **Orgs**, generate
**invite links** per org (each link grants its own views: dreamer, coach or director, never admin),
turn any view on or off for anyone, reset passwords, assign dreamers to coaches, and export or
import data. The Admin view shows nothing a dreamer wrote or rated. In the **Director** view you
run the program: metrics by org, dreamers, **Surveys**, groups, KPIs and projects. A Director who
is not an Admin can still see Orgs and People, manage Dreamer and Coach invite links, turn the
Coach and Dreamer views on or off, and assign dreamers to coaches; the rest is switched off with
"Only an Admin can ...". There is always at least one Admin. An install from before the Admin view
gives it, on its next start, to the earliest Director.

Every dreamer has a **Dream Journal**: an open list of dreams that can be sorted, filtered and
grouped (the choice is remembered on each device). A dream has a title, a description of the experience of living it, a timeline
(a target month, a rough timeframe such as "During the program", or "Someday"), an optional life area, a status (active, on
hold, let go, living it), a progress percentage with history, and its own stream of notes, progress
updates and milestones. Up to four **focus dreams** are the ones worked on in coaching sessions. A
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
needs room for it) and existing dreams, progress, notes and intention items are kept as they were. Later
one-way steps do the same with their own copy (for example `.before-intention-items-<time>.bak`, when the
separate intentions of an earlier release are folded into intention items, or `.before-follow-through-<time>.bak`,
when the Follow Through rating joins the rating categories). See
[docs/VERIFICATION.md](docs/VERIFICATION.md) for the rollback steps.

Coaches and Directors each keep **KPIs** for their own role and log them over time. A Director
sits down with a coach in a **Dream Team KPI review**: values, comments, shared notes and
commitments, plus private notes only Directors see. The team also has **Projects** (boards and
tasks). **Data** (CSV exports and guided imports) is in the Admin view; exports of coaching data
also need the Director view on the same account.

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

## Ask the data (Director)

With `ANTHROPIC_API_KEY` set on the server, the Director's overview shows an **Ask the data**
button. The Director types a question ("On average, how did satisfaction change for the Winter
cohort from start to finish?") and gets a short answer, the numbers behind it, a chart where it
helps, and "How this was worked out": the data, filters, people count, dates and caveats.

- The app works out every number itself; the AI service (Anthropic's Claude) chooses what to
  look up and writes the sentence. It cannot read the database or change anything.
- The AI service is sent what the Director can see on their own screens, including names and
  what dreamers chose to share (shared notes and reflections, shared dreams and the profile's
  "about", coaches' session notes, intention items and their updates (shared dreams
  and areas only), written survey and poll answers, comments on session ratings), so questions
  about what people wrote work too. Answers to group session polls
  go with names, as the session page shows them to a Director, even when the poll is anonymous.
- It also answers questions about the Dream Team: coaches' one-on-ones (credited to whoever ran
  them), the dreamers each coaches and who has not been seen lately, group sessions and ratings; every KPI against
  its target, and what came out of a KPI review (values, comments, shared notes, commitments);
  team projects (missed deadlines, passed targets, workload per person, top 3s, ideas for later),
  using the Director's own time zone; groups; and survey response rates. Details: DECISIONS #107 to #111.
- Never sent: anything marked private (including a KPI review's private notes), Only-me dreams and
  everything in them, emails or passwords. Details: DECISIONS #73.
- Limits: 600 characters a question, 8 look-ups a question, 30 questions per person per hour
  (`DC_AI_HOURLY_CAP`), and 200 a day for the whole sample data (`DC_AI_DEMO_DAILY_CAP`), which
  uses the real model when a key is set. Nothing is saved; the conversation clears when the page
  is left.
- Without a key the button and the page are not there. `DC_AI_MODEL` picks the model
  (default `claude-opus-5-5`).

## Add account and the Admin assistant (Admin view)

**People › Add account** (Admin view only) creates an account directly: name, email, a password
(type one, or **Generate one** for a readable random one), the views, and optionally orgs and a
coach. It lands in the Admin's own data (real or sample). With a generated password the page then
shows a welcome message (sign-in link, email, password) with one **Copy** button, once only.

**People › Add dummy account** (Admin and Director view) adds a test account with nothing to type: a
made-up name, the Dreamer view, a coach and an org are filled in, and a count adds up to 20 at once. The
server makes a reserved address that can never receive mail (`dummy-…@dummy.dreamcoach.invalid`) and a
password, shown once with **Copy**. Dummies take part in everything (Dream Credits, surveys, groups,
sessions) and carry a **Dummy** tag wherever they or their data are shown. By default they are left out of
every figure, Explore, Ask the data, Dream Credits lists and totals, survey results and exports; survey
sends have their own **Include dummy accounts** tick. In the Director or Admin view, **Include dummy data**
(account menu, and on each data page) counts them in: a notice says so, a strip **Including dummy data ·
Turn off** stays under the top bar, each figure that counts them is marked, and exports end
"-with-dummy-data" with dummy rows marked. A dummy dreamer has **Sign in as** (after a confirm, this
browser becomes that dummy); **Delete** and **Delete all dummy accounts** remove dummies with everything
that is theirs, never a real account (DECISIONS #188, #189).

With `ANTHROPIC_API_KEY` set, the Admin view also has an **Assistant** page (nav, and links on
People and Orgs). The Admin types what they want ("Create a new dreamer account with name 'sally
jenkins' in org Oak Grove with a randomly generated password, then give me the login info and the
link to the login page in a copy-pastable message to sally.") and gets a numbered plan; nothing
changes until they press **Run**.

- **Confirm it's you** first: the Admin re-enters their own password, which keeps the assistant
  open for 15 minutes in that signed-in session only (Lock now, signing out or switching view ends
  it; 5 wrong passwords in 15 minutes pause that session for 15 minutes, never another one).
- It can create, rename and archive orgs; create accounts; add or remove views; assign a coach;
  reset a password; create or pause invite links; and write a message. It asks for an email rather
  than making one up, and offers to create an org that does not exist. In the sample data, new
  accounts take example addresses only (such as name@example.org, or ending in .test or .demo). Every step goes through the
  same checks as the People and Orgs pages, and a plan runs all-or-nothing, exactly once.
- Removing a view, anything about Director or Admin, resetting a password and archiving an org
  each need their own tick before Run.
- Sent to the AI service: **admin directory data only** (names, emails, views, org names and
  invite-link settings, of the Admin's own data). Never sent: passwords (made on the server after
  Run and shown once in the message), invite-link addresses, or anything dreamers wrote.
- **Recent assistant actions** on the page lists who ran what and each step's result, never a
  password. Limits: 1,000 characters a request, 20 steps a plan, 20 requests per Admin per hour
  (`DC_AI_ADMIN_HOURLY_CAP`), and 200 a day for the whole sample data (`DC_AI_ADMIN_DEMO_DAILY_CAP`).
  Details: DECISIONS #81 to #92.


Every account uses the password **`dream2026`**. The login page lists them all;
click one to fill the form.

| Role | Account | Notes |
|---|---|---|
| Director + Admin | `director@dreamcoach.demo` — Jordan Ellis | Oversees 3 coaches / 11 dreamers; also coaches Sam Whitaker directly. Switch to the Admin view from the account menu |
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
3. Open the site and use **Set up your account** on the sign-in page (once, right after deploying).
4. Optionally set `DC_RESET_DB=1` once to refresh the demo dataset, then remove it.
5. Optionally set `ANTHROPIC_API_KEY` to turn on Think out loud (see above for what is sent).

The first request after a deploy may take a second while the demo data is seeded.

## Tech

Node.js · Express 5 · SQLite (better-sqlite3) · TypeScript · React 19 · Vite ·
TanStack Query · react-router 7 · Recharts · Playwright.
