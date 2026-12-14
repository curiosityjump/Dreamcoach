/**
 * Add a dream, or edit one: title, the experience of living it, timeline, life area, focus, and (when the dreamer adds one) who
 * can see it. Staff use the same dialog without the sharing choice: a dream they add is always shared.
 */
import { useState, type ReactNode } from 'react';
import { AREA_META, DREAM_AREAS, MAX_FOCUS_DREAMS, type DreamArea } from '@shared/dreams';
import type { Dream, DreamInput } from '@shared/types';
import { useAuth } from '@/auth/AuthContext';
import { useCreateDream } from '@/api/dreamHooks';
import { useUpdateDream, type DreamerRef } from '@/api/hooks';
import { errorMessage } from '@/api/client';
import { Button, Field, Modal, ModalCancel, TextArea, TextInput } from '@/components/ui';
import { IconInfo } from '@/components/icons';
import { useToast } from '@/components/toast';
import { UnlockDialog } from '@/features/shared/PrivacyControl';
import { ShareChoice, WhoCanSee, markHiddenPrivate } from '@/features/dreamer/CareShared';
import { CoveredDraft, useCovered } from '@/features/dreamer/drafts';
import { privacyToast } from '@/features/dreamer/DreamsProgressDialog';
import { DreamTimelineField, timelinePatch, timelineValueOf, type TimelineValue } from './DreamTimelineField';

export type DreamPrefill = Partial<Pick<DreamInput, 'title' | 'description' | 'horizon' | 'targetMonth' | 'lifeArea' | 'isFocus'>>;

/** The words that carry a title's meaning, for telling a rewording from a different dream. */
const keyWords = (s: string) => new Set(s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 3));
/** True when the new title shares none of the old one's words: it reads as another dream, not a rewording. */
export function looksLikeNewDream(before: string, after: string): boolean {
  const a = keyWords(before);
  const b = keyWords(after);
  if (!a.size || !b.size) return false;
  return ![...b].some((w) => a.has(w));
}

export interface DreamFormDialogProps {
  dreamerRef: DreamerRef;
  mode: 'dreamer' | 'staff';
  /** Edit this dream; leave out to add one. */
  dream?: Dream;
  prefill?: DreamPrefill;
  /** The dreamer's dreams as this viewer sees them, to count the focus dreams. */
  dreams: Dream[];
  onClose: () => void;
  /** After adding: the dream, or null when it was saved out of sight (Only me while private entries are hidden). */
  onAdded?: (dream: Dream | null) => void;
  /** Edit mode: "Add as a new dream instead", with what was typed. */
  onAddInstead?: (prefill: DreamPrefill) => void;
  /** Edit mode, opened from elsewhere in the app: a link to the dream's own page. */
  pageLink?: ReactNode;
}

