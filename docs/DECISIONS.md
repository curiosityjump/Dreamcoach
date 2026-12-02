# Decision log

Independent judgments made where the brief left room. Each entry: the decision,
why, and what was traded off.

## Product scope and philosophy

1. **Dreams are not privatizable; everything inside them is.** The brief lists
   ratings, progress updates, actions, journal entries, comments and reflections
   as privatizable. The four dreams themselves are the shared basis of the
   coaching relationship, so their titles/descriptions stay visible to the coach.
   Every progress update, note, action and reflection about a dream can still be
   private. *Trade-off:* a dreamer cannot hide a dream's existence. Easy to add
   later (one flag) if a program wants it.

2. **The dreamer owns every entry, including ones a coach recorded.** A dreamer
   may mark a session-recorded rating or progress value private. The coach's grid
   then shows an empty cell for that month, exactly as if it were never recorded.
   The UI warns the dreamer that it will hide the value from the coach's views.
   *Why:* "dreams belong to the dreamer" — ownership shouldn't depend on who typed
   the number. *Trade-off:* the coach may remember the number; software cannot
   un-remember a conversation. The *value* of a session entry stays the coach's
   to record, but the dreamer can add, edit or remove their own note on it (shared
   or private). Per-entry notes are always the dreamer's words; coaches write the
   session's notes and focus (#3). Every sentence about a past session names the
   coach who ran it, even after the dreamer moves to another coach.

3. **Coaches have no private notes.** Session notes and focus are visible to the
   dreamer. The brief says dreamers can access "coaching notes", and transparency
   fits the philosophy. *Trade-off:* a coach who wants private scratch notes must
   keep them elsewhere; could be added as a clearly separated field later.

4. **Archiving is "setting aside", never failure.** No due dates, no overdue
   state, no streaks. Archived actions can be restored; completed ones reopened.
   Follow-through metrics only use shared actions and are explained as context,
   not judgement.

5. **No social features, gamification, AI coaching or notifications.** Out of
   scope per the brief. The one "small addition" taken: a coach-side "Since last
   session" panel showing the dreamer's shared self check-ins and reflections since
   the previous session, because it directly serves the conversation.

## Privacy semantics

6. **"Hide private" shows the dreamer exactly what the coach sees.** In hidden
   mode the dreamer's own API responses are identical to the coach's (tested).
   This makes the hidden state meaningful for screen-sharing and easy to reason
   about. *Trade-off:* a dreamer in hidden mode cannot edit their private rows by
   id (404) until they unlock — intentional.

7. **Coach-visible "current" values use the latest *shared* entry.** A private
   rating newer than the last shared one never changes what the coach sees, so the
   private entry's existence cannot be inferred from a moved number. Same for
   dream progress and for "last self activity".

8. **A check-in whose entries are all private does not exist for staff** — not
   listed, not counted in "self check-ins (30d)" or monthly totals.

9. **Attached notes inherit their parent's visibility and also have their own
   flag.** Shared rating + private note = coach sees the rating with `note: null`
   and no hint. Private rating + shared note = both hidden (a note alone would
   reveal the rating), and the dreamer's own views show such a note as private,
   with its switch disabled ("private with its rating").

10. **Dream "achieved" is derived from shared progress only.** A private 100% is
    visible to the dreamer as 100% but does not flip the shared achieved badge
    (otherwise staff could infer the private entry). It is a fact about the shared
    history — achieved once any shared update reaches 100%, dated by the earliest
    one — so it never depends on the order things were written, and hiding and
    re-sharing an entry leaves it exactly as it was.

11. **Unlock state lives on the server session, slides with real activity, and
    expires after 30 idle minutes.** "Activity" means the person touched the page:
    polling, focus refetches and expiry checks don't count, so a live page left
    open still re-hides — while someone reading or typing without saving keeps
    it alive (the browser checks in just before the window closes). The browser
    times this from the server's "minutes left", not its own clock, and if it
    can't confirm the unlock once the time is up it hides private entries
    anyway. If the Hide
    request can't reach the server, the screen stays hidden and keeps retrying
    rather than showing private entries again. Sign-in always starts hidden;
    sign-out destroys the session; switching accounts therefore starts hidden. Wrong-password attempts
    on unlock are rate-limited like logins (5 → 60s lockout).

