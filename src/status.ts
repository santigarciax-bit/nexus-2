/** What the dashboard says about chat: Atom needs no key and no mode, so there is nothing to set up. */
export const STATUS = { ready: true, pill: 'Atom 1 · Ready', core: 'Online' };

/** What Settings says after an address is saved. A saved key never moves with an address to another site. */
export function addressNote(label: string, keyRemoved: boolean) {
  return keyRemoved ? `${label} saved. It points to another site, so its old key was removed: paste the key for the new one.` : `${label} saved.`;
}
