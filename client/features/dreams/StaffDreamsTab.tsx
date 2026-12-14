/**
 * A coach's or the Director's view of one dreamer's dreams: everything the dreamer shares, with the same sort,
 * filter and group controls as the dreamer's own Dream Journal. Nothing here mentions privacy.
 */
import { useMemo, useState } from 'react';
import { MAX_FOCUS_DREAMS } from '@shared/dreams';
import type { Dream } from '@shared/types';
import { useAuth } from '@/auth/AuthContext';
import { useDreams, useSessions } from '@/api/hooks';
import { errorMessage } from '@/api/client';
import { Button, Card, EmptyState, Skeleton } from '@/components/ui';
import { IconInfo, IconPlus, IconStar } from '@/components/icons';
import { useToast } from '@/components/toast';
import { plural, firstName } from '@/lib/format';
import { staffDreamerPath } from '@/app/routes';
import { DreamList, useDreamView } from './DreamList';
import { DreamListControls } from './DreamListControls';
import { DreamDialogs, useDreamActions } from './DreamMenu';
import { GROUP_LABELS, activeFilters, applyView, clearFilters, matchesView, type DreamView } from './dreamList';

const NO_DREAMS: Dream[] = [];
const STAFF = { canSeePrivate: false };

export function StaffDreamsTab({ id, dreamerName }: { id: number; dreamerName: string }) {
  const { auth } = useAuth();
  const { toast } = useToast();
  const dreams = useDreams(id);
  const sessions = useSessions(id);
  const actions = useDreamActions(id, 'staff');
  const [view, setView] = useDreamView(`dc:dreams:staff-view:${auth?.user.id ?? 0}`);
  const [search, setSearch] = useState('');
  const list = dreams.data ?? NO_DREAMS;
  const groups = useMemo(() => applyView(list, view, search, STAFF), [list, view, search]);
  const count = groups.reduce((n, g) => n + g.dreams.length, 0);
  const focusCount = list.filter((d) => d.isFocus).length;
  const filtered = activeFilters(view, STAFF).length > 0 || search.trim() !== '';
  const name = firstName(dreamerName);

  if (dreams.isPending) return <Card><div className="stack" aria-busy><Skeleton h={24} w="40%" /><Skeleton h={120} /></div></Card>;
  if (dreams.isError) {
    return (
      <div className="callout callout-muted dd-error" role="alert">
        <IconInfo /><span>{errorMessage(dreams.error)}</span>
        <Button variant="secondary" size="sm" onClick={() => void dreams.refetch()}>Try again</Button>
      </div>
    );
  }
  return (
    <div className="stack cv-stack dd-staff" data-testid="staff-dreams">
      <div className="spread dd-staff-head">
        <p className="muted small dd-staff-lead">Every dream {name} shares. Focus dreams are the ones you work on together in sessions ({focusCount > MAX_FOCUS_DREAMS ? `${focusCount} in focus; up to ${MAX_FOCUS_DREAMS} from now on` : `${focusCount} of ${MAX_FOCUS_DREAMS}`}).</p>
        <div className="row-wrap">
          {list.length > 0 && <Button variant="secondary" size="sm" onClick={() => actions.open({ kind: 'focus' })} data-testid="staff-focus-open"><IconStar /> Choose focus dreams</Button>}
          <Button variant="primary" size="sm" onClick={() => actions.open({ kind: 'add' })} data-testid="dream-add"><IconPlus /> Add a dream</Button>
        </div>
      </div>
      {list.length === 0 ? (
        <Card><EmptyState icon={<IconStar />} title="No dreams yet">{name} hasn’t shared any dreams yet. You can add one together.</EmptyState></Card>
      ) : (
        <>
          <DreamListControls view={view} onChange={setView} search={search} onSearch={setSearch} canSeePrivate={false} countFor={(v: DreamView) => list.filter((d) => matchesView(d, v, search, STAFF)).length} />
          <p className="dd-results muted small" role="status" data-testid="dream-results">
            {count === list.length ? plural(list.length, 'dream') : `Showing ${count} of ${plural(list.length, 'dream')}`}{view.group !== 'none' && count > 0 ? `, grouped by ${GROUP_LABELS[view.group].toLowerCase()}` : ''}
          </p>
          {count === 0 ? (
            <Card>
              <EmptyState icon={<IconInfo />} title="No dreams match these filters." action={filtered ? <Button variant="secondary" onClick={() => { setView(clearFilters(view)); setSearch(''); }} data-testid="dream-filters-clear">Clear filters</Button> : undefined}>
                {filtered ? 'Clear the filters to see them all.' : 'Change the Status filter to see dreams that were let go.'}
              </EmptyState>
            </Card>
          ) : (
            <DreamList groups={groups} actions={actions} focusCount={focusCount} sessions={sessions.data ?? []} hrefOf={(d) => `${staffDreamerPath(id, 'history')}?dream=${d.id}`} historyHrefOf={(d) => `${staffDreamerPath(id, 'history')}?dream=${d.id}`} />
          )}
        </>
      )}
      <DreamDialogs actions={actions} dreams={list} onAdded={() => toast('Dream added.', 'success')} />
    </div>
  );
}
