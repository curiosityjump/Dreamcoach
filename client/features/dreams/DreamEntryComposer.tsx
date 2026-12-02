/**
 * Writing into one dream's journal: a note, a milestone (with its date), or the way to a progress update.
 * Inline on the dream's page (always mounted, so a draft survives a reload); in a dialog from the list.
 */
import { useState } from 'react';
import type { Dream } from '@shared/types';
import { useAuth } from '@/auth/AuthContext';
import { useCreateJournal } from '@/api/hooks';
import { errorMessage } from '@/api/client';
import { Button, Field, Modal, ModalCancel, Segmented, TextArea } from '@/components/ui';
import { IconFlag, IconPen, IconTarget } from '@/components/icons';
import { useToast } from '@/components/toast';
import { UnlockDialog } from '@/features/shared/PrivacyControl';
import { ShareChoice, WhoCanSee, markHiddenPrivate } from '@/features/dreamer/CareShared';
import { CoveredDraft, useCovered } from '@/features/dreamer/drafts';
import { privacyToast } from '@/features/dreamer/DreamsProgressDialog';
import { ONLY_ME_DREAM_LINE } from './DreamChips';
import { dayToIso, todayInput } from './LivingItDialog';

type Kind = 'note' | 'milestone';

/** The fields and the save, shared by the inline composer and the dialog. */
function useEntryDraft(dream: Dream, kind: Kind, onSaved?: () => void) {
  const { auth } = useAuth();
  const { toast } = useToast();
  const create = useCreateJournal('me');
  const [body, setBody] = useState('');
  const [chosenPrivate, setIsPrivate] = useState(false);
  const [day, setDay] = useState(todayInput);
  const [error, setError] = useState<string | null>(null);
  // Everything under a dream that is only for the dreamer is Only me too.
  const isPrivate = dream.isPrivate || chosenPrivate;
  const hasText = body.trim().length > 0;
  const [covered, uncover] = useCovered(isPrivate && hasText);
  const future = kind === 'milestone' && day > todayInput();
  const save = async () => {
    if (!hasText || future) return;
    setError(null);
    try {
      await create.mutateAsync({ body: body.trim(), dreamId: dream.id, kind, isPrivate, occurredAt: kind === 'milestone' ? dayToIso(day) : undefined });
      if (isPrivate) markHiddenPrivate(auth, [`dream:${dream.id}`]);
      privacyToast(toast, isPrivate, !!auth?.privateUnlocked, kind === 'milestone' ? 'Milestone saved.' : 'Note saved.', kind === 'milestone' ? 'Milestone saved. Only you can see it.' : 'Note saved. Only you can see it.');
      setBody(''); setDay(todayInput()); uncover();
      onSaved?.();
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  return { body, setBody, isPrivate, setIsPrivate, day, setDay, error, covered, hasText, future, save, pending: create.isPending };
}

function EntryFields({ dream, kind, draft, idPrefix, onShowPrivate }: { dream: Dream; kind: Kind; draft: ReturnType<typeof useEntryDraft>; idPrefix: string; onShowPrivate?: () => void }) {
  if (draft.covered) return <CoveredDraft onShowPrivate={onShowPrivate} testId="dream-entry-covered" />;
  return (
    <>
      <Field label={kind === 'milestone' ? 'What happened?' : 'Your note'} htmlFor={`${idPrefix}-body`}>
        <TextArea id={`${idPrefix}-body`} value={draft.body} onChange={(e) => draft.setBody(e.target.value)} rows={3} maxLength={8000} placeholder={kind === 'milestone' ? 'e.g. Booked the flights' : 'A thought, a worry, a win…'} data-testid="dream-entry-body" />
      </Field>
      {kind === 'milestone' && (
        <Field label="When?" htmlFor={`${idPrefix}-date`} error={draft.future ? 'Choose today or an earlier day.' : undefined}>
          <input id={`${idPrefix}-date`} className="dd-date" type="date" value={draft.day} max={todayInput()} onChange={(e) => draft.setDay(e.target.value)} data-testid="dream-entry-date" />
        </Field>
      )}
      <div className="dd-entry-share">
        <ShareChoice testId="dream-entry-private" value={draft.isPrivate} onChange={draft.setIsPrivate} disabled={dream.isPrivate} labels={kind === 'milestone' ? ['Milestone shared with coach', 'Milestone only for me'] : ['Note shared with coach', 'Note only for me']} explain={dream.isPrivate ? ONLY_ME_DREAM_LINE : undefined} />
      </div>
    </>
  );
}

/** Inline on the dream's page. `onProgress` opens the progress dialog. */
export function DreamEntryComposer({ dream, onProgress }: { dream: Dream; onProgress: () => void }) {
  const [tab, setTab] = useState<Kind | 'progress'>('note');
  const kind: Kind = tab === 'milestone' ? 'milestone' : 'note';
  const draft = useEntryDraft(dream, kind);
  return (
    <div className="dd-composer" data-testid="dream-entry-composer">
      <Segmented
        value={tab}
        onChange={setTab}
        ariaLabel="What would you like to add?"
        options={[
          { value: 'note', label: <><IconPen /> Note</> },
          { value: 'progress', label: <><IconTarget /> Progress</> },
          { value: 'milestone', label: <><IconFlag /> Milestone</> },
        ]}
      />
      {tab === 'progress' ? (
        <div className="dd-composer-progress">
          <p className="muted small">Where is this dream now? Set a new percentage, with a note if you like.</p>
          <Button variant="primary" onClick={onProgress} data-testid="dream-entry-progress"><IconTarget /> Update progress</Button>
        </div>
      ) : (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); void draft.save(); }}>
          <EntryFields dream={dream} kind={kind} draft={draft} idPrefix="dd-compose" />
          {draft.error && <div className="callout callout-muted" role="alert">{draft.error}</div>}
          <div className="row dd-composer-foot">
            <Button variant="primary" type="submit" disabled={!draft.hasText || draft.future} loading={draft.pending} data-testid="dream-entry-save">{kind === 'milestone' ? 'Save milestone' : 'Save note'}</Button>
          </div>
        </form>
      )}
    </div>
  );
}

