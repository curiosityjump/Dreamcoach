/**
 * Self check-in (/check-in). Rate any subset of the CARE areas (plus Commitment,
 * Follow Through and Satisfaction), update progress on any dream, and write an overall
 * reflection — each piece with its own privacy. One save creates one check-in.
 */
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useAuth } from '@/auth/AuthContext';
import { useCreateCheckIn, useDreams, useOverview } from '@/api/hooks';
import { errorMessage, post } from '@/api/client';
import { useQueryClient } from '@tanstack/react-query';
import { useToast } from '@/components/toast';
import { Bar, Button, Card, DiscardGuard, LoadingPage, PageHeader, PercentInput, PrivateChip, RatingInput, TextArea } from '@/components/ui';
import { IconArrowLeft, IconCalendar, IconInfo, IconStar, IconX } from '@/components/icons';
import { CARE_CATEGORIES, CATEGORY_META, PROGRAM_CATEGORIES, isRatingCategory, type RatingCategory } from '@shared/care';
import { timelineLabel } from '@shared/dreams';
import { fmtSignedScore } from '@shared/score';
import { ONLY_ME_DREAM_LINE } from '@/features/dreams/DreamChips';
import type { CheckInInput, Dream, LatestRating } from '@shared/types';
import { fmtDate, plural, toLocalInputValue } from '@/lib/format';
import { NotePrivateWith, ShareChoice, WhoCanSee, catVars, markHiddenPrivate, privacyDefault, rememberPrivacy, savedToast } from './CareShared';
import { CoveredDraft, DraftRestored, useCoveredParts, useLastKnown, useLoadedOnce, useStoredDraft } from './drafts';

interface RatingDraft { value: number | null; note: string; isPrivate: boolean; notePrivate: boolean }
/**
 * `touched`: the dreamer moved the value. Until then it is the dream's progress as shown right now, so hiding or
 * showing private entries moves it too, and saving never shares a private value the dreamer didn't choose.
 */
interface ProgressDraft { value: number; touched: boolean; note: string; isPrivate: boolean; notePrivate: boolean }

/** A new card starts with the sharing choice last saved for that area (or for dream progress) on this device. */
const emptyRating = (c: RatingCategory): RatingDraft => ({ value: null, note: '', isPrivate: privacyDefault(`rating:${c}`), notePrivate: false });
/** `onlyMe`: the dream is only for the dreamer, so its update is too. */
const emptyProgress = (onlyMe = false): ProgressDraft => ({ value: 0, touched: false, note: '', isPrivate: onlyMe || privacyDefault('progress'), notePrivate: false });

/**
 * What is kept in the tab while a check-in is being written (see `useStoredDraft`). Private ratings, updates,
 * notes and reflections are left out, so nothing private is ever written to storage.
 */
interface StoredCheckIn {
  ratings: Partial<Record<RatingCategory, { value: number | null; note: string }>>;
  progress: Record<number, { value: number; touched: boolean; note: string }>;
  reflection: string;
}
const storedHasContent = (d: StoredCheckIn | null): d is StoredCheckIn =>
  !!d && (!!d.reflection || Object.values(d.ratings ?? {}).some((r) => r && (r.value != null || r.note)) || Object.values(d.progress ?? {}).some((p) => p.touched || p.note));

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The value a progress draft holds: the dreamer's own, or the dream's shown progress (null while it loads again). */
const progressValue = (d: ProgressDraft, dream: Dream, refreshing: boolean): number | null => (d.touched ? d.value : refreshing ? null : dream.progress ?? 0);
/** An untouched value taken from a private update, about to be saved as a shared one: the dreamer chooses first. */
const needsChoice = (d: ProgressDraft, dream: Dream, refreshing: boolean) => !d.touched && !d.isPrivate && !refreshing && !!dream.progressIsPrivate;

/** The server takes dates up to a few minutes ahead (clocks differ); later ones are still to come. */
const FUTURE_SLACK_MS = 5 * 60 * 1000;

/** The private part of a draft, to cover if private entries go out of view: all of it, or just its note. */
function privatePart(key: string, d: RatingDraft | ProgressDraft | undefined, hasValue: boolean): string[] {
  if (!d) return [];
  const hasNote = d.note.trim().length > 0;
  if (d.isPrivate) return hasValue || hasNote ? [key] : [];
  return d.notePrivate && hasNote ? [`${key}-note`] : [];
}

