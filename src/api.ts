import type { AtomInfo } from './web/ai';
import { Channel, invoke } from '@tauri-apps/api/core';
import { OS, vaultName } from './device';
import { WEB } from './platform';

/** The saved keys the app still uses: the optional OpenRouter voice and a custom image service. */
export type ProviderId = 'openrouter' | 'image';
// Where this device keeps the saved keys, as shown to the person.
export const VAULT = WEB ? 'this browser' : vaultName(OS);
// Older chats keep the name of the service that answered them.
const NAMES: Record<string, string> = { atom: 'Atom 1', basic: 'Basic', nexai: 'NexAi Cloud', openrouter: 'OpenRouter', custom1: 'Cloud 2', custom2: 'Cloud 3' };
export const providerName = (id?: string | null) => NAMES[id ?? ''] ?? id ?? '';

export type AttachmentMeta = { id: number; name: string; mime: string };
export type AttachmentIn = { name: string; mime: string; data: string };
export type Message = { id: number; role: 'user' | 'assistant'; content: string; provider: string | null; created: string; attachments: AttachmentMeta[] };
export type Conversation = { id: number; title: string; created: string; agent_id: number | null };
export type Agent = { id: number; name: string; role: string; instructions: string; provider: string };
export type ImageMeta = { id: number; prompt: string; created: string };
export type Connector = { id: string; name: string; description: string; kind: 'token' | 'google'; help: string; connected: boolean; one_click: boolean; tools: string[] };
export type Plugin ={ id: number; name: string; command: string; description: string; kind: 'prompt' | 'webhook'; target: string; enabled: boolean };
export type Note = { id: number; title: string; content: string; created: string };
export type Mission = { id: number; title: string; status: 'todo' | 'doing' | 'done'; created: string };
export type Stats = { cpu: number; memory: number; storage: number; conversations: number; messages: number; missions_open: number; missions_total: number };

export const inTauri = () => WEB || '__TAURI_INTERNALS__' in window;
const call = <T,>(cmd: string, args?: Record<string, unknown>) => invoke<T>(cmd, args);

/** Installed computer app: what Atom is doing, and the question it is waiting on. */
export type AgentState = { running: boolean; activity: string; ask: { id: number; title: string; detail: string } | null };
/** What Atom may use for one message. */
export type Work = { folder: boolean; computer: boolean };

export const api = {
  atomModels: () => call<AtomInfo[]>('atom_models'),
  keyStatus: () => call<Record<ProviderId, boolean>>('key_status'),
  setKey: (provider: ProviderId, key: string) => call<void>('set_key', { provider, key }),
  generateImage: (prompt: string) => call<ImageMeta>('generate_image', { prompt }),
  images: () => call<ImageMeta[]>('list_images'),
  image: (id: number) => call<string>('get_image', { id }),
  deleteImage: (id: number) => call<void>('delete_image', { id }),
  synthesize: (text: string) => call<string>('synthesize', { text }),
  transcribe: (audioB64: string) => call<string>('transcribe', { audioB64 }),
  plugins: () => call<Plugin[]>('list_plugins'),
  savePlugin: (p: { id: number | null; name: string; command: string; description: string; kind: string; target: string }) => call<void>('save_plugin', p),
  setPluginEnabled: (id: number, enabled: boolean) => call<void>('set_plugin_enabled', { id, enabled }),
  deletePlugin: (id: number) => call<void>('delete_plugin', { id }),
  connectors: () => call<Connector[]>('connector_status'),
  setConnectorToken: (id: string, token: string) => call<void>('connector_set_token', { id, token }),
  cancelSignIn: () => call<void>('cancel_sign_in'),
  disconnectConnector: (id: string) => call<void>('connector_disconnect', { id }),
  googleSaveClient: (clientId: string, clientSecret: string) => call<void>('google_save_client', { clientId, clientSecret }),
  googleConnect: () => call<void>('google_connect'),
  updateCheck: () => call<{ version: string; silent: boolean } | null>('update_check'),
  updateInstall: (progress: (percent: number) => void = () => {}) => { const onProgress = new Channel<number>(); onProgress.onmessage = progress; return call<void>('update_install', { onProgress }); },
  githubConnect: () => call<void>('github_connect'),
  runWebhook: (command: string, input: string) => call<string>('run_webhook', { command, input }),
  deleteKey: (provider: ProviderId) => call<void>('delete_key', { provider }),
  getSettings: () => call<Record<string, string>>('get_settings'),
  /** Resolves to true when a saved key was removed because an address moved to another site. */
  setSetting: (key: string, value: string) => call<boolean>('set_setting', { key, value }),
  conversations: () => call<Conversation[]>('list_conversations'),
  messages: (conversationId: number) => call<Message[]>('get_messages', { conversationId }),
  deleteConversation: (conversationId: number) => call<void>('delete_conversation', { conversationId }),
  send: (conversationId: number | null, content: string, agentId: number | null, useKnowledge: boolean, voice = false, style = '', attachments: AttachmentIn[] = [], shown?: string, work?: Work) =>
    call<{ conversation_id: number; message: Message }>('send_message', { conversationId, content, agentId, useKnowledge, voice, style: style || null, attachments, shown: shown ?? null, work: work ?? null }),
  agentState: () => call<AgentState>('agent_state'),
  agentAnswer: (id: number, allow: boolean) => call<void>('agent_answer', { id, allow }),
  agentStop: () => call<void>('agent_stop'),
  agentPickFolder: () => call<string | null>('agent_pick_folder'),
  attachment: (id: number) => call<string>('get_attachment', { id }),
  feedbackAddress: () => call<string>('feedback_address'),
  openTestMachines: (system?: string) => call<void>('open_test_machines', { system: system ?? null }),
  remotePasswordRequest: (name: string) => call<void>('remote_password_request', { name }),
  remotePasswordAddress: () => call<string>('remote_password_address'),
  feedbackSend: (subject: string, body: string) => call<void>('feedback_send', { subject, body }),
  agents: () => call<Agent[]>('list_agents'),
  saveAgent: (a: { id: number | null; name: string; role: string; instructions: string; provider: string }) => call<void>('save_agent', a),
  deleteAgent: (id: number) => call<void>('delete_agent', { id }),
  notes: () => call<Note[]>('list_notes'),
  saveNote: (id: number | null, title: string, content: string) => call<void>('save_note', { id, title, content }),
  deleteNote: (id: number) => call<void>('delete_note', { id }),
  missions: () => call<Mission[]>('list_missions'),
  addMission: (title: string) => call<void>('add_mission', { title }),
  setMissionStatus: (id: number, status: Mission['status']) => call<void>('set_mission_status', { id, status }),
  deleteMission: (id: number) => call<void>('delete_mission', { id }),
  stats: () => call<Stats>('get_stats'),
};
export const errText = (e: unknown) => (typeof e === 'string' ? e : e instanceof Error ? e.message : JSON.stringify(e));
