import { useMemo, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Avatar, Button, Card, Chip, ConfirmDialog, EmptyState, Field, LoadingPage, Modal, ModalCancel, PageHeader, TextInput } from '@/components/ui';
import { IconEdit, IconPlus, IconSearch, IconTrash } from '@/components/icons';
import { useToast } from '@/components/toast';
import { errorMessage } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import { VIEW_LABEL, signInAsDummy, useDeleteAllDummies, useDeleteDummy, useOrgs, usePeople, useUpdatePerson } from '@/api/adminHooks';
import { fmtDate } from '@/lib/format';
import type { OrgSummary, Person, Role } from '@shared/types';
import { AdminOnly, useAdminAccess, type AdminAccess } from './access';
import { AddAccountDialog } from './AddAccountDialog';
import { AddDummyDialog } from './AddDummyDialog';
import { DummyTag } from '@/features/shared/DummyTag';
import { AssistantLink } from './AssistantLink';

const VIEWS: Role[] = ['dreamer', 'coach', 'director', 'admin'];
/** The views only an Admin grants or removes. */
const ADMIN_GRANTED: Role[] = ['director', 'admin'];

/** /admin/people and /director/people — everyone, the views enabled for them, their orgs and coach. The Director view changes less (see access.tsx). */
export function PeoplePage() {
  const [params, setParams] = useSearchParams();
  const orgId = params.get('org') ? Number(params.get('org')) : null;
  const orgs = useOrgs();
  const people = usePeople(orgId);
  const [search, setSearch] = useState('');
  const [view, setView] = useState<Role | ''>('');
  const [editing, setEditing] = useState<Person | null>(null);
  const [adding, setAdding] = useState(false);
  const [addingDummy, setAddingDummy] = useState(false);
  const [deleting, setDeleting] = useState<Person | null>(null);
  const [deletingAll, setDeletingAll] = useState(false);
  const [signingInAs, setSigningInAs] = useState<Person | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const deleteOne = useDeleteDummy();
  const deleteAll = useDeleteAllDummies();
  const { toast } = useToast();
  const access = useAdminAccess();
  const dummies = (people.data ?? []).filter((p) => p.isDummy);
  const shown = useMemo(() => {
    const s = search.trim().toLowerCase();
    return (people.data ?? []).filter((p) => (!view || p.views.includes(view)) && (!s || p.name.toLowerCase().includes(s) || p.email.toLowerCase().includes(s)));
  }, [people.data, search, view]);
  if (people.isLoading || orgs.isLoading) return <LoadingPage />;
  return (
    <div className="page" data-testid="people-page">
      <PageHeader eyebrow={access.eyebrow} title="People" lead={access.isAdmin
        ? 'Everyone with an account. Turn any view on or off, choose orgs and coaches, and set a new password for someone who is locked out.'
        : 'Everyone with an account. Turn the Coach and Dreamer views on or off, choose orgs, and assign dreamers to coaches.'}
        actions={<>
          {access.isAdmin && <AssistantLink />}
          <Button variant="secondary" onClick={() => setAddingDummy(true)} data-testid="people-add-dummy"><IconPlus /> Add dummy account</Button>
          {access.isAdmin && <Button variant="primary" onClick={() => setAdding(true)} data-testid="people-add"><IconPlus /> Add account</Button>}
        </>} />
      {!access.isAdmin && <AdminOnly what="grant or remove the Director and Admin views, or reset a password" access={access} testid="people-admin-only" />}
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
      {dummies.length > 0 && !orgId && (
        <div className="adm-dummy-bar" data-testid="people-dummy-bar">
          <span className="muted small">{dummies.length === 1 ? '1 dummy account' : `${dummies.length} dummy accounts`}, left out of every figure.</span>
          <Button size="sm" variant="ghost" onClick={() => setDeletingAll(true)} data-testid="people-delete-all-dummies"><IconTrash /> Delete all dummy accounts</Button>
        </div>
      )}
      <Card pad={false} style={{ marginTop: 12 }}>
        {!shown.length ? <EmptyState title="Nobody matches">Try a different search or filter. New people join through an org’s invite link.</EmptyState> : (
          <div className="table-wrap adm-stack-pad"><table className="table table-stack">
            <thead><tr><th>Person</th><th>Views</th><th>Orgs</th><th>Coach</th><th>Joined</th><th><span className="sr-only">Edit</span></th></tr></thead>
            <tbody>{shown.map((p) => (
              <tr key={p.id} data-testid="person-row">
                <td className="stack-title"><div className="row" style={{ minWidth: 0 }}><Avatar initials={p.initials} size="sm" /><div style={{ minWidth: 0 }}>{p.dreamerId && !access.isAdmin ? <Link to={`/dreamers/${p.dreamerId}`} className="hit"><b>{p.name}</b></Link> : <b>{p.name}</b>}{p.isDummy && <> <DummyTag /></>}<div className="muted small" style={{ fontWeight: 400, overflowWrap: 'anywhere' }}>{p.email}</div></div></div></td>
                <td data-label="Views"><div className="row-wrap">{p.views.map((v) => <Chip key={v} className={v === p.landingView && p.views.length > 1 ? 'chip-session' : ''} title={v === p.landingView && p.views.length > 1 ? 'Lands here when signing in' : undefined}>{VIEW_LABEL[v]}{v === p.landingView && p.views.length > 1 && <span className="sr-only"> (lands here)</span>}</Chip>)}</div></td>
                <td data-label="Orgs">{p.orgs.length ? <div className="row-wrap">{p.orgs.map((o) => <Link key={o.id} to={`${access.base}/orgs/${o.id}`} className="chip chip-muted">{o.name}</Link>)}</div> : <span className="muted">None</span>}</td>
                <td data-label="Coach">{p.coachName ?? <span className="muted">{p.views.includes('dreamer') ? 'No coach yet' : '—'}</span>}</td>
                <td data-label="Joined" className="muted">{fmtDate(p.createdAt)}</td>
                <td className="stack-actions"><div className="row-wrap adm-row-actions">
                  <Button size="sm" variant="secondary" onClick={() => setEditing(p)} aria-label={`Edit ${p.name}`} data-testid="person-edit"><IconEdit /> Edit</Button>
                  {p.isDummy && p.views.length === 1 && p.views[0] === 'dreamer' && <Button size="sm" variant="ghost" onClick={() => setSigningInAs(p)} aria-label={`Sign in as ${p.name}`} data-testid="person-sign-in-as">Sign in as</Button>}
                  {p.isDummy && <Button size="sm" variant="ghost" onClick={() => setDeleting(p)} aria-label={`Delete ${p.name}`} data-testid="person-delete-dummy"><IconTrash /> Delete</Button>}
                </div></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
      {adding && <AddAccountDialog orgs={(orgs.data ?? []).filter((o) => !o.archivedAt)} onClose={() => setAdding(false)} />}
      {addingDummy && <AddDummyDialog orgs={(orgs.data ?? []).filter((o) => !o.archivedAt)} onClose={() => setAddingDummy(false)} />}
      <ConfirmDialog open={!!deleting} onClose={() => setDeleting(null)} danger confirmLabel="Delete dummy account" loading={deleteOne.isPending}
        title={`Delete ${deleting?.name ?? 'this dummy account'}?`}
        body="This removes the dummy account and everything that is theirs: dreams, sessions, intention items, journal entries and ratings. It cannot be undone. Real accounts are never deleted this way."
        onConfirm={() => deleting && deleteOne.mutate(deleting.id, {
          onSuccess: () => { toast(`${deleting.name} deleted.`); setDeleting(null); },
          onError: (err) => { toast(errorMessage(err), 'error'); setDeleting(null); },
        })} />
      <ConfirmDialog open={deletingAll} onClose={() => setDeletingAll(false)} danger confirmLabel="Delete all dummy accounts" loading={deleteAll.isPending}
        title={`Delete all ${dummies.length} dummy accounts?`}
        body="Each one goes with everything that is theirs. A dummy still named on a real person’s records, such as a session they ran or a real dreamer they coach, is kept and listed. Real accounts are never deleted this way."
        onConfirm={() => deleteAll.mutate(undefined, {
          onSuccess: (r) => {
            setDeletingAll(false);
            toast(r.kept.length ? `${r.deleted} deleted. Kept ${r.kept.length}: ${r.kept.map((k) => k.reason).join(' ')}` : `${r.deleted === 1 ? '1 dummy account' : `${r.deleted} dummy accounts`} deleted.`, r.kept.length ? 'info' : undefined);
          },
          onError: (err) => { toast(errorMessage(err), 'error'); setDeletingAll(false); },
        })} />
      <ConfirmDialog open={!!signingInAs} onClose={() => setSigningInAs(null)} confirmLabel={`Sign in as ${signingInAs?.name.split(' ')[0] ?? 'them'}`} loading={signingIn}
        title={`Sign in as ${signingInAs?.name ?? 'this dummy'}?`}
        body="This browser signs out of your account and opens the app as this dummy dreamer, so you can see the dreamer side. Sign out from their account menu and sign in again as yourself when you are done."
        onConfirm={async () => {
          if (!signingInAs) return;
          setSigningIn(true);
          try { await signInAsDummy(signingInAs.id); window.location.assign('/'); } catch (err) { toast(errorMessage(err), 'error'); setSigningIn(false); setSigningInAs(null); }
        }} />
      {editing && <PersonDialog person={editing} orgs={orgs.data ?? []} access={access} onClose={() => setEditing(null)} />}
    </div>
  );
}

function PersonDialog({ person, orgs, access, onClose }: { person: Person; orgs: OrgSummary[]; access: AdminAccess; onClose: () => void }) {
  const update = useUpdatePerson();
  const everyone = usePeople();
  const { auth } = useAuth();
  const { toast } = useToast();
  const [name, setName] = useState(person.name);
  const [views, setViews] = useState<Role[]>(person.views);
  const [landing, setLanding] = useState<Role>(person.landingView);
  const [orgIds, setOrgIds] = useState<number[]>(person.orgs.map((o) => o.id));
  const [coachId, setCoachId] = useState<number | null>(person.coachUserId ?? null);
  const [password, setPassword] = useState('');
  const isMe = auth?.user.id === person.id;
  // Admin is reached from the account menu; it is where someone lands only when it is their one view.
  const landable = views.filter((v) => v !== 'admin');
  const coaches = (everyone.data ?? []).filter((x) => x.id !== person.id && (x.views.includes('coach') || x.views.includes('director')));
  const coachChanged = coachId !== (person.coachUserId ?? null);
  const dirty = name !== person.name || !!password || landing !== person.landingView || coachChanged || views.join() !== person.views.join() || [...orgIds].sort().join() !== person.orgs.map((o) => o.id).sort().join();
  const locked = (v: Role) => (!access.isAdmin && ADMIN_GRANTED.includes(v)) || (isMe && v === 'director');
  const toggleView = (v: Role) => setViews((cur) => {
    const next = cur.includes(v) ? cur.filter((x) => x !== v) : VIEWS.filter((x) => cur.includes(x) || x === v);
    if (!next.includes(landing) || landing === 'admin') { const first = next.find((x) => x !== 'admin') ?? next[0]; if (first) setLanding(first); }
    return next;
  });
  const toggleOrg = (id: number) => setOrgIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    update.mutate({
      id: person.id, name, views, orgIds,
      ...(landing !== 'admin' && views.includes(landing) ? { landingView: landing } : {}),
      ...(views.includes('dreamer') && coachChanged ? { coachUserId: coachId } : {}),
      ...(access.isAdmin && password ? { password } : {}),
    }, {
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
                <input type="checkbox" checked={views.includes(v)} disabled={locked(v)} onChange={() => toggleView(v)} /> {VIEW_LABEL[v]} view
              </label>
            ))}
          </div>
          {!views.length && <div className="error" role="alert">Choose at least one view to save.</div>}
          {!access.isAdmin && <AdminOnly what="grant or remove the Director and Admin views" access={access} testid="person-views-admin-only" />}
          <div className="hint">Dreamer: their own dreams, intention items and journal. Coach: their dreamers and live sessions. Director: the program, with team metrics, every dreamer’s shared entries, surveys, groups and KPIs. Admin: the platform, with orgs, accounts and data, and nothing dreamers wrote.</div>
        </div>
        {landable.length > 1 && (
          <Field label="Lands in" htmlFor="person-landing" hint={`The view they see first when they sign in. They can switch from their account menu${views.includes('admin') ? ', which is also where the Admin view is' : ''}.`}>
            <select id="person-landing" value={landing} onChange={(e) => setLanding(e.target.value as Role)}>{landable.map((v) => <option key={v} value={v}>{VIEW_LABEL[v]} view</option>)}</select>
          </Field>
        )}
        {views.includes('dreamer') && (
          <Field label="Coach" htmlFor="person-coach" hint="Who this dreamer meets with. Changing it moves them to the new coach straight away.">
            <select id="person-coach" value={coachId ?? ''} onChange={(e) => setCoachId(e.target.value ? Number(e.target.value) : null)} data-testid="person-coach">
              <option value="">No coach yet</option>
              {coaches.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
        )}
        <div className="field">
          <span className="field-label">Orgs</span>
          {orgs.length ? <div className="row-wrap">{orgs.map((o) => (
            <label key={o.id} className="adm-check"><input type="checkbox" checked={orgIds.includes(o.id)} onChange={() => toggleOrg(o.id)} /> {o.name}</label>
          ))}</div> : <span className="muted small">No orgs yet.</span>}
        </div>
        {access.isAdmin ? (
          <Field label="Set a new password" htmlFor="person-password" hint="Optional, for when someone is locked out. It signs them out everywhere, and you will need to tell them the new password yourself. At least 8 characters.">
            <TextInput id="person-password" type="text" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} minLength={8} data-testid="person-password" />
          </Field>
        ) : (
          <div className="field">
            <span className="field-label">Password</span>
            <AdminOnly what="set a new password for someone" access={access} testid="person-password-admin-only" />
          </div>
        )}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <ModalCancel />
          <Button variant="primary" type="submit" loading={update.isPending} disabled={!views.length} data-testid="person-save">Save</Button>
        </div>
      </form>
    </Modal>
  );
}
