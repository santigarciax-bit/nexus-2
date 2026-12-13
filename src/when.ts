// The database saves times in UTC, as "YYYY-MM-DD HH:MM:SS"; people read them in their own time.
export const parseUtc = (s: string) => new Date(s.replace(' ', 'T') + 'Z');
const two = (n: number) => String(n).padStart(2, '0');
export function localStamp(s: string) {
  const d = parseUtc(s);
  return Number.isNaN(d.getTime()) ? s : `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}
export const localDay = (s: string) => localStamp(s).slice(0, 10);
