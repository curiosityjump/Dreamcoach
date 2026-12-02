import { useRef, useState, type FormEvent } from 'react';
import { Button, Field, Modal, ModalCancel, TextArea, TextInput } from '@/components/ui';
import { IconCheck, IconEye, IconEyeOff, IconRefresh } from '@/components/icons';
import { useToast } from '@/components/toast';
import { errorMessage } from '@/api/client';
import { VIEW_LABEL, usePeople } from '@/api/adminHooks';
import { copyText, generatePassword, loginUrl, useCreateAccount } from '@/api/adminAssistantHooks';
import type { OrgSummary, Person, Role } from '@shared/types';
import '@/styles/features/admin-assistant.css';

const VIEWS: Role[] = ['dreamer', 'coach', 'director', 'admin'];

/** People › Add account (Admin view only). After a generated password, a ready-to-send welcome message is shown once. */
export function AddAccountDialog({ orgs, onClose }: { orgs: OrgSummary[]; onClose: () => void }) {
  const create = useCreateAccount();
  const everyone = usePeople();
  const { toast } = useToast();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [generated, setGenerated] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [views, setViews] = useState<Role[]>(['dreamer']);
  const [orgIds, setOrgIds] = useState<number[]>([]);
  const [coachId, setCoachId] = useState<number | null>(null);
  const [done, setDone] = useState<{ person: Person; message: string | null } | null>(null);
  const coaches = (everyone.data ?? []).filter((x) => x.views.includes('coach') || x.views.includes('director'));
  const dirty = !done && !!(name || email || password);

  const toggleView = (v: Role) => setViews((cur) => (cur.includes(v) ? cur.filter((x) => x !== v) : VIEWS.filter((x) => cur.includes(x) || x === v)));
  const toggleOrg = (id: number) => setOrgIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  const makeOne = async () => {
    setGenerating(true);
    try { const r = await generatePassword(); setPassword(r.password); setGenerated(true); setShow(true); } catch (e) { toast(errorMessage(e), 'error'); } finally { setGenerating(false); }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const input = { name: name.trim(), email: email.trim(), password, views, orgIds, coachUserId: views.includes('dreamer') ? coachId : null };
    create.mutate(input, {
      onSuccess: (person) => {
        const first = person.name.split(' ')[0];
        const message = generated
          ? `Hi ${first},\n\nAn account on Dream Coach is ready for you.\n\nSign in here: ${loginUrl()}\nEmail: ${person.email}\nPassword: ${password}\n\nYou can change your password after you sign in.`
          : null;
        if (message) setDone({ person, message });
        else { toast(`${first}’s account is ready.`); onClose(); }
      },
      onError: (err) => toast(errorMessage(err), 'error'),
    });
  };

  if (done) return <Modal open onClose={onClose} title="Account ready"><WelcomeMessage person={done.person} message={done.message!} onClose={onClose} /></Modal>;
  return (
    <Modal open onClose={onClose} title="Add account" dirty={dirty && !create.isPending} discardTitle="Discard this new account?">
      <form onSubmit={submit} className="stack aa-add-form" data-testid="add-account-form">
        <Field label="Name" htmlFor="new-name"><TextInput id="new-name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} autoComplete="off" /></Field>
        <Field label="Email" htmlFor="new-email" hint="They sign in with this."><TextInput id="new-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required maxLength={200} autoComplete="off" /></Field>
        <Field label="Password" htmlFor="new-password" hint="At least 8 characters. You will give it to them yourself; they can change it after signing in.">
          <div className="aa-password">
            <TextInput id="new-password" type={show ? 'text' : 'password'} autoComplete="new-password" value={password} minLength={8} required
              onChange={(e) => { setPassword(e.target.value); setGenerated(false); }} data-testid="new-password" />
            <Button type="button" variant="ghost" onClick={() => setShow((s) => !s)} aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show}>{show ? <IconEyeOff /> : <IconEye />}</Button>
          </div>
          <Button type="button" variant="secondary" size="sm" onClick={makeOne} loading={generating} data-testid="new-generate" style={{ marginTop: 8 }}><IconRefresh /> Generate one</Button>
        </Field>
        <div className="field">
          <span className="field-label">Views enabled</span>
          <div className="row-wrap">
            {VIEWS.map((v) => (
              <label key={v} className="adm-check" data-testid={`new-view-${v}`}><input type="checkbox" checked={views.includes(v)} onChange={() => toggleView(v)} /> {VIEW_LABEL[v]} view</label>
            ))}
          </div>
          {!views.length && <div className="error" role="alert">Choose at least one view.</div>}
        </div>
        {orgs.length > 0 && (
          <div className="field">
            <span className="field-label">Orgs <span className="muted small">(optional)</span></span>
            <div className="row-wrap">{orgs.map((o) => (
              <label key={o.id} className="adm-check"><input type="checkbox" checked={orgIds.includes(o.id)} onChange={() => toggleOrg(o.id)} /> {o.name}</label>
            ))}</div>
          </div>
        )}
        {views.includes('dreamer') && (
          <Field label="Coach" htmlFor="new-coach" hint="Optional. Who this dreamer meets with.">
            <select id="new-coach" value={coachId ?? ''} onChange={(e) => setCoachId(e.target.value ? Number(e.target.value) : null)} data-testid="new-coach">
              <option value="">No coach yet</option>
              {coaches.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
        )}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <ModalCancel />
          <Button variant="primary" type="submit" loading={create.isPending} disabled={!views.length} data-testid="new-save">Add account</Button>
        </div>
      </form>
    </Modal>
  );
}

/** A message with a password in it, shown this once. One Copy button. */
export function WelcomeMessage({ person, message, onClose }: { person?: Person; message: string; onClose?: () => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [copied, setCopied] = useState(false);
  const copy = async () => { setCopied(await copyText(message, ref.current)); };
  return (
    <div className="stack" data-testid="welcome-message">
      {person && <p>{person.name}’s account is ready. Here is a message you can send them.</p>}
      <div className="callout callout-warn" role="note">This is the only time the password is shown. It is not stored anywhere you can see it again, so copy the message now.</div>
      <TextArea ref={ref} readOnly value={message} rows={Math.min(12, message.split('\n').length + 1)} aria-label="Message to send" className="aa-message" data-testid="welcome-text" onFocus={(e) => e.currentTarget.select()} />
      <div className="row" style={{ justifyContent: 'flex-end', flexWrap: 'wrap' }}>
        <span className="muted small" role="status" aria-live="polite">{copied ? 'Copied.' : ''}</span>
        {onClose && <Button variant="secondary" onClick={onClose}>Done</Button>}
        <Button variant="primary" onClick={copy} data-testid="welcome-copy">{copied ? <><IconCheck /> Copied</> : 'Copy message'}</Button>
      </div>
    </div>
  );
}
