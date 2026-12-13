import { api, inTauri } from './api';
import { unlessStalled } from './stall';

/** Run at start, behind the splash screen. Installs a newer version and restarts; otherwise returns. */
export async function autoUpdate(screen: { start: (version: string) => void; progress: (percent: number) => void }) {
  if (!inTauri()) return;
  try {
    const u = await unlessStalled(6000, () => api.updateCheck());
    if (!u?.silent) return;
    screen.start(u.version);
    // A slow download is waited for; only two minutes without any progress counts as stuck.
    await unlessStalled(120000, alive => api.updateInstall(percent => { alive(); screen.progress(percent); }));
  } catch {
    // Offline or the download failed: carry on, and try again next start.
  }
}
