import { Link, Navigate, Outlet, useLocation, useNavigate } from 'react-router';
import { useAuth } from '@/auth/AuthContext';
import { Avatar, Dropdown, LoadingPage, Modal } from '@/components/ui';
import { IconBoard, IconBrand, IconBuilding, IconChart, IconChevronDown, IconChevronRight, IconCircleGroup, IconClipboard, IconCoin, IconCompass, IconDatabase, IconEye, IconHome, IconList, IconLogout, IconMessage, IconMore, IconPen, IconRotate, IconSparkle, IconStar, IconTarget, IconUser, IconUsers, IconWheel } from '@/components/icons';
import { useToast } from '@/components/toast';
import { PrivacyControl } from '@/features/shared/PrivacyControl';
import type { AuthCredits, Role } from '@shared/types';
import { CreditSignals } from '@/features/credits/dreamerCredits';
import { WHO_CAN_SEE_PATH, homeFor } from '@/app/routes';
import { SkipLink } from '@/app/RouteEffects';
import { useScrollCue } from '@/lib/page';
import { useAssistantStatus } from '@/api/adminAssistantHooks';
import { useRef, useState, type ReactNode } from 'react';
import { DummyDataBanner, DummyDataSwitch } from '@/features/shared/DummyData';

/**
 * One destination in the navigation.
 * `also`: other paths that belong under this item, so the nav still shows where you are.
 * `phone`: where it lives on a phone: in the bottom bar ('bar', the default) or in the More sheet ('more').
 * `desktop: false` keeps it out of the top nav (it is reached from the account menu there).
 */
interface NavItem { to: string; label: string; /** A shorter name for the phone's bar. */ short?: string; icon: ReactNode; end?: boolean; also?: string[]; phone?: 'bar' | 'more'; desktop?: boolean; note?: string; badge?: number; /** Also show the badge in the top nav (wider screens). */ topBadge?: boolean; /** Use `short` in the top nav too (a crowded top bar). */ topShort?: boolean }

const under = (path: string, base: string) => path === base || path.startsWith(`${base}/`);
const isHere = (n: NavItem, path: string) => (n.end ? path === n.to : under(path, n.to)) || !!n.also?.some((p) => under(path, p));
/** The one item the current page belongs to (the first that claims it), or null: never two at once. */
const currentItem = (items: NavItem[], path: string) => items.find((n) => isHere(n, path)) ?? null;

function dreamerNav(pendingSurveys: number, credits: AuthCredits | null): NavItem[] {
  return [
    { to: '/home', label: 'Home', icon: <IconHome /> },
    { to: '/dreams', label: 'Dream Journal', short: 'Dreams', icon: <IconStar /> },
    { to: '/intentions', label: 'Intention items', short: 'Intentions', topShort: true, icon: <IconList /> },
    { to: '/care', label: 'CARE', icon: <IconWheel /> },
    { to: '/journal', label: 'Reflections', short: 'Reflect', icon: <IconPen /> },
    // Before Sessions and Groups so the top bar never scrolls it out of sight at laptop widths. Only while Dream Credits are on for them (the server sets auth.credits for nobody else).
    ...(credits ? [{ to: '/credits', label: 'Dream Credits', short: 'Credits', topShort: true, icon: <IconCoin />, phone: 'more' as const, note: `${credits.availableNow.toLocaleString('en-US')} available now · requests and how credits work` }] : []),
    { to: '/sessions', label: 'Sessions', icon: <IconMessage />, phone: 'more', note: 'What you and your coach covered' },
    { to: '/groups', label: 'Groups', icon: <IconCircleGroup />, phone: 'more', note: 'Group circles you belong to or can join' },
    { to: '/surveys', label: 'Surveys', icon: <IconClipboard />, phone: 'more', desktop: false, note: pendingSurveys ? `${pendingSurveys} waiting for you` : 'Nothing waiting right now', badge: pendingSurveys },
  ];
}

