import { AiText, plainAiText } from '@/components/AiText';
/**
 * /admin/assistant: type what you want done in the directory; the assistant proposes a numbered plan; nothing
 * changes until you press Run. Needs "Confirm it's you" (15 minutes, this session only). Hidden when the server
 * has no AI service set up.
 */
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Button, Card, LoadingPage, PageHeader, TextArea, TextInput } from '@/components/ui';
import { IconCheck, IconClock, IconEye, IconEyeOff, IconInfo, IconLock, IconSparkle, IconX } from '@/components/icons';
import { ApiRequestError, errorMessage } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import { NotFoundPage } from '@/features/shared/NotFoundPage';
import { fmtDateTime } from '@/lib/format';
import {
  useAssistantAudit, useAssistantCommand, useAssistantStatus, useCancelPlan, useLockStepUp, useRunPlan, useStepUp,
} from '@/api/adminAssistantHooks';
import { ASSISTANT_MAX_HISTORY, ASSISTANT_PLAN_MINUTES, STEP_UP_MINUTES, type AssistantPlan, type AssistantReply, type AssistantRunResult, type AssistantStatus } from '@shared/adminAssistant';
import { WelcomeMessage } from './AddAccountDialog';
import '@/styles/features/admin-assistant.css';

const EXAMPLES = [
  'How many people and orgs are there?',
  'Create a new dreamer account for Sam Rivera in org Oak Grove with a randomly generated password, then write a welcome message for Sam with the login details.',
  'List the orgs.',
];

type PlanState = 'open' | 'cancelled' | 'replaced' | 'ran';
interface Turn { id: number; command: string; reply: AssistantReply; planState: PlanState; result?: AssistantRunResult }

const minutes = (ms: number) => Math.max(1, Math.ceil(ms / 60_000));
const minutesText = (ms: number) => `${minutes(ms)} minute${minutes(ms) === 1 ? '' : 's'}`;

export function AdminAssistantPage() {
  const { auth } = useAuth();
  const isAdmin = auth?.user.role === 'admin';
  const status = useAssistantStatus(isAdmin);
  const [announce, setAnnounce] = useState('');
  if (!isAdmin) return <NotFoundPage />;
  if (status.isLoading) return <LoadingPage />;
  if (!status.data?.available) return <NotFoundPage />;
  const s = status.data;
  return (
    <div className="page page-narrow aa-page" data-testid="assistant-page">
      <PageHeader
        eyebrow={auth?.isDemo ? 'Admin · sample data' : 'Admin'}
        title="Admin assistant"
        lead="Say what you want done with accounts and orgs. The assistant proposes a numbered plan, and nothing changes until you press Run."
      />
      <div className="sr-only" role="status" aria-live="polite" data-testid="assistant-live">{announce}</div>
      {s.elevatedForMs ? (
        <>
          <ElevatedBar status={s} dataAt={status.dataUpdatedAt} onExpired={() => void status.refetch()} announce={setAnnounce} />
          <Conversation status={s} announce={setAnnounce} onNeedsConfirm={() => void status.refetch()} />
        </>
      ) : (
        <ConfirmCard status={s} announce={setAnnounce} />
      )}
      <RecentActions />
      <details className="aa-details" data-testid="assistant-sent-details">
        <summary>What is sent to the AI service, and what never is</summary>
        <p>Your request goes to an outside AI service (Anthropic’s Claude), along with what it looks up to make a plan: <strong>admin directory data only</strong> — names, email addresses, views, org names and invite-link settings for this {auth?.isDemo ? 'sample' : ''} directory.</p>
        <ul>
          <li>Never sent: passwords (new ones are made on this server after you press Run), invite-link addresses, or anything dreamers wrote — dreams, intention items, journals, notes or survey answers.</li>
          <li>The assistant cannot change anything itself. It can only add steps to a plan, and each step is checked by the same rules as the People and Orgs pages.</li>
          <li>This app keeps a short record of each plan that ran: who, when, what was asked and what each step did. Not the conversation and never a password.</li>
        </ul>
      </details>
    </div>
  );
}

