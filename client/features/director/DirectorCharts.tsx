/**
 * Month-by-month trend charts for the director pages (team-wide and per coach).
 *
 * One y-axis per chart; thin marks; solid hairline grid; a legend above the plot
 * whenever there are two or more series; every month has its tick; the tooltip
 * (hover, tap or arrow keys) sits at the top of the plot, clear of a finger and
 * the bottom bar. CARE lines end in their letter and use CATEGORY_META colors;
 * coaching sessions / self check-ins use the same accent / gold pairing as the
 * SourceChip so the two sources read the same everywhere in the app.
 */
import type { ReactNode } from 'react';
import { DummyDataMark } from '@/features/shared/DummyData';
import { Bar, BarChart, CartesianGrid, LabelList, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { CARE_CATEGORIES, CATEGORY_META, type CareCategory } from '@shared/care';
import type { MonthPoint } from '@shared/types';
import { Card, EmptyState } from '@/components/ui';
import { IconChart, IconUsers } from '@/components/icons';
import { num, pct, plural } from '@/lib/format';
import { textShade } from '@/lib/color';
import { useTouch } from '@/features/dreamer/CareShared';

const SESSION_COLOR = 'var(--accent)';
const SELF_COLOR = 'var(--gold)';
const CREATED_COLOR = 'var(--muted-2)';
const COMPLETED_COLOR = 'var(--accent)';
const DREAM_COLOR = 'var(--gold)';

const TICK = { fontSize: 11, fill: 'var(--muted)' } as const;
const AXIS_LINE = { stroke: 'var(--axis)' } as const;

interface Row {
  key: string;
  label: string;
  /** The month alone ("Apr"), for the axis; `year` is drawn under it where a year begins. */
  short: string;
  year: string | null;
  full: string;
  sessions: number;
  selfCheckIns: number;
  actionsCreated: number;
  actionsCompleted: number;
  dreamProgress: number | null;
  careAverage: number | null;
  contribution: number | null;
  alignment: number | null;
  relationships: number | null;
  energy: number | null;
  current: boolean;
  /** Dreamers in this group who joined the program this month (not counted in the first month). */
  joined: number;
}

function monthDate(key: string): Date {
  return new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, 1);
}

