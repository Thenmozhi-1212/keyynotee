// Sign in with email and password. There is no public sign-up: the founder adds people.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Session } from '@keynote/shared/types';
import { ROLES } from '@keynote/shared/permissions';
import { getDemoAccounts, signIn } from '../api/auth';
import { errorMessage } from '../api/client';
import { Logo } from '../components/Logo';
import { Button } from '../components/Button';
import { Field } from '../components/Field';
import { Note } from '../components/Note';

export function LoginPage({ onSignedIn }: { onSignedIn: (s: Session) => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const demo = useQuery({ queryKey: ['demo-accounts'], queryFn: getDemoAccounts, staleTime: Infinity, retry: false });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      onSignedIn(await signIn(email.trim(), password));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const accounts = demo.data?.accounts ?? [];
  return (
    <main className="login">
      <div className="card login-card">
        <div className="brand login-brand">
          <Logo />
          <div>
            <b>Keynote</b>
            <span>Wander With Food launch</span>
          </div>
        </div>
        <h1>Sign in</h1>
        <form onSubmit={submit} noValidate>
          <div className="formgrid">
            <Field id="li_email" label="Email" wide>
              <input id="li_email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
            </Field>
            <Field id="li_pw" label="Password" wide>
              <input id="li_pw" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
          </div>
          {error && (
            <Note tone="bad" icon="alert" style={{ marginTop: 12 }}>
              <span role="alert">{error}</span>
            </Note>
          )}
          <Button variant="primary" type="submit" busy={busy} style={{ marginTop: 14, width: '100%' }}>
            Sign in
          </Button>
        </form>
        <p className="small muted" style={{ marginTop: 12 }}>
          No account? Ask the founder to add you. Five wrong passwords lock the account for 15 minutes.
        </p>
        {accounts.length > 0 && (
          <div style={{ marginTop: 16 }}>
            <Note tone="brand">
              <span>
                Training mode: sample sign-ins, one per role. Password <span className="mono">{demo.data?.password}</span>
              </span>
            </Note>
            <div className="actions" style={{ marginTop: 8 }}>
              {accounts.map((a) => (
                <Button key={a.email} size="sm" onClick={() => { setEmail(a.email); setPassword(demo.data?.password ?? ''); }}>
                  {ROLES[a.role].label}
                </Button>
              ))}
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