12. **Hiding private entries never costs the dreamer their unsaved work.** Drafts
    survive Hide private and the automatic re-hide (including an open edit of an
    action); a draft marked private stays but its text is covered until private
    entries are shown again. Taking a pending area off the CARE wheel discards its
    note and privacy too, so rating it again starts fresh; a covered area on the
    wheel is locked until private entries are shown; a half-typed check-in date is
    saved as "now", as the page says. A progress draft the dreamer hasn't touched
    follows the progress they can currently see, and a number that came from a
    private update can't be saved as shared until they change it or keep the
    update private — software never shares a private value on the dreamer's
    behalf.

    **The dreamer can create private entries while private is hidden.** The entry
    simply disappears from view and a toast explains why. Requiring an unlock to
    write a private note felt like a barrier to honest reflection. The one thing
    hidden mode never does is change a private entry blindly: if a shared rating
    already carries a private note the dreamer can't currently see, "Add a note"
    asks them to show private entries first instead of overwriting it, and clearing
    or re-flagging that unseen note does nothing.

## Coaching workflow

13. **The live workspace is a grid, not a wizard.** Months are columns, the
    current session is the editable column, and the six-step sequence is a
    checklist in the sidebar whose completion is inferred from the data. The
    coach can enter anything in any order, as with the spreadsheet. "Review
    previous actions" is the one step with nothing to infer from, so its tick is
    saved with the session. The review list shows what was open when the session
    began plus whatever was completed or set aside since the previous session
    ended — never actions from later months, even when an old session is reopened
    (its window ends where the next session began) — and the previous session's
    focus and notes sit above it. An action typed but not yet added is never
    dropped silently: completing the session asks whether to add it. A grid value
    that fails to save stays marked on its cell and is retried, and completing
    waits until everything has saved. Grid cells take digits only — no scroll-wheel
    or arrow-key stepping — and a value out of range is refused, never clamped
    (completing waits until it is fixed or cleared).

14. **Session entries are upserts keyed by (session, category) / (session,
    dream) among *shared* rows.** Correcting a number during a conversation never
    creates duplicates. Entries take the session's date; changing the session date
    moves them. Staff writes only ever touch shared rows: if the dreamer has made a
    session value private, the coach's cell is empty and typing into it creates a
    new shared value, while clearing it removes only the shared one — the private
    row is never updated, deleted or revealed, so an empty cell behaves exactly like
    a never-recorded one. The dreamer then sees both entries in their own history;
    the shared one is what the grid shows. The dreamer can always hide a session
    value again (including one the coach re-entered) and can delete a session
    value while it is private, since that changes nothing staff can see; sharing
    a hidden value back is refused kindly once the coach has recorded a newer one
    for that session. When staff clear or delete an entry, a note the dreamer
    attached to it is kept as a standalone reflection of theirs (no longer tied to
    the session) — staff actions never destroy a dreamer's words. Staff payloads
    are always ordered by things staff can see, so a private row can't even move
    the order of what they get.

15. **One open session per dreamer.** "Start session" returns the existing
    in-progress session if there is one. Completed sessions can be reopened or
    edited (values remain editable from the workspace); only an empty in-progress
    session can be deleted. "Empty" is judged on what the coach can see, so the
    answer never reveals private rows; anything the dreamer kept private survives
    the deletion as part of their own history, detached from the session.
    Reopening a completed session is refused while another one is open, and
    completing a session with nothing recorded asks first (and offers Delete).

