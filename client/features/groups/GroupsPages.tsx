import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { DummyTag } from '@/features/shared/DummyTag';
import { Avatar, Button, Card, CardHead, Chip, ConfirmDialog, EmptyState, Field, LoadingPage, Modal, ModalCancel, PageHeader, Segmented, TextArea, TextInput } from '@/components/ui';
import { IconArrowLeft, IconArrowRight, IconBook, IconCheck, IconEdit, IconPlay, IconPlus, IconUsers } from '@/components/icons';
import { useToast } from '@/components/toast';
import { errorMessage } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import { useOrgs } from '@/api/adminHooks';
import { useTeamMembers } from '@/api/teamHooks';
import { KIND_NAME, RATING_WINDOW, useAddMember, useApply, useCandidates, useCreateGroup, useDecideMember, useGroup, useGroups, useLeave, useUpdateGroup, type GroupBody, type GroupDetailView as GroupDetail } from '@/api/groupHooks';
import { fmtDate, fmtDateLong, plural } from '@/lib/format';
import { staffDreamerPath } from '@/app/routes';
import { PartList } from './blockMeta';
import { PlanEditorDialog } from './PlanEditor';
import { PlanPickerDialog, StartSessionDialog } from './PlanPicker';
import type { GroupKind, GroupSummary, PlanBlock } from '@shared/types';

export const sessionRoomPath = (sid: number) => `/groups/session/${sid}`;
const KIND_BLURB: Record<GroupKind, string> = {
  circle: 'A circle that meets regularly to share progress and encourage each other.',
  accelerator: 'A focused cohort pushing hard on one dream each, for a set run of sessions.',
};

function KindChip({ kind }: { kind: GroupKind }) {
  return <Chip className={kind === 'accelerator' ? 'chip-gold' : 'chip-session'}>{KIND_NAME[kind]}</Chip>;
}
function LiveChip() { return <span className="gs-live" data-testid="group-live"><span className="gs-live-dot" aria-hidden /> Meeting now</span>; }

/** A card for a live session, for home pages. Renders nothing unless one of my groups is meeting. */
export function GroupSessionPrompt() {
  const groups = useGroups();
  const live = groups.data?.find((g) => g.liveSessionId != null && (g.myStatus === 'member' || g.canManage));
  if (!live) return null;
  return (
    <Link to={sessionRoomPath(live.liveSessionId!)} className="gs-prompt-card" data-testid="group-session-prompt">
      <span className="gs-live-dot" aria-hidden />
      <span className="grow"><b>{live.name}</b> is meeting now</span>
      <span className="row small">{live.canManage ? 'Open the session' : 'Join'} <IconArrowRight /></span>
    </Link>
  );
}

/**
 * "My groups" for a dreamer's Home or Sessions page: the groups they are in or have applied to, and the way to find one.
 * Groups are otherwise only reachable from the navigation.
 */