/* ---------- Confirm it's you ---------- */

function ConfirmCard({ status, announce }: { status: AssistantStatus; announce: (s: string) => void }) {
  const stepUp = useStepUp();
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  const locked = status.lockedForMs;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!password) return;
    setError(null);
    stepUp.mutate(password, {
      onSuccess: () => { setPassword(''); announce(`Confirmed for ${STEP_UP_MINUTES} minutes.`); },
      onError: (err) => {
        const msg = errorMessage(err);
        setError(msg); announce(msg); setPassword('');
      },
    });
  };
  return (
    <Card className="aa-confirm" data-testid="step-up-card">
      <h2><IconLock /> Confirm it’s you</h2>
      <p>The assistant can add accounts and change who can do what, so enter your own password first. This keeps the assistant open for {STEP_UP_MINUTES} minutes on this device only, and ends when you sign out or switch view.</p>
      {locked ? (
        <div className="callout callout-muted" role="alert" data-testid="step-up-locked"><IconClock /><span>Too many wrong passwords, so this is paused. Try again in {minutesText(locked)}.</span></div>
      ) : (
        <form onSubmit={submit} className="stack" data-testid="step-up-form">
          {error && <div className="callout callout-muted" role="alert" data-testid="step-up-error"><IconInfo /><span>{error}</span></div>}
          <label htmlFor={id} className="field-label">Your password</label>
          <div className="aa-password">
            <TextInput id={id} type={show ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required data-testid="step-up-password" />
            <Button type="button" variant="ghost" onClick={() => setShow((v) => !v)} aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show}>{show ? <IconEyeOff /> : <IconEye />}</Button>
          </div>
          <div><Button type="submit" variant="primary" loading={stepUp.isPending} disabled={!password} data-testid="step-up-submit">Confirm</Button></div>
        </form>
      )}
    </Card>
  );
}

function ElevatedBar({ status, dataAt, onExpired, announce }: { status: AssistantStatus; dataAt: number; onExpired: () => void; announce: (s: string) => void }) {
  const lock = useLockStepUp();
  const until = dataAt + (status.elevatedForMs ?? 0);
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 15_000); return () => clearInterval(t); }, []);
  const left = until - now;
  useEffect(() => { if (left <= 0) { announce('Your confirmation has ended. Enter your password again to continue.'); onExpired(); } }, [left <= 0]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="aa-elevated" data-testid="step-up-bar">
      <span><IconCheck /> Confirmed for <b data-testid="step-up-left">{minutesText(Math.max(0, left))}</b> more on this device.</span>
      <Button variant="secondary" size="sm" loading={lock.isPending} onClick={() => lock.mutate(undefined, { onSuccess: () => announce('Locked. Enter your password to use the assistant again.') })} data-testid="step-up-lock"><IconLock /> Lock now</Button>
    </div>
  );
}

/* ---------- The conversation ---------- */

