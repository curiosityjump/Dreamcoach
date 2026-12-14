/**
 * /dreams — the Dream Journal: every dream the dreamer keeps, as many as they like, with sort, filter and group.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { MAX_FOCUS_DREAMS } from '@shared/dreams';
import type { Dream } from '@shared/types';
import { useAuth } from '@/auth/AuthContext';
import { useDreams, useSessions } from '@/api/hooks';
import { errorMessage } from '@/api/client';
import { Button, Card, EmptyState, PageHeader, Skeleton } from '@/components/ui';
import { IconInfo, IconPlus, IconStar } from '@/components/icons';
import { useToast } from '@/components/toast';
import { plural } from '@/lib/format';
import { DreamList, useDreamView } from '@/features/dreams/DreamList';
import { DreamListControls } from '@/features/dreams/DreamListControls';
import { DreamDialogs, useDreamActions } from '@/features/dreams/DreamMenu';
import { GROUP_LABELS, applyView, clearFilters, activeFilters, matchesView, type DreamView } from '@/features/dreams/dreamList';
import { privacyToast } from './DreamsProgressDialog';
import { useLastKnown } from './drafts';
import { PrivateHiddenHint, rememberPrivate } from './CareShared';
import { askShowPrivate } from '@/features/shared/PrivacyControl';

const NO_DREAMS: Dream[] = [];

export function DreamsPage() {
  const { auth } = useAuth();
  const { toast } = useToast();
  const unlocked = !!auth?.privateUnlocked;
  const dreams = useDreams('me');
  const sessions = useSessions('me');
  const actions = useDreamActions('me', 'dreamer');
  const [view, setView] = useDreamView(`dc:dreams:view:${auth?.user.id ?? 0}`);
  const [search, setSearch] = useState('');
  // Hiding private entries loads the dreams again. The cards stay meanwhile so an open dialog keeps what's typed,
  // but a dream that is only for the dreamer leaves the screen the moment private entries are hidden.
  const kept = useLastKnown(dreams.data);
  const shown = useMemo(() => (kept ? (unlocked ? kept : kept.filter((d) => !d.isPrivate)) : undefined), [kept, unlocked]);
  const refreshing = !dreams.data;
  // While private entries are showing, this device learns whether there are Only-me dreams, so it can say so once they are hidden.
  useEffect(() => { if (unlocked && dreams.data) rememberPrivate(auth, 'dreams', dreams.data.some((d) => d.isPrivate)); }, [unlocked, dreams.data, auth]);
  // "Only me" chosen in the Sharing filter while private entries are hidden: ask for the password, then apply it.
  const [wantPrivate, setWantPrivate] = useState(false);
  useEffect(() => { if (unlocked && wantPrivate) { setWantPrivate(false); setView({ ...view, sharing: 'private' }); } }, [unlocked, wantPrivate]); // eslint-disable-line react-hooks/exhaustive-deps
  const list = shown ?? NO_DREAMS;
  const opts = { canSeePrivate: unlocked };
  const groups = useMemo(() => applyView(list, view, search, { canSeePrivate: unlocked }), [list, view, search, unlocked]);
  const count = groups.reduce((n, g) => n + g.dreams.length, 0);
  const focusCount = list.filter((d) => d.isFocus).length;
  const filtered = activeFilters(view, opts).length > 0 || search.trim() !== '';
  const clear = () => { setView(clearFilters(view)); setSearch(''); };

  // After adding: bring the new card into view and put focus on its title.
  const [justAdded, setJustAdded] = useState<number | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (justAdded == null) return;
    const link = listRef.current?.querySelector<HTMLElement>(`[data-dream-id="${justAdded}"] [data-testid="dream-card-link"]`);
    if (!link) return;
    link.scrollIntoView({ block: 'center' });
    link.focus({ preventScroll: true });
    setJustAdded(null);
  }, [justAdded, groups]);
  const onAdded = (dream: Dream | null, wasPrivate: boolean) => {
    if (dream && !matchesView(dream, view, search, opts)) {
      toast('Dream added. It isn’t showing because of your filters.', wasPrivate ? 'private' : 'success', { action: { label: 'Show all', onClick: () => { setView({ ...clearFilters(view), status: 'all' }); setSearch(''); setJustAdded(dream.id); } } });
      return;
    }
    privacyToast(toast, wasPrivate, unlocked, 'Dream added.', 'Dream added. Only you can see it.');
    if (dream) setJustAdded(dream.id);
  };

  // The default view leaves out dreams that were let go; say so, or "10 of 11" looks like one went missing.
  const letGoHidden = view.status === 'current' ? list.filter((d) => d.status === 'let_go' && matchesView(d, { ...view, status: 'all' }, search, opts)).length : 0;
  const resultLine = !shown || list.length === 0 ? ''
    : `${count === list.length ? plural(list.length, 'dream') : `Showing ${count} of ${plural(list.length, 'dream')}`}${view.group !== 'none' && count > 0 ? `, grouped by ${GROUP_LABELS[view.group].toLowerCase()}` : ''}`;
  const addButton = (testId: string, block?: boolean) => <Button variant="primary" block={block} onClick={() => actions.open({ kind: 'add' })} data-testid={testId}><IconPlus /> Add a dream</Button>;

  return (
    <div className="page dd-page">
      <PageHeader
        eyebrow="Dream Journal"
        title="Your dreams"
        lead="Every dream you’d love to live, big or small. Add as many as you like, whenever one comes to you."
        actions={<>
          {list.some((d) => !d.isPrivate) && <Button variant="secondary" onClick={() => actions.open({ kind: 'focus' })} data-testid="dream-focus-open"><IconStar /> Focus dreams <span className="muted tnum">({focusCount > MAX_FOCUS_DREAMS ? focusCount : `${focusCount}/${MAX_FOCUS_DREAMS}`})</span></Button>}
          <span className="dd-add-top">{addButton('dream-add')}</span>
        </>}
      />
      <PrivateHiddenHint hintKey="dreams" testId="dreams-hidden-line" text="Your Only-me dreams are hidden on this screen. They are still saved." unknownText="Any dreams you marked Only me are hidden on this screen." />
      {dreams.isError && (
        <div className="callout callout-muted dd-error" role="alert" data-testid="dreams-error">
          <IconInfo /><span>{errorMessage(dreams.error)}</span>
          <Button variant="secondary" size="sm" onClick={() => void dreams.refetch()}>Try again</Button>
        </div>
      )}
      {!shown && dreams.isPending && (
        <div className="dd-grid" aria-busy>
          {[0, 1, 2, 3].map((i) => (
            <Card key={i} className="dd-card dd-card-skeleton">
              <Skeleton h={12} w={120} /><Skeleton h={24} w="70%" /><Skeleton h={16} w="90%" /><Skeleton h={36} w={90} /><Skeleton h={12} />
            </Card>
          ))}
        </div>
      )}
      {shown && list.length === 0 && (
        <Card>
          <EmptyState icon={<IconStar />} title="Your Dream Journal is empty" action={<Button variant="primary" onClick={() => actions.open({ kind: 'add' })} data-testid="dream-add-first"><IconPlus /> Add your first dream</Button>}>
            What would you love to do, have, or become? Start with one. You can add more any time.
          </EmptyState>
        </Card>
      )}
      {shown && list.length > 0 && (
        <>
          <DreamListControls view={view} onChange={setView} search={search} onSearch={setSearch} canSeePrivate={unlocked} onAskPrivate={() => { setWantPrivate(true); askShowPrivate(); }} countFor={(v: DreamView) => list.filter((d) => matchesView(d, v, search, opts)).length} />
          <p className="dd-results muted small" role="status" data-testid="dream-results">{resultLine}</p>
          {letGoHidden > 0 && (
            <p className="dd-results-more muted small" data-testid="dream-letgo-hidden">
              {letGoHidden === 1 ? '1 dream you let go isn’t shown.' : `${letGoHidden} dreams you let go aren’t shown.`}{' '}
              <button type="button" className="dc-text-btn dc-show-btn" onClick={() => setView({ ...view, status: 'all' })} data-testid="dream-letgo-show">Show {letGoHidden === 1 ? 'it' : 'them'}</button>
            </p>
          )}
          {count === 0 ? (
            <Card>
              <EmptyState icon={<IconInfo />} title="No dreams match these filters." action={filtered ? <Button variant="secondary" onClick={clear} data-testid="dream-filters-clear">Clear filters</Button> : undefined}>
                {filtered ? 'Your dreams are still here. Clear the filters to see them all.' : 'Change the Status filter to see dreams you have let go.'}
              </EmptyState>
            </Card>
          ) : (
            <div ref={listRef}>
              <DreamList groups={groups} actions={actions} focusCount={focusCount} sessions={sessions.data ?? []} refreshing={refreshing} hrefOf={(d) => `/dreams/${d.id}`} />
            </div>
          )}
        </>
      )}
      {shown && list.length > 0 && <div className="action-bar dd-add-bar">{addButton('dream-add-docked', true)}</div>}
      <DreamDialogs actions={actions} dreams={list} onAdded={onAdded} />
    </div>
  );
}
