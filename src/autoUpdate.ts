import { api, inTauri } from './api';

const within = <T,>(ms: number, p: Promise<T>) => Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error('timeout')), ms))]);

/** Run at start, behind the splash screen. Installs a newer version and restarts; otherwise returns. */
export async function autoUpdate(screen: { start: (version: string) => void; progress: (percent: number) => void }) {
  if (!inTauri()) return;
  try {
    const u = await within(6000, api.updateCheck());
    if (!u?.silent) return;
    screen.start(u.version);
    await within(120000, api.updateInstall(screen.progress));
  } catch {
    // Offline or the download failed: carry on, and try again next start.
  }
}
