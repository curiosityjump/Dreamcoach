/**
 * What can be done with a dream, in one place: the "More" menu, the quick changes it makes itself (focus, on hold,
 * active again) and the dialogs it opens. A page holds one `useDreamActions` and renders one `<DreamDialogs>`, so
 * a dialog outlives its card while the list reloads.
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { MAX_FOCUS_DREAMS } from '@shared/dreams';
import type { Dream } from '@shared/types';
import { useAuth } from '@/auth/AuthContext';
import { useDeleteDream } from '@/api/dreamHooks';
import { useUpdateDream, type DreamerRef } from '@/api/hooks';
import { ApiRequestError, errorMessage } from '@/api/client';
import { Button, ConfirmDialog, Dropdown, Modal } from '@/components/ui';
import { IconArchive, IconEdit, IconPen, IconLock, IconMore, IconRotate, IconSparkle, IconStar, IconTrash, IconUnlock, IconClock } from '@/components/icons';
import { useToast } from '@/components/toast';
import { DreamsProgressDialog } from '@/features/dreamer/DreamsProgressDialog';
import { DreamEntryDialog } from './DreamEntryComposer';
import { DreamFormDialog, type DreamPrefill } from './DreamFormDialog';
import { DreamPrivacyDialog } from './DreamPrivacyDialog';
import { FocusDreamsDialog } from './FocusDreamsDialog';
import { LivingItDialog } from './LivingItDialog';

export type DreamDialogState =
  | { kind: 'add'; prefill?: DreamPrefill; fromFocus?: boolean }
  | { kind: 'focus' }
  | { kind: 'edit' | 'progress' | 'note' | 'privacy' | 'living' | 'letgo' | 'remove'; dream: Dream };

export interface DreamActions {
  mode: 'dreamer' | 'staff';
  dreamerRef: DreamerRef;
  dialog: DreamDialogState | null;
  open: (d: DreamDialogState) => void;
  close: () => void;
  setFocus: (dream: Dream, isFocus: boolean) => Promise<void>;
  setStatus: (dream: Dream, status: 'active' | 'on_hold' | 'let_go') => Promise<boolean>;
  /** The dream a quick change is being saved for. */
  busyId: number | null;
}

export function useDreamActions(dreamerRef: DreamerRef, mode: 'dreamer' | 'staff'): DreamActions {
  const { toast } = useToast();
  const update = useUpdateDream(dreamerRef);
  const [dialog, setDialog] = useState<DreamDialogState | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const run = async (dream: Dream, patch: Parameters<typeof update.mutateAsync>[0], done: string): Promise<boolean> => {
    setBusyId(dream.id);
    try { await update.mutateAsync(patch); toast(done, 'success'); return true; }
    catch (e) { toast(errorMessage(e), e instanceof ApiRequestError && e.status === 409 ? 'info' : 'error'); return false; }
    finally { setBusyId(null); }
  };
  return {
    mode, dreamerRef, dialog, busyId,
    open: setDialog,
    close: () => setDialog(null),
    setFocus: async (dream, isFocus) => { await run(dream, { dreamId: dream.id, isFocus }, isFocus ? `Now a focus dream. ${mode === 'dreamer' ? 'It will appear in your coaching sessions.' : 'It will appear in the session.'}` : 'Taken out of focus.'); },
    setStatus: (dream, status) => run(dream, { dreamId: dream.id, status }, status === 'on_hold'
      ? mode === 'dreamer' ? 'On hold. It’s still here when you’re ready.' : 'On hold.'
      : status === 'let_go' ? mode === 'dreamer' ? 'Let go. You can bring it back any time.' : 'Let go. It can be brought back any time.' : 'Active again.'),
  };
}

