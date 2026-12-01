import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Button, Card, CardHead, Chip, EmptyState, LoadingPage, PageHeader } from '@/components/ui';
import { IconArrowLeft, IconInfo } from '@/components/icons';
import { useOrgs, useSurveyComparison } from '@/api/adminHooks';
import { errorMessage } from '@/api/client';
import { fmtDate, plural, signed } from '@/lib/format';
import { TYPE_LABEL } from './SurveyBuilderPage';
import type { Role, SurveyComparePoint, SurveyComparison } from '@shared/types';

/** One hue, light to dark: the surveys are in time order, so darker means later. */
const SHADES = ['#86bdb7', '#4f9a93', '#2a6f6a', '#1d524e', '#133a37', '#0b2625'];
const shade = (i: number, n: number) => SHADES[n <= 3 ? [0, 2, 4][i]! : i] ?? SHADES[5]!;

/** /director/surveys/compare?ids=1,2,3 — the same questions across several surveys. */
export function SurveyComparePage() {
  const [params] = useSearchParams();
  const ids = (params.get('ids') ?? '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0);
  const [orgId, setOrgId] = useState<number | null>(null);
  const [view, setView] = useState<Role | null>(null);
  const [matched, setMatched] = useState(false);
  const orgs = useOrgs();
  const cmp = useSurveyComparison(ids, { orgId, view, matched });
  if (ids.length < 2) return <div className="page page-narrow"><EmptyState title="Choose surveys to compare" action={<Link to="/director/surveys"><Button variant="primary">Back to surveys</Button></Link>}>On the Surveys page, choose “Compare surveys” and tick two or more.</EmptyState></div>;
  if (cmp.isLoading) return <LoadingPage />;
  if (!cmp.data) return <div className="page page-narrow"><EmptyState title="These surveys can’t be compared" action={<Link to="/director/surveys"><Button>Back to surveys</Button></Link>}>{cmp.error ? errorMessage(cmp.error) : 'Only surveys that have been sent can be compared.'}</EmptyState></div>;
  const c = cmp.data;
  const n = c.surveys.length;
  return (
    <div className="page" data-testid="survey-compare">
      <Link to="/director/surveys" className="row small no-print" style={{ marginBottom: 12 }}><IconArrowLeft /> All surveys</Link>
      <PageHeader eyebrow="Compare surveys" title="What changed between surveys" lead="Questions asked the same way in more than one survey, side by side in the order the surveys were sent."
        actions={<Button variant="secondary" onClick={() => window.print()}>Print</Button>} />

      <div className="svc-legend" data-testid="compare-legend">
        {c.surveys.map((s, i) => (
          <Link key={s.id} to={`/director/surveys/${s.id}`} className="svc-legend-item">
            <span className="svc-swatch" style={{ background: shade(i, n) }}>{i + 1}</span>
            <span><b>{s.title}</b><span className="muted small"> · sent {fmtDate(s.sentAt)} · {s.responses} {matched ? 'in the matched group' : `of ${s.recipients} answered`}</span></span>
          </Link>
        ))}
      </div>

      <Card pad="sm" className="svr-filters" style={{ margin: '16px 0' }}>
        {(orgs.data?.length ?? 0) > 0 && (
          <label>Org
            <select value={orgId ?? ''} onChange={(e) => setOrgId(e.target.value ? Number(e.target.value) : null)} data-testid="compare-org">
              <option value="">All orgs</option>
              {orgs.data!.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
          </label>
        )}
        <label>Role
          <select value={view ?? ''} onChange={(e) => setView((e.target.value || null) as Role | null)}>
            <option value="">Everyone</option><option value="dreamer">Dreamers</option><option value="coach">Coaches</option><option value="director">Directors</option>
          </select>
        </label>
        {c.canMatch && c.matchedPeople > 0 && (
          <label className="adm-check" style={{ flexDirection: 'row', fontSize: 14, color: 'var(--ink)' }} title="Follow the same people through every survey, so a change is not just different people answering.">
            <input type="checkbox" checked={matched} onChange={(e) => setMatched(e.target.checked)} data-testid="compare-matched" /> Only people who answered all {n} ({c.matchedPeople})
          </label>
        )}
        {cmp.isFetching && <span className="muted small">Updating…</span>}
      </Card>

      <div className="callout callout-muted no-print" style={{ marginBottom: 16 }}>
        <IconInfo />
        <span>
          {!c.canMatch ? 'One of these surveys is anonymous, so the same people cannot be followed from one survey to the next. Each survey shows everyone who answered it.'
            : matched ? `Showing only the ${plural(c.matchedPeople, 'person', 'people')} who answered every survey.`
            : c.matchedPeople > 0 ? `Each survey shows everyone who answered it, so the groups can differ. Tick “Only people who answered all” to follow the same ${plural(c.matchedPeople, 'person', 'people')} throughout.`
            : 'Each survey shows everyone who answered it. Nobody in this view answered all of them, so the groups differ.'}
        </span>
      </div>

      {!c.questions.length ? (
        <Card><EmptyState title="No shared questions">These surveys have no question asked the same way (same wording, type and choices or scale). Duplicate a survey to reuse its questions exactly.</EmptyState></Card>
      ) : (
        <div className="stack">
          {c.questions.map((q, i) => <CompareCard key={i} n={i + 1} item={q} cmp={c} />)}
        </div>
      )}

      {c.notShared.some((x) => x.prompts.length) && (
        <Card soft style={{ marginTop: 16 }} className="no-print">
          <CardHead title="Not compared" sub="Free-text questions, and questions without an identical counterpart." />
          {c.notShared.map((x, i) => x.prompts.length ? (
            <div key={x.surveyId} className="small" style={{ marginBottom: 6 }}><span className="svc-swatch sm" style={{ background: shade(i, n) }}>{i + 1}</span> <span className="muted">{x.prompts.join(' · ')}</span></div>
          ) : null)}
        </Card>
      )}
    </div>
  );
}

function CompareCard({ n, item, cmp }: { n: number; item: SurveyComparison['questions'][number]; cmp: SurveyComparison }) {
  const q = item.question;
  const total = cmp.surveys.length;
  const numeric = q.type === 'scale' || q.type === 'stars' || q.type === 'number';
  const asked = item.points.map((p, i) => ({ p, i })).filter((x): x is { p: SurveyComparePoint; i: number } => !!x.p);
  return (
    <Card data-testid="compare-question">
      <CardHead title={`${n}. ${q.prompt}`} sub={`${TYPE_LABEL[q.type]}${numeric && q.type !== 'number' ? ` · ${q.min}–${q.max}` : ''} · asked in ${asked.length} of ${total}`}
        actions={item.change != null ? <Chip className={item.change > 0 ? 'chip-success' : 'chip-muted'} data-testid="compare-change">{signed(item.change)} from first to last</Chip> : undefined} />
      {numeric ? <TrendLine item={item} cmp={cmp} /> : (
        <div className="svc-options">
          {item.options.map((option, k) => (
            <div key={option} className="svc-option">
              <div className="svc-option-label">{option}</div>
              <div className="svc-bars">
                {asked.map(({ p, i }) => {
                  const cnt = p.counts[k];
                  return (
                    <div key={i} className="svc-bar-row" title={`${cmp.surveys[i]!.title}: ${cnt?.count ?? 0} of ${p.answered}`}>
                      <span className="svc-swatch sm" style={{ background: shade(i, total) }}>{i + 1}</span>
                      <span className="svc-bar-track"><span style={{ width: `${cnt?.percent ?? 0}%`, background: shade(i, total) }} /></span>
                      <span className="tnum svc-bar-n">{cnt?.percent ?? 0}% <span className="muted">({cnt?.count ?? 0})</span></span>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="muted tiny" style={{ marginTop: 10 }}>{asked.map(({ p, i }) => `${i + 1}: ${plural(p.answered, 'answer')}`).join(' · ')}</div>
    </Card>
  );
}

/** Averages across the surveys as a labelled line: one axis, every point shows its value. Drawn at two sizes so text stays readable on a phone. */
function TrendLine({ item, cmp }: { item: SurveyComparison['questions'][number]; cmp: SurveyComparison }) {
  return (<><div className="hide-mobile"><Line item={item} cmp={cmp} W={720} H={200} /></div><div className="only-mobile-block"><Line item={item} cmp={cmp} W={330} H={190} /></div></>);
}
const compact = (v: number) => (Math.abs(v) >= 10000 ? `${Math.round(v / 100) / 10}k` : String(Math.round(v * 10) / 10));

function Line({ item, cmp, W, H }: { item: SurveyComparison['questions'][number]; cmp: SurveyComparison; W: number; H: number }) {
  const q = item.question;
  const total = cmp.surveys.length;
  const pts = item.points.map((p, i) => ({ i, avg: p?.average ?? null })).filter((x): x is { i: number; avg: number } => x.avg != null);
  if (!pts.length) return <p className="muted small">No answers yet.</p>;
  const lo = q.type === 'number' ? Math.min(0, ...pts.map((p) => p.avg)) : q.min;
  const hi = q.type === 'number' ? Math.max(1, ...pts.map((p) => p.avg)) : q.max;
  const ticks = [lo, (lo + hi) / 2, hi];
  const L = 14 + Math.max(...ticks.map((t) => compact(t).length)) * 7, R = 26, T = 28, B = 34;
  const x = (i: number) => L + 14 + (total === 1 ? 0.5 : i / (total - 1)) * (W - L - R - 28);
  const y = (v: number) => T + (1 - (v - lo) / (hi - lo || 1)) * (H - T - B);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width={W} className="svc-line" role="img" aria-label={pts.map((p) => `${cmp.surveys[p.i]!.title}: average ${p.avg}`).join('; ')}>
      {ticks.map((t) => <g key={t}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="var(--grid)" /><text x={L - 6} y={y(t) + 4} textAnchor="end" fontSize="11" fill="var(--muted)">{compact(t)}</text></g>)}
      <polyline fill="none" stroke="var(--accent)" strokeWidth="2" points={pts.map((p) => `${x(p.i)},${y(p.avg)}`).join(' ')} />
      {pts.map((p) => (
        <g key={p.i}>
          <title>{`${cmp.surveys[p.i]!.title}: average ${p.avg} of ${item.points[p.i]!.answered}`}</title>
          <circle cx={x(p.i)} cy={y(p.avg)} r="7" fill={shade(p.i, total)} stroke="var(--surface)" strokeWidth="2" />
          <text x={x(p.i)} y={y(p.avg) - 13} textAnchor="middle" fontSize="13" fontWeight="600" fill="var(--ink)" stroke="var(--surface)" strokeWidth="4" paintOrder="stroke">{compact(p.avg)}</text>
        </g>
      ))}
      {/* The axis carries only each survey's number; the legend above the charts has the titles. */}
      {cmp.surveys.map((s, i) => (
        <g key={s.id}>
          <circle cx={x(i)} cy={H - 16} r="9" fill={item.points[i] ? shade(i, total) : 'var(--surface-3)'} />
          <text x={x(i)} y={H - 12} textAnchor="middle" fontSize="11" fontWeight="700" fill={item.points[i] ? '#fff' : 'var(--muted)'}>{i + 1}</text>
          {!item.points[i] && <text x={x(i)} y={H - 32} textAnchor="middle" fontSize="10.5" fill="var(--muted)">not asked</text>}
        </g>
      ))}
    </svg>
  );
}
