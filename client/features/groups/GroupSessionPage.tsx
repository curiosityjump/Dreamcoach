import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { Avatar, Button, Card, CardHead, Chip, ConfirmDialog, EmptyState, Field, LoadingPage, TextArea } from '@/components/ui';
import { IconArrowLeft, IconArrowRight, IconCheck, IconClock, IconEdit, IconSparkle, IconUsers } from '@/components/icons';
import { useToast } from '@/components/toast';
import { errorMessage } from '@/api/client';
import { KIND_NAME, useDecideAttendee, useGroupSession, useJoinSession, useMarkCheckedIn, useRateSession, useUpdateSession } from '@/api/groupHooks';
import { fmtDateLong, fmtTime, firstName, plural } from '@/lib/format';
import { FlowEditor } from './FlowEditor';
import type { GroupSessionView } from '@shared/types';

/** /groups/session/:sid — the room for one meeting of a group. */
export function GroupSessionPage() {
  const { sid } = useParams();
  const session = useGroupSession(Number(sid));
  if (session.isLoading) return <LoadingPage />;
  const s = session.data;
  if (!s) return <div className="page page-narrow"><Card><EmptyState icon={<IconUsers />} title="Session not found" action={<Link to="/groups" className="btn btn-secondary">Groups</Link>}>Only members of the group can open its sessions.</EmptyState></Card></div>;
  return (
    <div className={`page${s.canManage ? '' : ' page-narrow'}`} data-testid="group-session">
      <Link to={`/groups/${s.group.id}`} className="gs-back"><IconArrowLeft /> {s.group.name}</Link>
      <header className="gs-room-head">
        <div>
          <div className="eyebrow">{KIND_NAME[s.group.kind]}</div>
          <h1>{s.title}</h1>
          <div className="muted small">{fmtDateLong(s.startedAt)} · started {fmtTime(s.startedAt)}{s.endedAt ? ` · ended ${fmtTime(s.endedAt)}` : ''} · with {s.facilitator.name}</div>
        </div>
        {s.status === 'live' ? <span className="gs-live"><span className="gs-live-dot" /> Live</span> : <Chip className="chip-muted">Ended</Chip>}
      </header>
      {s.canManage ? <FacilitatorRoom s={s} /> : <MemberRoom s={s} />}
    </div>
  );
}

/** The steps of the flow, with the one the group is on. */
function FlowRail({ s, onPick }: { s: GroupSessionView; onPick?: (i: number) => void }) {
  const rail = useRef<HTMLOListElement>(null);
  // On a phone the steps scroll sideways: keep the one the group is on in view.
  useEffect(() => {
    const el = rail.current; const cur = el?.querySelector<HTMLElement>('[aria-current]');
    if (el && cur) el.scrollTo({ left: cur.offsetLeft - el.offsetLeft - (el.clientWidth - cur.clientWidth) / 2 });
  }, [s.currentStep, s.flow.length]);
  return (
    <ol className="gs-rail" ref={rail} data-testid="session-flow">
      {s.flow.map((step, i) => {
        const state = s.status === 'ended' || i < s.currentStep ? 'done' : i === s.currentStep ? 'current' : 'next';
        const inner = <><span className="gs-rail-dot">{state === 'done' ? <IconCheck /> : i + 1}</span><span className="gs-rail-title">{step.title}</span></>;
        return (
          <li key={step.id} className={`gs-rail-step is-${state}`} aria-current={state === 'current' ? 'step' : undefined}>
            {onPick && s.status === 'live' ? <button type="button" onClick={() => onPick(i)} data-testid="flow-step">{inner}</button> : <span className="gs-rail-static">{inner}</span>}
          </li>
        );
      })}
    </ol>
  );
}

/* ---------- Facilitator ---------- */

