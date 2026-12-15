/**
 * Intention items in a list (owner decisions #179–#181): the dreamer's own list, the staff dreamer page's tab, a
 * dream's page, Home and a session's record. Stored as `actions` (the internal name); on screen always "intention
 * items". Each row is the session's `IntentionItem`.
 *
 * Privacy: the server only ever returns rows the viewer may see, so nothing here
 * filters by `isPrivate`. `isPrivate` can only be true on the dreamer's own rows
 * while their session is unlocked; staff mode shows no privacy UI or wording at all.
 */
import { DreamButton } from '@/features/dreams/DreamEditor';
import { useCallback, useEffect, useId, useImperativeHandle, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type Ref } from 'react';
import { RATING_CATEGORIES, CATEGORY_META, isRatingCategory, type RatingCategory } from '@shared/care';
import type { ActionItem, ActionStatus, ActionTimeline } from '@shared/types';
import { localDay, sortByActionTimeline } from '@shared/actionTimeline';
import { useCreateAction, useDeleteAction, useUpdateAction, type DreamerRef } from '@/api/hooks';
import { errorMessage } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import { useToast, type ToastOptions } from '@/components/toast';
import { Button, CategoryChip, ConfirmDialog, Dropdown, EmptyState, Field, PrivacyToggle, TextArea } from '@/components/ui';
import { IconArchive, IconCheck, IconEdit, IconInfo, IconList, IconLock, IconMore, IconPlus, IconRotate, IconStar, IconTrash, IconUnlock } from '@/components/icons';
import { firstName, fmtDate } from '@/lib/format';
import { CoveredDraft, useCovered, useKeptDraft } from '@/features/dreamer/drafts';
import { privacyDefault, rememberPrivacy } from '@/features/dreamer/CareShared';
import { PRIVATE_HIDDEN_MSG, showPrivateOption } from './PrivacyControl';
import { ActionTimelinePicker, type ActionOrder } from './ActionTimeline';
import { IntentionItem } from './Intentions';
import { toIntention } from '@/api/intentionHooks';

export type ActionMode = 'dreamer' | 'staff';
import { DreamOptions, ONLY_ME_DREAM_LINE } from '@/features/dreams/DreamChips';
import type { DreamRef } from '@/features/dreams/dreamList';

export interface ActionListProps {
  /** 'me' for the dreamer's own pages, numeric id for staff pages. */
  dreamerRef: DreamerRef;
  /** Already-fetched actions (any statuses); the list filters by `filter`. */
  actions: ActionItem[];
  /** The dreamer's dreams, for linking/labels. */
  dreams: DreamRef[];
  /** dreamer: privacy toggle + delete available. staff: coach controls only (no privacy UI). */
  mode: ActionMode;
  /** Inside a live session: new actions are tagged with this session. */
  sessionId?: number | null;
  /** Which statuses to show (default 'active'). */
  filter?: 'active' | 'completed' | 'archived' | 'all';
  /** Render the inline "Add action" composer at the top. */
  showAdd?: boolean;
  /** Denser layout for sidebars/workspaces. */
  compact?: boolean;
  emptyTitle?: string;
  emptyBody?: string;
  /** With filter 'all': which group an action is listed under (default: its status). */
  groupOf?: (action: ActionItem) => ActionStatus;
  /** With filter 'all': group headings other than the status names. */
  groupLabels?: Partial<Record<ActionStatus, string>>;
  /** Told when an inline edit gets changes that aren't saved yet (and with null once they're saved or dropped). */
  onEditChange?: (actionId: number, edit: OpenActionEdit | null) => void;
  /** 'latest' (default): the server's order. 'timeline': what is coming up first, then days gone by, within each group (see `compareByTimeline`). */
  order?: ActionOrder;
}

/** An inline edit with unsaved changes, so a page can ask about it before it would be lost (e.g. completing a session). */
export interface OpenActionEdit {
  /** The action's title before the edit. */
  title: string;
  /** Saves the edit; resolves false if it didn't save (the form stays open and says why). */
  save: () => Promise<boolean>;
  /** Closes the form without saving. */
  discard: () => void;
}

export interface ActionComposerProps {
  dreamerRef: DreamerRef;
  dreams: DreamRef[];
  mode: ActionMode;
  sessionId?: number | null;
  /** Preselect a dream or category (e.g. from a dream detail page). A change applies while nothing is typed. */
  defaultDreamId?: number | null;
  defaultCategory?: ActionItem['category'];
  /**
   * Called once the action is saved (the reply is null for a private action while private entries are hidden).
   * `typing`: the next action is being typed by then, so a page that closes the form on success leaves it open.
   */
  onDone?: (action: ActionItem | null, typing: boolean) => void;
  onCancel?: () => void;
  autoFocus?: boolean;
  /** Told whenever the typed title changes, so a page can tell when an action is typed but not yet added. */
  onDraftChange?: (title: string) => void;
  /** Lets a page add or discard what's typed (e.g. before it completes a session). */
  ref?: Ref<ActionComposerHandle>;
}

