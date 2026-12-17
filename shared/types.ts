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
import type { DreamArea, DreamHorizon, DreamStatus, DreamTimeframe } from './dreams';
import type { ActionTimeline } from './actionTimeline';
export type { ActionTimeline, ActionTimelineKind } from './actionTimeline';

export type Role = 'dreamer' | 'coach' | 'director' | 'admin';
export type EntrySource = 'session' | 'self';
export type ActionStatus = 'active' | 'completed' | 'archived';
export type DreamerStatus = 'active' | 'paused' | 'completed' | 'dropped';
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
  /**
   * Dream Credits signals for the dreamer view: null unless the view in use is dreamer AND credits are on for them
   * (some enrollment has credits on). Drives the every-page banner and the on-open notice.
   */
  credits: AuthCredits | null;
  /** Director view: withdrawal requests waiting for a decision (0 in any other view). */
  pendingCreditRequests: number;
  /**
   * Dummy data is included in this session's figures (owner decision #189): the browser asked for it and the view in use
   * is Director or Admin. Always false in any other view.
   */
  includeDummy: boolean;
  /** Director and Admin views: how many dummy accounts this realm has (0 in any other view). */
  dummyAccounts: number;
}

export interface AuthCredits {
  /**
   * Counted surveys outstanding now. keepsEarning: months don't earn credits while it is open; false: nothing earns now
   * but they are still asked to finish it (e.g. after the program's last month).
   */
  blockingSurveys: { id: number; title: string; keepsEarning: boolean }[];
  expiry: { level: 'soon' | 'urgent'; amount: number; expiresOn: string; monthsNeeded: number } | null;
  availableNow: number;
  /** How much more may be requested this Eastern month (0 once this month's 400 is requested). */
  monthlyRoom: number;
  /** The current Eastern month, 'YYYY-MM'. */
  currentMonth: string;
}

export interface OrgRef { id: number; name: string }

export interface Program {
  id: number;
  name: string;
  description: string;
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
  /** Their current (or most recent) program. */
  program: Program;
  /** False once they are in no program (dropped or finished): the program name and schedule are then not shown. */
  inProgram: boolean;
  /** A dummy account made for practice (owner decision #188): tagged "Dummy" and kept out of every figure. */
  isDummy?: boolean;
}

export interface Dream {
  id: number;
  dreamerId: number;
  title: string;
  /** "Describe the experience of living this dream": what it looks and feels like when it is real. */
  description: string;
  /** The rough timeframe the dreamer chose, when they did not pick a month. */
  horizon: DreamHorizon | null;
  /** 'YYYY-MM' the dreamer hopes to be living it by. Null with a null horizon means "Someday". */
  targetMonth: string | null;
  /** Derived from targetMonth (against today) or horizon; 'someday' when both are null. */
  timeframe: DreamTimeframe;
  lifeArea: DreamArea | null;
  /** 'achieved' when achievedAt is set; otherwise the stored status. */
  status: DreamStatus;
  /** One of the dreams worked on with the coach. Never true on an Only-me dream. */
  isFocus: boolean;
  /** True only for the owner while private entries are shown. Staff never receive an Only-me dream at all. */
  isPrivate: boolean;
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
  /** Newest of: updatedAt, the latest visible progress update, the latest visible entry tagged with this dream. */
  lastActivityAt: string;
  activeActions: number;
  /** Who added it; null for dreams from before the Dream Journal. */
  createdBy: { id: number; name: string; role: Role } | null;
}

export interface DreamInput {
  /** 1–200 characters after trimming. */
  title: string;
  description?: string;
  /** 'YYYY-MM'. Not together with a non-null horizon. */
  targetMonth?: string | null;
  horizon?: DreamHorizon | null;
  lifeArea?: DreamArea | null;
  isFocus?: boolean;
  /** Owner only. */
  isPrivate?: boolean;
}

export interface DreamPatch {
  title?: string;
  description?: string;
  targetMonth?: string | null;
  horizon?: DreamHorizon | null;
  lifeArea?: DreamArea | null;
  status?: 'active' | 'on_hold' | 'let_go';
  isFocus?: boolean;
  /** Owner only. */
  isPrivate?: boolean;
  /** Only with isPrivate: false. Share again what was shared before the dream was made Only me. */
  restoreShared?: boolean;
}