16. **Sources are explicit everywhere.** Every rating/progress entry has
    `source: session | self`; charts draw sessions as solid points and self
    check-ins hollow; lists show a Session / Self chip. A standalone reflection is
    labelled "Reflection", never "Self check-in". Changes shown next to a current
    value are measured against a coaching session and say so ("vs S8", "since
    S9"), for dreamers and staff alike, so the numbers agree with the session grid
    and the coach's notes. Dream progress changes read in points ("▲ 8 pts").

## Director metrics

17. **Definitions chosen to be honest and explained in the UI.**
    - Participation (45d): % of *active* dreamers with a completed session in the
      last 45 days (monthly cadence with slack).
    - Engaged between sessions (30d): *active* dreamers with at least one *shared*
      self check-in or reflection of their own, shown "of" the active dreamers.
      Paused dreamers are counted the same way on coach and Director pages.
    - CARE change: mean of (latest session CARE average − first session CARE
      average) for dreamers with ≥ 2 sessions carrying all four ratings; always
      shown with n.
    - Follow-through: among shared actions created more than 30 days ago, %
      completed. Archived actions are reconsidered priorities, not failures.
    - Dreams achieved: shared progress reached 100%.
    - Sessions (total, 30d, monthly trend) are credited to the coach who *ran*
      them — whoever completed the session — so reassigning a dreamer doesn't move
      their history to a new coach.
      Every other per-coach figure describes the coach's *current* caseload.
    - A session's "N actions chosen · M completed" counts the actions chosen in
      that session and how many of those are now done.
    - "Last self activity" names what it was (check-in or reflection), and the
      column sorts by what it shows. A dreamer's own note on a session value
      counts as a reflection here and in "Engaged", dated when it was written.
    A visible caveat states caseloads differ and these are not rankings.

## Technical

18. **Stack: Node + Express 5 + better-sqlite3; React 19 + Vite; TanStack Query;
    react-router 7; Recharts.** Chosen for a one-command local run, synchronous
    SQL that keeps the privacy filter obvious, and mature client tooling.
    Server runs via `tsx` so no build step is needed for the API.

19. **Authorization in one place.** `resolveScope` is the only way to reach dreamer
    data; routes cannot forget to check. Unauthorized dreamers return 404, not
    403, so coaches cannot enumerate other caseloads.

20. **Passwords with scrypt; sessions as opaque tokens in httpOnly cookies.** No
    JWTs (nothing to leak in client storage), no third-party auth. Adequate for a
    prototype; see SECURITY-AND-LIMITATIONS.md for production needs.

21. **Deterministic, relative-dated demo data.** The seed is a seeded PRNG
    anchored to "now", so the demo always looks current and reproduces the same
    shapes. Times are written as if the program runs in US Eastern time (sessions
    in working hours, reflections in waking hours, "tonight" in the evening);
    viewers elsewhere see the same moments in their own local time. Includes guaranteed privacy examples for the main demo dreamers and
    the brief's Energy 4 → 8 journal story (Darnell Price).

22. **Validated chart palette.** CARE colors come from the dataviz skill's
    reference palette (orange, violet, magenta, aqua; blue and amber for
    Commitment/Satisfaction) and were run through its colour-vision validator;
    all series are direct-labelled since the four-hue set sits in the warn band
    for one deuteranopia pair.

23. **Rows a dreamer can make private get random ids.** Sequential ids would let
    staff count the gaps in what they see (and even tell which CARE area of a
    check-in was hidden). Ratings, progress, journal entries, actions and
    check-ins therefore use random 48-bit ids; people, dreams and sessions keep
    readable sequential ids because they are never private.

24. **No future-dated entries.** Check-ins, entries and session dates more than a
    few minutes ahead are rejected; backdating is allowed (people often record
    after the fact).

## Orgs, invites, views and surveys

25. **Sample data and real data are separate realms in one database.** Every user, org, program and
    survey is either demo or real. Access checks compare realms everywhere (a dreamer in the other
    realm is a 404), so the public demo Director, whose password is printed on the Demo page, can
    never reach real people. The first real Director comes from `DC_ADMIN_EMAIL` / `DC_ADMIN_PASSWORD`
    rather than a claim-it-first setup page, which would be unsafe on a public deployment.

26. **Views are enabled per account; a session uses one at a time.** `users.views` lists the views a
    person may use and each signed-in session has an active view, which is what every existing
    permission check reads. Switching views hides private entries again. The privacy rules are
    unchanged: only the dreamer view of the owner can ever see private entries, so a Director who
    is also a dreamer does not see their own private entries from the Director view.

27. **People belong to orgs through memberships; dreamers barely notice.** A dreamer sees their org
    name only in the account menu. Coaches get an org filter when their caseload spans more than
    one org. Directors filter metrics, dreamers, people and survey results by org.

28. **Invite links carry the org, the views and optionally a coach.** Editing a link changes what the
    next sign-up gets; it never changes people who already joined. Links can be paused, limited,
    given an expiry, rerouted to another org, or given a new address. A link that no longer works
    reveals nothing about the org it led to. A signed-in person who opens a link joins its org and
    gains its views.

29. **Surveys are snapshots, locked once sent.** Sending records the recipients at that moment
    (sending again adds only new people). Questions lock after the first send so every answer is to
    the same question; "Duplicate" makes an editable copy. Anonymous surveys never return names in
    results or exports. Survey answers are separate from journal entries and are not subject to the
    private-entry controls; the answering page says so.

30. **Surveys are built from a small set of parts that combine freely.** Ten item types (number scale
    with a chosen range, stars, choose one / any with optional "Other", yes/no, short and long text,
    number, date, section headings), helper text, required flags, and "only ask this if" rules that
    look back at an earlier choice or yes/no question. Rules are checked on the server too: a
    question that was not asked is never required and its answer is never stored. Agreement,
    frequency and satisfaction scales are one-click fills for a choice question rather than separate
    types, so they stay editable.

31. **Answering saves as you go.** Partial answers are stored as a draft on the server, so people can
    stop and pick up on any device; drafts never count in results (the Director only sees "in
    progress"). A survey can be shown on one page or one question at a time, can let people change
    their answers while it is open, can close itself at a set time, and can keep including people
    who join its audience later.

32. **Reports are filtered, not re-queried by hand.** Results can be narrowed by org, role and answer
    date, compared across orgs per question, read person by person (never for anonymous surveys),
    trimmed to the questions that matter (remembered per device), printed, and exported with the
    same filters applied.

33. **Groups: Dream Circles and Dream Accelerators.** A coach starts groups they facilitate; a
    Director can start one for any coach and limit it to one org. Dreamers find groups under
    *Groups* in their account menu and apply with an optional note; only the facilitator and
    Directors see applications, and dreamers never see who else applied or belongs. The
    facilitator can also add a dreamer directly.

34. **A live session has a door.** The facilitator starts the session; members see "meeting now"
    on their home page and ask to join; the facilitator lets in the people actually present (and
    can mark someone present who has no phone out). Until someone is let in they see that a
    session is on, not its content. One live session per group. Screens follow each other by
    polling every two seconds with a version check (see the live-session entries at the end);
    there are no websockets to keep the deployment simple.

35. *(Replaced by the session-plan entries at the end: the check-in and wrap-up are now optional
    and can sit anywhere.)* **The flow is fixed at both ends and free in the middle.** Every session opens with the
    check-in and closes with the wrap-up; the facilitator adds, removes, reorders and rewrites
    the content steps. The group keeps a usual flow; each session copies it at the start and can
    be changed mid-session without touching the group's.

36. **The group check-in is the dreamer's own check-in.** Step one sends the dreamer to the normal
    check-in page, with the normal privacy choices, then brings them back. The facilitator sees
    only *that* someone checked in (the dreamer can also say "I've already checked in today"),
    never what they rated. Anything the dreamer shares there reaches their coach the usual way.

37. **Wrap-up ratings are named, 0 to 10.** The facilitator and Directors see each person's
    rating and comment, and the session average is kept in the group's history. Members see only
    their own rating. Ratings can be added or changed for three days after the session ends.

38. **Personal KPIs for the Dream Team.** Every coach and Director sets their own KPIs for their
    role: name, unit, optional target, whether higher or lower is better, and a weekly, monthly or
    quarterly rhythm. They log values (back-dating allowed, never the future) and see the latest
    value, the change, progress against target, a trend, and whether a value is due. "This week"
    and "this month" follow the viewer's own time zone.

39. **Who sees KPIs.** A person sees their own; Directors see everyone's on the team; coaches never
    see each other's; dreamers have no access. A Director may add or edit a KPI for someone (shown
    as set by them) but only the owner logs day-to-day values. Someone who no longer holds a staff
    view drops out of the KPI screens; their history stays in the CSV exports.

40. **Dream Team KPI review.** A session a Director runs with one coach or another Director (never
    themselves), one live review per person. For each KPI the Director can record a value and a
    comment, with shared notes, commitments, and private notes that only Directors receive. The
    person reviewed reads it and ticks their commitments. A completed review shows the numbers as
    they stood then, can be reopened, and cannot be deleted.

41. **The Dream Journal replaces the four dream slots.** A dreamer keeps an open-ended list of
    dreams and adds one whenever it comes to them; nothing is overwritten to make room. Each dream
    has a title, why it matters, a timeline (a target month, a rough timeframe, or "Someday"), an
    optional life area, a status and its own running journal of progress updates, notes and
    milestones. The old slots became rough timeframes (6–12 month and Program dream: within a
    year; 3–5 year dream: 3–5 years; Lifetime dream: 5+ years or lifetime) and no dates were
    invented. New dreamers start with an empty journal instead of four placeholders. The old page
    called "Journal" is now "Reflections", so "Dream Journal" means one thing.

42. **A dream can be "Only me".** This supersedes #1's "easy to add later" and extends #23 (new
    dreams get random ids). An Only-me dream, and everything in it, does not exist for staff.
    Making a dream Only me makes its progress updates, notes, milestones and linked actions private
    in the database, marking the ones that were shared so they can be shared again in one step;
    every existing `is_private = 0` filter then keeps working unchanged, and database triggers
    refuse a shared row under an Only-me dream whatever code wrote it. For staff, such a dream's id
    answers exactly like an id that does not exist. An Only-me dream cannot be a focus dream.

