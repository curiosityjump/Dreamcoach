/**
 * Editing a dream's title and description. `DreamsEditForm` is the bare form (used
 * inline on the detail page); `DreamsEditDialog` wraps it in a modal for the list.
 */
import { useEffect, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useCreateCheckIn, useUpdateDream } from '@/api/hooks';
import { errorMessage } from '@/api/client';
import { Button, Field, Modal, TextArea, TextInput, useModalClose } from '@/components/ui';
import { useToast } from '@/components/toast';
import type { Dream } from '@shared/types';

/** The words that carry a title's meaning, for telling a rewording from a different dream. */
const keyWords = (s: string) => new Set(s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 3));
/** True when the new title shares none of the old one's words: it reads as another dream, not a rewording. */
function looksLikeNewDream(before: string, after: string): boolean {
  const a = keyWords(before);
  const b = keyWords(after);
  if (!a.size || !b.size) return false;
  return ![...b].some((w) => a.has(w));
}

export function DreamsEditForm({ dream, guidance, onDone, onCancel, autoFocus = true, onDirtyChange }: { dream: Dream; guidance?: string; onDone: () => void; onCancel: () => void; autoFocus?: boolean; onDirtyChange?: (dirty: boolean) => void }) {
  const { toast } = useToast();
  const update = useUpdateDream('me');
  const checkIn = useCreateCheckIn('me');
  // In the dialog the buttons stay pinned under the scrolling form.
  const inModal = !!useModalClose();
  const [title, setTitle] = useState(dream.title);
  const [description, setDescription] = useState(dream.description);
  const [error, setError] = useState<string | null>(null);
  // A different dream in the same slot: keep the progress (a rewording), or start again at 0%.
  const [startOver, setStartOver] = useState(false);
  const clean = title.trim();
  const dirty = clean !== dream.title || description.trim() !== dream.description;
  const replacing = (dream.progress ?? 0) > 0 && looksLikeNewDream(dream.title, clean);
  const pending = update.isPending || checkIn.isPending;
  useEffect(() => { onDirtyChange?.(dirty && !pending); }, [dirty, pending, onDirtyChange]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!clean) { setError('A dream needs a title.'); return; }
    if (!dirty) { onDone(); return; }
    setError(null);
    try {
      await update.mutateAsync({ dreamId: dream.id, title: clean, description: description.trim() });
      if (replacing && startOver) {
        // The new dream starts from nothing; the earlier updates stay in the history.
        try { await checkIn.mutateAsync({ progress: [{ dreamId: dream.id, value: 0, isPrivate: false }] }); toast('Dream replaced. Progress starts again at 0%.', 'success'); }
        catch { toast('Dream updated, but the progress couldn’t be set to 0%. Use Update progress to change it.', 'error'); }
      } else toast('Dream updated.', 'success');
      onDone();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  // Escape cancels, like the other inline editors (inside the dialog it closes the dialog).
  const onKeyDown = (e: KeyboardEvent<HTMLFormElement>) => {
    if (e.key === 'Escape' && !pending) { e.preventDefault(); e.stopPropagation(); onCancel(); }
  };

  return (
    <form className="stack dd-edit-form" onSubmit={(e) => void submit(e)} onKeyDown={onKeyDown} data-testid="dream-edit-form">
      <Field label="Title" htmlFor={`dd-title-${dream.id}`} error={error} hint={guidance}>
        <TextInput id={`dd-title-${dream.id}`} value={title} onChange={(e) => { setTitle(e.target.value); if (error) setError(null); }} maxLength={200} autoFocus={autoFocus} placeholder="Name your dream" data-testid="dream-title-input" />
      </Field>
      <Field label="Description" htmlFor={`dd-desc-${dream.id}`} hint="A sentence or two about what this looks like when it’s real.">
        <TextArea id={`dd-desc-${dream.id}`} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={4000} rows={3} placeholder="What does this dream look like?" data-testid="dream-description-input" />
      </Field>
      {replacing && (
        <fieldset className="dd-replace" data-testid="dream-replace-choice">
          <legend>This reads like a different dream. It is at {dream.progress}% now.</legend>
          <div className="dd-replace-opts">
          <label className="dd-replace-opt">
            <input type="radio" name={`dd-replace-${dream.id}`} checked={!startOver} onChange={() => setStartOver(false)} data-testid="dream-replace-keep" />
            <span><b>Reword this dream</b><span className="muted"> — keep its {dream.progress}% and history</span></span>
          </label>
          <label className="dd-replace-opt">
            <input type="radio" name={`dd-replace-${dream.id}`} checked={startOver} onChange={() => setStartOver(true)} data-testid="dream-replace-new" />
            <span><b>Replace it with a new dream</b><span className="muted"> — start again at 0%</span></span>
          </label>
          <p className="muted tiny">Either way, earlier updates stay in the history and linked actions stay linked.</p>
          </div>
        </fieldset>
      )}
      <div className={`row dd-edit-actions${inModal ? ' modal-actions' : ''}`}>
        <Button variant="secondary" onClick={onCancel} disabled={pending} data-testid="dream-edit-cancel">Cancel</Button>
        <Button variant="primary" type="submit" loading={pending} disabled={!clean} data-testid="dream-edit-save">Save</Button>
      </div>
    </form>
  );
}

export function DreamsEditDialog({ dream, guidance, open, onClose }: { dream: Dream; guidance?: string; open: boolean; onClose: () => void }) {
  // With changes typed, a tap on the backdrop is ignored, and Cancel, Escape and the close button ask first.
  const [dirty, setDirty] = useState(false);
  if (!open) return null;
  return (
    <Modal open onClose={() => { setDirty(false); onClose(); }} title={dream.title ? 'Edit dream' : 'Add your dream'} dirty={dirty}>
      <DialogForm dream={dream} guidance={guidance} onDone={() => { setDirty(false); onClose(); }} onDirtyChange={setDirty} />
    </Modal>
  );
}

function DialogForm({ dream, guidance, onDone, onDirtyChange }: { dream: Dream; guidance?: string; onDone: () => void; onDirtyChange: (dirty: boolean) => void }) {
  const close = useModalClose();
  return (
    <div className="stack dd-dialog" data-testid="dream-edit-dialog">
      <div className="eyebrow dd-eyebrow">{dream.slotLabel}</div>
      <DreamsEditForm dream={dream} guidance={guidance} onDone={onDone} onCancel={close ?? onDone} onDirtyChange={onDirtyChange} />
    </div>
  );
}
