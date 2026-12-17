# Demo guide

Everything below runs against the seeded demo data. Password for every account:
**`dream2026`**. Start the app (`npm install && npm run build && npm start`) and
open http://localhost:3000. The login page lists every demo account — click one
to fill the form.

> All people and entries are fictional. Reset the data at any time with
> `npm run seed` (stop the server first) or by starting with `DC_RESET_DB=1`.

## The cast

| Who | Account | Why they're interesting |
|---|---|---|
| Jordan Ellis — Director | director@dreamcoach.demo | Oversees 3 coaches and 11 dreamers; personally coaches Sam Whitaker |
| Maya Thompson — Coach | maya@dreamcoach.demo | Coaches the most dreamers (5): Alicia, Marcus, Tamsin, Owen, Lena |
| Daniel Okafor — Coach | daniel@dreamcoach.demo | 3 dreamers incl. Victor (dropped: left the company) and Darnell |
| Priya Raman — Coach | priya@dreamcoach.demo | 2 dreamers: Grace, Theo |
| Alicia Moreno — Dreamer | alicia@dreamcoach.demo | Highly engaged: weekly self check-ins, journal, private entries |
| Darnell Price — Dreamer | darnell@dreamcoach.demo | The Energy 4 → 8 journal story from the brief (August) |
| Grace Oyelaran — Dreamer | grace@dreamcoach.demo | Many reflections, several private |
| Marcus Bell — Dreamer | marcus@dreamcoach.demo | Achieved his program dream (camping every month) |
| Tamsin Reyes — Dreamer | tamsin@dreamcoach.demo | Light user: the odd check-in (some private), and no session for the last couple of months — see how gaps look without guilt |
| Lena Hoffmann — Dreamer | lena@dreamcoach.demo | Joined two months ago |

## Tour 1 — the dreamer (sign in as Alicia)

> Alicia, Marcus and Hana have Dream Credits that need a look, so a dialog opens when they sign in
> ("Plan your Dream Credit requests" or "Keep your Dream Credits earning"). Press **Later** to carry on
> with this tour; Tour 7 walks through it.

1. **Home** — greeting, the focus dreams with progress and how far each has moved
   since a coaching session (labelled, e.g. "▲ 6 pts vs S8"; after a newer self update it reads "since S9"), the CARE wheel
   from her latest readings, active intention items with their latest update in bold (mark one done right here), the last
   coaching session with Maya's focus and notes, and a recent activity feed.
