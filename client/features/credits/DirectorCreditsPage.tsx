/**
 * Dream Credits for the Director (/director/credits): three tabs, kept in the URL (?tab=).
 * - Requests: the queue of withdrawal requests first (Approve, or Return with a note), then the decided ones.
 * - People: everyone with a program history or credit record, with balances, filters and a CSV.
 * - Turn on: choose a program, pick people by org, group or by name (an org or group expands into a checklist
 *   with everyone ticked, so anyone who shouldn't have credits can be unticked), then the month to count from.
 *   It is a snapshot of the people ticked, never a live rule: residents share orgs with staff.
 * Nothing here is shown to coaches; the server answers 403 outside the Director view.
 */
import { useEffect, useMemo, useState } from 'react';
import { DummyTag } from '@/features/shared/DummyTag';
import { DataPageSwitch } from '@/features/shared/DummyData';
import { Link, useSearchParams } from 'react-router';
import { Button, Card, CardHead, Chip, EmptyState, Field, LoadingPage, PageHeader, Segmented, TextInput } from '@/components/ui';
import { IconCalendar, IconCheck, IconClipboard, IconCoin, IconInfo, IconSearch, IconUsers } from '@/components/icons';
import { useToast } from '@/components/toast';
import { errorMessage } from '@/api/client';
import { useCreditCandidates, useCreditOverview, useCreditRequests, useTurnCreditsOn } from '@/api/creditHooks';
import { csvFileName, downloadCsv, toCsv } from '@/lib/csv';
import { plural } from '@/lib/format';
import { DROP_REASON_LABEL, MONTH_STATE_LABEL, type CreditRequestStatus } from '@shared/credits';
import type { BulkCreditResult, CreditPersonRow, CreditProgram } from '@shared/creditTypes';
import { fmtLongDay } from '@shared/zone';
import { CreditsOnChip, MonthStateChip, RequestItem, n, shortMonth, thisMonthEt } from './creditUi';

type Tab = 'requests' | 'people' | 'turn-on';
const TABS: { key: Tab; label: string }[] = [{ key: 'requests', label: 'Requests' }, { key: 'people', label: 'People' }, { key: 'turn-on', label: 'Turn on' }];

function ErrorCallout({ error, retry }: { error: unknown; retry?: () => void }) {
  return (
    <div className="callout callout-muted" role="alert">
      <IconInfo /><span className="grow">{errorMessage(error)}</span>
      {retry && <Button variant="secondary" size="sm" onClick={retry}>Try again</Button>}
    </div>
  );
}

/* ---------- Requests ---------- */

type RequestFilter = 'requested' | 'all' | Exclude<CreditRequestStatus, 'requested'>;
const REQUEST_FILTERS: { value: RequestFilter; label: string }[] = [
  { value: 'requested', label: 'Waiting' }, { value: 'all', label: 'All' }, { value: 'approved', label: 'Approved' }, { value: 'returned', label: 'Returned' }, { value: 'cancelled', label: 'Cancelled' },
];

function RequestsTab() {
  const [filter, setFilter] = useState<RequestFilter>('requested');
  const q = useCreditRequests(filter);
  const rows = q.data ?? [];
  return (
    <section aria-label="Withdrawal requests" data-testid="cr-requests-tab">
      <div className="cr-toolbar">
        <Segmented value={filter} onChange={setFilter} options={REQUEST_FILTERS} ariaLabel="Show requests" />
      </div>
      {q.isPending ? <LoadingPage label="Loading requests…" /> : q.isError ? <ErrorCallout error={q.error} retry={() => void q.refetch()} /> : rows.length === 0 ? (
        <Card><EmptyState icon={<IconClipboard />} title={filter === 'requested' ? 'Nothing waiting for you' : 'No requests here yet'}>
          {filter === 'requested' ? 'When a dreamer asks to withdraw credits, the request appears here for you to approve or return.' : 'Requests appear here as dreamers send them.'}
        </EmptyState></Card>
      ) : (
        <Card pad={false}>
          <ul className="cr-requests" data-testid="cr-requests">{rows.map((r) => <RequestItem key={r.id} r={r} />)}</ul>
        </Card>
      )}
      <p className="muted small cr-foot">Approving tells the dreamer it’s approved. HR pays it through payroll, outside the app. A returned request frees its credits again.</p>
    </section>
  );
}

