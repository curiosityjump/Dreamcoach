import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { Avatar, Button, Card, CardHead, Chip, ConfirmDialog, EmptyState, Field, LoadingPage, RatingInput, TextArea } from '@/components/ui';
import { IconArrowLeft, IconArrowRight, IconCheck, IconClock, IconEdit, IconSparkle, IconUsers } from '@/components/icons';
import { useToast } from '@/components/toast';
import { errorMessage } from '@/api/client';
import { KIND_NAME, RATING_WINDOW, useDecideAttendee, useGroupSession, useJoinSession, useMarkCheckedIn, useRateSession, useUpdateSession, type GroupSessionRoom } from '@/api/groupHooks';
import { fmtDateLong, fmtTime, firstName, plural } from '@/lib/format';
import { announce } from '@/lib/page';
import { FlowEditor } from './FlowEditor';

/** Ids of the places focus moves to when the thing a person just pressed goes away. */
const STEP_TITLE = 'gs-step-title';
const WAIT_TITLE = 'gs-wait-title';
const CHECKED_IN = 'gs-checked-in';
const RATED = 'gs-rated';
const RATE_TITLE = 'gs-rate-title';
const ROOM_TITLE = 'gs-room-title';

const stepLine = (s: GroupSessionRoom) => `Step ${s.currentStep + 1} of ${s.flow.length}: ${s.flow[s.currentStep]?.title ?? ''}`;

/**
 * Pressing a button here often removes it (Ask to join, Let in, Send my rating). Call the returned function
 * with the id of what replaces it and focus lands there as soon as it is on screen, instead of falling to the page.
 */
function useFocusWhenShown() {
  const want = useRef<string | null>(null);
  useEffect(() => {
    if (!want.current) return;
    const el = document.getElementById(want.current);
    if (el) { want.current = null; el.focus(); }
  });
  return (id: string | null) => { want.current = id; };
}

