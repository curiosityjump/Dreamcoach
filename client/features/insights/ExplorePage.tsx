/**
 * Explore (/director/explore), Director view only: run the analyses behind Ask the data by hand.
 *
 * The page works nothing out itself. Each run goes to POST /api/insights/run, which calls the same runTool as the
 * AI's look-ups, so the table, chart, caveats and "How this was worked out" here are the ones an AI answer shows
 * for the same settings. The address bar holds the analysis and its settings (?a=…&in=…), so a view can be shared,
 * bookmarked and reached with the back button; saved views keep them by name.
 */
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { DataPageSwitch, DummyDataMark } from '@/features/shared/DummyData';
import { Link, useNavigate, useSearchParams } from 'react-router';
import type { ExploreCatalog, ExploreInput, ExploreRunResult, SavedView } from '@shared/explore';
import { useAuth } from '@/auth/AuthContext';
import { errorMessage } from '@/api/client';
import { useDeleteView, useExploreCatalog, useExploreRun, useSaveView, useSavedViews, useUpdateView } from '@/api/exploreHooks';
import { useInsightsStatus } from '@/api/insightsHooks';
import { Button, Card, ConfirmDialog, LoadingPage, Modal, PageHeader } from '@/components/ui';
import { SortableTable } from '@/components/SortableTable';
import { IconArrowLeft, IconInfo, IconSparkle, IconTrash, IconX } from '@/components/icons';
import { useToast } from '@/components/toast';
import { announce } from '@/lib/page';
import { csvFileName, downloadCsv, toCsv } from '@/lib/csv';
import { NotFoundPage } from '@/features/shared/NotFoundPage';
import { ResultChart } from './AskDataPage';
import { ExploreField } from './ExploreFields';
import { ANALYSES, TOPICS, analysisFor, changeSetting, describeSetting, exploreHref, missing, otherSettings, parseInput, setAt, stableJson, visibleFields, type AnalysisSpec } from './exploreSpec';

