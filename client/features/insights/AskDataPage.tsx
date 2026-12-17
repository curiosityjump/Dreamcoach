import { AiText, plainAiText } from '@/components/AiText';
/**
 * Ask the data (/director/insights), Director view only: type a question about the programme in plain words.
 * The server works out the numbers (tables, charts and "how this was worked out" come straight from it); the AI
 * service only chooses what to look up and puts the result into words. The conversation is kept in this page's
 * memory and nowhere else: leaving the page clears it.
 */
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { DataPageSwitch, DummyDataMark } from '@/features/shared/DummyData';
import { Link } from 'react-router';
import { INSIGHTS_MAX_HISTORY, type InsightChart, type InsightResult, type InsightsAnswer } from '@shared/insights';
import { useAuth } from '@/auth/AuthContext';
import { ApiRequestError, errorMessage } from '@/api/client';
import { useAskData, useInsightsStatus } from '@/api/insightsHooks';
import { Button, Card, LoadingPage, PageHeader, TextArea } from '@/components/ui';
import { TrendChart } from '@/components/charts';
import { IconArrowLeft, IconInfo, IconLock, IconSparkle } from '@/components/icons';
import { NotFoundPage } from '@/features/shared/NotFoundPage';
import { exploreHref } from './exploreSpec';

interface Turn { id: number; question: string; answer: InsightsAnswer }

/** Shown only when the server has the AI service set up. Sits on the Director's overview page. */
export function AskDataLink() {
  const { auth } = useAuth();
  const status = useInsightsStatus(auth?.user.role === 'director');
  if (!status.data?.available) return null;
  return <Link to="/director/insights" className="btn btn-secondary" data-testid="ask-data-link"><IconSparkle /> Ask the data</Link>;
}

/* ---------- What is sent, and what never is ---------- */

/** The plain summary, said once wherever the details are. */
const SENT_SUMMARY = 'The AI service is sent what you can see here, including names and what dreamers chose to share; never anything marked private.';

function WhatIsSent() {
  return (
    <div className="ask-sent">
      <div>
        <h3>Sent to the AI service</h3>
        <ul>
          <li>Your question, and the earlier questions and answers on this page.</li>
          <li>Names you see on your own screens: dreamers, coaches, orgs, groups, surveys and KPIs.</li>
          <li>Figures this app works out for your question: totals, averages, counts and each person’s values.</li>
          <li>What dreamers chose to share in writing: shared reflections and notes, check-in reflections, milestones, shared dreams (titles and descriptions), the “about me” on their profile, written survey and poll answers, and comments on session ratings.</li>
          <li>What staff wrote on a dreamer’s record: coaches’ session focus and notes, and notes coaches added.</li>
          <li>The intention items for each shared dream and area, active, done or inactive, with their updates and who wrote each (the coach or the dreamer).</li>
          <li>About the Dream Team: coaches’ sessions, the dreamers each coaches and group sessions; KPI values and targets, and the note a KPI’s owner writes beside their own value; KPI reviews as the review page shows them (values, comments, shared notes and commitments); team projects (task titles, who has them, dates, importance, labels, top 3s and ideas for later).</li>
          <li>The note a person writes when applying to a group, and team task descriptions and comments (with who wrote each comment and when), as their own words.</li>
          <li>Answers to group session polls come with names, as you see them on the session page, even when the poll was set to anonymous. Anonymous surveys stay without names.</li>
        </ul>
      </div>
      <div>
        <h3>Never sent</h3>
        <ul>
          <li>Anything marked private, including notes on private entries, and Only-me dreams with everything in them, their intention items and updates too.</li>
          <li>Private notes on a KPI review, and notes written beside a value recorded in a KPI review.</li>
          <li>Email addresses and passwords.</li>
          <li>The database itself. The AI never reads it and cannot change anything.</li>
        </ul>
      </div>
    </div>
  );
}

