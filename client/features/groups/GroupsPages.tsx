import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Avatar, Button, Card, CardHead, Chip, ConfirmDialog, EmptyState, Field, LoadingPage, Modal, PageHeader, Segmented, TextArea, TextInput } from '@/components/ui';
import { IconArrowLeft, IconArrowRight, IconCheck, IconEdit, IconPlay, IconPlus, IconUsers } from '@/components/icons';
import { useToast } from '@/components/toast';
import { errorMessage } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import { useOrgs } from '@/api/adminHooks';
import { useTeamMembers } from '@/api/teamHooks';
import { KIND_NAME, useAddMember, useApply, useCandidates, useCreateGroup, useDecideMember, useGroup, useGroups, useLeave, useStartSession, useUpdateGroup, type GroupBody } from '@/api/groupHooks';
import { fmtDate, fmtDateLong, plural } from '@/lib/format';
import { staffDreamerPath } from '@/app/routes';
import { FlowEditor } from './FlowEditor';
import type { GroupDetail, GroupKind, GroupSummary } from '@shared/types';

export const sessionRoomPath = (sid: number) => `/groups/session/${sid}`;
const KIND_BLURB: Record<GroupKind, string> = {
  circle: 'A circle that meets regularly to share progress and encourage each other.',
  accelerator: 'A focused cohort pushing hard on one dream each, for a set run of sessions.',
};

function KindChip({ kind }: { kind: GroupKind }) {
  return <Chip className={kind === 'accelerator' ? 'chip-gold' : 'chip-session'}>{KIND_NAME[kind]}</Chip>;
}
function LiveChip() { return <span className="gs-live" data-testid="group-live"><span className="gs-live-dot" /> Meeting now</span>; }

/** A card for a live session, for home pages. Renders nothing unless one of my groups is meeting. */
export function GroupSessionPrompt() {
  const groups = useGroups();
  const live = groups.data?.find((g) => g.liveSessionId != null && (g.myStatus === 'member' || g.canManage));
  if (!live) return null;
  return (
    <Link to={sessionRoomPath(live.liveSessionId!)} className="gs-prompt-card" data-testid="group-session-prompt">
      <span className="gs-live-dot" />
      <span className="grow"><b>{live.name}</b> is meeting now</span>
      <span className="row small">{live.canManage ? 'Open the session' : 'Join'} <IconArrowRight /></span>
    </Link>
  );
}

function GroupCard({ g }: { g: GroupSummary }) {
  const status = g.myStatus === 'member' ? <Chip className="chip-success"><IconCheck /> You’re in</Chip>
    : g.myStatus === 'applied' ? <Chip className="chip-warning">Applied · waiting to hear</Chip>
    : g.myStatus === 'declined' ? <Chip className="chip-muted">Not this time</Chip> : null;
  return (
    <Link to={`/groups/${g.id}`} className={`card card-pad card-link gs-card${g.archivedAt ? ' card-soft' : ''}`} data-testid="group-card">
      <div className="row-wrap gs-card-top">
        <KindChip kind={g.kind} />
        {g.liveSessionId != null && <LiveChip />}
        {status}
        {g.canManage && g.pendingApplications > 0 && <Chip className="chip-warning" data-testid="group-pending">{plural(g.pendingApplications, 'application')}</Chip>}
        {g.archivedAt && <Chip className="chip-muted">Archived</Chip>}
      </div>
      <h3>{g.name}</h3>
      {g.description && <p className="muted gs-card-desc">{g.description}</p>}
      <div className="muted small">With {g.facilitator.name} · {plural(g.members, 'member')}{g.org ? ` · ${g.org.name}` : ''}{!g.accepting && !g.archivedAt && !g.myStatus ? ' · not taking applications' : ''}</div>
    </Link>
  );
}

function Section({ title, groups }: { title: string; groups: GroupSummary[] }) {
  if (!groups.length) return null;
  return (<section className="gs-section"><h2 className="gs-section-title">{title}</h2><div className="gs-grid">{groups.map((g) => <GroupCard key={g.id} g={g} />)}</div></section>);
}

