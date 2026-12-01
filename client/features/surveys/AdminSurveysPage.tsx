import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Bar, Button, Card, CardHead, Chip, ConfirmDialog, EmptyState, Field, LoadingPage, Modal, PageHeader, Segmented, Stat, TextArea, TextInput } from '@/components/ui';
import { IconArrowLeft, IconChevronDown, IconMessage, IconPlus, IconTrash, IconX } from '@/components/icons';
import { useToast } from '@/components/toast';
import { errorMessage } from '@/api/client';
import {
  VIEW_LABEL, audienceSize, useAdminSurvey, useAdminSurveys, useCreateSurvey, useDeleteSurvey, useDuplicateSurvey, useOrgs, useSendSurvey, useSurveyResults, useUpdateSurvey,
} from '@/api/adminHooks';
import { fmtDate, plural } from '@/lib/format';
import type { Role, SurveyDetail, SurveyQuestionInput, SurveyQuestionResult, SurveyQuestionType, SurveySummary } from '@shared/types';

const TYPE_LABEL: Record<SurveyQuestionType, string> = {
  scale: 'Scale 0–10', single_choice: 'Choose one', multi_choice: 'Choose any', yes_no: 'Yes / No', short_text: 'Short answer', long_text: 'Long answer',
};
const STATUS: Record<SurveySummary['status'], { label: string; cls: string }> = {
  draft: { label: 'Draft', cls: 'chip-muted' }, open: { label: 'Open', cls: 'chip-success' }, closed: { label: 'Closed', cls: 'chip-muted' },
};
const blank = (type: SurveyQuestionType = 'scale'): SurveyQuestionInput => ({ type, prompt: '', options: type === 'single_choice' || type === 'multi_choice' ? ['', ''] : [], lowLabel: '', highLabel: '', required: true });

