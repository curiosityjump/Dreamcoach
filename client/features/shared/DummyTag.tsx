import { Chip } from '@/components/ui';

/** The "Dummy" tag on a dummy account (owner decision #188), wherever people are listed. */
export function DummyTag() {
  return <Chip className="chip-dummy" title="A dummy account for practice, left out of every figure" data-testid="dummy-tag">Dummy</Chip>;
}