function fromQuery(params: URLSearchParams): RatingCategory[] {
  return (params.get('category') ?? '').split(',').map((s) => s.trim()).filter(isRatingCategory);
}

/* ---------- Page ---------- */

export function CheckInPage() {
  const overview = useOverview('me');
  const dreams = useDreams('me');

  // Hiding private entries loads all of this again; the form stays, with what's typed, while it does.
  const loaded = useLoadedOnce(!!overview.data && !dreams.isLoading);
  if (!loaded) {
    if (overview.isLoading || dreams.isLoading) return <LoadingPage label="Getting ready…" />;
    return (
      <div className="page page-narrow">
        <PageHeader eyebrow="Self check-in" title="Check in" />
        <div className="callout callout-muted" role="alert"><IconInfo /><span>{errorMessage(overview.error)}</span></div>
      </div>
    );
  }
  return <CheckInForm latest={overview.data?.snapshot.latest} dreams={dreams.data ?? overview.data?.snapshot.dreams} />;
}

/** `latest` and `dreams` are undefined while they load again. */
function CheckInForm({ latest, dreams: current }: { latest: Partial<Record<RatingCategory, LatestRating>> | undefined; dreams: Dream[] | undefined }) {
  const { auth } = useAuth();
  const { toast } = useToast();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const create = useCreateCheckIn('me');
  const qc = useQueryClient();
  // While the dreams load again their cards stay, by title; what they hold (progress) waits for the fresh data.
  const dreams = useLastKnown(current) ?? [];
  const refreshing = !latest || !current;

  // A reload (or the phone dropping the page in the background) brings back what was being written.
  const [storedRaw, store] = useStoredDraft<StoredCheckIn>('check-in');
  const stored = storedHasContent(storedRaw) ? storedRaw : null;
  const storedRatings = (): [RatingCategory, RatingDraft][] => Object.entries(stored?.ratings ?? {}).filter(([c]) => isRatingCategory(c)).map(([c, r]) => [c as RatingCategory, { ...emptyRating(c as RatingCategory), isPrivate: false, value: r!.value, note: r!.note }]);
  const storedProgress = (): [number, ProgressDraft][] => Object.entries(stored?.progress ?? {}).filter(([id]) => dreams.some((d) => d.id === Number(id))).map(([id, p]) => [Number(id), { ...emptyProgress(), isPrivate: false, ...p }]);
  const [restored, setRestored] = useState(!!stored);

  const [selected, setSelected] = useState<RatingCategory[]>(() => [...new Set([...fromQuery(params), ...storedRatings().map(([c]) => c)])]);
  const [ratings, setRatings] = useState<Partial<Record<RatingCategory, RatingDraft>>>(() => Object.fromEntries([...fromQuery(params).map((c): [RatingCategory, RatingDraft] => [c, emptyRating(c)]), ...storedRatings()]));
  const [selectedDreams, setSelectedDreams] = useState<number[]>(() => {
    const id = Number(params.get('dream'));
    return [...new Set([...(id && dreams.some((d) => d.id === id) ? [id] : []), ...storedProgress().map(([d]) => d)])];
  });
  const [progress, setProgress] = useState<Record<number, ProgressDraft>>(() => {
    const id = Number(params.get('dream'));
    const d = dreams.find((x) => x.id === id);
    return { ...(d ? { [d.id]: emptyProgress(d.isPrivate) } : {}), ...Object.fromEntries(storedProgress()) };
  });
  const [reflection, setReflection] = useState(stored?.reflection ?? '');
  const [reflectionPrivate, setReflectionPrivate] = useState(() => privacyDefault('reflection'));
  // The card to bring into view: the one just added, or the first one when the page opens with cards already chosen.
  const [reveal, setReveal] = useState<{ key: string; focus: boolean } | null>(() => {
    const first = fromQuery(params)[0];
    const id = Number(params.get('dream'));
    return first ? { key: `rating-${first}`, focus: false } : id ? { key: `dream-${id}`, focus: false } : null;
  });
  const cardsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!reveal) return;
    // After the page's own scroll reset (a new page opens at the top), bring the card up under the top bar.
    const frame = requestAnimationFrame(() => {
      const card = cardsRef.current?.querySelector<HTMLElement>(`[data-card="${reveal.key}"]`);
      if (!card) return;
      card.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
      if (reveal.focus) card.querySelector<HTMLElement>('[role="radio"][tabindex="0"], input[type="range"]')?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [reveal]);
  const [showDate, setShowDate] = useState(false);
  const [when, setWhen] = useState(() => toLocalInputValue(new Date().toISOString()));
  const [error, setError] = useState<string | null>(null);

  // The server's order. Focus dreams are offered first; "More dreams" shows the other active and on-hold ones.
  const sortedDreams = dreams;
  const [moreDreams, setMoreDreams] = useState(false);
  const focusDreams = sortedDreams.filter((d) => d.isFocus);
  const otherDreams = sortedDreams.filter((d) => !d.isFocus && (d.status === 'active' || d.status === 'on_hold' || selectedDreams.includes(d.id)));
  const showOthers = moreDreams || focusDreams.length === 0;
  const offeredDreams = sortedDreams.filter((d) => d.isFocus || (otherDreams.includes(d) && (showOthers || selectedDreams.includes(d.id))));
  const hiddenOthers = otherDreams.filter((d) => !offeredDreams.includes(d)).length;

  const toggleCategory = (c: RatingCategory) => {
    setError(null);
    if (!selected.includes(c)) setReveal({ key: `rating-${c}`, focus: true });
    setSelected((s) => (s.includes(c) ? s.filter((x) => x !== c) : [...s, c]));
    setRatings((r) => (r[c] ? r : { ...r, [c]: emptyRating(c) }));
  };
  const toggleDream = (d: Dream) => {
    setError(null);
    if (!selectedDreams.includes(d.id)) setReveal({ key: `dream-${d.id}`, focus: true });
    setSelectedDreams((s) => (s.includes(d.id) ? s.filter((x) => x !== d.id) : [...s, d.id]));
    setProgress((p) => (p[d.id] ? p : { ...p, [d.id]: emptyProgress(d.isPrivate) }));
  };
  const setRating = (c: RatingCategory, patch: Partial<RatingDraft>) => setRatings((r) => ({ ...r, [c]: { ...(r[c] ?? emptyRating(c)), ...patch } }));
  const setProg = (id: number, patch: Partial<ProgressDraft>) => setProgress((p) => ({ ...p, [id]: { ...p[id]!, ...patch } }));

  const orderedSelected = [...CARE_CATEGORIES, ...PROGRAM_CATEGORIES].filter((c) => selected.includes(c));
  const completeRatings = orderedSelected.filter((c) => ratings[c]?.value != null);
  const incompleteRatings = orderedSelected.filter((c) => ratings[c]?.value == null);
  const chosenDreams = sortedDreams.filter((d) => selectedDreams.includes(d.id));
  // A dream update that follows the dream's progress waits for it to load again; one starting from a private
  // update waits for the dreamer to choose its number (or make it private) before it is shared.
  // A dream that was only picked, with nothing moved and nothing written, is not an update and is not saved.
  const changedDreams = chosenDreams.filter((d) => progress[d.id]!.touched || !!progress[d.id]!.note.trim());
  const waitingDreams = changedDreams.filter((d) => progressValue(progress[d.id]!, d, refreshing) == null);
  const choosingDreams = changedDreams.filter((d) => needsChoice(progress[d.id]!, d, refreshing));
  const reflectionText = reflection.trim();
  // A cleared or half-typed date means "now"; one that can't be read, or is still to come, is pointed out.
  const whenTime = showDate && when ? new Date(when).getTime() : NaN;
  const dateProblem = !showDate || !when ? null
    : Number.isNaN(whenTime) ? 'That date doesn’t look right.'
    : whenTime > Date.now() + FUTURE_SLACK_MS ? 'That date is still to come. Choose a date and time up to now.'
    : null;
  const dateChanged = showDate && !dateProblem && !Number.isNaN(whenTime) && when !== toLocalInputValue(new Date().toISOString());
  const hasContent = completeRatings.length > 0 || changedDreams.length > 0 || reflectionText.length > 0;
  const canSave = hasContent && !dateProblem && !waitingDreams.length && !choosingDreams.length && !create.isPending;

  // Parts that were private when private entries went out of view stay here, covered, until they're shown again —
  // the drafts of cards taken off meanwhile too, since putting a card back brings its draft back.
  const [covered] = useCoveredParts([
    ...(Object.keys(ratings) as RatingCategory[]).flatMap((c) => privatePart(`rating-${c}`, ratings[c], ratings[c]?.value != null)),
    ...Object.keys(progress).flatMap((id) => privatePart(`dream-${id}`, progress[Number(id)], true)),
    ...(reflectionPrivate && reflectionText ? ['reflection'] : []),
  ]);

  // Something has been written (picking a card alone is not writing): leaving asks first, and the tab keeps a copy.
  const written =
    orderedSelected.some((c) => ratings[c]?.value != null || !!ratings[c]?.note.trim()) ||
    chosenDreams.some((d) => progress[d.id]!.touched || !!progress[d.id]!.note.trim()) ||
    reflectionText.length > 0;
  const saved = useRef(false);
  useEffect(() => {
    if (saved.current) return;
    if (!written) { store(null); return; }
    store({
      ratings: Object.fromEntries(orderedSelected.filter((c) => !ratings[c]!.isPrivate).map((c) => [c, { value: ratings[c]!.value, note: ratings[c]!.notePrivate ? '' : ratings[c]!.note }])),
      progress: Object.fromEntries(chosenDreams.filter((d) => !progress[d.id]!.isPrivate).map((d) => [d.id, { value: progress[d.id]!.value, touched: progress[d.id]!.touched, note: progress[d.id]!.notePrivate ? '' : progress[d.id]!.note }])),
      reflection: reflectionPrivate ? '' : reflection,
    });
  });
  // Leaving the page (after the "leave without saving?" question) lets the draft go; only a reload keeps it.
  useEffect(() => () => store(null), [store]);
  const startOver = () => {
    setSelected([]); setRatings({}); setSelectedDreams([]); setProgress({}); setReflection(''); setError(null); setRestored(false);
    store(null);
  };

  const summary = [
    completeRatings.length ? `${completeRatings.length} rating${completeRatings.length === 1 ? '' : 's'}` : null,
    changedDreams.length ? `${changedDreams.length} dream update${changedDreams.length === 1 ? '' : 's'}` : null,
    reflectionText ? 'a reflection' : null,
  ].filter(Boolean);
  const summaryLine = summary.length <= 1 ? summary.join('') : `${summary.slice(0, -1).join(', ')} and ${summary[summary.length - 1]}`;

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (!canSave) return;
    setError(null);
    const input: CheckInInput = {};
    if (completeRatings.length) {
      input.ratings = completeRatings.map((c) => {
        const r = ratings[c]!;
        const note = r.note.trim();
        // A note on a private rating or progress update is private too.
        return { category: c, value: r.value!, isPrivate: r.isPrivate, ...(note ? { note, notePrivate: r.notePrivate || r.isPrivate } : {}) };
      });
    }
    if (changedDreams.length) {
      input.progress = changedDreams.map((d) => {
        const p = progress[d.id]!;
        const note = p.note.trim();
        const priv = p.isPrivate || d.isPrivate;
        return { dreamId: d.id, value: progressValue(p, d, refreshing)!, isPrivate: priv, ...(note ? { note, notePrivate: p.notePrivate || priv } : {}) };
      });
    }
    if (reflectionText) input.reflection = { body: reflectionText, isPrivate: reflectionPrivate };
    if (dateChanged) input.occurredAt = new Date(whenTime).toISOString();
    const anyPrivate =
      (input.ratings ?? []).some((r) => r.isPrivate || r.notePrivate) ||
      (input.progress ?? []).some((p) => p.isPrivate || p.notePrivate) ||
      !!input.reflection?.isPrivate;
    // Every part private (a private rating or update takes its note with it), or only some of them?
    const allPrivate =
      (input.ratings ?? []).every((r) => r.isPrivate) &&
      (input.progress ?? []).every((p) => p.isPrivate) &&
      (!input.reflection || input.reflection.isPrivate);
    create.mutate(input, {
      onSuccess: () => {
        saved.current = true;
        store(null);
        for (const r of input.ratings ?? []) rememberPrivacy(`rating:${r.category}`, !!r.isPrivate);
        if (input.progress?.length) rememberPrivacy('progress', input.progress.every((p) => p.isPrivate));
        if (input.reflection) rememberPrivacy('reflection', !!input.reflection.isPrivate);
        markHiddenPrivate(auth, [...(input.ratings ?? []).filter((r) => r.isPrivate).map((r) => `rating:${r.category}`), ...(input.progress ?? []).filter((p) => p.isPrivate).map((p) => `dream:${p.dreamId}`)]);
        const [msg, kind, opts] = savedToast(auth, anyPrivate, 'Check-in saved.', 'Check-in saved — the private parts are only visible to you.', allPrivate ? undefined : 'Check-in saved — the private parts are hidden right now.');
        toast(msg, kind, opts);
        // Checking in as the first step of a group session: tell the room it's done (not what was rated) and go back.
        const sid = Number(params.get('groupSession'));
        if (sid) void post(`/groups/sessions/${sid}/checked-in`).catch(() => undefined).then(() => { void qc.invalidateQueries({ queryKey: ['groups'] }); nav(`/groups/session/${sid}`, { state: { skipGuard: true } }); });
        else nav('/home', { state: { skipGuard: true } });
      },
      onError: (err) => setError(errorMessage(err)),
    });
  };

  const cancel = () => {
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (idx > 0) nav(-1);
    else nav(params.get('groupSession') ? `/groups/session/${params.get('groupSession')}` : '/home');
  };

  return (
    // The page checks the date itself (a half-typed one is saved as now, as it says), so the browser's own checks
    // must not stop the save.
    <form className="page page-narrow dc-page dci-page" onSubmit={submit} noValidate data-testid="checkin-page" aria-busy={create.isPending || undefined}>
      <DiscardGuard when={written && !create.isPending} title="Leave without saving?" body="Your check-in hasn’t been saved yet." />
      {/* Cancel sits at the top, well away from Save; leaving with something written asks first. */}
      <button type="button" className="dc-back dci-cancel" onClick={cancel} disabled={create.isPending} data-testid="checkin-cancel"><IconArrowLeft /> Cancel</button>
      <PageHeader eyebrow="Self check-in" title="Check in" lead="Rate whatever you’d like today — one area or all of them. Add a note where it helps, and choose what to share with your coach." />
      {restored && written && <DraftRestored onDiscard={startOver} testId="checkin-restored" />}

      <Card className="dci-picker" data-testid="checkin-picker">
        <div className="dci-pick-group">
          <div className="dci-pick-label">CARE</div>
          <div className="dci-chips" role="group" aria-label="CARE areas">
            {CARE_CATEGORIES.map((c) => (
              <PickChip key={c} selected={selected.includes(c)} onClick={() => toggleCategory(c)} style={catVars(c)} testId={`checkin-pick-${c}`}>
                <span className="dci-pick-dot" aria-hidden />{CATEGORY_META[c].label}
              </PickChip>
            ))}
          </div>
        </div>
        <div className="dci-pick-group">
          <div className="dci-pick-label">More</div>
          <div className="dci-chips" role="group" aria-label="Program ratings">
            {PROGRAM_CATEGORIES.map((c) => (
              <PickChip key={c} selected={selected.includes(c)} onClick={() => toggleCategory(c)} style={catVars(c)} testId={`checkin-pick-${c}`}>
                <span className="dci-pick-dot" aria-hidden />{CATEGORY_META[c].label}
              </PickChip>
            ))}
          </div>
        </div>
        {(offeredDreams.length > 0 || hiddenOthers > 0) && (
          <div className="dci-pick-group">
            <div className="dci-pick-label">Dream progress</div>
            <div className="dci-chips" role="group" aria-label="Dreams">
              {offeredDreams.map((d) => (
                <PickChip key={d.id} selected={selectedDreams.includes(d.id)} onClick={() => toggleDream(d)} testId={`checkin-pick-dream-${d.id}`}>
                  <IconStar /><span className="dci-pick-text">{d.title}</span>
                </PickChip>
              ))}
              {hiddenOthers > 0 && (
                <button type="button" className="chip chip-button dci-more-dreams" aria-expanded={false} onClick={() => setMoreDreams(true)} data-testid="checkin-more-dreams">More dreams ({hiddenOthers})</button>
              )}
            </div>
          </div>
        )}
      </Card>

      {orderedSelected.length === 0 && chosenDreams.length === 0 && (
        <p className="muted small dci-nudge" data-testid="checkin-nudge">Pick an area or a dream above, or just write a reflection below — anything counts as a check-in.</p>
      )}

      <div className="dci-cards" ref={cardsRef}>
        {orderedSelected.map((c) => (
          <RatingCard key={c} category={c} draft={ratings[c] ?? emptyRating(c)} last={latest?.[c]} refreshing={refreshing} covered={covered.has(`rating-${c}`)} noteCovered={covered.has(`rating-${c}-note`)} onChange={(patch) => setRating(c, patch)} onRemove={() => toggleCategory(c)} disabled={create.isPending} />
        ))}
        {chosenDreams.map((d) => (
          <ProgressCard key={d.id} dream={d} draft={progress[d.id]!} refreshing={refreshing} covered={covered.has(`dream-${d.id}`)} noteCovered={covered.has(`dream-${d.id}-note`)} onChange={(patch) => setProg(d.id, patch)} onRemove={() => toggleDream(d)} disabled={create.isPending} />
        ))}

        <Card className="dci-card dci-reflection" role="group" aria-labelledby="dci-reflection-title" data-testid="checkin-reflection-card">
          <div className="dci-card-head">
            <div>
              <h2 id="dci-reflection-title" className="dci-card-title">Anything else on your mind?</h2>
              <div className="muted small">An overall reflection for today. Optional.</div>
            </div>
          </div>
          {covered.has('reflection') ? <CoveredDraft testId="checkin-reflection-covered" /> : (
            <>
              <TextArea value={reflection} onChange={(e) => setReflection(e.target.value)} placeholder="What’s on your mind today?" aria-label="Reflection" rows={3} maxLength={8000} disabled={create.isPending} data-testid="checkin-reflection" />
              <div className="row-wrap dc-privacy-row">
                <ShareChoice testId="checkin-reflection-privacy" value={reflectionPrivate} onChange={setReflectionPrivate} labels={['Reflection shared with coach', 'Reflection private']} />
              </div>
            </>
          )}
        </Card>

        <div className="dci-date">
          {showDate ? (
            <div className="dci-date-row">
              <label htmlFor="checkin-when" className="field-label"><IconCalendar /> Date and time</label>
              <input id="checkin-when" type="datetime-local" value={when} max={toLocalInputValue(new Date().toISOString())} onChange={(e) => setWhen(e.target.value)} disabled={create.isPending} data-testid="checkin-date" />
              <button type="button" className="dc-text-btn" onClick={() => { setShowDate(false); setWhen(toLocalInputValue(new Date().toISOString())); }}>Use now</button>
              {dateProblem
                ? <div className="dci-date-note dci-date-error" role="alert" data-testid="checkin-date-error">{dateProblem}</div>
                : !when && <div className="dci-date-note muted small" data-testid="checkin-date-empty">Without a full date and time, it’s saved as now.</div>}
            </div>
          ) : (
            <button type="button" className="dc-text-btn" onClick={() => setShowDate(true)} data-testid="checkin-date-toggle"><IconCalendar /> This happened earlier? Set a date</button>
          )}
        </div>
      </div>

      <WhoCanSee />

      {error && <div className="callout callout-muted" role="alert" data-testid="checkin-error"><IconInfo /><span>{error}</span></div>}

      <div className="action-bar dci-footer" data-testid="checkin-footer">
        <div className="action-bar-text dci-footer-text" role="status">
          {canSave || create.isPending
            ? <>Saving {summaryLine}{dateChanged ? ` · dated ${fmtDate(new Date(whenTime).toISOString())}` : ''}{incompleteRatings.length ? ` · ${incompleteRatings.map((c) => CATEGORY_META[c].label).join(', ')} still need${incompleteRatings.length === 1 ? 's' : ''} a number` : ''}</>
            : hasContent && dateProblem
              ? <>Check the date to save</>
              : choosingDreams.length
                ? <>Choose the progress for {choosingDreams.map((d) => d.title).join(', ')} to share it, or make it private</>
              : hasContent && waitingDreams.length
                ? <>Loading your dreams…</>
              : incompleteRatings.length
                ? <>Choose a number for {incompleteRatings.map((c) => CATEGORY_META[c].label).join(', ')} to save</>
                : <>Nothing to save yet</>}
        </div>
        <Button type="submit" variant="primary" disabled={!canSave} loading={create.isPending} data-testid="checkin-save">Save check-in</Button>
      </div>
    </form>
  );
}

