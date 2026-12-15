/**
 * CARE · Wheel of Life (/care). The dreamer's own view of the four CARE areas:
 * an interactive wheel (click or drag a quadrant to rate it, then save the
 * check-in), the latest values with deltas and sparklines, quick Commitment,
 * Follow Through and Satisfaction ratings (pick a number, then save), and the four lines over time.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useAuth } from '@/auth/AuthContext';
import { useCreateCheckIn, useOverview, useRatings, useSessions } from '@/api/hooks';
import { errorMessage } from '@/api/client';
import { useToast } from '@/components/toast';
import { Button, Card, CardHead, CategoryChip, ConfirmDialog, EmptyState, LoadingPage, PageHeader, PrivateChip, RatingInput, Segmented, SourceChip, Spinner, TextArea } from '@/components/ui';
import { announce } from '@/lib/page';
import { textShade } from '@/lib/color';
import { MultiTrendChart, Sparkline } from '@/components/charts';
import { WheelOfLife, type WheelValues } from '@/components/WheelOfLife';
import { IconArrowRight, IconChart, IconInfo, IconLock, IconSparkle, IconUnlock, IconWheel } from '@/components/icons';
import { UnlockDialog } from '@/features/shared/PrivacyControl';
import { CARE_CATEGORIES, CATEGORY_META, PROGRAM_CATEGORIES, type CareCategory, type ProgramCategory } from '@shared/care';
import type { CheckInInput, CoachingSession, LatestRating, RatingEntry, Snapshot } from '@shared/types';
import { fmtDate, plural, relativeTime } from '@/lib/format';
import { HiddenPrivateLine, NotePrivateWith, SessionDelta, ShareChoice, markHiddenPrivate, WhoCanSee, byTimeAsc, catVars, latestLine, privacyDefault, rememberPrivacy, savedToast, toTrendPoint, useNarrow, useTouch } from './CareShared';
import { CoveredDraft, useCovered, useCoveredParts, useLoadedOnce } from './drafts';

type Pending = Partial<Record<CareCategory, number>>;
type Range = '3m' | '6m' | 'all';

const RANGE_DAYS: Record<Range, number | null> = { '3m': 92, '6m': 183, all: null };
const NO_LATEST: Snapshot['latest'] = {};

/* ---------- Page ---------- */

export function CarePage() {
  const overview = useOverview('me');
  const ratings = useRatings('me');
  const sessions = useSessions('me');

  // Hiding private entries loads the overview again; the wheel and the quick cards keep what's being rated meanwhile.
  const loaded = useLoadedOnce(!!overview.data);
  if (!loaded) {
    if (overview.isLoading) return <LoadingPage label="Opening your wheel…" />;
    return (
      <div className="page">
        <PageHeader eyebrow="CARE" title="Wheel of Life" />
        <div className="callout callout-muted" role="alert"><IconInfo /><span>{errorMessage(overview.error)}</span></div>
      </div>
    );
  }

  const snapshot = overview.data?.snapshot;
  const latest = snapshot?.latest ?? NO_LATEST;
  const coachName = overview.data?.dreamer.coach?.name ?? null;
  const allSessions = [...(sessions.data ?? [])].sort(byTimeAsc);
  const lastSession = allSessions.filter((s) => s.status === 'completed').pop() ?? null;

  return (
    <div className="page dc-page" data-testid="care-page">
      <PageHeader
        eyebrow="CARE"
        title="Wheel of Life"
        lead="CARE stands for Contribution, Alignment, Relationships and Energy — four areas of a full life, each rated 0–10. Rate any of them whenever you like; your coach adds a reading in each session."
        actions={<Link to="/check-in" className="btn btn-primary" data-testid="care-full-checkin"><IconSparkle /> Full check-in</Link>}
      />

      {/* The page is long: these jump straight to its parts (and move focus there, for keyboards and screen readers). */}
      <nav className="dc-jump scroll-cue" aria-label="On this page" data-testid="care-jump">
        {[['dc-areas-head', 'The four areas'], ['dc-program-head', 'Commitment, follow through and satisfaction'], ['dc-over-time-head', 'Over time']].map(([id, label]) => (
          <a key={id} href={`#${id}`} className="dc-jump-link" onClick={(e) => {
            e.preventDefault();
            const el = document.getElementById(id!);
            if (!el) return;
            el.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
            el.focus({ preventScroll: true });
          }}>{label}</a>
        ))}
      </nav>

      <WheelSection latest={latest} lastSession={lastSession} />

      <section className="dc-section" aria-labelledby="dc-areas-head">
        <h2 id="dc-areas-head" tabIndex={-1} className="dc-section-title">The four areas</h2>
        <div className="grid grid-4 dc-cards">
          {CARE_CATEGORIES.map((c) => (
            <CategoryCard key={c} category={c} latest={latest[c]} refreshing={!snapshot} sessions={allSessions} ratings={ratings.data} loading={ratings.isLoading} />
          ))}
        </div>
      </section>

      <section className="dc-section" aria-labelledby="dc-program-head">
        <h2 id="dc-program-head" tabIndex={-1} className="dc-section-title">Commitment, follow through and satisfaction</h2>
        <p className="muted small dc-section-sub">Three program ratings, usually set together with {coachName ? coachName.split(' ')[0] : 'your coach'} in a session. Pick a number and save it to record where you are today.</p>
        <div className="grid grid-3 dc-cards">
          {PROGRAM_CATEGORIES.map((c) => (
            <QuickRatingCard key={c} category={c} latest={latest[c]} refreshing={!snapshot} sessions={allSessions} />
          ))}
        </div>
      </section>

      <OverTimeCard ratings={ratings.data} loading={ratings.isLoading} error={ratings.error} />
    </div>
  );
}

