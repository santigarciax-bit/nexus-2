import { useEffect, useRef } from 'react';
import { createBackStack } from './backStack';
import { MOBILE } from './device';

const stack = MOBILE ? createBackStack(window.history) : null;
if (stack) window.addEventListener('popstate', stack.popped);

/** On phones, Back runs `close` while `open` is true; whatever opened last is closed first. */
export function useBack(open: boolean, close: () => void) {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => { if (open && stack) return stack.open(() => latest.current()); }, [open]);
}