export interface ActionComposerHandle {
  /** Adds what's typed; resolves false if the save failed (it's then listed under the form as not added). */
  submit: () => Promise<boolean>;
  /** Clears the form. */
  discard: () => void;
  /** An action is on its way or wasn't added. */
  hasUnsaved: () => boolean;
  /** Waits for every action on its way, then tries again any that weren't added; resolves with the titles still not added. */
  settle: () => Promise<string[]>;
}

/* ---------- Shared helpers ---------- */

const STATUS_LABEL: Record<ActionStatus, string> = { active: 'Active (+)', completed: 'Done (✓)', archived: 'Inactive (−)' };

interface DreamLabel { title: string }

/**
 * Dream titles by id, for the tag on an action row.
 */
function useDreamLabels(_dreamerRef: DreamerRef, dreams: DreamRef[]) {
  return useMemo(() => new Map<number, DreamLabel>(dreams.map((d) => [d.id, { title: d.title }])), [dreams]);
}

/** Dreams come in the server's order (focus dreams first, then as added). */
const sortDreams = (dreams: DreamRef[]) => dreams;

/** The pair of optional link controls (dream + CARE area). Shared by the composer and the edit form. */
function LinkSelects({ dreams, labels, dreamId, category, onDreamId, onCategory, disabled, compact, idPrefix }: {
  dreams: DreamRef[];
  labels: Map<number, DreamLabel>;
  dreamId: number | null;
  category: RatingCategory | null;
  onDreamId: (v: number | null) => void;
  onCategory: (v: RatingCategory | null) => void;
  disabled?: boolean;
  /** Pill-shaped inline selects (composer) instead of labelled fields (edit form). */
  compact?: boolean;
  idPrefix: string;
}) {
  const dreamSelect = (
    <select
      id={`${idPrefix}-dream`}
      className={compact ? `da-select da-select-dream${dreamId != null ? ' is-set' : ''}` : undefined}
      value={dreamId ?? ''}
      onChange={(e) => onDreamId(e.target.value ? Number(e.target.value) : null)}
      disabled={disabled}
      aria-label={compact ? 'Link to a dream' : undefined}
      data-testid="action-dream-select"
    >
      <option value="">{compact ? 'Link to a dream' : 'Not linked to a dream'}</option>
      <DreamOptions dreams={dreams} selectedId={dreamId} />
    </select>
  );
  const categorySelect = (
    <select
      id={`${idPrefix}-category`}
      className={compact ? `da-select${category ? ' is-set' : ''}` : undefined}
      value={category ?? ''}
      onChange={(e) => onCategory(isRatingCategory(e.target.value) ? e.target.value : null)}
      disabled={disabled}
      aria-label={compact ? 'CARE area' : undefined}
      style={compact && category ? ({ '--da-color': CATEGORY_META[category].color, '--da-tint': CATEGORY_META[category].tint } as React.CSSProperties) : undefined}
      data-testid="action-category-select"
    >
      <option value="">{compact ? 'CARE area' : 'No CARE area'}</option>
      {RATING_CATEGORIES.map((c) => (
        <option key={c} value={c}>{CATEGORY_META[c].label}</option>
      ))}
    </select>
  );
  if (compact) return <>{dreamSelect}{categorySelect}</>;
  return (
    <div className="da-link-fields">
      <Field label="Dream" htmlFor={`${idPrefix}-dream`}>{dreamSelect}</Field>
      <Field label="CARE area" htmlFor={`${idPrefix}-category`}>{categorySelect}</Field>
    </div>
  );
}

/* ---------- Composer ---------- */

type ComposerDraft = { title: string; details: string; showDetails: boolean; dreamId: number | null; category: RatingCategory | null; isPrivate: boolean; timeline: ActionTimeline | null };
type NotAdded = { key: number; draft: ComposerDraft; error: string };