export type JournalKind = 'note' | 'milestone';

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
  /** A milestone is a dated moment on the way to a dream; it always belongs to one. */
  kind: JournalKind;
  author: { id: number; name: string; role: Role };
  createdAt: string;
  updatedAt: string;
  /**
   * Owner-only, present only while private entries are shown: this note is attached to a private rating
   * or progress update, so it is private along with it whatever its own flag says.
   */
  parentPrivate?: boolean;
}

/**
 * An intention item (owner decision #179): what the dreamer and their coach mean to do or keep in mind toward a dream
 * or an area, named in a session or by the dreamer in between, with short updates that make up the journey. The type
 * keeps its old name `ActionItem` (and the table `actions`); on screen it is always an "intention item".
 * status: 'active' shows as "+" (we check in on it next time), 'archived' as "−" (inactive, kept for the record),
 * 'completed' as a check (done).
 */
export interface ActionItem {
  id: number;
  dreamerId: number;
  title: string;
  details: string;
  status: ActionStatus;
  dreamId: number | null;
  /** A CARE area, or Commitment / Follow Through / Satisfaction (the session grid's rows). */
  category: RatingCategory | null;
  isPrivate: boolean;
  createdAt: string;
  createdBy: { id: number; name: string; role: Role };
  /** The coaching session this intention item was named in, if any, and that session's number. */
  sessionId: number | null;
  sessionNumber: number | null;
  completedAt: string | null;
  archivedAt: string | null;
  updatedAt: string;
  /** When the dreamer means to do it (Today, This weekend or a picked date and time), or null. Optional, never a deadline. */
  timeline: ActionTimeline | null;
  /** The order it was named in (a dreamer's items share one sequence). */
  sortOrder: number;
  /** Oldest first, as the journey happened; the last one is the most recent. */
  updates: ActionUpdate[];
}

