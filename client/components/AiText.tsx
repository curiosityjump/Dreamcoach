import { Fragment, type ReactNode } from 'react';

/** Strips light markdown (bold, italics, headings, inline code) for plain uses such as screen-reader announcements. */
export const plainAiText = (s: string) => s.replace(/\*\*(.+?)\*\*/g, '$1').replace(/(^|\s)[*_](\S.*?\S|\S)[*_](?=\s|[.,;:!?)]|$)/g, '$1$2').replace(/^#{1,6}\s+/gm, '').replace(/`([^`]+)`/g, '$1');

function inline(s: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\*\*(.+?)\*\*|`([^`]+)`/g;
  let last = 0; let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push(s.slice(last, m.index));
    out.push(m[1] !== undefined ? <b key={m.index}>{m[1]}</b> : <code key={m.index}>{m[2]}</code>);
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push(s.slice(last));
  return out.map((n, i) => (typeof n === 'string' ? <Fragment key={`t${i}`}>{plainAiText(n)}</Fragment> : n));
}

/**
 * Shows text written by the AI service: paragraphs, numbered and bulleted lists and bold, so a reply
 * never shows raw "**" or "1." markup. Everything is rendered as text (no HTML is interpreted).
 */
export function AiText({ text, className, testId }: { text: string; className?: string; testId?: string }) {
  const blocks: ReactNode[] = [];
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  let para: string[] = []; let list: { ordered: boolean; items: string[] } | null = null;
  const flushPara = () => { if (para.length) blocks.push(<p key={blocks.length}>{inline(para.join(' '))}</p>); para = []; };
  const flushList = () => {
    if (!list) return;
    const items = list.items.map((it, i) => <li key={i}>{inline(it)}</li>);
    blocks.push(list.ordered ? <ol key={blocks.length}>{items}</ol> : <ul key={blocks.length}>{items}</ul>);
    list = null;
  };
  for (const raw of lines) {
    const line = raw.trim();
    const ol = /^\d+[.)]\s+(.*)$/.exec(line); const ul = /^[-*•]\s+(.*)$/.exec(line);
    if (!line) { flushPara(); flushList(); continue; }
    if (ol || ul) {
      flushPara();
      const ordered = !!ol;
      if (list && list.ordered !== ordered) flushList();
      if (!list) list = { ordered, items: [] };
      list.items.push((ol ?? ul)![1]!);
      continue;
    }
    flushList();
    para.push(line.replace(/^#{1,6}\s+/, ''));
  }
  flushPara(); flushList();
  return <div className={['ai-text', className].filter(Boolean).join(' ')} data-testid={testId}>{blocks}</div>;
}