/* ---------- People ---------- */

type PeopleFilter = 'all' | 'on' | 'off' | 'dropped';
const PEOPLE_FILTERS: { value: PeopleFilter; label: string }[] = [{ value: 'on', label: 'Credits on' }, { value: 'off', label: 'Off' }, { value: 'dropped', label: 'Dropped' }, { value: 'all', label: 'All' }];
const matches = (p: CreditPersonRow, f: PeopleFilter) => f === 'all' || (f === 'on' ? p.creditsOn : f === 'off' ? !p.creditsOn : p.dropped);

function surveyFlag(p: CreditPersonRow) {
  return p.surveysOutstanding.length ? p.surveysOutstanding.join(', ') : '';
}
function thisMonthText(p: CreditPersonRow) {
  if (!p.thisMonth) return '';
  const c = p.thisMonth.checks;
  if (p.thisMonth.state !== 'in_progress') return MONTH_STATE_LABEL[p.thisMonth.state].director;
  return `1:1 ${c.oneOnOnes ? '✓' : '·'}  Event ${c.events ? '✓' : '·'}  Surveys ${c.outstandingSurveys.length ? '·' : '✓'}`;
}

function ThisMonthCell({ p }: { p: CreditPersonRow }) {
  if (!p.thisMonth) return <span className="muted">—</span>;
  if (p.thisMonth.state !== 'in_progress') return <MonthStateChip state={p.thisMonth.state} />;
  const c = p.thisMonth.checks;
  const item = (ok: boolean, label: string) => <span className={`cr-tick${ok ? ' is-done' : ''}`}><span aria-hidden>{ok ? '✓' : '·'}</span> {label}<span className="sr-only">{ok ? ' done' : ' not yet'}</span></span>;
  return <span className="cr-ticks">{item(c.oneOnOnes > 0, '1:1')}{item(c.events > 0, 'Event')}{item(!c.outstandingSurveys.length, 'Surveys')}</span>;
}

