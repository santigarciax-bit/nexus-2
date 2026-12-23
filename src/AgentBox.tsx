import { useEffect, useState } from 'react';
import { Square } from 'lucide-react';
import { api, type AgentState } from './api';
import { useBack } from './useBack';

/** Installed computer app: what Atom is doing, and the yes it needs before it changes anything. */
export default function AgentBox() {
  const [state, setState] = useState<AgentState | null>(null);
  useEffect(() => {
    let live = true, timer = 0;
    const look = () => api.agentState().then(s => { if (live) setState(s); }, () => {})
      .finally(() => { if (live) timer = window.setTimeout(look, 600); });
    look();
    return () => { live = false; clearTimeout(timer); };
  }, []);

  const ask = state?.ask ?? null;
  const answer = (allow: boolean) => { if (ask) { api.agentAnswer(ask.id, allow).catch(() => {}); setState(s => s && { ...s, ask: null }); } };
  useBack(ask !== null, () => answer(false));

  if (ask) return <div className="modal-back confirm-back">
    <div className="modal agent-ask" role="alertdialog" aria-label={ask.title}>
      <h3>{ask.title}</h3>
      <pre>{ask.detail}</pre>
      <div className="form-row">
        <button className="conn-signin" onClick={() => answer(true)}>Allow</button>
        <button className="button-secondary" autoFocus onClick={() => answer(false)}>Don’t allow</button>
        <button className="button-secondary" onClick={() => api.agentStop().catch(() => {})}>Stop the task</button>
      </div>
    </div>
  </div>;
  if (!state?.running) return null;
  return <div className="agent-bar" role="status">
    <span>{state.activity || 'Working…'}</span>
    <button className="button-secondary" onClick={() => api.agentStop().catch(() => {})}><Square size={12} /> Stop</button>
  </div>;
}