function Conversation({ status, announce, onNeedsConfirm }: { status: AssistantStatus; announce: (s: string) => void; onNeedsConfirm: () => void }) {
  const command = useAssistantCommand();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef<HTMLHeadingElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const fieldId = useId();
  const counterId = useId();
  const max = status.maxCommandChars;
  const over = draft.trim().length > max;
  const count = turns.length;
  useEffect(() => { if (count) { latest.current?.scrollIntoView({ block: 'start', behavior: 'auto' }); latest.current?.focus({ preventScroll: true }); } }, [count]);

  const send = (text: string) => {
    const cmd = text.trim();
    if (!cmd || cmd.length > max || pending) return;
    setError(null); setPending(cmd); announce('Working on a plan.');
    command.mutate({ command: cmd, history: turns.slice(-ASSISTANT_MAX_HISTORY).map((t) => ({ command: t.command, modelText: t.reply.modelText })) }, {
      onSuccess: (reply) => {
        setTurns((list) => [...list.map((t) => (reply.plan && t.planState === 'open' && t.reply.plan ? { ...t, planState: 'replaced' as const } : t)), { id: Date.now(), command: cmd, reply, planState: 'open' }]);
        setDraft('');
        announce(`${plainAiText(reply.reply)}${reply.plan ? ` A plan with ${reply.plan.steps.length} step${reply.plan.steps.length === 1 ? '' : 's'} follows. Nothing has changed yet.` : ''}`);
      },
      onError: (e) => {
        const msg = e instanceof ApiRequestError ? e.message : e instanceof TypeError ? 'This device seems to be offline, so nothing was sent. Your request is still in the box.' : errorMessage(e);
        setError(msg); setDraft(cmd); announce(msg);
        if (e instanceof ApiRequestError && e.code === 'step_up_required') onNeedsConfirm();
      },
      onSettled: () => setPending(null),
    });
  };
  const update = (id: number, patch: Partial<Turn>) => setTurns((list) => list.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  const startOver = () => { setTurns([]); setError(null); setDraft(''); announce('Conversation cleared.'); box.current?.focus(); };

  return (
    <>
      {turns.length === 0 && !pending && (
        <section className="aa-examples" aria-labelledby={`${fieldId}-ex`} data-testid="assistant-examples">
          <h2 id={`${fieldId}-ex`}>For example</h2>
          <ul>{EXAMPLES.map((q) => <li key={q}><button type="button" className="aa-example" onClick={() => { setDraft(q); box.current?.focus(); }}>{q}</button></li>)}</ul>
          <p className="muted small">Ask for an email address you know; the assistant will ask for one rather than make one up.</p>
        </section>
      )}
      <div className="aa-turns">
        {turns.map((t, i) => (
          <article key={t.id} className="aa-turn" data-testid="assistant-turn">
            <h2 className="aa-you" tabIndex={-1} ref={i === turns.length - 1 ? latest : undefined}><span className="aa-by">You asked</span>{t.command}</h2>
            <Card className="aa-reply">
              <div className="aa-reply-text" data-testid="assistant-reply"><IconSparkle /> <AiText text={t.reply.reply} /></div>
              {t.reply.lookups.length > 0 && <p className="muted small">Looked up: {t.reply.lookups.join(', ')}.</p>}
              {t.reply.plan && <PlanCard plan={t.reply.plan} state={t.planState} result={t.result} announce={announce}
                onState={(planState, result) => update(t.id, { planState, result })} onNeedsConfirm={onNeedsConfirm} />}
            </Card>
          </article>
        ))}
        {pending && (
          <article className="aa-turn" data-testid="assistant-pending">
            <h2 className="aa-you"><span className="aa-by">You asked</span>{pending}</h2>
            <Card className="aa-reply aa-working"><span className="spinner" aria-hidden /> <span>Working on a plan. This can take up to a minute. Nothing changes yet.</span></Card>
          </article>
        )}
      </div>
      <form className="aa-form" onSubmit={(e) => { e.preventDefault(); send(draft); }} data-testid="assistant-form">
        {error && <div className="callout callout-muted" role="alert" data-testid="assistant-error"><IconInfo /><span>{error}</span></div>}
        <label htmlFor={fieldId} className="field-label">{turns.length ? 'Reply or ask for something else' : 'What would you like done?'}</label>
        <TextArea id={fieldId} ref={box} rows={3} value={draft} onChange={(e) => setDraft(e.target.value)} disabled={!!pending} className="aa-input"
          aria-describedby={counterId} aria-invalid={over || undefined} data-testid="assistant-input"
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(draft); } }} />
        <div className="aa-form-foot">
          <span id={counterId} className={`small ${over ? 'aa-over' : 'muted'}`}>{over ? `${draft.trim().length - max} characters too long. ` : ''}{status.remainingThisHour} of {status.perHour} requests left this hour</span>
          <span className="aa-form-buttons">
            {turns.length > 0 && <Button variant="ghost" onClick={startOver} disabled={!!pending}>Start over</Button>}
            <Button type="submit" variant="primary" disabled={!draft.trim() || over || !!pending || status.remainingThisHour <= 0} data-testid="assistant-send">{pending ? 'Working…' : 'Send'}</Button>
          </span>
        </div>
      </form>
    </>
  );
}

