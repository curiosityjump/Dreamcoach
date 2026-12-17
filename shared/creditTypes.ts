// Dream Credits: the API contract (what /api/credits and /api/program return). The ledger types themselves live in
// shared/credits.ts. Nothing here is ever sent to a coach: coach and StaffDreamer payloads carry no credit fields.
import type {
  AdjustmentKind, BoardAnswer, CreditLedger, CreditRequestStatus, DropReason, EnrollmentStatus, ExpiryLevel, LedgerMonth,
  MonthChecks, MonthState, ProgramEventKind,
} from './credits.ts';

/** A program as the Director manages it. Months are Eastern 'YYYY-MM'. */
export interface CreditProgram {
  id: number;
  name: string;
  description: string;
  startsOn: string; // YYYY-MM-DD
  endsOn: string; // YYYY-MM-DD
  startMonth: string;
  endMonth: string;
  months: string[];
  /** The last month its credits can be used (end of day, Eastern, on the last day). */
  expiryMonth: string;
  expiresOn: string;
  enrolled: number;
  dropped: number;
  completed: number;
  creditsOn: number;
  eventCount: number;
}

export interface ProgramEventView {
  id: number;
  programId: number;
  title: string;
  kind: ProgramEventKind;
  startsAt: string;
  endsAt: string | null;
  location: string;
  description: string;
  month: string;
  /** Director only: who attended. A people list, so dummy accounts are in it, marked (#189). */
  attendees?: { userId: number; name: string; isDummy?: true }[];
}

export interface EnrollmentView {
  id: number;
  userId: number;
  name: string;
  /** A dummy account, made up for testing (owner decision #189): shown with the Dummy tag. */
  isDummy?: true;
  programId: number;
  programName: string;
  status: EnrollmentStatus;
  startedOn: string;
  endedOn: string | null;
  dropReason: DropReason | null;
  dropNote: string;
  creditsOn: boolean;
  creditsFromMonth: string | null;
  creditsOnAt: string | null;
  creditsOffAt: string | null;
  creditsOffNote: string;
  createdAt: string;
}

export interface ProgramDetail extends CreditProgram {
  events: ProgramEventView[];
  enrollments: EnrollmentView[];
}

/** One request, as its owner or the Director sees it. */
export interface CreditRequestView {
  id: number;
  userId: number;
  dreamText: string;
  dreamId: number | null;
  amount: number;
  board: BoardAnswer;
  status: CreditRequestStatus;
  directorNote: string;
  decidedAt: string | null;
  createdAt: string;
  month: string;
  /** Director only. */
  name?: string;
  /** A dummy account, made up for testing (owner decision #189): shown with the Dummy tag. */
  isDummy?: true;
  /** Director only (never shown to the dreamer: the app says "the Director"). */
  decidedByName?: string | null;
  /** Director's queue only: the person's balance now (a pending request is already held in it). */
  balance?: { availableNow: number; held: number; monthlyRoom: number };
}

/** An adjustment as the Director sees it. */
export interface CreditAdjustmentView {
  id: number;
  userId: number;
  programId: number;
  programName: string;
  kind: AdjustmentKind;
  month: string | null;
  amount: number;
  reason: string;
  reasonVisible: boolean;
  createdAt: string;
  createdByName: string | null;
  undoneAt: string | null;
  undoneByName: string | null;
}

/** An adjustment as the dreamer sees it: the change always, the reason only when the Director chose to show it. */
export interface MyCreditAdjustment {
  id: number;
  programId: number;
  kind: AdjustmentKind;
  month: string | null;
  amount: number;
  reason: string | null;
  createdAt: string;
}

/** Something that counted towards a month: a one-on-one, a group session or a program event. */
export interface AttendedSession {
  kind: 'one_on_one' | 'group_session' | 'program_event';
  at: string; // ISO instant
  month: string; // Eastern 'YYYY-MM'
  title: string;
  /** one_on_one: the coach; group_session: the group; program_event: the event kind's label. */
  detail: string;
}

