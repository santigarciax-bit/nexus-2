/**
 * N.E.X.U.S. always-on chat server: answers Telegram messages with AI.
 * Run: npm run server
 * Configure: copy nexus-server.local.example.json → nexus-server.local.json and fill it in.
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startTelegram } from './telegram.ts';

const dir = dirname(fileURLToPath(import.meta.url));

export interface Config {
  /** Bot token from @BotFather. */
  telegramBotToken?: string;
  /** Telegram numeric user IDs allowed to chat with the bot. */
  telegramAllowedUserIds?: number[];
  /** Optional: OpenRouter key for Advanced mode. Leave blank for free Basic AI. */
  openrouterKey?: string;
}

function loadConfig(): Config {
  const path = join(dir, 'nexus-server.local.json');
  try {
    return JSON.parse(readFileSync(path, 'utf8').replace(/^﻿/, '')) as Config;
  } catch {
    console.error('Config not found. Copy server/nexus-server.local.example.json → server/nexus-server.local.json and fill it in.');
    process.exit(1);
  }
}

export const config = loadConfig();

if (!config.telegramBotToken) {
  console.error('telegramBotToken is not set in server/nexus-server.local.json.');
  process.exit(1);
}

startTelegram().catch(err => { console.error(err); process.exit(1); });
