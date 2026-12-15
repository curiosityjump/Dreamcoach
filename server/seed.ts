/**
 * Deterministic demo data for the Dream Coach prototype.
 *
 * Everything is fictional. Dates are generated relative to "now" so the demo
 * always looks current: the program began 8 months ago and runs 10 months.
 * The generator is seeded, so the same shape of history is produced each time.
 */
import { weekendDate } from '../shared/actionTimeline.ts';
import type { Statement } from 'better-sqlite3';
import type { DB } from './db.ts';
import { ensureChecklistIds } from './db.ts';
import { hashPassword } from './auth.ts';
import { randomId } from './ids.ts';
import { starterPlan, toPlanBlock } from './groupPlans.ts';
import type { PlanBlock } from '../shared/types.ts';
import { CARE_CATEGORIES, isCareCategory, type CareCategory, type RatingCategory } from '../shared/care.ts';
import type { DreamArea, DreamHorizon } from '../shared/dreams.ts';
import { addMonths, lastDayOfMonth, monthEndMs, monthOfInstant, monthStartMs, unwall, wall, zoneAt, zoneDate } from '../shared/zone.ts';
import { computeCreditLedger, programMonths, type AdjustmentKind, type BoardAnswer, type CreditRequestStatus } from '../shared/credits.ts';
import { ledgerInputFor } from './credits.ts';

/**
 * Action timelines (DECISIONS #175), a last pass with its own random stream so nothing seeded above moves. Each
 * dreamer's newest open actions read "This weekend", a day ahead with a time, and "Today"; older open ones have a
 * day ahead, a day that has gone by ("Was planned for …") or nothing; some completed and set-aside ones kept the day
 * they were planned for. "Today" is the demo's own day (its Eastern wall clock, as elsewhere in the seed).
 */
function seedActionTimelines(db: DB, dreamerIds: number[]): void {
  const tr = mulberry32(16180339);
  const today = zoneDate(NOW.getTime()).toISOString().slice(0, 10);
  const set = db.prepare('UPDATE actions SET timeline_kind = ?, timeline_date = ?, timeline_time = ? WHERE id = ?');
  const times = ['07:30', '09:00', '12:15', '17:30', '18:30', '19:00'];
  const someTime = () => (tr() < 0.5 ? times[Math.floor(tr() * times.length)]! : null);
  for (const dreamerId of dreamerIds) {
    const rows = db.prepare('SELECT id, status, is_private, created_at, completed_at, archived_at FROM actions WHERE dreamer_id = ? ORDER BY created_at DESC, id DESC')
      .all(dreamerId) as { id: number; status: string; is_private: number; created_at: string; completed_at: string | null; archived_at: string | null }[];
    let open = 0;
    for (const a of rows) {
      const created = a.created_at.slice(0, 10);
      const was = (from: string) => { const d = addDay(from, 3 + Math.floor(tr() * 8)); if (d < today) set.run('date', d, someTime(), a.id); };
      if (a.status === 'active' && a.is_private) {
        if (tr() < 0.5) set.run('date', addDay(today, 1 + Math.floor(tr() * 10)), someTime(), a.id);
      } else if (a.status === 'active') {
        // The pattern is on the actions the coach sees too, so every view of a dreamer shows each kind.
        const n = open++;
        if (n === 0) set.run('weekend', weekendDate(today), null, a.id);
        else if (n === 1) set.run('date', addDay(today, 3 + Math.floor(tr() * 5)), '18:30', a.id);
        else if (n === 3) set.run('today', today, null, a.id);
        else if (n === 4) was(created);
        else if (n > 4) {
          const r = tr();
          if (r < 0.25) set.run('date', addDay(today, 2 + Math.floor(tr() * 18)), someTime(), a.id);
          else if (r < 0.5) was(created);
        }
      } else if (a.status === 'completed' && a.completed_at && tr() < 0.35) {
        const day = a.completed_at.slice(0, 10);
        set.run('date', tr() < 0.5 ? day : addDay(day, 1), someTime(), a.id);
      } else if (a.status === 'archived' && a.archived_at && tr() < 0.2) {
        const was = addDay(created, 4 + Math.floor(tr() * 10));
        if (was < a.archived_at.slice(0, 10)) set.run('date', was, null, a.id);
      }
    }
  }
}
const addDay = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

export const DEMO_PASSWORD = 'dream2026';

/* ---------- tiny seeded PRNG ---------- */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
let rnd = mulberry32(20260216);
const rand = () => rnd();
// Row ids come from a stream of their own, so they stay reproducible without reshuffling the story. Two draws
// make a full 53-bit fraction, so seeded ids look like any others.
let idRnd = mulberry32(48151623);
const newId = () => randomId(() => (Math.floor(idRnd() * 2 ** 26) * 2 ** 27 + Math.floor(idRnd() * 2 ** 27)) / 2 ** 53);
// The dreamer's words about their dreams (progress notes, dream reflections) come from a stream of their own too, so
// adding words never reshuffles the numbers they sit beside.
let wordsRnd = mulberry32(31415926);
const wordsRand = () => wordsRnd();
const pick = <T,>(xs: readonly T[], r: () => number = rand): T => xs[Math.floor(r() * xs.length)]!;
const chance = (p: number, r: () => number = rand) => r() < p;
const jitter = (n: number) => Math.round((rand() * 2 - 1) * n);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
/** Ratings and progress take one decimal (owner decision #174); the demo uses halves, as people tend to: 7.5, 42.5%. */
const half = (v: number) => Math.round(v * 2) / 2;
/** The program ratings a seeded self check-in may add: Follow Through (#185) is rated in sessions only, so the draws stay as they were. */
const SELF_PROGRAM = ['commitment', 'satisfaction'] as const;
const lerp = (a: number, b: number, f: number) => a + (b - a) * f;
/** One of `xs`, each as likely as its weight (a single draw, like pick()). */
function pickWeighted<T>(xs: readonly T[], weight: (x: T) => number): T {
  let x = rand() * xs.reduce((n, v) => n + weight(v), 0);
  for (const v of xs) if ((x -= weight(v)) < 0) return v;
  return xs[xs.length - 1]!;
}
/** An item this dreamer has not used yet, so no text repeats verbatim for one person; null once all are used. */
function pickUnused<T>(xs: readonly T[], used: Set<T>, r: () => number = rand): T | null {
  const fresh = xs.filter((x) => !used.has(x));
  if (!fresh.length) return null;
  const x = pick(fresh, r);
  used.add(x);
  return x;
}
/** An unused item from the first bank that still has one; a line repeats only once every bank that fits is used up. */
function pickFresh<T>(used: Set<T>, ...banks: readonly (readonly T[])[]): T {
  for (const xs of banks) {
    const x = pickUnused(xs, used);
    if (x != null) return x;
  }
  return pick(banks[0]!);
}

/* ---------- dates ---------- */
// The demo program runs in US Eastern time (America/New_York, DST-aware): sessions fall in its working hours,
// check-ins and reflections in its waking hours, and a text that says "tonight" in its evening. Times are stored
// as UTC instants, so viewers elsewhere see the same moments in their own local time. Months stay UTC months,
// like the trend charts that bucket by them.
const NOW = new Date();
const MINUTE = 60000;
const HOUR = 3600000;
const DAY = 86400000;
function monthStartUTC(monthsAgo: number): Date {
  return new Date(Date.UTC(NOW.getUTCFullYear(), NOW.getUTCMonth() - monthsAgo, 1));
}
// wall/unwall (Eastern wall clock <-> instant), at() and zoneDate() live in shared/zone.ts, shared with Dream Credits.
const at = zoneAt;
/** When something may be written: demo-zone weekdays (0 = Sunday) and hours [from, to). Waking hours by default. */
interface Hours { days?: number[]; hours?: [number, number] }
/** The stretches of [from, to] that fall on an allowed day and hour. */
function slots(from: number, to: number, when: Hours = {}): [number, number][] {
  const [h0, h1] = when.hours ?? [8, 22];
  const out: [number, number][] = [];
  for (let day = zoneDate(from).getTime(); day <= wall(to); day += DAY) {
    if (when.days && !when.days.includes(new Date(day).getUTCDay())) continue;
    const a = Math.max(from, unwall(day + h0 * HOUR));
    const b = Math.min(to, unwall(day + h1 * HOUR));
    if (a <= b) out.push([a, b]);
  }
  return out;
}
/** A time in [from, to] on an allowed day and hour, on a five-minute mark; null if the window has none. */
function timeBetween(from: number, to: number, when?: Hours, r: () => number = rand): number | null {
  const s = slots(from, to, when);
  const total = s.reduce((n, [a, b]) => n + (b - a), 0);
  let x = r() * total;
  for (let i = 0; i < s.length; i++) {
    const [a, b] = s[i]!;
    if (x > b - a && i < s.length - 1) { x -= b - a; continue; }
    const t = Math.min(b, a + x);
    const step = 5 * MINUTE;
    const rounded = Math.ceil(t / step) * step <= b ? Math.ceil(t / step) * step : Math.floor(t / step) * step;
    return rounded >= a ? rounded : Math.round(t);
  }
  return null;
}
function addDays(d: Date | string, n: number): Date {
  return new Date(new Date(d).getTime() + n * DAY);
}
const isoDate = (d: Date) => d.toISOString().slice(0, 10);

/* ---------- people ---------- */
interface Person { name: string; email: string }
const DIRECTOR: Person = { name: 'Jordan Ellis', email: 'director@dreamcoach.demo' };
const COACHES: Person[] = [
  { name: 'Maya Thompson', email: 'maya@dreamcoach.demo' },
  { name: 'Daniel Okafor', email: 'daniel@dreamcoach.demo' },
  { name: 'Priya Raman', email: 'priya@dreamcoach.demo' },
];

type Engagement = 'high' | 'moderate' | 'light';

/**
 * A dream and the dreamer's words about it: the steps they take (calendar-free, so any month can choose them), short
 * notes that go with a progress update, an optional reflection written about the dream, and, for a dream that
 * reaches 100%, what they wrote on that value. Words that presuppose one of the steps name it (`needs`): they are
 * written only once that step is done — never while it is still open, or after it was set aside — and a note that
 * needs a step is how the dreamer tells of finishing it.
 */
type DreamWords = string | { text: string; needs: string };
const wordsText = (w: DreamWords) => (typeof w === 'string' ? w : w.text);
const wordsNeeds = (w: DreamWords) => (typeof w === 'string' ? null : w.needs);
interface DreamSpec { title: string; description: string; start: number; end: number; actions: string[]; notes: DreamWords[]; reflection?: DreamWords; achieved?: string }
interface DreamerSpec {
  name: string;
  email: string;
  coach: string; // coach email or director email
  about: string;
  engagement: Engagement;
  joinedMonthsAgo: number; // 8 = from the start
  status?: 'active' | 'paused' | 'completed';
  missedMonths?: number[]; // monthsAgo values with no session
  care: Record<CareCategory, [number, number]>; // start → end
  commitment: [number, number];
  satisfaction: [number, number];
  dreams: [DreamSpec, DreamSpec, DreamSpec, DreamSpec];
}

/* ---------- Dream Journal: life areas of the four focus dreams, and the dreams beyond them ---------- */
/** Life area of each dreamer's four focus dreams, in order. */
const FOCUS_AREAS: Record<string, [DreamArea, DreamArea, DreamArea, DreamArea]> = {
  alicia: ['health', 'learning', 'learning', 'giving'],
  marcus: ['work', 'relationships', 'money', 'giving'],
  tamsin: ['work', 'creative', 'adventure', 'work'],
  owen: ['creative', 'relationships', 'work', 'adventure'],
  lena: ['work', 'health', 'relationships', 'work'],
  darnell: ['giving', 'relationships', 'learning', 'giving'],
  hana: ['adventure', 'creative', 'work', 'relationships'],
  victor: ['work', 'relationships', 'money', 'money'],
  grace: ['work', 'relationships', 'work', 'creative'],
  theo: ['learning', 'adventure', 'work', 'adventure'],
  sam: ['work', 'health', 'work', 'creative'],
};
/**
 * A dream beyond the four focus dreams: never in focus, added by the dreamer, tracked through their own check-ins,
 * notes and milestones. No horizon and no targetInMonths means "Someday".
 */
interface ExtraDreamSpec {
  title: string; description: string; area: DreamArea;
  horizon?: DreamHorizon; targetInMonths?: number;
  status?: 'on_hold' | 'let_go';
  /** An Only-me dream: it and everything in it is private. */
  private?: boolean;
  progress?: number[]; notes?: string[]; milestones?: string[];
  /** The last progress value is 100%, about this many months ago. */
  achievedMonthsAgo?: number;
}
const EXTRA_DREAMS: Record<string, ExtraDreamSpec[]> = {
  alicia: [
    { title: 'Take Mom to see the ocean', description: 'She has never stood in the sea. A long weekend on the coast, just the two of us.', area: 'relationships', targetInMonths: 5, progress: [10, 25, 40],
      notes: ['Mom said she’d need a new swimsuit. I think that means yes.', 'Found a little place two blocks from the beach, with a porch.'], milestones: ['Booked the time off'] },
    { title: 'Learn conversational Spanish', description: 'Enough to chat with residents without reaching for my phone.', area: 'learning', horizon: 'years_1_3', progress: [10, 25],
      notes: ['Ordered coffee in Spanish and was understood the first time.'] },
    { title: 'Pay off my car loan', description: 'Zero balance, and the title in my own name.', area: 'money', targetInMonths: 14, progress: [20, 45, 60], milestones: ['Halfway there'] },
    { title: 'Run a full marathon', description: 'After the half. One day, the whole 26.2.', area: 'health', horizon: 'years_3_5', progress: [5] },
    { title: 'Foster a rescue dog', description: 'When I have a place with a yard.', area: 'relationships' },
    { title: 'Learn to play the piano again', description: 'I stopped at fourteen. I’d like to play the songs my dad loved.', area: 'creative', horizon: 'years_1_3', status: 'on_hold', progress: [15, 30],
      notes: ['Pausing lessons until the semester ends. The keyboard stays in the living room so I don’t forget it.'] },
    { title: 'Become a landlord', description: 'Buy a duplex and rent out half.', area: 'money', horizon: 'years_5_plus', status: 'let_go', notes: ['Not for me after all. I’d rather help people stay housed than collect their rent.'] },
    { title: 'Start my own events business', description: 'Small community events, done with care. Maybe weekends at first.', area: 'work', horizon: 'years_1_3', private: true, progress: [5, 15],
      notes: ['Wrote down what I’d charge for a block party. It looks like a real number.'] },
  ],
  marcus: [
    { title: 'Coach my daughter’s softball team for a season', description: 'Be the dad on the field, not just in the stands.', area: 'relationships', horizon: 'within_year', progress: [30, 70, 100], achievedMonthsAgo: 3,
      milestones: ['First practice. Twelve kids showed up.', 'Won our first game', 'Last game of the season. She asked if I’d coach again next year.'] },
    { title: 'See the Northern Lights', description: 'Somewhere cold and dark, with a thermos.', area: 'adventure' },
    { title: 'Leave the kids a paid-off house', description: 'Whatever else happens, the house is theirs.', area: 'money', horizon: 'years_5_plus', progress: [5] },
  ],
  tamsin: [{ title: 'Adopt a cat', description: 'An older one that nobody else picks.', area: 'relationships' }],
  owen: [{ title: 'Record an EP in a real studio', description: 'Five songs, properly recorded.', area: 'creative', horizon: 'years_3_5', progress: [5] }],
  darnell: [
    { title: 'Run a 5K with my boys', description: 'All three of us across the line together.', area: 'health', targetInMonths: 8, progress: [20, 35], notes: ['Jogged to the corner and back with the boys. They won.'] },
    { title: 'Take Keisha to New Orleans for our anniversary', description: 'Music, beignets, and no schedule.', area: 'adventure', horizon: 'years_1_3' },
  ],
  hana: [
    { title: 'Run a painting afternoon for residents', description: 'Easels in the courtyard, everyone welcome.', area: 'giving', targetInMonths: 6, progress: [25], milestones: ['The courtyard is reserved'] },
    { title: 'Learn calligraphy from my aunt', description: 'She has offered for years.', area: 'creative' },
  ],
  grace: [
    { title: 'Learn to throw pottery', description: 'A wheel, some clay, and a lot of wonky bowls.', area: 'creative', horizon: 'within_year', status: 'on_hold', progress: [10], notes: ['The studio closed for renovations. Back on when it reopens.'] },
    { title: 'Mentor two first-generation graduates', description: 'Be for someone what my first manager was for me.', area: 'giving', horizon: 'years_1_3', progress: [20] },
  ],
  theo: [{ title: 'Hike the Kungsleden trail', description: 'Two weeks, north to south, with my brother.', area: 'adventure', horizon: 'years_1_3', progress: [10] }],
  sam: [{ title: 'Teach a basic home-repair class', description: 'A Saturday morning class for residents: leaky taps, squeaky doors.', area: 'giving', horizon: 'within_year', progress: [15, 30] }],
};

