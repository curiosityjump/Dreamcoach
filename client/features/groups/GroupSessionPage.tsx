import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { DummyTag } from '@/features/shared/DummyTag';
import { Avatar, Button, Card, CardHead, Chip, ConfirmDialog, Dropdown, EmptyState, Field, LoadingPage, Modal, ModalCancel, RatingInput, TextArea, TextInput } from '@/components/ui';
import { IconArrowLeft, IconArrowRight, IconChart, IconCheck, IconClock, IconEdit, IconLock, IconMore, IconSparkle, IconUnlock, IconUsers } from '@/components/icons';
import { useToast } from '@/components/toast';
import { ApiRequestError, errorMessage } from '@/api/client';
import {
  KIND_NAME, RATING_WINDOW, useBring, useDecideAttendee, useGroupSession, useJoinSession, useLockBlock, useMarkCheckedIn, useMoveGroup, useRateSession, useSavePlan,
  usePollAction, useSessionStale, useSetPosition, useUpdateSession, type GroupSessionRoom,
} from '@/api/groupHooks';
import { fmtDateLong, fmtTime, firstName, plural } from '@/lib/format';
import { announce } from '@/lib/page';
import { ContentPanel, Itinerary, PartBody, partBtnId } from './Itinerary';
import { PlanEditorDialog } from './PlanEditor';
import { PollAttendee, PollFacilitator, QuickPollDialog, type PollDrafts } from './PollPart';
import type { SavePlanBody, SessionBlock } from '@shared/types';

/** Ids of the places focus moves to when the thing a person just pressed goes away. */
const WAIT_TITLE = 'gs-wait-title';
const CHECKED_IN = 'gs-checked-in';
const RATED = 'gs-rated';
const RATE_TITLE = 'gs-rate-title';
const ROOM_TITLE = 'gs-room-title';
const IT_STATUS = 'it-status';

const indexOfBlock = (s: GroupSessionRoom, id: string | null) => s.flow.findIndex((b) => b.id === id);
const currentBlock = (s: GroupSessionRoom) => s.flow.find((b) => b.id === s.currentBlockId) ?? null;
const partLine = (s: GroupSessionRoom) => `part ${s.currentStep + 1} of ${s.flow.length}`;
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Bring a part's container into view. `nearest` leaves the page alone when the part is already on screen. */
function showPart(id: string, block: ScrollLogicalPosition = 'start') {
  document.querySelector<HTMLElement>(`[data-block="${CSS.escape(id)}"]`)?.scrollIntoView({ block, behavior: reducedMotion() ? 'auto' : 'smooth' });
}

/**
 * Pressing a button here often removes it (Ask to join, Let in, Next, Send my rating). Call the returned function
 * with the selector of what replaces it and focus lands there as soon as it is on screen, instead of falling to the page.
 */
function useFocusWhenShown() {
  const want = useRef<string | null>(null);
  useEffect(() => {
    if (!want.current) return;
    const el = document.querySelector<HTMLElement>(want.current);
    if (el) { want.current = null; el.focus({ preventScroll: true }); }
  });
  return (selector: string | null) => { want.current = selector; };
}

/** /groups/session/:sid — the room for one meeting of a group. */
export function GroupSessionPage() {
  const { sid } = useParams();
  const session = useGroupSession(Number(sid));
  const stale = useSessionStale(session);
  if (session.isLoading) return <LoadingPage />;
  const s = session.data;
  // Removed from the group, or the session is gone: the last picture of the room must not stay up.
  const gone = session.error instanceof ApiRequestError && (session.error.status === 404 || session.error.status === 403);
  if (!s || gone) return <div className="page page-narrow"><Card><EmptyState icon={<IconUsers />} title="Session not found" action={<Link to="/groups" className="btn btn-secondary">Groups</Link>}>Only members of the group can open its sessions.</EmptyState></Card></div>;
  return (
    <div className={`page gs-touch${s.canManage ? '' : ' page-narrow'}`} data-testid="group-session">
      <Link to={`/groups/${s.group.id}`} className="gs-back"><IconArrowLeft /> {s.group.name}</Link>
      <header className="gs-room-head">
        <div>
          <div className="eyebrow">{KIND_NAME[s.group.kind]}</div>
          <h1>{s.title}</h1>
          <div className="muted small">{fmtDateLong(s.startedAt)} · started {fmtTime(s.startedAt)}{s.endedAt ? ` · ended ${fmtTime(s.endedAt)}` : ''} · with {s.facilitator.name}</div>
        </div>
        {s.status === 'live' ? <span className="gs-live"><span className="gs-live-dot" /> Live</span> : <Chip className="chip-muted">Ended</Chip>}
      </header>
      {stale && <p className="callout callout-gold it-stale" role="status" data-testid="session-stale">Trying to reconnect. What you see may be a few moments old.</p>}
      {s.canManage ? <FacilitatorRoom s={s} /> : <MemberRoom s={s} />}
    </div>
  );
}

/* ---------- Facilitator ---------- */

