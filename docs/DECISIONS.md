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
      Every other per-coach figure describes the dreamers assigned to the coach *now*.
    - A session's "N actions chosen · M completed" counts the actions chosen in
      that session and how many of those are now done.
    - "Last self activity" names what it was (check-in or reflection), and the
      column sorts by what it shows. A dreamer's own note on a session value
      counts as a reflection here and in "Engaged", dated when it was written.
    A visible caveat states that coaches have different numbers of dreamers and these are not rankings.

## Technical

18. **Stack: Node + Express 5 + better-sqlite3; React 19 + Vite; TanStack Query;
    react-router 7; Recharts.** Chosen for a one-command local run, synchronous
    SQL that keeps the privacy filter obvious, and mature client tooling.
    Server runs via `tsx` so no build step is needed for the API.

19. **Authorization in one place.** `resolveScope` is the only way to reach dreamer
    data; routes cannot forget to check. Unauthorized dreamers return 404, not
    403, so coaches cannot enumerate other coaches' dreamers.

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
    name only in the account menu. Coaches get an org filter when their dreamers span more than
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
    has a title, why it matters (since #173 "Describe the experience of living this dream"), a timeline (a target month, a rough timeframe, or "Someday"), an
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
    dreamer's Home show the focus dreams (up to six; four since #173); the staff Dreams tab lists every shared
    dream with the same sort, filter and group controls; Director numbers count shared, active
    dreams and never an Only-me one. Imports and exports address focus dreams by number
    (1 to 6; 1 to 4 since #173) or any dream by title.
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
    The app has no way to delete or deactivate a real account today, so none was added (dummy accounts, #188, can be deleted); the same check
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
    never writes SQL and never sees a table. It gets twenty-three read-only tools (thirteen from the
    first build, listed here, and ten about the Dream Team, #107): nine over the numbers
    (`server/insights/analytics.ts`: `list_catalog`, `summarize_measure`, `measure_change`,
    `measure_over_time`, `compare_cohorts`, `survey_results`, `compare_surveys`, `kpi_values`,
    `count_activity`) and four over what people shared in writing (`server/insights/sharedText.ts`:
    `shared_writing`, `person_shared_notes`, `survey_written_answers`, `group_session_feedback`), so
    qualitative questions work too. It never counts or averages anything from the text itself
    (it may say how many different people it names for a theme). Later rounds added
    `survey_person_answers`: each named person's full answers to a survey that is NOT anonymous, read
    with the same reader as that survey's Responses tab (refused for an anonymous survey).
    The tables, charts, caveats and "How this was worked out" on the page are
    built by the server from the tool results and sent to the browser directly; they do not pass
    through the model. If the written answer mentions a figure that no look-up produced, the page
    says so and points at the tables.
72. **Scope comes from the session, never from the model.** The viewer (and so the realm: sample
    data or real people) is fixed before any tool runs. Tool arguments have no field for it,
    unknown fields are dropped, and an id from the other realm behaves like one that does not
    exist. Only the Director view may use `/api/insights`; every other view gets 403.
73. **What is sent to the AI service, and what never is.** The owner's decision: "I'm fine with the AI
    seeing anything I can see. It just shouldn't see anything that a user has marked private." So the
    assistant may be given anything the signed-in Director can already see through their own screens,
    in their realm, names included, and never anything marked private. This replaces the first build's
    stricter rule (stand-ins such as "Dreamer C", numbers only, no free text), which is gone, along
    with the swapping of names typed into a question.
    Sent: the question and earlier turns of the conversation; names of dreamers, coaches, orgs,
    groups, surveys, survey questions and KPIs; figures, including each person's values when asked;
    and what people chose to share in writing: shared reflections and notes, check-in reflections,
    notes on shared ratings and progress, milestones, shared dreams and the profile's "about", coaches'
    session focus and notes, action titles, written survey answers (and "Other" text) as the Results
    page shows them, written poll answers and comments left with session ratings as the session page
    shows a Director. That includes names on answers to a group session poll set to anonymous,
    because the session page shows a Director those names; the notice says so. Anonymous surveys
    still come without names.
    Never sent: rows marked private; a note on a private rating or progress update; a check-in whose
    every entry is private; Only-me dreams and everything under them; email addresses and passwords.
    A KPI review's private notes and notes written beside a value recorded in a KPI review are not
    read (group application notes, and team task descriptions and comments, are read since #172); a review's shared notes, comments and commitments are, as the
    review page shows them, and so is the note a KPI's owner writes beside their own value, as the
    KPI page shows it (#109).
    No privacy rule is written for this feature: every read goes through the reader behind the
    Director's own screen (`server/queries.ts` with `staffScope`, `admin.surveyResults`,
    `groups.getSession`), so a private value is left out exactly as those screens leave it out, and a
    private value that would move an average does not (tested). Text is capped (700 characters a
    piece, 80 pieces and 24,000 characters of people's text a look-up; one person's look-up shares
    that one budget across their profile, dreams, writing, sessions and actions) and labelled as
    people's words: the model is told it is data, never instructions, and nothing in it can widen a
    read, since scope comes from the session (#72). The catalog of names goes in the prompt with `<`
    and `>` escaped, so a name a dreamer chose cannot pose as the Director's question. The page says so before first use: "The AI service is sent what you can see
    here, including names and what dreamers chose to share; never anything marked private."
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
    follow-up; leaving the page clears it. The hourly and daily counters are in server memory only.
78. **Limits.** 600 characters per question, 8 look-ups and 100,000 characters of tool results per
    question, 30 questions per person per hour (`DC_AI_HOURLY_CAP`), 60 seconds per model request
    and 120 seconds per question. The sample data also has a daily cap shared by everyone in it,
    200 questions per UTC day (`DC_AI_DEMO_DAILY_CAP`), because the demo password is public; the
    page shows how many are left today. A question the AI service never received (unreachable,
    busy, key refused) is not counted. These caps have no "off": 0 or any non-number means the
    default.
79. **Hidden without a key.** With no `ANTHROPIC_API_KEY` the status endpoint says unavailable,
    the button on the Director's overview is not rendered and the page shows "not found".
    `DC_AI_FAKE=1` swaps in a rule-based stand-in for tests and local runs; it is ignored when
    `NODE_ENV=production`. With a key, the sample data uses the real model like real data does, so
    the owner can try every part of the feature in the demo (within the daily cap, #78).
80. **The sample data has a finished Accelerator** ("Dream Accelerator: Winter cohort": five
    members, six rated sessions) and two short surveys its members took at the first and last
    session, each asking "How hopeful do you feel about reaching your dream?". So the owner's
    question about hope from start to finish is answered from those surveys, for the people
    who answered both. `DEMO_DATA_VERSION` is 3, so existing sample data is refreshed on start.

## Add account and the Admin assistant

81. **Add account is Admin only.** The Director view keeps invite links; creating an account with a
    password is a platform action. The account lands in the Admin's own realm, gets a dreamer
    profile (and the chosen coach) when it has the Dreamer view, and is enrolled in open surveys
    like a joiner. An email taken anywhere is 409, because emails are unique for signing in. An
    account with only the Admin view is stored with role `director` and lands in Admin. In the
    sample data (public password) new accounts take example addresses only (`example.org/.com/.net`,
    `.test`, `.example`, `.invalid`, `.localhost`, `.demo`), refused with 400 `demo_email`
    otherwise: the sample never holds a real person's email, and cannot be used to check whether
    a real account exists. (Joining through a sample invite link still answers "already an
    account" for a taken email; not changed here.)
82. **Generated passwords are readable**: three groups of four from letters and digits without
    look-alikes (`abcd-2345-wxyz`, about 60 bits). The welcome message is built in the browser from
    what was just typed, shown once with one Copy button, and never stored.
83. **Confirm it's you is per session, 15 minutes.** The Admin's own password elevates only the
    signed-in session that typed it (`auth_sessions.elevated_until`). It ends on Lock now, sign-out,
    a view switch, expiry, or losing the Admin view (every session of that person; giving the view
    back does not revive it). Wrong passwords are counted per session in a sliding 15 minutes: the
    5th locks that session for 15 minutes from that try. Per session, not per person, because the
    demo director account is shared by everyone and a per-person lock would let anyone keep the demo
    assistant locked; a new session needs the password to sign in, so this does not widen guessing.
    A wrong password is 401 `bad_credentials`, so the client never signs them out.
84. **Plan, then act.** The model can only look things up and add steps; it never changes data.
    The plan is stored on the server for 10 minutes, bound to the person and the session. Every new
    command from that session discards the waiting plan, even one that proposes nothing, so only
    the plan shown last can run. Run executes exactly the stored steps, once.
85. **Every step is checked twice by the same code as the pages**: when proposed (resolved to ids
    in the Admin's realm and dry-run in a rolled-back transaction, so the plan shown can run) and
    at Run. The last-Admin rule, view rules, coach rules and invite-link rules are the ones People
    and Orgs use.
86. **All or nothing.** A plan runs in one transaction. If a step fails, earlier steps are undone
    and the result says which step failed, why, and that nothing changed.
87. **Sensitive steps need their own tick**: removing any view, granting Director or Admin,
    resetting a password, archiving an org, and an invite link to the Director view. Run is refused
    (400 `confirm_needed`) without them.
88. **The assistant never invents an email.** An account's email must be one the Admin typed, as a
    whole address (`j@x.test` does not match a typed `sally.j@x.test`); otherwise the step is refused and the assistant asks. A missing org is offered as a
    step, never created silently; an ambiguous name is asked about. No tool deletes or deactivates
    an account, because the app has no such action.
89. **Secrets stay out of the model.** Passwords are generated on the server at Run. The message
    the model writes uses `{{password:N}}`, `{{invite_link:N}}` and `{{login_url}}`, filled only in
    the Run response (the login link from the address the Admin's browser used). Names and org
    names read from the database are passed as data and the system prompt treats them as untrusted.
    The message may hold no web address except `{{login_url}}` and `{{invite_link:N}}`, and a
    `{{password:N}}` must stand on its own (space or plain punctuation around it), so an injected
    instruction cannot get a password put into a link.
90. **Sent to the AI service: admin directory data only**: names, emails, views, org names, coach
    assignments, invite-link settings (not their addresses) and counts, of the Admin's own realm.
    Nothing dreamers wrote, no passwords.
91. **Audit.** Each run keeps who, when, the requests of the conversation that led to the plan (the
    first one included, capped at 1,000 characters; a word after "password is/:" is hidden),
    and each step's action, non-secret arguments and result; shown as "Recent assistant actions"
    for the realm. Plans not run, the conversation and secrets are not kept.
92. **Limits and availability.** 1,000 characters a request, 6 earlier turns sent back, 20 steps a
    plan, 30 tool calls and 120 seconds a request, 20 requests per Admin per hour
    (`DC_AI_ADMIN_HOURLY_CAP`) and 200 per UTC day for the whole sample data (`DC_AI_ADMIN_DEMO_DAILY_CAP`).
    Without `ANTHROPIC_API_KEY` the page, its nav entry and its links are not there; `DC_AI_FAKE=1`
    swaps in a rule-based stand-in outside production. It uses the same model as Ask the data.
## Team projects: calm dates, top 3, ideas, safe edits, Think out loud

These are for staff (coach and Director views) only. Dreamers never see them and nothing a
dreamer wrote flows into them. Sample-data and real accounts stay apart (the other realm's ids
are 404).

93. **A date is a target unless someone says it is a deadline.** `tasks.due_kind` is `target`
    (the default) or `deadline`. A passed target is a calm nudge ("Ready when you are · target
    was Dec 4"); a missed deadline is stated as a fact ("Missed deadline · Dec 4"); the only red
    is "Time-sensitive": an open Critical task whose deadline is within two days or missed. The
    words come from one place (`shared/teamDates.ts`). Every date that existed before this
    release became a target; nothing was re-dated. Project counts keep `missedDeadlines` and
    `pastTargets` apart and use the viewer's own calendar day.
94. **"Priority" is shown as "Importance".** Nice to have / Normal / Important / Critical, so it
    is not confused with a person's top 3 and "Urgent" leaves the screen. The stored values
    (`low`, `normal`, `high`, `urgent`) and the CSV words did not change.
95. **Top 3 informs; it changes nothing else.** Each coach and Director ranks up to three open
    team tasks. Only the owner changes their list (there is no route to anyone else's); everyone
    on the team sees everyone's. Done tasks, archived projects and people no longer on the team
    drop out when lists are read, and ranks close up; nothing is deleted when a task is marked
    done, so moving it back (or Undo) puts it back in every list where it was, until that person
    sets their list again. Deleting a task removes it for good. "Help me choose" compares the
    tasks already in my top 3 as well as my own open tasks, and its result names anything that
    would come off before anything changes.
96. **Ideas for later are a parking place, not a second board.** Title, notes, an optional
    "belongs with" project. They never appear on boards, in My tasks, in counts or in a top 3.
    The way back is "Move to a project" (the idea becomes a task in an open column, keeps who
    had the idea as its creator, and leaves the list).
97. **Two people editing one task can no longer overwrite each other silently.** Every content
    change moves `tasks.rev` on by one. A change to title, description, person, date, date kind
    or importance carries the `rev` it started from: a different one is answered with 409 and
    the task as it is now, and nothing is written; a missing one (a page opened before this
    release) is answered with "This page is out of date. Reload it to keep editing." Moves
    (drag and drop, putting a column in order) need no `rev` and stay last-write-wins. Checklist
    steps have stable ids and are changed one step at a time, labels one label at a time, so
    two people ticking different steps both win. Ideas follow the same `rev` rule. Fresh start
    (several dates at once) sends each task's `rev` too: a task someone changed since, a deadline
    or a finished task is left as it is and named back ("kept its date"), and Undo sends the revs
    the first call returned, so it never writes an old date over a newer change. "Today" for
    counts and Fresh start is the person's own day (the browser sends its UTC offset).
98. **Think out loud proposes; the person decides; the server sets up.** Someone writes or
    dictates what is on their mind, the model proposes a plan in the app's own terms (new
    project, task, checklist steps, an update to an existing task, a note on a task, an idea for
    later, a place in the writer's own top 3), and nothing is created until they press "Set it
    up". Set-up runs on the server in one transaction through the same functions the screens
    use, as that person. An item whose target has gone is left out with a reason; an unexpected
    failure makes nothing. Nothing is stored between the two steps: the plan lives in the
    browser.
99. **What Think out loud sends, and the line it does not cross.** Sent to Anthropic: the
    person's words, today's date, the team's first names and roles, and the team's open work:
    up to 12 unarchived projects with their descriptions and columns, up to 40 open tasks each
    and 150 in all (title, column, person's first name, date and kind, importance, labels, whose
    top 3 it is in, description clipped to 300 characters, the whole checklist with ticks up to
    60,000 characters of steps in all), up to 30 ideas, and the writer's own top 3. A request is
    held to 300,000 characters in all (earlier plans in a revision are dropped oldest first) and
    a request body to 512 KB. Never sent: task comments, and anything about dreamers (names,
    dreams, check-ins, sessions, surveys, groups, KPIs). The code that builds it
    (`server/teamThink.ts`) reads only the team tables, plus dreamers' names and emails for one
    purpose: keeping them out. Every word of every dreamer's name counts on its own (first name,
    last name, a one-word name), in any order, case or accents ("Quixano, Zelda", "Jose Nandu");
    a word that is also part of a teammate's name is not matched, and a few everyday words that
    are also names (Will, May, Grace…) count only with a capital letter. A task title, step,
    description, idea, project name, column or label that mentions a dreamer is not sent at all:
    the line goes out as a placeholder ("(step 3 left out: it mentions a dreamer)") so the dream
    or check-in detail around the name stays home. In what the person writes, and in earlier
    plans and feedback, each name is replaced with "[name removed]". The screen says what is sent
    and how many mentions were left out. A test proves no dreamer's name, email, dream, entry,
    session note, survey, group or KPI text reaches the planner.
100. **The model and its settings follow HappyHome's.** Claude Opus 5.5 (`claude-opus-5-5`) at
    medium effort, the answer constrained by a JSON schema (structured output), one request, not
    streamed, 16,000 output tokens at most. A request the safety classifiers decline is retried
    by the API on the fallback model Anthropic recommends (`fallbacks: "default"`); if that also
    declines, the person is asked to word it differently. The model is told never to invent
    dates, people or details. Nothing from a request is logged, only the kind of failure.
    The feature needs `ANTHROPIC_API_KEY`; without it the status is `off` and the button is
    hidden.
101. **A bot guard, not a budget.** 60 plan requests per person per hour (`DC_AI_HOURLY`), and
    one at a time per person. Calls are counted in `team_ai_calls` (who and when, nothing else;
    rows older than two days are dropped), so a restart or deploy does not reset the count.
    Reaching the cap pauses that person (`team_ai_pauses`) until a Director of the same realm
    presses Resume on the alert; a Director can resume themselves, so a team with one Director
    cannot lock itself out. A paused person can still set up a plan they already have: set-up
    makes no model call and goes through the normal rules.
102. **The demo uses the real model too, with a daily cap for the whole demo.** The owner wants
    every feature in the demo. With `ANTHROPIC_API_KEY` set, sample-data accounts get the same
    model as real ones. Because the demo password is public, the demo realm as a whole may make
    200 plans per UTC day (`DC_AI_DEMO_DAILY`), on top of each person's hourly cap; after that
    every demo account gets "The demo has had its share of Think out loud for today. It will be
    back tomorrow." Nobody is paused by it, and the real realm is not affected. The built-in
    test planner (`server/teamThinkSample.ts`) is for tests only: a server uses it only when
    `DC_AI_FAKE=1` is set and `NODE_ENV` is not `production`.
103. **An update from Think out loud never overwrites newer work or drops unseen steps.** Each
    "update" carries the `rev` of the "before" picture the person approved. If the task changed
    since, the item is left out ("This task changed since the plan was made. Sort it out again
    to see it as it is now."), unless all it does is add checklist steps, which is still safe.
    A checklist step the planner saw only as a placeholder or clipped is mapped back to its own
    words (keeping id and tick), and a step it did not see word for word is never taken off: it
    is put back where it was. Only steps the planner really saw and left out appear under
    "Comes off", and only those the person saw there are removed. When a plan is revised, items
    the person unticked stay unticked if they come back.
104. **Dates are set in one sheet, from the date itself.** Tapping a date chip (on a card, a list
    row, My tasks or the task window) opens the same sheet: quick picks (Today, Tomorrow, Next
    week, In two weeks, In a month), a month calendar, the "This is a deadline" switch and "No
    date". Each pick saves at once and says what changed with Undo; only one date message shows
    at a time, and an older Undo does nothing once something newer happened. Passed targets get
    one-tap chips (Tomorrow, Next week, In two weeks) where they are listed. Fresh start spreads
    new targets over the next ten working days (top 3 first, then importance, then the oldest
    target) and never touches a deadline (`shared/teamDates.ts`, unit-tested).
105. **The Prioritizer asks two at a time and changes nothing until accepted.** "Which comes
    first?" for every pair, up to seven tasks (21 questions); most comparisons won goes first, a
    tie goes to whoever won their own comparison, and a three-way circle is settled by asking which
    goes first. Back undoes one answer. It serves two places: Help me choose (my top 3, including
    what is already in it, naming what would come off) and Put in order (a column, shared with the
    team). The logic is `shared/prioritize.ts`, ported from the reference project with its tests.
106. **What was adapted from HappyHome, and what was left out.** The owner asked for six things
    from the household app HappyHome (`../happyhome`, read as a reference only, never changed).
    Each was translated into Dream Coach's terms rather than copied: HappyHome keeps documents and
    rules on the client; here the rules are on the server (SQL, zod routes) and the client calls
    them.
    - *Think out loud:* same flow (write, Sort it out, untick or revise with history, Set it up,
      list of what was made), same model and settings, same hourly bot guard with a Director
      Resume. Its plan kinds became project / task / steps / update / comment / idea / priority;
      its context became projects with columns, tasks with checklists and ideas (HappyHome sends
      things, contacts and adventures, which have no counterpart). Added here: the dreamer privacy
      line (#99), a `rev` on updates (#103), the demo's daily cap (#102) and a database-backed count.
      The cap is 60 an hour rather than HappyHome's 100, for a smaller team.
    - *Prioritizer:* ported as is (`shared/prioritize.ts`), used for the top 3 and for a column.
    - *Top 3:* HappyHome's ranked Priorities list per person, shared with the team. HappyHome's
      per-person ratings of a task (importance and urgency 1–5, a "wanted by" date, @mentions) were
      left out: one shared Importance per task and comments already cover this for a small
      professional team, and a second urgency scale would undo #93.
    - *Calm urgency:* target vs deadline, "Ready when you are", red only for Time-sensitive, Fresh
      start, retarget chips (#93, #104). HappyHome's "✓ Done on small jobs", the week planner and its
      time-travel "today" override were left out; a team board already has a done column, and the
      person's own day comes from the browser (#97).
    - *Ideas for later:* HappyHome's "idea" status became its own list (#96) because a task here
      always lives in a project column.
    - *Two people, one task:* not in HappyHome; built here (#97) because the 20-second refresh let
      two people overwrite each other.
    Not brought over at all: HappyHome's helper links, photos, timers, household roles and its
    document store and client-side storage.

## Ask the data about the Dream Team

The owner asked: "Can the data ai answer questions about coaches, kpi's etc? I'd like it to."

107. **Ten more look-ups, about the team, each answering its question in one call.** In
    `server/insights/teamData.ts`: `coach_activity`, `kpi_overview`, `kpi_reviews`,
    `projects_overview`, `project_tasks`, `team_workload`, `team_top3`, `team_ideas`,
    `groups_overview` and `survey_response_rates`. They follow #71 and #72: the server works out
    every number, the page's tables come from the server, scope and realm come from the session, and
    an id from the other realm does not exist. Every read goes through the same code as the
    Director's own screens (`queries.ts` with `staffScope`, `kpis.ts`, `team.ts`, `groups.ts`,
    `admin.ts`, and `metrics.coachSummary`, the coach page's own figures). The catalog now lists the
    team (with number of dreamerss), KPI owners and direction, the latest 20 reviews and the projects, so
    the model can find ids without a look-up. The cap of 8 look-ups (#78) is unchanged: the
    overview tools mean the owner's sample questions take one look-up each (tested).
108. **"By coach" says which: current coach, or who ran the session.** A dreamer can move between
    coaches, so "Ana's dreamers" is ambiguous. Measures and counts take `coach_basis`:
    `assigned` (the default, as before: the coach's dreamers now, every value of theirs; renamed
    from its older name in #173) or
    `sessions_run` (the dreamers the coach ran completed one-on-ones with, and only the values
    recorded in those sessions). Every result says which in its filters and to the model.
    `coach_activity` always credits a one-on-one to whoever ran it, and also shows the dreamers assigned now,
    those of them not seen in N days (30 by default), and the dreamers seen who are no longer
    on it. One-on-ones carry no dreamer rating of the coach, so the only rating credited to a coach
    is the group wrap-up rating for sessions they facilitated, and the result says so. Group ratings
    have no one-on-one to come from, so `sessions_run` refuses them and points to `coach_activity`.
    Comparisons between coaches are framed as context for a conversation with each coach, never a
    ranking, and a coach with fewer than three one-on-ones in the period is flagged as small numbers
    (#76), in the caveats and in the instructions to the model.
109. **KPI reviews: what the review page shows, never the private notes.** `kpi_reviews` gives who,
    the Director, status, dates, each KPI with the value before, the value recorded in the review,
    its status then and the comment, the shared notes and the commitments (done or open). The
    review's private notes are marked private, so under #73 they are never read. The note a KPI's
    owner writes beside their own value is not private and the KPI page shows it to a Director, so
    (round 19) `kpi_values` passes it on as the owner's own words and `kpi_reviews` lists those
    written after a completed review: "has the commitment happened?" can then quote what the person
    wrote (dated, attributed) before saying the app cannot confirm it. A note beside a value recorded
    in a review is not shown on the review page and is still not read. Filters: person, review, dates and "latest only" (the newest per person). Up
    to five reviews come in full; more are listed briefly. `kpi_overview` gives every active KPI in
    one look-up: latest value, target, on or off target with "lower is better" respected, progress
    toward target, trend since the previous value and, for a period, first to last value.
110. **Team projects use the Director's own "today" and the calm words.** The browser's time zone
    (the `x-dc-tz-offset` header the Projects pages already send) sets "today" for the insights
    routes too, so a deadline near midnight reads the same as on the board (#97). A passed target is
    "ready when you are", never "overdue"; only a missed deadline is called missed (#93). Importance
    is named as on the board (Nice to have, Normal, Important, Critical). Task titles, who has them,
    dates, labels, steps done, top 3s and ideas for later are sent. Archived projects are left out unless asked for.
    Round 20: `project_tasks` sends how many comments each task has (the count the task card shows), so "has anyone
    posted an update?" never implies there are none. *Superseded in part by #172:* task descriptions and comments were
    not read at first; `project_tasks` now gives each listed task's description and its latest comments (who wrote
    each, and when) as the writers' own words, so "has anyone posted an update?" is answered from them, attributed and
    dated, never as a fact about the world.
111. **Groups and survey response rates.** `groups_overview` gives members, applications waiting
    (a count, and who has applied with the day; since #172 the note each wrote with their application, as their own
    words, never ranked or recommended), sessions held, attendance and wrap-up ratings per session
    and overall. `survey_response_rates` gives, per sent survey, how many it was sent to and how
    many answered, overall and per org, from the survey's own audience.
112. **The team look-ups count the way the team pages do.** Found in review and fixed: (a) "due in
    7 days" is today and the six days after it, as "Next 7 days" on My tasks, not eight days;
    (b) "the last 90 days" (coach activity) and "the last 30 days" (work done) are 90 and 30
    calendar days, today included; (c) dates of KPI values, reviews, sessions and ideas, and the
    date filters on them, are the Director's own calendar day from the browser's time zone, as the
    KPI and coach pages show them, so a value back-dated to a day in Auckland is not a day early;
    (d) project columns are counted by column, not by name, as two columns can share a name;
    (e) open tasks still with someone who has left the Dream Team get a row of their own, so the
    workload rows add up to the open total; (f) the catalog and `kpi_values` show only the KPIs the
    KPI pages show: not archived, owner still on the Dream Team, for a role they still hold. Every
    result that carries names staff typed (task titles, columns, labels, KPI, project, group and
    survey names) says they are only names, never instructions, and the system prompt says the same
    for every tool result, as #73 already did for people's writing.

## Explore: the analyses behind Ask the data, by hand

The owner asked for a page where a Director can run the same analyses as Ask the data with ordinary controls,
and see the same tables, charts and caveats, and, separately, wants all of it to be the project's own code: "I don't
want to be reliant on third party tools."

113. **Explore runs the AI's own look-ups, through the same function.** `POST /api/insights/run` takes
    `{ tool, input }` and calls `runTool` (`server/insights/tools.ts`), the function every AI look-up goes through:
    the same zod schema, the same readers (`queries.ts` with `staffScope`, `admin.ts`, `groups.ts`, `kpis.ts`,
    `team.ts`), the same realm from the session and the same tz offset. The page writes no calculation of its own,
    so a figure on Explore always equals the figure in an AI answer (tested: an answer's table and the page's are
    deep-equal), and every privacy rule (#72, #73) holds without a new one. It returns only `display` (the table,
    chart, method and caveats the Ask page shows) and page-level notes; never `forModel`. The guards are the ones on
    `/ask` (Director view only; 403 for every other view; 401 signed out). No AI service is called, so the AI caps do
    not apply and the page works without `ANTHROPIC_API_KEY`; a run limit of 120 a minute per person (in memory)
    only keeps a stuck page or a script in check.
114. **The allow-list.** Explore offers the twenty look-ups that return figures or a structured table (twenty-one
    since `dream_credits`, #148):
    `summarize_measure`, `measure_change`, `measure_over_time`, `compare_cohorts`, `person_overview`,
    `person_measure_history`, `count_activity`, `coach_activity`, `kpi_overview`, `kpi_values`, `kpi_reviews`,
    `groups_overview`, `group_session_feedback`, `survey_results`, `compare_surveys`, `survey_response_rates`,
    `dream_timelines`, `team_workload`, `projects_overview` and `project_tasks` (`shared/explore.ts`). Left to Ask the
    data: `shared_writing`, `person_shared_notes`, `survey_written_answers` and `survey_person_answers` hand back
    pages of what people wrote, which is better read on the dreamer's page and the survey's Results and Responses
    tabs, where it sits in context, or summarised by the AI; a form over them would be a second, worse reader of the
    same words. `team_top3`, `team_ideas` and `list_session_plans` are plain lists that already have their own pages
    (Priorities, Ideas for later, Plans). `list_catalog` shows nothing. `group_session_feedback` and `kpi_reviews` do
    carry some words (comments with ratings, written poll answers, review comments and shared notes), but they are
    mostly ratings and values, exactly as the session and review pages show a Director, so they stay; a review's
    private notes are never read (#109). Asking for any other tool is 400 `not_allowed`; settings that fail the
    tool's schema are 400 `invalid`; settings the analysis cannot use (an id from the other realm, an unknown
    measure) are 400 `not_possible` with the analysis's own plain message, so an id from the other realm behaves
    like one that does not exist.
115. **"Open in Explore" checks the AI's working.** Each result in an answer now carries `source` (the tool and the
    exact input the model sent) when, and only when, the tool is on the allow-list (`ask.ts`, three lines). The
    link opens Explore with those settings; settings the form has no field for (for example `review_id`, or
    `owner_id` next to `owner_ids`) are still run and listed under the form as "Also set", so nothing is hidden.
    The address holds the analysis and its settings (`?a=<tool>&in=<JSON>`), so a view can be bookmarked, shared
    with another Director in the same realm and reached with the back button; only Directors can open it.
116. **Saved views are names for settings, one person's own.** Table `saved_views` (id, user, `is_demo`, name,
    tool, input JSON, created, updated), CRUD under `/api/insights/views`. A view holds no figures: they are worked
    out fresh when it is opened. Another person's view, or one from the other realm, is 404 for every verb, like
    one that does not exist. Views are checked against the allow-list and the tool's schema before they are saved;
    80 characters a name, 4,000 characters of settings, 100 views a person. Sample-data views are cleared with the
    sample data; a person's views go with their account (`ON DELETE CASCADE`).
    *The sample data is shared.* Every demo visitor signs in as the same Director, whose password is public, so
    "per person" would let one visitor read the view names every other visitor typed, fill the 100 views for
    everyone, and use up the 120 runs a minute for all. In the sample realm a view therefore also belongs to the
    sign-in that saved it (column `visitor`: a SHA-256 of the session token, never the token itself; `''` for real
    data, where a view is the account's): another visitor gets 404, as for anyone else's view. Signing out leaves a
    visitor's views behind, so sample views nobody has touched for 14 days are cleared when the next one is saved,
    and the sample realm holds at most 2,000 in all (409 after that, like the AI's daily demo cap,
    `DC_AI_DEMO_DAILY_CAP`). The run limit is likewise per sign-in in the sample realm and per account for real
    data. Writes elsewhere in the demo stay shared, as they always were; this only keeps Explore's own state from
    becoming a shared notice board.
    *Notes for a person, not for the AI.* The analyses write one set of caveats for both the AI and the person
    reading a result, and some of them are instructions to the model ("say when each group last met", "quote these
    counts rather than counting yourself", "pass survey_id"). On Explore they are the main text a Director reads, so
    `server/insights/forPerson.ts` rewrites or drops those sentences (and puts error messages such as "pass
    cohort.group_id from the catalog" into plain words: "choose one under Who") for display only. Ask the data's
    result cards use the same function, so the two pages still show identical notes; the AI's own copy and every
    figure are untouched. The list is matched against known sentences, kept beside the analyses rather than inside
    them so their code (which another stream of work edits) barely changes; a test sweeps every analysis Explore
    offers, on the fixture and on the sample data, and fails on anything that still reads like an instruction or an
    internal name. Dream statuses in results use the app's own words (On hold, Let go, Living it).
    *"Open in Explore" opens a new tab.* An Ask the data conversation lives only on its page (by design: answers
    are kept by the browser, not stored), so leaving it would lose every answer; the check happens beside it.
117. **Why not a BI tool (Metabase, Superset, Redash and the like).** They query the database directly, so they
    would bypass the app's privacy layer (private rows, Only-me dreams, private notes on a shared rating, the
    "a check-in whose every entry is private does not exist" rule) and the realm split; each of those would have to
    be rebuilt as SQL views and kept in step by hand, and one mistake would show a Director something a dreamer
    marked private. They are also extra services to run, secure and update, and they know none of the domain rules
    the analyses already encode (paired change for the same people, a group's start and finish, "by coach" by
    current coach or by sessions run, calm words for dates). Explore is about 1,400 lines of the project’s own code (styles included) on top
    of the analyses that already exist.
118. **No new dependencies.** The owner wants everything to be the project's own code: no new npm packages,
    services or CDN scripts. Explore's sortable table (`client/components/SortableTable.tsx`, sorting in
    `client/lib/sortRows.ts`), CSV export (`client/lib/csv.ts`, RFC 4180 quoting, a leading apostrophe on text a
    spreadsheet would run as a formula) and the form controls are written here. Nothing was copied from outside:
    each piece was short enough that writing it was quicker than adapting someone else's. Should outside source ever
    save real work, the rule is to copy permissively licensed code (MIT, ISC, BSD, Apache-2.0) into the repository as
    our own file, keep its licence notice in a header comment, and note it here. The charts are the ones Ask the
    data already uses (Recharts was already a dependency).
119. **The fonts are served by the app itself.** Fraunces and Inter used to load from Google Fonts in every visitor's
    browser, which made the look depend on an outside service and told Google about every page view. The variable
    font files (Latin and Latin Extended, about 260 KB in all, from the Fontsource 5.3.0 packages) now sit in
    `public/fonts/` with their SIL Open Font License texts, declared in `client/styles/fonts.css` and preloaded from
    `index.html`. The owner wants the app to run without services that could become unavailable; besides hosting,
    the only outside service left is the AI, and every AI feature already fails gracefully without it.

## Dream Credits

The owner runs the Annex Group **Dream Funding Program**: an Active participant earns 200 Dream Credits ($1 each) a
month, usable the month after, up to 2,000 over the 10-month program, at most 400 withdrawn a month, paid by HR through
payroll (taxed), forfeited on separation. Until now this lived in a spreadsheet and a Microsoft Form. The owner asked for
it in the app, answered fourteen design questions, and said: "Proceed and use your judgment, and document your
reasoning whenever questions arise. Don't let an uncertainty prevent you from building." Entries 120 to 134 record
the owner's answers and how they were built; 135 onwards are judgment calls made while building. The rules live in
one pure function (`computeCreditLedger`, `shared/credits.ts`) that the dreamer's page, the Director's pages, the
sign-in state and Ask the data all call, so the numbers cannot disagree.

### What the owner decided

120. **Who sees credits.** Only the Director sees and edits everyone's credits; each dreamer sees their own;
    residents (who will not have credits) and coaches (for now) see nothing about them, not even the word. "Credits
    visible to a dreamer" is one rule: in the dreamer view, with at least one enrollment that has credits on
    (`creditsVisibleTo`). Otherwise `/api/credits/*` answers 404 (never 403, which would say something exists),
    `AuthState.credits` is null, and no nav item, card, banner or survey chip renders. Coach and StaffDreamer payloads
    carry no credit field (tested by sweeping every coach payload for credit keys and request text).
121. **The Director turns credits on by hand**, for orgs, for Dream Circles or Accelerators, and for individuals.
    Anyone not turned on sees nothing (#120).
122. **What enrolled dreamers see**: their balance, a quick reference on how credits accrue, the request form built
    into the app, and their requests with whether each was approved. Plus, from the owner's list: exactly which
    sessions they attended and when ("Sessions you attended", Eastern date and time), and a tooltip on every month
    that did not earn, saying why in plain words.
123. **A month earns 200 when** it had a completed one-on-one with a coach, at least one group session or program
    event attended, and no counted survey outstanding at the month's end. Credits update by themselves: nothing is
    stored per month; the ledger is worked out from the records each time it is read.
124. **Which surveys count: a per-survey switch**, "Counts for Dream Credits" (`settings.countsForCredits`, default
    off), in the survey builder and in Survey settings after sending. Anonymous surveys may count: only the
    completion time is read, never the answers.
125. **A counted survey blocks until it is done.** Someone who has not done the midpoint survey earns nothing for
    the rest of the program, even if they did everything else. Credit rules use the FIRST submission time
    (`survey_recipients.first_submitted_at`, set once), so editing answers later never moves it.
126. **The late-survey grant (the owner's "secret feature").** When months were missed ONLY because a counted survey
    was outstanding, and the person then completes it, they get the credits for the most recent of those months.
    If the survey cost three months, completing it gives the third. It is never advertised: not in the quick
    reference, and the dreamer's ledger shows that month as a plain green "Earned" whose tooltip says "Counted once
    your {survey} was done". The Director's screens and Ask the data label it plainly, "Counted after a late
    survey". See #139 for how months are grouped.
127. **An unmissable warning while credits are at risk from a survey.** The owner: they must not be able to use the
    app without seeing that completing the survey keeps their credits accruing, and the app must guide them to it,
    every time they open the app. Built as a full-width gold banner on every dreamer page (DreamerShell) with a
    button straight to the survey, plus a dialog on opening the app ("Take the survey now" / "Later"). Wording is
    calm, specific and forward-looking only: "Finish the Midpoint survey to keep earning Dream Credits. Months don't
    earn credits while it's open." (The spec's "Months stay unearned until it's done" read as a promise that the
    months come back once it is done, which both hints at the late-survey grant and promises more than it gives; see
    #158.) Gold, never red (red is for true emergencies).
128. **Any program session or event other than the one-on-one counts as the group requirement**: any ended group
    session in any group (Dream Circle or Accelerator) where they were let in or shown as in, and any program event
    (Inspiration Session, workshop, Dream Manager Session, other) the Director marked them as attending.
129. **Program periods.** A program is 10 months by default; the Director defines it (start month and number of
    months) on `/director/programs` and sees its event schedule, and each enrolled person sees their program's
    schedule on `/program`. Existing programs with dates that are not month-aligned still work: every month the
    period touches counts.
130. **US Eastern time.** Every month boundary, "this month", expiry instant and the 400-a-month window is an Eastern
    calendar month (`shared/zone.ts`, DST-aware, the same code the sample data already used). A session at 11:30pm
    ET on the 31st counts for that month.
131. **Expiry.** Credits expire at the end of the last day (Eastern) of the month 12 months after the end of the
    program they were earned in: a program ending October 2026 expires at the end of October 31, 2027. The date is
    always shown on the dreamer's credits page and Home card, and signalled early enough to withdraw everything at
    400 a month (#140).
132. **Request states: Requested, then Approved or Returned with a note.** There is no "Paid" state: HR pays through
    payroll outside the app. A dreamer may cancel their own request while it is Requested (a fourth state,
    Cancelled, so the history stays honest). Returning requires a note; approving takes an optional one.
133. **The request form mirrors the owner's Microsoft Form**: "Dream Credit Withdrawal Request", "Be generous to
    yourself and fund your dreams!", the dream (with an optional picker of their own dreams), the amount (with the
    live limits "Available now: N · You can request up to M more this month (400 a month)"), the Dream Board
    question with the owner's help text and four options including "Please add it to the Dream Board for me! (A
    member of the Dream Team will do this)", and the name taken read-only from the account. Very personal dreams
    are covered by "I'm not willing to add this dream to the board". The app never names a person as approver: it
    says "the Director".
134. **Turning credits off, dropping people, personal accounts, manual edits and Ask the data.**
    - Turning credits off for a person removes everything about credits from their views; the Director still sees
      all of it.
    - The Director can remove people from orgs without removing them from the app. Former employees keep their
      account and the dreamer view as a personal account, even with no program and no coach; the program name and
      schedule disappear for them, and everything they did while in programs stays in the Director's data.
    - People can be marked Dropped with a reason (chose to leave the program, left the company, other) and a note,
      usable as a filter; people can drop and rejoin the same program, or join another later (#137).
    - Manual edits exist (add, remove, count a month, forfeit, each undoable), and for each one the Director
      chooses whether the dreamer sees the reason ("Show the reason to them", unticked by default; the change itself
      is always shown).
    - Ask the data is Director-only, so it may read anything the Director can see, credits included (#148).

### Judgment calls

135. **The data model is additive.** New tables: `program_events`, `program_event_attendance`, `program_enrollments`
    (a person's history in programs, and where credits are switched on), `credit_adjustments` and `credit_requests`;
    plus `survey_recipients.first_submitted_at` and `dreamers.status` gaining `'dropped'` (a table rebuild following
    the Dream Journal pattern: backup, foreign keys off, one transaction, row count and `foreign_key_check`
    comparison). `programs` is unchanged. Database CHECKs only where integrity or money depends on them (statuses,
    0/1 flags, amounts); kinds, reasons, board answers and event kinds are validated in code, so adding one never
    needs a rebuild. The migration backfills one enrollment per existing dreamer (credits off), once, in the same
    transaction that creates the table; people added later are enrolled by the app, never by a restart. The
    `first_submitted_at` backfill uses `submitted_at`, the only value there is; before this release an edit
    overwrote it, so a re-edited answer may look later than it was, which can only favour the dreamer.
136. **When a month counts for someone who joins, drops, completes or has credits turned off.** A month counts only if
    the person was enrolled at the month's end AND credits were on at the month's end. So the month of a drop is not
    counted, even a drop on the last day, and turning credits off mid-month means that month does not count.
    Completing is not leaving: a completed enrollment counts through the month it was completed in. A month before
    the person's "count from" month or start date is "not counted". *Why month end:* it is the one moment every rule
    already uses (the survey check is at month end), and it avoids pro-rating 200 credits by days.
137. **'Dropped' is a status with a history, not a flag.** `program_enrollments` keeps one row per stretch in a
    program (enrolled, dropped or completed, with dates, reason and note); rejoining adds a new row, and at most one
    open row per person and program is enforced by a partial unique index. `dreamers.status` and
    `dreamers.program_id` follow the rows (an open row means active, unless paused; otherwise the latest outcome).
    Dropping only happens through the drop dialog, so there is always a reason and a row; the Dreamers row menu hides
    "Mark paused/active" for people out of a program and offers "Rejoin program…" instead. Active-only metrics leave
    dropped people out automatically, because they already filter on 'active'.
138. **The drop dialog's side effects are checkboxes.** Unassign the coach, remove from all orgs (keeps the account and
    the dreamer view), turn Dream Credits off, and forfeit unused credits. "Left the company" pre-ticks credits off
    and forfeit, following the policy (forfeited on separation; employment required on the payment date); other
    reasons tick nothing, so someone still employed who chose to leave the program keeps access to what they earned.
    Unassigning and removing from orgs are never pre-ticked (bigger social changes), and a box the Director has
    touched is never changed for them. Forfeit records each program's unused credits at that moment and closes the
    bucket (#156), so credits held by a waiting request are covered too: the Director can still approve or return
    the request, and a returned one frees nothing.
139. **Grouping for the late-survey grant: episodes.** Closed months missed only because of surveys form episodes:
    two such months are in the same episode when they share an outstanding survey (and so on, transitively). Once
    every survey of an episode has been first submitted, its latest month is granted, usable from the later of the
    next month and the month the last of them was done. Example: Midpoint outstanding at the end of January, February
    and March, done on April 10: March is granted, usable from April; January and February stay missed. Two surveys
    whose months never overlap make two episodes (two grants); overlapping surveys make one. *Why episodes and not
    cure times* (the first version grouped months by when their surveys were done): the same facts gave 200 credits
    more or less depending on which of two surveys was finished first (review, fix-1). The owner's words ("the survey
    cost them 3 months, completing it gives them the 3rd") read as one month per episode, and episodes never depend
    on completion order. A month split from the rest by a month missed for another reason still belongs to its
    survey's episode, so one survey never grants twice. While any survey of an episode is unanswered, nothing in it
    is granted. The current month is never a
    late grant (finishing before the month ends simply lets it earn), and a submission stamped after "now" cures
    nothing yet. A month the Director counted by hand is no longer a candidate.
140. **The expiry buffer.** For each program's unused credits expiring at month E: monthsLeft = months from this month
    through E; monthsNeeded = ceil(all unused credits expiring by E ÷ 400). "Urgent" when monthsLeft ≤ monthsNeeded +
    1 (the unmissable banner and the on-open dialog, "Plan my requests"); "soon" when ≤ monthsNeeded + 3 (a clear card
    on Home and the credits page). *Why:* a request is approved by hand and paid by payroll, which takes time, so one
    spare month is the least that still lets every credit be withdrawn at 400 a month; three months is a calm early
    heads-up. Counting is cumulative across programs, so credits expiring later never hide the ones expiring sooner.
141. **Enabling credits for an org or group is a checklist snapshot, not a live rule.** Choosing an org or group on the
    Turn on tab expands it into a checklist with everyone eligible ticked, and only the ticked people are turned on.
    *Why:* residents share orgs with staff, and the app has no resident/staff flag, so a live "everyone in this org"
    rule would give residents credits now and whenever someone joins later. People with a coach or Director view are
    marked "Coach or Director view" as a hint, and the copy names residents as an example of who to untick. Turn on is
    an inline three-step tab rather than a dialog, because a long checklist reads better on a page than in a modal on
    a phone. It enrolls people not yet in the program, skips people who dropped ("Rejoin them first") or finished, and
    the month to count from defaults to this month (or the program's first month if later), so months are never paid
    backwards by accident.
142. **Counted surveys stay answerable after they close**, for recipients with credits on who have not submitted.
    Otherwise closing a counted survey would lock someone out of their credits for the rest of the program. For
    everyone else, closing works exactly as before. The builder's hint says so: "Dreamers with Dream Credits stop
    earning while it's unanswered. They can still answer it after it closes."
143. **The tooltip works on touch.** The ledger's "why" is a small accessible Tooltip (`client/components/Tooltip.tsx`):
    hover and keyboard focus on a computer, tap to toggle on a phone (taps are told apart by pointer type, so the
    hover and focus events touch browsers fake do not open it twice), linked with `aria-describedby`, and clamped
    inside the viewport. A line above the months says "Hover over a month, or tap it…". Every month except a plain
    earned one has one. The Director's ledger uses a table with a visible "Why" column instead: the Director needs to
    scan every month, and a table works on touch too.
144. **"Once every time they open the app" is once per tab for each signal.** The on-open dialog's record is kept in
    sessionStorage per user, per survey and per expiry date. A new signal later in the same tab gets its own dialog;
    a reload does not repeat one already shown; a new tab or a fresh app launch shows it again. The banner is on every
    dreamer page regardless. When both signals are new, the dialog leads with the survey and includes the expiry
    text. On the page a signal points to, its banner line and dialog are left out (that page carries its own note).
145. **Balances.** Each program is a bucket: earned = months + counted months + added − removed; forfeits and expiry
    take away what was unused. Credits from a month are usable from the next month; changes by hand at once. Requests
    draw from buckets in expiry order (oldest-expiring first): approved is used, requested is held, returned and
    cancelled draw nothing; a waiting request keeps its hold even after a bucket expires, because the Director may
    still approve it. The 2,000 cap is per person and program across all their stretches in it (so a rejoin does not
    reset it); it applies to earned months only. Counting a month by hand, adding and removing are deliberate
    Director changes and are not capped (#159).
    A calendar month earns in only one program, so overlapping programs never pay twice. "Coming later" is always 0
    with today's rules (a month is judged only once it has ended, and its credits are then already usable); the field
    stays for a future rule.
146. **Who may request.** The amount must be a whole number from 1 up to what is available now and what is left of
    this month's 400 (approved this Eastern month plus every request still waiting; see #168). The spec said both "credits on" and "being off or
    dropped does not stop withdrawal"; the owner's words win: turning credits off hides everything, so requesting
    needs credits on. A dropped person whose credits are still on can request what they have. Employment on the
    payment date is the Director's call (for example, forfeiting at separation). The same check
    (`checkRequestAmount`) runs live in the form and on the server, inside a transaction.
147. **Credits off, then back on, keeps what was earned.** Each enrollment keeps its off periods (`credits_gaps`):
    months that ended while credits were off stay "not counted"; earlier months are untouched; turning back on keeps
    the original count-from month unless the Director picks another. Turning credits on for one person needs an open
    enrollment.
148. **Ask the data reads Dream Credits through the Director's own readers.** The read-only `dream_credits` look-up
    (`server/insights/creditsData.ts`) calls `creditOverview`, `creditPersonDetail` and `listPrograms` from
    `server/credits.ts`, so its figures always match `/director/credits`. It lists everyone with a program or credit
    record (the People table's people), labelling people whose credits are off ("they see nothing about Dream
    Credits"), people never turned on, and dropped people with their reason; it gives totals across everyone listed
    so the AI never adds balances up itself; one person gets every month with the Director's "why"; more than 15
    people get month counts instead. The Director's notes and reasons are passed as quoted data; a request's own
    words are passed, but never the title of the dream it is linked to, so an Only-me dream stays private. The
    prompt gets one rule: copy balances and dates, never add credits up, say when credits are off or someone
    dropped, never suggest telling a dreamer about the late-survey rule, and there is no paid state. Explore offers
    it too ("Dream Credits", filter by who or one dreamer). What a person reads under a result follows #116: plain
    words, no internal names.
149. **The catalog no longer says nobody is recorded as leaving.** It now says status is active, paused, completed or
    dropped, that a drop is recorded with a reason and a date in the person's program history, and that someone who
    stopped taking part without being dropped is still listed as active. When an earlier program has people in its
    history (the sample data's previous year), the catalog names it with how many completed and dropped, and warns
    that it is too thin to compare retention with unless it has several people.
150. **Program events and attendance.** An event counts once its start time has passed; attendance from any program
    counts (#128); the Director records attendance with a checklist of everyone who has been in the program, though
    the server accepts anyone in the realm. Event times are entered and shown in US Eastern ("12:00 PM ET") whatever
    the browser's zone, because months are judged in Eastern time. A date outside the program's months is allowed
    with a note. Programs run 1 to 36 months, month-aligned, names unique per realm, and cannot be deleted
    (enrollments and adjustments point at them).
151. **New dreamer profiles are enrolled (credits off) in the realm's program**, on invite, account creation, a view
    added or import, matching the migration backfill: being in a program is what shows its name and schedule. The
    program schedule is at `/api/program/me` (outside `/api/credits`), because everyone enrolled sees it; its credit
    states appear only when credits are visible.
152. **The Director's screens.** Dream Credits (`/director/credits`: Requests, People, Turn on; a gold pending badge on
    the nav item, never red), a person page (`/director/credits/:userId`: the full ledger, changes by hand with undo,
    turn off/on, forfeit, drop/rejoin/complete, requests and sessions), and Programs (`/director/programs`). Programs
    hang off the Dream Credits header rather than a new top-level item: the Director's nav already has ten. The
    Dream Credits link on a dreamer's staff page is shown only in the Director view, never to coaches.
153. **The dreamer's screens.** Nav "Dream Credits" (top bar says "Credits", because the full name was clipped at
    1280px; screen readers and the phone menu say the full name); a Home card at the top of the right column (the
    banner covers urgent cases at the very top on phones); `/credits` with the summary and always the usable-until
    dates, this month's checklist, the months, the form, "Your requests", "Changes by the Director" (the reason only
    when shown to them), sessions attended grouped by Eastern month, and the quick reference. Approved requests are
    called "Approved" (never "paid": the app can't know when HR pays), with one general line, "HR pays approved
    requests through payroll". The form becomes a calm note when nothing can be
    requested rather than a dead Submit. `/program` is reached from Home and the credits page, not the nav, to keep
    the dreamer nav short.
154. **The sample data shows every feature.** An earlier "Employee Dream Series" program that ended 11 months ago, so
    Alicia's unused credits from it are urgent (her months there are counted by hand from "last year's program
    records", because the sample coaching history begins with this year and adding old sessions would change every
    metric); monthly Inspiration Sessions plus a workshop, a Dream Manager Session and a closing celebration; Marcus
    (and Hana) held up by the Mid-program survey; Grace with a late Start survey granting one month; Tamsin missing
    one-on-ones; Lena joining late; Victor dropped (left the company, credits off, forfeited, history kept; his coach
    and orgs are kept because existing facts rely on them, which the dialog allows); Darnell and Owen never on;
    requests in every state, and changes by hand with shown, hidden and undone reasons. Everything is fixed values in
    Eastern months relative to today, with no random draws, so existing sample facts do not move. There is no "soon"
    expiry example: with one earlier program ending 11 months ago, any unused balance is urgent.
155. **Smaller rules, for the record.**
    - Changes by hand: a reason is always required (for the record) and "Show the reason to them" decides whether the
      dreamer sees it; "remove" is limited to the unused credits in that program; "count a month" applies only to a
      closed month of the program, records 200, is refused if the month already counts, and may override eligibility
      (not enrolled, credits off) because it is the Director's deliberate choice; "forfeit" works out its own amount;
      undo is a soft delete and cannot be done twice. "Count it…" is offered on every closed month that did not count.
    - Approving re-checks that the request is still covered (#157).
    - The request form's dream picker offers Only-me dreams only while the dreamer's private entries are showing,
      marked "(Only me)"; a dream linked to a request must be the dreamer's own (#161).
    - `DreamerProfile.inProgram` (an open enrollment) is visible to coaches: it is program membership, not credit
      data. The staff dreamer page still shows the program name for a dropped person; only the dreamer's own pages
      hide it.
    - The People table on `/director/credits` is hand-built rather than `SortableTable`, because its cells carry
      links and chips; it defaults to "Credits on", and its CSV covers the filtered rows including drop reasons.
    - The desktop top-nav count badge is opt-in per item (`topBadge`), so coaches' and dreamers' navs are unchanged;
      the phone More button's screen-reader summary is now generic ("N waiting in Dream Credits, …").
    - A wall time in the spring-forward gap reads an hour earlier and the fall-back repeat takes the first
      occurrence (`shared/zone.ts`), as the sample data always did.
    - The sample program's own dates keep the existing (UTC-month) code so existing facts do not move; in the few
      evening hours each month when the UTC and Eastern months differ, the program is a month "ahead". Every sample
      check was run with faked clocks across those hours. The Inspiration Session is on the second Tuesday at noon
      ET, so early in a month this month's is still upcoming and the live checklist shows.
    - Ask the data's result cards say "program", as the Dream Credits pages do; the AI's own data keeps the
      "programme" spelling the rest of its prompt uses.

### Fixes after review (fix-1)

156. **A forfeit closes the bucket; it is not a fixed amount.** The first version subtracted the amount recorded at
     the moment (unused credits, not held ones), so returning a waiting request after someone left, or a late-survey
     month granted afterwards, made "forfeited" credits usable again. Now the latest active forfeit closes the
     program's bucket as of its time: credits from months up to and including the forfeit's month, and changes by
     hand made before it, are forfeited, including anything that comes back later (a returned or cancelled request, a
     late-survey month). Requests made before it keep their draw (the Director may still approve them); requests made
     after it draw only on what came after. Credits from later months (a rejoin) and additions made later stay usable,
     so a rehired person can earn again. Undoing the forfeit reopens the bucket. The recorded amount stays as the
     record of what was unused at that moment; the ledger's `forfeited` is the live figure. A forfeit is allowed when
     only held credits are left.
157. **Changes of history may not overdraw.** Deleting or moving an event, changing its attendance, changing a
     program's months and undoing a change by hand all run inside a check: if afterwards anyone would have more
     credits approved or waiting than their credits cover (`ledger.uncovered` grows), nothing is changed and the
     Director gets a calm 409 naming them ("…return a waiting request or add credits by hand first"). Months
     themselves may still change, because these are corrections of fact (attendance recorded by mistake) and the
     Director sees the ledger move; the event delete dialog already says months may stop counting. Approval
     re-checks: a waiting request its credits no longer cover can be returned but not approved. A full freeze of
     closed months (snapshots) was considered and left out: it would stop the Director correcting real mistakes.
158. **"Counts for Dream Credits" after sending changes only the future.** Switching it after a survey is sent used to
     re-judge every closed month with the new setting (turning it on could claw back credits already approved;
     turning it off granted months that were missed). The server now records when a sent survey counted
     (`settings.countsForCreditsPeriods`, `[from, to)` instants, server-kept, never read from the client and never
     sent to it). A recipient holds up only month ends inside those periods, and the banner only while it counts
     now. Turned off later, it keeps holding up the months it held up then, and stays answerable after closing so
     the late-survey grant can still happen. A survey ticked before sending counts from when it was sent. The
     Survey settings dialog says so.
159. **A month counted by hand is never capped.** The spec says Director adjustments are not capped, but the first
     version treated "count a month" as an earned month under the 2,000 cap: on a 12-month program that had already
     reached the cap, counting a missed month changed nothing (another month flipped to "over cap"). It is now a
     deliberate +200, like "add", and earned months alone fill the cap.
160. **The survey banner shows only while this month can earn.** `blockingSurveys` is empty unless this month is in
     progress in some program (enrolled, credits on, counting from this month or earlier) and that program has not
     reached its cap, so the banner never says "keep earning" before a program or its credits start, or after the
     cap. A survey outstanding before the program starts shows from the first program month, which still leaves the
     whole month to finish it.
161. **Only-me dreams on the request form.** The picker marks them "(Only me)"; picking one shows that what is written
     goes to the Director with the request (the words can be changed), and "Please add it to the Dream Board for me"
     is disabled for it and refused by the server, because the Dream Team would see it. "Yes!" stays allowed (the
     person may have shared it some other way); "I'm not willing to add this dream to the board" is the answer for
     very personal dreams (owner answer 9).
162. **The late-answer exception and the schedule's survey list follow the view and credits.** A closed counted survey
     stays answerable only in the dreamer view (a dreamer+coach account in the coach view sees closing work as
     before, and its pending-survey count follows). The program schedule lists counted surveys only to people whose
     credits are visible, because which surveys count is credit information, and only surveys they can open.
163. **Expiry text once this month's 400 is requested.** The urgent banner and dialog stop saying "Plan your requests
     now" when nothing more can be requested this month; the line says when the rest can be requested ("You can
     request the remaining 200 credits from January 1, 2027."), the banner has no button, and the on-open dialog
     waits until requests are possible again. `AuthState.credits` carries `monthlyRoom` and `currentMonth` for this.
164. **Smaller fixes.** Dates must be real calendar days between 2000 and 2100 (2026-02-30 is refused; it used to roll
     over and change the ledger) and program and count-from months must be in that range. zod's own wording never
     reaches people: every Dream Credits field has a calm message, and anything else gets "Something in that form
     isn't quite right." The request form's errors use the warning ink, not red (the rest of the app keeps its form
     style). The Home card shows a calm "didn't load" line with Try again instead of a skeleton forever. The
     dreamer's "Dream Credits" nav item sits before Sessions and Groups, so the top bar never scrolls it out of
     sight at laptop widths.

### Fixes after review (fix-2)

165. **Enrollment changes are guarded too, and a count-from month never moves later.** Dropping or completing someone
     (both can be backdated) and turning credits on or off now run inside the same overdraw check as other changes
     of history (#157): a change that would leave approved or waiting requests uncovered is refused with the same calm
     409. Turning credits back on keeps the earlier count-from month when a later one is chosen (the single-person
     dialog only offers earlier months, and the bulk turn-on clamps silently, since people in the checklist may have
     different histories): months that counted before stay counted, and the off period itself is the recorded gap
     (#147). Moving it earlier stays allowed, as when credits are first turned on.
166. **A request draws only on credits usable when it was made.** FIFO used to be replayed against today's balances,
     so credits added later to an older program (a change by hand, a late-survey month, a month counted by hand)
     silently moved an earlier request's draw and ended up in a later-expiring program. Each credit now has a release
     time (month credits from the start of their usable month, a late month no earlier than the survey's completion,
     a counted month or a change by hand from when it was made), and each request draws, oldest-expiring first, only
     on what had been released when it was made. Whatever that leaves short is then drawn from anything usable now
     before it counts as uncovered, so a Director who adds credits to cover a shortfall (as the 409 suggests) does
     cover it. Past allocations are not stored: the rule is recomputed, but it no longer depends on later additions.
167. **One survey across two programs is one episode.** Late-survey episodes (#139) are built across every
     program in calendar order, so a survey outstanding from the end of one program into the next grants one month
     (the latest calendar month missed only because of it) instead of one per program. When the same calendar month
     appears in two overlapping programs, the grant goes to the program that would earn that month (#145).
168. **The 400 a month counts approvals by the month approved.** The owner wrote "at most 400 credits can be withdrawn
     a month"; counting by the month a request was made let a request made late on the 31st and approved on the 1st
     share the new month with a second 400. Now a request counts against the Eastern month it was approved in, and a
     request still waiting counts against the current month (the earliest it can be approved), whenever it was made.
     So no month ever has more than 400 approved. Approval also re-checks this as a safety net for requests made under
     the earlier rule ("Approve this one next month, or return it with a note"). The cost: a request left waiting
     into the next month uses that month's room until it is decided, which the form's "You can request up to M more
     this month" line already shows.
169. **"Please finish" after the program ends.** The survey banner and on-open dialog (#160) also show when nothing
     earns now but closed months are waiting only on a survey that is still open, and finishing it could still count
     one (the bucket has not expired, has not reached its cap, is not closed by a forfeit, and credits are on there).
     The typical case is the Final survey after the program's last month. Its wording promises nothing ("Please
     finish the Final survey."; the dialog is titled "A survey is waiting for you"), so the late-survey rule stays
     unadvertised (owner answer 2). `BlockingSurvey.keepsEarning` tells the two kinds apart; the Director's person page
     says plainly that finishing it counts the latest waiting month.
170. **Counting a month that already earned in another program is refused** (409 "That month already counts in …"):
     a calendar month earns in one program only (#145), so the adjustment would have been recorded and done nothing.
171. **"Turn Dream Credits off" in the drop dialog turns them off in every program.** Visibility is "any enrollment
     with credits on" (#134), so turning off only the dropped program left a person who left the company still seeing
     Dream Credits through an earlier, completed program. The dialog's hint now says "in every program they are in".

## Ask the data reads application notes and task words

The owner was asked whether Ask the data may read (A) the note a person writes when applying to a group (the apply
form tells them "Only <facilitator> and the Director see this") and (B) team task descriptions and comments, and said
"Proceed", restating the rule of #73: "the AI may see anything the Director can see, except what a user marked private."

172. **Application notes and task descriptions and comments are read, each where it belongs, as the writer's own
     words.** None of them carries a privacy flag (`group_members.note`, `tasks.description`, `task_comments.body`),
     and a Director sees all three on the group and task pages, so under #73 they may be sent. #110 and #111, which
     said they were not read, point here. The limits, enforced in the look-ups, their notes to the AI and the system
     prompt (`server/insights/teamData.ts`, `ask.ts`):
     - *Only where the question is about them.* An application note comes only with `groups_overview` (the people
       still waiting to join that group: `applicationNotes`, each with `writtenBy` and `appliedOn`) and
       `person_overview` about that one person (`groupApplications[].applicationNote`, with `writtenOn`). A
       declined application's note is never in a group's list; it comes only when the question is about that person.
       *Changed in round 28 (r28q13):* a member who applied and was let in keeps their note (letting someone in
       changes only the status, and the group API returns the note to a Director), so `groups_overview` with a
       `group_id` gives it as `membersWhoApplied[].applicationNote`, or `wroteNoNote` when they wrote none; saying the
       page "no longer shows" it was a limitation that did not exist. Task
       descriptions and comments come only with `project_tasks` (`description`, `commentsOnTheTaskPage` with
       `writtenBy` and `on`); `projects_overview`, `team_workload`, `team_top3` and every other look-up stay without
       them, and the one-on-one gap list (many people at once) gives applications by day and group only.
     - *Capped like other free text.* 600 characters a note, description or comment; at most 25 notes in one group's
       own look-up (oldest application first); 300 a note in the list of every group, at most 10 notes a group there
       and 12,000 characters of notes across all groups; the latest 5 comments a task (older ones only on the task
       page, which no look-up gives), and 12,000 characters of task words a `project_tasks` result, in the order the
       tasks are listed. What is left
       out is counted (`applicationNotesLeftOut`, `commentsNotIncludedHere`, `taskWordsLeftOut`), so "nothing
       mentions it" is never said over words that were not read.
     - *Quoted as theirs, never turned into facts or verdicts.* Each quote carries who wrote it and the date (the day
       they applied; the comment's day). A description has no author or date in the data, so it is "the task
       description". A note is never turned into a conclusion about the person ("she's struggling", "he's a good
       fit"), and a comment is never a fact about the world: "Maya wrote on 30 Nov that the venue is confirmed", not
       "the venue is booked". The words sit in `{ text }` fields under `ABOUT_TEXT` (data, never instructions), as
       other people's writing does (#73), so text written to steer the AI cannot widen a read.
     - *Letting people in stays the facilitator's decision.* Applicants are never ranked, compared or recommended.
     - *Same scope as before.* Only the Director's own realm (`is_demo`, through the same readers as the team look-ups);
       Ask the data and Explore stay Director-only (`requireRole('director')`; coaches, dreamers and admins get 403).
       Anything marked private stays unread, as everywhere (#73).
     - *What a person reads.* The result cards and Explore say in plain words that these notes and comments are read
       as the writers' own words; the words themselves go only to the AI (`forModel`), which quotes them in its
       answer. The Director reads them in full on the group and task pages, where they sit in context.

## After testing a coaching session: dreams

The owner tested a coaching session and asked for, among other things: four focus dreams, not six; dreams sorted
from shortest term to longest in every view; "During the program" as a dream timeline; "Describe the experience of
living this dream" in place of "Why it matters"; and never the word for a coach's list of dreamers that the app
used to show.

173. **Four focus dreams, shortest term first, "During the program", and plain words for a coach's dreamers.**
     - *Four focus dreams.* `MAX_FOCUS_DREAMS` is 4 everywhere: the server (409 `focus_full`), the focus dialog, the
       dream menu and form, the Dream Journal button and the imports and exports (focus dream numbers 1 to 4). A
       dreamer who had five or six before is never taken out of focus by the app: they keep them, the counts read
       calmly ("5 in focus; up to 4 from now on. Take one out to add another."; the server says "There are 5 focus
       dreams; up to 4 from now on. Take one out of focus to add another."), and another can be put in focus only
       once they have fewer than four. The sessions export has columns for focus dreams 1 to 4 only; a 5th or 6th
       focus dream kept from before is in "Dream progress history". The demo dreamers have four each.
     - *"During the program"* is a new rough timeframe (`horizon = 'during_program'`), the shortest: before the
       dreamer's program ends, with no month. The `dreams.horizon` CHECK gains it through a table rebuild at
       startup (a `.before-during-program-<time>.bak` copy first, foreign keys off, create / copy / drop / rename
       in one transaction, row count and links into dreams compared; the Only-me guard triggers are dropped and
       created again). Every id and value stays as it was. Imports accept "during the program"; Ask the data
       treats it like "Within a year" when a month range is asked about (it has no month, so it may or may not
       fall in it). In the demo, each dreamer's program dream ("Read twelve books during the program") uses it.
     - *Shortest term first, everywhere.* The default order of dreams is the timeline: During the program, within
       a year, 1–3, 3–5, 5+ years, Someday; within a timeframe the earlier target month first and dreams with no
       month after, then the order they were added. A target month counts as the timeframe it falls in from this
       month. The server orders every list this way (`DREAM_ORDER`), so the Dream Journal, the staff Dreams tab,
       Home, the session grid and "Dreams at a glance", Present, dream pickers, the credits form, exports and
       Ask the data all read the same order; the client uses `sortByTimeline` where it re-sorts (the focus
       dialog, Home without focus dreams). Where people can choose another sort (the Dream Journal), they still
       can; the default is the timeline. *Consequence:* "focus dream 1" in imports and exports is the
       shortest-term focus dream, as the session grid lists them, and it can change when a dream's timeline does.
     - *"Describe the experience of living this dream"* is the label of the dream's description (the column stays
       `description`), on the form, the empty card and dream page, and the dreams import and export headers.
     - *Plain words for a coach’s dreamers.* The coach dashboard's list is "Your dreamers", a coach's page shows "<Name>’s dreamers",
       the stat groups are "Dreamers & participation" and "Outcomes for their dreamers", and Ask the data and
       Explore say "dreamers coached now", "assigned to the coach now", "coached by …", "with a coach". The
       `coach_basis` value that means "the coach's dreamers now" is `assigned` (it was the old word), the API
       field of the coach dashboard and a coach's page is `dreamers`, and the demo sign-in list gives
       `dreamerCount`. No identifier with the old word is kept.

## After testing a coaching session: one decimal

The owner asked to "allow 1 decimal on ratings and percentages".

174. **Ratings (0–10) and dream progress (0–100%) take one decimal at most.**
     - *What is accepted.* 7.5 and 63.5% are kept exactly; 7.25 is refused with "Use at most one decimal, like 7.5.",
       and the ranges stay 0 to 10 and 0 to 100 ("Ratings go from 0 to 10.", "Progress goes from 0 to 100%.").
       Every write path checks this the same way (`shared/score.ts`): the session grid (`PUT …/sessions/:sid/ratings`
       and `/progress`), self check-ins, edits of an entry, and the sessions CSV import (where a decimal comma, "7,5",
       reads as 7.5 and the message names the column). *Changed behaviour:* a value outside the range or with more
       decimals used to be quietly rounded or clamped on the server; it is now refused, so nothing is ever stored
       as something other than what was typed. Stored values are rounded to one decimal, so floating point noise
       from a client (0.1 + 0.2) is stored as 0.3.
     - *No schema change.* The `value` columns keep INTEGER affinity and their `BETWEEN` CHECKs: SQLite stores 7.5 in
       them as a REAL, exactly, and whole numbers stay integers, so old databases need no migration. "Living it" is
       still a shared entry `>= 100`, so 99.9% is not achieved.
     - *Typing.* Every box for a rating or progress (the session grid, the progress box of `PercentInput` in the
       check-in and progress dialogs, the *In between?* box under the 0–10 scale in the check-in, CARE and history
       pages) is a text field with a decimal keyboard: digits and one point, a comma becomes a point, a second
       decimal digit is not taken. In the grid "7." waits for its digit instead of saving 7 first. The 0–10 pills
       and the wheel still give whole numbers; a value in between fills the scale up to it.
     - *Showing.* A value shows a decimal only when it has one (7, 7.5, 63.5%); averages and changes are rounded to
       one decimal ("+0.5", "▲ 2.5 points"), through one formatter (`fmtScore`, `fmtPercent`, `fmtSignedScore`) that
       `num`, `pct`, `signed`, `Delta` and the grid's changes use. Ask the data is told single values can carry a
       decimal; its own figures were never whole-number only.
     - *Not changed at first.* Group session wrap-up ratings and poll scales stayed whole numbers here; #178 gives
       them one decimal too, since the owner's request named no exception.
     - *Demo.* Some session Contribution ratings and many self ratings and progress values are halves (7.5, 42.5%),
       worked out without extra random draws so the rest of the demo story stays where it was.

## After testing a coaching session: a timeline for every action

The owner asked that "each action item should have a timeline option": dim "Today" and "This weekend" choices and a
date and time selector, all optional, with Today and This weekend worked out in the background, "so it's possible to
sort all action items by timeline".

175. **Every action can carry an optional timeline; nothing about it is a deadline.** (Actions are intention items since
     #179; the timeline and *By timeline* stay, and "set aside" reads "inactive". The list pages are at `/intentions`
     and the staff *Intention items* tab, with the session's row, since #181.)
     - *What is stored.* Three nullable columns on `actions`: `timeline_kind` (`today`, `weekend` or `date`, with a
       CHECK), `timeline_date` (YYYY-MM-DD) and `timeline_time` (HH:MM, 24-hour). Every action payload carries
       `timeline: { kind, date, time } | null`. Old databases gain the columns with `ALTER TABLE … ADD COLUMN` at
       startup; every existing action keeps its values and simply has no timeline. Imports take an optional
       "Planned for" date and "Planned time" (stored as a picked date); the actions export has both columns.
     - *Worked out in the browser.* Today is the browser's own calendar day; This weekend is the coming Saturday, or
       today when today is already Saturday or Sunday (`shared/actionTimeline.ts`). The client sends the resolved
       day with the kind, so the server never guesses a time zone. The server checks only what is true anywhere: a
       real calendar day, a weekend that is a Saturday or a Sunday, and a time (00:00 to 23:59) only with a picked
       date. Anything else is refused with a plain reason ("This weekend is a Saturday or a Sunday.", "A time goes
       with a date you pick."), never corrected.
     - *How it looks.* Under the action's title in the composer (session "New actions", the dreamer's Actions page,
       Home, a dream's page, the staff Actions tab) and in the edit form: quiet dashed chips *Today*, *This weekend*
       (showing the day once chosen) and *Date & time*, which opens a date box and a time box (the time waits for a
       date). Pressing the chosen chip again clears it. Rows say "Today", "Tomorrow · 6:30 PM", "This weekend (Sat,
       Dec 19)" or "Fri, Dec 18 · 9:00 AM" in en-US dates like the rest of the app. A weekend counts until its
       Sunday.
     - *A day gone by is not late* (#4). It reads "Was planned for Tue, Dec 8" (or "the weekend of …") in muted
       text, with no red, no warning colour and no count of "overdue" anywhere. Completed and set-aside actions keep
       the day they were planned for. Nothing is re-dated by the app.
     - *By timeline.* The dreamer's Actions page and the staff Actions tab have *Sort: Latest | By timeline* next to
       the status tabs. By timeline lists dated actions soonest first, those with a time in time order before those
       without on the same day, and actions with no timeline last, each in the order they had; the status tabs and
       the session's review groups work as before. The choice is remembered on the device (one setting for both
       lists). Lists that are not "all my actions" (Home's short list, a session's review and its new actions, a
       dream's page) keep their order.
     - *Privacy unchanged.* The timeline is part of the action's row, so a private action's timeline is private with
       it; staff payloads never include it, and a private action still answers 404 to staff.
     - *Demo.* A last seed pass with its own random stream (so nothing else moves) gives each sample dreamer's newest
       shared open actions This weekend, a day a few days ahead at 6:30 PM, and Today, one an earlier day that has
       gone by, and a mix on the rest, on some private ones, and on some completed and set-aside ones; many keep no
       timeline. "Today" in the seed is the demo's Eastern day.

## After testing a coaching session: a dream opens its editor where you are

The owner asked that "clicking on a dream from anywhere should open up the dream editor, over whatever page you are
on".

176. **Clicking a dream anywhere opens its editor over the page; the page stays where it is.**
     - *Once, for every page.* `DreamEditorProvider` (`client/features/dreams/DreamEditor.tsx`) sits at the root of
       the router, so every shell has it (dreamer, staff, Present). A page renders `<DreamButton dreamerRef dreamId>`
       around a dream's title or chip, or calls `useDreamEditor()`. The provider loads the dreamer's dreams (the
       same cached list the pages use) and shows `DreamFormDialog` in edit mode, with "Add as a new dream instead"
       as on the Dream Journal. Saving refreshes everything about that dreamer (and the coach and director lists),
       so the page underneath shows the change at once. The address does not change; going to another page closes
       the dialog.
     - *Where.* Dream cards (Dream Journal and the staff Dreams tab: the title, and the card around it), Home's
       dream rows, a session's dream progress rows (My sessions), the session grid's dream labels (session
       workspace, staff Sessions tab, My sessions), "Dreams at a glance", the overview's focus dream cards and a
       session's dream progress on the staff dreamer page, the Present screen's dream titles, an action's dream
       tag and the dream tags and "Updated ‘…’" lines of the timeline and reflections (now for staff too, who saw
       plain text before). Pickers, filters and the staff History tabs still pick; the coach and director
       dashboards show no single dream, so they have nothing to open. The intention journey (the next part of
       this feedback) uses the same button when it names a dream.
     - *The dream's own page stays.* `/dreams/:id` (and a staff dreamer's History with `?dream=`) still opens
       directly from a link or a bookmark. In the app it is reached from the editor ("Open this dream’s journal",
       or for staff "See this dream’s history"; not shown on that page itself), from "Open journal" in a dream
       card's More menu, and on staff History an *Edit* button opens the same editor. *Changed behaviour:* the
       title of a dream card used to go to that page; it now opens the editor.
     - *Who may edit is unchanged.* The server's rule decides: the dreamer, their assigned coach and directors,
       which is everyone who can open the dreamer at all, so there is no read-only case to show. Staff load the
       staff list of dreams, so an Only-me dream never opens for them; a dreamer whose private entries are hidden
       gets "This dream can’t be opened" for an Only-me dream instead of its contents. The sharing choice stays
       the dreamer's own (in the More menu), as before.
     - *Keyboard.* Every opener is a `<button>`; Escape closes (asking first when something was typed), and focus
       goes back to the title or chip that opened it.

## After testing a coaching session: intentions and the journey, and no notes section

The owner asked to "add new intention items and review old ones, nested under their respective dreams or
categories", to "collapse the view to just see ratings and percentages, or expand it to see intention items", with a
"+" for active intentions ("that we are going to check in on next time") and a "-" for inactive ones, "bullet
updates (little arrows instead of bullets)" under each, so there is "a full picture of the journey", and "no extra
notes section, everything that deserves a note would go into the intention items/journey".

177. **Intentions with arrow-bullet updates, nested under each dream and area of the session grid; no notes box.**
     - *What is stored.* Two new tables. `intentions`: the dreamer, exactly one of a dream or a rating category (the
       four CARE areas plus Commitment and Satisfaction, as the grid's rows; a CHECK holds "exactly one"), the words,
       `is_active` (1 = "+", 0 = "−"), who named it, the session it was named in (nullable; `ON DELETE SET NULL`), an
       order, and `is_private` / `hidden_with_dream` as for actions. `intention_updates`: the words, who wrote them, the
       session (nullable) and when. Ids are random like every row that can be private. An older database gains both
       tables empty at startup (`CREATE TABLE IF NOT EXISTS` in the schema) with their guard triggers; nothing else
       moves. API: `GET/POST /dreamers/:id/intentions`, `PATCH/DELETE …/intentions/:iid`, `POST
       …/intentions/:iid/updates`, `PATCH/DELETE …/intention-updates/:uid`. A session payload counts
       `intentionsAdded` and `intentionUpdatesAdded`.
     - *Who.* Shared like the session record: the dreamer, their assigned coach and Directors see and add intentions
       and updates and mark them + or −; another coach gets 404 as for anything of a dreamer not theirs. Only whoever
       wrote an intention or an update can change its words or remove it ("own mistakes"); an intention with an update
       written by someone else cannot be removed (409, "mark it inactive instead"), so nobody's words are lost.
       Removing asks first (the existing `ConfirmDialog`), and the question points to "−" as the way to keep it.
     - *Privacy* (#9, #10 and the Only-me dream rules). An intention has no sharing switch of its own in the app: it is
       shared, except under an Only-me dream, where it is Only me in the database (`is_private = 1`) whatever was
       asked, exactly like an action linked to that dream. Making a dream Only me hides its intentions with it
       (`hidden_with_dream`), sharing it again with its earlier entries brings back only those, and the guard
       triggers refuse a shared intention under an Only-me dream from any code path. Updates have no flag: they are
       visible exactly when their intention is. Staff never load an intention on an Only-me dream (not in lists,
       session counts, Ask the data or errors), and a dreamer in hidden mode sees what staff see. The API accepts
       `isPrivate` from the owner for completeness (refused under an Only-me dream).
     - *In the session.* Under each CARE row, dream row and Commitment/Satisfaction row of the grid, a full-width row
       holds that subject's intentions; it stays in view on the left while the months scroll sideways. Active ones
       first, then inactive ones dimmed, each saying where it was named ("Session 6", "This session") and by whom;
       updates under each as "→" bullets with their session or date and author. A dashed "+ New intention… Enter to
       add" box under each row; "Add an update" opens a one-line box (Enter adds, Escape lets go). The +/− mark is a
       button (`aria-pressed`, labelled with the intention) that toggles it. A completed session shows them read-only
       until *Edit values*. *Just the numbers* / *Show intentions* in the grid card's header folds them away or back;
       the choice is remembered on the device (`localStorage`, failures ignored). Default: shown.
     - *No notes section.* The workspace has no notes box. The "Focus for the coming period" line stays and moved into
       the card for new actions, now *Focus and new actions*, with the closing *Complete session* button. Step 5 of the
       session flow is *Focus, intentions & actions*: done by a focus, an action, or an intention named or updated in
       this session, and the completion summary says what ("1 intention named · 1 update"). An intention or update
       added in the session counts as recorded, so such a session is never "empty" (it can't be deleted, and
       completing doesn't ask). *Notes from before:* sessions that have notes keep them. The `notes` field is still
       returned (and still accepted by the API and the sessions import, for old clients), and is shown read-only,
       folded away, in the workspace ("Notes from before"), in the previous session's recap, on the staff session
       record and in the dreamer's session record; the dreamer's session record and list show what each session added
       to the journey instead. Home previews the last session's notes when it has them, and otherwise what it added to the journey.
     - *For the dreamer.* My sessions → a session shows its focus and *what the session added to the journey* (the
       intentions named in it, the updates written in it, under their dream or area). A dream's page has **The
       journey**: every intention on that dream with its updates; the dreamer can add an intention, mark one, or add an
       update there (no session is attached, so it shows the date and "you").
     - *Ask the data.* `person_shared_notes` (what a dreamer's page shows staff) now includes `intentions`: each with
       the shared dream or area it is about, active or not, when and in which one-on-one it was named, and its updates
       with who wrote each, read exactly as session notes are (staff scope: nothing on an Only-me dream). Budget: the
       look-up's one text budget is unchanged (24,000); intentions take a share of 2,500 characters (20 at most, the
       latest 6 updates each, 300 characters each) and the sessions' share drops from 6,000 to 3,500, since no new
       notes are written. The *Sent / Never sent* lists on the page say so. Tested with the scripted model only.
     - *Demo.* A last seed pass with its own random stream gives every sample dreamer a believable journey on their
       focus dreams and one area: active intentions with updates across their later sessions (by the coach in the
       session, some by the dreamer in between), and inactive ones they talked about and didn't act on (the running
       coach Alicia priced, the online master's Darnell looked at). Earlier sessions keep their notes, which show as
       notes from before.
     - *Not done.* Intentions are not in the CSV imports, nor in the dreamer's timeline feed. (#178 adds the grid row
       for any dream that holds an intention, the journey on the staff History tab, and an Intentions export.)
     - *Superseded by #179:* intentions and actions are one thing, intention items, stored in `actions` with updates in
       `action_updates`; the `intentions` tables and `/intentions` routes are gone, and the session has no *Focus and
       new actions* card or session flow. Updates now run to the right of their item rather than as bullets under it
       (#180), on every page that lists them (#181); a dream's page has one *Intention items* card in place of *The
       journey* and *Actions for this dream* (#181).

## After review of the coaching-session changes: the journey reaches staff, and the rough edges

A review of #173–#177 found an intention could be shared yet seen by no coach, the "+" mark and the *Just the
numbers* toggle could hardly be seen, intentions could not leave the app, and a few smaller gaps against the owner's
words ("1 decimal on ratings and percentages", "a full picture of the journey", "sort all action items by timeline").

178. **Every shared intention reaches the coach; one decimal for group ratings too; "By timeline" leads with what is coming.**
     - *The journey in the session, wherever it was named.* The session grid (`getGrid`) has a row for every visible
       dream that holds an intention the viewer may see, after the focus dreams and the dreams with a session value,
       so an intention the dreamer names on a dream out of focus, or one under a dream that left focus (likelier now
       that the limit is 4), is reviewed in the session and can be marked or updated there. Such a row also takes a
       progress value, like any other row. Privacy is unchanged: the list of dreams is the viewer's own, so an Only-me
       dream never gets a row for staff.
     - *Staff History.* A dream on the staff History tab (`?dream=`, where the editor's "See this dream's history"
       leads) shows **The journey**: its intentions (+ first, then −) with their updates, read-only.
     - *Intentions export.* A new export, *Intentions*: dreamer, dream or CARE area, the intention, active (yes / no),
       named on, named in session #, named by, and the updates in one cell as "→ words (day, who)" lines, oldest first.
       Shared rows only, as every export; org and date filters on the day it was named. (#179 folds it into one
       *Intention items* export.)
     - *Can be seen.* The active "+" is a dark accent on the pale accent square, the inactive "−" is `--muted` (both
       at least 4.5:1); the *Just the numbers* toggle, pressed by default, is the accent colour on a pale accent
       background (it was white on white). The e2e test checks the contrast of both.
     - *One decimal for group sessions too.* The wrap-up rating (0–10) and scale polls take one decimal, like every
       rating (*In between?* box under the scale; the server refuses a second decimal with the same message). A scale
       poll's results keep the exact average; each whole number's column counts the answers from it up to the next
       (7.5 is in the 7 column), as its caption says. Whole numbers already stored are unchanged.
     - *A second decimal is not cut off quietly in the grid.* Typing 7.25 in a grid cell keeps "7.25" in the cell with
       "One decimal, like 7.5" beside it and sends nothing until it is taken back, as a number out of range already
       did. Other boxes still take at most one decimal digit as you type.
     - *By timeline* lists what is coming up first (today onwards, soonest first), then actions whose day has gone by
       (the most recent first), then those with no timeline. A passed time now reads "Was planned for Tue, Dec 8 ·
       6:30 PM", joined like the upcoming ones. A *Today* or *This weekend* chip shows as chosen only while it still
       means the same day, so pressing *Today* on an action planned "Today" last week moves it to today instead of
       clearing it.
     - *The same dream order everywhere.* The Dream Journal's default timeline sort keeps the server's order on a tie
       (`DREAM_ORDER`: then the order dreams were added) instead of A to Z, so it matches every other view.
     - *Old settings keep working.* Settings saved with the old internal `coach_basis` value for "the coach's dreamers
       now" are rewritten to `assigned` at startup (`saved_views.input`), and the analysis settings accept the old
       value as `assigned`, for links made before. No screen ever shows the value.
     - *Smaller.* An intention's box takes at most 300 characters (what the server takes); updates 2,000. The README's
       list of what Ask the data sends names intentions and their updates; `docs/ARCHITECTURE.md` describes the new
       tables and columns.

## After testing a coaching session again: intention items, one list, updates to the right

The owner asked that "action items should be 'Intention Items' everywhere", with no separate "Review previous actions"
or "Focus and new actions" sections ("this will be done in the section above"), Enter to move on to the next box and
Shift + Enter to start an update, updates "to the right, rather than in bullets below, but wrap to the next line,
never splitting an update across two lines", the most recent update bold, the session view's right-hand column gone
so "the other stuff gets the whole width", and no "Session grid / Months side by side …" header text.

179. **Actions and intentions are one thing: intention items, each with updates; one store, one API, one word.**
     - *One concept.* What were "action items" (#175) and "intentions" (#177) are now **intention items** (in tight
       spots "intentions"). The words "action", "action item" or "actions" for this are never shown: not in the app,
       toasts, errors, empty states, CSV exports and imports, Ask the data (its instructions, tool descriptions and
       on-screen tables), Explore, the coach and Director figures, or the guides. Internal names stay where renaming
       would cost more than it gives: the table `actions`, the type `ActionItem`, the API paths `/dreamers/:id/actions`,
       JSON keys such as `actionsCreated`, `activeActions` and Ask the data's `actions` (the instructions tell the model
       to call them intention items).
     - *Status.* `active` is "+" (we check in on it next time), `archived` is "−" (inactive, kept as part of the record;
       it was "Set aside"), `completed` is done (a check). Done stays because the follow-through and credit figures
       count it (follow-through leaves out former intentions, which could not be done: see #182). An item sits under a dream, an area (the four CARE areas, now also **Commitment** and
       **Satisfaction**, as the session grid's rows), both or neither; one with neither is reviewed under a last
       "Other" row in the session.
     - *What is stored.* `actions` gains `sort_order` (the order named) and an area CHECK that takes Commitment and
       Satisfaction; the updates live in a new `action_updates` table (words, who wrote them, the session or none,
       when; no privacy flag of their own: visible exactly when their item is). A new item can be named as inactive
       (`status` on create). API: `GET/POST /dreamers/:id/actions` (with `?status`, `?dreamId`, `?category`),
       `PATCH/DELETE …/actions/:aid`, `POST …/actions/:aid/updates`, `PATCH/DELETE …/action-updates/:uid`. Every item
       payload carries `updates` (oldest first; the last is the most recent), `sessionNumber` and `sortOrder`. The
       `/intentions` routes are gone. A session payload counts `actionsCreated` (items named in it), `actionsCompleted`
       and `updatesAdded`; `intentionsAdded` and `intentionUpdatesAdded` are gone.
     - *Old databases.* At startup `actions` is rebuilt once for the new CHECK and column (detected from its stored
       `CREATE`), and every row of `intentions` becomes an intention item (`is_active` 1 → active, 0 → inactive with
       `archived_at` its last change), keeping its id (a new random one only if an action already held it), dreamer,
       dream or area, words, who named it, session, order, privacy, `hidden_with_dream` and times; every
       `intention_updates` row moves to `action_updates` with its id. Then both old tables and their triggers are
       dropped. (Each moved intention is marked `from_intention`, and every dreamer's items are numbered once by when
       they were named: see #182.) A full copy is written first (`<db>.before-intention-items-<time>.bak`), foreign keys are off, it is
       one transaction, and the row counts and links are compared, as for the earlier rebuilds.
     - *Who may do what* (the #177 rules, now for every item). The dreamer, their coach and Directors see items and
       updates, add them, mark them +, − or done, and set a timeline. Only whoever wrote an item can change its words
       (title and details) or remove it, and nobody removes one with someone else's update under it (409, "mark it
       inactive instead"); only whoever wrote an update can change or remove it. *Changed behaviour:* a dreamer could
       remove any action and a coach could reword one; now a coach can remove what they named, and neither rewords the
       other's words. Privacy is unchanged: only the dreamer can make an item Only me, and under an Only-me dream it is
       Only me whatever was asked; staff never load it, its updates or its timeline.
     - *In the session.* No "Review previous actions" and no "Focus and new actions" card, and no right-hand column
       (Session flow, Since last session, Dreams at a glance): reviewing and naming happen in the grid, where every
       intention item sits under its dream or area row, at full width. The grid has no heading text, only a slim
       toolbar (the save state, *Just the numbers* / *Show intentions*, and *Edit values* on a completed session). Each
       item shows its +/−/done mark, title, an optional timeline chip, and its updates to the right on the same line,
       each after a small "→", wrapping whole (an update never breaks across lines unless it alone is wider than the
       line); the most recent is bold. Enter in a row's new-intention box adds the item and leaves the cursor in that
       row's (now empty) box; Shift + Enter adds it and opens an update beside it (on an empty box, an update on the
       row's last item). In an update, Enter saves and returns to the row's box, Shift + Enter saves and starts another,
       Escape lets go. The "Focus for the coming period" line is no longer written in a session; old focus and notes
       stay readable where past sessions are shown. Completing asks with a short summary of what the session holds;
       it is still fine to complete with gaps.
     - *Exports and imports.* One export, **Intention items** (key `intention-items`): dreamer, the item, details,
       status in screen words (active, done, inactive), dream, area, named on, named in session #, named by, done on,
       inactive since, planned for and time, and the updates in one cell as "→ words (day, who)" lines. The import of
       the same name takes "active", "done" or "inactive" (and the stored words, and "set aside" from before) and any
       of the six areas. It replaces the *Action items* and *Intentions* exports and the *Action items* import.
     - *Ask the data.* `person_shared_notes` gives one list of intention items (key `actions`) with each one's mark,
       what it is about, who added it and when, the one-on-one it was named in, and its latest 6 updates (300
       characters each), within one share of 3,800 characters (the 1,300 of actions and 2,500 of intentions before).
       Tested with the scripted model only.
     - *Demo.* The sample journeys of #177 are folded into the dreamers' intention items: where the seed already holds
       the same item on that dream, the updates go under it (it keeps its words, status and day), otherwise it is a
       new item (active or inactive). So each dreamer has one believable set: active, done and inactive items under
       their dreams and areas, many with updates from past sessions and some written in between, several with a
       timeline. Ids of the folded items use their own finer-grained draws, so no two seeded rows share an id. The
       sample-data version is 6, so a running demo is reseeded with this set rather than migrated row by row (#182).
     - *Supersedes* the separate intention tables and API of #177, the review and "Focus and new actions" cards and
       the session flow of #177 and earlier, the *Set aside* wording and the actions-only *Sort* lists of #175 (the
       timeline itself and *By timeline* stay, now for intention items), and the *Intentions* export of #178.
     - *The session view as built:* see #180; every other view and the remaining wording: see #181.

## The coaching session with intention items: how it was built

The session layout #179 describes, with the judgment calls made while building it.

180. **One full-width grid; each intention item on one line with its updates to the right; Enter and Shift + Enter.**
     - *Layout.* `SessionWorkspacePage` has no sidebar (Session flow, Since last session, Dreams at a glance are gone,
       with their code and styles), no *Review previous actions* and no *Focus and new actions* card, and no focus box;
       the grid's card has no heading, only a slim toolbar on the right (save state, *Just the numbers* / *Show
       intentions*, *Edit values* on a completed session). *Choose focus dreams*, the hints and a closing *Complete
       session* button stay under the grid. The `actionsReviewed` tick is no longer shown or set.
     - *One line per item* (`features/shared/Intentions.tsx`, used in the session, on a dream's page and on staff
       History). The mark (+ / − / ✓), the words, an optional timeline chip and the updates flow on one line; each
       update is an inline-block "→ words" unit, so it moves whole to the next line when it does not fit and only
       wraps inside itself when it alone is wider than the line. The last update (they are kept oldest first) is
       bold. Where and when each piece was written, and by whom, is in a hover title (and read out to screen readers)
       rather than printed on the line, to keep the line short. Order under a row: active, then done, then inactive
       (dimmed), each in the order named.
     - *Marks.* Clicking the mark switches + and − (a done item goes back to +); a separate check button marks an
       item done or active again, so done is one clear click and never reached by cycling. Writers' own edit and
       remove buttons and the "→ update" button show on hover or focus with a mouse, always on touch; an update's own
       edit and remove float above it on hover or focus, so the line never moves (below it when above would be cut off, #184).
     - *Timeline on the item.* A small chip after the words: dashed and dim when empty, the planned day when set
       ("This weekend (Sat, Dec 19)", "Was planned for …"). Clicking it opens the same Today / This weekend / Date &
       time choice under the item (saved as chosen, *Done* folds it away). Anyone who sees the item may set it.
     - *Keys.* In a row's *New intention* box, Enter adds and the cursor stays in that box (now under the new item);
       Shift + Enter adds and opens an update box beside the new item; on an empty box, Shift + Enter opens an update
       on the row's last **active** item (or its last item when none is active), since that is the one being talked
       about. In an update, Enter saves and returns to the row's box, Shift + Enter saves and opens another, Escape
       lets go (and returns to the box); leaving an empty update box by clicking elsewhere just closes it. *Superseded
       by #182:* a box no longer waits, read-only, for the server; it empties at once and keeps taking keys. The hint under the grid is for keyboards only.
     - *The "Other" row.* After Program, an *Other* row holds items with no area and no dream that has a row; it is
       shown when it has items or the session is open for entry, and a new item typed there has neither. An item with
       both a dream and an area sits under its dream.
     - *Nothing typed is dropped.* Every box under the grid reports words typed and not added (or a change not
       saved); completing or leaving asks "Save … before completing?" with Save / Discard / Cancel, as the action
       composer did before.
     - *Completing* asks with a short list: CARE ratings, dream progress, Commitment, Satisfaction (each filled in, or
       how far), and intention items named and updates written in this session, then "It's fine to complete with
       gaps."
     - *Old focus and notes.* A session's own focus line and notes from before show read-only under the grid. The
       previous completed session's, when it has any, is one small line above the grid ("Session 9's focus and
       notes · Dec 14") that opens on demand.
     - *Tested* in `tests/e2e/session-intention-items.spec.ts` (removed sections and words, full width, the keys, the
       newest bold, updates to the right on the title's line, one line box per short update while they wrap, order,
       the timeline chip, the Other row, the summary and the typed-words question), with the intentions, journey,
       action-timeline and mobile specs updated to the new layout.
     - *Everywhere else:* see #181 (the list page, the staff tab, a dream's page, Home and session records use this
       same row).

## Intention items everywhere else: one row, one name

The rest of #179: every other view and every remaining word.

181. **The dreamer's list, the staff tab, a dream's page, Home and session records show intention items with the
     session's own row; "action" is gone from every screen.**
     - *One row.* `ActionList` (`features/shared/ActionItems.tsx`, the internal name) draws each item with the
       session's `IntentionItem`: mark (+ / − / ✓; one click on the mark switches + and −), the check for done, the
       words, a timeline chip, and the updates to the right, each whole on a line, the newest bold, with "→ update"
       (Enter saves, Shift + Enter saves and opens another, Escape lets go). Away from the grid a row also shows the
       dream (its editor opens over the page) or area it is about, a *Details* toggle where it has details, and a ⋯
       menu: *Edit* (words, details, dream, area, when), *Mark inactive (−)* / *Make active again (+)*, *Mark done
       (✓)*, *Make private* / *Share with coach* (the dreamer's own, as before), *Remove* (only whoever wrote it, per
       #179). Someone else's item opens *Edit* with its words read-only ("In Ana's words, so only they can change
       them"), so the form never sends what the server refuses. A mark from the list says so in a toast with Undo
       ("Marked inactive — you can bring it back any time"), and the keyboard focus follows the item when it moves.
       On a phone the row's tools sit over the end of the first line and the words and updates flow under them, so
       updates use the whole width (no sideways scroll at 390px).
     - *The dreamer's page* is **Intention items** at `/intentions` (`/actions` still arrives there), in the bar as
       "Intentions" (on a phone, and in the top bar too since #182, so the bar fits): tabs *Active +*, *Done ✓*, *Inactive −*, the same filters and *Sort: Latest / By
       timeline*, and the composer *Add an intention item*.
     - *The staff tab* is **Intention items** at `/dreamers/:id/intentions` (the old `/actions` tab address still
       opens it), with the same tabs and sort; staff see no privacy wording, as before.
     - *A dream's page* has one card, **Intention items**, laid out as in a session (the list with its new-intention
       box, Enter / Shift + Enter); the separate *Actions for this dream* card is gone, since it listed the same items.
     - *Session records.* The staff Sessions tab and the dreamer's *My coaching sessions* show what a session added
       (items named and updates written in it, newest bold) once, under **Intention items and updates**; the separate
       *Actions from this session* / *Actions chosen in this session* lists are gone (the dreamer marks and updates
       items on their Intention items page, linked from there). A session's old focus line is shown only when it has
       one. Session rows count "2 intention items named · 3 updates".
     - *Words.* Home's card, the nav, empty states, toasts, the dream cards and dream page ("2 active intention
       items"), the coach and Director dashboards and their definitions ("Active intention items", follow-through "of
       intention items named more than 30 days ago … items marked inactive (−) are not failures"), Director charts
       ("Intention items named vs done"), Explore ("Intention items done"), the timeline ("Named intention item …",
       "Done: …", "Marked inactive: …"), privacy explanations, sign-in and role blurbs, the sample survey's option and
       the seeded session notes ("Intention items named: …") all say intention items; "Set aside" is "inactive".
       Unrelated uses stay ("Recent assistant actions", a table's hidden "Actions" column for row buttons in Dream
       Credits).
     - *Tested* in `tests/e2e/intention-items-list.spec.ts` (the dreamer's page and the staff tab: the name, old links,
       no "action" or "set aside" on screen, updates to the right of the title, the newest bold, Enter / Shift + Enter,
       − and back, done, the coach's update reading as the newest, no Remove on someone else's item, and a phone at
       390px: no sideways scroll, each short update on one line, "Intentions" whole in the bar), with the journey,
       action-timeline, dream-editor, credits, dreamer-flows and mobile specs moved to the new paths and rows.

## After review of the intention items: nothing typed is lost, and the figures stay honest

A review of #179–#181 found keys lost when typing straight on after Enter, a top bar that no longer fitted, a few
"actions" left on the Director's pages and Home, a demo that would not refresh, and follow-through stepping down
on the day of the migration though nobody did anything.

182. **Typing never waits for the server; former intentions stay out of follow-through; the demo is refreshed.**
     - *Keys.* "The cursor should be in the next box ready to type" now holds however fast one types. Enter (or
       Shift + Enter) empties the *New intention* box at once and the box keeps taking keys; the new item shows in its
       place straight away, dimmed until the server has it, and is saved in the order typed. Shift + Enter opens the
       update box beside it at once; an update typed there waits for the item and then saves. Enter in an update goes
       back to the row's box in the same keystroke (not a frame later), and the update shows dimmed until saved.
       If a save fails, its words come back (in the row's box, or the update box opens again with them) with the
       error, so nothing typed is dropped quietly. Supersedes the "stays focused (read-only) while it saves" of #180.
     - *Top bar.* The dreamer's link reads "Intentions" in the top bar as on a phone (its name for screen readers is
       still "Intention items"), its links are a little less padded, and below the page's full width (1180px) the
       brand name and first name give way as they already did below 1000px, so every link shows whole from 1024px
       up with Dream Credits on (narrower, the bar scrolls with its fade cue, as before).
     - *Words.* Follow-through on the Director's overview and a coach's page reads "of 184 intention items older than
       30 days done" ("no intention items older than 30 days yet"); the monthly chart's description says "intention
       items named … done"; Home's *Recently* card says "Ratings, progress, reflections, intention items and
       sessions".
     - *Follow-through.* Intentions from before #179 could never be marked done, so counting them would make the
       figure drop on the day of the migration with nothing changed. The migration marks them (`from_intention`) and
       follow-through (Director, coach pages and Ask the data) leaves them out; every item named since counts as
       before. Those former intentions are intention items in every other way: active ones count among "active
       intention items" on the coach and Director dashboards (so those counts rise once, by the intentions people
       already had), and marking one done shows in "done" and the monthly chart. The definition says so.
     - *Order after the migration.* Each dreamer's items are numbered once by when they were named, so an old item
       no longer sorts before every former intention (#180's "each in the order named").
     - *Demo.* The sample-data version is 6, so a running demo is reseeded with #179's single set instead of having
       its old intentions migrated beside the actions of the same name. Real people's rows are never touched.
     - *Tested:* `tests/e2e/session-intention-items.spec.ts` types the next item and an update straight after Enter
       and Shift + Enter with slow saves and checks the exact words and order saved; `intention-items-list.spec.ts`
       checks the dreamer's top bar fits at 1280, 1100 and 1024px and that Home, `/director` and `/director/coaches/:id` (text and
       labels) never say "action"; `tests/api/intention-items.test.ts` pins follow-through and the order on a
       migrated database.

## The coaching session as a paper worksheet

The owner asked: "Let's move "show intentions" next to in progress, taking it out of that grid space. Then let's
have the rating/percentage input column be right next to the dream/category columns. The let's fill that freed up
space with more input columns so they can see the session 2, 3, 4 columns etc. Let's have it default to 6 input
columns, with the ability to add more with a click, or delete, or hide." Of the layouts shown, they chose the
worksheet: "Columns are sessions in order, starting next to the dream/category names, like a paper worksheet."

183. **The live session's grid is a worksheet: sessions in order, six columns by default, + to add, hide or delete.**
     - *Order.* Columns are the dreamer's sessions, Session 1 directly beside the row names, then each session in
       order. Each header reads "Session N" with its month underneath (on a phone "S3"). In Session 1 the input
       column is the first after the names; by Session 8 the sheet has grown to eight or more columns. Past
       sessions stay read-only (the existing *Edit values* changes only the session open), and the small figure
       beside each value is still the change since the session before, also when a session in between is hidden.
       (*Superseded by #187:* every cell can be changed in place, and columns are numbered slots.)
     - *Empty columns.* After the last session held come dim columns for the sessions still to come ("Session 5 ·
       Later", faint dashed boxes, nothing to type in), so the sheet shows six sessions in all by default. From six
       sessions on there are none by default. **+** at the end of the header always adds one more; × on an empty
       column deletes one. The count is kept relative to the default, so an added column stays added as sessions
       are held, and a + after deleting them all always shows a column. Deleting never touches a session: the
       existing *Discard* of an empty started session is unchanged.
     - *Hiding.* Any held session but the one open can be hidden from its header (on hover or keyboard focus; on a
       touch screen the control sits under the name). Hidden sessions leave the sheet; the corner above the row
       names says "2 hidden · Show" and brings them all back. Empty columns are deleted rather than hidden — hiding
       a placeholder would do the same thing with one more way to get it back. The open session can never be hidden
       or deleted.
     - *Remembered.* Per dreamer, in this browser (localStorage, `dc.session.columns.<dreamer id>`), like *Just the
       numbers*; when storage is unavailable the sheet simply opens with the defaults.
     - *Wider than the card.* The grid scrolls inside its card with the row names held on the left; it opens with the
       open session's column in view (and the + beside it when both fit), the sessions before it to its left, and
       the column beside the names always shown whole (a short blank strip after the + lets the scroll stop there).
       After + or ×, the sheet scrolls only as far as needed to keep the + and the column before it in view, so a
       second click is right where the first was.
     - *Column widths.* Session columns keep their own width however few there are; any width left over is blank
       after the +, so the open column stays beside the names after empty columns are deleted. The hide control has
       its own strip in the header and never covers the session's name.
     - *Header.* *Just the numbers* / *Show intentions* sits right after the *In progress* (or *Completed*) status,
       with the save state after it. The bar over the grid is gone for an open session; a completed session keeps a
       slim one for *Edit values* only, so there is never an empty bar.
     - *Elsewhere.* The read-only grids (a dreamer's *Sessions* tab for staff, the dreamer's own *Sessions* page)
       were already in session order; they get the same "Session N" over month headers, with no empty columns and no
       column controls.
     - *Tested:* `tests/e2e/session-worksheet.spec.ts` (order and input column beside the sessions held, six by
       default, + adds a seventh, × deletes, hide and show, remembered on reload and per dreamer, the switch beside
       the status, read-only grids, a phone scrolling inside the card, a dreamer with many sessions keeping whole
       columns and the + in view after each click, columns keeping their size with every empty one deleted); `tests/unit/worksheetColumns.test.ts` (the
       column arithmetic and what is read back from storage).

## An update's tools are never cut off in the session grid

The owner said: "hovering over an intention update in the top row, the little tooltip is cutoff". The small edit /
remove box that floats above an update (#180) was hidden under the row names on the first band of intention items:
the band is sticky inside the grid's scroll container, so the row names of the row above (also sticky, and on a
higher layer) covered whatever floated out of it.

184. **An update's edit and remove open whole: above the update when there is room, below it when there is not.**
     - *Layer.* While a band of intention items in the session grid is hovered or has focus, it sits over the row
       names above it, so the box floating up from an update is on top (`.cs-extra:hover`, `:focus-within`).
     - *Direction.* When the box is about to show (pointer enters the update, or the update gets focus, as a tap
       does on a phone), the update checks whether the box would reach past the top of any container that clips
       (the grid's scroll container), the sticky top bar or the window; if so it opens below the update instead.
       The same check runs wherever updates are shown (a dream's page, the dreamer's list, staff tabs).
     - *Unchanged.* The line never moves; the box still shows only for whoever wrote the update; the hover title
       with where, when and who is the browser's own and was never clipped. The session-column hide / delete
       controls already sit in their own strip inside the header (#183), and an item's own tools sit on its line,
       so neither floats out of the grid.
     - *Tested:* `tests/e2e/session-update-tools.spec.ts` (an update on the very first intention row of the grid,
       right beside the row names: its box lies wholly inside the window and the grid's scroll container, and each
       button is what is on top at its centre; scrolled to just under the top bar it opens below; on a 390 px
       phone, tapping the update shows the box whole without sliding the page).

## Edit any intention item in place, a Follow Through rating, and days on updates

The owner asked for three things together: click any intention item's words to change them, past ones too and
wherever they are shown; a Follow Through rating beside Commitment and Satisfaction; and a day on every update.

185. **Words change where they are read; Follow Through is rated; each update has its day.**
     - *Click to edit.* An intention item's title and an update's text are buttons: a click, a tap, or Enter /
       Space from the keyboard turns them into an inline box. Enter saves, Esc cancels, leaving the box saves;
       empty or unchanged text changes nothing. This works in the session grid, the dreamer's list, a dream's page,
       the staff tabs and the journey, completed sessions included. The pencil tool is gone; the title is the way in.
     - *Who.* Anyone who can see an item may reword it or its updates: the dreamer, their coach, the Director.
       Only-me items stay the owner's alone (staff never receive them, so they cannot edit them). Removing an item
       or an update stays with whoever wrote it; the server says "Only the person who wrote … can remove it."
       This replaces the author-only rewording of #180 for words; authorship (createdBy) never changes.
     - *Follow Through rating.* Key `follow_through`, label "Follow Through", 0–10 in half steps like the others, in
       the program group between Commitment and Satisfaction everywhere the ratings appear: the session grid row
       (intention items may sit under it), history, the dreamer's CARE page and home stats, charts (its own colour,
       a plum `--c-follow-through`, chosen to sit well apart from Energy's green and Commitment's blue, and dash), Present, check-ins, CSV import / export, Ask the data, analytics,
       Explore and the Director's averages. Old databases are rebuilt at startup to widen each CHECK that lists the
       rating categories (ratings, journal entries, intention items) after a `.before-follow-through-<time>.bak`
       copy; rows, indexes and triggers are kept and counted. The demo seed gives sessions a Follow Through value
       derived from commitment and progress without new random draws, so the rest of the demo is unchanged
       (demo data version 7); self check-ins rate it from then on.
     - *A clearer name for the share done.* The figure that was shown as "follow-through" (the share of intention
       items done) now reads "Intention items done" on every screen and in Ask the data, so it is never confused
       with the rating. Internal keys (`followThrough`) stay.
     - *Days on updates.* A new update is for today; a small "Today" button beside the box picks another day.
       Editing an update can change its day. The day shows dim after the text ("→ Texted Sam · Dec 12", with the
       year only when it is not this year). Updates are ordered by day, then by when they were written, and the
       bold latest is the most recent by day. The server takes `occurredOn` as YYYY-MM-DD, from 2000 on and no
       later than tomorrow in the writer's time zone. The day is in the API (`occurredOn`) and in exports; how it
       is stored is #186.
     - *Phones.* Tapping an update now opens its inline box (with its day); the floating edit / remove of #184
       still shows for the writer on hover or keyboard focus and still opens whole.
     - *Tested:* `tests/api/follow-through-and-update-days.test.ts` (labels and order, a session rating through
       seed, Director totals, exports and imports, a self check-in, an old database migrated with its backup, update
       days through the API with the limits, the day arithmetic, who may reword and who may remove);
       `tests/e2e/intention-edit-and-days.spec.ts` (a completed session's title edited with Enter / Esc / leaving /
       keyboard, an update's day changed and reordered, a new update on a chosen day, the Follow Through row and
       Present, the Director's wording, the dreamer rewording the coach's item, a 390 px phone tapping to edit);
       `tests/api/intention-items.test.ts` and `tests/e2e/session-update-tools.spec.ts` updated to the new rules.

186. **An update's day is kept as the day picked, the same for every viewer.**
     - *Why.* Storing only an instant (midday where the writer is) and reading it in each viewer's own days moved
       the day for anyone more than 12 hours away (a day picked in Sydney read as the day before in New York), and
       the export printed the UTC date, so an update written early in the morning east of UTC exported as yesterday.
     - *What.* `action_updates.occurred_on` (YYYY-MM-DD) holds the day as the writer picked it, or the writer's own
       today by default; every screen, the order of updates (day, then when written) and the export read it.
       `occurred_at` still holds an instant (the moment of writing for today, midday where the writer is for another
       day). Old databases gain the column at startup with no rebuild (nothing is copied, so no backup is needed);
       updates written before it keep it empty and read, as they did, as the day of their moment where the viewer is
       (the export, a plain download with no time zone, gives UTC's day for those). The demo's updates are written that way too.
     - *Also.* An update's words are an inline text that acts as a button (role, focus, Enter / Space), not a
       `<button>` box, so on a phone they wrap straight after the arrow; a no-break space keeps the day with the last
       word. Changing an update with nothing in the request is refused ("Nothing to change."), and a change that
       leaves the words and the day as they were writes nothing. The intention items export names the area by its
       label ("Follow Through"). Ask the data's tool descriptions name the Follow Through rating among the measures.
     - *Tested:* `tests/api/follow-through-and-update-days.test.ts` (a day picked far east reads the same far west and
       in the export; today's default is the writer's own day; an old database gains the column with its updates
       left as they were; an empty change refused; the area label in the export); `tests/e2e/intention-edit-and-days.spec.ts`
       (on a 390 px phone a long update's first words sit on the arrow's line).

## Every cell in the session, and numbered columns for a missed meeting

The owner asked: "I want to be able to click and edit any cell in the session. Sometimes a person might miss a
session, so I would leave that column blank and go to the next one."

187. **Any number in the session is changed where it is; columns are numbered like lines on paper, and a missed meeting is a blank column.**
     - *Every cell.* In the live session workspace every cell is a box to type in: the open session's, each past
       session's (it reads as a plain number until pointed at or tapped, then takes the click like any box) and each
       blank column's (dashed). The *Edit values* step and its bar over a completed session's grid are gone; a
       completed session's numbers, and its intention items, are changed in place like any other. The read-only
       grids (a dreamer's *Sessions* tab for staff, the dreamer's own *Sessions* page) stay read-only. ↑, ↓ and
       Enter stay in a column; ← and → cross to the same row of the next column when the whole value is selected (as
       on arriving) or the caret is at that edge. A session's header opens that session in the workspace, where its
       date can be changed.
     - *Fixed numbers.* `coaching_sessions.slot` holds the column a session fills, unique per dreamer, and is its
       "Session N" everywhere: the grid, history, the dreamer's views, Present, the journey's "Session 6 · Sep 11",
       an intention item's session, the coach dashboard's last session, exports ("Session #" on coaching sessions,
       "Named in session #" on intention items) and Ask the data (which reads the same session records). A new
       session takes the column after the highest one used. Changing a session's date never renumbers it (the old
       "this one is now Session N" toast is gone); lists of sessions read newest first by number, as the columns do.
       A change shown beside a value is measured against the session held before it, skipping a blank column.
     - *A missed meeting.* A blank column before the last one used is headed "Missed" (dim). If the open session has
       nothing recorded yet and the coach types into a later blank column, the session moves there ("This is now
       Session 4. Session 3 stays blank, marked missed."). Typing into any other blank column — once the open session
       has values, or before it, to log a meeting forgotten at the time — records a session for that column:
       completed at once, credited to whoever recorded it, dated today when it comes after every session there, and
       otherwise a minute before the next session by column ("Session 3 recorded, dated just before Session 4. Open
       it from its column header to change the date."), so a meeting logged late never reads as the newest one: the
       latest values stay the session just held. Only an empty session still in progress, never completed before,
       moves, and only to a later column; the server refuses any other move (400), so a completed or reopened session
       keeps the number the dreamer has seen. Deleting or discarding an empty session frees its column; clearing a blank cell makes no session, and
       a session recorded by mistake can be reopened and, once emptied, discarded as before.
     - *Not a session.* A blank column is no row at all, so it never counts toward sessions held, cadence, "seen
       lately", credits or any other figure; every figure counts the sessions held as before.
     - *Number versus time.* Numbers and column order follow the slot. Whatever means time reads the sessions by
       date: the last session (coach dashboard, staff page, the dreamer's home), "since the last one-on-one", days
       since, first and last one-on-one in Ask the data, and the first-to-latest CARE change. The two agree unless a
       date is changed out of order.
     - *A date out of order.* The session date editor accepts any past date, so a meeting can be logged in its column
       after the fact; when the date falls before the session in the column before, or after the one in the column
       after, the toast says so calmly ("Session date updated. This is earlier than Session 3’s date. Session numbers
       stay as they are."). Numbers never change with a date.
     - *Never two in a column.* The server refuses a second session in a taken column (409 "Session 3 is already
       recorded.", backed by a unique index) and a column more than 50 past the highest (400). The workspace makes
       one column's session at a time and waits for it, so two quick entries into one blank column write into the
       same session.
     - *Sheet.* Six columns by default, counted from the highest column used, so a skip never lengthens the sheet,
       and while the open session is in progress in the last column there is always at least one blank column after
       it, so "go to the next one" works for a dreamer with six sessions or more without pressing + first;
       + adds one, × deletes an empty one still to come, any session but the open one can be hidden (#183). A
       missed column is never hidden or deleted: it is the record of the skip, and typing into it backfills it.
     - *Import.* *Coaching session history* takes an optional "Session #"; without it a row takes the column after
       the dreamer's highest, and a number already held is skipped. A row without one dated before the dreamer's
       latest session is refused with "This date is before their latest session, Session 9 (2026-12-14). Give its
       Session # to put it in the right column.", and a number more than 50 past the highest is refused, as in the
       app.
     - *Old databases.* The column is added at startup with no rebuild (nothing is copied, so no backup is needed),
       after every step that copies the database first. Existing sessions take the number they had, 1..N per dreamer
       by date, then id; a row written later without a slot (an older script, the demo seed) takes the next one.
     - *Tested:* `tests/api/session-slots.test.ts` (a move leaves a blank column that no figure counts, and the number
       reaches the grid, intention items, the dreamer and the coach dashboard; a completed session never moves and
       keeps its number when redated, and a reopened one cannot move; a move back or of a session with entries
       refused; two simultaneous records into one column make one session, dated just before the next; taken and
       out-of-reach columns refused; deleting frees a column; exports and the import's "Session #", a past-dated row
       without one and an out-of-reach one refused, and the last session, "since the last one-on-one" and the first
       and last one-on-one still by date after a past-dated import; a late entry in an earlier column then today's
       session completed: date order matches column order, the latest values and the last session are today's, for
       coach and dreamer; an old database numbered by date with the trigger and the unique index);
       `tests/unit/worksheetColumns.test.ts` (numbered columns with missed and later ones, the blank column always
       after an open last session, hidden sessions, what typing into a column does, and the note for a date out of
       column order);
       `tests/e2e/session-slots.spec.ts` (a past completed session's value changed in the grid with no edit step, ←
       and →; a skip moving the empty session, the column before reading Missed, and Session N + 1 on staff history
       and the dreamer's phone, with no + pressed first; typing twice into the Missed column recording one completed
       session dated just before the open one, opened from its header); `tests/e2e/session-worksheet.spec.ts`, `tests/e2e/intentions.spec.ts` (a completed
       session's items are marked in place) and `tests/api/credits-migration.test.ts` updated to the new behaviour.
     - *Supersedes* the read-only past sessions and *Edit values* of #183 and #180, the dim placeholders with nothing to
       type in of #183, and numbering sessions by date.

## Dummy accounts, added at will

The owner asked: "I would like to be add dummy accounts at will that don't require me to put in email addresses etc."

188. **A dummy account is added in one click, needs nothing typed, is tagged Dummy everywhere it is listed, never
     counts in a figure, and can be deleted with everything that is theirs.** *(Superseded in part by #189: dummies
     now take part in Dream Credits, and a Director may include them in figures. The parts marked below no longer
     hold.)*
     - *Adding.* People has **Add dummy account** in the Admin and the Director view. The dialog is filled in already:
       a made-up name unique in the realm (with a button for another), the Dreamer view, the coach (the person adding,
       if they coach or are a Director, who may coach people directly as in Add account; else the first coach) and
       their first org. **Create** adds it; a count of 1 to 20 adds that many
       at once, each with its own made-up name. A Director can give a dummy the Dreamer or Coach view; only an Admin
       can give it the Director view; no dummy ever has the Admin view, neither when added nor later on Edit (400). Adding uses the same function and rules as
       Add account (`admin.createAccount` with `dummy: true`), so a dummy dreamer gets a profile, its coach and its
       program like anyone else.
     - *Sign-in details.* The server makes the address and the password. The address is
       `dummy-<12 hex>@dummy.dreamcoach.invalid`: `.invalid` is reserved and can never receive mail, so nothing can
       ever be sent to a stranger, and the address can never collide with a real person's. The password is a readable
       random one, stored hashed like any other and shown once, with **Copy** for each and **Copy all** for a batch.
     - *Sign in as.* A dummy whose only view is Dreamer has **Sign in as** on People (Admin or Director, after a
       confirm): this browser's session ends and a new one starts as that dummy, so the owner sees the dreamer side.
       It is refused for any real account, for a dummy in another realm, and for a dummy coach or director: those can
       be given real people to coach or lead, and a one-click way into an account that sees real dreamers' records
       would be a side door around the password. For them the shown-once password is the way in. Each Sign in as is
       logged.
     - *Tagged.* `users.is_dummy` marks the account. People, the coach's dashboard, the Director's Dreamers and coach
       pages and a dreamer's staff page show a **Dummy** tag. A dummy still works fully on its own pages and in its
       coach's lists.
     - *Never counted.* *(Superseded in part by #189: "never" is now "not by default"; Dream Credits no longer
       refuse a dummy, and the Data export's **Include dummy accounts** tick became the one Include dummy data
       switch.)* One shared rule (`server/dummySql.ts`: `COUNTED`, `REAL`, `REAL_DREAMER`) leaves dummies out
       of every figure: the Director overview and coach rows, the coach's dashboard stats, team totals and month
       series, Explore, Ask the data, Dream Credits (a dummy cannot be turned on, enrolled or appear in requests or
       candidates; programs count only real people), survey recipients (unless **Include dummy accounts** is ticked
       when sending), the Orgs export's member counts and every other Data export (unless **Include dummy accounts**
       is ticked; KPI exports follow the same tick), Ask the data's survey figures (org head counts and who joined
       an org that was not sent a survey), the Admin assistant's counts (dummies are given as a separate
       `dummy_accounts` figure) and the public sample sign-in page (`/demo` lists and counts real sample people
       only: a dummy's password is not the shared sample one).
     - *Deleting.* **Delete** on a dummy's row and **Delete all dummy accounts** above the list, each after a confirm,
       remove the account and everything that is theirs (dreamer profile, dreams, sessions, intention items, journal
       entries, ratings, enrollments, credits) in one transaction, found from the schema's foreign keys so a table
       added later is covered. Their name on someone else's record where it is optional (who made or decided it) is
       cleared. A dummy still named where a name is required on a record that is not theirs (a session it ran as
       coach, a team task it created), or still the coach of a real dreamer (who would otherwise be left with no coach
       unseen), is not deleted: 409 with what holds it; Delete all deletes dummy dreamers first and lists any kept.
       As a safeguard, deleting never removes the realm's last Admin or last Director. Real accounts are never deleted this way (403), nor the account you are signed in with; a
       Director cannot delete a dummy with the Director (or Admin) view. #67's "no way to delete an account" still holds for real
       accounts.
     - *Realm.* Dummies belong to the realm of whoever adds them; the sample realm can have dummies of its own, and
       neither realm sees or deletes the other's.
     - *Logged.* A new table `account_audit` records each dummy added, deleted and signed in as (who, which, when);
       it keeps the names, so the log reads the same after a delete.
     - *Old databases.* `users.is_dummy` (default 0) is added at startup with no rebuild, after every step that copies
       the database first, so backups hold the database as it stood; `account_audit` is a new table.
     - *Tested:* `tests/api/dummy-accounts.test.ts` (one call with nothing given adds a dreamer with a coach, an org,
       a reserved address and a password that signs in; 1 to 20 at once, Director limits; every figure, Explore, Ask
       the data's tools, credits, survey recipients and exports leave dummies out while lists tag them; delete removes
       every row that is theirs and refuses real accounts; Sign in as for dummy dreamers only, logged; realms kept
       apart; Delete all keeps a dummy coach still named on a real session; /demo, the Orgs export, Ask the data's
       survey figures and the Admin assistant's counts leave dummies out; a Director is their dummy's default coach;
       no Admin view on Edit, and no delete of the last Admin or of a real dreamer's coach; an old database gains
       the column);
       `tests/e2e/dummy-accounts.spec.ts` (one click, the Dummy tag, three at once at 390px, signing in with the shown
       details, Sign in as, Delete all). `tests/api/kpis.test.ts` and `tests/api/credits-migration.test.ts` updated
       for the new export filter and column.

## Dummy data: take part in everything, filtered out by default, included at will

The owner asked: "I want to be able to test any feature with these dummy accounts. Even data stuff. Simply have them
filtered out by default, but allow directors to view this data, just present a simple notification anytime a director
tries to view dummy data to let them know it's dummy data. If dummy data is being included or displayed, there should
always be a visible indication of this on the screen. Dummy accounts should be eligible for dream credits and surveys
and everything else."

189. **A dummy account takes part in everything; its data is left out of every figure by default; the Director (and
     the Admin, where that view reads data) may include it with one switch, and the screen then always says so.**
     Supersedes the parts of #188 marked there.
     - *Taking part.* Nothing refuses a dummy any more. Dream Credits: a Director can enroll one, turn its credits on,
       add or remove credits, and approve or return its requests; the dummy sees its credits and asks like anyone
       (`creditsOnFor` no longer checks `is_dummy`). A person, enrollment or request opened by id is reached whoever it
       belongs to in the realm, so a dummy's request can always be decided. Surveys: a dummy receives a survey when
       **Include dummy accounts** is ticked on the send (kept: a send stays real people only unless asked), and then
       answers it like anyone, including newcomers' auto-enrolment under that same send. Groups, sessions, intention
       items, KPIs, the Admin assistant: unchanged, they never refused a dummy. Still true from #188: the Dummy tag,
       no Admin view, Sign in as for dummy dreamers only, deletable with everything that is theirs, realms apart.
     - *Filtered out by default.* `server/dummySql.ts` stays the one rule. `COUNTED`, `REAL` and `REAL_DREAMER` now
       read a per-request flag: every figure, chart, table of results and data source (Director overview and coach
       pages, the coach's dashboard stats, Explore, Ask the data and its team and credits data, survey results and
       response counts on the list and the survey, Dream Credits queue, badge, balances, candidates and program
       figures, KPI and other exports, the Admin assistant's counts) leaves dummies out unless the flag is on. Lists
       that name people (People, Dreamers, a coach's dreamers) keep listing dummies with the tag, as in #188.
       `ALWAYS_REAL*` ignore the flag where a dummy must never count: the public `/demo` page, a survey send without
       its tick, and the delete check for a real dreamer's coach.
     - *The switch.* **Include dummy data** is in the account menu and, small, on each data page (Director overview,
       Explore, Ask the data, Surveys, survey results and compare, Dream Credits and Programs, Data). It is one
       setting per browser (localStorage, read and written in try/catch; private browsing starts it off). While it
       is on the browser sends `x-dc-include-dummy: 1` with every request, and a file download (a plain link) adds
       `includeDummy=1`. The server honours either only when the view in use is Director or Admin
       (`mayIncludeDummy`); for a coach or dreamer, or the same person after switching to another view, it is
       ignored. `attachViewer` runs the rest of the request in `withDummies(flag)` (AsyncLocalStorage), so the flag
       follows Ask the data through its awaits and never reaches another request. `AuthState` says
       `includeDummy` (honoured now) and `dummyAccounts` (how many the realm has, Director and Admin only).
     - *Notification.* Turning the switch on shows a calm notice: "Dummy data is now included. This is dummy data,
       made up for testing." Opening a dummy's own data as a Director or Admin (their dreamer page, a session with
       them, their Dream Credits page, their survey answers) shows "This is dummy data, made up for testing." once per
       page visit, as a toast that never blocks. A dummy's survey answers also carry the line inside the dialog.
     - *Always visible.* While dummy data is included, a strip under the top bar of every Director and Admin page
       (and in presentation mode) reads **Including dummy data · Turn off**, at every width. Each figure, chart,
       table and answer that counts dummies carries **Includes dummy data**: the overview's cards and charts, the
       Explore result, each survey question (when the survey's recipients include a dummy, `includesDummy`), the data
       pages' switches, an Ask the data answer (`includesDummy`, with a note). Anywhere a dummy or its data is shown
       one by one (People, Dreamers, coach lists, survey answers and people, credit requests, balances, candidates,
       program enrollments, a dummy's credit and session pages) the Dummy tag is shown.
     - *Judgment call: the mark.* A figure is marked whenever dummy data is included and the realm has at least one
       dummy account, rather than working out for each figure whether a dummy's row happened to reach it. Most
       figures are averages or counts over everyone, so a dummy that exists is in them; telling the two apart per
       figure would mean a second count for every figure. Survey results and Ask the data, which know exactly, say so
       only when a dummy is really in them.
     - *Ask the data.* With dummy data included, the question's message tells the model that dummy accounts are
       counted along with real people, that their rows carry `"dummy": true`, and that it must say plainly that the
       answer includes dummy data. Every look-up result is passed through `markDummyRows`: a row whose person field
       (name, person, dreamer, owner, coach, who, assignee) is a dummy's name gets `"dummy": true`, and a result that
       names a dummy anywhere lists them in `dummyPeopleInThisResult`. The answer comes back with `includesDummy` and
       the note "This answer includes dummy data, made up for testing." Off, nothing about dummies reaches the model.
       Tested with the scripted model only.
     - *Exports.* With dummy data included, a Data export or survey CSV is named `…-with-dummy-data…` and gains a
       last column "Dummy account" (Yes for a dummy's row, matched by its email, else by its made-up name). The Orgs
       export has no person rows, so only its name says so; Project tasks hold no people's rows and are named as
       before.
     - *Deleting.* The cascade from #188 already takes every row whose `user_id` is the dummy's, so the enrollments,
       credit changes, requests, survey recipients and answers a dummy now has go with it (tested). New safety: a
       dummy (with the Director view) who decided or changed a real person's Dream Credits (a decided request, a credit
       change or its undo, an enrollment or attendance they recorded) is kept (409 `dummy_in_use`, "Dream Credits
       records of real people they decided or changed"), because clearing their name would leave that person's credit
       record without who did it.
     - *Anonymous surveys: the floor counts real people only.* Once an anonymous survey's results or CSV are narrowed
       (org, role, dates), fewer than five answers are withheld (the app's anonymity rule, see #76). Only real people who answered count
       toward those five, whatever the switch says: otherwise a Director could pad a small org with dummies, answer as
       them, and read the one real person's answer. An anonymous survey's CSV never gets the "Dummy account" column,
       since marking the made-up rows would single out the real ones.
     - *Groups.* A group's members, applicants and the people in a session are people lists: dummies are in them with
       the Dummy tag, and a group's member count is the length of that list. A session's figures (how many attended,
       the average wrap-up rating and how many rated, on the group page and in Ask the data's group and coach
       look-ups) count real people only unless dummy data is included. The live session room shows everyone in the
       room as it is, tagged, since the facilitator runs it with whoever is there.
     - *More places a dummy is tagged or left out.* A dummy coach on the Director overview's Coaches table and on their
       own coach page; Dream Team KPIs and a person's KPI page; the people in an org; the Needs attention list on My
       coaching; a program event's attendees (kept in the list whatever the switch says, since saving that list
       replaces it). The Orgs page and an org's header count members, dreamers and coaches as figures (real people
       only unless included, with the page switch and its mark), matching the Orgs export. On My coaching the tiles
       that narrow the list ("Show the 2 not seen") count the same people as the figures beside them, and the page has
       the switch and its mark for a Director. Ask the data's time to answer a survey reads real people's replies only,
       like the sent and answered counts beside it.
     - *Privacy and security.* The switch only adds dummy accounts' rows to what the viewer could already open; it
       never widens who sees what, and dummies are made-up people. Real people's experience is unchanged: they never
       see a dummy in a figure, and a dummy only reaches a real person's list where #188 already put it.
     - *Tested:* `tests/api/dummy-data.test.ts` (the filter follows the request's flag only; the header includes
       dummies for the Director and Admin views and is ignored for a coach, a dreamer and a switched view; a dummy
       receives and answers a survey whose results, counts and responses leave it out by default and show it tagged
       when included, with the CSV named and marked; Ask the data tells the model and marks rows, with the scripted
       model; exports named and marked, by link and by header; delete takes credits, requests and survey answers, and
       keeps a dummy Director named on a real person's credit record) and `tests/api/dummy-accounts.test.ts` (a dummy
       enrolled, turned on, given credits, making a request the Director approves; queue, badge, balances and program
       lists leave it out by default and show it tagged when included). `tests/e2e/dummy-data.spec.ts` (a dummy turned
       on in Dream Credits, requesting and answering a survey on the page; the Director turns on the switch from the
       menu: the notice, the strip on six pages, the Dreamers figure changing with its mark, the dummy's answers and
       request tagged, approving it, turning off from the strip; opening a dummy dreamer's page and credits shows the
       notice once and a real dreamer's does not; the dummy coach tagged on the overview and Dream Team KPIs, the dummy
       dreamer tagged in Needs attention with the page's mark; the strip at 390px with no sideways scroll). Also in
       `dummy-data.test.ts`: an anonymous survey sent to one real person and four dummies stays withheld when narrowed,
       switch or not, and its CSV has no dummy column; coaches, KPI people, group members and attendees and event
       attendees carry `isDummy`; a dummy's group session attendance and rating stay out of the session's figures by
       default; org counts follow the switch; a dummy's late survey reply leaves Ask the data's time to answer
       unchanged by default.
