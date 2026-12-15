/** Making a whole dream Only me, or sharing it with the coach again. Dreamer only: it needs explaining. */
import { useState } from 'react';
import type { Dream } from '@shared/types';
import { useAuth } from '@/auth/AuthContext';
import { useUpdateDream } from '@/api/hooks';
import { errorMessage } from '@/api/client';
import { Button, Modal } from '@/components/ui';
import { useToast } from '@/components/toast';
import { markHiddenPrivate } from '@/features/dreamer/CareShared';
import { privacyToast } from '@/features/dreamer/DreamsProgressDialog';

export function DreamPrivacyDialog({ dream, onClose }: { dream: Dream; onClose: () => void }) {
  const { auth } = useAuth();
  const { toast } = useToast();
  const update = useUpdateDream('me');
  const [restore, setRestore] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const toPrivate = !dream.isPrivate;

  const save = async () => {
    setError(null);
    try {
      if (toPrivate) {
        await update.mutateAsync({ dreamId: dream.id, isPrivate: true });
        markHiddenPrivate(auth, ['dreams']);
        privacyToast(toast, true, !!auth?.privateUnlocked, '', 'This dream is now only for you.');
      } else {
        await update.mutateAsync({ dreamId: dream.id, isPrivate: false, restoreShared: restore });
        toast('This dream is shared with your coach.', 'success');
      }
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={toPrivate ? 'Keep this dream to yourself?' : 'Share this dream with your coach?'}
      footer={<><Button variant="secondary" onClick={onClose} disabled={update.isPending}>Cancel</Button><Button variant="primary" onClick={() => void save()} loading={update.isPending} data-testid="dream-privacy-confirm">{toPrivate ? 'Make it Only me' : 'Share dream'}</Button></>}
    >
      <div className="stack dd-dialog" data-testid="dream-privacy-dialog">
        <h3 className="dd-dialog-title">{dream.title}</h3>
        {toPrivate ? (
          <>
            <p>Your coach and the Director will no longer see this dream or anything in it: its progress, notes, milestones and the intention items under it.{dream.isFocus ? ' It also comes out of your focus dreams.' : ''}</p>
            <p data-testid="dream-privacy-coach-rows">That includes what your coach wrote for this dream in your sessions: their progress numbers, notes and intention items for it leave your coach’s record and the Director’s numbers too, until you share the dream again.</p>
            {(dream.createdBy == null || dream.progress != null) && <p className="muted small">Your coach may remember what you’ve already talked about.</p>}
            <p className="muted small">You can share it again whenever you like.</p>
          </>
        ) : (
          <>
            <p>Your coach and the Director will see the dream itself.</p>
            <label className="dd-checkline">
              <input type="checkbox" checked={restore} onChange={(e) => setRestore(e.target.checked)} aria-describedby="dd-restore-hint" data-testid="dream-restore-shared" />
              <span>Also share again what was shared before (progress, notes and intention items)</span>
            </label>
            <p className="muted small" id="dd-restore-hint">Anything you added while it was only for you stays Only me until you share it yourself.</p>
            <p className="muted small" data-testid="dream-share-focus-note">It doesn’t go back into your focus dreams by itself. If you’d like to work on it with your coach, choose Put in focus afterwards.</p>
          </>
        )}
        {error && <div className="callout callout-muted" role="alert">{error}</div>}
      </div>
    </Modal>
  );
}
