import { useEffect, useState } from 'react';
import { onQuestion, type Question } from './confirm';
import { useBack } from './useBack';

export default function ConfirmBox() {
  const [q, setQ] = useState<Question | null>(null);
  useEffect(() => onQuestion(setQ), []);
  useEffect(() => {
    if (!q) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') q.answer(false); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [q]);
  useBack(q !== null, () => q?.answer(false));
  if (!q) return null;
  return <div className="modal-back confirm-back" onMouseDown={e => e.target === e.currentTarget && q.answer(false)}>
    <div className="modal" role="alertdialog" aria-label="Please confirm">
      <p>{q.message}</p>
      <div className="form-row"><button className="conn-signin" onClick={() => q.answer(true)}>{q.action}</button>
        <button className="button-secondary" autoFocus onClick={() => q.answer(false)}>Cancel</button></div>
    </div>
  </div>;
}
