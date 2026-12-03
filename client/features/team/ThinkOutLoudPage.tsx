import { AiText, plainAiText } from '@/components/AiText';
/**
 * Think out loud: write (or dictate) everything on your mind about the team's work; get a suggested plan in the
 * team's own terms; untick what you don't want or say what to change; then "Set it up" makes it on the server through
 * the normal rules. Nothing is made, and nothing is stored on the server, until that last step.
 *
 * What is sent is team-project data only, and the page says so in full before anything goes.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Card, DiscardGuard, LoadingPage, PageHeader, TextArea } from '@/components/ui';
import { IconArrowLeft, IconBoard, IconCheck, IconEdit, IconInfo, IconList, IconMessage, IconPlus, IconSparkle, IconStar, IconSun } from '@/components/icons';
import { ApiRequestError, errorMessage } from '@/api/client';
import { usePriorities, useProjects, useThinkApply, useThinkPlan, useThinkStatus, type ThinkHistory } from '@/api/teamHooks';
import { useUser } from '@/auth/AuthContext';
import { plural } from '@/lib/format';
import { wouldBump } from '@shared/priorities';
import { IMPORTANCE_WORDS, dueWords, fmtDay, isDay } from '@shared/teamDates';
import { previewUpdate } from '@shared/thinkPlan';
import type { ThinkApplyItem, ThinkItem, ThinkItemCore, ThinkKind, ThinkMade, ThinkPlan, ThinkSent, ThinkSkipped, ThinkStatus } from '@shared/types';
import { todayKey } from './teamShared';

const EXAMPLE = 'The invitations still have not gone out. Maybe one day we film a highlights video. Book the community room: the deposit is paid now.';
const PAUSED = 'Think out loud is paused for you while the Director takes a look. It will be back soon.';
const OFFLINE = 'Couldn’t reach Dream Coach. Your words are kept; try again in a moment.';
const KINDS: ThinkKind[] = ['project', 'task', 'steps', 'update', 'comment', 'idea', 'priority'];
const CORE_KEYS: (keyof ThinkItemCore)[] = ['ref', 'kind', 'title', 'notes', 'why', 'tasks', 'projectId', 'projectRef', 'taskId', 'taskRef', 'column', 'when', 'deadline', 'who', 'importance', 'labels', 'rank'];
/** The same item across a revision: its kind and what it is about (an existing task or project, or its title). */
const sameKey = (i: ThinkItemCore) => `${i.kind}|${i.taskId || ''}|${i.taskRef ? '' : i.kind === 'priority' || i.kind === 'steps' || i.kind === 'update' || i.kind === 'comment' ? '' : i.title.trim().toLowerCase()}`;
/** A plan item without what the server looked up for the screen: this is what goes back. */
const core = (i: ThinkItem): ThinkItemCore => Object.fromEntries(CORE_KEYS.map((k) => [k, i[k]])) as unknown as ThinkItemCore;

