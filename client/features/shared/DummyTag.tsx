import { Chip } from '@/components/ui';

/** The "Dummy" tag on a dummy account (owner decisions #188, #189), wherever a dummy account or its data is shown. */
export function DummyTag() {
  return <Chip className="chip-dummy" title="A dummy account, made up for testing. Left out of figures unless dummy data is included" data-testid="dummy-tag">Dummy</Chip>;
}
