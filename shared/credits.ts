// Dream Credits: policy constants, types and the PURE ledger (no database, no clock: `now` is always passed in).
// The server loads the inputs (realm-scoped) and calls computeCreditLedger(); the client only renders its output.
// Months are US Eastern calendar months written 'YYYY-MM' (shared/zone.ts). Policy and reasoning: docs/DECISIONS.md
// "Dream Credits".
import { addMonths, dayOfInstant, fmtLongDay, fmtMonth, lastDayOfMonth, monthEndInstant, monthEndMs, monthOfInstant, monthRange, monthStartMs, monthsBetween, EASTERN_TZ } from './zone.ts';

/* ---------- policy constants ---------- */

/** Credits earned for each program month that meets the requirements ($1 each). */
export const CREDITS_PER_MONTH = 200;
/** Accrued credits per (person, program) stop here. Director add/remove adjustments are not capped. */
export const CREDIT_CAP_PER_PROGRAM = 2000;
/** At most this many credits may be requested (requested + approved) per Eastern calendar month. */
export const MONTHLY_WITHDRAWAL_LIMIT = 400;
/** Credits expire at the end of the 12th month after the program's last month (end of day, Eastern). */
export const EXPIRY_MONTHS_AFTER_PROGRAM = 12;
/** The time zone every credit month follows. */
export const CREDIT_TZ = EASTERN_TZ;
/** A new program's default length in months. */
export const PROGRAM_MONTHS_DEFAULT = 10;
/** Expiry signal buffers, in months beyond what the 400-a-month limit strictly needs (approval and payroll take time). */
export const EXPIRY_URGENT_BUFFER = 1;
export const EXPIRY_SOON_BUFFER = 3;

/* ---------- enums and their labels ---------- */

export const ENROLLMENT_STATUSES = ['enrolled', 'dropped', 'completed'] as const;
export type EnrollmentStatus = (typeof ENROLLMENT_STATUSES)[number];

export const DROP_REASONS = ['chose_to_leave', 'left_company', 'other'] as const;
export type DropReason = (typeof DROP_REASONS)[number];
export const DROP_REASON_LABEL: Record<DropReason, string> = {
  chose_to_leave: 'Chose to leave the program',
  left_company: 'Left the company',
  other: 'Other',
};

export const ADJUSTMENT_KINDS = ['add', 'remove', 'count_month', 'forfeit'] as const;
export type AdjustmentKind = (typeof ADJUSTMENT_KINDS)[number];
export const ADJUSTMENT_KIND_LABEL: Record<AdjustmentKind, string> = {
  add: 'Credits added',
  remove: 'Credits removed',
  count_month: 'Month counted',
  forfeit: 'Unused credits forfeited',
};

export const BOARD_ANSWERS = ['yes', 'not_yet', 'please_add', 'not_willing'] as const;
export type BoardAnswer = (typeof BOARD_ANSWERS)[number];
/** The Dream Board question's options, worded as on the owner's form (plus "please add it for me"). */
export const BOARD_ANSWER_LABEL: Record<BoardAnswer, string> = {
  yes: 'Yes!',
  not_yet: 'Not yet, but I will',
  please_add: 'Please add it to the Dream Board for me! (A member of the Dream Team will do this)',
  not_willing: "I'm not willing to add this dream to the board",
};

export const CREDIT_REQUEST_STATUSES = ['requested', 'approved', 'returned', 'cancelled'] as const;
export type CreditRequestStatus = (typeof CREDIT_REQUEST_STATUSES)[number];
export const CREDIT_REQUEST_STATUS_LABEL: Record<CreditRequestStatus, string> = {
  requested: 'Requested',
  approved: 'Approved',
  returned: 'Returned',
  cancelled: 'Cancelled',
};

export const PROGRAM_EVENT_KINDS = ['inspiration', 'workshop', 'dream_manager', 'other'] as const;
export type ProgramEventKind = (typeof PROGRAM_EVENT_KINDS)[number];
export const PROGRAM_EVENT_KIND_LABEL: Record<ProgramEventKind, string> = {
  inspiration: 'Inspiration Session',
  workshop: 'Workshop',
  dream_manager: 'Dream Manager Session',
  other: 'Program event',
};

export const isOneOf = <T extends string>(xs: readonly T[], v: unknown): v is T => typeof v === 'string' && (xs as readonly string[]).includes(v);

/* ---------- program periods ---------- */

/** The Eastern months a program period touches: every month overlapping [startsOn, endsOn] (YYYY-MM-DD dates). */
export function programMonths(startsOn: string, endsOn: string): string[] {
  return monthRange(startsOn.slice(0, 7), endsOn.slice(0, 7));
}

/** Month-aligned dates for a program that starts in `startMonth` and runs `months` months (the program editor). */
export function alignedProgramDates(startMonth: string, months = PROGRAM_MONTHS_DEFAULT): { startsOn: string; endsOn: string } {
  return { startsOn: `${startMonth}-01`, endsOn: lastDayOfMonth(addMonths(startMonth, Math.max(1, Math.floor(months)) - 1)) };
}

/** The month credits from a program expire (end of day, Eastern, on its last day). Program ending Oct 2026 -> 2027-10. */
export const expiryMonthOf = (endsOn: string): string => addMonths(endsOn.slice(0, 7), EXPIRY_MONTHS_AFTER_PROGRAM);

/* ---------- inputs ---------- */

export interface LedgerProgram {
  id: number;
  name: string;
  startsOn: string; // YYYY-MM-DD
  endsOn: string; // YYYY-MM-DD
}

export interface LedgerEnrollment {
  id: number;
  programId: number;
  status: EnrollmentStatus;
  startedOn: string; // YYYY-MM-DD
  endedOn: string | null; // the date dropped or completed
  creditsOn: boolean;
  creditsFromMonth: string | null; // null: from the month the enrollment started
  creditsOnAt: string | null; // when credits were (last) turned on; null and !creditsOn = never turned on
  creditsOffAt: string | null; // when credits were turned off (only read while !creditsOn)
  /** Earlier periods credits were off and then turned back on: a month whose end falls in [offAt, onAt) is not counted. */
  creditsGaps?: { offAt: string; onAt: string }[];
}