/* ---------- Kept in this browser until it is set up ---------- */
interface Saved { text: string; plan: ThinkPlan | null; history: ThinkHistory[]; off: string[]; sent: ThinkSent | null }
const storeKey = (userId: number) => `dc.think.${userId}`;
const okItem = (x: unknown): x is ThinkItem => {
  const i = x as ThinkItem;
  return !!i && typeof i === 'object' && typeof i.ref === 'string' && KINDS.includes(i.kind) && typeof i.title === 'string' && typeof i.notes === 'string' && typeof i.why === 'string'
    && Array.isArray(i.tasks) && i.tasks.every((t) => typeof t === 'string') && Array.isArray(i.labels) && typeof i.when === 'string' && typeof i.who === 'string'
    && typeof i.projectId === 'number' && typeof i.taskId === 'number' && typeof i.rank === 'number'
    && (i.before == null || (typeof i.before === 'object' && Array.isArray(i.before.checklist)));
};
const okPlan = (p: unknown): p is ThinkPlan => {
  const plan = p as ThinkPlan;
  return !!plan && typeof plan.summary === 'string' && Array.isArray(plan.questions) && plan.questions.every((q) => typeof q === 'string') && Array.isArray(plan.items) && plan.items.every(okItem);
};
/** What was kept, or a blank start. Anything that looks odd is dropped rather than risk the screen. */
function readSaved(userId: number): Saved {
  const blank: Saved = { text: '', plan: null, history: [], off: [], sent: null };
  try {
    const s = JSON.parse(localStorage.getItem(storeKey(userId)) ?? 'null') as Partial<Saved> | null;
    if (!s || typeof s !== 'object') return blank;
    const text = typeof s.text === 'string' ? s.text : '';
    if (!okPlan(s.plan)) return { ...blank, text };
    const history = Array.isArray(s.history) && s.history.every((h) => h && typeof h.feedback === 'string' && okPlan(h.plan)) ? s.history : [];
    const sent = s.sent && typeof s.sent === 'object' && typeof s.sent.projects === 'number' ? s.sent : null;
    return { text, plan: s.plan, history, off: Array.isArray(s.off) ? s.off.filter((r) => typeof r === 'string') : [], sent };
  } catch { return blank; }
}
function writeSaved(userId: number, s: Saved | null) {
  try {
    if (s && (s.text || s.plan)) localStorage.setItem(storeKey(userId), JSON.stringify(s)); else localStorage.removeItem(storeKey(userId));
  } catch { /* kept for this visit only */ }
}
/** A plan is waiting in this browser (the Projects page then says "Back to your plan"). */
export const hasSavedPlan = (userId: number) => !!readSaved(userId).plan;

