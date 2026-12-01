import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Button, Card, Chip, EmptyState, LoadingPage, PageHeader, RatingInput, TextArea, TextInput } from '@/components/ui';
import { IconArrowLeft, IconCheck, IconInfo, IconMessage } from '@/components/icons';
import { useToast } from '@/components/toast';
import { errorMessage } from '@/api/client';
import { useMySurvey, useMySurveys, useSubmitSurvey } from '@/api/adminHooks';
import { fmtDate, plural } from '@/lib/format';
import type { SurveyAnswerValue, SurveyQuestion } from '@shared/types';

/** /surveys — surveys sent to me (any role). */
export function MySurveysPage() {
  const surveys = useMySurveys();
  if (surveys.isLoading) return <LoadingPage />;
  const list = surveys.data ?? [];
  const waiting = list.filter((s) => !s.submittedAt);
  const done = list.filter((s) => s.submittedAt);
  return (
    <div className="page page-narrow" data-testid="my-surveys">
      <PageHeader title="Surveys" lead="Short questions from the Dream Team. Answer when you have a moment." />
      {!list.length ? <Card><EmptyState icon={<IconMessage />} title="Nothing waiting for you">When a survey is sent to you, it will show up here.</EmptyState></Card> : (
        <div className="stack">
          {waiting.map((s) => (
            <Link key={s.id} to={`/surveys/${s.id}`} className="card card-pad card-link" data-testid="my-survey">
              <div className="spread"><div><h3>{s.title}</h3><div className="muted small">{plural(s.questionCount, 'question')} · sent {fmtDate(s.sentAt)}{s.anonymous ? ' · anonymous' : ''}</div></div><Button variant="primary" size="sm">Answer</Button></div>
            </Link>
          ))}
          {done.map((s) => (
            <Link key={s.id} to={`/surveys/${s.id}`} className="card card-pad card-link card-soft" data-testid="my-survey-done">
              <div className="spread"><div><h3>{s.title}</h3><div className="muted small">Answered {fmtDate(s.submittedAt)}</div></div><Chip className="chip-success"><IconCheck /> Done</Chip></div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

/** /surveys/:surveyId — answer a survey, or read back what I answered. */
export function SurveyAnswerPage() {
  const { surveyId } = useParams();
  const id = Number(surveyId);
  const survey = useMySurvey(id);
  const submit = useSubmitSurvey(id);
  const nav = useNavigate();
  const { toast } = useToast();
  const [answers, setAnswers] = useState<Record<number, SurveyAnswerValue>>({});
  const [error, setError] = useState<string | null>(null);
  if (survey.isLoading) return <LoadingPage />;
  const s = survey.data;
  if (!s) return <div className="page page-narrow"><EmptyState title="That survey isn’t available" action={<Link to="/surveys"><Button>Your surveys</Button></Link>}>It may have closed.</EmptyState></div>;
  const readOnly = !!s.submittedAt || s.status !== 'open';
  const value = (q: SurveyQuestion) => (readOnly ? s.answers[q.id] : answers[q.id]);
  const set = (q: SurveyQuestion, v: SurveyAnswerValue | undefined) => setAnswers((a) => { const next = { ...a }; if (v === undefined) delete next[q.id]; else next[q.id] = v; return next; });
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    submit.mutate(answers, { onSuccess: () => { toast('Thank you — your answers are in.'); nav('/surveys'); }, onError: (err) => setError(errorMessage(err)) });
  };
  return (
    <div className="page page-narrow" data-testid="survey-answer">
      <Link to="/surveys" className="row small" style={{ marginBottom: 12 }}><IconArrowLeft /> Surveys</Link>
      <PageHeader title={s.title} lead={s.description || undefined} />
      <div className="callout callout-muted" style={{ marginBottom: 16 }}>
        <IconInfo />
        <span>{readOnly ? `You answered this on ${fmtDate(s.submittedAt)}.` : s.anonymous ? 'This survey is anonymous: the Director sees the answers, never who gave them.' : 'Your answers go to the Dream Team Director with your name. They are separate from your journal and your private entries.'}</span>
      </div>
      <form onSubmit={onSubmit} className="stack">
        {s.questions.map((q, i) => {
          const v = value(q);
          return (
            <Card key={q.id} data-testid="answer-question">
              <div className="sv-prompt"><span className="muted">{i + 1}.</span> {q.prompt}{q.required && !readOnly && <span className="muted small"> · required</span>}</div>
              {q.type === 'scale' && (
                <>
                  <RatingInput value={typeof v === 'number' ? v : null} onChange={(n) => set(q, n ?? undefined)} label={q.prompt} disabled={readOnly} allowClear />
                  {(q.lowLabel || q.highLabel) && <div className="spread muted tiny" style={{ marginTop: 6 }}><span>{q.lowLabel}</span><span>{q.highLabel}</span></div>}
                </>
              )}
              {q.type === 'yes_no' && (
                <div className="row-wrap" role="radiogroup" aria-label={q.prompt}>
                  {[true, false].map((b) => <button key={String(b)} type="button" role="radio" aria-checked={v === b} className={`sv-choice${v === b ? ' on' : ''}`} disabled={readOnly} onClick={() => set(q, v === b ? undefined : b)}>{b ? 'Yes' : 'No'}</button>)}
                </div>
              )}
              {q.type === 'single_choice' && (
                <div className="stack" style={{ gap: 6 }} role="radiogroup" aria-label={q.prompt}>
                  {q.options.map((o) => <button key={o} type="button" role="radio" aria-checked={v === o} className={`sv-choice block${v === o ? ' on' : ''}`} disabled={readOnly} onClick={() => set(q, v === o ? undefined : o)}>{o}</button>)}
                </div>
              )}
              {q.type === 'multi_choice' && (
                <div className="stack" style={{ gap: 6 }} role="group" aria-label={q.prompt}>
                  {q.options.map((o) => {
                    const list = Array.isArray(v) ? v : [];
                    const on = list.includes(o);
                    return <button key={o} type="button" role="checkbox" aria-checked={on} className={`sv-choice block${on ? ' on' : ''}`} disabled={readOnly} onClick={() => { const next = on ? list.filter((x) => x !== o) : [...list, o]; set(q, next.length ? next : undefined); }}>{o}</button>;
                  })}
                  {!readOnly && <div className="muted tiny">Choose as many as you like.</div>}
                </div>
              )}
              {q.type === 'short_text' && <TextInput value={typeof v === 'string' ? v : ''} onChange={(e) => set(q, e.target.value || undefined)} maxLength={400} readOnly={readOnly} aria-label={q.prompt} />}
              {q.type === 'long_text' && <TextArea value={typeof v === 'string' ? v : ''} onChange={(e) => set(q, e.target.value || undefined)} maxLength={4000} rows={3} readOnly={readOnly} aria-label={q.prompt} />}
              {readOnly && v === undefined && <p className="muted small">No answer.</p>}
            </Card>
          );
        })}
        {error && <div className="callout callout-muted" role="alert"><IconInfo /><span>{error}</span></div>}
        {!readOnly && <div className="row" style={{ justifyContent: 'flex-end' }}><Button variant="primary" size="lg" type="submit" loading={submit.isPending} data-testid="answer-submit">Send my answers</Button></div>}
      </form>
    </div>
  );
}