/** The "More" menu of one dream. Items that do not apply are not rendered. */
export function DreamMenu({ dream, actions, focusCount, label = 'More', pageHref }: { dream: Dream; actions: DreamActions; focusCount: number; label?: string; /** The dream's own page, when the menu sits away from it. */ pageHref?: string }) {
  const { mode, open } = actions;
  const achieved = dream.status === 'achieved';
  const inactive = dream.status === 'on_hold' || dream.status === 'let_go';
  const canFocus = !dream.isPrivate && !inactive && (dream.isFocus || focusCount < MAX_FOCUS_DREAMS);
  return (
    <Dropdown
      menuClassName="dd-menu"
      trigger={() => (
        <Button variant="ghost" size="sm" aria-label={`More options for ${dream.title || 'this dream'}`} loading={actions.busyId === dream.id} data-testid="dream-menu"><IconMore /> <span className="dd-more-label">{label}</span></Button>
      )}
    >
      <button type="button" className="menu-item" onClick={() => open({ kind: 'edit', dream })} data-testid="dream-menu-edit"><IconEdit /> Edit</button>
      {pageHref && <Link to={pageHref} className="menu-item" data-testid="dream-menu-journal"><IconPen /> Open journal</Link>}
      {canFocus && (
        <button type="button" className="menu-item" onClick={() => void actions.setFocus(dream, !dream.isFocus)} data-testid="dream-menu-focus"><IconStar /> {dream.isFocus ? 'Take out of focus' : 'Put in focus'}</button>
      )}
      {!dream.isPrivate && !inactive && !dream.isFocus && focusCount >= MAX_FOCUS_DREAMS && (
        <div className="dd-menu-note muted tiny">{focusCount > MAX_FOCUS_DREAMS ? `${focusCount} dreams are in focus; up to ${MAX_FOCUS_DREAMS} from now on.` : `${MAX_FOCUS_DREAMS} dreams are in focus already.`} Take one out to put this one in.</div>
      )}
      {mode === 'dreamer' && !achieved && !inactive && (
        <button type="button" className="menu-item" onClick={() => open({ kind: 'living', dream })} data-testid="dream-menu-living"><IconSparkle /> I’m living this dream</button>
      )}
      {!achieved && dream.status === 'active' && (
        <button type="button" className="menu-item" onClick={() => void actions.setStatus(dream, 'on_hold')} data-testid="dream-menu-hold"><IconClock /> Put on hold</button>
      )}
      {!achieved && dream.status !== 'let_go' && (
        <button type="button" className="menu-item" onClick={() => open({ kind: 'letgo', dream })} data-testid="dream-menu-letgo"><IconArchive /> Let go</button>
      )}
      {inactive && (
        <button type="button" className="menu-item" onClick={() => void actions.setStatus(dream, 'active')} data-testid="dream-menu-activate"><IconRotate /> Make active again</button>
      )}
      {mode === 'dreamer' && (
        <button type="button" className="menu-item" onClick={() => open({ kind: 'privacy', dream })} data-testid="dream-menu-privacy">
          {dream.isPrivate ? <><IconUnlock /> Share with my coach</> : <><IconLock /> Make Only me</>}
        </button>
      )}
      {mode === 'dreamer' && (
        <button type="button" className="menu-item menu-item-danger" onClick={() => open({ kind: 'remove', dream })} data-testid="dream-menu-remove"><IconTrash /> Remove</button>
      )}
      {achieved && (
        <div className="dd-menu-note muted tiny" data-testid="dream-menu-achieved-note">{mode === 'dreamer' ? 'Marked by mistake? Change or remove the 100% update in this dream’s journal.' : 'This dream is marked as lived, from a 100% progress update.'}</div>
      )}
    </Dropdown>
  );
}

