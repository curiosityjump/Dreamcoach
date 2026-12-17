/**
 * Programs for the Director (/director/programs, /director/programs/:programId).
 * - The list: every program with its period (Eastern months), when its credits expire, and who is in it.
 * - One program: edit its name, start month and length; its event schedule (Inspiration Sessions, workshops,
 *   Dream Manager Sessions…) with an attendance checklist per event; and its enrollments (enroll, drop, rejoin,
 *   complete). Times are entered and shown in US Eastern time, the time zone Dream Credits use.
 */
import { useMemo, useState } from 'react';
import { DummyTag } from '@/features/shared/DummyTag';
import { DataPageSwitch } from '@/features/shared/DummyData';
import { Link, useNavigate, useParams } from 'react-router';
import { Button, Card, CardHead, Chip, ConfirmDialog, EmptyState, Field, LoadingPage, Modal, ModalCancel, PageHeader, TextArea, TextInput } from '@/components/ui';
import { IconArrowLeft, IconCalendar, IconCheck, IconEdit, IconInfo, IconPlus, IconSearch, IconTrash, IconUsers } from '@/components/icons';
import { useToast } from '@/components/toast';
import { ApiRequestError, errorMessage } from '@/api/client';
import { useCreateEvent, useCreateProgram, useCreditCandidates, useDeleteEvent, useEnroll, useProgram, usePrograms, useSetAttendance, useUpdateEvent, useUpdateProgram } from '@/api/creditHooks';
import { plural } from '@/lib/format';
import { DROP_REASON_LABEL, PROGRAM_EVENT_KINDS, PROGRAM_EVENT_KIND_LABEL, PROGRAM_MONTHS_DEFAULT, type ProgramEventKind } from '@shared/credits';
import type { CreditProgram, EnrollmentView, ProgramDetail, ProgramEventView } from '@shared/creditTypes';
import { dayOfInstant, fmtEasternTime, fmtLongDay, fmtMonth } from '@shared/zone';
import { CompleteDialog, DropDialog, RejoinDialog } from './EnrollmentDialogs';
import { etInstant, etTime, n, shortMonth, thisMonthEt, todayEt } from './creditUi';

const period = (p: CreditProgram) => `${shortMonth(p.startMonth)} – ${shortMonth(p.endMonth)} · ${plural(p.months.length, 'month')}`;

/* ---------- Program create / edit ---------- */