/** Says each step change out loud for screen readers: the page changes under people without them doing anything. */
function useStepAnnouncer(s: GroupSessionRoom, inRoom: boolean) {
  const prev = useRef<{ step: number; title: string; live: boolean; inRoom: boolean } | null>(null);
  const title = s.flow[s.currentStep]?.title ?? '';
  const live = s.status === 'live';
  useEffect(() => {
    const was = prev.current;
    prev.current = { step: s.currentStep, title, live, inRoom };
    if (!was || !was.inRoom || !inRoom) return;
    if (was.live && !live) announce('The session has ended.');
    else if (!was.live && live) announce(`The session is open again. ${stepLine(s)}`);
    else if (live && (was.step !== s.currentStep || was.title !== title)) announce(`Now: ${title}, step ${s.currentStep + 1} of ${s.flow.length}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.currentStep, title, live, inRoom, s.flow.length]);
}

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

/** The steps of the flow, with the one the group is on. On a phone only the numbers show; the step's name is printed under the strip. */
function FlowRail({ s, onPick }: { s: GroupSessionRoom; onPick?: (i: number) => void }) {
  const rail = useRef<HTMLOListElement>(null);
  // With many steps the strip scrolls sideways: keep the one the group is on in view, and go back to the start once it has ended.
  useEffect(() => {
    const el = rail.current; const cur = el?.querySelector<HTMLElement>('[aria-current]');
    if (!el) return;
    el.scrollTo({ left: cur ? cur.offsetLeft - el.offsetLeft - (el.clientWidth - cur.clientWidth) / 2 : 0 });
  }, [s.currentStep, s.flow.length, s.status]);
  return (
    <ol className="gs-rail scroll-cue" ref={rail} data-testid="session-flow" aria-label="Steps of this session">
      {s.flow.map((step, i) => {
        const state = s.status === 'ended' || i < s.currentStep ? 'done' : i === s.currentStep ? 'current' : 'next';
        const inner = (
          <>
            <span className="gs-rail-dot">{state === 'done' ? <IconCheck /> : i + 1}</span>
            <span className="gs-rail-title">{step.title}</span>
            {state !== 'next' && <span className="sr-only">, {state === 'done' ? 'done' : 'current step'}</span>}
          </>
        );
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

function FacilitatorRoom({ s }: { s: GroupSessionRoom }) {
  const { toast } = useToast();
  const update = useUpdateSession(s.id);
  const decide = useDecideAttendee(s.id);
  const focusWhenShown = useFocusWhenShown();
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
  useStepAnnouncer(s, true);

  // Someone new at the door is said out loud straight away: the facilitator is looking at the step, not the list.
  const known = useRef<Set<number> | null>(null);
  const waitingKey = waiting.map((a) => a.userId).join(',');
  useEffect(() => {
    const fresh = known.current ? waiting.filter((a) => !known.current!.has(a.userId)) : [];
    known.current = new Set(waiting.map((a) => a.userId));
    if (fresh.length) announce(`${fresh.map((a) => a.name).join(' and ')} ${fresh.length === 1 ? 'is' : 'are'} asking to join.`, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waitingKey]);

  const letIn = (a: { userId: number; name: string }) => {
    focusWhenShown(ROOM_TITLE);
    decide.mutate({ userId: a.userId, status: 'approved' }, { onSuccess: () => announce(`${a.name} is in the room.`), onError: (err) => { focusWhenShown(null); fail(err); } });
  };
  const turnAway = (a: { userId: number; name: string }) => {
    focusWhenShown(ROOM_TITLE);
    decide.mutate({ userId: a.userId, status: 'declined' }, { onSuccess: () => announce(`${a.name} is not in the session.`), onError: (err) => { focusWhenShown(null); fail(err); } });
  };

  const door = live && (
    <Card className={waiting.length ? 'gs-door has-waiting' : 'gs-door'} data-testid="session-door">
      <CardHead title={waiting.length ? `Asking to join (${waiting.length})` : 'At the door'} sub={waiting.length ? 'Let in the people who are actually here.' : 'Members who ask to join appear here.'} />
      {waiting.length > 0 && (
        <ul className="gs-people">
          {waiting.map((a) => (
            <li key={a.userId} className="split" data-testid="join-request">
              <div className="split-text gs-person"><Avatar initials={a.initials} size="sm" /><span className="gs-person-name">{a.name}</span></div>
              <div className="split-actions gs-door-btns">
                <Button variant="primary" onClick={() => letIn(a)} aria-label={`Let ${a.name} in`} data-testid="approve-join">Let in</Button>
                <Button variant="ghost" onClick={() => turnAway(a)} aria-label={`${a.name} is not here`} data-testid="decline-join">Not here</Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );

  return (
    <div className="gs-room">
      {/* While someone is waiting the door sits above everything, where the facilitator is looking. */}
      {waiting.length > 0 && <div className="gs-room-top">{door}</div>}
      <div className="stack">
        <Card data-testid="facilitator-flow">
          <div className="split gs-flow-head">
            <h2 className="gs-h2 split-text">Session flow</h2>
            {live && <div className="split-actions"><Button size="sm" variant="secondary" onClick={() => setEditFlow(true)} data-testid="session-edit-flow"><IconEdit /> Edit flow</Button></div>}
          </div>
          <FlowRail s={s} onPick={go} />
          {live && step && (
            <div className="gs-stage" data-testid="current-step">
              <div className="gs-step-kind">Step {s.currentStep + 1} of {s.flow.length}</div>
              <h3 id={STEP_TITLE} tabIndex={-1}>{step.title}</h3>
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
              <p className="muted small">People who attended can still add or change their rating for {RATING_WINDOW}.</p>
              <Button size="sm" variant="ghost" onClick={() => update.mutate({ status: 'live' }, { onError: fail })} data-testid="reopen-session">Reopen the session</Button>
            </div>
          )}
        </Card>
        {rated.length > 0 && (
          <Card data-testid="session-ratings">
            <CardHead title="How valuable was it?" sub={`${plural(rated.length, 'rating')}${s.averageRating != null ? ` · average ${s.averageRating}/10` : ''}`} />
            <ul className="gs-ratings">
              {rated.map((a) => (<li key={a.userId}><span className="gs-rating-num">{a.rating}<span className="sr-only"> out of 10</span></span><div><div className="gs-person-name">{a.name}</div>{a.ratingComment && <div className="gs-note">“{a.ratingComment}”</div>}</div></li>))}
            </ul>
          </Card>
        )}
      </div>
      <div className="stack">
        {waiting.length === 0 && door}
        <Card data-testid="session-room">
          <CardHead title={<span id={ROOM_TITLE} tabIndex={-1}>{live ? 'In the room' : 'Attended'} ({here.length})</span>} />
          {!here.length ? <p className="muted" style={{ margin: 0 }}>Nobody yet.</p> : (
            <ul className="gs-people">
              {here.map((a) => (
                <li key={a.userId} className="split" data-testid="room-person">
                  <div className="split-text gs-person"><Avatar initials={a.initials} size="sm" /><span className="gs-person-name">{a.name}</span></div>
                  <div className="split-actions gs-marks">
                    <span className={`gs-mark${a.checkedIn ? ' is-on' : ''}`}>{a.checkedIn ? <><IconCheck /> Checked in</> : 'No check-in yet'}</span>
                    <span className={`gs-mark${a.rating != null ? ' is-on' : ''}`}>{a.rating != null ? `Rated ${a.rating}/10` : 'Not rated yet'}</span>
                    {live && <Button size="sm" variant="ghost" className="danger-gap" aria-label={`Remove ${a.name} from the session`} onClick={() => decide.mutate({ userId: a.userId, status: 'declined' }, { onSuccess: () => announce(`${a.name} removed from the session.`), onError: fail })}>Remove</Button>}
                  </div>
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
                <li key={m.userId} className="split">
                  <div className="split-text gs-person-name">{m.name}</div>
                  <div className="split-actions"><Button size="sm" variant="secondary" aria-label={`Mark ${m.name} present`} onClick={() => decide.mutate({ userId: m.userId, status: 'approved' }, { onSuccess: () => announce(`${m.name} is in the room.`), onError: fail })} data-testid="mark-present">Mark present</Button></div>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
      <FlowEditor open={editFlow} onClose={() => setEditFlow(false)} flow={s.flow} saving={update.isPending} title="Edit today’s flow" note="Changes apply to this session only. The group’s usual flow stays as it is."
        onSave={(flow) => update.mutate({ flow }, { onSuccess: () => { toast('Flow updated.'); setEditFlow(false); }, onError: fail })} />
      <ConfirmDialog open={ending} onClose={() => setEnding(false)} title="End the session?" confirmLabel="End session" loading={update.isPending}
        body={rated.length < here.length ? `${here.length - rated.length} of ${here.length} haven’t rated yet. They can still rate for ${RATING_WINDOW} after it ends.` : 'Attendance and ratings are saved with the group.'}
        onConfirm={() => update.mutate({ status: 'ended' }, { onSuccess: () => setEnding(false), onError: fail })} />
    </div>
  );
}

/* ---------- Member ---------- */

function MemberRoom({ s }: { s: GroupSessionRoom }) {
  const { toast } = useToast();
  const join = useJoinSession(s.id);
  const mark = useMarkCheckedIn(s.id);
  const focusWhenShown = useFocusWhenShown();
  const fail = (err: Error) => { focusWhenShown(null); toast(errorMessage(err), 'error'); };
  const live = s.status === 'live';
  const fac = firstName(s.facilitator.name);
  const status = s.me?.status ?? null;
  const inRoom = status === 'approved';

  // Being let in (or not) happens on the facilitator's screen. Say it here, and put focus on the step so a
  // screen-reader user is not left on a waiting card that no longer exists.
  const prevStatus = useRef<typeof status | undefined>(undefined);
  useEffect(() => {
    const was = prevStatus.current;
    prevStatus.current = status;
    if (was === undefined || was === status) return;
    if (status === 'approved') {
      announce(live ? `You’re in. ${stepLine(s)}` : 'You’re in.');
      document.getElementById(STEP_TITLE)?.focus();
    } else if (status === 'requested') announce(`Waiting for ${fac} to let you in.`);
    else if (status === 'declined') announce(was === 'approved' ? 'You’re no longer in this session.' : `You weren’t let in. If you’re in the room, ask again and let ${fac} know.`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);
  useStepAnnouncer(s, inRoom);

  if (!inRoom) {
    if (!live) return <Card><EmptyState icon={<IconClock />} title="This session has ended" action={<Link to={`/groups/${s.group.id}`} className="btn btn-secondary">Back to {s.group.name}</Link>}>You weren’t marked as attending this one.</EmptyState></Card>;
    if (status === 'requested') return (
      <Card className="gs-wait" data-testid="join-waiting">
        <span className="gs-wait-pulse" aria-hidden />
        <h2 id={WAIT_TITLE} tabIndex={-1}>Waiting for {fac} to let you in</h2>
        <p className="muted">This page opens up by itself as soon as you’re in. No need to refresh.</p>
      </Card>
    );
    return (
      <Card className="gs-wait" data-testid="join-ask">
        <h2>{status === 'declined' ? 'You weren’t let in' : `${s.group.name} is meeting now`}</h2>
        <p className="muted">{status === 'declined' ? `If you’re in the room, ask again and let ${fac} know.` : `If you’re there, ask to join and ${fac} will let you in.`}</p>
        <Button variant="primary" size="lg" loading={join.isPending} onClick={() => { focusWhenShown(WAIT_TITLE); join.mutate(undefined, { onError: fail }); }} data-testid="request-join">{status === 'declined' ? 'Ask again' : 'Ask to join'}</Button>
      </Card>
    );
  }

  const me = s.me!;
  const step = s.flow[s.currentStep];
  const atWrapUp = !live || step?.type === 'wrapup';
  const checkin = s.flow.find((f) => f.type === 'checkin');
  const wrapup = s.flow.find((f) => f.type === 'wrapup');
  const onCheckin = live && step?.type === 'checkin';
  return (
    <div className="stack" data-testid="member-room">
      <Card>
        <FlowRail s={s} />
        {live && step ? (
          <div className="gs-stage" data-testid="current-step">
            <div className="gs-step-kind">Now · step {s.currentStep + 1} of {s.flow.length}</div>
            <h2 id={STEP_TITLE} tabIndex={-1}>{step.title}</h2>
            {step.body && step.type !== 'wrapup' && <p className="gs-stage-body">{step.body}</p>}
          </div>
        ) : (
          <div className="gs-stage">
            <h2 id={STEP_TITLE} tabIndex={-1}>This session has ended</h2>
            <p className="gs-stage-body">{s.ratingOpen ? `You can add or change your rating for ${RATING_WINDOW}.` : 'Thanks for being part of it.'}</p>
          </div>
        )}
      </Card>
      {(live || me.checkedIn) && (
        <Card className={onCheckin && !me.checkedIn ? 'gs-focus' : ''} data-testid="member-checkin">
          {me.checkedIn ? (
            <div className="row gs-done"><span className="gs-done-tick"><IconCheck /></span><div><b id={CHECKED_IN} tabIndex={-1}>You’ve checked in</b><div className="muted small">{fac} can see that you did, not what you rated.</div></div></div>
          ) : (
            <>
              <CardHead title={onCheckin ? 'Your check-in' : checkin?.title ?? 'Check in'} sub={onCheckin ? undefined : checkin?.body} />
              <p className="muted small gs-checkin-note">This is your usual self check-in. It’s saved to your own record with your own privacy choices. The group only sees that you’ve done it.</p>
              <div className="row-wrap gs-checkin-btns">
                <Link to={`/check-in?groupSession=${s.id}`} className="btn btn-primary" data-testid="session-checkin"><IconSparkle /> Do my check-in</Link>
                <Button variant="ghost" loading={mark.isPending} onClick={() => { focusWhenShown(CHECKED_IN); mark.mutate(undefined, { onSuccess: () => announce('You’ve checked in.'), onError: fail }); }} data-testid="session-checkin-skip">I’ve already checked in today</Button>
              </div>
            </>
          )}
        </Card>
      )}
      {atWrapUp ? <RatingCard s={s} question={wrapup?.body ?? ''} /> : (
        <Card soft><p className="muted" style={{ margin: 0 }}>At the end, you’ll rate how valuable the session was for you.</p></Card>
      )}
    </div>
  );
}

function RatingCard({ s, question }: { s: GroupSessionRoom; question: string }) {
  const { toast } = useToast();
  const focusWhenShown = useFocusWhenShown();
  const rate = useRateSession(s.id);
  const [value, setValue] = useState<number | null>(s.me?.rating ?? null);
  const [comment, setComment] = useState(s.me?.ratingComment ?? '');
  const [editing, setEditing] = useState(s.me?.rating == null);
  const [error, setError] = useState('');
  // The server stops taking ratings a few days after the session ends (older servers do not say: assume open).
  const open = s.ratingOpen !== false;
  if (s.me?.rating != null && (!editing || !open)) return (
    <Card data-testid="member-rated">
      <div className="split gs-done">
        <div className="split-text gs-person"><span className="gs-rating-num" aria-hidden>{s.me.rating}</span><div><b id={RATED} tabIndex={-1}>Thanks. You rated this session {s.me.rating}/10</b>{s.me.ratingComment && <div className="gs-note">“{s.me.ratingComment}”</div>}</div></div>
        {open && <div className="split-actions"><Button size="sm" variant="ghost" onClick={() => { focusWhenShown(RATE_TITLE); setEditing(true); }}>Change<span className="sr-only"> my rating</span></Button></div>}
      </div>
    </Card>
  );
  if (!open) return <Card soft data-testid="rating-closed"><p className="muted" style={{ margin: 0 }}>Ratings for this session are closed.</p></Card>;
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (value == null) { setError('Choose a number from 0 to 10 first.'); return; }
    focusWhenShown(RATED);
    rate.mutate({ value, comment }, {
      onSuccess: () => { toast('Thanks for rating the session.'); setEditing(false); },
      onError: (err) => { focusWhenShown(null); toast(errorMessage(err), 'error'); },
    });
  };
  return (
    <Card className="gs-focus" data-testid="member-rating">
      <CardHead title={<span id={RATE_TITLE} tabIndex={-1}>Your rating</span>} />
      <form onSubmit={submit} className="gs-rate">
        <p id="gs-rate-q" className="gs-rate-q">{question || 'How valuable was today’s session for you?'}</p>
        <RatingInput value={value} onChange={(v) => { setValue(v); setError(''); }} labelledBy="gs-rate-q" lowLabel="Not valuable" highLabel="Extremely valuable" />
        {error && <p className="error" role="alert">{error}</p>}
        <Field label="Anything you’d like to add? (optional)" htmlFor="gs-rate-comment" hint={`Shared with ${firstName(s.facilitator.name)} and the Director.`}>
          <TextArea id="gs-rate-comment" value={comment} rows={2} maxLength={1000} onChange={(e) => setComment(e.target.value)} data-testid="rating-comment" />
        </Field>
        <div className="row-wrap">
          <Button type="submit" variant="primary" loading={rate.isPending} data-testid="submit-rating">Send my rating</Button>
          {s.me?.rating != null && <Button variant="ghost" onClick={() => { focusWhenShown(RATED); setEditing(false); setValue(s.me!.rating); setComment(s.me!.ratingComment); setError(''); }}>Keep my rating as it is</Button>}
        </div>
      </form>
    </Card>
  );
}
