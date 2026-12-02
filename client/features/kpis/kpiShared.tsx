/** Pieces shared by the KPI pages: value formatting, the status marks, the trend chart, and starter templates. */
import { useState } from 'react';
import { IconCheck, IconClock, IconTarget } from '@/components/icons';
import { fmtDate } from '@/lib/format';
import type { Kpi, KpiCadence, KpiDirection, KpiEntry, KpiRole } from '@shared/types';

export const kpisPath = '/kpis';
export const kpiTeamPath = '/kpis/team';
export const kpiPersonPath = (userId: number) => `/kpis/people/${userId}`;
export const kpiReviewPath = (reviewId: number) => `/kpis/reviews/${reviewId}`;
export const REVIEW_NAME = 'Dream Team KPI review';

export const CADENCE_LABEL: Record<KpiCadence, string> = { weekly: 'Weekly', monthly: 'Monthly', quarterly: 'Quarterly' };
export const PERIOD_WORD: Record<KpiCadence, string> = { weekly: 'week', monthly: 'month', quarterly: 'quarter' };
export const ROLE_LABEL: Record<KpiRole, string> = { coach: 'Dream Coach', director: 'Director' };

/** Up to two decimals, no trailing zeros. */
export const fmtNum = (n: number) => String(Math.round(n * 100) / 100);
/** "85%", "12 sessions", "3": the unit sits where it reads naturally. */
export function fmtValue(n: number | null | undefined, unit: string): string {
  if (n == null) return '—';
  // Units are written plural ("sessions"); exactly one reads singular.
  const u = Math.abs(n) === 1 && /[a-z]s$/i.test(unit.trim()) && !/ss$/i.test(unit.trim()) ? unit.trim().slice(0, -1) : unit.trim();
  if (!u) return fmtNum(n);
  return u.length <= 2 && !/^[a-z]/i.test(u) ? `${fmtNum(n)}${u}` : `${fmtNum(n)} ${u}`;
}
/** A typed number, or null when the field is empty or not a number. Accepts a comma as the decimal mark. */
export function parseNumber(raw: string): number | null {
  const s = raw.trim().replace(',', '.').replace(/%$/, '');
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}
export const todayInput = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/** "Target: at least 12 sessions" */
export function targetText(k: Pick<Kpi, 'target' | 'direction' | 'unit'>): string {
  return k.target == null ? 'No target set' : `Target: ${k.direction === 'up' ? 'at least' : 'at most'} ${fmtValue(k.target, k.unit)}`;
}

/** The viewer's own calendar day of a moment, as YYYY-MM-DD (the form a KPI's `periodStart` takes). */
export const localDay = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/**
 * Where the KPI stands. Always an icon or mark plus words, never colour by itself.
 * `asOf` dates the badge when it describes a past moment (a completed review), so it is not read as today's standing.
 */
export function KpiStatusBadge({ kpi, asOf }: { kpi: Pick<Kpi, 'status' | 'archivedAt'>; asOf?: string | null }) {
  const when = asOf ? ` on ${fmtDate(asOf)}` : '';
  if (kpi.archivedAt) return <span className="kp-badge kp-badge-none">Archived</span>;
  if (kpi.status === 'on_target') return <span className="kp-badge kp-badge-on" data-testid="kpi-status"><IconCheck /> On target{when}</span>;
  if (kpi.status === 'off_target') return <span className="kp-badge kp-badge-off" data-testid="kpi-status"><IconTarget /> Off target{when}</span>;
  return <span className="kp-badge kp-badge-none" data-testid="kpi-status">{kpi.status === 'no_target' ? 'No target' : asOf ? `Nothing logged by ${fmtDate(asOf)}` : 'Nothing logged yet'}</span>;
}
export function KpiDueBadge({ kpi }: { kpi: Pick<Kpi, 'due' | 'cadence'> }) {
  if (!kpi.due) return null;
  return <span className="kp-badge kp-badge-due" data-testid="kpi-due"><IconClock /> Due this {PERIOD_WORD[kpi.cadence]}</span>;
}

/** The change since the entry before, with an arrow for its direction and words for whether that is good news. */
export function KpiChange({ kpi }: { kpi: Pick<Kpi, 'change' | 'trend' | 'unit'> }) {
  if (kpi.change == null) return null;
  if (kpi.change === 0) return <span className="kp-change">No change since last time</span>;
  const amount = fmtValue(Math.abs(kpi.change), kpi.unit);
  return (
    <span className={`kp-change kp-change-${kpi.trend ?? 'flat'}`}>
      <span aria-hidden>{kpi.change > 0 ? '▲' : '▼'}</span> {kpi.change > 0 ? 'Up' : 'Down'} {amount} · {kpi.trend === 'better' ? 'better' : 'worse'} than last time
    </span>
  );
}

/**
 * The trend of one KPI: a single line over its entries, with the target as a dashed line.
 * Under the plot: the first and the latest value with their dates, and what the dashed line is. Nothing is printed
 * inside the plot, so no label can sit on top of the line. Hover or touch a point to read its value and date;
 * screen readers get a one-line summary.
 */
