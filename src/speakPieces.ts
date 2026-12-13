/**
 * Plays text piece by piece, fetching the next one while the current one plays. If a piece fails,
 * returns only what has not been read, so another voice can carry on without repeating anything.
 */
export async function speakPieces(pieces: string[], fetchAudio: (p: string) => Promise<string>, play: (url: string) => Promise<void>, alive: () => boolean): Promise<{ rest: string; error: unknown } | null> {
  const ask = (p: string) => { const a = fetchAudio(p); a.catch(() => {}); return a; };   // a failure is dealt with when its turn comes
  let i = 0;
  try {
    let next = pieces.length ? ask(pieces[0]) : null;
    for (; i < pieces.length && alive(); i++) {
      const url = await next!;
      next = i + 1 < pieces.length ? ask(pieces[i + 1]) : null;
      await play(url);
    }
    return null;
  } catch (error) {
    return alive() ? { rest: pieces.slice(i).join(' ').replace(/\s+/g, ' ').trim(), error } : null;
  }
}