/** One update under an intention item (a "→" segment). Visible exactly when its item is. */
export interface ActionUpdate {
  id: number;
  actionId: number;
  body: string;
  createdBy: { id: number; name: string; role: Role };
  sessionId: number | null;
  sessionNumber: number | null;
  occurredAt: string;
  /**
   * The day it happened as its writer picked it, YYYY-MM-DD (owner decisions #185, #186): the same day for every
   * viewer. Null for updates written before #186, which read as the day of `occurredAt` where the viewer is.
   */
  occurredOn: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CoachingSession {
  id: number;
  dreamerId: number;
  coach: { id: number; name: string; initials: string };
  /**
   * "Session N": the numbered worksheet column this session fills (owner decision #187). Fixed once set; after a
   * missed meeting the numbers skip (a blank column is not a session).
   */
  number: number;
  status: CoachingSessionStatus;
  occurredAt: string;
  completedAt: string | null;
  /**
   * Running notes a coach wrote in sessions before intentions took their place (owner decision #177). Read-only in the
   * app now: shown as "Notes from before" where a session record is shown, never written by the session workspace.
   */
  notes: string;
  /** Focus for the coming period, chosen together (free text). */
  focus: string;
  /** Kept from before #179, when a coach ticked a review step in the session flow; no screen sets it now. */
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
  /** Visible intention items named in this session. */
  actionsCreated: number;
  /** How many of the intention items named in this session are now done (at any time since). */
  actionsCompleted: number;
  /** Visible updates written in this session, under any intention item. */
  updatesAdded: number;
}

/** Columns of the live coaching grid: one per coaching session, oldest first. */
export interface SessionGrid {
  /** Focus dreams in order, then shared dreams no longer in focus that hold a value in one of these sessions. */
  dreams: Pick<Dream, 'id' | 'title' | 'horizon' | 'targetMonth' | 'timeframe' | 'status' | 'achievedAt' | 'isFocus'>[];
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

export interface DreamerEntry {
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
  /** The dreamers assigned to this coach now. */
  dreamers: DreamerEntry[];
  /** Orgs the coach's dreamers span (for filtering); empty when dreamers have no org. */
  orgs: (OrgRef & { dreamers: number })[];
  stats: {
    /** Everyone assigned to the coach, paused and completed dreamers included. */
    dreamers: number;
    activeDreamers: number;
    /** Completed sessions this coach ran (whoever the dreamer is assigned to now). */
    sessionsThisMonth: number;
    sessionsLast30d: number;
    /** Active dreamers of this coach with a completed session (by anyone) in the last 45 days. */
    dreamersSeenLast45d: number;
    selfCheckInsLast30d: number;
    /** In-progress sessions with this coach's dreamers. */
    openSessions: number;
  };
}

/* ---------- Director ---------- */

/**
 * One coach's figures (or the whole team's). Session counts are coaching activity, credited to the
 * person who ran each session. Everything else describes the dreamers assigned to the coach now.
 */
export interface CoachSummary {
  coach: User;
  /** The coach is a dummy account (#189): shown with the Dummy tag. */
  isDummy?: true;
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
  /** Mean of each dreamer's latest Follow Through rating (#185): a rating, not the share of intention items done. */
  avgFollowThrough: number | null;
  avgSatisfaction: number | null;
  avgDreamProgress: number | null;
  dreamsAchieved: number;
  actionsCompleted90d: number;
  /** Among shared intention items named > 30 days ago: % done. On screen "Intention items done" (#185), never "Follow-through". */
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
    avgFollowThrough: number | null;
    avgSatisfaction: number | null;
    careChange: { value: number; n: number } | null;
    careLatest: Partial<Record<RatingCategory, number>>;
    actionsCompleted90d: number;
    followThrough: { rate: number; n: number } | null;
  };
  coaches: CoachSummary[];
  months: MonthPoint[];
}

export interface DirectorDreamerRow extends DreamerEntry {
  careChange: number | null;
  sessionsCompleted: number;
}

export interface CoachDetail {
  summary: CoachSummary;
  /** The dreamers assigned to this coach now. */
  dreamers: DreamerEntry[];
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
  /** The assigned coach's user id, for people with a dreamer profile. */
  coachUserId?: number | null;
  createdAt: string;
  /** A dummy account made for practice (owner decision #188). */
  isDummy?: boolean;
}

/* ---------- Dummy accounts (owner decision #188) ---------- */

/** What the Add dummy account dialog starts with: everything filled in, nothing required. */
export interface DummyDefaults {
  /** A made-up name nobody in the realm has yet. */
  name: string;
  coachUserId: number | null;
  orgIds: number[];
  /** The views this viewer may give a dummy (Director only from the Admin view; never Admin). */
  views: Role[];
}
export interface DummyAccountInput { count?: number; name?: string; views: Role[]; coachUserId?: number | null; orgIds?: number[] }
/** One dummy account just made: its generated sign-in, shown this once. */
export interface CreatedDummy { person: Person; email: string; password: string }
export interface DeletedDummies { deleted: number; kept: { name: string; reason: string }[] }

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
  /**
   * Dream Credits: while a recipient with credits on hasn't answered it, their months don't earn credits. They can
   * still answer it after it closes. Switching it after sending only changes months from then on (the server keeps
   * when it counted; see DECISIONS "Dream Credits").
   */
  countsForCredits: boolean;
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
  people: { id: number; name: string; orgName: string | null; submittedAt: string | null; inProgress: boolean; /** A dummy account (#189); only while dummy data is included. */ isDummy?: true }[];
  /** Responses per day since sending. */
  timeline: { day: string; count: number }[];
  /** Dummy data is included and some of these recipients are dummy accounts (owner decision #189). */
  includesDummy?: true;
}

export interface SurveyComparePoint { surveyId: number; answered: number; average: number | null; /** The unrounded average, for working out a change. */ exactAverage?: number; counts: { option: string; count: number; percent: number }[] }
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
  questions: {
    question: SurveyQuestion; /** The options every point's counts follow, in order. */ options: string[]; points: (SurveyComparePoint | null)[]; change: number | null;
    /** Matched comparisons of a number, scale or stars question: each person's own change from the first survey that asked it to the last. */
    individual?: { people: number; wentUp: number; stayedTheSame: number; wentDown: number; medianChange: number | null; byPerson?: { name: string; userId?: number; first: number; last: number; change: number }[] };
    /**
     * Matched comparisons of a yes/no or single-choice question: each person's own answer, first survey that asked it to
     * the last, by name. yes_no: no→yes, yes→no, yes both times, no both times. ordered (an agree or frequency scale):
     * steps up, same, down. unordered choices: same answer or a different one.
     */
    answerChanges?:
      | { kind: 'yes_no'; people: number; noToYes: string[]; yesToNo: string[]; yesBothTimes: string[]; noBothTimes: string[] }
      | { kind: 'ordered'; people: number; order: string[]; wentUp: string[]; stayedTheSame: string[]; wentDown: string[]; stepsUp: { name: string; steps: number }[] }
      | { kind: 'unordered'; people: number; sameAnswer: string[]; differentAnswer: string[] };
  }[];
  /** Per survey: questions that have no counterpart (or are free text). */
  notShared: { surveyId: number; prompts: string[] }[];
}

