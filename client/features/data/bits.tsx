import type { SVGProps } from 'react';

/* Icons only this page needs, drawn like the ones in components/icons.tsx. */
type P = SVGProps<SVGSVGElement>;
const base = (p: P): P => ({ width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, ...p });
export const IconDownload = (p: P) => (<svg {...base(p)}><path d="M12 4v11" /><path d="M7 11l5 5 5-5" /><path d="M5 20h14" /></svg>);
export const IconUpload = (p: P) => (<svg {...base(p)}><path d="M12 16V5" /><path d="M7 9l5-5 5 5" /><path d="M5 20h14" /></svg>);
export const IconFile = (p: P) => (<svg {...base(p)}><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z" /><path d="M14 3v5h5" /><path d="M9 13h6M9 17h6" /></svg>);

/** Save text as a file from the browser. */
export function downloadText(filename: string, text: string, type = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** YYYY-MM-DD in the browser's time zone, `daysAgo` days back. */
export function localDay(daysAgo = 0): string {
  const d = new Date(Date.now() - daysAgo * 86400000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** "row" or "rows" — just the word, for counts that are formatted separately. */
export const word = (n: number, one: string, many = `${one}s`) => (n === 1 ? one : many);
