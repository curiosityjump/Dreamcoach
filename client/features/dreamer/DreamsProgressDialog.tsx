/**
 * "Update progress" dialog for one dream — used by the Dreams list and the dream
 * detail page. Saves a self check-in with a single progress update (optional note,
 * separate privacy for the value and for the note).
 */
import { useState } from 'react';
import { useAuth } from '@/auth/AuthContext';
import { useCreateCheckIn } from '@/api/hooks';
import { errorMessage } from '@/api/client';
import { Button, Delta, Field, Modal, ModalCancel, PercentInput, TextArea } from '@/components/ui';
import { IconLock, IconSparkle } from '@/components/icons';
import { useToast, type ToastOptions } from '@/components/toast';
import { PRIVATE_HIDDEN_MSG, UnlockDialog, askShowPrivate } from '@/features/shared/PrivacyControl';
import { ShareChoice, WhoCanSee, markHiddenPrivate, privacyDefault, rememberPrivacy } from './CareShared';
import type { Dream } from '@shared/types';
import { timelineLabel } from '@shared/dreams';
import { ONLY_ME_DREAM_LINE } from '@/features/dreams/DreamChips';
import { CoveredDraft, useCoveredParts } from './drafts';

export const DREAM_COLOR = 'var(--gold)';

/**
 * Toast copy after saving something, respecting the privacy rules in the client guide. `partlyHidden` is for a save
 * that is only partly private (a shared update with a private note) while private entries are hidden.
 */
export function privacyToast(toast: (m: string, k?: 'success' | 'error' | 'info' | 'private', o?: ToastOptions) => unknown, savedPrivate: boolean, unlocked: boolean, sharedMessage: string, privateMessage = 'Saved as private.', partlyHidden?: string) {
  if (!savedPrivate) { toast(sharedMessage, 'success'); return; }
  // Saved out of sight: say it is saved, and offer to show it.
  toast(unlocked ? privateMessage : partlyHidden ?? PRIVATE_HIDDEN_MSG, 'private', unlocked ? undefined : { action: { label: 'Show', onClick: askShowPrivate } });
}

/** `refreshing`: the dream is loading again (private entries were just hidden), so what it last held isn't shown. */
export function DreamsProgressDialog({ dream, refreshing = false, open, onClose, onSaved }: { dream: Dream; refreshing?: boolean; open: boolean; onClose: () => void; onSaved?: (value: number) => void }) {
  if (!open) return null;
  return <ProgressDialogInner dream={dream} refreshing={refreshing} onClose={onClose} onSaved={onSaved} />;
}