/** One person's complete response (never available on anonymous surveys). */
export interface SurveyResponse { userId: number; name: string; orgName: string | null; submittedAt: string; answers: Record<number, SurveyAnswerValue>; /** A dummy account's answers (#189). */ isDummy?: true }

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
  /** Dreamer view with Dream Credits on only: this survey keeps their credits earning (absent otherwise). */
  countsForCredits?: true;
  /** Closed, but still open to them because it counts for their Dream Credits. */
  answerableAfterClose?: true;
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
/** A date is a target (when we would like it; the default) or a deadline (it has to happen by then). */
export type DueKind = 'target' | 'deadline';
/** `id` is stable for the life of the step, so two people can tick different steps at once. */
export interface ChecklistItem { id: string; text: string; done: boolean }
export interface TopFor { member: TeamMember; rank: 1 | 2 | 3 }
export interface Task {
  id: number;
  projectId: number;
  columnId: number;
  title: string;
  description: string;
  assignee: TeamMember | null;
  /** YYYY-MM-DD */
  dueOn: string | null;
  dueKind: DueKind;
  /** Shown as "Importance": Nice to have / Normal / Important / Critical. */
  priority: TaskPriority;
  labels: string[];
  checklist: ChecklistItem[];
  position: number;
  comments: number;
  createdBy: TeamMember;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  /** Goes up by one with every content change. A content edit sends the rev it started from. */
  rev: number;
  updatedBy: TeamMember | null;
  /** Whose top 3 this task is in, best rank first. */
  topFor: TopFor[];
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
  /** Open tasks past their date (missedDeadlines + pastTargets). */
  overdue: number;
  /** Open tasks whose deadline has passed. */
  missedDeadlines: number;
  /** Open tasks whose target has passed. */
  pastTargets: number;
  myOpenTasks: number;
}
export interface ProjectDetail extends ProjectSummary { columns: ProjectColumn[]; tasks: Task[]; labels: string[] }
export interface TaskComment { id: number; author: TeamMember; body: string; createdAt: string }
/** A task with where it lives, for "my tasks". */
export interface MyTask extends Task { projectName: string; projectColor: string; columnName: string; done: boolean }

export type ChecklistOp =
  | { op: 'add'; text: string }
  | { op: 'toggle'; itemId: string; done: boolean }
  | { op: 'rename'; itemId: string; text: string }
  | { op: 'remove'; itemId: string };
export interface LabelOp { op: 'add' | 'remove'; label: string }

/** An idea for later: off the boards and out of every list until someone moves it into a project. */
export interface TeamIdea { id: number; title: string; notes: string; project: { id: number; name: string } | null; createdBy: TeamMember; createdAt: string; updatedAt: string; rev: number }
export interface MemberPriorities { member: TeamMember; tasks: (MyTask & { rank: 1 | 2 | 3 })[] }
/** `mine` = my task ids in rank order. `members` = every current team member, the viewer first. */
export interface TeamPriorities { mine: number[]; members: MemberPriorities[] }

/* Think out loud */
export type ThinkKind = 'project' | 'task' | 'steps' | 'update' | 'comment' | 'idea' | 'priority';
/** What the planner returns for one item. Empty string / 0 / false / [] mean "not set". */
export interface ThinkItemCore {
  /** i1, i2 … */
  ref: string;
  kind: ThinkKind;
  /** Project name, task or idea title; for steps / update / comment / priority: the existing task's title. */
  title: string;
  /** Project description, task description, idea notes, comment text, or text to add to a description. */
  notes: string;
  /** Half a sentence on why this kind. */
  why: string;
  /** project: task titles. task: checklist steps. steps: steps to add. update: the complete revised checklist ([] = leave it). */
  tasks: string[];
  /** An existing project (task, idea). */
  projectId: number;
  /** The ref of a new project in this plan (task). */
  projectRef: string;
  /** An existing task (steps, update, comment, priority). */
  taskId: number;
  /** The ref of a new task in this plan (priority). */
  taskRef: string;
  /** Column name for a new task; '' = the first column. */
  column: string;
  /** YYYY-MM-DD, only if the person said or clearly implied it. */
  when: string;
  /** True only if that date is a real deadline. */
  deadline: boolean;
  /** A team member's first name, only if the person said who. */
  who: string;
  importance: '' | TaskPriority;
  labels: string[];
  /** 1–3 for kind 'priority', else 0. */
  rank: number;
}
export interface TaskSnapshot { id: number; rev: number; projectId: number; projectName: string; title: string; description: string; checklist: ChecklistItem[]; dueOn: string | null; dueKind: DueKind; assignee: TeamMember | null; priority: TaskPriority }
/** A plan item as the browser gets it: the planner's item plus what the server looked up. */
export interface ThinkItem extends ThinkItemCore {
  /** Why this item cannot be set up. Shown, and the item cannot be ticked. */
  problem?: string;
  /** Gentle notes, e.g. "No one called Sam is on the team, so this stays unassigned." */
  notes2?: string[];
  /** The existing task as it is now (steps / update / comment / priority). */
  before?: TaskSnapshot;
  /** The existing project's name. */
  projectName?: string;
  /** `who`, when it names exactly one team member. */
  assignee?: TeamMember | null;
}
export interface ThinkPlan { summary: string; questions: string[]; items: ThinkItem[] }
/**
 * What went to the planner, as counts for the screen. `namesRemoved`: mentions of dreamers that were left out (a name
 * taken out of what the person wrote, or a task, step or idea line left out because it mentions a dreamer).
 */
