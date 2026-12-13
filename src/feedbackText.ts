// The app keeps only the first 1500 characters of a message (feedback.rs), and Windows
// refuses very long mail links, where one character can take up to 12 places.
const MAX_CHARS = 1500;
const MAX_LINK = 1900;
const CUT = '\n[cut: too long for email]';

/** How much room the text takes inside a mail link (a new line is sent as two characters). */
export const linkLength = (text: string) => encodeURIComponent(text.replace(/\n/g, '\r\n')).length;

/** The message as email can carry it. The version details at the end are never the part dropped. */
export function fitForEmail(text: string, info: string) {
  const whole = text + info;
  if (Array.from(whole).length <= MAX_CHARS && linkLength(whole) <= MAX_LINK) return { body: whole, cut: false };
  const tail = CUT + info;
  let chars = MAX_CHARS - Array.from(tail).length;
  let link = MAX_LINK - linkLength(tail);
  let kept = '';
  for (const c of text) {   // by whole characters, so nothing is split in half
    chars -= 1; link -= linkLength(c);
    if (chars < 0 || link < 0) break;
    kept += c;
  }
  return { body: kept + tail, cut: true };
}
