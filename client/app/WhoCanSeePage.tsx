/**
 * "Who can see what I write?" in one place, in plain words. Linked from the account menu; sharing controls
 * can link here too (WHO_CAN_SEE_PATH in app/routes). The rules it states are the ones the server enforces:
 * private entries are left out of every staff view, total, chart and export.
 */
import { Link } from 'react-router';
import { useAuth } from '@/auth/AuthContext';
import { Card, PageHeader } from '@/components/ui';
import { IconBuilding, IconEye, IconLock, IconUnlock, IconUsers } from '@/components/icons';

export function WhoCanSeePage() {
  const { auth } = useAuth();
  const dreamer = auth?.user.role === 'dreamer';
  return (
    <div className="page page-narrow" data-testid="who-can-see-page">
      <PageHeader
        eyebrow="Privacy"
        title={dreamer ? 'Who can see my entries?' : auth?.user.role === 'admin' ? 'Who can see a dreamer’s entries' : 'What you can see of a dreamer’s entries'}
        lead={dreamer ? 'You choose, entry by entry. Here is what each choice means.' : 'Dreamers choose, entry by entry, what to share.'}
      />
      <div className="stack">
        <Card>
          <div className="who-row">
            <span className="who-icon who-private"><IconLock /></span>
            <div>
              <h2 className="card-title">Only me (private)</h2>
              <p>{dreamer
                ? 'Nobody else can see it: not your coach, not the Director. It is left out of every total, chart and export they see, so there is no sign that it exists.'
                : 'Nobody but the dreamer can see a private entry. It is left out of everything you see, including counts, totals, charts and exports, so there is no sign that it exists.'}</p>
              <p className="muted small" data-testid="who-dream-private">{dreamer ? 'A whole dream can be Only me too. Then the dream and everything in it are yours alone.' : 'A dreamer may keep some dreams to themselves; those are not part of anything you see.'}</p>
              {dreamer && <p className="muted small">Private entries are also hidden on your own screen until you choose “Show private” and enter your password. They hide again after 30 minutes without activity.</p>}
            </div>
          </div>
        </Card>
        <Card>
          <div className="who-row">
            <span className="who-icon"><IconUnlock /></span>
            <div>
              <h2 className="card-title">Coach can see (shared)</h2>
              <p>{dreamer
                ? 'Your Dream Coach can read it, and so can the Director who leads the coaching team. No one else has an account that can open your pages.'
                : 'Shared ratings, progress, notes, reflections and intention items are visible to the dreamer’s coach and to the Director. That is everything you see on a dreamer’s pages.'}</p>
              {dreamer && <p className="muted small">What you and your coach record together in a coaching session is shared. You can change your own entries from shared to private, or back, at any time.</p>}
            </div>
          </div>
        </Card>
        <Card>
          <div className="who-row">
            <span className="who-icon"><IconUsers /></span>
            <div>
              <h2 className="card-title">Groups</h2>
              <p>{dreamer
                ? 'When you apply to a group, the facilitator and the Director see your application. In a group session they see that you checked in, never what you rated. The rating and comment you give at the end of a session are seen by the facilitator and the Director, with your name. In a group poll, the facilitator and the Director see your answer with your name; each poll tells you, before you answer, whether the rest of the group sees answers and whether names are shown.'
                : 'A group’s facilitator and the Director see applications and each person’s end-of-session rating and comment. A group check-in shows only that someone checked in, never what they rated. Poll answers are seen with names by the facilitator and the Director; each poll says whether the group sees results and names.'}</p>
            </div>
          </div>
        </Card>
        <Card>
          <div className="who-row">
            <span className="who-icon"><IconEye /></span>
            <div>
              <h2 className="card-title">Surveys</h2>
              <p>Each survey says at the top whether answers are anonymous or carry your name, before you start.</p>
            </div>
          </div>
        </Card>
        <Card data-testid="who-admin">
          <div className="who-row">
            <span className="who-icon"><IconBuilding /></span>
            <div>
              <h2 className="card-title">Admin</h2>
              <p>{dreamer
                ? 'An Admin looks after accounts and orgs: your name, email, org and who your coach is. The Admin view cannot open your pages or read anything you wrote or rated, shared or private.'
                : 'The Admin view looks after orgs, accounts, invite links and data. It shows names, emails, orgs and coach assignments, and nothing a dreamer wrote or rated. Reading shared entries takes the Director or Coach view.'}</p>
            </div>
          </div>
        </Card>
        {dreamer && <p className="muted small">Not sure about something you wrote? Open it from <Link to="/journal">Reflections</Link>, <Link to="/care">CARE</Link> or <Link to="/dreams">Dream Journal</Link> and use its menu to make it private.</p>}
      </div>
    </div>
  );
}