/** The "Add an intention item" form (title, optional details, dream/category link, privacy in dreamer mode). */
export function ActionComposer({ dreamerRef, dreams, mode, sessionId, defaultDreamId, defaultCategory, onDone, onCancel, autoFocus, onDraftChange, ref }: ActionComposerProps) {
  const { auth } = useAuth();
  const { toast } = useToast();
  const create = useCreateAction(dreamerRef);
  const sorted = useMemo(() => sortDreams(dreams), [dreams]);
  const labels = useDreamLabels(dreamerRef, dreams);
  const id = useId();
  const titleRef = useRef<HTMLInputElement>(null);

  const [title, setTitle] = useState('');
  const [details, setDetails] = useState('');
  const [showDetails, setShowDetails] = useState(false);
  const [dreamId, setDreamId] = useState<number | null>(defaultDreamId ?? null);
  const [category, setCategory] = useState<RatingCategory | null>(defaultCategory ?? null);
  const [timeline, setTimeline] = useState<ActionTimeline | null>(null);
  // A dreamer's new action starts with the sharing choice last saved on this device.
  const startPrivate = () => mode === 'dreamer' && privacyDefault('action');
  const [isPrivate, setIsPrivate] = useState(startPrivate);
  // Saves still on their way: several can be, since the next action can be typed straight away.
  const [saving, setSaving] = useState(0);
  const inflight = useRef(new Set<Promise<boolean>>());
  // Actions whose save failed. The next one is often typed by then, so each keeps its words here, says
  // why, and can be tried again or dropped.
  const [notAdded, setNotAddedState] = useState<NotAdded[]>([]);
  const notAddedRef = useRef<NotAdded[]>([]);
  const setNotAdded = (update: (list: NotAdded[]) => NotAdded[]) => { notAddedRef.current = update(notAddedRef.current); setNotAddedState(notAddedRef.current); };
  const failures = useRef(0);
  // In a session the new row appears right under the composer, so a toast (over the next field the coach
  // types into) would only get in the way; screen readers hear it from here instead.
  const quiet = mode === 'staff' && sessionId != null;
  const [announce, setAnnounce] = useState('');

  const trimmed = title.trim();
  const canSubmit = trimmed.length > 0;
  const typing = trimmed !== '' || details.trim() !== '';
  // Read when a save comes back: whether the next action is being typed by then.
  const typingRef = useRef(typing);
  typingRef.current = typing;
  // A private draft goes under cover when private entries are hidden (it can still be added) and comes back when shown.
  // An action linked to a dream that is only for the dreamer is Only me too.
  const dreamOnlyMe = mode === 'dreamer' && !!sorted.find((d) => d.id === dreamId)?.isPrivate;
  const [covered, uncover] = useCovered(mode === 'dreamer' && isPrivate && typing);

  // The page's preselection changed (a filter, say): an empty form takes it; one being typed keeps its own links.
  const [defaults, setDefaults] = useState({ dreamId: defaultDreamId ?? null, category: defaultCategory ?? null });
  if (defaults.dreamId !== (defaultDreamId ?? null) || defaults.category !== (defaultCategory ?? null)) {
    setDefaults({ dreamId: defaultDreamId ?? null, category: defaultCategory ?? null });
    if (!typing) { setDreamId(defaultDreamId ?? null); setCategory(defaultCategory ?? null); }
  }

  const onDraftRef = useRef(onDraftChange);
  onDraftRef.current = onDraftChange;
  useEffect(() => { onDraftRef.current?.(title); }, [title]);

  const fill = (d: ComposerDraft) => {
    setTitle(d.title);
    setDetails(d.details);
    setShowDetails(d.showDetails);
    setDreamId(d.dreamId);
    setCategory(d.category);
    setIsPrivate(d.isPrivate);
    setTimeline(d.timeline);
  };

  // The draft is gone (added, or discarded), so whatever is typed next is written in view.
  const clear = () => { fill({ title: '', details: '', showDetails: false, dreamId: defaultDreamId ?? null, category: defaultCategory ?? null, isPrivate: startPrivate(), timeline: null }); uncover(); };

  /** Saves one action; resolves whether it went through. If not, it's kept as not added. */
  const send = (draft: ComposerDraft): Promise<boolean> => {
    const name = draft.title.trim();
    setSaving((n) => n + 1);
    const p = create
      .mutateAsync({
        title: name,
        details: draft.details.trim() || undefined,
        dreamId: draft.dreamId,
        category: draft.category,
        sessionId: sessionId ?? undefined,
        ...(draft.timeline ? { timeline: draft.timeline } : {}),
        ...(mode === 'dreamer' ? { isPrivate: draft.isPrivate } : {}),
      })
      .then(
        (action) => {
          if (mode === 'dreamer') rememberPrivacy('action', draft.isPrivate);
          if (mode === 'dreamer' && draft.isPrivate) toast(auth?.privateUnlocked ? 'Added as a private intention item — only you can see it.' : PRIVATE_HIDDEN_MSG, 'private', showPrivateOption(auth));
          else if (quiet) setAnnounce(`Added “${name}”.`);
          else toast('Intention item added.');
          onDone?.(action, typingRef.current);
          return true;
        },
        (err) => {
          setNotAdded((list) => [...list, { key: ++failures.current, draft, error: errorMessage(err) }]);
          return false;
        },
      )
      .finally(() => { inflight.current.delete(p); setSaving((n) => n - 1); });
    inflight.current.add(p);
    return p;
  };

  /** Saves what's typed; resolves whether it went through. */
  const save = (): Promise<boolean> => {
    if (!canSubmit) return Promise.resolve(true);
    // The form clears at once, so whatever is typed next starts the next action instead of being lost
    // while this one saves.
    const draft = { title, details, showDetails, dreamId, category, isPrivate, timeline };
    clear();
    return send(draft);
  };

  const retry = (item: NotAdded) => { setNotAdded((list) => list.filter((x) => x !== item)); return send(item.draft); };
  const drop = (item: NotAdded) => setNotAdded((list) => list.filter((x) => x !== item));

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (!canSubmit) return;
    void save();
    // Ready for the next one (after a click on Add, too).
    titleRef.current?.focus();
  };

  useImperativeHandle(ref, () => ({
    submit: save,
    discard: clear,
    hasUnsaved: () => inflight.current.size > 0 || notAddedRef.current.length > 0,
    settle: async () => {
      await Promise.all([...inflight.current]);
      await Promise.all(notAddedRef.current.map(retry));
      return notAddedRef.current.map((x) => x.draft.title.trim());
    },
  }));

  const onDetailsKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submit(); }
    if (e.key === 'Escape' && onCancel) onCancel();
  };

  return (
    <form className={`da-composer da-composer-${mode}`} onSubmit={submit} data-testid="action-composer" aria-busy={saving > 0 || undefined}>
      <div className="da-composer-main">
        {covered ? <CoveredDraft testId="action-composer-covered" /> : <input
          ref={titleRef}
          id={`${id}-title`}
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Escape' && onCancel) onCancel(); }}
          placeholder={mode === 'dreamer' ? 'One small step' : 'A next step'}
          aria-label="New intention item"
          maxLength={300}
          autoFocus={autoFocus}
          autoComplete="off"
          data-testid="action-title-input"
        />}
        {/* Only an empty form shows the spinner: with the next title typed, Add (and Enter) must still work. */}
        <Button type="submit" variant="primary" disabled={!canSubmit} loading={saving > 0 && !canSubmit} data-testid="add-action">
          <IconPlus /> Add
        </Button>
      </div>
      {/* Covered, a private draft shows nothing of itself: not its details, nor what it is linked to. */}
      {showDetails && !covered && (
        <TextArea
          value={details}
          onChange={(e) => setDetails(e.target.value)}
          onKeyDown={onDetailsKey}
          placeholder="Details — why this matters, where to start, anything to remember"
          aria-label="Intention item details"
          rows={2}
          maxLength={4000}
          autoFocus
          data-testid="action-details-input"
        />
      )}
      {!covered && <ActionTimelinePicker value={timeline} onChange={setTimeline} idPrefix={`${id}-when`} />}
      <div className="da-composer-options">
        {!showDetails && !covered && (
          <button type="button" className="da-text-btn" onClick={() => setShowDetails(true)} data-testid="action-details-toggle">
            <IconPlus /> Add details
          </button>
        )}
        {!covered && <LinkSelects dreams={sorted} labels={labels} dreamId={dreamId} category={category} onDreamId={(v) => { setDreamId(v); if (mode === 'dreamer' && sorted.find((d) => d.id === v)?.isPrivate) setIsPrivate(true); }} onCategory={setCategory} compact idPrefix={`${id}-link`} />}
        {mode === 'dreamer' && !covered && (
          <span data-testid="action-privacy-toggle"><PrivacyToggle value={isPrivate || dreamOnlyMe} onChange={setIsPrivate} disabled={dreamOnlyMe} size="sm" labels={['Shared with coach', 'Private']} explain={dreamOnlyMe ? ONLY_ME_DREAM_LINE : undefined} /></span>
        )}
        {onCancel && (
          <Button type="button" variant="ghost" size="sm" className="da-composer-cancel" onClick={onCancel} disabled={saving > 0} data-testid="action-cancel">
            Cancel
          </Button>
        )}
      </div>
      {notAdded.map((item) => (
        <div key={item.key} className="callout callout-muted da-not-added" role="alert" data-testid="action-not-added">
          <IconInfo />
          {/* A private one keeps its words out of sight while private entries are hidden; Retry still adds it as private. */}
          <span className="da-not-added-text">Not added: {mode === 'dreamer' && item.draft.isPrivate && !auth?.privateUnlocked ? 'a private intention item' : <b>“{item.draft.title.trim()}”</b>} — {item.error}</span>
          <span className="da-not-added-btns">
            <Button type="button" variant="secondary" size="sm" onClick={() => void retry(item)} data-testid="action-not-added-retry">Retry</Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => drop(item)} data-testid="action-not-added-discard">Discard</Button>
          </span>
        </div>
      ))}
      {quiet && <span className="sr-only" role="status">{announce}</span>}
    </form>
  );
}

