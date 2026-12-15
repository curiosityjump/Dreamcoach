/**
 * Shared chart pieces (Recharts). One y-axis per chart; session entries are solid
 * markers, self check-ins are hollow markers so the two sources stay distinguishable.
 */
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis, ReferenceLine } from 'recharts';
import { useState, type ReactNode } from 'react';
import { CATEGORY_META, type RatingCategory } from '@shared/care';
import { fmtDate, fmtDateTime } from '@/lib/format';

export interface TrendPoint {
  at: string; // ISO
  value: number;
  source: 'session' | 'self';
  isPrivate?: boolean;
  note?: string | null;
  label?: string;
}

const ts = (iso: string) => new Date(iso).getTime();

function TipBox({ children }: { children: ReactNode }) {
  return <div className="chart-tip">{children}</div>;
}

/** One sentence that says what a line chart shows, for people who cannot see it. */
export function describeTrend(points: { at: string; value: number }[], unit = '', what = 'Chart'): string {
  if (!points.length) return `${what}: no entries yet.`;
  const sorted = [...points].sort((a, b) => ts(a.at) - ts(b.at));
  const first = sorted[0]!; const last = sorted[sorted.length - 1]!;
  const values = sorted.map((p) => p.value);
  const day = (iso: string) => fmtDate(iso, { month: 'short', day: 'numeric', year: 'numeric' });
  if (sorted.length === 1) return `${what}: one entry, ${first.value}${unit} on ${day(first.at)}.`;
  return `${what}: ${sorted.length} entries from ${day(first.at)} to ${day(last.at)}. Started at ${first.value}${unit}, now ${last.value}${unit}; lowest ${Math.min(...values)}${unit}, highest ${Math.max(...values)}${unit}.`;
}