/** A counted survey sent to the person (survey_recipients row of a survey with countsForCredits). */
export interface LedgerSurvey {
  surveyId: number;
  title: string;
  sentAt: string; // ISO instant
  firstSubmittedAt: string | null; // ISO instant
  /**
   * When the survey counted for Dream Credits. Omitted: the whole time since it was sent (the flag was set before
   * sending and never changed). A month end outside every period is not held up by it, so switching the flag after
   * sending never rewrites closed months.
   */
  countsDuring?: CountPeriod[];
}

/** A stretch of time a survey counted for credits: [from, to), null = open-ended. */
export interface CountPeriod { from: string | null; to: string | null }

export interface LedgerAdjustment {
  id: number;
  programId: number;
  kind: AdjustmentKind;
  month: string | null; // count_month only
  amount: number; // add / remove / forfeit; count_month ignores it (it counts the month as earned)
  reason: string;
  reasonVisible: boolean;
  createdAt: string;
  undoneAt: string | null;
}

export interface LedgerRequest {
  id: number;
  amount: number;
  status: CreditRequestStatus;
  createdAt: string;
  month: string; // Eastern month of createdAt
  /** When the Director approved or returned it (an approval counts against that Eastern month's 400). */
  decidedAt?: string | null;
}

export interface LedgerInput {
  programs: LedgerProgram[];
  enrollments: LedgerEnrollment[];
  /** Instants (occurred_at) of completed one-on-ones. */
  oneOnOnes: string[];
  /** Instants of events attended: ended group sessions (started_at) and program events (starts_at). */
  events: string[];
  surveys: LedgerSurvey[];
  adjustments: LedgerAdjustment[];
  requests: LedgerRequest[];
  now: string | number | Date;
}

/* ---------- output ---------- */

export type MonthState = 'not_counted' | 'upcoming' | 'in_progress' | 'earned' | 'earned_late' | 'counted' | 'missed' | 'capped';

/** Why a month did not count at all. */
export type NotCountedWhy =
  | 'before_credits' // before the month credits were turned on from
  | 'not_enrolled' // not (yet / any more) enrolled at the month's end
  | 'credits_off' // credits were off at the month's end
  | 'counted_elsewhere'; // the same month already earned in another program

export interface MonthChecks {
  oneOnOnes: number;
  events: number;
  /** Counted surveys outstanding at the month's end (or now, for the current month). */
  outstandingSurveys: { surveyId: number; title: string }[];
}

export interface LedgerMonth {
  month: string; // YYYY-MM
  /** 1-based position in the program period ("month 3 of 10"). */
  index: number;
  state: MonthState;
  /** Credits this month added to the bucket (0 unless earned / earned_late / counted). */
  amount: number;
  /** The month these credits can be used from (null when amount is 0). */
  availableFrom: string | null;
  checks: MonthChecks;
  /** missed: which requirements were not met. */
  reasons?: { noOneOnOne: boolean; noEvent: boolean; outstandingSurveys: string[] };
  notCountedWhy?: NotCountedWhy;
  /** earned_late: the surveys whose completion released it, and when the last of them was done. */
  late?: { surveys: string[]; doneAt: string };
  /** counted: the Director's adjustment. */
  counted?: { adjustmentId: number; reason: string; reasonVisible: boolean };
  /** earned / counted / earned_late, but trimmed to stay within the program cap. */
  cappedPartly?: boolean;
}

export type ExpiryLevel = 'none' | 'soon' | 'urgent';

export interface CreditBucket {
  programId: number;
  programName: string;
  startMonth: string;
  endMonth: string;
  /** Last month that can be withdrawn from; the credits expire at the end of its last day, Eastern. */
  expiryMonth: string;
  expiresAt: string; // ISO instant (last ms of expiryMonth, Eastern)
  expiresOn: string; // YYYY-MM-DD (Eastern date)
  months: LedgerMonth[];
  /** Credits from months (earned + earned_late + counted), after the cap. */
  accrued: number;
  /** Active add minus remove adjustments. */
  adjusted: number;
  earned: number; // accrued + adjusted
  /** Of `earned`, what has become usable by now (month after earning; adjustments at once). */
  released: number;
  used: number; // approved requests drawn from this bucket
  held: number; // requested (pending) drawn from this bucket
  /**
   * Unused credits closed by a forfeit. A forfeit closes the bucket as of its time: credits from months up to the
   * forfeit's month and changes by hand made before it are forfeited, including any that come back later (a returned
   * request, a late-survey month). Only months after it and later additions stay usable. Undoing the forfeit reopens it.
   */
  forfeited: number;
  /** When the latest active forfeit closed this bucket, or null. */
  closedAt: string | null;
  expired: number;
  /** Usable now. */
  available: number;
  /** Earned but usable only from a later month. */
  comingLater: number;
  /** available + comingLater. */
  unused: number;
  isExpired: boolean;
  expiry: { level: ExpiryLevel; monthsLeft: number; monthsNeeded: number };
}

export interface ExpirySignal {
  level: 'soon' | 'urgent';
  programId: number;
  /** Unused credits in the bucket that triggers the signal. */
  amount: number;
  expiresOn: string;
  /** Months of 400-credit requests it takes to use everything expiring by then. */
  monthsNeeded: number;
  monthsLeft: number;
}

export interface BlockingSurvey {
  surveyId: number;
  title: string;
  sentAt: string;
  /**
   * true: it holds up this month's credits now ("…to keep earning"). false: nothing earns now, but closed months are
   * waiting on it (e.g. after the program's last month), so the reminder only asks them to finish it.
   */
  keepsEarning: boolean;
}

export interface CreditTotals {
  availableNow: number;
  comingLater: number;
  earned: number;
  used: number;
  held: number;
  expired: number;
  forfeited: number;
}

