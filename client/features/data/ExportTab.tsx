import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { DummyDataMark, DummyDataSwitch, useDummyData } from '@/features/shared/DummyData';
import { Button, Card, CardHead, EmptyState, Field, Skeleton, TextInput } from '@/components/ui';
import { IconChevronDown, IconGrid } from '@/components/icons';
import { useToast } from '@/components/toast';
import { errorMessage } from '@/api/client';
import { useOrgs } from '@/api/adminHooks';
import { exportUrl, useExportDatasets, useExportPreview, type ExportOptions } from '@/api/teamHooks';
import type { ExportDataset } from '@shared/types';
import { IconDownload, word } from './bits';

/** A Director's layout for one dataset: every column in their order, and the ones switched off. */
interface Layout { order: string[]; off: string[] }
const LS_KEY = (dataset: string) => `dc.data.export.${dataset}`;

function loadLayout(d: ExportDataset): Layout {
  const keys = d.columns.map((c) => c.key);
  let saved: Partial<Layout> = {};
  try { saved = JSON.parse(localStorage.getItem(LS_KEY(d.key)) ?? '{}') as Partial<Layout>; } catch { /* nothing remembered */ }
  const savedOrder = Array.isArray(saved.order) ? saved.order.filter((k) => keys.includes(k)) : [];
  const order = [...new Set(savedOrder), ...keys.filter((k) => !savedOrder.includes(k))];
  const off = Array.isArray(saved.off) ? saved.off.filter((k) => keys.includes(k)) : [];
  return { order, off };
}
function saveLayout(d: ExportDataset, l: Layout) {
  try {
    const isDefault = !l.off.length && l.order.every((k, i) => d.columns[i]?.key === k);
    if (isDefault) localStorage.removeItem(LS_KEY(d.key)); else localStorage.setItem(LS_KEY(d.key), JSON.stringify(l));
  } catch { /* storage unavailable: the layout simply is not remembered */ }
}