/* ---------- One result: table, chart, caveats, how it was worked out ---------- */

function Bars({ chart }: { chart: InsightChart }) {
  const values = chart.points.map((p) => p.value).filter((v): v is number => v != null);
  const negative = values.some((v) => v < 0);
  const top = Math.max(chart.max ?? 0, ...values.map(Math.abs), 0.0001);
  return (
    <figure className="ask-bars" data-testid="ask-chart-bars">
      <figcaption>{chart.title}</figcaption>
      <ul>
        {chart.points.map((p, i) => (
          <li key={i} className="ask-bar-row">
            <span className="ask-bar-label">{p.label}</span>
            <span className={`ask-bar-track${negative ? ' ask-bar-diverging' : ''}`} aria-hidden>
              {p.value != null && (
                <span
                  className={`ask-bar-fill${p.value < 0 ? ' ask-bar-neg' : ''}`}
                  style={negative
                    ? { width: `${(Math.abs(p.value) / top) * 50}%`, [p.value < 0 ? 'right' : 'left']: '50%' }
                    : { width: `${Math.max(1, (p.value / top) * 100)}%` }}
                />
              )}
            </span>
            <span className="ask-bar-value">{p.value == null ? 'no value' : `${p.value}${chart.unit}`}{p.n != null && <span className="muted"> · {p.n} {p.n === 1 ? 'person' : 'people'}</span>}</span>
          </li>
        ))}
      </ul>
    </figure>
  );
}

export function ResultChart({ chart }: { chart: InsightChart }) {
  const drawn = chart.points.filter((p): p is typeof p & { value: number; at: string } => p.value != null && !!p.at);
  if (chart.kind === 'line' && (chart.max === 10 || chart.max === 100) && drawn.length >= 2) {
    const summary = `${chart.title}: ${drawn.length} points from ${drawn[0]!.label} (${drawn[0]!.value}${chart.unit}) to ${drawn[drawn.length - 1]!.label} (${drawn[drawn.length - 1]!.value}${chart.unit}). The table above has every value.`;
    return (
      <figure className="ask-line" data-testid="ask-chart-line">
        <figcaption>{chart.title}</figcaption>
        <TrendChart
          points={drawn.map((p) => ({ at: p.at, value: p.value, source: 'session', label: p.label, note: p.n != null ? `${p.n} ${p.n === 1 ? 'person' : 'people'}` : null }))}
          max={chart.max} color="var(--accent)" unit={chart.unit} height={220} ariaLabel={summary}
          tip={(p) => <><div><b>{p.value}{chart.unit}</b> · {p.label}</div>{p.note && <div style={{ opacity: 0.8 }}>{p.note}</div>}</>}
        />
      </figure>
    );
  }
  return <Bars chart={chart} />;
}