function staffNav(isDirector: boolean, coachesDreamers: boolean, pendingSurveys: number, pendingCredits = 0): NavItem[] {
  const surveyNote = pendingSurveys ? `${pendingSurveys} waiting for you` : 'Nothing waiting right now';
  if (!isDirector) {
    return [
      { to: '/coach', label: 'My dreamers', short: 'Dreamers', icon: <IconUsers />, also: ['/dreamers'] },
      { to: '/groups', label: 'Groups', icon: <IconCircleGroup /> },
      { to: '/projects', label: 'Projects', icon: <IconBoard /> },
      { to: '/kpis', label: 'My KPIs', icon: <IconTarget /> },
      { to: '/surveys', label: 'Surveys', icon: <IconClipboard />, badge: pendingSurveys },
    ];
  }
  return [
    { to: '/director', label: 'Team', icon: <IconChart />, end: true, also: ['/director/coaches'] },
    { to: '/director/dreamers', label: 'Dreamers', icon: <IconUsers />, also: ['/dreamers'] },
    { to: '/director/orgs', label: 'Orgs', icon: <IconBuilding />, phone: 'more', note: 'Organisations and their invite links' },
    { to: '/director/people', label: 'People', icon: <IconUser />, phone: 'more', note: 'Everyone with an account' },
    { to: '/director/surveys', label: 'Surveys', icon: <IconClipboard /> },
    { to: '/director/credits', label: 'Dream Credits', short: 'Credits', icon: <IconCoin />, also: ['/director/programs'], phone: 'more', note: pendingCredits ? `${pendingCredits === 1 ? '1 request' : `${pendingCredits} requests`} waiting for you` : 'Balances, requests and programs', badge: pendingCredits, topBadge: true },
    { to: '/groups', label: 'Groups', icon: <IconCircleGroup />, phone: 'more', note: 'Group circles and their sessions' },
    { to: '/projects', label: 'Projects', icon: <IconBoard />, phone: 'more', note: 'Team task boards' },
    { to: '/kpis/team', label: 'KPIs', icon: <IconTarget />, also: ['/kpis'] },
    ...(coachesDreamers ? [{ to: '/coach', label: 'My coaching', icon: <IconCompass />, phone: 'more' as const, note: 'The dreamers you coach yourself' }] : []),
    { to: '/surveys', label: 'Surveys for me to answer', icon: <IconMessage />, phone: 'more', desktop: false, note: surveyNote, badge: pendingSurveys },
  ];
}

export function RequireAuth({ roles, children }: { roles?: Role[]; children: ReactNode }) {
  const { auth, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <LoadingPage />;
  if (!auth) return <Navigate to="/login" state={{ from: loc.pathname }} replace />;
  if (roles && !roles.includes(auth.user.role)) return <Navigate to="/" replace />;
  return <>{children}</>;
}

const VIEW_NAME: Record<Role, string> = { dreamer: 'Dreamer', coach: 'Dream Coach', director: 'Director', admin: 'Admin' };

/** A quiet nudge when a survey is waiting; dreamers otherwise never need to think about surveys. */
function SurveyPill() {
  const { auth } = useAuth();
  if (!auth?.pendingSurveys) return null;
  return <Link to="/surveys" className="survey-pill" data-testid="survey-pill"><IconClipboard /> <span>{auth.pendingSurveys === 1 ? '1 survey' : `${auth.pendingSurveys} surveys`}</span></Link>;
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
        <button type="button" className="user-menu-btn" aria-label={`Account menu for ${auth.user.name}`} data-testid="user-menu">
          <Avatar initials={auth.user.initials} tone={auth.user.role === 'director' ? 'plum' : auth.user.role === 'coach' ? 'gold' : undefined} />
          <span className="hide-mobile user-menu-name">{auth.user.name.split(' ')[0]}</span>
          {/* The small arrow says "this opens": bare initials read as a name badge. */}
          <IconChevronDown className="user-menu-caret" />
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
      {auth.user.role === 'dreamer' && <Link to="/groups" className="menu-item" data-testid="menu-groups"><IconCircleGroup /> Groups</Link>}
      <Link to="/surveys" className="menu-item" data-testid="menu-surveys"><IconClipboard /> {auth.user.role === 'director' ? 'Surveys for me to answer' : 'Surveys'}{auth.pendingSurveys ? ` (${auth.pendingSurveys})` : ''}</Link>
      {/* Director and Admin only: count dummy accounts in figures (#189). */}
      {(auth.user.role === 'director' || auth.user.role === 'admin') && <div className="menu-switch"><DummyDataSwitch /></div>}
      <Link to={WHO_CAN_SEE_PATH} className="menu-item" data-testid="menu-who-can-see"><IconEye /> {auth.user.role === 'dreamer' ? 'Who can see my entries?' : auth.user.role === 'admin' ? 'Who can see what' : 'What dreamers share with you'}</Link>
      <button type="button" className="menu-item" onClick={() => void logout().catch(() => toast('Couldn’t sign you out — check your connection and try again.', 'error'))} data-testid="sign-out">
        <IconLogout /> Sign out
      </button>
    </Dropdown>
  );
}

