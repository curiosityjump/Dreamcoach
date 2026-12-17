import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { DUMMY_NOTICE, DataPageSwitch, DummyDataMark, useDummyData, useDummyNotice } from '@/features/shared/DummyData';
import { DummyTag } from '@/features/shared/DummyTag';
import { Bar, Button, Card, CardHead, Chip, ConfirmDialog, Dropdown, EmptyState, Field, LoadingPage, Modal, ModalCancel, PageHeader, Segmented, Stat, TextInput } from '@/components/ui';
import { IconArrowLeft, IconCheck, IconChevronDown, IconInfo, IconMessage, IconPlus, IconTrash } from '@/components/icons';
import { announce } from '@/lib/page';
import { useToast } from '@/components/toast';
import { errorMessage } from '@/api/client';
import { filterQuery, useAdminSurveys, useSharedQuestions, useDeleteSurvey, useDuplicateSurvey, useSurveyResponses, useSurveyResults, useUpdateSurvey, type ResultFilters } from '@/api/adminHooks';
import { fmtDate, fmtDateTime, plural, toLocalInputValue } from '@/lib/format';
import { CountsForCreditsCheck, SendDialog, TYPE_LABEL } from './SurveyBuilderPage';
import { formatAnswer } from './SurveyFields';
import type { Role, SurveyDetail, SurveyQuestionResult, SurveyResults, SurveySettings, SurveySummary } from '@shared/types';

export { SurveyBuilderPage } from './SurveyBuilderPage';

const STATUS: Record<SurveySummary['status'], { label: string; cls: string }> = {
  draft: { label: 'Draft', cls: 'chip-muted' }, open: { label: 'Open', cls: 'chip-success' }, closed: { label: 'Closed', cls: 'chip-muted' },
};

