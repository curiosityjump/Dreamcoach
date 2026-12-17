# Security notes and known limitations

This is a working prototype with real, server-enforced access control — not a
cosmetic mock-up. It is **not** yet suitable for real residents' or employees'
personal information. This document is honest about the gap.

## What is real today

- Password authentication with scrypt hashing and constant-time comparison.
- Opaque session tokens in `httpOnly`, `SameSite=Lax` cookies; 24h idle expiry;
  logout destroys the session server-side.
- Login and "Show private" attempts are rate-limited (5 failures → 60 s lockout).
- Role- and assignment-based authorization resolved in one place (`resolveScope`);
  unauthorized dreamers return 404 to prevent enumeration.
- Private rows are filtered in SQL for every read, count and aggregate; staff can
  never create or toggle private data. Covered by automated tests.
- Input validation with zod on every write; JSON body size limit; no stack traces
  returned to clients. Future-dated entries are rejected.
- Private rows leave no trace for staff: random ids for privatizable rows (no
  countable gaps), owner-only markers omitted from staff payloads, and staff
  writes that never update, delete or cascade into a dreamer's private entries
  or notes.
- The private unlock expires 30 minutes after the last real interaction. The
  idle time is reported by the dreamer's own browser (`x-dc-idle`); that is a
  convenience against walking away from an open screen, not a defence against
  the account owner, who knows the password anyway.

## Before handling real personal data

1. **Transport & deployment.** Serve over HTTPS only and set
   `DC_SECURE_COOKIES=1`. Put the process behind a reverse proxy with HSTS, and
   add a CSRF defense for cookie auth (the API currently relies on `SameSite=Lax`
   and JSON content-type; add a double-submit token or Origin check).
2. **Secrets & accounts.** Replace the uniform demo password with per-user
   onboarding (invite + set password), password strength rules, reset flow, and
   ideally SSO/MFA via the organization's identity provider. Remove the
   `/api/auth/demo-accounts` endpoint and the login-page account picker.
3. **Encryption at rest.** SQLite file is plaintext. Use full-disk/volume
   encryption at minimum; consider SQLCipher or a managed Postgres with
   encryption and backups. Journal entries are sensitive free text.
4. **Audit & admin.** Add an audit log for staff reads of dreamer data, admin
   tooling for account lifecycle (add/remove dreamers and coaches, offboarding,
   data export/deletion requests), and retention policies.
5. **Session hardening.** Rotate tokens on privilege changes, add device/session
   lists ("sign out everywhere"), shorter idle expiry for staff, and consider
   requiring re-authentication for the private unlock after a password change.
6. **Rate limiting & abuse.** Current lockout is in-memory-per-database; add
   IP-based throttling at the proxy and alerting on repeated failures.
7. **Backups & recovery.** Automated encrypted backups and a tested restore.
8. **Privacy review.** Confirm with program leadership what the Director should
   see (currently: everything shared, by design) and whether coaches should see
   dreamers' email addresses (currently shown in profile).
9. **Accessibility & browser QA.** The UI uses semantic controls and keyboard
   navigation for the grid and rating inputs, but has not had a formal WCAG audit
   or cross-browser testing beyond Chromium.
10. **Dependencies.** Pin and scan dependencies; set up CI running typecheck,
    API tests and the E2E suite.

## Think out loud: what goes to an outside service

Think out loud (team projects, staff only) is the one feature that sends content to a third
party. When a coach or Director presses "Sort it out", the server sends Anthropic's API the
person's own words, today's date, the team's first names and roles, and the team's open projects,
tasks and ideas for later (capped; see DECISIONS #69). It is off unless `ANTHROPIC_API_KEY` is
set; with it, the demo realm uses the model too, limited to 200 plans a day for all demo accounts
together (DECISIONS #72).

- **Never sent:** task comments, and anything from the dreamer side of the app. The context is
  built from the team tables only.
- **Names:** every word of every dreamer's name (first name, last name, a one-word name, any
  order, case or accents) and their email address is kept out. A task, step, idea, project name,
  column or label that mentions a dreamer is sent only as a placeholder; in the person's own words
  each name becomes "[name removed]". **Limit:** a nickname, a misspelt name or a description of
  someone without their name is not caught, and a teammate's name that a dreamer shares is kept.
  The screen says what is sent and asks staff to leave dreamers out. Treat the box like an email
  to an outside supplier.
- **Stored:** nothing on the server between plan and set-up, and nothing from a request in the
  logs; the caps keep only who asked and when (`team_ai_calls`, two days). The draft and the plan
  in progress are kept in the person's browser until set-up. Anthropic's own retention applies to
  what it receives.
- **Abuse and cost:** 60 requests per person per hour, then a pause until a Director resumes
  (DECISIONS #71); 200 a day for the whole demo; one request at a time per person; a request is
  held to 300,000 characters and its body to 512 KB.

## Functional limitations of the prototype

- Invite links are bearer links: anyone holding an active link can create an account with the views
  it grants. Keep coach and director links private, set use limits or expiry dates, and pause links
  when they are not in use. There is no email verification or password-reset email; a Director sets
  a new password from People.
- Dummy accounts (DECISIONS #188) have addresses under the reserved `.invalid` domain, so nothing can
  ever be mailed to them, and server-made passwords that are stored hashed and shown once. **Sign in as**
  works only for a dummy whose only view is Dreamer, in the signed-in person's realm, for an Admin or a
  Director; it is refused for every real account and for dummy coaches and directors (who could be given
  real people), and each use is logged in `account_audit`. Deleting is refused for real accounts.
- Include dummy data (DECISIONS #189) is a request header the browser sends; the server honours it only
  in the Director or Admin view, so a coach or dreamer sending it changes nothing they see. It only adds
  dummy accounts' rows to figures the viewer could already open; it never widens who sees what. Deleting
  a dummy Director who decided or changed a real person's Dream Credits is refused (409), so that record
  keeps who did it.
- An anonymous survey's floor (answers withheld under five once results are narrowed) counts real people
  only, whatever the switch says, so dummies whose answers a Director wrote can never bring a small group
  over it; an anonymous survey's CSV never marks which rows are dummies.
- Anonymous surveys hide names in results and exports, but answers are stored with the account id.
  True anonymity would need unlinkable storage.
- Surveys notify people only inside the app (a small prompt in the top bar); nothing is emailed.

- Single program and organization; no multi-tenant separation.
- Dreams cannot be marked private (see DECISIONS.md #1); coaches have no private
  notes (#3).
- No notifications, email, calendar integration or file attachments.
- Light theme only; no offline mode.
- Timestamps are stored in UTC and shown in the browser's local time; the seed
  writes its times for a program running in US Eastern time.
- The demo database lives in `data/dreamcoach.db`; `npm run seed` resets it.
- The demo accounts are shared by everyone trying the demo, so what one visitor writes in the sample data is seen
  by the next, as on any shared demo. Explore's saved views are the exception: they belong to the sign-in that
  saved them, are cleared after 14 days untouched, and the sample realm holds at most 2,000; Explore's run limit
  (120 a minute) is per sign-in there (DECISIONS #116).
