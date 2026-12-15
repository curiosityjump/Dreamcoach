import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router';
import { useAuth } from '@/auth/AuthContext';
import { get, errorMessage } from '@/api/client';
import { Button, Field, TextInput, Avatar } from '@/components/ui';
import { IconBrand, IconInfo } from '@/components/icons';
import { PasswordField } from './PasswordField';
import type { User } from '@shared/types';
import { homeFor } from '@/app/routes';

interface DemoAccount extends User { coachName: string | null; dreamerCount: number }

/**
 * One sign-in form for everyone. `/login` shows it on its own; `/demo` adds the sample accounts
 * beside it so the prototype can be shown without real data.
 */
export function LoginPage({ demo = false }: { demo?: boolean }) {
  const { auth, login, sessionEnded } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [accounts, setAccounts] = useState<DemoAccount[]>([]);
  const form = useRef<HTMLFormElement>(null);

  const [setup, setSetup] = useState(false);
  useEffect(() => { if (!demo) get<{ needed: boolean }>('/auth/setup').then((r) => setSetup(r.needed)).catch(() => {}); }, [demo]);
  useEffect(() => { if (demo) get<DemoAccount[]>('/auth/demo-accounts').then(setAccounts).catch(() => {}); }, [demo]);

  if (auth) return <Navigate to={(loc.state as { from?: string } | null)?.from ?? homeFor(auth)} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const a = await login(email.trim(), password);
      nav((loc.state as { from?: string } | null)?.from ?? homeFor(a), { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  // On a phone the accounts sit below the form: bring the filled-in form back into view, ready to sign in.
  const pick = (a: DemoAccount) => {
    setEmail(a.email);
    setPassword('dream2026');
    setError(null);
    form.current?.querySelector<HTMLElement>('button[type=submit]')?.focus({ preventScroll: true });
    form.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const groups: { role: User['role']; title: string; blurb: string }[] = [
    { role: 'dreamer', title: 'Dreamers', blurb: 'A personal space for dreams, intention items, reflections, and progress.' },
    { role: 'coach', title: 'Dream Coaches', blurb: 'Your dreamers at a glance and a live one-on-one workspace.' },
    { role: 'director', title: 'Director', blurb: 'The whole Dream Team: coaches, dreamers, surveys and outcomes. This account also has the Admin view, for orgs, people and data.' },
  ];

  return (
    <div className={demo ? 'login' : 'login login-solo'}>
      <div className="login-card">
        <div className="login-brand">
          <span className="brand-mark"><IconBrand /></span>
          <div>
            <h1 style={{ fontSize: 28 }}>Dream Coach</h1>
            <p className="muted">Dreams belong to the dreamer.</p>
          </div>
        </div>
        <p className="login-purpose">A place to name your dreams, take small steps toward them, and reflect on how it’s going, alongside your Dream Coach.</p>
        {sessionEnded && (
          <div className="callout callout-muted" style={{ marginTop: 24 }} role="status" data-testid="login-session-ended">
            <IconInfo /><span>You’ve been signed out. Sign in again to pick up where you left off.</span>
          </div>
        )}
        <form ref={form} onSubmit={submit} className="stack" style={{ marginTop: 24 }}>
          <Field label="Email" htmlFor="email">
            <TextInput id="email" type="email" inputMode="email" autoCapitalize="none" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required placeholder={demo ? 'you@dreamcoach.demo' : 'you@example.com'} />
          </Field>
          <Field label="Password" htmlFor="password" error={error}>
            <PasswordField id="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </Field>
          <Button variant="primary" size="lg" type="submit" loading={busy} block>Sign in</Button>
        </form>
        {demo ? (
          <p className="login-help">
            <span>Sample data with fictional people. Every demo account uses the password <span className="kbd">dream2026</span>. Pick an account to fill it in.</span>
            <Link to="/login" className="hit">Back to sign in</Link>
          </p>
        ) : (
          <>
            {setup && (
              <div className="callout" style={{ marginTop: 18 }} data-testid="setup-callout">
                <IconInfo /><span>Dream Coach has no Admin yet. <Link to="/setup"><b>Set up your account</b></Link> to get started.</span>
              </div>
            )}
            <div className="login-help">
              <p><b>Forgot your password?</b> Tell your coach. An Admin can set a new one for you.</p>
              <p><b>New here?</b> Your coach or community will send you an invite link to create your account.</p>
            </div>
            <p className="login-demo-link"><Link to="/demo" data-testid="demo-link">See the demo</Link></p>
          </>
        )}
      </div>
      {demo && (
        <div className="login-side">
          {groups.map((g) => {
            const list = accounts.filter((a) => a.role === g.role);
            if (!list.length) return null;
            return (
              <section key={g.role} className="login-group">
                <h3>{g.title}</h3>
                <p className="muted small">{g.blurb}</p>
                <div className="login-accounts">
                  {list.map((a) => (
                    <button key={a.id} type="button" className="login-account" onClick={() => pick(a)} data-testid={`demo-${a.email}`}>
                      <Avatar initials={a.initials} size="sm" tone={a.role === 'director' ? 'plum' : a.role === 'coach' ? 'gold' : undefined} />
                      <span className="grow">
                        <span className="login-account-name">{a.name}</span>
                        <span className="login-account-sub">{a.role === 'dreamer' ? `Coached by ${a.coachName ?? '—'}` : a.role === 'coach' ? `${a.dreamerCount} dreamers` : `Director · ${a.dreamerCount} dreamer${a.dreamerCount === 1 ? '' : 's'} coached directly`}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