const DREAMERS: DreamerSpec[] = [
  {
    name: 'Alicia Moreno', email: 'alicia@dreamcoach.demo', coach: 'maya@dreamcoach.demo',
    about: 'Resident Services Coordinator · 3 years', engagement: 'high', joinedMonthsAgo: 8,
    care: { contribution: [5, 8], alignment: [6, 8], relationships: [7, 8], energy: [4, 7] }, commitment: [7, 9], satisfaction: [6, 9],
    dreams: [
      {
        title: 'Run the Riverfront Half Marathon', description: 'Cross the finish line of the spring half marathon, running the whole way.', start: 10, end: 70,
        actions: ['Sign up for a 10K as a stepping stone', 'Run three mornings this week before work', 'Book a gait assessment at the running store', 'Find a running buddy for long Saturday runs', 'Build the long run up to eight miles', 'Plan race-week meals and sleep'],
        notes: ['Ran the whole river loop without walking once.', 'Long run went further than last month, and my knees didn’t complain.', 'Added a mile to the long run and still had something left.', 'Slow and steady, but I’m running farther than I was.'],
        reflection: 'Thought about why the half marathon matters so much to me. It’s the first goal in years that’s only about me, and I want to see what I’m capable of.',
      },
      {
        title: 'Read twelve books during the program', description: 'One book a month — mostly fiction, a few on leadership.', start: 8, end: 85,
        actions: ['Pick the next book and put it by the bed', 'Join the library’s evening book club', 'Finish “The Overstory” before the next session', 'Swap one evening of TV a week for reading', 'Pick a leadership book to read next'],
        notes: ['Finished another book, and this one stayed with me for days.', 'Reading before bed instead of scrolling. Ahead of where I thought I’d be.', 'Halfway through a long one, but I’m reading most nights.'],
        reflection: 'Reading again feels like getting a part of myself back. I used to read on the bus every day, and I missed it more than I knew.',
      },
      {
        title: 'Finish my bachelor’s degree', description: 'Complete the remaining 30 credits in social work, part-time.', start: 15, end: 32,
        actions: ['Meet with the admissions advisor about transfer credits', 'Submit the FAFSA renewal', 'Register for next term’s evening course', 'Map the remaining credits semester by semester', 'Ask my supervisor about a study-friendly schedule'],
        notes: ['One more course mapped out. The finish line is starting to look real.', 'Turned in the paper I’d been dreading, and it came back with a good grade.'],
        reflection: { text: 'Worked out that I can finish the degree in two years if I keep taking one evening class. Two years sounds long, but it was “someday” for a decade.', needs: 'Map the remaining credits semester by semester' },
      },
      {
        title: 'Start a community garden at Oakwood', description: 'A shared garden where residents grow food together.', start: 0, end: 12,
        actions: ['Sketch the garden idea on one page', 'Talk to the property manager about the empty lot', 'Visit the Eastside community garden for ideas', 'Ask five residents what they would grow', 'Draft a one-page proposal for the resident council'],
        notes: [{ text: 'Three residents said they’d help. That’s three more than I had.', needs: 'Ask five residents what they would grow' }, 'Measured the empty lot. It’s bigger than it looks from the parking lot.'],
        reflection: { text: 'Mrs. Lin on the second floor wants to grow peppers like her mother did. That’s the whole reason for the garden, right there.', needs: 'Ask five residents what they would grow' },
      },
    ],
  },
  {
    name: 'Marcus Bell', email: 'marcus@dreamcoach.demo', coach: 'maya@dreamcoach.demo',
    about: 'Maintenance Technician · 6 years', engagement: 'moderate', joinedMonthsAgo: 8,
    care: { contribution: [6, 8], alignment: [7, 8], relationships: [5, 7], energy: [6, 7] }, commitment: [8, 9], satisfaction: [6, 8],
    dreams: [
      {
        title: 'Earn my HVAC certification', description: 'Pass the EPA 608 and the state HVAC exam.', start: 20, end: 90,
        actions: ['Schedule the EPA 608 exam', 'Study one chapter each evening', 'Ask Ray to mentor me on the commercial units', 'Take a full EPA 608 practice test', 'Book the state HVAC exam date'],
        notes: ['Scored better on the practice questions than last month.', { text: 'Studied every evening this week, even the tired ones.', needs: 'Study one chapter each evening' }],
        reflection: 'Ray said I troubleshoot like someone who’s been doing this for twenty years. Six years ago I couldn’t tell a compressor from a condenser. The certificate is just catching up.',
      },
      {
        title: 'Take the kids camping every month', description: 'A real tent, a real fire, phones off.', start: 10, end: 100,
        actions: ['Reserve a site at Pine Hollow', 'Teach Jada to set up the tent', 'Plan a fall trip around the leaves', 'Make a gear checklist with the kids', 'Let the kids pick next month’s campsite'],
        notes: ['Another trip done. Jada lit the fire herself this time.', 'Rained the whole second day, and the kids still want to go back.'],
        achieved: 'We did it: a trip every month, just like we said. The kids are already arguing about where we go next.',
        reflection: 'Sat by the fire after the kids fell asleep and realized I hadn’t checked my phone in two days. This dream was for them, but it’s doing something for me too.',
      },
      {
        title: 'Buy a home for my family', description: 'Three bedrooms, a yard, within 30 minutes of work.', start: 5, end: 25,
        actions: ['Pull my credit report and read it line by line', 'Open a dedicated down-payment savings account', 'Attend the first-time buyer workshop', 'Meet a lender about pre-approval', 'Automate a monthly transfer to the down-payment fund'],
        notes: [{ text: 'The down-payment fund grows every month now, without me thinking about it.', needs: 'Automate a monthly transfer to the down-payment fund' }, 'Credit score went up again. Slowly getting there.'],
        reflection: 'Drove past a house with a yard on the way home and let myself picture us there for a minute. It didn’t feel silly this time.',
      },
      {
        title: 'Build a workshop and teach kids to fix things', description: 'A garage workshop where neighborhood kids learn hands-on skills.', start: 0, end: 8,
        actions: ['Write down what the first class would cover', 'Price a used workbench and basic tools', 'Ask the community center about a room for a pilot class'],
        notes: [{ text: 'Wrote down the first class: fixing a bike chain.', needs: 'Write down what the first class would cover' }, 'A neighbor offered me his old tools. It’s starting to feel possible.'],
      },
    ],
  },
  {
    name: 'Tamsin Reyes', email: 'tamsin@dreamcoach.demo', coach: 'maya@dreamcoach.demo',
    about: 'Leasing Consultant · 1 year', engagement: 'light', joinedMonthsAgo: 8, missedMonths: [5, 1, 0],
    care: { contribution: [5, 6], alignment: [5, 6], relationships: [6, 7], energy: [5, 6] }, commitment: [6, 7], satisfaction: [5, 7],
    dreams: [
      { title: 'Get promoted to Assistant Property Manager', description: 'Lead a site team within the year.', start: 10, end: 45, actions: ['Ask my manager what the APM role requires', 'Shadow the APM on month-end reporting', 'Complete the Fair Housing refresher'], notes: [{ text: 'Sat in on month-end reporting. It made more sense than I expected.', needs: 'Shadow the APM on month-end reporting' }] },
      { title: 'Learn to cook ten family recipes', description: 'The dishes my grandmother made — written down and mastered.', start: 10, end: 50, actions: ['Call Abuela and write down the arroz con pollo recipe', 'Cook one recipe every Sunday'], notes: ['Cooked another family recipe. Mom said it tasted like home.'] },
      { title: 'Travel to Oaxaca with my mom', description: 'Two weeks, Day of the Dead, her hometown.', start: 5, end: 20, actions: ['Set up an automatic $75 transfer into a travel fund', 'Renew my passport'], notes: [{ text: 'The travel fund is finally growing.', needs: 'Set up an automatic $75 transfer into a travel fund' }] },
      { title: 'Own a small café', description: 'A neighborhood place with good coffee and pan dulce.', start: 0, end: 5, actions: ['Write a one-page vision of the café'], notes: ['Sketched a café menu on a napkin at lunch.'] },
    ],
  },
  {
    name: 'Owen Fitzgerald', email: 'owen@dreamcoach.demo', coach: 'maya@dreamcoach.demo',
    about: 'Compliance Specialist · 2 years', engagement: 'moderate', joinedMonthsAgo: 8,
    care: { contribution: [6, 7], alignment: [4, 7], relationships: [5, 7], energy: [5, 6] }, commitment: [6, 8], satisfaction: [5, 8],
    dreams: [
      {
        title: 'Write and perform a set of original songs', description: 'Ten songs, one open-mic night, no apologies.', start: 20, end: 60,
        actions: ['Finish the bridge for “Northbound”', 'Book a slot at the Tuesday open mic', 'Record rough demos on my phone', 'Write one new verse every week', 'Play two songs for a friend before the open mic'],
        notes: ['Wrote two new verses this week. One of them is a keeper.', { text: 'Listened back to a rough demo and didn’t delete it. Progress.', needs: 'Record rough demos on my phone' }],
        reflection: 'Played guitar for an hour without checking the time. Writing songs again feels like talking to the version of me who was nineteen.',
      },
      {
        title: 'Rebuild a weekly rhythm with my dad', description: 'Sunday calls that actually happen.', start: 15, end: 80,
        actions: ['Put the Sunday call on both our calendars', 'Plan a visit for Dad’s birthday', 'Ask Dad to teach me his chili recipe'],
        notes: ['Three Sunday calls in a row. Dad started calling me first.', 'We talked for an hour about nothing in particular. It was great.'],
        reflection: 'Dad told me a story about his first job that I’d never heard. I’m glad I didn’t wait for a better time to start these calls.',
      },
      {
        title: 'Move into a role that uses my analysis skills', description: 'Data or policy work — something that uses the numbers side of me.', start: 5, end: 30,
        actions: ['Finish the SQL course', 'Ask the finance team if I can help with the annual report data', 'Update my résumé with the compliance dashboards work', 'Ask an analyst about how they got into the role'],
        notes: [{ text: 'Used what I learned in the SQL course on a real question at work.', needs: 'Finish the SQL course' }, 'Built a small dashboard at work, and people actually used it.'],
      },
      { title: 'Live by the sea for a year', description: 'Somewhere with a long beach and a small apartment.', start: 0, end: 6, actions: ['Make a list of coastal towns with remote-friendly work', 'Price a month-long rental in one of them'], notes: [{ text: 'Looked at a few coastal towns. One of them stuck with me.', needs: 'Make a list of coastal towns with remote-friendly work' }, 'Started a small savings pot labelled “sea”.'] },
    ],
  },
  {
    name: 'Lena Hoffmann', email: 'lena@dreamcoach.demo', coach: 'maya@dreamcoach.demo',
    about: 'Accounts Payable Clerk · new this year', engagement: 'moderate', joinedMonthsAgo: 2,
    care: { contribution: [5, 6], alignment: [6, 7], relationships: [7, 7], energy: [6, 7] }, commitment: [8, 8], satisfaction: [6, 7],
    dreams: [
      { title: 'Pass the bookkeeping certification', description: 'The AIPB certified bookkeeper exam by spring.', start: 10, end: 25, actions: ['Order the study guide', 'Block two study hours on Tuesday and Thursday'], notes: [{ text: 'Two study sessions this week, both on time.', needs: 'Block two study hours on Tuesday and Thursday' }, 'The practice questions on reconciliations finally clicked.'] },
      {
        title: 'Swim twice a week', description: 'Back in the pool after ten years.', start: 0, end: 35,
        actions: ['Buy goggles and a membership at the Y', 'Swim Monday and Thursday mornings'],
        notes: [{ text: 'Swam twice this week, and ten more lengths than last time.', needs: 'Buy goggles and a membership at the Y' }, { text: 'The early swims are getting easier to get up for.', needs: 'Swim Monday and Thursday mornings' }],
        // Looking back on the first swim, so it reads true beside whichever swims came before it.
        reflection: { text: 'Back in the pool after ten years. I was nervous walking in that first morning, and then I forgot to be nervous.', needs: 'Buy goggles and a membership at the Y' },
      },
      { title: 'Visit my grandparents in Hamburg', description: 'Three weeks there, with my daughter.', start: 5, end: 10, actions: ['Price flights for next summer'], notes: [{ text: 'Found flights that might work. My daughter is already excited.', needs: 'Price flights for next summer' }] },
      { title: 'Start a small bakery', description: 'Rye bread, cardamom buns, and a counter with four stools.', start: 0, end: 3, actions: ['Bake one new recipe each weekend'], notes: ['The cardamom buns came out right on the second try.'] },
    ],
  },
  {
    name: 'Darnell Price', email: 'darnell@dreamcoach.demo', coach: 'daniel@dreamcoach.demo',
    about: 'Community Engagement Lead · 5 years', engagement: 'high', joinedMonthsAgo: 8,
    care: { contribution: [7, 8], alignment: [7, 9], relationships: [6, 8], energy: [5, 8] }, commitment: [8, 9], satisfaction: [6, 9],
    dreams: [
      {
        title: 'Launch a youth mentoring program at Cedar Court', description: 'Twelve mentors, twelve kids, one school year.', start: 15, end: 75,
        actions: ['Draft the mentor commitment form', 'Meet the principal at Lincoln Middle', 'Recruit three mentors from the maintenance team', 'Hold the mentor orientation', 'Pair the first mentors with students', 'Plan the first mentor check-in night'],
        notes: [
          { text: 'Two more mentors signed up.', needs: 'Draft the mentor commitment form' },
          { text: 'The kids asked when the next mentor night is. That’s the best sign yet.', needs: 'Plan the first mentor check-in night' },
          { text: 'The principal at Lincoln Middle wants to send more students our way.', needs: 'Meet the principal at Lincoln Middle' },
        ],
        reflection: { text: 'One of the boys at Cedar Court asked whether his mentor would “still come back next month.” I want this program to be the thing that does come back.', needs: 'Pair the first mentors with students' },
      },
      {
        title: 'Be fully present at dinner every night', description: 'Phone in the drawer. Real conversation with Keisha and the boys.', start: 30, end: 90,
        actions: ['Buy a basket for phones by the door', 'Ask each kid one real question at dinner', 'Let the boys cook one dinner a week', 'Turn off work notifications after six'],
        notes: [{ text: 'Phones in the basket five nights out of seven.', needs: 'Buy a basket for phones by the door' }, 'The boys did most of the talking at dinner. I mostly listened.'],
        reflection: 'Keisha said dinner feels different now. I didn’t realize how much I was only half there until I stopped.',
      },
      {
        title: 'Complete a master’s in nonprofit leadership', description: 'Part-time, two years, starting next fall.', start: 5, end: 30,
        actions: ['Request transcripts', 'Go to the program’s next info session', 'Draft the personal statement', 'Ask two colleagues for recommendation letters'],
        notes: [
          { text: 'The personal statement has a real first draft now.', needs: 'Draft the personal statement' },
          { text: 'Talked to two people who did the program. Both said go for it.', needs: 'Go to the program’s next info session' },
        ],
      },
      {
        title: 'Found a nonprofit that serves families like mine', description: 'Housing stability plus mentoring, under one roof.', start: 2, end: 10,
        actions: ['Write the mission statement in one sentence', 'Have coffee with the director of Bright Futures', 'List the first five families we’d want to serve'],
        notes: [
          { text: 'Got the mission down to one sentence. It took me twelve tries.', needs: 'Write the mission statement in one sentence' },
          { text: 'Learned a lot about running a nonprofit, and nothing that scared me off.', needs: 'Have coffee with the director of Bright Futures' },
        ],
        reflection: 'Someday, the nonprofit. For now I keep a list of what helped my family when we needed it. The list is getting long.',
      },
    ],
  },
  {
    name: 'Hana Sato', email: 'hana@dreamcoach.demo', coach: 'daniel@dreamcoach.demo',
    about: 'Property Manager · 4 years', engagement: 'moderate', joinedMonthsAgo: 8,
    care: { contribution: [7, 8], alignment: [6, 7], relationships: [5, 7], energy: [4, 6] }, commitment: [7, 8], satisfaction: [6, 8],
    dreams: [
      {
        title: 'Take a real two-week vacation', description: 'Fully offline. Someone else handles the property.', start: 5, end: 65,
        actions: ['Train Luis to cover emergency calls', 'Request two weeks off and put them on the team calendar', 'Write the coverage handbook', 'Pick the destination and book the flights', 'Let Luis cover a trial weekend on his own'],
        notes: [
          { text: 'Luis handled two emergency calls on his own this week.', needs: 'Train Luis to cover emergency calls' },
          { text: 'The coverage handbook is written. Luis says it answers most of his questions.', needs: 'Write the coverage handbook' },
        ],
        reflection: 'Pictured two weeks with no phone and felt my shoulders drop. I’ve never once had that at this job.',
      },
      {
        title: 'Paint again — one canvas a month', description: 'Oils, the way I did in college.', start: 10, end: 80,
        actions: ['Set up the spare room as a studio corner', 'Paint on the first Sunday of the month', 'Buy new brushes and two canvases', 'Finish the lake painting I started in college'],
        notes: ['Another canvas finished. The light on the water is better than in the last one.', 'Painted for three hours straight and lost track of time.'],
        reflection: { text: 'The studio corner is the only place where nobody needs anything from me. I didn’t know how much I needed that.', needs: 'Set up the spare room as a studio corner' },
      },
      {
        title: 'Become a regional manager', description: 'Oversee a portfolio of sites and mentor new managers.', start: 10, end: 35,
        actions: ['Ask the VP of Property Management for feedback on my readiness', 'Lead the budgeting workshop for new PMs', 'Shadow the regional manager on a site visit'],
        notes: [
          { text: 'The new property managers asked good questions in the budgeting workshop.', needs: 'Lead the budgeting workshop for new PMs' },
          { text: 'Got honest feedback on what I still need for the regional role.', needs: 'Ask the VP of Property Management for feedback on my readiness' },
        ],
      },
      { title: 'Build a cabin with my partner', description: 'Small, off-grid, near the lake where we met.', start: 0, end: 10, actions: ['Start a shared “cabin” savings account', 'Visit two lots near the lake'], notes: [{ text: 'Walked two lots by the lake. One of them felt right.', needs: 'Visit two lots near the lake' }] },
    ],
  },
  {
    name: 'Victor Alvarez', email: 'victor@dreamcoach.demo', coach: 'daniel@dreamcoach.demo',
    about: 'Groundskeeper · 9 years', engagement: 'light', joinedMonthsAgo: 8, status: 'paused', missedMonths: [1, 0],
    care: { contribution: [5, 6], alignment: [6, 6], relationships: [7, 7], energy: [6, 5] }, commitment: [6, 6], satisfaction: [5, 6],
    dreams: [
      { title: 'Get my commercial driver’s license', description: 'Open up weekend work and a path to fleet maintenance.', start: 10, end: 40, actions: ['Pick up the CDL study manual', 'Schedule the permit test', 'Practice the pre-trip inspection checklist'], notes: [{ text: 'Studied the manual on my breaks this week.', needs: 'Pick up the CDL study manual' }] },
      { title: 'Coach my son’s soccer team', description: 'Every Saturday this season.', start: 20, end: 70, actions: ['Sign up as assistant coach', 'Run one practice on my own', 'Plan three drills for the next practice'], notes: [{ text: 'Ran practice on my own. The kids listened, mostly.', needs: 'Run one practice on my own' }] },
      { title: 'Pay off the truck', description: 'Zero balance by year three.', start: 15, end: 30, actions: ['Add $100 to the payment each month'], notes: [{ text: 'Paid an extra hundred again this month.', needs: 'Add $100 to the payment each month' }] },
      { title: 'Retire to a small ranch', description: 'A few acres, a couple of horses, grandkids visiting.', start: 0, end: 4, actions: ['Talk with Maria about where we’d want the ranch to be'], notes: [{ text: 'Maria and I talked about the ranch over dinner. She wants horses too.', needs: 'Talk with Maria about where we’d want the ranch to be' }] },
    ],
  },
  {
    name: 'Grace Oyelaran', email: 'grace@dreamcoach.demo', coach: 'priya@dreamcoach.demo',
    about: 'HR Generalist · 2 years', engagement: 'high', joinedMonthsAgo: 8,
    care: { contribution: [6, 8], alignment: [5, 8], relationships: [6, 8], energy: [6, 7] }, commitment: [7, 9], satisfaction: [5, 8],
    dreams: [
      {
        title: 'Earn the SHRM-CP credential', description: 'Certified by the fall testing window.', start: 20, end: 85,
        actions: ['Register for the fall exam window', 'Finish the employment law module', 'Take a full practice exam', 'Block two study evenings a week', 'Join the online study group'],
        notes: [
          { text: 'Practice exam score went up nine points.', needs: 'Take a full practice exam' },
          { text: 'Two study evenings this week, and the material is sticking.', needs: 'Block two study evenings a week' },
        ],
        reflection: { text: 'Explaining the leave rules to the study group made them finally make sense to me. Teaching is how I learn.', needs: 'Join the online study group' },
      },
      {
        title: 'Host a monthly dinner for friends', description: 'Eight people, one long table, no phones.', start: 10, end: 90,
        actions: ['Send the first invitation', 'Learn jollof the way my mother makes it', 'Pick a date for the next dinner and send the invites', 'Try a new recipe on a weeknight first'],
        notes: [
          { text: 'Eight people around the table, and nobody looked at a phone.', needs: 'Send the first invitation' },
          { text: 'The jollof came out right this time. My mother would approve.', needs: 'Learn jollof the way my mother makes it' },
        ],
        reflection: { text: 'Someone at the dinner said it’s the one night a month she feels fully herself. That’s exactly what I hoped this table would be.', needs: 'Send the first invitation' },
      },
      {
        title: 'Lead people operations at a mission-driven organization', description: 'Shape how a whole organization treats its people.', start: 10, end: 30,
        actions: ['Ask to sit in on the leadership team’s planning day', 'Find a mentor in people operations', 'Read one book on workplace culture'],
        notes: [
          { text: 'Found someone who leads people operations at a nonprofit and is happy to mentor me.', needs: 'Find a mentor in people operations' },
          { text: 'Sat in on a planning meeting and actually spoke up.', needs: 'Ask to sit in on the leadership team’s planning day' },
        ],
      },
      {
        title: 'Write a book about belonging at work', description: 'Essays, stories, and a little research.', start: 2, end: 12,
        actions: ['Write 300 words every Saturday morning', 'Outline five chapters', 'Share one essay with a friend for feedback'],
        notes: [
          { text: 'Three hundred words a week so far. They add up.', needs: 'Write 300 words every Saturday morning' },
          { text: 'Five chapters outlined. The first one is about the first day at a new job.', needs: 'Outline five chapters' },
        ],
        reflection: 'Every essay I write for the book comes back to the same thing: people do their best work where they don’t have to pretend.',
      },
    ],
  },
  {
    name: 'Theo Lindqvist', email: 'theo@dreamcoach.demo', coach: 'priya@dreamcoach.demo',
    about: 'IT Support Specialist · 3 years', engagement: 'light', joinedMonthsAgo: 8, missedMonths: [4, 0],
    care: { contribution: [6, 7], alignment: [5, 6], relationships: [4, 6], energy: [5, 6] }, commitment: [6, 7], satisfaction: [5, 7],
    dreams: [
      { title: 'Earn the Network+ certification', description: 'Then Security+ next year.', start: 30, end: 80, actions: ['Book the Network+ exam date', 'Do one practice lab each weekend'], notes: [{ text: 'Practice lab went smoothly this weekend.', needs: 'Do one practice lab each weekend' }] },
      { title: 'Climb outdoors once a month', description: 'Trade the gym wall for real rock.', start: 10, end: 60, actions: ['Join the Saturday outdoor meetup', 'Buy a used rope and quickdraws'], notes: ['Climbed real rock again. Hands are wrecked; worth it.'] },
      { title: 'Move into cybersecurity', description: 'An analyst role within three years.', start: 5, end: 20, actions: ['Set up a home lab', 'Ask Dana about shadowing the security team'], notes: [{ text: 'The home lab is up and running.', needs: 'Set up a home lab' }] },
      { title: 'Sail across the Baltic', description: 'Stockholm to Helsinki, on a boat I helped crew.', start: 0, end: 5, actions: ['Take the basic keelboat course'], notes: ['Read about crewing on a sailboat. It sounds hard and wonderful.'] },
    ],
  },
  {
    name: 'Sam Whitaker', email: 'sam@dreamcoach.demo', coach: 'director@dreamcoach.demo',
    about: 'Facilities Supervisor · 7 years', engagement: 'moderate', joinedMonthsAgo: 8,
    care: { contribution: [6, 8], alignment: [6, 8], relationships: [6, 7], energy: [5, 7] }, commitment: [7, 9], satisfaction: [6, 8],
    dreams: [
      {
        title: 'Build a preventive maintenance program', description: 'Fewer emergencies, more planned work, across all sites.', start: 20, end: 70,
        actions: ['Inventory the HVAC units at Cedar Court', 'Draft the quarterly inspection checklist', 'Present the plan to the leadership team', 'Pilot the checklist at one site for a month', 'Track emergency calls before and after the pilot'],
        notes: [{ text: 'Fewer emergency calls this month at the first site.', needs: 'Pilot the checklist at one site for a month' }, 'The team is starting to plan work instead of chasing it.'],
        reflection: 'For the first time in years I planned a week instead of reacting to it. That’s what this program is really for.',
      },
      {
        title: 'Walk 10,000 steps a day', description: 'Every day of the program.', start: 20, end: 85,
        actions: ['Walk the sites instead of driving between buildings', 'Evening walk with Dee after dinner', 'Take the stairs at every site', 'Plan a weekend hike with Dee'],
        notes: ['Hit 10,000 steps six days out of seven.', { text: 'Walking between buildings adds up faster than I thought.', needs: 'Walk the sites instead of driving between buildings' }],
      },
      { title: 'Become Director of Facilities', description: 'Lead the whole facilities function.', start: 10, end: 35, actions: ['Enroll in the leadership certificate', 'Mentor two new supervisors', 'Ask the VP of Operations what the director role needs most'], notes: [{ text: 'Finished the first unit of the leadership certificate.', needs: 'Enroll in the leadership certificate' }] },
      {
        title: 'Restore a 1968 Mustang with my daughter', description: 'Weekends in the garage, one part at a time.', start: 5, end: 15,
        actions: ['Find the car', 'Clear out the garage bay', 'Set a parts budget together'],
        notes: [{ text: 'Got the old carburetor off with my daughter. Grease everywhere, both of us grinning.', needs: 'Find the car' }],
        reflection: { text: 'My daughter knows the name of every part now. Honestly, the car is the excuse; the weekends with her are the point.', needs: 'Find the car' },
      },
    ],
  },
];