export function ExportTab({ active }: { active: boolean }) {
  const datasets = useExportDatasets();
  const [params, setParams] = useSearchParams();
  const list = datasets.data ?? [];
  const selected = list.find((d) => d.key === params.get('dataset')) ?? list[0] ?? null;
  const select = (key: string) => {
    const next = new URLSearchParams(params);
    next.set('dataset', key);
    setParams(next, { replace: true });
  };

  if (datasets.isLoading) return <div className="dx-export"><Skeleton h={320} /><Skeleton h={420} /></div>;
  if (datasets.isError) return <div className="callout callout-muted" data-testid="export-error"><span>{errorMessage(datasets.error)}</span><Button size="sm" variant="secondary" onClick={() => void datasets.refetch()}>Try again</Button></div>;
  if (!selected) return <Card><EmptyState icon={<IconGrid />} title="Nothing to export yet">Once people start using Dream Coach, their shared data can be exported here.</EmptyState></Card>;

  return (
    <div className="dx-export">
      <nav className="dx-datasets" aria-label="What to export">
        <div className="dx-ds-pick">
          <Field label="What to export" htmlFor="dx-ds-select">
            <select id="dx-ds-select" value={selected.key} onChange={(e) => select(e.target.value)} data-testid="export-dataset-select">
              {list.map((d) => <option key={d.key} value={d.key}>{d.label} ({d.rows.toLocaleString()})</option>)}
            </select>
          </Field>
        </div>
        <ul className="dx-ds-list">
          {list.map((d) => (
            <li key={d.key}>
              <button type="button" className="dx-ds" aria-current={d.key === selected.key ? 'true' : undefined} onClick={() => select(d.key)} data-testid={`export-dataset-${d.key}`}>
                <span className="dx-ds-top"><b>{d.label}</b><span className="dx-ds-n tnum">{d.rows.toLocaleString()}</span></span>
                <span className="dx-ds-desc">{d.description}</span>
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <DatasetExport key={selected.key} dataset={selected} active={active} />
    </div>
  );
}

function DatasetExport({ dataset, active }: { dataset: ExportDataset; active: boolean }) {
  const { toast } = useToast();
  const hasOrg = dataset.filters.includes('org');
  const hasDates = dataset.filters.includes('dates');
  const hasDummy = dataset.filters.includes('dummy');
  const orgs = useOrgs(hasOrg);
  const [layout, setLayout] = useState<Layout>(() => loadLayout(dataset));
  const [orgId, setOrgId] = useState<number | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  // Dummy accounts follow the one "Include dummy data" switch (#189); a download link carries it as includeDummy=1.
  const includeDummy = useDummyData().on;
  useEffect(() => saveLayout(dataset, layout), [dataset, layout]);

  const byKey = useMemo(() => new Map(dataset.columns.map((c) => [c.key, c])), [dataset]);
  const chosen = layout.order.filter((k) => !layout.off.includes(k));
  const isDefault = !layout.off.length && layout.order.every((k, i) => dataset.columns[i]?.key === k);
  const datesBackwards = !!from && !!to && from > to;
  const options: ExportOptions = { columns: chosen, orgId: hasOrg ? orgId : null, from: hasDates ? from : '', to: hasDates ? to : '', includeDummy: hasDummy && includeDummy };
  const filtered = options.orgId != null || !!options.from || !!options.to;
  const preview = useExportPreview(active && chosen.length ? dataset.key : null, options);
  const total = chosen.length && preview.data ? preview.data.total : filtered ? null : dataset.rows;

  const toggle = (key: string) => setLayout((l) => ({ ...l, off: l.off.includes(key) ? l.off.filter((k) => k !== key) : [...l.off, key] }));
  const move = (key: string, by: -1 | 1) => setLayout((l) => {
    const i = l.order.indexOf(key);
    const j = i + by;
    if (i < 0 || j < 0 || j >= l.order.length) return l;
    const order = [...l.order];
    [order[i], order[j]] = [order[j]!, order[i]!];
    return { ...l, order };
  });

  return (
    <div className="dx-detail" data-testid="export-detail">
      <Card>
        <CardHead title={dataset.label} sub={dataset.description} />
        <div className="dx-setup">
          <section aria-labelledby="dx-cols-h">
            <div className="dx-sec-head">
              <h3 id="dx-cols-h">Columns <span className="muted tnum" data-testid="export-column-count">{chosen.length} of {dataset.columns.length}</span></h3>
              <div className="row">
                <Button size="sm" variant="ghost" onClick={() => setLayout((l) => ({ ...l, off: [] }))} disabled={!layout.off.length} aria-label="All columns" data-testid="export-cols-all">All</Button>
                <Button size="sm" variant="ghost" onClick={() => setLayout((l) => ({ ...l, off: [...l.order] }))} disabled={!chosen.length} aria-label="None of the columns" data-testid="export-cols-none">None</Button>
                <Button size="sm" variant="ghost" onClick={() => { setLayout({ order: dataset.columns.map((c) => c.key), off: [] }); toast('Back to the standard columns and order.', 'info'); }} disabled={isDefault} aria-label="Reset columns and order" data-testid="export-cols-reset">Reset</Button>
              </div>
            </div>
            <ol className="dx-cols" data-testid="export-columns">
              {layout.order.map((key, i) => {
                const on = !layout.off.includes(key);
                const label = byKey.get(key)?.label ?? key;
                return (
                  <li key={key} className="dx-col" data-on={on} data-testid={`export-col-${key}`}>
                    <label className="dx-col-label">
                      <input type="checkbox" checked={on} onChange={() => toggle(key)} data-testid={`export-col-check-${key}`} />
                      <span>{label}</span>
                    </label>
                    <span className="dx-col-move">
                      <button type="button" className="dx-move dx-move-up" onClick={() => move(key, -1)} disabled={i === 0} aria-label={`Move ${label} up`} title="Move up" data-testid={`export-col-up-${key}`}><IconChevronDown /></button>
                      <button type="button" className="dx-move" onClick={() => move(key, 1)} disabled={i === layout.order.length - 1} aria-label={`Move ${label} down`} title="Move down" data-testid={`export-col-down-${key}`}><IconChevronDown /></button>
                    </span>
                  </li>
                );
              })}
            </ol>
            <p className="muted small dx-note">The file follows this order. Your choice is remembered on this device.</p>
          </section>

          <section aria-labelledby="dx-filters-h" className="dx-filters">
            <h3 id="dx-filters-h">Filters</h3>
            {!hasOrg && !hasDates && <p className="muted small">This export always contains every row.</p>}
            {hasOrg && (
              <Field label="Org" htmlFor="dx-org">
                <select id="dx-org" value={orgId ?? ''} onChange={(e) => setOrgId(e.target.value ? Number(e.target.value) : null)} data-testid="export-org">
                  <option value="">All orgs</option>
                  {(orgs.data ?? []).map((o) => <option key={o.id} value={o.id}>{o.name}{o.archivedAt ? ' (archived)' : ''}</option>)}
                </select>
              </Field>
            )}
            {hasOrg && orgs.isError && <p className="small dx-warn">The list of orgs could not be loaded. {errorMessage(orgs.error)}</p>}
            {hasDates && (
              <div className="dx-dates">
                <Field label="From" htmlFor="dx-from"><TextInput id="dx-from" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} data-testid="export-from" /></Field>
                <Field label="To" htmlFor="dx-to"><TextInput id="dx-to" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} data-testid="export-to" /></Field>
              </div>
            )}
            {hasDummy && (
              <div data-testid="export-include-dummy">
                <DummyDataSwitch compact />
                {includeDummy && <p className="muted small dx-note">The file’s name ends “-with-dummy-data” and a last column marks each dummy account’s row. <DummyDataMark /></p>}
              </div>
            )}
            {datesBackwards && <p className="small dx-warn" data-testid="export-dates-warning">“From” is after “To”, so no rows match.</p>}
            {filtered && <div><Button size="sm" variant="secondary" onClick={() => { setOrgId(null); setFrom(''); setTo(''); }} data-testid="export-clear-filters">Clear filters</Button></div>}
          </section>
        </div>
      </Card>

      <Card>
        <div className="dx-preview-head">
          <div>
            <h2 className="card-title">Preview</h2>
            <div className="card-sub" data-testid="export-preview-count" aria-live="polite">
              {!chosen.length ? 'Choose at least one column to see a preview.'
                : preview.data ? (preview.data.total ? `Showing ${Math.min(preview.data.rows.length, preview.data.total).toLocaleString()} of ${preview.data.total.toLocaleString()} ${word(preview.data.total, 'row')}, ${chosen.length} ${word(chosen.length, 'column')} wide` : 'No rows match these filters.')
                : preview.isError ? 'The preview could not be loaded.' : 'Loading…'}
            </div>
          </div>
          <div className="dx-download">
            {chosen.length ? (
              <a className="btn btn-primary" href={exportUrl(dataset.key, options)} download onClick={() => toast(`Your ${dataset.label} export is downloading.`, 'info')} data-testid="export-download"><IconDownload /> Download CSV</a>
            ) : (
              <a className="btn btn-primary dx-disabled" role="link" aria-disabled="true" data-testid="export-download"><IconDownload /> Download CSV</a>
            )}
            <span className="muted small tnum" data-testid="export-download-count">
              {!chosen.length ? 'No columns chosen' : total == null ? 'Counting rows…' : `${total.toLocaleString()} ${word(total, 'row')} · ${chosen.length} ${word(chosen.length, 'column')}`}
            </span>
          </div>
        </div>
        {!chosen.length ? (
          <div className="dx-empty-preview">Tick a column on the left, or choose <button type="button" className="dx-link" onClick={() => setLayout((l) => ({ ...l, off: [] }))}>all columns</button>.</div>
        ) : preview.isError ? (
          <div className="callout callout-muted" data-testid="export-preview-error"><span>{errorMessage(preview.error)}</span><Button size="sm" variant="secondary" onClick={() => void preview.refetch()}>Try again</Button></div>
        ) : !preview.data ? (
          <div className="stack"><Skeleton h={28} /><Skeleton h={28} /><Skeleton h={28} /></div>
        ) : (
          <div className="table-wrap dx-preview" data-stale={preview.isPlaceholderData} tabIndex={0} role="region" aria-label={`Preview of ${dataset.label}`} data-testid="export-preview">
            <table className="table">
              <thead><tr>{preview.data.head.map((h, i) => <th key={preview.data.keys[i]}>{h}</th>)}</tr></thead>
              <tbody>
                {preview.data.rows.map((r, i) => (
                  <tr key={i}>{r.map((v, c) => <td key={c} title={String(v ?? '').length > 40 ? String(v) : undefined}>{v === '' || v == null ? <span className="dx-dash">—</span> : String(v)}</td>)}</tr>
                ))}
                {!preview.data.rows.length && <tr><td colSpan={preview.data.head.length} className="muted">Nothing to show. Try widening the filters.</td></tr>}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
