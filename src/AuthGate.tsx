import React, { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { createAccount, hasAccount, resetPassword, signIn, type Session, type Store } from './auth';
import { desktopAccountStore } from './desktopAccounts';
import { WEB } from './platform';
import { MOBILE } from './device';

let signedIn = '';

type Mode = 'signin' | 'create' | 'forgot';

/** Shows the sign-in screen until someone is signed in. Signing out restarts the app, which forgets the key. */
export default function AuthGate({ children, onSignedIn }: { children: React.ReactNode; onSignedIn: (s: Session) => Promise<void> }) {
  const [accounts, setAccounts] = useState<Store | null>(WEB ? localStorage : null);
  const [ready, setReady] = useState(false);
  const [code, setCode] = useState<{ text: string; session: Session } | null>(null);
  const [mode, setMode] = useState<Mode>(() => (WEB && !hasAccount(localStorage) ? 'create' : 'signin'));
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [recovery, setRecovery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const enter = async (s: Session) => {
    setBusy(true);
    try { await onSignedIn(s); signedIn = s.name; setReady(true); }
    catch (e) { setError(e instanceof Error ? e.message : typeof e === 'string' ? e : 'Your data could not be opened.'); setCode(null); setBusy(false); }
  };

  // The installed app has to ask for its account list first.
  useEffect(() => {
    if (WEB) return;
    desktopAccountStore(invoke).then(
      store => { setAccounts(store); setMode(hasAccount(store) ? 'signin' : 'create'); },
      () => setError('Your accounts could not be read. Close N.E.X.U.S. and open it again.'),
    );
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accounts) return;
    setBusy(true); setError('');
    if (mode === 'create') {
      const r = await createAccount(accounts, name, password);
      if (r.ok) setCode({ text: r.recoveryCode, session: r.session }); else setError(r.error);
      setBusy(false);
      return;
    }
    const r = mode === 'forgot' ? await resetPassword(accounts, name, recovery, password) : await signIn(accounts, name, password);
    if (r.ok) await enter(r.session); else { setError(r.error); setBusy(false); }
  };

  const go = (next: Mode) => { setMode(next); setError(''); setPassword(''); setRecovery(''); };

  if (ready) return <>{children}</>;

  if (!accounts) return <main className="auth-screen">
    <section className="panel auth-card">
      <h1>N.E.X.U.S.</h1>
      {error ? <div className="demo-note" role="alert">{error}</div> : <p>Starting…</p>}
    </section>
  </main>;

  if (code) return <main className="auth-screen">
    <section className="panel auth-card">
      <h1>N.E.X.U.S.</h1>
      <p>Write down your recovery code.</p>
      <code className="auth-code">{code.text}</code>
      <small>It is the only way back in if you forget your password, and it is shown just this once. Without both, this account's data cannot be opened by anyone.</small>
      <button className="conn-signin" disabled={busy} onClick={() => enter(code.session)}>{busy ? 'One moment…' : 'I wrote it down'}</button>
    </section>
  </main>;

  return <main className="auth-screen">
    <form className="panel auth-card" onSubmit={submit} noValidate>
      <h1>N.E.X.U.S.</h1>
      <p>{mode === 'create' ? 'Create your account to start.' : mode === 'forgot' ? 'Set a new password with your recovery code.' : 'Sign in to continue.'}</p>
      <label>Name<input autoComplete="username" value={name} onChange={e => setName(e.target.value)} autoFocus /></label>
      {mode === 'forgot' && <label>Recovery code<input autoComplete="off" spellCheck={false} value={recovery} onChange={e => setRecovery(e.target.value)} /></label>}
      <label>{mode === 'forgot' ? 'New password' : 'Password'}<input type="password" autoComplete={mode === 'signin' ? 'current-password' : 'new-password'} value={password} onChange={e => setPassword(e.target.value)} /></label>
      {error && <div className="demo-note" role="alert">{error}</div>}
      <button type="submit" className="conn-signin" disabled={busy}>{busy ? 'One moment…' : mode === 'create' ? 'Create account' : mode === 'forgot' ? 'Set new password' : 'Sign in'}</button>
      {mode === 'signin' && <button type="button" className="text-button" onClick={() => go('forgot')}>Forgot password?</button>}
      {mode === 'signin' && <button type="button" className="text-button" onClick={() => go('create')}>Create another account</button>}
      {mode !== 'signin' && hasAccount(accounts) && <button type="button" className="text-button" onClick={() => go('signin')}>Back to sign in</button>}
      {mode === 'create' && <small>This account stays on this device. Use at least 8 characters.</small>}
    </form>
  </main>;
}

/** Settings: who is signed in, and Sign out. */
export function AccountPanel() {
  const [error, setError] = useState('');
  if (!signedIn) return null;
  // The installed app saves, then starts again; the web page only needs reloading.
  const signOut = () => (WEB ? location.reload() : invoke('close_account').catch(e => setError(`Not signed out: ${e}`)));
  return <section className="panel list-panel">
    <div className="provider-row"><b>Your account</b><span className="muted">{signedIn}</span>
      <button className="button-secondary" onClick={signOut}>Sign out</button>
    </div>
    {!WEB && MOBILE && <small className="muted">Signing out closes the app.</small>}
    {error && <div className="demo-note" role="alert">{error}</div>}
  </section>;
}
