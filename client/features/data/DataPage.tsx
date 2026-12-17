import { useSearchParams } from 'react-router';
import { useAuth } from '@/auth/AuthContext';
import { DataPageSwitch } from '@/features/shared/DummyData';
import { PageHeader } from '@/components/ui';
import { IconLock } from '@/components/icons';
import { ExportTab } from './ExportTab';
import { ImportTab } from './ImportTab';

type Tab = 'export' | 'import';

/**
 * /admin/data — CSV exports and guided imports, in the Admin view. On its own the Admin view gets the platform
 * datasets (people, orgs); coaching and program data is offered only to an account that also holds the Director view.
 */
export function DataPage() {
  const [params, setParams] = useSearchParams();
  const { auth } = useAuth();
  const program = !!auth?.views.includes('director');
  const tab: Tab = params.get('tab') === 'import' ? 'import' : 'export';
  const setTab = (t: Tab) => {
    const next = new URLSearchParams(params);
    if (t === 'import') next.set('tab', 'import'); else next.delete('tab');
    setParams(next, { replace: true });
  };
  return (
    <div className="page" data-testid="data-page">
      <PageHeader eyebrow="Admin" title="Data" lead={program ? 'Take your data out as a spreadsheet, or bring people, sessions and tasks in from one.' : 'Take people and orgs out as a spreadsheet, or bring them in from one.'} />
      <DataPageSwitch />
      <p className="dx-reassure" data-testid="data-reassurance">
        <IconLock width={15} height={15} />
        <span>{program
          ? 'Exports contain only what dreamers have shared. Private entries are never included.'
          : 'The Admin view holds people and orgs only. Coaching and program data (ratings, reflections, sessions, KPIs, tasks) also needs the Director view on your account.'}</span>
      </p>
      <div className="tabs dx-tabs" role="tablist" aria-label="Data">
        {([['export', 'Export'], ['import', 'Import']] as [Tab, string][]).map(([k, label]) => (
          <button key={k} type="button" role="tab" id={`dx-tab-${k}`} aria-selected={tab === k} aria-controls={`dx-panel-${k}`} className="tab" onClick={() => setTab(k)} data-testid={`data-tab-${k}`}>{label}</button>
        ))}
      </div>
      {/* Both panels stay mounted, so a half-finished import (or its one-time passwords) survives a look at Export. */}
      <div role="tabpanel" id="dx-panel-export" aria-labelledby="dx-tab-export" hidden={tab !== 'export'}><ExportTab active={tab === 'export'} /></div>
      <div role="tabpanel" id="dx-panel-import" aria-labelledby="dx-tab-import" hidden={tab !== 'import'}><ImportTab /></div>
    </div>
  );
}
