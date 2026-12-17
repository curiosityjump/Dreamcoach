import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Button, Card, CardHead, Chip, ConfirmDialog, EmptyState, Field, LoadingPage, Modal, ModalCancel, PageHeader, TextInput } from '@/components/ui';
import { IconArchive, IconArrowLeft, IconEdit, IconPlus, IconRefresh, IconTrash, IconUsers } from '@/components/icons';
import { useToast } from '@/components/toast';
import { errorMessage } from '@/api/client';
import { VIEW_LABEL, inviteUrl, useCreateLink, useCreateOrg, useDeleteLink, useInviteLinks, useOrgs, usePeople, useUpdateLink, useUpdateOrg, type LinkBody } from '@/api/adminHooks';
import { fmtDate, plural } from '@/lib/format';
import type { InviteLink, OrgSummary, Role } from '@shared/types';
import { AdminOnly, useAdminAccess, type AdminAccess } from './access';
import { AssistantLink } from './AssistantLink';
import { DataPageSwitch } from '@/features/shared/DummyData';
import { DummyTag } from '@/features/shared/DummyTag';

const BLOCKED: Record<NonNullable<InviteLink['blockedReason']>, string> = { inactive: 'Paused', expired: 'Expired', used_up: 'All uses taken', org_archived: 'Org archived' };

/** /admin/orgs and /director/orgs — every org, and (with :orgId) one org's people and invite links. Only the Admin view creates, renames or archives. */
export function OrgsPage() {
  const { orgId } = useParams();
  return orgId ? <OrgDetail orgId={Number(orgId)} /> : <OrgList />;
}

