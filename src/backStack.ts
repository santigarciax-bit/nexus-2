// What the phone's Back button closes. The web view only hands Back to the page while the page has
// history entries (otherwise Android leaves the app), so each thing that is open keeps one entry.
type History = { pushState(data: unknown, unused: string): void; go(delta?: number): void };

export function createBackStack(history: History, later: (job: () => void) => void = job => queueMicrotask(job)) {
  const layers: (() => void)[] = [];
  let entries = 0;     // history entries we have added and not yet taken back
  let moving = false;  // waiting for our own history.go to be reported
  let queued = false;
  // Done a moment later, so a menu closing as a page opens cancels out instead of racing.
  const sync = () => {
    queued = false;
    if (moving) return;
    while (entries < layers.length) history.pushState({ nexus: ++entries }, '');
    if (entries > layers.length) { moving = true; history.go(layers.length - entries); entries = layers.length; }
  };
  const schedule = () => { if (!queued) { queued = true; later(sync); } };
  return {
    /** Something opened; call the returned function when the app itself closes it. */
    open(close: () => void) {
      layers.push(close);
      schedule();
      return () => { const i = layers.indexOf(close); if (i >= 0) { layers.splice(i, 1); schedule(); } };
    },
    /** The browser went back (popstate). */
    popped() {
      if (moving) { moving = false; schedule(); return; }
      if (entries > 0) entries--;
      layers.pop()?.();
      schedule();
    },
  };
}