function PeopleTab({ people }: { people: CreditPersonRow[] }) {
  const [filter, setFilter] = useState<PeopleFilter>('on');
  const [q, setQ] = useState('');
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return people.filter((p) => matches(p, filter) && (!s || p.name.toLowerCase().includes(s) || p.email.toLowerCase().includes(s) || (p.program?.name ?? '').toLowerCase().includes(s)));
  }, [people, filter, q]);
  const csv = () => {
    const cols = ['Name', 'Email', 'Program', 'Status', 'Credits', 'Available', 'Coming later', 'Held', 'Used', 'Earned', 'Expired', 'Forfeited', 'Earliest expiry', 'This month', 'Survey outstanding', 'Drop reason'];
    const data = rows.map((p) => [p.name, p.email, p.program?.name ?? '', p.dropped ? 'Dropped' : p.enrollmentStatus ?? '', p.creditsOn ? 'On' : 'Off', p.available, p.comingLater, p.held, p.used, p.earned, p.expired, p.forfeited, p.expiresOn ?? '', thisMonthText(p), surveyFlag(p), p.dropReason ? DROP_REASON_LABEL[p.dropReason] : '']);
    downloadCsv(csvFileName(`dream-credits-${filter}-${thisMonthEt()}`), toCsv(cols, data));
  };
  return (
    <section aria-label="People and balances" data-testid="cr-people-tab">
      <div className="cr-toolbar">
        <Segmented value={filter} onChange={setFilter} options={PEOPLE_FILTERS.map((f) => ({ value: f.value, label: <>{f.label} <span className="cr-count">{people.filter((p) => matches(p, f.value)).length}</span></> }))} ariaLabel="Show people" />
        <label className="dir-search cr-search">
          <IconSearch />
          <TextInput type="search" placeholder="Search by name or program" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search people" data-testid="cr-people-search" />
        </label>
        <Button variant="secondary" size="sm" onClick={csv} disabled={!rows.length} data-testid="cr-people-csv">Download CSV</Button>
      </div>
      <Card pad={false}>
        {rows.length === 0 ? (
          <EmptyState icon={<IconUsers />} title={people.length ? 'Nobody matches' : 'Nobody has Dream Credits yet'}>
            {people.length ? 'Try another filter or search.' : 'Use Turn on to choose who earns credits.'}
          </EmptyState>
        ) : (
          <div className="table-wrap">
            <table className="table table-stack cr-people-table" data-testid="cr-people-table">
              <thead>
                <tr>
                  <th scope="col">Name</th><th scope="col">Program</th><th scope="col">Credits</th>
                  <th scope="col" className="num">Available</th><th scope="col" className="num">Coming</th><th scope="col" className="num">Held</th><th scope="col" className="num">Used</th>
                  <th scope="col">Expires</th><th scope="col">This month</th><th scope="col">Survey</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.userId} data-testid="cr-person-row" data-user-id={p.userId}>
                    <td className="stack-title"><Link to={`/director/credits/${p.userId}`} className="cr-person-link" data-testid="cr-person-link">{p.name}</Link>{p.isDummy && <> <DummyTag /></>}{p.pendingRequests > 0 && <Chip className="chip-gold cr-mini">{p.pendingRequests} waiting</Chip>}</td>
                    <td data-label="Program">{p.program?.name ?? '—'}</td>
                    <td data-label="Credits"><span className="cr-chips"><CreditsOnChip on={p.creditsOn} everOn={p.everOn} />{p.dropped && <Chip className="chip-muted" title={p.dropReason ? DROP_REASON_LABEL[p.dropReason] : undefined} data-testid="cr-dropped-chip">Dropped</Chip>}</span></td>
                    <td data-label="Available" className="num tnum cr-strong">{n(p.available)}</td>
                    <td data-label="Coming" className={`num tnum${p.comingLater ? '' : ' cr-zero'}`}>{n(p.comingLater)}</td>
                    <td data-label="Held" className={`num tnum${p.held ? '' : ' cr-zero'}`}>{n(p.held)}</td>
                    <td data-label="Used" className={`num tnum${p.used ? '' : ' cr-zero'}`}>{n(p.used)}</td>
                    <td data-label="Expires">{p.expiresOn ? <span className="cr-expires"><span className={p.expiryLevel !== 'none' ? 'cr-expiry-flag' : undefined}>{fmtLongDay(p.expiresOn)}</span>{p.expiryLevel !== 'none' && <Chip className="chip-gold" data-testid="cr-expiry-chip">{p.expiryLevel === 'urgent' ? 'Expiring soon' : 'Coming up'}</Chip>}</span> : '—'}</td>
                    <td data-label="This month"><ThisMonthCell p={p} /></td>
                    <td data-label="Survey" className={p.surveysOutstanding.length ? undefined : 'cr-zero'}>{p.surveysOutstanding.length ? <Chip className="chip-warning" data-testid="cr-survey-flag">{p.surveysOutstanding.join(', ')}</Chip> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <p className="muted small cr-foot">Available is usable now. Coming is earned but usable from a later month. Held is in a request waiting for you. “Expires” is the earliest date any of their unused credits expire (end of day, Eastern).</p>
    </section>
  );
}

/* ---------- Turn on ---------- */

type PickBy = 'org' | 'group' | 'people';

/** The program running now, else the next to start, else the latest. */
function defaultProgram(programs: CreditProgram[]): CreditProgram | undefined {
  const cur = thisMonthEt();
  return programs.find((p) => p.months.includes(cur)) ?? [...programs].filter((p) => p.startMonth > cur).sort((a, b) => a.startMonth.localeCompare(b.startMonth))[0] ?? programs[0];
}

function TurnOnTab({ programs }: { programs: CreditProgram[] }) {
  const cands = useCreditCandidates();
  const turnOn = useTurnCreditsOn();
  const { toast } = useToast();
  const [programId, setProgramId] = useState<number | null>(defaultProgram(programs)?.id ?? null);
  const program = programs.find((p) => p.id === programId);
  const [by, setBy] = useState<PickBy>('org');
  const [source, setSource] = useState<string>('');
  const [ticked, setTicked] = useState<Set<number>>(new Set());
  const [q, setQ] = useState('');
  const [fromMonth, setFromMonth] = useState('');
  const [result, setResult] = useState<BulkCreditResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!program) return;
    const cur = thisMonthEt();
    setFromMonth(program.months.includes(cur) ? cur : cur < program.startMonth ? program.startMonth : program.months[program.months.length - 1]!);
  }, [program]);

  const data = cands.data;
  /** Where each person stands in the chosen program. */
  const standing = (userId: number): { label: string; pickable: boolean } => {
    const p = data?.people.find((x) => x.userId === userId);
    const rows = (p?.enrollments ?? []).filter((e) => e.programId === programId);
    const open = rows.find((e) => e.status === 'enrolled');
    if (open?.creditsOn) return { label: 'Already on', pickable: false };
    if (open) return { label: 'In the program', pickable: true };
    const last = rows[rows.length - 1];
    if (last?.status === 'dropped') return { label: 'Dropped: rejoin first', pickable: false };
    if (last?.status === 'completed') return { label: 'Finished this program', pickable: false };
    return { label: 'Will be enrolled', pickable: true };
  };

  const list = useMemo(() => {
    if (!data) return [];
    if (by === 'org') return source ? data.people.filter((p) => p.orgIds.includes(Number(source))) : [];
    if (by === 'group') return source ? data.people.filter((p) => p.groupIds.includes(Number(source))) : [];
    const s = q.trim().toLowerCase();
    return s ? data.people.filter((p) => p.name.toLowerCase().includes(s) || p.email.toLowerCase().includes(s)) : data.people;
  }, [data, by, source, q]);

  // Choosing an org or group ticks everyone in it who can be turned on; the Director unticks anyone who shouldn't.
  const pickSource = (v: string) => {
    setSource(v);
    setResult(null);
    if (!data || !v) return;
    const people = data.people.filter((p) => (by === 'org' ? p.orgIds : p.groupIds).includes(Number(v)));
    setTicked(new Set(people.filter((p) => standing(p.userId).pickable).map((p) => p.userId)));
  };
  const switchBy = (v: PickBy) => { setBy(v); setSource(''); setTicked(new Set()); setResult(null); };
  const toggle = (id: number) => setTicked((t) => { const next = new Set(t); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const pickableShown = list.filter((p) => standing(p.userId).pickable);
  const chosen = [...ticked];

  const submit = () => {
    if (!program) return;
    setError(null);
    turnOn.mutate({ programId: program.id, userIds: chosen, fromMonth }, {
      onSuccess: (r) => {
        setResult(r);
        setTicked(new Set());
        toast(r.changed.length ? `Dream Credits are on for ${plural(r.changed.length, 'person', 'people')}.` : 'Nothing changed.');
      },
      onError: (e) => setError(errorMessage(e)),
    });
  };

  if (!programs.length) {
    return <Card><EmptyState icon={<IconCalendar />} title="Start with a program" action={<Link to="/director/programs" className="btn btn-primary">Set up a program</Link>}>Dream Credits are earned in the months of a program. Create one first.</EmptyState></Card>;
  }
  if (cands.isPending) return <LoadingPage label="Gathering people…" />;
  if (cands.isError) return <ErrorCallout error={cands.error} retry={() => void cands.refetch()} />;
  const nameOf = (id: number) => data!.people.find((p) => p.userId === id)?.name ?? 'Someone';

  return (
    <section aria-label="Turn Dream Credits on" data-testid="cr-turnon-tab" className="stack">
      <Card>
        <CardHead title="1. Program" sub="Credits are earned in this program’s months." level={2} />
        <Field htmlFor="cr-on-program" label="Program">
          <select id="cr-on-program" value={programId ?? ''} onChange={(e) => { setProgramId(Number(e.target.value)); setResult(null); }} data-testid="cr-on-program">
            {programs.map((p) => <option key={p.id} value={p.id}>{p.name} ({shortMonth(p.startMonth)} – {shortMonth(p.endMonth)})</option>)}
          </select>
        </Field>
      </Card>

      <Card>
        <CardHead title="2. Who" sub="Pick an org or a group to start from a full list, then untick anyone who shouldn’t earn credits (residents, for example)." level={2} />
        <div className="stack">
          <Segmented value={by} onChange={switchBy} options={[{ value: 'org', label: 'By org' }, { value: 'group', label: 'By group' }, { value: 'people', label: 'By name' }]} ariaLabel="Pick people by" />
          {by !== 'people' ? (
            <Field htmlFor="cr-on-source" label={by === 'org' ? 'Org' : 'Dream Circle or Accelerator'}>
              <select id="cr-on-source" value={source} onChange={(e) => pickSource(e.target.value)} data-testid="cr-on-source">
                <option value="">Choose…</option>
                {(by === 'org' ? data!.orgs : data!.groups).map((o) => <option key={o.id} value={o.id}>{o.name}{'kind' in o ? ` (${o.kind === 'accelerator' ? 'Accelerator' : 'Dream Circle'})` : ''}</option>)}
              </select>
            </Field>
          ) : (
            <label className="dir-search cr-search">
              <IconSearch />
              <TextInput type="search" placeholder="Search by name or email" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search people" data-testid="cr-on-search" />
            </label>
          )}
          {(by === 'people' || source) && (
            list.length === 0 ? <p className="muted small">Nobody with a dreamer view here.</p> : (
              <>
                <div className="cr-check-head">
                  <span className="muted small">{chosen.length} ticked</span>
                  <span className="row">
                    <Button size="sm" variant="ghost" onClick={() => setTicked((t) => new Set([...t, ...pickableShown.map((p) => p.userId)]))}>Tick all</Button>
                    <Button size="sm" variant="ghost" onClick={() => setTicked((t) => new Set([...t].filter((id) => !list.some((p) => p.userId === id))))}>Untick all</Button>
                  </span>
                </div>
                <ul className="cr-checklist" data-testid="cr-on-checklist">
                  {list.map((p) => {
                    const st = standing(p.userId);
                    return (
                      <li key={p.userId}>
                        <label className={`cr-check-row${st.pickable ? '' : ' is-off'}`} data-testid="cr-on-person">
                          <input type="checkbox" checked={ticked.has(p.userId)} disabled={!st.pickable} onChange={() => toggle(p.userId)} />
                          <span className="cr-check-text">
                            <span className="cr-check-name">{p.name}{p.isDummy && <> <DummyTag /></>}</span>
                            <span className="cr-check-sub">{p.email}</span>
                          </span>
                          <span className="cr-chips">
                            {p.isStaff && <Chip className="chip-muted">Coach or Director view</Chip>}
                            <Chip className={st.label === 'Already on' ? 'chip-success' : 'chip-muted'}>{st.label}</Chip>
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </>
            )
          )}
        </div>
      </Card>

      <Card>
        <CardHead title="3. Count from" sub="Months before this one don’t earn credits for them. Anyone whose credits were on before keeps their earlier month." level={2} />
        <Field htmlFor="cr-on-from" label="First month that counts">
          <select id="cr-on-from" value={fromMonth} onChange={(e) => setFromMonth(e.target.value)} data-testid="cr-on-from">
            {(program?.months ?? []).map((m, i) => <option key={m} value={m}>Month {i + 1}: {shortMonth(m)}{m === thisMonthEt() ? ' (this month)' : ''}</option>)}
          </select>
        </Field>
        {error && <div className="callout callout-muted" role="alert" style={{ marginTop: 12 }}><IconInfo /><span>{error}</span></div>}
        <div className="cr-submit-row">
          <Button variant="primary" onClick={submit} disabled={!chosen.length || !program} loading={turnOn.isPending} data-testid="cr-on-submit">
            Turn on for {plural(chosen.length, 'person', 'people')}
          </Button>
          <span className="muted small">Only the people ticked now. Anyone who joins the org later is not added.</span>
        </div>
      </Card>

      {result && (
        <Card className="cr-result" data-testid="cr-on-result">
          <CardHead title="Done" level={2} />
          <ul className="cr-result-list">
            <li><IconCheck /> Turned on for {plural(result.changed.length, 'person', 'people')}{result.enrolled.length ? `, ${result.enrolled.length} of them newly enrolled in the program` : ''}.</li>
            {result.alreadyOn.length > 0 && <li><IconInfo /> Already on: {result.alreadyOn.map(nameOf).join(', ')}.</li>}
            {result.skipped.map((s) => <li key={s.userId}><IconInfo /> {s.name}: {s.reason}</li>)}
          </ul>
        </Card>
      )}
    </section>
  );
}

/* ---------- Page ---------- */

export function DirectorCreditsPage() {
  const [params, setParams] = useSearchParams();
  const tab: Tab = TABS.find((t) => t.key === params.get('tab'))?.key ?? 'requests';
  const overview = useCreditOverview();
  const pending = overview.data?.pendingRequests ?? 0;

  return (
    <div className="page page-wide cr-page" data-testid="director-credits">
      <PageHeader
        eyebrow="Dream Funding Program"
        title="Dream Credits"
        lead="Approve withdrawal requests, see everyone’s balance, and choose who earns credits. 200 credits for each month a person met the requirements, usable the month after."
        actions={<Link to="/director/programs" className="btn btn-secondary" data-testid="cr-programs-link"><IconCalendar /> Programs and schedule</Link>}
      />
      <DataPageSwitch />
      <nav className="tabs cr-tabs" aria-label="Dream Credits sections">
        {TABS.map((t) => (
          <Link key={t.key} to={t.key === 'requests' ? '/director/credits' : `/director/credits?tab=${t.key}`} replace className={`tab${t.key === tab ? ' active' : ''}`} aria-current={t.key === tab ? 'page' : undefined} data-testid={`cr-tab-${t.key}`}
            onClick={(e) => { e.preventDefault(); setParams(t.key === 'requests' ? {} : { tab: t.key }, { replace: true }); }}>
            {t.label}{t.key === 'requests' && pending > 0 && <span className="cr-tab-badge" aria-label={`, ${pending} waiting`}>{pending}</span>}
          </Link>
        ))}
      </nav>
      <div className="cr-tab-body" key={tab}>
        {tab === 'requests' && <RequestsTab />}
        {tab !== 'requests' && (overview.isPending ? <LoadingPage label="Loading balances…" /> : overview.isError ? <ErrorCallout error={overview.error} retry={() => void overview.refetch()} /> : tab === 'people'
          ? <PeopleTab people={overview.data.people} />
          : <TurnOnTab programs={overview.data.programs} />)}
      </div>
      <p className="cr-coin-note muted small"><IconCoin /> Coaches don’t see anything about Dream Credits.</p>
    </div>
  );
}