function ProgramDialog({ program, onClose }: { program?: CreditProgram; onClose: () => void }) {
  const create = useCreateProgram();
  const update = useUpdateProgram();
  const nav = useNavigate();
  const { toast } = useToast();
  const [name, setName] = useState(program?.name ?? '');
  const [description, setDescription] = useState(program?.description ?? '');
  const [startMonth, setStartMonth] = useState(program?.startMonth ?? thisMonthEt());
  const [months, setMonths] = useState(String(program?.months.length ?? PROGRAM_MONTHS_DEFAULT));
  const [error, setError] = useState<string | null>(null);
  const count = Number(months);
  const save = () => {
    setError(null);
    if (!name.trim()) { setError('Give the program a name.'); return; }
    if (!/^\d{4}-\d{2}$/.test(startMonth)) { setError('Choose the month the program starts.'); return; }
    if (!Number.isInteger(count) || count < 1 || count > 36) { setError('A program runs from 1 to 36 months.'); return; }
    const body = { name: name.trim(), description: description.trim(), startMonth, months: count };
    if (program) update.mutate({ id: program.id, ...body }, { onSuccess: () => { toast('Program saved.'); onClose(); }, onError: (e) => setError(errorMessage(e)) });
    else create.mutate(body, { onSuccess: (p) => { toast(`${p.name} is set up.`); onClose(); nav(`/director/programs/${p.id}`); }, onError: (e) => setError(errorMessage(e)) });
  };
  const last = /^\d{4}-\d{2}$/.test(startMonth) && Number.isInteger(count) && count >= 1 ? (() => { const [y, m] = startMonth.split('-').map(Number) as [number, number]; const t = y * 12 + (m - 1) + count - 1; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`; })() : null;
  return (
    <Modal open onClose={onClose} title={program ? 'Edit program' : 'New program'} dirty={!program && !!name.trim()}
      footer={<><ModalCancel /><Button variant="primary" onClick={save} loading={create.isPending || update.isPending} data-testid="cr-program-save">{program ? 'Save' : 'Create program'}</Button></>}>
      <div className="stack" data-testid="cr-program-dialog">
        <Field label="Name" htmlFor="cr-prog-name"><TextInput id="cr-prog-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={200} placeholder="Dream Series Program 2027" data-testid="cr-program-name" /></Field>
        <Field label="Description (optional)" htmlFor="cr-prog-desc"><TextArea id="cr-prog-desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} /></Field>
        <div className="field-row">
          <Field label="Starts in" htmlFor="cr-prog-start"><TextInput id="cr-prog-start" type="month" value={startMonth} onChange={(e) => setStartMonth(e.target.value)} data-testid="cr-program-start" /></Field>
          <Field label="Months" htmlFor="cr-prog-months" hint="The Dream Series runs 10."><TextInput id="cr-prog-months" type="number" inputMode="numeric" min={1} max={36} value={months} onChange={(e) => setMonths(e.target.value)} data-testid="cr-program-months" /></Field>
        </div>
        {last && <p className="muted small" data-testid="cr-program-period">Runs {fmtMonth(startMonth)} to {fmtMonth(last)}, in US Eastern time.{program && (program.enrolled + program.completed + program.dropped) > 0 ? ' Changing the months changes which months earn credits for everyone in it.' : ''}</p>}
        {error && <div className="callout callout-muted" role="alert"><IconInfo /><span>{error}</span></div>}
      </div>
    </Modal>
  );
}

/* ---------- Events ---------- */

function EventDialog({ program, event, onClose }: { program: ProgramDetail; event?: ProgramEventView; onClose: () => void }) {
  const create = useCreateEvent();
  const update = useUpdateEvent();
  const { toast } = useToast();
  const [title, setTitle] = useState(event?.title ?? '');
  const [kind, setKind] = useState<ProgramEventKind>(event?.kind ?? 'inspiration');
  const defaultDay = program.months.includes(thisMonthEt()) ? todayEt() : `${program.startMonth}-01`;
  const [day, setDay] = useState(event ? dayOfInstant(event.startsAt) : defaultDay);
  const [start, setStart] = useState(event ? etTime(event.startsAt) : '12:00');
  const [end, setEnd] = useState(event?.endsAt ? etTime(event.endsAt) : '13:00');
  const [location, setLocation] = useState(event?.location ?? '');
  const [description, setDescription] = useState(event?.description ?? '');
  const [error, setError] = useState<string | null>(null);
  const save = () => {
    setError(null);
    if (!title.trim()) { setError('Give the event a title.'); return; }
    if (!day || !start) { setError('Choose when the event starts.'); return; }
    const startsAt = etInstant(day, start);
    const endsAt = end ? etInstant(day, end) : null;
    if (endsAt && endsAt < startsAt) { setError('The event has to end after it starts.'); return; }
    const body = { title: title.trim(), kind, startsAt, endsAt, location: location.trim(), description: description.trim() };
    const done = { onSuccess: () => { toast(event ? 'Event saved.' : 'Event added to the schedule.'); onClose(); }, onError: (e: Error) => setError(errorMessage(e)) };
    if (event) update.mutate({ id: event.id, ...body }, done);
    else create.mutate({ programId: program.id, ...body }, done);
  };
  const outside = day && !program.months.includes(day.slice(0, 7));
  return (
    <Modal open onClose={onClose} title={event ? 'Edit event' : 'Add an event'} dirty={!event && !!title.trim()}
      footer={<><ModalCancel /><Button variant="primary" onClick={save} loading={create.isPending || update.isPending} data-testid="cr-event-save">{event ? 'Save' : 'Add event'}</Button></>}>
      <div className="stack" data-testid="cr-event-dialog">
        <Field label="Title" htmlFor="cr-ev-title"><TextInput id="cr-ev-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} placeholder="Inspiration Session: Dreaming big" data-testid="cr-event-title" /></Field>
        <Field label="Kind" htmlFor="cr-ev-kind">
          <select id="cr-ev-kind" value={kind} onChange={(e) => setKind(e.target.value as ProgramEventKind)} data-testid="cr-event-kind">
            {PROGRAM_EVENT_KINDS.map((k) => <option key={k} value={k}>{PROGRAM_EVENT_KIND_LABEL[k]}</option>)}
          </select>
        </Field>
        <div className="field-row cr-when">
          <Field label="Date" htmlFor="cr-ev-day"><TextInput id="cr-ev-day" type="date" value={day} onChange={(e) => setDay(e.target.value)} data-testid="cr-event-day" /></Field>
          <Field label="Starts (ET)" htmlFor="cr-ev-start"><TextInput id="cr-ev-start" type="time" value={start} onChange={(e) => setStart(e.target.value)} data-testid="cr-event-start" /></Field>
          <Field label="Ends (ET)" htmlFor="cr-ev-end"><TextInput id="cr-ev-end" type="time" value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
        </div>
        {outside && <p className="muted small">This date is outside the program’s months. Attendance still counts for the month it happens in.</p>}
        <Field label="Where (optional)" htmlFor="cr-ev-loc"><TextInput id="cr-ev-loc" value={location} onChange={(e) => setLocation(e.target.value)} maxLength={300} placeholder="Community room, or a video link" /></Field>
        <Field label="Description (optional)" htmlFor="cr-ev-desc"><TextArea id="cr-ev-desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={4000} /></Field>
        {error && <div className="callout callout-muted" role="alert"><IconInfo /><span>{error}</span></div>}
      </div>
    </Modal>
  );
}

/** Who attended: everyone who has been in this program, ticked if recorded. Saving replaces the list. */
function AttendanceDialog({ program, event, onClose }: { program: ProgramDetail; event: ProgramEventView; onClose: () => void }) {
  const save = useSetAttendance();
  const { toast } = useToast();
  const people = useMemo(() => {
    const m = new Map<number, { name: string; isDummy?: true }>();
    for (const e of program.enrollments) m.set(e.userId, { name: e.name, isDummy: e.isDummy });
    for (const a of event.attendees ?? []) m.set(a.userId, { name: a.name, isDummy: a.isDummy });
    return [...m].sort((a, b) => a[1].name.localeCompare(b[1].name));
  }, [program.enrollments, event.attendees]);
  const initial = useMemo(() => new Set((event.attendees ?? []).map((a) => a.userId)), [event.attendees]);
  const [ticked, setTicked] = useState<Set<number>>(initial);
  const [q, setQ] = useState('');
  const shown = people.filter(([, p]) => p.name.toLowerCase().includes(q.trim().toLowerCase()));
  const toggle = (id: number) => setTicked((t) => { const next = new Set(t); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const dirty = ticked.size !== initial.size || [...ticked].some((id) => !initial.has(id));
  const future = Date.parse(event.startsAt) > Date.now();
  return (
    <Modal open onClose={onClose} title="Who attended" dirty={dirty} discardTitle="Discard your changes?"
      footer={<><ModalCancel /><Button variant="primary" loading={save.isPending} data-testid="cr-attendance-save"
        onClick={() => save.mutate({ id: event.id, userIds: [...ticked] }, { onSuccess: () => { toast(`Attendance saved: ${plural(ticked.size, 'person', 'people')}.`); onClose(); }, onError: (e) => toast(errorMessage(e), 'error') })}>Save attendance</Button></>}>
      <div className="stack" data-testid="cr-attendance-dialog">
        <p className="muted small"><b>{event.title}</b> · {fmtLongDay(dayOfInstant(event.startsAt))}, {fmtEasternTime(event.startsAt)} ET. Attending counts as the month’s group session or event.{future ? ' It hasn’t happened yet: attendance counts once it starts.' : ''}</p>
        {people.length > 8 && (
          <label className="dir-search cr-search"><IconSearch /><TextInput type="search" placeholder="Search names" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search names" /></label>
        )}
        <div className="cr-check-head">
          <span className="muted small">{ticked.size} of {people.length} ticked</span>
          <span className="row"><Button size="sm" variant="ghost" onClick={() => setTicked(new Set(people.map(([id]) => id)))}>Tick all</Button><Button size="sm" variant="ghost" onClick={() => setTicked(new Set())}>Untick all</Button></span>
        </div>
        {people.length === 0 ? <p className="muted small">Nobody is enrolled in this program yet.</p> : (
          <ul className="cr-checklist">
            {shown.map(([id, p]) => (
              <li key={id}><label className="cr-check-row" data-testid="cr-attendee"><input type="checkbox" checked={ticked.has(id)} onChange={() => toggle(id)} /><span className="cr-check-text"><span className="cr-check-name">{p.name}</span>{p.isDummy && <DummyTag />}</span></label></li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}

function ScheduleCard({ program }: { program: ProgramDetail }) {
  const del = useDeleteEvent();
  const { toast } = useToast();
  const [editing, setEditing] = useState<ProgramEventView | 'new' | null>(null);
  const [attending, setAttending] = useState<ProgramEventView | null>(null);
  const [deleting, setDeleting] = useState<ProgramEventView | null>(null);
  const cur = thisMonthEt();
  const byMonth = useMemo(() => {
    const m = new Map<string, ProgramEventView[]>();
    for (const mo of program.months) m.set(mo, []);
    for (const e of program.events) { const k = e.month; if (!m.has(k)) m.set(k, []); m.get(k)!.push(e); }
    return [...m].sort((a, b) => a[0].localeCompare(b[0]));
  }, [program.months, program.events]);
  const live = attending ? program.events.find((e) => e.id === attending.id) ?? attending : null;
  return (
    <Card data-testid="cr-schedule">
      <CardHead title="Schedule" sub="Program events in US Eastern time. Attending any of them (or any group session) counts as the month’s group requirement." actions={<Button size="sm" variant="secondary" onClick={() => setEditing('new')} data-testid="cr-event-add"><IconPlus /> Add event</Button>} />
      <ol className="cr-schedule">
        {byMonth.map(([month, events]) => {
          const index = program.months.indexOf(month);
          return (
            <li key={month} className={`cr-sched-month${month === cur ? ' is-now' : ''}`} data-testid="cr-sched-month" data-month={month}>
              <div className="cr-sched-head">
                <span className="cr-sched-label">{index >= 0 ? `Month ${index + 1}` : 'Outside the program'}</span>
                <span className="cr-sched-name">{fmtMonth(month)}</span>
                {month === cur && <Chip className="cr-chip-live">This month</Chip>}
              </div>
              {events.length === 0 ? <p className="muted small cr-sched-empty">No events yet.</p> : (
                <ul className="cr-events">
                  {events.map((e) => {
                    const past = Date.parse(e.startsAt) <= Date.now();
                    return (
                      <li key={e.id} className="cr-event" data-testid="cr-event" data-event-id={e.id}>
                        <div className="cr-event-main">
                          <span className="cr-event-when">{fmtLongDay(dayOfInstant(e.startsAt))} · {fmtEasternTime(e.startsAt)}{e.endsAt ? `–${fmtEasternTime(e.endsAt)}` : ''} ET</span>
                          <span className="cr-event-title">{e.title}</span>
                          <span className="cr-event-meta"><Chip className="chip-muted">{PROGRAM_EVENT_KIND_LABEL[e.kind]}</Chip>{e.location && <span className="muted small">{e.location}</span>}</span>
                        </div>
                        <div className="cr-event-actions">
                          <Button size="sm" variant={past ? 'secondary' : 'ghost'} onClick={() => setAttending(e)} data-testid="cr-event-attendance"><IconUsers /> {past || e.attendees?.length ? `${e.attendees?.length ?? 0} attended` : 'Attendance'}</Button>
                          <Button size="sm" variant="ghost" icon aria-label={`Edit ${e.title}`} onClick={() => setEditing(e)} data-testid="cr-event-edit"><IconEdit /></Button>
                          <Button size="sm" variant="ghost" icon aria-label={`Delete ${e.title}`} onClick={() => setDeleting(e)} data-testid="cr-event-delete"><IconTrash /></Button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </li>
          );
        })}
      </ol>
      {editing && <EventDialog program={program} event={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
      {live && <AttendanceDialog program={program} event={live} onClose={() => setAttending(null)} />}
      <ConfirmDialog open={!!deleting} onClose={() => setDeleting(null)} loading={del.isPending} title="Delete this event?" confirmLabel="Delete event" danger
        body={deleting ? `“${deleting.title}” and its attendance (${plural(deleting.attendees?.length ?? 0, 'person', 'people')}) will be removed. Months it counted for may stop counting.` : ''}
        onConfirm={() => deleting && del.mutate(deleting.id, { onSuccess: () => { toast('Event deleted.'); setDeleting(null); }, onError: (e) => { toast(errorMessage(e), 'error'); setDeleting(null); } })} />
    </Card>
  );
}

/* ---------- Enrollments ---------- */

function EnrollDialog({ program, onClose }: { program: ProgramDetail; onClose: () => void }) {
  const cands = useCreditCandidates();
  const enroll = useEnroll();
  const { toast } = useToast();
  const [q, setQ] = useState('');
  const [ticked, setTicked] = useState<Set<number>>(new Set());
  const [startedOn, setStartedOn] = useState(todayEt());
  const [creditsOn, setCreditsOn] = useState(false);
  const [fromMonth, setFromMonth] = useState(program.months.includes(thisMonthEt()) ? thisMonthEt() : program.months[0]!);
  const [error, setError] = useState<string | null>(null);
  const inProgram = new Set(program.enrollments.filter((e) => e.status === 'enrolled').map((e) => e.userId));
  const pastRow = new Map(program.enrollments.filter((e) => e.status !== 'enrolled').map((e) => [e.userId, e]));
  const people = (cands.data?.people ?? []).filter((p) => !inProgram.has(p.userId) && (p.name.toLowerCase().includes(q.trim().toLowerCase()) || p.email.toLowerCase().includes(q.trim().toLowerCase())));
  const toggle = (id: number) => setTicked((t) => { const next = new Set(t); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const save = () => {
    setError(null);
    enroll.mutate({ programId: program.id, userIds: [...ticked], startedOn, creditsOn, creditsFromMonth: creditsOn ? fromMonth : null }, {
      onSuccess: (r) => {
        toast(`${plural(r.enrolled.length, 'person', 'people')} enrolled in ${program.name}.${r.skipped.length ? ` ${r.skipped.map((s) => `${s.name}: ${s.reason}`).join(' ')}` : ''}`);
        onClose();
      },
      onError: (e) => setError(errorMessage(e)),
    });
  };
  return (
    <Modal open onClose={onClose} title={`Enroll people in ${program.name}`} size="lg" dirty={ticked.size > 0}
      footer={<><ModalCancel /><Button variant="primary" onClick={save} disabled={!ticked.size} loading={enroll.isPending} data-testid="cr-enroll-save">Enroll {plural(ticked.size, 'person', 'people')}</Button></>}>
      <div className="stack" data-testid="cr-enroll-dialog">
        <p className="muted small">People with a dreamer view. Someone who left this program earlier rejoins with a new stretch; use Rejoin on their row for that.</p>
        <label className="dir-search cr-search"><IconSearch /><TextInput type="search" placeholder="Search by name or email" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search people" data-testid="cr-enroll-search" /></label>
        {cands.isPending ? <LoadingPage label="Gathering people…" /> : cands.isError ? <div className="callout callout-muted" role="alert"><IconInfo /><span>{errorMessage(cands.error)}</span></div> : (
          people.length === 0 ? <p className="muted small">Everyone with a dreamer view is already in this program.</p> : (
            <ul className="cr-checklist cr-checklist-short">
              {people.map((p) => {
                const past = pastRow.get(p.userId);
                return (
                  <li key={p.userId}><label className={`cr-check-row${past ? ' is-off' : ''}`} data-testid="cr-enroll-person">
                    <input type="checkbox" checked={ticked.has(p.userId)} disabled={!!past} onChange={() => toggle(p.userId)} />
                    <span className="cr-check-text"><span className="cr-check-name">{p.name}{p.isDummy && <> <DummyTag /></>}</span><span className="cr-check-sub">{p.email}</span></span>
                    {past && <Chip className="chip-muted">{past.status === 'dropped' ? 'Dropped: use Rejoin' : 'Finished'}</Chip>}
                    {p.isStaff && <Chip className="chip-muted">Coach or Director view</Chip>}
                  </label></li>
                );
              })}
            </ul>
          )
        )}
        <div className="field-row">
          <Field label="Joined on" htmlFor="cr-enroll-date"><TextInput id="cr-enroll-date" type="date" value={startedOn} onChange={(e) => setStartedOn(e.target.value)} /></Field>
          {creditsOn && (
            <Field label="Count credits from" htmlFor="cr-enroll-from">
              <select id="cr-enroll-from" value={fromMonth} onChange={(e) => setFromMonth(e.target.value)}>{program.months.map((m, i) => <option key={m} value={m}>Month {i + 1}: {shortMonth(m)}</option>)}</select>
            </Field>
          )}
        </div>
        <label className="cr-effect">
          <input type="checkbox" checked={creditsOn} onChange={(e) => setCreditsOn(e.target.checked)} data-testid="cr-enroll-credits" />
          <span><span className="cr-effect-label">Turn Dream Credits on for them</span><span className="cr-effect-hint">Leave this off for anyone who shouldn’t earn credits, such as residents.</span></span>
        </label>
        {error && <div className="callout callout-muted" role="alert"><IconInfo /><span>{error}</span></div>}
      </div>
    </Modal>
  );
}

type EnrollFilter = 'enrolled' | 'dropped' | 'completed' | 'all';

function EnrollmentsCard({ program }: { program: ProgramDetail }) {
  const [filter, setFilter] = useState<EnrollFilter>('enrolled');
  const [enrolling, setEnrolling] = useState(false);
  const [action, setAction] = useState<{ kind: 'drop' | 'rejoin' | 'complete'; e: EnrollmentView } | null>(null);
  const rows = program.enrollments.filter((e) => filter === 'all' || e.status === filter);
  // Rejoin is offered on someone's latest row only, and only while they aren't back in the program already.
  const latestByUser = new Map<number, EnrollmentView>();
  for (const e of program.enrollments) { const cur = latestByUser.get(e.userId); if (!cur || e.startedOn > cur.startedOn || (e.startedOn === cur.startedOn && e.id > cur.id)) latestByUser.set(e.userId, e); }
  const counts: Record<EnrollFilter, number> = { enrolled: program.enrolled, dropped: program.dropped, completed: program.completed, all: program.enrollments.length };
  return (
    <Card data-testid="cr-program-enrollments">
      <CardHead title="People in this program" actions={<Button size="sm" variant="secondary" onClick={() => setEnrolling(true)} data-testid="cr-enroll-open"><IconPlus /> Enroll people</Button>} />
      <div className="segmented cr-seg" role="group" aria-label="Show">
        {(['enrolled', 'dropped', 'completed', 'all'] as EnrollFilter[]).map((f) => (
          <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)} data-testid={`cr-enroll-filter-${f}`}>{f === 'enrolled' ? 'In the program' : f === 'dropped' ? 'Dropped' : f === 'completed' ? 'Completed' : 'All'} <span className="cr-count">{counts[f]}</span></button>
        ))}
      </div>
      {rows.length === 0 ? <EmptyState icon={<IconUsers />} title="Nobody here">{filter === 'enrolled' ? 'Enroll people to start their program months.' : 'Nobody with this status.'}</EmptyState> : (
        <div className="table-wrap">
          <table className="table table-stack cr-enroll-table" data-testid="cr-enroll-table">
            <thead><tr><th scope="col">Name</th><th scope="col">Status</th><th scope="col">Dates</th><th scope="col">Credits</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.id} data-testid="cr-enroll-row" data-status={e.status} data-user-id={e.userId}>
                  <td className="stack-title"><Link to={`/director/credits/${e.userId}`} className="cr-person-link">{e.name}</Link>{e.isDummy && <> <DummyTag /></>}</td>
                  <td data-label="Status">
                    <Chip className={e.status === 'enrolled' ? 'chip-success' : 'chip-muted'}>{e.status === 'enrolled' ? 'In the program' : e.status === 'dropped' ? 'Dropped' : 'Completed'}</Chip>
                    {e.dropReason && <span className="cr-sub">{DROP_REASON_LABEL[e.dropReason]}{e.dropNote ? `: ${e.dropNote}` : ''}</span>}
                  </td>
                  <td data-label="Dates">{fmtLongDay(e.startedOn)}{e.endedOn ? ` – ${fmtLongDay(e.endedOn)}` : ''}</td>
                  <td data-label="Credits">{e.creditsOn ? <Chip className="chip-success"><IconCheck /> On</Chip> : e.creditsOnAt ? 'Off' : 'Not on'}</td>
                  <td className="stack-actions">
                    <span className="cr-row-actions">
                      {e.status === 'enrolled' && <Button size="sm" variant="ghost" onClick={() => setAction({ kind: 'complete', e })} data-testid="cr-complete">Mark completed…</Button>}
                      {e.status === 'enrolled' && <Button size="sm" variant="ghost" onClick={() => setAction({ kind: 'drop', e })} data-testid="cr-drop">Drop…</Button>}
                      {e.status !== 'enrolled' && latestByUser.get(e.userId) === e && <Button size="sm" variant="secondary" onClick={() => setAction({ kind: 'rejoin', e })} data-testid="cr-rejoin">Rejoin…</Button>}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {enrolling && <EnrollDialog program={program} onClose={() => setEnrolling(false)} />}
      {action?.kind === 'drop' && <DropDialog enrollment={action.e} onClose={() => setAction(null)} />}
      {action?.kind === 'rejoin' && <RejoinDialog enrollment={action.e} onClose={() => setAction(null)} />}
      {action?.kind === 'complete' && <CompleteDialog enrollment={action.e} onClose={() => setAction(null)} />}
    </Card>
  );
}

/* ---------- Pages ---------- */

function ProgramDetailView({ id }: { id: number }) {
  const q = useProgram(id);
  const [editing, setEditing] = useState(false);
  const back = <Link to="/director/programs" className="cv-back" data-testid="cr-programs-back"><IconArrowLeft /> Programs</Link>;
  if (q.isError && q.error instanceof ApiRequestError && q.error.status === 404) return <div className="page page-wide">{back}<Card><EmptyState title="We couldn’t find that program">It may be in another workspace, or the link is out of date.</EmptyState></Card></div>;
  if (q.isPending) return <div className="page page-wide"><LoadingPage label="Loading the program…" /></div>;
  if (q.isError) return <div className="page page-wide">{back}<div className="callout callout-muted" role="alert"><IconInfo /><span>{errorMessage(q.error)}</span></div></div>;
  const p = q.data;
  return (
    <div className="page page-wide cr-page" data-testid="cr-program-detail">
      {back}
      <PageHeader eyebrow="Program" title={p.name} lead={<>{period(p)}. Credits earned in it can be used until <b>{fmtLongDay(p.expiresOn)}</b> (end of day, Eastern).{p.description ? ` ${p.description}` : ''}</>}
        actions={<Button variant="secondary" onClick={() => setEditing(true)} data-testid="cr-program-edit"><IconEdit /> Edit program</Button>} />
      <DataPageSwitch />
      <div className="grid grid-4 cr-stats">
        <div className="stat"><div className="stat-label">In the program</div><div className="stat-value tnum">{n(p.enrolled)}</div></div>
        <div className="stat"><div className="stat-label">Credits on</div><div className="stat-value tnum">{n(p.creditsOn)}</div></div>
        <div className="stat"><div className="stat-label">Completed</div><div className="stat-value tnum">{n(p.completed)}</div></div>
        <div className="stat"><div className="stat-label">Dropped</div><div className="stat-value tnum">{n(p.dropped)}</div></div>
      </div>
      <div className="stack">
        <ScheduleCard program={p} />
        <EnrollmentsCard program={p} />
      </div>
      {editing && <ProgramDialog program={p} onClose={() => setEditing(false)} />}
    </div>
  );
}

export function ProgramsPage() {
  const { programId } = useParams<{ programId?: string }>();
  const programs = usePrograms();
  const [creating, setCreating] = useState(false);
  if (programId) {
    const id = Number(programId);
    return <ProgramDetailView key={id} id={Number.isInteger(id) && id > 0 ? id : -1} />;
  }
  const cur = thisMonthEt();
  return (
    <div className="page page-wide cr-page" data-testid="cr-programs">
      <Link to="/director/credits" className="cv-back"><IconArrowLeft /> Dream Credits</Link>
      <PageHeader eyebrow="Dream Funding Program" title="Programs" lead="Each program runs for a set of months (US Eastern). Its schedule and the people in it decide which months earn Dream Credits."
        actions={<Button variant="primary" onClick={() => setCreating(true)} data-testid="cr-program-new"><IconPlus /> New program</Button>} />
      <DataPageSwitch />
      {programs.isPending ? <LoadingPage label="Loading programs…" /> : programs.isError ? <div className="callout callout-muted" role="alert"><IconInfo /><span>{errorMessage(programs.error)}</span></div> : programs.data.length === 0 ? (
        <Card><EmptyState icon={<IconCalendar />} title="No programs yet" action={<Button variant="primary" onClick={() => setCreating(true)}>Create the first program</Button>}>A program sets the months people earn Dream Credits in, usually 10.</EmptyState></Card>
      ) : (
        <ul className="cr-program-list">
          {programs.data.map((p) => {
            const state = p.months.includes(cur) ? 'Running now' : p.startMonth > cur ? 'Starts later' : 'Finished';
            return (
              <li key={p.id}>
                <Link to={`/director/programs/${p.id}`} className="card card-pad card-link cr-program" data-testid="cr-program-card">
                  <div className="cr-program-top"><h2 className="cr-program-name">{p.name}</h2><Chip className={state === 'Running now' ? 'chip-success' : 'chip-muted'}>{state}</Chip></div>
                  <p className="muted small">{period(p)} · credits usable until {fmtLongDay(p.expiresOn)}</p>
                  <p className="cr-program-figures small">{n(p.enrolled)} in it · {n(p.creditsOn)} with credits on · {n(p.completed)} completed · {n(p.dropped)} dropped · {plural(p.eventCount, 'event')}</p>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {creating && <ProgramDialog onClose={() => setCreating(false)} />}
    </div>
  );
}