/* ---------- text banks ---------- */
// The brief's Energy story for Darnell Price; kept out of the shared banks so nobody else writes it.
const ENERGY_STORY = {
  low: 'I haven’t been sleeping well this week. Work has been stressful, and I haven’t been exercising.',
  high: 'Getting back into my morning routine has made a big difference. I feel much more stable.',
};
const NOTES: Record<RatingCategory, { low: string[]; mid: string[]; high: string[] }> = {
  energy: {
    low: [
      'Running on fumes. Too many late nights and I skipped every workout.',
      'Allergies plus a rough stretch at work. I feel flat most afternoons.',
      'Tired in a way that sleep doesn’t fix. I think it’s the constant interruptions.',
      'Caught the cold that’s going around. Doing the minimum and resting.',
      'Back-to-back late shifts. My body is asking for a break.',
      'Skipped lunch most days this week and I can feel it.',
    ],
    mid: [
      'Decent week. Walked most mornings, though sleep is still inconsistent.',
      'Cut back on the late coffee, and the afternoons are easier.',
      'Up and down. Good energy early in the week, crashed by Thursday.',
      'Okay. Not great, not bad — I notice I feel best on the days I move.',
      'Steady. Not much in the tank on weekends, but the weekdays hold up.',
      'Getting to bed earlier most nights. Still a work in progress.',
    ],
    high: [
      'Sleeping seven hours most nights. Mornings feel like mine again.',
      'Strong week. Moved every day, early nights, and I actually felt rested.',
      'Energy is the best it has been all year. The routine is holding.',
      'Lots of energy this week — even had some left over for the evenings.',
      'Feeling strong. Walking to work instead of driving has made a difference.',
      'Woke up before the alarm three days in a row, feeling rested.',
    ],
  },
  contribution: {
    low: [
      'Feeling stuck professionally — same tasks, no stretch.',
      'I haven’t learned anything new in a while and I can feel it.',
      'Busy but not growing. The days blur together.',
      'Covering for two people at work. No room to grow right now.',
      'I keep putting off the course I signed up for.',
      'Not much stretch this month — mostly keeping things running.',
    ],
    mid: [
      'Picked up a new responsibility at work; a little nervous, mostly glad.',
      'Growing slowly. Finished a course module and it felt good.',
      'Some growth. I’m asking for more feedback than I used to.',
      'Learning a new system at work. Slow going, but it’s something.',
      'Helped a newer colleague find their feet. Felt useful.',
      'Read two articles in my field this week. Small, but I’m curious again.',
    ],
    high: [
      'I can feel myself growing — at work and in how I show up at home.',
      'Led something for the first time this month and it went well.',
      'Learning a lot right now. Stretching in good ways.',
      'My manager asked me to present our results. I said yes before I could talk myself out of it.',
      'Taught a colleague something I only learned last month. That’s how I know it stuck.',
      'Volunteered for the new project. Nervous and excited in equal parts.',
    ],
  },
  alignment: {
    low: [
      'My days don’t match what I say matters to me. That gap is loud right now.',
      'Going through the motions. Hard to connect what I do to any bigger purpose.',
      'Feeling pulled in directions that aren’t mine.',
      'Said yes to too many things again. None of them were really mine.',
      'I know what matters to me; I just haven’t been acting like it.',
      'Lost the thread this month. Need to remember why I started.',
    ],
    mid: [
      'Clearer on my values than I was, still working on living them daily.',
      'Mostly aligned. A couple of commitments I should let go of.',
      'Getting there. Saying no more often, which helps.',
      'Some days line up with what matters, some don’t. More good days lately.',
      'Thinking about what I want my weekends to be for.',
      'Made one decision this week purely on my values. It felt right.',
    ],
    high: [
      'The work and the dreams point the same direction right now. Rare and good.',
      'I know why I’m doing what I’m doing. That makes the hard parts easier.',
      'Living closer to my values than I have in years.',
      'Every big choice this month felt like mine.',
      'I feel like the same person at work and at home. That’s new.',
      'Clear on what matters, and my calendar finally shows it.',
    ],
  },
  relationships: {
    low: [
      'I’ve been isolating. Haven’t seen friends in weeks.',
      'Tension at home. We’re both tired and it shows.',
      'My space is a mess and it’s affecting how I feel in it.',
      'Missed two plans with friends this month. I miss them.',
      'Work has been eating my evenings, and home feels the strain.',
      'Feeling disconnected, even around people.',
    ],
    mid: [
      'Reconnected with an old friend. Want more of that.',
      'Home feels calmer. Still working on being present.',
      'Good with people, less good with my surroundings — the apartment needs attention.',
      'Had a long phone call with my cousin. Should do that more often.',
      'Fine with family, a bit distant from friends lately.',
      'Cleared the kitchen table so we can actually eat at it.',
    ],
    high: [
      'Full week of good conversations. I feel connected.',
      'Family dinners are back. It changes everything.',
      'Cleared out the spare room and it feels like a new place. Lighter.',
      'Hosted friends on Saturday. The house felt full in the best way.',
      'Really present with the people I love this week.',
      'The neighbors invited us over. Feels like we belong here.',
    ],
  },
  commitment: {
    low: ['Hard to stay committed when everything else is on fire.', 'Showing up, but only just. This month asked a lot of me.', 'My heart is in it more than my calendar is right now.'],
    mid: ['Still in it, but I need to re-find the why.', 'Committed, though the busy weeks test it.', 'Not every week feels like a step, but I’m staying with it.'],
    high: ['All in. This matters to me more than I expected.', 'Fully committed. I’ve stopped treating this as optional.', 'I keep choosing this, even on the hard days.'],
  },
  follow_through: {
    low: ['Said I would, then didn’t. Starting smaller this week.', 'The plan was good; the weeks got away from me.', 'Following through has been patchy. Naming it helps.'],
    mid: ['Did most of what I said I would. The rest is still on the list.', 'Getting better at doing the thing before talking about it.', 'Some weeks I follow through, some weeks I re-plan.'],
    high: ['Did what I said I would, every week this month.', 'Following through has become a habit, not an effort.', 'When I name it in a session now, it happens.'],
  },
  satisfaction: {
    low: ['Progress feels slow. Trying to be patient with myself.', 'Not where I hoped to be by now, and that’s frustrating.', 'A harder month. I know the trend matters more than one number.'],
    mid: ['Satisfied with the direction, want more pace.', 'Happy with some parts, restless about others.', 'Pleased with the small wins, still waiting on the big ones.'],
    high: ['Genuinely proud of how far this has come.', 'Really pleased with this month. It feels like real progress.', 'Looking back at where I started, I’m proud.'],
  },
};

const REFLECTIONS_SHARED = [
  'Noticed today that I don’t dread Mondays anymore. Not sure when that changed.',
  'A resident told me I made her week. Carrying that around with me.',
  'Small wins count. I kept the morning routine for five days straight.',
  'Big realization in the car: I keep waiting for permission. Nobody is going to give it to me.',
  'Tried the thing I was afraid of. It was fine. It was actually fine.',
  'Reread my dreams this morning. Still want them. Good sign.',
  'Rough week, but I kept one promise to myself, and that feels like enough.',
  'Talked about the dream out loud at dinner. Saying it made it feel real.',
  'I am learning to let the plan change without letting the dream change.',
  'Grateful for the people who ask how it’s going and actually wait for the answer.',
  'Said no to something today without over-explaining. Felt strange, then good.',
  'A quiet Sunday with nothing scheduled. I forgot how much I need those.',
  'Wrote down three things that went right this week. The third took a while, but I found it.',
  'Someone at work asked me for advice. I didn’t realize people saw me that way.',
  'I keep coming back to the same question: what would I do if I knew it would work?',
  'Took a walk at lunch instead of eating at my desk. Small, but the afternoon felt different.',
  'My coach asked what I’d tell a friend in my position. I’d be much kinder to them than I am to me.',
  'Finally cleared out my inbox. Felt like opening a window.',
  'Had a good laugh with the team today. I want to remember that work can feel like this.',
  'Not every week has to be a breakthrough. This one was just steady, and steady is good.',
  'I noticed I sleep better on the days I write things down.',
  'Caught myself planning the next step without being asked. That feels like ownership.',
  'Told a friend about one of my dreams. She didn’t laugh. She asked how she could help.',
  'Some days the dream feels close, some days far. Today it felt close.',
  'Spent the evening on something just for me. No guilt.',
  'I used to think rest was something I had to earn. Starting to question that.',
  'Asked for help with something I usually push through alone. It went better than I expected.',
  'Getting clearer on which dream matters most right now. The others can wait a little.',
];
const REFLECTIONS_PRIVATE = [
  'Had a hard conversation with my sister tonight. I don’t want to bring this to coaching yet, but I need to write it down.',
  'Honestly scared I’ll fail at this and everyone will know. Writing it so it stops circling.',
  'Money is tighter than I have let on. Need to think about what that means for the big dream.',
  'Cried in the car after work. Not about anything in particular. Just a lot.',
  'I think I want something different from what I said I wanted. Sitting with that before I say it out loud.',
  'Argument with my partner about time. We’re both right, which is the hard part.',
  'Doctor’s appointment next week. Trying not to spiral.',
  'I compare myself to my brother more than I admit. Writing it down so I can look at it.',
  'Some mornings I don’t want to do any of this. Today was one of them.',
  'Still upset about how my review went. Not ready to talk about it with anyone.',
  'Bad night. Old worries came back. I know they pass, but they’re loud right now.',
  'I feel guilty spending time on my own dreams when the family needs so much.',
  'Sometimes I wonder if I picked the safe dreams so I couldn’t fail at the big ones.',
  'Lonelier than I let on. Most people would never guess.',
];
// Private notes on shared ratings: whole notes in their own right, written for the level they sit at, so the
// thing kept back always fits the number beside it.
const PRIVATE_NOTES: Record<CareCategory, { low: string[]; mid: string[]; high: string[] }> = {
  energy: {
    low: [
      'Running on empty, and part of it is the medication change. Not ready to share that yet.',
      'The part I left out in the session: I’ve been skipping meals when work gets busy, and I can feel it.',
      'Not sleeping, mostly because I’m anxious about money again. Keeping that to myself for now.',
    ],
    mid: [
      'Okay on the surface. Honestly, the situation at home is what’s draining me, and that stays here for now.',
      'Some good days, some flat ones. The flat ones are about my mom’s health, which I’m not ready to talk about.',
      'Better than last month. What I haven’t said: I started taking something to help me sleep.',
    ],
    high: [
      'Lots of energy since I stopped drinking during the week. Not ready to make that a topic.',
      'Feeling strong, and I know why: I finally told my doctor what’s been going on. That stays with me for now.',
    ],
  },
  contribution: {
    low: [
      'Stuck at work, and I haven’t told anyone I’m thinking about leaving my job.',
      'No room to grow right now. I’m covering more at home for my mom than anyone at work knows.',
    ],
    mid: [
      'Growing a little. Keeping this between me and the page: I’m not sure I want the promotion.',
      'Okay at work. I applied for a job somewhere else last week and haven’t told anyone yet.',
    ],
    high: [
      'Learning fast, partly because I’m quietly getting ready to apply somewhere else. Not sharing that yet.',
      'My manager wants me for the new role. Exciting, but I haven’t told my family, because it means longer hours.',
    ],
  },
  alignment: {
    low: [
      'Doing work I don’t believe in to keep the overtime. Not ready to say that out loud.',
      'Off track, and some of it is grief. The anniversary is coming up.',
    ],
    mid: [
      'Mostly aligned. The piece I left out: I’m not sure I still want the big dream I wrote down.',
      'Getting there. Not sharing this one yet. I need to figure out how I feel first.',
    ],
    high: [
      'Clear on what matters, and part of that is deciding to leave my job in the spring. Nobody knows yet.',
      'Living closer to my values since a conversation with my dad that I’m keeping to myself.',
    ],
  },
  relationships: {
    low: [
      'Things at home are harder than I let on. That stays here for now.',
      'Pulling away from friends because money is tight and I can’t keep up with plans.',
    ],
    mid: [
      'Fine with most people. My brother and I aren’t speaking, and I’m not ready to talk about it.',
      'Calmer at home, but we’ve started seeing a counselor together, and that’s ours for now.',
    ],
    high: [
      'Really connected this month. I’ve started seeing someone, and I’m keeping it to myself for a while.',
      'Close with the family again since my sister and I made up. The whole story stays here.',
    ],
  },
};
const PROGRESS_NOTES = {
  small: [
    'Small step, but a real one.',
    'Slower than I hoped, but moving.',
    'A little further along.',
    'Not much, but not nothing.',
    'Inching forward — that counts.',
    'One small thing done this week.',
  ],
  big: [
    'Momentum is back.',
    'Did the thing I said I would do.',
    'Good week for this one.',
    'A real jump — felt great to update this.',
    'Put real time into this one this week.',
    'Further along than I expected by now.',
  ],
};
// A note on a progress value right after the dreamer finished one of the dream's steps says so, in words that fit
// what happened: "moved this one along" only beside a value that rose since the dream's last entry, "on to the next
// step" only while another of the dream's steps is open, "finally" only for a step that took four weeks or more.
interface StepFacts { rise: number; took: number; more: boolean }
const STEP_NOTES: { say: (step: string) => string; fits?: (s: StepFacts) => boolean }[] = [
  { say: (t) => `${t} — done.` },
  { say: (t) => `${t} — done, and it moved this one along.`, fits: (s) => s.rise > 0 },
  { say: (t) => `${t} — done. On to the next step.`, fits: (s) => s.more },
  { say: (t) => `${t} — finally done.`, fits: (s) => s.took >= 28 * DAY },
];
// Check-in reflections fit the check-in they belong to: nothing hard beside a good week, no bright news beside a low one.
const HARD_WEEK = new Set([
  'Rough week, but I kept one promise to myself, and that feels like enough.',
  'Wrote down three things that went right this week. The third took a while, but I found it.',
  'Cried in the car after work. Not about anything in particular. Just a lot.',
  'Some mornings I don’t want to do any of this. Today was one of them.',
  'Bad night. Old worries came back. I know they pass, but they’re loud right now.',
]);
const GOOD_WEEK = new Set([
  'Noticed today that I don’t dread Mondays anymore. Not sure when that changed.',
  'A resident told me I made her week. Carrying that around with me.',
  'Small wins count. I kept the morning routine for five days straight.',
  'Tried the thing I was afraid of. It was fine. It was actually fine.',
  'Talked about the dream out loud at dinner. Saying it made it feel real.',
  'Someone at work asked me for advice. I didn’t realize people saw me that way.',
  'Had a good laugh with the team today. I want to remember that work can feel like this.',
  'Caught myself planning the next step without being asked. That feels like ownership.',
  'Told a friend about one of my dreams. She didn’t laugh. She asked how she could help.',
  'Some days the dream feels close, some days far. Today it felt close.',
  'Spent the evening on something just for me. No guilt.',
  'Finally cleared out my inbox. Felt like opening a window.',
  'Asked for help with something I usually push through alone. It went better than I expected.',
]);
type Level = 'low' | 'mid' | 'high';
const fitsLevel = (text: string, level: Level) => !(level === 'low' && GOOD_WEEK.has(text)) && !(level === 'high' && HARD_WEEK.has(text));
const PRIVATE_ACTIONS = [
  'Make the therapy appointment I keep putting off',
  'Tell my partner about the job I applied for',
  'Look at the budget honestly — all of it',
  'Call Dad',
  'Write the apology letter, even if I never send it',
  'Book a check-up — it’s been three years',
  'Ask my sister how she’s really doing',
  'Cancel the subscriptions I don’t use',
  'Write down what I actually want from the next five years',
];
const CARE_ACTIONS: Record<CareCategory, string[]> = {
  energy: ['Lights out by 10:30 on weeknights', 'Walk 20 minutes at lunch', 'No coffee after 2pm', 'Stretch for ten minutes before bed'],
  contribution: ['Ask my manager for one stretch assignment', 'Finish one chapter of the course', 'Teach someone something I know'],
  alignment: ['Write my top three values on a card for my desk', 'Say no to one thing that isn’t mine this week', 'Ten quiet minutes each morning'],
  relationships: ['Text one friend I’ve lost touch with', 'Clear one surface at home every evening', 'Plan one phone-free dinner'],
};

// Session notes in the coach's voice. The opener matches the mood of the session's ratings; a CARE rating that
// moved two or more points is described by its direction and by where it landed.
type Mood = 'first' | 'up' | 'steady' | 'down' | 'tired';
const OPENERS: Record<Mood, string[]> = {
  first: ['First session — got to know each other and set starting points.', 'First conversation: your focus dreams, the CARE wheel, and how we’ll work together.'],
  up: [
    'In good spirits today.', 'Upbeat and ready to go.', 'Came in smiling — a good month.', 'Lots to share today, most of it good news.',
    'Bright and talkative from the start.', 'Proud of the month, and it showed.', 'Light, easy energy today — a lot went right.', 'Started with a win to share before we even sat down.',
  ],
  steady: [
    'Arrived a little rushed but settled quickly.', 'A steady month; came in with a clear list.', 'Calm and focused today.', 'Easy conversation; picked up right where we left off.',
    'A quieter month, nothing dramatic — a good time to take stock.', 'Came in with questions already written down.', 'Settled and thoughtful; we went straight to the dreams.',
    'Even-keeled today; a month of small, steady steps.', 'Short on time, but a focused conversation.', 'Comfortable start — talked about the week before rating.',
  ],
  down: [
    'Reflective mood; wanted to talk before rating.', 'A heavier month — we took our time.', 'Quiet at first, opened up around the dreams.',
    'A harder month; we slowed down and listened first.', 'Some frustration today, and we made room for it.',
  ],
  tired: [
    'Tired but engaged — a long week.', 'Low on energy today; we kept the pace gentle.', 'Worn out from a busy stretch, still showed up ready to talk.',
    'Running low this month; we kept it short and kind.', 'Visibly tired, but wanted to keep the session.',
  ],
};
// Once a mood's openers are used up, the nearest mood lends one before anything repeats.
const NEAR_MOOD: Record<Mood, Mood> = { first: 'steady', up: 'steady', steady: 'up', down: 'tired', tired: 'down' };
/** Openers that describe the month itself as uneventful. */
const QUIET_MONTH = /quieter month|small, steady steps|steady month/;
const CARE_MOVES: Record<CareCategory, Record<'upHigh' | 'up' | 'down' | 'downLow', string[]>> = {
  energy: {
    upHigh: ['sleeping better, and the morning routine is back.', 'more rest and regular movement are paying off.', 'early nights most of the month; feeling rested.'],
    up: ['recovering after a draining stretch; sleep still uneven.', 'a little more rest this month, still running low by Friday.', 'cut back on late coffee and the afternoons are easier.'],
    down: ['a busier month, still in a reasonable place.', 'dipped with the schedule changes; the routine is mostly intact.', 'a bit flatter than last month; sleep slipped during the busy weeks.'],
    downLow: ['a draining month: short nights and a heavy workload. We kept the plan light.', 'running low; constant interruptions at work are taking a toll.', 'tired in a way sleep doesn’t fix. Agreed to protect one quiet evening a week.'],
  },
  contribution: {
    upHigh: ['led something new at work and it went well.', 'learning a lot right now, stretching in good ways.', 'asked for more responsibility and got it.'],
    up: ['picked up a new responsibility — a little nervous, mostly glad.', 'finished a course module; growth feels possible again.', 'asking for feedback more often.'],
    down: ['a maintenance month at work, less stretch than before.', 'growth on hold while covering for a colleague.', 'fewer new challenges this month; that’s okay for now.'],
    downLow: ['feeling stuck — same tasks, no stretch.', 'busy but not growing; the days blur together.', 'no room to learn anything new lately.'],
  },
  alignment: {
    upHigh: ['work and dreams point the same direction right now.', 'clear on the why, which makes the hard parts easier.', 'saying no more often, and it shows.'],
    up: ['clearer on values, still working on living them daily.', 'let go of one commitment that didn’t fit.', 'getting closer to what matters, one choice at a time.'],
    down: ['a few extra commitments crept back in.', 'the big picture got crowded out this month.', 'still aligned overall; the schedule got in the way.'],
    downLow: ['days don’t match what matters right now, and that gap feels loud.', 'going through the motions; hard to connect the work to a bigger purpose.', 'pulled in other people’s directions this month.'],
  },
  relationships: {
    upHigh: ['a month of good conversations; feeling connected.', 'family dinners are back, and it shows.', 'cleared out the spare room — home feels lighter.'],
    up: ['reconnected with an old friend and wants more of that.', 'home feels calmer; still working on being present.', 'reaching out to people a little more.'],
    down: ['less time with friends during a busy month.', 'some friction at home; talking it through.', 'a quieter month socially.'],
    downLow: ['has been isolating; hasn’t seen friends in weeks.', 'tension at home — everyone is tired.', 'the living space is cluttered and it’s weighing on things.'],
  },
};
// Focus for the coming month: a dream just achieved, a CARE area that slipped or sits low, otherwise the dream the
// new actions serve (or the lowest area that did not just rise).
const CARE_FOCUS: Record<CareCategory, string[]> = {
  energy: ['Energy — rebuild the morning routine', 'Energy — protect sleep on weeknights', 'Energy — keep moving a little every day', 'Energy — build in one real rest day', 'Energy — eat properly on the busy days'],
  contribution: ['Contribution — ask for the stretch', 'Contribution — make room to learn something new', 'Contribution — share what you know with someone', 'Contribution — notice and name what you’re learning'],
  alignment: ['Alignment — say no to what doesn’t fit', 'Alignment — let the week reflect what matters', 'Alignment — check big choices against your values', 'Alignment — make time for what you say matters'],
  relationships: ['Relationships — reconnect with people who matter', 'Relationships — make home a calmer place', 'Relationships — protect one evening for family', 'Relationships — reach out instead of waiting to be asked'],
};
const DREAM_FOCUS = {
  start: ['sketch the first small step', 'choose one way to begin', 'gather information before deciding'], // early, nothing done yet
  early: ['build on the first step', 'talk it over with someone who has done it', 'pick the next small step'], // early, a step done
  middle: ['the next concrete step', 'make room in the week for it', 'turn the plan into dates on the calendar', 'keep the momentum going'],
  late: ['plan the last stretch', 'protect what’s working', 'finish what’s already in motion'],
  done: ['celebrate, then decide what comes next'],
};

// Texts that name a day or a time of day are only written then (demo-zone time; 0 = Sunday).
const WEEKDAYS = [1, 2, 3, 4, 5];
const TEXT_TIMES: [RegExp, Hours][] = [
  [/quiet Sunday/, { days: [0], hours: [14, 22] }],
  [/dread Mondays/, { days: [1], hours: [17, 22] }],
  [/tonight|at dinner|the evening on/, { hours: [19, 23] }],
  [/Some nights|Bad night/, { hours: [21, 24] }],
  [/walk at lunch|after work|with the team today|team announcement/, { days: WEEKDAYS, hours: [17, 22] }],
  [/on Saturday/, { days: [0, 1, 2, 3] }],
  [/by Thursday/, { days: [5, 6, 0] }],
];
const textTime = (text: string): Hours | undefined => TEXT_TIMES.find(([re]) => re.test(text))?.[1];
/** Whether `text` could have been written at `t`. */
const fitsTime = (text: string, t: number) => { const w = textTime(text); return !w || slots(t, t, w).length > 0; };

// How each dream horizon moves from session to session: nearer dreams most months, the 3–5 year and lifetime
// dreams in small, occasional steps (at most `step` points at a time, even after a few quiet months). Only the
// nearer-term dreams take the odd honest dip.
const DREAM_PACE = [
  { move: 0.85, wobble: 3, dip: 0.08, step: Infinity }, // 6–12 month dream
  { move: 0.9, wobble: 3, dip: 0, step: Infinity }, // program dream
  { move: 0.55, wobble: 2, dip: 0.05, step: 6 }, // 3–5 year dream
  { move: 0.35, wobble: 1, dip: 0, step: 4 }, // lifetime dream
];

/** A monthly one-on-one, planned before anything is written so the activity between sessions can lead into the next. */
interface PlannedSession {
  m: number; // months ago
  start: number;
  end: number;
  held: boolean; // false for a session still to come
  ratings: Record<RatingCategory, number>;
  progress: number[];
}