/* ---------- Wheel + pending check-in ---------- */

function WheelSection({ latest, lastSession }: { latest: Snapshot['latest']; lastSession: CoachingSession | null }) {
  const { auth } = useAuth();
  const { toast } = useToast();
  const create = useCreateCheckIn('me');
  const narrow = useNarrow(640);
  const touch = useTouch();

  const [pending, setPending] = useState<Pending>({});
  const [notes, setNotes] = useState<Partial<Record<CareCategory, string>>>({});
  const [priv, setPriv] = useState<Partial<Record<CareCategory, boolean>>>({});
  const [notePriv, setNotePriv] = useState<Partial<Record<CareCategory, boolean>>>({});
  const [compare, setCompare] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sideRef = useRef<HTMLDivElement>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  // On phones the wheel fills the card: its size follows the space there is, so each step of a rating is as wide
  // as it can be and the numbers on it stay readable. The area names sit in the corners, outside the drawing.
  const wheelBox = useRef<HTMLDivElement>(null);
  const [boxWidth, setBoxWidth] = useState(0);
  useEffect(() => {
    const el = wheelBox.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => setBoxWidth(Math.round(e!.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const wheelSize = narrow ? Math.max(180, Math.min(360, boxWidth || 300)) : 380;
  const [panelActions, setPanelActions] = useState<HTMLDivElement | null>(null);
  const [actionsBelow, setActionsBelow] = useState(true);

  // On narrow screens the pending panel sits under the wheel, below the fold. While its Save button is
  // still further down the page, a small bar (shown by CSS only when stacked) keeps the unsaved change visible.
  useEffect(() => {
    if (!panelActions) return;
    const io = new IntersectionObserver(([e]) => setActionsBelow(!!e && !e.isIntersecting && e.boundingClientRect.top > 0), { rootMargin: '0px 0px -64px 0px' });
    io.observe(panelActions);
    return () => io.disconnect();
  }, [panelActions]);

  /** Areas rated on the wheel and not saved yet. Picking the same number as before still counts (with a note, say). */
  const rated = CARE_CATEGORIES.filter((c) => pending[c] != null);
  // Ratings (or notes) that were private when private entries went out of view stay pending, covered, until shown again.
  const [covered, uncover] = useCoveredParts(rated.flatMap((c) => (priv[c] ? [c] : notePriv[c] && notes[c]?.trim() ? [`${c}-note`] : [])));
  // An area whose rating is covered is locked on the wheel: a press there must not change the value out of sight.
  const locked = useMemo(() => CARE_CATEGORIES.filter((c) => covered.has(c)), [covered]);
  const [lockedPress, setLockedPress] = useState<CareCategory | null>(null);
  const lockedHint = lockedPress && locked.includes(lockedPress) ? lockedPress : null;
  useEffect(() => {
    if (!lockedHint) return;
    const t = setTimeout(() => setLockedPress(null), 8000);
    return () => clearTimeout(t);
  }, [lockedHint]);
  const latestValues = useMemo<WheelValues>(() => Object.fromEntries(CARE_CATEGORIES.map((c) => [c, latest[c]?.value ?? null])) as WheelValues, [latest]);
  const wheelValues = useMemo<WheelValues>(() => ({ ...latestValues, ...Object.fromEntries(Object.entries(pending).filter(([c]) => !covered.has(c))) }), [latestValues, pending, covered]);

  const same = (c: CareCategory) => pending[c] === latestValues[c];
  const only = rated.length === 1 && !covered.has(rated[0]!) ? rated[0]! : null;
  const changeSummary = only
    ? `${CATEGORY_META[only].label} ${same(only) ? `${pending[only]}, same as before` : `${latestValues[only] != null ? `${latestValues[only]} → ` : ''}${pending[only]}`}`
    : `${plural(rated.length, 'area')} rated`;
  const anyNote = rated.some((c) => !!notes[c]?.trim());
  const anyRated = CARE_CATEGORIES.some((c) => latest[c]);

  const compareValues = useMemo<WheelValues | null>(() => {
    if (!lastSession) return null;
    const v: WheelValues = {};
    for (const c of CARE_CATEGORIES) if (lastSession.ratings[c] != null) v[c] = lastSession.ratings[c];
    return Object.keys(v).length ? v : null;
  }, [lastSession]);

  const setValue = (c: CareCategory, v: number) => {
    if (covered.has(c)) { setLockedPress(c); return; }
    setError(null);
    setLockedPress(null);
    // A newly rated area starts with the sharing choice last saved for it on this device.
    if (pending[c] == null && priv[c] == null && privacyDefault(`rating:${c}`)) setPriv((p) => ({ ...p, [c]: true }));
    if (pending[c] !== v) announce(`${CATEGORY_META[c].label} ${v}, not saved yet`);
    setPending((p) => ({ ...p, [c]: v }));
  };
  // Taking an area off the list drops its note and privacy with it, so rating it again starts afresh (in view).
  const without = <T,>(r: Partial<Record<CareCategory, T>>, c: CareCategory) => { const n = { ...r }; delete n[c]; return n; };
  const undo = (c: CareCategory) => {
    setPending((p) => without(p, c));
    setNotes((n) => without(n, c));
    setPriv((p) => without(p, c));
    setNotePriv((p) => without(p, c));
    uncover([c, `${c}-note`]);
  };
  const reset = () => { setPending({}); setNotes({}); setPriv({}); setNotePriv({}); setError(null); setConfirmDiscard(false); uncover(); };
  // Discarding a bare number is one tap; with a note written it asks first.
  const discard = () => { if (anyNote) setConfirmDiscard(true); else reset(); };

  const save = () => {
    if (!rated.length || create.isPending) return;
    const input: CheckInInput = {
      ratings: rated.map((c) => {
        const note = notes[c]?.trim();
        // A note on a private rating is private too.
        return { category: c, value: pending[c]!, isPrivate: !!priv[c], ...(note ? { note, notePrivate: !!notePriv[c] || !!priv[c] } : {}) };
      }),
    };
    const anyPrivate = input.ratings!.some((r) => r.isPrivate || r.notePrivate);
    const allPrivate = input.ratings!.every((r) => r.isPrivate);
    create.mutate(input, {
      onSuccess: () => {
        const names = rated.map((c) => CATEGORY_META[c].label);
        const list = names.length <= 2 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
        const [msg, kind, opts] = savedToast(auth, anyPrivate, `Check-in saved — ${list} updated.`, `Check-in saved — the private parts are only visible to you.`, allPrivate ? undefined : `Check-in saved — ${list} updated; the private parts are hidden right now.`);
        toast(msg, kind, opts);
        for (const r of input.ratings!) rememberPrivacy(`rating:${r.category}`, !!r.isPrivate);
        markHiddenPrivate(auth, input.ratings!.filter((r) => r.isPrivate).map((r) => `rating:${r.category}`));
        reset();
      },
      onError: (e) => setError(errorMessage(e)),
    });
  };

  return (
    <div className={`dc-wheel-grid${rated.length ? ' has-pending' : ''}`}>
      <Card className="dc-wheel-card" data-testid="care-wheel-card">
        <CardHead
          title="Your wheel right now"
          sub={anyRated ? `${touch ? 'Tap' : 'Click'} or drag inside a quadrant to set a new rating.` : `Nothing rated yet — ${touch ? 'tap' : 'click'} or drag inside a quadrant to begin.`}
        />
        <div className={`dc-wheel${narrow ? ' dc-wheel-fill' : ''}`} ref={wheelBox} data-testid="care-wheel">
          {narrow && (
            <div className="dc-wheel-names" aria-hidden>
              <span style={{ color: textShade(CATEGORY_META.energy.color) }}>{CATEGORY_META.energy.label}</span>
              <span style={{ color: textShade(CATEGORY_META.contribution.color) }}>{CATEGORY_META.contribution.label}</span>
            </div>
          )}
          <WheelOfLife
            values={wheelValues}
            compare={compare ? compareValues : null}
            size={wheelSize}
            onChange={setValue}
            locked={locked}
            onLocked={setLockedPress}
            showLabels={!narrow}
            showAreas={!narrow}
            valueLabel={!narrow && compare && compareValues ? 'Now' : undefined}
            compareLabel={!narrow && lastSession ? `Session ${lastSession.number} · ${fmtDate(lastSession.occurredAt)}` : undefined}
          />
          {narrow && (
            <div className="dc-wheel-names" aria-hidden>
              <span style={{ color: textShade(CATEGORY_META.relationships.color) }}>{CATEGORY_META.relationships.label}</span>
              <span style={{ color: textShade(CATEGORY_META.alignment.color) }}>{CATEGORY_META.alignment.label}</span>
            </div>
          )}
          {narrow && compare && compareValues && lastSession && (
            <p className="dc-wheel-key muted" data-testid="care-compare-key"><span className="dc-wheel-key-now" aria-hidden /> Now <span className="dc-wheel-key-then" aria-hidden /> Session {lastSession.number} · {fmtDate(lastSession.occurredAt)}</p>
          )}
        </div>
        {lockedHint && <LockedAreaHint category={lockedHint} />}
        {narrow && (
          <ul className="dc-areas" aria-label="CARE sub-areas">
            {CARE_CATEGORIES.map((c) => (
              <li key={c} style={catVars(c)}><span className="dc-area-dot" aria-hidden /><b>{CATEGORY_META[c].label}</b><span className="muted">{CATEGORY_META[c].areas.join(' · ')}</span></li>
            ))}
          </ul>
        )}
        <div className="dc-wheel-foot">
          {compareValues ? (
            <label className="dc-check">
              <input type="checkbox" checked={compare} onChange={(e) => setCompare(e.target.checked)} data-testid="care-compare-toggle" />
              <span>Compare with last coaching session <span className="muted">(Session {lastSession!.number}, {fmtDate(lastSession!.occurredAt)})</span></span>
            </label>
          ) : (
            <span className="muted small">Once you’ve had a coaching session, you’ll be able to overlay its readings here.</span>
          )}
        </div>
        {rated.length > 0 && actionsBelow && (
          <div className="action-bar dc-pending-bar" role="group" aria-label="Unsaved rating" data-testid="care-pending-bar">
            <span className="dc-pending-bar-text small">
              <b>{changeSummary}</b>
              <span>Not saved yet{rated.some((c) => priv[c]) ? ', only me' : ''} · <button type="button" className="dc-text-btn hit" onClick={() => sideRef.current?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' })} data-testid="care-pending-bar-review">Add a note</button></span>
            </span>
            <Button variant="ghost" onClick={discard} disabled={create.isPending} data-testid="care-pending-bar-discard">Discard</Button>
            <Button variant="primary" onClick={save} loading={create.isPending} data-testid="care-pending-bar-save">Save</Button>
          </div>
        )}
        <ConfirmDialog open={confirmDiscard} onClose={() => setConfirmDiscard(false)} onConfirm={reset} title="Discard this rating and its note?" body="The note you wrote hasn’t been saved." confirmLabel="Discard" cancelLabel="Keep editing" danger />
      </Card>

      <div className="dc-side" ref={sideRef}>
        {rated.length ? (
          <Card className="dc-pending" data-testid="care-pending-panel">
            <CardHead title="Save check-in" sub={`${plural(rated.length, 'area')} rated on the wheel. Add a note if you like, then save.`} />
            <div className="dc-pending-list">
              {rated.map((c) => {
                const m = CATEGORY_META[c];
                const prev = latestValues[c];
                const note = notes[c] ?? '';
                if (covered.has(c)) {
                  return (
                    <div key={c} className="dc-pending-item" style={catVars(c)} data-testid={`care-pending-${c}`}>
                      <div className="spread">
                        <CategoryChip category={c} />
                        <button type="button" className="dc-text-btn" onClick={() => undo(c)} data-testid={`care-pending-undo-${c}`}>Remove</button>
                      </div>
                      <CoveredDraft testId={`care-pending-covered-${c}`} />
                    </div>
                  );
                }
                return (
                  <div key={c} className="dc-pending-item" style={catVars(c)} data-testid={`care-pending-${c}`}>
                    <div className="spread">
                      <div className="row-wrap">
                        <CategoryChip category={c} />
                        <span className="small muted tnum">{prev != null && !same(c) ? `${prev} → ` : ''}<b className="dc-pending-value">{pending[c]}</b>{same(c) ? ' · same as before' : ''}</span>
                      </div>
                      <button type="button" className="dc-text-btn" onClick={() => undo(c)} data-testid={`care-pending-undo-${c}`}>{prev != null && !same(c) ? `Keep at ${prev}` : 'Remove'}</button>
                    </div>
                    <RatingInput value={pending[c] ?? null} onChange={(v) => { if (v != null) setValue(c, v); }} category={c} compact decimals />
                    {covered.has(`${c}-note`) ? <CoveredDraft testId={`care-pending-covered-note-${c}`} /> : (
                      <TextArea
                        value={note}
                        onChange={(e) => setNotes((n) => ({ ...n, [c]: e.target.value }))}
                        placeholder={`A note about your ${m.label.toLowerCase()} (optional)`}
                        aria-label={`${m.label} note`}
                        rows={2}
                        maxLength={4000}
                        disabled={create.isPending}
                        data-testid={`care-pending-note-${c}`}
                      />
                    )}
                    <div className="row-wrap dc-privacy-row">
                      <ShareChoice caption="Rating" testId={`care-pending-privacy-${c}`} value={!!priv[c]} onChange={(v) => setPriv((p) => ({ ...p, [c]: v }))} labels={[`${m.label} rating shared with coach`, `${m.label} rating private`]} />
                      {note.trim() && !covered.has(`${c}-note`) && (priv[c]
                        ? <span data-testid={`care-pending-note-privacy-${c}`}><NotePrivateWith parent="rating" /></span>
                        : <ShareChoice caption="Note" testId={`care-pending-note-privacy-${c}`} value={!!notePriv[c]} onChange={(v) => setNotePriv((p) => ({ ...p, [c]: v }))} labels={[`${m.label} note shared with coach`, `${m.label} note private`]} />)}
                    </div>
                  </div>
                );
              })}
            </div>
            <WhoCanSee />
            {error && <div className="callout callout-muted" role="alert"><IconInfo /><span>{error}</span></div>}
            <div className="dc-pending-actions" ref={setPanelActions}>
              <Button variant="ghost" onClick={discard} disabled={create.isPending} data-testid="care-pending-cancel">Discard</Button>
              <Button variant="primary" onClick={save} loading={create.isPending} data-testid="care-pending-save">Save check-in</Button>
            </div>
          </Card>
        ) : (
          <Card soft className="dc-hint" data-testid="care-wheel-hint">
            <div className="dc-hint-icon"><IconWheel /></div>
            <h3>Rate right on the wheel</h3>
            <p className="muted small">
              {touch ? 'Tap' : 'Click'} or drag inside any quadrant — the closer to the edge, the higher the rating. Areas you rate appear here so you can add a note and choose what to share before saving.
            </p>
            {anyRated && (
              <p className="muted small">
                Latest readings: {CARE_CATEGORIES.filter((c) => latest[c]).map((c) => `${CATEGORY_META[c].label} ${latest[c]!.value}${latest[c]!.isPrivate ? ' (private)' : ''}`).join(' · ')}.
              </p>
            )}
            <Link to="/check-in" className="dc-link" data-testid="care-hint-checkin">Prefer a form? Open the full check-in <IconArrowRight /></Link>
          </Card>
        )}
      </div>
    </div>
  );
}

/** Said when a press lands on an area whose private draft is covered: the wheel leaves it as it is. */
function LockedAreaHint({ category }: { category: CareCategory }) {
  const { unlockPrivate } = useAuth();
  const [asking, setAsking] = useState(false);
  return (
    <div className="callout callout-private dc-covered dc-wheel-locked" role="status" data-testid="care-wheel-locked">
      <IconLock />
      <div className="dc-covered-body">
        <span>{CATEGORY_META[category].label} has a private draft that’s hidden right now — show private entries to change it.</span>
        <Button variant="secondary" size="sm" onClick={() => setAsking(true)} data-testid="care-wheel-locked-show"><IconUnlock /> Show private entries</Button>
      </div>
      <UnlockDialog open={asking} onClose={() => setAsking(false)} onUnlock={unlockPrivate} />
    </div>
  );
}

/* ---------- Category cards ---------- */

function CategoryCard({ category, latest, refreshing, sessions, ratings, loading }: { category: CareCategory; latest: LatestRating | undefined; refreshing: boolean; sessions: CoachingSession[]; ratings: RatingEntry[] | undefined; loading: boolean }) {
  const m = CATEGORY_META[category];
  const values = useMemo(() => (ratings ?? []).filter((r) => r.category === category).sort(byTimeAsc).slice(-10).map((r) => r.value), [ratings, category]);
  return (
    <Card className="dc-cat-card" style={catVars(category)} data-testid={`care-card-${category}`}>
      <div className="spread">
        <CategoryChip category={category} />
        {latest && <SourceChip source={latest.source} />}
      </div>
      <div className="dc-cat-value-row">
        <span className="dc-cat-value tnum" data-testid={`care-card-value-${category}`}>{latest ? latest.value : refreshing ? '…' : '–'}</span>
        <span className="dc-cat-of">/ 10</span>
        {latest && <SessionDelta entry={latest} sessions={sessions} />}
        {latest?.isPrivate && <span className="dc-cat-private" data-testid={`care-card-private-${category}`}><PrivateChip /></span>}
      </div>
      <div className="dc-cat-meta muted small">
        {latest ? `${latest.source === 'session' ? 'Session' : 'Self check-in'} · ${relativeTime(latest.occurredAt)}` : refreshing ? '\u00a0' : 'Not rated yet'}
      </div>
      <HiddenPrivateLine keys={[`rating:${category}`]} what="rating" testId={`care-card-hidden-${category}`} />
      <div className="dc-cat-spark" aria-label={values.length >= 2 ? `Last ${values.length} ${m.label} ratings` : undefined}>
        {loading ? <Spinner /> : values.length >= 2 ? <Sparkline values={values} color={m.color} width={120} height={28} max={10} /> : <span className="muted tiny">{values.length === 1 ? 'One entry so far' : 'No entries yet'}</span>}
        {values.length >= 2 && <span className="muted tiny">last {values.length}</span>}
      </div>
      <div className="dc-cat-areas muted tiny">{m.areas.join(' · ')}</div>
      <Link to={`/care/${category}`} className="dc-link dc-cat-link" data-testid={`care-card-history-${category}`}>History <IconArrowRight /></Link>
    </Card>
  );
}

/** Commitment / Follow Through / Satisfaction: picking a number starts a draft; nothing is recorded until Save. */
function QuickRatingCard({ category, latest, refreshing, sessions }: { category: ProgramCategory; latest: LatestRating | undefined; refreshing: boolean; sessions: CoachingSession[] }) {
  const { auth } = useAuth();
  const { toast } = useToast();
  const create = useCreateCheckIn('me');
  const m = CATEGORY_META[category];
  const [value, setValue] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [priv, setPriv] = useState(() => privacyDefault(`rating:${category}`));
  const [notePriv, setNotePriv] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const text = note.trim();
  // A private draft (or private note) stays here, covered, while private entries are hidden.
  const [covered, uncover] = useCovered(value != null && priv);
  const [noteCovered, uncoverNote] = useCovered(value != null && !priv && notePriv && !!text);

  const pick = (v: number | null) => { if (v != null) { setError(null); setValue(v); } };
  const reset = () => { setValue(null); setNote(''); setPriv(privacyDefault(`rating:${category}`)); setNotePriv(false); setError(null); uncover(); uncoverNote(); };

  const save = () => {
    if (value == null || create.isPending) return;
    const anyPrivate = priv || (!!text && notePriv);
    create.mutate({ ratings: [{ category, value, isPrivate: priv, ...(text ? { note: text, notePrivate: notePriv || priv } : {}) }] }, {
      onSuccess: () => {
        const [msg, kind, opts] = savedToast(auth, anyPrivate, `${m.label} saved: ${value}.`, priv ? `${m.label} saved as private — only you can see it.` : `${m.label} saved: ${value}. Your note is private — only you can see it.`, priv ? undefined : `${m.label} saved: ${value}. Your private note is hidden right now.`);
        toast(msg, kind, opts);
        rememberPrivacy(`rating:${category}`, priv);
        if (priv) markHiddenPrivate(auth, [`rating:${category}`]);
        reset();
      },
      onError: (e) => setError(errorMessage(e)),
    });
  };

  return (
    <Card className="dc-quick-card" style={catVars(category)} data-testid={`care-quick-${category}`}>
      <div className="spread">
        <CategoryChip category={category} />
        <Link to={`/care/${category}`} className="dc-link" data-testid={`care-quick-history-${category}`}>History <IconArrowRight /></Link>
      </div>
      <p className="dc-quick-prompt">{m.prompt}</p>
      <div className="dc-cat-value-row">
        <span className="dc-cat-value tnum" data-testid={`care-quick-value-${category}`}>{latest ? latest.value : refreshing ? '…' : '–'}</span>
        <span className="dc-cat-of">/ 10</span>
        {latest && <SessionDelta entry={latest} sessions={sessions} />}
        {latest?.isPrivate && <span className="dc-cat-private" data-testid={`care-quick-private-${category}`}><PrivateChip /></span>}
        <span className="muted small dc-quick-when">{latest ? latestLine(latest) : refreshing ? '' : 'Not rated yet'}</span>
      </div>
      <HiddenPrivateLine keys={[`rating:${category}`]} what="rating" testId={`care-quick-hidden-${category}`} />
      <div className={`dc-quick-input${create.isPending ? ' is-busy' : ''}`} aria-busy={create.isPending || undefined} data-testid={`care-quick-input-${category}`}>
        <RatingInput value={(covered ? null : value) ?? latest?.value ?? null} onChange={pick} category={category} compact label={`Rate your ${m.label.toLowerCase()} today`} disabled={create.isPending || covered} decimals />
      </div>
      {value == null ? (
        <div className="muted tiny">Pick a number for today — you can add a note before you save it.</div>
      ) : (
        <div className="dc-quick-draft" data-testid={`care-quick-draft-${category}`}>
          {covered ? <CoveredDraft testId={`care-quick-covered-${category}`} /> : (
            <>
              <div className="small tnum">{latest ? `${latest.value} → ` : ''}<b>{value}</b> <span className="muted">· not saved yet</span></div>
              {noteCovered ? <CoveredDraft testId={`care-quick-covered-note-${category}`} /> : <TextArea value={note} onChange={(e) => setNote(e.target.value)} placeholder="What’s behind this number? (optional)" aria-label={`${m.label} note`} rows={2} maxLength={4000} disabled={create.isPending} data-testid={`care-quick-note-${category}`} />}
              <div className="row-wrap dc-privacy-row">
                <ShareChoice caption="Rating" testId={`care-quick-privacy-${category}`} value={priv} onChange={setPriv} labels={[`${m.label} rating shared with coach`, `${m.label} rating private`]} />
                {text && !noteCovered && (priv
                  ? <span data-testid={`care-quick-note-privacy-${category}`}><NotePrivateWith parent="rating" /></span>
                  : <ShareChoice caption="Note" testId={`care-quick-note-privacy-${category}`} value={notePriv} onChange={setNotePriv} labels={[`${m.label} note shared with coach`, `${m.label} note private`]} />)}
              </div>
            </>
          )}
          {error && <div className="callout callout-muted" role="alert"><IconInfo /><span>{error}</span></div>}
          <div className="dc-pending-actions">
            <Button variant="ghost" onClick={reset} disabled={create.isPending} data-testid={`care-quick-cancel-${category}`}>Cancel</Button>
            <Button variant="primary" onClick={save} loading={create.isPending} data-testid={`care-quick-save-${category}`}>Save {m.label.toLowerCase()}</Button>
          </div>
        </div>
      )}
    </Card>
  );
}

/* ---------- Over time ---------- */

function OverTimeCard({ ratings, loading, error }: { ratings: RatingEntry[] | undefined; loading: boolean; error: unknown }) {
  const [range, setRange] = useState<Range>('all');
  const series = useMemo(() => {
    const days = RANGE_DAYS[range];
    const cutoff = days ? Date.now() - days * 86400000 : null;
    return CARE_CATEGORIES.map((c) => ({
      category: c,
      points: (ratings ?? []).filter((r) => r.category === c && (cutoff == null || new Date(r.occurredAt).getTime() >= cutoff)).sort(byTimeAsc).map(toTrendPoint),
    }));
  }, [ratings, range]);
  const total = series.reduce((n, s) => n + s.points.length, 0);
  const careTotal = (ratings ?? []).filter((r) => CARE_CATEGORIES.includes(r.category as CareCategory)).length;

  return (
    <Card className="dc-section dc-over-time" data-testid="care-over-time">
      <CardHead
        title={<span id="dc-over-time-head" tabIndex={-1}>Over time</span>}
        sub="All four CARE areas on one 0–10 scale, from coaching sessions and self check-ins alike."
        actions={careTotal > 0 && <Segmented value={range} onChange={setRange} ariaLabel="Time range" options={[{ value: '3m', label: '3 months' }, { value: '6m', label: '6 months' }, { value: 'all', label: 'All' }]} />}
      />
      {loading ? (
        <div className="loading-page" style={{ minHeight: 200 }}><Spinner /> <span>Loading your history…</span></div>
      ) : error ? (
        <div className="callout callout-muted" role="alert"><IconInfo /><span>{errorMessage(error)}</span></div>
      ) : careTotal === 0 ? (
        <EmptyState icon={<IconChart />} title="Your trends will appear here" action={<Link to="/check-in" className="btn btn-primary">Check in</Link>}>
          Rate an area on the wheel above or make a full check-in — each entry becomes a point on these lines.
        </EmptyState>
      ) : total === 0 ? (
        <EmptyState icon={<IconChart />} title="Nothing in this range yet">Try a longer range, or rate an area on the wheel to add today’s point.</EmptyState>
      ) : (
        <>
          <MultiTrendChart series={series} height={280} />
          <p className="muted tiny dc-chart-note">Every point here is one rating. Open a category’s history to see coaching sessions (solid) and self check-ins (hollow) told apart, with the notes behind each point.</p>
        </>
      )}
    </Card>
  );
}
