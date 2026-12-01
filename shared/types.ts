/**
 * Shared API types — the contract between server and client.
 * Every object the API returns is described here. Private rows never leave the
 * server unless the viewer is the owning dreamer AND their session has private
 * entries unlocked; in that case `isPrivate` is populated. For every other viewer
 * `isPrivate` is always false (private rows simply do not exist in their responses).
 *
 * Write responses (POST/PATCH) are read back with the same visibility as a GET, so they never carry a
 * private row or note the viewer cannot currently see. A write whose result is not visible right now (a
 * private entry saved while private entries are hidden) responds with `null`; judge what happened from
 * the request, never from the response.
 */
import type { RatingCategory, CareCategory } from './care';

export type Role = 'dreamer' | 'coach' | 'director';
export type EntrySource = 'session' | 'self';
export type ActionStatus = 'active' | 'completed' | 'archived';
export type DreamerStatus = 'active' | 'paused' | 'completed';
export type CoachingSessionStatus = 'in_progress' | 'completed';

export interface User {
  id: number;
  email: string;
  name: string;
  role: Role;
  /** Short initials for avatars. */
  initials: string;
  /** Only populated for the signed-in user. */
  createdAt?: string;
}

export interface AuthState {
  user: User;
  /** Dreamers only: are private entries currently revealed in this session? */
  privateUnlocked: boolean;
  /** ISO timestamp when the unlock expires if no activity (dreamers only). */
  privateUnlockedUntil: string | null;
  /**
   * Milliseconds left on the unlock as the server answered, measured on the server's clock — time the browser's
   * timers from this, never from privateUnlockedUntil against its own clock. Null while private entries are hidden.
   */
  privateUnlockedForMs: number | null;
  /** The dreamer profile when the user is a dreamer. */
  dreamerId: number | null;
  /** True when a coach/director has at least one dreamer assigned (director may coach). */
  coachesDreamers: boolean;
  /** Every view this account may use; `user.role` is the one in use now. */
  views: Role[];
  /** A sample-data account (reached from the Demo page). */
  isDemo: boolean;
  orgs: OrgRef[];
  /** Surveys sent to this person that they have not answered yet. */
  pendingSurveys: number;
}

export interface OrgRef { id: number; name: string }

export interface Program {
  id: number;
  name: string;
  description: string;
  /** Guidance labels for the four dream slots, e.g. "6–12 months". */
  slotLabels: [string, string, string, string];
  slotGuidance: [string, string, string, string];
  startsOn: string;
  endsOn: string;
}

export interface DreamerProfile {
  id: number;
  userId: number;
  name: string;
  email: string;
  initials: string;
  status: DreamerStatus;
  joinedOn: string;
  /** Short free-text context the dreamer chose to share (department, pronouns, etc.). */
  about: string | null;
  coach: { id: number; userId: number; name: string; initials: string } | null;
  orgs: OrgRef[];
  program: Program;
}

export interface Dream {
  id: number;
  dreamerId: number;
  slot: 1 | 2 | 3 | 4;
  slotLabel: string;
  title: string;
  description: string;
  /** Latest visible progress 0–100 (null when nothing recorded yet). */
  progress: number | null;
  progressAt: string | null;
  /** Progress recorded in the previous visible update, for delta display. */
  previousProgress: number | null;
  /** Owner-only, present only while private entries are shown: the current progress is a private update. */
  progressIsPrivate?: boolean;
  achievedAt: string | null;
  createdAt: string;
  updatedAt: string;
  activeActions: number;
}