/* ---------- Pieces ---------- */

function PickChip({ selected, onClick, children, style, title, testId }: { selected: boolean; onClick: () => void; children: React.ReactNode; style?: React.CSSProperties; title?: string; testId: string }) {
  return (
    <button type="button" className="dci-pick" aria-pressed={selected} onClick={onClick} style={style} title={title} data-testid={testId}>
      {children}
    </button>
  );
}

function RatingCard({ category, draft, last, refreshing, covered, noteCovered, onChange, onRemove, disabled }: {
  category: RatingCategory;
  draft: RatingDraft;
  last: LatestRating | undefined;
  /** The latest values are loading again. */
  refreshing: boolean;
  /** The whole draft, or only its note, is private and covered while private entries are hidden. */
  covered: boolean;
  noteCovered: boolean;
  onChange: (patch: Partial<RatingDraft>) => void;
  onRemove: () => void;
  disabled: boolean;
}) {
  const m = CATEGORY_META[category];
  const hasNote = draft.note.trim().length > 0;
  const titleId = useId();
  return (
    <Card className="dci-card" style={catVars(category)} role="group" aria-labelledby={titleId} data-card={`rating-${category}`} data-testid={`checkin-card-${category}`}>
      <div className="dci-card-head">
        <div>
          <h2 id={titleId} className="dci-card-title"><span className="dci-pick-dot" aria-hidden />{m.label}</h2>
          <div className="row-wrap">
            <span className="muted small tnum" data-testid={`checkin-last-${category}`}>
              {last ? `Last: ${last.value} · ${fmtDate(last.occurredAt)} · ${last.source === 'session' ? 'session' : 'self check-in'}` : refreshing ? '…' : 'Not rated yet'}
            </span>
            {last?.isPrivate && <span data-testid={`checkin-last-private-${category}`}><PrivateChip /></span>}
          </div>
          <div className="dci-prompt">{m.prompt}</div>
        </div>
        <Button variant="ghost" icon size="sm" aria-label={`Remove ${m.label}`} onClick={onRemove} disabled={disabled} data-testid={`checkin-remove-${category}`}><IconX /></Button>
      </div>
      {covered ? <CoveredDraft testId={`checkin-covered-${category}`} /> : (
        <>
          <RatingInput value={draft.value} onChange={(v) => onChange({ value: v })} category={category} label={`${m.label} rating`} decimals />
          <div className="row-wrap dci-under">
            {draft.value == null ? (
              <span className="muted small">Choose a number from 0 to 10, or one in between like 7.5.{last ? ' ' : ''}{last && <button type="button" className="dc-text-btn" onClick={() => onChange({ value: last.value })} disabled={disabled} data-testid={`checkin-keep-${category}`}>Same as last ({last.value})</button>}</span>
            ) : (
              <span className="small tnum"><b>{draft.value}</b>{last ? <span className="muted"> · {draft.value === last.value ? 'same as last time' : `${fmtSignedScore(draft.value - last.value)} since ${fmtDate(last.occurredAt)}`}</span> : null}</span>
            )}
          </div>
          {noteCovered ? <CoveredDraft testId={`checkin-covered-note-${category}`} /> : <TextArea value={draft.note} onChange={(e) => onChange({ note: e.target.value })} placeholder="Add a note (optional)" aria-label={`${m.label} note`} rows={2} maxLength={4000} disabled={disabled} data-testid={`checkin-note-${category}`} />}
          <div className="row-wrap dc-privacy-row">
            <ShareChoice caption="Rating" testId={`checkin-privacy-${category}`} value={draft.isPrivate} onChange={(v) => onChange({ isPrivate: v })} labels={[`${m.label} rating shared with coach`, `${m.label} rating private`]} />
            {hasNote && !noteCovered && (draft.isPrivate
              ? <span data-testid={`checkin-note-privacy-${category}`}><NotePrivateWith parent="rating" /></span>
              : <ShareChoice caption="Note" testId={`checkin-note-privacy-${category}`} value={draft.notePrivate} onChange={(v) => onChange({ notePrivate: v })} labels={[`${m.label} note shared with coach`, `${m.label} note private`]} />)}
          </div>
        </>
      )}
    </Card>
  );
}

