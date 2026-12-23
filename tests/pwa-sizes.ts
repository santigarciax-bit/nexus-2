import { readFileSync } from 'node:fs';
/** Width and height from a PNG's header. */
export function PNG_SIZES(path: string): [number, number] {
  const b = readFileSync(path);
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}
