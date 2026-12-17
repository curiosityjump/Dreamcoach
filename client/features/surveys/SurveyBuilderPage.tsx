import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Button, Card, CardHead, DiscardGuard, EmptyState, Field, LoadingPage, Modal, ModalCancel, PageHeader, Segmented, TextArea, TextInput } from '@/components/ui';
import { IconArrowLeft, IconChevronDown, IconEye, IconPlus, IconTrash, IconX } from '@/components/icons';
import { useToast } from '@/components/toast';
import { errorMessage } from '@/api/client';
import { audienceSize, useAdminSurvey, useCreateSurvey, useOrgs, useSendSurvey, useUpdateSurvey } from '@/api/adminHooks';
import { plural, toLocalInputValue } from '@/lib/format';
import { QuestionField, askedQuestions, type Answers } from './SurveyFields';
import type { Role, SurveyDetail, SurveyQuestion, SurveyQuestionType, SurveySettings } from '@shared/types';

/** The Dream Credits switch (Director): a counted survey holds back earning until it is answered, and stays answerable after it closes. */
export function CountsForCreditsCheck({ value, onChange, sent }: { value: boolean; onChange: (v: boolean) => void; sent?: boolean }) {
  return (
    <div className="cr-survey-check">
      <label className="adm-check"><input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} aria-describedby="cr-survey-check-hint" data-testid="survey-counts-for-credits" /> Counts for Dream Credits</label>
      <p id="cr-survey-check-hint" className="hint">
        Dreamers with Dream Credits stop earning while it's unanswered. They can still answer it after it closes.
        {sent && ' It has been sent, so changing this only affects months from now on: months that have ended keep what they earned.'}
      </p>
    </div>
  );
}

export const TYPE_LABEL: Record<SurveyQuestionType, string> = {
  scale: 'Number scale', stars: 'Star rating', single_choice: 'Choose one', multi_choice: 'Choose any', yes_no: 'Yes / No',
  short_text: 'Short answer', long_text: 'Long answer', number: 'Number', date: 'Date', section: 'Section heading',
};
const ADD_ORDER: SurveyQuestionType[] = ['scale', 'stars', 'single_choice', 'multi_choice', 'yes_no', 'short_text', 'long_text', 'number', 'date', 'section'];
const PRESETS: Record<string, string[]> = {
  Agreement: ['Strongly disagree', 'Disagree', 'Neutral', 'Agree', 'Strongly agree'],
  Frequency: ['Never', 'Rarely', 'Sometimes', 'Often', 'Always'],
  Satisfaction: ['Very dissatisfied', 'Dissatisfied', 'Neutral', 'Satisfied', 'Very satisfied'],
};
/** A question being edited: always has a key, and an id once saved. */
type Draft = Omit<SurveyQuestion, 'id'> & { id?: number };
const isChoice = (t: SurveyQuestionType) => t === 'single_choice' || t === 'multi_choice';
const newKey = () => Math.random().toString(36).slice(2, 10);
const blank = (type: SurveyQuestionType, prompt = ''): Draft => ({
  key: newKey(), type, prompt, help: '', options: isChoice(type) ? ['', ''] : [], allowOther: false,
  min: type === 'stars' ? 1 : 0, max: type === 'stars' ? 5 : 10, lowLabel: '', highLabel: '', required: type !== 'section' && type !== 'long_text', showIf: null,
});
const q = (type: SurveyQuestionType, prompt: string, extra: Partial<Draft> = {}): Draft => ({ ...blank(type, prompt), ...extra });
const DEFAULT_SETTINGS: SurveySettings = { allowEdit: false, onePerPage: false, thankYou: '', closesAt: null, autoEnroll: false, countsForCredits: false };