function ProgressCard({ dream, draft, refreshing, covered, noteCovered, onChange, onRemove, disabled }: {
  dream: Dream;
  draft: ProgressDraft;
  /** The dream is loading again: only its title and slot are shown meanwhile. */
  refreshing: boolean;
  covered: boolean;
  noteCovered: boolean;
  onChange: (patch: Partial<ProgressDraft>) => void;
  onRemove: () => void;
  disabled: boolean;
}) {
  const hasNote = draft.note.trim().length > 0;
  const value = progressValue(draft, dream, refreshing);
  const diff = value != null && !refreshing && dream.progress != null ? value - dream.progress : null;
  const titleId = useId();
  return (
    <Card className="dci-card dci-dream" role="group" aria-labelledby={titleId} data-card={`dream-${dream.id}`} data-testid={`checkin-dream-${dream.id}`}>
      <div className="dci-card-head">
        <div className="grow">
          <div className="dc-eyebrow">{timelineLabel(dream)}</div>
          <h2 id={titleId} className="dci-dream-title">{dream.title}</h2>
          <div className="row-wrap">
            <span className="muted small tnum">{refreshing ? '…' : dream.progress != null ? `Now ${dream.progress}%${dream.progressAt ? ` · ${fmtDate(dream.progressAt)}` : ''}` : 'No progress recorded yet'}</span>
            {!refreshing && dream.progressIsPrivate && <span data-testid={`checkin-dream-private-${dream.id}`}><PrivateChip /></span>}
          </div>
        </div>
        <Button variant="ghost" icon size="sm" aria-label={`Remove ${dream.title}`} onClick={onRemove} disabled={disabled} data-testid={`checkin-remove-dream-${dream.id}`}><IconX /></Button>
      </div>
      {covered ? <CoveredDraft testId={`checkin-dream-covered-${dream.id}`} /> : (
        <>
          <Bar value={value} large label={`${dream.title} progress`} />
          <PercentInput value={value} onChange={(v) => onChange({ value: v, touched: true })} label={`${dream.title} progress`} disabled={disabled || value == null} />
          <div className="row-wrap dci-under">
            <span className="small tnum"><b>{value == null ? '…' : `${value}%`}</b>{diff != null && <span className="muted"> · {diff === 0 ? 'same as before' : `${diff > 0 ? 'up' : 'down'} ${plural(Math.abs(diff), 'point')}`}</span>}</span>
            {needsChoice(draft, dream, refreshing) && <span className="muted small" data-testid={`checkin-dream-choose-${dream.id}`}>Your latest update is private — choose the number to share, or make this update private.</span>}
          </div>
          {noteCovered ? <CoveredDraft testId={`checkin-dream-covered-note-${dream.id}`} /> : <TextArea value={draft.note} onChange={(e) => onChange({ note: e.target.value })} placeholder="What moved, or what got in the way? (optional)" aria-label={`${dream.title} note`} rows={2} maxLength={4000} disabled={disabled} data-testid={`checkin-dream-note-${dream.id}`} />}
          <div className="row-wrap dc-privacy-row">
            <ShareChoice caption="Progress" testId={`checkin-dream-privacy-${dream.id}`} value={draft.isPrivate || dream.isPrivate} onChange={(v) => onChange({ isPrivate: v })} disabled={dream.isPrivate} explain={dream.isPrivate ? ONLY_ME_DREAM_LINE : undefined} labels={[`${dream.title} progress shared with coach`, `${dream.title} progress private`]} />
            {hasNote && !noteCovered && (draft.isPrivate || dream.isPrivate
              ? <span data-testid={`checkin-dream-note-privacy-${dream.id}`}><NotePrivateWith parent="update" /></span>
              : <ShareChoice caption="Note" testId={`checkin-dream-note-privacy-${dream.id}`} value={draft.notePrivate} onChange={(v) => onChange({ notePrivate: v })} labels={[`${dream.title} note shared with coach`, `${dream.title} note private`]} />)}
          </div>
        </>
      )}
    </Card>
  );
}