/** /groups — dreamers find and apply to groups; coaches and Directors run them. */
export function GroupsPage() {
  const { auth } = useAuth();
  const groups = useGroups();
  const [creating, setCreating] = useState(false);
  if (groups.isLoading) return <LoadingPage />;
  const staff = auth?.user.role !== 'dreamer';
  const list = groups.data ?? [];
  const active = list.filter((g) => !g.archivedAt);
  return (
    <div className="page" data-testid="groups-page">
      <PageHeader
        title="Groups"
        lead={staff ? 'Dream Circles and Dream Accelerators. Accept applications, shape the session flow, and run the session when the group meets.' : 'Dream Circles and Dream Accelerators are small groups led by a Dream Coach. Apply to one that fits, and join in the app when it meets.'}
        actions={staff ? <Button variant="primary" onClick={() => setCreating(true)} data-testid="new-group"><IconPlus /> New group</Button> : undefined}
      />
      {!list.length ? (
        <Card><EmptyState icon={<IconUsers />} title={staff ? 'No groups yet' : 'No groups are open right now'}>{staff ? 'Start a Dream Circle or a Dream Accelerator and dreamers can apply to it.' : 'When a Dream Circle or Accelerator opens, you’ll find it here.'}</EmptyState></Card>
      ) : staff ? (
        <>
          <Section title="Groups I run" groups={active.filter((g) => g.facilitator.id === auth?.user.id)} />
          <Section title={auth?.user.role === 'director' ? 'Run by others' : 'Other groups'} groups={active.filter((g) => g.facilitator.id !== auth?.user.id)} />
          <Section title="Archived" groups={list.filter((g) => g.archivedAt)} />
        </>
      ) : (
        <>
          <Section title="My groups" groups={list.filter((g) => g.myStatus === 'member')} />
          <Section title="Applied" groups={list.filter((g) => g.myStatus === 'applied')} />
          <Section title="Open to join" groups={active.filter((g) => (!g.myStatus || g.myStatus === 'declined') && g.accepting)} />
        </>
      )}
      <GroupFormDialog open={creating} onClose={() => setCreating(false)} />
    </div>
  );
}

/** Create a group, or edit one's details. */
function GroupFormDialog({ open, onClose, group }: { open: boolean; onClose: () => void; group?: GroupDetail }) {
  return <Modal open={open} onClose={onClose} title={group ? 'Group details' : 'New group'}>{open && <GroupForm onClose={onClose} group={group} />}</Modal>;
}
function GroupForm({ onClose, group }: { onClose: () => void; group?: GroupDetail }) {
  const { auth } = useAuth();
  const nav = useNavigate();
  const { toast } = useToast();
  const isDirector = auth?.user.role === 'director';
  const orgs = useOrgs(isDirector);
  const team = useTeamMembers();
  const create = useCreateGroup();
  const update = useUpdateGroup(group?.id ?? 0);
  const [f, setF] = useState({ name: group?.name ?? '', kind: group?.kind ?? ('circle' as GroupKind), description: group?.description ?? '', orgId: group?.org?.id ?? null as number | null, facilitatorUserId: group?.facilitator.id ?? auth?.user.id ?? 0, accepting: group?.accepting ?? true });
  const [error, setError] = useState('');
  const busy = create.isPending || update.isPending;
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const body: GroupBody = { name: f.name, kind: f.kind, description: f.description, accepting: f.accepting, ...(isDirector ? { orgId: f.orgId, facilitatorUserId: f.facilitatorUserId } : {}) };
    const opts = { onError: (err: Error) => setError(errorMessage(err)) };
    if (group) update.mutate(body, { ...opts, onSuccess: () => { toast('Group updated.'); onClose(); } });
    else create.mutate(body, { ...opts, onSuccess: (g) => { toast('Group created. Dreamers can apply now.'); onClose(); nav(`/groups/${g.id}`); } });
  };
  return (
    <form onSubmit={submit} className="stack" data-testid="group-form">
      <Field label="Kind" hint={KIND_BLURB[f.kind]}>
        <Segmented value={f.kind} onChange={(kind) => setF({ ...f, kind })} ariaLabel="Kind of group" options={[{ value: 'circle', label: 'Dream Circle' }, { value: 'accelerator', label: 'Dream Accelerator' }]} />
      </Field>
      <Field label="Name"><TextInput value={f.name} maxLength={120} required autoFocus placeholder={f.kind === 'circle' ? 'e.g. Thursday Dream Circle' : 'e.g. Dream Accelerator: Fall cohort'} onChange={(e) => setF({ ...f, name: e.target.value })} data-testid="group-name" /></Field>
      <Field label="What dreamers should know" hint="Shown to dreamers deciding whether to apply."><TextArea value={f.description} rows={3} maxLength={2000} onChange={(e) => setF({ ...f, description: e.target.value })} data-testid="group-description" /></Field>
      {isDirector && (
        <div className="field-row">
          <Field label="Facilitator">
            <select value={f.facilitatorUserId} onChange={(e) => setF({ ...f, facilitatorUserId: Number(e.target.value) })} data-testid="group-facilitator">
              {(team.data ?? []).map((m) => <option key={m.id} value={m.id}>{m.name}{m.id === auth?.user.id ? ' (me)' : ''}</option>)}
            </select>
          </Field>
          <Field label="Open to">
            <select value={f.orgId ?? ''} onChange={(e) => setF({ ...f, orgId: e.target.value ? Number(e.target.value) : null })} data-testid="group-org">
              <option value="">Every dreamer</option>
              {(orgs.data ?? []).map((o) => <option key={o.id} value={o.id}>Only {o.name}</option>)}
            </select>
          </Field>
        </div>
      )}
      <label className="row gs-check"><input type="checkbox" checked={f.accepting} onChange={(e) => setF({ ...f, accepting: e.target.checked })} /> Taking applications</label>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="gs-edit-foot"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" loading={busy} disabled={!f.name.trim()} data-testid="group-save">{group ? 'Save' : 'Create group'}</Button></div>
    </form>
  );
}

