/** Polls inside a session: the attendee's answer form, the results, the facilitator's controls and the quick poll. */
import { useEffect, useRef, useState } from 'react';
import { Bar, Button, ConfirmDialog, Field, Modal, ModalCancel, RatingInput, TextArea, TextInput } from '@/components/ui';
import { IconArrowRight, IconEye, IconPlay } from '@/components/icons';
import { useToast } from '@/components/toast';
import { errorMessage } from '@/api/client';
import { useAnswerPoll, useClearAnswer, usePollAction, useQuickPoll, type GroupSessionRoom } from '@/api/groupHooks';
import { firstName, plural } from '@/lib/format';
import { announce } from '@/lib/page';
import { audienceLines, findProblem, newPoll, settingsLine, type EditPoll } from './blockMeta';
import { PollFields } from './PollFields';
import type { PollAnswerValue, PollView, SessionBlock } from '@shared/types';

/** What an attendee has chosen or typed but not sent yet, by part. Kept by the room so moving away loses nothing. */
export type PollDrafts = Map<string, PollAnswerValue | null>;

function answerText(poll: PollView, v: PollAnswerValue): string {
  const label = (id: string) => poll.options.find((o) => o.id === id)?.label ?? '';
  if (poll.kind === 'single') return label(String(v));
  if (poll.kind === 'multi') return (Array.isArray(v) ? v : [String(v)]).map(label).filter(Boolean).join(', ');
  if (poll.kind === 'scale') return `${v} out of 10`;
  return `“${v}”`;
}
const pct = (n: number, of: number) => (of > 0 ? Math.round((n / of) * 100) : 0);

/* ---------- Results (both roles) ---------- */

export function PollResults({ poll, facilitator }: { poll: PollView; facilitator?: boolean }) {
  const r = poll.results;
  if (!r) return null;
  const n = poll.answered;
  const named = (names?: string[]) => (!facilitator && names?.length ? <div className="poll-names muted small">{names.join(', ')}</div> : null);
  let body: React.ReactNode;
  let who: { label: string; names: string[] }[] = [];
  if (n === 0) body = <p className="muted poll-empty">No answers yet.</p>;
  else if (poll.kind === 'single' || poll.kind === 'multi') {
    who = r.counts.map((c) => ({ label: c.label, names: c.names ?? [] }));
    body = (
      <>
        <ul className="poll-bars">
          {r.counts.map((c) => (
            <li key={c.optionId} className="poll-bar-row">
              <span className="sr-only">{c.label}: {c.count} of {n}, {pct(c.count, n)} percent</span>
              <div className="poll-bar-top" aria-hidden><span className="poll-bar-label">{c.label}</span><span className="poll-bar-num tnum">{c.count} · {pct(c.count, n)}%</span></div>
              <div aria-hidden><Bar value={pct(c.count, n)} color="var(--accent)" large /></div>
              {named(c.names)}
            </li>
          ))}
        </ul>
        {poll.kind === 'multi' && <p className="muted small poll-note">People could choose more than one.</p>}
      </>
    );
  } else if (poll.kind === 'scale') {
    const max = Math.max(1, ...r.distribution.map((d) => d.count));
    who = r.distribution.filter((d) => d.count > 0).map((d) => ({ label: String(d.value), names: d.names ?? [] }));
    body = (
      <>
        <p className="poll-avg"><b className="tnum">{r.average ?? '–'}</b> out of 10 <span className="muted small">· average from {plural(n, 'answer')}</span></p>
        <table className="poll-scale" role="table">
          <caption className="sr-only">How many people chose each number (7 counts answers from 7 to 7.9)</caption>
          <tbody role="rowgroup">
            {r.distribution.map((d) => (
              <tr key={d.value} role="row" className={d.count ? 'has' : ''}>
                <td role="cell" className="poll-scale-count tnum">{d.count || <span aria-hidden>&nbsp;</span>}{!d.count && <span className="sr-only">0</span>}<span className="poll-scale-bar" style={{ height: `${Math.round((d.count / max) * 48)}px` }} aria-hidden /></td>
                <th role="rowheader" scope="row" className="tnum">{d.value}</th>
              </tr>
            ))}
          </tbody>
        </table>
        {(poll.lowLabel || poll.highLabel) && <div className="rating-ends" aria-hidden><span>{poll.lowLabel && `0 = ${poll.lowLabel}`}</span><span>{poll.highLabel && `10 = ${poll.highLabel}`}</span></div>}
        {!facilitator && r.distribution.some((d) => d.names?.length) && <ul className="poll-who">{r.distribution.filter((d) => d.names?.length).map((d) => <li key={d.value}><b>{d.value}</b>: {d.names!.join(', ')}</li>)}</ul>}
      </>
    );
  } else {
    who = r.texts.map((t) => ({ label: `“${t.text}”`, names: t.names ?? [] }));
    body = (
      <ul className="poll-texts">
        {r.texts.map((t) => (<li key={t.text}><span className="poll-text">{t.text}</span>{t.count > 1 && <span className="poll-times tnum"><span aria-hidden>×{t.count}</span><span className="sr-only">, {t.count} people</span></span>}{named(t.names)}</li>))}
      </ul>
    );
  }
  const anyNames = who.some((w) => w.names.length);
  return (
    <div className="poll-results" data-testid="poll-results">
      <h4 className="poll-results-h">Answers</h4>
      {body}
      {facilitator && n > 0 && anyNames && (
        <details className="poll-names-box" data-testid="poll-names">
          <summary>Show who answered what</summary>
          <ul className="poll-who">{who.filter((w) => w.names.length).map((w) => <li key={w.label}><b>{w.label}</b>: {w.names.join(', ')}</li>)}</ul>
        </details>
      )}
    </div>
  );
}

