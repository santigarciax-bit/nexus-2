// Web shim for @tauri-apps/api/core. The engine is wired up at startup.
let _invoke: ((cmd: string, args?: Record<string, unknown>) => Promise<unknown>) | null = null;

export function initWebEngine(fn: typeof _invoke) { _invoke = fn; }

export const invoke = <T,>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
  if (!_invoke) throw new Error('N.E.X.U.S. engine is still starting up');
  return _invoke(cmd, args) as Promise<T>;
};

/** On the web, progress updates come through a promise channel. */
export class Channel<T> {
  onmessage: ((v: T) => void) | null = null;
  constructor() {}
  send(v: T) { this.onmessage?.(v); }
}
