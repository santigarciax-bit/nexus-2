/** What the dashboard says about whether chat will work. Basic mode needs a sign-in, not keys. */
export function systemStatus(mode: string, signedIn: boolean | null, connected: number) {
  if (mode === 'basic') {
    if (signedIn === null) return { ready: false, pill: 'Basic mode', core: 'Checking…' };
    return signedIn
      ? { ready: true, pill: 'Basic mode · signed in', core: 'Online' }
      : { ready: false, pill: 'Basic mode · sign in needed', core: 'Sign in needed' };
  }
  return connected
    ? { ready: true, pill: `${connected} provider${connected > 1 ? 's' : ''} connected`, core: 'Online' }
    : { ready: false, pill: 'No providers connected', core: 'Needs a key' };
}