export interface CreditLedger {
  currentMonth: string;
  /** Credits are on for at least one enrollment: the only rule for showing anything to the dreamer. */
  creditsOn: boolean;
  buckets: CreditBucket[];
  totals: CreditTotals;
  /** Approved this Eastern month, plus every request still waiting (it can be approved this month at the earliest). */
  thisMonthRequested: number;
  /** How much more may be requested this month (400 minus the above, never below 0). */
  monthlyRoom: number;
  /** The most pressing expiry signal, or null. */
  expiry: ExpirySignal | null;
  /**
   * Counted surveys outstanding now while the person is earning, and open surveys closed months are still waiting on:
   * drives the banner and the on-open modal.
   */
  blockingSurveys: BlockingSurvey[];
  /**
   * Requests (approved or waiting) that no credits cover any more, e.g. after a change of history by the Director. The
   * server refuses changes that would add to this and approvals of a request listed here.
   */
  uncovered: { requestId: number; amount: number }[];
}

/* ---------- the ledger ---------- */

const toMs = (t: string | number | Date) => (typeof t === 'number' ? t : typeof t === 'string' ? Date.parse(t) : t.getTime());

/** Count instants per Eastern month. */
function bucketByMonth(instants: string[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const t of instants) {
    if (!t || Number.isNaN(Date.parse(t))) continue;
    const m = monthOfInstant(t);
    out.set(m, (out.get(m) ?? 0) + 1);
  }
  return out;
}

/** Was the enrollment in the program at the end of `month`? A drop ends it before that month's end; completing does not. */
function enrolledAtEnd(e: LedgerEnrollment, month: string): boolean {
  const last = lastDayOfMonth(month);
  if (e.startedOn > last) return false;
  if (e.status === 'enrolled' || !e.endedOn) return true;
  // Completed: counts through the month it was completed in. Dropped: not counted in the month of the drop.
  return e.status === 'completed' ? e.endedOn.slice(0, 7) >= month : e.endedOn > last;
}

/** Were credits on for this enrollment at the end of `month` (ignoring the from-month)? */
function creditsOnAtEnd(e: LedgerEnrollment, month: string): boolean {
  const end = monthEndMs(month);
  if ((e.creditsGaps ?? []).some((g) => toMs(g.offAt) <= end && end < toMs(g.onAt))) return false;
  if (e.creditsOn) return true;
  if (!e.creditsOnAt || !e.creditsOffAt) return false;
  return toMs(e.creditsOffAt) > end;
}

const fromMonthOf = (e: LedgerEnrollment) => e.creditsFromMonth ?? e.startedOn.slice(0, 7);
const everOn = (e: LedgerEnrollment) => e.creditsOn || !!e.creditsOnAt;

/** For the current month: enrolled and credits on right now. */
function liveNow(e: LedgerEnrollment, month: string, nowMs: number): boolean {
  if (e.startedOn > dayOfInstant(nowMs)) return false;
  if (e.status === 'dropped') return false;
  if (e.status === 'completed' && e.endedOn && e.endedOn.slice(0, 7) < month) return false;
  return e.creditsOn && fromMonthOf(e) <= month;
}

/** Did the survey count for credits at this instant? */
export function surveyCountsAt(s: Pick<LedgerSurvey, 'countsDuring'>, ms: number): boolean {
  if (!s.countsDuring) return true;
  return s.countsDuring.some((p) => (p.from == null || toMs(p.from) <= ms) && (p.to == null || ms < toMs(p.to)));
}

/**
 * The periods a sent survey counts for credits after its "Counts for Dream Credits" switch moves at `at`. `current`
 * undefined = no periods recorded yet (it has counted since sending if `wasOn`). Only the future changes.
 */
export function nextCountPeriods(current: CountPeriod[] | undefined, wasOn: boolean, nowOn: boolean, at: string): CountPeriod[] | undefined {
  if (wasOn === nowOn) return current;
  const periods = current ? current.map((p) => ({ ...p })) : wasOn ? [{ from: null, to: null }] : [];
  if (nowOn) periods.push({ from: at, to: null });
  else for (const p of periods) if (p.to == null) p.to = at;
  return periods;
}

function outstandingAt(surveys: LedgerSurvey[], endMs: number): { surveyId: number; title: string }[] {
  return surveys
    .filter((s) => toMs(s.sentAt) <= endMs && (!s.firstSubmittedAt || toMs(s.firstSubmittedAt) > endMs) && surveyCountsAt(s, endMs))
    .sort((a, b) => toMs(a.sentAt) - toMs(b.sentAt) || a.surveyId - b.surveyId)
    .map((s) => ({ surveyId: s.surveyId, title: s.title }));
}

/**
 * The whole credit picture for one person at `now`. Pure and deterministic.
 * See docs/DECISIONS.md "Dream Credits" for every rule; the comments below say what, not why.
 */
