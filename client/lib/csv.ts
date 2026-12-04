/**
 * A table as CSV, and a download of it. Our own few lines (RFC 4180 quoting), no library.
 *
 * Text that a spreadsheet would run as a formula (starting with =, +, -, @, a tab or a return) gets a leading
 * apostrophe, unless it is plainly a number such as "+2" or "-1.5", which stays as it is.
 */
type Cell = string | number | null | undefined;

const PLAIN_NUMBER = /^[+−-]?\d+(\.\d+)?%?( points)?$/;

export function csvCell(v: Cell): string {
  if (v == null) return '';
  let s = typeof v === 'number' ? String(v) : v;
  if (/^[=+\-@\t\r]/.test(s) && !PLAIN_NUMBER.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(columns: string[], rows: Cell[][]): string {
  return [columns, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
}

/** A file name from a title: letters, digits and dashes only. */
export const csvFileName = (title: string) => `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'table'}.csv`;

/** Save the CSV in the browser. The byte-order mark makes spreadsheet programs read names with accents correctly. */
export function downloadCsv(fileName: string, csv: string): void {
  const url = URL.createObjectURL(new Blob(['﻿', csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
