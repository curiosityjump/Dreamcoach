/**
 * A small RFC 4180 CSV reader and writer for the Director's Data page.
 *
 * Reads: quoted fields, doubled quotes inside quoted fields, line breaks inside quoted fields,
 * CRLF / LF / lone CR record ends, a leading byte-order mark, and comma-, semicolon- or
 * tab-separated files (detected from the header line). Self-checks live in `csv.check.ts`.
 */

export type Delimiter = ',' | ';' | '\t';
export const DELIMITER_LABEL: Record<Delimiter, string> = { ',': 'comma', ';': 'semicolon', '\t': 'tab' };

const stripBom = (text: string) => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

/** Which separator the header line uses: the one that appears most often outside quotes. */
export function detectDelimiter(text: string): Delimiter {
  const s = stripBom(text);
  const counts: Record<Delimiter, number> = { ',': 0, ';': 0, '\t': 0 };
  let inQuotes = false;
  let seen = false; // a non-empty line has started
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (inQuotes) {
      if (ch === '"') { if (s[i + 1] === '"') i++; else inQuotes = false; }
      continue;
    }
    if (ch === '"') { inQuotes = true; seen = true; }
    else if (ch === '\n' || ch === '\r') { if (seen) break; }
    else { seen = true; if (ch === ',' || ch === ';' || ch === '\t') counts[ch]++; }
  }
  // Ties go to the comma, then the semicolon.
  if (counts['\t'] > counts[','] && counts['\t'] > counts[';']) return '\t';
  if (counts[';'] > counts[',']) return ';';
  return ',';
}

/** Every record in the text, as written (nothing trimmed, blank lines kept as `['']`). */
export function parseCsv(text: string, delimiter: Delimiter = detectDelimiter(text)): string[][] {
  const s = stripBom(text);
  const records: string[][] = [];
  let record: string[] = [];
  let field = '';
  let inQuotes = false;
  let quoted = false; // the current field began with a quote
  let pending = false; // something of the current record has been read
  const endField = () => { record.push(field); field = ''; quoted = false; };
  const endRecord = () => { endField(); records.push(record); record = []; pending = false; };
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (inQuotes) {
      if (ch !== '"') field += ch;
      else if (s[i + 1] === '"') { field += '"'; i++; }
      else inQuotes = false;
      continue;
    }
    if (ch === '"' && field === '' && !quoted) { inQuotes = true; quoted = true; pending = true; }
    else if (ch === delimiter) { endField(); pending = true; }
    else if (ch === '\n') endRecord();
    else if (ch === '\r') { if (s[i + 1] === '\n') i++; endRecord(); }
    else { field += ch; pending = true; }
  }
  if (pending || inQuotes) endRecord(); // last record without a closing line break
  return records;
}

export interface CsvTable {
  delimiter: Delimiter;
  headers: string[];
  /** Data rows: trimmed, as wide as the header, with fully empty rows dropped. */
  rows: string[][];
  /** For each data row, its row number in the spreadsheet (the header is row 1). */
  rowNumbers: number[];
}

/** Header + data rows ready to be matched to columns. */
export function toTable(text: string): CsvTable {
  const delimiter = detectDelimiter(text);
  const records = parseCsv(text, delimiter).map((r) => r.map((c) => c.trim()));
  const first = records.findIndex((r) => r.some((c) => c !== ''));
  if (first < 0) return { delimiter, headers: [], rows: [], rowNumbers: [] };
  const head = records[first]!;
  // Columns that only ever hold empty cells at the far right (a trailing separator) are not columns.
  let width = head.length;
  while (width > 1 && head[width - 1] === '' && records.every((r) => (r[width - 1] ?? '') === '')) width--;
  const headers = head.slice(0, width).map((h, i) => h || `Column ${i + 1}`);
  const rows: string[][] = [];
  const rowNumbers: number[] = [];
  for (let i = first + 1; i < records.length; i++) {
    const r = records[i]!;
    if (!r.some((c) => c !== '')) continue;
    rows.push(Array.from({ length: width }, (_, c) => r[c] ?? ''));
    rowNumbers.push(i - first + 1);
  }
  return { delimiter, headers, rows, rowNumbers };
}

/** One CSV cell: quoted only when it has to be. */
export function csvCell(value: string): string {
  return /[",;\t\r\n]/.test(value) || value !== value.trim() ? `"${value.replace(/"/g, '""')}"` : value;
}
/** A CSV file body (CRLF line ends). Add `BOM` in front when saving so spreadsheets read accents. */
export const toCsv = (rows: string[][]): string => rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
export const BOM = '﻿';

/** Text of a file a spreadsheet saved: UTF-8 (with or without BOM), UTF-16, or else Windows-1252. */
export function decodeBytes(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { return new TextDecoder('windows-1252').decode(bytes); }
}

/* ---------- Matching file headers to import columns ---------- */

export interface MatchColumn { key: string; label: string }
const norm = (s: string) => s.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '');
const NOISE = /\b(address|dreamer|dreamers|the|of|a|an|no|number|full|percent|pct)\b/g;
/** Normalised without words that rarely change which column is meant ("email address", "dreamer email"). */
const loose = (s: string) => norm(s.toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/[_\-./%#]+/g, ' ').replace(/\be mail\b/g, 'email').replace(NOISE, ' '));

function score(header: string, col: MatchColumn): number {
  const h = norm(header);
  if (!h) return 0;
  const names = [col.key, col.label, col.label.replace(/\([^)]*\)/g, ' ')];
  if (names.some((n) => norm(n) === h)) return 4;
  const hl = loose(header);
  const loosened = names.map(loose).filter(Boolean);
  if (hl && loosened.includes(hl)) return 3;
  // "Org name" for org, "Coach's email" for coach_email: one name inside the other.
  if (hl.length >= 3 && loosened.some((n) => n.length >= 3 && (hl.includes(n) || n.includes(hl)))) return 1;
  return 0;
}

/** For each import column, the index of the file header that best matches it, or -1. A header is used once. */
export function autoMatch(columns: MatchColumn[], headers: string[]): Record<string, number> {
  const pairs: { key: string; index: number; score: number; order: number }[] = [];
  columns.forEach((col, c) => headers.forEach((h, index) => {
    const s = score(h, col);
    if (s > 0) pairs.push({ key: col.key, index, score: s, order: c * 10000 + index });
  }));
  pairs.sort((a, b) => b.score - a.score || a.order - b.order);
  const out: Record<string, number> = Object.fromEntries(columns.map((c) => [c.key, -1]));
  const used = new Set<number>();
  for (const p of pairs) {
    if (out[p.key] !== -1 || used.has(p.index)) continue;
    out[p.key] = p.index;
    used.add(p.index);
  }
  return out;
}
