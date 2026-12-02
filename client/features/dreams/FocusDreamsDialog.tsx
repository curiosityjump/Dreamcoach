/**
 * Choose which dreams are worked on in coaching: a checklist of the shared, active dreams. Each tick saves on its
 * own; a save that fails unticks itself and says why next to the row.
 */
import { useState } from 'react';
import { MAX_FOCUS_DREAMS, timelineLabel } from '@shared/dreams';
import type { Dream } from '@shared/types';
import { useUpdateDream, type DreamerRef } from '@/api/hooks';
import { errorMessage } from '@/api/client';
import { Button, EmptyState, Modal } from '@/components/ui';
import { IconPlus, IconStar } from '@/components/icons';
import { announce } from '@/lib/page';

export function FocusDreamsDialog({ dreamerRef, mode, dreams, onClose, onAdd }: { dreamerRef: DreamerRef; mode: 'dreamer' | 'staff'; dreams: Dream[]; onClose: () => void; onAdd?: () => void }) {
  const update = useUpdateDream(dreamerRef);
  const [errors, setErrors] = useState<Record<number, string>>({});
  const [saving, setSaving] = useState<number | null>(null);
  // What was just ticked, shown at once; a save that fails takes it back.
  const [want, setWant] = useState<Record<number, boolean>>({});
  const inFocus = (d: Dream) => want[d.id] ?? d.isFocus;
  // Only-me dreams can't be in focus (and staff never have them); on-hold and let-go ones come out of focus.
  const [order] = useState(() => new Map(dreams.map((d, i) => [d.id, (d.isFocus ? 0 : 1000) + i])));
  const choices = dreams.filter((d) => !d.isPrivate && (inFocus(d) || d.status === 'active' || d.status === 'achieved')).sort((a, b) => (order.get(a.id) ?? 2000) - (order.get(b.id) ?? 2000));
  const count = choices.filter(inFocus).length;
  const full = count >= MAX_FOCUS_DREAMS;

  const toggle = async (d: Dream, isFocus: boolean) => {
    setErrors((e) => { const { [d.id]: _gone, ...rest } = e; return rest; });
    setSaving(d.id);
    setWant((w) => ({ ...w, [d.id]: isFocus }));
    try {
      await update.mutateAsync({ dreamId: d.id, isFocus });
      announce(isFocus ? `${d.title} is now a focus dream.` : `${d.title} is out of focus.`);
    } catch (e) {
      setWant((w) => { const { [d.id]: _gone, ...rest } = w; return rest; });
      setErrors((prev) => ({ ...prev, [d.id]: errorMessage(e) }));
    } finally {
      setSaving(null);
    }
  };

  return (
    <Modal open onClose={onClose} title="Choose focus dreams" footer={<>{onAdd && <Button variant="secondary" onClick={onAdd} data-testid="focus-add-dream"><IconPlus /> Add a dream</Button>}<Button variant="primary" onClick={onClose} data-testid="focus-done">Done</Button></>}>
      <div className="stack dd-dialog" data-testid="focus-dialog">
        <p className="muted small">{mode === 'dreamer' ? 'Focus dreams are the ones you work on with your coach. They appear in your coaching sessions.' : 'Focus dreams are the ones you work on together. They are the dream rows of the session.'}</p>
        <p className="dd-focus-count" aria-live="polite" data-testid="focus-count"><b>{count} of {MAX_FOCUS_DREAMS}</b> in focus{full ? '. Take one out to add another.' : ''}</p>
        {choices.length === 0 ? (
          <EmptyState icon={<IconStar />} title="No dreams to choose from yet">{mode === 'dreamer' ? 'Add a dream first, then choose it here.' : 'Add a dream together, then choose it here.'}</EmptyState>
        ) : (
          <ul className="dd-focus-list">
            {choices.map((d) => {
              const blocked = full && !inFocus(d);
              return (
                <li key={d.id} data-testid="focus-row" data-dream-id={d.id}>
                  <label className={`dd-checkline${blocked ? ' is-disabled' : ''}`}>
                    <input type="checkbox" checked={inFocus(d)} disabled={blocked || saving !== null} onChange={(e) => void toggle(d, e.target.checked)} data-testid="focus-check" />
                    <span><span className="dd-focus-title">{d.title || 'Untitled dream'}</span><span className="muted small"> · {timelineLabel(d)}{d.progress != null ? ` · ${d.progress}%` : ''}</span></span>
                  </label>
                  {errors[d.id] && <div className="error small" role="alert">{errors[d.id]}</div>}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Modal>
  );
}
