// The invite link: a person added by the founder sets their own password, once.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { acceptInvite, readInvite } from '../api/users';
import { errorMessage } from '../api/client';
import { MIN_PASSWORD } from './passwordRules';
import { Logo } from '../components/Logo';
import { Button } from '../components/Button';
import { Field } from '../components/Field';
import { Loading, Note } from '../components/Note';

export function InvitePage({ token }: { token: string }) {
  const invite = useQuery({ queryKey: ['invite', token], queryFn: () => readInvite(token), retry: false });
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pw.length < MIN_PASSWORD) return setError(`Use at least ${MIN_PASSWORD} characters.`);
    if (pw !== pw2) return setError('The two passwords are not the same.');
    setBusy(true);
    setError('');
    try {
      await acceptInvite(token, pw);
      setDone(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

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
        {invite.isPending ? (
          <Loading />
        ) : invite.isError ? (
          <Note tone="bad" icon="alert" style={{ marginTop: 14 }}>
            <span>{errorMessage(invite.error)}</span>
          </Note>
        ) : done ? (
          <>
            <h1>Password set</h1>
            <p>You can now sign in as {invite.data.email}.</p>
            <a className="btn primary" href="/" style={{ marginTop: 12 }}>
              Go to sign in
            </a>
          </>
        ) : (
          <form onSubmit={submit} noValidate>
            <h1>Welcome, {invite.data.name}</h1>
            <p className="small muted">Choose a password for {invite.data.email}. At least {MIN_PASSWORD} characters.</p>
            <div className="formgrid" style={{ marginTop: 10 }}>
              <Field id="iv_pw" label="New password" wide>
                <input id="iv_pw" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus />
              </Field>
              <Field id="iv_pw2" label="The same password again" wide>
                <input id="iv_pw2" type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} />
              </Field>
            </div>
            {error && (
              <Note tone="bad" icon="alert" style={{ marginTop: 12 }}>
                <span role="alert">{error}</span>
              </Note>
            )}
            <Button variant="primary" type="submit" busy={busy} style={{ marginTop: 14, width: '100%' }}>
              Set password
            </Button>
          </form>
        )}
      </div>
    </main>
  );
}