/** /director/surveys — list; /director/surveys/new and /:id/edit — builder; /:id — results. */
export function AdminSurveysPage() {
  const surveys = useAdminSurveys();
  if (surveys.isLoading) return <LoadingPage />;
  const list = surveys.data ?? [];
  return (
    <div className="page" data-testid="surveys-admin">
      <PageHeader eyebrow="Director" title="Surveys" lead="Build a survey, send it to the orgs and people you choose, and read the answers as they arrive."
        actions={<Link to="/director/surveys/new"><Button variant="primary" data-testid="survey-new"><IconPlus /> New survey</Button></Link>} />
      {!list.length ? (
        <Card><EmptyState icon={<IconMessage />} title="No surveys yet" action={<Link to="/director/surveys/new"><Button variant="primary">Build your first survey</Button></Link>}>Ask a few questions, pick who should receive them, and send.</EmptyState></Card>
      ) : (
        <div className="stack">
          {list.map((s) => (
            <Link key={s.id} to={s.status === 'draft' ? `/director/surveys/${s.id}/edit` : `/director/surveys/${s.id}`} className="card card-pad card-link" data-testid="survey-card">
              <div className="spread">
                <div className="grow">
                  <div className="row-wrap"><h3>{s.title}</h3><Chip className={STATUS[s.status].cls}>{STATUS[s.status].label}</Chip>{s.anonymous && <Chip>Anonymous</Chip>}</div>
                  <div className="muted small" style={{ marginTop: 4 }}>
                    {plural(s.questionCount, 'question')} · {s.status === 'draft' ? `Created ${fmtDate(s.createdAt)} · not sent yet` : `Sent ${fmtDate(s.sentAt)} · ${s.responses} of ${s.recipients} answered`}
                  </div>
                </div>
                {s.status !== 'draft' && <div style={{ width: 160 }}><Bar value={s.recipients ? Math.round((s.responses / s.recipients) * 100) : 0} color="var(--accent)" label="Response rate" /></div>}
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

/* ---------- Builder ---------- */

export function SurveyBuilderPage() {
  const { surveyId } = useParams();
  const id = surveyId ? Number(surveyId) : null;
  const existing = useAdminSurvey(id);
  const create = useCreateSurvey();
  const update = useUpdateSurvey();
  const nav = useNavigate();
  const { toast } = useToast();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [anonymous, setAnonymous] = useState(false);
  const [questions, setQuestions] = useState<SurveyQuestionInput[]>([blank()]);
  const [loaded, setLoaded] = useState(id == null);
  const [sendFor, setSendFor] = useState<SurveyDetail | null>(null);

  useEffect(() => {
    if (!existing.data || loaded) return;
    setTitle(existing.data.title); setDescription(existing.data.description); setAnonymous(existing.data.anonymous);
    setQuestions(existing.data.questions.length ? existing.data.questions : [blank()]);
    setLoaded(true);
  }, [existing.data, loaded]);

  if (id != null && (existing.isLoading || !loaded)) return <LoadingPage />;
  if (existing.data && existing.data.status !== 'draft') {
    return <div className="page page-narrow"><EmptyState title="This survey has been sent" action={<Link to={`/director/surveys/${id}`}><Button variant="primary">See results</Button></Link>}>Questions are locked once a survey is out, so every answer is to the same question. Duplicate it from the results page to make a new version.</EmptyState></div>;
  }

  const setQ = (i: number, patch: Partial<SurveyQuestionInput>) => setQuestions((qs) => qs.map((q, j) => (j === i ? { ...q, ...patch } : q)));
  const move = (i: number, d: -1 | 1) => setQuestions((qs) => { const next = [...qs]; const j = i + d; if (j < 0 || j >= next.length) return qs; [next[i], next[j]] = [next[j]!, next[i]!]; return next; });
  const busy = create.isPending || update.isPending;
  const save = (then: 'stay' | 'send') => {
    const body = { title, description, anonymous, questions: questions.filter((q) => q.prompt.trim() || q.options.some((o) => o.trim())) };
    const done = {
      onSuccess: (s: SurveyDetail) => {
        setQuestions(s.questions.length ? s.questions : [blank()]);
        if (then === 'send') setSendFor(s); else toast('Draft saved.');
        if (id == null) nav(`/director/surveys/${s.id}/edit`, { replace: true });
      },
      onError: (err: unknown) => toast(errorMessage(err), 'error'),
    };
    if (id == null) create.mutate(body, done); else update.mutate({ id, ...body }, done);
  };

  return (
    <div className="page page-narrow" data-testid="survey-builder">
      <Link to="/director/surveys" className="row small" style={{ marginBottom: 12 }}><IconArrowLeft /> All surveys</Link>
      <PageHeader eyebrow="Survey" title={id == null ? 'New survey' : 'Edit draft'} lead="Nobody sees a draft. You choose who receives it when you send." />
      <Card>
        <div className="stack">
          <Field label="Title" htmlFor="sv-title"><TextInput id="sv-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} placeholder="e.g. Mid-program check-in" data-testid="survey-title" /></Field>
          <Field label="Introduction" htmlFor="sv-desc" hint="Shown at the top of the survey. Say why you’re asking and how answers will be used.">
            <TextArea id="sv-desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} rows={2} />
          </Field>
          <label className="adm-check"><input type="checkbox" checked={anonymous} onChange={(e) => setAnonymous(e.target.checked)} /> Anonymous — results never show who gave which answer</label>
        </div>
      </Card>
      {questions.map((q, i) => (
        <Card key={q.id ?? `new-${i}`} style={{ marginTop: 12 }} data-testid="survey-question">
          <div className="spread" style={{ marginBottom: 10 }}>
            <b className="muted small">Question {i + 1}</b>
            <div className="row">
              <Button size="sm" variant="ghost" icon aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}><IconChevronDown style={{ transform: 'rotate(180deg)' }} /></Button>
              <Button size="sm" variant="ghost" icon aria-label="Move down" disabled={i === questions.length - 1} onClick={() => move(i, 1)}><IconChevronDown /></Button>
              <Button size="sm" variant="ghost" icon aria-label="Remove question" disabled={questions.length === 1} onClick={() => setQuestions((qs) => qs.filter((_, j) => j !== i))}><IconTrash /></Button>
            </div>
          </div>
          <div className="stack">
            <TextInput value={q.prompt} onChange={(e) => setQ(i, { prompt: e.target.value })} maxLength={500} placeholder="What would you like to ask?" aria-label={`Question ${i + 1}`} data-testid="question-prompt" />
            <div className="row-wrap">
              <select value={q.type} aria-label="Answer type" data-testid="question-type"
                onChange={(e) => { const type = e.target.value as SurveyQuestionType; const choice = type === 'single_choice' || type === 'multi_choice'; setQ(i, { type, options: choice ? (q.options.length >= 2 ? q.options : ['', '']) : [] }); }}
                style={{ width: 'auto' }}>
                {(Object.keys(TYPE_LABEL) as SurveyQuestionType[]).map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}
              </select>
              <label className="adm-check"><input type="checkbox" checked={q.required} onChange={(e) => setQ(i, { required: e.target.checked })} /> Required</label>
            </div>
            {(q.type === 'single_choice' || q.type === 'multi_choice') && (
              <div className="stack" style={{ gap: 6 }}>
                {q.options.map((o, k) => (
                  <div className="row" key={k}>
                    <TextInput value={o} onChange={(e) => setQ(i, { options: q.options.map((x, m) => (m === k ? e.target.value : x)) })} maxLength={200} placeholder={`Choice ${k + 1}`} aria-label={`Choice ${k + 1}`} data-testid="question-option" />
                    <Button size="sm" variant="ghost" icon aria-label="Remove choice" disabled={q.options.length <= 2} onClick={() => setQ(i, { options: q.options.filter((_, m) => m !== k) })}><IconX /></Button>
                  </div>
                ))}
                <div><Button size="sm" variant="ghost" onClick={() => setQ(i, { options: [...q.options, ''] })}><IconPlus /> Add a choice</Button></div>
              </div>
            )}
            {q.type === 'scale' && (
              <div className="field-row">
                <TextInput value={q.lowLabel} onChange={(e) => setQ(i, { lowLabel: e.target.value })} maxLength={60} placeholder="Label for 0 (optional)" aria-label="Label for 0" />
                <TextInput value={q.highLabel} onChange={(e) => setQ(i, { highLabel: e.target.value })} maxLength={60} placeholder="Label for 10 (optional)" aria-label="Label for 10" />
              </div>
            )}
          </div>
        </Card>
      ))}
      <div className="row-wrap" style={{ marginTop: 12 }}>
        <Button variant="secondary" onClick={() => setQuestions((qs) => [...qs, blank(qs[qs.length - 1]?.type)])} data-testid="question-add"><IconPlus /> Add question</Button>
      </div>
      <div className="adm-savebar">
        <Button variant="secondary" loading={busy} disabled={!title.trim()} onClick={() => save('stay')} data-testid="survey-save">Save draft</Button>
        <Button variant="primary" loading={busy} disabled={!title.trim()} onClick={() => save('send')} data-testid="survey-send-open">Save and choose who gets it</Button>
      </div>
      {sendFor && <SendDialog survey={sendFor} onClose={() => setSendFor(null)} onSent={() => nav(`/director/surveys/${sendFor.id}`)} />}
    </div>
  );
}

function SendDialog({ survey, onClose, onSent }: { survey: SurveyDetail; onClose: () => void; onSent: () => void }) {
  const orgs = useOrgs();
  const send = useSendSurvey();
  const { toast } = useToast();
  const [everyone, setEveryone] = useState(true);
  const [orgIds, setOrgIds] = useState<number[]>([]);
  const [views, setViews] = useState<Role[]>(['dreamer']);
  const [count, setCount] = useState<number | null>(null);
  const active = (orgs.data ?? []).filter((o) => !o.archivedAt);
  const ready = views.length > 0 && (everyone || orgIds.length > 0);
  useEffect(() => {
    setCount(null);
    if (!ready) return;
    let live = true;
    audienceSize(survey.id, { orgIds: everyone ? 'all' : orgIds, views }).then((r) => { if (live) setCount(r.people); }).catch(() => {});
    return () => { live = false; };
  }, [survey.id, everyone, orgIds, views, ready]);
  const toggleOrg = (id: number) => setOrgIds((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
  const toggleView = (v: Role) => setViews((c) => (c.includes(v) ? c.filter((x) => x !== v) : [...c, v]));
  return (
    <Modal open onClose={onClose} title={survey.status === 'draft' ? 'Send survey' : 'Send to more people'}>
      <div className="stack" data-testid="survey-send-dialog">
        <div className="field">
          <span className="field-label">Which orgs?</span>
          <Segmented value={everyone ? 'all' : 'some'} onChange={(v) => setEveryone(v === 'all')} options={[{ value: 'all', label: 'Everyone' }, { value: 'some', label: 'Chosen orgs' }]} ariaLabel="Orgs" />
          {!everyone && (active.length ? <div className="row-wrap" style={{ marginTop: 6 }}>{active.map((o) => (
            <label key={o.id} className="adm-check" data-testid="send-org"><input type="checkbox" checked={orgIds.includes(o.id)} onChange={() => toggleOrg(o.id)} /> {o.name}</label>
          ))}</div> : <span className="muted small">No orgs yet.</span>)}
        </div>
        <div className="field">
          <span className="field-label">Who in them?</span>
          <div className="row-wrap">
            {(['dreamer', 'coach', 'director'] as Role[]).map((v) => (
              <label key={v} className="adm-check"><input type="checkbox" checked={views.includes(v)} onChange={() => toggleView(v)} /> {v === 'dreamer' ? 'Dreamers' : v === 'coach' ? 'Coaches' : 'Directors'}</label>
            ))}
          </div>
        </div>
        <div className="callout callout-muted" data-testid="send-count">
          <span>{!ready ? 'Choose who should receive it.' : count == null ? 'Counting…' : count === 0 ? 'Nobody matches yet.' : `${plural(count, 'person', 'people')} will find “${survey.title}” waiting in the app${survey.status !== 'draft' ? ' (people who already have it are not sent it twice)' : ''}.`}</span>
        </div>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <Button variant="secondary" onClick={onClose}>Not yet</Button>
          <Button variant="primary" disabled={!ready || !count} loading={send.isPending} data-testid="survey-send"
            onClick={() => send.mutate({ id: survey.id, orgIds: everyone ? 'all' : orgIds, views }, { onSuccess: (r) => { toast(`Sent to ${plural(r.added, 'person', 'people')}.`); onSent(); }, onError: (e) => toast(errorMessage(e), 'error') })}>
            Send survey
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/* ---------- Results ---------- */

export function SurveyResultsPage() {
  const { surveyId } = useParams();
  const id = Number(surveyId);
  const [orgId, setOrgId] = useState<number | null>(null);
  const results = useSurveyResults(id, orgId);
  const update = useUpdateSurvey();
  const remove = useDeleteSurvey();
  const duplicate = useDuplicateSurvey();
  const nav = useNavigate();
  const { toast } = useToast();
  const [sending, setSending] = useState(false);
  const [confirm, setConfirm] = useState(false);
  if (results.isLoading) return <LoadingPage />;
  if (!results.data) return <div className="page page-narrow"><EmptyState title="We couldn’t find that survey" action={<Link to="/director/surveys"><Button>All surveys</Button></Link>} /></div>;
  const r = results.data;
  const s = r.survey;
  const fail = (e: unknown) => toast(errorMessage(e), 'error');
  const rate = r.recipients ? Math.round((r.responses / r.recipients) * 100) : 0;
  return (
    <div className="page" data-testid="survey-results">
      <Link to="/director/surveys" className="row small" style={{ marginBottom: 12 }}><IconArrowLeft /> All surveys</Link>
      <PageHeader eyebrow="Survey results" title={<>{s.title} <Chip className={STATUS[s.status].cls}>{STATUS[s.status].label}</Chip>{s.anonymous && <> <Chip>Anonymous</Chip></>}</>} lead={s.description || undefined}
        actions={<>
          {s.status === 'open' && <Button variant="primary" onClick={() => setSending(true)}>Send to more people</Button>}
          {s.status === 'open' && <Button variant="secondary" onClick={() => update.mutate({ id, status: 'closed' }, { onSuccess: () => toast('Survey closed. No more answers will come in.'), onError: fail })} data-testid="survey-close">Close</Button>}
          {s.status === 'closed' && <Button variant="secondary" onClick={() => update.mutate({ id, status: 'open' }, { onSuccess: () => toast('Survey reopened.'), onError: fail })}>Reopen</Button>}
          <a className="btn btn-secondary" href={`/api/admin/surveys/${id}/export.csv`} data-testid="survey-export">Export CSV</a>
          <Button variant="secondary" loading={duplicate.isPending} onClick={() => duplicate.mutate(id, { onSuccess: (d) => { toast('Copied as a new draft.'); nav(`/director/surveys/${d.id}/edit`); }, onError: fail })}>Duplicate</Button>
          <Button variant="ghost" icon aria-label="Delete survey" onClick={() => setConfirm(true)}><IconTrash /></Button>
        </>} />
      <div className="stat-row">
        <Stat label="Sent to" value={r.recipients} sub={s.sentAt ? `since ${fmtDate(s.sentAt)}` : undefined} />
        <Stat label="Answered" value={r.responses} sub={`${rate}% response rate`} />
        <Stat label="Still waiting" value={r.recipients - r.responses} />
      </div>
      {s.audience.length > 1 && (
        <div className="row-wrap" style={{ margin: '16px 0 0' }} role="group" aria-label="Filter by org">
          <button type="button" className="chip chip-button" aria-pressed={orgId == null} onClick={() => setOrgId(null)}>All orgs</button>
          {s.audience.filter((a) => a.org).map((a) => (
            <button key={a.org!.id} type="button" className="chip chip-button" aria-pressed={orgId === a.org!.id} onClick={() => setOrgId(a.org!.id)} data-testid="results-org">{a.org!.name} · {a.responses}/{a.recipients}</button>
          ))}
        </div>
      )}
      <div className="stack" style={{ marginTop: 16 }}>
        {r.questions.map((q, i) => <QuestionResult key={q.question.id} n={i + 1} r={q} responses={r.responses} />)}
      </div>
      {!s.anonymous && r.people.length > 0 && (
        <Card style={{ marginTop: 16 }}>
          <CardHead title="Who has answered" sub={`${r.responses} of ${r.recipients}`} />
          <div className="adm-people-grid">
            {r.people.map((p) => (
              <div key={p.id} className="row small"><span className={`adm-dot${p.submittedAt ? ' on' : ''}`} aria-hidden /><span>{p.name}</span><span className="muted">{p.submittedAt ? fmtDate(p.submittedAt) : 'not yet'}</span></div>
            ))}
          </div>
        </Card>
      )}
      {sending && <SendDialog survey={s} onClose={() => setSending(false)} onSent={() => setSending(false)} />}
      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} danger title="Delete this survey?" confirmLabel="Delete survey" loading={remove.isPending}
        body="The survey and every answer to it are removed for good. Export the answers first if you may need them."
        onConfirm={() => remove.mutate(id, { onSuccess: () => { toast('Survey deleted.'); nav('/director/surveys'); }, onError: fail })} />
    </div>
  );
}

function QuestionResult({ n, r, responses }: { n: number; r: SurveyQuestionResult; responses: number }) {
  const q = r.question;
  const max = Math.max(1, ...r.counts.map((c) => c.count), ...r.distribution);
  return (
    <Card data-testid="question-result">
      <CardHead title={`${n}. ${q.prompt}`} sub={`${TYPE_LABEL[q.type]} · ${r.answered} of ${responses} answered`} />
      {r.answered === 0 ? <p className="muted small">No answers yet.</p> : q.type === 'scale' ? (
        <div>
          <div className="row" style={{ alignItems: 'baseline', gap: 10 }}><span className="serif" style={{ fontSize: 34 }}>{r.average}</span><span className="muted small">average of {r.answered}</span></div>
          <div className="adm-dist" role="img" aria-label={`Distribution: ${r.distribution.map((c, v) => `${v}: ${c}`).join(', ')}`}>
            {r.distribution.map((c, v) => (
              <div key={v} className="adm-dist-col" title={`${v}: ${plural(c, 'answer')}`}>
                <span className="adm-dist-n tnum">{c || ''}</span>
                <span className="adm-dist-bar" style={{ height: `${(c / max) * 56 + (c ? 4 : 1)}px` }} />
                <span className="adm-dist-x tnum">{v}</span>
              </div>
            ))}
          </div>
          {(q.lowLabel || q.highLabel) && <div className="spread muted tiny" style={{ maxWidth: 520 }}><span>{q.lowLabel}</span><span>{q.highLabel}</span></div>}
        </div>
      ) : q.type === 'short_text' || q.type === 'long_text' ? (
        <div className="stack" style={{ gap: 8 }}>
          {r.texts.map((t, i) => (
            <div key={i} className="note-block" style={{ marginTop: 0 }}>{t.text}{(t.name || t.orgName) && <div className="muted tiny" style={{ marginTop: 4 }}>{[t.name, t.orgName].filter(Boolean).join(' · ')}</div>}</div>
          ))}
        </div>
      ) : (
        <div className="stack" style={{ gap: 8 }}>
          {r.counts.map((c) => (
            <div key={c.option} className="adm-count">
              <span className="adm-count-label">{c.option}</span>
              <span className="adm-count-track"><span style={{ width: `${(c.count / max) * 100}%` }} /></span>
              <span className="tnum adm-count-n">{c.count} <span className="muted">· {r.answered ? Math.round((c.count / r.answered) * 100) : 0}%</span></span>
            </div>
          ))}
          {q.type === 'multi_choice' && <div className="muted tiny">People could choose more than one, so percentages can add up to more than 100.</div>}
        </div>
      )}
    </Card>
  );
}