export function computeCreditLedger(input: LedgerInput): CreditLedger {
  const nowMs = toMs(input.now);
  const current = monthOfInstant(nowMs);
  const ones = bucketByMonth(input.oneOnOnes);
  const evs = bucketByMonth(input.events);
  const activeAdj = input.adjustments.filter((a) => !a.undoneAt && toMs(a.createdAt) <= nowMs);
  const surveyById = new Map(input.surveys.map((s) => [s.surveyId, s]));

  // Programs with a ledger: credits were ever on for one of the person's enrollments in it, or the Director adjusted it.
  const programIds = new Set<number>();
  for (const e of input.enrollments) if (everOn(e)) programIds.add(e.programId);
  for (const a of activeAdj) programIds.add(a.programId);
  const programs = input.programs
    .filter((p) => programIds.has(p.id))
    .sort((a, b) => a.startsOn.localeCompare(b.startsOn) || a.id - b.id);

  const earnedMonths = new Set<string>(); // a calendar month earns in one program only
  const buckets: CreditBucket[] = [];
  const capFull = new Map<number, boolean>();
  /** Per bucket, each release of credits (month credits from their usable month, changes by hand from their time). */
  const releaseLog = new Map<number, { ms: number; amount: number }[]>();
  /** Per bucket, the forfeit split: what the latest active forfeit covers, and what came after it. */
  const split = new Map<number, { closedMs: number; covered: number; after: number; releasedAfter: number }>();

  // Pass 1, per program: the state of each month before retro credit and the cap.
  const stages = programs.map((p) => {
    const rows = input.enrollments.filter((e) => e.programId === p.id);
    const adj = activeAdj.filter((a) => a.programId === p.id);
    const countAdj = new Map<string, LedgerAdjustment>();
    for (const a of adj) if (a.kind === 'count_month' && a.month && !countAdj.has(a.month)) countAdj.set(a.month, a);
    const months = programMonths(p.startsOn, p.endsOn);
    const ledger: LedgerMonth[] = months.map((month, i) => {
      const endMs = monthEndMs(month);
      const isCurrent = month === current;
      const checks: MonthChecks = {
        oneOnOnes: ones.get(month) ?? 0,
        events: evs.get(month) ?? 0,
        outstandingSurveys: outstandingAt(input.surveys, isCurrent ? nowMs : endMs),
      };
      const base: LedgerMonth = { month, index: i + 1, state: 'upcoming', amount: 0, availableFrom: null, checks };
      if (month > current) return base;
      if (isCurrent) {
        const live = rows.some((e) => liveNow(e, month, nowMs));
        return live ? { ...base, state: 'in_progress' } : { ...base, state: 'not_counted', notCountedWhy: whyNotCounted(rows, month) };
      }
      const counted = countAdj.get(month);
      const eligible = rows.some((e) => enrolledAtEnd(e, month) && creditsOnAtEnd(e, month) && fromMonthOf(e) <= month);
      if (counted) return { ...base, state: 'counted', counted: { adjustmentId: counted.id, reason: counted.reason, reasonVisible: counted.reasonVisible } };
      if (!eligible) return { ...base, state: 'not_counted', notCountedWhy: whyNotCounted(rows, month) };
      const noOneOnOne = checks.oneOnOnes === 0;
      const noEvent = checks.events === 0;
      if (!noOneOnOne && !noEvent && checks.outstandingSurveys.length === 0) return { ...base, state: 'earned' };
      return { ...base, state: 'missed', reasons: { noOneOnOne, noEvent, outstandingSurveys: checks.outstandingSurveys.map((s) => s.title) } };
    });
    return { p, rows, adj, countAdj, ledger };
  });

  // Pass 2 (retroactive credit), across every program at once: months missed ONLY because of counted surveys form
  // episodes: months are in the same episode when they share an outstanding survey, whichever program they belong to.
  // Once every survey of an episode has been first submitted, its latest calendar month earns, late (in the first
  // program listing that month, the same one Pass 3 lets earn). The order the surveys were done in never matters.
  // Closed months only. Episodes still waiting on a survey are kept for the post-program reminder below.
  type Episode = { months: { m: LedgerMonth; programId: number }[]; surveys: Set<number> };
  const episodes: Episode[] = [];
  for (const st of stages) {
    for (const m of st.ledger) {
      if (m.state !== 'missed' || m.reasons!.noOneOnOne || m.reasons!.noEvent) continue;
      const ids = m.checks.outstandingSurveys.map((s) => s.surveyId);
      const hit = episodes.filter((g) => ids.some((id) => g.surveys.has(id)));
      const merged: Episode = { months: [{ m, programId: st.p.id }, ...hit.flatMap((g) => g.months)], surveys: new Set([...ids, ...hit.flatMap((g) => [...g.surveys])]) };
      for (const g of hit) episodes.splice(episodes.indexOf(g), 1);
      episodes.push(merged);
    }
  }
  const stageOrder = new Map(stages.map((st, i) => [st.p.id, i]));
  const pendingEpisodes: { episode: Episode; waitingOn: number[] }[] = [];
  for (const g of episodes) {
    let cure = -Infinity;
    const waitingOn: number[] = [];
    for (const id of g.surveys) {
      const at = surveyById.get(id)?.firstSubmittedAt;
      const ms = at ? toMs(at) : NaN;
      if (!at || Number.isNaN(ms) || ms > nowMs) waitingOn.push(id);
      else cure = Math.max(cure, ms);
    }
    if (waitingOn.length) { pendingEpisodes.push({ episode: g, waitingOn }); continue; }
    if (cure === -Infinity) continue;
    const latest = g.months.reduce((a, b) => (b.m.month > a.m.month || (b.m.month === a.m.month && stageOrder.get(b.programId)! < stageOrder.get(a.programId)!) ? b : a)).m;
    const titles = [...g.surveys].map((id) => surveyById.get(id)!).sort((a, b) => toMs(a.sentAt) - toMs(b.sentAt) || a.surveyId - b.surveyId).map((s) => s.title);
    latest.state = 'earned_late';
    latest.late = { surveys: titles, doneAt: new Date(cure).toISOString() };
    const cureMonth = monthOfInstant(cure);
    const next = addMonths(latest.month, 1);
    latest.availableFrom = cureMonth > next ? cureMonth : next;
  }

  for (const { p, adj, countAdj, ledger } of stages) {
    // Pass 3: amounts, one program month at a time; earned months stay within the cap, while a month the Director
    // counted by hand is a deliberate addition (like 'add') and is never capped. One calendar month earns in one program.
    let accrued = 0;
    let capUsed = 0;
    for (const m of ledger) {
      if (m.state !== 'earned' && m.state !== 'earned_late' && m.state !== 'counted') continue;
      if (earnedMonths.has(m.month)) {
        m.state = 'not_counted';
        m.notCountedWhy = 'counted_elsewhere';
        m.availableFrom = null;
        delete m.late;
        continue;
      }
      if (m.state === 'counted') {
        m.amount = CREDITS_PER_MONTH;
      } else {
        const room = CREDIT_CAP_PER_PROGRAM - capUsed;
        if (room <= 0) {
          m.state = 'capped';
          m.availableFrom = null;
          continue;
        }
        m.amount = Math.min(CREDITS_PER_MONTH, room);
        if (m.amount < CREDITS_PER_MONTH) m.cappedPartly = true;
        capUsed += m.amount;
      }
      m.availableFrom ??= addMonths(m.month, 1);
      accrued += m.amount;
      earnedMonths.add(m.month);
    }
    capFull.set(p.id, capUsed >= CREDIT_CAP_PER_PROGRAM);

    const sumOf = (list: LedgerAdjustment[], kind: AdjustmentKind) => list.filter((a) => a.kind === kind).reduce((n, a) => n + Math.max(0, Math.floor(a.amount)), 0);
    const net = (list: LedgerAdjustment[]) => sumOf(list, 'add') - sumOf(list, 'remove');
    const adjusted = net(adj);
    const released = ledger.reduce((n, m) => n + (m.amount > 0 && m.availableFrom! <= current ? m.amount : 0), 0) + adjusted;
    // When each credit became usable, so a request draws only on what was usable when it was made (see the FIFO below).
    const log: { ms: number; amount: number }[] = [];
    for (const m of ledger) {
      if (m.amount <= 0 || !m.availableFrom) continue;
      let ms = monthStartMs(m.availableFrom);
      if (m.late) ms = Math.max(ms, toMs(m.late.doneAt));
      const byHand = m.counted ? countAdj.get(m.month) : undefined;
      if (byHand) ms = Math.max(ms, toMs(byHand.createdAt));
      log.push({ ms, amount: m.amount });
    }
    for (const a of adj) if (a.kind === 'add' || a.kind === 'remove') log.push({ ms: toMs(a.createdAt), amount: (a.kind === 'add' ? 1 : -1) * Math.max(0, Math.floor(a.amount)) });
    releaseLog.set(p.id, log);
    const forfeits = adj.filter((a) => a.kind === 'forfeit');
    const closedMs = forfeits.length ? Math.max(...forfeits.map((a) => toMs(a.createdAt))) : null;
    if (closedMs != null) {
      const closeMonth = monthOfInstant(closedMs);
      const before = adj.filter((a) => toMs(a.createdAt) <= closedMs);
      const later = adj.filter((a) => toMs(a.createdAt) > closedMs);
      const monthsAfter = ledger.filter((m) => m.month > closeMonth);
      split.set(p.id, {
        closedMs,
        covered: ledger.reduce((n, m) => n + (m.month <= closeMonth ? m.amount : 0), 0) + net(before),
        after: monthsAfter.reduce((n, m) => n + m.amount, 0) + net(later),
        releasedAfter: monthsAfter.reduce((n, m) => n + (m.amount > 0 && m.availableFrom! <= current ? m.amount : 0), 0) + net(later),
      });
    }
    const endMonth = p.endsOn.slice(0, 7);
    const expiryMonth = addMonths(endMonth, EXPIRY_MONTHS_AFTER_PROGRAM);
    const expiresAt = monthEndInstant(expiryMonth);
    buckets.push({
      programId: p.id,
      programName: p.name,
      startMonth: p.startsOn.slice(0, 7),
      endMonth,
      expiryMonth,
      expiresAt,
      expiresOn: lastDayOfMonth(expiryMonth),
      months: ledger,
      accrued,
      adjusted,
      earned: accrued + adjusted,
      released,
      used: 0,
      held: 0,
      forfeited: 0,
      closedAt: closedMs != null ? new Date(closedMs).toISOString() : null,
      expired: 0,
      available: 0,
      comingLater: 0,
      unused: 0,
      isExpired: nowMs > toMs(expiresAt),
      expiry: { level: 'none', monthsLeft: 0, monthsNeeded: 0 },
    });
  }

  // Requests draw on buckets oldest-expiring first (FIFO), in the order they were made. Approved = used,
  // requested = held; returned and cancelled draw nothing. A request draws only on credits that were usable when it was
  // made, so credits added later to an older program stay in that program (and keep its expiry) rather than moving a
  // past request's draw. A bucket that had expired when the request was made is skipped, and a request made after a
  // forfeit draws only on what came after it. What that leaves short (e.g. a request the Director covered later by
  // hand) then draws on anything usable now, in the same order; anything still short (e.g. after a removal) lands on the
  // latest-expiring bucket and is listed in `uncovered`.
  const byExpiry = [...buckets].sort((a, b) => a.expiresAt.localeCompare(b.expiresAt) || a.programId - b.programId);
  const drawn = new Map<number, number>();
  const drawnAfter = new Map<number, number>();
  const uncovered: { requestId: number; amount: number }[] = [];
  const releasedBy = (programId: number, ms: number) => (releaseLog.get(programId) ?? []).reduce((n, x) => n + (x.ms <= ms ? x.amount : 0), 0);
  const draws = input.requests
    .filter((r) => r.status === 'approved' || r.status === 'requested')
    .sort((a, b) => toMs(a.createdAt) - toMs(b.createdAt) || a.id - b.id);
  const draw = (r: LedgerRequest, left: number, asOfRequest: boolean): number => {
    const at = toMs(r.createdAt);
    for (const b of byExpiry) {
      if (left <= 0) break;
      if (toMs(b.expiresAt) < at) continue;
      const sp = split.get(b.programId);
      const afterClose = !!sp && at > sp.closedMs;
      const usable = asOfRequest ? Math.min(b.released, releasedBy(b.programId, at)) : b.released;
      let room = usable - (drawn.get(b.programId) ?? 0);
      if (afterClose) room = Math.min(room, sp!.releasedAfter - (drawnAfter.get(b.programId) ?? 0));
      const take = Math.min(Math.max(0, room), left);
      if (take <= 0) continue;
      drawn.set(b.programId, (drawn.get(b.programId) ?? 0) + take);
      if (afterClose) drawnAfter.set(b.programId, (drawnAfter.get(b.programId) ?? 0) + take);
      if (r.status === 'approved') b.used += take; else b.held += take;
      left -= take;
    }
    return left;
  };
  const short: { r: LedgerRequest; left: number }[] = [];
  for (const r of draws) {
    const left = draw(r, Math.max(0, Math.floor(r.amount)), true);
    if (left > 0) short.push({ r, left });
  }
  for (const { r, left: want } of short) {
    const left = draw(r, want, false);
    if (left > 0 && byExpiry.length) {
      const last = byExpiry[byExpiry.length - 1]!;
      drawn.set(last.programId, (drawn.get(last.programId) ?? 0) + left);
      if (r.status === 'approved') last.used += left; else last.held += left;
      uncovered.push({ requestId: r.id, amount: left });
    }
  }

  for (const b of buckets) {
    const sp = split.get(b.programId);
    let unused: number;
    if (sp) {
      const all = drawn.get(b.programId) ?? 0;
      const before = all - (drawnAfter.get(b.programId) ?? 0);
      b.forfeited = Math.max(0, sp.covered - before);
      unused = Math.max(0, sp.after - (drawnAfter.get(b.programId) ?? 0) - Math.max(0, before - sp.covered));
    } else {
      unused = Math.max(0, b.earned - b.used - b.held);
    }
    if (b.isExpired) {
      b.expired = unused;
      continue;
    }
    b.available = Math.max(0, Math.min(unused, b.released - b.used - b.held - b.forfeited));
    b.comingLater = unused - b.available;
    b.unused = unused;
  }

  // Expiry signal: could everything expiring by each bucket's expiry month still be requested at 400 a month, with a
  // buffer for approval and payroll?
  let cumulative = 0;
  let expiry: ExpirySignal | null = null;
  const rank: Record<ExpiryLevel, number> = { none: 0, soon: 1, urgent: 2 };
  for (const b of byExpiry) {
    if (b.isExpired || b.unused <= 0) continue;
    cumulative += b.unused;
    const monthsLeft = monthsBetween(current, b.expiryMonth) + 1;
    const monthsNeeded = Math.ceil(cumulative / MONTHLY_WITHDRAWAL_LIMIT);
    const level: ExpiryLevel = monthsLeft <= monthsNeeded + EXPIRY_URGENT_BUFFER ? 'urgent' : monthsLeft <= monthsNeeded + EXPIRY_SOON_BUFFER ? 'soon' : 'none';
    b.expiry = { level, monthsLeft, monthsNeeded };
    if (level !== 'none' && (!expiry || rank[level] > rank[expiry.level])) {
      expiry = { level, programId: b.programId, amount: b.unused, expiresOn: b.expiresOn, monthsNeeded, monthsLeft };
    }
  }

  const totals: CreditTotals = { availableNow: 0, comingLater: 0, earned: 0, used: 0, held: 0, expired: 0, forfeited: 0 };
  for (const b of buckets) {
    totals.availableNow += b.available;
    totals.comingLater += b.comingLater;
    totals.earned += b.earned;
    totals.used += b.used;
    totals.held += b.held;
    totals.expired += b.expired;
    totals.forfeited += b.forfeited;
  }

  // The 400 a month: a request counts against the month it was approved in, and a waiting request against this month
  // (the earliest it can be approved), whenever it was made. So no Eastern month ever has more than 400 approved.
  const thisMonthRequested = input.requests
    .filter((r) => (r.status === 'requested' && toMs(r.createdAt) <= nowMs) || (r.status === 'approved' && (r.decidedAt ? monthOfInstant(r.decidedAt) : r.month) === current))
    .reduce((n, r) => n + r.amount, 0);
  const creditsOn = input.enrollments.some((e) => e.creditsOn);

  // Blocking surveys: only while this month can still earn: it is in progress in some program (enrolled, credits on,
  // counting from this month or earlier) and that program hasn't reached its cap. A counted survey open now holds it up.
  const earningNow = buckets.some((b) => !capFull.get(b.programId) && b.months.some((m) => m.month === current && m.state === 'in_progress'));
  const blockingSurveys: BlockingSurvey[] = earningNow
    ? input.surveys
        .filter((s) => toMs(s.sentAt) <= nowMs && (!s.firstSubmittedAt || toMs(s.firstSubmittedAt) > nowMs) && surveyCountsAt(s, nowMs))
        .sort((a, b) => toMs(a.sentAt) - toMs(b.sentAt) || a.surveyId - b.surveyId)
        .map((s) => ({ surveyId: s.surveyId, title: s.title, sentAt: s.sentAt, keepsEarning: true }))
    : [];
  // Also, whether or not anything earns now (e.g. after the program's last month): a survey still open that closed
  // months are waiting on, where finishing it would still count one (bucket not expired, not at its cap, the month not
  // closed by a forfeit). Worded to promise nothing ("Please finish…"), so the late-survey rule stays unadvertised.
  const bucketById = new Map(buckets.map((b) => [b.programId, b]));
  for (const { episode, waitingOn } of pendingEpisodes) {
    const latest = episode.months.reduce((a, b) => (b.m.month > a.m.month || (b.m.month === a.m.month && stageOrder.get(b.programId)! < stageOrder.get(a.programId)!) ? b : a));
    const b = bucketById.get(latest.programId);
    if (!b || b.isExpired || capFull.get(b.programId)) continue;
    if (!input.enrollments.some((e) => e.programId === b.programId && e.creditsOn)) continue; // credits off there: nothing to ask
    if (b.closedAt && latest.m.month <= monthOfInstant(b.closedAt)) continue;
    for (const id of waitingOn) {
      const s = surveyById.get(id);
      if (!s || blockingSurveys.some((x) => x.surveyId === id)) continue;
      blockingSurveys.push({ surveyId: s.surveyId, title: s.title, sentAt: s.sentAt, keepsEarning: false });
    }
  }
  blockingSurveys.sort((a, b) => toMs(a.sentAt) - toMs(b.sentAt) || a.surveyId - b.surveyId);

  return {
    currentMonth: current,
    creditsOn,
    buckets,
    totals,
    thisMonthRequested,
    monthlyRoom: Math.max(0, MONTHLY_WITHDRAWAL_LIMIT - thisMonthRequested),
    expiry,
    blockingSurveys,
    uncovered,
  };
}

