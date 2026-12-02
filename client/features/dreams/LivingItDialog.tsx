/** "I'm living this dream": saves a 100% progress update with a date and an optional note. */
import { useState } from 'react';
import type { Dream } from '@shared/types';
import { useAuth } from '@/auth/AuthContext';
import { useCreateCheckIn } from '@/api/hooks';
import { errorMessage } from '@/api/client';
import { Button, Field, Modal, ModalCancel, TextArea } from '@/components/ui';
import { useToast } from '@/components/toast';
import { privacyToast } from '@/features/dreamer/DreamsProgressDialog';

/** Today as the YYYY-MM-DD a date field wants, in the reader's own time zone. */
export const todayInput = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
/** A chosen day as a moment: now for today (so it sorts after this morning's entries), midday for an earlier day. */
export const dayToIso = (day: string): string | undefined => (day === todayInput() || !day ? undefined : new Date(`${day}T12:00:00`).toISOString());

export function LivingItDialog({ dream, onClose }: { dream: Dream; onClose: () => void }) {
  const { auth } = useAuth();
  const { toast } = useToast();
  const create = useCreateCheckIn('me');
  const [day, setDay] = useState(todayInput);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const future = day > todayInput();

  const save = async () => {
    setError(null);
    const text = note.trim();
    try {
      await create.mutateAsync({ occurredAt: dayToIso(day), progress: [{ dreamId: dream.id, value: 100, isPrivate: dream.isPrivate, note: text || undefined, notePrivate: text ? dream.isPrivate : undefined }] });
      privacyToast(toast, dream.isPrivate, !!auth?.privateUnlocked, 'You’re living this dream. Take a moment to celebrate.', 'You’re living this dream. Take a moment to celebrate.');
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="I’m living this dream"
      dirty={note.trim().length > 0 && !create.isPending}
      footer={<><ModalCancel disabled={create.isPending} /><Button variant="gold" onClick={() => void save()} disabled={!day || future} loading={create.isPending} data-testid="living-save">Mark as living it</Button></>}
    >
      <div className="stack dd-dialog" data-testid="living-dialog">
        <h3 className="dd-dialog-title">{dream.title}</h3>
        <Field label="Since when?" htmlFor="dd-living-date" error={future ? 'Choose today or an earlier day.' : undefined}>
          <input id="dd-living-date" type="date" value={day} max={todayInput()} onChange={(e) => setDay(e.target.value)} data-testid="living-date" />
        </Field>
        <Field label="Add a note (optional)" htmlFor="dd-living-note" hint="How does it feel? What made it real?">
          <TextArea id="dd-living-note" value={note} onChange={(e) => setNote(e.target.value)} rows={3} data-testid="living-note" />
        </Field>
        <p className="muted small">{dream.isPrivate ? 'This saves a 100% progress update that only you can see.' : 'This saves a 100% progress update your coach can see.'}</p>
        {error && <div className="callout callout-muted" role="alert">{error}</div>}
      </div>
    </Modal>
  );
}