/* ---------- Attendee ---------- */

export function PollAttendee({ s, block, drafts }: { s: GroupSessionRoom; block: SessionBlock; drafts: PollDrafts }) {
  const poll = block.poll!;
  const { toast } = useToast();
  const answer = useAnswerPoll(s.id);
  const clear = useClearAnswer(s.id);
  const fac = firstName(s.facilitator.name);
  const live = s.status === 'live';
  const [value, setValueState] = useState<PollAnswerValue | null>(() => (drafts.has(block.id) ? drafts.get(block.id)! : poll.myAnswer));
  const [editing, setEditing] = useState(() => poll.myAnswer != null && drafts.has(block.id));
  const [error, setError] = useState('');
  const want = useRef<string | null>(null);
  useEffect(() => {
    if (!want.current) return;
    const el = document.getElementById(want.current);
    if (el) { want.current = null; el.focus(); }
  });
  const setValue = (v: PollAnswerValue | null) => { setValueState(v); drafts.set(block.id, v); setError(''); };
  const qid = `poll-q-${block.id}`;
  const mineId = `poll-mine-${block.id}`;
  const open = live && poll.state === 'open';
  const answering = open && (poll.myAnswer == null || editing);
  const lines = audienceLines(poll, fac, s.approvedCount);

  const send = (e: React.FormEvent) => {
    e.preventDefault();
    const v = typeof value === 'string' ? value.trim() : value;
    if (v == null || v === '' || (Array.isArray(v) && !v.length)) {
      setError(poll.kind === 'single' ? 'Choose one of the answers.' : poll.kind === 'multi' ? 'Choose at least one answer.' : poll.kind === 'scale' ? 'Choose a number from 0 to 10.' : 'Write a few words first.');
      return;
    }
    want.current = mineId;
    answer.mutate({ blockId: block.id, value: v }, {
      onSuccess: () => { drafts.delete(block.id); setEditing(false); announce('Your answer is in.'); },
      onError: (err) => { want.current = null; setError(errorMessage(err)); },
    });
  };
  const withdraw = () => {
    want.current = qid;
    clear.mutate(block.id, {
      onSuccess: () => { drafts.delete(block.id); setValueState(null); setEditing(false); announce('Your answer was taken back.'); },
      onError: (err) => { want.current = null; toast(errorMessage(err), 'error'); },
    });
  };
  const text = typeof value === 'string' && poll.kind === 'text' ? value : '';
  const left = 140 - text.length;
  return (
    <div className="poll" data-testid="poll">
      <p className="poll-q" id={qid} tabIndex={-1}>{block.title}</p>
      {block.body && <p className="it-body">{block.body}</p>}
      <div className="callout callout-muted poll-audience" data-testid="poll-audience"><IconEye /><div><b className="sr-only">Who sees this: </b>{lines[0]} {lines[1]}</div></div>
      {poll.state === 'ready' && <p className="poll-state">{live ? `${fac} hasn’t opened this poll yet.` : 'This poll was not opened.'}</p>}
      {answering && (
        <form onSubmit={send} className="poll-form" noValidate>
          {(poll.kind === 'single' || poll.kind === 'multi') && (
            <div role={poll.kind === 'single' ? 'radiogroup' : 'group'} aria-labelledby={qid} className="poll-opts">
              {poll.kind === 'multi' && <p className="muted small poll-hint">Choose all that fit.</p>}
              {poll.options.map((o) => {
                const on = poll.kind === 'single' ? value === o.id : Array.isArray(value) && value.includes(o.id);
                return (
                  <label key={o.id} className={`poll-opt${on ? ' is-on' : ''}`}>
                    <input type={poll.kind === 'single' ? 'radio' : 'checkbox'} name={`poll-${block.id}`} checked={on} data-testid="poll-option"
                      onChange={(e) => setValue(poll.kind === 'single' ? o.id : e.target.checked ? [...(Array.isArray(value) ? value : []), o.id] : (Array.isArray(value) ? value : []).filter((x) => x !== o.id))} />
                    <span>{o.label}</span>
                  </label>
                );
              })}
            </div>
          )}
          {poll.kind === 'scale' && <RatingInput value={typeof value === 'number' ? value : null} onChange={(v) => setValue(v)} labelledBy={qid} lowLabel={poll.lowLabel || undefined} highLabel={poll.highLabel || undefined} decimals />}
          {poll.kind === 'text' && (
            <Field hint={left < 20 ? <span role="status">{left} characters left</span> : '140 characters at most'}>
              <TextInput value={text} maxLength={140} aria-labelledby={qid} autoComplete="off" onChange={(e) => setValue(e.target.value)} data-testid="poll-text" />
            </Field>
          )}
          {error && <p className="error" role="alert">{error}</p>}
          <div className="row-wrap poll-btns">
            <Button type="submit" variant="primary" loading={answer.isPending} data-testid="poll-send">{poll.myAnswer != null ? 'Send my new answer' : 'Send my answer'}</Button>
            {poll.myAnswer != null && <Button variant="ghost" onClick={() => { want.current = mineId; drafts.delete(block.id); setValueState(poll.myAnswer); setEditing(false); setError(''); }}>Keep my answer as it is</Button>}
          </div>
        </form>
      )}
      {poll.state === 'closed' && <p className="poll-state">This poll is closed.</p>}
      {poll.state !== 'ready' && !answering && (
        poll.myAnswer != null
          ? <p className="poll-mine" id={mineId} tabIndex={-1} data-testid="poll-mine">Your answer: <b>{answerText(poll, poll.myAnswer)}</b></p>
          : poll.state === 'closed' && <p className="poll-mine muted" data-testid="poll-mine">You didn’t answer this one.</p>
      )}
      {open && poll.myAnswer != null && !editing && (
        <div className="row-wrap poll-btns">
          <Button variant="secondary" onClick={() => { setValueState(poll.myAnswer); setEditing(true); want.current = null; }} data-testid="poll-change">Change my answer</Button>
          <Button variant="ghost" loading={clear.isPending} onClick={withdraw} data-testid="poll-withdraw">Take my answer back</Button>
        </div>
      )}
      {poll.state !== 'ready' && <p className="muted small poll-count" data-testid="poll-count">{poll.answered} of {poll.eligible} have answered</p>}
      {poll.results ? <PollResults poll={poll} />
        : poll.state === 'ready' ? null
        : poll.showResults === 'never' ? <p className="muted small poll-later">Only {fac} sees the answers to this poll.</p>
        : poll.showResults === 'after' && poll.state === 'open' ? <p className="muted small poll-later">You’ll see the answers when {fac} closes the poll.</p>
        : poll.showResults === 'live' && poll.state === 'open' ? <p className="muted small poll-later">You’ll see the answers once you’ve sent yours.</p> : null}
    </div>
  );
}

