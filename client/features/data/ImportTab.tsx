import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { Button, Card, Chip, ConfirmDialog, EmptyState, Skeleton, TextArea } from '@/components/ui';
import { IconCheck, IconInfo, IconRefresh, IconX } from '@/components/icons';
import { useToast } from '@/components/toast';
import { announce } from '@/lib/page';
import { errorMessage } from '@/api/client';
import { useImportDatasets, useRunImport } from '@/api/teamHooks';
import type { DataColumn, ImportDataset, ImportResult } from '@shared/types';
import { BOM, DELIMITER_LABEL, autoMatch, decodeBytes, toCsv, toTable, type CsvTable } from './csv';
import { IconDownload, IconFile, IconUpload, downloadText, localDay, word } from './bits';

const MAX_ROWS = 2000;
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_VALUE = 8000;
const SHOWN_ISSUES = 100;

/** One believable example row per import, used for the downloadable template. */
const EXAMPLE: Record<string, Record<string, string>> = {
  orgs: { name: 'Union at 16th' },
  people: { name: 'Alex Rivera', email: 'alex.rivera@example.org', org: 'Union at 16th', views: 'dreamer' },
  dreams: { email: 'alex.rivera@example.org', title: 'Open a neighbourhood bakery', description: 'A small place of my own within three years.', timeframe: '3–5 years', target_month: '', life_area: 'Work & career', focus: 'yes', slot: '' },
  'intention-items': { email: 'alex.rivera@example.org', title: 'Visit two local bakeries', details: 'Ask the owners about their first year.', status: 'active', dream_slot: '1', category: 'contribution' },
  sessions: {
    email: 'alex.rivera@example.org', date: localDay(30), contribution: '6', alignment: '7', relationships: '8', energy: '5', commitment: '8', follow_through: '7.5', satisfaction: '7',
    dream_1: '40', dream_2: '25', dream_3: '10', dream_4: '0', focus: 'Energy and routines', notes: 'Talked through a morning routine.',
  },
  tasks: { project: 'Spring showcase', title: 'Book the venue', priority: 'normal', labels: 'events; venue', description: 'Ask about Saturday availability.' },
};

interface Source { name: string; table: CsvTable; cut: number }
type Mapping = Record<string, number>;

