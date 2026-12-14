// "Are you sure?" inside the app. window.confirm does not work here: the iPhone, iPad and Mac web
// view never shows it and answers "no", so every button that asked first did nothing.
export type Question = { message: string; action: string; answer: (yes: boolean) => void };
let show: ((q: Question | null) => void) | null = null;
let pending: Question | null = null;

/** The box on screen registers itself here; it returns how to unregister. */
export function onQuestion(fn: (q: Question | null) => void) {
  show = fn;
  return () => { if (show !== fn) return; pending?.answer(false); show = null; };
}

/** Resolves true only if the person presses the `action` button. */
export function askConfirm(message: string, action = 'Delete'): Promise<boolean> {
  return new Promise(resolve => {
    if (!show) return resolve(false);
    pending?.answer(false);
    const q: Question = { message, action, answer: yes => { if (pending !== q) return; pending = null; show?.(null); resolve(yes); } };
    pending = q;
    show(q);
  });
}