// Guaranteed privacy examples for the main demo dreamers — a private action, a private reflection, a private
// Alignment rating with a note, and a shared Energy rating whose note is private. They fall in the last ten days,
// after the latest session and a day or more clear of any, so they are easy to find and “the session” they
// mention has already happened. `rulesOut` lists the bank texts that would repeat or contradict them; that dreamer
// never gets those.
interface PrivacyExample { action: string; actionDetails: string; reflection: string; alignmentNote: string; energyNote: string; rulesOut: string[] }
const PRIVACY_EXAMPLES: Record<string, PrivacyExample> = {
  'alicia@dreamcoach.demo': {
    action: 'Ask HR about tuition reimbursement before I tell anyone',
    actionDetails: 'If the answer is no, I want time to work out the next step on my own.',
    reflection: 'Mom asked again when I’ll “finally” finish my degree. I laughed it off, but it stung. I want to finish it for me, not to end that conversation.',
    alignmentNote: 'Picked up two extra weekend shifts for the money, and the garden plan slid again. That isn’t a trade I want to keep making.',
    energyNote: 'Long run on Saturday felt good. What I didn’t say in the session: I’m only sleeping five hours on shift weeks.',
    rulesOut: ['Clear on what matters, and part of that is deciding to leave my job in the spring. Nobody knows yet.'],
  },
  'darnell@dreamcoach.demo': {
    action: 'Book the physical I keep pushing back',
    actionDetails: 'Haven’t told Keisha that the pharmacy machine read my blood pressure high.',
    reflection: 'Some nights I wonder if the mentoring program is me trying to give those kids what nobody gave me. Maybe that’s a fine reason. I just want to be honest about it.',
    alignmentNote: 'Said yes to the church board because I couldn’t say no to Pastor James. It takes the evenings I promised the boys.',
    energyNote: 'Morning walks are holding. Not ready to say this out loud yet: I get winded on the stairs at Cedar Court, and it scares me a little.',
    rulesOut: [
      'Book a check-up — it’s been three years',
      'Doctor’s appointment next week. Trying not to spiral.',
      'Sometimes I wonder if I picked the safe dreams so I couldn’t fail at the big ones.',
      'Running on empty, and part of it is the medication change. Not ready to share that yet.',
      'Feeling strong, and I know why: I finally told my doctor what’s been going on. That stays with me for now.',
    ],
  },
  'grace@dreamcoach.demo': {
    action: 'Update my résumé for the People Ops role at Fernhill Collective',
    actionDetails: 'Not ready for anyone at work to know I’m looking.',
    reflection: 'Got passed over for the HR business partner role and smiled through the team announcement. I’m not fine about it yet. Writing it here so I can be honest somewhere.',
    alignmentNote: 'Spent the week defending a leave policy I don’t believe in. Repeating the company line is costing me something.',
    energyNote: 'Planning the next dinner gave me a lift this week. Also: I started seeing a therapist on Thursdays, and that’s mine for now.',
    rulesOut: [
      'Make the therapy appointment I keep putting off',
      'Calmer at home, but we’ve started seeing a counselor together, and that’s ours for now.',
      'Growing a little. Keeping this between me and the page: I’m not sure I want the promotion.',
      'My manager wants me for the new role. Exciting, but I haven’t told my family, because it means longer hours.',
    ],
  },
};
const PRIVATE_BANKS: readonly (readonly string[])[] = [PRIVATE_ACTIONS, REFLECTIONS_PRIVATE, ...Object.values(PRIVATE_NOTES).flatMap((n) => [n.low, n.mid, n.high])];
for (const { rulesOut } of Object.values(PRIVACY_EXAMPLES)) {
  for (const t of rulesOut) if (!PRIVATE_BANKS.some((bank) => bank.includes(t))) throw new Error(`rulesOut text is in no bank: ${t}`);
}
for (const t of [...HARD_WEEK, ...GOOD_WEEK]) if (!REFLECTIONS_SHARED.includes(t) && !REFLECTIONS_PRIVATE.includes(t)) throw new Error(`mood text is in no bank: ${t}`);
// Any month can choose any step, so no action names a calendar date; and the demo's own staff only ever appear as
// themselves, so no action or dreamer's words name one of them.
const ACTION_TITLES = [...DREAMERS.flatMap((d) => d.dreams.flatMap((x) => x.actions)), ...Object.values(CARE_ACTIONS).flat(), ...PRIVATE_ACTIONS, ...Object.values(PRIVACY_EXAMPLES).map((e) => e.action)];
const DREAM_WORDS = DREAMERS.flatMap((d) => d.dreams.flatMap((x) => [...x.notes, x.reflection ?? '', x.achieved ?? ''].map(wordsText)));
for (const d of DREAMERS.flatMap((x) => x.dreams)) {
  for (const w of [...d.notes, d.reflection ?? '']) {
    const step = wordsNeeds(w);
    if (step != null && !d.actions.includes(step)) throw new Error(`words need a step their dream does not have: ${step}`);
  }
}
const STAFF_NAME = new RegExp(`\\b(${[DIRECTOR, ...COACHES].flatMap((p) => p.name.split(' ')).join('|')})\\b`);
const CALENDAR_DATE = /\b(January|February|March|April|May|June|July|August|September|October|November|December)\b|\b\d{1,2}(st|nd|rd|th)\b/;
for (const t of ACTION_TITLES) if (CALENDAR_DATE.test(t)) throw new Error(`action names a date: ${t}`);
for (const t of [...ACTION_TITLES, ...DREAM_WORDS]) if (STAFF_NAME.test(t)) throw new Error(`names a staff member: ${t}`);

/* ---------- insert helpers ---------- */
/** Runs an INSERT whose first parameter is the row id with a fresh random id, and returns that id. */
function insert(stmt: Statement, ...values: unknown[]): number {
  const id = newId();
  stmt.run(id, ...values);
  return id;
}
function insertUser(db: DB, p: Person, role: 'dreamer' | 'coach' | 'director', hash: string): number {
  const r = db.prepare('INSERT INTO users (email, password_hash, name, role, created_at, views, is_demo) VALUES (?, ?, ?, ?, ?, ?, 1)').run(p.email, hash, p.name, role, at(monthStartUTC(9)), JSON.stringify([role]));
  return Number(r.lastInsertRowid);
}

export interface SeedSummary { users: number; dreamers: number; dreams: number; sessions: number; ratings: number; progress: number; journal: number; actions: number; checkIns: number; private: number }

/**
 * The journey (DECISIONS #177, #179): each sample dreamer's intention items toward their focus dreams and an area, with
 * updates. `at` is how many sessions back it was named (1 = the latest completed one); updates follow in later sessions
 * (by the coach, "c") or in between (by the dreamer, "d"). Inactive ones (−) are ideas they talked about and didn't act
 * on; they stay as part of the record. `same` names an intention item the seed above may already have made on that
 * dream: when it is there, the updates go under it (it keeps its words, status and day), so the demo holds one set of
 * intention items rather than two lists saying the same thing.
 */
type JourneyUpdate = [by: 'c' | 'd', text: string];
interface JourneySpec { on: string; title: string; at: number; active: boolean; updates: JourneyUpdate[]; same?: string }
const JOURNEYS: Record<string, JourneySpec[]> = {
  alicia: [
    { on: 'Run the Riverfront Half Marathon', title: 'Long run every Saturday with the running club', at: 4, active: true, same: 'Find a running buddy for long Saturday runs',
      updates: [['c', 'Went to the club twice. Liked the pace group at 11-minute miles.'], ['d', 'Six miles on Saturday, the longest yet.'], ['c', 'Up to eight miles. Talked about race-week sleep.']] },
    { on: 'Run the Riverfront Half Marathon', title: 'Try a running coach for a training plan', at: 5, active: false,
      updates: [['c', 'Priced two coaches. More than she wants to spend right now.'], ['c', 'Decided the club’s free plan is enough for this race.']] },
    { on: 'Finish my bachelor’s degree', title: 'Ask about a study-friendly schedule at work', at: 3, active: true, same: 'Ask my supervisor about a study-friendly schedule',
      updates: [['c', 'Supervisor open to Thursdays ending at 4.'], ['d', 'HR confirmed the Thursday schedule in writing.']] },
    { on: 'Start a community garden at Oakwood', title: 'Bring the garden idea to the resident council', at: 2, active: true, same: 'Draft a one-page proposal for the resident council',
      updates: [['c', 'Council meets on the first Tuesday. She’ll bring the one-page proposal.']] },
    { on: 'Start a community garden at Oakwood', title: 'Apply for the city’s neighborhood grant', at: 6, active: false,
      updates: [['c', 'The grant needs a nonprofit sponsor. Parked until the council says yes.']] },
    { on: 'energy', title: 'Lights out by 10:30 on weeknights', at: 5, active: true,
      updates: [['d', 'Four nights out of five this week.'], ['c', 'Energy up since the earlier nights. Mornings feel easier.'], ['c', 'Keeping it, even on long weeks.']] },
  ],
  darnell: [
    { on: 'Launch a youth mentoring program at Cedar Court', title: 'Find three volunteer mentors', at: 4, active: true, same: 'Recruit three mentors from the maintenance team',
      updates: [['c', 'Two neighbors said yes. One more to ask.'], ['d', 'Coach Ray from the rec center is in.'], ['c', 'Three mentors. First meeting set for the community room.']] },
    { on: 'Be fully present at dinner every night', title: 'Phones in the basket at dinner', at: 3, active: true, same: 'Buy a basket for phones by the door',
      updates: [['c', 'Five nights out of seven. The boys remind him now.']] },
    { on: 'Complete a master’s in nonprofit leadership', title: 'Look at online programs instead of evenings on campus', at: 5, active: false,
      updates: [['c', 'Looked at two online programs. He wants the cohort in person after all.']] },
    { on: 'energy', title: 'A walk after lunch on site days', at: 2, active: true, updates: [['d', 'Walked three days this week.']] },
  ],
  grace: [
    { on: 'Earn the SHRM-CP credential', title: 'Two practice exams before booking the test', at: 3, active: true, same: 'Take a full practice exam',
      updates: [['c', 'First practice exam: 68%. Weak spots are employment law.'], ['c', 'Second one: 77%. Booking the test for spring.']] },
    { on: 'Host a monthly dinner for friends', title: 'Set a standing date: the last Friday of the month', at: 4, active: true,
      updates: [['d', 'Six people came in October. Soup and bread.'], ['c', 'Two dinners in a row now. A friend offered to host one.']] },
    { on: 'Write a book about belonging at work', title: 'Join a weekly writing group', at: 5, active: false,
      updates: [['c', 'The group meets when she has evening interviews. Writing on Sunday mornings instead.']] },
    { on: 'relationships', title: 'Lunch with someone outside HR every week', at: 2, active: true, updates: [['c', 'Lunches with finance and maintenance. Both asked to do it again.']] },
  ],
  hana: [
    { on: 'Take a real two-week vacation', title: 'Pick the dates and tell the team early', at: 3, active: true, same: 'Request two weeks off and put them on the team calendar',
      updates: [['c', 'Dates picked for late spring.'], ['d', 'Told the team. Someone already offered to cover.']] },
    { on: 'Paint again — one canvas a month', title: 'Paint on Sunday mornings', at: 4, active: true, same: 'Paint on the first Sunday of the month', updates: [['c', 'Three Sundays in a row.'], ['c', 'Finished the harbor canvas.']] },
    { on: 'Paint again — one canvas a month', title: 'Take an evening watercolor class', at: 6, active: false, updates: [['c', 'The class clashes with closing shifts. Sundays work better.']] },
    { on: 'energy', title: 'Leave the office by six two days a week', at: 2, active: true, updates: [] },
  ],
  lena: [
    { on: 'Pass the bookkeeping certification', title: 'Study Tuesday and Thursday evenings', at: 2, active: true, same: 'Block two study hours on Tuesday and Thursday', updates: [['c', 'Both evenings this week, on time.']] },
    { on: 'Swim twice a week', title: 'Swim before work instead of after', at: 2, active: true, updates: [['d', 'Mornings are quieter at the pool.']] },
    { on: 'Start a small bakery', title: 'Sell buns at the Saturday market', at: 3, active: false, updates: [['c', 'Not this year. Baking for friends first.']] },
  ],
  marcus: [
    { on: 'Earn my HVAC certification', title: 'Practice tests on lunch breaks', at: 3, active: true, same: 'Take a full EPA 608 practice test', updates: [['c', 'Doing one a day. Scores climbing.'], ['d', 'Got 85% on the refrigerant section.']] },
    { on: 'Take the kids camping every month', title: 'Borrow a bigger tent from his brother', at: 4, active: false, updates: [['c', 'Bought a used one instead.']] },
    { on: 'Buy a home for my family', title: 'Automatic transfer to the down-payment fund', at: 5, active: true, same: 'Automate a monthly transfer to the down-payment fund', updates: [['c', 'Set up for the 1st of each month.'], ['c', 'Three months in without touching it.']] },
    { on: 'commitment', title: 'Name one thing each week that kept him going', at: 2, active: true, updates: [] },
  ],
  owen: [
    { on: 'Write and perform a set of original songs', title: 'Play one song at the open mic', at: 3, active: true, same: 'Book a slot at the Tuesday open mic', updates: [['c', 'Signed up for the 14th.'], ['d', 'Played it. Hands shook, but people clapped.']] },
    { on: 'Rebuild a weekly rhythm with my dad', title: 'Sunday call at five', at: 4, active: true, same: 'Put the Sunday call on both our calendars', updates: [['c', 'Three Sundays in a row.']] },
    { on: 'Live by the sea for a year', title: 'Ask about working remotely for a season', at: 5, active: false, updates: [['c', 'Not possible in this role. Keeping the dream for later.']] },
  ],
  sam: [
    { on: 'Build a preventive maintenance program', title: 'Pilot the checklist at one site', at: 4, active: true, same: 'Pilot the checklist at one site for a month', updates: [['c', 'Started at Oakwood.'], ['c', 'Fewer emergency calls in the first month.']] },
    { on: 'Walk 10,000 steps a day', title: 'Walk between buildings instead of driving', at: 3, active: true, same: 'Walk the sites instead of driving between buildings', updates: [['d', 'Six days over 10,000 this week.']] },
    { on: 'Restore a 1968 Mustang with my daughter', title: 'Rent a garage bay for the winter', at: 5, active: false, updates: [['c', 'Too far from home. Clearing out his own garage instead.']] },
  ],
  tamsin: [
    { on: 'Get promoted to Assistant Property Manager', title: 'Shadow month-end reporting', at: 3, active: true, same: 'Shadow the APM on month-end reporting', updates: [['c', 'Sat in on October’s close.']] },
    { on: 'Learn to cook ten family recipes', title: 'Cook with Abuela on Sundays', at: 4, active: true, same: 'Call Abuela and write down the arroz con pollo recipe', updates: [['d', 'Arroz con pollo, written down at last.']] },
    { on: 'Own a small café', title: 'Work a weekend shift at a café to see the inside', at: 5, active: false, updates: [] },
  ],
  theo: [
    { on: 'Earn the Network+ certification', title: 'One practice lab each weekend', at: 3, active: true, same: 'Do one practice lab each weekend', updates: [['c', 'Two labs done. Subnetting finally makes sense.']] },
    { on: 'Climb outdoors once a month', title: 'Join the Saturday outdoor meetup', at: 4, active: true, same: 'Join the Saturday outdoor meetup', updates: [['d', 'First outdoor climb with the group.']] },
    { on: 'Sail across the Baltic', title: 'Crew for a local regatta', at: 5, active: false, updates: [['c', 'The season ended before he could sign up. Next spring.']] },
  ],
  victor: [
    { on: 'Get my commercial driver’s license', title: 'Schedule the permit test', at: 3, active: true, same: 'Schedule the permit test', updates: [['c', 'Booked for the end of the month.']] },
    { on: 'Coach my son’s soccer team', title: 'Plan three drills before each practice', at: 4, active: true, same: 'Plan three drills for the next practice', updates: [['c', 'The kids liked the passing drill.'], ['d', 'Ran practice on my own.']] },
    { on: 'Pay off the truck', title: 'Refinance the truck loan', at: 5, active: false, updates: [['c', 'The rate wasn’t better. Paying extra each month instead.']] },
  ],
};

