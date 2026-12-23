import { useEffect, useState } from 'react';
import { Calendar, Code2, FileText, HardDrive, ListChecks, Mail, MessageSquare, Plug } from 'lucide-react';
import { api, errText, VAULT, type Connector } from './api';
import { MOBILE } from './device';

const ICON: Record<string, typeof Plug> = { github: Code2, gmail: Mail, gcal: Calendar, gdrive: HardDrive, notion: FileText, linear: ListChecks, slack: MessageSquare };
const HUE: Record<string, number> = { github: 265, gmail: 5, gcal: 215, gdrive: 140, notion: 40, linear: 245, slack: 320 };
const EXAMPLE: Record<string, string> = {
  github: 'e.g. “What issues are open in owner/repo?”', gmail: 'e.g. “Any unread emails from my bank this week?”', gcal: 'e.g. “What\'s on my calendar tomorrow?”',
  gdrive: 'e.g. “Find my budget spreadsheet and summarize it”', notion: 'e.g. “Search Notion for the launch plan”', linear: 'e.g. “Which issues mention login?”', slack: 'e.g. “What was said in #general today?”',
};

export default function Connectors() {
  const [list, setList] = useState<Connector[]>([]);
  const [auto, setAuto] = useState(true);
  const [clientId, setClientId] = useState('');
  const [secret, setSecret] = useState('');
  const [token, setToken] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [note, setNote] = useState('');
  const load = () => {
    api.connectors().then(setList).catch(e => setNote(errText(e)));
    api.getSettings().then(s => { setAuto(s.connectors_auto !== '0'); setClientId(s.google_client_id ?? ''); });
  };
  useEffect(load, []);
  const run = async (p: Promise<unknown>, ok: string) => {
    setBusy(true); setNote('');
    try { await p; setNote(ok); setToken(''); setSecret(''); setOpen(null); } catch (e) { setNote(errText(e)); }
    setBusy(false); setSigningIn(false); load();
  };
  // Sign-ins wait for the browser, so they can be given up on.
  const signIn = (p: Promise<unknown>, ok: string) => { setSigningIn(true); run(p, ok); };

  return <div className="conn">
    <div className="panel conn-auto">
      <div><b>Let the AI use my connected services</b><small>When on, the AI looks things up itself during a chat whenever you ask about your data. It can only read — it never sends, edits or deletes anything.</small></div>
      <label className="pl-switch"><input type="checkbox" checked={auto} aria-label="Let the AI use connected services" onChange={e => { setAuto(e.target.checked); api.setSetting('connectors_auto', e.target.checked ? '1' : '0').catch(x => setNote(errText(x))); }} /><span /></label>
    </div>
    {note && <div className="demo-note">{note}</div>}
    {signingIn && <div className="demo-note">Waiting for you to sign in in your browser. <button className="button-secondary" onClick={() => api.cancelSignIn().catch(e => setNote(errText(e)))}>Cancel sign-in</button></div>}
    <div className="pl-grid">
      {list.map(c => {
        const Icon = ICON[c.id] ?? Plug; const h = HUE[c.id] ?? 200;
        return <div className="pl-card conn-card" key={c.id}>
          <div className="conn-top">
            <div className="pl-icon" style={{ background: `hsl(${h} 45% 20%)`, color: `hsl(${h} 90% 78%)` }}><Icon size={20} /></div>
            <div className="pl-body"><b>{c.name}</b><small>{c.description}</small><em>{c.connected ? '● Connected' : EXAMPLE[c.id]}</em></div>
            {c.connected
              ? <button className="button-secondary" disabled={busy} title={c.kind === 'google' ? 'Gmail, Calendar and Drive share one Google sign-in' : undefined}
                onClick={() => run(api.disconnectConnector(c.id), c.kind === 'google' ? 'Google disconnected: Gmail, Calendar and Drive.' : `${c.name} disconnected.`)}>{c.kind === 'google' ? 'Disconnect all Google' : 'Disconnect'}</button>
              : c.one_click
                ? <button className="conn-signin" disabled={busy} onClick={() => signIn(api.githubConnect(), `${c.name} connected.`)}>{busy ? 'Finish in your browser…' : `Sign in with ${c.name}`}</button>
                : MOBILE
                  ? <button className="conn-signin" onClick={() => setOpen(open === c.id ? null : c.id)}>{open === c.id ? 'Cancel' : 'Connect'}</button>
                  : <span className="conn-soon">Coming soon</span>}
          </div>
          {!c.connected && !MOBILE && <button className="conn-adv" onClick={() => setOpen(open === c.id ? null : c.id)}>{open === c.id ? 'Hide advanced setup' : 'Advanced setup (for developers)'}</button>}
          {open === c.id && !c.connected && (c.kind === 'token'
            ? <form className="conn-form" onSubmit={e => { e.preventDefault(); run(api.setConnectorToken(c.id, token), `${c.name} connected.`); }}>
              <small>{c.help}</small>
              <div className="form-row"><input type="password" autoComplete="off" placeholder="Paste token…" value={token} onChange={e => setToken(e.target.value)} aria-label={`${c.name} token`} autoFocus />
                <button className="button-secondary" disabled={busy || !token.trim()}>Save</button></div>
            </form>
            : <form className="conn-form" onSubmit={e => e.preventDefault()}>
              <small>One-time setup (about 5 minutes): at console.cloud.google.com create a project, enable the Gmail, Google Calendar and Google Drive APIs, set up the OAuth consent screen and press “Publish app” (left in “Testing”, Google signs you out every 7 days), then create an OAuth client of type “Desktop app” and paste its ID and secret. Google may warn that the app is unverified; it is your own, so you can continue. One sign-in covers Gmail, Calendar and Drive (read-only).</small>
              <input placeholder="Client ID" value={clientId} onChange={e => setClientId(e.target.value)} aria-label="Google client ID" />
              <input type="password" autoComplete="off" placeholder={`Client secret (stored in ${VAULT})`} value={secret} onChange={e => setSecret(e.target.value)} aria-label="Google client secret" />
              <div className="form-row">
                <button className="button-secondary" disabled={busy || !clientId.trim()} onClick={() => signIn(api.googleSaveClient(clientId, secret).then(() => api.googleConnect()), 'Signed in with Google — Gmail, Calendar and Drive are connected.')}>{busy ? 'Waiting for sign-in in your browser…' : 'Save and sign in with Google'}</button>
              </div>
            </form>)}
        </div>;
      })}
    </div>
    <p className="muted">Your sign-ins are kept in {VAULT}, never shown in the app and never given to the AI. Anything the AI reads from these services is sent to Atom’s service and the free AI providers behind it, which may keep it, so only connect accounts you are comfortable with.</p>
  </div>;
}
