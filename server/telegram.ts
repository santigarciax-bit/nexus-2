/**
 * Telegram channel: long-polls the Bot API (no public URL or tunnel needed).
 * Only user IDs listed in telegramAllowedUserIds get answers; everyone else is told their own ID.
 * Commands: /reset clears history, /id shows the conversation ID.
 */
import { getThread, addTurn, clearThread } from './conversations.ts';
import { ask } from './ai.ts';
import { config } from './nexus-server.ts';

interface Update {
  update_id: number;
  message?: { chat: { id: number }; from?: { id: number }; text?: string };
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function api<T>(method: string, body: object, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`https://api.telegram.org/bot${config.telegramBotToken}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  const json = await res.json() as { ok: boolean; result: T; description?: string };
  if (!json.ok) throw new Error(`Telegram ${method}: ${json.description ?? res.status}`);
  return json.result;
}

async function send(chatId: number, text: string) {
  for (let i = 0; i < text.length || i === 0; i += 4000) {
    await api('sendMessage', { chat_id: chatId, text: text.slice(i, i + 4000) });
  }
}

async function handle(u: Update) {
  const msg = u.message;
  if (!msg?.text) return;
  const chatId = msg.chat.id;
  const userId = msg.from?.id ?? chatId;
  const allowed = config.telegramAllowedUserIds ?? [];

  if (!allowed.includes(userId)) {
    await send(chatId, `This bot is private. Your Telegram user ID is ${userId}. Ask the owner to add it to telegramAllowedUserIds.`);
    return;
  }

  const key = `tg:${chatId}`;
  const text = msg.text.trim();
  const cmd = text.toLowerCase().split(/\s|@/)[0];

  if (cmd === '/start') {
    await send(chatId, 'Hi, I am N.E.X.U.S. Ask me anything. Send /reset to start a new conversation.');
    return;
  }
  if (cmd === '/reset') {
    clearThread(key);
    await send(chatId, 'Conversation cleared.');
    return;
  }
  const thread = getThread(key);
  if (cmd === '/id') {
    await send(chatId, `Your conversation ID is ${thread.id}.`);
    return;
  }

  addTurn(key, 'user', text);
  api('sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => {});
  let reply: string;
  try {
    reply = await ask([...getThread(key).turns], config);
  } catch (err) {
    console.error('AI error:', err);
    reply = 'Something went wrong on my end. Try again in a moment.';
  }
  addTurn(key, 'assistant', reply);
  await send(chatId, reply);
}

export async function startTelegram() {
  const me = await api<{ username: string }>('getMe', {});
  console.log(`Telegram bot @${me.username} is polling`);
  if (!(config.telegramAllowedUserIds ?? []).length) {
    console.log('  telegramAllowedUserIds is empty: the bot will only reply with the sender\'s user ID.');
  }
  let offset = 0;
  for (;;) {
    try {
      const updates = await api<Update[]>('getUpdates', { offset, timeout: 30, allowed_updates: ['message'] });
      for (const u of updates) {
        offset = u.update_id + 1;
        await handle(u).catch(err => console.error('handle error:', err));
      }
    } catch (err) {
      console.error('poll error:', err);
      await sleep(5000);
    }
  }
}
