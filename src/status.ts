/** What the dashboard says about whether chat will work. Basic mode needs a sign-in, not keys. */
export function systemStatus(mode: string, signedIn: boolean | null, connected: number, web = false, webModel = 'Free AI (pollinations.ai)') {
  if (mode === 'basic') {
    if (web) return { ready: true, pill: `${webModel} · Ready`, core: 'Online' };
    if (signedIn === null) return { ready: false, pill: 'Basic mode', core: 'Checking…' };
    return signedIn
      ? { ready: true, pill: 'Basic mode · signed in', core: 'Online' }
      : { ready: false, pill: 'Basic mode · sign in needed', core: 'Sign in needed' };
  }
  return connected
    ? { ready: true, pill: `${connected} provider${connected > 1 ? 's' : ''} connected`, core: 'Online' }
    : { ready: false, pill: 'No providers connected', core: 'Needs a key' };
}

/** What Settings says after an address is saved. A saved key never moves with an address to another site. */
export function addressNote(label: string, keyRemoved: boolean) {
  return keyRemoved ? `${label} saved. It points to another site, so its old key was removed: paste the key for the new one.` : `${label} saved.`;
}
