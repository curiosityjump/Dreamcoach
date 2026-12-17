/**
 * Coach dashboard (/coach): the signed-in coach's dreamers at a glance. The
 * director sees the dreamers they coach directly here too.
 *
 * Engagement is phrased as facts (dates, counts) — never as judgments. The server
 * already returns only what staff may see, so nothing here filters or mentions
 * privacy.
 */
import { useEffect, useMemo, useState, type MouseEvent, type ReactNode } from 'react';
import { DummyTag } from '@/features/shared/DummyTag';
import { DataPageSwitch, useDummyData } from '@/features/shared/DummyData';
import { Link, useNavigate } from 'react-router';
import { CARE_CATEGORIES, CATEGORY_META } from '@shared/care';
import type { DreamerEntry, DreamerStatus } from '@shared/types';
import { useCoachDashboard, useStartSession } from '@/api/hooks';
import { errorMessage } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import { sessionPath, staffDreamerPath } from '@/app/routes';
import { useToast } from '@/components/toast';
import { Avatar, Bar, Button, Card, CardHead, CareKey, Chip, EmptyState, LoadingPage, PageHeader, Segmented, Stat } from '@/components/ui';
import { IconArrowRight, IconCheck, IconChevronDown, IconInfo, IconPlay, IconUsers } from '@/components/icons';
import { fmtDate, fmtDateTime, num, pct, plural, relativeTime } from '@/lib/format';
import { announce } from '@/lib/page';
import { textShade } from '@/lib/color';

type SortKey = 'name' | 'lastSession' | 'lastActivity';
type SortDir = 'asc' | 'desc';

// The select offers both directions, so phones (cards, no headers) and keyboards can reverse the order too.
const SORT_OPTIONS: { key: SortKey; dir: SortDir; label: string }[] = [
  { key: 'name', dir: 'asc', label: 'Name · A–Z' },
  { key: 'name', dir: 'desc', label: 'Name · Z–A' },
  { key: 'lastSession', dir: 'desc', label: 'Last session · newest first' },
  { key: 'lastSession', dir: 'asc', label: 'Longest since last session' },
  { key: 'lastActivity', dir: 'desc', label: 'Last self activity · newest first' },
  { key: 'lastActivity', dir: 'asc', label: 'Last self activity · oldest first' },
];
const STATUS_LABEL: Record<DreamerStatus, string | null> = { active: null, paused: 'Paused', completed: 'Completed program', dropped: 'Dropped' };

const time = (iso: string | null | undefined) => (iso ? Date.parse(iso) : 0);

/* ---------- Who to look at first ---------- */

const DAY = 86_400_000;
const SEEN_DAYS = 45;
const QUIET_DAYS = 30;
const daysSince = (iso: string | null | undefined) => (iso ? Math.floor((Date.now() - Date.parse(iso)) / DAY) : null);
const isActive = (e: DreamerEntry) => e.dreamer.status === 'active';
/** Active, and no completed session in the last 45 days (the same window as the "Seen" tile). */
const notSeen = (e: DreamerEntry) => isActive(e) && (daysSince(e.snapshot.lastSession?.occurredAt) ?? Infinity) > SEEN_DAYS;
/** Active, and no shared check-in or reflection of their own in the last 30 days. */
const quiet = (e: DreamerEntry) => isActive(e) && (daysSince(e.snapshot.lastSelfActivity?.at) ?? Infinity) > QUIET_DAYS;
const hasOpen = (e: DreamerEntry) => e.snapshot.openSession != null;

/** The list of dreamers can be narrowed to one of these from the tiles. */
type Focus = 'all' | 'unseen' | 'quiet' | 'open';
const FOCUS_TEST: Record<Focus, (e: DreamerEntry) => boolean> = { all: () => true, unseen: notSeen, quiet, open: hasOpen };
const FOCUS_LABEL: Record<Exclude<Focus, 'all'>, string> = {
  unseen: `no session in the last ${SEEN_DAYS} days`,
  quiet: `no check-in or reflection in the last ${QUIET_DAYS} days`,
  open: 'a session in progress',
};