/** Placeholders shown as labelled chips: the real values exist only after Run. */
function Template({ text, steps }: { text: string; steps: AssistantPlan['steps'] }) {
  // {{password:2}} is the second step that makes a password; show which numbered step that is.
  const stepOf = (kind: string, k: number) => steps.filter((s) => (kind === 'password' ? ['create_account', 'reset_password'] : ['create_invite_link']).includes(s.action))[k - 1]?.n ?? k;
  const parts: ReactNode[] = [];
  const re = /\{\{(password|invite_link):(\d+)\}\}|\{\{login_url\}\}/g;
  let at = 0; let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    parts.push(text.slice(at, m.index));
    const label = m[1] ? `${m[1] === 'password' ? 'password' : 'invite link'} from step ${stepOf(m[1], Number(m[2]))}` : 'sign-in page link';
    parts.push(<span key={m.index} className="aa-placeholder">[{label}]</span>);
    at = m.index + m[0].length;
  }
  parts.push(text.slice(at));
  return <div className="aa-template" data-testid="plan-message">{parts}</div>;
}

function PlanCard({ plan, state, result, announce, onState, onNeedsConfirm }: {
  plan: AssistantPlan; state: PlanState; result?: AssistantRunResult; announce: (s: string) => void;
  onState: (s: PlanState, r?: AssistantRunResult) => void; onNeedsConfirm: () => void;
}) {
  const run = useRunPlan();
  const cancel = useCancelPlan();
  const [ticked, setTicked] = useState<number[]>([]);
  const [error, setError] = useState<string | null>(null);
  const sensitive = plan.steps.filter((s) => s.sensitive).map((s) => s.n);
  const ready = sensitive.every((n) => ticked.includes(n));
  const doRun = () => {
    setError(null); announce('Running the plan.');
    run.mutate({ id: plan.id, confirm: ticked }, {
      onSuccess: (r) => { onState('ran', r); announce(r.outcome === 'done' ? `Done. All ${r.steps.length} steps ran.${r.message ? ' The message is ready to copy; it is shown only once.' : ''}` : r.error ?? 'The plan could not be done. Nothing was changed.'); },
      onError: (e) => {
        const msg = errorMessage(e); setError(msg); announce(msg);
        if (e instanceof ApiRequestError && e.code === 'step_up_required') onNeedsConfirm();
        if (e instanceof ApiRequestError && ['plan_not_found', 'plan_expired'].includes(e.code ?? '')) onState('replaced');
      },
    });
  };
  const doCancel = () => cancel.mutate(plan.id, { onSettled: () => { onState('cancelled'); announce('Plan cancelled. Nothing was changed.'); } });

  if (state === 'ran' && result) return <RunResult result={result} />;
  return (
    <section className="aa-plan" aria-label="Proposed plan" data-testid="plan-card">
      <h3>Proposed plan {state === 'open' && <span className="muted small">· nothing has changed yet</span>}</h3>
      <ol className="aa-steps">
        {plan.steps.map((s) => (
          <li key={s.n} data-testid="plan-step" className={s.sensitive ? 'aa-step-sensitive' : ''}>
            <span className="aa-step-n" aria-hidden>{s.n}</span>
            <div className="aa-step-body">
              <span>{s.summary}</span>
              {s.sensitive && state === 'open' && (
                <label className="adm-check aa-tick" data-testid={`plan-tick-${s.n}`}>
                  <input type="checkbox" checked={ticked.includes(s.n)} onChange={() => setTicked((cur) => (cur.includes(s.n) ? cur.filter((x) => x !== s.n) : [...cur, s.n]))} />
                  <span>Yes, do step {s.n}{s.sensitiveReason ? ` — ${s.sensitiveReason}` : ''}</span>
                </label>
              )}
            </div>
          </li>
        ))}
      </ol>
      {plan.messageTemplate && (<><h4>Message, once it has run</h4><Template text={plan.messageTemplate} steps={plan.steps} /></>)}
      {state === 'open' ? (
        <>
          {error && <div className="callout callout-muted" role="alert" data-testid="plan-error"><IconInfo /><span>{error}</span></div>}
          <p className="muted small">This plan stays ready for {ASSISTANT_PLAN_MINUTES} minutes.{sensitive.length ? ` Tick ${sensitive.length === 1 ? 'the marked step' : 'each marked step'} to run it.` : ''}</p>
          <div className="row aa-plan-buttons">
            <Button variant="secondary" onClick={doCancel} loading={cancel.isPending} disabled={run.isPending} data-testid="plan-cancel"><IconX /> Cancel</Button>
            <Button variant="primary" onClick={doRun} loading={run.isPending} disabled={!ready} data-testid="plan-run">Run {plan.steps.length} step{plan.steps.length === 1 ? '' : 's'}</Button>
          </div>
        </>
      ) : (
        <p className="muted small" data-testid="plan-closed">{state === 'cancelled' ? 'Cancelled. Nothing was changed.' : 'This plan is no longer available (a newer one replaced it, or it expired). Nothing was changed.'}</p>
      )}
    </section>
  );
}

