/**
 * The itinerary of a session: every part is a container, stacked top to bottom. The part the facilitator is on is
 * marked "We are here"; pressing a part's header opens its content in place. One part is open at a time.
 */
import type { ReactNode } from 'react';
import { IconChevronDown, IconLock } from '@/components/icons';
import type { GroupSessionRoom } from '@/api/groupHooks';
import { TYPE_LABEL, TypeIcon } from './blockMeta';
import type { SessionBlock } from '@shared/types';

export const partBtnId = (id: string) => `it-btn-${id}`;
export const partPanelId = (id: string) => `it-panel-${id}`;

/** The words of a part, as paragraphs. */
export function PartBody({ text }: { text: string }) {
  if (!text.trim()) return null;
  return <>{text.split(/\n\s*\n/).map((p, i) => <p key={i} className="it-body">{p}</p>)}</>;
}

/** A "something to talk about" part: words, prompts and an optional link. */
export function ContentPanel({ block }: { block: SessionBlock }) {
  const empty = !block.body.trim() && !block.prompts.length && !block.link;
  return (
    <div className="it-content">
      <PartBody text={block.body} />
      {block.prompts.length > 0 && (
        <div className="it-prompts">
          <div className="it-label">To think about</div>
          <ul>{block.prompts.map((p, i) => <li key={i}>{p}</li>)}</ul>
        </div>
      )}
      {block.link && <a className="btn btn-secondary it-link" href={block.link.url} target="_blank" rel="noopener noreferrer">{block.link.label || block.link.url}<span className="sr-only"> (opens in a new tab)</span></a>}
      {empty && <p className="muted it-body">Nothing written for this part. Listen for what comes next.</p>}
    </div>
  );
}

export function Itinerary({ s, openId, onPress, facilitator, lockedNote, lockedText, badges, children }: {
  s: GroupSessionRoom;
  /** The part whose content is showing, if any. */
  openId: string | null;
  onPress: (block: SessionBlock, index: number) => void;
  facilitator?: boolean;
  /** The locked part an attendee just pressed: its sentence shows under the header for a few seconds. */
  lockedNote?: string | null;
  lockedText?: string;
  /** Extra marks in a part's header (people here, "Done"). */
  badges?: (block: SessionBlock) => ReactNode;
  /** The content of the open part. */
  children: (block: SessionBlock, index: number) => ReactNode;
}) {
  const live = s.status === 'live';
  return (
    <ol className="it-list" data-testid="session-flow">
      {s.flow.map((b, i) => {
        const current = live && b.id === s.currentBlockId;
        const shut = !b.canOpen;
        const lockedNow = shut || (live && b.locked && !current);
        const open = openId === b.id && !shut;
        const state = current ? 'current' : lockedNow ? 'locked' : 'open';
        return (
          <li key={b.id} className={`it-part${current ? ' is-current' : ''}${open ? ' is-open' : ''}${lockedNow ? ' is-locked' : ''}`} data-testid="it-part" data-block={b.id} data-state={state}>
            {/* "current-step" names the part the group is on, for the tests that walk a session. */}
            <div className="it-part-in" data-testid={current ? 'current-step' : undefined}>
            <h3 className="it-part-h">
              <button type="button" id={partBtnId(b.id)} className="it-part-btn" aria-expanded={shut ? undefined : open} aria-controls={shut ? undefined : partPanelId(b.id)} aria-disabled={shut || undefined}
                onClick={() => onPress(b, i)} data-testid="it-part-btn">
                <span className="it-num" aria-hidden>{i + 1}</span>
                <span className="it-head-text">
                  <span className="it-kind"><TypeIcon type={b.type} /> <span className="sr-only">Part {i + 1}, </span>{TYPE_LABEL[b.type]}</span>
                  <span className="it-title">{b.title}</span>
                  <span className="it-badges">
                    {current && <span className="it-badge it-here" data-testid="it-here"><span className="it-here-dot" aria-hidden /> We are here</span>}
                    {lockedNow && <span className="it-badge it-locked" data-testid="it-locked"><IconLock /> {facilitator ? 'Locked for dreamers' : 'Locked'}</span>}
                    {b.poll && b.poll.state === 'open' && live && <span className="it-badge it-poll-open">Poll open</span>}
                    {b.poll && b.poll.state === 'closed' && <span className="it-badge it-poll-closed">Poll closed</span>}
                    {badges?.(b)}
                  </span>
                </span>
                {!shut && <span className="it-chev" aria-hidden><IconChevronDown /></span>}
              </button>
            </h3>
            {shut && lockedNote === b.id && <p className="it-locked-note" data-testid="it-locked-note">{lockedText}</p>}
            {open && (
              <div id={partPanelId(b.id)} role="region" aria-labelledby={partBtnId(b.id)} className="it-panel" data-testid="it-panel">
                {children(b, i)}
              </div>
            )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
