import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Button, Field, Modal, ModalCancel, TextArea, TextInput } from '@/components/ui';
import { IconCheck, IconRefresh } from '@/components/icons';
import { useToast } from '@/components/toast';
import { errorMessage } from '@/api/client';
import { VIEW_LABEL, useCreateDummies, useDummyDefaults, usePeople } from '@/api/adminHooks';
import { copyText, loginUrl } from '@/api/adminAssistantHooks';
import type { CreatedDummy, OrgSummary, Role } from '@shared/types';

/**
 * People › Add dummy account (owner decision #188): everything is filled in and nothing is required. The server makes
 * up the sign-in (a reserved address that can never receive mail, and a password) and returns it this once.
 */
export function AddDummyDialog({ orgs, onClose }: { orgs: OrgSummary[]; onClose: () => void }) {
  const defaults = useDummyDefaults();
  const everyone = usePeople();
  const create = useCreateDummies();
  const { toast } = useToast();
  const [countText, setCountText] = useState('1');
  const count = countText.trim() === '' ? NaN : Number(countText);
  const [name, setName] = useState('');
  const [view, setView] = useState<Role>('dreamer');
  const [coachId, setCoachId] = useState<number | null>(null);
  const [orgIds, setOrgIds] = useState<number[]>([]);
  const [ready, setReady] = useState(false);
  const [done, setDone] = useState<CreatedDummy[] | null>(null);
  useEffect(() => {
    if (!defaults.data || ready) return;
    setName(defaults.data.name); setCoachId(defaults.data.coachUserId); setOrgIds(defaults.data.orgIds); setReady(true);
  }, [defaults.data, ready]);
  const coaches = (everyone.data ?? []).filter((x) => x.views.includes('coach') || x.views.includes('director'));
  const toggleOrg = (id: number) => setOrgIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  const many = count > 1;
  const validCount = Number.isInteger(count) && count >= 1 && count <= 20;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate({ count, ...(many ? {} : { name: name.trim() || undefined }), views: [view], coachUserId: view === 'dreamer' ? coachId : null, orgIds }, {
      onSuccess: (r) => setDone(r.accounts),
      onError: (err) => toast(errorMessage(err), 'error'),
    });
  };

  if (done) return <Modal open onClose={onClose} title={done.length === 1 ? 'Dummy account ready' : `${done.length} dummy accounts ready`}><DummySignIns accounts={done} onClose={onClose} /></Modal>;
  return (
    <Modal open onClose={onClose} title="Add dummy account">
      <form onSubmit={submit} className="stack aa-add-form" data-testid="dummy-form">
        <p className="muted small" style={{ margin: 0 }}>A made-up person to practise with. They work like anyone else on their own pages, are tagged Dummy, and are left out of every figure, Dream Credits and survey sends. Nothing here is required.</p>
        <Field label="How many" htmlFor="dummy-count" hint="Up to 20 at a time. Each gets its own made-up name." error={!validCount ? 'Choose a number from 1 to 20.' : undefined}>
          <TextInput id="dummy-count" type="number" inputMode="numeric" min={1} max={20} value={countText} onChange={(e) => setCountText(e.target.value)} style={{ maxWidth: 120 }} data-testid="dummy-count" />
        </Field>
        {!many && (
          <Field label="Name" htmlFor="dummy-name">
            <div className="aa-password">
              <TextInput id="dummy-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} autoComplete="off" placeholder={defaults.isLoading ? 'Making one up…' : 'A made-up name'} data-testid="dummy-name" />
              <Button type="button" variant="ghost" onClick={() => { setReady(false); void defaults.refetch(); }} aria-label="Another name" title="Another name" data-testid="dummy-rename"><IconRefresh /></Button>
            </div>
          </Field>
        )}
        <div className="field">
          <span className="field-label" id="dummy-view-label">View</span>
          <div className="row-wrap" role="radiogroup" aria-labelledby="dummy-view-label">
            {(defaults.data?.views ?? ['dreamer', 'coach']).map((v) => (
              <label key={v} className="adm-check" data-testid={`dummy-view-${v}`}><input type="radio" name="dummy-view" checked={view === v} onChange={() => setView(v)} /> {VIEW_LABEL[v]}</label>
            ))}
          </div>
        </div>
        {view === 'dreamer' && (
          <Field label="Coach" htmlFor="dummy-coach">
            <select id="dummy-coach" value={coachId ?? ''} onChange={(e) => setCoachId(e.target.value ? Number(e.target.value) : null)} data-testid="dummy-coach">
              <option value="">No coach yet</option>
              {coaches.map((c) => <option key={c.id} value={c.id}>{c.name}{c.isDummy ? ' (dummy)' : ''}</option>)}
            </select>
          </Field>
        )}
        {orgs.length > 0 && (
          <div className="field">
            <span className="field-label">Orgs</span>
            <div className="row-wrap">{orgs.map((o) => (
              <label key={o.id} className="adm-check"><input type="checkbox" checked={orgIds.includes(o.id)} onChange={() => toggleOrg(o.id)} /> {o.name}</label>
            ))}</div>
          </div>
        )}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <ModalCancel />
          <Button variant="primary" type="submit" loading={create.isPending} disabled={!validCount || defaults.isLoading} data-testid="dummy-create">{many ? `Add ${count}` : 'Create'}</Button>
        </div>
      </form>
    </Modal>
  );
}