const TEMPLATES: { name: string; blurb: string; title: string; description: string; questions: () => Draft[] }[] = [
  { name: 'Program pulse', blurb: 'How coaching is going, in five questions.', title: 'Program pulse', description: 'A quick check on how the program is going for you. It takes about two minutes.',
    questions: () => [
      q('scale', 'How valuable have your one-on-one sessions been?', { lowLabel: 'Not valuable', highLabel: 'Extremely valuable' }),
      q('single_choice', 'I feel supported in pursuing my dreams.', { options: PRESETS.Agreement! }),
      q('multi_choice', 'Which parts of the app do you use between sessions?', { options: ['Check-ins', 'Journal', 'Intention items', 'Dream progress', 'None yet'], required: false }),
      q('yes_no', 'Would you recommend the program to someone you know?'),
      q('long_text', 'What is one thing that would make the program better for you?'),
    ] },
  { name: 'New member welcome', blurb: 'Get to know someone who just joined.', title: 'Welcome! A few questions', description: 'Help us get to know you so your first conversation starts in the right place.',
    questions: () => {
      const met = q('yes_no', 'Have you worked with a coach before?');
      return [
        q('section', 'About you', { help: 'There are no wrong answers.' }),
        q('short_text', 'What should we call you?', { required: false }),
        met,
        q('long_text', 'What was most helpful about that experience?', { showIf: { key: met.key, anyOf: ['Yes'] } }),
        q('section', 'Getting started'),
        q('single_choice', 'When is the best time to meet?', { options: ['Mornings', 'Lunchtime', 'Afternoons', 'Evenings'], allowOther: true }),
        q('scale', 'How ready do you feel to start working on a dream?', { lowLabel: 'Not yet', highLabel: 'Very ready' }),
        q('long_text', 'Is there anything you want your coach to know?'),
      ];
    } },
  { name: 'Session feedback', blurb: 'Three questions after a one-on-one.', title: 'How was your session?', description: 'Your feedback helps your coach make each conversation better.',
    questions: () => [q('stars', 'How would you rate your last session?'), q('single_choice', 'The session helped me decide on a next step.', { options: PRESETS.Agreement! }), q('long_text', 'Anything you would change?')] },
];