export interface ThinkSent { projects: number; tasks: number; ideas: number; members: number; namesRemoved: number }
/**
 * off = not connected (no key on the server); ai = the real model; sample = a simple test planner that only a
 * non-production server with DC_AI_FAKE=1 uses (nothing leaves the server). `demoPerDay`: for sample-data accounts,
 * how many plans the whole demo may make in a day.
 */
export interface ThinkStatus { mode: 'off' | 'ai' | 'sample'; paused: boolean; perHour: number; textMax: number; demoPerDay?: number }
/**
 * An item sent back for set-up. `removeItemIds` (update only): the checklist steps the person saw under "Comes off".
 * `rev` (update only): the task's rev in the "before" picture the person approved; a task changed since is left out.
 */
export type ThinkApplyItem = ThinkItemCore & { removeItemIds?: string[]; rev?: number };
export interface ThinkMade { kind: ThinkKind; label: string; href: string }
export interface ThinkSkipped { ref: string; title: string; reason: string }
export interface ThinkAlert { member: TeamMember; pausedAt: string; calls: number }

/* ---------- Data: CSV export and import (Director) ---------- */

export interface DataColumn { key: string; label: string; required?: boolean; hint?: string }
export interface ExportDataset { key: string; label: string; description: string; columns: DataColumn[]; /** `dummy`: offers "Include dummy accounts" (owner decision #188); they are left out otherwise. */ filters: ('org' | 'dates' | 'dummy')[]; rows: number }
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

export type BlockType = 'checkin' | 'content' | 'poll' | 'wrapup';
export type PollKind = 'single' | 'multi' | 'scale' | 'text';
/** When the room sees a poll's results: as answers come in, once it is closed, or never (facilitator only). */
export type PollReveal = 'live' | 'after' | 'never';
export type PollState = 'ready' | 'open' | 'closed';
export interface PollOption { id: string; label: string }
export interface PollConfig {
  kind: PollKind;
  /** single / multi only (2 to 8). */
  options: PollOption[];
  /** scale only: words under 0 and under 10. */
  lowLabel: string;
  highLabel: string;
  showResults: PollReveal;
  /** The room sees results without names. The facilitator and Directors always see names. */
  anonymous: boolean;
}
/** One part of a session plan. For a poll, `title` is the question. */
export interface PlanBlock {
  id: string;
  type: BlockType;
  title: string;
  body: string;
  /** "Locked until I get to it". */
  startsLocked: boolean;
  /** content only */
  prompts: string[];
  /** content only */
  link: { url: string; label: string } | null;
  /** poll only, else null */
  poll: PollConfig | null;
}
/** What clients send. Everything but type and title may be left out; ids are made up by the server when missing. */
export type PlanBlockInput = Pick<PlanBlock, 'type' | 'title'> & Partial<Omit<PlanBlock, 'type' | 'title' | 'poll' | 'link'>> & {
  link?: { url: string; label?: string } | null;
  poll?: (Partial<Omit<PollConfig, 'kind' | 'options'>> & { kind: PollKind; options?: { id?: string; label: string }[] }) | null;
};

