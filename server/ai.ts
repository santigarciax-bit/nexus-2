/**
 * AI call for the chat server.
 * Basic mode: free pollinations.ai (no key). Advanced: OpenRouter (key in config).
 */
import type { Turn } from './conversations.ts';
import type { Config } from './nexus-server.ts';

const FREE_URL = 'https://text.pollinations.ai/openai';
const FREE_MODEL = 'openai';
const OR_URL = 'https://openrouter.ai/api/v1/chat/completions';
const OR_MODEL = 'openai/gpt-4o-mini';

const SYSTEM = `You are N.E.X.U.S., a personal AI assistant answering via SMS or phone call.
Be concise — SMS replies must fit in 1-2 short paragraphs. No markdown, no bullet symbols, plain text only.`;

export async function ask(turns: Turn[], cfg: Config): Promise<string> {
  const messages = [{ role: 'system', content: SYSTEM }, ...turns];
  const body = JSON.stringify({ model: cfg.openrouterKey ? OR_MODEL : FREE_MODEL, messages, max_tokens: 300 });

  const url = cfg.openrouterKey ? OR_URL : FREE_URL;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (cfg.openrouterKey) headers['Authorization'] = `Bearer ${cfg.openrouterKey}`;

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(25000) });
      if (!res.ok) {
        // Free tier allows 1 reply per ~45s: wait out the stated retry window
        const wait = res.status === 402 ? Number((await res.text()).match(/Retry after (\d+)s/)?.[1]) : NaN;
        if (wait > 0 && wait <= 50 && attempt < 2) { await new Promise(r => setTimeout(r, (wait + 1) * 1000)); continue; }
        if (attempt === 0) continue;
        throw new Error(`AI ${res.status}`);
      }
      const json = await res.json() as { choices?: { message?: { content?: string } }[] };
      return json.choices?.[0]?.message?.content?.trim() ?? 'Sorry, I had trouble answering. Try again.';
    } catch (err) {
      if (attempt === 2) throw err;
    }
  }
  return 'Sorry, I had trouble answering. Try again.';
}