/** /groups/:groupId */
export function GroupPage() {
  const { groupId } = useParams();
  const id = Number(groupId);
  const group = useGroup(id);
  if (group.isLoading) return <LoadingPage />;
  if (!group.data) return <div className="page page-narrow"><Card><EmptyState icon={<IconUsers />} title="Group not found" action={<Link to="/groups" className="btn btn-secondary">All groups</Link>}>It may have been archived, or it isn’t open to you.</EmptyState></Card></div>;
  const g = group.data;
  return (
    <div className={`page${g.canManage ? '' : ' page-narrow'}`} data-testid="group-page">
      <Link to="/groups" className="gs-back"><IconArrowLeft /> Groups</Link>
      {g.canManage ? <ManageGroup g={g} /> : <ViewGroup g={g} />}
    </div>
  );
}

function LiveBanner({ g }: { g: GroupDetail }) {
  if (g.liveSessionId == null) return null;
  return (
    <Link to={sessionRoomPath(g.liveSessionId)} className="gs-prompt-card" data-testid="group-live-banner">
      <span className="gs-live-dot" /><span className="grow"><b>This group is meeting now.</b>{g.canManage ? '' : ' If you’re there, ask to join.'}</span>
      <span className="row small">{g.canManage ? 'Open the session' : 'Join the session'} <IconArrowRight /></span>
    </Link>
  );
}

/** What a dreamer (or a coach who doesn't run the group) sees. */
function ViewGroup({ g }: { g: GroupDetail }) {
  const { auth } = useAuth();
  const { toast } = useToast();
  const nav = useNavigate();
  const apply = useApply(g.id);
  const leave = useLeave(g.id);
  const [note, setNote] = useState('');
  const [confirmLeave, setConfirmLeave] = useState(false);
  const dreamer = auth?.user.role === 'dreamer';
  const fail = (err: Error) => toast(errorMessage(err), 'error');
  return (
    <>
      <PageHeader eyebrow={KIND_NAME[g.kind]} title={g.name} lead={g.description || KIND_BLURB[g.kind]} />
      <LiveBanner g={g} />
      <Card className="gs-facilitator">
        <div className="row"><Avatar initials={g.facilitator.initials} tone="gold" /><div><div style={{ fontWeight: 600 }}>{g.facilitator.name}</div><div className="muted small">Facilitator · {plural(g.members, 'member')}</div></div></div>
      </Card>
      {dreamer && g.myStatus === 'member' && (
        <Card data-testid="group-member-card">
          <CardHead title="You’re in this group" sub="When the group meets, your facilitator starts the session and you’ll see it here and on your home page." />
          {g.sessions.length > 0 && <p className="muted small">Met {plural(g.sessions.length, 'time')} so far · last on {fmtDateLong(g.sessions[0]!.startedAt)}</p>}
          <Button variant="ghost" size="sm" onClick={() => setConfirmLeave(true)} data-testid="group-leave">Leave this group</Button>
        </Card>
      )}
      {dreamer && g.myStatus === 'applied' && (
        <Card data-testid="group-applied-card">
          <CardHead title="You’ve applied" sub={`${g.facilitator.name} will let you know. Nothing more to do for now.`} />
          <Button variant="secondary" size="sm" loading={leave.isPending} onClick={() => leave.mutate(undefined, { onSuccess: () => toast('Application withdrawn.'), onError: fail })} data-testid="group-withdraw">Withdraw my application</Button>
        </Card>
      )}
      {dreamer && (!g.myStatus || g.myStatus === 'declined') && (
        <Card data-testid="group-apply-card">
          {g.myStatus === 'declined' && <p className="muted small" style={{ marginTop: 0 }}>Your last application wasn’t accepted this time.{g.accepting ? ' You’re welcome to apply again.' : ''}</p>}
          {g.accepting ? (
            <form className="stack" onSubmit={(e) => { e.preventDefault(); apply.mutate({ note }, { onSuccess: () => toast('Application sent.'), onError: fail }); }}>
              <Field label="Why would you like to join? (optional)" hint={`Only ${g.facilitator.name} and the Director see this.`}>
                <TextArea value={note} rows={3} maxLength={1000} onChange={(e) => setNote(e.target.value)} data-testid="group-apply-note" />
              </Field>
              <div><Button type="submit" variant="primary" loading={apply.isPending} data-testid="group-apply">Apply to join</Button></div>
            </form>
          ) : <p className="muted" style={{ margin: 0 }}>This group isn’t taking applications right now.</p>}
        </Card>
      )}
      {!dreamer && <Card soft><p className="muted" style={{ margin: 0 }}>{g.facilitator.name} runs this group. Its applications, members and sessions are theirs to manage.</p></Card>}
      <ConfirmDialog open={confirmLeave} onClose={() => setConfirmLeave(false)} title="Leave this group?" body="You can apply again later if it’s still open." confirmLabel="Leave" danger loading={leave.isPending}
        onConfirm={() => leave.mutate(undefined, { onSuccess: () => { toast('You’ve left the group.'); nav('/groups'); }, onError: fail })} />
    </>
  );
}

