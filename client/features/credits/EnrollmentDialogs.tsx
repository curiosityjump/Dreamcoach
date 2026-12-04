/**
 * The Director's enrollment dialogs: Drop (reason, note and side effects), Rejoin and Complete. Used from the
 * Programs page, a person's Dream Credits page and the All dreamers row menu. Dropping keeps the account, the
 * dreamer view and all history; each side effect is the Director's own choice.
 */
import { useEffect, useState } from 'react';
import { Button, Field, Modal, ModalCancel, TextArea, TextInput } from '@/components/ui';
import { IconInfo } from '@/components/icons';
import { useToast } from '@/components/toast';
import { errorMessage } from '@/api/client';
import { useCompleteEnrollment, useCreditPerson, useDropEnrollment, usePrograms, useRejoin } from '@/api/creditHooks';
import { DROP_REASONS, DROP_REASON_LABEL, type DropReason } from '@shared/credits';
import type { EnrollmentView } from '@shared/creditTypes';
import { etDay, shortMonth, thisMonthEt, todayEt } from './creditUi';

type Effects = { unassignCoach: boolean; removeFromOrgs: boolean; creditsOff: boolean; forfeit: boolean };
/** Leaving the company follows the policy: credits off and unused credits forfeited. Other reasons change nothing else unless chosen. */
const defaultEffects = (reason: DropReason | ''): Effects => ({ unassignCoach: false, removeFromOrgs: false, creditsOff: reason === 'left_company', forfeit: reason === 'left_company' });

export function DropDialog({ enrollment, onClose, onDone }: { enrollment: EnrollmentView; onClose: () => void; onDone?: () => void }) {
  const drop = useDropEnrollment();
  const { toast } = useToast();
  const [reason, setReason] = useState<DropReason | ''>('');
  const [note, setNote] = useState('');
  const [endedOn, setEndedOn] = useState(todayEt());
  const [effects, setEffects] = useState<Effects>(defaultEffects(''));
  const [touched, setTouched] = useState<Partial<Record<keyof Effects, true>>>({});
  const [error, setError] = useState<string | null>(null);
  // A new reason resets the boxes the Director hasn't touched to that reason's defaults.
  useEffect(() => {
    const d = defaultEffects(reason);
    setEffects((cur) => ({
      unassignCoach: touched.unassignCoach ? cur.unassignCoach : d.unassignCoach,
      removeFromOrgs: touched.removeFromOrgs ? cur.removeFromOrgs : d.removeFromOrgs,
      creditsOff: touched.creditsOff ? cur.creditsOff : d.creditsOff,
      forfeit: touched.forfeit ? cur.forfeit : d.forfeit,
    }));
  }, [reason]);
  const set = (k: keyof Effects, v: boolean) => { setEffects((e) => ({ ...e, [k]: v })); setTouched((t) => ({ ...t, [k]: true })); };
  const first = enrollment.name.split(' ')[0];

  const save = () => {
    if (!reason) { setError('Choose a reason for the drop.'); return; }
    setError(null);
    drop.mutate({ id: enrollment.id, reason, note: note.trim(), endedOn, ...effects }, {
      onSuccess: () => { toast(`${enrollment.name} is marked Dropped from ${enrollment.programName}. Their account and history stay.`); onDone?.(); onClose(); },
      onError: (e) => setError(errorMessage(e)),
    });
  };

  const box = (k: keyof Effects, label: string, hint: string) => (
    <label className="cr-effect" data-testid={`cr-drop-${k}`}>
      <input type="checkbox" checked={effects[k]} onChange={(e) => set(k, e.target.checked)} />
      <span><span className="cr-effect-label">{label}</span><span className="cr-effect-hint">{hint}</span></span>
    </label>
  );

  return (
    <Modal open onClose={onClose} title={`Drop ${first} from the program`} dirty={!!note.trim() || !!reason}
      footer={<><ModalCancel /><Button variant="primary" onClick={save} loading={drop.isPending} data-testid="cr-drop-save">Mark as dropped</Button></>}>
      <div className="stack" data-testid="cr-drop-dialog">
        <p className="muted small">{enrollment.name} has been in <b>{enrollment.programName}</b> since {etDay(`${enrollment.startedOn}T17:00:00Z`)}. They keep their account and can still use the app on their own. Everything they did in the program stays in your data.</p>
        <fieldset className="cr-fieldset">
          <legend>Reason for drop</legend>
          <div className="cr-radios">
            {DROP_REASONS.map((r) => (
              <label key={r} className="cr-radio" data-testid={`cr-drop-reason-${r}`}>
                <input type="radio" name="cr-drop-reason" value={r} checked={reason === r} onChange={() => { setReason(r); setError(null); }} /> {DROP_REASON_LABEL[r]}
              </label>
            ))}
          </div>
        </fieldset>
        <Field label="Note (optional)" htmlFor="cr-drop-note" hint="For your records. They don't see it.">
          <TextArea id="cr-drop-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} data-testid="cr-drop-note" />
        </Field>
        <Field label="Date they left" htmlFor="cr-drop-date" hint="A month counts only if they were still in the program at its end.">
          <TextInput id="cr-drop-date" type="date" value={endedOn} min={enrollment.startedOn} max={todayEt()} onChange={(e) => setEndedOn(e.target.value)} data-testid="cr-drop-date" />
        </Field>
        <fieldset className="cr-fieldset">
          <legend>Also</legend>
          <div className="cr-effects">
            {box('creditsOff', 'Turn Dream Credits off', 'Turns credits off in every program they are in, so everything about credits disappears from their view. You still see it all.')}
            {box('forfeit', 'Forfeit their unused credits', 'Records their unused credits in every program as forfeited, as the policy asks when someone leaves Annex.')}
            {box('unassignCoach', 'Unassign their coach', 'Their past sessions keep their coach’s name.')}
            {box('removeFromOrgs', 'Remove them from all orgs', 'Their account and dreamer view stay: it becomes a personal account.')}
          </div>
        </fieldset>
        {error && <div className="callout callout-muted" role="alert"><IconInfo /><span>{error}</span></div>}
      </div>
    </Modal>
  );
}

