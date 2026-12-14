/**
 * /dreams/:dreamId — one dream in depth: its header (timeline, status, focus, sharing), progress hero and trend
 * chart, the dream's own journal (notes, progress updates and milestones in one stream), the journey of intentions
 * named for it with their updates, and its actions.
 */
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { TIMEFRAME_META, monthLabel } from '@shared/dreams';
import { useAuth } from '@/auth/AuthContext';
import { useDeleteProgress, useDreamHistory, useDreams, useSessions, useUpdateProgress } from '@/api/hooks';
import { ApiRequestError, errorMessage } from '@/api/client';
import { Bar, Button, Card, CardHead, ConfirmDialog, Delta, Dropdown, EmptyState, Field, LoadingPage, Modal, PercentInput, PrivateChip, Segmented, Skeleton, SourceChip, TextArea } from '@/components/ui';
import { IconArrowLeft, IconBook, IconCompass, IconEdit, IconInfo, IconLock, IconMore, IconPlus, IconTarget, IconTrash, IconUnlock } from '@/components/icons';
import { PrivateHiddenHint, ShareChoice, rememberPrivate } from './CareShared';
import { SourceLegend, TrendChart, type TrendPoint } from '@/components/charts';
import { useToast } from '@/components/toast';
import { fmtDate, fmtDateTime, firstName, plural, relativeTime } from '@/lib/format';
import { usePageTitle } from '@/lib/page';
import { ActionComposer, ActionList } from '@/features/shared/ActionItems';
import { JournalEntryCard } from '@/features/shared/Timeline';
import { UnlockDialog, askShowPrivate } from '@/features/shared/PrivacyControl';
import { DreamChips, ONLY_ME_DREAM_LINE } from '@/features/dreams/DreamChips';
import { DreamEntryComposer } from '@/features/dreams/DreamEntryComposer';
import { DreamDialogs, DreamMenu, useDreamActions } from '@/features/dreams/DreamMenu';
import type { ActionItem, Dream, DreamHistory, JournalEntry, ProgressEntry } from '@shared/types';
import { DREAM_COLOR, privacyToast } from './DreamsProgressDialog';
import { SessionDelta, dreamBaseline } from './HomePage';
import { useIntentions } from '@/api/intentionHooks';
import { IntentionList, intentionsFor } from '@/features/shared/Intentions';
import { CoveredDraft, KeepDrafts, useCloseAfterAdd, useKeptDraft, useLastKnown, useLoadedOnce } from './drafts';

const NO_ENTRIES: ProgressEntry[] = [];
const NO_ACTIONS: ActionItem[] = [];
const NO_REFLECTIONS: JournalEntry[] = [];
const NO_DREAMS: Dream[] = [];

/** The intentions on this dream and their updates (DECISIONS #177); the dreamer can add to the journey here too. */
function DreamJourney({ dreamId, title }: { dreamId: number; title: string }) {
  const intentions = useIntentions('me');
  if (intentions.isLoading) return <Skeleton h={22} />;
  if (intentions.error) return <div className="callout callout-muted" role="alert"><IconInfo /><span>{errorMessage(intentions.error)}</span></div>;
  return <IntentionList dreamerRef="me" intentions={intentionsFor(intentions.data ?? [], { dreamId })} subject={{ dreamId }} subjectLabel={title} canWrite />;
}

