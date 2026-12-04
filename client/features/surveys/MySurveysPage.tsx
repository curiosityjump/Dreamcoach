import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Button, Card, Chip, EmptyState, LoadingPage, PageHeader } from '@/components/ui';
import { IconArrowLeft, IconArrowRight, IconCheck, IconInfo, IconMessage } from '@/components/icons';
import { errorMessage } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import { saveSurveyDraft, useMySurvey, useMySurveys, useSubmitSurvey } from '@/api/adminHooks';
import { fmtDate, plural } from '@/lib/format';
import { homeFor, WHO_CAN_SEE_PATH } from '@/app/routes';
import { QuestionField, askedQuestions, isAnswered, type Answers } from './SurveyFields';
import type { MySurvey, SurveyQuestion } from '@shared/types';

const closing = (s: MySurvey) => (s.answerableAfterClose ? ' · still open to you' : s.closesAt ? ` · open until ${fmtDate(s.closesAt)}` : '');

/** /surveys — surveys sent to me (any role). */
export function MySurveysPage() {
  const surveys = useMySurveys();
  if (surveys.isLoading) return <LoadingPage />;
  const list = surveys.data ?? [];
  const waiting = list.filter((s) => !s.submittedAt);
  const done = list.filter((s) => s.submittedAt);
  return (
    <div className="page page-narrow" data-testid="my-surveys">
      <PageHeader title="Surveys" lead="Short questions from the Dream Team. Answer when you have a moment; your place is saved if you step away." />
      {!list.length ? <Card><EmptyState icon={<IconMessage />} title="Nothing waiting for you">When a survey is sent to you, it will show up here.</EmptyState></Card> : (
        <div className="stack">
          {waiting.map((s) => (
            <Link key={s.id} to={`/surveys/${s.id}`} className="card card-pad card-link" data-testid="my-survey">
              <div className="split"><div className="split-text"><h2 className="sva-h">{s.title}</h2><div className="muted small">{plural(s.questionCount, 'question')} · about {Math.max(1, Math.round(s.questionCount / 3))} min{s.anonymous ? ' · anonymous' : ''}{closing(s)}</div>{s.countsForCredits && <Chip className="chip-gold sv-credit-chip" data-testid="my-survey-credits">Keeps your Dream Credits earning</Chip>}</div><span className="split-actions"><span className="btn btn-primary btn-sm">{s.inProgress ? 'Continue' : 'Start'}</span></span></div>
            </Link>
          ))}
          {done.map((s) => (
            <Link key={s.id} to={`/surveys/${s.id}`} className="card card-pad card-link card-soft" data-testid="my-survey-done">
              <div className="split"><div className="split-text"><h2 className="sva-h">{s.title}</h2><div className="muted small">Answered {fmtDate(s.submittedAt)}{s.allowEdit ? ' · you can still change your answers' : ''}</div></div><span className="split-actions"><Chip className="chip-success"><IconCheck /> Done</Chip></span></div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

/** A gentle card for a waiting survey, for home pages. Renders nothing when there is none. */
export function SurveyPrompt() {
  const { auth } = useAuth();
  const surveys = useMySurveys();
  if (!auth?.pendingSurveys) return null;
  const next = surveys.data?.find((s) => !s.submittedAt);
  if (!next) return null;
  return (
    <Link to={`/surveys/${next.id}`} className="sv-prompt-card" data-testid="survey-prompt">
      <IconMessage />
      <span className="grow"><b>{next.title}</b><span className="muted small"> · {plural(next.questionCount, 'question')}{next.inProgress ? ' · pick up where you left off' : ''}</span></span>
      <span className="row small">{next.inProgress ? 'Continue' : 'Answer'} <IconArrowRight /></span>
    </Link>
  );
}

/** /surveys/:surveyId — answer a survey (saved as you go), or read back what I answered. */
export function SurveyAnswerPage() {
  const { surveyId } = useParams();
  const id = Number(surveyId);
  const survey = useMySurvey(id);
  const submit = useSubmitSurvey(id);
  const { auth } = useAuth();
  const nav = useNavigate();
  const [answers, setAnswers] = useState<Answers | null>(null);
  const [editing, setEditing] = useState(false);
  const [step, setStep] = useState(0);
  const [missing, setMissing] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [thanks, setThanks] = useState(false);
  const dirty = useRef(false);
  const s = survey.data;

  useEffect(() => { if (s && answers === null) setAnswers(s.answers); }, [s, answers]);

  // A closed survey that counts for their Dream Credits stays answerable until they send it (answerableAfterClose).
  const readOnly = !!s && ((s.status !== 'open' && !s.answerableAfterClose) || (!!s.submittedAt && !editing));
  // Save progress shortly after each change, so a closed tab or a dead battery loses nothing.
  useEffect(() => {
    if (!s || !answers || !dirty.current || s.submittedAt) return;
    setSaved('saving');
    const t = window.setTimeout(() => { void saveSurveyDraft(id, answers).then(() => setSaved('saved')).catch(() => setSaved('idle')); }, 700);
    return () => window.clearTimeout(t);
  }, [answers, id, s]);

  const asked = useMemo(() => (s && answers ? askedQuestions(s.questions, answers) : []), [s, answers]);
  const real = asked.filter((q) => q.type !== 'section');

  if (survey.isLoading || (s && answers === null)) return <LoadingPage />;
  if (!s || !answers) return <div className="page page-narrow"><EmptyState title="That survey isn’t available" action={<Link to="/surveys" className="btn">Your surveys</Link>}>It may have closed.</EmptyState></div>;

  if (thanks) {
    return (
      <div className="page page-narrow" data-testid="survey-thanks">
        <Card><EmptyState icon={<IconCheck />} title="Thank you — your answers are in"
          action={<div className="row-wrap" style={{ justifyContent: 'center' }}><Link to={auth ? homeFor(auth) : '/'} className="btn btn-primary">Back to home</Link><Link to="/surveys" className="btn btn-secondary">Your surveys</Link></div>}>
          {s.thankYou || (s.allowEdit ? 'You can come back and change your answers while the survey is open.' : 'We appreciate you taking the time.')}
          {s.countsForCredits ? <span className="sv-credit-thanks" data-testid="survey-credits-thanks"> Your Dream Credits keep earning.</span> : null}
        </EmptyState></Card>
      </div>
    );
  }

  const set = (q: SurveyQuestion, v: Answers[number] | undefined) => {
    dirty.current = true;
    setMissing(null);
    setError(null);
    setAnswers((a) => { const next = { ...(a ?? {}) }; if (v === undefined) delete next[q.id]; else next[q.id] = v; return next; });
  };
  const answeredCount = real.filter((q) => isAnswered(answers[q.id])).length;
  const progress = real.length ? Math.round((answeredCount / real.length) * 100) : 0;
  const firstMissing = () => real.find((q) => q.required && !isAnswered(answers[q.id]));
  const send = () => {
    const m = firstMissing();
    if (m) {
      setMissing(m.id);
      setError('One more to go — this question needs an answer.');
      if (s.onePerPage) setStep(real.findIndex((q) => q.id === m.id));
      else document.getElementById(`sv-q-${m.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    submit.mutate(answers, { onSuccess: () => { dirty.current = false; setEditing(false); setThanks(true); }, onError: (err) => setError(errorMessage(err)) });
  };

  const sectionBefore = (q: SurveyQuestion) => { const i = asked.findIndex((x) => x.id === q.id); for (let j = i - 1; j >= 0; j--) { if (asked[j]!.type === 'section') return asked[j]!; if (asked[j]!.type !== 'section' && s.onePerPage) continue; } return null; };
  const renderQuestion = (q: SurveyQuestion, n: number) => (
    <Card key={q.id} id={`sv-q-${q.id}`} className={missing === q.id ? 'sv-missing' : ''} data-testid="answer-question">
      <div className="sv-prompt"><span className="muted">{n}.</span> {q.prompt}{!q.required && !readOnly && <span className="muted small sv-optional"> · optional</span>}</div>
      {q.help && <p className="muted small sv-help">{q.help}</p>}
      <QuestionField q={q} value={answers[q.id]} onChange={(v) => set(q, v)} readOnly={readOnly} />
      {readOnly && answers[q.id] === undefined && <p className="muted small">No answer.</p>}
      {missing === q.id && <p className="sv-missing-note" role="alert">This one needs an answer.</p>}
    </Card>
  );

  const current = s.onePerPage && !readOnly ? real[Math.min(step, real.length - 1)] : null;
  const last = step >= real.length - 1;
  const next = () => {
    if (current?.required && !isAnswered(answers[current.id])) { setMissing(current.id); return; }
    setMissing(null);
    if (last) send(); else setStep((x) => x + 1);
  };

  return (
    <div className="page page-narrow" data-testid="survey-answer">
      <Link to="/surveys" className="row small hit" style={{ marginBottom: 12 }}><IconArrowLeft /> Surveys</Link>
      <PageHeader title={s.title} lead={s.description || undefined} />
      {s.countsForCredits && !s.submittedAt && (
        <div className="callout callout-gold" style={{ marginBottom: 12 }} data-testid="survey-credits-note">
          <IconInfo />
          <span><b>This survey keeps your Dream Credits earning.</b> Months don't earn credits while it's open. Your answers are saved as you go.</span>
        </div>
      )}
      <div className="callout callout-muted" style={{ marginBottom: 16 }}>
        <IconInfo />
        <span>
          {s.submittedAt && !editing ? `You answered this on ${fmtDate(s.submittedAt)}.` : s.anonymous ? 'This survey is anonymous: the Director sees the answers, never who gave them.' : `Your answers go to the Dream Team Director, who runs the program, with your name.${auth?.user.role === 'dreamer' ? ' They are separate from your journal and your private entries.' : ''}`}
          {s.closesAt && !s.submittedAt && !s.answerableAfterClose ? ` Open until ${fmtDate(s.closesAt)}.` : ''}
          {s.answerableAfterClose ? ' It has closed for others, and stays open to you.' : ''}
          {!s.submittedAt && <> <Link to={WHO_CAN_SEE_PATH} className="hit">Who can see this?</Link></>}
          {s.submittedAt && !editing && s.status === 'open' && !s.allowEdit && ' Answers to this survey can’t be changed once sent.'}
          {s.submittedAt && !editing && s.status !== 'open' && ' This survey is now closed.'}
          {s.submittedAt && s.allowEdit && !editing && s.status === 'open' && <> <button type="button" className="sv-link hit" onClick={() => setEditing(true)} data-testid="answer-edit">Change my answers</button></>}
        </span>
      </div>
      {!readOnly && (
        <div className="sv-progress" data-testid="answer-progress">
          <div className="sv-progress-track" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} aria-label="Progress"><span style={{ width: `${progress}%` }} /></div>
          <span className="small tnum" style={{ color: 'var(--ink-2)' }} role="status">{answeredCount} of {real.length} answered{saved === 'saved' ? ' · saved' : saved === 'saving' ? ' · saving…' : ''}</span>
        </div>
      )}
      {current ? (
        <div className="stack" onKeyDown={(e) => { if (e.key === 'Enter' && (e.target as HTMLElement).tagName !== 'TEXTAREA') { e.preventDefault(); next(); } }}>
          {(() => { const sec = sectionBefore(current); return sec ? <div className="sv-section"><h2>{sec.prompt}</h2>{sec.help && <p className="muted">{sec.help}</p>}</div> : null; })()}
          {renderQuestion(current, step + 1)}
          {error && <div className="callout callout-muted" role="alert"><IconInfo /><span>{error}</span></div>}
          <div className="spread">
            <Button variant="secondary" disabled={step === 0} onClick={() => { setMissing(null); setStep((x) => Math.max(0, x - 1)); }}><IconArrowLeft /> Back</Button>
            <Button variant="primary" size="lg" loading={submit.isPending} onClick={next} data-testid={last ? 'answer-submit' : 'answer-next'}>{last ? 'Send my answers' : <>Next <IconArrowRight /></>}</Button>
          </div>
        </div>
      ) : (
        <div className="stack">
          {(() => { let n = 0; return asked.map((q) => q.type === 'section'
            ? <div key={q.id} className="sv-section"><h2>{q.prompt}</h2>{q.help && <p className="muted">{q.help}</p>}</div>
            : renderQuestion(q, ++n)); })()}
          {error && <div className="callout callout-muted" role="alert"><IconInfo /><span>{error}</span></div>}
          {!readOnly && (
            <div className="sv-foot">
              {editing && <Button variant="secondary" onClick={() => { setEditing(false); setAnswers(s.answers); }}>Keep my earlier answers</Button>}
              <Button variant="primary" size="lg" loading={submit.isPending} onClick={send} data-testid="answer-submit">{editing ? 'Save my changes' : 'Send my answers'}</Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