function ProgressDialogInner({ dream, refreshing, onClose, onSaved }: { dream: Dream; refreshing: boolean; onClose: () => void; onSaved?: (value: number) => void }) {
  const { auth, unlockPrivate } = useAuth();
  const { toast } = useToast();
  const create = useCreateCheckIn('me');
  // Until the dreamer moves it, the value is the dream's progress as shown right now: hiding or showing private
  // entries moves it too, so it never holds a private value out of view (null while the dream loads again).
  const [chosen, setValue] = useState<number | null>(null);
  const value = chosen ?? (refreshing ? null : dream.progress ?? 0);
  const [note, setNote] = useState('');
  // Starts with the sharing choice last saved for a progress update on this device.
  const [chosenPrivate, setIsPrivate] = useState(() => privacyDefault('progress'));
  // Everything under a dream that is only for the dreamer is Only me too.
  const onlyMeDream = dream.isPrivate;
  const isPrivate = onlyMeDream || chosenPrivate;
  const [notePrivate, setNotePrivate] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const hasNote = note.trim().length > 0;
  // A private update (or a private note) stays here, covered, while private entries are hidden.
  const [covered] = useCoveredParts(isPrivate ? ['all'] : hasNote && notePrivate ? ['note'] : []);
  const delta = refreshing || value == null || dream.progress == null ? null : value - dream.progress;
  // "Achieved" comes from shared progress only, so only a shared 100% can mark the dream achieved.
  const reachesHundred = value != null && value >= 100 && !dream.achievedAt;
  // Starting from a private update, a shared one takes a number the dreamer chose: saving never shares it unasked.
  const mustChoose = chosen == null && !isPrivate && !refreshing && !!dream.progressIsPrivate;

  const save = async () => {
    if (value == null || mustChoose) return;
    setError(null);
    try {
      await create.mutateAsync({ progress: [{ dreamId: dream.id, value, isPrivate, note: hasNote ? note.trim() : undefined, notePrivate: hasNote ? notePrivate || isPrivate : undefined }] });
      const anyPrivate = isPrivate || (hasNote && notePrivate);
      const shared = value >= 100 ? 'Progress saved. You’re living this dream. Take a moment to celebrate.' : 'Progress updated.';
      // Say what is private: the update itself, or only its note (the coach sees the number then).
      const privateMessage = value < 100
        ? isPrivate ? 'Saved as private — only you can see this update.' : 'Progress updated. Your note is private — only you can see it.'
        : onlyMeDream ? 'Saved. This dream is marked as lived. Only you can see it.'
        : isPrivate
          ? 'Saved as private — a 100% only you can see. Your dream is marked as lived when a shared update reaches 100%.'
          : 'Saved — your note is private, and this dream is marked as lived. Celebrate it.';
      privacyToast(toast, anyPrivate, !!auth?.privateUnlocked, shared, privateMessage, isPrivate ? undefined : `${shared} Your private note is hidden right now.`);
      if (!onlyMeDream) rememberPrivacy('progress', isPrivate);
      if (isPrivate) markHiddenPrivate(auth, [`dream:${dream.id}`]);
      onSaved?.(value);
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  // Showing private entries from a covered draft: the password dialog takes this one's place, then it comes back.
  if (asking) return <UnlockDialog open onClose={() => setAsking(false)} onUnlock={unlockPrivate} />;

  return (
    <Modal
      open
      onClose={onClose}
      title="Update progress"
      dirty={(chosen != null || hasNote) && !create.isPending}
      footer={
        <>
          <ModalCancel disabled={create.isPending} data-testid="progress-cancel" />
          <Button variant="primary" onClick={() => void save()} disabled={value == null || mustChoose} loading={create.isPending} data-testid="progress-save">Save update</Button>
        </>
      }
    >
      <div className="stack dd-dialog" data-testid="progress-dialog">
        {!(covered.has('all') && onlyMeDream) && (
          <div>
            <div className="eyebrow dd-eyebrow">{timelineLabel(dream)}</div>
            <h3 className="dd-dialog-title">{dream.title}</h3>
          </div>
        )}
        {covered.has('all') ? <CoveredDraft onShowPrivate={() => setAsking(true)} testId="progress-dialog-covered" /> : (
          <>
            <Field label="How far along are you?" hint={refreshing ? undefined : dream.progress == null ? 'This is the first progress you record for this dream.' : `Last recorded at ${dream.progress}%${dream.progressIsPrivate ? ' (private)' : ''}.`}>
              <div className="dd-pct-row">
                <PercentInput value={value} onChange={setValue} color={DREAM_COLOR} label="Progress" disabled={value == null} />
              </div>
              <div className="row dd-pct-summary">
                <span className="dd-pct-big tnum" data-testid="progress-dialog-value">{value == null ? '…' : `${value}%`}</span>
                {delta != null && delta !== 0 && <Delta value={delta} digits={0} suffix=" points" />}
                {delta === 0 && !mustChoose && <span className="muted small">Same as last time — that’s fine too.</span>}
              </div>
              {mustChoose && <div className="muted small" data-testid="progress-dialog-choose">Your latest update is private. Choose the number to share — or make this update private.</div>}
            </Field>
            {reachesHundred && (onlyMeDream ? (
              <div className="callout callout-gold" data-testid="progress-dialog-celebrate">
                <IconSparkle />
                <span>100% means you are living this dream. Saving will mark it as lived.</span>
              </div>
            ) : isPrivate ? (
              <div className="callout callout-private" data-testid="progress-dialog-celebrate">
                <IconLock />
                <span>A private 100% is yours alone — only you will see it. Your dream is marked as lived when a shared update reaches 100%.</span>
              </div>
            ) : (
              <div className="callout callout-gold" data-testid="progress-dialog-celebrate">
                <IconSparkle />
                <span>100% means you are living this dream. Saving will mark it so — worth celebrating.</span>
              </div>
            ))}
            {covered.has('note') ? <CoveredDraft onShowPrivate={() => setAsking(true)} testId="progress-dialog-covered-note" /> : (
              <Field label="Add a note (optional)" htmlFor="dd-progress-note" hint="What moved, what you learned, what is next.">
                <TextArea id="dd-progress-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="What’s behind this number?" rows={3} data-testid="progress-note" />
              </Field>
            )}
            <div className="dd-privacy-rows">
              <ShareChoice caption="This progress update" testId="progress-private" value={isPrivate} onChange={setIsPrivate} disabled={onlyMeDream} labels={['Progress update shared with coach', 'Progress update private']} />
              {hasNote && !isPrivate && !covered.has('note') && (
                <ShareChoice caption="Your note" testId="progress-note-private" value={notePrivate} onChange={setNotePrivate} labels={['Note shared with coach', 'Note private']} />
              )}
              {onlyMeDream && <div className="muted tiny" data-testid="progress-only-me-line">{ONLY_ME_DREAM_LINE}</div>}
              {isPrivate && !onlyMeDream && <div className="muted tiny">Private updates stay out of your coach’s views entirely.{hasNote ? ' Your note travels with the update, so it is private too.' : ''}</div>}
              <WhoCanSee />
            </div>
          </>
        )}
        {error && <div className="callout callout-muted" role="alert">{error}</div>}
      </div>
    </Modal>
  );
}
