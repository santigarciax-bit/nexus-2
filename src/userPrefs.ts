// Small saved choices that belong to whoever is signed in. Until an account provides its own place, localStorage.
type Prefs = Pick<Storage, 'getItem' | 'setItem'>;
let account: Prefs | null = null;

export const useAccountPrefs = (p: Prefs) => { account = p; };
export const prefs: Prefs = {
  getItem: name => (account ?? localStorage).getItem(name),
  setItem: (name, value) => (account ?? localStorage).setItem(name, value),
};