/** /director/surveys */
export function AdminSurveysPage() {
  const surveys = useAdminSurveys();
  const [show, setShow] = useState<'all' | SurveySummary['status']>('all');
  const [comparing, setComparing] = useState(false);
  const [picked, setPicked] = useState<number[]>([]);
  const nav = useNavigate();
  const all = surveys.data ?? [];
  const sent = useMemo(() => all.filter((s) => s.status !== 'draft'), [all]);
  // Only needed while choosing: which sent surveys ask a question the same way as the ones already ticked.
  const common = useSharedQuestions(useMemo(() => sent.map((s) => s.id), [sent]), comparing);
  if (surveys.isLoading) return <LoadingPage />;
  const list = all.filter((s) => show === 'all' || s.status === show);
  const title = (id: number) => all.find((s) => s.id === id)?.title ?? '';
  /** For a card not yet ticked: the questions it shares with the ticked ones. Null = nothing ticked, or still loading. */
  const sharedWithPicked = (id: number): number | null => {
    if (!picked.length) return null;
    let best: number | null = 0;
    for (const p of picked) { const n = common.shared(id, p); if (n == null) return null; best = Math.max(best ?? 0, n); }
    return best;
  };
  const stop = () => { setComparing(false); setPicked([]); };
  const toggle = (s: SurveySummary, blocked: boolean) => {
    if (blocked) return;
    const on = picked.includes(s.id);
    if (!on && picked.length >= 6) { announce('Six is the most that can be compared at once.', true); return; }
    const next = on ? picked.filter((x) => x !== s.id) : [...picked, s.id];
    setPicked(next);
    announce(`${s.title} ${on ? 'removed' : 'chosen'}. ${next.length} chosen.`);
  };
  return (
    <div className="page" data-testid="surveys-admin">
      <PageHeader eyebrow="Director" title="Surveys" lead="Build a survey, send it to the orgs and people you choose, and read the answers as they arrive."
        actions={<Link to="/director/surveys/new" className="btn btn-primary" data-testid="survey-new"><IconPlus /> New survey</Link>} />
      <DataPageSwitch />
      {!all.length ? (
        <Card><EmptyState icon={<IconMessage />} title="No surveys yet" action={<Link to="/director/surveys/new" className="btn btn-primary">Build your first survey</Link>}>Start from a template or from scratch, pick who should receive it, and send.</EmptyState></Card>
      ) : (
        <>
          <div className="split" style={{ marginBottom: 12 }}>
            <div className="split-text" style={{ flexBasis: 'auto' }}><Segmented value={show} onChange={setShow} ariaLabel="Show" options={(['all', 'open', 'draft', 'closed'] as const).map((v) => ({ value: v, label: `${v === 'all' ? 'All' : STATUS[v].label} (${v === 'all' ? all.length : all.filter((s) => s.status === v).length})` }))} /></div>
            {sent.length >= 2 && !comparing && <div className="split-actions"><Button size="sm" variant="secondary" onClick={() => { setComparing(true); if (show === 'draft') setShow('all'); }} data-testid="compare-start">Compare surveys</Button></div>}
          </div>
          {comparing && <div className="callout callout-muted" style={{ marginBottom: 12 }}><IconInfo /><span>Tap two or more sent surveys to compare, up to six. Only questions asked the same way in both can be set side by side.</span></div>}
          <div className="stack">
            {list.map((s) => {
              const on = picked.includes(s.id);
              const shared = comparing && !on && s.status !== 'draft' ? sharedWithPicked(s.id) : null;
              const blocked = comparing && (s.status === 'draft' || shared === 0);
              const rate = s.recipients ? Math.round((s.responses / s.recipients) * 100) : 0;
              const body = (
                <div className="sva-card">
                  {comparing && <span className="svc-pick" aria-hidden><IconCheck /></span>}
                  <div className="grow">
                    <div className="row-wrap"><h2 className="sva-h">{s.title}</h2><Chip className={STATUS[s.status].cls}>{STATUS[s.status].label}</Chip>{s.anonymous && <Chip>Anonymous</Chip>}{s.settings.countsForCredits && <Chip className="chip-gold" data-testid="survey-counts-chip">Counts for Dream Credits</Chip>}</div>
                    <div className="muted small" style={{ marginTop: 4 }}>
                      {plural(s.questionCount, 'question')} · {s.status === 'draft' ? `Created ${fmtDate(s.createdAt)} · not sent yet` : `Sent ${fmtDate(s.sentAt)}`}
                      {s.status === 'open' && s.settings.closesAt ? ` · closes ${fmtDate(s.settings.closesAt)}` : ''}
                    </div>
                    {comparing && s.status === 'draft' && <div className="svc-why"><IconInfo aria-hidden /> Drafts can’t be compared. Send it first.</div>}
                    {comparing && shared === 0 && <div className="svc-why" data-testid="compare-none"><IconInfo aria-hidden /> No questions in common with {picked.length === 1 ? `“${title(picked[0]!)}”` : 'the surveys you chose'}, so there is nothing to compare.</div>}
                    {comparing && shared != null && shared > 0 && <div className="svc-why ok" data-testid="compare-shared"><IconCheck aria-hidden /> {plural(shared, 'question')} in common with {picked.length === 1 ? `“${title(picked[0]!)}”` : 'your choices'}</div>}
                  </div>
                  {s.status !== 'draft' && <div className="sva-rate"><span><b className="tnum">{s.responses} of {s.recipients}</b> answered · {rate}%</span><Bar value={rate} color="var(--accent)" label="Response rate" /></div>}
                </div>
              );
              return comparing ? (
                <button key={s.id} type="button" className="card card-pad card-link svc-row" aria-disabled={blocked || undefined} aria-pressed={on} data-testid="compare-pick" onClick={() => toggle(s, blocked)}>{body}</button>
              ) : (
                <Link key={s.id} to={s.status === 'draft' ? `/director/surveys/${s.id}/edit` : `/director/surveys/${s.id}`} className="card card-pad card-link" data-testid="survey-card">{body}</Link>
              );
            })}
            {!list.length && <Card><EmptyState title="Nothing here">No surveys with that status.</EmptyState></Card>}
          </div>
          {comparing && (
            <div className="action-bar svb-bar" data-testid="compare-bar">
              <span className="action-bar-text" role="status">{picked.length === 0 ? 'Choose two or more sent surveys' : picked.length === 1 ? '1 chosen · choose one more' : `${picked.length} chosen`}</span>
              <Button variant="secondary" onClick={stop}>Cancel</Button>
              <Button variant="primary" disabled={picked.length < 2} onClick={() => nav(`/director/surveys/compare?ids=${picked.join(',')}`)} data-testid="compare-go">Compare{picked.length >= 2 ? ` ${picked.length}` : ''}</Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/* ---------- Results ---------- */

const NO_FILTERS: ResultFilters = { orgId: null, view: null, from: '', to: '', compare: false };
type Tab = 'summary' | 'responses' | 'people';

/** /director/surveys/:surveyId */
export function SurveyResultsPage() {
  const { surveyId } = useParams();
  const id = Number(surveyId);
  const [filters, setFilters] = useState<ResultFilters>(NO_FILTERS);
  const [tab, setTab] = useState<Tab>('summary');
  const results = useSurveyResults(id, filters);
  const update = useUpdateSurvey();
  const remove = useDeleteSurvey();
  const duplicate = useDuplicateSurvey();
  const nav = useNavigate();
  const { toast } = useToast();
  const [sending, setSending] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [customizing, setCustomizing] = useState(false);
  // Which questions the report shows is the Director's choice, remembered per survey on this device.
  const storeKey = `dc-survey-hidden-${id}`;
  const [hidden, setHidden] = useState<number[]>(() => { try { return JSON.parse(localStorage.getItem(storeKey) ?? '[]') as number[]; } catch { return []; } });
  useEffect(() => { try { localStorage.setItem(storeKey, JSON.stringify(hidden)); } catch { /* fine without */ } }, [hidden, storeKey]);
  const dummyData = useDummyData();

  if (results.isLoading) return <LoadingPage />;
  if (!results.data) return <div className="page page-narrow"><EmptyState title="We couldn’t find that survey" action={<Link to="/director/surveys" className="btn">All surveys</Link>} /></div>;
  const r = results.data;
  const s = r.survey;
  const fail = (e: unknown) => toast(errorMessage(e), 'error');
  const rate = r.recipients ? Math.round((r.responses / r.recipients) * 100) : 0;
  const filtered = filters.orgId != null || !!filters.view || !!filters.from || !!filters.to;
  const orgs = s.audience.filter((a) => a.org);
  const shown = r.questions.filter((q) => !hidden.includes(q.question.id));
  const maxDay = Math.max(1, ...r.timeline.map((d) => d.count));
  // While dummy data is included (#189) the file says so in its name and marks dummy accounts' rows.
  const exportHref = `/api/admin/surveys/${id}/export.csv${filterQuery({ ...filters, compare: false })}${dummyData.on ? `${filterQuery({ ...filters, compare: false }) ? '&' : '?'}includeDummy=1` : ''}`;
  const copy = () => duplicate.mutate(id, { onSuccess: (d) => { toast('Copied as a new draft.'); nav(`/director/surveys/${d.id}/edit`); }, onError: fail });
  const reopen = () => update.mutate({ id, status: 'open' }, { onSuccess: () => toast('Survey reopened. People can answer again.'), onError: fail });
  // Reversible, so no question first: say what happened and offer the way back.
  const stopAnswers = () => {
    const waiting = r.recipients - r.responses;
    update.mutate({ id, status: 'closed' }, { onSuccess: () => toast(`This survey no longer accepts answers.${waiting > 0 ? ` ${plural(waiting, 'person', 'people')} had not answered.` : ''}`, 'success', { action: { label: 'Undo', onClick: reopen } }), onError: fail });
  };

  return (
    <div className="page" data-testid="survey-results">
      <Link to="/director/surveys" className="row small no-print hit" style={{ marginBottom: 12 }}><IconArrowLeft /> All surveys</Link>
      <PageHeader eyebrow="Survey results" title={<>{s.title} <Chip className={STATUS[s.status].cls}>{STATUS[s.status].label}</Chip>{s.anonymous && <> <Chip>Anonymous</Chip></>}</>}
        lead={<>{s.description}{s.status === 'open' && s.settings.closesAt ? <span className="muted"> Closes {fmtDateTime(s.settings.closesAt)}.</span> : null}</>}
        actions={<>
          {s.status === 'open' && <Button variant="primary" onClick={() => setSending(true)}>Send to more people</Button>}
          {s.status === 'open' && <Button variant="secondary" loading={update.isPending} onClick={stopAnswers} data-testid="survey-close">Stop accepting answers</Button>}
          {s.status === 'closed' && <Button variant="secondary" loading={update.isPending} onClick={reopen}>Reopen for answers</Button>}
          <Button variant="secondary" className="svr-extra" onClick={() => setSettingsOpen(true)} data-testid="survey-settings">Settings</Button>
          <a className="btn btn-secondary svr-extra" href={exportHref} data-testid="survey-export">Export CSV</a>
          <Button variant="secondary" className="svr-extra" onClick={() => window.print()}>Print</Button>
          <Button variant="secondary" className="svr-extra" loading={duplicate.isPending} onClick={copy}>Duplicate</Button>
          <Button variant="ghost" icon className="svr-extra danger-gap" aria-label="Delete survey" onClick={() => setConfirm(true)}><IconTrash /></Button>
          {/* On a phone the less-used actions fold into one menu, so the header is two buttons, not eight. */}
          <span className="svr-actions-more">
            <Dropdown trigger={(open) => <Button variant="secondary" aria-expanded={open}>Other actions <IconChevronDown /></Button>}>
              <button type="button" className="menu-item" onClick={() => setSettingsOpen(true)}>Settings</button>
              <a className="menu-item" href={exportHref}>Export CSV</a>
              <button type="button" className="menu-item" onClick={copy}>Duplicate as a new draft</button>
              <button type="button" className="menu-item menu-item-danger" onClick={() => setConfirm(true)}><IconTrash /> Delete survey</button>
            </Dropdown>
          </span>
        </>} />

      <DataPageSwitch includes={!!r.includesDummy} />
      <div className="stat-row">
        <Stat label="Sent to" value={r.recipients} sub={filtered ? 'matching the filters' : s.sentAt ? `since ${fmtDate(s.sentAt)}` : undefined} />
        <Stat label="Answered" value={r.responses} sub={`${rate}% response rate`} />
        <Stat label="In progress" value={r.inProgress} sub="started, not sent yet" />
        <Stat label="Not started" value={r.recipients - r.responses - r.inProgress} />
        <div className="stat">
          <div className="stat-label">Answers by day</div>
          {r.timeline.length ? <div className="svr-timeline" role="img" aria-label={r.timeline.map((d) => `${d.day}: ${d.count}`).join(', ')}>{r.timeline.map((d) => <span key={d.day} title={`${fmtDate(d.day + 'T12:00:00')}: ${plural(d.count, 'answer')}`} style={{ height: `${(d.count / maxDay) * 100}%` }} />)}</div> : <div className="stat-sub">No answers yet</div>}
        </div>
      </div>

      <Card pad="sm" style={{ marginTop: 16 }} className="svr-filters" data-testid="results-filters">
        {orgs.length > 1 && (
          <label>Org
            <select value={filters.orgId ?? ''} onChange={(e) => setFilters({ ...filters, orgId: e.target.value ? Number(e.target.value) : null })} data-testid="results-org">
              <option value="">All orgs</option>
              {orgs.map((a) => <option key={a.org!.id} value={a.org!.id}>{a.org!.name} ({a.responses}/{a.recipients})</option>)}
            </select>
          </label>
        )}
        <label>Role
          <select value={filters.view ?? ''} onChange={(e) => setFilters({ ...filters, view: (e.target.value || null) as Role | null })}>
            <option value="">Everyone</option><option value="dreamer">Dreamers</option><option value="coach">Coaches</option><option value="director">Directors</option>
          </select>
        </label>
        <label>Answered from<input type="date" value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} /></label>
        <label>Answered until<input type="date" value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} /></label>
        {orgs.length > 1 && filters.orgId == null && !s.anonymous && <label className="adm-check" style={{ flexDirection: 'row', fontSize: 14, color: 'var(--ink)' }}><input type="checkbox" checked={filters.compare} onChange={(e) => setFilters({ ...filters, compare: e.target.checked })} data-testid="results-compare" /> Compare orgs</label>}
        <Button size="sm" variant="secondary" onClick={() => setCustomizing(true)}>Choose questions{hidden.length ? ` (${shown.length} of ${r.questions.length})` : ''}</Button>
        {(filtered || filters.compare) && <Button size="sm" variant="ghost" onClick={() => setFilters(NO_FILTERS)}>Clear</Button>}
        <span className="muted small" role="status">{results.isFetching ? 'Updating…' : ''}</span>
      </Card>

      <div className="tabs" style={{ margin: '16px 0' }} role="tablist">
        {([['summary', 'Summary'], ...(s.anonymous ? [] : [['responses', `Responses (${r.responses})`]]), ...(s.anonymous ? [] : [['people', `People (${r.recipients})`]])] as [Tab, string][]).map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={`tab${tab === k ? ' active' : ''}`} onClick={() => setTab(k)} data-testid={`results-tab-${k}`}>{label}</button>
        ))}
      </div>

      {r.suppressed && <div className="callout callout-muted" style={{ marginBottom: 16 }} data-testid="results-suppressed"><span>This survey is anonymous and fewer than five people in this view have answered, so their answers are not shown. Widen the filters to see results.</span></div>}
      {tab === 'summary' && (
        <div className="stack">
          {shown.map((q) => <QuestionResult key={q.question.id} n={r.questions.indexOf(q) + 1} r={q} responses={r.responses} dummy={!!r.includesDummy} />)}
          {!shown.length && <Card><EmptyState title="Every question is hidden" action={<Button onClick={() => setHidden([])}>Show all questions</Button>} /></Card>}
        </div>
      )}
      {tab === 'responses' && <ResponsesTable id={id} filters={filters} results={r} hidden={hidden} />}
      {tab === 'people' && (
        <Card>
          <CardHead title="Who has answered" sub={`${r.responses} of ${r.recipients}`} />
          <div className="adm-people-grid">
            {r.people.map((p) => (
              <div key={p.id} className="row small" style={{ alignItems: 'flex-start' }}><span className={`adm-dot${p.submittedAt ? ' on' : ''}`} style={{ marginTop: 6 }} aria-hidden /><span><b style={{ fontWeight: 600 }}>{p.name}</b>{p.isDummy && <> <DummyTag /></>} <span className="muted">{p.submittedAt ? `answered ${fmtDate(p.submittedAt)}` : p.inProgress ? 'in progress' : 'not yet'}{p.orgName ? ` · ${p.orgName}` : ''}</span></span></div>
            ))}
          </div>
        </Card>
      )}

      {sending && <SendDialog survey={s} onClose={() => setSending(false)} onSent={() => setSending(false)} />}
      {settingsOpen && <SettingsDialog survey={s} onClose={() => setSettingsOpen(false)} />}
      <Modal open={customizing} onClose={() => setCustomizing(false)} title="Choose questions to show" footer={<><Button variant="secondary" onClick={() => setHidden([])}>Show all</Button><Button variant="primary" onClick={() => setCustomizing(false)}>Done</Button></>}>
        <div className="stack" style={{ gap: 6 }}>
          <p className="muted small">Applies to the summary, the responses table and printing. Remembered on this device.</p>
          {r.questions.map((q, i) => (
            <label key={q.question.id} className="adm-check"><input type="checkbox" checked={!hidden.includes(q.question.id)} onChange={() => setHidden((h) => (h.includes(q.question.id) ? h.filter((x) => x !== q.question.id) : [...h, q.question.id]))} /> {i + 1}. {q.question.prompt}</label>
          ))}
        </div>
      </Modal>
      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} danger title="Delete this survey?" confirmLabel="Delete survey" loading={remove.isPending}
        body="The survey and every answer to it are removed for good. Export the answers first if you may need them."
        onConfirm={() => remove.mutate(id, { onSuccess: () => { toast('Survey deleted.'); nav('/director/surveys'); }, onError: fail })} />
    </div>
  );
}

function SettingsDialog({ survey, onClose }: { survey: SurveyDetail; onClose: () => void }) {
  const update = useUpdateSurvey();
  const { toast } = useToast();
  const [st, setSt] = useState<SurveySettings>(survey.settings);
  return (
    <Modal open onClose={onClose} title="Survey settings" dirty={JSON.stringify(st) !== JSON.stringify(survey.settings)} discardTitle="Discard your changes?" footer={<><ModalCancel /><Button variant="primary" loading={update.isPending} data-testid="settings-save"
      onClick={() => update.mutate({ id: survey.id, settings: st }, { onSuccess: () => { toast('Settings saved.'); onClose(); }, onError: (e) => toast(errorMessage(e), 'error') })}>Save</Button></>}>
      <div className="stack">
        <div className="row-wrap">
          <label className="adm-check"><input type="checkbox" checked={st.onePerPage} onChange={(e) => setSt({ ...st, onePerPage: e.target.checked })} /> One question at a time</label>
          <label className="adm-check"><input type="checkbox" checked={st.allowEdit} onChange={(e) => setSt({ ...st, allowEdit: e.target.checked })} /> People can change their answers</label>
          <label className="adm-check"><input type="checkbox" checked={st.autoEnroll} onChange={(e) => setSt({ ...st, autoEnroll: e.target.checked })} /> Also send to people who join later</label>
        </div>
        <CountsForCreditsCheck sent value={st.countsForCredits} onChange={(v) => setSt({ ...st, countsForCredits: v })} />
        <Field label="Closes automatically" htmlFor="set-close" hint="Leave empty to close it yourself.">
          <TextInput id="set-close" type="datetime-local" value={st.closesAt ? toLocalInputValue(st.closesAt) : ''} onChange={(e) => setSt({ ...st, closesAt: e.target.value ? new Date(e.target.value).toISOString() : null })} />
        </Field>
        <Field label="Thank-you message" htmlFor="set-thanks"><TextInput id="set-thanks" value={st.thankYou} onChange={(e) => setSt({ ...st, thankYou: e.target.value })} maxLength={1000} /></Field>
        <p className="muted small">Questions and anonymity are fixed once a survey is sent.</p>
      </div>
    </Modal>
  );
}

function ResponsesTable({ id, filters, results, hidden }: { id: number; filters: ResultFilters; results: SurveyResults; hidden: number[] }) {
  const responses = useSurveyResponses(id, filters, true);
  const [open, setOpen] = useState<number | null>(null);
  useDummyNotice(responses.data?.find((x) => x.userId === open)?.isDummy);
  const qs = useMemo(() => results.questions.map((q) => q.question).filter((q) => !hidden.includes(q.id)), [results.questions, hidden]);
  if (responses.isLoading) return <LoadingPage />;
  const rows = responses.data ?? [];
  if (!rows.length) return <Card><EmptyState title="No responses yet">They will appear here as people answer.</EmptyState></Card>;
  const one = rows.find((x) => x.userId === open);
  return (
    <Card pad={false} data-testid="responses-table">
      <div className="table-wrap svr-card-pad"><table className="table table-stack svr-table">
        <thead><tr><th>Person</th><th>Org</th><th>Answered</th>{qs.map((q, i) => <th key={q.id} title={q.prompt} className="svr-answer">{i + 1}. {q.prompt}</th>)}<th className="sr-only">Open</th></tr></thead>
        <tbody>{rows.map((x) => (
          <tr key={x.userId}>
            <td className="stack-title"><button type="button" className="svr-open" onClick={() => setOpen(x.userId)} title="Read all of their answers">{x.name}</button>{x.isDummy && <> <DummyTag /></>}</td>
            <td data-label="Org">{x.orgName ?? '—'}</td><td data-label="Answered" className="muted">{fmtDate(x.submittedAt)}</td>
            {qs.map((q) => <td key={q.id} className="svr-answer" title={formatAnswer(x.answers[q.id])}>{formatAnswer(x.answers[q.id])}</td>)}
            <td className="stack-actions svr-see"><Button size="sm" variant="secondary" onClick={() => setOpen(x.userId)}>Read answers</Button></td>
          </tr>
        ))}</tbody>
      </table></div>
      <Modal open={!!one} onClose={() => setOpen(null)} title={one ? `${one.name}’s answers` : ''} size="lg">
        {one && <div className="stack">
          {one.isDummy && <div className="callout callout-muted" data-testid="dummy-answers-notice"><DummyTag /><span>{DUMMY_NOTICE}</span></div>}
          <p className="muted small">{one.orgName ? `${one.orgName} · ` : ''}answered {fmtDateTime(one.submittedAt)}</p>
          {qs.map((q, i) => <div key={q.id}><div className="small muted">{i + 1}. {q.prompt}</div><div style={{ whiteSpace: 'pre-wrap' }}>{formatAnswer(one.answers[q.id])}</div></div>)}
        </div>}
      </Modal>
    </Card>
  );
}

function QuestionResult({ n, r, responses, dummy }: { n: number; r: SurveyQuestionResult; responses: number; dummy: boolean }) {
  const q = r.question;
  const numeric = q.type === 'scale' || q.type === 'stars' || q.type === 'number';
  const max = Math.max(1, ...r.counts.map((c) => c.count), ...r.distribution.map((d) => d.count));
  return (
    <Card data-testid="question-result">
      <CardHead title={<>{n}. {q.prompt} <DummyDataMark when={dummy} /></>} sub={`${TYPE_LABEL[q.type]}${q.showIf ? ' · conditional' : ''} · ${r.answered} of ${responses} answered`} />
      {r.answered === 0 ? <p className="muted small">No answers yet.</p> : numeric ? (
        <div>
          <div className="row" style={{ alignItems: 'baseline', gap: 10 }}>
            <span className="serif" style={{ fontSize: 34 }}>{r.average}</span>
            <span className="muted small">average of {r.answered}{q.type !== 'number' ? ` · on a ${q.min}–${q.max} scale` : ''}{r.min != null ? ` · range ${r.min}–${r.max}` : ''}</span>
          </div>
          {r.distribution.length > 0 && (
            <div className="adm-dist" role="img" aria-label={`Distribution: ${r.distribution.map((d) => `${d.value}: ${d.count}`).join(', ')}`}>
              {r.distribution.map((d) => (
                <div key={d.value} className="adm-dist-col" title={`${d.value}: ${plural(d.count, 'answer')}`}>
                  <span className="adm-dist-n tnum">{d.count || ''}</span>
                  <span className="adm-dist-bar" style={{ height: `${(d.count / max) * 56 + (d.count ? 4 : 1)}px` }} />
                  <span className="adm-dist-x tnum">{d.value}</span>
                </div>
              ))}
            </div>
          )}
          {(q.lowLabel || q.highLabel) && <div className="spread muted tiny" style={{ maxWidth: 520 }}><span>{q.lowLabel}</span><span>{q.highLabel}</span></div>}
        </div>
      ) : r.counts.length ? (
        <div className="stack" style={{ gap: 8 }}>
          {r.counts.map((c) => (
            <div key={c.option} className="adm-count">
              <span className="adm-count-label">{c.option}</span>
              <span className="adm-count-track"><span style={{ width: `${(c.count / max) * 100}%` }} /></span>
              <span className="tnum adm-count-n">{c.count} <span className="muted">· {r.answered ? Math.round((c.count / r.answered) * 100) : 0}%</span></span>
            </div>
          ))}
          {q.type === 'multi_choice' && <div className="muted tiny">People could choose more than one, so percentages can add up to more than 100.</div>}
          {r.texts.length > 0 && <div className="stack" style={{ gap: 6, marginTop: 4 }}><div className="muted small">Written under “Other”</div>{r.texts.map((t, i) => <TextAnswer key={i} t={t} />)}</div>}
        </div>
      ) : (
        <div className="stack" style={{ gap: 8 }}>{r.texts.map((t, i) => <TextAnswer key={i} t={t} />)}</div>
      )}
      {r.groups.length > 0 && r.answered > 0 && (
        <div className="svr-groups" data-testid="result-groups">
          <div className="muted small"><b>By org</b></div>
          {r.groups.map((g) => {
            const top = [...g.counts].sort((a, b) => b.count - a.count)[0];
            return (
              <div key={g.label} className="svr-group">
                <span>{g.label}</span>
                {numeric ? <span className="adm-count-track"><span style={{ width: `${g.average != null && q.type !== 'number' ? ((g.average - q.min) / (q.max - q.min)) * 100 : 0}%` }} /></span>
                  : <span className="muted">{g.answered ? g.counts.filter((c) => c.count).map((c) => `${c.option} ${c.count}`).join(' · ') || '—' : '—'}</span>}
                <span className="tnum">{numeric ? (g.average ?? '—') : top && top.count ? `${Math.round((top.count / Math.max(1, g.answered)) * 100)}% ${top.option}` : ''} <span className="muted small">· {plural(g.answered, 'answer')}</span></span>
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}

function TextAnswer({ t }: { t: { text: string; name: string | null; orgName: string | null } }) {
  return <div className="note-block" style={{ marginTop: 0 }}>{t.text}{(t.name || t.orgName) && <div className="muted tiny" style={{ marginTop: 4 }}>{[t.name, t.orgName].filter(Boolean).join(' · ')}</div>}</div>;
}
