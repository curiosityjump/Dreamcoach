import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { randomId } from './ids.ts';

export type DB = Database.Database;

/** Column list of the dreams table, shared by SCHEMA (fresh databases) and the Dream Journal migration. */
const DREAMS_COLUMNS = `
  id INTEGER PRIMARY KEY,                 -- new dreams: randomId() (they can be private); older ones keep theirs
  dreamer_id INTEGER NOT NULL REFERENCES dreamers(id),
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',   -- "Describe the experience of living this dream"
  horizon TEXT CHECK (horizon IS NULL OR horizon IN ('during_program','within_year','years_1_3','years_3_5','years_5_plus')),
  target_month TEXT CHECK (target_month IS NULL OR target_month GLOB '[0-9][0-9][0-9][0-9]-[01][0-9]'),
  life_area TEXT,                         -- validated by the API against shared/dreams.ts
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','on_hold','let_go')),
  is_focus INTEGER NOT NULL DEFAULT 0 CHECK (is_focus IN (0,1)),
  is_private INTEGER NOT NULL DEFAULT 0 CHECK (is_private IN (0,1)),
  sort_order INTEGER NOT NULL DEFAULT 0,  -- canonical order within a dreamer; never sent to clients
  achieved_at TEXT,                       -- derived, see ACHIEVED_AT_SQL
  created_by INTEGER REFERENCES users(id),-- NULL for dreams that existed before the Dream Journal
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (NOT (is_private = 1 AND is_focus = 1))`;

/**
 * Column list of the dreamers table, shared by SCHEMA and the Dream Credits rebuild that adds 'dropped'.
 * program_id is the person's current or most recent program; their history is in program_enrollments.
 */
const DREAMERS_COLUMNS = `
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL UNIQUE REFERENCES users(id),
  coach_user_id INTEGER REFERENCES users(id),
  program_id INTEGER NOT NULL REFERENCES programs(id),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','completed','dropped')),
  joined_on TEXT NOT NULL,
  about TEXT`;
const DREAMERS_COLUMN_NAMES = 'id, user_id, coach_user_id, program_id, status, joined_on, about';

/**
 * When a dream counts as achieved ("Living it"): its earliest 100% update. For a shared dream only shared
 * updates count (DECISIONS #10); for an Only-me dream, which staff never load, any update counts.
 * Correlated on the outer table "dreams".
 */
export const ACHIEVED_AT_SQL = `(SELECT MIN(p.occurred_at) FROM dream_progress p
  WHERE p.dream_id = dreams.id AND p.value >= 100 AND (p.is_private = 0 OR dreams.is_private = 1))`;

/**
 * Canonical order of a dreamer's dreams (pass the table alias): the timeline, shortest term first, as
 * timelineSortKey in shared/dreams.ts. A target month counts as the timeframe it falls in from this month (UTC):
 * up to 12 months away (or past) within a year, up to 36 1–3 years, up to 60 3–5 years, beyond 5+. Within a timeframe
 * the earlier month comes first and dreams with no month after; then the order they were added.
 */
export const DREAM_ORDER = (a = 'dreams') => {
  const monthsAway = `((CAST(substr(${a}.target_month, 1, 4) AS INTEGER) - CAST(strftime('%Y', 'now') AS INTEGER)) * 12
    + CAST(substr(${a}.target_month, 6, 2) AS INTEGER) - CAST(strftime('%m', 'now') AS INTEGER))`;
  return `CASE WHEN ${a}.target_month IS NOT NULL THEN
      CASE WHEN ${monthsAway} <= 12 THEN 1 WHEN ${monthsAway} <= 36 THEN 2 WHEN ${monthsAway} <= 60 THEN 3 ELSE 4 END
    ELSE CASE ${a}.horizon WHEN 'during_program' THEN 0 WHEN 'within_year' THEN 1 WHEN 'years_1_3' THEN 2 WHEN 'years_3_5' THEN 3 WHEN 'years_5_plus' THEN 4 ELSE 5 END END,
    COALESCE(${a}.target_month, '9999-99'), ${a}.sort_order, ${a}.created_at, ${a}.id`;
};

/**
 * Defence in depth for Only-me dreams: a shared row can never sit under one, whatever code path wrote it, and a
 * dream cannot become Only me while it still holds a shared row. These should never fire in normal use.
 */
const guardPair = (name: string, table: string) => `
CREATE TRIGGER IF NOT EXISTS trg_${name}_private_dream_ins BEFORE INSERT ON ${table}
  WHEN NEW.is_private = 0 AND EXISTS (SELECT 1 FROM dreams d WHERE d.id = NEW.dream_id AND d.is_private = 1)
  BEGIN SELECT RAISE(ABORT, 'shared row under a private dream'); END;
CREATE TRIGGER IF NOT EXISTS trg_${name}_private_dream_upd BEFORE UPDATE OF is_private, dream_id ON ${table}
  WHEN NEW.is_private = 0 AND EXISTS (SELECT 1 FROM dreams d WHERE d.id = NEW.dream_id AND d.is_private = 1)
  BEGIN SELECT RAISE(ABORT, 'shared row under a private dream'); END;`;
const GUARD_TRIGGERS = `
${guardPair('progress', 'dream_progress')}
${guardPair('action', 'actions')}
${guardPair('journal', 'journal_entries')}
CREATE TRIGGER IF NOT EXISTS trg_dream_private_guard BEFORE UPDATE OF is_private ON dreams
  WHEN NEW.is_private = 1 AND (
       EXISTS (SELECT 1 FROM dream_progress p WHERE p.dream_id = NEW.id AND p.is_private = 0)
    OR EXISTS (SELECT 1 FROM actions a WHERE a.dream_id = NEW.id AND a.is_private = 0)
    OR EXISTS (SELECT 1 FROM journal_entries j WHERE j.dream_id = NEW.id AND j.is_private = 0))
  BEGIN SELECT RAISE(ABORT, 'shared row under a private dream'); END;`;

/** When a dreamer means to do an action: Today / This weekend / a picked date, the day it resolved to, an optional time. */
const ACTION_TIMELINE_COLUMNS = `timeline_kind TEXT CHECK (timeline_kind IS NULL OR timeline_kind IN ('today','weekend','date')),
  timeline_date TEXT,
  timeline_time TEXT`;

/**
 * Intention items (owner decision #179; they were "actions" and, separately, "intentions" before): the table keeps its
 * name `actions`. Under a dream, a rating category (the four CARE areas plus Commitment, Follow Through and Satisfaction), both or
 * neither. status: 'active' (+), 'archived' (− inactive) or 'completed' (done).
 */
const ACTIONS_COLUMNS = `
  id INTEGER PRIMARY KEY,
  dreamer_id INTEGER NOT NULL REFERENCES dreamers(id),
  title TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','completed','archived')),
  dream_id INTEGER REFERENCES dreams(id),
  category TEXT CHECK (category IS NULL OR category IN ('contribution','alignment','relationships','energy','commitment','follow_through','satisfaction')),
  is_private INTEGER NOT NULL DEFAULT 0 CHECK (is_private IN (0,1)),
  created_by INTEGER NOT NULL REFERENCES users(id),
  session_id INTEGER REFERENCES coaching_sessions(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  completed_at TEXT,
  archived_at TEXT,
  updated_at TEXT NOT NULL,
  hidden_with_dream INTEGER NOT NULL DEFAULT 0,
  ${ACTION_TIMELINE_COLUMNS},
  sort_order INTEGER NOT NULL DEFAULT 0,
  -- 1: an intention of #177 brought over by the #179 migration. Those could never be marked done when they were
  -- named, so follow-through leaves them out (DECISIONS #182); everything else treats them like any other item.
  from_intention INTEGER NOT NULL DEFAULT 0 CHECK (from_intention IN (0,1))
`;
const ACTION_COLUMN_NAMES = 'id, dreamer_id, title, details, status, dream_id, category, is_private, created_by, session_id, created_at, completed_at, archived_at, updated_at, hidden_with_dream, timeline_kind, timeline_date, timeline_time';