export interface JournalNote {
  id: number;
  body: string;
  isPrivate: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RatingEntry {
  id: number;
  dreamerId: number;
  category: RatingCategory;
  value: number;
  occurredAt: string;
  source: EntrySource;
  sessionId: number | null;
  /** Check-in group id for self check-ins (several ratings entered together). */
  checkInId: number | null;
  recordedBy: { id: number; name: string; role: Role };
  isPrivate: boolean;
  /** Note attached to this specific rating (absent when hidden/none). */
  note: JournalNote | null;
}

export interface ProgressEntry {
  id: number;
  dreamerId: number;
  dreamId: number;
  value: number;
  occurredAt: string;
  source: EntrySource;
  sessionId: number | null;
  checkInId: number | null;
  recordedBy: { id: number; name: string; role: Role };
  isPrivate: boolean;
  note: JournalNote | null;
}

export interface JournalEntry {
  id: number;
  dreamerId: number;
  body: string;
  occurredAt: string;
  isPrivate: boolean;
  source: EntrySource;
  sessionId: number | null;
  checkInId: number | null;
  /** What this reflection is attached to, if anything. */
  ratingId: number | null;
  progressId: number | null;
  /** Optional tags chosen by the dreamer. */
  dreamId: number | null;
  category: RatingCategory | null;
  author: { id: number; name: string; role: Role };
  createdAt: string;
  updatedAt: string;
  /**
   * Owner-only, present only while private entries are shown: this note is attached to a private rating
   * or progress update, so it is private along with it whatever its own flag says.
   */
  parentPrivate?: boolean;
}

export interface ActionItem {
  id: number;
  dreamerId: number;
  title: string;
  details: string;
  status: ActionStatus;
  dreamId: number | null;
  category: CareCategory | null;
  isPrivate: boolean;
  createdAt: string;
  createdBy: { id: number; name: string; role: Role };
  /** The coaching session this action was chosen in, if any. */
  sessionId: number | null;
  completedAt: string | null;
  archivedAt: string | null;
  updatedAt: string;
}

export interface CoachingSession {
  id: number;
  dreamerId: number;
  coach: { id: number; name: string; initials: string };
  /** Sequence number within the dreamer's history (1 = first session). */
  number: number;
  status: CoachingSessionStatus;
  occurredAt: string;
  completedAt: string | null;
  /** Running notes written by the coach during the session (visible to the dreamer). */
  notes: string;
  /** Focus for the coming period, chosen together (free text). */
  focus: string;
  /** The coach ticked "Review previous actions" in the session flow (the one step not inferred from data). */
  actionsReviewed: boolean;
  ratings: Partial<Record<RatingCategory, number>>;
  progress: Record<number, number>; // dreamId -> value
  /**
   * Owner-only, and only while private entries are shown: categories / dreams whose value in this
   * session is a private entry. Omitted entirely for staff and for the owner in hidden mode, so those
   * payloads carry no trace of privacy.
   */
  privateRatings?: RatingCategory[];
  privateProgress?: number[];
  /** Visible actions chosen in this session. */
  actionsCreated: number;
  /** How many of the actions chosen in this session are now completed (at any time since). */
  actionsCompleted: number;
}

/** Columns of the live coaching grid: one per coaching session, oldest first. */
export interface SessionGrid {
  dreams: Pick<Dream, 'id' | 'slot' | 'slotLabel' | 'title'>[];
  sessions: CoachingSession[];
}

export interface LatestRating {
  category: RatingCategory;
  value: number;
  occurredAt: string;
  source: EntrySource;
  /** The previous visible value for this category, for delta display. */
  previous: number | null;
  /** Owner-only, present only while private entries are shown: the latest value is a private entry. */
  isPrivate?: boolean;
}

export interface Snapshot {
  latest: Partial<Record<RatingCategory, LatestRating>>;
  dreams: Dream[];
  activeActions: number;
  completedActions30d: number;
  lastSession: { id: number; occurredAt: string; number: number; status: CoachingSessionStatus } | null;
  openSession: { id: number; occurredAt: string } | null;
  /** When the newest visible self check-in happened (the same check-ins `/check-ins` lists). */
  lastSelfCheckIn: string | null;
  /**
   * The dreamer's newest visible self activity: a check-in, or a standalone reflection written in
   * their journal, whichever is newer. Only shared entries count for staff (DECISIONS #7).
   */
  lastSelfActivity: { at: string; kind: 'check-in' | 'reflection' } | null;
  selfCheckIns30d: number;
  /**
   * Visible journal entries the dreamer wrote in the last 30 days: reflections plus their notes on
   * ratings and progress updates (session-recorded ones included). Coach-written entries are not counted.
   */
  journalEntries30d: number;
  sessionsCompleted: number;
}

export interface DreamerOverview {
  dreamer: DreamerProfile;
  snapshot: Snapshot;
  /** Most recent visible activity (ratings, progress, journal, actions, sessions), newest first. */
  recentActivity: TimelineItem[];
}

/**
 * Ratings and progress recorded in a coaching session are not listed one by one: their session item
 * carries them (`item.ratings[category]`, `item.progress[dreamId]`), so a category or dream filter keeps
 * the session items that have a value for it. Rating/progress items with `source: 'session'` and
 * `sessionId: null` are values whose session was later deleted.
 */
export type TimelineItem =
  | { kind: 'rating'; at: string; item: RatingEntry }
  | { kind: 'progress'; at: string; item: ProgressEntry; dreamTitle: string }
  | { kind: 'journal'; at: string; item: JournalEntry }
  | { kind: 'action'; at: string; item: ActionItem; event: 'created' | 'completed' | 'archived' }
  | { kind: 'session'; at: string; item: CoachingSession };

export interface CheckIn {
  id: number;
  dreamerId: number;
  occurredAt: string;
  source: EntrySource;
  sessionId: number | null;
  ratings: RatingEntry[];
  progress: ProgressEntry[];
  reflection: JournalEntry | null;
}

/** Payload for a self check-in: any subset of categories / dreams, each with its own privacy. */
export interface CheckInInput {
  occurredAt?: string;
  ratings?: { category: RatingCategory; value: number; isPrivate?: boolean; note?: string; notePrivate?: boolean }[];
  progress?: { dreamId: number; value: number; isPrivate?: boolean; note?: string; notePrivate?: boolean }[];
  reflection?: { body: string; isPrivate?: boolean } | null;
}

export interface CategoryHistory {
  category: RatingCategory;
  entries: RatingEntry[]; // oldest first
  /** Check-in level reflections written alongside a rating in this category. */
  reflections: JournalEntry[];
}

export interface DreamHistory {
  dream: Dream;
  entries: ProgressEntry[]; // oldest first
  actions: ActionItem[];
  reflections: JournalEntry[];
}

/* ---------- Coach ---------- */

export interface CaseloadEntry {
  dreamer: DreamerProfile;
  snapshot: Snapshot;
  /** Average of the four latest CARE ratings (visible), or null. */
  careAverage: number | null;
  /** Average current dream progress (visible), or null. */
  dreamAverage: number | null;
  lastActivityAt: string | null;
  lastActivityKind: 'session' | 'self' | null;
}

export interface CoachDashboard {
  coach: User;
  caseload: CaseloadEntry[];
  /** Orgs the coach's whole caseload spans (for filtering); empty when dreamers have no org. */
  orgs: (OrgRef & { dreamers: number })[];
  stats: {
    /** Everyone in the caseload, paused and completed dreamers included. */
    dreamers: number;
    activeDreamers: number;
    /** Completed sessions this coach ran (whoever the dreamer is assigned to now). */
    sessionsThisMonth: number;
    sessionsLast30d: number;
    /** Active dreamers in the caseload with a completed session (by anyone) in the last 45 days. */
    dreamersSeenLast45d: number;
    selfCheckInsLast30d: number;
    /** In-progress sessions with dreamers in the caseload. */
    openSessions: number;
  };
}

/* ---------- Director ---------- */

/**
 * One coach's figures (or the whole team's). Session counts are coaching activity, credited to the
 * person who ran each session. Everything else describes the coach's current caseload.
 */
export interface CoachSummary {
  coach: User;
  dreamers: number;
  activeDreamers: number;
  /** Completed sessions this coach ran (for the team: every completed session). */
  sessionsLast30d: number;
  sessionsTotal: number;
  /** % of active dreamers with a completed session in the last 45 days. */
  participation45d: number | null;
  /** Active dreamers with a shared self check-in or journal entry of their own in the last 30 days (out of activeDreamers). */
  engagedBetweenSessions30d: number;
  /** Mean change in CARE average between first and latest session (dreamers with >= 2 sessions). */
  careChange: { value: number; n: number } | null;
  avgCommitment: number | null;
  avgSatisfaction: number | null;
  avgDreamProgress: number | null;
  dreamsAchieved: number;
  actionsCompleted90d: number;
  /** Among shared actions created > 30 days ago: % completed. */
  followThrough: { rate: number; n: number } | null;
}

export interface MonthPoint {
  month: string; // YYYY-MM
  label: string; // "Feb 2026"
  /** Completed sessions; on a coach's page, the sessions that coach ran. */
  sessions: number;
  selfCheckIns: number;
  journalEntries: number;
  actionsCompleted: number;
  actionsCreated: number;
  /** Average session ratings recorded in the month (visible only). */
  care: Partial<Record<RatingCategory, number>>;
  careAverage: number | null;
  dreamProgress: number | null;
  activeDreamers: number;
}

export interface DirectorOverview {
  program: Program;
  totals: {
    coaches: number;
    dreamers: number;
    /** Dreamers (any status) with no coach assigned; they appear in no coach row, so coach rows sum to dreamers − this. */
    unassignedDreamers: number;
    activeDreamers: number;
    sessionsTotal: number;
    sessionsLast30d: number;
    sessionsThisMonth: number;
    participation45d: number | null;
    engagedBetweenSessions30d: number;
    dreamsAchieved: number;
    avgDreamProgress: number | null;
    avgCommitment: number | null;
    avgSatisfaction: number | null;
    careChange: { value: number; n: number } | null;
    careLatest: Partial<Record<RatingCategory, number>>;
    actionsCompleted90d: number;
    followThrough: { rate: number; n: number } | null;
  };
  coaches: CoachSummary[];
  months: MonthPoint[];
}

export interface DirectorDreamerRow extends CaseloadEntry {
  careChange: number | null;
  sessionsCompleted: number;
}

export interface CoachDetail {
  summary: CoachSummary;
  caseload: CaseloadEntry[];
  months: MonthPoint[];
}

/* ---------- Generic ---------- */

export interface ApiError {
  error: string;
  code?: string;
  details?: unknown;
}

/* ---------- Orgs, people and invite links (Director) ---------- */

export interface OrgSummary extends OrgRef {
  archivedAt: string | null;
  createdAt: string;
  members: number;
  dreamers: number;
  coaches: number;
  activeLinks: number;
}

export interface Person {
  id: number;
  name: string;
  email: string;
  initials: string;
  views: Role[];
  /** The view this person lands in when they sign in. */
  landingView: Role;
  orgs: OrgRef[];
  dreamerId: number | null;
  coachName: string | null;
  createdAt: string;
}

export interface InviteLink {
  id: number;
  token: string;
  org: OrgRef;
  label: string;
  /** Views an account created through this link starts with. */
  views: Role[];
  /** New dreamers are assigned to this coach, if set. */
  coach: { id: number; name: string } | null;
  active: boolean;
  maxUses: number | null;
  expiresAt: string | null;
  uses: number;
  createdAt: string;
  /** Why the link currently refuses sign-ups, or null when it works. */
  blockedReason: 'inactive' | 'expired' | 'used_up' | 'org_archived' | null;
}

/** What the sign-up page learns from an invite token. */
export interface InvitePreview {
  valid: boolean;
  reason: InviteLink['blockedReason'] | 'not_found';
  orgName: string | null;
  views: Role[];
}

/* ---------- Surveys ---------- */

/** `section` is a heading with optional text between questions; it takes no answer. */
export type SurveyQuestionType = 'section' | 'short_text' | 'long_text' | 'single_choice' | 'multi_choice' | 'scale' | 'stars' | 'yes_no' | 'number' | 'date';
export type SurveyStatus = 'draft' | 'open' | 'closed';
export type SurveyAnswerValue = string | number | boolean | string[];

export interface SurveyQuestion {
  id: number;
  /** Stable key; "show if" rules refer to it. */
  key: string;
  type: SurveyQuestionType;
  prompt: string;
  /** Optional helper text under the question (for a section: its body text). */
  help: string;
  /** Choices for single_choice / multi_choice. */
  options: string[];
  /** Choice questions: also offer "Other" with a free-text answer. */
  allowOther: boolean;
  /** Scale range (defaults 0–10). */
  min: number;
  max: number;
  lowLabel: string;
  highLabel: string;
  required: boolean;
  /** Only ask this when an earlier choice / yes-no question was answered with one of `anyOf` ("Yes"/"No" for yes-no). */
  showIf: { key: string; anyOf: string[] } | null;
}
export type SurveyQuestionInput = Partial<Omit<SurveyQuestion, 'type' | 'prompt'>> & Pick<SurveyQuestion, 'type' | 'prompt'>;

export interface SurveySettings {
  /** People may change their answers while the survey is open. */
  allowEdit: boolean;
  /** Show one question at a time instead of one page. */
  onePerPage: boolean;
  /** Shown after someone submits. */
  thankYou: string;
  /** The survey closes by itself at this time. */
  closesAt: string | null;
  /** People who later join the audience (same orgs and views) receive it too, while it is open. */
  autoEnroll: boolean;
}

export interface SurveySummary {
  id: number;
  title: string;
  description: string;
  status: SurveyStatus;
  anonymous: boolean;
  settings: SurveySettings;
  questionCount: number;
  recipients: number;
  responses: number;
  createdAt: string;
  sentAt: string | null;
  closedAt: string | null;
}

export interface SurveyDetail extends SurveySummary {
  questions: SurveyQuestion[];
  /** Recipients by org (org null = people in no org). */
  audience: { org: OrgRef | null; recipients: number; responses: number }[];
}

export interface SurveyGroupResult { label: string; answered: number; average: number | null; counts: { option: string; count: number }[] }
export interface SurveyQuestionResult {
  question: SurveyQuestion;
  answered: number;
  /** Choice / yes-no questions: count per option, in option order ("Other" last when offered). */
  counts: { option: string; count: number }[];
  /** Scale, stars and number questions. */
  average: number | null;
  min: number | null;
  max: number | null;
  distribution: { value: number; count: number }[];
  /** Text and date answers, and what people wrote under "Other" (names are null on anonymous surveys). */
  texts: { text: string; name: string | null; orgName: string | null }[];
  /** The same figures per org, when a comparison was asked for. */
  groups: SurveyGroupResult[];
}

export interface SurveyResults {
  survey: SurveyDetail;
  /** After filters. */
  recipients: number;
  responses: number;
  /** Started but not sent yet. */
  inProgress: number;
  /** Anonymous survey narrowed to fewer than five answers: the answers are withheld. */
  suppressed: boolean;
  questions: SurveyQuestionResult[];
  /** Who has and hasn't answered (empty on anonymous surveys). */
  people: { id: number; name: string; orgName: string | null; submittedAt: string | null; inProgress: boolean }[];
  /** Responses per day since sending. */
  timeline: { day: string; count: number }[];
}

export interface SurveyComparePoint { surveyId: number; answered: number; average: number | null; counts: { option: string; count: number; percent: number }[] }
/** Several surveys side by side, lined up on the questions they share. */
export interface SurveyComparison {
  /** Oldest first. */
  surveys: { id: number; title: string; status: SurveyStatus; sentAt: string | null; anonymous: boolean; recipients: number; responses: number }[];
  /** False when any of the surveys is anonymous: the same people cannot be followed without identifying them. */
  canMatch: boolean;
  /** People who answered every one of these surveys (0 when canMatch is false). */
  matchedPeople: number;
  /** True when the figures cover only those people. */
  matched: boolean;
  /** Questions asked the same way in at least two of the surveys; `points[i]` belongs to `surveys[i]` (null = not asked there). */
  questions: { question: SurveyQuestion; /** The options every point's counts follow, in order. */ options: string[]; points: (SurveyComparePoint | null)[]; change: number | null }[];
  /** Per survey: questions that have no counterpart (or are free text). */
  notShared: { surveyId: number; prompts: string[] }[];
}

/** One person's complete response (never available on anonymous surveys). */
export interface SurveyResponse { userId: number; name: string; orgName: string | null; submittedAt: string; answers: Record<number, SurveyAnswerValue> }

/** A survey as its recipient sees it. */
export interface MySurvey {
  id: number;
  title: string;
  description: string;
  anonymous: boolean;
  status: SurveyStatus;
  questionCount: number;
  sentAt: string;
  submittedAt: string | null;
  /** Some answers are saved but not sent yet. */
  inProgress: boolean;
  closesAt: string | null;
  allowEdit: boolean;
}
export interface MySurveyDetail extends MySurvey {
  questions: SurveyQuestion[];
  /** Submitted answers, or the saved draft while unanswered. */
  answers: Record<number, SurveyAnswerValue>;
  onePerPage: boolean;
  thankYou: string;
}

/* ---------- Team projects ---------- */

export type TaskPriority = 'low' | 'normal' | 'high' | 'urgent';
export interface TeamMember { id: number; name: string; initials: string }
export interface ProjectColumn { id: number; name: string; position: number; isDone: boolean }
export interface ChecklistItem { text: string; done: boolean }
export interface Task {
  id: number;
  projectId: number;
  columnId: number;
  title: string;
  description: string;
  assignee: TeamMember | null;
  /** YYYY-MM-DD */
  dueOn: string | null;
  priority: TaskPriority;
  labels: string[];
  checklist: ChecklistItem[];
  position: number;
  comments: number;
  createdBy: TeamMember;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}
export interface ProjectSummary {
  id: number;
  name: string;
  description: string;
  color: string;
  org: OrgRef | null;
  archivedAt: string | null;
  createdAt: string;
  taskCount: number;
  openTasks: number;
  /** Open tasks past their due date. */
  overdue: number;
  myOpenTasks: number;
}
export interface ProjectDetail extends ProjectSummary { columns: ProjectColumn[]; tasks: Task[]; labels: string[] }
export interface TaskComment { id: number; author: TeamMember; body: string; createdAt: string }
/** A task with where it lives, for "my tasks". */
export interface MyTask extends Task { projectName: string; projectColor: string; columnName: string; done: boolean }

/* ---------- Data: CSV export and import (Director) ---------- */

export interface DataColumn { key: string; label: string; required?: boolean; hint?: string }
export interface ExportDataset { key: string; label: string; description: string; columns: DataColumn[]; filters: ('org' | 'dates')[]; rows: number }
export interface ImportDataset { key: string; label: string; description: string; columns: DataColumn[] }
export interface ImportRowResult { row: number; status: 'ok' | 'skip' | 'error'; message: string }
export interface ImportResult {
  dryRun: boolean;
  ok: number;
  skipped: number;
  errors: number;
  rows: ImportRowResult[];
  /** New accounts created without a password in the file get one here, once. */
  passwords: { name: string; email: string; password: string }[];
}

/* ---------- Groups and live group sessions ---------- */

export type GroupKind = 'accelerator' | 'circle';
export type GroupMemberStatus = 'applied' | 'member' | 'declined';
/** `checkin` opens every session and `wrapup` closes it; the facilitator shapes the content steps in between. */
export interface FlowStep { id: string; type: 'checkin' | 'content' | 'wrapup'; title: string; body: string }
export interface GroupSummary {
  id: number;
  name: string;
  kind: GroupKind;
  description: string;
  org: OrgRef | null;
  facilitator: { id: number; name: string; initials: string };
  accepting: boolean;
  archivedAt: string | null;
  members: number;
  /** Staff only: applications waiting for an answer. */
  pendingApplications: number;
  /** The viewer's own standing (dreamers). */
  myStatus: GroupMemberStatus | null;
  /** A session happening right now (members and staff only). */
  liveSessionId: number | null;
  /** The viewer runs this group (its facilitator, or a Director). */
  canManage: boolean;
}
export interface GroupPerson { userId: number; dreamerId: number | null; name: string; initials: string; status: GroupMemberStatus; note: string; appliedAt: string }
export interface GroupSessionSummary { id: number; title: string; status: 'live' | 'ended'; startedAt: string; endedAt: string | null; attended: number; averageRating: number | null; ratings: number }
export interface GroupDetail extends GroupSummary {
  flow: FlowStep[];
  /** Staff only (empty for dreamers). */
  people: GroupPerson[];
  sessions: GroupSessionSummary[];
}
export interface SessionAttendee {
  userId: number;
  name: string;
  initials: string;
  status: 'requested' | 'approved' | 'declined';
  checkedIn: boolean;
  rating: number | null;
  ratingComment: string;
}
export interface GroupSessionView {
  id: number;
  group: { id: number; name: string; kind: GroupKind };
  title: string;
  status: 'live' | 'ended';
  startedAt: string;
  endedAt: string | null;
  facilitator: { id: number; name: string };
  canManage: boolean;
  flow: FlowStep[];
  currentStep: number;
  /** The viewer's own attendance (dreamers); null before they ask to join. */
  me: { status: 'requested' | 'approved' | 'declined'; checkedIn: boolean; rating: number | null; ratingComment: string } | null;
  /** Facilitator only: everyone who asked to join (plus members who have not, as status null is not listed). */
  attendees: SessionAttendee[];
  /** Facilitator only: members who have not asked to join. */
  notHere: { userId: number; name: string }[];
  approvedCount: number;
  averageRating: number | null;
}