/* ---------- Facilitator ---------- */

export function PollFacilitator({ s, block, isCurrent, onMoveHere, moving }: { s: GroupSessionRoom; block: SessionBlock; isCurrent: boolean; onMoveHere: () => void; moving?: boolean }) {
  const poll = block.poll!;
  const { toast } = useToast();
  const act = usePollAction(s.id);
  const [clearing, setClearing] = useState(false);
  const [hiding, setHiding] = useState(false);
  const live = s.status === 'live';
  const want = useRef<string | null>(null);
  useEffect(() => {
    if (!want.current) return;
    const el = document.querySelector<HTMLElement>(want.current);
    if (el) { want.current = null; el.focus(); }
  });
  const sel = (t: string) => `[data-block="${block.id}"] [data-testid="${t}"]`;
  const run = (action: 'open' | 'close' | 'reset' | 'hide', said: (r: GroupSessionRoom) => string, focus: string) => {
    want.current = focus;
    act.mutate({ blockId: block.id, action }, {
      onSuccess: (r) => { announce(said(r)); setClearing(false); setHiding(false); },
      onError: (err) => { want.current = null; toast(errorMessage(err), 'error'); },
    });
  };
  const count = (r: GroupSessionRoom) => r.flow.find((b) => b.id === block.id)?.poll?.answered ?? 0;
  return (
    <div className="poll" data-testid="poll">
      <p className="poll-q">{block.title}</p>
      {block.body && <p className="it-body">{block.body}</p>}
      {poll.state === 'ready' && poll.options.length > 0 && <ul className="poll-preview" aria-label="Answers to choose from">{poll.options.map((o) => <li key={o.id}>{o.label}</li>)}</ul>}
      {poll.state === 'ready' && poll.kind === 'scale' && <p className="muted small">0{poll.lowLabel ? ` = ${poll.lowLabel}` : ''} to 10{poll.highLabel ? ` = ${poll.highLabel}` : ''}</p>}
      <div className="poll-controls" data-testid="poll-controls" tabIndex={-1}>
        <p className="muted small poll-settings">{settingsLine(poll)}</p>
        {live && poll.state === 'ready' && <Button variant="primary" loading={act.isPending} onClick={() => run('open', () => 'The poll is open.', sel('poll-close'))} data-testid="poll-open"><IconPlay /> Open the poll</Button>}
        {live && poll.state === 'open' && <Button variant="primary" loading={act.isPending} onClick={() => run('close', (r) => `The poll is closed. ${plural(count(r), 'answer')}.`, sel('poll-reopen'))} data-testid="poll-close">Close the poll</Button>}
        {live && poll.state === 'closed' && (
          <div className="row-wrap">
            <Button variant="secondary" loading={act.isPending && act.variables?.action === 'open'} onClick={() => run('open', () => 'The poll is open again.', sel('poll-close'))} data-testid="poll-reopen">Open again</Button>
            <Button variant="ghost" onClick={() => setClearing(true)} data-testid="poll-reset">Clear answers</Button>
          </div>
        )}
        {poll.state !== 'ready' && (
          <p className="poll-count" data-testid="poll-count" role="status"><b>{poll.answered}</b> of {poll.eligible} have answered{poll.state === 'closed' ? ' · poll closed' : ''}</p>
        )}
        {s.seesNames === false && poll.state !== 'ready' && <p className="muted small" data-testid="poll-no-names">You see the totals. Names stay with {firstName(s.facilitator.name)}, who ran this session, and the Director.</p>}
        {poll.state !== 'ready' && poll.showResults !== 'never' && (
          <div className="poll-hide">
            <Button size="sm" variant="ghost" onClick={() => setHiding(true)} data-testid="poll-hide">Hide the results from the group</Button>
          </div>
        )}
        {poll.state !== 'ready' && poll.showResults === 'never' && poll.answered > 0 && <p className="muted small poll-readout">Only you see these results. To share them, read them out, without names if you promised that.</p>}
        {live && poll.state === 'open' && poll.waitingOn.length > 0 && <p className="muted small poll-waiting" data-testid="poll-waiting">Still to answer: {poll.waitingOn.map(firstName).join(', ')}</p>}
        {live && !isCurrent && poll.state !== 'closed' && (
          <div className="callout callout-gold poll-away">
            <div className="grow">Dreamers who are following won’t see this until you move the group here.</div>
            <Button size="sm" variant="secondary" loading={moving} onClick={onMoveHere} data-testid="poll-move-here">Move the group here <IconArrowRight /></Button>
          </div>
        )}
      </div>
      {poll.state !== 'ready' && <PollResults poll={poll} facilitator />}
      <ConfirmDialog open={clearing} onClose={() => setClearing(false)} title={`Clear ${poll.answered === 1 ? 'the answer' : `all ${poll.answered} answers`}?`} body="This can’t be undone. You can then change the poll’s settings." confirmLabel="Clear answers" danger loading={act.isPending}
        onConfirm={() => run('reset', () => 'Answers cleared. The poll is ready to open again.', sel('poll-open'))} />
      <ConfirmDialog open={hiding} onClose={() => setHiding(false)} title="Hide the results from the group?" confirmLabel="Hide results" loading={act.isPending}
        body="From now on only you and the Director see the answers to this poll. This can’t be turned back on for this poll, because people answered on the promise they were given. You can still read results out."
        onConfirm={() => run('hide', () => 'The results are hidden from the group.', sel('poll-controls'))} />
    </div>
  );
}

