import { useEffect, useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import { useAuth } from '@/auth/AuthContext';
import { errorMessage, get, post } from '@/api/client';
import { Button, Field, LoadingPage, TextInput } from '@/components/ui';
import { IconBrand } from '@/components/icons';
import type { AuthState } from '@shared/types';

/** One-time setup: creates the first real account, which holds the Admin and Director views. Closed for good once one exists. */
export function SetupPage() {
  const { adopt, switchView } = useAuth();
  const nav = useNavigate();
  const [needed, setNeeded] = useState<boolean | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { get<{ needed: boolean }>('/auth/setup').then((r) => setNeeded(r.needed)).catch(() => setNeeded(false)); }, []);
  if (needed === null) return <LoadingPage />;
  if (!needed) return <Navigate to="/login" replace />;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const a = await post<AuthState>('/auth/setup', { name, email, password });
      adopt(a);
      // The first job is platform work (an org, then its invite links), so start in the Admin view.
      const admin = await switchView('admin').catch(() => null);
      nav(admin ? '/admin/orgs' : '/', { replace: true });
    } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  };
  return (
    <div className="login login-solo">
      <div className="login-card" data-testid="setup-page">
        <div className="login-brand">
          <span className="brand-mark"><IconBrand /></span>
          <div><h1 style={{ fontSize: 28 }}>Dream Coach</h1><p className="muted">Set up your account</p></div>
        </div>
        <form onSubmit={submit} className="stack" style={{ marginTop: 24 }}>
          <p className="muted small">This creates the first account, with two views: Admin (orgs, invite links, people and data) and Director (the coaching program). It can be done once; after that this page closes.</p>
          <Field label="Your name" htmlFor="setup-name"><TextInput id="setup-name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} /></Field>
          <Field label="Email" htmlFor="setup-email"><TextInput id="setup-email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required /></Field>
          <Field label="Choose a password" htmlFor="setup-password" hint="At least 8 characters." error={error}>
            <TextInput id="setup-password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} />
          </Field>
          <Button variant="primary" size="lg" type="submit" loading={busy} block data-testid="setup-submit">Create account</Button>
          <Link to="/login" className="small">Back to sign in</Link>
        </form>
      </div>
    </div>
  );
}