export function DreamDetailPage() {
  const params = useParams();
  const { auth } = useAuth();
  const unlocked = !!auth?.privateUnlocked;
  const dreamId = Number(params.dreamId);
  const validId = Number.isInteger(dreamId) && dreamId > 0;
  const history = useDreamHistory('me', validId ? dreamId : null);
  const dreams = useDreams('me');
  // Hiding private entries loads all of this again. The page stays meanwhile (its forms keep what's typed).
  const loaded = useLoadedOnce(!!history.data, dreamId);
  const dream = useLastKnown(history.data?.dream, dreamId);
  const allDreams = useLastKnown(dreams.data);
  // A dream that is only for the dreamer is covered the moment private entries are hidden: its title too.
  const covered = !!dream?.isPrivate && !unlocked;
  usePageTitle(covered ? 'Dream Journal' : dream?.title || null);

  if (!covered && (!validId || (history.isError && history.error instanceof ApiRequestError && history.error.status === 404))) {
    return (
      <div className="page page-narrow" data-testid="dream-not-found">
        <EmptyState
          icon={<IconCompass />}
          title="That dream isn’t here"
          action={<div className="row-wrap dd-notfound-actions">
            {!unlocked && <Button variant="secondary" onClick={askShowPrivate} data-testid="dream-not-found-show"><IconUnlock /> Show private entries</Button>}
            <Link to="/dreams" className="btn btn-primary">Back to Dream Journal</Link>
          </div>}
        >
          It may have been removed, or it may be one you marked Only me. Show private entries to see those.
        </EmptyState>
      </div>
    );
  }
  if (!loaded || !dream) {
    if (!history.isError) return <LoadingPage label="Opening your dream…" />;
    return (
      <div className="page page-narrow">
        <Link to="/dreams" className="dd-back"><IconArrowLeft /> Dream Journal</Link>
        <div className="callout callout-muted dd-error" role="alert" style={{ marginTop: 16 }}>
          <IconInfo /><span>{errorMessage(history.error)}</span>
          <Button variant="secondary" size="sm" onClick={() => void history.refetch()}>Try again</Button>
        </div>
      </div>
    );
  }

  return (
    <>
      {covered && (
        <div className="page page-narrow" data-testid="dream-covered">
          <Link to="/dreams" className="dd-back"><IconArrowLeft /> Dream Journal</Link>
          <div className="empty dd-covered" role="status">
            <div className="empty-icon"><IconLock /></div>
            <h1 className="dd-covered-title">This dream is only for you</h1>
            <p>It’s hidden with your private entries.</p>
            <Button variant="primary" onClick={askShowPrivate} data-testid="dream-covered-show"><IconUnlock /> Show private entries</Button>
          </div>
        </div>
      )}
      {/* Kept underneath while covered, so anything half-written is still there when private entries are shown. */}
      <div hidden={covered} inert={covered} data-testid="dream-detail-wrap">
        <KeepDrafts key={dreamId}>
          <DreamDetail key={dreamId} history={covered ? undefined : history.data} dream={dream} dreams={allDreams ?? NO_DREAMS} />
        </KeepDrafts>
      </div>
    </>
  );
}

type StreamItem = { at: string; key: string; kind: 'progress'; entry: ProgressEntry; previous: ProgressEntry | null } | { at: string; key: string; kind: 'note' | 'milestone'; entry: JournalEntry };
type StreamFilter = 'all' | 'progress' | 'note' | 'milestone';

/**
 * `history` is undefined while it loads again; `dream` is then the last one loaded, used only for its header.
 */