export interface SessionPlanSummary { id: number; name: string; description: string; parts: number; polls: number; updatedAt: string }
export interface SessionPlan extends SessionPlanSummary { blocks: PlanBlock[] }
/** A ready-made plan (the same for everyone; cannot be edited, only copied). */
export interface StarterPlan { key: string; name: string; description: string; blocks: PlanBlock[] }
export interface PlanLibrary { plans: SessionPlanSummary[]; starters: StarterPlan[] }
export interface PlanBody { name?: string; description?: string; blocks?: PlanBlockInput[]; /** Start as a copy of one of my plans. */ copyOf?: number; /** Start as a copy of a ready-made plan. */ starter?: string }

export type PollAnswerValue = string | string[] | number;
export interface PollResults {
  /** single / multi: one row per option, in the poll's order. */
  counts: { optionId: string; label: string; count: number; names?: string[] }[];
  /** scale */
  average: number | null;
  /** scale: always 11 rows, 0 to 10. */
  distribution: { value: number; count: number; names?: string[] }[];
  /** text: same words (trimmed, case-insensitive) are merged; most frequent first, then A to Z. */
  texts: { text: string; count: number; names?: string[] }[];
}
export interface PollView extends PollConfig {
  state: PollState;
  openedAt: string | null;
  closedAt: string | null;
  /** Admitted people who have answered / admitted people. */
  answered: number;
  eligible: number;
  /** Attendees only: the viewer's own answer. */
  myAnswer: PollAnswerValue | null;
  /** null when the viewer may not see results (yet). */
  results: PollResults | null;
  /** Facilitator only: admitted people who have not answered yet. */
  waitingOn: string[];
}
export interface SessionBlock extends Omit<PlanBlock, 'poll'> {
  /** Locked for attendees right now (the part the group is on is open whatever this says). */
  locked: boolean;
  /** The viewer may open this part. Always true for the facilitator. When false, body/prompts/link/poll are empty. */
  canOpen: boolean;
  poll: PollView | null;
}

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
export interface GroupPerson { userId: number; dreamerId: number | null; name: string; initials: string; status: GroupMemberStatus; note: string; appliedAt: string; /** A dummy account (#189): shown with the Dummy tag. */ isDummy?: true }
/** A member's own part in a past session (never anyone else's). */
export interface MySessionMark { attended: boolean; rating: number | null; canRate: boolean }
export interface GroupSessionSummary { id: number; title: string; status: 'live' | 'ended'; startedAt: string; endedAt: string | null; attended: number; averageRating: number | null; ratings: number; /** Members only. */ mine?: MySessionMark }
export interface GroupDetail extends GroupSummary {
  /** The group's usual session plan. Dreamers get parts that start locked as title and type only, and never a poll's settings. */
  flow: PlanBlock[];
  /** Staff only (empty for dreamers). */
  people: GroupPerson[];
  sessions: GroupSessionSummary[];
  /** The viewer's own application (dreamers), so the page can show back what they wrote. */
  myApplication?: { note: string; appliedAt: string } | null;
}
export interface SessionAttendee {
  userId: number;
  name: string;
  /** A dummy account (#189): shown with the Dummy tag. */
  isDummy?: true;
  initials: string;
  status: 'requested' | 'approved' | 'declined';
  checkedIn: boolean;
  rating: number | null;
  ratingComment: string;
  /** Approved people only: true while they follow the facilitator. */
  following: boolean;
  /** Approved people only: the part they are on (the current part while following). */
  atBlockId: string | null;
}
export interface GroupSessionView {
  id: number;
  /** Changes whenever anything this viewer can see changes. Send it back as ?since= to get GroupSessionUnchanged. */
  version: string;
  group: { id: number; name: string; kind: GroupKind };
  title: string;
  status: 'live' | 'ended';
  startedAt: string;
  endedAt: string | null;
  facilitator: { id: number; name: string };
  canManage: boolean;
  /** Facilitator only: a fingerprint of the parts as written. Send it back when saving edited parts. */
  flowRev?: string;
  /** Facilitator only: whether this viewer sees names on every poll answer (Directors, and whoever ran the session). */
  seesNames?: boolean;
  /** Facilitator who did not run this session: how many people rated (who rated what stays with the person who ran it). */
  ratingsGiven?: number;
  /** The session's parts. Empty until the viewer is let in. */
  flow: SessionBlock[];
  /** Where the facilitator is: index into flow, and the same thing as an id (null when flow is empty). */
  currentStep: number;
  currentBlockId: string | null;
  /** Facilitator only: the library plan this session was started from (id is null when it is not, or no longer, one of the viewer's plans). */
  plan: { id: number | null; name: string } | null;
  /** The viewer attended and may still add or change a rating. */
  ratingOpen?: boolean;
  /** The viewer's own attendance (dreamers); null before they ask to join. */
  me: {
    status: 'requested' | 'approved' | 'declined';
    checkedIn: boolean;
    rating: number | null;
    ratingComment: string;
    /** Approved only. */
    following: boolean;
    atBlockId: string | null;
    /** Goes up each time the facilitator brings this person back to the group. */
    broughtSeq: number;
    /** They were let in at some point (so "declined" now means they were taken out). */
    wasIn: boolean;
  } | null;
  /** Facilitator only: everyone who asked to join. */
  attendees: SessionAttendee[];
  /** Facilitator only: members who have not asked to join. */
  notHere: { userId: number; name: string; isDummy?: true }[];
  approvedCount: number;
  averageRating: number | null;
}
export interface GroupSessionUnchanged { unchanged: true; version: string }