/** Every dialog a dream can open. `dreams` is the list as loaded now; a dialog follows its dream as it reloads. */
export function DreamDialogs({ actions, dreams, onAdded, onRemoved }: { actions: DreamActions; dreams: Dream[]; onAdded?: (dream: Dream | null, wasPrivate: boolean) => void; onRemoved?: (dream: Dream) => void }) {
  const { dialog, close, open, mode, dreamerRef } = actions;
  const { auth } = useAuth();
  const hidden = mode === 'dreamer' && !auth?.privateUnlocked;
  const captured = dialog && 'dream' in dialog ? dialog.dream : null;
  const dream = captured ? dreams.find((d) => d.id === captured.id) ?? captured : null;
  // A plain question about a dream that is only for the dreamer does not stay up once private entries are hidden.
  const mustClose = !!dialog && !!captured?.isPrivate && hidden && ['privacy', 'living', 'letgo', 'remove'].includes(dialog.kind);
  useEffect(() => { if (mustClose) close(); }, [mustClose, close]);
  if (!dialog || mustClose) return null;

  switch (dialog.kind) {
    case 'add':
      return <DreamFormDialog key="add" dreamerRef={dreamerRef} mode={mode} dreams={dreams} prefill={dialog.prefill} onClose={dialog.fromFocus ? () => open({ kind: 'focus' }) : close} onAdded={(d) => onAdded?.(d, d === null || d.isPrivate)} />;
    case 'focus':
      return <FocusDreamsDialog dreamerRef={dreamerRef} mode={mode} dreams={dreams} onClose={close} onAdd={() => open({ kind: 'add', prefill: { isFocus: true }, fromFocus: true })} />;
    case 'edit':
      return <DreamFormDialog key={`edit-${dream!.id}`} dreamerRef={dreamerRef} mode={mode} dreams={dreams} dream={dream!} onClose={close} onAddInstead={(prefill) => open({ kind: 'add', prefill })} />;
    case 'progress':
      return <DreamsProgressDialog dream={dream!} open onClose={close} />;
    case 'note':
      return <DreamEntryDialog dream={dream!} onClose={close} />;
    case 'privacy':
      return <DreamPrivacyDialog dream={dream!} onClose={close} />;
    case 'living':
      return <LivingItDialog dream={dream!} onClose={close} />;
    case 'letgo':
      return (
        <ConfirmDialog
          open
          onClose={close}
          onConfirm={() => void actions.setStatus(dream!, 'let_go').then((ok) => { if (ok) close(); })}
          title="Let this dream go?"
          body={mode === 'dreamer' ? 'It stays in your journal under Let go, with everything in it. You can bring it back any time.' : 'It stays in the Dream Journal under Let go, with everything in it. It can be brought back any time.'}
          confirmLabel="Let go"
          loading={actions.busyId === dream!.id}
        />
      );
    case 'remove':
      return <RemoveDialog dream={dream!} actions={actions} onRemoved={onRemoved} />;
  }
}

function RemoveDialog({ dream, actions, onRemoved }: { dream: Dream; actions: DreamActions; onRemoved?: (dream: Dream) => void }) {
  const { toast } = useToast();
  const remove = useDeleteDream(actions.dreamerRef);
  // What is on screen already says whether this dream has history; then the kind path is offered straight away.
  // (Anything this screen cannot see, such as a note with no progress, is still caught by the server.)
  const known = dream.progress != null || dream.activeActions > 0 || dream.status === 'achieved';
  const [error, setError] = useState<{ message: string; hasHistory: boolean } | null>(known ? { message: 'This dream already has history, so it can’t be removed. You can let it go instead: it stays in your journal under Let go, with everything in it.', hasHistory: true } : null);
  const doRemove = async () => {
    setError(null);
    try {
      await remove.mutateAsync(dream.id);
      toast('Dream removed.', 'info');
      actions.close();
      onRemoved?.(dream);
    } catch (e) {
      setError({ message: errorMessage(e), hasHistory: e instanceof ApiRequestError && e.code === 'has_history' });
    }
  };
  const canLetGo = error?.hasHistory && dream.status !== 'let_go' && dream.status !== 'achieved';
  return (
    <Modal
      open
      onClose={actions.close}
      title={error?.hasHistory ? 'This dream can’t be removed' : 'Remove this dream?'}
      footer={
        <>
          <Button variant="secondary" onClick={actions.close}>Cancel</Button>
          {error?.hasHistory
            ? canLetGo && <Button variant="primary" onClick={() => void actions.setStatus(dream, 'let_go').then((ok) => { if (ok) actions.close(); })} loading={actions.busyId === dream.id} data-testid="dream-remove-letgo">Let go instead</Button>
            : <Button variant="danger" onClick={() => void doRemove()} loading={remove.isPending} data-testid="dream-remove-confirm">Remove</Button>}
        </>
      }
    >
      <div className="stack dd-dialog" data-testid="dream-remove-dialog">
        <h3 className="dd-dialog-title">{dream.title}</h3>
        {!error && <p>It has nothing in it yet, so it can be removed. This can’t be undone.</p>}
        {error && <div className="callout callout-muted" role="alert" data-testid="dream-remove-error">{error.hasHistory && !canLetGo ? 'This dream already has history, so it can’t be removed. It stays in your journal with everything in it.' : error.message}</div>}
      </div>
    </Modal>
  );
}
