/**
 * Dummy data on screen (owner decision #189).
 *
 * - `useDummyData()`: whether dummy data is included now. Only the Director and Admin views can include it; the switch
 *   is remembered per browser (lib/dummyData.ts) and sent with every request.
 * - `DummyDataSwitch`: the "Include dummy data" switch, in the account menu and on each data page.
 * - `DummyDataBanner`: while it is on, a strip under the top bar on every screen, with "Turn off".
 * - `DummyDataMark`: "Includes dummy data" beside a figure, chart, table or answer that counts dummy accounts.
 * - `useDummyNotice(isDummy)`: a calm notice, once per page visit, when a Director or Admin opens a dummy account's own data.
 */
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { useLocation } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/auth/AuthContext';
import { useToast } from '@/components/toast';
import { Chip } from '@/components/ui';
import { includeDummyPref, setIncludeDummyPref, subscribeIncludeDummy } from '@/lib/dummyData';

export const DUMMY_NOTICE = 'This is dummy data, made up for testing.';

export function useDummyData() {
  const { auth, refresh } = useAuth();
  const qc = useQueryClient();
  const { toast } = useToast();
  const pref = useSyncExternalStore(subscribeIncludeDummy, includeDummyPref, () => false);
  const available = auth?.user.role === 'director' || auth?.user.role === 'admin';
  const on = available && pref;
  const set = (next: boolean) => {
    if (next === pref) return;
    setIncludeDummyPref(next);
    // Every figure on screen was read with the other setting. A read still on its way was sent with the old one, so it
    // is dropped first rather than kept as the answer to the new read.
    void qc.cancelQueries().then(() => qc.invalidateQueries());
    void refresh();
    toast(next ? `Dummy data is now included. ${DUMMY_NOTICE}` : 'Dummy data is left out again: figures show real people only.', 'info');
  };
  return { available, on, dummyAccounts: auth?.dummyAccounts ?? 0, set };
}

/** The "Include dummy data" switch. `compact` is the small one on a data page. */
export function DummyDataSwitch({ compact }: { compact?: boolean }) {
  const { available, on, set } = useDummyData();
  if (!available) return null;
  return (
    <label className={`dummy-switch${compact ? ' dummy-switch-compact' : ''}`} data-testid={compact ? 'dummy-data-switch-page' : 'dummy-data-switch'}>
      <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} />
      <span>Include dummy data</span>
    </label>
  );
}

/** The strip under the top bar while dummy data is included: on every screen, at every width. */
export function DummyDataBanner() {
  const { on, set } = useDummyData();
  if (!on) return null;
  return (
    <div className="dummy-banner" role="status" data-testid="dummy-data-banner">
      <span>Including dummy data</span>
      <span aria-hidden>·</span>
      <button type="button" className="dummy-banner-off" onClick={() => set(false)} data-testid="dummy-data-off">Turn off</button>
    </div>
  );
}

/** "Includes dummy data" beside something that counts dummy accounts. `when` narrows it (e.g. the server said so). */
export function DummyDataMark({ when = true }: { when?: boolean }) {
  const { on, dummyAccounts } = useDummyData();
  if (!on || !dummyAccounts || !when) return null;
  return <Chip className="chip-dummy" title="Dummy accounts are counted here along with real people" data-testid="dummy-data-mark">Includes dummy data</Chip>;
}

/** Shows the dummy-data notice once per page visit when a Director or Admin opens a dummy account's own data. */
export function useDummyNotice(isDummy: boolean | undefined) {
  const { auth } = useAuth();
  const { toast } = useToast();
  const { pathname } = useLocation();
  const shownFor = useRef<string | null>(null);
  const staff = auth?.user.role === 'director' || auth?.user.role === 'admin';
  useEffect(() => {
    if (!isDummy || !staff || shownFor.current === pathname) return;
    shownFor.current = pathname;
    toast(DUMMY_NOTICE, 'info', { duration: 6000 });
  }, [isDummy, staff, pathname, toast]);
}

/** The small switch on a data page, with the page's "Includes dummy data" mark beside it while it is on. */
export function DataPageSwitch({ includes = true }: { includes?: boolean }) {
  const { available } = useDummyData();
  if (!available) return null;
  return <div className="page-switches" data-testid="data-page-switch"><DummyDataSwitch compact /><DummyDataMark when={includes} /></div>;
}