const STATUS_LABEL = { done: 'Done', failed: 'Could not be done', undone: 'Undone', not_run: 'Not run' } as const;

function RunResult({ result }: { result: AssistantRunResult }) {
  const secretsText = result.secrets.map((s) => `${s.label}: ${s.value}`).join('\n');
  return (
    <section className="aa-plan" aria-label="What happened" data-testid="run-result">
      <h3>{result.outcome === 'done' ? 'Done' : 'Nothing was changed'}</h3>
      {result.error && <div className="callout callout-muted" role="alert" data-testid="run-error"><IconInfo /><span>{result.error}</span></div>}
      <ol className="aa-steps">
        {result.steps.map((s) => (
          <li key={s.n} data-testid="run-step" className={`aa-run-${s.status}`}>
            <span className="aa-step-n" aria-hidden>{s.status === 'done' ? <IconCheck /> : s.n}</span>
            <div className="aa-step-body"><span>{s.summary}</span><span className="small muted"><b>{STATUS_LABEL[s.status]}.</b> {s.detail}</span></div>
          </li>
        ))}
      </ol>
      {result.message ? <WelcomeMessage message={result.message} /> : result.secrets.length > 0 && <WelcomeMessage message={secretsText} />}
    </section>
  );
}

/* ---------- Recent assistant actions ---------- */

function RecentActions() {
  const audit = useAssistantAudit();
  const list = audit.data ?? [];
  return (
    <section className="aa-audit" aria-labelledby="aa-audit-h" data-testid="assistant-audit">
      <h2 id="aa-audit-h">Recent assistant actions</h2>
      {audit.isLoading ? <p className="muted">Loading…</p> : !list.length ? <p className="muted small">Nothing has been run with the assistant yet.</p> : (
        <ul className="aa-audit-list">
          {list.map((a) => (
            <li key={a.id} data-testid="audit-entry">
              <div className="aa-audit-head"><b>{a.who}</b> <span className="muted small">{fmtDateTime(a.at)} · {a.outcome === 'done' ? `${a.steps.length} step${a.steps.length === 1 ? '' : 's'} done` : 'nothing changed'}</span></div>
              <div className="small aa-audit-cmd">“{a.command}”</div>
              <details><summary className="small">Steps</summary><ol className="small">{a.steps.map((s) => <li key={s.n}>{s.result}</li>)}</ol></details>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