2. **Dreams** — click *Run the Riverfront Half Marathon*: its editor opens right over the list (a dream's
   title opens it the same way on Home, Intention items, Sessions and the timeline, without leaving the page). Choose
   **Open this dream’s journal** in it (or *Open journal* in the card's More menu) to see the dream's page:
   edit the title or description, read the progress history (solid dots = coaching sessions,
   hollow = self check-ins), hover points for the notes behind the numbers (the reflections about this dream sit beside them), and use
   **Update progress** to record a new percentage with an optional note — each with
   its own Shared/Private switch.
3. **Intention items** — Active + / Done ✓ / Inactive −. Each item is one line, as in a coaching session: its
   mark, its words, the dream or area it is about, a timeline chip, and its updates to the right after small
   arrows, the most recent in bold. Add an intention item, link it to a dream or area, give it an update with
   **→ update** (Enter saves; Shift + Enter saves and opens another), mark it done with the check (gentle "Done —
   nicely."), click its **+** to make it inactive (**−**) and click again to bring it back. Click the words of any
   item or update, Maya's too, to change them where they are (Enter or clicking away saves, Escape puts them back);
   an update's box also takes its day. Each update shows its day, dim, after it ("→ Texted Sam · Dec 12"), and
   beside a new update's box a small *Today* button picks another day. Use the ⋯ menu to edit the rest or make it
   private. In the composer, the quiet *Today*, *This weekend* and *Date & time* chips give it an
   optional timeline (This weekend works out the coming Saturday by itself; press a chosen chip again to clear
   it); on a row, the small calendar chip does the same. Rows say when each is planned ("This weekend (Sat, Dec
   19)", "Today"); one planned for a day gone by reads "Was planned for …". **Sort → By timeline** lists what is
   coming up soonest first, then the days gone by, and the ones without a timeline last.
4. **CARE** — click or drag inside a quadrant of the wheel (on a phone: tap; a
   vertical swipe still scrolls) to set a new rating; a save panel appears so you
   can add a note and choose what to share — on phones a bar at the bottom keeps
   the unsaved change and *Save* in view. Tick *Compare with last coaching
   session* to overlay the dashed outline. For Commitment, Follow Through or Satisfaction, pick a
   number, optionally add a note, then *Save*. A value in between (say 7.5) goes in
   the small *In between?* box under the numbers; ratings and progress take one
   decimal, and the demo has a few (7.5, 42.5%). Scroll for all areas over time.
5. **CARE → Energy → History** — the single-area view: trend, the "ranged x–y" line,
   and every entry with its note and the reflections written alongside it. From
   the ⋯ menu: edit or delete your own self entries, add your own note to a value
   Maya recorded in a session, or make any entry private.
6. **Check in** (the button at the top of Home, or *Full check-in* on CARE) — pick any subset of areas and dreams, rate them, add
   notes, write a reflection; every piece has its own privacy switch. Save.
7. **Reflections** (formerly Journal) — write a reflection (tag it with a dream or area), switch between
   *Reflections* and *Everything*, search and filter.
8. **Sessions** (in the navigation) — the side-by-side grid (Session 1 first) of every
   coaching session plus, for each one, the intention items named and updated in it (older sessions
   also keep Maya's focus and notes from before). A dream's own page has one **Intention items** card:
   every item on that dream with its updates to the right, where Alicia can add her own (Enter adds,
   Shift + Enter adds and starts an update).

### Privacy, hands-on
- Notice the top bar says **Show private** — private entries are hidden by default
  after sign-in. The lists you see are exactly what Maya sees.
- Click **Show private**, enter a wrong password (refused), then `dream2026`. Private
  entries appear with a purple lock chip — including a private intention item, a private
  reflection, a private rating, and a *shared* rating whose note is private (in
  the last week or two, after her latest session). Current values that come from
  a private entry carry the same chip on Home and CARE.
- Click **Hide private** — everything private disappears instantly, with no
  placeholders or counts. Sign out and back in: hidden again.
- Private entries also hide automatically after 30 minutes without interaction
  (a page that is merely left open — even a live session page — doesn't count),
  with a short notice. Hiding in one tab hides every open tab.
- Try making something private while private entries are hidden: it simply
  disappears from view with a toast. If a shared rating already carries a
  private note you can't currently see, adding a note (*Add a note* or *Edit value
  or note*) asks you to show private entries first rather than overwrite it.

## Tour 2 — the coach (sign in as Maya)

1. **My dreamers** — your dreamers at a glance: last session, last self activity,
   CARE average with the four values, dream progress, active intention items.
2. Open **Alicia Moreno** — Overview (dreams, the wheel for her latest session against the one before, latest
   ratings, facts about engagement, recent shared activity), **Sessions** (the
   spreadsheet-style grid), **Intention items** (the same rows as Alicia's list, updates to the right; Sort → By timeline shows what is planned soonest), **History** (any area or dream, with the
   shared notes; a dream also shows its journey of intention items and updates), **Reflections** (shared only). You will find no trace of her
   private entries anywhere — not even a count. Click any of her dreams (an overview card, a grid row, an
   intention item's dream tag) and its editor opens over the page you are on.
3. **Start session** — the live workspace, laid out like a paper worksheet: Session 1 next to the row names, then
   each numbered column in order, the highlighted one open for today, and empty columns for the sessions to come (six in
   all by default). Any number in any session can be clicked and changed where it is. If Alicia missed a meeting,
   leave that column blank and type into the next one: today's session moves there and the blank column reads
   *Missed*; the session after it is that number everywhere. Typing into a blank column once today's session has
   values records a session for that column instead (completed, dated today, or just before the next session when it
   is an earlier column; open it from its header to set its date). There is always a blank column after today's
   session, however many sessions she has had. **+** at the end of the header adds a column; hover a header for × (an empty column) or the
   hide control (any other session but today's), and the corner's *1 hidden · Show* brings it back. The sheet is
   remembered per dreamer. *Just the numbers* / *Show intentions* sits beside the *In progress* status. Type
   numbers into the highlighted
   column (one decimal is fine, with a point or a comma: 7.5 or 63,5; Tab or Enter moves down, the up and down arrows
   move in a column and left and right to the next session, Escape cancels an edit). The grid takes the whole width. Under each CARE area, dream and Commitment / Follow Through / Satisfaction row sit Alicia's
   intention items, one line each: + for the ones you'll check in on next time, ✓ for those done, − (dimmed) for those
   kept for the record, such as the running coach she priced and decided against. Their updates run to the right
   after small arrows, each with its day, dim, and the most recent by day in bold (hover one to see its session and
   who wrote it). Click the words of any item or update, in this session or an earlier one, to change them in place;
   an update's day changes there too, and *Today* beside a new update's box picks another day. Type a new intention under
   any row and press Enter: it is added and the cursor waits in the box for the next one. Press Shift + Enter
   instead and an update box opens beside the new item; Enter saves the update and takes you back, Shift + Enter
   saves it and starts another. Click a + or − to switch it, the check to mark one done, the small calendar chip to
   give it a day (*Today*, *This weekend*, or a date and time). Items with neither a dream nor an area sit under
   *Other* at the bottom. A dream out of focus gets a row as soon as it holds an item (Alicia may name one herself
   on that dream's page). *Just the numbers* folds them all away. If the session before still has a focus line or
   notes from before, a small line above the grid opens them. There is no notes box: what deserves a note goes
   into an intention item or an update.
4. **Present** — opens a clean screen-share view in a new tab: wheel today vs last
   session, dream progress with deltas, CARE over the program, commitment, follow
   through and satisfaction. It catches up within a few seconds as you type in the workspace tab.
5. **Complete session** — the record is final (its numbers can still be changed right in the grid, or reopen it;
   an empty session asks before completing and offers *Delete* instead). Sign in
   as Alicia: Home and History already show the new values with a "Coaching
   session" label.

## Tour 3 — the Director (sign in as Jordan)

1. **Team** — totals (dreamers, sessions, participation, engagement between
   sessions, dreams achieved, CARE change since first session with n, the average commitment / follow through /
   satisfaction ratings, and *Intention items done*: the share of items older than 30 days marked done), CARE across
   the team, month-by-month trends, and the coaches table. Read the caveat: these
   are context, not rankings; *How these are calculated* spells out each metric —
   sessions are credited to the coach who ran them, every other per-coach figure
   describes the dreamers assigned to them now.
2. Click a coach → their dreamers and trends for that coach. Click a dreamer → the same
   dreamer view the coach has.
3. **All dreamers** — search, filter by coach or status, sort; reassign a dreamer to
   another coach (their past sessions stay credited to whoever ran them) or mark
   them paused from the row menu, and watch the coach pages and metrics follow.
4. **My coaching** — the dreamers Jordan coaches (Sam Whitaker) with the same live
   workspace coaches use.

## Tour 4 — a group session (two browser windows)

Use two windows (one private/incognito) so the facilitator and a member are signed in together.

1. Sign in as **Maya** → **Groups** → **Session plans**. Her own plans are at the top and the
   ready-made plans below. Open one: add a part, move it with the arrows, edit a poll, save.
2. Open *Thursday Dream Circle* (Lena's application is waiting: accept it). The **Session plan**
   card is what every session starts from; *Use a different plan* swaps it for one from the library.
3. Click **Start a session**, choose a plan, and start. On the left is today's itinerary with
   "We are here" on the first part; on the right the door and the room.
4. In the other window sign in as **Alicia**. Her home page says the circle is meeting now:
   open it and **Ask to join**. She waits at the door and sees none of the session yet.
5. As Maya, **Let in** Alicia (and *Mark present* someone who "left their phone at home"). Alicia
   lands on the part the group is on. Her check-in is her ordinary check-in, private parts
   included; Maya sees "1 of 2 checked in", never the ratings.
6. As Maya, press **Next**: Alicia's screen follows within a couple of seconds. Open the poll and
   answer it as Alicia: the notice above it says who will see her answer. Close it to show results.
7. As Alicia, tap another open part: she is now "looking around" and a **Back to the group** bar
   appears. Locked parts show a lock and do not open. Maya sees where Alicia is and can press
   **Bring everyone here** (or *Bring here* beside her name); Alicia sees a short notice.
8. As Maya, try **Quick poll**: it is added after the current part and everyone is moved to it.
9. At **Wrap up**, Alicia rates the session 0–10 (one decimal is fine, like 8.5) with a comment. Maya sees it arrive, then
   **End the session**. The record keeps attendance, ratings and every poll's answers, and
   *Save as a plan* (the ⋯ menu) turns what was run into a reusable plan.
10. Sign in as **Hana** or **Lena** to see how a dreamer finds a group (account menu → *Groups*)
   and applies.

## Tour 5 — Ask the data (sign in as Jordan, Director view)

Needs `ANTHROPIC_API_KEY` on the server (or `DC_AI_FAKE=1` locally, a stand-in that is ignored in
production). Without either, the button and the page are not there.

1. On the Director's overview press **Ask the data**. Read the notice: the AI service is sent what
   you can see here, including names and what dreamers chose to share; never anything marked
   private. Press **I understand, continue**.
2. Ask: *On average, how did hope change for Dream Accelerator: Winter cohort from start to
   finish?* The answer says hope is not a stored score and uses the two Winter cohort surveys
   that asked about it. Below it: the numbers, a chart, and **How this was worked out**.
3. Follow up in the same conversation: *Who improved the most in commitment?*, then a written
   question such as *What did the Winter cohort say in their reflections last month?*
4. The page shows how many questions are left today for everyone trying the sample (200 a day).
   Leaving the page clears the conversation.

### Explore: the same analyses, by hand

Works with or without an AI key. On the Director's overview press **Explore**.

1. Pick **Compare orgs, groups or coaches**; it runs at once. Set the measure to Commitment, Side by side to
   Coaches and Show to *Change, first to latest*, then **Show results**. Click a column heading to sort.
2. Open **How this was worked out**: the same notes Ask the data shows. **Download CSV** saves the table.
3. **Save view**, name it, then pick another analysis and open the view again from **Your saved views**.
4. In Ask the data, ask *Who improved the most in commitment?* and press **Open in Explore** under the table:
   the same look-up, with the same figures, opens with its settings in the form, in a new tab so the conversation
   stays where it was.
5. Saved views in the sample data belong to your sign-in: another visitor trying the demo does not see them, and
   views left untouched for 14 days are cleared.

## Tour 6 — Add account and the Admin assistant (sign in as Jordan, Admin view)

Switch view from the account menu to **Admin**.

1. **People → Add account**: a name, an example email (the sample only takes addresses such as
   `name@example.org`), **Generate one** for the password, pick views and an org, then **Add account**. A
   welcome message with the sign-in link, email and password appears once, with **Copy**.
   **People → Add dummy account**: everything is filled in, so press **Create** (or set a count, such as 5,
   and **Add 5**). Each dummy's address and password show once, with **Copy**. The list shows each one with
   a **Dummy** tag; by default none of them moves a figure on the Director's pages, Explore or Ask the data,
   and they are not on the sample sign-in page (their password is their own, not `dream2026`). **Sign in
   as** on a dummy dreamer opens the app as them in this browser (sign out and back in as Jordan after).
   A dummy takes part in everything: turn on its Dream Credits, send it a survey (tick **Include dummy
   accounts** when sending), let it make a request. To see what it did in the figures, open the account
   menu and tick **Include dummy data** (also on each data page): a short notice says so, a strip
   **Including dummy data · Turn off** stays under the top bar on every page, and each figure that counts
   dummies says **Includes dummy data**. Exports made meanwhile end "-with-dummy-data" and mark dummy rows.
   **Delete all dummy accounts** removes them with everything they made.
2. **Assistant** (nav, or the link on People and Orgs; needs `ANTHROPIC_API_KEY` or
   `DC_AI_FAKE=1`): **Confirm it's you** with `dream2026`. It stays open for 15 minutes in this
   session; **Lock now** ends it.
3. Type: *Create a new dreamer account with name 'sally jenkins' in org Oak Grove with a randomly
   generated password, then give me the login info and the link to the login page in a
   copy-pastable message to sally.* The assistant says there is no org named Oak Grove, offers to
   create it, and asks for Sally's email. Answer: *Her email is sally.jenkins@example.org. Yes,
   create the org.*
4. Read the numbered plan (create the org, create the account) and the draft message, with
   placeholders where the password and link will go. **Run** it, or **Cancel** to change nothing.
5. After Run: each step's result and the message to Sally, with the real password and link, in a
   box with **Copy**. It is shown once and cannot be recovered later.
6. **Recent assistant actions** lists who ran what, never the password.

## Tour 7 — Dream Credits

The sample program is this year's "Employee Dream Series"; last year's ended about eleven months ago, so its
credits expire at the end of next month. All months follow US Eastern time. Credits are on for Alicia, Marcus,
Hana, Tamsin, Theo, Lena, Grace and Sam; Darnell and Owen are in the program without credits; Victor dropped.

**As a dreamer**

1. **Marcus** (`marcus@dreamcoach.demo`): the dialog says "Keep your Dream Credits earning" with **Take the survey
   now**. Press **Later**: the gold banner stays at the top of every page ("Finish the Mid-program survey to keep
   earning Dream Credits…"). Open **Dream Credits** (top bar: *Credits*): the balance, this month's checklist
   (one-on-one, group session or event, surveys), and four months marked *Not earned*. Hover one (or tap it on a
   phone) for why. Below: **Request credits** (the form mirrors the owner's withdrawal form; pick a dream to fill
   the text, watch the live limits), **Your requests** (one Approved, one Returned with the Director's note),
   **Sessions you attended** and **How Dream Credits work**. Then follow the banner to the survey and submit it:
   the banner is gone. (Hana has the same survey outstanding.)
2. **Alicia**: the dialog says "Plan your Dream Credit requests". Last year's credits are close to expiring
   (urgent: the date and how many months of 400-credit requests it takes are shown). **Plan my requests** lands on
   the form. Her Home card shows the balance, this month's progress and the expiry date.
3. **Grace**: one month shows a green *Earned* whose tooltip says "Counted once your Start of program survey was
   done": she answered that survey late (the late-survey grant, never announced in advance). She has a request
   waiting.
4. **Tamsin**: two months not earned because there was no one-on-one; 100 credits added by the Director with the
   reason shown to her. **Lena** joined late: her first months say she wasn't in the program yet. **Sam** has a
   month counted by the Director with the reason hidden (the change shows, the reason does not) and a request
   waiting.
5. **Program schedule**: from Home's eyebrow (the program name) or **Program schedule**, `/program` lists every
   month's events (Inspiration Sessions, a workshop, a Dream Manager Session, the closing celebration) and the
   program surveys.
6. **Owen** or **Darnell**: nothing about credits anywhere (no nav item, no card, `/credits` is Not found), but the
   program schedule is there. **Victor**: dropped, credits off: no credits, no program eyebrow, no schedule; his
   account still works as a personal account. A coach (**Maya**) sees nothing about credits either.

**As the Director** (Jordan, Director view)

7. **Dream Credits** in the nav (gold badge: 2 requests waiting). **Requests**: Sam's and Grace's, each with their
   balance and the hold; **Approve** one, **Return with note** the other (a note is required).
8. **People**: filters (Credits on, Off, Dropped, All), each person's available, held, paid out, expiry and this
   month; Victor with a *Dropped* chip; **Download CSV**. Open **Marcus** (survey callout), **Grace** (*Counted
   after a late survey*, named plainly), **Alicia** (two programs; last year's months counted by hand from the
   old records; the expiry callout), **Victor** (dropped, left the company, credits off, unused credits forfeited
   with the reason hidden from him, history kept). On a person: **Change by hand** (add, remove, count a month,
   forfeit, each with "Show the reason to them"), **Undo**, **Turn credits off/on**, **Drop…**, **Rejoin…**,
   **Mark completed…**.
9. **Turn on**: pick a program, then an org or group: it becomes a checklist with everyone eligible ticked (untick
   residents; people with a coach or Director view are marked), then the month to count from. Try **Darnell** by
   name.
10. **Programs** (from the Dream Credits header): create a program (start month, 10 months), add an event, record
    attendance, enroll people, drop someone ("Left the company" pre-ticks credits off and forfeit).
11. **All dreamers**: the *Dropped* status filter; the row menu's **Drop from program…**, **Rejoin program…** and
    **Dream Credits**. A dreamer's staff page has a **Dream Credits** button in the Director view only.
12. **Surveys**: the two counted surveys carry a *Counts for Dream Credits* chip; the builder and Survey settings
    have the switch.
13. **Ask the data** (Tour 5): *Who has Dream Credits close to expiring, and whose credits are held up by a
    survey?* or *Why did Tamsin miss months?* uses the `dream_credits` look-up, with the same figures as the Dream
    Credits pages (Victor labelled dropped with credits off; Darnell and Owen never on). In **Explore** it is under
    *Dream Credits*.

## The complete journey (as in the brief)

1. As **Maya**, open Alicia → **Start session**; enter CARE, dream progress,
   commitment, follow through and satisfaction; name an intention item under a dream and give it an update; **Complete session**.
2. As **Alicia**, Home shows the new values and the new intention item.
3. Add an intention item on **Intention items** and mark it done.
4. **Check in**: rate Energy, add a note, write a reflection.
5. Make the note private (lock switch under the note) and write a private journal entry.
6. As **Maya**, open Alicia: the Energy rating is there; the note and the private
   entry are not, and nothing hints at them.
7. As **Alicia**: **Show private** (wrong password → refused; right password →
   shown), then **Hide private**.
8. Open **CARE → Energy** and **Reflections → Everything** for the history and timeline.
9. As **Jordan**, **Team** and **All dreamers** reflect the new session; no private
   content appears anywhere.

This exact journey runs automatically in `npm run test:e2e`.

## Dream Journal walk-through (Alicia)

Sign in as `alicia@dreamcoach.demo` and open **Dream Journal** (phone: **Dreams**).

1. The list holds every dream she keeps, grouped by timeframe and shortest term first: **During the program**
   ("Read twelve books during the program") leads and **Someday** comes last, as in every list of dreams.
   **Add a dream** never replaces one: add "Walk the Camino", fill in **Describe the experience of living this
   dream**, choose **Pick a month**, and it appears as a new card.
2. **Sort by** Progress, **Group by** Status, then filter **Status → On hold**: the list changes at once, and
   the choice is still there after a reload (remembered on this device). On a phone the filters sit behind
   the **Filters** button.
3. **Focus dreams (4/4)** shows which dreams she works on with her coach (four at most); these are the dream
   rows of a coaching session, shortest term first.
4. Press **Show private**: one more dream appears with an **Only me** chip ("Start my own events
   business"). Her coach and the Director never see it or anything in it. **More → Share with my coach**
   brings it into their view; **More → Make Only me** takes any dream out again.
5. Open a dream: **Journal for this dream** is one stream of notes, progress updates and milestones. Add a
   milestone dated last week, then use the Milestones filter.
6. **More → I'm living this dream** marks a dream as lived (a 100% update with a date).
7. As `maya@dreamcoach.demo`, open Alicia → **Dreams**: the same list without the Only-me dream. Add a
   dream together, take one out of focus in **Choose focus dreams** to make room, **Put in focus**, and it
   becomes a row in the session grid.

A database that already held demo data before the Dream Journal shows only the four focus dreams until the
demo data is reset.

## Team projects tour (Maya, then Jordan)

Projects are for coaches and the Director only. Sign in as `maya@dreamcoach.demo` and open
**Projects**.

1. **My tasks** comes first. Passed targets are folded under **Ready when you are**; open it, give
   one task **Tomorrow** with a single tap (Undo is in the message), then try **Fresh start**: the
   rest get new targets spread over the next two weeks, deadlines are left alone, and Undo puts
   them back.
2. **My top 3** shows Maya's two picks. **Add a task** picks another (a fourth says which one
   would drop off), the arrows reorder, and **Help me choose** asks "Which comes first?" for two
   tasks at a time (up to seven tasks); nothing changes until you accept the result. **Team top
   3** shows everyone's lists.
3. Open **Dream Series graduation**. Dates read "Target Dec 14" or "Deadline Dec 9"; **Choose a
   guest speaker** is the one red **Time-sensitive** chip (Critical, deadline missed), and the
   project card says "1 missed deadline" as a fact. No "overdue" or "urgent" anywhere.
4. Tap any date: one sheet with quick picks (Today, Tomorrow, Next week, In two weeks, In a month),
   a month calendar, **This is a deadline**, and **No date**. Every pick saves at once with Undo.
5. A column's menu has **Put in order**: the same two-at-a-time questions sort the column for the
   whole team.
6. **Ideas for later** holds three sample ideas. Add one, open it, and **Move to a project** puts
   it in a column as a task; **Start a project from it** turns another into a project.
7. **Think out loud** (shown when the server has `ANTHROPIC_API_KEY`). The panel at the top says
   exactly what is sent and that nothing about dreamers ever is. Write a few sentences about the
   graduation (for example "the deposit for the room is paid now, and I'd like to film the evening
   one day"), press **Sort it out**, untick anything you don't want, or write what to change and
   **Revise the plan**. An update to an existing task shows its checklist and dates before and
   after. **Set it up** lists what was made, with links. Demo accounts share a daily allowance.
8. Open the same task in two windows (Maya and Daniel), tick different steps in each: both ticks
   stay. Change the description in both: the second save shows both texts and lets you keep
   either.
9. Sign in as **Jordan** (`director@dreamcoach.demo`). The Director sees the same projects and
   lists. If someone uses Think out loud more than the hourly limit, an alert on **Projects** says
   who was paused, with **Resume**.