export interface StartSessionBody { title?: string; /** One of my plans. */ planId?: number; /** A ready-made plan's key. */ starter?: string }
export interface UpdateSessionBody { title?: string; currentBlockId?: string; /** Kept for older callers; currentBlockId wins. */ currentStep?: number; flow?: PlanBlockInput[]; /** Required with flow: the flowRev the editor started from (409 `stale` when the parts have changed since). */ flowRev?: string; /** With flow: agree to delete the answers of any removed poll (409 `has_answers` without it). */ deleteAnswers?: boolean; status?: 'ended' | 'live' }
export interface QuickPollBody { title: string; body?: string; poll: NonNullable<PlanBlockInput['poll']> }
export interface SavePlanBody { target: 'new' | 'source' | 'group'; /** For 'new'. */ name?: string }
export interface SavePlanResult { plan: SessionPlanSummary | null; session: GroupSessionView }

/* ---------- Staff KPIs and the Dream Team KPI review ---------- */

/** 'up' means a higher value is better; 'down' means a lower value is better. */
export type KpiDirection = 'up' | 'down';
/** How often a new value is expected. Periods are calendar weeks (Monday start), months and quarters, in UTC. */
export type KpiCadence = 'weekly' | 'monthly' | 'quarterly';
/** The role a KPI is for. */
export type KpiRole = 'coach' | 'director';
/**
 * Where the latest value sits against the target:
 * on_target / off_target (respecting direction), no_target (no target set), no_data (a target but nothing logged yet).
 */
export type KpiStatus = 'on_target' | 'off_target' | 'no_target' | 'no_data';
export type KpiEntrySource = 'self' | 'review';
/** A coach or Director, as shown on KPI screens. */
export interface KpiPerson { id: number; name: string; initials: string; /** A dummy account (#189): shown with the Dummy tag. */ isDummy?: true }

export interface KpiEntry {
  id: number;
  kpiId: number;
  value: number;
  note: string;
  /** When the value applies (may be back-dated, never in the future). */
  occurredAt: string;
  /** 'review' when a Director recorded it during a Dream Team KPI review. */
  source: KpiEntrySource;
  reviewId: number | null;
  /** Who logged it (null if that account is gone). */
  by: { id: number; name: string } | null;
  /** The viewer may change or delete this entry (the owner for their own entries; a Director for review entries, while that review is under way). */
  canEdit: boolean;
}

export interface Kpi {
  id: number;
  owner: KpiPerson;
  role: KpiRole;
  /** False when the owner no longer holds the role this KPI is for: it is kept, but nothing is due and nothing can be logged. */
  roleHeld: boolean;
  name: string;
  description: string;
  /** Free text, e.g. "sessions", "%", "hours". May be empty. */
  unit: string;
  direction: KpiDirection;
  target: number | null;
  cadence: KpiCadence;
  archivedAt: string | null;
  createdAt: string;
  /** The Director who set this KPI for the owner; null when the owner set it themselves. */
  setBy: { id: number; name: string } | null;
  /** The most recent entry by date. */
  latest: KpiEntry | null;
  /** The value of the entry before the latest. */
  previousValue: number | null;
  /** Latest value minus the previous one; null with fewer than two entries. */
  change: number | null;
  /** Whether that change is good news for this KPI's direction. */
  trend: 'better' | 'worse' | 'flat' | null;
  status: KpiStatus;
  /** 0–100: how far the latest value is toward the target (100 = met). Null without a target or a value. */
  progress: number | null;
  /** No entry yet in the current cadence period, counted in the viewer's own days (always false once archived, and inside a completed review). */
  due: boolean;
  /** First day (YYYY-MM-DD) of the current cadence period where the viewer is. */
  periodStart: string;
  /** Every entry, oldest first (the most recent 200), for the trend chart and the history list. */
  entries: KpiEntry[];
  /** The viewer may edit or archive this KPI (its owner, or a Director). */
  canEdit: boolean;
  /** The viewer may log entries (the owner only; Directors record values inside a review). */
  canLog: boolean;
}

