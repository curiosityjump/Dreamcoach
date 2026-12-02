import { useMemo, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Avatar, Button, Card, Chip, EmptyState, Field, LoadingPage, Modal, ModalCancel, PageHeader, TextInput } from '@/components/ui';
import { IconEdit, IconSearch } from '@/components/icons';
import { useToast } from '@/components/toast';
import { errorMessage } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import { VIEW_LABEL, useOrgs, usePeople, useUpdatePerson } from '@/api/adminHooks';
import { fmtDate } from '@/lib/format';
import type { OrgSummary, Person, Role } from '@shared/types';

const VIEWS: Role[] = ['dreamer', 'coach', 'director'];

/** /director/people — everyone, the views enabled for them, and the orgs they belong to. */
export function PeoplePage() {
  const [params, setParams] = useSearchParams();
  const orgId = params.get('org') ? Number(params.get('org')) : null;
  const orgs = useOrgs();
  const people = usePeople(orgId);
  const [search, setSearch] = useState('');
  const [view, setView] = useState<Role | ''>('');
  const [editing, setEditing] = useState<Person | null>(null);
  const shown = useMemo(() => {
    const s = search.trim().toLowerCase();
    return (people.data ?? []).filter((p) => (!view || p.views.includes(view)) && (!s || p.name.toLowerCase().includes(s) || p.email.toLowerCase().includes(s)));
  }, [people.data, search, view]);
  if (people.isLoading || orgs.isLoading) return <LoadingPage />;
  return (
    <div className="page" data-testid="people-page">
      <PageHeader eyebrow="Director" title="People" lead="Everyone with an account. Turn views on or off for anyone, and choose the orgs they belong to." />
      <Card pad="sm" className="adm-toolbar">
        <label className="adm-search"><IconSearch /><input type="search" placeholder="Search by name or email" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search people" data-testid="people-search" /></label>
        <select value={orgId ?? ''} onChange={(e) => setParams(e.target.value ? { org: e.target.value } : {})} aria-label="Org" data-testid="people-org-filter">
          <option value="">All orgs</option>
          {(orgs.data ?? []).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select>
        <select value={view} onChange={(e) => setView(e.target.value as Role | '')} aria-label="View">
          <option value="">Any view</option>
          {VIEWS.map((v) => <option key={v} value={v}>{VIEW_LABEL[v]} view</option>)}
        </select>
        <span className="muted small" role="status">Showing {shown.length} of {people.data?.length ?? 0}</span>
      </Card>
      <Card pad={false} style={{ marginTop: 12 }}>
        {!shown.length ? <EmptyState title="Nobody matches">Try a different search or filter. New people join through an org’s invite link.</EmptyState> : (
          <div className="table-wrap adm-stack-pad"><table className="table table-stack">
            <thead><tr><th>Person</th><th>Views</th><th>Orgs</th><th>Coach</th><th>Joined</th><th><span className="sr-only">Edit</span></th></tr></thead>
            <tbody>{shown.map((p) => (
              <tr key={p.id} data-testid="person-row">
                <td className="stack-title"><div className="row" style={{ minWidth: 0 }}><Avatar initials={p.initials} size="sm" /><div style={{ minWidth: 0 }}>{p.dreamerId ? <Link to={`/dreamers/${p.dreamerId}`} className="hit"><b>{p.name}</b></Link> : <b>{p.name}</b>}<div className="muted small" style={{ fontWeight: 400, overflowWrap: 'anywhere' }}>{p.email}</div></div></div></td>
                <td data-label="Views"><div className="row-wrap">{p.views.map((v) => <Chip key={v} className={v === p.landingView && p.views.length > 1 ? 'chip-session' : ''} title={v === p.landingView && p.views.length > 1 ? 'Lands here when signing in' : undefined}>{VIEW_LABEL[v]}{v === p.landingView && p.views.length > 1 && <span className="sr-only"> (lands here)</span>}</Chip>)}</div></td>
                <td data-label="Orgs">{p.orgs.length ? <div className="row-wrap">{p.orgs.map((o) => <Link key={o.id} to={`/director/orgs/${o.id}`} className="chip chip-muted">{o.name}</Link>)}</div> : <span className="muted">None</span>}</td>
                <td data-label="Coach">{p.coachName ?? <span className="muted">{p.views.includes('dreamer') ? 'No coach yet' : '—'}</span>}</td>
                <td data-label="Joined" className="muted">{fmtDate(p.createdAt)}</td>
                <td className="stack-actions"><Button size="sm" variant="secondary" onClick={() => setEditing(p)} aria-label={`Edit ${p.name}`} data-testid="person-edit"><IconEdit /> Edit</Button></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
      {editing && <PersonDialog person={editing} orgs={orgs.data ?? []} onClose={() => setEditing(null)} />}
    </div>
  );
}

function PersonDialog({ person, orgs, onClose }: { person: Person; orgs: OrgSummary[]; onClose: () => void }) {
  const update = useUpdatePerson();
  const { auth } = useAuth();
  const { toast } = useToast();
  const [name, setName] = useState(person.name);
  const [views, setViews] = useState<Role[]>(person.views);
  const [landing, setLanding] = useState<Role>(person.landingView);
  const [orgIds, setOrgIds] = useState<number[]>(person.orgs.map((o) => o.id));
  const [password, setPassword] = useState('');
  const isMe = auth?.user.id === person.id;
  const dirty = name !== person.name || !!password || landing !== person.landingView || views.join() !== person.views.join() || [...orgIds].sort().join() !== person.orgs.map((o) => o.id).sort().join();
  const toggleView = (v: Role) => setViews((cur) => { const next = cur.includes(v) ? cur.filter((x) => x !== v) : VIEWS.filter((x) => cur.includes(x) || x === v); if (!next.includes(landing) && next[0]) setLanding(next[0]); return next; });
  const toggleOrg = (id: number) => setOrgIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    update.mutate({ id: person.id, name, views, landingView: landing, orgIds, ...(password ? { password } : {}) }, {
      onSuccess: () => { toast(`${name.split(' ')[0]} updated.`); onClose(); },
      onError: (err) => toast(errorMessage(err), 'error'),
    });
  };
  return (
    <Modal open onClose={onClose} title={`Edit ${person.name}`} dirty={dirty && !update.isPending} discardTitle="Discard your changes?">
      <form onSubmit={submit} className="stack" data-testid="person-form">
        <Field label="Name" htmlFor="person-name"><TextInput id="person-name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} /></Field>
        <div className="field">
          <span className="field-label">Views enabled</span>
          <div className="row-wrap">
            {VIEWS.map((v) => (
              <label key={v} className="adm-check" data-testid={`person-view-${v}`}>
                <input type="checkbox" checked={views.includes(v)} disabled={isMe && v === 'director'} onChange={() => toggleView(v)} /> {VIEW_LABEL[v]} view
              </label>
            ))}
          </div>
          {!views.length && <div className="error" role="alert">Choose at least one view to save.</div>}
          <div className="hint">Dreamer: their own dreams, actions and journal. Coach: a caseload and live sessions. Director: everything, including this page.</div>
        </div>
        {views.length > 1 && (
          <Field label="Lands in" htmlFor="person-landing" hint="The view they see first when they sign in. They can switch from their account menu.">
            <select id="person-landing" value={landing} onChange={(e) => setLanding(e.target.value as Role)}>{views.map((v) => <option key={v} value={v}>{VIEW_LABEL[v]} view</option>)}</select>
          </Field>
        )}
        <div className="field">
          <span className="field-label">Orgs</span>
          {orgs.length ? <div className="row-wrap">{orgs.map((o) => (
            <label key={o.id} className="adm-check"><input type="checkbox" checked={orgIds.includes(o.id)} onChange={() => toggleOrg(o.id)} /> {o.name}</label>
          ))}</div> : <span className="muted small">No orgs yet.</span>}
        </div>
        <Field label="Set a new password" htmlFor="person-password" hint="Optional, for when someone is locked out. It signs them out everywhere, and you will need to tell them the new password yourself. At least 8 characters.">
          <TextInput id="person-password" type="text" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} minLength={8} />
        </Field>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <ModalCancel />
          <Button variant="primary" type="submit" loading={update.isPending} disabled={!views.length} data-testid="person-save">Save</Button>
        </div>
      </form>
    </Modal>
  );
}
