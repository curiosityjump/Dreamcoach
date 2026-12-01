import { Link, NavLink, Navigate, Outlet, useLocation, useNavigate } from 'react-router';
import { useAuth } from '@/auth/AuthContext';
import { Avatar, Dropdown, LoadingPage } from '@/components/ui';
import { IconBrand, IconHome, IconList, IconLogout, IconMessage, IconPen, IconStar, IconUsers, IconWheel, IconChart, IconGrid, IconFlag, IconUser, IconRotate, IconHeart, IconTarget } from '@/components/icons';
import { useToast } from '@/components/toast';
import { PrivacyControl } from '@/features/shared/PrivacyControl';
import type { Role } from '@shared/types';
import { homeFor } from '@/app/routes';
import { useEffect, useRef, type ReactNode, type RefObject } from 'react';

/** `also`: other pages that belong under this item, so the nav still shows where you are. */
interface NavItem { to: string; label: string; icon: ReactNode; end?: boolean; also?: string[] }

const DREAMER_NAV: NavItem[] = [
  { to: '/home', label: 'Home', icon: <IconHome />, also: ['/check-in'] },
  { to: '/dreams', label: 'Dreams', icon: <IconStar /> },
  { to: '/actions', label: 'Actions', icon: <IconList /> },
  { to: '/care', label: 'CARE', icon: <IconWheel /> },
  { to: '/journal', label: 'Journal', icon: <IconPen /> },
  { to: '/sessions', label: 'Sessions', icon: <IconMessage />, also: ['/groups'] },
];

export function RequireAuth({ roles, children }: { roles?: Role[]; children: ReactNode }) {
  const { auth, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <LoadingPage />;
  if (!auth) return <Navigate to="/login" state={{ from: loc.pathname }} replace />;
  if (roles && !roles.includes(auth.user.role)) return <Navigate to="/" replace />;
  return <>{children}</>;
}

const VIEW_NAME: Record<Role, string> = { dreamer: 'Dreamer', coach: 'Dream Coach', director: 'Director' };

/** A quiet nudge when a survey is waiting; dreamers otherwise never need to think about surveys. */
function SurveyPill() {
  const { auth } = useAuth();
  if (!auth?.pendingSurveys) return null;
  return <Link to="/surveys" className="survey-pill" data-testid="survey-pill"><IconMessage /> <span>{auth.pendingSurveys === 1 ? '1 survey' : `${auth.pendingSurveys} surveys`}</span></Link>;
}

function UserMenu() {
  const { auth, logout, switchView } = useAuth();
  const { toast } = useToast();
  const nav = useNavigate();
  if (!auth) return null;
  const others = auth.views.filter((v) => v !== auth.user.role);
  return (
    <Dropdown
      trigger={() => (
        <button type="button" className="user-menu-btn" aria-label="Account menu" data-testid="user-menu">
          <Avatar initials={auth.user.initials} tone={auth.user.role === 'director' ? 'plum' : auth.user.role === 'coach' ? 'gold' : undefined} />
          <span className="hide-mobile user-menu-name" style={{ fontWeight: 500, fontSize: 14 }}>{auth.user.name.split(' ')[0]}</span>
        </button>
      )}
    >
      <div className="menu-head">
        <div style={{ fontWeight: 600 }}>{auth.user.name}</div>
        <div className="muted small">{VIEW_NAME[auth.user.role]} · {auth.user.email}</div>
        {auth.user.role === 'dreamer' && auth.orgs.length > 0 && <div className="muted small">{auth.orgs.map((o) => o.name).join(' · ')}</div>}
      </div>
      {others.map((v) => (
        <button key={v} type="button" className="menu-item" data-testid={`switch-view-${v}`}
          onClick={() => void switchView(v).then((a) => nav(homeFor(a))).catch(() => toast('Couldn’t switch views — try again.', 'error'))}>
          <IconRotate /> Switch to {VIEW_NAME[v]} view
        </button>
      ))}
      {auth.user.role === 'dreamer' && <Link to="/groups" className="menu-item" data-testid="menu-groups"><IconUsers /> Groups</Link>}
      <Link to="/surveys" className="menu-item" data-testid="menu-surveys"><IconMessage /> Surveys{auth.pendingSurveys ? ` (${auth.pendingSurveys})` : ''}</Link>
      <button type="button" className="menu-item" onClick={() => void logout().catch(() => toast('Couldn’t sign you out — check your connection and try again.', 'error'))} data-testid="sign-out">
        <IconLogout /> Sign out
      </button>
    </Dropdown>
  );
}

export function DreamerShell() {
  const { pathname } = useLocation();
  const navClass = (n: NavItem) => ({ isActive }: { isActive: boolean }) => (isActive || n.also?.some((p) => pathname.startsWith(p)) ? 'active' : '');
  return (
    <RequireAuth roles={['dreamer']}>
      <div className="shell">
        <header className="topbar topbar-dreamer">
          <div className="topbar-inner">
            <NavLink to="/home" className="brand" aria-label="Dream Coach home"><span className="brand-mark"><IconBrand /></span><span className="hide-mobile brand-name">Dream Coach</span></NavLink>
            <nav className="nav" aria-label="Main">
              {DREAMER_NAV.map((n) => (
                <NavLink key={n.to} to={n.to} className={navClass(n)}>{n.label}</NavLink>
              ))}
            </nav>
            <div className="topbar-right">
              <SurveyPill />
              <PrivacyControl />
              <UserMenu />
            </div>
          </div>
        </header>
        <main className="grow"><Outlet /></main>
        <nav className="mobile-nav" aria-label="Main">
          {DREAMER_NAV.map((n) => (
            <NavLink key={n.to} to={n.to} className={navClass(n)}>{n.icon}<span>{n.label}</span></NavLink>
          ))}
        </nav>
      </div>
    </RequireAuth>
  );
}

/**
 * A nav with more items than fit scrolls sideways. This keeps the page you are on in view and marks which
 * sides still hold more (data-more="left right"), so the styles can fade that edge as a cue.
 */
function useNavScroll(ref: RefObject<HTMLElement | null>, key: string) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const mark = () => {
      const max = el.scrollWidth - el.clientWidth;
      el.dataset.more = max <= 1 ? '' : [el.scrollLeft > 4 ? 'left' : '', el.scrollLeft < max - 4 ? 'right' : ''].join(' ').trim();
    };
    const cur = el.querySelector<HTMLElement>('a.active');
    if (cur && el.scrollWidth > el.clientWidth) {
      const a = cur.getBoundingClientRect(); const b = el.getBoundingClientRect();
      el.scrollTo({ left: el.scrollLeft + a.left - b.left - (el.clientWidth - a.width) / 2 });
    }
    mark();
    el.addEventListener('scroll', mark, { passive: true });
    window.addEventListener('resize', mark);
    return () => { el.removeEventListener('scroll', mark); window.removeEventListener('resize', mark); };
  }, [ref, key]);
}