/** Body for POST /api/kpis. Only `name` is required. `userId` is for Directors adding a KPI for someone else. */
export interface KpiInput {
  userId?: number;
  name?: string;
  description?: string;
  unit?: string;
  direction?: KpiDirection;
  target?: number | null;
  cadence?: KpiCadence;
  role?: KpiRole;
  /** PATCH only. */
  archived?: boolean;
}
/** Body for POST /api/kpis/:id/entries (value required) and PATCH /api/kpis/entries/:entryId (all optional). */
export interface KpiEntryInput { value?: number; note?: string; /** ISO date-time or YYYY-MM-DD; defaults to now. */ occurredAt?: string }

/** GET /api/kpis: one person's KPIs, active first. */
export interface KpiBoard {
  person: KpiPerson;
  /** The roles this person holds on the Dream Team (choices for a KPI's role). */
  roles: KpiRole[];
  /** True when the viewer is looking at their own KPIs. */
  isMe: boolean;
  /** The viewer may add KPIs here (their own, or a Director looking at anyone). */
  canAdd: boolean;
  kpis: Kpi[];
}

/** One row of the Director's team view. Counts cover active (not archived) KPIs. */
export interface KpiTeamMember {
  person: KpiPerson;
  roles: KpiRole[];
  isMe: boolean;
  kpis: number;
  onTarget: number;
  offTarget: number;
  /** KPIs with no target set. */
  noTarget: number;
  /** KPIs with a target but nothing logged yet. */
  noData: number;
  /** KPIs with no entry in their current period. */
  due: number;
  /** When the last completed review was completed. */
  lastReviewAt: string | null;
  lastReviewId: number | null;
  /** A review under way for this person, if any. */
  liveReviewId: number | null;
  /** The viewer may start a review with this person (anyone but themselves). */
  canReview: boolean;
}

export type KpiReviewStatus = 'live' | 'completed';
export interface KpiCommitment { id: string; text: string; done: boolean }
export interface KpiReviewSummary {
  id: number;
  subject: KpiPerson;
  /** The Director who started it (null if that account is gone). */
  director: KpiPerson | null;
  status: KpiReviewStatus;
  startedAt: string;
  completedAt: string | null;
  commitments: number;
  commitmentsDone: number;
  /** The viewer runs this review (a Director who is not its subject). */
  canManage: boolean;
}
export interface KpiReviewItem {
  kpi: Kpi;
  /** The Director's comment on this KPI. */
  comment: string;
  /** The value recorded for this KPI during the review, if any. */
  entry: KpiEntry | null;
  /** The last value before the one recorded here (or before the review, when none was recorded). */
  before: { value: number; occurredAt: string } | null;
}
/** A Dream Team KPI review, as its Director or its subject sees it. */
export interface KpiReview extends Omit<KpiReviewSummary, 'commitments' | 'commitmentsDone'> {
  /** Shared notes: the subject reads these. */
  notes: string;
  /** Director-only notes. The key is absent altogether for the subject. */
  privateNotes?: string;
  commitments: KpiCommitment[];
  /** Live: every active KPI of the subject. Completed: the KPIs that were covered, each as it stood when the review was completed. */
  items: KpiReviewItem[];
}
/**
 * Body for PATCH /api/kpis/reviews/:id. A Director may send any of it. The subject may send only
 * `commitments`, and only the `done` flag of existing commitments is applied.
 */
export interface KpiReviewPatch {
  notes?: string;
  privateNotes?: string;
  /** The full list in order. Items without an id are new. Leave `done` out to keep the tick a commitment already has. */
  commitments?: { id?: string; text?: string; done?: boolean }[];
  /** 'completed' completes the review; 'live' reopens it. */
  status?: KpiReviewStatus;
  items?: { kpiId: number; comment: string }[];
}
