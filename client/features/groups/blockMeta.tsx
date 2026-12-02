/** Words, icons and defaults for the parts of a session plan, shared by the editor, the itinerary and the polls. */
import { IconBook, IconChart, IconLock as IconLockSmall, IconSparkle, IconStar } from '@/components/icons';
import type { BlockType, PlanBlock, PollConfig, PollKind, PollReveal, PollState } from '@shared/types';

/** A part as the editor holds it: a plan's part, or a live session's (whose poll also says whether it has been opened). */
export type EditPoll = PollConfig & { state?: PollState };
export type EditBlock = Omit<PlanBlock, 'poll'> & { poll: EditPoll | null };

export const TYPE_LABEL: Record<BlockType, string> = { checkin: 'Check-in', content: 'To talk about', poll: 'Poll', wrapup: 'Wrap-up' };
export const TYPE_ADD: Record<BlockType, { name: string; line: string }> = {
  checkin: { name: 'Check-in', line: 'each person’s own self check-in' },
  content: { name: 'Something to talk about', line: 'a heading, words, prompts or a link' },
  poll: { name: 'Poll', line: 'ask the room a question' },
  wrapup: { name: 'Wrap-up', line: 'rate the session' },
};
export const POLL_KIND_LABEL: Record<PollKind, string> = { single: 'One choice', multi: 'Several choices', scale: '0 to 10', text: 'Short answer' };
export const POLL_KIND_OPTIONS: { value: PollKind; label: string }[] = [
  { value: 'single', label: 'One choice' }, { value: 'multi', label: 'Several' }, { value: 'scale', label: '0 to 10' }, { value: 'text', label: 'Short answer' },
];
export const REVEAL_OPTIONS: { value: PollReveal; label: string }[] = [
  { value: 'after', label: 'The group, after I close it' }, { value: 'live', label: 'The group, as answers come in' }, { value: 'never', label: 'Only me' },
];
export const MAX_PARTS = 30;
export const MAX_OPTIONS = 8;
export const MAX_PROMPTS = 8;

export function TypeIcon({ type }: { type: BlockType }) {
  return type === 'checkin' ? <IconSparkle /> : type === 'poll' ? <IconChart /> : type === 'wrapup' ? <IconStar /> : <IconBook />;
}

const rid = (prefix: string, n: number) => prefix + Math.random().toString(36).slice(2, 2 + n).padEnd(n, '0');
export const newOption = () => ({ id: rid('o', 6), label: '' });
export const newPoll = (): PollConfig => ({ kind: 'single', options: [newOption(), newOption()], lowLabel: '', highLabel: '', showResults: 'after', anonymous: true });

/** A new, empty part. Polls and the wrap-up start locked; the rest start open. */
export function newBlock(type: BlockType): PlanBlock {
  return {
    id: rid('b', 8), type,
    title: type === 'checkin' ? 'Check in' : type === 'wrapup' ? 'Wrap up' : '',
    body: type === 'wrapup' ? 'How valuable was today’s session for you?' : '',
    startsLocked: type === 'poll' || type === 'wrapup',
    prompts: [], link: null,
    poll: type === 'poll' ? newPoll() : null,
  };
}

/** The two sentences a dreamer reads above a poll, before answering: who sees their answer. */
export function audienceLines(poll: Pick<PollConfig, 'showResults' | 'anonymous'>, fac: string, /** How many people are in the room, when known. */ roomSize?: number): [string, string] {
  const first = `${fac} and the Director see your answer with your name.`;
  // "Without names" only hides so much when a handful of people answer: say so rather than promise more than it gives.
  const small = roomSize != null && roomSize < SMALL_ROOM ? ' In a group this small, people may be able to work out who answered what.' : '';
  const second = poll.showResults === 'never' ? 'The rest of the group won’t see anyone’s answers.'
    : poll.anonymous
      ? (poll.showResults === 'live' ? 'The group sees everyone’s answers added together, without names, once you’ve answered.' : 'The group sees everyone’s answers added together, without names, after the poll closes.') + small
      : (poll.showResults === 'live' ? 'The group sees your answer with your name as soon as you send it.' : 'The group sees your answer with your name after the poll closes.');
  return [first, second];
}
/** Below this many people in the room, "without names" comes with a plain warning. */
export const SMALL_ROOM = 5;

/** A poll's settings in a few words, for the facilitator. */
export function settingsLine(poll: PollConfig): string {
  const results = poll.showResults === 'never' ? 'only you see the results' : poll.showResults === 'live' ? 'results shown to the group as answers come in' : 'results shown to the group after closing';
  return `${POLL_KIND_LABEL[poll.kind]} · ${results}${poll.showResults === 'never' ? '' : poll.anonymous ? ' · without names' : ' · with names'}`;
}

export interface BlockProblem { id: string; field: 'title' | 'options' | 'link' | 'list'; message: string }

/** The same rules the server applies when a plan is saved, so the first problem can be shown on its own field. */
export function findProblem(blocks: EditBlock[]): BlockProblem | null {
  if (!blocks.length) return { id: '', field: 'list', message: 'A plan needs at least one part.' };
  if (blocks.length > MAX_PARTS) return { id: '', field: 'list', message: `A plan can have up to ${MAX_PARTS} parts.` };
  for (const b of blocks) {
    if ((b.type === 'content' || b.type === 'poll') && !b.title.trim()) return { id: b.id, field: 'title', message: b.type === 'poll' ? 'Write the poll’s question.' : 'Give every part a title.' };
    if (b.type === 'content' && b.link?.url.trim() && !/^https?:\/\//i.test(b.link.url.trim())) return { id: b.id, field: 'link', message: 'That link doesn’t look right. It should start with https://' };
    if (b.type === 'poll' && b.poll && (b.poll.kind === 'single' || b.poll.kind === 'multi') && !(b.poll.state && b.poll.state !== 'ready')) {
      const labels = b.poll.options.map((o) => o.label.trim().toLowerCase()).filter(Boolean);
      if (labels.length < 2) return { id: b.id, field: 'options', message: 'Give the poll at least two answers to choose from.' };
      if (labels.length > MAX_OPTIONS) return { id: b.id, field: 'options', message: `A poll can have up to ${MAX_OPTIONS} answers.` };
      if (new Set(labels).size !== labels.length) return { id: b.id, field: 'options', message: 'Two answers are the same.' };
    }
  }
  return null;
}

/** Field ids inside the editor, so a problem can be focused. */
export const fieldId = (blockId: string, field: string) => `plan-${field}-${blockId}`;

/** A plan at a glance: its parts as a numbered list (type, title, lock, and for polls the kind). */
export function PartList({ blocks, bodies }: { blocks: EditBlock[]; /** Also show each part's words under its title. */ bodies?: boolean }) {
  return (
    <ol className="plan-outline">
      {blocks.map((b, i) => (
        <li key={b.id} className="plan-outline-item">
          <span className="plan-num" aria-hidden>{i + 1}</span>
          <span className="plan-outline-icon" aria-hidden><TypeIcon type={b.type} /></span>
          <span className="plan-outline-text">
            <span className="plan-outline-title">{b.title}<span className="sr-only"> ({TYPE_LABEL[b.type]})</span>{b.startsLocked && <span className="plan-lock"><IconLockSmall /><span className="sr-only"> Locked until you get to it</span></span>}</span>
            {b.type === 'poll' && b.poll && <span className="muted small"> Poll · {POLL_KIND_LABEL[b.poll.kind].toLowerCase()}</span>}
            {bodies && b.body && <span className="muted small plan-outline-body">{b.body}</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}