export function StaffShell() {
  const { auth } = useAuth();
  const { pathname } = useLocation();
  const isDirector = auth?.user.role === 'director';
  const nav: NavItem[] = isDirector
    ? [
        { to: '/director', label: 'Team', icon: <IconChart />, end: true },
        { to: '/director/dreamers', label: 'Dreamers', icon: <IconUsers /> },
        { to: '/director/orgs', label: 'Orgs', icon: <IconFlag /> },
        { to: '/director/people', label: 'People', icon: <IconUser /> },
        { to: '/director/surveys', label: 'Surveys', icon: <IconMessage /> },
        { to: '/groups', label: 'Groups', icon: <IconUsers /> },
        { to: '/projects', label: 'Projects', icon: <IconList /> },
        { to: '/kpis/team', label: 'KPIs', icon: <IconTarget />, also: ['/kpis'] },
        { to: '/director/data', label: 'Data', icon: <IconGrid /> },
        ...(auth?.coachesDreamers ? [{ to: '/coach', label: 'My coaching', icon: <IconGrid /> }] : []),
      ]
    : [{ to: '/coach', label: 'My dreamers', icon: <IconUsers /> }, { to: '/groups', label: 'Groups', icon: <IconHeart /> }, { to: '/projects', label: 'Projects', icon: <IconList /> }, { to: '/kpis', label: 'My KPIs', icon: <IconTarget /> }];
  const navClass = (n: NavItem) => ({ isActive }: { isActive: boolean }) => (isActive || n.also?.some((p) => pathname.startsWith(p)) ? 'active' : '');
  // A Director has more nav items than a phone, or a small laptop, is wide: both navs scroll sideways when they must.
  const crowded = nav.length > 6;
  const topNav = useRef<HTMLElement>(null);
  const mobileNav = useRef<HTMLElement>(null);
  useNavScroll(topNav, `${pathname}:${nav.length}`);
  useNavScroll(mobileNav, `${pathname}:${nav.length}`);
  return (
    <RequireAuth roles={['coach', 'director']}>
      <div className="shell">
        <header className={`topbar wide${crowded ? ' topbar-crowded' : ''}`}>
          <div className="topbar-inner">
            <NavLink to={isDirector ? '/director' : '/coach'} className="brand" aria-label="Dream Coach home"><span className="brand-mark"><IconBrand /></span><span className="hide-mobile">Dream Coach</span></NavLink>
            <nav className="nav" aria-label="Main" ref={topNav}>
              {nav.map((n) => (
                <NavLink key={n.to} to={n.to} end={n.end} className={navClass(n)}>{n.label}</NavLink>
              ))}
            </nav>
            <div className="topbar-right">
              <SurveyPill />
              {auth?.isDemo && <span className="chip chip-gold hide-mobile" title="Sample data with fictional people">Demo</span>}
              <span className="chip chip-muted hide-mobile">{isDirector ? 'Director' : 'Dream Coach'}</span>
              <UserMenu />
            </div>
          </div>
        </header>
        <main className="grow"><Outlet /></main>
        <nav className={`mobile-nav${crowded ? ' kp-nav-scroll' : ''}`} aria-label="Main" ref={mobileNav}>
          {crowded && <i className="kp-nav-more kp-nav-more-left" aria-hidden />}
          {nav.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className={navClass(n)}>{n.icon}<span>{n.label}</span></NavLink>
          ))}
          {crowded && <i className="kp-nav-more kp-nav-more-right" aria-hidden />}
        </nav>
      </div>
    </RequireAuth>
  );
}

/** Pages every role can open (surveys): the shell of whichever view is in use. */
export function AnyShell() {
  const { auth, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <LoadingPage />;
  if (!auth) return <Navigate to="/login" state={{ from: loc.pathname }} replace />;
  return auth.user.role === 'dreamer' ? <DreamerShell /> : <StaffShell />;
}

/** Minimal shell for full-screen presentation mode. */
export function BareShell() {
  return (
    <RequireAuth roles={['coach', 'director']}>
      <Outlet />
    </RequireAuth>
  );
}

export function RoleRedirect() {
  const { auth, loading } = useAuth();
  if (loading) return <LoadingPage />;
  if (!auth) return <Navigate to="/login" replace />;
  return <Navigate to={auth.user.role === 'dreamer' ? '/home' : auth.user.role === 'director' ? '/director' : '/coach'} replace />;
}
