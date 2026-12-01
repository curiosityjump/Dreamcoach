import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

export type DB = Database.Database;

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
  is_demo INTEGER NOT NULL DEFAULT 0    -- sample-data accounts live in their own realm, apart from real people
);

CREATE TABLE IF NOT EXISTS dreamers (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL UNIQUE REFERENCES users(id),
  coach_user_id INTEGER REFERENCES users(id),
  program_id INTEGER NOT NULL REFERENCES programs(id),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','completed')),
  joined_on TEXT NOT NULL,
  about TEXT
);

CREATE TABLE IF NOT EXISTS dreams (
  id INTEGER PRIMARY KEY,
  dreamer_id INTEGER NOT NULL REFERENCES dreamers(id),
  slot INTEGER NOT NULL CHECK (slot BETWEEN 1 AND 4),
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  achieved_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (dreamer_id, slot)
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
  updated_at TEXT NOT NULL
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
  updated_at TEXT NOT NULL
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
  category TEXT CHECK (category IS NULL OR category IN ('contribution','alignment','relationships','energy','commitment','satisfaction')),
  author_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_journal_dreamer ON journal_entries(dreamer_id, occurred_at);

CREATE TABLE IF NOT EXISTS actions (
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
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_actions_dreamer ON actions(dreamer_id, status);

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
  ended_at TEXT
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
  PRIMARY KEY (session_id, user_id)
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
  completed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(project_id, column_id, position);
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
  // Columns added after the first release; CREATE TABLE IF NOT EXISTS leaves older databases without them.
  const sessionCols = (db.prepare('PRAGMA table_info(coaching_sessions)').all() as { name: string }[]).map((c) => c.name);
  if (!sessionCols.includes('actions_reviewed')) db.exec('ALTER TABLE coaching_sessions ADD COLUMN actions_reviewed INTEGER NOT NULL DEFAULT 0');
  // "Achieved" is derived from the shared history (DECISIONS #10). Earlier versions followed the latest write, so a
  // database they wrote can hold a badge that no longer matches its rows; derive it again (dreams that match are
  // left untouched, and updated_at never moves for a derived badge).
  const firstShared100 = `(SELECT MIN(p.occurred_at) FROM dream_progress p WHERE p.dream_id = dreams.id AND p.value >= 100 AND p.is_private = 0)`;
  db.exec(`UPDATE dreams SET achieved_at = ${firstShared100} WHERE achieved_at IS NOT ${firstShared100}`);
  return db;
}

export function nowIso(): string {
  return new Date().toISOString();
}
