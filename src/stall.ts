/** Waits for slow work as long as it keeps reporting progress; gives up after `ms` of silence. */
export function unlessStalled<T>(ms: number, run: (alive: () => void) => Promise<T>): Promise<T> {
  return new Promise<T>((ok, no) => {
    const give = () => no(new Error('stalled'));
    let timer = setTimeout(give, ms);
    const alive = () => { clearTimeout(timer); timer = setTimeout(give, ms); };
    run(alive).then(v => { clearTimeout(timer); ok(v); }, e => { clearTimeout(timer); no(e); });
  });
}