/* ---------- Page ---------- */
export function ThinkOutLoudPage() {
  const { user } = useUser();
  const nav = useNavigate();
  const qc = useQueryClient();
  const status = useThinkStatus();
  const ask = useThinkPlan();
  const apply = useThinkApply();
  const [saved] = useState(() => readSaved(user.id));
  const [text, setText] = useState(saved.text);
  const [plan, setPlan] = useState<ThinkPlan | null>(saved.plan);
  const [history, setHistory] = useState<ThinkHistory[]>(saved.history);
  const [off, setOff] = useState<Set<string>>(() => new Set(saved.off));
  const [sent, setSent] = useState<ThinkSent | null>(saved.sent);
  const [view, setView] = useState<'write' | 'plan'>(saved.plan ? 'plan' : 'write');
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ made: ThinkMade[]; skipped: ThinkSkipped[] } | null>(null);
  useEffect(() => { if (!result) writeSaved(user.id, { text, plan, history, off: [...off], sent }); }, [user.id, text, plan, history, off, sent, result]);

  const explain = (err: unknown) => {
    // Paused: the status says so from now on, and its callout carries the words (once, not twice).
    if (err instanceof ApiRequestError && err.code === 'ai_paused') { qc.setQueryData<ThinkStatus>(['team', 'think', 'status'], (st) => st && { ...st, paused: true }); void qc.invalidateQueries({ queryKey: ['team', 'think', 'status'] }); return; }
    setError(err instanceof ApiRequestError ? errorMessage(err) : OFFLINE);
  };
  const [keptOff, setKeptOff] = useState(0);
  const sort = (hist: ThinkHistory[]) => {
    setError('');
    // On a revision, what the person unticked stays unticked when the same item comes back.
    const wasOff = new Set(hist.length && plan ? plan.items.filter((i) => off.has(i.ref)).map(sameKey) : []);
    ask.mutate({ text: text.trim(), today: todayKey(), history: hist }, {
      onSuccess: (r) => {
        const items = r.plan.items.filter(okItem);
        const stillOff = new Set(items.filter((i) => wasOff.has(sameKey(i))).map((i) => i.ref));
        setPlan({ ...r.plan, items });
        setSent(r.sent); setHistory(hist); setOff(stillOff); setKeptOff(stillOff.size); setFeedback(''); setView('plan');
        window.scrollTo({ top: 0 });
      },
      onError: explain,
    });
  };
  const ticked = useMemo(() => (plan?.items ?? []).filter((i) => !i.problem && !off.has(i.ref)), [plan, off]);
  const setUp = () => {
    setError('');
    const items: ThinkApplyItem[] = ticked.map((i) => (i.kind === 'update' && i.before ? { ...core(i), rev: i.before.rev, removeItemIds: previewUpdate(i.before, i).comesOff.map((c) => c.id) } : core(i)));
    apply.mutate(items, {
      onSuccess: (r) => { writeSaved(user.id, null); setResult(r); window.scrollTo({ top: 0 }); },
      onError: explain,
    });
  };
  const startOver = () => { setPlan(null); setHistory([]); setOff(new Set()); setKeptOff(0); setSent(null); setFeedback(''); setError(''); setView('write'); };
  const again = () => { setResult(null); setText(''); startOver(); };

  if (status.isLoading) return <LoadingPage />;
  const mode = status.data?.mode ?? 'off';
  const back = <Link to="/projects" className="row small" style={{ marginBottom: 12 }}><IconArrowLeft style={{ width: 14, height: 14 }} /> All projects</Link>;
  if (mode === 'off') {
    return (
      <div className="page page-narrow" data-testid="think-off">
        {back}
        <PageHeader eyebrow="Team" title="Think out loud" />
        <div className="callout callout-muted" role="status"><IconInfo /> <span>Think out loud isn’t connected on this server yet.</span></div>
      </div>
    );
  }
  const sample = mode === 'sample';
  const paused = !!status.data?.paused;
  const max = status.data?.textMax ?? 20000;
  const alert = error && <p className="tm-think-error" role="alert" data-testid="think-error"><IconInfo /> {error}</p>;

  if (result) {
    return (
      <div className="page page-narrow" data-testid="think-done">
        {back}
        <PageHeader eyebrow="Team" title="Think out loud" />
        <Card>
          <h2 className="tm-think-h">{result.made.length ? 'Set up:' : 'Nothing was set up.'}</h2>
          <ul className="tm-think-made" data-testid="think-made">
            {result.made.map((m, n) => <li key={n}><IconCheck /> <Link to={m.href}>{m.label}</Link></li>)}
          </ul>
          {result.skipped.length > 0 && (
            <>
              <h2 className="tm-think-h">Left out:</h2>
              <ul className="tm-think-skipped" data-testid="think-skipped">{result.skipped.map((s) => <li key={s.ref}><b>{s.title}</b> <span className="muted">{s.reason}</span></li>)}</ul>
            </>
          )}
          <div className="tm-think-end">
            <Button variant="secondary" onClick={again} data-testid="think-again">Think out loud again</Button>
            <Button variant="primary" onClick={() => nav('/projects')} data-testid="think-finish">Done</Button>
          </div>
        </Card>
      </div>
    );
  }

  if (plan && view === 'plan') {
    return (
      <div className="page page-narrow tm-think" data-testid="think-plan">
        <DiscardGuard when title="Leave this plan for now?" body="It will be here when you come back." confirmLabel="Leave" />
        {back}
        <PageHeader eyebrow="Think out loud" title="Check the plan" lead="Nothing has been made yet. Untick what you don’t want, or say what to change." />
        {sample && <div className="callout callout-muted tm-think-note"><IconInfo /> <span><b>Test planner.</b> This plan was made by a simple test planner on this server, not by the AI.</span></div>}
        <AiText className="tm-think-summary" testId="think-summary" text={plan.summary} />
        {sent && (
          <p className="muted small" data-testid="think-sent">
            {sample ? 'Looked at' : 'Sent'}: {plural(sent.projects, 'project')}, {plural(sent.tasks, 'task')}, {plural(sent.ideas, 'idea')}.
            {sent.namesRemoved > 0 && ` ${sent.namesRemoved === 1 ? '1 mention of a dreamer was' : `${sent.namesRemoved} mentions of dreamers were`} left out.`}
          </p>
        )}
        {plan.questions.length > 0 && (
          <div className="callout callout-gold tm-think-qs" data-testid="think-questions">
            <IconMessage />
            <div><b>Worth a word</b><ul>{plan.questions.map((q) => <li key={q}>{plainAiText(q)}</li>)}</ul></div>
          </div>
        )}
        {keptOff > 0 && <p className="muted small" data-testid="think-kept-off">{keptOff === 1 ? 'The item you unticked stays unticked.' : `The ${keptOff} items you unticked stay unticked.`}</p>}
        {!plan.items.length ? <p className="muted">Nothing to set up came out of that. Say what to change below, or go back to your words.</p> : (
          <ul className="tm-think-items">
            {plan.items.map((i) => (
              <PlanCard key={i.ref} item={i} plan={plan} on={!i.problem && !off.has(i.ref)}
                onToggle={() => setOff((s) => { const n = new Set(s); if (n.has(i.ref)) n.delete(i.ref); else n.add(i.ref); return n; })} />
            ))}
          </ul>
        )}
        <div className="tm-think-revise">
          <label htmlFor="tm-think-feedback">Anything to change?</label>
          <TextArea id="tm-think-feedback" rows={2} maxLength={4000} value={feedback} onChange={(e) => setFeedback(e.target.value)} disabled={ask.isPending || apply.isPending}
            placeholder="Make the video its own project. The invitations are Priya’s." data-testid="think-feedback" />
          <div className="split">
            <span className="split-text muted small">{sample ? 'The test planner does not read this; the real one returns a whole revised plan.' : 'You get a whole revised plan. The earlier plan and what you ask for go along.'}</span>
            <span className="split-actions">
              <Button variant="secondary" disabled={!feedback.trim() || ask.isPending || apply.isPending || paused} onClick={() => sort([...history, { plan: { ...plan, items: plan.items.map(core) }, feedback: feedback.trim() }].slice(-6))} data-testid="think-revise">
                {ask.isPending ? 'Revising…' : 'Revise the plan'}
              </Button>
            </span>
          </div>
          {ask.isPending && <p className="muted small" role="status">Reading what you asked for and revising the plan. This takes a few seconds.</p>}
        </div>
        <p className="tm-think-startover"><button type="button" className="tm-linkbtn" onClick={startOver} disabled={ask.isPending || apply.isPending} data-testid="think-start-over">Start over</button> <span className="muted small">drops this plan and keeps your words.</span></p>
        {paused && <div className="callout callout-gold" role="status"><IconInfo /> <span>{PAUSED} You can still set up this plan.</span></div>}
        {alert}
        <div className="action-bar" data-testid="think-bar">
          <span className="action-bar-text">{ticked.length ? 'Made through the team’s normal rules, as you.' : 'Tick at least one to set it up.'}</span>
          <Button variant="secondary" onClick={() => setView('write')} disabled={apply.isPending} data-testid="think-back">Back to my words</Button>
          <Button variant="primary" disabled={!ticked.length || ask.isPending} loading={apply.isPending} onClick={setUp} data-testid="think-apply">Set it up ({ticked.length})</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="page page-narrow tm-think" data-testid="think-write">
      <DiscardGuard when={!!plan} title="Leave this plan for now?" body="It will be here when you come back." confirmLabel="Leave" />
      {back}
      <PageHeader eyebrow="Team" title="Think out loud" lead="Everything on your mind about the team’s work, in any order. You get a suggested plan in the team’s own terms, and you check it before anything is made." />
      <div className="tm-think-field">
        <label htmlFor="tm-think-text">What’s on your mind?</label>
        <TextArea id="tm-think-text" className="tm-think-text" autoGrow={false} value={text} maxLength={max} onChange={(e) => setText(e.target.value)} disabled={ask.isPending}
          placeholder="The graduation invitations still haven’t gone out and I want Priya to own that. The room deposit is paid, so that step is done. Someday we should film a short highlights video…" data-testid="think-text" />
        <div className="split">
          <span className="split-text muted small">You can also dictate with the microphone on your keyboard.</span>
          {text.length > max - 2000 && <span className="muted small tnum" data-testid="think-count">{text.length.toLocaleString()} of {max.toLocaleString()}</span>}
          {sample && <Button variant="ghost" size="sm" onClick={() => setText(EXAMPLE)} disabled={ask.isPending} data-testid="think-example">Try an example</Button>}
        </div>
      </div>

      <div className="tm-think-sent" data-testid="think-what-is-sent">
        {sample ? (
          <p><b>Test planner.</b> This server does not call the AI. It makes a simple plan so you can see how the steps work. Nothing leaves this server.</p>
        ) : (
          <p><b>Sent to Claude (Anthropic) when you press Sort it out:</b> what you write here, today’s date, the team’s first names and roles, and the team’s open projects with their descriptions, columns, tasks (title, who, date, importance, labels, checklist, description, whose top 3 it is in) and ideas for later, plus your own top 3.</p>
        )}
        <p><b>Never sent:</b> anything about dreamers — names, dreams, check-ins, sessions, surveys, groups or KPIs — and task comments. A task, step or idea that mentions a dreamer goes out without its words, and any dreamer’s name in what you write is taken out. It still helps to leave dreamers out.</p>
        <p>Nothing is saved until you press Set it up.{status.data?.demoPerDay != null && ` The demo accounts share ${status.data.demoPerDay} plans a day.`}</p>
      </div>

      {paused && <div className="callout callout-gold" role="status" data-testid="think-paused"><IconInfo /> <span>{PAUSED} Your words are kept.</span></div>}
      {ask.isPending && <p className="tm-think-wait" role="status">Reading your thoughts and sorting them out. This takes a few seconds.</p>}
      {alert}
      <div className="action-bar" data-testid="think-bar">
        {plan && <span className="action-bar-text"><button type="button" className="tm-linkbtn" onClick={() => setView('plan')} data-testid="think-to-plan">Back to the plan</button></span>}
        <Button variant="secondary" onClick={() => nav('/projects')} disabled={ask.isPending}>Cancel</Button>
        <Button variant="primary" disabled={!text.trim() || paused || ask.isPending} onClick={() => sort([])} data-testid="think-sort"><IconSparkle /> {ask.isPending ? 'Reading…' : 'Sort it out'}</Button>
      </div>
    </div>
  );
}

