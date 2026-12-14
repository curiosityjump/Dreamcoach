/**
 * Clicking a dream anywhere opens its editor over the page you are on (owner decision #176). One provider at the root
 * of the router holds the dialog; a page only renders `<DreamButton>` (or calls `useDreamEditor()`). The page stays
 * where it is (same address, same scroll), and saving refreshes what is under the dialog, because the dream's
 * mutation refreshes everything about that dreamer.
 *
 * Who may edit is the server's rule, unchanged: the dreamer, their coach and directors (whoever can open the
 * dreamer at all). Staff only ever load the dreams staff see, so an Only-me dream never opens for them.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import type { Dream } from '@shared/types';
import { useAuth } from '@/auth/AuthContext';
import { useDreams, type DreamerRef } from '@/api/hooks';
import { Modal, ModalCancel, Skeleton } from '@/components/ui';
import { IconArrowRight } from '@/components/icons';
import { staffDreamerPath } from '@/app/routes';
import { DreamFormDialog, type DreamPrefill } from './DreamFormDialog';

export interface DreamEditorTarget { dreamerRef: DreamerRef; dreamId: number }
type OpenDream = (target: DreamEditorTarget) => void;

const DreamEditorCtx = createContext<OpenDream | null>(null);

/** `open({ dreamerRef, dreamId })`, or null outside the app (no provider). */
export function useDreamEditor(): OpenDream | null {
  return useContext(DreamEditorCtx);
}

export function DreamEditorProvider({ children }: { children: ReactNode }) {
  const { auth } = useAuth();
  const [target, setTarget] = useState<DreamEditorTarget | null>(null);
  const { pathname } = useLocation();
  // Going to another page (a link in the dialog, Back) takes the dialog away with the page it was opened on.
  const openedOn = useRef(pathname);
  useEffect(() => { if (pathname !== openedOn.current) setTarget(null); }, [pathname]);
  const open = useCallback<OpenDream>((t) => { openedOn.current = window.location.pathname; setTarget(t); }, []);
  const close = useCallback(() => setTarget(null), []);
  // Signed out (or another person signed in) leaves nothing open.
  const userId = auth?.user.id ?? null;
  useEffect(() => { setTarget(null); }, [userId]);
  return (
    <DreamEditorCtx.Provider value={open}>
      {children}
      {target && auth && <DreamEditorHost key={`${target.dreamerRef}-${target.dreamId}`} target={target} onClose={close} />}
    </DreamEditorCtx.Provider>
  );
}

/** Where a dream's own page is: the dreamer's journal page for the dream, or its history on a staff dreamer page. */
export const dreamPagePath = (mode: 'dreamer' | 'staff', dreamerRef: DreamerRef, dreamId: number) =>
  mode === 'dreamer' || dreamerRef === 'me' ? `/dreams/${dreamId}` : `${staffDreamerPath(dreamerRef, 'history')}?dream=${dreamId}`;

function DreamEditorHost({ target, onClose }: { target: DreamEditorTarget; onClose: () => void }) {
  const { auth } = useAuth();
  const { pathname, search } = useLocation();
  // A dreamer only ever opens their own dreams; anyone else opens a dreamer's dreams as staff.
  const mode = auth?.user.role === 'dreamer' ? 'dreamer' : 'staff';
  const dreamerRef: DreamerRef = mode === 'dreamer' ? 'me' : target.dreamerRef;
  const dreams = useDreams(dreamerRef);
  const [adding, setAdding] = useState<DreamPrefill | null>(null);
  const list = useMemo<Dream[]>(() => dreams.data ?? [], [dreams.data]);
  const dream = list.find((d) => d.id === target.dreamId);

  if (adding) return <DreamFormDialog key="add" dreamerRef={dreamerRef} mode={mode} dreams={list} prefill={adding} onClose={onClose} />;
  if (dreams.isPending) {
    return (
      <Modal open onClose={onClose} title="Edit dream">
        <div className="stack" aria-busy data-testid="dream-editor-loading"><Skeleton h={44} /><Skeleton h={80} /><Skeleton h={44} w="60%" /></div>
      </Modal>
    );
  }
  if (!dream) {
    return (
      <Modal open onClose={onClose} title="This dream can’t be opened" footer={<ModalCancel>Close</ModalCancel>}>
        <p className="muted" data-testid="dream-editor-missing">
          {dreams.isError ? 'It didn’t load. Please try again in a moment.'
            : mode === 'dreamer' ? 'It may have been removed, or it’s only for you while private entries are hidden.' : 'It may have been removed.'}
        </p>
      </Modal>
    );
  }
  const page = dreamPagePath(mode, dreamerRef, dream.id);
  const onPage = `${pathname}${search}` === page;
  return (
    <DreamFormDialog
      key={`edit-${dream.id}`}
      dreamerRef={dreamerRef}
      mode={mode}
      dreams={list}
      dream={dream}
      onClose={onClose}
      onAddInstead={setAdding}
      pageLink={onPage ? undefined : (
        <Link to={page} className="dd-form-page-link" onClick={onClose} data-testid="dream-editor-page-link">
          {mode === 'dreamer' ? 'Open this dream’s journal' : 'See this dream’s history'} <IconArrowRight />
        </Link>
      )}
    />
  );
}

/**
 * A dream's title (or chip) that opens its editor over the page. A real button, so it works from the keyboard and
 * focus comes back to it when the dialog closes.
 */
export function DreamButton({ dreamerRef, dreamId, className = '', title, testId, children }: {
  dreamerRef: DreamerRef;
  dreamId: number;
  className?: string;
  title?: string;
  testId?: string;
  children: ReactNode;
}) {
  const open = useDreamEditor();
  return (
    <button type="button" className={`dream-open ${className}`.trim()} title={title} aria-haspopup="dialog" onClick={(e) => { e.stopPropagation(); open?.({ dreamerRef, dreamId }); }} data-testid={testId} data-dream-id={dreamId}>
      {children}
    </button>
  );
}
