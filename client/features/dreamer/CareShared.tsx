/**
 * Small pieces shared by the dreamer-care pages (CarePage, CategoryHistoryPage,
 * CheckInPage). Everything here is the dreamer's own data (`'me'`), so privacy
 * controls are allowed; the server already decides what the viewer may see.
 */
import { useEffect, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { Link } from 'react-router';
import { CATEGORY_META, type RatingCategory } from '@shared/care';
import type { AuthState, CoachingSession, LatestRating, RatingEntry } from '@shared/types';
import type { TrendPoint } from '@/components/charts';
import { Chip, Delta, PrivacyToggle } from '@/components/ui';
import { useOverview } from '@/api/hooks';
import { WHO_CAN_SEE_PATH } from '@/app/routes';
import type { ToastOptions } from '@/components/toast';
import { PRIVATE_HIDDEN_MSG, askShowPrivate, showPrivateOption } from '@/features/shared/PrivacyControl';
import { useAuth } from '@/auth/AuthContext';
import { IconLock } from '@/components/icons';
import { fmtDate } from '@/lib/format';
import { sessionBaseline } from '@/lib/sessionDelta';

export { PRIVATE_HIDDEN_MSG };

/**
 * The toast to show after something was saved, depending on whether any part of it is private. `partlyHidden` is
 * for a save that is only partly private, while private entries are hidden: it says the shared parts went through
 * rather than that everything was saved as private. The third item goes to `toast` as its options: a "Show"
 * button when what was saved is out of sight.
 */
export function savedToast(auth: AuthState | null, anyPrivate: boolean, sharedMessage: string, privateMessage: string, partlyHidden?: string): [string, 'success' | 'private', ToastOptions | undefined] {
  if (!anyPrivate) return [sharedMessage, 'success', undefined];
  return [auth?.privateUnlocked ? privateMessage : partlyHidden ?? PRIVATE_HIDDEN_MSG, 'private', showPrivateOption(auth)];
}

/** CSS variables for a category's color + tint, for use on `style`. */
export function catVars(category: RatingCategory): CSSProperties {
  const m = CATEGORY_META[category];
  return { '--dc-color': m.color, '--dc-tint': m.tint } as CSSProperties;
}

export function toTrendPoint(e: RatingEntry): TrendPoint {
  return { at: e.occurredAt, value: e.value, source: e.source, isPrivate: e.isPrivate, note: e.note?.body ?? null };
}

/**
 * Who recorded a session entry, for the SourceChip ("Session · Daniel Okafor"). A value whose session was
 * later removed (sessionId null) is just "Coaching session".
 */
export function coachNameFor(e: RatingEntry): string | undefined {
  return e.source === 'session' && e.sessionId != null && e.recordedBy.role !== 'dreamer' ? e.recordedBy.name : undefined;
}

/**
 * A current value's change, measured against a coaching session and labelled the way the coach's overview
 * labels it ("▲ 1 vs S8", "▼ 2 since S9"), so both see the same numbers. `sessions` oldest first.
 */
export function SessionDelta({ entry, sessions }: { entry: Pick<LatestRating, 'category' | 'value' | 'occurredAt' | 'source'>; sessions: CoachingSession[] }) {
  const base = sessionBaseline(sessions, entry.occurredAt, entry.source === 'session', (s) => s.ratings[entry.category]);
  if (!base) return null;
  return (
    <span className="dc-cat-delta" data-testid="care-delta">
      <Delta value={entry.value - base.value} digits={0} /> <span className="muted tiny">{base.label}</span>
    </span>
  );
}

export { privacyDefault, rememberPrivacy } from '@/lib/prefs';

/** The dreamer's coach, by first name, for sharing controls ("Maya can see"). Undefined until known. */
export function useCoachFirstName(): string | undefined {
  return useOverview('me').data?.dreamer.coach?.name.split(' ')[0] || undefined;
}

/**
 * A sharing switch with a caption saying what it is for ("Rating", "Note"): two of them often sit side by side and
 * would otherwise read the same. `testId` goes on a wrapper that holds only the switch.
 */
export function ShareChoice({ caption, value, onChange, labels, testId, disabled, explain }: { caption?: string; value: boolean; onChange: (v: boolean) => void; labels?: [string, string]; testId?: string; disabled?: boolean; explain?: ReactNode | ((isPrivate: boolean) => ReactNode) }) {
  const coach = useCoachFirstName();
  return (
    <span className="dc-share">
      {caption && <span className="dc-share-cap" aria-hidden>{caption}</span>}
      <span data-testid={testId}><PrivacyToggle size="sm" value={value} onChange={onChange} labels={labels} coachName={coach} disabled={disabled} explain={explain} /></span>
    </span>
  );
}

/** One line under a form's sharing switches, with the way to the full explanation. */
export function WhoCanSee({ children }: { children?: ReactNode }) {
  const coach = useCoachFirstName();
  return (
    <p className="dc-who muted">
      {children ?? <>{coach ?? 'Your coach'} and the Director can read what you share. “Only me” stays with you.</>}{' '}
      <Link to={WHO_CAN_SEE_PATH} className="dc-who-link">Who can see what?</Link>
    </p>
  );
}

/*
 * Private saves made while private entries are hidden. The server (rightly) says nothing about hidden entries, so
 * a card would keep showing the older shared value and the save would look as if it had failed. The page that
 * saved remembers it here (in memory only, per person, until the tab reloads) and the card says so.
 * Keys: "rating:energy", "dream:12".
 */
const hiddenSaves = new Set<string>();
const hiddenListeners = new Set<() => void>();
let hiddenVersion = 0;
const subscribeHidden = (fn: () => void) => { hiddenListeners.add(fn); return () => { hiddenListeners.delete(fn); }; };
export function markHiddenPrivate(auth: AuthState | null, keys: string[]) {
  if (!auth || !keys.length) return;
  for (const k of keys) rememberPrivate(auth, k, true);
  if (auth.privateUnlocked) return;
  for (const k of keys) hiddenSaves.add(`${auth.user.id}:${k}`);
  hiddenVersion++;
  hiddenListeners.forEach((fn) => fn());
}

/**
 * What this device remembers about private things existing (never what they are), so that after signing in again a
 * screen can still say "your Only-me dreams are hidden" instead of looking as if they were lost. The server tells a
 * dreamer in hidden mode exactly what it tells their coach (DECISIONS #6), so this can only be known here: from a
 * private save made on this device, or from the last time private entries were showing on it.
 * Keys: "dreams" (any Only-me dream), "dream:12" (any private entry in that dream's journal).
 */
const hintStore = (uid: number) => `dc:private-hints:${uid}`;
function readHints(uid: number): Record<string, boolean> {
  try { const o = JSON.parse(window.localStorage.getItem(hintStore(uid)) ?? '{}') as unknown; return o && typeof o === 'object' ? (o as Record<string, boolean>) : {}; } catch { return {}; }
}
export function rememberPrivate(auth: AuthState | null, key: string, has: boolean) {
  if (!auth) return;
  const hints = readHints(auth.user.id);
  if (hints[key] === has) return;
  hints[key] = has;
  try { window.localStorage.setItem(hintStore(auth.user.id), JSON.stringify(hints)); } catch { /* not remembered */ }
  hiddenVersion++;
  hiddenListeners.forEach((fn) => fn());
}
/** true / false when this device knows; undefined when it has never seen this person's private entries. */
export const knownPrivate = (auth: AuthState | null, key: string): boolean | undefined => (auth ? readHints(auth.user.id)[key] : undefined);

/**
 * "Your Only-me dreams are hidden on this screen. Show": always there while private entries are hidden, unless this
 * device knows there is nothing to hide. `unknownText` is the gentler wording for a device that cannot know.
 */
export function PrivateHiddenHint({ hintKey, text, unknownText, testId }: { hintKey: string; text: string; /** Leave out to say nothing when this device does not know. */ unknownText?: string; testId: string }) {
  const { auth } = useAuth();
  useSyncExternalStore(subscribeHidden, () => hiddenVersion);
  if (!auth || auth.privateUnlocked) return null;
  const known = knownPrivate(auth, hintKey);
  const line = known ? text : known === undefined ? unknownText : undefined;
  if (!line) return null;
  return (
    <p className="dc-hidden-line" data-testid={testId}>
      <IconLock /><span>{line}</span>
      <button type="button" className="dc-text-btn dc-show-btn" onClick={askShowPrivate}>Show</button>
    </p>
  );
}
/** "A newer private update is hidden · Show", when one of `keys` was saved privately out of sight. */
export function HiddenPrivateLine({ keys, what = 'update', testId = 'hidden-private-line' }: { keys: string[]; what?: string; testId?: string }) {
  const { auth } = useAuth();
  useSyncExternalStore(subscribeHidden, () => hiddenVersion);
  if (!auth || auth.privateUnlocked || !keys.some((k) => hiddenSaves.has(`${auth.user.id}:${k}`))) return null;
  return (
    <p className="dc-hidden-line" data-testid={testId}>
      <IconLock /><span>A newer private {what} is hidden.</span>
      <button type="button" className="dc-text-btn hit" onClick={askShowPrivate}>Show</button>
    </p>
  );
}

/** Stands in for a note's own switch while its rating or progress update is private: the note is private with it. */
export function NotePrivateWith({ parent }: { parent: 'rating' | 'update' }) {
  return <Chip className="chip-private"><IconLock /> Note private with its {parent}</Chip>;
}

/** "Session · Oct 14" / "Self check-in · Oct 14". */
export function latestLine(l: LatestRating): string {
  return `${l.source === 'session' ? 'Coaching session' : 'Self check-in'} · ${fmtDate(l.occurredAt)}`;
}

/** Sort ratings oldest first (the API already does, but callers may merge lists). */
export const byTimeAsc = <T extends { occurredAt: string }>(a: T, b: T) => a.occurredAt.localeCompare(b.occurredAt);

/**
 * A quiet, factual sentence about a category's recent range, e.g.
 * "Your Energy ranged 4–8 across 9 entries over the last 90 days."
 */
export function rangeInsight(category: RatingCategory, entries: RatingEntry[], now = Date.now()): string | null {
  const label = CATEGORY_META[category].label;
  const cutoff = now - 90 * 86400000;
  const recent = entries.filter((e) => new Date(e.occurredAt).getTime() >= cutoff);
  const pool = recent.length >= 2 ? recent : entries;
  if (pool.length < 2) return null;
  const values = pool.map((e) => e.value);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const sessions = pool.filter((e) => e.source === 'session').length;
  const selfs = pool.length - sessions;
  const mix = sessions && selfs ? ` (${sessions} from coaching sessions, ${selfs} self check-in${selfs === 1 ? '' : 's'})` : '';
  const window = recent.length >= 2 ? 'over the last 90 days' : `since ${fmtDate(pool[0]!.occurredAt)}`;
  const n = `${pool.length} entries`;
  if (lo === hi) return `Your ${label} has held steady at ${lo} across ${n} ${window}${mix}.`;
  return `Your ${label} ranged ${lo}–${hi} across ${n} ${window}${mix}.`;
}

/** Whether a media query matches; re-evaluates when it changes. */
function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(() => (typeof window !== 'undefined' ? window.matchMedia(query).matches : false));
  useEffect(() => {
    const mq = window.matchMedia(query);
    const h = (e: MediaQueryListEvent) => setMatches(e.matches);
    setMatches(mq.matches);
    mq.addEventListener('change', h);
    return () => mq.removeEventListener('change', h);
  }, [query]);
  return matches;
}

/** True below the given width. Used to simplify the wheel on phones. */
export const useNarrow = (maxWidth = 640) => useMedia(`(max-width: ${maxWidth}px)`);

/** True on touch-first devices, so instructions say "tap" rather than "click" or "hover". */
export const useTouch = () => useMedia('(pointer: coarse)');

/** The value badge used in entry lists: a number on the category's tint. */
export function ValueBadge({ category, value, large }: { category: RatingCategory; value: number; large?: boolean }) {
  return (
    <span className={`dc-val tnum${large ? ' dc-val-lg' : ''}`} style={catVars(category)} aria-label={`${CATEGORY_META[category].label} ${value}`}>
      {value}
    </span>
  );
}