export function TrendChart({ points, max = 10, color, height = 240, unit = '', emptyLabel = 'No entries yet', showGrid = true, highlightAt, ariaLabel, title = 'Chart', tip }: {
  points: TrendPoint[];
  max?: 10 | 100;
  color: string;
  height?: number;
  unit?: string;
  emptyLabel?: string;
  showGrid?: boolean;
  /** ISO timestamp to mark with a vertical reference line (e.g. "today" or selected session). */
  highlightAt?: string | null;
  /** What a screen reader says for the chart. Left out, a sentence is written from the points, starting with `title`. */
  ariaLabel?: string;
  /** What the chart is of ("Energy over time"), used to start the generated sentence. */
  title?: string;
  /** The tooltip for a point, for charts whose points are not single session or check-in entries. */
  tip?: (p: TrendPoint) => ReactNode;
}) {
  if (!points.length) return <div className="empty" style={{ height, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{emptyLabel}</div>;
  const data = [...points].sort((a, b) => ts(a.at) - ts(b.at)).map((p) => ({ ...p, t: ts(p.at) }));
  const domain: [number, number] = [data[0]!.t - 86400000 * 3, Math.max(data[data.length - 1]!.t, Date.now()) + 86400000 * 3];
  return (
    <div className="chart-box" role="img" aria-label={ariaLabel ?? describeTrend(points, unit, title)} style={{ width: '100%', height }}>
      <ResponsiveContainer>
        <LineChart data={data} accessibilityLayer={false} margin={{ top: 12, right: 16, bottom: 4, left: max === 100 || unit ? -2 : -16 }}>
          {showGrid && <CartesianGrid stroke="var(--grid)" vertical={false} />}
          <XAxis dataKey="t" type="number" domain={domain} scale="time" tickFormatter={(v: number) => fmtDate(new Date(v).toISOString())} tick={{ fontSize: 11, fill: 'var(--muted)' }} axisLine={{ stroke: 'var(--axis)' }} tickLine={false} minTickGap={36} />
          <YAxis domain={[0, max]} ticks={max === 10 ? [0, 2, 4, 6, 8, 10] : [0, 25, 50, 75, 100]} tick={{ fontSize: 11, fill: 'var(--muted)' }} axisLine={false} tickLine={false} width={max === 100 || unit ? 52 : 44} tickFormatter={(v: number) => `${v}${unit}`} />
          {highlightAt && <ReferenceLine x={ts(highlightAt)} stroke="var(--axis)" strokeDasharray="3 3" />}
          <Tooltip
            cursor={{ stroke: 'var(--axis)', strokeDasharray: '3 3' }}
            position={{ y: 0 }}
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const p = payload[0]!.payload as TrendPoint & { t: number };
              if (tip) return <TipBox>{tip(p)}</TipBox>;
              return (
                <TipBox>
                  <div><b>{p.value}{unit}</b> · {p.source === 'session' ? 'Coaching session' : 'Self check-in'}{p.isPrivate ? ' · Private' : ''}</div>
                  <div style={{ opacity: 0.8 }}>{fmtDateTime(p.at)}</div>
                  {p.note && <div style={{ marginTop: 4, maxWidth: 260, opacity: 0.9 }}>{p.note.length > 140 ? `${p.note.slice(0, 140)}…` : p.note}</div>}
                </TipBox>
              );
            }}
          />
          <Line
            type="monotone"
            dataKey="value"
            stroke={color}
            strokeWidth={2}
            isAnimationActive={false}
            dot={(props: { cx?: number; cy?: number; payload?: TrendPoint; index?: number }) => {
              const { cx, cy, payload, index } = props;
              if (cx == null || cy == null || !payload) return <g key={index} />;
              const self = payload.source === 'self';
              return <circle key={index} cx={cx} cy={cy} r={self ? 4 : 5} fill={self ? 'var(--surface)' : color} stroke={color} strokeWidth={2} />;
            }}
            activeDot={{ r: 7, strokeWidth: 2, stroke: 'var(--surface)' }}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Several categories on one 0–10 axis — direct legend + consistent entity colors. */
/** Each area keeps its colour and also its own line pattern, so the lines can be told apart without colour. */
const DASH: Record<RatingCategory, string | undefined> = { contribution: undefined, alignment: '7 4', relationships: '2 4', energy: '10 3 2 3', commitment: '4 4', follow_through: '1 3', satisfaction: '12 4' };

/**
 * Several categories on one 0–10 axis. The legend is a row of switches: turn areas off to read one line at a time.
 */
export function MultiTrendChart({ series: allSeries, height = 260, ariaLabel }: { series: { category: RatingCategory; points: TrendPoint[] }[]; height?: number; ariaLabel?: string }) {
  const [hidden, setHidden] = useState<RatingCategory[]>([]);
  const series = allSeries.filter((s) => !hidden.includes(s.category));
  const toggle = (c: RatingCategory) => setHidden((h) => (h.includes(c) ? h.filter((x) => x !== c) : h.length >= allSeries.length - 1 ? [] : [...h, c]));
  const summary = ariaLabel ?? `Line chart of ${series.map((s) => {
    const pts = [...s.points].sort((a, b) => ts(a.at) - ts(b.at));
    return pts.length ? `${CATEGORY_META[s.category].label} (from ${pts[0]!.value} to ${pts[pts.length - 1]!.value})` : CATEGORY_META[s.category].label;
  }).join(', ')}, each rated 0 to 10 over time.`;
  const all = allSeries.flatMap((s) => s.points);
  if (!all.length) return <div className="empty" style={{ height }}>No ratings yet</div>;
  // Merge into rows keyed by timestamp.
  const rows = new Map<number, Record<string, number | string>>();
  for (const s of series) for (const p of s.points) {
    const t = ts(p.at);
    const row = rows.get(t) ?? { t };
    row[s.category] = p.value;
    rows.set(t, row);
  }
  const data = [...rows.values()].sort((a, b) => (a.t as number) - (b.t as number));
  return (
    <div>
      <div className="chart-box" role="img" aria-label={summary} style={{ width: '100%', height }}>
        <ResponsiveContainer>
          <LineChart data={data} accessibilityLayer={false} margin={{ top: 12, right: 16, bottom: 4, left: -16 }}>
            <CartesianGrid stroke="var(--grid)" vertical={false} />
            <XAxis dataKey="t" type="number" domain={['dataMin - 259200000', 'dataMax + 259200000']} scale="time" tickFormatter={(v: number) => fmtDate(new Date(v).toISOString())} tick={{ fontSize: 11, fill: 'var(--muted)' }} axisLine={{ stroke: 'var(--axis)' }} tickLine={false} minTickGap={36} />
            <YAxis domain={[0, 10]} ticks={[0, 2, 4, 6, 8, 10]} tick={{ fontSize: 11, fill: 'var(--muted)' }} axisLine={false} tickLine={false} width={44} />
            <Tooltip
              cursor={{ stroke: 'var(--axis)', strokeDasharray: '3 3' }}
              position={{ y: 0 }}
              content={({ active, payload, label }) => {
                if (!active || !payload?.length) return null;
                return (
                  <TipBox>
                    <div style={{ opacity: 0.8, marginBottom: 4 }}>{fmtDate(new Date(label as number).toISOString(), { month: 'short', day: 'numeric', year: 'numeric' })}</div>
                    {payload.map((p) => (
                      <div key={String(p.dataKey)}><span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 4, background: p.color, marginRight: 6 }} />{CATEGORY_META[p.dataKey as RatingCategory].label}: <b>{p.value as number}</b></div>
                    ))}
                  </TipBox>
                );
              }}
            />
            {series.map((s) => (
              <Line key={s.category} type="monotone" dataKey={s.category} stroke={CATEGORY_META[s.category].color} strokeWidth={2} strokeDasharray={DASH[s.category]} dot={{ r: 3, strokeWidth: 0, strokeDasharray: 'none', fill: CATEGORY_META[s.category].color }} connectNulls isAnimationActive={false} activeDot={{ r: 6 }} />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
      <div className="legend legend-toggles" role="group" aria-label="Lines shown" style={{ marginTop: 8 }}>
        {allSeries.map((s) => {
          const on = !hidden.includes(s.category);
          return (
            <button key={s.category} type="button" className="legend-toggle" aria-pressed={on} onClick={() => toggle(s.category)}>
              <svg width="26" height="10" aria-hidden><line x1="1" y1="5" x2="25" y2="5" stroke={CATEGORY_META[s.category].color} strokeWidth="2.5" strokeDasharray={DASH[s.category]} strokeLinecap="round" /></svg>
              {CATEGORY_META[s.category].label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function SourceLegend({ color }: { color: string }) {
  return (
    <div className="legend">
      <span className="legend-item"><span className="legend-swatch" style={{ background: color }} />Coaching session</span>
      <span className="legend-item"><span className="legend-swatch hollow" style={{ color }} />Self check-in</span>
    </div>
  );
}

/** Tiny inline sparkline (no axes) for tables and tiles. */
export function Sparkline({ values, color = 'var(--accent)', width = 80, height = 24, max }: { values: number[]; color?: string; width?: number; height?: number; max?: number }) {
  if (values.length < 2) return <span className="muted tiny">—</span>;
  const hi = max ?? Math.max(...values);
  const lo = max != null ? 0 : Math.min(...values);
  const range = hi - lo || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * (width - 4) + 2},${height - 2 - ((v - lo) / range) * (height - 4)}`);
  return (
    <svg width={width} height={height} aria-hidden style={{ display: 'block' }}>
      <polyline points={pts.join(' ')} fill="none" stroke={color} strokeWidth={1.75} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={pts[pts.length - 1]!.split(',')[0]} cy={pts[pts.length - 1]!.split(',')[1]} r={2.5} fill={color} />
    </svg>
  );
}
