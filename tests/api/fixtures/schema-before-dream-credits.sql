-- The whole schema as it was before Dream Credits (dreamers.status without 'dropped', no program_enrollments,
-- no survey_recipients.first_submitted_at). Used by tests/api/credits-migration.test.ts. Do not edit.
CREATE TABLE programs (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  slot_labels TEXT NOT NULL,      -- JSON array of 4 labels
  slot_guidance TEXT NOT NULL,    -- JSON array of 4 guidance strings
  starts_on TEXT NOT NULL,
  ends_on TEXT NOT NULL,
  is_demo INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  -- The view a person lands in when they sign in. Which views they MAY use is in "views".
  role TEXT NOT NULL CHECK (role IN ('dreamer','coach','director')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  views TEXT NOT NULL DEFAULT '[]',     -- JSON array of enabled views: dreamer / coach / director
  is_demo INTEGER NOT NULL DEFAULT 0    -- sample-data accounts live in their own realm, apart from real people
);

CREATE TABLE dreamers (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL UNIQUE REFERENCES users(id),
  coach_user_id INTEGER REFERENCES users(id),
  program_id INTEGER NOT NULL REFERENCES programs(id),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','completed')),
  joined_on TEXT NOT NULL,
  about TEXT
);

CREATE TABLE dreams (

  id INTEGER PRIMARY KEY,                 -- new dreams: randomId() (they can be private); older ones keep theirs
  dreamer_id INTEGER NOT NULL REFERENCES dreamers(id),
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',   -- "why it matters"
  horizon TEXT CHECK (horizon IS NULL OR horizon IN ('within_year','years_1_3','years_3_5','years_5_plus')),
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
  CHECK (NOT (is_private = 1 AND is_focus = 1))
);

CREATE TABLE coaching_sessions (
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
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_sessions_dreamer ON coaching_sessions(dreamer_id, occurred_at);

CREATE TABLE check_ins (
  id INTEGER PRIMARY KEY,
  dreamer_id INTEGER NOT NULL REFERENCES dreamers(id),
  occurred_at TEXT NOT NULL,
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE TABLE ratings (
  id INTEGER PRIMARY KEY,
  dreamer_id INTEGER NOT NULL REFERENCES dreamers(id),
  category TEXT NOT NULL CHECK (category IN ('contribution','alignment','relationships','energy','commitment','satisfaction')),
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

CREATE INDEX idx_ratings_dreamer ON ratings(dreamer_id, category, occurred_at);

CREATE UNIQUE INDEX idx_ratings_session_cat_v3 ON ratings(session_id, category) WHERE session_id IS NOT NULL AND is_private = 0;

CREATE TABLE dream_progress (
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

CREATE INDEX idx_progress_dream ON dream_progress(dream_id, occurred_at);

CREATE UNIQUE INDEX idx_progress_session_dream_v3 ON dream_progress(session_id, dream_id) WHERE session_id IS NOT NULL AND is_private = 0;

CREATE TABLE journal_entries (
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
  category TEXT CHECK (category IS NULL OR category IN ('contribution','alignment','relationships','energy','commitment','satisfaction')),
  author_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'note' CHECK (kind IN ('note','milestone')),
  hidden_with_dream INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX idx_journal_dreamer ON journal_entries(dreamer_id, occurred_at);

CREATE TABLE actions (
  id INTEGER PRIMARY KEY,
  dreamer_id INTEGER NOT NULL REFERENCES dreamers(id),
  title TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','completed','archived')),
  dream_id INTEGER REFERENCES dreams(id),
  category TEXT CHECK (category IS NULL OR category IN ('contribution','alignment','relationships','energy')),
  is_private INTEGER NOT NULL DEFAULT 0 CHECK (is_private IN (0,1)),
  created_by INTEGER NOT NULL REFERENCES users(id),
  session_id INTEGER REFERENCES coaching_sessions(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  completed_at TEXT,
  archived_at TEXT,
  updated_at TEXT NOT NULL,
  hidden_with_dream INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX idx_actions_dreamer ON actions(dreamer_id, status);

CREATE TABLE auth_sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  private_unlocked_until TEXT,
  active_view TEXT
, elevated_until TEXT);

CREATE INDEX idx_auth_user ON auth_sessions(user_id);

CREATE TABLE login_attempts (
  key TEXT PRIMARY KEY,
  failures INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT
);

CREATE TABLE orgs (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  is_demo INTEGER NOT NULL DEFAULT 0,
  archived_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE org_members (
  org_id INTEGER NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (org_id, user_id)
);

CREATE INDEX idx_org_members_user ON org_members(user_id);

CREATE TABLE invite_links (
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

CREATE TABLE groups (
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

CREATE TABLE group_members (
  group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'applied',        -- applied | member | declined
  note TEXT NOT NULL DEFAULT '',
  applied_at TEXT NOT NULL,
  decided_at TEXT,
  PRIMARY KEY (group_id, user_id)
);

CREATE TABLE group_sessions (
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

CREATE TABLE group_session_attendees (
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

CREATE TABLE session_plans (
  id INTEGER PRIMARY KEY,
  owner_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  blocks TEXT NOT NULL DEFAULT '[]',
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_session_plans_owner ON session_plans(owner_user_id);

CREATE TABLE group_poll_answers (
  session_id INTEGER NOT NULL REFERENCES group_sessions(id) ON DELETE CASCADE,
  block_id TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  value TEXT NOT NULL,
  answered_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (session_id, block_id, user_id)
);

CREATE TABLE projects (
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

CREATE TABLE project_columns (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  position INTEGER NOT NULL,
  is_done INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE tasks (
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

CREATE INDEX idx_tasks_project ON tasks(project_id, column_id, position);

CREATE TABLE team_ideas (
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

CREATE INDEX idx_team_ideas_realm ON team_ideas(is_demo, created_at);

CREATE TABLE team_priorities (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  rank INTEGER NOT NULL CHECK (rank BETWEEN 1 AND 3),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, rank),
  UNIQUE (user_id, task_id)
);

CREATE TABLE team_ai_pauses (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  paused_at TEXT NOT NULL,
  calls INTEGER NOT NULL
);

CREATE TABLE team_ai_calls (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  is_demo INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL,          -- milliseconds since 1970
  hourly INTEGER NOT NULL DEFAULT 1  -- 0 once a Director resumed the person (still counts toward the demo's day)
);

CREATE INDEX idx_team_ai_calls_user ON team_ai_calls(user_id, hourly, at);

CREATE INDEX idx_team_ai_calls_realm ON team_ai_calls(is_demo, at);

CREATE TABLE task_comments (
  id INTEGER PRIMARY KEY,
  task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  author_id INTEGER NOT NULL REFERENCES users(id),
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE kpis (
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

CREATE INDEX idx_kpis_user ON kpis(user_id);

CREATE TABLE kpi_reviews (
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

CREATE INDEX idx_kpi_reviews_subject ON kpi_reviews(subject_user_id, started_at);

CREATE TABLE kpi_review_items (
  review_id INTEGER NOT NULL REFERENCES kpi_reviews(id) ON DELETE CASCADE,
  kpi_id INTEGER NOT NULL REFERENCES kpis(id) ON DELETE CASCADE,
  comment TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (review_id, kpi_id)
);

CREATE TABLE kpi_entries (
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

CREATE INDEX idx_kpi_entries_kpi ON kpi_entries(kpi_id, occurred_at);

CREATE TABLE surveys (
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
, settings TEXT NOT NULL DEFAULT '{}', audience TEXT);

CREATE TABLE survey_questions (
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

CREATE INDEX idx_survey_questions ON survey_questions(survey_id, position);

CREATE TABLE survey_recipients (
  survey_id INTEGER NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  org_id INTEGER REFERENCES orgs(id) ON DELETE SET NULL,
  sent_at TEXT NOT NULL,
  submitted_at TEXT, draft TEXT, started_at TEXT,
  PRIMARY KEY (survey_id, user_id)
);

CREATE INDEX idx_survey_recipients_user ON survey_recipients(user_id);

CREATE TABLE survey_answers (
  survey_id INTEGER NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
  question_id INTEGER NOT NULL REFERENCES survey_questions(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  value TEXT NOT NULL,            -- JSON: string, number, boolean or string[]
  PRIMARY KEY (question_id, user_id)
);

CREATE TABLE step_up_failures (
  session_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  times TEXT NOT NULL,          -- JSON: epoch ms of each wrong password in the last 15 minutes
  last_at TEXT NOT NULL,
  locked_until TEXT
);

CREATE TABLE admin_assistant_plans (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_hash TEXT NOT NULL,
  command TEXT NOT NULL,
  steps TEXT NOT NULL,          -- JSON: the validated steps exactly as shown (no secrets: passwords are made at Run)
  message TEXT,                 -- the copy-ready message with placeholders such as {{password:1}}
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE admin_assistant_audit (
  id INTEGER PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  user_name TEXT NOT NULL,
  is_demo INTEGER NOT NULL,
  command TEXT NOT NULL,
  steps TEXT NOT NULL,          -- JSON: each step's action, non-secret arguments and result
  outcome TEXT NOT NULL CHECK (outcome IN ('done','failed')),
  created_at TEXT NOT NULL
);

CREATE INDEX idx_admin_assistant_audit ON admin_assistant_audit(is_demo, created_at);

CREATE TABLE saved_views (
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

CREATE INDEX idx_saved_views_user ON saved_views(user_id, is_demo);

CREATE INDEX idx_dreams_dreamer ON dreams(dreamer_id, sort_order);

CREATE TRIGGER trg_progress_private_dream_ins BEFORE INSERT ON dream_progress
  WHEN NEW.is_private = 0 AND EXISTS (SELECT 1 FROM dreams d WHERE d.id = NEW.dream_id AND d.is_private = 1)
  BEGIN SELECT RAISE(ABORT, 'shared row under a private dream'); END;

CREATE TRIGGER trg_progress_private_dream_upd BEFORE UPDATE OF is_private, dream_id ON dream_progress
  WHEN NEW.is_private = 0 AND EXISTS (SELECT 1 FROM dreams d WHERE d.id = NEW.dream_id AND d.is_private = 1)
  BEGIN SELECT RAISE(ABORT, 'shared row under a private dream'); END;

CREATE TRIGGER trg_action_private_dream_ins BEFORE INSERT ON actions
  WHEN NEW.is_private = 0 AND EXISTS (SELECT 1 FROM dreams d WHERE d.id = NEW.dream_id AND d.is_private = 1)
  BEGIN SELECT RAISE(ABORT, 'shared row under a private dream'); END;

CREATE TRIGGER trg_action_private_dream_upd BEFORE UPDATE OF is_private, dream_id ON actions
  WHEN NEW.is_private = 0 AND EXISTS (SELECT 1 FROM dreams d WHERE d.id = NEW.dream_id AND d.is_private = 1)
  BEGIN SELECT RAISE(ABORT, 'shared row under a private dream'); END;

CREATE TRIGGER trg_journal_private_dream_ins BEFORE INSERT ON journal_entries
  WHEN NEW.is_private = 0 AND EXISTS (SELECT 1 FROM dreams d WHERE d.id = NEW.dream_id AND d.is_private = 1)
  BEGIN SELECT RAISE(ABORT, 'shared row under a private dream'); END;

CREATE TRIGGER trg_journal_private_dream_upd BEFORE UPDATE OF is_private, dream_id ON journal_entries
  WHEN NEW.is_private = 0 AND EXISTS (SELECT 1 FROM dreams d WHERE d.id = NEW.dream_id AND d.is_private = 1)
  BEGIN SELECT RAISE(ABORT, 'shared row under a private dream'); END;

CREATE TRIGGER trg_dream_private_guard BEFORE UPDATE OF is_private ON dreams
  WHEN NEW.is_private = 1 AND (
       EXISTS (SELECT 1 FROM dream_progress p WHERE p.dream_id = NEW.id AND p.is_private = 0)
    OR EXISTS (SELECT 1 FROM actions a WHERE a.dream_id = NEW.id AND a.is_private = 0)
    OR EXISTS (SELECT 1 FROM journal_entries j WHERE j.dream_id = NEW.id AND j.is_private = 0))
  BEGIN SELECT RAISE(ABORT, 'shared row under a private dream'); END;