function whyNotCounted(rows: LedgerEnrollment[], month: string): NotCountedWhy {
  const enrolled = rows.filter((e) => enrolledAtEnd(e, month));
  if (!enrolled.length) return 'not_enrolled';
  const on = enrolled.filter((e) => creditsOnAtEnd(e, month));
  if (!on.length) return 'credits_off';
  return 'before_credits';
}

/* ---------- requests ---------- */

export type RequestProblem = 'not_whole_number' | 'too_small' | 'over_available' | 'over_monthly_room' | 'credits_off' | 'no_credits';

/** Can `amount` be requested now? Returns null when it can, or the first problem with calm wording. */
export function checkRequestAmount(ledger: Pick<CreditLedger, 'creditsOn' | 'buckets' | 'totals' | 'monthlyRoom'>, amount: unknown): { problem: RequestProblem; message: string } | null {
  if (!ledger.creditsOn) return { problem: 'credits_off', message: "Dream Credits aren't turned on for you." };
  if (!ledger.buckets.length) return { problem: 'no_credits', message: "You don't have any Dream Credits yet." };
  if (typeof amount !== 'number' || !Number.isInteger(amount)) return { problem: 'not_whole_number', message: 'Enter a whole number of credits.' };
  if (amount < 1) return { problem: 'too_small', message: 'Enter at least 1 credit.' };
  const { availableNow } = ledger.totals;
  if (amount > availableNow) {
    return { problem: 'over_available', message: availableNow > 0 ? `You have ${fmtCredits(availableNow)} available now.` : 'You have no credits available right now.' };
  }
  if (amount > ledger.monthlyRoom) {
    return {
      problem: 'over_monthly_room',
      message: ledger.monthlyRoom > 0
        ? `You can request up to ${fmtCredits(ledger.monthlyRoom)} more this month (${fmtCredits(MONTHLY_WITHDRAWAL_LIMIT)} a month).`
        : `You've reached this month's ${fmtCredits(MONTHLY_WITHDRAWAL_LIMIT)}. You can request more next month.`,
    };
  }
  return null;
}

