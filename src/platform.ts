declare const __NEXUS_WEB__: boolean;
declare const __ATOM_URL__: string;
export const WEB = typeof __NEXUS_WEB__ !== 'undefined' && __NEXUS_WEB__;
/** Name of the free AI the web app uses in Basic mode. */
export const WEB_MODEL = WEB && typeof __ATOM_URL__ !== 'undefined' && __ATOM_URL__ ? 'Atom 1' : 'Free AI (pollinations.ai)';
