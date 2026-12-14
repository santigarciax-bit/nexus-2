const KEY_NAME = "nexus-pocket-openrouter-key";
const MODEL_NAME = "nexus-pocket-model";
const THREADS_NAME = "nexus-pocket-threads";
const $ = (s) => document.querySelector(s);
const list = $("#thread-list"), messages = $("#messages"), prompt = $("#prompt"), notice = $("#notice");
const dialog = $("#settings"), keyInput = $("#api-key"), modelInput = $("#model");
let threads = readThreads(), activeId = threads[0]?.id || null, sending = false;

function readThreads() { try { const v = JSON.parse(localStorage.getItem(THREADS_NAME) || "[]"); return Array.isArray(v) ? v : []; } catch { return []; } }
function saveThreads() { localStorage.setItem(THREADS_NAME, JSON.stringify(threads.slice(0, 50))); }
function current() { return threads.find(t => t.id === activeId); }
function makeThread() { const t = { id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()), title: "New conversation", messages: [], updated: Date.now() }; threads.unshift(t); activeId = t.id; saveThreads(); render(); }
function escTitle(text) { return (text || "New conversation").replace(/\s+/g, " ").slice(0, 42); }

function render() {
  list.replaceChildren();
  threads.forEach(t => { const b = document.createElement("button"); b.className = "thread" + (t.id === activeId ? " active" : ""); b.textContent = t.title || "New conversation"; b.title = b.textContent; b.addEventListener("click", () => { activeId = t.id; notice.textContent = ""; render(); $("#history-panel").classList.remove("open"); }); list.append(b); });
  messages.replaceChildren();
  const t = current();
  $("#chat-title").textContent = t?.messages?.length ? (t.title || "Conversation") : "A little clarity goes a long way.";
  $("#chat-subtitle").textContent = t?.messages?.length ? "Keep exploring the idea." : "What would you like to think through?";
  if (!t || !t.messages.length) {
    const empty = document.createElement("div"); empty.className = "empty-state";
    const orb = document.createElement("div"); orb.className = "empty-orb"; orb.textContent = "✦";
    const strong = document.createElement("b"); strong.textContent = "Your next thought starts here";
    const p = document.createElement("p"); p.textContent = "Ask a question, explore an idea, or make a plan. Your conversations are saved on this device.";
    empty.append(orb, strong, p); messages.append(empty);
  } else {
    t.messages.forEach(m => { const el = document.createElement("div"); el.className = "message " + (m.role === "user" ? "user" : "assistant") + (m.error ? " error" : ""); if (m.role !== "user") { const label = document.createElement("span"); label.className = "message-label"; label.textContent = "N.E.X.U.S."; el.append(label); } const body = document.createElement("span"); body.textContent = m.content; el.append(body); messages.append(el); });
  }
  messages.scrollTop = messages.scrollHeight;
}
function setBusy(value) { sending = value; $("#send").disabled = value; $("#send").textContent = value ? "…" : "↑"; prompt.disabled = value; }
async function sendMessage(text) {
  const key = localStorage.getItem(KEY_NAME);
  if (!key) { notice.textContent = "Add your OpenRouter API key in Settings first."; dialog.showModal(); return; }
  if (!current()) makeThread();
  const thread = current();
  thread.messages.push({ role: "user", content: text });
  if (thread.messages.length === 1) thread.title = escTitle(text);
  thread.updated = Date.now(); saveThreads(); notice.textContent = ""; render(); setBusy(true);
  try {
    const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: { "Authorization": "Bearer " + key, "Content-Type": "application/json", "X-Title": "N.E.X.U.S. Pocket" },
      body: JSON.stringify({ model: localStorage.getItem(MODEL_NAME) || "openrouter/free", messages: thread.messages.filter(m => !m.error).slice(-24).map(m => ({ role: m.role, content: m.content })) })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data?.error?.message || "The model service returned an error (" + response.status + ").");
    const answer = data?.choices?.[0]?.message?.content;
    if (typeof answer !== "string" || !answer.trim()) throw new Error("The model returned an empty answer. Try again.");
    thread.messages.push({ role: "assistant", content: answer.trim() });
    notice.textContent = "";
  } catch (e) {
    thread.messages.push({ role: "assistant", content: e instanceof Error ? e.message : "Something went wrong.", error: true });
  } finally {
    thread.updated = Date.now(); saveThreads(); setBusy(false); render(); prompt.focus();
  }
}
$("#composer").addEventListener("submit", e => { e.preventDefault(); const text = prompt.value.trim(); if (!text || sending) return; prompt.value = ""; prompt.style.height = "auto"; sendMessage(text); });
prompt.addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("#composer").requestSubmit(); } });
prompt.addEventListener("input", () => { prompt.style.height = "auto"; prompt.style.height = Math.min(prompt.scrollHeight, 180) + "px"; });
$("#new-chat").addEventListener("click", () => { notice.textContent = ""; makeThread(); $("#history-panel").classList.remove("open"); prompt.focus(); });
$("#history-toggle").addEventListener("click", () => $("#history-panel").classList.toggle("open"));
$("#settings-open").addEventListener("click", () => { keyInput.value = ""; modelInput.value = localStorage.getItem(MODEL_NAME) || "openrouter/free"; $("#settings-status").textContent = ""; dialog.showModal(); });
$("#settings-form").addEventListener("submit", e => { if (e.submitter?.id !== "save-settings") return; e.preventDefault(); const value = keyInput.value.trim(); if (value) localStorage.setItem(KEY_NAME, value); localStorage.setItem(MODEL_NAME, modelInput.value.trim() || "openrouter/free"); keyInput.value = ""; $("#settings-status").textContent = "Saved on this device."; setTimeout(() => dialog.close(), 600); });
$("#forget-key").addEventListener("click", () => { localStorage.removeItem(KEY_NAME); keyInput.value = ""; $("#settings-status").textContent = "Saved key removed."; });
dialog.addEventListener("click", e => { if (e.target === dialog) dialog.close(); });
if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("./sw.js").catch(() => {});
render();