/** The top bar's links (wider screens). */
function TopNav({ items, path, navRef }: { items: NavItem[]; path: string; navRef?: React.Ref<HTMLElement> }) {
  const here = currentItem(items, path);
  return (
    <nav className="nav" aria-label="Main" ref={navRef}>
      {items.filter((n) => n.desktop !== false).map((n) => (
        <Link key={n.to} to={n.to} className={n === here ? 'active' : ''} aria-current={n === here ? (path === n.to ? 'page' : 'true') : undefined} data-testid={n.topBadge ? `nav-${n.to.split('/').pop()}` : undefined}>
          {n.topShort && n.short ? <><span aria-hidden>{n.short}</span><span className="sr-only">{n.label}</span></> : n.label}{n.topBadge && n.badge ? <span className="nav-badge" data-testid="nav-badge"><span aria-hidden>{n.badge}</span><span className="sr-only">, {n.badge} waiting</span></span> : null}
        </Link>
      ))}
    </nav>
  );
}

/**
 * The phone's bottom bar: up to five places, and "More" for the rest. Nothing scrolls sideways and nothing is
 * hidden behind the account circle; More is marked when the page you are on lives inside it.
 */
function MobileNav({ items, path }: { items: NavItem[]; path: string }) {
  const [open, setOpen] = useState(false);
  const here = currentItem(items, path);
  const bar = items.filter((n) => n.phone !== 'more');
  const more = items.filter((n) => n.phone === 'more');
  const inMore = !!here && more.includes(here);
  const waiting = more.reduce((sum, n) => sum + (n.badge ?? 0), 0);
  return (
    <nav className="mobile-nav" aria-label="Main" data-testid="mobile-nav">
      {bar.map((n) => (
        <Link key={n.to} to={n.to} className={n === here ? 'active' : ''} aria-current={n === here ? (path === n.to ? 'page' : 'true') : undefined}>{n.icon}<span aria-hidden={n.short ? true : undefined} className={(n.short ?? n.label).length > 8 ? 'mobile-nav-long' : undefined}>{n.short ?? n.label}</span>{n.short && <span className="sr-only">{n.label}</span>}</Link>
      ))}
      {more.length > 0 && (
        <button type="button" className={inMore ? 'active' : ''} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)} data-testid="nav-more">
          <span className="mobile-nav-icon"><IconMore />{waiting > 0 && <i className="nav-dot" aria-hidden />}</span>
          <span>More</span>
          {inMore && here && <span className="sr-only">, current page: {here.label}</span>}
          {waiting > 0 && <span className="sr-only">, {more.filter((n) => n.badge).map((n) => `${n.badge} waiting in ${n.label}`).join(', ')}</span>}
        </button>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title="More">
        <ul className="more-list" data-testid="more-sheet">
          {more.map((n) => (
            <li key={n.to}>
              <Link to={n.to} className={`more-item${n === here ? ' active' : ''}`} aria-current={n === here ? (path === n.to ? 'page' : 'true') : undefined} onClick={() => setOpen(false)}>
                <span className="more-icon">{n.icon}</span>
                <span className="more-text">
                  <span className="more-label">{n.label}{n === here && <span className="more-here"> · you are here</span>}</span>
                  {n.note && <span className="more-note">{n.note}</span>}
                </span>
                {n.badge ? <span className="chip chip-warning">{n.badge}</span> : null}
                <IconChevronRight className="more-chev" />
              </Link>
            </li>
          ))}
        </ul>
      </Modal>
    </nav>
  );
}

export function DreamerShell() {
  const { pathname } = useLocation();
  const { auth } = useAuth();
  const nav = dreamerNav(auth?.pendingSurveys ?? 0, auth?.credits ?? null);
  const topNav = useRef<HTMLElement>(null);
  useScrollCue(topNav, pathname, 'a.active');
  return (
    <RequireAuth roles={['dreamer']}>
      <div className="shell">
        <SkipLink />
        <header className="topbar topbar-dreamer">
          <div className="topbar-inner">
            <Link to="/home" className="brand" aria-label="Dream Coach home"><span className="brand-mark"><IconBrand /></span><span className="hide-mobile brand-name">Dream Coach</span></Link>
            <TopNav items={nav} path={pathname} navRef={topNav} />
            <div className="topbar-right">
              <SurveyPill />
              <PrivacyControl />
              <UserMenu />
            </div>
          </div>
        </header>
        <main className="grow" id="main" tabIndex={-1}>
          {/* Dream Credits signals (a counted survey outstanding, credits about to expire): on every dreamer page. */}
          <CreditSignals />
          <Outlet />
        </main>
        <MobileNav items={nav} path={pathname} />
      </div>
    </RequireAuth>
  );
}