/** Rejoin: a new enrollment, in the same program or another one. The program's 2,000-credit limit carries over. */
export function RejoinDialog({ enrollment, onClose, defaultCreditsOn }: { enrollment: EnrollmentView; onClose: () => void; defaultCreditsOn?: boolean }) {
  const rejoin = useRejoin();
  const programs = usePrograms();
  const { toast } = useToast();
  const [programId, setProgramId] = useState(enrollment.programId);
  const [startedOn, setStartedOn] = useState(todayEt());
  const [creditsOn, setCreditsOn] = useState(defaultCreditsOn ?? (enrollment.creditsOn || !!enrollment.creditsOnAt));
  const [fromMonth, setFromMonth] = useState(thisMonthEt());
  const [error, setError] = useState<string | null>(null);
  const program = programs.data?.find((p) => p.id === programId);
  const months = program?.months ?? [];
  useEffect(() => { if (months.length && !months.includes(fromMonth)) setFromMonth(months.find((m) => m >= thisMonthEt()) ?? months[months.length - 1]!); }, [months, fromMonth]);

  const save = () => {
    setError(null);
    rejoin.mutate({ id: enrollment.id, programId, startedOn, creditsOn, creditsFromMonth: creditsOn ? fromMonth : null }, {
      onSuccess: (e) => { toast(`${enrollment.name} rejoined ${e.programName}.${creditsOn ? ' Dream Credits are on.' : ''}`); onClose(); },
      onError: (e) => setError(errorMessage(e)),
    });
  };
  return (
    <Modal open onClose={onClose} title={`Rejoin ${enrollment.name.split(' ')[0]}`} footer={<><ModalCancel /><Button variant="primary" onClick={save} loading={rejoin.isPending} data-testid="cr-rejoin-save">Rejoin</Button></>}>
      <div className="stack" data-testid="cr-rejoin-dialog">
        <p className="muted small">This starts a new stretch in the program. Their earlier history stays as it is, and credits in the same program still count toward its 2,000 limit.</p>
        <Field label="Program" htmlFor="cr-rejoin-program">
          <select id="cr-rejoin-program" value={programId} onChange={(e) => setProgramId(Number(e.target.value))} data-testid="cr-rejoin-program">
            {(programs.data ?? [{ id: enrollment.programId, name: enrollment.programName }]).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
        <Field label="Date they rejoined" htmlFor="cr-rejoin-date">
          <TextInput id="cr-rejoin-date" type="date" value={startedOn} onChange={(e) => setStartedOn(e.target.value)} data-testid="cr-rejoin-date" />
        </Field>
        <label className="cr-effect">
          <input type="checkbox" checked={creditsOn} onChange={(e) => setCreditsOn(e.target.checked)} data-testid="cr-rejoin-credits" />
          <span><span className="cr-effect-label">Dream Credits on</span><span className="cr-effect-hint">Months count from the month you choose.</span></span>
        </label>
        {creditsOn && months.length > 0 && (
          <Field label="Count credits from" htmlFor="cr-rejoin-from">
            <select id="cr-rejoin-from" value={fromMonth} onChange={(e) => setFromMonth(e.target.value)} data-testid="cr-rejoin-from">
              {months.map((m, i) => <option key={m} value={m}>Month {i + 1}: {shortMonth(m)}</option>)}
            </select>
          </Field>
        )}
        {error && <div className="callout callout-muted" role="alert"><IconInfo /><span>{error}</span></div>}
      </div>
    </Modal>
  );
}

export function CompleteDialog({ enrollment, onClose }: { enrollment: EnrollmentView; onClose: () => void }) {
  const complete = useCompleteEnrollment();
  const { toast } = useToast();
  const [endedOn, setEndedOn] = useState(todayEt());
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal open onClose={onClose} title="Mark as completed" footer={<><ModalCancel /><Button variant="primary" loading={complete.isPending} data-testid="cr-complete-save"
      onClick={() => complete.mutate({ id: enrollment.id, endedOn }, { onSuccess: () => { toast(`${enrollment.name} completed ${enrollment.programName}. Congratulations to them!`); onClose(); }, onError: (e) => setError(errorMessage(e)) })}>Mark completed</Button></>}>
      <div className="stack" data-testid="cr-complete-dialog">
        <p className="muted small">{enrollment.name} finished <b>{enrollment.programName}</b>. Their credits stay usable until they expire, and the month they finish in still counts.</p>
        <Field label="Date they finished" htmlFor="cr-complete-date" error={error}>
          <TextInput id="cr-complete-date" type="date" value={endedOn} min={enrollment.startedOn} onChange={(e) => setEndedOn(e.target.value)} data-testid="cr-complete-date" />
        </Field>
      </div>
    </Modal>
  );
}