/** The month under way, in UTC like the server's monthly buckets, so the flagged bar is the one still filling up. */
function currentMonthKey(): string {
  const d = new Date();
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** Rows for Recharts: short month labels, with the year added only when the series spans more than one. */
export function monthRows(months: MonthPoint[]): Row[] {
  const years = new Set(months.map((m) => m.month.slice(0, 4)));
  const now = currentMonthKey();
  return months.map((m, i) => {
    const d = monthDate(m.month);
    return {
      key: m.month,
      label: d.toLocaleDateString('en-US', years.size > 1 ? { month: 'short', year: '2-digit' } : { month: 'short' }).replace(' ', ' ’'),
      short: d.toLocaleDateString('en-US', { month: 'short' }),
      year: years.size > 1 && (i === 0 || d.getMonth() === 0) ? String(d.getFullYear()) : null,
      full: m.label,
      sessions: m.sessions,
      selfCheckIns: m.selfCheckIns,
      actionsCreated: m.actionsCreated,
      actionsCompleted: m.actionsCompleted,
      dreamProgress: m.dreamProgress,
      careAverage: m.careAverage,
      contribution: m.care.contribution ?? null,
      alignment: m.care.alignment ?? null,
      relationships: m.care.relationships ?? null,
      energy: m.care.energy ?? null,
      current: m.month === now,
      joined: i > 0 ? Math.max(0, m.activeDreamers - months[i - 1]!.activeDreamers) : 0,
    };
  });
}

function TipBox({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <div className="chart-tip">
      <div style={{ opacity: 0.8, marginBottom: 4 }}>{title}</div>
      {children}
    </div>
  );
}

function TipRow({ color, label, value, hollow }: { color: string; label: string; value: ReactNode; hollow?: boolean }) {
  return (
    <div className="dir-tip-row">
      <span className="dir-tip-swatch" style={hollow ? { border: `2px solid ${color}` } : { background: color }} />
      <span>{label}</span>
      <b className="tnum">{value}</b>
    </div>
  );
}

function Legend({ items, note }: { items: { color: string; label: string; hollow?: boolean; value?: ReactNode; mark?: string }[]; note?: string }) {
  return (
    <div className="legend dir-legend">
      {items.map((i) => (
        <span key={i.label} className="legend-item">
          {i.mark
            ? <span className="dir-legend-mark" style={{ color: textShade(i.color), borderColor: i.color }} aria-hidden>{i.mark}</span>
            : <span className={`legend-swatch${i.hollow ? ' hollow' : ''}`} style={i.hollow ? { color: i.color } : { background: i.color }} />}
          {i.label}
          {i.value != null && <b className="tnum">{i.value}</b>}
        </span>
      ))}
      {note && <span className="dir-legend-note">{note}</span>}
    </div>
  );
}

/* Every month gets a tick, evenly spaced: the month alone, with the year under the first month and each January. */
function MonthTick({ x, y, payload, rows }: { x?: number | string; y?: number | string; payload?: { value?: string }; rows: Row[] }) {
  const r = rows.find((row) => row.label === payload?.value);
  if (!r || x == null || y == null) return null;
  return (
    <text x={Number(x)} y={Number(y) + 10} textAnchor="middle" fontSize={11} fill="var(--muted)" fontFamily="var(--font-body)">
      <tspan x={Number(x)}>{r.short}</tspan>
      {r.year && <tspan x={Number(x)} dy={12}>{r.year}</tspan>}
    </text>
  );
}
const xAxisProps = (rows: Row[]) => ({
  dataKey: 'label',
  axisLine: AXIS_LINE,
  tickLine: false,
  // Up to a year of months fits on a phone with every tick drawn; a longer run lets the chart thin them out.
  interval: rows.length <= 12 ? 0 : ('preserveStartEnd' as const),
  minTickGap: 4,
  height: rows.some((r) => r.year) ? 38 : 26,
  tick: (p: object) => <MonthTick {...(p as { x?: number; y?: number; payload?: { value?: string } })} rows={rows} />,
});

/** Under a chart: how to read exact figures, worded for the device. */
function ReadHint() {
  const touch = useTouch();
  return <p className="dir-chart-note" data-testid="director-chart-hint">{touch ? 'Tap' : 'Point at'} a month for exact figures.</p>;
}

const lastOf = (rows: Row[], has: (r: Row) => boolean) => [...rows].reverse().find(has) ?? null;

/** Card wrapper: title, one-line definition, the chart, and a note when the current month is still in progress. */
export function TrendCard({ title, definition, rows, children, testId, legend }: { title: string; definition: string; rows: Row[]; children: ReactNode; testId: string; legend?: ReactNode }) {
  const inProgress = rows.some((r) => r.current);
  return (
    <Card className="dir-trend-card" data-testid={testId}>
      <div className="dir-trend-head">
        <h3>{title} <DummyDataMark /></h3>
        <p className="dir-chart-def">{definition}{inProgress ? ' The current month is still in progress.' : ''}</p>
      </div>
      {children}
      {legend}
    </Card>
  );
}

/** Month title for a tooltip, noting a month that is still under way. */
const tipTitle = (r: Row, what?: string) => [r.full, r.current ? 'in progress' : null, what].filter(Boolean).join(' · ');

/* The CARE and dream-progress lines average whoever had a session that month, so a dreamer joining
   with low starting values can pull a month down although nobody went backwards. Those months are
   marked with a dashed line and explained in the tooltip. */
function joinLines(rows: Row[]) {
  return rows.filter((r) => r.joined > 0).map((r) => (
    <ReferenceLine key={r.key} x={r.label} stroke="var(--axis)" strokeDasharray="3 3" label={{ value: `+${r.joined} joined`, position: 'insideTopLeft', fontSize: 10.5, fill: 'var(--muted)' }} />
  ));
}

function JoinTip({ r }: { r: Row }) {
  if (!r.joined) return null;
  return <div className="dir-tip-foot">{plural(r.joined, 'dreamer')} joined this month; new starting points can lower the average.</div>;
}

function JoinNote({ rows }: { rows: Row[] }) {
  if (!rows.some((r) => r.joined > 0)) return null;
  return <p className="dir-chart-note">A dashed line marks a month when dreamers joined: their starting points can lower the average without anyone going backwards.</p>;
}

function NoMonths() {
  return (
    <EmptyState icon={<IconChart />} title="No months to show yet">
      Trends appear once the program has recorded its first month of sessions.
    </EmptyState>
  );
}

/** A trend for a coach's dreamers when the coach has nobody assigned today: the months exist, but there is no one to follow. */
function NoDreamersYet({ who }: { who: string }) {
  return (
    <EmptyState icon={<IconUsers />} title={`No dreamers assigned to ${who} right now`}>
      This chart follows the dreamers assigned to {who} today.
    </EmptyState>
  );
}

const CHART_H = 200;

/* ---------- (a) Sessions & self check-ins per month ---------- */

export function SessionsChart({ rows }: { rows: Row[] }) {
  if (!rows.length) return <NoMonths />;
  if (!rows.some((r) => r.sessions > 0 || r.selfCheckIns > 0)) {
    return <EmptyState icon={<IconChart />} title="No sessions or check-ins yet">Bars appear once coaching sessions are completed or self check-ins come in.</EmptyState>;
  }
  const last = rows[rows.length - 1]!;
  return (
    <>
      <Legend items={[{ color: SESSION_COLOR, label: 'Coaching sessions' }, { color: SELF_COLOR, label: 'Self check-ins' }]} />
      <div className="dir-chart" role="group" aria-label={`Bar chart, ${rows[0]!.full} to ${last.full}. ${last.full}${last.current ? ' so far' : ''}: ${plural(last.sessions, 'coaching session')}, ${plural(last.selfCheckIns, 'self check-in')}.`} style={{ height: CHART_H }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: -18 }} barGap={2} barCategoryGap="28%">
            <CartesianGrid stroke="var(--grid)" vertical={false} />
            <XAxis {...xAxisProps(rows)} />
            <YAxis allowDecimals={false} tick={TICK} axisLine={false} tickLine={false} width={40} />
            <Tooltip
              position={{ y: 0 }}
              cursor={{ fill: 'var(--surface-3)', opacity: 0.7 }}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const r = payload[0]!.payload as Row;
                return (
                  <TipBox title={tipTitle(r)}>
                    <TipRow color={SESSION_COLOR} label="Coaching sessions" value={r.sessions} />
                    <TipRow color={SELF_COLOR} label="Self check-ins" value={r.selfCheckIns} />
                  </TipBox>
                );
              }}
            />
            <Bar dataKey="sessions" name="Coaching sessions" fill={SESSION_COLOR} radius={[4, 4, 0, 0]} maxBarSize={18} isAnimationActive={false} />
            <Bar dataKey="selfCheckIns" name="Self check-ins" fill={SELF_COLOR} radius={[4, 4, 0, 0]} maxBarSize={18} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <ReadHint />
    </>
  );
}

