import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useAuth } from '@/auth/AuthContext';
import { errorMessage, get, post } from '@/api/client';
import { Button, Field, LoadingPage, TextInput } from '@/components/ui';
import { IconBrand, IconInfo } from '@/components/icons';
import { homeFor } from '@/app/routes';
import { PasswordField } from './PasswordField';
import type { AuthState, InvitePreview } from '@shared/types';

/** Where an invite link lands: create an account (or, if signed in, join the org). */
export function JoinPage() {
  const { token = '' } = useParams();
  const { auth, adopt, loading } = useAuth();
  const nav = useNavigate();
  const [preview, setPreview] = useState<InvitePreview | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    get<InvitePreview>(`/auth/invite/${encodeURIComponent(token)}`).then(setPreview).catch(() => setPreview({ valid: false, reason: 'not_found', orgName: null, views: [] }));
  }, [token]);

  if (!preview || loading) return <LoadingPage />;

  const finish = (a: AuthState) => { adopt(a); nav(homeFor(a), { replace: true }); };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      finish(await post<AuthState>(`/auth/invite/${encodeURIComponent(token)}/accept`, { name, email, password }));
    } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  };
  const join = async () => {
    setBusy(true);
    setError(null);
    try {
      finish(await post<AuthState>(`/auth/invite/${encodeURIComponent(token)}/join`));
    } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  };

  const role = preview.views.includes('director') ? 'a director' : preview.views.includes('coach') ? 'a Dream Coach' : 'a dreamer';
  return (
    <div className="login login-solo">
      <div className="login-card" data-testid="join-page">
        <div className="login-brand">
          <span className="brand-mark"><IconBrand /></span>
          <div>
            <h1 style={{ fontSize: 28 }}>Dream Coach</h1>
            <p className="muted">Dreams belong to the dreamer.</p>
          </div>
        </div>
        {!preview.valid ? (
          <div className="stack" style={{ marginTop: 24 }}>
            <div className="callout callout-muted" role="status" data-testid="join-closed"><IconInfo /><span>This invite link is no longer active. Ask the person who shared it for a new one.</span></div>
            <Link to="/login" className="hit">Go to sign in</Link>
          </div>
        ) : auth ? (
          <div className="stack" style={{ marginTop: 24 }}>
            <p>You’re signed in as <b>{auth.user.name}</b>. Join <b>{preview.orgName}</b> as {role}?</p>
            {error && <div className="callout callout-muted" role="alert"><IconInfo /><span>{error}</span></div>}
            <Button variant="primary" size="lg" block loading={busy} onClick={join} data-testid="join-existing">Join {preview.orgName}</Button>
            <Link to="/" className="hit">Not now</Link>
          </div>
        ) : (
          <form onSubmit={submit} className="stack" style={{ marginTop: 24 }}>
            <p data-testid="join-intro">You’ve been invited to join <b>{preview.orgName}</b> as {role}. Create your account to get started.</p>
            <Field label="Your name" htmlFor="join-name"><TextInput id="join-name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} /></Field>
            <Field label="Email" htmlFor="join-email"><TextInput id="join-email" type="email" inputMode="email" autoCapitalize="none" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required /></Field>
            <Field label="Choose a password" htmlFor="join-password" hint="At least 8 characters." error={error}>
              <PasswordField id="join-password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} />
            </Field>
            <Button variant="primary" size="lg" type="submit" loading={busy} block data-testid="join-submit">Create my account</Button>
            <p className="muted small">Already have an account? <Link to="/login" state={{ from: `/join/${token}` }}>Sign in</Link>, then you can join from this link.</p>
          </form>
        )}
      </div>
    </div>
  );
}