/** The Director overview's link here. Explore needs no AI service, so it is always there. */
export function ExploreLink() {
  return <Link to="/director/explore" className="btn btn-secondary" data-testid="explore-link"><IconSearchChart /> Explore</Link>;
}
function IconSearchChart() {
  return (<svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M3 20h10" /><path d="M5 16l3-4 3 2 3-5" /><circle cx="17.5" cy="15.5" r="3.5" /><path d="M20 18l2 2" /></svg>);
}

/* ---------- The result: the same parts as a result in an Ask the data answer ---------- */

function ResultView({ result, onSave, saveLabel }: { result: NonNullable<ExploreRunResult['display']>; onSave: () => void; saveLabel: string }) {
  const lastCol = result.table.columns.length - 1;
  const textCol = /text|answer/i.test(result.table.columns[lastCol] ?? '') && result.table.columns.length >= 3 ? lastCol : -1;
  const download = () => downloadCsv(csvFileName(result.title), toCsv(result.table.columns, result.table.rows));
  return (
    <section className="ask-result explore-result" data-testid="explore-result" aria-labelledby="explore-result-title">
      <div className="explore-result-head">
        <h2 className="explore-result-title" id="explore-result-title" tabIndex={-1}>{result.title} <DummyDataMark /></h2>
        <div className="explore-result-actions">
          <Button variant="secondary" size="sm" onClick={download} disabled={!result.table.rows.length} data-testid="explore-csv">Download CSV</Button>
          <Button variant="secondary" size="sm" onClick={onSave} data-testid="explore-save">{saveLabel}</Button>
        </div>
      </div>
      {textCol >= 0 ? (
        <ol className="ask-quotes" data-testid="explore-quotes" aria-label={`Table: ${result.title}`}>
          {result.table.rows.map((row, r) => (
            <li key={r}>
              <div className="ask-quote-meta">{row.filter((_, c) => c !== textCol && row[c] != null && row[c] !== '').join(' · ')}</div>
              <p className="ask-quote-text">{row[textCol] ?? '—'}</p>
            </li>
          ))}
          {result.table.rows.length === 0 && <li className="muted">Nothing to show.</li>}
        </ol>
      ) : result.table.rows.length === 1 ? (
        <dl className="ask-figures" data-testid="explore-figures">
          {result.table.columns.map((c, i) => <div key={i}><dt>{c}</dt><dd>{result.table.rows[0]![i] ?? '—'}</dd></div>)}
        </dl>
      ) : (
        <SortableTable columns={result.table.columns} rows={result.table.rows} label={result.title} testId="explore-table" />
      )}
      {result.chart && <ResultChart chart={result.chart} />}
      {result.caveats.length > 0 && (
        <div className="ask-caveats" data-testid="explore-caveats">
          <h3>Keep in mind</h3>
          <ul>{result.caveats.map((c, i) => <li key={i}>{c}</li>)}</ul>
        </div>
      )}
      <details className="ask-how" data-testid="explore-how">
        <summary>How this was worked out</summary>
        <dl>
          <div><dt>Data</dt><dd>{result.method.data}</dd></div>
          <div><dt>Filters</dt><dd>{result.method.filters.join(' · ')}</dd></div>
          <div><dt>People</dt><dd>{result.method.people}</dd></div>
          <div><dt>Dates</dt><dd>{result.method.dates}</dd></div>
          {result.method.notes.length > 0 && <div><dt>Method</dt><dd>{result.method.notes.join(' ')}</dd></div>}
        </dl>
        <p className="muted small">Worked out by this app from its own records, with the same code Ask the data uses for its answers. No AI was involved.</p>
      </details>
    </section>
  );
}

/* ---------- Choosing an analysis ---------- */

function AnalysisList({ current }: { current: string | null }) {
  return (
    <nav className="explore-nav" aria-label="Analyses" data-testid="explore-nav">
      {TOPICS.map((topic) => (
        <section key={topic} className="explore-topic">
          <h2>{topic}</h2>
          <ul>
            {ANALYSES.filter((a) => a.topic === topic).map((a) => (
              <li key={a.tool}>
                <Link to={startHref(a)} className="explore-pick" aria-current={current === a.tool ? 'true' : undefined} data-testid={`explore-pick-${a.tool}`}>
                  <span className="explore-pick-name">{a.name}</span>
                  <span className="explore-pick-about">{a.about}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </nav>
  );
}

/** Choosing an analysis runs it at once when it needs nothing more; otherwise its form waits for a choice. */
const startHref = (a: AnalysisSpec) => exploreHref(a.tool, missing(a, a.defaults).length ? null : a.defaults);

function AnalysisSelect({ current, onPick }: { current: string | null; onPick: () => void }) {
  const nav = useNavigate();
  return (
    <div className="field explore-phone-pick">
      <label htmlFor="explore-analysis">Analysis</label>
      <select id="explore-analysis" value={current ?? ''} onChange={(e) => { const a = analysisFor(e.target.value); if (a) { onPick(); nav(startHref(a)); } }} data-testid="explore-analysis-select">
        {!current && <option value="">Choose an analysis…</option>}
        {TOPICS.map((t) => <optgroup key={t} label={t}>{ANALYSES.filter((a) => a.topic === t).map((a) => <option key={a.tool} value={a.tool}>{a.name}</option>)}</optgroup>)}
      </select>
    </div>
  );
}

/* ---------- Saved views ---------- */

function SavedViews({ current, views }: { current: number | null; views: SavedView[] }) {
  const remove = useDeleteView();
  const { toast } = useToast();
  const nav = useNavigate();
  const [confirming, setConfirming] = useState<SavedView | null>(null);
  return (
    <section className="explore-views" aria-labelledby="explore-views-title" data-testid="explore-views">
      <h2 id="explore-views-title">Your saved views</h2>
      {views.length === 0 ? (
        <p className="muted small">Views you save appear here, for you only.</p>
      ) : (
        <ul>
          {views.map((v) => (
            <li key={v.id} className="explore-view">
              <Link to={exploreHref(v.tool, v.input, v.id)} className="explore-view-link" aria-current={current === v.id ? 'true' : undefined} data-testid="explore-view">
                <span className="explore-view-name">{v.name}</span>
                <span className="explore-view-kind">{analysisFor(v.tool)?.name ?? v.tool}</span>
              </Link>
              <Button variant="ghost" icon size="sm" aria-label={`Remove ${v.name}`} onClick={() => setConfirming(v)} data-testid="explore-view-remove"><IconTrash /></Button>
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={!!confirming} onClose={() => setConfirming(null)} danger confirmLabel="Remove" loading={remove.isPending}
        title={`Remove “${confirming?.name ?? ''}”?`} body="The saved settings go; nothing else changes. You can save the view again at any time."
        onConfirm={() => confirming && remove.mutate(confirming.id, {
          onSuccess: () => { if (current === confirming.id) nav(exploreHref(confirming.tool, confirming.input), { replace: true }); setConfirming(null); toast('View removed.'); },
          onError: (e) => toast(errorMessage(e)),
        })}
      />
    </section>
  );
}

function SaveDialog({ open, onClose, suggested, onSave, pending, error }: { open: boolean; onClose: () => void; suggested: string; onSave: (name: string) => void; pending: boolean; error: string | null }) {
  const [name, setName] = useState(suggested);
  useEffect(() => { if (open) setName(suggested); }, [open, suggested]);
  const submit = (e: FormEvent) => { e.preventDefault(); if (name.trim()) onSave(name.trim()); };
  return (
    <Modal open={open} onClose={onClose} title="Save this view">
      <form onSubmit={submit} className="stack" data-testid="explore-save-form">
        <div className="field">
          <label htmlFor="explore-view-name">Name</label>
          <input id="explore-view-name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} data-testid="explore-view-name" />
          <div className="hint">Saves the analysis and these settings, for you only. The figures are worked out fresh each time you open it.</div>
          {error && <div className="error" role="alert">{error}</div>}
        </div>
        <div className="row explore-save-buttons">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" loading={pending} disabled={!name.trim()} data-testid="explore-view-save">Save view</Button>
        </div>
      </form>
    </Modal>
  );
}

/* ---------- The page ---------- */


function AnalysisForm({ spec, cat, draft, setDraft, ranKey, onRun }: { spec: AnalysisSpec; cat: ExploreCatalog; draft: ExploreInput; setDraft: (f: (d: ExploreInput) => ExploreInput) => void; ranKey: string | null; onRun: () => void }) {
  const [tried, setTried] = useState(false);
  useEffect(() => setTried(false), [spec.tool]);
  const needs = missing(spec, draft);
  const others = otherSettings(spec, draft);
  const changed = ranKey !== null && ranKey !== stableJson(draft);
  const submit = (e: FormEvent) => { e.preventDefault(); setTried(true); if (!needs.length) onRun(); };
  return (
    <Card className="explore-form-card">
      <form onSubmit={submit} data-testid="explore-form" noValidate>
        <h2 className="explore-form-title">{spec.name}</h2>
        <p className="muted explore-form-about">{spec.about}</p>
        <div className="explore-grid">
          {visibleFields(spec, draft).map((f, i) => (
            <ExploreField key={`${f.kind}-${f.key}-${i}`} field={f} input={draft} cat={cat} onChange={(key, value) => setDraft((d) => changeSetting(spec, d, key, value))} />
          ))}
        </div>
        {others.length > 0 && (
          <div className="explore-others" data-testid="explore-others">
            <span className="small muted">Also set:</span>
            {others.map(([k, v]) => {
              const d = describeSetting(spec, cat, draft, k, v);
              return (
                <span key={k} className="chip explore-other" data-testid="explore-other">{d.label}: {d.value}
                  <button type="button" aria-label={`Clear ${d.label}`} onClick={() => setDraft((x) => setAt(x, k, undefined))}><IconX /></button>
                </span>
              );
            })}
          </div>
        )}
        {tried && needs.length > 0 && <div className="callout callout-muted explore-needs" role="alert" data-testid="explore-needs"><IconInfo /><span>{needs.join(' ')}</span></div>}
        <div className="explore-form-foot">
          {changed && <span className="small muted" data-testid="explore-changed">Changed since the results below.</span>}
          <Button type="submit" variant="primary" data-testid="explore-run">Show results</Button>
        </div>
      </form>
    </Card>
  );
}

export function ExplorePage() {
  const { auth } = useAuth();
  // The Director view only, as on the server; a coach who opens the address sees "not found".
  if (auth?.user.role !== 'director') return <NotFoundPage />;
  return <Explore />;
}

function Explore() {
  const { auth } = useAuth();
  const nav = useNavigate();
  const { toast } = useToast();
  const [params] = useSearchParams();
  const tool = params.get('a');
  const spec = analysisFor(tool);
  const rawIn = params.get('in');
  const ran = useMemo(() => parseInput(rawIn), [rawIn]);
  const viewId = Number(params.get('v')) || null;
  const cat = useExploreCatalog();
  const views = useSavedViews();
  const ask = useInsightsStatus();
  const save = useSaveView();
  const update = useUpdateView();
  const [draft, setDraft] = useState<ExploreInput>(() => ran ?? spec?.defaults ?? {});
  const [saving, setSaving] = useState(false);
  const resultRef = useRef<HTMLDivElement>(null);
  /** Bring the next result into view: after "Show results" always; after picking an analysis, on a narrow screen. */
  const scrollNext = useRef<'always' | 'narrow' | null>(null);

  // A new address (another analysis, other settings, the back button): the form shows what that address holds.
  useEffect(() => { setDraft(ran ?? spec?.defaults ?? {}); }, [tool, rawIn]);

  const ranKey = ran ? stableJson(ran) : null;
  const run = useExploreRun(spec && ran ? { tool: spec.tool, input: ran, key: ranKey! } : null);
  // Only a result of this analysis with these settings (or, while they are worked out, its previous settings) shows:
  // never another analysis's result under this form, and nothing at all before the form has run.
  const current = !!(spec && ran);
  const display = current ? run.data?.display ?? null : null;

  useEffect(() => {
    if (run.isFetching || (!run.data && !run.isError)) return;
    const want = scrollNext.current;
    scrollNext.current = null;
    const narrow = typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 900px)').matches;
    if (want === 'always' || (want === 'narrow' && narrow)) {
      const box = resultRef.current;
      if (box && box.getBoundingClientRect().top > window.innerHeight * 0.6) box.scrollIntoView({ block: 'start', behavior: 'smooth' });
      document.getElementById('explore-result-title')?.focus({ preventScroll: true });
    }
    if (!run.data) return;
    announce(run.data.display ? `Results: ${run.data.display.title}. ${run.data.display.table.rows.length === 1 ? 'One row' : `${run.data.display.table.rows.length} rows`}.` : 'There is nothing to show for these settings.');
  }, [run.data, run.isFetching, run.isError]);

  if (cat.isLoading) return <LoadingPage />;
  if (!cat.data) return <div className="page"><p role="alert">{errorMessage(cat.error)}</p></div>;

  const openView = views.data?.find((v) => v.id === viewId) ?? null;
  const viewChanged = !!openView && !!ran && (openView.tool !== spec?.tool || stableJson(openView.input) !== ranKey);
  const showRun = () => {
    if (!spec) return;
    const href = exploreHref(spec.tool, draft, openView && openView.tool === spec.tool ? openView.id : null);
    scrollNext.current = 'always';
    if (stableJson(draft) === ranKey) { void run.refetch(); return; }
    nav(href);
  };
  const doSave = (name: string) => {
    if (!spec || !ran) return;
    save.mutate({ name, tool: spec.tool, input: ran }, {
      onSuccess: (v) => { setSaving(false); toast(`Saved “${v.name}”.`); nav(exploreHref(v.tool, v.input, v.id), { replace: true }); },
    });
  };
  const saveChanges = () => {
    if (!openView || !spec || !ran) return;
    update.mutate({ id: openView.id, tool: spec.tool, input: ran }, { onSuccess: (v) => toast(`Saved the new settings in “${v.name}”.`), onError: (e) => toast(errorMessage(e)) });
  };

  return (
    <div className={`page explore-page${spec ? ' explore-has-tool' : ''}`} data-testid="explore-page">
      <Link to="/director" className="ask-back"><IconArrowLeft /> Dream Team</Link>
      <PageHeader
        eyebrow={auth?.isDemo ? 'Director · sample data' : 'Director'}
        title="Explore"
        lead="Run the analyses behind Ask the data yourself, with the same numbers and the same notes on how they were worked out. No AI is involved."
        actions={ask.data?.available ? <Link to="/director/insights" className="btn btn-secondary" data-testid="explore-ask-link"><IconSparkle /> Ask the data</Link> : undefined}
      />
      <DataPageSwitch />
      <div className="explore-layout">
        <div className="explore-side">
          <AnalysisList current={spec?.tool ?? null} />
        </div>
        <div className="explore-main">
          {spec && <AnalysisSelect current={spec.tool} onPick={() => { scrollNext.current = 'narrow'; }} />}
          {!spec ? (
            <Card className="explore-intro" data-testid="explore-intro">
              <h2>{tool ? 'That analysis is not one Explore offers' : 'Choose an analysis'}</h2>
              <p className="muted">Each one is a look-up Ask the data can make. Pick one, set who and when, and the table, chart and notes appear below. Answers from Ask the data have an “Open in Explore” link that brings their exact settings here.</p>
            </Card>
          ) : (
            <>
              <AnalysisForm spec={spec} cat={cat.data} draft={draft} setDraft={setDraft} ranKey={ranKey} onRun={showRun} />
              {openView && (
                <div className="callout callout-muted explore-open-view" data-testid="explore-open-view">
                  <IconInfo />
                  <span>Saved view: <b>{openView.name}</b>{viewChanged ? '. The results below have settings that differ from the saved ones.' : '.'}</span>
                  {viewChanged && <Button size="sm" variant="secondary" onClick={saveChanges} loading={update.isPending} data-testid="explore-view-update">Save changes to this view</Button>}
                </div>
              )}
              <div ref={resultRef} className="explore-result-wrap" aria-busy={run.isFetching || undefined}>
                {current && run.isFetching && !display && <Card className="ask-working"><span className="spinner" aria-hidden /> <span>Working it out…</span></Card>}
                {current && run.isError && !run.isFetching && (
                  <div className="callout callout-muted" role="alert" data-testid="explore-error"><IconInfo /><span>{errorMessage(run.error)}</span></div>
                )}
                {current && !run.isError && display && (
                  <Card className={`explore-result-card${run.isFetching ? ' explore-stale' : ''}`}>
                    <ResultView result={display} onSave={() => { save.reset(); setSaving(true); }} saveLabel="Save view" />
                  </Card>
                )}
                {current && !run.isError && run.data && !display && <p className="muted" data-testid="explore-nothing">{run.data.caveats.join(' ')}</p>}
              </div>
            </>
          )}
        </div>
        <div className="explore-saved">
          {views.data && <SavedViews current={viewId} views={views.data} />}
        </div>
      </div>
      <SaveDialog open={saving} onClose={() => setSaving(false)} suggested={display?.title.slice(0, 80) ?? spec?.name ?? ''} onSave={doSave} pending={save.isPending} error={save.error ? errorMessage(save.error) : null} />
    </div>
  );
}