export function MyGroupsCard({ fallback = null }: { /** Shown when there is no group to list. */ fallback?: React.ReactNode }) {
  const groups = useGroups();
  if (groups.isLoading) return fallback;
  const mine = (groups.data ?? []).filter((g) => g.myStatus === 'member' || g.myStatus === 'applied');
  const open = (groups.data ?? []).filter((g) => !g.myStatus && g.accepting).length;
  if (!mine.length && !open) return fallback;
  return (
    <Card data-testid="my-groups-card">
      <CardHead title="My groups" sub={mine.length ? undefined : 'Small groups led by a Dream Coach. Apply to one that fits.'}
        actions={<Link to="/groups" className="btn btn-secondary btn-sm">{mine.length ? 'All groups' : `See ${plural(open, 'group')} open to join`}</Link>} />
      {mine.length > 0 && (
        <ul className="gs-sessions">
          {mine.map((g) => (
            <li key={g.id}>
              <Link to={g.liveSessionId != null ? sessionRoomPath(g.liveSessionId) : `/groups/${g.id}`} className="gs-session-row split">
                <span className="split-text"><b>{g.name}</b><span className="muted small"> · with {g.facilitator.name}</span></span>
                <span className="split-actions">{g.liveSessionId != null ? <LiveChip /> : g.myStatus === 'applied' ? <Chip className="chip-warning">Applied</Chip> : null}<IconArrowRight /></span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function GroupCard({ g, staff }: { g: GroupSummary; staff?: boolean }) {
  const status = g.myStatus === 'member' ? <Chip className="chip-success"><IconCheck /> You’re in</Chip>
    : g.myStatus === 'applied' ? <Chip className="chip-warning">Applied · waiting to hear</Chip>
    : g.myStatus === 'declined' ? <Chip className="chip-muted">Not this time</Chip> : null;
  // The whole card is the link; the last line says so in words, so nobody has to guess that it opens.
  const action = g.canManage ? 'Manage group' : g.myStatus === 'member' ? 'Open group' : g.myStatus === 'applied' ? 'View my application' : g.accepting && !g.archivedAt ? 'View and apply' : 'View group';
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
      <div className="gs-card-go">{staff && action === 'View and apply' ? 'View group' : action} <IconArrowRight /></div>
    </Link>
  );
}

function Section({ title, groups, staff, empty }: { title: string; groups: GroupSummary[]; staff?: boolean; /** Shown instead of hiding the section when there is nothing in it. */ empty?: React.ReactNode }) {
  if (!groups.length && !empty) return null;
  return (
    <section className="gs-section">
      <h2 className="gs-section-title">{title}</h2>
      {groups.length ? <div className="gs-grid">{groups.map((g) => <GroupCard key={g.id} g={g} staff={staff} />)}</div> : empty}
    </section>
  );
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
        lead={staff ? 'Dream Circles and Dream Accelerators. Accept applications, choose a session plan, and run the session when the group meets.' : 'Dream Circles and Dream Accelerators are small groups led by a Dream Coach. Apply to one that fits, and join in the app when it meets.'}
        actions={staff ? <><Link to="/groups/plans" className="btn btn-secondary" data-testid="plans-link"><IconBook /> Session plans</Link><Button variant="primary" onClick={() => setCreating(true)} data-testid="new-group"><IconPlus /> New group</Button></> : undefined}
      />
      {!list.length ? (
        <Card><EmptyState icon={<IconUsers />} title={staff ? 'No groups yet' : 'No groups are open right now'}>{staff ? 'Start a Dream Circle or a Dream Accelerator and dreamers can apply to it.' : 'When a Dream Circle or Accelerator opens, you’ll find it here.'}</EmptyState></Card>
      ) : staff ? (
        <>
          <Section staff title="Groups I run" groups={active.filter((g) => g.facilitator.id === auth?.user.id)}
            empty={<Card soft data-testid="groups-none-mine"><div className="split"><div className="split-text"><b>You don’t run a group yet.</b><div className="muted small">Start one and dreamers can apply to it. You’ll be its facilitator.</div></div><div className="split-actions"><Button variant="secondary" onClick={() => setCreating(true)}><IconPlus /> New group</Button></div></div></Card>} />
          <Section staff title={auth?.user.role === 'director' ? 'Run by other coaches' : 'Run by other coaches (view only)'} groups={active.filter((g) => g.facilitator.id !== auth?.user.id)} />
          <Section staff title="Archived" groups={list.filter((g) => g.archivedAt)} />
        </>
      ) : (
        <>
          <Section title="My groups" groups={list.filter((g) => g.myStatus === 'member')} />
          <Section title="Applied" groups={list.filter((g) => g.myStatus === 'applied')} />
          <Section title="Open to join" groups={active.filter((g) => (!g.myStatus || g.myStatus === 'declined') && g.accepting)}
            empty={list.some((g) => g.myStatus === 'member' || g.myStatus === 'applied') ? undefined : <Card soft><p className="muted" style={{ margin: 0 }}>No groups are taking applications right now. When one opens, you’ll find it here.</p></Card>} />
        </>
      )}
      <GroupFormDialog open={creating} onClose={() => setCreating(false)} />
    </div>
  );
}

/** Create a group, or edit one's details. */
function GroupFormDialog({ open, onClose, group }: { open: boolean; onClose: () => void; group?: GroupDetail }) {
  const [dirty, setDirty] = useState(false);
  return <Modal open={open} onClose={onClose} title={group ? 'Group details' : 'New group'} dirty={dirty}>{open && <GroupForm onClose={onClose} group={group} onDirty={setDirty} />}</Modal>;
}
function GroupForm({ onClose, group, onDirty }: { onClose: () => void; group?: GroupDetail; onDirty: (dirty: boolean) => void }) {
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
  const [initial] = useState(() => JSON.stringify(f));
  const changed = JSON.stringify(f) !== initial && !busy;
  useEffect(() => { onDirty(changed); return () => onDirty(false); }, [changed, onDirty]);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!f.name.trim()) { setError('Give the group a name.'); document.getElementById('gs-name')?.focus(); return; }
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
      <Field label="Name" htmlFor="gs-name"><TextInput id="gs-name" value={f.name} maxLength={120} required placeholder={f.kind === 'circle' ? 'e.g. Thursday Dream Circle' : 'e.g. Dream Accelerator: Fall cohort'} onChange={(e) => setF({ ...f, name: e.target.value })} data-testid="group-name" /></Field>
      <Field label="What dreamers should know" htmlFor="gs-desc" hint="Shown to dreamers deciding whether to apply. Say when and where you meet, and for how long."><TextArea id="gs-desc" placeholder="e.g. Thursdays at 6pm in the community room, about an hour." value={f.description} rows={3} maxLength={2000} onChange={(e) => setF({ ...f, description: e.target.value })} data-testid="group-description" /></Field>
      {isDirector && (
        <div className="field-row">
          <Field label="Facilitator" htmlFor="gs-fac">
            <select id="gs-fac" value={f.facilitatorUserId} onChange={(e) => setF({ ...f, facilitatorUserId: Number(e.target.value) })} data-testid="group-facilitator">
              {(team.data ?? []).map((m) => <option key={m.id} value={m.id}>{m.name}{m.id === auth?.user.id ? ' (me)' : ''}</option>)}
            </select>
          </Field>
          <Field label="Open to" htmlFor="gs-org">
            <select id="gs-org" value={f.orgId ?? ''} onChange={(e) => setF({ ...f, orgId: e.target.value ? Number(e.target.value) : null })} data-testid="group-org">
              <option value="">Every dreamer</option>
              {(orgs.data ?? []).map((o) => <option key={o.id} value={o.id}>Only {o.name}</option>)}
            </select>
          </Field>
        </div>
      )}
      <label className="row gs-check"><input type="checkbox" checked={f.accepting} onChange={(e) => setF({ ...f, accepting: e.target.checked })} /> Taking applications</label>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="modal-actions"><ModalCancel type="button" variant="ghost" /><Button type="submit" variant="primary" loading={busy} data-testid="group-save">{group ? 'Save' : 'Create group'}</Button></div>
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
    <div className={`page gs-touch${g.canManage ? '' : ' page-narrow'}`} data-testid="group-page">
      <Link to="/groups" className="gs-back"><IconArrowLeft /> Groups</Link>
      {g.canManage ? <ManageGroup g={g} /> : <ViewGroup g={g} />}
    </div>
  );
}

function LiveBanner({ g }: { g: GroupDetail }) {
  if (g.liveSessionId == null) return null;
  return (
    <Link to={sessionRoomPath(g.liveSessionId)} className="gs-prompt-card" data-testid="group-live-banner">
      <span className="gs-live-dot" aria-hidden /><span className="grow"><b>This group is meeting now.</b>{g.canManage ? '' : ' If you’re there, ask to join.'}</span>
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
  const past = g.sessions;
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
          <Button variant="ghost" size="sm" onClick={() => setConfirmLeave(true)} data-testid="group-leave">Leave this group</Button>
        </Card>
      )}
      {dreamer && g.myStatus === 'member' && (
        <Card data-testid="group-past-sessions">
          <CardHead title="Sessions" sub={past.length ? `Met ${plural(past.length, 'time')} so far. You can rate a session you attended for ${RATING_WINDOW} after it ends.` : 'No sessions yet. The first one will show up here.'} />
          {past.length > 0 && (
            <ul className="gs-sessions">
              {past.map((s) => (
                <li key={s.id}>
                  <Link to={sessionRoomPath(s.id)} className="gs-session-row split" data-testid="group-session-row">
                    <span className="split-text"><b>{s.title}</b><span className="muted small"> · {fmtDateLong(s.startedAt)}</span></span>
                    <span className="split-actions muted small">
                      {s.status === 'live' ? <LiveChip />
                        : !s.mine?.attended ? <span>You weren’t there</span>
                        : s.mine.rating != null ? <span>You rated it <b className="gs-avg">{s.mine.rating}</b>/10{s.mine.canRate ? ' · change' : ''}</span>
                        : s.mine.canRate ? <span className="gs-rate-now">Rate this session</span> : <span>You were there</span>}
                      <IconArrowRight />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
      {dreamer && g.myStatus === 'applied' && (
        <Card data-testid="group-applied-card">
          <CardHead title="You’ve applied" sub={`${g.facilitator.name} will let you know. Nothing more to do for now.`} />
          {g.myApplication && (
            <div className="gs-applied" data-testid="group-my-application">
              <div className="muted small">Sent {fmtDateLong(g.myApplication.appliedAt)}</div>
              {g.myApplication.note ? <p className="gs-note">“{g.myApplication.note}”</p> : <p className="muted small" style={{ margin: 0 }}>You didn’t add a note.</p>}
            </div>
          )}
          <Button variant="secondary" size="sm" loading={leave.isPending} onClick={() => leave.mutate(undefined, { onSuccess: () => toast('Application withdrawn.'), onError: fail })} data-testid="group-withdraw">Withdraw my application</Button>
        </Card>
      )}
      {dreamer && (!g.myStatus || g.myStatus === 'declined') && (
        <Card data-testid="group-apply-card">
          {g.myStatus === 'declined' && <p className="muted small" style={{ marginTop: 0 }}>Your last application wasn’t accepted this time.{g.accepting ? ' You’re welcome to apply again.' : ''}</p>}
          {g.accepting ? (
            <form className="stack" onSubmit={(e) => { e.preventDefault(); apply.mutate({ note }, { onSuccess: () => toast('Application sent.'), onError: fail }); }}>
              <Field label="Why would you like to join? (optional)" htmlFor="gs-apply-note" hint={`Only ${g.facilitator.name} and the Director see this.`}>
                <TextArea id="gs-apply-note" value={note} rows={3} maxLength={1000} onChange={(e) => setNote(e.target.value)} data-testid="group-apply-note" />
              </Field>
              <div><Button type="submit" variant="primary" loading={apply.isPending} data-testid="group-apply">Apply to join</Button></div>
            </form>
          ) : <p className="muted" style={{ margin: 0 }}>This group isn’t taking applications right now.</p>}
        </Card>
      )}
      {!dreamer && <Card soft><p className="muted" style={{ margin: 0 }}>{g.facilitator.name} runs this group. Its applications, members and sessions are theirs to manage.</p></Card>}
      {g.flow.length > 0 && (
        <Card data-testid="group-flow-preview">
          <CardHead title="What a session looks like" sub={g.description ? undefined : `${g.facilitator.name} will tell you when and where the group meets.`} />
          <PartList blocks={g.flow} bodies />
        </Card>
      )}
      <ConfirmDialog open={confirmLeave} onClose={() => setConfirmLeave(false)} title="Leave this group?" body="You can apply again later if it’s still open." confirmLabel="Leave" danger loading={leave.isPending}
        onConfirm={() => leave.mutate(undefined, { onSuccess: () => { toast('You’ve left the group.'); nav('/groups'); }, onError: fail })} />
    </>
  );
}

/** The facilitator's (or Director's) view. */
function ManageGroup({ g }: { g: GroupDetail }) {
  const { toast } = useToast();
  const update = useUpdateGroup(g.id);
  const decide = useDecideMember(g.id);
  const add = useAddMember(g.id);
  const [editing, setEditing] = useState(false);
  const [flowOpen, setFlowOpen] = useState(false);
  const [starting, setStarting] = useState(false);
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<{ blocks: PlanBlock[]; name: string } | null>(null);
  const [adding, setAdding] = useState(false);
  const [pick, setPick] = useState('');
  const [removing, setRemoving] = useState<{ userId: number; name: string } | null>(null);
  const candidates = useCandidates(g.id, adding);
  const fail = (err: Error) => toast(errorMessage(err), 'error');
  const applied = g.people.filter((p) => p.status === 'applied');
  const members = g.people.filter((p) => p.status === 'member');
  const declined = g.people.filter((p) => p.status === 'declined');
  const begin = () => setStarting(true);
  const restore = () => update.mutate({ archived: false }, { onSuccess: () => toast('Group restored.'), onError: fail });
  const mine = (candidates.data ?? []).filter((c) => c.mine);
  const others = (candidates.data ?? []).filter((c) => !c.mine);
  const option = (c: { userId: number; name: string }) => <option key={c.userId} value={c.userId}>{c.name}</option>;
  const addPicked = (e: React.FormEvent) => {
    e.preventDefault();
    const who = candidates.data?.find((c) => String(c.userId) === pick);
    if (!who) return;
    add.mutate(who.userId, { onSuccess: () => { setPick(''); setAdding(false); toast(`${who.name} added to the group.`); }, onError: fail });
  };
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
            : !g.archivedAt && <Button variant="primary" onClick={begin} data-testid="start-session"><IconPlay /> Start a session</Button>}
        </>}
      />
      {g.archivedAt && <Card soft className="gs-archived"><div className="split"><span className="muted split-text">This group is archived. Dreamers no longer see it.</span><span className="split-actions"><Button size="sm" variant="secondary" onClick={restore}>Restore</Button></span></div></Card>}
      <LiveBanner g={g} />
      <div className="gs-manage">
        <div className="stack">
          {applied.length > 0 && (
            <Card data-testid="group-applications">
              <CardHead title={`Applications (${applied.length})`} sub="Accept the dreamers who will be part of this group." />
              <ul className="gs-people">
                {applied.map((p) => (
                  <li key={p.userId} className="gs-applicant" data-testid="group-applicant">
                    <div className="gs-person"><Avatar initials={p.initials} size="sm" /><div><div className="gs-person-name">{p.name}{p.isDummy && <> <DummyTag /></>}</div><div className="muted small">Applied {fmtDate(p.appliedAt)}</div></div></div>
                    {p.note && <div className="gs-note">“{p.note}”</div>}
                    <div className="gs-door-btns">
                      <Button variant="primary" aria-label={`Accept ${p.name}`} onClick={() => decide.mutate({ userId: p.userId, status: 'member' }, { onSuccess: () => toast(`${p.name} is in the group.`), onError: fail })} data-testid="accept-applicant">Accept</Button>
                      <Button variant="ghost" aria-label={`Decline ${p.name}`} onClick={() => decide.mutate({ userId: p.userId, status: 'declined' }, { onSuccess: () => toast(`${p.name}’s application declined.`, 'success', { action: { label: 'Undo', onClick: () => decide.mutate({ userId: p.userId, status: 'member' }, { onSuccess: () => toast(`${p.name} is in the group.`), onError: fail }) } }), onError: fail })} data-testid="decline-applicant">Decline</Button>
                    </div>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <Card data-testid="group-members">
            <CardHead title={`Members (${members.length})`} actions={<Button size="sm" variant="secondary" onClick={() => setAdding((a) => !a)} data-testid="add-member-toggle"><IconPlus /> Add a dreamer</Button>} />
            {adding && (
              <form className="gs-add" onSubmit={addPicked}>
                <label htmlFor="gs-add-pick" className="gs-add-label">Dreamer to add</label>
                <div className="row">
                  <select id="gs-add-pick" value={pick} onChange={(e) => setPick(e.target.value)} data-testid="add-member-select">
                    <option value="">{candidates.isLoading ? 'Loading…' : candidates.data?.length ? 'Choose a dreamer…' : 'Everyone is already in'}</option>
                    {/* The coach's own dreamers first; without any, one plain list. */}
                    {mine.length > 0 ? <><optgroup label="My dreamers">{mine.map(option)}</optgroup>{others.length > 0 && <optgroup label="Other dreamers">{others.map(option)}</optgroup>}</> : others.map(option)}
                  </select>
                  <Button type="submit" variant="primary" disabled={!pick} loading={add.isPending} data-testid="add-member">Add</Button>
                </div>
                <p className="muted small gs-add-hint">They join straight away, without applying.</p>
              </form>
            )}
            {!members.length ? <p className="muted" style={{ margin: 0 }}>No members yet. Accept an application, or add a dreamer directly.</p> : (
              <ul className="gs-people">
                {members.map((p) => (
                  <li key={p.userId} className="split" data-testid="group-member">
                    <div className="split-text gs-person"><Avatar initials={p.initials} size="sm" />{p.dreamerId ? <Link to={staffDreamerPath(p.dreamerId)} className="gs-person-name hit">{p.name}</Link> : <span className="gs-person-name">{p.name}</span>}{p.isDummy && <DummyTag />}</div>
                    <div className="split-actions"><Button size="sm" variant="ghost" aria-label={`Remove ${p.name}`} onClick={() => setRemoving(p)}>Remove</Button></div>
                  </li>
                ))}
              </ul>
            )}
            {declined.length > 0 && (
              <details className="gs-declined"><summary className="muted small">{plural(declined.length, 'declined application')}</summary>
                <ul className="gs-people">{declined.map((p) => (<li key={p.userId} className="split"><div className="split-text gs-person"><Avatar initials={p.initials} size="sm" /><span className="gs-person-name">{p.name}</span>{p.isDummy && <DummyTag />}</div><div className="split-actions"><Button size="sm" variant="ghost" aria-label={`Accept ${p.name} after all`} onClick={() => decide.mutate({ userId: p.userId, status: 'member' }, { onSuccess: () => toast(`${p.name} is in the group.`), onError: fail })}>Accept after all</Button></div></li>))}</ul>
              </details>
            )}
          </Card>
          <Card data-testid="group-sessions">
            <CardHead title="Sessions" sub={g.sessions.length ? undefined : 'Attendance and ratings are kept here.'} />
            {!g.sessions.length && (
              <div className="split gs-none" data-testid="group-no-sessions">
                <div className="split-text"><b>No sessions yet.</b><div className="muted small">{g.archivedAt ? 'Restore the group to start one.' : 'Start one when the group is together. Members ask to join and you let them in.'}</div></div>
                {!g.archivedAt && <div className="split-actions"><Button variant="secondary" onClick={begin}><IconPlay /> Start a session</Button></div>}
              </div>
            )}
            {g.sessions.length > 0 && (
              <ul className="gs-sessions">
                {g.sessions.map((s) => (
                  <li key={s.id}>
                    <Link to={sessionRoomPath(s.id)} className="gs-session-row split" data-testid="group-session-row">
                      <span className="split-text"><b>{s.title}</b><span className="muted small"> · {fmtDateLong(s.startedAt)}</span></span>
                      <span className="split-actions">{s.status === 'live' ? <LiveChip /> : <span className="muted small">{plural(s.attended, 'person', 'people')} attended{s.averageRating != null ? <> · <b className="gs-avg">{s.averageRating}</b>/10 from {plural(s.ratings, 'rating')}</> : ''}</span>}<IconArrowRight /></span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
        <Card className="gs-flow-card" data-testid="group-flow">
          <CardHead title="Session plan" sub="Every session starts from this unless you choose another plan. Sessions already held keep the plan they ran with." actions={<Button size="sm" variant="secondary" onClick={() => setFlowOpen(true)} data-testid="edit-flow"><IconEdit /> Edit</Button>} />
          <PartList blocks={g.flow} />
          <div className="plan-group-actions">
            <Button size="sm" variant="secondary" onClick={() => setPicking(true)} data-testid="group-pick-plan">Use a different plan</Button>
            <Link to="/groups/plans" className="plan-text-link">My session plans</Link>
          </div>
          {!g.archivedAt && <Button variant="ghost" size="sm" onClick={() => update.mutate({ archived: true }, { onSuccess: () => toast('Group archived. Dreamers no longer see it.', 'success', { action: { label: 'Undo', onClick: restore } }), onError: fail })} data-testid="archive-group">Archive this group</Button>}
        </Card>
      </div>
      <GroupFormDialog open={editing} onClose={() => setEditing(false)} group={g} />
      <PlanEditorDialog open={flowOpen} onClose={() => setFlowOpen(false)} blocks={g.flow} saving={update.isPending} fac={g.facilitator.name.split(' ')[0]} note="This is the group’s usual plan. Sessions already held keep the plan they ran with."
        onSave={(flow) => update.mutate({ flow }, { onSuccess: () => { toast('Plan saved.'); setFlowOpen(false); }, onError: fail })} />
      <StartSessionDialog open={starting} onClose={() => setStarting(false)} group={g} />
      <PlanPickerDialog open={picking} onClose={() => setPicking(false)} onPick={(blocks, name) => { setPicking(false); setPicked({ blocks, name }); }} />
      <ConfirmDialog open={!!picked} onClose={() => setPicked(null)} title={`Replace this group’s plan with “${picked?.name ?? ''}”?`} body="Sessions already held are not changed." confirmLabel="Replace the plan" loading={update.isPending}
        onConfirm={() => picked && update.mutate({ flow: picked.blocks }, { onSuccess: () => { toast(`This group now uses “${picked.name}”.`); setPicked(null); }, onError: fail })} />
      <ConfirmDialog open={!!removing} onClose={() => setRemoving(null)} title={`Remove ${removing?.name ?? ''}?`} body="They will no longer see this group’s sessions. Their past attendance is kept." confirmLabel="Remove" danger loading={decide.isPending}
        onConfirm={() => removing && decide.mutate({ userId: removing.userId, status: 'removed' }, { onSuccess: () => { toast(`${removing.name} removed from the group.`); setRemoving(null); }, onError: fail })} />
    </>
  );
}