/* ---------- (b) Average CARE per month, four lines ---------- */

export function CareLinesChart({ rows, height = CHART_H + 20 }: { rows: Row[]; height?: number }) {
  if (!rows.length) return <NoMonths />;
  const any = rows.some((r) => CARE_CATEGORIES.some((c) => r[c] != null));
  if (!any) return <EmptyState icon={<IconChart />} title="No session ratings yet">CARE trends appear once coaching sessions record ratings.</EmptyState>;
  // Each line is named twice without relying on colour: in the legend above (with its latest value) and by
  // its letter at the line's end. Letters of lines that end close together are nudged apart.
  const axis = xAxisProps(rows);
  const latest = lastOf(rows, (r) => CARE_CATEGORIES.some((c) => r[c] != null))!;
  const pxPerPoint = (height - 8 - axis.height) / 10;
  // Where each line ends (a line can stop a month early), and how far to nudge its letter.
  const endOf = new Map<CareCategory, number>();
  for (const c of CARE_CATEGORIES) rows.forEach((r, i) => { if (r[c] != null) endOf.set(c, i); });
  const nudge = new Map<CareCategory, number>();
  for (const end of new Set(endOf.values())) {
    let prevY = -Infinity;
    for (const c of CARE_CATEGORIES.filter((k) => endOf.get(k) === end).sort((x, y) => rows[end]![y]! - rows[end]![x]!)) {
      const y = -rows[end]![c]! * pxPerPoint;
      const placed = Math.max(y, prevY + 12);
      nudge.set(c, placed - y);
      prevY = placed;
    }
  }
  const said = CARE_CATEGORIES.map((c) => `${CATEGORY_META[c].label} ${latest[c] == null ? 'not rated' : num(latest[c])}`).join(', ');
  return (
    <>
      <Legend
        note={`Latest month with session ratings: ${latest.full}${latest.current ? ', so far' : ''}`}
        items={CARE_CATEGORIES.map((c) => ({ color: CATEGORY_META[c].color, label: CATEGORY_META[c].label, mark: CATEGORY_META[c].short, value: latest[c] == null ? '—' : num(latest[c]) }))}
      />
      <div className="dir-chart" role="group" aria-label={`Line chart of session ratings by month, ${rows[0]!.full} to ${rows[rows.length - 1]!.full}. ${latest.full}: ${said}.`} style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={rows} margin={{ top: 8, right: 26, bottom: 0, left: -18 }}>
            <CartesianGrid stroke="var(--grid)" vertical={false} />
            <XAxis {...axis} />
            <YAxis domain={[0, 10]} ticks={[0, 2, 4, 6, 8, 10]} tick={TICK} axisLine={false} tickLine={false} width={40} />
            <Tooltip
              position={{ y: 0 }}
              cursor={{ stroke: 'var(--axis)' }}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const r = payload[0]!.payload as Row;
                return (
                  <TipBox title={tipTitle(r, 'session ratings')}>
                    {/* One short row (the letters are spelled out in the legend above), so the box stays small
                        enough to sit above the plot without hiding it. */}
                    <div className="dir-tip-inline">
                      {CARE_CATEGORIES.map((c) => (
                        <span key={c}><span className="dir-tip-swatch" style={{ background: CATEGORY_META[c].color }} />{CATEGORY_META[c].short} <b className="tnum">{r[c] == null ? '—' : num(r[c])}</b></span>
                      ))}
                      <span>Average <b className="tnum">{r.careAverage == null ? '—' : num(r.careAverage)}</b></span>
                    </div>
                    <JoinTip r={r} />
                  </TipBox>
                );
              }}
            />
            {joinLines(rows)}
            {CARE_CATEGORIES.map((c: CareCategory) => (
              <Line key={c} type="monotone" dataKey={c} name={CATEGORY_META[c].label} stroke={CATEGORY_META[c].color} strokeWidth={2} dot={{ r: 4, strokeWidth: 2, stroke: 'var(--surface)', fill: CATEGORY_META[c].color }} activeDot={{ r: 6, strokeWidth: 2, stroke: 'var(--surface)' }} connectNulls isAnimationActive={false}>
                <LabelList
                  dataKey={c}
                  content={(p) => {
                    const { x, y, index } = p as { x?: number | string; y?: number | string; index?: number };
                    if (index !== endOf.get(c) || x == null || y == null) return null;
                    return <text x={Number(x) + 9} y={Number(y) + 4 + (nudge.get(c) ?? 0)} fontSize={12} fontWeight={700} fill={textShade(CATEGORY_META[c].color)} fontFamily="var(--font-body)" aria-hidden>{CATEGORY_META[c].short}</text>;
                  }}
                />
              </Line>
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
      <ReadHint />
      <JoinNote rows={rows} />
    </>
  );
}

/* ---------- (c) Average dream progress per month ---------- */

function EndLabel({ x, y, value, index, lastIndex }: { x?: number | string; y?: number | string; value?: unknown; index?: number; lastIndex: number }) {
  if (index !== lastIndex || value == null || x == null || y == null) return null;
  return (
    <text x={Number(x)} y={Number(y) - 10} textAnchor="middle" fontSize={11.5} fontWeight={600} fill="var(--ink-2)" fontFamily="var(--font-body)">
      {pct(Number(value))}
    </text>
  );
}

export function DreamProgressChart({ rows }: { rows: Row[] }) {
  if (!rows.length) return <NoMonths />;
  if (!rows.some((r) => r.dreamProgress != null)) return <EmptyState icon={<IconChart />} title="No dream progress recorded yet">This line appears once coaching sessions record dream progress.</EmptyState>;
  const lastIndex = rows.reduce((last, r, i) => (r.dreamProgress != null ? i : last), -1);
  return (
    <>
      <div className="dir-chart" role="group" aria-label={`Line chart of average dream progress recorded in sessions, by month. ${rows[lastIndex]!.full}: ${pct(rows[lastIndex]!.dreamProgress)}.`} style={{ height: CHART_H }}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={rows} margin={{ top: 16, right: 20, bottom: 0, left: -12 }}>
            <CartesianGrid stroke="var(--grid)" vertical={false} />
            <XAxis {...xAxisProps(rows)} />
            <YAxis domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tickFormatter={(v: number) => `${v}%`} tick={TICK} axisLine={false} tickLine={false} width={44} />
            <Tooltip
              position={{ y: 0 }}
              cursor={{ stroke: 'var(--axis)' }}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const r = payload[0]!.payload as Row;
                return (
                  <TipBox title={tipTitle(r, 'session entries')}>
                    <TipRow color={DREAM_COLOR} label="Average dream progress" value={r.dreamProgress == null ? '—' : pct(r.dreamProgress)} />
                    <JoinTip r={r} />
                  </TipBox>
                );
              }}
            />
            {joinLines(rows)}
            <Line type="monotone" dataKey="dreamProgress" name="Average dream progress" stroke={DREAM_COLOR} strokeWidth={2} dot={{ r: 4, strokeWidth: 2, stroke: 'var(--surface)', fill: DREAM_COLOR }} activeDot={{ r: 6, strokeWidth: 2, stroke: 'var(--surface)' }} connectNulls isAnimationActive={false}>
              <LabelList dataKey="dreamProgress" content={(p) => <EndLabel {...(p as { x?: number | string; y?: number | string; value?: unknown; index?: number })} lastIndex={lastIndex} />} />
            </Line>
          </LineChart>
        </ResponsiveContainer>
      </div>
      <ReadHint />
      <JoinNote rows={rows} />
    </>
  );
}