function FacilitatorRoom({ s }: { s: GroupSessionView }) {
  const { toast } = useToast();
  const update = useUpdateSession(s.id);
  const decide = useDecideAttendee(s.id);
  const [editFlow, setEditFlow] = useState(false);
  const [ending, setEnding] = useState(false);
  const fail = (err: Error) => toast(errorMessage(err), 'error');
  const live = s.status === 'live';
  const step = s.flow[s.currentStep];
  const waiting = s.attendees.filter((a) => a.status === 'requested');
  const here = s.attendees.filter((a) => a.status === 'approved');
  const declined = s.attendees.filter((a) => a.status === 'declined');
  const checkedIn = here.filter((a) => a.checkedIn).length;
  const rated = here.filter((a) => a.rating != null);
  const go = (i: number) => update.mutate({ currentStep: i }, { onError: fail });
  const last = s.currentStep >= s.flow.length - 1;
  return (
    <div className="gs-room">
      <div className="stack">
        <Card data-testid="facilitator-flow">
          <div className="spread gs-flow-head">
            <h2 className="gs-h2">Session flow</h2>
            {live && <Button size="sm" variant="secondary" onClick={() => setEditFlow(true)} data-testid="session-edit-flow"><IconEdit /> Edit flow</Button>}
          </div>
          <FlowRail s={s} onPick={go} />
          {live && step && (
            <div className="gs-stage" data-testid="current-step">
              <div className="gs-step-kind">Step {s.currentStep + 1} of {s.flow.length}</div>
              <h3>{step.title}</h3>
              {step.body && <p className="gs-stage-body">{step.body}</p>}
              {step.type === 'checkin' && <p className="gs-stage-stat" data-testid="checkin-count">{here.length ? <><b>{checkedIn}</b> of {here.length} checked in</> : 'Let people in to begin.'}<span className="muted small"> · you see who has checked in, never what they rated</span></p>}
              {step.type === 'wrapup' && <p className="gs-stage-stat" data-testid="rating-count"><b>{rated.length}</b> of {here.length} have rated{s.averageRating != null ? <> · average <b>{s.averageRating}</b>/10</> : ''}</p>}
              <div className="row gs-stage-btns">
                <Button variant="secondary" disabled={s.currentStep === 0 || update.isPending} onClick={() => go(s.currentStep - 1)} data-testid="prev-step"><IconArrowLeft /> Back</Button>
                {last
                  ? <Button variant="primary" onClick={() => setEnding(true)} data-testid="end-session">End the session</Button>
                  : <Button variant="primary" disabled={update.isPending} onClick={() => go(s.currentStep + 1)} data-testid="next-step">Next: {s.flow[s.currentStep + 1]!.title} <IconArrowRight /></Button>}
              </div>
            </div>
          )}
          {!live && (
            <div className="gs-stage" data-testid="session-summary">
              <h3>Session ended</h3>
              <p className="gs-stage-stat">{plural(here.length, 'person', 'people')} attended{s.averageRating != null ? <> · rated <b className="gs-avg">{s.averageRating}</b>/10 on average ({plural(rated.length, 'rating')})</> : ' · no ratings yet'}</p>
              <p className="muted small">People who attended can still add or change their rating for a day.</p>
              <Button size="sm" variant="ghost" onClick={() => update.mutate({ status: 'live' }, { onError: fail })} data-testid="reopen-session">Reopen the session</Button>
            </div>
          )}
        </Card>
        {rated.length > 0 && (
          <Card data-testid="session-ratings">
            <CardHead title="How valuable was it?" sub={`${plural(rated.length, 'rating')}${s.averageRating != null ? ` · average ${s.averageRating}/10` : ''}`} />
            <ul className="gs-ratings">
              {rated.map((a) => (<li key={a.userId}><span className="gs-rating-num">{a.rating}</span><div><div className="gs-person-name">{a.name}</div>{a.ratingComment && <div className="gs-note">“{a.ratingComment}”</div>}</div></li>))}
            </ul>
          </Card>
        )}
      </div>
      <div className="stack">
        {live && (
          <Card className={waiting.length ? 'gs-door has-waiting' : 'gs-door'} data-testid="session-door">
            <CardHead title={waiting.length ? `Asking to join (${waiting.length})` : 'At the door'} sub={waiting.length ? 'Let in the people who are actually here.' : 'Members who ask to join appear here.'} />
            {waiting.length > 0 && (
              <ul className="gs-people">
                {waiting.map((a) => (
                  <li key={a.userId} data-testid="join-request">
                    <Avatar initials={a.initials} size="sm" /><div className="grow gs-person-name">{a.name}</div>
                    <span className="row gs-person-btns">
                      <Button size="sm" variant="primary" onClick={() => decide.mutate({ userId: a.userId, status: 'approved' }, { onError: fail })} data-testid="approve-join">Let in</Button>
                      <Button size="sm" variant="ghost" onClick={() => decide.mutate({ userId: a.userId, status: 'declined' }, { onError: fail })} data-testid="decline-join">Not here</Button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}
        <Card data-testid="session-room">
          <CardHead title={`${live ? 'In the room' : 'Attended'} (${here.length})`} />
          {!here.length ? <p className="muted" style={{ margin: 0 }}>Nobody yet.</p> : (
            <ul className="gs-people">
              {here.map((a) => (
                <li key={a.userId} data-testid="room-person">
                  <Avatar initials={a.initials} size="sm" /><div className="grow gs-person-name">{a.name}</div>
                  <span className="row gs-marks">
                    <span className={`gs-mark${a.checkedIn ? ' is-on' : ''}`} title={a.checkedIn ? 'Checked in' : 'Not checked in yet'}><IconCheck /> Check-in</span>
                    <span className={`gs-mark${a.rating != null ? ' is-on' : ''}`} title={a.rating != null ? `Rated ${a.rating}/10` : 'Not rated yet'}>{a.rating != null ? `${a.rating}/10` : 'Rating'}</span>
                    {live && <Button size="sm" variant="ghost" onClick={() => decide.mutate({ userId: a.userId, status: 'declined' }, { onError: fail })}>Remove</Button>}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        {live && (s.notHere.length > 0 || declined.length > 0) && (
          <Card soft data-testid="session-absent">
            <CardHead title="Not in the session" sub="Someone here without the app open? Mark them present." />
            <ul className="gs-people">
              {[...declined.map((a) => ({ userId: a.userId, name: a.name })), ...s.notHere].map((m) => (
                <li key={m.userId}><div className="grow gs-person-name">{m.name}</div><Button size="sm" variant="secondary" onClick={() => decide.mutate({ userId: m.userId, status: 'approved' }, { onError: fail })} data-testid="mark-present">Mark present</Button></li>
              ))}
            </ul>
          </Card>
        )}
      </div>
      <FlowEditor open={editFlow} onClose={() => setEditFlow(false)} flow={s.flow} saving={update.isPending} title="Edit today’s flow" note="Changes apply to this session only. The group’s usual flow stays as it is."
        onSave={(flow) => update.mutate({ flow }, { onSuccess: () => { toast('Flow updated.'); setEditFlow(false); }, onError: fail })} />
      <ConfirmDialog open={ending} onClose={() => setEnding(false)} title="End the session?" confirmLabel="End session" loading={update.isPending}
        body={rated.length < here.length ? `${here.length - rated.length} of ${here.length} haven’t rated yet. They can still rate for a day after it ends.` : 'Attendance and ratings are saved with the group.'}
        onConfirm={() => update.mutate({ status: 'ended' }, { onSuccess: () => setEnding(false), onError: fail })} />
    </div>
  );
}

/* ---------- Member ---------- */

function MemberRoom({ s }: { s: GroupSessionView }) {
  const { toast } = useToast();
  const join = useJoinSession(s.id);
  const mark = useMarkCheckedIn(s.id);
  const fail = (err: Error) => toast(errorMessage(err), 'error');
  const live = s.status === 'live';
  const fac = firstName(s.facilitator.name);

  if (s.me?.status !== 'approved') {
    if (!live) return <Card><EmptyState icon={<IconClock />} title="This session has ended">You weren’t marked as attending this one.</EmptyState></Card>;
    if (s.me?.status === 'requested') return (
      <Card className="gs-wait" data-testid="join-waiting" aria-live="polite">
        <span className="gs-wait-pulse" />
        <h2>Waiting for {fac} to let you in</h2>
        <p className="muted">This page opens up by itself as soon as you’re in. No need to refresh.</p>
      </Card>
    );
    return (
      <Card className="gs-wait" data-testid="join-ask">
        <h2>{s.me?.status === 'declined' ? 'You weren’t let in' : `${s.group.name} is meeting now`}</h2>
        <p className="muted">{s.me?.status === 'declined' ? `If you’re in the room, ask again and let ${fac} know.` : `If you’re there, ask to join and ${fac} will let you in.`}</p>
        <Button variant="primary" size="lg" loading={join.isPending} onClick={() => join.mutate(undefined, { onError: fail })} data-testid="request-join">{s.me?.status === 'declined' ? 'Ask again' : 'Ask to join'}</Button>
      </Card>
    );
  }

  const step = s.flow[s.currentStep];
  const atWrapUp = !live || step?.type === 'wrapup';
  const checkin = s.flow.find((f) => f.type === 'checkin');
  const wrapup = s.flow.find((f) => f.type === 'wrapup');
  return (
    <div className="stack" data-testid="member-room">
      <Card><FlowRail s={s} />
        {live && step?.type === 'content' && (
          <div className="gs-stage" data-testid="current-step"><div className="gs-step-kind">Now</div><h3>{step.title}</h3>{step.body && <p className="gs-stage-body">{step.body}</p>}</div>
        )}
      </Card>
      {(live || s.me.checkedIn) && (
        <Card className={live && step?.type === 'checkin' && !s.me.checkedIn ? 'gs-focus' : ''} data-testid="member-checkin">
          {s.me.checkedIn ? (
            <div className="row gs-done"><span className="gs-done-tick"><IconCheck /></span><div><b>You’ve checked in</b><div className="muted small">{fac} can see that you did, not what you rated.</div></div></div>
          ) : (
            <>
              <CardHead title={checkin?.title ?? 'Check in'} sub={checkin?.body} />
              <p className="muted small">This is your usual self check-in. It’s saved to your own record with your own privacy choices. The group only sees that you’ve done it.</p>
              <div className="row-wrap">
                <Link to={`/check-in?groupSession=${s.id}`} className="btn btn-primary" data-testid="session-checkin"><IconSparkle /> Do my check-in</Link>
                <Button variant="ghost" loading={mark.isPending} onClick={() => mark.mutate(undefined, { onError: fail })} data-testid="session-checkin-skip">I’ve already checked in today</Button>
              </div>
            </>
          )}
        </Card>
      )}
      {atWrapUp ? <RatingCard s={s} title={wrapup?.title ?? 'Wrap up'} body={wrapup?.body ?? ''} /> : (
        <Card soft><p className="muted" style={{ margin: 0 }}>At the end, you’ll rate how valuable the session was for you.</p></Card>
      )}
    </div>
  );
}

function RatingCard({ s, title, body }: { s: GroupSessionView; title: string; body: string }) {
  const { toast } = useToast();
  const rate = useRateSession(s.id);
  const [value, setValue] = useState<number | null>(s.me?.rating ?? null);
  const [comment, setComment] = useState(s.me?.ratingComment ?? '');
  const [editing, setEditing] = useState(s.me?.rating == null);
  if (!editing && s.me?.rating != null) return (
    <Card data-testid="member-rated">
      <div className="row gs-done"><span className="gs-rating-num">{s.me.rating}</span><div className="grow"><b>Thanks — you rated this session {s.me.rating}/10</b>{s.me.ratingComment && <div className="gs-note">“{s.me.ratingComment}”</div>}</div><Button size="sm" variant="ghost" onClick={() => setEditing(true)}>Change</Button></div>
    </Card>
  );
  return (
    <Card className="gs-focus" data-testid="member-rating">
      <CardHead title={title} sub={body || 'How valuable was today’s session for you?'} />
      <form onSubmit={(e) => { e.preventDefault(); if (value != null) rate.mutate({ value, comment }, { onSuccess: () => { toast('Thanks for rating the session.'); setEditing(false); }, onError: (err) => toast(errorMessage(err), 'error') }); }}>
        <div className="gs-scale" role="radiogroup" aria-label="Session value, 0 to 10">
          {Array.from({ length: 11 }, (_, n) => (
            <button key={n} type="button" role="radio" aria-checked={value === n} className={value === n ? 'is-on' : ''} onClick={() => setValue(n)} data-testid={`rate-${n}`}>{n}</button>
          ))}
        </div>
        <div className="spread muted small gs-scale-ends"><span>Not valuable</span><span>Extremely valuable</span></div>
        <Field label="Anything you’d like to add? (optional)" hint={`Shared with ${firstName(s.facilitator.name)} and the Director.`}><TextArea value={comment} rows={2} maxLength={1000} onChange={(e) => setComment(e.target.value)} data-testid="rating-comment" /></Field>
        <Button type="submit" variant="primary" disabled={value == null} loading={rate.isPending} data-testid="submit-rating" style={{ marginTop: 12 }}>Send my rating</Button>
      </form>
    </Card>
  );
}