function seedJourneys(db: DB, dreamers: { key: string; userId: number; dreamerId: number }[]): void {
  const jr = mulberry32(27182818);
  // Two draws per id, so its value has finer grain than the other streams' single-draw ids and never meets one of them.
  const fine = () => (jr() + jr() / 2 ** 32) % 1;
  const insItem = db.prepare(
    `INSERT INTO actions (id, dreamer_id, title, details, status, dream_id, category, is_private, created_by, session_id, created_at, completed_at, archived_at, updated_at)
     VALUES (?, ?, ?, '', ?, ?, ?, 0, ?, ?, ?, NULL, ?, ?)`,
  );
  const insUpdate = db.prepare(`INSERT INTO action_updates (id, action_id, body, created_by, session_id, occurred_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  const minutesAfter = (iso: string, min: number) => new Date(Date.parse(iso) + min * MINUTE).toISOString();
  for (const who of dreamers) {
    const specs = JOURNEYS[who.key];
    if (!specs) continue;
    const sessions = db.prepare(`SELECT id, coach_user_id, occurred_at FROM coaching_sessions WHERE dreamer_id = ? AND status = 'completed' ORDER BY occurred_at, id`)
      .all(who.dreamerId) as { id: number; coach_user_id: number; occurred_at: string }[];
    if (!sessions.length) continue;
    for (const j of specs) {
      const dream = isCareCategory(j.on) || j.on === 'commitment' || j.on === 'satisfaction' ? null
        : (db.prepare('SELECT id FROM dreams WHERE dreamer_id = ? AND title = ? AND is_private = 0').get(who.dreamerId, j.on) as { id: number } | undefined)?.id;
      if (dream === undefined) continue;
      // The same intention item, when the seed above already made it on this dream (shared): the journey goes under it.
      const existing = j.same && dream != null
        ? db.prepare(`SELECT id, status, created_at FROM actions WHERE dreamer_id = ? AND dream_id = ? AND title = ? AND is_private = 0`).get(who.dreamerId, dream, j.same) as { id: number; status: string; created_at: string } | undefined
        : undefined;
      let named = Math.max(0, sessions.length - Math.min(j.at, sessions.length));
      if (existing) {
        // Updates come after the item was named: from the last session before it, at the earliest.
        const before = sessions.reduce((k, x, i) => (x.occurred_at <= existing.created_at ? i : k), 0);
        named = Math.max(named, before);
      }
      const s0 = sessions[named]!;
      const createdAt = existing ? existing.created_at : minutesAfter(s0.occurred_at, 25 + Math.floor(jr() * 20));
      const id = existing ? existing.id : randomId(fine);
      let updatedAt = createdAt;
      let at = named;
      const rows: [string, number, number | null, string][] = [];
      for (const [by, text] of j.updates) {
        if (by === 'c') {
          at = Math.min(at + 1, sessions.length - 1);
          const s = sessions[at]!;
          rows.push([text, s.coach_user_id, s.id, minutesAfter(s.occurred_at, 10 + Math.floor(jr() * 30))]);
        } else {
          // Between this session and the next one (or before today): the dreamer's own word, from their dream page.
          const from = Date.parse(sessions[at]!.occurred_at);
          const to = at + 1 < sessions.length ? Date.parse(sessions[at + 1]!.occurred_at) : NOW.getTime();
          const t = new Date(from + (0.3 + jr() * 0.4) * (to - from));
          t.setUTCHours(18 + Math.floor(jr() * 4), Math.floor(jr() * 60));
          if (t.getTime() > Math.min(to, NOW.getTime()) - HOUR) t.setTime(Math.min(to, NOW.getTime()) - 3 * HOUR);
          rows.push([text, who.userId, null, t.toISOString()]);
        }
      }
      const last = rows.reduce((m, r) => (r[3] > m ? r[3] : m), createdAt);
      if (!existing) {
        insItem.run(id, who.dreamerId, j.title, j.active ? 'active' : 'archived', dream, dream == null ? j.on : null, s0.coach_user_id, s0.id, createdAt, j.active ? null : last, createdAt);
      } else if (!j.active && existing.status === 'active') {
        db.prepare(`UPDATE actions SET status = 'archived', archived_at = ? WHERE id = ?`).run(last, id);
      }
      for (const [text, by, sid, when] of rows) {
        if (when <= createdAt) continue;
        insUpdate.run(randomId(fine), id, text, by, sid, when, when, when);
        if (when > updatedAt) updatedAt = when;
      }
      db.prepare('UPDATE actions SET updated_at = MAX(updated_at, ?) WHERE id = ?').run(updatedAt, id);
    }
  }
  // Each dreamer's intention items in the order they were named (the order a new one takes its place after).
  const order = db.prepare('UPDATE actions SET sort_order = ? WHERE id = ?');
  for (const who of dreamers) {
    const ids = db.prepare('SELECT id FROM actions WHERE dreamer_id = ? ORDER BY created_at, id').all(who.dreamerId) as { id: number }[];
    ids.forEach((r, i) => order.run(i + 1, r.id));
  }
}

export function resetAndSeed(db: DB): SeedSummary {
  rnd = mulberry32(20260216);
  idRnd = mulberry32(48151623);
  wordsRnd = mulberry32(31415926);
  clearDemoData(db);
  const hash = hashPassword(DEMO_PASSWORD);
  const seed = db.transaction(() => {
    const programStart = monthStartUTC(8);
    const programEnd = addDays(new Date(Date.UTC(programStart.getUTCFullYear(), programStart.getUTCMonth() + 10, 1)), -1);
    const programId = Number(
      db
        .prepare('INSERT INTO programs (name, description, slot_labels, slot_guidance, starts_on, ends_on, is_demo) VALUES (?, ?, ?, ?, ?, ?, 1)')
        .run(
          `Employee Dream Series ${programStart.getUTCFullYear()}`,
          'A ten-month Dream Coaching program for employees: monthly one-on-ones, a Dream Journal with a few focus dreams, and the CARE framework.',
          JSON.stringify(['6–12 month dream', 'Program dream', '3–5 year dream', 'Lifetime dream']),
          JSON.stringify([
            'A dream you hope to accomplish in roughly 6–12 months.',
            'A dream you intend to live out during the 10-month program.',
            'A larger dream on a 3–5 year horizon.',
            'A significant lifetime dream.',
          ]),
          isoDate(programStart),
          isoDate(programEnd),
        ).lastInsertRowid,
    );

    const directorId = insertUser(db, DIRECTOR, 'director', hash);
    // The sample Director also runs the sample platform, so the demo shows both views.
    db.prepare(`UPDATE users SET views = '["director","admin"]' WHERE id = ?`).run(directorId);
    const coachIds = new Map<string, number>();
    coachIds.set(DIRECTOR.email, directorId);
    for (const c of COACHES) coachIds.set(c.email, insertUser(db, c, 'coach', hash));

    const counts: SeedSummary = { users: 1 + COACHES.length, dreamers: 0, dreams: 0, sessions: 0, ratings: 0, progress: 0, journal: 0, actions: 0, checkIns: 0, private: 0 };

    // Rows a dreamer can make private get random ids (DECISIONS #23); use them with insert().
    const insRating = db.prepare(
      `INSERT INTO ratings (id, dreamer_id, category, value, occurred_at, source, session_id, check_in_id, recorded_by, is_private, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insProgress = db.prepare(
      `INSERT INTO dream_progress (id, dreamer_id, dream_id, value, occurred_at, source, session_id, check_in_id, recorded_by, is_private, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insJournal = db.prepare(
      `INSERT INTO journal_entries (id, dreamer_id, body, occurred_at, is_private, source, session_id, check_in_id, rating_id, progress_id, dream_id, category, author_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insAction = db.prepare(
      `INSERT INTO actions (id, dreamer_id, title, details, status, dream_id, category, is_private, created_by, session_id, created_at, completed_at, archived_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insCheckIn = db.prepare('INSERT INTO check_ins (id, dreamer_id, occurred_at, created_by, created_at) VALUES (?, ?, ?, ?, ?)');

    const coachCalendars = new Map<number, [number, number][]>(); // booked [start, end] per coach
    const seeded: { key: string; userId: number; dreamerId: number; joined: Date }[] = []; // for the Dream Journal pass
    const yearMonth = (d: Date) => d.toISOString().slice(0, 7);
    const monthsAhead = (n: number) => yearMonth(new Date(Date.UTC(NOW.getUTCFullYear(), NOW.getUTCMonth() + n, 1)));

    for (const spec of DREAMERS) {
      const userId = insertUser(db, { name: spec.name, email: spec.email }, 'dreamer', hash);
      counts.users++;
      const coachUserId = coachIds.get(spec.coach)!;
      const joined = monthStartUTC(spec.joinedMonthsAgo);
      const dreamerId = Number(
        db
          .prepare('INSERT INTO dreamers (user_id, coach_user_id, program_id, status, joined_on, about) VALUES (?, ?, ?, ?, ?, ?)')
          .run(userId, coachUserId, programId, spec.status ?? 'active', isoDate(addDays(joined, 2)), spec.about).lastInsertRowid,
      );
      counts.dreamers++;
      const dreamIds: number[] = [];
      const key = spec.email.split('@')[0]!;
      seeded.push({ key, userId, dreamerId, joined });
      // The four dreams of the programme are the dreamer's focus dreams (the most there can be): one with a month
      // about seven months out, one "During the program", one 3–5 years away and one for a lifetime. Every list shows
      // them shortest term first, so the program dream leads.
      spec.dreams.forEach((d, i) => {
        const r = db
          .prepare(
            `INSERT INTO dreams (dreamer_id, title, description, horizon, target_month, life_area, status, is_focus, is_private, sort_order, created_by, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, 'active', 1, 0, ?, NULL, ?, ?)`,
          )
          .run(dreamerId, d.title, d.description, i === 1 ? 'during_program' : i === 2 ? 'years_3_5' : i === 3 ? 'years_5_plus' : null, i === 0 ? monthsAhead(7) : null, FOCUS_AREAS[key]?.[i] ?? null, i + 1, at(addDays(joined, 3)), at(addDays(joined, 3)));
        dreamIds.push(Number(r.lastInsertRowid));
        counts.dreams++;
      });

      // ---- plan the monthly sessions (dates and values) before writing anything ----
      const sessionMonths: number[] = [];
      for (let m = spec.joinedMonthsAgo; m >= 0; m--) {
        if (spec.missedMonths?.includes(m)) continue;
        sessionMonths.push(m);
      }
      const calendar = coachCalendars.get(coachUserId) ?? [];
      coachCalendars.set(coachUserId, calendar);
      const plan: PlannedSession[] = [];
      const planSession = (m: number, upcoming: boolean): PlannedSession => {
        const prev = plan[plan.length - 1];
        const monthStart = monthStartUTC(m);
        // session day: a weekday from the 3rd to the 20th, starting 9:00–15:45 Eastern for 15–30 minutes, clear of
        // the coach's other sessions
        let date: number, start: number, end: number;
        do {
          date = Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth(), 3 + Math.floor(rand() * 17));
          start = unwall(date + (9 + Math.floor(rand() * 7)) * HOUR + pick([0, 15, 30, 45]) * MINUTE);
          end = start + (15 + Math.floor(rand() * 15)) * 60000;
        } while (!WEEKDAYS.includes(new Date(date).getUTCDay()) || calendar.some(([a, b]) => start < b + 15 * 60000 && a < end + 15 * 60000));
        // in the current month only if that day has already passed
        const held = !upcoming && date <= NOW.getTime() - DAY;
        if (held) calendar.push([start, end]);
        const progressT = Math.min(1, (spec.joinedMonthsAgo - m) / Math.max(1, spec.joinedMonthsAgo)); // 0..1

        // Ratings walk toward the dreamer's trend, at most two points a month and never straight back by more than a
        // point after a move, so a change the notes describe is one that holds.
        const walk = (cat: RatingCategory, [s, e]: [number, number], wobble: number): number => {
          const target = s + (e - s) * progressT;
          const was = prev?.ratings[cat];
          if (was == null) return Math.round(target + jitter(wobble));
          const lastStep = was - (plan[plan.length - 2]?.ratings[cat] ?? was);
          let step = clamp(Math.round((target - was) * 0.6 + (rand() * 2 - 1) * wobble), -2, 2);
          if (lastStep * step < 0) step = Math.sign(step);
          return was + step;
        };
        const ratings = {} as Record<RatingCategory, number>;
        for (const cat of CARE_CATEGORIES) {
          let v = walk(cat, spec.care[cat], 1);
          // Darnell's energy story: a dip two months ago, back to 8 by the next session.
          if (spec.email === 'darnell@dreamcoach.demo' && cat === 'energy' && m === 2) v = 4;
          if (spec.email === 'darnell@dreamcoach.demo' && cat === 'energy' && m === 1) v = 8;
          // Now and then a coach and dreamer settle between two numbers (no draw, so the rest of the demo stays put).
          if (cat === 'contribution' && m % 3 === 1 && Number.isInteger(v)) v -= 0.5;
          ratings[cat] = clamp(v, 1, 10);
        }
        ratings.commitment = clamp(walk('commitment', spec.commitment, 0.6), 1, 10);
        ratings.satisfaction = clamp(walk('satisfaction', spec.satisfaction, 0.6), 1, 10);

        // Dream progress: catches up with the planned path at each dream's own pace, never sliding back
        // except for the odd honest dip (never two in a row).
        const progress = spec.dreams.map((d, i) => {
          const pace = DREAM_PACE[i]!;
          const was = prev?.progress[i];
          const dipped = was != null && was < (plan[plan.length - 2]?.progress[i] ?? 0);
          let v: number;
          if (was == null) v = d.start;
          else if (!dipped && chance(pace.dip)) v = was - (2 + Math.floor(rand() * 3));
          else if (chance(pace.move)) v = Math.max(was, Math.min(was + pace.step, half(d.start + (d.end - d.start) * progressT + jitter(pace.wobble))));
          else v = was;
          if (d.end >= 100 && progressT >= 0.85) v = 100;
          return clamp(v, 0, 100);
        });
        // The month a dream is achieved is never one in which commitment or satisfaction fall.
        if (prev && progress.some((v, i) => v >= 100 && prev.progress[i]! < 100)) {
          ratings.commitment = Math.max(ratings.commitment, prev.ratings.commitment);
          ratings.satisfaction = Math.max(ratings.satisfaction, prev.ratings.satisfaction);
        }
        // Follow Through (DECISIONS #185) sits a little under commitment and climbs with the months in the program. It
        // draws nothing from the shared stream, so every other number in the demo stays where it was.
        ratings.follow_through = clamp(half(ratings.commitment - 1.5 + progressT + ((m % 3) - 1) * 0.5), 1, 10);
        return { m, start, end, held, ratings, progress };
      };
      for (const m of sessionMonths) {
        plan.push(planSession(m, false));
        if (!plan[plan.length - 1]!.held) break; // this month's session has not happened yet
      }
      // After the latest session, self activity leans toward where next month's session would land.
      const latest = plan[plan.length - 1]!;
      if (latest.held) plan.push(planSession(latest.m - 1, true));
      // A planned value on the way from session k to the next one, for the self activity in between.
      const along = (k: number, t: number, read: (s: PlannedSession) => number): number => {
        const a = plan[k]!;
        const b = plan[k + 1];
        if (!b) return read(a);
        const until = b.held ? b.start : Math.max(b.start, NOW.getTime());
        return lerp(read(a), read(b), clamp((t - a.end) / (until - a.end), 0, 1));
      };

      // ---- monthly sessions ----
      const lastProgress = [...plan[0]!.progress]; // latest recorded value per dream, session or self
      const lastProgressAt = spec.dreams.map(() => plan[0]!.start); // and when it was recorded
      const dreamActionIdx = spec.dreams.map(() => 0);
      const openActions: { id: number; createdAt: string; dream: number | null; title: string }[] = [];
      // Completed dream steps (when chosen and when done), so the focus never asks for a first step twice, a progress
      // note can name the step just finished (each step once), and words that presuppose a step wait for it.
      const stepsDone: { dream: number; chosen: number; at: number; title: string; told?: boolean }[] = [];
      const stepDoneAt = (di: number, title: string) => stepsDone.find((s) => s.dream === di && s.title === title)?.at ?? Infinity;
      /** Whether words about dream `di` may be written at `t`: the step they presuppose, if any, is done by then. */
      const wordsFit = (di: number, w: DreamWords, t: number) => { const step = wordsNeeds(w); return step == null || stepDoneAt(di, step) <= t; };
      const example = PRIVACY_EXAMPLES[spec.email];
      const used = new Set<string>(example?.rulesOut); // texts and titles this dreamer already has, or must not get
      // Steps go to the dreams that have moved furthest ahead of the steps already chosen for them, so a dream's
      // progress is backed by steps taken along the way.
      const stepWeight = (i: number, progress: number) => {
        const d = spec.dreams[i]!;
        const due = d.actions.length * clamp((progress - d.start) / Math.max(1, d.end - d.start), 0, 1);
        return Math.max(0.2, due + 0.5 - dreamActionIdx[i]!);
      };
      const hasSteps = (i: number, progress: number) => dreamActionIdx[i]! < spec.dreams[i]!.actions.length && progress < 100;
      /**
       * The dreamer's words on a progress value recorded at `t`, `rise` points from the dream's last entry: the step
       * they finished since that entry (in a line of their own for it, if they have one), else a line of their own
       * whose step, if it needs one, is done by then.
       */
      const progressWords = (di: number, since: number, t: number, rise: number): string | null => {
        const lines = spec.dreams[di]!.notes;
        const step = stepsDone.find((s) => s.dream === di && !s.told && s.at > since && s.at <= t);
        if (step) {
          step.told = true;
          const own = pickUnused(lines.filter((w) => wordsNeeds(w) === step.title).map(wordsText), used, wordsRand);
          const done: StepFacts = { rise, took: step.at - step.chosen, more: openActions.some((a) => a.dream === di) };
          return own ?? pick(STEP_NOTES.filter((n) => n.fits?.(done) ?? true), wordsRand).say(step.title);
        }
        return pickUnused(lines.filter((w) => wordsFit(di, w, t)).map(wordsText), used, wordsRand);
      };
      // Reflections written about a particular dream, spread across the months (an engaged dreamer writes them).
      const dreamReflections = spec.engagement === 'light' ? [] : spec.dreams.flatMap((d, i) => (d.reflection ? [{ dream: i, words: d.reflection }] : []));
      const heldCount = plan.filter((s) => s.held).length;
      const reflectionDue = dreamReflections.map((_, r) => Math.floor(((r + 0.5) * heldCount) / dreamReflections.length));

      for (let k = 0; k < plan.length && plan[k]!.held; k++) {
        const p = plan[k]!;
        const prev = plan[k - 1];
        const next = plan[k + 1];
        const occurredAt = new Date(p.start).toISOString();
        const completedAt = new Date(p.end).toISOString();
        // Actions are ticked off or set aside in the review step, after the ratings and dream progress.
        const reviewAt = new Date(p.start + Math.round(((p.end - p.start) * (0.4 + rand() * 0.3)) / MINUTE) * MINUTE).toISOString();

        const sessionId = Number(
          db
            .prepare(`INSERT INTO coaching_sessions (dreamer_id, coach_user_id, status, occurred_at, completed_at, notes, focus, actions_reviewed, created_at, updated_at) VALUES (?, ?, 'completed', ?, ?, '', '', 1, ?, ?)`)
            .run(dreamerId, coachUserId, occurredAt, completedAt, occurredAt, completedAt).lastInsertRowid,
        );
        counts.sessions++;
        for (const [cat, v] of Object.entries(p.ratings) as [RatingCategory, number][]) {
          insert(insRating, dreamerId, cat, v, occurredAt, 'session', sessionId, null, coachUserId, 0, occurredAt, completedAt);
          counts.ratings++;
        }
        const sinceLast = [...lastProgressAt]; // for the dreamer's notes on these values, below
        const lastValue = [...lastProgress];
        const progressIds = p.progress.map((v, i) => {
          const id = insert(insProgress, dreamerId, dreamIds[i], v, occurredAt, 'session', sessionId, null, coachUserId, 0, occurredAt, completedAt);
          counts.progress++;
          lastProgress[i] = v;
          lastProgressAt[i] = p.start;
          if (v >= 100) db.prepare('UPDATE dreams SET achieved_at = COALESCE(achieved_at, ?) WHERE id = ?').run(occurredAt, dreamIds[i]);
          return id;
        });

        // Coach notes: an opener that fits the session, the CARE moves, and a dream achieved or the dream that moved most.
        const achieved = prev ? p.progress.findIndex((v, i) => v >= 100 && prev.progress[i]! < 100) : -1;
        const moved = prev ? p.progress.map((v, i) => ({ i, v, by: v - prev.progress[i]! })).filter((d) => d.i !== achieved).sort((a, b) => b.by - a.by)[0] : undefined;
        const careShift = prev ? CARE_CATEGORIES.reduce((n, c) => n + p.ratings[c] - prev.ratings[c], 0) / CARE_CATEGORIES.length : 0;
        const mood: Mood = !prev ? 'first' : achieved >= 0 ? 'up' : p.ratings.energy <= 4 ? 'tired' : careShift >= 0.75 ? 'up' : careShift <= -0.75 ? 'down' : 'steady';
        // A month in which a dream took a big step is never called a quiet one.
        const openers = (m: Mood) => OPENERS[m].filter((o) => !((moved?.by ?? 0) >= 8 && QUIET_MONTH.test(o)));
        const lines: string[] = [pickFresh(used, openers(mood), openers(NEAR_MOOD[mood]))];
        for (const cat of CARE_CATEGORIES) {
          const v = p.ratings[cat];
          const was = prev?.ratings[cat];
          if (was == null || Math.abs(v - was) < 2) continue;
          const moves = CARE_MOVES[cat][v > was ? (v >= 7 ? 'upHigh' : 'up') : v <= 4 ? 'downLow' : 'down'];
          lines.push(`${cat[0]!.toUpperCase()}${cat.slice(1)} ${v > was ? 'up' : 'down'} to ${v} (from ${was}) — ${pickFresh(used, moves)}`);
        }
        if (achieved >= 0) lines.push(`“${spec.dreams[achieved]!.title}” reached 100% — a dream achieved. We took time to celebrate before looking ahead.`);
        if (moved && moved.by >= 3) lines.push(`Most movement on “${spec.dreams[moved.i]!.title}” — up ${moved.by} points to ${moved.v}%.`);

        // Review previous actions: some were done in between (at a waking hour) or are ticked off now; some set aside.
        for (const a of [...openActions]) {
          const roll = rand();
          if (roll < 0.55) {
            // It was still open at the last review, so it was done after that session (and after it was added).
            const due = Math.max(Date.parse(a.createdAt), prev?.end ?? 0) + (3 + rand() * 25) * DAY;
            const between = due < p.start - HOUR ? timeBetween(due - 12 * HOUR, Math.min(due + 12 * HOUR, p.start - HOUR)) : null;
            const doneAt = between != null ? new Date(between).toISOString() : reviewAt;
            db.prepare(`UPDATE actions SET status = 'completed', completed_at = ?, updated_at = ? WHERE id = ?`).run(doneAt, doneAt, a.id);
            if (a.dream != null) stepsDone.push({ dream: a.dream, chosen: Date.parse(a.createdAt), at: Date.parse(doneAt), title: a.title });
            openActions.splice(openActions.indexOf(a), 1);
          } else if (roll < 0.7) {
            db.prepare(`UPDATE actions SET status = 'archived', archived_at = ?, updated_at = ? WHERE id = ?`).run(reviewAt, reviewAt, a.id);
            openActions.splice(openActions.indexOf(a), 1);
          }
        }

        // New actions chosen in this session (1–3), tied to dreams or CARE. A CARE area that slipped two points
        // or sits at 4 or below becomes the focus, and the first action is a habit for it. Other habits go to the
        // lowest areas that did not just rise, and a dream already achieved gets no new steps.
        const drop = (c: CareCategory) => (prev ? prev.ratings[c] - p.ratings[c] : 0);
        const slipped = CARE_CATEGORIES.filter((c) => drop(c) >= 2 || p.ratings[c] <= 4).sort((a, b) => drop(b) - drop(a) || p.ratings[a] - p.ratings[b])[0];
        const calm = CARE_CATEGORIES.filter((c) => drop(c) > -2).sort((a, b) => p.ratings[a] - p.ratings[b]); // lowest first
        const hasHabits = (c: CareCategory) => CARE_ACTIONS[c].some((t) => !used.has(t));
        const nActions = 1 + Math.floor(rand() * 3);
        const chosen: string[] = [];
        // Chosen near the end of the session, a few seconds apart, in the order the notes list them.
        const chosenAt = () => new Date(p.end - 2 * MINUTE + chosen.length * 15_000).toISOString();
        let focusDream: number | null = null;
        let focusCare: CareCategory | null = slipped ?? null;
        for (let n = 0; n < nActions; n++) {
          const forSlipped = n === 0 && !!slipped && hasHabits(slipped);
          const areas = forSlipped ? [slipped] : calm.filter(hasHabits).slice(0, 2);
          const dreams = [0, 1, 2, 3].filter((i) => hasSteps(i, p.progress[i]!));
          if (!forSlipped && dreams.length && (chance(0.7) || !areas.length)) {
            const di = pickWeighted(dreams, (i) => stepWeight(i, p.progress[i]!));
            const title = spec.dreams[di]!.actions[dreamActionIdx[di]!]!;
            dreamActionIdx[di]!++;
            const createdAt = chosenAt();
            const id = insert(insAction, dreamerId, title, '', 'active', dreamIds[di], null, 0, coachUserId, sessionId, createdAt, null, null, createdAt);
            openActions.push({ id, createdAt, dream: di, title });
            chosen.push(title);
            counts.actions++;
            focusDream ??= di;
            continue;
          }
          if (!areas.length) break; // nothing left to choose from
          const cat = pick(areas);
          const title = pickUnused(CARE_ACTIONS[cat], used)!;
          const createdAt = chosenAt();
          const id = insert(insAction, dreamerId, title, '', 'active', null, cat, 0, coachUserId, sessionId, createdAt, null, null, createdAt);
          openActions.push({ id, createdAt, dream: null, title });
          chosen.push(title);
          counts.actions++;
          if (focusDream == null) focusCare ??= cat;
        }
        // Focus: a dream just achieved, the slipped area, the dream the new steps serve, or the lowest calm area.
        const dreamFocus = (di: number): string | null => {
          const v = p.progress[di]!;
          const begun = stepsDone.some((s) => s.dream === di && s.at <= p.end);
          const stage = v >= 65 ? DREAM_FOCUS.late : v >= 15 ? DREAM_FOCUS.middle : begun ? DREAM_FOCUS.early : DREAM_FOCUS.start;
          return pickUnused(stage.map((phrase) => `${spec.dreams[di]!.title} — ${phrase}`), used);
        };
        const careFocus = (cat: CareCategory) => pickFresh(used, CARE_FOCUS[cat], ...(cat === slipped ? [] : calm.filter((c) => c !== cat).map((c) => CARE_FOCUS[c])));
        const focus = achieved >= 0
          ? `${spec.dreams[achieved]!.title} — ${pick(DREAM_FOCUS.done)}`
          : (focusDream != null && !slipped ? dreamFocus(focusDream) : null) ?? careFocus(focusCare ?? calm[0] ?? CARE_CATEGORIES[0]);
        if (chosen.length) lines.push(`Intention items named: ${chosen.join('; ')}.`);
        lines.push(`Commitment ${p.ratings.commitment}, satisfaction ${p.ratings.satisfaction}.`);
        db.prepare('UPDATE coaching_sessions SET notes = ?, focus = ? WHERE id = ?').run(lines.join('\n'), focus, sessionId);

        // Afterwards the dreamer adds their own words to some of the dream values recorded in the session (DECISIONS
        // #2): the dream they just achieved, or ones that moved or saw a step finished since their last entry. Dated
        // when written — that evening or in the next few days — the note keeps the session's date as its own.
        const noteBy = Math.min(p.end + 3 * DAY, (next?.held ? next.start : NOW.getTime()) - HOUR);
        const noteChance = spec.engagement === 'high' ? 0.5 : spec.engagement === 'moderate' ? 0.3 : 0;
        let notesWritten = 0;
        for (let i = 0; i < spec.dreams.length && noteChance > 0 && notesWritten < 2; i++) {
          const isAchieved = i === achieved;
          const stepped = stepsDone.some((st) => st.dream === i && !st.told && st.at > sinceLast[i]! && st.at <= p.end);
          const rise = prev ? p.progress[i]! - prev.progress[i]! : 0;
          if (!isAchieved && rise < 3 && !stepped) continue;
          // A finished step or a big jump is what a dreamer most often puts into words.
          if (!isAchieved && !chance(stepped || rise >= 10 ? 0.8 : noteChance, wordsRand)) continue;
          const writtenAt = timeBetween(p.end + HOUR, noteBy, undefined, wordsRand);
          const body = (isAchieved ? spec.dreams[i]!.achieved : null) ?? progressWords(i, sinceLast[i]!, p.end, p.progress[i]! - lastValue[i]!);
          if (writtenAt == null || !body) continue;
          const written = new Date(writtenAt).toISOString();
          insert(insJournal, dreamerId, body, occurredAt, 0, 'session', sessionId, null, null, progressIds[i], dreamIds[i], null, userId, written, written);
          counts.journal++;
          notesWritten++;
        }

        // ---- between-session self activity: until the next session (or now), tailing off 20 days into next month ----
        const windowStart = p.end;
        const windowEnd = Math.min(next?.held ? next.start : NOW.getTime(), monthStartUTC(p.m - 1).getTime() + 20 * DAY) - HOUR;
        const span = windowEnd - windowStart;
        // Check-ins spread through the window (weekly for the most engaged), each a day clear of either session.
        const perMonth = spec.engagement === 'high' ? 4 : spec.engagement === 'moderate' ? 1.5 : 0.3;
        let nCheckIns = span > 2 * DAY ? Math.floor((perMonth * span) / (30 * DAY) + rand()) : 0;
        const story = spec.email === 'darnell@dreamcoach.demo' && p.m === 2;
        if (story) nCheckIns = Math.max(nCheckIns, 2);
        for (let idx = 0; idx < nCheckIns; idx++) {
          const t = windowStart + DAY + (span - 2 * DAY) * ((idx + 0.2 + rand() * 0.6) / nCheckIns);
          const when = at(zoneDate(t), 8 + Math.floor(rand() * 14), pick([0, 10, 20, 30, 40, 50]));
          const tWhen = new Date(when).getTime();
          const ciId = insert(insCheckIn, dreamerId, when, userId, when);
          counts.checkIns++;
          // Which categories? 1–3 CARE areas, and now and then Commitment or Satisfaction for the more engaged.
          let cats: RatingCategory[] = CARE_CATEGORIES.filter(() => chance(0.45));
          if (!cats.length) cats = [pick(CARE_CATEGORIES)];
          if (spec.engagement !== 'light' && chance(0.25)) cats.push(pick(SELF_PROGRAM));
          // Darnell's story: Energy 4 in the first check-in after August's session, 8 by the last one.
          let scripted: { cat: RatingCategory; value: number; note: string } | null = null;
          if (story && idx === 0) scripted = { cat: 'energy', value: 4, note: ENERGY_STORY.low };
          if (story && idx === nCheckIns - 1) scripted = { cat: 'energy', value: 8, note: ENERGY_STORY.high };
          if (scripted) cats = [scripted.cat, ...cats.filter((c) => c !== scripted!.cat)].slice(0, 2);
          else if (story && !cats.includes('energy')) cats = ['energy', ...cats]; // …and on its way up in between
          const values: number[] = [];
          for (const cat of cats) {
            // Self ratings travel from this session's value toward the next one, with the odd one-point wobble.
            let v = clamp(half(along(k, tWhen, (s) => s.ratings[cat])) + (chance(0.2) ? jitter(1) : 0), 1, 10);
            let noteText: string | null = null;
            let ratingPrivate = false;
            let notePrivate = false;
            if (scripted && cat === scripted.cat) { v = scripted.value; noteText = scripted.note; }
            else {
              if (story && cat === 'energy') v = clamp(v, 5, 7);
              const level = v <= 4 ? 'low' : v <= 7 ? 'mid' : 'high';
              ratingPrivate = chance(0.12);
              if (chance(0.6)) {
                const kept = !ratingPrivate && isCareCategory(cat) && chance(0.2) ? pickUnused(PRIVATE_NOTES[cat][level], used) : null;
                noteText = kept ?? pickUnused(NOTES[cat][level].filter((x) => fitsTime(x, tWhen)), used);
                notePrivate = kept != null;
              }
            }
            values.push(v);
            const ratingId = insert(insRating, dreamerId, cat, v, when, 'self', null, ciId, userId, ratingPrivate ? 1 : 0, when, when);
            counts.ratings++;
            if (ratingPrivate) counts.private++;
            if (noteText) {
              insert(insJournal, dreamerId, noteText, when, notePrivate ? 1 : 0, 'self', null, ciId, ratingId, null, null, cat, userId, when, when);
              counts.journal++;
              if (notePrivate) counts.private++;
            }
          }
          // Occasionally a self progress update, for a dream that has moved on since its last entry
          if (chance(0.3)) {
            const movedOn = [0, 1, 1, 2].filter((i) => half(along(k, tWhen, (s) => s.progress[i]!)) > lastProgress[i]!);
            if (movedOn.length) {
              const di = pick(movedOn);
              const v = half(along(k, tWhen, (s) => s.progress[di]!));
              const step = v - lastProgress[di]!;
              const since = lastProgressAt[di]!;
              lastProgress[di] = v;
              lastProgressAt[di] = tWhen;
              const isPriv = chance(0.15);
              const progressId = insert(insProgress, dreamerId, dreamIds[di], v, when, 'self', null, ciId, userId, isPriv ? 1 : 0, when, when);
              counts.progress++;
              if (isPriv) counts.private++;
              // In their own words: the step just finished, a line about this dream, or — once those are used — a general one.
              const note = chance(0.65) ? progressWords(di, since, tWhen, step) ?? pickUnused(step >= 5 ? PROGRESS_NOTES.big : PROGRESS_NOTES.small, used, wordsRand) : null;
              if (note) {
                insert(insJournal, dreamerId, note, when, 0, 'self', null, ciId, null, progressId, dreamIds[di], null, userId, when, when);
                counts.journal++;
              }
              if (v >= 100 && !isPriv) db.prepare('UPDATE dreams SET achieved_at = COALESCE(achieved_at, ?) WHERE id = ?').run(when, dreamIds[di]);
            }
          }
          // Check-in level reflection, in keeping with how the check-in went (the story's last check-in is its good news).
          if (chance(spec.engagement === 'high' ? 0.5 : 0.3)) {
            const priv = chance(0.3);
            const mean = values.reduce((n, x) => n + x, 0) / values.length;
            const level: Level = scripted ? (scripted.value >= 7 ? 'high' : 'low') : mean < 5 ? 'low' : mean >= 7 ? 'high' : 'mid';
            const body = pickUnused((priv ? REFLECTIONS_PRIVATE : REFLECTIONS_SHARED).filter((b) => fitsTime(b, tWhen) && fitsLevel(b, level)), used);
            if (body) {
              insert(insJournal, dreamerId, body, when, priv ? 1 : 0, 'self', null, ciId, null, null, null, null, userId, when, when);
              counts.journal++;
              if (priv) counts.private++;
            }
          }
        }

        // Standalone journal entries & dreamer-created actions in this window, at waking hours
        const nJournal = spec.engagement === 'high' ? 2 : spec.engagement === 'moderate' ? 1 : 0;
        for (let j = 0; j < nJournal && span > 0; j++) {
          const priv = chance(0.35);
          // The reflection banks are about life in general, so they are not tagged to a particular dream. One that
          // names a day or a time of day is only written then.
          const body = pickUnused((priv ? REFLECTIONS_PRIVATE : REFLECTIONS_SHARED).filter((b) => slots(windowStart, windowEnd, textTime(b)).length), used);
          if (!body) continue;
          const when = new Date(timeBetween(windowStart, windowEnd, textTime(body))!).toISOString();
          insert(insJournal, dreamerId, body, when, priv ? 1 : 0, 'self', null, null, null, null, null, null, userId, when, when);
          counts.journal++;
          if (priv) counts.private++;
        }
        // A reflection about one of the dreams, tagged to it, when its turn comes (or at the next window with room),
        // and never before the step it presupposes is done.
        const reflectionFrom = ({ dream, words }: (typeof dreamReflections)[number]) => {
          const step = wordsNeeds(words);
          return Math.max(windowStart, step == null ? -Infinity : stepDoneAt(dream, step) + HOUR);
        };
        const r = dreamReflections.findIndex((x, i) => reflectionDue[i]! <= k && reflectionDue[i]! >= 0 && windowEnd - reflectionFrom(x) > DAY);
        const reflection = dreamReflections[r];
        const reflectionAt = reflection ? timeBetween(reflectionFrom(reflection), windowEnd, textTime(wordsText(reflection.words)), wordsRand) : null;
        if (reflection && reflectionAt != null) {
          const when = new Date(reflectionAt).toISOString();
          insert(insJournal, dreamerId, wordsText(reflection.words), when, 0, 'self', null, null, null, null, dreamIds[reflection.dream], null, userId, when, when);
          counts.journal++;
          reflectionDue[r] = -1;
        }
        const actionAt = spec.engagement !== 'light' && span > 0 && chance(0.6) ? timeBetween(windowStart, windowEnd) : null;
        if (actionAt != null) {
          const when = new Date(actionAt).toISOString();
          const priv = chance(0.35);
          const withSteps = [0, 1, 2, 3].filter((i) => hasSteps(i, lastProgress[i]!));
          const di = withSteps.length ? pickWeighted(withSteps, (i) => stepWeight(i, lastProgress[i]!)) : -1;
          // A private action, the next step of a dream (the further it has moved, the likelier), or — once those run
          // out — a CARE habit.
          let title: string | null;
          let dreamId: number | null = null;
          let category: CareCategory | null = null;
          if (priv) title = pickUnused(PRIVATE_ACTIONS, used);
          else if (di >= 0) { title = spec.dreams[di]!.actions[dreamActionIdx[di]!]!; dreamActionIdx[di]!++; dreamId = dreamIds[di]!; }
          else { const areas = CARE_CATEGORIES.filter(hasHabits); category = areas.length ? pick(areas) : null; title = category && pickUnused(CARE_ACTIONS[category], used); }
          if (title) {
            const due = chance(0.4) ? actionAt + (2 + rand() * 12) * DAY : null;
            const doneAt = due != null && due < NOW.getTime() - HOUR ? timeBetween(due - 12 * HOUR, Math.min(due + 12 * HOUR, NOW.getTime() - HOUR)) : null;
            const doneIso = doneAt != null ? new Date(doneAt).toISOString() : null;
            const id = insert(insAction, dreamerId, title, '', doneIso ? 'completed' : 'active', dreamId, category, priv ? 1 : 0, userId, null, when, doneIso, null, doneIso ?? when);
            // Shared open actions come up for review at the next session; private ones are the dreamer's alone.
            if (!doneIso && !priv) openActions.push({ id, createdAt: when, dream: dreamId == null ? null : di, title });
            if (doneAt != null && dreamId != null) stepsDone.push({ dream: di, chosen: actionAt, at: doneAt, title });
            counts.actions++;
            if (priv) counts.private++;
          }
        }
      }

      // ---- Guaranteed demo privacy examples, personal to each main demo dreamer ----
      if (example) {
        // The last ten days, starting a day after the latest session; if that session was only just held, the ten
        // days before it instead. The action, the reflection and the check-in each take a third, in that order.
        const held = plan.filter((s) => s.held);
        const last = held[held.length - 1]!;
        let from = Math.max(last.end + DAY, NOW.getTime() - 10 * DAY);
        let to = NOW.getTime() - 2 * HOUR;
        if (to - from < 2 * DAY) {
          from = Math.max((held[held.length - 2]?.end ?? 0) + DAY, last.start - 10 * DAY);
          to = last.start - DAY;
        }
        const third = (to - from) / 3;
        const place = (text: string, i: number) =>
          timeBetween(from + i * third, from + (i + 1) * third, textTime(text)) ?? timeBetween(from, to, textTime(text)) ?? timeBetween(from, to) ?? from;
        const whenA = new Date(place(example.action, 0)).toISOString();
        insert(insAction, dreamerId, example.action, example.actionDetails, 'active', null, null, 1, userId, null, whenA, null, null, whenA);
        counts.actions++; counts.private++;
        const whenJ = new Date(place(example.reflection, 1)).toISOString();
        insert(insJournal, dreamerId, example.reflection, whenJ, 1, 'self', null, null, null, null, null, null, userId, whenJ, whenJ);
        counts.journal++; counts.private++;
        const tC = place(`${example.alignmentNote} ${example.energyNote}`, 2);
        const whenC = new Date(tC).toISOString();
        const ciId = insert(insCheckIn, dreamerId, whenC, userId, whenC);
        counts.checkIns++;
        // Values sit on the dreamer's path at that moment; the private Alignment rating is an honest dip below it.
        let k = 0;
        while (plan[k + 1]?.held && plan[k + 1]!.start <= tC) k++;
        // Private Alignment rating with a note.
        const privateId = insert(insRating, dreamerId, 'alignment', clamp(Math.round(along(k, tC, (s) => s.ratings.alignment)) - 2, 1, 10), whenC, 'self', null, ciId, userId, 1, whenC, whenC);
        insert(insJournal, dreamerId, example.alignmentNote, whenC, 0, 'self', null, ciId, privateId, null, null, 'alignment', userId, whenC, whenC);
        counts.ratings++; counts.journal++; counts.private++;
        // Shared Energy rating whose note is private.
        const sharedId = insert(insRating, dreamerId, 'energy', clamp(Math.round(along(k, tC, (s) => s.ratings.energy)), 1, 10), whenC, 'self', null, ciId, userId, 0, whenC, whenC);
        insert(insJournal, dreamerId, example.energyNote, whenC, 1, 'self', null, ciId, sharedId, null, null, 'energy', userId, whenC, whenC);
        counts.ratings++; counts.journal++; counts.private++;
      }
    }
    // ---- Dream Journal: the dreams beyond the focus four. A second pass with its own random stream, so nothing
    // above moves. Their history sits more than a month back, so recent-activity numbers stay as the story has them.
    const xr = mulberry32(27182818);
    const insDream = db.prepare(
      `INSERT INTO dreams (id, dreamer_id, title, description, horizon, target_month, life_area, status, is_focus, is_private, sort_order, achieved_at, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)`,
    );
    const insEntry = db.prepare(
      `INSERT INTO journal_entries (id, dreamer_id, body, occurred_at, is_private, source, dream_id, kind, author_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'self', ?, ?, ?, ?, ?)`,
    );
    for (const who of seeded) {
      (EXTRA_DREAMS[who.key] ?? []).forEach((x, i) => {
        const priv = x.private ? 1 : 0;
        const first = who.joined.getTime() + (20 + Math.floor(xr() * 40)) * DAY;
        const last = Math.max(first + 20 * DAY, NOW.getTime() - (x.achievedMonthsAgo != null ? x.achievedMonthsAgo * 30 : 35 + Math.floor(xr() * 30)) * DAY);
        const stamp = (t: number) => at(new Date(t), 12 + Math.floor(xr() * 9), Math.floor(xr() * 60));
        const created = stamp(first);
        // Progress updates, notes and milestones take turns, spread from the day it was added to the last word on it.
        const events: ({ kind: 'progress'; value: number } | { kind: 'note' | 'milestone'; body: string })[] = [];
        const n = Math.max(x.progress?.length ?? 0, x.notes?.length ?? 0, x.milestones?.length ?? 0);
        for (let k = 0; k < n; k++) {
          if (x.milestones?.[k] != null && x.achievedMonthsAgo != null) events.push({ kind: 'milestone', body: x.milestones[k]! });
          if (x.progress?.[k] != null) events.push({ kind: 'progress', value: x.progress[k]! });
          if (x.notes?.[k] != null) events.push({ kind: 'note', body: x.notes[k]! });
          if (x.milestones?.[k] != null && x.achievedMonthsAgo == null) events.push({ kind: 'milestone', body: x.milestones[k]! });
        }
        const times = events.map((_, k) => stamp(first + ((k + 1) / events.length) * (last - first)));
        const achievedAt = x.achievedMonthsAgo != null ? times[events.findIndex((e) => e.kind === 'progress' && e.value >= 100)] ?? null : null;
        const dreamId = randomId(xr);
        insDream.run(dreamId, who.dreamerId, x.title, x.description, x.horizon ?? null, x.targetInMonths != null ? monthsAhead(x.targetInMonths) : null, x.area, x.status ?? 'active', priv, 5 + i, achievedAt, who.userId, created, times[times.length - 1] && x.status ? times[times.length - 1] : created);
        counts.dreams++;
        events.forEach((e, k) => {
          const when = times[k]!;
          if (e.kind === 'progress') {
            const checkInId = randomId(xr);
            insCheckIn.run(checkInId, who.dreamerId, when, who.userId, when);
            insProgress.run(randomId(xr), who.dreamerId, dreamId, e.value, when, 'self', null, checkInId, who.userId, priv, when, when);
            counts.checkIns++; counts.progress++;
          } else {
            insEntry.run(randomId(xr), who.dreamerId, e.body, when, priv, dreamId, e.kind, who.userId, when, when);
            counts.journal++;
          }
          if (priv) counts.private++;
        });
      });
    }
    seedJourneys(db, seeded);
    seedActionTimelines(db, seeded.map((w) => w.dreamerId));
    seedOrgsAndSurvey(db, directorId);
    return counts;
  });
  return seed();
}

/** Removes the sample data only; real people, orgs and surveys are never touched. */
export function clearDemoData(db: DB): void {
  const demoDreamers = `(SELECT d.id FROM dreamers d JOIN users u ON u.id = d.user_id WHERE u.is_demo = 1)`;
  const demoUsers = `(SELECT id FROM users WHERE is_demo = 1)`;
  db.exec(`
    DELETE FROM saved_views WHERE is_demo = 1;
    DELETE FROM team_ideas WHERE is_demo = 1;
    DELETE FROM team_priorities WHERE user_id IN ${demoUsers};
    DELETE FROM team_ai_pauses WHERE user_id IN ${demoUsers};
    DELETE FROM team_ai_calls WHERE user_id IN ${demoUsers};
    DELETE FROM projects WHERE is_demo = 1;
    DELETE FROM groups WHERE is_demo = 1;
    DELETE FROM session_plans WHERE is_demo = 1;
    DELETE FROM kpi_reviews WHERE subject_user_id IN ${demoUsers} OR director_user_id IN ${demoUsers};
    DELETE FROM kpis WHERE user_id IN ${demoUsers};
    DELETE FROM survey_answers WHERE survey_id IN (SELECT id FROM surveys WHERE is_demo = 1);
    DELETE FROM survey_recipients WHERE survey_id IN (SELECT id FROM surveys WHERE is_demo = 1);
    DELETE FROM survey_questions WHERE survey_id IN (SELECT id FROM surveys WHERE is_demo = 1);
    DELETE FROM surveys WHERE is_demo = 1;
    DELETE FROM invite_links WHERE org_id IN (SELECT id FROM orgs WHERE is_demo = 1);
    DELETE FROM org_members WHERE org_id IN (SELECT id FROM orgs WHERE is_demo = 1) OR user_id IN ${demoUsers};
    DELETE FROM orgs WHERE is_demo = 1;
    DELETE FROM program_event_attendance WHERE user_id IN ${demoUsers} OR event_id IN (SELECT e.id FROM program_events e JOIN programs p ON p.id = e.program_id WHERE p.is_demo = 1);
    DELETE FROM program_events WHERE program_id IN (SELECT id FROM programs WHERE is_demo = 1);
    DELETE FROM credit_requests WHERE user_id IN ${demoUsers};
    DELETE FROM credit_adjustments WHERE user_id IN ${demoUsers} OR program_id IN (SELECT id FROM programs WHERE is_demo = 1);
    DELETE FROM program_enrollments WHERE user_id IN ${demoUsers} OR program_id IN (SELECT id FROM programs WHERE is_demo = 1);
    DELETE FROM journal_entries WHERE dreamer_id IN ${demoDreamers};
    DELETE FROM action_updates WHERE action_id IN (SELECT id FROM actions WHERE dreamer_id IN ${demoDreamers});
    DELETE FROM actions WHERE dreamer_id IN ${demoDreamers};
    DELETE FROM ratings WHERE dreamer_id IN ${demoDreamers};
    DELETE FROM dream_progress WHERE dreamer_id IN ${demoDreamers};
    DELETE FROM check_ins WHERE dreamer_id IN ${demoDreamers};
    DELETE FROM coaching_sessions WHERE dreamer_id IN ${demoDreamers};
    DELETE FROM dreams WHERE dreamer_id IN ${demoDreamers};
    DELETE FROM dreamers WHERE user_id IN ${demoUsers};
    DELETE FROM auth_sessions WHERE user_id IN ${demoUsers};
    DELETE FROM login_attempts;
    DELETE FROM users WHERE is_demo = 1;
    DELETE FROM programs WHERE is_demo = 1;
  `);
}

/** Demo orgs (communities the fictional dreamers belong to), one invite link each, and a sample survey. */
const DEMO_ORGS: { name: string; dreamers: string[] }[] = [
  { name: 'Oakwood Commons', dreamers: ['alicia', 'marcus', 'tamsin', 'victor'] },
  { name: 'Cedar Court', dreamers: ['darnell', 'hana', 'sam'] },
  { name: 'Home Office', dreamers: ['owen', 'lena', 'grace', 'theo'] },
];
function seedOrgsAndSurvey(db: DB, directorId: number): void {
  const r = mulberry32(8675309);
  const created = at(monthStartUTC(9));
  const insMember = db.prepare('INSERT OR IGNORE INTO org_members (org_id, user_id, created_at) VALUES (?, ?, ?)');
  const orgOf = new Map<number, number>();
  for (const [i, o] of DEMO_ORGS.entries()) {
    const orgId = Number(db.prepare('INSERT INTO orgs (name, is_demo, created_at) VALUES (?, 1, ?)').run(o.name, created).lastInsertRowid);
    for (const first of o.dreamers) {
      const u = db.prepare(`SELECT u.id, d.coach_user_id AS coach FROM users u JOIN dreamers d ON d.user_id = u.id WHERE u.email = ?`).get(`${first}@dreamcoach.demo`) as { id: number; coach: number | null } | undefined;
      if (!u) continue;
      insMember.run(orgId, u.id, created);
      orgOf.set(u.id, orgId);
      if (u.coach) insMember.run(orgId, u.coach, created); // a coach belongs to every org they coach in
    }
    db.prepare(`INSERT INTO invite_links (token, org_id, label, views, active, uses, created_by, created_at, updated_at) VALUES (?, ?, ?, '["dreamer"]', 1, ?, ?, ?, ?)`)
      .run(`demo-${o.name.toLowerCase().replace(/[^a-z]+/g, '-')}-residents`, orgId, 'Residents', o.dreamers.length, directorId, created, created);
    if (i === 0) db.prepare(`INSERT INTO invite_links (token, org_id, label, views, active, uses, created_by, created_at, updated_at) VALUES (?, ?, ?, '["coach"]', 0, 1, ?, ?, ?)`)
      .run('demo-oakwood-coaches', orgId, 'Coaches (paused)', directorId, created, created);
  }
  seedProjects(db, directorId);
  seedGroups(db);
  seedKpis(db);
  // A "start of program" and a "mid-program" survey that ask the same three questions, so they can be compared.
  const everyDreamer = db.prepare(`SELECT u.id FROM users u JOIN dreamers d ON d.user_id = u.id WHERE u.is_demo = 1 ORDER BY u.id`).all() as { id: number }[];
  const AGREE = ['Strongly disagree', 'Disagree', 'Neutral', 'Agree', 'Strongly agree'];
  const pair: [string, number, number, number][] = [['Start of program survey', 240, 0, 1], ['Mid-program survey', 110, 2, 3]]; // title, days ago, lift, skip-every
  for (const [title, daysAgo, lift, skip] of pair) {
    const when = new Date(Date.now() - daysAgo * 86400000).toISOString();
    const sid = Number(db.prepare(`INSERT INTO surveys (title, description, status, anonymous, is_demo, created_by, created_at, updated_at, sent_at, closed_at) VALUES (?, ?, 'closed', 0, 1, ?, ?, ?, ?, ?)`)
      .run(title, 'The same three questions at each stage of the program, so we can see what changes.', directorId, when, when, when, new Date(Date.parse(when) + 21 * 86400000).toISOString()).lastInsertRowid);
    const mk = db.prepare(`INSERT INTO survey_questions (survey_id, position, type, prompt, options, low_label, high_label, required, qkey, config) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`);
    const q1 = Number(mk.run(sid, 0, 'scale', 'How confident are you that you can reach your dreams?', '[]', 'Not at all', 'Completely', 'confidence', '{"min":0,"max":10}').lastInsertRowid);
    const q2 = Number(mk.run(sid, 1, 'single_choice', 'I feel supported in pursuing my dreams.', JSON.stringify(AGREE), '', '', 'supported', '{}').lastInsertRowid);
    const q3 = Number(mk.run(sid, 2, 'yes_no', 'Do you have a clear next step right now?', '[]', '', '', 'nextstep', '{}').lastInsertRowid);
    const rcpt = db.prepare('INSERT INTO survey_recipients (survey_id, user_id, org_id, sent_at, submitted_at) VALUES (?, ?, ?, ?, ?)');
    const ans = db.prepare('INSERT INTO survey_answers (survey_id, question_id, user_id, value) VALUES (?, ?, ?, ?)');
    // Answers land a few days after it was sent, but always inside the month it was sent (Eastern time): these two
    // count for Dream Credits, and an answer in the next month would count that month late for whoever it falls on,
    // depending on today's date. Grace's late answer is the only one meant to show, and is written below.
    const sentMs = Date.parse(when);
    const roomInMonth = Math.floor((monthEndMs(monthOfInstant(when)) - sentMs) / 2);
    everyDreamer.forEach((u, i) => {
      const did = (i + skip) % 5 !== 4;
      rcpt.run(sid, u.id, orgOf.get(u.id) ?? null, when, did ? new Date(sentMs + Math.min((1 + (i % 9)) * 86400000, roomInMonth)).toISOString() : null);
      if (!did) return;
      ans.run(sid, q1, u.id, JSON.stringify(Math.min(10, 3 + (i % 4) + lift + Math.floor(r() * 2))));
      ans.run(sid, q2, u.id, JSON.stringify(AGREE[Math.min(4, 1 + (i % 3) + (lift ? 1 : 0))]));
      ans.run(sid, q3, u.id, JSON.stringify(r() < (lift ? 0.8 : 0.4)));
    });
  }

  // The finished Accelerator asked its members how hopeful they felt at its first session and at its last.
  // Fixed answers, in the order of the group's member list; null = did not answer.
  const cohortIds = (db.prepare(`SELECT m.user_id AS id FROM group_members m JOIN groups g ON g.id = m.group_id WHERE g.name = 'Dream Accelerator: Winter cohort' AND m.status = 'member' ORDER BY m.rowid`).all() as { id: number }[]).map((m) => m.id);
  ([['Winter cohort: at the start', 119, [4, 5, 6, 5, 4], [3, 4, 5, 4, 3]], ['Winter cohort: at the finish', 49, [7, 6, 8, 7, null], [6, 6, 8, 6, null]]] as [string, number, (number | null)[], (number | null)[]][]).forEach(([title, daysAgo, hope, clear]) => {
    const when = new Date(Date.now() - daysAgo * 86400000).toISOString();
    const sid = Number(db.prepare(`INSERT INTO surveys (title, description, status, anonymous, is_demo, created_by, created_at, updated_at, sent_at, closed_at) VALUES (?, ?, 'closed', 0, 1, ?, ?, ?, ?, ?)`)
      .run(title, 'Two questions for the Dream Accelerator, asked at the first session and again at the last.', directorId, when, when, when, new Date(Date.parse(when) + 7 * 86400000).toISOString()).lastInsertRowid);
    const mk = db.prepare(`INSERT INTO survey_questions (survey_id, position, type, prompt, options, low_label, high_label, required, qkey, config) VALUES (?, ?, 'scale', ?, '[]', ?, ?, 1, ?, '{"min":0,"max":10}')`);
    const qHope = Number(mk.run(sid, 0, 'How hopeful do you feel about reaching your dream?', 'Not hopeful', 'Very hopeful', 'hope').lastInsertRowid);
    const qClear = Number(mk.run(sid, 1, 'How clear is your next step?', 'Not clear', 'Very clear', 'clear').lastInsertRowid);
    cohortIds.forEach((uid, i) => {
      const did = hope[i] != null;
      db.prepare('INSERT INTO survey_recipients (survey_id, user_id, org_id, sent_at, submitted_at) VALUES (?, ?, ?, ?, ?)').run(sid, uid, orgOf.get(uid) ?? null, when, did ? new Date(Date.parse(when) + 86400000).toISOString() : null);
      if (!did) return;
      db.prepare('INSERT INTO survey_answers (survey_id, question_id, user_id, value) VALUES (?, ?, ?, ?)').run(sid, qHope, uid, JSON.stringify(hope[i]));
      db.prepare('INSERT INTO survey_answers (survey_id, question_id, user_id, value) VALUES (?, ?, ?, ?)').run(sid, qClear, uid, JSON.stringify(clear[i]));
    });
  });

  // A sample survey: sent three weeks ago to every dreamer, most have answered.
  const sent = new Date(Date.now() - 21 * 86400000).toISOString();
  const surveyId = Number(db.prepare(`INSERT INTO surveys (title, description, status, anonymous, is_demo, created_by, created_at, updated_at, sent_at) VALUES (?, ?, 'open', 0, 1, ?, ?, ?, ?)`)
    .run('Dream Series check-in', 'Five quick questions about how the program is going for you. Your answers go to the Dream Team director and help shape the months ahead.', directorId, sent, sent, sent).lastInsertRowid);
  const insQ0 = db.prepare(`INSERT INTO survey_questions (survey_id, position, type, prompt, options, low_label, high_label, required, qkey) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const insQ = { run: (...a: unknown[]) => insQ0.run(...a, `demo${a[1]}`) };
  const qs = [
    Number(insQ.run(surveyId, 0, 'scale', 'How valuable have your one-on-one sessions been so far?', '[]', 'Not valuable', 'Extremely valuable', 1).lastInsertRowid),
    Number(insQ.run(surveyId, 1, 'single_choice', 'How often would you like to meet with your coach?', JSON.stringify(['Every two weeks', 'Monthly', 'Every other month']), '', '', 1).lastInsertRowid),
    Number(insQ.run(surveyId, 2, 'multi_choice', 'Which parts of the app do you use between sessions?', JSON.stringify(['Check-ins', 'Journal', 'Intention items', 'Dream progress', 'None yet']), '', '', 0).lastInsertRowid),
    Number(insQ.run(surveyId, 3, 'yes_no', 'Would you recommend the Dream Series to a neighbor or coworker?', '[]', '', '', 1).lastInsertRowid),
    Number(insQ.run(surveyId, 4, 'long_text', 'What is one thing that would make the program better for you?', '[]', '', '', 0).lastInsertRowid),
  ];
  const wishes = [
    'A reminder the day before my session would help.',
    'More time in sessions — fifteen minutes goes fast.',
    'I would love to meet other dreamers once in a while.',
    'Honestly it is working. Keep the sessions short and focused.',
    'Ideas for small next steps when I feel stuck.',
    'Evening session times for those of us on early shifts.',
  ];
  const dreamers = db.prepare(`SELECT u.id FROM users u JOIN dreamers d ON d.user_id = u.id WHERE u.is_demo = 1 ORDER BY u.id`).all() as { id: number }[];
  const insR = db.prepare('INSERT INTO survey_recipients (survey_id, user_id, org_id, sent_at, submitted_at) VALUES (?, ?, ?, ?, ?)');
  const insA = db.prepare('INSERT INTO survey_answers (survey_id, question_id, user_id, value) VALUES (?, ?, ?, ?)');
  dreamers.forEach((u, i) => {
    const answered = i % 4 !== 3; // three in four have answered
    const when = answered ? new Date(Date.parse(sent) + (1 + Math.floor(r() * 12)) * 86400000).toISOString() : null;
    insR.run(surveyId, u.id, orgOf.get(u.id) ?? null, sent, when);
    if (!answered) return;
    insA.run(surveyId, qs[0], u.id, JSON.stringify(6 + Math.floor(r() * 5)));
    insA.run(surveyId, qs[1], u.id, JSON.stringify(pick(['Every two weeks', 'Monthly', 'Monthly', 'Monthly', 'Every other month'], r)));
    const used = ['Check-ins', 'Journal', 'Intention items', 'Dream progress'].filter(() => r() < 0.5);
    insA.run(surveyId, qs[2], u.id, JSON.stringify(used.length ? used : ['None yet']));
    insA.run(surveyId, qs[3], u.id, JSON.stringify(r() < 0.9));
    if (r() < 0.75) insA.run(surveyId, qs[4], u.id, JSON.stringify(wishes[i % wishes.length]));
  });
  seedCredits(db, directorId);
}

export function seedIfEmpty(db: DB): SeedSummary | null {
  const n = (db.prepare('SELECT COUNT(*) AS n FROM users WHERE is_demo = 1').get() as { n: number }).n;
  if (n > 0) return null;
  const summary = resetAndSeed(db);
  console.log('Seeded demo data:', summary);
  return summary;
}

/**
 * Bump this whenever the sample data changes shape or gains a feature worth showing. On start, a database
 * whose sample data was written by an older version is reseeded (sample data only; real accounts, orgs
 * and everything real people entered are never touched).
 */
export const DEMO_DATA_VERSION = 7;

/** Seeds an empty database, or refreshes sample data written by an older version of the seed. */
export function seedOrRefreshDemo(db: DB, force = false): SeedSummary | null {
  db.exec('CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  const stored = Number((db.prepare(`SELECT value FROM app_meta WHERE key = 'demo_data_version'`).get() as { value: string } | undefined)?.value ?? 0);
  const hasDemo = (db.prepare('SELECT COUNT(*) AS n FROM users WHERE is_demo = 1').get() as { n: number }).n > 0;
  let summary: SeedSummary | null = null;
  if (force || !hasDemo || stored !== DEMO_DATA_VERSION) {
    summary = resetAndSeed(db);
    console.log(hasDemo ? `Refreshed the sample data (version ${stored} to ${DEMO_DATA_VERSION}):` : 'Seeded demo data:', summary);
  }
  db.prepare(`INSERT INTO app_meta (key, value) VALUES ('demo_data_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(String(DEMO_DATA_VERSION));
  return summary;
}

/** Two sample team projects so the Projects area has something to show. */
function seedProjects(db: DB, directorId: number): void {
  const staff = db.prepare(`SELECT id, email FROM users WHERE is_demo = 1 AND role IN ('coach','director')`).all() as { id: number; email: string }[];
  const who = (first: string) => staff.find((s) => s.email.startsWith(first))?.id ?? null;
  const now = Date.now();
  const iso = (days: number) => new Date(now + days * 86400000).toISOString();
  const day = (days: number) => iso(days).slice(0, 10);
  const insP = db.prepare('INSERT INTO projects (name, description, color, is_demo, created_by, created_at) VALUES (?, ?, ?, 1, ?, ?)');
  const insC = db.prepare('INSERT INTO project_columns (project_id, name, position, is_done) VALUES (?, ?, ?, ?)');
  const insT = db.prepare('INSERT INTO tasks (project_id, column_id, title, description, assignee_id, due_on, due_kind, priority, labels, checklist, position, created_by, created_at, updated_at, completed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  interface Extra { deadline?: boolean; description?: string }
  type SeedTask = [number, string, string | null, number | null, string, string[], [string, boolean][]?, Extra?];
  const ids = new Map<string, number>();
  const projects = new Map<string, number>();
  const make = (name: string, description: string, color: string, columns: string[], tasks: SeedTask[]) => {
    const pid = Number(insP.run(name, description, color, directorId, iso(-40)).lastInsertRowid);
    projects.set(name, pid);
    const cols = columns.map((c, i) => Number(insC.run(pid, c, i, i === columns.length - 1 ? 1 : 0).lastInsertRowid));
    tasks.forEach(([c, title, assignee, due, priority, labels, checklist, extra], i) => {
      const done = c === columns.length - 1;
      const id = Number(insT.run(pid, cols[c], title, extra?.description ?? '', assignee ? who(assignee) : null, due == null ? null : day(due), extra?.deadline ? 'deadline' : 'target', priority, JSON.stringify(labels), JSON.stringify((checklist ?? []).map(([text, d]) => ({ text, done: d }))), i + 1, directorId, iso(-30 + i), iso(-3), done ? iso(-5) : null).lastInsertRowid);
      ids.set(title, id);
      if (i === 1) db.prepare('INSERT INTO task_comments (task_id, author_id, body, created_at) VALUES (?, ?, ?, ?)').run(id, who('maya') ?? directorId, 'Venue confirmed for the 14th. I will send the invitation draft tomorrow.', iso(-2));
    });
  };
  make('Dream Series graduation', 'Plan the end-of-program celebration for this year’s dreamers.', 'gold', ['To do', 'In progress', 'Review', 'Done'], [
    [0, 'Order certificates', 'priya', 12, 'normal', ['Event'], undefined, { description: 'One certificate for each person finishing the program this year. The print shop asks for the final list a week ahead.' }],
    [1, 'Book the community room', 'maya', 3, 'high', ['Event'], [['Call the venue', true], ['Confirm date', true], ['Pay the deposit', false]], { deadline: true, description: 'The room holds eighty people and has its own sound system. The venue keeps the date for us until the deposit is paid.' }],
    [1, 'Collect one-line dream stories from each dreamer', 'daniel', 9, 'normal', ['Stories']],
    [2, 'Draft the program for the evening', 'director', 6, 'normal', ['Event'], undefined, { description: 'About ninety minutes from welcome to closing. Leave room for a guest speaker and for the certificates.' }],
    [0, 'Invite family members', null, 15, 'low', ['Outreach']],
    [3, 'Set the date', 'director', -6, 'high', ['Event']],
    [0, 'Choose a guest speaker', 'director', -2, 'urgent', ['Event'], undefined, { deadline: true }],
    [0, 'Send the invitation draft', 'maya', -3, 'normal', ['Outreach']],
    [0, 'Choose the photos for the slideshow', 'maya', -8, 'low', ['Event']],
  ]);
  make('Coach onboarding', 'What a new Dream Coach gets to know in their first month.', 'teal', ['To do', 'In progress', 'Done'], [
    [0, 'Write the one-on-one session guide', 'director', 20, 'normal', ['Docs']],
    [1, 'Record a sample session walkthrough', 'maya', 10, 'normal', ['Training'], [['Write the outline', true], ['Record', false], ['Trim and upload', false]]],
    [2, 'Create accounts for new coaches', 'director', -10, 'normal', ['Admin']],
    [0, 'Shadowing schedule for week one', 'daniel', 14, 'low', ['Training']],
    [0, 'Confirm shadowing pairs', 'daniel', -4, 'normal', ['Training']],
  ]);
  ensureChecklistIds(db);

  // Top 3: Maya two, Daniel one, the Director two (one shared with Maya); Priya none, so the empty state shows.
  const insTop = db.prepare('INSERT INTO team_priorities (user_id, task_id, rank, updated_at) VALUES (?, ?, ?, ?)');
  const top = (first: string, titles: string[]) => { const uid = who(first); if (uid) titles.forEach((t, i) => insTop.run(uid, ids.get(t)!, i + 1, iso(-1))); };
  top('maya', ['Book the community room', 'Record a sample session walkthrough']);
  top('daniel', ['Collect one-line dream stories from each dreamer']);
  top('director', ['Draft the program for the evening', 'Book the community room']);

  // Ideas for later.
  const insI = db.prepare('INSERT INTO team_ideas (title, notes, project_id, is_demo, created_by, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?, ?)');
  insI.run('Film a short highlights video of the evening', 'Two or three minutes, for next year’s welcome session. A phone on a tripod would be enough.', projects.get('Dream Series graduation')!, who('maya') ?? directorId, iso(-6), iso(-6));
  insI.run('Peer shadowing between coaches each quarter', '', projects.get('Coach onboarding')!, who('daniel') ?? directorId, iso(-12), iso(-12));
  insI.run('A yearly get-together for past participants', 'Somewhere informal. Worth asking the venue about a summer date.', null, directorId, iso(-20), iso(-20));
}

/**
 * Two sample groups: a Dream Circle with members, a past session (with its poll answers) and an open application;
 * and an Accelerator taking applications. Maya and Daniel also have session plans of their own. Fixed values only.
 */
function seedGroups(db: DB): void {
  const id = (email: string) => (db.prepare('SELECT id FROM users WHERE email = ?').get(`${email}@dreamcoach.demo`) as { id: number }).id;
  const ago = (days: number, h = 18, m = 0) => { const d = new Date(Date.now() - days * 86400000); d.setUTCHours(h, m, 0, 0); return d.toISOString(); };
  // Each group's usual plan is a ready-made plan with the group's own wording.
  const reword = (key: string, words: Record<string, string>): PlanBlock[] => starterPlan(key)!.blocks.map((b) => ({ ...toPlanBlock(b), body: words[b.id] ?? b.body }));
  const circleFlow = reword('circle-classic', { checkin: 'Take two quiet minutes to rate where you are today.', onestep: 'Each person names one action they will take before the next circle.' });
  const accelFlow = reword('accelerator-sprint', { checkin: 'Take two quiet minutes to rate where you are today.', update: 'Each person gives a two-minute update on their one dream.', work: 'Twenty quiet minutes on the next hard thing, together.', commit: 'Say out loud what you will finish by next week.' });
  const insG = db.prepare('INSERT INTO groups (name, kind, description, facilitator_user_id, accepting, flow, is_demo, created_at) VALUES (?, ?, ?, ?, 1, ?, 1, ?)');
  const circle = Number(insG.run('Thursday Dream Circle', 'circle', 'A small circle that meets every other Thursday to share progress, trade ideas, and cheer each other on.', id('maya'), JSON.stringify(circleFlow), ago(70)).lastInsertRowid);
  const accel = Number(insG.run('Dream Accelerator: Spring cohort', 'accelerator', 'Six focused sessions for dreamers ready to push hard on one dream. Expect homework and honest feedback.', id('daniel'), JSON.stringify(accelFlow), ago(20)).lastInsertRowid);
  const insM = db.prepare('INSERT INTO group_members (group_id, user_id, status, note, applied_at, decided_at) VALUES (?, ?, ?, ?, ?, ?)');
  for (const who of ['alicia', 'marcus', 'owen', 'grace']) insM.run(circle, id(who), 'member', '', ago(65), ago(64));
  insM.run(circle, id('lena'), 'applied', 'I am new this year and would love to hear how others keep going.', ago(3), null);
  insM.run(accel, id('darnell'), 'member', '', ago(15), ago(14));
  insM.run(accel, id('hana'), 'applied', 'I want to finally plan my two-week vacation and need the push.', ago(2), null);

  // Session plans in two libraries; the Director has none yet (the ready-made plans are always there).
  const insP = db.prepare('INSERT INTO session_plans (owner_user_id, name, description, blocks, is_demo, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)');
  const part = (pid: string, type: PlanBlock['type'], title: string, body = '', extra: Partial<PlanBlock> = {}): PlanBlock => ({ id: pid, type, title, body, startsLocked: type === 'wrapup' || type === 'poll', prompts: [], link: null, poll: null, ...extra });
  const mayaPlan = Number(insP.run(id('maya'), 'Thursday circle (my version)', 'The classic circle, with a reading to take home.', JSON.stringify([
    ...circleFlow.slice(0, -1),
    part('reading', 'content', 'Reading for next time', 'One chapter before we meet again. Bring one sentence that stayed with you.', { link: { url: 'https://example.org/the-dream-manager', label: 'Read the chapter' } }),
    circleFlow[circleFlow.length - 1],
  ]), ago(40), ago(16)).lastInsertRowid);
  insP.run(id('maya'), 'New year reset', 'A look back and a first step for January.', JSON.stringify([
    part('checkin', 'checkin', 'Check in', 'Take two quiet minutes to rate where you are today.'),
    part('back', 'content', 'Looking back', 'Before we plan anything: what are you proud of from this year?', { prompts: ['What surprised you?', 'What would you do again?'] }),
    part('word', 'poll', 'One word for your year', '', { poll: { kind: 'text', options: [], lowLabel: '', highLabel: '', showResults: 'after', anonymous: true } }),
    part('first', 'poll', 'Which dream gets your first hour in January?', '', { poll: { kind: 'single', options: [{ id: 'closest', label: 'The closest one' }, { id: 'scariest', label: 'The scariest one' }, { id: 'putoff', label: 'The one I keep putting off' }], lowLabel: '', highLabel: '', showResults: 'live', anonymous: false } }),
    part('wrapup', 'wrapup', 'Wrap up', 'How valuable was today’s session for you?'),
  ]), ago(9), ago(9));
  insP.run(id('daniel'), 'Accelerator sprint (short)', 'For weeks when we only have half an hour.', JSON.stringify(accelFlow.filter((b) => b.id !== 'work')), ago(12), ago(12));

  // The past session ran from the circle's plan: every part ended up open, both polls were asked and closed.
  const asked: Record<string, [number, number]> = { arriving: [5, 10], help: [45, 50] };
  const ran = circleFlow.map((b) => ({ ...b, locked: false, poll: b.poll ? { ...b.poll, state: 'closed', openedAt: ago(14, 18, asked[b.id]![0]), closedAt: ago(14, 18, asked[b.id]![1]) } : null }));
  const sid = Number(db.prepare(`INSERT INTO group_sessions (group_id, title, status, flow, current_step, started_by, started_at, ended_at, plan_id, plan_name) VALUES (?, ?, 'ended', ?, ?, ?, ?, ?, ?, ?)`)
    .run(circle, 'Circle 5', JSON.stringify(ran), ran.length - 1, id('maya'), ago(14), ago(14, 19), mayaPlan, 'Thursday circle (my version)').lastInsertRowid);
  const insA = db.prepare(`INSERT INTO group_session_attendees (session_id, user_id, status, requested_at, decided_at, checked_in_at, rating, rating_comment, rated_at) VALUES (?, ?, 'approved', ?, ?, ?, ?, ?, ?)`);
  ([['alicia', 9, 'The spotlight questions helped more than advice would have.'], ['marcus', 8, ''], ['grace', 10, 'I left with a real next step.']] as [string, number, string][])
    .forEach(([who, r, c]) => insA.run(sid, id(who), ago(14), ago(14), ago(14), r, c, ago(14, 19)));
  const insAns = db.prepare('INSERT INTO group_poll_answers (session_id, block_id, user_id, value, answered_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)');
  const option = (label: string) => circleFlow.find((b) => b.id === 'help')!.poll!.options.find((o) => o.label === label)!.id;
  ([['alicia', 'hopeful', 'A quiet hour to plan'], ['marcus', 'tired', 'Someone to check in with me'], ['grace', 'hopeful', 'A quiet hour to plan']] as [string, string, string][]).forEach(([who, word, help]) => {
    insAns.run(sid, 'arriving', id(who), JSON.stringify(word), ago(14, 18, 7), ago(14, 18, 7));
    insAns.run(sid, 'help', id(who), JSON.stringify(option(help)), ago(14, 18, 47), ago(14, 18, 47));
  });

  // A finished Accelerator (six sessions, each rated by who came), so "from start to finish" has something to show.
  const done = Number(db.prepare(`INSERT INTO groups (name, kind, description, facilitator_user_id, accepting, flow, is_demo, created_at) VALUES (?, 'accelerator', ?, ?, 0, ?, 1, ?)`)
    .run('Dream Accelerator: Winter cohort', 'Six focused sessions, now finished.', id('daniel'), JSON.stringify(accelFlow), ago(125)).lastInsertRowid);
  const cohort = ['hana', 'victor', 'tamsin', 'theo', 'sam'];
  for (const who of cohort) insM.run(done, id(who), 'member', '', ago(124), ago(123));
  const insS = db.prepare(`INSERT INTO group_sessions (group_id, title, status, flow, current_step, started_by, started_at, ended_at, plan_name) VALUES (?, ?, 'ended', '[]', 0, ?, ?, ?, '')`);
  const insRated = db.prepare(`INSERT INTO group_session_attendees (session_id, user_id, status, requested_at, decided_at, checked_in_at, rating, rated_at, was_in) VALUES (?, ?, 'approved', ?, ?, ?, ?, ?, 1)`);
  // One row per session: days ago, then each member's rating in the order above (null = was not there).
  ([[119, 7, 6, 8, 7, 6], [105, 7, 7, 8, null, 7], [91, 8, 7, 9, 7, 7], [77, 8, null, 9, 8, 7], [63, 9, 8, 9, 8, 8], [49, 9, 8, 10, 9, 8]] as [number, ...(number | null)[]][]).forEach(([days, ...ratings], n) => {
    const s = Number(insS.run(done, `Session ${n + 1}`, id('daniel'), ago(days), ago(days, 19)).lastInsertRowid);
    ratings.forEach((r, k) => { if (r != null) insRated.run(s, id(cohort[k]!), ago(days), ago(days), ago(days), r, ago(days, 19)); });
  });
}

/**
 * Dream Team KPIs: about twelve weeks of values for each coach and for the Director, and one completed
 * Dream Team KPI review of Maya. Values are fixed (no random draws) so the rest of the sample data never shifts.
 */
function seedKpis(db: DB): void {
  const id = (first: string) => (db.prepare('SELECT id FROM users WHERE email = ?').get(`${first}@dreamcoach.demo`) as { id: number }).id;
  const ago = (days: number, h = 21) => { const d = new Date(Date.now() - days * 86400000); if (days > 0) d.setUTCHours(h, 0, 0, 0); else d.setTime(d.getTime() - 2 * 3600000); return d.toISOString(); };
  const jordan = id('director');
  const insK = db.prepare('INSERT INTO kpis (user_id, role, name, description, unit, direction, target, cadence, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const insE = db.prepare('INSERT INTO kpi_entries (kpi_id, value, note, occurred_at, source, review_id, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  const reviewAt = 21;
  const review = Number(db.prepare(`INSERT INTO kpi_reviews (subject_user_id, director_user_id, status, notes, private_notes, commitments, started_at, completed_at) VALUES (?, ?, 'completed', ?, ?, ?, ?, ?)`).run(
    id('maya'), jordan,
    'A strong quarter. Sessions are steady at six or more a week and notes are landing on time. The gap is the first session: new dreamers are still waiting more than a week. We agreed to hold two open slots each week for first sessions.',
    'Maya is ready to mentor a new coach. Raise it at the next Directors’ meeting before mentioning it to her.',
    JSON.stringify([
      { id: 'c1', text: 'Hold two open slots each week for first sessions', done: true },
      { id: 'c2', text: 'Message dreamers who have not checked in by the 20th', done: false },
      { id: 'c3', text: 'Share the session notes template with Daniel', done: false },
    ]),
    ago(reviewAt, 15), ago(reviewAt, 16),
  ).lastInsertRowid);
  const insI = db.prepare('INSERT INTO kpi_review_items (review_id, kpi_id, comment) VALUES (?, ?, ?)');

  type Cadence = 'weekly' | 'monthly' | 'quarterly';
  /** `days`: how long ago each value was logged, oldest first. `notes`: by index into values. */
  interface Spec { name: string; description: string; unit: string; direction: 'up' | 'down'; target: number | null; cadence: Cadence; values: number[]; days?: number[]; notes?: Record<number, string>; setBy?: number; comment?: string }
  const weekly = (latest = 0) => Array.from({ length: 12 }, (_, i) => (11 - i) * 7 + latest);
  const monthly = [92, 61, 31, 3];
  const add = (first: string, role: 'coach' | 'director', specs: Spec[]) => {
    const owner = id(first);
    specs.forEach((s, n) => {
      const days = s.days ?? (s.cadence === 'weekly' ? weekly() : monthly);
      const kpi = Number(insK.run(owner, role, s.name, s.description, s.unit, s.direction, s.target, s.cadence, s.setBy ?? owner, ago(Math.max(96, days[0]! + 1), 9 + n), ago(Math.max(96, days[0]! + 1), 9 + n)).lastInsertRowid);
      s.values.forEach((value, i) => {
        // The value for the week of Maya's review was recorded in the review itself.
        const inReview = first === 'maya' && s.cadence === 'weekly' && days[i] === reviewAt;
        const when = inReview ? ago(reviewAt, 15) : ago(days[i]!, 21 - (n % 3));
        insE.run(kpi, value, s.notes?.[i] ?? '', when, inReview ? 'review' : 'self', inReview ? review : null, inReview ? jordan : owner, when);
      });
      if (s.comment !== undefined) insI.run(review, kpi, s.comment);
    });
  };
  const sessions = 'One-on-one coaching sessions completed in the week.';
  const checkedIn = 'Share of my dreamers who have checked in at least once this month.';
  const firstSession = 'Average days from a dreamer joining to their first session with me.';
  const notesOnTime = 'Share of sessions with notes written up within a day.';

  add('maya', 'coach', [
    { name: 'Sessions held per week', description: sessions, unit: 'sessions', direction: 'up', target: 6, cadence: 'weekly', values: [4, 5, 5, 6, 5, 6, 7, 6, 6, 7, 6, 7], notes: { 0: 'Two dreamers away.', 6: 'Caught up on the sessions moved from last week.', 11: 'Full week.' }, comment: 'Six or more for five weeks running. This is the pace to keep.' },
    { name: 'Dreamers checked in this month', description: checkedIn, unit: '%', direction: 'up', target: 80, cadence: 'monthly', values: [62, 70, 74, 83], notes: { 3: 'The reminder on the 20th helped.' }, comment: 'Up every month. A nudge around the 20th should get it past 80.' },
    { name: 'Days to first session', description: firstSession, unit: 'days', direction: 'down', target: 7, cadence: 'monthly', values: [12, 10, 9, 8], notes: { 0: 'Three new dreamers started in the same week.' }, comment: 'Still over a week. Two open slots a week for first sessions should close this.' },
    { name: 'Session notes completed within 24h', description: notesOnTime, unit: '%', direction: 'up', target: 90, cadence: 'weekly', values: [70, 75, 80, 78, 85, 88, 90, 86, 92, 95, 90, 92], comment: 'Much better since she started writing notes straight after each session.' },
  ]);
  add('daniel', 'coach', [
    { name: 'Sessions held per week', description: sessions, unit: 'sessions', direction: 'up', target: 5, cadence: 'weekly', values: [5, 4, 5, 3, 4, 4, 3, 4, 3, 4, 3], days: weekly(9).slice(1), notes: { 3: 'Out sick for two days.', 10: 'Two cancellations I have not rebooked yet.' } },
    { name: 'Dreamers checked in this month', description: checkedIn, unit: '%', direction: 'up', target: 75, cadence: 'monthly', values: [71, 68, 64, 66] },
    { name: 'Days to first session', description: firstSession, unit: 'days', direction: 'down', target: 7, cadence: 'monthly', values: [6, 7, 5, 6] },
    { name: 'Session notes completed within 24h', description: notesOnTime, unit: '%', direction: 'up', target: 90, cadence: 'weekly', values: [82, 80, 76, 70, 74, 72, 68, 75, 71, 73, 70, 74], notes: { 6: 'Notes are piling up on Fridays.' } },
  ]);
  add('priya', 'coach', [
    { name: 'Sessions held per week', description: sessions, unit: 'sessions', direction: 'up', target: 5, cadence: 'weekly', values: [4, 5, 5, 5, 6, 5, 5, 6, 5, 6, 6, 5] },
    { name: 'Dreamers checked in this month', description: checkedIn, unit: '%', direction: 'up', target: 80, cadence: 'monthly', values: [78, 81, 85, 88] },
    { name: 'Group sessions facilitated', description: 'Dream Circle and Accelerator sessions I ran this month.', unit: 'sessions', direction: 'up', target: null, cadence: 'monthly', values: [1, 2, 2, 2] },
    { name: 'Sessions shadowed with new coaches', description: 'Sessions where a new coach sat in with me, or I sat in with them.', unit: 'sessions', direction: 'up', target: 3, cadence: 'quarterly', values: [1, 2], days: [70, 12], setBy: jordan, notes: { 1: 'One more booked for next week.' } },
  ]);
  add('director', 'director', [
    { name: 'Coach 1:1s held', description: 'One-on-one conversations with each coach this month.', unit: '1:1s', direction: 'up', target: 6, cadence: 'monthly', values: [4, 5, 6, 6] },
    { name: 'Dreamer participation', description: 'Share of dreamers across all orgs with a check-in or a session this month.', unit: '%', direction: 'up', target: 85, cadence: 'monthly', values: [72, 76, 79, 81], notes: { 3: 'Cedar Court is the one lagging.' } },
    { name: 'New orgs onboarded', description: 'Orgs that started their first dreamers this quarter.', unit: 'orgs', direction: 'up', target: 2, cadence: 'quarterly', values: [1, 1, 2], days: [185, 96, 10], notes: { 2: 'Second org signed this month.' } },
    { name: 'Dream Team KPI reviews held', description: 'Reviews completed with coaches this quarter.', unit: 'reviews', direction: 'up', target: 3, cadence: 'quarterly', values: [0, 1], days: [80, 20] },
  ]);
}

/**
 * Dream Credits sample data (DECISIONS "Dream Credits"): every demo dreamer enrolled in the program, credits on for
 * eight of them, monthly Inspiration Sessions with who came, an earlier program whose credits expire soon, requests
 * in every state and a few Director adjustments. Fixed values and Eastern months relative to now; no random draws,
 * so nothing else in the sample data shifts. The stories, by person:
 * - Alicia: everything done every month; unused credits from last year's program that expire at the end of next
 *   month (the urgent expiry signal);
 * - Marcus: the Mid-program survey (counted) still unanswered, so he has stopped earning (the survey banner);
 * - Hana: the same survey unanswered, and one month with no session or event;
 * - Grace: answered the Start of program survey late, so one month is counted late;
 * - Tamsin: months without a one-on-one, and a Director "add" with a reason she can see;
 * - Theo: a month without a one-on-one and one without an event, and an undone removal;
 * - Lena: joined in month 7, so earlier months are not counted;
 * - Sam: a month counted by the Director, with a reason he cannot see;
 * - Victor: dropped (left the company), credits off and his unused credits forfeited; his history stays;
 * - Darnell and Owen: enrolled in the program, credits never turned on.
 */
function seedCredits(db: DB, directorId: number): void {
  const now = Date.now();
  const iso = (t: number) => new Date(t).toISOString();
  const current = monthOfInstant(now);
  const user = (key: string) => db.prepare(`SELECT u.id, d.joined_on FROM users u LEFT JOIN dreamers d ON d.user_id = u.id WHERE u.email = ?`).get(`${key}@dreamcoach.demo`) as { id: number; joined_on: string | null };
  /** `hour:minute` Eastern on `day` of `month`, as epoch ms. */
  const etAt = (month: string, day: number, hour: number, minute = 0) => {
    const [y, m] = month.split('-').map(Number) as [number, number];
    return unwall(Date.UTC(y, m - 1, day, hour, minute));
  };
  /** The n-th given weekday (0 = Sunday) of a month, as a day of the month. */
  const nthWeekday = (month: string, weekday: number, n: number) => {
    const [y, m] = month.split('-').map(Number) as [number, number];
    return 1 + ((weekday - new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 7) % 7) + 7 * (n - 1);
  };
  /** A moment `monthsAgo` Eastern months back, on `day` at `hour`, never later than a minute ago. */
  const ago = (monthsAgo: number, day: number, hour = 10) => Math.min(now - 60000, etAt(addMonths(current, -monthsAgo), day, hour));

  const program = db.prepare('SELECT id, starts_on, ends_on FROM programs WHERE is_demo = 1 ORDER BY id LIMIT 1').get() as { id: number; starts_on: string; ends_on: string };
  const months = programMonths(program.starts_on, program.ends_on); // the ten months of this year's program
  const startMonth = months[0]!;

  // Last year's program: ten months that ended eleven months ago, so its credits can be used until the end of next
  // month (12 months after it ended). Inserted after this year's, so "the realm's program" stays this year's.
  const earlyEnd = addMonths(current, -11);
  const earlyStart = addMonths(earlyEnd, -9);
  const earlyMonths = programMonths(`${earlyStart}-01`, lastDayOfMonth(earlyEnd));
  const earlierId = Number(db.prepare('INSERT INTO programs (name, description, slot_labels, slot_guidance, starts_on, ends_on, is_demo) VALUES (?, ?, ?, ?, ?, ?, 1)').run(
    `Employee Dream Series ${earlyStart.slice(0, 4)}`,
    'Last year’s ten-month Dream Coaching program for employees.',
    JSON.stringify(['6–12 month dream', 'Program dream', '3–5 year dream', 'Lifetime dream']),
    JSON.stringify(['A dream you hope to accomplish in roughly 6–12 months.', 'A dream you intend to live out during the 10-month program.', 'A larger dream on a 3–5 year horizon.', 'A significant lifetime dream.']),
    `${earlyStart}-01`,
    lastDayOfMonth(earlyEnd),
  ).lastInsertRowid);

  // The counted surveys: the Start of program and Mid-program surveys count for Dream Credits; first submissions are
  // the submissions (nobody has edited an answer in the sample data).
  db.prepare(`UPDATE surveys SET settings = json_set(settings, '$.countsForCredits', json('true')) WHERE is_demo = 1 AND title IN ('Start of program survey', 'Mid-program survey')`).run();
  db.prepare(`UPDATE survey_recipients SET first_submitted_at = submitted_at WHERE survey_id IN (SELECT id FROM surveys WHERE is_demo = 1)`).run();
  // Grace answered the Start of program survey three months after it was sent (after it closed: counted surveys stay
  // answerable). Fixed answers, written here rather than in the survey loop so its random draws do not shift.
  const start = db.prepare(`SELECT id, sent_at FROM surveys WHERE is_demo = 1 AND title = 'Start of program survey'`).get() as { id: number; sent_at: string };
  const grace = user('grace').id;
  const graceDone = iso(Math.min(now - 60000, etAt(addMonths(monthOfInstant(start.sent_at), 3), 9, 19, 30)));
  db.prepare('UPDATE survey_recipients SET submitted_at = ?, first_submitted_at = ? WHERE survey_id = ? AND user_id = ?').run(graceDone, graceDone, start.id, grace);
  const q = (key: string) => (db.prepare('SELECT id FROM survey_questions WHERE survey_id = ? AND qkey = ?').get(start.id, key) as { id: number }).id;
  const insAnswer = db.prepare('INSERT INTO survey_answers (survey_id, question_id, user_id, value) VALUES (?, ?, ?, ?)');
  insAnswer.run(start.id, q('confidence'), grace, '6');
  insAnswer.run(start.id, q('supported'), grace, JSON.stringify('Agree'));
  insAnswer.run(start.id, q('nextstep'), grace, 'true');

  // ---- program events: a monthly Inspiration Session (second Tuesday, noon to one) plus a few others ----
  const THEMES = [
    'Naming your dreams', 'Small steps, big dreams', 'Money and your dreams', 'Dreams at work', 'Halfway stories',
    'Health and energy', 'Learning something new', 'Family dreams', 'Looking back on the year', 'Celebrating the year',
  ];
  const insEvent = db.prepare(`INSERT INTO program_events (program_id, title, kind, starts_at, ends_at, location, description, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const insAttend = db.prepare('INSERT INTO program_event_attendance (event_id, user_id, recorded_by, recorded_at) VALUES (?, ?, ?, ?)');
  const event = (programId: number, title: string, kind: string, startMs: number, minutes: number, location: string, description: string, created: number, attendees: string[]) => {
    const createdAt = iso(Math.min(created, now));
    const eventId = Number(insEvent.run(programId, title, kind, iso(startMs), iso(startMs + minutes * 60000), location, description, directorId, createdAt, createdAt).lastInsertRowid);
    if (startMs > now) return; // attendance is recorded once it has happened
    for (const key of attendees) insAttend.run(eventId, user(key).id, directorId, iso(Math.min(now, startMs + (minutes + 60) * 60000)));
  };
  // Who came to each month's Inspiration Session (index = program month - 1).
  const CAME: Record<string, number[]> = {
    alicia: [0, 1, 2, 3, 4, 5, 6, 7, 8],
    marcus: [0, 1, 2, 3, 4, 5, 6, 7, 8],
    hana: [0, 1, 3, 4, 5, 6, 7],
    tamsin: [0, 1, 2, 3, 4, 5, 6, 7],
    theo: [0, 1, 2, 3, 4, 5, 7],
    lena: [6, 7, 8],
    grace: [0, 1, 2, 3, 4, 5, 6, 7, 8],
    sam: [0, 2, 3, 4, 5, 6, 7, 8],
    victor: [0, 1, 2, 3, 4, 5, 6],
    darnell: [0, 2, 4, 6],
    owen: [1, 3, 5, 7],
  };
  const room = 'Community room, Oakwood Commons (and online)';
  months.forEach((month, i) => {
    const who = Object.keys(CAME).filter((k) => CAME[k]!.includes(i));
    event(program.id, `Inspiration Session: ${THEMES[i]}`, 'inspiration', etAt(month, nthWeekday(month, 2, 2), 12), 60, room,
      'A lunchtime hour of stories and ideas from people living out their dreams. Bring a friend.', monthStartMs(startMonth) - 14 * 86400000, who);
  });
  event(program.id, 'Dream Manager Session: halfway check', 'dream_manager', etAt(months[4]!, nthWeekday(months[4]!, 4, 3), 17, 30), 45, 'Online',
    'A group session with the Dream Managers: what is working halfway through, and what to try next.', monthStartMs(months[3]!), ['alicia', 'grace', 'theo', 'sam', 'darnell']);
  event(program.id, 'Workshop: Budgeting for a dream', 'workshop', etAt(months[5]!, nthWeekday(months[5]!, 4, 3), 17, 30), 90, room,
    'Put a number on one dream and a plan to fund it.', monthStartMs(months[4]!), ['alicia', 'marcus', 'hana', 'tamsin', 'owen']);
  event(program.id, 'Closing celebration', 'other', etAt(months[9]!, nthWeekday(months[9]!, 4, 4), 17, 30), 120, room,
    'Ten months of dreams: stories, food and a toast to everyone who took part.', monthStartMs(months[7]!), []);
  earlyMonths.forEach((month, i) => {
    event(earlierId, `Inspiration Session: ${THEMES[i]}`, 'inspiration', etAt(month, nthWeekday(month, 2, 2), 12), 60, room,
      'A lunchtime hour of stories and ideas from people living out their dreams.', monthStartMs(earlyStart) - 14 * 86400000, i === 6 ? ['sam', 'darnell'] : ['alicia', 'sam', 'darnell']);
  });

  // ---- enrollments: every demo dreamer in this year's program; credits on for eight from the first month ----
  const insEnroll = db.prepare(`INSERT INTO program_enrollments (user_id, program_id, status, started_on, ended_on, drop_reason, drop_note, credits_on, credits_from_month, credits_on_at, credits_off_at, credits_off_note, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const creditsOnAt = iso(Math.min(now, etAt(startMonth, 2, 9)));
  const dropMonth = addMonths(current, -1);
  const dropAt = Math.min(now - 60000, etAt(dropMonth, 12, 10));
  const dropDay = lastDayOfMonth(dropMonth).slice(0, 8) + '12';
  const ON = new Set(['alicia', 'marcus', 'hana', 'tamsin', 'theo', 'lena', 'grace', 'sam']);
  for (const key of ['alicia', 'marcus', 'tamsin', 'owen', 'lena', 'darnell', 'hana', 'victor', 'grace', 'theo', 'sam']) {
    const u = user(key);
    const startedOn = u.joined_on!;
    const created = iso(Math.min(now, Date.parse(`${startedOn}T14:00:00Z`)));
    if (key === 'victor') {
      // Left the company last month: dropped with a reason and a note, credits turned off; nothing else removed.
      insEnroll.run(u.id, program.id, 'dropped', startedOn, dropDay, 'left_company', 'Took a job closer to family. Left on good terms and is welcome back any time.',
        0, startMonth, creditsOnAt, iso(dropAt), 'Left Annex.', directorId, created, iso(dropAt));
      db.prepare(`UPDATE dreamers SET status = 'dropped' WHERE user_id = ?`).run(u.id);
      continue;
    }
    const on = ON.has(key);
    const from = startedOn.slice(0, 7) > startMonth ? startedOn.slice(0, 7) : startMonth;
    insEnroll.run(u.id, program.id, 'enrolled', startedOn, null, null, '', on ? 1 : 0, on ? from : null, on ? (key === 'lena' ? created : creditsOnAt) : null, null, '', directorId, created, created);
  }
  // Alicia also took part in last year's program, which she completed.
  const alicia = user('alicia').id;
  insEnroll.run(alicia, earlierId, 'completed', `${earlyStart}-01`, lastDayOfMonth(earlyEnd), null, '', 1, earlyStart, iso(etAt(earlyStart, 2, 9)), null, '', directorId, iso(etAt(earlyStart, 1, 9)), iso(etAt(earlyEnd, 28, 9)));

  // ---- Director adjustments ----
  const insAdj = db.prepare(`INSERT INTO credit_adjustments (user_id, program_id, kind, month, amount, reason, reason_visible, created_by, created_at, undone_at, undone_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const adj = (key: string, programId: number, kind: AdjustmentKind, month: string | null, amount: number, reason: string, visible: boolean, at: number, undoneAt: number | null = null) =>
    insAdj.run(user(key).id, programId, kind, month, amount, reason, visible ? 1 : 0, directorId, iso(at), undoneAt == null ? null : iso(undoneAt), undoneAt == null ? null : directorId);
  // Last year's one-on-ones were kept outside the app, so the Director counted those months from the program's records
  // (all but one, when Alicia had no one-on-one). Visible reason.
  const setUp = ago(8, 3, 11);
  earlyMonths.forEach((month, i) => {
    if (i !== 6) adj('alicia', earlierId, 'count_month', month, 200, 'Counted from last year’s program records, kept before the app.', true, setUp);
  });
  adj('tamsin', program.id, 'add', null, 100, 'Thank you for hosting the August Inspiration Session.', true, ago(4, 20));
  adj('sam', program.id, 'count_month', months[1]!, 200, 'Covered an emergency call-out at the time of the May Inspiration Session.', false, ago(6, 4));
  adj('theo', program.id, 'remove', null, 200, 'Entered against the wrong person.', false, ago(2, 3), ago(2, 3) + 10 * 60000);

  // ---- withdrawal requests, in every state ----
  const dreamsOf = (userId: number) => db.prepare('SELECT dr.id, dr.title FROM dreams dr JOIN dreamers d ON d.id = dr.dreamer_id WHERE d.user_id = ? AND dr.is_focus = 1 AND dr.is_private = 0 ORDER BY dr.sort_order').all(userId) as { id: number; title: string }[];
  const insReq = db.prepare(`INSERT INTO credit_requests (user_id, dream_text, dream_id, amount, board, status, director_note, decided_by, decided_at, created_at, month) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const thisMonth = Math.min(now - 60000, Math.max(monthStartMs(current) + 3600000, now - 3 * 3600000)); // earlier today, within this month
  const REQUESTS: [string, number | 'now', number, number, CreditRequestStatus, BoardAnswer, number, string][] = [
    // who, months ago (or now), day, amount, status, Dream Board answer, which focus dream, the Director's note
    ['alicia', 7, 14, 400, 'approved', 'yes', 0, ''],
    ['alicia', 5, 10, 400, 'approved', 'not_yet', 1, 'Enjoy every minute.'],
    ['alicia', 2, 6, 400, 'approved', 'yes', 0, ''],
    ['marcus', 4, 18, 400, 'approved', 'yes', 0, ''],
    ['marcus', 1, 20, 200, 'returned', 'please_add', 1, 'Thanks, Marcus. November’s payroll had already closed when this came in. Please send it again this month and I’ll approve it then.'],
    ['tamsin', 3, 11, 200, 'returned', 'not_yet', 0, 'Happy to fund this. Could you add a sentence about what the credits will pay for, then send it again?'],
    ['victor', 4, 22, 400, 'approved', 'yes', 0, ''],
    ['hana', 2, 15, 200, 'cancelled', 'yes', 0, ''],
    ['theo', 1, 8, 200, 'approved', 'not_willing', 2, ''],
    ['sam', 'now', 0, 300, 'requested', 'yes', 0, ''],
    ['grace', 'now', 0, 200, 'requested', 'please_add', 1, ''],
  ];
  for (const [key, monthsAgo, day, amount, status, board, dreamIx, note] of REQUESTS) {
    const u = user(key).id;
    const dream = dreamsOf(u)[dreamIx]!;
    const created = monthsAgo === 'now' ? thisMonth : ago(monthsAgo, day, 9);
    const decided = status === 'requested' ? null : Math.min(now - 30000, created + (status === 'cancelled' ? 1 : 2) * 86400000 + 3600000);
    insReq.run(u, dream.title, dream.id, amount, board, status, note, decided == null ? null : status === 'cancelled' ? u : directorId, decided == null ? null : iso(decided), iso(created), monthOfInstant(created));
  }

  // Victor's unused credits were forfeited when he left (the policy), recorded as they stood that day.
  const victor = user('victor').id;
  const atDrop = computeCreditLedger(ledgerInputFor(db, victor, dropAt)).buckets.find((b) => b.programId === program.id);
  if (atDrop && atDrop.unused > 0) adj('victor', program.id, 'forfeit', null, atDrop.unused, 'Left Annex; unused credits are forfeited on separation.', false, dropAt);
}