/** The facts that put a dreamer on the list, worded as facts. */
function attentionReasons(e: DreamerEntry): string[] {
  const out: string[] = [];
  const { openSession, lastSession, lastSelfActivity } = e.snapshot;
  if (openSession) out.push(`Session in progress since ${fmtDate(openSession.occurredAt)}`);
  if (notSeen(e)) out.push(lastSession ? `No session for ${daysSince(lastSession.occurredAt)} days` : 'No session yet');
  if (quiet(e)) out.push(lastSelfActivity ? `No check-in or reflection for ${daysSince(lastSelfActivity.at)} days` : 'No check-in or reflection yet');
  return out;
}

function NeedsAttention({ dreamers }: { dreamers: DreamerEntry[] }) {
  const items = useMemo(() => {
    // Sessions left open first, then whoever has waited longest for a session.
    const rank = (e: DreamerEntry) => (hasOpen(e) ? 0 : notSeen(e) ? 1 : 2);
    return dreamers
      .map((e) => ({ e, reasons: attentionReasons(e) }))
      .filter((x) => x.reasons.length > 0)
      .sort((a, b) => rank(a.e) - rank(b.e) || time(a.e.snapshot.lastSession?.occurredAt) - time(b.e.snapshot.lastSession?.occurredAt));
  }, [dreamers]);
  if (dreamers.length === 0) return null;
  return (
    <Card className="cv-attn" pad="sm" data-testid="needs-attention">
      <CardHead title="Needs attention" sub={items.length ? `A session left open, no session in ${SEEN_DAYS} days, or no check-in in ${QUIET_DAYS}` : undefined} />
      {items.length === 0 ? (
        <p className="cv-attn-none" data-testid="needs-attention-none"><IconCheck /> Everyone has had a session in the last {SEEN_DAYS} days and has checked in or reflected in the last {QUIET_DAYS}.</p>
      ) : (
        <ul className="cv-attn-list">
          {items.map(({ e, reasons }) => (
            <li key={e.dreamer.id} className="cv-attn-item split" data-testid="needs-attention-item">
              <span className="split-text cv-attn-text">
                <span className="cv-attn-name-row"><Link to={staffDreamerPath(e.dreamer.id)} className="cv-attn-name hit">{e.dreamer.name}</Link>{e.dreamer.isDummy && <DummyTag />}</span>
                <span className="cv-attn-why">{reasons.join(' · ')}</span>
              </span>
              <span className="split-actions">
                {e.snapshot.openSession
                  ? <Link to={sessionPath(e.dreamer.id, e.snapshot.openSession.id)} className="btn btn-secondary btn-sm" aria-label={`Continue session with ${e.dreamer.name}`}><IconPlay /> Continue</Link>
                  : <Link to={staffDreamerPath(e.dreamer.id)} className="btn btn-secondary btn-sm" aria-label={`Open ${e.dreamer.name}`}>Open <IconArrowRight /></Link>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** A stat tile that narrows the list of dreamers when it has someone to show; a plain tile otherwise. */
function FocusStat({ label, value, sub, count, cta, focus, current, onFocus }: { label: string; value: ReactNode; sub: string; count: number; cta: string; focus: Focus; current: Focus; onFocus: (f: Focus) => void }) {
  if (count === 0 && current !== focus) return <Stat label={label} value={value} sub={sub} />;
  const on = current === focus;
  return (
    <button type="button" className="stat cv-stat-btn" aria-pressed={on} onClick={() => onFocus(on ? 'all' : focus)} data-testid={`coach-stat-${focus}`}>
      <span className="stat-label">{label}</span>
      <span className="stat-value tnum">{value}</span>
      <span className="stat-sub">{sub}</span>
      <span className="cv-stat-cta">{on ? 'Showing them · show everyone' : cta}</span>
    </button>
  );
}

function sortDreamers(list: DreamerEntry[], key: SortKey, dir: SortDir): DreamerEntry[] {
  const sign = dir === 'asc' ? 1 : -1;
  return [...list].sort((a, b) => {
    let d = 0;
    if (key === 'name') d = a.dreamer.name.localeCompare(b.dreamer.name);
    else if (key === 'lastSession') d = time(a.snapshot.lastSession?.occurredAt) - time(b.snapshot.lastSession?.occurredAt);
    else d = time(a.snapshot.lastSelfActivity?.at) - time(b.snapshot.lastSelfActivity?.at);
    return d * sign || a.dreamer.name.localeCompare(b.dreamer.name);
  });
}

/* ---------- Small cell renderers shared by the table and the cards ---------- */

export function StatusChip({ status }: { status: DreamerStatus }) {
  const label = STATUS_LABEL[status];
  if (!label) return null;
  return <Chip className={status === 'completed' ? 'chip-success' : 'chip-muted'} data-testid="dreamer-status">{label}</Chip>;
}

function LastSessionCell({ entry }: { entry: DreamerEntry }) {
  const last = entry.snapshot.lastSession;
  const open = entry.snapshot.openSession;
  if (!last && !open) return <span className="muted">No sessions yet</span>;
  return (
    <span className="cv-cell-stack">
      {last && (
        <span>
          <span className="cv-strong">Session {last.number}</span> <span className="muted">· {relativeTime(last.occurredAt)}</span>
        </span>
      )}
      {open && <span className="cv-open-note"><Chip className="chip-warning">In progress</Chip><span className="muted tiny">since {fmtDate(open.occurredAt)}</span></span>}
    </span>
  );
}

function LastSelfCell({ entry }: { entry: DreamerEntry }) {
  const last = entry.snapshot.lastSelfActivity;
  if (!last) return <span className="muted">—</span>;
  return (
    <span className="cv-cell-stack">
      <span title={fmtDateTime(last.at)}><span className="cv-strong">{last.kind === 'reflection' ? 'Reflection' : 'Check-in'}</span> <span className="muted">· {relativeTime(last.at)}</span></span>
      {entry.snapshot.selfCheckIns30d > 0 && <span className="muted tiny">{plural(entry.snapshot.selfCheckIns30d, 'check-in')} in 30 days</span>}
    </span>
  );
}

function CareCell({ entry }: { entry: DreamerEntry }) {
  const latest = entry.snapshot.latest;
  const has = CARE_CATEGORIES.some((c) => latest[c] != null);
  if (!has) return <span className="muted">—</span>;
  return (
    <span className="cv-care" title="Average of the four latest CARE ratings, then Contribution · Alignment · Relationships · Energy">
      <span className="cv-care-avg tnum">{num(entry.careAverage)}</span>
      <span className="cv-care-mini" aria-label={CARE_CATEGORIES.map((c) => `${CATEGORY_META[c].label} ${latest[c]?.value ?? 'not rated'}`).join(', ')}>
        {CARE_CATEGORIES.map((c) => (
          <span key={c} className="tnum" style={{ color: textShade(CATEGORY_META[c].color) }} aria-hidden>
            <span className="cv-care-mini-key">{CATEGORY_META[c].short}</span>{latest[c]?.value ?? '–'}
          </span>
        ))}
      </span>
    </span>
  );
}

function DreamsCell({ entry }: { entry: DreamerEntry }) {
  const achieved = entry.snapshot.dreams.filter((d) => d.achievedAt).length;
  return (
    <span className="cv-dreams">
      <span className="cv-dreams-top">
        <span className="tnum cv-strong">{pct(entry.dreamAverage)}</span>
        {achieved > 0 && <span className="cv-achieved tnum">{achieved} achieved</span>}
      </span>
      <Bar value={entry.dreamAverage} label={`Average dream progress ${pct(entry.dreamAverage)}`} />
    </span>
  );
}

/** Open / Start session / Continue session. One instance per dreamer so each has its own mutation. */
function RowActions({ entry, size = 'sm' }: { entry: DreamerEntry; size?: 'sm' | 'md' }) {
  const nav = useNavigate();
  const { toast } = useToast();
  const id = entry.dreamer.id;
  const start = useStartSession(id);
  const open = entry.snapshot.openSession;
  const stop = (e: MouseEvent) => e.stopPropagation();
  const onStart = (e: MouseEvent) => {
    e.stopPropagation();
    start.mutate(undefined, {
      onSuccess: (s) => { toast(`Session ${s.number} started.`); nav(sessionPath(id, s.id)); },
      onError: (err) => toast(errorMessage(err), 'error'),
    });
  };
  return (
    <span className="cv-row-actions" onClick={stop}>
      <Link to={staffDreamerPath(id)} className={size === 'sm' ? 'cv-open-link' : 'btn btn-secondary'} onClick={stop} aria-label={`Open ${entry.dreamer.name}`} data-testid="your-dreamers-open">Open</Link>
      {open ? (
        <Link to={sessionPath(id, open.id)} className={`btn btn-primary${size === 'sm' ? ' btn-sm' : ''}`} onClick={stop} aria-label={`Continue session with ${entry.dreamer.name}`} data-testid="your-dreamers-continue-session"><IconPlay /> Continue session</Link>
      ) : (
        <Button variant="primary" size={size} onClick={onStart} loading={start.isPending} aria-label={`Start session with ${entry.dreamer.name}`} data-testid="your-dreamers-start-session"><IconPlay /> Start session</Button>
      )}
    </span>
  );
}

/* ---------- Table (laptops) ---------- */

function SortHeader({ k, sort, onSort, children, className = '' }: { k: SortKey; sort: { key: SortKey; dir: SortDir }; onSort: (k: SortKey) => void; children: ReactNode; className?: string }) {
  const active = sort.key === k;
  return (
    <th scope="col" className={`sortable ${className}`} aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'} data-testid={`your-dreamers-sort-${k}`}>
      <button type="button" className="cv-th cv-sort-btn" onClick={() => onSort(k)}>
        {children}{active && <IconChevronDown className={`cv-sort-icon${sort.dir === 'asc' ? ' is-asc' : ''}`} />}
      </button>
    </th>
  );
}

function CoachedDreamersTable({ rows, sort, onSort }: { rows: DreamerEntry[]; sort: { key: SortKey; dir: SortDir }; onSort: (k: SortKey) => void }) {
  const nav = useNavigate();
  return (
    <div className="table-wrap cv-table-wrap">
      <table className="table cv-table" data-testid="your-dreamers-table">
        <thead>
          <tr>
            <SortHeader k="name" sort={sort} onSort={onSort}>Dreamer</SortHeader>
            <SortHeader k="lastSession" sort={sort} onSort={onSort}>Last session</SortHeader>
            <SortHeader k="lastActivity" sort={sort} onSort={onSort}>Last self activity</SortHeader>
            <th scope="col">CARE</th>
            <th scope="col">Dreams</th>
            <th scope="col" className="num cv-th-wrap">Active intention items</th>
            <th scope="col"><span className="sr-only">Options</span></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((e) => (
            // The whole row opens the dreamer for a mouse; on the keyboard the row's "Open" link does, so each
            // dreamer is two Tab stops (Open, then the session button), not three.
            <tr
              key={e.dreamer.id}
              className="clickable cv-row"
              onClick={() => nav(staffDreamerPath(e.dreamer.id))}
              data-testid="your-dreamers-row"
              data-dreamer-id={e.dreamer.id}
            >
              <td>
                <span className="cv-person">
                  <Avatar initials={e.dreamer.initials} />
                  <span className="cv-person-text">
                    <span className="cv-person-name">{e.dreamer.name} <StatusChip status={e.dreamer.status} />{e.dreamer.isDummy && <DummyTag />}</span>
                    {e.dreamer.about && <span className="cv-person-about">{e.dreamer.about}</span>}
                  </span>
                </span>
              </td>
              <td><LastSessionCell entry={e} /></td>
              <td><LastSelfCell entry={e} /></td>
              <td><CareCell entry={e} /></td>
              <td className="cv-dreams-cell"><DreamsCell entry={e} /></td>
              <td className="num cv-actions-num">{e.snapshot.activeActions}</td>
              <td className="cv-actions-cell"><RowActions entry={e} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ---------- Cards (phones) ---------- */

function CoachedDreamersCards({ rows }: { rows: DreamerEntry[] }) {
  const nav = useNavigate();
  return (
    <div className="cv-cards" data-testid="your-dreamers-cards">
      {rows.map((e) => (
        <Card key={e.dreamer.id} className="cv-card" pad="sm" data-testid="your-dreamers-card" data-dreamer-id={e.dreamer.id} onClick={() => nav(staffDreamerPath(e.dreamer.id))}>
          <div className="cv-person">
            <Avatar initials={e.dreamer.initials} />
            <span className="cv-person-text grow">
              <span className="cv-person-name">{e.dreamer.name} <StatusChip status={e.dreamer.status} />{e.dreamer.isDummy && <DummyTag />}</span>
              {e.dreamer.about && <span className="cv-person-about">{e.dreamer.about}</span>}
            </span>
            <IconArrowRight className="cv-card-arrow" />
          </div>
          <dl className="cv-card-facts">
            <div><dt>Last session</dt><dd><LastSessionCell entry={e} /></dd></div>
            <div><dt>Last self activity</dt><dd><LastSelfCell entry={e} /></dd></div>
            <div><dt>CARE</dt><dd><CareCell entry={e} /></dd></div>
            <div><dt>Dreams</dt><dd><DreamsCell entry={e} /></dd></div>
            <div><dt>Active intention items</dt><dd className="tnum">{e.snapshot.activeActions}</dd></div>
          </dl>
          <div className="cv-card-foot"><RowActions entry={e} size="md" /></div>
        </Card>
      ))}
    </div>
  );
}

/* ---------- One line per dreamer (phones) ---------- */

function CoachedDreamersCompact({ rows }: { rows: DreamerEntry[] }) {
  return (
    <ul className="cv-rows" data-testid="your-dreamers-compact">
      {rows.map((e) => {
        const { lastSession: last, openSession: open } = e.snapshot;
        const facts = [
          last ? `Session ${last.number} · ${relativeTime(last.occurredAt)}` : 'No sessions yet',
          e.careAverage != null ? `CARE ${num(e.careAverage)}` : null,
          e.dreamAverage != null ? `Dreams ${pct(e.dreamAverage)}` : null,
        ].filter(Boolean).join(' · ');
        return (
          <li key={e.dreamer.id} className="cv-rowc" data-testid="your-dreamers-compact-row" data-dreamer-id={e.dreamer.id}>
            <Link to={staffDreamerPath(e.dreamer.id)} className="cv-rowc-main">
              <Avatar initials={e.dreamer.initials} />
              <span className="cv-rowc-text">
                <span className="cv-rowc-name">{e.dreamer.name} <StatusChip status={e.dreamer.status} />{e.dreamer.isDummy && <DummyTag />}</span>
                <span className="cv-rowc-facts">{facts}</span>
              </span>
              {!open && <IconArrowRight className="cv-card-arrow" />}
            </Link>
            {open && <Link to={sessionPath(e.dreamer.id, open.id)} className="btn btn-primary btn-sm" aria-label={`Continue session with ${e.dreamer.name}`} data-testid="your-dreamers-compact-continue"><IconPlay /> Continue</Link>}
          </li>
        );
      })}
    </ul>
  );
}

type CardView = 'compact' | 'detailed';
const VIEW_KEY = 'dc.yourDreamers.view';
const readView = (): CardView => { try { return window.localStorage.getItem(VIEW_KEY) === 'detailed' ? 'detailed' : 'compact'; } catch { return 'compact'; } };
/** Phones have no sortable headers and one dreamer per screen, so the list opens with whoever has waited longest. */
const initialSort = (): { key: SortKey; dir: SortDir } =>
  typeof window !== 'undefined' && window.matchMedia('(max-width: 760px)').matches ? { key: 'lastSession', dir: 'asc' } : { key: 'name', dir: 'asc' };

/* ---------- Page ---------- */

export function CoachDashboardPage() {
  const { auth } = useAuth();
  const [orgId, setOrgId] = useState<number | null>(null);
  const dash = useCoachDashboard(orgId);
  const [sort, setSort] = useState<{ key: SortKey; dir: SortDir }>(initialSort);
  const [focus, setFocusState] = useState<Focus>('all');
  const [view, setViewState] = useState<CardView>(readView);
  const setView = (v: CardView) => { setViewState(v); try { window.localStorage.setItem(VIEW_KEY, v); } catch { /* private mode: the choice lasts for this visit */ } };
  const isDirector = auth?.user.role === 'director';

  const onSort = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'name' ? 'asc' : 'desc' }));

  // The tiles count real people only unless dummy data is included (#189), as the figures from the server do; the lists
  // they narrow to are the same people. "Everyone" still lists every dreamer, a dummy with its tag.
  const dummyData = useDummyData();
  const includeDummy = dummyData.on;
  const counted = useMemo(() => (dash.data?.dreamers ?? []).filter((e) => includeDummy || !e.dreamer.isDummy), [dash.data, includeDummy]);
  const rows = useMemo(() => (dash.data ? sortDreamers((focus === 'all' ? dash.data.dreamers : counted).filter(FOCUS_TEST[focus]), sort.key, sort.dir) : []), [dash.data, counted, sort, focus]);
  const total = dash.data?.dreamers.length ?? 0;
  const setFocus = (f: Focus) => {
    setFocusState(f);
    const n = (f === 'all' ? dash.data?.dreamers ?? [] : counted).filter(FOCUS_TEST[f]).length;
    announce(f === 'all' ? `Showing all ${plural(total, 'dreamer')}.` : `Showing ${n} of ${plural(total, 'dreamer')}: ${FOCUS_LABEL[f]}.`);
  };
  // A narrowed list that empties (the session was completed, another org was picked) goes back to everyone.
  useEffect(() => { if (focus !== 'all' && dash.data && rows.length === 0) setFocusState('all'); }, [focus, dash.data, rows.length]);

  if (dash.isPending) return <div className="page page-wide"><LoadingPage label="Loading your dreamers…" /></div>;
  if (dash.isError) {
    return (
      <div className="page page-wide">
        <PageHeader eyebrow="Dream Coach" title="My dreamers" />
        <div className="callout callout-muted" role="alert"><IconInfo /><span>{errorMessage(dash.error)}</span></div>
      </div>
    );
  }

  const { stats, dreamers } = dash.data;
  const lead = isDirector
    ? 'The dreamers you coach directly — where each one is, and where to pick up.'
    : 'Where each dreamer is right now, and where to pick up next.';

  return (
    <div className="page page-wide cv-dash">
      <PageHeader eyebrow="Dream Coach" title="My dreamers" lead={lead} />

      {dash.data.orgs.length > 1 && (
        <div className="org-filter" role="group" aria-label="Show one org" data-testid="coach-org-filter" style={{ marginBottom: 16 }}>
          <button type="button" className="chip chip-button" aria-pressed={orgId == null} onClick={() => setOrgId(null)}>All orgs</button>
          {dash.data.orgs.map((o) => (
            <button key={o.id} type="button" className="chip chip-button" aria-pressed={orgId === o.id} onClick={() => setOrgId(o.id)} data-testid="coach-org-chip">{o.name} · {o.dreamers}</button>
          ))}
        </div>
      )}

      <NeedsAttention dreamers={dreamers} />

      {dummyData.available && <div style={{ marginBottom: 12 }}><DataPageSwitch /></div>}
      <div className="stat-row cv-stats" data-testid="coach-stats">
        <Stat label="Dreamers" value={stats.dreamers} sub={stats.dreamers === 0 ? 'no dreamers assigned' : stats.activeDreamers === stats.dreamers ? 'all active' : `${stats.activeDreamers} active`} />
        <Stat label="Sessions, last 30 days" value={stats.sessionsLast30d} sub={`${stats.sessionsThisMonth} so far this month`} />
        <FocusStat label={`Seen in the last ${SEEN_DAYS} days`} value={`${stats.dreamersSeenLast45d} of ${stats.activeDreamers}`} sub="completed a session" count={counted.filter(notSeen).length} cta={`Show the ${counted.filter(notSeen).length} not seen`} focus="unseen" current={focus} onFocus={setFocus} />
        <FocusStat label="Self check-ins" value={stats.selfCheckInsLast30d} sub="last 30 days, across your dreamers" count={counted.filter(quiet).length} cta={`Show the ${counted.filter(quiet).length} with none`} focus="quiet" current={focus} onFocus={setFocus} />
        <FocusStat label="Sessions in progress" value={stats.openSessions} sub={stats.openSessions === 0 ? 'nothing left open' : 'ready to continue'} count={counted.filter(hasOpen).length} cta="Show them" focus="open" current={focus} onFocus={setFocus} />
      </div>

      <Card className="cv-dreamers">
        <CardHead
          title="Your dreamers"
          sub={dreamers.length ? `${plural(dreamers.length, 'dreamer')} · open a dreamer to see their dreams, sessions and history` : undefined}
          actions={dreamers.length > 1 ? (
            <>
              <span className="cv-view-toggle" data-testid="your-dreamers-view">
                <Segmented value={view} onChange={setView} ariaLabel="How much to show for each dreamer" options={[{ value: 'compact', label: 'Compact' }, { value: 'detailed', label: 'Detailed' }]} />
              </span>
              <label className="cv-sort">
                <span className="muted small">Sort by</span>
                <select
                  value={`${sort.key}:${sort.dir}`}
                  onChange={(e) => { const [key, dir] = e.target.value.split(':') as [SortKey, SortDir]; setSort({ key, dir }); }}
                  aria-label="Sort your dreamers"
                  data-testid="your-dreamers-sort-select"
                >
                  {SORT_OPTIONS.map((o) => <option key={`${o.key}:${o.dir}`} value={`${o.key}:${o.dir}`}>{o.label}</option>)}
                </select>
              </label>
            </>
          ) : undefined}
        />
        {focus !== 'all' && (
          <div className="cv-focus-note split" data-testid="your-dreamers-focus">
            <span className="split-text">Showing {rows.length} of {total}: {FOCUS_LABEL[focus]}.</span>
            <span className="split-actions"><Button variant="secondary" size="sm" onClick={() => setFocus('all')} data-testid="your-dreamers-focus-clear">Show everyone</Button></span>
          </div>
        )}
        {dreamers.length === 0 ? (
          <EmptyState icon={<IconUsers />} title="No dreamers yet" >
            {auth?.user.role === 'director'
              ? 'Assign yourself a dreamer from All dreamers and they will appear here, ready for a session.'
              : 'When the Director assigns dreamers to you, they will appear here with their dreams, sessions and recent activity.'}
          </EmptyState>
        ) : (
          <div className={`cv-list cv-list-${view}`}>
            <CoachedDreamersTable rows={rows} sort={sort} onSort={onSort} />
            {view === 'compact' ? <CoachedDreamersCompact rows={rows} /> : <CoachedDreamersCards rows={rows} />}
            <CareKey className="cv-care-key" />
          </div>
        )}
      </Card>
    </div>
  );
}