/* ---------- plain-language text ---------- */

export const fmtCredits = (n: number): string => `${n.toLocaleString('en-US')} credit${n === 1 ? '' : 's'}`;

/** "October 31, 2027" for a bucket's expiry. */
export const fmtExpiry = (expiresOn: string): string => fmtLongDay(expiresOn);

/** "Midpoint survey", "Midpoint and Final surveys"-style joining of titles. */
export function joinTitles(titles: string[]): string {
  if (titles.length <= 1) return titles[0] ?? '';
  return `${titles.slice(0, -1).join(', ')} and ${titles[titles.length - 1]}`;
}

const theSurveys = (titles: string[]) => (titles.length === 1 ? `the ${titles[0]}` : `the ${joinTitles(titles)}`);

/**
 * Why a month is what it is, for the dreamer (the ledger tooltip). Calm, specific, and never a hint of the retroactive
 * rule before it has happened. `endDay` wording uses the month's last day.
 */
export function monthReasonForDreamer(m: LedgerMonth): string {
  const monthName = fmtMonth(m.month);
  const lastDay = fmtLongDay(lastDayOfMonth(m.month));
  switch (m.state) {
    case 'earned':
      return m.cappedPartly ? `Earned ${fmtCredits(m.amount)}, which brought you to the ${fmtCredits(CREDIT_CAP_PER_PROGRAM)} for this program.` : `Earned ${fmtCredits(m.amount)}.`;
    case 'earned_late':
      return `Counted once your ${joinTitles(m.late?.surveys ?? [])} ${m.late && m.late.surveys.length > 1 ? 'were' : 'was'} done.`;
    case 'counted':
      return m.counted?.reasonVisible && m.counted.reason.trim() ? `Counted by the Director: ${m.counted.reason.trim()}` : 'Counted by the Director.';
    case 'capped':
      return `You reached the ${fmtCredits(CREDIT_CAP_PER_PROGRAM)} for this program before this month.`;
    case 'upcoming':
      return `${monthName} hasn't started yet.`;
    case 'in_progress': {
      const parts = progressParts(m.checks);
      return `So far in ${monthName}: ${parts.join('; ')}.`;
    }
    case 'not_counted':
      switch (m.notCountedWhy) {
        case 'before_credits': return `Your Dream Credits started after ${monthName}.`;
        case 'credits_off': return `Dream Credits were off for you at the end of ${monthName}.`;
        case 'counted_elsewhere': return `${monthName} already earned credits in another program.`;
        default: return `You weren't in the program at the end of ${monthName}.`;
      }
    case 'missed': {
      const r = m.reasons!;
      const bits: string[] = [];
      if (r.noOneOnOne) bits.push('there was no one-on-one with your coach');
      if (r.noEvent) bits.push('there was no group session or program event');
      if (r.outstandingSurveys.length) bits.push(`${theSurveys(r.outstandingSurveys)} ${r.outstandingSurveys.length > 1 ? "weren't" : "wasn't"} done by ${lastDay}`);
      return `No credits for ${monthName}: ${joinTitles(bits)}.`;
    }
  }
}