/** /director/surveys/new and /director/surveys/:id/edit */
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
  const [settings, setSettings] = useState<SurveySettings>(DEFAULT_SETTINGS);
  const [questions, setQuestions] = useState<Draft[]>([]);
  const [loaded, setLoaded] = useState(id == null);
  const [sendFor, setSendFor] = useState<SurveyDetail | null>(null);
  const [preview, setPreview] = useState(true);
  const [previewAnswers, setPreviewAnswers] = useState<Answers>({});
  // What was last saved (or loaded), to know whether leaving would lose work.
  const snapshot = JSON.stringify({ title, description, anonymous, settings, questions: questions.map(({ id: _id, ...rest }) => rest) });
  const [savedSnapshot, setSavedSnapshot] = useState<string | null>(id == null ? snapshot : null);

  useEffect(() => {
    if (!existing.data || loaded) return;
    const d = existing.data;
    setTitle(d.title); setDescription(d.description); setAnonymous(d.anonymous); setSettings(d.settings); setQuestions(d.questions);
    setSavedSnapshot(JSON.stringify({ title: d.title, description: d.description, anonymous: d.anonymous, settings: d.settings, questions: d.questions.map(({ id: _id, ...rest }) => rest) }));
    setLoaded(true);
  }, [existing.data, loaded]);

  if (id != null && (existing.isLoading || !loaded)) return <LoadingPage />;
  if (existing.data && existing.data.status !== 'draft') {
    return <div className="page page-narrow"><EmptyState title="This survey has been sent" action={<Link to={`/director/surveys/${id}`}><Button variant="primary">See results</Button></Link>}>Questions are locked once a survey is out, so every answer is to the same question. Duplicate it from the results page to make a new version.</EmptyState></div>;
  }

  const setQ = (i: number, patch: Partial<Draft>) => setQuestions((qs) => qs.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  // Removing asks nothing, so it can be taken back.
  const removeQ = (i: number, x: Draft) => {
    const before = questions;
    setQuestions((qs) => qs.filter((_, j) => j !== i).map((o) => (o.showIf?.key === x.key ? { ...o, showIf: null } : o)));
    toast(x.type === 'section' ? 'Section removed.' : 'Question removed.', 'info', { action: { label: 'Undo', onClick: () => setQuestions(before) } });
  };
  const move = (i: number, d: -1 | 1) => setQuestions((qs) => { const next = [...qs]; const j = i + d; if (j < 0 || j >= next.length) return qs; [next[i], next[j]] = [next[j]!, next[i]!]; return next; });
  const busy = create.isPending || update.isPending;
  const save = (then: 'stay' | 'send') => {
    const body = { title, description, anonymous, settings, questions };
    const done = {
      onSuccess: (s: SurveyDetail) => {
        setQuestions(s.questions);
        setSavedSnapshot(JSON.stringify({ ...body, questions: s.questions.map(({ id: _id, ...rest }) => rest) }));
        if (then === 'send') setSendFor(s); else toast('Draft saved.');
        if (id == null) nav(`/director/surveys/${s.id}/edit`, { replace: true, state: { skipGuard: true, keepScroll: true } });
      },
      onError: (err: unknown) => toast(errorMessage(err), 'error'),
    };
    if (id == null) create.mutate(body, done); else update.mutate({ id, ...body }, done);
  };
  const useTemplate = (t: (typeof TEMPLATES)[number]) => { setTitle(t.title); setDescription(t.description); setQuestions(t.questions()); };

  // The preview needs ids; unsaved questions borrow their position.
  const previewQs: SurveyQuestion[] = questions.map((x, i) => ({ ...x, id: x.id ?? -(i + 1), options: x.options.filter((o) => o.trim()) }));
  const asked = askedQuestions(previewQs, previewAnswers);
  const count = questions.filter((x) => x.type !== 'section').length;
  let n = 0;

  return (
    <div className="page page-wide" data-testid="survey-builder">
      <DiscardGuard when={savedSnapshot != null && snapshot !== savedSnapshot && !busy} title="Leave without saving?" body="Your changes to this survey haven’t been saved." />
      <Link to="/director/surveys" className="row small hit" style={{ marginBottom: 12 }}><IconArrowLeft /> All surveys</Link>
      <PageHeader eyebrow="Survey" title={id == null ? 'New survey' : 'Edit draft'} lead="Nobody sees a draft. You choose who receives it when you send."
        actions={<Button variant="secondary" onClick={() => setPreview((p) => !p)} className="hide-mobile"><IconEye /> {preview ? 'Hide preview' : 'Show preview'}</Button>} />
      <div className={`svb-layout${preview ? ' with-preview' : ''}`}>
        <div>
          {!questions.length && id == null && (
            <Card style={{ marginBottom: 12 }}>
              <CardHead title="Start from a template" sub="Or build your own below. Everything stays editable." />
              <div className="svb-templates">
                {TEMPLATES.map((t) => <button key={t.name} type="button" className="svb-template" onClick={() => useTemplate(t)} data-testid="survey-template"><b>{t.name}</b><div className="muted small">{t.blurb}</div></button>)}
              </div>
            </Card>
          )}
          <Card>
            <div className="stack">
              <Field label="Title" htmlFor="sv-title"><TextInput id="sv-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} placeholder="e.g. Mid-program check-in" data-testid="survey-title" /></Field>
              <Field label="Introduction" htmlFor="sv-desc" hint="Shown at the top. Say why you’re asking and how answers will be used.">
                <TextArea id="sv-desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} rows={2} />
              </Field>
            </div>
          </Card>

          {questions.map((x, i) => {
            const sources = questions.slice(0, i).filter((s) => (isChoice(s.type) || s.type === 'yes_no') && s.prompt.trim());
            const src = x.showIf ? sources.find((s) => s.key === x.showIf!.key) : undefined;
            const srcValues = src ? (src.type === 'yes_no' ? ['Yes', 'No'] : src.options.filter((o) => o.trim())) : [];
            const section = x.type === 'section';
            if (!section) n++;
            const what = section ? `Section ${questions.slice(0, i + 1).filter((s) => s.type === 'section').length}` : `Question ${n}`;
            return (
              <Card key={x.key} style={{ marginTop: 12 }} className={section ? 'svb-section-card' : ''} data-testid="survey-question">
                <div className="svb-qhead">
                  <b className="muted small">{what}{x.showIf && src ? ' · conditional' : ''}</b>
                  <div className="row">
                    <Button size="sm" variant="ghost" icon aria-label={`Move ${what} up`} disabled={i === 0} onClick={() => move(i, -1)}><IconChevronDown style={{ transform: 'rotate(180deg)' }} /></Button>
                    <Button size="sm" variant="ghost" icon aria-label={`Move ${what} down`} disabled={i === questions.length - 1} onClick={() => move(i, 1)}><IconChevronDown /></Button>
                    <Button size="sm" variant="ghost" aria-label={`Duplicate ${what}`} onClick={() => setQuestions((qs) => [...qs.slice(0, i + 1), { ...x, id: undefined, key: newKey(), showIf: x.showIf }, ...qs.slice(i + 1)])}>Duplicate</Button>
                    <Button size="sm" variant="ghost" icon className="danger-gap" aria-label={`Remove ${what}`} onClick={() => removeQ(i, x)}><IconTrash /></Button>
                  </div>
                </div>
                <div className="stack">
                  <TextInput value={x.prompt} onChange={(e) => setQ(i, { prompt: e.target.value })} maxLength={500} placeholder={section ? 'Section heading' : 'What would you like to ask?'} aria-label={section ? `${what} heading` : `${what} wording`} data-testid="question-prompt" />
                  <TextInput value={x.help} onChange={(e) => setQ(i, { help: e.target.value })} maxLength={1000} placeholder={section ? 'Optional text under the heading' : 'Optional helper text'} aria-label={`${what} helper text`} />
                  <div className="row-wrap">
                    <select value={x.type} aria-label={`${what} answer type`} data-testid="question-type" style={{ width: 'auto' }}
                      onChange={(e) => { const type = e.target.value as SurveyQuestionType; setQ(i, { type, options: isChoice(type) ? (x.options.length >= 2 ? x.options : ['', '']) : [], min: type === 'stars' ? 1 : type === 'scale' ? x.min : 0, max: type === 'stars' ? 5 : 10, required: type === 'section' ? false : x.required }); }}>
                      {ADD_ORDER.map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}
                    </select>
                    {!section && <label className="adm-check"><input type="checkbox" checked={x.required} onChange={(e) => setQ(i, { required: e.target.checked })} /> Required</label>}
                    {isChoice(x.type) && <label className="adm-check"><input type="checkbox" checked={x.allowOther} onChange={(e) => setQ(i, { allowOther: e.target.checked })} /> Offer “Other”</label>}
                    {x.type === 'scale' && (
                      <select value={`${x.min}-${x.max}`} aria-label={`${what} scale range`} style={{ width: 'auto' }} onChange={(e) => { const [a, b] = e.target.value.split('-').map(Number); setQ(i, { min: a!, max: b! }); }}>
                        <option value="0-10">0 to 10</option><option value="1-10">1 to 10</option><option value="1-7">1 to 7</option><option value="1-5">1 to 5</option>
                      </select>
                    )}
                  </div>
                  {isChoice(x.type) && (
                    <div className="stack" style={{ gap: 6 }}>
                      {x.options.map((o, k) => (
                        <div className="row svb-option" key={k}>
                          <TextInput value={o} onChange={(e) => setQ(i, { options: x.options.map((y, m) => (m === k ? e.target.value : y)) })} maxLength={200} placeholder={`Choice ${k + 1}`} aria-label={`${what} choice ${k + 1}`} data-testid="question-option" />
                          <Button size="sm" variant="ghost" icon aria-label={`Remove choice ${k + 1}${o.trim() ? `, ${o.trim()}` : ''} from ${what}`} disabled={x.options.length <= 2} onClick={() => setQ(i, { options: x.options.filter((_, m) => m !== k) })}><IconX /></Button>
                        </div>
                      ))}
                      <div className="row-wrap">
                        <Button size="sm" variant="ghost" onClick={() => setQ(i, { options: [...x.options, ''] })}><IconPlus /> Add a choice</Button>
                        <span className="muted small">or fill with:</span>
                        {Object.keys(PRESETS).map((p) => <button key={p} type="button" className="chip chip-button" onClick={() => setQ(i, { options: PRESETS[p]! })}>{p}</button>)}
                      </div>
                    </div>
                  )}
                  {x.type === 'scale' && (
                    <div className="field-row svb-pair">
                      <TextInput value={x.lowLabel} onChange={(e) => setQ(i, { lowLabel: e.target.value })} maxLength={60} placeholder={`What ${x.min} means`} aria-label={`${what}: what ${x.min} means (optional)`} />
                      <TextInput value={x.highLabel} onChange={(e) => setQ(i, { highLabel: e.target.value })} maxLength={60} placeholder={`What ${x.max} means`} aria-label={`${what}: what ${x.max} means (optional)`} />
                    </div>
                  )}
                  {sources.length > 0 && !section && (
                    <div className="svb-rule" data-testid="question-rule">
                      <div className="row-wrap">
                        <span className="small"><b>Only ask this if</b></span>
                        <select value={x.showIf?.key ?? ''} aria-label={`Only ask ${what} if`}
                          onChange={(e) => setQ(i, { showIf: e.target.value ? { key: e.target.value, anyOf: [] } : null })}>
                          <option value="">always (no condition)</option>
                          {sources.map((s) => <option key={s.key} value={s.key}>“{s.prompt.slice(0, 50)}” is…</option>)}
                        </select>
                      </div>
                      {src && (
                        <div className="row-wrap" style={{ marginTop: 8 }}>
                          {srcValues.map((v) => (
                            <label key={v} className="adm-check"><input type="checkbox" checked={x.showIf!.anyOf.includes(v)} onChange={() => setQ(i, { showIf: { key: src.key, anyOf: x.showIf!.anyOf.includes(v) ? x.showIf!.anyOf.filter((y) => y !== v) : [...x.showIf!.anyOf, v] } })} /> {v}</label>
                          ))}
                          {!x.showIf!.anyOf.length && <span className="muted small">Pick at least one answer, or this stays unconditional.</span>}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </Card>
            );
          })}

          <Card style={{ marginTop: 12 }} soft>
            <div className="muted small" style={{ marginBottom: 8 }}><b>Add</b></div>
            <div className="svb-add">
              {ADD_ORDER.map((t) => <Button key={t} size="sm" variant="secondary" onClick={() => setQuestions((qs) => [...qs, blank(t)])} data-testid={t === 'scale' ? 'question-add' : `question-add-${t}`}><IconPlus /> {TYPE_LABEL[t]}</Button>)}
            </div>
          </Card>

          <Card style={{ marginTop: 12 }}>
            <CardHead title="Settings" sub="How people experience this survey. Most can still be changed after sending." />
            <div className="stack">
              <div className="row-wrap">
                <label className="adm-check"><input type="checkbox" checked={anonymous} onChange={(e) => setAnonymous(e.target.checked)} /> Anonymous answers</label>
                <label className="adm-check"><input type="checkbox" checked={settings.onePerPage} onChange={(e) => setSettings({ ...settings, onePerPage: e.target.checked })} /> One question at a time</label>
                <label className="adm-check"><input type="checkbox" checked={settings.allowEdit} onChange={(e) => setSettings({ ...settings, allowEdit: e.target.checked })} /> People can change their answers</label>
                <label className="adm-check"><input type="checkbox" checked={settings.autoEnroll} onChange={(e) => setSettings({ ...settings, autoEnroll: e.target.checked })} /> Also send to people who join later</label>
              </div>
              <CountsForCreditsCheck value={settings.countsForCredits} onChange={(v) => setSettings({ ...settings, countsForCredits: v })} />
              <div className="field-row svb-pair">
                <Field label="Closes automatically" htmlFor="sv-close" hint="Leave empty to close it yourself.">
                  <TextInput id="sv-close" type="datetime-local" value={settings.closesAt ? toLocalInputValue(settings.closesAt) : ''} onChange={(e) => setSettings({ ...settings, closesAt: e.target.value ? new Date(e.target.value).toISOString() : null })} />
                </Field>
                <Field label="Thank-you message" htmlFor="sv-thanks" hint="Shown after someone sends their answers.">
                  <TextInput id="sv-thanks" value={settings.thankYou} onChange={(e) => setSettings({ ...settings, thankYou: e.target.value })} maxLength={1000} placeholder="Thanks for your time." />
                </Field>
              </div>
            </div>
          </Card>

          <div className="action-bar svb-bar">
            <span className="action-bar-text" role="status">{plural(count, 'question')}{!title.trim() ? ' · add a title to save' : !count ? ' · add a question to send' : savedSnapshot != null && snapshot !== savedSnapshot ? ' · not saved yet' : id != null ? ' · saved' : ''}</span>
            <Button variant="secondary" loading={busy} disabled={!title.trim()} onClick={() => save('stay')} data-testid="survey-save">Save draft</Button>
            <Button variant="primary" loading={busy} disabled={!title.trim() || !count} onClick={() => save('send')} data-testid="survey-send-open"><span className="not-phone">Save and choose who gets it</span><span className="only-phone">Save and send</span></Button>
          </div>
        </div>

        {preview && (
          <aside className="svb-preview hide-mobile" aria-label="Preview" data-testid="survey-preview">
            <div className="spread" style={{ marginBottom: 10 }}><b className="muted small">PREVIEW · try it, nothing is saved</b><button type="button" className="sv-link small" onClick={() => setPreviewAnswers({})}>Reset</button></div>
            <h2 style={{ fontSize: 20 }}>{title || 'Untitled survey'}</h2>
            {description && <p className="muted small" style={{ margin: '4px 0 12px' }}>{description}</p>}
            {!previewQs.length ? <p className="muted small" style={{ marginTop: 12 }}>Questions you add appear here exactly as people will see them.</p> : (
              <div className="stack" style={{ marginTop: 12 }}>
                {(() => { let k = 0; return asked.map((pq) => pq.type === 'section'
                  ? <div key={pq.key} className="sv-section"><h2 style={{ fontSize: 17 }}>{pq.prompt || 'Section'}</h2>{pq.help && <p className="muted small">{pq.help}</p>}</div>
                  : (
                    <Card key={pq.key} pad="sm">
                      <div className="sv-prompt" style={{ fontSize: 14.5 }}><span className="muted">{++k}.</span> {pq.prompt || 'Your question'}{!pq.required && <span className="muted small"> · optional</span>}</div>
                      {pq.help && <p className="muted small sv-help">{pq.help}</p>}
                      <QuestionField q={pq} value={previewAnswers[pq.id]} onChange={(v) => setPreviewAnswers((a) => { const next = { ...a }; if (v === undefined) delete next[pq.id]; else next[pq.id] = v; return next; })} />
                    </Card>
                  )); })()}
                {asked.length < previewQs.length && <p className="muted tiny">{plural(previewQs.length - asked.length, 'conditional item')} hidden until its condition is met.</p>}
              </div>
            )}
          </aside>
        )}
      </div>
      {sendFor && <SendDialog survey={sendFor} onClose={() => setSendFor(null)} onSent={() => nav(`/director/surveys/${sendFor.id}`)} />}
    </div>
  );
}

export function SendDialog({ survey, onClose, onSent }: { survey: SurveyDetail; onClose: () => void; onSent: () => void }) {
  const orgs = useOrgs();
  const send = useSendSurvey();
  const { toast } = useToast();
  const [everyone, setEveryone] = useState(true);
  const [orgIds, setOrgIds] = useState<number[]>([]);
  const [views, setViews] = useState<Role[]>(['dreamer']);
  const [includeDummy, setIncludeDummy] = useState(false);
  const [count, setCount] = useState<number | null>(null);
  const active = (orgs.data ?? []).filter((o) => !o.archivedAt);
  const ready = views.length > 0 && (everyone || orgIds.length > 0);
  useEffect(() => {
    setCount(null);
    if (!ready) return;
    let live = true;
    audienceSize(survey.id, { orgIds: everyone ? 'all' : orgIds, views, includeDummy }).then((r) => { if (live) setCount(r.people); }).catch(() => {});
    return () => { live = false; };
  }, [survey.id, everyone, orgIds, views, includeDummy, ready]);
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
          <label className="adm-check" style={{ marginTop: 6 }} data-testid="send-include-dummy"><input type="checkbox" checked={includeDummy} onChange={(e) => setIncludeDummy(e.target.checked)} /> Include dummy accounts</label>
        </div>
        <div className="callout callout-muted" data-testid="send-count">
          <span>{!ready ? 'Choose who should receive it.' : count == null ? 'Counting…' : count === 0 ? 'Nobody matches yet.' : `${plural(count, 'person', 'people')} will find “${survey.title}” waiting in the app${survey.status !== 'draft' ? ' (people who already have it are not sent it twice)' : ''}.${survey.settings.autoEnroll ? ' People who join this audience later receive it too.' : ''}`}</span>
        </div>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <ModalCancel>Not yet</ModalCancel>
          <Button variant="primary" disabled={!ready || !count} loading={send.isPending} data-testid="survey-send"
            onClick={() => send.mutate({ id: survey.id, orgIds: everyone ? 'all' : orgIds, views, includeDummy }, { onSuccess: (r) => { toast(`Sent to ${plural(r.added, 'person', 'people')}.`); onSent(); }, onError: (e) => toast(errorMessage(e), 'error') })}>
            Send survey
          </Button>
        </div>
      </div>
    </Modal>
  );
}