/* ---------- Quick poll ---------- */

export function QuickPollDialog({ open, onClose, s }: { open: boolean; onClose: () => void; s: GroupSessionRoom }) {
  const [dirty, setDirty] = useState(false);
  return <Modal open={open} onClose={onClose} title="Quick poll" dirty={dirty} discardTitle="Discard this poll?">{open && <QuickPollForm s={s} onDone={onClose} onDirty={setDirty} />}</Modal>;
}
function QuickPollForm({ s, onDone, onDirty }: { s: GroupSessionRoom; onDone: () => void; onDirty: (d: boolean) => void }) {
  const quick = useQuickPoll(s.id);
  const [title, setTitle] = useState('');
  const [poll, setPoll] = useState<EditPoll>(newPoll);
  const [error, setError] = useState<{ field: 'title' | 'options' | 'form'; message: string } | null>(null);
  const dirty = (title.trim() !== '' || poll.options.some((o) => o.label.trim())) && !quick.isPending;
  useEffect(() => { onDirty(dirty); return () => onDirty(false); }, [dirty, onDirty]);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const p = findProblem([{ id: 'q', type: 'poll', title, body: '', startsLocked: false, prompts: [], link: null, poll }]);
    if (p) {
      setError({ field: p.field === 'options' ? 'options' : 'title', message: p.message });
      (p.field === 'options' ? document.querySelector<HTMLElement>('#qp-options input') : document.getElementById('qp-title'))?.focus();
      return;
    }
    setError(null);
    quick.mutate({ title: title.trim(), poll: { kind: poll.kind, options: poll.options.filter((o) => o.label.trim()), lowLabel: poll.lowLabel, highLabel: poll.highLabel, showResults: poll.showResults, anonymous: poll.anonymous } }, {
      onSuccess: () => { announce(`Poll asked: ${title.trim()}. Everyone following you is on it now.`); onDirty(false); onDone(); },
      onError: (err) => setError({ field: 'form', message: errorMessage(err) }),
    });
  };
  return (
    <form onSubmit={submit} className="stack" noValidate data-testid="quick-poll-form">
      <p className="muted small" style={{ margin: 0 }}>This adds the poll after the part you’re on, moves the group to it and opens it. Anyone looking at another part stays there until they come back or you bring them.</p>
      <Field label="Question" htmlFor="qp-title" error={error?.field === 'title' ? error.message : undefined}>
        <TextArea id="qp-title" value={title} rows={2} maxLength={120} placeholder="e.g. How are we doing for time?" aria-invalid={error?.field === 'title' ? true : undefined} onChange={(e) => { setTitle(e.target.value); setError(null); }} data-testid="quick-poll-title" />
      </Field>
      <PollFields poll={poll} onChange={(p) => { setPoll(p); setError(null); }} idp="qp" fac={firstName(s.facilitator.name)} optionsError={error?.field === 'options' ? error.message : undefined} testid="quick-poll" />
      {error?.field === 'form' && <p className="error" role="alert">{error.message}</p>}
      <div className="modal-actions"><ModalCancel type="button" variant="ghost" /><Button type="submit" variant="primary" loading={quick.isPending} data-testid="quick-poll-send">Ask now</Button></div>
    </form>
  );
}