/* ---------- List ---------- */

/**
 * The full list (the dreamer's intention items, the staff tab, a dream's page, a session's record). Each item is the
 * same one-line row as in a coaching session (`IntentionItem`): its mark, words, timeline chip and updates to the
 * right, the most recent bold. Here the row also says which dream or area it is about, and has an options menu:
 * edit (words, details, dream, area, when), mark active / inactive / done, privacy (the dreamer's own), remove.
 */
export function ActionList({ dreamerRef, actions, dreams, mode, sessionId, filter = 'active', showAdd, compact, emptyTitle, emptyBody, groupOf, groupLabels, onEditChange, order = 'latest' }: ActionListProps) {
  const sorted = useMemo(() => sortDreams(dreams), [dreams]);
  const labels = useDreamLabels(dreamerRef, dreams);

  const inFilter = filter === 'all' ? actions : actions.filter((a) => a.status === filter);
  const visible = useMemo(() => (order === 'timeline' ? sortByActionTimeline(inFilter, localDay()) : inFilter), [order, inFilter]);
  const groupFor = groupOf ?? ((a: ActionItem) => a.status);
  const groups: { status: ActionStatus; items: ActionItem[] }[] =
    filter === 'all'
      ? (['active', 'completed', 'archived'] as ActionStatus[]).map((status) => ({ status, items: visible.filter((a) => groupFor(a) === status) })).filter((g) => g.items.length > 0)
      : [{ status: filter, items: visible }];
  // The one item with an update box open beside it, if any.
  const [updating, setUpdating] = useState<{ id: number; initial?: string } | null>(null);

  // Marking an item can move it to another group (or off this list), which remounts it and drops the keyboard
  // focus. Once the list has caught up, put the focus back on the same control of that row, or of the row that
  // took its place.
  const listRef = useRef<HTMLDivElement>(null);
  const refocus = useRef<{ id: number; control: RowControl; index: number; at: number } | null>(null);
  const onStatusChanged = useCallback((id: number, control: RowControl) => {
    const rows = [...(listRef.current?.querySelectorAll<HTMLElement>('[data-testid="intention"]') ?? [])];
    refocus.current = { id, control, index: rows.findIndex((r) => r.dataset.intentionId === String(id)), at: Date.now() };
  }, []);
  useEffect(() => {
    const want = refocus.current;
    const root = listRef.current;
    if (!want || !root) return;
    if (Date.now() - want.at > 5000) { refocus.current = null; return; }
    const active = document.activeElement;
    const row = root.querySelector<HTMLElement>(`[data-intention-id="${want.id}"]`);
    // Still on the row (it hasn't moved yet), or the person has moved on: nothing to do.
    if (active && active !== document.body) { if (!row?.contains(active)) refocus.current = null; return; }
    refocus.current = null;
    const rows = [...root.querySelectorAll<HTMLElement>('[data-testid="intention"]')];
    const target = row ?? rows[Math.min(Math.max(want.index, 0), rows.length - 1)];
    target?.querySelector<HTMLElement>(`[data-testid="${CONTROL_TESTID[want.control]}"]`)?.focus();
  }, [actions]);

  return (
    <div className={`da-list${compact ? ' da-compact' : ''}`} data-testid="action-list" data-mode={mode} data-order={order} ref={listRef}>
      {showAdd && (
        <div className="da-list-add">
          <ActionComposer dreamerRef={dreamerRef} dreams={sorted} mode={mode} sessionId={sessionId} />
        </div>
      )}
      {visible.length === 0 ? (
        <EmptyState icon={<IconList />} title={emptyTitle ?? 'Nothing here right now'}>
          {emptyBody ?? 'Intention items you name will show up here. They’re yours to keep, change, or mark inactive.'}
        </EmptyState>
      ) : (
        groups.map((g) => (
          <section key={g.status} className="da-group" data-testid={`action-group-${g.status}`}>
            {filter === 'all' && (
              <h4 className="da-group-head">{groupLabels?.[g.status] ?? STATUS_LABEL[g.status]} <span className="da-count tnum">{g.items.length}</span></h4>
            )}
            <ul className="da-rows" aria-label={`Intention items: ${(groupLabels?.[g.status] ?? STATUS_LABEL[g.status]).toLowerCase()}`}>
              {g.items.map((a) => (
                <ActionRow key={a.id} action={a} dreamerRef={dreamerRef} mode={mode} sessionId={sessionId} dreams={sorted} labels={labels} compact={!!compact} onStatusChanged={onStatusChanged} onEditChange={onEditChange}
                  updating={updating?.id === a.id} updateInitial={updating?.id === a.id ? updating.initial : undefined} onStartUpdate={() => setUpdating({ id: a.id })}
                  onUpdateDone={() => setUpdating((u) => (u?.id === a.id ? null : u))} onUpdateFailed={(body) => setUpdating({ id: a.id, initial: body })} />
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}

/* ---------- Row ---------- */

type RowControl = 'mark' | 'done' | 'menu';
const CONTROL_TESTID: Record<RowControl, string> = { mark: 'intention-toggle', done: 'intention-done', menu: 'action-menu' };

function ActionRow({ action, dreamerRef, mode, sessionId, dreams, labels, compact, onStatusChanged, onEditChange, updating, updateInitial, onStartUpdate, onUpdateDone, onUpdateFailed }: {
  action: ActionItem;
  dreamerRef: DreamerRef;
  mode: ActionMode;
  sessionId?: number | null;
  dreams: DreamRef[];
  labels: Map<number, DreamLabel>;
  compact: boolean;
  /** A status change went through (from the mark, the done button or the menu), so the row may move. */
  onStatusChanged: (id: number, control: RowControl) => void;
  onEditChange?: (actionId: number, edit: OpenActionEdit | null) => void;
  updating: boolean;
  updateInitial?: string;
  onStartUpdate: () => void;
  onUpdateDone: () => void;
  onUpdateFailed: (body: string) => void;
}) {
  const { auth } = useAuth();
  const { toast } = useToast();
  const update = useUpdateAction(dreamerRef);
  const remove = useDeleteAction(dreamerRef);
  // The edit's draft is kept by a dreamer page, so it is still here after the list loads again (hiding private entries).
  const { draft, setDraft, patchDraft, covered } = useKeptDraft<EditDraft>(`action-${action.id}`, editDraftPrivate);
  const editing = draft !== null;
  // Opened from this row's menu (not found again after the list reloaded): only then does the form take the focus.
  const [opened, setOpened] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmShare, setConfirmShare] = useState(false);
  const [expanded, setExpanded] = useState(false);

  // Reflect the server's latest answer (or the in-flight change) immediately, before the list refetches.
  const shown = useMemo(() => {
    let a = action;
    if (update.data && update.data.id === action.id && update.data.updatedAt >= action.updatedAt) a = { ...update.data, updates: action.updates };
    if (update.isPending && update.variables && update.variables.actionId === action.id) {
      const v = update.variables;
      a = { ...a, ...(v.status ? { status: v.status } : {}), ...(v.isPrivate !== undefined ? { isPrivate: v.isPrivate } : {}) };
    }
    return a;
  }, [action, update.data, update.isPending, update.variables]);
  const item = useMemo(() => toIntention(shown), [shown]);

  const busy = update.isPending || remove.isPending;
  const isDreamer = mode === 'dreamer';
  const mine = auth != null && shown.createdBy.id === auth.user.id;
  const dream = shown.dreamId != null ? dreams.find((d) => d.id === shown.dreamId) : undefined;
  const dreamTitle = dream?.title ?? (shown.dreamId != null ? labels.get(shown.dreamId)?.title : undefined);
  const hasDetails = shown.details.trim().length > 0;
  const showDetails = hasDetails && (!compact || expanded);

  type PatchBody = Omit<Parameters<typeof update.mutate>[0], 'actionId'>;
  const patch = (body: PatchBody, message: string, kind: 'success' | 'info' | 'private' = 'success', after?: () => void, options?: ToastOptions) =>
    update.mutate({ actionId: action.id, ...body }, {
      onSuccess: () => { toast(message, kind, options); after?.(); },
      onError: (e) => toast(errorMessage(e), 'error'),
    });
  /** An Undo button for the toast: puts back what the change replaced, even if this row has left the list by then. */
  const undo = (body: PatchBody, message: string): ToastOptions => ({
    action: { label: 'Undo', onClick: () => { void update.mutateAsync({ actionId: action.id, ...body }).then(() => toast(message), (e: unknown) => toast(errorMessage(e), 'error')); } },
  });

  // Only whoever wrote an item changes its words (the server holds the same rule); anyone may move or mark it.
  const saveEdit = (body: EditBody) =>
    update.mutateAsync({ actionId: action.id, ...body, ...(mine ? {} : { title: undefined, details: undefined }) }).then(
      () => { toast('Saved.'); setDraft(null); return true; },
      (e: unknown) => { toast(errorMessage(e), 'error'); return false; },
    );
  // The page hears about an edit with changes not yet saved, under this item's id.
  const onEditOpen = useCallback((edit: OpenActionEdit | null) => onEditChange?.(action.id, edit), [onEditChange, action.id]);

  const back = isDreamer ? 'Active again — back on your list.' : 'Active again.';
  const setStatus = (status: ActionStatus, control: RowControl) => {
    const was = shown.status;
    const message = status === 'completed' ? 'Done — nicely.' : status === 'archived' ? (isDreamer ? 'Marked inactive — you can bring it back any time.' : 'Marked inactive.') : back;
    patch({ status }, message, status === 'archived' ? 'info' : 'success', () => onStatusChanged(action.id, control),
      status !== 'active' ? undo({ status: was }, was === 'active' ? back : 'Put back.') : undefined);
  };
  const makePrivate = () => patch({ isPrivate: true }, auth?.privateUnlocked ? 'Made private — only you can see this.' : 'Made private. It’s hidden on this screen until you enter your password.', 'private', undefined, undo({ isPrivate: false }, 'Shared with your coach again.'));
  // Sharing shows a private item to the coach at once, so it asks first and can be undone.
  const share = () => patch({ isPrivate: false }, 'Shared with your coach.', 'success', () => setConfirmShare(false), undo({ isPrivate: true }, 'Private again — only you can see this.'));
  const confirmRemove = () =>
    remove.mutate(action.id, {
      onSuccess: () => { setConfirmDelete(false); toast('Intention item removed.', 'info'); },
      onError: (e) => { setConfirmDelete(false); toast(errorMessage(e), 'error'); },
    });

  const metaExtra =
    shown.status === 'completed' && shown.completedAt ? `since ${fmtDate(shown.completedAt)}`
    : shown.status === 'archived' && shown.archivedAt ? `since ${fmtDate(shown.archivedAt)}`
    : undefined;

  const context = (
    <>
      {dreamTitle != null && shown.dreamId != null && (
        <span className="int-ctx">
          <DreamButton dreamerRef={dreamerRef} dreamId={shown.dreamId} className="chip da-chip-link" title={dreamTitle} testId="action-dream-link">
            <IconStar /><span className="da-chip-text">{dreamTitle}</span>
          </DreamButton>
        </span>
      )}
      {shown.category && <span className="int-ctx"><CategoryChip category={shown.category} /></span>}
      {compact && hasDetails && (
        <button type="button" className="da-expand int-ctx" onClick={() => setExpanded((v) => !v)} aria-expanded={expanded} data-testid="action-details-expand">
          {expanded ? 'Hide details' : 'Details'}
        </button>
      )}
    </>
  );

  const menu = (
    <span className="da-menu">
      <Dropdown
        trigger={(open) => (
          <Button variant="ghost" icon size="sm" aria-label={`Options for “${shown.title}”`} aria-haspopup="menu" aria-expanded={open} disabled={busy} data-testid="action-menu">
            <IconMore />
          </Button>
        )}
      >
        <button type="button" className="menu-item" onClick={() => { setOpened(true); setDraft({ title: shown.title, details: shown.details, dreamId: shown.dreamId, category: shown.category, timeline: shown.timeline, isPrivate: isDreamer && shown.isPrivate }); }} data-testid="action-edit"><IconEdit /> Edit</button>
        {shown.status === 'active' && <button type="button" className="menu-item" onClick={() => setStatus('archived', 'menu')} data-testid="action-archive"><IconArchive /> Mark inactive (−)</button>}
        {shown.status !== 'active' && <button type="button" className="menu-item" onClick={() => setStatus('active', 'menu')} data-testid="action-restore"><IconRotate /> Make active again (+)</button>}
        {shown.status !== 'completed' && <button type="button" className="menu-item" onClick={() => setStatus('completed', 'menu')} data-testid="action-complete"><IconCheck /> Mark done (✓)</button>}
        {isDreamer && !dream?.isPrivate && (shown.isPrivate
          ? <button type="button" className="menu-item" onClick={() => setConfirmShare(true)} data-testid="action-share"><IconUnlock /> Share with coach</button>
          : <button type="button" className="menu-item" onClick={makePrivate} data-testid="action-make-private"><IconLock /> Make private</button>)}
        {mine && (
          <>
            <div className="divider" />
            <button type="button" className="menu-item da-menu-danger" onClick={() => setConfirmDelete(true)} data-testid="action-delete"><IconTrash /> Remove</button>
          </>
        )}
      </Dropdown>
    </span>
  );

  const below = editing ? (
    <ActionEditForm
      action={shown}
      draft={draft}
      onChange={patchDraft}
      covered={covered}
      autoFocus={opened}
      dreams={dreams}
      labels={labels}
      pending={update.isPending}
      wordsLocked={!mine}
      onCancel={() => setDraft(null)}
      onSave={saveEdit}
      onOpenChange={onEditChange ? onEditOpen : undefined}
    />
  ) : showDetails ? <div className="da-details" data-testid="action-details">{shown.details}</div> : null;

  return (
    <>
      <IntentionItem
        dreamerRef={dreamerRef}
        intention={item}
        sessionId={sessionId}
        canWrite
        updating={updating}
        updateInitial={updateInitial}
        onStartUpdate={onStartUpdate}
        onUpdateDone={() => onUpdateDone()}
        onUpdateFailed={onUpdateFailed}
        extras={{ context, below, hideLine: editing, menu, busy, metaExtra, onSetStatus: (status, control) => setStatus(status, control) }}
      />
      {isDreamer && (
        <ConfirmDialog
          open={confirmShare}
          onClose={() => setConfirmShare(false)}
          onConfirm={share}
          title="Share this intention item with your coach?"
          body={<>Your coach and the Director will be able to see “{shown.title}”. You can make it private again at any time.</>}
          confirmLabel="Share"
          loading={update.isPending}
        />
      )}
      {mine && (
        <ConfirmDialog
          open={confirmDelete}
          onClose={() => setConfirmDelete(false)}
          onConfirm={confirmRemove}
          title="Remove this intention item?"
          body={<>“{shown.title}” and its updates will be gone for good. If it simply isn’t active any more, <b>Mark inactive</b> keeps it as part of the journey.</>}
          confirmLabel="Remove"
          danger
          loading={remove.isPending}
        />
      )}
    </>
  );
}

/* ---------- Inline edit form ---------- */

const sameTimeline = (a: ActionTimeline | null, b: ActionTimeline | null) =>
  a === b || (!!a && !!b && a.kind === b.kind && a.date === b.date && (a.time ?? null) === (b.time ?? null));

type EditBody = { title: string; details: string; dreamId: number | null; category: RatingCategory | null; timeline: ActionTimeline | null };
/** What the form holds as typed, and whether the action is private (kept by a dreamer page; see `useKeptDraft`). */
type EditDraft = EditBody & { isPrivate: boolean };
const editDraftPrivate = (d: EditDraft) => d.isPrivate;

function ActionEditForm({ action, draft, onChange, covered, autoFocus, dreams, labels, pending, wordsLocked, onSave, onCancel, onOpenChange }: {
  action: ActionItem;
  /** Someone else wrote it: its words and details are theirs, so only where it sits and when can change here. */
  wordsLocked?: boolean;
  draft: EditDraft;
  onChange: (patch: Partial<EditDraft>) => void;
  /** The action is private and private entries went out of view: the edit waits, covered, until they're shown again. */
  covered: boolean;
  /** Take the focus (with the title selected) when the form opens. */
  autoFocus: boolean;
  dreams: DreamRef[];
  labels: Map<number, DreamLabel>;
  pending: boolean;
  onSave: (body: EditBody) => Promise<boolean>;
  onCancel: () => void;
  /** Told while the form has changes that aren't saved yet (null once it has none, or closes). */
  onOpenChange?: (edit: OpenActionEdit | null) => void;
}) {
  const id = useId();
  const { title, details, dreamId, category } = draft;
  // A draft kept from before timelines existed has none.
  const timeline = draft.timeline ?? null;
  const setTimeline = (v: ActionTimeline | null) => onChange({ timeline: v });
  const setTitle = (v: string) => onChange({ title: v });
  const setDetails = (v: string) => onChange({ details: v });
  const setDreamId = (v: number | null) => onChange({ dreamId: v });
  const setCategory = (v: RatingCategory | null) => onChange({ category: v });
  const titleRef = useRef<HTMLInputElement>(null);
  // Found again after the list reloaded, it leaves the focus where it is (and the typed title unselected).
  const focusOnOpen = useRef(autoFocus);
  useEffect(() => { if (focusOnOpen.current) { titleRef.current?.focus(); titleRef.current?.select(); } }, []);

  const trimmed = title.trim();
  const dirty = trimmed !== action.title || details.trim() !== action.details || dreamId !== action.dreamId || category !== action.category || !sameTimeline(timeline, action.timeline);
  const canSave = trimmed.length > 0 && !pending;
  const body = (): EditBody => ({ title: trimmed, details: details.trim(), dreamId, category, timeline });

  // A page can save or drop an edit it would otherwise lose (e.g. completing a session with this form open).
  const latest = useRef({ body, onSave, onCancel, hasTitle: trimmed.length > 0 });
  latest.current = { body, onSave, onCancel, hasTitle: trimmed.length > 0 };
  useEffect(() => {
    onOpenChange?.(dirty ? {
      title: action.title,
      save: () => (latest.current.hasTitle ? latest.current.onSave(latest.current.body()) : Promise.resolve(false)),
      discard: () => latest.current.onCancel(),
    } : null);
  }, [dirty, onOpenChange, action.title]);
  useEffect(() => () => onOpenChange?.(null), [onOpenChange]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!canSave) return;
    if (!dirty) { onCancel(); return; }
    void onSave(body());
  };
  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    // Keys pressed in a dialog opened from here (showing private entries) aren't this form's.
    if (!e.currentTarget.contains(e.target as Node)) return;
    if (e.key === 'Escape') { e.preventDefault(); onCancel(); }
  };

  return (
    <form className="da-edit" onSubmit={submit} onKeyDown={onKey} data-testid="action-edit-form" aria-busy={pending || undefined}>
      {covered ? <CoveredDraft testId="action-edit-covered" /> : (
        <>
          <Field label="Intention item" htmlFor={`${id}-title`} hint={wordsLocked ? `In ${firstName(action.createdBy.name)}’s words, so only they can change them.` : undefined}>
            <input ref={titleRef} id={`${id}-title`} type="text" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} required disabled={pending} readOnly={wordsLocked} data-testid="action-edit-title" />
          </Field>
          {(!wordsLocked || details.trim() !== '') && <Field label="Details" hint={wordsLocked ? undefined : 'Optional — why it matters, where to start.'}>
            <TextArea
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); (e.currentTarget.form as HTMLFormElement | null)?.requestSubmit(); } }}
              rows={2}
              maxLength={4000}
              disabled={pending}
              readOnly={wordsLocked}
              aria-label="Details"
              data-testid="action-edit-details"
            />
          </Field>}
          <LinkSelects dreams={dreams} labels={labels} dreamId={dreamId} category={category} onDreamId={setDreamId} onCategory={setCategory} disabled={pending} idPrefix={`${id}-link`} />
          {dreams.find((d) => d.id === dreamId)?.isPrivate && <div className="muted tiny" data-testid="action-edit-only-me">{ONLY_ME_DREAM_LINE}</div>}
          <Field label="When" hint="Optional — pick one, or leave it open.">
            <ActionTimelinePicker value={timeline} onChange={setTimeline} disabled={pending} idPrefix={`${id}-when`} />
          </Field>
        </>
      )}
      <div className="da-edit-actions">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel} disabled={pending} data-testid="action-edit-cancel">Cancel</Button>
        <Button type="submit" variant="primary" size="sm" disabled={!canSave} loading={pending} data-testid="action-edit-save">Save</Button>
      </div>
    </form>
  );
}