export function StaffShell() {
  const { auth } = useAuth();
  const { pathname } = useLocation();
  const isDirector = auth?.user.role === 'director';
  const nav = staffNav(isDirector, !!auth?.coachesDreamers, auth?.pendingSurveys ?? 0, isDirector ? auth?.pendingCreditRequests ?? 0 : 0);
  // A Director has more nav items than a small laptop is wide: the top nav scrolls sideways when it must,
  // keeping the current page in view and fading the edge that hides more.
  const crowded = nav.length > 7;
  const topNav = useRef<HTMLElement>(null);
  useScrollCue(topNav, `${pathname}:${nav.length}`, 'a.active');
  return (
    <RequireAuth roles={['coach', 'director']}>
      <div className="shell">
        <SkipLink />
        <header className={`topbar wide${crowded ? ' topbar-crowded' : ''}`}>
          <div className="topbar-inner">
            <Link to={isDirector ? '/director' : '/coach'} className="brand" aria-label="Dream Coach home"><span className="brand-mark"><IconBrand /></span><span className="hide-mobile">Dream Coach</span></Link>
            <TopNav items={nav} path={pathname} navRef={topNav} />
            <div className="topbar-right">
              <SurveyPill />
              {auth?.isDemo && <span className="chip chip-gold hide-mobile" title="Sample data with fictional people">Demo</span>}
              <span className="chip chip-muted hide-mobile">{isDirector ? 'Director' : 'Dream Coach'}</span>
              <UserMenu />
            </div>
          </div>
          <DummyDataBanner />
        </header>
        <main className="grow" id="main" tabIndex={-1}><Outlet /></main>
        <MobileNav items={nav} path={pathname} />
      </div>
    </RequireAuth>
  );
}

/** The Admin view: Orgs, People and Data, and nothing from the program. */
const ADMIN_NAV: NavItem[] = [
  { to: '/admin/orgs', label: 'Orgs', icon: <IconBuilding /> },
  { to: '/admin/people', label: 'People', icon: <IconUser /> },
  { to: '/admin/data', label: 'Data', icon: <IconDatabase /> },
];
/** Shown only when the server has the AI service set up. */
const ASSISTANT_NAV: NavItem = { to: '/admin/assistant', label: 'Assistant', icon: <IconSparkle /> };

export function AdminShell() {
  const { auth } = useAuth();
  const { pathname } = useLocation();
  const assistant = useAssistantStatus(auth?.user.role === 'admin');
  const nav = assistant.data?.available ? [...ADMIN_NAV, ASSISTANT_NAV] : ADMIN_NAV;
  return (
    <RequireAuth roles={['admin']}>
      <div className="shell">
        <SkipLink />
        <header className="topbar wide">
          <div className="topbar-inner">
            <Link to="/admin/orgs" className="brand" aria-label="Dream Coach home"><span className="brand-mark"><IconBrand /></span><span className="hide-mobile">Dream Coach</span></Link>
            <TopNav items={nav} path={pathname} />
            <div className="topbar-right">
              <SurveyPill />
              {auth?.isDemo && <span className="chip chip-gold hide-mobile" title="Sample data with fictional people">Demo</span>}
              <span className="chip chip-muted hide-mobile">Admin</span>
              <UserMenu />
            </div>
          </div>
          <DummyDataBanner />
        </header>
        <main className="grow" id="main" tabIndex={-1}><Outlet /></main>
        <MobileNav items={nav} path={pathname} />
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
  if (auth.user.role === 'admin') return <AdminShell />;
  return auth.user.role === 'dreamer' ? <DreamerShell /> : <StaffShell />;
}

/** Minimal shell for full-screen presentation mode. */
export function BareShell() {
  return (
    <RequireAuth roles={['coach', 'director']}>
      <DummyDataBanner />
      <Outlet />
    </RequireAuth>
  );
}

export function RoleRedirect() {
  const { auth, loading } = useAuth();
  if (loading) return <LoadingPage />;
  if (!auth) return <Navigate to="/login" replace />;
  return <Navigate to={homeFor(auth)} replace />;
}