export function DreamFormDialog({ dreamerRef, mode, dream, prefill, dreams, onClose, onAdded, onAddInstead, pageLink }: DreamFormDialogProps) {
  const { auth, unlockPrivate } = useAuth();
  const { toast } = useToast();
  const create = useCreateDream(dreamerRef);
  const update = useUpdateDream(dreamerRef);
  const editing = !!dream;
  const focusCount = dreams.filter((d) => d.isFocus && d.id !== dream?.id).length;
  const start = {
    title: dream?.title ?? prefill?.title ?? '',
    description: dream?.description ?? prefill?.description ?? '',
    timeline: timelineValueOf({ horizon: dream?.horizon ?? prefill?.horizon ?? null, targetMonth: dream?.targetMonth ?? prefill?.targetMonth ?? null }),
    lifeArea: (dream?.lifeArea ?? prefill?.lifeArea ?? null) as DreamArea | null,
    isFocus: dream ? dream.isFocus : (prefill?.isFocus ?? mode === 'dreamer') && focusCount < MAX_FOCUS_DREAMS,
  };
  const [title, setTitle] = useState(start.title);
  const [description, setDescription] = useState(start.description);
  const [timeline, setTimeline] = useState<TimelineValue>(start.timeline);
  const [lifeArea, setLifeArea] = useState<DreamArea | null>(start.lifeArea);
  const [isFocus, setIsFocus] = useState(start.isFocus);
  const [isPrivate, setIsPrivate] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [titleError, setTitleError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const pending = create.isPending || update.isPending;
  const clean = title.trim();
  const tl = timelinePatch(timeline);
  const tl0 = timelinePatch(start.timeline);
  const dirty = editing
    ? clean !== start.title || description.trim() !== start.description || tl.horizon !== tl0.horizon || tl.targetMonth !== tl0.targetMonth || lifeArea !== start.lifeArea || isFocus !== start.isFocus
    : clean !== '' || description.trim() !== '';
  const onlyMe = dream?.isPrivate ?? isPrivate;
  // A dream that is only for the dreamer waits here, covered, while private entries are hidden.
  const [covered] = useCovered(onlyMe && (editing || dirty));
  const inactive = dream?.status === 'on_hold' || dream?.status === 'let_go';
  const focusFull = focusCount >= MAX_FOCUS_DREAMS && !start.isFocus;
  const focusBlocked = onlyMe ? 'A focus dream is one you work on with your coach, so it needs to be shared.'
    : inactive ? 'Make this dream active again before putting it in focus.'
    : focusFull ? focusCount > MAX_FOCUS_DREAMS ? `${mode === 'dreamer' ? 'You have' : 'There are'} ${focusCount} focus dreams; up to ${MAX_FOCUS_DREAMS} from now on. Take one out of focus first.`
      : `${mode === 'dreamer' ? 'You already have' : 'There are already'} ${MAX_FOCUS_DREAMS} focus dreams. Take one out of focus first.` : null;
  const different = editing && dream.progress != null && looksLikeNewDream(dream.title, clean);

  const save = async () => {
    if (!clean) { setTitleError('A dream needs a title.'); document.getElementById('dd-form-title')?.focus(); return; }
    setError(null);
    try {
      if (editing) {
        if (dirty) await update.mutateAsync({ dreamId: dream.id, title: clean, description: description.trim(), ...tl, lifeArea, ...(isFocus !== start.isFocus && !focusBlocked ? { isFocus } : {}) });
        toast(dirty ? 'Dream updated.' : 'Nothing changed.', dirty ? 'success' : 'info');
        onClose();
        return;
      }
      const made = await create.mutateAsync({ title: clean, description: description.trim(), ...tl, lifeArea, isFocus: isFocus && !focusBlocked, isPrivate: mode === 'dreamer' ? isPrivate : undefined });
      if (isPrivate) markHiddenPrivate(auth, ['dreams']);
      if (onAdded) onAdded(made);
      else privacyToast(toast, isPrivate, !!auth?.privateUnlocked, 'Dream added.', 'Dream added. Only you can see it.');
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  if (asking) return <UnlockDialog open onClose={() => setAsking(false)} onUnlock={unlockPrivate} />;
  return (
    <Modal
      open
      onClose={onClose}
      title={editing ? 'Edit dream' : 'Add a dream'}
      dirty={dirty && !pending}
      footer={<><ModalCancel disabled={pending} data-testid="dream-form-cancel" /><Button variant="primary" onClick={() => void save()} loading={pending} data-testid="dream-form-save">{editing ? 'Save changes' : 'Add dream'}</Button></>}
    >
      <form className="stack dd-form" onSubmit={(e) => { e.preventDefault(); void save(); }} data-testid="dream-form">
        {covered ? <CoveredDraft onShowPrivate={() => setAsking(true)} testId="dream-form-covered" /> : (
          <>
            <Field label="Dream" htmlFor="dd-form-title" error={titleError}>
              <TextInput id="dd-form-title" value={title} onChange={(e) => { setTitle(e.target.value); setTitleError(null); }} maxLength={200} required aria-required placeholder="e.g. Walk the Camino with my sister" data-testid="dream-form-title" />
            </Field>
            {different && onAddInstead && (
              <div className="callout callout-muted dd-form-different" data-testid="dream-form-different">
                <IconInfo />
                <div className="stack">
                  <span>Is this a different dream? You can keep this one and add the new one separately.</span>
                  <Button variant="secondary" size="sm" onClick={() => onAddInstead({ title: clean, description: description.trim() === start.description ? '' : description.trim(), ...tl, lifeArea })} data-testid="dream-form-add-instead">Add as a new dream instead</Button>
                </div>
              </div>
            )}
            <Field label="Describe the experience of living this dream" htmlFor="dd-form-why" hint="Where are you, who is with you, what does a day of it look and feel like?">
              <TextArea id="dd-form-why" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={4000} rows={3} data-testid="dream-form-why" />
            </Field>
            <DreamTimelineField value={timeline} onChange={setTimeline} />
            <Field label="Life area (optional)" htmlFor="dd-form-area">
              <select id="dd-form-area" value={lifeArea ?? ''} onChange={(e) => setLifeArea((e.target.value || null) as DreamArea | null)} data-testid="dream-form-area">
                <option value="">No life area</option>
                {DREAM_AREAS.map((a) => <option key={a} value={a}>{AREA_META[a].label}</option>)}
              </select>
            </Field>
            <div className="dd-form-focus">
              <label className="dd-checkline">
                <input type="checkbox" checked={isFocus && !focusBlocked} disabled={!!focusBlocked} onChange={(e) => setIsFocus(e.target.checked)} aria-describedby="dd-form-focus-hint" data-testid="dream-form-focus" />
                <span>{mode === 'dreamer' ? 'Work on this with my coach (focus dream)' : 'Work on this in coaching sessions (focus dream)'}</span>
              </label>
              <div className="hint" id="dd-form-focus-hint">{focusBlocked ?? `Focus dreams appear in ${mode === 'dreamer' ? 'your ' : ''}coaching sessions. ${mode === 'dreamer' ? 'You can have' : 'A dreamer can have'} up to ${MAX_FOCUS_DREAMS}.`}</div>
            </div>
            {editing && pageLink}
            {mode === 'dreamer' && !editing && (
              <div className="dd-privacy-rows">
                <ShareChoice caption="Who can see this dream" testId="dream-form-private" value={isPrivate} onChange={setIsPrivate} labels={['Dream shared with coach', 'Dream only for me']} />
                {isPrivate && <div className="muted tiny">The dream and everything you add to it stay with you alone.</div>}
                <WhoCanSee />
              </div>
            )}
          </>
        )}
        {error && <div className="callout callout-muted" role="alert">{error}</div>}
        {/* Enter in a field saves. */}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