export function ImportTab() {
  const datasets = useImportDatasets();
  const check = useRunImport();
  const save = useRunImport();
  const { toast } = useToast();
  const [key, setKey] = useState<string | null>(null);
  const [source, setSource] = useState<Source | null>(null);
  const [tooMany, setTooMany] = useState<Source | null>(null);
  const [mapping, setMapping] = useState<Mapping>({});
  const [checked, setChecked] = useState<ImportResult | null>(null);
  const [outcome, setOutcome] = useState<ImportResult | null>(null);
  const [pasted, setPasted] = useState('');
  const [reading, setReading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [savedPasswords, setSavedPasswords] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  /* Each step opens below the one just finished, often off screen: bring it into view and put focus on its heading. */
  const [jump, setJump] = useState<{ to: string; block: ScrollLogicalPosition } | null>(null);
  useEffect(() => {
    if (!jump) return;
    const el = document.querySelector<HTMLElement>(`[data-testid="${jump.to}"]`);
    if (!el) return;
    el.scrollIntoView({ block: jump.block, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    el.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
  }, [jump]);

  const dataset = datasets.data?.find((d) => d.key === key) ?? null;
  const busy = check.isPending || save.isPending;

  const required = dataset?.columns.filter((c) => c.required) ?? [];
  const missing = source ? required.filter((c) => (mapping[c.key] ?? -1) < 0) : required;
  const matched = dataset && source ? dataset.columns.filter((c) => (mapping[c.key] ?? -1) >= 0) : [];
  const usedHeaders = new Set(matched.map((c) => mapping[c.key]!));
  const unused = source ? source.table.headers.filter((_, i) => !usedHeaders.has(i)) : [];
  const rows = useMemo(() => {
    if (!dataset || !source) return [];
    const cols = dataset.columns.filter((c) => (mapping[c.key] ?? -1) >= 0);
    return source.table.rows.map((r) => Object.fromEntries(cols.map((c) => [c.key, r[mapping[c.key]!] ?? ''])));
  }, [dataset, source, mapping]);

  const choose = (d: ImportDataset) => {
    if (busy) return;
    setKey(d.key);
    setChecked(null);
    if (source) setMapping(autoMatch(d.columns, source.table.headers));
    else setJump({ to: 'import-step-2', block: 'start' });
  };
  const use = (s: Source, columns: DataColumn[]) => {
    setSource(s);
    setTooMany(null);
    setChecked(null);
    const auto = autoMatch(columns, s.table.headers);
    setMapping(auto);
    const unmatched = columns.filter((c) => c.required && (auto[c.key] ?? -1) < 0);
    announce(`Read ${s.table.rows.length.toLocaleString()} ${word(s.table.rows.length, 'row')} from ${s.name}. ${unmatched.length ? `Still to match: ${unmatched.map((c) => c.label).join(', ')}.` : 'All the columns we need are matched. Next: check the file.'}`);
    setJump({ to: 'import-step-3', block: 'start' });
  };
  const accept = (text: string, name: string) => {
    if (!dataset) return;
    const table = toTable(text);
    if (!table.headers.length) { toast('That file is empty.', 'error'); return; }
    if (!table.rows.length) { toast('There are no rows under the header line.', 'error'); return; }
    const s: Source = { name, table, cut: 0 };
    if (table.rows.length > MAX_ROWS) { setTooMany(s); setSource(null); setChecked(null); return; }
    use(s, dataset.columns);
  };
  const readFile = async (file: File | undefined) => {
    if (!file || !dataset) return;
    if (file.size > MAX_BYTES) { toast('That file is larger than 8 MB. Split it into smaller files and import them one at a time.', 'error'); return; }
    setReading(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if ((bytes[0] === 0x50 && bytes[1] === 0x4b) || /\.(xlsx?|numbers|ods)$/i.test(file.name)) {
        toast('That is a spreadsheet workbook, not a CSV. Save it as CSV first, or copy the cells and paste them below.', 'error');
        return;
      }
      accept(decodeBytes(bytes), file.name);
    } catch (e) {
      toast(`The file could not be read. ${errorMessage(e)}`, 'error');
    } finally {
      setReading(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (!busy) void readFile(e.dataTransfer.files[0]);
  };
  const removeFile = () => { setSource(null); setTooMany(null); setChecked(null); setMapping({}); };
  const setMatch = (col: string, index: number) => { setMapping((m) => ({ ...m, [col]: index })); setChecked(null); };

  /** The first thing that would make the server refuse the whole run, in plain words. */
  const blocker = (): string | null => {
    if (!dataset || !source) return 'Add a file first.';
    for (let i = 0; i < rows.length; i++) {
      const long = Object.entries(rows[i]!).find(([, v]) => v.length > MAX_VALUE);
      if (long) return `Row ${source.table.rowNumbers[i]}: the value under “${dataset.columns.find((c) => c.key === long[0])?.label}” is longer than 8,000 characters. Shorten it and add the file again.`;
    }
    if (new Blob([JSON.stringify({ rows, dryRun: true })]).size > MAX_BYTES - 4096) return 'This import is larger than 8 MB. Split the file into smaller ones and import them one at a time.';
    return null;
  };
  const runCheck = () => {
    const stop = blocker();
    if (stop || !dataset) { if (stop) toast(stop, 'error'); return; }
    check.mutate({ key: dataset.key, rows, dryRun: true }, {
      onSuccess: (r) => {
        setChecked(r);
        // The result is on the page (tiles and the list of rows); a toast would only sit on top of it.
        announce(r.errors ? `Checked: ${r.ok.toLocaleString()} ready, ${r.errors.toLocaleString()} with problems. Nothing was saved.` : `Checked: ${r.ok.toLocaleString()} ${word(r.ok, 'row')} ready. Nothing was saved.`);
        setJump({ to: 'import-step-4', block: 'start' });
      },
      onError: (e) => toast(errorMessage(e), 'error'),
    });
  };
  const runImport = () => {
    const stop = blocker();
    if (stop || !dataset || !checked) { if (stop) toast(stop, 'error'); return; }
    save.mutate({ key: dataset.key, rows, dryRun: false }, {
      onSuccess: (r) => {
        setOutcome(r);
        setSavedPasswords(false);
        announce(`${r.ok ? `Imported ${r.ok.toLocaleString()} ${word(r.ok, 'row')}.` : 'Nothing was imported.'}${r.passwords.length ? ` ${r.passwords.length.toLocaleString()} new ${word(r.passwords.length, 'password')} to save, shown only once.` : ''}`);
        setJump({ to: 'import-outcome', block: 'start' });
      },
      onError: (e) => toast(errorMessage(e), 'error'),
    });
  };
  const reset = () => {
    setKey(null); setSource(null); setTooMany(null); setMapping({}); setChecked(null); setOutcome(null); setPasted(''); setSavedPasswords(false); setConfirmReset(false);
    check.reset(); save.reset();
    setJump({ to: 'import-step-1', block: 'start' });
  };
  const startAnother = () => { if (outcome?.passwords.length && !savedPasswords) setConfirmReset(true); else reset(); };
  const downloadTemplate = () => {
    if (!dataset) return;
    const example = EXAMPLE[dataset.key] ?? {};
    downloadText(`dream-coach-${dataset.key}-template.csv`, BOM + toCsv([dataset.columns.map((c) => c.label), dataset.columns.map((c) => example[c.key] ?? '')]));
    toast('Template downloaded. Replace the example row with your own.', 'info');
  };
  const downloadPasswords = () => {
    if (!outcome) return;
    downloadText(`dream-coach-new-accounts-${localDay()}.csv`, BOM + toCsv([['Name', 'Email', 'Password'], ...outcome.passwords.map((p) => [p.name, p.email, p.password])]));
    setSavedPasswords(true);
    toast('Passwords downloaded. Keep the file somewhere safe.');
  };

  if (datasets.isLoading) return <div className="stack"><Skeleton h={150} /><Skeleton h={64} /><Skeleton h={64} /></div>;
  if (datasets.isError) return <div className="callout callout-muted" data-testid="import-error"><span>{errorMessage(datasets.error)}</span><Button size="sm" variant="secondary" onClick={() => void datasets.refetch()}>Try again</Button></div>;
  const list = datasets.data ?? [];
  if (!list.length) return <Card><EmptyState icon={<IconUpload />} title="Nothing can be imported right now">Imports are not available on this account.</EmptyState></Card>;

  /* ----- After the import: only the outcome, so the same file is not imported twice by accident. ----- */
  if (outcome && dataset && source) {
    return (
      <div className="dx-steps" data-testid="import-outcome">
        <Card>
          <div className="dx-step-head">
            <span className="dx-step-n done"><IconCheck /></span>
            <div className="grow">
              <h2 className="card-title" tabIndex={-1}>{outcome.ok ? 'Import finished' : 'Nothing was imported'}</h2>
              <div className="card-sub">{dataset.label} from {source.name}</div>
            </div>
            <Button variant="secondary" onClick={startAnother} data-testid="import-restart"><IconRefresh /> Start another import</Button>
          </div>
          <Summary result={outcome} labels={['Imported', 'Skipped', 'Not imported']} />
          {outcome.errors > 0 && <p className="small muted dx-note">Rows with problems were left out. Fix them in your spreadsheet and import just those rows again.</p>}
        </Card>

        {outcome.passwords.length > 0 && (
          <Card className="dx-passwords" data-testid="import-passwords">
            <div className="dx-step-head">
              <div className="grow">
                <h2 className="card-title">New passwords — shown only once</h2>
                <div className="card-sub">{outcome.passwords.length.toLocaleString()} new {word(outcome.passwords.length, 'account')} got a generated password. Dream Coach does not keep a readable copy, so download or copy them now and pass each one on privately.</div>
              </div>
              <Button variant="primary" onClick={downloadPasswords} data-testid="import-passwords-download"><IconDownload /> Download as CSV</Button>
            </div>
            <div className="table-wrap dx-scroll">
              <table className="table table-stack dx-stack">
                <thead><tr><th>Name</th><th>Email</th><th>Password</th></tr></thead>
                <tbody>
                  {outcome.passwords.map((p) => (
                    <tr key={p.email} data-testid="import-password-row"><td className="stack-title">{p.name}</td><td data-label="Email">{p.email}</td><td data-label="Password"><code className="dx-code">{p.password}</code></td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        <Issues result={outcome} source={source} mapping={mapping} dataset={dataset} title="Rows that were not imported" />
        <ConfirmDialog open={confirmReset} onClose={() => setConfirmReset(false)} onConfirm={reset} title="Leave without the passwords?"
          body="The generated passwords have not been downloaded, and they will not be shown again. People without one would need a new password set for them." confirmLabel="Start another import" />
      </div>
    );
  }

  const step = !dataset ? 1 : !source ? 2 : missing.length ? 3 : !checked ? 4 : 5;
  return (
    <div className="dx-steps" data-testid="import-flow">
      {/* ----- 1 ----- */}
      <Step n={1} title="Choose what to import" done={!!dataset} sub={dataset ? dataset.label : 'Each import reads one kind of row.'}>
        <div className="dx-kinds" role="radiogroup" aria-label="What to import">
          {list.map((d) => (
            <button key={d.key} type="button" role="radio" aria-checked={d.key === key} className="dx-kind" onClick={() => choose(d)} disabled={busy} data-testid={`import-kind-${d.key}`}>
              <b>{d.label}</b>
              <span>{d.description}</span>
            </button>
          ))}
        </div>
      </Step>

      {/* ----- 2 ----- */}
      <Step n={2} title="Add the file" done={!!source} locked={step < 2} lockedHint="Choose what to import first."
        sub={source ? `${source.name} · ${source.table.rows.length.toLocaleString()} ${word(source.table.rows.length, 'row')}` : 'A CSV file, or rows copied from a spreadsheet.'}>
        {source ? (
          <div className="dx-file" data-testid="import-file">
            <IconFile width={20} height={20} />
            <div className="grow">
              <b>{source.name}</b>
              <div className="muted small">
                {source.table.rows.length.toLocaleString()} {word(source.table.rows.length, 'row')} · {source.table.headers.length} {word(source.table.headers.length, 'column')} · {DELIMITER_LABEL[source.table.delimiter]}-separated
                {source.cut > 0 && ` · first ${MAX_ROWS.toLocaleString()} of ${(source.table.rows.length + source.cut).toLocaleString()} rows`}
              </div>
            </div>
            <Button size="sm" variant="secondary" onClick={removeFile} disabled={busy} data-testid="import-file-remove"><IconX /> Use a different file</Button>
          </div>
        ) : tooMany ? (
          <div className="callout callout-gold dx-toomany" data-testid="import-too-many">
            <IconInfo />
            <div className="grow">
              <b>{tooMany.name} has {tooMany.table.rows.length.toLocaleString()} rows.</b>
              <div>One import takes at most {MAX_ROWS.toLocaleString()} rows. You can import the first {MAX_ROWS.toLocaleString()} now and the remaining {(tooMany.table.rows.length - MAX_ROWS).toLocaleString()} from a second file afterwards.</div>
              <div className="row-wrap dx-toomany-actions">
                <Button variant="primary" size="sm" data-testid="import-first-2000" onClick={() => dataset && use({ name: tooMany.name, cut: tooMany.table.rows.length - MAX_ROWS, table: { ...tooMany.table, rows: tooMany.table.rows.slice(0, MAX_ROWS), rowNumbers: tooMany.table.rowNumbers.slice(0, MAX_ROWS) } }, dataset.columns)}>Import the first {MAX_ROWS.toLocaleString()}</Button>
                <Button variant="secondary" size="sm" onClick={() => setTooMany(null)} data-testid="import-too-many-cancel">Cancel</Button>
              </div>
            </div>
          </div>
        ) : (
          <>
          {dataset && (
            <div className="dx-expected" data-testid="import-expected">
              <div className="split">
                <div className="split-text">
                  <b>{required.length ? `Your ${dataset.label} file needs: ${required.map((c) => c.label).join(', ')}` : `Columns for ${dataset.label}`}</b>
                  <div className="muted small">Start with a header line. Column names do not have to match exactly, and the order does not matter. You match them in step 3.</div>
                </div>
                <div className="split-actions"><Button size="sm" variant="secondary" onClick={downloadTemplate} data-testid="import-template"><IconDownload /> Download a template</Button></div>
              </div>
              <details className="dx-expected-more">
                <summary>{dataset.columns.length === 1 ? 'What goes in the column' : `All ${dataset.columns.length} columns and what goes in them`}</summary>
                <ul className="dx-expected-list">
                  {dataset.columns.map((c) => (
                    <li key={c.key}>
                      <span className="dx-expected-name">{c.label}{c.required && <Chip className="chip-gold">Required</Chip>}</span>
                      {c.hint && <span className="muted small">{c.hint}</span>}
                    </li>
                  ))}
                </ul>
              </details>
            </div>
          )}
          <div className="dx-add">
            <label className="dx-drop" data-dragging={dragging} onDragOver={(e) => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={onDrop} data-testid="import-drop">
              <input ref={fileInput} type="file" className="sr-only" accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain" onChange={(e) => void readFile(e.target.files?.[0])} data-testid="import-file-input" />
              <IconUpload width={22} height={22} />
              <b>{reading ? 'Reading…' : 'Drop a CSV file here'}</b>
              <span className="muted small">or <span className="dx-link">choose a file</span> · up to {MAX_ROWS.toLocaleString()} rows and 8 MB</span>
            </label>
            <div className="dx-paste">
              <label htmlFor="dx-paste" className="field-label">Or paste from a spreadsheet</label>
              <TextArea id="dx-paste" rows={5} autoGrow={false} value={pasted} onChange={(e) => setPasted(e.target.value)} spellCheck={false}
                placeholder={`Copy the cells, header line included, and paste them here.\n\n${dataset ? dataset.columns.slice(0, 3).map((c) => c.label).join('\t') : ''}`} data-testid="import-paste" />
              <div><Button variant="secondary" size="sm" disabled={!pasted.trim()} onClick={() => accept(pasted, 'Pasted rows')} data-testid="import-paste-use">Use these rows</Button></div>
            </div>
          </div>
          </>
        )}
      </Step>

      {/* ----- 3 ----- */}
      <Step n={3} title="Match columns" done={!!source && !missing.length} locked={step < 3} lockedHint="Add a file to match its columns."
        sub={source ? (missing.length ? `Still to match: ${missing.map((c) => c.label).join(', ')}` : `${matched.length} of ${dataset?.columns.length ?? 0} ${word(dataset?.columns.length ?? 0, 'column')} matched`) : undefined}>
        {dataset && source && (
          <>
            <div className="dx-match" data-testid="import-match">
              {dataset.columns.map((c) => {
                const v = mapping[c.key] ?? -1;
                const need = !!c.required && v < 0;
                return (
                  <div key={c.key} className="dx-match-row" data-missing={need}>
                    <label htmlFor={`dx-map-${c.key}`}>
                      <span className="dx-expected-name">{c.label}{c.required && <Chip className="chip-gold">Required</Chip>}</span>
                      {c.hint && <span className="muted small">{c.hint}</span>}
                    </label>
                    <div>
                      <select id={`dx-map-${c.key}`} value={v} onChange={(e) => setMatch(c.key, Number(e.target.value))} disabled={busy} aria-invalid={need || undefined} data-testid={`import-map-${c.key}`}>
                        <option value={-1}>{c.required ? 'Choose a column…' : 'Not in my file'}</option>
                        {source.table.headers.map((h, i) => <option key={i} value={i}>{h}</option>)}
                      </select>
                      {need && <div className="small dx-warn">Needed before you can continue.</div>}
                    </div>
                  </div>
                );
              })}
            </div>
            <p className="small muted dx-note" data-testid="import-unused">
              {unused.length ? `${unused.length} ${word(unused.length, 'column')} in your file ${unused.length === 1 ? 'is' : 'are'} not used and will be ignored: ${unused.slice(0, 8).join(', ')}${unused.length > 8 ? '…' : ''}.` : 'Every column in your file is used.'}
            </p>
            <h3 className="dx-sub-h">The first {Math.min(5, source.table.rows.length)} {word(Math.min(5, source.table.rows.length), 'row')} as they will be read</h3>
            {matched.length ? (
              <div className="table-wrap dx-preview" tabIndex={0} role="region" aria-label="First rows of your file" data-testid="import-sample">
                <table className="table">
                  <thead><tr><th>Row</th>{matched.map((c) => <th key={c.key}>{c.label}</th>)}</tr></thead>
                  <tbody>
                    {rows.slice(0, 5).map((r, i) => (
                      <tr key={i}><td className="muted tnum">{source.table.rowNumbers[i]}</td>{matched.map((c) => <td key={c.key}>{r[c.key] ? (c.key === 'password' ? '••••••••' : r[c.key]) : <span className="dx-dash">—</span>}</td>)}</tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <p className="muted small">Match at least one column to see your rows.</p>}
          </>
        )}
      </Step>

      {/* ----- 4 ----- */}
      <Step n={4} title="Check" done={!!checked} locked={step < 4} lockedHint="Match the required columns first."
        sub={checked ? `${checked.ok.toLocaleString()} ready · ${checked.skipped.toLocaleString()} will be skipped · ${checked.errors.toLocaleString()} with problems` : 'A trial run that reads every row and saves nothing.'}>
        {dataset && source && (
          <>
            <div className="dx-action">
              <Button variant={checked ? 'secondary' : 'primary'} onClick={runCheck} loading={check.isPending} disabled={busy} data-testid="import-check">{checked ? 'Check again' : 'Check file'}</Button>
              <span className="muted small">Nothing is saved by a check. It only tells you what would happen to each of the {rows.length.toLocaleString()} {word(rows.length, 'row')}.</span>
            </div>
            {checked && (
              <div data-testid="import-check-result">
                <Summary result={checked} labels={['Ready', 'Will be skipped', 'Problems']} />
                {!checked.errors && !checked.skipped && <p className="small dx-ok"><IconCheck width={14} height={14} /> Every row is ready to import.</p>}
                <Issues result={checked} source={source} mapping={mapping} dataset={dataset} title="Rows to look at" bare />
              </div>
            )}
          </>
        )}
      </Step>

      {/* ----- 5 ----- */}
      <Step n={5} title="Import" locked={step < 5} lockedHint="Check the file first.">
        {checked && (
          <div className="dx-action">
            <Button variant="primary" size="lg" onClick={runImport} loading={save.isPending} disabled={busy || !checked.ok} data-testid="import-run">Import {checked.ok.toLocaleString()} {word(checked.ok, 'row')}</Button>
            <span className="muted small" data-testid="import-run-note">
              {!checked.ok ? 'No rows are ready to import. Fix the problems above in your spreadsheet, then add the file again.'
                : checked.errors ? `The ${checked.errors.toLocaleString()} ${word(checked.errors, 'row')} with problems will not be imported. Everything else will.`
                : checked.skipped ? `The ${checked.skipped.toLocaleString()} skipped ${word(checked.skipped, 'row')} will be left as ${checked.skipped === 1 ? 'it is' : 'they are'}.`
                : 'This saves the rows to Dream Coach.'}
            </span>
          </div>
        )}
      </Step>
    </div>
  );
}

function Step({ n, title, sub, done, locked, lockedHint, children }: { n: number; title: string; sub?: ReactNode; done?: boolean; locked?: boolean; lockedHint?: string; children?: ReactNode }) {
  return (
    <Card soft={locked} className="dx-step" data-locked={locked || undefined} data-testid={`import-step-${n}`} aria-disabled={locked || undefined}>
      <div className="dx-step-head">
        <span className={`dx-step-n${done ? ' done' : ''}`}>{done ? <IconCheck /> : n}</span>
        <div className="grow">
          <h2 className="card-title" tabIndex={-1}><span className="sr-only">Step {n}: </span>{title}</h2>
          {(locked ? lockedHint : sub) && <div className="card-sub">{locked ? lockedHint : sub}</div>}
        </div>
      </div>
      {!locked && children && <div className="dx-step-body">{children}</div>}
    </Card>
  );
}

function Summary({ result, labels }: { result: ImportResult; labels: [string, string, string] }) {
  return (
    <div className="dx-sum" data-testid="import-summary">
      <div className="dx-sum-tile" data-tone="ok"><b className="tnum" data-testid="import-sum-ok">{result.ok.toLocaleString()}</b><span>{labels[0]}</span></div>
      <div className="dx-sum-tile" data-tone={result.skipped ? 'skip' : 'none'}><b className="tnum" data-testid="import-sum-skipped">{result.skipped.toLocaleString()}</b><span>{labels[1]}</span></div>
      <div className="dx-sum-tile" data-tone={result.errors ? 'error' : 'none'}><b className="tnum" data-testid="import-sum-errors">{result.errors.toLocaleString()}</b><span>{labels[2]}</span></div>
    </div>
  );
}

/** The rows that were skipped or had a problem; rows that are fine are only counted. */
function Issues({ result, source, mapping, dataset, title, bare }: { result: ImportResult; source: Source; mapping: Mapping; dataset: ImportDataset; title: string; bare?: boolean }) {
  const [all, setAll] = useState(false);
  const issues = result.rows.filter((r) => r.status !== 'ok');
  if (!issues.length) return null;
  // What the row is about: the first matched column (a name or an email, usually).
  const idCol = dataset.columns.find((c) => (mapping[c.key] ?? -1) >= 0 && c.key !== 'password');
  const shown = all ? issues : issues.slice(0, SHOWN_ISSUES);
  const body = (
    <>
      <div className="dx-sec-head">
        <h3 className="dx-sub-h">{title} <span className="muted tnum">{issues.length.toLocaleString()}</span></h3>
        <span className="muted small">Row numbers are the rows of your spreadsheet (row 1 is the header).</span>
      </div>
      <div className="table-wrap dx-scroll" tabIndex={0} role="region" aria-label={title} data-testid="import-issues">
        <table className="table table-stack dx-stack">
          <thead><tr><th>Row</th>{idCol && <th>{idCol.label}</th>}<th>Result</th><th>What happened</th></tr></thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.row} data-testid="import-issue" data-status={r.status}>
                <td className="tnum" data-label="Row">{source.table.rowNumbers[r.row - 1] ?? r.row}</td>
                {idCol && <td className="dx-id" data-label={idCol.label}>{source.table.rows[r.row - 1]?.[mapping[idCol.key]!] || <span className="dx-dash">—</span>}</td>}
                <td data-label="Result">{r.status === 'error' ? <Chip className="dx-chip-problem">Problem</Chip> : <Chip className="chip-muted">Skipped</Chip>}</td>
                <td className="dx-msg" data-label="Why">{r.message}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {issues.length > shown.length && <div className="dx-more"><Button size="sm" variant="secondary" onClick={() => setAll(true)} data-testid="import-issues-all">Show all {issues.length.toLocaleString()}</Button></div>}
    </>
  );
  return bare ? <div className="dx-issues">{body}</div> : <Card>{body}</Card>;
}