/** The facilitator's (or Director's) view. */
function ManageGroup({ g }: { g: GroupDetail }) {
  const { toast } = useToast();
  const nav = useNavigate();
  const update = useUpdateGroup(g.id);
  const decide = useDecideMember(g.id);
  const start = useStartSession(g.id);
  const add = useAddMember(g.id);
  const [editing, setEditing] = useState(false);
  const [flowOpen, setFlowOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [pick, setPick] = useState('');
  const [removing, setRemoving] = useState<{ userId: number; name: string } | null>(null);
  const candidates = useCandidates(g.id, adding);
  const fail = (err: Error) => toast(errorMessage(err), 'error');
  const applied = g.people.filter((p) => p.status === 'applied');
  const members = g.people.filter((p) => p.status === 'member');
  const declined = g.people.filter((p) => p.status === 'declined');
  const begin = () => start.mutate({}, { onSuccess: (s) => nav(sessionRoomPath(s.id)), onError: fail });
  return (
    <>
      <PageHeader
        eyebrow={<>{KIND_NAME[g.kind]}{g.org ? ` · ${g.org.name}` : ''} · with {g.facilitator.name}</>}
        title={g.name}
        lead={g.description}
        actions={<>
          <Button variant="secondary" onClick={() => setEditing(true)} data-testid="group-edit"><IconEdit /> Details</Button>
          {g.liveSessionId != null
            ? <Link to={sessionRoomPath(g.liveSessionId)} className="btn btn-primary" data-testid="open-session"><IconPlay /> Open the live session</Link>
            : !g.archivedAt && <Button variant="primary" loading={start.isPending} onClick={begin} data-testid="start-session"><IconPlay /> Start a session</Button>}
        </>}
      />
      {g.archivedAt && <Card soft className="gs-archived"><div className="spread"><span className="muted">This group is archived. Dreamers no longer see it.</span><Button size="sm" variant="secondary" onClick={() => update.mutate({ archived: false }, { onError: fail })}>Restore</Button></div></Card>}
      <LiveBanner g={g} />
      <div className="gs-manage">
        <div className="stack">
          {applied.length > 0 && (
            <Card data-testid="group-applications">
              <CardHead title={`Applications (${applied.length})`} sub="Accept the dreamers who will be part of this group." />
              <ul className="gs-people">
                {applied.map((p) => (
                  <li key={p.userId} data-testid="group-applicant">
                    <Avatar initials={p.initials} size="sm" />
                    <div className="grow"><div className="gs-person-name">{p.name}</div>{p.note && <div className="gs-note">“{p.note}”</div>}<div className="muted small">Applied {fmtDate(p.appliedAt)}</div></div>
                    <span className="row gs-person-btns">
                      <Button size="sm" variant="primary" onClick={() => decide.mutate({ userId: p.userId, status: 'member' }, { onSuccess: () => toast(`${p.name} is in the group.`), onError: fail })} data-testid="accept-applicant">Accept</Button>
                      <Button size="sm" variant="ghost" onClick={() => decide.mutate({ userId: p.userId, status: 'declined' }, { onError: fail })} data-testid="decline-applicant">Decline</Button>
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <Card data-testid="group-members">
            <CardHead title={`Members (${members.length})`} actions={<Button size="sm" variant="secondary" onClick={() => setAdding((a) => !a)} data-testid="add-member-toggle"><IconPlus /> Add a dreamer</Button>} />
            {adding && (
              <form className="row gs-add" onSubmit={(e) => { e.preventDefault(); if (pick) add.mutate(Number(pick), { onSuccess: () => { setPick(''); setAdding(false); }, onError: fail }); }}>
                <select value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Dreamer to add" data-testid="add-member-select">
                  <option value="">{candidates.isLoading ? 'Loading…' : candidates.data?.length ? 'Choose a dreamer…' : 'Everyone is already in'}</option>
                  {(candidates.data ?? []).map((c) => <option key={c.userId} value={c.userId}>{c.name}</option>)}
                </select>
                <Button type="submit" size="sm" variant="primary" disabled={!pick} loading={add.isPending} data-testid="add-member">Add</Button>
              </form>
            )}
            {!members.length ? <p className="muted" style={{ margin: 0 }}>No members yet. Accept an application, or add a dreamer directly.</p> : (
              <ul className="gs-people">
                {members.map((p) => (
                  <li key={p.userId} data-testid="group-member">
                    <Avatar initials={p.initials} size="sm" />
                    <div className="grow">{p.dreamerId ? <Link to={staffDreamerPath(p.dreamerId)} className="gs-person-name">{p.name}</Link> : <span className="gs-person-name">{p.name}</span>}</div>
                    <Button size="sm" variant="ghost" onClick={() => setRemoving(p)}>Remove</Button>
                  </li>
                ))}
              </ul>
            )}
            {declined.length > 0 && (
              <details className="gs-declined"><summary className="muted small">{plural(declined.length, 'declined application')}</summary>
                <ul className="gs-people">{declined.map((p) => (<li key={p.userId}><Avatar initials={p.initials} size="sm" /><div className="grow gs-person-name">{p.name}</div><Button size="sm" variant="ghost" onClick={() => decide.mutate({ userId: p.userId, status: 'member' }, { onError: fail })}>Accept after all</Button></li>))}</ul>
              </details>
            )}
          </Card>
          <Card data-testid="group-sessions">
            <CardHead title="Sessions" sub={g.sessions.length ? undefined : 'Start a session when the group meets. Attendance and ratings are kept here.'} />
            {g.sessions.length > 0 && (
              <ul className="gs-sessions">
                {g.sessions.map((s) => (
                  <li key={s.id}>
                    <Link to={sessionRoomPath(s.id)} className="gs-session-row" data-testid="group-session-row">
                      <span className="grow"><b>{s.title}</b><span className="muted small"> · {fmtDateLong(s.startedAt)}</span></span>
                      {s.status === 'live' ? <LiveChip /> : <span className="muted small">{plural(s.attended, 'person', 'people')} attended{s.averageRating != null ? <> · <b className="gs-avg">{s.averageRating}</b>/10 from {plural(s.ratings, 'rating')}</> : ''}</span>}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
        <Card className="gs-flow-card" data-testid="group-flow">
          <CardHead title="Session flow" sub="Every session starts from this. You can still change it during a session." actions={<Button size="sm" variant="secondary" onClick={() => setFlowOpen(true)} data-testid="edit-flow"><IconEdit /> Edit</Button>} />
          <ol className="gs-flow">
            {g.flow.map((s) => (<li key={s.id} className={`gs-flow-step gs-flow-${s.type}`}><div className="gs-flow-title">{s.title}</div>{s.body && <div className="muted small">{s.body}</div>}</li>))}
          </ol>
          {!g.archivedAt && <Button variant="ghost" size="sm" onClick={() => update.mutate({ archived: true }, { onSuccess: () => toast('Group archived.'), onError: fail })} data-testid="archive-group">Archive this group</Button>}
        </Card>
      </div>
      <GroupFormDialog open={editing} onClose={() => setEditing(false)} group={g} />
      <FlowEditor open={flowOpen} onClose={() => setFlowOpen(false)} flow={g.flow} saving={update.isPending} note="This is the group’s usual flow. Sessions already held keep the flow they ran with."
        onSave={(flow) => update.mutate({ flow }, { onSuccess: () => { toast('Flow saved.'); setFlowOpen(false); }, onError: fail })} />
      <ConfirmDialog open={!!removing} onClose={() => setRemoving(null)} title={`Remove ${removing?.name ?? ''}?`} body="They will no longer see this group’s sessions. Their past attendance is kept." confirmLabel="Remove" danger loading={decide.isPending}
        onConfirm={() => removing && decide.mutate({ userId: removing.userId, status: 'removed' }, { onSuccess: () => setRemoving(null), onError: fail })} />
    </>
  );
}