function FacilitatorRoom({ s }: { s: GroupSessionRoom }) {
  const { toast } = useToast();
  const update = useUpdateSession(s.id);
  const move = useMoveGroup(s.id);
  const decide = useDecideAttendee(s.id);
  const bring = useBring(s.id);
  const lock = useLockBlock(s.id);
  const focusWhenShown = useFocusWhenShown();
  const [editPlan, setEditPlan] = useState(false);
  const [quick, setQuick] = useState(false);
  const [saving, setSaving] = useState(false);
  const [ending, setEnding] = useState(false);
  const [editError, setEditError] = useState('');
  const [removing, setRemoving] = useState<{ userId: number; name: string } | null>(null);
  const pollAct = usePollAction(s.id);
  const fail = (err: Error) => { focusWhenShown(null); toast(errorMessage(err), 'error'); };
  const live = s.status === 'live';
  const cur = currentBlock(s);
  const waiting = s.attendees.filter((a) => a.status === 'requested');
  const here = s.attendees.filter((a) => a.status === 'approved');
  const declined = s.attendees.filter((a) => a.status === 'declined');
  const away = here.filter((a) => !a.following);
  const checkedIn = here.filter((a) => a.checkedIn).length;
  const rated = here.filter((a) => a.rating != null);
  const last = s.currentStep >= s.flow.length - 1;
  const titleOf = (id: string | null) => s.flow.find((b) => b.id === id)?.title ?? '';
  // A poll left open on a part the group has moved on from: easy to forget, and "results after I close it" never show.
  const openElsewhere = live ? s.flow.filter((b) => b.poll?.state === 'open' && b.id !== s.currentBlockId) : [];
  const AWAY_SHOWN = 3;

  // The open panel is only a preview on this screen; the group moves with Next, Back or "Move the group here".
  const [peek, setPeek] = useState<string | null>(live ? s.currentBlockId : null);
  useEffect(() => { setPeek(live ? s.currentBlockId : null); }, [s.currentBlockId, live]);
  const openId = peek && s.flow.some((b) => b.id === peek) ? peek : live ? s.currentBlockId : null;

  // Moves, the end and reopening are said out loud: with a second facilitator (a Director) the page changes on its own.
  const prev = useRef<{ id: string | null; live: boolean } | null>(null);
  useEffect(() => {
    const was = prev.current;
    prev.current = { id: s.currentBlockId, live };
    if (!was) return;
    if (was.live && !live) announce('The session has ended.');
    else if (!was.live && live) announce(`The session is open again. The group is on ${partLine(s)}: ${cur?.title ?? ''}.`);
    else if (live && was.id !== s.currentBlockId) { announce(`Now: ${cur?.title ?? ''}, ${partLine(s)}`); if (s.currentBlockId) showPart(s.currentBlockId, 'nearest'); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.currentBlockId, live]);

  // Someone new at the door is said out loud straight away: the facilitator is looking at the itinerary, not the list.
  const known = useRef<Set<number> | null>(null);
  const waitingKey = waiting.map((a) => a.userId).join(',');
  useEffect(() => {
    const fresh = known.current ? waiting.filter((a) => !known.current!.has(a.userId)) : [];
    known.current = new Set(waiting.map((a) => a.userId));
    if (fresh.length) announce(`${fresh.map((a) => a.name).join(' and ')} ${fresh.length === 1 ? 'is' : 'are'} asking to join.`, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waitingKey]);

  const go = (id: string, focus: string) => { focusWhenShown(focus); move.mutate(id, { onError: fail }); };
  const inPart = (id: string, testid: string) => `[data-block="${CSS.escape(id)}"] [data-testid="${testid}"]`;
  const step = (by: number) => {
    const to = s.flow[s.currentStep + by];
    if (!to) return;
    const atEnd = s.currentStep + by >= s.flow.length - 1;
    go(to.id, by > 0 ? inPart(to.id, atEnd ? 'end-session' : 'next-step') : `#${CSS.escape(partBtnId(to.id))}`);
  };
  const letIn = (a: { userId: number; name: string }) => {
    focusWhenShown(`#${ROOM_TITLE}`);
    decide.mutate({ userId: a.userId, status: 'approved' }, { onSuccess: () => announce(`${a.name} is in the room.`), onError: fail });
  };
  const turnAway = (a: { userId: number; name: string }) => {
    focusWhenShown(`#${ROOM_TITLE}`);
    decide.mutate({ userId: a.userId, status: 'declined' }, { onSuccess: () => announce(`${a.name} is not in the session.`), onError: fail });
  };
  const bringAll = () => { focusWhenShown(`#${IT_STATUS}`); bring.mutate({}, { onSuccess: () => announce(`Everyone is with you on ${cur?.title ?? 'this part'}.`), onError: fail }); };
  const bringOne = (a: { userId: number; name: string }) => { focusWhenShown(`#${ROOM_TITLE}`); bring.mutate({ userId: a.userId }, { onSuccess: () => announce(`${a.name} is back with the group.`), onError: fail }); };
  const setLocked = (b: SessionBlock, locked: boolean) => lock.mutate({ blockId: b.id, locked }, { onSuccess: () => announce(locked ? `${b.title} is locked.` : `${b.title} is open to dreamers.`), onError: fail });

  const door = live && (
    <Card className={waiting.length ? 'gs-door has-waiting' : 'gs-door'} data-testid="session-door">
      <CardHead title={waiting.length ? `Asking to join (${waiting.length})` : 'At the door'} sub={waiting.length ? 'Let in the people who are actually here.' : 'Members who ask to join appear here.'} />
      {waiting.length > 0 && (
        <ul className="gs-people">
          {waiting.map((a) => (
            <li key={a.userId} className="split" data-testid="join-request">
              <div className="split-text gs-person"><Avatar initials={a.initials} size="sm" /><span className="gs-person-name">{a.name}</span>{a.isDummy && <DummyTag />}</div>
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

  const panel = (b: SessionBlock) => {
    const isCur = live && b.id === s.currentBlockId;
    return (
      <>
        {b.type === 'content' && <ContentPanel block={b} />}
        {b.type === 'checkin' && (
          <>
            <PartBody text={b.body} />
            <p className="it-stat" data-testid="checkin-count">{here.length ? <><b>{checkedIn}</b> of {here.length} checked in</> : 'Let people in to begin.'}<span className="muted small"> · you see who has checked in, never what they rated</span></p>
          </>
        )}
        {b.type === 'wrapup' && (
          <>
            <p className="poll-q">{b.body || 'How valuable was today’s session for you?'}</p>
            <p className="it-stat" data-testid="rating-count"><b>{s.ratingsGiven ?? rated.length}</b> of {here.length} have rated{s.averageRating != null ? <> · average <b>{s.averageRating}</b>/10</> : ''}</p>
          </>
        )}
        {b.type === 'poll' && b.poll && <PollFacilitator s={s} block={b} isCurrent={isCur} moving={move.isPending} onMoveHere={() => go(b.id, `#${CSS.escape(partBtnId(b.id))}`)} />}
        {isCur && (
          <div className="it-stage-btns">
            <Button variant="secondary" disabled={s.currentStep === 0 || move.isPending} onClick={() => step(-1)} data-testid="prev-step"><IconArrowLeft /> Back</Button>
            {last
              ? <Button variant="primary" onClick={() => setEnding(true)} data-testid="end-session">End the session</Button>
              : <Button variant="primary" disabled={move.isPending} onClick={() => step(1)} data-testid="next-step"><span className="it-next-label">Next: {s.flow[s.currentStep + 1]!.title}</span> <IconArrowRight /></Button>}
          </div>
        )}
        {live && !isCur && (
          <div className="it-stage-btns">
            <Button variant="primary" loading={move.isPending} onClick={() => go(b.id, `#${CSS.escape(partBtnId(b.id))}`)} data-testid="move-here">Move the group here <IconArrowRight /></Button>
            <Button variant="ghost" onClick={() => { setPeek(s.currentBlockId); if (s.currentBlockId) { focusWhenShown(`#${CSS.escape(partBtnId(s.currentBlockId))}`); showPart(s.currentBlockId, 'nearest'); } }} data-testid="peek-back">Back to where we are</Button>
          </div>
        )}
        {live && (
          <div className="it-lock">
            <button type="button" className="it-lock-toggle" aria-pressed={!isCur && b.locked} disabled={isCur || lock.isPending} aria-describedby={`it-lock-hint-${b.id}`} onClick={() => setLocked(b, !b.locked)} data-testid="lock-toggle">
              <span className="it-switch" aria-hidden><span /></span>
              {!isCur && b.locked ? <IconLock /> : <IconUnlock />} Locked for dreamers
            </button>
            <span className="muted small" id={`it-lock-hint-${b.id}`}>{isCur ? 'The part the group is on is always open.' : b.locked ? 'Dreamers see the title but can’t open this part yet.' : 'Dreamers can open unlocked parts on their own.'}</span>
          </div>
        )}
      </>
    );
  };

  const itinerary = (
    <Card data-testid="facilitator-flow">
      <section aria-labelledby="it-h">
        <div className="split it-head">
          <h2 className="gs-h2 split-text" id="it-h">{live ? 'Today’s itinerary' : 'What we covered'}</h2>
          <div className="split-actions">
            {live && <Button size="sm" variant="secondary" onClick={() => setQuick(true)} data-testid="quick-poll"><IconChart /> Quick poll</Button>}
            {live && <Button size="sm" variant="secondary" onClick={() => setEditPlan(true)} data-testid="session-edit-flow"><IconEdit /> Edit</Button>}
            <Dropdown trigger={() => <Button size="sm" variant="secondary" icon aria-label="More for this session" data-testid="session-more"><IconMore /></Button>}>
              <button type="button" className="menu-item" onClick={() => setSaving(true)} data-testid="save-as-plan">Save as a plan</button>
              {live && <button type="button" className="menu-item menu-item-danger" onClick={() => setEnding(true)} data-testid="end-session-menu">End the session</button>}
            </Dropdown>
          </div>
        </div>
        {live && (
          <div className="it-status-box">
            <p className="it-status" id={IT_STATUS} tabIndex={-1} data-testid="it-status">Part {s.currentStep + 1} of {s.flow.length}{here.length ? <> · {here.length - away.length} of {here.length} with you</> : ' · nobody in the room yet'}</p>
            {away.length > 0 && (
              <div className="it-away" data-testid="it-away">
                <span className="grow">{away.length === 1 ? '1 person is' : `${away.length} people are`} looking at another part.</span>
                <Button size="sm" variant="secondary" loading={bring.isPending && bring.variables?.userId == null} onClick={bringAll} data-testid="bring-all">Bring everyone here</Button>
                <ul className="it-away-list" data-testid="it-away-list">
                  {away.slice(0, AWAY_SHOWN).map((a) => (
                    <li key={a.userId} className="split">
                      <span className="split-text"><b>{firstName(a.name)}</b> is looking at “{titleOf(a.atBlockId)}”</span>
                      <Button size="sm" variant="ghost" aria-label={`Bring ${a.name} to where the group is`} loading={bring.isPending && bring.variables?.userId === a.userId} onClick={() => { focusWhenShown(`#${IT_STATUS}`); bring.mutate({ userId: a.userId }, { onSuccess: () => announce(`${a.name} is back with the group.`), onError: fail }); }} data-testid="bring-one-here">Bring here</Button>
                    </li>
                  ))}
                  {away.length > AWAY_SHOWN && <li><button type="button" className="link-btn" onClick={() => { const el = document.getElementById(ROOM_TITLE); el?.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' }); el?.focus({ preventScroll: true }); }}>and {away.length - AWAY_SHOWN} more: see who is where</button></li>}
                </ul>
              </div>
            )}
            {openElsewhere.map((b) => (
              <div className="it-away it-open-poll" key={b.id} data-testid="open-poll-elsewhere">
                <span className="grow">The poll “{b.title}” is still open ({b.poll!.answered} of {b.poll!.eligible} answered).</span>
                <Button size="sm" variant="secondary" loading={pollAct.isPending && pollAct.variables?.blockId === b.id} onClick={() => { focusWhenShown(`#${IT_STATUS}`); pollAct.mutate({ blockId: b.id, action: 'close' }, { onSuccess: () => announce(`The poll ${b.title} is closed.`), onError: fail }); }} data-testid="close-poll-elsewhere">Close it</Button>
              </div>
            ))}
          </div>
        )}
        {!live && <p className="it-status" data-testid="it-status">Open a part to see what was shared. Poll answers are kept with it.</p>}
        <Itinerary s={s} openId={openId} facilitator
          onPress={(b) => setPeek((p) => (live ? b.id : p === b.id ? null : b.id))}
          badges={(b) => {
            const n = live && b.id !== s.currentBlockId ? away.filter((a) => a.atBlockId === b.id).length : 0;
            return n > 0 ? <span className="it-badge it-count" data-testid="it-count"><IconUsers /> {n} here</span> : null;
          }}>
          {(b) => panel(b)}
        </Itinerary>
      </section>
    </Card>
  );

  return (
    <div className="gs-room">
      {/* While someone is waiting the door sits above everything, where the facilitator is looking. */}
      {waiting.length > 0 && <div className="gs-room-top">{door}</div>}
      <div className="stack">
        {!live && (
          <Card data-testid="session-summary">
            <h2 className="gs-h2">Session ended</h2>
            <p className="it-stat">{plural(here.length, 'person', 'people')} attended{s.averageRating != null ? <> · rated <b className="gs-avg">{s.averageRating}</b>/10 on average ({plural(s.ratingsGiven ?? rated.length, 'rating')})</> : ' · no ratings yet'}</p>
            {s.seesNames === false && <p className="muted small" data-testid="session-no-names">{firstName(s.facilitator.name)} ran this session. You see totals; who rated or answered what stays with {firstName(s.facilitator.name)} and the Director, as people were told.</p>}
            <p className="muted small">People who attended can still add or change their rating for {RATING_WINDOW}.</p>
            <Button size="sm" variant="ghost" loading={update.isPending} onClick={() => update.mutate({ status: 'live' }, { onError: fail })} data-testid="reopen-session">Reopen the session</Button>
          </Card>
        )}
        {itinerary}
        {rated.length > 0 && (
          <Card data-testid="session-ratings">
            <CardHead title="How valuable was it?" sub={`${plural(rated.length, 'rating')}${s.averageRating != null ? ` · average ${s.averageRating}/10` : ''}`} />
            <ul className="gs-ratings">
              {rated.map((a) => (<li key={a.userId}><span className="gs-rating-num">{a.rating}<span className="sr-only"> out of 10</span></span><div><div className="gs-person-name">{a.name}{a.isDummy && <> <DummyTag /></>}</div>{a.ratingComment && <div className="gs-note">“{a.ratingComment}”</div>}</div></li>))}
            </ul>
          </Card>
        )}
      </div>
      <div className="stack">
        {waiting.length === 0 && door}
        <Card data-testid="session-room">
          <CardHead title={<span id={ROOM_TITLE} tabIndex={-1}>{live ? 'In the room' : 'Attended'} ({here.length})</span>} sub={live && here.length > 0 ? 'Where each person is in the itinerary.' : undefined} />
          {!here.length ? <p className="muted" style={{ margin: 0 }}>{live ? 'Nobody yet. Let people in to begin.' : 'Nobody was marked as attending.'}</p> : (
            <ul className="gs-people">
              {here.map((a) => (
                <li key={a.userId} className="split" data-testid="room-person">
                  <div className="split-text gs-person"><Avatar initials={a.initials} size="sm" />
                    <div>
                      <div className="gs-person-name">{a.name}{a.isDummy && <> <DummyTag /></>}</div>
                      {live && <div className={`small ${a.following ? 'muted' : 'it-looking'}`} data-testid="person-position">{a.following ? 'With the group' : `Looking at: ${titleOf(a.atBlockId)}`}</div>}
                    </div>
                  </div>
                  <div className="split-actions gs-marks">
                    <span className={`gs-mark${a.checkedIn ? ' is-on' : ''}`}>{a.checkedIn ? <><IconCheck /> Checked in</> : 'No check-in yet'}</span>
                    {s.seesNames !== false && <span className={`gs-mark${a.rating != null ? ' is-on' : ''}`}>{a.rating != null ? `Rated ${a.rating}/10` : 'Not rated yet'}</span>}
                    {live && !a.following && <Button size="sm" variant="secondary" aria-label={`Bring ${a.name} to where the group is`} loading={bring.isPending && bring.variables?.userId === a.userId} onClick={() => bringOne(a)} data-testid="bring-one">Bring here</Button>}
                    {live && <Button size="sm" variant="ghost" className="danger-gap" aria-label={`Remove ${a.name} from the session`} onClick={() => setRemoving({ userId: a.userId, name: a.name })} data-testid="remove-person">Remove</Button>}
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
              {[...declined.map((a) => ({ userId: a.userId, name: a.name, isDummy: a.isDummy })), ...s.notHere].map((m) => (
                <li key={m.userId} className="split">
                  <div className="split-text gs-person-name">{m.name}{m.isDummy && <> <DummyTag /></>}</div>
                  <div className="split-actions"><Button size="sm" variant="secondary" aria-label={`Mark ${m.name} present`} onClick={() => decide.mutate({ userId: m.userId, status: 'approved' }, { onSuccess: () => announce(`${m.name} is in the room.`), onError: fail })} data-testid="mark-present">Mark present</Button></div>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
      <PlanEditorDialog open={editPlan} onClose={() => { setEditPlan(false); setEditError(''); }} blocks={s.flow} saving={update.isPending} title="Edit today’s plan" saveLabel="Save changes" fac={firstName(s.facilitator.name)}
        note="Changes apply to this session only. Your saved plans stay as they are."
        live={{ flowRev: s.flowRev ?? '', currentId: s.currentBlockId, answers: Object.fromEntries(s.flow.filter((b) => b.poll).map((b) => [b.id, b.poll!.answered])) }} error={editError}
        onSave={(flow, extra) => { setEditError(''); update.mutate({ flow, ...extra }, { onSuccess: () => { toast('Today’s plan updated.'); setEditPlan(false); }, onError: (err) => setEditError(errorMessage(err)) }); }} />
      <ConfirmDialog open={!!removing} onClose={() => setRemoving(null)} title={`Take ${removing ? firstName(removing.name) : 'them'} out of the session?`} confirmLabel="Take out" loading={decide.isPending}
        body="They’ll see that they are no longer in this session. Their check-in mark, rating and poll answers are kept, and you can mark them present again."
        onConfirm={() => { const a = removing!; focusWhenShown(`#${ROOM_TITLE}`); decide.mutate({ userId: a.userId, status: 'declined' }, { onSuccess: () => { setRemoving(null); announce(`${a.name} removed from the session.`); }, onError: (err) => { setRemoving(null); fail(err); } }); }} />
      <QuickPollDialog open={quick} onClose={() => setQuick(false)} s={s} />
      <SavePlanDialog open={saving} onClose={() => setSaving(false)} s={s} />
      <ConfirmDialog open={ending} onClose={() => setEnding(false)} title="End the session?" confirmLabel="End session" loading={update.isPending}
        body={`${rated.length < here.length ? `${here.length - rated.length} of ${here.length} haven’t rated yet. They can still rate for ${RATING_WINDOW} after it ends.` : 'Attendance, ratings and poll answers are saved with the group.'}${s.flow.some((b) => b.poll?.state === 'open') ? ' Any poll that is still open will be closed.' : ''}`}
        onConfirm={() => update.mutate({ status: 'ended' }, { onSuccess: () => setEnding(false), onError: fail })} />
    </div>
  );
}

function SavePlanDialog({ open, onClose, s }: { open: boolean; onClose: () => void; s: GroupSessionRoom }) {
  return <Modal open={open} onClose={onClose} title="Save as a plan">{open && <SavePlanForm s={s} onDone={onClose} />}</Modal>;
}
function SavePlanForm({ s, onDone }: { s: GroupSessionRoom; onDone: () => void }) {
  const { toast } = useToast();
  const save = useSavePlan(s.id);
  const [target, setTarget] = useState<SavePlanBody['target']>('new');
  // A name of its own, so the copy cannot be mistaken for the plan the session started from.
  const [name, setName] = useState(`${s.plan?.name || s.title} (as run ${new Date(s.startedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })})`.slice(0, 120));
  const [error, setError] = useState('');
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (target === 'new' && !name.trim()) { setError('Give the plan a name.'); document.getElementById('sp-name')?.focus(); return; }
    save.mutate({ target, ...(target === 'new' ? { name: name.trim() } : {}) }, {
      onSuccess: (r) => { toast(target === 'new' ? 'Saved to your session plans.' : target === 'source' ? `“${r.plan?.name ?? s.plan?.name ?? 'Your plan'}” updated.` : 'This is now the group’s usual plan.'); onDone(); },
      onError: (err) => setError(errorMessage(err)),
    });
  };
  const option = (value: SavePlanBody['target'], label: React.ReactNode) => (
    <label className={`poll-opt${target === value ? ' is-on' : ''}`}><input type="radio" name="sp-target" checked={target === value} onChange={() => { setTarget(value); setError(''); }} data-testid={`save-plan-${value}`} /><span>{label}</span></label>
  );
  return (
    <form onSubmit={submit} className="stack" noValidate data-testid="save-plan-form">
      <div role="radiogroup" aria-labelledby="sp-legend" className="poll-opts">
        <p className="field-label" id="sp-legend" style={{ margin: 0 }}>Save today’s parts as</p>
        {option('new', 'A new plan in my library')}
        {target === 'new' && (
          <Field label="Name of the new plan" htmlFor="sp-name" error={error && !name.trim() ? error : undefined}>
            <TextInput id="sp-name" value={name} maxLength={120} onChange={(e) => { setName(e.target.value); setError(''); }} data-testid="save-plan-name" />
          </Field>
        )}
        {s.plan?.id != null && option('source', <>Replace my plan “{s.plan.name}”</>)}
        {option('group', <>This group’s usual plan <span className="muted small">({s.group.name})</span></>)}
      </div>
      <p className="muted small" style={{ margin: 0 }}>Answers and attendance are not copied. <Link to="/groups/plans">My session plans</Link></p>
      {error && (target !== 'new' || name.trim()) && <p className="error" role="alert">{error}</p>}
      <div className="modal-actions"><ModalCancel type="button" variant="ghost" /><Button type="submit" variant="primary" loading={save.isPending} data-testid="save-plan-go">Save</Button></div>
    </form>
  );
}

/* ---------- Member ---------- */

/**
 * Says what changed for a screen-reader user: the page moves under people without them doing anything.
 * `ownMove` holds the part the person just pressed, so their own moves are worded as theirs.
 */
function useMemberAnnouncer(s: GroupSessionRoom, ownMove: React.RefObject<string | null>, onLetIn: () => void) {
  const prev = useRef<GroupSessionRoom | null>(null);
  useEffect(() => {
    const was = prev.current;
    prev.current = s;
    if (!was || was === s) return;
    const fac = firstName(s.facilitator.name);
    const live = s.status === 'live';
    const status = s.me?.status ?? null;
    const wasStatus = was.me?.status ?? null;
    const cur = currentBlock(s);
    const where = cur ? `The group is on ${partLine(s)}: ${cur.title}.` : '';
    if (status !== wasStatus) {
      if (status === 'approved') { announce(live ? `You’re in. ${where}` : 'You’re in.'); onLetIn(); }
      else if (status === 'requested') announce(`Waiting for ${fac} to let you in.`);
      else if (status === 'declined') announce(wasStatus === 'approved' || s.me?.wasIn ? `${fac} took you out of this session.` : `You weren’t let in. If you’re in the room, ask again and let ${fac} know.`);
      return;
    }
    if (status !== 'approved' || !s.me || !was.me) return;
    if (was.status === 'live' && !live) { announce('The session has ended.'); return; }
    if (was.status !== 'live' && live) { announce(`The session is open again. ${where}`); return; }
    if (!live || !cur) return;
    const me = s.me;
    const pm = was.me;
    const say: string[] = [];
    let loud = false;
    const own = ownMove.current != null && ownMove.current === me.atBlockId;
    const here = s.flow.find((b) => b.id === me.atBlockId);
    if (me.broughtSeq > pm.broughtSeq) { say.push(`${fac} brought you back to the group. Now: ${cur.title}.`); loud = true; }
    else if (!pm.following && me.following) {
      if (own) say.push(`Back with the group: ${cur.title}.`);
      else if (pm.atBlockId === s.currentBlockId) say.push(`The group has joined you on ${cur.title}. You’re following again.`);
      else say.push(`${fac} closed that part. You’re back with the group on ${cur.title}.`);
    } else if (pm.following && me.following && was.currentBlockId !== s.currentBlockId) say.push(`Now: ${cur.title}, ${partLine(s)}.`);
    else if (!me.following && (pm.following || pm.atBlockId !== me.atBlockId)) say.push(`You’re looking at ${here?.title ?? 'another part'}. The group is on ${cur.title}.`);
    else if (!me.following && was.currentBlockId !== s.currentBlockId) say.push(`The group has moved on to ${cur.title}. You’re still looking at ${here?.title ?? 'another part'}.`);
    const opened = s.flow.filter((b) => b.canOpen && b.id !== s.currentBlockId && was.flow.some((w) => w.id === b.id && !w.canOpen));
    if (opened.length === 1) say.push(`${opened[0]!.title} is open now.`);
    else if (opened.length > 1) say.push('More parts are open now.');
    const wasHere = was.flow.find((b) => b.id === me.atBlockId);
    if (here?.poll?.state === 'open' && wasHere?.poll?.state !== 'open') say.push('The poll is open.');
    else if (here?.poll?.state === 'closed' && wasHere?.poll?.state === 'open') say.push('The poll has closed.');
    if (say.length) announce(say.join(' '), loud);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s]);
}

function MemberRoom({ s }: { s: GroupSessionRoom }) {
  const { toast } = useToast();
  const join = useJoinSession(s.id);
  const position = useSetPosition(s.id);
  const focusWhenShown = useFocusWhenShown();
  const fail = (err: Error) => { focusWhenShown(null); toast(errorMessage(err), 'error'); };
  const live = s.status === 'live';
  const fac = firstName(s.facilitator.name);
  const status = s.me?.status ?? null;
  const inRoom = status === 'approved';
  const cur = currentBlock(s);

  const ownMove = useRef<string | null>(null);
  // The itinerary is already on screen when this runs (it is called from an effect), so focus can go straight to it.
  useMemberAnnouncer(s, ownMove, () => { if (s.currentBlockId) document.getElementById(partBtnId(s.currentBlockId))?.focus(); });

  // What is typed or chosen in a poll but not sent yet survives being moved to another part and back.
  const drafts = useRef<PollDrafts>(new Map()).current;
  // An ended session is a record: parts open and close on this screen only.
  const [recordOpen, setRecordOpen] = useState<string | null>(null);
  const openId = !inRoom ? null : live ? s.me!.atBlockId : recordOpen;

  // A locked part says why it will not open, for a few seconds.
  const [lockedNote, setLockedNote] = useState<string | null>(null);
  useEffect(() => {
    if (!lockedNote) return;
    const t = window.setTimeout(() => setLockedNote(null), 5000);
    return () => window.clearTimeout(t);
  }, [lockedNote]);
  const lockedText = live ? `${fac} hasn’t opened this part yet.` : 'This part wasn’t opened in the session.';

  // Brought back by the facilitator: a short notice, until the group next moves or a few seconds pass.
  const seq = s.me?.broughtSeq ?? null;
  const seenSeq = useRef<number | null>(null);
  const [brought, setBrought] = useState<string | null>(null);
  useEffect(() => {
    if (seq == null) return;
    if (seenSeq.current != null && seq > seenSeq.current) setBrought(s.currentBlockId);
    seenSeq.current = seq;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seq]);
  useEffect(() => {
    if (!brought) return;
    if (brought !== s.currentBlockId || !live) { setBrought(null); return; }
    const t = window.setTimeout(() => setBrought(null), 20000);
    return () => window.clearTimeout(t);
  }, [brought, s.currentBlockId, live]);

  // When the open part changes, keep it on screen; and never leave keyboard focus on a part that has just closed.
  const lastOpen = useRef<string | null>(null);
  const focusPart = useRef<string | null>(null);
  const wasBrought = useRef(seq);
  useEffect(() => {
    const before = lastOpen.current;
    lastOpen.current = openId;
    const broughtNow = seq != null && wasBrought.current != null && seq > wasBrought.current;
    wasBrought.current = seq;
    if (!live || !openId || before === openId || before == null) return;
    const own = ownMove.current === openId;
    showPart(openId, own ? 'nearest' : 'start');
    const lost = !document.activeElement || document.activeElement === document.body;
    if (broughtNow || (lost && focusPart.current === before)) document.getElementById(partBtnId(openId))?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openId, seq]);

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
        <h2 data-testid="join-ask-title">{status !== 'declined' ? `${s.group.name} is meeting now` : s.me?.wasIn ? `${fac} took you out of this session` : 'You weren’t let in'}</h2>
        <p className="muted">{status !== 'declined' ? `If you’re there, ask to join and ${fac} will let you in.` : s.me?.wasIn ? `What you shared is kept. If you’re still in the room, ask again and let ${fac} know.` : `If you’re in the room, ask again and let ${fac} know.`}</p>
        <Button variant="primary" size="lg" loading={join.isPending} onClick={() => { focusWhenShown(`#${WAIT_TITLE}`); join.mutate(undefined, { onError: fail }); }} data-testid="request-join">{status === 'declined' ? 'Ask again' : 'Ask to join'}</Button>
      </Card>
    );
  }

  const me = s.me!;
  const goTo = (target: string | null, focus?: string) => {
    const to = target == null || target === s.currentBlockId ? null : target;
    ownMove.current = to ?? s.currentBlockId;
    if (focus) focusWhenShown(focus);
    position.mutate(to, { onError: (err) => { ownMove.current = null; fail(err); }, onSuccess: () => { window.setTimeout(() => { ownMove.current = null; }, 0); } });
  };
  const press = (b: SessionBlock) => {
    if (!b.canOpen) { setLockedNote(b.id); announce(lockedText); return; }
    if (!live) { setRecordOpen((o) => (o === b.id ? null : b.id)); return; }
    if (b.id === openId) return;
    goTo(b.id);
  };
  const hasWrapup = s.flow.some((b) => b.type === 'wrapup');
  const here = indexOfBlock(s, me.atBlockId);
  return (
    <div className="stack" data-testid="member-room" onFocusCapture={(e) => { focusPart.current = (e.target as HTMLElement).closest<HTMLElement>('[data-block]')?.dataset.block ?? null; }}>
      {!live && hasWrapup && (s.ratingOpen || me.rating != null) && <RatingCard s={s} question={s.flow.find((b) => b.type === 'wrapup')?.body ?? ''} />}
      <Card>
        <section aria-labelledby="it-h">
          <h2 className="gs-h2" id="it-h">{live ? 'Today’s itinerary' : 'What we covered'}</h2>
          <p className="it-status" data-testid="it-status">
            {!live ? `This session has ended.${s.ratingOpen && hasWrapup ? ` You can add or change your rating for ${RATING_WINDOW}.` : ''}`
              : me.following ? <>You’re with the group · part {s.currentStep + 1} of {s.flow.length}</>
              : <>You’re looking at part {here + 1}. The group is on part {s.currentStep + 1}.</>}
          </p>
          <Itinerary s={s} openId={openId} onPress={press} lockedNote={lockedNote} lockedText={lockedText}
            badges={(b) => (b.type === 'checkin' && me.checkedIn) || (b.type === 'wrapup' && me.rating != null) ? <span className="it-badge it-done"><IconCheck /> Done</span> : null}>
            {(b) => (
              <>
                {b.type === 'content' && <ContentPanel block={b} />}
                {b.type === 'checkin' && <CheckinPanel s={s} block={b} />}
                {b.type === 'wrapup' && (live
                  ? <RatingCard s={s} question={b.body} plain />
                  : <><PartBody text={b.body} /><p className="it-stat">{me.rating != null ? <>You rated this session <b>{me.rating}/10</b>.</> : 'You didn’t rate this session.'}</p></>)}
                {b.type === 'poll' && b.poll && <PollAttendee key={b.id} s={s} block={b} drafts={drafts} />}
              </>
            )}
          </Itinerary>
        </section>
      </Card>
      {/* Docked where the "Back to the group" bar sits, so it is on screen wherever the page has scrolled to. */}
      {brought && live && me.following && (
        <div className="action-bar it-back-bar it-brought-bar" role="status" data-testid="brought-notice">
          <span className="action-bar-text"><b>{fac} brought you back to the group.</b> Now: “{cur?.title ?? ''}”.</span>
          <Button variant="secondary" onClick={() => { setBrought(null); if (s.currentBlockId) document.getElementById(partBtnId(s.currentBlockId))?.focus(); }} data-testid="brought-ok">OK</Button>
        </div>
      )}
      {live && !me.following && (
        <div className="action-bar it-back-bar" role="group" aria-label="Back to the group" data-testid="back-to-group-bar">
          <span className="action-bar-text">The group is on “{cur?.title ?? ''}”.</span>
          <Button variant="primary" loading={position.isPending && position.variables == null} onClick={() => goTo(null, s.currentBlockId ? `#${CSS.escape(partBtnId(s.currentBlockId))}` : undefined)} data-testid="back-to-group"><IconUsers /> Back to the group</Button>
        </div>
      )}
    </div>
  );
}

/** The check-in part for an attendee: the ordinary self check-in, which comes back here when it is saved. */
function CheckinPanel({ s, block }: { s: GroupSessionRoom; block: SessionBlock }) {
  const { toast } = useToast();
  const mark = useMarkCheckedIn(s.id);
  const focusWhenShown = useFocusWhenShown();
  const fac = firstName(s.facilitator.name);
  const me = s.me!;
  const live = s.status === 'live';
  return (
    <div data-testid="member-checkin">
      {me.checkedIn ? (
        <div className="row gs-done"><span className="gs-done-tick"><IconCheck /></span><div><b id={CHECKED_IN} tabIndex={-1}>You’ve checked in</b><div className="muted small">{fac} can see that you did, not what you rated.</div></div></div>
      ) : !live ? <p className="muted it-body">You didn’t check in during this session.</p> : (
        <>
          <PartBody text={block.body} />
          <p className="muted small gs-checkin-note">This is your usual self check-in. It’s saved to your own record with your own privacy choices. The group only sees that you’ve done it.</p>
          <div className="row-wrap gs-checkin-btns">
            <Link to={`/check-in?groupSession=${s.id}`} className="btn btn-primary" data-testid="session-checkin"><IconSparkle /> Do my check-in</Link>
            <Button variant="ghost" loading={mark.isPending} onClick={() => { focusWhenShown(`#${CHECKED_IN}`); mark.mutate(undefined, { onSuccess: () => announce('You’ve checked in.'), onError: (err) => { focusWhenShown(null); toast(errorMessage(err), 'error'); } }); }} data-testid="session-checkin-skip">I’ve already checked in today</Button>
          </div>
        </>
      )}
    </div>
  );
}

function RatingCard({ s, question, plain }: { s: GroupSessionRoom; question: string; /** Inside an itinerary part: no card of its own. */ plain?: boolean }) {
  const { toast } = useToast();
  const focusWhenShown = useFocusWhenShown();
  const rate = useRateSession(s.id);
  const [value, setValue] = useState<number | null>(s.me?.rating ?? null);
  const [comment, setComment] = useState(s.me?.ratingComment ?? '');
  const [editing, setEditing] = useState(s.me?.rating == null);
  const [error, setError] = useState('');
  // The server stops taking ratings a few days after the session ends (older servers do not say: assume open).
  const open = s.ratingOpen !== false;
  const Box = ({ children, ...rest }: { children: React.ReactNode; className?: string; 'data-testid': string }) => (plain ? <div {...rest} className="it-rating">{children}</div> : <Card {...rest}>{children}</Card>);
  if (s.me?.rating != null && (!editing || !open)) return (
    <Box data-testid="member-rated">
      <div className="split gs-done">
        <div className="split-text gs-person"><span className="gs-rating-num" aria-hidden>{s.me.rating}</span><div><b id={RATED} tabIndex={-1}>Thanks. You rated this session {s.me.rating}/10</b>{s.me.ratingComment && <div className="gs-note">“{s.me.ratingComment}”</div>}</div></div>
        {open && <div className="split-actions"><Button size="sm" variant="ghost" onClick={() => { focusWhenShown(`#${RATE_TITLE}`); setEditing(true); }}>Change<span className="sr-only"> my rating</span></Button></div>}
      </div>
    </Box>
  );
  if (!open) return <Card soft data-testid="rating-closed"><p className="muted" style={{ margin: 0 }}>Ratings for this session are closed.</p></Card>;
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (value == null) { setError('Choose a number from 0 to 10 first.'); return; }
    focusWhenShown(`#${RATED}`);
    rate.mutate({ value, comment }, {
      onSuccess: () => { toast('Thanks for rating the session.'); setEditing(false); },
      onError: (err) => { focusWhenShown(null); toast(errorMessage(err), 'error'); },
    });
  };
  const form = (
    <form onSubmit={submit} className="gs-rate">
      <p id="gs-rate-q" className="gs-rate-q">{question || 'How valuable was today’s session for you?'}</p>
      <RatingInput value={value} onChange={(v) => { setValue(v); setError(''); }} labelledBy="gs-rate-q" lowLabel="Not valuable" highLabel="Extremely valuable" decimals />
      {error && <p className="error" role="alert">{error}</p>}
      <Field label="Anything you’d like to add? (optional)" htmlFor="gs-rate-comment" hint={`Shared with ${firstName(s.facilitator.name)} and the Director.`}>
        <TextArea id="gs-rate-comment" value={comment} rows={2} maxLength={1000} onChange={(e) => setComment(e.target.value)} data-testid="rating-comment" />
      </Field>
      <div className="row-wrap">
        <Button type="submit" variant="primary" loading={rate.isPending} data-testid="submit-rating">Send my rating</Button>
        {s.me?.rating != null && <Button variant="ghost" onClick={() => { focusWhenShown(`#${RATED}`); setEditing(false); setValue(s.me!.rating); setComment(s.me!.ratingComment); setError(''); }}>Keep my rating as it is</Button>}
      </div>
    </form>
  );
  if (plain) return <div className="it-rating" data-testid="member-rating"><span id={RATE_TITLE} tabIndex={-1} className="sr-only">Your rating</span>{form}</div>;
  return (
    <Card className="gs-focus" data-testid="member-rating">
      <CardHead title={<span id={RATE_TITLE} tabIndex={-1}>Your rating</span>} />
      {form}
    </Card>
  );
}