/* ---------- (d) Actions created vs completed per month ---------- */

export function ActionsChart({ rows }: { rows: Row[] }) {
  if (!rows.length) return <NoMonths />;
  if (!rows.some((r) => r.actionsCreated > 0 || r.actionsCompleted > 0)) {
    return <EmptyState icon={<IconChart />} title="No intention items yet">Bars appear as intention items are named and marked done.</EmptyState>;
  }
  const last = rows[rows.length - 1]!;
  return (
    <>
      <Legend items={[{ color: CREATED_COLOR, label: 'Intention items named' }, { color: COMPLETED_COLOR, label: 'Intention items done' }]} />
      <div className="dir-chart" role="group" aria-label={`Bar chart, ${rows[0]!.full} to ${last.full}. ${last.full}${last.current ? ' so far' : ''}: ${plural(last.actionsCreated, 'intention item')} named, ${last.actionsCompleted} done.`} style={{ height: CHART_H }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: -18 }} barGap={2} barCategoryGap="28%">
            <CartesianGrid stroke="var(--grid)" vertical={false} />
            <XAxis {...xAxisProps(rows)} />
            <YAxis allowDecimals={false} tick={TICK} axisLine={false} tickLine={false} width={40} />
            <Tooltip
              position={{ y: 0 }}
              cursor={{ fill: 'var(--surface-3)', opacity: 0.7 }}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const r = payload[0]!.payload as Row;
                return (
                  <TipBox title={tipTitle(r)}>
                    <TipRow color={CREATED_COLOR} label="Intention items named" value={r.actionsCreated} />
                    <TipRow color={COMPLETED_COLOR} label="Intention items done" value={r.actionsCompleted} />
                  </TipBox>
                );
              }}
            />
            <Bar dataKey="actionsCreated" name="Created" fill={CREATED_COLOR} radius={[4, 4, 0, 0]} maxBarSize={18} isAnimationActive={false} />
            <Bar dataKey="actionsCompleted" name="Completed" fill={COMPLETED_COLOR} radius={[4, 4, 0, 0]} maxBarSize={18} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <ReadHint />
    </>
  );
}