function ResultCard({ result }: { result: InsightResult }) {
  const numeric = (v: unknown) => typeof v === 'number' || (typeof v === 'string' && /^[+−-]?\d+(\.\d+)?%?( points)?$/.test(v));
  // A column of people's words (the last column of the text look-ups) is shown as a list rather than a table.
  const lastCol = result.table.columns.length - 1;
  const textCol = /text|answer/i.test(result.table.columns[lastCol] ?? '') && result.table.columns.length >= 3 ? lastCol : -1;
  return (
    <section className="ask-result" data-testid="ask-result" aria-label={result.title}>
      <h3 className="ask-result-title">{result.title}</h3>
      {textCol >= 0 ? (
        // What people wrote: one entry per item, the words in full width, so nothing important sits off-screen on a phone.
        <ol className="ask-quotes" data-testid="ask-quotes" aria-label={`Table: ${result.title}`}>
          {result.table.rows.map((row, r) => (
            <li key={r}>
              <div className="ask-quote-meta">{row.filter((_, c) => c !== textCol && row[c] != null && row[c] !== '').join(' · ')}</div>
              <p className="ask-quote-text">{row[textCol] ?? '—'}</p>
            </li>
          ))}
          {result.table.rows.length === 0 && <li className="muted">Nothing to show.</li>}
        </ol>
      ) : result.table.rows.length === 1 ? (
        // One row of figures reads better as a short list than as a wide table, above all on a phone.
        <dl className="ask-figures" data-testid="ask-figures">
          {result.table.columns.map((c, i) => <div key={i}><dt>{c}</dt><dd>{result.table.rows[0]![i] ?? '—'}</dd></div>)}
        </dl>
      ) : (
        <div className="ask-table-scroll" tabIndex={0} role="group" aria-label={`Table: ${result.title}`} data-testid="ask-table">
          <table className="table ask-table">
            <thead><tr>{result.table.columns.map((c, i) => <th key={i} scope="col" className={i > 0 && result.table.rows.every((r) => numeric(r[i]) || r[i] == null) ? 'num' : undefined}>{c}</th>)}</tr></thead>
            <tbody>
              {result.table.rows.length === 0 && <tr><td colSpan={result.table.columns.length} className="muted">Nothing to show.</td></tr>}
              {result.table.rows.map((row, r) => (
                <tr key={r}>{row.map((cell, c) => (c === 0 ? <th key={c} scope="row">{cell ?? '—'}</th> : <td key={c} className={numeric(cell) ? 'num' : typeof cell === 'string' && cell.length > 80 ? 'ask-text' : undefined}>{cell ?? '—'}</td>))}</tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {result.chart && <ResultChart chart={result.chart} />}
      {result.caveats.length > 0 && (
        <div className="ask-caveats" data-testid="ask-caveats">
          <h4>Keep in mind</h4>
          <ul>{result.caveats.map((c, i) => <li key={i}>{c}</li>)}</ul>
        </div>
      )}
      <details className="ask-how" data-testid="ask-how">
        <summary>How this was worked out</summary>
        <dl>
          <div><dt>Data</dt><dd>{result.method.data}</dd></div>
          <div><dt>Filters</dt><dd>{result.method.filters.join(' · ')}</dd></div>
          <div><dt>People</dt><dd>{result.method.people}</dd></div>
          <div><dt>Dates</dt><dd>{result.method.dates}</dd></div>
          {result.method.notes.length > 0 && <div><dt>Method</dt><dd>{result.method.notes.join(' ')}</dd></div>}
        </dl>
        <p className="muted small">Worked out by this app from its own records. The AI service chose what to look up and wrote the sentence above; it did not do the sums.</p>
      </details>
      {result.source && (
        // The same look-up, by hand: its exact settings open in Explore, to check the working or take it further. In a
        // new tab, because this conversation lives only on this page: leaving it would lose every answer above.
        <Link to={exploreHref(result.source.tool, result.source.input)} target="_blank" rel="noopener noreferrer" className="ask-explore-link" data-testid="ask-open-explore">
          Open in Explore<span className="sr-only"> (opens in a new tab)</span>
        </Link>
      )}
    </section>
  );
}

function TurnView({ turn, headingRef }: { turn: Turn; headingRef?: React.Ref<HTMLHeadingElement> }) {
  return (
    <article className="ask-turn" data-testid="ask-turn">
      <h2 className="ask-question" tabIndex={-1} ref={headingRef}><span className="ask-question-by">You asked</span>{turn.question}</h2>
      <Card className="ask-answer-card">
        {turn.answer.includesDummy && <div className="ask-dummy-mark"><DummyDataMark /></div>}
        <AiText className="ask-answer" testId="ask-answer" text={turn.answer.answer} />
        {turn.answer.notes.length > 0 && (
          <div className="callout callout-gold ask-notes" data-testid="ask-notes"><IconInfo /><ul>{turn.answer.notes.map((n, i) => <li key={i}>{n}</li>)}</ul></div>
        )}
        {turn.answer.results.map((r) => <ResultCard key={r.id} result={r} />)}
        {turn.answer.results.length === 0 && <p className="muted small ask-no-numbers">No figures were looked up for this answer.</p>}
      </Card>
    </article>
  );
}

/* ---------- The page ---------- */

const friendlyError = (e: unknown): string => {
  if (e instanceof ApiRequestError) return e.message;
  if (e instanceof TypeError) return 'This device seems to be offline, so the question was not sent. Your question is still in the box.';
  return errorMessage(e);
};

export function AskDataPage() {
  const { auth } = useAuth();
  const status = useInsightsStatus();
  const ask = useAskData();
  // v2: what is sent changed (names and shared words now go), so everyone reads the notice again once.
  const ackKey = `dc-ask-data-ack-v2-${auth?.user.id ?? 0}`;
  const [acknowledged, setAcknowledged] = useState(() => { try { return localStorage.getItem(ackKey) === '1'; } catch { return false; } });
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [announce, setAnnounce] = useState('');
  const latest = useRef<HTMLHeadingElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const fieldId = useId();
  const counterId = useId();

  // After an answer arrives: bring its question to the top and move focus there, so reading continues from it.
  const count = turns.length;
  useEffect(() => { if (count) { latest.current?.scrollIntoView({ block: 'start', behavior: 'auto' }); latest.current?.focus({ preventScroll: true }); } }, [count]);

  if (status.isLoading) return <LoadingPage />;
  // No key on the server (or not a Director): the page does not exist.
  if (!status.data?.available) return <NotFoundPage />;
  const s = status.data;
  const max = s.maxQuestionChars;
  const over = draft.trim().length > max;

  const send = (text: string) => {
    const question = text.trim();
    if (!question || question.length > max || pending) return;
    setError(null);
    setPending(question);
    setAnnounce('Working it out.');
    ask.mutate(
      { question, history: turns.slice(-INSIGHTS_MAX_HISTORY).map((t) => ({ question: t.question, modelText: t.answer.modelText })) },
      {
        onSuccess: (answer) => {
          setTurns((list) => [...list, { id: Date.now(), question, answer }]);
          setDraft('');
          setAnnounce(`Answer: ${plainAiText(answer.answer)}${answer.results.length ? ` ${answer.results.length === 1 ? 'One table follows' : `${answer.results.length} tables follow`}.` : ''}`);
        },
        onError: (e) => { const msg = friendlyError(e); setError(msg); setDraft(question); setAnnounce(msg); },
        onSettled: () => setPending(null),
      },
    );
  };
  const submit = (e: FormEvent) => { e.preventDefault(); send(draft); };
  const acknowledge = () => { try { localStorage.setItem(ackKey, '1'); } catch { /* private mode: ask again next time */ } setAcknowledged(true); setTimeout(() => box.current?.focus(), 0); };
  const startOver = () => { setTurns([]); setError(null); setDraft(''); setAnnounce('Conversation cleared.'); box.current?.focus(); };

  return (
    <div className="page page-narrow ask-page" data-testid="ask-data-page">
      <Link to="/director" className="ask-back"><IconArrowLeft /> Dream Team</Link>
      <PageHeader
        eyebrow={auth?.isDemo ? 'Director · sample data' : 'Director'}
        title="Ask the data"
        lead="Ask about the programme in plain words. This app works out the numbers; an AI service chooses what to look up and puts the result into a sentence."
        actions={turns.length
          // Once there are answers on the page, Explore opens beside them rather than in their place.
          ? <Link to="/director/explore" target="_blank" rel="noopener noreferrer" className="btn btn-secondary" data-testid="ask-explore-page">Explore by hand<span className="sr-only"> (opens in a new tab)</span></Link>
          : <Link to="/director/explore" className="btn btn-secondary" data-testid="ask-explore-page">Explore by hand</Link>}
      />
      <DataPageSwitch />
      {/* One polite live region for the whole page: "working", the answer, or what went wrong. */}
      <div className="sr-only" role="status" aria-live="polite" data-testid="ask-live">{announce}</div>

      {!acknowledged ? (
        <Card className="ask-intro" data-testid="ask-intro">
          <h2><IconLock /> Before you ask: what leaves this app</h2>
          <p>Your question goes to an outside AI service (Anthropic’s Claude) to be understood and answered.</p>
          <p className="ask-sent-summary" data-testid="ask-sent-summary"><strong>{SENT_SUMMARY}</strong></p>
          <p>Here is exactly what that means.</p>
          <WhatIsSent />
          <p className="muted small">Questions and answers are not saved by this app: they stay on this page and clear when you leave it. You can ask up to {s.perHour} questions an hour.</p>
          <Button variant="primary" size="lg" onClick={acknowledge} data-testid="ask-acknowledge">I understand, continue</Button>
        </Card>
      ) : (
        <>
          {turns.length === 0 && !pending && (
            <section className="ask-examples" aria-labelledby={`${fieldId}-ex`} data-testid="ask-examples">
              <h2 id={`${fieldId}-ex`}>Try one of these</h2>
              <ul>
                {s.examples.map((q) => <li key={q}><button type="button" className="ask-example" onClick={() => send(q)} data-testid="ask-example">{q}</button></li>)}
              </ul>
            </section>
          )}

          <div className="ask-turns">
            {turns.map((t, i) => <TurnView key={t.id} turn={t} headingRef={i === turns.length - 1 ? latest : undefined} />)}
            {pending && (
              <article className="ask-turn" data-testid="ask-pending">
                <h2 className="ask-question"><span className="ask-question-by">You asked</span>{pending}</h2>
                <Card className="ask-answer-card ask-working"><span className="spinner" aria-hidden /> <span>Working it out. This can take up to a minute.</span></Card>
              </article>
            )}
          </div>

          <form className="ask-form" onSubmit={submit} data-testid="ask-form">
            {error && <div className="callout callout-muted ask-error" role="alert" data-testid="ask-error"><IconInfo /><span>{error}</span></div>}
            <label htmlFor={fieldId} className="ask-label">{turns.length ? 'Ask a follow-up' : 'Your question'}</label>
            <TextArea
              id={fieldId} ref={box} className="ask-input" rows={2} value={draft} onChange={(e) => setDraft(e.target.value)} disabled={!!pending}
              placeholder={turns.length ? 'For example: and for the other orgs?' : 'For example: how did satisfaction change for a group from start to finish?'}
              aria-describedby={counterId} aria-invalid={over || undefined} data-testid="ask-input"
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(draft); } }}
            />
            <div className="ask-form-foot">
              <span id={counterId} className={`small ${over ? 'ask-over' : 'muted'}`}>
                {over ? `${draft.trim().length - max} characters too long. ` : ''}{s.remainingThisHour} of {s.perHour} questions left this hour{s.demoRemainingToday != null ? ` · ${s.demoRemainingToday} left today for everyone trying the sample` : ''}
              </span>
              <span className="ask-form-buttons">
                {turns.length > 0 && <Button variant="ghost" onClick={startOver} disabled={!!pending} data-testid="ask-start-over">Start over</Button>}
                <Button type="submit" variant="primary" disabled={!draft.trim() || over || !!pending} data-testid="ask-send">{pending ? 'Working…' : 'Ask'}</Button>
              </span>
            </div>
          </form>

          <details className="ask-how ask-sent-details" data-testid="ask-sent-details">
            <summary>What is sent to the AI service, and what never is</summary>
            <p className="ask-sent-summary">{SENT_SUMMARY}</p>
            <WhatIsSent />
            <p className="muted small">Nothing you ask here is saved by this app. The conversation clears when you leave this page.</p>
          </details>
        </>
      )}
    </div>
  );
}