43. **"Living it" stays derived.** As in #10, a dream is achieved when a shared progress update
    reaches 100%, dated by the earliest one ("I'm living this dream" simply saves that update).
    On an Only-me dream any 100% counts, for the dreamer alone. "On hold" and "Let go" are stored;
    a dream with history is never deleted, it is let go and stays in the journal.

44. **Focus dreams are the coaching set.** Up to six shared, active dreams can be in focus; the
    four dreams everyone had became their focus dreams, so staff screens showed the same thing the
    day after the change. The session grid lists focus dreams, then any other shared dream that
    still holds a value in a session. "Dream progress" averages (coach and Director) are over
    focus dreams; "Dreams achieved" counts every shared dream. The dreamer or their coach chooses
    the focus dreams; only the dreamer makes a dream Only me or removes it.

45. **Session plans are copies, never pointers.** A plan is an ordered list of parts (check-in,
    something to talk about, poll, wrap-up; at most one check-in and one wrap-up, both optional).
    A library plan, a group's usual plan and a session each hold their own copy, so editing a
    live session never changes a plan and editing a plan never changes a past session. A session
    can be saved back as a new plan, over the plan it started from, or as the group's usual plan.
    The library is personal (a Director does not see coaches' plans); the ready-made plans are
    constants in code, the same in both realms, and are only ever copied.

46. **Locks, positions and bringing people back.** Each part can be "locked until I get to it".
    Dreamers get a locked part's title and type and nothing else (stripped on the server). The
    part the group is on is always open; a part stays open once the group has been on it unless
    the facilitator locks it again. The facilitator's position is the session's; each attendee
    either follows it or is looking at one other open part. Tapping a part on the facilitator's
    own screen is only a preview: the group moves with Next, Back or "Move the group here".
    "Bring everyone here" / "Bring here" returns people to the group and they are told so, on
    screen and through an assertive live region.

47. **Polls say who sees the answer before anyone answers.** One choice, several, 0 to 10 or a
    short answer; one answer per person, changeable while the poll is open. The facilitator and
    Directors always see names (as with wrap-up ratings). The facilitator chooses per poll
    whether the room sees results (as they come in, after closing, or never) and whether names
    are shown to the room (off by default: this is the only place dreamers can see each other's
    names). Those settings are frozen once the poll has been opened, so a promise made to someone
    who answered cannot change; clearing the answers unfreezes them. Poll answers cannot be marked
    private and are not in the data export.

48. **Live sessions poll every two seconds; no server-sent events.** Each request carries the
    version (a hash of the viewer's own payload) and gets a few bytes back when nothing they can
    see has changed. Phones drop streams whenever the screen sleeps, so a refetch path is needed
    anyway, and a long-lived stream behind the host's proxy adds idle-timeout and buffering risk.
    After ten seconds without a good answer the room shows "Trying to reconnect".

## After the review of the Dream Journal and live sessions

49. **Names on poll answers (and on wrap-up ratings) stay with whoever ran the session.** Each
    session records its facilitator when it starts (`group_sessions.facilitator_user_id`). That
    person and the Directors see who answered what; a coach who takes the group over later sees
    what the room saw (totals, and names only where the poll showed names). The notice a dreamer
    reads before answering names that facilitator, so the promise holds after a handover.
    Sessions from before this was recorded read as run by the group's facilitator. *Not changed:*
    a coach who no longer runs a group cannot open its past sessions.
50. **Editing a live session's parts needs the list as it stands.** The room carries `flowRev`
    (a fingerprint of the parts as written); a save built on an older one is refused (409 `stale`)
    instead of merged, because the save replaces the whole list. Removing a poll that has answers
    needs an explicit yes (`deleteAnswers`, 409 `has_answers` without it; the editor warns and
    asks). When the part the group is on is removed, the group steps back to the part before it,
    never forward onto a part that is still locked.
51. **An answer stays in the result once given.** Taking someone out of the room no longer
    removes their answer from the tally (a shrinking bar showed the room how they had answered).
52. **A locked poll goes to dreamers as "Poll".** A poll's title is its question, so the title is
    held back with the rest until the part opens (in the room and in the group page preview).
53. **Results can be hidden from the room at any time, never widened.** "Hide the results from
    the group" sets a poll to "only me" even after people have answered; nothing can turn sharing
    on, or names on, while a poll holds answers.
54. **"Without names" comes with a plain warning in a small room** (under five people let in):
    the notice adds that people may work out who answered what. Holding results back until some
    number of answers would not fix it (each new answer still moves one bar).
55. **Saving a session as a new plan is a copy; plan names are unique per library.** The session
    keeps pointing at the plan it started from. A new plan whose name is taken gets " (2)"; a
    rename onto another plan's name is refused.
56. **Hidden private things are hinted at from the device, not the server.** In hidden mode the
    server still tells a dreamer exactly what it tells their coach (#6). So that an Only-me dream
    does not look lost after signing in again, the Dream Journal shows "Any dreams you marked
    Only me are hidden on this screen. Show" until the device has seen (with private entries
    showing) that there are none; a dream's journal shows the same kind of line when this device
    knows it holds private entries. What the device remembers is yes/no per person, in
    localStorage, never content. The Sharing filter stays visible while hidden; "Only me" asks
    for the password first.
57. **The Dream Journal migration keeps a full copy first.** Before the one-way rebuild of
    `dreams`, the server writes `<database>.before-dream-journal-<time>.bak` next to the database
    and refuses to start if it cannot (override: `DC_SKIP_MIGRATION_BACKUP=1`). Rollback steps
    are in VERIFICATION.md.
58. **Left as designed, for the owner to confirm:** a coach may set a shared dream to On hold or
    Let go (spec D13: the coach types while the dreamer talks); sharing a dream again does not put
    it back in focus (the share dialog now says so); making a dream Only me also takes the
    coach's own session numbers, notes and actions for it out of the coach's record until it is
    shared again (the confirm dialog now says so).
59. **What staff see with any number of dreams.** The coaching session grid, Present view and the
    dreamer's Home show the focus dreams (up to six); the staff Dreams tab lists every shared
    dream with the same sort, filter and group controls; Director numbers count shared, active
    dreams and never an Only-me one. Imports and exports address focus dreams by number
    (1 to 6) or any dream by title.
60. **Names: "Dream Journal" and "Reflections".** The list of dreams is the Dream Journal
    (`/dreams`; "Dreams" on the phone bar). The older page that lists every reflection and note
    keeps its address (`/journal`) and is called Reflections ("Reflect" on the phone bar), so
    the two are never both called a journal.
61. **Old columns are left in place, unread.** `programs.slot_labels` and `slot_guidance` stay in
    the table (dropping a column is a rebuild for no gain) and `group_sessions.current_step`
    is still the facilitator's position. The client-side leftovers of the four slots and of the
    single shared step (the slot edit dialog, the flow editor, the `FlowStep` type) are removed.
62. **Small controls are a full 44px on touch screens in the new screens.** The Dream Journal,
    a dream's page, the staff Dreams tab, the group page, the session room and record, the plan
    editor and the poll fields raise their small buttons, selects and close buttons to 44px on
    phones. Older screens, and the shared dialog close button and chips, keep their smaller look with an
    invisible 44px hit area (the existing rule in `components.css`).

## Admin and Director

63. **Admin runs the platform; Director runs the program.** A fourth view, Admin, takes the
    platform work the Director used to do: creating, renaming and archiving orgs; granting or
    removing any view, including Director and Admin; resetting passwords; invite links that grant
    the Director view; and Data. The Director keeps the program (team metrics, dreamers, surveys,
    groups, KPIs, projects, shared coaching content) and, on Orgs and People, can still look,
    manage Dreamer and Coach invite links, grant or remove the Coach and Dreamer views, change
    names and org membership, and assign dreamers to coaches. The full matrix is in
    ARCHITECTURE.md. Every rule is enforced on the server (403 with "Only an Admin can ..."); the
    screens show the same controls switched off with that sentence beside them.

64. **What you may do follows the view you are using, not the views you hold.** This is the rule
    the app already had (#26). An account with both views does platform work from the Admin view
    and program work from the Director view, and switches from the account menu. In the Director
    view such a person sees the Admin controls switched off, with a pointer to their Admin view.

65. **The Admin view reads nothing a dreamer wrote or rated.** Dreamer pages, Director and Coach
    pages, surveys, groups, KPIs and projects all refuse it (404 for dreamer pages, as for anyone
    with no access; 403 elsewhere). It shows names, emails, views, orgs and who coaches whom.
    An Admin who is also a dreamer does not reach their own entries from the Admin view either.

66. **Data is the Admin's, but coaching data also needs the Director view.** The brief gives Data
    to Admin and also says Admin alone sees no coaching content, and most exports are coaching
    content. So the Admin view on its own gets the People and Orgs exports and imports; every
    other dataset (ratings, reflections, sessions, dreams, actions, KPIs, tasks, and anything added
    later, by default) is offered only when the account also holds the Director view. An Admin can
    grant themselves that view; that is a deliberate, visible act rather than a side door.

67. **There is always an Admin, in each realm.** Taking the Admin view from the last Admin of the
    real realm (or of the sample realm) is refused with 409, whoever asks, including that Admin.
    The app has no way to delete or deactivate an account today, so none was added; the same check
    (`assertNotLastAdmin`) is there for the day one is.

68. **Existing installs gain an Admin on startup.** In each realm that has no Admin, the
    earliest-created person with the Director view gets the Admin view added. Nothing else about
    them changes (they still land where they did), and running it again does nothing. First-run
    setup and `DC_ADMIN_EMAIL` both create an account with the Admin and Director views, landing in
    Director; setup stays open only while no real Director or Admin exists.

69. **No invite link grants Admin, and only an Admin's link grants Director.** A Director can see
    that a Director link exists and copy it, but cannot edit, pause, re-address or delete it.
    CSV import cannot grant Admin either. Admin is given to a named person, by an Admin, in People.

70. **Admin is not a landing view.** People land in Dreamer, Coach or Director as before and reach
    Admin from the account menu; an account whose only view is Admin lands there. (The stored
    landing view keeps its three values, so no existing row or constraint had to change.)
## Ask the data (AI analytics for the Director)

71. **The server does the sums; the AI only chooses what to look up and words the answer.** The model
    never writes SQL and never sees a table. It gets nine read-only tools over an analytics layer
    (`server/insights/analytics.ts`): `list_catalog`, `summarize_measure`, `measure_change`,
    `measure_over_time`, `compare_cohorts`, `survey_results`, `compare_surveys`, `kpi_values`,
    `count_activity`. The tables, charts, caveats and "How this was worked out" on the page are
    built by the server from the tool results and sent to the browser directly; they do not pass
    through the model. If the written answer mentions a figure that no look-up produced, the page
    says so and points at the tables.
72. **Scope comes from the session, never from the model.** The viewer (and so the realm: sample
    data or real people) is fixed before any tool runs. Tool arguments have no field for it,
    unknown fields are dropped, and an id from the other realm behaves like one that does not
    exist. Only the Director view may use `/api/insights`; every other view gets 403.
73. **What is sent to the AI service, and what never is.** Sent: the question, earlier questions
    and answers of the same conversation, names of orgs, groups, surveys, survey questions and
    KPIs, coaches' first names, and aggregates. Per-person rows go as stable stand-ins ("Dreamer
    C", by order of joining within the realm); the server puts the real name back only in what it
    sends the Director's browser. Never sent: dreamers' names, emails, rows marked private,
    Only-me dreams, or anything anyone wrote (notes, reflections, journal, check-in text, rating
    comments, written survey and poll answers, KPI notes). A dreamer's full name typed into a
    question is swapped for the stand-in before sending; a first name on its own is swapped only
    when exactly one dreamer has it and it is not an everyday word ("Hope", "Grace"), so the page
    asks the Director to leave names out.
74. **"Hope" is not a stored score.** The stored measures are the four CARE areas, their average,
    Commitment, Satisfaction, dream progress and group session ratings. Asked for anything else,
    the assistant says it is not stored, names the closest measures and any survey question that
    mentions it, and may show the closest measure labelled as itself.
75. **A group's "start to finish".** Start is the day of the group's first session and finish the
    day its latest session ended (creation day and today when it has not met; today while a
    session is live). Members are the current members who have a dreamer profile; applicants are
    left out. Each person's start value is their most recent shared value on or before the start
    (their first after it when they had none); the end value is their most recent later value on
    or before the finish. Only people with both count, and the change is the mean of each
    person's own difference. Who was left out, and why, is always listed.
76. **Fewer than three people is flagged, not hidden.** The Director may already see each
    dreamer's values, so small groups are shown with a "small group" caveat rather than
    suppressed. Anonymous surveys keep the app's existing rule (answers withheld under five once
    narrowed; no matched comparison).
77. **Nothing is stored.** The conversation lives in the page's memory and is sent back with each
    follow-up; leaving the page clears it. The hourly counter is in server memory only.
78. **Limits.** 600 characters per question, 8 look-ups per question, 30 questions per person per
    hour (`DC_AI_HOURLY_CAP`), 60 seconds per model request and 120 seconds per question.
79. **Hidden without a key.** With no `ANTHROPIC_API_KEY` the status endpoint says unavailable,
    the button on the Director's overview is not rendered and the page shows "not found".
    `DC_AI_FAKE=1` swaps in a rule-based stand-in for tests and local runs; it is ignored when
    `NODE_ENV=production`.
80. **The sample data has a finished Accelerator** ("Dream Accelerator: Winter cohort": five
    members, six rated sessions) and two short surveys its members took at the first and last
    session, each asking "How hopeful do you feel about reaching your dream?". So the owner's
    question about hope from start to finish is answered from those surveys, for the people
    who answered both. `DEMO_DATA_VERSION` is 3, so existing sample data is refreshed on start.