/** The sign-in of each dummy just made, shown this once, with Copy buttons. */
function DummySignIns({ accounts, onClose }: { accounts: CreatedDummy[]; onClose: () => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [copied, setCopied] = useState(false);
  const all = [`Sign in at ${loginUrl()}`, ...accounts.map((a) => `${a.person.name}\nEmail: ${a.email}\nPassword: ${a.password}`)].join('\n\n');
  return (
    <div className="stack" data-testid="dummy-done">
      <div className="callout callout-warn" role="note">This is the only time {accounts.length === 1 ? 'this password is' : 'these passwords are'} shown. Copy {accounts.length === 1 ? 'it' : 'them'} now to sign in as {accounts.length === 1 ? 'this dummy' : 'these dummies'} later.</div>
      <ul className="dummy-list" data-testid="dummy-signins">
        {accounts.map((a) => <DummySignIn key={a.person.id} a={a} />)}
      </ul>
      {accounts.length > 1 && <TextArea ref={ref} readOnly value={all} rows={4} aria-label="Every sign-in" className="aa-message" onFocus={(e) => e.currentTarget.select()} />}
      <div className="row" style={{ justifyContent: 'flex-end', flexWrap: 'wrap' }}>
        <span className="muted small" role="status" aria-live="polite">{copied ? 'Copied.' : ''}</span>
        {accounts.length > 1 && <Button variant="secondary" onClick={async () => setCopied(await copyText(all, ref.current))} data-testid="dummy-copy-all">{copied ? <><IconCheck /> Copied</> : 'Copy all'}</Button>}
        <Button variant="primary" onClick={onClose} data-testid="dummy-done-close">Done</Button>
      </div>
    </div>
  );
}

function DummySignIn({ a }: { a: CreatedDummy }) {
  const [copied, setCopied] = useState<'email' | 'password' | null>(null);
  const copy = async (what: 'email' | 'password') => { if (await copyText(what === 'email' ? a.email : a.password, null)) setCopied(what); };
  return (
    <li className="dummy-signin" data-testid="dummy-signin">
      <b>{a.person.name}</b>
      <div className="dummy-signin-row"><span className="muted small">Email</span><code data-testid="dummy-email">{a.email}</code><Button size="sm" variant="ghost" onClick={() => copy('email')} aria-label={`Copy ${a.person.name}’s email`}>{copied === 'email' ? <><IconCheck /> Copied</> : 'Copy'}</Button></div>
      <div className="dummy-signin-row"><span className="muted small">Password</span><code data-testid="dummy-password">{a.password}</code><Button size="sm" variant="ghost" onClick={() => copy('password')} aria-label={`Copy ${a.person.name}’s password`}>{copied === 'password' ? <><IconCheck /> Copied</> : 'Copy'}</Button></div>
    </li>
  );
}