/** The same, in the Director's plain wording (the retroactive rule named as it is). */
export function monthReasonForDirector(m: LedgerMonth): string {
  switch (m.state) {
    case 'earned':
      return m.cappedPartly ? `Earned ${m.amount} (reached the ${CREDIT_CAP_PER_PROGRAM} cap)` : `Earned ${m.amount}`;
    case 'earned_late':
      return `Counted after a late survey (${joinTitles(m.late?.surveys ?? [])}, done ${m.late ? fmtLongDay(dayOfInstant(m.late.doneAt)) : ''})`;
    case 'counted':
      return `Counted by hand${m.counted?.reason.trim() ? `: ${m.counted.reason.trim()}` : ''}${m.counted && !m.counted.reasonVisible ? ' (reason hidden from them)' : ''}`;
    case 'capped':
      return `Over the ${CREDIT_CAP_PER_PROGRAM.toLocaleString('en-US')} program cap`;
    case 'upcoming':
      return 'Not started';
    case 'in_progress':
      return `In progress: ${progressParts(m.checks).join('; ')}`;
    case 'not_counted':
      switch (m.notCountedWhy) {
        case 'before_credits': return 'Not counted: before credits were turned on';
        case 'credits_off': return 'Not counted: credits off at month end';
        case 'counted_elsewhere': return 'Not counted: already earned in another program';
        default: return 'Not counted: not enrolled at month end';
      }
    case 'missed': {
      const r = m.reasons!;
      const bits: string[] = [];
      if (r.noOneOnOne) bits.push('no one-on-one');
      if (r.noEvent) bits.push('no group session or event');
      if (r.outstandingSurveys.length) bits.push(`survey outstanding: ${joinTitles(r.outstandingSurveys)}`);
      return `Missed: ${bits.join(' · ')}`;
    }
  }
}

