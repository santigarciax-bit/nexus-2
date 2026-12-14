/** Where the person is: `view` changes each time they open another chat; `conv` is the saved chat's id. */
export type Pos = { view: number; conv: number | null };

/** Should a message's progress and reply appear on screen now? Only if that chat is the open one. */
export const showsSend = (sent: Pos, now: Pos) => sent.view === now.view || (sent.conv !== null && sent.conv === now.conv);

/** The files that still fit in one message, and how many are left out. */
export const filesThatFit = <T,>(already: number, incoming: T[], max: number) => ({
  take: incoming.slice(0, Math.max(0, max - already)),
  skipped: Math.max(0, already + incoming.length - max),
});

/**
 * Enter sends. Shift+Enter is a new line, and Enter that finishes composing a character does nothing.
 * On a phone or tablet Enter is always a new line (on-screen keyboards have no Shift+Enter).
 */
export const isSendKey = (e: { key: string; shiftKey: boolean; isComposing?: boolean }, phone = false) => !phone && e.key === 'Enter' && !e.shiftKey && !e.isComposing;

/** Android's web view has no system voice, but an OpenRouter voice still works there. */
export const canReadAloud = (systemVoice: boolean, source: string) => systemVoice || source === 'openrouter';

/** A message that could not be sent goes back in the box, above anything typed since. */
export const restoreDraft = (failed: string, current: string) => (current.trim() ? `${failed}\n\n${current}` : failed);