const ACTION_UPDATES_COLUMNS = `
  id INTEGER PRIMARY KEY,
  action_id INTEGER NOT NULL REFERENCES actions(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_by INTEGER NOT NULL REFERENCES users(id),
  session_id INTEGER REFERENCES coaching_sessions(id) ON DELETE SET NULL,
  occurred_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  occurred_on TEXT
`;

export const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS programs (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  slot_labels TEXT NOT NULL,      -- JSON array of 4 labels
  slot_guidance TEXT NOT NULL,    -- JSON array of 4 guidance strings
  starts_on TEXT NOT NULL,
  ends_on TEXT NOT NULL,
  is_demo INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  -- The view a person lands in when they sign in. Which views they MAY use is in "views".
  role TEXT NOT NULL CHECK (role IN ('dreamer','coach','director')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  views TEXT NOT NULL DEFAULT '[]',     -- JSON array of enabled views: dreamer / coach / director
  is_demo INTEGER NOT NULL DEFAULT 0,   -- sample-data accounts live in their own realm, apart from real people
  -- A dummy account (owner decision #188): made up for practice, with a never-deliverable address; kept out of
  -- every figure, Dream Credits and survey lists by default, and deleted outright with all its data.
  is_dummy INTEGER NOT NULL DEFAULT 0 CHECK (is_dummy IN (0,1))
);

-- Nothing else in SCHEMA may mention 'dropped' on dreamers: databases from before Dream Credits rebuild it in openDatabase.
CREATE TABLE IF NOT EXISTS dreamers (
${DREAMERS_COLUMNS}
);

-- The Dream Journal: any number of dreams per dreamer. Nothing else in SCHEMA may mention the columns below:
-- on a database from before the Dream Journal this statement is a no-op and the table is rebuilt in openDatabase.
CREATE TABLE IF NOT EXISTS dreams (
${DREAMS_COLUMNS}
);

CREATE TABLE IF NOT EXISTS coaching_sessions (
  id INTEGER PRIMARY KEY,
  dreamer_id INTEGER NOT NULL REFERENCES dreamers(id),
  coach_user_id INTEGER NOT NULL REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress','completed')),
  occurred_at TEXT NOT NULL,
  completed_at TEXT,
  notes TEXT NOT NULL DEFAULT '',
  focus TEXT NOT NULL DEFAULT '',
  actions_reviewed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  -- The worksheet column this session fills, "Session N" everywhere (owner decision #187); unique per dreamer.
  slot INTEGER CHECK (slot IS NULL OR slot >= 1)
);
CREATE INDEX IF NOT EXISTS idx_sessions_dreamer ON coaching_sessions(dreamer_id, occurred_at);

-- A self check-in groups several entries made together by the dreamer.
CREATE TABLE IF NOT EXISTS check_ins (
  id INTEGER PRIMARY KEY,
  dreamer_id INTEGER NOT NULL REFERENCES dreamers(id),
  occurred_at TEXT NOT NULL,
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ratings (
  id INTEGER PRIMARY KEY,
  dreamer_id INTEGER NOT NULL REFERENCES dreamers(id),
  category TEXT NOT NULL CHECK (category IN ('contribution','alignment','relationships','energy','commitment','follow_through','satisfaction')),
  value INTEGER NOT NULL CHECK (value BETWEEN 0 AND 10),
  occurred_at TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('session','self')),
  session_id INTEGER REFERENCES coaching_sessions(id) ON DELETE CASCADE,
  check_in_id INTEGER REFERENCES check_ins(id) ON DELETE CASCADE,
  recorded_by INTEGER NOT NULL REFERENCES users(id),
  is_private INTEGER NOT NULL DEFAULT 0 CHECK (is_private IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ratings_dreamer ON ratings(dreamer_id, category, occurred_at);
-- One SHARED value per session cell (session values are upserts). Private rows are unconstrained: the
-- dreamer can always hide a session value, even one the coach re-entered after an earlier one was hidden.
DROP INDEX IF EXISTS idx_ratings_session_cat;
DROP INDEX IF EXISTS idx_ratings_session_cat_v2;
CREATE UNIQUE INDEX IF NOT EXISTS idx_ratings_session_cat_v3 ON ratings(session_id, category) WHERE session_id IS NOT NULL AND is_private = 0;

CREATE TABLE IF NOT EXISTS dream_progress (
  id INTEGER PRIMARY KEY,
  dreamer_id INTEGER NOT NULL REFERENCES dreamers(id),
  dream_id INTEGER NOT NULL REFERENCES dreams(id),
  value INTEGER NOT NULL CHECK (value BETWEEN 0 AND 100),
  occurred_at TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('session','self')),
  session_id INTEGER REFERENCES coaching_sessions(id) ON DELETE CASCADE,
  check_in_id INTEGER REFERENCES check_ins(id) ON DELETE CASCADE,
  recorded_by INTEGER NOT NULL REFERENCES users(id),
  is_private INTEGER NOT NULL DEFAULT 0 CHECK (is_private IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  hidden_with_dream INTEGER NOT NULL DEFAULT 0  -- 1 = was shared until its dream was made Only me; never serialized
);
CREATE INDEX IF NOT EXISTS idx_progress_dream ON dream_progress(dream_id, occurred_at);
DROP INDEX IF EXISTS idx_progress_session_dream;
DROP INDEX IF EXISTS idx_progress_session_dream_v2;
CREATE UNIQUE INDEX IF NOT EXISTS idx_progress_session_dream_v3 ON dream_progress(session_id, dream_id) WHERE session_id IS NOT NULL AND is_private = 0;

CREATE TABLE IF NOT EXISTS journal_entries (
  id INTEGER PRIMARY KEY,
  dreamer_id INTEGER NOT NULL REFERENCES dreamers(id),
  body TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  is_private INTEGER NOT NULL DEFAULT 0 CHECK (is_private IN (0,1)),
  source TEXT NOT NULL CHECK (source IN ('session','self')),
  session_id INTEGER REFERENCES coaching_sessions(id) ON DELETE SET NULL,
  check_in_id INTEGER REFERENCES check_ins(id) ON DELETE SET NULL,
  rating_id INTEGER UNIQUE REFERENCES ratings(id) ON DELETE CASCADE,
  progress_id INTEGER UNIQUE REFERENCES dream_progress(id) ON DELETE CASCADE,
  dream_id INTEGER REFERENCES dreams(id),
  category TEXT CHECK (category IS NULL OR category IN ('contribution','alignment','relationships','energy','commitment','follow_through','satisfaction')),
  author_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'note' CHECK (kind IN ('note','milestone')),
  hidden_with_dream INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_journal_dreamer ON journal_entries(dreamer_id, occurred_at);

CREATE TABLE IF NOT EXISTS actions (${ACTIONS_COLUMNS});
CREATE INDEX IF NOT EXISTS idx_actions_dreamer ON actions(dreamer_id, status);

-- Updates under an intention item (owner decision #179): short "→" lines that make up the journey, written in a session
-- or in between. No privacy flag of their own: an update is visible exactly when its intention item is.
CREATE TABLE IF NOT EXISTS action_updates (${ACTION_UPDATES_COLUMNS});
CREATE INDEX IF NOT EXISTS idx_action_updates ON action_updates(action_id, occurred_at);

CREATE TABLE IF NOT EXISTS auth_sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  private_unlocked_until TEXT,
  active_view TEXT
);
CREATE INDEX IF NOT EXISTS idx_auth_user ON auth_sessions(user_id);

CREATE TABLE IF NOT EXISTS login_attempts (
  key TEXT PRIMARY KEY,
  failures INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT
);

CREATE TABLE IF NOT EXISTS orgs (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  is_demo INTEGER NOT NULL DEFAULT 0,
  archived_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS org_members (
  org_id INTEGER NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (org_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_org_members_user ON org_members(user_id);

-- A link that lets someone create an account straight into an org, with the views it grants.
CREATE TABLE IF NOT EXISTS invite_links (
  id INTEGER PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,
  org_id INTEGER NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  label TEXT NOT NULL DEFAULT '',
  views TEXT NOT NULL DEFAULT '["dreamer"]',
  coach_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,  -- new dreamers start with this coach
  active INTEGER NOT NULL DEFAULT 1,
  max_uses INTEGER,
  expires_at TEXT,
  uses INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Dream Accelerator / Dream Circle groups and their live sessions.
CREATE TABLE IF NOT EXISTS groups (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'circle',          -- accelerator | circle
  description TEXT NOT NULL DEFAULT '',
  org_id INTEGER REFERENCES orgs(id) ON DELETE SET NULL,
  facilitator_user_id INTEGER NOT NULL REFERENCES users(id),
  accepting INTEGER NOT NULL DEFAULT 1,          -- open to applications
  flow TEXT NOT NULL DEFAULT '[]',               -- the group's usual session flow (JSON steps)
  is_demo INTEGER NOT NULL DEFAULT 0,
  archived_at TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS group_members (
  group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'applied',        -- applied | member | declined
  note TEXT NOT NULL DEFAULT '',
  applied_at TEXT NOT NULL,
  decided_at TEXT,
  PRIMARY KEY (group_id, user_id)
);
CREATE TABLE IF NOT EXISTS group_sessions (
  id INTEGER PRIMARY KEY,
  group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'live',           -- live | ended
  flow TEXT NOT NULL DEFAULT '[]',
  current_step INTEGER NOT NULL DEFAULT 0,
  started_by INTEGER NOT NULL REFERENCES users(id),
  started_at TEXT NOT NULL,
  ended_at TEXT,
  plan_id INTEGER REFERENCES session_plans(id) ON DELETE SET NULL,  -- the library plan it was started from, if any
  plan_name TEXT NOT NULL DEFAULT '',            -- that plan's name at the time (shown, and offered when saving back)
  facilitator_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL  -- who ran the group when it started: with Directors, the only people who see names on poll answers. NULL (older rows) = the group's facilitator
);
CREATE TABLE IF NOT EXISTS group_session_attendees (
  session_id INTEGER NOT NULL REFERENCES group_sessions(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'requested',      -- requested | approved | declined
  requested_at TEXT NOT NULL,
  decided_at TEXT,
  checked_in_at TEXT,                            -- the dreamer says they have done their check-in
  rating INTEGER,
  rating_comment TEXT NOT NULL DEFAULT '',
  rated_at TEXT,
  at_block TEXT,                                 -- NULL = following the facilitator; else the id of the part they are looking at
  brought_seq INTEGER NOT NULL DEFAULT 0,        -- goes up each time the facilitator brings this person back
  was_in INTEGER NOT NULL DEFAULT 0,             -- 1 once they have been let in (so "taken out" reads differently from "not let in")
  PRIMARY KEY (session_id, user_id)
);
-- Reusable session plans: a coach's or Director's own library. blocks is JSON (see shared/types PlanBlock).
CREATE TABLE IF NOT EXISTS session_plans (
  id INTEGER PRIMARY KEY,
  owner_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  blocks TEXT NOT NULL DEFAULT '[]',
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_session_plans_owner ON session_plans(owner_user_id);
-- One answer per person per poll part of a session. value is JSON: option id, option ids, a number, or text.
CREATE TABLE IF NOT EXISTS group_poll_answers (
  session_id INTEGER NOT NULL REFERENCES group_sessions(id) ON DELETE CASCADE,
  block_id TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  value TEXT NOT NULL,
  answered_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (session_id, block_id, user_id)
);

-- Team project management (coaches and directors).
CREATE TABLE IF NOT EXISTS projects (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT 'teal',
  org_id INTEGER REFERENCES orgs(id) ON DELETE SET NULL,
  is_demo INTEGER NOT NULL DEFAULT 0,
  archived_at TEXT,
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS project_columns (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  position INTEGER NOT NULL,
  is_done INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  column_id INTEGER NOT NULL REFERENCES project_columns(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  assignee_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  due_on TEXT,
  priority TEXT NOT NULL DEFAULT 'normal',
  labels TEXT NOT NULL DEFAULT '[]',
  checklist TEXT NOT NULL DEFAULT '[]',
  position REAL NOT NULL DEFAULT 0,
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT,
  due_kind TEXT NOT NULL DEFAULT 'target' CHECK (due_kind IN ('target','deadline')),  -- a date is a target unless someone says it is a deadline
  rev INTEGER NOT NULL DEFAULT 1,                                                      -- goes up with every content change (the overwrite check)
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(project_id, column_id, position);
-- Ideas for later: a team-wide parking place, off the boards and out of every list.
CREATE TABLE IF NOT EXISTS team_ideas (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  rev INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_team_ideas_realm ON team_ideas(is_demo, created_at);
-- Each coach's and Director's own top 3 of open team tasks.
CREATE TABLE IF NOT EXISTS team_priorities (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  rank INTEGER NOT NULL CHECK (rank BETWEEN 1 AND 3),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, rank),
  UNIQUE (user_id, task_id)
);
-- Think out loud's bot guard: a person who reached the hourly cap is paused until a Director resumes them.
CREATE TABLE IF NOT EXISTS team_ai_pauses (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  paused_at TEXT NOT NULL,
  calls INTEGER NOT NULL
);
-- Think out loud's caps (per person per hour, and per day for the whole demo realm): who asked and when, nothing else.
-- No words and no plan are kept. Rows older than two days are dropped as new ones come in.
CREATE TABLE IF NOT EXISTS team_ai_calls (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  is_demo INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL,          -- milliseconds since 1970
  hourly INTEGER NOT NULL DEFAULT 1  -- 0 once a Director resumed the person (still counts toward the demo's day)
);
CREATE INDEX IF NOT EXISTS idx_team_ai_calls_user ON team_ai_calls(user_id, hourly, at);
CREATE INDEX IF NOT EXISTS idx_team_ai_calls_realm ON team_ai_calls(is_demo, at);
CREATE TABLE IF NOT EXISTS task_comments (
  id INTEGER PRIMARY KEY,
  task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  author_id INTEGER NOT NULL REFERENCES users(id),
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Staff KPIs: coaches and Directors set their own measures and log values over time.
CREATE TABLE IF NOT EXISTS kpis (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('coach','director')),
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  unit TEXT NOT NULL DEFAULT '',
  direction TEXT NOT NULL DEFAULT 'up' CHECK (direction IN ('up','down')),
  target REAL,
  cadence TEXT NOT NULL DEFAULT 'monthly' CHECK (cadence IN ('weekly','monthly','quarterly')),
  archived_at TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,  -- the owner, or a Director who set it for them
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_kpis_user ON kpis(user_id);
-- Dream Team KPI review: a session a Director runs with one coach or Director.
CREATE TABLE IF NOT EXISTS kpi_reviews (
  id INTEGER PRIMARY KEY,
  subject_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  director_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'live' CHECK (status IN ('live','completed')),
  notes TEXT NOT NULL DEFAULT '',
  private_notes TEXT NOT NULL DEFAULT '',  -- Directors only; never sent to the person being reviewed
  commitments TEXT NOT NULL DEFAULT '[]',  -- JSON: [{ id, text, done }]
  started_at TEXT NOT NULL,
  completed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_kpi_reviews_subject ON kpi_reviews(subject_user_id, started_at);
CREATE TABLE IF NOT EXISTS kpi_review_items (
  review_id INTEGER NOT NULL REFERENCES kpi_reviews(id) ON DELETE CASCADE,
  kpi_id INTEGER NOT NULL REFERENCES kpis(id) ON DELETE CASCADE,
  comment TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (review_id, kpi_id)
);
CREATE TABLE IF NOT EXISTS kpi_entries (
  id INTEGER PRIMARY KEY,
  kpi_id INTEGER NOT NULL REFERENCES kpis(id) ON DELETE CASCADE,
  value REAL NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  occurred_at TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'self' CHECK (source IN ('self','review')),
  review_id INTEGER REFERENCES kpi_reviews(id) ON DELETE CASCADE,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_kpi_entries_kpi ON kpi_entries(kpi_id, occurred_at);

CREATE TABLE IF NOT EXISTS surveys (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','open','closed')),
  anonymous INTEGER NOT NULL DEFAULT 0,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  sent_at TEXT,
  closed_at TEXT
);

CREATE TABLE IF NOT EXISTS survey_questions (
  id INTEGER PRIMARY KEY,
  survey_id INTEGER NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  type TEXT NOT NULL,             -- validated by the API (see SurveyQuestionType)
  prompt TEXT NOT NULL,
  options TEXT NOT NULL DEFAULT '[]',
  low_label TEXT NOT NULL DEFAULT '',
  high_label TEXT NOT NULL DEFAULT '',
  required INTEGER NOT NULL DEFAULT 0,
  qkey TEXT NOT NULL DEFAULT '',  -- stable key other questions' "show if" rules point at
  help TEXT NOT NULL DEFAULT '',
  config TEXT NOT NULL DEFAULT '{}'  -- JSON: min, max, allowOther, showIf
);
CREATE INDEX IF NOT EXISTS idx_survey_questions ON survey_questions(survey_id, position);

CREATE TABLE IF NOT EXISTS survey_recipients (
  survey_id INTEGER NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  org_id INTEGER REFERENCES orgs(id) ON DELETE SET NULL,
  sent_at TEXT NOT NULL,
  submitted_at TEXT,
  first_submitted_at TEXT,        -- the first submission, set once; Dream Credits use it (a later edit never moves it)
  PRIMARY KEY (survey_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_survey_recipients_user ON survey_recipients(user_id);

CREATE TABLE IF NOT EXISTS survey_answers (
  survey_id INTEGER NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
  question_id INTEGER NOT NULL REFERENCES survey_questions(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  value TEXT NOT NULL,            -- JSON: string, number, boolean or string[]
  PRIMARY KEY (question_id, user_id)
);
`;

/**
 * Dream Credits tables (additive; created when missing). Kinds, reasons and board answers are validated by the API
 * (shared/credits.ts) rather than by CHECKs, so a new value never needs a table rebuild; statuses that indexes
 * and money depend on are checked here too. Realm comes from users.is_demo / programs.is_demo.
 * Nothing here may be created before the dreamers rebuild in openDatabase.
 */
const CREDITS_SCHEMA = `
-- Scheduled Dream Series events (Inspiration Sessions, workshops, Dream Manager Sessions...).
CREATE TABLE IF NOT EXISTS program_events (
  id INTEGER PRIMARY KEY,
  program_id INTEGER NOT NULL REFERENCES programs(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'other',      -- inspiration | workshop | dream_manager | other
  starts_at TEXT NOT NULL,                 -- UTC ISO
  ends_at TEXT,
  location TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_program_events_program ON program_events(program_id, starts_at);

-- Who came to a program event (recorded by the Director).
CREATE TABLE IF NOT EXISTS program_event_attendance (
  event_id INTEGER NOT NULL REFERENCES program_events(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  recorded_by INTEGER REFERENCES users(id),
  recorded_at TEXT NOT NULL,
  PRIMARY KEY (event_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_program_event_attendance_user ON program_event_attendance(user_id);

-- A person's history in programs (join, drop, rejoin, complete), and where Dream Credits are turned on.
-- Rejoining adds a new row; the 2,000 cap is per (user, program) across all of that person's rows.
CREATE TABLE IF NOT EXISTS program_enrollments (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  program_id INTEGER NOT NULL REFERENCES programs(id),
  status TEXT NOT NULL DEFAULT 'enrolled' CHECK (status IN ('enrolled','dropped','completed')),
  started_on TEXT NOT NULL,                -- YYYY-MM-DD
  ended_on TEXT,                           -- the date dropped or completed
  drop_reason TEXT,                        -- chose_to_leave | left_company | other
  drop_note TEXT NOT NULL DEFAULT '',
  credits_on INTEGER NOT NULL DEFAULT 0 CHECK (credits_on IN (0,1)),
  credits_from_month TEXT,                 -- YYYY-MM: the first month that can earn
  credits_on_at TEXT,
  credits_off_at TEXT,
  credits_off_note TEXT NOT NULL DEFAULT '',
  credits_gaps TEXT NOT NULL DEFAULT '[]', -- JSON [{offAt, onAt}]: earlier periods credits were off (turned back on since)
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_program_enrollments_user ON program_enrollments(user_id, program_id);
CREATE INDEX IF NOT EXISTS idx_program_enrollments_program ON program_enrollments(program_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_program_enrollments_one_open ON program_enrollments(user_id, program_id) WHERE status = 'enrolled';

-- Director changes to a person's credits. Undo is a soft delete (undone_at).
CREATE TABLE IF NOT EXISTS credit_adjustments (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  program_id INTEGER NOT NULL REFERENCES programs(id),
  kind TEXT NOT NULL,                      -- add | remove | count_month | forfeit
  month TEXT,                              -- YYYY-MM, for count_month
  amount INTEGER NOT NULL DEFAULT 0 CHECK (amount >= 0),
  reason TEXT NOT NULL DEFAULT '',
  reason_visible INTEGER NOT NULL DEFAULT 0 CHECK (reason_visible IN (0,1)),
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  undone_at TEXT,
  undone_by INTEGER REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_credit_adjustments_user ON credit_adjustments(user_id, program_id);

-- Withdrawal requests. Requested -> Approved or Returned (with a note); the dreamer may cancel while Requested.
CREATE TABLE IF NOT EXISTS credit_requests (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  dream_text TEXT NOT NULL,
  dream_id INTEGER REFERENCES dreams(id) ON DELETE SET NULL,
  amount INTEGER NOT NULL CHECK (amount >= 1),
  board TEXT NOT NULL,                     -- yes | not_yet | not_willing | please_add
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','approved','returned','cancelled')),
  director_note TEXT NOT NULL DEFAULT '',
  decided_by INTEGER REFERENCES users(id), -- the Director, or the dreamer for a cancel
  decided_at TEXT,
  created_at TEXT NOT NULL,
  month TEXT NOT NULL                      -- YYYY-MM, the Eastern month of created_at (the 400-a-month limit)
);
CREATE INDEX IF NOT EXISTS idx_credit_requests_user ON credit_requests(user_id, month);
CREATE INDEX IF NOT EXISTS idx_credit_requests_status ON credit_requests(status, created_at);
`;

/** Admin assistant tables (additive; created when missing). No password, secret or transcript is ever stored here. */
const ADMIN_ASSISTANT_SCHEMA = `
-- Wrong "Confirm it's you" passwords, counted per signed-in session (a hash of its token), so one session's
-- wrong guesses never lock out another session (the demo director account is shared by everyone).
CREATE TABLE IF NOT EXISTS step_up_failures (
  session_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  times TEXT NOT NULL,          -- JSON: epoch ms of each wrong password in the last 15 minutes
  last_at TEXT NOT NULL,
  locked_until TEXT
);
-- A proposed plan, waiting for Run or Cancel. Bound to one person and one signed-in session; short-lived.
CREATE TABLE IF NOT EXISTS admin_assistant_plans (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_hash TEXT NOT NULL,
  command TEXT NOT NULL,
  steps TEXT NOT NULL,          -- JSON: the validated steps exactly as shown (no secrets: passwords are made at Run)
  message TEXT,                 -- the copy-ready message with placeholders such as {{password:1}}
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS admin_assistant_audit (
  id INTEGER PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  user_name TEXT NOT NULL,
  is_demo INTEGER NOT NULL,
  command TEXT NOT NULL,
  steps TEXT NOT NULL,          -- JSON: each step's action, non-secret arguments and result
  outcome TEXT NOT NULL CHECK (outcome IN ('done','failed')),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_admin_assistant_audit ON admin_assistant_audit(is_demo, created_at);
-- Dummy accounts (owner decision #188): who made, signed in as, or deleted one, and when. Names are copied, so a
-- line stays readable after the dummy is gone. No password is ever stored here.
CREATE TABLE IF NOT EXISTS account_audit (
  id INTEGER PRIMARY KEY,
  actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  actor_name TEXT NOT NULL,
  is_demo INTEGER NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('dummy_created','dummy_deleted','dummy_sign_in')),
  target_user_id INTEGER,       -- no foreign key: the line outlives a deleted dummy
  target_name TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_account_audit ON account_audit(is_demo, created_at);
-- Explore: a Director's saved analyses (an analysis name and its settings, never any figures). One person's own.
CREATE TABLE IF NOT EXISTS saved_views (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  is_demo INTEGER NOT NULL,
  visitor TEXT NOT NULL DEFAULT '', -- sample data only: which sign-in saved it (a hash of the session), '' for real data
  name TEXT NOT NULL,
  tool TEXT NOT NULL,
  input TEXT NOT NULL,          -- JSON: the analysis settings, exactly as the analysis takes them
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_saved_views_user ON saved_views(user_id, is_demo);
`;

export function openDatabase(file: string): DB {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA);
  // Orgs release: databases written before it hold only the sample data, so everything in them is "demo".
  const cols = (t: string) => (db.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name);
  if (!cols('users').includes('views')) {
    db.exec(`ALTER TABLE users ADD COLUMN views TEXT NOT NULL DEFAULT '[]';
             ALTER TABLE users ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0;
             UPDATE users SET views = '["' || role || '"]', is_demo = 1;`);
  }
  if (!cols('programs').includes('is_demo')) db.exec('ALTER TABLE programs ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0; UPDATE programs SET is_demo = 1;');
  // Surveys v2: free-form question types (the old table had a CHECK on type), per-question settings,
  // survey settings, and saved drafts. Rebuilt with foreign keys off so existing answers keep pointing at it.
  if (!cols('survey_questions').includes('qkey')) {
    db.pragma('foreign_keys = OFF');
    db.pragma('legacy_alter_table = ON');
    db.transaction(() => {
      db.exec(`ALTER TABLE survey_questions RENAME TO survey_questions_old;
        CREATE TABLE survey_questions (
          id INTEGER PRIMARY KEY, survey_id INTEGER NOT NULL REFERENCES surveys(id) ON DELETE CASCADE, position INTEGER NOT NULL,
          type TEXT NOT NULL, prompt TEXT NOT NULL, options TEXT NOT NULL DEFAULT '[]', low_label TEXT NOT NULL DEFAULT '',
          high_label TEXT NOT NULL DEFAULT '', required INTEGER NOT NULL DEFAULT 0, qkey TEXT NOT NULL DEFAULT '',
          help TEXT NOT NULL DEFAULT '', config TEXT NOT NULL DEFAULT '{}');
        INSERT INTO survey_questions (id, survey_id, position, type, prompt, options, low_label, high_label, required, qkey)
          SELECT id, survey_id, position, type, prompt, options, low_label, high_label, required, 'q' || id FROM survey_questions_old;
        DROP TABLE survey_questions_old;
        CREATE INDEX IF NOT EXISTS idx_survey_questions ON survey_questions(survey_id, position);`);
    })();
    db.pragma('legacy_alter_table = OFF');
    db.pragma('foreign_keys = ON');
  }
  if (!cols('surveys').includes('settings')) db.exec(`ALTER TABLE surveys ADD COLUMN settings TEXT NOT NULL DEFAULT '{}'; ALTER TABLE surveys ADD COLUMN audience TEXT;`);
  if (!cols('survey_recipients').includes('draft')) db.exec('ALTER TABLE survey_recipients ADD COLUMN draft TEXT; ALTER TABLE survey_recipients ADD COLUMN started_at TEXT;');
  if (!cols('auth_sessions').includes('active_view')) db.exec('ALTER TABLE auth_sessions ADD COLUMN active_view TEXT');
  // Admin assistant: "Confirm it's you" marks one session elevated for a short while; plans and the audit trail.
  if (!cols('auth_sessions').includes('elevated_until')) db.exec('ALTER TABLE auth_sessions ADD COLUMN elevated_until TEXT');
  db.exec(ADMIN_ASSISTANT_SCHEMA);
  // Columns added after the first release; CREATE TABLE IF NOT EXISTS leaves older databases without them.
  const sessionCols = (db.prepare('PRAGMA table_info(coaching_sessions)').all() as { name: string }[]).map((c) => c.name);
  if (!sessionCols.includes('actions_reviewed')) db.exec('ALTER TABLE coaching_sessions ADD COLUMN actions_reviewed INTEGER NOT NULL DEFAULT 0');
  // Live sessions v2: plans, polls and positions. Additive only: no existing row is rewritten.
  if (!cols('group_sessions').includes('plan_id')) db.exec(`ALTER TABLE group_sessions ADD COLUMN plan_id INTEGER REFERENCES session_plans(id) ON DELETE SET NULL; ALTER TABLE group_sessions ADD COLUMN plan_name TEXT NOT NULL DEFAULT '';`);
  if (!cols('group_session_attendees').includes('at_block')) db.exec(`ALTER TABLE group_session_attendees ADD COLUMN at_block TEXT; ALTER TABLE group_session_attendees ADD COLUMN brought_seq INTEGER NOT NULL DEFAULT 0;`);
  if (!cols('group_sessions').includes('facilitator_user_id')) db.exec('ALTER TABLE group_sessions ADD COLUMN facilitator_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL');
  if (!cols('saved_views').includes('visitor')) db.exec(`ALTER TABLE saved_views ADD COLUMN visitor TEXT NOT NULL DEFAULT ''`);
  // The "by coach" reading once stored as coach_basis "caseload" is now called "assigned" (DECISIONS #173): saved views
  // keep working. The analysis settings also accept the old value, for links made before.
  db.prepare(`UPDATE saved_views SET input = replace(input, '"coach_basis":"caseload"', '"coach_basis":"assigned"') WHERE input LIKE '%"coach_basis":"caseload"%'`).run();
  if (!cols('group_session_attendees').includes('was_in')) db.exec('ALTER TABLE group_session_attendees ADD COLUMN was_in INTEGER NOT NULL DEFAULT 0');
  // Dream Journal: dreams lose the fixed four slots (the CHECK and UNIQUE on slot need a table rebuild). Every
  // existing dream keeps its id, title, description, dates and achieved badge; its slot becomes its place in the
  // list and its rough timeframe, and it becomes a focus dream, so staff screens show what they showed before.
  // Built as "create new, copy, drop old, rename" with foreign keys off, so rows in other tables keep pointing
  // at the same ids; a failure rolls the whole step back.
  if (cols('dreams').includes('slot')) {
    // This step cannot be undone by the previous release (it needs dreams.slot), so a full copy of the database
    // as it stood is written next to it first. Rolling back = stop, put that file back, start the old release
    // (docs/VERIFICATION.md). No copy, no migration: the server refuses to start instead.
    backupBeforeDreamJournal(db, file);
    db.pragma('foreign_keys = OFF');
    try {
      // Only links into dreams are judged, and only against how they stood before: an unrelated oddity
      // elsewhere in an old database must not stop the server from starting.
      const brokenLinks = () => (db.prepare('PRAGMA foreign_key_check').all() as { parent: string }[]).filter((v) => v.parent === 'dreams').length;
      db.transaction(() => {
        const before = (db.prepare('SELECT COUNT(*) AS n FROM dreams').get() as { n: number }).n;
        const brokenBefore = brokenLinks();
        db.exec(`
          DROP TABLE IF EXISTS dreams_new;
          CREATE TABLE dreams_new (${DREAMS_COLUMNS});
          INSERT INTO dreams_new (id, dreamer_id, title, description, horizon, target_month, life_area, status,
                                  is_focus, is_private, sort_order, achieved_at, created_by, created_at, updated_at)
            SELECT id, dreamer_id, title, description,
                   CASE slot WHEN 1 THEN 'within_year' WHEN 2 THEN 'within_year' WHEN 3 THEN 'years_3_5' ELSE 'years_5_plus' END,
                   NULL, NULL, 'active', 1, 0, slot, achieved_at, NULL, created_at, updated_at
            FROM dreams;
          DROP TABLE dreams;
          ALTER TABLE dreams_new RENAME TO dreams;
        `);
        const after = (db.prepare('SELECT COUNT(*) AS n FROM dreams').get() as { n: number }).n;
        if (after !== before) throw new Error('Dream Journal migration: dream count changed');
        if (brokenLinks() > brokenBefore) throw new Error('Dream Journal migration: foreign key check failed');
      })();
    } finally {
      db.pragma('foreign_keys = ON');
    }
  }
  // "During the program" (owner decision #173): the horizon CHECK on dreams gains 'during_program', which needs a
  // table rebuild (same steps as above: a backup copy first, foreign keys off, create new / copy / drop old / rename
  // in one transaction, row count and links into dreams compared with before). Every row and id stays as it was. The
  // guard triggers read dreams, so they are dropped first and created again below (GUARD_TRIGGERS).
  const dreamsSql = (db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'dreams'`).get() as { sql: string } | undefined)?.sql ?? '';
  if (!dreamsSql.includes("'during_program'")) {
    backupBefore(db, file, 'during-program', 'During the program migration');
    db.pragma('foreign_keys = OFF');
    try {
      const brokenLinks = () => (db.prepare('PRAGMA foreign_key_check').all() as { parent: string }[]).filter((v) => v.parent === 'dreams').length;
      db.transaction(() => {
        const before = (db.prepare('SELECT COUNT(*) AS n FROM dreams').get() as { n: number }).n;
        const brokenBefore = brokenLinks();
        const names = 'id, dreamer_id, title, description, horizon, target_month, life_area, status, is_focus, is_private, sort_order, achieved_at, created_by, created_at, updated_at';
        for (const t of ['progress', 'action', 'journal', 'intention']) db.exec(`DROP TRIGGER IF EXISTS trg_${t}_private_dream_ins; DROP TRIGGER IF EXISTS trg_${t}_private_dream_upd;`);
        db.exec(`
          DROP TRIGGER IF EXISTS trg_dream_private_guard;
          DROP TRIGGER IF EXISTS trg_dream_private_guard_intentions;
          DROP TABLE IF EXISTS dreams_new;
          CREATE TABLE dreams_new (${DREAMS_COLUMNS});
          INSERT INTO dreams_new (${names}) SELECT ${names} FROM dreams;
          DROP TABLE dreams;
          ALTER TABLE dreams_new RENAME TO dreams;
        `);
        const after = (db.prepare('SELECT COUNT(*) AS n FROM dreams').get() as { n: number }).n;
        if (after !== before) throw new Error('During the program migration: dream count changed');
        if (brokenLinks() > brokenBefore) throw new Error('During the program migration: foreign key check failed');
      })();
    } finally {
      db.pragma('foreign_keys = ON');
    }
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_dreams_dreamer ON dreams(dreamer_id, sort_order)');
  // Dream Credits: dreamers.status gains 'dropped' (the CHECK needs a table rebuild, same steps as the Dream Journal:
  // a backup copy first, foreign keys off, create new / copy / drop old / rename in one transaction, then the row
  // count and the links into and out of dreamers are compared with how they stood before). Ids never change.
  const dreamersSql = (db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'dreamers'`).get() as { sql: string } | undefined)?.sql ?? '';
  if (!dreamersSql.includes("'dropped'")) {
    backupBefore(db, file, 'dropped-status', 'Dream Credits migration');
    db.pragma('foreign_keys = OFF');
    try {
      const brokenLinks = () => (db.prepare('PRAGMA foreign_key_check').all() as { table: string; parent: string }[])
        .filter((v) => v.parent === 'dreamers' || v.table === 'dreamers').length;
      db.transaction(() => {
        const before = (db.prepare('SELECT COUNT(*) AS n FROM dreamers').get() as { n: number }).n;
        const brokenBefore = brokenLinks();
        db.exec(`
          DROP TABLE IF EXISTS dreamers_new;
          CREATE TABLE dreamers_new (${DREAMERS_COLUMNS});
          INSERT INTO dreamers_new (${DREAMERS_COLUMN_NAMES}) SELECT ${DREAMERS_COLUMN_NAMES} FROM dreamers;
          DROP TABLE dreamers;
          ALTER TABLE dreamers_new RENAME TO dreamers;
        `);
        const after = (db.prepare('SELECT COUNT(*) AS n FROM dreamers').get() as { n: number }).n;
        if (after !== before) throw new Error('Dream Credits migration: dreamer count changed');
        if (brokenLinks() > brokenBefore) throw new Error('Dream Credits migration: foreign key check failed');
      })();
    } finally {
      db.pragma('foreign_keys = ON');
    }
  }
  // Dream Credits tables. When program_enrollments is new, every existing dreamer gets one row for the program they
  // are in (completed stays completed, anything else is enrolled), with credits off; created in the same
  // transaction, so a later start never backfills again (people added since then are enrolled by the app).
  const hadEnrollments = !!db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'program_enrollments'`).get();
  db.transaction(() => {
    db.exec(CREDITS_SCHEMA);
    if (!hadEnrollments) {
      const now = nowIso();
      db.prepare(`INSERT INTO program_enrollments (user_id, program_id, status, started_on, created_at, updated_at)
        SELECT d.user_id, d.program_id, CASE d.status WHEN 'completed' THEN 'completed' WHEN 'dropped' THEN 'dropped' ELSE 'enrolled' END,
               d.joined_on, ?, ?
        FROM dreamers d
        WHERE NOT EXISTS (SELECT 1 FROM program_enrollments e WHERE e.user_id = d.user_id)
        ORDER BY d.id`).run(now, now);
    }
  })();
  if (!cols('program_enrollments').includes('credits_gaps')) db.exec(`ALTER TABLE program_enrollments ADD COLUMN credits_gaps TEXT NOT NULL DEFAULT '[]'`);
  // The first submission of each survey answer, used by Dream Credits; before this release only the latest was kept,
  // so the latest is the best value there is.
  if (!cols('survey_recipients').includes('first_submitted_at')) {
    db.exec('ALTER TABLE survey_recipients ADD COLUMN first_submitted_at TEXT; UPDATE survey_recipients SET first_submitted_at = submitted_at WHERE submitted_at IS NOT NULL;');
  }

  if (!cols('journal_entries').includes('kind')) db.exec(`ALTER TABLE journal_entries ADD COLUMN kind TEXT NOT NULL DEFAULT 'note' CHECK (kind IN ('note','milestone'))`);
  for (const t of ['journal_entries', 'dream_progress', 'actions']) {
    if (!cols(t).includes('hidden_with_dream')) db.exec(`ALTER TABLE ${t} ADD COLUMN hidden_with_dream INTEGER NOT NULL DEFAULT 0`);
  }
  // Action timelines (DECISIONS #175): three nullable columns; every existing action simply has no timeline.
  if (!cols('actions').includes('timeline_kind')) {
    db.exec(ACTION_TIMELINE_COLUMNS.split(',\n').map((c) => `ALTER TABLE actions ADD COLUMN ${c.trim()};`).join('\n'));
  }
  migrateIntentionItems(db, file);
  // A database that took the #179 step before the follow-through flag existed (test builds only): add it, unset.
  if (!cols('actions').includes('from_intention')) db.exec('ALTER TABLE actions ADD COLUMN from_intention INTEGER NOT NULL DEFAULT 0 CHECK (from_intention IN (0,1))');
  migrateFollowThrough(db, file);
  // The day an update happened, as its writer picked it (owner decision #186). Additive: updates written before it
  // keep NULL and are read as the day of their moment where the viewer is, as they were shown until now.
  if (!cols('action_updates').includes('occurred_on')) db.exec('ALTER TABLE action_updates ADD COLUMN occurred_on TEXT');
  // Numbered session columns (owner decision #187): after every step that copies the database first, so each copy
  // holds the database exactly as it stood.
  migrateSessionSlots(db, cols('coaching_sessions'));
  // Dummy accounts (owner decision #188): one additive column, every existing account real (0). No rebuild and nothing
  // copied; after every step that copies the database first, so each copy holds the database exactly as it stood.
  if (!cols('users').includes('is_dummy')) db.exec('ALTER TABLE users ADD COLUMN is_dummy INTEGER NOT NULL DEFAULT 0 CHECK (is_dummy IN (0,1))');
  // Team projects: date kinds, the revision check and stable checklist step ids. Existing rows keep every value they
  // had; each date starts as a target and each task at rev 1.
  if (!cols('tasks').includes('due_kind')) db.exec(`ALTER TABLE tasks ADD COLUMN due_kind TEXT NOT NULL DEFAULT 'target' CHECK (due_kind IN ('target','deadline'))`);
  if (!cols('tasks').includes('rev')) db.exec('ALTER TABLE tasks ADD COLUMN rev INTEGER NOT NULL DEFAULT 1');
  if (!cols('tasks').includes('updated_by')) db.exec('ALTER TABLE tasks ADD COLUMN updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL');
  ensureChecklistIds(db);
  db.exec(GUARD_TRIGGERS);
  // "Achieved" is derived from the shared history (DECISIONS #10). Earlier versions followed the latest write, so a
  // database they wrote can hold a badge that no longer matches its rows; derive it again (dreams that match are
  // left untouched, and updated_at never moves for a derived badge).
  db.exec(`UPDATE dreams SET achieved_at = ${ACHIEVED_AT_SQL} WHERE achieved_at IS NOT ${ACHIEVED_AT_SQL}`);
  return db;
}

/**
 * Numbered session columns (owner decision #187): each coaching session keeps the worksheet column it fills in
 * `coaching_sessions.slot`, so a missed meeting leaves its column blank and the next one stays "Session 4".
 * Additive (one nullable column, no rebuild, nothing copied, so no backup is needed): existing sessions take the
 * number they had, 1..N per dreamer in date order. A unique index keeps two sessions out of one column, and any row
 * written without a slot (an import, the demo seed, an older script) takes the column after the dreamer's highest.
 */
function migrateSessionSlots(db: DB, sessionCols: string[]) {
  db.transaction(() => {
    if (!sessionCols.includes('slot')) db.exec('ALTER TABLE coaching_sessions ADD COLUMN slot INTEGER CHECK (slot IS NULL OR slot >= 1)');
    // Numbered exactly as "Session N" was derived until now: date, then id. Only rows without a slot are touched,
    // after the highest slot the dreamer already has.
    const unslotted = db.prepare('SELECT id, dreamer_id FROM coaching_sessions WHERE slot IS NULL ORDER BY dreamer_id, occurred_at, id').all() as { id: number; dreamer_id: number }[];
    if (unslotted.length) {
      const highest = new Map((db.prepare('SELECT dreamer_id, MAX(slot) AS m FROM coaching_sessions WHERE slot IS NOT NULL GROUP BY dreamer_id').all() as { dreamer_id: number; m: number }[]).map((r) => [r.dreamer_id, r.m]));
      const set = db.prepare('UPDATE coaching_sessions SET slot = ? WHERE id = ?');
      for (const r of unslotted) {
        const next = (highest.get(r.dreamer_id) ?? 0) + 1;
        highest.set(r.dreamer_id, next);
        set.run(next, r.id);
      }
    }
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_sessions_slot ON coaching_sessions(dreamer_id, slot);
      CREATE TRIGGER IF NOT EXISTS trg_session_slot_default AFTER INSERT ON coaching_sessions WHEN NEW.slot IS NULL
      BEGIN
        UPDATE coaching_sessions SET slot = (SELECT COALESCE(MAX(slot), 0) + 1 FROM coaching_sessions WHERE dreamer_id = NEW.dreamer_id)
        WHERE id = NEW.id;
      END;`);
  })();
}

/**
 * Intention items (owner decision #179): actions and the intentions of #177 become one thing, kept in `actions`.
 * - `actions.category` gains Commitment and Satisfaction and the table gains `sort_order`: the CHECK needs a rebuild
 *   (create new / copy / drop old / rename, foreign keys off, in one transaction; every id and value stays).
 * - Every row of `intentions` becomes an intention item (is_active 1 -> 'active', 0 -> 'archived' with archived_at its
 *   last change), keeping its id unless an action already holds it, its dreamer, dream or area, words, who named it,
 *   the session, its order, privacy and hidden_with_dream, and its times; every `intention_updates` row moves to
 *   `action_updates` with its id. Then both old tables are dropped.
 * A backup copy of the database is written first (`.before-intention-items-<time>.bak`); row counts are compared.
 * The guard triggers are dropped here and created again by GUARD_TRIGGERS afterwards.
 */
function migrateIntentionItems(db: DB, file: string) {
  const sqlOf = (name: string) => (db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?`).get(name) as { sql: string } | undefined)?.sql ?? '';
  const rebuild = !sqlOf('actions').includes("'commitment'");
  const hasIntentions = sqlOf('intentions') !== '';
  if (!rebuild && !hasIntentions) return;
  backupBefore(db, file, 'intention-items', 'Intention items migration');
  db.pragma('foreign_keys = OFF');
  try {
    const brokenLinks = () => (db.prepare('PRAGMA foreign_key_check').all() as { table: string; parent: string }[])
      .filter((v) => v.parent === 'actions' || v.table === 'actions' || v.table === 'action_updates').length;
    const count = (t: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n;
    db.transaction(() => {
      const brokenBefore = brokenLinks();
      const actionsBefore = count('actions');
      const intentionsBefore = hasIntentions ? count('intentions') : 0;
      const updatesBefore = count('action_updates') + (hasIntentions ? count('intention_updates') : 0);
      for (const t of ['action', 'intention']) db.exec(`DROP TRIGGER IF EXISTS trg_${t}_private_dream_ins; DROP TRIGGER IF EXISTS trg_${t}_private_dream_upd;`);
      db.exec('DROP TRIGGER IF EXISTS trg_dream_private_guard; DROP TRIGGER IF EXISTS trg_dream_private_guard_intentions;');
      if (rebuild) {
        db.exec(`
          DROP TABLE IF EXISTS actions_new;
          CREATE TABLE actions_new (${ACTIONS_COLUMNS});
          INSERT INTO actions_new (${ACTION_COLUMN_NAMES}) SELECT ${ACTION_COLUMN_NAMES} FROM actions;
          DROP TABLE actions;
          ALTER TABLE actions_new RENAME TO actions;
          CREATE INDEX IF NOT EXISTS idx_actions_dreamer ON actions(dreamer_id, status);
        `);
      }
      if (hasIntentions) {
        const rows = db.prepare('SELECT * FROM intentions ORDER BY id').all() as {
          id: number; dreamer_id: number; dream_id: number | null; category: string | null; title: string; is_active: number; is_private: number;
          hidden_with_dream: number; sort_order: number; created_by: number; session_id: number | null; created_at: string; updated_at: string;
        }[];
        const taken = db.prepare('SELECT 1 FROM actions WHERE id = ?');
        const insert = db.prepare(`INSERT INTO actions (id, dreamer_id, title, details, status, dream_id, category, is_private, created_by, session_id,
            created_at, completed_at, archived_at, updated_at, hidden_with_dream, sort_order, from_intention) VALUES (?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, 1)`);
        const moveUpdates = db.prepare(`INSERT INTO action_updates (id, action_id, body, created_by, session_id, occurred_at, created_at, updated_at)
            SELECT id, ?, body, created_by, session_id, occurred_at, created_at, updated_at FROM intention_updates WHERE intention_id = ?`);
        for (const r of rows) {
          let id = r.id;
          while (taken.get(id)) id = randomId();
          insert.run(id, r.dreamer_id, r.title, r.is_active ? 'active' : 'archived', r.dream_id, r.category, r.is_private, r.created_by, r.session_id,
            r.created_at, r.is_active ? null : r.updated_at, r.updated_at, r.hidden_with_dream, r.sort_order);
          moveUpdates.run(id, r.id);
        }
        db.exec('DROP TABLE intention_updates; DROP TABLE intentions;');
      }
      // One order for each dreamer's items, the order they were named in: the old actions all held 0 and the
      // intentions their own 1..n, so without this every old action would sort before every former intention.
      db.exec(`UPDATE actions SET sort_order = (SELECT rn FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY dreamer_id ORDER BY created_at, id) AS rn FROM actions) o WHERE o.id = actions.id)`);
      if (count('actions') !== actionsBefore + intentionsBefore) throw new Error('Intention items migration: the number of items changed');
      if (count('action_updates') !== updatesBefore) throw new Error('Intention items migration: the number of updates changed');
      if (brokenLinks() > brokenBefore) throw new Error('Intention items migration: foreign key check failed');
    })();
  } finally {
    db.pragma('foreign_keys = ON');
  }
}

/** The tables whose category CHECK lists the rating categories. */
const RATING_CATEGORY_TABLES = ['ratings', 'journal_entries', 'actions'] as const;

/**
 * Follow Through (owner decision #185): a seventh rating category, between Commitment and Satisfaction. Every table
 * whose CHECK lists the categories (ratings, journal_entries, actions) is rebuilt once from its own stored CREATE with
 * 'follow_through' added to the list: create new / copy / drop old / rename, foreign keys off, in one transaction,
 * after a full copy of the database (`.before-follow-through-<time>.bak`). Every row, id and column stays as it was;
 * the row counts and the links into and out of each table are compared with how they stood before. Indexes on those
 * tables are created again from their stored SQL; triggers (which read these tables) are dropped first and created
 * again afterwards from their stored SQL (GUARD_TRIGGERS runs after this too).
 */
function migrateFollowThrough(db: DB, file: string) {
  const sqlOf = (name: string) => (db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?`).get(name) as { sql: string } | undefined)?.sql ?? '';
  const stale = RATING_CATEGORY_TABLES.filter((t) => sqlOf(t).includes("'satisfaction'") && !sqlOf(t).includes("'follow_through'"));
  if (!stale.length) return;
  backupBefore(db, file, 'follow-through', 'Follow Through migration');
  db.pragma('foreign_keys = OFF');
  try {
    const tables = new Set<string>(stale);
    const brokenLinks = () => (db.prepare('PRAGMA foreign_key_check').all() as { table: string; parent: string }[])
      .filter((v) => tables.has(v.parent) || tables.has(v.table)).length;
    const count = (t: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n;
    db.transaction(() => {
      const brokenBefore = brokenLinks();
      const triggers = db.prepare(`SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND sql IS NOT NULL`).all() as { name: string; sql: string }[];
      for (const t of triggers) db.exec(`DROP TRIGGER IF EXISTS "${t.name}"`);
      for (const table of stale) {
        const before = count(table);
        const indexes = db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = ? AND sql IS NOT NULL`).all(table) as { sql: string }[];
        const created = sqlOf(table)
          .replace(/^CREATE TABLE\s+(?:IF NOT EXISTS\s+)?(?:"[^"]+"|\w+)/i, `CREATE TABLE ${table}_new`)
          .replaceAll("'commitment','satisfaction'", "'commitment','follow_through','satisfaction'");
        if (!created.includes("'follow_through'")) throw new Error(`Follow Through migration: the category list of ${table} was not found`);
        db.exec(`DROP TABLE IF EXISTS ${table}_new;`);
        db.exec(created);
        db.exec(`INSERT INTO ${table}_new SELECT * FROM ${table}; DROP TABLE ${table}; ALTER TABLE ${table}_new RENAME TO ${table};`);
        for (const ix of indexes) db.exec(ix.sql);
        if (count(table) !== before) throw new Error(`Follow Through migration: the number of rows in ${table} changed`);
      }
      for (const t of triggers) db.exec(t.sql);
      if (brokenLinks() > brokenBefore) throw new Error('Follow Through migration: foreign key check failed');
    })();
  } finally {
    db.pragma('foreign_keys = ON');
  }
}

/** Writes `<database>.before-dream-journal-<time>.bak` (a complete, consistent SQLite file) and returns its path. */
function backupBeforeDreamJournal(db: DB, file: string): string | null {
  return backupBefore(db, file, 'dream-journal', 'Dream Journal migration');
}

/**
 * Writes `<database>.before-<slug>-<time>.bak` (a complete, consistent SQLite file) before a one-way step and returns
 * its path. No copy, no migration: the server refuses to start instead (override: DC_SKIP_MIGRATION_BACKUP=1).
 */
function backupBefore(db: DB, file: string, slug: string, label: string): string | null {
  if (file === ':memory:' || process.env.DC_SKIP_MIGRATION_BACKUP === '1') return null;
  const target = `${file}.before-${slug}-${new Date().toISOString().replace(/[:.]/g, '-')}.bak`;
  try {
    db.prepare('VACUUM INTO ?').run(target);
  } catch (e) {
    throw new Error(`${label}: could not write a backup to ${target} (${(e as Error).message}). Nothing was changed. Free some space, or set DC_SKIP_MIGRATION_BACKUP=1 if you have your own backup.`);
  }
  console.log(`${label}: the database as it was is kept at ${target}`);
  return target;
}

/** A short random id for a checklist step, unique within its task. */
export function newStepId(taken: Iterable<string> = []): string {
  const used = new Set(taken);
  for (;;) {
    const id = randomUUID().slice(0, 8);
    if (!used.has(id)) return id;
  }
}

/**
 * Gives every checklist step a stable id. Returns the same array when nothing was missing. Texts, ticks and order are
 * never changed; a step without usable text is left exactly as it is apart from the id.
 */
export function withStepIds<T extends object>(items: T[]): { items: (T & { id: string })[]; changed: boolean } {
  const used = new Set<string>();
  let changed = false;
  const out = items.map((it) => {
    const item = (it && typeof it === 'object' ? it : { text: String(it ?? ''), done: false }) as T & { id?: unknown };
    if (item !== it) changed = true;
    if (typeof item.id === 'string' && item.id && !used.has(item.id)) { used.add(item.id); return item as T & { id: string }; }
    changed = true;
    const id = newStepId(used);
    used.add(id);
    return { ...item, id };
  });
  return { items: out, changed };
}

/**
 * Adds ids to checklist steps written before steps had them (and by the seed). Idempotent; `rev` and `updated_at`
 * do not move, and a checklist that cannot be read is left alone.
 */
export function ensureChecklistIds(db: DB): number {
  const rows = db.prepare(`SELECT id, checklist FROM tasks WHERE checklist NOT IN ('[]', '')`).all() as { id: number; checklist: string }[];
  const upd = db.prepare('UPDATE tasks SET checklist = ? WHERE id = ?');
  let n = 0;
  db.transaction(() => {
    for (const r of rows) {
      let list: unknown;
      try { list = JSON.parse(r.checklist); } catch { continue; }
      if (!Array.isArray(list)) continue;
      const { items, changed } = withStepIds(list as object[]);
      if (changed) { upd.run(JSON.stringify(items), r.id); n++; }
    }
  })();
  return n;
}

export function nowIso(): string {
  return new Date().toISOString();
}
