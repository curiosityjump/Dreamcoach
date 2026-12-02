/** The chip row of a dream (timeline, status, focus, Only me, life area) and the dream <select> used by pickers. */
import { AREA_META, STATUS_META, TIMEFRAME_META, timelineLabel } from '@shared/dreams';
import type { Dream } from '@shared/types';
import { Chip } from '@/components/ui';
import { IconCalendar, IconCheck, IconLock, IconStar } from '@/components/icons';
import { fmtDate } from '@/lib/format';
import { pickerGroups, type DreamRef } from './dreamList';

export type DreamChipFields = Pick<Dream, 'horizon' | 'targetMonth' | 'timeframe' | 'status' | 'achievedAt' | 'isFocus'> & Partial<Pick<Dream, 'isPrivate' | 'lifeArea'>>;

/** The gold "Living it · Sep 16" chip. */
export function LivingItChip({ achievedAt, compact }: { achievedAt: string; compact?: boolean }) {
  return (
    <Chip className="dd-achieved" title={`Living it since ${fmtDate(achievedAt, { month: 'long', day: 'numeric', year: 'numeric' })}`} data-testid="dream-chip-living">
      <IconCheck />
      {compact ? STATUS_META.achieved.label : `${STATUS_META.achieved.label} · ${fmtDate(achievedAt)}`}
    </Chip>
  );
}

export function TimelineChip({ dream }: { dream: Pick<Dream, 'horizon' | 'targetMonth' | 'timeframe' | 'achievedAt'> }) {
  return (
    <Chip className="dd-chip-timeline" title={dream.targetMonth ? TIMEFRAME_META[dream.timeframe].label : undefined} data-testid="dream-chip-timeline">
      <IconCalendar />{timelineLabel(dream)}
    </Chip>
  );
}

/** `privacy`: only the dreamer's own pages pass it. Staff pages never mention privacy. */
export function DreamChips({ dream, privacy = false, focus = true }: { dream: DreamChipFields; privacy?: boolean; focus?: boolean }) {
  return (
    <div className="dd-chips" data-testid="dream-chips">
      <TimelineChip dream={dream} />
      {dream.status === 'achieved' && dream.achievedAt && <LivingItChip achievedAt={dream.achievedAt} />}
      {(dream.status === 'on_hold' || dream.status === 'let_go') && <Chip className="chip-muted" data-testid="dream-chip-status">{STATUS_META[dream.status].label}</Chip>}
      {focus && dream.isFocus && <Chip className="chip-session" data-testid="dream-chip-focus"><IconStar />Focus</Chip>}
      {privacy && dream.isPrivate && <Chip className="chip-private" title="Only you can see this dream" data-testid="dream-chip-private"><IconLock />Only me</Chip>}
      {dream.lifeArea && <Chip data-testid="dream-chip-area">{AREA_META[dream.lifeArea].label}</Chip>}
    </div>
  );
}

/** The <option>s of a dream picker: focus dreams first, then the others; let-go dreams only when already chosen. */
export function DreamOptions({ dreams, selectedId }: { dreams: DreamRef[]; selectedId?: number | null }) {
  const { focus, other } = pickerGroups(dreams, selectedId);
  const opt = (d: DreamRef) => <option key={d.id} value={d.id}>{d.title || 'Untitled dream'}{d.isPrivate ? ' (only me)' : ''}</option>;
  if (!focus.length || !other.length) return <>{[...focus, ...other].map(opt)}</>;
  return (
    <>
      <optgroup label="Focus dreams">{focus.map(opt)}</optgroup>
      <optgroup label="Other dreams">{other.map(opt)}</optgroup>
    </>
  );
}

/** The line under a sharing switch that is fixed on Only me because of its dream. */
export const ONLY_ME_DREAM_LINE = 'Only me, because this dream is only for you.';