/* ---------- One item of the plan ---------- */
const KIND_ICON: Record<ThinkKind, ReactNode> = {
  project: <IconBoard />, task: <IconPlus />, steps: <IconList />, update: <IconEdit />, comment: <IconMessage />, idea: <IconSun />, priority: <IconStar />,
};
function kindWords(i: ThinkItem, plan: ThinkPlan): string {
  const refProject = i.projectRef ? plan.items.find((x) => x.ref === i.projectRef && x.kind === 'project')?.title : undefined;
  const inTask = i.before ? ` · ${i.before.projectName}` : '';
  switch (i.kind) {
    case 'project': return 'New project';
    case 'task': return refProject ? `Task in ${refProject} (new)` : i.projectName ? `Task in ${i.projectName}` : 'Task';
    case 'steps': return `Add steps to a task${inTask}`;
    case 'update': return `Update a task${inTask}`;
    case 'comment': return `Note on a task${inTask}`;
    case 'idea': return i.projectName ? `Idea for later · belongs with ${i.projectName}` : 'Idea for later';
    case 'priority': return 'My top 3';
  }
}

function PlanCard({ item: i, plan, on, onToggle }: { item: ThinkItem; plan: ThinkPlan; on: boolean; onToggle: () => void }) {
  const projects = useProjects();
  const priorities = usePriorities();
  const today = todayKey();
  const id = `tm-think-${i.ref}`;
  const meta: string[] = [];
  if (i.kind === 'task') {
    if (isDay(i.when)) meta.push(dueWords('ahead', i.deadline ? 'deadline' : 'target', fmtDay(i.when, today)));
    if (i.assignee) meta.push(i.assignee.name);
    if (i.importance && i.importance !== 'normal') meta.push(IMPORTANCE_WORDS[i.importance]);
    if (i.column) meta.push(`In ${i.column}`);
    for (const l of i.labels) meta.push(l);
  }
  const sameName = i.kind === 'project' && (projects.data ?? []).some((p) => !p.archivedAt && p.name.trim().toLowerCase() === i.title.trim().toLowerCase());

  let body: ReactNode = null;
  if (i.kind === 'project' || i.kind === 'task' || i.kind === 'idea') {
    body = (
      <>
        {i.notes && <p className="tm-think-notes">{i.notes}</p>}
        {i.tasks.length > 0 && (
          <>
            <div className="tm-think-label">{i.kind === 'project' ? 'Tasks' : 'Checklist'}</div>
            <ol className="tm-think-steps">{i.tasks.map((t, n) => <li key={n}>{t}</li>)}</ol>
          </>
        )}
      </>
    );
  } else if (i.kind === 'steps') {
    body = (
      <>
        <div className="tm-think-label">Adds to the checklist{i.before && <span className="muted"> · {plural(i.before.checklist.length, 'step')} now</span>}</div>
        <ul className="tm-think-steps is-plain">{i.tasks.map((t, n) => <li key={n}><span className="tm-think-box" aria-hidden /> {t} <span className="tm-think-new">new</span></li>)}</ul>
      </>
    );
  } else if (i.kind === 'comment') {
    body = (
      <>
        <p className="tm-think-notes tm-think-quote">{i.notes}</p>
        <p className="muted small">Posted as a comment from you.</p>
      </>
    );
  } else if (i.kind === 'priority') {
    const mine = priorities.data?.mine ?? [];
    const myTasks = priorities.data?.members[0]?.tasks ?? [];
    const bumpedId = i.taskId ? wouldBump(mine, i.taskId, i.rank || 1) : mine.length >= 3 ? mine[2] : undefined;
    const bumped = myTasks.find((t) => t.id === bumpedId)?.title;
    body = (
      <>
        <p className="tm-think-notes">Puts this at #{i.rank || 1} of your top 3.</p>
        {bumped && <p className="tm-think-warn"><IconInfo /> “{bumped}” would drop off.</p>}
      </>
    );
  } else if (i.kind === 'update' && i.before) {
    const p = previewUpdate(i.before, i);
    body = (
      <div className="tm-think-update" data-testid="think-update">
        {p.checklist && (
          <>
            <div className="tm-think-label">Checklist becomes</div>
            <ul className="tm-think-steps is-plain">
              {p.checklist.map((s, n) => (
                <li key={s.id ?? `new-${n}`} className={s.done ? 'is-done' : undefined}>
                  <span className={`tm-think-box${s.done ? ' is-on' : ''}`} aria-hidden>{s.done && <IconCheck />}</span>
                  <span className="sr-only">{s.done ? 'Done: ' : 'Not done: '}</span>{s.text} {s.isNew && <span className="tm-think-new">new</span>}
                </li>
              ))}
            </ul>
            {p.comesOff.length > 0 && <p className="tm-think-off" data-testid="think-comes-off"><b>Comes off:</b> {p.comesOff.map((c) => c.text).join(' · ')}</p>}
          </>
        )}
        {p.addsToDescription && (
          <>
            <div className="tm-think-label">Adds to the description</div>
            <p className="tm-think-notes tm-think-quote">{p.addsToDescription}</p>
          </>
        )}
        {p.changes.map((c) => (
          <p key={c.field} className="tm-think-change" data-testid="think-change"><b>{c.label}:</b> {c.from} <span aria-hidden>→</span><span className="sr-only"> becomes </span> {c.to}</p>
        ))}
        {!p.checklist && !p.addsToDescription && !p.changes.length && <p className="muted small">Nothing would change.</p>}
      </div>
    );
  }

  return (
    <li className={`tm-think-item${on ? '' : ' is-off'}${i.problem ? ' has-problem' : ''}`} data-testid="think-item" data-kind={i.kind}>
      <label className="tm-think-head" htmlFor={id}>
        <input id={id} type="checkbox" checked={on} disabled={!!i.problem} onChange={onToggle} data-testid="think-tick" />
        <span className="tm-think-headtext">
          <span className="tm-think-kind">{KIND_ICON[i.kind]} {kindWords(i, plan)}</span>
          <b className="tm-think-title">{i.title}</b>
        </span>
      </label>
      <div className="tm-think-body">
        {body}
        {meta.length > 0 && <div className="tm-think-meta">{meta.map((m, n) => <span key={n}>{m}</span>)}</div>}
        {sameName && <p className="tm-think-warn"><IconInfo /> There is already a project with this name.</p>}
        {(i.notes2 ?? []).map((n) => <p key={n} className="tm-think-warn"><IconInfo /> {n}</p>)}
        {i.problem && <p className="tm-think-problem" data-testid="think-problem"><IconInfo /> {i.problem} This one is left out.</p>}
        {i.why && <p className="tm-think-why">{i.why}</p>}
      </div>
    </li>
  );
}
