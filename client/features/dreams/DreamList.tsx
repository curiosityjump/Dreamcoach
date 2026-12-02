/** The grouped list of dream cards, and the hook that remembers the chosen view on this device. */
import { useCallback, useState } from 'react';
import type { CoachingSession, Dream } from '@shared/types';
import { DreamCard } from './DreamCard';
import type { DreamActions } from './DreamMenu';
import { loadView, saveView, type DreamGroupResult, type DreamView } from './dreamList';

export function useDreamView(storageKey: string): [DreamView, (next: DreamView) => void] {
  const [view, setView] = useState(() => loadView(storageKey));
  const set = useCallback((next: DreamView) => { setView(next); saveView(storageKey, next); }, [storageKey]);
  return [view, set];
}

export function DreamList({ groups, actions, focusCount, sessions, refreshing, hrefOf, historyHrefOf }: {
  groups: DreamGroupResult[];
  actions: DreamActions;
  focusCount: number;
  sessions?: CoachingSession[];
  refreshing?: boolean;
  hrefOf: (d: Dream) => string;
  historyHrefOf?: (d: Dream) => string;
}) {
  return (
    <div className="dd-groups" data-testid="dream-list">
      {groups.map((g) => (
        <section key={g.key} className="dd-group" aria-label={g.label || 'Dreams'} data-testid="dream-section" data-group={g.key}>
          {g.label && <h2 className="dd-group-heading" data-testid="dream-group-heading">{g.label} <span className="dd-group-count tnum">· {g.dreams.length}</span></h2>}
          <div className="dd-grid">
            {g.dreams.map((d) => (
              <DreamCard key={d.id} dream={d} actions={actions} focusCount={focusCount} sessions={sessions} refreshing={refreshing} href={hrefOf(d)} historyHref={historyHrefOf?.(d)} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