export function KpiTrend({ entries, target, unit, direction, height = 72, max = 24 }: { entries: KpiEntry[]; target: number | null; unit: string; direction: KpiDirection; height?: number; max?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const pts = entries.slice(-max);
  if (pts.length < 2) return <div className="kp-trend-empty muted small" style={{ height }}>{pts.length ? 'One value so far. The trend appears after the next one.' : 'The trend appears once there are values.'}</div>;
  const W = 300; const padX = 6; const padY = 8;
  const values = pts.map((p) => p.value);
  const lo = Math.min(...values, target ?? Infinity);
  const hi = Math.max(...values, target ?? -Infinity);
  const range = hi - lo || 1;
  const x = (i: number) => padX + (i / (pts.length - 1)) * (W - padX * 2);
  const y = (v: number) => padY + (1 - (v - lo) / range) * (height - padY * 2);
  const first = pts[0]!; const last = pts[pts.length - 1]!;
  const summary = `Trend over ${pts.length} values, from ${fmtValue(first.value, unit)} on ${fmtDate(first.occurredAt)} to ${fmtValue(last.value, unit)} on ${fmtDate(last.occurredAt)}.${target != null ? ` Target ${direction === 'up' ? 'at least' : 'at most'} ${fmtValue(target, unit)}.` : ''}`;
  const pick = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const rel = ((e.clientX - r.left) / r.width) * W;
    setHover(Math.max(0, Math.min(pts.length - 1, Math.round(((rel - padX) / (W - padX * 2)) * (pts.length - 1)))));
  };
  const h = hover != null ? pts[hover] : null;
  return (
    <div className="kp-trend-wrap">
    <div className="kp-trend" style={{ height }}>
      <svg viewBox={`0 0 ${W} ${height}`} preserveAspectRatio="none" role="img" aria-label={summary} onPointerMove={pick} onPointerDown={pick} onPointerLeave={() => setHover(null)}>
        {target != null && <line className="kp-trend-target" x1={0} x2={W} y1={y(target)} y2={y(target)} vectorEffect="non-scaling-stroke" />}
        <polyline className="kp-trend-line" points={pts.map((p, i) => `${x(i)},${y(p.value)}`).join(' ')} vectorEffect="non-scaling-stroke" />
        {h && <line className="kp-trend-cross" x1={x(hover!)} x2={x(hover!)} y1={0} y2={height} vectorEffect="non-scaling-stroke" />}
      </svg>
      {/* Dots are HTML so they stay round while the line stretches to the card's width. */}
      <span className="kp-trend-dot" style={{ left: `${(x(pts.length - 1) / W) * 100}%`, top: y(last.value) }} aria-hidden />
      {h && <span className="kp-trend-dot is-hover" style={{ left: `${(x(hover!) / W) * 100}%`, top: y(h.value) }} aria-hidden />}
      {h && (
        <span className={`kp-trend-tip${hover! > pts.length / 2 ? ' is-left' : ''}`} style={{ left: `${(x(hover!) / W) * 100}%` }} aria-hidden>
          <b>{fmtValue(h.value, unit)}</b> · {fmtDate(h.occurredAt)}{h.source === 'review' ? ' · in a review' : ''}
        </span>
      )}
    </div>
      <div className="kp-trend-axis" aria-hidden>
        <span><b className="tnum">{fmtValue(first.value, unit)}</b> {fmtDate(first.occurredAt)}</span>
        {target != null && <span className="kp-trend-key"><i /> Target {fmtValue(target, unit)}</span>}
        <span><b className="tnum">{fmtValue(last.value, unit)}</b> {fmtDate(last.occurredAt)}</span>
      </div>
    </div>
  );
}

/** Starting points, so nobody faces an empty form. Every field can be changed before saving. */
export interface KpiTemplate { name: string; description: string; unit: string; direction: KpiDirection; target: number | null; cadence: KpiCadence }
export const KPI_TEMPLATES: Record<KpiRole, KpiTemplate[]> = {
  coach: [
    { name: 'Sessions held', description: 'Coaching sessions I ran this week.', unit: 'sessions', direction: 'up', target: 8, cadence: 'weekly' },
    { name: 'Dreamers checked in', description: 'Share of my dreamers who checked in this month.', unit: '%', direction: 'up', target: 80, cadence: 'monthly' },
    { name: 'Days to first session', description: 'Average days from a dreamer joining to their first session.', unit: 'days', direction: 'down', target: 7, cadence: 'monthly' },
    { name: 'Session notes within 24 hours', description: 'Share of sessions with notes written up by the next day.', unit: '%', direction: 'up', target: 90, cadence: 'weekly' },
  ],
  director: [
    { name: 'Coach 1:1s held', description: 'One-to-ones with coaches this month.', unit: '1:1s', direction: 'up', target: 6, cadence: 'monthly' },
    { name: 'Dreamer participation', description: 'Share of dreamers active in the program this month.', unit: '%', direction: 'up', target: 75, cadence: 'monthly' },
    { name: 'New orgs onboarded', description: 'Organizations that started with us this quarter.', unit: 'orgs', direction: 'up', target: 2, cadence: 'quarterly' },
    { name: 'Dream Team KPI reviews held', description: 'KPI reviews I ran with the team this month.', unit: 'reviews', direction: 'up', target: 4, cadence: 'monthly' },
  ],
};
