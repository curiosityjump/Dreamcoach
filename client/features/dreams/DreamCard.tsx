/** One dream in the Dream Journal list (the dreamer's own, or a staff view of a dreamer's shared dreams). */
import { useId } from 'react';
import { Link } from 'react-router';
import type { CoachingSession, Dream } from '@shared/types';
import { Bar, Button, Card, PrivateChip, Skeleton } from '@/components/ui';
import { IconEdit, IconPen, IconStar, IconTarget } from '@/components/icons';
import { plural, relativeTime } from '@/lib/format';
import { DREAM_COLOR } from '@/features/dreamer/DreamsProgressDialog';
import { SessionDelta, dreamBaseline } from '@/features/dreamer/HomePage';
import { HiddenPrivateLine } from '@/features/dreamer/CareShared';
import { DreamChips } from './DreamChips';
import { DreamMenu, type DreamActions } from './DreamMenu';
import { DreamButton } from './DreamEditor';

export interface DreamCardProps {
  dream: Dream;
  actions: DreamActions;
  focusCount: number;
  sessions?: CoachingSession[];
  /** The list is loading again: the dream is the last one loaded, so what it holds is not shown. */
  refreshing?: boolean;
  /** The dream's own page (its journal, or its history for staff). The title opens the editor over the page. */
  href: string;
  /** Staff: the link to this dream's history. */
  historyHref?: string;
}

export function DreamCard({ dream, actions, focusCount, sessions = [], refreshing = false, href, historyHref }: DreamCardProps) {
  const titleId = useId();
  const { mode } = actions;
  const achieved = dream.status === 'achieved';
  const quiet = dream.status === 'let_go' || dream.status === 'on_hold';
  return (
    <Card className={`dd-card${achieved ? ' dd-card-achieved' : ''}${quiet ? ' dd-card-quiet' : ''}`} pad={false} data-testid="dream-card" data-dream-id={dream.id} data-status={dream.status}>
      <article className="dd-card-body" aria-labelledby={titleId}>
        <DreamChips dream={dream} privacy={mode === 'dreamer'} />
        <h3 className="dd-card-title" id={titleId}>
          <DreamButton dreamerRef={actions.dreamerRef} dreamId={dream.id} className="dd-card-link" testId="dream-card-link">{dream.title || 'Untitled dream'}</DreamButton>
        </h3>
        {mode === 'dreamer' && <HiddenPrivateLine keys={[`dream:${dream.id}`]} testId="dream-card-hidden" />}
        {dream.description
          ? <p className="dd-card-desc">{dream.description}</p>
          : <p className="dd-card-desc muted">{mode === 'dreamer' ? 'Describe the experience of living this dream.' : 'No description yet.'}</p>}
        {refreshing ? (
          <div className="dd-progress stack" aria-busy><Skeleton h={30} w={90} /><Skeleton h={12} /><Skeleton h={12} w="60%" /></div>
        ) : (
          <div className="dd-progress">
            <div className="row dd-progress-head">
              <span className="dd-progress-value tnum" data-testid="dream-progress-value">{dream.progress == null ? '—' : `${dream.progress}%`}</span>
              {dream.progress != null && <SessionDelta value={dream.progress} base={dreamBaseline(sessions, dream)} suffix=" points" />}
              {dream.progressIsPrivate && !dream.isPrivate && <span data-testid="dream-progress-private"><PrivateChip /></span>}
              {dream.progress == null && <span className="muted small">No progress recorded yet</span>}
            </div>
            <Bar value={dream.progress} color={DREAM_COLOR} large label={`${dream.title} progress`} />
            <div className="dd-meta muted small">
              <span>Updated {relativeTime(dream.lastActivityAt)}</span>
              <span>{dream.activeActions === 0 ? 'No active intention items' : plural(dream.activeActions, 'active intention item')}</span>
            </div>
          </div>
        )}
      </article>
      <div className="dd-card-actions">
        {mode === 'dreamer' ? (
          <>
            <Button variant={achieved || quiet ? 'secondary' : 'primary'} size="sm" onClick={() => actions.open({ kind: 'progress', dream })} data-testid="dream-update-progress"><IconTarget /> Update progress</Button>
            <Button variant="ghost" size="sm" onClick={() => actions.open({ kind: 'note', dream })} data-testid="dream-add-note"><IconPen /> Add note</Button>
          </>
        ) : (
          <>
            <Button variant="secondary" size="sm" onClick={() => actions.open({ kind: 'edit', dream })} data-testid="dream-edit"><IconEdit /> Edit</Button>
            {(dream.isFocus || dream.status === 'active' || dream.status === 'achieved') && (
              <Button variant="ghost" size="sm" onClick={() => void actions.setFocus(dream, !dream.isFocus)} disabled={actions.busyId === dream.id} data-testid="dream-focus-toggle"><IconStar /> {dream.isFocus ? 'Take out of focus' : 'Put in focus'}</Button>
            )}
            {historyHref && <Link to={historyHref} className="btn btn-ghost btn-sm" data-testid="dream-history-link">History</Link>}
          </>
        )}
        <span className="dd-card-more"><DreamMenu dream={dream} actions={actions} focusCount={focusCount} pageHref={mode === 'dreamer' ? href : undefined} /></span>
      </div>
    </Card>
  );
}