/** GET /api/credits/me (dreamer view, credits on). */
export interface MyCredits {
  name: string;
  ledger: CreditLedger;
  sessions: AttendedSession[];
  requests: CreditRequestView[];
  adjustments: MyCreditAdjustment[];
  reference: string[];
  /** Their own dreams, for the request form's picker. isPrivate: an Only-me dream (listed only while private entries show). */
  dreams: { id: number; title: string; isPrivate: boolean }[];
}

export interface NewCreditRequest {
  dreamText: string;
  dreamId?: number | null;
  amount: number;
  board: BoardAnswer;
}

/** GET /api/program/me: the schedule of the program the dreamer is enrolled in. */
export interface MyProgramSchedule {
  program: { id: number; name: string; description: string; startsOn: string; endsOn: string };
  months: {
    month: string;
    index: number;
    events: ProgramEventView[];
    /** Only when Dream Credits are visible to them. */
    credit?: { state: MonthState; amount: number; checks: MonthChecks };
  }[];
  /** Program surveys sent to them that count (the Intake, Midpoint and Final surveys). */
  surveys: { id: number; title: string; sentAt: string; submittedAt: string | null }[];
  creditsVisible: boolean;
}

/** One row of the Director's People table. */
export interface CreditPersonRow {
  userId: number;
  name: string;
  /** A dummy account, made up for testing (owner decision #189): shown with the Dummy tag. */
  isDummy?: true;
  email: string;
  dreamerId: number | null;
  /** The program of their open enrollment, or of their latest one. */
  program: { id: number; name: string } | null;
  enrollmentStatus: EnrollmentStatus | null;
  dropped: boolean;
  dropReason: DropReason | null;
  creditsOn: boolean;
  /** Credits were on at some point (even if off now). */
  everOn: boolean;
  available: number;
  comingLater: number;
  held: number;
  used: number;
  earned: number;
  expired: number;
  forfeited: number;
  /** The earliest expiry among their unexpired credits with something unused. */
  expiresOn: string | null;
  expiryLevel: ExpiryLevel;
  /** The current month in their open program, when there is one. */
  thisMonth: { state: MonthState; checks: MonthChecks } | null;
  /** Counted surveys outstanding now while they are earning. */
  surveysOutstanding: string[];
  pendingRequests: number;
}

export interface CreditOverview {
  people: CreditPersonRow[];
  pendingRequests: number;
  programs: CreditProgram[];
  currentMonth: string;
}

/** GET /api/credits/director/people/:userId */
export interface CreditPersonDetail {
  person: { userId: number; name: string; email: string; dreamerId: number | null; dreamerStatus: string | null; coachName: string | null; /** A dummy account (#189). */ isDummy?: true };
  ledger: CreditLedger;
  /** What the dreamer would see (their own view shows credits only while some enrollment has them on). */
  creditsVisible: boolean;
  enrollments: EnrollmentView[];
  adjustments: CreditAdjustmentView[];
  requests: CreditRequestView[];
  sessions: AttendedSession[];
}

/** Everyone the Turn on dialog can pick from: expanded from an org or group into a checklist. */
export interface CreditCandidate {
  userId: number;
  name: string;
  /** A dummy account, made up for testing (owner decision #189): shown with the Dummy tag. */
  isDummy?: true;
  email: string;
  /** Has a coach or Director view as well (often staff rather than a resident). */
  isStaff: boolean;
  orgIds: number[];
  groupIds: number[];
  enrollments: { id: number; programId: number; status: EnrollmentStatus; creditsOn: boolean }[];
}

export interface CreditCandidates {
  people: CreditCandidate[];
  orgs: { id: number; name: string }[];
  groups: { id: number; name: string; kind: string }[];
}

/** The result of a bulk turn-on or enroll. */
export interface BulkCreditResult {
  changed: number[];
  alreadyOn: number[];
  enrolled: number[];
  skipped: { userId: number; name: string; reason: string }[];
}

export interface DropOptions {
  reason: DropReason;
  note?: string;
  endedOn?: string;
  unassignCoach?: boolean;
  removeFromOrgs?: boolean;
  creditsOff?: boolean;
  forfeit?: boolean;
}

export type { LedgerMonth };