/** "Add note" from a card in the list. */
export function DreamEntryDialog({ dream, onClose }: { dream: Dream; onClose: () => void }) {
  const { unlockPrivate } = useAuth();
  const [kind, setKind] = useState<Kind>('note');
  const [asking, setAsking] = useState(false);
  const draft = useEntryDraft(dream, kind, onClose);
  if (asking) return <UnlockDialog open onClose={() => setAsking(false)} onUnlock={unlockPrivate} />;
  return (
    <Modal
      open
      onClose={onClose}
      title="Add to this dream’s journal"
      dirty={draft.hasText && !draft.pending}
      footer={<><ModalCancel disabled={draft.pending} /><Button variant="primary" onClick={() => void draft.save()} disabled={!draft.hasText || draft.future} loading={draft.pending} data-testid="dream-entry-save">{kind === 'milestone' ? 'Save milestone' : 'Save note'}</Button></>}
    >
      <div className="stack dd-dialog" data-testid="dream-entry-dialog">
        {!draft.covered && <h3 className="dd-dialog-title">{dream.title}</h3>}
        <Segmented value={kind} onChange={setKind} ariaLabel="What would you like to add?" options={[{ value: 'note', label: <><IconPen /> Note</> }, { value: 'milestone', label: <><IconFlag /> Milestone</> }]} />
        <EntryFields dream={dream} kind={kind} draft={draft} idPrefix="dd-entry-dialog" onShowPrivate={() => setAsking(true)} />
        {!draft.covered && !dream.isPrivate && <WhoCanSee />}
        {draft.error && <div className="callout callout-muted" role="alert">{draft.error}</div>}
      </div>
    </Modal>
  );
}