/**
 * From the All dreamers row menu, where only the person is known: loads their enrollments and opens Drop (on the
 * open one) or Rejoin (from the latest finished one). With more than one open program, the Director picks.
 */
export function EnrollmentActionForUser({ userId, action, onClose }: { userId: number; action: 'drop' | 'rejoin'; onClose: () => void }) {
  const person = useCreditPerson(userId);
  const [pick, setPick] = useState<number | null>(null);
  if (person.isPending) return <Modal open onClose={onClose} title={action === 'drop' ? 'Drop from program' : 'Rejoin program'}><p className="muted">Loading their programs…</p></Modal>;
  if (person.isError) return <Modal open onClose={onClose} title={action === 'drop' ? 'Drop from program' : 'Rejoin program'}><div className="callout callout-muted" role="alert"><IconInfo /><span>{errorMessage(person.error)}</span></div></Modal>;
  const rows = person.data.enrollments;
  const open = rows.filter((e) => e.status === 'enrolled');
  const candidates = action === 'drop' ? open : open.length ? [] : [...rows].sort((a, b) => (a.endedOn ?? a.startedOn).localeCompare(b.endedOn ?? b.startedOn) || a.id - b.id).slice(-1);
  const chosen = candidates.length === 1 ? candidates[0]! : candidates.find((e) => e.id === pick);
  if (chosen) return action === 'drop' ? <DropDialog enrollment={chosen} onClose={onClose} /> : <RejoinDialog enrollment={chosen} onClose={onClose} />;
  return (
    <Modal open onClose={onClose} title={action === 'drop' ? 'Drop from program' : 'Rejoin program'}>
      {candidates.length === 0 ? (
        <p className="muted" data-testid="cr-no-enrollment">{action === 'drop' ? `${person.data.person.name} isn't in a program right now.` : `${person.data.person.name} is already in ${open.map((e) => e.programName).join(' and ')}.`}</p>
      ) : (
        <div className="stack">
          <p className="muted small">{person.data.person.name} is in more than one program. Which one?</p>
          {candidates.map((e) => <Button key={e.id} variant="secondary" block onClick={() => setPick(e.id)}>{e.programName}</Button>)}
        </div>
      )}
    </Modal>
  );
}
