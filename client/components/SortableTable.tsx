/**
 * A results table whose columns sort on a click: our own small component (no table library). The first column is
 * the row's name. The table scrolls sideways inside its own box, so a wide table never widens the page on a phone.
 */
import { useMemo, useState } from 'react';
import { sortRows, type SortCell, type SortDir } from '@/lib/sortRows';

const NUMERIC = /^[+−-]?\d+(\.\d+)?%?( points)?$/;
const isNumeric = (v: SortCell) => typeof v === 'number' || (typeof v === 'string' && NUMERIC.test(v));

export function SortableTable({ columns, rows, label, testId }: { columns: string[]; rows: SortCell[][]; label: string; testId?: string }) {
  const [sort, setSort] = useState<{ col: number; dir: SortDir } | null>(null);
  const shown = useMemo(() => sortRows(rows, sort?.col ?? null, sort?.dir ?? 'asc'), [rows, sort]);
  const numericCol = useMemo(() => columns.map((_, i) => i > 0 && rows.length > 0 && rows.every((r) => isNumeric(r[i]) || r[i] == null)), [columns, rows]);
  // First click: high to low for figures, A to Z for words. A second click turns it round; a third goes back to the server's order.
  const next = (col: number) => setSort((cur) => {
    const first: SortDir = numericCol[col] ? 'desc' : 'asc';
    if (!cur || cur.col !== col) return { col, dir: first };
    if (cur.dir === first) return { col, dir: first === 'asc' ? 'desc' : 'asc' };
    return null;
  });
  const sortName = sort ? `Sorted by ${columns[sort.col]}, ${sort.dir === 'asc' ? (numericCol[sort.col] ? 'low to high' : 'A to Z') : numericCol[sort.col] ? 'high to low' : 'Z to A'}.` : '';

  return (
    <div className="ask-table-scroll explore-table-scroll" tabIndex={0} role="group" aria-label={`Table: ${label}`} data-testid={testId}>
      <table className="table ask-table explore-table">
        <caption className="sr-only">{label}. {sortName || 'Choose a column heading to sort.'}</caption>
        <thead>
          <tr>
            {columns.map((c, i) => {
              const active = sort?.col === i;
              return (
                <th key={i} scope="col" className={numericCol[i] ? 'num' : undefined} aria-sort={active ? (sort!.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
                  <button type="button" className="explore-sort" onClick={() => next(i)} data-testid="explore-sort">
                    <span>{c}</span>
                    <span className={`explore-sort-mark${active ? ' on' : ''}`} aria-hidden>{active ? (sort!.dir === 'asc' ? '▲' : '▼') : '↕'}</span>
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {shown.length === 0 && <tr><td colSpan={columns.length} className="muted">Nothing to show.</td></tr>}
          {shown.map((row, r) => (
            <tr key={r}>
              {row.map((cell, c) => (c === 0
                ? <th key={c} scope="row">{cell ?? '—'}</th>
                : <td key={c} className={isNumeric(cell) ? 'num' : typeof cell === 'string' && cell.length > 80 ? 'ask-text' : undefined}>{cell ?? '—'}</td>))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
