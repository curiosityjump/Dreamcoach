/**
 * Sorting a results table by one column. The server's tables mix numbers ("7.5"), signed changes ("+2", "−1"),
 * percentages ("40%"), counts with context ("4 of 5", "7 (3 Dec 2026)"), days and months ("16 Apr 2026", "Apr 2026",
 * "Target 24 Dec 2026") and words; a cell that starts with a day or month sorts by date, one that starts with a number
 * by that number, anything else by its words. Empty cells always go last. A closing summary row ("Average of
 * 11", "All coaches") stays at the bottom, where the server put it.
 */
export type SortCell = string | number | null | undefined;
export type SortDir = 'asc' | 'desc';

const LEADING_NUMBER = /^\s*([+−-]?)(\d+(?:[.,]\d+)?)/;

/** The number a cell starts with, or null when it starts with words. */
export function leadingNumber(v: SortCell): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (v == null) return null;
  const m = LEADING_NUMBER.exec(v);
  if (!m) return null;
  const n = Number(m[2]!.replace(',', '.'));
  return m[1] === '-' || m[1] === '−' ? -n : n;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** "16 Apr 2026", "Apr 2026", "Target 24 Dec 2026 (missed)", "target Jan 2027": a day or month, after at most a few words. */
const WORDS_DATE = /^\s*(?:[A-Za-z]+:? ){0,3}?(?:(\d{1,2}) )?(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?) (\d{4})\b/i;
const ISO_DATE = /^\s*(\d{4})-(\d{2})(?:-(\d{2}))?\b/;

/** The day (or month) a cell starts with, as a sortable number (yyyymmdd; a month alone sorts before its days), or null. */
export function leadingDate(v: SortCell): number | null {
  if (typeof v !== 'string') return null;
  const iso = ISO_DATE.exec(v);
  if (iso) return Number(iso[1]) * 10_000 + Number(iso[2]) * 100 + Number(iso[3] ?? 0);
  const m = WORDS_DATE.exec(v);
  if (!m) return null;
  return Number(m[3]) * 10_000 + (MONTHS.indexOf(m[2]!.slice(0, 3).toLowerCase()) + 1) * 100 + Number(m[1] ?? 0);
}

const SUMMARY = /^(average|all |total|everyone|across|team total|no one assigned)/i;
/** The last row is a summary of the rows above it. */
export const isSummaryRow = (row: SortCell[], index: number, count: number) => index === count - 1 && count > 2 && typeof row[0] === 'string' && SUMMARY.test(row[0]);

export function compareCells(a: SortCell, b: SortCell): number {
  const empty = (v: SortCell) => v == null || v === '' || v === '—';
  if (empty(a) || empty(b)) return empty(a) === empty(b) ? 0 : empty(a) ? 1 : -1;
  // Dates first: "16 Apr 2026" starts with a number, but sorting by its day of the month would be nonsense.
  const da = leadingDate(a), db = leadingDate(b);
  if (da != null && db != null && da !== db) return da - db;
  if (da != null && db == null) return -1;
  if (da == null && db != null) return 1;
  const na = leadingNumber(a), nb = leadingNumber(b);
  if (na != null && nb != null && na !== nb) return na - nb;
  if (na != null && nb == null) return -1;
  if (na == null && nb != null) return 1;
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

/** Rows sorted by a column; a summary row stays last. Stable: equal rows keep the server's order. */
export function sortRows<R extends SortCell[]>(rows: R[], column: number | null, dir: SortDir): R[] {
  if (column == null) return rows;
  const pinned = rows.length && isSummaryRow(rows[rows.length - 1]!, rows.length - 1, rows.length) ? rows[rows.length - 1]! : null;
  const body = (pinned ? rows.slice(0, -1) : rows).map((r, i) => ({ r, i }));
  body.sort((x, y) => {
    const c = compareCells(x.r[column], y.r[column]);
    // Empty cells stay last in both directions.
    const emptyX = x.r[column] == null || x.r[column] === '' || x.r[column] === '—';
    const emptyY = y.r[column] == null || y.r[column] === '' || y.r[column] === '—';
    if (emptyX !== emptyY) return emptyX ? 1 : -1;
    return (dir === 'asc' ? c : -c) || x.i - y.i;
  });
  const out = body.map((x) => x.r);
  return pinned ? [...out, pinned] : out;
}