/* The lines count session entries only, which is why their last point can differ from the tiles above them. */
export const CARE_DEF = 'Ratings recorded in coaching sessions, averaged per area each month. Self check-ins are not included.';
export const DREAMS_DEF = 'Dream progress recorded in coaching sessions, averaged each month. Self check-ins are not included.';

/* ---------- All four together (coach page) ---------- */

/**
 * `sessionsBy` names the coach on a coach's page: their bars are the sessions they ran, the rest follows their dreamers.
 * With `coachedCount` 0 those other cards say nobody is assigned rather than that nothing was recorded.
 */
export function DirectorTrendGrid({ months, scope, sessionsBy, coachedCount, testPrefix }: { months: MonthPoint[]; scope: string; sessionsBy?: string; coachedCount?: number; testPrefix: string }) {
  const rows = monthRows(months);
  const noCoachedDreamers = scope !== 'team' && coachedCount === 0 ? <NoDreamersYet who={sessionsBy ?? 'this coach'} /> : null;
  const sessionsDefinition = scope === 'team'
    ? 'Completed coaching sessions and self check-ins recorded each month across the team.'
    : `Completed coaching sessions ${sessionsBy ?? 'this coach'} ran, and self check-ins by dreamers assigned to them, each month.`;
  return (
    <div className="grid grid-2 dir-trend-grid">
      <TrendCard title="Sessions & self check-ins" definition={sessionsDefinition} rows={rows} testId={`${testPrefix}-chart-sessions`}>
        <SessionsChart rows={rows} />
      </TrendCard>
      <TrendCard title="CARE ratings by month" definition={CARE_DEF} rows={rows} testId={`${testPrefix}-chart-care`}>
        {noCoachedDreamers ?? <CareLinesChart rows={rows} />}
      </TrendCard>
      <TrendCard title="Dream progress by month" definition={DREAMS_DEF} rows={rows} testId={`${testPrefix}-chart-dreams`}>
        {noCoachedDreamers ?? <DreamProgressChart rows={rows} />}
      </TrendCard>
      <TrendCard title="Intention items named vs done" definition="Intention items named and marked done each month." rows={rows} testId={`${testPrefix}-chart-actions`}>
        {noCoachedDreamers ?? <ActionsChart rows={rows} />}
      </TrendCard>
    </div>
  );
}

export type { Row as MonthRow };
