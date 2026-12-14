/**
 * N.E.X.U.S. Twilio server — receives SMS and voice calls, answers with AI.
 * Run: npm run server
 * Configure: copy nexus-server.local.example.json → nexus-server.local.json and fill it in.
 */
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleSms, handleVoice, handleVoiceGather } from './twilio-hooks.ts';

const dir = dirname(fileURLToPath(import.meta.url));

export interface Config {
  port: number;
  twilioAccountSid: string;
  twilioAuthToken: string;
  /** Public URL Twilio can reach, e.g. https://abc123.ngrok-free.app  (no trailing slash) */
  publicUrl: string;
  /** Optional: OpenRouter key for Advanced mode. Leave blank for free Basic AI. */
  openrouterKey?: string;
}

function loadConfig(): Config {
  const path = join(dir, 'nexus-server.local.json');
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as Config;
  } catch {
    console.error(`Config not found. Copy server/nexus-server.local.example.json → server/nexus-server.local.json and fill it in.`);
    process.exit(1);
  }
}

export const config = loadConfig();

function route(url: string, method: string): ((body: URLSearchParams) => Promise<string>) | null {
  if (method !== 'POST') return null;
  if (url === '/sms') return handleSms;
  if (url === '/voice') return handleVoice;
  if (url === '/voice/gather') return handleVoiceGather;
  return null;
}

const server = createServer(async (req, res) => {
  const handler = route(req.url ?? '', req.method ?? '');
  if (!handler) { res.writeHead(404); res.end(); return; }

  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const body = new URLSearchParams(Buffer.concat(chunks).toString());

  try {
    const xml = await handler(body);
    res.writeHead(200, { 'Content-Type': 'text/xml' });
    res.end(xml);
  } catch (err) {
    console.error(err);
    res.writeHead(500); res.end();
  }
});

server.listen(config.port ?? 3579, () => {
  console.log(`N.E.X.U.S. Twilio server on port ${config.port ?? 3579}`);
  console.log(`  SMS webhook:   ${config.publicUrl}/sms`);
  console.log(`  Voice webhook: ${config.publicUrl}/voice`);
});