function progressParts(c: MonthChecks): string[] {
  return [
    c.oneOnOnes > 0 ? 'one-on-one done' : 'one-on-one still to come',
    c.events > 0 ? 'group session or event done' : 'group session or event still to come',
    c.outstandingSurveys.length ? `${joinTitles(c.outstandingSurveys.map((s) => s.title))} still open` : 'surveys done',
  ];
}

/** Short state labels for chips. Director wording names the late-survey grant; the dreamer's does not. */
export const MONTH_STATE_LABEL: Record<MonthState, { dreamer: string; director: string }> = {
  not_counted: { dreamer: 'Not counted', director: 'Not counted' },
  upcoming: { dreamer: 'Coming up', director: 'Upcoming' },
  in_progress: { dreamer: 'This month', director: 'In progress' },
  earned: { dreamer: 'Earned', director: 'Earned' },
  earned_late: { dreamer: 'Earned', director: 'Counted after a late survey' },
  counted: { dreamer: 'Counted', director: 'Counted by hand' },
  missed: { dreamer: 'Not earned', director: 'Missed' },
  capped: { dreamer: 'Limit reached', director: 'Over cap' },
};

/**
 * The banner / modal line for blocking surveys. Forward-looking only: it promises nothing about months already missed
 * (and never hints at the late-survey rule). A survey that holds up nothing now (keepsEarning false) is only asked for.
 */
export function blockingSurveyText(surveys: (string | { title: string; keepsEarning?: boolean })[]): string {
  const list = surveys.map((s) => (typeof s === 'string' ? { title: s, keepsEarning: true } : { title: s.title, keepsEarning: s.keepsEarning !== false }));
  const earning = list.filter((s) => s.keepsEarning).map((s) => s.title);
  const finish = list.filter((s) => !s.keepsEarning).map((s) => s.title);
  if (!earning.length) return finish.length ? `Please finish ${theSurveys(finish)}.` : '';
  const head = `Finish ${theSurveys(earning)} to keep earning Dream Credits. Months don't earn credits while ${earning.length > 1 ? "they're" : "it's"} open.`;
  return finish.length ? `${head} Please finish ${theSurveys(finish)} too.` : head;
}

/** The first day more can be requested once this month's 400 is used: "January 1, 2027". */
export const nextRequestDay = (currentMonth: string): string => fmtLongDay(`${addMonths(currentMonth, 1)}-01`);

/**
 * The banner / card line for an expiry signal. With `room` (this month's room and the current month), a person who has
 * already requested this month's 400 is told when they can request the rest, rather than to plan requests now.
 */
export function expirySignalText(e: Pick<ExpirySignal, 'amount' | 'expiresOn' | 'monthsNeeded' | 'level'>, room?: { monthlyRoom: number; currentMonth: string }): string {
  const plan = e.monthsNeeded > 1 ? ` At ${fmtCredits(MONTHLY_WITHDRAWAL_LIMIT)} a month, that takes ${e.monthsNeeded} months of requests.` : '';
  const head = `${fmtCredits(e.amount)} can be used until ${fmtLongDay(e.expiresOn)}.${plan}`;
  if (room && room.monthlyRoom <= 0) {
    const day = nextRequestDay(room.currentMonth);
    return `${head} You can request ${e.amount <= MONTHLY_WITHDRAWAL_LIMIT ? `the remaining ${fmtCredits(e.amount)}` : `up to ${fmtCredits(MONTHLY_WITHDRAWAL_LIMIT)} more`} from ${day}.`;
  }
  return `${head}${e.level === 'urgent' ? ' Plan your requests now so none of them expire.' : ''}`;
}

/** The dreamer's quick reference (section 8 of the spec). Never mentions the retroactive rule. */
export function quickReference(expiresOn: string[] = []): string[] {
  const dates = [...new Set(expiresOn)].sort().map(fmtLongDay);
  return [
    `You earn ${CREDITS_PER_MONTH} Dream Credits ($1 each) for each program month in which you had a one-on-one with your coach, went to at least one other program session or event (a Dream Circle, an Accelerator, an Inspiration Session…), and every Dream Credits survey sent to you is done by the month's last day.`,
    'Months follow US Eastern time.',
    `Credits become usable the month after you earn them, up to ${CREDIT_CAP_PER_PROGRAM.toLocaleString('en-US')} over the 10-month program.`,
    `You can request up to ${MONTHLY_WITHDRAWAL_LIMIT} credits a month. The Director approves each request, and HR pays it through payroll (it is taxed). You must still be employed on the payment date.`,
    `Credits from a program can be used until the last day of the 12th month after it ends${dates.length ? ` (${joinTitles(dates)})` : ''}. Unused credits expire then, or when you leave Annex.`,
    "Dreams funded this way are shared on the Dream Board to inspire others. A very personal dream doesn't have to be.",
  ];
}
