// Which kind of device this is. An iPad presents itself as a Mac, so touch points tell them apart.
export type Os = 'windows' | 'macos' | 'linux' | 'ios' | 'android';

export function deviceOs(ua: string, touchPoints: number): Os {
  if (/Android/.test(ua)) return 'android';
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1)) return 'ios';
  if (/Windows/.test(ua)) return 'windows';
  return /Mac/.test(ua) ? 'macos' : 'linux';
}

export const isMobileOs = (os: Os) => os === 'ios' || os === 'android';

/** Where saved keys are kept, in words for the person. */
export const vaultName = (os: Os) => ({
  windows: 'Windows Credential Manager',
  macos: 'the macOS Keychain',
  ios: 'the device Keychain',
  android: "this app's private storage",
  linux: "your system's keyring",
})[os];

/** A `data:` picture as a file, for the share sheet (the page may not `fetch` data addresses). */
export function dataUrlFile(url: string, name: string): File {
  const comma = url.indexOf(',');
  const type = url.slice(5, url.indexOf(';'));
  return new File([Uint8Array.from(atob(url.slice(comma + 1)), c => c.charCodeAt(0))], name, { type });
}

const device = typeof navigator === 'undefined' ? undefined : navigator;
export const OS = deviceOs(device?.userAgent ?? '', device?.maxTouchPoints ?? 0);
export const MOBILE = isMobileOs(OS);