function DreamDetail({ history, dream: known, dreams }: { history: DreamHistory | undefined; dream: Dream; dreams: Dream[] }) {
  const navigate = useNavigate();
  const refreshing = !history;
  const dream = history?.dream ?? known;
  const entries = history?.entries ?? NO_ENTRIES;
  const actions = history?.actions ?? NO_ACTIONS;
  const reflections = history?.reflections ?? NO_REFLECTIONS;
  const dreamActions = useDreamActions('me', 'dreamer');
  const [actionFilter, setActionFilter] = useState<'active' | 'completed' | 'all'>('active');
  const [streamFilter, setStreamFilter] = useState<StreamFilter>('all');
  const [composing, setComposing] = useState(false);
  const afterAdd = useCloseAfterAdd(() => setComposing(false));
  const sessions = useSessions('me');
  const openProgress = () => dreamActions.open({ kind: 'progress', dream });

  // The server lists entries oldest first (ties by when they were written); reversing keeps that order for ties.
  const newestFirst = useMemo(() => [...entries].reverse().sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime()), [entries]);
  const latest = newestFirst[0] ?? null;
  const points: TrendPoint[] = useMemo(() => entries.map((e) => ({ at: e.occurredAt, value: e.value, source: e.source, isPrivate: e.isPrivate, note: e.note?.body ?? null })), [entries]);
  const base = dreamBaseline(sessions.data ?? [], dream);
  const achieved = !!dream.achievedAt;
  const activeCount = actions.filter((a) => a.status === 'active').length;
  const completedCount = actions.filter((a) => a.status === 'completed').length;
  const focusCount = dreams.filter((d) => d.isFocus).length;
  // Sessions whose cell holds a shared value: a value hidden from one of them can't be shared back.
  const sharedSessions = useMemo(() => new Set(entries.filter((e) => e.source === 'session' && !e.isPrivate).map((e) => e.sessionId)), [entries]);
  // One stream, newest first: progress updates, notes and milestones.
  const stream: StreamItem[] = useMemo(() => {
    const items: StreamItem[] = [
      ...newestFirst.map((e, i): StreamItem => ({ at: e.occurredAt, key: `p${e.id}`, kind: 'progress', entry: e, previous: newestFirst[i + 1] ?? null })),
      ...reflections.map((r): StreamItem => ({ at: r.occurredAt, key: `j${r.id}`, kind: r.kind === 'milestone' ? 'milestone' : 'note', entry: r })),
    ];
    return items.map((it, i) => ({ it, i })).sort((a, b) => new Date(b.it.at).getTime() - new Date(a.it.at).getTime() || a.i - b.i).map((x) => x.it);
  }, [newestFirst, reflections]);
  const visibleStream = streamFilter === 'all' ? stream : stream.filter((s) => s.kind === streamFilter);
  // While private entries are showing, this device learns whether this dream's journal holds any, so it can say so once they are hidden.
  const { auth } = useAuth();
  useEffect(() => {
    if (auth?.privateUnlocked && history) rememberPrivate(auth, `dream:${dream.id}`, history.entries.some((e) => e.isPrivate || e.note?.isPrivate) || history.reflections.some((r) => r.isPrivate));
  }, [auth, history, dream.id]);
  const timeline = dream.targetMonth
    ? `${achieved ? 'Hoped to be living this by' : 'Hoping to be living this by'} ${monthLabel(dream.targetMonth)}`
    : TIMEFRAME_META[dream.timeframe].label;

  return (
    <div className="page dd-page dd-detail" data-testid="dream-detail" data-dream-id={dream.id}>
      <div className="spread dd-detail-nav">
        <Link to="/dreams" className="dd-back" data-testid="dream-back"><IconArrowLeft /> Dream Journal</Link>
      </div>

      <header className="dd-head">
        <DreamChips dream={dream} privacy />
        <div className="dd-head-text">
          <h1 className="dd-head-title" data-testid="dream-title">{dream.title || 'Untitled dream'}</h1>
          <p className={`dd-head-desc${dream.description ? '' : ' muted'}`} data-testid="dream-why">{dream.description || 'Describe the experience of living this dream.'}</p>
          <p className="dd-head-timeline muted small" data-testid="dream-timeline-line"><b>{timeline}</b>{!dream.targetMonth && <> · {TIMEFRAME_META[dream.timeframe].hint}</>}</p>
          <div className="row-wrap dd-head-actions">
            <Button variant="secondary" size="sm" onClick={() => dreamActions.open({ kind: 'edit', dream })} data-testid="dream-edit-inline"><IconEdit /> Edit</Button>
            <DreamMenu dream={dream} actions={dreamActions} focusCount={focusCount} />
          </div>
        </div>
      </header>

      <Card className="dd-hero" data-testid="dream-hero" aria-busy={refreshing || undefined}>
        {refreshing ? (
          <div className="stack"><Skeleton h={60} w={150} /><Skeleton h={12} /><Skeleton h={14} w="60%" /></div>
        ) : (
          <>
            <div className="dd-hero-main">
              <div className="dd-hero-numbers">
                <span className="dd-hero-value tnum" data-testid="dream-hero-value">{dream.progress == null ? '—' : `${dream.progress}%`}</span>
                <div className="dd-hero-sub">
                  {dream.progress == null ? (
                    <span className="muted small">Nothing recorded yet</span>
                  ) : base ? (
                    <SessionDelta value={dream.progress} base={base} suffix=" points" />
                  ) : entries.length === 1 ? (
                    <span className="muted small">First update</span>
                  ) : null}
                  {dream.progressIsPrivate && !dream.isPrivate && <span data-testid="dream-hero-private"><PrivateChip /></span>}
                </div>
              </div>
              <div className="dd-hero-cta">
                <Button variant="primary" size="lg" onClick={openProgress} data-testid="dream-hero-update"><IconTarget /> Update progress</Button>
              </div>
            </div>
            <Bar value={dream.progress} color={DREAM_COLOR} large label={`${dream.title} progress`} />
            <div className="dd-meta muted small">
              {latest ? (
                <>
                  <span>Last updated {fmtDate(latest.occurredAt)} ({relativeTime(latest.occurredAt)})</span>
                  <span>{latest.source === 'self' ? 'From a self check-in' : latest.sessionId == null ? 'Recorded in a coaching session that was later removed' : `Recorded in a coaching session with ${firstName(latest.recordedBy.name)}`}</span>
                </>
              ) : (
                <span>Record your first update to start this dream’s story.</span>
              )}
              <span>{activeCount === 0 ? 'No active actions' : plural(activeCount, 'active action')}</span>
            </div>
            {achieved && <p className="dd-achieved-note">Living it since {fmtDate(dream.achievedAt!, { month: 'long', day: 'numeric', year: 'numeric' })}. You made this one real. It stays here as a reminder of what you can do.</p>}
          </>
        )}
      </Card>

      <div className="dd-detail-grid">
        <div className="stack dd-col">
          <Card data-testid="dream-journal">
            <CardHead title="Journal for this dream" sub="Notes, progress updates and milestones, newest first." />
            <DreamEntryComposer dream={dream} onProgress={openProgress} />
            <div className="dd-stream-filter">
              <Segmented
                value={streamFilter}
                onChange={setStreamFilter}
                ariaLabel="Show in this journal"
                options={[{ value: 'all', label: 'All' }, { value: 'progress', label: 'Progress' }, { value: 'note', label: 'Notes' }, { value: 'milestone', label: 'Milestones' }]}
              />
            </div>
            {!dream.isPrivate && <PrivateHiddenHint hintKey={`dream:${dream.id}`} testId="dream-stream-hidden" text="Private entries in this dream’s journal are hidden on this screen. They are still saved." />}
            {refreshing ? <ListSkeleton /> : visibleStream.length === 0 ? (
              <EmptyState icon={<IconBook />} title={stream.length === 0 ? 'Nothing here yet' : 'Nothing of this kind yet'}>
                {stream.length === 0 ? 'Add a note, a milestone, or your first progress update.' : 'Choose All to see everything in this dream’s journal.'}
              </EmptyState>
            ) : (
              <div className="dd-stream" data-testid="dream-stream">
                {visibleStream.map((s) => (
                  <div key={s.key} className="dd-stream-item" data-testid="dream-entry" data-kind={s.kind}>
                    {s.kind === 'progress'
                      ? <ProgressRow entry={s.entry} previous={s.previous} cellTaken={s.entry.sessionId != null && sharedSessions.has(s.entry.sessionId)} onlyMeDream={dream.isPrivate} />
                      : <JournalEntryCard entry={s.entry} dreamerRef="me" mode="dreamer" dreams={dreams} hideDreamTag />}
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card data-testid="dream-chart">
            <CardHead title="Progress over time" sub={refreshing ? undefined : entries.length ? `${plural(entries.length, 'update')} · solid dots are coaching sessions, hollow dots are your own check-ins` : 'Your updates will draw a line here'} />
            <div className="dd-chart-wrap">
              {refreshing ? <Skeleton h={240} /> : <TrendChart points={points} max={100} unit="%" color={DREAM_COLOR} height={240} emptyLabel="No progress recorded yet" />}
            </div>
            {entries.length > 0 && <div style={{ marginTop: 10 }}><SourceLegend color={DREAM_COLOR} /></div>}
          </Card>
        </div>

        <div className="stack dd-col">
          <Card data-testid="dream-journey">
            <CardHead title="The journey" sub="Intentions you and your coach named for this dream, with what happened. + is one you’ll check in on next time; − is kept for the record." />
            <DreamJourney dreamId={dream.id} title={dream.title} />
          </Card>

          <Card className="dd-actions-card" data-testid="dream-actions">
            <CardHead
              title="Actions for this dream"
              sub={refreshing ? undefined : actions.length ? `${activeCount} active · ${completedCount} completed` : 'Small steps that move this dream'}
              actions={
                <Segmented
                  value={actionFilter}
                  onChange={setActionFilter}
                  ariaLabel="Filter actions"
                  options={[
                    { value: 'active', label: 'Active' },
                    { value: 'completed', label: 'Completed' },
                    { value: 'all', label: 'All' },
                  ]}
                />
              }
            />
            <div className="stack">
              {composing ? (
                // Added with the next one being typed, it stays open for that one.
                <div className="dd-composer-wrap" onInput={afterAdd.typed} data-testid="dream-action-composer">
                  <ActionComposer dreamerRef="me" dreams={dreams} mode="dreamer" defaultDreamId={dream.id} autoFocus onDone={(_, typing) => afterAdd.added(typing)} onCancel={() => { afterAdd.typed(); setComposing(false); }} />
                </div>
              ) : (
                <Button variant="secondary" size="sm" onClick={() => setComposing(true)} data-testid="dream-add-action"><IconPlus /> Add an action for this dream</Button>
              )}
              {refreshing ? <ListSkeleton /> : <ActionList
                dreamerRef="me"
                actions={actions}
                dreams={dreams}
                mode="dreamer"
                filter={actionFilter}
                emptyTitle={actionFilter === 'active' ? 'No active actions' : actionFilter === 'completed' ? 'Nothing completed yet' : 'No actions yet'}
                emptyBody={actionFilter === 'active' ? 'Add a small next step for this dream — something you could do this week.' : actionFilter === 'completed' ? 'Completed actions linked to this dream will gather here.' : 'Actions you link to this dream will show up here.'}
              />}
            </div>
          </Card>
        </div>
      </div>

      <DreamDialogs actions={dreamActions} dreams={dreams.some((d) => d.id === dream.id) ? dreams.map((d) => (d.id === dream.id ? dream : d)) : [...dreams, dream]} onRemoved={() => void navigate('/dreams')} />
    </div>
  );
}

function ListSkeleton() {
  return <div className="stack" aria-busy><Skeleton h={22} w="70%" /><Skeleton h={22} w="55%" /></div>;
}

/* ---------- Progress history row ---------- */

/** A 409 the dreamer can act on (a hidden note, a value that can't be shared back) reads as information, not an alarm. */
const isConflict = (e: unknown) => e instanceof ApiRequestError && e.code === 'conflict';

/**
 * What the editor holds, kept by the page while it is open (through a list reload, or showing private entries from
 * it). `seenNote` is the note it started from; `hiddenNote`: saving found a note hidden right now; `merged`: a note
 * that came into view since was put above what was typed.
 */
type EditDraft = { value: number; note: string; notePrivate: boolean; hiddenNote: boolean; seenNote: ProgressEntry['note']; merged: boolean };
const editDraftOf = (e: ProgressEntry): EditDraft => ({ value: e.value, note: e.note?.body ?? '', notePrivate: e.note?.isPrivate ?? false, hiddenNote: false, seenNote: e.note, merged: false });
/** A private note, or a draft holding a private note's words. */
const editDraftPrivate = (d: EditDraft) => (d.notePrivate && d.note.trim().length > 0) || !!d.seenNote?.isPrivate;

function ProgressRow({ entry, previous, cellTaken, onlyMeDream }: { entry: ProgressEntry; previous: ProgressEntry | null; cellTaken: boolean; onlyMeDream: boolean }) {
  const { auth, unlockPrivate } = useAuth();
  const { toast } = useToast();
  const update = useUpdateProgress('me');
  const remove = useDeleteProgress('me');
  const [confirmHide, setConfirmHide] = useState(false);
  const [confirmShare, setConfirmShare] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const { draft, setDraft, patchDraft, covered: keptCovered } = useKeptDraft<EditDraft>(`progress-${entry.id}`, editDraftPrivate);
  const [unlocking, setUnlocking] = useState(false);
  const editingNote = draft !== null && !unlocking;
  const unlocked = !!auth?.privateUnlocked;
  // The note the draft started from is out of view while private entries are hidden: it may have been made private
  // meanwhile (in another tab, say), so what's typed, its words among them, waits covered until they're shown.
  const covered = keptCovered || (!!draft && !unlocked && !!draft.seenNote && !entry.note);
  if (draft && !covered && entry.note) {
    if (entry.note.id === draft.seenNote?.id) {
      // Its note was made private (or shared) since: the draft follows, unless its own switch was changed.
      if (entry.note.isPrivate !== draft.seenNote.isPrivate) setDraft({ ...draft, seenNote: entry.note, notePrivate: draft.notePrivate === draft.seenNote.isPrivate ? entry.note.isPrivate : draft.notePrivate });
    } else {
      // Private entries were shown from the editor, so a note that was hidden is in view now: start from it (and its
      // privacy), keeping anything typed below it. Saving can then never write over a note unseen.
      const typed = draft.note.trim() !== (draft.seenNote?.body ?? '') ? draft.note.trim() : '';
      setDraft({ ...draft, seenNote: entry.note, note: [entry.note.body, typed].filter(Boolean).join('\n\n'), notePrivate: entry.note.isPrivate, merged: !!typed });
    }
  }
  const isSession = entry.source === 'session';
  // A private session value whose session was later deleted: it belongs to no session any more.
  const detached = isSession && entry.sessionId == null;
  // A hidden session value can be shared back only while its session has no shared value for this dream (DECISIONS #14).
  const shareBlocked = isSession && entry.isPrivate && (detached || cellTaken);
  const delta = previous ? entry.value - previous.value : null;
  // Private session values (and detached ones) are the dreamer's to remove: staff can't see them.
  const canDelete = !isSession || entry.isPrivate;

  const setPrivacy = async (isPrivate: boolean) => {
    try {
      await update.mutateAsync({ progressId: entry.id, isPrivate });
      privacyToast(toast, isPrivate, unlocked, isSession ? 'This update is shared with your coach again.' : 'This update is shared with your coach.', 'This update is now private.');
    } catch (e) {
      toast(errorMessage(e), isConflict(e) ? 'info' : 'error');
    }
  };
  const setNotePrivacy = async (notePrivate: boolean) => {
    try {
      await update.mutateAsync({ progressId: entry.id, notePrivate });
      privacyToast(toast, notePrivate, unlocked, 'Your note is shared with your coach.', 'Your note is now private.');
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };
  const doDelete = async () => {
    try {
      await remove.mutateAsync(entry.id);
      setConfirmDelete(false);
      toast('Update removed.', 'info');
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };
  // The editor asked to show private entries (a note is hidden under it, or its draft is covered). It makes way for
  // the password dialog and then opens again with what was typed (below the note once it is in view).
  const askUnlock = () => setUnlocking(true);
  const onUnlockClosed = () => setUnlocking(false);
  const closeEditor = () => setDraft(null);

  const recorded = detached
    ? `in a coaching session with ${entry.recordedBy.name} that was later removed`
    : `in a coaching session with ${entry.recordedBy.name} on ${fmtDate(entry.occurredAt)}`;
  const deleteBody = isSession
    ? `This removes the ${entry.value}% recorded ${recorded}${entry.note ? ', and your note on it' : ''}. It is private, so your coach doesn’t see it and nothing changes for them. This can’t be undone.`
    : `This removes the ${entry.value}% recorded on ${fmtDate(entry.occurredAt)}${entry.note ? ' and its note' : ''}. This can’t be undone.`;

  return (
    <div className={`list-item dd-entry${entry.isPrivate ? ' dd-entry-private' : ''}`} data-testid="progress-entry" data-entry-id={entry.id} data-source={entry.source}>
      <div className="dd-entry-value">
        <span className="dd-entry-pct tnum">{entry.value}%</span>
        {delta != null ? <Delta value={delta} suffix=" points" /> : <span className="muted tiny">first</span>}
      </div>
      <div className="grow dd-entry-body">
        <div className="row-wrap dd-entry-meta">
          <SourceChip source={entry.source} coachName={isSession && !detached ? entry.recordedBy.name : undefined} />
          {entry.isPrivate && <PrivateChip />}
          <span className="muted small tnum">{fmtDateTime(entry.occurredAt)}</span>
        </div>
        {entry.note && (
          // A note on a private update is private along with it; the update's own chip says so.
          <div className={`note-block${entry.note.isPrivate || entry.isPrivate ? ' private' : ''}`} data-testid="progress-entry-note">
            {entry.note.isPrivate && !entry.isPrivate && <span className="dd-note-lock" title="Only you can see this note"><IconLock /> Private note</span>}
            {entry.note.body}
          </div>
        )}
      </div>
      <Dropdown
        trigger={(open) => (
          <Button variant="ghost" icon size="sm" aria-label={`Options for the ${entry.value}% update of ${fmtDate(entry.occurredAt)}`} aria-expanded={open} data-testid="progress-entry-menu" loading={update.isPending && !editingNote}><IconMore /></Button>
        )}
      >
        {!detached && !shareBlocked && !onlyMeDream && (
          <button type="button" className="menu-item" onClick={() => (entry.isPrivate ? setConfirmShare(true) : isSession ? setConfirmHide(true) : void setPrivacy(true))} data-testid="progress-entry-privacy">
            {entry.isPrivate ? <><IconUnlock /> Share update with coach</> : <><IconLock /> Make update private</>}
          </button>
        )}
        <button type="button" className="menu-item" onClick={() => setDraft(editDraftOf(entry))} data-testid="progress-entry-edit">
          <IconEdit /> {entry.note ? (isSession ? 'Edit note' : 'Edit value or note') : isSession ? 'Add a note' : 'Edit value or add a note'}
        </button>
        {entry.note && !entry.isPrivate && (
          <button type="button" className="menu-item" onClick={() => void setNotePrivacy(!entry.note!.isPrivate)} data-testid="progress-entry-note-privacy">
            {entry.note.isPrivate ? <><IconUnlock /> Share note with coach</> : <><IconLock /> Make note private</>}
          </button>
        )}
        {canDelete && (
          <>
            <div className="divider" />
            <button type="button" className="menu-item dd-menu-danger" onClick={() => setConfirmDelete(true)} data-testid="progress-entry-delete"><IconTrash /> Delete update</button>
          </>
        )}
        {onlyMeDream && <div className="dd-menu-note muted tiny">{ONLY_ME_DREAM_LINE}</div>}
        {isSession && (
          <div className="dd-menu-note muted tiny" data-testid="progress-entry-menu-note">
            {detached
              ? 'Its coaching session was later removed, so this value stays private.'
              : shareBlocked
                ? 'Your coach recorded a new value for this session after you hid this one, so this one stays private.'
                : 'Recorded by your coach — the value itself is changed in a session.'}
          </div>
        )}
      </Dropdown>

      <ConfirmDialog
        open={confirmShare}
        onClose={() => setConfirmShare(false)}
        onConfirm={() => { setConfirmShare(false); void setPrivacy(false); }}
        title="Share this update with your coach?"
        body={`Your coach and the Director will be able to see this ${entry.value}%${entry.note ? ' and its note, unless the note is private' : ''}. You can make it private again later.`}
        confirmLabel="Share"
        loading={update.isPending}
      />
      <ConfirmDialog
        open={confirmHide}
        onClose={() => setConfirmHide(false)}
        onConfirm={() => { setConfirmHide(false); void setPrivacy(true); }}
        title="Make this session value private?"
        body={`This ${entry.value}% was recorded in a coaching session with ${entry.recordedBy.name}. Making it private removes it from your coach’s views — their charts, the session grid and your shared history. You can share it again later, unless your coach records a new value for that session in the meantime.`}
        confirmLabel="Make private"
        loading={update.isPending}
      />
      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() => void doDelete()}
        title="Delete this update?"
        body={deleteBody}
        confirmLabel="Delete update"
        danger
        loading={remove.isPending}
      />
      {editingNote && <EntryEditDialog entry={entry} draft={draft} onChange={patchDraft} covered={covered} onClose={closeEditor} onShowPrivate={askUnlock} />}
      <UnlockDialog open={unlocking} onClose={onUnlockClosed} onUnlock={unlockPrivate} />
    </div>
  );
}

/** Edit an entry: value (own self check-ins only) and the attached note with its privacy. The draft is the row's. */
function EntryEditDialog({ entry, draft, onChange, covered, onClose, onShowPrivate }: {
  entry: ProgressEntry;
  draft: EditDraft;
  onChange: (patch: Partial<EditDraft>) => void;
  /** The draft held a private note when private entries went out of view: it waits, covered, until they're shown. */
  covered: boolean;
  onClose: () => void;
  onShowPrivate: () => void;
}) {
  const { auth } = useAuth();
  const { toast } = useToast();
  const update = useUpdateProgress('me');
  const isSession = entry.source === 'session';
  const unlocked = !!auth?.privateUnlocked;
  // With private entries hidden, a note the dreamer can't see may already sit under this entry (`hiddenNote`).
  const { value, note, notePrivate, hiddenNote, merged } = draft;
  const setValue = (v: number) => onChange({ value: v });
  const setNote = (v: string) => onChange({ note: v });
  const setNotePrivate = (v: boolean) => onChange({ notePrivate: v });
  const setHiddenNote = (v: boolean) => onChange({ hiddenNote: v });
  const [error, setError] = useState<string | null>(null);
  const hasNote = note.trim().length > 0;

  const save = async () => {
    setError(null);
    setHiddenNote(false);
    const patch: { progressId: number; value?: number; note?: string | null; notePrivate?: boolean } = { progressId: entry.id };
    if (!isSession && value !== entry.value) patch.value = value;
    const trimmed = note.trim();
    if (trimmed !== (entry.note?.body ?? '')) patch.note = trimmed ? trimmed : null;
    if (trimmed && notePrivate !== (entry.note?.isPrivate ?? false)) patch.notePrivate = notePrivate;
    // A new note on a private update is private too, so it stays private if the update is shared later.
    if (trimmed && !entry.note) patch.notePrivate = notePrivate || entry.isPrivate;
    if (patch.value === undefined && patch.note === undefined && patch.notePrivate === undefined) { onClose(); return; }
    try {
      await update.mutateAsync(patch);
      // Judge by what was asked for, never by the response: it only carries what can be seen right now.
      const madePrivate = !entry.isPrivate && patch.notePrivate === true && !entry.note?.isPrivate;
      privacyToast(toast, madePrivate, unlocked, patch.note === null ? 'Note removed.' : 'Update saved.', 'Saved — your note is private.');
      onClose();
    } catch (e) {
      if (isConflict(e) && !unlocked) setHiddenNote(true);
      else setError(errorMessage(e));
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={isSession ? (entry.note ?? draft.seenNote ? 'Edit note' : 'Add a note') : 'Edit update'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={update.isPending}>Cancel</Button>
          <Button variant="primary" onClick={() => void save()} loading={update.isPending} data-testid="entry-edit-save">Save</Button>
        </>
      }
    >
      <div className="stack dd-dialog" data-testid="entry-edit-dialog">
        <div className="row-wrap">
          <SourceChip source={entry.source} coachName={isSession && entry.sessionId != null ? entry.recordedBy.name : undefined} />
          <span className="muted small">{fmtDateTime(entry.occurredAt)}</span>
        </div>
        {isSession ? (
          <div className="callout callout-muted">
            <IconInfo />
            <span>
              {entry.sessionId == null
                ? `The ${entry.value}% was recorded by ${entry.recordedBy.name} in a coaching session that was later removed. You can add your own note to it, or delete it from the menu.`
                : `The ${entry.value}% was recorded by ${entry.recordedBy.name} during your session. You can add your own note to it; the value itself is changed in a session.`}
            </span>
          </div>
        ) : (
          <Field label="Progress">
            <PercentInput value={value} onChange={setValue} color={DREAM_COLOR} label="Progress" />
          </Field>
        )}
        {covered ? <CoveredDraft onShowPrivate={onShowPrivate} testId="entry-edit-covered" /> : (
          <Field label="Note" htmlFor={`dd-entry-note-${entry.id}`} hint={entry.note ? 'Clear the text to remove the note.' : undefined}>
            <TextArea id={`dd-entry-note-${entry.id}`} value={note} onChange={(e) => setNote(e.target.value)} rows={3} placeholder="What was behind this number?" data-testid="entry-edit-note" />
          </Field>
        )}
        {merged && !covered && <div className="muted tiny" data-testid="entry-edit-kept">Your private note is back, with what you typed below it.</div>}
        {hasNote && !covered && !entry.isPrivate && (
          <ShareChoice caption="Your note" testId="entry-edit-note-private" value={notePrivate} onChange={setNotePrivate} labels={['Note shared with coach', 'Note private']} />
        )}
        {hasNote && entry.isPrivate && <div className="muted tiny">This update is private, so its note is private too.</div>}
        {hiddenNote && !unlocked && (
          <div className="callout callout-private dd-hidden-note" role="status" data-testid="entry-edit-hidden-note">
            <IconLock />
            <div className="dd-hidden-note-body">
              <span>This update already has a note that is hidden right now. Show private entries to see it and edit it here — what you typed stays.</span>
              <Button variant="secondary" size="sm" onClick={onShowPrivate} data-testid="entry-edit-show-private"><IconUnlock /> Show private entries</Button>
            </div>
          </div>
        )}
        {error && <div className="callout callout-muted" role="alert">{error}</div>}
      </div>
    </Modal>
  );
}