function OrgList() {
  const orgs = useOrgs();
  const create = useCreateOrg();
  const nav = useNavigate();
  const { toast } = useToast();
  const [name, setName] = useState('');
  const [adding, setAdding] = useState(false);
  const access = useAdminAccess();
  if (orgs.isLoading) return <LoadingPage />;
  const list = orgs.data ?? [];
  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate({ name }, {
      onSuccess: (o) => { toast(`${o.name} created.`); setName(''); setAdding(false); nav(`${access.base}/orgs/${o.id}`); },
      onError: (err) => toast(errorMessage(err), 'error'),
    });
  };
  return (
    <div className="page" data-testid="orgs-page">
      <PageHeader eyebrow={access.eyebrow} title="Orgs" lead="The communities and teams people belong to. Each org has its own invite links; dreamers only ever see their own org."
        actions={<>{access.isAdmin && <AssistantLink />}<Button variant="primary" onClick={() => setAdding(true)} disabled={!access.isAdmin} data-testid="org-add"><IconPlus /> New org</Button></>} />
      {!access.isAdmin && <AdminOnly what="create, rename or archive orgs" access={access} testid="orgs-admin-only" />}
      <div style={{ marginBottom: 12 }}><DataPageSwitch /></div>
      {!list.length ? (
        <Card><EmptyState icon={<IconUsers />} title="No orgs yet" action={access.isAdmin ? <Button variant="primary" onClick={() => setAdding(true)}>Create the first org</Button> : undefined}>{access.isAdmin ? 'Create an org for each community or team, then share its invite link.' : 'An Admin creates an org for each community or team. Its invite links appear here.'}</EmptyState></Card>
      ) : (
        <div className="grid grid-3">
          {list.map((o) => (
            <Link key={o.id} to={`${access.base}/orgs/${o.id}`} className="card card-pad card-link adm-org" data-testid="org-card">
              <div className="row-wrap" style={{ justifyContent: 'space-between' }}><h2 className="sva-h">{o.name}</h2>{o.archivedAt && <Chip className="chip-muted">Archived</Chip>}</div>
              <div className="adm-org-stats">
                <span><b className="tnum">{o.dreamers}</b> {o.dreamers === 1 ? 'dreamer' : 'dreamers'}</span>
                <span><b className="tnum">{o.coaches}</b> {o.coaches === 1 ? 'coach' : 'coaches'}</span>
                <span><b className="tnum">{o.activeLinks}</b> active {o.activeLinks === 1 ? 'link' : 'links'}</span>
              </div>
              <div className="muted small">Created {fmtDate(o.createdAt)}</div>
            </Link>
          ))}
        </div>
      )}
      <Modal open={adding} onClose={() => setAdding(false)} title="New org" dirty={!!name.trim() && !create.isPending} discardTitle="Discard this org?">
        <form onSubmit={submit} className="stack">
          <Field label="Name" htmlFor="org-name" hint="For example, the name of a community: Union at 16th.">
            <TextInput id="org-name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} data-testid="org-name-input" />
          </Field>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <ModalCancel />
            <Button variant="primary" type="submit" loading={create.isPending} disabled={!name.trim()} data-testid="org-create">Create org</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

function OrgDetail({ orgId }: { orgId: number }) {
  const orgs = useOrgs();
  const links = useInviteLinks(orgId);
  const people = usePeople(orgId);
  const updateOrg = useUpdateOrg();
  const { toast } = useToast();
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<InviteLink | 'new' | null>(null);
  const access = useAdminAccess();
  if (orgs.isLoading) return <LoadingPage />;
  const org = orgs.data?.find((o) => o.id === orgId);
  if (!org) return <div className="page page-narrow"><EmptyState title="We couldn’t find that org" action={<Link to={`${access.base}/orgs`} className="btn">All orgs</Link>} /></div>;
  const fail = (err: unknown) => toast(errorMessage(err), 'error');
  // Archiving switches every invite link off, so it comes with a way straight back.
  const archive = (on: boolean, undo = true) => updateOrg.mutate({ id: org.id, archived: on }, {
    onSuccess: () => toast(on ? 'Org archived. Its invite links stop working until it is restored.' : 'Org restored.', on ? 'info' : 'success', on && undo ? { action: { label: 'Undo', onClick: () => archive(false, false) } } : undefined),
    onError: fail,
  });
  return (
    <div className="page" data-testid="org-detail">
      <Link to={`${access.base}/orgs`} className="row small hit" style={{ marginBottom: 12 }}><IconArrowLeft /> All orgs</Link>
      <PageHeader eyebrow="Org" title={<>{org.name} {org.archivedAt && <Chip className="chip-muted">Archived</Chip>}</>}
        lead={`${plural(org.dreamers, 'dreamer')} · ${plural(org.coaches, 'coach', 'coaches')} · ${plural(org.members, 'member')}`}
        actions={<>
          {/* Metrics and dreamers are the program's: the Director view has them, the Admin view does not. */}
          {!access.isAdmin && <Link to={`/director?org=${org.id}`} className="btn btn-secondary">Metrics</Link>}
          {!access.isAdmin && <Link to={`/director/dreamers?org=${org.id}`} className="btn btn-secondary">Dreamers</Link>}
          <Button variant="secondary" disabled={!access.isAdmin} onClick={() => { setName(org.name); setRenaming(true); }} data-testid="org-rename"><IconEdit /> Rename</Button>
          <Button variant="ghost" disabled={!access.isAdmin} onClick={() => archive(!org.archivedAt)} data-testid="org-archive">
            <IconArchive /> {org.archivedAt ? 'Restore' : 'Archive'}
          </Button>
        </>} />
      {!access.isAdmin && <AdminOnly what="rename or archive an org" access={access} testid="org-admin-only" />}
      <div style={{ marginBottom: 12 }}><DataPageSwitch /></div>

      <Card>
        <CardHead title="Invite links" sub="Anyone who creates an account through a link joins this org with the views the link grants."
          actions={<Button variant="primary" size="sm" onClick={() => setEditing('new')} data-testid="link-add"><IconPlus /> New link</Button>} />
        {!links.data?.length ? (
          <EmptyState title="No invite links yet" action={<Button variant="primary" onClick={() => setEditing('new')}>Create an invite link</Button>}>Create one link for residents and another for coaches, each with its own permissions.</EmptyState>
        ) : (
          <div className="list">{links.data.map((l) => <LinkRow key={l.id} link={l} access={access} onEdit={() => setEditing(l)} />)}</div>
        )}
      </Card>

      <Card style={{ marginTop: 16 }}>
        <CardHead title="People" sub="Everyone in this org" actions={<Link to={`${access.base}/people?org=${org.id}`} className="btn btn-secondary btn-sm">Manage people</Link>} />
        {!people.data?.length ? <EmptyState title="Nobody here yet">Share an invite link and people will appear as they sign up.</EmptyState> : (
          <div className="table-wrap"><table className="table table-stack">
            <thead><tr><th>Name</th><th>Views</th><th>Coach</th><th>Joined</th></tr></thead>
            <tbody>{people.data.map((p) => (
              <tr key={p.id}>
                <td className="stack-title"><div style={{ minWidth: 0 }}>{p.dreamerId && !access.isAdmin ? <Link to={`/dreamers/${p.dreamerId}`} className="hit">{p.name}</Link> : p.name}{p.isDummy && <> <DummyTag /></>}<div className="muted small" style={{ fontWeight: 400, overflowWrap: 'anywhere' }}>{p.email}</div></div></td>
                <td data-label="Views"><div className="row-wrap">{p.views.map((v) => <Chip key={v}>{VIEW_LABEL[v]}</Chip>)}</div></td>
                <td data-label="Coach">{p.coachName ?? <span className="muted">{p.views.includes('dreamer') ? 'No coach yet' : '—'}</span>}</td>
                <td data-label="Joined" className="muted">{fmtDate(p.createdAt)}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>

      <Modal open={renaming} onClose={() => setRenaming(false)} title="Rename org" dirty={name !== org.name && !updateOrg.isPending} discardTitle="Discard the new name?">
        <form className="stack" onSubmit={(e) => { e.preventDefault(); updateOrg.mutate({ id: org.id, name }, { onSuccess: () => { toast('Org renamed.'); setRenaming(false); }, onError: fail }); }}>
          <Field label="Name" htmlFor="org-rename-input"><TextInput id="org-rename-input" value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} /></Field>
          <div className="row" style={{ justifyContent: 'flex-end' }}><ModalCancel /><Button variant="primary" type="submit" loading={updateOrg.isPending} disabled={!name.trim()}>Save</Button></div>
        </form>
      </Modal>
      {editing && <LinkDialog org={org} orgs={orgs.data ?? []} link={editing === 'new' ? null : editing} access={access} onClose={() => setEditing(null)} />}
    </div>
  );
}

function LinkRow({ link, access, onEdit }: { link: InviteLink; access: AdminAccess; onEdit: () => void }) {
  const update = useUpdateLink();
  const remove = useDeleteLink();
  const { toast } = useToast();
  const [confirm, setConfirm] = useState<'delete' | 'regenerate' | null>(null);
  const url = inviteUrl(link.token);
  const name = link.label || 'Invite link';
  const fail = (err: unknown) => toast(errorMessage(err), 'error');
  // A link that grants the Director view is the Admin's to change; a Director can still see it and copy it.
  const locked = !access.isAdmin && link.views.includes('director');
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); toast('Link copied.'); } catch { toast('Select the link and copy it.', 'info'); }
  };
  return (
    <div className="list-item adm-link" data-testid="invite-link" data-active={link.blockedReason ? 'false' : 'true'}>
      <div className="grow">
        <div className="row-wrap">
          <b>{link.label || 'Invite link'}</b>
          {link.views.map((v) => <Chip key={v} className={v === 'dreamer' ? 'chip-self' : 'chip-session'}>{VIEW_LABEL[v]} view</Chip>)}
          {link.blockedReason ? <Chip className="chip-muted" data-testid="link-status">{BLOCKED[link.blockedReason]}</Chip> : <Chip className="chip-success" data-testid="link-status">Active</Chip>}
        </div>
        <input className="adm-link-url" readOnly value={url} onFocus={(e) => e.currentTarget.select()} aria-label={`${name} address`} data-testid="link-url" />
        <div className="muted small">
          {plural(link.uses, 'sign-up')}{link.maxUses != null ? ` of ${link.maxUses}` : ''}
          {link.coach ? ` · new dreamers start with ${link.coach.name}` : ''}
          {link.expiresAt ? ` · expires ${fmtDate(link.expiresAt)}` : ''}
        </div>
      </div>
      <div className="row-wrap adm-link-actions">
        <Button size="sm" variant="secondary" onClick={copy} disabled={!!link.blockedReason} aria-label={`Copy ${name} address`} title={link.blockedReason ? 'This link is not accepting sign-ups, so there is nothing to share.' : undefined} data-testid="link-copy">Copy</Button>
        <Button size="sm" variant="secondary" onClick={onEdit} disabled={locked} aria-label={`Edit ${name}`} data-testid="link-edit"><IconEdit /> Edit</Button>
        <Button size="sm" variant="secondary" loading={update.isPending} disabled={locked} aria-label={`${link.active ? 'Pause' : 'Activate'} ${name}`} data-testid="link-toggle"
          onClick={() => update.mutate({ id: link.id, active: !link.active }, { onSuccess: () => toast(link.active ? 'Link paused. It no longer accepts sign-ups.' : 'Link active again.'), onError: fail })}>
          {link.active ? 'Pause' : 'Activate'}
        </Button>
        <Button size="sm" variant="ghost" icon aria-label={`New address for ${name}`} title="Give this link a new address" disabled={locked} onClick={() => setConfirm('regenerate')}><IconRefresh /></Button>
        <Button size="sm" variant="ghost" icon className="danger-gap" aria-label={`Delete ${name}`} disabled={locked} onClick={() => setConfirm('delete')}><IconTrash /></Button>
      </div>
      {locked && <AdminOnly what="change a link that grants the Director view" access={access} testid="link-admin-only" />}
      <ConfirmDialog open={confirm === 'delete'} onClose={() => setConfirm(null)} danger title="Delete this invite link?" confirmLabel="Delete link" loading={remove.isPending}
        body="The address stops working right away. People who already joined through it keep their accounts."
        onConfirm={() => remove.mutate(link.id, { onSuccess: () => { toast('Link deleted.'); setConfirm(null); }, onError: fail })} />
      <ConfirmDialog open={confirm === 'regenerate'} onClose={() => setConfirm(null)} title="Give this link a new address?" confirmLabel="New address" loading={update.isPending}
        body="The current address stops working and a fresh one takes its place — useful if the link was shared somewhere it shouldn’t have been."
        onConfirm={() => update.mutate({ id: link.id, regenerate: true }, { onSuccess: () => { toast('The link has a new address.'); setConfirm(null); }, onError: fail })} />
    </div>
  );
}

function LinkDialog({ org, orgs, link, access, onClose }: { org: OrgSummary; orgs: OrgSummary[]; link: InviteLink | null; access: AdminAccess; onClose: () => void }) {
  const create = useCreateLink();
  const update = useUpdateLink();
  // Everyone who can coach, from People (which both views may read) rather than a Director-only list.
  const people = usePeople();
  const coaches = (people.data ?? []).filter((x) => x.views.includes('coach') || x.views.includes('director'));
  const { toast } = useToast();
  const [label, setLabel] = useState(link?.label ?? '');
  const [views, setViews] = useState<Role[]>(link?.views ?? ['dreamer']);
  const [orgId, setOrgId] = useState(link?.org.id ?? org.id);
  const [coachId, setCoachId] = useState<number | null>(link?.coach?.id ?? null);
  const [maxUses, setMaxUses] = useState(link?.maxUses != null ? String(link.maxUses) : '');
  const [expires, setExpires] = useState(link?.expiresAt ? link.expiresAt.slice(0, 10) : '');
  const nav = useNavigate();
  const dirty = label !== (link?.label ?? '') || maxUses !== (link?.maxUses != null ? String(link.maxUses) : '') || expires !== (link?.expiresAt ? link.expiresAt.slice(0, 10) : '') || orgId !== (link?.org.id ?? org.id) || coachId !== (link?.coach?.id ?? null) || views.join() !== (link?.views ?? ['dreamer']).join();
  const toggle = (v: Role) => setViews((cur) => (cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v]));
  const busy = create.isPending || update.isPending;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const body: LinkBody = {
      orgId, label, views, coachUserId: views.includes('dreamer') ? coachId : null,
      maxUses: maxUses.trim() ? Math.max(1, Number(maxUses)) : null,
      expiresAt: expires ? new Date(`${expires}T23:59:59`).toISOString() : null,
    };
    const moved = link && orgId !== link.org.id ? orgs.find((o) => o.id === orgId) : undefined;
    const done = {
      onSuccess: () => {
        // A rerouted link leaves this org's list: say where it went and offer the way there.
        if (moved) toast(`Link moved to ${moved.name}. New sign-ups join there.`, 'success', { action: { label: `Go to ${moved.name}`, onClick: () => nav(`${access.base}/orgs/${moved.id}`) }, duration: 9000 });
        else toast(link ? 'Link updated.' : 'Invite link created.');
        onClose();
      },
      onError: (err: unknown) => toast(errorMessage(err), 'error'),
    };
    if (link) update.mutate({ id: link.id, ...body }, done); else create.mutate(body, done);
  };
  return (
    <Modal open onClose={onClose} title={link ? 'Edit invite link' : 'New invite link'} dirty={dirty && !busy} discardTitle="Discard your changes?">
      <form onSubmit={submit} className="stack" data-testid="link-form">
        <Field label="Label" htmlFor="link-label" hint="Only you see this. For example: Residents, Coaches.">
          <TextInput id="link-label" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={120} data-testid="link-label" />
        </Field>
        <div className="field">
          <span className="field-label">People who sign up get</span>
          <div className="row-wrap">
            {(['dreamer', 'coach', 'director'] as Role[]).map((v) => (
              <label key={v} className="adm-check" data-testid={`link-view-${v}`}>
                <input type="checkbox" checked={views.includes(v)} disabled={v === 'director' && !access.isAdmin} onChange={() => toggle(v)} /> {VIEW_LABEL[v]} view
              </label>
            ))}
          </div>
          {!views.length && <div className="error" role="alert">Choose at least one view.</div>}
          {!access.isAdmin && <AdminOnly what="make a link that grants the Director view" access={access} testid="link-director-admin-only" />}
          {views.includes('director') && <div className="hint">The Director view opens the whole program: every dreamer’s shared entries, team metrics and surveys. Share this link carefully. No link grants the Admin view.</div>}
        </div>
        <Field label="Org" htmlFor="link-org" hint={link ? 'Change this to reroute the link: new sign-ups join the org you pick.' : undefined}>
          <select id="link-org" value={orgId} onChange={(e) => setOrgId(Number(e.target.value))} data-testid="link-org">
            {orgs.filter((o) => !o.archivedAt || o.id === orgId).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </Field>
        {views.includes('dreamer') && (
          <Field label="Coach for new dreamers" htmlFor="link-coach" hint="Optional. You can always assign or change a coach later.">
            <select id="link-coach" value={coachId ?? ''} onChange={(e) => setCoachId(e.target.value ? Number(e.target.value) : null)}>
              <option value="">No coach yet</option>
              {coaches.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
        )}
        <div className="field-row svb-pair">
          <Field label="Limit sign-ups" htmlFor="link-max" hint="Leave empty for no limit."><TextInput id="link-max" type="number" inputMode="numeric" min={1} value={maxUses} onChange={(e) => setMaxUses(e.target.value)} /></Field>
          <Field label="Expires on" htmlFor="link-exp" hint="Leave empty to keep it open."><TextInput id="link-exp" type="date" value={expires} onChange={(e) => setExpires(e.target.value)} /></Field>
        </div>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <ModalCancel />
          <Button variant="primary" type="submit" loading={busy} disabled={!views.length} data-testid="link-save">{link ? 'Save changes' : 'Create link'}</Button>
        </div>
      </form>
    </Modal>
  );
}
