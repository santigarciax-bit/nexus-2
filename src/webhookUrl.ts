export const HOOK_RULE = 'A web hook must use https:// (or http:// on this computer only).';

/** A web hook gets the text of a chat, so: https anywhere, or plain http only to this computer. */
export function safeHookUrl(address: string) {
  try {
    const u = new URL(address);
    if (u.username || u.password) return false;
    return u.protocol === 'https:' || (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1'));
  } catch { return false; }
}
